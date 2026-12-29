// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRxDatabase, type RxCollection, type RxDatabase } from 'rxdb';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import { uuidv7 } from '../pos-order/uuidv7';
import { createOrderBuilder } from './order-builder';
import { firstValueFrom } from 'rxjs';
import { demoteLiveDraft, discardedRecord, draftKeeps, draftNeedsDiscardApproval, liveRecord, markDraftFinished, paidDraftMoved, orderDraftSchema, parkedCashRoundings, parkedOrderSummaries$, parkedTakenLegs, restoreOrderDraft, stampDiscarded, writeOrderDraft } from './order-drafts';
import type { TaxContext } from '../tax';
import { hasUnresolvedPartial, type Order } from './types';

// A parked sale keeps each leg's takenAt; a draft from before it restores without the key.
const taxContext: TaxContext = { pricesIncludeTax: false, getTaxRatePpm: () => 0 };
const cash = { id: 'leg', method: 'cash', amountMinor: 1000, status: 'captured', sessionId: 'session' } as const;
let db: RxDatabase<{ order_drafts: RxCollection }>;
beforeEach(async () => {
  db = await createRxDatabase({ name: `drafts${uuidv7().replaceAll('-', '')}`,
    storage: wrappedValidateAjvStorage({ storage: getRxStorageMemory() }), multiInstance: false });
  await db.addCollections({ order_drafts: { schema: orderDraftSchema } });
});
afterEach(async () => { await db.remove(); });

function sale(quantity = 1): Order {
  const builder = createOrderBuilder({ currency: 'EUR', taxContext });
  builder.addLine({ productId: 'p', name: 'Item', quantity, unitPrice: { amount: 1000, currency: 'EUR' } });
  builder.addPayment({ method: 'external', amountMinor: 400, status: 'pending', takenAt: '2026-11-21T10:15:00.000Z' });
  builder.addPayment({ method: 'cash', amountMinor: 600 });
  return builder.getSnapshot();
}

it('markDraftFinished leaves missing and unreadable drafts alone', async () => {
  const order = sale();
  await markDraftFinished(db.order_drafts, order.id);
  expect(await db.order_drafts.findOne(order.id).exec()).toBeNull();
  await writeOrderDraft(db.order_drafts, order);
  const doc = (await db.order_drafts.findOne(order.id).exec())!;
  await doc.incrementalPatch({ data: '{' });
  await markDraftFinished(db.order_drafts, order.id);
  expect((await db.order_drafts.findOne(order.id).exec())!.data).toBe('{');
});

async function parkAndResume(order: Order): Promise<Order> {
  const id = await writeOrderDraft(db.order_drafts, order);
  const saved = JSON.parse((await db.order_drafts.findOne(id).exec())!.data) as Order;
  return restoreOrderDraft(saved, { currency: 'EUR', taxContext }).getSnapshot();
}

it("a resumed draft keeps each line's stockPoolId", () => {
  const builder = createOrderBuilder({ currency: 'EUR', taxContext });
  const unitPrice = { amount: 1000, currency: 'EUR' };
  builder.addLine({ productId: 'shirt', variantId: 'blue', name: 'Blue', unitPrice, stockPoolId: 'shirt' });
  builder.addLine({ productId: 'shirt', variantId: 'red', name: 'Red', unitPrice });
  const { lineItems } = restoreOrderDraft(builder.getSnapshot(), { currency: 'EUR', taxContext }).getSnapshot();
  expect(lineItems[0].stockPoolId).toBe('shirt');
  expect(lineItems[1]).not.toHaveProperty('stockPoolId');
});

describe('restoreOrderDraft payment takenAt', () => {
  it('T-draft-bad-mode: 12', () => {
    const order = sale(), [leg] = order.payments;
    const saved = JSON.parse(JSON.stringify({ ...order, payments: [{ ...leg, captureMode: 12 }] }));
    const { payments } = restoreOrderDraft(saved, { currency: 'EUR', taxContext }).getSnapshot();
    expect(payments).toMatchObject([{ id: leg.id, captureMode: 'unknown' }]);
  });

  it.each(['', 'x'.repeat(33)])('T-draft-bad-mode: %s', captureMode => {
    const order = sale(), [leg] = order.payments;
    const saved = JSON.parse(JSON.stringify({ ...order, payments: [{ ...leg, captureMode }] }));
    const { payments } = restoreOrderDraft(saved, { currency: 'EUR', taxContext }).getSnapshot();
    expect(payments).toMatchObject([{ id: leg.id, captureMode: 'unknown' }]);
  });

  it('T-draft-mode', async () => {
    const order = sale();
    order.payments[0].captureMode = 'device';
    const restored = await parkAndResume(order);
    expect(restored.payments[0]).toMatchObject({ id: order.payments[0].id, captureMode: 'device' });
  });

  it('(a13) restores a valid partial from JSON and drops a malformed one', () => {
    const order = sale();
    const partial = { chargedMinor: 300, status: 'captured', providerRefs: { reference: 'reader-3' }, reference: 'reader-3' };
    const saved = { ...order, payments: order.payments.map((payment, index) => ({ ...payment, partial: index ? { ...partial, chargedMinor: 'x' } : partial })) };
    const { payments } = restoreOrderDraft(JSON.parse(JSON.stringify(saved)), { currency: 'EUR', taxContext }).getSnapshot();
    expect(payments[0].partial).toEqual(partial);
    expect(payments[1]).not.toHaveProperty('partial');
  });

  it('(r11) restores resolution only with a valid outcome and both audit fields', () => {
    const order = sale();
    const partial = { chargedMinor: 300, status: 'captured', providerRefs: 'x' };
    const valid = { resolution: 'refunded', resolvedBy: 'cashier', resolvedAt: '2026-12-02T10:00:00.000Z' };
    for (const fields of [{ ...valid, resolution: 'bogus' }, { resolution: 'refunded', resolvedAt: valid.resolvedAt }, valid]) {
      const saved = { ...order, payments: [{ ...order.payments[0], status: fields === valid ? 'failed' : 'pending', partial: { ...partial, ...fields } }] };
      const [leg] = restoreOrderDraft(JSON.parse(JSON.stringify(saved)), { currency: 'EUR', taxContext }).getSnapshot().payments;
      expect(leg.partial).toEqual({ ...partial, providerRefs: {}, ...(fields === valid ? valid : {}) });
      expect(hasUnresolvedPartial(leg)).toBe(fields !== valid);
    }
  });

  it.each([-5, 899.5])('(d1) drops a partial with invalid chargedMinor %s', chargedMinor => {
    const order = sale();
    order.payments[0].partial = { chargedMinor, status: 'captured', providerRefs: {} };
    const [leg] = restoreOrderDraft(order, { currency: 'EUR', taxContext }).getSnapshot().payments;
    expect(leg.partial).toBeUndefined();
  });

  it('(d2) keeps only a partial that agrees with its external leg', () => {
    const order = sale();
    const [external, cash] = order.payments;
    const partial = { chargedMinor: 300, status: 'captured', providerRefs: {} } as const;
    const resolved = { ...partial, resolution: 'voided', resolvedBy: 'cashier', resolvedAt: '2026-12-02T10:00:00.000Z' } as const;
    const saved: Order = { ...order, payments: [{ ...external, partial: resolved }, { ...external, id: 'failed', status: 'failed', partial },
      { ...external, id: 'voided', status: 'voided', partial: resolved }, { ...cash, status: 'pending', partial }] };
    const legs = restoreOrderDraft(saved, { currency: 'EUR', taxContext }).getSnapshot().payments;
    expect(legs.map(leg => leg.partial)).toEqual([partial, undefined, resolved, undefined]);
  });

  it('T5 keeps takenAt through a park and resume', async () => {
    const restored = await parkAndResume(sale());
    expect(restored.payments[0]).toMatchObject({ takenAt: '2026-11-21T10:15:00.000Z', status: 'pending' });
  });

  it('T6 restores a legacy leg with no takenAt key', async () => {
    const restored = await parkAndResume(sale());
    expect(restored.payments[1]).not.toHaveProperty('takenAt');
  });

  it('drops a takenAt that is not an ISO instant, keeping the leg', async () => {
    const order = sale();
    const restored = await parkAndResume({ ...order, payments: order.payments.map((p, i) => i ? { ...p, takenAt: 'yesterday' } : p) });
    expect(restored.payments[0]).toMatchObject({ takenAt: '2026-11-21T10:15:00.000Z' });
    expect(restored.payments[1]).toMatchObject({ method: 'cash', amountMinor: 600 });
    expect(restored.payments[1]).not.toHaveProperty('takenAt');
  });

  it('F5 S3: drops a restored sessionId that is not a string, keeping the leg', async () => {
    const order = sale();
    const restored = await parkAndResume({ ...order, payments: order.payments.map((p, i) => ({ ...p, sessionId: (i ? 42 : 'session-a') as unknown as string })) });
    expect(restored.payments[0]).toMatchObject({ sessionId: 'session-a' });
    expect(restored.payments[1]).toMatchObject({ method: 'cash', amountMinor: 600 });
    expect(restored.payments[1]).not.toHaveProperty('sessionId');
  });
});

describe('parked rounding parts (ADR-094 item 8)', () => {
  const options = { currency: 'EUR', taxContext };
  const rule = { incrementMinor: 5, mode: 'nearest' } as const;
  const pick = { paymentId: 'p', kind: 'pick' as const, minor: 2, dependsOn: [] };
  const settle = { paymentId: 'x', kind: 'settle' as const, minor: -2, dependsOn: ['p', 'c'], rule };

  function row16() {
    const builder = createOrderBuilder(options);
    builder.addLine({ productId: 'goods', name: 'Goods', unitPrice: { amount: 666, currency: 'EUR' } });
    builder.addPayment({ id: 'p', method: 'cash', amountMinor: 335 }, pick);
    builder.addPayment({ id: 'c', method: 'external', amountMinor: 1 });
    builder.addPayment({ id: 'x', method: 'cash', amountMinor: 330 }, settle);
    return builder;
  }

  it('keeps row 16’s parts through park and restore, so the void can re-run the settle', async () => {
    const builder = row16();
    const id = await writeOrderDraft(db.order_drafts, builder.getSnapshot(), builder.getCashRoundingParts());
    const restored = restoreOrderDraft(JSON.parse((await db.order_drafts.findOne(id).exec())!.data), options);
    expect(restored.getCashRoundingParts()).toEqual([pick, settle]);
    restored.setPaymentStatus('c', 'voided');
    expect(restored.getSnapshot().cashRoundings).toEqual([{ paymentId: 'p', minor: 2 }, { paymentId: 'x', minor: -3 }]);
  });
  it('compares only counting legs, in any order, but restores every part', () => {
    const builder = row16();
    builder.setPaymentStatus('x', 'voided');
    builder.addCashRounding({ paymentId: 'c', minor: -1 });
    const saved = builder.getSnapshot();
    const restored = restoreOrderDraft({ ...saved, cashRoundings: [...saved.cashRoundings!].reverse(), cashRoundingParts: builder.getCashRoundingParts() }, options);
    expect(restored.getCashRoundingParts()).toEqual([pick, settle, { paymentId: 'c', minor: -1, kind: 'unknown', dependsOn: [] }]);
  });
  it.each([
    ['no parts', undefined],
    ['a mismatched sum', [pick, { ...settle, minor: -3 }]],
    ['a malformed dependency list', [pick, { ...settle, dependsOn: 'c' }]],
    ['a malformed rule', [pick, { ...settle, rule: { incrementMinor: 5, mode: 'other' } }]],
    ['an unrestored leg', [pick, settle, { ...pick, paymentId: 'missing' }]],
  ])('restores the entries as unknown when the draft has %s', (_case, parts) => {
    const saved = row16().getSnapshot();
    const restored = restoreOrderDraft(parts === undefined ? saved : { ...saved, cashRoundingParts: parts }, options);
    expect(restored.getCashRoundingParts()).toEqual([
      { paymentId: 'p', minor: 2, kind: 'unknown', dependsOn: [] },
      { paymentId: 'x', minor: -2, kind: 'unknown', dependsOn: [] },
    ]);
  });
});

describe('what a parked payment holds (#3203)', () => {
  const sale = (totalMinor: number, taxMinor: number, coupons: Order['coupons'] = []): Order => {
    const builder = createOrderBuilder({ currency: 'EUR', taxContext: { pricesIncludeTax: true, getTaxRatePpm: () => 0 } });
    builder.addPayment({ method: 'cash', amountMinor: 1000 });
    const order = builder.getSnapshot();
    return { ...order, totalMinor, taxMinor, coupons, display: { ...order.display, coupons: coupons.map(({ code }) => ({ code, amountMinor: 0 })) } };
  };

  it.each([
    ['nothing', 1000, 160, false], ['the total alone', 1001, 160, true], ['the tax alone', 1000, 161, true], ['both', 1001, 161, true],
  ])('paidDraftMoved when %s moved', (_row, totalMinor, taxMinor, moved) => {
    expect(paidDraftMoved(sale(1000, 160), sale(totalMinor, taxMinor))).toBe(moved);
  });

  it('draftKeeps holds the coupons the store priced, not a sale whose coupons are all carried', () => {
    const coupon = { code: 'save', couponId: 'c1', discountMinor: 0, discountTaxMinor: 0 };
    expect(draftKeeps(sale(1000, 160, [coupon]))).toEqual({ keepTaxRates: true, keepCoupons: true });
    expect(draftKeeps(sale(1000, 160, [{ ...coupon, carried: true }]))).toEqual({ keepTaxRates: true, keepCoupons: false });
  });
});

describe('recorded parked discard', () => {
  const record = { at: '2026-12-16T12:00:00.000Z', sessionId: 'session', approvedBy: 'manager' };

  it('T1: recognizes only complete discard records', () => {
    expect(discardedRecord(JSON.stringify({ discarded: record }))).toEqual(record);
    for (const discarded of [undefined, null, {}, { ...record, approvedBy: '' }, { ...record, at: '' }, { ...record, sessionId: 7 }]) {
      expect(discardedRecord(JSON.stringify({ discarded }))).toBeUndefined();
    }
    expect(discardedRecord('not json')).toBeUndefined();
  });

  it('(G8) a readable entered payment alone needs discard approval', () => {
    const enteredPayment = { paymentId: 'entry', method: 'cash', amountMinor: 600, at: '2026-12-20T12:00:00.000Z' };
    expect(draftNeedsDiscardApproval(JSON.stringify({ enteredPayment }))).toBe(true);
    expect(draftNeedsDiscardApproval(JSON.stringify({ enteredPayment: { ...enteredPayment, amountMinor: 0 } }))).toBe(false);
  });

  it('T2: taken legs or unreadable data need approval', () => {
    expect(draftNeedsDiscardApproval(JSON.stringify({ payments: [cash] }))).toBe(true);
    expect(draftNeedsDiscardApproval(JSON.stringify({ payments: [null, cash] }))).toBe(true);
    expect(draftNeedsDiscardApproval(JSON.stringify({ payments: [{ ...cash, sessionId: undefined }] }))).toBe(true);
    expect(draftNeedsDiscardApproval('{"payments":"x"}')).toBe(true);
    expect(draftNeedsDiscardApproval('{}')).toBe(false);
    for (const payments of [[], [{ ...cash, status: 'pending' }], [{ ...cash, reopened: true }], [{ ...cash, sessionId: undefined, status: 'voided' }], [{ ...cash, sessionId: undefined, reopened: true }],
      [{ ...cash, sessionId: undefined, locked: true, storePaymentId: 'p1' }]]) {
      expect(draftNeedsDiscardApproval(JSON.stringify({ payments }))).toBe(false);
    }
    for (const data of ['not json', 'null', '42']) expect(draftNeedsDiscardApproval(data)).toBe(true);
  });

  it('T3: stamping preserves the saved order and its taken legs', () => {
    const data = JSON.stringify({ ...sale(), parkedBy: 'cashier', payments: [cash] });
    const stamped = stampDiscarded(data, record);
    const { discarded, ...saved } = JSON.parse(stamped);
    expect(discarded).toEqual(record);
    expect(saved).toEqual(JSON.parse(data));
    expect(parkedTakenLegs(stamped)).toEqual(parkedTakenLegs(data));
  });

  it('T4: preserves unreadable data without inventing legs', () => {
    const stamped = stampDiscarded('not json', record);
    expect(JSON.parse(stamped)).toEqual({ discarded: record, raw: 'not json' });
    expect(parkedTakenLegs(stamped)).toEqual([]);
  });

  it('T5: only the plain neighbors list', async () => {
    await db.order_drafts.bulkInsert(['a', 'b', 'c'].map(id => ({ id, data: id === 'b' ? stampDiscarded('{}', record) : '{}' })));
    const summaries = await firstValueFrom(parkedOrderSummaries$(db.order_drafts));
    expect(summaries.map(row => row.id).sort()).toEqual(['a', 'c']);
  });
});

describe('T10 parkedBy stamp in the draft data', () => {
  const stored = async (id: string) => (await db.order_drafts.findOne(id).exec())!.data;
  const summary = async (id: string) => (await firstValueFrom(parkedOrderSummaries$(db.order_drafts))).find((row) => row.id === id)!;

  it("lists the draft's openedAt and lines from its data", async () => {
    const order = sale(2);
    const id = await writeOrderDraft(db.order_drafts, {
      ...order, createdAt: '2026-11-21T09:00:00.000Z', updatedAt: '2026-11-21T11:30:00.000Z',
    });
    const row = await summary(id);
    expect(row.openedAt).toBe('2026-11-21T09:00:00.000Z');
    expect(row.lines).toEqual([{ name: 'Item', quantity: 2 }]);

    await writeOrderDraft(db.order_drafts, { ...order, lineItems: [] });
    expect((await summary(id)).lines).toEqual([]);

    await db.order_drafts.insert({ id: 'bad', data: 'not json' });
    const bad = await summary('bad');
    expect(bad).not.toHaveProperty('openedAt');
    expect(bad).not.toHaveProperty('lines');
  });

  it('a malformed line drops only itself, not the other extras', async () => {
    const order = sale();
    await db.order_drafts.insert({
      id: 'mixed',
      data: JSON.stringify({ ...order, lineItems: [order.lineItems[0], null, 7, { name: 'Ghost' }], parkedBy: 'alice' }),
    });
    const row = await summary('mixed');
    expect(row.parkedBy).toBe('alice');
    expect(row.paidMinor).toBe((await summary(await writeOrderDraft(db.order_drafts, order))).paidMinor);
    expect(row.paidMinor).toBeGreaterThan(0);
    expect(row.lines).toEqual([{ name: 'Item', quantity: 1 }]);
    expect(row.openedAt).toBe(order.createdAt);
  });

  it('lists the billing name only when the guest draft has one', async () => {
    const named = await writeOrderDraft(db.order_drafts, {
      ...sale(), addresses: { billing: { firstName: 'Jane', lastName: 'Doe' } }, addressSource: 'entered',
    });
    expect((await summary(named)).billingName).toBe('Jane Doe');
    const plain = await writeOrderDraft(db.order_drafts, sale());
    expect(await summary(plain)).not.toHaveProperty('billingName');
  });

  it('keeps the cashier and figures when a billing name part is not a string', async () => {
    const draft = { ...sale(), parkedBy: 'cashier-7', payments: [cash] };
    const named = JSON.stringify({ ...draft, addresses: { billing: { firstName: 123, lastName: 'Shah' } } });
    const plain = JSON.stringify({ ...draft, addresses: { billing: { firstName: 123 } } });
    await db.order_drafts.bulkInsert([{ id: 'named', data: named }, { id: 'plain', data: plain }]);
    expect(await summary('named')).toMatchObject({
      parkedBy: 'cashier-7', firstItem: 'Item', paidMinor: 1000, billingName: 'Shah',
    });
    const row = await summary('plain');
    expect(row.parkedBy).toBe('cashier-7');
    expect(row).not.toHaveProperty('billingName');
  });

  it('D1: writes parkedBy into the data JSON and lists it', async () => {
    const id = await writeOrderDraft(db.order_drafts, sale(), undefined, { parkedBy: 'cashier-7' });
    expect(JSON.parse(await stored(id)).parkedBy).toBe('cashier-7');
    expect((await summary(id)).parkedBy).toBe('cashier-7');
  });

  it.each([['no options', undefined], ['{}', {}], ["{ parkedBy: '' }", { parkedBy: '' }]])('D2: with %s the data is the order as before, unstamped', async (_case, options) => {
    const order = sale();
    const id = await writeOrderDraft(db.order_drafts, order, undefined, options);
    expect(await stored(id)).toBe(JSON.stringify(order));
    expect(await summary(id)).not.toHaveProperty('parkedBy');
  });

  it('D3: a non-string stamp lists unstamped; data that is not JSON still lists', async () => {
    const order = sale();
    await db.order_drafts.insert({ id: 'n', data: JSON.stringify({ ...order, parkedBy: 42 }) });
    await db.order_drafts.insert({ id: 'bad', data: 'not json' });
    expect(await summary('n')).not.toHaveProperty('parkedBy');
    expect(await summary('bad')).toMatchObject({ id: 'bad', source: 'local' });
    expect(await summary('bad')).not.toHaveProperty('parkedBy');
  });

  it('D4: a stamped draft restores as an unstamped one', async () => {
    const order = sale();
    const restore = async (options?: { parkedBy?: string }) => {
      const id = await writeOrderDraft(db.order_drafts, order, undefined, options);
      const { id: _, updatedAt: __, ...snapshot } = restoreOrderDraft(JSON.parse(await stored(id)), { currency: 'EUR', taxContext }).getSnapshot();
      await db.order_drafts.findOne(id).remove();
      return snapshot;
    };
    const stamped = await restore({ parkedBy: 'cashier-7' });
    expect(stamped).not.toHaveProperty('parkedBy');
    expect(stamped).toEqual(await restore());
  });
});

describe('U3 (b) live draft record', () => {
  const live = { sessionId: 's1', registerId: 'r1', at: '2026-12-17T10:00:00.000Z' };
  const unfinished = { sessionId: 's0', at: '2026-12-16T09:00:00.000Z' };
  const stored = async (id: string) => (await db.order_drafts.findOne(id).exec())!.data;
  const summaries = () => firstValueFrom(parkedOrderSummaries$(db.order_drafts));

  it('P1: emits changed parked rows but stays quiet when a live draft is written or rewritten', async () => {
    const first = await writeOrderDraft(db.order_drafts, sale());
    const emissions: string[][] = [];
    const subscription = parkedOrderSummaries$(db.order_drafts).subscribe(rows => emissions.push(rows.map(row => row.id)));
    try {
      await vi.waitFor(() => expect(emissions).toEqual([[first]]));
      const cart = sale();
      await writeOrderDraft(db.order_drafts, cart, undefined, { live });
      await db.order_drafts.find().exec();
      await writeOrderDraft(db.order_drafts, { ...cart, note: 'Changed' }, undefined, { live });
      await db.order_drafts.find().exec();
      expect(emissions).toEqual([[first]]);
      const second = await writeOrderDraft(db.order_drafts, sale());
      await vi.waitFor(() => expect(emissions).toEqual([[first], expect.arrayContaining([first, second])]));
    } finally { subscription.unsubscribe(); }
  });

  it('L1: writes and reads the live record without listing the sale as parked', async () => {
    const id = await writeOrderDraft(db.order_drafts, sale(), undefined, { live });
    const data = await stored(id);
    expect(JSON.parse(data).live).toEqual(live);
    expect(liveRecord(data)).toEqual(live);
    expect(await summaries()).toEqual([]);
  });

  it('demoteLiveDraft turns a live draft into a listed unfinished parked sale and leaves a parked one alone', async () => {
    const id = await writeOrderDraft(db.order_drafts, sale(), undefined, { live });
    const at = '2026-12-17T11:00:00.000Z';
    const { live: _, ...saved } = JSON.parse(await stored(id));
    await demoteLiveDraft(db.order_drafts, id, at);
    expect(JSON.parse(await stored(id))).toEqual({ ...saved, unfinished: { sessionId: live.sessionId, at } });
    expect(await summaries()).toMatchObject([{ id, unfinished: { sessionId: live.sessionId, at } }]);

    const parked = await writeOrderDraft(db.order_drafts, sale(), undefined, { parkedBy: 'cashier-7' });
    const before = await stored(parked);
    await demoteLiveDraft(db.order_drafts, parked, at);
    expect(await stored(parked)).toBe(before);
  });

  it('L2: preserves parkedBy alongside live and omits live when not supplied', async () => {
    const order = sale();
    const id = await writeOrderDraft(db.order_drafts, order, undefined, { parkedBy: 'cashier-7', live });
    expect(JSON.parse(await stored(id))).toMatchObject({ parkedBy: 'cashier-7', live });
    await writeOrderDraft(db.order_drafts, order, undefined, { parkedBy: 'cashier-7' });
    const data = await stored(id);
    expect(JSON.parse(data)).not.toHaveProperty('live');
    expect(liveRecord(data)).toBeUndefined();
  });

  it('L3: still counts the taken cash leg and its rounding', async () => {
    const order = { ...sale(), payments: [cash], cashRoundings: [{ paymentId: cash.id, minor: -2 }] };
    const plain = await stored(await writeOrderDraft(db.order_drafts, order));
    const stamped = await stored(await writeOrderDraft(db.order_drafts, order, undefined, { live }));
    expect(parkedTakenLegs(plain)).toEqual([cash]);
    expect(parkedTakenLegs(stamped)).toEqual(parkedTakenLegs(plain));
    expect(parkedCashRoundings(plain)).toEqual(order.cashRoundings);
    expect(parkedCashRoundings(stamped)).toEqual(parkedCashRoundings(plain));
  });

  it.each(['not json', 'null', '{}', '{"live":{"sessionId":"","at":"x"}}', '{"live":{"sessionId":"s","at":""}}',
    '{"live":{"sessionId":"s","at":"x","registerId":""}}', '{"live":"s"}'])('L4: rejects %s', data => {
    expect(liveRecord(data)).toBeUndefined();
  });

  it('L5: lists unfinished only for a valid record', async () => {
    await db.order_drafts.insert({ id: 'valid', data: JSON.stringify({ ...sale(), unfinished }) });
    await db.order_drafts.insert({ id: 'invalid', data: JSON.stringify({ ...sale(), unfinished: { sessionId: '', at: 'x' } }) });
    await db.order_drafts.insert({ id: 'plain', data: JSON.stringify(sale()) });
    const rows = await summaries();
    expect(rows.find(row => row.id === 'valid')?.unfinished).toEqual(unfinished);
    for (const id of ['invalid', 'plain']) {
      const row = rows.find(row => row.id === id);
      expect(row).toBeDefined();
      expect(row).not.toHaveProperty('unfinished');
    }
  });

  it('L6: lists the plain and unfinished drafts but not the live one', async () => {
    await writeOrderDraft(db.order_drafts, { ...sale(), id: 'a' });
    await writeOrderDraft(db.order_drafts, { ...sale(), id: 'b' }, undefined, { live });
    await db.order_drafts.insert({ id: 'c', data: JSON.stringify({ ...sale(), unfinished }) });
    expect((await summaries()).map(row => row.id).sort()).toEqual(['a', 'c']);
  });
});
