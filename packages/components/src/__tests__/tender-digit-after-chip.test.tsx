// A digit typed on cash after the card method's "Full balance" chip starts from the amount on the line (#3181 L1),
// and what Take stores for that chip's amount beside other payments (#3181 L4).
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { formatMoney, paymentMethodOf, type PaymentMethodDescriptor } from '@tallyui/core';
import { Tender } from '../sale/tender';
import { useTender } from '../sale/use-tender';
import { blue, pricing, SaleHarness, sale, traits } from './sale-harness';

afterEach(cleanup);

const cash = paymentMethodOf('cash');
const card = paymentMethodOf('external');
const exactCash: PaymentMethodDescriptor[] = [cash, card];
const nearest: PaymentMethodDescriptor[] = [{ ...cash, defaults: { ...cash.defaults, rounding: { incrementMinor: 5, mode: 'nearest' } } }, card];

let tender: ReturnType<typeof useTender>;
function Pane({ methods }: { methods: PaymentMethodDescriptor[] }) {
  tender = useTender(sale, methods);
  return <Tender sale={sale} methods={methods} tender={tender} percentSplit />;
}
/** A sale opened on cash, with another card payment of `other` that is not captured yet. Returns its line's id. */
function start(totalMinor: number, { methods = exactCash, other, status = 'pending', units = 1 }: { methods?: PaymentMethodDescriptor[]; other?: number; status?: 'pending' | 'authorized'; units?: number } = {}) {
  render(<SaleHarness settings={{ ...pricing, taxRatesPpm: { default: 0 } }} capabilities={{ orderCreate: 12, cashRounding: true }}>
    {() => <Pane methods={methods} />}
  </SaleHarness>);
  act(() => sale.add(blue, traits));
  const lineId = sale.order.lineItems[0].id;
  act(() => sale.setUnitPrice(lineId, totalMinor / units));
  if (units > 1) act(() => sale.setQuantity(lineId, units));
  act(() => sale.startTender('cash'));
  expect(sale.order.balanceDueMinor).toBe(totalMinor);
  if (other !== undefined) {
    act(() => { sale.addTender({ method: 'external', amountMinor: other, status }); });
    expect(sale.order.payments).toMatchObject([{ method: 'external', amountMinor: other, status }]);
  }
  return lineId;
}

const money = (amount: number) => formatMoney({ amount, currency: 'EUR' }) ?? '';
const text = (id: string) => screen.getByTestId(id).textContent;
const press = (id: string) => fireEvent.click(screen.getByTestId(id));
const key = (name: string) => press(`tender-keypad-key-${name}`);
const pick = (method: 'cash' | 'external') => press(`tender-method-${method}`);
const pickOneUnit = (lineId: string) => { press('tender-split-chip'); act(() => tender.picker!.onPick(lineId, 1)); };
const expectLine = (minor: number) => expect(text('tender-entry-amount')).toBe(money(minor));
/** "Full balance" tapped on the card method. */
const chip = () => { pick('external'); press('tender-quick-balance'); };
/** The line and the button before Take, and the cash payment Take stores: amount / tendered / change. `button` is the button's amount when it is not the leg's. */
function expectTake(line: number, [amountMinor, tenderedMinor, changeMinor]: [number, number, number], button = amountMinor) {
  expectLine(line);
  expect(text('tender-take')).toBe(`Take ${money(button)} in Cash`);
  expect(screen.getByTestId('tender-take').getAttribute('aria-disabled')).not.toBe('true');
  if (changeMinor) expect(text('tender-entry-hint')).toBe(`Change ${money(changeMinor)}`);
  else expect(screen.queryAllByText(/^Change/)).toEqual([]);
  press('tender-take');
  expect(sale.order.payments.filter((leg) => leg.method === 'cash').map((leg) => [leg.amountMinor, leg.tenderedMinor, leg.changeMinor]))
    .toEqual([[amountMinor, tenderedMinor, changeMinor]]);
}

describe('a key pressed on cash after the card method\'s Full balance', () => {
  it.each([
    ['D1', 'the drawn keypad', () => key('0')],
    ['D2', 'a physical keyboard', () => { fireEvent.keyDown(screen.getByTestId('tender-pane'), { key: '0' }); }],
  ])('%s: a digit on %s is added to the rounded amount on the line', (_row, _how, zero) => {
    start(102, { methods: nearest });
    chip();
    expectLine(102);
    pick('cash');
    expectLine(100);
    zero();
    expectTake(1000, [100, 1000, 900]);
    expect(sale.order.balanceDueMinor).toBe(0);
  });

  it('D3: a digit is added to the picked part on the line', () => {
    const lineId = start(1000, { units: 2 });
    chip();
    expectLine(1000);
    pickOneUnit(lineId);
    pick('cash');
    expectLine(500);
    key('0');
    expectTake(5000, [500, 5000, 4500]);
    expect(sale.order.balanceDueMinor).toBe(500);
  });

  it('D4: Backspace takes a digit off the amount on the line', () => {
    start(102, { methods: nearest });
    chip();
    pick('cash');
    expectLine(100);
    key('backspace');
    expectLine(10);
  });

  // 1.02 and 1.00 both lose a digit to 0.10; 9.98 would give 0.99, and the 10.00 on the line gives 1.00.
  it('D4b: Backspace takes a digit off the amount rounded up', () => {
    start(998, { methods: nearest });
    chip();
    expectLine(998);
    pick('cash');
    expectLine(1000);
    key('backspace');
    expectLine(100);
  });

  it('D5: Clear is a plain clear', () => {
    start(102, { methods: nearest });
    chip();
    pick('cash');
    key('clear');
    expectLine(0);
    key('5');
    expectTake(5, [5, 5, 0]);
  });

  it('D7: with no rounding the line already is the chip\'s amount', () => {
    start(102);
    chip();
    pick('cash');
    expectLine(102);
    key('0');
    expectTake(1020, [102, 1020, 918]);
  });

  it('D10: a digit is added to the amount rounded up', () => {
    start(103, { methods: nearest });
    chip();
    pick('cash');
    expectLine(105);
    key('0');
    expectTake(1050, [105, 1050, 945]);
    expect(sale.order.balanceDueMinor).toBe(0);
  });

  // The line only: what cash takes for a rest that rounds to nothing is #3183.
  it('D11: a digit starts from a rest that rounds to nothing', () => {
    start(2, { methods: nearest });
    chip();
    expectLine(2);
    pick('cash');
    expectLine(0);
    key('5');
    expectLine(5);
  });

  it('D12: beside a waiting card payment a digit is added to what is left to pay', () => {
    start(1000, { other: 600 });
    chip();
    pick('cash');
    expectLine(400);
    key('0');
    // The button counts the waiting 6.00 too, though 4.00 is stored: known and older (#3181 P1).
    expectTake(4000, [400, 4000, 3600], 1000);
  });
});

describe('a digit with no switch after the chip', () => {
  // The entry holds the percent and the line shows its money: 25 and 0.50. Backspace on 25 leaves 2 % = 0.04; on 50 it would leave 5 %.
  it('D13: in percent entry Backspace takes a digit off the percent, not off the money on the line', () => {
    start(200);
    press('tender-split-chip');
    press('tender-percent');
    press('tender-percent-25');
    expectLine(50);
    key('backspace');
    expect(tender.state.entryMinor).toBe(2);
    expectLine(4);
  });

  it('D6: on untouched cash it replaces the amount', () => {
    start(102, { methods: nearest });
    pick('cash');
    expectLine(100);
    key('5');
    expectTake(5, [5, 5, 0]);
  });

  it('D8: on the card method it is added to the chip\'s amount', () => {
    start(102);
    chip();
    expectLine(102);
    key('0');
    expectLine(1020);
  });

  it('D9: after cash\'s own Exact it is added to the notes', () => {
    start(102, { methods: nearest });
    press('tender-quick-exact');
    expectLine(100);
    key('0');
    expectTake(1000, [100, 1000, 900]);
  });
});

describe('the card method\'s Full balance taken in cash', () => {
  it('T1: beside an authorized card payment', () => {
    start(1000, { other: 600, status: 'authorized' });
    chip();
    pick('cash');
    expectTake(400, [400, 400, 0]);
  });

  it('T2: a rest rounded up', () => {
    start(103, { methods: nearest });
    chip();
    pick('cash');
    expectTake(105, [105, 105, 0]);
    expect(sale.order.balanceDueMinor).toBe(0);
  });

  it('T3: the waiting card payment is voided before Take', () => {
    start(1000, { other: 600 });
    chip();
    pick('cash');
    act(() => { expect(sale.voidTender(sale.order.payments[0].id)).toBe(true); });
    expectTake(400, [400, 400, 0]);
    expect(sale.order.balanceDueMinor).toBe(600);
  });

  it('T4: the waiting card payment is captured before Take', () => {
    start(1000, { other: 600 });
    chip();
    pick('cash');
    act(() => { expect(sale.setTenderStatus(sale.order.payments[0].id, 'captured')).toBe(true); });
    expectTake(400, [400, 400, 0]);
    expect(sale.order.balanceDueMinor).toBe(0);
  });

  it('T5: a picked part worth more than what is left beside the waiting card payment', () => {
    pickOneUnit(start(1000, { other: 600, units: 2 }));
    chip();
    pick('cash');
    expectTake(400, [400, 400, 0]);
  });
});
