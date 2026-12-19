import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { Pressable, Text, View } from 'react-native';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CartFoot } from '../cart';
import { CustomerPicker } from '../customer/customer-picker';
import { salesFigures } from '@tallyui/pos';
import { PortalHost } from '@tallyui/primitives';
import { POSLayout } from '../layout/pos-layout';
import { StoreSettingsChoiceScreen } from '../layout/store-settings-choice-screen';
import { spacePressProps } from '../lib/space-press';
import { CategoryNav } from '../product/category-nav';
import { ViewToggle } from '../product/view-toggle';
import { SalesFiltersBar, type SalesFilters } from '../reports/filters-bar';
import { SalesHero } from '../reports/hero';
import { ChargeForm } from '../sale/charge-form';
import { OpenSaleTabs } from '../sale/open-sale-tabs';

// #2073: react-native-web presses on Space only for a <button> or role="button", so the components' own tab, radio,
// menuitem and option Pressables carry a Space handler.

afterEach(cleanup);

const space = (testID: string, init: object = {}) => fireEvent.keyDown(screen.getByTestId(testID), { key: ' ', ...init });

function Probe({ press, disabled }: { press: () => void; disabled?: boolean }) {
  return (
    <Pressable testID="probe" role="tab" {...spacePressProps(press, disabled)}>
      <View testID="child" />
    </Pressable>
  );
}

describe('spacePressProps (components)', () => {
  it('CS1: Space on a child control does not press', () => {
    const press = vi.fn();
    render(<Probe press={press} />);
    expect(space('child')).toBe(true);
    expect(press).not.toHaveBeenCalled();
  });

  it('CS2: a held-down Space does not press', () => {
    const press = vi.fn();
    render(<Probe press={press} />);
    space('probe', { repeat: true });
    expect(press).not.toHaveBeenCalled();
  });

  it('CS3: a Space an ancestor already prevented does not press', () => {
    const press = vi.fn();
    const { container } = render(<div><Probe press={press} /></div>);
    container.firstElementChild!.addEventListener('keydown', (event) => event.preventDefault(), true);
    space('probe');
    expect(press).not.toHaveBeenCalled();
  });

  it('CS4: disabled does not press; a plain Space presses once and prevents the default', () => {
    const press = vi.fn();
    const { rerender } = render(<Probe press={press} disabled />);
    expect(space('probe')).toBe(true);
    expect(press).not.toHaveBeenCalled();
    rerender(<Probe press={press} />);
    // fireEvent returns false when a handler called preventDefault.
    expect(space('probe')).toBe(false);
    expect(press).toHaveBeenCalledTimes(1);
  });
});

describe('Space presses each component site', () => {
  it('POSLayout: Space chooses the cart tab', () => {
    render(<POSLayout layout="stacked" tabBar="bottom" browseSlot={<Text>Products</Text>} cartSlot={<Text>Cart Items</Text>} />);
    space('pos-tab-cart');
    expect(screen.getByTestId('pos-tab-cart').getAttribute('aria-selected')).toBe('true');
  });

  it('ViewToggle: Space chooses table', () => {
    const onChange = vi.fn();
    render(<ViewToggle value="grid" onChange={onChange} />);
    space('view-toggle-table');
    expect(onChange).toHaveBeenCalledExactlyOnceWith('table');
  });

  it('CategoryNav: Space chooses a chip', () => {
    const onSelect = vi.fn();
    render(<CategoryNav categories={[{ id: 'all', name: 'All' }, { id: 'clothing', name: 'Clothing' }]} selectedId="all" onSelect={onSelect} />);
    space('category-nav-clothing');
    expect(onSelect).toHaveBeenCalledExactlyOnceWith('clothing');
  });

  it('CartFoot: Space on a menu item runs it and closes the menu', () => {
    const onNote = vi.fn();
    render(<CartFoot total={{ amount: 3125, currency: 'EUR' }} onCheckout={() => {}} actions={[{ label: 'Add note', onPress: onNote }]} />);
    fireEvent.click(screen.getByTestId('cart-foot-more'));
    fireEvent.keyDown(screen.getByRole('menuitem', { name: 'Add note' }), { key: ' ' });
    expect(onNote).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('cart-foot-menu')).toBeNull();
  });

  it('CustomerPicker: Space on Guest picks null', () => {
    const onSelect = vi.fn();
    render(<CustomerPicker search={vi.fn()} selected={{ id: 'alice', name: 'Alice', email: 'alice@test.com' }} onSelect={onSelect} online={false} withGuest />);
    space('customer-picker-option-guest');
    expect(onSelect).toHaveBeenCalledExactlyOnceWith(null);
  });
});

// #2077 review S1: these set the role through accessibilityRole, which react-native-web also renders as a div.
describe('Space presses each accessibilityRole site', () => {
  const openSale = (id: string, current: boolean) => ({ id, itemCount: 1, totalMinor: 100, paidMinor: 0, balanceDueMinor: 100, current });

  it('OpenSaleTabs: Space selects an open-sale tab', () => {
    const onSelect = vi.fn();
    render(<OpenSaleTabs sales={[openSale('a', false), openSale('b', true)]} currency="EUR" onSelect={onSelect} onNew={vi.fn()} />);
    space('open-sale-tab-a');
    expect(onSelect).toHaveBeenCalledExactlyOnceWith('a');
  });

  it('OpenSaleTabs: Space on the New order tab starts a new sale', () => {
    const onNew = vi.fn();
    render(<OpenSaleTabs sales={[openSale('a', true)]} currency="EUR" onSelect={vi.fn()} onNew={onNew} />);
    space('new-sale-tab');
    expect(onNew).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['Amount Includes Tax', { pricesIncludeTax: false }],
    ['No tax', { lineTax: { none: true, classes: false } }],
  ] as const)('ChargeForm: Space flips the %s switch', (name, props) => {
    render(<ChargeForm currency="EUR" kind="fee" {...props} onApply={() => null} onClose={() => {}} />);
    const toggle = () => screen.getByRole('switch', { name });
    expect(toggle().getAttribute('aria-checked')).toBe('false');
    fireEvent.keyDown(toggle(), { key: ' ' });
    expect(toggle().getAttribute('aria-checked')).toBe('true');
  });

  it('ChargeForm: Space flips the Virtual switch', () => {
    render(<ChargeForm currency="EUR" kind="custom" virtual onApply={() => null} onClose={() => {}} />);
    fireEvent.click(screen.getByTestId('charge-form-add-virtual'));
    expect(screen.getByTestId('charge-form-virtual').getAttribute('aria-checked')).toBe('true');
    space('charge-form-virtual');
    expect(screen.getByTestId('charge-form-virtual').getAttribute('aria-checked')).toBe('false');
  });

  it('StoreSettingsChoiceScreen: Space checks a choice option', () => {
    render(<StoreSettingsChoiceScreen choices={{ countries: ['de', 'fr'] }} onSubmit={vi.fn()} />);
    expect(screen.getByRole('radio', { name: 'Germany' }).getAttribute('aria-checked')).toBe('false');
    fireEvent.keyDown(screen.getByRole('radio', { name: 'Germany' }), { key: ' ' });
    expect(screen.getByRole('radio', { name: 'Germany' }).getAttribute('aria-checked')).toBe('true');
  });

  const filters: SalesFilters = { preset: 'today', range: { from: '2026-11-11', to: '2026-11-11' }, compare: 'previous',
    status: 'done', cashierId: null, registerId: null };

  it('SalesHero: Space chooses a compare option', () => {
    const onFiltersChange = vi.fn();
    const figures = salesFigures({ orders: [], range: filters.range, timezone: 'UTC' });
    render(<><SalesHero figures={figures} filters={filters} onFiltersChange={onFiltersChange} currency="EUR" /><PortalHost /></>);
    fireEvent.click(screen.getByTestId('hero-compare'));
    space('hero-compare-week');
    expect(onFiltersChange).toHaveBeenCalledExactlyOnceWith({ ...filters, compare: 'week' });
    expect(screen.queryByTestId('hero-compare-menu')).toBeNull();
  });

  it('SalesFiltersBar: Space chooses a filter option and closes the list', () => {
    const onFiltersChange = vi.fn();
    render(<><SalesFiltersBar filters={filters} onFiltersChange={onFiltersChange} timezone="UTC" now={() => new Date('2026-11-11T12:00:00Z')}
      statusOptions={[{ value: 'done', label: 'Completed' }, { value: 'all', label: 'Every status' }]} cashierOptions={[]} registerOptions={[]} /><PortalHost /></>);
    fireEvent.click(screen.getByTestId('sales-filter-status'));
    space('sales-filter-status-option-all');
    expect(onFiltersChange).toHaveBeenCalledExactlyOnceWith({ ...filters, status: 'all' });
    expect(screen.queryByTestId('sales-filter-status-option-all')).toBeNull();
  });
});
