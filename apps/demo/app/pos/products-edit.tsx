// A fake in-memory ProductEdit for the table and the edit sheet, not a platform. Medusa supplies the display traits only.
import { useState } from 'react';
import { ScrollView, View } from 'react-native';
import { Stack } from 'expo-router';
import { Button, ChevronRightIcon, IconButton, ProductEditSheet, ProductTable, Text, useProductsScreenColumns, type ProductTableColumn } from '@tallyui/components';
import { medusaConnector } from '@tallyui/connector-medusa';
import { ConnectorProvider, decideProductEdit, type Cashier, type ProductEdit, type ProductEditSnapshot } from '@tallyui/core';
import { useProductEdit } from '@tallyui/pos';
import { ScannedCodes } from './sale-charges';

const price = (amount: number) => [{ amount, currency_code: 'eur' }];
const tracked = (quantity: number) => ({ manage_inventory: true, inventory_quantity: quantity });
const products = [
  { id: 'beanie', title: 'Wool Beanie', status: 'published',
    variants: [{ id: 'beanie-grey', title: 'Grey', sku: 'BEANIE', barcode: '5012345678900', prices: price(18), ...tracked(52) }] },
  { id: 'scarf', title: 'Cashmere Scarf', status: 'published',
    variants: [{ id: 'scarf-red', title: 'Red', sku: 'SCARF', barcode: null, prices: price(65), ...tracked(0) }] },
  { id: 'gift-card', title: 'Gift Card', status: 'published',
    variants: [{ id: 'gift-card-25', title: '25', sku: 'GIFT', prices: price(25), manage_inventory: false }] },
  { id: 'tee', title: 'Organic Tee', status: 'published',
    variants: ['XS', 'S', 'M', 'L', 'XL'].map((size, index) => ({ id: 'tee-' + size, title: size, sku: 'TEE-' + size, prices: price(25), ...tracked(index * 3) })) },
];
type Product = typeof products[number];

function targetOf(doc: unknown) {
  const product = doc as Product;
  return product.variants.length === 1 ? { productId: product.id, variantId: product.variants[0].id } : null;
}
/** The sheet edits the product itself. */
const productTargetOf = (doc: unknown) => ({ productId: (doc as Product).id });

const basis = { currency: 'EUR', taxInclusive: false };
// For the browser tests: `?read=1500` sets how long a read takes, `?sold=1` starts the store one beanie below the table.
const query = (typeof location !== 'undefined' && location.search) || '';
const readMs = Number(/[?&]read=(\d+)/.exec(query)?.[1] ?? 150);
const beanies = /[?&]sold=1\b/.test(query) ? 51 : 52;
// Product records carry the catalogue fields; a SKU is edited on the variant, as on Medusa, so they give its reason instead.
const catalogue = (name: string, ids: string[]): ProductEditSnapshot => ({
  name: { value: name },
  status: { value: 'published', options: [{ value: 'published', label: 'Published', leavesTill: false }, { value: 'draft', label: 'Draft', leavesTill: true }] },
  categories: { ids, options: [{ id: 'hats', name: 'Hats' }, { id: 'scarves', name: 'Scarves' }, { id: 'winter', name: 'Winter' }], label: 'Categories' },
  meta: { values: { origin: 'Scotland' }, locked: ['_sync_hash'], lockedPrefixes: ['_'] },
  readOnly: { sku: { reason: 'The SKU is edited on the variant.' } },
});
// One record map, keyed by variant id for a variant and by product id for a product.
const store: Record<string, ProductEditSnapshot> = {
  'beanie-grey': { barcode: { value: '5012345678900' }, basePrice: { amount: 1800, ...basis }, stockOnHand: { quantity: beanies, location: { id: 'shop', name: 'Shop' } } },
  'scarf-red': { barcode: { value: null }, basePrice: { amount: 6000, ...basis }, salePrice: { amount: null, ...basis } },
  beanie: catalogue('Wool Beanie', ['hats', 'winter']),
  scarf: catalogue('Cashmere Scarf', ['scarves']),
  tee: catalogue('Organic Tee', []),
};
let storeEditsNext = false;
let storeRenamesNext = false;
const productEdit: ProductEdit = {
  async read(_context, { productId, variantId }) {
    await new Promise((resolve) => setTimeout(resolve, readMs));
    const record = store[variantId ?? productId];
    return record ? { ...record } : null;
  },
  async update(_context, { productId, variantId }, change) {
    await new Promise((resolve) => setTimeout(resolve, 150));
    const fresh = store[variantId ?? productId] || null;
    if (storeEditsNext) {
      if (fresh?.basePrice) fresh.basePrice = { ...fresh.basePrice, amount: fresh.basePrice.amount + 100 };
      storeEditsNext = false;
    }
    if (storeRenamesNext && fresh?.name) {
      fresh.name = { value: fresh.name.value + ' Classic' };
      storeRenamesNext = false;
    }
    const decision = decideProductEdit(change, fresh && { ...fresh });
    if (!('action' in decision)) return decision;
    switch (change.field) {
      case 'basePrice': fresh!.basePrice = { ...change.basis, amount: change.to }; break;
      case 'salePrice': fresh!.salePrice = { ...change.basis, amount: change.to }; break;
      case 'stockOnHand': fresh!.stockOnHand = { ...fresh!.stockOnHand, quantity: change.to }; break;
      case 'manageStock': fresh!.manageStock = { value: change.to }; break;
      case 'name': fresh!.name = { value: change.to }; break;
      case 'sku': fresh!.sku = { value: change.to }; break;
      case 'barcode':
        if (change.to !== null && Object.values(store).some((record) => record !== fresh && record.barcode?.value === change.to)) {
          return { status: 'refused', code: 'invalid', message: 'Barcode ' + change.to + ' is already on another variant.' };
        }
        fresh!.barcode = { value: change.to };
        break;
      case 'status': fresh!.status = { ...fresh!.status!, value: change.to }; break;
      case 'categories': fresh!.categories = { ...fresh!.categories!, ids: change.to }; break;
      case 'meta': {
        const values = { ...fresh!.meta!.values };
        if (change.to === null) delete values[change.key];
        else values[change.key] = change.to;
        fresh!.meta = { ...fresh!.meta!, values };
        break;
      }
    }
    return { status: 'saved', snapshot: { ...fresh } };
  },
};
const cashier: Cashier = { id: 'demo', name: 'Demo', permissions: ['editProducts'] };
const context = { connectorId: 'medusa', baseUrl: 'https://demo.invalid', headers: {} };


function Table() {
  const edit = useProductEdit({ productEdit, context, cashier, targetOf });
  const sheetEdit = useProductEdit({ productEdit, context, cashier, targetOf: productTargetOf });
  const columns = useProductsScreenColumns({ edit: edit ?? undefined, nameEdit: sheetEdit ?? undefined, barcode: {} });
  const [editing, setEditing] = useState<Product | null>(null);
  const busy = editing && sheetEdit ? ['reading', 'saving'].includes(sheetEdit.stateOf(productTargetOf(editing)).phase) : false;
  // v2's muted chevron is the one control that opens the product; the row stays a plain table row (no onSelect).
  const editColumn: ProductTableColumn<Product> = {
    id: 'edit', header: 'Edit', hideHeader: true, width: 56, align: 'center',
    render: (doc) => (
      <IconButton testID={'products-edit-open-' + doc.id} accessibilityLabel={'Edit ' + doc.title} onPress={() => setEditing(doc)}>
        <View className="text-muted-foreground"><ChevronRightIcon size={18} className="text-muted-foreground" /></View>
      </IconButton>
    ),
  };
  return (
    <View className="flex-1 bg-background" testID="products-edit">
      <Stack.Screen options={{ title: 'Products edit' }} />
      <Button testID="products-edit-store-change" onPress={() => { storeEditsNext = true; }}>
        <Text>Change the store price before the next save</Text>
      </Button>
      <Button testID="products-edit-store-rename" onPress={() => { storeRenamesNext = true; }}>
        <Text>Change the store name before the next save</Text>
      </Button>
      {/* The table keeps its content width (about 1272 px with the edit inputs) and scrolls sideways on a narrower screen instead of squeezing its columns; WCPOS v2's table never shrinks a column below its basis. */}
      <ScrollView horizontal testID="products-edit-scroll" className="flex-1" contentContainerStyle={{ flexGrow: 1 }}>
        <View style={{ flexGrow: 1 }}>
          <ProductTable items={products} columns={[...columns, editColumn]} />
        </View>
      </ScrollView>
      {editing && sheetEdit ? (
        // The demo's Sync re-reads the product from the fake store, standing in for an app's own sync.
        <ProductEditSheet doc={editing} edit={sheetEdit} traits={medusaConnector.traits.product} open
          onOpenChange={(open) => { if (!open) setEditing(null); }} currencySymbol="€"
          footer={<Button variant="outline" className="h-11" testID="products-edit-sync" disabled={busy}
            accessibilityState={{ disabled: busy, busy }} onPress={() => sheetEdit.open(productTargetOf(editing), 'name')}>
            <Text>Sync</Text></Button>} />
      ) : null}
    </View>
  );
}

export default function ProductsEditScreen() {
  return <ConnectorProvider connector={medusaConnector}><ScannedCodes /><Table /></ConnectorProvider>;
}
