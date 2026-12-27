import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ConnectorProvider, formatMoney, type TallyConnector } from '@tallyui/core';
import { PortalHost } from '@tallyui/primitives';
import { I18nProvider } from '../i18n';
import { RefundForm, type RefundFormProps } from '../order/refund-form';
import { RefundModal } from '../order/refund-modal';
import { RefundNeedsAdminNotice } from '../order/refund-needs-admin-notice';
import { plus, quantityBox } from './refund-quantity';

// The Confirm press guard (refund-form-confirm-guard.test.tsx) reads this clock; here it moves 1 s per read so every Confirm press lands after the guard.
vi.mock('../lib/clock', () => { let now = 0; return { monotonicNow: () => (now += 1000) }; });

const fr = { fr: {
  'common.total': 'Montant total',
  'common.product': 'Produit',
  'common.price': 'Prix',
  'common.shipping': 'Livraison',
  'common.cancel': 'Annuler',
  'pos_cart.enter_number': 'Saisissez un nombre.',
  'pos_cart.enter_price': 'Saisissez un prix.',
  'pos_cart.enter_price_min': 'Saisissez un prix de 0 ou plus.',
  'pos_cart.max_decimals': 'Utilisez au plus {digits} décimales.',
  'pos_cart.whole_amount': 'Utilisez un montant entier.',
  'refund_form.invalid_cash_rounding': 'L’arrondi en espèces empêche de rembourser cette commande uniquement sur son moyen de paiement initial.',
  'refund_form.invalid_remainder': 'La part du reliquat doit être un nombre entier d’unités mineures.',
  'refund_form.invalid_update_plugin': 'Mettez à jour l’extension de la boutique pour rembourser une partie de {name}.',
  'refund_form.invalid_shipping_max': 'Les frais de livraison ne peuvent pas dépasser {amount}.',
  'refund_form.invalid_quantity': 'Vous pouvez rembourser au maximum {left} × {name}.',
  'refund_form.invalid_part_quantity': '{name} a une quantité fractionnaire. Remboursez cette commande dans votre boutique.',
  'refund_form.whole_quantity': 'Remboursez une quantité entière de {name}.',
  'refund_form.invalid_nothing': 'Choisissez ce que vous souhaitez rembourser.',
  'refund_form.invalid_not_positive': 'Le montant à rembourser doit être supérieur à zéro.',
  'refund_form.invalid_too_much': 'Vous pouvez rembourser au maximum {amount}.',
  'refund_form.invalid_reason': 'Indiquez un motif.',
  'refund_form.previously_refunded': 'Déjà remboursé',
  'refund_form.qty': 'Qté',
  'refund_form.refund_qty': 'Qté à rembourser',
  'refund_form.refund_qty_short': 'Remb.',
  'refund_form.refund_amount': 'Montant à rembourser',
  'refund_form.refund_amount_short': 'Montant',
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
  'refund_needs_admin.release_by_manager': 'Un responsable peut libérer ce remboursement.',
  'refund_needs_admin.release': 'Libérer ce remboursement',
  'refund_needs_admin.release_title': 'Libérer ce remboursement ?',
  'refund_needs_admin.release_body': 'La caisse n’a pas pu vérifier le remboursement de {amount} pour la commande {order}.',
  'refund_needs_admin.release_warning': 'S’il a été payé, ne le libérez pas.',
  'refund_needs_admin.release_reason': 'Qu’avez-vous constaté ?',
  'refund_needs_admin.release_not_approved': 'Un responsable n’a pas donné son accord.',
  'refund_needs_admin.release_sending': 'Vérification en cours.',
  'refund_needs_admin.release_not_pending': 'Ce remboursement a déjà une réponse.',
  'refund_needs_admin.release_not_recorded': 'La libération n’a pas pu être consignée.',
  'refund_needs_admin.release_not_saved': 'La libération n’a pas pu être enregistrée.',
  'refund_needs_admin.release_empty_reason': 'Indiquez d’abord ce que vous avez constaté.',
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

afterEach(cleanup);

function renderForm(overrides: Partial<RefundFormProps> = {}) {
  render(<I18nProvider locale="fr" resources={fr}>
    <RefundForm {...fixture} onConfirm={vi.fn()} onCancel={vi.fn()} {...overrides} />
    <PortalHost />
  </I18nProvider>);
}

it('translates the headings, fields and shipping limit', () => {
  // jsdom's window is 0x0, a phone, whose stacked lines have no column headers; the headers are the table's.
  renderForm({ refundableShippingMinor: 500, lineLayout: 'table' });
  for (const label of ['Produit', 'Prix', 'Qté', 'Qté à rembourser', 'Remb.', 'Montant à rembourser', 'Montant', 'Remettre en stock',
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

it('translates the release line, button, dialog and every refusal', async () => {
  const release = { refundId: 'refund-1', amount: '10,00 €', orderReference: '1042' };
  const onRelease = vi.fn();
  const approve = vi.fn().mockResolvedValue({ approvedBy: '7' });
  const notice = (withApprove: boolean) => <I18nProvider locale="fr" resources={fr}>
    <RefundNeedsAdminNotice reason="session_closed" release={{ ...release, onRelease, ...(withApprove ? { approve } : {}) }} />
    <PortalHost />
  </I18nProvider>;
  const { rerender } = render(notice(false));
  expect(screen.getByTestId('refund-needs-admin-release-line').textContent).toBe('Un responsable peut libérer ce remboursement.');
  rerender(notice(true));
  expect(screen.getByTestId('refund-needs-admin-release').textContent).toBe('Libérer ce remboursement');
  fireEvent.click(screen.getByTestId('refund-needs-admin-release'));
  expect(screen.getByText('Libérer ce remboursement ?')).toBeTruthy();
  expect(screen.getByText('La caisse n’a pas pu vérifier le remboursement de 10,00 € pour la commande 1042.')).toBeTruthy();
  expect(screen.getByText('S’il a été payé, ne le libérez pas.')).toBeTruthy();
  expect(screen.getByLabelText('Qu’avez-vous constaté ?')).toBe(screen.getByTestId('refund-release-dialog-reason'));
  expect(screen.getByTestId('refund-release-dialog-cancel').textContent).toBe('Annuler');
  expect(screen.getByTestId('refund-release-dialog-confirm').textContent).toBe('Libérer ce remboursement');
  fireEvent.change(screen.getByTestId('refund-release-dialog-reason'), { target: { value: 'Non payé' } });
  const confirm = async () => {
    await act(async () => { fireEvent.click(screen.getByTestId('refund-release-dialog-confirm')); });
    return screen.getByTestId('refund-release-dialog-error').textContent;
  };
  approve.mockResolvedValueOnce(null);
  expect(await confirm()).toBe(fr.fr['refund_needs_admin.release_not_approved']);
  for (const reason of ['empty_reason', 'sending', 'not_pending', 'not_recorded', 'not_saved'] as const) {
    onRelease.mockResolvedValueOnce({ released: false, reason });
    expect(await confirm()).toBe(fr.fr[`refund_needs_admin.release_${reason}`]);
  }
});

it('translates the refund total, cancel action and missing reason', () => {
  renderForm();
  expect(screen.getByText('Total du remboursement')).toBeTruthy();
  expect(screen.getByTestId('refund-cancel').textContent).toBe('Annuler');
  plus('line-b');
  expect(screen.getByTestId('refund-invalid').textContent).toBe('Indiquez un motif.');
});

it('translates the action on the confirmation screen', () => {
  renderForm();
  plus('line-b');
  fireEvent.change(screen.getByTestId('refund-reason'), { target: { value: 'Abîmé' } });
  fireEvent.click(screen.getByTestId('refund-submit'));
  expect(screen.getByTestId('refund-confirm').textContent).toBe('Effectuer le remboursement');
});

it('translates the destination when only the original method is allowed', () => {
  renderForm({ originalMethod: { title: 'Card', available: true, only: true } });
  expect(screen.getByTestId('refund-destination-only').textContent).toBe('Rembourser sur Card');
});

it('translates the unavailable original method notice', () => {
  renderForm({ originalMethod: { title: 'Card', available: false } });
  expect(screen.getByText(fr.fr['refund_form.method_unavailable'])).toBeTruthy();
});

it('translates the cash rounding error for original-method-only refunds', () => {
  renderForm({ originalMethod: { title: 'Card', available: true, only: true }, cashRoundingMinor: 2 });
  expect(screen.getByTestId('refund-invalid').textContent).toBe(fr.fr['refund_form.invalid_cash_rounding']);
});

it('translates the fractional remainder error for original-method-only refunds', () => {
  renderForm({ originalMethod: { title: 'Card', available: true, only: true }, remainderShareMinor: 0.5 });
  expect(screen.getByTestId('refund-invalid').textContent).toBe(fr.fr['refund_form.invalid_remainder']);
});

it('translates the rounding row when all refundable units are selected', () => {
  renderForm({ cashRoundingMinor: 2 });
  plus('line-a');
  plus('line-a');
  plus('line-b');
  expect(screen.getByText('Arrondi')).toBeTruthy();
});

it('translates the remainder row when all refundable units are selected', () => {
  renderForm({ originalMethod: { title: 'Card', available: true, only: true }, remainderShareMinor: 3 });
  plus('line-a');
  plus('line-a');
  plus('line-b');
  expect(screen.getByText('Reliquat')).toBeTruthy();
});

it('translates the adjustment, reason and shipping input labels', () => {
  renderForm({ refundableShippingMinor: 500 });
  expect(screen.getByLabelText('Ajustement')).toBe(screen.getByTestId('refund-adjustment'));
  expect(screen.getByLabelText('Motif')).toBe(screen.getByTestId('refund-reason'));
  expect(screen.getByLabelText('Livraison')).toBe(screen.getByTestId('refund-shipping'));
  expect(screen.getByTestId('refund-adjustment').getAttribute('aria-label')).toBe('Ajustement');
  expect(screen.getByTestId('refund-reason').getAttribute('aria-label')).toBe('Motif');
  expect(screen.getByTestId('refund-shipping').getAttribute('aria-label')).toBe('Livraison');
});

it('translates parse errors for signed adjustments and unsigned shipping', () => {
  renderForm({ refundableShippingMinor: 500 });
  const adjustment = screen.getByTestId('refund-adjustment');
  fireEvent.change(adjustment, { target: { value: '-abc' } });
  expect(screen.getByTestId('refund-invalid').textContent).toBe('Saisissez un nombre.');
  fireEvent.change(adjustment, { target: { value: '-1.234' } });
  expect(screen.getByTestId('refund-invalid').textContent).toBe('Utilisez au plus 2 décimales.');
  fireEvent.change(adjustment, { target: { value: '' } });
  fireEvent.change(screen.getByTestId('refund-shipping'), { target: { value: '-5' } });
  expect(screen.getByTestId('refund-invalid').textContent).toBe('Saisissez un prix de 0 ou plus.');
});

it('translates the shipping limit refusal', () => {
  renderForm({ refundableShippingMinor: 500 });
  fireEvent.change(screen.getByTestId('refund-shipping'), { target: { value: '6' } });
  expect(screen.getByTestId('refund-invalid').textContent).toBe(`Les frais de livraison ne peuvent pas dépasser ${eur(500)}.`);
});

it('translates the refusal of a quantity above what is left', () => {
  renderForm();
  fireEvent.click(quantityBox('line-a'));
  fireEvent.click(screen.getByTestId('count-popover-keypad-key-5'));
  fireEvent.click(screen.getByTestId('count-popover-done'));
  expect(screen.getByTestId('refund-invalid').textContent).toBe('Vous pouvez rembourser au maximum 2 × Shirt.');
});

it('translates the refusal of an order with a part quantity', () => {
  renderForm({ lines: [{ ...fixture.lines[0]!, quantity: 2.5 }], refunds: [], refundedMinor: 0 });
  expect(screen.getByTestId('refund-invalid').textContent).toBe('Shirt a une quantité fractionnaire. Remboursez cette commande dans votre boutique.');
});

it('translates the refusal of a chosen part quantity', () => {
  const form = (partQuantities: boolean) => <I18nProvider locale="fr" resources={fr}>
    <RefundForm {...fixture} partQuantities={partQuantities} onConfirm={vi.fn()} onCancel={vi.fn()} />
    <PortalHost />
  </I18nProvider>;
  const { rerender } = render(form(true));
  fireEvent.click(quantityBox('line-b'));
  for (const key of ['0', 'decimal', '5']) fireEvent.click(screen.getByTestId(`count-popover-keypad-key-${key}`));
  fireEvent.click(screen.getByTestId('count-popover-done'));
  rerender(form(false));
  expect(screen.getByTestId('refund-invalid').textContent).toBe('Remboursez une quantité entière de Mug.');
});

it('translates the refusal of a total at or below zero', () => {
  renderForm();
  fireEvent.change(screen.getByTestId('refund-adjustment'), { target: { value: '-1' } });
  expect(screen.getByTestId('refund-invalid').textContent).toBe('Le montant à rembourser doit être supérieur à zéro.');
});

it('translates the update-plugin refusal', () => {
  render(<I18nProvider locale="fr" resources={fr}>
    <ConnectorProvider connector={{ lineTotalsShrinkOnReturn: true } as unknown as TallyConnector}>
      <RefundForm {...fixture} lines={[fixture.lines[0]!]} refunds={[]} refundedMinor={0} onConfirm={vi.fn()} onCancel={vi.fn()} />
    </ConnectorProvider>
    <PortalHost />
  </I18nProvider>);
  plus('line-a');
  expect(screen.getByTestId('refund-invalid').textContent).toBe('Mettez à jour l’extension de la boutique pour rembourser une partie de Shirt.');
});

it('translates the cash step notice', () => {
  renderForm({ cashIncrementMinor: 7 });
  plus('line-b');
  expect(screen.getByTestId('refund-cash-step').textContent).toBe(`Impossible de rendre exactement ${eur(600)} en espèces. Le plus petit échelon est de ${eur(7)}.`);
});

it('translates the busy confirm button', async () => {
  renderForm({ onConfirm: () => new Promise(() => {}) });
  plus('line-b');
  fireEvent.change(screen.getByTestId('refund-reason'), { target: { value: 'Abîmé' } });
  fireEvent.click(screen.getByTestId('refund-submit'));
  await act(async () => { fireEvent.click(screen.getByTestId('refund-confirm')); });
  expect(screen.getByTestId('refund-confirm').textContent).toBe('Remboursement en cours…');
});

it('translates the missing amount after a lone minus', () => {
  renderForm();
  fireEvent.change(screen.getByTestId('refund-adjustment'), { target: { value: '-' } });
  expect(screen.getByTestId('refund-invalid').textContent).toBe('Saisissez un prix.');
});

it('translates the whole-amount error for a zero-decimal currency', () => {
  renderForm({ currency: 'JPY' });
  fireEvent.change(screen.getByTestId('refund-adjustment'), { target: { value: '1.5' } });
  expect(screen.getByTestId('refund-invalid').textContent).toBe('Utilisez un montant entier.');
});
