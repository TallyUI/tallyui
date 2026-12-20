// WCPOS v2's Products screen read columns (productsScreenColumns), including option lines and v2's disabled row chevron (read-only), on five Medusa products: tracked, out of stock,
// untracked, on sale and with several variants.
// Toolbar (R7b) includes v2's search field, In Stock, On Sale and Category pills, and a "Showing N of M" count with v2's sync button and v2's tax-based-on trigger in the footer. v2's
// Featured and Brands pills are left out because Medusa has no featured flag or brands. The Tags pill reads Medusa's product tags.
import { useEffect, useMemo, useState } from 'react';
import { Text, View, useWindowDimensions } from 'react-native';
import { Stack, useNavigation } from 'expo-router';
import { ChevronRightIcon, DEFAULT_PRODUCT_FILTERS, IconButton, ProductFilterBar, ProductTable, SearchInput, TaxBasedOn, useProductsScreenColumns, useT, type ProductTableColumn } from '@tallyui/components';
import { medusaConnector } from '@tallyui/connector-medusa';
import { ConnectorProvider, resolvePrice, useProductTraits, type TallyConnector } from '@tallyui/core';
import { hasTerm, inCategory, listCategories, listTermGroups, searchProducts, type ProductSort, type TaxDerivation } from '@tallyui/pos';
import { CaptionSyncButton } from '../../lib/caption-sync-button';
import { DemoShell } from '../../lib/demo-shell';
import { demoFilterChipIcon } from '../../lib/filter-chip-icons';

// v2's Products screen opens sorted by Product name, A to Z, with the up arrow on that header.
const DEFAULT_SORT: ProductSort = { field: 'name', dir: 'asc' };

// Inline thumbnails, so the page needs no network.
const square = (fill: string) => `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40"><rect width="40" height="40" fill="${fill}"/></svg>`)}`;
const price = (amount: number) => [{ amount, currency_code: 'eur' }];
const tracked = (quantity: number) => ({ manage_inventory: true, inventory_quantity: quantity });
const products = [
  { id: 'beanie', title: 'Wool Beanie', status: 'published', thumbnail: square('#2563eb'), categories: [{ id: 'hats', name: 'Hats' }],
    tags: [{ id: 'winter', value: 'Winter' }],
    variants: [{ id: 'beanie-grey', title: 'Grey', sku: 'BEANIE', prices: price(18), ...tracked(52) }] },
  { id: 'scarf', title: 'Cashmere Scarf', status: 'published', categories: [{ id: 'accessories', name: 'Accessories' }],
    tags: [{ id: 'winter', value: 'Winter' }, { id: 'gift-idea', value: 'Gift idea' }],
    variants: [{ id: 'scarf-red', title: 'Red', sku: 'SCARF', prices: price(65), ...tracked(0) }] },
  { id: 'gift-card', title: 'Gift Card', status: 'published', thumbnail: square('#9333ea'),
    variants: [{ id: 'gift-card-25', title: '25', sku: 'GIFT', prices: price(25), manage_inventory: false }] },
  { id: 'mug', title: 'Enamel Mug', status: 'published', thumbnail: square('#16a34a'), categories: [{ id: 'kitchen', name: 'Kitchen' }, { id: 'gifts', name: 'Gifts' }],
    tags: [{ id: 'gift-idea', value: 'Gift idea' }],
    variants: [{ id: 'mug-white', title: 'White', sku: 'MUG', ...tracked(14), calculated_price: {
      currency_code: 'eur', original_amount: 12, calculated_amount: 9, calculated_price: { price_list_type: 'sale' } } }] },
  { id: 'tee', title: 'Organic Tee', status: 'published', thumbnail: square('#ea580c'), categories: [{ id: 'clothing', name: 'Clothing' }],
    tags: [{ id: 'organic', value: 'Organic' }],
    options: [{ id: 'opt-size', title: 'Size', values: ['XS', 'S', 'M', 'L', 'XL'].map((value) => ({ value })) }],
    // The dearer L and XL sizes give the Price column v2's range.
    variants: ['XS', 'S', 'M', 'L', 'XL'].map((size, i) => ({ id: 'tee-' + size, title: size, sku: 'TEE-' + size, prices: price(i < 3 ? 25 : 28), ...tracked(i * 3) })) },
];

type ProductOption = { id: string; title: string; values: { value: string }[] };
// The Medusa connector has no getVariantOptions yet, so the demo reads Medusa's product options itself.
const getVariantOptions = (doc: { options?: ProductOption[] }) => (doc.options ?? []).map((option) => ({
  id: option.id, name: option.title, values: option.values.map(({ value }) => value),
}));
const connector: TallyConnector = {
  ...medusaConnector,
  traits: { ...medusaConnector.traits, product: { ...medusaConnector.traits.product, getVariantOptions } },
};

const currency = 'EUR';

// The demo has no tax settings: a fixed, display-only derivation (shop base, Berlin, 19% standard) so the footer draws
// v2's "Tax based on" trigger. Nothing reads it to price a row.
const TAX_DERIVATION: TaxDerivation = {
  taxBasedOn: 'base', addressUsed: 'base', fromOrder: false,
  location: { country: 'DE', state: '', city: 'Berlin', postcode: '10115' },
  fallback: null, failure: null, noRateCause: null,
  classes: [{ slug: 'standard', name: 'Standard', percent: '19%',
    rates: [{ id: 1, name: 'MwSt', percent: '19%', why: { field: 'country', country: 'DE' } }] }],
};

function Table() {
  const t = useT();
  const { width, height } = useWindowDimensions();
  const phone = width < 768 || height < 480; // v2's useIsPhone
  const traits = useProductTraits();
  const columns = useProductsScreenColumns();
  const phoneRows = width < 768;
  // v2 shows a bare chevron on phone rows and a disabled button in the read-only table.
  const openColumn = useMemo<ProductTableColumn>(() => ({
    id: 'open', header: t('common.actions'), hideHeader: true, width: 60, align: 'center',
    listTrailing: true,
    render: (doc) => phoneRows ? (
      <View aria-hidden testID={'products-open-' + doc.id} className="text-muted-foreground">
        <ChevronRightIcon size={18} className="text-muted-foreground" />
      </View>
    ) : (
      <IconButton size="sm" disabled testID={'products-open-' + doc.id} accessibilityLabel={'Open ' + doc.title}>
        <View className="text-muted-foreground"><ChevronRightIcon size={18} className="text-muted-foreground" /></View>
      </IconButton>
    ),
  }), [t, phoneRows]);
  const tableColumns = useMemo(() => [...columns, openColumn], [columns, openColumn]);
  const [query, setQuery] = useState('');
  const [filters, setFilters] = useState(DEFAULT_PRODUCT_FILTERS);
  const [category, setCategory] = useState<string | undefined>();
  const [tag, setTag] = useState<string | undefined>();
  const categories = useMemo(() => listCategories(products, traits).map(({ id, name }) => ({ value: id, label: name })), [traits]);
  const tags = useMemo(() => (listTermGroups(products, traits).find((group) => group.id === 'tag')?.terms ?? [])
    .map(({ id, name }) => ({ value: id, label: name })), [traits]);
  const shown = useMemo(() => {
    const matched = searchProducts(products, query, traits);
    const stocked = filters.inStock
      ? matched.filter((doc) => !['out_of_stock', 'backorder'].includes(traits.getStock(doc).status)) : matched;
    // Same check as the private isOnSale in packages/components/src/sale/catalogue.tsx.
    const priced = filters.onSale ? stocked.filter((doc) => !!resolvePrice(traits.getPrices(doc, { currency }), currency)?.was
      || (traits.getVariants?.(doc, { currency }).some((variant) => !!resolvePrice(variant.prices, currency)?.was) ?? false)) : stocked;
    const categorized = category ? priced.filter((doc) => inCategory(doc, category, traits)) : priced;
    return tag ? categorized.filter((doc) => hasTerm(doc, 'tag', tag, traits)) : categorized;
  }, [traits, query, filters, category, tag]);
  return (
    <>
      {/* v2's page-bar uses px-2 on a phone. ChipRow uses p-4 on a phone and p-gutter elsewhere. */}
      <View className={phone ? 'px-2 pt-4' : 'px-3 pt-3'}>
        {/* v2's page bar caps its search at max-w-160 (640 px). */}
        <SearchInput value={query} onChangeText={setQuery} placeholder={t('products_screen.search_products')} accessibilityLabel={t('products_screen.search_products_label')}
          testID="products-search" className="max-w-[640px]" />
      </View>
      <View className={phone ? 'p-4' : 'p-3'}>
        <ProductFilterBar value={filters} onChange={setFilters} chips={['inStock', 'onSale', 'category', 'tag']}
          chipIcon={demoFilterChipIcon}
          terms={{
            category: { options: categories, value: category, onChange: setCategory },
            tag: { options: tags, value: tag, onChange: setTag },
          }} />
      </View>
      {/* v2's ground.ts uses PHONE p-4 and surface.tsx draws the phone card edge to edge. */}
      <View testID="products-card" className={`mb-2 flex-1 overflow-hidden border-border bg-card ${phone ? 'border-t' : 'mx-3 rounded-lg border'}`}>
        {/* v2 draws touch rows on a phone. Its phone rows read the range when variant prices differ. */}
        <ProductTable items={shown} columns={tableColumns} defaultSort={DEFAULT_SORT} resizableColumns layout="auto" listVariantPrices="range" />
      </View>
      <View className={`flex-row items-center gap-1 ${phone ? 'px-4 pb-4' : 'px-3 pb-3'}`}>
        {/* v2's caption slot: fills the row's start, its trigger keeps its own width. */}
        <View className="min-w-0 flex-1 flex-row">
          {/* -my-2 uses the 8 px gap and keeps the 44 px trigger between the card's bottom edge and the footer's bottom edge. */}
          <TaxBasedOn derivation={TAX_DERIVATION} className="-my-2" />
        </View>
        <Text testID="products-showing" className="text-sm text-muted-foreground">
          {t('common.showing_of', { shown: shown.length, total: products.length })}
        </Text>
        {/* The demo has no server and already draws every fixture, so a sync has nothing to fetch. */}
        <CaptionSyncButton testID="products-sync" onPress={() => {}} />
      </View>
    </>
  );
}

export default function ProductsScreen() {
  const navigation = useNavigation();
  useEffect(() => {
    // v2's Products screen has no bar, so hide the root stack's `pos` bar too.
    const parent = navigation.getParent();
    parent?.setOptions({ headerShown: false });
    return () => parent?.setOptions({ headerShown: true });
  }, [navigation]);
  return (
    <ConnectorProvider connector={connector}>
      <DemoShell active="products">
        <View className="flex-1 bg-background" testID="products-screen">
          <Stack.Screen options={{ title: 'Products screen', headerShown: false }} />
          <Table />
        </View>
      </DemoShell>
    </ConnectorProvider>
  );
}
