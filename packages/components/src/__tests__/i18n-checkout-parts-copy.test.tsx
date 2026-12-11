import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { CashTendered } from '../checkout/cash-tendered';
import { ChangeDisplay } from '../checkout/change-display';
import { OrderSummary } from '../checkout/order-summary';
import { ReceiptPreview } from '../checkout/receipt-preview';
import { I18nProvider } from '../i18n';

const fr = { fr: {
  'cash_tendered.label': 'Espèces reçues',
  'change_display.label': 'Monnaie à rendre',
  'receipt_preview.item_quantity': '{name} ×{quantity}',
  'common.subtotal': 'Sous-total',
  'common.tax': 'Taxe',
  'common.total': 'Total TTC',
} };

const total = { amount: 3451, currency: 'EUR' };
const amounts = { subtotal: '€10.00', tax: '€2.00', total: '€12.00' };
const items = [{ name: 'Bag', quantity: 2, total: '€10.00' }];

afterEach(cleanup);

it('F1: names the cash heading and amount input in French', () => {
  render(
    <I18nProvider locale="fr" resources={fr}>
      <CashTendered total={total} locale="en" />
    </I18nProvider>,
  );
  expect(screen.getByText('Espèces reçues')).toBeTruthy();
  expect(screen.getByRole('textbox').getAttribute('aria-label')).toBe('Espèces reçues');
});

it('F2: labels the change due in French', () => {
  render(
    <I18nProvider locale="fr" resources={fr}>
      <ChangeDisplay change={{ amount: 1549, currency: 'EUR' }} />
    </I18nProvider>,
  );
  expect(screen.getByText('Monnaie à rendre')).toBeTruthy();
});

it('F3: translates the receipt quantity template and totals', () => {
  render(
    <I18nProvider locale="fr" resources={fr}>
      <ReceiptPreview items={items} {...amounts} />
    </I18nProvider>,
  );
  for (const text of ['Bag ×2', 'Sous-total', 'Taxe', 'Total TTC']) {
    expect(screen.getByText(text)).toBeTruthy();
  }
});

it('F4: translates order summary labels when no tax label is given', () => {
  render(
    <I18nProvider locale="fr" resources={fr}>
      <OrderSummary {...amounts} />
    </I18nProvider>,
  );
  for (const text of ['Sous-total', 'Taxe', 'Total TTC']) {
    expect(screen.getByText(text)).toBeTruthy();
  }
});

it('F5: uses the supplied tax label instead of the translation', () => {
  render(
    <I18nProvider locale="fr" resources={fr}>
      <OrderSummary {...amounts} taxLabel="TVA" />
    </I18nProvider>,
  );
  expect(screen.getByText('TVA')).toBeTruthy();
  expect(screen.queryByText('Taxe')).toBeNull();
});

it('E1: uses English receipt copy and cash input name without a provider', () => {
  render(<ReceiptPreview items={items} {...amounts} />);
  render(<CashTendered total={total} locale="en" />);
  for (const text of ['Bag x2', 'Subtotal', 'Tax', 'Total']) {
    expect(screen.getByText(text)).toBeTruthy();
  }
  expect(screen.getByRole('textbox').getAttribute('aria-label')).toBe('Cash Tendered');
});
