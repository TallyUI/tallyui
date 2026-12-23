import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { formatMoney, paymentMethodOf, type PaymentMethodDescriptor } from '@tallyui/core';
import type { TenderState } from '@tallyui/pos';
import { Tender } from '../sale/tender';
import { useTender } from '../sale/use-tender';
import { blue, pricing, SaleHarness, sale, traits } from './sale-harness';

afterEach(cleanup);

const cash = paymentMethodOf('cash');
const methods: PaymentMethodDescriptor[] = [{ ...cash, defaults: { ...cash.defaults, rounding: { incrementMinor: 5, mode: 'nearest' } } }, paymentMethodOf('external')];
let tender: ReturnType<typeof useTender>;
/** `held` is a state the host wrote itself, laid over the reducer's. */
function Pane({ held }: { held?: Partial<TenderState> }) {
  const own = useTender(sale, methods);
  tender = held ? { ...own, state: { ...own.state, ...held } } : own;
  return <Tender sale={sale} methods={methods} tender={tender} percentSplit />;
}
/** A sale of `rest` opened on `method`, with a pending card payment of `waiting`. */
function start(rest: number, { method = 'external', waiting, held }: { method?: 'cash' | 'external'; waiting?: number; held?: Partial<TenderState> } = {}) {
  render(<SaleHarness settings={{ ...pricing, taxRatesPpm: { default: 0 } }} capabilities={{ orderCreate: 12, cashRounding: true }}>
    {() => <Pane held={held} />}
  </SaleHarness>);
  act(() => sale.add(blue, traits));
  act(() => sale.setUnitPrice(sale.order.lineItems[0].id, rest));
  act(() => sale.startTender('cash'));
  if (waiting !== undefined) act(() => { sale.addTender({ method: 'external', amountMinor: waiting, status: 'pending' }); });
  press(`tender-method-${method}`);
}

const money = (amount: number) => formatMoney({ amount, currency: 'EUR' });
const text = (id: string) => screen.getByTestId(id).textContent;
const press = (id: string) => fireEvent.click(screen.getByTestId(id));
/** A digit, `backspace` or `clear` on the keypad. */
const key = (name: string) => press(`tender-keypad-key-${name}`);
const openPercent = () => { press('tender-split-chip'); press('tender-percent'); };
const takeDisabled = () => screen.getByTestId('tender-take').getAttribute('aria-disabled') === 'true';
const part = (percent: number, rest: number) => `${percent} % of ${money(rest)} · type another share`;
const whole = (rest: number) => `100 % of ${money(rest)}`;
const cardLeg = (amountMinor: number) => ({ method: 'external', amountMinor, tenderedMinor: undefined, changeMinor: undefined });
/** The amount line and the button before Take, and the one payment Take stores. */
function expectTake(amount: number, leg: { method: string; amountMinor: number; tenderedMinor?: number; changeMinor?: number }) {
  expect(text('tender-entry-amount')).toBe(money(amount));
  expect(text('tender-take')).toBe(`Take ${money(amount)} in ${leg.method === 'cash' ? 'Cash' : 'Card terminal'}`);
  expect(takeDisabled()).toBe(false);
  press('tender-take');
  expect(sale.order.payments.filter((payment) => payment.status !== 'pending')
    .map(({ method, amountMinor, tenderedMinor, changeMinor }) => ({ method, amountMinor, tenderedMinor, changeMinor }))).toEqual([leg]);
}

/** The digits went past 100: the entry is 0 and nothing can be taken. */
function expectRefused() {
  expect(tender.state).toMatchObject({ entryMinor: 0, entryRefused: true });
  expect(text('tender-entry-refused')).toBe('That number is too large. Clear it to type an amount.');
  expect(text('tender-entry-hint')).toBe('');
  expect(text('tender-entry-amount')).toBe(money(0));
  expect(takeDisabled()).toBe(true);
  press('tender-take');
  expect(sale.order.payments.filter((payment) => payment.status !== 'pending')).toEqual([]);
}

it.each<[string, string[]]>([
  ['L1', ['1', '2', '5']],
  ['L3', ['1', '0', '0', '0']],
  ['L4', ['1', '0', '1']],
  ['L5', ['9', '9', '9']],
])('%s: %j refuses the percent', (_row, keys) => {
  start(952);
  openPercent();
  keys.forEach(key);
  expectRefused();
});

it.each<[string, string[], number, number, string]>([
  ['L2', ['1', '0', '0'], 100, 952, whole(952)],
  ['L8', ['1', '2', '5', 'backspace', '5'], 5, 48, part(5, 952)],
  ['L9', ['1', '2', '5', 'clear', '5'], 5, 48, part(5, 952)],
])('%s: %j holds %i %% of 9.52', (_row, keys, percent, amount, hint) => {
  start(952);
  openPercent();
  keys.forEach(key);
  expect(tender.state.entryMinor).toBe(percent);
  expect(text('tender-entry-hint')).toBe(hint);
  expectTake(amount, cardLeg(amount));
});

const pressed = () => ['10', '20', '25', '50', 'type'].filter((name) => screen.getByTestId(`tender-percent-${name}`).getAttribute('aria-pressed') === 'true');

// The first digit after a chip starts a new number (#3189). A step is a percent chip (`chip-25`, `chip-type`), a method or a key.
it.each<[string, string[], number, string, number]>([
  ['N1', ['chip-25', '1', '5'], 15, 'type', 143],
  ['N2', ['chip-25', '5'], 5, 'type', 48],
  ['N3', ['chip-10', '0'], 0, 'type', 0],
  ['N4', ['chip-50', '1', '0', '0'], 100, 'type', 952],
  ['N6', ['chip-25', 'chip-10', '5'], 5, 'type', 48],
  ['N7', ['chip-25', 'backspace'], 2, 'type', 19],
  ['N8', ['chip-25', 'backspace', '5'], 25, '25', 238],
  ['N9', ['chip-25', 'clear', '5'], 5, 'type', 48],
  ['N11', ['chip-type', '1', '2'], 12, 'type', 114],
  ['N12', ['method-cash', 'chip-25', 'method-external', '1', '5'], 15, 'type', 143],
  ['N13', ['chip-25'], 25, '25', 238],
])('%s: %j holds %i percent of 9.52', (_row, steps, percent, chip, amount) => {
  start(952);
  openPercent();
  for (const step of steps) {
    if (step.startsWith('chip-')) press(`tender-percent-${step.slice(5)}`);
    else if (step.startsWith('method-')) press(`tender-${step}`);
    else key(step);
  }
  expect(tender.state.entryMinor).toBe(percent);
  expect(pressed()).toEqual([chip]);
  if (amount > 0) {
    expect(text('tender-entry-hint')).toBe(percent === 100 ? whole(952) : part(percent, 952));
    expectTake(amount, cardLeg(amount));
    return;
  }
  expect(text('tender-entry-hint')).toBe(`${percent} % of ${money(952)} takes nothing · type a larger share`);
  expect(takeDisabled()).toBe(true);
  press('tender-take');
  expect(sale.order.payments).toEqual([]);
});

it.each([
  ['N5: chip 50, 1, 2, 5', 'tender-percent-50', ['1', '2', '5']],
  ['N10: 2, 5, 5', null, ['2', '5', '5']],
] as const)('%s refuses the percent', (_row, chip, keys) => {
  start(952);
  openPercent();
  if (chip) press(chip);
  keys.forEach(key);
  expect(pressed()).toEqual(['type']);
  expectRefused();
});

it('N14: the physical keyboard starts a new number after a chip too', () => {
  start(952);
  openPercent();
  press('tender-percent-25');
  for (const digit of '15') fireEvent.keyDown(screen.getByTestId('tender-pane'), { key: digit });
  expect(tender.state.entryMinor).toBe(15);
  expectTake(143, cardLeg(143));
});

it('N16: in money entry a digit after a note chip is added to the amount', () => {
  start(952, { method: 'cash' });
  press('tender-quick-1000');
  key('5');
  expect(tender.state).toMatchObject({ entryMode: 'money', entryMinor: 10005 });
  expect(text('tender-entry-amount')).toBe(money(10005));
  press('tender-take');
  expect(sale.order.payments).toMatchObject([{ method: 'cash', amountMinor: 950, tenderedMinor: 10005, changeMinor: 9055 }]);
});

it('N17: in money entry a digit after Full balance is added to the amount', () => {
  start(952);
  press('tender-quick-balance');
  expect(tender.state).toMatchObject({ entryMinor: 952, entryShare: true });
  key('5');
  expect(tender.state).toMatchObject({ entryMode: 'money', entryMinor: 9525 });
  expect(takeDisabled()).toBe(true);
  press('tender-take');
  expect(sale.order.payments).toEqual([]);
});

it('L10: beside a waiting card payment the percent is of what is left', () => {
  start(1000, { waiting: 600 });
  openPercent();
  ['1', '2', '5'].forEach(key);
  expectRefused();
  ['clear', '1', '2'].forEach(key);
  expect(tender.state.entryMinor).toBe(12);
  expect(text('tender-entry-hint')).toBe(part(12, 400));
  expectTake(48, cardLeg(48));
});

it('L11: 9, 9, 9 on rounded cash is refused', () => {
  start(102, { method: 'cash' });
  openPercent();
  ['9', '9', '9'].forEach(key);
  expect(screen.queryByText(`Rounded from ${money(102)}`)).toBeNull();
  expectRefused();
});

it.each([
  ['N15: chip 25, 9, 9', 'tender-percent-25', ['9', '9']],
] as const)('%s on rounded cash settles as 99 percent does', (_row, chip, keys) => {
  start(102, { method: 'cash' });
  openPercent();
  press(chip);
  keys.forEach(key);
  expect(tender.state.entryMinor).toBe(99);
  expect(screen.queryByText(`Rounded from ${money(102)}`)).not.toBeNull();
  expect(text('tender-entry-hint')).toBe(`99 % of ${money(102)}`);
  expectTake(100, { method: 'cash', amountMinor: 100, tenderedMinor: 100, changeMinor: 0 });
});

it('L12: the physical keyboard follows the same limit', () => {
  start(952);
  openPercent();
  for (const digit of '125') fireEvent.keyDown(screen.getByTestId('tender-pane'), { key: digit });
  expectRefused();
});

it('L13: money entry has no such limit', () => {
  start(952);
  ['1', '2', '5'].forEach(key);
  expect(tender.state.entryMode).toBe('money');
  expect(tender.state.entryMinor).toBe(125);
  expectTake(125, cardLeg(125));
});

it('S4: a state that already holds 125 % takes nothing and says why', () => {
  start(952, { held: { entryMode: 'percent', entryMinor: 125, entryDirty: true, splitView: true } });
  expect(text('tender-percent-heading')).toBe('Percent of the rest');
  expect(text('tender-entry-amount')).toBe(money(0));
  expect(takeDisabled()).toBe(true);
  expect(text('tender-entry-hint')).toBe('A percentage can be at most 100.');
  press('tender-take');
  expect(sale.order.payments).toEqual([]);
});

// In cash the pane sends the amount on the line before a key that follows a Full balance chip (#3181). In percent entry the
// line's money is not the entry: 25 % of 2.00 is 0.50, and that 50 must not be read as a percent.
it.each<[string, string[], number]>([
  ['a digit', ['1', '5'], 15],
  ['a backspace', ['backspace'], 2],
])('in cash, %s after a percent chip changes the percent, not the money it makes', (_name, keys, percent) => {
  start(200, { method: 'cash' });
  openPercent();
  press('tender-percent-25');
  expect(text('tender-entry-amount')).toBe(money(50));
  keys.forEach(key);
  expect(tender.state.entryMinor).toBe(percent);
});
