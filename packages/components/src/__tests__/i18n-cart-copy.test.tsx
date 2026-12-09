import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { Text, View } from 'react-native';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PortalHost } from '@tallyui/primitives';
import { CartLineStrip } from '../cart/cart-line-strip';
import { CartNoteInput } from '../cart/cart-note-input';
import { CartTotal } from '../cart/cart-total';
import { I18nProvider } from '../i18n';
import catalogue from '../i18n/locales/en/components.json';
import { CartBar } from '../sale/cart-bar';
import { LinePopover } from '../sale/line-popover';
import { blue, SaleHarness, sale, traits } from './sale-harness';

// ADR-102 point 7, slice 3: the cart and line-editing copy is read through `t`, in the same English as before.
afterEach(() => cleanup());

const TABLE: Record<string, string> = {
  'common.tax_exempt': 'Tax exempt',
  'common.total_tax': 'Total Tax',
  'common.cash': 'Cash',
  'common.done': 'Done',
  'common.customer_note': 'Customer note',
  'common.subtotal': 'Subtotal',
  'common.shipping': 'Shipping',
  'common.including_tax': 'Including tax',
  'common.excluding_tax': 'Excluding tax',
  'pos_cart.remove_line': 'Remove',
  'pos_cart.edit_line': 'Edit',
  'pos_cart.order_details': 'Order details',
  'pos_cart.quantity_decrease': 'One fewer',
  'pos_cart.quantity_increase': 'One more',
  'pos_cart.fees': 'Fees',
  'pos_cart.cart_is_empty': 'Cart is empty',
  'pos_cart.items_count_one': '{count} item',
  'pos_cart.items_count_other': '{count} items',
  'pos_cart.open_cart': 'Open cart, {items}, {total}',
  'pos_cart.cart_items': 'Cart · {items}',
  'pos_cart.order_discount': 'Order discount',
  'pos_cart.add_charge': 'Add charge',
  'pos_cart.exempt_reason_in_details': 'Add the exemption reason in Order details before payment.',
  'pos_cart.exempt_reason_needed': 'Add the exemption reason before payment.',
  'pos_cart.card_terminal': 'Card terminal',
  'pos_cart.price_for': 'Price for {name}',
  'pos_cart.quantity_for': 'Quantity for {name}',
  'common.edit_2': 'Edit {name}',
  'common.remove_2': 'Remove {name}',
};

const src = join(dirname(fileURLToPath(import.meta.url)), '..');
const FILES = [
  'sale/cart-bar.tsx',
  'sale/cart.tsx',
  'sale/line-popover.tsx',
  'sale/line-record-editor.tsx',
  'cart/cart-line-strip.tsx',
  'cart/cart-note-input.tsx',
  'cart/cart-total.tsx',
];

const LITERALS = [
  "'Cart is empty'", "'Tax exempt'", "'Total Tax'", "'Order details'", "'Card terminal'",
  '>Order discount<', '>Add charge<', '>Cash<', '>Remove<', '>Edit<', '>Done<', '>Apply<', '>Cancel<', '>Total<',
  '"One fewer"', '"One more"', '"Remove"', 'label="Subtotal"', 'label="Discount"', 'label="Fees"',
  'label="Shipping"', "'Including tax'", "'Excluding tax'", "'Customer note'", '`Edit ${', "'Price' : 'Quantity'",
  "label: 'Discount'", "label: 'Price'", "label: 'Remove'", "label: 'Order details'",
  '`Remove ${', "'Order discount'", '"Order discount"',
];
// The popover trigger's label is not in this slice's table, so it stays English for now (spec: leave strings not in the table).
const NOT_THIS_SLICE = '`Edit ${kind} of ${lineName}`';

const fr = {
  fr: {
    'common.subtotal': 'Sous-total',
    'common.total': 'Montant total',
    'pos_cart.cart_is_empty': 'Le panier est vide',
    'pos_cart.items_count_one': '{count} article',
    'pos_cart.items_count_other': '{count} articles',
    'pos_cart.open_cart': 'Ouvrir le panier, {items}, {total}',
    'pos_cart.cart_items': 'Panier · {items}',
    'pos_cart.edit_line': 'Modifier',
    'common.edit_2': 'Modifier {name}',
    'common.remove_2': 'Retirer {name}',
    'pos_cart.remove_line': 'Retirer',
    'common.customer_note': 'Note client',
    'pos_cart.quantity_for': 'Quantité pour {name}',
    'pos_cart.quantity_decrease': 'Un de moins',
    'pos_cart.quantity_increase': 'Un de plus',
    'common.done': 'Terminé',
  },
};
const french = (children: ReactNode) => <I18nProvider locale="fr" resources={fr}>{children}</I18nProvider>;

describe('cart copy catalogue', () => {
  it.each(Object.entries(TABLE))('%s reads %j in English', (key, english) => {
    expect((catalogue as Record<string, string>)[key]).toBe(english);
  });

  it('no in-scope file keeps a hard-coded literal', () => {
    const left = FILES.flatMap((file) => {
      const text = readFileSync(join(src, file), 'utf8').replace(NOT_THIS_SLICE, '');
      return LITERALS.filter((literal) => text.includes(literal)).map((literal) => `${file}: ${literal}`);
    });
    expect(left).toEqual([]);
  });
});

describe('a French catalogue reaches each cart component', () => {
  it('CartTotal', () => {
    render(french(<CartTotal subtotal={{ amount: 3000, currency: 'EUR' }} total={{ amount: 3451, currency: 'EUR' }} locale="en" />));
    expect(screen.getByText('Sous-total')).toBeDefined();
    expect(screen.getByText('Montant total')).toBeDefined();
    expect(screen.queryByText('Subtotal')).toBeNull();
  });

  it('CartBar, empty', () => {
    render(french(<SaleHarness>{(sale) => <CartBar sale={sale} onOpen={vi.fn()} />}</SaleHarness>));
    expect(screen.getByRole('button', { name: 'Le panier est vide' })).toBeTruthy();
    expect(screen.getByText('Le panier est vide')).toBeTruthy();
  });

  it('CartBar, one line, in the singular', () => {
    render(french(<SaleHarness>{(sale) => <CartBar sale={sale} onOpen={vi.fn()} />}</SaleHarness>));
    act(() => sale.add(blue, traits));
    expect(screen.getByText('Panier · 1 article')).toBeTruthy();
  });

  it('CartBar, two lines, in the plural, with the total in the label', () => {
    render(french(<SaleHarness>{(sale) => <CartBar sale={sale} onOpen={vi.fn()} />}</SaleHarness>));
    act(() => { sale.add(blue, traits); sale.add(blue, traits); });
    expect(screen.getByRole('button', { name: 'Ouvrir le panier, 2 articles, €31.25' })).toBeTruthy();
    expect(screen.getByText('Panier · 2 articles')).toBeTruthy();
  });

  it('CartLineStrip', async () => {
    render(french(<CartLineStrip name="Bag" onEdit={vi.fn()} onRemove={vi.fn()}>
      {(wrapTotal) => <View>{wrapTotal(<Text>€1.20</Text>)}</View>}</CartLineStrip>));
    await act(async () => {});
    expect(screen.getByText('Modifier')).toBeTruthy();
    expect(screen.getByText('Retirer')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Modifier Bag', hidden: true })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Retirer Bag', hidden: true })).toBeTruthy();
  });

  it('CartNoteInput without a label', () => {
    render(french(<CartNoteInput value="" onChangeText={() => {}} />));
    fireEvent.click(screen.getByText('Add note client'));
    expect(screen.getByPlaceholderText('Note client')).toBeDefined();
    expect(screen.getByLabelText('Note client')).toBeDefined();
  });

  it('CartNoteInput with a label keeps the label', () => {
    render(french(<CartNoteInput value="" onChangeText={() => {}} label="Note" />));
    fireEvent.click(screen.getByText('Add note'));
    expect(screen.getByPlaceholderText('Note')).toBeDefined();
    expect(screen.getByLabelText('Note')).toBeDefined();
  });

  it('LinePopover', () => {
    render(french(<><LinePopover kind="quantity" lineName="Shirt" currency="EUR" value={2} onApply={vi.fn(() => null)} commit="close" /><PortalHost /></>));
    fireEvent.click(screen.getByRole('button', { name: 'Edit quantity of Shirt' }));
    const dialog = screen.getByRole('dialog', { name: 'Quantité pour Shirt' });
    expect(within(dialog).getByRole('button', { name: 'Un de moins' })).toBeTruthy();
    expect(within(dialog).getByRole('button', { name: 'Un de plus' })).toBeTruthy();
    expect(within(dialog).getByRole('button', { name: 'Terminé' })).toBeTruthy();
  });
});

describe('CartBar English is unchanged without a provider', () => {
  it('reads Cart is empty, Cart · 1 item and Cart · 2 items', () => {
    render(<SaleHarness>{(sale) => <CartBar sale={sale} onOpen={vi.fn()} />}</SaleHarness>);
    expect(screen.getByText('Cart is empty')).toBeTruthy();
    act(() => sale.add(blue, traits));
    expect(screen.getByText('Cart · 1 item')).toBeTruthy();
    act(() => sale.add(blue, traits));
    expect(screen.getByText('Cart · 2 items')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Open cart, 2 items, €31.25' })).toBeTruthy();
  });
});
