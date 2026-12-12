import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PortalHost } from '@tallyui/primitives';
import type { TaxDerivation } from '@tallyui/pos';
import { I18nProvider } from '../i18n';
import { TaxBasedOn, type TaxBasedOnProps } from '../tax';

afterEach(cleanup);

const sydney = { country: 'AU', state: 'NSW', city: 'Sydney', postcode: '2000' };
const base: TaxDerivation = {
  taxBasedOn: 'base', addressUsed: 'base', fromOrder: false, location: sydney, fallback: null, failure: null, noRateCause: null,
  classes: [
    { slug: 'standard', name: 'Standard', percent: '10%', rates: [{ id: 1, name: 'GST', percent: '10%', why: { field: 'country', country: 'AU' } }] },
    { slug: 'reduced-rate', name: 'Reduced rate', percent: '5.04%', rates: [
      { id: 4, name: 'NY State', percent: '4%', why: { field: 'state' } },
      { id: 5, name: 'NY Local', percent: '1%', why: { field: 'postcode', pattern: '90*, 100*' } }] },
  ],
};
const failed = (extra: Partial<TaxDerivation>): TaxDerivation => ({ ...base, failure: 'rates', classes: [], ...extra });

const fr = { fr: {
  'tax_settings.option_shipping': 'Adresse de livraison du client',
  'tax_settings.option_billing': 'Adresse de facturation du client',
  'tax_settings.option_base': 'Adresse de base de la boutique',
  'common.country': 'Pays',
  'common.detail_separator': ' – ',
  'common.state': 'Région',
  'common.city': 'Ville',
  'common.postcode': 'Code postal',
  'tax_based_on.title': 'Base de calcul de la taxe',
  'tax_based_on.trigger_label': 'Taxe calculée sur : {setting}',
  'tax_based_on.value_base': 'Base de la boutique',
  'tax_based_on.calculated_from': 'Calculée à partir de',
  'tax_based_on.change_setting': 'Modifier dans Réglages › Taxe',
  'tax_based_on.no_address': 'Aucune adresse sur la commande',
  'tax_based_on.no_shipping_address': "Cette commande n'a pas d'adresse de livraison, aucun taux ne peut correspondre",
  'tax_based_on.no_billing_address': "Cette commande n'a pas d'adresse de facturation, aucun taux ne peut correspondre",
  'tax_based_on.add_address_hint': 'Ajoutez un client avec une adresse, ou modifiez le réglage',
  'tax_based_on.order_address': 'Adresse de la commande',
  'tax_based_on.shop_address': 'Adresse de la boutique',
  'tax_based_on.fallback_shipping_to_billing': "Pas d'adresse de livraison : la taxe utilise l'adresse de facturation",
  'tax_based_on.fallback_shipping_to_shop': "Ni livraison ni facturation : la taxe utilise l'adresse de la boutique",
  'tax_based_on.fallback_billing_to_shop': "Pas d'adresse de facturation : la taxe utilise l'adresse de la boutique",
  'tax_based_on.matching_rates': 'Taux correspondants',
  'tax_based_on.none': 'Aucun',
  'tax_based_on.no_matching_rate': 'Aucun taux ne correspond',
  'tax_based_on.rates_not_covered': 'Les taux de la boutique pour {country} ne couvrent pas cette adresse',
  'tax_based_on.no_rate_for_country': "La boutique n'a aucun taux pour {country}",
  'tax_based_on.no_rate': "La boutique n'a aucun taux pour cette adresse",
  'tax_based_on.add_rate_hint': 'Ajoutez-en un dans WooCommerce › Taxe, ou modifiez le réglage',
  'tax_based_on.why_postcode': 'code postal {pattern}',
  'tax_based_on.why_country': 'partout en {country}',
  'tax_based_on.why_anywhere': 'partout',
  'tax_based_on.view_all_rates': 'Voir tous les taux de taxe',
} };

function open(derivation: TaxDerivation, props: Partial<TaxBasedOnProps> = {}, beforeClick?: () => void) {
  render(<I18nProvider locale="fr" resources={fr}>
    <TaxBasedOn derivation={derivation} {...props} /><PortalHost />
  </I18nProvider>);
  beforeClick?.();
  fireEvent.click(screen.getByTestId('tax-based-on-trigger'));
}
const step = (n: number) => screen.getByTestId(`tax-based-on-step-${n}`).textContent;

describe('TaxBasedOn copy', () => {
  it('translates the trigger, popover and matching rates for the shop base', () => {
    open(base, { onChangeSetting: vi.fn(), onViewAllRates: vi.fn() }, () => {
      expect(screen.getByTestId('tax-based-on-trigger').getAttribute('aria-label')).toBe('Taxe calculée sur : Adresse de base de la boutique');
      expect(screen.getByTestId('tax-based-on-value').textContent).toBe('Base de la boutique');
    });
    expect(screen.getByTestId('tax-based-on-content').getAttribute('aria-label')).toBe('Base de calcul de la taxe');
    expect(step(1)).toBe('Calculée à partir deAdresse de base de la boutiqueModifier dans Réglages › Taxe');
    expect(step(2)).toContain('Adresse de la boutique');
    expect(step(2)).toContain('PaysAURégionNSWVilleSydneyCode postal2000');
    expect(screen.getByTestId('tax-based-on-rate-1').textContent).toBe('GST – partout en Australia (AU)10%');
    expect(screen.getByTestId('tax-based-on-rate-5').textContent).toBe('NY Local – code postal 90*, 100*1%');
    expect(step(3)).toContain('Taux correspondants');
    expect(screen.getByTestId('tax-based-on-view-all').textContent).toContain('Voir tous les taux de taxe');
  });

  it.each([
    ['shipping', 'Adresse de livraison du client'], ['billing', 'Adresse de facturation du client'],
  ] as const)('translates the %s order address and an unrestricted rate', (taxBasedOn, value) => {
    open({ ...base, taxBasedOn, fromOrder: true, addressUsed: taxBasedOn,
      classes: [{ slug: 'standard', name: 'Standard', percent: '0%', rates: [{ id: 2, name: 'Any', percent: '0%', why: { field: 'anywhere' } }] }],
    });
    expect(screen.getByTestId('tax-based-on-value').textContent).toBe(value);
    expect(step(2)).toContain('Adresse de la commande');
    expect(screen.getByTestId('tax-based-on-rate-2').textContent).toBe('Any – partout0%');
  });

  it.each([
    ['shipping-to-billing', 'shipping', "Pas d'adresse de livraison : la taxe utilise l'adresse de facturation"],
    ['shipping-to-shop', 'shipping', "Ni livraison ni facturation : la taxe utilise l'adresse de la boutique"],
    ['billing-to-shop', 'billing', "Pas d'adresse de facturation : la taxe utilise l'adresse de la boutique"],
  ] as const)('translates the %s fallback note', (fallback, taxBasedOn, note) => {
    open({ ...base, taxBasedOn, fallback });
    expect(step(2)).toContain(note);
  });

  it.each([
    ['shipping', "Cette commande n'a pas d'adresse de livraison, aucun taux ne peut correspondre"],
    ['billing', "Cette commande n'a pas d'adresse de facturation, aucun taux ne peut correspondre"],
  ] as const)('translates the missing %s address and empty rates', (taxBasedOn, title) => {
    open(failed({ taxBasedOn, failure: 'address', location: { country: '', state: '', city: '', postcode: '' } }));
    expect(step(2)).toContain(`Aucune adresse sur la commande${title}Ajoutez un client avec une adresse, ou modifiez le réglage`);
    expect(step(3)).toBe('Taux correspondantsAucun');
  });

  it.each([
    ['no-country', "La boutique n'a aucun taux pour cette adresse"],
    ['not-covered', 'Les taux de la boutique pour Australia (AU) ne couvrent pas cette adresse'],
    ['no-rate-for-country', "La boutique n'a aucun taux pour Australia (AU)"],
  ] as const)('translates the %s rate failure', (noRateCause, title) => {
    open(failed({ noRateCause }));
    expect(step(3)).toBe(`Aucun taux ne correspond${title}Ajoutez-en un dans WooCommerce › Taxe, ou modifiez le réglage`);
  });
});
