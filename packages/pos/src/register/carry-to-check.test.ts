// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createRxDatabase, type RxCollection, type RxDatabase } from 'rxdb';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import { addPosOrderCollection } from '../pos-order/open';
import type { PosOrder } from '../pos-order/types';
import closure from './__fixtures__/closure-local-row.json';
import { carryUncheckedCards } from './carry-to-check';
import { closureSchema } from './schemas';
import type { ClosureCollection } from './session-store';

let db: RxDatabase, orders: RxCollection<PosOrder>, closures: ClosureCollection;
beforeEach(async () => {
  db = await createRxDatabase({ name: `carry${Math.random().toString(36).slice(2)}`,
    storage: wrappedValidateAjvStorage({ storage: getRxStorageMemory() }), multiInstance: false });
  orders = await addPosOrderCollection(db);
  ({ closures } = await db.addCollections({ closures: { schema: closureSchema } }));
});
afterEach(async () => { vi.restoreAllMocks(); await db.remove(); });

const at = '2026-09-16T10:00:00.000Z';
const card = (extra: Partial<PosOrder> = {}) => orders.insert({
  id: 'order', commandId: 'command', createdAt: at, updatedAt: at, currency: 'EUR', pricesIncludeTax: false,
  lines: [], subtotalMinor: 600, discountMinor: 0, taxMinor: 0, totalMinor: 600, customer: null,
  taxRounding: { granularity: 'per_order', mode: 'half_away_from_zero' }, sessionId: 'O', syncStatus: 'applied',
  payments: [{ id: 'p', method: 'external', amountMinor: 600 }],
  warnings: [{ code: 'payment_capture_uncertain', clientPaymentId: 'p', paymentIntentId: 'pi_1' }], ...extra,
});
const omitted = { left_out: { order_ids: [], payment_ids: ['other'] } };
const close = (id = 'O', register_id = 'register', breakdowns: Record<string, unknown> = omitted) =>
  closures.insert({ ...closure, id, session_id: id, register_id, breakdowns, order_ids: ['order'] });
const carry = () => carryUncheckedCards({ orders, closures, registerId: 'register', sessionId: 'T' });
const stored = async (id = 'order') => (await orders.storageInstance.findDocumentsById([id], false))[0];

it('P1 the next opening takes a payment its own Z counted, without changing updatedAt', async () => {
  await close();
  await card({ sessionId: 'other', payments: [{ id: 'p', sessionId: 'O', method: 'external', amountMinor: 600 }] });
  await carry();
  expect(await stored()).toMatchObject({ toCheckSessionId: 'T', updatedAt: at });
});
it('PW45 takes a card without a session whose sale another report counted: no session is on the payment or the order', async () => {
  await close('O', 'register', { ...omitted, taken_outside_session: [
    { payment_id: 'p', sale_id: 'first', method: 'external', amount_minor: 600, taken_at: at, counted: false, in_sales: true }] });
  await card({ sessionId: undefined, countedInClosureOf: 'O', payments: [{ id: 'p', method: 'external', amountMinor: 600, sentWithoutSession: true }] });
  await carry();
  expect((await stored()).toCheckSessionId).toBe('T');
});
it.each([
  ['PW53 at the close of S3 takes over a card S2 sold, of an order whose own session is S3', 'register', 'other', 'S3'],
  ['PW53 the same when the report of S2 also names the card as left out', 'register', 'p', 'S3'],
  ['PW53 leaves it when S2 is on another register', 'elsewhere', 'other', undefined],
] as const)('%s', async (_, register, leftOut, stamp) => {
  await close('S2', register, { left_out: { order_ids: [], payment_ids: [leftOut] }, taken_outside_session: [
    { payment_id: 'p', sale_id: 'first', method: 'external', amount_minor: 600, taken_at: at, counted: false, in_sales: true }] });
  await card({ sessionId: 'S3', payments: [{ id: 'p', method: 'external', amountMinor: 600, sentWithoutSession: true }] });
  await carryUncheckedCards({ orders, closures, registerId: 'register', sessionId: 'S3' });
  expect((await stored()).toCheckSessionId).toBe(stamp);
});
it('P2 leaves a payment named by its own Z to that session', async () => {
  await close('O', 'register', { left_out: { order_ids: ['order'], payment_ids: ['p'] } });
  await card();
  await carry();
  expect((await stored()).toCheckSessionId).toBeUndefined();
});
it('P3 cannot carry from an older closure without left_out', async () => {
  await close('O', 'register', {});
  await card();
  await carry();
  expect((await stored()).toCheckSessionId).toBeUndefined();
});
it('P4 leaves a payment whose session has no closure', async () => {
  await card();
  await carry();
  expect((await stored()).toCheckSessionId).toBeUndefined();
});
it('P5 leaves another register’s card for its next opening', async () => {
  await close('O', 'other');
  await card();
  await carry();
  expect((await stored()).toCheckSessionId).toBeUndefined();
});
it('P6 keeps a previous stamp', async () => {
  await close();
  await card({ toCheckSessionId: 'earlier' });
  await carry();
  expect((await stored()).toCheckSessionId).toBe('earlier');
});
it('P7 ignores an uncertain warning resolved by a payment outcome', async () => {
  await close();
  await card({ paymentOutcomes: [{ paymentId: 'p', at, state: 'captured' }], captureChangedAt: at });
  await carry();
  expect((await stored()).toCheckSessionId).toBeUndefined();
});
it('P8 skips a receiving session with a written Z', async () => {
  await close();
  await close('T');
  await card();
  await carry();
  expect((await stored()).toCheckSessionId).toBeUndefined();
});
it('P1 a failed stamp does not prevent the next order being stamped', async () => {
  await close();
  await card();
  await card({ id: 'second', commandId: 'another' });
  vi.spyOn(await orders.findOne('order').exec(true), 'incrementalModify').mockRejectedValueOnce(new Error('stamp failed'));
  await carry();
  expect([(await stored()).toCheckSessionId, (await stored('second')).toCheckSessionId].filter(Boolean)).toEqual(['T']);
});
