// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createRxDatabase, type RxCollection, type RxDatabase } from 'rxdb';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import { uuidv7 } from '../pos-order/uuidv7';
import { createOrderBuilder } from './order-builder';
import { demoteLiveDraft, enteredPaymentOf, orderDraftSchema, restoreOrderDraft, writeOrderDraft, type EnteredPayment } from './order-drafts';

const options = { currency: 'EUR', taxContext: { pricesIncludeTax: false, getTaxRatePpm: () => 0 } };
const enteredPayment: EnteredPayment = {
  paymentId: 'entered', registerId: 'register-1', method: 'external', methodId: 'terminal', reference: 'ref',
  amountMinor: 600, at: '2026-12-20T12:00:00.000Z',
};

describe('entered payments on saved drafts', () => {
  let db: RxDatabase<{ order_drafts: RxCollection }>;
  beforeEach(async () => {
    db = await createRxDatabase({ name: `drafts${uuidv7().replaceAll('-', '')}`,
      storage: wrappedValidateAjvStorage({ storage: getRxStorageMemory() }), multiInstance: false });
    await db.addCollections({ order_drafts: { schema: orderDraftSchema } });
  });
  afterEach(async () => { await db.remove(); });

  it('(B1) writes and reads the complete entered payment beside the order', async () => {
    const order = createOrderBuilder(options).getSnapshot();
    const id = await writeOrderDraft(db.order_drafts, order, undefined, { enteredPayment });
    const data = (await db.order_drafts.findOne(id).exec())!.data;
    expect(JSON.parse(data).enteredPayment).toEqual(enteredPayment);
    expect(enteredPaymentOf(data)).toEqual(enteredPayment);
  });

  it('(B2) omits the key when no payment was entered', async () => {
    const id = await writeOrderDraft(db.order_drafts, createOrderBuilder(options).getSnapshot());
    const data = (await db.order_drafts.findOne(id).exec())!.data;
    expect(JSON.parse(data)).not.toHaveProperty('enteredPayment');
    expect(enteredPaymentOf(data)).toBeUndefined();
  });

  it('(B6) retains the entered payment when demoting a live draft', async () => {
    const live = { sessionId: 'session', at: enteredPayment.at };
    const id = await writeOrderDraft(db.order_drafts, createOrderBuilder(options).getSnapshot(), undefined, { live, enteredPayment });
    await demoteLiveDraft(db.order_drafts, id, live.at);
    const data = (await db.order_drafts.findOne(id).exec())!.data;
    expect(JSON.parse(data).unfinished).toEqual(live);
    expect(enteredPaymentOf(data)).toEqual(enteredPayment);
  });
});

it.each([
  null, 'cash', 42,
  { ...enteredPayment, paymentId: undefined },
  { ...enteredPayment, paymentId: '' },
  { ...enteredPayment, paymentId: 1 },
  { ...enteredPayment, method: 'other' },
  { ...enteredPayment, amountMinor: undefined },
  { ...enteredPayment, amountMinor: '600' },
  { ...enteredPayment, amountMinor: 1.5 },
  { ...enteredPayment, amountMinor: 0 },
  { ...enteredPayment, amountMinor: -1 },
  { ...enteredPayment, at: undefined },
  { ...enteredPayment, at: 1 },
  { ...enteredPayment, at: '' },
  { ...enteredPayment, methodId: 1 },
  { ...enteredPayment, reference: null },
])('(B3) rejects a malformed entered payment %j', invalid => {
  expect(enteredPaymentOf(JSON.stringify({ enteredPayment: invalid }))).toBeUndefined();
});

it('(J1) reads an entered payment with an empty register id', () => {
  const note = { ...enteredPayment, registerId: '' };
  expect(enteredPaymentOf(JSON.stringify({ enteredPayment: note }))).toEqual(note);
});

it.each([undefined, 'register-1'])('(J2) reads an entered payment with register id %j', registerId => {
  const note = { ...enteredPayment, registerId };
  expect(enteredPaymentOf(JSON.stringify({ enteredPayment: note }))).toEqual(note);
});

it.each([null, 1, {}])('(H10) (J3) rejects an invalid register id %j', registerId => {
  expect(enteredPaymentOf(JSON.stringify({ enteredPayment: { ...enteredPayment, registerId } }))).toBeUndefined();
});

it('(B4) ignores data that is not JSON', () => {
  expect(enteredPaymentOf('not JSON')).toBeUndefined();
});

it('(B5) restores the same sale with or without the entered payment', () => {
  const builder = createOrderBuilder(options);
  builder.addLine({ productId: 'p', name: 'Item', unitPrice: { amount: 1000, currency: 'EUR' } });
  builder.addPayment({ method: 'cash', amountMinor: 400 });
  const saved = builder.getSnapshot();
  const withRecord = { ...saved, enteredPayment };
  const expected = restoreOrderDraft(saved, options).getSnapshot();
  expect(restoreOrderDraft(withRecord, options).getSnapshot()).toEqual({ ...expected, updatedAt: expect.any(String) });
});
