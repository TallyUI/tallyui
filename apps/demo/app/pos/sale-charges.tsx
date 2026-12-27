import { useState } from 'react';
import { Pressable, ScrollView, Text, View, useWindowDimensions } from 'react-native';
import { Stack, useLocalSearchParams } from 'expo-router';
import { Cart, Receipt, Tender } from '@tallyui/components';
import { medusaConnector } from '@tallyui/connector-medusa';
import { TaxProvider, catalogueEntries, taxProviderProps, useBarcodeScanner, useSale } from '@tallyui/pos';
import type { ServerCapabilities, StoreSettings } from '@tallyui/core';

// A real sale under a real TaxProvider, as packages/components' sale-harness builds one: EUR, prices excluding tax,
// 25% by default and 10% for the "Reduced rate" class the charge form offers.
const traits = medusaConnector.traits.product;
const settings: StoreSettings = {
  currency: 'EUR', pricesIncludeTax: false, taxRatesPpm: { default: 250000, 'reduced-rate': 100000 },
};
const taxClasses = [{ id: 'reduced-rate', label: 'Reduced rate' }];
// The Add Shipping form's Shipping Method choices (v2's ShippingMethodSelect); the id goes on the line as methodId.
const shippingMethods = [{ id: 'flat_rate', label: 'Flat rate' }, { id: 'local_pickup', label: 'Local pickup' }];
// Single-variant products, so each line reads as the product's own title.
const entries = catalogueEntries([
  { id: 'shirt', title: 'Shirt', status: 'published', variants: [{ id: 'shirt-blue', title: 'Blue', sku: 'SHIRT', prices: [{ amount: 12.5, currency_code: 'eur' }] }] },
  { id: 'mug', title: 'Mug', status: 'published', variants: [{ id: 'mug-white', title: 'White', sku: 'MUG', prices: [{ amount: 8, currency_code: 'eur' }] }] },
  { id: 'ajax', title: 'Ajax Full-Zip Sweatshirt', status: 'published', variants: [{ id: 'ajax-grey', title: 'Grey', sku: 'AJAX',
    calculated_price: { currency_code: 'eur', original_amount: 1249, calculated_amount: 1099, calculated_price: { price_list_type: 'sale' } } }] },
], traits);
// The components' two-column split (packages/components/src/layout/checkout-layout.tsx:20); not exported.
const splitBreakpoint = 768;

function Sale({ capabilities, editor, commit, cartWidth, dense }: { capabilities: ServerCapabilities; editor?: string; commit?: string; cartWidth?: number; dense?: string }) {
  const sale = useSale(settings, { registerId: 'demo-register', cashierRef: 'demo-cashier', capabilities });
  const { width } = useWindowDimensions();
  const { stage } = sale;
  if (stage.kind === 'receipt') {
    return <ScrollView testID="sale-receipt" className="flex-1">
      <Receipt order={stage.order} posOrder={stage.posOrder} store={{ name: 'Demo store' }} cashier="Demo cashier"
        registerId="demo-register" newSale={sale.newSale} />
    </ScrollView>;
  }
  // v2 tender-checkout.tsx:96-100: a phone's checkout is the pane alone, with its own ledger; wide puts it in the cart.
  // v2 cart/stilled-cart.tsx: the wide checkout's cart lines are read-only while the sale is in tender.
  if (stage.kind === 'tender' && width < splitBreakpoint) return <ScrollView className="flex-1" contentContainerClassName="grow"><Tender sale={sale} /></ScrollView>;
  if (stage.kind === 'tender') return <View className="flex-1 flex-row"><ScrollView className="flex-1" contentContainerClassName="grow"><Tender sale={sale} ledger={false} /></ScrollView><View testID="sale-charges-cart" className="w-96 border-l border-border"><Cart sale={sale} taxClasses={taxClasses} showTotal={false} checkoutTitle tenderLedger={{ readOnlyLines: true }} noteSheet={{}} /></View></View>;
  const cart = editor === 'popover'
    ? <Cart sale={sale} taxClasses={taxClasses} shippingMethods={shippingMethods} lineEditor="popover" lineCommit={commit === 'close' ? 'close' : 'apply'} canEditPrice quickDiscounts={[5, 10, 15]} showTotal={false} checkout={{ onCheckout: () => sale.startTender('cash') }} />
    : <Cart sale={sale} taxClasses={taxClasses} shippingMethods={shippingMethods} showTotal={false} checkout={{ onCheckout: () => sale.startTender('cash') }} />;
  return <View className="flex-1">
    <View className="flex-row flex-wrap gap-2 p-3">
      {(dense === '1' ? entries : entries.slice(0, 2)).map((entry) => <Pressable key={entry.variant.id} accessibilityRole="button"
        accessibilityLabel={`Add ${traits.getName(entry.product)}`} onPress={() => sale.add(entry, traits)}
        className="rounded-md border border-border bg-card px-4 py-2 min-h-11 justify-center">
        <Text className="text-foreground">Add {traits.getName(entry.product)}</Text>
      </Pressable>)}
    </View>
    {cartWidth === undefined ? cart : <View testID="sale-charges-cart-frame" style={{ width: cartWidth }} className="flex-1 min-h-0">{cart}</View>}
  </View>;
}

/** `?scanner=1` reads a keyboard-wedge scanner and lists its codes; `&min=4` is its shortest barcode. */
export function ScannedCodes() {
  const { scanner, min } = useLocalSearchParams<{ scanner?: string; min?: string }>();
  const [codes, setCodes] = useState<string[]>([]);
  const enabled = scanner === '1';
  useBarcodeScanner({ enabled, minChars: min ? Number(min) : undefined, onScan: (code) => setCodes((all) => [...all, code]) });
  return enabled ? <Text testID="scanned-codes" className="text-foreground">{codes.join(' ')}</Text> : null;
}

/** `?v=4` is a store on order.create 4, which takes no fees, shipping or custom lines: the Cart offers no "Add charge".
 * `?editor=popover` opens each line's quantity and price in v2's keypad popover, with 5/10/15% quick discounts.
 * `&commit=close` makes that popover v2's grow keypad: −, + and trash, no Apply; Done writes and Escape discards.
 * `&dense=1` adds a long-named product on sale, for the cart text e2e.
 * `&cartWidth=300` sets the cart to 300 px, the narrowest width that still shows the Price column. */
export default function SaleChargesScreen() {
  const { v, editor, commit, cartWidth: width, dense } = useLocalSearchParams<{ v?: string; editor?: string; commit?: string; cartWidth?: string; dense?: string }>();
  const cartWidth = Number(width);
  const orderCreate = v === '4' ? 4 : 5;
  return (
    <View className="flex-1 bg-background" testID="sale-charges-screen">
      <Stack.Screen options={{ title: 'Cart charges' }} />
      <ScannedCodes />
      <TaxProvider {...taxProviderProps(settings)}>
        <Sale key={orderCreate} capabilities={{ orderCreate, lineTax: { none: true, classes: true } }} editor={editor} commit={commit} dense={dense}
          cartWidth={Number.isInteger(cartWidth) && cartWidth >= 1 ? cartWidth : undefined} />
      </TaxProvider>
    </View>
  );
}
