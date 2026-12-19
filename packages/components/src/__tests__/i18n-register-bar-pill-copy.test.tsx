import type { ReactNode } from 'react';
import { cleanup, render, renderHook, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { I18nProvider, useT } from '../i18n';
import { RegisterBar } from '../register/register-bar';
import { type RegisterBarPill, registerBarPillText } from '../register/register-bar.helpers';
import { createRegisterDb, RegisterHarness } from './register-harness';

const fr = { fr: {
  'register.choose_register': 'Choisir une caisse',
  'register_bar.no_register': 'Aucune caisse',
  'register_bar.close_not_finished': 'Clôture inachevée',
  'common.status_offline': 'Hors ligne',
  'register_panel.approval_needed': 'Approbation requise',
  'register.status_counting': 'Comptage en cours',
  'register_bar.overdue': 'En retard',
  'register_bar.register_closed': 'Caisse fermée',
  'register_bar.offline_to_send_one': 'Hors ligne · {count} vente à envoyer',
  'register_bar.offline_to_send_other': 'Hors ligne · {count} ventes à envoyer',
  'register_bar.awaiting_store_one': '{count} vente en attente du magasin',
  'register_bar.awaiting_store_other': '{count} ventes en attente du magasin',
} };

const wrapper = ({ children }: { children: ReactNode }) => <I18nProvider locale="fr" resources={fr}>{children}</I18nProvider>;
const cases: [RegisterBarPill, number, string][] = [
  ['Choose a register', 0, 'Choisir une caisse'],
  ['No register', 0, 'Aucune caisse'],
  ['Close not finished', 0, 'Clôture inachevée'],
  ['Offline', 0, 'Hors ligne'],
  ['Approval needed', 0, 'Approbation requise'],
  ['Counting', 0, 'Comptage en cours'],
  ['Overdue', 0, 'En retard'],
  ['Register closed', 0, 'Caisse fermée'],
  ['Offline · 1 sale to send', 1, 'Hors ligne · 1 vente à envoyer'],
  ['Offline · 3 sales to send', 3, 'Hors ligne · 3 ventes à envoyer'],
  ['1 sale awaiting store', 1, '1 vente en attente du magasin'],
  ['2 sales awaiting store', 2, '2 ventes en attente du magasin'],
  ['3 sales awaiting store', 3, '3 ventes en attente du magasin'],
];

afterEach(cleanup);

it.each(cases)('reads “%s” in English without a provider', (pill, count) => {
  const { result } = renderHook(() => useT());
  expect(registerBarPillText(result.current, pill, count)).toBe(pill === 'Choose a register' ? 'Choose register' : pill);
});

it.each(cases)('translates “%s” into French', (pill, count, french) => {
  const { result } = renderHook(() => useT(), { wrapper });
  expect(registerBarPillText(result.current, pill, count)).toBe(french);
});

it('shows French text on both pill variants and labels the pill button in French', async () => {
  const db = await createRegisterDb();
  try {
    const view = render(<RegisterHarness db={db}>{(register) => (
      <RegisterBar register={register} registerId={null} online multiRegister={false} onOpenPanel={vi.fn()} />
    )}</RegisterHarness>, { wrapper });
    expect(screen.getByTestId('register-bar-pill').textContent).toBe('Choisir une caisse');
    view.rerender(<RegisterHarness db={db}>{(register) => (
      <RegisterBar register={register} registerId="register" online={false} awaitingStore={2} multiRegister={false}
        onOpenPanel={vi.fn()} onPressPill={vi.fn()} />
    )}</RegisterHarness>);
    const label = 'Hors ligne · 2 ventes à envoyer';
    expect(screen.getByRole('button', { name: label }).textContent).toBe(label);
  } finally {
    cleanup();
    await db.remove();
  }
});
