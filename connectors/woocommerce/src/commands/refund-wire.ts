import { minorUnitDigits, priceRefund, refundableLines, type EarlierRefund, type OrderRefundPayload,
  type OrderRefundWire, type StoreOrder, type SyncContext } from '@tallyui/core';
import { customerRequest } from '../customers';
import { LEDGER_NO_MONEY_STATUSES, minor, paymentLedger, PAYMENT_KINDS, toWooStoreOrder } from '../orders';
import { wooDecimal } from './register-transport';

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
type Gateway = { methodId: string; name: string; cash: boolean };
// `provider`: a payment provider could refund it. `held`: it held money.
type PaymentFacts = { cash: boolean; provider: boolean; held: boolean };
export type WooRefundData = {
  format: 'woo-refund-1'; orderId: string; currency: string; totalMinor: number;
  knownRefundIds: string[]; storeTime?: number;
  gateway: Gateway; payments: Array<Gateway & PaymentFacts & { id: string; page: boolean }>;
  body: {
    amount: string; reason: string; refund_destination: OrderRefundPayload['destination']; api_refund: boolean; api_restock: boolean;
    line_items: Array<{ id: number; quantity: number; refund_total: string; refund_tax: Array<{ id: number; refund_total: string }> }>;
    meta_data: Array<{ key: string; value: string }>;
  };
};

export class WooRefundBuildError extends Error {
  name = 'WooRefundBuildError';
  constructor(readonly field: string, message: string) { super(message); }
}

/** Classifies a payment record row for both the build and the read. */
export function paymentFacts(row: Record<string, unknown>, method: string): PaymentFacts {
  const cash = ('kind' in row ? row.kind : PAYMENT_KINDS[method]) === 'cash';
  // A provider can handle its own manual or cash payments.
  const named = row.provider != null && row.provider !== '';
  return { cash, provider: named || (!cash && row.capture_mode !== 'manual'), held: !LEDGER_NO_MONEY_STATUSES.has(row.status as string) };
}

/** One `payments` entry from a payment record row. The caller has checked that `id` and `method_id` are text. */
export function wirePayment(row: Record<string, unknown>, gateway: Gateway): WooRefundData['payments'][number] {
  const methodId = row.method_id as string;
  return { id: row.id as string, methodId, name: methodId === gateway.methodId ? gateway.name : methodId,
    page: row.capture_mode === 'webview' || row.capture_mode === 'gateway', ...paymentFacts(row, methodId) };
}

/** What the earlier refunds gave back for one order line, in minor units. `counted`: how many refund lines had a quantity.
 * `rates`: the tax per rate id in millionths, or null when a refund's rates can't be read or don't add up to its tax. */
type GivenBack = { net: number; tax: number; counted: number; rates: Map<string, bigint> | null };

/** A store amount of at most six decimals, in millionths; a blank one is 0. */
function millionths(text: unknown): bigint | undefined {
  const match = typeof text === 'string' && /^(?:(-?\d+)(?:\.(\d{1,6}))?)?$/.exec(text);
  return match ? BigInt((match[1] ?? '0') + (match[2] ?? '').padEnd(6, '0')) : undefined;
}

/** Adds a refund line's tax to the rates given back. `sign` makes the line's money count as given. */
function addRates(back: GivenBack, item: { taxes?: unknown; total_tax?: unknown }, sign: number, digits: number) {
  const rows = (Array.isArray(item.taxes) ? item.taxes : []).map(rate => ({ id: String(rate?.id), amount: millionths(rate?.total) }))
    .filter(rate => rate.amount !== 0n);
  let off = millionths(item.total_tax);
  for (const { id, amount } of rows) {
    if (amount === undefined || off === undefined) { back.rates = null; return; }
    off -= amount;
    back.rates?.set(id, (back.rates.get(id) ?? 0n) + BigInt(sign) * amount);
  }
  // Each rate may have been rounded on its own, by half a minor unit at most.
  const allowed = 10n ** BigInt(6 - digits) / 2n * BigInt(Math.max(1, rows.length));
  if (off === undefined || off > allowed || off < -allowed) back.rates = null;
}

const roundingMismatch = () => new WooRefundBuildError('cashRoundingMinor', 'The cash rounding does not match what is left of it on the order.');

/** Whether an order's fee is its cash rounding. Our till names the fee; WCPOS v2 marks it and may translate the name. */
function isRoundingFee(fee: Row & { name?: unknown; tax_status?: unknown } | null): boolean {
  if (!fee || !Number.isSafeInteger(fee.id) || (fee.id as number) <= 0 || millionths(fee.total_tax) !== 0n) return false;
  let mark = Array.isArray(fee.meta_data) && fee.meta_data.find((meta: { key: string }) => meta?.key === '_woocommerce_pos_data')?.value;
  try { if (typeof mark === 'string') mark = JSON.parse(mark); } catch { mark = undefined; }
  return (fee.name === 'Rounding' && fee.tax_status === 'none') || !!mark?.rounding;
}

/** The order's cash rounding fees, in minor units by id. */
function roundingFees(rows: unknown, currency: string) {
  const fees = new Map<string, number>();
  for (const fee of Array.isArray(rows) ? rows : []) {
    if (!fee || typeof fee !== 'object') throw roundingMismatch();
    if (isRoundingFee(fee)) fees.set(String(fee.id), minor(fee.total, currency));
  }
  return fees;
}

const refundedItemId = (row?: { meta_data?: unknown } | null): unknown =>
  Array.isArray(row?.meta_data) ? row.meta_data.find((meta: { key: string }) => meta?.key === '_refunded_item_id')?.value : undefined;

const minorUnit = (digits: number) => 10n ** BigInt(6 - digits);
/** Millionths as a count of minor units, rounded half away from zero: the division cuts towards 0. */
const inUnits = (figure: bigint, unit: bigint) => (figure + (figure < 0n ? -unit : unit) / 2n) / unit;

/** What a refund's figures leave of its amount, in millionths; 0 when they fit. The store writes the rows below 0 and the amount above 0, so they add up to 0. */
function unexplained(amount: bigint, figures: bigint[], digits: number) {
  const unit = minorUnit(digits);
  const off = figures.reduce((sum, figure) => sum + figure, amount);
  const offShown = figures.reduce((sum, figure) => sum + inUnits(figure, unit) * unit, amount);
  // Half a minor unit is allowed. Or the amount is exactly the sum of the figures, each rounded half away from zero at the currency's own
  // decimals. The store's refund form does close to that: it rounds in floating point, at the shop's own number of decimals.
  return 2n * (off < 0n ? -off : off) > unit && offShown !== 0n ? off : 0n;
}

/** Whether a refund's rows leave some of its money unexplained. */
function hasUnnamedMoney(row: { amount?: unknown; line_items?: unknown; shipping_lines?: unknown; fee_lines?: unknown }, digits: number) {
  const lists = [row.line_items, row.shipping_lines ?? [], row.fee_lines];
  if (!lists.every(Array.isArray)) return true;
  const amount = millionths(String(row.amount).replace('-', ''));
  const figures = lists.flat().flatMap(item => [item?.total, item?.total_tax]).map(millionths);
  return amount === undefined || !figures.every(figure => figure !== undefined) || unexplained(amount, figures, digits) !== 0n;
}

type Row = { id?: unknown; total?: unknown; total_tax?: unknown; meta_data?: unknown } | null;
/** A row's money with its tax, in millionths. */
function rowMoney(row: Row) {
  const net = millionths(row?.total), tax = millionths(row?.total_tax);
  return net === undefined || tax === undefined ? undefined : net + tax;
}

const ROW_LISTS = ['line_items', 'shipping_lines', 'fee_lines'] as const;
type RowLists = { [list in typeof ROW_LISTS[number]]?: unknown };
/** The order's rows by list and id, in millionths with tax: what each was sold for, and what refunds took back of it, with the opposite sign. */
type SoldRows = Map<string, { list: string; row: Row; sold: bigint; back: bigint }>;
const rowsIn = (lists: RowLists, list: typeof ROW_LISTS[number]): Row[] => { const rows = lists[list]; return Array.isArray(rows) ? rows : []; };
const soldRows = (order: RowLists): SoldRows => new Map(ROW_LISTS.flatMap(list => rowsIn(order, list).filter(row => row?.id != null)
  .map(row => [`${list} ${row?.id}`, { list, row, sold: rowMoney(row) ?? 0n, back: 0n }] as const)));

/** The part of an earlier refund's money that no row of the order explains, in minor units. Adds what it took back to the rows it names. */
function unnamedMinor(refund: RowLists & { amount?: unknown }, amountMinor: number, sold: SoldRows, digits: number) {
  const figures = ROW_LISTS.flatMap(list => rowsIn(refund, list).flatMap(row => {
    const named = sold.get(`${list} ${refundedItemId(row)}`), money = rowMoney(row);
    if (!named || money === undefined) return [];
    named.back += money;
    // Money above 0 on a row not sold below 0 counts as given back too, as `given` counts it.
    const sign = money > 0n && named.sold >= 0n ? -1n : 1n;
    return [row?.total, row?.total_tax].map(text => sign * (millionths(text) ?? 0n));
  }));
  const unit = minorUnit(digits), amount = millionths(String(refund.amount).replace('-', '')) ?? BigInt(amountMinor) * unit;
  return Math.max(0, Number(inUnits(unexplained(amount, figures, digits), unit)));
}

/** What the rows sold below 0 took off the order and stays unsettled once all its items are back, in minor units. The cash rounding is no deduction.
 * It can only be open as far as shipping and fees stay paid for. What a plain refund gave back (`unnamedRefundedMinor`) is told on its own, and
 * a gift card can have paid without a row: the rows then add up to more than the order's total. */
function unsettledMinor(sold: SoldRows, totalMinor: number, unnamedRefundedMinor: number, digits: number) {
  const left = (figure: bigint) => Math.max(0, Number(inUnits(figure, minorUnit(digits))));
  let open = 0, charges = 0, all = 0n;
  for (const { list, row, sold: was, back } of sold.values()) {
    all += was;
    if (list === 'fee_lines' && isRoundingFee(row)) continue;
    // A refund that gave more on a row sold below 0 took nothing back, so no row leaves more than it took off.
    if (was < 0n && list !== 'shipping_lines') open += left(-was - (back > 0n ? back : 0n));
    if (was > 0n && list !== 'line_items') charges += left(was - (back < 0n ? -back : back));
  }
  const gap = Math.max(0, left(all) - totalMinor);
  return Math.max(0, Math.min(open, charges - unnamedRefundedMinor - gap));
}

/** Whether the rows of all earlier refunds together don't fit what was sold on the order's rows: the cash rounding may be in one of them.
 * The total of a rounding fee has a check of its own, so only its tax is looked at here. */
function hasMisplacedMoney(orderRows: Row[], refundRows: Row[], fees: Map<string, number>, digits: number) {
  const sold = new Map(orderRows.map(row => [String(row?.id), rowMoney(row)]));
  const back = new Map<string, bigint>();
  for (const row of refundRows) {
    const id = String(refundedItemId(row)), money = rowMoney(row);
    if (money === undefined || (fees.has(id) && millionths(row?.total_tax) !== 0n)) return true;
    if ((money || (sold.get(id) ?? 0n) < 0n) && !fees.has(id)) back.set(id, (back.get(id) ?? 0n) + money);
  }
  return [...back].some(([id, money]) => {
    const was = sold.get(id);
    if (was === undefined) return true; // The order does not have this row, or its figures can't be read.
    const left = was + money; // The store writes a refund's row with the opposite sign.
    // How far past nothing left, and past all that was sold. A row sold below 0 that an earlier refund touched, even with no money on it,
    // must have been taken back whole: what is missing may be the cash rounding. One that no refund touched is left alone.
    // This is strict on purpose: when one of two units sold below 0 was honestly taken back, the refund is refused too.
    const over = was < 0n ? [left, -left] : [-left, left - was];
    return over.some(off => 2n * off > 10n ** BigInt(6 - digits)); // Half a minor unit is allowed: the store rounds a refund's tax.
  });
}

/** `roundingLeft`: the rounding fees by id, given only when the refund hands cash rounding back. What the earlier refunds gave comes off it,
 * `unnamed` tells whether one of them does not say what all its money was for, and `rows` has the rows of them all.
 * Always: `unnamedRefundedMinor` is the money they gave back for no row of the order, and `sold` gets what they took back of each row. */
async function earlierRefunds(context: SyncContext, order: StoreOrder, partQuantities: boolean | undefined, sold: SoldRows, roundingLeft?: Map<string, number>) {
  const unreadable = () => new WooRefundBuildError('refunds', 'The store could not show all earlier refunds for this order.');
  const missing = new Set(order.refunds.map(refund => refund.id));
  if (missing.size !== order.refunds.length) throw unreadable();
  const earlier: EarlierRefund[] = [];
  const given = new Map<string, GivenBack>();
  const rows: Row[] = [];
  let refunded = 0, pages = 1, unnamed = false, unnamedRefundedMinor = 0;
  for (let page = 1; page <= pages; page++) {
    const { body, headers } = await customerRequest(context, `refunds?parent=${order.id}&per_page=100&dp=6&page=${page}`, { method: 'GET' });
    if (!Array.isArray(body)) throw unreadable();
    const header = headers.get('X-WP-TotalPages')?.trim();
    const count = header && /^\d+$/.test(header) ? Number(header) : NaN;
    if (Number.isSafeInteger(count) && count >= page) pages = Math.max(pages, count);
    else if (body.length >= 100) throw unreadable();
    for (const row of body) {
      if (!Number.isSafeInteger(row?.id) || row.id <= 0 || !missing.delete(String(row.id))
        || String(row.parent_id) !== order.id || !Array.isArray(row.line_items)) throw unreadable();
      let amountMinor;
      try { amountMinor = Math.abs(minor(row.amount, order.currency)); } catch { throw unreadable(); }
      refunded += amountMinor;
      unnamedRefundedMinor += unnamedMinor(row, amountMinor, sold, minorUnitDigits(order.currency));
      const lines = [];
      for (const item of row.line_items) {
        if (!(partQuantities ? Number.isFinite(item?.quantity) : Number.isSafeInteger(item?.quantity)) || item.quantity > 0) throw unreadable();
        const source = refundedItemId(item);
        if ((typeof source !== 'number' && typeof source !== 'string') || !order.lines.some(line => line.id === String(source))) {
          if (item.quantity === 0) { unnamed = !!roundingLeft; continue; } // An amount alone, and it cannot be put to a line.
          throw unreadable();
        }
        const back = given.get(String(source)) ?? { net: 0, tax: 0, counted: 0, rates: new Map() };
        given.set(String(source), back);
        try {
          const net = minor(item.total, order.currency), tax = minor(item.total_tax, order.currency);
          const sign = net + tax > 0 ? 1 : -1; // The line's sum counts as given back, whatever its sign.
          back.net += sign * net;
          back.tax += sign * tax;
          addRates(back, item, sign, minorUnitDigits(order.currency));
        } catch { throw unreadable(); }
        if (item.quantity === 0) continue; // Money without a returned quantity.
        back.counted++;
        lines.push({ orderLineId: String(source), quantity: -item.quantity });
      }
      earlier.push({ lines });
      if (!roundingLeft) continue;
      if (!Array.isArray(row.fee_lines)) throw unreadable();
      for (const fee of row.fee_lines) {
        const source = String(refundedItemId(fee)), left = roundingLeft.get(source);
        if (!/^[1-9]\d*$/.test(source)) throw unreadable(); // It may be the rounding fee.
        if (left === undefined) continue; // Another fee.
        // The store writes it with the opposite sign of the fee.
        try { roundingLeft.set(source, left + minor(fee.total, order.currency)); } catch { throw unreadable(); }
      }
      unnamed ||= hasUnnamedMoney(row, minorUnitDigits(order.currency));
      rows.push(...[row.line_items, row.shipping_lines, row.fee_lines].filter(Array.isArray).flat());
    }
  }
  if (missing.size) throw unreadable();
  return { earlier, refunded, given, unnamed, rows, unnamedRefundedMinor };
}

type Weight = { id: number; weight: bigint };
const unreadableRates = () => new WooRefundBuildError('refund_tax', 'The tax rates for this item could not be read.');

/** The tax rates of an order line, weighed by the tax sold at each. */
function soldRates(taxes: unknown): Weight[] {
  if (taxes != null && !Array.isArray(taxes)) throw unreadableRates();
  return (taxes ?? []).map(rate => {
    const weight = millionths(rate?.total);
    if (!Number.isSafeInteger(rate?.id) || rate.id <= 0 || weight === undefined || weight < 0n) throw unreadableRates();
    return { id: rate.id, weight };
  });
}

/** The rates weighed by the tax left at each, or undefined when that can't be told. A single rate takes all the tax. */
function ratesLeft(sold: Weight[], given: GivenBack['rates'], taxMinor: number): Weight[] | undefined {
  if (sold.length < 2) return sold;
  if (!given || [...given.keys()].some(id => !sold.some(rate => String(rate.id) === id))) return undefined;
  const left = sold.map(({ id, weight }) => ({ id, weight: weight - (given.get(String(id)) ?? 0n) }));
  return left.some(rate => rate.weight < 0n) || (taxMinor && left.every(rate => !rate.weight)) ? undefined : left;
}

/** Splits an amount by largest remainder. When the amount is not above the sum of the weights, a part can still be up to
 * one minor unit above its weight, if the weights are not whole minor units. */
function split(amountMinor: number, weights: Weight[]) {
  const sum = weights.reduce((total, rate) => total + rate.weight, 0n);
  let leftover = BigInt(amountMinor);
  const shares = weights.map(({ id, weight }) => {
    const product = BigInt(amountMinor) * weight;
    leftover -= product / sum;
    return { id, amount: product / sum, remainder: product % sum };
  });
  // Stable sort breaks ties in rate order. Keep the original order in the body.
  const ranked = [...shares].sort((a, b) => a.remainder > b.remainder ? -1 : a.remainder < b.remainder ? 1 : 0);
  for (let i = 0; i < leftover; i++) ranked[i].amount++;
  return shares.filter(share => share.amount > 0n).map(({ id, amount }) => ({ id, minor: Number(amount) }));
}

function refundTax(rates: Weight[], taxMinor: number, digits: number) {
  if (!taxMinor) return [];
  if (taxMinor < 0 || rates.every(rate => !rate.weight)) throw unreadableRates();
  return split(taxMinor, rates).map(rate => ({ id: rate.id, refund_total: wooDecimal(rate.minor, digits) }));
}

const sumOf = (lines: ReadonlyArray<{ netMinor: number; taxMinor: number }>) => lines.reduce((sum, line) => sum + line.netMinor + line.taxMinor, 0);
const noMoney = () => new WooRefundBuildError('totalMinor', 'The refund must be more than zero.');
const exceeds = () => new WooRefundBuildError('totalMinor', 'The refund exceeds the amount left on the order.');
type Selection = Pick<OrderRefundPayload, 'orderId' | 'lines' | 'shippingMinor' | 'adjustmentMinor' | 'cashRoundingMinor'>;

/** Reads the order and its refunds, and works out what each chosen line gives back: its share, lowered to what is left
 * for the line and then to what is left on the order (ADR-091). The quote and the send both use it, so the store gets
 * what the cashier saw. `totalMinor` is what a send asks for. */
async function workOut(context: SyncContext, payload: Selection & { totalMinor?: number },
  { currency, partQuantities }: {
    currency: string;
    /** Pass true only while the store's decimalQuantity capability is 1, read afresh: with the setting off WooCommerce cuts a quantity to a whole number and still pays all the money. */
    partQuantities?: boolean;
  }) {
  const { orderId, lines, totalMinor } = payload;
  if (!/^\d+$/.test(orderId)) throw new WooRefundBuildError('orderId', 'The order number must contain only digits.');
  if (payload.shippingMinor > 0) throw new WooRefundBuildError('shippingMinor', 'Shipping cannot be refunded here.');
  if (payload.adjustmentMinor !== 0) throw new WooRefundBuildError('adjustmentMinor', 'Refund adjustments are not supported.');
  const roundingMinor = payload.cashRoundingMinor ?? 0;
  if (!Number.isSafeInteger(roundingMinor)) throw roundingMismatch();
  if (totalMinor !== undefined && (!Number.isSafeInteger(totalMinor) || totalMinor <= 0)) throw noMoney();
  if (!lines.length) throw new WooRefundBuildError('lines', 'Select at least one item to refund.');
  const restock = lines[0].restock;
  if (lines.some(line => line.restock !== restock)) {
    throw new WooRefundBuildError('restock', 'Refund restocked items and items that are not restocked separately.');
  }

  const { body, headers } = await customerRequest(context, `orders?include=${orderId}&per_page=1&dp=6`, { method: 'GET' });
  const storeTime = Date.parse(headers.get('Date') ?? '');
  const raw = Array.isArray(body) && body[0];
  if (!raw || String(raw.id) !== orderId) throw new WooRefundBuildError('orderId', `Order ${orderId} was not found.`);
  if (raw.currency !== currency) throw new WooRefundBuildError('currency', `Order currency does not match ${currency}.`);
  let order: StoreOrder;
  try { order = toWooStoreOrder(raw); } catch { throw new WooRefundBuildError('orderId', 'The order could not be read.'); }
  if (!Array.isArray(raw.refunds) || raw.refunds.length !== order.refunds.length) {
    throw new WooRefundBuildError('refunds', 'The earlier refunds on this order could not be read.');
  }

  const methodId = raw.payment_method ?? '';
  const gateway = { methodId, name: raw.payment_method_title ?? methodId, cash: PAYMENT_KINDS[methodId] === 'cash' };
  const ledger = paymentLedger(raw.meta_data);
  const badLedger = () => new WooRefundBuildError('payments', 'The payment record for this order could not be read.');
  if (ledger.present && !ledger.payments) throw badLedger();
  const payments: WooRefundData['payments'] = [];
  for (const row of ledger.payments ?? []) {
    if (!row || typeof row !== 'object' || !('id' in row) || typeof row.id !== 'string' || !row.id
      || !('method_id' in row) || typeof row.method_id !== 'string' || !row.method_id || payments.some(p => p.id === row.id)) throw badLedger();
    payments.push(wirePayment(row, gateway));
  }

  const roundingLeft = roundingMinor ? roundingFees(raw.fee_lines, currency) : undefined;
  const roundingSold = [...roundingLeft ?? []]; // Copied before the earlier refunds come off.
  const soldByRow = soldRows(raw);
  const { earlier, refunded, given, unnamed, rows, unnamedRefundedMinor } = await earlierRefunds(context, order, partQuantities, soldByRow, roundingLeft);
  const remaining = order.totalMinor - refunded;
  const badLines = () => new WooRefundBuildError('lines', `Select each item once and enter a ${partQuantities ? '' : 'whole '}quantity still available for refund.`);
  let priced;
  try { priced = priceRefund(order.lines, earlier, lines, undefined, { partQuantities }); } catch { /* Refused below. */ }
  if (!priced || priced.clamped.length || priced.priced.length !== lines.length) throw (totalMinor ?? 1) > remaining ? exceeds() : badLines();
  // Whether these items are all that is left to refund.
  const staying = refundableLines(order.lines, earlier, { partQuantities }).filter(line =>
    line.refundableQuantity !== (lines.find(item => item.orderLineId === line.orderLineId)?.quantity ?? 0));
  const last = !staying.length;
  // The cash rounding goes back whole, with the last items (ADR-080 amendment 4).
  const rounding = roundingSold.map(([feeId, sold]) => ({ id: Number(feeId), sold, left: roundingLeft?.get(feeId) ?? 0 }));
  if (roundingMinor && (!last || rounding.some(({ sold, left }) => left < Math.min(0, sold) || left > Math.max(0, sold))
    || rounding.reduce((sum, { left }) => sum + left, 0) !== roundingMinor)) throw roundingMismatch();

  const digits = minorUnitDigits(currency);
  let refusal: WooRefundBuildError | undefined; // The sentence of the first line lowered by its own limit.
  const figures = priced.priced.map(({ orderLineId, quantity, netMinor, taxMinor }) => {
    const line = raw.line_items.find((item: { id: number }) => String(item?.id) === orderLineId);
    const sold = order.lines.find(({ id }) => id === orderLineId);
    if (!sold || !Number.isSafeInteger(line?.id) || line.id <= 0) throw badLines();
    const rates = soldRates(line.taxes); // Also checks that taxes is a list or absent.
    // Quantity alone does not limit the money: the store can give back an amount without a quantity, or cut a part quantity.
    // An earlier refund's amounts may have been rounded by another till or the store admin, net and each tax on its own,
    // so each may be one minor unit from our share.
    // A line that adds no money is not limited.
    const back = given.get(orderLineId) ?? { net: 0, tax: 0, counted: 0, rates: new Map() };
    const backMinor = back.net + back.tax;
    const soldMinor = sold.totalMinor + sold.taxMinor; // totalMinor is without tax.
    const figure = { id: line.id as number, orderLineId, quantity, netMinor, taxMinor, rates, backMinor, soldMinor, loweredBy: undefined as 'line' | 'order' | undefined };
    if (netMinor + taxMinor > 0 && soldMinor >= 0 && backMinor + netMinor + taxMinor > soldMinor + back.counted * (1 + rates.length)) {
      const name = line.name ? `"${line.name}"` : 'this item';
      const left = soldMinor - backMinor; // Without the allowance for rounding.
      const refused = new WooRefundBuildError('lines', left > 0
        ? `The store has already refunded part of the money for ${name}. ${wooDecimal(left, digits)} ${currency} is left for it. Refund the rest in your store.`
        : `The store has already refunded all the money for ${name}.`);
      const netLeft = sold.totalMinor - back.net, taxLeft = sold.taxMinor - back.tax;
      figure.netMinor = Math.min(netMinor, netLeft);
      figure.taxMinor = Math.min(taxMinor, taxLeft);
      const weights = ratesLeft(rates, back.rates, figure.taxMinor);
      if (netLeft < 0 || taxLeft < 0 || figure.netMinor + figure.taxMinor <= 0 || !weights) throw refused;
      figure.rates = weights;
      figure.loweredBy = 'line';
      refusal ??= refused;
    }
    return figure;
  });

  const linesLeft = remaining - roundingMinor; // The rounding has fee lines of its own.
  let cut = sumOf(figures) - linesLeft;
  if (cut > 0) {
    // A gift card can have paid part of the order. What is left may then belong to items that were not chosen.
    const linesMinor = order.lines.reduce((sum, line) => sum + line.totalMinor + line.taxMinor, 0); // A returned line counts below 0.
    // Shipping and fees come off the order's total with their tax, or they would hide what a gift card paid.
    // A negative fee can be a gift card itself, so it stays in.
    const charges = [...order.shipping, ...order.fees].map(row => row.totalMinor + row.taxMinor).filter(charge => charge > 0);
    const paidMinor = charges.reduce((total, charge) => total - charge, order.totalMinor);
    if (linesLeft <= 0 || !(last || paidMinor >= linesMinor - order.lines.length - charges.length)) throw exceeds();
    // Nets first, as v2 does: the sale kept its full tax.
    for (const key of ['netMinor', 'taxMinor'] as const) {
      const weights = figures.map((line, id) => ({ id, weight: BigInt(Math.max(0, line[key])) }));
      const part = Math.min(cut, Number(weights.reduce((sum, { weight }) => sum + weight, 0n)));
      for (const { id, minor: off } of part ? split(part, weights) : []) {
        figures[id][key] -= off;
        figures[id].loweredBy = 'order';
      }
      cut -= part;
    }
  }
  // An amount taken off the order (a deposit) is open once all that was sold above 0 is back.
  for (const { id, netMinor, taxMinor } of figures) {
    const row = soldByRow.get(`line_items ${id}`);
    if (row) row.back -= BigInt(netMinor + taxMinor) * minorUnit(digits);
  }
  const goodsStay = staying.some(({ orderLineId }) => order.lines.some(line => line.id === orderLineId && line.totalMinor + line.taxMinor > 0));
  const unsettledDeductionMinor = goodsStay ? 0 : unsettledMinor(soldByRow, order.totalMinor, unnamedRefundedMinor, digits);
  const refundMinor = sumOf(figures) + roundingMinor;
  if (roundingMinor && refundMinor <= 0) throw noMoney();
  const taxed = figures.map(({ rates, ...line }) => ({ ...line, refund_tax: refundTax(rates, line.taxMinor, digits) }));
  // The rounding may have gone back already. A refund of all that is left is right either way.
  if (roundingLeft && refundMinor !== remaining && (unnamed
    // An item refunded in parts: what the limit above allows for rounding could be the cash rounding, so nothing is allowed here.
    || figures.some(({ netMinor, taxMinor, backMinor, soldMinor }) => soldMinor >= 0 && backMinor > 0 && backMinor + netMinor + taxMinor > soldMinor)
    || hasMisplacedMoney([raw.line_items, raw.shipping_lines, raw.fee_lines].filter(Array.isArray).flat(), rows, roundingLeft, digits))) {
    throw new WooRefundBuildError('refunds', 'An earlier refund of this order may already have given back the cash rounding. Refund the rest in your store.');
  }
  return { order, storeTime, gateway, payments, remaining, refusal, unnamedRefundedMinor, unsettledDeductionMinor, totalMinor: refundMinor, rounding: rounding.filter(({ left }) => left), lines: taxed };
}
type WooRefundOptions = Parameters<typeof workOut>[2];

export type WooRefundQuote = {
  /** `loweredBy`: the line gives back less than its share, because the store gave back money for it before or the order has
   * less left. `refundedMinor`: the money already given back for the line, on a lowered line only. */
  lines: Array<{ orderLineId: string; quantity: number; netMinor: number; taxMinor: number; stockOnly: false; loweredBy?: 'line' | 'order'; refundedMinor?: number }>;
  /** The lines' money and the cash rounding asked for. */
  totalMinor: number;
  /** The money earlier refunds gave back without saying for what; absent when 0. */
  unnamedRefundedMinor?: number;
  /** Money taken off the order (a fee or an item sold below 0) that stays unsettled after this refund; absent when 0. */
  unsettledDeductionMinor?: number;
};

/** What a refund of these items would be by the store's figures now. It refuses where `wooRefundToStore` would. */
export async function wooRefundQuote(context: SyncContext, selection: Selection, options: WooRefundOptions): Promise<WooRefundQuote> {
  const { lines, totalMinor, unnamedRefundedMinor, unsettledDeductionMinor } = await workOut(context, { ...selection, totalMinor: undefined }, options);
  if (totalMinor <= 0) throw noMoney();
  return { totalMinor, ...(unnamedRefundedMinor ? { unnamedRefundedMinor } : {}), ...(unsettledDeductionMinor ? { unsettledDeductionMinor } : {}), lines: lines.map(({ orderLineId, quantity, netMinor, taxMinor, loweredBy, backMinor }) =>
    ({ orderLineId, quantity, netMinor, taxMinor, stockOnly: false, ...(loweredBy ? { loweredBy, refundedMinor: backMinor } : {}) })) };
}

/** Build only once (#2331). WCPOS hashes the body in the order sent under this command's key.
 * Any `totalMinor` but the one worked out from the store's figures now is refused, never adjusted. */
export async function wooRefundToStore(context: SyncContext, payload: OrderRefundPayload, options: WooRefundOptions): Promise<OrderRefundWire> {
  const { orderId, totalMinor, destination, reason } = payload, { currency } = options, digits = minorUnitDigits(currency);
  const { order, storeTime, gateway, payments, remaining, refusal, ...figures } = await workOut(context, payload, options);
  if (totalMinor !== figures.totalMinor) {
    throw refusal ?? (totalMinor > remaining ? exceeds() : new WooRefundBuildError('totalMinor', 'The refund amount does not match the selected items.'));
  }
  const line_items = [...figures.lines.map(({ id, quantity, netMinor, refund_tax }) => ({ id, quantity, refund_total: wooDecimal(netMinor, digits), refund_tax })),
    ...figures.rounding.map(({ id, left }) => ({ id, quantity: 0, refund_total: wooDecimal(left, digits), refund_tax: [] }))];
  const meta_data = [{ key: '_wcpos_register', value: payload.registerId }, { key: '_wcpos_session', value: payload.sessionId }]
    .filter(entry => UUID.test(entry.value));
  const wire: WooRefundData = { format: 'woo-refund-1', orderId, currency, totalMinor, payments, gateway,
    knownRefundIds: order.refunds.map(refund => refund.id), ...(Number.isFinite(storeTime) ? { storeTime } : {}), body: {
    amount: wooDecimal(totalMinor, digits), reason, refund_destination: destination, api_refund: destination === 'original_method',
    api_restock: payload.lines[0].restock, line_items, meta_data,
  } };
  return wire as unknown as OrderRefundWire;
}
