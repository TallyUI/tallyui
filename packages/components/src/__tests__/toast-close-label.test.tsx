import { act, cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { I18nProvider } from '../i18n';
import { AddedToCartToast } from '../shell/added-to-cart-toast';
import { ConnectivityToast } from '../shell/connectivity-toast';
import { SaleWarningToast } from '../shell/sale-warning-toast';

afterEach(() => { cleanup(); vi.useRealTimers(); });

it.each([['en', 'Close'], ['fr', 'Fermer']])('uses the %s catalogue to name each toast close control', (locale, label) => {
  vi.useFakeTimers();
  const toasts = (offline: boolean, event: boolean) => (
    <I18nProvider locale={locale} resources={{ fr: { 'common.close': 'Fermer' } }}>
      <ConnectivityToast state={offline ? 'offline' : 'online'} />
      <AddedToCartToast added={event ? { key: 1, name: 'Mug' } : null} />
      <SaleWarningToast warning={event ? { kind: 'backorder', name: 'Mug', seq: 1 } : null} />
    </I18nProvider>
  );
  const { rerender } = render(toasts(false, false));
  rerender(toasts(true, false));
  act(() => { vi.advanceTimersByTime(5_000); });
  rerender(toasts(true, true));
  for (const id of ['connectivity-toast', 'added-to-cart-toast', 'sale-warning-toast']) {
    expect(within(screen.getByTestId(id)).getByLabelText(label)).toBeTruthy();
  }
});
