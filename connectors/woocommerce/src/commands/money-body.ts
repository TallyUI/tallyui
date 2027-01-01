import { minorUnitDigits, type PaymentMethodKind } from '@tallyui/core';

export type WooRecordMethods = ReadonlyMap<string, { tendered: boolean }>;

const object = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

// Mirrors Ledger::is_recordable (2.0.7). The till offers only manual methods (components offered-methods.ts), as v2 records only manual ones; an offline record/queue device method is listed here but never offered.
export function wooRecordMethods(body: unknown): WooRecordMethods {
  const methods = new Map<string, { tendered: boolean }>();
  if (!object(body) || !Array.isArray(body.methods)) return methods;
  for (const row of body.methods) {
    if (!object(row) || typeof row.id !== 'string' || !row.id || !object(row.capture)) continue;
    const caps = object(row.capture.capabilities) ? row.capture.capabilities : object(row.capabilities) ? row.capabilities : {};
    if (row.capture.mode === 'manual' || caps.offline === 'record' || caps.offline === 'queue') {
      methods.set(row.id, { tendered: row.kind === 'cash' && caps.change === true });
    }
  }
  return methods;
}

/**
 * A WCPOS 2.0 ledger `record` body uses the till's own method id when the store lists it as recordable, else `pos_cash`
 * or `pos_card`. Only cash methods that support change take `tendered`; change is never sent. `digits` is the
 * decimal places of the amounts, the currency's unless the sale carries a display exponent.
 * The session is sent because the store counts a payment only in the session it names.
 */
export function paymentRecordBody(payment: { id: string; method: PaymentMethodKind; methodId?: string; amountMinor: number; tenderedMinor?: number },
  currency: string, digits = minorUnitDigits(currency), methods?: WooRecordMethods, sessionId?: string) {
  const major = (minor: number) => (minor / 10 ** digits).toFixed(digits);
  const cash = payment.method === 'cash';
  const own = payment.methodId !== undefined ? methods?.get(payment.methodId) : undefined;
  const method_id = own ? payment.methodId : cash ? 'pos_cash' : 'pos_card';
  const tenders = own ? own.tendered : cash;
  return { payment: {
    id: payment.id, method_id, amount: major(payment.amountMinor), currency,
    ...(tenders && payment.tenderedMinor !== undefined ? { tendered: major(payment.tenderedMinor) } : {}),
    ...(typeof sessionId === 'string' && sessionId ? { session_id: sessionId } : {}),
  } };
}

type WooRecordPayment = ReturnType<typeof paymentRecordBody>['payment'];

/** What a 422 `wcpos_command_conflict` says the store holds under the payment's id (`data.payment`); undefined when it cannot be read. */
function storedPayment(body: unknown) {
  const stored = object(body) && object(body.data) ? body.data.payment : undefined;
  if (!object(stored)) return undefined;
  const { id, method_id, amount, currency, session_id } = stored;
  if (typeof id !== 'string' || typeof method_id !== 'string' || typeof currency !== 'string'
    || typeof amount !== 'string' || !/^\d+(\.\d+)?$/.test(amount)
    || (session_id !== undefined && typeof session_id !== 'string')) return undefined;
  return { id, method_id, amount, currency, session_id: session_id || undefined };
}

/**
 * The payment to send once more after a 422 `wcpos_command_conflict`, or undefined when the refusal stands. The store
 * replays only the body it knows, so the same payment goes again under the session the store holds it in, or under none.
 * Another id, method, amount or currency is another payment; with the same session it is some other field that differs.
 * An answer that does not say what is stored gets the payment without its session, which is what an older till build sent.
 */
export function conflictReplay(sent: WooRecordPayment, body: unknown): WooRecordPayment | undefined {
  const { session_id, ...payment } = sent;
  const stored = storedPayment(body);
  if (!stored) return session_id ? payment : undefined;
  if (stored.id !== sent.id || stored.method_id !== sent.method_id || stored.currency !== sent.currency
    || Number(stored.amount) !== Number(sent.amount) || stored.session_id === session_id) return undefined;
  return stored.session_id ? { ...payment, session_id: stored.session_id } : payment;
}
