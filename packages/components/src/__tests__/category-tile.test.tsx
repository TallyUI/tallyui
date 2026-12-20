import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CategoryTile } from '../product/category-tile';
import { renderedClassName } from './fiber';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('tints (v2 tintOf)', () => {
  it('T1: chooses a tint from the key', () => {
    render(<CategoryTile name="Clothing" tintKey="a" />);
    expect(renderedClassName(screen.getByTestId('category-tile-face'))).toContain('bg-tile-tint-1');
    cleanup();
    render(<CategoryTile name="Clothing" tintKey="b" />);
    expect(renderedClassName(screen.getByTestId('category-tile-face'))).toContain('bg-tile-tint-2');
  });

  it('T2: keeps the primary wash and initial without a key', () => {
    render(<CategoryTile name="Clothing" />);
    const face = renderedClassName(screen.getByTestId('category-tile-face'));
    expect(face).toContain('bg-primary/10');
    expect(face).not.toContain('bg-tile-tint-');
    expect(renderedClassName(screen.getByText('C'))).toContain('text-primary');
  });

  it('T3: draws no initial on a tint, and draws the count at foreground/70 ink', () => {
    render(<CategoryTile name="Clothing" tintKey="a" count={3} />);
    expect(screen.queryByTestId('category-tile-fallback')).toBeNull();
    expect(screen.queryByText('C')).toBeNull();
    const count = renderedClassName(screen.getByText('3 products'))?.split(/\s+/);
    expect(count).toContain('text-foreground/70');
    expect(count).toContain('text-xs');
    expect(count).not.toContain('text-foreground');
    expect(count).not.toContain('text-muted-foreground');
  });

  it('T4: fill wins over the photo and tint and uses primary-foreground ink', () => {
    render(<CategoryTile name="Clothing" filled tintKey="a" imageUrl="https://example.test/clothing.jpg" count={2} />);
    const face = renderedClassName(screen.getByTestId('category-tile-face'));
    expect(face).toContain('bg-primary');
    expect(face).toContain('border-transparent');
    expect(face).not.toContain('bg-primary/10');
    expect(screen.queryByTestId('category-tile-image')).toBeNull();
    expect(screen.queryByTestId('category-tile-fallback')).toBeNull();
    expect(renderedClassName(screen.getByText('Clothing'))).toContain('text-primary-foreground');
    expect(renderedClassName(screen.getByText('2 products'))).toContain('text-primary-foreground');
    expect(renderedClassName(screen.getByText('2 products'))?.split(/\s+/)).not.toContain('text-foreground/70');
  });

  it('T5: a photo wins over the tint', () => {
    render(<CategoryTile name="Clothing" tintKey="a" imageUrl="https://example.test/clothing.jpg" />);
    expect(renderedClassName(screen.getByTestId('category-tile-face'))).toContain('bg-card');
  });

  it('T5b: a photo draws the count at v2\'s foreground/70 ink even with a tint key', () => {
    render(<CategoryTile name="Clothing" tintKey="a" imageUrl="https://example.test/clothing.jpg" count={3} />);
    const count = renderedClassName(screen.getByText('3 products'))?.split(/\s+/);
    expect(count).toContain('text-foreground/70');
    expect(count).not.toContain('text-muted-foreground');
  });

  it('T5c: the primary-wash count (no photo, no key) is foreground/70, not muted (v2 term-tile.tsx:124)', () => {
    render(<CategoryTile name="Clothing" count={3} />);
    const count = renderedClassName(screen.getByText('3 products'))?.split(/\s+/);
    expect(count).toContain('text-foreground/70');
    expect(count).not.toContain('text-muted-foreground');
  });

  it('T8: a failed photo falls back to the keyed tint with no initial', () => {
    const loads: HTMLImageElement[] = [];
    vi.stubGlobal('Image', function Image() { const img = document.createElement('img'); loads.push(img); return img; });
    render(<CategoryTile name="Clothing" tintKey="a" imageUrl="https://example.test/clothing.jpg" />);
    fireEvent.error(loads[0]);
    expect(screen.queryByTestId('category-tile-fallback')).toBeNull();
    expect(screen.queryByTestId('category-tile-image')).toBeNull();
    expect(screen.queryByText('C')).toBeNull();
    const face = renderedClassName(screen.getByTestId('category-tile-face'));
    expect(face).toContain('bg-tile-tint-1');
    expect(face).not.toContain('bg-card');
  });

  it.each([
    ['15', 'bg-tile-tint-3'],
    ['12', 'bg-tile-tint-0'],
    ['7', 'bg-tile-tint-1'],
    // Digit sum 96 is divisible by 3; the final digit is odd, so the remainder modulo 6 is 3.
    ['12345678901234567890123', 'bg-tile-tint-3'],
  ])('T9: numeric key %s uses its value modulo six', (tintKey, expected) => {
    render(<CategoryTile name="Clothing" tintKey={tintKey} />);
    expect(renderedClassName(screen.getByTestId('category-tile-face'))).toContain(expected);
  });

  it('T11: a tinted face has a transparent border; photo and plain faces keep border-border', () => {
    render(<CategoryTile name="Clothing" tintKey="a" />);
    const tinted = renderedClassName(screen.getByTestId('category-tile-face'))?.split(/\s+/);
    expect(tinted).toEqual(expect.arrayContaining(['border', 'border-transparent']));
    expect(tinted).not.toContain('border-border');
    cleanup();
    render(<CategoryTile name="Clothing" tintKey="a" imageUrl="https://example.test/clothing.jpg" />);
    const photo = renderedClassName(screen.getByTestId('category-tile-face'))?.split(/\s+/);
    expect(photo).toContain('border-border');
    expect(photo).not.toContain('border-transparent');
    cleanup();
    render(<CategoryTile name="Clothing" />);
    const plain = renderedClassName(screen.getByTestId('category-tile-face'))?.split(/\s+/);
    expect(plain).toContain('border-border');
    expect(plain).not.toContain('border-transparent');
  });

  it('T10: a mixed key uses the sum of its UTF-16 code units', () => {
    render(<CategoryTile name="Clothing" tintKey="12a" />);
    expect(renderedClassName(screen.getByTestId('category-tile-face'))).toContain('bg-tile-tint-4');
  });
});

describe('mark (v2 poster-tile Mark)', () => {
  it('M1: draws a bare grid in primary-foreground ink on the filled tile', () => {
    render(<CategoryTile name="All products" filled mark="all" />);
    const mark = renderedClassName(screen.getByTestId('category-tile-mark'));
    expect(mark).not.toContain('rounded-full');
    expect(mark).not.toContain('bg-card');
    expect(mark).not.toContain('border');
    const ink = renderedClassName(screen.getByTestId('category-tile-mark-icon'))?.split(/\s+/);
    expect(ink).toContain('text-primary-foreground');
    expect(ink).not.toContain('text-muted-foreground');
  });

  it('M2: draws a bare folder in foreground ink on a tint', () => {
    render(<CategoryTile name="Clothing" tintKey="a" mark="folder" />);
    const mark = renderedClassName(screen.getByTestId('category-tile-mark'));
    expect(mark).not.toContain('rounded-full');
    expect(mark).not.toContain('bg-card');
    const ink = renderedClassName(screen.getByTestId('category-tile-mark-icon'))?.split(/\s+/);
    expect(ink).toContain('text-foreground');
    expect(ink).not.toContain('text-muted-foreground');
  });

  it('M3: draws a bare folder in primary ink on the primary wash', () => {
    render(<CategoryTile name="Clothing" mark="folder" />);
    expect(renderedClassName(screen.getByTestId('category-tile-mark'))).not.toContain('rounded-full');
    const ink = renderedClassName(screen.getByTestId('category-tile-mark-icon'))?.split(/\s+/);
    expect(ink).toContain('text-primary');
    expect(ink).not.toContain('text-muted-foreground');
  });

  it('M4: keeps the muted folder in a card circle over a photo', () => {
    render(<CategoryTile name="Clothing" imageUrl="https://example.test/a.jpg" mark="folder" />);
    const mark = renderedClassName(screen.getByTestId('category-tile-mark'));
    expect(mark).toContain('rounded-full');
    expect(mark).toContain('border-border');
    expect(mark).toContain('bg-card');
    expect(renderedClassName(screen.getByTestId('category-tile-mark-icon'))).toContain('text-muted-foreground');
  });

  it('M5: keeps the back badge in a card circle on the filled tile', () => {
    render(<CategoryTile name="All products" filled back />);
    const back = renderedClassName(screen.getByTestId('category-tile-back'));
    expect(back).toContain('rounded-full');
    expect(back).toContain('bg-card');
  });

  it('M6: a failed photo leaves a bare folder in foreground ink on the tint', () => {
    const loads: HTMLImageElement[] = [];
    vi.stubGlobal('Image', function Image() { const img = document.createElement('img'); loads.push(img); return img; });
    render(<CategoryTile name="Clothing" tintKey="a" imageUrl="https://example.test/clothing.jpg" mark="folder" />);
    fireEvent.error(loads[0]);
    const mark = renderedClassName(screen.getByTestId('category-tile-mark'));
    expect(mark).not.toContain('rounded-full');
    expect(mark).not.toContain('bg-card');
    expect(mark).not.toContain('border');
    const ink = renderedClassName(screen.getByTestId('category-tile-mark-icon'))?.split(/\s+/);
    expect(ink).toContain('text-foreground');
    expect(ink).not.toContain('text-muted-foreground');
  });

  it('M7: the glyph is 20 px without a photo and 16 px over one', () => {
    render(<CategoryTile name="Clothing" tintKey="a" mark="folder" />);
    const tintIcon = screen.getByTestId('category-tile-mark-icon');
    const tintClasses = renderedClassName(tintIcon)?.split(/\s+/);
    expect(tintClasses).toContain('h-5');
    expect(tintClasses).toContain('w-5');
    expect(tintIcon.querySelector('svg')?.getAttribute('width')).toBe('20');

    cleanup();
    render(<CategoryTile name="Clothing" imageUrl="https://example.test/a.jpg" mark="folder" />);
    const photoIcon = screen.getByTestId('category-tile-mark-icon');
    const photoClasses = renderedClassName(photoIcon)?.split(/\s+/);
    expect(photoClasses).toContain('h-4');
    expect(photoClasses).toContain('w-4');
    expect(photoIcon.querySelector('svg')?.getAttribute('width')).toBe('16');

    cleanup();
    render(<CategoryTile name="All products" filled mark="all" />);
    expect(screen.getByTestId('category-tile-mark-icon').querySelector('svg')?.getAttribute('width')).toBe('20');
  });
});

describe('CategoryTile', () => {
  it('T9: the words have a scrim over a photo and none over a tint', () => {
    const { rerender } = render(<CategoryTile name="Clothing" imageUrl="https://example.test/clothing.jpg" />);
    expect(screen.getByTestId('category-tile-words').contains(screen.getByTestId('category-tile-words-plateau'))).toBe(true);
    rerender(<CategoryTile name="Clothing" tintKey="a" />);
    expect(screen.getByTestId('category-tile-words').textContent).toBe('Clothing');
    expect(screen.queryByTestId('category-tile-words-plateau')).toBeNull();
  });

  it.each([{ imageUrl: 'https://example.test/clothing.jpg' }, { tintKey: 'a' }])('draws a square and a 48 px band under it with %o', (props) => {
    render(<CategoryTile name="Clothing" {...props} />);
    const face = screen.getByTestId('category-tile-face');
    const square = screen.getByTestId('category-tile-square');
    const band = screen.getByTestId('category-tile-band');
    expect(renderedClassName(face)).not.toContain('aspect-square');
    expect(renderedClassName(square)).toContain('aspect-square');
    expect(face.contains(square)).toBe(true);
    if (props.imageUrl) expect(square.contains(screen.getByTestId('category-tile-image'))).toBe(true);
    expect(face.contains(band)).toBe(true);
    expect(square.nextElementSibling).toBe(band);
    expect(band.style.height).toBe('48px');
  });

  it('renders the category photo', () => {
    const onPress = vi.fn();
    const { container } = render(<CategoryTile name="Clothing" imageUrl="https://example.test/clothing.jpg" count={12} onPress={onPress} />);
    expect(screen.getByTestId('category-tile-image')).toBeTruthy();
    expect(container.querySelector('img')?.getAttribute('src')).toBe('https://example.test/clothing.jpg');
    expect(screen.queryByTestId('category-tile-fallback')).toBeNull();
    expect(screen.getByText('Clothing')).toBeTruthy();
    expect(screen.getByText('12 products')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Clothing' }));
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it('renders the fallback initial without a photo', () => {
    const { container } = render(<CategoryTile name="Clothing" />);
    expect(screen.getByTestId('category-tile-fallback').textContent).toBe('C');
    expect(screen.queryByTestId('category-tile-image')).toBeNull();
    expect(container.querySelector('img')).toBeNull();
    expect(screen.getByText('Clothing')).toBeTruthy();
    expect(screen.queryByText(/products?$/)).toBeNull();
  });

  it('P1: stacked draws the stack before the face, and an unstacked tile has none', () => {
    const { rerender } = render(<CategoryTile name="Clothing" stacked />);
    const stack = screen.getByTestId('category-tile-stack');
    expect(stack.parentElement?.firstElementChild).toBe(stack);
    expect(stack.compareDocumentPosition(screen.getByTestId('category-tile-fallback')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    rerender(<CategoryTile name="Clothing" />);
    expect(screen.queryByTestId('category-tile-stack')).toBeNull();
  });

  it('P2: the folder mark is decoration, and the tile is still found by its name alone', () => {
    render(<CategoryTile name="Clothing" mark="folder" />);
    expect(screen.getByTestId('category-tile-mark').getAttribute('aria-hidden')).toBe('true');
    expect(screen.getByRole('button', { name: 'Clothing' })).toBeTruthy();
  });

  it('T1: back draws the back badge, and accessibilityLabel labels the tile in place of the name', () => {
    const { rerender } = render(<CategoryTile name="Hats" testID="level" back accessibilityLabel="Back" />);
    expect(screen.getByTestId('level-back').getAttribute('aria-hidden')).toBe('true');
    expect(screen.getByRole('button', { name: 'Back' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Hats' })).toBeNull();
    rerender(<CategoryTile name="Hats" testID="level" />);
    expect(screen.queryByTestId('level-back')).toBeNull();
    expect(screen.getByRole('button', { name: 'Hats' })).toBeTruthy();
  });

  it('P3: a photo that fails falls back to the initial, and a new URL is tried again', () => {
    // react-native-web's Image fires onError from its loader's own `new window.Image()`, not from the <img> it
    // renders, so the test keeps the loader's images and fires the error there.
    const loads: HTMLImageElement[] = [];
    vi.stubGlobal('Image', function Image() { const img = document.createElement('img'); loads.push(img); return img; });
    const { rerender } = render(<CategoryTile name="Clothing" imageUrl="https://example.test/broken.jpg" />);
    expect(loads.map((img) => img.src)).toEqual(['https://example.test/broken.jpg']);
    fireEvent.error(loads[0]);
    expect(screen.getByTestId('category-tile-fallback').textContent).toBe('C');
    expect(screen.queryByTestId('category-tile-image')).toBeNull();
    rerender(<CategoryTile name="Clothing" imageUrl="https://example.test/clothing.jpg" />);
    expect(screen.getByTestId('category-tile-image')).toBeTruthy();
    expect(screen.queryByTestId('category-tile-fallback')).toBeNull();
  });
});
