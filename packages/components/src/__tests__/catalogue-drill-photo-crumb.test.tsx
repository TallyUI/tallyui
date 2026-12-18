import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ConnectorProvider } from '@tallyui/core';
import { woocommerceConnector, wooProductTraits } from '@tallyui/connector-woocommerce';
import { PortalHost } from '@tallyui/primitives';
import { Catalogue } from '../sale/catalogue';

const dimensions = { width: 1280, height: 800, scale: 1, fontScale: 1 };
vi.mock('react-native', async (importOriginal) => ({
  ...await importOriginal<typeof import('react-native')>(), useWindowDimensions: () => dimensions,
}));
beforeEach(() => { Object.assign(dimensions, { width: 1280, height: 800 }); });
afterEach(cleanup);

const wrapper = ({ children }: { children: ReactNode }) =>
  <ConnectorProvider connector={woocommerceConnector}>{children}<PortalHost /></ConnectorProvider>;
const teeWithoutPhoto = { id: 80, name: 'Tee', type: 'variable', status: 'publish', categories: [{ id: 7, name: 'Clothing' }], attributes: [
  { name: 'Size', variation: true, position: 0, options: ['S', 'M', 'L'] },
  { name: 'Colour', variation: true, position: 1, options: ['Red', 'Blue'] },
], variation_docs: [
  { id: 81, status: 'publish', sku: 'TEE-M-RED', regular_price: '20', stock_status: 'instock',
    attributes: [{ name: 'Size', option: 'M' }, { name: 'Colour', option: 'Red' }] },
  { id: 82, status: 'publish', sku: 'TEE-S-BLUE', regular_price: '20', stock_status: 'instock',
    attributes: [{ name: 'Size', option: 'S' }, { name: 'Colour', option: 'Blue' }] },
  { id: 83, status: 'publish', sku: 'TEE-L', regular_price: '22', stock_status: 'instock',
    attributes: [{ name: 'Size', option: 'L' }] },
] };
const tee = { ...teeWithoutPhoto, images: [{ id: 1, src: 'https://example.test/tee.png' }] };
const mug = { id: 90, name: 'Mug', type: 'simple', status: 'publish', sku: 'MUG', regular_price: '8', stock_status: 'instock',
  categories: [{ id: 8, name: 'Kitchen' }] };
const press = (testID: string) => fireEvent.click(screen.getByTestId(testID));

function drill(category?: string, product: object = tee, tileLayout?: 'card' | 'poster') {
  render(<Catalogue products={category ? [product, mug] : [product]} traits={wooProductTraits} currency="EUR" onSelect={vi.fn()}
    lastSyncedAt={null} variationsStyle="drill" tileLayout={tileLayout}
    {...(category ? { showCategoryNav: true, categoryBrowse: 'tiles' as const } : {})} />, { wrapper });
  if (category) press(`category-tile-${category}`);
  press('product-tile-Tee');
}

it("VP1: each variant tile shows the product's photo, hidden from assistive tech", () => {
  drill();
  for (const id of [81, 82, 83]) {
    const tile = within(screen.getByTestId(`variation-tile-${id}`));
    const photo = tile.getByTestId(`variation-tile-${id}-photo`);
    expect(photo.getAttribute('aria-hidden')).toBe('true');
    expect(photo.querySelector('img')?.getAttribute('src')).toBe(tee.images[0].src);
    expect(photo.compareDocumentPosition(tile.getByTestId(`variation-tile-${id}-chips`)) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  }
});

it('VP2: a product without a photo draws no photo on its variant tiles', () => {
  drill(undefined, teeWithoutPhoto);
  expect(screen.getByTestId('variation-tile-81')).toBeTruthy();
  expect(screen.queryByTestId('variation-tile-81-photo')).toBeNull();
});

it("VP3: in the poster layout each variant tile draws the product's photo in its square", () => {
  drill(undefined, tee, 'poster');
  for (const id of [81, 82, 83]) {
    const square = within(screen.getByTestId(`variation-tile-${id}-square`));
    const photo = square.getByTestId(`variation-tile-${id}-photo`);
    expect(photo.querySelector('img')?.getAttribute('src')).toBe(tee.images[0].src);
    expect(screen.queryByTestId(`variation-tile-${id}-fallback`)).toBeNull();
  }
});

it('VP4: in the poster layout a product without a photo draws the initial, no photo', () => {
  drill(undefined, teeWithoutPhoto, 'poster');
  expect(screen.getByTestId('variation-tile-81-fallback')).toBeTruthy();
  expect(screen.queryByTestId('variation-tile-81-photo')).toBeNull();
});

it('DC1: drilled from a category, the crumb reads Categories › Clothing › Tee with the category focused', () => {
  drill('7');
  expect(screen.getByTestId('products-breadcrumb-root').textContent).toBe('Categories');
  const back = screen.getByTestId('products-breadcrumb-back');
  expect(back.textContent).toBe('Clothing');
  expect(screen.getByTestId('products-breadcrumb-here').textContent).toBe('Tee');
  expect(screen.getByTestId('products-breadcrumb-sep-0')).toBeTruthy();
  expect(screen.getByTestId('products-breadcrumb-sep-1')).toBeTruthy();
  expect(document.activeElement).toBe(back);
  expect(screen.queryByTestId('category-crumb')).toBeNull();
});

it('DC2: drilled from All products, the middle crumb reads All products', () => {
  drill('all');
  expect(screen.getByTestId('products-breadcrumb-back').textContent).toBe('All products');
});

it('DC3: the category crumb leaves only the drill', () => {
  drill('7');
  press('products-breadcrumb-back');
  expect(screen.queryByTestId('variations-parent-tile')).toBeNull();
  expect(screen.getByTestId('category-level-parent')).toBeTruthy();
  expect(screen.getByTestId('category-crumb')).toBeTruthy();
});

it('DC4: the Categories crumb goes to the category tiles and closes the drill', () => {
  drill('7');
  press('products-breadcrumb-root');
  expect(screen.getByTestId('category-browse')).toBeTruthy();
  expect(screen.queryByTestId('products-breadcrumb')).toBeNull();
  expect(screen.queryByTestId('category-crumb')).toBeNull();
  press('category-tile-7');
  expect(screen.getByTestId('product-tile-Tee')).toBeTruthy();
  expect(screen.queryByTestId('variations-parent-tile')).toBeNull();
});

it('DC4b: from All products, the Categories crumb closes the drill too', () => {
  drill('all');
  press('products-breadcrumb-root');
  expect(screen.getByTestId('category-browse')).toBeTruthy();
  expect(screen.queryByTestId('products-breadcrumb')).toBeNull();
  press('category-tile-all');
  expect(screen.getByTestId('product-tile-Tee')).toBeTruthy();
  expect(screen.queryByTestId('variations-parent-tile')).toBeNull();
});

it('DC5: at a phone window only the category crumb shows', () => {
  Object.assign(dimensions, { width: 390, height: 844 });
  drill('7');
  expect(screen.queryByTestId('products-breadcrumb-root')).toBeNull();
  expect(screen.getByTestId('products-breadcrumb-back').textContent).toBe('Clothing');
  expect(screen.queryByTestId('products-breadcrumb-sep-0')).toBeNull();
});

it('DC6: outside a category level the crumb stays Products', () => {
  drill();
  expect(screen.getByTestId('products-breadcrumb-back').textContent).toBe('Products');
  expect(screen.queryByTestId('products-breadcrumb-root')).toBeNull();
});
