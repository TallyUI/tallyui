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
function Pane({ drivers, physicalKeys }: { drivers: ReturnType<typeof createPaymentDriverRegistry>; physicalKeys?: boolean }) {
  tender = useTender(sale, methods);
  return <Tender sale={sale} methods={methods} tender={tender} drivers={drivers} percentSplit beforeTake={beforeTake} physicalKeys={physicalKeys} />;
}

type Method = 'cash' | 'external' | 'reader';
/** A sale of `total` opened on `method`, with a card reader connected. */
async function start(total: number, method: Method = 'cash', units = 1, physicalKeys?: boolean) {
  beforeTake.mockClear();
  const driver = createSimulatedDriver({ timing: { connectMs: 0, decisionMs: 0, readWindowMs: 0 } });
  const drivers = createPaymentDriverRegistry();
  drivers.register(driver);
  render(<SaleHarness settings={{ ...pricing, taxRatesPpm: { default: 0 } }} capabilities={{ orderCreate: 12, cashRounding: true }}>
    {() => <Pane drivers={drivers} physicalKeys={physicalKeys} />}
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

describe("the Enter that ends a scan, on the control that has the focus", () => {
  const focus = (id: string) => act(() => screen.getByTestId(id).focus());
  /** A pointer press focuses the button first. */
  const point = (id: string) => { focus(id); press(id); };
  /** A key goes to what has the focus. The browser turns an Enter nothing prevented into a press of a button; jsdom does not. */
  const key = (name: string) => {
    const target = document.activeElement!;
    const allowed = fireEvent.keyDown(target, { key: name });
    if (allowed && name === 'Enter') fireEvent.click(target);
    return allowed;
  };
  const type = (keys: string) => [...keys].forEach(key);
  /** Digits that are refused, then Enter: the refusal stands, and so do the method, the split and the plan. */
  async function expectEnterDoesNothing(digits = SCAN, enters = 1) {
    type(digits);
    expect(message()).toBe(MESSAGE);
    const before = tender.state;
    for (let i = 0; i < enters; i++) expect(key('Enter')).toBe(false);
    expect(tender.state).toEqual(before);
    await expectRefused();
  }

  it('the helper presses: without refused digits, Enter on a tile picks it', async () => {
    await start(4295);
    focus('tender-method-external');
    key('Enter');
    expect(tender.state.methodId).toBe('external');
  });

  it.each<[string, Method, string]>([
    ['E1', 'cash', 'tender-method-cash'],
    ['E1', 'external', 'tender-method-external'],
    ['E1', 'reader', 'tender-method-reader'],
    ['E1: another tile', 'cash', 'tender-method-external'],
    ['E3', 'cash', 'tender-quick-5000'],
    ['E3', 'external', 'tender-quick-balance'],
    ['E5', 'cash', 'tender-split-chip'],
    ['E5', 'external', 'tender-split-chip'],
    ['E6', 'cash', 'tender-keypad-key-clear'],
    ['E6', 'external', 'tender-keypad-key-clear'],
    ['E6', 'cash', 'tender-keypad-key-backspace'],
    ['E6', 'external', 'tender-keypad-key-backspace'],
    ['E7', 'cash', 'tender-take'],
    ['E7', 'external', 'tender-take'],
    ['E7', 'cash', 'tender-keypad-key-5'],
    ['E7', 'external', 'tender-keypad-key-5'],
  ])('%s: on %s, focus on %s', async (_row, method, id) => {
    await start(4295, method);
    // Take would record the payment, and another tile would change the method.
    if (id === 'tender-take' || !id.endsWith(method) && id.startsWith('tender-method-')) focus(id); else point(id);
    await expectEnterDoesNothing();
    expect(tender.state.methodId).toBe(method);
  });

  it.each<Method>(['cash', 'external'])('E2: 10.00 typed, then the %s tile pressed', async (method) => {
    await start(4295, method);
    focus(`tender-method-${method}`);
    type('1000');
    point(`tender-method-${method}`);
    expectEntry(1000);
    await expectEnterDoesNothing();
  });

  it.each([['E4', SCAN], ['E14', '999']])('%s: the 50 percent chip, then %s', async (_row, digits) => {
    await start(4295);
    openPercent();
    point('tender-percent-50');
    await expectEnterDoesNothing(digits);
    expect(tender.state.entryMode).toBe('percent');
  });

  it('E8: a second Enter (CR and LF) does nothing either, and neither reaches the tile', async () => {
    await start(4295);
    point('tender-method-cash');
    const seen = vi.fn();
    screen.getByTestId('tender-method-cash').addEventListener('keydown', ({ key: name }) => { if (name === 'Enter') seen(); });
    await expectEnterDoesNothing(SCAN, 2);
    expect(seen).not.toHaveBeenCalled();
  });

  it('E9: Tab to a tile, then Enter picks it', async () => {
    await start(4295);
    point('tender-method-external');
    type(SCAN);
    key('Tab');
    focus('tender-method-cash');
    key('Enter');
    expect(tender.state.methodId).toBe('cash');
    expectEntry(4295);
  });

  it.each([' ', 'ArrowRight'])('E10: after the key "%s", Enter on a chip sets its amount', async (other) => {
    await start(4295);
    focus('tender-quick-5000');
    type(SCAN);
    expect(message()).toBe(MESSAGE);
    key(other);
    key('Enter');
    expectEntry(5000);
  });

  it('E11: refused on the on-screen keypad, Enter on a tile picks it', async () => {
    await start(4295);
    tap(SCAN);
    await expectRefused();
    focus('tender-method-cash');
    key('Enter');
    expectEntry(4295);
  });

  it('E12: with physicalKeys={false}, Enter on a tile picks it', async () => {
    await start(4295, 'cash', 1, false);
    tap(SCAN);
    focus('tender-method-cash');
    type(SCAN);
    expect(message()).toBe(MESSAGE);
    key('Enter');
    expectEntry(4295);
  });

  it('E13: after a number that fits, Enter on the tile keeps the typed amount', async () => {
    await start(4295);
    focus('tender-method-cash');
    type('1000');
    expect(key('Enter')).toBe(true);
    expectEntry(1000);
    expect(takeDisabled()).toBe(false);
  });

  it.each(['Shift', 'Control', 'CapsLock'])('E15: %s alone does not end it', async (modifier) => {
    await start(4295);
    point('tender-method-cash');
    type(SCAN);
    key(modifier);
    await expectEnterDoesNothing('');
  });

  it('Enter in the reference field and outside the pane is left alone', async () => {
    await start(4295, 'external');
    render(<button data-testid="outside" />);
    point('tender-method-external');
    type(SCAN);
    expect(fireEvent.keyDown(screen.getByLabelText('Terminal reference'), { key: 'Enter' })).toBe(true);
    expect(fireEvent.keyDown(screen.getByTestId('outside'), { key: 'Enter' })).toBe(true);
    await expectEnterDoesNothing('');
  });

  it.each([
    ['X1', `${SCAN}X`],
    ['X2', '020137962X'],
    ['X3', `${SCAN}-`],
    ['X4', `https://x.io/${SCAN}/ab`],
  ])('%s: %s after a typed 10.00, focus on the Cash tile', async (_row, code) => {
    await start(4295);
    point('tender-method-cash');
    type('1000');
    expectEntry(1000);
    await expectEnterDoesNothing(code);
  });

  it.each(['tender-quick-5000', 'tender-quick-exact'])('X5: a code that ends in a letter, focus on %s', async (id) => {
    await start(4295);
    focus(id);
    await expectEnterDoesNothing(`${SCAN}X`);
  });

  it('X6: after a code that ends in a letter, Tab to a tile, then Enter picks it', async () => {
    await start(4295);
    point('tender-method-external');
    type(`${SCAN}X`);
    expect(message()).toBe(MESSAGE);
    key('Tab');
    focus('tender-method-cash');
    key('Enter');
    expect(tender.state.methodId).toBe('cash');
    expectEntry(4295);
  });

  it.each([' ', 'ArrowRight'])('X7: after a code that ends in a letter and the key "%s", Enter on a chip sets its amount', async (other) => {
    await start(4295);
    focus('tender-quick-5000');
    type(`${SCAN}X`);
    expect(message()).toBe(MESSAGE);
    key(other);
    key('Enter');
    expectEntry(5000);
  });

  it('X8: refused on the on-screen keypad, letters alone do not stop Enter on a tile', async () => {
    await start(4295);
    tap(SCAN);
    await expectRefused();
    focus('tender-method-cash');
    type('abc');
    expect(message()).toBe(MESSAGE);
    expect(key('Enter')).toBe(true);
    expectEntry(4295);
  });

  it('X9: a letter after a typed 50.00 that fits, then Enter on Take records it', async () => {
    await start(4295);
    focus('tender-method-cash');
    type('5000x');
    expectEntry(5000);
    focus('tender-take');
    await act(async () => { key('Enter'); });
    expect(sale.order.payments).toMatchObject([{ method: 'cash', amountMinor: 4295, tenderedMinor: 5000, changeMinor: 705 }]);
  });

  it('X10: a code that ends in a letter in the reference field keeps its Enter, also while the entry is refused', async () => {
    await start(4295, 'external');
    act(() => screen.getByLabelText('Terminal reference').focus());
    type(`${SCAN}X`);
    expectEntry(4295);
    expect(key('Enter')).toBe(true);
    point('tender-method-external');
    type(`${SCAN}X`);
    expect(message()).toBe(MESSAGE);
    act(() => screen.getByLabelText('Terminal reference').focus());
    type(`${SCAN}X`);
    expect(key('Enter')).toBe(true);
  });

  /** Browser autofill sends a keydown without a `key`. Returns the errors its listeners reported. */
  const keyless = (target: Element) => {
    const errors: string[] = [];
    const record = (event: ErrorEvent) => { errors.push(event.message); event.preventDefault(); };
    window.addEventListener('error', record);
    try { fireEvent(target, new Event('keydown', { bubbles: true, cancelable: true })); } finally { window.removeEventListener('error', record); }
    return errors;
  };

  it.each<[string, string[], string]>([
    ['D1', ['Dead'], 'tender-method-cash'],
    ['D2', ['Dead', 'é'], 'tender-method-cash'],
    ['D3', ['Process'], 'tender-method-cash'],
    ['D4', ['Unidentified'], 'tender-method-cash'],
    ['D5', ['Dead'], 'tender-quick-5000'],
  ])('%s: a refused scan after a typed 10.00, then %j, focus on %s', async (_row, keys, id) => {
    await start(4295);
    focus(id);
    type('1000');
    expectEntry(1000);
    type(SCAN);
    keys.forEach(key);
    await expectEnterDoesNothing('');
  });

  it('D6: a keydown without a key after a refused scan reports no error and does not end it', async () => {
    await start(4295);
    focus('tender-method-cash');
    type('1000');
    type(SCAN);
    expect(keyless(document.activeElement!)).toEqual([]);
    await expectEnterDoesNothing('');
  });

  it('D7: a keydown without a key on a field outside the pane reports no error and leaves the entry', async () => {
    await start(4295);
    render(<input data-testid="outside" />);
    focus('tender-method-cash');
    type('1000');
    focus('outside');
    expect(keyless(document.activeElement!)).toEqual([]);
    expectEntry(1000);
  });

  it('D8: after a refused scan and a dead key, Tab to a tile, then Enter picks it', async () => {
    await start(4295);
    focus('tender-method-cash');
    type('1000');
    type(SCAN);
    key('Dead');
    expect(message()).toBe(MESSAGE);
    key('Tab');
    focus('tender-method-external');
    key('Enter');
    expect(tender.state.methodId).toBe('external');
    expectEntry(4295);
  });

  it('both listeners are removed on unmount', async () => {
    const live = new Set<unknown>();
    const added = vi.spyOn(document, 'addEventListener');
    const removed = vi.spyOn(document, 'removeEventListener');
    await start(4295);
    cleanup();
    const keydowns = (calls: unknown[][]) => calls.filter(([name]) => name === 'keydown');
    for (const [, listener] of keydowns(added.mock.calls)) live.add(listener);
    expect(live.size).toBeGreaterThanOrEqual(2);
    expect(keydowns(removed.mock.calls)).toEqual(expect.arrayContaining(keydowns(added.mock.calls)));
    added.mockRestore();
    removed.mockRestore();
  });
});
