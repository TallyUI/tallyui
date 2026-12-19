// v2 variable.jpg proof: a photo on each variant tile and a Categories › category › product crumb.
// Also proves sale-wide.jpg chrome (header and footer on the page grey, bold poster name), dimmed pills
// and the app's quick filter accessory dimmed and inert in the drill.
// Also search.jpg's six pills: the Category, Tag and Brand pickers are the app's (filterTerms), and it applies their picks itself.
// Also sale-wide.jpg's footer sync button (⟳) after the tally.
// Also sale-wide.jpg's footer order: the host caption at the start, the tally and ⟳ at the right.
import { useMemo, useState } from 'react';
import { Pressable, Text, View, useWindowDimensions } from 'react-native';
import { Stack } from 'expo-router';
import { Cart, Catalogue } from '@tallyui/components';
import { woocommerceConnector, wooProductTraits } from '@tallyui/connector-woocommerce';
import { ConnectorProvider, type StoreSettings } from '@tallyui/core';
import { TaxProvider, taxProviderProps, useSale } from '@tallyui/pos';
import { demoFilterChipIcon } from '../../lib/filter-chip-icons';

const traits = wooProductTraits;
const settings: StoreSettings = { currency: 'EUR', pricesIncludeTax: false, taxRatesPpm: { default: 250000 } };
// Woo prices carry no currency, so pass the store currency through the trait context as a host app would.
const traitContext = { currency: settings.currency };
const square = (fill: string) => `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40"><rect width="40" height="40" fill="${fill}"/></svg>`)}`;
const variation = (id: number, sku: string, price: string, attributes: { name: string; option: string }[]) =>
  ({ id, status: 'publish', sku, regular_price: price, stock_status: 'instock', attributes });
const products = [
  { id: 80, name: 'Tee', type: 'variable', status: 'publish', stock_status: 'instock', images: [{ id: 1, src: square('#2563eb') }],
    categories: [{ id: 15, name: 'Clothing' }], tags: [{ id: 30, name: 'Summer' }], brands: [{ id: 40, name: 'Acme' }], attributes: [
      { name: 'Size', variation: true, position: 0, options: ['S', 'M', 'L'] },
      { name: 'Colour', variation: true, position: 1, options: ['Red', 'Blue'] },
    ], variation_docs: [
      variation(81, 'TEE-M-RED', '20', [{ name: 'Size', option: 'M' }, { name: 'Colour', option: 'Red' }]),
      variation(82, 'TEE-S-BLUE', '20', [{ name: 'Size', option: 'S' }, { name: 'Colour', option: 'Blue' }]),
      variation(83, 'TEE-L', '22', [{ name: 'Size', option: 'L' }]),
    ] },
  { id: 90, name: 'Mug', type: 'simple', status: 'publish', sku: 'MUG', regular_price: '8', stock_status: 'instock',
    categories: [{ id: 16, name: 'Kitchen' }], tags: [{ id: 31, name: 'Gift' }], brands: [{ id: 41, name: 'Zest' }] },
];
const TERM_FIELDS = { category: 'categories', tag: 'tags', brand: 'brands' } as const;
type TermChip = keyof typeof TERM_FIELDS;
const TERM_CHIPS = Object.keys(TERM_FIELDS) as TermChip[];
// The app's picker options: each distinct term once, sorted by label.
const termOptions = (chip: TermChip) => [...new Map(products.flatMap((product) => product[TERM_FIELDS[chip]]).map((term) => [term.id, term.name]))]
  .map(([id, name]) => ({ value: String(id), label: name })).sort((a, b) => a.label.localeCompare(b.label));
const TERM_OPTIONS = { category: termOptions('category'), tag: termOptions('tag'), brand: termOptions('brand') };

function QuickFilterPill() {
  const [on, setOn] = useState(false);
  return (
    <Pressable testID="demo-quick-filter" role="button" aria-pressed={on} onPress={() => setOn((value) => !value)}
      className={`min-h-11 flex-row items-center rounded-full border px-3 ${on ? 'border-selected bg-selected' : 'border-border bg-card'}`}>
      <Text className={`text-sm ${on ? 'text-selected-foreground' : 'text-foreground'}`}>Summer tees</Text>
    </Pressable>
  );
}

function Sale() {
  const sale = useSale(settings, { registerId: 'demo-register', cashierRef: 'demo-cashier', capabilities: { orderCreate: 5, lineTax: { none: true, classes: true } } });
  const phone = useWindowDimensions().width < 768;
  const [syncing, setSyncing] = useState(false);
  const [picks, setPicks] = useState<Partial<Record<TermChip, string>>>({});
  const term = (chip: TermChip) => ({ options: TERM_OPTIONS[chip], value: picks[chip],
    onChange: (next: string | undefined) => setPicks((current) => ({ ...current, [chip]: next })) });
  // Catalogue does not apply term picks: the app narrows its products to those carrying every picked term.
  const picked = useMemo(() => products.filter((product) => TERM_CHIPS.every((chip) => picks[chip] === undefined
    || product[TERM_FIELDS[chip]].some(({ id }) => String(id) === picks[chip]))), [picks]);
  return <View className={phone ? 'flex-1 bg-background' : 'flex-1 flex-row bg-background'} testID="catalogue-drill-browse-screen">
    <Stack.Screen options={{ title: 'Catalogue drill browse' }} />
    <View className="flex-1">
      <Catalogue products={picked} traits={traits} currency="EUR" lastSyncedAt={null} showCategoryNav categoryBrowse="tiles"
        showFilterBar filterChips={['inStock', 'featured', 'onSale', 'category', 'tag', 'brand']} tileLayout="poster"
        filterChipIcon={demoFilterChipIcon}
        filterTerms={{ category: term('category'), tag: term('tag'), brand: term('brand') }} filterBarWrap={phone}
        filterBarAccessory={<QuickFilterPill />}
        footer={<Text testID="demo-catalogue-caption" className="text-sm text-muted-foreground">Demo store</Text>}
        onSync={() => { setSyncing(true); setTimeout(() => setSyncing(false), 1200); }} syncing={syncing}
        onClearAndSync={() => { setPicks({}); setSyncing(true); setTimeout(() => setSyncing(false), 1200); }}
        variationsStyle="drill" onSelect={(entry) => sale.add(entry, traits)} cartLines={sale.order.lineItems} />
    </View>
    <View className={phone ? 'h-72 border-t border-border' : 'w-96 border-l border-border'}><Cart sale={sale} lineEditor="popover" lineCommit="close" /></View>
  </View>;
}

export default function CatalogueDrillBrowseScreen() {
  return <ConnectorProvider connector={woocommerceConnector} traitContext={traitContext}><TaxProvider {...taxProviderProps(settings)}><Sale /></TaxProvider></ConnectorProvider>;
}
