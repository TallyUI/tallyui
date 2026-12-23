import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { formatMoney } from '@tallyui/core';
import { displayCart, type DisplayConfig, type DisplayPayment, type DisplayState, type ReceiptData } from '@tallyui/pos';
import { I18nProvider } from '../i18n';
import { CustomerDisplayScreen } from '../sale/customer-display-screen';

afterEach(cleanup);

const config: DisplayConfig = {
  contract: '1.0', display: { id: 'd1', name: 'Counter' },
  store: { id: 's1', name: 'Corner Shop', currency: 'USD', locale: 'en-US' },
  presentation_hints: {}, i18n: {}, idle: { afterCompleteMs: 8000 },
};
const receipt: ReceiptData = {
  schemaVersion: '1.4.0', software: { name: 'TallyUI', plugin_version: '', app_version: '', app_build: '', platform: '' },
  register: { id: '', name: '' }, fiscal: { document_type: 'sale', is_reprint: false, reprint_count: 0, qr_payload: '' },
  currency: 'USD', header: { storeName: 'Receipt Shop', orderNumber: '1', date: '' }, footer: {},
  lineItems: [], fees: [], shipping: [], discounts: [], orderDiscountMinor: 10, payments: [{ method: 'cash', amountMinor: 100 }],
  changeDueMinor: 0, rounding: { name: 'Cash rounding', amountMinor: 1 },
  totals: { taxInclusive: false, subtotalMinor: 300, discountMinor: 10, taxLines: [], taxMinor: 30, totalMinor: 321 },
};
const idle = { screen: 'idle', reason: 'no_cart' } as const;
const cart = { screen: 'cart', cart: displayCart(receipt) } as const;
const inclusive = { ...cart, cart: displayCart({ ...receipt, totals: { ...receipt.totals, taxInclusive: true } }) };
const fr = {
  'customer_display.welcome': 'Bienvenue',
  'customer_display.your_items': 'Vos articles',
  'customer_display.items_appear_here': 'Vos articles apparaîtront ici',
  'customer_display.subtotal': 'Sous-total',
  'customer_display.discount': 'Remise',
  'customer_display.total_tax': 'TVA',
  'customer_display.included_tax': 'TVA incluse',
  'customer_display.total': 'Montant total',
  'customer_display.paid_so_far': 'Déjà payé',
  'customer_display.present_card': 'Présentez votre carte',
  'customer_display.approved': 'Approuvé',
  'customer_display.declined': 'Refusé',
  'customer_display.try_another_card': 'Essayez une autre carte ou demandez de l’aide',
  'customer_display.paid_in_full': 'Payé intégralement',
  'customer_display.change': 'Monnaie rendue',
  'customer_display.thank_you': 'Merci',
  'customer_display.tendered': 'Montant remis',
  'customer_display.rounding': 'Arrondi',
  'customer_display.you_saved': 'Vous économisez',
};
const display = (view: DisplayState['view'], settings = config) => <CustomerDisplayScreen state={{ config: settings, view }} />;
const french = (view: DisplayState['view'], settings = config) =>
  <I18nProvider locale="fr" resources={{ fr }}>{display(view, settings)}</I18nProvider>;
const englishCart = ['Your items', 'Your items will appear here', 'Subtotal', 'Rounding', 'Discount', 'Tax', 'Total'];

it('X1: keeps the English idle and cart labels without a provider', () => {
  const { rerender } = render(display(idle));
  expect(screen.getByText('Welcome')).toBeTruthy();
  rerender(display(cart));
  for (const label of englishCart) expect(screen.getByText(label)).toBeTruthy();
  rerender(display(inclusive));
  expect(screen.getByText('Tax included')).toBeTruthy();
});

it('X2: translates idle, empty-cart and tax labels with the French catalogue', () => {
  const { rerender } = render(french(idle));
  expect(screen.getByText('Bienvenue')).toBeTruthy();
  expect(screen.queryByText('Welcome')).toBeNull();
  rerender(french(cart));
  for (const label of ['Vos articles', 'Vos articles apparaîtront ici', 'Sous-total', 'Arrondi', 'Remise', 'TVA', 'Montant total']) {
    expect(screen.getByText(label)).toBeTruthy();
  }
  for (const label of englishCart) expect(screen.queryByText(label)).toBeNull();
  rerender(french(inclusive));
  expect(screen.getByText('TVA incluse')).toBeTruthy();
  expect(screen.queryByText('Tax included')).toBeNull();
});

it.each<[DisplayPayment, string[]]>([
  [{ state: 'started' }, ['Présentez votre carte']],
  [{ state: 'approved', leg: { method: 'cash', amountMinor: 221, tenderedMinor: 300, changeMinor: 79 } },
    ['Approuvé', 'Montant remis', 'Monnaie rendue', 'Déjà payé']],
  [{ state: 'declined' }, ['Refusé', 'Essayez une autre carte ou demandez de l’aide']],
  [{ state: 'complete' }, ['Payé intégralement', 'Monnaie rendue', 'Merci']],
])('X3: translates payment labels for %j', (payment, labels) => {
  const paymentCart = payment.state === 'complete' ? displayCart({ ...receipt, changeDueMinor: 79 }) : cart.cart;
  render(french({ screen: 'payment', cart: paymentCart, payment }));
  const text = screen.getByTestId('customer-display-payment').textContent;
  for (const label of labels) expect(text).toContain(label);
});

it('X4: prefers store overrides to the French catalogue', () => {
  const settings = { ...config, i18n: { total: 'Gesamt', welcome: 'Hallo' } };
  const { rerender } = render(french(idle, settings));
  expect(screen.getByText('Hallo')).toBeTruthy();
  expect(screen.queryByText('Bienvenue')).toBeNull();
  rerender(french(cart, settings));
  expect(screen.getByText('Gesamt')).toBeTruthy();
  expect(screen.queryByText('Montant total')).toBeNull();
});

const frPair = { ...fr, 'customer_display.label_amount': '[{label}] {amount}' };
const money = (amount: number) => formatMoney({ amount, currency: 'USD' }, 'en-US')!;
const approved: DisplayState['view'] = { screen: 'payment', cart: cart.cart,
  payment: { state: 'approved', leg: { method: 'cash', amountMinor: 221, tenderedMinor: 300, changeMinor: 79 } } };
const paired = (view: DisplayState['view'], settings = config) =>
  <I18nProvider locale="fr" resources={{ fr: frPair }}>{display(view, settings)}</I18nProvider>;

it('X5: reads the label-amount order from the catalogue', () => {
  render(paired(approved));
  const text = screen.getByTestId('customer-display-payment').textContent;
  expect(text).toContain(`[Montant remis] ${money(300)}`);
  expect(text).toContain(`[Monnaie rendue] ${money(79)}`);
  expect(text).not.toContain('Montant remis $');

  cleanup();
  render(paired({ screen: 'payment', cart: displayCart({ ...receipt, refundDueMinor: 200 }), payment: { state: 'complete' } }));
  expect(screen.getByTestId('customer-display-payment').textContent).toContain(`[Refund due] ${money(200)}`);

  cleanup();
  render(paired({ screen: 'payment', cart: displayCart({ ...receipt, changeDueMinor: 79 }), payment: { state: 'complete' } }));
  expect(screen.getByTestId('customer-display-payment').textContent).toContain(`[Monnaie rendue] ${money(79)}`);
});

it('X6: store label overrides still fill the pattern', () => {
  const settings = { ...config, i18n: { tendered: 'Gegeben', change: 'Wechselgeld', refund_due: 'Erstattung' } };
  render(paired(approved, settings));
  const text = screen.getByTestId('customer-display-payment').textContent;
  expect(text).toContain(`[Gegeben] ${money(300)}`);
  expect(text).toContain(`[Wechselgeld] ${money(79)}`);

  cleanup();
  render(paired({ screen: 'payment', cart: displayCart({ ...receipt, refundDueMinor: 200 }), payment: { state: 'complete' } }, settings));
  expect(screen.getByTestId('customer-display-payment').textContent).toContain(`[Erstattung] ${money(200)}`);
});

it('X7: reads the item attribute pair from the catalogue', () => {
  const withLine: ReceiptData = { ...receipt, lineItems: [{ name: 'Tea', sku: '', quantity: 1, unitPriceMinor: 300,
    lineTotalMinor: 300, displayAmountMinor: 300, displayDiscounts: [], attributes: { Size: 'Large' } }] };
  render(<I18nProvider locale="fr" resources={{ fr: { ...fr, 'common.attribute_value': '{name} = {value}' } }}>
    {display({ screen: 'cart', cart: displayCart(withLine) })}
  </I18nProvider>);
  expect(screen.getByText('Size = Large')).toBeTruthy();
  cleanup();
  render(display({ screen: 'cart', cart: displayCart(withLine) }));
  expect(screen.getByText('Size: Large')).toBeTruthy();
});

it('X8: the paid-back lines of a completed sale read the pattern', () => {
  render(paired({ screen: 'payment', cart: displayCart({ ...receipt, paidBack: [{ method: 'cash', kind: 'cash_returned', amountMinor: 300 }] }), payment: { state: 'complete' } }));
  expect(screen.getByTestId('customer-display-paid-back-0').textContent).toBe(`[Cash returned] ${money(300)}`);
});

it('S8: the saving reads the catalogue label in the catalogue pattern', () => {
  const saved = displayCart({ ...receipt, totals: { ...receipt.totals, totalSavedMinor: 1500 } });
  render(paired({ screen: 'cart', cart: saved }));
  expect(screen.getByTestId('customer-display-saved').textContent).toBe(`[Vous économisez] ${money(1500)}`);
});
