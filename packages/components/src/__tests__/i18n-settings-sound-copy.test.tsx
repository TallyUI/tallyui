import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { I18nProvider } from '../i18n';
import { BarcodeScanningSettings } from '../settings';

const VALUES = { threshold: 24, minChars: 8, prefix: '#', suffix: '' };
const fr = { fr: {
  'barcode_sound.title': 'Son',
  'barcode_sound.play_on_scan': 'Jouer un son au scan',
  'barcode_sound.theme': 'Thème sonore',
  'barcode_sound.theme_classic': 'Classique',
  'barcode_sound.theme_classic_description': 'Bip montant / bourdonnement grave',
  'barcode_sound.theme_checkout': 'Caisse',
  'barcode_sound.theme_checkout_description': 'Bip plat de supermarché / double tonalité grave',
  'barcode_sound.theme_soft': 'Doux',
  'barcode_sound.theme_soft_description': 'Carillon léger / coup sourd — pour les boutiques calmes',
  'barcode_sound.preview_success': 'Écouter le son de réussite',
  'barcode_sound.preview_failure': 'Écouter le son d’échec',
  'barcode_sound.volume': 'Volume (fr)',
  'barcode_sound.success': 'Son de réussite',
  'barcode_sound.failure': 'Son d’échec',
  'barcode_sound.failure_vibration': 'Vibration en cas d’échec',
} };

afterEach(cleanup);

it('renders French text and accessible names for barcode sound settings', () => {
  render(
    <I18nProvider locale="fr" resources={fr}>
      <BarcodeScanningSettings values={VALUES} onChange={vi.fn()} sound={{
        values: { enabled: true, theme: 'soft', volume: 0.15, success: true, failure: true, haptic: false },
        onChange: vi.fn(), onTest: vi.fn(),
      }} />
    </I18nProvider>,
  );

  expect(screen.getByText('Son')).toBeTruthy();
  expect(screen.getByText('Thème sonore')).toBeTruthy();
  expect(screen.getByRole('radiogroup', { name: 'Thème sonore' })).toBeTruthy();
  for (const name of ['Jouer un son au scan', 'Son de réussite', 'Son d’échec', 'Vibration en cas d’échec']) {
    expect(screen.getByText(name)).toBeTruthy();
    expect(screen.getByRole('switch', { name })).toBeTruthy();
  }
  for (const [theme, label, description] of [
    ['classic', 'Classique', 'Bip montant / bourdonnement grave'],
    ['checkout', 'Caisse', 'Bip plat de supermarché / double tonalité grave'],
    ['soft', 'Doux', 'Carillon léger / coup sourd — pour les boutiques calmes'],
  ]) {
    expect(screen.getByText(label)).toBeTruthy();
    expect(screen.getByText(description)).toBeTruthy();
    expect(screen.getByRole('radio', { name: label })).toBeTruthy();
    expect(screen.getByTestId(`barcode-sound-preview-success-${theme}`).getAttribute('aria-label')).toBe('Écouter le son de réussite');
    expect(screen.getByTestId(`barcode-sound-preview-failure-${theme}`).getAttribute('aria-label')).toBe('Écouter le son d’échec');
  }
  expect(screen.getByTestId('barcode-sound-preview-volume').getAttribute('aria-label')).toBe('Écouter le son de réussite');
  expect(screen.getByTestId('barcode-sound-volume').getAttribute('aria-label')).toBe('Volume (fr)');
  expect(screen.getByText('Volume (fr)')).toBeTruthy();
});
