import type { PaymentMethodDescriptor } from '@tallyui/core';
import type { Payment } from '../order/types';
import { legStatus } from '../tender/payment-legs';
import type { PaymentTransport } from '../tender/tender-state';
import { PAYMENT_STATE_UNKNOWN } from './payment-state-unknown';
import type { CollectResult, PaymentDriver } from './types';

/** The longest a write-ahead may hold up the reader, and the longest `collectRefusal` may after it. */
export const BEFORE_COLLECT_WAIT_MS = 1500;

/** The useSale leg calls collectTerminalLeg needs: pass the live sale object. */
export interface TerminalLegSale {
  addTender(input: { method: 'external'; methodId?: string; captureMode?: string; amountMinor: number; status: 'pending'; units?: Readonly<Record<string, number>> }): string | null;
  tenderAmount(paymentId: string): number | null;
  beforeCollect?(legId: string): Promise<void> | void;
  /**
   * Asked after the write-ahead, right before the reader. A string is the reason not to ask the reader: the leg is failed, except for
   * `cancelled`, which says the leg is no longer pending. An answer that rejects or takes too long stops nothing; the hook is then
   * asked once more, and only what it answers at once counts.
   */
  collectRefusal?(legId: string): string | null | Promise<string | null>;
  markPartialTender(paymentId: string, partial: NonNullable<Payment['partial']>): boolean;
  setTenderStatus(paymentId: string, status: 'authorized' | 'captured' | 'failed'): boolean;
  setTenderIntent?(paymentId: string, paymentIntentId: string): boolean;
  barTenderCapture?(paymentId: string): boolean;
  noteTenderTaken?(paymentId: string): boolean;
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
  /** Asked before the reader is: true when the cashier has pressed Cancel. The reader is then never asked, and the leg is voided, or failed when it
   * can't be. A throw counts as not pressed. Once the reader has been asked, only the driver's own `cancel` ends the payment. */
  cancelRequested?: () => boolean;
  sale: TerminalLegSale;
}

/** `unrecorded`: the terminal took the money (captured or authorized) but the sale did not record the status; the caller must void or refund it on the terminal; `collect` holds the provider refs.
 * `held`: the driver cannot know whether the card's hold is live (PaymentStateUnknownError). The leg stays pending, with the intent recorded when known. It is neither paid nor unpaid: check it with settleTerminalLeg, or void it after checking with the card provider (SERVER_LEG_UNKNOWN). */
export type TerminalLegOutcome = 'refused' | 'captured' | 'authorized' | 'failed' | 'voided' | 'unrecorded' | 'held';

export interface TerminalLegResult {
  /** The leg's payment id; null when addTender refused, or the sale took no leg (`refused`), and the driver was never called. */
  legId: string | null;
  /** The leg's recorded amount, which the reader was asked for; null when no leg was recorded. It can be less than requested: addTender caps an external leg at what is due. */
  amountMinor: number | null;
  outcome: TerminalLegOutcome;
  /** The driver's reason, `invalid_amount`, `under_charge` or `over_charge` (partial recorded), `partial_unrecorded` (write refused), a rejection's message, or null.
   * When the reader was never asked: `finished_elsewhere` (another order finished this sale), `coupon_carry_stale` (the sale's carried coupon no longer fits it) or `cancelled` (Cancel was pressed first, or the leg was voided or removed, or the sale replaced, meanwhile). */
  failureReason: string | null;
  /** The driver's result, or null when collect rejected or never ran. The caller reads providerRefs and receipt from it. */
  collect: CollectResult | null;
  /** What the reader reports it took, when that differs from the leg or the result failed. On a capture or authorization for a different amount the leg stays pending with a partial if recorded; on a cancelled or declined result that reports an amount it is reported only, with no partial. `invalid_amount` leaves no partial and returns null here. */
  chargedMinor: number | null;
}

function unknownState(error: unknown): { paymentIntentId?: string; captureBarred: boolean; providerTaken: boolean } | null {
  if (!error || typeof error !== 'object' || !('code' in error) || error.code !== PAYMENT_STATE_UNKNOWN) return null;
  const intent = 'paymentIntentId' in error && error.paymentIntentId;
  return { ...(typeof intent === 'string' && intent ? { paymentIntentId: intent } : {}), captureBarred: 'captureBarred' in error && error.captureBarred === true,
    providerTaken: 'providerTaken' in error && error.providerTaken === true };
}

/** Why the sale says not to ask the reader, or null. Only an answer that takes time is waited for. */
function refusalOf(sale: TerminalLegSale, legId: string): string | null | Promise<string | null> {
  const ask = () => { try { return sale.collectRefusal?.(legId) ?? null; } catch { return null; } };
  const answer = ask();
  if (answer === null || typeof answer === 'string') return answer;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_resolve, reject) => { timer = setTimeout(reject, BEFORE_COLLECT_WAIT_MS); });
  return Promise.race([answer, timeout]).catch(() => {
    const again = ask();
    if (typeof again === 'string') return again;
    void Promise.resolve(again).catch(() => undefined);
    return null;
  }).finally(() => clearTimeout(timer));
}

/** Ends a cancelled leg: voided when the method can void and the sale accepts it, failed otherwise. */
function voidOrFail(sale: TerminalLegSale, method: PaymentMethodDescriptor, legId: string): 'voided' | 'failed' {
  if (method.capabilities.void && sale.voidTender(legId)) return 'voided';
  sale.setTenderStatus(legId, 'failed');
  return 'failed';
}

/**
 * Records a pending leg, then asks the reader for the recorded amount, which can be less than requested.
 * A refusal skips collection. Capture and authorization are applied as reported; an authorized leg stays in motion, not paid.
 * An under- or over-charge stays pending with the reader's partial and returns `unrecorded` (#1662 S1; over-charge: desk 2 Dec 2026).
 * A cancellation, the reader's or a Cancel pressed before it was asked, is voided when the method can void and the sale accepts the void; an unknown payment state is held. Other outcomes and rejections are failed.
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
    const cancelled = () => { try { return input.cancelRequested?.() === true; } catch { return false; } };
    const endCancelled = (): TerminalLegResult => ({ ...result, outcome: voidOrFail(sale, method, legId), failureReason: 'cancelled' });

    if (sale.beforeCollect) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const timeout = new Promise<void>(resolve => { timer = setTimeout(resolve, BEFORE_COLLECT_WAIT_MS); });
      await Promise.race([Promise.resolve().then(() => sale.beforeCollect?.(legId)), timeout]).catch(() => undefined);
      clearTimeout(timer);
    }
    if (cancelled()) return endCancelled();
    const asked = refusalOf(sale, legId), refusal = asked === null || typeof asked === 'string' ? asked : await asked;
    // A leg that is already gone needs no void; otherwise the Cancel comes before any other reason. Nothing is awaited from here to the reader.
    if (refusal !== 'cancelled' && cancelled()) return endCancelled();
    if (refusal !== null) {
      if (refusal !== 'cancelled') sale.setTenderStatus(legId, 'failed');
      return { ...result, failureReason: refusal };
    }
    let collect: CollectResult;
    try {
      collect = await driver.collect({ legId, amountMinor: legAmount, currency, method, transport, handoff: input.handoff ?? null, tipEligibleMinor: null,
        ...(method.capture.mode === 'server' ? { onIntent(paymentIntentId: string) {
          try { sale.setTenderIntent?.(legId, paymentIntentId); } catch { return; }
        } } : {}),
      });
      if (typeof collect?.outcome !== 'string') throw new Error('invalid collect result');
    } catch (error) {
      const state = unknownState(error);
      if (state) {
        result.outcome = 'held';
        if (method.capture.mode === 'server' && state.providerTaken) try { sale.noteTenderTaken?.(legId); } catch { /* keep the driver's answer */ }
        if (method.capture.mode === 'server' && state.paymentIntentId) sale.setTenderIntent?.(legId, state.paymentIntentId);
        if (method.capture.mode === 'server' && state.captureBarred) sale.barTenderCapture?.(legId);
        return { ...result, failureReason: PAYMENT_STATE_UNKNOWN };
      }
      sale.setTenderStatus(legId, 'failed');
      return { ...result, failureReason: error instanceof Error ? error.message : String(error) };
    }
    return applyCollectResult(result, collect, sale, method, legId, legAmount);
  } catch (error) {
    if (method.capture.mode === 'server' && result.legId && (result.collect?.outcome === 'captured' || result.collect?.outcome === 'authorized'))
      try { sale.noteTenderTaken?.(result.legId); } catch { /* keep the write error */ }
    return { ...result, failureReason: error instanceof Error ? error.message : String(error) };
  }
}

function applyCollectResult(result: TerminalLegResult, collect: CollectResult, sale: TerminalLegSale, method: PaymentMethodDescriptor, legId: string, legAmount: number): TerminalLegResult {
  result.collect = collect;
  const intent = collect.providerRefs?.paymentIntentId;
  const taken = (collect.outcome === 'captured' || collect.outcome === 'authorized') && method.capture.mode === 'server';
  if (taken && typeof intent === 'string') sale.setTenderIntent?.(legId, intent);
  if (collect.amountMinor != null && (!Number.isSafeInteger(collect.amountMinor) || collect.amountMinor < 0)) {
    if (taken) try { sale.noteTenderTaken?.(legId); } catch { /* keep the driver's answer */ }
    return { ...result, outcome: 'unrecorded', failureReason: 'invalid_amount' };
  }
  result.chargedMinor = typeof collect.amountMinor === 'number' && collect.amountMinor !== legAmount ? collect.amountMinor : null;
  result.failureReason = collect.failureReason ?? null;
  if (collect.outcome === 'cancelled') {
    result.outcome = voidOrFail(sale, method, legId);
  } else if (collect.outcome === 'captured' || collect.outcome === 'authorized') {
    result.outcome = 'unrecorded';
    if (typeof collect.amountMinor === 'number' && collect.amountMinor !== legAmount) {
      const recorded = sale.markPartialTender(legId, { chargedMinor: collect.amountMinor, status: collect.outcome, providerRefs: collect.providerRefs,
        ...(typeof collect.providerRefs?.reference === 'string' ? { reference: collect.providerRefs.reference } : {}) });
      if (!recorded && taken) try { sale.noteTenderTaken?.(legId); } catch { /* keep the driver's answer */ }
      return { ...result, failureReason: !recorded ? 'partial_unrecorded' : collect.amountMinor < legAmount ? 'under_charge' : 'over_charge' };
    }
    if (sale.setTenderStatus(legId, collect.outcome)) result.outcome = collect.outcome;
    else if (taken) try { sale.noteTenderTaken?.(legId); } catch { /* keep the driver's answer */ }
  } else {
    sale.setTenderStatus(legId, 'failed');
  }
  return result;
}

export interface SettleTerminalLegInput {
  driver: PaymentDriver;
  method: PaymentMethodDescriptor;
  /** The held leg, read from the sale's payments; its id, intent and bar are used */
  leg: Payment;
  currency: string;
  transport: PaymentTransport;
  sale: TerminalLegSale;
}

/** Check payment on a held leg (ruling B, H1): one driver.settle read, written like a collect's result. Still unknown, a rejection or no settle: the leg stays held. Never throws. */
export async function settleTerminalLeg(input: SettleTerminalLegInput): Promise<TerminalLegResult> {
  const { driver, method, leg, currency, transport, sale } = input;
  const { id: legId, paymentIntentId } = leg;
  const result: TerminalLegResult = { legId, amountMinor: null, outcome: 'failed', failureReason: null, collect: null, chargedMinor: null };
  try {
    if (legStatus(leg) !== 'pending' || leg.captureMode !== 'server' || leg.partial !== undefined) return { ...result, outcome: 'refused', failureReason: 'not_held' };
    const legAmount = sale.tenderAmount(legId);
    if (legAmount === null) return { ...result, outcome: 'refused' };
    result.amountMinor = legAmount;
    if (!driver.settle) return { ...result, outcome: 'held', failureReason: 'settle_unsupported' };
    const collect = await driver.settle({ legId, providerRefs: paymentIntentId ? { paymentIntentId } : {}, amountMinor: legAmount, currency, transport, ...(leg.captureBarred === true ? { captureBarred: true } : {}) });
    if (typeof collect?.outcome !== 'string') throw new Error('invalid collect result');
    if (leg.captureBarred === true && (collect.outcome === 'captured' || collect.outcome === 'authorized')) {
      try { sale.noteTenderTaken?.(legId); } catch { /* keep the driver's answer */ }
      return { ...result, collect, outcome: 'held', failureReason: 'capture_barred' };
    }
    return applyCollectResult(result, collect, sale, method, legId, legAmount);
  } catch (error) {
    if (method.capture.mode === 'server' && result.legId && (result.collect?.outcome === 'captured' || result.collect?.outcome === 'authorized'))
      try { sale.noteTenderTaken?.(result.legId); } catch { /* keep the write error */ }
    const state = unknownState(error);
    if (state?.providerTaken && leg.captureMode === 'server') try { sale.noteTenderTaken?.(legId); } catch { /* keep the driver's answer */ }
    if (state?.paymentIntentId && state.paymentIntentId !== leg.paymentIntentId && leg.captureMode === 'server') {
      try { sale.setTenderIntent?.(legId, state.paymentIntentId); } catch (intentWriteError) { void intentWriteError; }
    }
    if (state?.captureBarred && !leg.captureBarred) sale.barTenderCapture?.(legId);
    return { ...result, outcome: 'held', failureReason: state ? PAYMENT_STATE_UNKNOWN : error instanceof Error ? error.message : String(error) };
  }
}
