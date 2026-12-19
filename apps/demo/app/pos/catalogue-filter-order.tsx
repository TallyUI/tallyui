// Proves v2's one filter bar order (display-settings.mdx:176, ds-4-filter-bar.png):
// the Tag group sits before In Stock.
import { useWindowDimensions, View } from 'react-native';
import { Stack } from 'expo-router';
import { Catalogue, CategoryIcon } from '@tallyui/components';
import { medusaConnector } from '@tallyui/connector-medusa';
import { ConnectorProvider, type StoreSettings } from '@tallyui/core';
import { TaxProvider, taxProviderProps } from '@tallyui/pos';
import { demoFilterChipIcon } from '../../lib/filter-chip-icons';

const settings: StoreSettings = {
  currency: 'EUR', pricesIncludeTax: false, taxRatesPpm: { default: 250000, 'reduced-rate': 100000 },
};
const winter = { id: 'winter', value: 'Winter' };
const gift = { id: 'gift', value: 'Gift idea' };
const products = [
  { id: 'shirt', title: 'Shirt', status: 'published', tags: [winter], variants: [{ id: 'shirt-one', title: 'One size', sku: 'SHIRT', prices: [{ amount: 12.5, currency_code: 'eur' }] }] },
  { id: 'mug', title: 'Mug', status: 'published', tags: [gift], variants: [{ id: 'mug-one', title: 'One size', sku: 'MUG', prices: [{ amount: 8, currency_code: 'eur' }] }] },
  { id: 'cap', title: 'Cap', status: 'published', tags: [winter, gift], variants: [{ id: 'cap-one', title: 'One size', sku: 'CAP', prices: [{ amount: 10, currency_code: 'eur' }] }] },
  { id: 'tote', title: 'Tote', status: 'published', tags: [gift], variants: [{ id: 'tote-one', title: 'One size', sku: 'TOTE', prices: [{ amount: 6, currency_code: 'eur' }] }] },
];

export default function CatalogueFilterOrderScreen() {
  const { width } = useWindowDimensions();
  return (
    <ConnectorProvider connector={medusaConnector}>
      <TaxProvider {...taxProviderProps(settings)}>
        <View className="flex-1 bg-background" testID="catalogue-filter-order-screen">
          <Stack.Screen options={{ title: 'Catalogue filter order' }} />
          <Catalogue products={products} traits={medusaConnector.traits.product} currency="EUR" lastSyncedAt={null} showFilterBar
            filterChips={['inStock', 'onSale']} termPills={['tag']} filterBarOrder={['tag', 'inStock', 'onSale']}
            filterChipIcon={demoFilterChipIcon} filterBarWrap={width < 768}
            filterGroupIcon={(id) => (id === 'tag' ? <CategoryIcon size={16} /> : null)} onSelect={() => {}} />
        </View>
      </TaxProvider>
    </ConnectorProvider>
  );
}
