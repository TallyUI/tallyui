import type { ServerTerminalAnswer, ServerTerminalClient, ServerTerminalRef } from '@tallyui/core';
import type { CollectResult, DriverStatus, PaymentDriver } from './types';

// The hold may still be live, so the till must not treat the leg as unpaid.
const STATE_UNKNOWN = 'payment_state_unknown';

export interface ServerTerminalDriverOptions {
  /** Matches the payment method's `capture.provider`. */
  provider: string;
  client: ServerTerminalClient;
  /** Milliseconds between status calls while the answer is pending; default 1000. */
  pollMs?: number;
  /** Pending `status` answers (not counting collect) before cancelling with `timed_out`; default 120. */
  maxPolls?: number;
  /** Extra attempts after a retryable refusal or a thrown call, per call; default 2. */
  retries?: number;
  /** Timer functions; defaults to globalThis timers. */
  timers?: { setTimeout: (fn: () => void, ms: number) => unknown; clearTimeout: (handle: unknown) => void };
}

export function createServerTerminalDriver(options: ServerTerminalDriverOptions): PaymentDriver {
  const { client, pollMs = 1000, maxPolls = 120, retries = 2, timers = globalThis } = options;
  const wait = () => new Promise<void>((resolve) => { timers.setTimeout(resolve, pollMs); });
  const intents = new Map<string, string>();
  const deadLegs = new Set<string>();
  const listeners = new Set<(status: DriverStatus) => void>();
  let status: DriverStatus = { connection: 'disconnected', reader: null };
  let cancelCollection: (() => Promise<void>) | undefined;
  const publish = (next: DriverStatus) => {
    status = next;
    listeners.forEach((listener) => listener(status));
  };
  return {
    provider: options.provider,
    captureModes: ['server'],
    capabilities: { discovery: 'harness', cancel: 'app', refund: false },
    availability: () => ({ available: true }),
    async connect(reader) { publish({ connection: 'connected', reader }); },
    async disconnect() {
      await cancelCollection?.();
      publish({ connection: 'disconnected', reader: null });
    },
    status$: {
      get: () => status,
      subscribe(listener) {
        listeners.add(listener);
        return () => { listeners.delete(listener); };
      },
    },
    async cancel() { await cancelCollection?.(); },
    async void(input) {
      const { paymentIntentId } = input.providerRefs;
      if (typeof paymentIntentId !== 'string' || !paymentIntentId) return { ok: false, reason: 'no_payment_intent' };
      try {
        const answer = await client.cancel({ clientPaymentId: input.legId, paymentIntentId });
        return answer.ok && answer.state === 'cancelled' ? { ok: true } : { ok: false, reason: answer.ok ? answer.state : answer.code };
      } catch (error) {
        return { ok: false, reason: error instanceof Error ? error.message : String(error) };
      }
    },
    async collect({ legId, amountMinor, currency, transport }) {
      const reader = status.reader;
      if (status.connection !== 'connected' || !reader) throw new Error('No reader connected');
      if (cancelCollection) throw new Error('Reader is in use');
      if (deadLegs.has(legId)) throw new Error('Payment leg cannot be collected again; start a new leg');
      const providerRefs = () => intents.has(legId) ? { paymentIntentId: intents.get(legId) } : {};
      const result = (outcome: CollectResult['outcome'], failureReason: string | null): CollectResult => ({
        outcome, failureReason, providerRefs: providerRefs(), receipt: {}, amountMinor: outcome === 'captured' ? amountMinor : null, transport,
      });
      const cancelKnown = async () => {
        const paymentIntentId = intents.get(legId);
        if (paymentIntentId !== undefined) {
          try { return await client.cancel({ clientPaymentId: legId, paymentIntentId }); } catch { return; }
        }
      };
      let cancelRequested = false;
      let cashierCancel: Promise<ServerTerminalAnswer | undefined> | undefined;
      const settleHold = async (): Promise<'captured' | 'none' | 'unknown'> => {
        if (!intents.has(legId)) return 'none';
        let answer = cashierCancel && await cashierCancel;
        const settled = () => answer?.ok && ['authorized', 'cancelled', 'declined'].includes(answer.state);
        if (!settled()) answer = await cancelKnown();
        if (!settled() && cashierCancel) answer = await cashierCancel;
        if (!settled()) {
          try { answer = await client.status({ clientPaymentId: legId, paymentIntentId: intents.get(legId)! }); } catch { return 'unknown'; }
        }
        if (answer?.ok && answer.state === 'authorized') return 'captured';
        return settled() ? 'none' : 'unknown';
      };
      cancelCollection = async () => {
        cancelRequested = true;
        if (intents.has(legId)) cashierCancel ??= cancelKnown();
        await cashierCancel;
      };
      let ref: ServerTerminalRef | undefined;
      let pendingPolls = 0;
      let failures = 0;
      try {
        for (;;) {
          let answer: ServerTerminalAnswer;
          try {
            answer = ref ? await client.status(ref) : await client.collect({ clientPaymentId: legId, amountMinor, currency, readerId: reader.id, ...providerRefs() });
          } catch (error) {
            if ((!cancelRequested || !intents.has(legId)) && failures < retries) await wait();
            if ((cancelRequested && intents.has(legId)) || failures++ >= retries) {
              if (await settleHold() === 'captured') return result('captured', null);
              throw error;
            }
            continue;
          }
          if (answer.paymentIntentId !== undefined) intents.set(legId, answer.paymentIntentId);
          if (cancelRequested && !cashierCancel) await cancelCollection();
          const reused = !answer.ok && answer.code === 'client_payment_id_reused';
          if (!answer.ok && ['unknown_payment', 'client_payment_id_reused', 'payment_cancelled'].includes(answer.code)) deadLegs.add(legId);
          if (!answer.ok && answer.code === 'unknown_payment') intents.delete(legId);
          const pollLimit = answer.ok && answer.state === 'pending' && ref && ++pendingPolls >= maxPolls;
          const cashier = cashierCancel && await cashierCancel;
          if (!reused && !pollLimit && (answer.ok || !answer.retryable) && cashier?.ok && cashier.state === 'cancelled') return result('cancelled', cashier.failureReason ?? null);
          if (!reused && cashier?.ok && cashier.state === 'authorized') return result('captured', null);
          if (!answer.ok) {
            if (answer.retryable && !reused) {
              if (!cancelRequested && failures++ < retries) {
                await wait();
                if (!cancelRequested) continue;
              }
            } else {
              if (answer.code === 'payment_cancelled') return result('cancelled', answer.code);
              if (['payment_recorded', 'already_captured', 'unknown_payment'].includes(answer.code)) return result('declined', answer.code);
            }
            if (reused) { await cancelKnown(); return result('declined', answer.code); }
            const hold = await settleHold();
            if (hold === 'captured') return result('captured', null);
            if (hold === 'unknown') throw new Error(STATE_UNKNOWN);
            return result('declined', answer.code);
          }
          failures = 0;
          switch (answer.state) {
            /** The server captures the hold inside order.create. A failed capture returns a payment_capture_failed/payment_capture_uncertain warning, so the till treats the leg as taken here. */
            case 'authorized':
              if (cancelRequested) {
                try {
                  const checked = await client.status({ clientPaymentId: legId, paymentIntentId: answer.paymentIntentId });
                  if (!checked.ok && (checked.code === 'payment_cancelled' || checked.code === 'unknown_payment')) {
                    deadLegs.add(legId);
                    if (checked.code === 'payment_cancelled') return result('cancelled', checked.code);
                    intents.delete(legId);
                    return result('declined', checked.code);
                  }
                  if (checked.ok && checked.state === 'cancelled') return result('cancelled', checked.failureReason ?? null);
                  if (checked.ok && checked.state === 'declined') return result('declined', checked.failureReason ?? 'declined');
                } catch { return result('captured', null); }
              }
              return result('captured', null);
            case 'declined': return result('declined', answer.failureReason ?? 'declined');
            case 'cancelled': return result('cancelled', answer.failureReason ?? null);
            case 'pending':
              if (pollLimit) {
                const hold = await settleHold();
                if (hold === 'captured') return result('captured', null);
                if (hold === 'unknown') throw new Error(STATE_UNKNOWN);
                return result('cancelled', 'timed_out');
              }
              ref = { clientPaymentId: legId, paymentIntentId: answer.paymentIntentId };
              await wait();
              break;
            default: {
              const hold = await settleHold();
              if (hold === 'captured') return result('captured', null);
              if (hold === 'unknown') throw new Error(STATE_UNKNOWN);
              return result('declined', 'invalid_answer');
            }
          }
        }
      } finally {
        cancelCollection = undefined;
      }
    },
  };
}
