import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '../i18n';
import { Text } from 'react-native';
import { VariantParentTile, VariantTile } from '../product/variant-tile';
import { renderedClasses } from './fiber';

// vendurepos gap 9.9c: the drill's variant tile follows the grid's Tile Fields (v2 variation-tile.tsx:136,180).
afterEach(() => cleanup());

function mount(props: Partial<ComponentProps<typeof VariantTile>> = {}) {
  render(<VariantTile testID="vt" name="Tee" chips={['Red', 'L']} price="€20.00" stockStatus="in_stock" onPress={vi.fn()} {...props} />);
}
const tile = () => screen.getByTestId('vt');
const text = () => tile().textContent ?? '';

describe('VariantTile fields', () => {
  it('V1: by default shows the name, both chips, the price and the stock, no SKU and no tile label', () => {
    mount({ sku: 'T-RED' });
    expect(text()).toContain('Tee');
    expect(screen.getByTestId('vt-chips').textContent).toBe('RedL');
    expect(text()).toContain('€20.00');
    expect(text()).toContain('In Stock');
    expect(text()).not.toContain('SKU');
    expect(tile().getAttribute('aria-label')).toBeNull();
  });

  it('V1b: the parent name is text-xs at v2\'s foreground/70 ink on the card and the poster (variation-tile.tsx:182)', () => {
    mount();
    const card = renderedClasses(screen.getByText('Tee'));
    expect(card).toContain('text-xs');
    expect(card).toContain('text-foreground/70');
    expect(card).not.toContain('text-muted-foreground');
    cleanup();
    mount({ poster: true });
    const poster = renderedClasses(screen.getByText('Tee'));
    expect(poster).toContain('text-xs');
    expect(poster).toContain('text-foreground/70');
    expect(poster).not.toContain('text-muted-foreground');
  });

  it('V2: with name off, no name and no chips; the tile is labelled with the name and chips', () => {
    mount({ fields: { name: false } });
    expect(text()).not.toContain('Tee');
    expect(screen.queryByTestId('vt-chips')).toBeNull();
    expect(tile().getAttribute('aria-label')).toBe('Tee, Red, L');
  });

  it('V2b: the tile label reads the list separator from the catalogue', () => {
    render(<I18nProvider locale="fr" resources={{ fr: { 'common.list_separator': ' · ' } }}>
      <VariantTile testID="vt" name="Tee" chips={['Red', 'L']} price="€20.00" stockStatus="in_stock" onPress={vi.fn()} fields={{ name: false }} />
    </I18nProvider>);
    expect(tile().getAttribute('aria-label')).toBe('Tee · Red · L');
  });

  it('V3: with price off, no price shows', () => {
    mount({ fields: { price: false } });
    expect(text()).not.toContain('€20.00');
    expect(text()).toContain('In Stock');
  });

  it('V4: SKU then barcode after the price; no SKU prop draws no SKU; categories draw nothing', () => {
    mount({ fields: { sku: true, barcode: true, categories: true }, sku: 'T-RED', barcode: '123' });
    const words = text();
    const sku = words.indexOf('SKU T-RED');
    expect(sku).toBeGreaterThan(words.indexOf('€20.00'));
    expect(words.indexOf('123')).toBeGreaterThan(sku);
    expect(words).toBe('TeeRedL€20.00SKU T-RED123In Stock');
    cleanup();
    mount({ fields: { sku: true, barcode: true }, barcode: '123' });
    expect(text()).not.toContain('SKU');
    expect(text()).toContain('123');
  });

  it('V5: with stock off, in stock shows nothing, out of stock still shows, unless price is off too', () => {
    mount({ fields: { stock: false } });
    expect(text()).not.toContain('In Stock');
    cleanup();
    mount({ fields: { stock: false }, stockStatus: 'out_of_stock' });
    expect(text()).toContain('Sold out');
    expect(text()).not.toContain('Out of Stock');
    cleanup();
    mount({ fields: { stock: false, price: false }, stockStatus: 'out_of_stock' });
    expect(text()).not.toContain('Sold out');
  });

  it('V5b: with stock on, an out-of-stock variant keeps the status word', () => {
    mount({ fields: { stock: true }, stockStatus: 'out_of_stock' });
    expect(text()).toContain('Out of Stock');
    expect(text()).not.toContain('Sold out');
  });
});

describe('VariantTile poster', () => {
  it('VP1: the photo fills the square above the band and the words include both chips', () => {
    mount({ poster: true, imageUrl: 'https://example.test/tee.jpg' });
    const face = screen.getByTestId('vt-face');
    expect(renderedClasses(face)).toContain('bg-card');
    const square = within(face).getByTestId('vt-square');
    expect(renderedClasses(square)).toContain('aspect-square');
    expect(within(square).getByTestId('vt-photo')).toBeTruthy();
    expect(screen.queryByTestId('vt-fallback')).toBeNull();
    const band = within(face).getByTestId('vt-band');
    expect(square.nextElementSibling).toBe(band);
    expect(band.style.height).toBe('48px');
    const words = within(within(face).getByTestId('vt-words'));
    expect(words.getByText('Tee')).toBeTruthy();
    expect(words.getByTestId('vt-chips').textContent).toBe('RedL');
    expect(words.getByText('€20.00')).toBeTruthy();
  });

  it('VP2: without an image the initial sits on a tint with no scrim', () => {
    mount({ poster: true });
    expect(screen.getByTestId('vt-fallback').textContent).toBe('T');
    expect(renderedClasses(screen.getByTestId('vt-face'))).toContain('bg-primary/10');
    expect(screen.queryByTestId('vt-photo')).toBeNull();
    expect(screen.queryByTestId('vt-words-plateau')).toBeNull();
  });

  it('VP3: only the poster price is bold', () => {
    mount({ poster: true });
    expect(renderedClasses(screen.getByText('€20.00'))).toEqual(expect.arrayContaining(['font-bold', 'text-foreground']));
    cleanup();
    mount();
    expect(renderedClasses(screen.getByText('€20.00'))).not.toContain('font-bold');
  });

  it('VP3b: the poster price is 14 px (text-base); the card price stays text-sm semibold', () => {
    mount({ poster: true });
    const poster = renderedClasses(screen.getByText('€20.00'));
    expect(poster).toEqual(expect.arrayContaining(['text-base', 'font-bold']));
    expect(poster).not.toContain('text-sm');
    cleanup();
    mount();
    expect(renderedClasses(screen.getByText('€20.00'))).toEqual(expect.arrayContaining(['text-sm', 'font-semibold']));
  });

  it('VP4: a poster with every field off has no words and a card has no poster face', () => {
    mount({ poster: true, fields: { name: false, price: false, sku: false, barcode: false, stock: false } });
    expect(screen.getByTestId('vt-face')).toBeTruthy();
    expect(screen.queryByTestId('vt-words')).toBeNull();
    cleanup();
    mount();
    expect(screen.queryByTestId('vt-face')).toBeNull();
  });

  it('VP5: a poster shows the in-cart count and handles a press once', () => {
    const onPress = vi.fn();
    mount({ poster: true, inCart: 2, onPress });
    expect(screen.getByTestId('vt-in-cart').textContent).toBe('2');
    fireEvent.click(tile());
    expect(onPress).toHaveBeenCalledTimes(1);
  });
});

describe('VariantParentTile back badge', () => {
  it('VB1: draws the category back badge (card disc, border, chevron svg), not a text glyph on a grey disc', () => {
    render(<VariantParentTile doc={{}} poster onPress={vi.fn()}><Text>Hoodie</Text></VariantParentTile>);
    const back = screen.getByTestId('variations-parent-tile-back');
    expect(renderedClasses(back)).toEqual(expect.arrayContaining(['bg-card', 'border', 'border-border', 'rounded-full', 'size-6']));
    expect(back.getAttribute('aria-hidden')).toBe('true');
    expect(back.querySelector('svg')).not.toBeNull();
    const parent = screen.getByTestId('variations-parent-tile');
    expect(parent.textContent).not.toContain('‹');
    expect(parent.getAttribute('aria-label')).toBe('Back');
    for (const node of [parent, ...Array.from(parent.querySelectorAll('*'))]) {
      expect(renderedClasses(node)).not.toContain('bg-foreground/12');
    }
  });
});
