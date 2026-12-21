import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { formatMoney } from '@tallyui/core';
import { Cart } from '../sale/cart';
import { renderedClasses } from './fiber';
import { blue, click, SaleHarness, sale, traits } from './sale-harness';

const tablet = { width: 1024, height: 768, scale: 1, fontScale: 1 };
let dimensions = tablet;
vi.mock('react-native', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react-native')>()),
  useWindowDimensions: () => dimensions,
}));
afterEach(() => { cleanup(); dimensions = tablet; });

function addShirt() {
  render(<SaleHarness>{(sale) => <Cart sale={sale} canEditPrice />}</SaleHarness>);
  act(() => sale.add(blue, traits));
}
function openEditor(name = 'Shirt') {
  fireEvent.click(screen.getByRole('button', { name: new RegExp(`^${name} ?, .+, actions$`) }));
  click(`Edit ${name}`);
}
const field = (name: string) => screen.getByRole<HTMLInputElement>('textbox', { name });
const change = (name: string, value: string) => fireEvent.change(field(name), { target: { value } });
const editor = () => screen.queryByTestId('line-record-editor');

// Every test here opens the record form, a multi-form jsdom render that can pass 5 s on a CI runner (TallyUI#1572, as #913).
describe('Cart line record editor', { timeout: 20_000 }, () => {
  it('NK2: Name, SKU and Regular price use muted regular labels', () => {
    addShirt();
    openEditor();
    for (const id of ['line-record-name', 'line-record-sku', 'line-record-price']) {
      const classes = renderedClasses(document.getElementById(id)!);
      expect(classes).toEqual(expect.arrayContaining(['font-normal', 'text-muted-foreground']));
      expect(classes).not.toContain('font-medium');
      expect(classes).not.toContain('text-foreground');
    }
  });

  describe('SKU cap', () => {
    function renderCart(caps: { custom?: number; product?: number }) {
      render(<SaleHarness>{(sale) => <Cart sale={sale} canEditPrice skuMaxLength={caps} />}</SaleHarness>);
    }
    function openShirt(caps: { custom?: number; product?: number }) {
      renderCart(caps);
      act(() => sale.add(blue, traits));
      openEditor();
    }

    it('LS1: a changed SKU over the product cap stays in the editor without saving', () => {
      openShirt({ product: 5 });
      change('SKU', 'ABCDEF');
      click('Save');
      expect(editor()).not.toBeNull();
      expect(screen.getByRole('alert').textContent).toBe('Use at most 5 characters for the SKU.');
      expect(sale.order.lineItems[0].sku).toBe('BLUE');
    });

    it('LS2: a trimmed SKU at the product cap saves and closes the editor', () => {
      openShirt({ product: 5 });
      change('SKU', ' ABCDE ');
      click('Save');
      expect(sale.order.lineItems[0].sku).toBe('ABCDE');
      expect(editor()).toBeNull();
    });

    it('LS3: the custom cap does not apply to a product line', () => {
      openShirt({ custom: 3 });
      change('SKU', 'ABCDEF');
      click('Save');
      expect(sale.order.lineItems[0].sku).toBe('ABCDEF');
    });

    it('LS4: a custom SKU over the custom cap is refused', () => {
      renderCart({ custom: 3 });
      act(() => sale.addCustomLine({ name: 'Misc', priceMinor: 100, sku: 'M1' }));
      openEditor('Misc');
      change('SKU', 'ABCD');
      click('Save');
      expect(screen.getByRole('alert').textContent).toBe('Use at most 3 characters for the SKU.');
      expect(sale.order.lineItems[0].sku).toBe('M1');
    });

    it('LS5: an unchanged SKU over the cap does not prevent a name change', () => {
      openShirt({ product: 2 });
      change('Name', 'Gift shirt');
      click('Save');
      expect(sale.order.lineItems[0]).toMatchObject({ name: 'Gift shirt', sku: 'BLUE' });
    });

    it('LS6: the product cap does not apply to a custom line', () => {
      renderCart({ product: 2 });
      act(() => sale.addCustomLine({ name: 'Misc', priceMinor: 100, sku: 'M1' }));
      openEditor('Misc');
      change('SKU', 'ABCD');
      click('Save');
      expect(sale.order.lineItems[0].sku).toBe('ABCD');
    });

    it('LS7: with no caps passed, a product SKU over 100 is refused', () => {
      addShirt();
      openEditor();
      change('SKU', 'A'.repeat(101));
      click('Save');
      expect(screen.getByRole('alert').textContent).toBe('Use at most 100 characters for the SKU.');
      expect(sale.order.lineItems[0].sku).toBe('BLUE');
    });

    it('LS8: with no caps passed, a custom SKU over 64 is refused and 64 saves', () => {
      render(<SaleHarness>{(sale) => <Cart sale={sale} canEditPrice />}</SaleHarness>);
      act(() => sale.addCustomLine({ name: 'Misc', priceMinor: 100, sku: 'M1' }));
      openEditor('Misc');
      change('SKU', 'C'.repeat(65));
      click('Save');
      expect(screen.getByRole('alert').textContent).toBe('Use at most 64 characters for the SKU.');
      expect(sale.order.lineItems[0].sku).toBe('M1');
      change('SKU', 'C'.repeat(64));
      click('Save');
      expect(sale.order.lineItems[0].sku).toBe('C'.repeat(64));
    });

    it('LS9: a changed name over 255 is refused', () => {
      addShirt();
      openEditor();
      change('Name', 'N'.repeat(256));
      click('Save');
      expect(screen.getByRole('alert').textContent).toBe('Use at most 255 characters for the name.');
      expect(sale.order.lineItems[0].name).toBe('Shirt');
    });
  });

  describe('padded stored values', () => {
    beforeEach(() => {
      render(<SaleHarness>{(sale) => <Cart sale={sale} canEditPrice />}</SaleHarness>);
      act(() => sale.addCustomLine({ name: ' Misc ', priceMinor: 100, sku: ' M1 ' }));
      openEditor('Misc');
    });

    it('LP1: Save with no typing leaves a padded name and SKU as stored', () => {
      click('Save');
      expect(sale.order.lineItems[0]).toMatchObject({ name: ' Misc ', sku: ' M1 ' });
      expect(editor()).toBeNull();
    });

    it('LP2: a changed name on a padded line sends the name and leaves the padded SKU', () => {
      change('Name', 'Gift');
      click('Save');
      expect(sale.order.lineItems[0]).toMatchObject({ name: 'Gift', sku: ' M1 ' });
    });

    it('LP3: a changed SKU on a padded line leaves the padded name', () => {
      change('SKU', 'G1');
      click('Save');
      expect(sale.order.lineItems[0]).toMatchObject({ name: ' Misc ', sku: 'G1' });
    });
  });

  it('LE1: the strip opens the record with the current name, SKU and regular price', () => {
    addShirt();
    fireEvent.click(screen.getByRole('button', { name: /^Shirt, .+, actions$/ }));
    fireEvent.click(within(screen.getByTestId('cart-line-strip')).getByRole('button', { name: 'Edit Shirt' }));
    expect(screen.getByRole('group', { name: 'Edit Shirt' })).toBe(editor());
    expect(field('Name').value).toBe('Shirt');
    expect(field('SKU').value).toBe('BLUE');
    expect(field('Regular Price').value).toBe('12.50');
  });

  it('LE2: Save changes the name and SKU and closes the form', () => {
    addShirt();
    openEditor();
    change('Name', 'Gift shirt');
    change('SKU', 'GIFT-1');
    click('Save');
    expect(sale.order.lineItems[0]).toMatchObject({ name: 'Gift shirt', sku: 'GIFT-1' });
    expect(editor()).toBeNull();
  });

  it('LE3: saving a regular price preserves the selling price and the line and sale totals', () => {
    addShirt();
    const { id, unitPriceMinor } = sale.order.lineItems[0];
    const { amountMinor } = sale.order.display.lines[0];
    const { totalMinor } = sale.order.display;
    const lineTotal = () => within(screen.getByTestId(`cart-row-${id}`)).getByTestId('cart-line-total').textContent;
    const rendered = lineTotal();
    expect(rendered).toBe(formatMoney({ amount: amountMinor, currency: sale.order.currency }));
    openEditor();
    change('Regular Price', '20.00');
    click('Save');
    expect(sale.order.lineItems[0].regularUnitPriceMinor).toBe(2000);
    expect(sale.order.lineItems[0].unitPriceMinor).toBe(unitPriceMinor);
    expect(sale.order.display.lines[0].amountMinor).toBe(amountMinor);
    expect(sale.order.display.totalMinor).toBe(totalMinor);
    expect(lineTotal()).toBe(rendered);
  });

  it('LE4: the saved regular price is prefilled and clearing it removes it', () => {
    addShirt();
    openEditor();
    change('Regular Price', '20.00');
    click('Save');
    openEditor();
    expect(field('Regular Price').value).toBe('20.00');
    change('Regular Price', '');
    click('Save');
    expect(sale.order.lineItems[0].regularUnitPriceMinor).toBeUndefined();
    expect(editor()).toBeNull();
  });

  it('LE5: saving unchanged fields closes without changing the order', () => {
    addShirt();
    const before = sale.order;
    openEditor();
    click('Save');
    expect(editor()).toBeNull();
    expect(sale.order).toBe(before);
  });

  it('LE6: a blank name or invalid regular price shows the refusal without saving', () => {
    addShirt();
    const before = sale.order;
    openEditor();
    change('Name', ' ');
    click('Save');
    const form = within(screen.getByRole('group', { name: 'Edit Shirt' }));
    expect(form.getByRole('alert').textContent).toBe('A line needs a name');
    expect(sale.order.lineItems[0].name).toBe('Shirt');
    change('Name', 'Gift shirt');
    change('Regular Price', 'abc');
    click('Save');
    expect(form.getByRole('alert').textContent).toBe('Enter a number.');
    expect(sale.order).toBe(before);
  });

  it('LE7: a custom item has Name and SKU but no Regular Price', () => {
    render(<SaleHarness capabilities={{ orderCreate: 5 }}>{(sale) => <Cart sale={sale} canEditPrice />}</SaleHarness>);
    click('Add charge');
    click('Custom item');
    change('Name', 'Alteration');
    change('Amount', '3.60');
    click('Add to Cart');
    openEditor('Alteration');
    expect(field('Name').value).toBe('Alteration');
    expect(field('SKU').value).toBe('');
    expect(screen.queryByRole('textbox', { name: 'Regular Price' })).toBeNull();
  });

  it('LE8: Cancel discards pending changes', () => {
    addShirt();
    const before = sale.order;
    openEditor();
    change('Name', 'Gift shirt');
    click('Cancel');
    expect(editor()).toBeNull();
    expect(sale.order).toBe(before);
  });

  it('LE9: Save shows the updateLine refusal once tender starts', () => {
    addShirt();
    openEditor();
    change('Name', 'Gift shirt');
    act(() => sale.startTender('cash'));
    click('Save');
    const form = within(screen.getByRole('group', { name: 'Edit Shirt' }));
    expect(form.getByRole('alert').textContent).toBe('A line can only be edited in the cart. Cancel the payment to edit it, or start a new order.');
    expect(sale.order.lineItems[0].name).toBe('Shirt');
  });

  it('LE10: without price permission the record form has no Regular Price, and a save never writes one', () => {
    render(<SaleHarness>{(sale) => <Cart sale={sale} />}</SaleHarness>);
    act(() => sale.add(blue, traits));
    const { regularUnitPriceMinor } = sale.order.lineItems[0];
    expect(regularUnitPriceMinor).toBe(1250);
    openEditor();
    expect(screen.queryByRole('textbox', { name: 'Regular Price' })).toBeNull();
    expect(field('Name').value).toBe('Shirt');
    expect(field('SKU').value).toBe('BLUE');
    act(() => { sale.updateLine(sale.order.lineItems[0].id, { regularUnitPriceMinor: 2000 }); });
    expect(sale.order.lineItems[0].regularUnitPriceMinor).toBe(2000);
    change('Name', 'Gift shirt');
    click('Save');
    expect(sale.order.lineItems[0].name).toBe('Gift shirt');
    expect(sale.order.lineItems[0].regularUnitPriceMinor).toBe(2000);
    expect(editor()).toBeNull();
  });
});
