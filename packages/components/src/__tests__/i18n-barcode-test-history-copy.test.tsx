import { cleanup, render, screen } from '@testing-library/react';
import type { TraceAnalysis } from '@tallyui/pos';
import { afterEach, describe, expect, it } from 'vitest';
import { I18nProvider } from '../i18n';
import { BarcodeTestHistory, BarcodeTimingChart } from '../settings/barcode-test-history';

const fr = { fr: {
  'barcode_scanning.chart_bar': '{key}, {gap} ms d’écart',
  'barcode_scanning.chart_bar_over': '{key}, {gap} ms d’écart, au-dessus du seuil',
  'barcode_scanning.chart_empty': 'Scannez sur cette page pour voir le rythme des touches',
  'barcode_scanning.chart_legend': 'Ligne pointillée = votre seuil de {threshold} ms ; les barres orange le dépassent',
  'barcode_scanning.recent_attempts': 'Tentatives récentes',
  'barcode_scanning.result_scan': 'lecture',
  'barcode_scanning.result_typing': 'saisie',
  'barcode_scanning.result_too_short': 'trop court',
  'barcode_scanning.avg_ms': '{avg} ms',
} };

const scan: TraceAnalysis = {
  code: '123', raw: '#123', gaps: [0, 9, 9], avgGapMs: 9.6, detectedAsScan: true, tooShort: false,
  nearMiss: false, leadingSymbol: null, trailingEnter: false, shiftMangled: false, suggestions: [],
};
const history = [scan, { ...scan, code: '1', tooShort: true },
  { ...scan, detectedAsScan: false, code: '', raw: 'hi', avgGapMs: Infinity }];
const chart = <BarcodeTimingChart analysis={{ ...scan, gaps: [0, 25.4, 40] }} keys={['0', 'Shift', 'Enter']} threshold={30} />;

afterEach(cleanup);

describe('barcode test chart and history copy', () => {
  it('F1: translates the bar labels and legend, leaving the first key bare', () => {
    render(<I18nProvider locale="fr" resources={fr}>{chart}</I18nProvider>);
    expect(screen.getAllByRole('img').map((bar) => bar.getAttribute('aria-label')))
      .toEqual(['0', 'Shift, 25 ms d’écart', 'Enter, 40 ms d’écart, au-dessus du seuil']);
    expect(screen.getByTestId('barcode-test-chart-legend').textContent)
      .toBe('Ligne pointillée = votre seuil de 30 ms ; les barres orange le dépassent');
  });

  it('F2: translates the empty chart prompt', () => {
    render(<I18nProvider locale="fr" resources={fr}>
      <BarcodeTimingChart analysis={{ ...scan, gaps: [] }} keys={[]} threshold={30} />
    </I18nProvider>);
    expect(screen.getByTestId('barcode-test-chart-empty').textContent)
      .toBe('Scannez sur cette page pour voir le rythme des touches');
  });

  it('F3: translates the history heading, result badges and rounded average', () => {
    render(<I18nProvider locale="fr" resources={fr}><BarcodeTestHistory history={history} /></I18nProvider>);
    expect(screen.getByText('Tentatives récentes')).toBeTruthy();
    expect(screen.getAllByTestId(/^barcode-test-history-\d+-result$/).map((badge) => badge.textContent))
      .toEqual(['lecture', 'trop court', 'saisie']);
    expect(screen.getByTestId('barcode-test-history-0-avg').textContent).toBe('10 ms');
  });

  it('E1: keeps the English history and over-threshold label without a provider', () => {
    render(<>{chart}<BarcodeTestHistory history={history} /></>);
    expect(screen.getByText('Recent attempts')).toBeTruthy();
    expect(screen.getAllByTestId(/^barcode-test-history-\d+-result$/).map((badge) => badge.textContent))
      .toEqual(['scan', 'too short', 'typing']);
    expect(screen.getByTestId('barcode-test-history-0-avg').textContent).toBe('10ms');
    expect(screen.getByTestId('barcode-test-bar-2').getAttribute('aria-label')).toBe('Enter, 40 ms, over threshold');
  });
});
