import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { defaultPaymentMethods, paymentMethodOf, type PaymentMethodDescriptor } from '@tallyui/core';
import {
  capturedMinor, createPaymentDriverRegistry, createSimulatedDriver, inMotionMinor, SIMULATED_PROVIDER,
  type PaymentDriver, type PaymentDriverRegistry, type TenderAction, type TenderState,
} from '@tallyui/pos';
import { TenderPane, type TenderPaneProps } from '../sale/tender-pane';
import { Tender } from '../sale/tender';
import { useTender } from '../sale/use-tender';
import { blue, pricing, SaleHarness, sale, traits } from './sale-harness';

type Props = Omit<TenderPaneProps, 'sale' | 'state' | 'dispatch'>;
const reader: PaymentMethodDescriptor = {
  ...paymentMethodOf('external'), id: 'reader', title: 'Simulated card reader',
  capture: { mode: 'device', provider: SIMULATED_PROVIDER, hardware: { discovery: 'sdk', transports: [{ transport: 'bluetooth', offline: 'none', tips: 'none' }] } },
};
const methods = [...defaultPaymentMethods(), reader];
const press = (id: string) => fireEvent.click(screen.getByTestId(id));
const disabled = (id: string) => screen.getByTestId(id).getAttribute('aria-disabled') === 'true';
const enter = (minor: number) => { for (const digit of String(minor)) press(`tender-keypad-key-${digit}`); };
const driverOf = () => createSimulatedDriver({ timing: { connectMs: 0, decisionMs: 0, readWindowMs: 0 } });
afterEach(cleanup);

let host: { state: TenderState; dispatch: (action: TenderAction) => void };
function Pane(props: Props) {
  const { state, dispatch } = useTender(sale, props.methods);
  host = { state, dispatch };
  return <TenderPane sale={sale} state={state} dispatch={dispatch} {...props} />;
}

function registryOf(driver: PaymentDriver): PaymentDriverRegistry {
  const registry = createPaymentDriverRegistry();
  registry.register(driver);
  return registry;
}

async function connect(driver: PaymentDriver, id: string) {
  await act(async () => {
    const [found] = (await driver.discoverReaders!('bluetooth')).filter((r) => r.id === id);
    await driver.connect!(found, null);
  });
}

function start(props: Props = {}, wrapper = false) {
  const tree = (extra: Props) => <SaleHarness settings={{ ...pricing, taxRatesPpm: { default: 0 } }} capabilities={{ orderCreate: 12, cashRounding: true }}>
    {(current) => wrapper ? <Tender sale={current} {...props} {...extra} /> : <Pane {...props} {...extra} />}
  </SaleHarness>;
  const root = render(tree({}));
  act(() => sale.add(blue, traits));
  act(() => sale.setUnitPrice(sale.order.lineItems[0].id, 1000));
  act(() => sale.startTender('cash'));
  return (extra: Props) => root.rerender(tree(extra));
}

/** Renders the pane with the simulated driver connected to `id` and the reader tile picked. */
async function startOn(id: string, props: Props = {}, wrapper = false) {
  const driver = driverOf();
  const rerender = start({ methods, drivers: registryOf(driver), ...props }, wrapper);
  await connect(driver, id);
  press('tender-method-reader');
  return { driver, rerender };
}

async function cancelCollect() {
  await act(async () => { press('terminal-leg-cancel'); });
  await waitFor(() => expect(screen.getByTestId('terminal-leg-status').textContent).toContain('Payment cancelled'));
}

it('row 1: without drivers the device method has no tile and Take is unchanged', { timeout: 20_000 }, () => {
  start({ methods });
  expect(screen.queryByTestId('tender-method-reader')).toBeNull();
  expect(screen.getByTestId('tender-take').textContent).toMatch(/^Take .* in Cash$/);
  expect(screen.queryByTestId('reader-connection-status')).toBeNull();
});

it('row 2: Send is disabled until a reader is connected, and the settings link calls onOpenReaderSettings', { timeout: 20_000 }, async () => {
  const driver = driverOf(), onOpenReaderSettings = vi.fn();
  start({ methods, drivers: registryOf(driver), onOpenReaderSettings });
  press('tender-method-reader');
  expect(disabled('tender-take')).toBe(true);
  expect(screen.getByTestId('tender-take').textContent).toMatch(/^Send .* to Simulated card reader$/);
  press('reader-connection-settings-link');
  expect(onOpenReaderSettings).toHaveBeenCalledTimes(1);
  await connect(driver, 'sim-approve');
  expect(disabled('tender-take')).toBe(false);
});

it('row 5: Send records one pending leg, shows the leg view, and holds the amount without counting it as paid', { timeout: 20_000 }, async () => {
  await startOn('sim-cancel');
  const due = sale.order.balanceDueMinor;
  await act(async () => { press('tender-take'); });
  expect(sale.order.payments).toHaveLength(1);
  expect(sale.order.payments[0]).toMatchObject({ method: 'external', methodId: 'reader', status: 'pending', amountMinor: 1000 });
  expect(capturedMinor(sale.order.payments)).toBe(0);
  expect(inMotionMinor(sale.order.payments)).toBe(1000);
  expect(sale.order.balanceDueMinor).toBe(due);
  expect(screen.getByTestId('terminal-leg')).not.toBeNull();
  expect(screen.getByTestId('terminal-leg-cancel')).not.toBeNull();
  expect(screen.queryByTestId('tender-take')).toBeNull();
  await cancelCollect();
});

it('row 6: an approved Send captures the leg, closes the view, reports onTaken once and enables Complete sale', { timeout: 20_000 }, async () => {
  const onTaken = vi.fn();
  await startOn('sim-approve', { onTaken });
  await act(async () => { press('tender-take'); });
  await waitFor(() => expect(sale.order.payments[0]?.status).toBe('captured'));
  await waitFor(() => expect(screen.queryByTestId('terminal-leg')).toBeNull());
  expect(capturedMinor(sale.order.payments)).toBe(1000);
  expect(onTaken.mock.calls).toEqual([[sale.order.payments[0].id]]);
  expect(disabled('tender-complete')).toBe(false);
  expect(sale.stage.kind).toBe('tender');
});

it('row 8: a declined Send shows the failure with Try again and Choose another way and leaves the balance', { timeout: 20_000 }, async () => {
  await startOn('sim-decline');
  const due = sale.order.balanceDueMinor;
  await act(async () => { press('tender-take'); });
  await waitFor(() => expect(screen.getByTestId('terminal-leg-status').textContent).toContain('Payment failed'));
  expect(screen.getByTestId('terminal-leg-retry')).not.toBeNull();
  expect(screen.getByTestId('terminal-leg-another')).not.toBeNull();
  expect(sale.order.payments[0].status).toBe('failed');
  expect(sale.order.balanceDueMinor).toBe(due);
  press('terminal-leg-another');
  expect(screen.getByTestId('tender-method-cash')).not.toBeNull();
  expect(screen.getByTestId('tender-method-reader')).not.toBeNull();
});

it('row 10: Cancel on terminal cancels the collect and voids the leg', { timeout: 20_000 }, async () => {
  await startOn('sim-cancel');
  const due = sale.order.balanceDueMinor;
  await act(async () => { press('tender-take'); });
  act(() => { press('terminal-leg-cancel'); });
  expect(disabled('terminal-leg-cancel')).toBe(true);
  await waitFor(() => expect(screen.getByTestId('terminal-leg-status').textContent).toBe('Payment cancelled'));
  expect(sale.order.payments[0].status).toBe('voided');
  expect(sale.order.balanceDueMinor).toBe(due);
});

it('row 14: a double press of Send records one leg and calls collect once', { timeout: 20_000 }, async () => {
  const { driver } = await startOn('sim-cancel');
  const collect = vi.spyOn(driver, 'collect');
  enter(400);
  await act(async () => {
    const send = screen.getByTestId('tender-take');
    fireEvent.click(send);
    fireEvent.click(send);
  });
  expect(sale.order.payments).toHaveLength(1);
  expect(collect).toHaveBeenCalledTimes(1);
  expect(screen.queryByText("That payment wasn't taken: nothing is due, or the amount isn't valid.")).toBeNull();
  await cancelCollect();
});

it('row 15: while the reader collects there is no Back, backRequest does nothing and the leg stays', { timeout: 20_000 }, async () => {
  const { rerender } = await startOn('sim-cancel', { backRequest: 0 }, true);
  await act(async () => { press('tender-take'); });
  rerender({ backRequest: 1 });
  expect(screen.queryByRole('button', { name: 'Back' })).toBeNull();
  expect(sale.stage.kind).toBe('tender');
  expect(screen.queryByTestId('tender-cancel-view')).toBeNull();
  expect(sale.order.payments).toHaveLength(1);
  expect(sale.order.payments[0].status).toBe('pending');
  await cancelCollect();
});

it('row 22: Try again after a decline records a second pending leg and keeps the failed one', { timeout: 20_000 }, async () => {
  const { driver } = await startOn('sim-decline');
  await act(async () => { press('tender-take'); });
  await waitFor(() => expect(screen.getByTestId('terminal-leg-retry')).not.toBeNull());
  await act(async () => { await driver.disconnect!(); });
  await connect(driver, 'sim-approve');
  await act(async () => { press('terminal-leg-retry'); });
  await waitFor(() => expect(sale.order.payments.map((leg) => leg.status)).toEqual(['failed', 'captured']));
});

it('a device method shows no Terminal reference input; a manual card method still does', { timeout: 20_000 }, async () => {
  await startOn('sim-approve');
  expect(screen.queryByLabelText('Terminal reference')).toBeNull();
  press('tender-method-external');
  expect(screen.getByLabelText('Terminal reference')).not.toBeNull();
});

it('a per-item pick disables Send', { timeout: 20_000 }, async () => {
  await startOn('sim-approve');
  expect(disabled('tender-take')).toBe(false);
  act(() => host.dispatch({ type: 'set-split-units', lineId: sale.order.lineItems[0].id, units: 1, unpaidUnits: 1 }));
  expect(host.state.pickedUnits).toEqual({ [sale.order.lineItems[0].id]: 1 });
  expect(disabled('tender-take')).toBe(true);
});

it('beforeTake false collects nothing and releases the claim', { timeout: 20_000 }, async () => {
  const beforeTake = vi.fn(async () => false);
  const { driver } = await startOn('sim-approve', { beforeTake });
  const collect = vi.spyOn(driver, 'collect');
  await act(async () => { press('tender-take'); });
  expect(beforeTake).toHaveBeenCalledTimes(1);
  expect(collect).not.toHaveBeenCalled();
  expect(sale.order.payments).toHaveLength(0);
  expect(disabled('tender-take')).toBe(false);
});

it('an unrecorded result shows the not-recorded alert', { timeout: 20_000 }, async () => {
  const simulated = driverOf();
  const driver: PaymentDriver = { ...simulated, collect: async () => ({ outcome: 'captured', providerRefs: {}, receipt: {}, amountMinor: -1, transport: 'bluetooth' }) };
  start({ methods, drivers: registryOf(driver) });
  await connect(driver, 'sim-approve');
  press('tender-method-reader');
  await act(async () => { press('tender-take'); });
  await waitFor(() => expect(screen.getByTestId('tender-terminal-unrecorded')).not.toBeNull());
});
