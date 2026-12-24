import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import type { RegisterClosureSubmitPayload } from '@tallyui/core';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { createRxDatabase, type RxDatabase } from 'rxdb';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import { posOrderCollection } from '../pos-order/schema';
import type { PosOrder } from '../pos-order/types';
import { posRefundCreator, type PosRefund } from '../refund/pos-refund';
import { registerCommandCollection } from './register-commands';
import { ensureRegister, markCommandsSince } from './register-document';
import { cashMovementSchema, closureSchema, registerSessionCreator } from './schemas';
import { closeSession, openSession } from './session-store';
import { RegisterApprovalRequiredError, useRegisterSession, type UseRegisterSessionOptions } from './use-register-session';

const registerId = 'register', storeKey = 'store', now = '2026-12-24T10:00:00.000Z';
const counted = { cash: 10000 };
const approved = { counted, approvedBy: 'mgr' };
const capabilities = { orderCreate: 17, register: 7 };
let db: RxDatabase, sessionId: string;
async function open() {
  sessionId = (await openSession(db.sessions, { registerId, storeKey, expectedFloatMinor: 10000, countedFloatMinor: 10000,
    openedBy: '7', businessDay: { year: 2026, month: 12, day: 24 } })).id;
}
beforeEach(async () => {
  db = await createRxDatabase({ name: 'refundids' + Math.random().toString(36).slice(2),
    storage: wrappedValidateAjvStorage({ storage: getRxStorageMemory() }), multiInstance: false });
  await db.addCollections({ sessions: registerSessionCreator(), movements: { schema: cashMovementSchema },
    closures: { schema: closureSchema }, commands: registerCommandCollection(), pos_orders: posOrderCollection(), pos_refunds: posRefundCreator() });
  await ensureRegister(db.sessions, 'web');
  await open();
});
afterEach(async () => { cleanup(); await db.remove(); });

function refund(id: string, byMethod: Record<string, number> = { cash: 300 }, ownPaymentMinor = 0): PosRefund {
  const totalMinor = Object.values(byMethod).reduce((sum, amount) => sum + amount, ownPaymentMinor);
  const commandId = '019d0e2e-0000-7000-8000-000000000001', orderId = 'store-sale';
  return {
    id, commandId, orderId, sessionId, registerId, status: 'applied', createdAt: now, updatedAt: now,
    envelope: {
      id: commandId, type: 'order.refund', version: 1, createdAt: now, deviceId: 'till', attempt: 1,
      payload: { clientRefundId: id, orderId, sessionId, registerId, createdAt: now, lines: [],
        shippingMinor: totalMinor, adjustmentMinor: 0, totalMinor, destination: 'original_method', reason: 'Return' },
    },
    result: { byMethod, totalMinor, refunds: [], ...(ownPaymentMinor ? { ownPaymentMinor } : {}) },
  };
}
function late(row: PosRefund) {
  row.envelope.payload.sessionId = 'earlier';
  return { ...row, sessionId: 'earlier', appliedSessionId: sessionId };
}
async function live(rows: PosRefund[] = [], overrides: Partial<UseRegisterSessionOptions> = {}) {
  for (const row of rows) await db.pos_refunds.insert(row);
  const { result } = renderHook(() => useRegisterSession({
    sessions: db.sessions, movements: db.movements, closures: db.closures, orders: db.pos_orders, commands: db.commands,
    register: db.sessions, refunds: db.pos_refunds, drafts: null, liveSale: null, currency: 'EUR', capabilities,
    storeKey, registerId, enabled: true, actor: { id: '7', name: 'Pat' },
    timezone: 'UTC', softwareVersion: '1.0.0', tenderInProgress: false, ...overrides,
  }));
  await waitFor(() => expect(result.current.session?.id).toBe(sessionId));
  return result;
}
type Register = Awaited<ReturnType<typeof live>>;
type CloseInput = Parameters<Register['current']['actions']['closeSession']>[0];
const queued = () => db.commands.findOne(`closure.submit:${sessionId}`).exec();
async function close(result: Register, input: CloseInput = { counted }): Promise<RegisterClosureSubmitPayload> {
  await act(async () => { await result.current.actions.closeSession(input); });
  await waitFor(async () => expect((await queued())?.version).toBe(7));
  return (await queued()).toMutableJSON().payload;
}
async function refuses(result: Register, input: CloseInput) {
  const session = () => db.sessions.findOne(sessionId).exec();
  const before = (await session()).toJSON();
  expect(before.status).toBe('open');
  await act(async () => {
    await expect(result.current.actions.closeSession(input)).rejects.toBeInstanceOf(RegisterApprovalRequiredError);
  });
  expect((await session()).toJSON()).toStrictEqual(before);
  expect(await db.closures.count().exec()).toBe(0);
  expect(await queued()).toBeNull();
}

it('A1 A2 A3 two sessions count each refund only where it was paid out', async () => {
  const result = await live([refund('own-a'), { ...refund('late'), status: 'pending' }]);
  const a = await close(result);
  expect(a.refundIds).toStrictEqual(['own-a']);
  await act(async () => {
    await open();
    await (await db.pos_refunds.findOne('late').exec()).incrementalPatch({ status: 'applied', appliedSessionId: sessionId });
    await db.pos_refunds.insert(refund('own-b'));
  });
  await waitFor(() => expect(result.current.session?.id).toBe(sessionId));
  const b = await close(result);
  expect(b.refundIds).toStrictEqual(['own-b', 'late']);
  expect(a.refundIds!.filter(id => b.refundIds!.includes(id))).toEqual([]);
});
it('A2 counts a late refund without an own refund', async () => {
  expect((await close(await live([late(refund('late'))]))).refundIds).toStrictEqual(['late']);
});
it('A3 excludes own refunds already stamped for a later session', async () => {
  expect((await close(await live([{ ...refund('other'), appliedSessionId: 'later' }]))).refundIds).toStrictEqual([]);
});
it.each([['A4', 'pending'], ['A5', 'rejected'], ['A5', 'unsent']] as const)('%s omits a %s refund', async (_, status) => {
  expect((await close(await live([{ ...refund('r'), status }]))).refundIds).toStrictEqual([]);
});
it('A5 omits a refund stamped for this session that was not applied', async () => {
  expect((await close(await live([{ ...late(refund('late')), status: 'rejected' }]))).refundIds).toStrictEqual([]);
});
it('A6 omits own and late refunds of an admin-rejected sale', async () => {
  await db.pos_orders.insert({
    id: 'sale', saleId: 'sale', storeOrderId: 'store-sale', currency: 'EUR', createdAt: now, updatedAt: now, sessionId,
    lines: [], payments: [], customer: null, pricesIncludeTax: true, taxRounding: { granularity: 'woocommerce', roundAtSubtotal: false },
    subtotalMinor: 600, discountMinor: 0, taxMinor: 0, totalMinor: 600, commandId: 'sale', syncStatus: 'rejected',
    error: { code: 'platform_error', message: 'Rejected', data: { platformCode: 'TALLY_ADMIN_REJECTED' } },
  } satisfies PosOrder);
  const result = await live([refund('own'), late(refund('late'))]);
  expect((await result.current.actions.closureApprovalInput(counted)).refundIds).toStrictEqual([]);
  expect((await close(result)).refundIds).toStrictEqual([]);
});
it('A7 excludes money moved only on the store payment', async () => {
  expect((await close(await live([refund('own', {}, 300), late(refund('late', {}, 300))]))).refundIds).toStrictEqual([]);
});
it('A8 includes a refund split with a till method', async () => {
  expect((await close(await live([refund('split', { cash: 100 }, 200)]))).refundIds).toStrictEqual(['split']);
});
it('A9 counts nonzero page methods for own and late refunds', async () => {
  const page = (id: string) => {
    const row = refund(id, { stripe: 300 }, 100);
    row.result!.pageMethods = { stripe: { methodId: 'stripe', name: 'Card', cash: false } };
    return row;
  };
  const result = await live([late(page('late')), page('own')]);
  expect((await result.current.actions.closureApprovalInput(counted)).refundIds).toStrictEqual(['own', 'late']);
  expect((await close(result)).refundIds).toStrictEqual(['own', 'late']);
});
it('A10 sends an empty list with an empty collection', async () => {
  expect((await close(await live())).refundIds).toStrictEqual([]);
});
it('A11 omits the list without a collection', async () => {
  expect(await close(await live([], { refunds: undefined }))).not.toHaveProperty('refundIds');
});

it('D1 approval and queued command name the same own then late ids', async () => {
  const result = await live([late(refund('a')), refund('b'), refund('c'), late(refund('d'))]);
  const input = await result.current.actions.closureApprovalInput(counted);
  expect(input).toStrictEqual({ variance: { cash: 1200 }, refundIds: ['b', 'c', 'a', 'd'], heldPayments: [] });
  expect((await close(result, { ...approved, approvedVariance: input.variance, approvedRefundIds: input.refundIds })).refundIds)
    .toStrictEqual(input.refundIds);
});
it.each([undefined, 1, 2, 3, 4, 5, 6])('D2 approval at contract %s omits ids', async register => {
  const result = await live([refund('r')], { capabilities: { orderCreate: 17, register } });
  expect(await result.current.actions.closureApprovalInput(counted)).toStrictEqual({ variance: { cash: 300 } });
});
it('D3 approval omits ids without a collection', async () => {
  const result = await live([], { refunds: undefined });
  expect(await result.current.actions.closureApprovalInput(counted)).toStrictEqual({ variance: { cash: 0 }, heldPayments: [] });
});
it('D4 approval includes a known empty list', async () => {
  const result = await live();
  expect(await result.current.actions.closureApprovalInput(counted)).toStrictEqual({ variance: { cash: 0 }, refundIds: [], heldPayments: [] });
});
it('D5 approved ids match as a set in any order', async () => {
  const result = await live([refund('own'), late(refund('late'))]);
  expect((await close(result, { ...approved, approvedRefundIds: ['late', 'own'] })).refundIds).toStrictEqual(['own', 'late']);
});
it('D6 a paid-in offsets a new refund but the unchanged variance cannot authorise it', async () => {
  const result = await live([{ ...refund('r'), status: 'pending' }]);
  const input = await result.current.actions.closureApprovalInput(counted);
  expect(input.refundIds).toStrictEqual([]);
  expect(await result.current.actions.closureVariance(counted)).toStrictEqual(input.variance);
  await act(async () => {
    await (await db.pos_refunds.findOne('r').exec()).incrementalPatch({ status: 'applied' });
    await result.current.actions.recordMovement({ type: 'paid_in', amountMinor: 300, reason: 'Top up' });
  });
  expect(await result.current.actions.closureVariance(counted)).toStrictEqual(input.variance);
  await refuses(result, { ...approved, approvedRefundIds: input.refundIds, approvedVariance: input.variance });
});
it.each([6, 7])('D7 unknown fresh ids at contract %i cannot match an approved empty set', async register => {
  const result = await live([], { capabilities: { ...capabilities, register }, ...(register === 7 ? { refunds: undefined } : {}) });
  await refuses(result, { ...approved, approvedRefundIds: [] });
});
it('D8 checks ids without approvedVariance', async () => {
  await refuses(await live([refund('r')]), { ...approved, approvedRefundIds: ['other'] });
});
it('D16 refuses an approval that names a refund the closure no longer counts', async () => {
  await refuses(await live([refund('r')]), { ...approved, approvedRefundIds: ['r', 'other'] });
});
it('D9 absent approved ids still allow a matching variance', async () => {
  await close(await live([refund('r')]), { ...approved, approvedVariance: { cash: 300 } });
});
it('D10 a resumed close checks neither ids nor variance', async () => {
  await markCommandsSince(db.sessions, storeKey, registerId, now);
  await closeSession(db.sessions, sessionId, { counted });
  await close(await live(), { ...approved, approvedRefundIds: ['other'], approvedVariance: { cash: 1 } });
});
it('D13 closureVariance still returns the tender map', async () => {
  const result = await live([refund('r')]);
  expect(await result.current.actions.closureVariance(counted)).toStrictEqual({ cash: 300 });
});
it('G4 rejects a change to either approved list alone', async () => {
  const result = await live([refund('r')]);
  const input = await result.current.actions.closureApprovalInput(counted);
  expect(input.refundIds).toStrictEqual(['r']);
  expect(input.heldPayments).toStrictEqual([]);
  await refuses(result, { ...approved, approvedRefundIds: [], approvedHeldPayments: input.heldPayments });
  await refuses(result, { ...approved, approvedRefundIds: input.refundIds,
    approvedHeldPayments: [{ clientPaymentId: 'p', method: 'cash', amountMinor: 300 }] });
});
