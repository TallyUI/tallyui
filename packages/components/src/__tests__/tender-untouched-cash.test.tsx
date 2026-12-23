import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { formatMoney, paymentMethodOf, type PaymentMethodDescriptor, type PaymentRounding } from '@tallyui/core';
import { NOTHING_TO_ROUND_AGAINST } from '@tallyui/pos';
import { Tender } from '../sale/tender';
import { useTender } from '../sale/use-tender';
import { blue, pricing, SaleHarness, sale, traits } from './sale-harness';

afterEach(cleanup);

const cash = paymentMethodOf('cash');
const card = paymentMethodOf('external');
const plain = [cash, card];
const rounded = (mode: NonNullable<PaymentRounding>['mode']): PaymentMethodDescriptor[] => [{ ...cash, defaults: { ...cash.defaults, rounding: { incrementMinor: 5, mode } } }, card];
const nearest = rounded('nearest');
const noChangeCash: PaymentMethodDescriptor[] = [{ ...cash, capabilities: { ...cash.capabilities, change: false } }, card];

let tender: ReturnType<typeof useTender>;
function Pane({ methods }: { methods: PaymentMethodDescriptor[] }) {
  tender = useTender(sale, methods);
  return <Tender sale={sale} methods={methods} tender={tender} />;
}
function start(totalMinor: number, { methods = plain, waiting, units = 1 }: { methods?: PaymentMethodDescriptor[]; waiting?: number; units?: number } = {}) {
  render(<SaleHarness settings={{ ...pricing, taxRatesPpm: { default: 0 } }} capabilities={{ orderCreate: 12, cashRounding: true }}>
    {() => <Pane methods={methods} />}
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
const takeDisabled = () => screen.getByTestId('tender-take').getAttribute('aria-disabled') === 'true';
const changeShown = () => screen.queryAllByText(/^Change/).length > 0 || screen.queryByTestId('tender-tendered-line') !== null;
/** The payments taken here, without the waiting card. */
const stored = () => sale.order.payments.filter((leg) => leg.status !== 'pending' && leg.status !== 'voided')
  .map(({ method, amountMinor, tenderedMinor, changeMinor }) => ({ method, amountMinor, tenderedMinor, changeMinor }));
const cashLeg = (amountMinor: number, tenderedMinor = amountMinor, changeMinor = 0) => ({ method: 'cash', amountMinor, tenderedMinor, changeMinor });
/** The pane before Take, and what Take stores. Without `hint`, only that it names no change. `button` is the button's amount when it is not the leg's. */
function expectTake({ line, hint, leg, button = leg.amountMinor, change = false }: { line: number; hint?: string; leg: ReturnType<typeof cashLeg>; button?: number; change?: boolean }) {
  expect(text('tender-entry-amount')).toBe(money(line));
  if (hint !== undefined) expect(text('tender-entry-hint')).toBe(hint);
  expect(changeShown()).toBe(change);
  expect(takeDisabled()).toBe(false);
  expect(text('tender-take')).toBe(`Take ${money(button)} in Cash`);
  press('tender-take');
  expect(stored()).toEqual([leg]);
  if (!change) expect(changeShown()).toBe(false);
}

describe('beside a waiting card payment', () => {
  it('U1: untouched cash is what is left to pay, with no change', () => {
    start(1000, { waiting: 600 });
    expectTake({ line: 400, hint: '', leg: cashLeg(400) });
  });

  it('U2: typed cash is the cash handed over and gives change', () => {
    start(1000, { waiting: 600 });
    enter(1000);
    expectTake({ line: 1000, hint: `Change ${money(600)}`, leg: cashLeg(400, 1000, 600), button: 1000, change: true });
  });

  it('U3: typing exactly what is left gives no change', () => {
    start(1000, { waiting: 600 });
    enter(400);
    expectTake({ line: 400, hint: '', leg: cashLeg(400) });
  });

  it('U4: an untouched card method keeps the balance and its hint names what it takes', () => {
    start(1000, { waiting: 600 });
    pick('external');
    expect(text('tender-entry-amount')).toBe(money(1000));
    expect(text('tender-entry-hint')).toContain(money(400));
    expect(text('tender-entry-hint')).toMatch(/can't give change/);
    expect(changeShown()).toBe(false);
    press('tender-take');
    expect(stored()).toEqual([{ method: 'external', amountMinor: 400, tenderedMinor: undefined, changeMinor: undefined }]);
  });

  it('U5: a card method picked first does not make the cash amount typed', () => {
    start(1000, { waiting: 600 });
    pick('external');
    pick('cash');
    expectTake({ line: 400, hint: '', leg: cashLeg(400) });
  });

  it('U6: voiding the waiting payment brings untouched cash back to the whole balance', () => {
    start(1000, { waiting: 600 });
    act(() => { expect(sale.voidTender(sale.order.payments[0].id)).toBe(true); });
    expectTake({ line: 1000, hint: '', leg: cashLeg(1000) });
    expect(sale.order.balanceDueMinor).toBe(0);
  });

  it('U7: nothing is left to pay, so cash shows nothing and takes nothing', () => {
    start(1000, { waiting: 1000 });
    expect(text('tender-entry-amount')).toBe(money(0));
    expect(text('tender-entry-hint')).toBe('');
    expect(changeShown()).toBe(false);
    expect(takeDisabled()).toBe(true);
    press('tender-take');
    expect(stored()).toEqual([]);
  });

  it('U13: a store that rounds cash adds no rounding entry', () => {
    start(1000, { methods: nearest, waiting: 600 });
    expectTake({ line: 400, hint: '', leg: cashLeg(400) });
    expect(sale.order.cashRoundings ?? []).toEqual([]);
  });

  it('U14: an amount cash cannot pay is still refused until the payment finishes', () => {
    start(1002, { methods: nearest, waiting: 600 });
    expect(text('tender-entry-amount')).toBe(money(402));
    expect(text('tender-entry-hint')).toBe('Cash cannot pay that amount while another payment is in progress: finish that payment first.');
    expect(changeShown()).toBe(false);
    expect(takeDisabled()).toBe(true);
    press('tender-take');
    expect(stored()).toEqual([]);
  });

  it('U15: an untouched first share is the share of what can be paid now', () => {
    start(3125, { waiting: 1000 });
    splitTwoWays();
    expectTake({ line: 1063, hint: `Part payment · ${money(1062)} left after this`, leg: cashLeg(1063) });
  });

  it('U17: a cash method that gives no change takes what is left', () => {
    start(1000, { methods: noChangeCash, waiting: 600 });
    expectTake({ line: 400, hint: '', leg: cashLeg(400) });
  });

  it('U18: a picked part keeps its own figures', () => {
    const lineId = start(1000, { waiting: 600, units: 2 });
    press('tender-split-chip');
    act(() => tender.picker!.onPick(lineId, 1));
    expectTake({ line: 400, hint: `This payment is ${money(400)} for the picked items`, leg: cashLeg(400) });
    expect(sale.order.payments.at(-1)!.units).toEqual({ [lineId]: 1 });
  });
});

describe('with no waiting payment', () => {
  it('U8: untouched cash is the whole balance', () => {
    start(1000);
    expectTake({ line: 1000, hint: '', leg: cashLeg(1000) });
  });

  it('U9: untouched rounded cash is the rounded due', () => {
    start(102, { methods: nearest });
    expectTake({ line: 100, leg: cashLeg(100) });
    expect(sale.order.balanceDueMinor).toBe(0);
  });

  it('U10: a planned share that settles the rounded due gives no change', () => {
    start(102, { methods: nearest });
    pick('external');
    enter(101);
    splitTwoWays();
    pick('cash');
    expectTake({ line: 100, leg: cashLeg(100) });
    expect(sale.order.balanceDueMinor).toBe(0);
  });

  it('U11: the same amount typed as cash keeps its change', () => {
    start(102, { methods: nearest });
    enter(101);
    expectTake({ line: 101, hint: `Change ${money(1)}`, leg: cashLeg(100, 101, 1), change: true });
  });

  it('U12: a planned share below a due rounded up stays a part payment', () => {
    start(101, { methods: rounded('up') });
    pick('external');
    enter(100);
    splitTwoWays();
    pick('cash');
    expectTake({ line: 100, hint: `Part payment · ${money(1)} left after this`, leg: cashLeg(100) });
    expect(sale.order.balanceDueMinor).toBe(1);
    expect(sale.order.cashRoundings ?? []).toEqual([]);
  });

  it('U16: a planned share of a rest that rounds to nothing keeps its amount line', () => {
    start(2, { methods: nearest });
    splitTwoWays();
    expect(text('tender-entry-amount')).toBe(money(1));
    expect(text('tender-entry-hint')).toBe('');
    expect(changeShown()).toBe(false);
    press('tender-take');
    expect(stored()).toEqual([]);
    expect(sale.error).toBe(NOTHING_TO_ROUND_AGAINST);
  });
});
