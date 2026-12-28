import type { ReactNode } from 'react';
import { act, cleanup, renderHook, waitFor, type RenderHookResult } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRxDatabase, type RxDatabase } from 'rxdb';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import { createOrderBuilder, orderDraftSchema, writeOrderDraft, type Payment } from '../order';
import { addPosOrderCollection, finalizeOrder, uuidv7, type PosOrder } from '../pos-order';
import { ensureRegister } from '../register/register-document';
import { cashMovementSchema, closureSchema, registerSessionCreator, type CashMovement } from '../register/schemas';
import { closeSession, openSession, RegisterMovementStrandedError, RegisterSessionClosedError, RegisterSessionRequiredError, startCounting, writeClosure } from '../register/session-store';
import { useRegisterSession, type UseRegisterSessionOptions } from '../register/use-register-session';
import { taxProviderProps } from '../store-settings';
import { createTaxContext, TaxProvider } from '../tax';
import { finishedCopies, lateTaken, paymentMadeFrom, resumedSales, seenFinished } from './mounted-sales';
import {
  EARLIER_CASH_ALREADY_RETURNED, EARLIER_CASH_NEEDS_RECORD, EARLIER_CASH_NO_SESSION, EARLIER_CASH_NOT_RECORDED, EARLIER_CASH_NOT_SET_UP,
  EARLIER_CASH_CLOSING, EARLIER_CASH_UNPROVEN, EARLIER_CASH_SALE_FINISHED, EARLIER_CASH_SETTLE_ONLY,
  enteredNotCompleted, SALE_FINISHED_ELSEWHERE, SALE_FINISHED_ELSEWHERE_NOT_TAKEN, SALE_FINISHED_ELSEWHERE_OPEN, SALE_FINISHED_ELSEWHERE_PAID,
  EARLIER_CASH_STILL_OPEN, EARLIER_CASH_UNKNOWN_SESSION, SALE_SAVING, useSale, VOID_LATER_CASH_FIRST, type EarlierCash,
} from './use-sale';

const registerId = 'register', storeKey = 'store', at = '2026-12-17T10:00:00.000Z';
const settings = { currency: 'EUR', pricesIncludeTax: false, taxRatesPpm: { default: 0 } };
const rounding = { incrementMinor: 10, mode: 'nearest' } as const;
const cash = { method: 'cash', amountMinor: 400, status: 'captured' } as const;
let db: RxDatabase, a: string, actions: EarlierCash;
let register: RenderHookResult<ReturnType<typeof useRegisterSession>, Partial<UseRegisterSessionOptions>>;
const open = async () => (await openSession(db.register_sessions, {
  registerId, storeKey, expectedFloatMinor: 10000, countedFloatMinor: 10000, openedBy: '7', businessDay: { year: 2026, month: 9, day: 16 },
})).id;
const movements = async (): Promise<CashMovement[]> => db.cash_movements.find().exec();
async function close(id: string, liveLegs: Payment[] = [], currency = 'EUR', orders: PosOrder[] = []) {
  const session = await closeSession(db.register_sessions, id, { counted: { cash: 10000 } });
  return writeClosure({ closures: db.closures, register: db.register_sessions, storeKey, session, counted: 10000, otherTenders: {},
    movements: await movements(), orders, drafts: await db.pos_drafts.find().exec(), liveLegs, currency, softwareVersion: '1.0.0' });
}
const session = (id: string) => ({ id, sessions: db.register_sessions });
beforeEach(async () => {
  db = await createRxDatabase({ name: 'earlier' + uuidv7().replaceAll('-', ''), multiInstance: false,
    storage: wrappedValidateAjvStorage({ storage: getRxStorageMemory() }) });
  await db.addCollections({ register_sessions: registerSessionCreator(), cash_movements: { schema: cashMovementSchema },
    closures: { schema: closureSchema }, pos_drafts: { schema: orderDraftSchema } });
  await addPosOrderCollection(db);
  await ensureRegister(db.register_sessions, 'web');
  a = await open();
  register = renderHook((overrides: Partial<UseRegisterSessionOptions>) => useRegisterSession({
    sessions: db.register_sessions, movements: db.cash_movements, closures: db.closures, orders: db.pos_orders,
    register: db.register_sessions, storeKey, registerId, enabled: true, actor: { id: '7', name: 'Pat' },
    timezone: 'UTC', softwareVersion: '1.0.0', tenderInProgress: false, drafts: null, liveSale: null, ...overrides,
  }), { initialProps: {} });
  actions = register.result.current.actions;
});
afterEach(async () => { cleanup(); await db.remove(); });

type Props = { id?: string; earlierCash?: EarlierCash; loseAnswer?: boolean; deferOrders?: boolean };
function mount(initialProps: Props, currency = 'EUR', withoutOrders = false) {
  const pricing = { ...settings, currency };
  const hook = renderHook(({ id, earlierCash, loseAnswer, deferOrders }: Props) => useSale(pricing, {
    registerId, cashierRef: 'cashier@store.test', capabilities: { orderCreate: 12, cashRounding: true },
    session: id ? session(id) : undefined, earlierCash, drafts: db.pos_drafts, orders: withoutOrders || deferOrders ? undefined : db.pos_orders, autosave: false,
    onSaleCompleted: async (order: PosOrder) => { await db.pos_orders.insert(order); if (loseAnswer) throw new Error('answer lost'); },
  }), { initialProps, wrapper: ({ children }: { children: ReactNode }) => <TaxProvider {...taxProviderProps(pricing)}>{children}</TaxProvider> });
  const sale = () => hook.result.current;
  const line = (priceMinor = 400) => act(() => sale().addCustomLine({ name: 'Item', priceMinor, taxStatus: 'none' }));
  const pay = (amountMinor = 400) => act(() => sale().addTender({ ...cash, amountMinor }));
  const resume = async (id: string) => {
    expect(await act(() => sale().resume(id))).toBeNull();
    if (initialProps.deferOrders) hook.rerender({ ...initialProps, deferOrders: false });
  };
  return { ...hook, sale, line, pay, resume };
}

async function parked(earlierCash: EarlierCash | null = actions, amount = 400, currency = 'EUR') {
  const hook = mount({ id: a, earlierCash: earlierCash ?? undefined }, currency);
  const { sale, line, pay, resume } = hook;
  await line();
  const id = (await pay(amount))!, orderId = sale().order.id;
  expect(await act(() => sale().park())).toBeNull();
  const first = await act(() => close(a, [], currency));
  const b = await act(open);
  hook.rerender({ id: b, earlierCash: earlierCash ?? undefined });
  await resume(orderId);
  return { ...hook, id, orderId, first, b, cancel: () => act(() => sale().voidEarlierCash(id)) };
}

it('A1 records the parked cash in B before voiding', async () => {
  const { sale, id, orderId, b, cancel } = await parked();
  expect(sale().isEarlierCash(id)).toBe(true);
  expect(sale().voidRefusal(id)).toBe('earlier_session');
  expect(await cancel()).toBe(true);
  expect(await movements()).toMatchObject([{ type: 'paid_out', session_id: b, amountMinor: 400, reason: `Cash given back, sale ${orderId}` }]);
  expect(sale().order.payments).toMatchObject([{ id, status: 'voided' }]);
});

it('F9 cancelling twice on a parked copy keeps the cash held by its finished order', async () => {
  const { sale, line, pay, rerender, resume } = mount({ id: a, earlierCash: actions });
  await line();
  const id = (await pay())!;
  const order = { ...finalizeOrder(sale().order, { registerId, capabilities: { orderCreate: 12 } }), sessionId: a };
  expect(order.payments).toMatchObject([{ id, sessionId: a }]);
  await act(() => db.pos_orders.insert(order));
  expect(await act(() => sale().park())).toBeNull();
  const first = await act(() => close(a, [], 'EUR', [order]));
  expect(first.breakdowns.held_payments).toEqual([]);
  const next = { id: await act(open), earlierCash: actions };
  rerender({ ...next, deferOrders: true });
  await resume(order.saleId!);
  rerender(next);
  for (let press = 0; press < 2; press++) {
    expect(await act(() => sale().voidEarlierCash(id))).toBe(false);
    expect(sale().error).toBe(EARLIER_CASH_SALE_FINISHED);
    expect(sale().order.payments).toMatchObject([{ id, status: 'captured' }]);
    expect(await movements()).toEqual([]);
  }
});

it('G9 cancelling a parked copy keeps cash given a new id by finalizeOrder', async () => {
  const id = '1798156818096-7';
  const builder = createOrderBuilder({ currency: 'EUR', taxContext: createTaxContext(taxProviderProps(settings)) });
  builder.addLine({ custom: true, productId: 'custom:item', name: 'Item', taxStatus: 'none', unitPrice: { amount: 400, currency: 'EUR' } });
  builder.addPayment({ ...cash, id, takenAt: at, sessionId: a });
  const draft = builder.getSnapshot();
  await act(() => writeOrderDraft(db.pos_drafts, draft));
  const order = { ...finalizeOrder(draft, { registerId, capabilities: { orderCreate: 12 } }), sessionId: a };
  expect(order.payments[0].id).not.toBe(id);
  expect(order.payments).toMatchObject([{ method: 'cash', takenAt: at, sessionId: a }]);
  await act(() => db.pos_orders.insert(order));
  const first = await act(() => close(a, [], 'EUR', [order]));
  expect(first.breakdowns.held_payments).toEqual([]);
  const { sale, resume } = mount({ id: await act(open), earlierCash: actions, deferOrders: true });
  await resume(draft.id);
  for (let press = 0; press < 2; press++) {
    expect(await act(() => sale().voidEarlierCash(id))).toBe(false);
    expect(sale().error).toBe("This sale was already finished, and its order holds this payment, so nothing was cancelled, and this copy can't be completed. To give the cash back, refund the order.");
    expect(sale().order.payments).toMatchObject([{ id, status: 'captured' }]);
    expect(await movements()).toEqual([]);
  }
});

describe('a draft whose cash a finished order holds', () => {
  let builder: ReturnType<typeof createOrderBuilder>, id: string, saleId: string, order: PosOrder, b: string;
  beforeEach(async () => {
    builder = createOrderBuilder({ currency: 'EUR', taxContext: createTaxContext(taxProviderProps(settings)) });
    builder.addLine({ custom: true, productId: 'custom:item', name: 'Item', taxStatus: 'none', unitPrice: { amount: 400, currency: 'EUR' } });
    id = builder.addPayment({ ...cash, id: uuidv7(), takenAt: at, sessionId: a });
    const draft = builder.getSnapshot();
    saleId = draft.id;
    order = { ...finalizeOrder(draft, { registerId, capabilities: { orderCreate: 12 } }), sessionId: a };
    await act(() => db.pos_orders.insert(order));
    await act(() => writeOrderDraft(db.pos_drafts, draft));
    await act(() => close(a, [], 'EUR', [order]));
    b = await act(open);
  });

  const saved = async () => JSON.parse((await db.pos_drafts.findOne(saleId).exec()).data);
  function restart() {
    finishedCopies.clear();
    lateTaken.clear();
    paymentMadeFrom.clear();
    resumedSales.clear();
    seenFinished.clear();
    return mount({ id: b, earlierCash: actions }, 'EUR', true);
  }

  it.each(['M1', 'M3'])('%s the register mark survives restart without orders, including after parking', async row => {
    const first = mount({ id: b, earlierCash: actions }, 'EUR', true);
    await first.resume(saleId);
    if (row === 'M1') await act(() => writeOrderDraft(db.pos_drafts, first.sale().order));
    expect(await act(() => first.sale().voidEarlierCash(id))).toBe(false);
    expect(first.sale().error).toBe(EARLIER_CASH_SALE_FINISHED);
    if (row === 'M3') expect(await act(() => first.sale().park())).toBeNull();
    first.unmount();
    expect(await saved()).toMatchObject({ finishedCopy: true, id: saleId, payments: [{ id }] });
    const next = restart();
    await next.resume(saleId);
    expect(next.sale().error).toBeNull();
    await act(() => next.sale().complete());
    expect(next.sale().error).toBe(EARLIER_CASH_SALE_FINISHED);
    expect(next.sale().order.id).toBe(saleId);
    expect(await db.pos_orders.count().exec()).toBe(1);
  });

  it('M2 a register answer after unmount marks the saved draft before the move ends', async () => {
    const { earlierCash, release } = delayed();
    const first = mount({ id: b, earlierCash }, 'EUR', true);
    await first.resume(saleId);
    await act(() => writeOrderDraft(db.pos_drafts, first.sale().order));
    const before = await saved();
    let answer!: Promise<boolean>;
    act(() => { answer = first.sale().voidEarlierCash(id); });
    first.unmount();
    await act(async () => { release(); expect(await answer).toBe(false); });
    expect(await saved()).toEqual({ ...before, finishedCopy: true });
    const next = restart();
    await next.resume(saleId);
    await act(() => next.sale().complete());
    expect(next.sale().error).toBe(EARLIER_CASH_SALE_FINISHED);
  });

  it('M5 a failed mark write keeps the register answer and sentence', async () => {
    const { sale, resume } = mount({ id: b, earlierCash: actions }, 'EUR', true);
    await resume(saleId);
    await act(() => writeOrderDraft(db.pos_drafts, sale().order));
    const doc = await db.pos_drafts.findOne(saleId).exec();
    const write = vi.spyOn(doc, 'incrementalModify').mockRejectedValueOnce(new Error('disk'));
    expect(await act(() => sale().voidEarlierCash(id))).toBe(false);
    expect(write).toHaveBeenCalledOnce();
    expect(sale().error).toBe(EARLIER_CASH_SALE_FINISHED);
    expect(await saved()).not.toHaveProperty('finishedCopy');
  });

  it('H1 complete clears the copy and its draft without a second order or a movement', async () => {
    const { sale, resume } = mount({ id: b, earlierCash: actions, deferOrders: true });
    await resume(saleId);
    await act(() => writeOrderDraft(db.pos_drafts, sale().order));
    expect(await act(() => sale().voidEarlierCash(id))).toBe(false);
    await act(() => sale().complete());
    expect(await db.pos_orders.find().exec()).toMatchObject([{ id: order.id }]);
    expect(sale().order.id).not.toBe(saleId);
    expect(sale().order).toMatchObject({ lineItems: [], payments: [] });
    expect(sale().stage.kind).toBe('cart');
    expect(await db.pos_drafts.findOne(saleId).exec()).toBeNull();
    expect(sale().error).toBe(SALE_FINISHED_ELSEWHERE);
    expect(await movements()).toEqual([]);
  });

  it('H2 the refusal alone shows which payment the finished order holds', async () => {
    const { sale, resume } = mount({ id: b, earlierCash: actions, deferOrders: true });
    await resume(saleId);
    expect(await act(() => sale().voidEarlierCash(id))).toBe(false);
    await waitFor(() => expect(sale().finishedElsewhere).toBe(SALE_FINISHED_ELSEWHERE_OPEN));
    expect(sale().heldElsewhere).toEqual([id]);
  });

  it('H3 parking and resuming clears the copy after the refusal', async () => {
    const { sale, resume } = mount({ id: b, earlierCash: actions, deferOrders: true });
    await resume(saleId);
    act(() => sale().startTender('cash'));
    expect(await act(() => sale().voidEarlierCash(id))).toBe(false);
    act(() => sale().cancelTender());
    expect(await act(() => sale().park())).toBeNull();
    expect(await act(() => sale().resume(saleId))).toBe(SALE_FINISHED_ELSEWHERE);
    expect(await db.pos_drafts.findOne(saleId).exec()).toBeNull();
    expect(await db.pos_orders.find().exec()).toMatchObject([{ id: order.id }]);
  });

  it('H4 complete keeps both payments when only the earlier cash belongs to the order', async () => {
    builder.addLine({ custom: true, productId: 'custom:extra', name: 'Extra', taxStatus: 'none', unitPrice: { amount: 100, currency: 'EUR' } });
    const extra = builder.addPayment({ ...cash, id: uuidv7(), amountMinor: 100, sessionId: b, takenAt: '2026-12-17T11:00:00.000Z' });
    await act(() => writeOrderDraft(db.pos_drafts, builder.getSnapshot()));
    const { sale, resume } = mount({ id: b, earlierCash: actions });
    await resume(saleId);
    expect(await act(() => sale().voidEarlierCash(id))).toBe(false);
    await act(() => sale().complete());
    expect(await db.pos_orders.find().exec()).toMatchObject([{ id: order.id }]);
    expect(sale().order).toMatchObject({ id: saleId, totalMinor: 500, payments: [{ id, status: 'captured' }, { id: extra, status: 'captured' }] });
    expect(sale().error).toBe(SALE_FINISHED_ELSEWHERE_PAID);
    await waitFor(() => expect(sale().heldElsewhere).toEqual([id]));
  });

  it('H5 complete without orders refuses and leaves the copy open', async () => {
    const { sale, resume } = mount({ id: b, earlierCash: actions }, 'EUR', true);
    await resume(saleId);
    expect(await act(() => sale().voidEarlierCash(id))).toBe(false);
    // Another message first, so the last line sees the one complete() sets.
    expect(await act(() => sale().voidTender(id))).toBe(false);
    expect(sale().error).not.toBe(EARLIER_CASH_SALE_FINISHED);
    await act(() => sale().complete());
    expect(await db.pos_orders.find().exec()).toMatchObject([{ id: order.id }]);
    expect(sale().order).toMatchObject({ id: saleId, payments: [{ id, status: 'captured' }] });
    expect(sale().error).toBe(EARLIER_CASH_SALE_FINISHED);
    expect(sale().saving).toBe(false);
  });

  it('H6 a new hook knows the register answered after unmount', async () => {
    const { earlierCash, release } = delayed();
    const { sale, resume, unmount } = mount({ id: b, earlierCash, deferOrders: true });
    await resume(saleId);
    await act(() => writeOrderDraft(db.pos_drafts, sale().order));
    let answer!: Promise<boolean>;
    act(() => { answer = sale().voidEarlierCash(id); });
    unmount();
    await act(async () => { release(); expect(await answer).toBe(false); });
    const restored = mount({ id: b, earlierCash: actions });
    expect(await act(() => restored.sale().resume(saleId))).toBe(SALE_FINISHED_ELSEWHERE);
    expect(await db.pos_orders.find().exec()).toMatchObject([{ id: order.id }]);
  });
});

describe('a pre-filled payment on a copy marked by the register', () => {
  async function copy(method: 'external' | 'cash', scenario: 'same run' | 'finalize' | 'restart' | 'lost answer' | 'older draft' = 'same run') {
    const builder = createOrderBuilder({ currency: 'EUR', taxContext: createTaxContext(taxProviderProps(settings)) });
    builder.addLine({ custom: true, productId: 'custom:item', name: 'Item', taxStatus: 'none', unitPrice: { amount: 500, currency: 'EUR' } });
    const id = builder.addPayment({ ...cash, amountMinor: 100, id: uuidv7(), takenAt: at, sessionId: a });
    const draft = builder.getSnapshot();
    await act(() => writeOrderDraft(db.pos_drafts, draft));
    const first = mount({ id: a, loseAnswer: scenario === 'lost answer' });
    await first.resume(draft.id);
    if (scenario === 'finalize') await act(() => first.sale().addTender({ method, amountMinor: 400 }));
    else act(() => first.sale().setTender({ method, amountMinor: method === 'cash' ? 500 : 400 }));
    const filled = first.sale().order;
    if (scenario === 'finalize') {
      await act(() => db.pos_orders.insert({ ...finalizeOrder(filled, { registerId, capabilities: { orderCreate: 12 } }), sessionId: a }));
    } else {
      await act(() => first.sale().complete());
      if (scenario === 'lost answer') expect(first.sale().error).toContain('answer lost');
      else expect(first.sale().stage.kind).toBe('receipt');
    }
    const order: PosOrder = (await db.pos_orders.findOne().exec()).toJSON();
    expect(order.payments).toMatchObject([{ id }, { method, amountMinor: 400, ...(method === 'cash' ? { tenderedMinor: 500 } : {}) }]);
    first.unmount();
    if (scenario === 'restart' || scenario === 'older draft') { paymentMadeFrom.clear(); }
    if (scenario === 'older draft') builder.addPayment({ method, amountMinor: 400, status: 'captured' });
    await act(() => writeOrderDraft(db.pos_drafts, scenario === 'lost answer' ? filled : builder.getSnapshot()));
    await act(() => close(a, [], 'EUR', [order]));
    const next = { id: await act(open), earlierCash: actions };
    const { sale, resume, rerender } = mount({ ...next, deferOrders: true });
    expect(await act(() => sale().resume(draft.id))).toBeNull();
    /** The till reads the stored order only now: from here on the copy takes no new payment (#3442). */
    const ordersRead = () => rerender(next);
    const mark = async () => {
      expect(await act(() => sale().voidEarlierCash(id))).toBe(false);
      expect(sale().error).toBe(EARLIER_CASH_SALE_FINISHED);
    };
    return { sale, resume, ordersRead, mark, id, saleId: draft.id, order, filled };
  }

  it.each([
    ['R1 card', 'external', 400, 'same run', false],
    ['R1 card when the order was finalized outside the hook', 'external', 400, 'finalize', false],
    ['R2 cash equal to the net payment', 'cash', 400, 'same run', false],
    ['R2 cash equal to the tendered amount', 'cash', 500, 'same run', false],
    ['R4 card after an app restart', 'external', 400, 'restart', false],
    ['R5 card entered before marking', 'external', 400, 'same run', true],
  ] as const)('%s stays on the copy to give back', async (_name, method, amountMinor, scenario, beforeMark) => {
    const { sale, ordersRead, mark, id, saleId, order } = await copy(method, scenario);
    if (!beforeMark) await mark();
    if (method === 'external') act(() => sale().startTender(method));
    else act(() => sale().setTender({ method, amountMinor }));
    if (beforeMark) await mark();
    ordersRead();
    const payment = sale().order.payments[1];
    expect(payment).toMatchObject({ method, amountMinor });
    expect(payment.id).not.toBe(order.payments[1].id);
    await act(() => sale().complete());
    expect(sale().error).toBe(SALE_FINISHED_ELSEWHERE_PAID);
    expect(sale().order).toMatchObject({ id: saleId, payments: [{ id }, payment] });
    await waitFor(() => expect(sale().heldElsewhere).toEqual([id]));
    expect(await db.pos_orders.find().exec()).toMatchObject([{ id: order.id }]);
  });

  it('R3 voiding the extra card lets Complete clear the copy', async () => {
    const { sale, ordersRead, mark, saleId } = await copy('external');
    await mark();
    act(() => sale().startTender('external'));
    ordersRead();
    await act(() => sale().complete());
    expect(sale().error).toBe(SALE_FINISHED_ELSEWHERE_PAID);
    expect(await act(() => sale().voidTender(sale().order.payments[1].id))).toBe(true);
    await act(() => sale().complete());
    expect(sale().error).toBe(SALE_FINISHED_ELSEWHERE);
    expect(sale().order.id).not.toBe(saleId);
    expect(await db.pos_orders.count().exec()).toBe(1);
  });

  it('FER F8 once the marked copy is known to be finished, it takes no payment', async () => {
    const { sale, ordersRead, mark, id } = await copy('cash');
    ordersRead();
    expect(sale().finishedElsewhere).toBeNull();
    await mark();
    await waitFor(() => expect(sale().finishedElsewhere).toBe(SALE_FINISHED_ELSEWHERE_OPEN));
    for (const method of ['cash', 'external'] as const) for (const take of ['addTender', 'setTender'] as const) {
      act(() => sale().setTender(null)); // clears the sentence of the turn before
      act(() => { expect(sale()[take]({ method, amountMinor: 400 }) ?? null).toBeNull(); });
      expect(sale().error).toBe(SALE_FINISHED_ELSEWHERE_NOT_TAKEN);
      expect(sale().order.payments).toMatchObject([{ id }]);
      expect(sale().order.payments).toHaveLength(1);
    }
  });

  it.each([['R6', 'lost answer'], ['R9', 'older draft']] as const)('%s the order holds the untimed payment (%s)', async (_, scenario) => {
    const { sale, ordersRead, mark, saleId, filled } = await copy('external', scenario);
    const payment = sale().order.payments[1];
    expect(payment.takenAt).toBeUndefined();
    expect(payment.id === filled.payments[1].id).toBe(scenario === 'lost answer');
    ordersRead();
    await mark();
    await act(() => sale().complete());
    expect(sale().error).toBe(SALE_FINISHED_ELSEWHERE);
    expect(sale().order.id).not.toBe(saleId);
    expect(await db.pos_orders.count().exec()).toBe(1);
  });

  it('R8 resuming the marked copy asks about its new entry even when an earlier order holds an equal card payment', async () => {
    const { sale, ordersRead, mark, saleId, resume } = await copy('external', 'restart');
    await mark();
    act(() => sale().setTender({ method: 'external', amountMinor: 400 }));
    ordersRead();
    expect(await act(() => sale().park())).toBeNull();
    await resume(saleId);
    const sentence = enteredNotCompleted('€4.00');
    expect(sale()).toMatchObject({ order: { id: saleId }, error: sentence, enteredPayment: { method: 'external', amountMinor: 400, sentence } });
    await act(() => sale().complete());
    expect(sale().error).toBe(sentence);
    expect(sale().order.id).toBe(saleId);
    expect(await db.pos_orders.count().exec()).toBe(1);
  });
});

it('H7 a closing session refuses the cancel but the ordinary sale still completes', async () => {
  const { sale, line, pay, rerender, resume } = mount({ id: a, earlierCash: actions });
  await line();
  const id = (await pay())!, saleId = sale().order.id;
  expect(await act(() => sale().park())).toBeNull();
  await act(() => closeSession(db.register_sessions, a, { counted: { cash: 10000 } }));
  rerender({ id: await act(open), earlierCash: actions });
  await resume(saleId);
  expect(await act(() => sale().voidEarlierCash(id))).toBe(false);
  expect(sale().error).toBe(EARLIER_CASH_CLOSING);
  await act(() => sale().complete());
  expect(sale().stage.kind).toBe('receipt');
  expect(await db.pos_orders.find().exec()).toMatchObject([{ saleId, payments: [{ id }] }]);
});

it('M1a a tender pinned to A takes cash after its close and voids in B without a paid-out', async () => {
  const record = vi.fn(actions.returnEarlierCash);
  const { sale, line, pay, rerender } = mount({ id: a });
  await line();
  act(() => sale().startTender('cash'));
  const first = await act(() => close(a));
  expect(first.breakdowns.held_payments).toEqual([]);
  const b = await act(open);
  rerender({ id: b, earlierCash: { ...actions, returnEarlierCash: record } });
  const id = (await pay())!;
  const leg = sale().order.payments[0];
  expect(leg.sessionId).toBe(a);
  expect(await act(() => sale().voidEarlierCash(id))).toBe(true);
  expect(record).toHaveBeenCalledWith(expect.objectContaining({ paymentId: id, takenAt: leg.takenAt }));
  expect(sale().order.payments[0].status).toBe('voided');
  expect(await movements()).toEqual([]);
  expect((await act(() => close(b))).expected.cash).toBe(10000);
});

it('A2 M1b only B counts the paid out on its closure', async () => {
  const { first, b, cancel } = await parked();
  const original = first.toJSON();
  expect(original.expected.cash).toBe(10400);
  expect(await cancel()).toBe(true);
  expect(await movements()).toMatchObject([{ type: 'paid_out', session_id: b, amountMinor: 400 }]);
  const second = await act(() => close(b));
  expect(second.expected.cash).toBe(9600);
  expect(second.movement_ids).toEqual([(await movements())[0].id]);
  expect((await db.closures.findOne(a).exec()).toJSON()).toEqual(original);
});

it.each(['M2a', 'M2b'])('%s resumes earlier cash with sessions switched off', async row => {
  const { id, sale, rerender } = await parked();
  register.rerender({ enabled: false });
  const off = register.result.current.actions;
  const read = vi.spyOn(off, 'earlierCashReturned');
  rerender({ earlierCash: off });
  expect(sale().isEarlierCash(id)).toBe(false);
  expect(sale().voidRefusal(id)).toBeUndefined();
  if (row === 'M2a') {
    expect(await act(() => sale().voidTender(id))).toBe(true);
    expect(sale().order.payments[0].status).toBe('voided');
  } else {
    await act(() => sale().complete());
    expect((await db.pos_orders.findOne().exec()).payments).toMatchObject([{ id, sessionId: a }]);
  }
  expect(read).not.toHaveBeenCalled();
  expect(sale().error).toBeNull();
  expect(await movements()).toEqual([]);
});

it('M2d T3 complete waits for closures and succeeds on the next press', async () => {
  const { id, b, sale, rerender } = await parked();
  register.rerender({ closures: null });
  rerender({ id: b, earlierCash: register.result.current.actions });
  await act(() => sale().complete());
  expect(sale().error).toBe(EARLIER_CASH_UNPROVEN);
  expect(sale().saving).toBe(false);
  expect(sale().order.payments).toMatchObject([{ id, status: 'captured' }]);
  expect(await db.pos_orders.count().exec()).toBe(0);
  register.rerender({});
  rerender({ id: b, earlierCash: register.result.current.actions });
  await act(() => sale().complete());
  expect((await db.pos_orders.findOne().exec()).payments).toMatchObject([{ id }]);
});

it('A3 open session cash still voids directly', async () => {
  const read = vi.fn(actions.earlierCashReturned);
  const { sale, line, pay } = mount({ id: a, earlierCash: { ...actions, earlierCashReturned: read } });
  await line();
  const id = (await pay())!;
  expect(sale().isEarlierCash(id)).toBe(false);
  expect(await act(() => sale().voidTender(id))).toBe(true);
  expect(await movements()).toEqual([]);
  await pay();
  await act(() => sale().complete());
  expect(read).not.toHaveBeenCalled();
  expect(sale().stage.kind).toBe('receipt');
});

it('A4 no session option, pinned A is still open and the register answers same_session', async () => {
  const record = vi.fn(actions.returnEarlierCash);
  const { sale, line, pay } = mount({ earlierCash: { ...actions, returnEarlierCash: record } });
  await line();
  await act(() => sale().startTender('cash', { session: session(a) }));
  const id = (await pay())!;
  expect(sale().isEarlierCash(id)).toBe(true);
  expect(await act(() => sale().voidEarlierCash(id))).toBe(true);
  expect(record).toHaveBeenCalledOnce();
  expect(await movements()).toEqual([]);
});

it('A5 the tender is pinned to A but even an older closure sees B and the new register option', async () => {
  const { sale, line, pay, rerender } = mount({ id: a });
  await line();
  await act(() => sale().startTender('cash'));
  const id = (await pay())!, old = sale();
  await act(() => close(a, sale().registerView().takenLegs));
  const b = await act(open);
  rerender({ id: b, earlierCash: actions });
  expect(old.isEarlierCash(id)).toBe(true);
  expect(await act(() => old.voidEarlierCash(id))).toBe(true);
  expect(await movements()).toMatchObject([{ session_id: b, amountMinor: 400 }]);
});

it.each([
  ['still_open', EARLIER_CASH_STILL_OPEN], ['unknown_session', EARLIER_CASH_UNKNOWN_SESSION], ['closing', EARLIER_CASH_CLOSING],
  ['unproven', EARLIER_CASH_UNPROVEN],
  [new RegisterSessionRequiredError(), EARLIER_CASH_NO_SESSION], [new RegisterSessionClosedError(), EARLIER_CASH_NO_SESSION],
  [new RegisterMovementStrandedError({ id: 'move', session_id: 'b' }), EARLIER_CASH_NOT_RECORDED], [new Error('disk'), EARLIER_CASH_NOT_RECORDED],
] as const)('A6 keeps the payment when recording fails with %s', async (outcome, sentence) => {
  const { sale, id, cancel } = await parked({ ...actions, returnEarlierCash: async () => {
    if (outcome instanceof Error) throw outcome;
    return outcome;
  } });
  expect(await cancel()).toBe(false);
  expect(sale().error).toBe(sentence);
  expect(sale().order.payments).toMatchObject([{ id, status: 'captured' }]);
  expect(sale().voidRefusal(id)).toBe('earlier_session');
});

it.each([
  ['S2', 'unknown_session', EARLIER_CASH_SETTLE_ONLY], ['S2', 'closing', EARLIER_CASH_SETTLE_ONLY],
  ['S2', 'unconfigured', EARLIER_CASH_SETTLE_ONLY], ['F10', 'sale_finished', EARLIER_CASH_SALE_FINISHED],
  ['T8', 'unproven', EARLIER_CASH_UNPROVEN],
] as const)('%s a settle-only sale gives the right message for %s', async (_, outcome, sentence) => {
  const old = { ...settings, pricesIncludeTax: true, taxRatesPpm: { default: 190000 } };
  const builder = createOrderBuilder({ currency: 'EUR', taxContext: createTaxContext(taxProviderProps(old)) });
  builder.addLine({ productId: 'shirt', name: 'Shirt', unitPrice: { amount: 1000, currency: 'EUR' } });
  builder.addFee({ name: 'Wrapping', amountMinor: 1000, taxStatus: 'taxable' });
  const id = builder.addPayment({ ...cash, takenAt: at, sessionId: a });
  builder.addPayment({ method: 'external', status: 'pending', amountMinor: 500, takenAt: at });
  const order = builder.getSnapshot();
  await act(() => writeOrderDraft(db.pos_drafts, order));
  await act(() => close(a));
  const earlierCash = outcome === 'unconfigured' ? undefined : { ...actions, returnEarlierCash: async () => outcome };
  const { sale, resume } = mount({ id: await act(open), earlierCash });
  await resume(order.id);
  expect(sale().settleOnly).toBe(true);
  expect(await act(() => sale().voidEarlierCash(id))).toBe(false);
  expect(sale().error).toBe(sentence);
  expect(sale().order.payments[0]).toMatchObject({ id, status: 'captured' });
});

it('S3 B is being counted', async () => {
  const { b, sale, cancel } = await parked();
  await act(() => startCounting(db.register_sessions, b));
  expect(await cancel()).toBe(false);
  expect(sale().error).toBe(EARLIER_CASH_NO_SESSION);
  expect(sale().order.payments[0].status).toBe('captured');
  expect(await movements()).toEqual([]);
});

it('T1 retries a failed record on the next press', async () => {
  const record = vi.fn(actions.returnEarlierCash).mockRejectedValueOnce(new Error('disk'));
  const { sale, cancel } = await parked({ ...actions, returnEarlierCash: record });
  expect(await cancel()).toBe(false);
  expect(sale().error).toBe(EARLIER_CASH_NOT_RECORDED);
  expect(await cancel()).toBe(true);
  expect(sale().order.payments[0].status).toBe('voided');
  expect(await movements()).toMatchObject([{ type: 'paid_out', amountMinor: 400 }]);
});

it('A7 direct void refuses earlier cash', async () => {
  const { sale, id } = await parked();
  expect(await act(() => sale().voidTender(id))).toBe(false);
  expect(sale().error).toBe(EARLIER_CASH_NEEDS_RECORD);
  expect(await movements()).toEqual([]);
});

it('A8 no register option refuses earlier cash but honours the pinned tender', async () => {
  const { sale, cancel, unmount } = await parked(null);
  expect(await cancel()).toBe(false);
  expect(sale().error).toBe(EARLIER_CASH_NOT_SET_UP);
  expect(sale().order.payments[0].status).toBe('captured');
  unmount();
  const other = mount({});
  await other.line();
  await act(() => other.sale().startTender('cash', { session: session(a) }));
  const id = (await other.pay())!;
  expect(other.sale().isEarlierCash(id)).toBe(false);
  expect(await act(() => other.sale().voidTender(id))).toBe(true);
});

async function interrupted(closeB = false) {
  const { id, b, orderId, sale, unmount } = await parked();
  expect(await act(() => sale().park())).toBeNull();
  await act(async () => {
    expect(await actions.returnEarlierCash({ saleId: orderId, paymentId: id, takenIn: a, amountMinor: 400, reason: 'Cash given back, sale ' + orderId })).toBe('recorded');
  });
  unmount();
  if (closeB) await act(() => close(b));
  const hook = mount({ id: closeB ? await act(open) : b, earlierCash: actions });
  await hook.resume(orderId);
  return { ...hook, id, b };
}

it.each([['B1', false], ['B3', true]] as const)('%s restoring and cancelling again leaves just the one movement in B', async (_, closeB) => {
  const { sale, id, b } = await interrupted(closeB);
  expect(await act(() => sale().voidEarlierCash(id))).toBe(true);
  expect(sale().order.payments[0].status).toBe('voided');
  expect(await movements()).toMatchObject([{ session_id: b, amountMinor: 400 }]);
});

it('B2 T2 complete removes returned cash and only a replacement payment reaches the order', async () => {
  const { sale, pay, id } = await interrupted();
  await act(() => sale().complete());
  expect(sale().error).toBe(EARLIER_CASH_ALREADY_RETURNED);
  expect(sale().saving).toBe(false);
  expect(sale().order.payments).toMatchObject([{ id, status: 'voided' }]);
  expect(await db.pos_orders.count().exec()).toBe(0);
  const next = await pay();
  await act(() => sale().complete());
  expect(sale().stage.kind).toBe('receipt');
  expect((await db.pos_orders.findOne().exec()).payments).toMatchObject([{ id: next }]);
  expect(next).not.toBe(id);
});

it('B2 complete takes off only the payment that was given back', async () => {
  const read = vi.fn<EarlierCash['earlierCashReturned']>().mockResolvedValueOnce(false).mockResolvedValueOnce(true);
  const { sale, line, pay, rerender } = mount({ id: a, earlierCash: { ...actions, earlierCashReturned: read } });
  await line();
  await pay(200); await pay(200);
  rerender({ id: 'b', earlierCash: { ...actions, earlierCashReturned: read } });
  await act(() => sale().complete());
  expect(sale().error).toBe(EARLIER_CASH_ALREADY_RETURNED);
  expect(sale().order.payments.map(p => p.status)).toEqual(['captured', 'voided']);
  expect(await db.pos_orders.count().exec()).toBe(0);
});

function delayed() {
  let release!: () => void;
  const wait = new Promise<void>(resolve => { release = resolve; });
  const record = vi.fn<EarlierCash['returnEarlierCash']>(async input => { await wait; return actions.returnEarlierCash(input); });
  return { release, record, earlierCash: { ...actions, returnEarlierCash: record } };
}

it('B4 both presses share one promise and one register request', async () => {
  const { earlierCash, record, release } = delayed();
  const { id, sale } = await parked(earlierCash);
  await act(async () => {
    const first = sale().voidEarlierCash(id), second = sale().voidEarlierCash(id);
    release();
    expect(second).toBe(first);
    expect(await Promise.all([first, second])).toEqual([true, true]);
  });
  expect(record).toHaveBeenCalledOnce();
});

it('B5 a failed read leaves even the payment already found untouched', async () => {
  const read = vi.fn<EarlierCash['earlierCashReturned']>().mockResolvedValueOnce(true).mockRejectedValueOnce(new Error('disk'));
  const { sale, line, pay, rerender } = mount({ id: a, earlierCash: { ...actions, earlierCashReturned: read } });
  await line();
  await pay(200); await pay(200);
  rerender({ id: 'b', earlierCash: { ...actions, earlierCashReturned: read } });
  await act(() => sale().complete());
  expect(sale().error).toBe(EARLIER_CASH_UNPROVEN);
  expect(sale().saving).toBe(false);
  expect(sale().order.payments.map(p => p.status)).toEqual(['captured', 'captured']);
  expect(await db.pos_orders.count().exec()).toBe(0);
});

it('B6 a move holds the sale until recording ends', async () => {
  const { earlierCash, release } = delayed();
  const { sale, id, line, pay, resume, orderId } = await parked(earlierCash);
  let answer!: Promise<boolean>;
  act(() => { answer = sale().voidEarlierCash(id); });
  expect(sale().isEarlierCash(id)).toBe(true);
  expect(await line()).toBe(SALE_SAVING);
  expect(await pay()).toBeNull();
  expect(await act(() => sale().park())).toBe(SALE_SAVING);
  await act(() => sale().complete());
  expect(sale().error).toBe(SALE_SAVING);
  expect(await db.pos_orders.count().exec()).toBe(0);
  await act(async () => { release(); expect(await answer).toBe(true); });
  expect(await line()).toEqual({ id: expect.any(String) });
  expect(await pay(800)).toBeTruthy();
  expect(await act(() => sale().park())).toBeNull();
  await resume(orderId);
  await act(() => sale().complete());
  expect(sale().stage.kind).toBe('receipt');
});

it('B7 unmount returns false and the restored payment is removed on complete', async () => {
  const { earlierCash, release } = delayed();
  const { sale, id, unmount, b, orderId } = await parked(earlierCash);
  const saved = sale().order;
  let answer!: Promise<boolean>;
  act(() => { answer = sale().voidEarlierCash(id); });
  unmount();
  await act(async () => { release(); expect(await answer).toBe(false); });
  await writeOrderDraft(db.pos_drafts, saved);
  const restored = mount({ id: b, earlierCash: actions });
  await restored.resume(orderId);
  await act(() => restored.sale().complete());
  expect(restored.sale().error).toBe(EARLIER_CASH_ALREADY_RETURNED);
  expect(restored.sale().order.payments[0].status).toBe('voided');
  expect(await db.pos_orders.count().exec()).toBe(0);
});

it('B8 unreturned earlier cash finishes with A on the payment', async () => {
  const { sale, id } = await parked();
  await act(() => sale().complete());
  expect(sale().stage.kind).toBe('receipt');
  expect((await db.pos_orders.findOne().exec()).payments).toMatchObject([{ id, sessionId: a }]);
});

it('C1 returns the net amount of a tender of 500', async () => {
  const { sale, cancel } = await parked(actions, 500);
  expect(sale().order.payments[0]).toMatchObject({ amountMinor: 400, tenderedMinor: 500 });
  await cancel();
  expect(await movements()).toMatchObject([{ amountMinor: 400 }]);
});

async function seeded(overrides: Partial<Payment>, counted = false) {
  const builder = createOrderBuilder({ currency: 'EUR', taxContext: createTaxContext(taxProviderProps(settings)) });
  builder.addLine({ custom: true, productId: 'custom:item', name: 'Item', taxStatus: 'none', unitPrice: { amount: 400, currency: 'EUR' } });
  const leg = { ...cash, id: uuidv7(), takenAt: at, sessionId: a, ...overrides };
  builder.addPayment(leg);
  const order = builder.getSnapshot();
  await act(() => writeOrderDraft(db.pos_drafts, counted ? { ...order, afterClose: { sessionId: a, createdAt: at, payments: [leg], taxMinor: 0, fees: [], shipping: [] } } : order));
  await act(() => close(a));
  const hook = mount({ id: await act(open), earlierCash: actions });
  await hook.resume(order.id);
  return { ...hook, id: leg.id };
}

it('C2 gross cash of 500 returns only 400', async () => {
  const { sale, id } = await seeded({ amountMinor: 500 });
  expect(await act(() => sale().voidEarlierCash(id))).toBe(true);
  expect(await movements()).toMatchObject([{ amountMinor: 400 }]);
});

it('C3 the rounded cash goes back with its rounding', async () => {
  const { sale, line, rerender } = mount({ id: a, earlierCash: actions });
  await line(998);
  const id = (await act(() => sale().addTender({ ...cash, amountMinor: 1000, rounding })))!;
  expect(sale().order.cashRoundings).toMatchObject([{ paymentId: id, minor: 2 }]);
  await act(() => close(a, sale().registerView().takenLegs));
  rerender({ id: await act(open), earlierCash: actions });
  expect(await act(() => sale().voidEarlierCash(id))).toBe(true);
  expect(await movements()).toMatchObject([{ amountMinor: 1000 }]);
  expect(sale().order.cashRoundings ?? []).toEqual([]);
  expect(sale().order.balanceDueMinor).toBe(998);
});

it('C6 later cash rounding still comes first', async () => {
  const { sale, line, rerender } = mount({ id: a, earlierCash: actions });
  await line(397); await line(601);
  const units = { [sale().order.lineItems[0].id]: 1 };
  const id = (await act(() => sale().addTender({ ...cash, amountMinor: 397, tenderedMinor: 400, units, rounding })))!;
  await act(() => close(a, sale().registerView().takenLegs));
  rerender({ id: await act(open), earlierCash: actions });
  await act(() => sale().addTender({ ...cash, amountMinor: 610, rounding }));
  expect(sale().voidRefusal(id)).toBe('later_cash_rounding');
  expect(await act(() => sale().voidEarlierCash(id))).toBe(false);
  expect(sale().error).toBe(VOID_LATER_CASH_FIRST);
  expect(await movements()).toEqual([]);
});

it.each(['JPY', 'KWD'])('C7 returns minor units unchanged for %s', async currency => {
  const { cancel } = await parked(actions, 400, currency);
  expect(await cancel()).toBe(true);
  expect(await movements()).toMatchObject([{ amountMinor: 400 }]);
});

it.each([['D1', { method: 'external' }], ['D2', { sessionId: undefined }]] as const)('%s manual card or unstamped cash voids directly', async (_, leg) => {
  const { sale, id } = await seeded(leg);
  expect(sale().isEarlierCash(id)).toBe(false);
  expect(await act(() => sale().voidTender(id))).toBe(true);
  expect(await movements()).toEqual([]);
});

it.each([
  ['reopened', { reopened: true }, 'leg_locked'], ['locked', { locked: true }, 'leg_locked'],
  ['counted', {}, 'after_close'], ['reader', { method: 'external', captureMode: 'device' }, 'not_voidable'],
] as const)('D3 keeps the refusal for %s', async (kind, leg, refusal) => {
  const { sale, id } = await seeded(leg, kind === 'counted');
  expect(sale().voidRefusal(id)).toBe(refusal);
  expect(await act(() => sale().voidEarlierCash(id))).toBe(false);
  expect(await movements()).toEqual([]);
});
