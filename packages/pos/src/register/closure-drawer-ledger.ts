/**
 * Cash terms of a written closure for WCPOS v2's eod-3 DRAWER ledger: opening_float.counted_minor,
 * payment_methods.cash sales_minor and refunds_minor, late_refunds by_method.cash, non-voided
 * paid_in and paid_out movement amounts, and expected.cash and counted.cash.
 * Returns null if a term is unreadable or the terms do not sum to expected.cash (e.g. a host's
 * tillExpected override), so the sheet never shows a ledger that does not add up.
 * cash_rounding_minor is not a term: sale rounding is already inside cash sales.
 */
import type { Closure } from './schemas';

export type ClosureDrawerLedger = {
  floatMinor: number;
  cashSalesMinor: number;
  cashRefundsMinor: number;
  lateCashRefundsMinor: number;
  paidInMinor: number;
  paidOutMinor: number;
  expectedMinor: number;
  countedMinor: number;
};

const isInteger = (value: unknown): value is number => typeof value === 'number' && Number.isInteger(value);
const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

export function closureDrawerLedger(closure: Pick<Closure, 'breakdowns' | 'expected' | 'counted'>): ClosureDrawerLedger | null {
  const b = closure.breakdowns;
  if (!Object.hasOwn(closure.expected, 'cash') || !Object.hasOwn(closure.counted, 'cash')) return null;
  const expectedMinor = closure.expected.cash;
  const countedMinor = closure.counted.cash;
  if (!isInteger(expectedMinor) || !isInteger(countedMinor)) return null;
  if (!isRecord(b.opening_float) || !isInteger(b.opening_float.counted_minor)) return null;
  const floatMinor = b.opening_float.counted_minor;

  let cashSalesMinor = 0;
  let cashRefundsMinor = 0;
  if (b.payment_methods !== undefined) {
    if (!isRecord(b.payment_methods)) return null;
    if (Object.hasOwn(b.payment_methods, 'cash')) {
      const { cash } = b.payment_methods;
      if (!isRecord(cash) || !isInteger(cash.sales_minor) || !isInteger(cash.refunds_minor)) return null;
      cashSalesMinor = cash.sales_minor;
      cashRefundsMinor = cash.refunds_minor;
    }
  }

  let lateCashRefundsMinor = 0;
  if (b.late_refunds !== undefined) {
    if (!Array.isArray(b.late_refunds)) return null;
    for (const refund of b.late_refunds) {
      if (!isRecord(refund) || !isRecord(refund.by_method)) return null;
      if (!Object.hasOwn(refund.by_method, 'cash')) continue;
      if (!isInteger(refund.by_method.cash)) return null;
      lateCashRefundsMinor += refund.by_method.cash;
    }
  }

  let paidInMinor = 0;
  let paidOutMinor = 0;
  if (b.movements !== undefined) {
    if (!Array.isArray(b.movements)) return null;
    const voids = new Set<string>();
    for (const movement of b.movements) {
      if (!isRecord(movement)) return null;
      if (movement.type === 'void' && typeof movement.voids === 'string') voids.add(movement.voids);
    }
    for (const movement of b.movements) {
      if (movement.voided_by || (typeof movement.id === 'string' && voids.has(movement.id))) continue;
      if (movement.type !== 'paid_in' && movement.type !== 'paid_out') continue;
      if (!isInteger(movement.amountMinor)) return null;
      if (movement.type === 'paid_in') paidInMinor += movement.amountMinor;
      else paidOutMinor += movement.amountMinor;
    }
  }

  if (floatMinor + cashSalesMinor - cashRefundsMinor - lateCashRefundsMinor + paidInMinor - paidOutMinor !== expectedMinor) return null;
  return { floatMinor, cashSalesMinor, cashRefundsMinor, lateCashRefundsMinor, paidInMinor, paidOutMinor, expectedMinor, countedMinor };
}
