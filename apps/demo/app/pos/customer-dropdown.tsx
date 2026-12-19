import { useState } from 'react';
import { ScrollView, useWindowDimensions, View } from 'react-native';
import { Stack, useLocalSearchParams } from 'expo-router';
import {
  AddressEditor, BoxIcon, Button, CustomerDropdown, Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle,
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger, FileInvoiceIcon,
  FiltersIcon, IconButton, PlusIcon, TagIcon, Text, TruckIcon, UserPlusIcon, useT, type AddressEditorValue,
} from '@tallyui/components';
import type { Customer } from '@tallyui/core';

/** The dropdown's page size (its PAGE_SIZE, v2's 50): the demo hands out this many per page. */
const PAGE = 50;
const first = ['Ava', 'Ben', 'Cleo', 'Dan', 'Eve', 'Finn', 'Gia', 'Hugo', 'Iris', 'Jack'];
const last = ['Baker', 'Clark', 'Diaz', 'Evans', 'Fox', 'Grant', 'Hill', 'Irwin', 'Jones', 'King', 'Lopez', 'Moore'];
/** Six named customers and 120 more (10 first names x 12 last names), so the browse ends after three pages: 50, 50, 26. */
const customers: Customer[] = [
  ['alice', 'Alice Martin'], ['andy', 'Andy Abbott'], ['joel', 'Joel Abbe'], ['kevin', 'Kevin Ablett'], ['priya', 'Priya Shah-Ramaswamy Venkataraman-Krishnamurthy'], ['sam', 'Sam Lee'],
  ...last.flatMap((surname) => first.map((given) => [`${given}-${surname}`.toLowerCase(), `${given} ${surname}`])),
].map(([id, name]) => ({ id, name, email: `${id}@example.com` }));
const lastName = (customer: Customer) => customer.name.split(' ').at(-1) ?? '';
const sorted = [...customers].sort((a, b) => lastName(a).localeCompare(lastName(b)));
const slice = (all: Customer[], page: number) => all.slice((page - 1) * PAGE, page * PAGE);

/** Made-up customers matched by name or email, case-insensitive, a page at a time after a 300 ms wait (a stand-in for the connector). */
const search = (query: string, page = 1) => new Promise<Customer[]>((resolve) => setTimeout(() => resolve(slice(customers.filter((customer) =>
  `${customer.name} ${customer.email}`.toLowerCase().includes(query.trim().toLowerCase())), page)), 300));
/** v2's customer browse for an empty query: the made-up customers by last name, a page at a time, after the same wait. */
const browse = (page = 1) => new Promise<Customer[]>((resolve) => setTimeout(() => resolve(slice(sorted, page)), 300));

/** A small country list for the editor: GB and AU take free-text states, US picks from three. */
const countries = [{ value: 'GB', label: 'United Kingdom' }, { value: 'US', label: 'United States' }, { value: 'AU', label: 'Australia' }];
const US_STATES = [{ value: 'CA', label: 'California' }, { value: 'NY', label: 'New York' }, { value: 'TX', label: 'Texas' }];
const statesFor = (country: string) => (country === 'US' ? US_STATES : undefined);

export default function CustomerDropdownScreen() {
  const { addressLocked, customerAdd } = useLocalSearchParams<{ addressLocked?: string; customerAdd?: string }>();
  const customerAddOff = customerAdd === 'off';
  const disabledReason = addressLocked === '1' ? 'Addresses are locked in this demo.' : undefined;
  const t = useT();
  const { height } = useWindowDimensions();
  const [selected, setSelected] = useState<Customer | null>(null);
  const [addresses, setAddresses] = useState<AddressEditorValue>({});
  const [editing, setEditing] = useState(false);
  const [picked, setPicked] = useState<string | null>(null);
  const [settingsRequested, setSettingsRequested] = useState(false);
  // v2 customer.tsx:52: the pin is lit once billing has an address.
  const hasAddress = !!(addresses.billing?.address1 || addresses.billing?.city || addresses.billing?.postcode);
  // v2 use-add-customer.ts:56-67: picking a customer replaces the sale's addresses with theirs (the demo's have none).
  const pick = (customer: Customer | null) => {
    setSelected(customer);
    setAddresses({ billing: customer?.billing, shipping: customer?.shipping });
  };
  return (
    <ScrollView className="flex-1 bg-background" contentContainerClassName="p-4 gap-6" testID="customer-dropdown-screen">
      <Stack.Screen options={{ title: 'CustomerDropdown' }} />
      {/* v2's cart head row: the chip, then the add and cart-settings buttons at the far right (cart-header.tsx). */}
      <View className="max-w-md rounded-lg border border-border bg-card">
        <View className="flex-row items-center gap-2 border-b border-border px-2 py-2">
          <View className="min-w-0 flex-1 flex-row items-center">
            <CustomerDropdown search={search} browse={browse} selected={selected} addresses={addresses} onSelect={pick} online
              onEditAddress={() => setEditing(true)} hasAddress={hasAddress} disabledReason={disabledReason} />
          </View>
          {/* The + opens v2's add menu (add-cart-items-menu.tsx) and the sliders button opens cart settings. */}
          <View className="shrink-0 flex-row items-center">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <IconButton variant="ghost" className="h-11 w-11" testID="customer-dropdown-demo-add"
                accessibilityLabel={t('pos_cart.add_menu')}>
                <View className="text-muted-foreground"><PlusIcon size={18} strokeWidth={1.5} className="text-muted-foreground" /></View>
              </IconButton>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" testID="customer-dropdown-demo-add-menu">
              {/* TallyUI has no Pro tier, so the row is live by default. With ?customerAdd=off a host that cannot create customers shows it greyed out and disabled, as v2 does for a cashier without permission. */}
              <DropdownMenuItem testID="customer-dropdown-demo-menu-customer" disabled={customerAddOff}
                onPress={() => setPicked(t('common.add_new_customer'))}>
                <UserPlusIcon size={18} /><Text>{t('common.add_new_customer')}</Text>
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem testID="customer-dropdown-demo-menu-misc" onPress={() => setPicked(t('pos_cart.add_miscellaneous_product'))}>
                <BoxIcon size={18} /><Text>{t('pos_cart.add_miscellaneous_product')}</Text>
              </DropdownMenuItem>
              <DropdownMenuItem testID="customer-dropdown-demo-menu-fee" onPress={() => setPicked(t('pos_cart.add_fee'))}>
                <FileInvoiceIcon size={18} /><Text>{t('pos_cart.add_fee')}</Text>
              </DropdownMenuItem>
              <DropdownMenuItem testID="customer-dropdown-demo-menu-discount" onPress={() => setPicked(t('pos_cart.add_discount'))}>
                <TagIcon size={18} /><Text>{t('pos_cart.add_discount')}</Text>
              </DropdownMenuItem>
              <DropdownMenuItem testID="customer-dropdown-demo-menu-shipping" onPress={() => setPicked(t('pos_cart.add_shipping'))}>
                <TruckIcon size={18} /><Text>{t('pos_cart.add_shipping')}</Text>
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          <IconButton variant="ghost" className="h-11 w-11" testID="customer-dropdown-demo-settings"
            accessibilityLabel="Cart settings" onPress={() => setSettingsRequested(true)}>
            <View className="text-muted-foreground"><FiltersIcon size={18} strokeWidth={1.5} className="text-muted-foreground" /></View>
          </IconButton>
          </View>
        </View>
      </View>
      {picked ? <Text testID="customer-dropdown-demo-menu-picked" className="text-foreground">{picked} pressed: a host opens its form here.</Text> : null}
      {settingsRequested ? <Text testID="customer-dropdown-demo-settings-requested" className="text-foreground">Cart settings pressed: a host opens its cart display settings here.</Text> : null}
      {/* v2's edit-cart-customer dialog: the editor scrolls, the footer stays. */}
      <Dialog open={editing} onOpenChange={setEditing}>
        <DialogContent testID="address-editor-dialog" className="flex-col overflow-hidden" style={{ maxHeight: Math.max(280, height - 64) }}>
          <DialogHeader><DialogTitle>{t('pos_cart.edit_customer_address')}</DialogTitle></DialogHeader>
          <ScrollView className="flex-1" testID="address-editor-body">
            {/* Keyed by customer, so shipping's link to billing is read again for each. */}
            <AddressEditor key={selected?.id ?? 'guest'} value={addresses} onChange={setAddresses} countries={countries} statesFor={statesFor}
              defaultCountry="GB" disabledReason={disabledReason} />
          </ScrollView>
          <DialogFooter bordered className="flex-row items-center justify-between gap-2">
            <Text className="flex-1 text-sm text-muted-foreground">{t('pos_cart.changes_save_to_order')}</Text>
            <Button testID="address-editor-done" className="h-11" onPress={() => setEditing(false)}><Text>Done</Text></Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </ScrollView>
  );
}
