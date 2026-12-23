import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { createRxDatabase, type RxCollection, type RxDatabase } from 'rxdb';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import { formatMoney, paymentMethodOf, type PaymentMethodDescriptor } from '@tallyui/core';
import {
  addRegisterSessionCollection, createOrderBuilder, createSimulatedDriver, DISCARD_PAY_BACK_DONE, discardLegNotRefundable, finalizeOrder, overpaidCaptured, overpaidNewPayment, overpaidNotRefundable, overpaidOnReader,
  orderDraftSchema, posOrderCollection, reopenRefusedOrder, TaxProvider, taxProviderProps, useSale, writeOrderDraft,
  type PosOrder, type RegisterSessionCollection,
} from '@tallyui/pos';
import { PortalHost } from '@tallyui/primitives';
import { Cart } from '../sale/cart';
import { Tender } from '../sale/tender';
import { useTender } from '../sale/use-tender';
import { PaidBackToast } from '../shell/paid-back-toast';
import { pricing } from './sale-harness';

type Database = RxDatabase<{ pos_orders: RxCollection<PosOrder>; order_drafts: RxCollection; register_sessions: RegisterSessionCollection }>;
let db: Database | undefined, till: ReturnType<typeof useSale>;
const registerId = 'register-a', sessionId = 'session-a', currency = 'EUR', capabilities = { orderCreate: 12, cashRounding: true };
const money = (amount: number) => formatMoney({ amount, currency });
const cart = 'cart-discard-pay-back', tender = 'tender-discard-pay-back';
const click = (id: string) => fireEvent.click(screen.getByTestId(id));
const toast = () => screen.queryByTestId('paid-back-toast');

afterEach(async () => { cleanup(); vi.useRealTimers(); await db?.remove(); db = undefined; });

function Till({ database, methods }: { database: Database; methods: PaymentMethodDescriptor[] }) {
  till = useSale(pricing, { registerId, cashierRef: 'cashier', capabilities, drafts: database.order_drafts, orders: database.pos_orders,
    paymentMethods: methods, session: { id: sessionId, sessions: database.register_sessions } });
  const state = useTender(till, methods);
  return <><Cart sale={till} /><Tender sale={till} tender={state} methods={methods} /><PaidBackToast paidBack={till.paidBack} /><PortalHost /></>;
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

/** A `total_mismatch` sale of 25.92 whose line now costs 23.10: no payment here can give the 2.82 back (#3215). */
async function resumeCheaper(leg: { methodId?: string; reader?: boolean }, methods: PaymentMethodDescriptor[]) {
  const raw: RxDatabase = await createRxDatabase({ name: `cheaperui${Math.random().toString(36).slice(2)}`,
    storage: wrappedValidateAjvStorage({ storage: getRxStorageMemory() }), multiInstance: false });
  await raw.addCollections({ pos_orders: posOrderCollection(), order_drafts: { schema: orderDraftSchema } });
  await addRegisterSessionCollection(raw);
  db = raw as unknown as Database;
  await db.register_sessions.insert({ id: sessionId, register_id: registerId, status: 'open', opened_at_gmt: '2026-12-05T08:00:00Z', counted_float_minor: 200 });
  const taxContext = { pricesIncludeTax: false, getTaxRatePpm: () => 0 };
  const builder = createOrderBuilder({ currency, taxContext });
  builder.addLine({ productId: 'mug', variantId: 'mug', name: 'Mug', unitPrice: { amount: 2592, currency } });
  builder.addPayment({ method: 'external', methodId: leg.methodId, amountMinor: 2592, sessionId,
    ...(leg.reader ? { id: '0197a000-0000-7000-8000-000000000001', captureMode: 'server', paymentIntentId: 'intent' } : {}) });
  const row = finalizeOrder(builder.getSnapshot(), { capabilities, registerId });
  await db.pos_orders.insert({ ...row, lines: [{ ...row.lines[0], unitPriceMinor: 2310, netMinor: 2310 }], sessionId,
    syncStatus: 'rejected', error: { code: 'total_mismatch', message: 'x' } });
  const id = await reopenRefusedOrder(row.id, { orders: db.pos_orders, drafts: db.order_drafts, sessions: db.register_sessions, taxContext,
    variantGone: () => false, capabilities, paymentMethods: methods });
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
