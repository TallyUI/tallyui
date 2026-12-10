import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { act, cleanup, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { formatMoney, type StoreOrder } from '@tallyui/core';
import { buildReceiptDataFromStoreOrder, type PosOrder, type ReceiptData } from '@tallyui/pos';
import { I18nProvider } from '../i18n';
import catalogue from '../i18n/locales/en/components.json';
import { Receipt } from '../sale/receipt';
import { blue, SaleHarness, sale, traits } from './sale-harness';

// ADR-102 point 7, slice 5a: the on-screen receipt's copy is read through `t`, in the same English as before.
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
};

const FILE = join(dirname(fileURLToPath(import.meta.url)), '..', 'sale/receipt.tsx');

// Bare words, caught in any quoting: `>W<` as JSX text, `{'W'}`, `{"W"}` and `{`W`}`.
const WORDS = ['Tax exempt', 'Subtotal', 'Line discounts', 'Order discount', 'Total', 'Cash tendered', 'Card terminal', 'Change',
  'Cash returned', 'Refund due', 'New sale', 'Print again', 'Print receipt'];
const LITERALS = ['`Tax ${', '`Order ${', '`Reprint ${', '`Refund owed to ${', "'incl. '", '>Cashier: ', '>Register: ', '>Customer: ', '} off`'];
const PATTERNS = [...WORDS.flatMap((word) => [`>${word}<`, `'${word}'`, `"${word}"`, `\`${word}\``]), ...LITERALS];

/** The patterns left in `source` once its block comments (JSX `{/* … *\/}` too) and line comments are gone. */
function literalsIn(source: string): string[] {
  const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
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

/** A draft (an order without its posOrder) renders its order id's last 8 characters. */
function draft(wrap: (node: ReactNode) => ReactNode) {
  render(<SaleHarness>{() => null}</SaleHarness>);
  act(() => sale.add(blue, traits));
  render(wrap(<Receipt order={sale.order} store={{ name: 'Shop' }} cashier="Alex" registerId="register-1" newSale={none} />));
  return sale.order.id.slice(-8);
}

describe('receipt copy catalogue', () => {
  it.each(Object.entries(TABLE))('%s reads %j in English', (key, english) => {
    expect((catalogue as Record<string, string>)[key]).toBe(english);
  });

  it('sale/receipt.tsx keeps no hard-coded literal', () => {
    expect(literalsIn(readFileSync(FILE, 'utf8'))).toEqual([]);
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
  });
});

describe('a French catalogue reaches each receipt site', () => {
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
