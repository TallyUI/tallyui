import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import { ConnectorProvider, type TallyConnector } from '@tallyui/core';
import { medusaConnector, medusaProductTraits } from '@tallyui/connector-medusa';
import { ProductImage } from '../product/product-image';
import { ProductTable } from '../product/product-table';
import { productsScreenColumns, useProductsScreenColumns } from '../product/products-screen-columns';
import { VStack } from '../ui';
import { fiberPath, findFiber, renderedClasses, type Fiber } from './fiber';

const price = [{ amount: 20, currency_code: 'eur' }];
const variant = (id: string, stock: Record<string, unknown>) => ({ id, title: id, sku: id.toUpperCase(), prices: price, ...stock });
const tracked = { id: 'tracked', title: 'Tracked', status: 'published', variants: [variant('t', { manage_inventory: true, inventory_quantity: 52 })] };
const untracked = { id: 'untracked', title: 'Untracked', status: 'published', variants: [variant('u', { manage_inventory: false })] };
const many = { id: 'many', title: 'Many', status: 'published',
  variants: Array.from({ length: 15 }, (_, i) => variant('m' + i, { manage_inventory: true, inventory_quantity: 1 })) };

function Table({ items }: { items: object[] }) {
  return <ProductTable items={items} columns={useProductsScreenColumns()} />;
}
const renderTable = (items: object[], connector: TallyConnector = medusaConnector) => render(
  <ConnectorProvider connector={connector} traitContext={{ currency: 'EUR' }}><Table items={items} /></ConnectorProvider>,
);
const row = (id: string) => within(screen.getByTestId('product-row-' + id));
// The className of the VStack the node sits in, found by component type rather than an ancestor prop read.
const stackClasses = (node: Element) => String(findFiber(node, (fiber) => fiber.type === VStack)?.memoizedProps?.className ?? '').split(/\s+/);

afterEach(() => cleanup());

describe('productsScreenColumns', () => {
  it("lists v2's Products columns in order", () => {
    const columns = productsScreenColumns(medusaProductTraits);
    expect(columns.map((column) => column.id)).toEqual(['image', 'name', 'stock', 'stockStatus', 'category', 'price']);
    expect(columns.map((column) => column.header)).toEqual(['Image', 'Product', 'Stock', 'Stock Status', 'Categories', 'Price']);
    expect(columns.find((column) => column.id === 'image')?.hideHeader).toBe(true);
    expect(columns.find((column) => column.id === 'price')?.align).toBe('right');
  });

  it('W1 gives Barcode a flex of 2.4 and keeps Categories at 2', () => {
    const columns = productsScreenColumns(medusaProductTraits, undefined, { barcode: {} });
    expect(columns.find((column) => column.id === 'barcode')?.flex).toBe(2.4);
    expect(columns.find((column) => column.id === 'category')?.flex).toBe(2);
  });

  it('Stock shows the quantity and a Manage switch that is on only when stock is tracked', () => {
    renderTable([tracked, untracked]);
    expect(row('tracked').getByTestId('product-stock-quantity').textContent).toBe('52');
    expect(row('untracked').getByTestId('product-stock-quantity').textContent).toBe('—');
    const on = row('tracked').getByRole('switch', { name: 'Manage' });
    const off = row('untracked').getByRole('switch', { name: 'Manage' });
    expect(on.getAttribute('aria-checked')).toBe('true');
    expect(off.getAttribute('aria-checked')).toBe('false');
    for (const toggle of [on, off]) expect(toggle.getAttribute('aria-disabled')).toBe('true');
  });

  it('Stock Status shows the badge without the quantity', () => {
    renderTable([tracked]);
    const status = row('tracked').getByTestId('product-stock-status');
    expect(status.textContent).toBe('In Stock');
    expect(status.textContent).not.toContain('52');
  });

  it('Stock Status is a plain dot and word, with no pill', () => {
    renderTable([tracked]);
    const text = within(row('tracked').getByTestId('product-stock-status')).getByText('In Stock');
    let fiber: Fiber | undefined;
    const classes: string[] = [];
    for (const current of fiberPath(text)) {
      if (current.memoizedProps?.testID === 'product-stock-status') {
        fiber = current;
        break;
      }
      const className = current.memoizedProps?.className as string | undefined;
      if (className) classes.push(...className.split(/\s+/));
    }
    expect(fiber).toBeTruthy();
    expect(classes).not.toContain('bg-success/15');
    expect(classes).not.toContain('rounded-xl');
    expect(renderedClasses(text)).toContain('font-normal');
  });

  it('Categories stay on one line with an ellipsis, as v2', () => {
    const connector: TallyConnector = { ...medusaConnector, traits: { ...medusaConnector.traits,
      product: { ...medusaProductTraits,
        getCategoryNames: (doc) => doc.id === 'tracked' ? ['Clothing', 'Hoodies & Sweatshirts', 'Accessories', 'Sale'] : [],
      } } };
    renderTable([tracked, untracked], connector);
    const categories = row('tracked').getByTestId('product-categories');
    expect(categories.textContent).toBe('Clothing, Hoodies & Sweatshirts, Accessories, Sale');
    expect(getComputedStyle(categories).textOverflow).toBe('ellipsis');
    expect(getComputedStyle(categories).whiteSpace).toBe('nowrap');
    const empty = row('untracked').getByTestId('product-categories');
    expect(empty.textContent).toBe('—');
    expect(getComputedStyle(empty).whiteSpace).toBe('nowrap');
  });

  it("Price draws v2's lowest - highest range for variants that differ", () => {
    const ranged = { id: 'ranged', title: 'Ranged', status: 'published', variants: [
      variant('r1', { manage_inventory: false }),
      variant('r2', { manage_inventory: false, prices: [{ amount: 23, currency_code: 'eur' }] }),
    ] };
    renderTable([ranged]);
    expect(row('ranged').getByTestId('product-price-range').textContent).toMatch(/^€20\.00 - €23\.00$/);
    expect(row('ranged').queryByText(/from/)).toBeNull();
  });

  it('Price shows one price when every variant matches', () => {
    renderTable([many]);
    expect(row('many').queryByTestId('product-price-range')).toBeNull();
    expect(row('many').getByText(/20\.00/)).toBeDefined();
  });

  it('Price is in the foreground colour, also on sale', () => {
    const mug = { id: 'mug', title: 'Enamel Mug', status: 'published', variants: [{ id: 'mug-white', title: 'White', sku: 'MUG',
      manage_inventory: true, inventory_quantity: 14, calculated_price: {
        currency_code: 'eur', original_amount: 12, calculated_amount: 9, calculated_price: { price_list_type: 'sale' } } }] };
    renderTable([tracked, mug]);
    const regular = renderedClasses(row('tracked').getByText(/20\.00/));
    expect(regular).toContain('text-foreground');
    expect(regular).toContain('font-normal');
    expect(regular).not.toContain('text-price');
    const sale = renderedClasses(row('mug').getByText(/9\.00/));
    expect(sale).toContain('text-foreground');
    expect(sale).toContain('font-normal');
    expect(sale).not.toContain('text-sale');
    expect(sale).not.toContain('text-price');
    expect(row('mug').getByText(/12\.00/)).toBeDefined();
  });

  it('Price keeps the no-price dash muted', () => {
    renderTable([{ id: 'unpriced', title: 'Unpriced', status: 'published',
      variants: [{ id: 'u1', title: 'U1', sku: 'U1', manage_inventory: false }] }]);
    const classes = renderedClasses(row('unpriced').getByText('-'));
    expect(classes).toContain('text-muted-foreground');
    expect(classes).toContain('font-normal');
    expect(classes).not.toContain('text-foreground');
  });

  it('Product shows the variation count for a product with variants', () => {
    // Medusa calls one variant "no variants", so a connector that says otherwise draws the singular.
    const single = { id: 'single', title: 'Single', status: 'published', variants: [variant('s', { manage_inventory: false })] };
    const withVariants: TallyConnector = { ...medusaConnector, traits: { ...medusaConnector.traits,
      product: { ...medusaProductTraits, hasVariants: (doc) => doc.id !== 'untracked' } } };
    renderTable([many, single, untracked], withVariants);
    expect(row('many').getByTestId('product-variation-count').textContent).toBe('15 variations');
    expect(row('single').getByTestId('product-variation-count').textContent).toBe('1 variation');
    expect(row('untracked').queryByTestId('product-variation-count')).toBeNull();
  });

  const withOptions: TallyConnector = { ...medusaConnector, traits: { ...medusaConnector.traits,
    product: { ...medusaProductTraits, hasVariants: (doc) => doc.id === 'many',
      getVariantOptions: (doc) => doc.id === 'many' ? [
        { name: 'Size', values: ['XS', 'S', 'M'] },
        { name: 'Color', values: ['Gray', 'Purple'] },
        { name: 'Empty', values: [] },
      ] : [{ name: 'Size', values: ['XS'] }],
    } } };

  it('Product lists each option group under the name, from getVariantOptions', () => {
    renderTable([many, untracked], withOptions);
    expect(row('many').getAllByTestId('product-variant-option').map((line) => line.textContent))
      .toEqual(['Size: XS, S, M', 'Color: Gray, Purple']);
    expect(row('untracked').queryAllByTestId('product-variant-option')).toHaveLength(0);
    expect(renderedClasses(row('many').getByText('Size: ', { trim: false }))).toContain('text-muted-foreground');
    expect(renderedClasses(row('many').getByText('Size: ', { trim: false }))).toContain('text-xs');
  });

  it('Product shows each option value in text-primary and text-xs', () => {
    renderTable([many], withOptions);
    for (const value of ['XS', 'S', 'M']) {
      const classes = renderedClasses(within(row('many').getAllByTestId('product-variant-option')[0]).getByText(value));
      expect(classes).toContain('text-primary');
      expect(classes).toContain('text-xs');
    }
  });

  it('Product keeps option separators in the default foreground colour', () => {
    renderTable([many], withOptions);
    const separators = row('many').getAllByText(', ', { normalizer: (s) => s });
    expect(separators).toHaveLength(3);
    for (const separator of separators) {
      const classes = renderedClasses(separator);
      expect(classes).not.toContain('text-primary');
      expect(classes).not.toContain('text-muted-foreground');
    }
  });

  it('Product draws no option lines without getVariantOptions', () => {
    renderTable([many]);
    expect(row('many').queryAllByTestId('product-variant-option')).toHaveLength(0);
    expect(row('many').getByTestId('product-variation-count').textContent).toBe('15 variations');
  });

  it('the variation count is followed by a chevron', () => {
    renderTable([many]);
    const variations = row('many').getByTestId('product-variations');
    const count = row('many').getByTestId('product-variation-count');
    expect(variations.firstElementChild).toBe(count);
    expect(variations.lastElementChild).not.toBe(count);
    expect(variations.querySelector('svg')).not.toBeNull();
  });

  it('sorts by name, stock, category and price, not by image or stock status', () => {
    const columns = productsScreenColumns(medusaProductTraits);
    expect(columns.filter((column) => column.sortValue).map((column) => column.id)).toEqual(['name', 'stock', 'category', 'price']);
    expect(columns.find((column) => column.id === 'stock')?.sortValue?.(tracked)).toBe(52);
  });

  it('the image column is a fixed 104 px, centred, with an 80 px contain thumb', () => {
    const image = productsScreenColumns(medusaProductTraits).find((column) => column.id === 'image');
    expect(image).toMatchObject({ width: 104, align: 'center' });
    expect(image?.flex).toBeUndefined();
    const { container } = renderTable([{ ...tracked, thumbnail: 'https://example.test/tracked.jpg' }]);
    const img = container.querySelector('img');
    expect(img).not.toBeNull();
    const thumb = findFiber(img!, (fiber) => fiber.type === ProductImage);
    expect(thumb?.memoizedProps).toMatchObject({ size: 80, contentFit: 'contain' });
  });

  it('the Stock column is centred, and its quantity and Manage row centre on it', () => {
    expect(productsScreenColumns(medusaProductTraits).find((column) => column.id === 'stock')?.align).toBe('center');
    renderTable([tracked]);
    expect(stackClasses(row('tracked').getByTestId('product-stock-quantity'))).toContain('items-center');
  });

  it('Manage and the variation count read at text-sm, muted and font-medium, as v2', () => {
    renderTable([many]);
    for (const text of [row('many').getByText('Manage'), row('many').getByTestId('product-variation-count')]) {
      const classes = renderedClasses(text);
      expect(classes).toContain('text-sm');
      expect(classes).toContain('text-muted-foreground');
      expect(classes).not.toContain('text-xs');
      expect(classes).toContain('font-medium');
    }
  });
});
