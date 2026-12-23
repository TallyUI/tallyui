import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PortalHost } from '@tallyui/primitives';
import type { PairingError, PairingPhase, TillDisplayEntry } from '@tallyui/pos';
import { I18nProvider } from '../i18n';
import { CustomerDisplaySettings, type CustomerDisplaySettingsProps } from '../settings';

const fr = { fr: {
  'customer_display_settings.error_forbidden': 'Connectez-vous avec un compte de caisse autorisé à associer des écrans.',
  'customer_display_settings.error_limit': 'Trop de tentatives d’association. Réessayez dans quelques minutes.',
  'customer_display_settings.error_expired': 'Le code a expiré. Recommencez pour obtenir un nouveau code.',
  'customer_display_settings.error_not_found': 'Cet écran n’attend plus. Saisissez à nouveau le code sur l’écran.',
  'customer_display_settings.error_device_refused': 'La boutique ne reconnaît pas cette caisse. Demandez à un administrateur de la réinitialiser.',
  'customer_display_settings.status_offline': 'Boutique inaccessible. Les écrans ouverts affichent toujours la vente ; les nouvelles connexions attendent.',
  'customer_display_settings.mismatch': 'Le code ne correspond pas. L’écran a été refusé. Annulez et générez un nouveau code pour associer votre écran.',
  'customer_display_settings.state_connected': 'Connecté',
  'customer_display_settings.state_connecting': 'Connexion…',
  'customer_display_settings.state_waiting': 'En attente de l’écran',
  'customer_display_settings.actions_for': 'Actions pour {name}',
  'customer_display_settings.last_seen_never': 'Jamais vu',
  'customer_display_settings.last_seen_now': 'Vu à l’instant',
  'customer_display_settings.last_seen_minutes_one': 'Vu il y a {count} minute',
  'customer_display_settings.last_seen_minutes_other': 'Vu il y a {count} minutes',
  'customer_display_settings.last_seen_hours_one': 'Vu il y a {count} heure',
  'customer_display_settings.last_seen_hours_other': 'Vu il y a {count} heures',
  'customer_display_settings.last_seen_days_one': 'Vu il y a {count} jour',
  'customer_display_settings.last_seen_days_other': 'Vu il y a {count} jours',
  'customer_display_settings.forget': 'Oublier',
  'customer_display_settings.forget_title': 'Oublier {name} ?',
  'customer_display_settings.forget_description': 'Un nouveau code sera nécessaire pour associer cet écran à nouveau.',
  'customer_display_settings.pair_a_display': 'Associer un écran',
  'customer_display_settings.pair_description': 'Ouvrez la page d’affichage sur un autre appareil, puis saisissez un code d’association.',
  'customer_display_settings.enter_code': 'Saisissez ce code sur l’écran. Expire à {time}.',
  'customer_display_settings.enter_code_minutes_one': 'Saisissez ce code sur l’écran. Il expire dans {count} minute.',
  'customer_display_settings.enter_code_minutes_other': 'Saisissez ce code sur l’écran. Il expire dans {count} minutes.',
  'customer_display_settings.enter_code_soon': 'Saisissez ce code sur l’écran. Il expire dans moins d’une minute.',
  'customer_display_settings.waiting_for_display': 'En attente d’un écran…',
  'customer_display_settings.claims_hint': 'Saisissez le code affiché sur votre écran. Si un écran inconnu demande à s’associer, refusez.',
  'customer_display_settings.wants_to_pair': '{name} veut s’associer. Saisissez le code de vérification affiché.',
  'customer_display_settings.check_code_for': 'Code de vérification pour {name}',
  'customer_display_settings.decline': 'Refuser',
  'customer_display_settings.confirm': 'Confirmer',
  'customer_display_settings.generate_code': 'Générer un code d’association',
  'customer_display_settings.paired_displays': 'Écrans associés',
  'customer_display_settings.no_displays': 'Aucun écran associé.',
  'common.cancel': 'Annuler',
  'common.status_offline': 'Hors ligne',
  'customer_display.check_code': 'Code de vérification',
  'customer_display.pair_error_network': 'Boutique inaccessible. Vérifiez la connexion et réessayez.',
  'customer_display.pair_error_server': 'La boutique n’a pas pu terminer. Réessayez.',
} };

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const entry = (displayId: string, name: string, link: TillDisplayEntry['link'], connected: boolean, lastSeenAt: string | null = null): TillDisplayEntry => ({
  display: { displayId, name, cashierId: 'c1', lastSeenAt, connected }, link,
});
const claim = (claimId: string, displayName: string, checkCode: string) => ({ claimId, displayName, checkCode, expiresAt: '2026-11-11T10:05:00Z' });
const codePhase = (claims: ReturnType<typeof claim>[] = []): PairingPhase => ({ phase: 'code', code: '482913', expiresAt: '2026-11-11T10:05:00Z', claims });

type Overrides = Partial<Omit<CustomerDisplaySettingsProps, 'pairing'>> & { phase?: PairingPhase; forgetError?: PairingError | null };
const element = ({ phase = { phase: 'idle' }, forgetError = null, ...props }: Overrides, handlers: Handlers) => (
  <I18nProvider locale="fr" resources={fr}>
    <CustomerDisplaySettings
      pairing={{ phase, forgetError }} displays={{ status: 'online', displays: [] }} formatTime={() => '10:05'}
      {...handlers} {...props}
    />
    <PortalHost />
  </I18nProvider>
);
type Handlers = ReturnType<typeof makeHandlers>;
const makeHandlers = () => ({
  onStartPairing: vi.fn(), onConfirm: vi.fn(), onDecline: vi.fn(), onCancelPairing: vi.fn(), onForget: vi.fn(),
});
const show = (overrides: Overrides = {}) => {
  const handlers = makeHandlers();
  const view = render(element(overrides, handlers));
  return { ...handlers, rerender: (next: Overrides) => view.rerender(element(next, handlers)) };
};
const text = (id: string) => screen.getByTestId(id).textContent;
const type = (id: string, value: string) => fireEvent.change(screen.getByTestId(id), { target: { value } });

describe('CustomerDisplaySettings in French', () => {
  it('Pair line D3', () => {
    show();
    expect(screen.getByText(fr.fr['customer_display_settings.pair_description'])).toBeTruthy();
    expect(screen.queryByText('Open the display page on another device, then enter a pairing code.')).toBeNull();
  });

  it('translates the idle groups, start button and empty list', () => {
    show();
    expect(screen.getByText('Associer un écran')).toBeTruthy();
    expect(screen.getByText('Écrans associés')).toBeTruthy();
    expect(text('pairing-start')).toBe('Générer un code d’association');
    expect(screen.getByText('Aucun écran associé.')).toBeTruthy();
  });

  it.each([
    ['forbidden', 'customer_display_settings.error_forbidden'],
    ['limit', 'customer_display_settings.error_limit'],
    ['expired', 'customer_display_settings.error_expired'],
    ['not_found', 'customer_display_settings.error_not_found'],
    ['device_refused', 'customer_display_settings.error_device_refused'],
    ['network', 'customer_display.pair_error_network'],
    ['server', 'customer_display.pair_error_server'],
  ] as const)('translates the %s pairing error', (error, key) => {
    show({ phase: { phase: 'idle', error } });
    expect(text('pairing-error')).toBe(fr.fr[key]);
  });

  it('translates offline, paused and device-refused status lines', () => {
    const { rerender } = show({ displays: { status: 'offline', displays: [] } });
    expect(text('customer-display-status')).toBe(fr.fr['customer_display_settings.status_offline']);
    rerender({ displays: { status: 'paused', displays: [] } });
    expect(text('customer-display-status')).toBe(fr.fr['customer_display_settings.error_forbidden']);
    rerender({ displays: { status: 'paused', displays: [], pauseReason: 'device_refused' } });
    expect(text('customer-display-status')).toBe(fr.fr['customer_display_settings.error_device_refused']);
  });

  it('translates the expiry, waiting text and cancel button before a claim arrives', () => {
    show({ phase: codePhase() });
    expect(screen.getByText('Saisissez ce code sur l’écran. Expire à 10:05.')).toBeTruthy();
    expect(screen.getByText('En attente d’un écran…')).toBeTruthy();
    expect(text('pairing-cancel')).toBe('Annuler');
  });

  it.each([
    [90, 'Il expire dans 2 minutes.'],
    [60, 'Il expire dans 1 minute.'],
    [59, 'Il expire dans moins d’une minute.'],
  ] as const)('translates the default expiry with %i seconds left', (seconds, sentence) => {
    vi.useFakeTimers({ now: Date.parse('2026-11-11T10:05:00Z') - seconds * 1000, toFake: ['Date'] });
    show({ phase: codePhase(), formatTime: undefined });
    expect(screen.getByText(`Saisissez ce code sur l’écran. ${sentence}`)).toBeTruthy();
  });

  it('translates the claim, accessible input label, actions and mismatch notice', () => {
    show({ phase: codePhase([claim('k1', 'Counter', '4821')]) });
    expect(screen.getByText(fr.fr['customer_display_settings.claims_hint'])).toBeTruthy();
    expect(text('claim-k1')).toContain('Counter veut s’associer. Saisissez le code de vérification affiché.');
    expect(screen.getByText('Code de vérification')).toBeTruthy();
    expect(screen.getByTestId('check-input-k1').getAttribute('aria-label')).toBe('Code de vérification pour Counter');
    expect(text('decline-k1')).toBe('Refuser');
    expect(text('confirm-k1')).toBe('Confirmer');
    type('check-input-k1', '1111');
    fireEvent.click(screen.getByTestId('confirm-k1'));
    expect(text('pairing-mismatch')).toBe(fr.fr['customer_display_settings.mismatch']);
  });

  it('translates each display state, forget trigger and the forget dialog', () => {
    vi.useFakeTimers({ now: Date.parse('2026-11-11T10:00:00Z'), toFake: ['Date'] });
    show({ displays: { status: 'online', displays: [
      entry('d1', 'Counter', 'open', true), entry('d2', 'Window', 'connecting', true, '2026-11-11T09:59:00Z'),
      entry('d3', 'Bar', 'closed', true, '2026-11-11T09:58:00Z'), entry('d4', 'Patio', 'closed', false),
    ] } });
    expect(screen.getByRole('button', { name: 'Actions pour Window' })).toBe(screen.getByTestId('display-menu-d2'));
    expect(text('display-last-seen-d2')).toBe('Vu il y a 1 minute');
    expect(text('display-last-seen-d3')).toBe('Vu il y a 2 minutes');
    for (const [id, state] of [['d1', 'Connecté'], ['d2', 'Connexion…'], ['d3', 'En attente de l’écran'], ['d4', 'Hors ligne']]) {
      expect(text(`display-state-${id}`)).toBe(state);
      fireEvent.click(screen.getByTestId(`display-menu-${id}`));
      expect(text(`forget-${id}`)).toBe('Oublier');
      fireEvent.click(screen.getByTestId(`display-menu-${id}`));
    }
    fireEvent.click(screen.getByTestId('display-menu-d1'));
    fireEvent.click(screen.getByTestId('forget-d1'));
    expect(screen.getByText('Oublier Counter ?')).toBeTruthy();
    expect(screen.getByText(fr.fr['customer_display_settings.forget_description'])).toBeTruthy();
    expect(text('forget-confirm-d1')).toBe('Oublier');
    expect(text('forget-cancel-d1')).toBe('Annuler');
  });

  it('translates a network error when forgetting a display', () => {
    show({ forgetError: 'network' });
    expect(text('forget-error')).toBe(fr.fr['customer_display.pair_error_network']);
  });
});
