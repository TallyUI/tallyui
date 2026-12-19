// v2 sale-wide.jpg puts the catalogue beside the cart, with the open-sale tabs under the cart.
// When the tabs overflow, the count cell opens the list as in v2 cart/tabs.tsx:
// "the list comes out of the strip and covers the cart beside it; the strip stays put".
import { useState } from 'react';
import { ScrollView, View } from 'react-native';
import { Stack } from 'expo-router';
import { Cart, Catalogue, OpenSalesList, OpenSaleTabs, POSLayout, Receipt, Tender, Text, useTender } from '@tallyui/components';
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
  const [showingAll, setShowingAll] = useState(false);
  const sales = openSales(sale.order, parked);
  const { stage } = sale;
  const tender = useTender(sale);
  const renderCheckout = stage.kind === 'tender'
    ? (layout: 'split' | 'stacked') => <ScrollView className="flex-1"><Tender sale={sale} tender={tender} ledger={layout === 'stacked'} /></ScrollView>
    : stage.kind === 'receipt'
      ? () => <ScrollView testID="sale-receipt" className="flex-1">
        <Receipt order={stage.order} posOrder={stage.posOrder} store={{ name: 'Demo store' }} cashier="Demo cashier"
          registerId="demo-register" newSale={sale.newSale} />
      </ScrollView>
      : undefined;
  const cart = stage.kind === 'tender'
    ? <Cart sale={sale} lineEditor="popover" lineCommit="close" showTotal={false} checkoutTitle tenderLedger={{}} picker={tender.picker} />
    : <View className="flex-1">
      <View testID="wide-sale-cart" className="flex-1">
        <Cart sale={sale} lineEditor="popover" lineCommit="close" showTotal={false} checkout={{ onCheckout: () => sale.startTender('cash') }} />
        {showingAll && <OpenSalesList sales={sales} currency="EUR" className="absolute inset-0"
          onSelect={(id) => void sale.switchSale(id)} onClose={() => setShowingAll(false)} />}
      </View>
      <OpenSaleTabs sales={sales} currency="EUR" onShowAll={() => setShowingAll((open) => !open)} showingAll={showingAll}
        onSelect={(id) => { setShowingAll(false); void sale.switchSale(id); }}
        onNew={() => { setShowingAll(false); void sale.switchSale(null); }}
        onNewWhenBlank={() => setShowingAll(false)} />
    </View>;
  return <POSLayout cartSlot={cart} renderCheckout={renderCheckout}
    columnKey={stage.kind === 'receipt' ? `receipt:${stage.posOrder.id}` : undefined}
    browseSlot={<Catalogue products={products} traits={traits} currency="EUR" lastSyncedAt={null} statusText="2 products"
      onSelect={(entry) => sale.add(entry, traits)} cartLines={sale.order.lineItems} />} />;
}

export default function WideSaleScreen() {
  const { db } = useDemoRegister({ enabled: false });
  return (
    <ConnectorProvider connector={medusaConnector}>
      <Stack.Screen options={{ title: 'Wide sale' }} />
      <TaxProvider {...taxProviderProps(settings)}>
        {!db ? <Text>Loading…</Text> : <Sale db={db} />}
      </TaxProvider>
    </ConnectorProvider>
  );
}
