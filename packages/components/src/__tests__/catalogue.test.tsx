import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { ComponentProps, ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ConnectorProvider, type ProductTerm } from '@tallyui/core';
import { PortalHost } from '@tallyui/primitives';
import { medusaConnector } from '@tallyui/connector-medusa';
import { wooProductTraits } from '@tallyui/connector-woocommerce';
import { I18nProvider } from '../i18n';
import { Catalogue, formatStockSyncTime } from '../sale/catalogue';
import type { CategoryNavProps, ProductGrid, ProductStockBadge, ProductTableProps, ViewToggleProps } from '../product';

// Ported from medusapos/app `563b03c4` `tests/catalogue.test.tsx` (ADR-052, TV6b). Mocks the sibling
// product/input/ui modules the same way medusapos mocked `@tallyui/components`: the tile is composed
// directly in catalogue.tsx (ProductCard has no children slot), so only ProductTitle and ProductStockBadge
// need to render real content for the tests below.
// Loading with no items, the table view renders the real ProductTable, so its header and skeleton rows can be read.
vi.mock('../product', async () => {
  const { ProductTable: ActualProductTable } = await vi.importActual<typeof import('../product/product-table')>('../product/product-table');
  return {
  CategoryNav: ({ categories, selectedId, onSelect }: CategoryNavProps) => (
    <div data-testid="category-nav">
      {categories.map(({ id, name }) => (
        <button key={id} data-testid={`category-${id}`} aria-pressed={selectedId === id} onClick={() => onSelect(id)}>{name}</button>
      ))}
    </div>
  ),
  ViewToggle: ({ value, onChange, variant }: ViewToggleProps) => (
    <div data-testid="view-toggle" data-variant={variant}>
      {(['grid', 'table'] as const).map((view) => (
        <button key={view} data-testid={`view-toggle-${view}`} aria-pressed={value === view} onClick={() => onChange(view)}>{view}</button>
      ))}
    </div>
  ),
  ProductTable: ({ items, sort, sortItems, onSortChange, onSelect, emptyState, showThumbnail, showAddButton, cartQuantity, ...rest }: ProductTableProps) => rest.loading && !items.length
    ? <ActualProductTable {...{ items, sort, sortItems, onSortChange, onSelect, emptyState, showThumbnail, showAddButton, cartQuantity, ...rest }} /> : (
    <div data-testid="table" data-sort-items={String(sortItems)} data-show-thumbnail={showThumbnail} data-show-add-button={showAddButton}>
      <button data-testid="table-sort" onClick={() => onSortChange?.({ field: 'name', dir: sort?.dir === 'asc' ? 'desc' : 'asc' })}>Sort</button>
      {items.length ? items.map((item) => <button key={item.id} data-testid={`table-row-${item.id}`} data-in-cart={cartQuantity?.(item)}
        onClick={() => onSelect?.(item)}>{item.title}</button>) : emptyState}
    </div>
  ),
  ProductGrid: ({ items, renderItem, emptyState, numColumns }: ComponentProps<typeof ProductGrid>) => (
    <div data-testid="grid" data-columns={numColumns}>
      {items.length ? items.map((item: { id: string }, index: number) => <div key={item.id}>{renderItem(item, index)}</div>) : emptyState}
    </div>
  ),
  ProductImage: () => null,
  ProductTitle: ({ doc }: { doc: { title?: ReactNode } }) => <span>{doc.title}</span>,
  ProductPrice: () => null,
  ProductStockBadge: ({ doc, showAsOf }: ComponentProps<typeof ProductStockBadge>) => (
    <span data-testid={`stock-badge-${doc.id}`} data-as-of={String(showAsOf)}>{traits.getStock(doc).status}</span>
  ),
  };
});
vi.mock('../input', () => ({
  SearchInput: ({ value, onChangeText, onSubmitEditing, placeholder, autoFocus }:
    { value: string; onChangeText: (text: string) => void; onSubmitEditing?: (event: unknown) => void; placeholder?: string; autoFocus?: boolean }) => (
    <input value={value} placeholder={placeholder} autoFocus={autoFocus}
      onChange={(event) => onChangeText(event.target.value)}
      onKeyDown={(event) => { if (event.key === 'Enter') onSubmitEditing?.({}); }} />
  ),
}));
vi.mock('../ui', async (importOriginal) => ({
  ...await importOriginal<typeof import('../ui')>(),
  VStack: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
}));

const traits = medusaConnector.traits.product;
const brand = (id: string, name: string): ProductTerm => ({ group: 'f2', groupName: 'Brand', id, name });
const colour = (id: string, name: string): ProductTerm => ({ group: 'f1', groupName: 'Colour', id, name });
const TERMS: Record<string, ProductTerm[]> = {
  hat: [brand('a1', 'Acme'), colour('blue', 'Blue')],
  shirt: [brand('a1', 'Acme'), colour('red', 'Red')],
  mug: [brand('z1', 'Zest'), colour('blue', 'Blue')],
};
const termTraits = { ...traits, getTerms: (doc: { id: string }) => TERMS[doc.id] ?? [] };
const products = [
  { id: 'hat', title: 'Blue Hat', status: 'published', variants: [
    { id: 'hat-one', title: 'One size', sku: 'LARGE-CODE', barcode: '111',
      prices: [{ amount: 10, currency_code: 'eur' }], manage_inventory: false },
  ] },
  { id: 'shirt', title: 'Red Shirt', status: 'published', variants: [
    { id: 'small', title: 'Small', sku: 'SHIRT-S', barcode: '222',
      prices: [{ amount: 20, currency_code: 'eur' }], manage_inventory: false },
    { id: 'large', title: 'Large', sku: 'SHIRT-L', barcode: 'LARGE-CODE',
      prices: [{ amount: 25, currency_code: 'eur' }], manage_inventory: true, inventory_quantity: 0 },
  ] },
];

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function mount(items = products, lastSyncedAt: Date | null = null, lastStockCheckAt: Date | null = null, hour12?: boolean, minCodeLength?: number, onCodeMiss?: (code: string) => void,
  affixes: { codePrefix?: string; codeSuffix?: string } = {}) {
  const onSelect = vi.fn();
  render(<Catalogue products={items} traits={traits} currency="EUR" onSelect={onSelect} statusText="Synced"
    lastSyncedAt={lastSyncedAt} lastStockCheckAt={lastStockCheckAt} hour12={hour12} minCodeLength={minCodeLength} onCodeMiss={onCodeMiss}
    codePrefix={affixes.codePrefix} codeSuffix={affixes.codeSuffix} />);
  const input = screen.getByPlaceholderText('Search products') as HTMLInputElement;
  return { input, onSelect };
}

// A dedicated product/variant pair per code length, used by the minCodeLength and scanner-affix tests below.
const scanCodes = [
  { id: 'scan', title: 'Scan Test', status: 'published', variants: [
    { id: 'scan-short', title: 'Short', sku: 'SHORT', barcode: 'ABCDE',
      prices: [{ amount: 5, currency_code: 'eur' }], manage_inventory: false },
    { id: 'scan-long', title: 'Long', sku: 'LONGCODE', barcode: 'ABCDEFGH',
      prices: [{ amount: 5, currency_code: 'eur' }], manage_inventory: false },
  ] },
];
// A till's scanner prefix and suffix, as v2's Barcode Scanner settings.
const AFFIXES = { codePrefix: '#', codeSuffix: '!' };

describe('Catalogue', () => {
  it('follows a 24-hour device clock and drops AM/PM', () => {
    const time = new Date(2026, 8, 24, 10, 42);
    expect(formatStockSyncTime(time, 'en-US', false, time)).toBe('10:42');
  });
  it('follows a 12-hour device clock and keeps AM/PM', () => {
    const time = new Date(2026, 8, 24, 10, 42);
    expect(formatStockSyncTime(time, 'en-US', true, time)).toMatch(/^10:42[  ]?AM$/);
  });
  it('does not pad the hour on a 12-hour device clock', () => {
    const time = new Date(2026, 8, 24, 2, 49);
    const label = formatStockSyncTime(time, 'en-US', true, time);
    expect(label).toBe('2:49 AM');
    expect(label).not.toContain('02:49');
  });
  it('keeps the locale default when the device reports no clock preference', () => {
    const time = new Date(2026, 8, 24, 10, 42);
    expect(formatStockSyncTime(time, 'en-US', undefined, time)).toMatch(/^10:42[  ]?AM$/);
  });
  it('shows the time only when the time is on the same device-local day as now', () => {
    const time = new Date(2026, 8, 24, 16, 5);
    const now = new Date(2026, 8, 24, 23, 59);
    expect(formatStockSyncTime(time, 'en-US', false, now)).toBe('16:05');
  });
  it('adds a short date ahead of the time when the time is not on the same device-local day as now', () => {
    const time = new Date(2026, 8, 23, 16, 5);
    const now = new Date(2026, 8, 24, 0, 1);
    const dateLabel = time.toLocaleDateString('en-US', { day: 'numeric', month: 'short' });
    expect(formatStockSyncTime(time, 'en-US', false, now)).toBe(`${dateLabel}, 16:05`);
  });
  it('joins the date and time of another day as the locale does, not with a fixed comma', () => {
    const time = new Date(2026, 8, 23, 16, 5);
    const now = new Date(2026, 8, 24, 0, 1);
    const intl = (l: string) => new Intl.DateTimeFormat(l, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: false }).format(time);
    expect(formatStockSyncTime(time, 'ja', false, now)).toBe(intl('ja'));
    expect(formatStockSyncTime(time, 'ja', false, now)).not.toContain(', ');
  });
  it('formats a French date and time of another day together in French', () => {
    const time = new Date(2026, 8, 23, 16, 5);
    const now = new Date(2026, 8, 24, 0, 1);
    const intl = (l: string) => new Intl.DateTimeFormat(l, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: false }).format(time);
    expect(formatStockSyncTime(time, 'fr', false, now)).toBe(intl('fr'));
    expect(formatStockSyncTime(time, 'fr', false, now)).toContain('sept.');
  });
  // Not ported from medusapos: "shows the last successful sync time with each stock label
  // (uses24hourClock=%s)" drove Catalogue's own device-clock reading (expo-localization's
  // getCalendars()), which TV6b replaced with an `hour12` prop the app now computes and passes
  // in (ADR-052). Replaced by the test below, which checks the prop is threaded through.
  it('passes hour12 through to the stock-as-of time', () => {
    const time = new Date();
    time.setHours(10, 42, 0, 0);
    const expected12 = formatStockSyncTime(time, undefined, true, time);
    const expected24 = formatStockSyncTime(time, undefined, false, time);
    expect(expected12).not.toBe(expected24);
    mount(products, time, null, true);
    fireEvent.click(screen.getByTestId('product-tile-Red Shirt'));
    expect(within(screen.getByLabelText('Choose variant')).getByText(`In Stock · as of ${expected12}`)).toBeTruthy();
    cleanup();
    mount(products, time, null, false);
    fireEvent.click(screen.getByTestId('product-tile-Red Shirt'));
    expect(within(screen.getByLabelText('Choose variant')).getByText(`In Stock · as of ${expected24}`)).toBeTruthy();
  });
  it('formats the previous stock sync in the app language in the variant chooser', () => {
    const time = new Date(2025, 1, 12, 10, 42);
    render(<I18nProvider locale="fr">
      <Catalogue products={products} traits={traits} currency="EUR" onSelect={vi.fn()} statusText="Synced"
        lastSyncedAt={time} lastStockCheckAt={null} hour12={false} />
    </I18nProvider>);
    fireEvent.click(screen.getByTestId('product-tile-Red Shirt'));
    const chooser = within(screen.getByLabelText('Choose variant'));
    expect(chooser.getByText(`In Stock · as of ${formatStockSyncTime(time, 'fr', false)}`)).toBeTruthy();
    expect(chooser.queryByText(`In Stock · as of ${formatStockSyncTime(time, 'en', false)}`)).toBeNull();
  });
  it('dates stock by the later of the catalogue sync and the persisted stock check, checked later', () => {
    const synced = new Date('2026-09-24T09:15:00Z');
    const checked = new Date('2026-09-24T10:42:00Z');
    mount(products, synced, checked);
    fireEvent.click(screen.getByTestId('product-tile-Red Shirt'));
    const chooser = within(screen.getByLabelText('Choose variant'));
    expect(chooser.getByText(`In Stock · as of ${formatStockSyncTime(checked)}`)).toBeTruthy();
    expect(chooser.queryByText(`In Stock · as of ${formatStockSyncTime(synced)}`)).toBeNull();
  });
  it('dates stock by the later of the catalogue sync and the persisted stock check, synced later', () => {
    const checked = new Date('2026-09-24T09:15:00Z');
    const synced = new Date('2026-09-24T10:42:00Z');
    mount(products, synced, checked);
    fireEvent.click(screen.getByTestId('product-tile-Red Shirt'));
    const chooser = within(screen.getByLabelText('Choose variant'));
    expect(chooser.getByText(`In Stock · as of ${formatStockSyncTime(synced)}`)).toBeTruthy();
    expect(chooser.queryByText(`In Stock · as of ${formatStockSyncTime(checked)}`)).toBeNull();
  });
  it('shows a short date as well as the time when the winning sync is from yesterday', () => {
    const yesterday = new Date(Date.now() - 24 * 60 * 60 * 1000);
    mount(products, null, yesterday);
    fireEvent.click(screen.getByTestId('product-tile-Red Shirt'));
    const chooser = within(screen.getByLabelText('Choose variant'));
    const expected = formatStockSyncTime(yesterday);
    expect(expected).toContain(',');
    expect(chooser.getByText(`In Stock · as of ${expected}`)).toBeTruthy();
  });
  it("shows only the time when the winning sync is from today", () => {
    const today = new Date();
    mount(products, null, today);
    fireEvent.click(screen.getByTestId('product-tile-Red Shirt'));
    const chooser = within(screen.getByLabelText('Choose variant'));
    const expected = formatStockSyncTime(today);
    expect(expected).not.toContain(',');
    expect(chooser.getByText(`In Stock · as of ${expected}`)).toBeTruthy();
  });
  it('filters products through search and shows matching counts', () => {
    const { input } = mount();
    expect(document.activeElement).toBe(input);
    fireEvent.change(input, { target: { value: 'red' } });
    expect(screen.getByTestId('product-tile-Red Shirt')).toBeTruthy();
    expect(screen.queryByTestId('product-tile-Blue Hat')).toBeNull();
    expect(screen.getByText('Synced · 1 matching')).toBeTruthy();
  });
  it('submits a barcode across all variants, preferring it over another product SKU, and clears search', () => {
    const { input, onSelect } = mount();
    fireEvent.change(input, { target: { value: ' large-code ' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onSelect).toHaveBeenCalledExactlyOnceWith({
      product: products[1], variant: traits.getVariants!(products[1])[1],
    });
    expect(input.value).toBe('');
    expect(screen.getByTestId('product-tile-Blue Hat')).toBeTruthy();
    expect(screen.getByTestId('product-tile-Red Shirt')).toBeTruthy();
  });
  it('leaves a code shorter than minCodeLength as a plain search, even though it matches', () => {
    const { input, onSelect } = mount(scanCodes, null, null, undefined, 8);
    fireEvent.change(input, { target: { value: 'ABCDE' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onSelect).not.toHaveBeenCalled();
    expect(input.value).toBe('ABCDE');
  });
  it('still does a code lookup at or above minCodeLength', () => {
    const { input, onSelect } = mount(scanCodes, null, null, undefined, 8);
    fireEvent.change(input, { target: { value: 'ABCDEFGH' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onSelect).toHaveBeenCalledExactlyOnceWith({
      product: scanCodes[0], variant: traits.getVariants!(scanCodes[0])[1],
    });
    expect(input.value).toBe('');
  });
  it('selects a short code as before when minCodeLength is unset', () => {
    const { input, onSelect } = mount(scanCodes);
    fireEvent.change(input, { target: { value: 'ABCDE' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onSelect).toHaveBeenCalledExactlyOnceWith({
      product: scanCodes[0], variant: traits.getVariants!(scanCodes[0])[0],
    });
    expect(input.value).toBe('');
  });
  it('does not count surrounding whitespace towards minCodeLength', () => {
    const { input, onSelect } = mount(scanCodes, null, null, undefined, 8);
    fireEvent.change(input, { target: { value: '   ABCDE   ' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onSelect).not.toHaveBeenCalled();
    expect(input.value).toBe('   ABCDE   ');
  });
  it('reports the trimmed unknown code and leaves the search intact', () => {
    const onCodeMiss = vi.fn();
    const { input, onSelect } = mount(products, null, null, undefined, undefined, onCodeMiss);
    fireEvent.change(input, { target: { value: ' nope-123 ' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onCodeMiss).toHaveBeenCalledExactlyOnceWith('nope-123');
    expect(onSelect).not.toHaveBeenCalled();
    expect(input.value).toBe(' nope-123 ');
  });
  it('selects a matching barcode without reporting a miss', () => {
    const onCodeMiss = vi.fn();
    const { input, onSelect } = mount(products, null, null, undefined, undefined, onCodeMiss);
    fireEvent.change(input, { target: { value: ' large-code ' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onSelect).toHaveBeenCalledExactlyOnceWith({
      product: products[1], variant: traits.getVariants!(products[1])[1],
    });
    expect(input.value).toBe('');
    expect(onCodeMiss).not.toHaveBeenCalled();
  });
  it('does not report a miss below minCodeLength', () => {
    const onCodeMiss = vi.fn();
    const { input } = mount(scanCodes, null, null, undefined, 8, onCodeMiss);
    fireEvent.change(input, { target: { value: 'ZZZZZ' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onCodeMiss).not.toHaveBeenCalled();
  });
  it('does not report a miss for whitespace alone', () => {
    const onCodeMiss = vi.fn();
    const { input } = mount(products, null, null, undefined, undefined, onCodeMiss);
    fireEvent.change(input, { target: { value: '   ' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onCodeMiss).not.toHaveBeenCalled();
  });
  it('reports a miss at exactly minCodeLength', () => {
    const onCodeMiss = vi.fn();
    const { input } = mount(scanCodes, null, null, undefined, 8, onCodeMiss);
    fireEvent.change(input, { target: { value: 'ZZZZZZZZ' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onCodeMiss).toHaveBeenCalledExactlyOnceWith('ZZZZZZZZ');
  });
  it('strips the scanner prefix and suffix before the code lookup (A1)', () => {
    const { input, onSelect } = mount(scanCodes, null, null, undefined, undefined, undefined, AFFIXES);
    fireEvent.change(input, { target: { value: '#ABCDE!' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onSelect).toHaveBeenCalledExactlyOnceWith({
      product: scanCodes[0], variant: traits.getVariants!(scanCodes[0])[0],
    });
    expect(input.value).toBe('');
  });
  it('still looks up a code typed without the affixes (A2)', () => {
    const { input, onSelect } = mount(scanCodes, null, null, undefined, undefined, undefined, AFFIXES);
    fireEvent.change(input, { target: { value: 'ABCDE' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onSelect).toHaveBeenCalledExactlyOnceWith({
      product: scanCodes[0], variant: traits.getVariants!(scanCodes[0])[0],
    });
    expect(input.value).toBe('');
  });
  it('reports a miss without the affixes and searches for the stripped code (A3)', () => {
    const onCodeMiss = vi.fn();
    const { input, onSelect } = mount(products, null, null, undefined, undefined, onCodeMiss, AFFIXES);
    fireEvent.change(input, { target: { value: ' #nope-123! ' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onCodeMiss).toHaveBeenCalledExactlyOnceWith('nope-123');
    expect(onSelect).not.toHaveBeenCalled();
    expect(input.value).toBe('nope-123');
  });
  it('measures minCodeLength after the affixes come off and searches for the stripped code below it (A4)', () => {
    const onCodeMiss = vi.fn();
    const { input, onSelect } = mount(scanCodes, null, null, undefined, 8, onCodeMiss, AFFIXES);
    fireEvent.change(input, { target: { value: '#ABCDEF!' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onCodeMiss).not.toHaveBeenCalled();
    expect(onSelect).not.toHaveBeenCalled();
    expect(input.value).toBe('ABCDEF');
  });
  it('looks up the text as typed when no affixes are set (A5)', () => {
    const onCodeMiss = vi.fn();
    const { input, onSelect } = mount(scanCodes, null, null, undefined, undefined, onCodeMiss);
    fireEvent.change(input, { target: { value: '#ABCDE!' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onCodeMiss).toHaveBeenCalledExactlyOnceWith('#ABCDE!');
    expect(onSelect).not.toHaveBeenCalled();
  });
  it('removes the affixes only at the ends of the text (A6)', () => {
    const onCodeMiss = vi.fn();
    const { input } = mount(scanCodes, null, null, undefined, undefined, onCodeMiss, AFFIXES);
    fireEvent.change(input, { target: { value: 'AB#CDE!x' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onCodeMiss).toHaveBeenCalledExactlyOnceWith('AB#CDE!x');
  });
  it('shows the stripped code\'s matches in the grid after a miss (A7)', () => {
    const onCodeMiss = vi.fn();
    const { input } = mount(products, null, null, undefined, undefined, onCodeMiss, AFFIXES);
    fireEvent.change(input, { target: { value: '#Red!' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onCodeMiss).toHaveBeenCalledExactlyOnceWith('Red');
    expect(input.value).toBe('Red');
    expect(screen.getByTestId('product-tile-Red Shirt')).toBeTruthy();
    expect(screen.queryByTestId('product-tile-Blue Hat')).toBeNull();
  });
  it('trims the text left after the affixes come off (A8)', () => {
    const onCodeMiss = vi.fn();
    const { input } = mount(products, null, null, undefined, undefined, onCodeMiss, AFFIXES);
    fireEvent.change(input, { target: { value: '# nope' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onCodeMiss).toHaveBeenCalledExactlyOnceWith('nope');
    expect(input.value).toBe('nope');
  });
  it('keeps the typed text, whitespace included, when it has no affixes (A9)', () => {
    const onCodeMiss = vi.fn();
    const { input } = mount(products, null, null, undefined, undefined, onCodeMiss, AFFIXES);
    fireEvent.change(input, { target: { value: ' zzz-9 ' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onCodeMiss).toHaveBeenCalledExactlyOnceWith('zzz-9');
    expect(input.value).toBe(' zzz-9 ');
  });
  it('clears the search when the text was only the affixes (A10)', () => {
    const onCodeMiss = vi.fn();
    const { input } = mount(products, null, null, undefined, undefined, onCodeMiss, AFFIXES);
    fireEvent.change(input, { target: { value: '#!' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onCodeMiss).not.toHaveBeenCalled();
    expect(input.value).toBe('');
  });
  it('leaves an unknown code and its results intact', () => {
    const { input, onSelect } = mount();
    fireEvent.change(input, { target: { value: 'missing' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onSelect).not.toHaveBeenCalled();
    expect(input.value).toBe('missing');
    expect(within(screen.getByTestId('catalogue-empty')).getByText('No products match "missing".')).toBeTruthy();
  });
  it('selects a single variant by tapping its product', () => {
    const { onSelect } = mount();
    fireEvent.click(screen.getByTestId('product-tile-Blue Hat'));
    expect(onSelect).toHaveBeenCalledExactlyOnceWith({
      product: products[0], variant: traits.getVariants!(products[0])[0],
    });
    expect(screen.queryByLabelText('Choose variant')).toBeNull();
  });
  it('shows variant details and lets an out-of-stock variant be selected', () => {
    const { onSelect } = mount();
    fireEvent.click(screen.getByTestId('product-tile-Red Shirt'));
    expect(onSelect).not.toHaveBeenCalled();
    const chooser = within(screen.getByLabelText('Choose variant'));
    expect(chooser.getByText('Small')).toBeTruthy();
    expect(chooser.getByText('SHIRT-L')).toBeTruthy();
    expect(chooser.getByText('€25.00')).toBeTruthy();
    expect(chooser.getByText('Out of Stock · not yet synced')).toBeTruthy();
    expect(chooser.getByText('In Stock · not yet synced')).toBeTruthy();
    fireEvent.click(chooser.getByRole('button', { name: /Large/ }));
    expect(onSelect).toHaveBeenCalledExactlyOnceWith({
      product: products[1], variant: traits.getVariants!(products[1])[1],
    });
    expect(screen.queryByLabelText('Choose variant')).toBeNull();
  });
  it('closes the chooser on Cancel without selecting', () => {
    const { onSelect } = mount();
    fireEvent.click(screen.getByTestId('product-tile-Red Shirt'));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByLabelText('Choose variant')).toBeNull();
    expect(onSelect).not.toHaveBeenCalled();
  });
  // medusapos ADR 0007: the open chooser derives from the current products, never a copy taken when it opened.
  it('re-renders an open chooser with the stock status of a new products prop', () => {
    const onSelect = vi.fn();
    const props = { traits, currency: 'EUR', onSelect, lastSyncedAt: null };
    const view = render(<Catalogue products={products} {...props} />);
    fireEvent.click(screen.getByTestId('product-tile-Red Shirt'));
    const large = () => within(screen.getByLabelText('Choose variant')).getByRole('button', { name: /Large/ });
    expect(within(large()).getByText('Out of Stock · not yet synced')).toBeTruthy();
    const restocked = [products[0], { ...products[1], variants: [products[1].variants[0],
      { ...products[1].variants[1], inventory_quantity: 3 }] }];
    view.rerender(<Catalogue products={restocked} {...props} />);
    expect(within(large()).getByText('In Stock · not yet synced')).toBeTruthy();
    fireEvent.click(large());
    expect(onSelect).toHaveBeenCalledExactlyOnceWith({
      product: restocked[1], variant: traits.getVariants!(restocked[1])[1],
    });
  });
  it('closes an open chooser when its product leaves the catalogue', () => {
    const props = { traits, currency: 'EUR', onSelect: vi.fn(), lastSyncedAt: null };
    const view = render(<Catalogue products={products} {...props} />);
    fireEvent.click(screen.getByTestId('product-tile-Red Shirt'));
    view.rerender(<Catalogue products={[products[0]]} {...props} />);
    expect(screen.queryByLabelText('Choose variant')).toBeNull();
    view.rerender(<Catalogue products={products} {...props} />);
    expect(screen.queryByLabelText('Choose variant')).toBeNull();
  });
  it('shows an empty catalogue', () => {
    mount([], new Date('2026-10-06T10:00:00Z'));
    expect(within(screen.getByTestId('catalogue-empty')).getByText('No products yet.')).toBeTruthy();
  });
  it('says Loading products… on an empty grid before the first sync completes', () => {
    mount([]);
    expect(screen.getByLabelText('Loading products…')).toBeTruthy();
    expect(screen.queryByText('No products yet.')).toBeNull();
  });
  it('a loading={false} override shows No products yet. even without a sync', () => {
    render(<Catalogue products={[]} traits={traits} currency="EUR" onSelect={vi.fn()} lastSyncedAt={null} loading={false} />);
    expect(within(screen.getByTestId('catalogue-empty')).getByText('No products yet.')).toBeTruthy();
  });
  it('shows No products yet. after a failed first pull', () => {
    render(<Catalogue products={[]} traits={traits} currency="EUR" onSelect={vi.fn()} lastSyncedAt={null} pullError={new Error('offline')} />);
    expect(within(screen.getByTestId('catalogue-empty')).getByText('No products yet.')).toBeTruthy();
    expect(screen.queryByText('Loading products…')).toBeNull();
  });
  it('still says Loading products… before the first sync with a null pullError', () => {
    render(<Catalogue products={[]} traits={traits} currency="EUR" onSelect={vi.fn()} lastSyncedAt={null} pullError={null} />);
    expect(screen.getByLabelText('Loading products…')).toBeTruthy();
    expect(screen.queryByText('No products yet.')).toBeNull();
  });
  it('a loading={true} override says Loading products… even with a pullError', () => {
    render(<Catalogue products={[]} traits={traits} currency="EUR" onSelect={vi.fn()} lastSyncedAt={null} loading={true} pullError={new Error('offline')} />);
    expect(screen.getByLabelText('Loading products…')).toBeTruthy();
    expect(screen.queryByText('No products yet.')).toBeNull();
  });
  it('draws skeleton tiles in the grid while the first pull runs', () => {
    mount([]);
    const columns = Number(screen.getByTestId('grid').getAttribute('data-columns'));
    const tiles = screen.getAllByTestId('catalogue-loading-tile');
    expect(columns).toBeGreaterThan(0);
    expect(tiles.length).toBeGreaterThan(0);
    expect(tiles.length % columns).toBe(0);
    expect(within(screen.getByTestId('catalogue-loading')).getAllByTestId('catalogue-loading-tile')).toHaveLength(tiles.length);
    expect(screen.queryByText('Loading products…')).toBeNull();
  });
  it('draws no skeleton once loaded or with a pullError', () => {
    const props = { products: [], traits, currency: 'EUR', onSelect: vi.fn(), lastSyncedAt: null };
    const view = render(<Catalogue {...props} loading={false} />);
    expect(screen.queryByTestId('catalogue-loading')).toBeNull();
    expect(within(screen.getByTestId('catalogue-empty')).getByText('No products yet.')).toBeTruthy();
    view.rerender(<Catalogue {...props} pullError={new Error('offline')} />);
    expect(screen.queryByTestId('catalogue-loading')).toBeNull();
    expect(within(screen.getByTestId('catalogue-empty')).getByText('No products yet.')).toBeTruthy();
  });
  it('the table view draws the header and skeleton rows while loading', () => {
    render(
      <ConnectorProvider connector={medusaConnector}>
        <Catalogue products={[]} traits={traits} currency="EUR" onSelect={vi.fn()} lastSyncedAt={null} defaultViewState={{ view: 'table' }} />
      </ConnectorProvider>,
    );
    expect(screen.getByText('Name')).toBeTruthy();
    expect(screen.getByText('Price')).toBeTruthy();
    expect(screen.getAllByTestId('product-table-skeleton-row').length).toBeGreaterThan(0);
    expect(screen.queryByTestId('catalogue-loading')).toBeNull();
  });
  it('still shows the no-match message while loading', () => {
    const { input } = mount([]);
    fireEvent.change(input, { target: { value: 'missing' } });
    expect(within(screen.getByTestId('catalogue-empty')).getByText('No products match "missing".')).toBeTruthy();
  });
  it('renders a stock badge on every tile from the tile\'s own (already-overlaid) product, without an "as of"', () => {
    const soldOut = { id: 'boots', title: 'Green Boots', status: 'published', variants: [
      { id: 'boots-one', title: 'One size', sku: 'BOOTS', barcode: '333',
        prices: [{ amount: 40, currency_code: 'eur' }], manage_inventory: true, inventory_quantity: 0 },
    ] };
    mount([...products, soldOut]);
    const hatBadge = screen.getByTestId('stock-badge-hat');
    expect(hatBadge.textContent).toBe('in_stock');
    expect(hatBadge.getAttribute('data-as-of')).toBe('false');
    const bootsBadge = screen.getByTestId('stock-badge-boots');
    expect(bootsBadge.textContent).toBe('out_of_stock');
    expect(bootsBadge.getAttribute('data-as-of')).toBe('false');
  });
  it('uses the catalogue pane width for two to six columns with room for 160 px tiles', () => {
    mount();
    const grid = screen.getByTestId('grid');
    const pane = grid.parentElement as HTMLElement & {
      __reactLayoutHandler: (event: { nativeEvent: { layout: { width: number } } }) => void;
    };
    expect(grid.getAttribute('data-columns')).toBe('2');
    for (const [width, columns] of [[300, 2], [511, 2], [512, 3], [680, 4], [848, 5], [1016, 6], [1600, 6], [400, 2]]) {
      act(() => pane.__reactLayoutHandler({ nativeEvent: { layout: { width } } }));
      expect(grid.getAttribute('data-columns')).toBe(String(columns));
    }
  });

  it('draws the real column count on the first frame on web (TallyUI#2459)', () => {
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(722);
    mount();
    expect(screen.getByTestId('grid').getAttribute('data-columns')).toBe('4');
  });

  it('onLayout still wins after the first-frame measure', () => {
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(722);
    mount();
    const grid = screen.getByTestId('grid');
    const pane = grid.parentElement as HTMLElement & {
      __reactLayoutHandler: (event: { nativeEvent: { layout: { width: number } } }) => void;
    };
    expect(grid.getAttribute('data-columns')).toBe('4');
    act(() => pane.__reactLayoutHandler({ nativeEvent: { layout: { width: 300 } } }));
    expect(grid.getAttribute('data-columns')).toBe('2');
  });
  // The Front desk review (2026-09-28): an app puts a register control at the end of the status
  // row, at phone width, without disturbing the status text's own layout.
  it('renders the status accessory at the end of the status row, alongside the status text', () => {
    render(
      <Catalogue products={products} traits={traits} currency="EUR" onSelect={vi.fn()} statusText="Synced"
        statusAccessory={<span data-testid="accessory">Register</span>} lastSyncedAt={null} />,
    );
    const row = screen.getByTestId('catalogue-status-row');
    expect(within(row).getByText('Synced')).toBeTruthy();
    expect(within(row).getByTestId('accessory')).toBeTruthy();
  });
  it('renders the status accessory on its own row when there is no status text', () => {
    render(
      <Catalogue products={products} traits={traits} currency="EUR" onSelect={vi.fn()}
        statusAccessory={<span data-testid="accessory">Register</span>} lastSyncedAt={null} />,
    );
    expect(within(screen.getByTestId('catalogue-status-row')).getByTestId('accessory')).toBeTruthy();
  });
  it('renders no status row without either statusText or statusAccessory', () => {
    render(<Catalogue products={products} traits={traits} currency="EUR" onSelect={vi.fn()} lastSyncedAt={null} />);
    expect(screen.queryByTestId('catalogue-status-row')).toBeNull();
  });
  // Front desk review of medusapos #88: with an accessory (e.g. a register pill) at phone width, the
  // status text wrapped to three lines and pushed the accessory out of place. react-native-web renders
  // Text's numberOfLines={1} as a single-line, ellipsis-truncated element in this jsdom harness (observed
  // via getComputedStyle: textOverflow: 'ellipsis', whiteSpace: 'nowrap'); without it, whiteSpace is 'pre-wrap'.
  it('keeps the status text to one line when an accessory is present, and wraps as before without one', () => {
    const { rerender } = render(
      <Catalogue products={products} traits={traits} currency="EUR" onSelect={vi.fn()} statusText="Synced"
        statusAccessory={<span data-testid="accessory">Register</span>} lastSyncedAt={null} />,
    );
    const withAccessory = within(screen.getByTestId('catalogue-status-row')).getByText('Synced');
    expect(getComputedStyle(withAccessory).textOverflow).toBe('ellipsis');
    expect(getComputedStyle(withAccessory).whiteSpace).toBe('nowrap');

    rerender(
      <Catalogue products={products} traits={traits} currency="EUR" onSelect={vi.fn()} statusText="Synced"
        lastSyncedAt={null} />,
    );
    const withoutAccessory = within(screen.getByTestId('catalogue-status-row')).getByText('Synced');
    expect(getComputedStyle(withoutAccessory).textOverflow).not.toBe('ellipsis');
    expect(getComputedStyle(withoutAccessory).whiteSpace).toBe('pre-wrap');
  });
  // ADR-060: reconciled stock reaches Catalogue's own entries (not just ProductStockBadge's tiles)
  // through useStockOverlaid, so the chooser agrees with a reconcile pass the raw product hasn't seen yet.
  it('applies a ConnectorProvider stock overlay to the chooser, even though the raw product is in stock', () => {
    const overlayDoc = { id: 'shirt', title: 'Red Shirt', status: 'published', variants: [
      { id: 'small', title: 'Small', sku: 'SHIRT-S', barcode: '222', prices: [{ amount: 20, currency_code: 'eur' }], manage_inventory: false },
      { id: 'large', title: 'Large', sku: 'SHIRT-L', barcode: 'LARGE-CODE', prices: [{ amount: 25, currency_code: 'eur' }],
        manage_inventory: true, inventory_items: [{ inventory_item_id: 'inv-large', required_quantity: 1,
          inventory: { location_levels: [{ stocked_quantity: 5, reserved_quantity: 0 }] } }] },
    ] };
    expect(traits.getVariants!(overlayDoc)[1].stock.status).toBe('in_stock');
    const overlay = new Map([['inv-large', [{ stocked_quantity: 0, reserved_quantity: 0 }]]]);
    render(
      <ConnectorProvider connector={medusaConnector} stockOverlay={overlay}>
        <Catalogue products={[overlayDoc]} traits={traits} currency="EUR" onSelect={vi.fn()} lastSyncedAt={null} />
      </ConnectorProvider>,
    );
    fireEvent.click(screen.getByTestId('product-tile-Red Shirt'));
    const chooser = within(screen.getByLabelText('Choose variant'));
    expect(chooser.getByText(/^Out of Stock/)).toBeTruthy();
  });
  it('selects the overlaid variant on an exact-code scan', () => {
    const overlayDoc = { id: 'shirt', title: 'Red Shirt', status: 'published', variants: [
      { id: 'large', title: 'Large', sku: 'SHIRT-L', barcode: 'LARGE-CODE', prices: [{ amount: 25, currency_code: 'eur' }],
        manage_inventory: true, inventory_items: [{ inventory_item_id: 'inv-large', required_quantity: 1,
          inventory: { location_levels: [{ stocked_quantity: 5, reserved_quantity: 0 }] } }] },
    ] };
    expect(traits.getVariants!(overlayDoc)[0].stock.status).toBe('in_stock');
    const overlay = new Map([['inv-large', [{ stocked_quantity: 0, reserved_quantity: 0 }]]]);
    const onSelect = vi.fn();
    render(
      <ConnectorProvider connector={medusaConnector} stockOverlay={overlay}>
        <Catalogue products={[overlayDoc]} traits={traits} currency="EUR" onSelect={onSelect} lastSyncedAt={null} />
      </ConnectorProvider>,
    );
    const input = screen.getByPlaceholderText('Search products');
    fireEvent.change(input, { target: { value: 'LARGE-CODE' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onSelect).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      variant: expect.objectContaining({ stock: expect.objectContaining({ status: 'out_of_stock' }) }),
    }));
  });
  it('shows the provider time as the "as of" time when lastStockCheckAt is null but the provider time is newer', () => {
    const synced = new Date('2026-09-24T09:15:00Z');
    const providerAsOf = new Date('2026-09-24T10:42:00Z');
    render(
      <ConnectorProvider connector={medusaConnector} stockOverlayAsOf={providerAsOf.toISOString()}>
        <Catalogue products={products} traits={traits} currency="EUR" onSelect={vi.fn()} lastSyncedAt={synced} lastStockCheckAt={null} />
      </ConnectorProvider>,
    );
    fireEvent.click(screen.getByTestId('product-tile-Red Shirt'));
    const chooser = within(screen.getByLabelText('Choose variant'));
    expect(chooser.getByText(`In Stock · as of ${formatStockSyncTime(providerAsOf)}`)).toBeTruthy();
  });
  it('falls back to the provider stockOverlayAsOf for the as-of label when lastStockCheckAt is not given', () => {
    const asOf = new Date('2026-09-24T10:42:00Z');
    render(
      <ConnectorProvider connector={medusaConnector} stockOverlayAsOf={asOf.toISOString()}>
        <Catalogue products={products} traits={traits} currency="EUR" onSelect={vi.fn()} lastSyncedAt={null} />
      </ConnectorProvider>,
    );
    fireEvent.click(screen.getByTestId('product-tile-Red Shirt'));
    const chooser = within(screen.getByLabelText('Choose variant'));
    expect(chooser.getByText(`In Stock · as of ${formatStockSyncTime(asOf)}`)).toBeTruthy();
  });
  it('prefers a newer provider time over an older lastStockCheckAt', () => {
    const checked = new Date('2026-09-24T09:15:00Z');
    const providerAsOf = new Date('2026-09-24T10:42:00Z');
    render(
      <ConnectorProvider connector={medusaConnector} stockOverlayAsOf={providerAsOf.toISOString()}>
        <Catalogue products={products} traits={traits} currency="EUR" onSelect={vi.fn()} lastSyncedAt={null} lastStockCheckAt={checked} />
      </ConnectorProvider>,
    );
    fireEvent.click(screen.getByTestId('product-tile-Red Shirt'));
    const chooser = within(screen.getByLabelText('Choose variant'));
    expect(chooser.getByText(`In Stock · as of ${formatStockSyncTime(providerAsOf)}`)).toBeTruthy();
  });
  it('ignores an older provider time in favour of lastStockCheckAt', () => {
    const checked = new Date('2026-09-24T10:42:00Z');
    const providerAsOf = new Date('2026-09-24T09:15:00Z');
    render(
      <ConnectorProvider connector={medusaConnector} stockOverlayAsOf={providerAsOf.toISOString()}>
        <Catalogue products={products} traits={traits} currency="EUR" onSelect={vi.fn()} lastSyncedAt={null} lastStockCheckAt={checked} />
      </ConnectorProvider>,
    );
    fireEvent.click(screen.getByTestId('product-tile-Red Shirt'));
    const chooser = within(screen.getByLabelText('Choose variant'));
    expect(chooser.getByText(`In Stock · as of ${formatStockSyncTime(checked)}`)).toBeTruthy();
  });
  it('ignores an invalid provider stockOverlayAsOf string', () => {
    const checked = new Date('2026-09-24T10:42:00Z');
    render(
      <ConnectorProvider connector={medusaConnector} stockOverlayAsOf="not-a-date">
        <Catalogue products={products} traits={traits} currency="EUR" onSelect={vi.fn()} lastSyncedAt={null} lastStockCheckAt={checked} />
      </ConnectorProvider>,
    );
    fireEvent.click(screen.getByTestId('product-tile-Red Shirt'));
    const chooser = within(screen.getByLabelText('Choose variant'));
    expect(chooser.getByText(`In Stock · as of ${formatStockSyncTime(checked)}`)).toBeTruthy();
  });
  it('ignores the provider time when the connector has no reconcile.stock', () => {
    const providerAsOf = new Date('2026-09-24T10:42:00Z');
    const connectorNoStock = { ...medusaConnector, reconcile: undefined } as typeof medusaConnector;
    render(
      <ConnectorProvider connector={connectorNoStock} stockOverlayAsOf={providerAsOf.toISOString()}>
        <Catalogue products={products} traits={traits} currency="EUR" onSelect={vi.fn()} lastSyncedAt={null} />
      </ConnectorProvider>,
    );
    fireEvent.click(screen.getByTestId('product-tile-Red Shirt'));
    const chooser = within(screen.getByLabelText('Choose variant'));
    expect(chooser.getByText('In Stock · not yet synced')).toBeTruthy();
  });
});

describe('code scan of an unsellable product', { timeout: 20_000 }, () => {
  const variant = { id: 'one', title: 'One size', sku: 'ONE', prices: [{ amount: 5, currency_code: 'eur' }], manage_inventory: false };
  const draft = { id: 'draft', title: 'Draft', status: 'draft', variants: [{ ...variant, barcode: 'DRAFT-001' }] };
  const noPrice = { id: 'no-price', title: 'No price', status: 'published',
    variants: [{ ...variant, barcode: 'NOPRICE-1', calculated_price: null }] };

  it.each([
    { code: 'DRAFT-001', product: draft },
    { code: 'NOPRICE-1', product: noPrice },
  ])('hands the recognised code $code to onSelect', ({ code, product }) => {
    const onCodeMiss = vi.fn();
    const { input, onSelect } = mount([product], null, null, undefined, undefined, onCodeMiss);
    fireEvent.change(input, { target: { value: code } });
    expect(() => fireEvent.keyDown(input, { key: 'Enter' })).not.toThrow();
    expect(onSelect).toHaveBeenCalledExactlyOnceWith({ product, variant: traits.getVariants!(product)[0] });
    expect(onCodeMiss).not.toHaveBeenCalled();
    expect(input.value).toBe('');
  });

  it('hands the SKU of a draft Woo simple product to onSelect', () => {
    const product = { id: 1, name: 'Draft', type: 'simple', status: 'draft', sku: 'WOO-DRAFT', regular_price: '5', stock_status: 'instock' };
    const onSelect = vi.fn(), onCodeMiss = vi.fn();
    render(<Catalogue products={[product]} traits={wooProductTraits} currency="EUR" onSelect={onSelect} onCodeMiss={onCodeMiss} lastSyncedAt={null} />);
    const input = screen.getByPlaceholderText('Search products');
    fireEvent.change(input, { target: { value: 'WOO-DRAFT' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onSelect).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ product }));
    expect(onCodeMiss).not.toHaveBeenCalled();
  });

  it('selects a published Medusa product even when stock is zero', () => {
    const product = { id: 'sold-out', title: 'Sold out', status: 'published',
      variants: [{ ...variant, barcode: 'SOLDOUT-1', manage_inventory: true, inventory_quantity: 0 }] };
    const onCodeMiss = vi.fn();
    const { input, onSelect } = mount([product], null, null, undefined, undefined, onCodeMiss);
    fireEvent.change(input, { target: { value: 'SOLDOUT-1' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onSelect).toHaveBeenCalledExactlyOnceWith({ product, variant: traits.getVariants!(product)[0] });
    expect(onCodeMiss).not.toHaveBeenCalled();
  });

  it('selects a draft product by its stripped barcode', () => {
    const onCodeMiss = vi.fn();
    const { input, onSelect } = mount([draft], null, null, undefined, undefined, onCodeMiss, { codePrefix: '[', codeSuffix: ']' });
    fireEvent.change(input, { target: { value: '[DRAFT-001]' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onSelect).toHaveBeenCalledExactlyOnceWith({ product: draft, variant: traits.getVariants!(draft)[0] });
    expect(onCodeMiss).not.toHaveBeenCalled();
    expect(input.value).toBe('');
  });

  it('selects an unpriced variant of a sellable product by barcode (the cart refuses it)', () => {
    const product = { id: 'pp', title: 'Partly priced', status: 'published', variants: [
      { ...variant, id: 'pp-a', barcode: 'PP-A' }, { ...variant, id: 'pp-b', barcode: 'PP-B', calculated_price: null },
    ] };
    const onCodeMiss = vi.fn();
    const { input, onSelect } = mount([product], null, null, undefined, undefined, onCodeMiss);
    fireEvent.change(input, { target: { value: 'PP-B' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onSelect).toHaveBeenCalledExactlyOnceWith({ product, variant: traits.getVariants!(product)[1] });
    expect(onCodeMiss).not.toHaveBeenCalled();
  });

  it('SU6: selects the published product when a draft with the same barcode comes first', () => {
    const published = { id: 'live', title: 'Live', status: 'published',
      variants: [{ ...variant, id: 'live-one', barcode: 'DRAFT-001' }] };
    const onCodeMiss = vi.fn();
    const { input, onSelect } = mount([draft, published], null, null, undefined, undefined, onCodeMiss);
    fireEvent.change(input, { target: { value: 'DRAFT-001' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onSelect).toHaveBeenCalledExactlyOnceWith({ product: published, variant: traits.getVariants!(published)[0] });
    expect(onCodeMiss).not.toHaveBeenCalled();
  });
});

describe('Catalogue category nav', () => {
  const hat = { ...products[0], categories: [{ id: 'pcat_hats', name: 'Hats' }] };
  const shirt = { ...products[1], categories: [{ id: 'pcat_shirts', name: 'Shirts' }] };
  const props = { products: [hat, shirt], traits, currency: 'EUR', onSelect: vi.fn(), lastSyncedAt: null };
  const gridState = { view: 'grid', gridColumns: 'auto', sort: null, categoryId: null } as const;

  it('hides the nav without showCategoryNav', () => {
    render(<Catalogue {...props} />);
    expect(screen.queryByTestId('category-nav')).toBeNull();
  });

  it('ignores a stored category while the nav is hidden', () => {
    render(<Catalogue {...props} products={[]} categories={[{ id: 'pcat_bags', name: 'Bags' }]}
      loadViewState={() => ({ categoryId: 'pcat_bags' })} loading={false} />);
    expect(within(screen.getByTestId('catalogue-empty')).getByText('No products yet.')).toBeTruthy();
    expect(screen.queryByText('No products in Bags.')).toBeNull();

    cleanup();
    render(<Catalogue {...props} loadViewState={() => ({ categoryId: 'pcat_hats' })} />);
    expect(screen.getByTestId('product-tile-Blue Hat')).toBeTruthy();
    expect(screen.getByTestId('product-tile-Red Shirt')).toBeTruthy();
  });

  it('lists All products first and selected, then the product categories', () => {
    render(<Catalogue {...props} showCategoryNav />);
    const buttons = within(screen.getByTestId('category-nav')).getAllByRole('button');
    expect(buttons.map((button) => button.textContent)).toEqual(['All products', 'Hats', 'Shirts']);
    expect(buttons[0]).toBe(screen.getByTestId('category-'));
    expect(buttons.map((button) => button.getAttribute('aria-pressed'))).toEqual(['true', 'false', 'false']);
  });

  it('filters by category and reports and saves the choice and its clearing', () => {
    const onStateChange = vi.fn();
    const saveViewState = vi.fn();
    render(<Catalogue {...props} showCategoryNav onStateChange={onStateChange} saveViewState={saveViewState} />);
    fireEvent.click(screen.getByTestId('category-pcat_hats'));
    expect(within(screen.getByTestId('grid')).getAllByTestId(/^product-tile-/).map((tile) => tile.getAttribute('data-testid')))
      .toEqual(['product-tile-Blue Hat']);
    expect(onStateChange.mock.calls).toEqual([[{ ...gridState, categoryId: 'pcat_hats' }]]);
    expect(saveViewState.mock.calls).toEqual([[{ ...gridState, categoryId: 'pcat_hats' }]]);
    fireEvent.click(screen.getByTestId('category-'));
    expect(within(screen.getByTestId('grid')).getAllByTestId(/^product-tile-/).map((tile) => tile.getAttribute('data-testid')))
      .toEqual(['product-tile-Blue Hat', 'product-tile-Red Shirt']);
    expect(onStateChange.mock.calls).toEqual([[{ ...gridState, categoryId: 'pcat_hats' }], [gridState]]);
    expect(saveViewState.mock.calls).toEqual([[{ ...gridState, categoryId: 'pcat_hats' }], [gridState]]);
  });

  it('searches within Hats and keeps the no-match message', () => {
    render(<Catalogue {...props} showCategoryNav />);
    fireEvent.click(screen.getByTestId('category-pcat_hats'));
    fireEvent.change(screen.getByPlaceholderText('Search products'), { target: { value: 'Shirt' } });
    expect(screen.queryAllByTestId(/^product-tile-/)).toHaveLength(0);
    expect(within(screen.getByTestId('catalogue-empty')).getByText('No products match "Shirt".')).toBeTruthy();
  });

  it('shows all products for a missing stored category and only reports the load', async () => {
    const onStateChange = vi.fn();
    render(<Catalogue {...props} showCategoryNav loadViewState={() => ({ categoryId: 'gone' })} onStateChange={onStateChange} />);
    expect(screen.getAllByTestId(/^product-tile-/).map((tile) => tile.getAttribute('data-testid')))
      .toEqual(['product-tile-Blue Hat', 'product-tile-Red Shirt']);
    expect(screen.getByTestId('category-').getAttribute('aria-pressed')).toBe('true');
    expect(onStateChange.mock.calls).toEqual([[{ ...gridState, categoryId: 'gone' }]]);
    await act(async () => {});
    expect(onStateChange).toHaveBeenCalledTimes(1);
  });

  it('uses supplied categories instead of derived ones and names an empty category', () => {
    render(<Catalogue {...props} showCategoryNav categories={[{ id: 'pcat_bags', name: 'Bags' }]} />);
    expect(within(screen.getByTestId('category-nav')).getAllByRole('button').map((button) => button.textContent))
      .toEqual(['All products', 'Bags']);
    fireEvent.click(screen.getByTestId('category-pcat_bags'));
    expect(screen.queryAllByTestId(/^product-tile-/)).toHaveLength(0);
    expect(within(screen.getByTestId('catalogue-empty')).getByText('No products in Bags.')).toBeTruthy();
  });

  it('leaves supplied items as given and reports the chosen category', () => {
    const onStateChange = vi.fn();
    render(<Catalogue {...props} showCategoryNav items={[shirt]} onStateChange={onStateChange} />);
    fireEvent.click(screen.getByTestId('category-pcat_hats'));
    expect(screen.getAllByTestId(/^product-tile-/).map((tile) => tile.getAttribute('data-testid')))
      .toEqual(['product-tile-Red Shirt']);
    expect(onStateChange.mock.calls).toEqual([[{ ...gridState, categoryId: 'pcat_hats' }]]);
  });

  it('scans the shirt Small entry while Hats is active', () => {
    const onSelect = vi.fn();
    render(<Catalogue {...props} showCategoryNav onSelect={onSelect} />);
    fireEvent.click(screen.getByTestId('category-pcat_hats'));
    const input = screen.getByPlaceholderText('Search products');
    fireEvent.change(input, { target: { value: '222' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onSelect).toHaveBeenCalledExactlyOnceWith({ product: shirt, variant: traits.getVariants!(shirt)[0] });
  });
});

describe('Catalogue view state', () => {
  const props = { products, traits, currency: 'EUR', onSelect: vi.fn(), lastSyncedAt: null };
  const gridState = { view: 'grid', gridColumns: 'auto', sort: null, categoryId: null } as const;
  const tableState = { ...gridState, view: 'table' } as const;

  describe('filter bar and footer slots', () => {
    it('C1: wraps the chips only with filterBarWrap', () => {
      const { rerender } = render(<Catalogue {...props} showFilterBar filterBarWrap />);
      expect(screen.getByTestId('filter-chip-inStock').parentElement).toBe(screen.getByTestId('product-filter-bar'));
      rerender(<Catalogue {...props} showFilterBar />);
      expect(screen.getByTestId('filter-chip-inStock').parentElement).not.toBe(screen.getByTestId('product-filter-bar'));
    });

    it('C2: draws the chip glyph only with filterChipIcon', () => {
      const { rerender } = render(<Catalogue {...props} showFilterBar filterChipIcon={(chip) => chip === 'inStock' ? <span /> : null} />);
      expect(screen.getByTestId('chip-icon-inStock')).toBeTruthy();
      rerender(<Catalogue {...props} showFilterBar />);
      expect(screen.queryByTestId('chip-icon-inStock')).toBeNull();
    });

    it('G6: draws the term group glyph only with filterGroupIcon', () => {
      const { rerender } = render(<Catalogue {...props} traits={termTraits} showFilterBar termPills
        filterGroupIcon={(id) => (id === 'f2' ? <span /> : null)} />);
      expect(screen.getByTestId('chip-icon-group-f2')).toBeTruthy();
      rerender(<Catalogue {...props} traits={termTraits} showFilterBar termPills />);
      expect(screen.queryByTestId('chip-icon-group-f2')).toBeNull();
    });

    it('M9: passes filterChipMenu and filterGroupMenu to the bar', () => {
      const menu = (id: string) => [{ key: 'hide', label: `Hide ${id}`, onSelect: vi.fn() }];
      render(<><Catalogue {...props} traits={termTraits} showFilterBar termPills filterChipMenu={menu} filterGroupMenu={menu} /><PortalHost /></>);
      fireEvent.contextMenu(screen.getByTestId('filter-chip-inStock'));
      expect(screen.getByTestId('chip-menu-inStock').textContent).toBe('Hide inStock');
      fireEvent.contextMenu(screen.getByTestId('filter-chip-group-f2'));
      expect(screen.getByTestId('chip-menu-group-f2').textContent).toBe('Hide f2');
    });

    it.each([gridState, tableState])('C3: draws the footer after and outside the $view', (viewState) => {
      render(<Catalogue {...props} viewState={viewState} footer={<span>17 products</span>} />);
      const list = screen.getByTestId(viewState.view);
      const footer = screen.getByTestId('catalogue-footer');
      expect(footer.textContent).toBe('17 products');
      expect(list.compareDocumentPosition(footer)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
      expect(list.contains(footer)).toBe(false);
    });

    it('C4: omits the footer when absent or empty', () => {
      const { rerender } = render(<Catalogue {...props} />);
      expect(screen.queryByTestId('catalogue-footer')).toBeNull();
      for (const footer of [false, null, '']) {
        rerender(<Catalogue {...props} footer={footer} />);
        expect(screen.queryByTestId('catalogue-footer')).toBeNull();
      }
    });
  });

  describe('onResultsChange (#1539)', () => {
    it('C1: reports the product count once after mount', () => {
      const onResultsChange = vi.fn();
      render(<Catalogue {...props} onResultsChange={onResultsChange} />, { reactStrictMode: true });
      expect(onResultsChange.mock.calls).toEqual([[products.length]]);
    });

    it('C2: reports a narrower search only when its count changes', () => {
      const onResultsChange = vi.fn();
      render(<Catalogue {...props} onResultsChange={onResultsChange} />);
      const input = screen.getByPlaceholderText('Search products');
      fireEvent.change(input, { target: { value: 'red' } });
      expect(onResultsChange.mock.calls).toEqual([[products.length], [1]]);
      fireEvent.change(input, { target: { value: 'red sh' } });
      expect(onResultsChange.mock.calls).toEqual([[products.length], [1]]);
    });

    it('C3: replacing the callback waits for the next count change', () => {
      const first = vi.fn();
      const next = vi.fn();
      const { rerender } = render(<Catalogue {...props} onResultsChange={first} />);
      rerender(<Catalogue {...props} onResultsChange={next} />);
      expect(first.mock.calls).toEqual([[products.length]]);
      expect(next.mock.calls).toEqual([]);
      fireEvent.change(screen.getByPlaceholderText('Search products'), { target: { value: 'red' } });
      expect(first.mock.calls).toEqual([[products.length]]);
      expect(next.mock.calls).toEqual([[1]]);
    });

    it('C4: turning In Stock back on excludes the sold-out product from the count', () => {
      const onResultsChange = vi.fn();
      const soldOut = { ...products[0], variants: [{ ...products[0].variants[0], manage_inventory: true, inventory_quantity: 0, allow_backorder: false }] };
      render(<Catalogue {...props} products={[soldOut, products[1]]} showFilterBar onResultsChange={onResultsChange} />);
      const inStock = screen.getByTestId('filter-chip-inStock');
      fireEvent.click(inStock);
      fireEvent.click(inStock);
      expect(onResultsChange.mock.calls).toEqual([[1], [2], [1]]);
    });

    it('C5: reports supplied items length, including when the list shrinks', () => {
      const onResultsChange = vi.fn();
      const items = products.slice(1);
      const { rerender } = render(<Catalogue {...props} items={items} onResultsChange={onResultsChange} />);
      rerender(<Catalogue {...props} items={[]} onResultsChange={onResultsChange} />);
      expect(onResultsChange.mock.calls).toEqual([[items.length], [0]]);
    });

    it('C6: shows the same matching status with and without the callback', () => {
      for (const onResultsChange of [vi.fn(), undefined]) {
        const { unmount } = render(<Catalogue {...props} statusText="Synced" onResultsChange={onResultsChange} />);
        fireEvent.change(screen.getByPlaceholderText('Search products'), { target: { value: 'red' } });
        expect(screen.getByText('Synced · 1 matching')).toBeTruthy();
        unmount();
      }
    });
  });

  it('keeps the default grid and hides the toggle without new props', () => {
    render(<Catalogue {...props} />);
    expect(screen.queryByTestId('view-toggle')).toBeNull();
    expect(screen.queryByTestId('table')).toBeNull();
    expect(screen.getByTestId('grid').getAttribute('data-columns')).toBe('2');
    expect(screen.getAllByTestId(/^product-tile-/).map((tile) => tile.textContent)).toEqual(['Blue Hatin_stock', 'Red Shirtin_stock']);
  });

  it('toggles, reports and saves, but ignores unchanged actions', () => {
    const onStateChange = vi.fn();
    const saveViewState = vi.fn();
    render(<Catalogue {...props} showViewToggle statusText="Synced" onStateChange={onStateChange} saveViewState={saveViewState} />);
    expect(within(screen.getByTestId('catalogue-search-row')).getByTestId('view-toggle')).toBeTruthy();
    fireEvent.click(screen.getByTestId('view-toggle-grid'));
    expect(onStateChange).not.toHaveBeenCalled();
    expect(saveViewState).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('view-toggle-table'));
    expect(screen.getByTestId('table')).toBeTruthy();
    expect(screen.queryByTestId('grid')).toBeNull();
    expect(onStateChange.mock.calls).toEqual([[tableState]]);
    expect(saveViewState.mock.calls).toEqual([[tableState]]);
  });

  it('draws the filter bar accessory after the In Stock chip', () => {
    render(<Catalogue {...props} showFilterBar filterBarAccessory={<span data-testid="bar-accessory">Saved</span>} />);
    const accessory = screen.getByTestId('bar-accessory');
    expect(screen.getByTestId('filter-chip-inStock').compareDocumentPosition(accessory)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });

  it('omits the filter bar accessory without showFilterBar', () => {
    render(<Catalogue {...props} filterBarAccessory={<span data-testid="bar-accessory">Saved</span>} />);
    expect(screen.queryByTestId('bar-accessory')).toBeNull();
  });

  it('puts the view toggle and searchAccessory in the search row, in v2\'s order', () => {
    const accessory = <span data-testid="search-accessory">Settings</span>;
    const { rerender } = render(<Catalogue {...props} showViewToggle searchAccessory={accessory} />);
    const row = within(screen.getByTestId('catalogue-search-row'));
    const search = row.getByPlaceholderText('Search products');
    const toggle = row.getByTestId('view-toggle');
    expect(toggle.getAttribute('data-variant')).toBe('icon');
    const extra = row.getByTestId('search-accessory');
    expect(search.compareDocumentPosition(toggle)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(toggle.compareDocumentPosition(extra)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(screen.queryByTestId('catalogue-status-row')).toBeNull();
    rerender(<Catalogue {...props} searchAccessory={accessory} />);
    const only = within(screen.getByTestId('catalogue-search-row'));
    expect(only.getByTestId('search-accessory')).toBeTruthy();
    expect(screen.queryByTestId('view-toggle')).toBeNull();
  });

  it('renders no search row for an empty searchAccessory', () => {
    for (const empty of [false, null, undefined, '']) {
      const { unmount } = render(<Catalogue {...props} searchAccessory={empty} />);
      expect(screen.queryByTestId('catalogue-search-row')).toBeNull();
      expect(screen.getByPlaceholderText('Search products')).toBeTruthy();
      unmount();
    }
  });

  it('uses a synchronous load on the first render and reports without saving', () => {
    const loadViewState = vi.fn(() => ({ view: 'table', gridColumns: 4 }));
    const saveViewState = vi.fn();
    const onStateChange = vi.fn(() => {
      expect(screen.getByTestId('table')).toBeTruthy();
      expect(screen.queryByTestId('grid')).toBeNull();
    });
    const { rerender } = render(<Catalogue {...props} loadViewState={loadViewState} saveViewState={saveViewState} onStateChange={onStateChange} />);
    expect(onStateChange.mock.calls).toEqual([[{ ...tableState, gridColumns: 4 }]]);
    expect(saveViewState).not.toHaveBeenCalled();
    rerender(<Catalogue {...props} loadViewState={loadViewState} />);
    expect(loadViewState).toHaveBeenCalledTimes(1);
  });

  it('applies an asynchronous load and reports without saving', async () => {
    let resolve!: (value: unknown) => void;
    const pending = new Promise<unknown>((done) => { resolve = done; });
    const onStateChange = vi.fn();
    const saveViewState = vi.fn();
    render(<Catalogue {...props} loadViewState={() => pending} onStateChange={onStateChange} saveViewState={saveViewState} />);
    expect(screen.getByTestId('grid')).toBeTruthy();
    await act(async () => { resolve({ view: 'table' }); });
    expect(screen.getByTestId('table')).toBeTruthy();
    expect(onStateChange.mock.calls).toEqual([[tableState]]);
    expect(saveViewState).not.toHaveBeenCalled();
  });

  it('passes tableRow to the table as showThumbnail and showAddButton', () => {
    const flags = ['data-show-thumbnail', 'data-show-add-button'];
    const { rerender } = render(<Catalogue {...props} defaultViewState={{ view: 'table' }} tableRow={{ thumbnail: true, addButton: true }} />);
    expect(flags.map((flag) => screen.getByTestId('table').getAttribute(flag))).toEqual(['true', 'true']);
    rerender(<Catalogue {...props} defaultViewState={{ view: 'table' }} />);
    expect(flags.map((flag) => screen.getByTestId('table').getAttribute(flag))).toEqual([null, null]);
  });

  it("passes the cart's summed quantities to the table", () => {
    render(<Catalogue {...props} defaultViewState={{ view: 'table' }}
      cartLines={[{ productId: 'shirt', quantity: 2 }, { productId: 'shirt', quantity: 1 }]} />);
    expect(screen.getByTestId('table-row-shirt').getAttribute('data-in-cart')).toBe('3');
    expect(screen.getByTestId('table-row-hat').getAttribute('data-in-cart')).toBe('0');
  });

  it('fills a synchronous load from defaultViewState', () => {
    const onStateChange = vi.fn();
    render(<Catalogue {...props} defaultViewState={{ view: 'table' }}
      loadViewState={() => ({ gridColumns: 4 })} onStateChange={onStateChange} />);
    expect(screen.getByTestId('table')).toBeTruthy();
    expect(onStateChange.mock.calls).toEqual([[{ ...tableState, gridColumns: 4 }]]);
  });

  it('fills an asynchronous load from defaultViewState', async () => {
    let resolve!: (value: unknown) => void;
    const pending = new Promise<unknown>((done) => { resolve = done; });
    const onStateChange = vi.fn();
    render(<Catalogue {...props} defaultViewState={{ view: 'table' }}
      loadViewState={() => pending} onStateChange={onStateChange} />);
    expect(screen.getByTestId('table')).toBeTruthy();
    await act(async () => { resolve({ gridColumns: 'bad' }); });
    expect(screen.getByTestId('table')).toBeTruthy();
    expect(onStateChange.mock.calls).toEqual([[tableState]]);
  });

  it('ignores an asynchronous load after a cashier change', async () => {
    let resolve!: (value: unknown) => void;
    const pending = new Promise<unknown>((done) => { resolve = done; });
    const onStateChange = vi.fn();
    render(<Catalogue {...props} showViewToggle loadViewState={() => pending} onStateChange={onStateChange} />);
    fireEvent.click(screen.getByTestId('view-toggle-table'));
    await act(async () => { resolve(gridState); });
    expect(screen.getByTestId('table')).toBeTruthy();
    expect(onStateChange.mock.calls).toEqual([[tableState]]);
  });

  it('ignores an asynchronous load after unmount', async () => {
    let resolve!: (value: unknown) => void;
    const pending = new Promise<unknown>((done) => { resolve = done; });
    const onStateChange = vi.fn();
    const { unmount } = render(<Catalogue {...props} loadViewState={() => pending} onStateChange={onStateChange} />);
    unmount();
    await act(async () => { resolve(tableState); });
    expect(onStateChange).not.toHaveBeenCalled();
  });

  it.each(['throw', 'reject'] as const)('reports a load %s and keeps the current state', async (mode) => {
    const error = new Error('load failed');
    const onViewStateError = vi.fn();
    render(<Catalogue {...props} onViewStateError={onViewStateError} loadViewState={() => {
      if (mode === 'throw') throw error;
      return Promise.reject(error);
    }} />);
    await act(async () => {});
    expect(onViewStateError).toHaveBeenCalledWith(error);
    expect(screen.getByTestId('grid')).toBeTruthy();
  });

  it.each(['throw', 'reject'] as const)('reports a save %s while keeping the changed state', async (mode) => {
    const error = new Error('save failed');
    const onViewStateError = vi.fn();
    render(<Catalogue {...props} showViewToggle onViewStateError={onViewStateError} saveViewState={() => {
      if (mode === 'throw') throw error;
      return Promise.reject(error);
    }} />);
    await act(async () => { fireEvent.click(screen.getByTestId('view-toggle-table')); });
    expect(onViewStateError).toHaveBeenCalledWith(error);
    expect(screen.getByTestId('table')).toBeTruthy();
  });

  it('swallows persistence failures without an error callback', async () => {
    render(<Catalogue {...props} showViewToggle loadViewState={() => Promise.reject(new Error('load'))}
      saveViewState={() => Promise.reject(new Error('save'))} />);
    await act(async () => {});
    await act(async () => { fireEvent.click(screen.getByTestId('view-toggle-table')); });
    expect(screen.getByTestId('table')).toBeTruthy();
  });

  it('reports controlled requests, neither loading nor saving, and waits for the prop', () => {
    const onStateChange = vi.fn();
    const loadViewState = vi.fn();
    const saveViewState = vi.fn();
    const { rerender } = render(<Catalogue {...props} showViewToggle viewState={gridState}
      onStateChange={onStateChange} loadViewState={loadViewState} saveViewState={saveViewState} />);
    fireEvent.click(screen.getByTestId('view-toggle-table'));
    expect(onStateChange.mock.calls).toEqual([[tableState]]);
    expect(screen.getByTestId('grid')).toBeTruthy();
    expect(screen.queryByTestId('table')).toBeNull();
    expect(loadViewState).not.toHaveBeenCalled();
    expect(saveViewState).not.toHaveBeenCalled();
    rerender(<Catalogue {...props} viewState={tableState} />);
    expect(screen.getByTestId('table')).toBeTruthy();
  });

  it('merges a fixed column count into the default view state', () => {
    render(<Catalogue {...props} defaultViewState={{ gridColumns: 3 }} />);
    expect(screen.getByTestId('grid').getAttribute('data-columns')).toBe('3');
  });

  it('renders rowsSlot between the header and the products, in grid and table view, and nothing without it', () => {
    const rows = <span>Price check only</span>;
    const { rerender } = render(<Catalogue {...props} rowsSlot={rows} />);
    for (const body of ['grid', 'table']) {
      const slot = screen.getByTestId('catalogue-rows');
      expect(slot.textContent).toBe('Price check only');
      const search = screen.getByPlaceholderText('Search products');
      expect(search.compareDocumentPosition(slot)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
      expect(slot.compareDocumentPosition(screen.getByTestId(body))).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
      rerender(<Catalogue {...props} rowsSlot={rows} viewState={{ ...gridState, view: 'table' }} />);
    }
    rerender(<Catalogue {...props} />);
    expect(screen.queryByTestId('catalogue-rows')).toBeNull();
  });

  it('renders no rows band for an empty rowsSlot', () => {
    for (const empty of [false, null, undefined, '']) {
      const { unmount } = render(<Catalogue {...props} rowsSlot={empty} />);
      expect(screen.queryByTestId('catalogue-rows')).toBeNull();
      unmount();
    }
  });

  it('shows supplied items in their order despite query and sort, and reports query text', () => {
    const onQueryChange = vi.fn();
    const items = [products[1], products[0]];
    const { rerender } = render(<Catalogue {...props} items={items} onQueryChange={onQueryChange}
      defaultViewState={{ sort: { field: 'name', dir: 'asc' } }} />);
    fireEvent.change(screen.getByPlaceholderText('Search products'), { target: { value: 'hat' } });
    expect(onQueryChange.mock.calls).toEqual([['hat']]);
    expect(screen.getAllByTestId(/^product-tile-/).map((tile) => tile.getAttribute('data-testid')))
      .toEqual(['product-tile-Red Shirt', 'product-tile-Blue Hat']);
    rerender(<Catalogue {...props} items={[]} />);
    expect(screen.queryAllByTestId(/^product-tile-/)).toHaveLength(0);
  });

  it('shares table header sort with the grid after toggling back', () => {
    const onStateChange = vi.fn();
    const saveViewState = vi.fn();
    render(<Catalogue {...props} showViewToggle defaultViewState={{ view: 'table' }} onStateChange={onStateChange} saveViewState={saveViewState} />);
    expect(screen.getByTestId('table').getAttribute('data-sort-items')).toBe('false');
    fireEvent.click(screen.getByTestId('table-sort'));
    fireEvent.click(screen.getByTestId('table-sort'));
    const sorted = { ...tableState, sort: { field: 'name', dir: 'desc' } };
    expect(onStateChange).toHaveBeenLastCalledWith(sorted);
    expect(saveViewState).toHaveBeenLastCalledWith(sorted);
    expect(screen.getAllByTestId(/^table-row-/).map((row) => row.textContent)).toEqual(['Red Shirt', 'Blue Hat']);
    fireEvent.click(screen.getByTestId('view-toggle-grid'));
    expect(screen.getAllByTestId(/^product-tile-/).map((tile) => tile.getAttribute('data-testid')))
      .toEqual(['product-tile-Red Shirt', 'product-tile-Blue Hat']);
  });

  it('uses products for table selection, variant choices and scanning with supplied copies', () => {
    const onSelect = vi.fn();
    render(<Catalogue {...props} onSelect={onSelect} items={products.map((product) => ({ ...product }))}
      defaultViewState={{ view: 'table' }} />);
    fireEvent.click(screen.getByTestId('table-row-hat'));
    expect(onSelect).toHaveBeenLastCalledWith(expect.objectContaining({ product: products[0], variant: expect.objectContaining({ id: 'hat-one' }) }));
    fireEvent.click(screen.getByTestId('table-row-shirt'));
    fireEvent.click(within(screen.getByLabelText('Choose variant')).getByText('Small'));
    expect(onSelect).toHaveBeenLastCalledWith(expect.objectContaining({ variant: expect.objectContaining({ id: 'small' }) }));
    const input = screen.getByPlaceholderText('Search products');
    fireEvent.change(input, { target: { value: '111' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onSelect).toHaveBeenLastCalledWith(expect.objectContaining({ variant: expect.objectContaining({ id: 'hat-one' }) }));
  });
});

describe('Catalogue with app-filtered items', () => {
  const props = { products, items: products, traits, currency: 'EUR', onSelect: vi.fn(), lastSyncedAt: null, loading: false };

  it('reports the cleared search when Enter selects a matching code', () => {
    const onSelect = vi.fn();
    const onQueryChange = vi.fn();
    render(<Catalogue {...props} onSelect={onSelect} onQueryChange={onQueryChange} />);
    const input = screen.getByPlaceholderText('Search products') as HTMLInputElement;
    fireEvent.change(input, { target: { value: '111' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onQueryChange).toHaveBeenLastCalledWith('');
    expect(input.value).toBe('');
    expect(onSelect).toHaveBeenCalledOnce();
  });

  it.each([
    { reason: 'too short', code: '111', minCodeLength: 4 },
    { reason: 'unmatched', code: 'unknown', minCodeLength: undefined },
  ])('retains the query when the code is $reason', ({ code, minCodeLength }) => {
    const onQueryChange = vi.fn();
    render(<Catalogue {...props} minCodeLength={minCodeLength} onQueryChange={onQueryChange} />);
    const input = screen.getByPlaceholderText('Search products') as HTMLInputElement;
    fireEvent.change(input, { target: { value: code } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onQueryChange).toHaveBeenLastCalledWith(code);
    expect(input.value).toBe(code);
  });

  it('a scanner miss under a search debounce shows the stripped code and reports it', () => {
    vi.useFakeTimers();
    try {
      const onCodeMiss = vi.fn();
      const onQueryChange = vi.fn();
      render(<Catalogue {...props} searchDebounceMs={250} codePrefix="#" codeSuffix="!" onCodeMiss={onCodeMiss}
        onQueryChange={onQueryChange} />);
      const input = screen.getByPlaceholderText('Search products') as HTMLInputElement;
      fireEvent.change(input, { target: { value: '#Red!' } });
      fireEvent.keyDown(input, { key: 'Enter' });
      act(() => { vi.advanceTimersByTime(300); });
      expect(input.value).toBe('Red');
      expect(onCodeMiss).toHaveBeenCalledOnce();
      expect(onCodeMiss).toHaveBeenCalledWith('Red');
      expect(onQueryChange).toHaveBeenLastCalledWith('Red');
      expect(onQueryChange).not.toHaveBeenCalledWith('#Red!');
    } finally {
      vi.useRealTimers();
    }
  });

  it('names the picked filters when only items is empty', () => {
    render(<Catalogue {...props} items={[]} />);
    expect(within(screen.getByTestId('catalogue-empty')).getByText('No products match the picked filters.')).toBeTruthy();
  });

  it('names the typed query instead of the picked filters', () => {
    render(<Catalogue {...props} items={[]} />);
    fireEvent.change(screen.getByPlaceholderText('Search products'), { target: { value: 'hat' } });
    expect(within(screen.getByTestId('catalogue-empty')).getByText('No products match "hat".')).toBeTruthy();
  });

  it('says there are no products yet when products and items are empty', () => {
    render(<Catalogue {...props} products={[]} items={[]} />);
    expect(within(screen.getByTestId('catalogue-empty')).getByText('No products yet.')).toBeTruthy();
  });

  it('shows the loading state before the picked filters message', () => {
    render(<Catalogue {...props} items={[]} loading />);
    expect(screen.getByLabelText('Loading products…')).toBeTruthy();
  });
});

describe('Catalogue Any picks (#495)', () => {
  // A Woo variable product whose one variation fixes Colour and leaves the local group Size as "Any".
  const tee = (sizeId?: number) => ({ id: 70, name: 'Tee', type: 'variable', status: 'publish', attributes: [
    { name: 'Colour', variation: true, position: 0, options: ['Black'] },
    { ...(sizeId ? { id: sizeId } : {}), name: 'Size', variation: true, position: 1, options: ['S', 'M', 'L'] },
  ], variation_docs: [{ id: 71, status: 'publish', sku: 'TEE-BLACK', regular_price: '20', stock_status: 'instock',
    attributes: [{ name: 'Colour', option: 'Black' }] }] });
  function mountTee(pickAnyOptions?: boolean, sizeId?: number) {
    const onSelect = vi.fn();
    const product = tee(sizeId);
    render(<Catalogue products={[product]} traits={wooProductTraits} currency="EUR" onSelect={onSelect}
      lastSyncedAt={null} pickAnyOptions={pickAnyOptions} />);
    return { onSelect, product, variant: wooProductTraits.getVariants!(product, { currency: 'EUR' })[0] };
  }

  it('selects without picks when pickAnyOptions is unset', () => {
    const { onSelect, product, variant } = mountTee();
    expect(variant.options).toEqual({ Colour: 'Black' });
    fireEvent.click(screen.getByTestId('product-tile-Tee'));
    expect(onSelect).toHaveBeenCalledExactlyOnceWith({ product, variant });
    expect(screen.queryByLabelText('Choose options')).toBeNull();
  });

  it('asks for each Any group, then selects with the picks', () => {
    const { onSelect, product, variant } = mountTee(true);
    fireEvent.click(screen.getByTestId('product-tile-Tee'));
    const picker = within(screen.getByLabelText('Choose options'));
    expect(picker.getByText('Size')).toBeTruthy();
    expect(picker.queryByText('Colour')).toBeNull();
    const add = picker.getByRole('button', { name: 'Add to cart' });
    expect(add.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(add);
    expect(onSelect).not.toHaveBeenCalled();
    fireEvent.click(picker.getByText('L'));
    expect(add.getAttribute('aria-disabled')).not.toBe('true');
    fireEvent.click(add);
    expect(onSelect).toHaveBeenCalledExactlyOnceWith({ product, variant, picks: { Size: 'L' } });
    expect(screen.queryByLabelText('Choose options')).toBeNull();
  });

  it('selects directly when the group has an id (a global attribute)', () => {
    const { onSelect, product, variant } = mountTee(true, 5);
    fireEvent.click(screen.getByTestId('product-tile-Tee'));
    expect(screen.queryByLabelText('Choose options')).toBeNull();
    expect(onSelect).toHaveBeenCalledExactlyOnceWith({ product, variant });
  });

  it('closes the picker on Cancel without selecting', () => {
    const { onSelect } = mountTee(true);
    fireEvent.click(screen.getByTestId('product-tile-Tee'));
    const picker = within(screen.getByLabelText('Choose options'));
    fireEvent.click(picker.getByText('M'));
    fireEvent.click(picker.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByLabelText('Choose options')).toBeNull();
    expect(onSelect).not.toHaveBeenCalled();
  });

  it('sends a recognised draft straight to onSelect without opening the picker', () => {
    const product = { ...tee(), status: 'draft' };
    const variant = wooProductTraits.getVariants!(product, { currency: 'EUR' })[0];
    const onSelect = vi.fn();
    render(<Catalogue products={[product]} traits={wooProductTraits} currency="EUR" onSelect={onSelect}
      lastSyncedAt={null} pickAnyOptions />);
    const input = screen.getByPlaceholderText('Search products');
    fireEvent.change(input, { target: { value: 'TEE-BLACK' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onSelect).toHaveBeenCalledExactlyOnceWith({ product, variant });
    expect(screen.queryByLabelText('Choose options')).toBeNull();
  });

  it('opens the picker from a scanned code too', () => {
    const { onSelect, product, variant } = mountTee(true);
    const input = screen.getByPlaceholderText('Search products');
    fireEvent.change(input, { target: { value: 'TEE-BLACK' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onSelect).not.toHaveBeenCalled();
    const picker = within(screen.getByLabelText('Choose options'));
    fireEvent.click(picker.getByText('S'));
    fireEvent.click(picker.getByRole('button', { name: 'Add to cart' }));
    expect(onSelect).toHaveBeenCalledExactlyOnceWith({ product, variant, picks: { Size: 'S' } });
  });

  it('closes the picker when its product leaves the catalogue', () => {
    const onSelect = vi.fn();
    const props = { traits: wooProductTraits, currency: 'EUR', onSelect, lastSyncedAt: null, pickAnyOptions: true };
    const { rerender } = render(<Catalogue products={[tee()]} {...props} />);
    fireEvent.click(screen.getByTestId('product-tile-Tee'));
    expect(screen.getByLabelText('Choose options')).toBeTruthy();
    rerender(<Catalogue products={[]} {...props} />);
    expect(screen.queryByLabelText('Choose options')).toBeNull();
    expect(onSelect).not.toHaveBeenCalled();
  });
});

describe('v2 tile details', () => {
  const soldOut = { id: 'scarf', title: 'Grey Scarf', status: 'published', variants: [
    { id: 'scarf-one', title: 'One size', sku: 'SCARF', barcode: '333',
      prices: [{ amount: 15, currency_code: 'eur' }], manage_inventory: true, inventory_quantity: 0, allow_backorder: false },
  ] };

  it("shows the cart's summed quantity on the product tile and hides it at 0", () => {
    render(<Catalogue products={products} traits={traits} currency="EUR" onSelect={vi.fn()} lastSyncedAt={null}
      cartLines={[{ productId: 'shirt', quantity: 2 }, { productId: 'shirt', quantity: 1 }, { productId: 'hat', quantity: 5, custom: true }]} />);
    expect(screen.getByTestId('in-cart-shirt').textContent).toBe('3');
    expect(screen.getByLabelText('3 in cart')).toBeTruthy();
    expect(screen.queryByTestId('in-cart-hat')).toBeNull();
  });

  it('renders the filter chips with In Stock on and hides out-of-stock products', () => {
    render(<Catalogue products={[...products, soldOut]} traits={traits} currency="EUR" onSelect={vi.fn()} lastSyncedAt={null} showFilterBar />);
    expect(screen.getByTestId('filter-chip-inStock').getAttribute('aria-pressed')).toBe('true');
    expect(screen.queryByTestId('product-tile-Grey Scarf')).toBeNull();
    expect(screen.getByTestId('product-tile-Red Shirt')).toBeTruthy();
  });

  it('toggling In Stock passes the filter out and shows out-of-stock products', () => {
    const onFiltersChange = vi.fn();
    render(<Catalogue products={[...products, soldOut]} traits={traits} currency="EUR" onSelect={vi.fn()} lastSyncedAt={null} showFilterBar
      onFiltersChange={onFiltersChange} />);
    fireEvent.click(screen.getByTestId('filter-chip-inStock'));
    expect(onFiltersChange).toHaveBeenCalledWith({ inStock: false, featured: false, onSale: false });
    expect(screen.getByTestId('filter-chip-inStock').getAttribute('aria-pressed')).toBe('false');
    expect(screen.getByTestId('product-tile-Grey Scarf')).toBeTruthy();
  });

  it('In Stock hides backorder products by default and shows them once toggled off', () => {
    const backordered = { id: 'gloves', title: 'Wool Gloves', status: 'published', variants: [
      { id: 'gloves-one', title: 'One size', sku: 'GLOVES', barcode: '444',
        prices: [{ amount: 12, currency_code: 'eur' }], manage_inventory: true, inventory_quantity: 0, allow_backorder: true },
    ] };
    expect(traits.getStock(backordered).status).toBe('backorder');
    render(<Catalogue products={[...products, backordered]} traits={traits} currency="EUR" onSelect={vi.fn()} lastSyncedAt={null} showFilterBar />);
    expect(screen.queryByTestId('product-tile-Wool Gloves')).toBeNull();
    fireEvent.click(screen.getByTestId('filter-chip-inStock'));
    expect(screen.getByTestId('product-tile-Wool Gloves')).toBeTruthy();
  });

  it('In Stock keeps backorder products with inStockKeepsBackorder, and still drops out-of-stock ones', () => {
    const backordered = { id: 'gloves', title: 'Wool Gloves', status: 'published', variants: [
      { id: 'gloves-one', title: 'One size', sku: 'GLOVES', barcode: '444',
        prices: [{ amount: 12, currency_code: 'eur' }], manage_inventory: true, inventory_quantity: 0, allow_backorder: true },
    ] };
    render(<Catalogue products={[...products, backordered, soldOut]} traits={traits} currency="EUR" onSelect={vi.fn()} lastSyncedAt={null} showFilterBar inStockKeepsBackorder />);
    expect(screen.getByTestId('product-tile-Wool Gloves')).toBeTruthy();
    expect(screen.queryByTestId('product-tile-Grey Scarf')).toBeNull();
  });
});

describe('Catalogue On Sale chip', () => {
  const props = { traits, currency: 'EUR', onSelect: vi.fn(), lastSyncedAt: null,
    showFilterBar: true, filterChips: ['inStock', 'onSale'] as const };
  const baseVariant = { id: 'base', manage_inventory: false, prices: [{ amount: 12, currency_code: 'eur' }] };
  const saleVariant = { ...baseVariant, id: 'sale', calculated_price: { currency_code: 'eur',
    calculated_amount: 8, original_amount: 12, calculated_price: { price_list_type: 'sale' } } };
  const base = { id: 'regular', title: 'Regular', status: 'published', variants: [baseVariant] };
  const sale = { ...base, id: 'discounted', title: 'Discounted', variants: [saleVariant] };
  const simple = { id: 11, name: 'Simple', type: 'simple', status: 'publish', stock_status: 'instock',
    on_sale: false, regular_price: '20' };
  const toggle = () => fireEvent.click(screen.getByTestId('filter-chip-onSale'));
  const tile = (name: string) => screen.queryByTestId(`product-tile-${name}`);

  it('shows both products when On Sale is set but the filter bar is hidden', () => {
    render(<Catalogue {...props} products={[sale, base]} showFilterBar={false}
      filters={{ inStock: false, featured: false, onSale: true }} />);
    expect(tile(sale.title)).not.toBeNull();
    expect(tile(base.title)).not.toBeNull();
  });

  it('keeps a Medusa product with a calculated EUR sale price', () => {
    render(<Catalogue {...props} products={[sale, base]} />);
    toggle();
    expect(tile(sale.title)).not.toBeNull();
    expect(tile(base.title)).toBeNull();
  });

  it('hides a Medusa product with only a base price', () => {
    render(<Catalogue {...props} products={[base]} />);
    expect(tile(base.title)).not.toBeNull();
    toggle();
    expect(tile(base.title)).toBeNull();
  });

  it('shows the picked filters message when On Sale hides all products with In Stock on', () => {
    render(<Catalogue {...props} products={[base]} />);
    toggle();
    expect(screen.getByTestId('catalogue-empty-title').textContent).toBe('No products match the picked filters.');
  });

  it('shows the picked filters message when On Sale hides all products with In Stock off', () => {
    render(<Catalogue {...props} products={[base]} loading={false} filters={{ inStock: false, featured: false, onSale: true }} />);
    expect(screen.getByTestId('catalogue-empty-title').textContent).toBe('No products match the picked filters.');
  });

  it('keeps the empty catalogue message when On Sale is on', () => {
    render(<Catalogue {...props} products={[]} loading={false} />);
    toggle();
    expect(screen.getByTestId('catalogue-empty-title').textContent).toBe('No products yet.');
  });

  it('keeps a Medusa product when only its second variant is on sale', () => {
    render(<Catalogue {...props} products={[{ ...sale, variants: [baseVariant, saleVariant] }, base]} />);
    toggle();
    expect(tile(sale.title)).not.toBeNull();
    expect(tile(base.title)).toBeNull();
  });

  it('hides a product whose only sale price is in USD', () => {
    const usd = { ...saleVariant, calculated_price: { ...saleVariant.calculated_price, currency_code: 'usd' } };
    render(<Catalogue {...props} products={[{ ...sale, variants: [usd] }]} />);
    expect(tile(sale.title)).not.toBeNull();
    toggle();
    expect(tile(sale.title)).toBeNull();
  });

  it('keeps a Woo variable parent with a sale price only on its published variation', () => {
    const parent = { ...simple, id: 12, name: 'Variable', type: 'variable', on_sale: true,
      variation_docs: [{ id: 13, status: 'publish', on_sale: true, regular_price: '20', sale_price: '15' }] };
    render(<Catalogue {...props} traits={wooProductTraits} products={[parent, simple]} />);
    toggle();
    expect(tile(parent.name)).not.toBeNull();
    expect(tile(simple.name)).toBeNull();
  });

  it('hides a Woo simple product at its regular price', () => {
    render(<Catalogue {...props} traits={wooProductTraits} products={[simple]} />);
    expect(tile(simple.name)).not.toBeNull();
    toggle();
    expect(tile(simple.name)).toBeNull();
  });

  it('shows both products by default and restores them when On Sale is turned off', () => {
    render(<Catalogue {...props} products={[sale, base]} />);
    expect(tile(sale.title)).not.toBeNull();
    expect(tile(base.title)).not.toBeNull();
    toggle();
    expect(tile(base.title)).toBeNull();
    toggle();
    expect(tile(sale.title)).not.toBeNull();
    expect(tile(base.title)).not.toBeNull();
  });

  it('requires both In Stock and On Sale when both chips are on', () => {
    const soldOut = { ...sale, variants: [{ ...saleVariant, manage_inventory: true, inventory_quantity: 0 }] };
    render(<Catalogue {...props} products={[soldOut, base]} />);
    toggle();
    expect(tile(soldOut.title)).toBeNull();
    expect(tile(base.title)).toBeNull();
  });

  it('leaves supplied items untouched even with On Sale on', () => {
    const both = [sale, base];
    const { rerender } = render(<Catalogue {...props} products={both} items={both} />);
    toggle();
    expect(tile(sale.title)).not.toBeNull();
    expect(tile(base.title)).not.toBeNull();
    rerender(<Catalogue {...props} products={both} />);
    expect(tile(base.title)).toBeNull();
  });

  describe('Catalogue On Sale chip and salePrices (row 527)', () => {
    const discounted = { ...simple, id: 12, name: 'Discounted', on_sale: true, sale_price: '15' };
    const wooProps = { ...props, traits: wooProductTraits, products: [simple, discounted] };
    const noSaleTraits = { ...wooProductTraits, salePrices: false };
    const filters = { inStock: false, featured: false, onSale: true };
    const outOfStock = [simple, discounted].map((product) => ({ ...product, stock_status: 'outofstock' }));
    const stockAndSale = { inStock: true, featured: false, onSale: true };

    it('S1: draws On Sale by default when requested', () => {
      render(<Catalogue {...wooProps} />);
      expect(screen.getByTestId('filter-chip-onSale')).toBeTruthy();
    });

    it('S2: hides On Sale but keeps In Stock when salePrices is false', () => {
      render(<Catalogue {...wooProps} traits={noSaleTraits} />);
      expect(screen.queryByTestId('filter-chip-onSale')).toBeNull();
      expect(screen.getByTestId('filter-chip-inStock')).toBeTruthy();
    });

    it('S3: ignores a controlled On Sale filter when salePrices is false', () => {
      render(<Catalogue {...wooProps} traits={noSaleTraits} filters={filters} />);
      expect(tile(simple.name)).not.toBeNull();
      expect(tile(discounted.name)).not.toBeNull();
    });

    it('S4: applies the same controlled filter with default traits', () => {
      render(<Catalogue {...wooProps} filters={filters} />);
      expect(tile(simple.name)).toBeNull();
      expect(tile(discounted.name)).not.toBeNull();
    });

    it('S5: says no products in stock, not picked filters, when salePrices is false', () => {
      render(<Catalogue {...wooProps} products={outOfStock} traits={noSaleTraits} filters={stockAndSale} />);
      expect(screen.getByTestId('catalogue-empty-title').textContent).toBe('No products in stock.');
    });

    it('S5b: says no products match the picked filters with default traits', () => {
      render(<Catalogue {...wooProps} products={outOfStock} filters={stockAndSale} />);
      expect(screen.getByTestId('catalogue-empty-title').textContent).toBe('No products match the picked filters.');
    });

    it('S6: draws On Sale when salePrices is true', () => {
      render(<Catalogue {...wooProps} traits={{ ...wooProductTraits, salePrices: true }} />);
      expect(screen.getByTestId('filter-chip-onSale')).toBeTruthy();
    });
  });
});

describe('Catalogue Featured chip', () => {
  const featured = { id: 11, name: 'Featured', type: 'simple', status: 'publish', stock_status: 'instock', featured: true };
  const regular = { ...featured, id: 12, name: 'Regular', featured: false };
  const props = { products: [featured, regular], traits: wooProductTraits, currency: 'EUR', onSelect: vi.fn(),
    lastSyncedAt: null, showFilterBar: true, filterChips: ['inStock', 'featured'] as const };
  const filters = { inStock: false, featured: true, onSale: false };
  const tile = (name: string) => screen.queryByTestId(`product-tile-${name}`);

  it('keeps only featured products when pressed', () => {
    render(<Catalogue {...props} />);
    expect(tile(regular.name)).not.toBeNull();
    fireEvent.click(screen.getByTestId('filter-chip-featured'));
    expect(tile(featured.name)).not.toBeNull();
    expect(tile(regular.name)).toBeNull();
  });

  it('does not filter when the bar is hidden', () => {
    render(<Catalogue {...props} showFilterBar={false} filters={filters} />);
    expect(tile(featured.name)).not.toBeNull();
    expect(tile(regular.name)).not.toBeNull();
  });

  it('omits the Featured chip but keeps In Stock for Medusa', () => {
    render(<Catalogue {...props} products={products} traits={traits} />);
    expect(screen.queryByTestId('filter-chip-featured')).toBeNull();
    expect(screen.getByTestId('filter-chip-inStock')).not.toBeNull();
  });

  it('does not filter Medusa products when Featured is on', () => {
    render(<Catalogue {...props} products={products} traits={traits} filters={filters} />);
    for (const product of products) expect(tile(product.title)).not.toBeNull();
  });

  it('keeps the in-stock message for Medusa when Featured is on and nothing is in stock', () => {
    const soldOut = products.map((product) => ({ ...product,
      variants: product.variants.map((variant) => ({ ...variant, manage_inventory: true, inventory_quantity: 0 })),
    }));
    render(<Catalogue {...props} products={soldOut} traits={traits} filters={{ inStock: true, featured: true, onSale: false }} />);
    expect(screen.getByTestId('catalogue-empty-title').textContent).toBe('No products in stock.');
  });

  it('shows supplied items in their given order when Featured is on', () => {
    render(<Catalogue {...props} items={[regular, featured]} filters={filters} />);
    expect(screen.getAllByTestId(/^product-tile-/)).toEqual([tile(regular.name), tile(featured.name)]);
  });

  it('shows the picked filters message when Featured hides every product', () => {
    render(<Catalogue {...props} products={[regular]} filters={filters} />);
    expect(screen.getByTestId('catalogue-empty-title').textContent).toBe('No products match the picked filters.');
  });
});

describe('Catalogue term pills', { timeout: 20_000 }, () => {
  const mug = { id: 'mug', title: 'Plain Mug', status: 'published', variants: [
    { id: 'mug-one', title: 'One size', sku: 'MUG', barcode: '555', prices: [{ amount: 8, currency_code: 'eur' }], manage_inventory: false },
  ] };
  const all = [...products, mug];
  const press = (testID: string) => fireEvent.click(screen.getByTestId(testID));
  const pick = (group: string, term: string) => { press(`filter-chip-group-${group}`); press(`filter-chip-group-${group}-${term}`); };
  const groupIds = () => screen.queryAllByTestId(/^filter-chip-group-[^-]+$/).map((node) => node.getAttribute('data-testid'));
  const tiles = () => ['Blue Hat', 'Red Shirt', 'Plain Mug'].filter((name) => screen.queryByTestId(`product-tile-${name}`));
  function show(props: Partial<ComponentProps<typeof Catalogue<(typeof all)[number]>>> = {}, docs = all) {
    const element = (list: typeof all) => <><Catalogue products={list} traits={termTraits} currency="EUR" onSelect={vi.fn()} lastSyncedAt={null}
      showFilterBar termPills {...props} /><PortalHost /></>;
    const view = render(element(docs));
    return { rerender: (list: typeof all) => view.rerender(element(list)) };
  }

  it('T1: draws no term pill without termPills, or without showFilterBar', () => {
    show({ termPills: undefined });
    expect(groupIds()).toEqual([]);
    expect(tiles()).toEqual(['Blue Hat', 'Red Shirt', 'Plain Mug']);
    cleanup();
    show({ showFilterBar: undefined });
    expect(groupIds()).toEqual([]);
  });

  it("T2: termPills draws every group in listTermGroups' name order", () => {
    show();
    expect(groupIds()).toEqual(['filter-chip-group-f2', 'filter-chip-group-f1']);
    expect(screen.getByTestId('filter-chip-group-f2').textContent).toBe('Brand');
    expect(screen.getByTestId('filter-chip-group-f1').textContent).toBe('Colour');
  });

  it('T-ORDER1: filterBarOrder draws a term group before In Stock', () => {
    show({ filterChips: ['inStock'], filterBarOrder: ['f1', 'inStock', 'f2'] });
    expect(screen.getAllByTestId(/^filter-chip-(group-[^-]+|[a-zA-Z]+)$/).map((node) => node.getAttribute('data-testid')))
      .toEqual(['filter-chip-group-f1', 'filter-chip-inStock', 'filter-chip-group-f2']);
  });

  it('T-ORDER2: without filterBarOrder In Stock still leads the term groups', () => {
    show({ filterChips: ['inStock'] });
    expect(screen.getAllByTestId(/^filter-chip-(group-[^-]+|[a-zA-Z]+)$/).map((node) => node.getAttribute('data-testid')))
      .toEqual(['filter-chip-inStock', 'filter-chip-group-f2', 'filter-chip-group-f1']);
  });

  it('T3: an array of group ids draws those groups in its order and drops unknown ids', () => {
    show({ termPills: ['f1', 'missing', 'f2'] });
    expect(groupIds()).toEqual(['filter-chip-group-f1', 'filter-chip-group-f2']);
  });

  it('T4: a pick narrows the grid and the pill reads the term', () => {
    show();
    pick('f2', 'a1');
    expect(tiles()).toEqual(['Blue Hat', 'Red Shirt']);
    expect(screen.getByTestId('filter-chip-group-f2').textContent).toBe('Acme');
  });

  it('T5: picks in two groups AND together', () => {
    show();
    pick('f2', 'a1');
    pick('f1', 'blue');
    expect(tiles()).toEqual(['Blue Hat']);
  });

  it("T6: each pill's x clears its pick", () => {
    show();
    pick('f2', 'a1');
    pick('f1', 'blue');
    press('filter-chip-group-f1-remove');
    expect(tiles()).toEqual(['Blue Hat', 'Red Shirt']);
    press('filter-chip-group-f2-remove');
    expect(tiles()).toEqual(['Blue Hat', 'Red Shirt', 'Plain Mug']);
  });

  it('T7: picks no product carries say so in the grid', () => {
    show();
    pick('f2', 'z1');
    pick('f1', 'red');
    expect(screen.getByTestId('catalogue-empty-title').textContent).toBe('No products match the picked filters.');
  });

  it('CE5: Clear filters clears all term picks and restores the tiles', () => {
    const onTermPicksChange = vi.fn();
    show({ onTermPicksChange });
    pick('f2', 'z1');
    pick('f1', 'red');
    press('catalogue-clear-filters');
    expect(onTermPicksChange).toHaveBeenLastCalledWith({});
    expect(tiles()).toEqual(['Blue Hat', 'Red Shirt', 'Plain Mug']);
  });

  it("T8: the pill's search filters its terms by name", () => {
    show();
    press('filter-chip-group-f2');
    fireEvent.change(screen.getByTestId('filter-chip-group-f2-search'), { target: { value: 'ZE' } });
    expect(screen.queryByTestId('filter-chip-group-f2-z1')).not.toBeNull();
    expect(screen.queryByTestId('filter-chip-group-f2-a1')).toBeNull();
  });

  it('T9: a pick whose term vanished is not applied, and applies again when the term returns', () => {
    const view = show();
    pick('f2', 'z1');
    expect(tiles()).toEqual(['Plain Mug']);
    view.rerender(products);
    expect(tiles()).toEqual(['Blue Hat', 'Red Shirt']);
    expect(screen.getByTestId('filter-chip-group-f2').textContent).toBe('Brand');
    view.rerender(all);
    expect(tiles()).toEqual(['Plain Mug']);
  });

  it('T10: draws no term pill with items', () => {
    show({ items: all });
    expect(screen.queryAllByTestId(/^filter-chip-group-/)).toEqual([]);
    expect(tiles()).toEqual(['Blue Hat', 'Red Shirt', 'Plain Mug']);
  });

  it('T11: a pick is never reported or saved', () => {
    const onFiltersChange = vi.fn();
    const onStateChange = vi.fn();
    const saveViewState = vi.fn();
    show({ onFiltersChange, onStateChange, saveViewState });
    pick('f2', 'a1');
    press('filter-chip-group-f2-remove');
    expect(tiles()).toEqual(['Blue Hat', 'Red Shirt', 'Plain Mug']);
    expect(onFiltersChange).not.toHaveBeenCalled();
    expect(onStateChange).not.toHaveBeenCalled();
    expect(saveViewState).not.toHaveBeenCalled();
  });

  it('reports an uncontrolled Brand pick and filters the tiles', () => {
    const onTermPicksChange = vi.fn();
    show({ onTermPicksChange });
    pick('f2', 'a1');
    expect(onTermPicksChange).toHaveBeenLastCalledWith({ f2: 'a1' });
    expect(tiles()).toEqual(['Blue Hat', 'Red Shirt']);
  });

  it('reports both groups after a second uncontrolled pick', () => {
    const onTermPicksChange = vi.fn();
    show({ onTermPicksChange });
    pick('f2', 'a1');
    pick('f1', 'blue');
    expect(onTermPicksChange).toHaveBeenLastCalledWith({ f2: 'a1', f1: 'blue' });
    expect(tiles()).toEqual(['Blue Hat']);
  });

  it('reports empty picks and restores all tiles when Brand is cleared', () => {
    const onTermPicksChange = vi.fn();
    show({ onTermPicksChange });
    pick('f2', 'a1');
    press('filter-chip-group-f2-remove');
    expect(onTermPicksChange).toHaveBeenLastCalledWith({});
    expect(tiles()).toEqual(['Blue Hat', 'Red Shirt', 'Plain Mug']);
  });

  it('shows the controlled Brand pick on the pill and in the grid', () => {
    show({ termPicks: { f2: 'z1' } });
    expect(screen.getByTestId('filter-chip-group-f2').textContent).toBe('Zest');
    expect(tiles()).toEqual(['Plain Mug']);
  });

  it('reports a requested Brand pick without changing the controlled grid', () => {
    const onTermPicksChange = vi.fn();
    show({ termPicks: { f2: 'z1' }, onTermPicksChange });
    pick('f2', 'a1');
    expect(onTermPicksChange).toHaveBeenLastCalledWith({ f2: 'a1' });
    expect(tiles()).toEqual(['Plain Mug']);
  });

  it('updates the grid when the app supplies the requested Brand pick', () => {
    const props = { products: all, traits: termTraits, currency: 'EUR', onSelect: vi.fn(), lastSyncedAt: null, onTermPicksChange: vi.fn() };
    const element = (brandId: string) => <><Catalogue {...props} showFilterBar termPills termPicks={{ f2: brandId }} /><PortalHost /></>;
    const view = render(element('z1'));
    pick('f2', 'a1');
    expect(props.onTermPicksChange).toHaveBeenLastCalledWith({ f2: 'a1' });
    expect(tiles()).toEqual(['Plain Mug']);
    view.rerender(element('a1'));
    expect(tiles()).toEqual(['Blue Hat', 'Red Shirt']);
  });

  it('hides pills beside supplied items without a callback even with controlled picks', () => {
    show({ items: all, termPicks: { f2: 'z1' } });
    expect(groupIds()).toEqual([]);
  });

  it('reports a pick beside supplied items without narrowing the list', () => {
    const onTermPicksChange = vi.fn();
    show({ items: all, onTermPicksChange });
    pick('f2', 'z1');
    expect(onTermPicksChange).toHaveBeenLastCalledWith({ f2: 'z1' });
    expect(tiles()).toEqual(['Blue Hat', 'Red Shirt', 'Plain Mug']);
  });

  it('does not rescan terms when only the pick callback changes', () => {
    const getTerms = vi.fn(termTraits.getTerms);
    const props = { products: all, items: all, traits: { ...termTraits, getTerms }, currency: 'EUR', onSelect: vi.fn(), lastSyncedAt: null };
    const element = () => <Catalogue {...props} showFilterBar termPills onTermPicksChange={() => undefined} />;
    const view = render(element());
    const initialCalls = getTerms.mock.calls.length;
    expect(initialCalls).toBeGreaterThan(0);
    view.rerender(element());
    expect(getTerms).toHaveBeenCalledTimes(initialCalls);
  });

  it('shows the controlled Brand pill beside the app-filtered list', () => {
    show({ items: [mug], termPicks: { f2: 'z1' }, onTermPicksChange: vi.fn() });
    expect(screen.getByTestId('filter-chip-group-f2').textContent).toBe('Zest');
    expect(tiles()).toEqual(['Plain Mug']);
  });

  it('does not apply a controlled pick that no product holds', () => {
    show({ termPicks: { f2: 'gone' } });
    expect(tiles()).toEqual(['Blue Hat', 'Red Shirt', 'Plain Mug']);
  });
});

describe('filterTerms', { timeout: 20_000 }, () => {
  const press = (testID: string) => fireEvent.click(screen.getByTestId(testID));
  const chipIds = () => screen.queryAllByTestId(/^filter-chip-(inStock|featured|onSale|category|tag|brand)$/)
    .map((node) => node.getAttribute('data-testid'));
  const options = [{ value: '15', label: 'Clothing' }, { value: '16', label: 'Kitchen' }];
  const term = (value?: string) => ({ options, value, onChange: vi.fn() });
  const element = (props: Partial<ComponentProps<typeof Catalogue<(typeof products)[number]>>> = {}) => (
    <><Catalogue products={products} traits={traits} currency="EUR" onSelect={vi.fn()} lastSyncedAt={null}
      showFilterBar filterChips={['inStock', 'onSale', 'category', 'tag', 'brand']} {...props} /><PortalHost /></>
  );

  it('FT1: draws Category, Tag and Brand after the toggles, in filterChips order, only with filterTerms or onFilterTermPress', () => {
    const view = render(element({ filterTerms: { category: term(), tag: term(), brand: term() } }));
    expect(chipIds()).toEqual(['filter-chip-inStock', 'filter-chip-onSale', 'filter-chip-category', 'filter-chip-tag', 'filter-chip-brand']);
    view.rerender(element());
    expect(chipIds()).toEqual(['filter-chip-inStock', 'filter-chip-onSale']);
    expect(screen.queryByTestId('filter-chip-category')).toBeNull();
    expect(screen.queryByTestId('filter-chip-tag')).toBeNull();
    expect(screen.queryByTestId('filter-chip-brand')).toBeNull();
  });

  it('FT2: a filterTerms pick reports through its onChange and the pill reads the picked term', () => {
    const category = term();
    const view = render(element({ filterTerms: { category } }));
    expect(screen.getByTestId('filter-chip-category').textContent).toBe('Category');
    press('filter-chip-category');
    press('filter-chip-category-16');
    expect(category.onChange).toHaveBeenCalledExactlyOnceWith('16');
    view.rerender(element({ filterTerms: { category: { ...category, value: '16' } } }));
    expect(screen.getByTestId('filter-chip-category').textContent).toBe('Kitchen');
  });

  it('FT3: a chip without a filterTerms entry calls onFilterTermPress', () => {
    const onFilterTermPress = vi.fn();
    render(element({ filterChips: ['inStock', 'tag'], onFilterTermPress }));
    press('filter-chip-tag');
    expect(onFilterTermPress).toHaveBeenCalledExactlyOnceWith('tag');
  });

  it('FT4: an app term pick with no products offers Clear filters, which clears the pick', () => {
    const category = term('16');
    render(element({ products: [], lastSyncedAt: new Date(2026, 0, 1), filterTerms: { category } }));
    expect(screen.getByTestId('catalogue-empty-title').textContent).toBe('No products match the picked filters.');
    press('catalogue-clear-filters');
    expect(category.onChange).toHaveBeenCalledExactlyOnceWith(undefined);
  });

  it('FT5: with the filter bar off, an app term pick leaves the empty store reading No products yet.', () => {
    // showFilterBar must be true for a listed chip's pick to count.
    render(element({
      products: [],
      lastSyncedAt: new Date(2026, 0, 1),
      showFilterBar: false,
      filterTerms: { category: term('16') },
    }));
    expect(screen.getByTestId('catalogue-empty-title').textContent).toBe('No products yet.');
    expect(screen.queryByTestId('catalogue-clear-filters')).toBeNull();
  });

  it('FT6: an app term pick whose chip is not in filterChips leaves the empty store reading No products yet.', () => {
    // filterChips must include the picked term's chip even when the bar is shown.
    render(element({
      products: [],
      lastSyncedAt: new Date(2026, 0, 1),
      filterChips: ['inStock', 'onSale'],
      filterTerms: { category: term('16') },
    }));
    expect(screen.getByTestId('catalogue-empty-title').textContent).toBe('No products yet.');
    expect(screen.queryByTestId('catalogue-clear-filters')).toBeNull();
  });
});
