import type { ReactNode } from 'react';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createRxDatabase, type RxDatabase } from 'rxdb';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import { createOrderBuilder, orderDraftSchema, writeOrderDraft } from '../order';
import { addPosOrderCollection, uuidv7, type PosOrder } from '../pos-order';
import { cashReturnId } from '../register/cash-return-id';
import { ensureRegister } from '../register/register-document';
import { cashMovementSchema, closureSchema, registerSessionCreator, type CashMovement, type RegisterSession } from '../register/schemas';
import { closeSession, openSession, writeClosure } from '../register/session-store';
import { useRegisterSession, type UseRegisterSessionOptions } from '../register/use-register-session';
import { taxProviderProps } from '../store-settings';
import { createTaxContext, TaxProvider } from '../tax';
import {
  EARLIER_CASH_ALREADY_RETURNED, EARLIER_CASH_CLOSING, EARLIER_CASH_NEEDS_RECORD, EARLIER_CASH_NO_SESSION, EARLIER_CASH_NOT_RECORDED,
  EARLIER_CASH_OTHER_REGISTER, useSale, type EarlierCash,
} from './use-sale';

const here = 'register', other = 'other', storeKey = 'store';
const pricing = { currency: 'EUR', pricesIncludeTax: false, taxRatesPpm: { default: 0 } };
let db: RxDatabase, a: string, actions: Required<EarlierCash>;
const open = async (registerId = here) => (await openSession(db.register_sessions, {
  registerId, storeKey, expectedFloatMinor: 10000, countedFloatMinor: 10000, openedBy: '7', businessDay: { year: 2026, month: 9, day: 16 },
})).id;
const movements = async (): Promise<CashMovement[]> => db.cash_movements.find().exec();
const shut = (id: string) => closeSession(db.register_sessions, id, { counted: { cash: 10000 } });
const report = async (session: RegisterSession) => writeClosure({ closures: db.closures, register: db.register_sessions, storeKey, session,
  counted: 10000, otherTenders: {}, movements: (await movements()).filter((row) => row.session_id === session.id), orders: [],
  drafts: await db.pos_drafts.find().exec(), currency: 'EUR', softwareVersion: '1.0.0' });
const close = async (id: string) => report(await shut(id));
const register = (registerId: string, overrides: Partial<UseRegisterSessionOptions> = {}): Required<EarlierCash> => renderHook(() => useRegisterSession({
  sessions: db.register_sessions, movements: db.cash_movements, closures: db.closures, orders: db.pos_orders,
  register: db.register_sessions, storeKey, registerId, enabled: true, actor: { id: '7', name: 'Pat' },
  timezone: 'UTC', softwareVersion: '1.0.0', tenderInProgress: false, drafts: null, liveSale: null, ...overrides,
})).result.current.actions;

beforeEach(async () => {
  db = await createRxDatabase({ name: 'nosessionsale' + uuidv7().replaceAll('-', ''), multiInstance: false,
    storage: wrappedValidateAjvStorage({ storage: getRxStorageMemory() }) });
  await db.addCollections({ register_sessions: registerSessionCreator(), cash_movements: { schema: cashMovementSchema },
    closures: { schema: closureSchema }, pos_drafts: { schema: orderDraftSchema } });
  await addPosOrderCollection(db);
  await ensureRegister(db.register_sessions, 'web');
  a = await open();
  actions = register(here);
});
afterEach(async () => { cleanup(); await db.remove(); });

type Props = { id?: string; registerId?: string; earlierCash?: EarlierCash };
function mount(initialProps: Props) {
  const hook = renderHook(({ id, registerId = here, earlierCash }: Props) => {
    const sale = useSale(pricing, {
      registerId, cashierRef: 'cashier@store.test', capabilities: { orderCreate: 12 }, session: id ? { id, sessions: db.register_sessions } : undefined,
      earlierCash, drafts: db.pos_drafts, orders: db.pos_orders, autosave: false,
      onSaleCompleted: async (order: PosOrder) => { await db.pos_orders.insert(order); },
    });
    // What the screen was last drawn with: a late answer that does not render again leaves it old.
    return { sale, drawn: sale.order.payments.map((payment) => sale.voidRefusal(payment.id)) };
  }, { initialProps, wrapper: ({ children }: { children: ReactNode }) => <TaxProvider {...taxProviderProps(pricing)}>{children}</TaxProvider> });
  const sale = () => hook.result.current.sale;
  return {
    ...hook, sale,
    drawn: (refusal: ReturnType<ReturnType<typeof useSale>['voidRefusal']>) => waitFor(() => expect(hook.result.current.drawn).toEqual([refusal])),
    /** 4.00 paid in full while the till knows no session. */
    take(method: 'cash' | 'external' = 'cash') {
      act(() => { sale().addCustomLine({ name: 'Item', priceMinor: 400, taxStatus: 'none' }); });
      let id = '';
      act(() => { id = sale().addTender({ method, amountMinor: 400, status: 'captured' })!; });
      expect(sale().order.payments[0]).toMatchObject({ id, noSessionRegisterId: initialProps.registerId ?? here });
      expect(sale().order.payments[0]).not.toHaveProperty('sessionId');
      return id;
    },
    save: () => act(() => writeOrderDraft(db.pos_drafts, sale().order)),
    resume: async (id: string) => { expect(await act(() => sale().resume(id))).toBeNull(); },
    cancel: (id: string) => act(() => sale().voidEarlierCash(id)),
    voidNow(id: string) {
      let voided: boolean | undefined;
      act(() => { voided = sale().voidTender(id); });
      return voided;
    },
    status: () => sale().order.payments[0].status,
  };
}
type Till = ReturnType<typeof mount>;
/** The payment taken on `registerId` with no session known, on a sale that is then parked. */
async function parked(registerId = here, method: 'cash' | 'external' = 'cash') {
  const till = mount({ registerId }), id = till.take(method), saleId = till.sale().order.id;
  expect(await act(() => till.sale().park())).toBeNull();
  till.unmount();
  return { id, saleId };
}
async function resumed(saleId: string, props: Props) {
  const till = mount(props);
  await till.resume(saleId);
  return till;
}
async function kept(till: Till, sentence: string) {
  expect(till.sale().error).toBe(sentence);
  expect(till.status()).toBe('captured');
  expect(await movements()).toEqual([]);
}

it('NC10 named cash is paid out of S2, and the closing report of S2 counts it', async () => {
  const { id, saleId } = await parked();
  expect((await close(a)).breakdowns.taken_outside_session).toMatchObject([{ payment_id: id, counted: false }]);
  const b = await open(), till = await resumed(saleId, { id: b, earlierCash: actions });
  await waitFor(() => expect(till.sale().isEarlierCash(id)).toBe(true));
  expect(till.voidNow(id)).toBe(false);
  await kept(till, EARLIER_CASH_NEEDS_RECORD);
  expect(await till.cancel(id)).toBe(true);
  expect(till.status()).toBe('voided');
  expect(await movements()).toMatchObject([{ id: cashReturnId(id, 0), type: 'paid_out', session_id: b, amountMinor: 400, reason: `Cash given back, sale ${saleId}` }]);
  expect((await act(() => close(b))).expected.cash).toBe(9600);
});

it('NC11 named cash with no session open here is refused', async () => {
  const { id, saleId } = await parked();
  await close(a);
  const till = await resumed(saleId, { earlierCash: actions });
  expect(await till.cancel(id)).toBe(false);
  await kept(till, EARLIER_CASH_NO_SESSION);
});

it.each([['NC12', true], ['NC13', false]] as const)('%s cash taken here and not named voids at once, session open %s', async (_, session) => {
  const till = mount({ id: undefined, earlierCash: actions }), id = till.take();
  if (session) till.rerender({ id: a, earlierCash: actions });
  await till.drawn(undefined);
  expect(till.sale().isEarlierCash(id)).toBe(false);
  expect(till.voidNow(id)).toBe(true);
  expect(till.status()).toBe('voided');
  expect(await movements()).toEqual([]);
});

it('NC14 cash named by the other register is paid out here', async () => {
  const theirs = await open(other), { id, saleId } = await parked(other);
  await close(theirs);
  const till = await resumed(saleId, { id: a, earlierCash: actions });
  expect(await till.cancel(id)).toBe(true);
  expect(till.status()).toBe('voided');
  expect(await movements()).toMatchObject([{ id: cashReturnId(id, 0), type: 'paid_out', session_id: a, amountMinor: 400 }]);
});

it.each(['voidNow', 'cancel'] as const)('NC15 cash of the other register that no closing report names is refused by %s', async (cancel) => {
  const { id, saleId } = await parked(other);
  const till = await resumed(saleId, { id: a, earlierCash: actions });
  await till.drawn('other_register');
  expect(till.sale().isEarlierCash(id)).toBe(false);
  expect(await till[cancel](id)).toBe(false);
  await kept(till, EARLIER_CASH_OTHER_REGISTER);
});

it('NC15 the register refuses it too when the sale has no answer yet', async () => {
  const { id, saleId } = await parked(other);
  const till = await resumed(saleId, { id: a, earlierCash: { ...actions, noSessionCash: async () => { throw new Error('disk'); } } });
  expect(await till.cancel(id)).toBe(false);
  await kept(till, EARLIER_CASH_OTHER_REGISTER);
});

it('NC16 cash with no session and no register voids as before', async () => {
  const builder = createOrderBuilder({ currency: 'EUR', taxContext: createTaxContext(taxProviderProps(pricing)) });
  builder.addLine({ custom: true, productId: 'custom:item', name: 'Item', taxStatus: 'none', unitPrice: { amount: 400, currency: 'EUR' } });
  const id = builder.addPayment({ method: 'cash', amountMinor: 400, status: 'captured', takenAt: new Date().toISOString() });
  await writeOrderDraft(db.pos_drafts, builder.getSnapshot());
  await close(a);
  const till = await resumed(builder.getSnapshot().id, { id: await open(), earlierCash: actions });
  expect(till.sale().order.payments[0]).not.toHaveProperty('noSessionRegisterId');
  expect(till.sale().isEarlierCash(id)).toBe(false);
  expect(till.voidNow(id)).toBe(true);
  expect(await movements()).toEqual([]);
});

it('NC17 a card payment that a closing report named voids as before', async () => {
  const { id, saleId } = await parked(here, 'external');
  expect((await close(a)).breakdowns.taken_outside_session).toMatchObject([{ payment_id: id }]);
  const till = await resumed(saleId, { id: await open(), earlierCash: actions });
  expect(till.sale().isEarlierCash(id)).toBe(false);
  expect(till.voidNow(id)).toBe(true);
  expect(await movements()).toEqual([]);
});

it.each(['sessions off', 'no earlierCash'])('NC18 named cash voids as before: %s', async (how) => {
  const { id, saleId } = await parked();
  await close(a);
  const earlierCash = how === 'sessions off' ? register(here, { enabled: false }) : undefined;
  const till = await resumed(saleId, { earlierCash });
  expect(till.sale().isEarlierCash(id)).toBe(false);
  expect(till.voidNow(id)).toBe(true);
  expect(await movements()).toEqual([]);
});

it('NC19 a sale on the screen while its session closes and names the payment records the pay-out', async () => {
  const till = mount({ earlierCash: actions }), id = till.take();
  till.rerender({ id: a, earlierCash: actions });
  await till.drawn(undefined);
  await till.save();
  await act(() => close(a));
  await till.drawn('earlier_session');
  const b = await act(() => open());
  till.rerender({ id: b, earlierCash: actions });
  expect(await till.cancel(id)).toBe(true);
  expect(await movements()).toMatchObject([{ session_id: b, amountMinor: 400 }]);
});

it('NC19 a cancel asks the register again: refused while the closing report is missing, recorded once it is there', async () => {
  const noSessionCash = vi.fn(actions.noSessionCash), earlierCash = { ...actions, noSessionCash };
  const till = mount({ earlierCash }), id = till.take();
  await till.save();
  const session = await act(() => shut(a)), b = await act(() => open());
  till.rerender({ id: b, earlierCash });
  await waitFor(() => expect(noSessionCash).toHaveLastResolvedWith('closing'));
  expect(await till.cancel(id)).toBe(false);
  await kept(till, EARLIER_CASH_CLOSING);
  await act(() => report(session));
  expect(await till.cancel(id)).toBe(true);
  expect(await movements()).toMatchObject([{ session_id: b, amountMinor: 400 }]);
});

it('NC20 a pay-out recorded before a crash takes the payment off when the sale is completed', async () => {
  const { id, saleId } = await parked();
  await close(a);
  const b = await open(), till = await resumed(saleId, { id: b, earlierCash: actions });
  expect(await act(() => actions.returnEarlierCash({ saleId, paymentId: id, noSessionRegisterId: here, takenAt: till.sale().order.payments[0].takenAt,
    amountMinor: 400, reason: 'Crashed' }))).toBe('recorded');
  await act(() => till.sale().complete());
  expect(till.sale().error).toBe(EARLIER_CASH_ALREADY_RETURNED);
  expect(till.status()).toBe('voided');
  expect(await db.pos_orders.find().exec()).toEqual([]);
  expect(await movements()).toHaveLength(1);
});

it.each([['taken here, no session open', here, false], ['taken here', here, true], ['taken on the other register', other, true]] as const)(
  'NC21 completes as before: %s', async (_, takenOn, session) => {
    const { id, saleId } = await parked(takenOn), earlierCashReturned = vi.fn(actions.earlierCashReturned);
    const till = await resumed(saleId, { id: session ? a : undefined, earlierCash: { ...actions, earlierCashReturned } });
    await till.drawn(takenOn === here ? undefined : 'other_register');
    await act(() => till.sale().complete());
    expect(till.sale().stage.kind, till.sale().error ?? '').toBe('receipt');
    expect(earlierCashReturned).not.toHaveBeenCalled();
    expect(await db.pos_orders.find().exec()).toMatchObject([{ saleId, payments: [{ id }] }]);
    expect(await movements()).toEqual([]);
  });

it('NC21 completes as before when the register is not there to ask', async () => {
  const till = mount({ earlierCash: register(here, { closures: null }) });
  till.take();
  await act(() => till.sale().complete());
  expect(till.sale().stage.kind, till.sale().error ?? '').toBe('receipt');
});

/** `noSessionCash` that waits from `hold()` to `release()`. */
function slow() {
  let gate = Promise.resolve(), release = () => {};
  return {
    hold() { gate = new Promise<void>((resolve) => { release = resolve; }); },
    release: () => release(),
    earlierCash: {
      ...actions,
      noSessionCash: async (input) => { await gate; return actions.noSessionCash(input); },
      returnEarlierCash: async (input) => { await gate; return actions.returnEarlierCash(input); },
    } satisfies EarlierCash,
  };
}

it('NC22 with no answer yet voidTender refuses, and voidEarlierCash waits and voids', async () => {
  const { earlierCash, hold, release } = slow();
  hold();
  const till = mount({ earlierCash }), id = till.take();
  expect(till.sale().isEarlierCash(id)).toBe(true);
  expect(till.voidNow(id)).toBe(false);
  await kept(till, EARLIER_CASH_NEEDS_RECORD);
  let answer!: Promise<boolean>;
  act(() => { answer = till.sale().voidEarlierCash(id); });
  expect(till.status()).toBe('captured');
  await act(async () => { release(); expect(await answer).toBe(true); });
  expect(till.status()).toBe('voided');
  expect(await movements()).toEqual([]);
});

it('NC22 a late answer draws the sale again', async () => {
  const { earlierCash, hold, release } = slow();
  hold();
  const till = mount({ earlierCash });
  till.take();
  await till.drawn('earlier_session');
  await act(async () => { release(); });
  await till.drawn(undefined);
});

it.each(['session', 'register'])('NC22 an answer does not outlive a change of the %s', async (what) => {
  const { earlierCash, hold, release } = slow(), theirs = await open(other);
  const till = mount({ earlierCash }), id = till.take();
  till.rerender({ id: a, earlierCash });
  await till.drawn(undefined);
  hold();
  till.rerender(what === 'session' ? { id: theirs, earlierCash } : { id: a, registerId: other, earlierCash });
  expect(till.voidNow(id)).toBe(false);
  await kept(till, EARLIER_CASH_NEEDS_RECORD);
  await act(async () => { release(); });
});

it('NC23 a failed read refuses and voids nothing', async () => {
  const fail = async () => { throw new Error('disk'); };
  const till = mount({ id: undefined, earlierCash: { ...actions, noSessionCash: fail, returnEarlierCash: fail } }), id = till.take();
  await act(async () => {});
  expect(till.sale().isEarlierCash(id)).toBe(true);
  expect(till.voidNow(id)).toBe(false);
  await kept(till, EARLIER_CASH_NEEDS_RECORD);
  expect(await till.cancel(id)).toBe(false);
  await kept(till, EARLIER_CASH_NOT_RECORDED);
});

it('NC24 cash refused on the other register voids after the till switches to the one that took it', async () => {
  const { id, saleId } = await parked(), theirs = await open(other);
  const till = await resumed(saleId, { id: theirs, registerId: other, earlierCash: register(other) });
  await till.drawn('other_register');
  expect(till.voidNow(id)).toBe(false);
  await kept(till, EARLIER_CASH_OTHER_REGISTER);
  till.rerender({ id: a, earlierCash: actions });
  await till.drawn(undefined);
  expect(till.voidNow(id)).toBe(true);
  expect(till.status()).toBe('voided');
  expect(await movements()).toEqual([]);
});
