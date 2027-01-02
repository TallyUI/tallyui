// ADR-073; M3-spike-paid-push.md proves paid order pushes against WCPOS 1.10.20.
import { isWireQuantity, lineGrossMinor, minorUnitDigits, moneyFromDecimalString, roundRatio, woocommerceTax, type CommandResult, type OrderAddress, type OrderCreateEnvelope } from '@tallyui/core';
import { WCPOS_UUID_META_KEY } from '../replication/products';
import { wooCashRoundingGate, wooLedgerVersion, wooMultiplePaymentsGate, wooPaymentStep, wooPluginSupportsCoupons, wooTaxExemptGate } from '../store-settings';
import { decodeHtmlEntities } from '../traits/decode-entities';
import { createWooCall, type Answer } from './http';
import { conflictReplay, paymentRecordBody, wooRecordMethods, type WooRecordMethods } from './money-body';

export type WooTransportOutcome =
  | { kind: 'results'; results: CommandResult[] }
  | { kind: 'unauthorized' }
  | { kind: 'refused'; status: number; reason: string }
  | { kind: 'retry'; reason: string; retryAfterMs?: number };

export interface WooCommandTransportOptions {
  baseUrl: string;
  getHeaders: () => Record<string, string> | Promise<Record<string, string>>;
  fetch?: typeof fetch;
  timeoutMs?: number;
  /** @deprecated The transport reads the store for split tender. `false` still closes the gate; `true` does not open it. */
  acceptsPaymentsList?: boolean | (() => boolean | Promise<boolean>);
  /** @deprecated The transport reads the store for coupons. `false` still closes the gate; `true` does not open it. */
  acceptsCoupons?: boolean | (() => boolean | Promise<boolean>);
  /** @deprecated The transport reads the store for cash rounding. `false` still closes the gate; `true` does not open it. */
  acceptsCashRounding?: boolean | (() => boolean | Promise<boolean>);
  /** True for a WCPOS 2.0.x store, whose push carries no money: the sale is pushed `pending`, then paid through the
   * payment ledger. Read at push time; absent, the transport reads `/site` once and decides from `wcpos_version`; until
   * it can, `send` retries with what `/site` answered: `network` or `timeout` with no answer, `status_<n>` for a non-2xx
   * answer (`status_404` when the plugin is missing), `store_version_unknown` for a 2xx without a readable version. A 401,
   * or a 403 `rest_forbidden`, is `unauthorized` instead. */
  ledgerPayments?: boolean | (() => boolean | Promise<boolean>);
}

// Any-version 8-4-4-4-12 uuid, as WCPOS checks a payment id (v2.0.4 includes/Sync/Pos_Uuid.php:46-48, Ledger.php:1645).
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// A sale's minor amount as Woo's decimal string, at the display exponent else the currency's: one rule for bodies and messages.
const wooDigits = (p: OrderCreateEnvelope['payload']) => p.display?.exponent ?? minorUnitDigits(p.currency);
const wooMajor = (minor: number, digits: number) => (minor / 10 ** digits).toFixed(digits);

/** A money command for the ledger, sent with the order revision it was built against. */
export interface WooMoneyCommand { path: 'payments' | 'close'; body: Record<string, unknown> }

export function wooMinorFromDecimal(text: string, currency: string): number | undefined {
  const trimmed = text.trim();
  if (!/^\d+(\.\d+)?$/.test(trimmed)) return undefined;
  const digits = minorUnitDigits(currency);
  const [whole, fraction = ''] = trimmed.split('.');
  let end = fraction.length;
  while (end > digits && fraction[end - 1] === '0') end--;
  if (end > digits) {
    // Rounded from the text: as a floating point number 5.015 * 100 is 501.49999999999994.
    const amount = Number(BigInt(whole + fraction.slice(0, digits)) + (fraction[digits] >= '5' ? 1n : 0n));
    return Number.isSafeInteger(amount) ? amount : undefined;
  }
  return moneyFromDecimalString(end ? `${whole}.${fraction.slice(0, end)}` : whole, currency)?.amount;
}

export interface WooLocalOrder {
  lines: ReadonlyArray<{ id: string; netMicros?: string; /** The line's discount in its own tax mode (gross when inclusive), as stored. */ discountMinor?: number;
    taxLines?: ReadonlyArray<{ rateId?: number; compound?: boolean; ratePpm: number }> }>;
  fees?: ReadonlyArray<{ id: string; netMicros?: string;
    /** The stored charge (ADR-075): the wire amountMinor may be its display row (#1341). */ amountMinor?: number }>;
  shipping?: ReadonlyArray<{ id: string; netMicros?: string;
    /** The stored charge (ADR-075): the wire amountMinor may be its display row (#1341). */ amountMinor?: number }>;
}

// Match woocommerceLine's pre-coupon net calculation exactly (ADR-076).
function preCouponNetMicros(minor: bigint, digits: number, stored: WooLocalOrder['lines'][number] | undefined): string | undefined {
  if (!stored || stored.taxLines?.some((tax) => typeof tax.rateId !== 'number' || typeof tax.compound !== 'boolean')) return undefined;
  const factor = 10 ** digits, precision = woocommerceTax.getRoundingPrecision(digits);
  const input = { amount: Number(minor) / factor, rates: (stored.taxLines ?? []).map((tax, index) => ({
    id: tax.rateId!, rate: String(tax.ratePpm / 10000), compound: tax.compound!, priority: index, order: index,
  })), amountIncludesTax: true, dp: digits, perRatePrecision: precision };
  const result = woocommerceTax.calculateTaxes(input);
  const net = woocommerceTax.roundHalfUp(input.amount - result.total, precision);
  return String(Math.round(net * factor * 1e6));
}

// Repeated until stable so no removal can join a new tag (CodeQL js/incomplete-multi-character-sanitization).
function stripTags(text: string): string {
  let previous;
  do {
    previous = text;
    text = text.replace(/<[^>]*>/g, '');
  } while (text !== previous);
  return text;
}

// The dev store keyed "Size" as `size` and "Shoe Size" as `shoe-size` (#495 c/d proof, 2026-10-14): lower case, a space
// as a hyphen. A name with any other character is not sent, so Woo keeps its own empty row for it, as before.
function wooAnyAttributeKey(name: string): string | undefined {
  return /^[A-Za-z0-9]+(?:[ -][A-Za-z0-9]+)*$/.test(name) ? name.toLowerCase().replace(/ /g, '-') : undefined;
}

function decodeCouponMessage(message: unknown): string {
  return decodeHtmlEntities(stripTags(typeof message === 'string' ? message : ''))
    .replace(/[<>]/g, '')
    .replace(/\s+/g, ' ').trim() || 'status_400';
}

// order.create 8's address keys and wc/v3's names for them (#722).
const WOO_ADDRESS_KEYS = [['firstName', 'first_name'], ['lastName', 'last_name'], ['company', 'company'], ['address1', 'address_1'],
  ['address2', 'address_2'], ['city', 'city'], ['state', 'state'], ['postcode', 'postcode'], ['country', 'country'], ['phone', 'phone']] as const;

function wooAddress(address: OrderAddress | undefined): Record<string, string> {
  return Object.fromEntries(WOO_ADDRESS_KEYS.flatMap(([ours, theirs]) => typeof address?.[ours] === 'string' ? [[theirs, address[ours]]] : []));
}

// Stock WCPOS 2.0.7's tax id types (v2.0.7 includes/Services/Tax_Id_Types.php all_types()): one entry of any other type fails the
// whole push with 400 woocommerce_pos_rest_invalid_tax_ids (API/V2/Write_Controller.php:663-697), so such an id goes as
// `other` with its type as the label (Tax_Id_Writer.php:83 keeps it).
const WOO_TAX_ID_TYPES: ReadonlySet<string> = new Set(['eu_vat', 'gb_vat', 'au_abn', 'br_cpf', 'br_cnpj', 'in_gst', 'it_cf', 'it_piva',
  'es_nif', 'ar_cuit', 'sa_vat', 'ca_gst_hst', 'us_ein', 'de_ust_id', 'de_steuernummer', 'de_hrb', 'nl_kvk', 'fr_siret', 'fr_siren',
  'gb_company', 'ch_uid', 'other']);

export function wooTaxId({ type, value, country }: { type: string; value: string; country?: string }) {
  const known = WOO_TAX_ID_TYPES.has(type);
  return { type: known ? type : 'other', value, ...(country !== undefined ? { country } : {}), ...(known ? {} : { label: type }) };
}

export function toWooOrderPayload(envelope: OrderCreateEnvelope, local?: WooLocalOrder, options?: { paymentsList?: boolean; ledger?: boolean; methods?: WooRecordMethods; forPush?: boolean;
  /** The same order with `_wcpos_session` left out where it would be sent, and sent where it would be left out. */ otherSessionForm?: boolean }): { payload: Record<string, unknown>; money?: WooMoneyCommand[] } | { error: { code: string; message: string } } {
  const p = envelope.payload;
  if (options?.forPush && (options.ledger !== true || p.payments.length !== 0)) {
    return { error: { code: 'invalid_payload', message: 'The push form is a ledger order with no payments.' } };
  }
  // The till completes a sale of exactly 0 without a payment (#3431); any other total with none is unpaid and refused.
  if (!options?.forPush && ((p.payments.length === 0 && p.totalMinor !== 0) || (p.payments.length > 1 && !options?.paymentsList))) {
    return { error: { code: 'invalid_payload', message: 'WooCommerce orders take one payment.' } };
  }
  const ledger = options?.ledger === true;
  const closes = !options?.forPush && p.totalMinor === 0 && !p.payments.some((payment) => payment.amountMinor > 0);
  if (ledger && p.payments.some((payment) => !UUID.test(payment.clientPaymentId))) {
    return { error: { code: 'invalid_payload', message: 'WooCommerce POS 2.0 records each payment by a UUID; this sale has a payment without one.' } };
  }
  if (ledger && closes && !UUID.test(envelope.id)) return { error: { code: 'invalid_payload', message: "WooCommerce POS 2.0 closes a free sale by a UUID command id; this sale's id is not one." } };
  // Ledger::validate_input refuses an amount that is not positive (v2.0.4 Ledger.php:1648-1654).
  if (ledger && !closes && p.payments.some((payment) => payment.amountMinor <= 0)) {
    return { error: { code: 'invalid_payload', message: 'Every payment on a WooCommerce POS 2.0 sale must be more than zero.' } };
  }
  if (p.payments.length > 20) {
    return { error: { code: 'invalid_payload', message: 'WooCommerce records at most 20 payments.' } };
  }
  if (p.payments.length > 1 && p.payments.reduce((sum, payment) => sum + payment.amountMinor, 0) !== p.totalMinor) {
    return { error: { code: 'invalid_payload', message: 'Payments do not add up to the order total.' } };
  }
  for (const line of p.lines) {
    if (!line.custom && (!/^[1-9]\d*$/.test(line.variantId ?? '') || !Number.isSafeInteger(Number(line.variantId)))) {
      return { error: { code: 'invalid_payload', message: `Line ${line.clientLineId} has no WooCommerce product id.` } };
    }
  }
  // A returned line: a negative quantity at its positive price. finalizeOrder refuses these too.
  for (const line of p.lines) {
    if (line.quantity >= 0) continue;
    const refused = line.unitPriceMinor < 0 ? 'has a negative price' : (line.discountMinor ?? 0) > 0 ? 'has a discount' : p.coupons?.length ? 'is in a sale with a coupon' : undefined;
    if (refused) return { error: { code: 'invalid_payload', message: `Returned line ${line.clientLineId} ${refused}.` } };
  }
  if (p.totalMinor < 0) return { error: { code: 'invalid_payload', message: 'The order totals less than zero.' } };
  const digits = wooDigits(p);
  const major = (minor: number) => wooMajor(minor, digits);
  const inclusiveNet = (netMicros: string | undefined, id: string, returned = false) => {
    if (netMicros === undefined) {
      return { error: { code: 'unsupported_tax_mode', message: "Tax-inclusive prices need the till's WooCommerce tax figures; update the till." } };
    }
    // A returned line's net is negative or 0: its size is formatted and the sign goes in front.
    const signed = BigInt(netMicros), net = returned ? -signed : signed, divisor = 10n ** BigInt(digits);
    if (net < 0n) {
      return { error: { code: 'invalid_payload', message: `Line ${id} has a ${returned ? 'positive' : 'negative'} net.` } };
    }
    if (net % divisor !== 0n) {
      return { error: { code: 'invalid_payload', message: `Line ${id} has a net finer than 6 decimals.` } };
    }
    const micros = net / divisor;
    return `${returned && micros > 0n ? '-' : ''}${micros / 1000000n}.${(micros % 1000000n).toString().padStart(6, '0')}`;
  };
  // 2.10 PR4: an exclusive store gets a charge's 6-dp net when it is not a whole cent.
  const chargeTotal = (amountMinor: number, netMicros: string | undefined, id: string) =>
    p.pricesIncludeTax || (netMicros !== undefined && BigInt(netMicros) !== BigInt(amountMinor) * 1000000n)
      ? inclusiveNet(netMicros, id) : major(amountMinor);
  const line_items = [];
  for (const line of p.lines) {
    if (!Number.isInteger(line.quantity) && !isWireQuantity(line.quantity)) {
      return { error: { code: 'invalid_payload', message: `Line ${line.clientLineId} has a quantity off the 0.000001 grid.` } };
    }
    const inclusive = line.taxInclusive ?? p.pricesIncludeTax;
    const stored = local?.lines.find((entry) => entry.id === line.clientLineId);
    let total: string;
    if (inclusive) {
      const net = inclusiveNet(stored?.netMicros, line.clientLineId, line.quantity < 0);
      if (typeof net !== 'string') return net;
      total = net;
    } else {
      try {
        total = major(lineGrossMinor(line.unitPriceMinor, line.quantity) - (line.discountMinor ?? 0));
      } catch (error) {
        if (!(error instanceof RangeError)) throw error;
        return { error: { code: 'invalid_payload', message: `Line ${line.clientLineId} has an amount out of range.` } };
      }
    }
    let subtotal = total;
    const custom = line.custom;
    let price = major(line.unitPriceMinor);
    if (p.coupons?.length) {
      // An inclusive line's wire discount is net and can round to 0 (#1342): the stored gross one is what Woo needs.
      const discount = !inclusive ? line.discountMinor ?? 0
        : stored?.discountMinor ?? ((line.discountMinor ?? 0) > 0 ? undefined : 0);
      if (discount === undefined) return { error: { code: 'unsupported_tax_mode', message: "Tax-inclusive prices need the till's WooCommerce tax figures; update the till." } };
      let qMicros: bigint, minor: bigint;
      try {
        qMicros = BigInt(Math.round(line.quantity * 1e6));
        minor = BigInt(lineGrossMinor(line.unitPriceMinor, line.quantity)) - BigInt(discount);
      } catch (error) {
        if (!(error instanceof RangeError)) throw error;
        return { error: { code: 'invalid_payload', message: `Line ${line.clientLineId} has an amount out of range.` } };
      }
      // A sold line discounted past its gross is refused, as the inclusive path refuses a negative net.
      if (!inclusive && line.unitPriceMinor >= 0 && minor < 0n) {
        return { error: { code: 'invalid_payload', message: `Line ${line.clientLineId} has a discount above its price.` } };
      }
      if (inclusive) {
        const net = inclusiveNet(preCouponNetMicros(minor, digits, stored), line.clientLineId);
        if (typeof net !== 'string') return net;
        subtotal = total = net;
      }
      // Use unit price less the per-unit cut: 0.7 × 3.33 rounds to 2.33, but 2.33 / 0.7 = 3.328571 reads as on sale below 3.33, so WCPOS would refuse an exclude_sale_items coupon.
      // A discount up to the rounded gross can pass the exact unit price × q on a part quantity: a sold line's price floors at 0, never a negative string. A return line (negative unit price) keeps its negative price.
      const raw = BigInt(line.unitPriceMinor) * qMicros - BigInt(discount) * 1000000n;
      const numerator = raw < 0n && line.unitPriceMinor >= 0 ? 0n : raw;
      const divisor = qMicros * 10n ** BigInt(digits);
      // A return line's price is negative: round its size half away from zero and keep the sign in front.
      const micros = roundRatio(numerator * 1000000n, divisor);
      const sign = micros < 0n ? '-' : '', size = micros < 0n ? -micros : micros;
      price = numerator % qMicros === 0n ? major(Number(numerator / qMicros))
        : `${sign}${size / 1000000n}.${(size % 1000000n).toString().padStart(6, '0')}`;
    }
    const regular_price = p.coupons?.length && line.regularUnitPriceMinor !== undefined ? major(line.regularUnitPriceMinor) : price;
    const picked = (line.anyAttributes ?? []).flatMap((name) => {
      const key = wooAnyAttributeKey(name);
      const value = line.attributes?.[name];
      return key && value ? [{ key, value }] : [];
    });
    // Version 12: an edited catalogue SKU goes as hidden `_sku` line meta; WCPOS unsets a catalogue line's top-level sku
    // (v2.0.7 Sync/Order_Write_Payload.php:633-640).
    const lineMeta = [...(p.coupons?.length ? [{ key: '_woocommerce_pos_data', value: JSON.stringify({ price, regular_price }) }] : []), ...picked,
      ...(!custom && line.sku !== undefined ? [{ key: '_sku', value: line.sku }] : [])];
    line_items.push(custom ? {
      product_id: 0, name: custom.name, ...(custom.sku ? { sku: custom.sku } : {}), quantity: line.quantity, subtotal, total,
      tax_class: custom.taxClass ?? '', meta_data: [{ key: '_woocommerce_pos_data',
        value: JSON.stringify({ price, regular_price, tax_status: custom.taxStatus,
          ...(custom.virtual === true ? { virtual: true } : {}), ...(custom.downloadable === true ? { downloadable: true } : {}) }) }],
    } : { product_id: Number(line.variantId), quantity: line.quantity, subtotal, total,
      ...(lineMeta.length ? { meta_data: lineMeta } : {}) });
  }
  const fee_lines = [], shipping_lines = [];
  for (const fee of p.fees ?? []) {
    const stored = local?.fees?.find((entry) => entry.id === fee.clientFeeId);
    const total = chargeTotal(stored?.amountMinor ?? fee.amountMinor, stored?.netMicros, fee.clientFeeId);
    if (typeof total !== 'string') return total;
    fee_lines.push({ name: fee.name, total, tax_status: fee.taxStatus, tax_class: fee.taxClass ?? '' });
  }
  // ADR-094: a tax-none rounding's total is its signed amount in every tax mode (22 Nov fork proofs), so it never goes through chargeTotal.
  for (const entry of p.cashRoundings ?? []) fee_lines.push({ name: 'Rounding', total: major(entry.minor), tax_status: 'none', tax_class: '' });
  for (const shipping of p.shipping ?? []) {
    const stored = local?.shipping?.find((entry) => entry.id === shipping.clientShippingId);
    const total = chargeTotal(stored?.amountMinor ?? shipping.amountMinor, stored?.netMicros, shipping.clientShippingId);
    if (typeof total !== 'string') return total;
    // WCPOS (1.10.20 and 2.0.4 Orders.php) clears a shipping line's taxes when this meta says `none`.
    shipping_lines.push({ method_id: shipping.methodId ?? 'pos', method_title: shipping.name, total,
      ...(shipping.taxStatus === 'none' ? { meta_data: [{ key: '_woocommerce_pos_data', value: JSON.stringify({ tax_status: 'none' }) }] } : {}) });
  }
  // No payment is a free sale (guarded above): it goes as one cash payment of 0 does, which WCPOS 1.10.20 kept as completed.
  const cash = !options?.forPush && (p.payments.length === 0
    || p.payments.reduce((largest, payment) => payment.amountMinor > largest.amountMinor ? payment : largest).method === 'cash');
  const meta_data = [{ key: WCPOS_UUID_META_KEY, value: p.clientOrderId }];
  if (p.taxExempt === true) meta_data.push({ key: 'is_vat_exempt', value: 'yes' });
  if (p.payments.length > 1 && !ledger) {
    meta_data.push({ key: '_woocommerce_pos_payments', value: JSON.stringify(p.payments.map((payment) => ({
      method: payment.method === 'cash' ? 'pos_cash' : 'pos_card',
      title: payment.method === 'cash' ? 'Cash' : 'Card', amount: major(payment.amountMinor),
      ...(payment.reference !== undefined ? { reference: payment.reference } : {}),
      ...(payment.method === 'cash' && payment.tenderedMinor !== undefined ? { tendered: major(payment.tenderedMinor) } : {}),
      ...(payment.method === 'cash' && payment.changeMinor !== undefined ? { change: major(payment.changeMinor) } : {}),
    }))) });
  }
  // v8 sends addresses with the tax meta; v11 sends informational addresses without it, so WCPOS stores them and taxes on the base.
  if (p.taxAddress) meta_data.push({ key: '_woocommerce_pos_tax_based_on', value: p.taxAddress });
  // Version 12: the order's custom fields. An `is_vat_exempt` key, in any casing, is dropped so that no custom field
  // can reach that Woo tax input; the till's own taxExempt stays its only source.
  // The till never builds a `_` key (useSale.setMeta, sendableMeta in pos command.ts and core's shape check refuse it);
  // this keeps a WCPOS or Woo internal key (such as `_woocommerce_pos_uuid` or `_order_total`) out of order meta even when
  // an envelope arrives by another path. Both checks test the trimmed key, as the setter does; a kept entry goes unchanged.
  for (const { key, value } of p.meta ?? []) {
    const trimmed = key.trim();
    if (trimmed.toLowerCase() !== 'is_vat_exempt' && !trimmed.startsWith('_')) meta_data.push({ key, value });
  }
  // Measured, not promised by WCPOS: a record that names no session adds nothing to any session's cash; this names the one its sale counts in.
  // Also sent when a payment names another session than the sale's: the plugin otherwise gives the sale to its last payment's session.
  if (ledger && !options?.forPush && !closes && p.sessionId
    && p.payments.some((payment) => payment.noSession || (payment.sessionId && payment.sessionId !== p.sessionId)) !== (options?.otherSessionForm === true)) {
    meta_data.push({ key: '_wcpos_session', value: p.sessionId });
  }
  // An empty list goes as `[]`: with no `tax_ids`, WCPOS copies the customer's own ids to the new order.
  const tax_ids = p.customer?.taxIds?.map(wooTaxId);
  const billing = { ...(p.customer?.email ? { email: p.customer.email } : {}), ...wooAddress(p.customer?.billing) };
  const shipping = p.customer?.shipping ? wooAddress(p.customer.shipping) : undefined;
  // WCPOS 2.0 pushes only open statuses and strips money keys (v2.0.4 Writers/Pushable_Document.php:36,68-70; Services/
  // Pos_Order_Audit.php:72): a ledger sale is pushed pending, then one `record` per payment (API/V2/Payments_Controller.php:
  // 62-75,138-163; id, method_id, positive amount, matching currency, cash-only tendered: Ledger.php:603-636,1644-1661), or a
  // free sale closed (Payments_Controller.php:69,172-179) with the envelope id at version nibble 8 as its uuid command_id
  // (Money_Command.php:70-72): the same on every retry, never equal to a till's v7 id.
  const money: WooMoneyCommand[] | undefined = !ledger || options?.forPush ? undefined : closes
    ? [{ path: 'close', body: { command_id: `${envelope.id.slice(0, 14)}8${envelope.id.slice(15)}` } }]
    : p.payments.map((payment) => ({ path: 'payments', body: paymentRecordBody({ ...payment, id: payment.clientPaymentId }, p.currency, digits, options?.methods, payment.noSession ? undefined : payment.sessionId || p.sessionId) }));
  return { ...(money ? { money } : {}), payload: {
    ...(ledger ? { status: 'pending', currency: p.currency } : {
      status: 'completed', set_paid: true, currency: p.currency,
      payment_method: cash ? 'pos_cash' : 'pos_card', payment_method_title: cash ? 'Cash' : 'Card',
    }),
    line_items,
    ...(fee_lines.length ? { fee_lines } : {}),
    ...(shipping_lines.length ? { shipping_lines } : {}),
    ...(p.coupons?.length ? { coupon_lines: p.coupons.map(({ code }) => ({ code })) } : {}),
    meta_data,
    ...(p.customer?.customerId && /^\d+$/.test(p.customer.customerId) ? { customer_id: Number(p.customer.customerId) } : {}),
    ...(Object.keys(billing).length ? { billing } : {}),
    ...(shipping ? { shipping } : {}),
    ...(tax_ids ? { tax_ids } : {}),
    // Version 7 (ADR-083): the till froze and cut the note already, and wc/v3 sanitises it; no note, no key.
    ...(typeof p.note === 'string' && p.note.length > 0 ? { customer_note: p.note } : {}),
  } };
}

/** A capability option given as a value or read at push time; absent means closed. */
function capability(flag: boolean | (() => boolean | Promise<boolean>) | undefined): boolean | Promise<boolean> {
  return typeof flag === 'function' ? flag() : flag ?? false;
}

export function createWooCommandTransport(options: WooCommandTransportOptions): {
  send(batch: OrderCreateEnvelope[], context?: { local?: { orders?: ReadonlyMap<string, WooLocalOrder> } }): Promise<WooTransportOutcome>;
} {
  const { call, retry } = createWooCall(options);
  // WCPOS 2.0.0 and later (its pre-releases too) take money only through the ledger; 1.10.x and the fork have none.
  let siteLedger: boolean | undefined;
  // Until /site gives a readable version, its answer is returned so that `send` can retry with it.
  const ledgerStore = async (): Promise<boolean | Answer> => {
    if (options.ledgerPayments !== undefined) return capability(options.ledgerPayments);
    if (siteLedger === undefined) {
      const site = await call('site', { method: 'GET' });
      const ledger = wooLedgerVersion(site.body?.wcpos_version);
      if (ledger === undefined) return site;
      siteLedger = ledger;
    }
    return siteLedger;
  };
  const failed = (answer: Answer, reason: string): WooTransportOutcome => answer.status === 401 || (answer.status === 403 && answer.body?.code === 'rest_forbidden')
    ? { kind: 'unauthorized' } : retry(answer, reason);
  const readStatus = async () => {
    const status = await call('status', { method: 'GET' });
    if (status.status < 200 || status.status >= 300 || status.body === undefined) return failed(status, 'store_status_unknown');
    const flagged = Array.isArray(status.body?.capabilities), capabilities: unknown[] = flagged ? status.body.capabilities : [];
    return { flagged, capabilities, fork: capabilities.includes('order_create_v5') };
  };
  const readSite = async () => {
    const site = await call('site', { method: 'GET' });
    const wcposVersion = site.body?.wcpos_version;
    if (site.status < 200 || site.status >= 300 || wooLedgerVersion(wcposVersion) === undefined) return failed(site, 'store_version_unknown');
    return { wcposVersion };
  };
  const readDecimals = async () => {
    const stores = await call('stores', { method: 'GET' });
    if (stores.status < 200 || stores.status >= 300 || !Array.isArray(stores.body)) return failed(stores, 'store_decimals_unknown');
    return { decimals: stores.body[0]?.price_num_decimals as unknown };
  };
  return {
    async send(batch, context) {
      if (batch.length === 0) return { kind: 'results', results: [] };
      let ledger: boolean | Answer | undefined;
      let methods: WooRecordMethods | undefined;
      let statusRead: Awaited<ReturnType<typeof readStatus>> | undefined, siteRead: Awaited<ReturnType<typeof readSite>> | undefined;
      let decimalsRead: Awaited<ReturnType<typeof readDecimals>> | undefined;
      let coupons: boolean | undefined, cashRounding: boolean | undefined, split: boolean | undefined;
      const results: CommandResult[] = [];
      for (const envelope of batch) {
        // Every exemption refusal uses an exemption-specific, non-reopenable code.
        if (envelope.payload.taxExempt && envelope.payload.pricesIncludeTax) {
          results.push({ id: envelope.id, status: 'rejected', error: { code: 'invalid_payload', data: { storeCode: 'tax_exempt_inclusive' },
            message: "This store's prices include tax; WooCommerce tax exemption is only carried where prices exclude it. Complete the sale without it." } });
          continue;
        }
        if (envelope.payload.taxExempt && envelope.payload.coupons?.length) {
          results.push({ id: envelope.id, status: 'rejected', error: { code: 'invalid_payload', data: { storeCode: 'tax_exempt_coupons' },
            message: 'WooCommerce tax exemption is not carried with coupons on this store. Remove the coupons, or complete the sale without exemption.' } });
          continue;
        }
        if (envelope.payload.taxExempt !== undefined) {
          statusRead ??= await readStatus();
          if ('kind' in statusRead) return results.length ? { kind: 'results', results } : statusRead;
          siteRead ??= await readSite();
          if ('kind' in siteRead) return results.length ? { kind: 'results', results } : siteRead;
          if (!wooTaxExemptGate({ ...statusRead, ...siteRead, pricesIncludeTax: false })) {
            results.push({ id: envelope.id, status: 'rejected', error: { code: 'invalid_payload',
              message: "This store's WooCommerce connector does not carry tax exemption yet; complete the sale without it.", data: { storeCode: 'tax_exempt_unsupported' } } });
            continue;
          }
        }
        ledger ??= await ledgerStore();
        if (typeof ledger !== 'boolean') {
          if (results.length) return { kind: 'results', results };
          // As the register transport's shared() does: an expired or refused token asks for sign-in.
          if (ledger.status === 401 || (ledger.status === 403 && ledger.body?.code === 'rest_forbidden')) return { kind: 'unauthorized' };
          return ledger.status >= 200 && ledger.status < 300
            ? { kind: 'retry', reason: 'store_version_unknown' } : retry(ledger, `status_${ledger.status}`);
        }
        if (envelope.payload.coupons?.length && (coupons ??= await capability(options.acceptsCoupons ?? true))) {
          siteRead ??= await readSite();
          if ('kind' in siteRead) return results.length ? { kind: 'results', results } : siteRead;
          coupons = wooPluginSupportsCoupons(siteRead.wcposVersion);
        }
        if (envelope.payload.coupons?.length && !coupons) {
          results.push({ id: envelope.id, status: 'rejected', error: { code: 'coupon_invalid',
            message: "This store's WooCommerce POS plugin does not accept coupons (1.9.0 or later is needed). Remove the coupon and complete the sale again.",
            data: { storeCode: 'coupons_unsupported' } } });
          continue;
        }
        // ADR-094: never dropped, which would push a wrong total; nothing is proven on a WCPOS 2.0 (ledger) store.
        if (envelope.payload.cashRoundings !== undefined && !ledger && (cashRounding ??= await capability(options.acceptsCashRounding ?? true))) {
          statusRead ??= await readStatus();
          if ('kind' in statusRead) return results.length ? { kind: 'results', results } : statusRead;
          siteRead ??= await readSite();
          if ('kind' in siteRead) return results.length ? { kind: 'results', results } : siteRead;
          cashRounding = wooCashRoundingGate({ ...statusRead, ...siteRead });
        }
        if (envelope.payload.cashRoundings !== undefined && (!cashRounding || ledger)) {
          results.push({ id: envelope.id, status: 'rejected', error: { code: 'invalid_payload', message: ledger
            ? 'WooCommerce POS 2.0 does not carry cash rounding; complete the sale without it.'
            : "This store's WooCommerce connector does not carry cash rounding; complete the sale without it.",
          data: { storeCode: 'cash_rounding_unsupported' } } });
          continue;
        }
        let paymentsList = false;
        if (envelope.payload.payments.length > 1 && (split ??= await capability(options.acceptsPaymentsList ?? true))) {
          // A 2.0 store's ledger takes one record per payment, and no released plugin advertises the list (#3500).
          if (ledger) paymentsList = true;
          else {
            statusRead ??= await readStatus();
            if ('kind' in statusRead) return results.length ? { kind: 'results', results } : statusRead;
            paymentsList = wooMultiplePaymentsGate(statusRead.capabilities);
          }
        }
        // A split the store would round is refused here, before an order exists.
        if (ledger && paymentsList) {
          decimalsRead ??= await readDecimals();
          if ('kind' in decimalsRead) return results.length ? { kind: 'results', results } : decimalsRead;
          const digits = wooDigits(envelope.payload), step = wooPaymentStep(decimalsRead.decimals, digits);
          const unkept = envelope.payload.payments.find(({ amountMinor }) => amountMinor % step !== 0);
          if (unkept) {
            results.push({ id: envelope.id, status: 'rejected', error: { code: 'invalid_payload', data: { storeCode: 'price_decimals' },
              message: `This store keeps payments in steps of ${wooMajor(step, digits)}, so it cannot take one of ${wooMajor(unkept.amountMinor, digits)}. This send made no order. Raise the store's number of decimals for prices, then retry the sale.` } });
            continue;
          }
        }
        if (ledger && !methods && envelope.payload.payments.some(({ methodId }) => methodId !== undefined && methodId !== 'pos_cash' && methodId !== 'pos_card')) {
          const answer = await call('payment-methods', { method: 'GET' });
          if (answer.status >= 200 && answer.status < 300 && !answer.aborted && Array.isArray(answer.body?.methods)) methods = wooRecordMethods(answer.body);
          else if (answer.status === 404) methods = new Map();
          else return results.length ? { kind: 'results', results } : failed(answer, 'payment_methods_unknown');
        }
        const local = context?.local?.orders?.get(envelope.id), mapOptions = { paymentsList, ledger, methods };
        const mapped = toWooOrderPayload(envelope, local, mapOptions);
        if ('error' in mapped) {
          results.push({ id: envelope.id, status: 'rejected', error: mapped.error });
          continue;
        }
        let outcome: WooTransportOutcome;
        const push = (payload: Record<string, unknown>) => call('push/orders', { method: 'POST', body: { mutationId: envelope.id, operation: 'create', collection: 'orders',
          recordId: envelope.payload.clientOrderId, baseRevision: null, payload } });
        let pushed = await push(mapped.payload);
        // The store ties a mutationId to the first envelope it got, and the order names its session only while a payment names
        // another one. The till names that one only until its report goes, so a sale whose answer was lost can come back in the
        // other form. This code means the store wrote nothing for this request: the sale goes once more in the other form. With
        // a `noSession` payment the form never changes, so the refusal stands.
        if (ledger && pushed.status === 422 && pushed.body?.code === 'woo_rxdb_sync_bad_mutation_id' && envelope.payload.sessionId
          && !envelope.payload.payments.some((payment) => payment.noSession) && mapped.money?.every((command) => command.path === 'payments')) {
          const other = toWooOrderPayload(envelope, local, { ...mapOptions, otherSessionForm: true });
          if (!('error' in other)) pushed = await push(other.payload);
        }
        const { status, body } = pushed;
        if (status === 0) outcome = retry(pushed, 'network');
        else if (status === 401) outcome = { kind: 'unauthorized' };
        // WCPOS 2.0.4 refuses a till below its protocol: 426 wcpos_update_required (Services/Protocol_Gate.php:15-17).
        else if (status === 426 && body?.code === 'wcpos_update_required') outcome = { kind: 'refused', status, reason: body?.message ?? body.code };
        // A 2.0 store refuses a legacy `completed` push (API/V2/Writers/Pushable_Document.php:100-105): it was upgraded under this transport.
        else if (!ledger && status === 422 && body?.code === 'wcpos_status_not_pushable' && options.ledgerPayments === undefined) { siteLedger = undefined; outcome = retry(pushed, 'ledger_store_detected'); }
        else if (![200, 201, 400, 422, 403, 413, 415].includes(status)) outcome = retry(pushed, `status_${status}`);
        else if (status === 200 || status === 201) {
          const doc = body?.document;
          const totalMinor = wooMinorFromDecimal(String(doc?.total), envelope.payload.currency);
          // The push answers { document, currentRevision } (v2.0.4 API/V2/Write_Controller.php:767-783).
          let revision = body?.currentRevision;
          if (doc?.id == null || totalMinor === undefined || (mapped.money && (typeof revision !== 'string' || !revision))) {
            outcome = retry(pushed, pushed.aborted ? 'timeout' : 'bad_body');
          } else {
            const orderId = String(doc.id), displayId = String(doc.number ?? doc.id);
            // v2.0.4 leaves an under-covered order pos-partial (Projection.php:72-78) and refuses an over-covering record (Ledger.php:662-699).
            if (ledger && totalMinor !== envelope.payload.totalMinor) {
              const tillMinor = envelope.payload.totalMinor, digits = wooDigits(envelope.payload);
              results.push({ id: envelope.id, status: 'rejected', error: { code: 'invalid_payload', message: `WooCommerce order #${displayId} totals ${wooMajor(totalMinor, digits)} but the till charged ${wooMajor(tillMinor, digits)}; no payment was recorded on it.`,
                data: { orderId, displayId, storeCode: 'total_mismatch', tillMinor, serverMinor: totalMinor } } });
              continue;
            }
            let failed: Answer | undefined;
            let recorded = 0;
            // What the store kept, by its answers; NaN once one of them does not say.
            let keptMinor = 0;
            for (const [index, command] of (mapped.money ?? []).entries()) {
              const path = `orders/${orderId}/${command.path}`;
              let answer = await call(path, { method: 'POST', body: { ...command.body, revision } });
              // A stale revision is resent once, same body, with the server's (Command_Log.php:256-275); the
              // fingerprint leaves out command_id and revision (Command_Log.php:47-48), so the resend is the same command.
              const stale = answer.status === 409 && answer.body?.code === 'wcpos_revision_stale' ? answer.body?.data?.currentRevision : undefined;
              if (typeof stale === 'string' && stale) {
                revision = stale;
                answer = await call(path, { method: 'POST', body: { ...command.body, revision } });
              }
              // An older till build may have recorded this payment without the session. The store replays only the body it knows.
              // The session may differ now too: the till names the session that took a payment only until that session's report goes,
              // so an attempt whose answer was lost may have recorded it under another one. A payment the till counts in no session
              // (`noSession`) is never sent again: the store counts it in one, which the cashier must see.
              const payment = command.body.payment as ReturnType<typeof paymentRecordBody>['payment'] | undefined;
              if (answer.status === 422 && answer.body?.code === 'wcpos_command_conflict' && payment && !envelope.payload.payments[index]?.noSession) {
                const replay = conflictReplay(payment, answer.body);
                if (replay) answer = await call(path, { method: 'POST', body: { payment: replay, revision } });
              }
              // Every 2xx money answer carries the revision after it (Payments_Controller.php:376-405); a refused row is
              // never a 2xx (Payments_Controller.php:154-161, Ledger.php:698).
              if (answer.status >= 200 && answer.status < 300 && typeof answer.body?.revision === 'string' && answer.body.revision) {
                revision = answer.body.revision;
                recorded += 1;
                const kept = answer.body.payment?.amount;
                keptMinor += (typeof kept === 'string' ? wooMinorFromDecimal(kept, envelope.payload.currency) : undefined) ?? NaN;
                continue;
              }
              failed = answer;
              break;
            }
            const code = failed?.body?.code;
            // An order the store could not read may be readable on the next try.
            const terminal = typeof code === 'string' && code !== 'wcpos_order_unreadable' && (code.startsWith('wcpos_') || code === 'rest_invalid_param' || code === 'rest_forbidden');
            if (!failed && mapped.money && mapped.money.length > 1 && keptMinor < totalMinor) {
              const digits = wooDigits(envelope.payload);
              results.push({ id: envelope.id, status: 'rejected', error: { code: 'invalid_payload',
                message: `WooCommerce order #${displayId} was created and its payments were recorded as ${wooMajor(keptMinor, digits)} of ${wooMajor(totalMinor, digits)}: the store rounded them.`,
                data: { orderId, displayId, storeCode: 'payments_short', recorded, recordedMinor: keptMinor } } });
              continue;
            }
            if (!failed) {
              const warnings = [];
              if (totalMinor !== envelope.payload.totalMinor) warnings.push({ code: 'total_mismatch' as const, expectedMinor: envelope.payload.totalMinor, serverMinor: totalMinor });
              // Woo has no cashier check: the sale goes without the id and the drop is recorded (desk ruling Q3, 2026-12-15).
              if (envelope.payload.cashierCheckId !== undefined) warnings.push({ code: 'cashier_check_refused' as const, cashierCheckId: envelope.payload.cashierCheckId, reason: 'unsupported' });
              results.push({ id: envelope.id, status: 'applied', serverRefs: { orderId, displayId, totalMinor },
                ...(warnings.length ? { warnings } : {}) });
              continue;
            } else if (failed.status === 401) outcome = { kind: 'unauthorized' };
            // The store was rolled back below 2.0 under this transport: /site is read again.
            else if (failed.status === 404 && code === 'rest_no_route') { siteLedger = undefined; outcome = retry(failed, 'ledger_route_missing'); }
            // A retry resends the whole envelope: the push replays by mutationId (Write_Controller.php:153-157,219-240)
            // and a recorded payment by its id, whatever revision it carries (Ledger.php:585-595, Command_Log.php:93-112).
            // Lock busy: Order_Lock.php:136-147, Payments_Controller.php:103-105.
            // Only known refusals are terminal: `Payments_Controller.php:394-398` answers a failed re-read after the effect stood as a plain 4xx; a replay answers the stored outcome.
            else if (failed.status < 400 || failed.status >= 500 || (failed.status === 409
              && ['wcpos_revision_stale', 'wcpos_payment_locked', 'woo_rxdb_sync_record_locked'].includes(code)) || !terminal) {
              outcome = retry(failed, failed.status >= 200 && failed.status < 300 ? (failed.aborted ? 'timeout' : 'bad_body') : code ?? `status_${failed.status}`);
            } else {
              // Stock is held on record and close (Ledger.php:701-705,1848-1852; Services/Stock_Validator.php:382-392).
              results.push({ id: envelope.id, status: 'rejected', error: {
                code: failed.status === 400 && code === 'wcpos_insufficient_stock' ? 'insufficient_stock' : 'invalid_payload',
                message: `WooCommerce order #${displayId} was ${recorded === 0 ? 'created but not paid' : `created and part paid (${recorded} of ${mapped.money!.length} payments recorded)`}: ${failed.body?.message ?? code ?? `status_${failed.status}`}`,
                data: { orderId, displayId, storeCode: code ?? `status_${failed.status}`, ...(recorded ? { recorded } : {}) } } });
              continue;
            }
          }
        } else if (status === 400 && body?.code === 'woocommerce_rest_invalid_coupon') {
          const message = decodeCouponMessage(body?.message), quoted = /"([^"]*)"/.exec(message)?.[1];
          const couponCode = envelope.payload.coupons?.find(({ code }) => code.toLowerCase() === quoted?.toLowerCase())?.code;
          results.push({ id: envelope.id, status: 'rejected', error: { code: 'coupon_invalid', message,
            data: { storeCode: body.code, ...(couponCode ? { couponCode } : {}) } } });
          continue;
        } else if (status === 400 || status === 422) {
          results.push({ id: envelope.id, status: 'rejected', error: {
            code: status === 400 && body?.code === 'wcpos_insufficient_stock' ? 'insufficient_stock' : 'invalid_payload',
            message: body?.message ?? `status_${status}`,
          } });
          continue;
        } else {
          outcome = { kind: 'refused', status, reason: body?.message ?? body?.code ?? `status_${status}` };
        }
        return results.length ? { kind: 'results', results } : outcome;
      }
      return { kind: 'results', results };
    },
  };
}
