import type { Payment } from '../order/types';
import type { PaymentDriver } from './types';

export interface PartialLegSale {
  tenderPartial(paymentId: string): NonNullable<Payment['partial']> | null;
  resolvePartialTender(paymentId: string, resolution: 'voided' | 'refunded'): boolean;
}
export type ResolvePartialLegInput =
  | { action: 'void'; sale: PartialLegSale; legId: string; driver: PaymentDriver; currency: string }
  | { action: 'refunded'; sale: PartialLegSale; legId: string };
/** `void_unsupported`: the driver has no void; `void_failed`: it tried and failed (reason); `unrecorded`: the reader gave the money back but the sale refused the write; `refused`: no unresolved partial on that leg. */
export type ResolvePartialOutcome = 'voided' | 'refunded' | 'void_unsupported' | 'void_failed' | 'unrecorded' | 'refused';
export interface ResolvePartialLegResult { outcome: ResolvePartialOutcome; reason: string | null }

/** Call from a cashier's press, never an effect: the ruling forbids an automatic void (#1662 S1b). */
export async function resolvePartialLeg(input: ResolvePartialLegInput): Promise<ResolvePartialLegResult> {
  let onThrow: ResolvePartialOutcome = 'refused';
  try {
    const { sale, legId } = input;
    const partial = sale.tenderPartial(legId);
    if (!partial || partial.resolution) return { outcome: 'refused', reason: 'no_partial' };
    if (input.action === 'refunded') return sale.resolvePartialTender(legId, 'refunded')
      ? { outcome: 'refunded', reason: null } : { outcome: 'refused', reason: 'sale_refused' };
    if (!input.driver.void) return { outcome: 'void_unsupported', reason: 'void_unsupported' };
    onThrow = 'void_failed';
    const result = await input.driver.void({ legId, providerRefs: partial.providerRefs, amountMinor: partial.chargedMinor, currency: input.currency });
    if (result?.ok !== true) return { outcome: 'void_failed', reason: result?.ok === false && typeof result.reason === 'string' ? result.reason : 'void_failed' };
    onThrow = 'unrecorded';
    return sale.resolvePartialTender(legId, 'voided')
      ? { outcome: 'voided', reason: null } : { outcome: 'unrecorded', reason: 'sale_refused' };
  } catch (error) {
    return { outcome: onThrow, reason: error instanceof Error && error.message ? error.message : onThrow === 'void_failed' ? 'void_failed' : String(error) };
  }
}
