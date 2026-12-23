import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { formatMoney, paymentMethodOf, type PaymentMethodDescriptor } from '@tallyui/core';
import { Tender } from '../sale/tender';
import type { TenderPaneProps } from '../sale/tender-pane';
import { useTender } from '../sale/use-tender';
import { blue, pricing, SaleHarness, sale, traits } from './sale-harness';

afterEach(cleanup);

const cash = paymentMethodOf('cash');
const card = paymentMethodOf('external');
const cashThat = ({ rounds = false, change = true }: { rounds?: boolean; change?: boolean } = {}): PaymentMethodDescriptor[] => [{
  ...cash, capabilities: { ...cash.capabilities, change },
  defaults: { ...cash.defaults, ...(rounds ? { rounding: { incrementMinor: 5, mode: 'nearest' as const } } : {}) },
}, card];
const nearest = cashThat({ rounds: true });
const noChange = cashThat({ change: false });

let tender: ReturnType<typeof useTender>;
function Pane({ methods, beforeTake }: { methods: PaymentMethodDescriptor[]; beforeTake?: TenderPaneProps['beforeTake'] }) {
  tender = useTender(sale, methods);
  return <Tender sale={sale} methods={methods} tender={tender} beforeTake={beforeTake} />;
}
/** A sale opened on cash, with a pending card payment of `waiting`. */
function start(totalMinor: number, { methods = cashThat(), waiting, units = 1, beforeTake }: { methods?: PaymentMethodDescriptor[]; waiting?: number; units?: number; beforeTake?: TenderPaneProps['beforeTake'] } = {}) {
  render(<SaleHarness settings={{ ...pricing, taxRatesPpm: { default: 0 } }} capabilities={{ orderCreate: 12, cashRounding: true }}>
    {() => <Pane methods={methods} beforeTake={beforeTake} />}
  </SaleHarness>);
  act(() => sale.add(blue, traits));
  const lineId = sale.order.lineItems[0].id;
  act(() => sale.setUnitPrice(lineId, totalMinor / units));
  if (units > 1) act(() => sale.setQuantity(lineId, units));
  act(() => sale.startTender('cash'));
  expect(sale.order.balanceDueMinor).toBe(totalMinor);
  if (waiting !== undefined) act(() => { sale.addTender({ method: 'external', amountMinor: waiting, status: 'pending' }); });
  return lineId;
}

const money = (amount: number) => formatMoney({ amount, currency: 'EUR' }) ?? '';
const text = (id: string) => screen.getByTestId(id).textContent;
const press = (id: string) => fireEvent.click(screen.getByTestId(id));
const enter = (value: number) => { for (const digit of String(value)) press(`tender-keypad-key-${digit}`); };
const pick = (method: 'cash' | 'external') => press(`tender-method-${method}`);
const splitTwoWays = () => { press('tender-split-chip'); press('tender-split-even-2'); };
const pickOneUnit = (lineId: string) => { press('tender-split-chip'); act(() => tender.picker!.onPick(lineId, 1)); };
/** The quick chips' labels in order, without the picked items. */
const chips = () => screen.queryAllByTestId(/^tender-quick-/).map((chip) => chip.textContent);
const steps = (...minors: number[]) => minors.map(money);
const exact = (minor: number) => `Exact ${money(minor)}`;
const fullBalance = (minor: number) => `Full balance ${money(minor)}`;
const besideCard = [...steps(500, 1000, 5000), exact(400)];
/** The payments taken here, without the waiting card. */
const stored = () => sale.order.payments.filter((leg) => leg.status !== 'pending' && leg.status !== 'voided')
  .map(({ method, amountMinor, tenderedMinor, changeMinor }) => ({ method, amountMinor, tenderedMinor, changeMinor }));
const cashLeg = (amountMinor: number, tenderedMinor = amountMinor, changeMinor = 0) => ({ method: 'cash', amountMinor, tenderedMinor, changeMinor });
const cardLeg = (amountMinor: number) => ({ method: 'external', amountMinor, tenderedMinor: undefined, changeMinor: undefined });
/** The amount line and the button before Take, and what Take stores. `button` is the button's amount when it is not the leg's. */
function expectTake(line: number, leg: ReturnType<typeof cashLeg> | ReturnType<typeof cardLeg>, button = leg.amountMinor) {
  expect(text('tender-entry-amount')).toBe(money(line));
  expect(text('tender-take')).toBe(`Take ${money(button)} in ${leg.method === 'cash' ? 'Cash' : 'Card terminal'}`);
  expect(screen.getByTestId('tender-take').getAttribute('aria-disabled')).not.toBe('true');
  if (!leg.changeMinor) expect(screen.queryAllByText(/^Change/)).toEqual([]);
  press('tender-take');
  expect(stored()).toEqual([leg]);
}

describe('beside a waiting card payment', () => {
  it('X1: Exact is what is left to pay', () => {
    start(1000, { waiting: 600 });
    expect(chips()).toEqual(besideCard);
    press('tender-quick-exact');
    expect(chips()).toEqual(besideCard);
    expectTake(400, cashLeg(400));
  });

  it('X2: a step chip is notes handed over and gives change', () => {
    start(1000, { waiting: 600 });
    expect(chips()).toEqual(besideCard);
    press('tender-quick-500');
    expect(text('tender-entry-hint')).toBe(`Change ${money(100)}`);
    expectTake(500, cashLeg(400, 500, 100), 500);
  });

  it('X3: nothing is left to pay, so there are no chips', () => {
    start(1000, { waiting: 1000 });
    expect(chips()).toEqual([]);
    pick('external');
    expect(chips()).toEqual([]);
    pick('cash');
    press('tender-take');
    expect(stored()).toEqual([]);
  });

  it('X7: the card method\'s Full balance is what is left to pay', () => {
    start(1000, { waiting: 600 });
    pick('external');
    expect(chips()).toEqual([fullBalance(400)]);
    press('tender-quick-balance');
    expect(text('tender-entry-hint')).toBe('');
    expectTake(400, cardLeg(400));
  });

  it('X8: Full balance tapped on the card method, then cash', () => {
    start(1000, { waiting: 600 });
    pick('external');
    press('tender-quick-balance');
    pick('cash');
    expect(chips()).toEqual(besideCard);
    expectTake(400, cashLeg(400));
  });

  it('X9: Full balance on a cash method without change stores no change', () => {
    start(1000, { waiting: 600, methods: noChange });
    expect(chips()).toEqual([fullBalance(400)]);
    press('tender-quick-balance');
    expect(chips()).toEqual(['Full balance']);
    expectTake(400, cashLeg(400));
  });

  it('X10: an amount typed on a cash method without change stores no change', () => {
    start(1000, { waiting: 600, methods: noChange });
    enter(1000);
    expect(chips()).toEqual([fullBalance(400)]);
    expect(text('tender-entry-hint')).toContain(money(400));
    expect(text('tender-entry-hint')).toMatch(/can't give change/);
    expectTake(1000, cashLeg(400));
  });

  it('X10: beforeTake is asked about the amount the button names', async () => {
    const beforeTake = vi.fn(() => true);
    start(1000, { waiting: 600, methods: noChange, beforeTake });
    enter(1000);
    await act(async () => { press('tender-take'); });
    expect(beforeTake.mock.calls).toEqual([[{ methodId: 'cash', amountMinor: 400 }]]);
    expect(stored()).toEqual([cashLeg(400)]);
  });

  it('X12: a planned share keeps its Exact', () => {
    start(3125, { waiting: 1000 });
    splitTwoWays();
    expect(chips()).toEqual([...steps(1500, 2000, 5000), exact(1063)]);
    press('tender-quick-exact');
    expectTake(1063, cashLeg(1063));
  });

  it('X13: a picked part keeps its own figures', () => {
    pickOneUnit(start(1000, { waiting: 600, units: 2 }));
    expect(chips()).toEqual(besideCard);
    expectTake(400, cashLeg(400));
  });
});

describe('with no waiting payment', () => {
  it('X4: Exact is the whole balance', () => {
    start(1000);
    expect(chips()).toEqual([...steps(5000), exact(1000)]);
    press('tender-quick-exact');
    expectTake(1000, cashLeg(1000));
  });

  it('X5: Exact on a planned share that settles is the rounded due', () => {
    start(102, { methods: nearest });
    pick('external');
    enter(101);
    splitTwoWays();
    pick('cash');
    expect(chips()).toEqual([...steps(500, 1000, 5000), exact(100)]);
    press('tender-quick-exact');
    expectTake(100, cashLeg(100));
    expect(sale.order.balanceDueMinor).toBe(0);
  });

  it('X6: Exact is the due rounded up', () => {
    start(103, { methods: nearest });
    expect(chips()).toEqual([...steps(500, 1000, 5000), exact(105)]);
    press('tender-quick-exact');
    expectTake(105, cashLeg(105));
    expect(sale.order.balanceDueMinor).toBe(0);
  });

  it('X11: the balance typed on a rounded cash method without change stores the rounded due', () => {
    start(102, { methods: cashThat({ rounds: true, change: false }) });
    enter(102);
    expect(chips()).toEqual([fullBalance(100)]);
    expectTake(102, cashLeg(100));
    expect(sale.order.balanceDueMinor).toBe(0);
  });

  it('X17: a planned share\'s Exact tapped on the card method, then cash', () => {
    start(102, { methods: nearest });
    pick('external');
    enter(101);
    splitTwoWays();
    expect(chips()).toEqual([exact(101)]);
    press('tender-quick-balance');
    pick('cash');
    expect(chips()).toEqual([...steps(500, 1000, 5000), exact(100)]);
    expectTake(100, cashLeg(100));
    expect(sale.order.balanceDueMinor).toBe(0);
  });

  it('X18: Full balance tapped on the card method, then rounded cash', () => {
    start(102, { methods: nearest });
    pick('external');
    press('tender-quick-balance');
    expect(text('tender-entry-amount')).toBe(money(102));
    pick('cash');
    expect(chips()).toEqual([...steps(500, 1000, 5000), exact(100)]);
    expectTake(100, cashLeg(100));
    expect(sale.order.balanceDueMinor).toBe(0);
  });

  it.each(['untouched', 'chip tapped on the card method'])('X19: a picked part of a rounded sale, %s', (how) => {
    pickOneUnit(start(204, { methods: nearest, units: 2 }));
    pick('external');
    if (how !== 'untouched') press('tender-quick-balance');
    expect(text('tender-entry-amount')).toBe(money(102));
    pick('cash');
    expect(chips()).toEqual([...steps(500, 1000, 5000), exact(100)]);
    expect(text('tender-entry-hint')).toBe(`This payment is ${money(100)} for the picked items`);
    expectTake(100, cashLeg(100));
  });

  it('X20: an amount typed after the chip is notes again', () => {
    start(1000);
    pick('external');
    press('tender-quick-balance');
    pick('cash');
    press('tender-keypad-key-clear');
    enter(2000);
    expect(chips()).toEqual([...steps(5000), exact(1000)]);
    expect(text('tender-entry-hint')).toBe(`Change ${money(1000)}`);
    expectTake(2000, cashLeg(1000, 2000, 1000), 1000);
  });

  it('X21: a cash chip stays notes through a switch to the card method and back', () => {
    start(1000);
    press('tender-quick-5000');
    pick('external');
    pick('cash');
    expect(chips()).toEqual([...steps(5000), exact(1000)]);
    expectTake(5000, cashLeg(1000, 5000, 4000), 1000);
  });
});

describe.each([
  ['the drawn keypad', () => press('tender-keypad-key-backspace')],
  ['a physical keyboard', () => { fireEvent.keyDown(screen.getByTestId('tender-pane'), { key: 'Backspace' }); }],
])('one Backspace on %s', (_, backspace) => {
  it('X14: untouched cash beside a waiting payment starts from the amount on the line', () => {
    start(1000, { waiting: 600 });
    expect(text('tender-entry-amount')).toBe(money(400));
    backspace();
    expect(chips()).toEqual(besideCard);
    expectTake(40, cashLeg(40));
  });

  it('X15: untouched cash with no other payment starts from the balance', () => {
    start(1000);
    backspace();
    expect(text('tender-entry-amount')).toBe(money(100));
    expect(chips()).toEqual([...steps(5000), exact(1000)]);
  });

  it('X16: an untouched card method starts from the balance on its line', () => {
    start(1000, { waiting: 600 });
    pick('external');
    backspace();
    expect(text('tender-entry-amount')).toBe(money(100));
    expect(chips()).toEqual([fullBalance(400)]);
  });
});
