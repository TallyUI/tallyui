import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { I18nProvider } from '../i18n';
import { CheckoutTitle } from '../sale/checkout-title';

afterEach(cleanup);

const fr = { 'common.guest': 'Invité', 'pos_checkout.today': 'Aujourd’hui', 'common.detail_separator': ' – ' };
const order = { id: 'order_0123456789abcdef', customer: null, createdAt: '2026-12-01T15:07:00' };
const now = new Date('2026-12-01T18:00:00');

describe('CheckoutTitle copy', () => {
  it.each([
    ['same-day guest', {}, '89abcdef – Invité – Aujourd’hui – 15:07'],
    ['named customer', { customer: { name: 'Ada Lovelace' } }, '89abcdef – Ada Lovelace – Aujourd’hui – 15:07'],
    ['previous day', { createdAt: '2026-11-30T09:05:00' }, '89abcdef – Invité – 30 Nov – 09:05'],
  ] as const)('renders the %s title with a French catalogue', (_label, fields, expected) => {
    render(
      <I18nProvider locale="fr" resources={{ fr }}>
        <CheckoutTitle order={{ ...order, ...fields }} locale="en-GB" hour12={false} now={now} />
      </I18nProvider>,
    );
    expect(screen.getByTestId('checkout-title').textContent).toBe(expected);
  });

  it('uses English without a provider', () => {
    render(<CheckoutTitle order={order} locale="en-GB" hour12={false} now={now} />);
    expect(screen.getByTestId('checkout-title').textContent).toBe('89abcdef · Guest · Today · 15:07');
  });
});
