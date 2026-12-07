import { apportionLargestRemainders } from '../order/apportion';
import type { PosRefundTax } from '../refund/refund-tax';
import { refundAmounts } from './expected';

/** #1916: a refund result's own payment (#1914): its `ownPaymentMinor` when the result is a plain object and the value a safe integer >= 0, else 0. */
export function refundOwnPaymentMinor(refund: Parameters<typeof refundAmounts>[0]): number {
  const { result } = refund;
  if (typeof result !== 'object' || result === null ||
    (Object.getPrototypeOf(result) !== Object.prototype && Object.getPrototypeOf(result) !== null)) return 0;
  const own = result.ownPaymentMinor;
  return own !== undefined && Number.isSafeInteger(own) && own >= 0 ? own : 0;
}

/** #1916: the refund moved no till money, only the store's own payment: it comes off the Z entirely. */
export function isOwnPaymentOnly(refund: Parameters<typeof refundAmounts>[0]): boolean {
  return refundOwnPaymentMinor(refund) > 0 && refundAmounts(refund).every(([, amount]) => amount === 0);
}

/** #1916: the till's share of a refund's tax, when part of the refund went back to the store's own payment. */
export function tillShareOfRefundTax(tax: PosRefundTax | undefined, shares: { tillMinor: number; roundingMinor: number; ownMinor: number }):
  { tax: PosRefundTax | undefined; exact: boolean } {
  if (tax === undefined || shares.ownMinor === 0) return { tax, exact: true };
  const { tillMinor, roundingMinor, ownMinor } = shares;
  const rates = tax.rates ?? [];
  const amounts = rates.flatMap(rate => [rate.netMinor, rate.taxMinor]);
  const gross = amounts.reduce((sum, amount) => sum + amount, 0);
  const unassigned = tax.taxMinor - rates.reduce((sum, rate) => sum + rate.taxMinor, 0);
  if (!Number.isSafeInteger(roundingMinor) || ![tax.taxMinor, ...amounts, gross, unassigned, tillMinor, ownMinor]
    .every(amount => Number.isSafeInteger(amount) && amount >= 0)) return { tax, exact: false };
  const weights = [BigInt(Math.max(tillMinor - roundingMinor, 0)), BigInt(ownMinor)];
  const [tillGross] = apportionLargestRemainders(weights, gross, 0);
  const parts = apportionLargestRemainders(amounts.map(BigInt), tillGross, 0);
  const [tillUnassigned] = apportionLargestRemainders(weights, unassigned, 0);
  return { tax: { taxMinor: rates.reduce((sum, _, index) => sum + parts[2 * index + 1], tillUnassigned),
    ...(tax.rates ? { rates: rates.map((rate, index) => ({ ...rate, netMinor: parts[2 * index], taxMinor: parts[2 * index + 1] })) } : {}) }, exact: true };
}
