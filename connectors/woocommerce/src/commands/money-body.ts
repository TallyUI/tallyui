import { minorUnitDigits, type PaymentMethodKind } from '@tallyui/core';

export type WooRecordMethods = ReadonlyMap<string, { tendered: boolean }>;

// Mirrors Ledger::is_recordable (2.0.7). The till offers only manual methods (components offered-methods.ts), as v2 records only manual ones; an offline record/queue device method is listed here but never offered.
export function wooRecordMethods(body: unknown): WooRecordMethods {
  const methods = new Map<string, { tendered: boolean }>();
  const object = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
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
