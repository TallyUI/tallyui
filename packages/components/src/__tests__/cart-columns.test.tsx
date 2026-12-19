import * as React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { CART_COLUMNS, CART_PICKING_QUANTITY, CartColumnHeads, cartColumnIds, cartShowsPrice } from '../cart/cart-columns';
import { CartChargeLine } from '../cart/cart-charge-line';
import { CartLine } from '../cart/cart-line';
import { I18nProvider } from '../i18n';

// Preserve classes before react-native-web atomizes them, so the picking width can be read off each cell.
vi.mock('react-native', async (importOriginal) => {
  const rn = await importOriginal<typeof import('react-native')>();
  const withClass = (Base: React.ElementType) =>
    React.forwardRef((props: { className?: string }, ref) => <Base ref={ref} {...props} dataSet={{ class: props.className }} />);
  return { ...rn, View: withClass(rn.View) };
});

const heads = () => screen.getAllByRole('columnheader').map((head) => head.textContent);

describe('CartColumnHeads', () => {
  it("renders v2's heads Qty, Item, Price, Total in order", () => {
    render(<CartColumnHeads />);
    expect(heads()).toEqual(['Qty', 'Item', 'Price', 'Total']);
  });

  it('drops the Price head when showPrice is false', () => {
    render(<CartColumnHeads showPrice={false} />);
    expect(heads()).toEqual(['Qty', 'Item', 'Total']);
  });

  it('reads the heads from the catalogue (Q1)', () => {
    const fr = { 'pos_cart.col_qty': 'Qté', 'pos_cart.col_item': 'Article', 'pos_cart.col_price': 'Prix', 'pos_cart.col_total': 'Total' };
    render(<I18nProvider locale="fr" resources={{ fr }}><CartColumnHeads /></I18nProvider>);
    expect(heads()).toEqual(['Qté', 'Article', 'Prix', 'Total']);
  });
});

describe('amount columns grow to their figure', () => {
  it.each([
    ['price', 'min-w-16', 'min-w-16'],
    ['regularPrice', 'min-w-18', 'min-w-18'],
    ['subtotal', 'min-w-20', 'min-w-20'],
    ['total', 'w-20', 'min-w-20'],
  ] as const)('%s keeps its head width and a minimum cell width', (id, headWidth, cellWidth) => {
    const head = CART_COLUMNS[id].head.split(' ');
    const cell = CART_COLUMNS[id].cell.split(' ');
    expect(head).toContain(headWidth);
    expect(cell).toContain(cellWidth);
    expect(cell).not.toContain('w-18');
    expect(cell).not.toContain('w-20');
    if (id !== 'total') expect(head).toEqual(cell);
  });

  it('keeps Qty at 48 px and gives the quantity box 44 px: pl-1 pr-0 in the cell, the head unchanged', () => {
    const { head, cell } = CART_COLUMNS.quantity;
    const tokens = cell.split(' ');
    expect(tokens).toEqual(expect.arrayContaining(['w-12', 'pl-1', 'pr-0']));
    for (const token of ['w-14', 'pl-3', 'pr-2']) expect(tokens).not.toContain(token);
    expect(head).toBe('w-12 flex-none items-center pr-1 pl-2');
    const [headCentre, cellCentre] = [head, cell].map((classes) => {
      const left = Number(classes.match(/\bpl-(\d+)\b/)![1]) * 4;
      const right = Number(classes.match(/\bpr-(\d+)\b/)![1]) * 4;
      return left + (48 - left - right) / 2;
    });
    expect(headCentre).toBe(cellCentre);
  });

  it('keeps 8 px between the Price figure and Total', () => {
    const { head, cell } = CART_COLUMNS.price;
    expect(cell.split(' ')).toContain('pl-1');
    expect(cell.split(' ')).toContain('pr-2');
    expect(cell.split(' ')).not.toContain('px-1');
    expect(cell.split(' ')).not.toContain('px-2');
    expect(cell).toBe(head);
  });

  it('trims the left and right padding of the Item head and cell', () => {
    const { head, cell } = CART_COLUMNS.name;
    expect(cell.split(' ')).toContain('pr-1');
    expect(cell.split(' ')).not.toContain('pr-2');
    expect(cell.split(' ')).toContain('pl-2');
    expect(cell.split(' ')).not.toContain('pl-3');
    expect(cell.split(' ')).not.toContain('px-3');
    expect(cell).toBe(head);
  });

  it('gives the Total head and cell no left padding, as v2 does', () => {
    for (const classes of [CART_COLUMNS.total.head.split(' '), CART_COLUMNS.total.cell.split(' ')]) {
      expect(classes).toContain('pl-0');
      expect(classes).toContain('pr-3');
      expect(classes).not.toContain('pl-2');
    }
  });

  it('applies the Price classes to the rendered head and cell for €123,456.00', () => {
    const price = { amount: 12345600, currency: 'EUR' };
    render(<>
      <CartColumnHeads />
      <CartLine name="Shirt" quantity={1} unitPrice={price} lineTotal={price} locale="en" />
    </>);
    const header = screen.getAllByRole('columnheader')[heads().indexOf('Price')];
    for (const node of [header, screen.getByTestId('cart-line-price')]) {
      expect(node.getAttribute('data-class')!.split(' ')).toEqual(expect.arrayContaining(CART_COLUMNS.price.cell.split(' ')));
    }
  });
});

describe('cartShowsPrice', () => {
  it.each([
    [undefined, 1024, 768, true],
    [300, 1024, 768, true],
    [299, 1024, 768, false],
    [400, 767, 1024, false],
    [400, 1024, 479, false],
  ])('cart %s wide in a %s × %s window: %s', (cartWidth, windowWidth, windowHeight, shows) => {
    expect(cartShowsPrice({ cartWidth, windowWidth, windowHeight })).toBe(shows);
  });
});

describe('cartColumnIds', () => {
  it("defaults to today's columns", () => {
    expect(cartColumnIds()).toEqual(['quantity', 'name', 'price', 'total']);
  });

  it('lists every shown column in the fixed order, and drops Price without showPrice', () => {
    const all = { quantity: { show: true }, image: { show: true }, name: { show: true }, sku: { show: true }, price: { show: true }, total: { show: true } };
    expect(cartColumnIds(all)).toEqual(['quantity', 'image', 'name', 'sku', 'price', 'total']);
    expect(cartColumnIds(all, { showPrice: false })).toEqual(['quantity', 'image', 'name', 'sku', 'total']);
  });
});

describe('CartColumnHeads columns', () => {
  it('heads the Image column with an empty label and the SKU column with SKU', () => {
    render(<CartColumnHeads columns={{ image: { show: true }, sku: { show: true }, quantity: { show: false } }} />);
    expect(heads()).toEqual(['', 'Item', 'SKU', 'Price', 'Total']);
  });

  it("(h11) every head is v2's 44 px (h-11), not h-9", () => {
    render(<CartColumnHeads columns={{ image: { show: true }, sku: { show: true }, quantity: { show: false } }} />);
    const headers = screen.getAllByRole('columnheader');
    expect(headers).toHaveLength(5);
    for (const node of headers) {
      const classes = node.getAttribute('data-class')!.split(/\s+/);
      expect(classes).toContain('h-11');
      expect(classes).not.toContain('h-9');
    }
  });

  it('(h11) the picking "This payment" head is h-11 too', () => {
    render(<CartColumnHeads picking />);
    const headers = screen.getAllByRole('columnheader');
    expect(headers).toHaveLength(4);
    for (const node of headers) {
      const classes = node.getAttribute('data-class')!.split(/\s+/);
      expect(classes).toContain('h-11');
      expect(classes).not.toContain('h-9');
    }
  });

  it('(h11) the head row itself is h-11, not h-9', () => {
    render(<CartColumnHeads />);
    const classes = screen.getByRole('row').getAttribute('data-class')!.split(/\s+/);
    expect(classes).toContain('h-11');
    expect(classes).not.toContain('h-9');
  });

  it('(h11) the picking head row is h-11 too', () => {
    render(<CartColumnHeads picking />);
    const classes = screen.getByRole('row').getAttribute('data-class')!.split(/\s+/);
    expect(classes).toContain('h-11');
    expect(classes).not.toContain('h-9');
  });

  it('heads the quantity column "This payment" with picking, and leaves it alone without', () => {
    render(<CartColumnHeads picking />);
    expect(heads()).toEqual(['This payment', 'Item', 'Price', 'Total']);
    cleanup();
    render(<CartColumnHeads picking={false} />);
    expect(heads()).toEqual(['Qty', 'Item', 'Price', 'Total']);
  });

  it('has no Item head when name is hidden', () => {
    render(<CartColumnHeads columns={{ name: { show: false } }} />);
    expect(heads()).toEqual(['Qty', 'Price', 'Total']);
  });
});

describe('the picking quantity width', () => {
  const eur = (amount: number) => ({ amount, currency: 'EUR' });
  const quantityClasses = (picking?: boolean) => {
    cleanup();
    render(<>
      <CartColumnHeads picking={picking} />
      <CartLine testID="line" name="Shirt" quantity={2} unitPrice={eur(1250)} lineTotal={eur(2500)} picking={picking} />
      <CartChargeLine testID="charge" name="Delivery" price={eur(500)} total={eur(500)} picking={picking} />
    </>);
    return [screen.getAllByRole('columnheader')[0], screen.getByTestId('line').firstElementChild!, screen.getByTestId('charge').firstElementChild!]
      .map((el) => el.getAttribute('data-class'));
  };

  it('widens the quantity head and cells only while picking', () => {
    expect(CART_PICKING_QUANTITY.head).not.toBe(CART_COLUMNS.quantity.head);
    expect(CART_PICKING_QUANTITY.cell).not.toBe(CART_COLUMNS.quantity.cell);
    const [head, line, charge] = quantityClasses(true);
    expect(head).toContain(CART_PICKING_QUANTITY.head);
    expect([line, charge]).toEqual([CART_PICKING_QUANTITY.cell, CART_PICKING_QUANTITY.cell]);
    for (const picking of [undefined, false]) {
      const [plainHead, plainLine, plainCharge] = quantityClasses(picking);
      expect(plainHead).toContain(CART_COLUMNS.quantity.head);
      expect([plainLine, plainCharge]).toEqual([CART_COLUMNS.quantity.cell, CART_COLUMNS.quantity.cell]);
    }
  });
});
