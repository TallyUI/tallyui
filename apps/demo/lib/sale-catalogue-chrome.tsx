import { useMemo, useState } from 'react';
import { View } from 'react-native';
import { FiltersIcon, IconButton, MinTargetBand, Text, useT, type ProductFilterChip } from '@tallyui/components';
import { medusaConnector } from '@tallyui/connector-medusa';
import type { ProductTraits } from '@tallyui/core';
import { catalogueEntries, findEntryByCode, type CatalogueEntry } from '@tallyui/pos';
import { demoFilterChipIcon } from './filter-chip-icons';

const traits: ProductTraits = {
  ...medusaConnector.traits.product,
  getFeatured: (doc) => doc.metadata?.featured === true,
};
const allProducts = [
  { id: 'shirt', title: 'Shirt', status: 'published', variants: [{ id: 'shirt-blue', title: 'Blue', sku: 'SHIRT', prices: [{ amount: 12.5, currency_code: 'eur' }] }],
    categories: [{ id: 'clothing', name: 'Clothing' }], tags: [{ id: 'summer', value: 'Summer' }],
    brand: { id: 'acme', name: 'Acme' }, metadata: { featured: true } },
  { id: 'mug', title: 'Mug', status: 'published', variants: [{ id: 'mug-white', title: 'White', sku: 'MUG', prices: [{ amount: 8, currency_code: 'eur' }] }],
    categories: [{ id: 'kitchen', name: 'Kitchen' }], tags: [{ id: 'gift', value: 'Gift' }],
    brand: { id: 'zest', name: 'Zest' }, metadata: { featured: false } },
];
const entries = catalogueEntries(allProducts, traits);
const filterChips: readonly ProductFilterChip[] = ['inStock', 'featured', 'onSale', 'category', 'tag', 'brand'];
type DemoSaleProduct = (typeof allProducts)[number];
const TERM_FIELDS = {
  category: (product: DemoSaleProduct) => product.categories,
  tag: (product: DemoSaleProduct) => product.tags.map(({ id, value }) => ({ id, name: value })),
  brand: (product: DemoSaleProduct) => [product.brand],
};
type TermChip = keyof typeof TERM_FIELDS;
const TERM_CHIPS = Object.keys(TERM_FIELDS) as TermChip[];
const termOptions = (chip: TermChip) => [...new Map(allProducts.flatMap(TERM_FIELDS[chip]).map((term) => [term.id, term.name]))]
  .map(([value, label]) => ({ value, label })).sort((a, b) => a.label.localeCompare(b.label));
const TERM_OPTIONS = { category: termOptions('category'), tag: termOptions('tag'), brand: termOptions('brand') };

export function useSaleCatalogueChrome(add: (entry: CatalogueEntry<any>) => void) {
  const t = useT();
  const total = allProducts.length;
  const [drawn, setDrawn] = useState(total);
  const [syncing, setSyncing] = useState(false);
  const [picks, setPicks] = useState<Partial<Record<TermChip, string>>>({});
  const term = (chip: TermChip) => ({ options: TERM_OPTIONS[chip], value: picks[chip],
    onChange: (next: string | undefined) => setPicks((current) => ({ ...current, [chip]: next })) });
  const products = useMemo(() => allProducts.filter((product) => TERM_CHIPS.every((chip) => picks[chip] === undefined
    || TERM_FIELDS[chip](product).some(({ id }) => id === picks[chip]))), [picks]);
  const tally = drawn < total ? t('common.showing_of', { shown: drawn, total }) : t('pos_products.n_products', { count: drawn });
  return {
    products,
    traits,
    chrome: {
      showFilterBar: true,
      filterChips,
      filterChipIcon: demoFilterChipIcon,
      filterTerms: { category: term('category'), tag: term('tag'), brand: term('brand') },
      cameraScan: true,
      cameraScanner: { onDetected: (code: string) => {
        const entry = findEntryByCode(entries, code);
        if (entry) add(entry);
      } },
      showViewToggle: true,
      searchAccessory: <IconButton variant="ghost" testID="demo-product-settings"
        accessibilityLabel="Product settings" onPress={() => undefined}>
        <View className="text-muted-foreground"><FiltersIcon size={20} className="text-muted-foreground" /></View>
        <MinTargetBand square />
      </IconButton>,
      onResultsChange: setDrawn,
      footer: <Text testID="sale-catalogue-tally" className="text-right text-sm text-muted-foreground">{tally}</Text>,
      onSync: () => { setSyncing(true); setTimeout(() => setSyncing(false), 1200); },
      syncing,
    },
  };
}
