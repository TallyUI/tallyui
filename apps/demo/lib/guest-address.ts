import { woocommerceTax, type StoreSettings } from '@tallyui/core';
import {
  TAX_ADDRESS_ORDER_CREATE_VERSION, addressTenderRefusal, saleTaxContexts,
  type CustomerSummary, type Payment, type SaleAddresses, type SaleAddressSource, type SaleTaxContext, type SaleTaxInput,
} from '@tallyui/pos';

const wooRate = (id: number, country: string, rate: string, name: string): woocommerceTax.WooTaxRate => ({
  id, country, state: '', postcode: '', city: '', postcodes: [], cities: [], rate, name,
  priority: 1, compound: false, shipping: true, order: id, class: 'standard',
});

/** The guest-address demo's store (use-sale-guest-addresses.test.tsx's, in GBP): prices exclude tax, 20% VAT at the London
 * base, and a rate table that also places AU (10%). Taxed on billing, so a billing-only address re-taxes. */
export const guestAddressSettings: StoreSettings = {
  currency: 'GBP', pricesIncludeTax: false, taxRatesPpm: { default: 200000 },
  taxRates: { standard: [{ id: 1, code: 'GB-VAT-1', label: 'VAT', rate: '20.0000', priority: 1, compound: false, shipping: true }] },
  taxRounding: { granularity: 'woocommerce', roundAtSubtotal: false }, taxClassSlugs: ['standard'], shippingTaxClass: 'inherit',
  taxBasedOn: 'billing', baseTaxAddress: { country: 'GB', state: '', city: 'London', postcode: 'SW1A 1AA' },
  taxRateTable: [wooRate(1, 'GB', '20.0000', 'VAT'), wooRate(2, 'AU', '10.0000', 'GST')],
};

/** The country this demo's platform cannot place in a tax zone: its `taxContextFor` marks a US address `unknown`. */
export const UNKNOWN_COUNTRY = 'US';

/** The demo platform's `taxContextFor`: WooCommerce matching through pos's saleTaxContexts (as on order.create 8), except that
 * an address in UNKNOWN_COUNTRY gets the store's base context marked `unknown` (VP-5.2 D4). Build it once per settings. */
export function demoTaxContextFor(settings: StoreSettings): (input: SaleTaxInput) => SaleTaxContext {
  const known = saleTaxContexts(settings, { orderCreateVersion: TAX_ADDRESS_ORDER_CREATE_VERSION });
  return (input) => input?.billing?.country === UNKNOWN_COUNTRY || input?.shipping?.country === UNKNOWN_COUNTRY
    ? { ...known(null), unknown: true } : known(input);
}

/** useSale's private taxInput (use-sale.ts): the customer as picked with no addresses given; a guest's addresses, or null
 * with none; otherwise the customer without their own billing and shipping, with the sale's addresses. */
function taxInput(customer: CustomerSummary | null, addresses?: SaleAddresses): SaleTaxInput {
  if (!addresses) return customer;
  if (!customer) return addresses.billing || addresses.shipping ? addresses : null;
  const { billing: _billing, shipping: _shipping, ...rest } = customer;
  return { ...rest, ...addresses };
}

/**
 * Why the sale's address cannot be added or edited now: ADDRESS_ZONE_UNKNOWN where useSale would refuse tender for it, else null.
 * Mirrors use-sale.ts zoneRefusal; the hook stays the authority (its refusal is what blocks tender). This is the hint shown
 * before the cashier tries. Only the zone reason: a money-live address change is left to the hook's own refusal on Done.
 */
export function addressDisabledReason(
  sale: { stage: { kind: string }; order: { payments: readonly Payment[] }; addresses: SaleAddresses; addressSource: SaleAddressSource | undefined },
  customer: CustomerSummary | null,
  taxContextFor: (input: SaleTaxInput) => SaleTaxContext,
  orderCreate: number | undefined,
): string | null {
  const current = taxInput(customer, sale.addresses);
  const cleared = taxInput(customer, customer ? {} : undefined);
  return addressTenderRefusal({ stage: sale.stage, payments: sale.order.payments, addresses: sale.addresses, addressSource: sale.addressSource },
    taxContextFor(current), taxContextFor(cleared), orderCreate);
}
