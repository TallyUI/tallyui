import * as React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { defaultPaymentMethods, paymentMethodOf, type PaymentMethodDescriptor } from '@tallyui/core';
import {
  capturedMinor, catalogueEntries, collectTerminalLeg, createPaymentDriverRegistry, createSimulatedDriver, inMotionMinor, PaymentStateUnknownError, SERVER_LEG_UNKNOWN, SIMULATED_PROVIDER,
  type CollectInput, type CollectResult, type DriverAvailability, type PaymentDriver, type PaymentDriverRegistry, SALE_FINISHED_ELSEWHERE_OPEN,
} from '@tallyui/pos';
import { TenderPane, type TenderPaneProps } from '../sale/tender-pane';
import { Tender } from '../sale/tender';
import { useTender } from '../sale/use-tender';
import { blue, pricing, SaleHarness, sale, traits } from './sale-harness';

// react-native-web atomizes className into hashed classes, so copy it to a data attribute (as terminal-leg-view.test.tsx), keeping any dataSet.
vi.mock('react-native', async (importOriginal) => {
  const rn = await importOriginal<typeof import('react-native')>();
  const View = React.forwardRef((props: { className?: string; dataSet?: Record<string, string | number> }, ref) =>
    <rn.View ref={ref as never} {...props} dataSet={{ ...props.dataSet, class: props.className ?? '' }} />);
  return { ...rn, View };
});

type Props = Omit<TenderPaneProps, 'sale' | 'state' | 'dispatch'>;
const reader: PaymentMethodDescriptor = {
  ...paymentMethodOf('external'), id: 'reader', title: 'Simulated card reader',
  capture: { mode: 'device', provider: SIMULATED_PROVIDER, hardware: { discovery: 'sdk', transports: [{ transport: 'bluetooth', offline: 'none', tips: 'none' }] } },
};
const methods = [...defaultPaymentMethods(), reader];
const [mug] = catalogueEntries([
  { id: 'mug', title: 'Mug', status: 'published', variants: [{ id: 'white', title: 'White', sku: 'MUG', prices: [{ amount: 9.52, currency_code: 'eur' }] }] },
], traits);
const press = (id: string) => fireEvent.click(screen.getByTestId(id));
const disabled = (id: string) => screen.getByTestId(id).getAttribute('aria-disabled') === 'true';
const enter = (minor: number) => { for (const digit of String(minor)) press(`tender-keypad-key-${digit}`); };
const driverOf = (availability?: DriverAvailability) => createSimulatedDriver({ timing: { connectMs: 0, decisionMs: 0, readWindowMs: 0 }, availability });
/** Replaces sale methods the pane is given (a host's wrapped sale); reset after each test. */
let saleWith: Partial<typeof sale> = {};
/** False unmounts the TenderPane while Pane (and its useTender state) stays, or the whole Tender. */
let paneShown = true;
afterEach(() => { cleanup(); saleWith = {}; paneShown = true; });

let host: ReturnType<typeof useTender>;
function Pane(props: Props) {
  const { state, dispatch, picker } = useTender(sale, props.methods);
  host = { state, dispatch, picker };
  return paneShown ? <TenderPane sale={Object.keys(saleWith).length ? { ...sale, ...saleWith } : sale} state={state} dispatch={dispatch} {...props} /> : null;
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

function start(props: Props = {}, wrapper = false, quantity = 1, item = blue, unitPrice = 1000, pricesIncludeTax = pricing.pricesIncludeTax) {
  const tree = (extra: Props) => <SaleHarness settings={{ ...pricing, pricesIncludeTax, taxRatesPpm: { default: 0 } }} capabilities={{ orderCreate: 12, cashRounding: true }}>
    {(current) => wrapper ? (paneShown ? <Tender sale={Object.keys(saleWith).length ? { ...current, ...saleWith } : current} {...props} {...extra} /> : null) : <Pane {...props} {...extra} />}
  </SaleHarness>;
  const root = render(tree({}));
  act(() => sale.add(item, traits));
  act(() => sale.setUnitPrice(sale.order.lineItems[0].id, unitPrice));
  if (quantity !== 1) act(() => sale.setQuantity(sale.order.lineItems[0].id, quantity));
  act(() => sale.startTender('cash'));
  return (extra: Props) => root.rerender(tree(extra));
}

/** Renders the pane with the simulated driver connected to `id` and the reader tile picked. */
async function startOn(id: string, props: Props = {}, wrapper = false, quantity = 1, item = blue, unitPrice = 1000, pricesIncludeTax = pricing.pricesIncludeTax) {
  const driver = driverOf();
  const rerender = start({ methods, drivers: registryOf(driver), ...props }, wrapper, quantity, item, unitPrice, pricesIncludeTax);
  await connect(driver, id);
  press('tender-method-reader');
  return { driver, rerender };
}

function pickUnits(units: number) {
  act(() => host.dispatch({ type: 'set-split-units', lineId: sale.order.lineItems[0].id, units, unpaidUnits: units }));
}

/** The simulated driver with its own `collect`, connected to sim-approve, with the reader tile picked. */
async function startStub(collect: PaymentDriver['collect'], props: Props = {}) {
  const driver: PaymentDriver = { ...driverOf(), collect };
  start({ methods, drivers: registryOf(driver), ...props });
  await connect(driver, 'sim-approve');
  press('tender-method-reader');
  return driver;
}
const resultOf = (input: CollectInput, extra: Partial<CollectResult> = {}): CollectResult =>
  ({ outcome: 'captured', providerRefs: {}, receipt: {}, amountMinor: input.amountMinor, transport: 'bluetooth', ...extra });
const NOT_TAKEN = "That payment wasn't taken: nothing is due, or the amount isn't valid.";
const classOf = (testId: string) => screen.getByTestId(testId).getAttribute('data-class') ?? '';

async function cancelCollect() {
  await act(async () => { press('terminal-leg-cancel'); });
  await waitFor(() => expect(screen.getByTestId('terminal-leg-status').textContent).toContain('Payment cancelled'));
}

it('server-leg step 1: a server method collects through a driver that takes server; a device-only driver gives it no tile', { timeout: 20_000 }, async () => {
  const server = { ...reader, id: 'server-reader', capture: { mode: 'server', provider: SIMULATED_PROVIDER, hardware: null } };
  const serverMethods = [...defaultPaymentMethods(), server];
  start({ methods: serverMethods, drivers: registryOf(driverOf()) });
  expect(screen.queryByTestId('tender-method-server-reader')).toBeNull();
  cleanup();

  const driver: PaymentDriver = { ...driverOf(), captureModes: ['server'] };
  start({ methods: serverMethods, drivers: registryOf(driver) });
  await connect(driver, 'sim-cancel');
  press('tender-method-server-reader');
  await act(async () => { press('tender-take'); });
  expect(sale.order.payments).toHaveLength(1);
  expect(sale.order.payments[0]).toMatchObject({ methodId: 'server-reader', status: 'pending', captureMode: 'server', amountMinor: 1000 });
  await cancelCollect();
});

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

it('T-pick: a per-item pick sends its amount and units', { timeout: 20_000 }, async () => {
  const { driver } = await startOn('sim-approve', {}, false, 2);
  const collect = vi.spyOn(driver, 'collect');
  const id = sale.order.lineItems[0].id;
  pickUnits(1);
  expect(disabled('tender-take')).toBe(false);
  await act(async () => { press('tender-take'); });
  expect(collect.mock.calls.map(([input]) => input.amountMinor)).toEqual([1000]);
  await waitFor(() => expect(sale.order.payments[0]?.status).toBe('captured'));
  const [leg] = sale.order.payments;
  expect(leg).toMatchObject({ amountMinor: 1000, units: { [id]: 1 } });
  expect(host.state.pickedUnits).toEqual({});
  expect(host.state.unitAllocations[leg.id]).toEqual({ [id]: 1 });
  expect(sale.order.balanceDueMinor).toBe(1000);
});

it("T-pick-auth: an authorized leg holds the pick's units", { timeout: 20_000 }, async () => {
  const { driver } = await startOn('sim-approve', {}, false, 2);
  vi.spyOn(driver, 'collect').mockImplementation(async (input) => resultOf(input, { outcome: 'authorized' }));
  const id = sale.order.lineItems[0].id;
  pickUnits(1);
  await act(async () => { press('tender-take'); });
  await waitFor(() => expect(sale.order.payments[0]).toMatchObject({ status: 'authorized', units: { [id]: 1 } }));
  expect(host.state.pickedUnits).toEqual({});
  expect(host.state.unitAllocations[sale.order.payments[0].id]).toEqual({ [id]: 1 });
});

it('Try again asks beforeTake and the reader for the declined 25% even after a mug is picked', { timeout: 20_000 }, async () => {
  const beforeTake = vi.fn(async () => true);
  const { driver } = await startOn('sim-decline', { percentSplit: true, beforeTake }, false, 2, mug, 952);
  const collect = vi.spyOn(driver, 'collect');
  press('tender-split-chip');
  press('tender-percent');
  press('tender-percent-25');
  await act(async () => { press('tender-take'); });
  await waitFor(() => expect(screen.getByTestId('terminal-leg-retry')).not.toBeNull());
  const id = sale.order.lineItems[0].id;
  expect(host.picker).toBeDefined();
  act(() => host.picker!.onPick(id, 1));
  expect(host.state.pickedUnits).toEqual({ [id]: 1 });
  await act(async () => { await driver.disconnect!(); });
  await connect(driver, 'sim-approve');
  await act(async () => { press('terminal-leg-retry'); });
  expect(collect.mock.calls.map(([input]) => input.amountMinor)).toEqual([476, 476]);
  expect(beforeTake).toHaveBeenCalledTimes(2);
  expect(beforeTake).toHaveBeenLastCalledWith({ methodId: 'reader', amountMinor: 476 });
  await waitFor(() => expect(sale.order.payments.map((leg) => leg.status)).toEqual(['failed', 'captured']));
  expect(sale.order.payments[1].amountMinor).toBe(476);
  expect('units' in sale.order.payments[1]).toBe(false);
  expect(host.state.pickedUnits).toEqual({});
  expect(sale.order.balanceDueMinor).toBe(1428);
});

it('Try again keeps the typed 4.00 after a mug is picked', { timeout: 20_000 }, async () => {
  const { driver } = await startOn('sim-decline', {}, false, 2, mug, 952);
  const collect = vi.spyOn(driver, 'collect');
  enter(400);
  await act(async () => { press('tender-take'); });
  await waitFor(() => expect(screen.getByTestId('terminal-leg-retry')).not.toBeNull());
  pickUnits(1);
  await act(async () => { await driver.disconnect!(); });
  await connect(driver, 'sim-approve');
  await act(async () => { press('terminal-leg-retry'); });
  expect(collect.mock.calls.map(([input]) => input.amountMinor)).toEqual([400, 400]);
  await waitFor(() => expect(sale.order.payments[1]?.status).toBe('captured'));
  expect('units' in sale.order.payments[1]).toBe(false);
});

it.each([2, 0])('Try again keeps one mug after the pick changes to %i', { timeout: 20_000 }, async (units) => {
  const { driver } = await startOn('sim-decline', {}, false, 2, mug, 952);
  const collect = vi.spyOn(driver, 'collect');
  const id = sale.order.lineItems[0].id;
  pickUnits(1);
  await act(async () => { press('tender-take'); });
  await waitFor(() => expect(screen.getByTestId('terminal-leg-retry')).not.toBeNull());
  pickUnits(units);
  expect(host.state.pickedUnits).toEqual(units ? { [id]: units } : {});
  await act(async () => { await driver.disconnect!(); });
  await connect(driver, 'sim-approve');
  await act(async () => { press('terminal-leg-retry'); });
  expect(collect.mock.calls.map(([input]) => input.amountMinor)).toEqual([952, 952]);
  await waitFor(() => expect(sale.order.payments[1]?.status).toBe('captured'));
  expect(sale.order.payments[1].units).toEqual({ [id]: 1 });
  expect(host.state.unitAllocations[sale.order.payments[1].id]).toEqual({ [id]: 1 });
});

it('Try again keeps the original balance after a third mug is added', { timeout: 20_000 }, async () => {
  const { driver } = await startOn('sim-decline', {}, false, 2, mug, 952);
  const collect = vi.spyOn(driver, 'collect');
  await act(async () => { press('tender-take'); });
  await waitFor(() => expect(screen.getByTestId('terminal-leg-retry')).not.toBeNull());
  act(() => { sale.setQuantity(sale.order.lineItems[0].id, 3); });
  expect(sale.order.balanceDueMinor).toBe(2856);
  await act(async () => { await driver.disconnect!(); });
  await connect(driver, 'sim-approve');
  await act(async () => { press('terminal-leg-retry'); });
  expect(collect.mock.calls.map(([input]) => input.amountMinor)).toEqual([1904, 1904]);
  await waitFor(() => expect(sale.order.payments[1]?.status).toBe('captured'));
  expect('units' in sale.order.payments[1]).toBe(false);
});

it('Try again keeps the original 25% through a second decline after a mug is picked', { timeout: 20_000 }, async () => {
  const { driver } = await startOn('sim-decline', { percentSplit: true }, false, 2, mug, 952);
  const collect = vi.spyOn(driver, 'collect');
  press('tender-split-chip');
  press('tender-percent');
  press('tender-percent-25');
  await act(async () => { press('tender-take'); });
  await waitFor(() => expect(screen.getByTestId('terminal-leg-retry')).not.toBeNull());
  act(() => host.picker!.onPick(sale.order.lineItems[0].id, 1));
  await act(async () => { press('terminal-leg-retry'); });
  await waitFor(() => expect(screen.getByTestId('terminal-leg-retry')).not.toBeNull());
  expect('units' in sale.order.payments[1]).toBe(false);
  await act(async () => { await driver.disconnect!(); });
  await connect(driver, 'sim-approve');
  await act(async () => { press('terminal-leg-retry'); });
  expect(collect.mock.calls.map(([input]) => input.amountMinor)).toEqual([476, 476, 476]);
  await waitFor(() => expect(sale.order.payments[2]?.status).toBe('captured'));
  expect('units' in sale.order.payments[2]).toBe(false);
});

it('Try again refuses the original balance when only one mug is due', { timeout: 20_000 }, async () => {
  const beforeTake = vi.fn(async () => true);
  const { driver } = await startOn('sim-decline', { beforeTake }, false, 2, mug, 952);
  const collect = vi.spyOn(driver, 'collect');
  await act(async () => { press('tender-take'); });
  await waitFor(() => expect(screen.getByTestId('terminal-leg-retry')).not.toBeNull());
  act(() => { sale.setQuantity(sale.order.lineItems[0].id, 1); });
  expect(sale.order.balanceDueMinor).toBe(952);
  await act(async () => { press('terminal-leg-retry'); });
  expect(beforeTake).toHaveBeenCalledTimes(1);
  expect(collect.mock.calls.map(([input]) => input.amountMinor)).toEqual([1904]);
  expect(sale.order.payments).toHaveLength(1);
  expect('units' in sale.order.payments[0]).toBe(false);
  expect(screen.getByText(NOT_TAKEN)).not.toBeNull();
  expect(screen.queryByTestId('terminal-leg')).toBeNull();
});

it('Try again refuses a picked mug whose price changed', { timeout: 20_000 }, async () => {
  const { driver } = await startOn('sim-decline', {}, false, 2, mug, 952);
  const collect = vi.spyOn(driver, 'collect');
  const id = sale.order.lineItems[0].id;
  pickUnits(1);
  await act(async () => { press('tender-take'); });
  await waitFor(() => expect(screen.getByTestId('terminal-leg-retry')).not.toBeNull());
  act(() => { sale.setUnitPrice(id, 800); });
  expect(sale.order.balanceDueMinor).toBe(1600);
  await act(async () => { press('terminal-leg-retry'); });
  expect(collect.mock.calls.map(([input]) => input.amountMinor)).toEqual([952]);
  expect(sale.order.payments).toHaveLength(1);
  expect(sale.order.payments[0].units).toEqual({ [id]: 1 });
  expect(screen.getByText(NOT_TAKEN)).not.toBeNull();
  expect(screen.queryByTestId('terminal-leg')).toBeNull();
});

it('Try again refuses a picked mug and a free item once the free item is gone, though the money is the same', { timeout: 20_000 }, async () => {
  const beforeTake = vi.fn(async () => true);
  const { driver } = await startOn('sim-decline', { beforeTake }, false, 2, mug, 952);
  const collect = vi.spyOn(driver, 'collect');
  act(() => { sale.add(blue, traits); });
  const [paid, free] = sale.order.lineItems.map((line) => line.id);
  act(() => { sale.setUnitPrice(free, 0); });
  act(() => { for (const lineId of [paid, free]) host.dispatch({ type: 'set-split-units', lineId, units: 1, unpaidUnits: 1 }); });
  await act(async () => { press('tender-take'); });
  await waitFor(() => expect(screen.getByTestId('terminal-leg-retry')).not.toBeNull());
  expect(sale.order.payments[0].units).toEqual({ [paid]: 1, [free]: 1 });
  act(() => { sale.remove(free); });
  expect(sale.order.balanceDueMinor).toBe(1904);
  await act(async () => { press('terminal-leg-retry'); });
  // The sale would refuse the stale units itself, but only after the host was asked.
  expect(beforeTake).toHaveBeenCalledTimes(1);
  expect(collect.mock.calls.map(([input]) => input.amountMinor)).toEqual([952]);
  expect(sale.order.payments).toHaveLength(1);
  expect(screen.getByText(NOT_TAKEN)).not.toBeNull();
  expect(screen.queryByTestId('terminal-leg')).toBeNull();
});

it('Try again refuses a picked mug once the sale has a return line', { timeout: 20_000 }, async () => {
  const [returned] = catalogueEntries([
    { id: 'return', title: 'Return', status: 'published', variants: [{ id: 'return-1', title: 'Return', sku: 'RET',
      calculated_price: { currency_code: 'eur', original_amount: 0, calculated_amount: -1, calculated_price: { price_list_type: 'sale' } } }] },
  ], traits);
  const { driver } = await startOn('sim-decline', {}, false, 2, mug, 952);
  const collect = vi.spyOn(driver, 'collect');
  pickUnits(1);
  await act(async () => { press('tender-take'); });
  await waitFor(() => expect(screen.getByTestId('terminal-leg-retry')).not.toBeNull());
  act(() => { sale.add(returned, traits); });
  expect(sale.order.lineItems[1].unitPriceMinor).toBe(-100);
  // The mug's own figure still fits, so only the return line refuses the retry.
  expect(sale.order.balanceDueMinor).toBe(1904);
  await act(async () => { press('terminal-leg-retry'); });
  expect(collect.mock.calls.map(([input]) => input.amountMinor)).toEqual([952]);
  expect(sale.order.payments).toHaveLength(1);
  expect(screen.getByText(NOT_TAKEN)).not.toBeNull();
  expect(screen.queryByTestId('terminal-leg')).toBeNull();
});

it('Try again sends the same mug after cancellation with no edits', { timeout: 20_000 }, async () => {
  const { driver } = await startOn('sim-cancel', {}, false, 2, mug, 952);
  const collect = vi.spyOn(driver, 'collect');
  const id = sale.order.lineItems[0].id;
  pickUnits(1);
  await act(async () => { press('tender-take'); });
  await cancelCollect();
  await act(async () => { await driver.disconnect!(); });
  await connect(driver, 'sim-approve');
  await act(async () => { press('terminal-leg-retry'); });
  expect(collect.mock.calls.map(([input]) => input.amountMinor)).toEqual([952, 952]);
  await waitFor(() => expect(sale.order.payments[1]?.status).toBe('captured'));
  expect(sale.order.payments[1].units).toEqual({ [id]: 1 });
});

it('K1: after a second decline Choose another way offers just the tea', { timeout: 20_000 }, async () => {
  const { driver } = await startOn('sim-decline', {}, false, 2, mug, 952, true);
  const collect = vi.spyOn(driver, 'collect');
  act(() => { sale.add(blue, traits); });
  const tea = sale.order.lineItems[1].id;
  act(() => { sale.setUnitPrice(tea, 500); });
  pickUnits(1);
  await act(async () => { press('tender-take'); });
  await waitFor(() => expect(screen.getByTestId('terminal-leg-retry')).not.toBeNull());
  act(() => host.picker!.onPick(tea, 1));
  pickUnits(0);
  await act(async () => { press('terminal-leg-retry'); });
  await waitFor(() => expect(screen.getByTestId('terminal-leg-another')).not.toBeNull());
  press('terminal-leg-another');
  expect(collect.mock.calls.map(([input]) => input.amountMinor)).toEqual([952, 952]);
  expect(host.state.pickedUnits).toEqual({ [tea]: 1 });
  expect(screen.getByTestId('tender-take').textContent).toMatch(/^Send \D*5[.,]00 to Simulated card reader$/);
});

it('K2: a second decline keeps an untouched mug pick', { timeout: 20_000 }, async () => {
  await startOn('sim-decline', {}, false, 2, mug, 952, true);
  act(() => { sale.add(blue, traits); });
  const [id, tea] = sale.order.lineItems.map((line) => line.id);
  act(() => { sale.setUnitPrice(tea, 500); });
  pickUnits(1);
  await act(async () => { press('tender-take'); });
  await waitFor(() => expect(screen.getByTestId('terminal-leg-retry')).not.toBeNull());
  await act(async () => { press('terminal-leg-retry'); });
  await waitFor(() => expect(screen.getByTestId('terminal-leg-retry')).not.toBeNull());
  expect(host.state.pickedUnits).toEqual({ [id]: 1 });
});

it('K3: a second decline restores both mugs and keeps the added tea', { timeout: 20_000 }, async () => {
  await startOn('sim-decline', {}, false, 2, mug, 952, true);
  act(() => { sale.add(blue, traits); });
  const [id, tea] = sale.order.lineItems.map((line) => line.id);
  act(() => { sale.setUnitPrice(tea, 500); });
  pickUnits(2);
  await act(async () => { press('tender-take'); });
  await waitFor(() => expect(screen.getByTestId('terminal-leg-retry')).not.toBeNull());
  act(() => host.picker!.onPick(tea, 1));
  await act(async () => { press('terminal-leg-retry'); });
  await waitFor(() => expect(screen.getByTestId('terminal-leg-retry')).not.toBeNull());
  expect(host.state.pickedUnits).toEqual({ [id]: 2, [tea]: 1 });
});

it('K4: a second decline restores the pick reduced to one mug', { timeout: 20_000 }, async () => {
  await startOn('sim-decline', {}, false, 2, mug, 952, true);
  act(() => { sale.add(blue, traits); });
  const [id, tea] = sale.order.lineItems.map((line) => line.id);
  act(() => { sale.setUnitPrice(tea, 500); });
  pickUnits(2);
  await act(async () => { press('tender-take'); });
  await waitFor(() => expect(screen.getByTestId('terminal-leg-retry')).not.toBeNull());
  pickUnits(1);
  await act(async () => { press('terminal-leg-retry'); });
  await waitFor(() => expect(screen.getByTestId('terminal-leg-retry')).not.toBeNull());
  expect(host.state.pickedUnits).toEqual({ [id]: 1 });
});

it('K5: a second decline leaves a cleared pick empty', { timeout: 20_000 }, async () => {
  await startOn('sim-decline', {}, false, 2, mug, 952, true);
  act(() => { sale.add(blue, traits); });
  act(() => { sale.setUnitPrice(sale.order.lineItems[1].id, 500); });
  pickUnits(1);
  await act(async () => { press('tender-take'); });
  await waitFor(() => expect(screen.getByTestId('terminal-leg-retry')).not.toBeNull());
  pickUnits(0);
  await act(async () => { press('terminal-leg-retry'); });
  await waitFor(() => expect(screen.getByTestId('terminal-leg-retry')).not.toBeNull());
  expect(host.state.pickedUnits).toEqual({});
});

it('K6: after the retry throws on a decline Choose another way offers just the tea', { timeout: 20_000 }, async () => {
  let first = true;
  saleWith = { collectTerminalLeg: async (input) => {
    const result = await sale.collectTerminalLeg(input);
    if (!first) throw new Error('wrapped sale');
    first = false;
    return result;
  } };
  const { driver } = await startOn('sim-decline', {}, false, 2, mug, 952, true);
  const collect = vi.spyOn(driver, 'collect');
  act(() => { sale.add(blue, traits); });
  const tea = sale.order.lineItems[1].id;
  act(() => { sale.setUnitPrice(tea, 500); });
  pickUnits(1);
  await act(async () => { press('tender-take'); });
  await waitFor(() => expect(screen.getByTestId('terminal-leg-retry')).not.toBeNull());
  act(() => host.picker!.onPick(tea, 1));
  pickUnits(0);
  await act(async () => { press('terminal-leg-retry'); });
  await waitFor(() => expect(screen.getByTestId('terminal-leg-another')).not.toBeNull());
  press('terminal-leg-another');
  expect(collect.mock.calls.map(([input]) => input.amountMinor)).toEqual([952, 952]);
  expect(host.state.pickedUnits).toEqual({ [tea]: 1 });
  expect(screen.getByTestId('tender-take').textContent).toMatch(/^Send \D*5[.,]00 to Simulated card reader$/);
});

it('K7: cancellation on the reader during Try again keeps just the tea', { timeout: 20_000 }, async () => {
  const { driver } = await startOn('sim-decline', {}, false, 2, mug, 952, true);
  act(() => { sale.add(blue, traits); });
  const tea = sale.order.lineItems[1].id;
  act(() => { sale.setUnitPrice(tea, 500); });
  pickUnits(1);
  await act(async () => { press('tender-take'); });
  await waitFor(() => expect(screen.getByTestId('terminal-leg-retry')).not.toBeNull());
  act(() => host.picker!.onPick(tea, 1));
  pickUnits(0);
  await act(async () => { await driver.disconnect!(); });
  await connect(driver, 'sim-cancel');
  await act(async () => { press('terminal-leg-retry'); });
  await act(async () => { await driver.cancel!(); });
  await waitFor(() => expect(sale.order.payments[1]?.status).toBe('voided'));
  expect(host.state.pickedUnits).toEqual({ [tea]: 1 });
});

it('K8: Try again refuses a repriced mug after beforeTake even when the balance stays the same', { timeout: 20_000 }, async () => {
  let answer!: (value: boolean) => void;
  const beforeTake = vi.fn(() => new Promise<boolean>((resolve) => { answer = resolve; })).mockResolvedValueOnce(true);
  const { driver } = await startOn('sim-decline', { beforeTake }, false, 2, mug, 952, true);
  const collect = vi.spyOn(driver, 'collect');
  act(() => { sale.add(blue, traits); });
  const [id, tea] = sale.order.lineItems.map((line) => line.id);
  act(() => { sale.setUnitPrice(tea, 500); });
  pickUnits(1);
  await act(async () => { press('tender-take'); });
  await waitFor(() => expect(screen.getByTestId('terminal-leg-retry')).not.toBeNull());
  pickUnits(0);
  expect(sale.order.balanceDueMinor).toBe(2404);
  await act(async () => { press('terminal-leg-retry'); });
  expect(beforeTake).toHaveBeenCalledTimes(2);
  act(() => { sale.setUnitPrice(id, 852); });
  act(() => { sale.setUnitPrice(tea, 700); });
  expect(sale.order.balanceDueMinor).toBe(2404);
  await act(async () => { answer(true); });
  expect(collect.mock.calls.map(([input]) => input.amountMinor)).toEqual([952]);
  expect(sale.order.payments).toHaveLength(1);
  expect(screen.getByText(NOT_TAKEN)).not.toBeNull();
});

it('K9: Try again sends the declined mug after beforeTake when prices are unchanged', { timeout: 20_000 }, async () => {
  let answer!: (value: boolean) => void;
  const beforeTake = vi.fn(() => new Promise<boolean>((resolve) => { answer = resolve; })).mockResolvedValueOnce(true);
  const { driver } = await startOn('sim-decline', { beforeTake }, false, 2, mug, 952, true);
  const collect = vi.spyOn(driver, 'collect');
  act(() => { sale.add(blue, traits); });
  const [id, tea] = sale.order.lineItems.map((line) => line.id);
  act(() => { sale.setUnitPrice(tea, 500); });
  pickUnits(1);
  await act(async () => { press('tender-take'); });
  await waitFor(() => expect(screen.getByTestId('terminal-leg-retry')).not.toBeNull());
  pickUnits(0);
  await act(async () => { await driver.disconnect!(); });
  await connect(driver, 'sim-approve');
  await act(async () => { press('terminal-leg-retry'); });
  expect(beforeTake).toHaveBeenCalledTimes(2);
  expect(collect).toHaveBeenCalledTimes(1);
  await act(async () => { answer(true); });
  expect(collect.mock.calls.map(([input]) => input.amountMinor)).toEqual([952, 952]);
  await waitFor(() => expect(sale.order.payments[1]?.status).toBe('captured'));
  expect(sale.order.payments[1].units).toEqual({ [id]: 1 });
});

it('K10: after cash Try again keeps both mugs and caps the reader amount at the balance', { timeout: 20_000 }, async () => {
  const { driver } = await startOn('sim-decline', {}, false, 2, mug, 952, true);
  const collect = vi.spyOn(driver, 'collect');
  const id = sale.order.lineItems[0].id;
  press('tender-method-cash');
  enter(1000);
  act(() => { press('tender-take'); });
  expect(sale.order.payments[0]).toMatchObject({ method: 'cash', amountMinor: 1000 });
  expect(sale.order.balanceDueMinor).toBe(904);
  press('tender-method-reader');
  pickUnits(2);
  await act(async () => { press('tender-take'); });
  await waitFor(() => expect(screen.getByTestId('terminal-leg-retry')).not.toBeNull());
  await act(async () => { await driver.disconnect!(); });
  await connect(driver, 'sim-approve');
  await act(async () => { press('terminal-leg-retry'); });
  expect(collect.mock.calls.map(([input]) => input.amountMinor)).toEqual([904, 904]);
  await waitFor(() => expect(sale.order.payments[2]?.status).toBe('captured'));
  expect(sale.order.payments[2].amountMinor).toBe(904);
  expect(sale.order.payments[2].units).toEqual({ [id]: 2 });
});

it('T-pick-retry: Try again after a decline sends the same pick', { timeout: 20_000 }, async () => {
  const { driver } = await startOn('sim-decline', {}, false, 3);
  const collect = vi.spyOn(driver, 'collect');
  const id = sale.order.lineItems[0].id;
  pickUnits(2);
  await act(async () => { press('tender-take'); });
  await waitFor(() => expect(screen.getByTestId('terminal-leg-retry')).not.toBeNull());
  expect(host.state.pickedUnits).toEqual({ [id]: 2 });
  await act(async () => { await driver.disconnect!(); });
  await connect(driver, 'sim-approve');
  await act(async () => { press('terminal-leg-retry'); });
  expect(collect.mock.calls.every(([input]) => input.amountMinor <= 2000)).toBe(true);
  expect(collect.mock.calls.map(([input]) => input.amountMinor)).toEqual([2000, 2000]);
  await waitFor(() => expect(sale.order.payments.map((leg) => leg.status)).toEqual(['failed', 'captured']));
  expect(sale.order.payments[1].units).toEqual({ [id]: 2 });
  expect(sale.order.balanceDueMinor).toBe(1000);
});

it('T-pick-throw: a wrapped sale that throws after the reader declined puts the pick back, and Try again sends no more than the pick', { timeout: 20_000 }, async () => {
  let first = true;
  saleWith = { collectTerminalLeg: async (input) => {
    const result = await sale.collectTerminalLeg(input);
    if (first) { first = false; throw new Error('wrapped sale'); }
    return result;
  } };
  const { driver } = await startOn('sim-decline', {}, false, 3);
  const collect = vi.spyOn(driver, 'collect');
  const id = sale.order.lineItems[0].id;
  pickUnits(2);
  await act(async () => { press('tender-take'); });
  await waitFor(() => expect(screen.getByTestId('terminal-leg-retry')).not.toBeNull());
  expect(host.state.pickedUnits).toEqual({ [id]: 2 });
  expect(sale.order.payments[0].status).toBe('failed');
  await act(async () => { await driver.disconnect!(); });
  await connect(driver, 'sim-approve');
  await act(async () => { press('terminal-leg-retry'); });
  await waitFor(() => expect(sale.order.payments.map((leg) => leg.status)).toEqual(['failed', 'captured']));
  expect(collect.mock.calls.every(([input]) => input.amountMinor <= 2000)).toBe(true);
  expect(sale.order.payments[1].units).toEqual({ [id]: 2 });
  expect(sale.order.balanceDueMinor).toBe(1000);
});

it('T-pick-reclamp: Try again refuses two picked mugs after the quantity drops to one', { timeout: 20_000 }, async () => {
  const { driver } = await startOn('sim-decline', {}, false, 3, mug, 1000);
  const collect = vi.spyOn(driver, 'collect');
  const id = sale.order.lineItems[0].id;
  pickUnits(2);
  await act(async () => { press('tender-take'); });
  await waitFor(() => expect(screen.getByTestId('terminal-leg-retry')).not.toBeNull());
  expect(host.state.pickedUnits).toEqual({ [id]: 2 });
  act(() => { sale.setQuantity(id, 1); });
  await act(async () => { await driver.disconnect!(); });
  await connect(driver, 'sim-approve');
  await act(async () => { press('terminal-leg-retry'); });
  expect(collect.mock.calls.map(([input]) => input.amountMinor)).toEqual([2000]);
  expect(sale.order.payments).toHaveLength(1);
  expect(sale.order.payments[0].units).toEqual({ [id]: 2 });
  expect(screen.getByText(NOT_TAKEN)).not.toBeNull();
  expect(screen.queryByTestId('terminal-leg')).toBeNull();
});

it('T-pick-another: Choose another way after a decline keeps the pick', { timeout: 20_000 }, async () => {
  await startOn('sim-decline', {}, false, 3);
  const id = sale.order.lineItems[0].id;
  pickUnits(2);
  const money = /^Send (.+?) to /.exec(screen.getByTestId('tender-take').textContent!)![1];
  await act(async () => { press('tender-take'); });
  await waitFor(() => expect(screen.getByTestId('terminal-leg-another')).not.toBeNull());
  press('terminal-leg-another');
  expect(host.state.pickedUnits).toEqual({ [id]: 2 });
  expect(sale.order.payments[0].status).toBe('failed');
  expect(screen.getByTestId('tender-take').textContent).toContain(money);
});

it('CR row 2: a Send that failed because another order finished the sale says so and puts the pick back', { timeout: 20_000 }, async () => {
  let stop!: () => void;
  const read = new Promise<void>((resolve) => { stop = resolve; });
  saleWith = { collectTerminalLeg: async ({ method, amountMinor, units }) => {
    const legId = sale.addTender({ method: 'external', methodId: method.id, captureMode: 'device', status: 'pending', amountMinor, units })!;
    await read;
    sale.setTenderStatus(legId, 'failed');
    return { legId, amountMinor, outcome: 'failed', failureReason: 'finished_elsewhere', collect: null, chargedMinor: null };
  } };
  await startOn('sim-approve', {}, false, 3);
  pickUnits(2);
  await act(async () => { press('tender-take'); });
  expect(host.state.pickedUnits).toEqual({ [sale.order.lineItems[0].id]: 1 }); // the leg holds the other two
  await act(async () => { stop(); });
  expect(screen.getByTestId('terminal-leg-status').textContent).toBe('Payment failed: This sale was already finished as another order, so the card reader was not asked.');
  expect(host.state.pickedUnits).toEqual({ [sale.order.lineItems[0].id]: 2 });
});

it('a Send that failed because the carried coupon went stale says the sentence, not the code', { timeout: 20_000 }, async () => {
  saleWith = { collectTerminalLeg: async ({ method, amountMinor, units }) => {
    const legId = sale.addTender({ method: 'external', methodId: method.id, captureMode: 'device', status: 'pending', amountMinor, units })!;
    sale.setTenderStatus(legId, 'failed');
    return { legId, amountMinor, outcome: 'failed', failureReason: 'coupon_carry_stale', collect: null, chargedMinor: null };
  } };
  await startOn('sim-approve', {}, false, 3);
  await act(async () => { press('tender-take'); });
  expect(screen.getByTestId('terminal-leg-status').textContent).toBe('Payment failed: The sale changed after the store refused its coupon, so the amount carried for it no longer applies. Reopen the sale without the coupon to take payment.');
});

it.each([
  ['coupon_carry_stale', 'This sale was already finished as another order, so the card reader was not asked.'],
  ['amount_mismatch', null],
])('a Send that failed with %s, then another order finished the sale: only the coupon sentence gives way', { timeout: 20_000 }, async (failureReason, words) => {
  saleWith = { collectTerminalLeg: async ({ method, amountMinor, units }) => {
    const legId = sale.addTender({ method: 'external', methodId: method.id, captureMode: 'device', status: 'pending', amountMinor, units })!;
    sale.setTenderStatus(legId, 'failed');
    return { legId, amountMinor, outcome: 'failed', failureReason, collect: null, chargedMinor: null };
  } };
  const { rerender } = await startOn('sim-approve', {}, false, 3);
  await act(async () => { press('tender-take'); });
  const before = screen.getByTestId('terminal-leg-status').textContent;
  saleWith = { ...saleWith, finishedElsewhere: SALE_FINISHED_ELSEWHERE_OPEN };
  rerender({});
  expect(screen.getByTestId('terminal-leg-status').textContent).toBe(words === null ? before : `Payment failed: ${words}`);
});

it('T-pick-cancel: a cancelled Send puts the pick back', { timeout: 20_000 }, async () => {
  await startOn('sim-cancel', {}, false, 3);
  const id = sale.order.lineItems[0].id;
  pickUnits(2);
  await act(async () => { press('tender-take'); });
  await cancelCollect();
  expect(sale.order.payments[0].status).toBe('voided');
  expect(host.state.pickedUnits).toEqual({ [id]: 2 });
});

it('T-pick-unmount: a collect that settles after a remount keeps its units on the leg', { timeout: 20_000 }, async () => {
  const { driver, rerender } = await startOn('sim-approve', {}, false, 2);
  let settle!: (result: CollectResult) => void;
  const deferred = new Promise<CollectResult>((resolve) => { settle = resolve; });
  const collect = vi.spyOn(driver, 'collect').mockImplementation(() => deferred);
  const id = sale.order.lineItems[0].id;
  pickUnits(1);
  await act(async () => { press('tender-take'); });
  expect(sale.order.payments[0]).toMatchObject({ status: 'pending', units: { [id]: 1 } });
  paneShown = false;
  rerender({});
  expect(screen.queryByTestId('tender-pane')).toBeNull();
  paneShown = true;
  rerender({});
  await act(async () => { settle(resultOf(collect.mock.calls[0][0], { amountMinor: 1000 })); });
  await waitFor(() => expect(sale.order.payments[0]?.status).toBe('captured'));
  expect(sale.order.payments[0].units).toEqual({ [id]: 1 });
  expect(sale.order.balanceDueMinor).toBe(1000);
});

it('T-split-units: an amount split sends no units', { timeout: 20_000 }, async () => {
  const { driver } = await startOn('sim-approve');
  const collect = vi.spyOn(driver, 'collect');
  press('tender-split-chip');
  press('tender-split-even-2');
  await act(async () => { press('tender-take'); });
  expect(collect.mock.calls.map(([input]) => input.amountMinor)).toEqual([500]);
  await waitFor(() => expect(sale.order.payments[0]?.status).toBe('captured'));
  expect(sale.order.balanceDueMinor).toBe(500);
  expect('units' in sale.order.payments[0]).toBe(false);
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

it.each([true, false])('P1/P2: a held result leaves the reader view and is explained once (ledger: %s)', { timeout: 20_000 }, async (ledger) => {
  const server = { ...reader, id: 'server-reader', capture: { mode: 'server', provider: SIMULATED_PROVIDER, hardware: null } };
  const driver: PaymentDriver = { ...driverOf(), captureModes: ['server'], collect: vi.fn().mockRejectedValue(new PaymentStateUnknownError('pi_1')) };
  start({ methods: [...defaultPaymentMethods(), server], drivers: registryOf(driver), ledger });
  await connect(driver, 'sim-approve');
  press('tender-method-server-reader');
  await act(async () => { press('tender-take'); });
  const [leg] = sale.order.payments;
  expect(leg).toMatchObject({ status: 'pending', paymentIntentId: 'pi_1' });
  expect(screen.queryByTestId('terminal-leg')).toBeNull();
  expect(screen.queryByTestId('tender-terminal-unrecorded')).toBeNull();
  expect(screen.getByTestId(ledger ? `tender-leg-${leg.id}-unknown` : 'tender-terminal-held').textContent).toBe(SERVER_LEG_UNKNOWN);
  if (ledger) expect(screen.queryByTestId('tender-terminal-held')).toBeNull();
});

it('an unrecorded result shows the not-recorded alert, and a later cash take clears it', { timeout: 20_000 }, async () => {
  await startStub(async (input) => resultOf(input, { amountMinor: -1 }));
  enter(400);
  await act(async () => { press('tender-take'); });
  await waitFor(() => expect(screen.getByTestId('tender-terminal-unrecorded')).not.toBeNull());
  press('tender-method-cash');
  enter(600);
  await act(async () => { press('tender-take'); });
  expect(sale.order.payments.map((leg) => [leg.method, leg.amountMinor])).toEqual([['external', 400], ['cash', 600]]);
  await waitFor(() => expect(screen.queryByTestId('tender-terminal-unrecorded')).toBeNull());
});

it('T-auth: an authorized collect closes the view, reports onTaken once and keeps Complete sale disabled', { timeout: 20_000 }, async () => {
  const onTaken = vi.fn();
  await startStub(async (input) => resultOf(input, { outcome: 'authorized' }), { onTaken });
  await act(async () => { press('tender-take'); });
  await waitFor(() => expect(sale.order.payments[0]?.status).toBe('authorized'));
  await waitFor(() => expect(screen.queryByTestId('terminal-leg')).toBeNull());
  expect(onTaken.mock.calls).toEqual([[sale.order.payments[0].id]]);
  expect(disabled('tender-complete')).toBe(true);
});

it('T-refused: a refused collect clears the view and shows the not-taken alert', { timeout: 20_000 }, async () => {
  saleWith = { collectTerminalLeg: async () => ({ legId: null, amountMinor: null, outcome: 'refused', failureReason: null, collect: null, chargedMinor: null }) };
  await startOn('sim-approve');
  await act(async () => { press('tender-take'); });
  expect(screen.queryByTestId('terminal-leg')).toBeNull();
  expect(screen.getByText(NOT_TAKEN)).not.toBeNull();
  expect(sale.order.payments).toHaveLength(0);
});

it('T-partial: an under-charge shows the ledger partial line and no unrecorded alert', { timeout: 20_000 }, async () => {
  await startStub(async (input) => resultOf(input, { amountMinor: 600 }));
  await act(async () => { press('tender-take'); });
  await waitFor(() => expect(screen.getByTestId(`tender-leg-${sale.order.payments[0].id}-partial`)).not.toBeNull());
  expect(sale.order.payments[0]).toMatchObject({ amountMinor: 1000, status: 'pending', partial: { chargedMinor: 600 } });
  expect(screen.queryByTestId('terminal-leg')).toBeNull();
  expect(screen.queryByTestId('tender-terminal-unrecorded')).toBeNull();
});

it('T-over: an over-charge shows the ledger partial line and no unrecorded alert', { timeout: 20_000 }, async () => {
  await startStub(async (input) => resultOf(input, { amountMinor: 1200 }));
  await act(async () => { press('tender-take'); });
  await waitFor(() => expect(screen.getByTestId(`tender-leg-${sale.order.payments[0].id}-partial`)).not.toBeNull());
  expect(sale.order.payments[0]).toMatchObject({ amountMinor: 1000, status: 'pending', partial: { chargedMinor: 1200 } });
  expect(screen.queryByTestId('tender-terminal-unrecorded')).toBeNull();
});

it('T-partial-unrec: a partial the sale did not record shows the not-recorded alert', { timeout: 20_000 }, async () => {
  saleWith = { collectTerminalLeg: async () => ({ legId: 'gone', amountMinor: 1000, outcome: 'unrecorded', failureReason: 'partial_unrecorded', collect: null, chargedMinor: 600 }) };
  await startOn('sim-approve');
  await act(async () => { press('tender-take'); });
  await waitFor(() => expect(screen.getByTestId('tender-terminal-unrecorded')).not.toBeNull());
});

it('T-before-throw: a beforeTake that throws collects nothing and releases the claim', { timeout: 20_000 }, async () => {
  const beforeTake = vi.fn(async (): Promise<boolean> => { throw new Error('host refused'); });
  const { driver } = await startOn('sim-approve', { beforeTake });
  const collect = vi.spyOn(driver, 'collect');
  await act(async () => { press('tender-take'); });
  expect(beforeTake).toHaveBeenCalledTimes(1);
  expect(collect).not.toHaveBeenCalled();
  expect(sale.order.payments).toHaveLength(0);
  expect(disabled('tender-take')).toBe(false);
});

it('T-before-changed: a sale change while beforeTake waits shows the notice, collects nothing and releases the claim', { timeout: 20_000 }, async () => {
  let answer!: (value: boolean) => void;
  const beforeTake = vi.fn(() => new Promise<boolean>((resolve) => { answer = resolve; }));
  const { driver } = await startOn('sim-approve', { beforeTake });
  const collect = vi.spyOn(driver, 'collect');
  await act(async () => { press('tender-take'); });
  expect(disabled('tender-take')).toBe(true);
  act(() => { sale.setUnitPrice(sale.order.lineItems[0].id, 900); });
  await act(async () => { answer(true); });
  expect(screen.getByTestId('tender-sale-changed')).not.toBeNull();
  expect(collect).not.toHaveBeenCalled();
  expect(sale.order.payments).toHaveLength(0);
  expect(disabled('tender-take')).toBe(false);
});

it('T-unmount: a remounted pane keeps Send disabled until the collect it lost settles', { timeout: 20_000 }, async () => {
  const { driver, rerender } = await startOn('sim-cancel');
  enter(400);
  await act(async () => { press('tender-take'); });
  expect(sale.order.payments[0]).toMatchObject({ status: 'pending', amountMinor: 400 });
  paneShown = false;
  rerender({});
  expect(screen.queryByTestId('tender-pane')).toBeNull();
  paneShown = true;
  rerender({});
  expect(disabled('tender-take')).toBe(true);
  expect(screen.getByTestId('tender-take').getAttribute('aria-busy')).toBe('true');
  await act(async () => { await driver.cancel!(); });
  await waitFor(() => expect(sale.order.payments[0].status).toBe('voided'));
  await waitFor(() => expect(disabled('tender-take')).toBe(false));
});

it('T-throw: a collect that throws ends on the failed view, and Send is enabled after Choose another way', { timeout: 20_000 }, async () => {
  saleWith = { collectTerminalLeg: async () => { throw new Error('wrapped sale'); } };
  await startOn('sim-approve');
  await act(async () => { press('tender-take'); });
  await waitFor(() => expect(screen.getByTestId('terminal-leg-status').textContent).toContain('Payment failed'));
  expect(screen.getByTestId('terminal-leg-retry')).not.toBeNull();
  press('terminal-leg-another');
  expect(disabled('tender-take')).toBe(false);
});

it('T-cap: with an authorized device leg of 400 on the sale, the leg view shows the 6.00 the reader is asked for', { timeout: 20_000 }, async () => {
  let settle!: (result: CollectResult) => void;
  const asked: number[] = [];
  await startStub((input) => {
    asked.push(input.amountMinor);
    return asked.length === 1 ? Promise.resolve(resultOf(input, { outcome: 'authorized' })) : new Promise((resolve) => { settle = resolve; });
  });
  enter(400);
  await act(async () => { press('tender-take'); });
  await waitFor(() => expect(sale.order.payments[0]?.status).toBe('authorized'));
  await act(async () => { press('tender-take'); });
  expect(asked).toEqual([400, 600]);
  expect(screen.getByTestId('terminal-leg-amount').textContent).toMatch(/6[.,]00/);
  expect(screen.getByTestId('terminal-leg-amount').textContent).not.toMatch(/10[.,]00/);
  await act(async () => { settle(resultOf({ amountMinor: 600 } as CollectInput, { outcome: 'cancelled' })); });
  await waitFor(() => expect(screen.getByTestId('terminal-leg-status').textContent).toContain('Payment cancelled'));
});

it('T-cap-label: with an authorized device leg of 400 on the sale, Send names the 6.00 the reader is asked for', { timeout: 20_000 }, async () => {
  let settle!: (result: CollectResult) => void;
  const asked: number[] = [];
  await startStub((input) => {
    asked.push(input.amountMinor);
    return asked.length === 1 ? Promise.resolve(resultOf(input, { outcome: 'authorized' })) : new Promise((resolve) => { settle = resolve; });
  });
  expect(screen.getByTestId('tender-take').textContent).toMatch(/^Send .*10[.,]00 to Simulated card reader$/);
  enter(400);
  expect(screen.getByTestId('tender-take').textContent).toMatch(/^Send .*4[.,]00 to Simulated card reader$/);
  await act(async () => { press('tender-take'); });
  await waitFor(() => expect(sale.order.payments[0]?.status).toBe('authorized'));
  const label = screen.getByTestId('tender-take').textContent;
  expect(label).toMatch(/6[.,]00/);
  expect(label).not.toMatch(/10[.,]00/);
  const figure = label?.match(/^Send (.+?) to /)?.[1];
  await act(async () => { press('tender-take'); });
  expect(asked).toEqual([400, 600]);
  expect(screen.getByTestId('terminal-leg-amount').textContent).toBe(figure);
  await act(async () => { settle(resultOf({ amountMinor: 600 } as CollectInput, { outcome: 'cancelled' })); });
  await waitFor(() => expect(screen.getByTestId('terminal-leg-status').textContent).toContain('Payment cancelled'));
});

it('T-cap-take: with an authorized device leg of 400 on the sale, the manual card Take names and records 6.00', { timeout: 20_000 }, async () => {
  await startStub(async (input) => resultOf(input, { outcome: 'authorized' }));
  enter(400);
  await act(async () => { press('tender-take'); });
  await waitFor(() => expect(sale.order.payments[0]?.status).toBe('authorized'));
  press('tender-method-external');
  const label = screen.getByTestId('tender-take').textContent;
  expect(label).toMatch(/^Take .*6[.,]00 in Card terminal$/);
  expect(label).not.toMatch(/10[.,]00/);
  await act(async () => { press('tender-take'); });
  expect(sale.order.payments[1]).toMatchObject({ amountMinor: 600 });
});

it('T-cap-before-send: with an authorized device leg of 400 on the sale, beforeTake is told the 600 the reader is asked for', { timeout: 20_000 }, async () => {
  const beforeTake = vi.fn<NonNullable<Props['beforeTake']>>(async () => true);
  let settle!: (result: CollectResult) => void;
  const asked: number[] = [];
  await startStub((input) => {
    asked.push(input.amountMinor);
    return asked.length === 1 ? Promise.resolve(resultOf(input, { outcome: 'authorized' })) : new Promise((resolve) => { settle = resolve; });
  }, { beforeTake });
  enter(400);
  await act(async () => { press('tender-take'); });
  await waitFor(() => expect(sale.order.payments[0]?.status).toBe('authorized'));
  await act(async () => { press('tender-take'); });
  expect(asked).toEqual([400, 600]);
  expect(beforeTake.mock.calls.map(([take]) => take)).toEqual([
    { methodId: 'reader', amountMinor: 400 }, { methodId: 'reader', amountMinor: 600 },
  ]);
  await act(async () => { settle(resultOf({ amountMinor: 600 } as CollectInput, { outcome: 'cancelled' })); });
  await waitFor(() => expect(screen.getByTestId('terminal-leg-status').textContent).toContain('Payment cancelled'));
});

it('T-cap-before-take: with an authorized device leg of 400 on the sale, the manual card Take tells beforeTake 600', { timeout: 20_000 }, async () => {
  const beforeTake = vi.fn(async () => true);
  await startStub(async (input) => resultOf(input, { outcome: 'authorized' }), { beforeTake });
  enter(400);
  await act(async () => { press('tender-take'); });
  await waitFor(() => expect(sale.order.payments[0]?.status).toBe('authorized'));
  press('tender-method-external');
  await act(async () => { press('tender-take'); });
  expect(beforeTake).toHaveBeenLastCalledWith({ methodId: 'external', amountMinor: 600 });
  await waitFor(() => expect(sale.order.payments[1]).toMatchObject({ amountMinor: 600 }));
});

it('T-split-share: a 2-way split sends the share to the reader and leaves the other share due', { timeout: 20_000 }, async () => {
  const { driver } = await startOn('sim-approve');
  const collect = vi.spyOn(driver, 'collect');
  press('tender-split-chip');
  press('tender-split-even-2');
  await act(async () => { press('tender-take'); });
  expect(collect.mock.calls.map(([input]) => input.amountMinor)).toEqual([500]);
  await waitFor(() => expect(sale.order.payments[0]?.status).toBe('captured'));
  expect(sale.order.balanceDueMinor).toBe(500);
});

it('T-after-cash: after a captured cash leg of 300 the reader is asked for 700 and Complete sale is enabled', { timeout: 20_000 }, async () => {
  const { driver } = await startOn('sim-approve');
  const collect = vi.spyOn(driver, 'collect');
  press('tender-method-cash');
  enter(300);
  act(() => { press('tender-take'); });
  expect(sale.order.payments[0]).toMatchObject({ method: 'cash', amountMinor: 300 });
  expect(capturedMinor(sale.order.payments)).toBe(300);
  press('tender-method-reader');
  await act(async () => { press('tender-take'); });
  expect(collect.mock.calls.map(([input]) => input.amountMinor)).toEqual([700]);
  await waitFor(() => expect(sale.order.payments[1]?.status).toBe('captured'));
  expect(sale.order.balanceDueMinor).toBe(0);
  await waitFor(() => expect(disabled('tender-complete')).toBe(false));
});

it('T-late: a driver registered after the pane mounts gets its device tile', { timeout: 20_000 }, () => {
  const registry = createPaymentDriverRegistry();
  start({ methods, drivers: registry });
  expect(screen.queryByTestId('tender-method-reader')).toBeNull();
  act(() => registry.register(driverOf()));
  expect(screen.getByTestId('tender-method-reader')).not.toBeNull();
});

it('T-dot: the device tile dot turns to the connected tone when the reader connects', { timeout: 20_000 }, async () => {
  const driver = driverOf();
  start({ methods, drivers: registryOf(driver) });
  expect(classOf('tender-method-reader-dot')).toContain('bg-muted-foreground');
  expect(classOf('tender-method-reader-dot')).not.toContain('bg-success');
  await connect(driver, 'sim-approve');
  expect(classOf('tender-method-reader-dot')).toContain('bg-success');
});

it('A1/A5: Bluetooth off moves only the reader out of the grid and folds its reason', { timeout: 20_000 }, () => {
  const manual = paymentMethodOf('external');
  manual.capture.provider = SIMULATED_PROVIDER;
  start({ methods: [paymentMethodOf('cash'), manual, reader], drivers: registryOf(driverOf({ available: false, reason: 'bluetooth_off' })) });
  expect(screen.queryByTestId('tender-method-reader')).toBeNull();
  const toggle = screen.getByTestId('tender-unavailable-toggle');
  expect(toggle.textContent).toBe('Simulated card reader is not available right now');
  expect(toggle.getAttribute('aria-expanded')).toBe('false');
  expect(screen.queryByTestId('tender-unavailable-reader')).toBeNull();
  press('tender-unavailable-toggle');
  expect(toggle.getAttribute('aria-expanded')).toBe('true');
  expect(screen.getByTestId('tender-unavailable-reader')).not.toBeNull();
  expect(screen.getByTestId('tender-unavailable-reader-reason').textContent).toBe('Turn on Bluetooth to use the reader');
  expect(screen.queryByTestId('tender-method-reader-dot')).toBeNull();
  expect(disabled('tender-method-cash')).toBe(false);
  expect(disabled('tender-method-external')).toBe(false);
});

it('A2: unsupported names the reader method in the update instruction', { timeout: 20_000 }, () => {
  start({ methods, drivers: registryOf(driverOf({ available: false, reason: 'unsupported' })) });
  press('tender-unavailable-toggle');
  expect(screen.getByTestId('tender-unavailable-reader-reason').textContent).toBe('Update the app to use Simulated card reader');
});

it.each([
  ['web', "Only the app's readers are allowed for this payment method. Allow smart readers in the store's settings to pay from this till."],
  ['permission', 'Allow access to the reader in app settings'],
  ['not_logged_in', 'Sign in to the payment provider'],
] as const)('A3: %s removes the reader tile and explains why', { timeout: 20_000 }, (reason, line) => {
  start({ methods, drivers: registryOf(driverOf({ available: false, reason })) });
  expect(screen.queryByTestId('tender-method-reader')).toBeNull();
  press('tender-unavailable-toggle');
  expect(screen.getByTestId('tender-unavailable-reader-reason').textContent).toBe(line);
});

it('A4: SDK sign-in stays reachable by picking the reader', { timeout: 20_000 }, () => {
  start({ methods, drivers: registryOf({ ...driverOf({ available: false, reason: 'not_logged_in' }), capabilities: { discovery: 'sdk_ui', cancel: 'app', refund: false } }) });
  expect(screen.queryByTestId('tender-unavailable-toggle')).toBeNull();
  expect(disabled('tender-method-reader')).toBe(false);
  expect(screen.queryByTestId('tender-method-reader-unavailable')).toBeNull();
  press('tender-method-reader');
  expect(host.state.methodId).toBe('reader');
});

it('A4b: an sdk_ui driver with Bluetooth off is still blocked', { timeout: 20_000 }, () => {
  start({ methods, drivers: registryOf({ ...driverOf({ available: false, reason: 'bluetooth_off' }), capabilities: { discovery: 'sdk_ui', cancel: 'app', refund: false } }) });
  expect(screen.queryByTestId('tender-method-reader')).toBeNull();
  press('tender-unavailable-toggle');
  expect(screen.getByTestId('tender-unavailable-reader-reason').textContent).toBe('Turn on Bluetooth to use the reader');
});

it('A5: an available reader keeps its dot and is selectable', { timeout: 20_000 }, () => {
  start({ methods, drivers: registryOf(driverOf()) });
  expect(screen.queryByTestId('tender-unavailable-toggle')).toBeNull();
  expect(disabled('tender-method-reader')).toBe(false);
  expect(screen.queryByTestId('tender-method-reader-unavailable')).toBeNull();
  expect(screen.getByTestId('tender-method-reader-dot')).not.toBeNull();
});

it('A6: Send is disabled when the connected selected driver becomes unavailable', { timeout: 20_000 }, async () => {
  let availability: DriverAvailability = { available: true };
  const driver = { ...driverOf(), availability: () => availability };
  const rerender = start({ methods, drivers: registryOf(driver) });
  press('tender-method-reader');
  await connect(driver, 'sim-approve');
  enter(300);
  expect(disabled('tender-take')).toBe(false);
  availability = { available: false, reason: 'bluetooth_off' };
  rerender({});
  expect(disabled('tender-take')).toBe(true);
});

it('A6b: after the selected reader becomes unavailable, the cashier can still pick cash', { timeout: 20_000 }, async () => {
  let availability: DriverAvailability = { available: true };
  const driver = { ...driverOf(), availability: () => availability };
  const rerender = start({ methods, drivers: registryOf(driver) });
  press('tender-method-reader');
  await connect(driver, 'sim-approve');
  enter(300);
  expect(disabled('tender-take')).toBe(false);
  availability = { available: false, reason: 'bluetooth_off' };
  rerender({});
  press('tender-method-cash');
  expect(host.state.methodId).toBe('cash');
  expect(disabled('tender-method-cash')).toBe(false);
});

it('A7: an off-contract reason lists the method with the update-the-app line', { timeout: 20_000 }, () => {
  start({ methods, drivers: registryOf(driverOf({ available: false, reason: 'from_a_newer_pos' } as unknown as DriverAvailability)) });
  expect(screen.queryByTestId('tender-method-reader')).toBeNull();
  press('tender-unavailable-toggle');
  expect(screen.getByTestId('tender-unavailable-reader-reason').textContent).toBe('Update the app to use Simulated card reader');
});

it('N1: two unavailable device methods fold into one "2 not available" line', { timeout: 20_000 }, () => {
  start({ methods: [...defaultPaymentMethods(), reader, { ...reader, id: 'reader2', title: 'Second reader' }], drivers: registryOf(driverOf({ available: false, reason: 'bluetooth_off' })) });
  expect(screen.getByTestId('tender-unavailable-toggle').textContent).toBe('2 not available right now');
  expect(screen.queryByTestId('tender-method-reader')).toBeNull();
  expect(screen.queryByTestId('tender-method-reader2')).toBeNull();
  press('tender-unavailable-toggle');
  expect(screen.getByTestId('tender-unavailable-reader')).not.toBeNull();
  expect(screen.getByTestId('tender-unavailable-reader2')).not.toBeNull();
  expect(disabled('tender-method-cash')).toBe(false);
});

it('N1b: pressing the line again folds the list', { timeout: 20_000 }, () => {
  start({ methods, drivers: registryOf(driverOf({ available: false, reason: 'bluetooth_off' })) });
  press('tender-unavailable-toggle');
  press('tender-unavailable-toggle');
  expect(screen.queryByTestId('tender-unavailable-reader')).toBeNull();
  expect(screen.getByTestId('tender-unavailable-toggle').getAttribute('aria-expanded')).toBe('false');
});

it('T-battery: the battery shows only on the selected device tile, and only when the reader reports one', { timeout: 20_000 }, async () => {
  const driver = driverOf();
  start({ methods, drivers: registryOf(driver) });
  const [found] = (await driver.discoverReaders!('bluetooth')).filter((r) => r.id === 'sim-approve');
  await act(async () => { await driver.connect!({ ...found, battery: null }, null); });
  press('tender-method-reader');
  expect(screen.queryByTestId('tender-method-reader-battery')).toBeNull();
  await act(async () => { await driver.disconnect!(); });
  await connect(driver, 'sim-approve');
  expect(screen.getByTestId('tender-method-reader-battery').textContent).toContain('82');
  press('tender-method-cash');
  expect(screen.queryByTestId('tender-method-reader-battery')).toBeNull();
});

it('T-split-ref: the startTender card leg reference is not drawn while a device method is picked', { timeout: 20_000 }, async () => {
  const driver = driverOf();
  start({ methods, drivers: registryOf(driver) });
  await connect(driver, 'sim-approve');
  act(() => sale.cancelTender());
  act(() => sale.startTender('external'));
  expect(screen.getByLabelText('Terminal reference')).not.toBeNull();
  act(() => host.dispatch({ type: 'pick-method', methodId: 'reader', prefillMinor: 0, readerId: null }));
  expect(screen.queryByLabelText('Terminal reference')).toBeNull();
});

it('S1: the cancel-payment view titles a captured device leg by its method', { timeout: 20_000 }, async () => {
  await startOn('sim-approve', { offline: true });
  await act(async () => { press('tender-take'); });
  await waitFor(() => expect(sale.order.payments[0]?.status).toBe('captured'));
  fireEvent.click(screen.getByRole('button', { name: 'Back' }));
  const line = screen.getByTestId(`tender-cancel-leg-${sale.order.payments[0].id}`).textContent;
  expect(line).toContain('Simulated card reader');
  expect(line).not.toContain(' on reader ');
});

it('X16: Back completes a captured reader payment once and puts it on the receipt', { timeout: 20_000 }, async () => {
  const complete = vi.fn(() => sale.complete());
  saleWith = { complete };
  await startOn('sim-approve');
  await act(async () => { press('tender-take'); });
  await waitFor(() => expect(sale.order.payments[0]?.status).toBe('captured'));
  await waitFor(() => expect(disabled('tender-complete')).toBe(false));
  const id = sale.order.payments[0].id;
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Back' })); });
  expect(complete).toHaveBeenCalledTimes(1);
  expect(sale.stage.kind).toBe('receipt');
  if (sale.stage.kind !== 'receipt') throw new Error('no receipt');
  expect(sale.stage.order.payments).toMatchObject([{ id, methodId: 'reader', status: 'captured', amountMinor: 1000 }]);
});

it('N3: the reader line is disabled once the selected reader becomes unavailable', { timeout: 20_000 }, () => {
  let availability: DriverAvailability = { available: true };
  const driver = { ...driverOf(), availability: () => availability };
  const rerender = start({ methods, drivers: registryOf(driver), onOpenReaderSettings: vi.fn() });
  press('tender-method-reader');
  expect(disabled('reader-connection-settings-link')).toBe(false);
  availability = { available: false, reason: 'bluetooth_off' };
  rerender({});
  expect(disabled('reader-connection-settings-link')).toBe(true);
});

it('N3b: an sdk_ui driver signed out keeps the reader line enabled', { timeout: 20_000 }, () => {
  const driver: PaymentDriver = { ...driverOf({ available: false, reason: 'not_logged_in' }), capabilities: { discovery: 'sdk_ui', cancel: 'app', refund: false } };
  start({ methods, drivers: registryOf(driver), onOpenReaderSettings: vi.fn() });
  press('tender-method-reader');
  expect(disabled('reader-connection-settings-link')).toBe(false);
});

// A pane remounted while the reader collects (#3161). The sale is 27.36: three units of 9.12.
type Send = { result?: Partial<CollectResult>; remount?: 'none' | 'collecting' | 'after'; props?: Props; wrapper?: boolean };
/** Opens the sale with the reader picked and its answer held back; `send` presses Send, remounts the pane as asked and lets the reader answer. */
async function startHeld({ result, remount = 'collecting', props = {}, wrapper = false }: Send = {}) {
  const { driver, rerender } = await startOn('sim-approve', props, wrapper, 3, blue, 912);
  let settle!: (result: CollectResult) => void;
  const collect = vi.spyOn(driver, 'collect').mockImplementation(() => new Promise<CollectResult>((resolve) => { settle = resolve; }));
  const show = (on: boolean) => { paneShown = on; rerender({}); expect(screen.queryByTestId('tender-pane') !== null).toBe(on); };
  // Not in act(): act renders the payment before the pane hears of it, where a browser draws both at once.
  const answer = async () => {
    settle(resultOf(collect.mock.calls.at(-1)![0], result));
    await waitFor(() => expect(sale.order.payments.at(-1)?.status).not.toBe('pending'));
    if (paneShown) await waitFor(() => expect(screen.queryByTestId('tender-take')?.getAttribute('aria-busy') ?? null).toBeNull());
    await act(async () => {});
  };
  const send = async () => {
    await act(async () => { press('tender-take'); });
    expect(sale.order.payments.at(-1)?.status).toBe('pending');
    if (remount !== 'none') show(false);
    if (remount === 'collecting') show(true);
    await answer();
    if (remount === 'after') show(true);
  };
  return { send, show, answer };
}
const entryShown = () => screen.getByTestId('tender-entry-amount').textContent;
const takeShown = () => screen.getByTestId('tender-take').textContent;
const entryNow = () => ({ minor: host.state.entryMinor, dirty: host.state.entryDirty, mode: host.state.entryMode, plan: host.state.plan, picked: host.state.pickedUnits,
  split: host.state.splitView, shown: entryShown(), take: takeShown() });
function halfOfTheRest() {
  press('tender-split-chip');
  press('tender-percent');
  press('tender-percent-50');
}

it.each([['T1', 'collecting'], ['T5', 'after']] as const)('remount %s: half of the rest leaves the next payment at the other half in money mode (%s)', { timeout: 20_000 }, async (_, remount) => {
  const { send } = await startHeld({ remount, props: { percentSplit: true } });
  halfOfTheRest();
  await send();
  expect(sale.order.payments).toMatchObject([{ status: 'captured', amountMinor: 1368 }]);
  expect(entryNow()).toMatchObject({ minor: 1368, dirty: false, mode: 'money', shown: '€13.68', take: 'Send €13.68 to Simulated card reader' });
});

it('remount T2: a typed 5.00 leaves the next payment at 22.36, and an amount typed after it outlives another remount', { timeout: 20_000 }, async () => {
  const onTaken = vi.fn();
  const { send, show } = await startHeld({ props: { onTaken } });
  enter(500);
  await send();
  expect(sale.order.payments).toMatchObject([{ status: 'captured', amountMinor: 500 }]);
  expect(entryNow()).toMatchObject({ minor: 2236, dirty: false, shown: '€22.36', take: 'Send €22.36 to Simulated card reader' });
  expect(onTaken).not.toHaveBeenCalled();
  enter(700);
  show(false);
  show(true);
  expect(entryNow()).toMatchObject({ minor: 700, dirty: true, shown: '€7.00', take: 'Send €7.00 to Simulated card reader' });
});

it('remount T3: a picked unit freezes to its payment and the next payment is the whole rest', { timeout: 20_000 }, async () => {
  const { send } = await startHeld();
  const id = sale.order.lineItems[0].id;
  act(() => host.dispatch({ type: 'set-split-units', lineId: id, units: 1, unpaidUnits: 3 }));
  await send();
  const [leg] = sale.order.payments;
  expect(leg).toMatchObject({ status: 'captured', amountMinor: 912, units: { [id]: 1 } });
  expect(entryNow()).toMatchObject({ minor: 1824, dirty: false, shown: '€18.24', take: 'Send €18.24 to Simulated card reader' });
  expect(host.state.pickedUnits).toEqual({});
  expect(host.state.unitAllocations[leg.id]).toEqual({ [id]: 1 });
});

it('remount T4: an untouched share of three leaves the next share, as without a remount', { timeout: 20_000 }, async () => {
  const run = async (remount: Send['remount']) => {
    const { send } = await startHeld({ remount });
    press('tender-split-chip');
    press('tender-split-even-3');
    await send();
    expect(sale.order.payments).toMatchObject([{ status: 'captured', amountMinor: 912 }]);
    const entry = entryNow();
    cleanup();
    return entry;
  };
  const still = await run('none');
  expect(still).toMatchObject({ minor: 912, dirty: false, plan: { kind: 'even', ways: 3 }, shown: '€9.12', take: 'Send €9.12 to Simulated card reader' });
  expect(await run('collecting')).toEqual(still);
  expect(await run('after')).toEqual(still);
  // A host's wrapped sale can answer after the payment is drawn.
  saleWith = { collectTerminalLeg: async (input) => {
    const answered = await sale.collectTerminalLeg(input);
    await new Promise((resolve) => { setTimeout(resolve, 20); });
    return answered;
  } };
  expect(await run('collecting')).toEqual(still);
});

it('remount T6: an authorized 5.00 leaves the entry as without a remount', { timeout: 20_000 }, async () => {
  const run = async (remount: Send['remount']) => {
    const { send } = await startHeld({ remount, result: { outcome: 'authorized' } });
    enter(500);
    await send();
    expect(sale.order.payments).toMatchObject([{ status: 'authorized', amountMinor: 500 }]);
    const entry = entryNow();
    cleanup();
    return entry;
  };
  const still = await run('none');
  expect(still).toMatchObject({ dirty: false, take: 'Send €22.36 to Simulated card reader' });
  expect(await run('collecting')).toEqual(still);
});

it('remount T7: a declined 5.00 stays typed', { timeout: 20_000 }, async () => {
  const { send } = await startHeld({ result: { outcome: 'declined' } });
  enter(500);
  await send();
  expect(sale.order.payments).toMatchObject([{ status: 'failed', amountMinor: 500 }]);
  expect(entryNow()).toMatchObject({ minor: 500, dirty: true, shown: '€5.00', take: 'Send €5.00 to Simulated card reader' });
});

it('remount T9: a payment recorded after its tender stage ended leaves the new stage its typed amount', { timeout: 20_000 }, async () => {
  const { show, answer } = await startHeld();
  enter(500);
  await act(async () => { press('tender-take'); });
  show(false);
  act(() => sale.cancelTender());
  act(() => sale.startTender('cash'));
  show(true);
  act(() => host.dispatch({ type: 'set-entry', minor: 700 }));
  await answer();
  expect(sale.order.payments).toMatchObject([{ status: 'captured', amountMinor: 500 }]);
  expect(entryNow()).toMatchObject({ minor: 700, dirty: true, shown: '€7.00', take: 'Take €7.00 in Cash' });
});

it.each(['collecting', 'after'] as const)('remount T10: Tender with its own reducer offers the rest after a remount (%s)', { timeout: 20_000 }, async (remount) => {
  const { send } = await startHeld({ remount, wrapper: true });
  enter(500);
  await send();
  expect(sale.order.payments).toMatchObject([{ status: 'captured', amountMinor: 500 }]);
  expect(entryShown()).toBe('€22.36');
  expect(takeShown()).toBe('Take €22.36 in Cash');
});

it('remount T11: the whole rest leaves nothing due, no entry and Complete sale enabled', { timeout: 20_000 }, async () => {
  const { send } = await startHeld();
  await send();
  expect(sale.order.payments).toMatchObject([{ status: 'captured', amountMinor: 2736 }]);
  expect(sale.order.balanceDueMinor).toBe(0);
  expect(host.state).toMatchObject({ entryMinor: 0, entryDirty: false, entryMode: 'money' });
  expect(screen.queryByTestId('tender-entry-amount')).toBeNull();
  expect(screen.queryByTestId('tender-take')).toBeNull();
  expect(disabled('tender-complete')).toBe(false);
});

// The pane stays mounted, and a host's wrapped sale answers 20 ms after the payment is drawn (#3169).
/** As startHeld without a remount; `send` ends once the reader's view has closed or shows its failure. */
async function startAnswered(late: boolean, options: Omit<Send, 'remount'> = {}) {
  const drawn: boolean[] = [];
  saleWith = late ? { collectTerminalLeg: async (input) => {
    const answered = await sale.collectTerminalLeg(input);
    await new Promise((resolve) => { setTimeout(resolve, 20); });
    drawn.push(sale.order.payments.at(-1)?.status !== 'pending' && screen.queryByTestId('terminal-leg') !== null);
    return answered;
  } } : {};
  const held = await startHeld({ remount: 'none', ...options });
  const send = async () => {
    await held.send();
    await waitFor(() => expect(screen.queryByTestId('terminal-leg') === null || screen.queryByTestId('terminal-leg-retry') !== null).toBe(true));
    await act(async () => {});
    if (late) expect(drawn.at(-1)).toBe(true);
  };
  return { send };
}
function splitInThree() {
  press('tender-split-chip');
  press('tender-split-even-3');
}
/** Runs the same steps with an answer at once and with a late one, and returns what each run read. */
async function atOnceAndLate<T>(steps: (late: boolean) => Promise<T>): Promise<[T, T]> {
  const atOnce = await steps(false);
  cleanup();
  return [atOnce, await steps(true)];
}

it('late answer L1: an untouched share of three leaves the next share, and onTaken hears of the payment once', { timeout: 20_000 }, async () => {
  const [atOnce, late] = await atOnceAndLate(async (isLate) => {
    const onTaken = vi.fn();
    const { send } = await startAnswered(isLate, { props: { onTaken } });
    splitInThree();
    await send();
    expect(sale.order.payments).toMatchObject([{ status: 'captured', amountMinor: 912 }]);
    expect(onTaken.mock.calls).toEqual([[sale.order.payments[0].id]]);
    return entryNow();
  });
  expect(late).toEqual(atOnce);
  expect(late).toMatchObject({ minor: 912, dirty: false, mode: 'money', plan: { kind: 'even', ways: 3 }, shown: '€9.12', take: 'Send €9.12 to Simulated card reader' });
  expect(disabled('tender-take')).toBe(false);
});

it('late answer L2: a picked unit freezes to its payment and the next payment is the whole rest', { timeout: 20_000 }, async () => {
  const [atOnce, late] = await atOnceAndLate(async (isLate) => {
    const { send } = await startAnswered(isLate);
    const id = sale.order.lineItems[0].id;
    act(() => host.dispatch({ type: 'set-split-units', lineId: id, units: 1, unpaidUnits: 3 }));
    await send();
    const [leg] = sale.order.payments;
    expect(leg).toMatchObject({ status: 'captured', amountMinor: 912, units: { [id]: 1 } });
    expect(host.state.unitAllocations).toEqual({ [leg.id]: { [id]: 1 } });
    return entryNow();
  });
  expect(late).toEqual(atOnce);
  expect(late).toMatchObject({ minor: 1824, dirty: false, picked: {}, shown: '€18.24', take: 'Send €18.24 to Simulated card reader' });
  expect(disabled('tender-take')).toBe(false);
});

it('late answer L3: a typed 5.00 leaves the next payment at 22.36', { timeout: 20_000 }, async () => {
  const { send } = await startAnswered(true);
  enter(500);
  await send();
  expect(sale.order.payments).toMatchObject([{ status: 'captured', amountMinor: 500 }]);
  expect(entryNow()).toMatchObject({ minor: 2236, dirty: false, shown: '€22.36', take: 'Send €22.36 to Simulated card reader' });
  expect(disabled('tender-take')).toBe(false);
});

it('late answer L4: half of the rest leaves the next payment at the other half in money mode', { timeout: 20_000 }, async () => {
  const { send } = await startAnswered(true, { props: { percentSplit: true } });
  halfOfTheRest();
  await send();
  expect(sale.order.payments).toMatchObject([{ status: 'captured', amountMinor: 1368 }]);
  expect(entryNow()).toMatchObject({ minor: 1368, dirty: false, mode: 'money', shown: '€13.68', take: 'Send €13.68 to Simulated card reader' });
  expect(disabled('tender-take')).toBe(false);
});

it('late answer L5: an authorized share of three leaves the entry as with an answer at once', { timeout: 20_000 }, async () => {
  const [atOnce, late] = await atOnceAndLate(async (isLate) => {
    const { send } = await startAnswered(isLate, { result: { outcome: 'authorized' } });
    splitInThree();
    await send();
    expect(sale.order.payments).toMatchObject([{ status: 'authorized', amountMinor: 912 }]);
    return entryNow();
  });
  expect(late).toEqual(atOnce);
  expect(late).toMatchObject({ minor: 912, dirty: false, plan: { kind: 'even', ways: 3 }, shown: '€9.12', take: 'Send €9.12 to Simulated card reader' });
  expect(disabled('tender-take')).toBe(false);
});

it('late answer L6: a declined 5.00 stays typed', { timeout: 20_000 }, async () => {
  const { send } = await startAnswered(true, { result: { outcome: 'declined' } });
  enter(500);
  await send();
  expect(sale.order.payments).toMatchObject([{ status: 'failed', amountMinor: 500 }]);
  press('terminal-leg-another');
  expect(entryNow()).toMatchObject({ minor: 500, dirty: true, shown: '€5.00', take: 'Send €5.00 to Simulated card reader' });
  expect(disabled('tender-take')).toBe(false);
});

it('late answer L7: the whole rest leaves nothing due, no entry and Complete sale enabled', { timeout: 20_000 }, async () => {
  const { send } = await startAnswered(true);
  await send();
  expect(sale.order.payments).toMatchObject([{ status: 'captured', amountMinor: 2736 }]);
  expect(sale.order.balanceDueMinor).toBe(0);
  expect(host.state).toMatchObject({ entryMinor: 0, entryDirty: false, entryMode: 'money' });
  expect(screen.queryByTestId('tender-entry-amount')).toBeNull();
  expect(screen.queryByTestId('tender-take')).toBeNull();
  expect(disabled('tender-complete')).toBe(false);
});

it('late answer L8: Tender with its own reducer opens on the next share of three', { timeout: 20_000 }, async () => {
  const [atOnce, late] = await atOnceAndLate(async (isLate) => {
    const { send } = await startAnswered(isLate, { wrapper: true });
    splitInThree();
    await send();
    expect(sale.order.payments).toMatchObject([{ status: 'captured', amountMinor: 912 }]);
    // Tender keeps its state to itself, so the screen is compared: a plan still set keeps Split pressed.
    return { shown: entryShown(), take: takeShown(), caption: screen.getByTestId('tender-caption').textContent, quick: screen.getByTestId('tender-quick').textContent,
      split: screen.getByTestId('tender-split-chip').getAttribute('aria-pressed') };
  });
  expect(late).toEqual(atOnce);
  expect(late).toMatchObject({ shown: '€9.12', take: 'Send €9.12 to Simulated card reader', split: 'true' });
  expect(disabled('tender-take')).toBe(false);
});

it('late answer L9: two late shares of three leave the third', { timeout: 20_000 }, async () => {
  const { send } = await startAnswered(true);
  splitInThree();
  for (const paid of [1, 2]) {
    await send();
    expect(sale.order.payments.map((leg) => [leg.status, leg.amountMinor])).toEqual(Array.from({ length: paid }, () => ['captured', 912]));
    expect(sale.order.balanceDueMinor).toBe(2736 - paid * 912);
    expect(entryNow()).toMatchObject({ minor: 912, dirty: false, shown: '€9.12', take: 'Send €9.12 to Simulated card reader' });
    expect(disabled('tender-take')).toBe(false);
  }
});

/** Send on an ordinary sale whose write-ahead is held until `letIn`; a later Send is not held. */
async function startDraftHeld(id: string, quantity = 1) {
  let letIn!: () => void, holds: Promise<void> | undefined = new Promise<void>((resolve) => { letIn = resolve; });
  saleWith = { collectTerminalLeg: (input) => collectTerminalLeg({ ...input, currency: sale.order.currency, sale: { ...sale, beforeCollect: () => { const held = holds; holds = undefined; return held; } } }) };
  const { driver } = await startOn(id, {}, false, quantity);
  return { collect: vi.spyOn(driver, 'collect'), cancel: vi.spyOn(driver, 'cancel'), letIn: () => act(async () => { letIn(); }) };
}
const legText = () => screen.getByTestId('terminal-leg-status').textContent;

it('CCL row 1: Cancel before the reader is asked voids the payment, and the reader is never asked', { timeout: 20_000 }, async () => {
  const { collect, cancel, letIn } = await startDraftHeld('sim-approve');
  await act(async () => { press('tender-take'); });
  await act(async () => { press('terminal-leg-cancel'); });
  expect(cancel).toHaveBeenCalledTimes(1);
  expect(legText()).toBe('Cancelling…');
  await letIn();
  await waitFor(() => expect(legText()).toBe('Payment cancelled'));
  expect(sale.order.payments).toMatchObject([{ status: 'voided' }]);
  expect(screen.getByTestId('terminal-leg-retry')).not.toBeNull();
  expect(screen.getByTestId('terminal-leg-another')).not.toBeNull();
  expect(collect).not.toHaveBeenCalled();
});

it('CCL row 8: Cancel once the reader has been asked goes through the driver', { timeout: 20_000 }, async () => {
  const { collect, cancel, letIn } = await startDraftHeld('sim-cancel');
  await act(async () => { press('tender-take'); });
  await letIn();
  expect(collect).toHaveBeenCalledTimes(1);
  expect(sale.order.payments).toMatchObject([{ status: 'pending' }]);
  await cancelCollect();
  expect(cancel).toHaveBeenCalledTimes(1);
  expect(sale.order.payments).toMatchObject([{ status: 'voided' }]);
});

it('CCL row 9: Try again after such a Cancel is a new payment, and the reader is asked', { timeout: 20_000 }, async () => {
  const { collect, letIn } = await startDraftHeld('sim-approve');
  await act(async () => { press('tender-take'); });
  await act(async () => { press('terminal-leg-cancel'); });
  await letIn();
  await waitFor(() => expect(legText()).toBe('Payment cancelled'));
  expect(collect).not.toHaveBeenCalled();
  await act(async () => { press('terminal-leg-retry'); });
  await waitFor(() => expect(sale.order.payments.map((leg) => leg.status)).toEqual(['voided', 'captured']));
  expect(collect.mock.calls.map(([asked]) => asked.legId)).toEqual([sale.order.payments[1].id]);
});

it('CCL row 10: such a Cancel puts the per-item pick back', { timeout: 20_000 }, async () => {
  const { collect, letIn } = await startDraftHeld('sim-approve', 3), id = sale.order.lineItems[0].id;
  pickUnits(2);
  await act(async () => { press('tender-take'); });
  expect(host.state.pickedUnits).toEqual({ [id]: 1 }); // the leg holds the other two
  await act(async () => { press('terminal-leg-cancel'); });
  await letIn();
  await waitFor(() => expect(legText()).toBe('Payment cancelled'));
  expect(sale.order.payments).toMatchObject([{ status: 'voided', units: { [id]: 2 } }]);
  expect(host.state.pickedUnits).toEqual({ [id]: 2 });
  expect(collect).not.toHaveBeenCalled();
});
