import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { Text, View } from 'react-native';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { formatMoney } from '@tallyui/core';
import { PortalHost } from '@tallyui/primitives';
import { CartLine } from '../cart/cart-line';
import { CartLineStrip } from '../cart/cart-line-strip';
import { CartNoteInput } from '../cart/cart-note-input';
import { CartTotal } from '../cart/cart-total';
import { I18nProvider } from '../i18n';
import catalogue from '../i18n/locales/en/components.json';
import { Cart } from '../sale/cart';
import { CartBar } from '../sale/cart-bar';
import { LinePopover } from '../sale/line-popover';
import { blue, pricing, SaleHarness, sale, traits } from './sale-harness';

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
  // Slice 3b: v2's own key and English, then the new keys.
  'pos_cart.empty_cart_hint': 'Tap a product to start a sale',
  'pos_cart.tax_rate_label': 'Tax {rate}%',
  'pos_cart.decrease_line': 'Decrease {name}',
  'pos_cart.increase_line': 'Increase {name}',
  'pos_cart.discount_on': 'Discount on {name}',
  'pos_cart.edit_quantity_of': 'Edit quantity of {name}',
  'pos_cart.edit_price_of': 'Edit price of {name}',
  'pos_cart.regular_price_amount': 'Regular price {amount}',
  'pos_cart.edit_total_of': 'Edit total of {name}',
  'pos_cart.add_customer_note': 'Add customer note',
  'pos_cart.add_label': 'Add {label}',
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
  'cart/cart-line.tsx',
];

// Bare words, caught in any quoting: `>W<` as JSX text, `{'W'}`, `{"W"}` and `{`W`}`.
const WORDS = ['Order discount', 'Add charge', 'Cash', 'Remove', 'Edit', 'Done', 'Apply', 'Cancel', 'Total'];
const LITERALS = [
  "'Cart is empty'", "'Tax exempt'", "'Total Tax'", "'Order details'", "'Card terminal'",
  '"One fewer"', '"One more"', '"Remove"', 'label="Subtotal"', 'label="Discount"', 'label="Fees"',
  'label="Shipping"', "'Including tax'", "'Excluding tax'", "'Customer note'", '`Edit ${', "'Price' : 'Quantity'",
  "label: 'Discount'", "label: 'Price'", "label: 'Remove'", "label: 'Order details'",
  '`Remove ${', "'Order discount'", '"Order discount"',
  // Slice 3b.
  "'Tap a product to start a sale'", '`Tax ${', '`Decrease ${', '`Increase ${', '`Discount on ${', '`Edit ${kind}',
  '`Regular price ${', '`Edit total of ${', '`Add ${',
];
const PATTERNS = [...WORDS.flatMap((word) => [`>${word}<`, `'${word}'`, `"${word}"`, `\`${word}\``]), ...LITERALS];

/** The patterns left in `source` once its block comments (JSX `{/* … *\/}` too) and line comments are gone. */
function literalsIn(source: string): string[] {
  const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
  return PATTERNS.filter((pattern) => code.includes(pattern));
}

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
    'pos_cart.empty_cart_hint': 'Touchez un produit pour commencer une vente',
    'pos_cart.tax_rate_label': 'Taxe {rate} %',
    'pos_cart.decrease_line': 'Diminuer {name}',
    'pos_cart.increase_line': 'Augmenter {name}',
    'pos_cart.discount_on': 'Remise sur {name}',
    'pos_cart.edit_quantity_of': 'Modifier la quantité de {name}',
    'pos_cart.edit_price_of': 'Modifier le prix de {name}',
    'pos_cart.regular_price_amount': 'Prix normal : {amount}',
    'pos_cart.edit_total_of': 'Modifier le total de {name}',
    'pos_cart.add_customer_note': 'Ajouter une note client',
    'pos_cart.add_label': 'Ajouter : {label}',
  },
};
const eur = (amount: number) => ({ amount, currency: 'EUR' });
const at75 = { ...pricing, taxRatesPpm: { default: 75000 } };
const french = (children: ReactNode) => <I18nProvider locale="fr" resources={fr}>{children}</I18nProvider>;

describe('cart copy catalogue', () => {
  it.each(Object.entries(TABLE))('%s reads %j in English', (key, english) => {
    expect((catalogue as Record<string, string>)[key]).toBe(english);
  });

  it('no in-scope file keeps a hard-coded literal', () => {
    const left = FILES.flatMap((file) => literalsIn(readFileSync(join(src, file), 'utf8')).map((literal) => `${file}: ${literal}`));
    expect(left).toEqual([]);
  });

  it('the guard catches a word in any quoting, and skips comments', () => {
    expect(literalsIn("<Text>{'Cash'}</Text>")).toEqual(["'Cash'"]);
    expect(literalsIn('<Text>{"Done"}</Text>')).toEqual(['"Done"']);
    expect(literalsIn('<Text>{`Total`}</Text>')).toEqual(['`Total`']);
    expect(literalsIn('<Text>Cancel</Text>')).toEqual(['>Cancel<']);
    expect(literalsIn('// Cash\n')).toEqual([]);
    expect(literalsIn("const a = 1; // the {'Cash'} button\n{/* >Cash< */}\n/* `Apply` */")).toEqual([]);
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
    fireEvent.click(screen.getByText('Ajouter une note client'));
    expect(screen.getByPlaceholderText('Note client')).toBeDefined();
    expect(screen.getByLabelText('Note client')).toBeDefined();
  });

  it('CartNoteInput with a label keeps the label', () => {
    render(french(<CartNoteInput value="" onChangeText={() => {}} label="Note" />));
    fireEvent.click(screen.getByText('Ajouter : note'));
    expect(screen.getByPlaceholderText('Note')).toBeDefined();
    expect(screen.getByLabelText('Note')).toBeDefined();
  });

  it('LinePopover', () => {
    render(french(<><LinePopover kind="quantity" lineName="Shirt" currency="EUR" value={2} onApply={vi.fn(() => null)} commit="close" /><PortalHost /></>));
    fireEvent.click(screen.getByRole('button', { name: 'Modifier la quantité de Shirt' }));
    const dialog = screen.getByRole('dialog', { name: 'Quantité pour Shirt' });
    expect(within(dialog).getByRole('button', { name: 'Un de moins' })).toBeTruthy();
    expect(within(dialog).getByRole('button', { name: 'Un de plus' })).toBeTruthy();
    expect(within(dialog).getByRole('button', { name: 'Terminé' })).toBeTruthy();
  });

  it('Cart, empty: the hint, unless emptyText is given', () => {
    const { unmount } = render(french(<SaleHarness>{(sale) => <Cart sale={sale} />}</SaleHarness>));
    expect(screen.getByTestId('cart-empty-text').textContent).toBe('Touchez un produit pour commencer une vente');
    unmount();
    render(french(<SaleHarness>{(sale) => <Cart sale={sale} emptyText="Scannez un article" />}</SaleHarness>));
    expect(screen.getByTestId('cart-empty-text').textContent).toBe('Scannez un article');
  });

  it('Cart, itemized tax: the rate row, unless taxLabel is given', () => {
    const { unmount } = render(french(<SaleHarness settings={at75}>{(sale) => <Cart sale={sale} />}</SaleHarness>));
    act(() => sale.add(blue, traits));
    expect(within(screen.getByTestId('cart-total-tax-0')).getByText('Taxe 7.5 %')).toBeTruthy();
    unmount();
    render(french(<SaleHarness settings={at75}>{(sale) => <Cart sale={sale} taxLabel={(ratePpm) => `TVA ${ratePpm}`} />}</SaleHarness>));
    act(() => sale.add(blue, traits));
    expect(within(screen.getByTestId('cart-total-tax-0')).getByText('TVA 75000')).toBeTruthy();
    expect(screen.queryByText('Taxe 7.5 %')).toBeNull();
  });

  it('Cart, inline editor: decrease, increase and the discount form title', () => {
    render(french(<SaleHarness>{(sale) => <Cart sale={sale} lineEditor="inline" />}</SaleHarness>));
    act(() => sale.add(blue, traits));
    expect(screen.getByRole('button', { name: 'Diminuer Shirt' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Augmenter Shirt' })).toBeTruthy();
    fireEvent.click(screen.getByText('Discount'));
    expect(screen.getByRole('group', { name: 'Remise sur Shirt' })).toBeTruthy();
  });

  it('LinePopover: each trigger, and the regular price', () => {
    const { unmount } = render(french(<LinePopover kind="quantity" lineName="Shirt" currency="EUR" value={2} onApply={vi.fn(() => null)} />));
    expect(screen.getByRole('button', { name: 'Modifier la quantité de Shirt' })).toBeTruthy();
    unmount();
    render(french(<><LinePopover kind="price" lineName="Shirt" currency="EUR" value={1000} regularValue={1250} onApply={vi.fn(() => null)} /><PortalHost /></>));
    fireEvent.click(screen.getByRole('button', { name: 'Modifier le prix de Shirt' }));
    expect(within(screen.getByRole('dialog')).getByLabelText(`Prix normal : ${formatMoney(eur(1250))}`)).toBeTruthy();
  });

  it('CartLine: the regular price', () => {
    render(french(<CartLine name="Bottle" quantity={1} unitPrice={eur(1500)} regularUnitPrice={eur(2300)} lineTotal={eur(1500)} locale="en" />));
    expect(screen.getByLabelText('Prix normal : €23.00').textContent).toBe('€23.00');
  });

  it('CartLineStrip: the Total button', async () => {
    render(french(<CartLineStrip name="Bag" onEdit={vi.fn()} onRemove={vi.fn()}>
      {(wrapTotal) => <View>{wrapTotal(<Text>€1.20</Text>)}</View>}</CartLineStrip>));
    await act(async () => {});
    expect(screen.getByRole('button', { name: 'Modifier le total de Bag' })).toBeTruthy();
  });

  it('CartNoteInput: a lower-cased label, and addLabel over both defaults', () => {
    const { unmount } = render(french(<CartNoteInput value="" onChangeText={() => {}} label="Order note" />));
    expect(screen.getByText('Ajouter : order note')).toBeTruthy();
    unmount();
    render(french(<CartNoteInput value="" onChangeText={() => {}} label="Notiz" addLabel="Notiz hinzufügen" />));
    expect(screen.getByText('Notiz hinzufügen')).toBeTruthy();
    expect(screen.queryByText(/^Ajouter/)).toBeNull();
  });
});

describe('cart English is unchanged without a provider', () => {
  it('Cart: the empty hint, a 7.5% tax row, the inline buttons and the discount title', () => {
    const { unmount } = render(<SaleHarness>{(sale) => <Cart sale={sale} />}</SaleHarness>);
    expect(screen.getByTestId('cart-empty-text').textContent).toBe('Tap a product to start a sale');
    unmount();
    render(<SaleHarness settings={at75}>{(sale) => <Cart sale={sale} />}</SaleHarness>);
    act(() => sale.add(blue, traits));
    expect(within(screen.getByTestId('cart-total-tax-0')).getByText('Tax 7.5%')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Decrease Shirt' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Increase Shirt' })).toBeTruthy();
    fireEvent.click(screen.getByText('Discount'));
    expect(screen.getByRole('group', { name: 'Discount on Shirt' })).toBeTruthy();
  });

  it('LinePopover: the triggers and the regular price; CartLine: the regular price', () => {
    const { unmount } = render(<LinePopover kind="quantity" lineName="Shirt" currency="EUR" value={2} onApply={vi.fn(() => null)} />);
    expect(screen.getByRole('button', { name: 'Edit quantity of Shirt' })).toBeTruthy();
    unmount();
    const popover = render(<><LinePopover kind="price" lineName="Shirt" currency="EUR" value={1000} regularValue={1250} onApply={vi.fn(() => null)} /><PortalHost /></>);
    fireEvent.click(screen.getByRole('button', { name: 'Edit price of Shirt' }));
    expect(within(screen.getByRole('dialog')).getByLabelText(`Regular price ${formatMoney(eur(1250))}`)).toBeTruthy();
    popover.unmount();
    render(<CartLine name="Bottle" quantity={1} unitPrice={eur(1500)} regularUnitPrice={eur(2300)} lineTotal={eur(1500)} locale="en" />);
    expect(screen.getByLabelText('Regular price €23.00')).toBeTruthy();
  });

  it('CartLineStrip: Edit total of', async () => {
    render(<CartLineStrip name="Bag" onEdit={vi.fn()} onRemove={vi.fn()}>
      {(wrapTotal) => <View>{wrapTotal(<Text>€1.20</Text>)}</View>}</CartLineStrip>);
    await act(async () => {});
    expect(screen.getByRole('button', { name: 'Edit total of Bag' })).toBeTruthy();
  });

  it('CartNoteInput: Add customer note, Add order note, and addLabel', () => {
    const { unmount } = render(<CartNoteInput value="" onChangeText={() => {}} />);
    expect(screen.getByText('Add customer note')).toBeTruthy();
    unmount();
    const labelled = render(<CartNoteInput value="" onChangeText={() => {}} label="Order note" />);
    expect(screen.getByText('Add order note')).toBeTruthy();
    labelled.unmount();
    render(<CartNoteInput value="" onChangeText={() => {}} addLabel="Notiz hinzufügen" />);
    expect(screen.getByText('Notiz hinzufügen')).toBeTruthy();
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
