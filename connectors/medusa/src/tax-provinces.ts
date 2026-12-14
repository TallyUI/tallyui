import type { StoreSettings } from '@tallyui/core';

export type ProvinceRate = { id: string; province: boolean; isDefault: boolean; combinable: boolean; ppm: number; rules: { reference: string; referenceId: string }[] };
export const TAX_KEYS = { country: 'tax_country', province: 'tax_province', provinceDefault: 'tax_province_default', countryDefault: 'tax_country_default', combinable: 'tax_combinable' } as const;

export function provinceRates(settings: StoreSettings): ProvinceRate[] | undefined {
  const context = settings.pricingContext;
  if (context?.[TAX_KEYS.province] === undefined) return undefined;
  const combinable = new Set(context[TAX_KEYS.combinable]?.split(',').filter(Boolean));
  return [true, false].flatMap((province) => {
    const defaultId = context[province ? TAX_KEYS.provinceDefault : TAX_KEYS.countryDefault];
    const rates = (settings.allTaxRates ?? [])
      .filter(({ location }) => location.country === context[TAX_KEYS.country] && (province ? location.region === context[TAX_KEYS.province] : !location.region))
      .map(({ id, rate, rules }) => ({ id, province, isDefault: id === defaultId, combinable: combinable.has(id), ppm: Math.round(Number(rate) * 10_000), rules: rules ?? [] }));
    if (defaultId && !rates.some((rate) => rate.isDefault)) rates.push({ id: defaultId, province, isDefault: true, combinable: combinable.has(defaultId), ppm: 0, rules: [] });
    return rates;
  });
}

export function resolveMedusaRates(rates: ProvinceRate[], productId: string | undefined, typeId: string | undefined): { winner?: ProvinceRate; added?: ProvinceRate } {
  let winner: ProvinceRate | undefined;
  let country: ProvinceRate | undefined;
  let bestScore = Infinity;
  let countryScore = Infinity;
  // Medusa lists by id ASC (medusa-internal-service.js:95-103,142), then stably sorts by score (tax-module-service.js:210,417-446).
  for (const rate of rates) {
    const productMatch = productId && rate.rules.some((rule) => rule.reference === 'product' && rule.referenceId === productId);
    const typeMatch = typeId && rate.rules.some((rule) => rule.reference === 'product_type' && rule.referenceId === typeId);
    const priority = productMatch ? 1 : typeMatch ? 2 : rate.isDefault ? 3 : Infinity;
    const score = priority + (rate.province ? 0 : 3);
    if (score < bestScore || (score === bestScore && winner && rate.id < winner.id)) {
      winner = rate;
      bestScore = score;
    }
    if (!rate.province && (score < countryScore || (score === countryScore && country && rate.id < country.id))) {
      country = rate;
      countryScore = score;
    }
  }
  return { winner, added: winner?.province && winner.combinable ? country : undefined };
}

function pairKey(winner?: ProvinceRate, added?: ProvinceRate): string | undefined {
  return winner && `override:${winner.id}${added ? `+${added.id}` : ''}`;
}

export function provinceKey(rates: ProvinceRate[], productId: string | undefined, typeId: string | undefined): string | undefined {
  const { winner, added } = resolveMedusaRates(rates, productId, typeId);
  const base = resolveMedusaRates(rates, undefined, undefined);
  return winner?.id === base.winner?.id && added?.id === base.added?.id ? undefined : pairKey(winner, added);
}

export function provinceTaxRatesPpm(rates: ProvinceRate[]): StoreSettings['taxRatesPpm'] {
  const base = resolveMedusaRates(rates, undefined, undefined);
  const baseKey = pairKey(base.winner, base.added);
  const result: StoreSettings['taxRatesPpm'] = { default: (base.winner?.ppm ?? 0) + (base.added?.ppm ?? 0) };
  const candidates = (province: boolean) => {
    const region = rates.filter((rate) => rate.province === province);
    const matches = region.filter((rate) => rate.rules.some(({ reference, referenceId }) => referenceId && (reference === 'product' || reference === 'product_type')));
    return [...matches, region.find((rate) => rate.isDefault)];
  };
  const province = candidates(true);
  const country = candidates(false);
  const winners = province.some((rate) => rate?.isDefault) ? province : [...province, ...country];
  for (const winner of winners) {
    if (!winner) continue;
    for (const added of winner.province && winner.combinable ? country : [undefined]) {
      const key = pairKey(winner, added)!;
      if (key !== baseKey) result[key] = winner.ppm + (added?.ppm ?? 0);
    }
  }
  return result;
}
