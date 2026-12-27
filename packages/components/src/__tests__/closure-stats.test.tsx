import * as React from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { StoreClosure } from '@tallyui/core';
import { I18nProvider } from '../i18n';
import { ClosureStats, type ClosureRow, type ClosureStatsProps, type OpenSessionRow } from '../reports';

const tablet = { width: 1024, height: 768, scale: 1, fontScale: 1 };
let dimensions = tablet;
vi.mock('react-native', async (importOriginal) => {
  const rn = await importOriginal<typeof import('react-native')>();
  const withClass = (Base: React.ElementType) => React.forwardRef((props: { className?: string }, ref) =>
    <Base ref={ref} {...props} dataSet={{ class: props.className }} />);
  return { ...rn, useWindowDimensions: () => dimensions, View: withClass(rn.View), Text: withClass(rn.Text) };
});
afterEach(() => { cleanup(); dimensions = tablet; });

const row = (id: string, closure: Partial<StoreClosure> = {}): ClosureRow => ({
  day: '2026-12-02', openingFloatMinor: 10000, closure: {
    id, number: 7, registerId: 'register-front', sessionId: `s-${id}`, reason: 'Day end',
    openedAt: '2026-12-02T11:00:00Z', closedAt: '2026-12-02T11:25:00Z', printCount: 0, unsyncedCount: 0,
    expected: { cash: 12000 }, counted: { cash: 12000 }, ...closure,
  },
});
const session: OpenSessionRow = { id: 'open', registerName: 'Front', openedAt: '2026-12-02T12:00:00Z',
  status: 'open', countedFloatMinor: 5000, expectedFloatMinor: 6000 };
const rows = [row('short', { counted: { cash: 11800 } }), row('over', {
  corrections: [{ id: 1, type: 'recount', created_at: '2026-12-02T13:00:00Z', figures: { counted: { cash: 12150 } },
    actor: { id: 'a', name: 'Ana' }, approver: null, reason: 'Miscount' }],
}), row('exact')];
const defaults = { rows, sessions: [session], currency: 'GBP' };
const setup = (props: Partial<ClosureStatsProps> = {}) => render(<ClosureStats {...defaults} {...props} />);
const get = (id: string) => screen.getByTestId(`closure-stat-${id}`);
const ids = ['discrepancy', 'sessions', 'cash-at-open', 'cash-activity', 'cash-at-close'];
const values = () => ids.map((id) => get(id).textContent);
const note = (id: string) => get(id).nextElementSibling?.textContent;
const tone = () => get('discrepancy').dataset.class?.split(' ');

describe('ClosureStats', () => {
  it('totals three closures and one open session in the viewed currency, hiding stats when blind', () => {
    const view = setup();
    expect(values()).toEqual(['−£0.50', '4', '£350.00', '+£60.00', '£359.50']);
    expect(ids.map((id) => get(id).previousElementSibling?.textContent)).toEqual([
      'Discrepancy', 'Sessions', 'Cash at open', 'Cash activity', 'Cash at close',
    ]);
    expect(ids.map(note)).toEqual(['1 short · 1 over · 1 exact', '1 open · 3 closed', 'floats',
      'sales − refunds ± movements', '3 counts']);
    expect(tone()).toContain('text-destructive');
    expect(tone()).toContain('font-bold');
    view.rerender(<ClosureStats {...defaults} blind />);
    expect(view.container.firstChild).toBeNull();
  });

  it('joins the result note with the locale separator', () => {
    render(<I18nProvider locale="en" resources={{ en: { 'common.detail_separator': ' / ' } }}><ClosureStats {...defaults} /></I18nProvider>);
    expect(note('discrepancy')).toBe('1 short / 1 over / 1 exact');
  });

  it('dashes every money tile and blanks every note while the read is unavailable', () => {
    setup({ unknown: true });
    expect(values()).toEqual(['—', '—', '—', '—', '—']);
    expect(ids.map(note)).toEqual(['', '', '', '', '']);
    expect(tone()).toContain('text-foreground');
  });

  it('omits zero result counts', () => {
    setup({ rows: [row('first'), row('second')] });
    expect(values()).toEqual(['—', '3', '£250.00', '+£40.00', '£240.00']);
    expect(note('discrepancy')).toBe('2 exact');
    expect(tone()).toContain('text-foreground');
  });

  it("dashes the summed money cells when a closure's figures are withheld", () => {
    setup({ rows: [rows[0], row('withheld', { counted: undefined })] });
    expect(values()).toEqual(['—', '3', '—', '—', '—']);
    expect(note('discrepancy')).toBe('');
    expect(tone()).not.toContain('text-destructive');
    expect(tone()).not.toContain('text-success');
    expect(note('sessions')).toBe('1 open · 2 closed');
  });

  it('dashes cash at open and activity when a row has no opening float', () => {
    setup({ rows: [rows[0], { ...rows[2], openingFloatMinor: undefined }] });
    expect(values()).toEqual(['−£2.00', '3', '—', '—', '£238.00']);
  });

  it('shows partial counts and an untoned discrepancy while more pages remain', () => {
    setup({ partial: true });
    expect(values()).toEqual(['−£0.50', '4', '£350.00', '+£60.00', '£359.50']);
    expect(note('sessions')).toBe('3 loaded · more to load');
    expect(tone()).toContain('text-foreground');
  });

  it('nothing closed yet', () => {
    setup({ rows: [], sessions: [{ ...session, countedFloatMinor: undefined }] });
    expect(values()).toEqual(['—', '1', '£60.00', '+£0.00', '—']);
    expect(note('sessions')).toBe('1 open · 0 closed');
    expect(note('cash-at-close')).toBe('nothing closed yet');
  });

  it('counts a closure with no expected cash as exact, with no discrepancy', () => {
    setup({ rows: [row('exact', { expected: {}, counted: { cash: 975 } })], sessions: [] });
    expect(note('discrepancy')).toBe('1 exact');
    expect(get('discrepancy').textContent).toBe('—');
  });

  it('uses the settled variance before the cash difference', () => {
    setup({ rows: [row('over', { variance: { cash: 150 } })] });
    expect(get('discrepancy').textContent).toBe('+£1.50');
    expect(tone()).toContain('text-success');
    expect(note('discrepancy')).toBe('1 over');
    expect(note('cash-at-close')).toBe('1 count');
  });

  it('distinguishes a missing session float from a counted zero', () => {
    const view = setup({ sessions: [{ ...session, countedFloatMinor: undefined, expectedFloatMinor: undefined }] });
    expect(values()).toEqual(['−£0.50', '4', '—', '+£60.00', '£359.50']);
    view.rerender(<ClosureStats {...defaults} sessions={[{ ...session, countedFloatMinor: 0 }]} />);
    expect(get('cash-at-open').textContent).toBe('£300.00');
  });

  it('lays out five equal cells on a wide window', () => {
    setup();
    for (const [index, id] of ids.entries()) {
      const classes = get(id).parentElement?.dataset.class?.split(' ');
      expect(classes).toContain('flex-1');
      if (index === 0) expect(classes).toContain('pl-0');
      expect(classes?.includes('border-r')).toBe(index < 4);
    }
  });

  it('wraps to a full-width first cell on a narrow window', () => {
    dimensions = { ...tablet, width: 375 };
    setup();
    for (const [index, id] of ids.entries()) {
      const classes = get(id).parentElement?.dataset.class?.split(' ');
      expect(classes).toContain(index === 0 ? 'w-full' : 'w-1/2');
      expect(classes?.includes('border-t')).toBe(index > 0);
      expect(classes?.includes('border-r')).toBe(index % 2 === 1);
    }
  });
});

describe.each([[1280, 800], [390, 844]])('R9 reports in another or an unknown currency (%i x %i)', (width, height) => {
  const left = (id: string, currencyMismatch: 'other' | 'unknown'): ClosureRow =>
    ({ ...row(id, { currencyMismatch, expected: undefined, counted: undefined }), openingFloatMinor: undefined });
  const show = (shown: ClosureRow[], sessions = [session]) => { dimensions = { ...tablet, width, height }; setup({ rows: shown, sessions }); };

  it('one of three is left out of the money, counted as a session, and every money cell says so', () => {
    show([rows[0], left('left', 'other'), rows[1]]);
    expect(values()).toEqual(['−£0.50', '4', '£250.00', '+£40.00', '£239.50']);
    expect(ids.map(note)).toEqual(['1 short · 1 over · 1 report left out', '1 open · 3 closed', 'floats · 1 report left out',
      'sales − refunds ± movements · 1 report left out', '2 counts · 1 report left out']);
  });

  it('all left out: dashes, and how many', () => {
    show([left('a', 'other'), left('b', 'unknown')]);
    expect(values()).toEqual(['—', '3', '—', '—', '—']);
    expect(ids.map(note)).toEqual(['2 reports left out', '1 open · 2 closed', 'floats · 2 reports left out',
      'sales − refunds ± movements · 2 reports left out', '2 reports left out']);
  });

  it("one left out beside a report whose figures are withheld: today's dash", () => {
    show([rows[0], left('left', 'unknown'), row('withheld', { counted: undefined })]);
    expect(values()).toEqual(['—', '4', '—', '—', '—']);
    expect(note('discrepancy')).toBe('1 report left out');
  });
});
