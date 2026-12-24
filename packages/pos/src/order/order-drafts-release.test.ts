import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createRxDatabase, type RxDatabase } from 'rxdb';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import { uuidv7 } from '../pos-order/uuidv7';
import { lateTaken, lateTakenKey } from '../sale/mounted-sales';
import { createOrderBuilder } from './order-builder';
import { orderDraftSchema, restoreOrderDraft, restoreSettleOnly, writeOrderDraft } from './order-drafts';
import type { Payment } from './types';

const options = { currency: 'EUR', taxContext: { pricesIncludeTax: false, getTaxRatePpm: () => 0 } };
const release = { status: 'pending', reason: 'No charge', approvedBy: '7', approvedByName: 'Manager', at: '2026-12-24T10:00:00.000Z' } as const;
const card: Payment = { id: 'a', method: 'external', captureMode: 'server', amountMinor: 500, status: 'pending', paymentIntentId: 'pi_test' };
function draft(payment: Payment) {
  const builder = createOrderBuilder(options);
  builder.addLine({ productId: 'shirt', name: 'Shirt', unitPrice: { amount: 500, currency: 'EUR' } });
  builder.addPayment(payment);
  return builder;
}

it('B8: one emission voids and records the payment, which cannot settle later', () => {
  const builder = draft(card), seen: Payment[] = [];
  const sub = builder.order$.subscribe(order => seen.push(order.payments[0]));
  expect(builder.releasePayment(card.id, release)).toBe(true);
  expect(builder.setPaymentStatus(card.id, 'captured')).toBe(false);
  expect(builder.releasePayment(card.id, release)).toBe(false);
  expect(seen).toStrictEqual([card, { ...card, status: 'voided', release }]);
  sub.unsubscribe();
});

it.each<Partial<Payment>>([{ locked: true }, { status: 'failed' }, { status: 'captured' }, { status: undefined },
  { partial: { status: 'captured', chargedMinor: 300, providerRefs: {} } }])('B3: builder refuses %j', patch => {
  const builder = draft({ ...card, ...patch }), before = builder.getSnapshot();
  expect(builder.releasePayment('missing', release)).toBe(false);
  expect(builder.releasePayment(card.id, release)).toBe(false);
  expect(builder.getSnapshot()).toBe(before);
});

const voided = { ...card, status: 'voided' as const };
it.each(['pending', 'authorized', 'captured', 'failed', undefined] as const)('G2: drops a release on status %s', status => {
  const saved = draft({ ...card, status, release }).getSnapshot();
  const restored = restoreOrderDraft(JSON.parse(JSON.stringify(saved)), options).getSnapshot().payments[0];
  expect(restored.id).toBe(card.id);
  expect(restored).not.toHaveProperty('release');
});

it.each([{ status: 'authorized' }, { status: 'captured' }, { status: 'failed' }, { status: 'voided' }, { status: undefined },
  { captureMode: 'device' }, { providerTaken: 'true' }, { providerTaken: 1 }, { providerTaken: false }])('K2: drops an invalid mark %j', patch => {
  const builder = draft(card);
  expect(builder.noteProviderTaken(card.id)).toBe(true);
  const saved = builder.getSnapshot();
  expect(saved.payments[0].providerTaken).toBe(true);
  const restored = restoreOrderDraft(JSON.parse(JSON.stringify({ ...saved, payments: [{ ...saved.payments[0], ...patch }] })), options);
  expect(restored.getSnapshot().payments[0]).not.toHaveProperty('providerTaken');
});

it.each(['captured', 'authorized', 'failed', 'voided', 'release', 'refunded', 'partial void'] as const)('T16: %s drops the mark', change => {
  const builder = draft(card);
  expect(builder.noteProviderTaken(card.id)).toBe(true);
  const marked = builder.getSnapshot();
  expect(marked.payments[0].providerTaken).toBe(true);
  expect(builder.noteProviderTaken(card.id)).toBe(true);
  expect(builder.getSnapshot()).toBe(marked);
  if (change === 'release') expect(builder.releasePayment(card.id, release)).toBe(true);
  else if (change === 'refunded' || change === 'partial void') {
    expect(builder.setPaymentPartial(card.id, { chargedMinor: 300, status: 'captured', providerRefs: {} })).toBe(true);
    expect(builder.resolvePaymentPartial(card.id, change === 'refunded' ? change : 'voided', '7', release.at)).toBe(true);
  } else expect(builder.setPaymentStatus(card.id, change)).toBe(true);
  expect(builder.noteProviderTaken(card.id)).toBe(false);
  expect(builder.getSnapshot().payments[0]).not.toHaveProperty('providerTaken');
});

it.each([{ locked: true }, { captureMode: 'device' }] as const)('T14 T15: refuses %j without changing the order', patch => {
  const builder = draft({ ...card, ...patch }), before = builder.getSnapshot();
  expect(builder.noteProviderTaken(card.id)).toBe(false);
  expect(builder.getSnapshot()).toBe(before);
});

it('C4: settle-only restore keeps the release in full', () => {
  const saved = draft({ ...voided, release }).getSnapshot();
  expect(restoreSettleOnly(saved, 'EUR', options.taxContext)?.getSnapshot().payments).toEqual(saved.payments);
});

it.each([null, 'bad', { ...release, status: 'captured' }, { ...release, approvedBy: 1 }, { ...release, approvedBy: '' },
  { ...release, approvedByName: false }, { ...release, reason: 7 }, { ...release, reason: '  ' }, { ...release, at: 'yesterday' },
  { ...release, at: '2026-02-31T10:00:00.000Z' }])('C5: drops a damaged release %j but keeps the void', bad => {
  const saved = draft(voided).getSnapshot();
  expect(restoreOrderDraft(JSON.parse(JSON.stringify({ ...saved, payments: [{ ...voided, release: bad }] })), options)
    .getSnapshot().payments).toEqual([voided]);
});

it.each([card, voided])('X5: older $status draft still has no release', payment => {
  const restored = restoreOrderDraft(draft(payment).getSnapshot(), options).getSnapshot();
  expect(restored.payments).toEqual([payment]);
  expect(restored.payments[0]).not.toHaveProperty('release');
});

describe('late answers when writing drafts', () => {
  let db: RxDatabase;
  beforeEach(async () => {
    db = await createRxDatabase({ name: 'drafts' + uuidv7().replaceAll('-', ''),
      storage: wrappedValidateAjvStorage({ storage: getRxStorageMemory() }), multiInstance: false });
    await db.addCollections({ drafts: { schema: orderDraftSchema } });
  });
  afterEach(async () => { lateTaken.clear(); await db.remove(); });

  it.each<Partial<Payment>>([{ status: 'authorized' }, { status: 'captured' }, { status: 'voided' },
    { locked: true }, { captureMode: 'device' }])('X3: a kept answer leaves %j unchanged', async patch => {
    const order = draft({ ...card, ...patch }).getSnapshot(), before = JSON.stringify(order);
    lateTaken.add(lateTakenKey(order.id, card.id));
    await writeOrderDraft(db.drafts, order);
    expect((await db.drafts.findOne(order.id).exec()).toJSON().data).toBe(before);
  });

  it('X4: a kept answer for another sale with the same leg id does not mark the draft', async () => {
    const order = draft(card).getSnapshot();
    lateTaken.add(lateTakenKey(uuidv7(), card.id));
    await writeOrderDraft(db.drafts, order);
    expect(JSON.parse((await db.drafts.findOne(order.id).exec()).toJSON().data).payments).toEqual([card]);
  });

  it('X5: writes only the matching marks without changing the order', async () => {
    const builder = draft(card);
    builder.addPayment({ ...card, id: 'b' });
    builder.addPayment({ ...card, id: 'c' });
    const order = builder.getSnapshot(), before = structuredClone(order);
    lateTaken.add(lateTakenKey(order.id, card.id));
    lateTaken.add(lateTakenKey(order.id, 'c'));
    await writeOrderDraft(db.drafts, order);
    expect(order).toStrictEqual(before);
    const [a, b, c] = before.payments;
    expect(JSON.parse((await db.drafts.findOne(order.id).exec()).toJSON().data)).toEqual({
      ...before, payments: [{ ...a, providerTaken: true }, b, { ...c, providerTaken: true }],
    });
  });
});
