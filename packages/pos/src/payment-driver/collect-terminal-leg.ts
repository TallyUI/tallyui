import type { PaymentMethodDescriptor } from '@tallyui/core';
import type { Payment } from '../order/types';
import type { PaymentTransport } from '../tender/tender-state';
import { PaymentStateUnknownError } from './payment-state-unknown';
import type { CollectResult, PaymentDriver } from './types';

/** The useSale leg calls collectTerminalLeg needs: pass the live sale object. */
export interface TerminalLegSale {
  addTender(input: { method: 'external'; methodId?: string; captureMode?: string; amountMinor: number; status: 'pending'; units?: Readonly<Record<string, number>> }): string | null;
  tenderAmount(paymentId: string): number | null;
  markPartialTender(paymentId: string, partial: NonNullable<Payment['partial']>): boolean;
  setTenderStatus(paymentId: string, status: 'authorized' | 'captured' | 'failed'): boolean;
  setTenderIntent?(paymentId: string, paymentIntentId: string): boolean;
  voidTender(paymentId: string): boolean;
}

export interface CollectTerminalLegInput {
  driver: PaymentDriver;
  method: PaymentMethodDescriptor;
  amountMinor: number;
  /** Per-item pick the leg pays for, as `addTender` takes it (#1133). Held while the leg is pending, authorized or captured, freed when it fails or is voided. `addTender` checks it: a pick it refuses is `refused` and the reader is never asked (#1702). */
  units?: Readonly<Record<string, number>>;
  currency: string;
  transport: PaymentTransport;
  handoff?: Record<string, unknown> | null;
  sale: TerminalLegSale;
}

/** `unrecorded`: the terminal took the money (captured or authorized) but the sale did not record the status; the caller must void or refund it on the terminal; `collect` holds the provider refs.
 * `held`: the driver cannot know whether the card's hold is live (PaymentStateUnknownError). The leg stays pending, with the intent recorded when known. It is neither paid nor unpaid: check it with settleTerminalLeg, or void it after checking with the card provider (SERVER_LEG_UNKNOWN). */
export type TerminalLegOutcome = 'refused' | 'captured' | 'authorized' | 'failed' | 'voided' | 'unrecorded' | 'held';

export interface TerminalLegResult {
  /** The leg's payment id; null when addTender refused and the driver was never called. */
  legId: string | null;
  /** The leg's recorded amount, which the reader was asked for; null when no leg was recorded. It can be less than requested: addTender caps an external leg at what is due. */
  amountMinor: number | null;
  outcome: TerminalLegOutcome;
  /** The driver's reason, `invalid_amount`, `under_charge` or `over_charge` (partial recorded), `partial_unrecorded` (write refused), a rejection's message, or null. */
  failureReason: string | null;
  /** The driver's result, or null when collect rejected or never ran. The caller reads providerRefs and receipt from it. */
  collect: CollectResult | null;
  /** What the reader reports it took, when that differs from the leg or the result failed. On a capture or authorization for a different amount the leg stays pending with a partial if recorded; on a cancelled or declined result that reports an amount it is reported only, with no partial. `invalid_amount` leaves no partial and returns null here. */
  chargedMinor: number | null;
}

/**
 * Records a pending leg, then asks the reader for the recorded amount, which can be less than requested.
 * A refusal skips collection. Capture and authorization are applied as reported; an authorized leg stays in motion, not paid.
 * An under- or over-charge stays pending with the reader's partial and returns `unrecorded` (#1662 S1; over-charge: desk 2 Dec 2026).
 * A cancellation is voided when the method can void and the sale accepts the void; an unknown payment state is held. Other outcomes and rejections are failed.
 * A rejection is not proof that no money moved: a real driver must reconcile with its provider (#1663).
 * This never throws. If the sale refuses or throws on a final write, the leg stays as it was: `failed` then means
 * the payment was not taken, not that the leg is final. Read the leg back by `legId`. Call from a press handler, not an effect.
 */
export async function collectTerminalLeg(input: CollectTerminalLegInput): Promise<TerminalLegResult> {
  const { sale, method, amountMinor, currency, transport, driver } = input;
  const result: TerminalLegResult = { legId: null, amountMinor: null, outcome: 'failed', failureReason: null, collect: null, chargedMinor: null };
  try {
    const legId = sale.addTender({ method: 'external', methodId: method.id, amountMinor, status: 'pending', captureMode: method.capture.mode, ...(input.units && Object.keys(input.units).length ? { units: input.units } : {}) });
    result.legId = legId;
    if (legId === null) return { ...result, outcome: 'refused' };
    const legAmount = sale.tenderAmount(legId);
    if (legAmount === null) return { ...result, outcome: 'refused' };
    result.amountMinor = legAmount;

    let collect: CollectResult;
    try {
      collect = await driver.collect({ legId, amountMinor: legAmount, currency, method, transport, handoff: input.handoff ?? null, tipEligibleMinor: null });
      if (typeof collect?.outcome !== 'string') throw new Error('invalid collect result');
    } catch (error) {
      if (error instanceof PaymentStateUnknownError) {
        result.outcome = 'held';
        if (method.capture.mode === 'server' && typeof error.paymentIntentId === 'string' && error.paymentIntentId) sale.setTenderIntent?.(legId, error.paymentIntentId);
        return { ...result, failureReason: error.code };
      }
      sale.setTenderStatus(legId, 'failed');
      return { ...result, failureReason: error instanceof Error ? error.message : String(error) };
    }
    return applyCollectResult(result, collect, sale, method, legId, legAmount);
  } catch (error) {
    return { ...result, failureReason: error instanceof Error ? error.message : String(error) };
  }
}

function applyCollectResult(result: TerminalLegResult, collect: CollectResult, sale: TerminalLegSale, method: PaymentMethodDescriptor, legId: string, legAmount: number): TerminalLegResult {
  result.collect = collect;
  if (collect.amountMinor != null && (!Number.isSafeInteger(collect.amountMinor) || collect.amountMinor < 0)) {
    return { ...result, outcome: 'unrecorded', failureReason: 'invalid_amount' };
  }
  result.chargedMinor = typeof collect.amountMinor === 'number' && collect.amountMinor !== legAmount ? collect.amountMinor : null;
  result.failureReason = collect.failureReason ?? null;
  if (collect.outcome === 'cancelled' && method.capabilities.void && sale.voidTender(legId)) {
    result.outcome = 'voided';
  } else if (collect.outcome === 'captured' || collect.outcome === 'authorized') {
    result.outcome = 'unrecorded';
    const intent = collect.providerRefs?.paymentIntentId;
    if (method.capture.mode === 'server' && typeof intent === 'string') sale.setTenderIntent?.(legId, intent);
    if (typeof collect.amountMinor === 'number' && collect.amountMinor !== legAmount) {
      const recorded = sale.markPartialTender(legId, { chargedMinor: collect.amountMinor, status: collect.outcome, providerRefs: collect.providerRefs,
        ...(typeof collect.providerRefs.reference === 'string' ? { reference: collect.providerRefs.reference } : {}) });
      return { ...result, failureReason: !recorded ? 'partial_unrecorded' : collect.amountMinor < legAmount ? 'under_charge' : 'over_charge' };
    }
    if (sale.setTenderStatus(legId, collect.outcome)) result.outcome = collect.outcome;
  } else {
    sale.setTenderStatus(legId, 'failed');
  }
  return result;
}

export interface SettleTerminalLegInput {
  driver: PaymentDriver;
  method: PaymentMethodDescriptor;
  /** The held leg's payment id. */
  legId: string;
  currency: string;
  transport: PaymentTransport;
  /** The intent recorded on the held leg (`Payment.paymentIntentId`), if any. */
  paymentIntentId?: string;
  sale: TerminalLegSale;
}

/** Check payment on a held leg (ruling B, H1): one driver.settle read, written like a collect's result. Still unknown, a rejection or no settle: the leg stays held. Never throws. */
export async function settleTerminalLeg(input: SettleTerminalLegInput): Promise<TerminalLegResult> {
  const { driver, method, legId, currency, transport, paymentIntentId, sale } = input;
  const result: TerminalLegResult = { legId, amountMinor: null, outcome: 'failed', failureReason: null, collect: null, chargedMinor: null };
  try {
    const legAmount = sale.tenderAmount(legId);
    if (legAmount === null) return { ...result, outcome: 'refused' };
    result.amountMinor = legAmount;
    if (!driver.settle) return { ...result, outcome: 'held', failureReason: 'settle_unsupported' };
    const collect = await driver.settle({ legId, providerRefs: paymentIntentId ? { paymentIntentId } : {}, amountMinor: legAmount, currency, transport });
    if (typeof collect?.outcome !== 'string') throw new Error('invalid collect result');
    return applyCollectResult(result, collect, sale, method, legId, legAmount);
  } catch (error) {
    return { ...result, outcome: 'held', failureReason: error instanceof PaymentStateUnknownError ? error.code : error instanceof Error ? error.message : String(error) };
  }
}
