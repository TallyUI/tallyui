import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { formatMoney } from '@tallyui/core';
import type { OpenSale } from '@tallyui/pos';
import { OpenSaleTabs } from '../sale/open-sale-tabs';
import { renderedClasses } from './fiber';

let dimensions = { width: 390, height: 844 };
vi.mock('react-native', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react-native')>()),
  useWindowDimensions: () => ({ ...dimensions, scale: 1, fontScale: 1 }),
}));

beforeEach(() => {
  dimensions = { width: 390, height: 844 };
});
afterEach(cleanup);

const plain: OpenSale = { id: 'a', itemCount: 1, totalMinor: 2250, paidMinor: 0, balanceDueMinor: 2250, current: false };
const partlyPaid = { ...plain, paidMinor: 1000, balanceDueMinor: 1250 };
const paid = { ...plain, paidMinor: 2250, balanceDueMinor: 0 };
const eur = (amount: number) => formatMoney({ amount, currency: 'EUR' });

describe('OpenSaleTabs phone status', () => {
  it('PC1: an inactive partly paid tab shows only the info dot and names the status once', () => {
    render(<OpenSaleTabs sales={[partlyPaid]} currency="EUR" onSelect={vi.fn()} onNew={vi.fn()} />);
    const chip = screen.getByTestId('open-sale-chip-a');
    expect(chip.textContent).toBe('');
    expect(chip.getAttribute('aria-hidden')).toBe('true');
    expect(chip.children).toHaveLength(1);
    const dot = renderedClasses(chip.children[0]);
    expect(dot).toContain('bg-info');
    expect(dot).toContain('h-1.5');
    expect(renderedClasses(chip)).not.toContain('bg-info/15');
    expect(renderedClasses(chip)).not.toContain('px-1.5');
    const tab = screen.getByTestId('open-sale-tab-a');
    expect(tab.getAttribute('aria-label')).toBe(`Guest · 1 item, Partly paid · ${eur(1250)} due`);
    expect(tab.textContent).not.toContain('Partly paid');
  });

  it('PC2: an inactive receipt tab shows a success dot and names the status once', () => {
    render(<OpenSaleTabs sales={[{ ...paid, atReceipt: true }]} currency="EUR" onSelect={vi.fn()} onNew={vi.fn()} />);
    const dot = renderedClasses(screen.getByTestId('open-sale-chip-a').children[0]);
    expect(dot).toContain('bg-success');
    expect(dot).not.toContain('bg-info');
    expect(dot).not.toContain('bg-warning');
    const tab = screen.getByTestId('open-sale-tab-a');
    expect(tab.getAttribute('aria-label')).toBe('Guest · 1 item, Paid · receipt');
    expect(tab.textContent).not.toContain('Paid · receipt');
  });

  it('PC3: an inactive tab awaiting the store shows a warning dot and names the status once', () => {
    render(<OpenSaleTabs sales={[{ ...paid, awaitingStore: true }]} currency="EUR" onSelect={vi.fn()} onNew={vi.fn()} />);
    expect(renderedClasses(screen.getByTestId('open-sale-chip-a').children[0])).toContain('bg-warning');
    const tab = screen.getByTestId('open-sale-tab-a');
    expect(tab.getAttribute('aria-label')).toBe('Guest · 1 item, Paid · awaiting store');
    expect(tab.textContent).not.toContain('Paid · awaiting store');
  });

  it('PC4: the current partly paid tab names the status once without a status line, chip or amount', () => {
    const current = { ...plain, current: true, totalMinor: 1250, paidMinor: 500, balanceDueMinor: 750 };
    render(<OpenSaleTabs sales={[current]} currency="EUR" onSelect={vi.fn()} onNew={vi.fn()} />);
    expect(screen.queryByTestId('open-sale-status-a')).toBeNull();
    expect(screen.queryByTestId('open-sale-chip-a')).toBeNull();
    expect(screen.queryByTestId('open-sale-tab-a-amount')).toBeNull();
    const tab = screen.getByTestId('open-sale-tab-a');
    expect(tab.getAttribute('aria-label')).toBe(`Guest · 1 item, Partly paid · ${eur(750)} due`);
    expect(tab.textContent).not.toContain('Partly paid');
  });

  it('PC5: a plain phone tab keeps its amount and a wide partly paid tab shows the chip words', () => {
    const { rerender } = render(<OpenSaleTabs sales={[plain]} currency="EUR" onSelect={vi.fn()} onNew={vi.fn()} />);
    expect(screen.getByTestId('open-sale-tab-a').getAttribute('aria-label')).toBeNull();
    expect(screen.getByTestId('open-sale-tab-a-amount').textContent).toBe(eur(2250));

    dimensions = { width: 1280, height: 800 };
    rerender(<OpenSaleTabs sales={[partlyPaid]} currency="EUR" onSelect={vi.fn()} onNew={vi.fn()} />);
    const chip = screen.getByTestId('open-sale-chip-a');
    expect(chip.textContent).toBe(`Partly paid · ${eur(1250)} due`);
    expect(screen.getByTestId('open-sale-tab-a').getAttribute('aria-label')).toBeNull();
    expect(chip.getAttribute('aria-hidden')).toBeNull();
  });
});
