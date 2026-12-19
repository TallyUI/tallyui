import * as React from 'react';
import { Platform } from 'react-native';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { salesFigures, type ReportOrder } from '@tallyui/pos';
import { PortalHost } from '@tallyui/primitives';
import type { SalesFilters } from '../reports/filters-bar';
import { SalesHero, type SalesHeroProps } from '../reports/hero';

const wide = { width: 1280, height: 800, scale: 1, fontScale: 1 };
const phone = { width: 390, height: 844, scale: 1, fontScale: 1 };
let dimensions = wide;
vi.mock('react-native', async (importOriginal) => {
  const rn = await importOriginal<typeof import('react-native')>();
  const withClass = (Base: React.ElementType) => React.forwardRef((props: { className?: string }, ref) =>
    <Base ref={ref} {...props} dataSet={{ class: props.className }} />);
  return { ...rn, useWindowDimensions: () => dimensions, View: withClass(rn.View),
    Text: withClass(rn.Text), Pressable: withClass(rn.Pressable) };
});
afterEach(() => { cleanup(); dimensions = wide; });

const day = { from: '2026-11-11', to: '2026-11-11' };
const yesterday = { from: '2026-11-10', to: '2026-11-10' };
const order = (id: string, at: string, totalMinor: number): ReportOrder => ({
  id, at, totalMinor, taxMinor: 0, discountMinor: 0, payments: [], taxes: [], refunds: [],
  lines: [{ key: `p-${id}`, name: 'Coffee', quantity: 1, netMinor: totalMinor, taxMinor: 0 }],
});
const orders = [
  order('a', '2026-11-11T09:00:00Z', 1500),
  order('b', '2026-11-11T10:00:00Z', 1000),
  order('c', '2026-11-10T09:00:00Z', 2000),
];
const filters: SalesFilters = { preset: 'today', range: day, compare: 'previous', status: 'done', cashierId: null, registerId: null };
function setup(value = filters, { bucket, ...props }: Pick<SalesHeroProps, 'chartMode' | 'onChartModeChange' | 'timezone' | 'now'> & { bucket?: 'hour' } = {}) {
  const onFiltersChange = vi.fn();
  const hero = (current: SalesFilters) => {
    const figures = salesFigures({ orders, range: current.range, compare: yesterday, timezone: 'UTC', bucket });
    return <><SalesHero figures={figures} filters={current} onFiltersChange={onFiltersChange} currency="EUR" {...props} /><PortalHost /></>;
  };
  const { rerender } = render(hero(value));
  return { onFiltersChange, rerender: (next: SalesFilters) => rerender(hero(next)) };
}
const get = (id: string) => screen.getByTestId(id);
const classes = (el: Element) => el.getAttribute('data-class')?.split(' ') ?? [];

describe('SalesHero layout and comparison', () => {
  it('wide: puts the gross and its change beside the three companions', () => {
    setup();
    const figures = get('hero-figures');
    const figure = get('hero-figure');
    const companions = get('hero-companions');
    expect(classes(figures)).toEqual(expect.arrayContaining(['flex-row', 'items-center', 'justify-between']));
    expect(classes(companions)).toEqual(expect.arrayContaining(['flex-row', 'flex-1']));
    expect(figures.children[0]).toBe(figure);
    expect(figures.children[1]).toBe(companions);
    expect(figure.children[0]).toBe(get('hero-total'));
    expect(figure.children[1]).toBe(get('hero-delta'));
    for (const id of ['hero-orders', 'hero-average', 'hero-items']) {
      expect(companions.contains(get(id))).toBe(true);
      expect(figure.contains(get(id))).toBe(false);
    }
    expect(classes(get('hero-orders'))).toEqual(expect.arrayContaining(['text-2xl', 'font-semibold']));
    expect(classes(get('hero-delta'))).toContain('font-semibold');
    expect(classes(get('hero-orders-delta'))).toContain('font-semibold');
  });

  it('phone: stacks the gross above a row of companions', () => {
    dimensions = phone;
    setup();
    expect(classes(get('hero-figures'))).toContain('gap-5');
    expect(classes(get('hero-figures'))).not.toContain('flex-row');
    expect(classes(get('hero-companions'))).toContain('flex-row');
    expect(classes(get('hero-companions'))).not.toContain('flex-1');
  });

  it('wide: places the hourly chart toggle opposite the comparison pill', () => {
    setup(filters, { bucket: 'hour' });
    const controls = get('hero-controls');
    const toggle = get('hero-chart-toggle');
    const period = get('hero-chart-toggle-period');
    const running = get('hero-chart-toggle-running');
    expect(classes(controls)).toEqual(expect.arrayContaining(['flex-row', 'items-center', 'justify-between']));
    expect(classes(controls)).not.toContain('items-start');
    expect(controls.children[0].contains(get('hero-compare'))).toBe(true);
    expect(controls.children[1]).toBe(toggle);
    expect(toggle.getAttribute('role')).toBe('radiogroup');
    expect(classes(toggle)).toEqual(expect.arrayContaining(['w-72', 'rounded-lg']));
    expect(period.textContent).toBe('By hour');
    expect(running.textContent).toBe('Running total');
    expect(period.getAttribute('aria-checked')).toBe('true');
    expect(classes(period)).toContain('bg-selected');
    expect(running.getAttribute('aria-checked')).toBe('false');
  });

  it('phone: puts a full-width chart toggle below the pill', () => {
    dimensions = phone;
    setup();
    const controls = get('hero-controls');
    const toggle = get('hero-chart-toggle');
    expect(classes(controls)).toContain('gap-3');
    expect(classes(controls)).not.toContain('flex-row');
    expect(classes(toggle)).toContain('w-full');
    expect(controls.children[0].contains(get('hero-compare'))).toBe(true);
    expect(controls.children[1]).toBe(toggle);
  });

  it('draws independent hourly running totals without changing the gross or delta', () => {
    setup(filters, { bucket: 'hour' });
    const total = get('hero-total').textContent;
    const delta = get('hero-delta').textContent;
    expect(get('hero-bar-9').style.height).toBe('75%');
    expect(get('hero-bar-10').style.height).toBe('50%');
    expect(get('hero-bar-compare-9').style.height).toBe('100%');
    fireEvent.click(get('hero-chart-toggle-running'));
    expect(get('hero-chart-toggle-running').getAttribute('aria-checked')).toBe('true');
    expect(get('hero-bar-9').style.height).toBe('60%');
    expect(get('hero-bar-10').style.height).toBe('100%');
    expect(get('hero-bar-23').style.height).toBe('100%');
    expect(get('hero-bar-compare-9').style.height).toBe('80%');
    expect(get('hero-bar-compare-23').style.height).toBe('80%');
    expect(get('hero-total').textContent).toBe(total);
    expect(get('hero-delta').textContent).toBe(delta);
  });

  it('blanks the hours after now on a live day in both chart modes', () => {
    setup(filters, { bucket: 'hour', timezone: 'UTC', now: () => new Date('2026-11-11T09:30:00Z') });
    expect(get('hero-bar-9')).toBeTruthy();
    expect(screen.queryByTestId('hero-bar-10')).toBeNull();
    expect(screen.queryByTestId('hero-bar-23')).toBeNull();
    expect(get('hero-bar-compare-10')).toBeTruthy();
    expect(get('hero-bar-compare-23')).toBeTruthy();
    expect(get('hero-bar-slot-10')).toBeTruthy();
    expect(get('hero-bar-slot-10').parentElement).toBe(get('hero-bar-compare-10').parentElement);
    expect(screen.queryByTestId('hero-bar-slot-9')).toBeNull();
    fireEvent.click(get('hero-chart-toggle-running'));
    expect(get('hero-bar-9')).toBeTruthy();
    expect(screen.queryByTestId('hero-bar-10')).toBeNull();
    expect(screen.queryByTestId('hero-bar-23')).toBeNull();
    expect(get('hero-bar-slot-10')).toBeTruthy();
    expect(get('hero-bar-slot-10').parentElement).toBe(get('hero-bar-compare-10').parentElement);
    expect(screen.queryByTestId('hero-bar-slot-9')).toBeNull();
    expect(get('hero-bar-9').style.height).toBe('75%');
  });

  it('re-renders each minute so a live day cuts its bars at the new hour', () => {
    vi.useFakeTimers();
    try {
      let clock = new Date('2026-11-11T09:59:30Z');
      setup(filters, { bucket: 'hour', timezone: 'UTC', now: () => clock });
      expect(get('hero-bar-9')).toBeTruthy();
      expect(screen.queryByTestId('hero-bar-10')).toBeNull();
      expect(screen.queryByTestId('hero-bar-11')).toBeNull();
      expect(get('hero-bar-slot-10')).toBeTruthy();

      clock = new Date('2026-11-11T10:00:30Z');
      act(() => { vi.advanceTimersByTime(30_000); });
      expect(screen.queryByTestId('hero-bar-10')).toBeNull();
      act(() => { vi.advanceTimersByTime(30_000); });
      expect(get('hero-bar-10')).toBeTruthy();
      expect(screen.queryByTestId('hero-bar-slot-10')).toBeNull();
      expect(screen.queryByTestId('hero-bar-11')).toBeNull();
      expect(screen.queryByTestId('hero-bar-23')).toBeNull();
      expect(get('hero-bar-slot-11')).toBeTruthy();
    } finally {
      vi.useRealTimers();
    }
  });

  it('draws every hour of a past day even with a clock', () => {
    setup(filters, { bucket: 'hour', timezone: 'UTC', now: () => new Date('2026-11-12T09:30:00Z') });
    fireEvent.click(get('hero-chart-toggle-running'));
    expect(get('hero-bar-23')).toBeTruthy();
  });

  it('moves the chart mode with the arrow keys as one tab stop', () => {
    setup();
    const period = get('hero-chart-toggle-period');
    const running = get('hero-chart-toggle-running');
    expect(period.getAttribute('tabindex')).toBe('0');
    expect(running.getAttribute('tabindex')).toBe('-1');
    expect(fireEvent.keyDown(period, { key: 'ArrowRight' })).toBe(false);
    expect(running.getAttribute('aria-checked')).toBe('true');
    expect(document.activeElement).toBe(running);
    expect(period.getAttribute('tabindex')).toBe('-1');
    expect(running.getAttribute('tabindex')).toBe('0');
    fireEvent.keyDown(running, { key: 'ArrowRight' });
    expect(period.getAttribute('aria-checked')).toBe('true');
    expect(document.activeElement).toBe(period);
    fireEvent.keyDown(period, { key: 'End' });
    expect(running.getAttribute('aria-checked')).toBe('true');
    expect(document.activeElement).toBe(running);
    fireEvent.keyDown(running, { key: 'Home' });
    expect(period.getAttribute('aria-checked')).toBe('true');
    expect(document.activeElement).toBe(period);
    fireEvent.keyDown(period, { key: 'ArrowLeft' });
    expect(running.getAttribute('aria-checked')).toBe('true');
    expect(document.activeElement).toBe(running);

    cleanup();
    const onChartModeChange = vi.fn();
    setup(filters, { chartMode: 'running', onChartModeChange });
    fireEvent.keyDown(get('hero-chart-toggle-running'), { key: 'ArrowUp' });
    expect(onChartModeChange).toHaveBeenCalledExactlyOnceWith('period');
  });

  it('on native leaves both chart modes focusable and adds no roving keys', () => {
    const os = Platform.OS;
    (Platform as { OS: string }).OS = 'ios';
    try {
      setup();
      const period = get('hero-chart-toggle-period');
      const running = get('hero-chart-toggle-running');
      expect(period.getAttribute('tabindex')).not.toBe('-1');
      expect(running.getAttribute('tabindex')).not.toBe('-1');
      fireEvent.keyDown(period, { key: 'ArrowRight' });
      expect(period.getAttribute('aria-checked')).toBe('true');
    } finally { (Platform as { OS: string }).OS = os; }
  });

  it('keeps the controlled chart mode and reports only a different choice', () => {
    const onChartModeChange = vi.fn();
    setup(filters, { chartMode: 'running', onChartModeChange });
    const running = get('hero-chart-toggle-running');
    expect(running.getAttribute('aria-checked')).toBe('true');
    fireEvent.click(running);
    expect(onChartModeChange).not.toHaveBeenCalled();
    fireEvent.click(get('hero-chart-toggle-period'));
    expect(onChartModeChange).toHaveBeenCalledExactlyOnceWith('period');
    expect(get('hero-chart-toggle-running').getAttribute('aria-checked')).toBe('true');
  });

  it('reports the expanded state when the comparison pill opens and closes its menu', () => {
    setup();
    const pill = get('hero-compare');
    expect(pill.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(pill);
    expect(pill.getAttribute('aria-expanded')).toBe('true');
    expect(get('hero-compare-menu')).toBeTruthy();
    fireEvent.click(pill);
    expect(pill.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByTestId('hero-compare-menu')).toBeNull();
  });

  it('closes the menu on Escape and returns focus to the comparison pill', () => {
    setup();
    fireEvent.click(get('hero-compare'));
    act(() => get('hero-compare').focus());
    fireEvent.keyDown(get('hero-compare'), { key: 'Escape' });
    expect(screen.queryByTestId('hero-compare-menu')).toBeNull();
    expect(document.activeElement).toBe(get('hero-compare'));
  });

  it('closes the comparison menu on Escape pressed anywhere and puts focus on the pill', () => {
    setup();
    const button = document.createElement('button');
    document.body.appendChild(button);
    fireEvent.click(get('hero-compare'));
    button.focus();
    fireEvent.keyDown(button, { key: 'Escape' });
    expect(screen.queryByTestId('hero-compare-menu')).toBeNull();
    expect(document.activeElement).toBe(get('hero-compare'));
    button.remove();
  });

  it('opens the comparison menu outside the hero with a check on the current comparison', () => {
    setup();
    fireEvent.click(get('hero-compare'));
    expect(get('sales-hero').contains(get('hero-compare-menu'))).toBe(false);
    expect(get('hero-compare-previous-check')).toBeTruthy();
    expect(screen.queryByTestId('hero-compare-week-check')).toBeNull();
  });

  it('keeps the comparison menu closed when switching between two custom single days', () => {
    const { rerender } = setup({ ...filters, preset: 'custom', range: day });
    fireEvent.click(get('hero-compare'));
    expect(get('hero-compare-menu')).toBeTruthy();
    rerender({ ...filters, preset: 'custom', range: yesterday });
    expect(screen.queryByTestId('hero-compare-menu')).toBeNull();
    fireEvent.click(get('hero-compare'));
    expect(get('hero-compare-menu')).toBeTruthy();
    rerender({ ...filters, preset: 'custom', range: day });
    expect(screen.queryByTestId('hero-compare-menu')).toBeNull();
  });

  it('keeps the comparison menu closed after changing periods and coming back', () => {
    const { rerender } = setup();
    fireEvent.click(get('hero-compare'));
    expect(get('hero-compare-menu')).toBeTruthy();
    rerender({ ...filters, preset: 'thisWeek', range: { from: '2026-11-09', to: day.to } });
    rerender(filters);
    expect(screen.queryByTestId('hero-compare-menu')).toBeNull();
    expect(get('hero-compare').getAttribute('aria-expanded')).toBe('false');
  });

  it('opens the daily comparison pill and closes the menu after changing the comparison', () => {
    const { onFiltersChange } = setup();
    const pill = get('hero-compare');
    expect(classes(pill)).toContain('rounded-full');
    expect(classes(pill)).not.toContain('rounded-md');
    expect(pill.getAttribute('role')).toBe('button');
    expect(screen.queryByTestId('hero-compare-previous')).toBeNull();
    fireEvent.click(pill);
    expect(get('hero-compare-week').getAttribute('aria-checked')).toBe('false');
    expect(get('hero-compare-previous').getAttribute('aria-checked')).toBe('true');
    fireEvent.click(get('hero-compare-week'));
    expect(onFiltersChange).toHaveBeenCalledExactlyOnceWith({ ...filters, compare: 'week' });
    expect(screen.queryByTestId('hero-compare-menu')).toBeNull();
    expect(document.activeElement).toBe(pill);
  });

  it('closes the menu without changing filters when choosing the current comparison', () => {
    const { onFiltersChange } = setup();
    fireEvent.click(get('hero-compare'));
    fireEvent.click(get('hero-compare-previous'));
    expect(onFiltersChange).not.toHaveBeenCalled();
    expect(screen.queryByTestId('hero-compare-menu')).toBeNull();
    expect(document.activeElement).toBe(get('hero-compare'));
  });

  it('REPORTS-PILL-TEXT-BASE: the compare pill, its menu rows and the dimmed pill are text-base (14 px), as v2', () => {
    const textBase = (id: string) => {
      const text = get(id).textContent ?? '';
      expect(text).not.toBe('');
      const el = within(get(id)).getByText(text, { exact: true });
      expect(classes(el)).toContain('text-base');
      expect(classes(el)).not.toContain('text-sm');
    };
    const { rerender } = setup();
    expect(get('hero-compare').getAttribute('role')).toBe('button');
    textBase('hero-compare');
    fireEvent.click(get('hero-compare'));
    textBase('hero-compare-previous');
    textBase('hero-compare-week');
    rerender({ ...filters, preset: 'thisWeek', range: { from: '2026-11-09', to: day.to } });
    expect(get('hero-compare').hasAttribute('role')).toBe(false);
    expect(classes(get('hero-compare'))).toContain('opacity-60');
    textBase('hero-compare');
  });

  it('shows a dimmed, non-interactive comparison pill for a week', () => {
    const { onFiltersChange } = setup({ ...filters, preset: 'thisWeek', range: { from: '2026-11-09', to: day.to } });
    expect(get('hero-chart-toggle-period').textContent).toBe('By day');
    const pill = get('hero-compare');
    expect(pill.textContent).toBe('vs the week before');
    expect(classes(pill)).toEqual(expect.arrayContaining(['rounded-full', 'opacity-60']));
    expect(pill.hasAttribute('role')).toBe(false);
    fireEvent.click(pill);
    expect(screen.queryByTestId('hero-compare-menu')).toBeNull();
    expect(onFiltersChange).not.toHaveBeenCalled();
  });
});
