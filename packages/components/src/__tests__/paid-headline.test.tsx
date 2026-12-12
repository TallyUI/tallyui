import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { I18nProvider } from '../i18n';
import { PaidHeadline, type PaidHeadlineTender } from '../sale/paid-headline';

// #1955 Q3: the paid headline on its own; amounts arrive formatted from the caller.
afterEach(() => cleanup());

const show = (props: { change?: string; tenders?: readonly PaidHeadlineTender[] }) =>
  render(<I18nProvider locale="en"><PaidHeadline {...props} /></I18nProvider>);
const text = (id: string) => screen.getByTestId(id).textContent;
const absent = (id: string) => expect(screen.queryByTestId(id)).toBeNull();

it('P1: change with one tender is the change hero alone', () => {
  show({ change: '€7.50', tenders: [{ key: 'a', title: 'Cash', amount: '€20.00' }] });
  expect(text('tender-change')).toBe('Change €7.50');
  absent('tender-paid-in-full');
  absent('tender-paid-tenders');
});

it('P2: card only, no change, is Paid in full with no sub-line', () => {
  show({ tenders: [{ key: 'a', title: 'Card', amount: '€12.50' }] });
  expect(text('tender-paid-in-full')).toBe('Paid in full');
  absent('tender-change');
  absent('tender-paid-tenders');
});

it('P3: no change and no tenders prop is Paid in full with no sub-line', () => {
  show({});
  expect(text('tender-paid-in-full')).toBe('Paid in full');
  absent('tender-change');
  absent('tender-paid-tenders');
});

it('P4: a split with change keeps the change hero and lists the tenders', () => {
  show({ change: '€2.50', tenders: [{ key: 'a', title: 'Card', amount: '€10.00' }, { key: 'b', title: 'Cash', amount: '€5.00' }] });
  expect(text('tender-change')).toBe('Change €2.50');
  absent('tender-paid-in-full');
  expect(text('tender-paid-tenders')).toBe('Card €10.00 · Cash €5.00');
});

it('P5: an exact split is Paid in full and lists the tenders', () => {
  show({ tenders: [{ key: 'a', title: 'Card', amount: '€6.00' }, { key: 'b', title: 'Cash', amount: '€6.50' }] });
  expect(text('tender-paid-in-full')).toBe('Paid in full');
  absent('tender-change');
  expect(text('tender-paid-tenders')).toBe('Card €6.00 · Cash €6.50');
});

it('P6: amounts render verbatim, whatever their currency or shape', () => {
  show({ change: '12,50 kr', tenders: [{ key: 'a', title: 'Card', amount: 'JPY 1250' }, { key: 'b', title: 'Cash', amount: '12,50 kr' }] });
  expect(text('tender-change')).toBe('Change 12,50 kr');
  expect(text('tender-paid-tenders')).toBe('Card JPY 1250 · Cash 12,50 kr');
});

it('P7: the tender list takes the locale separator', () => {
  render(<I18nProvider locale="en" resources={{ en: { 'common.detail_separator': ' / ' } }}>
    <PaidHeadline change="€2.50" tenders={[{ key: 'a', title: 'Card', amount: '€10.00' }, { key: 'b', title: 'Cash', amount: '€5.00' }]} />
  </I18nProvider>);
  expect(text('tender-paid-tenders')).toBe('Card €10.00 / Cash €5.00');
});
