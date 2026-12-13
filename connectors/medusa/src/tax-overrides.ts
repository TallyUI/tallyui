import type { StoreSettings, TallyConnector } from '@tallyui/core';
import type { MedusaProductDocument } from './schemas/products';

/** Prefix of a taxRatesPpm key that names one Medusa override rate: `override:<taxRateId>`. */
const OVERRIDE_PREFIX = 'override:';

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

/** One connector instance's tax-override index. Before hydration, no overrides are known. */
export function createTaxOverrideIndex(): {
  getTaxClass: (doc: MedusaProductDocument, variantId?: string) => string | undefined;
  hydrate: (settings: StoreSettings) => void;
} {
  const byProduct = new Map<string, string>();
  const byType = new Map<string, string>();
  let incomplete = false;
  return {
    hydrate(settings) {
      byProduct.clear();
      byType.clear();
      const overrideKeys = new Set(Object.keys(settings.taxRatesPpm).filter((key) => key.startsWith(OVERRIDE_PREFIX)));
      const found = new Set<string>();
      for (const rate of settings.allTaxRates ?? []) {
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
    getTaxClass(doc) {
      if (incomplete) throw new Error('Medusa tax overrides are not hydrated for these settings: call hydrateMedusaTaxOverrides(connector, settings) with settings that keep allTaxRates');
      return byProduct.get(doc.id) ?? (doc.type_id ? byType.get(doc.type_id as string) : undefined);
    },
  };
}

const indexes = new WeakMap<object, ReturnType<typeof createTaxOverrideIndex>>();

export function registerTaxOverrideIndex(productTraits: TallyConnector['traits']['product'], index: ReturnType<typeof createTaxOverrideIndex>): void {
  indexes.set(productTraits, index);
}

/** Builds `connector`'s tax-override index from `settings`, the same way the instance's own `storeSettings` does; a host that restores cached settings calls it before selling. */
export function hydrateMedusaTaxOverrides(connector: TallyConnector, settings: StoreSettings): void {
  const index = indexes.get(connector.traits.product);
  if (!index) throw new TypeError('hydrateMedusaTaxOverrides: not a connector made by createMedusaConnector()');
  index.hydrate(settings);
}
