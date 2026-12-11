import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { PortalHost } from '@tallyui/primitives';
import { I18nProvider } from '../i18n';
import { TaxCalculationSettings, type TaxCalculationSettingsProps } from '../settings';

const fr = { fr: {
  'tax_settings.calculation': 'Calcul',
  'tax_settings.calculate_based_on': 'Calculer la taxe selon',
  'tax_settings.select_based_on': 'Choisir la base de calcul',
  'tax_settings.option_shipping': 'Adresse de livraison du client',
  'tax_settings.option_billing': 'Adresse de facturation du client',
  'tax_settings.option_base': 'Adresse de la boutique',
  'tax_settings.standard': 'Standard (fr)',
  'tax_settings.yes': 'Oui',
  'tax_settings.no': 'Non',
  'tax_settings.set_in_woocommerce': 'Défini dans WooCommerce',
  'tax_settings.prices_entered_with_tax': 'Prix saisis TTC',
  'tax_settings.shipping_tax_class': 'Classe de taxe de livraison',
  'tax_settings.based_on_cart_items': 'Selon les articles du panier',
  'tax_settings.round_at_subtotal': 'Arrondir la taxe au sous-total',
} };

afterEach(cleanup);

function setup(props: Partial<TaxCalculationSettingsProps> = {}) {
  render(<I18nProvider locale="fr" resources={fr}>
    <TaxCalculationSettings taxBasedOn="base" {...props} />
    <PortalHost />
  </I18nProvider>);
}

const value = (id: string) => screen.getByTestId(`settings-tax-locked-${id}-value`).textContent;

it('translates the heading, row label, trigger and ordered tax bases', () => {
  setup({ onTaxBasedOnChange: vi.fn() });
  expect(screen.getByText('Calcul')).toBeTruthy();
  expect(screen.getByText('Calculer la taxe selon')).toBeTruthy();
  const trigger = screen.getByTestId('settings-tax-based-on');
  expect(trigger.getAttribute('aria-label')).toBe('Calculer la taxe selon');
  expect(trigger.textContent).toContain('Adresse de la boutique');
  fireEvent.click(trigger);
  expect(screen.getAllByRole('option').map((option) => option.textContent)).toEqual([
    'Adresse de livraison du client', 'Adresse de facturation du client', 'Adresse de la boutique',
  ]);
});

it('translates the placeholder when there is no matching tax base', () => {
  setup({ taxBasedOn: 'nope' as TaxCalculationSettingsProps['taxBasedOn'] });
  expect(screen.getByTestId('settings-tax-based-on').textContent).toContain('Choisir la base de calcul');
});

it('translates the locked labels, values and plain WooCommerce descriptions', () => {
  setup({ pricesIncludeTax: true, shippingTaxClass: 'inherit', taxRoundAtSubtotal: false });
  expect(screen.getByText('Prix saisis TTC')).toBeTruthy();
  expect(screen.getByText('Classe de taxe de livraison')).toBeTruthy();
  expect(screen.getByText('Arrondir la taxe au sous-total')).toBeTruthy();
  expect(value('prices_include_tax')).toBe('Oui');
  expect(value('shipping_tax_class')).toBe('Selon les articles du panier');
  expect(value('tax_round_at_subtotal')).toBe('Non');
  expect(screen.getAllByText('Défini dans WooCommerce')).toHaveLength(3);
  expect(screen.queryAllByRole('link')).toHaveLength(0);
});

it.each([
  ['', 'Standard (fr)'], ['standard', 'Standard (fr)'], ['reduced-rate', 'Reduced rate'],
])('displays the shipping tax class %j as %j', (shippingTaxClass, expected) => {
  setup({ shippingTaxClass });
  expect(value('shipping_tax_class')).toBe(expected);
});

it('translates the WooCommerce link when the callback is provided', () => {
  setup({ pricesIncludeTax: true, onOpenStoreTaxSettings: vi.fn() });
  expect(screen.getByRole('link', { name: 'Défini dans WooCommerce' })).toBeTruthy();
});
