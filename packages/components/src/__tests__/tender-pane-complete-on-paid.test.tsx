// #1955 Q1 (desk 2026-12-10): the combination table for TenderPane's opt-in `completeOnPaid`.
// complete is counted through the pane's sale: Pane hands TenderPane `{ ...sale, complete, addTender }`, where both are
// vi.fn wrappers around the real useSale members, so the automatic call and every Complete sale / Retry press count.
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createRxDatabase, type RxDatabase } from 'rxdb';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import { defaultPaymentMethods, formatMoney, paymentMethodOf, type PaymentMethodDescriptor } from '@tallyui/core';
import {
  createOrderBuilder, createPaymentDriverRegistry, createSimulatedDriver, createTaxContext, orderDraftSchema, PaymentStateUnknownError, SIMULATED_PROVIDER,
  TaxProvider, taxProviderProps, useSale, uuidv7, writeOrderDraft, type CollectResult, type Payment, type PaymentDriver,
} from '@tallyui/pos';
import { closingByRegister } from '@tallyui/pos/register/closing';
import { TenderPane, type TenderPaneProps } from '../sale/tender-pane';
import { TenderLedger } from '../sale/tender-ledger';
import { Tender } from '../sale/tender';
import { claimTake, releaseTake } from '../sale/take-in-flight';
import { claimVoid, releaseVoid } from '../sale/void-in-flight';
import { useTender } from '../sale/use-tender';
import { blue, pricing, SaleHarness, sale, traits } from './sale-harness';

type Props = Omit<TenderPaneProps, 'sale' | 'state' | 'dispatch'>;
type Completed = NonNullable<Parameters<typeof SaleHarness>[0]['onSaleCompleted']>;
const cash = paymentMethodOf('cash');
const card = paymentMethodOf('external');
const reader: PaymentMethodDescriptor = {
  ...paymentMethodOf('external'), id: 'reader', title: 'Simulated card reader',
  capture: { mode: 'device', provider: SIMULATED_PROVIDER, hardware: { discovery: 'sdk', transports: [{ transport: 'bluetooth', offline: 'none', tips: 'none' }] } },
};
const money = (amount: number) => formatMoney({ amount, currency: 'EUR' });
const press = (id: string) => fireEvent.click(screen.getByTestId(id));
const enter = (minor: number) => { for (const digit of String(minor)) press(`tender-keypad-key-${digit}`); };
const entry = () => screen.getByTestId('tender-entry-amount').textContent;
const label = () => screen.getByTestId('tender-complete').textContent;
const take = async () => { await act(async () => { press('tender-take'); }); };
/** The sale's legs: the receipt's order once completed, else the builder's. */
const legs = () => sale.stage.kind === 'receipt' ? sale.stage.order.payments : sale.order.payments;

let complete: ReturnType<typeof vi.fn<() => Promise<void>>>;
let addTender: ReturnType<typeof vi.fn<(input: Parameters<typeof sale.addTender>[0]) => string | null>>;
/** The most legs the sale held at any render of the row. */
let mostLegs = 0;
/** The restored rows' drafts (Y4-Y6). */
let db: RxDatabase | undefined;
beforeEach(() => {
  complete = vi.fn(() => sale.complete());
  addTender = vi.fn((input) => sale.addTender(input));
  mostLegs = 0;
});
afterEach(async () => { cleanup(); closingByRegister.delete('register-1'); await db?.remove(); db = undefined; });

function Pane(props: Props) {
  const { state, dispatch } = useTender(sale, props.methods);
  mostLegs = Math.max(mostLegs, sale.order.payments.length);
  return <>
    <TenderPane sale={{ ...sale, complete, addTender }} state={state} dispatch={dispatch} {...props} />
    {props.ledger === false ? <TenderLedger sale={sale} methods={props.methods} drivers={props.drivers} /> : null}
  </>;
}

/** A 10.00 sale in tender. `hidden` leaves the pane unmounted until the returned show(true); show's `next` rerenders with other props. `wrapper` renders Tender instead of Pane. */
function start(props: Props = {}, { onSaleCompleted, hidden = false, wrapper = false, totalMinor = 1000, method = 'cash' }: { onSaleCompleted?: Completed; hidden?: boolean; wrapper?: boolean; totalMinor?: number; method?: 'cash' | 'external' } = {}) {
  const tree = (shown: boolean, next: Props = props) => <SaleHarness settings={{ ...pricing, taxRatesPpm: { default: 0 } }} capabilities={{ orderCreate: 12, cashRounding: true }} onSaleCompleted={onSaleCompleted}>
    {(current) => !shown ? null : wrapper ? <Tender sale={{ ...current, complete, addTender }} {...next} /> : <Pane {...next} />}
  </SaleHarness>;
  const root = render(tree(!hidden));
  act(() => sale.add(blue, traits));
  act(() => sale.setUnitPrice(sale.order.lineItems[0].id, totalMinor));
  act(() => sale.startTender(method));
  return (shown: boolean, next?: Props) => root.rerender(tree(shown, next));
}

/** Complete sale goes off and on again (a take claim held, then released) after a failed complete: no second automatic complete. */
async function offAndOn() {
  const calls = complete.mock.calls.length;
  act(() => { claimTake(sale.order.id); });
  expect(screen.getByTestId('tender-complete').getAttribute('aria-disabled')).toBe('true');
  await act(async () => { releaseTake(sale.order.id); });
  expect(screen.getByTestId('tender-complete').getAttribute('aria-disabled')).not.toBe('true');
  expect(complete).toHaveBeenCalledTimes(calls);
  expect(label()).toBe('Retry');
}

function later() {
  let resolve!: (value: boolean) => void;
  const hook = vi.fn<NonNullable<Props['beforeTake']>>(() => new Promise<boolean>((done) => { resolve = done; }));
  return { hook, settle: async (value: boolean) => { await act(async () => { resolve(value); }); } };
}

async function connect(driver: PaymentDriver, id: string) {
  await act(async () => {
    const [found] = (await driver.discoverReaders!('bluetooth')).filter((r) => r.id === id);
    await driver.connect!(found, null);
  });
}

/** The simulated reader (terminal test's driver, zero timing) connected to `id`, with its tile picked. */
async function startOn(id: string) {
  const driver = createSimulatedDriver({ timing: { connectMs: 0, decisionMs: 0, readWindowMs: 0 } });
  const drivers = createPaymentDriverRegistry();
  drivers.register(driver);
  start({ completeOnPaid: true, methods: [...defaultPaymentMethods(), reader], drivers });
  await connect(driver, id);
  press('tender-method-reader');
}

it('C1: without completeOnPaid a paying cash Take leaves Complete sale to the cashier', { timeout: 20_000 }, async () => {
  start();
  await take();
  expect(legs()).toMatchObject([{ method: 'cash', amountMinor: 1000 }]);
  expect(sale.order.balanceDueMinor).toBe(0);
  expect(sale.stage.kind).toBe('tender');
  expect(complete).not.toHaveBeenCalled();
  expect(label()).toBe('Complete sale');
});

it('C2: a cash Take of exactly 10.00 completes the sale once', { timeout: 20_000 }, async () => {
  start({ completeOnPaid: true });
  await take();
  expect(complete).toHaveBeenCalledTimes(1);
  expect(sale.stage.kind).toBe('receipt');
  expect(legs()).toMatchObject([{ method: 'cash', amountMinor: 1000 }]);
  expect(legs()).toHaveLength(1);
});

it('C3: a cash Take with 12.00 entered on 10.00 completes once with 2.00 change', { timeout: 20_000 }, async () => {
  start({ completeOnPaid: true });
  enter(1200);
  expect(screen.getByTestId('tender-entry-hint').textContent).toBe(`Change ${money(200)}`);
  await take();
  expect(complete).toHaveBeenCalledTimes(1);
  expect(sale.stage.kind).toBe('receipt');
  expect(legs()).toHaveLength(1);
  expect(legs()[0]).toMatchObject({ method: 'cash', amountMinor: 1000, tenderedMinor: 1200 });
});

it('C4: a card (external) Take of 10.00 completes once', { timeout: 20_000 }, async () => {
  start({ completeOnPaid: true, methods: [cash, card] });
  press(`tender-method-${card.id}`);
  await take();
  expect(complete).toHaveBeenCalledTimes(1);
  expect(sale.stage.kind).toBe('receipt');
  expect(legs()).toMatchObject([{ method: 'external', amountMinor: 1000 }]);
  expect(legs()).toHaveLength(1);
});

it('C5: a split completes only on the leg that clears the balance', { timeout: 20_000 }, async () => {
  start({ completeOnPaid: true, methods: [cash, card] });
  press(`tender-method-${card.id}`);
  enter(400);
  await take();
  expect(complete).not.toHaveBeenCalled();
  expect(sale.stage.kind).toBe('tender');
  expect(sale.order.balanceDueMinor).toBe(600);
  press(`tender-method-${cash.id}`);
  expect(entry()).toBe(money(600));
  await take();
  expect(complete).toHaveBeenCalledTimes(1);
  expect(sale.stage.kind).toBe('receipt');
  expect(legs().map((leg) => [leg.method, leg.amountMinor])).toEqual([['external', 400], ['cash', 600]]);
});

it('C6: a beforeTake false takes and completes nothing; a later true completes once', { timeout: 20_000 }, async () => {
  const { hook, settle } = later();
  start({ completeOnPaid: true, beforeTake: hook });
  await take();
  await settle(false);
  expect(sale.order.payments).toHaveLength(0);
  expect(complete).not.toHaveBeenCalled();
  expect(sale.stage.kind).toBe('tender');
  await take();
  await settle(true);
  await waitFor(() => expect(sale.stage.kind).toBe('receipt'));
  expect(hook).toHaveBeenCalledTimes(2);
  expect(complete).toHaveBeenCalledTimes(1);
  expect(legs()).toMatchObject([{ method: 'cash', amountMinor: 1000 }]);
});

it('C7 (the pin): a failed save keeps the one leg and offers Retry, which completes without a second charge or tender row', { timeout: 20_000 }, async () => {
  const onSaleCompleted = vi.fn<Completed>().mockImplementationOnce(() => { throw new Error('disk full'); }).mockResolvedValue(undefined);
  start({ completeOnPaid: true }, { onSaleCompleted });
  await take();
  expect(complete).toHaveBeenCalledTimes(1);
  expect(onSaleCompleted).toHaveBeenCalledTimes(1);
  expect(sale.stage.kind).toBe('tender');
  expect(sale.order.payments).toHaveLength(1);
  expect(sale.order.payments[0]).toMatchObject({ method: 'cash', amountMinor: 1000 });
  expect(label()).toBe('Retry');
  expect(screen.getAllByRole('alert').map((alert) => alert.textContent)).toContain('The sale could not be saved: disk full');
  expect(screen.queryByTestId('tender-take')).toBeNull();
  await offAndOn();
  await act(async () => { press('tender-complete'); });
  expect(sale.stage.kind).toBe('receipt');
  expect(legs()).toHaveLength(1);
  expect(onSaleCompleted).toHaveBeenCalledTimes(2);
  expect(onSaleCompleted.mock.calls[1][0].id).toBe(onSaleCompleted.mock.calls[0][0].id);
  expect(complete).toHaveBeenCalledTimes(2);
  // Never a second charge or a second tender row, at any render of the row.
  expect(addTender).toHaveBeenCalledTimes(1);
  expect(mostLegs).toBe(1);
});

it('C8: a refused complete (register closing) keeps the leg and offers Retry; Retry completes once the close ends', { timeout: 20_000 }, async () => {
  closingByRegister.set('register-1', new Map([[{}, new Promise(() => {}) as never]]));
  start({ completeOnPaid: true });
  await take();
  expect(complete).toHaveBeenCalledTimes(1);
  expect(sale.stage.kind).toBe('tender');
  expect(sale.order.payments).toHaveLength(1);
  expect(label()).toBe('Retry');
  expect(screen.getAllByRole('alert').map((alert) => alert.textContent)).toContain('The register is closing. Wait for the close to finish, then try again.');
  await offAndOn();
  closingByRegister.delete('register-1');
  await act(async () => { press('tender-complete'); });
  expect(sale.stage.kind).toBe('receipt');
  expect(complete).toHaveBeenCalledTimes(2);
  expect(legs()).toHaveLength(1);
  expect(addTender).toHaveBeenCalledTimes(1);
  expect(mostLegs).toBe(1);
});

it('C9: a sale already paid when the pane mounts keeps the Complete sale press', { timeout: 20_000 }, async () => {
  const show = start({ completeOnPaid: true }, { hidden: true });
  act(() => { sale.addTender({ method: 'cash', amountMinor: 1000 }); });
  expect(sale.order.balanceDueMinor).toBe(0);
  await act(async () => { show(true); });
  expect(complete).not.toHaveBeenCalled();
  expect(sale.stage.kind).toBe('tender');
  expect(label()).toBe('Complete sale');
  await act(async () => { press('tender-complete'); });
  expect(complete).toHaveBeenCalledTimes(1);
  expect(sale.stage.kind).toBe('receipt');
});

it('C10: a partial leg voided, then a paying Take, completes once, only after the last Take', { timeout: 20_000 }, async () => {
  start({ completeOnPaid: true });
  enter(400);
  await take();
  const first = sale.order.payments[0].id;
  expect(sale.order.balanceDueMinor).toBe(600);
  await act(async () => { press(`tender-leg-${first}-void`); });
  expect(sale.order.balanceDueMinor).toBe(1000);
  expect(complete).not.toHaveBeenCalled();
  expect(sale.stage.kind).toBe('tender');
  expect(entry()).toBe(money(1000));
  await take();
  expect(complete).toHaveBeenCalledTimes(1);
  expect(sale.stage.kind).toBe('receipt');
  expect(legs()).toMatchObject([{ method: 'cash', amountMinor: 1000 }]);
});

it('C11: a cash due rounded to nothing (zeroDue) completes once', { timeout: 20_000 }, async () => {
  start({ completeOnPaid: true, methods: [{ ...cash, defaults: { ...cash.defaults, rounding: { incrementMinor: 10, mode: 'down' } } }, card] });
  act(() => { sale.addTender({ method: 'external', amountMinor: 997 }); });
  expect(complete).not.toHaveBeenCalled();
  await take();
  expect(complete).toHaveBeenCalledTimes(1);
  expect(sale.stage.kind).toBe('receipt');
  expect(legs()).toMatchObject([{ method: 'external', amountMinor: 997 }]);
  expect(legs()).toHaveLength(1);
});

it('C12: a terminal collect captured for the full amount completes once', { timeout: 20_000 }, async () => {
  await startOn('sim-approve');
  await take();
  await waitFor(() => expect(sale.stage.kind).toBe('receipt'));
  expect(complete).toHaveBeenCalledTimes(1);
  expect(legs()).toHaveLength(1);
  expect(legs()[0]).toMatchObject({ methodId: 'reader', status: 'captured', amountMinor: 1000 });
});

it('C13: a declined terminal collect completes nothing', { timeout: 20_000 }, async () => {
  await startOn('sim-decline');
  await take();
  await waitFor(() => expect(screen.getByTestId('terminal-leg-status').textContent).toContain('Payment failed'));
  expect(sale.order.payments[0].status).toBe('failed');
  expect(complete).not.toHaveBeenCalled();
  expect(sale.stage.kind).toBe('tender');
});

it('C2b: while the automatic complete is saving, the button reads Complete sale, never Retry', { timeout: 20_000 }, async () => {
  let saved!: () => void;
  const onSaleCompleted = vi.fn<Completed>(() => new Promise<void>((done) => { saved = done; }));
  start({ completeOnPaid: true }, { onSaleCompleted });
  await take();
  expect(complete).toHaveBeenCalledTimes(1);
  expect(onSaleCompleted).toHaveBeenCalledTimes(1);
  expect(sale.stage.kind).toBe('tender');
  expect(sale.error).toBeNull();
  expect(label()).toBe('Complete sale');
  await act(async () => { saved(); });
  expect(sale.stage.kind).toBe('receipt');
  expect(complete).toHaveBeenCalledTimes(1);
  expect(legs()).toHaveLength(1);
});

it('C6b: a refused Take (addTender gives no leg) never arms the automatic complete', { timeout: 20_000 }, async () => {
  start({ completeOnPaid: true });
  addTender.mockImplementationOnce(() => null);
  await take();
  expect(screen.getAllByRole('alert').map((alert) => alert.textContent)).toContain("That payment wasn't taken: nothing is due, or the amount isn't valid.");
  expect(sale.order.payments).toHaveLength(0);
  // The host pays the sale, not the pane: Complete sale stays the cashier's press.
  await act(async () => { sale.addTender({ method: 'cash', amountMinor: 1000 }); });
  expect(sale.order.balanceDueMinor).toBe(0);
  expect(complete).not.toHaveBeenCalled();
  expect(sale.stage.kind).toBe('tender');
  expect(label()).toBe('Complete sale');
});

it('C14: a voided arming leg disarms: a host-recorded leg that clears the balance leaves Complete sale to the cashier', { timeout: 20_000 }, async () => {
  start({ completeOnPaid: true });
  enter(400);
  await take();
  const first = sale.order.payments[0].id;
  await act(async () => { press(`tender-leg-${first}-void`); });
  expect(sale.order.balanceDueMinor).toBe(1000);
  await act(async () => { sale.addTender({ method: 'cash', amountMinor: 1000 }); });
  expect(sale.order.balanceDueMinor).toBe(0);
  expect(complete).not.toHaveBeenCalled();
  expect(sale.stage.kind).toBe('tender');
  expect(label()).toBe('Complete sale');
  await act(async () => { press('tender-complete'); });
  expect(sale.stage.kind).toBe('receipt');
  expect(complete).toHaveBeenCalledTimes(1);
});

it('C15: an arming leg that still stands lets a host-recorded leg finish the sale, once, with no press', { timeout: 20_000 }, async () => {
  start({ completeOnPaid: true });
  enter(400);
  await take();
  expect(sale.order.balanceDueMinor).toBe(600);
  expect(complete).not.toHaveBeenCalled();
  await act(async () => { sale.addTender({ method: 'cash', amountMinor: 600 }); });
  expect(complete).toHaveBeenCalledTimes(1);
  expect(sale.stage.kind).toBe('receipt');
  expect(legs().map((leg) => leg.amountMinor)).toEqual([400, 600]);
});

it('C16: turning completeOnPaid off disarms a standing arm: a host-recorded leg that clears the balance leaves Complete sale to the cashier', { timeout: 20_000 }, async () => {
  const show = start({ completeOnPaid: true });
  enter(400);
  await take();
  expect(sale.order.balanceDueMinor).toBe(600);
  await act(async () => { show(true, { completeOnPaid: false }); });
  await act(async () => { sale.addTender({ method: 'cash', amountMinor: 600 }); });
  expect(sale.order.balanceDueMinor).toBe(0);
  expect(complete).not.toHaveBeenCalled();
  expect(sale.stage.kind).toBe('tender');
  expect(label()).toBe('Complete sale');
  await act(async () => { press('tender-complete'); });
  expect(sale.stage.kind).toBe('receipt');
  expect(complete).toHaveBeenCalledTimes(1);
});

async function checkPayment({ completeOnPaid = true, ledger = true, cashFirst = false, amountMinor = 1000, outcome = 'captured', answer, onSaleCompleted, beforeVoid, fillCard }: {
  completeOnPaid?: boolean; ledger?: boolean; cashFirst?: boolean; amountMinor?: number; outcome?: 'captured' | 'declined' | 'unknown'; answer?: Promise<CollectResult>; onSaleCompleted?: Completed;
  beforeVoid?: Props['beforeVoid']; fillCard?: boolean;
} = {}) {
  // The held-result driver of tender-pane-terminal.test.tsx (P1/P2), with tender-ledger-held.test.tsx's settle for Check payment.
  const server: PaymentMethodDescriptor = { ...reader, id: 'server-reader', capture: { mode: 'server', provider: SIMULATED_PROVIDER, hardware: null } };
  const settle = vi.fn<NonNullable<PaymentDriver['settle']>>();
  const driver: PaymentDriver = { ...createSimulatedDriver({ timing: { connectMs: 0, decisionMs: 0, readWindowMs: 0 } }), captureModes: ['server'], settle, collect: vi.fn().mockRejectedValue(new PaymentStateUnknownError('pi_1')) };
  const drivers = createPaymentDriverRegistry();
  drivers.register(driver);
  const props = { completeOnPaid, ledger, methods: [...defaultPaymentMethods(), server], drivers, beforeVoid, afterVoid: beforeVoid && vi.fn() };
  const show = start(props, { onSaleCompleted });
  await connect(driver, 'sim-approve');
  if (cashFirst) {
    enter(400);
    await take();
    expect(sale.order.balanceDueMinor).toBe(600);
  }
  press('tender-method-server-reader');
  if (amountMinor < sale.order.balanceDueMinor) enter(amountMinor);
  await take();
  const held = sale.order.payments[cashFirst ? 1 : 0];
  expect(held).toMatchObject({ status: 'pending', paymentIntentId: 'pi_1', amountMinor });
  expect(complete).not.toHaveBeenCalled();
  if (fillCard) act(() => sale.startTender('external'));
  if (answer) settle.mockReturnValue(answer);
  else if (outcome === 'unknown') settle.mockRejectedValue(new PaymentStateUnknownError('pi_1'));
  else settle.mockResolvedValue({ outcome, amountMinor, providerRefs: {}, receipt: {}, transport: 'bluetooth' });
  await act(async () => { press(`tender-leg-${held.id}-check`); });
  expect(settle).toHaveBeenCalledTimes(1);
  return { show, props, settle };
}

it('Z1: Check payment captures the full balance and completes once', { timeout: 20_000 }, async () => {
  await checkPayment();
  expect(complete).toHaveBeenCalledTimes(1);
  expect(sale.stage.kind).toBe('receipt');
  expect(legs()).toMatchObject([{ status: 'captured', amountMinor: 1000 }]);
});

it('Z2: Check payment captures the remaining 6.00 after 4.00 cash and completes once', { timeout: 20_000 }, async () => {
  await checkPayment({ cashFirst: true, amountMinor: 600 });
  expect(legs()[1].status).toBe('captured');
  expect(sale.stage.kind === 'receipt' && sale.stage.order.balanceDueMinor).toBe(0);
  expect(sale.stage.kind).toBe('receipt');
  expect(complete).toHaveBeenCalledTimes(1);
  expect(legs().map((leg) => leg.amountMinor)).toEqual([400, 600]);
});

it('Z3: Check payment captures 6.00 and only the remaining 4.00 cash completes', { timeout: 20_000 }, async () => {
  await checkPayment({ amountMinor: 600 });
  expect(legs()[0].status).toBe('captured');
  expect(sale.order.balanceDueMinor).toBe(400);
  expect(complete).not.toHaveBeenCalled();
  press(`tender-method-${cash.id}`);
  press('tender-quick-exact');
  expect(entry()).toBe(money(400));
  await take();
  expect(complete).toHaveBeenCalledTimes(1);
  expect(sale.stage.kind).toBe('receipt');
  expect(legs().map((leg) => leg.amountMinor)).toEqual([600, 400]);
});

it('Z4: a failed Check payment leaves the full amount due and Complete sale disabled', { timeout: 20_000 }, async () => {
  await checkPayment({ outcome: 'declined' });
  expect(legs()[0].status).toBe('failed');
  expect(sale.order.paidMinor).toBe(0);
  expect(sale.order.balanceDueMinor).toBe(1000);
  expect(complete).not.toHaveBeenCalled();
  expect(screen.getByTestId('tender-complete').getAttribute('aria-disabled')).toBe('true');
});

it('Z5: Check payment leaves an unknown payment held without completing', { timeout: 20_000 }, async () => {
  await checkPayment({ outcome: 'unknown' });
  expect(legs()[0].status).toBe('pending');
  expect(sale.order.balanceDueMinor).toBe(1000);
  expect(complete).not.toHaveBeenCalled();
});

it('Z6: with completeOnPaid off, a recovered payment waits for Complete sale', { timeout: 20_000 }, async () => {
  await checkPayment({ completeOnPaid: false });
  expect(legs()[0].status).toBe('captured');
  expect(sale.order.balanceDueMinor).toBe(0);
  expect(complete).not.toHaveBeenCalled();
  expect(label()).toBe('Complete sale');
});

it('Z7: turning completeOnPaid on after a recovery does not complete', { timeout: 20_000 }, async () => {
  const { show, props } = await checkPayment({ completeOnPaid: false });
  expect(sale.order.balanceDueMinor).toBe(0);
  expect(complete).not.toHaveBeenCalled();
  await act(async () => { show(true, { ...props, completeOnPaid: true }); });
  expect(complete).not.toHaveBeenCalled();
  expect(label()).toBe('Complete sale');
});

it('Z8: a failed save after Check payment offers Retry without a second leg', { timeout: 20_000 }, async () => {
  const onSaleCompleted = vi.fn<Completed>().mockImplementationOnce(() => { throw new Error('disk full'); }).mockResolvedValue(undefined);
  await checkPayment({ onSaleCompleted });
  expect(complete).toHaveBeenCalledTimes(1);
  expect(label()).toBe('Retry');
  expect(legs()).toHaveLength(1);
  const id = legs()[0].id;
  await act(async () => { press('tender-complete'); });
  expect(complete).toHaveBeenCalledTimes(2);
  expect(onSaleCompleted).toHaveBeenCalledTimes(2);
  expect(sale.stage.kind).toBe('receipt');
  expect(legs().map((leg) => leg.id)).toEqual([id]);
  expect(mostLegs).toBe(1);
});

it('Z9: Check payment in a separate ledger completes through the pane once', { timeout: 20_000 }, async () => {
  await checkPayment({ ledger: false });
  expect(complete).toHaveBeenCalledTimes(1);
  expect(sale.stage.kind).toBe('receipt');
});

async function unmountDuringSend() {
  let resolve!: (result: CollectResult) => void;
  const pending = new Promise<CollectResult>((done) => { resolve = done; });
  const driver: PaymentDriver = {
    ...createSimulatedDriver({ timing: { connectMs: 0, decisionMs: 0, readWindowMs: 0 } }),
    collect: () => pending,
  };
  const drivers = createPaymentDriverRegistry();
  drivers.register(driver);
  const show = start({ completeOnPaid: true, methods: [...defaultPaymentMethods(), reader], drivers });
  await connect(driver, 'sim-approve');
  press('tender-method-reader');
  await take();
  expect(legs()).toMatchObject([{ status: 'pending', amountMinor: 1000 }]);
  show(false);
  const original = complete;
  complete = vi.fn(() => sale.complete());
  const capture = async () => {
    await act(async () => { resolve({ outcome: 'captured', amountMinor: 1000, providerRefs: {}, receipt: {}, transport: 'bluetooth' }); });
  };
  return { show, capture, original };
}

it('Z10: only the remounted pane completes when a waiting Send captures', { timeout: 20_000 }, async () => {
  const { show, capture, original } = await unmountDuringSend();
  show(true);
  expect(complete).not.toHaveBeenCalled();
  await capture();
  expect(original).not.toHaveBeenCalled();
  expect(complete).toHaveBeenCalledTimes(1);
  expect(sale.stage.kind).toBe('receipt');
});

it('Z11: a pane mounted after the waiting Send captures completes once', { timeout: 20_000 }, async () => {
  const { show, capture, original } = await unmountDuringSend();
  await capture();
  expect(sale.order.balanceDueMinor).toBe(0);
  expect(original).not.toHaveBeenCalled();
  expect(complete).not.toHaveBeenCalled();
  await act(async () => { show(true); });
  expect(complete).toHaveBeenCalledTimes(1);
  expect(sale.stage.kind).toBe('receipt');
});

it('Z12: remounting after a failed cash save keeps Retry and waits for a press', { timeout: 20_000 }, async () => {
  const onSaleCompleted = vi.fn<Completed>().mockImplementationOnce(() => { throw new Error('disk full'); }).mockResolvedValue(undefined);
  const show = start({ completeOnPaid: true }, { onSaleCompleted });
  await take();
  expect(complete).toHaveBeenCalledTimes(1);
  expect(label()).toBe('Retry');
  show(false);
  show(true);
  expect(label()).toBe('Retry');
  expect(complete).toHaveBeenCalledTimes(1);
  await act(async () => { press('tender-complete'); });
  expect(complete).toHaveBeenCalledTimes(2);
  expect(sale.stage.kind).toBe('receipt');
  expect(legs()).toHaveLength(1);
});

it('Z13: a new tender stage does not inherit the partial cash leg’s arm', { timeout: 20_000 }, async () => {
  start({ completeOnPaid: true });
  enter(400);
  await take();
  expect(sale.order.balanceDueMinor).toBe(600);
  act(() => sale.cancelTender());
  expect(sale.stage.kind).toBe('cart');
  act(() => sale.startTender('cash'));
  await act(async () => { sale.addTender({ method: 'cash', amountMinor: 600 }); });
  expect(sale.order.balanceDueMinor).toBe(0);
  expect(sale.stage.kind).toBe('tender');
  expect(complete).not.toHaveBeenCalled();
});

it('Z14: a sale paid by the host before tender opens waits for Complete sale', { timeout: 20_000 }, async () => {
  const show = start({ completeOnPaid: true }, { hidden: true });
  act(() => sale.cancelTender());
  act(() => { sale.addTender({ method: 'cash', amountMinor: 1000 }); });
  expect(sale.order.balanceDueMinor).toBe(0);
  act(() => sale.startTender('cash'));
  await act(async () => { show(true); });
  expect(sale.order.balanceDueMinor).toBe(0);
  expect(complete).not.toHaveBeenCalled();
  expect(label()).toBe('Complete sale');
});

it('Z15: a zero total in tender waits for Complete sale', { timeout: 20_000 }, () => {
  start({ completeOnPaid: true }, { totalMinor: 0 });
  expect(sale.stage.kind).toBe('tender');
  expect(sale.order.totalMinor).toBe(0);
  expect(sale.order.balanceDueMinor).toBe(0);
  expect(complete).not.toHaveBeenCalled();
  expect(label()).toBe('Complete sale');
});

it('Z17: a zero total started with card waits for Complete sale, shows no card reference and completes with no payment (#3443)', { timeout: 20_000 }, async () => {
  start({ completeOnPaid: true }, { totalMinor: 0, method: 'external' });
  expect(sale.stage).toEqual({ kind: 'tender', method: 'external' });
  expect(sale.order.totalMinor).toBe(0);
  expect(complete).not.toHaveBeenCalled();
  expect(label()).toBe('Complete sale');
  expect(screen.queryByRole('textbox', { name: 'Terminal reference' })).toBeNull();
  await act(async () => { press('tender-complete'); });
  expect(complete).toHaveBeenCalledTimes(1);
  expect(sale.stage.kind).toBe('receipt');
  expect(legs()).toEqual([]);
});

it('Z16: remounting after a recovered payment completed does not complete again', { timeout: 20_000 }, async () => {
  const { show } = await checkPayment();
  expect(complete).toHaveBeenCalledTimes(1);
  expect(sale.stage.kind).toBe('receipt');
  show(false);
  await act(async () => { show(true); });
  expect(complete).toHaveBeenCalledTimes(1);
  expect(sale.stage.kind).toBe('receipt');
});

/** Y1's state: 4.00 cash taken, the 6.00 reader leg captured by a slow Check payment while the cancel view is open. */
async function captureUnderCancelView(beforeVoid?: Props['beforeVoid']) {
  let resolve!: (result: CollectResult) => void;
  await checkPayment({ cashFirst: true, amountMinor: 600, beforeVoid, answer: new Promise((done) => { resolve = done; }) });
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Back' })); });
  expect(screen.getByTestId('tender-cancel-view')).toBeTruthy();
  expect(legs().map((leg) => leg.status ?? 'captured')).toEqual(['captured', 'pending']);
  await act(async () => { resolve({ outcome: 'captured', amountMinor: 600, providerRefs: {}, receipt: {}, transport: 'bluetooth' }); });
  expect(legs().map((leg) => leg.status ?? 'captured')).toEqual(['captured', 'captured']);
}

it('Y1: a capture that lands under the open cancel view does not complete the sale', { timeout: 20_000 }, async () => {
  await captureUnderCancelView();
  expect(sale.order.balanceDueMinor).toBe(0);
  expect(complete).not.toHaveBeenCalled();
  expect(sale.stage.kind).toBe('tender');
  expect(screen.getByTestId('tender-cancel-view')).toBeTruthy();
});

it('Y2: closing the cancel view with nothing cancelled completes the paid sale once', { timeout: 20_000 }, async () => {
  await captureUnderCancelView();
  expect(complete).not.toHaveBeenCalled();
  await act(async () => { press('tender-cancel-keep'); });
  expect(complete).toHaveBeenCalledTimes(1);
  expect(sale.stage.kind).toBe('receipt');
  expect(legs().map((leg) => leg.amountMinor)).toEqual([400, 600]);
});

it('Y3: cancelling in the view voids the cash and returns to the cart without completing', { timeout: 20_000 }, async () => {
  await captureUnderCancelView();
  expect(complete).not.toHaveBeenCalled();
  await act(async () => { press('tender-cancel-confirm'); });
  expect(sale.stage.kind).toBe('cart');
  expect(legs().map((leg) => leg.status)).toEqual(['voided', 'captured']);
  expect(sale.order.balanceDueMinor).toBe(400);
  expect(complete).not.toHaveBeenCalled();
});

/** A 10.00 USD sale resumed from a live draft with one reader leg to check, in tender (restart-legs-real-hook.test.tsx's mount, with the pane), after its Check payment press. Returns a reader of the live sale. */
async function restore(status: 'pending' | 'captured', completeOnPaid = true, answer: 'captured' | 'unknown' = 'captured', { cashFirst, deferred, beforeVoid }: {
  cashFirst?: boolean; deferred?: Promise<CollectResult>; beforeVoid?: Props['beforeVoid'];
} = {}) {
  const settings = { currency: 'USD', pricesIncludeTax: false, taxRatesPpm: { default: 0 } };
  const at = '2026-12-17T10:00:00.000Z';
  const server: PaymentMethodDescriptor = { ...reader, id: 'server-reader', capture: { mode: 'server', provider: SIMULATED_PROVIDER, hardware: null } };
  const amountMinor = cashFirst ? 600 : 1000;
  const leg: Payment = { id: uuidv7(), method: 'external', methodId: server.id, captureMode: 'server', status, amountMinor, ...(status === 'captured' ? { takenAt: at } : {}) };
  const simulated = createSimulatedDriver({ timing: { connectMs: 0, decisionMs: 0, readWindowMs: 0 } });
  const settle = vi.fn<NonNullable<PaymentDriver['settle']>>();
  const drivers = createPaymentDriverRegistry();
  drivers.register({ ...simulated, captureModes: ['server'], capabilities: { ...simulated.capabilities, lookup: true }, settle });
  const methods = [...defaultPaymentMethods(), server];
  const created = await createRxDatabase({ name: `restored${uuidv7().replaceAll('-', '')}`, storage: wrappedValidateAjvStorage({ storage: getRxStorageMemory() }), multiInstance: false });
  db = created;
  await created.addCollections({ pos_drafts: { schema: orderDraftSchema } });
  const builder = createOrderBuilder({ currency: 'USD', taxContext: createTaxContext(taxProviderProps(settings)) });
  builder.addLine({ custom: true, productId: 'custom:item', name: 'Item', taxStatus: 'none', unitPrice: { amount: 1000, currency: 'USD' } });
  if (cashFirst) builder.addPayment({ method: 'cash', amountMinor: 400, status: 'captured', takenAt: at });
  builder.addPayment(leg);
  const order = builder.getSnapshot();
  await writeOrderDraft(created.pos_drafts, order, undefined, { live: { sessionId: 's1', registerId: 'register-1', at } });

  let restored!: ReturnType<typeof useSale>;
  complete = vi.fn(() => restored.complete());
  function Restored() {
    restored = useSale(settings, { registerId: 'register-1', cashierRef: 'cashier', capabilities: { orderCreate: 12 }, drafts: created.pos_drafts, autosave: false, restartLookup: { drivers, methods: [server] } });
    const { state, dispatch } = useTender(restored, methods);
    return <TenderPane sale={{ ...restored, complete }} state={state} dispatch={dispatch} completeOnPaid={completeOnPaid} methods={methods} drivers={drivers} beforeVoid={beforeVoid} afterVoid={beforeVoid && vi.fn()} />;
  }
  render(<TaxProvider {...taxProviderProps(settings)}><Restored /></TaxProvider>);
  // The resume's own lookup of a pending leg finds the store offline, so the leg still needs the press.
  if (status === 'pending') settle.mockRejectedValueOnce(new Error('offline'));
  await act(async () => { expect(await restored.resume(order.id)).toBeNull(); });
  await act(async () => { restored.startTender('cash'); });
  expect(restored.restartLegs).toEqual(status === 'pending' ? { unknown: [leg.id], recheck: [] } : { unknown: [], recheck: [leg.id] });
  if (cashFirst) expect(restored.order.payments).toMatchObject([{ method: 'cash', amountMinor: 400 }, { id: leg.id, status, amountMinor: 600 }]);
  else expect(restored.order.payments).toMatchObject([{ id: leg.id, status }]);
  expect(complete).not.toHaveBeenCalled();
  settle.mockClear();
  if (deferred) settle.mockReturnValue(deferred);
  else if (answer === 'unknown') settle.mockRejectedValue(new PaymentStateUnknownError('pi_1'));
  else settle.mockResolvedValue({ outcome: answer, amountMinor, providerRefs: { paymentIntentId: 'pi_1' }, receipt: {}, transport: 'network' });
  await act(async () => { press(`tender-leg-${leg.id}-restart-check`); });
  expect(settle).toHaveBeenCalledTimes(1);
  return () => restored;
}

it('Y4: Check payment on a restored pending payment captures it and completes once', { timeout: 20_000 }, async () => {
  const restored = await restore('pending');
  expect(complete).toHaveBeenCalledTimes(1);
  const { stage } = restored();
  expect(stage.kind === 'receipt' && stage.order.payments).toMatchObject([{ status: 'captured', amountMinor: 1000 }]);
});

it('Y5: Check payment on a restored captured payment changes no leg and completes once', { timeout: 20_000 }, async () => {
  const restored = await restore('captured');
  expect(complete).toHaveBeenCalledTimes(1);
  const { stage } = restored();
  expect(stage.kind === 'receipt' && stage.order.payments).toMatchObject([{ status: 'captured', amountMinor: 1000 }]);
});

it('Y6: with completeOnPaid off, a restored payment that Check payment captures waits for Complete sale', { timeout: 20_000 }, async () => {
  const restored = await restore('pending', false);
  expect(restored().order.payments).toMatchObject([{ status: 'captured', amountMinor: 1000 }]);
  expect(restored().order.balanceDueMinor).toBe(0);
  expect(complete).not.toHaveBeenCalled();
  expect(restored().stage.kind).toBe('tender');
  expect(label()).toBe('Complete sale');
});

it('Y7: a Check payment answered held does not arm: a capture that lands later waits for Complete sale', { timeout: 20_000 }, async () => {
  await checkPayment({ outcome: 'unknown' });
  await act(async () => { expect(sale.setTenderStatus(legs()[0].id, 'captured')).toBe(true); });
  expect(legs()).toMatchObject([{ status: 'captured', amountMinor: 1000 }]);
  expect(sale.order.balanceDueMinor).toBe(0);
  expect(complete).not.toHaveBeenCalled();
  expect(sale.stage.kind).toBe('tender');
  expect(label()).toBe('Complete sale');
});

it.each([['Y8', 'returns false'], ['Y9', 'throws']] as const)(
  '%s: Cancel and void when beforeVoid %s closes the view and waits for Complete sale', { timeout: 20_000 }, async (_row, refusal) => {
    const beforeVoid = vi.fn(() => {
      if (refusal === 'throws') throw new Error('void refused');
      return false;
    });
    await captureUnderCancelView(beforeVoid);
    await act(async () => { press('tender-cancel-confirm'); });
    expect(beforeVoid).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('tender-cancel-view')).toBeNull();
    expect(legs().map((leg) => leg.status ?? 'captured')).toEqual(['captured', 'captured']);
    expect(complete).not.toHaveBeenCalled();
    expect(sale.stage.kind).toBe('tender');
    expect(label()).toBe('Complete sale');
    expect(screen.getByTestId('tender-complete').getAttribute('aria-disabled')).not.toBe('true');
  },
);

it('Y10: a capture that lands while beforeVoid is pending waits for Complete sale after refusal', { timeout: 20_000 }, async () => {
  let capture!: (result: CollectResult) => void;
  let resolveVoid!: (go: boolean) => void;
  const beforeVoid = vi.fn(() => new Promise<boolean>((done) => { resolveVoid = done; }));
  await checkPayment({ cashFirst: true, amountMinor: 600, beforeVoid, answer: new Promise((done) => { capture = done; }) });
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Back' })); });
  await act(async () => { press('tender-cancel-confirm'); });
  expect(beforeVoid).toHaveBeenCalledTimes(1);
  expect(legs()[1].status).toBe('pending');
  await act(async () => { capture({ outcome: 'captured', amountMinor: 600, providerRefs: {}, receipt: {}, transport: 'bluetooth' }); });
  expect(legs()[1].status).toBe('captured');
  expect(sale.order.balanceDueMinor).toBe(0);
  expect(screen.getByTestId('tender-cancel-view')).toBeTruthy();
  await act(async () => { resolveVoid(false); });
  expect(screen.queryByTestId('tender-cancel-view')).toBeNull();
  expect(legs().map((leg) => leg.status ?? 'captured')).toEqual(['captured', 'captured']);
  expect(complete).not.toHaveBeenCalled();
  expect(sale.stage.kind).toBe('tender');
  expect(label()).toBe('Complete sale');
  expect(screen.getByTestId('tender-complete').getAttribute('aria-disabled')).not.toBe('true');
});

it('Y11: Check payment answered held on a restored pending payment leaves a later capture waiting for Complete sale', { timeout: 20_000 }, async () => {
  const restored = await restore('pending', true, 'unknown');
  const [leg] = restored().order.payments;
  expect(leg.status).toBe('pending');
  await act(async () => { expect(restored().setTenderStatus(leg.id, 'captured')).toBe(true); });
  expect(restored().order.payments).toMatchObject([{ status: 'captured', amountMinor: 1000 }]);
  expect(restored().order.balanceDueMinor).toBe(0);
  expect(complete).not.toHaveBeenCalled();
  expect(restored().stage.kind).toBe('tender');
  expect(label()).toBe('Complete sale');
});

it.each([['Y12', 'held'], ['Y13', 'restored']] as const)(
  '%s: a check on a %s leg that captures after a refused Cancel and void waits for Complete sale', { timeout: 20_000 }, async (_row, kind) => {
    let capture!: (result: CollectResult) => void;
    const answer = new Promise<CollectResult>((done) => { capture = done; });
    let resolveVoid!: (go: boolean) => void;
    const beforeVoid = vi.fn(() => new Promise<boolean>((done) => { resolveVoid = done; }));
    let current = () => sale;
    if (kind === 'restored') current = await restore('pending', true, 'captured', { cashFirst: true, deferred: answer, beforeVoid });
    else await checkPayment({ cashFirst: true, amountMinor: 600, beforeVoid, answer });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Back' })); });
    await act(async () => { press('tender-cancel-confirm'); });
    expect(beforeVoid).toHaveBeenCalledTimes(1);
    await act(async () => { resolveVoid(false); });
    expect(screen.queryByTestId('tender-cancel-view')).toBeNull();
    expect(current().order.payments[1].status).toBe('pending');
    await act(async () => { capture({ outcome: 'captured', amountMinor: 600, providerRefs: { paymentIntentId: 'pi_1' }, receipt: {}, transport: 'network' }); });
    expect(current().order.payments.map((leg) => leg.status ?? 'captured')).toEqual(['captured', 'captured']);
    expect(current().order.balanceDueMinor).toBe(0);
    expect(complete).not.toHaveBeenCalled();
    expect(current().stage.kind).toBe('tender');
    expect(label()).toBe('Complete sale');
    expect(screen.getByTestId('tender-complete').getAttribute('aria-disabled')).not.toBe('true');
  },
);

it('Y14: a fresh Check payment after a refusal and a held answer completes once', { timeout: 20_000 }, async () => {
  let reject!: (error: PaymentStateUnknownError) => void;
  const beforeVoid = vi.fn(() => false);
  const { settle } = await checkPayment({ cashFirst: true, amountMinor: 600, beforeVoid, answer: new Promise((_, fail) => { reject = fail; }) });
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Back' })); });
  await act(async () => { press('tender-cancel-confirm'); });
  expect(beforeVoid).toHaveBeenCalledTimes(1);
  expect(screen.queryByTestId('tender-cancel-view')).toBeNull();
  await act(async () => { reject(new PaymentStateUnknownError('pi_1')); });
  expect(legs()[1].status).toBe('pending');
  expect(complete).not.toHaveBeenCalled();
  settle.mockResolvedValueOnce({ outcome: 'captured', amountMinor: 600, providerRefs: {}, receipt: {}, transport: 'bluetooth' });
  await act(async () => { press(`tender-leg-${legs()[1].id}-check`); });
  expect(settle).toHaveBeenCalledTimes(2);
  expect(legs()[1].status).toBe('captured');
  expect(complete).toHaveBeenCalledTimes(1);
  expect(sale.stage.kind).toBe('receipt');
});

it('Y15: a check that captures after Keep taking payment completes once', { timeout: 20_000 }, async () => {
  let capture!: (result: CollectResult) => void;
  await checkPayment({ cashFirst: true, amountMinor: 600, answer: new Promise((done) => { capture = done; }) });
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Back' })); });
  await act(async () => { press('tender-cancel-keep'); });
  expect(screen.queryByTestId('tender-cancel-view')).toBeNull();
  expect(legs()[1].status).toBe('pending');
  await act(async () => { capture({ outcome: 'captured', amountMinor: 600, providerRefs: {}, receipt: {}, transport: 'bluetooth' }); });
  expect(legs()[1].status).toBe('captured');
  expect(complete).toHaveBeenCalledTimes(1);
  expect(sale.stage.kind).toBe('receipt');
});

it('Y16: a refused Cancel and void after a failed save keeps Retry without completing again', { timeout: 20_000 }, async () => {
  const onSaleCompleted = vi.fn<Completed>(() => { throw new Error('disk full'); });
  start({ completeOnPaid: true }, { onSaleCompleted });
  await take();
  expect(complete).toHaveBeenCalledTimes(1);
  expect(label()).toBe('Retry');
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Back' })); });
  await act(async () => { press('tender-cancel-confirm'); });
  expect(screen.queryByTestId('tender-cancel-view')).toBeNull();
  expect(sale.stage.kind).toBe('tender');
  expect(sale.order.balanceDueMinor).toBe(0);
  expect(label()).toBe('Retry');
  expect(screen.getByTestId('tender-complete').getAttribute('aria-disabled')).not.toBe('true');
  expect(complete).toHaveBeenCalledTimes(1);
});

it('Y17: a cash void claim refuses Cancel and void before beforeVoid and waits for Complete sale', { timeout: 20_000 }, async () => {
  const beforeVoid = vi.fn(() => true);
  await captureUnderCancelView(beforeVoid);
  const orderId = sale.order.id;
  const cashId = legs()[0].id;
  try {
    act(() => { expect(claimVoid(orderId, cashId)).toBe(true); });
    await act(async () => { press('tender-cancel-confirm'); });
    expect(beforeVoid).not.toHaveBeenCalled();
    expect(screen.queryByTestId('tender-cancel-view')).toBeNull();
  } finally {
    act(() => { releaseVoid(orderId, cashId); });
  }
  expect(complete).not.toHaveBeenCalled();
  expect(sale.stage.kind).toBe('tender');
  expect(sale.order.balanceDueMinor).toBe(0);
  expect(label()).toBe('Complete sale');
  expect(screen.getByTestId('tender-complete').getAttribute('aria-disabled')).not.toBe('true');
});

it('C18: Tender passes completeOnPaid through: a cash Take of exactly 10.00 completes the sale once', { timeout: 20_000 }, async () => {
  start({ completeOnPaid: true }, { wrapper: true });
  await take();
  expect(complete).toHaveBeenCalledTimes(1);
  expect(sale.stage.kind).toBe('receipt');
  expect(legs()).toMatchObject([{ method: 'cash', amountMinor: 1000 }]);
});

it('C19: Check payment captures 4.00 but leaves a filled-in 6.00 card for Complete sale', { timeout: 20_000 }, async () => {
  await checkPayment({ amountMinor: 400, fillCard: true });
  expect(sale.order.balanceDueMinor).toBe(0);
  expect(complete).not.toHaveBeenCalled();
  expect(sale.stage.kind).toBe('tender');
  expect(sale.order.payments).toMatchObject([{ status: 'captured', amountMinor: 400 }, { method: 'external', amountMinor: 600 }]);
  expect(sale.order.payments[1].takenAt).toBeUndefined();
  expect(label()).toBe('Complete sale');
  expect(screen.getByTestId('tender-complete').getAttribute('aria-disabled')).not.toBe('true');
});

it('C20: after Check payment captures 4.00, Complete sale confirms the filled-in 6.00 card once', { timeout: 20_000 }, async () => {
  await checkPayment({ amountMinor: 400, fillCard: true });
  expect(complete).not.toHaveBeenCalled();
  await act(async () => { press('tender-complete'); });
  expect(complete).toHaveBeenCalledTimes(1);
  expect(sale.stage.kind).toBe('receipt');
  expect(legs()).toMatchObject([{ amountMinor: 400 }, { method: 'external', amountMinor: 600 }]);
});

it('C21: taking 4.00 cash again after a void leaves a filled-in 6.00 card for Complete sale', { timeout: 20_000 }, async () => {
  start({ completeOnPaid: true });
  enter(400);
  await take();
  const first = sale.order.payments[0].id;
  act(() => sale.startTender('external'));
  await act(async () => { press(`tender-leg-${first}-void`); });
  expect(sale.order.balanceDueMinor).toBe(400);
  await take();
  expect(sale.order.balanceDueMinor).toBe(0);
  expect(complete).not.toHaveBeenCalled();
  expect(sale.order.payments).toMatchObject([{ status: 'voided' }, { method: 'external', amountMinor: 600 }, { method: 'cash', amountMinor: 400 }]);
  expect(sale.order.payments[1].takenAt).toBeUndefined();
  expect(label()).toBe('Complete sale');
  expect(screen.getByTestId('tender-complete').getAttribute('aria-disabled')).not.toBe('true');
});

it('C22: replacing the filled-in card after Check payment with a 6.00 cash Take completes once', { timeout: 20_000 }, async () => {
  await checkPayment({ amountMinor: 400, fillCard: true });
  expect(complete).not.toHaveBeenCalled();
  act(() => sale.cancelTender());
  expect(sale.order.payments).toMatchObject([{ status: 'captured', amountMinor: 400 }]);
  act(() => sale.startTender('cash'));
  expect(sale.order.balanceDueMinor).toBe(600);
  expect(complete).not.toHaveBeenCalled();
  await take();
  expect(complete).toHaveBeenCalledTimes(1);
  expect(sale.stage.kind).toBe('receipt');
  expect(legs()).toMatchObject([{ amountMinor: 400 }, { method: 'cash', amountMinor: 600 }]);
});

it('C23: a filled-in card ends the arm, so cash the host records later waits for Complete sale', { timeout: 20_000 }, async () => {
  await checkPayment({ amountMinor: 400, fillCard: true });
  const card = sale.order.payments.find(leg => leg.method === 'external' && !leg.paymentIntentId)!;
  act(() => { sale.removeTender(card.id); });
  expect(sale.order.balanceDueMinor).toBe(600);
  await act(async () => { sale.addTender({ method: 'cash', amountMinor: 600 }); });
  expect(sale.order.balanceDueMinor).toBe(0);
  expect(complete).not.toHaveBeenCalled();
  expect(label()).toBe('Complete sale');
});
