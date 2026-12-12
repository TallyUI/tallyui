import { renderHook } from '@testing-library/react';
import { createElement } from 'react';
import { expect, it } from 'vitest';
import { I18nProvider, useT } from '../i18n';
import { errorText } from '../lib/error-text';

class FooError extends Error {
  name = 'FooError';
}

it("shows an Error subclass's message without its class name", () => {
  const t = renderHook(() => useT()).result.current;
  expect(errorText(t, new FooError('Finish first'))).toBe('Finish first');
});

it('falls back to a generic line for an Error with no message', () => {
  const t = renderHook(() => useT()).result.current;
  expect(errorText(t, new Error(''))).toBe('Something went wrong');
});

it('shows a thrown string as it is', () => {
  const t = renderHook(() => useT()).result.current;
  expect(errorText(t, 'offline')).toBe('offline');
});

it('translates the empty-message fallback but preserves a nonempty message', () => {
  const resources = { fr: { 'common.something_went_wrong': 'Une erreur est survenue' } };
  const t = renderHook(() => useT(), {
    wrapper: ({ children }) => createElement(I18nProvider, { locale: 'fr', resources, children }),
  }).result.current;
  expect(errorText(t, new Error(''))).toBe('Une erreur est survenue');
  expect(errorText(t, new Error('x'))).toBe('x');
});
