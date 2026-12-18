// The phone sale screen (N3): v2's Products / Cart bottom tabs, both panes mounted, the cart's count on its tab. The cart
// ends in v2's checkout foot (⋮ and "Checkout €X", no Total row) with the open-sale tabs under it, over a real drafts
// collection so + parks the sale and a tab switches back; Checkout opens the tender pane, then the receipt, as the phone body.
import { ScrollView, View } from 'react-native';
import { Stack, useLocalSearchParams } from 'expo-router';
import { Cart, Catalogue, OpenSaleTabs, POSLayout, Receipt, ScaleProvider, Tender, Text } from '@tallyui/components';
import { medusaConnector } from '@tallyui/connector-medusa';
import { ConnectorProvider, type StoreSettings } from '@tallyui/core';
import { TaxProvider, openSales, taxProviderProps, useParkedSales, useSale } from '@tallyui/pos';
import { useDemoRegister, type DemoRegisterDb } from '../../lib/use-demo-register';

const traits = medusaConnector.traits.product;
const settings: StoreSettings = {
  currency: 'EUR', pricesIncludeTax: false, taxRatesPpm: { default: 250000, 'reduced-rate': 100000 },
};
const products = [
  { id: 'shirt', title: 'Shirt', status: 'published', variants: [{ id: 'shirt-blue', title: 'Blue', sku: 'SHIRT', prices: [{ amount: 12.5, currency_code: 'eur' }] }] },
  { id: 'mug', title: 'Mug', status: 'published', variants: [{ id: 'mug-white', title: 'White', sku: 'MUG', prices: [{ amount: 8, currency_code: 'eur' }] }] },
];

function Sale({ db }: { db: DemoRegisterDb }) {
  const sale = useSale(settings, { registerId: 'demo-register', cashierRef: 'demo-cashier', drafts: db.order_drafts, capabilities: { orderCreate: 5, lineTax: { none: true, classes: true } } });
  const { parked } = useParkedSales(db.order_drafts);
  const cartCount = sale.order.lineItems.reduce((sum, line) => sum + line.quantity, 0);
  const { stage } = sale;
  // sale-charges.tsx's phone panes: the tender with its own ledger, then the receipt.
  const renderCheckout = stage.kind === 'receipt'
    ? () => <ScrollView testID="sale-receipt" className="flex-1">
      <Receipt order={stage.order} posOrder={stage.posOrder} store={{ name: 'Demo store' }} cashier="Demo cashier"
        registerId="demo-register" newSale={sale.newSale} />
    </ScrollView>
    : stage.kind === 'tender' ? () => <ScrollView className="flex-1"><Tender sale={sale} /></ScrollView> : undefined;
  return <POSLayout layout="stacked" tabBar="bottom" cartCount={cartCount} renderCheckout={renderCheckout}
    cartSlot={<View className="flex-1">
      <Cart sale={sale} showTotal={false} checkout={{ onCheckout: () => sale.startTender('cash') }} noteSheet={{}} />
      <OpenSaleTabs sales={openSales(sale.order, parked)} currency="EUR" onSelect={(id) => void sale.switchSale(id)}
        onNew={() => void sale.switchSale(null)} />
    </View>}
    browseSlot={<Catalogue products={products} traits={traits} currency="EUR" lastSyncedAt={null} statusText="2 products"
      onSelect={(entry) => sale.add(entry, traits)} cartLines={sale.order.lineItems} />} />;
}

export default function PhoneSaleScreen() {
  const { scale: param } = useLocalSearchParams<{ scale?: string }>();
  const scale = (['compact', 'regular', 'spacious'] as const).find((step) => step === param);
  const { db } = useDemoRegister();
  return (
    <ConnectorProvider connector={medusaConnector}>
      <Stack.Screen options={{ title: 'Phone sale' }} />
      <TaxProvider {...taxProviderProps(settings)}>
        {!db ? <Text>Loading…</Text> : scale ? <ScaleProvider scale={scale}><Sale db={db} /></ScaleProvider> : <Sale db={db} />}
      </TaxProvider>
    </ConnectorProvider>
  );
}
