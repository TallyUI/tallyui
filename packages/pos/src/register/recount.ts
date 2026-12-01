/** Recount of a store Z closure (ADR-093, v2 `recount-sheet.tsx`); money is in integer minor units. */
import type { Cashier, StoreClosure } from '@tallyui/core';
import { parseMinor, validAmount } from './register-count.helpers';
import { deriveSettled } from './settled-figures';

/** woocommerce-pos `Closures_Controller.php:179` caps the reason at 500 characters through `mb_strlen`, which counts code points. */
export const RECOUNT_REASON_LIMIT = 500;

const unusedTotals = {
  period_sales_total_minor: 0, period_refunds_total_minor: 0,
  perpetual_sales_total_minor: 0, perpetual_refunds_total_minor: 0,
};

/** No settled figures if expected or counted is withheld. A withheld total is absent, never 0 (StoreClosure), so never report totals. */
export function settledOf(closure: StoreClosure) {
  if (closure.expected === undefined || closure.counted === undefined) return null;
  const { settled: { expected, counted, variance }, touched } = deriveSettled({
    expected: closure.expected, counted: closure.counted, variance: closure.variance ?? {}, ...unusedTotals,
  }, closure.corrections ?? []);
  return { expected, counted, variance, touched: new Set([...touched].filter(field => /^(expected|counted|variance)\./.test(field))) };
}

/** Cash first, even for a blind closure. v2 LEDGER 17: correction-only tenders must not vanish. */
export function recountTenders(closure: StoreClosure): string[] {
  const { settled } = deriveSettled({
    expected: closure.expected ?? {}, counted: closure.counted ?? {}, variance: {}, ...unusedTotals,
  }, closure.corrections ?? []);
  return [...new Set(['cash', ...Object.keys(settled.expected), ...Object.keys(settled.counted)])];
}

/** Convert every tender's typed, canonical decimal text to minor units; empty or missing amounts are invalid.
 * `digits` is the currency's ISO minor-unit digits (`minorUnitDigits(currency)` from `@tallyui/core`), the same digits the connector encodes `counted` with; never the store's display decimals. */
export function recountCounted(tenders: readonly string[], texts: Readonly<Record<string, string>>, digits: number):
  { counted: Record<string, number> } | { invalid: string[] } {
  const invalid = tenders.filter(tender => !texts[tender] || !validAmount(texts[tender], digits));
  return invalid.length ? { invalid } : { counted: Object.fromEntries(tenders.map(tender => [tender, parseMinor(texts[tender], digits)])) };
}

/** Send the trimmed text so the server's untrimmed length check sees what the client checked. */
export function recountReason(reason: string): string | null {
  const trimmed = reason.trim();
  return trimmed && [...trimmed].length <= RECOUNT_REASON_LIMIT ? trimmed : null;
}

/** Approval after a refusal takes precedence. Do not use can(): it infers permission from a missing cashier. */
export function recountApproval(cashier: Cashier | null | undefined, approvalRequired: boolean): 'hidden' | 'optional' | 'required' {
  if (approvalRequired) return 'required';
  if (!cashier) return 'optional';
  return cashier.permissions.includes('manageClosures') ? 'hidden' : 'required';
}
