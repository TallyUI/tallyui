import { cleanup, render } from '@testing-library/react';
import { PortalHost } from '@tallyui/primitives';
import type { ReactElement, ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { CartPanel } from '../cart/cart-panel';
import { OrderSummary } from '../checkout/order-summary';
import { PaymentMethodCard } from '../checkout/payment-method-card';
import { ReceiptPreview } from '../checkout/receipt-preview';
import { CheckoutLayout } from '../layout/checkout-layout';
import { POSLayout } from '../layout/pos-layout';
import { SettingsLayout } from '../layout/settings-layout';
import { OrderDetail } from '../order/order-detail';
import { OrderList } from '../order/order-list';
import { ProductGrid } from '../product/product-grid';
import { ProductList } from '../product/product-list';
import { ProductTable } from '../product/product-table';
import { RegisterOpenClose } from '../register/register-open-close';
import { ConfirmDialog } from '../ui/confirm-dialog';

const components: [string, string[], (props: Record<string, ReactNode>) => ReactElement][] = [
  ['CartPanel', ['header', 'footer'], props => <CartPanel items={[]} renderItem={() => null} {...props} />],
  ['OrderSummary', ['header', 'footer'], props => <OrderSummary subtotal="$1" total="$1" {...props} />],
  ['PaymentMethodCard', ['icon'], props => <PaymentMethodCard label="Cash" selected={false} onPress={vi.fn()} {...props} />],
  ['ReceiptPreview', ['headerSlot', 'footerSlot'], props => <ReceiptPreview items={[]} subtotal="1" tax="0" total="1" {...props} />],
  ['CheckoutLayout', ['headerSlot'], props => <CheckoutLayout layout="split" summarySlot={null} paymentSlot={null} {...props} />],
  ['POSLayout', ['headerSlot'], props => <POSLayout layout="split" browseSlot={null} cartSlot={null} {...props} />],
  ['SettingsLayout', ['headerSlot'], props => <SettingsLayout layout="split" navSlot={null} contentSlot={null} {...props} />],
  ['OrderDetail', ['customerSlot', 'paymentSlot', 'footerSlot', 'actions'], props => (
    <OrderDetail orderNumber="#1042" status="completed" lineItems={[]} subtotal="1" tax="0" total="1" {...props} />
  )],
  ['OrderList', ['headerSlot'], props => <OrderList items={[]} renderItem={() => null} {...props} />],
  ['ProductGrid', ['searchSlot', 'filterSlot'], props => <ProductGrid items={[]} renderItem={() => null} {...props} />],
  ['ProductList', ['searchSlot', 'filterSlot'], props => <ProductList items={[]} renderItem={() => null} {...props} />],
  ['ProductTable', ['searchSlot'], props => <ProductTable items={[]} columns={[]} {...props} />],
  ['RegisterOpenClose', ['cashCountSlot', 'notesSlot'], props => <RegisterOpenClose isOpen {...props} />],
  ['ConfirmDialog', ['description'], props => (
    <><ConfirmDialog testID="del" title="Delete it?" confirmLabel="Delete" open onConfirm={vi.fn()} {...props} /><PortalHost /></>
  )],
];

const cases = components.flatMap(([component, slots, factory]) => slots.flatMap(slot =>
  (slot === 'actions' ? [0, '', true] : [0, '']).map(value => [
    `${component} ${slot} = ${JSON.stringify(value)} draws nothing`,
    { component, value, draw: (node: ReactNode) => render(factory({ [slot]: node })) },
  ] as const)));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it.each(cases)('%s', (_name, { component, draw, value }) => {
  const snapshot = (container: HTMLElement) => component === 'ConfirmDialog'
    ? [container.textContent, container.querySelectorAll('*').length] : container.innerHTML;
  const expected = snapshot(draw(null).container);
  cleanup();
  const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
  expect(snapshot(draw(value).container)).toEqual(expected);
  expect(errors.mock.calls.some(([message]) => /text node/i.test(String(message)))).toBe(false);
});
