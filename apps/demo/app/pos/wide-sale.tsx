// v2 sale-wide.jpg puts the catalogue beside the cart, with the open-sale tabs under the cart.
// v2 stilled-cart.tsx draws the same stilled cart on the receipt, with the tabs under it reading "Paid · receipt".
// v2's register bar heads the cart column inside the rail shell.
// v2's Customer row (chip with its address pin, + add menu, sliders) heads the cart under the register bar, shared with the phone sale.
// When the tabs overflow, the count cell opens the list as in v2 cart/tabs.tsx:
// "the list comes out of the strip and covers the cart beside it; the strip stays put".
// v2 sale-wide.jpg catalogue chrome: search controls, six filter pills and a footer tally with sync.
// v2 cart/foot.tsx: the outline ⋮ left of Checkout opens Order details (note.jpg), as on the phone sale.
// Below 768 px (v2 sale-phone.jpg) the register bar with its ☰ menu heads the screen and Products / Cart sit in the bottom tab bar, as on the phone sale.
import { useEffect, useState, type ReactNode } from 'react';
import { ScrollView, View, useWindowDimensions } from 'react-native';
import { Stack, useNavigation, useRouter } from 'expo-router';
import { AppShell, Cart, Catalogue, OpenSalesList, OpenSaleTabs, POSLayout, Receipt, RegisterBar, Tender, Text, saleErrorText, useT, useTender, type CartColumnSettings } from '@tallyui/components';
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

function Sale({ db, header }: { db: DemoRegisterDb; header: (stacked: boolean) => ReactNode }) {
  // POSLayout's own breakpoint (pos-layout.tsx): below it the layout stacks and draws no cartHeadSlot.
  const stacked = useWindowDimensions().width < 768;
  const sale = useSale(settings, { registerId: 'demo-register', cashierRef: 'demo-cashier', drafts: db.order_drafts, capabilities: { orderCreate: 5, lineTax: { none: true, classes: true } } });
  const catalogue = useSaleCatalogueChrome((entry) => sale.add(entry, catalogue.traits));
  const { parked } = useParkedSales(db.order_drafts);
  const [showingAll, setShowingAll] = useState(false);
  const t = useT();
  // switchSale's refusal, shown over the tabs until a switch succeeds.
  const [refusal, setRefusal] = useState<string | null>(null);
  const switchTo = (id: string | null) => sale.switchSale(id).catch((error: unknown) => (error instanceof Error && error.message) || String(error)).then(setRefusal);
  const [columns, setColumns] = useState<CartColumnSettings>({});
  const head = useSaleCartHead({ sale, testIDPrefix: 'wide-sale', columns, onColumnsChange: setColumns });
  const cartCount = sale.order.lineItems.reduce((sum, line) => sum + line.quantity, 0);
  const { stage } = sale;
  const sales = openSales(sale.order, parked).map((open) => open.current && stage.kind === 'receipt' ? { ...open, atReceipt: true } : open);
  const tender = useTender(sale);
  // Enable completeOnPaid because v2 completes the sale on the leg that pays it in full (land-answer.ts / sale-completion.ts isSaleComplete).
  const renderCheckout = stage.kind === 'tender'
    ? (layout: 'split' | 'stacked') => <ScrollView className="flex-1" contentContainerClassName="grow"><Tender sale={sale} tender={tender} ledger={layout === 'stacked'} completeOnPaid /></ScrollView>
    : stage.kind === 'receipt'
      ? () => <ScrollView testID="sale-receipt" className="flex-1">
        <Receipt order={stage.order} posOrder={stage.posOrder} store={{ name: 'Demo store' }} cashier="Demo cashier"
          registerId="demo-register" newSale={sale.newSale} />
      </ScrollView>
      : undefined;
  const tabs = <>
    {refusal ? <Text role="alert" testID="switch-refusal" className="px-3 py-2 text-destructive">{saleErrorText(t, refusal)}</Text> : null}
    <OpenSaleTabs sales={sales} currency="EUR" onShowAll={() => setShowingAll((open) => !open)} showingAll={showingAll}
      onSelect={(id) => { setShowingAll(false); void switchTo(id); }}
      onNew={() => { setShowingAll(false); void switchTo(null); }}
      onNewWhenBlank={() => setShowingAll(false)} />
  </>;
  const list = showingAll && <OpenSalesList sales={sales} currency="EUR" className="absolute inset-0"
    onSelect={(id) => void switchTo(id)} onClose={() => setShowingAll(false)} />;
  const cart = stage.kind === 'tender'
    ? <Cart sale={sale} lineEditor="popover" lineCommit="close" showTotal={false} checkoutTitle tenderLedger={{}} picker={tender.picker} />
    : stage.kind === 'receipt' ? <View className="flex-1">
      <View testID="wide-sale-receipt-cart" className="flex-1">
        <Cart sale={sale} lineEditor="popover" lineCommit="close" showTotal={false} checkoutTitle tenderLedger={{}} />
        {list}
      </View>
      {tabs}
    </View>
    : <View className="flex-1">
      <View testID="wide-sale-cart" className="flex-1">
        {head.row}
        <Cart sale={sale} orderActions={false} columns={columns} lineEditor="popover" lineCommit="close" showTotal={false} checkout={{ onCheckout: () => sale.startTender('cash') }} noteSheet={{}} />
        {list}
        {head.dialogs}
      </View>
      {tabs}
    </View>;
  const bar = header(stacked);
  return <POSLayout headerSlot={stacked ? bar : undefined} cartHeadSlot={stacked ? undefined : bar}
    tabBar="bottom" cartCount={cartCount} cartSlot={cart} renderCheckout={renderCheckout}
    columnKey={stage.kind === 'receipt' ? `receipt:${stage.posOrder.id}` : undefined}
    browseSlot={<Catalogue products={catalogue.products} traits={catalogue.traits} currency="EUR" lastSyncedAt={null} {...catalogue.chrome}
      onSelect={(entry) => sale.add(entry, catalogue.traits)} cartLines={sale.order.lineItems} />} />;
}

export default function WideSaleScreen() {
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
  const header = (stacked: boolean) => (
    <RegisterBar register={register} registerId="demo-register" online multiRegister
      storeName="Demo Store" registerName="Front counter" cashier={{ name: DEMO_ACTOR.name }}
      onOpenPanel={() => {}} className={stacked ? 'border-b-0' : undefined} />
  );
  return (
    <ConnectorProvider connector={medusaConnector}>
      <Stack.Screen options={{ title: 'Wide sale', headerShown: false }} />
      <AppShell navItems={DEMO_NAV} activeId={active} onNavigate={onNavigate}>
        <TaxProvider {...taxProviderProps(settings)}>
          {!db ? <Text>Loading…</Text> : <Sale db={db} header={header} />}
        </TaxProvider>
      </AppShell>
    </ConnectorProvider>
  );
}
