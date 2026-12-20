import { cleanup, fireEvent, render, renderHook, screen, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { formatMoney } from '@tallyui/core';
import { PortalHost } from '@tallyui/primitives';
import { CartFoot } from '../cart';
import { I18nProvider, useT } from '../i18n';
import { decimalRows } from '../input/decimal-entry';
import { LinePopover } from '../sale/line-popover';
import { BackspaceIcon } from '../ui/icon/backspace-icon';

const resources = { fr: {
  'common.decimal_point': 'Virgule décimale',
  'common.backspace': 'Effacer le dernier chiffre',
  'pos_cart.checkout': 'Passer à la caisse {order_total}',
  'pos_cart.more_actions': "Plus d'actions",
} };
const wrapper = ({ children }: { children: ReactNode }) => <I18nProvider locale="fr" resources={resources}>{children}</I18nProvider>;

afterEach(cleanup);

it('K1: names the decimal and backspace keys in French', () => {
  const { result } = renderHook(() => useT(), { wrapper });
  expect(decimalRows(result.current, 2).at(-1)?.map((key) => key.label))
    .toEqual(['Virgule décimale', '0', 'Effacer le dernier chiffre']);
});

it('K2: pairs the wide zero with French backspace for whole numbers', () => {
  const { result } = renderHook(() => useT(), { wrapper });
  expect(decimalRows(result.current, 0).at(-1)).toEqual([
    { name: '0', label: '0', span: 2 },
    { name: 'backspace', label: 'Effacer le dernier chiffre', icon: BackspaceIcon },
  ]);
});

it('K3: keeps the English key names without a provider', () => {
  const { result } = renderHook(() => useT());
  expect(decimalRows(result.current, 2).at(-1)?.map((key) => key.label))
    .toEqual(['Decimal point', '0', 'Delete last digit']);
});

it('K4: exposes French key names in the price popover', () => {
  render(<><LinePopover kind="price" lineName="Shirt" currency="EUR" value={1250} onApply={() => null} /><PortalHost /></>, { wrapper });
  fireEvent.click(screen.getByRole('button', { name: 'Edit price of Shirt' }));
  const dialog = within(screen.getByRole('dialog'));
  expect(dialog.getByRole('button', { name: 'Virgule décimale' })).toBeTruthy();
  expect(dialog.getByRole('button', { name: 'Effacer le dernier chiffre' })).toBeTruthy();
});

it('K5: names the cart menu and its trigger in French', () => {
  render(<CartFoot total={{ amount: 3125, currency: 'EUR' }} onCheckout={vi.fn()}
    more={{ label: 'Order details', onPress: vi.fn() }} actions={[{ label: 'Add note', onPress: vi.fn() }]} />, { wrapper });
  fireEvent.click(screen.getByRole('button', { name: "Plus d'actions" }));
  expect(screen.getByRole('menu', { name: "Plus d'actions" })).toBeTruthy();
});

it('K6: reads the Checkout label from the catalogue in French', () => {
  render(<CartFoot total={{ amount: 3125, currency: 'EUR' }} onCheckout={vi.fn()} />, { wrapper });
  expect(screen.getByTestId('cart-checkout').textContent)
    .toBe(`Passer à la caisse ${formatMoney({ amount: 3125, currency: 'EUR' })}`);
});

it('K7: keeps the English Checkout label without a provider', () => {
  render(<CartFoot total={{ amount: 3125, currency: 'EUR' }} onCheckout={vi.fn()} />);
  expect(screen.getByTestId('cart-checkout').textContent)
    .toBe(`Checkout ${formatMoney({ amount: 3125, currency: 'EUR' })}`);
});
