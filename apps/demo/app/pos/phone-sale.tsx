// The phone sale screen (N3): v2's Products / Cart bottom tabs, both panes mounted, the cart's count on its tab. The cart
// ends in v2's checkout foot (⋮ and "Checkout €X", no Total row) with the open-sale tabs under it, over a real drafts
// collection so + parks the sale and a tab switches back; Checkout opens the tender pane, then the receipt, as the phone body.
// v2's register bar (menu, Store · Register, cashier) heads the screen inside the demo's AppShell so the menu opens
// the phone drawer.
// The Cart tab's Customer row is v2's cart head (chip with its address pin, + add menu, sliders). The + menu hosts
// the order discount and charges in place of the cart's own buttons.
// While the tabs overflow, the strip's count cell opens the library's OpenSalesList over the cart, as v2 (cart/tabs.tsx); the strip stays put.
// v2 sale-phone.jpg catalogue chrome: search controls, six filter pills and a footer tally with sync.
import { useEffect, useState, type ReactNode } from 'react';
import { ScrollView, View } from 'react-native';
import { Stack, useLocalSearchParams, useNavigation, useRouter } from 'expo-router';
import {
  AppShell, Cart, Catalogue, OpenSalesList, OpenSaleTabs, POSLayout, Receipt, RegisterBar, ScaleProvider, Tender, Text, saleErrorText, useT,
  type CartColumnSettings,
} from '@tallyui/components';
import { medusaConnector } from '@tallyui/connector-medusa';
import { ConnectorProvider, type StoreSettings } from '@tallyui/core';
import { TaxProvider, openSales, taxProviderProps, useParkedSales, useSale } from '@tallyui/pos';
import { DEMO_NAV } from '../../lib/demo-nav';
import { DEMO_ROUTES } from '../../lib/demo-shell';
import { useSaleCartHead } from '../../lib/sale-cart-head';
import { useSaleCatalogueChrome } from '../../lib/sale-catalogue-chrome';
import { DEMO_ACTOR, useDemoRegister, type DemoRegisterDb } from '../../lib/use-demo-register';

const settings: StoreSettings = {
  currency: 'EUR', pricesIncludeTax: false, taxRatesPpm: { default: 250000, 'reduced-rate': 100000 },
};

function Sale({ db, header }: { db: DemoRegisterDb; header: ReactNode }) {
  const sale = useSale(settings, { registerId: 'demo-register', cashierRef: 'demo-cashier', drafts: db.order_drafts, capabilities: { orderCreate: 5, lineTax: { none: true, classes: true } } });
  const catalogue = useSaleCatalogueChrome((entry) => sale.add(entry, catalogue.traits));
  const { parked } = useParkedSales(db.order_drafts);
  const [showingAll, setShowingAll] = useState(false);
  const t = useT();
  // switchSale's refusal, shown over the tabs until a switch succeeds.
  const [refusal, setRefusal] = useState<string | null>(null);
  const switchTo = (id: string | null) => sale.switchSale(id).catch((error: unknown) => (error instanceof Error && error.message) || String(error)).then(setRefusal);
  const [columns, setColumns] = useState<CartColumnSettings>({});
  const head = useSaleCartHead({ sale, testIDPrefix: 'phone-sale', columns, onColumnsChange: setColumns });
  const sales = openSales(sale.order, parked);
  const cartCount = sale.order.lineItems.reduce((sum, line) => sum + line.quantity, 0);
  const { stage } = sale;
  // sale-charges.tsx's phone panes: the tender with its own ledger, then the receipt.
  const renderCheckout = stage.kind === 'receipt'
    ? () => <ScrollView testID="sale-receipt" className="flex-1">
      <Receipt order={stage.order} posOrder={stage.posOrder} store={{ name: 'Demo store' }} cashier="Demo cashier"
        registerId="demo-register" newSale={sale.newSale} />
    </ScrollView>
    : stage.kind === 'tender' ? () => <View className="flex-1"><Tender sale={sale} completeOnPaid pinnedAction /></View> : undefined;
  return <POSLayout layout="stacked" tabBar="bottom" cartCount={cartCount} renderCheckout={renderCheckout}
    headerSlot={header}
    cartSlot={<View className="flex-1">
      <View className="flex-1">
        {head.row}
        <Cart sale={sale} orderActions={false} columns={columns} lineEditor="popover" lineCommit="close" showTotal={false}
          checkout={{ onCheckout: () => sale.startTender('cash') }} noteSheet={{}} />
        {showingAll && <OpenSalesList sales={sales} currency="EUR" className="absolute inset-0"
          onSelect={(id) => void switchTo(id)} onClose={() => setShowingAll(false)} />}
        {head.dialogs}
      </View>
      {refusal ? <Text role="alert" testID="switch-refusal" className="px-3 py-2 text-destructive">{saleErrorText(t, refusal)}</Text> : null}
      <OpenSaleTabs sales={sales} currency="EUR" onShowAll={() => setShowingAll((open) => !open)} showingAll={showingAll}
        onSelect={(id) => { setShowingAll(false); void switchTo(id); }}
        onNew={() => { setShowingAll(false); void switchTo(null); }}
        onNewWhenBlank={() => setShowingAll(false)} />
    </View>}
    browseSlot={<Catalogue products={catalogue.products} traits={catalogue.traits} currency="EUR" lastSyncedAt={null} {...catalogue.chrome}
      onSelect={(entry) => sale.add(entry, catalogue.traits)} cartLines={sale.order.lineItems} />} />;
}

export default function PhoneSaleScreen() {
  const { scale: param } = useLocalSearchParams<{ scale?: string }>();
  const scale = (['compact', 'regular', 'spacious'] as const).find((step) => step === param);
  // The demo sale rings without a register session, so sessions are off and the bar draws no 'Register closed' pill, like v2's phone bar.
  const { db, register } = useDemoRegister({ enabled: false });
  const [active, setActive] = useState('pos');
  const router = useRouter();
  // POS leads back to the demo index and other routed items open their demo pages so the phone drawer has a way out while POS is current.
  const onNavigate = (id: string) => {
    if (id in DEMO_ROUTES) router.replace(DEMO_ROUTES[id]);
    else setActive(id);
  };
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
      <AppShell navItems={DEMO_NAV} activeId={active} onNavigate={onNavigate}>
        <TaxProvider {...taxProviderProps(settings)}>
          {!db ? <Text>Loading…</Text> : scale ? <ScaleProvider scale={scale}><Sale db={db} header={header} /></ScaleProvider> : <Sale db={db} header={header} />}
        </TaxProvider>
      </AppShell>
    </ConnectorProvider>
  );
}
