import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { ConnectorProvider } from '@tallyui/core';
import { woocommerceConnector, wooProductTraits } from '@tallyui/connector-woocommerce';
import { PortalHost } from '@tallyui/primitives';
import type { TileFields } from '@tallyui/pos';
import { Catalogue } from '../sale/catalogue';

afterEach(cleanup);
const wrapper = ({ children }: { children: ReactNode }) =>
  <ConnectorProvider connector={woocommerceConnector}>{children}<PortalHost /></ConnectorProvider>;

const tee = { id: 80, name: 'Tee', type: 'variable', status: 'publish', attributes: [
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
const solo = { ...tee, id: 100, name: 'Solo', variation_docs: [{ ...tee.variation_docs[0], id: 101 }] };

type Style = 'list' | 'popover' | 'drill';
function mount(props: { variationsStyle?: Style; products?: object[]; tileFields?: Partial<TileFields>; tileLayout?: 'card' | 'poster' } = {}) {
  const onSelect = vi.fn();
  render(<Catalogue products={props.products ?? [tee]} traits={wooProductTraits} currency="EUR" onSelect={onSelect}
    lastSyncedAt={null} variationsStyle={props.variationsStyle} tileFields={props.tileFields} tileLayout={props.tileLayout} />, { wrapper });
}
const press = (testID: string) => fireEvent.click(screen.getByTestId(testID));

it('O1: drill tiles show an option count only for multiple options', () => {
  mount({ variationsStyle: 'drill', products: [tee, solo] });
  expect(within(screen.getByTestId('product-tile-Tee')).getByText('3 options')).toBeTruthy();
  expect(within(screen.getByTestId('product-tile-Solo')).queryByText(/option/)).toBeNull();
}, 20_000);

it('O2: the drill parent tile keeps the option count', () => {
  mount({ variationsStyle: 'drill' });
  press('product-tile-Tee');
  expect(within(screen.getByTestId('variations-parent-tile')).getByText('3 options')).toBeTruthy();
}, 20_000);

it.each(['list', 'popover'] as const)('O3: %s tiles omit the option count', (style) => {
  mount({ variationsStyle: style });
  expect(within(screen.getByTestId('product-tile-Tee')).queryByText(/\d+ options?/)).toBeNull();
}, 20_000);

it('O4: hiding price and name leaves the option count visible', () => {
  mount({ variationsStyle: 'drill', tileFields: { price: false, name: false } });
  expect(within(screen.getByTestId('product-tile-Tee')).getByText('3 options')).toBeTruthy();
}, 20_000);

it('O5: the option count follows the starting price', () => {
  mount({ variationsStyle: 'drill' });
  const text = screen.getByTestId('product-tile-Tee').textContent!;
  expect(text).toMatch(/from [€$]20\.00/);
  expect(text.indexOf('3 options')).toBeGreaterThan(text.indexOf('20.00'));
}, 20_000);

it('O6: with every field off, a drill poster shows a words band only for multiple options', () => {
  mount({ variationsStyle: 'drill', tileLayout: 'poster', products: [tee, solo],
    tileFields: { name: false, price: false, onSale: false, categories: false, sku: false, barcode: false, stock: false } });
  expect(screen.getByTestId('product-tile-Tee-words').textContent).toContain('3 options');
  expect(screen.queryByTestId('product-tile-Solo-words')).toBeNull();
}, 20_000);

it("PT2: in the poster layout the parent tile draws the tapped tile's poster face", () => {
  mount({ variationsStyle: 'drill', tileLayout: 'poster' });
  press('product-tile-Tee');
  const parent = within(screen.getByTestId('variations-parent-tile'));
  expect(parent.getByTestId('variations-parent-tile-face')).toBeTruthy();
  // The face is the tile itself, not inside the card layout's frame (v2 ParentTile is the tapped poster).
  expect(screen.getByTestId('variations-parent-tile-face').parentElement).toBe(screen.getByTestId('variations-parent-tile'));
  expect(parent.getByTestId('variations-parent-tile-stack')).toBeTruthy();
  expect(parent.getByTestId('variations-parent-tile-words').textContent).toContain('3 options');
  // jsdom omits NativeWind classes. Read the rendered className as in catalogue-poster-tile.test.tsx.
  const price = parent.getByText(/\d\.\d\d/);
  const key = Object.keys(price).find((name) => name.startsWith('__reactFiber$'))!;
  type Fiber = { type?: unknown; memoizedProps?: { className?: string }; return?: Fiber };
  let fiber = (price as unknown as Record<string, Fiber>)[key];
  while (fiber && (typeof fiber.type === 'string' || fiber.memoizedProps?.className === undefined)) fiber = fiber.return!;
  expect(fiber?.memoizedProps?.className?.split(/\s+/)).toEqual(expect.arrayContaining(['font-bold', 'text-foreground']));
}, 20_000);

it('PT3: with every field off, the poster parent tile keeps a words band for its options', () => {
  mount({ variationsStyle: 'drill', tileLayout: 'poster',
    tileFields: { name: false, price: false, onSale: false, categories: false, sku: false, barcode: false, stock: false } });
  press('product-tile-Tee');
  expect(screen.getByTestId('variations-parent-tile-words').textContent).toContain('3 options');
}, 20_000);

it('PT4: each drill variant has a poster face and band only in poster layout', () => {
  for (const tileLayout of ['poster', undefined] as const) {
    mount({ variationsStyle: 'drill', tileLayout });
    press('product-tile-Tee');
    for (const { id } of tee.variation_docs) {
      const tile = within(screen.getByTestId(`variation-tile-${id}`));
      for (const part of ['face', 'band']) {
        expect(!!tile.queryByTestId(`variation-tile-${id}-${part}`)).toBe(tileLayout === 'poster');
      }
    }
    cleanup();
  }
}, 20_000);

const mixed = { ...tee, variation_docs: [
  tee.variation_docs[0],
  { ...tee.variation_docs[1], stock_status: 'outofstock' },
  { ...tee.variation_docs[2], stock_status: 'onbackorder' },
] };

it('IS1: In Stock hides sold-out and backordered options by default', () => {
  render(<Catalogue products={[mixed]} traits={wooProductTraits} currency="EUR" onSelect={vi.fn()} lastSyncedAt={null}
    variationsStyle="drill" showFilterBar filters={{ inStock: true, featured: false, onSale: false }} />, { wrapper });
  const tile = within(screen.getByTestId('product-tile-Tee'));
  expect(tile.getByText('3 options')).toBeTruthy();
  press('product-tile-Tee');
  expect(screen.getByTestId('variation-tile-81')).toBeTruthy();
  expect(screen.queryByTestId('variation-tile-82')).toBeNull();
  expect(screen.queryByTestId('variation-tile-83')).toBeNull();
}, 20_000);

it('IS2: In Stock keeps backorders in the drill when requested, and the counts stay on every option', () => {
  render(<Catalogue products={[mixed]} traits={wooProductTraits} currency="EUR" onSelect={vi.fn()} lastSyncedAt={null}
    variationsStyle="drill" showFilterBar filters={{ inStock: true, featured: false, onSale: false }} inStockKeepsBackorder />, { wrapper });
  expect(within(screen.getByTestId('product-tile-Tee')).getByText('3 options')).toBeTruthy();
  press('product-tile-Tee');
  expect(screen.getByTestId('variation-tile-81')).toBeTruthy();
  expect(screen.queryByTestId('variation-tile-82')).toBeNull();
  expect(screen.getByTestId('variation-tile-83')).toBeTruthy();
  expect(within(screen.getByTestId('variations-parent-tile')).getByText('3 options')).toBeTruthy();
}, 20_000);

it('IS3: with In Stock off, the drill shows and counts every option', () => {
  render(<Catalogue products={[mixed]} traits={wooProductTraits} currency="EUR" onSelect={vi.fn()} lastSyncedAt={null}
    variationsStyle="drill" showFilterBar filters={{ inStock: false, featured: false, onSale: false }} inStockKeepsBackorder={false} />, { wrapper });
  expect(within(screen.getByTestId('product-tile-Tee')).getByText('3 options')).toBeTruthy();
  press('product-tile-Tee');
  expect(screen.getByTestId('variation-tile-81')).toBeTruthy();
  expect(screen.getByTestId('variation-tile-82')).toBeTruthy();
  expect(screen.getByTestId('variation-tile-83')).toBeTruthy();
  expect(screen.getByTestId('variation-tile-82').textContent).toContain('Out of Stock');
}, 20_000);

it('IS4: a product whose every option is hidden still opens its drill, its options marked Out of Stock', () => {
  const allOut = { ...tee, stock_status: 'instock',
    variation_docs: tee.variation_docs.map((variation) => ({ ...variation, stock_status: 'outofstock' })) };
  render(<Catalogue products={[allOut]} traits={wooProductTraits} currency="EUR" onSelect={vi.fn()} lastSyncedAt={null}
    variationsStyle="drill" showFilterBar filters={{ inStock: true, featured: false, onSale: false }} />, { wrapper });
  expect(screen.getByTestId('product-tile-Tee')).toBeTruthy();
  press('product-tile-Tee');
  expect(screen.getByTestId('variation-tile-81')).toBeTruthy();
  expect(screen.getByTestId('variation-tile-82')).toBeTruthy();
  expect(screen.getByTestId('variation-tile-83')).toBeTruthy();
  expect(screen.getByTestId('variation-tile-81').textContent).toContain('Out of Stock');
}, 20_000);

it('IS5: turning In Stock off while the drill is open brings the hidden options back', () => {
  const products = [mixed];
  const onSelect = vi.fn();
  const { rerender } = render(<Catalogue products={products} traits={wooProductTraits} currency="EUR" onSelect={onSelect} lastSyncedAt={null}
    variationsStyle="drill" showFilterBar filters={{ inStock: true, featured: false, onSale: false }} />, { wrapper });
  press('product-tile-Tee');
  expect(screen.queryByTestId('variation-tile-82')).toBeNull();
  rerender(<Catalogue products={products} traits={wooProductTraits} currency="EUR" onSelect={onSelect} lastSyncedAt={null}
    variationsStyle="drill" showFilterBar filters={{ inStock: false, featured: false, onSale: false }} />);
  expect(screen.getByTestId('variation-tile-82')).toBeTruthy();
  expect(screen.getByTestId('variation-tile-83')).toBeTruthy();
}, 20_000);
