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

it.each<[string, string[], number, number, string]>([
  ['L1', ['1', '2', '5'], 12, 114, part(12, 952)],
  ['L2', ['1', '0', '0'], 100, 952, whole(952)],
  ['L3', ['1', '0', '0', '0'], 100, 952, whole(952)],
  ['L4', ['1', '0', '1'], 10, 95, part(10, 952)],
  ['L5', ['9', '9', '9'], 99, 942, part(99, 952)],
  ['L8', ['1', '2', '5', 'backspace', '5'], 15, 143, part(15, 952)],
  ['L9', ['1', '2', '5', 'clear', '5'], 5, 48, part(5, 952)],
])('%s: %j holds %i %% of 9.52', (_row, keys, percent, amount, hint) => {
  start(952);
  openPercent();
  keys.forEach(key);
  expect(tender.state.entryMinor).toBe(percent);
  expect(text('tender-entry-hint')).toBe(hint);
  expectTake(amount, cardLeg(amount));
});

it('L6: a digit after the 25 % chip that would pass 100 leaves the chip pressed', () => {
  start(952);
  openPercent();
  press('tender-percent-25');
  key('5');
  expect(tender.state.entryMinor).toBe(25);
  expect(screen.getByTestId('tender-percent-25').getAttribute('aria-pressed')).toBe('true');
  expect(screen.getByTestId('tender-percent-type').getAttribute('aria-pressed')).toBe('false');
  expect(text('tender-entry-hint')).toBe(part(25, 952));
  expectTake(238, cardLeg(238));
});

it('L7: 0 after the 10 % chip is 100 %', () => {
  start(952);
  openPercent();
  press('tender-percent-10');
  key('0');
  expect(tender.state.entryMinor).toBe(100);
  expect(text('tender-entry-hint')).toBe(whole(952));
  expectTake(952, cardLeg(952));
});

it('L10: beside a waiting card payment the percent is of what is left', () => {
  start(1000, { waiting: 600 });
  openPercent();
  ['1', '2', '5'].forEach(key);
  expect(tender.state.entryMinor).toBe(12);
  expect(text('tender-entry-hint')).toBe(part(12, 400));
  expectTake(48, cardLeg(48));
});

it('L11: 9, 9, 9 on rounded cash settles as 99 % does', () => {
  start(102, { method: 'cash' });
  openPercent();
  ['9', '9', '9'].forEach(key);
  expect(tender.state.entryMinor).toBe(99);
  expect(screen.queryByText(`Rounded from ${money(102)}`)).not.toBeNull();
  expect(text('tender-entry-hint')).toBe(`99 % of ${money(102)}`);
  expectTake(100, { method: 'cash', amountMinor: 100, tenderedMinor: 100, changeMinor: 0 });
});

it('L12: the physical keyboard follows the same limit', () => {
  start(952);
  openPercent();
  for (const digit of '125') fireEvent.keyDown(screen.getByTestId('tender-pane'), { key: digit });
  expect(tender.state.entryMinor).toBe(12);
  expectTake(114, cardLeg(114));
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
