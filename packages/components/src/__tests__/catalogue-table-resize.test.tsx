import type { ComponentProps, ReactNode } from 'react';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { PanResponder, type GestureResponderEvent, type PanResponderCallbacks, type PanResponderGestureState } from 'react-native';
import { ConnectorProvider } from '@tallyui/core';
import { woocommerceConnector, wooProductTraits } from '@tallyui/connector-woocommerce';
import { PortalHost } from '@tallyui/primitives';
import { Catalogue } from '../sale/catalogue';
import { wooDoc } from './helpers';

vi.mock('react-native', async (importOriginal) => {
  const rn = await importOriginal<typeof import('react-native')>();
  return { ...rn, View: (props: ComponentProps<typeof rn.View>) =>
    <rn.View {...props} dataSet={{ ...props.dataSet, class: props.className ?? '' }} /> };
});

const wrapper = ({ children }: { children: ReactNode }) =>
  <ConnectorProvider connector={woocommerceConnector}>{children}<PortalHost /></ConnectorProvider>;
const products = [{ ...wooDoc, id: 1, name: 'Apron', type: 'variable' }, { ...wooDoc, id: 2, name: 'Bowl', type: 'simple' }];
const props = { products, traits: wooProductTraits, currency: 'EUR', onSelect: vi.fn(), lastSyncedAt: null, defaultViewState: { view: 'table' as const } };
const head = (id: string) => screen.getByTestId('product-table-head-' + id);
function layout() {
  act(() => {
    for (const [id, width] of Object.entries({ name: 200, sku: 100, barcode: 100, price: 100, stock: 100, category: 300 })) {
      const node = head(id) as HTMLElement & { __reactLayoutHandler: (event: unknown) => void };
      node.__reactLayoutHandler({ nativeEvent: { layout: { width } } });
    }
  });
}
const configs: PanResponderCallbacks[] = [];
const event = {} as GestureResponderEvent;
const gesture = (dx: number) => ({ dx }) as PanResponderGestureState;
function drag(dx: number) {
  act(() => configs[0].onPanResponderGrant!(event, gesture(0)));
  act(() => configs[0].onPanResponderMove!(event, gesture(dx)));
  act(() => configs[0].onPanResponderRelease!(event, gesture(dx)));
}

beforeEach(() => {
  configs.length = 0;
  const real = PanResponder.create.bind(PanResponder);
  vi.spyOn(PanResponder, 'create').mockImplementation((config) => { configs.push(config); return real(config); });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

it('C1: table columns have no resize handles by default', () => {
  render(<Catalogue {...props} />, { wrapper });
  expect(head('name')).toBeTruthy();
  expect(screen.queryAllByTestId(/^product-table-resize-/)).toHaveLength(0);
});

it('C2: Name has a named separator and the last data column has none', () => {
  render(<Catalogue {...props} resizableColumns />, { wrapper });
  expect(within(head('name')).getByRole('separator', { name: 'Resize Name column' })).toBe(screen.getByTestId('product-table-resize-name'));
  expect(within(head('category')).queryByRole('separator')).toBeNull();
});

it('C3: the thumbnail and add headers have no handles', () => {
  render(<Catalogue {...props} resizableColumns tableRow={{ thumbnail: true, addButton: true }} />, { wrapper });
  for (const name of ['Image', 'Actions']) {
    expect(within(screen.getByRole('columnheader', { name })).queryByRole('separator')).toBeNull();
  }
});

it('C4: dragging Name by 40 sizes its head and the first row cell alike', () => {
  render(<Catalogue {...props} resizableColumns />, { wrapper });
  layout(); drag(40);
  const cell = within(screen.getByTestId('product-row-1')).getByText('Apron').closest<HTMLElement>('[role="cell"]')!;
  for (const node of [head('name'), cell]) {
    expect(node.style.width).toBe('240px');
    expect(node.style.flexBasis).toBe('240px');
  }
});

it('C5: switching to grid and back restores the initial Name style', () => {
  render(<Catalogue {...props} showViewToggle resizableColumns />, { wrapper });
  const initial = head('name').style.cssText;
  layout(); drag(40);
  expect(head('name').style.width).toBe('240px');
  fireEvent.click(screen.getByTestId('view-toggle-grid'));
  expect(screen.queryByTestId('product-table-head-name')).toBeNull();
  fireEvent.click(screen.getByTestId('view-toggle-table'));
  expect(head('name').style.cssText).toBe(initial);
});

it('C6: a product stays expanded through a resize', () => {
  const apron = { ...products[0], variations: [11, 12], variation_docs: [11, 12].map((id) => ({ id, status: 'publish' })) };
  render(<Catalogue {...props} products={[apron]} resizableColumns tableRow={{ thumbnail: true, expand: true }} />, { wrapper });
  layout();
  fireEvent.click(screen.getByTestId('product-row-expand-1'));
  expect(screen.getAllByTestId(/^variation-row-\d+$/)).toHaveLength(2);
  drag(40);
  expect(head('name').style.width).toBe('240px');
  expect(screen.getAllByTestId(/^variation-row-\d+$/)).toHaveLength(2);
});
