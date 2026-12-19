// The phone sale screen (N3): v2's Products / Cart bottom tabs, both panes mounted, the cart's count on its tab. The cart
// ends in v2's checkout foot (⋮ and "Checkout €X", no Total row) with the open-sale tabs under it, over a real drafts
// collection so + parks the sale and a tab switches back; Checkout opens the tender pane, then the receipt, as the phone body.
// v2's register bar (menu, Store · Register, cashier) heads the screen inside the demo's AppShell so the menu opens
// the phone drawer.
// The Cart tab's Customer row is v2's cart head (chip with its address pin, + add menu, sliders). The + menu hosts
// the order discount and charges in place of the cart's own buttons.
// While the tabs overflow, the strip's count cell opens the library's OpenSalesList over the cart, as v2 (cart/tabs.tsx); the strip stays put.
import { useEffect, useState, type ReactNode } from 'react';
import { ScrollView, View } from 'react-native';
import { Stack, useLocalSearchParams, useNavigation } from 'expo-router';
import {
  AppShell, Cart, CartColumnsForm, Catalogue, ChargeForm, CustomerDropdown, Dialog, DialogContent, DialogHeader, DialogTitle,
  DiscountForm, OpenSalesList, OpenSaleTabs, POSLayout, Receipt, RegisterBar, ScaleProvider, Tender, Text,
  type AddressEditorValue, type CartColumnSettings,
} from '@tallyui/components';
import { medusaConnector } from '@tallyui/connector-medusa';
import { ConnectorProvider, type Customer, type StoreSettings } from '@tallyui/core';
import { TaxProvider, openSales, taxProviderProps, useParkedSales, useSale } from '@tallyui/pos';
import { CartAddMenu, CartAddressDialog, CartSettingsButton, type CartAddRow } from '../../lib/cart-head-controls';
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

const customers: Customer[] = [
  ['alice', 'Alice Martin'], ['sam', 'Sam Lee'], ['priya', 'Priya Shah-Ramaswamy Venkataraman-Krishnamurthy'],
].map(([id, name]) => ({ id, name, email: `${id}@example.com` }));
const search = (query: string) => Promise.resolve(customers.filter((customer) =>
  `${customer.name} ${customer.email}`.toLowerCase().includes(query.trim().toLowerCase())));
const browse = () => Promise.resolve(customers);

function Sale({ db, header }: { db: DemoRegisterDb; header: ReactNode }) {
  const sale = useSale(settings, { registerId: 'demo-register', cashierRef: 'demo-cashier', drafts: db.order_drafts, capabilities: { orderCreate: 5, lineTax: { none: true, classes: true } } });
  const { parked } = useParkedSales(db.order_drafts);
  const [showingAll, setShowingAll] = useState(false);
  const [editing, setEditing] = useState(false);
  const [opened, setOpened] = useState(0);
  const [draft, setDraft] = useState<AddressEditorValue>({});
  const [refused, setRefused] = useState(false);
  const [adding, setAdding] = useState<CartAddRow | null>(null);
  const [addLabel, setAddLabel] = useState('');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [columns, setColumns] = useState<CartColumnSettings>({});
  const { billing } = sale.addresses;
  const hasAddress = !!(billing?.address1 || billing?.city || billing?.postcode);
  const open = () => { setDraft({ ...sale.addresses }); setRefused(false); setOpened((n) => n + 1); setEditing(true); };
  const done = () => {
    if (sale.setAddresses(draft.billing, draft.shipping)) setEditing(false);
    else setRefused(true);
  };
  const chargeKind = adding === 'misc' ? 'custom' : adding === 'fee' || adding === 'shipping' ? adding : null;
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
        <View testID="phone-sale-customer-row" className="flex-row items-center gap-2 border-b border-border bg-card px-2 py-1.5">
          <View className="min-w-0 flex-1 flex-row items-center">
            <CustomerDropdown search={search} browse={browse} selected={selected} addresses={sale.addresses} online
              onSelect={(picked) => sale.setCustomer(picked ? { id: picked.id, name: picked.name, email: picked.email } : null)}
              onEditAddress={open} hasAddress={hasAddress} />
          </View>
          <View className="shrink-0 flex-row items-center">
            <CartAddMenu testIDPrefix="phone-sale" customerAddDisabled onPick={(row, label) => { setAdding(row); setAddLabel(label); }} />
            <CartSettingsButton testID="phone-sale-cart-settings" onPress={() => setSettingsOpen(true)} />
          </View>
        </View>
        <Cart sale={sale} orderActions={false} columns={columns} lineEditor="popover" lineCommit="close" showTotal={false}
          checkout={{ onCheckout: () => sale.startTender('cash') }} noteSheet={{}} />
        {showingAll && <OpenSalesList sales={sales} currency="EUR" className="absolute inset-0"
          onSelect={(id) => void sale.switchSale(id)} onClose={() => setShowingAll(false)} />}
        <CartAddressDialog open={editing} onOpenChange={setEditing} editorKey={opened} value={draft} onChange={setDraft}
          onDone={done} error={refused && sale.error ? sale.error : undefined} errorTestID="phone-sale-address-error" />
        <Dialog open={adding !== null && adding !== 'customer'} onOpenChange={(o) => { if (!o) setAdding(null); }}>
          <DialogContent testID="phone-sale-add-dialog" side="right" showClose className="bg-card">
            <DialogHeader><DialogTitle>{addLabel}</DialogTitle></DialogHeader>
            {chargeKind ? <ChargeForm layout="dialog" kind={chargeKind} currency={sale.order.currency}
              lineTax={sale.capabilities?.lineTax} allowPercent={chargeKind === 'fee'} pricesIncludeTax={sale.order.pricesIncludeTax}
              onApply={({ kind, name, amountMinor, taxStatus, taxClass, amountIncludesTax, percent, methodId, virtual, downloadable }) => {
                const result = kind === 'custom' ? sale.addCustomLine({ name, priceMinor: amountMinor, taxStatus, taxClass,
                  ...(virtual ? { virtual: true } : {}), ...(downloadable ? { downloadable: true } : {}) })
                  : kind === 'fee' ? sale.addFee({ name, amountMinor, taxStatus, taxClass, amountIncludesTax, percent })
                    : sale.addShipping({ name, amountMinor, taxStatus, taxClass, amountIncludesTax, ...(methodId ? { methodId } : {}) });
                if (typeof result === 'string') return result;
                setAdding(null);
                return null;
              }} onClose={() => setAdding(null)} /> : adding === 'discount' ? (
              <DiscountForm layout="dialog" currency={sale.order.currency} onApply={(discount) => {
                const refused = sale.applyDiscount(null, discount);
                if (refused === null) setAdding(null);
                return refused;
              }} onClose={() => setAdding(null)} />
            ) : null}
          </DialogContent>
        </Dialog>
        <Dialog open={settingsOpen} onOpenChange={setSettingsOpen}>
          <DialogContent testID="phone-sale-cart-settings-dialog" side="right" showClose className="bg-card">
            <DialogHeader><DialogTitle>Cart Settings</DialogTitle></DialogHeader>
            <ScrollView className="flex-1">
              <CartColumnsForm value={columns} onChange={setColumns} showReset />
            </ScrollView>
          </DialogContent>
        </Dialog>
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
