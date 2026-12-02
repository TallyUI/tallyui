import type { PaymentMethodDescriptor } from '@tallyui/core';
import type { PaymentTransport } from '../tender/tender-state';
import type { CollectResult, PaymentDriver } from './types';

/** The useSale leg calls collectTerminalLeg needs: pass the live sale object. */
export interface TerminalLegSale {
  addTender(input: { method: 'external'; methodId?: string; amountMinor: number; status: 'pending' }): string | null;
  setTenderStatus(paymentId: string, status: 'authorized' | 'captured' | 'failed'): boolean;
  voidTender(paymentId: string): boolean;
}

export interface CollectTerminalLegInput {
  driver: PaymentDriver;
  method: PaymentMethodDescriptor;
  amountMinor: number;
  currency: string;
  transport: PaymentTransport;
  handoff?: Record<string, unknown> | null;
  sale: TerminalLegSale;
}

export type TerminalLegOutcome = 'refused' | 'captured' | 'authorized' | 'failed' | 'voided';

export interface TerminalLegResult {
  /** The leg's payment id; null when addTender refused and the driver was never called. */
  legId: string | null;
  outcome: TerminalLegOutcome;
  /** The driver's reason (`card_declined`, `timed_out`, …), a rejection's message, or null. */
  failureReason: string | null;
  /** The driver's result, or null when collect rejected or never ran. The caller reads providerRefs and receipt from it. */
  collect: CollectResult | null;
  /** A different amount reported by the reader: the leg keeps the requested amount. */
  chargedMinor: number | null;
}

/**
 * Records a pending leg before asking the reader. A refusal skips collection; otherwise
 * the driver collects without tips. Apply its capture or authorization, void a cancellation
 * when permitted, and fail other outcomes or rejections. Report any amount discrepancy.
 * It never throws: a sale error leaves the leg as it is. Call from a press handler, not
 * an effect, so the outcome is applied even when the pane unmounts.
 */
export async function collectTerminalLeg(input: CollectTerminalLegInput): Promise<TerminalLegResult> {
  const { sale, method, amountMinor, currency, transport, driver } = input;
  const result: TerminalLegResult = { legId: null, outcome: 'failed', failureReason: null, collect: null, chargedMinor: null };
  try {
    const legId = sale.addTender({ method: 'external', methodId: method.id, amountMinor, status: 'pending' });
    result.legId = legId;
    if (legId === null) return { ...result, outcome: 'refused' };

    let collect: CollectResult;
    try {
      collect = await driver.collect({ legId, amountMinor, currency, method, transport, handoff: input.handoff ?? null, tipEligibleMinor: null });
    } catch (error) {
      sale.setTenderStatus(legId, 'failed');
      return { ...result, failureReason: error instanceof Error ? error.message : String(error) };
    }
    result.collect = collect;
    result.chargedMinor = typeof collect.amountMinor === 'number' && collect.amountMinor !== amountMinor ? collect.amountMinor : null;
    result.failureReason = collect.failureReason ?? null;
    if (collect.outcome === 'cancelled' && method.capabilities.void && sale.voidTender(legId)) {
      result.outcome = 'voided';
    } else {
      const status = collect.outcome === 'captured' || collect.outcome === 'authorized' ? collect.outcome : 'failed';
      sale.setTenderStatus(legId, status);
      result.outcome = status;
    }
    return result;
  } catch (error) {
    return { ...result, outcome: 'failed', failureReason: error instanceof Error ? error.message : String(error) };
  }
}
