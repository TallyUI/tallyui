import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { SaleWarning } from '@tallyui/pos';
import { SaleWarningToast } from '../shell/sale-warning-toast';

// react-native-web atomizes className into hashed classes, so copy it to a data attribute.
vi.mock('react-native', async (importOriginal) => {
  const rn = await importOriginal<typeof import('react-native')>();
  const withClass = (Base: React.ElementType) =>
    React.forwardRef((props: { className?: string }, ref) => <Base ref={ref} {...props} dataSet={{ class: props.className }} />);
  return { ...rn, View: withClass(rn.View), Text: withClass(rn.Text) };
});

const advance = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });
const toast = () => screen.queryByTestId('sale-warning-toast');
const classes = (el: Element) => (el.getAttribute('data-class') ?? '').split(' ');
const shirt = (seq: number): SaleWarning => ({ kind: 'backorder', name: 'Shirt · Blue', seq });
const firstWarning = () => {
  const view = render(<SaleWarningToast warning={null} />);
  view.rerender(<SaleWarningToast warning={shirt(1)} />);
  return view;
};

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); cleanup(); });

describe('SaleWarningToast', () => {
  it('(a) shows nothing before any warning', () => {
    render(<SaleWarningToast warning={null} />);
    expect(toast()).toBeNull();
  });

  it('(b) a warning present at mount never shows', () => {
    render(<SaleWarningToast warning={{ kind: 'backorder', name: 'Shirt · Blue', seq: 3 }} />);
    expect(toast()).toBeNull();
  });

  it("(c) a new warning shows v2's copy", () => {
    firstWarning();
    expect(toast()?.textContent).toContain('Shirt · Blue will be backordered');
  });

  it('(d) the same seq again is the same warning: a closed toast stays closed', () => {
    const warning = shirt(1);
    const { rerender } = render(<SaleWarningToast warning={null} />);
    rerender(<SaleWarningToast warning={warning} />);
    fireEvent.click(screen.getByLabelText('Close'));
    expect(toast()).toBeNull();
    rerender(<SaleWarningToast warning={warning} />);
    expect(toast()).toBeNull();
    rerender(<SaleWarningToast warning={shirt(1)} />);
    expect(toast()).toBeNull();
  });

  it('(e) a new seq for the same name shows it again after Close', () => {
    const { rerender } = firstWarning();
    fireEvent.click(screen.getByLabelText('Close'));
    expect(toast()).toBeNull();
    rerender(<SaleWarningToast warning={shirt(2)} />);
    expect(toast()?.textContent).toContain('Shirt · Blue will be backordered');
  });

  it('(f) hides after 4 s', () => {
    firstWarning();
    advance(3_999);
    expect(toast()).not.toBeNull();
    advance(1);
    expect(toast()).toBeNull();
  });

  it('(g) a second warning restarts the timer', () => {
    const { rerender } = firstWarning();
    advance(3_000);
    rerender(<SaleWarningToast warning={{ kind: 'backorder', name: 'Mug', seq: 2 }} />);
    expect(toast()?.textContent).toContain('Mug will be backordered');
    advance(3_999);
    expect(toast()).not.toBeNull();
    advance(1);
    expect(toast()).toBeNull();
  });

  it('(h) an unknown kind shows nothing', () => {
    const { rerender } = render(<SaleWarningToast warning={null} />);
    rerender(<SaleWarningToast warning={{ kind: 'low-stock', name: 'Shirt', seq: 1 } as unknown as SaleWarning} />);
    expect(toast()).toBeNull();
  });

  it('(i) is a polite live region', () => {
    firstWarning();
    expect(toast()?.getAttribute('aria-live')).toBe('polite');
    expect(toast()?.getAttribute('role')).toBe('alert');
  });

  it('(j) a new object with the same seq does not restart the timer', () => {
    const { rerender } = render(<SaleWarningToast warning={null} />);
    rerender(<SaleWarningToast warning={{ kind: 'backorder', name: 'Mug', seq: 1 }} />);
    advance(3_000);
    expect(toast()).not.toBeNull();
    rerender(<SaleWarningToast warning={{ kind: 'backorder', name: 'Mug', seq: 1 }} />);
    advance(1_000);
    expect(toast()).toBeNull();
  });

  it('(k) a cleared warning lets a restarted seq show again', () => {
    const { rerender } = firstWarning();
    expect(toast()).not.toBeNull();
    advance(4_001);
    expect(toast()).toBeNull();
    rerender(<SaleWarningToast warning={null} />);
    rerender(<SaleWarningToast warning={{ kind: 'backorder', name: 'Mug', seq: 1 }} />);
    expect(toast()?.textContent).toContain('Mug will be backordered');
  });

  it("(l) draws v2's amber warning card: one triangle glyph, warning ink, compact padding, no wash", () => {
    firstWarning();
    const card = screen.getByTestId('sale-warning-toast');
    expect(card.querySelectorAll('svg')).toHaveLength(1);
    expect(card.querySelector('svg')?.getAttribute('width')).toBe('16');
    const cardClasses = classes(card);
    expect(cardClasses).toEqual(
      expect.arrayContaining(['bg-warning-bg', 'border-warning/45', 'max-w-[356px]', 'p-4', 'pr-8', 'pl-[13px]', 'gap-2.5']),
    );
    for (const token of ['p-6', 'bg-background', 'gap-4', 'max-w-sm', 'gap-3']) expect(cardClasses).not.toContain(token);
    const titleClasses = classes(screen.getByText('Shirt · Blue will be backordered'));
    expect(titleClasses).toContain('text-warning-text');
    expect(titleClasses).toContain('font-medium');
    expect(titleClasses).not.toContain('font-semibold');
    const closeClasses = classes(within(card).getByText('✕'));
    expect(closeClasses).toContain('text-warning-text');
    expect(closeClasses).not.toContain('text-foreground');
    expect(card.querySelector('[data-class~="bg-warning/15"]')).toBeNull();
  });

  it('(m) the warning glyph is decorative: it sits inside aria-hidden and the toast reads only its title', () => {
    firstWarning();
    const svg = screen.getByTestId('sale-warning-toast').querySelector('svg');
    expect(svg).not.toBeNull();
    expect(svg?.closest('[aria-hidden="true"]')).toBeTruthy();
    expect(screen.getByTestId('sale-warning-toast').textContent).toContain('Shirt · Blue will be backordered');
  });
});
