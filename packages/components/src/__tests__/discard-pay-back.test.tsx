import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { createRxDatabase, type RxCollection, type RxDatabase } from 'rxdb';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import { formatMoney, paymentMethodOf, type PaymentMethodDescriptor } from '@tallyui/core';
import {
  addRegisterSessionCollection, createOrderBuilder, createSimulatedDriver, DISCARD_PAY_BACK_DONE, discardLegNotRefundable, finalizeOrder, overpaidCaptured, overpaidNewPayment, overpaidNotRefundable, overpaidOnReader,
  orderDraftSchema, posOrderCollection, reopenRefusedOrder, SALE_FINISHED_ELSEWHERE_OPEN, SALE_FINISHED_ELSEWHERE_PAID, TaxProvider, taxProviderProps, useSale, uuidv7, writeOrderDraft,
  type Order, type PosOrder, type RegisterSessionCollection,
} from '@tallyui/pos';
import { PortalHost } from '@tallyui/primitives';
import { Cart } from '../sale/cart';
import { Tender } from '../sale/tender';
import { copyChangeMinor } from '../sale/till-change';
import { useTender } from '../sale/use-tender';
import { PaidBackToast } from '../shell/paid-back-toast';
import { pricing } from './sale-harness';

type Database = RxDatabase<{ pos_orders: RxCollection<PosOrder>; order_drafts: RxCollection; register_sessions: RegisterSessionCollection }>;
let db: Database | undefined, till: ReturnType<typeof useSale>;
/** The cart carries the payments ledger with its totals, and the pane has none; reset after each test. */
let ledgerInCart = false;
const registerId = 'register-a', sessionId = 'session-a', currency = 'EUR', capabilities = { orderCreate: 12, cashRounding: true };
const money = (amount: number) => formatMoney({ amount, currency });
const cart = 'cart-discard-pay-back', tender = 'tender-discard-pay-back';
const click = (id: string) => fireEvent.click(screen.getByTestId(id));
const toast = () => screen.queryByTestId('paid-back-toast');

afterEach(async () => { cleanup(); vi.useRealTimers(); await db?.remove(); db = undefined; ledgerInCart = false; });

function Till({ database, methods }: { database: Database; methods: PaymentMethodDescriptor[] }) {
  till = useSale(pricing, { registerId, cashierRef: 'cashier', capabilities, drafts: database.order_drafts, orders: database.pos_orders,
    paymentMethods: methods, session: { id: sessionId, sessions: database.register_sessions } });
  const state = useTender(till, methods);
  return <><Cart sale={till} {...(ledgerInCart ? { tenderLedger: { methods } } : {})} /><Tender sale={till} tender={state} methods={methods} {...(ledgerInCart ? { ledger: false, offline: true } : {})} /><PaidBackToast paidBack={till.paidBack} /><PortalHost /></>;
}

async function resumeSale({ card, allGone = true }: { card?: 'manual' | 'none'; allGone?: boolean } = {}) {
  const raw: RxDatabase = await createRxDatabase({ name: `discardui${Math.random().toString(36).slice(2)}`,
    storage: wrappedValidateAjvStorage({ storage: getRxStorageMemory() }), multiInstance: false });
  await raw.addCollections({ pos_orders: posOrderCollection(), order_drafts: { schema: orderDraftSchema } });
  await addRegisterSessionCollection(raw);
  db = raw as unknown as Database;
  await db.register_sessions.insert({ id: sessionId, register_id: registerId, status: 'open', opened_at_gmt: '2026-12-05T08:00:00Z', counted_float_minor: 200 });
  const taxContext = { pricesIncludeTax: false, getTaxRatePpm: () => 250000 };
  const builder = createOrderBuilder({ currency, taxContext });
  builder.addLine({ productId: 'shirt', variantId: 'blue', name: 'Shirt', unitPrice: { amount: 1000, currency } });
  builder.addLine({ productId: 'cap', variantId: 'navy', name: 'Cap', unitPrice: { amount: 600, currency } });
  builder.addPayment({ method: 'cash', amountMinor: card ? 1200 : 2000, sessionId });
  const methods = [paymentMethodOf('cash')];
  if (card) {
    const method = paymentMethodOf('external');
    method.title = 'Desk card';
    method.capabilities.refunds = { via: card, partial: true };
    methods.push(method);
    builder.addPayment({ method: 'external', amountMinor: 800, sessionId });
  }
  const row = finalizeOrder(builder.getSnapshot(), { capabilities, registerId });
  await db.pos_orders.insert({ ...row, sessionId, syncStatus: 'rejected', error: { code: 'unknown_variant', message: 'gone' } });
  const id = await reopenRefusedOrder(row.id, { orders: db.pos_orders, drafts: db.order_drafts, sessions: db.register_sessions, taxContext,
    variantGone: (_productId, variantId) => allGone || variantId === 'navy' });
  render(<TaxProvider {...taxProviderProps(pricing)}><Till database={db} methods={methods} /></TaxProvider>);
  await act(async () => { expect(await till.resume(id)).toBeNull(); });
  return id;
}

it('C1: Cart confirms a cash return, clears the cart and reports the total', async () => {
  const id = await resumeSale(), total = money(2000);
  expect(screen.getByTestId(cart).textContent).toBe(`Discard and pay back ${total}`);
  click(cart);
  const dialog = within(screen.getByTestId(`${cart}-dialog`));
  expect(dialog.getByText('Discard this sale and pay the customer back?')).toBeTruthy();
  expect(dialog.getByText(`Cash from the drawer: ${total}`)).toBeTruthy();
  expect(dialog.getByTestId(`${cart}-dialog-confirm`).textContent).toBe(`Pay back ${total} and discard`);
  click(`${cart}-dialog-confirm`);
  expect(await screen.findByTestId('cart-empty')).toBeTruthy();
  expect((await db!.pos_orders.findOne(id).exec())!.toJSON().payments).toMatchObject([{ amountMinor: 0, paidBackMinor: 2000 }]);
  const notice = await screen.findByTestId('paid-back-toast');
  expect(notice.textContent).toContain(`Paid back ${total}.`);
  expect(notice.textContent).not.toContain('Refund');
});

it('C2: Tender separates cash from the terminal refund and keeps the instruction in the toast', async () => {
  await resumeSale({ card: 'manual' });
  act(() => till.startTender('cash'));
  click(tender);
  expect(screen.getByTestId(`${tender}-dialog`).textContent).toContain(`Cash from the drawer: ${money(1200)}\nRefund on Desk card: ${money(800)}. Do this on the terminal.`);
  click(`${tender}-dialog-confirm`);
  expect((await screen.findByTestId('paid-back-toast')).textContent).toContain(`Refund ${money(800)} on the Desk card terminal now.`);
});

it('C3: cash expires at four seconds; a terminal instruction stays until dismissed', () => {
  vi.useFakeTimers();
  const event = { currency, totalMinor: 2000, refunds: [], seq: 1 };
  const { rerender } = render(<PaidBackToast paidBack={null} />);
  rerender(<PaidBackToast paidBack={event} />);
  act(() => { vi.advanceTimersByTime(3_999); });
  expect(toast()).not.toBeNull();
  act(() => { vi.advanceTimersByTime(1); });
  expect(toast()).toBeNull();
  rerender(<PaidBackToast paidBack={{ ...event, seq: 2, refunds: [{ minor: 800 }] }} />);
  act(() => { vi.advanceTimersByTime(10_000); });
  expect(toast()?.textContent).toContain(`Refund ${money(800)} on the payment terminal now.`);
  fireEvent.click(screen.getByLabelText('Close'));
  expect(toast()).toBeNull();
});

it('C4: Cancel leaves the original and parked draft alone', async () => {
  const id = await resumeSale();
  await writeOrderDraft(db!.order_drafts, till.order);
  const original = (await db!.pos_orders.findOne(id).exec())!.toJSON();
  click(cart);
  click(`${cart}-dialog-cancel`);
  expect(screen.queryByTestId(`${cart}-dialog`)).toBeNull();
  expect((await db!.pos_orders.findOne(id).exec())!.toJSON()).toStrictEqual(original);
  expect(await db!.order_drafts.findOne(id).exec()).not.toBeNull();
  expect(toast()).toBeNull();
});

it('C5: Cart explains why a method without refunds blocks discard', async () => {
  await resumeSale({ card: 'none' });
  expect(screen.queryByTestId(cart)).toBeNull();
  expect(screen.getByTestId(`${cart}-refused`).textContent).toBe(discardLegNotRefundable('Desk card'));
});

it('C6: a surviving line means neither pane offers discard or a refusal', async () => {
  await resumeSale({ allGone: false });
  act(() => till.startTender('cash'));
  expect(screen.getByTestId('tender-line-unavailable')).toBeTruthy();
  for (const id of [cart, tender]) {
    expect(screen.queryByTestId(id)).toBeNull();
    expect(screen.queryByTestId(`${id}-refused`)).toBeNull();
  }
});

it('C7: an original already paid back at confirm shows the Cart alert, not a toast', async () => {
  const id = await resumeSale();
  click(cart);
  const original = (await db!.pos_orders.findOne(id).exec())!;
  await original.incrementalPatch({ payments: original.toJSON().payments.map((leg) => ({ ...leg, paidBackMinor: leg.amountMinor })) });
  click(`${cart}-dialog-confirm`);
  expect((await within(screen.getByTestId('cart-footer')).findByRole('alert')).textContent).toBe(DISCARD_PAY_BACK_DONE);
  expect(toast()).toBeNull();
});

it('C8: a toast mounted with an old event only shows the next sequence', () => {
  const event = { currency, totalMinor: 2000, refunds: [], seq: 1 };
  const { rerender } = render(<PaidBackToast paidBack={event} />);
  expect(toast()).toBeNull();
  rerender(<PaidBackToast paidBack={{ ...event, seq: 2 }} />);
  expect(toast()?.textContent).toContain(`Paid back ${money(2000)}.`);
});

/** A `total_mismatch` sale of 25.92 whose line now costs 23.10: no payment here can give the 2.82 back (#3215). `added`: payments taken on the copy. */
async function resumeCheaper(leg: { method?: 'cash'; methodId?: string; reader?: boolean }, methods: PaymentMethodDescriptor[], added: Partial<Order['payments'][number]>[] = [], priceMinor = 2310) {
  const raw: RxDatabase = await createRxDatabase({ name: `cheaperui${Math.random().toString(36).slice(2)}`,
    storage: wrappedValidateAjvStorage({ storage: getRxStorageMemory() }), multiInstance: false });
  await raw.addCollections({ pos_orders: posOrderCollection(), order_drafts: { schema: orderDraftSchema } });
  await addRegisterSessionCollection(raw);
  db = raw as unknown as Database;
  await db.register_sessions.insert({ id: sessionId, register_id: registerId, status: 'open', opened_at_gmt: '2026-12-05T08:00:00Z', counted_float_minor: 200 });
  const taxContext = { pricesIncludeTax: false, getTaxRatePpm: () => 0 };
  const builder = createOrderBuilder({ currency, taxContext });
  builder.addLine({ productId: 'mug', variantId: 'mug', name: 'Mug', unitPrice: { amount: 2592, currency } });
  builder.addPayment({ method: leg.method ?? 'external', methodId: leg.methodId, amountMinor: 2592, sessionId,
    ...(leg.reader ? { id: '0197a000-0000-7000-8000-000000000001', captureMode: 'server', paymentIntentId: 'intent' } : {}) });
  const row = finalizeOrder(builder.getSnapshot(), { capabilities, registerId });
  await db.pos_orders.insert({ ...row, lines: [{ ...row.lines[0], unitPriceMinor: priceMinor, netMinor: priceMinor }], sessionId,
    syncStatus: 'rejected', error: { code: 'total_mismatch', message: 'x' } });
  const id = await reopenRefusedOrder(row.id, { orders: db.pos_orders, drafts: db.order_drafts, sessions: db.register_sessions, taxContext,
    variantGone: () => false, capabilities, paymentMethods: methods });
  if (added.length) {
    const draft: Order = JSON.parse((await db.order_drafts.findOne(id).exec())!.get('data')), payments = [...draft.payments, ...added.map((payment) => ({ ...draft.payments[0], id: uuidv7(), reopened: undefined, ...payment }))];
    const paidMinor = payments.reduce((sum, payment) => sum + payment.amountMinor, 0);
    await writeOrderDraft(db.order_drafts, { ...draft, payments, paidMinor, balanceDueMinor: Math.max(0, draft.totalMinor - paidMinor), changeDueMinor: Math.max(0, paidMinor - draft.totalMinor) });
  }
  const settings = { ...pricing, taxRatesPpm: { default: 0 } };
  render(<TaxProvider {...taxProviderProps(settings)}><Till database={db} methods={methods} /></TaxProvider>);
  await act(async () => { expect(await till.resume(id)).toBeNull(); });
  act(() => till.startTender('cash'));
  return id;
}
function bankCard(refunds: Partial<PaymentMethodDescriptor['capabilities']['refunds']>) {
  const method = paymentMethodOf('external');
  return { ...method, title: 'Bank terminal', capabilities: { ...method.capabilities, refunds: { ...method.capabilities.refunds, ...refunds } } };
}
const atProvider = (method: string) => `Refund ${money(2592)} for ${method} with the payment provider. This till can't do it or check it.`;

it('row 1: a cheaper sale on a card without part refunds is discarded from the cart, with the refund on the terminal', async () => {
  const id = await resumeCheaper({}, [paymentMethodOf('cash'), bankCard({ partial: false })]);
  expect(screen.getByTestId(tender).textContent).toBe(`Discard and pay back ${money(2592)}`);
  click(cart);
  expect(screen.getByTestId(`${cart}-dialog`).textContent).toContain(`Refund on Bank terminal: ${money(2592)}. Do this on the terminal.`);
  click(`${cart}-dialog-confirm`);
  expect(await screen.findByTestId('cart-empty')).toBeTruthy();
  expect((await db!.pos_orders.findOne(id).exec())!.toJSON().payments).toMatchObject([{ amountMinor: 0, paidBackMinor: 2592, paidBackKind: 'terminal_refund_owed' }]);
});

it('rows 3 and 4: a reader payment offers the discard only after the provider says it is taken, and names the provider', async () => {
  await resumeCheaper({ reader: true }, [paymentMethodOf('cash'), bankCard({})]);
  const refused = () => screen.getByTestId('tender-pay-back-refused').textContent;
  expect(refused()).toBe(overpaidOnReader(money(282)!));
  expect(screen.queryByTestId(cart)).toBeNull();
  const driver = { ...createSimulatedDriver(), void: async () => ({ ok: false as const, reason: 'already_captured' }) };
  await act(async () => { await till.cancelReopenedHold({ legId: till.order.payments[0].id, driver }); });
  expect(refused()).toBe(overpaidCaptured(money(282)!));
  click(tender);
  const { textContent } = screen.getByTestId(`${tender}-dialog`);
  expect(textContent).toContain(atProvider('Bank terminal'));
  expect(textContent).not.toContain('Do this on the terminal');
});

it('row 10: a method the till does not know is named by its id', async () => {
  await resumeCheaper({ methodId: 'gift-card' }, [paymentMethodOf('cash')]);
  click(cart);
  expect(screen.getByTestId(`${cart}-dialog`).textContent).toContain(atProvider('gift-card'));
});

// Part 3 of #3215: "words row N" is a row of that part's own table.
const refused = () => screen.queryByTestId('tender-pay-back-refused')?.textContent;
const addCash = () => act(() => { till.setTender({ method: 'cash', amountMinor: 500 }); });
/** What the ledger's Cancel payment button calls on the newest payment. */
const giveBack = () => act(() => { expect(till.voidTender(till.order.payments.at(-1)!.id)).toBe(true); });
async function expectNewPaymentFirst() {
  const sentence = overpaidNewPayment(money(282)!);
  expect(refused()).toBe(sentence);
  expect(screen.queryByTestId('tender-change')).toBeNull();
  await act(async () => { await till.complete(); });
  expect(till.error).toBe(sentence);
  // The pane's one line and the cart's own error alert.
  expect(screen.getAllByText(sentence)).toHaveLength(2);
  for (const id of [cart, tender]) expect(screen.queryByTestId(id)).toBeNull();
}

it('words rows 4 and 5: the new cash goes back first, then the discard is offered', async () => {
  await resumeCheaper({}, [paymentMethodOf('cash'), bankCard({ partial: false })]);
  addCash();
  await expectNewPaymentFirst();
  giveBack();
  expect(refused()).toBe(overpaidNotRefundable(money(282)!, 'Bank terminal'));
  click(tender);
  expect(screen.getByTestId(`${tender}-dialog`).textContent).toContain(`Refund on Bank terminal: ${money(2592)}. Do this on the terminal.`);
});

it('words rows 6 and 7: the same beside a reader payment already taken; the toast then says what the dialog said', async () => {
  await resumeCheaper({ reader: true }, [paymentMethodOf('cash'), bankCard({})]);
  const driver = { ...createSimulatedDriver(), void: async () => ({ ok: false as const, reason: 'already_captured' }) };
  await act(async () => { await till.cancelReopenedHold({ legId: till.order.payments[0].id, driver }); });
  addCash();
  await expectNewPaymentFirst();
  giveBack();
  expect(refused()).toBe(overpaidCaptured(money(282)!));
  click(tender);
  expect(screen.getByTestId(`${tender}-dialog`).textContent).toContain(atProvider('Bank terminal'));
  click(`${tender}-dialog-confirm`);
  const notice = await screen.findByTestId('paid-back-toast');
  expect(notice.textContent).toContain(atProvider('Bank terminal'));
  expect(notice.textContent).not.toContain('terminal now');
});

it.each([
  ['a provider refund', [{ minor: 2592, method: 'gift-card', atProvider: true as const }], [atProvider('gift-card')]],
  ['a terminal refund', [{ minor: 800, method: 'Desk card' }], [`Refund ${money(800)} on the Desk card terminal now.`]],
  ['one of each', [{ minor: 2592, method: 'gift-card', atProvider: true as const }, { minor: 800, method: 'Desk card' }],
    [atProvider('gift-card'), `Refund ${money(800)} on the Desk card terminal now.`]],
])('the toast: %s', (_name, refunds, lines) => {
  const { rerender } = render(<PaidBackToast paidBack={null} />);
  rerender(<PaidBackToast paidBack={{ currency, totalMinor: 3392, refunds, seq: 1 }} />);
  for (const line of lines) expect(within(toast()!).getByText(line)).toBeTruthy();
  expect(within(toast()!).getAllByText(/^Refund/)).toHaveLength(lines.length);
});

// FINISHED-ELSEWHERE-MONEY-OUT: another copy of the refused sale is stored as finished (S) and has settled its money. "OUT row N" is a row of
// that spec's combination table; the rows about the hook's answers are in pos's use-sale-reopen-cheaper-discard.test.tsx.
const orders = async () => (await db!.pos_orders.find().exec()).map((doc) => doc.toMutableJSON());
/** Stores S. `held`: the cash of the copy that S holds too, stored as finalize does: a new id, the same time. */
const finishElsewhere = (id: string, held: Order['payments'] = []) => act(async () => {
  const { error: _error, ...row } = (await orders()).find((order) => order.id === id)!;
  await db!.pos_orders.insert({ ...row, id: uuidv7(), commandId: uuidv7(), saleId: id, syncStatus: 'pending',
    payments: [...row.payments, ...held.map(({ amountMinor, takenAt }) => ({ ...row.payments[0], id: uuidv7(), method: 'cash' as const, amountMinor, takenAt }))] });
  await new Promise((resolve) => setTimeout(resolve, 20));
});
const wholeCard = () => [paymentMethodOf('cash'), bankCard({ partial: false })];
/** The copies of rows 1 and 3. */
const cheaperCash = () => resumeCheaper({ method: 'cash' }, wholeCard()), cheaperCard = () => resumeCheaper({}, wholeCard());
const line = (id: string) => screen.queryByTestId(id)?.textContent ?? null;
const alerts = (sentence: string) => screen.queryAllByText(sentence).map((alert) => [alert.getAttribute('data-testid'), alert.getAttribute('role')]);
const paneSays = [['tender-finished-elsewhere', 'alert']], cartSays = [['cart-finished-elsewhere', 'alert']];
/** What the pane, the cart and the ledger's totals say about money to hand out, but the discard and the gone line. */
const moneyOut = () => ['tender-change', 'tender-pay-back-0', 'tender-refund-due', 'tender-pay-back-refused',
  'tender-ledger-change', 'tender-ledger-pay-back-0', 'tender-ledger-refund-due'].filter((id) => line(id) !== null);
const goneText = () => line(`cart-line-${till.order.lineItems[0].id}-unavailable`);
const offers = () => [cart, tender].filter((id) => line(id) !== null);

it('OUT row 1 cheaper, cash, S stored: the pane shows no pay-back and no headline, only that the sale was finished', async () => {
  await finishElsewhere(await cheaperCash());
  expect(moneyOut()).toEqual([]);
  expect(line('paid-headline')).toBeNull();
  expect(alerts(SALE_FINISHED_ELSEWHERE_OPEN)).toEqual(paneSays);
});

it('OUT row 2 the same without S: the pay-back shows', async () => {
  await cheaperCash();
  expect(line('tender-pay-back-0')).toBe(`Return ${money(282)} in cash`);
  expect(line('tender-finished-elsewhere')).toBeNull();
});

it('OUT row 3 cheaper, a card without part refunds, S stored: no refused pay-back, and no discard in the pane or the cart', async () => {
  await finishElsewhere(await cheaperCard());
  expect.soft(offers()).toEqual([]);
  expect.soft(moneyOut()).toEqual([]);
  expect(line('paid-headline')).toBeNull();
  expect(alerts(SALE_FINISHED_ELSEWHERE_OPEN)).toEqual(paneSays);
});

it('OUT row 4 the same without S: the headline and both buttons', async () => {
  await cheaperCard();
  expect(offers()).toEqual([cart, tender]);
  expect(line('tender-pay-back-refused')).toBe(overpaidNotRefundable(money(282)!, 'Bank terminal'));
});

it.each([cart, tender])('OUT row 5 S arrives while the dialog of %s is open: the dialog and the button go, and nothing is written', async (button) => {
  const id = await cheaperCard(), [original] = await orders();
  click(button);
  expect(line(`${button}-dialog`)).toContain(money(2592));
  await finishElsewhere(id);
  expect(line(`${button}-dialog`)).toBeNull();
  expect(line(`${button}-dialog-confirm`)).toBeNull();
  expect(offers()).toEqual([]);
  expect(await orders()).toHaveLength(2);
  expect((await orders()).find((order) => order.id === id)).toStrictEqual(original);
  expect(toast()).toBeNull();
});

it('OUT row 7 gone, S stored: no discard, and the pane does not say to refund the customer', async () => {
  const id = await resumeSale();
  act(() => till.startTender('cash'));
  await finishElsewhere(id);
  expect.soft(offers()).toEqual([]);
  expect.soft(line('tender-line-unavailable')).toBeNull();
  expect(alerts(SALE_FINISHED_ELSEWHERE_OPEN)).toEqual(paneSays);
});

it('OUT row 8 gone without S: the discard and the gone line show', async () => {
  await resumeSale();
  act(() => till.startTender('cash'));
  expect(offers()).toEqual([cart, tender]);
  expect(line('tender-line-unavailable')).toMatch(/Discard this sale and refund the customer\.$/);
});

it.each([['cash', cheaperCash], ['a card without part refunds', cheaperCard]])('OUT row 11 cheaper, %s, S stored: the ledger totals show no money to hand out', async (_name, copy) => {
  ledgerInCart = true;
  const id = await copy(), lead = line('tender-ledger-lead');
  expect(screen.getByTestId('tender-ledger-totals')).toBeTruthy();
  await finishElsewhere(id);
  expect(moneyOut()).toEqual([]);
  // The remaining line stays as it is.
  expect(line('tender-ledger-lead')).toBe(lead);
});

it('OUT row 12 the same without S: the ledger totals show the pay-back', async () => {
  ledgerInCart = true;
  await cheaperCash();
  expect(moneyOut()).toEqual(['tender-pay-back-0', 'tender-ledger-pay-back-0']);
  expect(line('tender-ledger-pay-back-0')).toBe(`Return ${money(282)} in cash`);
});

// FINISHED-ELSEWHERE-CHANGE: "CHG row N" is a row of that spec's table. The change of cash taken here that S does not hold is still owed.
const noteCash = { method: 'cash' as const, amountMinor: 200, tenderedMinor: 500, changeMinor: 300, takenAt: '2026-12-05T10:00:00.000Z' };
const laterCash = { ...noteCash, amountMinor: 100, changeMinor: 400, takenAt: '2026-12-05T10:01:00.000Z' };
/** A copy with this new cash, its ledger in the cart. */
const copyWith = (added: Partial<Order['payments'][number]>[], priceMinor?: number) => {
  ledgerInCart = true;
  return resumeCheaper({}, [paymentMethodOf('cash'), bankCard({})], added, priceMinor);
};
/** The pane and the ledger show this change, and nothing else to hand out; null: no change either. */
function expectOnlyChange(minor: number | null) {
  expect.soft(moneyOut()).toEqual(minor === null ? [] : ['tender-change', 'tender-ledger-change']);
  expect.soft(line('tender-change')).toBe(minor === null ? null : `Change ${money(minor)}`);
  expect.soft(line('tender-ledger-change')).toBe(minor === null ? null : `Change${money(minor)}`);
  expect(line('paid-headline')).toBeNull();
}

it('CHG row 1 cheaper, with new cash that S does not hold: its change and nothing else to hand out, and the cancel view lists the new cash', async () => {
  const id = await copyWith([noteCash]);
  await finishElsewhere(id);
  expectOnlyChange(300);
  expect(alerts(SALE_FINISHED_ELSEWHERE_PAID)).toEqual(paneSays);
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Back' })); });
  expect(screen.getByTestId('tender-cancel-view')).toBeTruthy();
  expect(screen.getAllByTestId(/^tender-cancel-leg-/).map((row) => row.getAttribute('data-testid'))).toEqual([`tender-cancel-leg-${till.order.payments[1].id}`]);
});

it('CHG row 2 the same cash, and S holds it too: nothing to hand out', async () => {
  const id = await copyWith([noteCash]);
  await finishElsewhere(id, [till.order.payments[1]]);
  expect(till.heldElsewhere).toEqual([till.order.payments[1].id]);
  expect(alerts(SALE_FINISHED_ELSEWHERE_OPEN)).toEqual(paneSays);
  expectOnlyChange(null);
});

it('CHG row 3 the same cash without S: the change and the pay-back', async () => {
  await copyWith([noteCash]);
  expect(moneyOut()).toEqual(['tender-change', 'tender-pay-back-0', 'tender-ledger-change', 'tender-ledger-pay-back-0']);
  expect(line('tender-ledger-change')).toBe(`Change${money(300)}`);
});

it('CHG row 4 cheaper, no new payment, S stored: nothing to hand out', async () => {
  await finishElsewhere(await copyWith([]));
  expect(alerts(SALE_FINISHED_ELSEWHERE_OPEN)).toEqual(paneSays);
  expectOnlyChange(null);
});

it('CHG row 5 dearer, new cash for a part of it that S does not hold: its change, with an amount left', async () => {
  const id = await copyWith([laterCash], 3000);
  await finishElsewhere(id);
  expect(till.order.balanceDueMinor).toBe(308);
  expect(alerts(SALE_FINISHED_ELSEWHERE_PAID)).toEqual(paneSays);
  expectOnlyChange(400);
});

it('CHG row 6 two new cash payments, and S holds the first only: the change of the second', async () => {
  const id = await copyWith([noteCash, laterCash]);
  await finishElsewhere(id, [till.order.payments[1]]);
  expect(till.heldElsewhere).toEqual([till.order.payments[1].id]);
  expectOnlyChange(400);
});

it('CHG row 7 row 1, then the cash is voided: no change', async () => {
  await finishElsewhere(await copyWith([noteCash]));
  giveBack();
  expect(till.order.payments[1]).toMatchObject({ status: 'voided', changeMinor: 300 });
  expect(alerts(SALE_FINISHED_ELSEWHERE_OPEN)).toEqual(paneSays);
  expectOnlyChange(null);
});

it('CHG row 8 the change of the reopened payment itself is not shown', async () => {
  await copyWith([noteCash]);
  const [reopened, cash] = till.order.payments, order = { ...till.order, payments: [{ ...reopened, changeMinor: 700 }, cash] };
  expect(reopened.reopened).toBe(true);
  expect(copyChangeMinor(order, [])).toBe(300);
  expect(copyChangeMinor(order, [cash.id])).toBe(0);
  expect(copyChangeMinor(order, undefined)).toBe(300);
  expect(copyChangeMinor({ ...order, payments: [{ ...cash, locked: true }] }, [])).toBe(0);
});

/** Rows 3 and 7 in the cart. */
const inCart = [['cheaper', async () => { const id = await cheaperCard(); act(() => till.cancelTender()); return id; }], ['gone', () => resumeSale()]] as const;
it.each(inCart)('OUT row 14 %s, S stored, in the cart: the footer says once that the sale was finished, and no line says to refund', async (_name, copy) => {
  await finishElsewhere(await copy());
  expect(till.stage.kind).toBe('cart');
  expect(within(screen.getByTestId('cart-footer')).getByTestId('cart-finished-elsewhere')).toBeTruthy();
  expect(alerts(SALE_FINISHED_ELSEWHERE_OPEN)).toEqual(cartSays);
  expect(offers()).toEqual([]);
  expect(goneText()).toBeNull();
  act(() => { expect(till.closeSale()).toBe(SALE_FINISHED_ELSEWHERE_OPEN); });
  // A host puts the refusal in `sale.error`, as newSale() does.
  act(() => till.newSale());
  expect(till.error).toBe(SALE_FINISHED_ELSEWHERE_OPEN);
  expect(alerts(SALE_FINISHED_ELSEWHERE_OPEN)).toEqual(cartSays);
});

it.each(inCart)('OUT row 15 %s: without S, and in the tender stage with it, the cart says nothing about it', async (name, copy) => {
  const id = await copy();
  expect(line('cart-finished-elsewhere')).toBeNull();
  expect(offers()).toEqual([cart]);
  if (name === 'gone') expect(goneText()).toMatch(/refund the customer\.$/);
  await finishElsewhere(id);
  act(() => till.startTender('cash'));
  expect(till.stage.kind).toBe('tender');
  expect(line('cart-finished-elsewhere')).toBeNull();
  expect(alerts(SALE_FINISHED_ELSEWHERE_OPEN)).toEqual(paneSays);
});
