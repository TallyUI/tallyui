import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AccessibilityInfo, Animated, Text } from 'react-native';
import { formatMoney } from '@tallyui/core';
import { SALE_SAVING, SPLIT_FIXED_DISCOUNT } from '@tallyui/pos';
import { PortalHost } from '@tallyui/primitives';
import { Cart } from '../sale/cart';
import { I18nProvider } from '../i18n';
import { renderedClassName, renderedClasses } from './fiber';
import { blue, click, discount, pricing, SaleHarness, sale, totals, traits } from './sale-harness';

const innerHeight = window.innerHeight;
function setInnerHeight(value: number) {
  Object.defineProperty(window, 'innerHeight', { configurable: true, writable: true, value });
}

// jsdom has no window size; the Cart sees a tablet so its Price column shows, unless a test sets a phone.
const tablet = { width: 1024, height: 768, scale: 1, fontScale: 1 };
let dimensions = tablet;
vi.mock('react-native', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react-native')>()),
  useWindowDimensions: () => dimensions,
}));

const NAME_LABEL = { Fee: 'Fee Name', Shipping: 'Shipping Method Title', 'Custom item': 'Name' } as const;
const money = (amount: number) => formatMoney({ amount, currency: 'EUR' })!;
// The line's Price action, not the Price column head.
const notHead = { ignore: '[role="columnheader"] *' };
// A cart line's row: the name's cell, then its row.
const row = (name: string) => screen.getByText(name).parentElement!.parentElement!;

afterEach(() => { cleanup(); dimensions = tablet; });
afterEach(() => setInnerHeight(innerHeight));

describe('Cart', () => {
  it('C1: a 10% line discount strikes the original above Total and names the strip button with the total alone', () => {
    render(<SaleHarness capabilities={{ orderCreate: 5 }}>{(sale) => <Cart sale={sale} />}</SaleHarness>);
    act(() => sale.add(blue, traits));
    act(() => { expect(sale.applyDiscount(sale.order.lineItems[0].id, { type: 'percentage', value: 10 })).toBeNull(); });
    const button = screen.getByTestId('cart-line-total');
    const original = within(button).getByTestId('cart-line-original-total');
    expect(original.textContent).toBe(money(1250));
    expect(original.style.textDecoration).toContain('line-through');
    expect(button.textContent).toBe(money(1250) + money(1125));
    expect(screen.getByRole('button', { name: `Shirt, ${money(1125)}, actions` })).toBe(button);
  });

  it('C2: the second line has no struck total when only the first is discounted', () => {
    render(<SaleHarness capabilities={{ orderCreate: 5 }}>{(sale) => <Cart sale={sale} />}</SaleHarness>);
    act(() => { sale.add(blue, traits); sale.addCustomLine({ name: 'Alteration', priceMinor: 500 }); });
    act(() => { expect(sale.applyDiscount(sale.order.lineItems[0].id, { type: 'percentage', value: 10 })).toBeNull(); });
    const second = within(row('Alteration'));
    expect(second.queryByTestId('cart-line-original-total')).toBeNull();
    expect(second.getByTestId('cart-line-total').textContent).toBe(money(500));
  });

  it('C3: the saved Total On Sale setting hides the original on a discounted line', () => {
    render(<SaleHarness capabilities={{ orderCreate: 5 }}>{(sale) => <Cart sale={sale} columns={{ total: { onSale: false } }} />}</SaleHarness>);
    act(() => sale.add(blue, traits));
    act(() => { expect(sale.applyDiscount(sale.order.lineItems[0].id, { type: 'percentage', value: 10 })).toBeNull(); });
    expect(screen.queryByTestId('cart-line-original-total')).toBeNull();
    expect(screen.getByTestId('cart-line-total').textContent).toBe(money(1125));
  });

  it('every Total is named with the amount its cell shows', async () => {
    render(<SaleHarness capabilities={{ orderCreate: 5 }}>{(sale) => <Cart sale={sale} />}</SaleHarness>);
    act(() => { sale.add(blue, traits); sale.add(blue, traits); });
    await act(async () => {
      sale.applyDiscount(sale.order.lineItems[0].id, { type: 'fixed', value: 50 });
      sale.addFee({ name: 'Service', amountMinor: 120 });
      sale.addFee({ name: 'Service', amountMinor: 240 });
      sale.addShipping({ name: 'Delivery', amountMinor: 360 });
    });
    const buttons = screen.getAllByTestId('cart-line-total');
    expect(buttons).toHaveLength(4);
    ['Shirt', 'Service', 'Service', 'Delivery'].forEach((name, index) => {
      const button = buttons[index]!;
      expect(button.getAttribute('aria-label')).toBe(`${name}, ${index === 0 ? money(2450) : button.textContent}, actions`);
    });
    expect(buttons[1]!.getAttribute('aria-label')).not.toBe(buttons[2]!.getAttribute('aria-label'));
  });

  it('omits the line total from button names when the Total column is hidden', async () => {
    render(<SaleHarness>{(sale) => <Cart sale={sale} columns={{ total: { show: false } }} />}</SaleHarness>);
    await act(async () => { sale.add(blue, traits); sale.add(blue, traits); });
    expect(sale.order.lineItems[0].quantity).toBe(2);
    expect(screen.getByRole('button', { name: 'Shirt, actions' }).textContent).toBe(money(1250));
    expect(screen.queryByRole('button', { name: (name) => name.includes(money(2500)) })).toBeNull();
  });

  it('names a percent fee without its amount when the Total column is hidden', async () => {
    render(<SaleHarness capabilities={{ orderCreate: 5 }}>{(sale) => <Cart sale={sale} columns={{ total: { show: false } }} />}</SaleHarness>);
    act(() => sale.add(blue, traits));
    await act(async () => { sale.addFee({ name: 'Service', amountMinor: 0, percent: 10 }); });
    expect(screen.getByRole('button', { name: 'Service, actions' }).textContent).toBe('10%');
  });

  it('closes the open product strip when the lines scroll vertically', () => {
    render(<SaleHarness>{(sale) => <Cart sale={sale} />}</SaleHarness>);
    act(() => sale.add(blue, traits));
    const total = screen.getByRole('button', { name: /^Shirt, .+, actions$/ });
    fireEvent.click(total);
    expect(total.getAttribute('aria-expanded')).toBe('true');
    const lines = screen.getByTestId('cart-footer').parentElement!.previousElementSibling!;
    fireEvent.scroll(lines, { target: { scrollTop: 40 } });
    expect(total.getAttribute('aria-expanded')).toBe('false');
  });

  it.each([undefined, 1, 2, 3, 4])('hides Add charge below orderCreate 5 (%s)', (orderCreate) => {
    render(<SaleHarness capabilities={orderCreate === undefined ? undefined : { orderCreate }}>{(sale) => <Cart sale={sale} />}</SaleHarness>);
    expect(screen.queryByRole('button', { name: 'Add charge' })).toBeNull();
    act(() => sale.add(blue, traits));
    expect(screen.queryByRole('button', { name: 'Add charge' })).toBeNull();
  });

  it.each([false, true])('adds each kind, shows display amounts and totals, and removes charges (inclusive: %s)', { timeout: 20_000 }, (inclusive) => {
    render(<SaleHarness settings={{ ...pricing, pricesIncludeTax: inclusive }} capabilities={{ orderCreate: 5 }}>
      {(sale) => <Cart sale={sale} />}</SaleHarness>);
    expect(screen.getByRole('button', { name: 'Add charge' })).toBeTruthy();
    act(() => sale.add(blue, traits));
    const before = totals(sale.order);
    for (const [kind, name, amount] of [['Fee', 'Bag', '1.20'], ['Shipping', 'Delivery', '2.40'], ['Custom item', 'Alteration', '3.60']] as const) {
      click('Add charge');
      click(kind);
      fireEvent.change(screen.getByRole('textbox', { name: NAME_LABEL[kind] }), { target: { value: name } });
      fireEvent.change(screen.getByRole('textbox', { name: 'Amount' }), { target: { value: amount } });
      click('Add to Cart');
      expect(screen.queryByTestId('charge-form')).toBeNull();
    }
    expect(sale.order.fees).toMatchObject([{ name: 'Bag', amountMinor: 120 }]);
    expect(sale.order.shipping).toMatchObject([{ name: 'Delivery', amountMinor: 240 }]);
    expect(sale.order.lineItems[1]).toMatchObject({ name: 'Alteration', unitPriceMinor: 360, quantity: 1, custom: true });
    const fee = screen.getByTestId('cart-fee-0');
    const shipping = screen.getByTestId('cart-shipping-0');
    expect(within(fee).getByText('Bag')).toBeTruthy();
    expect(within(fee).getByTestId('cart-charge-price').textContent).toBe(money(sale.order.fees![0].amountMinor));
    expect(within(fee).getByTestId('cart-charge-total').textContent).toBe(money(sale.order.display.fees![0].amountMinor));
    expect(within(shipping).getByText('Delivery')).toBeTruthy();
    expect(within(shipping).getByTestId('cart-charge-price').textContent).toBe(money(sale.order.shipping![0].amountMinor));
    expect(within(shipping).getByTestId('cart-charge-total').textContent).toBe(money(sale.order.display.shipping![0].amountMinor));
    expect(within(row('Alteration')).getAllByText(money(360))).toHaveLength(2);
    expect(screen.getByText('Alteration').compareDocumentPosition(fee) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(fee.compareDocumentPosition(shipping) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const footer = within(screen.getByTestId('cart-footer'));
    expect(within(footer.getByText('Subtotal').parentElement!).getByText(money(sale.order.display.subtotalMinor))).toBeTruthy();
    const taxRow = within(footer.getByTestId('cart-total-tax-0'));
    expect(taxRow.getByText('Tax 25%')).toBeTruthy();
    expect(taxRow.getByText(inclusive ? 'Including tax' : 'Excluding tax')).toBeTruthy();
    expect(taxRow.getByText(money(sale.order.display.taxMinor))).toBeTruthy();
    expect(within(footer.getByText('Total').parentElement!).getByText(money(sale.order.display.totalMinor))).toBeTruthy();
    expect(within(footer.getByTestId('cart-total-fees')).getByText(money(sale.order.display.fees![0].amountMinor))).toBeTruthy();
    expect(within(footer.getByTestId('cart-total-shipping')).getByText(money(sale.order.display.shipping![0].amountMinor))).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /^Bag, .+, actions$/ }));
    click('Remove Bag');
    expect(screen.queryByTestId('cart-fee-0')).toBeNull();
    expect(sale.order.fees ?? []).toEqual([]);
    expect(footer.queryByTestId('cart-total-fees')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /^Delivery, .+, actions$/ }));
    click('Remove Delivery');
    expect(screen.queryByTestId('cart-shipping-0')).toBeNull();
    expect(sale.order.shipping ?? []).toEqual([]);
    expect(footer.queryByTestId('cart-total-shipping')).toBeNull();
    click('Remove Alteration');
    expect(totals(sale.order)).toEqual(before);
    expect(within(footer.getByText('Total').parentElement!).getByText(money(sale.order.display.totalMinor))).toBeTruthy();
  });

  it("draws each charge in the cart's columns, after the lines", { timeout: 20_000 }, () => {
    render(<SaleHarness capabilities={{ orderCreate: 5 }}>{(sale) => <Cart sale={sale} />}</SaleHarness>);
    act(() => sale.add(blue, traits));
    for (const [kind, name, amount] of [['Fee', 'Bag', '1.20'], ['Shipping', 'Delivery', '2.40']] as const) {
      click('Add charge');
      click(kind);
      fireEvent.change(screen.getByRole('textbox', { name: NAME_LABEL[kind] }), { target: { value: name } });
      fireEvent.change(screen.getByRole('textbox', { name: 'Amount' }), { target: { value: amount } });
      click('Add to Cart');
    }
    const fee = screen.getByTestId('cart-fee-0');
    const shipping = screen.getByTestId('cart-shipping-0');
    for (const charge of [fee, shipping]) {
      const chargeRow = within(charge).getByTestId('cart-charge-line');
      expect(chargeRow.children).toHaveLength(screen.getAllByRole('columnheader').length);
      expect(chargeRow.firstElementChild!.textContent).toBe('');
    }
    expect(screen.getByText('Shirt').compareDocumentPosition(fee) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(fee.compareDocumentPosition(shipping) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("edits a fee and a shipping charge from the row's strip", { timeout: 20_000 }, () => {
    render(<SaleHarness capabilities={{ orderCreate: 5 }}>{(sale) => <Cart sale={sale} />}</SaleHarness>);
    act(() => sale.add(blue, traits));
    for (const [kind, name, amount] of [['Fee', 'Bag', '1.20'], ['Shipping', 'Delivery', '2.40']] as const) {
      click('Add charge');
      click(kind);
      fireEvent.change(screen.getByRole('textbox', { name: NAME_LABEL[kind] }), { target: { value: name } });
      fireEvent.change(screen.getByRole('textbox', { name: 'Amount' }), { target: { value: amount } });
      click('Add to Cart');
    }
    fireEvent.click(screen.getByRole('button', { name: /^Bag, .+, actions$/ }));
    click('Edit Bag');
    const feeForm = within(screen.getByRole('group', { name: 'Edit Bag' }));
    expect(feeForm.getByRole<HTMLInputElement>('textbox', { name: 'Fee Name' }).value).toBe('Bag');
    expect(feeForm.getByRole<HTMLInputElement>('textbox', { name: 'Amount' }).value).toBe('1.20');
    fireEvent.change(feeForm.getByRole('textbox', { name: 'Amount' }), { target: { value: '2.00' } });
    click('Save');
    expect(sale.order.fees).toMatchObject([{ name: 'Bag', amountMinor: 200 }]);
    expect(sale.order.shipping).toMatchObject([{ name: 'Delivery', amountMinor: 240 }]);
    expect(within(screen.getByTestId('cart-fee-0')).getByTestId('cart-charge-price').textContent).toBe(money(200));
    fireEvent.click(screen.getByRole('button', { name: /^Delivery, .+, actions$/ }));
    click('Edit Delivery');
    const shippingForm = within(screen.getByRole('group', { name: 'Edit Delivery' }));
    fireEvent.change(shippingForm.getByRole('textbox', { name: 'Shipping Method Title' }), { target: { value: 'Courier' } });
    fireEvent.change(shippingForm.getByRole('textbox', { name: 'Amount' }), { target: { value: '3.00' } });
    click('Save');
    expect(sale.order.shipping).toMatchObject([{ name: 'Courier', amountMinor: 300 }]);
    expect(sale.order.fees).toMatchObject([{ name: 'Bag', amountMinor: 200 }]);
  });

  it("folds a charge's Price cell on a phone, as the heads do", () => {
    dimensions = { width: 390, height: 844, scale: 1, fontScale: 1 };
    render(<SaleHarness capabilities={{ orderCreate: 5 }}>{(sale) => <Cart sale={sale} />}</SaleHarness>);
    act(() => sale.add(blue, traits));
    click('Add charge');
    click('Fee');
    fireEvent.change(screen.getByRole('textbox', { name: 'Fee Name' }), { target: { value: 'Bag' } });
    fireEvent.change(screen.getByRole('textbox', { name: 'Amount' }), { target: { value: '1.20' } });
    click('Add to Cart');
    expect(screen.queryByRole('columnheader', { name: 'Price' })).toBeNull();
    const fee = within(screen.getByTestId('cart-fee-0'));
    expect(fee.queryByTestId('cart-charge-price')).toBeNull();
    expect(fee.getByTestId('cart-charge-total')).toBeTruthy();
  });

  it("KB: an on-screen keyboard (visual 1024x300, layout 768 tall) keeps the Price column", () => {
    dimensions = { width: 1024, height: 300, scale: 1, fontScale: 1 };
    setInnerHeight(768);
    render(<SaleHarness capabilities={{ orderCreate: 5 }}>{(sale) => <Cart sale={sale} />}</SaleHarness>);
    act(() => sale.add(blue, traits));
    expect(screen.getByRole('columnheader', { name: 'Price' })).toBeTruthy();
  });

  it('keeps only one charge, discount or price form open', () => {
    render(<SaleHarness capabilities={{ orderCreate: 5 }}>{(sale) => <Cart sale={sale} canEditPrice />}</SaleHarness>);
    act(() => sale.add(blue, traits));
    click('Order discount');
    click('Add charge');
    expect(screen.queryByRole('group', { name: 'Order discount' })).toBeNull();
    fireEvent.click(screen.getByText('Price', notHead));
    expect(screen.queryByTestId('charge-form')).toBeNull();
    click('Add charge');
    expect(screen.queryByTestId('price-form')).toBeNull();
    fireEvent.click(screen.getByText('Discount'));
    expect(screen.queryByTestId('charge-form')).toBeNull();
    expect(screen.getAllByRole('group')).toHaveLength(1);
  });

  it.each(['Fee', 'Shipping', 'Custom item'] as const)('passes tax choices through to %s', (kind) => {
    render(<SaleHarness capabilities={{ orderCreate: 5, lineTax: { none: true, classes: true } }}>
      {(sale) => <Cart sale={sale} taxClasses={[{ id: 'reduced', label: 'Reduced' }]} />}</SaleHarness>);
    click('Add charge');
    click(kind);
    fireEvent.change(screen.getByRole('textbox', { name: NAME_LABEL[kind] }), { target: { value: 'Extra' } });
    fireEvent.change(screen.getByRole('textbox', { name: 'Amount' }), { target: { value: '1' } });
    click('Reduced');
    fireEvent.click(screen.getByRole('switch', { name: 'No tax' }));
    click('Add to Cart');
    const charge = kind === 'Fee' ? sale.order.fees![0] : kind === 'Shipping' ? sale.order.shipping![0] : sale.order.lineItems[0];
    expect(charge).toMatchObject({ name: 'Extra', taxStatus: 'none', taxClass: 'reduced' });
    expect(sale.order.totalMinor).toBe(100);
  });

  it('uses the WooCommerce shipping-tax note and hides tax overrides', () => {
    render(<SaleHarness capabilities={{ orderCreate: 5, lineTax: { none: true, classes: true },
      taxRounding: { granularity: 'woocommerce', roundAtSubtotal: false } }}>
      {(sale) => <Cart sale={sale} taxClasses={[{ id: 'reduced', label: 'Reduced' }]} />}</SaleHarness>);
    click('Add charge');
    click('Shipping');
    expect(screen.getByText("Shipping is taxed at the store's shipping tax class.")).toBeTruthy();
    expect(screen.queryByRole('switch', { name: 'No tax' })).toBeNull();
    expect(screen.queryByRole('group', { name: 'Tax class' })).toBeNull();
  });

  it('K1: at order.create 6 a WooCommerce store offers No tax on shipping, and sends it (#1115)', () => {
    render(<SaleHarness capabilities={{ orderCreate: 6, lineTax: { none: true, classes: true },
      taxRounding: { granularity: 'woocommerce', roundAtSubtotal: false } }}>
      {(sale) => <Cart sale={sale} taxClasses={[{ id: 'reduced', label: 'Reduced' }]} />}</SaleHarness>);
    click('Add charge');
    click('Shipping');
    expect(screen.getByRole('switch', { name: 'No tax' })).toBeTruthy();
    expect(screen.queryByRole('group', { name: 'Tax class' })).toBeNull();
    fireEvent.change(screen.getByRole('textbox', { name: 'Shipping Method Title' }), { target: { value: 'Delivery' } });
    fireEvent.change(screen.getByRole('textbox', { name: 'Amount' }), { target: { value: '2' } });
    fireEvent.click(screen.getByRole('switch', { name: 'No tax' }));
    click('Add to Cart');
    expect(sale.order.shipping![0].taxStatus).toBe('none');
  });

  it("K2: at order.create 6 a WooCommerce shipping line's edit form offers No tax, and sends it (#1115)", { timeout: 20_000 }, () => {
    render(<SaleHarness capabilities={{ orderCreate: 6, lineTax: { none: true, classes: true },
      taxRounding: { granularity: 'woocommerce', roundAtSubtotal: false } }}>
      {(sale) => <Cart sale={sale} taxClasses={[{ id: 'reduced', label: 'Reduced' }]} />}</SaleHarness>);
    click('Add charge');
    click('Shipping');
    fireEvent.change(screen.getByRole('textbox', { name: 'Shipping Method Title' }), { target: { value: 'Delivery' } });
    fireEvent.change(screen.getByRole('textbox', { name: 'Amount' }), { target: { value: '2' } });
    click('Add to Cart');
    expect(sale.order.shipping![0].taxStatus).not.toBe('none');
    fireEvent.click(screen.getByRole('button', { name: /^Delivery, .+, actions$/ }));
    click('Edit Delivery');
    const shippingForm = within(screen.getByRole('group', { name: 'Edit Delivery' }));
    fireEvent.click(shippingForm.getByRole('switch', { name: 'No tax' }));
    click('Save');
    expect(sale.order.shipping![0].taxStatus).toBe('none');
  });

  it.each([undefined, false])('hides Price without permission (%s)', (canEditPrice) => {
    render(<SaleHarness>{(sale) => <Cart sale={sale} canEditPrice={canEditPrice} />}</SaleHarness>);
    act(() => sale.add(blue, traits));
    expect(screen.queryByText('Price', notHead)).toBeNull();
    expect(screen.queryByTestId('price-form')).toBeNull();
  });

  it('edits a line price with permission and reports the applied change for audit', () => {
    const onPriceChange = vi.fn();
    render(<SaleHarness>{(sale) => <Cart sale={sale} canEditPrice onPriceChange={onPriceChange} />}</SaleHarness>);
    act(() => { sale.add(blue, traits); sale.add(blue, traits); });
    const lineId = sale.order.lineItems[0].id;
    fireEvent.click(screen.getByText('Discount'));
    fireEvent.click(screen.getByText('Price', notHead));
    expect(screen.queryByRole('group', { name: 'Discount on Shirt' })).toBeNull();
    expect(screen.getAllByRole('group')).toHaveLength(1);
    fireEvent.change(screen.getByTestId('price-input'), { target: { value: '10.00' } });
    fireEvent.change(screen.getByTestId('price-reason'), { target: { value: ' Damaged ' } });
    fireEvent.click(screen.getByTestId('price-apply'));
    expect(sale.order.lineItems[0].unitPriceMinor).toBe(1000);
    // A manual price below the regular price shows the regular price struck above it.
    expect(within(row('Shirt')).getByText(money(1000))).toBeTruthy();
    expect(screen.getByLabelText(`Regular price ${money(1250)}`)).toBeTruthy();
    expect(screen.getAllByText(money(2000))).toHaveLength(2);
    expect(onPriceChange).toHaveBeenCalledExactlyOnceWith({ lineId, fromMinor: 1250, toMinor: 1000, reason: 'Damaged' });
    expect(screen.queryByTestId('price-form')).toBeNull();
  });

  it("applies a line's quick-discount key through the price path, and draws no keys without the prop", () => {
    const onPriceChange = vi.fn();
    const { rerender } = render(<SaleHarness>{(sale) => <Cart sale={sale} canEditPrice />}</SaleHarness>);
    act(() => sale.add(blue, traits));
    fireEvent.click(screen.getByText('Price', notHead));
    expect(screen.queryByTestId('price-quick-discounts')).toBeNull();
    rerender(<SaleHarness>{(sale) => <Cart sale={sale} canEditPrice quickDiscounts={[5, 10, 15]} onPriceChange={onPriceChange} />}</SaleHarness>);
    const lineId = sale.order.lineItems[0].id;
    fireEvent.click(screen.getByRole('button', { name: 'Discount (10%)' }));
    fireEvent.click(screen.getByTestId('price-apply'));
    expect(sale.order.lineItems[0].unitPriceMinor).toBe(1125);
    expect(onPriceChange).toHaveBeenCalledExactlyOnceWith({ lineId, fromMinor: 1250, toMinor: 1125, reason: undefined });
  });

  it('keeps the inline editors by default: no line popovers, and Price opens the inline form', () => {
    render(<SaleHarness>{(sale) => <Cart sale={sale} canEditPrice />}</SaleHarness>);
    act(() => sale.add(blue, traits));
    expect(screen.queryByRole('button', { name: 'Edit quantity of Shirt' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Edit price of Shirt' })).toBeNull();
    fireEvent.click(screen.getByText('Price', notHead));
    expect(screen.getByTestId('price-form')).toBeTruthy();
  });

  // Multi-form jsdom render near 5 s on a loaded CI runner (CI flake #1691): 20 s like the other multi-form cart tests.
  it("lineEditor popover: the quantity keypad sets the quantity and the price one's quick key goes through the price path", { timeout: 20_000 }, () => {
    const onPriceChange = vi.fn();
    render(<><SaleHarness>{(sale) => <Cart sale={sale} canEditPrice lineEditor="popover" quickDiscounts={[5, 10, 15]}
      onPriceChange={onPriceChange} />}</SaleHarness><PortalHost /></>);
    act(() => sale.add(blue, traits));
    const lineId = sale.order.lineItems[0].id;
    expect(screen.queryByText('Price', notHead)).toBeNull();
    click('Edit quantity of Shirt');
    fireEvent.click(within(screen.getByRole('dialog', { name: 'Quantity for Shirt' })).getByRole('button', { name: '3' }));
    click('Apply');
    expect(sale.order.lineItems[0].quantity).toBe(3);
    click('Edit price of Shirt');
    click('Discount (10%)');
    click('Apply');
    expect(sale.order.lineItems[0].unitPriceMinor).toBe(1125);
    expect(onPriceChange).toHaveBeenCalledExactlyOnceWith({ lineId, fromMinor: 1250, toMinor: 1125, reason: undefined });
  });

  it('lineEditor popover without canEditPrice: the quantity popover only, and no Price action', () => {
    render(<><SaleHarness>{(sale) => <Cart sale={sale} lineEditor="popover" />}</SaleHarness><PortalHost /></>);
    act(() => sale.add(blue, traits));
    expect(screen.getByRole('button', { name: 'Edit quantity of Shirt' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Edit price of Shirt' })).toBeNull();
    expect(screen.queryByText('Price', notHead)).toBeNull();
  });

  // The web keyboard's Escape, and keys pressed on the open price keypad.
  const escape = () => act(() => { fireEvent.keyDown(document, { key: 'Escape' }); });
  const priceKeys = (...names: string[]) => names.forEach((name) =>
    fireEvent.click(within(screen.getByRole('dialog', { name: 'Price for Shirt' })).getByRole('button', { name })));
  // The actions a line's open popover lists, by their accessible names.
  const popoverActions = (dialog: string) => within(screen.getByRole('dialog', { name: dialog })).getAllByRole('button')
    .map((button) => button.getAttribute('aria-label')).filter((name) => / Shirt$/.test(name ?? ''));

  it('lineEditor popover: the price and the quantity both use body text', () => {
    render(<><SaleHarness>{(sale) => <Cart sale={sale} canEditPrice lineEditor="popover" />}</SaleHarness><PortalHost /></>);
    act(() => sale.add(blue, traits));
    const price = renderedClassName(screen.getByTestId('price-popover-trigger-value'))?.split(' ');
    expect(price).toContain('text-base');
    expect(price).not.toContain('text-sm');
    const quantity = renderedClasses(screen.getByTestId('quantity-popover-trigger-value'));
    expect(quantity).toContain('text-base');
    expect(quantity).toContain('font-semibold');
    expect(quantity).not.toContain('text-sm');
    expect(renderedClasses(screen.getByTestId('quantity-popover-trigger'))).toContain('border-border');
  });

  it('lineEditor popover: the line is one row, and the quantity popover removes it', () => {
    render(<><SaleHarness>{(sale) => <Cart sale={sale} canEditPrice lineEditor="popover" />}</SaleHarness><PortalHost /></>);
    act(() => sale.add(blue, traits));
    for (const name of ['Increase Shirt', 'Decrease Shirt', 'Remove Shirt']) expect(screen.queryByRole('button', { name })).toBeNull();
    expect(screen.queryByText('Discount')).toBeNull();
    click('Edit quantity of Shirt');
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Remove Shirt' }));
    expect(sale.order.lineItems).toEqual([]);
  });

  it("lineEditor popover: the price popover's Discount opens the line's discount form, and its chip can be removed", () => {
    render(<><SaleHarness capabilities={{ orderCreate: 2 }}>{(sale) => <Cart sale={sale} canEditPrice lineEditor="popover" />}</SaleHarness><PortalHost /></>);
    act(() => sale.add(blue, traits));
    click('Edit price of Shirt');
    fireEvent.click(within(screen.getByRole('dialog', { name: 'Price for Shirt' })).getByRole('button', { name: 'Discount Shirt' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByRole('group', { name: 'Discount on Shirt' })).toBeTruthy();
    click('Percent');
    fireEvent.change(screen.getByRole('textbox', { name: 'Discount value' }), { target: { value: '10' } });
    click('Apply');
    expect(sale.order.lineItems[0].discounts).toHaveLength(1);
    expect(screen.getByRole('button', { name: /^Remove discount/ })).toBeTruthy();
  });

  it('lineEditor popover without canEditPrice: the quantity popover lists Discount and Remove, no Price', () => {
    render(<><SaleHarness>{(sale) => <Cart sale={sale} lineEditor="popover" />}</SaleHarness><PortalHost /></>);
    act(() => sale.add(blue, traits));
    click('Edit quantity of Shirt');
    expect(popoverActions('Quantity for Shirt')).toEqual(['Discount Shirt', 'Remove Shirt']);
  });

  it('lineEditor popover on a phone: the quantity popover lists Discount, Price and Remove, and Price opens the price form', () => {
    dimensions = { ...tablet, width: 400, height: 800 };
    render(<><SaleHarness>{(sale) => <Cart sale={sale} canEditPrice lineEditor="popover" />}</SaleHarness><PortalHost /></>);
    act(() => sale.add(blue, traits));
    click('Edit quantity of Shirt');
    expect(popoverActions('Quantity for Shirt')).toEqual(['Discount Shirt', 'Price Shirt', 'Remove Shirt']);
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Price Shirt' }));
    expect(screen.getByTestId('price-form')).toBeTruthy();
  });

  it('lineCommit="close" opens the quantity keypad with steppers and no Remove action; the price popover draws Done, not Apply', () => {
    render(<><SaleHarness>{(sale) => <Cart sale={sale} canEditPrice lineEditor="popover" lineCommit="close" />}</SaleHarness><PortalHost /></>);
    act(() => sale.add(blue, traits));
    click('Edit price of Shirt');
    expect(screen.getByTestId('price-popover-done')).toBeTruthy();
    expect(screen.queryByTestId('price-popover-apply')).toBeNull();
    escape();
    expect(screen.queryByRole('dialog')).toBeNull();
    click('Edit quantity of Shirt');
    expect(screen.queryByTestId('quantity-popover-action-remove')).toBeNull();
    fireEvent.click(screen.getByTestId('quantity-popover-step-up'));
    expect(sale.order.lineItems[0].quantity).toBe(2);
    fireEvent.click(screen.getByTestId('quantity-popover-step-down'));
    expect(sale.order.lineItems[0].quantity).toBe(1);
    fireEvent.click(screen.getByTestId('quantity-popover-remove'));
    expect(sale.order.lineItems).toEqual([]);
  });

  describe('stock refusal (PARITY 5-2)', () => {
    it('Q1: a refused Apply keeps the quantity popover open with the refusal', () => {
      render(<><SaleHarness settings={{ ...pricing, preventOverselling: true }} stockFor={() => ({ quantity: 1, status: 'in_stock' })}>
        {(sale) => <Cart sale={sale} lineEditor="popover" />}</SaleHarness><PortalHost /></>);
      act(() => sale.add(blue, traits));
      click('Edit quantity of Shirt');
      fireEvent.click(screen.getByTestId('quantity-popover-keypad-key-3'));
      fireEvent.click(screen.getByTestId('quantity-popover-apply'));
      expect(screen.getByRole('dialog').textContent).toContain('Only 1 available for Shirt');
      expect(sale.order.lineItems[0].quantity).toBe(1);
    });

    it('Q2: a refused step up shows the refusal inside the quantity popover', () => {
      render(<><SaleHarness settings={{ ...pricing, preventOverselling: true }} stockFor={() => ({ quantity: 1, status: 'in_stock' })}>
        {(sale) => <Cart sale={sale} lineEditor="popover" lineCommit="close" />}</SaleHarness><PortalHost /></>);
      act(() => sale.add(blue, traits));
      click('Edit quantity of Shirt');
      fireEvent.click(screen.getByTestId('quantity-popover-step-up'));
      expect(screen.getByRole('dialog').textContent).toContain('Only 1 available for Shirt');
      expect(sale.order.lineItems[0].quantity).toBe(1);
    });

    it.each([
      { reason: 'Q3: enough stock', preventOverselling: true, quantity: 5 },
      { reason: 'Q4: overselling prevention off', preventOverselling: false, quantity: 1 },
    ])('$reason allows Apply to raise the quantity and close the popover', ({ preventOverselling, quantity }) => {
      render(<><SaleHarness settings={{ ...pricing, preventOverselling }} stockFor={() => ({ quantity, status: 'in_stock' })}>
        {(sale) => <Cart sale={sale} lineEditor="popover" />}</SaleHarness><PortalHost /></>);
      act(() => sale.add(blue, traits));
      click('Edit quantity of Shirt');
      fireEvent.click(screen.getByTestId('quantity-popover-keypad-key-3'));
      fireEvent.click(screen.getByTestId('quantity-popover-apply'));
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(sale.order.lineItems[0].quantity).toBe(3);
    });
  });

  it('lineCommit="close": a price typed in the price popover is written on a press outside, and reported once', () => {
    const onPriceChange = vi.fn();
    render(<><SaleHarness>{(sale) => <Cart sale={sale} canEditPrice lineEditor="popover" lineCommit="close"
      onPriceChange={onPriceChange} />}</SaleHarness><PortalHost /></>);
    act(() => sale.add(blue, traits));
    const lineId = sale.order.lineItems[0].id;
    click('Edit price of Shirt');
    priceKeys('1', '0');
    fireEvent.click(screen.getByTestId('price-popover-overlay'));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(sale.order.lineItems[0].unitPriceMinor).toBe(1000);
    expect(onPriceChange).toHaveBeenCalledExactlyOnceWith({ lineId, fromMinor: 1250, toMinor: 1000, reason: undefined });
  });

  it('lineCommit="close": a price refused on a press outside shows under the line until a later write goes through', () => {
    // The harness's real sale refuses only while saving, so Cart gets the sale with setUnitPrice wrapped to refuse.
    let refuse = true;
    render(<><SaleHarness>{(sale) => <Cart canEditPrice lineEditor="popover" lineCommit="close" sale={{ ...sale,
      setUnitPrice: (lineId, amountMinor) => (refuse ? SALE_SAVING : sale.setUnitPrice(lineId, amountMinor)) }} />}</SaleHarness>
      <PortalHost /></>);
    act(() => sale.add(blue, traits));
    click('Edit price of Shirt');
    priceKeys('9');
    fireEvent.click(screen.getByTestId('price-popover-overlay'));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByTestId('cart-line-price-error').textContent).toBe(SALE_SAVING);
    expect(sale.order.lineItems[0].unitPriceMinor).toBe(1250);
    refuse = false;
    click('Edit price of Shirt');
    priceKeys('9');
    fireEvent.click(screen.getByTestId('price-popover-done'));
    expect(sale.order.lineItems[0].unitPriceMinor).toBe(900);
    expect(screen.queryByTestId('cart-line-price-error')).toBeNull();
  });

  it('without lineCommit, the price popover draws Apply and Cancel', () => {
    render(<><SaleHarness>{(sale) => <Cart sale={sale} canEditPrice lineEditor="popover" />}</SaleHarness><PortalHost /></>);
    act(() => sale.add(blue, traits));
    click('Edit price of Shirt');
    expect(screen.getByTestId('price-popover-apply')).toBeTruthy();
    expect(screen.getByTestId('price-popover-cancel')).toBeTruthy();
    expect(screen.queryByTestId('price-popover-done')).toBeNull();
  });

  it('S4: the Subtotal cell shows quantity times unit price before discounts', () => {
    render(<SaleHarness capabilities={{ orderCreate: 2 }}>{(sale) => <Cart sale={sale} columns={{ subtotal: { show: true } }} />}</SaleHarness>);
    act(() => { sale.add(blue, traits); sale.add(blue, traits); });
    discount('Order discount', 'Amount', '0.50');
    expect(screen.getByTestId('cart-line-subtotal').textContent).toBe(money(2500));
  });

  it('S5: the Total cell shows the line after its discounts, Subtotal before them', () => {
    render(<SaleHarness capabilities={{ orderCreate: 2 }}>{(sale) => <Cart sale={sale} columns={{ subtotal: { show: true } }} />}</SaleHarness>);
    act(() => { sale.add(blue, traits); sale.add(blue, traits); });
    discount('Order discount', 'Amount', '0.50');
    const cells = within(screen.getByTestId(`cart-row-${sale.order.lineItems[0].id}`));
    const subtotal = cells.getByTestId('cart-line-subtotal').textContent;
    const total = cells.getByTestId('cart-line-total').lastElementChild!.textContent;
    expect(total).toBe(money(sale.order.display.subtotalMinor - sale.order.display.discountMinor));
    expect(subtotal).toBe(money(2500));
    expect(total).not.toBe(subtotal);
  });

  it('S6: with no discount the Total and Subtotal cells agree', () => {
    render(<SaleHarness>{(sale) => <Cart sale={sale} columns={{ subtotal: { show: true } }} />}</SaleHarness>);
    act(() => { sale.add(blue, traits); sale.add(blue, traits); });
    const cells = within(screen.getByTestId(`cart-row-${sale.order.lineItems[0].id}`));
    expect(cells.getByTestId('cart-line-subtotal').textContent).toBe(money(2500));
    expect(cells.getByTestId('cart-line-total').textContent).toBe(money(2500));
  });

  it('renders the discounted line total, each discount chip with its own display amount, and the order chip with orderDiscountMinor', () => {
    render(<SaleHarness capabilities={{ orderCreate: 2 }}>{(sale) => <Cart sale={sale} />}</SaleHarness>);
    act(() => { sale.add(blue, traits); sale.add(blue, traits); });
    discount('Discount', 'Percent', '10');
    discount('Order discount', 'Amount', '0.50');
    expect(screen.getByText('Shirt')).toBeTruthy();
    expect(within(row('Shirt')).getByText(money(1250))).toBeTruthy();
    expect(screen.queryByLabelText(/^Regular price/)).toBeNull();
    expect(within(row('Shirt')).getByTestId('cart-line-total').textContent).toBe(money(2500) + money(2200));
    expect(within(screen.getByTestId('cart-footer')).getByText(money(2500))).toBeTruthy();
    // The line's own 10% discount, shown by its own display amount (10% of €25.00).
    expect(screen.getByText(`10% −${money(250)}`)).toBeTruthy();
    // A single order discount's chip carries order.display.orderDiscountMinor.
    expect(screen.getByText(`Order discount −${money(50)}`)).toBeTruthy();
  });

  it('shows the column heads', () => {
    render(<SaleHarness>{(sale) => <Cart sale={sale} />}</SaleHarness>);
    act(() => sale.add(blue, traits));
    expect(screen.getAllByRole('columnheader').map((head) => head.textContent)).toEqual(['Qty', 'Item', 'Price', 'Total']);
  });

  it('folds the Price head and price cells on a phone window, keeping Total', () => {
    dimensions = { ...tablet, width: 400, height: 800 };
    render(<SaleHarness>{(sale) => <Cart sale={sale} />}</SaleHarness>);
    act(() => sale.add(blue, traits));
    expect(screen.getAllByRole('columnheader').map((head) => head.textContent)).toEqual(['Qty', 'Item', 'Total']);
    expect(within(row('Shirt')).getAllByText(money(1250))).toHaveLength(1);
  });

  it('folds the Price column when the cart lays out under 300 wide', () => {
    render(<SaleHarness>{(sale) => <Cart sale={sale} />}</SaleHarness>);
    act(() => sale.add(blue, traits));
    expect(within(row('Shirt')).getAllByText(money(1250))).toHaveLength(2);
    // react-native-web keeps a View's onLayout on its node (useElementLayout); jsdom has no ResizeObserver to call it.
    const wrapper = screen.getByRole('row').parentElement as HTMLElement & { __reactLayoutHandler: (event: unknown) => void };
    act(() => wrapper.__reactLayoutHandler({ nativeEvent: { layout: { x: 0, y: 0, width: 299, height: 600 } } }));
    expect(screen.getAllByRole('columnheader').map((head) => head.textContent)).toEqual(['Qty', 'Item', 'Total']);
    expect(within(row('Shirt')).getAllByText(money(1250))).toHaveLength(1);
  });

  it("shows a line's attributes as rows", () => {
    render(<SaleHarness>{(sale) => <Cart sale={sale} />}</SaleHarness>);
    act(() => sale.add({ ...blue, variant: { ...blue.variant, options: { Size: 'M' } } }, traits));
    expect(screen.getByText('Size: M')).toBeTruthy();
  });

  it('passes taxInclusive to CartTotal, and labels each tax row with taxLabel', () => {
    render(<SaleHarness settings={{ ...pricing, pricesIncludeTax: true }}>
      {(sale) => <Cart sale={sale} taxLabel={(ratePpm) => `VAT ${ratePpm / 10000}%`} />}
    </SaleHarness>);
    act(() => sale.add(blue, traits));
    const taxRow = within(screen.getByTestId('cart-total-tax-0'));
    expect(taxRow.getByText('VAT 25%')).toBeTruthy();
    expect(taxRow.getByText('Including tax')).toBeTruthy();
  });

  it('renders afterSubtotal inside the footer', () => {
    render(<SaleHarness>{(sale) => <Cart sale={sale} afterSubtotal={<Text testID="cart-coupon-row">SAVE10</Text>} />}</SaleHarness>);
    act(() => sale.add(blue, traits));
    expect(within(screen.getByTestId('cart-footer')).getByTestId('cart-coupon-row')).toBeTruthy();
  });

  it('defaults taxLabel to `Tax ${ratePpm / 10000}%`', () => {
    render(<SaleHarness>{(sale) => <Cart sale={sale} />}</SaleHarness>);
    act(() => sale.add(blue, traits));
    expect(screen.getByText('Tax 25%')).toBeTruthy();
  });

  describe('taxDisplay and the rate passed to taxLabel', () => {
    const twoRates = { ...pricing, taxRatesPpm: { default: 250000, reduced: 100000 }, taxRateCodes: { default: 'STD', reduced: 'RED' } };
    // Two shirts at 12.50 taxed 25% (6.25) and a 20.00 line at 10% (2.00): 8.25 in all, so no rate's figure is the total.
    const addTwoRates = () => {
      act(() => { sale.add(blue, traits); sale.add(blue, traits); });
      act(() => { expect(sale.addCustomLine({ name: 'Alteration', priceMinor: 2000, taxClass: 'reduced' })).toMatchObject({ id: expect.any(String) }); });
    };
    const taxRows = () => screen.getAllByTestId(/^cart-total-tax-/);

    it('T1: absent, two rates: one row per rate, in order, and no Total Tax', () => {
      render(<SaleHarness settings={twoRates}>{(sale) => <Cart sale={sale} />}</SaleHarness>);
      addTwoRates();
      expect(sale.order.display.taxMinor).toBe(825);
      expect(taxRows()).toHaveLength(2);
      expect(within(taxRows()[0]).getByText('Tax 25%')).toBeTruthy();
      expect(within(taxRows()[0]).getByText(money(625))).toBeTruthy();
      expect(within(taxRows()[1]).getByText('Tax 10%')).toBeTruthy();
      expect(within(taxRows()[1]).getByText(money(200))).toBeTruthy();
      expect(screen.queryByText('Total Tax')).toBeNull();
    });

    it("T2: 'itemized', two rates: the same rows as absent", () => {
      render(<SaleHarness settings={twoRates}>{(sale) => <Cart sale={sale} taxDisplay="itemized" />}</SaleHarness>);
      addTwoRates();
      expect(taxRows()).toHaveLength(2);
      expect(within(taxRows()[0]).getByText('Tax 25%')).toBeTruthy();
      expect(within(taxRows()[1]).getByText('Tax 10%')).toBeTruthy();
      expect(screen.queryByText('Total Tax')).toBeNull();
    });

    it.each([[false, 625, 'Excluding tax'], [true, 500, 'Including tax']])("T3/T4: 'single', one rate (inclusive: %s): one Total Tax row with the order's tax", (inclusive, expected, tag) => {
      render(<SaleHarness settings={{ ...pricing, pricesIncludeTax: inclusive }}>{(sale) => <Cart sale={sale} taxDisplay="single" />}</SaleHarness>);
      act(() => { sale.add(blue, traits); sale.add(blue, traits); });
      expect(sale.order.display.taxMinor).toBe(expected);
      expect(taxRows()).toHaveLength(1);
      const taxRow = within(taxRows()[0]);
      expect(taxRow.getByText('Total Tax')).toBeTruthy();
      expect(taxRow.getByText(tag)).toBeTruthy();
      expect(taxRow.getByText(money(expected))).toBeTruthy();
      expect(screen.queryByText('Tax 25%')).toBeNull();
    });

    it("T5: 'single', two rates: one row with the order's tax and no rate label", () => {
      render(<SaleHarness settings={twoRates}>{(sale) => <Cart sale={sale} taxDisplay="single" />}</SaleHarness>);
      addTwoRates();
      expect(sale.order.display.taxMinor).toBe(825);
      expect(taxRows()).toHaveLength(1);
      expect(within(taxRows()[0]).getByText('Total Tax')).toBeTruthy();
      expect(within(taxRows()[0]).getByText(money(825))).toBeTruthy();
      expect(screen.queryByText('Tax 25%')).toBeNull();
      expect(screen.queryByText('Tax 10%')).toBeNull();
    });

    it("T6: 'single', a 0% rate only: no tax row", () => {
      render(<SaleHarness settings={{ ...pricing, taxRatesPpm: { default: 0 } }}>{(sale) => <Cart sale={sale} taxDisplay="single" />}</SaleHarness>);
      act(() => sale.add(blue, traits));
      expect(sale.order.display.taxMinor).toBe(0);
      expect(screen.queryAllByTestId(/^cart-total-tax-/)).toHaveLength(0);
      expect(screen.queryByText('Total Tax')).toBeNull();
    });

    it("T7: 'single', lines plus a taxed fee: one row with the order's tax", () => {
      render(<SaleHarness settings={pricing} capabilities={{ orderCreate: 5 }}>{(sale) => <Cart sale={sale} taxDisplay="single" />}</SaleHarness>);
      act(() => { sale.add(blue, traits); sale.add(blue, traits); });
      act(() => { expect(sale.addFee({ name: 'Bag', amountMinor: 400, taxStatus: 'taxable' })).toMatchObject({ id: expect.any(String) }); });
      // 25% of 25.00 and of 4.00.
      expect(sale.order.display.taxMinor).toBe(725);
      expect(taxRows()).toHaveLength(1);
      expect(within(taxRows()[0]).getByText(money(725))).toBeTruthy();
    });

    it('T8: a two-argument taxLabel gets the row\'s code and rate, and its text draws', () => {
      const taxLabel = vi.fn((ratePpm: number, rate: { code?: string; ratePpm: number }) => `${rate.code ?? 'none'} ${ratePpm / 10000}%`);
      render(<SaleHarness settings={twoRates}>{(sale) => <Cart sale={sale} taxLabel={taxLabel} />}</SaleHarness>);
      addTwoRates();
      expect(taxLabel).toHaveBeenCalledWith(250000, { code: 'STD', ratePpm: 250000 });
      expect(taxLabel).toHaveBeenCalledWith(100000, { code: 'RED', ratePpm: 100000 });
      expect(within(taxRows()[0]).getByText('STD 25%')).toBeTruthy();
      expect(within(taxRows()[1]).getByText('RED 10%')).toBeTruthy();
    });
  });

  it('renders the order-discount section in afterItems only when the cart has lines', () => {
    render(<SaleHarness>{(sale) => <Cart sale={sale} />}</SaleHarness>);
    expect(screen.queryByRole('button', { name: 'Order discount' })).toBeNull();
    act(() => sale.add(blue, traits));
    expect(screen.getByRole('button', { name: 'Order discount' })).toBeTruthy();
  });

  it('shows Order discount and Add charge by default', () => {
    render(<SaleHarness capabilities={{ orderCreate: 5 }}>{(sale) => <Cart sale={sale} />}</SaleHarness>);
    act(() => sale.add(blue, traits));
    expect(screen.getByRole('button', { name: 'Order discount' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Add charge' })).toBeTruthy();
  });

  it('leaves out Order discount and Add charge with orderActions false', () => {
    render(<SaleHarness capabilities={{ orderCreate: 5 }}>{(sale) => <Cart sale={sale} orderActions={false} />}</SaleHarness>);
    act(() => sale.add(blue, traits));
    expect(screen.queryByRole('button', { name: 'Order discount' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Add charge' })).toBeNull();
  });

  it('still shows and removes an applied order discount with orderActions false', () => {
    render(<SaleHarness capabilities={{ orderCreate: 5 }}>{(sale) => <Cart sale={sale} orderActions={false} />}</SaleHarness>);
    act(() => sale.add(blue, traits));
    act(() => { sale.applyDiscount(null, { type: 'fixed', value: 50 }); });
    const chip = `Remove discount Order discount −${money(50)}`;
    expect(screen.getByRole('button', { name: chip })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Order discount' })).toBeNull();
    click(chip);
    expect(sale.order.discounts).toEqual([]);
    expect(screen.queryByRole('button', { name: chip })).toBeNull();
  });

  it('hides the order discount chips under the lines with orderDiscountChips false', () => {
    render(<SaleHarness capabilities={{ orderCreate: 5 }}>{(sale) => <Cart sale={sale} orderActions={false} orderDiscountChips={false} />}</SaleHarness>);
    act(() => sale.add(blue, traits));
    act(() => { sale.applyDiscount(null, { type: 'fixed', value: 50 }); });
    expect(screen.queryByRole('button', { name: `Remove discount Order discount −${money(50)}` })).toBeNull();
    expect(within(screen.getByTestId('cart-footer')).getByText(`−${money(50)}`)).toBeTruthy();
  });

  it("keeps each line's discount chips with orderDiscountChips false", () => {
    render(<SaleHarness capabilities={{ orderCreate: 5 }}>{(sale) => <Cart sale={sale} orderActions={false} orderDiscountChips={false} />}</SaleHarness>);
    act(() => sale.add(blue, traits));
    act(() => { sale.applyDiscount(sale.order.lineItems[0].id, { type: 'fixed', value: 50 }); });
    expect(screen.getByRole('button', { name: `Remove discount −${money(50)}` })).toBeTruthy();
  });

  it('keeps the Order discount button with orderDiscountChips false and orderActions true', () => {
    render(<SaleHarness capabilities={{ orderCreate: 5 }}>{(sale) => <Cart sale={sale} orderDiscountChips={false} />}</SaleHarness>);
    act(() => sale.add(blue, traits));
    act(() => { sale.applyDiscount(null, { type: 'fixed', value: 50 }); });
    expect(screen.getByRole('button', { name: 'Order discount' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: `Remove discount Order discount −${money(50)}` })).toBeNull();
  });

  it('lets afterSubtotal carry the order discount without a second Discount row', () => {
    render(<SaleHarness capabilities={{ orderCreate: 5 }}>{(sale) => <Cart sale={sale} orderActions={false} orderDiscountChips={false}
      afterSubtotal={<Text testID="order-discount-row">Discount</Text>} couponDiscountMinor={sale.order.display.orderDiscountMinor} />}</SaleHarness>);
    act(() => sale.add(blue, traits));
    act(() => { sale.applyDiscount(null, { type: 'fixed', value: 50 }); });
    const footer = within(screen.getByTestId('cart-footer'));
    expect(footer.getByTestId('order-discount-row')).toBeTruthy();
    expect(footer.queryByText(`−${money(50)}`)).toBeNull();
    expect(footer.getAllByText('Discount')).toHaveLength(1);
  });

  it("centres the empty cart's icon and line in the cart, with v2's EmptyState title", () => {
    render(<SaleHarness>{(sale) => <Cart sale={sale} />}</SaleHarness>);
    expect(screen.getByTestId('cart-empty-text').textContent).toBe('Tap a product to start a sale');
    const here = dirname(fileURLToPath(import.meta.url));
    const source = readFileSync(join(here, '../sale/cart.tsx'), 'utf8');
    expect(source).toContain('testID="cart-empty" className="flex-1 items-center justify-center gap-2 p-6"');
    expect(source).toContain('testID="cart-empty-text" className="text-foreground text-center font-medium"');
    expect(source).not.toContain('text-center text-muted-foreground">{emptyText');
  });

  it('has no Cash or Card terminal on an empty cart, and enabled ones once it has lines', () => {
    render(<SaleHarness>{(sale) => <Cart sale={sale} />}</SaleHarness>);
    expect(screen.queryByRole('button', { name: 'Cash' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Card terminal' })).toBeNull();
    act(() => sale.add(blue, traits));
    expect(screen.getByRole('button', { name: 'Cash' }).getAttribute('aria-disabled')).not.toBe('true');
    expect(screen.getByRole('button', { name: 'Card terminal' }).getAttribute('aria-disabled')).not.toBe('true');
  });

  // Ported from medusapos/app `388495b1c` `tests/discount.test.tsx` (ADR-052, TV6a); the discount-engine
  // refusal logic ('The discount is more than the line/order') is already covered at the hook level by
  // pos/src/sale/use-sale.test.tsx's "a fixed discount larger than the line or the order is refused and
  // removed" (TV5) — this keeps the UI-only behaviour: the inline alert, no chip, and Cancel.
  // Several form round trips: past the 5 s default under a full suite on the shared host (medusapos's own note).
  it('refuses a fixed amount above the line, and above what the order has left', { timeout: 20_000 }, () => {
    render(<SaleHarness capabilities={{ orderCreate: 2 }}>{(sale) => <Cart sale={sale} />}</SaleHarness>);
    act(() => { sale.add(blue, traits); sale.add(blue, traits); });
    const plain = totals(sale.order);
    discount('Discount', 'Amount', '50');
    expect(within(screen.getByRole('group', { name: 'Discount on Shirt' })).getByRole('alert').textContent).toBe('The discount is more than the line');
    expect(totals(sale.order)).toEqual(plain);
    expect(sale.order.lineItems[0].discounts).toEqual([]);
    expect(screen.queryByRole('button', { name: /^Remove discount/ })).toBeNull();
    click('Cancel');
    discount('Order discount', 'Amount', '25');
    expect(sale.order.totalMinor).toBe(0);
    discount('Order discount', 'Amount', '1');
    expect(within(screen.getByRole('group', { name: 'Order discount' })).getByRole('alert').textContent).toBe('The discount is more than the order');
    expect(sale.order.discounts).toHaveLength(1);
  });

  it("gives the builder's totals for a line discount plus an order discount, and removing them restores the totals", { timeout: 20_000 }, () => {
    render(<SaleHarness capabilities={{ orderCreate: 2 }}>{(sale) => <Cart sale={sale} />}</SaleHarness>);
    act(() => { sale.add(blue, traits); sale.add(blue, traits); });
    const plain = totals(sale.order);
    discount('Discount', 'Percent', '10');
    discount('Order discount', 'Amount', '0.50');
    expect(sale.order.lineItems[0]).toMatchObject({ discountMinor: 300, orderDiscountMinor: 50, netMinor: 2200 });
    const footer = within(screen.getByTestId('cart-footer'));
    expect(footer.getByText('Discount')).toBeTruthy();
    expect(footer.getByText(`−${money(300)}`)).toBeTruthy();
    expect(screen.getByText(`10% −${money(250)}`)).toBeTruthy();
    expect(screen.getByText(`Order discount −${money(50)}`)).toBeTruthy();
    expect(screen.queryByRole('group')).toBeNull();
    click(`Remove discount 10% −${money(250)}`);
    click(`Remove discount Order discount −${money(50)}`);
    expect(totals(sale.order)).toEqual(plain);
    expect(footer.queryByText('Discount')).toBeNull();
  });

  it('shows invalid input inline and applies nothing', () => {
    render(<SaleHarness capabilities={{ orderCreate: 2 }}>{(sale) => <Cart sale={sale} />}</SaleHarness>);
    act(() => { sale.add(blue, traits); sale.add(blue, traits); });
    const before = sale.order;
    discount('Discount', 'Percent', '120');
    expect(screen.getByRole('alert').textContent).toBe('A percentage can be at most 100.');
    expect(sale.order).toBe(before);
    expect(screen.getByRole('group', { name: 'Discount on Shirt' })).toBeTruthy();
  });

  describe('couponDiscountMinor', () => {
    const capabilities = { orderCreate: 2 };
    const footer = () => within(screen.getByTestId('cart-footer'));
    const row = (label: string) => footer().getByText(label).parentElement!;
    const addAndDiscount = () => {
      act(() => sale.add(blue, traits));
      discount('Order discount', 'Amount', '5');
      expect(sale.order.display.discountMinor).toBeGreaterThan(100);
    };

    it('shows the whole discount without couponDiscountMinor', () => {
      render(<SaleHarness capabilities={capabilities}>{(sale) => <Cart sale={sale} />}</SaleHarness>);
      addAndDiscount();
      expect(within(row('Discount')).getByText(`−${money(sale.order.display.discountMinor)}`)).toBeTruthy();
    });

    it('shows the discount less the itemised coupons', () => {
      const { rerender } = render(<SaleHarness capabilities={capabilities}>{(sale) => <Cart sale={sale} />}</SaleHarness>);
      addAndDiscount();
      const subtotal = row('Subtotal').textContent;
      const total = row('Total').textContent;
      rerender(<SaleHarness capabilities={capabilities}>{(sale) => <Cart sale={sale} couponDiscountMinor={50} />}</SaleHarness>);
      expect(within(row('Discount')).getByText(`−${money(sale.order.display.discountMinor - 50)}`)).toBeTruthy();
      expect(row('Subtotal').textContent).toBe(subtotal);
      expect(row('Total').textContent).toBe(total);
    });

    it('hides the Discount row when the coupons are the whole discount', () => {
      render(<SaleHarness capabilities={capabilities}>{(sale) => <Cart sale={sale} couponDiscountMinor={sale.order.display.discountMinor} />}</SaleHarness>);
      addAndDiscount();
      expect(footer().queryByText('Discount')).toBeNull();
    });

    it('hides the Discount row when the coupons exceed it', () => {
      render(<SaleHarness capabilities={capabilities}>{(sale) => <Cart sale={sale} couponDiscountMinor={sale.order.display.discountMinor + 1} />}</SaleHarness>);
      addAndDiscount();
      expect(footer().queryByText('Discount')).toBeNull();
      expect(footer().queryByText(/^−/)).toBeNull();
    });
  });
});

describe('Cart checkout', () => {
  const checkoutButton = () => screen.getByRole('button', { name: /^Checkout / });

  it("noteSheet: Order details opens the sheet, typing sets the sale's note and the row shows it", () => {
    render(<><SaleHarness>{(sale) => <Cart sale={sale} noteSheet={{}}
      checkout={{ onCheckout: () => {}, actions: [{ label: 'Void', onPress: vi.fn(), destructive: true }] }} />}</SaleHarness><PortalHost /></>);
    act(() => sale.add(blue, traits));
    expect(screen.queryByTestId('cart-note-row')).toBeNull();
    click('More actions');
    const menu = screen.getByRole('menu', { name: 'More actions' });
    expect(within(menu).getAllByRole('menuitem').map((item) => item.textContent)).toEqual(['Order details', 'Void']);
    fireEvent.click(within(menu).getByRole('menuitem', { name: 'Order details' }));
    expect(screen.getByTestId('order-note-sheet')).toBeTruthy();
    fireEvent.change(screen.getByRole('textbox', { name: 'Customer note' }), { target: { value: 'Leave at door' } });
    expect(sale.order.note).toBe('Leave at door');
    fireEvent.click(screen.getByTestId('order-note-close'));
    expect(screen.queryByTestId('order-note-sheet')).toBeNull();
    expect(screen.getByTestId('cart-note-row').textContent).toBe('Leave at door');
  });

  it("noteSheet: the note row opens the sheet holding the note, under the platform's label", () => {
    render(<><SaleHarness>{(sale) => <Cart sale={sale} noteSheet={{ label: 'Order note' }}
      checkout={{ onCheckout: () => {} }} />}</SaleHarness><PortalHost /></>);
    act(() => sale.add(blue, traits));
    act(() => sale.setNote('Gift wrap'));
    click('Edit note: Gift wrap');
    expect((screen.getByRole('textbox', { name: 'Order note' }) as HTMLTextAreaElement).value).toBe('Gift wrap');
  });

  it("without noteSheet the ⋮ has only the host's actions", () => {
    render(<><SaleHarness>{(sale) => <Cart sale={sale}
      checkout={{ onCheckout: () => {}, actions: [{ label: 'Void', onPress: vi.fn() }] }} />}</SaleHarness><PortalHost /></>);
    act(() => sale.add(blue, traits));
    click('More actions');
    const menu = screen.getByRole('menu', { name: 'More actions' });
    expect(within(menu).getAllByRole('menuitem').map((item) => item.textContent)).toEqual(['Void']);
  });

  it('keeps Cash and Card terminal, and no Checkout, without the prop', () => {
    render(<SaleHarness>{(sale) => <Cart sale={sale} />}</SaleHarness>);
    act(() => sale.add(blue, traits));
    expect(screen.getByRole('button', { name: 'Cash' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Card terminal' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Checkout / })).toBeNull();
  });

  it('swaps Cash and Card terminal for Checkout and the total, which calls onCheckout', () => {
    const onCheckout = vi.fn();
    render(<SaleHarness>{(sale) => <Cart sale={sale} checkout={{ onCheckout }} />}</SaleHarness>);
    act(() => sale.add(blue, traits));
    expect(checkoutButton().textContent).toBe(`Checkout ${money(sale.order.totalMinor)}`);
    expect(screen.queryByRole('button', { name: 'Cash' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Card terminal' })).toBeNull();
    fireEvent.click(checkoutButton());
    expect(onCheckout).toHaveBeenCalledTimes(1);
  });

  it('passes the checkout note to the foot for a non-empty sale', () => {
    const onCheckout = vi.fn();
    const onPress = vi.fn();
    render(<SaleHarness>{(sale) => <Cart sale={sale}
      checkout={{ onCheckout, note: { text: 'Leave at door', onPress } }} />}</SaleHarness>);
    act(() => sale.add(blue, traits));
    expect(screen.getByTestId('cart-note-row').textContent).toBe('Leave at door');
  });

  it("lists the host's actions in the ⋮ menu and calls the one pressed", () => {
    const onPark = vi.fn();
    const onVoid = vi.fn();
    render(<SaleHarness>{(sale) => <Cart sale={sale}
      checkout={{ onCheckout: () => {}, actions: [{ label: 'Park', onPress: onPark }, { label: 'Void', onPress: onVoid, destructive: true }] }} />}</SaleHarness>);
    act(() => sale.add(blue, traits));
    expect(screen.queryByRole('menu')).toBeNull();
    click('More actions');
    const menu = screen.getByRole('menu', { name: 'More actions' });
    expect(within(menu).getAllByRole('menuitem').map((item) => item.textContent)).toEqual(['Park', 'Void']);
    fireEvent.click(within(menu).getByRole('menuitem', { name: 'Void' }));
    expect(onVoid).toHaveBeenCalledTimes(1);
    expect(onPark).not.toHaveBeenCalled();
  });

  it('follows the sale: a changed line changes the label', () => {
    render(<SaleHarness>{(sale) => <Cart sale={sale} checkout={{ onCheckout: () => {} }} />}</SaleHarness>);
    act(() => sale.add(blue, traits));
    const one = sale.order.totalMinor;
    expect(checkoutButton().textContent).toBe(`Checkout ${money(one)}`);
    click('Increase Shirt');
    expect(sale.order.totalMinor).not.toBe(one);
    expect(checkoutButton().textContent).toBe(`Checkout ${money(sale.order.totalMinor)}`);
  });
});

describe('Cart empty state (v2)', () => {
  const heads = () => screen.queryAllByRole('columnheader');
  const expectFull = () => {
    expect(heads().map((head) => head.textContent)).toEqual(['Qty', 'Item', 'Price', 'Total']);
    expect(within(screen.getByTestId('cart-footer')).getByText('Subtotal')).toBeTruthy();
    expect(within(screen.getByTestId('cart-footer')).getByText('Total')).toBeTruthy();
    expect(screen.queryByTestId('cart-empty')).toBeNull();
  };

  it('shows an icon and the default line, and no heads, totals, Cash, Card terminal or Checkout', () => {
    render(<SaleHarness>{(sale) => <Cart sale={sale} />}</SaleHarness>);
    const empty = screen.getByTestId('cart-empty');
    expect(within(empty).getByTestId('cart-empty-text').textContent).toBe('Tap a product to start a sale');
    const svg = empty.querySelector('svg');
    expect(svg?.getAttribute('width')).toBe('32');
    expect(svg?.getAttribute('height')).toBe('32');
    expect(svg?.closest('[aria-hidden="true"]')).toBeTruthy();
    // #1882c: the icon arrives as a slot, so on web its svg takes the muted class from the context.
    expect((svg?.getAttribute('class') ?? '').split(/\s+/)).toContain('text-muted-foreground');
    expect(heads()).toEqual([]);
    expect(screen.queryByTestId('cart-footer')).toBeNull();
    expect(screen.queryByText('Subtotal')).toBeNull();
    expect(screen.queryByText('Total')).toBeNull();
    for (const name of ['Cash', 'Card terminal']) expect(screen.queryByRole('button', { name })).toBeNull();
    expect(screen.queryByRole('button', { name: /^Checkout/ })).toBeNull();
  });

  it('shows no Checkout on an empty cart, and the heads, totals and an enabled Checkout once it has a line', () => {
    const onCheckout = vi.fn();
    render(<SaleHarness>{(sale) => <Cart sale={sale} checkout={{ onCheckout }} />}</SaleHarness>);
    expect(screen.queryByRole('button', { name: /^Checkout/ })).toBeNull();
    act(() => sale.add(blue, traits));
    expectFull();
    const checkout = screen.getByRole('button', { name: /^Checkout / });
    expect(checkout.getAttribute('aria-disabled')).not.toBe('true');
    fireEvent.click(checkout);
    expect(onCheckout).toHaveBeenCalledTimes(1);
  });

  it('takes emptyText and emptyIcon in place of the defaults, and null for no icon', () => {
    const { rerender } = render(<SaleHarness>{(sale) => <Cart sale={sale} emptyText="Scan to begin"
      emptyIcon={<Text testID="my-icon">*</Text>} />}</SaleHarness>);
    const empty = () => screen.getByTestId('cart-empty');
    expect(within(empty()).getByTestId('cart-empty-text').textContent).toBe('Scan to begin');
    expect(within(empty()).getByTestId('my-icon')).toBeTruthy();
    const mine = within(empty()).getByTestId('my-icon');
    expect(mine.getAttribute('aria-hidden')).toBeNull();
    const hidden = mine.closest('[aria-hidden="true"]');
    expect(hidden).toBeTruthy();
    expect(hidden).not.toBe(mine);
    expect(empty().contains(hidden)).toBe(true);
    expect(empty().querySelector('svg')).toBeNull();
    rerender(<SaleHarness>{(sale) => <Cart sale={sale} emptyIcon={null} />}</SaleHarness>);
    expect(within(empty()).getByTestId('cart-empty-text').textContent).toBe('Tap a product to start a sale');
    expect(empty().querySelector('svg')).toBeNull();
    expect(empty().children).toHaveLength(1);
  });

  it('shows a sale error on an empty cart as an alert', () => {
    render(<SaleHarness>{(sale) => <Cart sale={sale} />}</SaleHarness>);
    // A variant id finalize refuses: the add is refused and the cart stays empty.
    act(() => { sale.add({ ...blue, variant: { ...blue.variant, id: 'v'.repeat(256) } }, traits); });
    expect(sale.order.lineItems).toEqual([]);
    expect(sale.error).toMatch(/too long/);
    expect(within(screen.getByTestId('cart-empty')).getByRole('alert').textContent).toBe(sale.error);
  });

  it.each(['Fee', 'Shipping'] as const)('keeps the heads and totals, and no empty line, for a cart with only a %s row', (kind) => {
    render(<SaleHarness capabilities={{ orderCreate: 5 }}>{(sale) => <Cart sale={sale} />}</SaleHarness>);
    click('Add charge');
    click(kind);
    fireEvent.change(screen.getByRole('textbox', { name: NAME_LABEL[kind] }), { target: { value: 'Extra' } });
    fireEvent.change(screen.getByRole('textbox', { name: 'Amount' }), { target: { value: '1' } });
    click('Add to Cart');
    expect(sale.order.lineItems).toEqual([]);
    expectFull();
    expect(screen.queryByText('Tap a product to start a sale')).toBeNull();
  });

  it('returns to the empty state when the last line is removed', () => {
    render(<SaleHarness>{(sale) => <Cart sale={sale} />}</SaleHarness>);
    act(() => sale.add(blue, traits));
    expectFull();
    click('Remove Shirt');
    expect(screen.getByTestId('cart-empty')).toBeTruthy();
    expect(heads()).toEqual([]);
    expect(screen.queryByTestId('cart-footer')).toBeNull();
  });
});

describe('Cart columns (v2 Cart Settings › Columns)', () => {
  const columnHeads = () => screen.getAllByRole('columnheader').map((head) => head.textContent);

  it('shows Split on a quantity-3 line with quantity.split, and Split leaves 3 lines', () => {
    render(<SaleHarness>{(sale) => <Cart sale={sale} columns={{ quantity: { split: true } }} />}</SaleHarness>);
    act(() => { sale.add(blue, traits); sale.add(blue, traits); sale.add(blue, traits); });
    click('Split Shirt');
    expect(sale.order.lineItems.map((line) => line.quantity)).toEqual([1, 1, 1]);
    expect(screen.getAllByText('Shirt')).toHaveLength(3);
    expect(screen.queryByTestId('cart-line-split')).toBeNull();
  });

  it('shows a Split refusal under the line', () => {
    render(<SaleHarness capabilities={{ orderCreate: 2 }}>{(sale) => <Cart sale={sale} columns={{ quantity: { split: true } }} />}</SaleHarness>);
    act(() => { sale.add(blue, traits); sale.add(blue, traits); });
    act(() => { sale.applyDiscount(sale.order.lineItems[0].id, { type: 'fixed', value: 50 }); });
    click('Split Shirt');
    expect(screen.getByTestId('cart-line-split-error').textContent).toBe(SPLIT_FIXED_DISCOUNT);
    expect(sale.order.lineItems).toHaveLength(1);
  });

  it('shows a Split refusal under the line through its catalogue key (French)', () => {
    const fr = { fr: { 'pos_sale.split_fixed_discount': 'Retirez la remise fixe de la ligne avant de la diviser' } };
    render(<I18nProvider locale="fr" resources={fr}>
      <SaleHarness capabilities={{ orderCreate: 2 }}>{(sale) => <Cart sale={sale} columns={{ quantity: { split: true } }} />}</SaleHarness>
    </I18nProvider>);
    act(() => { sale.add(blue, traits); sale.add(blue, traits); });
    act(() => { sale.applyDiscount(sale.order.lineItems[0].id, { type: 'fixed', value: 50 }); });
    click('Split Shirt');
    expect(screen.getByTestId('cart-line-split-error').textContent).toBe('Retirez la remise fixe de la ligne avant de la diviser');
    expect(sale.order.lineItems).toHaveLength(1);
  });

  it("shows a catalogue line's SKU under the name, and the image head", () => {
    render(<SaleHarness>{(sale) => <Cart sale={sale} columns={{ name: { sku: true }, image: { show: true } }} />}</SaleHarness>);
    act(() => sale.add(blue, traits));
    expect(screen.getByTestId('cart-line-sku').textContent).toBe('BLUE');
    expect(columnHeads()).toEqual(['Qty', '', 'Item', 'Price', 'Total']);
  });

  describe('percent fees and Amount Includes Tax (vendurepos gap 2.10)', () => {
    const chargeForm = (name: string) => within(screen.getByRole('group', { name }));
    const fees = () => sale.order.fees ?? [];
    function addFee(name: string, amount: string, { percent = false, toggleTax = false } = {}) {
      click('Add charge');
      const form = chargeForm('Add charge');
      fireEvent.change(form.getByRole('textbox', { name: 'Fee Name' }), { target: { value: name } });
      if (percent) fireEvent.click(form.getByTestId('charge-form-unit-percent'));
      if (toggleTax) fireEvent.click(form.getByRole('switch', { name: 'Amount Includes Tax' }));
      fireEvent.change(form.getByRole('textbox', { name: 'Amount' }), { target: { value: amount } });
      click('Add to Cart');
    }
    const price = (index: number) => within(screen.getByTestId(`cart-fee-${index}`)).getByTestId('cart-charge-price').textContent;

    it('C1: adds a fee at %, shows the percent in the Price cell, and follows the cart', { timeout: 20_000 }, () => {
      render(<SaleHarness capabilities={{ orderCreate: 5 }}>{(sale) => <Cart sale={sale} />}</SaleHarness>);
      act(() => sale.add(blue, traits));
      addFee('Service', '10', { percent: true });
      expect(sale.order.fees).toMatchObject([{ name: 'Service', percent: 10 }]);
      expect(price(0)).toBe('10%');
      const before = fees()[0].amountMinor;
      expect(before).toBeGreaterThan(0);
      act(() => sale.add(blue, traits));
      expect(fees()[0].amountMinor).not.toBe(before);
      expect(price(0)).toBe('10%');
    });

    it('C2: editing a percent fee back to an amount clears its percent', { timeout: 20_000 }, () => {
      render(<SaleHarness capabilities={{ orderCreate: 5 }}>{(sale) => <Cart sale={sale} />}</SaleHarness>);
      act(() => sale.add(blue, traits));
      addFee('Service', '10', { percent: true });
      fireEvent.click(screen.getByRole('button', { name: /^Service, .+, actions$/ }));
      click('Edit Service');
      const form = chargeForm('Edit Service');
      fireEvent.click(form.getByTestId('charge-form-unit-amount'));
      fireEvent.change(form.getByRole('textbox', { name: 'Amount' }), { target: { value: '2.00' } });
      click('Save');
      expect(sale.order.fees).toHaveLength(1);
      expect(fees()[0].percent).toBeUndefined();
      expect(fees()[0].amountMinor).toBe(200);
      expect(price(0)).toBe(money(200));
    });

    it("C3: a fee's own tax mode is set only when it differs from the store's, and clears", { timeout: 20_000 }, () => {
      render(<SaleHarness capabilities={{ orderCreate: 5 }}>{(sale) => <Cart sale={sale} />}</SaleHarness>);
      act(() => sale.add(blue, traits));
      const store = sale.order.pricesIncludeTax;
      addFee('Bag', '1.00');
      expect(Object.keys(fees()[0])).not.toContain('amountIncludesTax');
      addFee('Wrap', '1.00', { toggleTax: true });
      expect(fees()[1].amountIncludesTax).toBe(!store);
      fireEvent.click(screen.getByRole('button', { name: /^Wrap, .+, actions$/ }));
      click('Edit Wrap');
      const form = chargeForm('Edit Wrap');
      expect(form.getByRole('switch', { name: 'Amount Includes Tax' }).getAttribute('aria-checked')).toBe(String(!store));
      fireEvent.click(form.getByRole('switch', { name: 'Amount Includes Tax' }));
      click('Save');
      expect(fees()[1].amountIncludesTax).toBeUndefined();
    });

    it("C4: a percent over 100 shows the builder's refusal inline and adds no fee", { timeout: 20_000 }, () => {
      render(<SaleHarness capabilities={{ orderCreate: 5 }}>{(sale) => <Cart sale={sale} />}</SaleHarness>);
      act(() => sale.add(blue, traits));
      addFee('Service', '150', { percent: true });
      expect(chargeForm('Add charge').getByRole('alert').textContent).toMatch(/Percent must be > 0 and <= 100/);
      expect(fees()).toHaveLength(0);
    });

    it("C5: a Shipping charge's own tax mode is set by the switch and cleared on edit", { timeout: 20_000 }, () => {
      render(<SaleHarness capabilities={{ orderCreate: 5 }}>{(sale) => <Cart sale={sale} />}</SaleHarness>);
      act(() => sale.add(blue, traits));
      const store = sale.order.pricesIncludeTax;
      click('Add charge');
      click('Shipping');
      const form = chargeForm('Add charge');
      fireEvent.change(form.getByRole('textbox', { name: 'Shipping Method Title' }), { target: { value: 'Courier' } });
      fireEvent.click(form.getByRole('switch', { name: 'Amount Includes Tax' }));
      fireEvent.change(form.getByRole('textbox', { name: 'Amount' }), { target: { value: '2.00' } });
      click('Add to Cart');
      expect(sale.order.shipping![0].amountIncludesTax).toBe(!store);
      fireEvent.click(screen.getByRole('button', { name: /^Courier, .+, actions$/ }));
      click('Edit Courier');
      const edit = chargeForm('Edit Courier');
      expect(edit.getByRole('switch', { name: 'Amount Includes Tax' }).getAttribute('aria-checked')).toBe(String(!store));
      fireEvent.click(edit.getByRole('switch', { name: 'Amount Includes Tax' }));
      click('Save');
      expect(sale.order.shipping![0].amountIncludesTax).toBeUndefined();
    });

    it('C6: editing a fee with its own tax mode to % hides the switch and clears the mode', { timeout: 20_000 }, () => {
      render(<SaleHarness capabilities={{ orderCreate: 5 }}>{(sale) => <Cart sale={sale} />}</SaleHarness>);
      act(() => sale.add(blue, traits));
      addFee('Wrap', '1.00', { toggleTax: true });
      expect(fees()[0].amountIncludesTax).toBe(!sale.order.pricesIncludeTax);
      fireEvent.click(screen.getByRole('button', { name: /^Wrap, .+, actions$/ }));
      click('Edit Wrap');
      const form = chargeForm('Edit Wrap');
      fireEvent.click(form.getByTestId('charge-form-unit-percent'));
      expect(form.queryByRole('switch', { name: 'Amount Includes Tax' })).toBeNull();
      fireEvent.change(form.getByRole('textbox', { name: 'Amount' }), { target: { value: '10' } });
      click('Save');
      expect(fees()[0].percent).toBe(10);
      expect(fees()[0].amountIncludesTax).toBeUndefined();
    });

    it('H1: chargeTaxSwitch={false} hides the switch and a new fee takes the store\'s tax mode', { timeout: 20_000 }, () => {
      render(<SaleHarness capabilities={{ orderCreate: 5 }}>{(sale) => <Cart sale={sale} chargeTaxSwitch={false} />}</SaleHarness>);
      act(() => sale.add(blue, traits));
      click('Add charge');
      expect(chargeForm('Add charge').queryByRole('switch', { name: 'Amount Includes Tax' })).toBeNull();
      click('Cancel');
      addFee('Service', '5');
      expect(fees()).toHaveLength(1);
      expect('amountIncludesTax' in fees()[0]).toBe(false);
    });

    it('H2: chargeTaxSwitch={false} keeps an existing fee\'s own tax mode through an edit', { timeout: 20_000 }, () => {
      render(<SaleHarness capabilities={{ orderCreate: 5 }}>{(sale) => <Cart sale={sale} chargeTaxSwitch={false} />}</SaleHarness>);
      act(() => sale.add(blue, traits));
      const own = !sale.order.pricesIncludeTax;
      act(() => { sale.addFee({ name: 'Service', amountMinor: 500, amountIncludesTax: own }); });
      fireEvent.click(screen.getByRole('button', { name: /^Service, .+, actions$/ }));
      click('Edit Service');
      const form = chargeForm('Edit Service');
      expect(form.queryByRole('switch', { name: 'Amount Includes Tax' })).toBeNull();
      fireEvent.change(form.getByRole('textbox', { name: 'Amount' }), { target: { value: '7.00' } });
      click('Save');
      expect(fees()[0].amountMinor).toBe(700);
      expect(fees()[0].amountIncludesTax).toBe(own);
    });

    it('H3: without chargeTaxSwitch the Add charge form shows the switch', { timeout: 20_000 }, () => {
      render(<SaleHarness capabilities={{ orderCreate: 5 }}>{(sale) => <Cart sale={sale} />}</SaleHarness>);
      act(() => sale.add(blue, traits));
      click('Add charge');
      expect(chargeForm('Add charge').getByRole('switch', { name: 'Amount Includes Tax' })).toBeTruthy();
    });

    it('P1: a fractional percent shows unrounded in the Price cell', { timeout: 20_000 }, () => {
      render(<SaleHarness capabilities={{ orderCreate: 5 }}>{(sale) => <Cart sale={sale} />}</SaleHarness>);
      act(() => sale.add(blue, traits));
      addFee('Service', '12.5', { percent: true });
      expect(fees()[0].percent).toBe(12.5);
      expect(price(0)).toBe('12.5%');
    });
  });
});

// PARITY row 3, slice two: product lines get the swipe strip; R4 adds Edit beside Remove.
describe('Cart product line strip', () => {
  afterEach(() => vi.restoreAllMocks());
  // Set before the render: each strip reads the setting once, when it mounts.
  const reduceMotion = (on: boolean) => vi.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(on);
  const lineRow = (id: string) => within(screen.getByTestId(`cart-row-${id}`)).getByTestId('cart-line-row');
  const strip = (id: string) => within(within(screen.getByTestId(`cart-row-${id}`)).getByTestId('cart-line-strip'));
  const swipeRemove = (id: string, name: string) => {
    fireEvent.click(screen.getByRole('button', { name: new RegExp(`^${name}, .+, actions$`) }));
    fireEvent.click(strip(id).getByRole('button', { name: `Remove ${name}` }));
  };

  it.each(['inline', 'popover'] as const)('C1/C2: the Total opens a strip with Edit and Remove, and Remove removes the line (lineEditor %s)', async (lineEditor) => {
    reduceMotion(true);
    render(<><SaleHarness>{(sale) => <Cart sale={sale} lineEditor={lineEditor} />}</SaleHarness><PortalHost /></>);
    act(() => sale.add(blue, traits));
    await act(async () => {});
    const id = sale.order.lineItems[0].id;
    if (lineEditor === 'popover') {
      click('Edit quantity of Shirt');
      expect(screen.getByRole('dialog', { name: 'Quantity for Shirt' })).toBeTruthy();
      act(() => { fireEvent.keyDown(document, { key: 'Escape' }); });
      expect(screen.queryByRole('dialog')).toBeNull();
    }
    fireEvent.click(screen.getByRole('button', { name: /^Shirt, .+, actions$/ }));
    expect(strip(id).getByRole('button', { name: 'Edit Shirt' })).toBe(strip(id).getByTestId('cart-line-edit'));
    fireEvent.click(strip(id).getByRole('button', { name: 'Remove Shirt' }));
    expect(sale.order.lineItems).toEqual([]);
  });

  it('C3: a refused remove keeps the line, closes the strip and brings the row back', async () => {
    // The harness's real sale refuses only while saving, so Cart gets the sale with remove as a no-op; removal still finds the line.
    reduceMotion(true);
    render(<SaleHarness>{(sale) => <Cart sale={{ ...sale, remove: () => {} }} />}</SaleHarness>);
    act(() => sale.add(blue, traits));
    await act(async () => {});
    const id = sale.order.lineItems[0].id;
    swipeRemove(id, 'Shirt');
    expect(sale.order.lineItems.map((line) => line.id)).toEqual([id]);
    expect(strip(id).queryByRole('button', { name: 'Remove Shirt' })).toBeNull();
    expect(within(lineRow(id)).getByTestId('cart-line-strip').style.transform).toBe('translateX(0px)');
  });

  it('C4: a swiped-off line comes back at its index through removal and restore', async () => {
    reduceMotion(true);
    render(<SaleHarness>{(sale) => <Cart sale={sale} />}</SaleHarness>);
    act(() => { sale.add(blue, traits); sale.addCustomLine({ name: 'Alteration', priceMinor: 360 }); });
    await act(async () => {});
    const id = sale.order.lineItems[0].id;
    const removal = sale.removal('line', id)!;
    swipeRemove(id, 'Shirt');
    expect(sale.order.lineItems.map((line) => line.name)).toEqual(['Alteration']);
    await act(async () => { expect(sale.restore(removal)).toBeNull(); });
    expect(sale.order.lineItems.map((line) => line.id)[0]).toBe(id);
    expect(screen.getByTestId(`cart-row-${id}`)).toBeTruthy();
  });

  it('C6: with motion on, the line leaves the sale at the press while the row flies off toward its width', async () => {
    vi.spyOn(Animated, 'timing').mockImplementation(() => ({ start() {}, stop() {}, reset() {} }) as unknown as Animated.CompositeAnimation);
    reduceMotion(false);
    render(<SaleHarness>{(sale) => <Cart sale={sale} />}</SaleHarness>);
    act(() => sale.add(blue, traits));
    await act(async () => {});
    const id = sale.order.lineItems[0].id;
    // react-native-web keeps a View's onLayout on its node (useElementLayout); jsdom has no ResizeObserver to call it.
    const node = lineRow(id) as HTMLElement & { __reactLayoutHandler: (event: unknown) => void };
    act(() => node.__reactLayoutHandler({ nativeEvent: { layout: { x: 0, y: 0, width: 360, height: 44 } } }));
    swipeRemove(id, 'Shirt');
    expect(Animated.timing).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ toValue: -360 }));
    expect(sale.order.lineItems).toEqual([]);
  });

  it('C7: opening a product or fee strip closes the previous line', { timeout: 20_000 }, async () => {
    reduceMotion(true);
    render(<SaleHarness capabilities={{ orderCreate: 5 }}>{(sale) => <Cart sale={sale} />}</SaleHarness>);
    act(() => { sale.add(blue, traits); sale.addCustomLine({ name: 'Alteration', priceMinor: 360 }); });
    act(() => { sale.addFee({ name: 'Bag', amountMinor: 400, taxStatus: 'taxable' }); });
    await act(async () => {});
    const expanded = (name: string) => screen.getByRole('button', { name: new RegExp(`^${name}, .+, actions$`) }).getAttribute('aria-expanded');
    fireEvent.click(screen.getByRole('button', { name: /^Shirt, .+, actions$/ }));
    fireEvent.click(screen.getByRole('button', { name: /^Alteration, .+, actions$/ }));
    expect(expanded('Shirt')).toBe('false');
    expect(expanded('Alteration')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: /^Bag, .+, actions$/ }));
    expect(expanded('Alteration')).toBe('false');
    expect(expanded('Bag')).toBe('true');
  });
});
