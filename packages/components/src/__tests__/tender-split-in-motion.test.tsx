import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { formatMoney, paymentMethodOf, type PaymentMethodDescriptor, type PaymentRounding, type ServerCapabilities } from '@tallyui/core';
import { Tender } from '../sale/tender';
import { useTender } from '../sale/use-tender';
import { blue, click, pricing, SaleHarness, sale, traits } from './sale-harness';

afterEach(() => cleanup());

const settings = { ...pricing, taxRatesPpm: { default: 0 } };
const money = (amount: number) => formatMoney({ amount, currency: 'EUR' }) ?? '';
const text = (testID: string) => screen.getByTestId(testID).textContent;
const press = (label: string) => fireEvent.click(within(screen.getByTestId('tender-keypad')).getByLabelText(label));
const chip = () => screen.getByTestId('tender-split-chip');
function start(priceMinor: number, method: 'cash' | 'external' = 'cash') {
  render(<SaleHarness settings={settings}>{(sale) => <Tender sale={sale} />}</SaleHarness>);
  act(() => sale.add(blue, traits));
  act(() => sale.setUnitPrice(sale.order.lineItems[0].id, priceMinor));
  act(() => sale.startTender(method));
}

const cash = paymentMethodOf('cash');
const card = paymentMethodOf('external');
const nearest: PaymentRounding = { incrementMinor: 10, mode: 'nearest' };
const rounding = (rule: PaymentRounding): PaymentMethodDescriptor[] => [{ ...cash, defaults: { ...cash.defaults, rounding: rule } }, card];
const carries: ServerCapabilities = { orderCreate: 12, cashRounding: true };
function SharedTender({ methods }: { methods: PaymentMethodDescriptor[] }) {
  const tender = useTender(sale, methods);
  return <Tender sale={sale} tender={tender} methods={methods} />;
}
function startCustom(priceMinor: number, methods: PaymentMethodDescriptor[], capabilities: ServerCapabilities) {
  render(<SaleHarness capabilities={capabilities}>{() => <SharedTender methods={methods} />}</SaleHarness>);
  act(() => { expect(sale.addCustomLine({ name: 'Item', priceMinor, taxStatus: 'none' })).toMatchObject({ id: expect.any(String) }); });
  act(() => sale.startTender('cash'));
}

describe('Tender split with a leg in motion', () => {
  it('S1 previews the rest after the pending leg and the typed payment', () => {
    start(3125);
    act(() => { sale.addTender({ method: 'external', amountMinor: 1000, status: 'pending' }); });
    for (const key of ['Clear', '1', '0', '0', '0']) press(key);
    fireEvent.click(chip());
    expect(text('tender-split-heading')).toBe(`After this payment · ${money(1125)}`);
    expect(text('tender-split-even-2')).toBe(`2 ways${money(563)} each`);
  });

  it('S2 previews, pre-types and takes an equal share of the available balance', () => {
    start(3125);
    act(() => { sale.addTender({ method: 'external', amountMinor: 1000, status: 'pending' }); });
    fireEvent.click(chip());
    expect(text('tender-split-even-2')).toBe(`2 ways${money(1063)} each`);
    fireEvent.click(screen.getByTestId('tender-split-even-2'));
    expect(text('tender-entry-amount')).toBe(money(1063));
    click(`Take ${money(1063)} in Cash`);
    expect(sale.order.payments.at(-1)).toMatchObject({ method: 'cash', amountMinor: 1063 });
  });

  it('S3 counts a new pending leg as the first payment in an existing plan', () => {
    start(3125);
    fireEvent.click(chip());
    fireEvent.click(screen.getByTestId('tender-split-even-2'));
    expect(text('tender-entry-amount')).toBe(money(1563));
    act(() => { sale.addTender({ method: 'external', amountMinor: 1563, status: 'pending' }); });
    expect(text('tender-plan')).toBe('2 of 2');
    expect(text('tender-entry-amount')).toBe(money(1562));
    expect(within(screen.getByTestId('tender-quick')).getAllByRole('button').at(-1)!.textContent).toBe(`Exact ${money(1562)}`);
    click(`Take ${money(1562)} in Cash`);
    expect(sale.order.payments.at(-1)).toMatchObject({ method: 'cash', amountMinor: 1562 });
  });

  it('S4 keeps the second share unchanged when the pending leg captures', () => {
    start(3125);
    fireEvent.click(chip());
    fireEvent.click(screen.getByTestId('tender-split-even-2'));
    act(() => { sale.addTender({ method: 'external', amountMinor: 1563, status: 'pending' }); });
    expect(text('tender-plan')).toBe('2 of 2');
    expect(text('tender-entry-amount')).toBe(money(1562));
    const paymentId = sale.order.payments.at(-1)!.id;
    act(() => { expect(sale.setTenderStatus(paymentId, 'captured')).toBe(true); });
    expect(text('tender-plan')).toBe('2 of 2');
    expect(text('tender-entry-amount')).toBe(money(1562));
  });

  it('S5 restores the first share when the pending leg fails', () => {
    start(3125);
    fireEvent.click(chip());
    fireEvent.click(screen.getByTestId('tender-split-even-2'));
    act(() => { sale.addTender({ method: 'external', amountMinor: 1563, status: 'pending' }); });
    expect(text('tender-plan')).toBe('2 of 2');
    expect(text('tender-entry-amount')).toBe(money(1562));
    const paymentId = sale.order.payments.at(-1)!.id;
    act(() => { expect(sale.setTenderStatus(paymentId, 'failed')).toBe(true); });
    expect(text('tender-plan')).toBe('1 of 2');
    expect(text('tender-entry-amount')).toBe(money(1563));
  });

  it('S6 takes a fixed cash payment before splitting the available rest three ways', () => {
    start(3125);
    act(() => { sale.addTender({ method: 'external', amountMinor: 1000, status: 'pending' }); });
    for (const key of ['Clear', '5', '0', '0']) press(key);
    fireEvent.click(chip());
    expect(text('tender-split-heading')).toBe(`After this payment · ${money(1625)}`);
    expect(text('tender-split-even-3')).toBe(`3 ways${money(542)} each`);
    fireEvent.click(screen.getByTestId('tender-split-even-3'));
    expect(text('tender-plan')).toBe('1 of 4');
    expect(text('tender-entry-amount')).toBe(money(500));
    click(`Take ${money(500)} in Cash`);
    expect(sale.order.payments.at(-1)).toMatchObject({ method: 'cash', amountMinor: 500 });
    expect(text('tender-entry-amount')).toBe(money(542));
  });

  it('S7 deactivates the plan and disables Take when the whole balance is in motion', () => {
    start(3125);
    fireEvent.click(chip());
    fireEvent.click(screen.getByTestId('tender-split-even-2'));
    expect(text('tender-plan')).toBe('1 of 2');
    act(() => { sale.addTender({ method: 'external', amountMinor: 3125, status: 'pending' }); });
    expect(screen.queryByTestId('tender-plan')).toBeNull();
    expect(screen.getByTestId('tender-take').getAttribute('aria-disabled')).toBe('true');
  });

  it('S8 pre-types the unrounded cash share while a leg is in motion', () => {
    startCustom(3122, rounding(nearest), carries);
    act(() => { sale.addTender({ method: 'external', amountMinor: 1000, status: 'pending' }); });
    fireEvent.click(chip());
    fireEvent.click(screen.getByTestId('tender-split-even-2'));
    expect(text('tender-entry-amount')).toBe(money(1061));
    expect(sale.order.cashRoundings ?? []).toEqual([]);
  });

  it('S9 a typed amount above what can be paid now is not a part payment', () => {
    start(3125);
    act(() => { sale.addTender({ method: 'external', amountMinor: 1000, status: 'pending' }); });
    for (const key of ['Clear', '2', '5', '0', '0']) press(key);
    expect(text('tender-entry-amount')).toBe(money(2500));
    fireEvent.click(chip());
    expect(text('tender-split-heading')).toBe('Split the rest');
    expect(text('tender-split-even-2')).toBe(`2 ways${money(1063)} each`);
    fireEvent.click(screen.getByTestId('tender-split-even-2'));
    expect(text('tender-plan')).toBe('1 of 2');
  });

  it('S10 once every share is taken, a leg in motion leaves untouched cash at what can be paid now, as with no plan', () => {
    start(3125);
    fireEvent.click(chip());
    fireEvent.click(screen.getByTestId('tender-split-even-2'));
    click(`Take ${money(1563)} in Cash`);
    expect(text('tender-plan')).toBe('2 of 2');
    expect(text('tender-entry-amount')).toBe(money(1562));
    act(() => { sale.addTender({ method: 'external', amountMinor: 1000, status: 'pending' }); });
    expect(screen.queryByTestId('tender-plan')).toBeNull();
    expect(text('tender-entry-amount')).toBe(money(562));
  });
});
