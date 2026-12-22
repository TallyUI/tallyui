import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { formatMoney } from '@tallyui/core';
import { buildReceiptData, createOrderBuilder } from '@tallyui/pos';
import { Receipt } from '../sale/receipt';
import { renderedClasses } from './fiber';

const money = (amount: number) => formatMoney({ amount, currency: 'EUR' })!;
const props = { store: { name: 'Shop' }, cashier: 'Alex', registerId: 'register-1', actions: false } as const;
const shirt = { productId: 'shirt', name: 'Shirt', quantity: 2, unitPrice: { amount: 500, currency: 'EUR' } };
const quantityPrice = `2 × ${money(500)}`;
const amountLabel = `${quantityPrice}: ${money(1000)}`;

describe('Receipt item layout', () => {
  let builder: ReturnType<typeof createOrderBuilder>;
  beforeEach(() => {
    builder = createOrderBuilder({ currency: 'EUR', allowDecimalQuantity: true,
      taxContext: { getTaxRatePpm: () => 250000, pricesIncludeTax: false } });
  });
  afterEach(() => cleanup());

  it('R1: defaults to the stacked markup without headings', () => {
    builder.addLine({ ...shirt, attributes: { Size: 'M' } });
    const order = builder.getSnapshot();
    const { container, rerender } = render(<Receipt {...props} order={order} />);
    const markup = container.innerHTML;
    expect(screen.queryByTestId('receipt-items-head')).toBeNull();
    expect(container.textContent).toContain(`ShirtSize: M${quantityPrice}${money(1000)}`);
    rerender(<Receipt {...props} order={order} itemLayout="stacked" />);
    expect(container.innerHTML).toBe(markup);
  });

  it('R2: shows quantity and total under the headings and keeps unit price in the accessible label', () => {
    builder.addLine(shirt);
    render(<Receipt {...props} order={builder.getSnapshot()} itemLayout="columns" />);
    expect(screen.getByTestId('receipt-items-head').textContent).toBe('ItemQtyTotal');
    const item = within(screen.getByTestId('receipt-item-0'));
    expect(item.getByText('Shirt')).toBeTruthy();
    expect(item.getByText('2')).toBeTruthy();
    expect(item.getByText(money(1000))).toBeTruthy();
    expect(item.getByLabelText(amountLabel)).toBeTruthy();
    expect(screen.queryByText(quantityPrice)).toBeNull();
  });

  it('R3: prints each option on its own line below the item', () => {
    builder.addLine({ ...shirt, attributes: { Size: 'M', Color: 'Black' } });
    render(<Receipt {...props} order={builder.getSnapshot()} itemLayout="columns" />);
    const size = screen.getByText('Size: M');
    expect(screen.getByTestId('receipt-item-0').nextElementSibling).toBe(size);
    expect(size.nextElementSibling).toBe(screen.getByText('Color: Black'));
  });

  it('R4: shows the pre-discount total and the line discount once before Subtotal', () => {
    const id = builder.addLine(shirt);
    builder.applyLineDiscount(id, { type: 'percentage', value: 10 });
    const { container } = render(<Receipt {...props} order={builder.getSnapshot()} itemLayout="columns" />);
    expect(screen.getByTestId('receipt-item-0').textContent).toBe(`Shirt2${money(1000)}`);
    expect(screen.getByLabelText(`10% off: −${money(100)}`).textContent).toBe(`10% off−${money(100)}`);
    expect(Array.from(container.querySelectorAll('[aria-label]'), (el) => el.getAttribute('aria-label'))).toEqual([
      amountLabel, `10% off: −${money(100)}`, `Subtotal: ${money(1000)}`, `Line discounts: −${money(100)}`,
      `Tax 25%: ${money(225)}`, `Total: ${money(1125)}`, `Change: ${money(0)}`,
    ]);
  });

  it('R5: prints one header and two rows in order without rounding the quantity', () => {
    builder.addLine(shirt);
    builder.addLine({ ...shirt, productId: 'cloth', name: 'Cloth', quantity: 1.5 });
    render(<Receipt {...props} order={builder.getSnapshot()} itemLayout="columns" />);
    expect(screen.getByTestId('receipt-items-head').textContent).toBe('ItemQtyTotal');
    expect(screen.getAllByTestId(/^receipt-item-\d+$/).map((item) => item.textContent))
      .toEqual([`Shirt2${money(1000)}`, `Cloth1.5${money(750)}`]);
  });

  it('R6: omits the header and item rows for an empty receipt', () => {
    render(<Receipt {...props} order={builder.getSnapshot()} itemLayout="columns" />);
    expect(screen.queryByTestId('receipt-items-head')).toBeNull();
    expect(screen.queryAllByTestId(/^receipt-item-\d+$/)).toHaveLength(0);
  });

  it('R7: keeps the order discount, fee and shipping once each after Subtotal', () => {
    builder.addLine(shirt);
    builder.addFee({ name: 'Bag', amountMinor: 120 });
    builder.addShipping({ name: 'Delivery', amountMinor: 240 });
    builder.applyOrderDiscount({ type: 'fixed', value: 100 });
    const { container } = render(<Receipt {...props} order={builder.getSnapshot()} itemLayout="columns" />);
    expect(screen.getAllByTestId(/^receipt-item-\d+$/)).toHaveLength(1);
    expect(screen.getByTestId('receipt-item-0').textContent).toBe(`Shirt2${money(1000)}`);
    expect(Array.from(container.querySelectorAll('[aria-label]'), (el) => el.getAttribute('aria-label'))).toEqual([
      amountLabel, `Subtotal: ${money(1000)}`, `Order discount: −${money(100)}`,
      `Bag: ${money(120)}`, `Delivery: ${money(240)}`, `Tax 25%: ${money(315)}`, `Total: ${money(1575)}`, `Change: ${money(0)}`,
    ]);
  });

  it('R8: shows columns and the stored discount label on a prebuilt reprint', () => {
    const id = builder.addLine(shirt);
    builder.applyLineDiscount(id, { type: 'percentage', value: 10, label: 'Staff' });
    const receipt = buildReceiptData(builder.getSnapshot(), { storeName: 'Shop', fiscal: { is_reprint: true, reprint_count: 1 } });
    render(<Receipt receipt={receipt} itemLayout="columns" actions={false} />);
    expect(screen.getByTestId('receipt-items-head').textContent).toBe('ItemQtyTotal');
    expect(screen.getByTestId('receipt-item-0').textContent).toBe(`Shirt2${money(1000)}`);
    expect(screen.getByLabelText(`Staff off: −${money(100)}`)).toBeTruthy();
    expect(screen.queryByText(quantityPrice)).toBeNull();
  });

  it('R9: lets a long unbroken name shrink while keeping the quantity and total columns fixed', () => {
    const name = 'Shirt'.repeat(20);
    builder.addLine({ ...shirt, name });
    render(<Receipt {...props} order={builder.getSnapshot()} itemLayout="columns" />);
    const item = within(screen.getByTestId('receipt-item-0'));
    const nameClasses = renderedClasses(item.getByText(name));
    expect(nameClasses).toContain('flex-1');
    expect(nameClasses).toContain('min-w-0');
    expect(renderedClasses(item.getByLabelText(amountLabel))).toContain('shrink-0');
  });
});
