import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { formatMoney } from '@tallyui/core';
import { PortalHost } from '@tallyui/primitives';
import { I18nProvider } from '../i18n';
import { RefundForm, type RefundFormProps } from '../order/refund-form';
import { RefundModal } from '../order/refund-modal';
import { RefundNeedsAdminNotice } from '../order/refund-needs-admin-notice';

const fr = { fr: {
  'common.total': 'Montant total',
  'common.product': 'Produit',
  'common.price': 'Prix',
  'common.shipping': 'Livraison',
  'common.cancel': 'Annuler',
  'pos_cart.enter_number': 'Saisissez un nombre.',
  'pos_cart.max_decimals': 'Utilisez au plus {digits} décimales.',
  'refund_form.invalid_cash_rounding': 'L’arrondi en espèces empêche de rembourser cette commande uniquement sur son moyen de paiement initial.',
  'refund_form.invalid_remainder': 'La part du reliquat doit être un nombre entier d’unités mineures.',
  'refund_form.invalid_update_plugin': 'Mettez à jour l’extension de la boutique pour rembourser une partie de {name}.',
  'refund_form.invalid_shipping_max': 'Les frais de livraison ne peuvent pas dépasser {amount}.',
  'refund_form.invalid_nothing': 'Choisissez ce que vous souhaitez rembourser.',
  'refund_form.invalid_not_positive': 'Le montant à rembourser doit être supérieur à zéro.',
  'refund_form.invalid_too_much': 'Vous pouvez rembourser au maximum {amount}.',
  'refund_form.invalid_reason': 'Indiquez un motif.',
  'refund_form.previously_refunded': 'Déjà remboursé',
  'refund_form.qty': 'Qté',
  'refund_form.refund_qty': 'Qté à rembourser',
  'refund_form.refund_amount': 'Montant à rembourser',
  'refund_form.restock': 'Remettre en stock',
  'refund_form.restock_line': 'Remettre {name} en stock',
  'refund_form.adjustment': 'Ajustement',
  'refund_form.adjustment_hint': 'Un signe moins déduit le montant du remboursement.',
  'refund_form.reason': 'Motif',
  'refund_form.reason_placeholder': 'Motif du remboursement',
  'refund_form.destination': 'Destination du remboursement',
  'refund_form.to_method': 'Rembourser sur {method}',
  'refund_form.via_cash': 'Rembourser en espèces',
  'refund_form.method_unavailable': 'Le remboursement sur le moyen de paiement initial est indisponible pour cette commande.',
  'refund_form.rounding': 'Arrondi',
  'refund_form.remainder': 'Reliquat',
  'refund_form.refund_total': 'Total du remboursement',
  'refund_form.cash_step': 'Impossible de rendre exactement {amount} en espèces. Le plus petit échelon est de {step}.',
  'refund_form.offline': 'Une connexion est nécessaire pour rembourser',
  'refund_form.process': 'Effectuer le remboursement',
  'refund_form.submit_cash': 'Rembourser {amount} en espèces',
  'refund_form.submit_method': 'Rembourser {amount} sur le moyen de paiement initial',
  'refund_form.confirm_title': 'Confirmer le remboursement',
  'refund_form.confirm_text': 'Rembourser {amount} pour la commande n°{reference} ?',
  'refund_form.refunding': 'Remboursement en cours…',
  'refund_form.shipping_up_to': 'Jusqu’à {amount}',
  'refund_modal.title': 'Rembourser la commande n°{reference}',
  'refund_modal.close_panel': 'Fermer le panneau',
  'refund_needs_admin.check_again': 'Vérifier à nouveau',
} };

const fixture = {
  lines: [
    { id: 'line-a', name: 'Shirt', quantity: 3, totalMinor: 1000, taxMinor: 200 },
    { id: 'line-b', name: 'Mug', quantity: 1, totalMinor: 500, taxMinor: 100 },
  ],
  refunds: [{ lines: [{ orderLineId: 'line-a', quantity: 1 }] }],
  currency: 'EUR', orderReference: '1042', orderTotalMinor: 1800, refundedMinor: 400,
};
const eur = (minor: number) => formatMoney({ amount: minor, currency: 'EUR' });
const plus = (id: string) => fireEvent.click(within(screen.getByTestId(`refund-qty-${id}`)).getByText('+'));

afterEach(cleanup);

function renderForm(overrides: Partial<RefundFormProps> = {}) {
  render(<I18nProvider locale="fr" resources={fr}>
    <RefundForm {...fixture} onConfirm={vi.fn()} onCancel={vi.fn()} {...overrides} />
  </I18nProvider>);
}

it('translates the headings, fields and shipping limit', () => {
  renderForm({ refundableShippingMinor: 500 });
  for (const label of ['Produit', 'Prix', 'Qté', 'Qté à rembourser', 'Montant à rembourser', 'Remettre en stock',
    'Montant total', 'Déjà remboursé', 'Livraison', 'Ajustement', 'Motif', 'Un signe moins déduit le montant du remboursement.']) {
    expect(screen.getByText(label)).toBeTruthy();
  }
  expect(screen.getByText(`Jusqu’à ${eur(500)}`, { normalizer: (text) => text })).toBeTruthy();
  expect(screen.getByPlaceholderText('Motif du remboursement')).toBe(screen.getByTestId('refund-reason'));
  expect(screen.getByRole('checkbox', { name: 'Remettre Shirt en stock' })).toBe(screen.getByTestId('refund-restock-line-a'));
});

it('translates the initial prompt and the refundable limit', () => {
  renderForm();
  expect(screen.getByTestId('refund-invalid').textContent).toBe('Choisissez ce que vous souhaitez rembourser.');
  expect(screen.getByTestId('refund-submit').textContent).toBe('Effectuer le remboursement');
  fireEvent.change(screen.getByTestId('refund-adjustment'), { target: { value: '15.00' } });
  expect(screen.getByTestId('refund-invalid').textContent).toBe(`Vous pouvez rembourser au maximum ${eur(1400)}.`);
});

it('translates the error for a nonnumeric adjustment', () => {
  renderForm();
  fireEvent.change(screen.getByTestId('refund-adjustment'), { target: { value: 'abc' } });
  expect(screen.getByTestId('refund-invalid').textContent).toBe('Saisissez un nombre.');
});

it('translates the decimal place limit for shipping', () => {
  renderForm({ refundableShippingMinor: 500 });
  fireEvent.change(screen.getByTestId('refund-shipping'), { target: { value: '1.234' } });
  expect(screen.getByTestId('refund-invalid').textContent).toBe('Utilisez au plus 2 décimales.');
});

it('translates destination choices, submit and confirmation', () => {
  renderForm({ originalMethod: { title: 'Card', available: true } });
  expect(screen.getByText('Destination du remboursement')).toBeTruthy();
  expect(screen.getByTestId('refund-destination-original_method').textContent).toBe('Rembourser sur Card');
  expect(screen.getByTestId('refund-destination-cash').textContent).toBe('Rembourser en espèces');
  plus('line-b');
  fireEvent.change(screen.getByTestId('refund-reason'), { target: { value: 'Abîmé' } });
  expect(screen.getByTestId('refund-submit').textContent).toBe(`Rembourser ${eur(600)} sur le moyen de paiement initial`);
  fireEvent.click(screen.getByTestId('refund-destination-cash'));
  expect(screen.getByTestId('refund-submit').textContent).toBe(`Rembourser ${eur(600)} en espèces`);
  fireEvent.click(screen.getByTestId('refund-submit'));
  expect(screen.getByText('Confirmer le remboursement')).toBeTruthy();
  expect(screen.getByTestId('refund-confirm-text').textContent).toBe(`Rembourser ${eur(600)} pour la commande n°1042 ?`);
  expect(screen.getByTestId('refund-confirm-cancel').textContent).toBe('Annuler');
});

it('translates the offline reason', () => {
  renderForm({ online: false });
  expect(screen.getByTestId('refund-offline-reason').textContent).toBe('Une connexion est nécessaire pour rembourser');
});

it('translates the notice when the total is not a multiple of the cash increment', () => {
  renderForm({ lines: [{ id: 'a', name: 'Mug', quantity: 1, totalMinor: 51, taxMinor: 0 }],
    refunds: [], refundedMinor: 0, orderTotalMinor: 51, cashIncrementMinor: 5 });
  plus('a');
  expect(screen.getByTestId('refund-cash-step').textContent).toBe(`Impossible de rendre exactement ${eur(51)} en espèces. Le plus petit échelon est de ${eur(5)}.`);
});

it('translates the modal title and dismiss button name', () => {
  render(<I18nProvider locale="fr" resources={fr}>
    <RefundModal {...fixture} open onOpenChange={vi.fn()} onConfirm={vi.fn()} />
    <PortalHost />
  </I18nProvider>);
  expect(screen.getByText('Rembourser la commande n°1042')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Fermer le panneau' })).toBe(screen.getByTestId('refund-modal-dismiss'));
});

it('translates the admin notice action', () => {
  render(<I18nProvider locale="fr" resources={fr}>
    <RefundNeedsAdminNotice reason="session_closed" onCheckAgain={vi.fn()} />
  </I18nProvider>);
  expect(screen.getByTestId('refund-needs-admin-check-again').textContent).toBe('Vérifier à nouveau');
});
