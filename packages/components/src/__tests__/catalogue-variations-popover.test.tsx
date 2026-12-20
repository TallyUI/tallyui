import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { ConnectorProvider } from '@tallyui/core';
import { woocommerceConnector, wooProductTraits } from '@tallyui/connector-woocommerce';
import { Popover, PortalHost } from '@tallyui/primitives';
import { Catalogue } from '../sale/catalogue';
import { ShortcutProvider, useShortcut } from '../shell/shortcuts';
import { findFiber } from './fiber';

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
// The same product with no variation attributes: no option groups, so the popover falls back to the list.
const plain = { ...tee, id: 90, name: 'Plain', attributes: [],
  variation_docs: tee.variation_docs.map((doc) => ({ ...doc, id: doc.id + 10, attributes: [] })) };

function mount(props: { variationsStyle?: 'list' | 'popover'; pickAnyOptions?: boolean; products?: object[] } = {}) {
  const onSelect = vi.fn();
  const products = props.products ?? [tee];
  const view = render(<Catalogue products={products} traits={wooProductTraits} currency="EUR" onSelect={onSelect}
    lastSyncedAt={null} variationsStyle={props.variationsStyle} pickAnyOptions={props.pickAnyOptions} />, { wrapper });
  return { onSelect, view };
}
const variants = (product: object) => wooProductTraits.getVariants!(product, { currency: 'EUR' });
const press = (testID: string) => fireEvent.click(screen.getByTestId(testID));

it('keeps the variation overlay out of the tab order and hidden from screen readers', () => {
  mount({ variationsStyle: 'popover' });
  press('product-tile-Tee');
  const overlay = screen.getByTestId('variation-popover-overlay');
  expect(overlay.getAttribute('tabindex')).toBe('-1');
  expect(overlay.getAttribute('aria-hidden')).toBe('true');
});

it('K8 blocks checkout while a variation popover is open', () => {
  const run = vi.fn();
  function Checkout() {
    useShortcut('sale.checkout', run);
    return null;
  }
  render(<ShortcutProvider><Checkout /><Catalogue products={[tee]} traits={wooProductTraits} currency="EUR"
    onSelect={vi.fn()} lastSyncedAt={null} variationsStyle="popover" /></ShortcutProvider>, { wrapper });
  const altP = () => fireEvent.keyDown(document.body, { code: 'KeyP', key: 'p', altKey: true });
  press('product-tile-Tee');
  expect(altP()).toBe(true);
  expect(run).not.toHaveBeenCalled();
  press('variation-popover-overlay');
  expect(screen.queryByTestId('variation-popover')).toBeNull();
  expect(altP()).toBe(false);
  expect(run).toHaveBeenCalledTimes(1);
});

it('K11 releases the block when the open popover stops rendering', () => {
  const run = vi.fn();
  function Checkout() {
    useShortcut('sale.checkout', run);
    return null;
  }
  const catalogue = (product: typeof tee) => <ShortcutProvider><Checkout /><Catalogue products={[product]}
    traits={wooProductTraits} currency="EUR" onSelect={vi.fn()} lastSyncedAt={null} variationsStyle="popover" /></ShortcutProvider>;
  const { rerender } = render(catalogue(tee), { wrapper });
  const altP = () => fireEvent.keyDown(document.body, { code: 'KeyP', key: 'p', altKey: true });
  press('product-tile-Tee');
  expect(screen.getByTestId('variation-popover')).toBeTruthy();
  expect(altP()).toBe(true);
  expect(run).not.toHaveBeenCalled();
  rerender(catalogue({ ...tee, attributes: [], variation_docs: tee.variation_docs.map(doc => ({ ...doc, attributes: [] })) }));
  expect(screen.queryByTestId('variation-popover')).toBeNull();
  expect(altP()).toBe(false);
  expect(run).toHaveBeenCalledTimes(1);
});

it("opens the popover from a tile, adds the picked variant only on Add, and closes", () => {
  const { onSelect } = mount({ variationsStyle: 'popover' });
  press('product-tile-Tee');
  expect(screen.getByTestId('variation-popover')).toBeTruthy();
  expect(screen.queryByLabelText('Choose variant')).toBeNull();
  press('variation-option-M');
  press('variation-option-Red');
  expect(onSelect).not.toHaveBeenCalled();
  press('variation-popover-add-to-cart');
  expect(onSelect).toHaveBeenCalledExactlyOnceWith({ product: tee, variant: variants(tee)[0] });
  expect(screen.queryByTestId('variation-popover')).toBeNull();
  expect(screen.queryByLabelText('Choose options')).toBeNull();
});

it("the variation popover is v2's flat panel: rounded-lg, no shadow", () => {
  mount({ variationsStyle: 'popover' });
  press('product-tile-Tee');
  const panel = findFiber(screen.getByTestId('variation-popover'), (fiber) => fiber.type === Popover.Content);
  expect(panel).toBeTruthy();
  const tokens = String(panel?.memoizedProps?.className ?? '').split(/\s+/);
  expect(tokens).toContain('rounded-lg');
  expect(tokens).not.toContain('rounded-md');
  expect(tokens.some((name) => name.startsWith('shadow'))).toBe(false);
});

it('keeps the list chooser with the default style', () => {
  const { onSelect } = mount();
  press('product-tile-Tee');
  expect(screen.getByLabelText('Choose variant')).toBeTruthy();
  expect(screen.queryByTestId('variation-popover')).toBeNull();
  expect(onSelect).not.toHaveBeenCalled();
});

it('falls back to the list chooser for a product with no option groups', () => {
  mount({ variationsStyle: 'popover', products: [plain] });
  press('product-tile-Plain');
  expect(screen.getByLabelText('Choose variant')).toBeTruthy();
  expect(screen.queryByTestId('variation-popover')).toBeNull();
});

it('selects a product with one variant entry at once, even one with options, and opens no popover', () => {
  const solo = { ...tee, id: 100, name: 'Solo', variation_docs: [{ ...tee.variation_docs[0], id: 101 }] };
  const { onSelect } = mount({ variationsStyle: 'popover', products: [solo] });
  expect(variants(solo)[0].options).toEqual({ Size: 'M', Colour: 'Red' });
  press('product-tile-Solo');
  expect(screen.queryByTestId('variation-popover')).toBeNull();
  expect(onSelect).toHaveBeenCalledExactlyOnceWith({ product: solo, variant: variants(solo)[0] });
});

it('with pickAnyOptions, Add on the Any variant passes its picks with no "Choose options" step', () => {
  const { onSelect } = mount({ variationsStyle: 'popover', pickAnyOptions: true });
  press('product-tile-Tee');
  press('variation-option-L');
  press('variation-option-Blue');
  press('variation-popover-add-to-cart');
  expect(onSelect).toHaveBeenCalledExactlyOnceWith({ product: tee, variant: variants(tee)[2], picks: { Colour: 'Blue' } });
  expect(screen.queryByLabelText('Choose options')).toBeNull();
  expect(screen.queryByTestId('variation-popover')).toBeNull();
});

it('a press outside closes the popover without adding', () => {
  const { onSelect } = mount({ variationsStyle: 'popover' });
  press('product-tile-Tee');
  press('variation-popover-overlay');
  expect(screen.queryByTestId('variation-popover')).toBeNull();
  expect(onSelect).not.toHaveBeenCalled();
});

it('closes the popover when its product leaves the catalogue', () => {
  const { onSelect, view } = mount({ variationsStyle: 'popover' });
  press('product-tile-Tee');
  expect(screen.getByTestId('variation-popover')).toBeTruthy();
  view.rerender(<Catalogue products={[]} traits={wooProductTraits} currency="EUR" onSelect={onSelect}
    lastSyncedAt={null} variationsStyle="popover" />);
  expect(screen.queryByTestId('variation-popover')).toBeNull();
  expect(onSelect).not.toHaveBeenCalled();
});
