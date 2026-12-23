/**
 * Port of v2's cash rounding: packages/order-math/src/payments/rounding.ts and
 * packages/core/src/screens/main/pos/checkout/tender/tender-figures.ts.
 * v2's tender LEDGER: "a partial or short cash entry and every other method keep full precision".
 * The till records the rounding as an order field, Order.cashRoundings (ADR-094).
 */
import { wireMethodOf, type PaymentMethodDescriptor, type PaymentRounding } from '@tallyui/core';
import type { CashRoundingPart } from '../order/types';
import { appliedMinor, type TenderState } from './tender-state';
import { countsTowardPaid, type PaymentLegStatus } from './payment-legs';

/** How the method rounds to its increment. */
export type RoundingMode = NonNullable<PaymentRounding>['mode'];

/** v2 roundToIncrement; also the identity for an increment that is not an integer. */
export function roundToIncrement(minor: number, incrementMinor: number, mode: RoundingMode): number {
  if (!Number.isInteger(incrementMinor) || incrementMinor <= 1) return minor;
  const remainder = minor % incrementMinor;
  if (remainder === 0) return minor;
  const down = minor - remainder;
  if (mode === 'down') return down;
  if (mode === 'up') return down + incrementMinor;
  return remainder * 2 >= incrementMinor ? down + incrementMinor : down;
}

/** The nearest payable cash amounts, or null when the amount is already payable. */
export function nearestPayableCash(amountMinor: number, incrementMinor: number): { belowMinor: number; aboveMinor: number } | null {
  if (!Number.isInteger(incrementMinor) || incrementMinor <= 1 || amountMinor % incrementMinor === 0) return null;
  const belowMinor = Math.floor(amountMinor / incrementMinor) * incrementMinor;
  return { belowMinor, aboveMinor: belowMinor + incrementMinor };
}

/** ADR-094: the sale rounds once, against its unrounded remainder. */
export function roundedRemainder(balanceMinor: number, entriesMinor: number, rounding: NonNullable<PaymentRounding>): number {
  if (balanceMinor <= 0) return balanceMinor;
  const unrounded = balanceMinor - entriesMinor;
  return unrounded <= 0 ? 0 : roundToIncrement(unrounded, rounding.incrementMinor, rounding.mode);
}

/** ADR-094 item 8: re-run the settles and write-offs that depended on the leg that stopped counting. */
export function rederiveParts({ goodsMinor, payments, parts, stoppedLegId }: {
  goodsMinor: number;
  payments: readonly { id: string; amountMinor: number; status?: PaymentLegStatus }[];
  parts: readonly CashRoundingPart[];
  stoppedLegId: string;
}): CashRoundingPart[] {
  const counting = payments.filter(countsTowardPaid);
  const paid = counting.reduce((sum, leg) => sum + leg.amountMinor, 0);
  const liveIds = new Set(counting.map(leg => leg.id));
  let liveMinor = parts.reduce((sum, part) => sum + (liveIds.has(part.paymentId) ? part.minor : 0), 0);
  const result: (CashRoundingPart | undefined)[] = [...parts];
  for (const leg of counting) {
    for (const [index, part] of parts.entries()) {
      if (part.paymentId !== leg.id || !part.dependsOn.includes(stoppedLegId) || !part.rule
        || (part.kind !== 'settle' && part.kind !== 'writeOff')) continue;
      liveMinor -= part.minor;
      const remainder = goodsMinor - paid + (part.kind === 'settle' ? leg.amountMinor : 0);
      const balance = remainder + liveMinor;
      let minor = 0;
      if (part.kind === 'settle') {
        if (remainder > 0 && roundToIncrement(remainder, part.rule.incrementMinor, part.rule.mode) === leg.amountMinor) minor = leg.amountMinor - balance;
      } else if (balance > 0 && roundedRemainder(balance, liveMinor, part.rule) === 0) minor = -balance;
      result[index] = minor === 0 ? undefined : { ...part, minor };
      liveMinor += minor;
    }
  }
  return result.filter((part): part is CashRoundingPart => part !== undefined);
}

/** ADR-094 item 7 (carry): a cash part pick rounds its target less `entriesMinor`, the live entries the pick carries against; it defaults to 0, the 5.0.0 per-pick rounding. 0 means cash cannot pay it. */
export function roundedPickTarget(targetMinor: number, rounding: PaymentRounding | null | undefined, entriesMinor = 0): number {
  if (!rounding) return targetMinor;
  const unrounded = targetMinor - entriesMinor;
  return unrounded <= 0 ? 0 : roundToIncrement(unrounded, rounding.incrementMinor, rounding.mode);
}

/** ADR-094 items 1 and 6: the live entries a remainder rounds against, every entry on the sale (cash-pick entries included since the carry rule). */
export function remainderEntriesMinor(order: { payments: readonly { id: string; method?: string; units?: Readonly<Record<string, number>> }[]; cashRoundings?: readonly { paymentId: string; minor: number }[] }): number {
  return (order.cashRoundings ?? []).reduce((sum, entry) => sum + entry.minor, 0);
}

/**
 * ADR-094 item 1 (#1365, amended by the carry rule 2026-11-26): the zero-remainder write-off's leg, the last counting leg with
 * wire method 'cash', else the last counting leg. A later cash leg rounds against a non-cash leg's write-off; `cashVoidRefusal` keeps the entries a stack.
 */
export function writeOffLeg<L extends { id: string; method?: string; status?: PaymentLegStatus; units?: Readonly<Record<string, number>> }>(order: { payments: readonly L[] }): L | undefined {
  const counted = order.payments.filter(countsTowardPaid);
  return counted.filter((leg) => leg.method === 'cash').at(-1) ?? counted.at(-1);
}

/** Why a void is refused by ADR-094 item 6 (desk ruling (i), #1292): a later live cash leg's entry was computed against this leg's. */
export type CashVoidRefusal = 'later_cash_rounding';
/**
 * ADR-094 item 6: a leg carrying a live rounding entry cannot be voided while a later live cash leg (wire method 'cash') carries one; the later cash is voided first. A non-cash leg's entry (the zero-remainder write-off) never blocks, so a leg the till cannot void never strands one it can.
 * ADR-094 item 8, “The void”: anything holding a sale passes sale.cashRoundingParts() to detect a masked pick.
 * Omit parts only for an order without part records (a stored or reopened order).
 */
export function cashVoidRefusal(order: { payments: readonly { id: string; method?: string; status?: PaymentLegStatus }[]; cashRoundings?: readonly { paymentId: string; minor: number }[] }, paymentId: string, parts?: readonly { paymentId: string; kind: CashRoundingPart['kind']; minor: number }[]): CashVoidRefusal | undefined {
  const carries = (id: string) => (order.cashRoundings ?? []).some((entry) => entry.paymentId === id && entry.minor !== 0);
  const at = order.payments.findIndex((leg) => leg.id === paymentId);
  if (at < 0 || !carries(paymentId)) return undefined;
  if (order.payments.slice(at + 1).some((leg) => leg.method === 'cash' && countsTowardPaid(leg) && carries(leg.id))) return 'later_cash_rounding';
  if (parts && order.payments.slice(at + 1).some(leg => leg.method === 'cash' && countsTowardPaid(leg) && parts.some(part =>
    part.paymentId === leg.id && part.minor !== 0 && (part.kind === 'pick' || part.kind === 'unknown')))) return 'later_cash_rounding';
}
/** The balance under a cash method's rounding, with its signed difference. */
export function roundedDue(
  balanceMinor: number,
  method: PaymentMethodDescriptor | null,
  /** The sum of the order's live cashRoundings, already counted in the balance. */
  entriesMinor = 0,
): { dueMinor: number; roundingMinor: number } {
  const rounding = method?.capture.mode === 'manual' && wireMethodOf(method) === 'cash' ? method.defaults.rounding : null;
  if (!rounding) return { dueMinor: balanceMinor, roundingMinor: 0 };
  const dueMinor = roundedRemainder(balanceMinor, entriesMinor, rounding);
  return { dueMinor, roundingMinor: dueMinor - balanceMinor };
}

/** Whether the leg reaches the rounded due and the tendered amount covers it. */
export function settlesAtRoundedDue(facts: {
  amountMinor: number;
  tenderedMinor: number;
  balanceMinor: number;
  dueMinor: number;
}): boolean {
  const { amountMinor, tenderedMinor, balanceMinor, dueMinor } = facts;
  return amountMinor >= Math.min(balanceMinor, dueMinor) && tenderedMinor >= dueMinor;
}

/** Local tender figures under the method's cash rounding. */
export interface TenderRounding {
  /** The balance under the method's rounding (the balance itself when none applies). */
  roundedDueMinor: number;
  /** `roundedDueMinor - balanceMinor` when the entry settles at the rounded due, else 0. Signed. */
  roundingMinor: number;
  /** The entry as the cashier sees it: an untouched prefill of the balance, or a share that settles, shows the rounded due. */
  entryMinor: number;
  /** What the entry applies to the order: the rounded due when rounding applies, else the capped entry. */
  appliedMinor: number;
}

/** Figure the displayed entry and applied amount, rounding only a leg that settles at the due. */
export function tenderRounding(
  /** `share`: the entry says how much of the rest to pay, not the cash handed over. */
  state: Pick<TenderState, 'entryMinor' | 'entryDirty'> & { share?: boolean },
  balanceMinor: number,
  method: PaymentMethodDescriptor | null,
  /** The sum of the order's live cashRoundings, already counted in the balance. */
  entriesMinor = 0,
): TenderRounding {
  const roundedDueMinor = roundedDue(balanceMinor, method, entriesMinor).dueMinor;
  const entryMinor = !state.entryDirty && state.entryMinor === balanceMinor ? roundedDueMinor : state.entryMinor;
  const legMinor = appliedMinor(entryMinor, balanceMinor);
  const roundingMinor = settlesAtRoundedDue({
    amountMinor: legMinor,
    tenderedMinor: entryMinor,
    balanceMinor,
    dueMinor: roundedDueMinor,
  }) ? roundedDueMinor - balanceMinor : 0;
  const settled = roundingMinor !== 0;
  // A share names no notes, so one that settles gives no change.
  return { roundedDueMinor, roundingMinor, entryMinor: settled && state.share ? roundedDueMinor : entryMinor, appliedMinor: settled ? roundedDueMinor : legMinor };
}
