import { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { Stack, useLocalSearchParams } from 'expo-router';
import { Cart, Button, Text as UiText } from '@tallyui/components';
import { medusaConnector } from '@tallyui/connector-medusa';
import { TaxProvider, catalogueEntries, taxProviderProps, useSale } from '@tallyui/pos';
import type { StoreSettings } from '@tallyui/core';
import { useIsPhone } from '../../lib/use-is-phone';

const traits = medusaConnector.traits.product;
const settings: StoreSettings = {
  currency: 'EUR', pricesIncludeTax: false, taxRatesPpm: { default: 250000, 'reduced-rate': 100000 },
};
const entries = catalogueEntries([
  { id: 'shirt', title: 'Shirt', status: 'published', variants: [{ id: 'shirt-blue', title: 'Blue', sku: 'SHIRT', prices: [{ amount: 12.5, currency_code: 'eur' }] }] },
], traits);

function Sale() {
  const phone = useIsPhone();
  // ?void=1 gives the cart a checkout action, so the ⋮ is a menu (Order details, Void).
  // ?json=0 opens Order details without the JSON tab.
  const { void: voidParam, handover, json } = useLocalSearchParams<{ void?: string; handover?: string; json?: string }>();
  // v2 screens/v2/note.jpg: ?handover=1 shows Hand over under the note, before the Tax exempt switch and Custom fields.
  const sale = useSale(settings, { registerId: 'demo-register', cashierRef: 'demo-cashier', capabilities: { orderCreate: 7, taxExempt: true } });
  const [printRequested, setPrintRequested] = useState(false);
  const [voidRequested, setVoidRequested] = useState(false);
  return <View className="flex-1">
    <View className="flex-row flex-wrap gap-2 p-3">
      {entries.map((entry) => <Pressable key={entry.variant.id} accessibilityRole="button"
        accessibilityLabel={`Add ${traits.getName(entry.product)}`} onPress={() => sale.add(entry, traits)}
        className="rounded-md border border-border bg-card px-4 py-2 min-h-11 justify-center">
        <Text className="text-foreground">Add {traits.getName(entry.product)}</Text>
      </Pressable>)}
    </View>
    {printRequested ? <Text testID="sale-note-print-requested" className="px-3 text-foreground">Print pressed: a host opens this sale's receipt here.</Text> : null}
    {voidRequested ? <Text testID="sale-note-void-requested" className="px-3 text-foreground">Void pressed: a host voids this sale here.</Text> : null}
    {/* Checkout is sale-charges' subject; this screen is the note's. */}
    {/* v2 note.jpg: Order details' footer leads with an outlined red Void (order-sheet.tsx:100-105) matching Close and Print (h-11 off a phone, full width on one) as in v2's DialogFooter. */}
    <Cart sale={sale} showTotal={false} checkout={voidParam === '1'
      ? { onCheckout: () => {}, actions: [{ label: 'Void', destructive: true, onPress: () => setVoidRequested(true) }] }
      : { onCheckout: () => {} }} noteSheet={{ customFields: true, json: json !== '0', onPrint: () => setPrintRequested(true),
        handOver: handover === '1' ? { status: 'POS - Open', cashier: 'Brenda Walsh', store: 'US Store', register: 'Front Counter' } : undefined,
        actions: <Button variant="outline-destructive" className={phone ? 'w-full' : 'h-11'} testID="sale-note-void" onPress={() => setVoidRequested(true)}>
          <UiText>Void</UiText>
        </Button>,
      }} />
  </View>;
}

export default function SaleNoteScreen() {
  return (
    <View className="flex-1 bg-background" testID="sale-note-screen">
      <Stack.Screen options={{ title: 'Cart note' }} />
      <TaxProvider {...taxProviderProps(settings)}>
        <Sale />
      </TaxProvider>
    </View>
  );
}
