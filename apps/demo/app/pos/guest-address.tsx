import { useMemo, useState } from 'react';
import { Pressable, ScrollView, View, useWindowDimensions } from 'react-native';
import { Stack, useLocalSearchParams } from 'expo-router';
import {
  AddressEditor, Button, Cart, CustomerDropdown, Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle, Receipt, Tender, Text, useT,
  type AddressEditorValue,
} from '@tallyui/components';
import { wooProductTraits as traits } from '@tallyui/connector-woocommerce';
import type { Customer } from '@tallyui/core';
import { TaxProvider, catalogueEntries, taxProviderProps, useSale } from '@tallyui/pos';
import { addressDisabledReason, demoTaxContextFor, guestAddressSettings } from '../../lib/guest-address';

// Built once: a new taxContextFor restarts an idle sale (sale-tax-contexts.ts).
const taxContextFor = demoTaxContextFor(guestAddressSettings);
const entries = catalogueEntries([{ id: 10, name: 'Shirt', price: '10.00' }], traits, { currency: guestAddressSettings.currency });

/** Two made-up customers with no addresses, matched by name or email (a stand-in for the connector); nothing is written to them. */
const customers: Customer[] = [['alice', 'Alice Martin'], ['sam', 'Sam Lee']].map(([id, name]) => ({ id, name, email: `${id}@example.com` }));
const search = (query: string) => Promise.resolve(customers.filter((customer) =>
  `${customer.name} ${customer.email}`.toLowerCase().includes(query.trim().toLowerCase())));
const browse = () => Promise.resolve(customers);

/** The editor's countries: GB and AU take free-text states, US picks from three. */
const countries = [{ value: 'GB', label: 'United Kingdom' }, { value: 'US', label: 'United States' }, { value: 'AU', label: 'Australia' }];
const US_STATES = [{ value: 'CA', label: 'California' }, { value: 'NY', label: 'New York' }, { value: 'TX', label: 'Texas' }];
const statesFor = (country: string) => (country === 'US' ? US_STATES : undefined);
// The components' two-column split (packages/components/src/layout/checkout-layout.tsx:20); not exported.
const splitBreakpoint = 768;
const button = 'min-h-11 justify-center rounded-md border border-border bg-card px-4 py-2';

function Sale({ initialCap }: { initialCap: number }) {
  const t = useT();
  const { width, height } = useWindowDimensions();
  // The server's order.create, switched in place: the sale is not remounted, so an address accepted at 8 meets 11.
  const [switched, setSwitched] = useState<number | null>(null);
  const cap = switched ?? initialCap;
  const capabilities = useMemo(() => ({ orderCreate: cap }), [cap]);
  const sale = useSale(guestAddressSettings, { registerId: 'demo-register', cashierRef: 'demo-cashier', capabilities, taxContextFor });
  const [editing, setEditing] = useState(false);
  const [opened, setOpened] = useState(0);
  const [draft, setDraft] = useState<AddressEditorValue>({});
  const [refused, setRefused] = useState(false);
  const customer = sale.order.customer;
  // The dropdown shows the sale's own customer, so a refused pick leaves it as it was.
  const selected = customer ? customers.find((row) => row.id === customer.id) ?? null : null;
  const reason = addressDisabledReason(sale, customer, taxContextFor, cap);
  const open = () => { setDraft({ ...sale.addresses }); setRefused(false); setOpened((n) => n + 1); setEditing(true); };
  const done = () => {
    if (sale.setAddresses(draft.billing, draft.shipping)) setEditing(false);
    else setRefused(true);
  };

  const { stage } = sale;
  if (stage.kind === 'receipt') {
    return <ScrollView testID="sale-receipt" className="flex-1">
      <Receipt order={stage.order} posOrder={stage.posOrder} store={{ name: 'Demo store' }} cashier="Demo cashier"
        registerId="demo-register" newSale={sale.newSale} />
    </ScrollView>;
  }
  if (stage.kind === 'tender' && width < splitBreakpoint) return <ScrollView className="flex-1" contentContainerClassName="grow"><Tender sale={sale} /></ScrollView>;
  if (stage.kind === 'tender') return <View className="flex-1 flex-row"><ScrollView className="flex-1" contentContainerClassName="grow"><Tender sale={sale} ledger={false} /></ScrollView><View className="w-96 border-l border-border"><Cart sale={sale} showTotal={false} checkoutTitle tenderLedger={{ readOnlyLines: true }} /></View></View>;
  return <View className="flex-1">
    <View className="gap-3 p-3">
      <View className="flex-row flex-wrap items-center gap-2">
        {entries.map((entry) => <Pressable key={entry.variant.id} accessibilityRole="button" accessibilityLabel={`Add ${traits.getName(entry.product)}`}
          onPress={() => sale.add(entry, traits)} className={button}>
          <Text className="text-foreground">Add {traits.getName(entry.product)}</Text>
        </Pressable>)}
        <Pressable accessibilityRole="button" testID="guest-address-cap" onPress={() => setSwitched(cap === 8 ? 11 : 8)} className={button}>
          <Text className="text-foreground">{`Server order.create ${cap}`}</Text>
        </Pressable>
      </View>
      <View className="self-start rounded-md border border-border bg-card px-2 py-2">
        <CustomerDropdown search={search} browse={browse} selected={selected} addresses={sale.addresses} online
          onSelect={(picked) => sale.setCustomer(picked ? { id: picked.id, name: picked.name, email: picked.email } : null)}
          onEditAddress={() => open()} hasAddress={!!(sale.addresses.billing || sale.addresses.shipping)} disabledReason={reason ?? undefined} />
      </View>
    </View>
    <Cart sale={sale} showTotal={false} checkout={{ onCheckout: () => sale.startTender('cash') }} />
    <Dialog open={editing} onOpenChange={setEditing}>
      <DialogContent testID="address-editor-dialog" className="flex-col overflow-hidden" style={{ maxHeight: Math.max(280, height - 64) }}>
        <DialogHeader><DialogTitle>{t('pos_cart.edit_customer_address')}</DialogTitle></DialogHeader>
        <ScrollView className="flex-1" testID="address-editor-body">
          {refused && sale.error ? <Text testID="guest-address-error" role="alert" className="mb-3 text-destructive">{sale.error}</Text> : null}
          {/* Keyed by each open, so shipping's link to billing is read again from the sale. */}
          <AddressEditor key={opened} value={draft} onChange={setDraft} countries={countries} statesFor={statesFor} defaultCountry="GB"
            disabledReason={reason ?? undefined} />
        </ScrollView>
        <DialogFooter bordered className="flex-row items-center justify-between gap-2">
          <Text className="flex-1 text-sm text-muted-foreground">{t('pos_cart.changes_save_to_order')}</Text>
          <Button testID="address-editor-done" className="h-11" onPress={done}><Text>Done</Text></Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  </View>;
}

/** A guest sale's hand-entered address against a platform that cannot place every address in a tax zone. The store is
 * London (20% VAT) with an AU rate (10%); US is the country this demo's platform cannot place. At order.create 11 (the
 * default) the till refuses a US address on Done. `?orderCreate=8` starts at 8, where it is accepted; switching to 11 then
 * shows the reason on the pin and the editor, and Checkout is refused until Remove then Done clears the address. */
export default function GuestAddressScreen() {
  const { orderCreate } = useLocalSearchParams<{ orderCreate?: string }>();
  return (
    <View className="flex-1 bg-background" testID="guest-address-screen">
      <Stack.Screen options={{ title: 'Guest address' }} />
      <View className="m-3 rounded-md border border-border bg-card p-3">
        <Text className="text-sm text-muted-foreground">
          US is the country this demo&apos;s platform cannot place in a tax zone. At order.create 11 the till refuses a US address.
          At 8 it is accepted, and switching to 11 then shows the refusal: the address cannot be edited and Checkout is refused.
          Remove, then Done, clears it.
        </Text>
      </View>
      <TaxProvider {...taxProviderProps(guestAddressSettings)}>
        <Sale initialCap={orderCreate === '8' ? 8 : 11} />
      </TaxProvider>
    </View>
  );
}
