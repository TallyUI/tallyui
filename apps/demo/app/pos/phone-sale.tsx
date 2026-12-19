// The phone sale screen (N3): v2's Products / Cart bottom tabs, both panes mounted, the cart's count on its tab. The cart
// ends in v2's checkout foot (⋮ and "Checkout €X", no Total row) with the open-sale tabs under it, over a real drafts
// collection so + parks the sale and a tab switches back; Checkout opens the tender pane, then the receipt, as the phone body.
// v2's register bar (menu, Store · Register, cashier) heads the screen inside the demo's AppShell so the menu opens
// the phone drawer.
// The Cart tab opens with v2's Customer row (the shared CustomerDropdown on the sale's customer) above the line table.
// While the tabs overflow, the strip's count cell opens the open-sales list over the cart, as v2 (cart/tabs.tsx); the strip stays put.
import { useEffect, useState, type ReactNode } from 'react';
import { Pressable, ScrollView, View } from 'react-native';
import { Stack, useLocalSearchParams, useNavigation } from 'expo-router';
import { AppShell, Cart, Catalogue, CustomerDropdown, OpenSaleTabs, POSLayout, Receipt, RegisterBar, ScaleProvider, Tender, Text, XIcon } from '@tallyui/components';
import { medusaConnector } from '@tallyui/connector-medusa';
import { ConnectorProvider, type Customer, type StoreSettings } from '@tallyui/core';
import { TaxProvider, openSales, taxProviderProps, useParkedSales, useSale } from '@tallyui/pos';
import { DEMO_NAV } from '../../lib/demo-nav';
import { DEMO_ACTOR, useDemoRegister, type DemoRegisterDb } from '../../lib/use-demo-register';

const traits = medusaConnector.traits.product;
const settings: StoreSettings = {
  currency: 'EUR', pricesIncludeTax: false, taxRatesPpm: { default: 250000, 'reduced-rate': 100000 },
};
const products = [
  { id: 'shirt', title: 'Shirt', status: 'published', variants: [{ id: 'shirt-blue', title: 'Blue', sku: 'SHIRT', prices: [{ amount: 12.5, currency_code: 'eur' }] }] },
  { id: 'mug', title: 'Mug', status: 'published', variants: [{ id: 'mug-white', title: 'White', sku: 'MUG', prices: [{ amount: 8, currency_code: 'eur' }] }] },
];

const customers: Customer[] = [['alice', 'Alice Martin'], ['sam', 'Sam Lee']].map(([id, name]) => ({ id, name, email: `${id}@example.com` }));
const search = (query: string) => Promise.resolve(customers.filter((customer) =>
  `${customer.name} ${customer.email}`.toLowerCase().includes(query.trim().toLowerCase())));
const browse = () => Promise.resolve(customers);

function Sale({ db, header }: { db: DemoRegisterDb; header: ReactNode }) {
  const sale = useSale(settings, { registerId: 'demo-register', cashierRef: 'demo-cashier', drafts: db.order_drafts, capabilities: { orderCreate: 5, lineTax: { none: true, classes: true } } });
  const { parked } = useParkedSales(db.order_drafts);
  const [showingAll, setShowingAll] = useState(false);
  const sales = openSales(sale.order, parked);
  const customer = sale.order.customer;
  const selected = customer ? customers.find((row) => row.id === customer.id) ?? null : null;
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
    headerSlot={header}
    cartSlot={<View className="flex-1">
      <View className="flex-1">
        <View testID="phone-sale-customer-row" className="flex-row items-center border-b border-border bg-card px-2 py-1.5">
          <CustomerDropdown search={search} browse={browse} selected={selected} addresses={sale.addresses} online
            onSelect={(picked) => sale.setCustomer(picked ? { id: picked.id, name: picked.name, email: picked.email } : null)}
            className="min-w-0 flex-1" />
        </View>
        <Cart sale={sale} lineEditor="popover" lineCommit="close" showTotal={false} checkout={{ onCheckout: () => sale.startTender('cash') }} noteSheet={{}} />
        {showingAll && <View testID="phone-sale-open-sales" className="absolute inset-0 bg-card">
          <View className="h-11 flex-row items-center justify-between border-b border-border px-2">
            <Text>Open sales</Text>
            <Pressable testID="phone-sale-open-sales-close" accessibilityRole="button" accessibilityLabel="Close"
              onPress={() => setShowingAll(false)} className="h-11 w-11 items-center justify-center"><XIcon size={18} /></Pressable>
          </View>
          <ScrollView className="flex-1">
            {sales.map((entry) => <Pressable key={entry.id} testID={`phone-sale-open-sale-${entry.id}`} accessibilityRole="button"
              onPress={() => { if (!entry.current) void sale.switchSale(entry.id); setShowingAll(false); }}
              className="min-h-11 flex-row items-center justify-between border-b border-border px-3">
              <Text className={entry.current ? 'font-semibold' : undefined}>{entry.billingName ?? entry.customerName ?? 'Guest'}</Text>
              <Text className={entry.current ? 'font-semibold' : 'text-muted-foreground'}>{`${entry.itemCount} ${entry.itemCount === 1 ? 'item' : 'items'}`}</Text>
            </Pressable>)}
          </ScrollView>
        </View>}
      </View>
      <OpenSaleTabs sales={sales} currency="EUR" onShowAll={() => setShowingAll((open) => !open)} showingAll={showingAll}
        onSelect={(id) => { setShowingAll(false); void sale.switchSale(id); }}
        onNew={() => { setShowingAll(false); void sale.switchSale(null); }}
        onNewWhenBlank={() => setShowingAll(false)} />
    </View>}
    browseSlot={<Catalogue products={products} traits={traits} currency="EUR" lastSyncedAt={null} statusText="2 products"
      onSelect={(entry) => sale.add(entry, traits)} cartLines={sale.order.lineItems} />} />;
}

export default function PhoneSaleScreen() {
  const { scale: param } = useLocalSearchParams<{ scale?: string }>();
  const scale = (['compact', 'regular', 'spacious'] as const).find((step) => step === param);
  // The demo sale rings without a register session, so sessions are off and the bar draws no 'Register closed' pill, like v2's phone bar.
  const { db, register } = useDemoRegister({ enabled: false });
  const [active, setActive] = useState('pos');
  const navigation = useNavigation();
  useEffect(() => {
    // v2's drawer screens draw no navigator header, so the root stack's `pos` header is hidden while the shell shows.
    const parent = navigation.getParent();
    parent?.setOptions({ headerShown: false });
    return () => parent?.setOptions({ headerShown: true });
  }, [navigation]);
  const header = (
    <RegisterBar register={register} registerId="demo-register" online multiRegister
      storeName="Demo Store" registerName="Front counter" cashier={{ name: DEMO_ACTOR.name }}
      onOpenPanel={() => {}} className="border-b-0" />
  );
  return (
    <ConnectorProvider connector={medusaConnector}>
      <Stack.Screen options={{ title: 'Phone sale', headerShown: false }} />
      <AppShell navItems={DEMO_NAV} activeId={active} onNavigate={setActive}>
        <TaxProvider {...taxProviderProps(settings)}>
          {!db ? <Text>Loading…</Text> : scale ? <ScaleProvider scale={scale}><Sale db={db} header={header} /></ScaleProvider> : <Sale db={db} header={header} />}
        </TaxProvider>
      </AppShell>
    </ConnectorProvider>
  );
}
