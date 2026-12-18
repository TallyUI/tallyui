import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { useLayoutEffect, type ReactElement, type ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { ConnectorProvider } from '@tallyui/core';
import { woocommerceConnector, wooProductTraits } from '@tallyui/connector-woocommerce';
import { PortalHost } from '@tallyui/primitives';
import { variantPriceLabel, type TileFields } from '@tallyui/pos';
import { Catalogue } from '../sale/catalogue';
import type { ProductFilterChip } from '../sale/product-filter-bar';

afterEach(cleanup);
const wrapper = ({ children }: { children: ReactNode }) =>
  <ConnectorProvider connector={woocommerceConnector}>{children}<PortalHost /></ConnectorProvider>;

// A Woo variable tee: Size × Colour, with M-Red, S-Blue and an L in "Any colour" (a local group, so #495 asks for it).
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

type Style = 'list' | 'popover' | 'drill';
type CartLine = { productId: string; variantId?: string; quantity: number; custom?: true };
function mount(props: { variationsStyle?: Style; pickAnyOptions?: boolean; products?: object[]; cartLines?: CartLine[];
  tileFields?: Partial<TileFields>; showFilterBar?: boolean; filterChips?: readonly ProductFilterChip[]; showViewToggle?: boolean;
  filterBarAccessory?: ReactNode; filterChipIcon?: (chip: ProductFilterChip) => ReactElement | null } = {}) {
  const onSelect = vi.fn();
  const products = props.products ?? [tee];
  const view = render(<Catalogue products={products} traits={wooProductTraits} currency="EUR" onSelect={onSelect}
    lastSyncedAt={null} variationsStyle={props.variationsStyle} pickAnyOptions={props.pickAnyOptions} cartLines={props.cartLines}
    tileFields={props.tileFields} showFilterBar={props.showFilterBar} filterChips={props.filterChips} showViewToggle={props.showViewToggle}
    filterBarAccessory={props.filterBarAccessory} filterChipIcon={props.filterChipIcon} />, { wrapper });
  return { onSelect, view };
}
const variants = (product: object) => wooProductTraits.getVariants!(product, { currency: 'EUR' });
const press = (testID: string) => fireEvent.click(screen.getByTestId(testID));
const chips = (id: string) => within(screen.getByTestId(`variation-tile-${id}-chips`)).getAllByText(/.+/).map((node) => node.textContent);

it('D1: a variable tile swaps the grid for the parent tile and its variant tiles', () => {
  const { onSelect } = mount({ variationsStyle: 'drill' });
  press('product-tile-Tee');
  expect(screen.getByTestId('variations-parent-tile')).toBeTruthy();
  for (const id of ['81', '82', '83']) expect(screen.getByTestId(`variation-tile-${id}`)).toBeTruthy();
  expect(screen.queryByTestId('product-tile-Tee')).toBeNull();
  expect(screen.queryByLabelText('Choose variant')).toBeNull();
  expect(onSelect).not.toHaveBeenCalled();
});

it('VP1: drilled in, the pills but In Stock are dimmed; back out, they are live', () => {
  mount({ variationsStyle: 'drill', showFilterBar: true, filterChips: ['inStock', 'featured', 'onSale'] });
  const disabled = (chip: ProductFilterChip) => screen.getByTestId(`filter-chip-${chip}`).getAttribute('aria-disabled');
  expect(disabled('featured')).not.toBe('true');
  press('product-tile-Tee');
  expect(disabled('featured')).toBe('true');
  expect(disabled('inStock')).not.toBe('true');
  press('variations-parent-tile');
  expect(disabled('featured')).not.toBe('true');
});

it('VP2: a drill left open when the view switches to table puts the pills back at products level', () => {
  // The drill closes in an effect after the switch, so In Stock's icon reads Featured in every commit that draws the table.
  const inTable: (string | null)[] = [];
  function Probe() {
    useLayoutEffect(() => {
      if (screen.queryByTestId('view-toggle-grid')) inTable.push(screen.getByTestId('filter-chip-featured').getAttribute('aria-disabled'));
    });
    return null;
  }
  mount({ variationsStyle: 'drill', showFilterBar: true, filterChips: ['inStock', 'featured', 'onSale'], showViewToggle: true,
    filterChipIcon: (id) => (id === 'inStock' ? <Probe /> : null) });
  const chip = (id: ProductFilterChip) => screen.getByTestId(`filter-chip-${id}`);
  press('product-tile-Tee');
  expect(chip('featured').getAttribute('aria-disabled')).toBe('true');
  press('view-toggle-table');
  expect(inTable.length).toBeGreaterThan(0);
  expect(inTable).not.toContain('true');
  for (const id of ['featured', 'onSale'] as const) expect(chip(id).getAttribute('aria-disabled')).not.toBe('true');
  expect(chip('featured').getAttribute('aria-pressed')).toBe('false');
  press('filter-chip-featured');
  expect(chip('featured').getAttribute('aria-pressed')).toBe('true');
});

it('VP3: drilled in, the filter bar accessory is dimmed; back out, it is live', () => {
  mount({ variationsStyle: 'drill', showFilterBar: true, filterBarAccessory: <span data-testid="bar-accessory">Saved</span> });
  expect(screen.getByTestId('product-filter-bar-accessory').hasAttribute('inert')).toBe(false);
  press('product-tile-Tee');
  expect(screen.getByTestId('product-filter-bar-accessory').getAttribute('inert')).toBe('');
  press('variations-parent-tile');
  expect(screen.getByTestId('product-filter-bar-accessory').hasAttribute('inert')).toBe(false);
  expect(screen.getByTestId('bar-accessory')).toBeTruthy();
}, 20_000);

it('PT1: in the card layout the parent tile is stacked with its card face', () => {
  mount({ variationsStyle: 'drill' });
  press('product-tile-Tee');
  expect(screen.getByTestId('variations-parent-tile-stack')).toBeTruthy();
  expect(screen.queryByTestId('variations-parent-tile-face')).toBeNull();
}, 20_000);

it('D2: a variant tile shows its option chips in group order and its price', () => {
  mount({ variationsStyle: 'drill' });
  press('product-tile-Tee');
  expect(chips('81')).toEqual(['M', 'Red']);
  const tile = within(screen.getByTestId('variation-tile-81'));
  expect(tile.getByText(variantPriceLabel(variants(tee)[0], 'EUR')!)).toBeTruthy();
  expect(tile.getByText('Tee')).toBeTruthy();
});

it('D3: chips follow the product groups, not the variant attribute order', () => {
  const swapped = { ...tee, variation_docs: [
    { ...tee.variation_docs[0], attributes: [{ name: 'Colour', option: 'Red' }, { name: 'Size', option: 'M' }] },
    ...tee.variation_docs.slice(1)] };
  expect(Object.values(variants(swapped)[0].options!)).toEqual(['Red', 'M']);
  mount({ variationsStyle: 'drill', products: [swapped] });
  press('product-tile-Tee');
  expect(chips('81')).toEqual(['M', 'Red']);
});

it('D4: a variant tile adds that variant once and the drill stays open', () => {
  const { onSelect } = mount({ variationsStyle: 'drill' });
  press('product-tile-Tee');
  press('variation-tile-82');
  expect(onSelect).toHaveBeenCalledExactlyOnceWith({ product: tee, variant: variants(tee)[1] });
  expect(screen.getByTestId('variation-tile-81')).toBeTruthy();
  expect(screen.getByTestId('variations-parent-tile')).toBeTruthy();
});

it('D5: the parent tile goes back to the products', () => {
  mount({ variationsStyle: 'drill' });
  press('product-tile-Tee');
  expect(screen.getByTestId('variations-parent-tile').getAttribute('aria-label')).toBe('Back');
  press('variations-parent-tile');
  expect(screen.getByTestId('product-tile-Tee')).toBeTruthy();
  expect(screen.queryByTestId(/^variation-tile-/)).toBeNull();
  expect(screen.queryByTestId('variations-parent-tile')).toBeNull();
});

it('D6: typing a search leaves the drill', () => {
  mount({ variationsStyle: 'drill' });
  press('product-tile-Tee');
  fireEvent.change(screen.getByPlaceholderText('Search products'), { target: { value: 'Te' } });
  expect(screen.queryByTestId('variations-parent-tile')).toBeNull();
  expect(screen.getByTestId('product-tile-Tee')).toBeTruthy();
});

it('D7: the product leaving the catalogue leaves the drill', () => {
  const { onSelect, view } = mount({ variationsStyle: 'drill' });
  press('product-tile-Tee');
  view.rerender(<Catalogue products={[]} traits={wooProductTraits} currency="EUR" onSelect={onSelect}
    lastSyncedAt={null} variationsStyle="drill" />);
  expect(screen.queryByTestId('variations-parent-tile')).toBeNull();
  expect(screen.queryByTestId(/^variation-tile-/)).toBeNull();
  view.rerender(<Catalogue products={[tee]} traits={wooProductTraits} currency="EUR" onSelect={onSelect}
    lastSyncedAt={null} variationsStyle="drill" />);
  expect(screen.getByTestId('product-tile-Tee')).toBeTruthy();
  expect(onSelect).not.toHaveBeenCalled();
});

it('D8: with pickAnyOptions, the Any variant opens the "Choose options" picker first', () => {
  const { onSelect } = mount({ variationsStyle: 'drill', pickAnyOptions: true });
  press('product-tile-Tee');
  press('variation-tile-83');
  expect(screen.getByLabelText('Choose options')).toBeTruthy();
  expect(onSelect).not.toHaveBeenCalled();
});

it('D9: a single-variant product adds at once', () => {
  const solo = { ...tee, id: 100, name: 'Solo', variation_docs: [{ ...tee.variation_docs[0], id: 101 }] };
  const { onSelect } = mount({ variationsStyle: 'drill', products: [solo] });
  press('product-tile-Solo');
  expect(onSelect).toHaveBeenCalledExactlyOnceWith({ product: solo, variant: variants(solo)[0] });
  expect(screen.queryByTestId('variations-parent-tile')).toBeNull();
});

it("D10: the default 'list' style still opens the variant list", () => {
  const { onSelect } = mount();
  press('product-tile-Tee');
  expect(screen.getByLabelText('Choose variant')).toBeTruthy();
  expect(screen.queryByTestId('variations-parent-tile')).toBeNull();
  expect(onSelect).not.toHaveBeenCalled();
});

it('C1: the drill shows a "Products › name" crumb with its back crumb focused', () => {
  mount({ variationsStyle: 'drill' });
  press('product-tile-Tee');
  const crumb = within(screen.getByTestId('products-breadcrumb'));
  expect(crumb.getByText('Products')).toBeTruthy();
  expect(crumb.getByText('Tee')).toBeTruthy();
  expect(document.activeElement).toBe(screen.getByTestId('products-breadcrumb-back'));
});

it('C2: the Products crumb goes back to the products', () => {
  mount({ variationsStyle: 'drill' });
  press('product-tile-Tee');
  press('products-breadcrumb-back');
  expect(screen.queryByTestId('variations-parent-tile')).toBeNull();
  expect(screen.queryByTestId('products-breadcrumb')).toBeNull();
  expect(screen.getByTestId('product-tile-Tee')).toBeTruthy();
});

it('C3: Escape inside the drill goes back to the products', () => {
  mount({ variationsStyle: 'drill' });
  press('product-tile-Tee');
  fireEvent.keyDown(screen.getByTestId('variation-tile-81'), { key: 'Escape' });
  expect(screen.queryByTestId('variations-parent-tile')).toBeNull();
  expect(screen.getByTestId('product-tile-Tee')).toBeTruthy();
});

it('C4: in a category level, the drill hides the category crumb and Escape leaves only the drill', () => {
  // The smallest fixture change for C4: the tee in a category, so a level can hold a variable product.
  const filedTee = { ...tee, categories: [{ id: 7, name: 'Clothing' }] };
  render(<Catalogue products={[filedTee]} traits={wooProductTraits} currency="EUR" onSelect={vi.fn()} lastSyncedAt={null}
    variationsStyle="drill" showCategoryNav categoryBrowse="tiles" />, { wrapper });
  press('category-tile-7');
  press('product-tile-Tee');
  expect(screen.getByTestId('products-breadcrumb')).toBeTruthy();
  expect(screen.queryByTestId('category-crumb')).toBeNull();
  fireEvent.keyDown(screen.getByTestId('variation-tile-81'), { key: 'Escape' });
  expect(screen.queryByTestId('variations-parent-tile')).toBeNull();
  expect(screen.getByTestId('category-level-parent')).toBeTruthy();
  expect(screen.getByTestId('category-crumb')).toBeTruthy();
  fireEvent.keyDown(screen.getByTestId('product-tile-Tee'), { key: 'Escape' });
  expect(screen.getByTestId('category-browse')).toBeTruthy();
  expect(screen.queryByTestId('category-crumb')).toBeNull();
});

it("C5: the default 'list' style draws no Products crumb", () => {
  mount();
  press('product-tile-Tee');
  expect(screen.queryByTestId('products-breadcrumb')).toBeNull();
});

it("C6: in the tiles browse the footer tally counts a drill's options, then the level's products", () => {
  const filedTee = { ...tee, categories: [{ id: 7, name: 'Clothing' }] };
  render(<Catalogue products={[filedTee]} traits={wooProductTraits} currency="EUR" onSelect={vi.fn()} lastSyncedAt={null}
    variationsStyle="drill" showCategoryNav categoryBrowse="tiles" />, { wrapper });
  press('category-tile-7');
  expect(screen.getByTestId('category-browse-footer').textContent).toBe('Showing 1 of 1');
  press('product-tile-Tee');
  expect(screen.getByTestId('category-browse-footer').textContent).toBe('3 options');
  press('variations-parent-tile');
  expect(screen.getByTestId('category-browse-footer').textContent).toBe('Showing 1 of 1');
});

// 4.1c: the drill's stacked tile (v2 product-tile.tsx:54,76) and each variant's in-cart count (v2 variation-tile.tsx:176-177).
const solo = { ...tee, id: 100, name: 'Solo', variation_docs: [{ ...tee.variation_docs[0], id: 101 }] };
const stackIds = (name: string) => [`product-tile-${name}-stack`, `product-tile-${name}-stack-far`, `product-tile-${name}-stack-near`];
const teeLines: CartLine[] = [{ productId: '80', variantId: '81', quantity: 2 }, { productId: '80', variantId: '82', quantity: 1 },
  { productId: '80', quantity: 5, custom: true }];

it('S1: in drill style a variable tile is stacked and a single-variant tile is not', () => {
  mount({ variationsStyle: 'drill', products: [tee, solo] });
  for (const id of stackIds('Tee')) expect(screen.getByTestId(id)).toBeTruthy();
  for (const id of stackIds('Solo')) expect(screen.queryByTestId(id)).toBeNull();
}, 20_000);

it.each(['list', 'popover'] as const)("S2: in '%s' style the variable tile has no stack", (style) => {
  mount({ variationsStyle: style });
  expect(screen.getByTestId('product-tile-Tee')).toBeTruthy();
  expect(screen.queryByTestId('product-tile-Tee-stack')).toBeNull();
}, 20_000);

it("S3: each variant tile counts that variant's non-custom lines; the parent tile shows no count", () => {
  mount({ variationsStyle: 'drill', cartLines: teeLines });
  press('product-tile-Tee');
  expect(screen.getByTestId('variation-tile-81-in-cart').textContent).toBe('2');
  expect(screen.getByTestId('variation-tile-82-in-cart').textContent).toBe('1');
  expect(screen.queryByTestId('variation-tile-83-in-cart')).toBeNull();
  const parent = within(screen.getByTestId('variations-parent-tile'));
  expect(parent.queryByLabelText(/in cart/)).toBeNull();
  expect(parent.queryByText(/^\d+$/)).toBeNull();
}, 20_000);

it('S3b: a custom line counts for no variant, even with a variantId', () => {
  mount({ variationsStyle: 'drill', cartLines: [{ productId: '80', variantId: '83', quantity: 5, custom: true }] });
  press('product-tile-Tee');
  expect(screen.queryByTestId('variation-tile-83-in-cart')).toBeNull();
}, 20_000);

it('S4: a line without variantId counts on the product tile and on no variant tile', () => {
  mount({ variationsStyle: 'drill', cartLines: [{ productId: '80', quantity: 4 }] });
  expect(screen.getByTestId('in-cart-80').textContent).toBe('4');
  press('product-tile-Tee');
  expect(screen.queryAllByTestId(/^variation-tile-.*-in-cart$/)).toHaveLength(0);
}, 20_000);

it("S5: back in the grid, the product tile still shows the product's total", () => {
  mount({ variationsStyle: 'drill', cartLines: teeLines });
  press('product-tile-Tee');
  press('variations-parent-tile');
  expect(screen.getByTestId('in-cart-80').textContent).toBe('3');
}, 20_000);

// T8 (#1947, 02c.2): the parent tile draws the tapped tile's own words (v2 ParentTile, useProductWords), so the price stays.
const whole = (text: string) => (_: string, node: Element | null) =>
  node?.textContent === text && !Array.from(node.children).some((child) => child.textContent === text);
const tilePrice = (testID: string) =>
  within(screen.getByTestId(testID)).getByText(whole('from $20.00')).textContent;

it('P1: the parent tile shows the price the tapped tile showed', () => {
  mount({ variationsStyle: 'drill' });
  const before = tilePrice('product-tile-Tee');
  expect(before).toBe('from $20.00');
  press('product-tile-Tee');
  expect(within(screen.getByTestId('variations-parent-tile')).getByText(whole(before!))).toBeTruthy();
}, 20_000);

it('P2: the parent tile keeps the title and its Back label', () => {
  mount({ variationsStyle: 'drill' });
  press('product-tile-Tee');
  const parent = screen.getByTestId('variations-parent-tile');
  expect(within(parent).getByText('Tee')).toBeTruthy();
  expect(parent.getAttribute('aria-label')).toBe('Back');
}, 20_000);

it('P3: with the Tile Fields price off, the parent tile shows no price', () => {
  mount({ variationsStyle: 'drill', tileFields: { price: false } });
  press('product-tile-Tee');
  const parent = within(screen.getByTestId('variations-parent-tile'));
  expect(parent.getByText('Tee')).toBeTruthy();
  expect(parent.queryByText(/\d\.\d\d/)).toBeNull();
}, 20_000);
