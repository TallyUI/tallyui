// The term pills proof: a pill per term group (here Brand and Colour, demo-local terms), each a single-select search.
// The Brand pill carries v2's folder glyph (`CategoryIcon`) via filterGroupIcon.
// A long press or right-click on In Stock or a term pill opens v2's chip menu (filterChipMenu / filterGroupMenu): Hide from
// bar drops it from the bar (host state here), Customise filter bar writes `customise:<id>` to chip-menu-last.
import { useState } from 'react';
import { Text, View } from 'react-native';
import { Stack } from 'expo-router';
import { Catalogue, type FilterChipMenuItem, type ProductFilterChip } from '@tallyui/components';
import { CategoryIcon } from '@tallyui/components/ui/icon/category-icon';
import { medusaConnector } from '@tallyui/connector-medusa';
import { ConnectorProvider, type ProductTerm, type StoreSettings } from '@tallyui/core';
import { TaxProvider, taxProviderProps } from '@tallyui/pos';
import { demoFilterChipIcon } from '../../lib/filter-chip-icons';

const settings: StoreSettings = {
  currency: 'EUR', pricesIncludeTax: false, taxRatesPpm: { default: 250000, 'reduced-rate': 100000 },
};
const products = [
  { id: 'shirt', title: 'Shirt', status: 'published', variants: [{ id: 'shirt-one', title: 'One size', sku: 'SHIRT', prices: [{ amount: 12.5, currency_code: 'eur' }] }] },
  { id: 'mug', title: 'Mug', status: 'published', variants: [{ id: 'mug-one', title: 'One size', sku: 'MUG', prices: [{ amount: 8, currency_code: 'eur' }] }] },
  { id: 'cap', title: 'Cap', status: 'published', variants: [{ id: 'cap-one', title: 'One size', sku: 'CAP', prices: [{ amount: 10, currency_code: 'eur' }] }] },
  { id: 'tote', title: 'Tote', status: 'published', variants: [{ id: 'tote-one', title: 'One size', sku: 'TOTE', prices: [{ amount: 6, currency_code: 'eur' }] }] },
];
const brand = (id: string, name: string): ProductTerm => ({ group: 'brand', groupName: 'Brand', id, name });
const colour = (id: string, name: string): ProductTerm => ({ group: 'colour', groupName: 'Colour', id, name });
const TERMS: Record<string, ProductTerm[]> = {
  shirt: [brand('acme', 'Acme'), colour('blue', 'Blue')],
  mug: [brand('acme', 'Acme'), colour('white', 'White')],
  cap: [brand('zest', 'Zest'), colour('blue', 'Blue')],
};
const traits = { ...medusaConnector.traits.product, getTerms: (doc: { id: string }) => TERMS[doc.id] ?? [] };

export default function CatalogueTermsScreen() {
  const [hiddenChips, setHiddenChips] = useState<ProductFilterChip[]>([]);
  const [hiddenGroups, setHiddenGroups] = useState<string[]>([]);
  const [last, setLast] = useState('');
  const menu = (id: string, hide: () => void): FilterChipMenuItem[] => [
    { key: 'hide', label: 'Hide from bar', onSelect: hide },
    { key: 'customise', label: 'Customise filter bar', onSelect: () => setLast(`customise:${id}`) },
  ];
  return (
    <ConnectorProvider connector={medusaConnector}>
      <TaxProvider {...taxProviderProps(settings)}>
        <View className="flex-1 bg-background" testID="catalogue-terms-screen">
          <Stack.Screen options={{ title: 'Catalogue terms' }} />
          <Catalogue products={products} traits={traits} currency="EUR" lastSyncedAt={null} showFilterBar
            filterChips={(['inStock'] as const).filter((c) => !hiddenChips.includes(c))}
            filterChipIcon={demoFilterChipIcon}
            termPills={hiddenGroups.length ? ['brand', 'colour'].filter((g) => !hiddenGroups.includes(g)) : true}
            filterChipMenu={(chip) => menu(chip, () => setHiddenChips((h) => [...h, chip]))}
            filterGroupMenu={(id) => menu(id, () => setHiddenGroups((h) => [...h, id]))}
            filterGroupIcon={(id) => (id === 'brand' ? <CategoryIcon size={16} /> : null)} onSelect={() => {}} />
          <Text testID="chip-menu-last">{last}</Text>
        </View>
      </TaxProvider>
    </ConnectorProvider>
  );
}
