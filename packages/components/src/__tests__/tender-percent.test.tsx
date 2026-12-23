import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { formatMoney, paymentMethodOf, type PaymentMethodDescriptor, type ServerCapabilities } from '@tallyui/core';
import { Tender } from '../sale/tender';
import type { TenderPaneProps } from '../sale/tender-pane';
import { useTender } from '../sale/use-tender';
import { ownClassName, renderedClasses } from './fiber';
import { blue, pricing, SaleHarness, sale, traits } from './sale-harness';

type Props = Pick<TenderPaneProps, 'percentSplit' | 'beforeTake'>;
const cash = paymentMethodOf('cash');
const methods: PaymentMethodDescriptor[] = [{ ...cash, defaults: { ...cash.defaults, rounding: { incrementMinor: 5, mode: 'nearest' } } }, paymentMethodOf('external')];
let tender: ReturnType<typeof useTender>;
function Pane({ offered = methods, ...props }: Props & { offered?: PaymentMethodDescriptor[] }) {
  tender = useTender(sale, offered);
  return <Tender sale={sale} methods={offered} tender={tender} {...props} />;
}
function start(rest: number, props: Props = { percentSplit: true }, { offered = methods, capabilities = { orderCreate: 12, cashRounding: true } }: { offered?: PaymentMethodDescriptor[]; capabilities?: ServerCapabilities } = {}) {
  const result = render(<SaleHarness settings={{ ...pricing, taxRatesPpm: { default: 0 } }} capabilities={capabilities}>
    {() => <Pane {...props} offered={offered} />}
  </SaleHarness>);
  act(() => sale.add(blue, traits));
  act(() => sale.setUnitPrice(sale.order.lineItems[0].id, rest));
  act(() => sale.startTender('cash'));
  return result;
}
afterEach(cleanup);

const money = (amount: number) => formatMoney({ amount, currency: 'EUR' });
const text = (id: string) => screen.getByTestId(id).textContent;
const press = (id: string) => fireEvent.click(screen.getByTestId(id));
const enter = (value: number) => { for (const digit of String(value)) press(`tender-keypad-key-${digit}`); };
const openPercent = () => { press('tender-split-chip'); press('tender-percent'); };
const takeDisabled = () => screen.getByTestId('tender-take').getAttribute('aria-disabled') === 'true';
const nothing = (value: number, rest: number) => `${value} % of ${money(rest)} takes nothing · type a larger share`;
const wayIds = () => within(screen.getByTestId('tender-split-ways')).getAllByRole('button').map((tile) => tile.getAttribute('data-testid'));

it.each<[string, number, number, number, boolean, number | null, number | null]>([
  ['P1', 1001, 10, 100, true, null, null],
  ['P2', 1001, 20, 200, true, null, null],
  ['P3', 1001, 25, 250, true, null, null],
  ['P4', 1001, 50, 501, false, 500, 505],
  ['P5', 1001, 0, 0, false, null, null],
  ['P6', 1001, 150, 1000, true, null, null],
  ['P7', 3, 10, 0, false, null, null],
  ['P8', 3, 20, 1, false, null, 5],
  ['P8', 3, 25, 1, false, null, 5],
  ['P8', 3, 50, 2, false, null, 5],
  ['P9', 3, 0, 0, false, null, null],
  ['P10', 3, 150, 5, true, null, null],
  ['P11', 7, 10, 1, false, null, 5],
  ['P11', 7, 20, 1, false, null, 5],
  ['P11', 7, 25, 2, false, null, 5],
  ['P11', 7, 50, 4, false, null, 5],
  ['P12', 7, 0, 0, false, null, null],
  ['P13', 7, 150, 5, true, null, null],
])('%s: rest %i, input %i %%', (row, rest, value, entry, enabled, below, above) => {
  start(rest);
  openPercent();
  const typed = value === 0 || value === 150;
  const chip = `tender-percent-${typed ? 'type' : value}`;
  press(chip);
  if (typed) enter(value);
  expect(screen.getByTestId(chip).getAttribute('aria-pressed')).toBe('true');
  expect(screen.queryByTestId('tender-quick-exact')).toBeNull();
  expect(text('tender-entry-amount')).toBe(money(entry));
  expect(takeDisabled()).toBe(!enabled);
  if (enabled) expect(text('tender-take')).toBe(`Take ${money(entry)} in Cash`);
  const hint = above !== null ? `Cash cannot pay that exactly. Take ${below !== null ? `${money(below)} or ` : ''}${money(above)}.`
    : entry === 0 ? nothing(value, rest) : `${Math.min(value, 100)} % of ${money(rest)}${value >= 100 ? '' : ' · type another share'}`;
  expect(text('tender-entry-hint')).toBe(hint);
  for (const [id, amount] of [['below', below], ['above', above]] as const) {
    if (amount === null) expect(screen.queryByTestId(`tender-payable-${id}`)).toBeNull();
    else expect(text(`tender-payable-${id}`)).toBe(money(amount));
  }
  if (row === 'P6') expect(screen.getByText(`Rounded from ${money(1001)}`)).not.toBeNull();
});

it('highlights the chosen percent pill and keeps both labels at regular weight', () => {
  start(1001);
  openPercent();
  press('tender-percent-25');
  const selected = screen.getByTestId('tender-percent-25');
  const other = screen.getByTestId('tender-percent-10');
  expect(ownClassName(selected).split(/\s+/)).toEqual(expect.arrayContaining(['bg-selected', 'rounded-full']));
  expect(ownClassName(other).split(/\s+/)).toContain('bg-card');
  const selectedLabel = renderedClasses(within(selected).getByText('25 %'));
  const otherLabel = renderedClasses(within(other).getByText('10 %'));
  expect(selectedLabel).toEqual(expect.arrayContaining(['font-normal', 'text-selected-foreground']));
  expect(selectedLabel).not.toContain('font-semibold');
  expect(otherLabel).toEqual(expect.arrayContaining(['font-normal', 'text-foreground']));
  expect(otherLabel).not.toContain('font-semibold');
});

it('P14: Card terminal takes the half-up share', async () => {
  const beforeTake = vi.fn().mockResolvedValue(true);
  start(1001, { percentSplit: true, beforeTake });
  press('tender-method-external');
  openPercent();
  press('tender-percent-50');
  expect(takeDisabled()).toBe(false);
  expect(text('tender-take')).toBe(`Take ${money(501)} in Card terminal`);
  await act(async () => { press('tender-take'); });
  expect(beforeTake).toHaveBeenCalledWith({ methodId: 'external', amountMinor: 501 });
  expect(sale.order.payments).toMatchObject([{ amountMinor: 501 }]);
  expect(tender.state.entryMode).toBe('money');
  expect(text('tender-entry-amount')).toBe(money(500));
});

describe.each([['below', 500], ['above', 505]] as const)('P4: %s', (side, amount) => {
  it('payable chips leave percent mode', () => {
    start(1001);
    openPercent();
    press('tender-percent-50');
    press(`tender-payable-${side}`);
    expect(tender.state.entryMode).toBe('money');
    expect(screen.queryByTestId('tender-percent-heading')).toBeNull();
    expect(text('tender-entry-amount')).toBe(money(amount));
    expect(text('tender-take')).toBe(`Take ${money(amount)} in Cash`);
    expect(takeDisabled()).toBe(false);
    press('tender-take');
    expect(sale.order.payments).toMatchObject([{ amountMinor: amount }]);
  });
});

describe.each([['P5', 1001], ['P15', 1002]] as const)('%s', (row, total) => {
  it('a typed 0 takes nothing and says so', () => {
    start(total);
    if (row === 'P15') {
      press('tender-method-external');
      enter(1000);
      press('tender-take');
      expect(sale.order.payments).toMatchObject([{ method: 'external', amountMinor: 1000 }]);
      press('tender-method-cash');
    }
    const rest = row === 'P15' ? 2 : total;
    openPercent();
    press('tender-percent-type');
    enter(0);
    expect(takeDisabled()).toBe(true);
    expect(text('tender-entry-hint')).toBe(nothing(0, rest));
    press('tender-take');
    expect(sale.order.payments).toHaveLength(row === 'P15' ? 1 : 0);
    expect(sale.order.balanceDueMinor).toBe(rest);
  });
});

it.each([['P16', 'external', 'Card terminal'], ['P17', 'cash', 'Cash']] as const)('%s: %s takes half of what is still due', async (_row, method, title) => {
  const beforeTake = vi.fn().mockResolvedValue(true);
  start(1000, { percentSplit: true, beforeTake: method === 'external' ? beforeTake : undefined });
  act(() => { sale.addTender({ method: 'external', amountMinor: 600, status: 'pending' }); });
  press(`tender-method-${method}`);
  openPercent();
  press('tender-percent-50');
  expect(takeDisabled()).toBe(false);
  expect(text('tender-take')).toBe(`Take ${money(200)} in ${title}`);
  expect(text('tender-entry-hint')).toBe(`50 % of ${money(400)} · type another share`);
  await act(async () => { press('tender-take'); });
  if (method === 'external') expect(beforeTake).toHaveBeenCalledWith({ methodId: method, amountMinor: 200 });
  expect(sale.order.payments).toMatchObject([{ method: 'external', amountMinor: 600, status: 'pending' }, { method, amountMinor: 200 }]);
});

it.each([['Q1', 0], ['Q2', 250], ['Q3', 1001]] as const)('%s: a method tile pressed after a host view change keeps the percent', (row, entry) => {
  start(1001);
  if (row !== 'Q3') openPercent();
  if (row === 'Q2') press('tender-percent-25');
  act(() => tender.dispatch({ type: 'request-cancel' }));
  press('tender-method-external');
  expect(text('tender-entry-amount')).toBe(money(entry));
  expect(takeDisabled()).toBe(row === 'Q1');
  if (row === 'Q1') {
    expect(tender.state.entryMode).toBe('percent');
    expect(text('tender-take')).not.toBe(`Take ${money(1001)} in Card terminal`);
  } else {
    expect(text('tender-take')).toBe(`Take ${money(entry)} in Card terminal`);
  }
});

it('turning percentSplit off ends percent mode', () => {
  const { rerender } = start(1001);
  press('tender-method-external');
  openPercent();
  press('tender-percent-25');
  expect(text('tender-take')).toBe(`Take ${money(250)} in Card terminal`);
  rerender(<SaleHarness settings={{ ...pricing, taxRatesPpm: { default: 0 } }} capabilities={{ orderCreate: 12, cashRounding: true }}>
    {() => <Pane percentSplit={false} />}
  </SaleHarness>);
  expect(tender.state.entryMode).toBe('money');
  expect(screen.queryByTestId('tender-percent-heading')).toBeNull();
  expect(text('tender-entry-amount')).toBe(money(1001));
  expect(text('tender-take')).toBe(`Take ${money(1001)} in Card terminal`);
  expect(sale.order.payments).toHaveLength(0);
});

it('P19: a share at the rounded cash due settles the sale', () => {
  start(102);
  openPercent();
  press('tender-percent-type');
  enter(98);
  expect(takeDisabled()).toBe(false);
  expect(text('tender-take')).toBe(`Take ${money(100)} in Cash`);
  expect(text('tender-entry-hint')).toBe(`98 % of ${money(102)}`);
});

it('P20: a share of a zero-due cash rest does not prompt for another share', () => {
  start(1002);
  press('tender-method-external');
  enter(1000);
  press('tender-take');
  press('tender-method-cash');
  openPercent();
  press('tender-percent-50');
  expect(takeDisabled()).toBe(false);
  expect(text('tender-entry-hint')).toBe(`50 % of ${money(2)}`);
});

interface RoundedRow {
  rest: number;
  /** A percent share, or an amount typed in money mode. */
  percent?: number;
  typed?: number;
  method?: 'external';
  offered?: PaymentMethodDescriptor[];
  store?: 'no cashRounding';
  /** The amount line. */
  shown: number;
  /** The button's amount; absent when Take is disabled. */
  take?: number;
  payable?: [below: number, above: number];
  /** The change line before Take. */
  change?: number;
  leg?: { method: string; amountMinor: number; tenderedMinor?: number; changeMinor?: number };
  due: number;
}
const roundsDown = (incrementMinor: number): PaymentMethodDescriptor[] => [{ ...cash, defaults: { ...cash.defaults, rounding: { incrementMinor, mode: 'down' } } }];
const downTen = roundsDown(10);
const downHundred = roundsDown(100);
const cashLeg = (amountMinor: number, tenderedMinor = amountMinor, changeMinor = 0) => ({ method: 'cash', amountMinor, tenderedMinor, changeMinor });

it.each<[string, RoundedRow]>([
  ['R1', { rest: 102, percent: 99, shown: 100, take: 100, leg: cashLeg(100), due: 0 }],
  ['R2', { rest: 102, percent: 98, shown: 100, take: 100, leg: cashLeg(100), due: 0 }],
  ['R3', { rest: 102, percent: 100, shown: 100, take: 100, leg: cashLeg(100), due: 0 }],
  ['R4', { rest: 102, percent: 97, shown: 99, payable: [95, 100], due: 102 }],
  ['R5', { rest: 103, percent: 99, shown: 102, payable: [100, 105], due: 103 }],
  ['R6', { rest: 103, percent: 100, shown: 105, take: 105, leg: cashLeg(105), due: 0 }],
  ['R7 whole', { rest: 1009, percent: 100, offered: downTen, shown: 1000, take: 1000, leg: cashLeg(1000), due: 0 }],
  ['R7 share', { rest: 1009, percent: 99, offered: downTen, shown: 999, payable: [990, 1000], due: 1009 }],
  ['R8', { rest: 199, percent: 75, offered: downHundred, shown: 100, take: 100, leg: cashLeg(100), due: 0 }],
  ['R9', { rest: 102, percent: 99, store: 'no cashRounding', shown: 101, take: 101, leg: cashLeg(101), due: 1 }],
  ['R10', { rest: 102, percent: 99, method: 'external', shown: 101, take: 101, leg: { method: 'external', amountMinor: 101 }, due: 1 }],
  ['R12', { rest: 102, typed: 101, shown: 101, take: 100, change: 1, leg: cashLeg(100, 101, 1), due: 0 }],
  ['R13', { rest: 102, typed: 200, shown: 200, take: 100, change: 100, leg: cashLeg(100, 200, 100), due: 0 }],
])('%s', (_row, { rest, percent, typed, method, offered, store, shown, take, payable, change, leg, due }) => {
  start(rest, { percentSplit: true }, { offered, ...(store ? { capabilities: { orderCreate: 12 } } : {}) });
  if (method) press(`tender-method-${method}`);
  if (percent !== undefined) {
    openPercent();
    press('tender-percent-type');
  }
  enter(percent ?? typed!);
  expect(text('tender-entry-amount')).toBe(money(shown));
  expect(takeDisabled()).toBe(take === undefined);
  if (take !== undefined) expect(text('tender-take')).toBe(`Take ${money(take)} in ${method ? 'Card terminal' : 'Cash'}`);
  for (const [index, side] of (['below', 'above'] as const).entries()) {
    if (payable) expect(text(`tender-payable-${side}`)).toBe(money(payable[index]));
    else expect(screen.queryByTestId(`tender-payable-${side}`)).toBeNull();
  }
  if (change === undefined) expect(screen.queryByText(/^Change/)).toBeNull();
  else expect(text('tender-entry-hint')).toBe(`Change ${money(change)}`);
  press('tender-take');
  expect(sale.order.payments.map(({ method: wire, amountMinor, tenderedMinor, changeMinor }) => ({ method: wire, amountMinor, tenderedMinor, changeMinor }))).toEqual(leg ? [leg] : []);
  expect(sale.order.balanceDueMinor).toBe(due);
  if (change === undefined) expect(screen.queryByText(/^Change/)).toBeNull();
});

it('R11: a share of a rest that rounds to nothing is written off on the external leg', () => {
  start(1002);
  press('tender-method-external');
  enter(1000);
  press('tender-take');
  press('tender-method-cash');
  openPercent();
  press('tender-percent-50');
  expect(text('tender-entry-amount')).toBe(money(1));
  expect(screen.queryByText(/^Change/)).toBeNull();
  expect(takeDisabled()).toBe(false);
  expect(text('tender-take')).toBe(`Take ${money(0)} in Cash`);
  press('tender-take');
  expect(sale.order.payments).toMatchObject([{ method: 'external', amountMinor: 1000 }]);
  expect(sale.order.payments).toHaveLength(1);
  expect(sale.order.cashRoundings).toEqual([{ paymentId: sale.order.payments[0].id, minor: -2 }]);
  expect(sale.order.balanceDueMinor).toBe(0);
});

it.each([['P21', 1000], ['P22', 400]] as const)('%s: a card share of the whole rest says no more share', (row, rest) => {
  start(1000);
  if (row === 'P22') act(() => { sale.addTender({ method: 'external', amountMinor: 600, status: 'pending' }); });
  press('tender-method-external');
  openPercent();
  press('tender-percent-type');
  enter(150);
  expect(text('tender-entry-amount')).toBe(money(rest));
  expect(takeDisabled()).toBe(false);
  expect(text('tender-take')).toBe(`Take ${money(rest)} in Card terminal`);
  expect(text('tender-entry-hint')).toBe(`100 % of ${money(rest)}`);
});

it('percent survives a typed entry', () => {
  start(1001);
  enter(30);
  openPercent();
  expect(text('tender-percent-heading')).toBe('Percent of the rest');
  expect(tender.state.entryMode).toBe('percent');
});

it('a pick ends percent mode', () => {
  start(1001);
  press('tender-method-external');
  openPercent();
  press('tender-percent-25');
  act(() => tender.dispatch({ type: 'set-split-units', lineId: sale.order.lineItems[0].id, units: 1, unpaidUnits: 1 }));
  expect(tender.state.entryMode).toBe('money');
  expect(screen.queryByTestId('tender-percent-heading')).toBeNull();
  expect(text('tender-entry-amount')).toBe(money(1001));
});

it('Split again ends percent mode', () => {
  start(1000);
  openPercent();
  press('tender-percent-25');
  press('tender-split-chip');
  expect(tender.state.entryMode).toBe('money');
  expect(text('tender-entry-amount')).toBe(money(1000));
});

describe('percent tile after a plan', () => {
  it('an underpaid last share brings the tile back and 25 % holds', () => {
    start(1000);
    press('tender-split-chip');
    press('tender-split-even-2');
    press('tender-take');
    press('tender-keypad-key-clear');
    enter(300);
    press('tender-take');
    expect(sale.order.balanceDueMinor).toBe(200);
    press('tender-split-chip');
    expect(wayIds()[0]).toBe('tender-percent');
    press('tender-percent');
    press('tender-percent-25');
    expect(tender.state.entryMode).toBe('percent');
    expect(text('tender-percent-heading')).toBe('Percent of the rest');
    expect(text('tender-entry-amount')).toBe(money(50));
    expect(text('tender-take')).toBe(`Take ${money(50)} in Cash`);
    press('tender-take');
    expect(sale.order.payments.map((leg) => leg.amountMinor)).toEqual([500, 300, 50]);
  });

  it('a used-up plan left in state still offers the tile, and percent holds', () => {
    start(1000);
    press('tender-split-chip');
    press('tender-split-even-2');
    press('tender-take');
    enter(1);
    act(() => { sale.addTender({ method: 'external', amountMinor: 300 }); });
    expect(tender.state.plan).not.toBeNull();
    press('tender-split-chip');
    expect(wayIds()[0]).toBe('tender-percent');
    press('tender-percent');
    expect(tender.state.entryMode).toBe('percent');
    press('tender-percent-25');
    expect(tender.state.entryMode).toBe('percent');
    expect(text('tender-entry-amount')).toBe(money(50));
    press('tender-take');
    expect(sale.order.payments.map((leg) => leg.amountMinor)).toEqual([500, 300, 50]);
  });

  it('a plan that is active again after a void ends percent entry', () => {
    start(1000);
    press('tender-split-chip');
    press('tender-split-even-2');
    press('tender-take');
    enter(1);
    act(() => { sale.addTender({ method: 'external', amountMinor: 300 }); });
    openPercent();
    press('tender-percent-25');
    expect(text('tender-entry-amount')).toBe(money(50));
    act(() => { expect(sale.voidTender(sale.order.payments[1].id)).toBe(true); });
    expect(tender.state.entryMode).toBe('money');
    expect(text('tender-entry-amount')).toBe(money(500));
  });

  it('an active plan still hides the tile', () => {
    start(1000);
    press('tender-split-chip');
    press('tender-split-even-3');
    press('tender-split-chip');
    expect(screen.queryByTestId('tender-split-ways')).toBeNull();
  });

  it('Type is pressed when percent entry opens and one chip is always pressed', () => {
    start(1001);
    openPercent();
    expect(screen.getByTestId('tender-percent-type').getAttribute('aria-pressed')).toBe('true');
    for (const value of [10, 20, 25, 50]) {
      expect(screen.getByTestId(`tender-percent-${value}`).getAttribute('aria-pressed')).toBe('false');
    }
    expect(ownClassName(screen.getByTestId('tender-percent-type')).split(/\s+/)).toContain('bg-selected');
    press('tender-percent-25');
    expect(screen.getByTestId('tender-percent-25').getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByTestId('tender-percent-type').getAttribute('aria-pressed')).toBe('false');
    press('tender-percent-type');
    expect(screen.getByTestId('tender-percent-type').getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByTestId('tender-percent-25').getAttribute('aria-pressed')).toBe('false');
  });
});

describe.each([{}, { percentSplit: false }, { percentSplit: true }])('props %j', (props: Props) => {
  it('Percent tile is first and only with the prop', () => {
    start(1001, props);
    press('tender-split-chip');
    const ways = [2, 3, 4, 5, 6].map((count) => `tender-split-even-${count}`);
    expect(wayIds()).toEqual(props.percentSplit ? ['tender-percent', ...ways] : ways);
    if (!props.percentSplit) expect(screen.queryByTestId('tender-percent')).toBeNull();
  });
});

describe.each([{}, { percentSplit: false }])('props %j', (props: Props) => {
  it("prop off is today's output", () => {
    start(1001, props);
    press('tender-split-chip');
    expect(wayIds()).toHaveLength(5);
    expect(screen.queryByTestId('tender-percent')).toBeNull();
    expect(screen.queryByTestId('tender-percent-heading')).toBeNull();
  });
});
