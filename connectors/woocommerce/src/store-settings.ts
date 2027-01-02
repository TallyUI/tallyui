import { ConnectorUnauthorizedError, StoreSettingsError, minorUnitDigits, woocommerceTax } from '@tallyui/core';
import type { MoneyFormat, ServerCapabilities, StoreSettings, SyncContext } from '@tallyui/core';
import { WOO_CURRENCY_SYMBOLS } from './currency-symbols';
import { readWooSiteInfo, wooTimezone } from './site-info';
import { throwIfUnauthorized } from './unauthorized';

/** The highest order.create version the WooCommerce transport maps without coupons: v4's net discounts, and v5's fees, shipping and custom lines (WCPOS push/orders; orders #146, #161). A store with coupons gets 8 (`WOO_TAX_ADDRESS_ORDER_CREATE_VERSION`): 6 adds coupons (ADR-077 d4a-woo), 7 the note, 8 the tax address. */
export const WOO_ORDER_CREATE_VERSION = 5;
/** Version 7 is version 6 plus the sale note (ADR-083), mapped to WooCommerce's customer_note; a store takes it wherever it takes 6. Version 6 is version 5 plus coupons: it needs both order_create_v5 and the coupons gate. */
export const WOO_NOTE_ORDER_CREATE_VERSION = 7;
/** Version 8 is version 7 plus the tax address and the customer's addresses (#722), sent as WCPOS's `_woocommerce_pos_tax_based_on`
 *  meta with the order's billing and shipping, which push/orders already passes through; a store takes it wherever it takes 7. */
export const WOO_TAX_ADDRESS_ORDER_CREATE_VERSION = 8;
// The order.create version a store gets unless /status lists order_create_v5 (TallyUI fork), /site reports stock 2.0.4+ on the 2.0 line (then 6) or, with no capabilities list, stock 1.10.20+ (then 7).
const WOO_BASE_ORDER_CREATE_VERSION = 3;
// The first woocommerce-pos release whose coupon recalculation keeps the POS price (ADR-077 amendment 4, R2: 1.9.0, 2026-05-15).
const WOO_COUPONS_MIN_PLUGIN: readonly [number, number, number] = [1, 9, 0];
// Stock 1.10.20 took order.create v3-v7 to the cent without capability flags (20 Nov stock proof; Front desk ruling, 2026-11-20).
const WOO_ORDER_LINES_FLOOR: readonly [number, number, number] = [1, 10, 20];
// The version route stops at 7: v8's tax address is unproven, stock /stores answers `base` (20 Nov stock proof; desk ruling).
const WOO_ORDER_LINES_VERSION_CAP = 7;
// Stock 2.0.4 took order.create v3-v6 without the order_create_v5 flag (20 Nov stock 2.0.4 proof; Front desk ruling, 2026-11-20).
const WOO_ORDER_LINES_20_FLOOR: readonly [number, number, number] = [2, 0, 4];
// Stock 2.0.7 took order.create 7's note and 8's tax address on the ledger path; 9 adds no Woo bytes (Woo coupons carry no
// lines, order-create contract v9); 10 records the till's own payment method id when the store lists it as recordable,
// else pos_cash/pos_card; 11 sends the customer's addresses on a sale not taxed by address: stock 2.0.7 stores them and taxes on the base;
// 12 sends the customer's tax ids, order custom fields (is_vat_exempt dropped) and an edited catalogue SKU as `_sku` line meta
// (3 Dec 2026 stock 2.0.7 proof, PR body)
// (2 Dec 2026 stock 2.0.7 proofs, PR bodies; Front desk ruling, 2026-12-02: Woo carriage lane).
// 13 is 12 plus taxExemptReason, which this connector does not declare or map (no capability on Woo without Paul; desk ruling, 3 Dec 2026), so the till never builds 13 for Woo and the bytes are 12's.
// Inclusive-price stores get the same version: the 3 Dec 2026 stock 2.0.7 proof (#1667) taxed a CA-base store's NY sale to the cent, with woocommerce_adjust_non_base_location_prices on and off (WCPOS stores the net the till sends). The till keeps one gross at every location (10.00 for that NY customer, where WooCommerce's default checkout charges 10.47); #1715 tracks it.
const WOO_ORDER_CREATE_20_9_FLOOR: readonly [number, number, number] = [2, 0, 7];
// 14 is 13 plus a custom line's virtual and downloadable, written into `_woocommerce_pos_data` as v2 does; WCPOS has read them since 1.9.0 (ADR-099 d7).
const WOO_LEDGER_ORDER_CREATE_VERSION = 14;
// 15 is 14 plus cashierCheckId, which this connector does not map: the transport sends the sale without it and adds a
// cashier_check_refused warning, reason 'unsupported' (desk ruling Q3, 2026-12-15). 16 is 15 plus a fractional line
// quantity, declared only with the store's decimal_qty on: WCPOS 2.0.7 retypes a wc/v3 line quantity to a number then
// (includes/Services/Decimal_Quantities.php:47-48,66-67 at v2.0.7). ADR-091.
const WOO_DECIMAL_ORDER_CREATE_VERSION = 16;
/**
 * The WCPOS versions where a payment without a session leaves the session's expected cash and stays in the report's sales total
 * and the register's running total. None so far: WCPOS 2.0.12 adds up all three from the same payments. Measured, not promised
 * by the plugin, so the whole version must match: no floor. Add a version only when `scripts/woo-payment-without-session.mjs`
 * ends with `all rows as expected` on it, with the row it prints in `scripts/payment-without-session.measured.json`.
 */
export const WOO_PAYMENT_WITHOUT_SESSION_VERSIONS: readonly unknown[] = [];
/**
 * The WCPOS versions where a payment that names another session than its sale's counts in the session it names, in the report's
 * expected cash and sales, and only there. Measured, not promised by the plugin, so the whole version must match: no floor.
 * Add a version only when `transport-payment-session.live.test.ts` passes on it, with its rows in
 * `scripts/payment-session.measured.json`.
 */
export const WOO_PAYMENT_SESSION_VERSIONS: readonly unknown[] = ['2.0.12'];
const WOO_TAX_EXEMPT_20_FLOOR: readonly [number, number, number] = [2, 0, 5];
// Stock 2.0.4 to 2.0.6 stop at 6: v7's note and v8's tax address were proven only from 2.0.7 (20 Nov stock 2.0.4 proof; desk ruling).
const WOO_ORDER_LINES_20_CAP = 6;

/** Whether a /site wcpos_version is a WCPOS 2.0+ (ledger) store; undefined when the version cannot be read. */
export function wooLedgerVersion(version: unknown): boolean | undefined {
  const major = typeof version === 'string' ? /^(\d+)\.\d+(?:\.\d+)?(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/.exec(version.trim())?.[1] : undefined;
  return major === undefined ? undefined : Number(major) >= 2;
}

/** True when the version is at or above the floor; a prerelease of the floor itself is below it. */
function atLeast(version: unknown, floor: readonly [number, number, number]): boolean {
  if (typeof version !== 'string') return false;
  const match = /^(\d+)\.(\d+)(?:\.(\d+))?(-[0-9A-Za-z.-]+)?(\+[0-9A-Za-z.-]+)?$/.exec(version.trim());
  if (!match) return false;
  const parts: readonly [number, number, number] = [Number(match[1]), Number(match[2]), Number(match[3] ?? 0)];
  for (let index = 0; index < parts.length; index++) {
    if (parts[index] > floor[index]) return true;
    if (parts[index] < floor[index]) return false;
  }
  return !match[4];
}

export function wooPluginSupportsCoupons(version: unknown): boolean {
  return atLeast(version, WOO_COUPONS_MIN_PLUGIN);
}

/** WCPOS 2.0.0 and later serve wcpos/v2/refunds; a 2.0.0 prerelease, a 1.x or an unreadable version does not count. */
export function wooPluginSupportsRefunds(version: unknown): boolean {
  return atLeast(version, [2, 0, 0]);
}

/** WCPOS 2.0.4 and later: the push/orders update and Protocol 3 gate ADR-100's order edit needs (condition 2). */
export function wooPluginSupportsOrderEdit(version: unknown): boolean {
  return atLeast(version, [2, 0, 4]);
}

/** The order-pay page and form handler are unchanged since WCPOS 2.0.6. The read requires 2.0.7+ because it relies on the _wcpos_payments ledger and gateway attempts in the 2.0.7 ledger lane. */
export function wooPluginSupportsOrderPay(version: unknown): boolean {
  return atLeast(version, [2, 0, 7]);
}

/** WCPOS 2.0.8 applies stock changes as deltas so a count edit preserves intervening sales. */
export function wooPluginSupportsStockDelta(version: unknown): boolean {
  return atLeast(version, [2, 0, 8]);
}

/** WCPOS 2.0.11 is the first version declared for a returned line in a sale (quantity -1 or less); the store runs were on 2.0.12, to the cent. */
export function wooPluginSupportsReturnLines(version: unknown): boolean {
  return atLeast(version, [2, 0, 11]);
}

/** A plain `1.10.N` with N >= 20 and no prerelease or build suffix: the stock 1.10 line the version route serves. */
export function wooOnOrderLinesLine(version: unknown): boolean {
  return typeof version === 'string' && /^1\.10\.\d+$/.test(version.trim()) && atLeast(version, WOO_ORDER_LINES_FLOOR);
}

/** A plain `2.0.N` with N >= 4 and no prerelease or build suffix: the stock 2.0 line the version route serves, capped at WOO_ORDER_LINES_20_CAP below 2.0.7 and WOO_LEDGER_ORDER_CREATE_VERSION from 2.0.7. */
export function wooOnOrderLines20Line(version: unknown): boolean {
  return typeof version === 'string' && /^2\.0\.\d+$/.test(version.trim()) && atLeast(version, WOO_ORDER_LINES_20_FLOOR);
}

// 2026-11-27: is_vat_exempt zeroed product, fee and shipping tax on exclusive stock 1.10.20 and 2.0.5; 2.0.4 and the fork were not probed.
export function wooTaxExemptGate({ flagged, fork, pricesIncludeTax, wcposVersion }: { flagged: boolean | undefined; fork: boolean; pricesIncludeTax: boolean; wcposVersion: unknown }): boolean {
  return flagged !== undefined && !fork && !pricesIncludeTax && (wooOnOrderLinesLine(wcposVersion)
    || (wooOnOrderLines20Line(wcposVersion) && atLeast(wcposVersion, WOO_TAX_EXEMPT_20_FLOOR)));
}

export function wooCashRoundingGate({ fork, wcposVersion }: { fork: boolean; wcposVersion: unknown }): boolean {
  return fork && wooLedgerVersion(wcposVersion) === false;
}

export function wooMultiplePaymentsGate(capabilities: readonly unknown[]): boolean {
  return capabilities.includes('order_payments_list');
}

/** The step, in minor units, of the payments a WCPOS 2.0 store keeps: `decimals` is its `price_num_decimals`, `digits` the sale's.
 * Fewer decimals than digits give a step above 1; anything else, a value that is not a whole number included, gives 1. */
export function wooPaymentStep(decimals: unknown, digits: number): number {
  return Number.isInteger(decimals) && (decimals as number) >= 0 && (decimals as number) < digits ? 10 ** (digits - (decimals as number)) : 1;
}

export async function wooStoreSettings(context: SyncContext): Promise<StoreSettings> {
  try {
    const init = { method: 'GET', headers: context.headers, signal: context.signal };
    const storesResponse = await (context.fetch ?? globalThis.fetch)(`${context.baseUrl}/stores`, init);
    throwIfUnauthorized(storesResponse, 'stores');
    if (!storesResponse.ok) throw new Error(`WooCommerce stores: HTTP ${storesResponse.status}`);
    const stores = await storesResponse.json();
    if (!Array.isArray(stores) || stores.length === 0) throw new Error('WooCommerce stores: expected a non-empty array');
    const store = stores[0];
    const currency = store.currency.toUpperCase();
    const moneyFormat: MoneyFormat = {
      ...(['left', 'right', 'left_space', 'right_space'].includes(store.currency_pos) ? { position: store.currency_pos } : {}),
      ...(typeof store.price_thousand_sep === 'string' ? { thousandSeparator: store.price_thousand_sep } : {}),
      ...(typeof store.price_decimal_sep === 'string' ? { decimalSeparator: store.price_decimal_sep } : {}),
      ...(Number.isInteger(store.price_num_decimals) && store.price_num_decimals >= 0 ? { decimals: store.price_num_decimals } : {}),
      ...(WOO_CURRENCY_SYMBOLS[currency] !== undefined ? { symbol: WOO_CURRENCY_SYMBOLS[currency] } : {}),
    };
    const digits = minorUnitDigits(currency);
    if (typeof store.price_num_decimals === 'number' && store.price_num_decimals !== digits) {
      console.warn(`WooCommerce price_num_decimals is ${store.price_num_decimals}; the till rounds ${currency} to ${digits} digits`);
    }

    const classesResponse = await (context.fetch ?? globalThis.fetch)(`${context.baseUrl}/taxes/classes`, init);
    throwIfUnauthorized(classesResponse, 'tax classes');
    if (!classesResponse.ok) throw new Error(`WooCommerce tax classes: HTTP ${classesResponse.status}`);
    const classes = await classesResponse.json();
    if (!Array.isArray(classes)) throw new Error('WooCommerce tax classes: expected an array');

    // `/site` is asked only when the store has no usable zone of its own (an empty one means "as the site"); a failed read leaves the zone out.
    const timezone = wooTimezone(store, undefined) ?? (await readWooSiteInfo(context))?.timezone;

    const taxRates: NonNullable<StoreSettings['taxRates']> = {};
    /** Simple-rate view for strategies other than `woocommerce`; the WooCommerce strategy reads `taxRates`. */
    const taxRatesPpm: StoreSettings['taxRatesPpm'] = { default: 0 };
    const settings: StoreSettings = {
      currency,
      pricesIncludeTax: store.prices_include_tax === 'yes',
      taxRoundAtSubtotal: store.tax_round_at_subtotal === 'yes',
      calcDiscountsSequentially: (store.woocommerce_calc_discounts_sequentially ?? store.calc_discounts_sequentially) === 'yes',
      preventOverselling: store.prevent_overselling === true,
      ...(Object.keys(moneyFormat).length > 0 ? { moneyFormat } : {}),
      ...(timezone !== undefined ? { timezone } : {}),
      ...(typeof store.shipping_tax_class === 'string' ? { shippingTaxClass: store.shipping_tax_class } : {}),
      taxClassSlugs: classes.map((row) => row.slug),
      taxClasses: classes.map((row) => ({ slug: row.slug, name: typeof row.name === 'string' && row.name !== '' ? row.name : row.slug })),
      taxRates,
      taxRatesPpm,
    };
    if (store.calc_taxes !== 'yes') return settings;
    // The per-store basis WCPOS v2's till reads, not WooCommerce's woocommerce_tax_based_on option.
    settings.taxBasedOn = woocommerceTax.normalizeTaxBasedOn(store.tax_based_on);

    const rates: woocommerceTax.WooTaxRate[] = [];
    for (let page = 1; page <= 100; page++) {
      const response = await (context.fetch ?? globalThis.fetch)(`${context.baseUrl}/taxes?per_page=100&page=${page}&orderby=order&order=asc`, init);
      throwIfUnauthorized(response, 'taxes');
      if (!response.ok) throw new Error(`WooCommerce taxes: HTTP ${response.status}`);
      const rows = await response.json();
      if (!Array.isArray(rows)) throw new Error('WooCommerce taxes: expected an array');
      rates.push(...rows.map((row: woocommerceTax.WooTaxRate) => ({
        ...row, postcodes: row.postcodes ?? [], cities: row.cities ?? [],
      })));
      if (rows.length < 100) break;
    }
    // Every rate, unfiltered, for an app's "all tax rates" table (#669); WooCommerce's empty country, state or list means any.
    settings.allTaxRates = rates.map((rate) => ({
      id: String(rate.id),
      name: rate.name,
      rate: rate.rate,
      location: {
        ...(rate.country ? { country: rate.country } : {}),
        ...(rate.state ? { region: rate.state } : {}),
        ...(rate.postcodes.length > 0 ? { postcodes: rate.postcodes } : {}),
        ...(rate.cities.length > 0 ? { cities: rate.cities } : {}),
      },
      taxClass: woocommerceTax.normalizeTaxClass(rate.class),
      priority: rate.priority,
      compound: rate.compound,
      shipping: rate.shipping,
    }));

    const taxAddress = store.tax_address;
    let address = taxAddress && typeof taxAddress === 'object' && typeof taxAddress.country === 'string' && taxAddress.country.length > 0
      ? taxAddress
      : { country: store.store_country, state: store.store_state, postcode: store.store_postcode, city: store.store_city };
    if (!address.country) {
      console.warn('WooCommerce has no tax or store country; matching tax rates with an empty address');
      address = {};
    }
    const text = (value: unknown): string => (typeof value === 'string' ? value : '');
    const baseTaxAddress = { country: text(address.country), state: text(address.state), city: text(address.city), postcode: text(address.postcode) };
    if (baseTaxAddress.country) settings.baseTaxAddress = baseTaxAddress;
    // The whole table, for re-taxing a sale on the customer's address: order.create 8 tells the server which address it was (#722).
    if (baseTaxAddress.country) settings.taxRateTable = rates;
    const matched = woocommerceTax.filterTaxRates(rates, address.country, address.state, address.postcode, address.city);
    for (const rate of matched) {
      const slug = woocommerceTax.normalizeTaxClass(rate.class);
      (taxRates[slug] ??= []).push({
        id: rate.id,
        code: [rate.country, rate.state, rate.name || 'TAX', String(rate.priority)].filter(Boolean).join('-').toUpperCase(),
        label: rate.name,
        rate: rate.rate,
        priority: rate.priority,
        compound: rate.compound,
        shipping: rate.shipping,
      });
      const key = slug === 'standard' ? 'default' : slug;
      taxRatesPpm[key] = (taxRatesPpm[key] ?? 0) + Math.round(Number(rate.rate) * 10000);
    }
    return settings;
  } catch (error) {
    if (error instanceof ConnectorUnauthorizedError) throw error;
    throw new StoreSettingsError('failed', error instanceof Error ? error.message : String(error));
  }
}

// WCPOS 2.0.4 asks for approval when ABS(variance) > threshold for any `^\d+(\.\d+)?$` string, "0" included
// (Register_Session_Store.php:400-405). A till counts whole minor units, so the threshold is truncated, never rounded.
export function wooThresholdMinor(value: unknown, currency: unknown): number | undefined {
  if (typeof value !== 'string' || typeof currency !== 'string' || !/^\d+(\.\d+)?$/.test(value)) return undefined;
  const digits = minorUnitDigits(currency);
  const [whole, fraction = ''] = value.split('.');
  const minor = Number(whole + fraction.slice(0, digits).padEnd(digits, '0'));
  return Number.isSafeInteger(minor) ? minor : undefined;
}

export async function readWooCapabilities(context: SyncContext): Promise<ServerCapabilities | undefined> {
  try {
    const response = await (context.fetch ?? globalThis.fetch)(`${context.baseUrl}/stores`, {
      method: 'GET', headers: context.headers, signal: context.signal,
    });
    throwIfUnauthorized(response, 'stores');
    if (!response.ok) return undefined;
    const stores = await response.json();
    if (!Array.isArray(stores) || !stores[0] || typeof stores[0] !== 'object' || Array.isArray(stores[0])) return undefined;
    let multiplePayments = false;
    let capabilities: unknown[] = [];
    // undefined when /status failed; false when it answered without a capabilities array (stock 1.10.x).
    let flagged: boolean | undefined;
    try {
      const status = await (context.fetch ?? globalThis.fetch)(`${context.baseUrl}/status`, {
        method: 'GET', headers: context.headers, signal: context.signal,
      });
      throwIfUnauthorized(status, 'status');
      if (status.ok) {
        const body = await status.json();
        flagged = Array.isArray(body?.capabilities);
        capabilities = flagged ? body.capabilities : [];
        multiplePayments = wooMultiplePaymentsGate(capabilities);
      }
    } catch (error) {
      if (error instanceof ConnectorUnauthorizedError) throw error;
    }
    let coupons = false;
    let wcposVersion: unknown;
    try {
      const site = await (context.fetch ?? globalThis.fetch)(`${context.baseUrl}/site`, {
        method: 'GET', headers: context.headers, signal: context.signal,
      });
      if (site.ok) {
        const body = await site.json();
        wcposVersion = body?.wcpos_version;
        coupons = wooPluginSupportsCoupons(wcposVersion);
      }
    } catch {
      coupons = false;
    }
    const linesVersion = coupons ? WOO_TAX_ADDRESS_ORDER_CREATE_VERSION : WOO_ORDER_CREATE_VERSION;
    const fork = capabilities.includes('order_create_v5');
    // The flag decides when present; else stock 2.0.7+ gets 14, or 16 with decimal_qty on; 2.0.4 to 2.0.6 get 6, stock 1.10.20+ with no array gets 7; a failed /status gets 3.
    const orderCreate = flagged === undefined ? WOO_BASE_ORDER_CREATE_VERSION : fork ? linesVersion
      : wooOnOrderLines20Line(wcposVersion) ? (atLeast(wcposVersion, WOO_ORDER_CREATE_20_9_FLOOR)
        ? (stores[0].decimal_qty === true ? WOO_DECIMAL_ORDER_CREATE_VERSION : WOO_LEDGER_ORDER_CREATE_VERSION) : Math.min(WOO_ORDER_LINES_20_CAP, linesVersion))
      : !flagged && wooOnOrderLinesLine(wcposVersion) ? Math.min(WOO_ORDER_LINES_VERSION_CAP, linesVersion) : WOO_BASE_ORDER_CREATE_VERSION;
    const thresholdMinor = wooThresholdMinor(stores[0].variance_threshold, stores[0].currency);
    return {
      orderCreate,
      taxRounding: { granularity: 'woocommerce', roundAtSubtotal: stores[0].tax_round_at_subtotal === 'yes' },
      // A 2.0 store records each payment through its ledger, so its version is the answer there (#3500); an unreadable one is not.
      // With fewer price decimals than its currency's it rounds each payment, so it does not take several.
      multiplePayments: wooLedgerVersion(wcposVersion) === true
        ? wooPaymentStep(stores[0].price_num_decimals, minorUnitDigits(String(stores[0].currency))) === 1 : multiplePayments,
      // The store lists it only where it works, so no plugin version is read (#3618).
      ...(capabilities.includes('tender_correction') ? { tenderCorrection: true as const } : {}),
      ...(!fork && wooPluginSupportsReturnLines(wcposVersion) ? { returnLines: true as const } : {}),
      coupons,
      ...(wooTaxExemptGate({ flagged, fork, pricesIncludeTax: stores[0].prices_include_tax === 'yes', wcposVersion }) ? { taxExempt: true } : {}),
      // WCPOS v5 takes a fee's, shipping line's and custom line's tax_status and tax_class (orders #146, #161); it has no /tally/v1/info.
      lineTax: { none: true, classes: true },
      // ADR-094: only the fork's order_create_v5 store was shown to take a tax-none ±0.05 Rounding fee line, tax off and on, exclusive
      // and inclusive (22 Nov fork proofs). Stock stores declare nothing: their code was read, not tested.
      // Only on a version that reads as pre-2.0: a 2.0+ (ledger) store's transport refuses cashRoundings, and an unreadable one cannot be classified (desk, 2026-11-24).
      ...(wooCashRoundingGate({ fork, wcposVersion }) ? { cashRounding: true } : {}),
      ...(thresholdMinor !== undefined ? { registerApproval: { thresholdMinor } } : {}),
      // WCPOS 2.0's per-store register_sessions setting: the register transport sends to sessions, movements and closures; 4 because the transport maps openingFloat to breakdowns.opening_float; 5 because it maps countNote to breakdowns.variance_note, which WCPOS 2.0 stores as sent (#1218).
      // Its sessions route takes no `supersedes`, so a take-over would be refused like the first opening.
      ...(stores[0].register_sessions === true ? { register: 5, registerTakeOver: false as const } : {}),
      ...(orderCreate >= WOO_LEDGER_ORDER_CREATE_VERSION ? { customLineFacts: { virtual: true, downloadable: true } } : {}),
      // ADR-091 (amended 2 Dec 2026, desk Q-A): the store's "Enable decimal quantities", only on the stock 2.0.7+ ledger lane, where WCPOS retypes a line quantity to a number.
      ...(orderCreate === WOO_DECIMAL_ORDER_CREATE_VERSION ? { decimalQuantity: 1 as const } : {}),
      // WCPOS 2.0.7+ serves the order-pay page for whole payments through a web gateway.
      ...(wooPluginSupportsOrderPay(wcposVersion) ? { orderPay: true as const } : {}),
      ...(WOO_PAYMENT_WITHOUT_SESSION_VERSIONS.includes(wcposVersion) ? { paymentWithoutSession: 1 as const } : {}),
      ...(WOO_PAYMENT_SESSION_VERSIONS.includes(wcposVersion) ? { paymentSession: 1 as const } : {}),
      // WCPOS copies the customer's ids to a new order whose request has no `tax_ids` (Tax_Id_Writer::snapshot_from_user_to_order,
      // read in 1.9.0 to 2.0.11), so it is not tied to a version or to /status.
      customerTaxIdsCopied: true,
    };
  } catch (error) {
    if (error instanceof ConnectorUnauthorizedError) throw error;
    return undefined;
  }
}
