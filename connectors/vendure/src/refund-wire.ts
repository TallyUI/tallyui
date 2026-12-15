import { minorUnitDigits, type CommandResult, type OrderRefundPayload, type OrderRefundWire, type SyncContext } from '@tallyui/core';
import { toIsoMinor, vendureIsoMinor } from './money-precision';
import { getVendureOrder } from './orders';
import { vendureLineRefundWithTax, vendureRefundable } from './refunds';

export class VendureRefundPrecisionError extends Error {
  name = 'VendureRefundPrecisionError';
  constructor(readonly field: string, message: string) { super(message); }
}

function refundExponent(precision: number, currency: string): number {
  if (!Number.isInteger(precision) || precision < 0 || precision > 8) throw new RangeError('Money precision must be an integer from 0 to 8');
  return !currency || currency === 'XXX' ? precision : minorUnitDigits(currency);
}

/** Build time only, never on a resend (#2331): returns the store-unit payload to pass to submitOrderRefund as `wire`. */
export async function vendureRefundToStore(context: SyncContext, payload: OrderRefundPayload,
  { precision, currency }: { precision: number; currency: string }): Promise<OrderRefundWire> {
  const exponent = refundExponent(precision, currency);
  if (exponent === precision) return payload as unknown as OrderRefundWire;
  const factor = 10 ** Math.abs(precision - exponent);
  const order = await getVendureOrder(context, payload.orderId);
  if (!order) throw new VendureRefundPrecisionError('orderId', `Order ${payload.orderId} was not found`);
  if (order.currencyCode !== currency) throw new VendureRefundPrecisionError('currency', `Order currency ${order.currencyCode} does not match ${currency}`);

  const refundable = vendureRefundable(order);
  let rawLines = 0n;
  for (const [index, { orderLineId, quantity }] of payload.lines.entries()) {
    const line = refundable.lines.find(item => item.orderLineId === orderLineId);
    if (!line) throw new VendureRefundPrecisionError(`lines[${index}].orderLineId`, `Order line ${orderLineId} was not found`);
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > line.refundableQuantity) {
      throw new VendureRefundPrecisionError(`lines[${index}].quantity`, `Quantity must be a whole number from 1 to ${line.refundableQuantity}`);
    }
    rawLines += BigInt(vendureLineRefundWithTax(line, quantity));
  }
  const exact = (amount: number, field: string) => {
    if (precision < exponent && amount % factor !== 0) {
      throw new VendureRefundPrecisionError(field, `This store keeps money to ${precision} decimal places; ${field} cannot be held exactly`);
    }
    return toIsoMinor(amount, exponent, precision);
  };
  const fullShipping = payload.shippingMinor > 0 && payload.shippingMinor === vendureIsoMinor(refundable.shippingWithTax, precision, currency);
  const shippingMinor = fullShipping ? refundable.shippingWithTax : exact(payload.shippingMinor, 'shippingMinor');
  const adjustmentMinor = exact(payload.adjustmentMinor, 'adjustmentMinor');
  const cashRoundingMinor = exact(payload.cashRoundingMinor ?? 0, 'cashRoundingMinor');
  const rawTotal = rawLines + BigInt(shippingMinor) + BigInt(adjustmentMinor) + BigInt(cashRoundingMinor);
  const totalMinor = Number(rawTotal);
  if (!Number.isSafeInteger(totalMinor)) throw new RangeError('Refund total must be a safe integer');

  const isoTotal = BigInt(payload.totalMinor);
  const difference = precision >= exponent ? isoTotal * BigInt(factor) - rawTotal : isoTotal - rawTotal * BigInt(factor);
  const isoUnit = precision >= exponent ? BigInt(factor) : 1n;
  const storeUnit = precision >= exponent ? 1n : BigInt(factor);
  const bound = BigInt(payload.lines.length) * (5n * isoUnit + 2n * storeUnit) + BigInt(Number(fullShipping)) * BigInt(factor);
  // A sanity net against scale and wrong-order errors (#2331, front desk 13 Dec 2026), not a pricing check:
  // the wire carries the raw recompute and the store stays the authority. Derived bound, per line, between the
  // till's ISO figure (core priceRefund on the store-orders.ts mapping) and the store's raw figure:
  // - ISO rounding of net and of tax: the mapping's tax is rescale(gross) - rescale(net), so net + tax is one
  //   ISO rounding of gross; times the refunded share that is at most 1/2 ISO minor (0 when the store is coarser
  //   than ISO, where rescaling is exact).
  // - the two half-up cumulative shares, of net and of tax: each a difference of two roundings, under 1 ISO minor.
  // - raw to ISO: 0, because the comparison is made exactly in the finer of the two units.
  // - the store-unit step: the plugin's cumulative share of gross (vendureLineRefundWithTax), under 1 store unit.
  // So 5/2 ISO minor + 1 store unit per line. Full shipping keeps half a coarse unit (#2331 Q-B); partial
  // shipping, adjustment and cash rounding are scaled exactly or refused above, so they add nothing.
  // A remainder share (RefundForm remainderShareMinor) enters totalMinor alone and counts in full; Vendure prices
  // by cumulative share, so it is 0 here. The RefundForm cap lowers the emptying refund by up to 1 ISO minor per
  // line; there the share error is at most 3/2 ISO + 1/2, so the capped total still fits the bound.
  if (2n * (difference < 0n ? -difference : difference) > bound) {
    throw new VendureRefundPrecisionError('totalMinor', 'Refund total differs from the store total by more than rounding');
  }
  return { ...payload, shippingMinor, adjustmentMinor, ...(payload.cashRoundingMinor !== undefined ? { cashRoundingMinor } : {}), totalMinor } as unknown as OrderRefundWire;
}

/** The store's answer back to ISO minor units; pure, safe on every answer. */
export function vendureRefundResultToIso(result: CommandResult, { precision, currency }: { precision: number; currency: string }): CommandResult {
  const exponent = refundExponent(precision, currency);
  if (exponent === precision) return result;
  const iso = (amount: number) => vendureIsoMinor(amount, precision, currency);
  const { refund, error } = result;
  if (refund && Number.isSafeInteger(refund.totalMinor) && refund.byMethod && typeof refund.byMethod === 'object' && !Array.isArray(refund.byMethod)
    && Object.values(refund.byMethod).every(Number.isSafeInteger) && (refund.ownPaymentMinor === undefined || Number.isSafeInteger(refund.ownPaymentMinor))
    && Array.isArray(refund.refunds) && refund.refunds.every(entry => Number.isSafeInteger(entry?.totalMinor))) {
    let running = 0;
    const share = (amount: number) => {
      const before = iso(running);
      running += amount;
      return iso(running) - before;
    };
    const byMethod = Object.fromEntries(Object.entries(refund.byMethod).map(([method, amount]) => [method, share(amount)]));
    const own = refund.ownPaymentMinor === undefined ? {} : { ownPaymentMinor: share(refund.ownPaymentMinor) };
    running = 0;
    const refunds = refund.refunds.map(entry => ({ ...entry, totalMinor: share(entry.totalMinor) }));
    result = { ...result, refund: { ...refund, totalMinor: iso(refund.totalMinor), byMethod, ...own, refunds } };
  } else if (!refund && result.status === 'rejected' && error?.code === 'amount_mismatch' && error.data) {
    const { expectedMinor, serverMinor } = error.data;
    if (Number.isSafeInteger(expectedMinor) && Number.isSafeInteger(serverMinor)) {
      result = { ...result, error: { ...error, data: { ...error.data, expectedMinor: iso(expectedMinor as number), serverMinor: iso(serverMinor as number) } } };
    }
  }
  const data = result.error?.data;
  const raw = data?.expectedRoundingMinor;
  if (result.status === 'rejected' && result.error && data && typeof raw === 'number') {
    if (Number.isSafeInteger(raw) && (precision < exponent || raw % 10 ** (precision - exponent) === 0)) {
      try {
        return { ...result, error: { ...result.error, data: { ...data, expectedRoundingMinor: iso(raw) } } };
      } catch (error) {
        if (!(error instanceof RangeError)) throw error;
      }
    }
    // An off-grid rounding cannot be paid in this currency: the till shows the rejection and never re-sends it.
    const next: typeof data = { ...data, expectedRoundingOffGrid: true };
    delete next.expectedRoundingMinor;
    return { ...result, error: { ...result.error, data: next } };
  }
  return result;
}
