// @vitest-environment node
import { expect, it, vi } from 'vitest';
import { createRxDatabase } from 'rxdb';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import { createVendureRegisterTransport } from '@tallyui/connector-vendure';
import { createRegisterOutbox, type RegisterOutboxOptions } from '@tallyui/pos/outbox/register-outbox';
import { registerCommandCollection, type RegisterCommand, type RegisterCommandCollection } from '@tallyui/pos/register/register-commands';
import { registerSessionCreator } from '@tallyui/pos/register/schemas';
import type { RegisterSessionCollection } from '@tallyui/pos/register/session-store';
import { uuidv7 } from '@tallyui/pos/pos-order/uuidv7';

it.each([['KWD', 2], ['EUR', 3]] as const)('persists the %s refusal without crossing the register ledger', async (currency, precision) => {
  const db = await createRxDatabase<{ register_commands: RegisterCommandCollection; register_sessions: RegisterSessionCollection }>({
    name: `registerprecision${uuidv7().replaceAll('-', '')}`, multiInstance: false, storage: wrappedValidateAjvStorage({ storage: getRxStorageMemory() }) });
  try {
    const { register_commands: collection, register_sessions: sessions } = await db.addCollections({
      register_commands: registerCommandCollection(), register_sessions: registerSessionCreator() });
    const sessionId = 'session', registerId = 'register', createdAt = '2026-12-15T12:00:00.000Z';
    const row = (seq: number, type: RegisterCommand['type'], payload: RegisterCommand['payload']): RegisterCommand => ({ key: `${type}:${seq}`, commandId: uuidv7(),
      registerId, seq, type, version: 1, payload: { sessionId, registerId, ...payload }, createdAt, updatedAt: createdAt, syncStatus: 'pending' });
    const movement = row(1, 'register.movement.record', { amountMinor: 11 });
    const closure = row(2, 'register.closure.submit', { counted: { cash: currency === 'EUR' ? 1001 : 1000 }, tillExpected: { cash: 0 }, periodSalesTotalMinor: 0,
      periodRefundsTotalMinor: 0, perpetualSalesTotalMinor: 0, perpetualRefundsTotalMinor: 0, unsyncedTotalMinor: 0 });
    const approval = { code: 'register_approval_required', message: 'Approval required', data: { sessionId, thresholdMinor: 10005, variance: { cash: 10010 } } };
    const send = vi.fn<RegisterOutboxOptions['transport']['send']>().mockResolvedValue({ kind: 'results', results: [{ id: closure.commandId, status: 'rejected', error: approval }] });
    const transport = createVendureRegisterTransport({ send }, { precision, currency, capabilities: () => ({ register: 6, moneyUnits: 'store' }) });
    const outbox = createRegisterOutbox({ collection, sessions, transport, deviceId: 'device' });
    const stored = async (command: RegisterCommand) => (await collection.storageInstance.findDocumentsById([command.key], false))[0];
    try {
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
    } finally { outbox.stop(); }
  } finally { await db.remove(); }
});
