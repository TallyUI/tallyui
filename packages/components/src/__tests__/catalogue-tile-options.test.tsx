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

const mixed = { ...tee, variation_docs: [
  tee.variation_docs[0],
  { ...tee.variation_docs[1], stock_status: 'outofstock' },
  { ...tee.variation_docs[2], stock_status: 'onbackorder' },
] };

it('IS1: In Stock hides sold-out and backordered options by default', () => {
  render(<Catalogue products={[mixed]} traits={wooProductTraits} currency="EUR" onSelect={vi.fn()} lastSyncedAt={null}
    variationsStyle="drill" showFilterBar filters={{ inStock: true, featured: false, onSale: false }} />, { wrapper });
  const tile = within(screen.getByTestId('product-tile-Tee'));
  expect(tile.queryByText('3 options')).toBeNull();
  expect(tile.queryByText('2 options')).toBeNull();
  press('product-tile-Tee');
  expect(screen.getByTestId('variation-tile-81')).toBeTruthy();
  expect(screen.queryByTestId('variation-tile-82')).toBeNull();
  expect(screen.queryByTestId('variation-tile-83')).toBeNull();
}, 20_000);

it('IS2: In Stock keeps backorders in the drill and both counts when requested', () => {
  render(<Catalogue products={[mixed]} traits={wooProductTraits} currency="EUR" onSelect={vi.fn()} lastSyncedAt={null}
    variationsStyle="drill" showFilterBar filters={{ inStock: true, featured: false, onSale: false }} inStockKeepsBackorder />, { wrapper });
  expect(within(screen.getByTestId('product-tile-Tee')).getByText('2 options')).toBeTruthy();
  press('product-tile-Tee');
  expect(screen.getByTestId('variation-tile-81')).toBeTruthy();
  expect(screen.queryByTestId('variation-tile-82')).toBeNull();
  expect(screen.getByTestId('variation-tile-83')).toBeTruthy();
  expect(within(screen.getByTestId('variations-parent-tile')).getByText('2 options')).toBeTruthy();
}, 20_000);

it('IS3: with In Stock off, the drill shows and counts every option', () => {
  render(<Catalogue products={[mixed]} traits={wooProductTraits} currency="EUR" onSelect={vi.fn()} lastSyncedAt={null}
    variationsStyle="drill" showFilterBar filters={{ inStock: false, featured: false, onSale: false }} inStockKeepsBackorder={false} />, { wrapper });
  expect(within(screen.getByTestId('product-tile-Tee')).getByText('3 options')).toBeTruthy();
  press('product-tile-Tee');
  expect(screen.getByTestId('variation-tile-81')).toBeTruthy();
  expect(screen.getByTestId('variation-tile-82')).toBeTruthy();
  expect(screen.getByTestId('variation-tile-83')).toBeTruthy();
}, 20_000);
