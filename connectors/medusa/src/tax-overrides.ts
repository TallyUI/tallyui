import type { StoreSettings, TallyConnector } from '@tallyui/core';
import type { MedusaProductDocument } from './schemas/products';
import { provinceKey, provinceRates } from './tax-provinces';
import type { ProvinceRate } from './tax-provinces';

/** Prefix of a taxRatesPpm key that names one Medusa override rate: `override:<taxRateId>`. */
const OVERRIDE_PREFIX = 'override:';
const HYDRATE_ERROR = 'Medusa tax overrides are not hydrated for these settings: call hydrateMedusaTaxOverrides(connector, settings) with settings that keep allTaxRates';

/**
 * Display names for Medusa's override tax classes, for ProductEditSheet's `taxClasses`: one entry per
 * `override:<rateId>` key in `settings.taxRatesPpm` whose rate is in `settings.allTaxRates`, labelled with the rate's
 * name (or `<rate>%` when the name is blank), in `allTaxRates` order. The default class has no entry (the sheet shows
 * its own word for it). Display only: never pass it to Cart or ChargeForm `taxClasses`, whose chips would then offer
 * override classes for custom lines.
 */
export function medusaTaxClassLabels(settings: StoreSettings): Array<{ id: string; label: string }> {
  if (!settings.allTaxRates) return [];
  const remaining = new Set(Object.keys(settings.taxRatesPpm));
  const labels: Array<{ id: string; label: string }> = [];
  for (const rate of settings.allTaxRates ?? []) {
    const id = OVERRIDE_PREFIX + rate.id;
    if (remaining.delete(id)) labels.push({ id, label: rate.name.trim() || `${rate.rate}%` });
  }
  const label = (id: string) => {
    const rate = settings.allTaxRates?.find((entry) => entry.id === id);
    return rate?.name.trim() || `${rate?.rate ?? 0}%`;
  };
  for (const id of remaining) {
    const pair = /^override:([^+]+)\+([^+]+)$/.exec(id);
    if (pair) labels.push({ id, label: `${label(pair[1]!)} + ${label(pair[2]!)}` });
  }
  return labels;
}

/** taxRatesPpm entries for a country tax region's override rates, in the region's list order. */
export function overrideTaxRatesPpm(rates: ReadonlyArray<{ id: string; rate: number | null; rules?: { reference: string; reference_id: string }[] }>): Record<string, number> {
  const entries: Record<string, number> = {};
  for (const rate of rates) {
    if (rate.rules?.some(({ reference, reference_id }) => reference_id && (reference === 'product' || reference === 'product_type'))) {
      entries[OVERRIDE_PREFIX + rate.id] = Math.round((rate.rate ?? 0) * 10_000);
    }
  }
  return entries;
}

/** One instance's tax-override index, rebuilt by storeSettings until adoptStoreSettings or hydrateMedusaTaxOverrides takes over. */
export function createTaxOverrideIndex(): {
  getTaxClass: (doc: MedusaProductDocument, variantId?: string) => string | undefined;
  hydrate: (settings: StoreSettings) => void;
  adopt: (settings: StoreSettings) => void;
  read: (settings: StoreSettings) => void;
} {
  const byProduct = new Map<string, string>();
  const byType = new Map<string, string>();
  let adopted = false;
  let incomplete = false;
  let province: { rates: ProvinceRate[]; settings: StoreSettings } | undefined;
  return {
    hydrate(settings) {
      byProduct.clear();
      byType.clear();
      const rates = provinceRates(settings);
      province = rates && { rates, settings };
      if (province) return;
      const overrideKeys = new Set(Object.keys(settings.taxRatesPpm).filter((key) => key.startsWith(OVERRIDE_PREFIX)));
      const found = new Set<string>();
      // Medusa picks the lowest rate id among matches of equal priority.
      for (const rate of [...(settings.allTaxRates ?? [])].sort((left, right) => left.id < right.id ? -1 : left.id > right.id ? 1 : 0)) {
        const key = OVERRIDE_PREFIX + rate.id;
        if (!overrideKeys.has(key)) continue;
        found.add(key);
        for (const { reference, referenceId } of rate.rules ?? []) {
          if (reference === 'product' && !byProduct.has(referenceId)) byProduct.set(referenceId, key);
          if (reference === 'product_type' && !byType.has(referenceId)) byType.set(referenceId, key);
        }
      }
      incomplete = found.size !== overrideKeys.size;
    },
    adopt(settings) {
      adopted = true;
      this.hydrate(settings);
    },
    read(settings) {
      if (!adopted) this.hydrate(settings);
    },
    getTaxClass(doc) {
      if (province) {
        if (!province.settings.allTaxRates) throw new Error(HYDRATE_ERROR);
        const key = provinceKey(province.rates, doc.id, doc.type_id as string | undefined);
        if (key !== undefined && !(key in province.settings.taxRatesPpm)) throw new Error(HYDRATE_ERROR);
        return key;
      }
      if (incomplete) throw new Error(HYDRATE_ERROR);
      return byProduct.get(doc.id) ?? (doc.type_id ? byType.get(doc.type_id as string) : undefined);
    },
  };
}

const indexes = new WeakMap<object, ReturnType<typeof createTaxOverrideIndex>>();

export function registerTaxOverrideIndex(productTraits: TallyConnector['traits']['product'], index: ReturnType<typeof createTaxOverrideIndex>): void {
  indexes.set(productTraits, index);
}

/** Rebuilds the index from `settings` and counts as adoption: the instance's own `storeSettings` reads no longer move it, only `adoptStoreSettings` or another `hydrateMedusaTaxOverrides` does. */
export function hydrateMedusaTaxOverrides(connector: TallyConnector, settings: StoreSettings): void {
  const index = indexes.get(connector.traits.product);
  if (!index) throw new TypeError('hydrateMedusaTaxOverrides: not a connector made by createMedusaConnector()');
  index.adopt(settings);
}
