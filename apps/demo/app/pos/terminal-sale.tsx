// The terminal sale screen: the split sale screen with a simulated card reader registered, so a device-capture method gets a
// tile and Send. The three buttons above the layout connect the simulated reader that approves, declines or waits for a cancel.
import { useState } from 'react';
import { ScrollView, View } from 'react-native';
import { Stack } from 'expo-router';
import { Button, Cart, Catalogue, POSLayout, Receipt, Tender, Text, useTender } from '@tallyui/components';
import { medusaConnector } from '@tallyui/connector-medusa';
import { ConnectorProvider, defaultPaymentMethods, paymentMethodOf, type PaymentMethodDescriptor, type StoreSettings } from '@tallyui/core';
import { createPaymentDriverRegistry, createSimulatedDriver, SIMULATED_PROVIDER, TaxProvider, taxProviderProps, useSale } from '@tallyui/pos';

const traits = medusaConnector.traits.product;
const settings: StoreSettings = {
  currency: 'EUR', pricesIncludeTax: false, taxRatesPpm: { default: 250000, 'reduced-rate': 100000 },
};
const products = [
  { id: 'shirt', title: 'Shirt', status: 'published', variants: [{ id: 'shirt-blue', title: 'Blue', sku: 'SHIRT', prices: [{ amount: 12.5, currency_code: 'eur' }] }] },
  { id: 'mug', title: 'Mug', status: 'published', variants: [{ id: 'mug-white', title: 'White', sku: 'MUG', prices: [{ amount: 8, currency_code: 'eur' }] }] },
];
const simulatedReader: PaymentMethodDescriptor = {
  ...paymentMethodOf('external'), id: 'reader', title: 'Simulated card reader',
  capture: { mode: 'device', provider: SIMULATED_PROVIDER, hardware: { discovery: 'sdk', transports: [{ transport: 'bluetooth', offline: 'none', tips: 'none' }] } },
};
const methods = [...defaultPaymentMethods(), simulatedReader];
const readers = [['sim-approve', 'approve'], ['sim-decline', 'decline'], ['sim-cancel', 'cancel']] as const;

function Sale() {
  const sale = useSale(settings, { registerId: 'demo-register', cashierRef: 'demo-cashier', paymentMethods: methods, capabilities: { orderCreate: 5, lineTax: { none: true, classes: true } } });
  const { stage } = sale;
  const tender = useTender(sale, methods);
  const [{ driver, drivers }] = useState(() => {
    const created = createSimulatedDriver();
    const registry = createPaymentDriverRegistry();
    registry.register(created);
    return { driver: created, drivers: registry };
  });
  const connectReader = async (id: string) => {
    await driver.disconnect?.();
    const [found] = (await driver.discoverReaders!('bluetooth')).filter((reader) => reader.id === id);
    if (found) await driver.connect!(found, null);
  };
  const renderCheckout = stage.kind === 'tender'
    ? (layout: 'split' | 'stacked') => <ScrollView className="flex-1" contentContainerClassName="grow"><Tender sale={sale} tender={tender} methods={methods} drivers={drivers} ledger={layout === 'stacked'} /></ScrollView>
    : stage.kind === 'receipt'
      ? () => <ScrollView testID="sale-receipt" className="flex-1">
        <Receipt order={stage.order} posOrder={stage.posOrder} store={{ name: 'Demo store' }} cashier="Demo cashier"
          registerId="demo-register" newSale={sale.newSale} />
      </ScrollView>
      : undefined;
  const cart = stage.kind === 'tender'
    ? <Cart sale={sale} lineEditor="popover" lineCommit="close" showTotal={false} tenderLedger={{ methods }} picker={tender.picker} />
    : <Cart sale={sale} lineEditor="popover" lineCommit="close" showTotal={false} checkout={{ onCheckout: () => sale.startTender('cash') }} />;
  return <>
    <Stack.Screen options={{ title: 'Terminal sale' }} />
    <View className="flex-row flex-wrap gap-2 p-2">
      {readers.map(([id, label]) => <Button key={id} testID={`demo-reader-${id}`} variant="outline" size="sm" onPress={() => { void connectReader(id); }}>
        <Text>{`Use reader: ${label}`}</Text>
      </Button>)}
    </View>
    <POSLayout cartSlot={cart} renderCheckout={renderCheckout}
      columnKey={stage.kind === 'receipt' ? `receipt:${stage.posOrder.id}` : undefined}
      browseSlot={<Catalogue products={products} traits={traits} currency="EUR" lastSyncedAt={null} statusText="2 products"
        onSelect={(entry) => sale.add(entry, traits)} cartLines={sale.order.lineItems} />} />
  </>;
}

export default function TerminalSaleScreen() {
  return (
    <ConnectorProvider connector={medusaConnector}>
      <TaxProvider {...taxProviderProps(settings)}>
        <Sale />
      </TaxProvider>
    </ConnectorProvider>
  );
}
