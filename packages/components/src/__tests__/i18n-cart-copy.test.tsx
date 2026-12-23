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
import { CartNoteRow } from '../cart/cart-note-row';
import { CartTotal } from '../cart/cart-total';
import { I18nProvider, useT } from '../i18n';
import catalogue from '../i18n/locales/en/components.json';
import { Cart } from '../sale/cart';
import { CartBar } from '../sale/cart-bar';
import { DiscountChips, DiscountForm, parseDiscount } from '../sale/discount-form';
import { limitPrice } from '../sale/entry-limits';
import { LinePopover } from '../sale/line-popover';
import { OrderNoteSheet, type OrderNoteSheetProps } from '../sale/order-note-sheet';
import { parsePrice, PriceForm } from '../sale/price-form';
import { saleErrorText } from '../sale/sale-error-text';
import { ChargeForm } from '../sale/charge-form';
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
  'pos_cart.demoted_other_register_one': '{count} sale from another register moved to Parked',
  'pos_cart.demoted_other_register_other': '{count} sales from another register moved to Parked',
  'pos_cart.demoted_other_session_one': '{count} sale from another session moved to Parked',
  'pos_cart.demoted_other_session_other': '{count} sales from another session moved to Parked',
  'pos_cart.demoted_card_payment_one': '{count} sale with a card payment to check moved to Parked',
  'pos_cart.demoted_card_payment_other': '{count} sales with a card payment to check moved to Parked',
  'pos_cart.demoted_unfinished_one': '{count} unfinished sale moved to Parked',
  'pos_cart.demoted_unfinished_other': '{count} unfinished sales moved to Parked',
  'pos_cart.demoted_open': 'Open Parked',
  'pos_cart.demoted_dismiss': 'Dismiss',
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
  'pos_cart.total_actions_amount': '{name}, {amount}, actions',
  'pos_cart.total_actions': '{name}, actions',
  'pos_cart.add_customer_note': 'Add customer note',
  'pos_cart.add_label': 'Add {label}',
  // Slice 5c, the Order details sheet: reused keys, v2's keys and English, then the new keys.
  'common.close': 'Close', 'common.remove': 'Remove', 'common.cancel': 'Cancel',
  'pos_cart.tax_exempt_hint': 'Removes all tax from this order, including fees and shipping.',
  'common.custom_field': 'Custom field', 'common.custom_fields': 'Custom fields',
  'common.hidden_fields': 'Hidden fields', 'common.hide': 'Hide', 'common.show': 'Show',
  'common.key': 'Key', 'common.value': 'Value',
  'pos_cart.custom_field_exists': 'This sale already has a custom field named "{key}".',
  'pos_cart.exemption_reason_required': 'Exemption reason (required)', 'pos_cart.exemption_reason': 'Exemption reason',
  'pos_cart.certificate_number_optional': 'Certificate number (optional)',
  'pos_cart.exemption_reason_not_sent': 'This store cannot receive the reason yet. It stays on this till only.',
  'pos_cart.fields_count_one': '{count} field', 'pos_cart.fields_count_other': '{count} fields',
  'pos_cart.hide_hidden_fields': 'Hide hidden fields', 'pos_cart.show_hidden_fields': 'Show hidden fields',
  'pos_cart.custom_fields_read_only': "Custom fields can't change once payment has started.",
  'pos_cart.new_field_key': 'New field key', 'pos_cart.new_field_value': 'New field value',
  'common.add': 'Add',
  // Slice 5e, the price and discount forms: reused keys (price_for and cancel are above), v2's key and English, then the new keys.
  'common.apply': 'Apply', 'pos_cart.discount_percent': 'Discount ({percent}%)',
  'pos_cart.enter_price': 'Enter a price.', 'pos_cart.enter_number': 'Enter a number.', 'pos_cart.enter_price_min': 'Enter a price of 0 or more.',
  'pos_cart.max_decimals': 'Use at most {digits} decimal places.', 'pos_cart.whole_amount': 'Use a whole amount.',
  'pos_cart.number_too_large': 'That number is too large. Nothing was changed.',
  'pos_cart.enter_discount': 'Enter a discount.', 'pos_cart.enter_discount_min': 'Enter a discount above 0.',
  'pos_cart.percentage_max': 'A percentage can be at most 100.', 'pos_cart.price_value': 'Price value',
  'pos_cart.reason_optional': 'Reason (optional)', 'pos_cart.discount_value': 'Discount value', 'pos_cart.discount_kind': 'Discount kind',
  'pos_cart.remove_discount': 'Remove discount {label}', 'pos_cart.line_action': '{action} {name}',
  // Slice 5f, the charge form: edit_2, add_charge, shipping and cancel are above; v2's keys and English, then the new keys.
  'pos_cart.fee': 'Fee', 'common.product': 'Product', 'pos_cart.add_miscellaneous_product': 'Add custom item',
  'pos_cart.fee_amount_negative': 'A fee cannot be negative. Use Add Discount instead.',
  'pos_cart.discount_amount_invalid': 'Enter an amount greater than zero',
  'pos_cart.add_fee_lower': 'Add fee', 'pos_cart.add_shipping_lower': 'Add shipping', 'pos_cart.custom_item': 'Custom item',
  'pos_cart.amount_unit': 'Amount unit', 'pos_cart.no_tax': 'No tax',
  'pos_cart.shipping_tax_note': "Shipping is taxed at the store's shipping tax class.", 'pos_cart.tax_class': 'Tax class',
  'pos_cart.no_class': 'No class',
};

const src = join(dirname(fileURLToPath(import.meta.url)), '..');
const FILES = [
  'sale/cart-bar.tsx',
  'sale/cart.tsx',
  'sale/line-popover.tsx',
  'sale/quantity-keypad.tsx',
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
  '`Regular price ${', ', actions', '`Add ${',
  // Slice 5e: #2131 item 4, the popover action label.
  '`${action.label} ${',
];
const quoted = (words: string[]) => words.flatMap((word) => [`>${word}<`, `'${word}'`, `"${word}"`, `\`${word}\``]);
const PATTERNS = [...quoted(WORDS), ...LITERALS];
// Slice 5c: checked against the Order details sheet only, so these words never scan the cart files above.
const NOTE_FILE = 'sale/order-note-sheet.tsx';
const NOTE_PATTERNS = [
  ...quoted(['Hand over', 'Status', 'Cashier', 'Store', 'Register']), '>These decide where',
  ...quoted(['Order details', 'Close', 'Tax exempt', 'Custom field', 'Custom fields', 'Remove', 'Hidden fields', 'Hide', 'Show', 'Key', 'Value',
    'Cancel', 'Add', 'Add custom field']),
  ...quoted(['Customer note']), '>Hidden fields ', '`Add ${', '`Remove ${', "'Exemption reason", '>Certificate number', '"Certificate number', '>Removes all tax',
  '>This store cannot', '>Custom fields can', "'1 field'", 'fields`', "'Hide hidden fields'", "'Show hidden fields'",
  '"New field key"', '"New field value"', '`This sale already',
];
// Slice 5e: the price and discount forms, on their own: parsePrice and parseDiscount still return their English, so only the JSX and a11y sites.
const FORM_FILES = ['sale/price-form.tsx', 'sale/discount-form.tsx', 'sale/charge-form.tsx'];
const FORM_PATTERNS = ['"Price value"', '"Reason (optional)"', '"Discount value"', '"Discount kind"', '`Discount (${', '`Price for ${',
  '`Remove discount ${', '>Apply<', '>Cancel<',
  // Slice 5f: the charge form.
  '`Edit ${', ...quoted(['Add charge', 'Add fee', 'Add shipping', 'Add custom item', 'Fee', 'Shipping', 'Product', 'Custom item',
    'Amount unit', 'No tax', 'Tax class', 'No class']), 'A fee cannot be negative', 'Enter an amount greater than zero', '>Shipping is taxed at'];

/** The patterns left in `source` once its block comments (JSX `{/* … *\/}` too) and line comments are gone. A line comment
 * counts only at line start or after whitespace, so `https://` and `'a//b'` stay; a `/*` inside a string is still stripped
 * lexically, up to the next `*\/`, and none of the scanned files has one. */
function literalsIn(source: string, patterns: string[] = PATTERNS): string[] {
  const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '$1');
  return patterns.filter((pattern) => code.includes(pattern));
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
    'pos_cart.total_actions_amount': 'Actions pour {name}, {amount}',
    'pos_cart.total_actions': 'Actions pour {name}',
    'pos_cart.add_customer_note': 'Ajouter une note client',
    'pos_cart.edit_note': 'Modifier la note : {note}',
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

  it('the Order details sheet keeps no hard-coded literal', () => {
    expect(literalsIn(readFileSync(join(src, NOTE_FILE), 'utf8'), NOTE_PATTERNS)).toEqual([]);
  });

  it('the price and discount forms keep no hard-coded literal', () => {
    const left = FORM_FILES.flatMap((file) => literalsIn(readFileSync(join(src, file), 'utf8'), FORM_PATTERNS).map((literal) => `${file}: ${literal}`));
    expect(left).toEqual([]);
  });

  it('the Order details guard catches the Hidden fields row before its nested count (#2131 item 7)', () => {
    expect(literalsIn('<Text>Hidden fields <Text>', NOTE_PATTERNS)).toEqual(['>Hidden fields ']);
  });

  it('the guard catches a word in any quoting, and skips comments', () => {
    expect(literalsIn("<Text>{'Cash'}</Text>")).toEqual(["'Cash'"]);
    expect(literalsIn('<Text>{"Done"}</Text>')).toEqual(['"Done"']);
    expect(literalsIn('<Text>{`Total`}</Text>')).toEqual(['`Total`']);
    expect(literalsIn('<Text>Cancel</Text>')).toEqual(['>Cancel<']);
    expect(literalsIn("// {'Cash'}\n")).toEqual([]);
    expect(literalsIn("/* a */ <Text>{'Cash'}</Text> /* b */")).toEqual(["'Cash'"]);
    expect(literalsIn("const u = 'a//b'; <Text>{'Cash'}</Text>")).toEqual(["'Cash'"]);
    expect(literalsIn("const a = 1; // the {'Cash'} button\n{/* >Cash< */}\n/* `Apply` */")).toEqual([]);
  });
});

describe('a French catalogue reaches each cart component', () => {
  it('CartNoteRow', () => {
    render(french(<CartNoteRow text="Cadeau" onPress={vi.fn()} />));
    expect(screen.getByRole('button', { name: 'Modifier la note : Cadeau' })).toBeTruthy();
  });

  it('ChargeForm remove buttons', () => {
    render(french(<ChargeForm currency="EUR" kind="custom" virtual downloadable onApply={vi.fn(() => null)} onClose={vi.fn()} />));
    fireEvent.click(screen.getByTestId('charge-form-add-virtual'));
    fireEvent.click(screen.getByTestId('charge-form-add-downloadable'));
    expect(screen.getByTestId('charge-form-remove-virtual').getAttribute('aria-label')).toBe('Retirer Virtual');
    expect(screen.getByTestId('charge-form-remove-downloadable').getAttribute('aria-label')).toBe('Retirer Downloadable');
  });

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
    expect(screen.getByRole('button', { name: 'Actions pour Bag' })).toBeTruthy();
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
    render(french(<CartLineStrip name="Bag" amount="€1.20" onEdit={vi.fn()} onRemove={vi.fn()}>
      {(wrapTotal) => <View>{wrapTotal(<Text>€1.20</Text>)}</View>}</CartLineStrip>));
    await act(async () => {});
    expect(screen.getByRole('button', { name: 'Actions pour Bag, €1.20' })).toBeTruthy();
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

  it('CartLineStrip: the Total button', async () => {
    render(<CartLineStrip name="Bag" onEdit={vi.fn()} onRemove={vi.fn()}>
      {(wrapTotal) => <View>{wrapTotal(<Text>€1.20</Text>)}</View>}</CartLineStrip>);
    await act(async () => {});
    expect(screen.getByRole('button', { name: 'Bag, actions' })).toBeTruthy();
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

  it('CartNoteInput: an off-type label={null} reads Add customer note', () => {
    render(<CartNoteInput value="" onChangeText={() => {}} label={null as unknown as string} />);
    expect(screen.getByText('Add customer note')).toBeTruthy();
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

// Slice 5c: the Order details sheet, each site in French, then the same sites in English byte for byte.
const noteFr = { fr: {
  'pos_cart.order_details': 'Détails de la commande', 'common.close': 'Fermer', 'common.customer_note': 'Note client',
  'pos_cart.hand_over': 'Transfert', 'pos_cart.hand_over_hint': 'Ces champs décident où la commande attend.',
  'common.status': 'Statut', 'common.cashier': 'Caissier', 'common.store': 'Magasin', 'register.register': 'Caisse',
  'pos_cart.add_customer_note': 'Ajouter une note client', 'pos_cart.add_label': 'Ajouter : {label}',
  'common.tax_exempt': 'Exonération de taxe', 'pos_cart.tax_exempt_hint': 'Retire toutes les taxes de la commande.',
  'pos_cart.exemption_reason_required': 'Motif (obligatoire)', 'pos_cart.exemption_reason': 'Motif',
  'pos_cart.certificate_number_optional': 'N° de certificat (facultatif)', 'pos_cart.exemption_reason_not_sent': 'Reste sur cette caisse.',
  'common.custom_field': 'Champ personnalisé', 'common.custom_fields': 'Champs personnalisés',
  'common.remove': 'Supprimer', 'common.remove_2': 'Supprimer le champ {name}',
  'common.hidden_fields': 'Champs masqués', 'pos_cart.fields_count_one': '{count} champ', 'pos_cart.fields_count_other': '{count} champs',
  'common.show': 'Afficher', 'common.hide': 'Masquer', 'pos_cart.show_hidden_fields': 'Afficher les champs masqués',
  'pos_cart.hide_hidden_fields': 'Masquer les champs masqués', 'pos_cart.custom_fields_read_only': 'Lecture seule après le paiement.',
  'pos_cart.new_field_key': 'Clé du nouveau champ',
  'pos_cart.new_field_value': 'Valeur du nouveau champ', 'common.key': 'Clé', 'common.value': 'Valeur', 'common.cancel': 'Annuler',
  'common.add': 'Ajouter', 'pos_cart.custom_field_exists': 'Ce champ « {key} » existe déjà.',
} };
const FR = { title: 'Détails de la commande', close: 'Fermer', note: 'Note client', addNote: 'Ajouter une note client',
  handOver: 'Transfert', handOverHint: 'Ces champs décident où la commande attend.',
  status: 'Statut', cashier: 'Caissier', store: 'Magasin', register: 'Caisse',
  addGift: 'Ajouter : gift message', exempt: 'Exonération de taxe', hint: 'Retire toutes les taxes de la commande.',
  reasonRequired: 'Motif (obligatoire)', reason: 'Motif', certificate: 'N° de certificat (facultatif)', notSent: 'Reste sur cette caisse.',
  customFields: 'Champs personnalisés', remove: 'Supprimer', removeGift: 'Supprimer le champ Gift', hidden: 'Champs masqués',
  one: '1 champ', two: '2 champs', show: 'Afficher', hide: 'Masquer', showName: 'Afficher les champs masqués',
  hideName: 'Masquer les champs masqués', readOnly: 'Lecture seule après le paiement.', field: 'Champ personnalisé',
  newKey: 'Clé du nouveau champ', newValue: 'Valeur du nouveau champ', key: 'Clé', value: 'Valeur', cancel: 'Annuler', add: 'Ajouter',
  exists: 'Ce champ « Gift » existe déjà.' };
const EN: typeof FR = { title: 'Order details', close: 'Close', note: 'Customer note', addNote: 'Add customer note',
  handOver: 'Hand over', handOverHint: 'These decide where the order waits.',
  status: 'Status', cashier: 'Cashier', store: 'Store', register: 'Register',
  addGift: 'Add gift message', exempt: 'Tax exempt', hint: 'Removes all tax from this order, including fees and shipping.',
  reasonRequired: 'Exemption reason (required)', reason: 'Exemption reason', certificate: 'Certificate number (optional)',
  notSent: 'This store cannot receive the reason yet. It stays on this till only.', customFields: 'Custom fields', remove: 'Remove',
  removeGift: 'Remove Gift', hidden: 'Hidden fields', one: '1 field', two: '2 fields', show: 'Show', hide: 'Hide',
  showName: 'Show hidden fields', hideName: 'Hide hidden fields', readOnly: "Custom fields can't change once payment has started.",
  field: 'Custom field', newKey: 'New field key', newValue: 'New field value', key: 'Key', value: 'Value', cancel: 'Cancel',
  add: 'Add', exists: 'This sale already has a custom field named "Gift".' };
const LOCALES: Array<[string, (node: ReactNode) => ReactNode, typeof FR]> = [
  ['in French', (node) => <I18nProvider locale="fr" resources={noteFr}>{node}</I18nProvider>, FR],
  ['in English without a provider', (node) => node, EN],
];
const reason = (required: boolean) => ({ required, text: '', certificateId: '', onChange: vi.fn(), notSent: true });
const fields = [{ key: 'Gift', value: 'Yes' }, { key: '_a', value: '1' }, { key: '_b', value: '2' }];

describe.each(LOCALES)('OrderNoteSheet %s', (_, wrap, c) => {
  const sheet = (props: Partial<OrderNoteSheetProps>) =>
    wrap(<><OrderNoteSheet value="" onChangeText={vi.fn()} onOpenChange={vi.fn()} {...props} /><PortalHost /></>);
  const taxExempt = { checked: true, onCheckedChange: vi.fn() };

  it('the Hand over band', { timeout: 20_000 }, () => {
    render(sheet({ handOver: { status: 'S', cashier: 'C', store: 'M', register: 'R' } }));
    expect(screen.getByTestId('order-hand-over-title').textContent).toBe(c.handOver);
    expect(screen.getByTestId('order-hand-over-hint').textContent).toBe(c.handOverHint);
    for (const field of ['status', 'cashier', 'store', 'register'] as const) {
      expect(screen.getByTestId(`order-hand-over-${field}-label`).textContent).toBe(c[field]);
    }
  });

  it('the title, Close, the note, Tax exempt and the reason fields', { timeout: 20_000 }, () => {
    const { rerender } = render(sheet({ taxExempt, taxExemptReason: reason(true) }));
    expect(screen.getByText(c.title)).toBeTruthy();
    expect(screen.getByTestId('order-note-close').textContent).toBe(c.close);
    expect(screen.getByText(c.note)).toBeTruthy();
    expect(screen.getByRole<HTMLTextAreaElement>('textbox', { name: c.note }).placeholder).toBe(c.addNote);
    expect(screen.getByText(c.exempt)).toBeTruthy();
    expect(screen.getByRole('switch', { name: c.exempt })).toBeTruthy();
    expect(screen.getByText(c.hint)).toBeTruthy();
    expect(screen.getByText(c.reasonRequired)).toBeTruthy();
    expect(screen.getByRole('textbox', { name: c.reasonRequired })).toBeTruthy();
    expect(screen.getByText(c.certificate)).toBeTruthy();
    expect(screen.getByRole('textbox', { name: c.certificate })).toBeTruthy();
    expect(screen.getByTestId('order-tax-exempt-reason-not-sent').textContent).toBe(c.notSent);
    // #2131 item 6: the accessible name comes from aria-labelledby, so read the accessibilityLabel prop (what VoiceOver reads) directly.
    const ariaLabel = (testID: string) => screen.getByTestId(testID).getAttribute('aria-label');
    expect(ariaLabel('order-note-input')).toBe(c.note);
    expect(ariaLabel('order-tax-exempt-switch')).toBe(c.exempt);
    expect(ariaLabel('order-tax-exempt-reason-input')).toBe(c.reasonRequired);
    expect(ariaLabel('order-tax-exempt-certificate-input')).toBe(c.certificate);
    rerender(sheet({ taxExempt, taxExemptReason: reason(false), label: 'Gift message', onPrint: vi.fn() }));
    expect(screen.getByText(c.reason)).toBeTruthy();
    expect(screen.getByRole('textbox', { name: c.reason })).toBeTruthy();
    expect(ariaLabel('order-tax-exempt-reason-input')).toBe(c.reason);
    expect(ariaLabel('order-note-input')).toBe('Gift message');
    expect(screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Gift message' }).placeholder).toBe(c.addGift);
    expect(within(screen.getByTestId('order-note-footer')).getByTestId('order-note-close').textContent).toBe(c.close);
  });

  it('custom fields: Remove, Hidden fields, Show and Hide, the draft, the duplicate key and read-only', { timeout: 20_000 }, () => {
    const { rerender } = render(sheet({ customFields: { entries: fields.slice(0, 2), onSet: vi.fn(() => true) } }));
    expect(screen.getByText(c.customFields)).toBeTruthy();
    expect(screen.getByRole('button', { name: c.removeGift }).textContent).toBe(c.remove);
    expect(screen.getByTestId('order-hidden-fields-label').textContent).toBe(c.hidden);
    expect(screen.getByTestId('order-hidden-fields-count').textContent).toBe(c.one);
    expect(screen.getByRole('button', { name: c.showName }).textContent).toBe(c.show);
    fireEvent.click(screen.getByTestId('order-hidden-fields-toggle'));
    expect(screen.getByRole('button', { name: c.hideName }).textContent).toBe(c.hide);
    expect(screen.getByRole('button', { name: c.field })).toBe(screen.getByTestId('order-custom-field-add'));
    expect(screen.getByTestId('order-custom-field-add').textContent).toBe(c.field);
    fireEvent.click(screen.getByTestId('order-custom-field-add'));
    expect(screen.getByRole<HTMLInputElement>('textbox', { name: c.newKey }).placeholder).toBe(c.key);
    expect(screen.getByRole<HTMLInputElement>('textbox', { name: c.newValue }).placeholder).toBe(c.value);
    expect(screen.getByTestId('order-custom-field-new-cancel').textContent).toBe(c.cancel);
    expect(screen.getByTestId('order-custom-field-new-save').textContent).toBe(c.add);
    fireEvent.change(screen.getByRole('textbox', { name: c.newKey }), { target: { value: ' Gift ' } });
    fireEvent.click(screen.getByTestId('order-custom-field-new-save'));
    expect(screen.getByTestId('order-custom-field-new-error').textContent).toBe(c.exists);
    rerender(sheet({ customFields: { entries: fields, onSet: vi.fn(() => true), readOnly: true } }));
    expect(screen.getByTestId('order-hidden-fields-count').textContent).toBe(c.two);
    expect(screen.getByTestId('order-custom-fields-read-only').textContent).toBe(c.readOnly);
  });
});

// Slice 5e: the price and discount forms and their parse errors, each site in French, then in English byte for byte.
const formsFr = { fr: {
  'pos_cart.enter_price': 'Saisissez un prix.', 'pos_cart.enter_number': 'Saisissez un nombre.',
  'pos_cart.enter_price_min': 'Saisissez un prix de 0 ou plus.', 'pos_cart.max_decimals': 'Au plus {digits} décimales.',
  'pos_cart.number_too_large': 'Ce nombre est trop grand. Rien n’a été modifié.',
  'pos_cart.whole_amount': 'Saisissez un montant entier.', 'pos_cart.enter_discount': 'Saisissez une remise.',
  'pos_cart.enter_discount_min': 'Saisissez une remise supérieure à 0.', 'pos_cart.percentage_max': 'Un pourcentage vaut au plus 100.',
  'pos_cart.price_for': 'Prix de {name}', 'pos_cart.price_value': 'Valeur du prix', 'pos_cart.reason_optional': 'Motif (facultatif)',
  'pos_cart.discount_percent': 'Remise ({percent} %)', 'pos_cart.discount_value': 'Valeur de la remise',
  'pos_cart.discount_kind': 'Type de remise', 'pos_cart.remove_discount': 'Retirer la remise {label}',
  'pos_cart.line_action': '{name} : {action}', 'pos_cart.edit_price_of': 'Modifier le prix de {name}',
  'common.apply': 'Appliquer', 'common.cancel': 'Annuler',
  // Slice 5f, the charge form.
  'common.edit_2': '{name} : modifier', 'pos_cart.add_charge': 'Ajouter une charge', 'pos_cart.add_fee_lower': 'Ajouter des frais',
  'pos_cart.add_shipping_lower': 'Ajouter la livraison', 'pos_cart.add_miscellaneous_product': 'Ajouter un article libre',
  'pos_cart.fee': 'Frais', 'common.shipping': 'Livraison', 'common.product': 'Produit', 'pos_cart.custom_item': 'Article libre',
  'pos_cart.amount_unit': 'Unité du montant', 'pos_cart.no_tax': 'Sans taxe',
  'pos_cart.shipping_tax_note': 'La livraison est taxée selon la classe de taxe de livraison de la boutique.',
  'pos_cart.tax_class': 'Classe de taxe', 'pos_cart.no_class': 'Sans classe',
  'pos_cart.fee_amount_negative': 'Des frais ne peuvent pas être négatifs. Ajoutez plutôt une remise.',
  'pos_cart.discount_amount_invalid': 'Saisissez un montant supérieur à zéro',
} };
const inFrench = (node: ReactNode) => <I18nProvider locale="fr" resources={formsFr}>{node}</I18nProvider>;
const ErrorProbe = ({ error }: { error: string }) => <Text testID="error-probe">{saleErrorText(useT(), error)}</Text>;

// [English, what the parser returned for a real input, French]: pins that KEYS matches what parsePrice and parseDiscount return.
const PARSE_ERRORS: Array<[string, unknown, string]> = [
  ['Enter a price.', parsePrice('', 'USD'), 'Saisissez un prix.'],
  ['Enter a number.', parsePrice('abc', 'USD'), 'Saisissez un nombre.'],
  ['Enter a price of 0 or more.', parsePrice('-1', 'USD'), 'Saisissez un prix de 0 ou plus.'],
  ['Use at most 2 decimal places.', parsePrice('1.234', 'USD'), 'Au plus 2 décimales.'],
  ['Use a whole amount.', parsePrice('1.5', 'JPY'), 'Saisissez un montant entier.'],
  ['That number is too large. Nothing was changed.', limitPrice(parsePrice('9780201379624', 'USD'), '9780201379624', 'USD'),
    'Ce nombre est trop grand. Rien n’a été modifié.'],
  ['Enter a discount.', parseDiscount('percentage', '', 'USD'), 'Saisissez une remise.'],
  ['Enter a discount above 0.', parseDiscount('percentage', '0', 'USD'), 'Saisissez une remise supérieure à 0.'],
  ['A percentage can be at most 100.', parseDiscount('percentage', '101', 'USD'), 'Un pourcentage vaut au plus 100.'],
];

describe('parse errors read through the catalogue', () => {
  it.each(PARSE_ERRORS)('%s', (english, parsed, french) => {
    expect(parsed).toBe(english);
    const { unmount } = render(inFrench(<ErrorProbe error={english} />));
    expect(screen.getByTestId('error-probe').textContent).toBe(french);
    unmount();
    render(<ErrorProbe error={english} />);
    expect(screen.getByTestId('error-probe').textContent).toBe(english);
  });
});

const FORMS_FR = { title: 'Prix de Shirt', price: 'Valeur du prix', reason: 'Motif (facultatif)', apply: 'Appliquer', cancel: 'Annuler',
  quick: 'Remise (10 %)', enterPrice: 'Saisissez un prix.', discountValue: 'Valeur de la remise', discountKind: 'Type de remise',
  enterDiscount: 'Saisissez une remise.', remove: 'Retirer la remise 10%', trigger: 'Modifier le prix de Shirt', action: 'Shirt : Split' };
const FORMS_EN: typeof FORMS_FR = { title: 'Price for Shirt', price: 'Price value', reason: 'Reason (optional)', apply: 'Apply',
  cancel: 'Cancel', quick: 'Discount (10%)', enterPrice: 'Enter a price.', discountValue: 'Discount value', discountKind: 'Discount kind',
  enterDiscount: 'Enter a discount.', remove: 'Remove discount 10%', trigger: 'Edit price of Shirt', action: 'Split Shirt' };
const FORM_LOCALES: Array<[string, (node: ReactNode) => ReactNode, typeof FORMS_FR]> = [
  ['in French', inFrench, FORMS_FR],
  ['in English without a provider', (node) => node, FORMS_EN],
];

describe.each(FORM_LOCALES)('price and discount forms %s', (_, wrap, c) => {
  const ariaLabel = (testID: string) => screen.getByTestId(testID).getAttribute('aria-label');

  it('PriceForm: the title, the labels, the placeholder, a quick key, Apply, Cancel and the shown error', () => {
    render(wrap(<PriceForm lineName="Shirt" currency="EUR" currentMinor={1000} onApply={vi.fn(() => null)} onClose={vi.fn()} quickDiscounts={[10]} />));
    expect(screen.getByRole('group', { name: c.title })).toBeTruthy();
    expect(screen.getByText(c.title)).toBeTruthy();
    expect(ariaLabel('price-input')).toBe(c.price);
    expect(ariaLabel('price-reason')).toBe(c.reason);
    expect(screen.getByTestId<HTMLInputElement>('price-reason').placeholder).toBe(c.reason);
    expect(ariaLabel('price-discount-10')).toBe(c.quick);
    expect(screen.getByTestId('price-apply').textContent).toBe(c.apply);
    expect(screen.getByTestId('price-cancel').textContent).toBe(c.cancel);
    fireEvent.click(screen.getByTestId('price-apply'));
    expect(screen.getByTestId('price-error').textContent).toBe(c.enterPrice);
  });

  it('DiscountForm: Discount value, Discount kind and the shown error', () => {
    render(wrap(<><DiscountForm layout="dialog" currency="EUR" onApply={vi.fn(() => null)} onClose={vi.fn()} onApplyCoupon={vi.fn()} /><PortalHost /></>));
    expect(ariaLabel('discount-amount-input')).toBe(c.discountValue);
    expect(screen.getByLabelText(c.discountKind)).toBeTruthy();
    fireEvent.click(screen.getByTestId('add-discount-submit'));
    expect(screen.getByRole('alert').textContent).toBe(c.enterDiscount);
  });

  it('DiscountChips: the remove label', () => {
    render(wrap(<DiscountChips discounts={[{ id: 'd1', type: 'percentage', value: 10, amountMinor: 100 }]} currency="EUR" onRemove={vi.fn()} />));
    expect(screen.getByRole('button', { name: c.remove })).toBeTruthy();
  });

  it("LinePopover: an action's accessibility label (#2131 item 4)", () => {
    render(wrap(<><LinePopover kind="price" lineName="Shirt" currency="EUR" value={1000} onApply={vi.fn(() => null)}
      actions={[{ id: 'split', label: 'Split', onPress: vi.fn() }]} /><PortalHost /></>));
    fireEvent.click(screen.getByRole('button', { name: c.trigger }));
    expect(ariaLabel('price-popover-action-split')).toBe(c.action);
    expect(screen.getByTestId('price-popover-action-split').textContent).toBe('Split');
  });
});

// Slice 5f: the charge form, each site in French, then in English byte for byte. ADR-102 D3: a blank name is translated when
// applied, in the current locale; a typed or stored name is sent as it is.
const CHARGE_FR = { charge: 'Ajouter une charge', fee: 'Ajouter des frais', shipping: 'Ajouter la livraison', custom: 'Ajouter un article libre',
  edit: 'Bag : modifier', kinds: ['Frais', 'Livraison', 'Article libre'], unit: 'Unité du montant', noTax: 'Sans taxe',
  note: 'La livraison est taxée selon la classe de taxe de livraison de la boutique.', taxClass: 'Classe de taxe', noClass: 'Sans classe',
  cancel: 'Annuler', negative: 'Des frais ne peuvent pas être négatifs. Ajoutez plutôt une remise.', zero: 'Saisissez un montant supérieur à zéro',
  names: { fee: 'Frais', shipping: 'Livraison', custom: 'Produit' } };
const CHARGE_EN: typeof CHARGE_FR = { charge: 'Add charge', fee: 'Add fee', shipping: 'Add shipping', custom: 'Add custom item',
  edit: 'Edit Bag', kinds: ['Fee', 'Shipping', 'Custom item'], unit: 'Amount unit', noTax: 'No tax',
  note: "Shipping is taxed at the store's shipping tax class.", taxClass: 'Tax class', noClass: 'No class', cancel: 'Cancel',
  negative: 'A fee cannot be negative. Use Add Discount instead.', zero: 'Enter an amount greater than zero',
  names: { fee: 'Fee', shipping: 'Shipping', custom: 'Product' } };
const CHARGE_LOCALES: Array<[string, (node: ReactNode) => ReactNode, typeof CHARGE_FR]> = [
  ['in French', inFrench, CHARGE_FR],
  ['in English without a provider', (node) => node, CHARGE_EN],
];
const KINDS = ['fee', 'shipping', 'custom'] as const;
const typeIn = (name: string, value: string) => fireEvent.change(screen.getByRole('textbox', { name }), { target: { value } });

describe.each(CHARGE_LOCALES)('charge form %s', (_, wrap, c) => {
  const onApply = vi.fn((_charge: { name: string }) => null);
  const sentName = () => onApply.mock.lastCall?.[0].name;
  afterEach(() => onApply.mockClear());

  it.each([[undefined, 'charge'], ['fee', 'fee'], ['shipping', 'shipping'], ['custom', 'custom']] as const)('the title, kind %s', (kind, title) => {
    render(wrap(<ChargeForm currency="EUR" kind={kind} onApply={onApply} onClose={vi.fn()} />));
    expect(screen.getByTestId('charge-form').getAttribute('aria-label')).toBe(c[title]);
    expect(screen.getByText(c[title])).toBeTruthy();
  });

  it('the edit title, the kind toggles, Cancel and the Amount unit group', () => {
    const { unmount } = render(wrap(<ChargeForm currency="EUR" initial={{ name: 'Bag', amountMinor: 100 }} onApply={onApply} onClose={vi.fn()} />));
    expect(screen.getByTestId('charge-form').getAttribute('aria-label')).toBe(c.edit);
    expect(screen.getByText(c.edit)).toBeTruthy();
    expect(screen.getAllByRole('button').slice(0, 3).map((button) => button.textContent)).toEqual(c.kinds);
    expect(screen.getByRole('button', { name: c.cancel }).textContent).toBe(c.cancel);
    unmount();
    render(wrap(<ChargeForm currency="EUR" kind="fee" allowPercent onApply={onApply} onClose={vi.fn()} />));
    expect(screen.getByTestId('charge-form-unit-percent').parentElement?.getAttribute('aria-label')).toBe(c.unit);
  });

  it('the No tax switch, the shipping-tax note, and the Tax class group with No class (store class labels stay data)', () => {
    const first = render(wrap(<ChargeForm currency="EUR" lineTax={{ none: true, classes: false }} onApply={onApply} onClose={vi.fn()} />));
    expect(screen.getByRole('switch').getAttribute('aria-label')).toBe(c.noTax);
    expect(screen.getByRole('switch').textContent).toBe(c.noTax);
    first.unmount();
    const second = render(wrap(<ChargeForm currency="EUR" kind="shipping" shippingTaxFromStore onApply={onApply} onClose={vi.fn()} />));
    expect(screen.getByText(c.note)).toBeTruthy();
    second.unmount();
    render(wrap(<ChargeForm currency="EUR" lineTax={{ none: false, classes: true }} taxClasses={[{ id: 'reduced', label: 'Reduced' }]}
      onApply={onApply} onClose={vi.fn()} />));
    const noClass = screen.getByRole('button', { name: c.noClass });
    expect(noClass.textContent).toBe(c.noClass);
    expect(noClass.parentElement?.getAttribute('aria-label')).toBe(c.taxClass);
    expect(screen.getByRole('button', { name: 'Reduced' })).toBeTruthy();
  });

  it.each([['-1', 'negative'], ['0', 'zero']] as const)('the fee refusal for %s', (amount, refusal) => {
    render(wrap(<ChargeForm currency="EUR" kind="fee" onApply={onApply} onClose={vi.fn()} />));
    typeIn('Amount', amount);
    fireEvent.click(screen.getByRole('button', { name: 'Add to Cart' }));
    expect(screen.getByRole('alert').textContent).toBe(c[refusal]);
    expect(onApply).not.toHaveBeenCalled();
  });

  it.each(KINDS)('D3: a blank %s name sends the default in the current locale', (kind) => {
    render(wrap(<ChargeForm currency="EUR" kind={kind} onApply={onApply} onClose={vi.fn()} />));
    typeIn('Amount', '1');
    fireEvent.click(screen.getByRole('button', { name: 'Add to Cart' }));
    expect(sentName()).toBe(c.names[kind]);
  });

  it('D3: a typed name is sent as typed, and a stored name is sent back untranslated', () => {
    const { unmount } = render(wrap(<ChargeForm currency="EUR" kind="fee" onApply={onApply} onClose={vi.fn()} />));
    typeIn('Fee Name', 'Sac');
    typeIn('Amount', '1');
    fireEvent.click(screen.getByRole('button', { name: 'Add to Cart' }));
    expect(sentName()).toBe('Sac');
    unmount();
    render(wrap(<ChargeForm currency="EUR" kind="fee" initial={{ name: 'Fee', amountMinor: 100 }} onApply={onApply} onClose={vi.fn()} />));
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(sentName()).toBe('Fee');
  });
});
