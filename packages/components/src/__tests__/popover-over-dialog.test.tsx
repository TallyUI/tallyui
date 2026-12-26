import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ReactElement } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { ConnectorProvider } from '@tallyui/core';
import { woocommerceConnector, wooProductTraits } from '@tallyui/connector-woocommerce';
import type { TaxDerivation } from '@tallyui/pos';
import { Popover, PortalHost } from '@tallyui/primitives';
import { CustomerDropdown } from '../customer/customer-dropdown';
import { Catalogue } from '../sale/catalogue';
import { LinePopover } from '../sale/line-popover';
import { QuantityKeypad } from '../sale/quantity-keypad';
import { TaxBasedOn } from '../tax';
import { findFiber } from './fiber';

vi.mock('react-native', async (importOriginal) => ({
  ...await importOriginal<typeof import('react-native')>(),
  useWindowDimensions: () => ({ width: 1280, height: 800, scale: 1, fontScale: 1 }),
}));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

// A Dialog's scrim and panel wrapper are fixed z-50 siblings in the same portal host, so a popover opened from inside
// one needs 50 on its overlay (react-native-web's default is 0) and on its content, as the menus have since #2068.
const derivation: TaxDerivation = {
  taxBasedOn: 'base', addressUsed: 'base', fromOrder: false, fallback: null, failure: null, noRateCause: null,
  location: { country: 'AU', state: 'NSW', city: 'Sydney', postcode: '2000' },
  classes: [{ slug: 'standard', name: 'Standard', percent: '10%',
    rates: [{ id: 1, name: 'GST', percent: '10%', why: { field: 'country', country: 'AU' } }] }],
};
const tee = { id: 80, name: 'Tee', type: 'variable', status: 'publish',
  attributes: [{ name: 'Size', variation: true, position: 0, options: ['S', 'M'] }],
  variation_docs: ['S', 'M'].map((option, i) => ({ id: 81 + i, status: 'publish', sku: `TEE-${option}`,
    regular_price: '20', stock_status: 'instock', attributes: [{ name: 'Size', option }] })) };

/** The row, the popover, its trigger's and its overlay's testID, and a testID on its Content or inside it. */
const rows: [row: string, ui: ReactElement, trigger: string, overlay: string, content: string][] = [
  ['Z1 the quantity popover',
    <LinePopover kind="quantity" lineName="Shirt" currency="EUR" value={1} onApply={() => null} />,
    'quantity-popover-trigger', 'quantity-popover-overlay', 'quantity-popover'],
  ['Z2 the price popover',
    <LinePopover kind="price" lineName="Shirt" currency="EUR" value={1250} onApply={() => null} />,
    'price-popover-trigger', 'price-popover-overlay', 'price-popover'],
  ['Z3 the count popover (QuantityKeypad)',
    <QuantityKeypad name="Shirt" value={3} onCommit={() => null} />,
    'count-popover-trigger', 'count-popover-overlay', 'count-popover'],
  ['Z4 the tax popover',
    <TaxBasedOn derivation={derivation} />,
    'tax-based-on-trigger', 'tax-based-on-overlay', 'tax-based-on-content'],
  ['Z5 the customer dropdown',
    <CustomerDropdown search={vi.fn()} selected={null} onSelect={vi.fn()} online />,
    'customer-dropdown-chip', 'customer-dropdown-overlay', 'customer-dropdown'],
  ['Z6 the variation popover',
    <Catalogue products={[tee]} traits={wooProductTraits} currency="EUR" onSelect={vi.fn()} lastSyncedAt={null}
      variationsStyle="popover" />,
    'product-tile-Tee', 'variation-popover-overlay', 'variation-popover'],
];

it.each(rows)('%s: its overlay and its content sit at z-index 50, over an open Dialog', (_row, ui, trigger, overlay, content) => {
  vi.stubGlobal('innerHeight', 800);
  render(<ConnectorProvider connector={woocommerceConnector}>{ui}<PortalHost /></ConnectorProvider>);
  fireEvent.click(screen.getByTestId(trigger));
  expect(getComputedStyle(screen.getByTestId(overlay)).zIndex).toBe('50');
  // Popover.Content's own props, so a class on an ancestor never counts.
  const panel = findFiber(screen.getByTestId(content), (fiber) => fiber.type === Popover.Content);
  expect(panel).toBeTruthy();
  expect(String(panel?.memoizedProps?.className ?? '').split(/\s+/)).toContain('z-50');
});
