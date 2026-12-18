import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { ComponentProps, ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ConnectorProvider, type TallyConnector } from '@tallyui/core';
import { medusaConnector } from '@tallyui/connector-medusa';
import type { TileFields } from '@tallyui/pos';
import { Catalogue } from '../sale/catalogue';
import type { ProductGrid } from '../product';
import { renderedClasses } from './fiber';

// #1222. The harness of catalogue-tile-fields.test.tsx (its mocks, products and mount, copied), but ProductImage draws
// a marker so a drawn picture is visible, and the cap has a thumbnail.
vi.mock('../product', async () => ({
  ...await vi.importActual<typeof import('../product')>('../product'),
  ProductGrid: ({ items, renderItem, emptyState, numColumns }: ComponentProps<typeof ProductGrid>) => (
    <div data-testid="grid" data-columns={numColumns}>
      {items.length ? items.map((item: { id: string }, index: number) => <div key={item.id}>{renderItem(item, index)}</div>) : emptyState}
    </div>
  ),
  ProductImage: ({ doc }: { doc: { id: string } }) => <div data-testid={`image-${doc.id}`} />,
}));
vi.mock('../input', () => ({
  SearchInput: ({ value, onChangeText, placeholder }: { value: string; onChangeText: (text: string) => void; placeholder?: string }) => (
    <input value={value} placeholder={placeholder} onChange={(event) => onChangeText(event.target.value)} />
  ),
}));
vi.mock('../ui', async (importOriginal) => ({
  ...await importOriginal<typeof import('../ui')>(),
  VStack: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
}));

const traits = medusaConnector.traits.product;
const products = [
  // On sale, with a SKU, a barcode, two categories and a picture.
  { id: 'cap', title: 'Sale Cap', status: 'published', thumbnail: 'https://example.test/cap.jpg', categories: [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }], variants: [
    { id: 'cap-one', title: 'One size', sku: 'CAP-1', barcode: '9990001', prices: [{ amount: 20, currency_code: 'eur' }],
      calculated_price: { currency_code: 'eur', calculated_amount: 16, original_amount: 20, calculated_price: { price_list_type: 'sale' } },
      manage_inventory: false },
  ] },
  // No picture, no SKU, no barcode, no categories.
  { id: 'mug', title: 'Plain Mug', status: 'published', variants: [
    { id: 'mug-one', title: 'One size', prices: [{ amount: 5, currency_code: 'eur' }], manage_inventory: false },
  ] },
  // Out of stock, no picture.
  { id: 'scarf', title: 'Gone Scarf', status: 'published', variants: [
    { id: 'scarf-one', title: 'One size', sku: 'SCARF-1', prices: [{ amount: 8, currency_code: 'eur' }], manage_inventory: true, inventory_quantity: 0 },
  ] },
];

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

function mount(tileLayout?: 'card' | 'poster', tileFields?: Partial<TileFields>, onSelect = vi.fn()) {
  render(
    <ConnectorProvider connector={medusaConnector as TallyConnector}>
      <Catalogue products={products} traits={traits} currency="EUR" onSelect={onSelect} lastSyncedAt={new Date()}
        tileFields={tileFields} tileLayout={tileLayout} />
    </ConnectorProvider>,
  );
}
const tile = (name: string) => screen.getByTestId(`product-tile-${name}`);
const face = (name: string) => screen.getByTestId(`product-tile-${name}-face`);
const ALL_OFF: TileFields = { name: false, price: false, onSale: false, sku: false, barcode: false, categories: false, stock: false };

describe('Catalogue tileLayout="poster"', () => {
  it('L1: without tileLayout, or with "card", the tile is the card: no face, the image inside the tile, the price coloured', () => {
    for (const layout of [undefined, 'card'] as const) {
      mount(layout);
      expect(screen.queryAllByTestId(/^product-tile-.*-face$/)).toHaveLength(0);
      expect(tile('Sale Cap').contains(screen.getByTestId('image-cap'))).toBe(true);
      expect(renderedClasses(within(tile('Sale Cap')).getByText(/16\.00/))).toContain('text-sale');
      expect(renderedClasses(within(tile('Plain Mug')).getByText(/5\.00/))).toContain('text-price');
      cleanup();
    }
  });

  it('L2: a product with an image draws a square picture and a 48 px band under it', () => {
    mount('poster');
    const square = screen.getByTestId('product-tile-Sale Cap-square');
    const band = screen.getByTestId('product-tile-Sale Cap-band');
    expect(tile('Sale Cap').contains(face('Sale Cap'))).toBe(true);
    expect(renderedClasses(face('Sale Cap'))).not.toContain('aspect-square');
    expect(renderedClasses(square)).toContain('aspect-square');
    expect(face('Sale Cap').contains(square)).toBe(true);
    expect(square.contains(screen.getByTestId('image-cap'))).toBe(true);
    expect(face('Sale Cap').contains(band)).toBe(true);
    expect(square.nextElementSibling).toBe(band);
    expect(band.style.height).toBe('48px');
    expect(screen.queryByTestId('product-tile-Sale Cap-fallback')).toBeNull();
  });

  it('L3: a product without an image draws its initial on the face and no picture', () => {
    mount('poster');
    const fallback = screen.getByTestId('product-tile-Plain Mug-fallback');
    expect(face('Plain Mug').contains(fallback)).toBe(true);
    expect(screen.getByTestId('product-tile-Plain Mug-square').contains(fallback)).toBe(true);
    expect(renderedClasses(face('Plain Mug'))).toContain('bg-primary/10');
    expect(renderedClasses(face('Sale Cap'))).toContain('bg-card');
    expect(renderedClasses(face('Sale Cap'))).not.toContain('bg-primary/10');
    expect(fallback.textContent).toBe('P');
    expect(screen.queryByTestId('image-mug')).toBeNull();
  });

  it('L4: the words sit over the picture\'s foot, after the fallback', () => {
    mount('poster');
    const words = screen.getByTestId('product-tile-Plain Mug-words');
    const fallback = screen.getByTestId('product-tile-Plain Mug-fallback');
    expect(face('Plain Mug').contains(words)).toBe(true);
    expect(fallback.compareDocumentPosition(words) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(renderedClasses(words)).toEqual(expect.arrayContaining(['absolute', 'bottom-0']));
    expect(words.textContent).toContain('Plain Mug');
  });

  it('L4b: only a poster with a picture has a scrim', () => {
    mount('poster');
    expect(screen.getByTestId('product-tile-Sale Cap-words-plateau')).toBeTruthy();
    expect(screen.queryByTestId('product-tile-Plain Mug-words-plateau')).toBeNull();
  });

  it('L5: the price is bold in the foreground colour, with the struck was-price kept', () => {
    mount('poster');
    const mugPrice = renderedClasses(within(tile('Plain Mug')).getByText(/5\.00/));
    expect(mugPrice).toEqual(expect.arrayContaining(['text-foreground', 'font-bold']));
    expect(mugPrice).not.toContain('text-price');
    const capPrice = renderedClasses(within(tile('Sale Cap')).getByText(/16\.00/));
    expect(capPrice).not.toContain('text-sale');
    expect(capPrice).not.toContain('text-price');
    expect(tile('Sale Cap').textContent).toMatch(/\(was .*20\.00\)/);
  });

  it('L5b: the poster name is bold, the card name is not', () => {
    mount('poster');
    const nameClasses = () => renderedClasses(within(tile('Plain Mug')).getByText('Plain Mug'));
    expect(nameClasses()).toContain('font-bold');
    expect(nameClasses()).not.toContain('font-medium');
    cleanup();
    mount('card');
    expect(nameClasses()).not.toContain('font-bold');
  });

  it('L5c: the poster name and price are 14 px (text-base) as v2 tile-words; the card name stays text-sm', () => {
    mount('poster');
    const name = renderedClasses(within(tile('Plain Mug')).getByText('Plain Mug'));
    expect(name).toEqual(expect.arrayContaining(['text-base', 'leading-tight', 'font-bold']));
    expect(name).not.toContain('text-sm');
    const price = renderedClasses(within(tile('Plain Mug')).getByText(/5\.00/));
    expect(price).toEqual(expect.arrayContaining(['text-base', 'font-bold', 'text-foreground']));
    expect(price).not.toContain('text-sm');
    cleanup();
    mount('card');
    expect(renderedClasses(within(tile('Plain Mug')).getByText('Plain Mug'))).toContain('text-sm');
  });

  it('L6: tileFields still chooses the words; with every field off there is no band', () => {
    mount('poster', { name: false, sku: true });
    expect(screen.getByTestId('product-tile-Sale Cap-words').textContent).not.toContain('Sale Cap');
    expect(tile('Sale Cap').getAttribute('aria-label')).toBe('Sale Cap');
    expect(screen.getByTestId('product-tile-Sale Cap-words').textContent).toContain('SKU CAP-1');
    cleanup();
    mount('poster');
    expect(screen.getByTestId('product-tile-Gone Scarf-words').textContent).toContain('Out of Stock');
    cleanup();
    mount('poster', ALL_OFF);
    expect(screen.queryAllByTestId(/^product-tile-.*-words$/)).toHaveLength(0);
  });

  it('L7: the in-cart badge and the press still work in a poster', () => {
    const onSelect = vi.fn();
    render(
      <ConnectorProvider connector={medusaConnector as TallyConnector}>
        <Catalogue products={products} traits={traits} currency="EUR" onSelect={onSelect} lastSyncedAt={new Date()}
          tileLayout="poster" cartLines={[{ productId: 'mug', quantity: 2 }]} />
      </ConnectorProvider>,
    );
    expect(tile('Plain Mug').contains(screen.getByTestId('in-cart-mug'))).toBe(true);
    expect(screen.getByTestId('in-cart-mug').textContent).toBe('2');
    fireEvent.click(tile('Plain Mug'));
    expect(onSelect).toHaveBeenCalledTimes(1);
  });

  it('L8: loading posters have a square and a 48 px band, and cards keep their 83 px band', () => {
    const mountLoading = (tileLayout?: 'poster') =>
      render(<Catalogue products={[]} traits={traits} currency="EUR" onSelect={vi.fn()} lastSyncedAt={null} tileLayout={tileLayout} />);
    mountLoading('poster');
    const tiles = screen.getAllByTestId('catalogue-loading-tile');
    expect(tiles.length).toBeGreaterThan(0);
    for (const loadingTile of tiles) {
      expect(renderedClasses(loadingTile)).not.toContain('aspect-square');
      expect(Array.from(loadingTile.children).some((child) => renderedClasses(child).includes('aspect-square'))).toBe(true);
      expect(within(loadingTile).getByTestId('catalogue-loading-poster-band').style.height).toBe('48px');
    }
    expect(screen.queryByTestId('catalogue-loading-band')).toBeNull();
    cleanup();
    mountLoading();
    expect(screen.getAllByTestId('catalogue-loading-band')[0].style.height).toBe('83px');
  });

  it('L8b: the poster skeleton counts rows using the column width (pane less 16 px) plus the 48 px band', () => {
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(808);
    render(<Catalogue products={[]} traits={traits} currency="EUR" onSelect={vi.fn()} lastSyncedAt={null} tileLayout="poster" />);
    const grid = screen.getByTestId('grid');
    const pane = grid.parentElement as HTMLElement & {
      __reactLayoutHandler: (event: { nativeEvent: { layout: { width: number } } }) => void;
    };
    const loading = screen.getByTestId('catalogue-loading') as HTMLElement & {
      __reactLayoutHandler: (event: { nativeEvent: { layout: { height: number } } }) => void;
    };
    act(() => pane.__reactLayoutHandler({ nativeEvent: { layout: { width: 808 } } }));
    act(() => loading.__reactLayoutHandler({ nativeEvent: { layout: { height: 900 } } }));
    const columns = Number(grid.getAttribute('data-columns'));
    const rows = screen.getAllByTestId('catalogue-loading-tile').length / columns;
    expect(rows).toBe(Math.ceil(900 / ((808 - 16) / columns + 48)));
    expect(rows).not.toBe(Math.ceil(900 / ((808 - 16) / columns)));
    act(() => loading.__reactLayoutHandler({ nativeEvent: { layout: { height: 740 } } }));
    const rows740 = screen.getAllByTestId('catalogue-loading-tile').length / columns;
    expect(rows740).toBe(Math.ceil(740 / ((808 - 16) / columns + 48)));
    expect(rows740).not.toBe(Math.ceil(740 / ((808 - 8) / columns + 48)));
  });

  it('L9: the fallback initial is hidden from screen readers', () => {
    mount('poster');
    const fallback = screen.getByTestId('product-tile-Plain Mug-fallback');
    expect(fallback.getAttribute('aria-hidden')).toBe('true');
  });
});
