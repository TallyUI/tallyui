import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { Cart } from '../sale/cart';
import { CheckoutTitle } from '../sale/checkout-title';
import { orderReference } from '../sale/order-reference';
import { blue, sale, SaleHarness, traits } from './sale-harness';

afterEach(cleanup);

const order = { id: 'order_0123456789abcdef', customer: null, createdAt: '2026-12-01T15:07:00' };
const now = new Date('2026-12-01T18:00:00');

describe('CheckoutTitle', () => {
  it('shows a line skeleton instead of the heading while saving without a store number', () => {
    render(<CheckoutTitle order={order} saving now={now} />);
    expect(screen.getByTestId('checkout-title-skeleton')).not.toBeNull();
    expect(screen.queryByTestId('checkout-title')).toBeNull();
  });

  it('keeps the heading while saving once the store number is known', () => {
    render(<CheckoutTitle order={{ ...order, serverRefs: { displayId: '35898' } }} saving locale="en-GB" hour12={false} now={now} />);
    expect(screen.getByTestId('checkout-title').textContent).toContain('35898');
    expect(screen.queryByTestId('checkout-title-skeleton')).toBeNull();
  });

  it('shows no skeleton when not saving', () => {
    render(<CheckoutTitle order={order} now={now} />);
    expect(screen.getByTestId('checkout-title')).not.toBeNull();
    expect(screen.queryByTestId('checkout-title-skeleton')).toBeNull();
  });

  it('heads the checkout with the guest order reference and local time', () => {
    render(<CheckoutTitle order={order} locale="en-GB" hour12={false} now={now} />);
    const title = screen.getByTestId('checkout-title');
    expect(title.textContent).toBe('89abcdef · Guest · Today · 15:07');
    expect(title).toBe(screen.getByRole('heading', { level: 2 }));
  });

  it('formats the time on a 12-hour clock', () => {
    render(<CheckoutTitle order={order} locale="en-US" hour12 now={now} />);
    expect(screen.getByTestId('checkout-title').textContent).toMatch(/^89abcdef · Guest · Today · 03:07\sPM$/u);
  });

  it('lets hour12 override the locale clock', () => {
    render(<CheckoutTitle order={order} locale="en-US" hour12={false} now={now} />);
    expect(screen.getByTestId('checkout-title').textContent).toBe('89abcdef · Guest · Today · 15:07');
  });

  it.each([
    ['named customer', { customer: { name: 'Ada Lovelace' } }, '89abcdef · Ada Lovelace · Today · 15:07'],
    ['previous day', { createdAt: '2026-11-30T09:05:00' }, '89abcdef · Guest · 30 Nov · 09:05'],
    ['store reference', { serverRefs: { displayId: '35898' } }, '89abcdef · #35898 · Guest · Today · 15:07'],
    ['empty customer name', { customer: { name: '' } }, '89abcdef · Guest · Today · 15:07'],
    ['invalid date', { createdAt: 'not a date' }, '89abcdef · Guest'],
  ] as const)('formats the %s', (_label, fields, expected) => {
    render(<CheckoutTitle order={{ ...order, ...fields }} locale="en-GB" hour12={false} now={now} />);
    expect(screen.getByTestId('checkout-title').textContent).toBe(expected);
  });
});

describe('Cart checkoutTitle', () => {
  it('passes the sale\'s saving state to the heading', () => {
    render(<SaleHarness>{(s) => <Cart sale={{ ...s, saving: true }} checkoutTitle />}</SaleHarness>);
    act(() => sale.add(blue, traits));
    act(() => sale.startTender('cash'));
    expect(screen.getByTestId('cart-checkout-title-skeleton')).not.toBeNull();
    expect(screen.queryByTestId('cart-checkout-title')).toBeNull();
  });

  it('omits the heading by default during tender', () => {
    render(<SaleHarness>{(sale) => <Cart sale={sale} />}</SaleHarness>);
    act(() => sale.add(blue, traits));
    act(() => sale.startTender('cash'));
    expect(sale.stage.kind).toBe('tender');
    expect(screen.queryByTestId('cart-checkout-title')).toBeNull();
  });

  it('shows the order heading when enabled during tender', () => {
    render(<SaleHarness>{(sale) => <Cart sale={sale} checkoutTitle />}</SaleHarness>);
    act(() => sale.add(blue, traits));
    act(() => sale.startTender('cash'));
    const text = screen.getByTestId('cart-checkout-title').textContent;
    expect(text?.startsWith(`${orderReference(sale.order)} · Guest · `)).toBe(true);
  });

  it('omits the heading before tender even when enabled', () => {
    render(<SaleHarness>{(sale) => <Cart sale={sale} checkoutTitle />}</SaleHarness>);
    act(() => sale.add(blue, traits));
    expect(screen.queryByTestId('cart-checkout-title')).toBeNull();
  });
});
