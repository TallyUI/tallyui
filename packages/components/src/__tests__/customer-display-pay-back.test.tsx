import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { formatMoney } from '@tallyui/core';
import { buildReceiptData, createOrderBuilder, createSaleDisplayPublisher, displayCart, finalizeOrder, type DisplayConfig, type ReceiptData } from '@tallyui/pos';
import { CustomerDisplayScreen } from '../sale/customer-display-screen';

afterEach(cleanup);
const config: DisplayConfig = {
  contract: '1.0', display: { id: 'display', name: 'Display' }, store: { id: 'store', name: 'Shop', currency: 'EUR', locale: 'en-US' },
  presentation_hints: {}, i18n: {}, idle: { afterCompleteMs: 8000 },
};
const builder = createOrderBuilder({ currency: 'EUR', taxContext: { pricesIncludeTax: false, getTaxRatePpm: () => 0 } });
builder.addLine({ productId: 'tea', name: 'Tea', unitPrice: { currency: 'EUR', amount: 600 } });
const receipt = buildReceiptData(builder.getSnapshot(), { storeName: 'Shop' });
const money = (amount: number) => formatMoney({ currency: 'EUR', amount }, 'en-US');
const cash = (amountMinor: number) => ({ method: 'cash', kind: 'cash_returned' as const, amountMinor });
const card = { method: 'external', kind: 'terminal_refund_owed' as const, amountMinor: 200 };

function show(state: 'cart' | 'started' | 'complete', fields: Partial<ReceiptData>, i18n = config.i18n) {
  const cart = displayCart({ ...receipt, ...fields });
  const view = state === 'cart' ? { screen: 'cart', cart } as const : { screen: 'payment', cart, payment: { state } } as const;
  render(<CustomerDisplayScreen state={{ config: { ...config, i18n }, view }} />);
  return screen.getByTestId(`customer-display-${view.screen}`).textContent!;
}
const line = (index: number) => screen.getByTestId(`customer-display-paid-back-${index}`).textContent;

it('D1: shows only tendered change before the cash returned', () => {
  const text = show('complete', { changeDueMinor: 200, paidBack: [cash(300)] });
  expect(line(0)).toBe(`Cash returned ${money(300)}`);
  expect(text).toContain(`Change ${money(200)}${line(0)}`);
  expect(text).not.toContain('Refund due');
});

it.each(['complete', 'started', 'cart'] as const)('D2: shows each cut once on %s', (state) => {
  const text = show(state, { paidBack: [cash(300), { ...card, methodTitle: 'Card' }], refundDueMinor: 200 });
  const space = state === 'complete' ? ' ' : '';
  expect(line(0)).toBe(`Cash returned${space}${money(300)}`);
  expect(line(1)).toBe(`Refund owed to Card${space}${money(200)}`);
  expect(text).toContain(`${line(0)}${line(1)}`);
  expect(text).not.toMatch(/Change|Refund due/);
});

it('D3: names an untitled method generically', () => {
  show('complete', { paidBack: [cash(300), card], refundDueMinor: 200 });
  expect(line(1)).toBe(`Refund owed to this payment method ${money(200)}`);
});

it('D4: renders two cash cuts in receipt order', () => {
  const text = show('complete', { paidBack: [cash(200), cash(300)] });
  expect(line(0)).toBe(`Cash returned ${money(200)}`);
  expect(line(1)).toBe(`Cash returned ${money(300)}`);
  expect(text).toContain(`${line(0)}${line(1)}`);
});

it('D5: a locked store payment still shows Refund due', () => {
  expect(show('complete', { refundDueMinor: 200 })).toContain(`Refund due ${money(200)}`);
  expect(screen.queryByTestId('customer-display-paid-back-0')).toBeNull();
});

it('D6: ordinary overpayment still shows Change', () => {
  expect(show('complete', { changeDueMinor: 100 })).toContain(`Change ${money(100)}`);
  expect(screen.queryByTestId('customer-display-paid-back-0')).toBeNull();
});

it('D9: the cart shows the cash return after the total', () => {
  const text = show('cart', { changeDueMinor: 200, paidBack: [cash(300)] });
  expect(line(0)).toBe(`Cash returned${money(300)}`);
  expect(text).toContain(`Total${money(600)}${line(0)}`);
  expect(text).not.toContain('Refund due');
});

it('uses the display configuration for both labels and the fallback method', () => {
  show('complete', { paidBack: [cash(300), card] }, { cash_returned: 'Cash back', refund_owed: 'Return to {method}', refund_owed_method_fallback: 'your card' });
  expect(line(0)).toBe(`Cash back ${money(300)}`);
  expect(line(1)).toBe(`Return to your card ${money(200)}`);
});

it('a total_mismatch sale that comes back cheaper shows the cash return, before and after it completes (#3215)', () => {
  const sale = createOrderBuilder({ currency: 'EUR', taxContext: { pricesIncludeTax: false, getTaxRatePpm: () => 0 } });
  sale.addLine({ productId: 'tea', name: 'Tea', unitPrice: { currency: 'EUR', amount: 600 } });
  sale.addPayment({ method: 'cash', amountMinor: 900, sessionId: 's-1', reopened: true });
  const order = sale.getSnapshot(), posOrder = finalizeOrder(order), shown: ReceiptData[] = [];
  for (const stage of [{ kind: 'tender', method: 'cash' }, { kind: 'receipt', order, posOrder }] as const) {
    createSaleDisplayPublisher({ showCart() {}, showPayment: (data) => shown.push(data), close() {} }, { receipt: { storeName: 'Shop' } }).update({ order, stage });
  }
  expect(shown).toHaveLength(2);
  for (const receiptData of shown) {
    expect(show('complete', receiptData)).not.toMatch(/Change|Refund due/);
    expect(line(0)).toBe(`Cash returned ${money(300)}`);
    cleanup();
  }
});
