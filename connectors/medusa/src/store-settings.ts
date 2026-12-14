import { ConnectorUnauthorizedError, noResponse, StoreSettingsError } from '@tallyui/core';
import type { StoreSettings, StoreSettingsChoice, StoreTaxRate, SyncContext } from '@tallyui/core';
import { overrideTaxRatesPpm } from './tax-overrides';
import { provinceRates, provinceTaxRatesPpm, TAX_KEYS } from './tax-provinces';

type Store = { id: string; default_region_id: string | null };
type Country = { iso_2: string };
type Region = { id: string; name: string; currency_code: string; countries?: Country[] };
type PricePreference = { attribute: string; value: string; is_tax_inclusive: boolean };
type SalesChannel = { id: string; name: string };
type ApiKey = { id: string; title: string; token: string; revoked_at: string | null; sales_channels?: SalesChannel[] };
type TaxRate = {
  id: string;
  name: string | null;
  code: string | null;
  rate: number | null;
  is_default: boolean;
  is_combinable?: boolean;
  rules?: { reference: string; reference_id: string }[];
};
type TaxRegion = { id: string; country_code: string; province_code: string | null; parent_id?: string | null; tax_rates?: TaxRate[] };

const TAX_REGIONS_PAGE_SIZE = 100;
// As Woo's rate list: at most 100 pages, so a misbehaving count can never loop for ever.
const MAX_TAX_REGION_PAGES = 100;

/** Except for 401/403 (`ConnectorUnauthorizedError`), a non-OK response becomes `StoreSettingsError('failed')`, carrying the HTTP status and Medusa's own `message`. */
async function get(context: SyncContext, path: string): Promise<any> {
  const response = await (context.fetch ?? globalThis.fetch)(`${context.baseUrl}${path}`, {
    headers: { ...context.headers, 'Content-Type': 'application/json' },
    signal: context.signal,
  }).catch(noResponse);
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    if (response.status === 401 || response.status === 403) throw new ConnectorUnauthorizedError(`Medusa store settings request failed (HTTP ${response.status})${body?.message ? `: ${body.message}` : ''}`, response.status as 401 | 403);
    throw new StoreSettingsError('failed', `Medusa store settings request failed (HTTP ${response.status})${body?.message ? `: ${body.message}` : ''}`);
  }
  return response.json();
}

function resolveRegion(regions: Region[], store: Store | undefined, choice?: StoreSettingsChoice): Region {
  const region =
    (choice?.region && regions.find((r) => r.id === choice.region)) ||
    (store?.default_region_id && regions.find((r) => r.id === store.default_region_id)) ||
    (regions.length === 1 ? regions[0] : undefined);
  // A chosen region that no longer resolves falls through the same ladder, and ends here too: choice_required, never failed.
  if (!region) throw new StoreSettingsError('choice_required', 'Medusa has more than one region; choose one', { regions: regions.map((r) => ({ id: r.id, name: r.name })) });
  return region;
}

// A cashier-facing name, never the key's own token: its sales channel names (blank ones don't
// count), joined in order; a key with none falls back to its (developer-facing) title.
function channelName(key: ApiKey): string {
  const names = (key.sales_channels ?? []).map((c) => c.name).filter((name) => name?.trim());
  return names.length > 0 ? names.join(', ') : key.title;
}

/**
 * Every tax region's rates, in Medusa's order, for an app's "View all tax rates" table (#673).
 * Product override rules also supply the connector's tax-override index.
 */
async function allMedusaTaxRates(context: SyncContext): Promise<StoreTaxRate[]> {
  const rates: StoreTaxRate[] = [];
  for (let page = 0; page < MAX_TAX_REGION_PAGES; page++) {
    const offset = page * TAX_REGIONS_PAGE_SIZE;
    const res = await get(context, `/admin/tax-regions?limit=${TAX_REGIONS_PAGE_SIZE}&offset=${offset}&fields=id,country_code,province_code,parent_id,*tax_rates,*tax_rates.rules`);
    const regions: TaxRegion[] = res.tax_regions ?? [];
    for (const region of regions) {
      for (const rate of region.tax_rates ?? []) {
        if (rate.rate == null && !rate.rules?.length) continue; // Medusa charges 0% for a null rate with rules.
        rates.push({
          id: rate.id,
          name: rate.name || rate.code || rate.id,
          rate: String(rate.rate ?? 0),
          // Codes as Medusa stores them (lower case); the app formats them.
          location: region.province_code !== null ? { country: region.country_code, region: region.province_code } : { country: region.country_code },
          ...(rate.rules?.length ? { rules: rate.rules.map((r) => ({ reference: r.reference, referenceId: r.reference_id })) } : {}),
        });
      }
    }
    if (regions.length < TAX_REGIONS_PAGE_SIZE || offset + regions.length >= res.count) break;
  }
  return rates;
}

/**
 * Reads the store's currency, tax inclusivity and location tax rate, the
 * publishable-key channel, and once every choice is made, every tax region's
 * rates (`allTaxRates`), from Medusa's admin API only (TV4b). Read-only
 * (ADR-048). Region, then country, then channel: the first ambiguity that
 * needs a choice reports every choice known at that point, so the app asks
 * once.
 */
export const medusaStoreSettings = async (context: SyncContext, choice?: StoreSettingsChoice, options: { stockLocationId?: string } = {}): Promise<StoreSettings> => {
  const [storeRes, regionsRes, pricePrefRes, apiKeysRes] = await Promise.all([
    get(context, '/admin/stores?fields=id,default_region_id'),
    get(context, '/admin/regions?limit=1000&fields=id,name,currency_code,*countries'),
    get(context, '/admin/price-preferences?limit=1000'),
    get(context, '/admin/api-keys?type=publishable&limit=1000&fields=id,title,token,revoked_at,sales_channels.id,sales_channels.name'),
  ]);

  const regions: Region[] = regionsRes.regions ?? [];
  const region = resolveRegion(regions, storeRes.stores?.[0], choice);

  const pricePreferences: PricePreference[] = pricePrefRes.price_preferences ?? [];
  const pref =
    pricePreferences.find((p) => p.attribute === 'region_id' && p.value === region.id) ??
    pricePreferences.find((p) => p.attribute === 'currency_code' && p.value === region.currency_code);
  const pricesIncludeTax = pref?.is_tax_inclusive ?? false;

  const countries = region.countries ?? [];
  const chosenCountry = choice?.country?.toLowerCase();
  // A chosen country outside the region is a mismatch, never silently replaced: the tax rate would differ from what the server charges.
  const countryCode = chosenCountry ? countries.find((c) => c.iso_2.toLowerCase() === chosenCountry)?.iso_2 : countries.length === 1 ? countries[0]!.iso_2 : undefined;

  const apiKeys: ApiKey[] = apiKeysRes.api_keys ?? [];
  const availableKeys = apiKeys.filter((k) => !k.revoked_at);
  // No publishable key at all is a store misconfiguration, not a choice the app can offer.
  if (availableKeys.length === 0) throw new StoreSettingsError('failed', 'Medusa has no publishable API key; create one in the admin');
  const channelKey =
    (choice?.channel && availableKeys.find((k) => k.id === choice.channel)) ||
    (availableKeys.length === 1 ? availableKeys[0] : undefined);

  if (countryCode === undefined || !channelKey) {
    const message = chosenCountry && countryCode === undefined ? "the chosen country isn't in this region; choose a country" : 'Medusa needs a country and/or sales channel choice';
    throw new StoreSettingsError('choice_required', message, {
      countries: countries.map((c) => c.iso_2.toLowerCase()),
      channels: availableKeys.map((k) => ({ id: k.id, name: channelName(k) })),
    });
  }

  const location = options.stockLocationId ? await get(context, `/admin/stock-locations/${encodeURIComponent(options.stockLocationId)}?fields=id,*address`) : undefined;
  const address = location?.stock_location?.address;
  // Medusa taxes the shipping address, supplied by the till's stock location (get-item-tax-lines.js:7-32).
  let taxCountry = countryCode.toLowerCase();
  if (options.stockLocationId) {
    if (typeof address?.country_code !== 'string' || !address.country_code) throw new StoreSettingsError('failed', "the till's stock location has no address with a country; set it in Medusa");
    taxCountry = address.country_code.toLowerCase();
    // medusapos picks a same-currency region covering the location (sale-region.ts, plan.ts:110-111).
    if (!regions.some((candidate) => candidate.currency_code === region.currency_code && candidate.countries?.some((country) => country.iso_2.toLowerCase() === taxCountry))) {
      throw new StoreSettingsError('failed', `the till's stock location is in ${taxCountry.toUpperCase()}, which no ${region.currency_code.toUpperCase()} region covers; Medusa refuses POS orders there`);
    }
  }

  const [taxRegionsRes, allTaxRates] = await Promise.all([
    get(context, `/admin/tax-regions?country_code=${encodeURIComponent(taxCountry)}&limit=1000&fields=id,country_code,province_code,parent_id,*tax_rates,*tax_rates.rules`),
    allMedusaTaxRates(context),
  ]);
  const taxRegions: TaxRegion[] = taxRegionsRes.tax_regions ?? [];
  // The country's own tax region (province_code null); a province-level one is not the store's rate.
  const countryTaxRegion = taxRegions.find((tr) => tr.province_code === null);
  // Medusa applies the region's default rate to every item, whatever rules it carries; product and product-type rules also make it an `override:` key at the same rate.
  const defaultRate = (countryTaxRegion?.tax_rates ?? []).find((r) => r.is_default);
  // No tax region, or no default rate: Medusa's system provider adds no tax line, so default is 0 — never a silent guess.
  const taxRatesPpm = {
    default: defaultRate?.rate != null ? Math.round(defaultRate.rate * 10_000) : 0,
    ...overrideTaxRatesPpm(countryTaxRegion?.tax_rates ?? []),
  };

  const settings: StoreSettings = {
    currency: region.currency_code.toUpperCase(),
    pricesIncludeTax,
    taxRatesPpm,
    // The publishable key is a public credential, as storefronts embed it, so it may sit here.
    // It never appears in an error message, `choices`, or console output — only in this context.
    pricingContext: {
      region_id: region.id,
      currency_code: region.currency_code.toLowerCase(),
      publishable_key: channelKey.token,
      [TAX_KEYS.country]: taxCountry,
    },
    allTaxRates,
  };
  const province: string | null = address?.province ? address.province.toLowerCase() : null;
  const provinceRegion = province && address.country_code.toLowerCase() === taxCountry && taxRegions.find((tr) => tr.province_code === province);
  // Medusa's tax-module-service.js prioritizeRates ranks the shipping address, which the plugin takes from the stock location.
  if (countryTaxRegion && provinceRegion) {
    settings.pricingContext = {
      ...settings.pricingContext,
      [TAX_KEYS.country]: taxCountry, [TAX_KEYS.province]: province,
      [TAX_KEYS.provinceDefault]: provinceRegion.tax_rates?.find((rate) => rate.is_default)?.id ?? '',
      [TAX_KEYS.countryDefault]: defaultRate?.id ?? '',
      [TAX_KEYS.combinable]: provinceRegion.parent_id === countryTaxRegion.id ? (provinceRegion.tax_rates ?? []).filter((rate) => rate.is_combinable).map((rate) => rate.id).join(',') : '',
    };
    settings.taxRatesPpm = provinceTaxRatesPpm(provinceRates(settings)!);
  }
  return settings;
};
