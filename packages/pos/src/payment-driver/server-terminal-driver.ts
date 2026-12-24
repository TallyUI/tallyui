import type { ServerTerminalAnswer, ServerTerminalClient, ServerTerminalRef } from '@tallyui/core';
import { uuidv7Ms } from '../pos-order/uuidv7';
import { PaymentStateUnknownError } from './payment-state-unknown';
import type { CollectInput, CollectResult, DriverStatus, PaymentDriver } from './types';

type Settlement = Pick<CollectResult, 'outcome' | 'failureReason'> & { amountMinor?: number };
type CancelResult = { answer: ServerTerminalAnswer } | { threw: true };

// A refusal that proves no hold was made, when no call for the leg threw (ruling B S2, amended 4 Dec).
// The 16 Dec ruling (#2469) includes the provider's refusal to create a payment.
const NO_HOLD_REFUSALS = new Set(['reader_busy', 'reader_offline', 'unknown_reader', 'store_configuration', 'invalid_payload', 'stripe_refused']);
/** A find answer of unknown_payment counts as "no payment" only for a leg id at least this old (UUIDv7 time), so a collect still being processed server-side is not read as none (desk ruling Q3, #2466). */
const FIND_NOT_FOUND_AFTER_MS = 60_000;

function settled(answer: ServerTerminalAnswer): Settlement | null {
  if (answer.ok) {
    const amount = typeof answer.amountMinor === 'number' ? { amountMinor: answer.amountMinor } : {};
    switch (answer.state) {
      case 'authorized': return { outcome: 'captured', failureReason: null, ...amount };
      case 'cancelled': return { outcome: 'cancelled', failureReason: answer.failureReason ?? null, ...amount };
      case 'declined': return { outcome: 'declined', failureReason: answer.failureReason ?? 'declined', ...amount };
    }
  } else {
    if (answer.code === 'payment_cancelled') return { outcome: 'cancelled', failureReason: answer.code };
  }
  return null;
}

export interface ServerTerminalDriverOptions {
  /** Matches the payment method's `capture.provider`. */
  provider: string;
  client: ServerTerminalClient;
  /** Clock for the find age rule; defaults to Date.now. */
  now?: () => number;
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
  const { client, pollMs = 1000, maxPolls = 120, retries = 2, timers = globalThis, now = Date.now } = options;
  const intents = new Map<string, string>();
  const deadLegs = new Set<string>();
  const barred = new Set<string>();
  const capturable = (legId: string, mapping: Settlement) => mapping.outcome !== 'captured' || !barred.has(legId);
  const cancels = new Map<string, Promise<CancelResult>>();
  const record = (legId: string, answer: ServerTerminalAnswer) => {
    if (answer.paymentIntentId !== undefined) intents.set(legId, answer.paymentIntentId);
    if (!answer.ok && ['unknown_payment', 'payment_cancelled', 'client_payment_id_reused'].includes(answer.code)) deadLegs.add(legId);
    return answer;
  };
  const providerRefs = (legId: string) => intents.has(legId) ? { paymentIntentId: intents.get(legId) } : {};
  const result = (input: Pick<CollectInput, 'legId' | 'amountMinor' | 'transport'>, mapping: Settlement): CollectResult => ({
    ...mapping, providerRefs: providerRefs(input.legId), receipt: {}, amountMinor: mapping.outcome === 'captured' ? (mapping.amountMinor ?? input.amountMinor) : null, transport: input.transport,
  });
  const sendCancel = (legId: string, paymentIntentId: string) => {
    const sent = (async () => record(legId, await client.cancel({ clientPaymentId: legId, paymentIntentId })))();
    const prior = cancels.get(legId);
    const own: Promise<CancelResult> = sent.then(answer => {
      if (settled(answer)?.outcome === 'cancelled') barred.add(legId);
      return { answer };
    }, () => { barred.add(legId); return { threw: true }; });
    cancels.set(legId, prior ? prior.then(() => own) : own);
    return sent;
  };
  const cancelOnce = (legId: string, paymentIntentId: string) => {
    if (!cancels.has(legId)) void sendCancel(legId, paymentIntentId);
    return cancels.get(legId)!;
  };
  /** Ruling B capture rule: waits for every cancel sent for the leg and returns the last entry, or undefined if none was sent. */
  const cancelsAnswered = async (legId: string) => {
    let entry = cancels.get(legId);
    while (entry) {
      await entry;
      const next = cancels.get(legId);
      if (next === entry) return { entry };
      entry = next;
    }
    return { entry: undefined };
  };
  const readSettlement = async (legId: string, paymentIntentId: string, reportIntent?: (answer: ServerTerminalAnswer) => void) => {
    try {
      const answer = record(legId, await client.status({ clientPaymentId: legId, paymentIntentId }));
      reportIntent?.(answer);
      return settled(answer);
    } catch { return null; }
  };
  const listeners = new Set<(status: DriverStatus) => void>();
  let status: DriverStatus = { connection: 'disconnected', reader: null };
  let cancelCollection: (() => Promise<void>) | undefined;
  let collectingLeg: string | undefined;
  const publish = (next: DriverStatus) => {
    status = next;
    listeners.forEach((listener) => listener(status));
  };
  return {
    provider: options.provider,
    captureModes: ['server'],
    capabilities: { discovery: 'harness', cancel: 'app', refund: false, ...(typeof client.find === 'function' ? { lookup: true } : {}) },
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
      if (input.legId === collectingLeg) return { ok: false, reason: 'collect_in_progress' };
      const { paymentIntentId } = input.providerRefs;
      if (typeof paymentIntentId !== 'string' || !paymentIntentId) return { ok: false, reason: 'no_payment_intent' };
      try {
        const entry = cancels.get(input.legId);
        const previous = entry && await entry;
        const prior = previous && 'answer' in previous ? previous.answer : undefined;
        const outcome = prior && settled(prior)?.outcome;
        const answer = prior && outcome === 'cancelled' ? prior : await sendCancel(input.legId, paymentIntentId);
        // #1944: the void is ok only on an explicit cancel; `declined` and `unknown_payment` keep the leg held for a provider check
        return settled(answer)?.outcome === 'cancelled' ? { ok: true } : { ok: false, reason: answer.ok ? answer.state : answer.code };
      } catch (error) {
        return { ok: false, reason: error instanceof Error ? error.message : String(error) };
      }
    },
    /** Waits for every cancel before reading status and reports unknown if another cancel is sent during the read. */
    async settle(input) {
      if (input.legId === collectingLeg) throw new Error('collect_in_progress');
      const { paymentIntentId } = input.providerRefs;
      const hasIntent = typeof paymentIntentId === 'string' && paymentIntentId !== '';
      if (!hasIntent && !client.find) throw new PaymentStateUnknownError();
      const seen = (await cancelsAnswered(input.legId)).entry;
      if (input.captureBarred) barred.add(input.legId);
      let mapping: Settlement | null;
      let notFound = false;
      if (hasIntent) {
        intents.set(input.legId, paymentIntentId);
        mapping = await readSettlement(input.legId, paymentIntentId);
      } else {
        try {
          const answer = record(input.legId, await client.find!(input.legId));
          mapping = settled(answer);
          if (!answer.ok && answer.code === 'unknown_payment' && answer.paymentIntentId === undefined) {
            const ms = uuidv7Ms(input.legId);
            notFound = ms !== null && now() - ms >= FIND_NOT_FOUND_AFTER_MS;
          }
        } catch { mapping = null; }
      }
      if (!mapping || cancels.get(input.legId) !== seen || !capturable(input.legId, mapping)) throw new PaymentStateUnknownError(hasIntent ? paymentIntentId : intents.get(input.legId), barred.has(input.legId), notFound, mapping?.outcome === 'captured');
      return result(input, mapping);
    },
    async collect(input) {
      const { legId, amountMinor, currency } = input;
      const reader = status.reader;
      if (status.connection !== 'connected' || !reader) throw new Error('No reader connected');
      if (cancelCollection) throw new Error('Reader is in use');
      if (deadLegs.has(legId)) throw new Error('Payment leg cannot be collected again; start a new leg');
      collectingLeg = legId;
      let wake: (() => void) | undefined;
      let finish!: () => void;
      const finished = new Promise<void>(resolve => { finish = resolve; });
      let cancelRequested = false;
      cancelCollection = () => {
        cancelRequested = true;
        wake?.();
        return finished;
      };
      let ref: ServerTerminalRef | undefined;
      let pendingPolls = 0;
      let failures = 0;
      let lastFailure: 'throw' | { refusal: string } | null = null;
      let threw = false;
      let pollLimit = false;
      const reported = new Set<string>();
      const reportIntent = ({ paymentIntentId }: ServerTerminalAnswer) => {
        if (!input.onIntent || paymentIntentId === undefined || reported.has(paymentIntentId)) return;
        reported.add(paymentIntentId);
        try { input.onIntent(paymentIntentId); } catch { return; }
      };
      try {
        while (!cancelRequested) {
          let answer: ServerTerminalAnswer | undefined;
          try {
            answer = record(legId, ref ? await client.status(ref) : await client.collect({ clientPaymentId: legId, amountMinor, currency, readerId: reader.id, ...providerRefs(legId) }));
            reportIntent(answer);
            lastFailure = answer.ok ? null : { refusal: answer.code };
          } catch { threw = true; lastFailure = 'throw'; }
          const mapping = answer && settled(answer);
          // C1, P1: a settled answer wins unless Cancel raced an authorization.
          if (mapping && (!cancelRequested || mapping.outcome !== 'captured')) {
            if (!capturable(legId, mapping)) throw new PaymentStateUnknownError(intents.get(legId), true, false, true);
            return result(input, mapping);
          }
          if (cancelRequested) break; // C5
          if (answer?.ok && answer.state === 'pending') {
            failures = 0; // C2, P2
            if (ref && ++pendingPolls >= maxPolls) { pollLimit = true; break; } // P3
            ref = { clientPaymentId: legId, paymentIntentId: answer.paymentIntentId };
          } else if ((!answer || (!answer.ok && answer.retryable)) && failures < retries) {
            failures++; // C3: repeat the same call.
          } else break; // C4, P3

          await new Promise<void>(resolve => {
            const handle = timers.setTimeout(resolve, pollMs);
            wake = () => { timers.clearTimeout(handle as ReturnType<typeof setTimeout>); resolve(); };
          });
          wake = undefined;
        }

        const intent = intents.get(legId);
        if (intent === undefined) {
          if (!threw && lastFailure && lastFailure !== 'throw' && NO_HOLD_REFUSALS.has(lastFailure.refusal)) return result(input, { outcome: 'declined', failureReason: lastFailure.refusal }); // S2
          throw new PaymentStateUnknownError(); // S3
        }
        // S1: read status after the leg's single cancel, even if it threw.
        const cancelled = await cancelOnce(legId, intent);
        const checked = await readSettlement(legId, intent, reportIntent);
        // #1944: only a cancelled or captured (money taken, the safe side) cancel answer may stand in for the status read; a declined one leaves the leg unknown.
        const cancelMapping = 'answer' in cancelled ? settled(cancelled.answer) : null;
        const mapping = checked ?? (cancelMapping?.outcome === 'cancelled' || cancelMapping?.outcome === 'captured' ? cancelMapping : null);
        if (!mapping || !capturable(legId, mapping)) throw new PaymentStateUnknownError(intent, barred.has(legId), false, mapping?.outcome === 'captured');
        if (pollLimit && mapping.outcome === 'cancelled') mapping.failureReason = 'timed_out';
        return result(input, mapping);
      } catch (error) {
        if (error instanceof PaymentStateUnknownError) deadLegs.add(legId); // U
        throw error;
      } finally {
        collectingLeg = undefined;
        cancelCollection = undefined;
        finish();
      }
    },
  };
}
