// WCPOS v2's orders table: nine columns, with v2's POS glyph and Cashier pills, a header that toggles each sort asc ↔ desc, and an "Open order" chevron,
// in a bordered card below the search field and v2's seven filter pills (cashier and store preselected). The Showing count under the card ends with v2's sync button.
// On a phone the screen draws v2's two-line order rows.
import { useEffect, useState } from 'react';
import { View, useWindowDimensions } from 'react-native';
import { Stack, useNavigation } from 'expo-router';
import {
  CalendarIcon, CreditCardIcon, DEFAULT_STORE_ORDER_COLUMNS, GlobeIcon, OrderFilterBar, type OrderFilterPill, OrderTable, PosIcon,
  SearchInput, ShoppingCartCheckIcon, StoreIcon, Text, UserIcon, UserStarIcon, WordpressIcon, useStoreOrderColumns, useStoreOrderListRow, useT,
} from '@tallyui/components';
import type { OrderFilterField, StoreOrder, StoreOrderPayment } from '@tallyui/core';
import type { OrderFilterValue } from '@tallyui/pos';
import { CaptionSyncButton } from '../../lib/caption-sync-button';
import { dayHeading, shortDay } from '../../lib/day-label';

type DemoFields = Pick<StoreOrder, 'id' | 'reference' | 'status' | 'customer' | 'placedAt' | 'payments' | 'totalMinor'>
  & Partial<StoreOrder>;
const demoOrder = (fields: DemoFields): StoreOrder => ({
  lines: [], fees: [], shipping: [], coupons: [], taxLines: [], refunds: [],
  discountMinor: 0, discountTaxMinor: 0, taxMinor: 0, currency: 'USD', pricesIncludeTax: false, createdVia: 'woocommerce-pos', ...fields,
});
const cash = (amountMinor: number): StoreOrderPayment => ({ method: 'pos_cash', title: 'Cash', amountMinor });
const card = (amountMinor: number): StoreOrderPayment => ({ method: 'pos_card', title: 'Card', amountMinor });

// The demo's stand-in for a connector's cashier names. v2's orders.jpg shows Brenda Walsh.
const CASHIERS: Record<string, string> = { usr_1: 'Brenda Walsh' };
// The demo's stand-in for a connector's store names. v2's orders.jpg shows US Store.
const STORES: Record<string, string> = { store_us: 'US Store' };
// The demo's stand-in for a connector's register names.
const REGISTERS: Record<string, string> = { reg_1: 'Register 1', reg_2: 'Register 2' };
// The demo uses v2's POS, admin and checkout labels. Order #1004 keeps the help glyph for rest-api.
const createdVia = (word: string) => {
  if (word === 'woocommerce-pos') return { icon: <PosIcon size={18} className="text-muted-foreground" />, label: 'POS Store' };
  if (word === 'admin') return { icon: <WordpressIcon size={18} className="text-muted-foreground" />, label: 'WP Admin' };
  if (word === 'checkout') return { icon: <GlobeIcon size={18} className="text-muted-foreground" />, label: 'Online Store' };
  return undefined;
};

// Nine orders: eight over two days and one older; '9' and '10' show the Order Number sort is natural, not by character.
// v2's Order Number cell is the bare number (order-number.tsx); a connector's reference is too.
const orders: StoreOrder[] = [
  demoOrder({ id: 'ord_9', reference: '9', status: 'completed', customer: { id: 'cus_1', name: 'Ana Silva' },
    cashierId: 'usr_1', storeId: 'store_us', registerId: 'reg_1', createdVia: 'admin',
    placedAt: '2026-12-01T09:12:00Z', payments: [cash(1250)], totalMinor: 1250 }),
  demoOrder({ id: 'ord_10', reference: '10', status: 'refunded', customer: { id: 'cus_2', name: 'Ben Okafor' },
    cashierId: 'usr_1', storeId: 'store_us', registerId: 'reg_2', createdVia: 'checkout',
    billingAddress: { firstName: 'Ben', lastName: 'Okafor', address1: '42 Westwood Close', city: 'Adelaide',
      state: 'SA', postcode: '5183', country: 'AU' },
    placedAt: '2026-12-01T11:40:00Z', payments: [card(4800)], totalMinor: 4800, refunds: [{ id: 'ref_1', amountMinor: 4800 }] }),
  demoOrder({ id: 'ord_1001', reference: '1001', status: 'completed', customer: null,
    cashierId: 'usr_1', storeId: 'store_us', registerId: 'reg_1',
    billingAddress: { country: 'US' },
    placedAt: '2026-12-01T14:05:00Z', payments: [cash(899)], totalMinor: 899 }),
  demoOrder({ id: 'ord_1002', reference: '1002', status: 'on-hold', customer: { id: 'cus_3', name: 'Chloé Martin' },
    cashierId: 'usr_1', storeId: 'store_us', registerId: 'reg_1',
    billingAddress: { firstName: 'Chloé', lastName: 'Martin', company: 'Atelier Martin', address1: '12 rue de la Paix',
      postcode: '75002', city: 'Paris', country: 'FR' },
    placedAt: '2026-12-01T16:30:00Z', payments: [cash(5600), card(10000)], totalMinor: 15600 }),
  demoOrder({ id: 'ord_1004', reference: '1004', status: 'processing', customer: { id: 'cus_4', name: 'Dev Patel' },
    cashierId: 'usr_1', storeId: 'store_us', registerId: 'reg_2', createdVia: 'rest-api',
    billingAddress: { firstName: 'Dev', lastName: 'Patel', address1: '770 Spring Court', address2: 'Apt 4',
      city: 'Santa Fe', state: 'NM', postcode: '87595', country: 'US' },
    placedAt: '2026-12-02T08:55:00Z', payments: [card(2347)], totalMinor: 2347 }),
  demoOrder({ id: 'ord_1007', reference: '1007', status: 'pos-open', customer: { id: 'cus_5', name: 'Ema Novak' },
    cashierId: 'usr_1', storeId: 'store_us', registerId: 'reg_1',
    placedAt: '2026-12-02T10:20:00Z', payments: [cash(450)], totalMinor: 450 }),
  demoOrder({ id: 'ord_1009', reference: '1009', status: 'completed', customer: { id: 'cus_6', name: 'Finn Byrne' },
    cashierId: 'usr_1', storeId: 'store_us', registerId: 'reg_1',
    placedAt: '2026-12-02T12:45:00Z', payments: [cash(2210), card(5000)], totalMinor: 7210 }),
  demoOrder({ id: 'ord_1010', reference: '1010', status: 'pending', customer: { id: 'cus_7', name: 'Gia Rossi' },
    cashierId: 'usr_1', storeId: 'store_us', registerId: 'reg_2',
    placedAt: '2026-12-02T15:10:00Z', payments: [card(3099)], totalMinor: 3099 }),
  demoOrder({ id: 'ord_11', reference: '11', status: 'completed', customer: { id: 'cus_4', name: 'Dev Patel' },
    cashierId: 'usr_1', storeId: 'store_us', registerId: 'reg_1',
    placedAt: '2026-09-14T10:30:00Z', payments: [cash(1500)], totalMinor: 1500 }),
];

// v2 use-store-day-label.ts pairs a relative or short day label with a 24-hour time.
const timeFormat = new Intl.DateTimeFormat('en-AU', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: 'UTC' });

// The demo's stand-in for a connector's `orderFilters`, with v2's seven pills.
const FILTER_FIELDS: readonly OrderFilterField[] = ['status', 'paymentMethod', 'customerId', 'cashierId', 'storeId', 'registerId', 'dateRange'];
// v2 opens Orders filtered to the signed-in cashier and the current store (orders.jpg: Brenda Walsh, US Store).
const INITIAL_FILTER: OrderFilterValue = { cashierId: 'usr_1', storeId: 'store_us' };
// v2's filter-bar pills use status cartDone, payment method card, customer customer, cashier user-star, store store,
// date range calendar. The register pill draws none, as v2's.
const pillIcon = (pill: OrderFilterPill) => {
  if (pill === 'status') return <ShoppingCartCheckIcon size={16} />;
  if (pill === 'paymentMethod') return <CreditCardIcon size={16} />;
  if (pill === 'customer') return <UserIcon size={16} />;
  if (pill === 'cashier') return <UserStarIcon size={16} />;
  if (pill === 'store') return <StoreIcon size={16} />;
  if (pill === 'date') return <CalendarIcon size={16} />;
  return null;
};
// The demo's orders are 1-2 Dec 2026, so the date presets and Today/Yesterday labels both land on them.
const DEMO_NOW = new Date('2026-12-02T18:00:00Z');
const TODAY = DEMO_NOW.toISOString().slice(0, 10);
const YESTERDAY = new Date(DEMO_NOW.getTime() - 86_400_000).toISOString().slice(0, 10);
// orderStatusLabel is not exported from @tallyui/components, so the demo copies its labels.
const STATUS_LABELS: Record<string, string> = {
  pending: 'Pending',
  processing: 'Processing',
  completed: 'Completed',
  refunded: 'Refunded',
  'on-hold': 'On hold',
  'pos-open': 'POS open',
};
const distinct = <T,>(list: T[], key: (t: T) => string) => list.filter((t, i) => list.findIndex((u) => key(u) === key(t)) === i);
const filterOptions = {
  status: distinct(orders.map((o) => o.status), (s) => s)
    .map((s) => ({ value: s, label: STATUS_LABELS[s] ?? s })),
  paymentMethod: [{ value: 'pos_cash', label: 'Cash', kind: 'cash' as const }, { value: 'pos_card', label: 'Card', kind: 'card' as const }],
  customer: distinct(orders.flatMap(({ customer: c }) => (c?.id ? [{ value: c.id, label: c.name ?? c.id }] : [])), (c) => c.value),
  cashier: Object.entries(CASHIERS).map(([value, label]) => ({ value, label })),
  store: Object.entries(STORES).map(([value, label]) => ({ value, label })),
  register: Object.entries(REGISTERS).map(([value, label]) => ({ value, label })),
};

function matches(o: StoreOrder, f: OrderFilterValue): boolean {
  const day = o.placedAt.slice(0, 10);
  return (f.status === undefined || o.status === f.status)
    // A split-tender demo order matches each of its methods; a connector filters on whatever method its platform records.
    && (f.paymentMethod === undefined || o.payments.some((p) => p.method === f.paymentMethod))
    && (f.customerId === undefined || o.customer?.id === f.customerId)
    && (f.cashierId === undefined || o.cashierId === f.cashierId)
    && (f.storeId === undefined || o.storeId === f.storeId)
    && (f.registerId === undefined || o.registerId === f.registerId)
    && (f.dateRange === undefined || (f.dateRange.from <= day && day <= f.dateRange.to));
}

// The demo's stand-in for a connector's search.
function matchesQuery(o: StoreOrder, query: string): boolean {
  const q = query.trim().toLowerCase();
  return !q || o.reference.toLowerCase().includes(q) || (o.customer?.name?.toLowerCase().includes(q) ?? false);
}

export default function OrderTableScreen() {
  const navigation = useNavigation();
  useEffect(() => {
    // v2's Orders screen has one bar, so hide the root stack's `pos` bar while this screen shows.
    const parent = navigation.getParent();
    parent?.setOptions({ headerShown: false });
    return () => parent?.setOptions({ headerShown: true });
  }, [navigation]);
  const t = useT();
  const { width, height } = useWindowDimensions();
  const phone = width < 768 || height < 480; // v2's useIsPhone
  const [opened, setOpened] = useState<string>();
  const [filter, setFilter] = useState<OrderFilterValue>(INITIAL_FILTER);
  const [query, setQuery] = useState('');
  const relativeDay = (iso: string) => {
    const day = iso.slice(0, 10);
    return day === TODAY ? t('common.today') : day === YESTERDAY ? t('common.yesterday') : undefined;
  };
  // The demo keys days in UTC; a host keys them in its own zone.
  const dayOf = (o: StoreOrder) => ({
    key: o.placedAt.slice(0, 10),
    label: relativeDay(o.placedAt) ?? dayHeading(o.placedAt),
  });
  const formatDate = (iso: string) => `${relativeDay(iso) ?? shortDay(iso)} · ${timeFormat.format(new Date(iso))}`;
  const listRow = useStoreOrderListRow({ formatDate, formatDay: (iso) => relativeDay(iso) ?? shortDay(iso) });
  const columns = useStoreOrderColumns({
    visible: [...DEFAULT_STORE_ORDER_COLUMNS, 'created_via', 'cashier'],
    createdVia,
    cashierLabel: (id) => CASHIERS[id],
    formatDate,
    onFilterStatus: (status) => setFilter((f) => ({ ...f, status })),
    onFilterCustomer: (customer) => setFilter((f) => ({ ...f, customerId: customer.id })),
  });
  const items = orders.filter((o) => matches(o, filter) && matchesQuery(o, query));
  return (
    <View className="flex-1 bg-background" testID="order-table-screen">
      <Stack.Screen options={{ title: 'OrderTable' }} />
      {/* v2's page-bar uses px-2 on a phone. ChipRow uses p-4 on a phone and p-gutter elsewhere. */}
      <View className={phone ? 'px-2 pt-4' : 'px-3 pt-3'}>
        <SearchInput value={query} onChangeText={setQuery} placeholder={t('order_table.search_orders')}
          accessibilityLabel={t('order_table.search_orders_label')}
          testID="orders-search" className="max-w-[640px]" />
      </View>
      <View className={phone ? 'p-4' : 'p-3'}>
        <OrderFilterBar value={filter} onChange={setFilter} fields={FILTER_FIELDS} initial={INITIAL_FILTER} options={filterOptions} timezone="UTC"
          now={() => DEMO_NOW} pillIcon={pillIcon} />
      </View>
      {/* v2's ground.ts uses PHONE p-4 and surface.tsx draws the phone card edge to edge. */}
      <View testID="orders-card" className={`mb-2 flex-1 overflow-hidden border-border bg-card ${phone ? 'border-t' : 'mx-3 rounded-lg border'}`}>
        <OrderTable items={items} columns={columns} getRowId={(o) => o.id} dayOf={dayOf} onOpen={(o) => setOpened(o.id)}
          listRow={listRow} resizableColumns />
      </View>
      <View className={`flex-row items-center justify-end gap-1 ${phone ? 'px-4 pb-4' : 'px-3 pb-3'}`}>
        <Text testID="orders-showing" className="text-sm text-muted-foreground">
          {t('common.showing_of', { shown: items.length, total: orders.length })}
        </Text>
        {/* The demo has no server and already draws every fixture, so a sync has nothing to fetch. */}
        <CaptionSyncButton testID="orders-sync" onPress={() => {}} />
      </View>
      {/* Hidden, for the e2e only; the demo has no order to open. */}
      <Text testID="order-table-opened" style={{ display: 'none' }}>{opened ?? ''}</Text>
    </View>
  );
}
