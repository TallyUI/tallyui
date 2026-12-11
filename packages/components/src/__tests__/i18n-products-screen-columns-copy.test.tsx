import type { PropsWithChildren } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, render, renderHook, screen, within } from '@testing-library/react';
import { ConnectorProvider } from '@tallyui/core';
import { medusaConnector, medusaProductTraits } from '@tallyui/connector-medusa';
import type { ProductEditController } from '@tallyui/pos';
import { I18nProvider, useT } from '../i18n';
import { ProductTable } from '../product/product-table';
import { productsScreenColumns, useProductsScreenColumns } from '../product/products-screen-columns';

const fr = { fr: {
  'common.image': 'Photo', 'common.product': 'Produit', 'common.stock': 'Inventaire',
  'products_screen.stock_status': 'État du stock', 'common.categories': 'Catégories', 'common.price': 'Prix',
  'products_screen.regular_price': 'Prix normal', 'products_screen.sale_price': 'Prix soldé', 'products_screen.manage': 'Gérer',
  'products.n_variations_one': '{count} déclinaison', 'products.n_variations_other': '{count} déclinaisons',
} };
const frenchHeaders = ['Photo', 'Produit', 'Inventaire', 'État du stock', 'Catégories', 'Prix'];
const French = ({ children }: PropsWithChildren) => <I18nProvider locale="fr" resources={fr}>{children}</I18nProvider>;
const wrapper = ({ children }: PropsWithChildren) => (
  <French><ConnectorProvider connector={medusaConnector} traitContext={{ currency: 'EUR' }}>{children}</ConnectorProvider></French>
);
const doc = { id: 'tracked', title: 'Tracked', status: 'published', variants: Array.from({ length: 15 }, (_, index) => ({
  id: `variant-${index}`, title: `Variant ${index}`, sku: `SKU-${index}`, prices: [{ amount: 20, currency_code: 'eur' }],
  manage_inventory: true, inventory_quantity: 1,
})) };
function Table() {
  return <ProductTable items={[doc]} columns={useProductsScreenColumns()} />;
}

afterEach(cleanup);

it('C1 reads the column headers from the French provider', () => {
  const { result } = renderHook(() => useProductsScreenColumns(), { wrapper });
  expect(result.current.map(({ header }) => header)).toEqual(frenchHeaders);
});

it('C2 replaces Prix with the French editable price headers', () => {
  const edit: ProductEditController = {
    targetOf: () => null, stateOf: () => ({ phase: 'idle', snapshot: null, notice: null }),
    open: vi.fn(), commit: vi.fn(), dismiss: vi.fn(),
  };
  const { result } = renderHook(() => useProductsScreenColumns({ edit }), { wrapper });
  expect(result.current.map(({ header }) => header)).toEqual([...frenchHeaders.slice(0, -1), 'Prix normal', 'Prix soldé']);
});

it('C3 uses the bundled English headers when the builder receives no translator', () => {
  expect(productsScreenColumns(medusaProductTraits).map(({ header }) => header)).toEqual(
    ['Image', 'Product', 'Stock', 'Stock Status', 'Categories', 'Price']);
});

it('C4 uses the French translator passed directly to the builder', () => {
  const { result } = renderHook(() => useT(), { wrapper: French });
  expect(productsScreenColumns(medusaProductTraits, undefined, { t: result.current }).map(({ header }) => header)).toEqual(frenchHeaders);
});

it('C5 shows the plural variation count in French', () => {
  render(<Table />, { wrapper });
  expect(screen.getByTestId('product-variation-count').textContent).toBe('15 déclinaisons');
});

it('C6 translates both the read-only stock switch name and its visible label', () => {
  render(<Table />, { wrapper });
  const row = within(screen.getByTestId('product-row-tracked'));
  expect(row.getByRole('switch', { name: 'Gérer' })).toBeTruthy();
  expect(row.getByText('Gérer')).toBeTruthy();
});
