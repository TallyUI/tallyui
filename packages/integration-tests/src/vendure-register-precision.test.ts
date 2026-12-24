// @vitest-environment node
import { expect, it, onTestFinished, vi } from 'vitest';
import { filter, firstValueFrom } from 'rxjs';
import { createRxDatabase } from 'rxdb';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import { createVendureRegisterTransport } from '@tallyui/connector-vendure';
import { createRegisterOutbox, type RegisterOutboxOptions } from '@tallyui/pos/outbox/register-outbox';
import { adoptRegisterResults, reapproveClosure } from '@tallyui/pos/register/register-adoption';
import { registerCommandCollection, type RegisterCommand, type RegisterCommandCollection } from '@tallyui/pos/register/register-commands';
import { advancePerpetual, ensureRegister, readRegister } from '@tallyui/pos/register/register-document';
import { registerSessionCreator } from '@tallyui/pos/register/schemas';
import type { RegisterSessionCollection } from '@tallyui/pos/register/session-store';
import { uuidv7 } from '@tallyui/pos/pos-order/uuidv7';

type Capabilities = Parameters<typeof createVendureRegisterTransport>[1]['capabilities'];
async function setup(currency: string | undefined, precision: number, capabilities: Capabilities = () => ({ register: 6, moneyUnits: 'store' })) {
  const db = await createRxDatabase<{ register_commands: RegisterCommandCollection; register_sessions: RegisterSessionCollection }>({
    name: `registerprecision${uuidv7().replaceAll('-', '')}`, multiInstance: false, storage: wrappedValidateAjvStorage({ storage: getRxStorageMemory() }) });
  onTestFinished(async () => { await db.remove(); });
  const { register_commands: collection, register_sessions: sessions } = await db.addCollections({
    register_commands: registerCommandCollection(), register_sessions: registerSessionCreator() });
  const sessionId = 'session', registerId = 'register', createdAt = '2026-12-15T12:00:00.000Z';
  const row = (seq: number, type: RegisterCommand['type'], payload: RegisterCommand['payload']): RegisterCommand => ({ key: `${type}:${seq}`, commandId: uuidv7(),
    registerId, seq, type, version: 1, payload: { sessionId, registerId, ...payload }, createdAt, updatedAt: createdAt, syncStatus: 'pending' });
  const closureAt = (seq: number) => row(seq, 'register.closure.submit', { counted: { cash: currency === 'EUR' ? 1001 : 1000 }, tillExpected: { cash: 0 }, periodSalesTotalMinor: 0,
    periodRefundsTotalMinor: 0, perpetualSalesTotalMinor: 0, perpetualRefundsTotalMinor: 0, unsyncedTotalMinor: 0 });
  const send = vi.fn<RegisterOutboxOptions['transport']['send']>();
  const transport = createVendureRegisterTransport({ send }, { precision, currency, capabilities });
  const outbox = createRegisterOutbox({ collection, sessions, transport, deviceId: 'device' });
  onTestFinished(() => outbox.stop());
  const stored = async (command: RegisterCommand) => (await collection.storageInstance.findDocumentsById([command.key], false))[0];
  return { collection, sessions, row, sessionId, closureAt, send, outbox, stored };
}
it.each([['KWD', 2], ['EUR', 3]] as const)('persists the %s refusal without crossing the register ledger', async (currency, precision) => {
  const { collection, row, sessionId, closureAt, send, outbox, stored } = await setup(currency, precision);
  const movement = row(1, 'register.movement.record', { amountMinor: 11 }), closure = closureAt(2);
  const approval = { code: 'register_approval_required', message: 'Approval required', data: { sessionId, thresholdMinor: 10005, variance: { cash: 10010 } } };
  send.mockResolvedValue({ kind: 'results', results: [{ id: closure.commandId, status: 'rejected', error: approval }] });
  if (currency === 'KWD') await collection.insert(movement);
  await collection.insert(closure);
  await outbox.flush();
  if (currency === 'KWD') {
    expect(await stored(movement)).toMatchObject({ syncStatus: 'rejected', error: { code: 'store_precision', data: { field: 'amountMinor' } } });
    expect((await stored(closure)).syncStatus).toBe('pending');
    await outbox.flush(); expect(send).not.toHaveBeenCalled();
  } else {
    expect(send.mock.calls[0][0]).toMatchObject([{ id: closure.commandId, version: 6, payload: { counted: { cash: 10010 } } }]);
    const answer = await stored(closure);
    expect(answer.syncStatus).toBe('rejected');
    expect(answer.error).toEqual({ ...approval, data: { sessionId, thresholdMinor: 1000, variance: { cash: 1001 } } });
  }
});

function expectPending(command: RegisterCommand) {
  expect(command.syncStatus).toBe('pending');
  expect(command.error).toBeUndefined();
  expect(command.result).toBeUndefined();
}
it('keeps all three rows pending when the store currency is unknown', async () => {
  const { collection, row, closureAt, send, outbox, stored } = await setup(undefined, 2);
  const rows = [row(1, 'register.session.open', { countedFloatMinor: 1000 }), row(2, 'register.movement.record', { amountMinor: 1000 }), closureAt(3)];
  await collection.bulkInsert(rows);
  await outbox.flush();
  for (const command of rows) expectPending(await stored(command));
  expect(send).not.toHaveBeenCalled();
  expect((await firstValueFrom(outbox.state$)).refused).toEqual({ status: 0, reason: 'vendure_currency_unknown' });
});

it('requeues the refused movement and sends the remaining ledger in sequence', async () => {
  let caps: ReturnType<Capabilities> = { register: 6, moneyUnits: 'store' };
  const { collection, row, closureAt, send, outbox, stored } = await setup('KWD', 2, () => caps);
  const open = row(1, 'register.session.open', { countedFloatMinor: 1000 }), inexact = row(2, 'register.movement.record', { amountMinor: 11 });
  const movement = row(3, 'register.movement.record', { amountMinor: 1000 }), closure = closureAt(4), rows = [open, inexact, movement, closure];
  send.mockImplementation(async batch => ({ kind: 'results', results: batch.map(({ id }) => ({ id, status: 'applied' as const })) }));
  await collection.bulkInsert(rows);
  const sentIds = () => send.mock.calls.map(([batch]) => batch.map(({ id }) => id));
  await outbox.flush();
  expect(sentIds()).toEqual([[open.commandId]]);
  expect((await stored(open)).syncStatus).toBe('applied');
  expect(await stored(inexact)).toMatchObject({ syncStatus: 'rejected', error: { code: 'store_precision' } });
  for (const command of [movement, closure]) expectPending(await stored(command));
  await outbox.flush();
  expect(send).toHaveBeenCalledTimes(1);
  caps = { register: 5 };
  await outbox.requeue();
  await firstValueFrom(outbox.state$.pipe(filter(state => !state.sending && state.pending === 0)));
  expect(sentIds()).toEqual([[open.commandId], [inexact.commandId, movement.commandId, closure.commandId]]);
  for (const command of rows) expect((await stored(command)).syncStatus).toBe('applied');
});

it.each([[99, 100], [100, 100], [101, 101]])('adopts rounded JPY open counters on a till at %i (bucket %i)', async (salesMinor, expected) => {
  const { collection, sessions, row, send, outbox, stored } = await setup('JPY', 2);
  await ensureRegister(sessions, 'web');
  await advancePerpetual(sessions, 'store', 'register', { salesMinor, refundsMinor: 0 });
  const open = row(1, 'register.session.open', { countedFloatMinor: 0 });
  const counters = { lastClosureNumber: 7, perpetualSalesTotalMinor: 10049, perpetualRefundsTotalMinor: 0 };
  send.mockResolvedValue({ kind: 'results', results: [{ id: open.commandId, status: 'applied', register: { counters } }] });
  await collection.insert(open);
  await outbox.flush();
  expect((await stored(open)).result?.counters).toEqual({ lastClosureNumber: 7, perpetualSalesTotalMinor: 100, perpetualRefundsTotalMinor: 0 });
  await adoptRegisterResults({ commands: collection, sessions, registerId: 'register', host: sessions, storeKey: 'store' });
  const bucket = (await readRegister(sessions))?.stores.store?.registers?.register;
  expect(bucket?.perpetual_sales_total_minor).toEqual(expected);
  expect(bucket?.last_closure_number).toEqual(7);
});

it('stores rounded JPY counters as the base for renumbering a refused closure', async () => {
  const { collection, closureAt, send, outbox, stored } = await setup('JPY', 2);
  const closure = closureAt(1);
  const counters = { lastClosureNumber: 41, perpetualSalesTotalMinor: 10049, perpetualRefundsTotalMinor: 0 };
  const error = { code: 'register_closure_number_invalid', message: 'Invalid closure number', data: { counters } };
  send.mockResolvedValue({ kind: 'results', results: [{ id: closure.commandId, status: 'rejected', error }] });
  await collection.insert(closure);
  await outbox.flush();
  const answer = await stored(closure);
  expect(answer.syncStatus).toBe('rejected');
  expect(answer.error).toEqual({ ...error, data: { counters: { lastClosureNumber: 41, perpetualSalesTotalMinor: 100, perpetualRefundsTotalMinor: 0 } } });
});

it('holds a refused EUR closure until reapproved and resends its count in store units', async () => {
  const { collection, sessionId, closureAt, send, outbox, stored } = await setup('EUR', 3);
  const base = closureAt(1), closure = { ...base, key: 'closure.submit:closure', payload: { ...base.payload, closureId: 'closure' } };
  const approval = { code: 'register_approval_required', message: 'Approval required', data: { sessionId, thresholdMinor: 10005, variance: { cash: 10010 } } };
  send.mockResolvedValueOnce({ kind: 'results', results: [{ id: closure.commandId, status: 'rejected', error: approval }] });
  await collection.insert(closure);
  await outbox.flush();
  expect((await stored(closure)).syncStatus).toBe('rejected');
  await outbox.flush();
  expect(send).toHaveBeenCalledTimes(1);
  await reapproveClosure({ commands: collection, closureId: 'closure', approval: 'proof', approvedBy: '9', registerContract: 6 });
  const pending = await stored(closure);
  expectPending(pending);
  expect([pending.key, pending.seq]).toEqual([closure.key, closure.seq]);
  expect(pending.commandId).not.toBe(closure.commandId);
  send.mockResolvedValueOnce({ kind: 'results', results: [{ id: pending.commandId, status: 'applied' }] });
  await outbox.flush();
  expect(send.mock.calls[1][0]).toMatchObject([{ id: pending.commandId, version: 6, payload: { approval: 'proof', approvedBy: '9' } }]);
  expect(send.mock.calls[1][0][0].payload.counted).toEqual({ cash: 10010 });
  expect((await stored(closure)).syncStatus).toBe('applied');
});

it('E5 the outbox sends v7 held amounts in store units and keeps the original row', async () => {
  const { collection, closureAt, send, outbox, stored } = await setup('EUR', 3, () => ({ register: 7, moneyUnits: 'store' }));
  const closure = closureAt(1);
  closure.version = 7;
  const payment = { clientPaymentId: 'p', method: 'cash', amountMinor: 600 };
  closure.payload.heldPayments = [payment];
  send.mockResolvedValue({ kind: 'retry', reason: 'offline' });
  await collection.insert(closure);
  await outbox.flush();
  expect(send.mock.calls[0][0]).toMatchObject([{ version: 7, payload: { heldPayments: [{ ...payment, amountMinor: 6000 }] } }]);
  expect((await stored(closure)).payload.heldPayments).toStrictEqual([payment]);
});

it('E5 resends the same v7 refund ids and converted money after reapproval', async () => {
  const { collection, closureAt, send, outbox, stored } = await setup('EUR', 3, () => ({ register: 7, moneyUnits: 'store' }));
  const base = closureAt(1), refundIds = ['own', 'late'];
  const closure = { ...base, key: 'closure.submit:closure', version: 7, payload: { ...base.payload, closureId: 'closure', refundIds } };
  send.mockResolvedValueOnce({ kind: 'results', results: [{ id: closure.commandId, status: 'rejected',
    error: { code: 'register_approval_required', message: 'Approval required' } }] });
  await collection.insert(closure);
  await outbox.flush();
  expect((await stored(closure)).syncStatus).toBe('rejected');
  await reapproveClosure({ commands: collection, closureId: 'closure', approval: 'proof', approvedBy: '9', registerContract: 7 });
  const pending = await stored(closure);
  send.mockResolvedValueOnce({ kind: 'results', results: [{ id: pending.commandId, status: 'applied' }] });
  await outbox.flush();
  expect(send.mock.calls[1][0]).toMatchObject([{ id: pending.commandId, version: 7, payload: { approval: 'proof', counted: { cash: 10010 }, refundIds } }]);
  expect((await stored(closure)).syncStatus).toBe('applied');
});
