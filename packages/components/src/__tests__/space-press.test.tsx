import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { Pressable, Text, View } from 'react-native';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CartFoot } from '../cart';
import { CustomerPicker } from '../customer/customer-picker';
import { POSLayout } from '../layout/pos-layout';
import { spacePressProps } from '../lib/space-press';
import { CategoryNav } from '../product/category-nav';
import { ViewToggle } from '../product/view-toggle';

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
