import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { IconSetProvider, PosIcon, hugeiconsIconSet, phosphorIconSet, tablerIconSet } from '../ui';

const svgOf = (container: HTMLElement) => container.querySelector('svg')!;
// Each instance has its own mask id; drop it to compare markup.
const withoutMaskId = (html: string) => html.replace(/tallyui-pos-[A-Za-z0-9_-]*/g, 'tallyui-pos-ID');

describe('PosIcon', () => {
  it('(a) draws v2\'s 1260-unit glyph at the given size, 16 by default', () => {
    const { container, rerender } = render(<PosIcon />);
    expect(svgOf(container).getAttribute('viewBox')).toBe('0 0 1260 1260');
    expect(svgOf(container).getAttribute('width')).toBe('16');
    expect(svgOf(container).getAttribute('height')).toBe('16');
    rerender(<PosIcon size={18} />);
    expect(svgOf(container).getAttribute('width')).toBe('18');
    expect(svgOf(container).getAttribute('height')).toBe('18');
    expect(PosIcon.displayName).toBe('PosIcon');
  });

  it('(b) is decorative without a label and a labelled image with one', () => {
    const { container, rerender } = render(<PosIcon />);
    expect(svgOf(container).getAttribute('aria-hidden')).toBe('true');
    expect(screen.queryByRole('img')).toBeNull();
    rerender(<PosIcon accessibilityLabel="POS Store" />);
    expect(screen.getByRole('img', { name: 'POS Store' })).toBe(svgOf(container));
  });

  it('(c) draws the same under every icon set as with no provider', () => {
    const plain = withoutMaskId(render(<PosIcon size={18} />).container.innerHTML);
    expect(plain).toContain('<path');
    for (const set of [tablerIconSet, hugeiconsIconSet, phosphorIconSet]) {
      const { container } = render(<IconSetProvider set={set}><PosIcon size={18} /></IconSetProvider>);
      expect(withoutMaskId(container.innerHTML)).toBe(plain);
    }
  });

  it('(d) gives each instance its own mask, which its glyph group references', () => {
    const { container } = render(<><PosIcon /><PosIcon /></>);
    const svgs = Array.from(container.querySelectorAll('svg'));
    expect(svgs).toHaveLength(2);
    const ids = svgs.map((svg) => svg.querySelector('mask')!.getAttribute('id')!);
    expect(ids[0]).toMatch(/^tallyui-pos-[A-Za-z0-9_-]+$/);
    expect(ids[1]).toMatch(/^tallyui-pos-[A-Za-z0-9_-]+$/);
    expect(ids[0]).not.toBe(ids[1]);
    svgs.forEach((svg, index) => {
      expect(svg.querySelector('g[mask]')!.getAttribute('mask')).toBe(`url(#${ids[index]})`);
      expect(svg.querySelector('g[mask]')!.querySelectorAll('path')).toHaveLength(2);
    });
  });
});
