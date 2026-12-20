import { cleanup, render } from '@testing-library/react';
import { wooProductTraits } from '@tallyui/connector-woocommerce';
import { PortalHost } from '@tallyui/primitives';
import type { ReactElement, ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { CartPanel } from '../cart/cart-panel';
import { OrderSummary } from '../checkout/order-summary';
import { PaymentMethodCard } from '../checkout/payment-method-card';
import { ReceiptPreview } from '../checkout/receipt-preview';
import { CustomersList } from '../customer/customers-list';
import { Chip } from '../filter/filter-pills';
import { CheckoutLayout } from '../layout/checkout-layout';
import { POSLayout } from '../layout/pos-layout';
import { SettingsLayout } from '../layout/settings-layout';
import { OrderDetail } from '../order/order-detail';
import { OrderList } from '../order/order-list';
import { OrderTable } from '../order/order-table';
import { ProductGrid } from '../product/product-grid';
import { ProductList } from '../product/product-list';
import { ProductTable } from '../product/product-table';
import { RecordTabs } from '../record/record-tabs';
import { RegisterOpenClose } from '../register/register-open-close';
import { SalesFiltersBar, type SalesFilters } from '../reports/filters-bar';
import { MenuChip } from '../reports/menu-chip';
import { Catalogue } from '../sale/catalogue';
import { DEFAULT_PRODUCT_FILTERS, ProductFilterBar } from '../sale/product-filter-bar';
import { CustomerDisplaySettings } from '../settings/customer-display-settings';
import { SettingsGroup } from '../settings/settings-group';
import { SettingsRow } from '../settings/settings-row';
import { NavDrawer } from '../shell/nav-drawer';
import { NavRail } from '../shell/nav-rail';
import { ConfirmDialog } from '../ui/confirm-dialog';

const day = { from: '2026-11-11', to: '2026-11-11' };
const filters: SalesFilters = { preset: 'today', range: day, compare: 'previous', status: 'done', cashierId: null, registerId: null };

const components: [string, string[], (props: Record<string, ReactNode>) => ReactElement][] = [
  ['CartPanel', ['header', 'footer', 'afterItems', 'emptyState'], props => <CartPanel items={[]} renderItem={() => null} {...props} />],
  ['CartPanel pulseKey', ['emptyState'], props => <CartPanel items={[]} renderItem={() => null} pulseKey={() => 0} {...props} />],
  ['OrderSummary', ['header', 'footer'], props => <OrderSummary subtotal="$1" total="$1" {...props} />],
  ['PaymentMethodCard', ['icon'], props => <PaymentMethodCard label="Cash" selected={false} onPress={vi.fn()} {...props} />],
  ['ReceiptPreview', ['headerSlot', 'footerSlot'], props => <ReceiptPreview items={[]} subtotal="1" tax="0" total="1" {...props} />],
  ['CheckoutLayout', ['headerSlot'], props => <CheckoutLayout layout="split" summarySlot={null} paymentSlot={null} {...props} />],
  ['POSLayout', ['headerSlot', 'cartHeadSlot'], props => <POSLayout layout="split" browseSlot={null} cartSlot={null} {...props} />],
  ['SettingsLayout', ['headerSlot'], props => <SettingsLayout layout="split" navSlot={null} contentSlot={null} {...props} />],
  ['OrderDetail', ['customerSlot', 'paymentSlot', 'footerSlot', 'actions', 'metaAccessory'], props => (
    <OrderDetail orderNumber="#1042" status="completed" meta={['Today']} lineItems={[]} subtotal="1" tax="0" total="1" {...props} />
  )],
  ['OrderList', ['headerSlot', 'emptyState'], props => <OrderList items={[]} renderItem={() => null} {...props} />],
  ['ProductGrid', ['searchSlot', 'filterSlot', 'emptyState'], props => <ProductGrid items={[]} renderItem={() => null} {...props} />],
  ['ProductGrid', ['footerSlot'], props => <ProductGrid items={[{ id: 1 }]} renderItem={() => null} {...props} />],
  ['ProductList', ['searchSlot', 'filterSlot', 'emptyState'], props => <ProductList items={[]} renderItem={() => null} {...props} />],
  ['ProductTable', ['searchSlot', 'emptyState', 'filterSlot'], props => <ProductTable items={[]} columns={[]} filterPlacement="top" {...props} />],
  ['ProductTable belowHeader', ['filterSlot'], props => (
    <ProductTable items={[{ id: 1 }]} columns={[{ id: 'name', header: 'Name', render: () => null }]} filterPlacement="belowHeader" {...props} />
  )],
  ['NavDrawer', ['footer'], props => <NavDrawer open onOpenChange={vi.fn()} items={[]} onNavigate={vi.fn()} {...props} />],
  ['Catalogue', ['footer', 'rowsSlot', 'searchAccessory', 'statusAccessory'], props => (
    <Catalogue products={[]} traits={wooProductTraits} currency="EUR" onSelect={vi.fn()} lastSyncedAt={null} loading={false} {...props} />
  )],
  ['Catalogue statusText', ['statusAccessory'], props => (
    <Catalogue products={[]} traits={wooProductTraits} currency="EUR" onSelect={vi.fn()} lastSyncedAt={null} loading={false} statusText="Synced" {...props} />
  )],
  ['Catalogue view toggle', ['searchAccessory'], props => (
    <Catalogue products={[]} traits={wooProductTraits} currency="EUR" onSelect={vi.fn()} lastSyncedAt={null} loading={false} showViewToggle {...props} />
  )],
  ['RegisterOpenClose', ['cashCountSlot', 'notesSlot'], props => <RegisterOpenClose isOpen {...props} />],
  ['RecordTabs', ['footer'], props => <RecordTabs json={null} tabs={[]} {...props} />],
  ['CustomerDisplaySettings', ['displayPageSlot'], props => (
    <CustomerDisplaySettings pairing={{ phase: { phase: 'idle' }, forgetError: null }} displays={{ status: 'online', displays: [] }}
      onStartPairing={vi.fn()} onConfirm={vi.fn()} onDecline={vi.fn()} onCancelPairing={vi.fn()} onForget={vi.fn()} formatTime={() => '10:05'} {...props} />
  )],
  ['ConfirmDialog', ['description'], props => (
    <><ConfirmDialog testID="del" title="Delete it?" confirmLabel="Delete" open onConfirm={vi.fn()} {...props} /><PortalHost /></>
  )],
  ['NavRail', ['footer'], props => <NavRail items={[]} onNavigate={vi.fn()} {...props} />],
  ['OrderTable', ['footer', 'emptyState'], props => <OrderTable items={[]} columns={[]} getRowId={(row: { id: string }) => row.id} {...props} />],
  ['SettingsGroup', ['children'], props => <SettingsGroup title="General">{props.children}</SettingsGroup>],
  ['CustomersList', ['actions'], props => <CustomersList customers={[]} query="" onQueryChange={vi.fn()} {...props} />],
  ['SettingsRow', ['action'], props => <SettingsRow label="Language" {...props} />],
  ['Chip', ['icon'], props => <Chip id="tag" on={false} label="Tag" onClear={vi.fn()} trigger={(children) => children} {...props} />],
  ['ProductFilterBar', ['accessory'], props => <ProductFilterBar value={DEFAULT_PRODUCT_FILTERS} onChange={vi.fn()} {...props} />],
  ['SalesFiltersBar', ['actions'], props => (
    <SalesFiltersBar filters={filters} onFiltersChange={vi.fn()} timezone="UTC" statusOptions={[{ value: 'done', label: 'Done' }]}
      cashierOptions={[]} registerOptions={[]} {...props} />
  )],
  ['MenuChip', ['icon'], props => (
    <MenuChip testID="chip" menuTestID="chip-menu" optionTestID={(v) => `chip-${v}`} label="Status" value="a"
      options={[{ value: 'a', label: 'A' }]} onChange={vi.fn()} {...props} />
  )],
];

const values: [string, ReactNode][] = [
  ['0', 0],
  ['""', ''],
  ['false', false],
  ['true', true],
  ['[]', []],
  ['[[]]', [[]]],
  ['<></>', <></>],
];

const cases = components.flatMap(([component, slots, factory]) => slots.flatMap(slot =>
  values.filter(([, value]) => value !== true || slot === 'actions').map(([label, value]) => [
    `${component} ${slot} = ${label} draws nothing`,
    { component, value, draw: (node: ReactNode) => render(factory({ [slot]: node })) },
  ] as const)));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it.each(cases)('%s', (_name, { component, draw, value }) => {
  const snapshot = (container: HTMLElement) => component === 'ConfirmDialog'
    ? [container.textContent, container.querySelectorAll('*').length]
    // React useId ids (Tabs' tab and panel ids) count up from one render to the next, so they are left out.
    : container.innerHTML.replace(/_r_[0-9a-z]+_/g, '_r_');
  const expected = snapshot(draw(null).container);
  cleanup();
  const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
  expect(snapshot(draw(value).container)).toEqual(expected);
  expect(errors.mock.calls.some(([message]) => /text node/i.test(String(message)))).toBe(false);
});
