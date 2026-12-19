import type { ReactNode } from 'react';
import { describe, it, expect, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { Text, View } from 'react-native';
import { CartChargeLine } from '../cart/cart-charge-line';
import { CartLine } from '../cart/cart-line';
import { I18nProvider } from '../i18n';
import { renderedClassName, renderedProp } from './fiber';

const eur = (amount: number) => ({ amount, currency: 'EUR' });

describe('CartLine', () => {
  it('renders the quantity, name, unit price and line total in their columns', () => {
    const { container } = render(<CartLine name="Coffee" quantity={2} unitPrice={eur(850)} lineTotal={eur(1700)} locale="en" />);
    expect(container.textContent).toBe('2Coffee€8.50€17.00');
    expect(screen.getByTestId('cart-line-price')).toBeDefined();
  });

  it('LN1: draws the name in regular weight, as v2', () => {
    render(<CartLine name="Coffee" quantity={1} unitPrice={eur(850)} lineTotal={eur(850)} locale="en" />);
    const classes = renderedClassName(screen.getByText('Coffee'))?.split(' ');
    expect(classes).toContain('text-base');
    expect(classes).not.toContain('text-sm');
    expect(classes).not.toContain('font-medium');
  });

  it('uses body text for the name and amounts while keeping the SKU, attributes and quantity smaller', () => {
    render(<CartLine name="Shirt" sku="SHIRT" attributes={{ Size: 'M' }} quantity={2} locale="en"
      unitPrice={eur(850)} regularUnitPrice={eur(1000)} lineSubtotal={eur(1700)} lineTotal={eur(1500)}
      columns={{ name: { sku: true }, regularPrice: { show: true }, subtotal: { show: true }, sku: { show: true } }} />);
    const struck = screen.getByLabelText('Regular price €10.00');
    for (const cell of [
      screen.getByText('Shirt'), screen.getByText('€8.50'), struck,
      screen.getByTestId('cart-line-regular-price'), screen.getByTestId('cart-line-subtotal'), screen.getByText('€15.00'),
    ]) {
      const classes = renderedClassName(cell)?.split(' ');
      expect(classes).toContain('text-base');
      expect(classes).not.toContain('text-sm');
    }
    expect(renderedClassName(struck)).toContain('leading-tight');
    const skus = screen.getAllByText('SHIRT');
    expect(skus).toHaveLength(2);
    for (const sku of skus) expect(renderedClassName(sku)).toContain('text-sm');
    expect(renderedClassName(screen.getByText('Size: M'))).toContain('text-xs');
    expect(renderedClassName(screen.getByTestId('cart-line-quantity-value'))).toContain('text-sm');
  });

  it('without a slot, the quantity clips to one line inside its cell', () => {
    render(<CartLine name="Coffee" quantity={1234567890123} unitPrice={eur(850)} lineTotal={eur(1049382706604550)} locale="en" />);
    const value = screen.getByTestId('cart-line-quantity-value');
    expect(renderedProp(value, 'numberOfLines', { skipHost: true })).toBe(1);
    expect(renderedClassName(value)).toContain('max-w-11');
    expect(screen.getByTestId('cart-line-quantity')).toBeDefined();
  });

  it('in the picker, the plain-text quantity is not capped at 44 px', () => {
    render(<CartLine picking name="Coffee" quantity={1234567890123} unitPrice={eur(850)} lineTotal={eur(1049382706604550)} locale="en" />);
    const value = screen.getByTestId('cart-line-quantity-value');
    expect(renderedClassName(value)).not.toContain('max-w-11');
    expect(renderedProp(value, 'numberOfLines', { skipHost: true })).toBe(1);
  });

  it('joins attributes on one line under the name', () => {
    render(<CartLine name="Shirt" attributes={{ Size: 'M', Colour: 'Red' }} quantity={1}
      unitPrice={eur(850)} lineTotal={eur(850)} locale="en" />);
    expect(screen.getByText('Size: M · Colour: Red')).toBeDefined();
  });

  it('reads the attribute pair from the catalogue', () => {
    render(<I18nProvider locale="fr" resources={{ fr: { 'common.attribute_value': '{name} = {value}' } }}>
      <CartLine name="Shirt" attributes={{ Size: 'M', Colour: 'Red' }} quantity={1}
        unitPrice={eur(850)} lineTotal={eur(850)} locale="en" />
    </I18nProvider>);
    expect(screen.getByText('Size = M · Colour = Red')).toBeDefined();
  });

  it('joins attributes with the locale separator', () => {
    render(<I18nProvider locale="en" resources={{ en: { 'common.detail_separator': ' / ' } }}>
      <CartLine name="Shirt" attributes={{ Size: 'M', Colour: 'Red' }} quantity={1}
        unitPrice={eur(850)} lineTotal={eur(850)} locale="en" />
    </I18nProvider>);
    expect(screen.getByText('Size: M / Colour: Red')).toBeDefined();
  });

  it.each([undefined, {}])('a simple line shows no attributes (%s)', (attributes) => {
    const { container } = render(<CartLine name="Shirt" attributes={attributes} quantity={1}
      unitPrice={eur(850)} lineTotal={eur(850)} locale="en" />);
    expect(container.textContent).toBe('1Shirt€8.50€8.50');
  });

  it('strikes the regular price only when it is above the unit price', () => {
    const { rerender } = render(<CartLine name="Bottle" quantity={1} unitPrice={eur(1500)} regularUnitPrice={eur(2300)}
      lineTotal={eur(1500)} locale="en" />);
    const struck = screen.getByLabelText('Regular price €23.00');
    expect(struck.textContent).toBe('€23.00');
    expect(struck.style.textDecoration).toContain('line-through');
    for (const regular of [1500, 1200]) {
      rerender(<CartLine name="Bottle" quantity={1} unitPrice={eur(1500)} regularUnitPrice={eur(regular)} lineTotal={eur(1500)} locale="en" />);
      expect(screen.queryByLabelText(/^Regular price/)).toBeNull();
    }
  });

  it('keeps the struck regular price on one line', () => {
    render(<CartLine name="Bottle" quantity={1} unitPrice={eur(150000)} regularUnitPrice={eur(12345600)}
      lineTotal={eur(150000)} locale="en" />);
    const struck = screen.getByLabelText('Regular price €123,456.00');
    expect(getComputedStyle(struck).whiteSpace).toBe('nowrap');
  });

  it('keeps the Regular Price and Subtotal figures on one line', () => {
    render(<CartLine name="Bottle" quantity={1} unitPrice={eur(12345600)} regularUnitPrice={eur(12345600)}
      lineSubtotal={eur(12345600)} lineTotal={eur(12345600)} locale="en"
      columns={{ regularPrice: { show: true }, subtotal: { show: true } }} />);
    expect(getComputedStyle(screen.getByTestId('cart-line-regular-price')).whiteSpace).toBe('nowrap');
    expect(getComputedStyle(screen.getByTestId('cart-line-subtotal')).whiteSpace).toBe('nowrap');
  });

  it('hides the Price column when showPrice is false', () => {
    const { container } = render(<CartLine name="Bottle" quantity={1} unitPrice={eur(1500)} regularUnitPrice={eur(2300)}
      lineTotal={eur(1500)} showPrice={false} locale="en" />);
    expect(container.textContent).toBe('1Bottle€15.00');
  });

  it('displays the supplied total without recomputing it', () => {
    render(<CartLine name="Coffee" quantity={2} unitPrice={eur(850)} lineTotal={eur(1500)} locale="en" />);
    expect(screen.getByText('€15.00')).toBeDefined();
  });

  it('formats zero-digit currencies', () => {
    const { container } = render(<CartLine name="Coffee" quantity={1} unitPrice={{ amount: 850, currency: 'JPY' }}
      lineTotal={{ amount: 850, currency: 'JPY' }} locale="en" />);
    expect(container.textContent).toBe('1Coffee¥850¥850');
  });

  it('uses a dash for unknown currency', () => {
    const { container } = render(<CartLine name="Coffee" quantity={3} unitPrice={{ amount: 850, currency: 'XXX' }}
      lineTotal={{ amount: 2550, currency: 'XXX' }} />);
    expect(container.textContent).toBe('3Coffee——');
  });
});

describe('CartChargeLine', () => {
  it('uses body text for the name, price and total', () => {
    render(<CartChargeLine name="Delivery" price={eur(400)} total={eur(500)} locale="en" />);
    for (const cell of [screen.getByText('Delivery'), screen.getByTestId('cart-charge-price'), screen.getByTestId('cart-charge-total')]) {
      const classes = renderedClassName(cell)?.split(' ');
      expect(classes).toContain('text-base');
      expect(classes).not.toContain('text-sm');
    }
  });
});

describe('CartLine columns', () => {
  const line = { name: 'Coffee', unitPrice: eur(850), locale: 'en' };

  it('shows no image, SKU or Split with the default columns', () => {
    const { container } = render(<CartLine {...line} quantity={2} lineTotal={eur(1700)} sku="COF-1"
      imageUrl="https://img.test/coffee.png" onSplit={() => {}} />);
    expect(container.textContent).toBe('2Coffee€8.50€17.00');
    expect(screen.queryByTestId('cart-line-image')).toBeNull();
    expect(screen.queryByTestId('cart-line-sku')).toBeNull();
    expect(screen.queryByTestId('cart-line-split')).toBeNull();
  });

  it('shows the SKU under the name with name.sku, and nothing for an empty SKU', () => {
    const { rerender } = render(<CartLine {...line} quantity={1} lineTotal={eur(850)} sku="COF-1" columns={{ name: { sku: true } }} />);
    expect(screen.getByTestId('cart-line-sku').textContent).toBe('COF-1');
    rerender(<CartLine {...line} quantity={1} lineTotal={eur(850)} sku="" columns={{ name: { sku: true } }} />);
    expect(screen.queryByTestId('cart-line-sku')).toBeNull();
  });

  it('renders the image with image.show and a URL, and none without a URL', () => {
    const { rerender } = render(<CartLine {...line} quantity={1} lineTotal={eur(850)} imageUrl="https://img.test/coffee.png"
      columns={{ image: { show: true } }} />);
    expect(screen.getByTestId('cart-line-image')).toBeTruthy();
    rerender(<CartLine {...line} quantity={1} lineTotal={eur(850)} columns={{ image: { show: true } }} />);
    expect(screen.queryByTestId('cart-line-image')).toBeNull();
  });

  it('shows Split only with quantity.split, a quantity above 1 and onSplit, and calls onSplit', () => {
    const onSplit = vi.fn();
    const split = { quantity: { split: true } };
    const { rerender } = render(<CartLine {...line} quantity={3} lineTotal={eur(2550)} columns={split} onSplit={onSplit} />);
    fireEvent.click(screen.getByRole('button', { name: 'Split Coffee' }));
    expect(onSplit).toHaveBeenCalledTimes(1);
    rerender(<CartLine {...line} quantity={1} lineTotal={eur(850)} columns={split} onSplit={onSplit} />);
    expect(screen.queryByTestId('cart-line-split')).toBeNull();
    rerender(<CartLine {...line} quantity={3} lineTotal={eur(2550)} columns={split} />);
    expect(screen.queryByTestId('cart-line-split')).toBeNull();
    rerender(<CartLine {...line} quantity={3} lineTotal={eur(2550)} onSplit={onSplit} />);
    expect(screen.queryByTestId('cart-line-split')).toBeNull();
  });
});

describe('CartLine wrapTotal', () => {
  const line = { name: 'Coffee', quantity: 2, unitPrice: eur(850), lineTotal: eur(1700), locale: 'en' };
  const wrapTotal = (content: ReactNode) => <View testID="wrapped">{content}</View>;
  const wrapped = () => screen.getAllByTestId('wrapped').map((node) => node.textContent);

  it('L1: wraps the Total cell, or with Total hidden the last cell that holds no button of its own', () => {
    const { rerender } = render(<CartLine {...line} wrapTotal={wrapTotal} />);
    expect(wrapped()).toEqual(['€17.00']);
    rerender(<CartLine {...line} columns={{ total: { show: false } }} wrapTotal={wrapTotal} />);
    expect(wrapped()).toEqual(['€8.50']);
    // A price popover is a button of its own, so the Item cell takes the press.
    rerender(<CartLine {...line} columns={{ total: { show: false } }} priceSlot={<Text>slot</Text>} wrapTotal={wrapTotal} />);
    expect(wrapped()).toEqual(['Coffee']);
    // The quantity cell can hold the Split link and the quantity popover, so it is never the target.
    rerender(<CartLine {...line} columns={{ total: { show: false }, price: { show: false }, order: ['name', 'quantity'] }}
      quantitySlot={<Text>qty</Text>} wrapTotal={wrapTotal} />);
    expect(wrapped()).toEqual(['Coffee']);
  });
});
