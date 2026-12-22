import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { I18nProvider } from '../i18n';
import { MovementSheet, type MovementSheetProps } from '../register/movement-sheet';
import { createRegisterDb, RegisterHarness, seedSession, type RegisterDb } from './register-harness';

const fr = { fr: {
  'register.paid_in': 'Entrée d’espèces',
  'register.paid_out': 'Sortie d’espèces',
  'register.no_sale': 'Sans vente',
  'movement_sheet.reason': 'Motif',
  'movement_sheet.other': 'Autre…',
  'movement_sheet.record': 'Enregistrer',
  'movement_sheet.recording': 'Enregistrement…',
  'movement_sheet.open_drawer': 'Ouvrir le tiroir',
  'movement_sheet.drawer_failed': 'L’opération sans vente est enregistrée, mais le tiroir ne s’est pas ouvert.',
  'movement_sheet.invalid_amount': 'Saisissez un montant valide.',
  'movement_sheet.invalid_reason': 'Saisissez un motif.',
  'movement_sheet.invalid_whole': 'Saisissez un montant entier.',
  'movement_sheet.invalid_places': 'Saisissez un montant avec au plus {digits} décimales.',
  'movement_sheet.reason_supplier': 'Fournisseur',
  'movement_sheet.reason_petty_cash': 'Petite caisse',
  'movement_sheet.reason_bank': 'Banque',
  'movement_sheet.reason_tips': 'Pourboires',
  'movement_sheet.reason_change': 'Monnaie',
  'movement_sheet.reason_float': 'Fonds de caisse',
  'movement_sheet.reason_mistake': 'Erreur',
  'movement_sheet.reason_drawer_check': 'Vérification du tiroir',
} };

let db: RegisterDb;
beforeEach(async () => {
  db = await createRegisterDb();
  await seedSession(db);
});
afterEach(async () => {
  cleanup();
  await db.remove();
});

async function mount(type: MovementSheetProps['type'], currency = 'EUR', reasons?: readonly string[]) {
  render(
    <I18nProvider locale="fr" resources={fr}>
      <RegisterHarness db={db}>
        {(register) => register.session && <MovementSheet register={register} type={type} currency={currency}
          reasons={reasons} onOpenChange={vi.fn()} />}
      </RegisterHarness>
    </I18nProvider>,
  );
  await screen.findByTestId('movement-sheet');
}

const chips = () => Array.from(screen.getByTestId('movement-reason-chips').querySelectorAll('[data-testid^="movement-reason-"]'),
  (chip) => [chip.getAttribute('data-testid'), chip.textContent]);
const typeAmount = (value: string) => fireEvent.change(screen.getByTestId('movement-amount'), { target: { value } });
const hint = () => screen.getByTestId('movement-invalid').textContent;

it.each([
  ['paid_out', 'Sortie d’espèces', [['supplier', 'Fournisseur'], ['petty-cash', 'Petite caisse'], ['bank', 'Banque'], ['tips', 'Pourboires'], ['change', 'Monnaie']]],
  ['paid_in', 'Entrée d’espèces', [['float', 'Fonds de caisse'], ['change', 'Monnaie'], ['bank', 'Banque']]],
  ['no_sale', 'Sans vente', [['change', 'Monnaie'], ['mistake', 'Erreur'], ['drawer-check', 'Vérification du tiroir']]],
] as const)('shows the French title and ordered chips for %s', async (type, title, defaults) => {
  await mount(type);
  expect(screen.getByRole('heading', { name: title })).toBeTruthy();
  expect(chips()).toEqual([...defaults, ['other', 'Autre…']].map(([key, label]) => [`movement-reason-${key}`, label]));
});

it('keeps host reasons verbatim, including an English default label', async () => {
  await mount('paid_out', 'EUR', ['Supplier', 'Staff lunch']);
  expect(chips()).toEqual([
    ['movement-reason-supplier', 'Supplier'], ['movement-reason-staff-lunch', 'Staff lunch'], ['movement-reason-other', 'Autre…'],
  ]);
});

it('labels the reason field and records the selected French label', async () => {
  await mount('paid_out');
  const reason = screen.getByTestId('movement-reason') as HTMLInputElement;
  expect(screen.getByTestId('movement-reason-label').textContent).toBe('Motif');
  expect(reason.placeholder).toBe('Motif');
  expect(reason.getAttribute('aria-label')).toBe('Motif');
  expect(screen.getByRole('textbox', { name: 'Motif' })).toBe(reason);
  typeAmount('5');
  fireEvent.click(screen.getByTestId('movement-reason-supplier'));
  expect(reason.value).toBe('Fournisseur');
  const confirm = screen.getByTestId('movement-confirm');
  fireEvent.click(confirm);
  expect(confirm.textContent).toBe('Enregistrement…');
  await waitFor(async () => {
    const [row] = await db.cash_movements.find().exec();
    expect(row?.toJSON()).toMatchObject({ type: 'paid_out', reason: 'Fournisseur' });
  });
});

it('labels the idle no-sale confirmation', async () => {
  await mount('no_sale');
  expect(screen.getByTestId('movement-confirm').textContent).toBe('Enregistrer');
});

it('explains invalid amounts, missing reasons and excess decimal places in French', async () => {
  await mount('paid_in');
  typeAmount('0');
  expect(hint()).toBe('Saisissez un montant valide.');
  typeAmount('5');
  expect(hint()).toBe('Saisissez un motif.');
  typeAmount('5.123');
  expect(hint()).toBe('Saisissez un montant avec au plus 2 décimales.');
});

it('asks for a whole amount for JPY', async () => {
  await mount('paid_out', 'JPY');
  typeAmount('500.5');
  expect(hint()).toBe('Saisissez un montant entier.');
});
