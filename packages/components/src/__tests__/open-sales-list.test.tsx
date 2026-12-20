import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { formatMoney } from '@tallyui/core';
import type { OpenSale } from '@tallyui/pos';
import { OpenSalesList } from '../sale/open-sales-list';
import { avatarInitials } from '../ui/avatar';
import { renderedClasses } from './fiber';

const sale = (id: string, extra: Partial<OpenSale> = {}): OpenSale => ({
  id, itemCount: 1, totalMinor: 2250, paidMinor: 0, balanceDueMinor: 2250, current: false, ...extra,
});
const eur = (amount: number) => formatMoney({ amount, currency: 'EUR' });

function renderList(sales: OpenSale[]) {
  const props = { sales, currency: 'EUR', onSelect: vi.fn(), onClose: vi.fn() };
  const { rerender } = render(<OpenSalesList {...props} />);
  return { props, rerender };
}

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('OpenSalesList', () => {
  it('names a row by billing name, then customer name, then Guest, with initials or the Guest glyph', () => {
    renderList([
      sale('a', { billingName: 'Jane Doe', customerName: 'Alice' }),
      sale('b', { customerName: 'Alice' }),
      sale('c'),
    ]);
    expect(screen.getByTestId('open-sales-name-a').textContent).toBe('Jane Doe');
    expect(screen.getByTestId('open-sales-name-b').textContent).toBe('Alice');
    expect(screen.getByTestId('open-sales-name-c').textContent).toBe('Guest');
    const initials = avatarInitials('Jane Doe');
    expect(screen.getByTestId('open-sales-row-a').textContent).toContain(initials);
    expect(screen.getByTestId('open-sales-row-c').textContent).not.toContain(initials);
    expect(screen.getByTestId('open-sales-row-c').querySelector('svg')).not.toBeNull();
  });

  it('item line lists names with ×qty and leads with the count from three entries', () => {
    renderList([
      sale('a', { lines: [{ name: 'Shirt', quantity: 1 }] }),
      sale('b', { lines: [{ name: 'Shirt', quantity: 2 }, { name: 'Mug', quantity: 1 }] }),
      sale('c', { lines: [{ name: 'Shirt', quantity: 1 }, { name: 'Mug', quantity: 3 }, { name: 'Cap', quantity: 1 }] }),
      sale('d', { lines: [] }),
    ]);
    expect(screen.getByTestId('open-sales-items-a').textContent).toBe('Shirt');
    expect(screen.getByTestId('open-sales-items-b').textContent).toBe('Shirt ×2, Mug');
    expect(screen.getByTestId('open-sales-items-c').textContent).toBe('3 items · Shirt, Mug ×3, Cap');
    expect(screen.getByTestId('open-sales-items-d').textContent).toBe('Empty');
  });

  it('item line falls back to firstItem and itemCount without lines', () => {
    renderList([sale('a', { itemCount: 1, firstItem: 'Shirt' }), sale('b', { itemCount: 4 }), sale('c', { itemCount: 0 })]);
    expect(screen.getByTestId('open-sales-items-a').textContent).toBe('Shirt');
    expect(screen.getByTestId('open-sales-items-b').textContent).toBe('4 items');
    expect(screen.getByTestId('open-sales-items-c').textContent).toBe('Empty');
  });

  it('shows the sale total', () => {
    renderList([sale('a')]);
    expect(screen.getByTestId('open-sales-amount-a').textContent).toBe(eur(2250));
  });

  it('age reads from openedAt and ticks every minute', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-19T12:00:00Z'));
    renderList([
      sale('a', { openedAt: '2026-12-19T11:59:58Z' }),
      sale('b', { openedAt: '2026-12-19T11:59:30Z' }),
      sale('c', { openedAt: '2026-12-19T11:56:00Z' }),
      sale('d', { openedAt: '2026-12-19T07:00:00Z' }),
    ]);
    expect(screen.getByTestId('open-sales-age-a').textContent).toBe('just now');
    expect(screen.getByTestId('open-sales-age-b').textContent).toBe('30 seconds');
    expect(screen.getByTestId('open-sales-age-c').textContent).toBe('4 min');
    expect(screen.getByTestId('open-sales-age-d').textContent).toBe('5 h');
    act(() => { vi.advanceTimersByTime(60_000); });
    expect(screen.getByTestId('open-sales-age-c').textContent).toBe('5 min');
  });

  it('age turns the warning colour from one hour, or from ageWarningAfterMs', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-19T12:00:00Z'));
    const { props, rerender } = renderList([
      sale('a', { openedAt: '2026-12-19T11:01:00Z' }),
      sale('b', { openedAt: '2026-12-19T11:00:00Z' }),
    ]);
    const recent = renderedClasses(screen.getByTestId('open-sales-age-a'));
    const stale = renderedClasses(screen.getByTestId('open-sales-age-b'));
    expect(recent).toContain('text-muted-foreground');
    expect(recent).not.toContain('text-warning-text');
    expect(stale).toContain('text-warning-text');
    expect(stale).toContain('font-semibold');
    rerender(<OpenSalesList {...props} ageWarningAfterMs={10 * 60_000} />);
    expect(renderedClasses(screen.getByTestId('open-sales-age-a'))).toContain('text-warning-text');
  });

  it('shows no age without openedAt', () => {
    renderList([sale('a')]);
    expect(screen.queryByTestId('open-sales-age-a')).toBeNull();
  });

  it('OL1: shows Paid · receipt on the receipt chip', () => {
    renderList([sale('a', { atReceipt: true, paidMinor: 2250, balanceDueMinor: 0 })]);
    expect(screen.getByTestId('open-sales-chip-a').textContent).toBe('Paid · receipt');
  });

  it('chips awaiting store, paid awaiting store and partly paid; none for a plain sale', () => {
    renderList([
      sale('a', { awaitingStore: true, paidMinor: 2250, balanceDueMinor: 0 }),
      sale('b', { awaitingStore: true }),
      sale('c', { paidMinor: 1000, balanceDueMinor: 1250 }),
      sale('d'),
    ]);
    expect(screen.getByTestId('open-sales-chip-a').textContent).toBe('Paid · awaiting store');
    expect(screen.getByTestId('open-sales-chip-b').textContent).toBe(`Awaiting store · ${eur(2250)} due`);
    expect(screen.getByTestId('open-sales-chip-c').textContent).toBe(`Partly paid · ${eur(1250)} due`);
    expect(screen.queryByTestId('open-sales-chip-d')).toBeNull();
  });

  it('selects the current sale and focuses its row on mount', () => {
    renderList([sale('a'), sale('b', { current: true }), sale('c')]);
    const current = screen.getByTestId('open-sales-row-b');
    expect(screen.getByTestId('open-sales-row-a').getAttribute('aria-selected')).toBe('false');
    expect(current.getAttribute('aria-selected')).toBe('true');
    expect(screen.getByTestId('open-sales-row-c').getAttribute('aria-selected')).toBe('false');
    expect(document.activeElement).toBe(current);
  });

  it('a row press selects and closes; the current row only closes', () => {
    const { props: { onSelect, onClose } } = renderList([sale('a'), sale('b', { current: true })]);
    fireEvent.click(screen.getByTestId('open-sales-row-a'));
    expect(onSelect).toHaveBeenCalledWith('a');
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onSelect.mock.invocationCallOrder[0]).toBeLessThan(onClose.mock.invocationCallOrder[0]);
    onSelect.mockClear();
    fireEvent.click(screen.getByTestId('open-sales-row-b'));
    expect(onClose).toHaveBeenCalledTimes(2);
    expect(onSelect).not.toHaveBeenCalled();
  });

  it('header reads Open sales and its close button closes', () => {
    const { props: { onClose } } = renderList([]);
    expect(screen.getByTestId('open-sales-title').textContent).toBe('Open sales');
    fireEvent.click(screen.getByTestId('open-sales-close'));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('child testIDs derive from testID; without it they keep the open-sales prefix', () => {
    vi.useFakeTimers();
    const now = '2026-12-19T12:00:00Z';
    vi.setSystemTime(new Date(now));
    const sales = [sale('a', { openedAt: now, awaitingStore: true })];
    render(<OpenSalesList testID="held" sales={sales} currency="EUR" onSelect={vi.fn()} onClose={vi.fn()} />);
    for (const id of ['held', 'held-title', 'held-close', 'held-row-a', 'held-name-a', 'held-items-a', 'held-amount-a', 'held-age-a', 'held-chip-a']) {
      expect(screen.getByTestId(id)).not.toBeNull();
    }
    expect(screen.queryByTestId('open-sales-close')).toBeNull();

    cleanup();
    renderList(sales);
    for (const id of [
      'open-sales-list', 'open-sales-title', 'open-sales-close', 'open-sales-row-a', 'open-sales-name-a',
      'open-sales-items-a', 'open-sales-amount-a', 'open-sales-age-a', 'open-sales-chip-a',
    ]) {
      expect(screen.getByTestId(id)).not.toBeNull();
    }
  });

  it('the close holds a square min-target band', () => {
    renderList([]);
    const band = within(screen.getByTestId('open-sales-close')).getByTestId('min-target-band');
    const style = (band.firstElementChild as HTMLElement).style;
    expect(style.minHeight).toBe('44px');
    expect(style.minWidth).toBe('44px');
  });

  it('the title is a heading', () => {
    renderList([]);
    expect(screen.getByTestId('open-sales-title').getAttribute('role')).toBe('heading');
  });
});
