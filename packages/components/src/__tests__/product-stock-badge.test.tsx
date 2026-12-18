import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { View } from 'react-native';
import { ConnectorProvider } from '@tallyui/core';
import { I18nProvider } from '../i18n';
import { ProductStockBadge } from '../product/product-stock-badge';
import { findFiber, renderedClasses, type Fiber } from './fiber';
import { createTestConnector, wooDoc, medusaDoc } from './helpers';
import { createVendureConnector } from '@tallyui/connector-vendure';

function badgeContainer(text: Element) {
  const fiber = findFiber(text, (fiber) => fiber.type === View);
  expect(fiber).toBeTruthy();
  return fiber!;
}

describe('ProductStockBadge', () => {
  it('variant plain draws the dot and the word with no pill', () => {
    render(<ConnectorProvider connector={createTestConnector('woo')}><ProductStockBadge doc={wooDoc} variant="plain" /></ConnectorProvider>);
    const text = screen.getByText('In Stock');
    const badge = badgeContainer(text);
    const classes = (badge.memoizedProps?.className as string | undefined)?.split(/\s+/);
    expect(classes).toContain('gap-1.5');
    for (const token of ['bg-success/15', 'rounded-xl', 'px-2', 'py-1']) expect(classes).not.toContain(token);
    function hasDot(fiber: Fiber | null): boolean {
      if (!fiber) return false;
      const tokens = (fiber.memoizedProps?.className as string | undefined)?.split(/\s+/);
      return (fiber.type === View && ['bg-success', 'h-2'].every((token) => tokens?.includes(token))) || hasDot(fiber.child) || hasDot(fiber.sibling);
    }
    expect(hasDot(badge.child)).toBe(true);
    expect(renderedClasses(text)).toEqual(expect.arrayContaining(['text-sm', 'font-normal']));
    expect(renderedClasses(text)).not.toContain('font-semibold');
  });

  it('the default pill is unchanged', () => {
    render(<ConnectorProvider connector={createTestConnector('woo')}><ProductStockBadge doc={wooDoc} /></ConnectorProvider>);
    const text = screen.getByText('In Stock');
    expect((badgeContainer(text).memoizedProps?.className as string | undefined)?.split(/\s+/)).toEqual(expect.arrayContaining(['bg-success/15', 'rounded-xl']));
    expect(renderedClasses(text)).toEqual(expect.arrayContaining(['text-xs', 'font-semibold']));
  });

  it('renders "In Stock" for WooCommerce in-stock product', () => {
    const connector = createTestConnector('woo');
    render(
      <ConnectorProvider connector={connector}>
        <ProductStockBadge doc={wooDoc} />
      </ConnectorProvider>
    );
    expect(screen.getByText('In Stock')).toBeDefined();
  });

  it('renders "In Stock" for Medusa product with inventory', () => {
    const connector = createTestConnector('medusa');
    render(
      <ConnectorProvider connector={connector}>
        <ProductStockBadge doc={medusaDoc} />
      </ConnectorProvider>
    );
    expect(screen.getByText('In Stock')).toBeDefined();
  });

  it('renders "Out of Stock" for out-of-stock product', () => {
    const connector = createTestConnector('woo');
    const outOfStockDoc = { ...wooDoc, stock_status: 'outofstock', stock_quantity: 0 };
    render(
      <ConnectorProvider connector={connector}>
        <ProductStockBadge doc={outOfStockDoc} />
      </ConnectorProvider>
    );
    expect(screen.getByText('Out of Stock')).toBeDefined();
  });

  it('label replaces the status word but keeps the out-of-stock colours', () => {
    const connector = createTestConnector('woo');
    const outOfStockDoc = { ...wooDoc, stock_status: 'outofstock', stock_quantity: 0 };
    render(
      <ConnectorProvider connector={connector}>
        <ProductStockBadge doc={outOfStockDoc} label="Sold out" />
      </ConnectorProvider>
    );
    const text = screen.getByText('Sold out');
    expect(screen.queryByText('Out of Stock')).toBeNull();
    const badge = findFiber(text, (fiber) => fiber.type === View &&
      !!(fiber.memoizedProps?.className as string | undefined)?.split(' ').includes('bg-destructive/15'));
    expect(badge).toBeTruthy();
  });

  it('omits the quantity for out-of-stock products even when showQuantity is true', () => {
    const connector = createTestConnector('woo');
    const outOfStockDoc = { ...wooDoc, stock_status: 'outofstock', stock_quantity: 0 };
    render(
      <ConnectorProvider connector={connector}>
        <ProductStockBadge doc={outOfStockDoc} showQuantity />
      </ConnectorProvider>
    );
    expect(screen.getByText('Out of Stock').textContent).toBe('Out of Stock');
  });

  it('shows quantity when showQuantity is true', () => {
    const connector = createTestConnector('woo');
    render(
      <ConnectorProvider connector={connector}>
        <ProductStockBadge doc={wooDoc} showQuantity />
      </ConnectorProvider>
    );
    expect(screen.getByText('In Stock (12)')).toBeDefined();
  });

  it('renders "Unknown" when stock status is missing', () => {
    const connector = createTestConnector('woo');
    render(
      <ConnectorProvider connector={connector}>
        <ProductStockBadge doc={{}} />
      </ConnectorProvider>
    );
    expect(screen.getByText('Unknown')).toBeDefined();
  });

  it('renders "On Backorder" for a Medusa variant with none left that allows backorders', () => {
    const connector = createTestConnector('medusa');
    const variant = { ...medusaDoc.variants[0], manage_inventory: true, allow_backorder: true, inventory_quantity: 0 };
    render(
      <ConnectorProvider connector={connector}>
        <ProductStockBadge doc={{ ...medusaDoc, variants: [variant] }} showQuantity />
      </ConnectorProvider>
    );
    expect(screen.getByText('On Backorder (0)')).toBeDefined();
  });

  describe('with a reconciled stock overlay', () => {
    const level = (stockOnHand: number) => ({ stockLocationId: '1', stockOnHand, stockAllocated: 0 });
    const vendureDoc = { id: 'p1', name: 'Mug', variants: [{ id: 'v1', stockLevels: [level(5)] }, { id: 'v2', stockLevels: [level(2)] }] };
    const overlay = new Map([['v1', [level(10)]]]);
    const renderBadge = (props: { showAsOf?: boolean }, stockOverlay?: Map<string, unknown>, asOf?: string) => render(
      <ConnectorProvider connector={createVendureConnector()} stockOverlay={stockOverlay} stockOverlayAsOf={asOf}>
        <ProductStockBadge doc={vendureDoc} showQuantity {...props} />
      </ConnectorProvider>
    ).container.textContent;

    it('formats the stock confirmation date in the app language', () => {
      const old = '2020-01-02T12:00:00.000Z';
      const { container } = render(
        <I18nProvider locale="de">
          <ConnectorProvider connector={createVendureConnector()} stockOverlay={overlay} stockOverlayAsOf={old}>
            <ProductStockBadge doc={vendureDoc} showQuantity />
          </ConnectorProvider>
        </I18nProvider>,
      );
      const options = { day: 'numeric', month: 'short' } as const;
      expect(container.textContent).toBe(`In Stock (12) · as of ${new Intl.DateTimeFormat('de', options).format(new Date(old))}`);
      expect(container.textContent).not.toContain(new Intl.DateTimeFormat('en', options).format(new Date(old)));
    });

    it('shows the overlay quantity and when it was confirmed', () => {
      const today = new Date().toISOString();
      const time = new Date(today).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
      expect(renderBadge({}, overlay, today)).toBe(`In Stock (12) · as of ${time}`);
      const old = '2020-01-02T12:00:00.000Z';
      const date = new Date(old).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
      expect(renderBadge({}, overlay, old)).toBe(`In Stock (12) · as of ${date}`);
    });

    it('does not pad the hour in a 12-hour clock', () => {
      const asOf = new Date();
      asOf.setHours(2, 49, 0, 0);
      const original = Date.prototype.toLocaleTimeString;
      const formatter = vi.spyOn(Date.prototype, 'toLocaleTimeString').mockImplementation(function (this: Date, _locale, options) {
        return original.call(this, 'en-US', options);
      });
      try {
        const label = renderBadge({}, overlay, asOf.toISOString());
        expect(label).toContain('2:49 AM');
        expect(label).not.toContain('02:49');
      } finally {
        formatter.mockRestore();
      }
    });

    it('hides the time with showAsOf={false}', () => {
      expect(renderBadge({ showAsOf: false }, overlay, new Date().toISOString())).toBe('In Stock (12)');
    });

    it('renders as before without an overlay', () => {
      expect(renderBadge({})).toBe('In Stock (7)');
      expect(renderBadge({}, undefined, new Date().toISOString())).toBe('In Stock (7)');
    });
  });
});
