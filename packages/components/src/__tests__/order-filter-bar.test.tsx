import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { useState, type ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { OrderFilterField } from '@tallyui/core';
import type { OrderFilterValue } from '@tallyui/pos';
import { PortalHost } from '@tallyui/primitives';
import { OrderFilterBar, type OrderFilterBarProps, type OrderFilterPill } from '../order/order-filter-bar';
import { rangeLabel } from '../reports/date-range-menu';
import { renderedClasses, renderedClassName, renderedProp } from './fiber';

const tablet = { width: 1024, height: 768, scale: 1, fontScale: 1 };
let dimensions = tablet;
vi.mock('react-native', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react-native')>()),
  useWindowDimensions: () => dimensions,
}));
afterEach(() => { cleanup(); dimensions = tablet; });

const ALL: OrderFilterField[] = ['status', 'customerId', 'cashierId', 'registerId', 'paymentMethod', 'storeId', 'createdVia', 'dateRange'];
const OPTIONS: NonNullable<OrderFilterBarProps['options']> = {
  status: [{ value: 'completed', label: 'Completed' }, { value: 'refunded', label: 'Refunded' }],
  paymentMethod: [
    { value: 'stripe', label: 'Stripe', kind: 'card' },
    { value: 'pos_cash', label: 'Cash', kind: 'cash' },
    { value: 'cheque', label: 'Cheque' },
    { value: 'square', label: 'Square', kind: 'card' },
  ],
  customer: [{ value: '0', label: 'Guest' }, { value: '12', label: 'Jane Smith' }, { value: '13', label: 'Bob Jones' }],
  cashier: [{ value: '1', label: 'Ada' }],
  register: [{ value: 'reg-1', label: 'Front till' }],
  store: [{ value: '2', label: 'Downtown' }],
  createdVia: [{ value: 'woocommerce-pos', label: 'POS' }, { value: 'checkout', label: 'Online Store' }],
};
// 12:00 on Wednesday 11 November in Sydney.
const now = () => new Date('2026-11-11T01:00:00Z');
const press = (testID: string) => fireEvent.click(screen.getByTestId(testID));
const chipIds = () => screen.getAllByTestId(/^order-filter-(?!bar)[a-z-]+$/).map((chip) => chip.getAttribute('data-testid'));

function setup(props: Partial<OrderFilterBarProps> = {}) {
  const onChange = vi.fn();
  render(<><OrderFilterBar value={{}} onChange={onChange} fields={ALL} options={OPTIONS} timezone="Australia/Sydney"
    now={now} {...props} /><PortalHost /></>);
  return onChange;
}

describe('OrderFilterBar', () => {
  it('ORDERS-DONE-TEXT-BASE: Done and the selected preset row are text-base (14 px), as v2', () => {
    setup({ value: { dateRange: { from: '2026-11-11', to: '2026-11-11' } } });
    press('order-filter-date');
    const today = screen.getByTestId('order-filter-date-today');
    expect(today.getAttribute('aria-pressed')).toBe('true');
    expect(today.getAttribute('aria-selected')).toBeNull();
    for (const textElement of [
      within(screen.getByTestId('order-filter-date-done')).getByText('Done'),
      within(today).getByText('Today'),
      within(screen.getByTestId('order-filter-date-yesterday')).getByText('Yesterday'),
    ]) {
      const classes = renderedClassName(textElement)?.split(' ');
      expect(classes).toContain('text-base');
      expect(classes).not.toContain('text-sm');
    }
  });

  it('DP4: drafts yesterday from the phone date preset row and applies it on Done', () => {
    dimensions = { ...tablet, width: 360, height: 640 };
    const onChange = setup({ fields: ['dateRange'] });
    press('order-filter-date');
    const body = within(screen.getByTestId('order-filter-date-body'));
    const row = within(body.getByTestId('order-filter-date-presets'));
    fireEvent.click(row.getByTestId('order-filter-date-yesterday'));
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.getByTestId('order-filter-date-popover')).toBeTruthy();
    expect(row.getByTestId('order-filter-date-yesterday').getAttribute('aria-pressed')).toBe('true');
    expect(body.getByTestId('order-filter-date-calendar-day-2026-11-10').getAttribute('aria-selected')).toBe('true');
    press('order-filter-date-done');
    expect(onChange).toHaveBeenCalledExactlyOnceWith({ dateRange: { from: '2026-11-10', to: '2026-11-10' } });
    expect(screen.queryByTestId('order-filter-date-popover')).toBeNull();
  });

  it('DP5: omits the date preset row on tablets', () => {
    setup({ fields: ['dateRange'] });
    press('order-filter-date');
    expect(within(screen.getByTestId('order-filter-date-body')).queryByTestId('order-filter-date-presets')).toBeNull();
  });

  it('DC4: caps the phone date popover and keeps Done outside the scrollable body', () => {
    dimensions = { ...tablet, width: 360, height: 640 };
    setup({ fields: ['dateRange'] });
    press('order-filter-date');
    const popover = screen.getByTestId('order-filter-date-popover');
    expect(popover.style.maxHeight).toBe('');
    expect(renderedClasses(popover)).toContain('max-h-[92%]');
    const body = within(within(popover).getByTestId('order-filter-date-body'));
    expect(body.getByTestId('order-filter-date-today')).toBeTruthy();
    expect(body.queryByTestId('order-filter-date-done')).toBeNull();
    expect(within(popover).getByTestId('order-filter-date-done')).toBeTruthy();
  });

  it("renders the seven chips in v2's order with v2's labels", () => {
    setup();
    expect(chipIds()).toEqual(['order-filter-status', 'order-filter-payment-method', 'order-filter-customer',
      'order-filter-cashier', 'order-filter-store', 'order-filter-register', 'order-filter-date']);
    expect(chipIds().map((id) => screen.getByTestId(id!).textContent)).toEqual(['Status', 'Payment Method',
      'Select Customer', 'Select Cashier', 'Created via', 'Select register', 'Date range']);
  });

  it('PE2: only a set pill draws its frame in the selected fill colour', () => {
    setup({ value: { status: 'completed' } });
    const [on, off] = ['order-filter-status', 'order-filter-payment-method'].map((id) => {
      let frame = screen.getByTestId(id).parentElement;
      while (frame && frame !== document.documentElement) {
        const classes = renderedClasses(frame);
        if (classes.includes('rounded-full')) return classes;
        frame = frame.parentElement;
      }
      throw new Error(`Missing pill frame for ${id}`);
    });
    expect(on).toContain('border-selected');
    expect(on).toContain('bg-selected');
    expect(on).not.toContain('border-primary/30');
    expect(off).toContain('border-border');
    expect(off).not.toContain('border-selected');
  });

  it('SC1: select pills draw no chevron, off or on', () => {
    const ids = ['order-filter-status', 'order-filter-payment-method', 'order-filter-store', 'order-filter-register'];
    setup();
    for (const id of ids) {
      expect(screen.getByTestId(id).querySelector('svg')).toBeNull();
    }
    cleanup();
    setup({ value: { status: 'completed', paymentMethod: 'stripe', storeId: '2', registerId: 'reg-1' } });
    for (const id of ids) {
      expect(screen.getByTestId(id).querySelector('svg')).toBeNull();
      expect(screen.getByTestId(`${id}-remove`)).toBeTruthy();
    }
  });

  it('FILTER-PILL-CLEAR-X: the picked status has a 44 px clear cell and a 16 px X', () => {
    setup({ value: { status: 'completed' } });
    const remove = screen.getByTestId('order-filter-status-remove');
    const classes = renderedClassName(remove)?.split(' ');
    expect(classes).toContain('min-w-11');
    expect(classes).toContain('-mr-3');
    expect(remove.querySelector('svg')?.getAttribute('width')).toBe('16');
  });

  it('hides a pill whose field the connector does not support, and shows only the store groups it supports', () => {
    setup({ fields: ['status', 'createdVia', 'dateRange'] });
    expect(chipIds()).toEqual(['order-filter-status', 'order-filter-store', 'order-filter-date']);
    press('order-filter-store');
    expect(screen.getByTestId('order-filter-store-created-via')).toBeTruthy();
    expect(screen.queryByTestId('order-filter-store-stores')).toBeNull();
    expect(screen.queryByTestId('order-filter-store-2')).toBeNull();
    cleanup();
    setup({ options: { ...OPTIONS, status: [], register: undefined } });
    expect(chipIds()).not.toContain('order-filter-status');
    expect(chipIds()).not.toContain('order-filter-register');
  });

  it('P2: clearing the picked status leaves no row selected', () => {
    function Host() {
      const [value, setValue] = useState<OrderFilterValue>({});
      return <OrderFilterBar value={value} onChange={setValue} fields={['status']} options={OPTIONS} timezone="Australia/Sydney" />;
    }
    render(<><Host /><PortalHost /></>);
    press('order-filter-status');
    press('order-filter-status-completed');
    press('order-filter-status');
    expect(screen.getByTestId('order-filter-status-completed').getAttribute('aria-selected')).toBe('true');
    press('order-filter-status');
    press('order-filter-status-remove');
    press('order-filter-status');
    expect(screen.getByTestId('order-filter-status-completed').getAttribute('aria-selected')).toBe('false');
    expect(screen.queryByRole('option', { selected: true })).toBeNull();
  });

  it('sets the chosen status and keeps the other fields', () => {
    const onChange = setup({ value: { cashierId: '1', createdVia: 'woocommerce-pos' } });
    press('order-filter-status');
    press('order-filter-status-refunded');
    expect(onChange).toHaveBeenCalledExactlyOnceWith({ cashierId: '1', createdVia: 'woocommerce-pos', status: 'refunded' });
  });

  it("shows an on chip's option label, and its Remove clears only that field", () => {
    const value: OrderFilterValue = { status: 'completed', customerId: '12', registerId: 'reg-1' };
    const onChange = setup({ value });
    expect(screen.getByTestId('order-filter-status').textContent).toBe('Completed');
    expect(screen.getByTestId('order-filter-customer').textContent).toBe('Jane Smith');
    expect(screen.getByTestId('order-filter-register').textContent).toBe('Front till');
    expect(screen.queryByTestId('order-filter-cashier-remove')).toBeNull();
    press('order-filter-customer-remove');
    expect(onChange).toHaveBeenCalledExactlyOnceWith({ status: 'completed', customerId: undefined, registerId: 'reg-1' });
  });

  it("clears both store fields with the store pill's Remove", () => {
    const onChange = setup({ value: { createdVia: 'checkout', storeId: '2', status: 'completed' } });
    expect(screen.getByTestId('order-filter-store').textContent).toBe('Downtown');
    press('order-filter-store-remove');
    expect(onChange).toHaveBeenCalledExactlyOnceWith({ status: 'completed', storeId: undefined, createdVia: undefined });
  });

  it('clears the store when a Created via item is chosen, and Created via when a store is chosen', () => {
    const onChange = setup({ value: { storeId: '2' } });
    press('order-filter-store');
    press('order-filter-store-checkout');
    expect(onChange).toHaveBeenLastCalledWith({ storeId: undefined, createdVia: 'checkout' });
    cleanup();
    const onStore = setup({ value: { createdVia: 'checkout' } });
    expect(screen.getByTestId('order-filter-store').textContent).toBe('Online Store');
    press('order-filter-store');
    press('order-filter-store-2');
    expect(onStore).toHaveBeenLastCalledWith({ storeId: '2', createdVia: undefined });
  });

  it('groups payment methods by kind with separators, and says when there are none', () => {
    const onChange = setup();
    press('order-filter-payment-method');
    const menu = screen.getByTestId('order-filter-payment-method-menu');
    const ids = Array.from(menu.querySelectorAll('[data-testid]'), (node) => node.getAttribute('data-testid'));
    expect(ids).toEqual(['order-filter-payment-method-pos_cash', 'order-filter-payment-method-separator',
      'order-filter-payment-method-stripe', 'order-filter-payment-method-square', 'order-filter-payment-method-separator',
      'order-filter-payment-method-cheque']);
    press('order-filter-payment-method-square');
    expect(onChange).toHaveBeenCalledExactlyOnceWith({ paymentMethod: 'square' });
    cleanup();
    setup({ options: { ...OPTIONS, paymentMethod: [] } });
    press('order-filter-payment-method');
    expect(screen.getByText('No payment methods found')).toBeTruthy();
  });

  const ana = { value: '12', label: 'Ana', secondaryLabel: 'ana@example.com' };
  const otherAna = { value: '13', label: 'Ana', secondaryLabel: 'other@example.com' };

  it('O1: shows the email under the customer name', () => {
    setup({ options: { customer: [ana] } });
    press('order-filter-customer');
    const row = screen.getByTestId('order-filter-customer-12');
    const name = within(row).getByText(ana.label);
    const email = within(row).getByText(ana.secondaryLabel);
    expect(name.nextElementSibling).toBe(email);
    expect(renderedClasses(email)).toEqual(expect.arrayContaining(['text-sm', 'text-muted-foreground']));
    expect(renderedClasses(email.parentElement!)).toContain('min-w-0');
    expect(renderedClasses(row)).toContain('min-h-11');
  });

  it('O2: shows only the picked customer name on the chip', () => {
    setup({ options: { customer: [ana] }, value: { customerId: ana.value } });
    expect(screen.getByTestId('order-filter-customer').textContent).toBe(ana.label);
  });

  it('O3: omits the second line for a missing or empty email', () => {
    setup({ options: { customer: [{ value: '0', label: 'Guest' }, { ...ana, secondaryLabel: '' }] } });
    press('order-filter-customer');
    for (const name of ['Guest', 'Ana']) {
      const row = screen.getByRole('option', { name });
      expect(row.textContent).toBe(name);
      expect(row.querySelector(':empty')).toBeNull();
    }
  });

  it('O4: distinguishes customers with the same name by email for screen readers', () => {
    setup({ options: { customer: [ana, otherAna] } });
    press('order-filter-customer');
    for (const { value, secondaryLabel } of [ana, otherAna]) {
      expect(screen.getByRole('option', { name: `Ana, ${secondaryLabel}` })).toBe(screen.getByTestId(`order-filter-customer-${value}`));
    }
  });

  it('O5: matches the email alone in local customer search', () => {
    setup({ options: { customer: [ana, otherAna] } });
    press('order-filter-customer');
    fireEvent.change(screen.getByTestId('order-filter-customer-search'), { target: { value: 'OTHER@' } });
    expect(screen.getByTestId('order-filter-customer-13')).toBeTruthy();
    expect(screen.queryByTestId('order-filter-customer-12')).toBeNull();
  });

  it.each([
    ['E1', 890, 1], ['E2', 889, 0],
  ])('%s: notifies the host only within a tenth of the visible height of the end', (_, top, calls) => {
    const onCustomerEndReached = vi.fn();
    setup({ onCustomerEndReached });
    press('order-filter-customer');
    const list = screen.getByTestId('order-filter-customer-list');
    Object.defineProperties(list, { scrollHeight: { value: 1000 }, offsetHeight: { value: 100 }, scrollTop: { value: top } });
    fireEvent.scroll(list);
    expect(onCustomerEndReached).toHaveBeenCalledTimes(calls);
  });

  it.each([
    ['E3', true, 1], ['E4', false, 0],
  ])('%s: requests another page once for a short list with rows only', (_, rows, calls) => {
    const onCustomerEndReached = vi.fn();
    setup({ options: { customer: rows ? [ana] : [] }, onCustomerSearch: vi.fn(), onCustomerEndReached });
    press('order-filter-customer');
    const list = screen.getByTestId('order-filter-customer-list');
    const layout = renderedProp(list, 'onLayout');
    const resize = renderedProp(list, 'onContentSizeChange');
    if (typeof layout !== 'function' || typeof resize !== 'function') throw new Error('Missing list size handlers');
    act(() => {
      layout({ nativeEvent: { layout: { height: 600 } } });
      resize(300, 570);
      resize(300, 570);
    });
    if (!rows) fireEvent.scroll(list);
    expect(onCustomerEndReached).toHaveBeenCalledTimes(calls);
  });

  it('E5: scrolling to the end without a callback is safe', () => {
    setup();
    press('order-filter-customer');
    expect(() => fireEvent.scroll(screen.getByTestId('order-filter-customer-list'))).not.toThrow();
  });

  it('P1: requests another page again when the same short list reopens', () => {
    const onCustomerEndReached = vi.fn();
    setup({ options: { customer: [ana] }, onCustomerEndReached });
    for (const calls of [1, 2]) {
      press('order-filter-customer');
      const list = screen.getByTestId('order-filter-customer-list');
      const layout = renderedProp(list, 'onLayout');
      const resize = renderedProp(list, 'onContentSizeChange');
      if (typeof layout !== 'function' || typeof resize !== 'function') throw new Error('Missing list size handlers');
      act(() => {
        layout({ nativeEvent: { layout: { height: 600 } } });
        resize(300, 570);
      });
      expect(onCustomerEndReached).toHaveBeenCalledTimes(calls);
      press('order-filter-customer');
      expect(screen.queryByTestId('order-filter-customer-list')).toBeNull();
    }
  });

  it.each([
    ['P2', false], ['P3', true],
  ])('%s: ignores the empty list measurements when rows arrive (closed: %s)', (_, closed) => {
    const onCustomerEndReached = vi.fn();
    const props: OrderFilterBarProps = {
      value: {}, onChange: vi.fn(), fields: ['customerId'], timezone: 'Australia/Sydney',
      onCustomerSearch: vi.fn(), onCustomerEndReached,
    };
    const { rerender } = render(<><OrderFilterBar {...props} options={{ customer: [] }} /><PortalHost /></>);
    press('order-filter-customer');
    const list = screen.getByTestId('order-filter-customer-list');
    const layout = renderedProp(list, 'onLayout');
    const resize = renderedProp(list, 'onContentSizeChange');
    if (typeof layout !== 'function' || typeof resize !== 'function') throw new Error('Missing list size handlers');
    act(() => {
      layout({ nativeEvent: { layout: { height: 100 } } });
      resize(300, 40);
    });
    if (closed) {
      press('order-filter-customer');
      expect(screen.queryByTestId('order-filter-customer-list')).toBeNull();
    }
    rerender(<><OrderFilterBar {...props} options={{ customer: [ana, otherAna] }} /><PortalHost /></>);
    expect(onCustomerEndReached).not.toHaveBeenCalled();
    if (closed) return;
    const rows = screen.getByTestId('order-filter-customer-list');
    const rowsLayout = renderedProp(rows, 'onLayout');
    const rowsResize = renderedProp(rows, 'onContentSizeChange');
    if (typeof rowsLayout !== 'function' || typeof rowsResize !== 'function') throw new Error('Missing list size handlers');
    act(() => {
      rowsLayout({ nativeEvent: { layout: { height: 100 } } });
      rowsResize(300, 120);
    });
    expect(onCustomerEndReached).not.toHaveBeenCalled();
  });

  it('P4: ignores an end scroll with zero visible height', () => {
    const onCustomerEndReached = vi.fn();
    setup({ onCustomerEndReached });
    press('order-filter-customer');
    const list = screen.getByTestId('order-filter-customer-list');
    Object.defineProperties(list, { scrollHeight: { value: 1000 }, offsetHeight: { value: 0 }, scrollTop: { value: 1000 } });
    fireEvent.scroll(list);
    expect(onCustomerEndReached).not.toHaveBeenCalled();
  });

  it('P5: skips paging when rows overflow by more than a tenth of the visible height', () => {
    const onCustomerEndReached = vi.fn();
    setup({ onCustomerEndReached });
    press('order-filter-customer');
    const list = screen.getByTestId('order-filter-customer-list');
    const layout = renderedProp(list, 'onLayout');
    const resize = renderedProp(list, 'onContentSizeChange');
    if (typeof layout !== 'function' || typeof resize !== 'function') throw new Error('Missing list size handlers');
    act(() => {
      layout({ nativeEvent: { layout: { height: 100 } } });
      resize(300, 111);
    });
    expect(onCustomerEndReached).not.toHaveBeenCalled();
  });

  it('T3: picks the customer ID of the pressed row with an email', () => {
    const onChange = setup({ options: { customer: [ana, otherAna] } });
    press('order-filter-customer');
    press('order-filter-customer-13');
    expect(onChange).toHaveBeenCalledExactlyOnceWith({ customerId: otherAna.value });
  });

  it('no checkbox on customer rows', () => {
    setup();
    press('order-filter-customer');
    const menu = within(screen.getByTestId('order-filter-customer-menu'));
    expect(menu.getByTestId('order-filter-customer-12')).toBeTruthy();
    expect(menu.queryAllByTestId(/-box$/)).toHaveLength(0);
  });

  it("customer rows are v2's 44 px rows without a checkbox gap", () => {
    setup();
    press('order-filter-customer');
    const classes = renderedClassName(screen.getByTestId('order-filter-customer-12'))?.split(' ');
    expect(classes).toContain('min-h-11');
    expect(classes).toContain('px-3');
    expect(classes).not.toContain('px-2');
    expect(classes).not.toContain('gap-2');
  });

  it("the customer search sits in v2's bordered field", () => {
    setup();
    press('order-filter-customer');
    const field = screen.getByTestId('order-filter-customer-search-field');
    expect(field.contains(screen.getByTestId('order-filter-customer-search'))).toBe(true);
    const classes = renderedClassName(field)?.split(' ');
    expect(classes).toContain('rounded-lg');
    expect(classes).toContain('border');
    expect(classes).toContain('border-border');
    expect(classes).toContain('h-[46px]');
    expect(classes).not.toContain('border-2');
    expect(classes).not.toContain('border-b');
  });

  it('hands customer search text to onCustomerSearch when given, keeping the list as passed', () => {
    const onCustomerSearch = vi.fn();
    setup({ onCustomerSearch });
    press('order-filter-customer');
    fireEvent.change(screen.getByTestId('order-filter-customer-search'), { target: { value: 'jan' } });
    expect(onCustomerSearch).toHaveBeenCalledWith('jan');
    expect(screen.getByTestId('order-filter-customer-13')).toBeTruthy();
  });

  it('narrows the customer list locally without onCustomerSearch, and picks a customer', () => {
    const onChange = setup();
    press('order-filter-customer');
    fireEvent.change(screen.getByTestId('order-filter-customer-search'), { target: { value: 'JAN' } });
    expect(screen.getByTestId('order-filter-customer-12')).toBeTruthy();
    expect(screen.queryByTestId('order-filter-customer-13')).toBeNull();
    expect(screen.queryByTestId('order-filter-customer-0')).toBeNull();
    press('order-filter-customer-12');
    expect(onChange).toHaveBeenCalledExactlyOnceWith({ customerId: '12' });
  });

  it("keeps the search above the scrolling list, as v2's does", () => {
    setup();
    press('order-filter-customer');
    // The menu's child that holds the options is the list's scroll container; the search sits outside it.
    const option = screen.getByTestId('order-filter-customer-12');
    const list = Array.from(screen.getByTestId('order-filter-customer-menu').children).find((child) => child.contains(option));
    expect(list?.contains(screen.getByTestId('order-filter-customer-0')), 'options share the list').toBe(true);
    expect(list?.contains(screen.getByTestId('order-filter-customer-search'))).toBe(false);
  });

  it("gives the cashier search v2's placeholder", () => {
    setup();
    press('order-filter-cashier');
    expect(screen.getByTestId('order-filter-cashier-search').getAttribute('placeholder')).toBe('Search Cashiers');
  });

  const presetKeys = ['today', 'yesterday', 'thisWeek', 'lastWeek', 'thisMonth', 'lastMonth'];

  it('T1: drafts the new day when opened after midnight without a rerender', () => {
    let at = new Date('2026-11-11T23:59:00+11:00');
    const onChange = setup({ fields: ['dateRange'], now: () => at });
    at = new Date('2026-11-12T00:01:00+11:00');
    press('order-filter-date');
    expect(screen.getByTestId('order-filter-date-calendar-day-2026-11-12').getAttribute('aria-selected')).toBe('true');
    expect(screen.getByTestId('order-filter-date-today').getAttribute('aria-pressed')).toBe('true');
    press('order-filter-date-done');
    expect(onChange).toHaveBeenCalledExactlyOnceWith({ dateRange: { from: '2026-11-12', to: '2026-11-12' } });
  });

  it('T2: applies Today once on Done after switching from Yesterday', () => {
    const onChange = setup({ fields: ['dateRange'] });
    press('order-filter-date');
    press('order-filter-date-yesterday');
    press('order-filter-date-today');
    expect(onChange).not.toHaveBeenCalled();
    press('order-filter-date-done');
    expect(onChange).toHaveBeenCalledExactlyOnceWith({ dateRange: { from: '2026-11-11', to: '2026-11-11' } });
  });

  it('shows the six date preset buttons in order', () => {
    setup();
    press('order-filter-date');
    const buttons = screen.getAllByRole('button').filter((button) => button.hasAttribute('aria-pressed')
      && !button.getAttribute('data-testid')?.startsWith('order-filter-date-calendar-'));
    for (const button of buttons) expect(button.getAttribute('aria-selected')).toBeNull();
    expect(buttons.map((button) => button.getAttribute('data-testid'))).toEqual(presetKeys.map((key) => `order-filter-date-${key}`));
    expect(buttons.map((button) => button.textContent)).toEqual(['Today', 'Yesterday', 'This Week', 'Last Week', 'This Month', 'Last Month']);
  });

  it('D1: marks the draft preset and shows its range without applying or closing', () => {
    const onChange = setup();
    press('order-filter-date');
    press('order-filter-date-lastMonth');
    expect(onChange).not.toHaveBeenCalled();
    const popover = within(screen.getByTestId('order-filter-date-popover'));
    expect(popover.getByTestId('order-filter-date-lastMonth').getAttribute('aria-pressed')).toBe('true');
    expect(popover.getByTestId('order-filter-date-today').getAttribute('aria-pressed')).toBe('false');
    for (const day of ['01', '15', '31']) {
      expect(popover.getByTestId(`order-filter-date-calendar-day-2026-10-${day}`).getAttribute('aria-selected')).toBe('true');
    }
  });

  it.each([
    ['lastWeek', '2026-11-02', '2026-11-08'],
    ['thisMonth', '2026-11-01', '2026-11-11'],
    ['today', '2026-11-11', '2026-11-11'],
  ])('D2: Done applies %s once and closes the date popover', (key, from, to) => {
    const onChange = setup();
    press('order-filter-date');
    press(`order-filter-date-${key}`);
    expect(onChange).not.toHaveBeenCalled();
    press('order-filter-date-done');
    expect(onChange).toHaveBeenCalledExactlyOnceWith({ dateRange: { from, to } });
    expect(screen.queryByTestId('order-filter-date-popover')).toBeNull();
  });

  it('D3: closing without Done discards the preset and reopens on the value', () => {
    const onChange = setup({ value: { dateRange: { from: '2026-11-10', to: '2026-11-10' } } });
    press('order-filter-date');
    press('order-filter-date-lastWeek');
    press('order-filter-date');
    expect(screen.queryByTestId('order-filter-date-popover')).toBeNull();
    expect(onChange).not.toHaveBeenCalled();
    press('order-filter-date');
    expect(screen.getByTestId('order-filter-date-yesterday').getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByTestId('order-filter-date-calendar-day-2026-11-10').getAttribute('aria-selected')).toBe('true');
  });

  it.each([['2026-11-04', ''], ['2026-11-10', 'yesterday']])('D4: picking %s replaces the preset', (day, selected) => {
    const onChange = setup();
    press('order-filter-date');
    press('order-filter-date-lastWeek');
    press(`order-filter-date-calendar-day-${day}`);
    for (const key of presetKeys) {
      expect(screen.getByTestId(`order-filter-date-${key}`).getAttribute('aria-pressed')).toBe(String(key === selected));
    }
    press('order-filter-date-done');
    expect(onChange).toHaveBeenCalledExactlyOnceWith({ dateRange: { from: day, to: day } });
  });

  it('D5: starts on Today with no date set and applies it on Done', () => {
    const onChange = setup();
    press('order-filter-date');
    expect(screen.getByTestId('order-filter-date-today').getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByTestId('order-filter-date-calendar-day-2026-11-11').getAttribute('aria-selected')).toBe('true');
    expect(onChange).not.toHaveBeenCalled();
    press('order-filter-date-done');
    expect(onChange).toHaveBeenCalledExactlyOnceWith({ dateRange: { from: '2026-11-11', to: '2026-11-11' } });
  });

  it.each([
    ['2026-11-10', '2026-11-10', 'yesterday'], ['2026-11-03', '2026-11-06', undefined],
  ] as const)('marks only the matching preset for %s to %s', (from, to, selected) => {
    setup({ value: { dateRange: { from, to } } });
    press('order-filter-date');
    for (const key of presetKeys) {
      expect(screen.getByTestId(`order-filter-date-${key}`).getAttribute('aria-pressed')).toBe(String(key === selected));
      expect(screen.getByTestId(`order-filter-date-${key}`).getAttribute('aria-selected')).toBeNull();
    }
  });

  it('allows today but disables tomorrow in the calendar', () => {
    setup();
    press('order-filter-date');
    expect(screen.getByTestId('order-filter-date-calendar-day-2026-11-12').getAttribute('aria-disabled')).toBe('true');
    expect(screen.getByTestId('order-filter-date-calendar-day-2026-11-11').getAttribute('aria-disabled')).toBeNull();
  });

  it('reports a picked date range only on Done', () => {
    const onChange = setup({ value: { status: 'completed' } });
    press('order-filter-date');
    expect(screen.getByTestId('order-filter-date-popover')).toBeTruthy();
    press('order-filter-date-calendar-day-2026-11-06');
    press('order-filter-date-calendar-day-2026-11-03');
    expect(onChange).not.toHaveBeenCalled();
    press('order-filter-date-done');
    expect(onChange).toHaveBeenCalledExactlyOnceWith({ status: 'completed', dateRange: { from: '2026-11-03', to: '2026-11-06' } });
    expect(screen.queryByTestId('order-filter-date-popover')).toBeNull();
  });

  it('drops a draft closed without Done, and reopens on the value', () => {
    const onChange = setup({ value: { dateRange: { from: '2026-11-09', to: '2026-11-09' } } });
    press('order-filter-date');
    press('order-filter-date-calendar-day-2026-11-03');
    press('order-filter-date');
    expect(screen.queryByTestId('order-filter-date-popover')).toBeNull();
    expect(onChange).not.toHaveBeenCalled();
    press('order-filter-date');
    expect(screen.getByTestId('order-filter-date-calendar-day-2026-11-09').getAttribute('aria-selected')).toBe('true');
    expect(screen.getByTestId('order-filter-date-calendar-day-2026-11-03').getAttribute('aria-selected')).toBe('false');
  });

  it('labels the date chip Today, Yesterday or the range, in store time', () => {
    const label = (dateRange: OrderFilterValue['dateRange']) => {
      cleanup();
      setup({ value: { dateRange } });
      return screen.getByTestId('order-filter-date').textContent;
    };
    expect(label({ from: '2026-11-11', to: '2026-11-11' })).toBe('Today');
    expect(label({ from: '2026-11-10', to: '2026-11-10' })).toBe('Yesterday');
    expect(label({ from: '2026-11-09', to: '2026-11-09' })).toBe(rangeLabel({ from: '2026-11-09', to: '2026-11-09' }, 'en'));
    expect(label({ from: '2026-10-28', to: '2026-11-03' })).toBe('28 Oct – 3 Nov');
  });

  it('ORDER-FILTER-CLEAR-IN-ROW C1', () => {
    setup({ value: { status: 'completed', paymentMethod: 'stripe' } });
    const row = within(screen.getByTestId('order-filter-bar-scroller'));
    const date = row.getByTestId('order-filter-date');
    const clear = row.getByTestId('orders-filter-clear-all');
    expect(date.compareDocumentPosition(clear) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('ORDER-FILTER-CLEAR-IN-ROW C2', () => {
    setup({ fields: ALL.filter((field) => field !== 'dateRange'), value: { status: 'completed', paymentMethod: 'stripe' } });
    const row = within(screen.getByTestId('order-filter-bar-scroller'));
    expect(screen.queryByTestId('order-filter-date')).toBeNull();
    const register = row.getByTestId('order-filter-register');
    const clear = row.getByTestId('orders-filter-clear-all');
    expect(register.compareDocumentPosition(clear) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('ORDER-FILTER-CLEAR-IN-ROW C3', () => {
    setup({ value: { status: 'completed' } });
    expect(screen.queryByTestId('orders-filter-clear-all')).toBeNull();
  });

  it('shows Clear all from two changed pills, and resets to initial', () => {
    const initial: OrderFilterValue = { cashierId: '1', createdVia: 'woocommerce-pos' };
    setup({ initial, value: { ...initial, status: 'completed' } });
    expect(screen.queryByTestId('orders-filter-clear-all')).toBeNull();
    cleanup();
    const onChange = setup({ initial, value: { ...initial, status: 'completed', registerId: 'reg-1' } });
    press('orders-filter-clear-all');
    expect(onChange).toHaveBeenCalledExactlyOnceWith(initial);
  });
});

describe('OrderFilterBar pill icons', () => {
  const IDS = ['order-filter-status', 'order-filter-payment-method', 'order-filter-customer', 'order-filter-cashier',
    'order-filter-store', 'order-filter-register', 'order-filter-date'];
  const LABELS = ['Status', 'Payment Method', 'Select Customer', 'Select Cashier', 'Created via', 'Select register', 'Date range'];
  const PILLS: [OrderFilterPill, string][] = [['status', 'order-filter-status'], ['paymentMethod', 'order-filter-payment-method'],
    ['customer', 'order-filter-customer'], ['cashier', 'order-filter-cashier'], ['store', 'order-filter-store'],
    ['register', 'order-filter-register'], ['date', 'order-filter-date']];
  const only = (key: OrderFilterPill, glyph: ReactElement = <span />) => (pill: OrderFilterPill) => (pill === key ? glyph : null);

  it('P1: draws only the supplied status glyph, inside its chip and before the label', () => {
    setup({ pillIcon: only('status', <span data-testid="glyph-status" />) });
    const icon = screen.getByTestId('pill-icon-status');
    expect(screen.getByTestId('order-filter-status').contains(icon)).toBe(true);
    expect(icon.contains(screen.getByTestId('glyph-status'))).toBe(true);
    expect(icon.compareDocumentPosition(screen.getByText('Status'))).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(screen.getAllByTestId(/^pill-icon-/)).toEqual([icon]);
  });

  it.each([
    ['no pillIcon', undefined],
    ['a pillIcon returning null', () => null],
  ])('P2: draws no icon with %s, and the chips are unchanged', (_name, pillIcon) => {
    setup({ pillIcon });
    expect(screen.queryAllByTestId(/^pill-icon-/)).toHaveLength(0);
    expect(chipIds()).toEqual(IDS);
    expect(chipIds().map((id) => screen.getByTestId(id!).textContent)).toEqual(LABELS);
  });

  it.each(PILLS)('P3: draws the %s icon inside %s', (key, chipId) => {
    const pillIcon = vi.fn((_pill: OrderFilterPill) => <span />);
    setup({ pillIcon });
    expect(screen.getByTestId(chipId).contains(screen.getByTestId(`pill-icon-${key}`))).toBe(true);
    expect(new Set(pillIcon.mock.calls.map(([pill]) => pill))).toEqual(new Set(PILLS.map(([pill]) => pill)));
  });

  it('P4: icons leave the chip ids and labels unchanged', () => {
    setup({ pillIcon: () => <span /> });
    expect(chipIds()).toEqual(IDS);
    expect(chipIds().map((id) => screen.getByTestId(id!).textContent)).toEqual(LABELS);
  });

  it('P5: draws a set pill\'s icon in selected ink and an unset one as the label', () => {
    setup({ value: { status: 'completed' }, pillIcon: () => <span /> });
    const on = renderedClassName(screen.getByTestId('pill-icon-status'))?.split(' ');
    const off = renderedClassName(screen.getByTestId('pill-icon-paymentMethod'))?.split(' ');
    expect(on).toContain('text-selected-foreground');
    expect(off).not.toContain('text-selected-foreground');
    expect(off).toContain('text-foreground');
  });

  it('P5b: draws the store icon in selected ink when only createdVia is set, and the date icon when a range is set', () => {
    setup({ value: { createdVia: 'checkout', dateRange: { from: '2026-11-09', to: '2026-11-09' } }, pillIcon: () => <span /> });
    expect(renderedClassName(screen.getByTestId('pill-icon-store'))?.split(' ')).toContain('text-selected-foreground');
    expect(renderedClassName(screen.getByTestId('pill-icon-date'))?.split(' ')).toContain('text-selected-foreground');
  });

  it('P6: keeps the glyph out of the accessible name', () => {
    // The store trigger is a combobox, which ARIA never names from its content (jsdom gives it ""), so its icon is
    // checked as hidden; the date trigger is a button, named from its content, so its name is checked.
    const labelled = (pill: OrderFilterPill) => <span aria-label={pill === 'store' ? 'Store' : 'Calendar'} />;
    setup({ pillIcon: (pill) => (pill === 'store' || pill === 'date' ? labelled(pill) : null) });
    expect(screen.getByTestId('pill-icon-store').getAttribute('aria-hidden')).toBe('true');
    expect(screen.getByTestId('order-filter-store').textContent).toBe('Created via');
    expect(screen.getByRole('button', { name: 'Date range' })).toBe(screen.getByTestId('order-filter-date'));
  });

  it('P7: picks a status with an icon present', () => {
    const onChange = setup({ pillIcon: only('status') });
    press('order-filter-status');
    press('order-filter-status-completed');
    expect(onChange).toHaveBeenCalledExactlyOnceWith({ status: 'completed' });
  });
});
