import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import type {
  OrderEdit, OrderEditField, OrderEditResult, OrderEditSnapshot, OrderEditStatus, StoreOrder, SyncContext, TallyConnector,
} from '@tallyui/core';
import { useOrderEdit, type OrderEditFormRows, type OrderEditSaveOutcome, type UseOrderEditOptions, type UseOrderEditResult } from './use-order-edit';

const context: SyncContext = { connectorId: 'fake', baseUrl: 'https://store.test', headers: {} };
const ORDER: StoreOrder = {
  id: '35895', reference: '35895', status: 'pending', placedAt: '2026-12-01T10:00:00Z', currency: 'USD', pricesIncludeTax: false,
  customer: null, lines: [], fees: [], shipping: [], coupons: [], taxLines: [], discountMinor: 0, discountTaxMinor: 0,
  taxMinor: 1362, totalMinor: 11362, payments: [], refunds: [],
};
const ALL: readonly OrderEditField[] = ['customerNote', 'customer', 'billingAddress', 'shippingAddress', 'status'];
const pending = { value: 'pending', label: 'Pending' };
const onHold = { value: 'on-hold', label: 'On hold' };
const STATUS: OrderEditStatus = { value: 'pending', label: 'Pending', options: [pending, onHold] };
const SNAPSHOT: OrderEditSnapshot = {
  customerNote: 'Side door',
  customer: { id: '12', label: 'Brenda' },
  billingAddress: { city: 'Springfield', email: 'b@example.com' },
  shippingAddress: { city: 'Springfield' },
  status: STATUS,
};
const clear = { online: true, storageDegraded: false, rows: [] };

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((accept, fail) => { resolve = accept; reject = fail; });
  return { promise, resolve, reject };
}

function fake(fields: readonly OrderEditField[] = ALL) {
  const read = vi.fn<OrderEdit['read']>().mockResolvedValue(SNAPSHOT);
  const update = vi.fn<OrderEdit['update']>();
  const getOrders = vi.fn<NonNullable<TallyConnector['getOrders']>>().mockResolvedValue([ORDER]);
  return { orderEdit: { fields, read, update }, getOrders };
}

/** Lets every pending promise chain run, inside act. Works with fake timers too. */
const flush = () => act(async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); });

async function mount(connector: UseOrderEditOptions['connector'], overrides: Partial<UseOrderEditOptions> = {}) {
  const view = renderHook<UseOrderEditResult, UseOrderEditOptions>((props) => useOrderEdit(props), {
    initialProps: { connector, context, orderId: '35895', order: ORDER, lock: clear, ...overrides },
  });
  await flush();
  return view;
}

function form(result: { current: UseOrderEditResult }): OrderEditFormRows {
  const { edit } = result.current;
  if (edit.kind !== 'open') throw new Error(`edit is ${edit.kind}`);
  return edit.form;
}

/** The row's onSave, by connector field; customerNote is the form's `note`. */
function saveOf(result: { current: UseOrderEditResult }, field: OrderEditField) {
  const rows = form(result) as Record<string, { onSave?: (change: { from: unknown; to: unknown }) => Promise<OrderEditSaveOutcome<unknown>> }>;
  const onSave = rows[field === 'customerNote' ? 'note' : field]?.onSave;
  if (!onSave) throw new Error(`no onSave on ${field}`);
  return onSave;
}

async function save(result: { current: UseOrderEditResult }, field: OrderEditField, change: { from: unknown; to: unknown }) {
  let outcome: OrderEditSaveOutcome<unknown> | undefined;
  await act(async () => { outcome = await saveOf(result, field)(change); });
  return outcome;
}

const CHANGES: Record<OrderEditField, { from: unknown; to: unknown }> = {
  customerNote: { from: 'Side door', to: 'Back door' },
  customer: { from: { id: '12', label: 'Brenda' }, to: { id: '13', label: 'Homer' } },
  billingAddress: { from: SNAPSHOT.billingAddress, to: { ...SNAPSHOT.billingAddress, city: 'Shelbyville' } },
  shippingAddress: { from: SNAPSHOT.shippingAddress, to: { city: 'Shelbyville' } },
  status: { from: 'pending', to: 'on-hold' },
};

describe('useOrderEdit', () => {
  afterEach(() => { vi.useRealTimers(); });

  it('oe1 flag off: no orderEdit, no getOrders or no context gives kind none and no read', async () => {
    const { orderEdit, getOrders } = fake();
    for (const overrides of [
      { connector: { getOrders } }, { connector: { orderEdit } }, { connector: { orderEdit, getOrders }, context: null },
    ] as Partial<UseOrderEditOptions>[]) {
      const { result } = await mount(overrides.connector, overrides);
      expect(result.current.edit).toEqual({ kind: 'none' });
      expect(result.current.order).toBe(ORDER);
    }
    expect(orderEdit.read).not.toHaveBeenCalled();
    expect(getOrders).not.toHaveBeenCalled();
  });

  it('oe2 rows follow fields and the snapshot', async () => {
    const connector = fake(['customerNote', 'billingAddress', 'status', 'customer']);
    const unavailable = [{ value: 'cancelled', label: 'Cancelled', reason: 'Refund the payment first' }];
    connector.orderEdit.read.mockResolvedValue({
      customerNote: 'Side door',
      billingAddress: { city: 'Springfield', email: 'b@example.com' },
      status: { ...STATUS, unavailable },
      readOnly: { customer: { value: { id: '12', label: 'Brenda' }, reason: 'Not here' } },
      shippingAddress: { city: 'X' },
    });
    const { result } = await mount(connector);
    const rows = form(result);
    expect(rows.note).toEqual({ value: 'Side door', onSave: expect.any(Function) });
    expect(rows.billingAddress?.showEmail).toBe(true);
    expect(rows.status?.unavailable).toEqual(unavailable);
    expect(rows.customer).toEqual({ value: { id: '12', label: 'Brenda' }, reason: 'Not here' });
    expect(rows.customer?.onSave).toBeUndefined();
    expect(rows.shippingAddress).toBeUndefined();
    expect(connector.orderEdit.read).toHaveBeenCalledExactlyOnceWith(context, '35895');
  });

  it.each<{ name: string; answer: OrderEditResult; outcome: OrderEditSaveOutcome<string>; note: string }>([
    { name: 'saved', answer: { status: 'saved', snapshot: { ...SNAPSHOT, customerNote: 'Back door' } }, outcome: { kind: 'saved' }, note: 'Back door' },
    { name: 'already', answer: { status: 'already', snapshot: { ...SNAPSHOT, customerNote: 'Back door' } }, outcome: { kind: 'already' }, note: 'Back door' },
    {
      name: 'conflict', answer: { status: 'conflict', snapshot: { ...SNAPSHOT, customerNote: 'Changed by the office' } },
      outcome: { kind: 'conflict', fresh: 'Changed by the office' }, note: 'Changed by the office',
    },
    { name: 'refused', answer: { status: 'refused', code: 'forbidden', message: 'No' }, outcome: { kind: 'refused', message: 'No' }, note: 'Side door' },
  ])('oe3 each save is one update call, and each result maps to the form outcome: $name', async ({ answer, outcome, note }) => {
    const connector = fake();
    connector.orderEdit.update.mockResolvedValue(answer);
    const { result } = await mount(connector);
    expect(await save(result, 'customerNote', CHANGES.customerNote)).toEqual(outcome);
    expect(connector.orderEdit.update).toHaveBeenCalledExactlyOnceWith(context, '35895', { field: 'customerNote', from: 'Side door', to: 'Back door' });
    expect(form(result).note?.value).toBe(note);
  });

  it('oe3 a status conflict gives the fresh status value from the result snapshot', async () => {
    const connector = fake();
    connector.orderEdit.update.mockResolvedValue({ status: 'conflict', snapshot: { ...SNAPSHOT, status: { ...STATUS, value: 'on-hold', label: 'On hold' } } });
    const { result } = await mount(connector);
    expect(await save(result, 'status', CHANGES.status)).toEqual({ kind: 'conflict', fresh: 'on-hold' });
    expect(form(result).status?.value).toBe('on-hold');
  });

  it.each<[OrderEditField, string, OrderEditResult['status']]>([
    ['billingAddress', 'pending', 'saved'],
    ['shippingAddress', 'on-hold', 'saved'],
    ['customer', 'pending', 'saved'],
    ['status', 'on-hold', 'saved'],
    ['billingAddress', 'completed', 'saved'],
    ['shippingAddress', 'pending', 'conflict'],
  ])('oe4 P5: a %s change on a %s order (%s) re-reads the order before the save resolves', async (field, status, kind) => {
    const connector = fake();
    const fresh = { ...SNAPSHOT, shippingAddress: { city: 'Capital City' } };
    connector.orderEdit.update.mockResolvedValue({ status: kind, snapshot: kind === 'conflict' ? fresh : SNAPSHOT } as OrderEditResult);
    const { result } = await mount(connector, { order: { ...ORDER, status } });
    expect(connector.getOrders).not.toHaveBeenCalled();
    const reading = deferred<StoreOrder[]>();
    connector.getOrders.mockReturnValue(reading.promise);

    let settled = false;
    let pendingSave!: Promise<OrderEditSaveOutcome<unknown>>;
    await act(async () => {
      pendingSave = saveOf(result, field)(CHANGES[field]).then((outcome) => { settled = true; return outcome; });
    });
    await flush();
    expect(connector.getOrders).toHaveBeenCalledExactlyOnceWith(context, ['35895']);
    expect(settled).toBe(false);
    expect(result.current.orderRead).toBe('reading');

    let outcome: OrderEditSaveOutcome<unknown> | undefined;
    await act(async () => {
      reading.resolve([{ ...ORDER, status, totalMinor: 11160 }]);
      outcome = await pendingSave;
    });
    expect(outcome).toEqual(kind === 'conflict' ? { kind: 'conflict', fresh: { city: 'Capital City' } } : { kind: 'saved' });
    expect(result.current.order?.totalMinor).toBe(11160);
    expect(result.current.orderRead).toBe('idle');
  });

  it.each(['initial', 'refresh'])('oe4b the newest order read wins: a save re-read beats a held %s read', async (start) => {
    const connector = fake();
    connector.orderEdit.update.mockResolvedValue({ status: 'saved', snapshot: SNAPSHOT });
    const held = deferred<StoreOrder[]>();
    connector.getOrders.mockReturnValueOnce(held.promise);
    const { result } = await mount(connector, start === 'initial' ? { order: undefined } : {});
    if (start === 'refresh') {
      act(() => { result.current.refresh(); });
      await flush();
    }
    expect(connector.getOrders).toHaveBeenCalledTimes(1);
    expect(result.current.orderRead).toBe('reading');

    connector.getOrders.mockResolvedValue([{ ...ORDER, totalMinor: 11160 }]);
    expect(await save(result, 'billingAddress', CHANGES.billingAddress)).toEqual({ kind: 'saved' });
    expect(result.current.order?.totalMinor).toBe(11160);
    await act(async () => { held.resolve([{ ...ORDER, totalMinor: 11362 }]); });
    await flush();
    expect(result.current.order?.totalMinor).toBe(11160);
    expect(result.current.orderRead).toBe('idle');
  });

  it('oe5 a note-only save does not re-read', async () => {
    const connector = fake();
    connector.orderEdit.update.mockResolvedValue({ status: 'saved', snapshot: { ...SNAPSHOT, customerNote: 'Back door' } });
    const { result } = await mount(connector);
    expect(connector.getOrders).not.toHaveBeenCalled();
    const before = result.current.order;
    expect(await save(result, 'customerNote', CHANGES.customerNote)).toEqual({ kind: 'saved' });
    expect(connector.getOrders).not.toHaveBeenCalled();
    expect(result.current.order).toBe(before);
  });

  it('oe6 a refused address save does not re-read', async () => {
    const connector = fake();
    connector.orderEdit.update.mockResolvedValue({ status: 'refused', code: 'invalid' });
    const { result } = await mount(connector);
    expect(await save(result, 'billingAddress', CHANGES.billingAddress)).toStrictEqual({ kind: 'refused' });
    expect(connector.getOrders).not.toHaveBeenCalled();
  });

  it.each<[string, (getOrders: ReturnType<typeof fake>['getOrders']) => void]>([
    ['getOrders rejects', (getOrders) => getOrders.mockRejectedValue(new Error('net'))],
    ['getOrders misses the order', (getOrders) => getOrders.mockResolvedValue([])],
  ])('oe7 a failed re-read keeps the old order, marks it failed, and the save still reports saved: %s', async (_, failRead) => {
    const connector = fake();
    connector.orderEdit.update.mockResolvedValue({ status: 'saved', snapshot: SNAPSHOT });
    const { result } = await mount(connector);
    failRead(connector.getOrders);
    expect(await save(result, 'billingAddress', CHANGES.billingAddress)).toEqual({ kind: 'saved' });
    expect(result.current.order).toBe(ORDER);
    expect(result.current.order?.totalMinor).toBe(11362);
    expect(result.current.orderRead).toBe('failed');

    connector.getOrders.mockResolvedValue([{ ...ORDER, totalMinor: 11160 }]);
    act(() => { result.current.refresh(); });
    await flush();
    expect(result.current.orderRead).toBe('idle');
    expect(result.current.order?.totalMinor).toBe(11160);
  });

  it.each<[OrderEditField, number]>([
    ['billingAddress', 1],
    ['customerNote', 0],
  ])('oe8 a thrown write on %s reads again and rejects', async (field, reads) => {
    const connector = fake();
    const error = new Error('net');
    connector.orderEdit.update.mockRejectedValue(error);
    const { result } = await mount(connector);
    const again = deferred<OrderEditSnapshot | null>();
    connector.orderEdit.read.mockReturnValueOnce(again.promise);
    let thrown: unknown;
    await act(async () => { await saveOf(result, field)(CHANGES[field]).catch((caught: unknown) => { thrown = caught; }); });
    await flush();
    expect(thrown).toBe(error);
    expect(connector.orderEdit.read).toHaveBeenCalledTimes(2);
    expect(connector.getOrders).toHaveBeenCalledTimes(reads);
    // Rule 6: the second read has no `reading` phase, so the form stays open while it is held.
    expect(result.current.edit.kind).toBe('open');
    await act(async () => { again.resolve(SNAPSHOT); });
    expect(result.current.edit.kind).toBe('open');
  });

  it.each<[string, UseOrderEditOptions['lock'], string | undefined]>([
    ['offline', { online: false, storageDegraded: false, rows: [] }, 'offline'],
    ['storage', { online: true, storageDegraded: true, rows: [] }, 'storage'],
    ['held', { ...clear, heldHere: true }, 'held'],
    ['reopen', { ...clear, rows: [{ storeOrderId: '35895', syncStatus: 'pending' }] }, 'reopen'],
    ['clear', clear, undefined],
  ])('oe9 locked follows orderEditLock: %s', async (_, lock, locked) => {
    const { result } = await mount(fake(), { lock });
    expect(form(result).locked).toBe(locked);
  });

  it.each<[string, (read: ReturnType<typeof fake>['orderEdit']['read']) => void, string]>([
    ['read rejects', (read) => read.mockRejectedValue(new Error('net')), 'read_failed'],
    ['read finds nothing', (read) => read.mockResolvedValue(null), 'not_found'],
    ['read never answers', (read) => read.mockReturnValue(new Promise(() => {})), 'read_failed'],
  ])('oe10 read failures and refresh: %s', async (name, failRead, kind) => {
    const connector = fake();
    failRead(connector.orderEdit.read);
    if (name === 'read never answers') vi.useFakeTimers();
    const { result } = await mount(connector);
    if (name === 'read never answers') {
      expect(result.current.edit.kind).toBe('reading');
      await act(async () => { await vi.advanceTimersByTimeAsync(15_000); });
    }
    expect(result.current.edit.kind).toBe(kind);

    connector.orderEdit.read.mockResolvedValue(SNAPSHOT);
    act(() => { result.current.refresh(); });
    expect(result.current.edit.kind).toBe('reading');
    await flush();
    expect(result.current.edit.kind).toBe('open');
  });

  it('oe12 a new orderId reads again and drops the old answer', async () => {
    const connector = fake();
    const first = deferred<OrderEditSnapshot | null>();
    connector.orderEdit.read.mockImplementation((_, id) => (id === '1' ? first.promise : Promise.resolve({ ...SNAPSHOT, customerNote: 'Order 2' })));
    const { result, rerender } = await mount(connector, { orderId: '1' });
    rerender({ connector, context, orderId: '2', order: ORDER, lock: clear });
    await flush();
    expect(form(result).note?.value).toBe('Order 2');
    await act(async () => { first.resolve({ ...SNAPSHOT, customerNote: 'Order 1' }); });
    await flush();
    expect(form(result).note?.value).toBe('Order 2');
  });

  it('oe12b a save re-read cut off by a context change leaves orderRead failed and order unchanged', async () => {
    const connector = fake();
    const writing = deferred<OrderEditResult>();
    connector.orderEdit.update.mockReturnValue(writing.promise);
    const { result, rerender } = await mount(connector);
    let pendingSave!: Promise<OrderEditSaveOutcome<unknown>>;
    await act(async () => { pendingSave = saveOf(result, 'billingAddress')(CHANGES.billingAddress); });
    rerender({ connector, context: { ...context }, orderId: '35895', order: ORDER, lock: clear });
    await flush();
    const reading = deferred<StoreOrder[]>();
    connector.getOrders.mockReturnValue(reading.promise);
    await act(async () => { writing.resolve({ status: 'saved', snapshot: SNAPSHOT }); });
    await flush();
    expect(connector.getOrders).toHaveBeenCalledTimes(1);
    expect(result.current.orderRead).toBe('idle');
    await act(async () => {
      reading.resolve([{ ...ORDER, totalMinor: 11160 }]);
      expect(await pendingSave).toEqual({ kind: 'saved' });
    });
    await flush();
    expect(result.current.orderRead).toBe('failed');
    expect(result.current.order).toBe(ORDER);
  });

  it('oe12c a new orderId drops the old order read', async () => {
    const connector = fake();
    const first = deferred<StoreOrder[]>();
    const second = { ...ORDER, id: '2', reference: '2' };
    connector.getOrders.mockImplementation((_, ids) => (ids[0] === '1' ? first.promise : Promise.resolve([second])));
    const { result, rerender } = await mount(connector, { orderId: '1', order: undefined });
    rerender({ connector, context, orderId: '2', lock: clear });
    await flush();
    expect(result.current.order).toBe(second);
    await act(async () => { first.resolve([{ ...ORDER, id: '1', reference: '1' }]); });
    await flush();
    expect(result.current.order).toBe(second);
    expect(result.current.orderRead).toBe('idle');
  });

  it('oe12d context turning null while the first order read is held leaves orderRead failed, not reading', async () => {
    const connector = fake();
    const first = deferred<StoreOrder[]>();
    connector.getOrders.mockReturnValue(first.promise);
    const { result, rerender } = await mount(connector, { order: undefined });
    expect(result.current.orderRead).toBe('reading');
    rerender({ connector, context: null, orderId: '35895', lock: clear });
    await flush();
    expect(result.current.orderRead).toBe('failed');
    await act(async () => { first.resolve([ORDER]); });
    await flush();
    expect(result.current.edit).toEqual({ kind: 'none' });
    expect(result.current.orderRead).toBe('failed');
    expect(result.current.order).toBeNull();
  });

  it('oe12e refresh is the same function across renders', async () => {
    const connector = fake();
    const { result, rerender } = await mount(connector);
    const first = result.current.refresh;
    rerender({ connector, context, orderId: '35895', order: ORDER, lock: { ...clear } });
    expect(result.current.refresh).toBe(first);
  });

  it('oe12f refresh on the new run recovers the total after a dropped save re-read', async () => {
    const connector = fake();
    const writing = deferred<OrderEditResult>();
    connector.orderEdit.update.mockReturnValue(writing.promise);
    connector.getOrders.mockResolvedValue([{ ...ORDER, totalMinor: 11160 }]);
    const { result, rerender } = await mount(connector);
    let pendingSave!: Promise<OrderEditSaveOutcome<unknown>>;
    await act(async () => { pendingSave = saveOf(result, 'billingAddress')(CHANGES.billingAddress); });
    const newContext = { ...context };
    rerender({ connector, context: newContext, orderId: '35895', order: ORDER, lock: clear });
    await act(async () => {
      writing.resolve({ status: 'saved', snapshot: SNAPSHOT });
      await pendingSave;
    });
    expect(result.current.orderRead).toBe('failed');
    expect(result.current.order).toBe(ORDER);
    act(() => { result.current.refresh(); });
    await flush();
    expect(connector.getOrders.mock.lastCall?.[0]).toBe(newContext);
    expect(result.current.order?.totalMinor).toBe(11160);
    expect(result.current.orderRead).toBe('idle');
  });

  it("oe12g a late save on the previous order does not strand the shown order's read", async () => {
    const connector = fake();
    const writing = deferred<OrderEditResult>();
    const reading = deferred<StoreOrder[]>();
    const first = { ...ORDER, id: '1', reference: '1' };
    const second = { ...ORDER, id: '2', reference: '2' };
    connector.orderEdit.update.mockReturnValue(writing.promise);
    connector.getOrders.mockImplementation((_, ids) => (ids[0] === '2' ? reading.promise : Promise.resolve([first])));
    const { result, rerender } = await mount(connector, { orderId: '1', order: undefined });
    let pendingSave!: Promise<OrderEditSaveOutcome<unknown>>;
    await act(async () => { pendingSave = saveOf(result, 'billingAddress')(CHANGES.billingAddress); });
    connector.getOrders.mockClear();
    rerender({ connector, context, orderId: '2', lock: clear });
    expect(result.current.orderRead).toBe('reading');
    await act(async () => {
      writing.resolve({ status: 'saved', snapshot: SNAPSHOT });
      expect(await pendingSave).toEqual({ kind: 'saved' });
      reading.resolve([second]);
    });
    await flush();
    expect(result.current.order).toBe(second);
    expect(result.current.orderRead).toBe('idle');
    expect(connector.getOrders).not.toHaveBeenCalledWith(context, ['1']);
  });

  it("oe12h an old run's re-read landing after a newer read settled changes nothing", async () => {
    const connector = fake();
    const reading = deferred<StoreOrder[]>();
    connector.orderEdit.update.mockResolvedValue({ status: 'saved', snapshot: SNAPSHOT });
    connector.getOrders.mockReturnValueOnce(reading.promise).mockResolvedValue([{ ...ORDER, totalMinor: 11160 }]);
    const { result, rerender } = await mount(connector);
    let pendingSave!: Promise<OrderEditSaveOutcome<unknown>>;
    await act(async () => { pendingSave = saveOf(result, 'billingAddress')(CHANGES.billingAddress); });
    expect(result.current.orderRead).toBe('reading');
    rerender({ connector, context: { ...context }, orderId: '35895', order: ORDER, lock: clear });
    expect(result.current.orderRead).toBe('failed');
    act(() => { result.current.refresh(); });
    await flush();
    expect(result.current.orderRead).toBe('idle');
    await act(async () => {
      reading.resolve([{ ...ORDER, totalMinor: 11362 }]);
      await pendingSave;
    });
    await flush();
    expect(result.current.order?.totalMinor).toBe(11160);
    expect(result.current.orderRead).toBe('idle');
  });

  it("oe12i a snapshot read started before a save does not overwrite the save's answer", async () => {
    const connector = fake();
    const reading = deferred<OrderEditSnapshot>();
    const billingAddress = { ...SNAPSHOT.billingAddress, city: 'Shelbyville' };
    connector.orderEdit.update.mockResolvedValue({ status: 'saved', snapshot: { ...SNAPSHOT, billingAddress } });
    const { result } = await mount(connector);
    const saveBilling = saveOf(result, 'billingAddress');
    connector.orderEdit.read.mockReturnValueOnce(reading.promise);
    act(() => { result.current.refresh(); });
    expect(result.current.edit.kind).toBe('reading');
    await act(async () => { expect(await saveBilling(CHANGES.billingAddress)).toEqual({ kind: 'saved' }); });
    await act(async () => { reading.resolve(SNAPSHOT); });
    await flush();
    expect(form(result).billingAddress?.value).toEqual(billingAddress);
  });

  it("oe12j an ended run's snapshot re-read does not strand the new run's read", async () => {
    const connector = fake();
    const writing = deferred<OrderEditResult>();
    const reading = deferred<OrderEditSnapshot>();
    connector.orderEdit.update.mockReturnValue(writing.promise);
    const { result, rerender } = await mount(connector);
    let pendingSave!: Promise<OrderEditSaveOutcome<unknown>>;
    await act(async () => { pendingSave = saveOf(result, 'billingAddress')(CHANGES.billingAddress); });
    const newContext = { ...context };
    connector.orderEdit.read.mockReturnValueOnce(reading.promise);
    rerender({ connector, context: newContext, orderId: '35895', order: ORDER, lock: clear });
    expect(connector.orderEdit.read.mock.lastCall?.[0]).toBe(newContext);
    expect(result.current.edit.kind).toBe('reading');
    const error = new Error('update failed');
    await act(async () => {
      writing.reject(error);
      await expect(pendingSave).rejects.toBe(error);
    });
    await flush();
    await act(async () => { reading.resolve(SNAPSHOT); });
    await flush();
    expect(result.current.edit.kind).toBe('open');
  });

  it("oe12k an ended run's successful save does not strand the new run's read", async () => {
    const connector = fake();
    const writing = deferred<OrderEditResult>();
    const reading = deferred<OrderEditSnapshot>();
    connector.orderEdit.update.mockReturnValue(writing.promise);
    const { result, rerender } = await mount(connector);
    let pendingSave!: Promise<OrderEditSaveOutcome<unknown>>;
    await act(async () => { pendingSave = saveOf(result, 'billingAddress')(CHANGES.billingAddress); });
    const newContext = { ...context };
    connector.orderEdit.read.mockReturnValueOnce(reading.promise);
    rerender({ connector, context: newContext, orderId: '35895', order: ORDER, lock: clear });
    expect(connector.orderEdit.read.mock.lastCall?.[0]).toBe(newContext);
    expect(result.current.edit.kind).toBe('reading');
    await act(async () => {
      writing.resolve({ status: 'saved', snapshot: { ...SNAPSHOT, customerNote: 'Old run' } });
      await pendingSave;
    });
    await flush();
    await act(async () => { reading.resolve(SNAPSHOT); });
    await flush();
    expect(result.current.edit.kind).toBe('open');
    expect(form(result).note?.value).toBe(SNAPSHOT.customerNote);
  });

  it("oe12l an ended run's save landing after the new run's read leaves the new form open", async () => {
    const connector = fake();
    const writing = deferred<OrderEditResult>();
    const reading = deferred<OrderEditSnapshot>();
    connector.orderEdit.update.mockReturnValue(writing.promise);
    const { result, rerender } = await mount(connector);
    let pendingSave!: Promise<OrderEditSaveOutcome<unknown>>;
    await act(async () => { pendingSave = saveOf(result, 'billingAddress')(CHANGES.billingAddress); });
    const newContext = { ...context };
    connector.orderEdit.read.mockReturnValueOnce(reading.promise);
    rerender({ connector, context: newContext, orderId: '35895', order: ORDER, lock: clear });
    expect(connector.orderEdit.read.mock.lastCall?.[0]).toBe(newContext);
    expect(result.current.edit.kind).toBe('reading');
    await act(async () => { reading.resolve(SNAPSHOT); });
    await flush();
    expect(result.current.edit.kind).toBe('open');
    await act(async () => {
      writing.resolve({ status: 'saved', snapshot: { ...SNAPSHOT, customerNote: 'Old run' } });
      await pendingSave;
    });
    await flush();
    expect(result.current.edit.kind).toBe('open');
    expect(form(result).note?.value).toBe(SNAPSHOT.customerNote);
  });

  it('oe13 without options.order, the hook reads the order once', async () => {
    const connector = fake();
    const answer = { ...ORDER, totalMinor: 11160 };
    connector.getOrders.mockResolvedValue([answer]);
    const { result } = await mount(connector, { order: undefined });
    expect(connector.getOrders).toHaveBeenCalledExactlyOnceWith(context, ['35895']);
    expect(result.current.order).toBe(answer);
    expect(result.current.orderRead).toBe('idle');

    const given = fake();
    await mount(given);
    expect(given.getOrders).not.toHaveBeenCalled();
  });

  describe('an order that is gone at the store (#3359)', () => {
    const GONE: OrderEditResult = { status: 'refused', code: 'not_found' };

    it.each<OrderEditField>(['customerNote', 'status'])('N1 a %s save refused not_found closes the form and keeps the order', async (field) => {
      const connector = fake();
      connector.orderEdit.update.mockResolvedValue(GONE);
      const { result } = await mount(connector);
      expect(await save(result, field, CHANGES[field])).toStrictEqual({ kind: 'refused' });
      await flush();
      expect(result.current.edit).toEqual({ kind: 'not_found' });
      expect(result.current.order).toBe(ORDER);
      expect(result.current.orderRead).toBe('idle');
      expect(connector.getOrders).not.toHaveBeenCalled();
      expect(connector.orderEdit.read).toHaveBeenCalledTimes(1);
    });

    it.each(['invalid', 'forbidden', 'order_state'] as const)('N2 a save refused %s leaves the form open', async (code) => {
      const connector = fake();
      connector.orderEdit.update.mockResolvedValue({ status: 'refused', code });
      const { result } = await mount(connector);
      expect(await save(result, 'customerNote', CHANGES.customerNote)).toStrictEqual({ kind: 'refused' });
      await flush();
      expect(form(result).note?.value).toBe('Side door');
    });

    it.each<[string, 'landed' | 'held', () => Partial<UseOrderEditOptions>]>([
      ['order', 'landed', () => ({ orderId: '2' })],
      ['order', 'held', () => ({ orderId: '2' })],
      ['context', 'landed', () => ({ context: { ...context } })],
      ['context', 'held', () => ({ context: { ...context } })],
      ['connector', 'landed', () => ({ connector: fake() })],
    ])('N3 not_found after the hook moved to another %s, its read %s, does not touch the new run', async (_name, timing, moved) => {
      const connector = fake();
      const writing = deferred<OrderEditResult>();
      const reading = deferred<OrderEditSnapshot>();
      connector.orderEdit.update.mockReturnValue(writing.promise);
      const { result, rerender } = await mount(connector);
      let pendingSave!: Promise<OrderEditSaveOutcome<unknown>>;
      await act(async () => { pendingSave = saveOf(result, 'customerNote')(CHANGES.customerNote); });
      if (timing === 'held') connector.orderEdit.read.mockReturnValueOnce(reading.promise);
      rerender({ connector, context, orderId: '35895', order: ORDER, lock: clear, ...moved() });
      await flush();
      const kind = timing === 'held' ? 'reading' : 'open';
      expect(result.current.edit.kind).toBe(kind);
      await act(async () => {
        writing.resolve(GONE);
        expect(await pendingSave).toStrictEqual({ kind: 'refused' });
      });
      await flush();
      expect(result.current.edit.kind).toBe(kind);
      await act(async () => { reading.resolve(SNAPSHOT); });
      await flush();
      expect(result.current.edit.kind).toBe('open');
    });

    it('N4 a read started before the save does not reopen the form; N5 refresh() reads again and opens', async () => {
      const connector = fake();
      const reading = deferred<OrderEditSnapshot>();
      connector.orderEdit.update.mockResolvedValue(GONE);
      const { result } = await mount(connector);
      const saveNote = saveOf(result, 'customerNote');
      connector.orderEdit.read.mockReturnValueOnce(reading.promise);
      act(() => { result.current.refresh(); });
      await act(async () => { expect(await saveNote(CHANGES.customerNote)).toStrictEqual({ kind: 'refused' }); });
      expect(result.current.edit.kind).toBe('not_found');
      await act(async () => { reading.resolve(SNAPSHOT); });
      await flush();
      expect(result.current.edit.kind).toBe('not_found');

      act(() => { result.current.refresh(); });
      expect(result.current.edit.kind).toBe('reading');
      await flush();
      expect(form(result).note?.value).toBe('Side door');
    });
  });

  describe('the read after a save that threw (#3359)', () => {
    /** Saves `field` with an update that throws, and gives what the save rejected with. */
    async function failingSave(onSave: ReturnType<typeof saveOf>, field: OrderEditField) {
      let thrown: unknown;
      await act(async () => { await onSave(CHANGES[field]).catch((caught: unknown) => { thrown = caught; }); });
      await flush();
      return thrown;
    }

    it.each<[OrderEditField, 'note' | 'billingAddress', OrderEditSnapshot]>([
      ['customerNote', 'note', { ...SNAPSHOT, customerNote: 'Last shown' }],
      ['billingAddress', 'billingAddress', { ...SNAPSHOT, billingAddress: { city: 'Last shown' } }],
    ])('K1 a failed re-read after a thrown %s save keeps the form on the last snapshot, and a retry is sent', async (field, row, last) => {
      const connector = fake();
      const error = new Error('net');
      connector.orderEdit.update.mockResolvedValueOnce({ status: 'saved', snapshot: last });
      const { result } = await mount(connector);
      await save(result, field, CHANGES[field]);
      connector.orderEdit.update.mockRejectedValueOnce(error);
      connector.orderEdit.read.mockRejectedValue(new Error('read failed'));
      expect(await failingSave(saveOf(result, field), field)).toBe(error);
      expect(connector.orderEdit.read).toHaveBeenCalledTimes(2);
      expect(result.current.edit.kind).toBe('open');
      expect(form(result)[row]?.value).toEqual(last[field]);

      connector.orderEdit.update.mockResolvedValueOnce({ status: 'already', snapshot: SNAPSHOT });
      const retry = { from: last[field], to: CHANGES[field].to };
      expect(await save(result, field, retry)).toEqual({ kind: 'already' });
      expect(connector.orderEdit.update).toHaveBeenCalledTimes(3);
      expect(connector.orderEdit.update).toHaveBeenLastCalledWith(context, '35895', { field, ...retry });
    });

    it('K2 a re-read that never answers keeps the form open', async () => {
      const connector = fake();
      const { result } = await mount(connector);
      vi.useFakeTimers();
      connector.orderEdit.update.mockRejectedValue(new Error('net'));
      connector.orderEdit.read.mockReturnValue(new Promise(() => {}));
      await failingSave(saveOf(result, 'customerNote'), 'customerNote');
      expect(vi.getTimerCount()).toBe(1);
      await act(async () => { await vi.advanceTimersByTimeAsync(15_000); });
      expect(vi.getTimerCount()).toBe(0);
      expect(form(result).note?.value).toBe('Side door');
    });

    it.each<[string, OrderEditSnapshot | null, string]>([
      ['K3 a re-read that finds no order gives not_found', null, 'not_found'],
      ['K4 a re-read that succeeds gives the new snapshot', { ...SNAPSHOT, customerNote: 'Re-read' }, 'open'],
    ])('%s', async (_name, reread, kind) => {
      const connector = fake();
      const { result } = await mount(connector);
      connector.orderEdit.update.mockRejectedValue(new Error('net'));
      connector.orderEdit.read.mockResolvedValue(reread);
      await failingSave(saveOf(result, 'customerNote'), 'customerNote');
      expect(result.current.edit.kind).toBe(kind);
      if (reread) expect(form(result).note?.value).toBe('Re-read');
    });

    it('K5 a failed refresh() of an open form gives read_failed', async () => {
      const connector = fake();
      const { result } = await mount(connector);
      const error = new Error('read failed');
      connector.orderEdit.read.mockRejectedValue(error);
      act(() => { result.current.refresh(); });
      await flush();
      expect(result.current.edit).toEqual({ kind: 'read_failed', error });
    });

    it('K6 a save that throws during a refresh(), with a failed re-read, gives read_failed and never stays on reading', async () => {
      const connector = fake();
      const { result } = await mount(connector);
      const saveNote = saveOf(result, 'customerNote');
      connector.orderEdit.update.mockRejectedValue(new Error('net'));
      connector.orderEdit.read.mockReturnValueOnce(new Promise(() => {})).mockRejectedValue(new Error('read failed'));
      act(() => { result.current.refresh(); });
      expect(result.current.edit.kind).toBe('reading');
      await failingSave(saveNote, 'customerNote');
      expect(result.current.edit.kind).toBe('read_failed');
    });
  });

  describe('a customer save with addresses', () => {
    const BRENDA = { id: '12', label: 'Brenda' };
    const HOMER = { id: '13', label: 'Homer' };
    // The two stored addresses differ, so a swapped pair fails.
    const STORED_BILLING = { address1: '1 Bill St', city: 'Springfield', email: 'b@example.com' };
    const STORED_SHIPPING = { address1: '2 Ship St', city: 'Ogdenville' };
    const OPEN: OrderEditSnapshot = { ...SNAPSHOT, billingAddress: STORED_BILLING, shippingAddress: STORED_SHIPPING };
    const BILLING = { firstName: 'Homer', city: 'Shelbyville', email: 'homer@example.com' };
    const SHIPPING = { firstName: 'Homer', city: 'Capital City' };
    const PICK = { ...HOMER, billingAddress: BILLING, shippingAddress: SHIPPING };
    const AFTER: OrderEditSnapshot = { ...OPEN, customer: HOMER, billingAddress: BILLING, shippingAddress: SHIPPING };

    async function open(fields = ALL, snapshot = OPEN) {
      const connector = fake(fields);
      connector.orderEdit.read.mockResolvedValue(snapshot);
      connector.orderEdit.update.mockResolvedValue({ status: 'saved', snapshot: AFTER });
      const { result, rerender } = await mount(connector);
      return { connector, result, rerender, sent: () => connector.orderEdit.update.mock.calls.map(([, , change]) => change) };
    }
    const base = { field: 'customer', from: BRENDA, to: HOMER };
    const billing = { from: STORED_BILLING, to: BILLING };
    const shipping = { from: STORED_SHIPPING, to: SHIPPING };

    describe('customer tax IDs', () => {
      const old = [{ type: 'gb_vat', value: 'GB789' }];
      const ids = [{ type: 'eu_vat', value: '123 456', country: 'DE' }];
      const before = { ...OPEN, taxIds: old };
      const after = { ...AFTER, taxIds: ids };
      const extra = { ...after, taxIds: [...ids, ...old] };
      const pick = { from: BRENDA, to: { ...PICK, taxIds: ids } };
      const marge = { id: '14', label: 'Marge' };
      const next = { from: HOMER, to: { ...marge, taxIds: old } };
      const withoutIds = { ...base, billingAddress: billing, shippingAddress: shipping };

      async function mismatched() {
        const view = await open(ALL, before);
        view.connector.orderEdit.update.mockResolvedValue({ status: 'saved', snapshot: extra });
        await save(view.result, 'customer', pick);
        expect(form(view.result).customer?.taxIdsDiffer).toBe(true);
        return view;
      }

      it('H1 sends IDs from the snapshot with the customer and addresses', async () => {
        const { connector, result, sent } = await open(ALL, before);
        expect(form(result).customer?.taxIds).toEqual(old);
        connector.orderEdit.update.mockResolvedValue({ status: 'saved', snapshot: after });
        await save(result, 'customer', pick);
        expect(sent()).toEqual([{ ...withoutIds, taxIds: { from: old, to: ids } }]);
        expect(form(result).customer?.taxIds).toEqual(ids);
        expect(form(result).customer).not.toHaveProperty('taxIdsDiffer');
      });

      it('H2a clears stored IDs when the picked list is empty', async () => {
        const { connector, result, sent } = await open(ALL, before);
        connector.orderEdit.update.mockResolvedValue({ status: 'saved', snapshot: { ...AFTER, taxIds: [] } });
        await save(result, 'customer', { from: BRENDA, to: { ...PICK, taxIds: [] } });
        expect(sent()).toEqual([{ ...withoutIds, taxIds: { from: old, to: [] } }]);
        expect(form(result).customer).toMatchObject({ value: HOMER, taxIds: [] });
        expect(form(result).customer).not.toHaveProperty('taxIdsDiffer');
      });

      it('H2b omits unknown IDs and warns about the stored IDs', async () => {
        const { connector, result, sent } = await open(ALL, before);
        connector.orderEdit.update.mockResolvedValue({ status: 'saved', snapshot: { ...AFTER, taxIds: old } });
        await save(result, 'customer', { from: BRENDA, to: PICK });
        expect(sent()).toEqual([withoutIds]);
        expect(sent()[0]).not.toHaveProperty('taxIds');
        expect(form(result).customer).toMatchObject({ value: HOMER, taxIds: old, taxIdsDiffer: true });
      });

      it('H3 omits IDs when the snapshot has no taxIds', async () => {
        const { result, sent } = await open();
        await save(result, 'customer', pick);
        expect(sent()).toEqual([withoutIds]);
        expect(sent()[0]).not.toHaveProperty('taxIds');
        expect(form(result).customer).not.toHaveProperty('taxIds');
        expect(form(result).customer).not.toHaveProperty('taxIdsDiffer');
      });

      it('H4 shows all saved IDs and flags an extra ID', async () => {
        const { result } = await mismatched();
        expect(form(result).customer?.taxIds).toEqual(extra.taxIds);
      });

      it('H5 accepts the store form of the number', async () => {
        const { connector, result, sent } = await open(ALL, { ...OPEN, taxIds: [] });
        const stored = [{ type: 'eu_vat', value: 'DE123456' }];
        connector.orderEdit.update.mockResolvedValue({ status: 'saved', snapshot: { ...AFTER, taxIds: stored } });
        await save(result, 'customer', pick);
        expect(sent()).toEqual([{ ...withoutIds, taxIds: { from: [], to: ids } }]);
        expect(form(result).customer?.taxIds).toEqual(stored);
        expect(form(result).customer).not.toHaveProperty('taxIdsDiffer');
      });

      it.each([
        { name: 'H6 flags old IDs on the new customer', customer: HOMER, differ: true },
        { name: 'H7 keeps old IDs without warning on the old customer', customer: BRENDA, differ: undefined },
      ])('$name after a rejected write and re-read', async ({ customer, differ }) => {
        const { connector, result } = await open(ALL, before);
        connector.orderEdit.update.mockRejectedValue(new Error('net'));
        connector.orderEdit.read.mockResolvedValue({ ...before, customer });
        await act(async () => { await expect(saveOf(result, 'customer')(pick)).rejects.toThrow('net'); });
        await flush();
        expect(connector.orderEdit.read).toHaveBeenCalledTimes(2);
        expect(form(result).customer).toMatchObject({ value: customer, taxIds: old });
        expect(form(result).customer?.taxIdsDiffer).toBe(differ);
      });

      it.each([after, before, AFTER])('H8 refresh drops the warning for matching IDs, another customer or missing IDs', async (snapshot) => {
        const { connector, result } = await mismatched();
        connector.orderEdit.read.mockResolvedValue(snapshot);
        act(() => { result.current.refresh(); });
        await flush();
        expect(form(result).customer).not.toHaveProperty('taxIdsDiffer');
      });

      it('H9 a customer change without IDs forgets the earlier list', async () => {
        const { connector, result } = await mismatched();
        connector.orderEdit.update.mockResolvedValueOnce({ status: 'saved', snapshot: before });
        await save(result, 'customer', { from: HOMER, to: BRENDA });
        expect(form(result).customer).not.toHaveProperty('taxIdsDiffer');
        connector.orderEdit.read.mockResolvedValue(extra);
        act(() => { result.current.refresh(); });
        await flush();
        expect(form(result).customer).not.toHaveProperty('taxIdsDiffer');
      });

      it('H10 a refusal returns the store message without a warning', async () => {
        const { connector, result } = await open(ALL, before);
        connector.orderEdit.update.mockResolvedValue({ status: 'refused', code: 'invalid', message: 'Bad VAT number' });
        expect(await save(result, 'customer', pick)).toEqual({ kind: 'refused', message: 'Bad VAT number' });
        expect(form(result).customer?.taxIds).toEqual(old);
        expect(form(result).customer).not.toHaveProperty('taxIdsDiffer');
      });

      it('H11 another order with the same customer has no warning', async () => {
        const connector = fake();
        connector.orderEdit.read.mockResolvedValueOnce(before).mockResolvedValue(extra);
        connector.orderEdit.update.mockResolvedValue({ status: 'saved', snapshot: extra });
        const { result, rerender } = await mount(connector);
        await save(result, 'customer', pick);
        expect(form(result).customer?.taxIdsDiffer).toBe(true);
        rerender({ connector, context, orderId: '2', order: { ...ORDER, id: '2' }, lock: clear });
        await flush();
        expect(form(result).customer?.value).toEqual(HOMER);
        expect(form(result).customer).not.toHaveProperty('taxIdsDiffer');
      });

      it('H12 a thrown change keeps the warning when the re-read still shows Homer', async () => {
        const { connector, result } = await mismatched();
        connector.orderEdit.update.mockRejectedValueOnce(new Error('net'));
        connector.orderEdit.read.mockResolvedValue(extra);
        await act(async () => { await expect(saveOf(result, 'customer')(next)).rejects.toThrow('net'); });
        await flush();
        expect(form(result).customer).toMatchObject({ value: HOMER, taxIdsDiffer: true });
      });

      it('H13 a refusal keeps the warning for Homer on refresh', async () => {
        const { connector, result } = await mismatched();
        connector.orderEdit.update.mockResolvedValueOnce({ status: 'refused', code: 'invalid' });
        expect(await save(result, 'customer', next)).toEqual({ kind: 'refused' });
        connector.orderEdit.read.mockResolvedValue(extra);
        act(() => { result.current.refresh(); });
        await flush();
        expect(form(result).customer?.taxIdsDiffer).toBe(true);
      });

      it('H14 a conflict still showing Homer keeps his warning', async () => {
        const { connector, result } = await mismatched();
        connector.orderEdit.update.mockResolvedValueOnce({ status: 'conflict', snapshot: extra });
        expect(await save(result, 'customer', next)).toMatchObject({ kind: 'conflict' });
        expect(form(result).customer).toMatchObject({ value: HOMER, taxIdsDiffer: true });
      });

      it('H15 after a thrown save and failed re-read a refresh warns for Marge with the old IDs', async () => {
        const { connector, result } = await mismatched();
        connector.orderEdit.update.mockRejectedValueOnce(new Error('net'));
        connector.orderEdit.read.mockRejectedValueOnce(new Error('net')).mockResolvedValue({ ...extra, customer: marge });
        await act(async () => { await expect(saveOf(result, 'customer')(next)).rejects.toThrow('net'); });
        await flush();
        act(() => { result.current.refresh(); });
        await flush();
        expect(form(result).customer).toMatchObject({ value: marge, taxIds: extra.taxIds, taxIdsDiffer: true });
      });

      it('H16 a refused second pick of Homer restores the first list', async () => {
        const { connector, result } = await mismatched();
        connector.orderEdit.update.mockResolvedValueOnce({ status: 'refused', code: 'invalid' });
        await save(result, 'customer', { from: HOMER, to: { ...HOMER, taxIds: extra.taxIds } });
        connector.orderEdit.read.mockResolvedValue(extra);
        act(() => { result.current.refresh(); });
        await flush();
        expect(form(result).customer?.taxIdsDiffer).toBe(true);
      });

      it.each(['saved', 'already'] as const)('H17 a change to Marge (%s) ends the warning for Homer', async (status) => {
        const { connector, result } = await mismatched();
        connector.orderEdit.update.mockResolvedValueOnce({ status, snapshot: { ...before, customer: marge } });
        expect(await save(result, 'customer', next)).toEqual({ kind: status });
        connector.orderEdit.read.mockResolvedValue(extra);
        act(() => { result.current.refresh(); });
        await flush();
        expect(form(result).customer?.value).toEqual(HOMER);
        expect(form(result).customer).not.toHaveProperty('taxIdsDiffer');
      });

      it('H19 a later pick of the same customer with unknown IDs keeps the warning', async () => {
        const { connector, result, sent } = await mismatched();
        connector.orderEdit.update.mockResolvedValueOnce({ status: 'saved', snapshot: extra });
        await save(result, 'customer', { from: HOMER, to: HOMER });
        expect(sent()[1]).not.toHaveProperty('taxIds');
        expect(form(result).customer).toMatchObject({ value: HOMER, taxIds: extra.taxIds, taxIdsDiffer: true });
      });

      it('H41 a later pick of the same customer with unknown IDs keeps the warning about a missing number', async () => {
        const missing = { ...after, taxIds: [] };
        const { connector, result, sent } = await open(ALL, before);
        connector.orderEdit.update.mockResolvedValue({ status: 'saved', snapshot: missing });
        await save(result, 'customer', { from: BRENDA, to: { ...PICK, taxIds: ids } });
        expect(form(result).customer).toMatchObject({ value: HOMER, taxIds: [], taxIdsDiffer: true });
        await save(result, 'customer', { from: HOMER, to: HOMER });
        expect(sent()[1]).not.toHaveProperty('taxIds');
        expect(form(result).customer).toMatchObject({ value: HOMER, taxIds: [], taxIdsDiffer: true });
      });

      it('H20 a refused pick leaves nothing behind for that customer', async () => {
        const { connector, result } = await mismatched();
        connector.orderEdit.update.mockResolvedValueOnce({ status: 'refused', code: 'invalid' });
        await save(result, 'customer', next);
        connector.orderEdit.read.mockResolvedValue({ ...extra, customer: marge });
        act(() => { result.current.refresh(); });
        await flush();
        expect(form(result).customer?.value).toEqual(marge);
        expect(form(result).customer).not.toHaveProperty('taxIdsDiffer');
      });

      it('H21 a save from the form of an earlier order is not remembered for the order on screen', async () => {
        const { connector, result, rerender } = await open(ALL, before);
        const earlier = saveOf(result, 'customer');
        connector.orderEdit.read.mockResolvedValue({ ...after, taxIds: old });
        rerender({ connector, context, orderId: '2', order: { ...ORDER, id: '2' }, lock: clear });
        await flush();
        await act(async () => { await earlier(pick); });
        act(() => { result.current.refresh(); });
        await flush();
        expect(form(result).customer).toMatchObject({ value: HOMER, taxIds: old });
        expect(form(result).customer).not.toHaveProperty('taxIdsDiffer');
      });

      it('H18 a late refusal cannot restore IDs from the first order on another order', async () => {
        const { connector, result, rerender } = await mismatched();
        const writing = deferred<OrderEditResult>();
        connector.orderEdit.update.mockReturnValueOnce(writing.promise);
        let pendingSave!: Promise<OrderEditSaveOutcome<unknown>>;
        await act(async () => { pendingSave = saveOf(result, 'customer')({ from: HOMER, to: { ...HOMER, taxIds: extra.taxIds } }); });
        connector.orderEdit.read.mockResolvedValue({ ...after, taxIds: old });
        rerender({ connector, context, orderId: '2', order: { ...ORDER, id: '2' }, lock: clear });
        await flush();
        await act(async () => {
          writing.resolve({ status: 'refused', code: 'invalid' });
          expect(await pendingSave).toEqual({ kind: 'refused' });
        });
        act(() => { result.current.refresh(); });
        await flush();
        expect(form(result).customer).toMatchObject({ value: HOMER, taxIds: old });
        expect(form(result).customer).not.toHaveProperty('taxIdsDiffer');
      });

      it('H22 clears stored IDs for a guest without a picked list', async () => {
        const guest = { id: null, label: '' };
        const { connector, result, sent } = await open(ALL, before);
        connector.orderEdit.update.mockResolvedValue({ status: 'saved', snapshot: { ...OPEN, customer: guest, taxIds: [] } });
        await save(result, 'customer', { from: BRENDA, to: guest });
        expect(sent()).toEqual([{ ...base, to: guest, taxIds: { from: old, to: [] } }]);
        expect(form(result).customer).toMatchObject({ value: guest, taxIds: [] });
        expect(form(result).customer).not.toHaveProperty('taxIdsDiffer');
      });

      it('H23 omits unknown IDs without warning when the order has none', async () => {
        const { connector, result, sent } = await open(ALL, { ...OPEN, taxIds: [] });
        connector.orderEdit.update.mockResolvedValue({ status: 'saved', snapshot: { ...AFTER, taxIds: [] } });
        await save(result, 'customer', { from: BRENDA, to: PICK });
        expect(sent()[0]).not.toHaveProperty('taxIds');
        expect(form(result).customer).toMatchObject({ value: HOMER, taxIds: [] });
        expect(form(result).customer).not.toHaveProperty('taxIdsDiffer');
      });

      it('H24 sends an empty list even when the order has no IDs', async () => {
        const { connector, result, sent } = await open(ALL, { ...OPEN, taxIds: [] });
        connector.orderEdit.update.mockResolvedValue({ status: 'saved', snapshot: { ...AFTER, taxIds: [] } });
        await save(result, 'customer', { from: BRENDA, to: { ...PICK, taxIds: [] } });
        expect(sent()).toEqual([{ ...withoutIds, taxIds: { from: [], to: [] } }]);
        expect(form(result).customer).toMatchObject({ value: HOMER, taxIds: [] });
        expect(form(result).customer).not.toHaveProperty('taxIdsDiffer');
      });

      it('H25 warns about an ID the store keeps after a clear', async () => {
        const { connector, result, sent } = await open(ALL, { ...before, taxIds: extra.taxIds });
        connector.orderEdit.update.mockResolvedValue({ status: 'saved', snapshot: { ...AFTER, taxIds: old } });
        await save(result, 'customer', { from: BRENDA, to: { ...PICK, taxIds: [] } });
        expect(sent()).toEqual([{ ...withoutIds, taxIds: { from: extra.taxIds, to: [] } }]);
        expect(form(result).customer).toMatchObject({ value: HOMER, taxIds: old, taxIdsDiffer: true });
      });

      it('H26 picking the same customer with unknown IDs adds no warning', async () => {
        const { connector, result, sent } = await open(ALL, after);
        connector.orderEdit.update.mockResolvedValue({ status: 'saved', snapshot: after });
        await save(result, 'customer', { from: HOMER, to: HOMER });
        expect(sent()[0]).not.toHaveProperty('taxIds');
        expect(form(result).customer).toMatchObject({ value: HOMER, taxIds: ids });
        expect(form(result).customer).not.toHaveProperty('taxIdsDiffer');
      });

      it.each(['refused', 'conflict'] as const)('H27 a pick with unknown IDs (%s) leaves the old customer without a warning', async (status) => {
        const { connector, result, sent } = await open(ALL, before);
        connector.orderEdit.update.mockResolvedValue(status === 'refused' ? { status, code: 'invalid' } : { status, snapshot: before });
        expect(await save(result, 'customer', { from: BRENDA, to: PICK })).toMatchObject({ kind: status });
        expect(sent()[0]).not.toHaveProperty('taxIds');
        expect(form(result).customer).toMatchObject({ value: BRENDA, taxIds: old });
        expect(form(result).customer).not.toHaveProperty('taxIdsDiffer');
        connector.orderEdit.read.mockResolvedValue({ ...AFTER, taxIds: old });
        act(() => { result.current.refresh(); });
        await flush();
        expect(form(result).customer).toMatchObject({ value: HOMER, taxIds: old });
        expect(form(result).customer).not.toHaveProperty('taxIdsDiffer');
      });

      it('H28 an empty list clears the IDs and warning after a pick with unknown IDs', async () => {
        const { connector, result, sent } = await open(ALL, before);
        connector.orderEdit.update.mockResolvedValueOnce({ status: 'saved', snapshot: { ...AFTER, taxIds: old } });
        await save(result, 'customer', { from: BRENDA, to: PICK });
        expect(sent()[0]).not.toHaveProperty('taxIds');
        expect(form(result).customer).toMatchObject({ value: HOMER, taxIds: old, taxIdsDiffer: true });
        connector.orderEdit.update.mockResolvedValueOnce({ status: 'saved', snapshot: { ...AFTER, customer: marge, taxIds: [] } });
        await save(result, 'customer', { from: HOMER, to: { ...marge, taxIds: [] } });
        expect(sent()[1]).toEqual({ field: 'customer', from: HOMER, to: marge, taxIds: { from: old, to: [] } });
        expect(form(result).customer).toMatchObject({ value: marge, taxIds: [] });
        expect(form(result).customer).not.toHaveProperty('taxIdsDiffer');
      });

      it('H29 a refresh with corrected IDs ends the warning after a pick with unknown IDs', async () => {
        const { connector, result } = await open(ALL, before);
        connector.orderEdit.update.mockResolvedValue({ status: 'saved', snapshot: { ...AFTER, taxIds: old } });
        await save(result, 'customer', { from: BRENDA, to: PICK });
        expect(form(result).customer?.taxIdsDiffer).toBe(true);
        connector.orderEdit.read.mockResolvedValue(after);
        act(() => { result.current.refresh(); });
        await flush();
        expect(form(result).customer).toMatchObject({ value: HOMER, taxIds: ids });
        expect(form(result).customer).not.toHaveProperty('taxIdsDiffer');
      });

      it('H30 returning to Brenda with unknown IDs accepts her old number', async () => {
        const { connector, result } = await open(ALL, before);
        connector.orderEdit.update.mockResolvedValueOnce({ status: 'saved', snapshot: { ...AFTER, taxIds: old } });
        await save(result, 'customer', { from: BRENDA, to: PICK });
        expect(form(result).customer?.taxIdsDiffer).toBe(true);
        connector.orderEdit.update.mockResolvedValueOnce({ status: 'saved', snapshot: before });
        await save(result, 'customer', { from: HOMER, to: BRENDA });
        expect(form(result).customer).toMatchObject({ value: BRENDA, taxIds: old });
        expect(form(result).customer).not.toHaveProperty('taxIdsDiffer');
      });

      it('H31 an already answer with new IDs after a pick with unknown IDs has no warning', async () => {
        const { connector, result } = await open(ALL, before);
        connector.orderEdit.update.mockResolvedValue({ status: 'already', snapshot: after });
        expect(await save(result, 'customer', { from: BRENDA, to: PICK })).toEqual({ kind: 'already' });
        expect(form(result).customer).toMatchObject({ value: HOMER, taxIds: ids });
        expect(form(result).customer).not.toHaveProperty('taxIdsDiffer');
      });

      it('H32 a refresh with one of two old numbers still on the order keeps the warning', async () => {
        const both = [...old, { type: 'gb_vat', value: 'GB456' }];
        const { connector, result } = await open(ALL, { ...OPEN, taxIds: both });
        connector.orderEdit.update.mockResolvedValue({ status: 'saved', snapshot: { ...AFTER, taxIds: both } });
        await save(result, 'customer', { from: BRENDA, to: PICK });
        expect(form(result).customer?.taxIdsDiffer).toBe(true);
        connector.orderEdit.read.mockResolvedValue(extra);
        act(() => { result.current.refresh(); });
        await flush();
        expect(form(result).customer).toMatchObject({ value: HOMER, taxIds: extra.taxIds, taxIdsDiffer: true });
      });

      it('H33 a thrown pick with unknown IDs warns when the re-read shows Homer with the old number', async () => {
        const { connector, result } = await open(ALL, before);
        connector.orderEdit.update.mockRejectedValueOnce(new Error('net'));
        connector.orderEdit.read.mockResolvedValue({ ...AFTER, taxIds: old });
        await act(async () => { await expect(saveOf(result, 'customer')({ from: BRENDA, to: PICK })).rejects.toThrow('net'); });
        await flush();
        expect(form(result).customer).toMatchObject({ value: HOMER, taxIds: old, taxIdsDiffer: true });
      });

      it('H34 returning to Homer after Marge still warns about the old number', async () => {
        const { connector, result } = await open(ALL, before);
        connector.orderEdit.update.mockResolvedValue({ status: 'saved', snapshot: { ...AFTER, taxIds: old } });
        await save(result, 'customer', { from: BRENDA, to: PICK });
        expect(form(result).customer).toMatchObject({ value: HOMER, taxIds: old, taxIdsDiffer: true });
        connector.orderEdit.update.mockResolvedValueOnce({ status: 'saved', snapshot: { ...before, customer: marge } });
        await save(result, 'customer', { from: HOMER, to: marge });
        expect(form(result).customer).toMatchObject({ value: marge, taxIds: old, taxIdsDiffer: true });
        await save(result, 'customer', { from: marge, to: HOMER });
        expect(form(result).customer).toMatchObject({ value: HOMER, taxIds: old, taxIdsDiffer: true });
      });

      it('H35 returning to Homer with unknown IDs warns only about the extra number', async () => {
        const { connector, result } = await mismatched();
        connector.orderEdit.update.mockResolvedValueOnce({ status: 'saved', snapshot: { ...extra, customer: marge } });
        await save(result, 'customer', { from: HOMER, to: marge });
        expect(form(result).customer).toMatchObject({ value: marge, taxIds: extra.taxIds, taxIdsDiffer: true });
        await save(result, 'customer', { from: marge, to: HOMER });
        expect(form(result).customer).toMatchObject({ value: HOMER, taxIds: extra.taxIds, taxIdsDiffer: true });
        connector.orderEdit.read.mockResolvedValue(after);
        act(() => { result.current.refresh(); });
        await flush();
        expect(form(result).customer).toMatchObject({ value: HOMER, taxIds: ids });
        expect(form(result).customer).not.toHaveProperty('taxIdsDiffer');
      });

      it('H36 IDs learned for Brenda on one order do not silence a warning on another', async () => {
        const { connector, result, rerender } = await open(ALL, before);
        connector.orderEdit.update.mockResolvedValueOnce({ status: 'saved', snapshot: { ...AFTER, taxIds: old } });
        await save(result, 'customer', { from: BRENDA, to: PICK });
        connector.orderEdit.read.mockResolvedValue({ ...AFTER, taxIds: old });
        rerender({ connector, context, orderId: '2', order: { ...ORDER, id: '2' }, lock: clear });
        await flush();
        expect(form(result).customer).toMatchObject({ value: HOMER, taxIds: old });
        connector.orderEdit.update.mockResolvedValueOnce({ status: 'saved', snapshot: before });
        await save(result, 'customer', { from: HOMER, to: BRENDA });
        expect(form(result).customer).toMatchObject({ value: BRENDA, taxIds: old, taxIdsDiffer: true });
      });

      it('H37 a number added at the store warns for Homer but not on returning to Brenda', async () => {
        const { connector, result } = await open(ALL, { ...OPEN, taxIds: [] });
        connector.orderEdit.update.mockResolvedValueOnce({ status: 'saved', snapshot: { ...AFTER, taxIds: old } });
        await save(result, 'customer', { from: BRENDA, to: PICK });
        expect(form(result).customer).toMatchObject({ value: HOMER, taxIds: old, taxIdsDiffer: true });
        connector.orderEdit.update.mockResolvedValueOnce({ status: 'saved', snapshot: before });
        await save(result, 'customer', { from: HOMER, to: BRENDA });
        expect(form(result).customer).toMatchObject({ value: BRENDA, taxIds: old });
        expect(form(result).customer).not.toHaveProperty('taxIdsDiffer');
      });

      it('H38 a number corrected at the store warns for Marge but not on returning to Homer', async () => {
        const { connector, result } = await open(ALL, before);
        connector.orderEdit.update.mockResolvedValueOnce({ status: 'saved', snapshot: { ...AFTER, taxIds: old } });
        await save(result, 'customer', { from: BRENDA, to: PICK });
        expect(form(result).customer).toMatchObject({ value: HOMER, taxIds: old, taxIdsDiffer: true });
        connector.orderEdit.update.mockResolvedValueOnce({ status: 'saved', snapshot: { ...after, customer: marge } });
        await save(result, 'customer', { from: HOMER, to: marge });
        expect(form(result).customer).toMatchObject({ value: marge, taxIds: ids, taxIdsDiffer: true });
        connector.orderEdit.update.mockResolvedValueOnce({ status: 'saved', snapshot: after });
        await save(result, 'customer', { from: marge, to: HOMER });
        expect(form(result).customer).toMatchObject({ value: HOMER, taxIds: ids });
        expect(form(result).customer).not.toHaveProperty('taxIdsDiffer');
      });

      it('H39 a saved answer without IDs still warns when a refresh shows Homer with the old number', async () => {
        const { connector, result } = await open(ALL, before);
        await save(result, 'customer', { from: BRENDA, to: PICK });
        connector.orderEdit.read.mockResolvedValue({ ...AFTER, taxIds: old });
        act(() => { result.current.refresh(); });
        await flush();
        expect(form(result).customer).toMatchObject({ value: HOMER, taxIds: old, taxIdsDiffer: true });
      });

      it('H40 returning to Brenda with unknown IDs warns about the number saved for Homer', async () => {
        const { connector, result } = await open(ALL, before);
        connector.orderEdit.update.mockResolvedValueOnce({ status: 'saved', snapshot: after });
        await save(result, 'customer', pick);
        expect(form(result).customer).toMatchObject({ value: HOMER, taxIds: ids });
        connector.orderEdit.update.mockResolvedValueOnce({ status: 'saved', snapshot: { ...before, taxIds: ids } });
        await save(result, 'customer', { from: HOMER, to: BRENDA });
        expect(form(result).customer).toMatchObject({ value: BRENDA, taxIds: ids, taxIdsDiffer: true });
      });
    });

    // toStrictEqual: an unsent address must not be a key at all, not even one holding undefined.
    it('A1 sends the customer and both addresses in one call, each from the snapshot', async () => {
      const { result, sent } = await open();
      expect(await save(result, 'customer', { from: BRENDA, to: PICK })).toEqual({ kind: 'saved' });
      expect(sent()).toStrictEqual([{ ...base, billingAddress: billing, shippingAddress: shipping }]);
    });

    it.each([['absent', HOMER], ['undefined', { ...HOMER, billingAddress: undefined, shippingAddress: undefined }]])(
      'A2 a pick with %s addresses sends the customer only', async (_name, to) => {
        const { result, sent } = await open();
        await save(result, 'customer', { from: BRENDA, to });
        expect(sent()).toStrictEqual([base]);
        expect(Object.keys(sent()[0])).toEqual(['field', 'from', 'to']);
      });

    it('A3 an address the connector does not list is not sent', async () => {
      const { result, sent } = await open(['customer', 'billingAddress']);
      await save(result, 'customer', { from: BRENDA, to: PICK });
      expect(sent()).toStrictEqual([{ ...base, billingAddress: billing }]);
      expect(sent()[0]).not.toHaveProperty('shippingAddress');
    });

    it('A3 billing that is not listed does not hold shipping back', async () => {
      const { result, sent } = await open(['customer', 'shippingAddress']);
      await save(result, 'customer', { from: BRENDA, to: PICK });
      expect(sent()).toStrictEqual([{ ...base, shippingAddress: shipping }]);
    });

    it('A4 billing that cannot be written does not hold shipping back', async () => {
      const { billingAddress: _billing, ...rest } = OPEN;
      const { result, sent } = await open(ALL, rest);
      await save(result, 'customer', { from: BRENDA, to: PICK });
      expect(sent()).toStrictEqual([{ ...base, shippingAddress: shipping }]);
    });

    it.each<[string, OrderEditSnapshot['readOnly']]>([
      ['read-only', { shippingAddress: { value: STORED_SHIPPING, reason: 'Shipped' } }], ['absent', undefined],
    ])('A4 an address that is %s in the snapshot is not sent', async (_name, readOnly) => {
      const { shippingAddress: _shipping, ...rest } = OPEN;
      const { result, sent } = await open(ALL, { ...rest, readOnly });
      await save(result, 'customer', { from: BRENDA, to: PICK });
      expect(sent()).toStrictEqual([{ ...base, billingAddress: billing }]);
      expect(sent()[0]).not.toHaveProperty('shippingAddress');
    });

    it("A5 shipping's email is not sent, billing's is, and the pick is not changed", async () => {
      const { result, sent } = await open();
      const pick = { ...PICK, shippingAddress: { ...SHIPPING, email: 'homer@example.com' } };
      const before = structuredClone(pick);
      await save(result, 'customer', { from: BRENDA, to: pick });
      expect(sent()).toStrictEqual([{ ...base, billingAddress: billing, shippingAddress: shipping }]);
      expect(pick).toStrictEqual(before);
    });

    it('A6 a guest with empty addresses clears both', async () => {
      const { result, sent } = await open();
      const guest = { id: null, label: '' };
      await save(result, 'customer', { from: BRENDA, to: { ...guest, billingAddress: {}, shippingAddress: {} } });
      expect(sent()).toStrictEqual([{
        ...base, to: guest, billingAddress: { from: STORED_BILLING, to: {} }, shippingAddress: { from: STORED_SHIPPING, to: {} },
      }]);
    });

    it('A7 only billing given: only billing is sent', async () => {
      const { result, sent } = await open();
      await save(result, 'customer', { from: BRENDA, to: { ...HOMER, billingAddress: BILLING } });
      expect(sent()).toStrictEqual([{ ...base, billingAddress: billing }]);
      expect(sent()[0]).not.toHaveProperty('shippingAddress');
    });

    it('A7 only shipping given: only shipping is sent', async () => {
      const { result, sent } = await open();
      await save(result, 'customer', { from: BRENDA, to: { ...HOMER, shippingAddress: SHIPPING } });
      expect(sent()).toStrictEqual([{ ...base, shippingAddress: shipping }]);
    });

    it("A8 a second save sends the bare customer and the first answer's addresses as from", async () => {
      const { connector, result, sent } = await open();
      const stored = { billingAddress: { ...BILLING, city: 'SHELBYVILLE' }, shippingAddress: { ...SHIPPING, city: 'CAPITAL CITY' } };
      connector.orderEdit.update.mockResolvedValueOnce({ status: 'saved', snapshot: { ...AFTER, ...stored } });
      await save(result, 'customer', { from: BRENDA, to: PICK });
      const next = { id: '14', label: 'Marge', billingAddress: { city: 'Cypress Creek' }, shippingAddress: { city: 'Brockway' } };
      await save(result, 'customer', { from: PICK, to: next });
      expect(sent()[1]).toStrictEqual({
        field: 'customer', from: HOMER, to: { id: '14', label: 'Marge' },
        billingAddress: { from: stored.billingAddress, to: next.billingAddress },
        shippingAddress: { from: stored.shippingAddress, to: next.shippingAddress },
      });
    });

    it("A9 a conflict on an address gives the store's bare customer, and the next save starts from the new address", async () => {
      const { connector, result, sent } = await open();
      const moved = { ...STORED_BILLING, city: 'Moved by the office' };
      connector.orderEdit.update.mockResolvedValueOnce({ status: 'conflict', snapshot: { ...OPEN, billingAddress: moved } });
      expect(await save(result, 'customer', { from: BRENDA, to: PICK })).toStrictEqual({ kind: 'conflict', fresh: BRENDA });
      await save(result, 'customer', { from: BRENDA, to: PICK });
      expect(sent()[1]).toStrictEqual({ ...base, billingAddress: { from: moved, to: BILLING }, shippingAddress: shipping });
    });

    it('A9 a conflict whose snapshot has no customer hands back the bare from', async () => {
      const { connector, result } = await open();
      const { customer: _customer, ...rest } = OPEN;
      connector.orderEdit.update.mockResolvedValueOnce({ status: 'conflict', snapshot: rest });
      expect(await save(result, 'customer', { from: PICK, to: BRENDA })).toStrictEqual({ kind: 'conflict', fresh: HOMER });
    });

    it('A10 a refusal carries its message and sends nothing else', async () => {
      const { connector, result, sent } = await open();
      connector.orderEdit.update.mockResolvedValueOnce({ status: 'refused', code: 'invalid', message: 'No' });
      expect(await save(result, 'customer', { from: BRENDA, to: PICK })).toStrictEqual({ kind: 'refused', message: 'No' });
      await flush();
      expect(sent()).toHaveLength(1);
      expect(connector.orderEdit.read).toHaveBeenCalledTimes(1);
      expect(connector.getOrders).not.toHaveBeenCalled();
    });

    it('A11 after a rejected update the retry starts from the re-read addresses', async () => {
      const { connector, result, sent } = await open();
      const reread = { billingAddress: { city: 'Re-read billing' }, shippingAddress: { city: 'Re-read shipping' } };
      connector.orderEdit.update.mockRejectedValueOnce(new Error('net'));
      connector.orderEdit.read.mockResolvedValue({ ...OPEN, ...reread });
      await act(async () => { await expect(saveOf(result, 'customer')({ from: BRENDA, to: PICK })).rejects.toThrow('net'); });
      await flush();
      expect(connector.orderEdit.read).toHaveBeenCalledTimes(2);
      await save(result, 'customer', { from: BRENDA, to: PICK });
      expect(sent()[1]).toStrictEqual({
        ...base, billingAddress: { from: reread.billingAddress, to: BILLING }, shippingAddress: { from: reread.shippingAddress, to: SHIPPING },
      });
    });

    it.each<OrderEditField>(['billingAddress', 'shippingAddress'])('A12 a %s row save sends from and to as given', async (field) => {
      const { result, sent } = await open();
      const change = { from: OPEN[field], to: { city: 'Shelbyville', email: 'kept@example.com' } };
      await save(result, field, change);
      expect(sent()).toStrictEqual([{ field, ...change }]);
      expect((sent()[0] as { to: unknown }).to).toBe(change.to);
    });
  });
});
