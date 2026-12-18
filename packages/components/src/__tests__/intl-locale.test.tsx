import { cleanup, render } from '@testing-library/react';
import { Text } from 'react-native';
import { afterEach, expect, it } from 'vitest';
import { I18nProvider, useIntlLocale } from '../i18n';
import { dayLabel, rangeLabel } from '../reports/date-range-menu';

afterEach(cleanup);

function Probe() {
  return <Text>{useIntlLocale()}</Text>;
}

it.each([['pt_PT_ao90', 'pt'], ['fr_CA', 'fr-CA'], ['x_FR', 'en']])('resolves %s to %s for Intl', (locale, expected) => {
  const { container } = render(<I18nProvider locale={locale}><Probe /></I18nProvider>);
  expect(container.textContent).toBe(expected);
});

it('an empty locale renders English instead of throwing', () => {
  const { container } = render(<I18nProvider locale=""><Probe /></I18nProvider>);
  expect(container.textContent).toBe('en');
});

it('uses English without a provider', () => {
  expect(render(<Probe />).container.textContent).toBe('en');
});

it.each([['ja', '9月'], ['zh', '9月'], ['ko', '9월'], ['en', 'Sep']])('uses plain day numbers before the %s month', (locale, month) => {
  expect(dayLabel('2026-09-11', locale)).toBe(`11 ${month}`);
  expect(rangeLabel({ from: '2026-09-03', to: '2026-09-11' }, locale)).toBe(`3–11 ${month}`);
});

it('keeps day-month order in English', () => {
  expect(dayLabel('2026-11-10', 'en')).toBe('10 Nov');
});
