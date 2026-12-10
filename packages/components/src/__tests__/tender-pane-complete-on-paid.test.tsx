// #1955 Q1 (desk 2026-12-10): the combination table for TenderPane's opt-in `completeOnPaid`.
// complete is counted through the pane's sale: Pane hands TenderPane `{ ...sale, complete, addTender }`, where both are
// vi.fn wrappers around the real useSale members, so the automatic call and every Complete sale / Retry press count.
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { defaultPaymentMethods, formatMoney, paymentMethodOf, type PaymentMethodDescriptor } from '@tallyui/core';
import { createPaymentDriverRegistry, createSimulatedDriver, PaymentStateUnknownError, SIMULATED_PROVIDER, type PaymentDriver } from '@tallyui/pos';
import { closingByRegister } from '@tallyui/pos/register/closing';
import { TenderPane, type TenderPaneProps } from '../sale/tender-pane';
import { Tender } from '../sale/tender';
import { claimTake, releaseTake } from '../sale/take-in-flight';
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
beforeEach(() => {
  complete = vi.fn(() => sale.complete());
  addTender = vi.fn((input) => sale.addTender(input));
  mostLegs = 0;
});
afterEach(() => { cleanup(); closingByRegister.delete('register-1'); });

function Pane(props: Props) {
  const { state, dispatch } = useTender(sale, props.methods);
  mostLegs = Math.max(mostLegs, sale.order.payments.length);
  return <TenderPane sale={{ ...sale, complete, addTender }} state={state} dispatch={dispatch} {...props} />;
}

/** A 10.00 sale in tender. `hidden` leaves the pane unmounted until the returned show(true); show's `next` rerenders with other props. `wrapper` renders Tender instead of Pane. */
function start(props: Props = {}, { onSaleCompleted, hidden = false, wrapper = false }: { onSaleCompleted?: Completed; hidden?: boolean; wrapper?: boolean } = {}) {
  const tree = (shown: boolean, next: Props = props) => <SaleHarness settings={{ ...pricing, taxRatesPpm: { default: 0 } }} capabilities={{ orderCreate: 12, cashRounding: true }} onSaleCompleted={onSaleCompleted}>
    {(current) => !shown ? null : wrapper ? <Tender sale={{ ...current, complete, addTender }} {...next} /> : <Pane {...next} />}
  </SaleHarness>;
  const root = render(tree(!hidden));
  act(() => sale.add(blue, traits));
  act(() => sale.setUnitPrice(sale.order.lineItems[0].id, 1000));
  act(() => sale.startTender('cash'));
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
  closingByRegister.set('register-1', new Promise(() => {}) as never);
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

it('C17: a Send disarms the standing cash arm; a held leg captured through Check payment leaves Complete sale to the cashier', { timeout: 20_000 }, async () => {
  // The held-result driver of tender-pane-terminal.test.tsx (P1/P2), with tender-ledger-held.test.tsx's settle for Check payment.
  const server: PaymentMethodDescriptor = { ...reader, id: 'server-reader', capture: { mode: 'server', provider: SIMULATED_PROVIDER, hardware: null } };
  const settle = vi.fn<NonNullable<PaymentDriver['settle']>>();
  const driver: PaymentDriver = { ...createSimulatedDriver({ timing: { connectMs: 0, decisionMs: 0, readWindowMs: 0 } }), captureModes: ['server'], settle, collect: vi.fn().mockRejectedValue(new PaymentStateUnknownError('pi_1')) };
  const drivers = createPaymentDriverRegistry();
  drivers.register(driver);
  start({ completeOnPaid: true, methods: [...defaultPaymentMethods(), server], drivers });
  await connect(driver, 'sim-approve');
  enter(400);
  await take();
  expect(sale.order.balanceDueMinor).toBe(600);
  press('tender-method-server-reader');
  await take();
  const held = sale.order.payments[1];
  expect(held).toMatchObject({ status: 'pending', paymentIntentId: 'pi_1', amountMinor: 600 });
  settle.mockResolvedValue({ outcome: 'captured', amountMinor: 600, providerRefs: {}, receipt: {}, transport: 'bluetooth' });
  await act(async () => { press(`tender-leg-${held.id}-check`); });
  expect(sale.order.payments[1].status).toBe('captured');
  expect(sale.order.balanceDueMinor).toBe(0);
  expect(complete).not.toHaveBeenCalled();
  expect(sale.stage.kind).toBe('tender');
  expect(label()).toBe('Complete sale');
  await act(async () => { press('tender-complete'); });
  expect(sale.stage.kind).toBe('receipt');
  expect(complete).toHaveBeenCalledTimes(1);
  expect(legs().map((leg) => leg.amountMinor)).toEqual([400, 600]);
});

it('C18: Tender passes completeOnPaid through: a cash Take of exactly 10.00 completes the sale once', { timeout: 20_000 }, async () => {
  start({ completeOnPaid: true }, { wrapper: true });
  await take();
  expect(complete).toHaveBeenCalledTimes(1);
  expect(sale.stage.kind).toBe('receipt');
  expect(legs()).toMatchObject([{ method: 'cash', amountMinor: 1000 }]);
});
