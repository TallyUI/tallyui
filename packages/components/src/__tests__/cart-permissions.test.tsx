import type { ComponentProps } from 'react';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { formatMoney } from '@tallyui/core';
import { PortalHost } from '@tallyui/primitives';
import { Cart } from '../sale/cart';
import { ShortcutProvider } from '../shell/shortcuts';
import { blue, click, SaleHarness, sale, totals, traits } from './sale-harness';

// jsdom has no window size; the Cart sees a tablet so its Price column shows.
const dimensions = { width: 1024, height: 768, scale: 1, fontScale: 1 };
vi.mock('react-native', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react-native')>()),
  useWindowDimensions: () => dimensions,
}));
afterEach(cleanup);

const slow = { timeout: 20_000 };
const money = (amount: number) => formatMoney({ amount, currency: 'EUR' })!;
const view = (props: Partial<ComponentProps<typeof Cart>>) => <>
  <SaleHarness capabilities={{ orderCreate: 6, lineTax: { none: true, classes: true } }}>
    {(current) => <Cart sale={current} taxClasses={[{ id: 'reduced', label: 'Reduced' }]} {...props} />}
  </SaleHarness><PortalHost /></>;
const open = (props: Partial<ComponentProps<typeof Cart>>) => {
  const { rerender } = render(view(props), { wrapper: ShortcutProvider });
  act(() => sale.add(blue, traits));
  return (next: Partial<ComponentProps<typeof Cart>>) => rerender(view(next));
};
const button = (name: string | RegExp) => screen.queryByRole('button', { name });
const group = (name: string) => within(screen.getByRole('group', { name }));
/** Alt+D; false when the shortcut took it. */
const altD = () => fireEvent.keyDown(window, { code: 'KeyD', key: 'd', altKey: true });
const quickDiscounts = [5, 10, 15];
const discountBoth = () => act(() => {
  sale.applyDiscount(sale.order.lineItems[0].id, { type: 'percentage', value: 10 });
  sale.applyDiscount(null, { type: 'fixed', value: 50 });
});
const LINE_CHIP = `10% −${money(125)}`;
const ORDER_CHIP = `Order discount −${money(50)}`;
const editCharge = (name: string) => {
  fireEvent.click(screen.getByRole('button', { name: new RegExp(`^${name}, .+, actions$`) }));
  click(`Edit ${name}`);
  return group(`Edit ${name}`);
};
const amount = (form: ReturnType<typeof group>) => form.getByRole<HTMLInputElement>('textbox', { name: 'Amount' });
const type = (form: ReturnType<typeof group>, name: string, value: string) =>
  fireEvent.change(form.getByRole('textbox', { name }), { target: { value } });

describe('Cart canDiscount', () => {
  it('D1: inline, no Discount action and no quick keys; Price stays', slow, () => {
    open({ canDiscount: false, lineEditor: 'inline', canEditPrice: true, quickDiscounts });
    expect(screen.queryByText('Discount')).toBeNull();
    fireEvent.click(screen.getByText('Price', { ignore: '[role="columnheader"] *' }));
    expect(screen.getByTestId('price-form')).toBeTruthy();
    expect(screen.queryByTestId('price-quick-discounts')).toBeNull();
  });

  it('D2: popover, no Discount in either popover and no quick keys', slow, () => {
    open({ canDiscount: false, lineEditor: 'popover', canEditPrice: true, quickDiscounts });
    click('Edit quantity of Shirt');
    expect(within(screen.getByRole('dialog', { name: 'Quantity for Shirt' })).queryByRole('button', { name: 'Discount Shirt' })).toBeNull();
    fireEvent.keyDown(document, { key: 'Escape' });
    click('Edit price of Shirt');
    const price = within(screen.getByRole('dialog', { name: 'Price for Shirt' }));
    expect(price.queryByRole('button', { name: 'Discount Shirt' })).toBeNull();
    expect(price.queryByTestId('price-quick-discounts')).toBeNull();
  });

  it('D3: popover without canEditPrice, Remove stays and Discount goes', slow, () => {
    open({ canDiscount: false, lineEditor: 'popover' });
    click('Edit quantity of Shirt');
    const quantity = within(screen.getByRole('dialog', { name: 'Quantity for Shirt' }));
    expect(quantity.getByRole('button', { name: 'Remove Shirt' })).toBeTruthy();
    expect(quantity.queryByRole('button', { name: 'Discount Shirt' })).toBeNull();
  });

  it('D4: no Order discount button or shortcut; Add charge stays', slow, () => {
    open({ canDiscount: false });
    expect(button('Order discount')).toBeNull();
    expect(altD()).toBe(true);
    expect(screen.queryByRole('group', { name: 'Order discount' })).toBeNull();
    expect(button('Add charge')).toBeTruthy();
  });

  it('D5: applied discounts show their amounts without a way to remove them', slow, () => {
    const set = open({});
    discountBoth();
    const before = totals(sale.order);
    set({ canDiscount: false });
    expect(screen.getByText(LINE_CHIP)).toBeTruthy();
    expect(screen.getByText(ORDER_CHIP)).toBeTruthy();
    expect(button(/^Remove discount/)).toBeNull();
    expect(screen.queryByText('✕')).toBeNull();
    expect(totals(sale.order)).toEqual(before);
  });

  it.each([
    ['D6', 'Discount on Shirt', () => fireEvent.click(screen.getByText('Discount'))],
    ['D7', 'Order discount', () => click('Order discount')],
  ])('%s: an open %s form closes with the permission and stays closed', slow, (_row, name, press) => {
    const set = open({});
    press();
    expect(screen.getByRole('group', { name })).toBeTruthy();
    set({ canDiscount: false });
    expect(screen.queryByRole('group', { name })).toBeNull();
    set({ canDiscount: true });
    expect(screen.queryByRole('group', { name })).toBeNull();
  });

  it('D8: by default every discount control is there', slow, () => {
    const set = open({ canEditPrice: true, quickDiscounts });
    expect(screen.getByText('Discount')).toBeTruthy();
    expect(button('Order discount')).toBeTruthy();
    // Before Price: an open form silences the shortcuts.
    expect(altD()).toBe(false);
    expect(screen.getByRole('group', { name: 'Order discount' })).toBeTruthy();
    fireEvent.click(screen.getByText('Price', { ignore: '[role="columnheader"] *' }));
    expect(screen.getByTestId('price-quick-discounts')).toBeTruthy();
    discountBoth();
    for (const chip of [LINE_CHIP, ORDER_CHIP]) expect(button(`Remove discount ${chip}`)).toBeTruthy();
    set({ canEditPrice: true, quickDiscounts, lineEditor: 'popover' });
    click('Edit price of Shirt');
    const price = within(screen.getByRole('dialog', { name: 'Price for Shirt' }));
    expect(price.getByRole('button', { name: 'Discount Shirt' })).toBeTruthy();
    expect(price.getByTestId('price-quick-discounts')).toBeTruthy();
  });
});

describe('Cart canEditChargeAmount and canEditTax', () => {
  it.each([['C1', 'Bag', false], ['C2', 'Delivery', false], ['C5', 'Bag', undefined]])(
    '%s: Edit %s with canEditChargeAmount %s', slow, (_row, name, canEditChargeAmount) => {
      open({ canEditPrice: false, canEditChargeAmount });
      act(() => { sale.addFee({ name: 'Bag', amountMinor: 100 }); sale.addShipping({ name: 'Delivery', amountMinor: 360 }); });
      expect(amount(editCharge(name)).readOnly).toBe(canEditChargeAmount === false);
    });

  it('C3: Add charge still takes an amount', slow, () => {
    open({ canEditChargeAmount: false });
    click('Add charge');
    const form = group('Add charge');
    type(form, 'Fee Name', 'Bag');
    type(form, 'Amount', '2.00');
    click('Add to Cart');
    expect(sale.order.fees).toMatchObject([{ name: 'Bag', amountMinor: 200 }]);
  });

  it('C4: canEditTax false disables the tax controls of Edit and Add charge', slow, () => {
    open({ canEditTax: false });
    act(() => { sale.addFee({ name: 'Bag', amountMinor: 100 }); });
    const check = (form: ReturnType<typeof group>) => {
      const controls = [...form.getAllByRole('switch'), form.getByRole('button', { name: 'Reduced' })];
      expect(controls).toHaveLength(3);
      for (const control of controls) expect(control.getAttribute('aria-disabled')).toBe('true');
      expect(amount(form).readOnly).toBe(false);
    };
    check(editCharge('Bag'));
    click('Add charge');
    check(group('Add charge'));
  });

  it('C6: renaming a charge with both read-only changes only its name', slow, () => {
    open({ canEditChargeAmount: false, canEditTax: false });
    act(() => {
      sale.addFee({ name: 'Service', amountMinor: 0, percent: 7.5 });
      sale.addShipping({ name: 'Delivery', amountMinor: 360, amountIncludesTax: !sale.order.pricesIncludeTax });
    });
    for (const [name, field] of [['Service', 'Fee Name'], ['Delivery', 'Shipping Method Title']]) {
      const before = structuredClone(sale.order);
      type(editCharge(name), field, `${name} 2`);
      click('Save');
      // The order holds the name twice, on the charge and in `display`; `updatedAt` moves on every edit.
      const renamed = JSON.parse(JSON.stringify(before).replaceAll(`"name":"${name}"`, `"name":"${name} 2"`));
      expect(sale.order).toEqual({ ...renamed, updatedAt: sale.order.updatedAt });
      expect(totals(sale.order)).toEqual(totals(before));
    }
  });
});
