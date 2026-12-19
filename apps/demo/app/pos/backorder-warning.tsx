// The v2 backorder warning proof: past stock on a notify product the add still happens, and the warning toast sits
// in its own slot below the add toast.
// Under 768 px the cart stacks below the catalogue, as in catalogue-drill.tsx.
import { useState } from 'react';
import { View, useWindowDimensions } from 'react-native';
import { Stack } from 'expo-router';
import { AddedToCartToast, type AddedToCartEvent, Cart, Catalogue, SaleWarningToast } from '@tallyui/components';
import { medusaConnector } from '@tallyui/connector-medusa';
import { ConnectorProvider, type StockLevel, type StoreSettings } from '@tallyui/core';
import { TaxProvider, taxProviderProps, useSale } from '@tallyui/pos';

const traits = medusaConnector.traits.product;
const settings: StoreSettings = {
  currency: 'EUR', pricesIncludeTax: false, taxRatesPpm: { default: 250000, 'reduced-rate': 100000 }, preventOverselling: true,
};
const products = [
  { id: 'shirt', title: 'Shirt', status: 'published', variants: [{ id: 'shirt-blue', title: 'Blue', sku: 'SHIRT', prices: [{ amount: 12.5, currency_code: 'eur' }] }] },
  { id: 'mug', title: 'Mug', status: 'published', variants: [{ id: 'mug-white', title: 'White', sku: 'MUG', prices: [{ amount: 8, currency_code: 'eur' }] }] },
];
// Stands in for a WooCommerce `notify` product: only the WooCommerce connector fills `backorders`.
const stockFor = (variantId: string): StockLevel | undefined =>
  variantId === 'shirt-blue' ? { status: 'in_stock', quantity: 1, backorders: 'notify' } : undefined;

function Sale() {
  const sale = useSale(settings, { registerId: 'demo-register', cashierRef: 'demo-cashier', capabilities: { orderCreate: 5, lineTax: { none: true, classes: true } }, stockFor });
  const [added, setAdded] = useState<AddedToCartEvent | null>(null);
  const phone = useWindowDimensions().width < 768;
  return <View className={phone ? 'flex-1 bg-background' : 'flex-1 flex-row bg-background'} testID="backorder-warning-screen">
    <Stack.Screen options={{ title: 'Backorder warning' }} />
    <View className="flex-1">
      <Catalogue products={products} traits={traits} currency="EUR" lastSyncedAt={null} statusText="2 products"
        onSelect={(entry) => {
          sale.add(entry, traits);
          setAdded((prev) => ({ key: (Number(prev?.key) || 0) + 1, name: traits.getName(entry.product) }));
        }} cartLines={sale.order.lineItems} />
    </View>
    <View testID="backorder-warning-cart" className={phone ? 'h-72 border-t border-border' : 'w-96 border-l border-border'}><Cart sale={sale} /></View>
    <AddedToCartToast added={added} />
    <SaleWarningToast warning={sale.warning} />
  </View>;
}

export default function BackorderWarningScreen() {
  return (
    <ConnectorProvider connector={medusaConnector}>
      <TaxProvider {...taxProviderProps(settings)}>
        <Sale />
      </TaxProvider>
    </ConnectorProvider>
  );
}
