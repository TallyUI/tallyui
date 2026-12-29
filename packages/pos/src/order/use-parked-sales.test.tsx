import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRxDatabase, type RxDatabase } from 'rxdb';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import { addPosOrderCollection, uuidv7 } from '../pos-order';
import { ensureRegister } from '../register/register-document';
import { cashMovementSchema, closureSchema, registerSessionCreator } from '../register/schemas';
import { openSession } from '../register/session-store';
import { useRegisterSession } from '../register/use-register-session';
import { markLeft, mountedSales, registerCompletion, unmarkLeft } from '../sale/mounted-sales';
import { createOrderBuilder } from './order-builder';
import { discardedRecord, orderDraftSchema, PARKED_DISCARD_NEEDS_APPROVAL, PARKED_PAYMENT_ENTERED, PARKED_PAYMENT_IN_MOTION, PARKED_SALE_SAVING, PARKED_SALE_SAVING_CASH, writeOrderDraft } from './order-drafts';
import { PARKED_SALE_GONE, type ParkedCashOptions } from './parked-cash';
import { useParkedSales } from './use-parked-sales';

let db: RxDatabase;

beforeEach(async () => {
  db = await createRxDatabase({
    name: `useparkedsales${Math.random().toString(36).slice(2)}`,
    storage: wrappedValidateAjvStorage({ storage: getRxStorageMemory() }),
    multiInstance: false,
  });
  await db.addCollections({ pos_drafts: { schema: orderDraftSchema } });
});

afterEach(async () => {
  cleanup();
  await db.remove();
});

it('lists drafts newest first, updates live, and discards from the collection and list', async () => {
  const orders = ['first', 'second', 'third'].map((id) => createOrderBuilder({
    id, currency: 'EUR', taxContext: { pricesIncludeTax: false, getTaxRatePpm: () => 0 },
  }).getSnapshot());
  await writeOrderDraft(db.pos_drafts, orders[0]);
  await writeOrderDraft(db.pos_drafts, orders[1]);
  await (await db.pos_drafts.findOne('first').exec())!.incrementalPatch({ parkedAt: '2026-09-20T10:00:00.000Z' });
  await (await db.pos_drafts.findOne('second').exec())!.incrementalPatch({ parkedAt: '2026-09-20T12:00:00.000Z' });

  const { result } = renderHook(() => useParkedSales(db.pos_drafts));
  await waitFor(() => expect(result.current.parked.map(({ id }) => id)).toEqual(['second', 'first']));

  await act(async () => {
    await writeOrderDraft(db.pos_drafts, orders[2]);
    await (await db.pos_drafts.findOne('third').exec())!.incrementalPatch({ parkedAt: '2026-09-20T11:00:00.000Z' });
  });
  await waitFor(() => expect(result.current.parked.map(({ id }) => id)).toEqual(['second', 'third', 'first']));

  await act(async () => { await result.current.discard('third'); });
  expect(await db.pos_drafts.findOne('third').exec()).toBeNull();
  await waitFor(() => expect(result.current.parked.map(({ id }) => id)).toEqual(['second', 'first']));
});

it('returns an empty list without drafts and rejects discard', async () => {
  const { result } = renderHook(() => useParkedSales(undefined));
  expect(result.current.parked).toEqual([]);
  await expect(result.current.discard('missing')).rejects.toThrow('useParkedSales: discard() needs the drafts collection');
  await expect(result.current.discardWithApproval('missing', approval)).rejects.toThrow('useParkedSales: discardWithApproval() needs the drafts collection');
});

const options = { currency: 'EUR', taxContext: { pricesIncludeTax: false, getTaxRatePpm: () => 0 } };

it.each([
  ['P1: pending server leg', ['pending']],
  ['P2: authorized leg', ['authorized']],
  ['P3: split with a pending second leg', ['captured', 'pending']],
] as const)('%s prevents discard and keeps the parked sale', async (_name, statuses) => {
  const builder = createOrderBuilder(options);
  for (const status of statuses) builder.addPayment({ method: 'external', captureMode: 'server', amountMinor: 500, status });
  const id = await writeOrderDraft(db.pos_drafts, builder.getSnapshot());
  const { result } = renderHook(() => useParkedSales(db.pos_drafts));
  await waitFor(() => expect(result.current.parked).toContainEqual(expect.objectContaining({ id })));

  await expect(result.current.discard(id)).rejects.toThrow(PARKED_PAYMENT_IN_MOTION);
  expect(await db.pos_drafts.findOne(id).exec()).not.toBeNull();
  expect(result.current.parked).toContainEqual(expect.objectContaining({ id }));
});

it('P4: discards a draft with only voided and failed legs', async () => {
  const builder = createOrderBuilder(options);
  for (const status of ['voided', 'failed'] as const) builder.addPayment({ method: 'external', captureMode: 'server', amountMinor: 500, status });
  const id = await writeOrderDraft(db.pos_drafts, builder.getSnapshot());
  const { result } = renderHook(() => useParkedSales(db.pos_drafts));
  await act(async () => { await result.current.discard(id); });
  expect(await db.pos_drafts.findOne(id).exec()).toBeNull();
});

const approval = { sessionId: 'session', approvedBy: 'manager', approvedByName: 'Alex', reason: 'Abandoned sale' };
const paidData = JSON.stringify({ payments: [{ id: 'leg', amountMinor: 1000, method: 'cash', sessionId: 'session', status: 'captured' }] });

it.each([
  ['(C2) (G1) (G4) (G6) (G7) only approval discards and preserves an entered payment', undefined, PARKED_PAYMENT_ENTERED],
  ['(C3) (G3) a payment in motion takes precedence over an entered payment', 'pending', PARKED_PAYMENT_IN_MOTION],
  ['(C4) (G2) (G4) only approval discards and preserves a paid draft with an entered payment', 'captured', PARKED_PAYMENT_ENTERED],
] as const)('%s', async (_name, status, message) => {
  const builder = createOrderBuilder(options);
  if (status) builder.addPayment({ method: 'external', amountMinor: 400, status, sessionId: 'session' });
  const id = await writeOrderDraft(db.pos_drafts, builder.getSnapshot(), undefined, {
    enteredPayment: { paymentId: 'entered', method: 'external', amountMinor: 600, at: '2026-12-20T12:00:00.000Z' },
  });
  const before = (await db.pos_drafts.findOne(id).exec())!;
  const { result } = renderHook(() => useParkedSales(db.pos_drafts));
  await waitFor(() => expect(result.current.parked).toContainEqual(expect.objectContaining({ id })));
  await expect(result.current.discard(id)).rejects.toThrow(message);
  expect((await db.pos_drafts.findOne(id).exec())!.revision).toBe(before.revision);
  if (status === 'pending') {
    await expect(result.current.discardWithApproval(id, approval)).rejects.toThrow(message);
    expect((await db.pos_drafts.findOne(id).exec())!.revision).toBe(before.revision);
    return;
  }
  expect(message).toBe('This parked sale has a payment that was entered but never completed. Resume it and say whether the payment was taken, or ask a manager to discard it.');
  await act(async () => { await result.current.discardWithApproval(id, approval); });
  const first = (await db.pos_drafts.findOne(id).exec())!;
  expect(JSON.parse(first.data)).toEqual({ ...JSON.parse(before.data), discarded: { ...approval, at: expect.any(String) } });
  await waitFor(() => expect(result.current.parked).toEqual([]));
  await result.current.discardWithApproval(id, { ...approval, approvedBy: 'second' });
  expect((await db.pos_drafts.findOne(id).exec())!.data).toBe(first.data);
});

it.each([false, true])('(C5) (G5) removes a draft without an entered payment or other holds (approval: %s)', async approved => {
  const id = await writeOrderDraft(db.pos_drafts, createOrderBuilder(options).getSnapshot());
  const { result } = renderHook(() => useParkedSales(db.pos_drafts));
  await act(async () => {
    if (approved) await result.current.discardWithApproval(id, approval);
    else await result.current.discard(id);
  });
  expect(await db.pos_drafts.findOne(id).exec()).toBeNull();
});

it('P3/P7: unreadable data needs approval and is preserved on discard', async () => {
  const id = await writeOrderDraft(db.pos_drafts, createOrderBuilder(options).getSnapshot());
  await (await db.pos_drafts.findOne(id).exec())!.incrementalPatch({ data: 'not json' });
  const { result } = renderHook(() => useParkedSales(db.pos_drafts));
  await expect(result.current.discard(id)).rejects.toThrow(PARKED_DISCARD_NEEDS_APPROVAL);
  expect((await db.pos_drafts.findOne(id).exec())!.data).toBe('not json');
  await act(async () => { await result.current.discardWithApproval(id, { ...approval, approvedByName: '', reason: '' }); });
  const stored = JSON.parse((await db.pos_drafts.findOne(id).exec())!.data);
  expect(stored).toEqual({ raw: 'not json', discarded: { at: expect.any(String), sessionId: approval.sessionId, approvedBy: approval.approvedBy } });
});

it('P2/P6: only an approved discard hides a taken payment and it preserves the draft', async () => {
  const fields = { id: 'paid', customerName: 'Customer', itemCount: 1, total: 2500, parkedAt: '2026-12-16T12:00:00.000Z' };
  const doc = await db.pos_drafts.insert({ ...fields, data: paidData });
  const { result } = renderHook(() => useParkedSales(db.pos_drafts));
  await waitFor(() => expect(result.current.parked.map(row => row.id)).toEqual(['paid']));
  await expect(result.current.discard('paid')).rejects.toThrow(PARKED_DISCARD_NEEDS_APPROVAL);
  expect((await db.pos_drafts.findOne('paid').exec())!.revision).toBe(doc.revision);
  await act(async () => { await result.current.discardWithApproval('paid', approval); });
  const saved = (await db.pos_drafts.findOne('paid').exec())!.toJSON();
  expect(saved).toMatchObject(fields);
  const record = discardedRecord(saved.data)!;
  expect(record).toEqual({ ...approval, at: new Date(record.at).toISOString() });
  expect(JSON.parse(saved.data).payments).toEqual(JSON.parse(paidData).payments);
  await waitFor(() => expect(result.current.parked).toEqual([]));
});

it('P5/P10: neither discard writes over or removes the first record', async () => {
  await db.pos_drafts.insert({ id: 'paid', data: paidData });
  const { result } = renderHook(() => useParkedSales(db.pos_drafts));
  await act(async () => { await result.current.discardWithApproval('paid', approval); });
  const first = (await db.pos_drafts.findOne('paid').exec())!;
  await result.current.discard('paid');
  await result.current.discardWithApproval('paid', { ...approval, approvedBy: 'second' });
  const kept = (await db.pos_drafts.findOne('paid').exec())!;
  expect(kept.revision).toBe(first.revision);
  expect(kept.data).toBe(first.data);
});

it('P12: concurrent discard approvals preserve the first approver', async () => {
  const doc = await db.pos_drafts.insert({ id: 'paid', data: paidData });
  const { result } = renderHook(() => useParkedSales(db.pos_drafts));
  await act(async () => {
    await Promise.all([
      result.current.discardWithApproval(doc.id, approval),
      result.current.discardWithApproval(doc.id, { ...approval, approvedBy: 'second' }),
    ]);
  });
  const stored = (await db.pos_drafts.findOne(doc.id).exec())!;
  expect(discardedRecord(stored.data)!.approvedBy).toBe('manager');
});

it('P8: approval still removes an empty draft', async () => {
  await db.pos_drafts.insert({ id: 'empty', data: '{}' });
  const { result } = renderHook(() => useParkedSales(db.pos_drafts));
  await act(async () => { await result.current.discardWithApproval('empty', approval); });
  expect(await db.pos_drafts.findOne('empty').exec()).toBeNull();
});

it('P9: approval cannot discard a payment in motion', async () => {
  const data = JSON.stringify({ payments: [...JSON.parse(paidData).payments, { method: 'external', status: 'pending' }] });
  const doc = await db.pos_drafts.insert({ id: 'mixed', data });
  const { result } = renderHook(() => useParkedSales(db.pos_drafts));
  await expect(result.current.discardWithApproval(doc.id, approval)).rejects.toThrow(PARKED_PAYMENT_IN_MOTION);
  expect((await db.pos_drafts.findOne(doc.id).exec())!.revision).toBe(doc.revision);
});

it.each(['approvedBy', 'sessionId'])('P11: rejects an empty %s before writing', async key => {
  const doc = await db.pos_drafts.insert({ id: 'paid', data: paidData });
  const { result } = renderHook(() => useParkedSales(db.pos_drafts));
  await expect(result.current.discardWithApproval(doc.id, { ...approval, [key]: '' })).rejects.toThrow(TypeError);
  expect((await db.pos_drafts.findOne(doc.id).exec())!.revision).toBe(doc.revision);
});

it('P6: discarding an unknown id resolves without removing another draft', async () => {
  const id = await writeOrderDraft(db.pos_drafts, createOrderBuilder(options).getSnapshot());
  const { result } = renderHook(() => useParkedSales(db.pos_drafts));
  await act(async () => { await expect(result.current.discard('missing')).resolves.toBeUndefined(); });
  expect(await db.pos_drafts.findOne(id).exec()).not.toBeNull();
});

it('T11: discard removes a live draft left by a crash', async () => {
  const live = { sessionId: 'earlier', at: '2026-12-17T10:00:00.000Z' };
  const id = await writeOrderDraft(db.pos_drafts, createOrderBuilder(options).getSnapshot(), undefined, { live });
  const { result } = renderHook(() => useParkedSales(db.pos_drafts));
  await act(async () => { await result.current.discard(id); });
  expect(await db.pos_drafts.findOne(id).exec()).toBeNull();
});

it.each([
  ['holds a payment', paidData],
  ['holds nothing', '{}'],
])('D12: approval cannot discard a sale that is open in a till and %s, without a cash question', async (_, saved) => {
  const live = { sessionId: 'session', at: '2026-12-17T10:00:00.000Z' };
  const doc = await db.pos_drafts.insert({ id: 'open', data: JSON.stringify({ ...JSON.parse(saved), live }) });
  const { result } = renderHook(() => useParkedSales(db.pos_drafts));
  mountedSales.set(doc.id, 1);
  try {
    await expect(result.current.discardWithApproval(doc.id, approval)).rejects.toThrow(PARKED_SALE_GONE);
    const kept = await db.pos_drafts.findOne(doc.id).exec();
    expect(kept?.toJSON()).toEqual(doc.toJSON());
    expect(kept?.revision).toBe(doc.revision);
  } finally { mountedSales.delete(doc.id); }
});

it('D1: discard leaves a saving draft at the same revision', async () => {
  const doc = await db.pos_drafts.insert({ id: 'empty', data: '{}' });
  const { result } = renderHook(() => useParkedSales(db.pos_drafts));
  let finish!: () => void;
  const saving = new Promise<void>(resolve => { finish = resolve; });
  registerCompletion(doc.id, {}, saving);
  try {
    await expect(result.current.discard(doc.id)).rejects.toThrow(expect.objectContaining({ message: PARKED_SALE_SAVING }));
    expect((await db.pos_drafts.findOne(doc.id).exec())!.revision).toBe(doc.revision);
  } finally { finish(); await saving; }
});

describe('discard while a sale is being saved', () => {
  let id: string, sessionId: string, actions: ParkedCashOptions['earlierCash'];
  const cash = { answer: 'given_back', amountMinor: 1000 } as const;
  beforeEach(async () => {
    await db.addCollections({ register_sessions: registerSessionCreator(), cash_movements: { schema: cashMovementSchema },
      closures: { schema: closureSchema } });
    await addPosOrderCollection(db);
    await ensureRegister(db.register_sessions, 'web');
    const registerId = 'register', storeKey = 'store';
    sessionId = (await openSession(db.register_sessions, {
      registerId, storeKey, expectedFloatMinor: 10000, countedFloatMinor: 10000, openedBy: '7', businessDay: { year: 2026, month: 9, day: 16 },
    })).id;
    const builder = createOrderBuilder(options);
    builder.addLine({ productId: 'shirt', name: 'Shirt', unitPrice: { amount: 1000, currency: 'EUR' } });
    builder.addPayment({ id: uuidv7(), method: 'cash', amountMinor: 1000, sessionId, takenAt: '2026-12-17T10:00:00.000Z' });
    id = await writeOrderDraft(db.pos_drafts, builder.getSnapshot());
    actions = renderHook(() => useRegisterSession({
      sessions: db.register_sessions, movements: db.cash_movements, closures: db.closures, orders: db.pos_orders,
      register: db.register_sessions, storeKey, registerId, enabled: true, actor: { id: '7', name: 'Pat' },
      timezone: 'UTC', softwareVersion: '1.0.0', tenderInProgress: false, drafts: null, liveSale: null,
    })).result.current.actions;
  });

  it('T8: a stale list cannot discard, ask about cash or approve an open sale', async () => {
    const doc = (await db.pos_drafts.findOne(id).exec())!;
    const live = { sessionId, at: '2026-12-17T10:00:00.000Z' };
    const before = await doc.patch({ data: JSON.stringify({ ...JSON.parse(doc.data), live }) });
    const earlierCashReturned = vi.fn(actions.earlierCashReturned);
    const { result } = renderHook(() => useParkedSales(db.pos_drafts, {
      cash: { earlierCash: { ...actions, earlierCashReturned }, orders: db.pos_orders, currency: 'EUR' },
    }));
    mountedSales.set(id, 1);
    try {
      await expect(result.current.discard(id)).resolves.toBeUndefined();
      await expect(result.current.discardCash(id)).resolves.toBeNull();
      await expect(result.current.discardWithApproval(id, { ...approval, sessionId })).rejects.toThrow(PARKED_SALE_GONE);
      expect(earlierCashReturned).not.toHaveBeenCalled();
      expect((await db.pos_drafts.findOne(id).exec())!.revision).toBe(before.revision);
    } finally { mountedSales.delete(id); }
  });

  it('cannot discard, ask about cash or approve the live copy of a sale that newSale() left', async () => {
    const doc = (await db.pos_drafts.findOne(id).exec())!;
    const before = await doc.patch({ data: JSON.stringify({ ...JSON.parse(doc.data), live: { sessionId, at: '2026-12-17T10:00:00.000Z' } }) });
    const earlierCashReturned = vi.fn(actions.earlierCashReturned);
    const { result } = renderHook(() => useParkedSales(db.pos_drafts, {
      cash: { earlierCash: { ...actions, earlierCashReturned }, orders: db.pos_orders, currency: 'EUR' },
    }));
    markLeft(db.pos_drafts, id);
    try {
      await expect(result.current.discard(id)).resolves.toBeUndefined();
      await expect(result.current.discardCash(id)).resolves.toBeNull();
      await expect(result.current.discardWithApproval(id, { ...approval, sessionId, cash })).rejects.toThrow(PARKED_SALE_GONE);
      expect(earlierCashReturned).not.toHaveBeenCalled();
      expect((await db.pos_drafts.findOne(id).exec())!.revision).toBe(before.revision);
    } finally { unmarkLeft(db.pos_drafts, id); }
  });

  it('T9: the sale is resumed while approval checks its cash', async () => {
    const doc = (await db.pos_drafts.findOne(id).exec())!;
    const live = { sessionId, at: '2026-12-17T10:00:00.000Z' };
    const data = JSON.stringify({ ...JSON.parse(doc.data), live });
    const earlierCashReturned: ParkedCashOptions['earlierCash']['earlierCashReturned'] = async paymentId => {
      await doc.patch({ data });
      mountedSales.set(id, 1);
      return actions.earlierCashReturned(paymentId);
    };
    const { result } = renderHook(() => useParkedSales(db.pos_drafts, {
      cash: { earlierCash: { ...actions, earlierCashReturned }, orders: db.pos_orders, currency: 'EUR' },
    }));
    try {
      await act(async () => {
        await expect(result.current.discardWithApproval(id, { ...approval, sessionId, cash: { ...cash, answer: 'kept' } })).rejects.toThrow(PARKED_SALE_GONE);
      });
      expect((await db.pos_drafts.findOne(id).exec())!.data).toBe(data);
    } finally { mountedSales.delete(id); }
  });

  it.each([
    ['D2', 'refuses approval before recording cash', { cash }, PARKED_SALE_SAVING_CASH],
    ['D4', 'does not stamp the draft if saving starts inside the cash return', { cash }, PARKED_SALE_SAVING_CASH],
    ['D9', 'a discard answered Kept is refused with the general sentence while the sale is saved', { cash: { ...cash, answer: 'kept' } }, PARKED_SALE_SAVING],
    ['D10', 'a discard with no cash answer is refused with the general sentence while the sale is saved', {}, PARKED_SALE_SAVING],
  ] as const)('%s: %s', async (row, _, answer, message) => {
    const before = (await db.pos_drafts.findOne(id).exec())!;
    let finish!: () => void;
    const saving = new Promise<void>(resolve => { finish = resolve; });
    const returnEarlierCash = vi.fn<ParkedCashOptions['earlierCash']['returnEarlierCash']>(input => {
      if (row === 'D4') registerCompletion(id, {}, saving);
      return actions.returnEarlierCash(input);
    });
    const { result } = renderHook(() => useParkedSales(db.pos_drafts, {
      cash: { earlierCash: { ...actions, returnEarlierCash }, orders: db.pos_orders, currency: 'EUR' },
    }));
    if (row !== 'D4') registerCompletion(id, {}, saving);
    try {
      await expect(result.current.discardWithApproval(id, { ...approval, sessionId, ...answer })).rejects.toThrow(expect.objectContaining({ message }));
      expect(returnEarlierCash).toHaveBeenCalledTimes(row === 'D4' ? 1 : 0);
      const after = (await db.pos_drafts.findOne(id).exec())!;
      expect(after.data).toBe(before.data);
      // D4 is refused inside the write, and RxDB then stores the same data under a new revision.
      if (row !== 'D4') expect(after.revision).toBe(before.revision);
      expect(await db.cash_movements.find().exec()).toEqual([]);
    } finally { finish(); await saving; }
  });

  it('D3: refuses before working out the cash question', async () => {
    const earlierCashReturned = vi.fn(actions.earlierCashReturned);
    const { result } = renderHook(() => useParkedSales(db.pos_drafts, {
      cash: { earlierCash: { ...actions, earlierCashReturned }, orders: db.pos_orders, currency: 'EUR' },
    }));
    let finish!: () => void;
    const saving = new Promise<void>(resolve => { finish = resolve; });
    registerCompletion(id, {}, saving);
    try {
      await expect(result.current.discardCash(id)).rejects.toThrow(expect.objectContaining({ message: PARKED_SALE_SAVING }));
      expect(earlierCashReturned).not.toHaveBeenCalled();
    } finally { finish(); await saving; }
  });

  it.each(['resolved', 'rejected'])('D5: both discards work after the save has %s', async outcome => {
    const empty = await db.pos_drafts.insert({ id: 'empty', data: '{}' });
    const { result } = renderHook(() => useParkedSales(db.pos_drafts, {
      cash: { earlierCash: actions, orders: db.pos_orders, currency: 'EUR' },
    }));
    let finish!: () => void;
    const saving = new Promise<void>((resolve, reject) => {
      finish = outcome === 'resolved' ? resolve : () => reject(new Error('save failed'));
    });
    registerCompletion(empty.id, {}, saving);
    registerCompletion(id, {}, saving);
    finish();
    await Promise.allSettled([saving]);
    await act(async () => {
      await result.current.discard(empty.id);
      await result.current.discardWithApproval(id, { ...approval, sessionId, cash });
    });
    expect(await db.pos_drafts.findOne(empty.id).exec()).toBeNull();
    expect(discardedRecord((await db.pos_drafts.findOne(id).exec())!.data)?.cash).toEqual({ givenBackMinor: 1000, keptMinor: 0 });
  });
});

it('D8: a different sale being saved does not block discard', async () => {
  const doc = await db.pos_drafts.insert({ id: 'empty', data: '{}' });
  const { result } = renderHook(() => useParkedSales(db.pos_drafts));
  let finish!: () => void;
  const saving = new Promise<void>(resolve => { finish = resolve; });
  registerCompletion('other', {}, saving);
  try {
    await act(async () => { await result.current.discard(doc.id); });
    expect(await db.pos_drafts.findOne(doc.id).exec()).toBeNull();
  } finally { finish(); await saving; }
});
