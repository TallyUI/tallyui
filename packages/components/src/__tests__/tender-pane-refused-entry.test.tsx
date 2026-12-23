import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { formatMoney, paymentMethodOf, type PaymentMethodDescriptor } from '@tallyui/core';
import { createPaymentDriverRegistry, createSimulatedDriver, SIMULATED_PROVIDER } from '@tallyui/pos';
import { Tender } from '../sale/tender';
import { useTender } from '../sale/use-tender';
import { blue, pricing, SaleHarness, sale, traits } from './sale-harness';

// A barcode scanner in keyboard mode types its digits and then Enter into the tender pad. Its number is over the cap, so
// the whole entry is refused: nothing can be taken until it is cleared.
afterEach(cleanup);

const SCAN = '9780201379624';
const MESSAGE = 'That number is too large. Clear it to type an amount.';
const cash = paymentMethodOf('cash');
const rounded: PaymentMethodDescriptor = { ...cash, defaults: { ...cash.defaults, rounding: { incrementMinor: 5, mode: 'nearest' } } };
const reader: PaymentMethodDescriptor = {
  ...paymentMethodOf('external'), id: 'reader', title: 'Card reader',
  capture: { mode: 'device', provider: SIMULATED_PROVIDER, hardware: { discovery: 'sdk', transports: [{ transport: 'bluetooth', offline: 'none', tips: 'none' }] } },
};
const methods = [rounded, paymentMethodOf('external'), reader];

let tender: ReturnType<typeof useTender>;
const beforeTake = vi.fn(() => true);
function Pane({ drivers }: { drivers: ReturnType<typeof createPaymentDriverRegistry> }) {
  tender = useTender(sale, methods);
  return <Tender sale={sale} methods={methods} tender={tender} drivers={drivers} percentSplit beforeTake={beforeTake} />;
}

type Method = 'cash' | 'external' | 'reader';
/** A sale of `total` opened on `method`, with a card reader connected. */
async function start(total: number, method: Method = 'cash', units = 1) {
  beforeTake.mockClear();
  const driver = createSimulatedDriver({ timing: { connectMs: 0, decisionMs: 0, readWindowMs: 0 } });
  const drivers = createPaymentDriverRegistry();
  drivers.register(driver);
  render(<SaleHarness settings={{ ...pricing, taxRatesPpm: { default: 0 } }} capabilities={{ orderCreate: 12, cashRounding: true }}>
    {() => <Pane drivers={drivers} />}
  </SaleHarness>);
  act(() => sale.add(blue, traits));
  act(() => sale.setUnitPrice(sale.order.lineItems[0].id, total / units));
  if (units > 1) act(() => sale.setQuantity(sale.order.lineItems[0].id, units));
  act(() => sale.startTender('cash'));
  await act(async () => {
    const [found] = (await driver.discoverReaders!('bluetooth')).filter(({ id }) => id === 'sim-approve');
    await driver.connect!(found, null);
  });
  if (method !== 'cash') press(`tender-method-${method}`);
}

const money = (amount: number) => formatMoney({ amount, currency: 'EUR' }) ?? '';
const text = (id: string) => screen.getByTestId(id).textContent;
const press = (id: string) => fireEvent.click(screen.getByTestId(id));
/** The keypad's own keys. */
const tap = (keys: string) => [...keys].forEach((key) => press(`tender-keypad-key-${key}`));
/** The same digits from a physical keyboard or a scanner. */
const scan = (keys: string) => [...keys].forEach((key) => fireEvent.keyDown(screen.getByTestId('tender-pane'), { key }));
const takeDisabled = () => screen.getByTestId('tender-take').getAttribute('aria-disabled') === 'true';
const message = () => screen.queryByTestId('tender-entry-refused')?.textContent ?? null;
const openPercent = () => { press('tender-split-chip'); press('tender-percent'); };

/** Refused: the message once, 0 on the line and on the button, nothing derived from the balance, and no press or Enter on Take records a payment. */
async function expectRefused() {
  expect(message()).toBe(MESSAGE);
  expect(screen.getAllByRole('alert').map((alert) => alert.textContent)).toEqual([MESSAGE]);
  expect(text('tender-entry-amount')).toBe(money(0));
  expect(text('tender-take')).toContain(money(0));
  expect(screen.queryByTestId('tender-entry-hint')?.textContent ?? '').toBe('');
  expect(screen.queryByText(/^Rounded from/)).toBeNull();
  expect(takeDisabled()).toBe(true);
  await act(async () => {
    press('tender-take');
    fireEvent.keyDown(screen.getByTestId('tender-take'), { key: 'Enter' });
    fireEvent.keyUp(screen.getByTestId('tender-take'), { key: 'Enter' });
  });
  expect(beforeTake).not.toHaveBeenCalled();
  expect(sale.order.payments).toEqual([]);
}
function expectEntry(minor: number) {
  expect(message()).toBeNull();
  expect(text('tender-entry-amount')).toBe(money(minor));
}

describe.each([['the keypad', tap], ['a scanner', scan]] as const)('digits from %s', (_how, enter) => {
  it.each<[string, Method]>([
    ['T1', 'cash'],
    ['T15: a method without change', 'external'],
    ['T15: a device method', 'reader'],
  ])('%s: a barcode over the untouched amount on %s is refused', async (_row, method) => {
    await start(4295, method);
    expect(text('tender-entry-amount')).toBe(money(4295));
    enter(SCAN);
    await expectRefused();
  });

  it.each<Method>(['cash', 'external', 'reader'])('T2: a barcode after a typed 10.00 on %s is refused', async (method) => {
    await start(4295, method);
    enter('1000');
    expectEntry(1000);
    enter(SCAN);
    await expectRefused();
  });
});

it('T3: every digit after the refusal is refused too', async () => {
  await start(4295);
  tap(SCAN);
  tap('624');
  await expectRefused();
});

it.each(['backspace', 'clear'])('T4: %s takes the message away and digits work again', async (key) => {
  await start(4295);
  tap(SCAN);
  await expectRefused();
  press(`tender-keypad-key-${key}`);
  expectEntry(0);
  expect(takeDisabled()).toBe(true);
  tap('4295');
  expectEntry(4295);
  expect(takeDisabled()).toBe(false);
});

it('T4: Escape on a physical keyboard clears it', async () => {
  await start(4295);
  scan(SCAN);
  await expectRefused();
  fireEvent.keyDown(screen.getByTestId('tender-pane'), { key: 'Escape' });
  expectEntry(0);
});

it('T5: a cash chip sets its amount', async () => {
  await start(4295);
  tap(SCAN);
  await expectRefused();
  press('tender-quick-5000');
  expectEntry(5000);
  expect(text('tender-entry-hint')).toBe(`Change ${money(705)}`);
  await act(async () => press('tender-take'));
  expect(sale.order.payments).toMatchObject([{ method: 'cash', amountMinor: 4295, tenderedMinor: 5000, changeMinor: 705 }]);
});

it('T5: the full balance chip sets the balance', async () => {
  await start(4295, 'external');
  tap(SCAN);
  await expectRefused();
  press('tender-quick-balance');
  expectEntry(4295);
  expect(takeDisabled()).toBe(false);
});

it.each<[Method, Method]>([['cash', 'external'], ['external', 'cash'], ['cash', 'reader']])('T6: from %s, picking %s starts from the balance again', async (from, to) => {
  await start(4295, from);
  tap(SCAN);
  await expectRefused();
  press(`tender-method-${to}`);
  expectEntry(4295);
  expect(tender.state.entryDirty).toBe(false);
  expect(takeDisabled()).toBe(false);
});

it('T6: in percent entry, picking another method starts from no percent', async () => {
  await start(4295);
  openPercent();
  tap(SCAN);
  await expectRefused();
  press('tender-method-external');
  expectEntry(0);
  expect(tender.state).toMatchObject({ entryMode: 'percent', entryMinor: 0 });
  expect(takeDisabled()).toBe(true);
});

it.each([['T9', '1000'], ['T10', SCAN]])('%s: in percent entry %s is refused', async (_row, keys) => {
  await start(4295);
  openPercent();
  tap(keys);
  await expectRefused();
});

it('T13: a rest that rounds to nothing cannot be taken while refused', async () => {
  await start(2);
  expect(text('tender-entry-amount')).toBe(money(0));
  expect(takeDisabled()).toBe(false);
  tap(SCAN);
  await expectRefused();
  press('tender-keypad-key-clear');
  expect(message()).toBeNull();
  expect(takeDisabled()).toBe(false);
});

it('T14: a balance that changes while refused is not taken', async () => {
  await start(4295);
  tap(SCAN);
  await expectRefused();
  act(() => sale.setUnitPrice(sale.order.lineItems[0].id, 5000));
  expect(sale.order.balanceDueMinor).toBe(5000);
  await expectRefused();
});

it('a barcode in cash after the card method\'s full balance chip is refused', async () => {
  await start(4297, 'external');
  press('tender-quick-balance');
  press('tender-method-cash');
  expect(text('tender-entry-amount')).toBe(money(4295));
  tap(SCAN);
  await expectRefused();
});

it.each<Method>(['cash', 'external'])('a picked item on %s is not taken while refused', async (method) => {
  await start(4000, method, 2);
  press('tender-split-chip');
  act(() => tender.picker!.onPick(sale.order.lineItems[0].id, 1));
  tap(SCAN);
  await expectRefused();
});
