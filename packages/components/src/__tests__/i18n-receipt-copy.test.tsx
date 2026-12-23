import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { Text } from 'react-native';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PortalHost } from '@tallyui/primitives';
import { formatMoney, type StoreOrder } from '@tallyui/core';
import { buildReceiptDataFromStoreOrder, type PosOrder, type ReceiptData } from '@tallyui/pos';
import { I18nProvider } from '../i18n';
import catalogue from '../i18n/locales/en/components.json';
import { Receipt } from '../sale/receipt';
import { ReceiptEmailForm, ReceiptSheet, type ReceiptSheetEmail, type ReceiptSheetProps } from '../sale/receipt-sheet';
import { blue, SaleHarness, sale, traits } from './sale-harness';

// ADR-102 point 7, slices 5a and 5b: the on-screen receipt's and the receipt sheet's copy is read through `t`, in the same English as before.
afterEach(() => cleanup());

const TABLE: Record<string, string> = {
  'pos_cart.tax_rate_label': 'Tax {rate}%',
  'common.tax_exempt': 'Tax exempt',
  'common.subtotal': 'Subtotal',
  'pos_cart.order_discount': 'Order discount',
  'common.total': 'Total',
  'pos_cart.card_terminal': 'Card terminal',
  'pos_checkout.change': 'Change',
  'customer_display.cash_returned': 'Cash returned',
  'customer_display.refund_owed': 'Refund owed to {method}',
  'customer_display.refund_owed_method_fallback': 'this payment method',
  'customer_display.refund_due': 'Refund due',
  // v2's own keys and English, then the new keys.
  'pos_checkout.new_sale': 'New sale',
  'receipt.print_again': 'Print again',
  'receipt.print_receipt': 'Print receipt',
  'receipt.tax_inclusive': 'incl. {label}',
  'receipt.order_ref': 'Order {reference}',
  'receipt.order_ref_draft': 'Order {reference} (draft)',
  'receipt.reprint_number': 'Reprint {number}',
  'receipt.cashier_line': 'Cashier: {name}',
  'receipt.register_line': 'Register: {name}',
  'receipt.customer_line': 'Customer: {name}',
  'receipt.discount_off': '{discount} off',
  'receipt.line_discounts': 'Line discounts',
  'receipt.cash_tendered': 'Cash tendered',
  'receipt.refund_not_confirmed': 'Refund not confirmed',
  // Slice 5b, the receipt sheet: reused keys, then v2's keys and English, then the new keys.
  'common.auto': 'Auto', 'common.close': 'Close', 'common.cancel': 'Cancel',
  'common.receipt': 'Receipt', 'print_sheet.template': 'Template', 'print_sheet.printer': 'Printer',
  'print_sheet.browser_dialog': 'Browser print dialog', 'receipt.select_template': 'Select template', 'receipt.select_printer': 'Select printer',
  'receipt.email_address': 'Email Address', 'receipt.save_email_to_billing_address': 'Save email to the customer',
  'receipt.email_offline_notice': 'This device can’t reach your store right now. The receipt will be emailed automatically when the connection returns.',
  'receipt.send_when_online': 'Send when online', 'receipt.send': 'Send', 'receipt.email_receipt': 'Email Receipt', 'receipt.download_pdf': 'Download PDF',
  'receipt.zoom_in': 'Zoom in', 'receipt.zoom_out': 'Zoom out',
  'receipt.auto_printer': 'Auto — {name}', 'receipt.send_failed': 'Could not send the receipt.', 'receipt.enter_email': 'Enter an email address.',
};

const FILES = ['sale/receipt.tsx', 'sale/receipt-sheet.tsx'];
const read = (file: string) => readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', file), 'utf8');

// Bare words, caught in any quoting: `>W<` as JSX text, `{'W'}`, `{"W"}` and `{`W`}`.
const WORDS = ['Tax exempt', 'Subtotal', 'Line discounts', 'Order discount', 'Total', 'Cash tendered', 'Card terminal', 'Change',
  'Cash returned', 'Refund due', 'Refund not confirmed', 'New sale', 'Print again', 'Print receipt',
  // Slice 5b. No form collides with code: AUTO is '__auto__' and testIDs such as receipt-printer-auto are lower case.
  'Receipt', 'Template', 'Printer', 'Browser print dialog', 'Select template', 'Select printer', 'Auto', 'Email Address',
  'Save email to the customer', 'Send when online', 'Send', 'Close', 'Email Receipt', 'Download PDF', 'Could not send the receipt.',
  'Enter an email address.'];
const LITERALS = ['`Tax ${', '`Order ${', '`Reprint ${', '`Refund owed to ${', "'incl. '", '>Cashier: ', '>Register: ', '>Customer: ', '} off`',
  '`incl. ${', '`Cashier: ${', '`Register: ${', '`Customer: ${', "'Refund owed to '", "'this payment method'",
  // The offline notice was JSX text, so its bare start is guarded too.
  '`Auto — ${', "'This device can", 'This device can’t'];
const PATTERNS = [...WORDS.flatMap((word) => [`>${word}<`, `'${word}'`, `"${word}"`, `\`${word}\``]), ...LITERALS];

/** The patterns left in `source` once its block comments (JSX `{/* … *\/}` too) and line comments are gone. */
function literalsIn(source: string): string[] {
  const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '$1')
    // Multi-line or padded JSX text (`<Text>\n  Close\n</Text>`) is matched as `>Close<`.
    .replace(/>\s+/g, '>').replace(/\s+</g, '<');
  return PATTERNS.filter((pattern) => code.includes(pattern));
}

const fr = {
  fr: {
    'pos_cart.tax_rate_label': 'Taxe {rate} %',
    'common.tax_exempt': 'Exonéré de taxe',
    'common.subtotal': 'Sous-total',
    'pos_cart.order_discount': 'Remise sur la commande',
    'common.total': 'Montant total',
    'pos_cart.card_terminal': 'Terminal de paiement',
    'pos_checkout.change': 'Monnaie rendue',
    'customer_display.cash_returned': 'Espèces rendues',
    'customer_display.refund_owed': 'Remboursement dû via {method}',
    'customer_display.refund_owed_method_fallback': 'ce moyen de paiement',
    'customer_display.refund_due': 'Remboursement à effectuer',
    'pos_checkout.new_sale': 'Nouvelle vente',
    'receipt.print_again': 'Réimprimer',
    'receipt.print_receipt': 'Imprimer le reçu',
    'receipt.tax_inclusive': 'TTC {label}',
    'receipt.order_ref': 'Commande {reference}',
    'receipt.order_ref_draft': 'Commande {reference} (brouillon)',
    'receipt.reprint_number': 'Réimpression n° {number}',
    'receipt.cashier_line': 'Caissier : {name}',
    'receipt.register_line': 'Caisse : {name}',
    'receipt.customer_line': 'Client : {name}',
    'receipt.discount_off': '{discount} de remise',
    'receipt.line_discounts': 'Remises sur les lignes',
    'receipt.cash_tendered': 'Espèces remises',
    'receipt.refund_not_confirmed': 'Remboursement non confirmé',
    'common.auto': 'Automatique', 'common.close': 'Fermer', 'common.receipt': 'Ticket', 'print_sheet.template': 'Modèle',
    'common.cancel': 'Annuler',
    'print_sheet.printer': 'Imprimante', 'print_sheet.browser_dialog': 'Dialogue d’impression du navigateur',
    'receipt.select_template': 'Choisir un modèle', 'receipt.select_printer': 'Choisir une imprimante', 'receipt.email_address': 'Adresse e-mail',
    'receipt.save_email_to_billing_address': 'Enregistrer l’e-mail sur le client', 'receipt.email_offline_notice': 'Hors ligne : envoi au retour du réseau.',
    'receipt.send_when_online': 'Envoyer une fois en ligne', 'receipt.send': 'Envoyer', 'receipt.email_receipt': 'Envoyer le reçu',
    'receipt.download_pdf': 'Télécharger le PDF', 'receipt.auto_printer': 'Auto — {name} (par défaut)',
    'receipt.zoom_in': 'Agrandir', 'receipt.zoom_out': 'Réduire',
    'receipt.send_failed': 'Échec de l’envoi du reçu.', 'receipt.enter_email': 'Saisissez une adresse e-mail.',
  },
};
const french = (children: ReactNode) => <I18nProvider locale="fr" resources={fr}>{children}</I18nProvider>;

// From receipt.test.tsx's prebuilt receipt, at a 7.5% rate.
const storeOrder: StoreOrder = {
  id: '136', reference: '136', status: 'completed', placedAt: '2026-10-06T04:54:03.000Z', currency: 'USD',
  pricesIncludeTax: false, customer: null,
  lines: [{ id: '20', name: 'Espresso', sku: 'COF-ESP', quantity: 3, subtotalMinor: 900, subtotalTaxMinor: 97, totalMinor: 800, taxMinor: 86 }],
  fees: [], shipping: [], coupons: [],
  taxLines: [{ label: 'CA State', ratePpm: 75000, amountMinor: 86 }],
  discountMinor: 100, discountTaxMinor: 11, taxMinor: 86, totalMinor: 886,
  payments: [{ method: 'pos_card', title: 'Card', kind: 'external', amountMinor: 886 }], refunds: [],
};
const base = buildReceiptDataFromStoreOrder(storeOrder, { storeName: 'Reprint Shop', register: 'register-1', registerName: 'Front till' });
const usd = (amount: number) => formatMoney({ amount, currency: 'USD' })!;
// Line discounts (100) and an order discount (50); cash and card payments with change; a cashier and a customer.
const full: ReceiptData = { ...base, orderDiscountMinor: 50, totals: { ...base.totals, discountMinor: 150 },
  header: { ...base.header, cashier: 'Bob', customer: 'Jane Smith' },
  payments: [{ method: 'cash', amountMinor: 900 }, { method: 'external', amountMinor: 886 }], changeDueMinor: 14 };
const paidBack: ReceiptData = { ...base, paidBack: [{ method: 'cash', kind: 'cash_returned', amountMinor: 100 },
  { method: 'external', kind: 'terminal_refund_owed', methodTitle: 'Carte', amountMinor: 200 },
  { method: 'external', kind: 'terminal_refund_owed', amountMinor: 300 }] };
const inclusive: ReceiptData = { ...base, totals: { ...base.totals, taxInclusive: true } };
const exempt: ReceiptData = { ...base, totals: { ...base.totals, taxExempt: true, taxInclusive: false, taxMinor: 0, totalMinor: 800,
  taxLines: [{ label: 'Tax 0%', ratePpm: 0, amountMinor: 0 }] } };
const posOrder = { id: '0192aaaa-bbbb-7ccc-8ddd-eeee12345678', createdAt: '2026-10-06T12:12:46.000Z',
  serverRefs: { displayId: '136', orderId: '136', totalMinor: 886 } } as PosOrder;
const none = () => {};
const pairs: ReceiptData = { ...base,
  header: { ...base.header, customerTaxIds: [{ type: 'eu_vat', value: 'FR123', label: 'VAT' }] },
  lineItems: [{ ...base.lineItems[0], attributes: { Size: 'L' } }],
};

/** A draft (an order without its posOrder) renders its order id's last 8 characters. */
function draft(wrap: (node: ReactNode) => ReactNode) {
  render(<SaleHarness>{() => null}</SaleHarness>);
  act(() => sale.add(blue, traits));
  render(wrap(<Receipt order={sale.order} store={{ name: 'Shop' }} cashier="Alex" registerId="register-1" newSale={none} />));
  return sale.order.id.slice(-8);
}

describe('receipt label-value separator', () => {
  const referenced: ReceiptData = { ...base, payments: [{ method: 'cash', amountMinor: 900, reference: 'TX-9' }] };

  it('the payment reference reads its order from the catalogue', () => {
    render(<I18nProvider locale="fr" resources={{ fr: { 'receipt.amount_reference': '{reference} — {amount}' } }}>
      <Receipt receipt={referenced} newSale={none} />
    </I18nProvider>);
    expect(screen.getByText(`TX-9 — ${usd(900)}`)).toBeTruthy();
  });

  it('the payment reference without a provider', () => {
    render(<Receipt receipt={referenced} newSale={none} />);
    expect(screen.getByText(`${usd(900)} · TX-9`)).toBeTruthy();
  });

  it('uses the English separator without a provider', () => {
    render(<Receipt receipt={pairs} newSale={none} />);
    expect(screen.getByTestId('receipt-customer-tax-id').textContent).toBe('VAT: FR123');
    expect(screen.getByText('Size: L')).toBeTruthy();
    expect(screen.getByLabelText(`Subtotal: ${usd(900)}`)).toBeTruthy();
  });

  it('uses the French separator for tax ids, attributes and row labels', () => {
    render(<I18nProvider locale="fr" resources={{ fr: { 'receipt.label_value': '{label} = {value}' } }}>
      <Receipt receipt={pairs} newSale={none} />
    </I18nProvider>);
    expect(screen.getByTestId('receipt-customer-tax-id').textContent).toBe('VAT = FR123');
    expect(screen.getByText('Size = L')).toBeTruthy();
    expect(screen.getByLabelText(`Subtotal = ${usd(900)}`)).toBeTruthy();
  });

  it('the quantity row reads its order from the catalogue', () => {
    const line = pairs.lineItems[0];
    render(<I18nProvider locale="fr" resources={{ fr: { 'receipt.quantity_price': '{price} x {quantity}' } }}>
      <Receipt receipt={pairs} newSale={none} />
    </I18nProvider>);
    expect(screen.getByText(`${usd(line.unitPriceMinor)} x ${line.quantity}`)).toBeTruthy();
  });

  it('the quantity row uses the English order without a provider', () => {
    const line = pairs.lineItems[0];
    render(<Receipt receipt={pairs} newSale={none} />);
    expect(screen.getByText(`${line.quantity} × ${usd(line.unitPriceMinor)}`)).toBeTruthy();
  });
});

describe('receipt copy catalogue', () => {
  it.each(Object.entries(TABLE))('%s reads %j in English', (key, english) => {
    expect((catalogue as Record<string, string>)[key]).toBe(english);
  });

  it.each(FILES)('%s keeps no hard-coded literal', (file) => {
    expect(literalsIn(read(file))).toEqual([]);
  });

  it('the guard catches a word in any quoting and each template start, and skips comments', () => {
    expect(literalsIn("<Text>{'Total'}</Text>")).toEqual(["'Total'"]);
    expect(literalsIn('<Text>{"Change"}</Text>')).toEqual(['"Change"']);
    expect(literalsIn('<Text>{`Subtotal`}</Text>')).toEqual(['`Subtotal`']);
    expect(literalsIn('<Text>Refund due</Text>')).toEqual(['>Refund due<']);
    expect(literalsIn('<Text>Cashier: {name}</Text>')).toEqual(['>Cashier: ']);
    expect(literalsIn('`${label} off`')).toEqual(['} off`']);
    expect(literalsIn("const a = 1; // the {'Total'} row\n{/* >Change< */}\n/* `New sale` */")).toEqual([]);
    expect(literalsIn("/* a */ <Text>{'Total'}</Text> /* b */")).toEqual(["'Total'"]);
    expect(literalsIn('<Text>{`Cashier: ${name}`}</Text>')).toEqual(['`Cashier: ${']);
    // `//` inside code (a template, a URL) is not a comment start, so what follows on the line is still scanned.
    expect(literalsIn("const u = `${a}//${b}`; <Text>{'Total'}</Text>")).toEqual(["'Total'"]);
    // JSX text on its own lines, or padded with spaces, is still caught.
    expect(literalsIn('<Text>\n  Close\n</Text>')).toEqual(['>Close<']);
    expect(literalsIn('<Text> Download PDF </Text>')).toEqual(['>Download PDF<']);
  });
});

describe('a French catalogue reaches each receipt site', () => {
  it('labels owed parts and unconfirmed refunds', () => {
    const refundsOwed = [{ method: 'card', amountMinor: 400 }];
    render(french(<Receipt receipt={{ ...base, refundsOwed, refundsUnconfirmedMinor: 600 }} actions={false} />));
    expect(screen.getByText('Remboursement dû via ce moyen de paiement')).toBeTruthy();
    expect(screen.getByText('Remboursement non confirmé')).toBeTruthy();
  });

  it('the header: order, reprint, register, cashier and customer lines', () => {
    render(french(<Receipt receipt={full} newSale={none} />));
    expect(screen.getByTestId('receipt-order').textContent).toBe('Commande 136');
    expect(screen.getByTestId('receipt-reprint').textContent).toBe('Réimpression n° 1');
    expect(screen.getByTestId('receipt-register').textContent).toBe('Caisse : Front till');
    expect(screen.getByText('Caissier : Bob')).toBeTruthy();
    expect(screen.getByText('Client : Jane Smith')).toBeTruthy();
  });

  it('the order line with a posOrder and for a draft', () => {
    const { unmount } = render(french(<Receipt receipt={base} posOrder={posOrder} newSale={none} />));
    expect(screen.getByTestId('receipt-order').textContent).toBe('Commande 12345678 · #136');
    unmount();
    const tail = draft(french);
    expect(screen.getByTestId('receipt-order').textContent).toBe(`Commande ${tail} (brouillon)`);
  });

  it('the line discount, totals, payments and change rows', () => {
    render(french(<Receipt receipt={full} newSale={none} />));
    expect(screen.getByLabelText(`Discount de remise: −${usd(100)}`)).toBeTruthy();
    expect(screen.getByLabelText(`Sous-total: ${usd(900)}`)).toBeTruthy();
    expect(screen.getByText('Remises sur les lignes')).toBeTruthy();
    expect(screen.getByText('Remise sur la commande')).toBeTruthy();
    expect(screen.getByText('Taxe 7.5 %')).toBeTruthy();
    expect(screen.getByText('Montant total')).toBeTruthy();
    expect(screen.getByText('Espèces remises')).toBeTruthy();
    expect(screen.getByText('Terminal de paiement')).toBeTruthy();
    expect(screen.getByText('Monnaie rendue')).toBeTruthy();
    expect(screen.queryByText('Subtotal')).toBeNull();
  });

  it('the inclusive and the exempt tax rows', () => {
    const { unmount } = render(french(<Receipt receipt={inclusive} actions={false} />));
    expect(screen.getByText('TTC Taxe 7.5 %')).toBeTruthy();
    unmount();
    render(french(<Receipt receipt={exempt} actions={false} />));
    expect(screen.getByText('Exonéré de taxe')).toBeTruthy();
  });

  it('cash returned, refund owed with and without a method name, and refund due', () => {
    const { unmount } = render(french(<Receipt receipt={paidBack} actions={false} />));
    expect(screen.getByTestId('receipt-paid-back-0').textContent).toBe(`Espèces rendues${usd(100)}`);
    expect(screen.getByTestId('receipt-paid-back-1').textContent).toBe(`Remboursement dû via Carte${usd(200)}`);
    expect(screen.getByTestId('receipt-paid-back-2').textContent).toBe(`Remboursement dû via ce moyen de paiement${usd(300)}`);
    unmount();
    render(french(<Receipt receipt={{ ...base, refundDueMinor: 800 }} actions={false} />));
    expect(screen.getByText('Remboursement à effectuer')).toBeTruthy();
  });

  it('the print and done buttons', () => {
    const { unmount } = render(french(<Receipt receipt={base} newSale={none} />));
    expect(screen.getByText('Imprimer le reçu')).toBeTruthy();
    expect(screen.getByText('Nouvelle vente')).toBeTruthy();
    unmount();
    render(french(<Receipt receipt={base} newSale={none} printed />));
    expect(screen.getByText('Réimprimer')).toBeTruthy();
  });

  it("a caller's taxLabel and doneLabel still win", () => {
    render(french(<Receipt receipt={base} newSale={none} taxLabel={(ratePpm) => `TVA ${ratePpm}`} doneLabel="Terminé" />));
    expect(screen.getByText('TVA 75000')).toBeTruthy();
    expect(screen.getByText('Terminé')).toBeTruthy();
    expect(screen.queryByText('Taxe 7.5 %')).toBeNull();
    expect(screen.queryByText('Nouvelle vente')).toBeNull();
  });
});

describe('receipt English is unchanged without a provider', () => {
  it('the header, rows, payments and buttons', () => {
    render(<Receipt receipt={full} newSale={none} />);
    expect(screen.getByTestId('receipt-order').textContent).toBe('Order 136');
    expect(screen.getByTestId('receipt-reprint').textContent).toBe('Reprint 1');
    expect(screen.getByTestId('receipt-register').textContent).toBe('Register: Front till');
    expect(screen.getByText('Cashier: Bob')).toBeTruthy();
    expect(screen.getByText('Customer: Jane Smith')).toBeTruthy();
    expect(screen.getByLabelText(`Discount off: −${usd(100)}`)).toBeTruthy();
    for (const label of [`Subtotal: ${usd(900)}`, `Line discounts: −${usd(100)}`, `Order discount: −${usd(50)}`, `Tax 7.5%: ${usd(86)}`,
      `Total: ${usd(886)}`, `Cash tendered: ${usd(900)}`, `Card terminal: ${usd(886)}`, `Change: ${usd(14)}`]) {
      expect(screen.getByLabelText(label)).toBeTruthy();
    }
    expect(screen.getByText('Print receipt')).toBeTruthy();
    expect(screen.getByText('New sale')).toBeTruthy();
  });

  it('the posOrder and draft order lines, the inclusive and exempt rows, and Print again', () => {
    const withPos = render(<Receipt receipt={inclusive} posOrder={posOrder} newSale={none} printed />);
    expect(screen.getByTestId('receipt-order').textContent).toBe('Order 12345678 · #136');
    expect(screen.getByLabelText(`incl. Tax 7.5%: ${usd(86)}`)).toBeTruthy();
    expect(screen.getByText('Print again')).toBeTruthy();
    withPos.unmount();
    const exemptRender = render(<Receipt receipt={exempt} actions={false} />);
    expect(screen.getByText('Tax exempt')).toBeTruthy();
    exemptRender.unmount();
    const tail = draft((node) => node);
    expect(screen.getByTestId('receipt-order').textContent).toBe(`Order ${tail} (draft)`);
  });

  it('cash returned, refund owed and refund due', () => {
    const { unmount } = render(<Receipt receipt={paidBack} actions={false} />);
    expect(screen.getByTestId('receipt-paid-back-0').textContent).toBe(`Cash returned${usd(100)}`);
    expect(screen.getByTestId('receipt-paid-back-1').textContent).toBe(`Refund owed to Carte${usd(200)}`);
    expect(screen.getByTestId('receipt-paid-back-2').textContent).toBe(`Refund owed to this payment method${usd(300)}`);
    unmount();
    render(<Receipt receipt={{ ...base, refundDueMinor: 800 }} actions={false} />);
    expect(screen.getByLabelText(`Refund due: ${usd(800)}`)).toBeTruthy();
  });
});

describe.each([
  ['French', french, fr.fr as Record<string, string>],
  ['English, without a provider,', (node: ReactNode) => node, TABLE],
] as const)('the receipt sheet in %s', (_, wrap, words) => {
  const w = (key: string, name = '') => words[key].replace('{name}', name);
  const sheet = (props: Partial<ReceiptSheetProps> = {}) => render(wrap(<>
    <ReceiptSheet open onOpenChange={none} templates={[{ id: 'a', title: 'Till slip' }, { id: 'b', title: 'Gift slip' }]} onPrint={none}
      email={{ onSend: vi.fn() }} onDownloadPdf={none} {...props}><Text>Preview</Text></ReceiptSheet>
    <PortalHost />
  </>));
  const form = (email: Partial<ReceiptSheetEmail>) => render(wrap(<ReceiptEmailForm email={{ defaultAddress: 'a@b.co', onSend: vi.fn(() => null), ...email }} />));
  const text = (testID: string) => screen.getByTestId(testID).textContent;
  const alert = () => screen.getByRole('alert').textContent;

  it('the title, the Template and Printer rows, and the footer buttons, then Print again', () => {
    const { unmount } = sheet();
    expect(screen.getByText(w('common.receipt'))).toBeTruthy();
    expect(text('print-sheet-template')).toBe(w('print_sheet.template') + w('receipt.select_template'));
    expect(screen.getByTestId('receipt-template-select').getAttribute('aria-label')).toBe(w('print_sheet.template'));
    expect(text('print-sheet-printer')).toBe(w('print_sheet.printer') + w('print_sheet.browser_dialog'));
    expect(screen.getByTestId('receipt-preview-zoom-in').getAttribute('aria-label')).toBe(w('receipt.zoom_in'));
    expect(screen.getByTestId('receipt-preview-zoom-out').getAttribute('aria-label')).toBe(w('receipt.zoom_out'));
    expect(text('receipt-close-button')).toBe(w('common.close'));
    expect(screen.getByTestId('receipt-dialog-close').getAttribute('aria-label')).toBe(w('common.close'));
    expect(text('receipt-email-button')).toBe(w('receipt.email_receipt'));
    expect(text('receipt-download-pdf-button')).toBe(w('receipt.download_pdf'));
    expect(text('receipt-print-button')).toBe(w('receipt.print_receipt'));
    unmount();
    sheet({ printed: true });
    expect(text('receipt-print-button')).toBe(w('receipt.print_again'));
  });

  it('the printer switcher: its row, trigger, Auto with and without a name, and the Auto item', () => {
    const { unmount } = sheet({ printers: [{ id: 'front', name: 'Front counter' }], autoPrinterName: 'Front counter' });
    expect(text('print-sheet-printer')?.startsWith(w('print_sheet.printer'))).toBe(true);
    expect(text('receipt-printer-select')).toBe(w('receipt.auto_printer', 'Front counter'));
    expect(screen.getByTestId('receipt-printer-select').getAttribute('aria-label')).toBe(w('print_sheet.printer'));
    unmount();
    sheet({ printers: [{ id: 'front', name: 'Front counter' }] });
    expect(text('receipt-printer-select')).toBe(w('common.auto'));
    fireEvent.click(screen.getByTestId('receipt-printer-select'));
    expect(text('receipt-printer-auto')).toBe(w('common.auto'));
  });

  it('the email dialog title and Cancel button', () => {
    sheet();
    fireEvent.click(screen.getByTestId('receipt-email-button'));
    expect(text('receipt-email-cancel')).toBe(w('common.cancel'));
    expect(within(screen.getByTestId('receipt-email-dialog')).getByRole('heading').textContent).toBe(w('receipt.email_receipt'));
  });

  it('the email form: address, save row and switch, offline notice, Send when online, then Send', () => {
    const { unmount } = form({ offline: true, saveToCustomer: true });
    expect(screen.getByText(w('receipt.email_address'))).toBeTruthy();
    expect(screen.getByTestId('receipt-email-address').getAttribute('aria-label')).toBe(w('receipt.email_address'));
    expect(text('receipt-email-save-row')).toBe(w('receipt.save_email_to_billing_address'));
    expect(screen.getByTestId('receipt-email-save').getAttribute('aria-label')).toBe(w('receipt.save_email_to_billing_address'));
    expect(text('receipt-email-offline')?.trim()).toBe(w('receipt.email_offline_notice'));
    expect(text('receipt-email-send')).toBe(w('receipt.send_when_online'));
    unmount();
    form({});
    expect(text('receipt-email-send')).toBe(w('receipt.send'));
  });

  it('the invalid-address error', () => {
    form({ defaultAddress: 'ab.co' });
    fireEvent.click(screen.getByTestId('receipt-email-send'));
    expect(alert()).toBe(w('receipt.enter_email'));
  });

  it.each([
    ['a thrown non-Error', () => Promise.reject('nope'), 'receipt.send_failed'],
    ['an empty refusal', () => '', 'receipt.send_failed'],
    ["the app's refusal, verbatim", () => 'Store email is off', null],
  ] as [string, ReceiptSheetEmail['onSend'], string | null][])('the send error from %s', async (_case, onSend, key) => {
    form({ onSend });
    fireEvent.click(screen.getByTestId('receipt-email-send'));
    await waitFor(() => expect(alert()).toBe(key ? w(key) : 'Store email is off'));
  });
});

it("in French, a caller's title, printerLabel and printLabel still win", () => {
  render(french(<><ReceiptSheet open onOpenChange={none} templates={[]} onPrint={none} title="Reçu de remboursement"
    printerLabel="Comptoir" printLabel="Imprimer le rapport"><Text>Preview</Text></ReceiptSheet><PortalHost /></>));
  expect(screen.getByText('Reçu de remboursement')).toBeTruthy();
  expect(screen.getByTestId('print-sheet-printer').textContent).toBe('ImprimanteComptoir');
  expect(screen.getByTestId('receipt-print-button').textContent).toBe('Imprimer le rapport');
  expect(screen.queryByText('Ticket')).toBeNull();
});
