// WCPOS v2's Customers screen (screens/main/customers): search, list paged in 10s, Add and Edit over stub store calls.
import { useEffect, useRef, useState } from 'react';
import { ScrollView, useWindowDimensions, View } from 'react-native';
import { Stack, useNavigation } from 'expo-router';
import {
  Button, CustomerEditor, CustomersList, Dialog, DialogContent, DialogHeader, DialogTitle, UserPlusIcon, useT,
  type CustomersListSort,
} from '@tallyui/components';
import type { Customer, CustomerAddress, CustomerInput, CustomerPatch, CustomerTaxId } from '@tallyui/core';

/** v2's "Showing 10 of …" page: the list shows this many more each time it reaches its end. */
const PAGE_SIZE = 10;
const CREATED_AT = '2026-12-06T09:00:00Z';
/** Spread the days so the Date created column shows older days, Yesterday and Today. */
const CREATED_DAYS = ['2026-08-21T10:00:00Z', '2026-09-14T15:30:00Z', '2026-10-03T08:15:00Z', '2026-12-05T12:45:00Z', CREATED_AT];
// v2's use-store-day-label.ts shows a relative day, else a short weekday, day and month.
const shortDayFormat = new Intl.DateTimeFormat('en-AU', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
// v2's date-fns 'EEE d MMM' has no comma. Browsers differ on the en-AU comma, so join the parts with spaces.
const shortDay = (iso: string) => shortDayFormat.formatToParts(new Date(iso))
  .filter((part) => part.type !== 'literal').map((part) => part.value).join(' ');
// The demo's today is the day its Add stamps on a new customer.
const TODAY = CREATED_AT.slice(0, 10);
const YESTERDAY = new Date(Date.parse(TODAY) - 86_400_000).toISOString().slice(0, 10);
const WAIT_MS = 300;

/** A small country list for the editor: GB and AU take free-text states, US picks from three. */
const countries = [{ value: 'GB', label: 'United Kingdom' }, { value: 'US', label: 'United States' }, { value: 'AU', label: 'Australia' }];
const US_STATES = [{ value: 'CA', label: 'California' }, { value: 'NY', label: 'New York' }, { value: 'TX', label: 'Texas' }];
const statesFor = (country: string) => (country === 'US' ? US_STATES : undefined);
const TAX_ID_TYPES = [{ value: 'eu_vat', label: 'EU VAT' }, { value: 'gb_vat', label: 'GB VAT' }, { value: 'us_ein', label: 'US EIN' }];

// first, last, street, city, state, postcode, country
const ROWS: [string, string, string, string, string, string, string][] = [
  ['Ada', 'Abbott', '12 Mill Lane', 'Leeds', '', 'LS1 4AB', 'GB'], ['Ben', 'Archer', '4 Harbour Road', 'Hobart', 'TAS', '7000', 'AU'],
  ['Cleo', 'Barnes', '88 Pine Street', 'Austin', 'TX', '78701', 'US'], ['Dan', 'Bishop', '9 Kiln Row', 'Bristol', '', 'BS1 5TR', 'GB'],
  ['Eve', 'Carter', '31 Ocean Drive', 'Perth', 'WA', '6000', 'AU'], ['Finn', 'Chandler', '210 Elm Avenue', 'Albany', 'NY', '12207', 'US'],
  ['Gia', 'Dawson', '7 Quay Street', 'Cardiff', '', 'CF10 1EP', 'GB'], ['Hugo', 'Ellis', '55 Wattle Way', 'Adelaide', 'SA', '5000', 'AU'],
  ['Iris', 'Fletcher', '18 Orchard Close', 'York', '', 'YO1 7HH', 'GB'], ['Jack', 'Foster', '640 Cedar Court', 'Fresno', 'CA', '93721', 'US'],
  ['Kira', 'Gibson', '3 Bridge Street', 'Bath', '', 'BA2 4AT', 'GB'], ['Leo', 'Hughes', '27 Banksia Road', 'Darwin', 'NT', '0800', 'AU'],
  ['Mia', 'Irving', '402 Maple Road', 'Dallas', 'TX', '75201', 'US'], ['Noah', 'Jennings', '6 Castle Wynd', 'Durham', '', 'DH1 3RW', 'GB'],
  ['Olive', 'Keller', '15 Jetty Lane', 'Cairns', 'QLD', '4870', 'AU'], ['Pete', 'Lambert', '77 Birch Lane', 'Buffalo', 'NY', '14202', 'US'],
  ['Quinn', 'Marsh', '2 Abbey Walk', 'Exeter', '', 'EX1 1HS', 'GB'], ['Rosa', 'Nolan', '60 Gum Tree Rise', 'Geelong', 'VIC', '3220', 'AU'],
  ['Sam', 'Osborne', '13 Mission Street', 'San Jose', 'CA', '95113', 'US'], ['Tess', 'Palmer', '41 Mercer Row', 'Norwich', '', 'NR1 3HT', 'GB'],
  ['Umar', 'Quigley', '8 Reef Parade', 'Mackay', 'QLD', '4740', 'AU'], ['Vera', 'Reid', '99 Walnut Street', 'Houston', 'TX', '77002', 'US'],
  ['Will', 'Sutton', '24 Chapel Hill', 'Truro', '', 'TR1 2HR', 'GB'], ['Xena', 'Turner', '5 Lyrebird Close', 'Ballarat', 'VIC', '3350', 'AU'],
  ['Yusuf', 'Walsh', '310 Aspen Way', 'Oakland', 'CA', '94612', 'US'],
];
const SHIPPING: Record<string, CustomerAddress> = {
  'dan-bishop': { firstName: 'Dan', lastName: 'Bishop', company: 'Bishop Joinery', address1: 'Unit 3, Feeder Road', city: 'Bristol', postcode: 'BS2 0SB', country: 'GB' },
  'mia-irving': { firstName: 'Mia', lastName: 'Irving', address1: '18 Lake Shore Drive', city: 'Fort Worth', state: 'TX', postcode: '76102', country: 'US' },
};
const TAX_IDS: Record<string, CustomerTaxId[]> = {
  'dan-bishop': [{ type: 'gb_vat', value: 'GB123456789', country: 'GB' }],
  'gia-dawson': [{ type: 'gb_vat', value: 'GB987654321', country: 'GB' }],
};
/** Made-up customers, by last name as v2's list sorts them. */
const CUSTOMERS: Customer[] = ROWS.map(([firstName, lastName, address1, city, state, postcode, country], index) => {
  const id = `${firstName}-${lastName}`.toLowerCase();
  const email = `${firstName}.${lastName}@example.com`.toLowerCase();
  return {
    id, name: `${firstName} ${lastName}`, firstName, lastName, email, createdAt: CREATED_DAYS[index % CREATED_DAYS.length],
    billing: { firstName, lastName, address1, city, ...(state ? { state } : {}), postcode, country, email },
    ...(SHIPPING[id] ? { shipping: SHIPPING[id] } : {}), ...(TAX_IDS[id] ? { taxIds: TAX_IDS[id] } : {}),
  };
}).sort((a, b) => (a.lastName ?? '').localeCompare(b.lastName ?? ''));

const nameOf = (customer: Pick<Customer, 'firstName' | 'lastName' | 'email'>) =>
  `${customer.firstName ?? ''} ${customer.lastName ?? ''}`.trim() || (customer.email ?? '');
const later = <T,>(value: () => T) => new Promise<T>((resolve) => setTimeout(() => resolve(value()), WAIT_MS));

export default function CustomersScreen() {
  const navigation = useNavigation();
  useEffect(() => {
    // v2's Customers screen has one bar, so hide the root stack's `pos` bar while this screen shows.
    const parent = navigation.getParent();
    parent?.setOptions({ headerShown: false });
    return () => parent?.setOptions({ headerShown: true });
  }, [navigation]);
  const { height } = useWindowDimensions();
  const t = useT();
  const formatCreated = (iso: string) => {
    const day = iso.slice(0, 10);
    return day === TODAY ? t('common.today') : day === YESTERDAY ? t('common.yesterday') : shortDay(iso);
  };
  const [customers, setCustomers] = useState(CUSTOMERS);
  const [query, setQuery] = useState('');
  // v2's Customers screen opens sorted by last name, ascending.
  const [sort, setSort] = useState<CustomersListSort>({ field: 'last_name', dir: 'asc' });
  const [shown, setShown] = useState(PAGE_SIZE);
  const [syncing, setSyncing] = useState(false);
  const [open, setOpen] = useState(false);
  const [target, setTarget] = useState<Customer | undefined>();
  const [taxIds, setTaxIds] = useState<CustomerTaxId[]>([]);
  const nextId = useRef(0);
  const store = useRef(CUSTOMERS);
  const write = (fn: (list: Customer[]) => Customer[]) => { store.current = fn(store.current); setCustomers(store.current); };

  const needle = query.trim().toLowerCase();
  const matches = customers.filter((customer) => `${customer.name}\n${customer.email ?? ''}`.toLowerCase().includes(needle));
  const key = ({ first_name: 'firstName', last_name: 'lastName', email: 'email', date_created: 'createdAt' } as const)[sort.field];
  matches.sort((a, b) => {
    const order = (a[key] ?? '').localeCompare(b[key] ?? '');
    return sort.dir === 'desc' ? -order : order;
  });
  const changeQuery = (next: string) => { setQuery(next); setShown(PAGE_SIZE); };
  const sync = () => {
    setSyncing(true);
    void later(() => { setShown(PAGE_SIZE); setSyncing(false); });
  };
  const clearAndSync = () => { changeQuery(''); sync(); };
  const more = () => { if (shown < matches.length) setShown(shown + PAGE_SIZE); };
  const edit = (customer?: Customer) => { setTarget(customer); setTaxIds(customer?.taxIds ?? []); setOpen(true); };

  const create = (input: CustomerInput) => later(() => {
    nextId.current += 1;
    const created: Customer = { ...input, id: `new-${nextId.current}`, name: nameOf(input), createdAt: CREATED_AT };
    write((list) => [created, ...list]);
    return created;
  });
  const update = (id: string, patch: CustomerPatch) => later(() => {
    const stored = store.current.find((customer) => customer.id === id);
    if (!stored) throw new Error(`No customer ${id}`);
    const merged: Customer = { ...stored, ...patch };
    if ('firstName' in patch || 'lastName' in patch) merged.name = nameOf(merged);
    write((list) => list.map((customer) => (customer.id === id ? merged : customer)));
    return merged;
  });
  const saved = (customer: Customer) => {
    // CustomerEditor's Save does not send the tax-id rows, so the demo stores them on the saved customer here.
    write((list) => list.map((row) => (row.id === customer.id ? { ...row, taxIds } : row)));
    setOpen(false);
  };

  return (
    <View className="flex-1 bg-background">
      <Stack.Screen options={{
        title: 'Customers',
        // v2's Add customer icon sits on the right side of the header bar.
        headerRight: () => (
          <Button variant="ghost" size="icon" accessibilityLabel="Add customer" testID="customers-add" onPress={() => edit()}>
            <View className="text-muted-foreground"><UserPlusIcon size={20} className="text-muted-foreground" /></View>
          </Button>
        ),
      }} />
      <CustomersList customers={matches.slice(0, shown)} query={query} onQueryChange={changeQuery} onEndReached={more} onOpen={edit}
        formatCreated={formatCreated}
        sort={sort} onSortChange={(next) => { setSort(next); setShown(PAGE_SIZE); }}
        total={matches.length}
        // The demo has no server, so a sync waits the stub delay and re-reads its fixtures from the first page.
        onSync={sync} syncing={syncing} onClearAndSync={clearAndSync} />
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent showClose testID="customers-editor-dialog" className="flex-col overflow-hidden" style={{ maxHeight: Math.max(280, height - 64) }}>
          <DialogHeader><DialogTitle>{target ? 'Edit customer' : 'Add customer'}</DialogTitle></DialogHeader>
          <ScrollView className="flex-1" testID="customers-editor-body">
            <CustomerEditor key={target?.id ?? 'new'} customer={target} create={create} update={update} onSaved={saved}
              onCancel={() => setOpen(false)} online countries={countries} statesFor={statesFor} defaultCountry="GB"
              taxIds={{ value: taxIds, onChange: (next) => { setTaxIds(next); return true; }, types: TAX_ID_TYPES }} />
          </ScrollView>
        </DialogContent>
      </Dialog>
    </View>
  );
}
