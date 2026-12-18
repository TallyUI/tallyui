// The v2 search proof: a 250 ms debounce (query-search-input.tsx:33) and a store's added search field (search meta keys).
import { View, useWindowDimensions } from 'react-native';
import { Stack } from 'expo-router';
import { Cart, Catalogue } from '@tallyui/components';
import { medusaConnector } from '@tallyui/connector-medusa';
import { ConnectorProvider, type StoreSettings } from '@tallyui/core';
import { TaxProvider, taxProviderProps, useSale } from '@tallyui/pos';

const traits = medusaConnector.traits.product;
const settings: StoreSettings = {
  currency: 'EUR', pricesIncludeTax: false, taxRatesPpm: { default: 250000, 'reduced-rate': 100000 },
};
const products: { id: string; title: string; status: string; metadata?: { supplier_code?: string };
  variants: { id: string; title: string; sku: string; prices: { amount: number; currency_code: string }[] }[] }[] = [
  { id: 'shirt', title: 'Shirt', status: 'published', metadata: { supplier_code: 'SUP-42' }, variants: [{ id: 'shirt-blue', title: 'Blue', sku: 'SHIRT', prices: [{ amount: 12.5, currency_code: 'eur' }] }] },
  { id: 'mug', title: 'Mug', status: 'published', variants: [{ id: 'mug-white', title: 'White', sku: 'MUG', prices: [{ amount: 8, currency_code: 'eur' }] }] },
];

function Sale() {
  const sale = useSale(settings, { registerId: 'demo-register', cashierRef: 'demo-cashier', capabilities: { orderCreate: 5, lineTax: { none: true, classes: true } } });
  const { width, height } = useWindowDimensions();
  const phone = width < 768 || height < 480;
  return <View className="flex-1 flex-row bg-background" testID="catalogue-search-screen">
    <Stack.Screen options={{ title: 'Catalogue search' }} />
    <View className="flex-1">
      <Catalogue products={products} traits={traits} currency="EUR" lastSyncedAt={null} statusText="2 products"
        searchDebounceMs={250} searchText={(p) => [p.metadata?.supplier_code]}
        onSelect={(entry) => sale.add(entry, traits)} cartLines={sale.order.lineItems} />
    </View>
    {phone ? null : <View className="w-96 border-l border-border"><Cart sale={sale} lineEditor="popover" lineCommit="close" /></View>}
  </View>;
}

export default function CatalogueSearchScreen() {
  return (
    <ConnectorProvider connector={medusaConnector}>
      <TaxProvider {...taxProviderProps(settings)}>
        <Sale />
      </TaxProvider>
    </ConnectorProvider>
  );
}
