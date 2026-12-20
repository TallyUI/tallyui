import * as React from 'react';
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '../i18n';
import { Cart } from '../sale/cart';
import { CheckoutTitle } from '../sale/checkout-title';
import { orderReference } from '../sale/order-reference';
import { renderedProp } from './fiber';
import { blue, sale, SaleHarness, traits } from './sale-harness';

// react-native-web atomizes className into hashed classes, so copy it to a data attribute.
vi.mock('react-native', async (importOriginal) => {
  const rn = await importOriginal<typeof import('react-native')>();
  const withClass = (Base: React.ElementType) =>
    React.forwardRef((props: { className?: string }, ref) => <Base ref={ref} {...props} dataSet={{ class: props.className }} />);
  return { ...rn, Text: withClass(rn.Text), View: withClass(rn.View) };
});

afterEach(cleanup);

const order = { id: 'order_0123456789abcdef', customer: null, createdAt: '2026-12-01T15:07:00' };
const now = new Date('2026-12-01T18:00:00');

describe('CheckoutTitle', () => {
  it('formats the date and time in the app language by default', () => {
    const created = new Date(order.createdAt);
    const now = new Date('2026-12-02T18:00:00');
    render(<I18nProvider locale="fr"><CheckoutTitle order={order} hour12={false} now={now} /></I18nProvider>);
    const text = screen.getByTestId('checkout-title').textContent;
    expect(text).toContain(created.toLocaleDateString('fr', { day: 'numeric', month: 'short' }));
    expect(text).toContain(created.toLocaleTimeString('fr', { hour: '2-digit', minute: '2-digit', hour12: false }));
  });

  it('uses an explicit locale until it is removed under the French provider', () => {
    const created = new Date(order.createdAt);
    const now = new Date('2026-12-02T18:00:00');
    const { rerender } = render(<CheckoutTitle order={order} locale="en-US" hour12={false} now={now} />, {
      wrapper: ({ children }) => <I18nProvider locale="fr">{children}</I18nProvider>,
    });
    const text = screen.getByTestId('checkout-title').textContent;
    expect(text).toContain(created.toLocaleDateString('en-US', { day: 'numeric', month: 'short' }));
    expect(text).toContain(created.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: false }));
    rerender(<CheckoutTitle order={order} hour12={false} now={now} />);
    expect(screen.getByTestId('checkout-title').textContent).toContain(created.toLocaleDateString('fr', { day: 'numeric', month: 'short' }));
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
    ['billing name', { addresses: { billing: { firstName: ' Jane ', lastName: 'Doe' }, shipping: { firstName: 'Sam' } } }, '89abcdef · Jane Doe · Today · 15:07'],
    ['shipping name', { addresses: { shipping: { firstName: 'Sam', lastName: 'Lee' } } }, '89abcdef · Sam Lee · Today · 15:07'],
    ['shipping name before billing email', { addresses: { billing: { email: 'jane@example.com' }, shipping: { firstName: 'Sam', lastName: 'Lee' } } }, '89abcdef · Sam Lee · Today · 15:07'],
    ['billing email', { addresses: { billing: { email: ' jane@example.com ' } } }, '89abcdef · jane@example.com · Today · 15:07'],
    ['blank billing name', { addresses: { billing: { firstName: ' ', lastName: '  ' } } }, '89abcdef · Guest · Today · 15:07'],
    ['billing before customer', { customer: { name: 'Alice' }, addresses: { billing: { firstName: 'Jane' } } }, '89abcdef · Jane · Today · 15:07'],
    ['shipping before customer', { customer: { name: 'Alice' }, addresses: { shipping: { firstName: 'Sam', lastName: 'Lee' } } }, '89abcdef · Sam Lee · Today · 15:07'],
    ['customer before billing email', { customer: { name: 'Alice' }, addresses: { billing: { email: 'jane@example.com' } } }, '89abcdef · Alice · Today · 15:07'],
    ['customer own billing before name', { customer: { name: 'Alice', billing: { firstName: 'Ada', lastName: 'King' } } }, '89abcdef · Ada King · Today · 15:07'],
    ['customer billing name', { customer: { name: '', billing: { firstName: 'Ada' } } }, '89abcdef · Ada · Today · 15:07'],
    ['previous day', { createdAt: '2026-11-30T09:05:00' }, '89abcdef · Guest · 30 Nov · 09:05'],
    ['store reference', { serverRefs: { displayId: '35898' } }, '89abcdef · #35898 · Guest · Today · 15:07'],
    ['empty customer name', { customer: { name: '' } }, '89abcdef · Guest · Today · 15:07'],
    ['invalid date', { createdAt: 'not a date' }, '89abcdef · Guest'],
  ] as const)('formats the %s', (_label, fields, expected) => {
    render(<CheckoutTitle order={{ ...order, ...fields }} locale="en-GB" hour12={false} now={now} />);
    expect(screen.getByTestId('checkout-title').textContent).toBe(expected);
  });

  it('bolds only the order reference (#1954)', () => {
    render(<CheckoutTitle order={order} locale="en-GB" hour12={false} now={now} />);
    const title = screen.getByTestId('checkout-title');
    expect(title.getAttribute('data-class')).not.toContain('font-semibold');
    const bold = Array.from(title.querySelectorAll('[data-class]')).filter((node) => node.getAttribute('data-class')?.includes('font-semibold'));
    expect(bold).toHaveLength(1);
    expect(bold[0]?.textContent).toBe(orderReference(order));
    expect(title.textContent).toBe('89abcdef · Guest · Today · 15:07');
  });

  it("sets v2's ink, body size, 44 px line and bottom rule", () => {
    render(<CheckoutTitle order={order} locale="en-GB" hour12={false} now={now} />);
    const title = screen.getByTestId('checkout-title');
    const bold = title.querySelectorAll('[data-class~="font-semibold"]');
    expect(bold).toHaveLength(1);
    for (const run of Array.from(title.querySelectorAll('[data-class]'))) {
      const classes = run.getAttribute('data-class')?.split(/\s+/u);
      expect(classes).toContain('text-base');
      expect(classes).not.toContain('text-sm');
      expect(classes).toContain(run === bold[0] ? 'text-foreground' : 'text-muted-foreground');
    }
    const line = title.parentElement;
    expect(line?.getAttribute('data-class')?.split(/\s+/u)).toEqual(expect.arrayContaining(['min-h-11', 'justify-center']));
    const row = line?.parentElement?.getAttribute('data-class')?.split(/\s+/u);
    expect(row).toEqual(expect.arrayContaining(['border-b', 'border-border', 'px-2', 'py-2']));
    expect(row).not.toContain('px-3');
  });

  it('names the heading with its whole line', () => {
    const customer = { name: 'Bartholomew Fitzgerald-Vanderbilt of Upper Snodsbury' };
    render(<CheckoutTitle order={{ ...order, serverRefs: { displayId: '35898' }, customer }} locale="en-GB" hour12={false} now={now} />);
    const name = '89abcdef · #35898 · Bartholomew Fitzgerald-Vanderbilt of Upper Snodsbury · Today · 15:07';
    const title = screen.getByRole('heading', { level: 2, name });
    expect(title).toBe(screen.getByTestId('checkout-title'));
    expect(title.getAttribute('aria-label')).toBe(name);
    expect(title.textContent).toBe(name);
  });

  it('lays the line out as one row where only the customer name shrinks, as v2', () => {
    render(<CheckoutTitle order={order} locale="en-GB" hour12={false} now={now} />);
    const title = screen.getByTestId('checkout-title');
    expect(title.getAttribute('data-class')?.split(/\s+/u)).toEqual(expect.arrayContaining(['flex-row', 'min-w-0']));
    const customer = screen.getByTestId('checkout-title-customer');
    const classes = customer.getAttribute('data-class')?.split(/\s+/u);
    expect(renderedProp(customer, 'numberOfLines', { skipHost: true })).toBe(1);
    expect(classes).toEqual(expect.arrayContaining(['min-w-0', 'shrink']));
    expect(classes).not.toContain('shrink-0');
    for (const run of Array.from(title.querySelectorAll('[data-class]'))) {
      if (run === customer) continue;
      expect(run.getAttribute('data-class')?.split(/\s+/u)).toContain('shrink-0');
      expect(renderedProp(run, 'numberOfLines', { skipHost: true })).toBeUndefined();
    }
  });

  it('keeps the separator spaces outside the truncating name', () => {
    render(<CheckoutTitle order={order} locale="en-GB" hour12={false} now={now} />);
    const customer = screen.getByTestId('checkout-title-customer');
    expect(customer.textContent).toBe('Guest');
    expect(customer.nextElementSibling?.textContent).toBe(' · Today · 15:07');
  });

  it('drops the date and time run when the date is invalid', () => {
    render(<CheckoutTitle order={{ ...order, createdAt: 'not a date' }} locale="en-GB" hour12={false} now={now} />);
    const title = screen.getByTestId('checkout-title');
    expect(title.querySelectorAll('[data-class]')).toHaveLength(3);
    expect(title.textContent).toBe('89abcdef · Guest');
  });
});

describe('Cart checkoutTitle', () => {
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

  it('shows the guest billing name during tender', () => {
    render(<SaleHarness>{(sale) => <Cart sale={sale} checkoutTitle />}</SaleHarness>);
    act(() => sale.add(blue, traits));
    act(() => { expect(sale.setAddresses({ firstName: 'Jane', lastName: 'Doe' }, undefined)).toBe(true); });
    act(() => sale.startTender('cash'));
    const text = screen.getByTestId('cart-checkout-title').textContent;
    expect(text?.startsWith(`${orderReference(sale.order)} · Jane Doe · `)).toBe(true);
  });

  it('shows the billing name before the customer name during tender', () => {
    render(<SaleHarness>{(sale) => <Cart sale={sale} checkoutTitle />}</SaleHarness>);
    act(() => sale.add(blue, traits));
    act(() => sale.setCustomer({ id: 'c1', name: 'Alice' }));
    act(() => { expect(sale.setAddresses({ firstName: 'Jane', lastName: 'Doe' }, undefined)).toBe(true); });
    act(() => sale.startTender('cash'));
    const text = screen.getByTestId('cart-checkout-title').textContent;
    expect(text?.startsWith(`${orderReference(sale.order)} · Jane Doe · `)).toBe(true);
  });

  it('omits the heading before tender even when enabled', () => {
    render(<SaleHarness>{(sale) => <Cart sale={sale} checkoutTitle />}</SaleHarness>);
    act(() => sale.add(blue, traits));
    expect(screen.queryByTestId('cart-checkout-title')).toBeNull();
  });
});
