import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { TraceAnalysis } from '@tallyui/pos';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '../i18n';
import { BarcodeScanningSettings, type BarcodeScanningSettingsProps } from '../settings/barcode-scanning-settings';

const VALUES = { threshold: 24, minChars: 8, prefix: '#', suffix: '' };
const fr = { fr: {
  'barcode_scanning.scanning': 'Lecture',
  'barcode_scanning.threshold': 'Seuil de temps moyen de saisie (ms)',
  'barcode_scanning.min_chars': 'Longueur minimale du code',
  'barcode_scanning.prefix': 'Préfixe du lecteur',
  'barcode_scanning.suffix': 'Suffixe du lecteur',
  'barcode_scanning.test_title': 'Test de lecture de codes-barres',
  'barcode_scanning.detected': 'Lu comme un scan → {code}',
  'barcode_scanning.detected_detail': 'Écart moyen {avg} ms, sous le seuil de {threshold} ms',
  'barcode_scanning.near_miss': 'Saisie au clavier : l’écart moyen de {avg} ms dépasse le seuil de {threshold} ms',
  'barcode_scanning.single_key': 'Une seule touche pressée : aucun écart à mesurer',
  'barcode_scanning.ignored': 'Saisie au clavier ignorée (écart moyen : {avg} ms)',
  'barcode_scanning.raise_threshold': 'Relever le seuil à {value} ms : la moyenne du lecteur est de {avg} ms',
  'barcode_scanning.lower_min_chars_one': 'Abaisser la longueur minimale à {count} : ce code contient {count} caractère',
  'barcode_scanning.lower_min_chars_other': 'Abaisser la longueur minimale à {count} : ce code contient {count} caractères',
  'barcode_scanning.set_prefix': 'Retirer « {value} » en début de code en le définissant comme préfixe',
  'barcode_scanning.shift_title': 'Le lecteur envoie des frappes Maj séparées',
  'barcode_scanning.shift_body': 'Configurez-le en mode clavier américain sans touche de modification.',
  'barcode_scanning.trailing_enter': 'Touche Entrée finale détectée et ignorée : aucun suffixe nécessaire',
  'barcode_scanning.troubleshooting': 'Guide de dépannage',
  'common.apply': 'Appliquer',
  'settings.not_saved': 'Non enregistré',
  'settings.saved': 'Enregistré',
} };

function analysis(over: Partial<TraceAnalysis>): TraceAnalysis {
  return {
    raw: '', code: '', avgGapMs: 200, gaps: [], detectedAsScan: false, tooShort: false,
    nearMiss: false, leadingSymbol: null, trailingEnter: false, shiftMangled: false, suggestions: [],
    ...over,
  };
}

function show(test?: BarcodeScanningSettingsProps['test']) {
  const onChange = vi.fn();
  render(<I18nProvider locale="fr" resources={fr}>
    <BarcodeScanningSettings values={VALUES} onChange={onChange} test={test} />
  </I18nProvider>);
  return onChange;
}

afterEach(cleanup);

describe('barcode scanning settings copy', () => {
  it('(M6) translates both field marks', () => {
    for (const [outcome, copy] of [['saved', 'Enregistré'], ['failed', 'Non enregistré']] as const) {
      render(<I18nProvider locale="fr" resources={fr}>
        <BarcodeScanningSettings values={VALUES} onChange={vi.fn()} fieldMark={{ field: 'prefix', outcome }} />
      </I18nProvider>);
      expect(screen.getByTestId(`settings-barcode-prefix-${outcome}`).textContent).toBe(copy);
      cleanup();
    }
  });

  it('translates the scanning title, row labels and accessible field names', () => {
    show();
    expect(screen.getByText('Lecture')).toBeTruthy();
    for (const [field, label] of [
      ['threshold', 'Seuil de temps moyen de saisie (ms)'], ['min-chars', 'Longueur minimale du code'],
      ['prefix', 'Préfixe du lecteur'], ['suffix', 'Suffixe du lecteur'],
    ] as const) {
      expect(screen.getByText(label)).toBeTruthy();
      expect(screen.getByTestId(`settings-barcode-${field}`).getAttribute('aria-label')).toBe(label);
    }
  });

  it('translates the test title before a scan', () => {
    show({ analysis: null });
    expect(screen.getByText('Test de lecture de codes-barres')).toBeTruthy();
  });

  it('inserts the detected code, rounded gap and threshold', () => {
    show({ analysis: analysis({ detectedAsScan: true, code: '0123', avgGapMs: 9.4 }) });
    expect(screen.getByTestId('barcode-test-headline').textContent).toBe('Lu comme un scan → 0123');
    expect(screen.getByTestId('barcode-test-detail').textContent).toBe('Écart moyen 9 ms, sous le seuil de 24 ms');
  });

  it('inserts the rounded gap and threshold for a near miss', () => {
    show({ analysis: analysis({ nearMiss: true, avgGapMs: 31.2 }) });
    expect(screen.getByTestId('barcode-test-headline').textContent)
      .toContain('Saisie au clavier : l’écart moyen de 31 ms dépasse le seuil de 24 ms');
  });

  it('translates the single-key verdict', () => {
    show({ analysis: analysis({ avgGapMs: Infinity }) });
    expect(screen.getByTestId('barcode-test-headline').textContent).toBe('Une seule touche pressée : aucun écart à mesurer');
  });

  it('inserts the average gap for ignored typing', () => {
    show({ analysis: analysis({}) });
    expect(screen.getByTestId('barcode-test-headline').textContent).toBe('Saisie au clavier ignorée (écart moyen : 200 ms)');
  });

  it('translates all three suggestions and applies the threshold patch', () => {
    const onChange = show({ analysis: analysis({ avgGapMs: 31.2, suggestions: [
      { kind: 'raise-threshold', value: 40, settings: { threshold: 40 } },
      { kind: 'lower-min-chars', value: 5, settings: { minChars: 5 } },
      { kind: 'set-prefix', value: '#', settings: { prefix: '#' } },
    ] }) });
    expect(screen.getByTestId('barcode-test-suggestion-raise-threshold').textContent)
      .toContain('Relever le seuil à 40 ms : la moyenne du lecteur est de 31 ms');
    expect(screen.getByTestId('barcode-test-suggestion-lower-min-chars').textContent)
      .toContain('Abaisser la longueur minimale à 5 : ce code contient 5 caractères');
    expect(screen.getByTestId('barcode-test-suggestion-set-prefix').textContent)
      .toContain('Retirer « # » en début de code en le définissant comme préfixe');
    const apply = screen.getByTestId('barcode-test-apply-raise-threshold');
    expect(apply.textContent).toBe('Appliquer');
    fireEvent.click(apply);
    expect(onChange).toHaveBeenCalledExactlyOnceWith({ threshold: 40 });
  });

  it('uses the French singular suggestion for one character', () => {
    show({ analysis: analysis({ suggestions: [{ kind: 'lower-min-chars', value: 1, settings: { minChars: 1 } }] }) });
    expect(screen.getByText('Abaisser la longueur minimale à 1 : ce code contient 1 caractère')).toBeTruthy();
  });

  it('uses the English singular suggestion without a provider', () => {
    render(<BarcodeScanningSettings values={VALUES} onChange={vi.fn()} test={{
      analysis: analysis({ suggestions: [{ kind: 'lower-min-chars', value: 1, settings: { minChars: 1 } }] }),
    }} />);
    expect(screen.getByText('Lower minimum length to 1 — this code is 1 character')).toBeTruthy();
  });

  it('translates the Shift and trailing Enter notices', () => {
    show({ analysis: analysis({ shiftMangled: true, trailingEnter: true }) });
    const shift = screen.getByTestId('barcode-test-shift');
    expect(shift.textContent).toContain('Le lecteur envoie des frappes Maj séparées');
    expect(shift.textContent).toContain('Configurez-le en mode clavier américain sans touche de modification.');
    expect(screen.getByTestId('barcode-test-trailing-enter').textContent)
      .toBe('Touche Entrée finale détectée et ignorée : aucun suffixe nécessaire');
  });

  it('translates the troubleshooting link', () => {
    show({ analysis: null, onOpenTroubleshooting: vi.fn() });
    expect(screen.getByTestId('barcode-test-troubleshooting-link').textContent).toBe('Guide de dépannage');
  });
});
