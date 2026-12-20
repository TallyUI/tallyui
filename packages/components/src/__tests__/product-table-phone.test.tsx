import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { Text } from 'react-native';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ConnectorProvider, type TallyConnector } from '@tallyui/core';
import { medusaConnector } from '@tallyui/connector-medusa';
import { ProductPrice } from '../product/product-price';
import { ProductTable, type ProductTableColumn, type ProductTableProps } from '../product/product-table';
import { useProductsScreenColumns } from '../product/products-screen-columns';
import { ScaleProvider } from '../scale/scale-provider';
import { findFiber } from './fiber';

// jsdom's window is 0x0. A mutable window lets tests seed the first frame from 1280.
const dimensions = { width: 390, height: 844, scale: 1, fontScale: 1 };
vi.mock('react-native', async (importOriginal) => ({
  ...await importOriginal<typeof import('react-native')>(), useWindowDimensions: () => dimensions,
}));

const beanie = {
  id: 'beanie', title: 'Wool Beanie', status: 'published', categories: [{ id: 'hats', name: 'Hats' }],
  variants: [{ id: 'beanie-grey', title: 'Grey', sku: 'BEANIE', prices: [{ amount: 18, currency_code: 'eur' }],
    manage_inventory: true, inventory_quantity: 52 }],
};
const ranged = {
  id: 'ranged', title: 'Ranged Tee', status: 'published',
  variants: [
    { id: 'ranged-s', prices: [{ amount: 25, currency_code: 'eur' }], manage_inventory: false },
    { id: 'ranged-l', prices: [{ amount: 28, currency_code: 'eur' }], manage_inventory: false },
  ],
};
const sizes = ['XS', 'S', 'M', 'L', 'XL'];
const tee = {
  id: 'tee', title: 'Organic Tee', status: 'published',
  categories: [{ id: 'clothing', name: 'Clothing' }],
  options: [{ id: 'opt-size', title: 'Size', values: sizes.map((value) => ({ value })) }],
  variants: sizes.map((size) => ({ id: 'tee-' + size, title: size, sku: 'TEE-' + size, manage_inventory: false })),
};
const getVariantOptions = (doc: { options?: typeof tee.options }) => (doc.options ?? []).map((option) => ({
  id: option.id, name: option.title, values: option.values.map(({ value }) => value),
}));
const connector: TallyConnector = {
  ...medusaConnector,
  traits: { ...medusaConnector.traits, product: { ...medusaConnector.traits.product, getVariantOptions } },
};

type Props = Pick<ProductTableProps, 'layout' | 'onSelect' | 'onLayout'>;
function Table(props: Props) {
  return <ProductTable testID="products" items={[beanie, tee]} columns={useProductsScreenColumns()} {...props} />;
}
function EmptyTable(props: Pick<ProductTableProps, 'emptyState' | 'loading'>) {
  return <ProductTable testID="products" layout="list" items={[]} columns={useProductsScreenColumns()} {...props} />;
}
const renderTable = (props: Props = {}) => render(
  <ConnectorProvider connector={connector} traitContext={{ currency: 'EUR' }}><Table {...props} /></ConnectorProvider>,
);
const row = (id: string) => screen.getByTestId('product-row-' + id);
// react-native-web keeps onLayout on the node. jsdom has no ResizeObserver to call it.
const layoutAt = (width: number) => {
  const root = screen.getByTestId('products') as HTMLElement & { __reactLayoutHandler: (event: unknown) => void };
  act(() => root.__reactLayoutHandler({ nativeEvent: { layout: { x: 0, y: 0, width, height: 600 } } }));
};

beforeEach(() => { dimensions.width = 390; dimensions.height = 844; });
afterEach(() => cleanup());

describe('ProductTable phone layout', () => {
  it('PP-T1: auto at 390 draws a list row per product without a table header', () => {
    renderTable({ layout: 'auto' });
    expect(screen.getByTestId('product-table-list')).toBeDefined();
    expect(screen.queryByTestId('product-table-head-name')).toBeNull();
    expect(row('beanie')).toBeDefined();
    expect(row('tee')).toBeDefined();
  });

  it('PP-T2: every Products column is reachable in the phone rows', () => {
    renderTable({ layout: 'auto' });
    const tracked = within(row('beanie'));
    expect(tracked.getByRole('img', { name: 'Wool Beanie' })).toBeDefined();
    expect(tracked.getByText('Wool Beanie')).toBeDefined();
    expect(tracked.getByTestId('product-list-sub').textContent).toBe('BEANIE · Hats');
    expect(tracked.getByText(/18\.00/)).toBeDefined();
    expect(tracked.getByText(/In Stock \(52\)/)).toBeDefined();
    const variable = within(row('tee'));
    expect(variable.getByTestId('product-list-sub').textContent).toBe('Clothing');
    expect(variable.getByTestId('product-list-option').textContent).toBe('Size: XS, S, M, L, XL');
    expect(variable.getByTestId('product-list-variations').textContent).toBe('5 variations');
  });

  it('PP-T3: auto at 1280 draws the table on the first frame', () => {
    dimensions.width = 1280; dimensions.height = 800;
    renderTable({ layout: 'auto' });
    expect(screen.getByTestId('product-table-head-name')).toBeDefined();
    expect(screen.queryByTestId('product-table-list')).toBeNull();
  });

  it('PP-T4: auto follows the measured width after the first frame', () => {
    dimensions.width = 1280; dimensions.height = 800;
    renderTable({ layout: 'auto' });
    layoutAt(500);
    expect(screen.getByTestId('product-table-list')).toBeDefined();
    expect(screen.queryByTestId('product-table-head-name')).toBeNull();
    layoutAt(1000);
    expect(screen.getByTestId('product-table-head-name')).toBeDefined();
    expect(screen.queryByTestId('product-table-list')).toBeNull();
  });

  it('PP-T5: the default at 390 is still the table', () => {
    renderTable();
    expect(screen.getByTestId('product-table-head-name')).toBeDefined();
    expect(screen.queryByTestId('product-table-list')).toBeNull();
  });

  it('PP-T6: list at 1280 still draws the list', () => {
    dimensions.width = 1280; dimensions.height = 800;
    renderTable({ layout: 'list' });
    expect(screen.getByTestId('product-table-list')).toBeDefined();
    expect(screen.queryByTestId('product-table-head-name')).toBeNull();
  });

  it('PP-T7: selectable rows draw a chevron and select once, plain rows are not buttons', () => {
    const onSelect = vi.fn();
    const { unmount } = renderTable({ layout: 'auto', onSelect });
    expect(row('beanie').querySelector('svg')).not.toBeNull();
    fireEvent.click(row('beanie'));
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onSelect).toHaveBeenCalledWith(beanie);
    unmount();
    renderTable({ layout: 'auto' });
    expect(within(screen.getByTestId('product-table-list')).queryAllByRole('button')).toHaveLength(0);
  });

  it("PP-T7b: a selectable phone row's chevron is v2's default icon, 4.5 spacing units (18 Regular, 22.5 Spacious)", () => {
    renderTable({ layout: 'auto', onSelect: vi.fn() });
    const regular = row('beanie').querySelectorAll('svg');
    expect(regular[regular.length - 1].getAttribute('width')).toBe('18');
    cleanup();
    render(
      <ConnectorProvider connector={connector} traitContext={{ currency: 'EUR' }}>
        <ScaleProvider scale="spacious"><Table layout="auto" onSelect={vi.fn()} /></ScaleProvider>
      </ConnectorProvider>,
    );
    const spacious = row('beanie').querySelectorAll('svg');
    expect(spacious[spacious.length - 1].getAttribute('width')).toBe('22.5');
  });

  it("PP-T8: auto forwards layout events to the caller's onLayout", () => {
    const onLayout = vi.fn();
    renderTable({ layout: 'auto', onLayout });
    layoutAt(500);
    expect(onLayout).toHaveBeenCalledTimes(1);
  });

  it('PP-T9: auto at 390 shows the price in the foreground colour at normal weight', () => {
    renderTable({ layout: 'auto' });
    const node = within(row('beanie')).getByText(/18\.00/);
    const price = findFiber(node, (fiber) => fiber.type === ProductPrice);
    expect(price?.memoizedProps?.className).toBe('font-normal text-foreground');
  });

  it('PP-T10: list with no items draws emptyState, not an empty list', () => {
    render(
      <ConnectorProvider connector={connector} traitContext={{ currency: 'EUR' }}>
        <EmptyTable emptyState={<Text testID="phone-empty">No products</Text>} />
      </ConnectorProvider>,
    );
    expect(screen.getByTestId('phone-empty')).toBeDefined();
    expect(screen.queryByTestId('product-table-list')).toBeNull();
  });

  it('PP-T11: list while loading with no items draws the skeleton rows', () => {
    render(
      <ConnectorProvider connector={connector} traitContext={{ currency: 'EUR' }}>
        <EmptyTable loading />
      </ConnectorProvider>,
    );
    expect(screen.getAllByTestId('product-table-skeleton-row').length).toBeGreaterThan(0);
    expect(screen.queryByTestId('product-table-list')).toBeNull();
  });

  it('PP-T12: auto draws the table at 768 and the list at 767', () => {
    dimensions.width = 1280; dimensions.height = 800;
    renderTable({ layout: 'auto' });
    layoutAt(768);
    expect(screen.getByTestId('product-table-head-name')).toBeDefined();
    expect(screen.queryByTestId('product-table-list')).toBeNull();
    layoutAt(767);
    expect(screen.getByTestId('product-table-list')).toBeDefined();
    expect(screen.queryByTestId('product-table-head-name')).toBeNull();
  });

  it('PP-T13: a selectable phone row reads the product name once', () => {
    renderTable({ layout: 'auto', onSelect: vi.fn() });
    let name = '';
    within(screen.getByTestId('product-table-list')).getByRole('button', {
      name: (accessibleName, el) => {
        if (el !== row('beanie')) return false;
        name = accessibleName;
        return true;
      },
    });
    expect(name.split('Wool Beanie')).toHaveLength(2);
    expect(name).toContain('Hats');
    expect(name).toContain('18.00');
    expect(within(row('beanie')).queryByRole('img')).toBeNull();
  });

  type OpenProps = Pick<ProductTableProps, 'onSelect'> & { renderOpen?: ProductTableColumn['render'] };
  function TableWithOpen({ onSelect, renderOpen }: OpenProps) {
    const open: ProductTableColumn = {
      id: 'open', header: 'Actions', hideHeader: true, width: 60, listTrailing: true,
      render: renderOpen ?? ((doc) => <Text testID={'open-' + doc.id}>›</Text>),
    };
    return <ProductTable testID="products" layout="auto" items={[beanie, tee]} columns={[...useProductsScreenColumns(), open]} onSelect={onSelect} />;
  }
  const renderTableWithOpen = (props: OpenProps = {}) => render(
    <ConnectorProvider connector={connector} traitContext={{ currency: 'EUR' }}><TableWithOpen {...props} /></ConnectorProvider>,
  );

  it('PP-L1: a listTrailing column draws its cell at the end of each phone row, after the price and stock', () => {
    renderTableWithOpen();
    const beanieTrailing = within(row('beanie')).getByTestId('product-list-trailing-open');
    const teeTrailing = within(row('tee')).getByTestId('product-list-trailing-open');
    const openBeanie = within(beanieTrailing).getByTestId('open-beanie');
    expect(within(teeTrailing).getByTestId('open-tee')).toBeDefined();
    const price = within(row('beanie')).getByText(/18\.00/);
    expect(price.compareDocumentPosition(openBeanie) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('PP-L2: columns without listTrailing draw nothing in the phone rows', () => {
    renderTable({ layout: 'auto' });
    expect(screen.queryAllByTestId(/^product-list-trailing-/)).toHaveLength(0);
  });

  it('PP-L3: at 1280 the listTrailing column is an ordinary table column, drawn once per row', () => {
    dimensions.width = 1280; dimensions.height = 800;
    renderTableWithOpen();
    expect(screen.queryByTestId('product-table-list')).toBeNull();
    expect(screen.getAllByTestId('open-beanie')).toHaveLength(1);
    expect(screen.queryAllByTestId(/^product-list-trailing-/)).toHaveLength(0);
  });

  it('PP-L4: selectable phone rows skip listTrailing cells', () => {
    renderTableWithOpen({ onSelect: vi.fn() });
    expect(screen.getByTestId('product-table-list')).toBeDefined();
    expect(screen.queryAllByTestId(/^product-list-trailing-/)).toHaveLength(0);
    expect(screen.queryByTestId('open-beanie')).toBeNull();
  });

  it('PP-L5: a listTrailing cell gets a wrapper only in rows where it draws', () => {
    renderTableWithOpen({ renderOpen: (doc) => doc.id === 'beanie' ? null : <Text>›</Text> });
    expect(within(row('beanie')).queryByTestId('product-list-trailing-open')).toBeNull();
    expect(within(row('tee')).getAllByTestId('product-list-trailing-open')).toHaveLength(1);
  });
});

describe('ProductTable phone price range', () => {
  it("PP-R1: listVariantPrices range draws v2's lowest – highest on the row", () => {
    render(
      <ConnectorProvider connector={connector} traitContext={{ currency: 'EUR' }}>
        <ProductTable layout="list" items={[ranged]} listVariantPrices="range" />
      </ConnectorProvider>,
    );
    const teeRow = row('ranged');
    expect(within(teeRow).getByTestId('product-price-range').textContent).toBe('€25.00–€28.00');
    expect(teeRow.textContent).not.toMatch(/from/);
  });

  it('PP-R2: the phone rows keep from by default', () => {
    render(
      <ConnectorProvider connector={connector} traitContext={{ currency: 'EUR' }}>
        <ProductTable layout="list" items={[ranged]} />
      </ConnectorProvider>,
    );
    const teeRow = row('ranged');
    expect(teeRow.textContent).toContain('from €25.00');
    expect(within(teeRow).queryByTestId('product-price-range')).toBeNull();
  });
});
