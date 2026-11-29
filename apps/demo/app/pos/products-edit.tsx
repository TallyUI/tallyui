// A fake in-memory ProductEdit, not a platform. Medusa supplies the display traits only.
import { View } from 'react-native';
import { Stack } from 'expo-router';
import { Button, ProductTable, Text, useProductsScreenColumns } from '@tallyui/components';
import { medusaConnector } from '@tallyui/connector-medusa';
import { ConnectorProvider, decideProductEdit, type Cashier, type ProductEdit, type ProductEditSnapshot } from '@tallyui/core';
import { useProductEdit } from '@tallyui/pos';

const price = (amount: number) => [{ amount, currency_code: 'eur' }];
const tracked = (quantity: number) => ({ manage_inventory: true, inventory_quantity: quantity });
const products = [
  { id: 'beanie', title: 'Wool Beanie', status: 'published',
    variants: [{ id: 'beanie-grey', title: 'Grey', sku: 'BEANIE', prices: price(18), ...tracked(52) }] },
  { id: 'scarf', title: 'Cashmere Scarf', status: 'published',
    variants: [{ id: 'scarf-red', title: 'Red', sku: 'SCARF', prices: price(65), ...tracked(0) }] },
  { id: 'gift-card', title: 'Gift Card', status: 'published',
    variants: [{ id: 'gift-card-25', title: '25', sku: 'GIFT', prices: price(25), manage_inventory: false }] },
  { id: 'tee', title: 'Organic Tee', status: 'published',
    variants: ['XS', 'S', 'M', 'L', 'XL'].map((size, index) => ({ id: 'tee-' + size, title: size, sku: 'TEE-' + size, prices: price(25), ...tracked(index * 3) })) },
];

function targetOf(doc: unknown) {
  const product = doc as typeof products[number];
  return product.variants.length === 1 ? { productId: product.id, variantId: product.variants[0].id } : null;
}

const basis = { currency: 'EUR', taxInclusive: false };
const store: Record<string, ProductEditSnapshot> = {
  'beanie-grey': { basePrice: { amount: 1800, ...basis }, stockOnHand: { quantity: 52, location: { id: 'shop', name: 'Shop' } } },
  'scarf-red': { basePrice: { amount: 6000, ...basis }, salePrice: { amount: null, ...basis } },
};
let storeEditsNext = false;
const productEdit: ProductEdit = {
  async read(_context, { variantId }) {
    await new Promise((resolve) => setTimeout(resolve, 150));
    return variantId && store[variantId] ? { ...store[variantId] } : null;
  },
  async update(_context, { variantId }, change) {
    await new Promise((resolve) => setTimeout(resolve, 150));
    const fresh = (variantId && store[variantId]) || null;
    if (storeEditsNext) {
      if (fresh?.basePrice) fresh.basePrice = { ...fresh.basePrice, amount: fresh.basePrice.amount + 100 };
      storeEditsNext = false;
    }
    const decision = decideProductEdit(change, fresh && { ...fresh });
    if (!('action' in decision)) return decision;
    switch (change.field) {
      case 'basePrice': fresh!.basePrice = { ...change.basis, amount: change.to }; break;
      case 'salePrice': fresh!.salePrice = { ...change.basis, amount: change.to }; break;
      case 'stockOnHand': fresh!.stockOnHand = { ...fresh!.stockOnHand, quantity: change.to }; break;
      case 'manageStock': fresh!.manageStock = { value: change.to }; break;
    }
    return { status: 'saved', snapshot: { ...fresh } };
  },
};
const cashier: Cashier = { id: 'demo', name: 'Demo', permissions: ['editProducts'] };
const context = { connectorId: 'medusa', baseUrl: 'https://demo.invalid', headers: {} };

function Table() {
  const edit = useProductEdit({ productEdit, context, cashier, targetOf });
  const columns = useProductsScreenColumns({ edit: edit ?? undefined });
  return (
    <View className="flex-1 bg-background" testID="products-edit">
      <Stack.Screen options={{ title: 'Products edit' }} />
      <Button testID="products-edit-store-change" onPress={() => { storeEditsNext = true; }}>
        <Text>Change the store price before the next save</Text>
      </Button>
      <ProductTable items={products} columns={columns} />
    </View>
  );
}

export default function ProductsEditScreen() {
  return <ConnectorProvider connector={medusaConnector}><Table /></ConnectorProvider>;
}
