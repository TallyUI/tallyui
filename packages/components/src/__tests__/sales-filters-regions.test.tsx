import * as React from 'react';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { Text } from 'react-native';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PortalHost } from '@tallyui/primitives';
import { SalesFiltersBar, type SalesFilters, type SalesFiltersBarProps } from '../reports';

const tablet = { width: 1024, height: 768, scale: 1, fontScale: 1 };
const phone = { width: 390, height: 844, scale: 1, fontScale: 1 };
let dimensions = tablet;
vi.mock('react-native', async (importOriginal) => {
  const rn = await importOriginal<typeof import('react-native')>();
  const withClass = (Base: React.ElementType) => React.forwardRef((props: { className?: string }, ref) =>
    <Base ref={ref} {...props} dataSet={{ class: props.className }} />);
  return { ...rn, useWindowDimensions: () => dimensions, View: withClass(rn.View),
    Text: withClass(rn.Text), Pressable: withClass(rn.Pressable), ScrollView: withClass(rn.ScrollView) };
});
afterEach(() => { cleanup(); dimensions = tablet; });

const day = { from: '2026-11-11', to: '2026-11-11' };
const filters: SalesFilters = { preset: 'today', range: day, compare: 'previous', status: 'done', cashierId: null, registerId: null };
function setup(props: Partial<SalesFiltersBarProps> = {}) {
  const onFiltersChange = vi.fn();
  const ui = () => <><SalesFiltersBar filters={filters} onFiltersChange={onFiltersChange} timezone="UTC"
    statusOptions={[{ value: 'done', label: 'Completed & processing' }]}
    cashierOptions={[{ value: 'u1', label: 'Ana' }]} registerOptions={[{ value: 'r1', label: 'Front' }]} {...props} /><PortalHost /></>;
  const { rerender } = render(ui());
  return { onFiltersChange, rerender, ui };
}
const get = (id: string) => screen.getByTestId(id);
const classes = (el: Element) => el.getAttribute('data-class')?.split(' ') ?? [];
const withActions = { actions: <Text testID="export">Export CSV</Text>, accessory: <Text testID="kind-chip">Kind</Text> };
/** The testids under `id`, in DOM order, out of `ids`. */
const order = (id: string, ids: string[]) =>
  Array.from(get(id).querySelectorAll('[data-testid]')).map((el) => el.getAttribute('data-testid')).filter((t) => ids.includes(t ?? ''));

describe('SalesFiltersBar regions (#2161)', () => {
  it('wide: one row of period, chips and actions, the chips holding the filters', () => {
    setup(withActions);
    const root = get('sales-filters');
    const top = get('sales-filters-top');
    const children = Array.from(root.children);
    expect(children).toHaveLength(3);
    expect(children[0]).toBe(top);
    expect(top.children).toHaveLength(1);
    expect(top.children[0].contains(get('sales-filter-period'))).toBe(true);
    expect(classes(top)).toContain('shrink-0');
    expect(classes(top.children[0])).toContain('shrink-0');
    expect(children[1]).toBe(get('sales-filters-chips'));
    expect(children[2]).toBe(get('sales-filters-actions'));
    expect(order('sales-filters-chips', ['sales-filter-status', 'sales-filter-cashier', 'sales-filter-register']))
      .toEqual(['sales-filter-cashier', 'sales-filter-status', 'sales-filter-register']);
    expect(classes(root)).toContain('flex-row');
  });

  it('(SF1) keeps the tablet chips and cashier when actions disappear and return', () => {
    const props: Partial<SalesFiltersBarProps> = { actions: withActions.actions };
    const { rerender, ui } = setup(props);
    const chips = get('sales-filters-chips');
    const cashier = get('sales-filter-cashier');
    expect(get('sales-filters-actions')).toBeTruthy();
    props.actions = [];
    rerender(ui());
    expect(screen.queryByTestId('sales-filters-actions')).toBeNull();
    expect(get('sales-filters-chips')).toBe(chips);
    expect(get('sales-filter-cashier')).toBe(cashier);
    props.actions = withActions.actions;
    rerender(ui());
    expect(get('sales-filters-actions')).toBeTruthy();
    expect(get('sales-filters-chips')).toBe(chips);
    expect(get('sales-filter-cashier')).toBe(cashier);
  });

  it.each([767, 768])('places the actions in the correct row at width %i', (width) => {
    dimensions = { ...tablet, width };
    setup(withActions);
    const row = get(width === 767 ? 'sales-filters-top' : 'sales-filters');
    expect(row.lastElementChild).toBe(get('sales-filters-actions'));
  });

  it('keeps the same period node when switching to phone and back to tablet', () => {
    const { rerender, ui } = setup(withActions);
    const period = get('sales-filter-period');
    dimensions = phone;
    rerender(ui());
    expect(get('sales-filters-top').lastElementChild).toBe(get('sales-filters-actions'));
    expect(get('sales-filter-period')).toBe(period);
    dimensions = tablet;
    rerender(ui());
    expect(get('sales-filters').lastElementChild).toBe(get('sales-filters-actions'));
    expect(get('sales-filter-period')).toBe(period);
  });

  it('narrow: the actions share the period line and the chips follow below', () => {
    dimensions = phone;
    setup(withActions);
    const root = get('sales-filters');
    const top = get('sales-filters-top');
    expect(classes(root)).toContain('gap-2');
    expect(root.firstElementChild).toBe(top);
    expect(top.children).toHaveLength(2);
    expect(top.children[0].contains(get('sales-filter-period'))).toBe(true);
    expect(top.children[1]).toBe(get('sales-filters-actions'));
    expect(root.lastElementChild).toBe(get('sales-filters-chips'));
    expect(order('sales-filters-chips', ['sales-filter-status', 'kind-chip', 'sales-filter-cashier', 'sales-filter-register']))
      .toEqual(['sales-filter-cashier', 'sales-filter-status', 'kind-chip', 'sales-filter-register']);
  });

  it('places the accessory after the cashier when Status is hidden', () => {
    setup({ hideStatus: true, accessory: withActions.accessory });
    expect(order('sales-filters-chips', ['sales-filter-status', 'kind-chip', 'sales-filter-cashier', 'sales-filter-register']))
      .toEqual(['sales-filter-cashier', 'kind-chip', 'sales-filter-register']);
  });

  it('narrow without actions: no actions wrapper, the period still above the chips', () => {
    dimensions = phone;
    setup();
    expect(screen.queryByTestId('sales-filters-actions')).toBeNull();
    const root = get('sales-filters');
    const top = get('sales-filters-top');
    expect(root.firstElementChild).toBe(top);
    expect(top.children).toHaveLength(1);
    expect(top.children[0].contains(get('sales-filter-period'))).toBe(true);
    expect(root.lastElementChild).toBe(get('sales-filters-chips'));
    expect(get('sales-filters-chips').contains(get('sales-filter-period'))).toBe(false);
  });

  it('narrow: choosing a cashier from the moved chips still reaches onFiltersChange', () => {
    dimensions = phone;
    const { onFiltersChange } = setup(withActions);
    fireEvent.click(get('sales-filter-cashier'));
    fireEvent.click(get('sales-filter-cashier-option-u1'));
    expect(onFiltersChange).toHaveBeenCalledWith({ ...filters, cashierId: 'u1' });
  });

  it.each([['wide', tablet, ['sales-filters', 'sales-filters-top', 'sales-filters-chips']], ['narrow', phone, ['sales-filters-top', 'sales-filters-chips']]])(
    "%s: the rows centre their items, as v2's ScopeRow (REPORTS-CHIP-POPOVER)", (_name, size, rows) => {
      dimensions = size;
      setup(withActions);
      for (const id of rows) {
        expect(classes(get(id))).toContain('items-center');
        expect(classes(get(id))).not.toContain('items-start');
      }
      expect(classes(get('sales-filters-top').children[0])).not.toContain('items-center');
      if (size === phone) expect(classes(get('sales-filters'))).not.toContain('items-center');
    });
});

describe('SalesFiltersBar choice lists (REPORTS-CHIP-POPOVER)', () => {
  it.each([
    ['sales-filter-cashier', 'Everyone'],
    ['sales-filter-status', 'Completed & processing'],
    ['sales-filter-register', 'All registers'],
  ])('%s opens in the portal and keeps its pill, icon and label', (id, label) => {
    setup();
    const chip = get(id);
    fireEvent.click(chip);
    expect(get('sales-filters').contains(get(`${id}-menu`))).toBe(false);
    expect(chip.getAttribute('aria-expanded')).toBe('true');
    expect(classes(chip)).toEqual(expect.arrayContaining(['rounded-full', 'min-h-11']));
    expect(chip.firstElementChild).toBe(get(`${id}-icon`));
    expect(chip.textContent).toBe(label);
  });

  it.each([
    ['sales-filter-cashier', true],
    ['sales-filter-register', true],
    ['sales-filter-status', false],
  ] as const)('%s has bounded menu height: %s', (id, bounded) => {
    setup();
    fireEvent.click(get(id));
    expect(classes(get(`${id}-menu`).children[0]).includes('max-h-96')).toBe(bounded);
  });

  it.each([
    ['r1', 'r1'],
    ['unknown', 'all'],
  ])('opens register %s with focus on option %s', (registerId, option) => {
    setup({ filters: { ...filters, registerId } });
    fireEvent.click(get('sales-filter-register'));
    expect(document.activeElement).toBe(get(`sales-filter-register-option-${option}`));
  });

  it('checks only the current status and cashier', () => {
    setup();
    fireEvent.click(get('sales-filter-status'));
    expect(within(get('sales-filter-status-option-done')).getByTestId('sales-filter-status-option-done-check')).toBeTruthy();
    fireEvent.click(get('sales-filter-status'));
    fireEvent.click(get('sales-filter-cashier'));
    expect(within(get('sales-filter-cashier-option-all')).getByTestId('sales-filter-cashier-option-all-check')).toBeTruthy();
    expect(screen.queryByTestId('sales-filter-cashier-option-u1-check')).toBeNull();
  });

  it('changes the cashier once, closes the menu and focuses the chip', () => {
    const { onFiltersChange } = setup();
    const chip = get('sales-filter-cashier');
    fireEvent.click(chip);
    fireEvent.click(get('sales-filter-cashier-option-u1'));
    expect(onFiltersChange).toHaveBeenCalledExactlyOnceWith({ ...filters, cashierId: 'u1' });
    expect(screen.queryByTestId('sales-filter-cashier-menu')).toBeNull();
    expect(document.activeElement).toBe(chip);
  });

  it('closes and focuses the chip without a change when choosing the selected row', () => {
    const { onFiltersChange } = setup();
    const chip = get('sales-filter-status');
    fireEvent.click(chip);
    fireEvent.click(get('sales-filter-status-option-done'));
    expect(onFiltersChange).not.toHaveBeenCalled();
    expect(screen.queryByTestId('sales-filter-status-menu')).toBeNull();
    expect(document.activeElement).toBe(chip);
  });

  it('closes on Escape and focuses the chip', () => {
    setup();
    const chip = get('sales-filter-register');
    fireEvent.click(chip);
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    expect(screen.queryByTestId('sales-filter-register-menu')).toBeNull();
    expect(document.activeElement).toBe(chip);
  });
});

describe('SalesFiltersBar v2 look (REPORT-FILTER-PILLS)', () => {
  it('draws status, cashier and register as rounded-full pills with a glyph before the label', () => {
    setup();
    for (const [id, label] of [['sales-filter-status', 'Completed & processing'], ['sales-filter-cashier', 'Everyone'], ['sales-filter-register', 'All registers']]) {
      expect(classes(get(id))).toContain('rounded-full');
      expect(classes(get(id))).not.toContain('rounded-md');
      expect(get(id).firstElementChild).toBe(get(`${id}-icon`));
      expect(get(id).textContent).toBe(label);
    }
  });

  it('REPORTS-PILL-TEXT-BASE: chip labels and their option rows are text-base (14 px), as v2', () => {
    setup();
    const textBase = (id: string, text: string) => {
      const el = within(get(id)).getByText(text, { exact: true });
      expect(classes(el)).toContain('text-base');
      expect(classes(el)).not.toContain('text-sm');
    };
    textBase('sales-filter-status', 'Completed & processing');
    textBase('sales-filter-cashier', 'Everyone');
    fireEvent.click(get('sales-filter-status'));
    textBase('sales-filter-status-option-done', 'Completed & processing');
  });

  it('keeps the 44px hit area (min-h-11) on the period trigger and every pill', () => {
    setup();
    for (const id of ['sales-filter-period', 'sales-filter-status', 'sales-filter-cashier', 'sales-filter-register']) {
      expect(classes(get(id))).toContain('min-h-11');
    }
  });

  it('draws the period trigger borderless, the preset bold and the range muted, with a chevron', () => {
    setup();
    const period = get('sales-filter-period');
    for (const token of ['border', 'border-border', 'bg-card']) expect(classes(period)).not.toContain(token);
    const preset = get('sales-filter-period-preset');
    const range = get('sales-filter-period-range');
    expect(classes(preset)).toContain('font-semibold');
    expect(classes(preset)).toContain('text-foreground');
    expect(preset.textContent).toBe('Today');
    expect(classes(range)).toContain('text-muted-foreground');
    expect(range.textContent).toBe(' · Wed 11 Nov');
    expect(get('sales-filter-period-chevron')).toBeTruthy();
    expect(period.textContent).toBe('Today · Wed 11 Nov');
  });
});
