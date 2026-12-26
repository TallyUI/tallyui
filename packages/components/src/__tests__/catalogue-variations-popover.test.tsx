import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { ScrollView } from 'react-native';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ConnectorProvider } from '@tallyui/core';
import { woocommerceConnector, wooProductTraits } from '@tallyui/connector-woocommerce';
import { Popover, PortalHost, Select } from '@tallyui/primitives';
import { Catalogue } from '../sale/catalogue';
import { ShortcutProvider, useShortcut } from '../shell/shortcuts';
import { findFiber } from './fiber';

const dimensions = { width: 1280, height: 800, scale: 1, fontScale: 1 };
vi.mock('react-native', async (importOriginal) => ({
  ...await importOriginal<typeof import('react-native')>(), useWindowDimensions: () => dimensions,
}));
function setWindow(width: number, height: number) {
  Object.assign(dimensions, { width, height });
  vi.stubGlobal('innerHeight', height);
}
beforeEach(() => setWindow(1280, 800));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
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

it.each([[1280, 800], [360, 740]])('K8 / V11: blocks checkout while a variation popover is open at %ix%i', (width, height) => {
  setWindow(width, height);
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

it("V7: the wide variation popover is v2's flat panel: rounded-lg, no shadow", () => {
  mount({ variationsStyle: 'popover' });
  press('product-tile-Tee');
  const panel = findFiber(screen.getByTestId('variation-popover'), (fiber) => fiber.type === Popover.Content);
  expect(panel).toBeTruthy();
  const tokens = String(panel?.memoizedProps?.className ?? '').split(/\s+/);
  expect(tokens).toContain('max-w-80');
  expect(tokens).toContain('rounded-lg');
  expect(tokens).not.toContain('rounded-md');
  expect(tokens.some((name) => name.startsWith('shadow'))).toBe(false);
});

it.each([[360, 740], [844, 390]])('V8: at %ix%i Add stays outside the scrolling options and closes the sheet', (width, height) => {
  setWindow(width, height);
  const { onSelect } = mount({ variationsStyle: 'popover' });
  press('product-tile-Tee');
  const picker = screen.getByTestId('variation-popover');
  const panel = findFiber(picker, (fiber) => fiber.type === Popover.Content);
  expect(String(panel?.memoizedProps?.className).split(/\s+/)).toEqual(expect.arrayContaining(['w-full', 'bottom-0']));
  expect(within(picker).getByText('Tee')).toBeTruthy();
  const options = screen.getByTestId('variation-popover-options');
  expect(options.contains(screen.getByTestId('variation-option-M'))).toBe(true);
  expect(findFiber(options, (fiber) => fiber.type === ScrollView)?.memoizedProps?.className).toContain('shrink');
  expect(screen.queryByTestId('variation-popover-add-to-cart')).toBeNull();
  press('variation-option-M');
  press('variation-option-Red');
  const add = screen.getByTestId('variation-popover-add-to-cart');
  expect(picker.contains(add)).toBe(true);
  expect(findFiber(add, (fiber) => fiber.type === ScrollView)).toBeUndefined();
  expect(onSelect).not.toHaveBeenCalled();
  fireEvent.click(add);
  expect(onSelect).toHaveBeenCalledExactlyOnceWith({ product: tee, variant: variants(tee)[0] });
  expect(screen.queryByTestId('variation-popover')).toBeNull();
});

it('V9: choosing a Select value or pressing Escape closes only the nested sheet', () => {
  setWindow(360, 740);
  const sizes = ['Extra small', 'Extra large'];
  const product = { ...tee, attributes: [{ ...tee.attributes[0], options: sizes }],
    variation_docs: sizes.map((option, i) => ({ ...tee.variation_docs[i], attributes: [{ name: 'Size', option }] })) };
  const { onSelect } = mount({ variationsStyle: 'popover', products: [product] });
  press('product-tile-Tee');
  press('variation-select-Size');
  const list = screen.getByRole('listbox');
  const select = findFiber(list, (fiber) => fiber.type === Select.Content);
  expect(select?.memoizedProps?.presentation).toBe('sheet');
  fireEvent.click(within(list).getByText('Extra large'));
  expect(screen.queryByRole('listbox')).toBeNull();
  expect(screen.getByTestId('variation-select-Size').textContent).toContain('Extra large');
  press('variation-select-Size');
  fireEvent.keyDown(screen.getByRole('listbox'), { key: 'Escape' });
  expect(screen.queryByRole('listbox')).toBeNull();
  expect(screen.getByTestId('variation-select-Size').textContent).toContain('Extra large');
  expect(screen.getByTestId('variation-popover-add-to-cart')).toBeTruthy();
  expect(onSelect).not.toHaveBeenCalled();
});

it('V10: the scrim closes without pressing a tile or adding, and the next product starts unpicked', () => {
  setWindow(360, 740);
  const other = { ...tee, id: 90, name: 'Shirt', variation_docs: tee.variation_docs.map(doc => ({ ...doc, id: doc.id + 10 })) };
  const { onSelect } = mount({ variationsStyle: 'popover', products: [tee, other] });
  press('product-tile-Tee');
  press('variation-option-M');
  expect(screen.getByTestId('variation-option-M').getAttribute('aria-pressed')).toBe('true');
  const click = vi.fn();
  screen.getByTestId('product-tile-Tee').addEventListener('click', click);
  screen.getByTestId('product-tile-Shirt').addEventListener('click', click);
  press('variation-popover-overlay');
  expect(screen.queryByTestId('variation-popover')).toBeNull();
  expect(click).not.toHaveBeenCalled();
  expect(onSelect).not.toHaveBeenCalled();
  press('product-tile-Shirt');
  const picker = screen.getByTestId('variation-popover');
  expect(within(picker).getByText('Shirt')).toBeTruthy();
  expect(picker.querySelector('[aria-pressed="true"]')).toBeNull();
  expect(screen.queryByTestId('variation-popover-add-to-cart')).toBeNull();
});

it('V12: resizing from wide to phone keeps the picker open as a sheet and resets its picks', () => {
  const { view, onSelect } = mount({ variationsStyle: 'popover' });
  press('product-tile-Tee');
  press('variation-option-M');
  expect(screen.getByTestId('variation-option-M').getAttribute('aria-pressed')).toBe('true');
  setWindow(360, 740);
  view.rerender(<Catalogue products={[tee]} traits={wooProductTraits} currency="EUR" onSelect={onSelect}
    lastSyncedAt={null} variationsStyle="popover" />);
  const panel = findFiber(screen.getByTestId('variation-popover'), (fiber) => fiber.type === Popover.Content);
  expect(String(panel?.memoizedProps?.className).split(/\s+/)).toContain('bottom-0');
  expect(screen.getByTestId('variation-option-M').getAttribute('aria-pressed')).toBe('false');
  expect(onSelect).not.toHaveBeenCalled();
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
