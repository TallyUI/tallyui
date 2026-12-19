import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { formatMoney } from '@tallyui/core';
import { CartFoot } from '../cart';
import { renderedClasses } from './fiber';

const total = { amount: 3125, currency: 'EUR' };
const more = () => screen.getByRole('button', { name: 'More actions' });

afterEach(cleanup);

describe('CartFoot', () => {
  it('reads Checkout and the formatted total, and calls onCheckout', () => {
    const onCheckout = vi.fn();
    render(<CartFoot total={total} onCheckout={onCheckout} />);
    const checkout = screen.getByRole('button', { name: `Checkout ${formatMoney(total)}` });
    fireEvent.click(checkout);
    expect(onCheckout).toHaveBeenCalledTimes(1);
  });

  it('does not call onCheckout while disabled', () => {
    const onCheckout = vi.fn();
    render(<CartFoot total={total} onCheckout={onCheckout} disabled />);
    fireEvent.click(screen.getByRole('button', { name: `Checkout ${formatMoney(total)}` }));
    expect(onCheckout).not.toHaveBeenCalled();
  });

  it('leaves out the ⋮ when there are no actions', () => {
    render(<CartFoot total={total} onCheckout={() => {}} />);
    expect(screen.queryByRole('button', { name: 'More actions' })).toBeNull();
  });

  it("opens a menu of the host's items; pressing one calls it and closes the menu", () => {
    const onNote = vi.fn();
    const onVoid = vi.fn();
    render(<CartFoot total={total} onCheckout={() => {}}
      actions={[{ label: 'Add note', onPress: onNote }, { label: 'Void', onPress: onVoid, destructive: true }]} />);
    expect(more().getAttribute('aria-expanded')).toBe('false');
    expect(more().getAttribute('aria-haspopup')).toBe('menu');
    expect(screen.queryByRole('menu')).toBeNull();
    fireEvent.click(more());
    expect(more().getAttribute('aria-expanded')).toBe('true');
    const menu = screen.getByRole('menu', { name: 'More actions' });
    const items = within(menu).getAllByRole('menuitem');
    expect(items.map((item) => item.textContent)).toEqual(['Add note', 'Void']);
    // Keyboard: focus moves into the menu on open.
    expect(document.activeElement).toBe(items[0]);
    fireEvent.click(items[0]);
    expect(onNote).toHaveBeenCalledTimes(1);
    expect(onVoid).not.toHaveBeenCalled();
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('closes on Escape and hands focus back to the ⋮', () => {
    render(<CartFoot total={total} onCheckout={() => {}} actions={[{ label: 'Void', onPress: () => {} }]} />);
    fireEvent.click(more());
    expect(screen.getByRole('menu')).toBeTruthy();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('menu')).toBeNull();
    expect(document.activeElement).toBe(more());
  });

  it('sets the ⋮ and Checkout 8 px apart, as v2', () => {
    render(<CartFoot total={total} onCheckout={() => {}} actions={[{ label: 'Void', onPress: () => {} }]} />);
    const row = more().parentElement!;
    expect(row).toBe(screen.getByTestId('cart-checkout').parentElement);
    expect(renderedClasses(row)).toContain('gap-2');
    expect(renderedClasses(row)).not.toContain('gap-3');
  });

  it('activates an item from the keyboard', () => {
    const onVoid = vi.fn();
    render(<CartFoot total={total} onCheckout={() => {}} actions={[{ label: 'Void', onPress: onVoid }]} />);
    fireEvent.click(more());
    const item = screen.getByRole('menuitem', { name: 'Void' });
    expect(item.getAttribute('tabindex')).toBe('0');
    fireEvent.keyDown(item, { key: 'Enter' });
    fireEvent.keyUp(item, { key: 'Enter' });
    expect(onVoid).toHaveBeenCalledTimes(1);
  });
});

describe('CartFoot note row', () => {
  it('hides the row without a note prop', () => {
    render(<CartFoot total={total} onCheckout={() => {}} />);
    expect(screen.queryByTestId('cart-note-row')).toBeNull();
  });

  it('hides the row when the note is whitespace', () => {
    const onPress = vi.fn();
    render(<CartFoot total={total} onCheckout={() => {}} note={{ text: '   ', onPress }} />);
    expect(screen.queryByTestId('cart-note-row')).toBeNull();
  });

  it('shows the note and calls onPress when clicked', () => {
    const onPress = vi.fn();
    render(<CartFoot total={total} onCheckout={() => {}} note={{ text: 'Gift wrap', onPress }} />);
    expect(screen.getByTestId('cart-note-row').textContent).toBe('Gift wrap');
    const button = screen.getByRole('button', { name: 'Edit note: Gift wrap' });
    expect(button).toBeTruthy();
    fireEvent.click(button);
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it('uses a muted fill when the note row has focus', () => {
    render(<CartFoot total={total} onCheckout={() => {}} note={{ text: 'Gift wrap', onPress: () => {} }} />);
    const row = screen.getByTestId('cart-note-row');
    fireEvent.focus(row);
    const classes = renderedClasses(row);
    expect(classes).toContain('min-h-9');
    expect(classes).toContain('bg-muted');
    expect(classes).not.toContain('bg-accent');
  });

  it('comes before the Checkout button in document order', () => {
    render(<CartFoot total={total} onCheckout={() => {}} note={{ text: 'Gift wrap', onPress: () => {} }} />);
    const row = screen.getByTestId('cart-note-row');
    const checkout = screen.getByRole('button', { name: `Checkout ${formatMoney(total)}` });
    expect(row.compareDocumentPosition(checkout) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});

// #1882b: on web an icon's own class beats the colour it would inherit from its parent, so the note icon carries its colour.
describe('CartFoot note icon colour', () => {
  it('is muted at rest and the foreground when focused', () => {
    render(<CartFoot total={total} onCheckout={() => {}} note={{ text: 'Gift wrap', onPress: () => {} }} />);
    const row = screen.getByTestId('cart-note-row');
    const classOf = () => (row.querySelector('svg')?.getAttribute('class') ?? '').split(/\s+/);
    expect(classOf()).toContain('text-muted-foreground');
    expect(classOf()).not.toContain('text-foreground');
    fireEvent.focus(row);
    expect(classOf()).toContain('text-foreground');
    expect(classOf()).not.toContain('text-muted-foreground');
  });
});
