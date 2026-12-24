import { afterEach, describe, it, expect, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { forwardRef, useEffect, type ElementType } from 'react';
import { Text } from 'react-native';
import { PortalHost } from '@tallyui/primitives';
import { I18nProvider } from '../i18n';
import { OrderDetail } from '../order/order-detail';
import { Button } from '../ui/button';
import { Text as UIText } from '../ui/text';

const innerHeight = window.innerHeight;
function setInnerHeight(value: number) {
  Object.defineProperty(window, 'innerHeight', { configurable: true, writable: true, value });
}

// jsdom's window reads 0 x 0 (a phone); tests run at 1280 x 800 unless they set a size.
const dimensions = vi.hoisted(() => ({ width: 1280, height: 800, scale: 1, fontScale: 1 }));

vi.mock('react-native', async (importOriginal) => {
  const rn = await importOriginal<typeof import('react-native')>();
  const withClass = (Base: ElementType) => forwardRef((props: { className?: string; numberOfLines?: number }, ref) =>
    <Base ref={ref} {...props} dataSet={{ class: props.className, lines: props.numberOfLines }} />);
  return { ...rn, Text: withClass(rn.Text), View: withClass(rn.View), useWindowDimensions: () => dimensions };
});

afterEach(() => { Object.assign(dimensions, { width: 1280, height: 800 }); });
afterEach(() => setInnerHeight(innerHeight));

describe('OrderDetail', () => {
  const lineItems = [{ name: 'Widget', quantity: 2, total: '20.00' }];

  it('renders order number and status', () => {
    render(
      <OrderDetail orderNumber="#1042" status="completed" lineItems={lineItems} subtotal="20.00" tax="2.00" total="22.00" />,
    );
    expect(screen.getByText('#1042')).toBeDefined();
    expect(screen.getByText('Completed')).toBeDefined();
  });

  it('draws the status alone on its own line under the number, as v2', () => {
    render(
      <OrderDetail orderNumber="#1042" status="completed" lineItems={lineItems} subtotal="20.00" tax="2.00" total="22.00" />,
    );
    const head = screen.getByTestId('order-detail-head');
    const status = screen.getByTestId('order-detail-status');
    const classes = head.dataset.class?.split(' ');
    expect(classes).not.toContain('flex-row');
    expect(classes).not.toContain('justify-between');
    // Left-aligned under the number, as v2: no cross-axis centring on the head, and the badge keeps self-start.
    expect(classes).not.toContain('items-center');
    expect(classes).not.toContain('items-end');
    const statusClasses = status.dataset.class?.split(' ');
    expect(statusClasses).toContain('self-start');
    expect(statusClasses).not.toContain('self-center');
    expect(statusClasses).not.toContain('self-end');
    expect(head.children).toHaveLength(2);
    expect(head.children[0].textContent).toBe('#1042');
    expect(head.children[1]).toBe(status);
    expect(status.textContent).toBe('Completed');
  });

  it('showOrderNumber={false} leaves the number out of the head and keeps the status', () => {
    render(<OrderDetail {...base} showOrderNumber={false} />);
    const head = screen.getByTestId('order-detail-head');
    expect(head.children).toHaveLength(1);
    expect(head.children[0]).toBe(screen.getByTestId('order-detail-status'));
    expect(screen.queryByText('#1042')).toBeNull();
  });

  it('renders line items', () => {
    render(
      <OrderDetail orderNumber="#1042" status="completed" lineItems={lineItems} subtotal="20.00" tax="2.00" total="22.00" />,
    );
    const line = within(screen.getByTestId('order-detail-line-0'));
    expect(line.getByText('Widget')).toBeDefined();
    expect(line.getByText('2')).toBeDefined();
    expect(line.getByText('20.00')).toBeDefined();
  });

  it('renders custom sections via slots', () => {
    render(
      <OrderDetail
        orderNumber="#1042"
        status="completed"
        lineItems={lineItems}
        subtotal="20.00"
        tax="2.00"
        total="22.00"
        customerSlot={<Text>Jane Smith</Text>}
        paymentSlot={<Text>Paid with Cash</Text>}
      />,
    );
    expect(screen.getByText('Jane Smith')).toBeDefined();
    expect(screen.getByText('Paid with Cash')).toBeDefined();
  });

  const base = {
    orderNumber: '#1042',
    status: 'completed' as const,
    lineItems,
    subtotal: '20.00',
    tax: '2.00',
    total: '22.00',
  };
  const extras = {
    discount: '-$2.00',
    couponCodes: 'SAVE10, VIP',
    shipping: '$5.00',
    shippingMethod: 'Flat rate',
    fees: '$1.50',
  };
  it('draws only the formatted refund parts below Total, without adding actions', () => {
    const { rerender } = render(<OrderDetail {...base} />);
    expect(screen.queryByTestId('order-detail-refund-parts')).toBeNull();
    rerender(<OrderDetail {...base} refundParts={[]} />);
    expect(screen.queryByTestId('order-detail-refund-parts')).toBeNull();
    const card = { label: 'Refund owed to Card', amount: '$4.00' };
    const pending = { label: 'Refund not confirmed', amount: '$6.00' };
    const terminal = { label: 'Refund owed to Reader', amount: '$1.50' };
    for (const refundParts of [[card], [card, pending], [terminal, card]]) {
      rerender(<OrderDetail {...base} refundParts={refundParts} />);
      const totals = within(screen.getByTestId('order-detail-totals'));
      const parts = totals.getByTestId('order-detail-refund-parts');
      expect(totals.getByTestId('order-detail-total').nextElementSibling).toBe(parts);
      expect(parts.textContent).toBe(refundParts.map(({ label, amount }) => label + amount).join(''));
      expect(screen.queryByRole('button')).toBeNull();
    }
  });

  const taxLines = [
    { label: 'US 10%', amount: '$9.20' },
    { label: 'US AL 2%', amount: '$2.02' },
  ];

  it.each([
    { scenario: '(N1) without products or fee lines', props: {} },
    { scenario: '(N2) with only a fees total', props: { feeLines: [], fees: '$1.50' } },
  ])('shows the empty Items message $scenario', ({ props }) => {
    render(<OrderDetail {...base} lineItems={[]} {...props} />);
    const items = within(screen.getByTestId('order-detail-items'));
    expect(items.getByText('Items')).toBeDefined();
    expect(items.getByTestId('order-detail-no-lines').textContent).toBe('No line items.');
    expect(screen.queryByTestId('order-detail-items-head')).toBeNull();
  });

  it('(N3) shows the column heads and no empty message for one product', () => {
    render(<OrderDetail {...base} />);
    expect(screen.getByTestId('order-detail-items-head')).toBeDefined();
    expect(screen.queryByTestId('order-detail-no-lines')).toBeNull();
  });

  it('(N4) limits the product name to two lines', () => {
    render(<OrderDetail {...base} />);
    expect(screen.getByText('Widget').dataset.lines).toBe('2');
  });

  it('(N7) uses the catalogue for the empty Items message', () => {
    render(<I18nProvider locale="en" resources={{ en: { 'order_detail.no_line_items': 'Nothing here.' } }}>
      <OrderDetail {...base} lineItems={[]} />
    </I18nProvider>);
    expect(screen.getByTestId('order-detail-no-lines').textContent).toBe('Nothing here.');
  });

  it('(IT1) heads the items with Qty, Item and Total, and no Price head when no line has a unit price', () => {
    render(<OrderDetail {...base} />);
    const head = within(screen.getByTestId('order-detail-items-head'));
    expect(head.getByText('Qty')).toBeDefined();
    expect(head.getByText('Item')).toBeDefined();
    expect(head.getByText('Total')).toBeDefined();
    expect(head.queryByText('Price')).toBeNull();
    expect(screen.queryByTestId('order-detail-line-price-0')).toBeNull();
  });

  it('(IT2) draws the Price head and a muted unit price when a line has one, and an empty cell for a line without', () => {
    render(<OrderDetail {...base} lineItems={[
      { name: 'Watch', quantity: 1, unitPrice: '$92.00', total: '$92.00' },
      { name: 'Bottle', quantity: 2, total: '$14.00' },
      { name: 'Cup', quantity: 2, unitPrice: '$7.00', total: '$14.00' },
    ]} />);
    expect(within(screen.getByTestId('order-detail-items-head')).getByText('Price')).toBeDefined();
    const price = screen.getByTestId('order-detail-line-price-0');
    expect(price.textContent).toBe('$92.00');
    expect(price.dataset.class?.split(' ')).toContain('text-muted-foreground');
    expect(screen.queryByTestId('order-detail-line-price-1')).toBeNull();
    expect(screen.getByTestId('order-detail-line-price-2').textContent).toBe('$7.00');
    expect(screen.getByTestId('order-detail-line-total-2').textContent).toBe('$14.00');
  });

  const phoneLines = [
    { name: 'Watch', quantity: 1, unitPrice: '$92.00', sku: '24-MG02', total: '$92.00' },
    { name: 'Cup', quantity: 2, unitPrice: '$7.00', total: '$14.00' },
  ];

  it('O1 omits the sub-line for missing or empty options', () => {
    render(<OrderDetail {...base} lineItems={[lineItems[0], { ...phoneLines[1], options: [] }]} />);
    expect(screen.getByText('Widget')).toBeDefined();
    expect(screen.getByText('Cup')).toBeDefined();
    expect(screen.queryByTestId('order-detail-line-sub-0')).toBeNull();
    expect(screen.queryByTestId('order-detail-line-sub-1')).toBeNull();
  });

  it('O2 draws each chosen value under the name without a SKU on a wide window', () => {
    render(<OrderDetail {...base} lineItems={[{ ...lineItems[0], options: ['Large', 'Red'] }]} />);
    const sub = within(screen.getByTestId('order-detail-line-sub-0'));
    const large = sub.getByTestId('order-detail-line-option-0-0');
    expect(large.textContent).toBe('Large');
    expect(large.dataset.class?.split(' ')).toEqual(expect.arrayContaining(['text-xs', 'font-medium', 'text-foreground/80']));
    expect(sub.getByTestId('order-detail-line-option-0-1').textContent).toBe('Red');
  });

  it('O3 draws the SKU, options and price in order on a phone', () => {
    Object.assign(dimensions, { width: 360, height: 740 });
    render(<OrderDetail {...base} lineItems={[{ ...phoneLines[0], options: ['Large', 'Red'] }]} />);
    const sub = screen.getByTestId('order-detail-line-sub-0');
    expect(Array.from(sub.children, child => child.textContent)).toEqual(['24-MG02', 'Large', 'Red', '$92.00']);
  });

  it('O4 draws options after the SKU and keeps the price in its column on a wide window', () => {
    render(<OrderDetail {...base} lineItems={[{ ...phoneLines[0], options: ['Large', 'Red'] }]} />);
    const sub = screen.getByTestId('order-detail-line-sub-0');
    expect(Array.from(sub.children, child => child.textContent)).toEqual(['24-MG02', 'Large', 'Red']);
    expect(screen.getByText('Price')).toBeDefined();
    expect(screen.getByTestId('order-detail-line-price-0').textContent).toBe('$92.00');
  });

  it('O5 skips empty strings when drawing and numbering options', () => {
    render(<OrderDetail {...base} lineItems={[
      { ...lineItems[0], options: ['', ''] },
      { ...phoneLines[1], options: ['Large', '', 'Red'] },
    ]} />);
    expect(screen.queryByTestId('order-detail-line-sub-0')).toBeNull();
    const sub = screen.getByTestId('order-detail-line-sub-1');
    expect(sub.children).toHaveLength(2);
    expect(within(sub).getByTestId('order-detail-line-option-1-0').textContent).toBe('Large');
    expect(within(sub).getByTestId('order-detail-line-option-1-1').textContent).toBe('Red');
  });

  it('(PP1) on a phone drops the Price column and draws the unit price muted in the sub-line, beside the SKU chip', () => {
    Object.assign(dimensions, { width: 360, height: 740 });
    render(<OrderDetail {...base} lineItems={phoneLines} />);
    expect(within(screen.getByTestId('order-detail-items-head')).queryByText('Price')).toBeNull();
    const sub0 = screen.getByTestId('order-detail-line-sub-0');
    const price0 = screen.getByTestId('order-detail-line-price-0');
    expect(price0.textContent).toBe('$92.00');
    expect(sub0.contains(price0)).toBe(true);
    expect(sub0.contains(screen.getByTestId('order-detail-line-sku-0'))).toBe(true);
    const price1 = screen.getByTestId('order-detail-line-price-1');
    expect(price1.textContent).toBe('$7.00');
    expect(screen.getByTestId('order-detail-line-sub-1').contains(price1)).toBe(true);
    expect(price1.dataset.class?.split(' ')).toEqual(expect.arrayContaining(['text-xs', 'tabular-nums', 'text-muted-foreground']));
    expect(screen.getByTestId('order-detail-line-total-0').textContent).toBe('$92.00');
    expect(screen.getByTestId('order-detail-line-total-1').textContent).toBe('$14.00');
  });

  it('(PP2) a short landscape phone also draws the unit price in the sub-line', () => {
    Object.assign(dimensions, { width: 900, height: 400 });
    setInnerHeight(400);
    render(<OrderDetail {...base} lineItems={[phoneLines[0]]} />);
    expect(within(screen.getByTestId('order-detail-items-head')).queryByText('Price')).toBeNull();
    const price = screen.getByTestId('order-detail-line-price-0');
    expect(price.textContent).toBe('$92.00');
    expect(screen.getByTestId('order-detail-line-sub-0').contains(price)).toBe(true);
  });

  it('(PP3) on a wide window keeps the Price column and draws no sub-line for a line without a SKU', () => {
    render(<OrderDetail {...base} lineItems={phoneLines} />);
    expect(within(screen.getByTestId('order-detail-items-head')).getByText('Price')).toBeDefined();
    const price = screen.getByTestId('order-detail-line-price-0');
    expect(price.textContent).toBe('$92.00');
    expect(screen.getByTestId('order-detail-line-sub-0').contains(price)).toBe(false);
    expect(screen.getByTestId('order-detail-line-price-1').textContent).toBe('$7.00');
    expect(screen.queryByTestId('order-detail-line-sub-1')).toBeNull();
  });

  it('(PP4) an on-screen keyboard (visual 1024x300, layout 768 tall) keeps the Price column', () => {
    Object.assign(dimensions, { width: 1024, height: 300 });
    setInnerHeight(768);
    render(<OrderDetail {...base} lineItems={phoneLines} />);
    expect(within(screen.getByTestId('order-detail-items-head')).getByText('Price')).toBeDefined();
  });

  const discounted = { name: 'Watch', quantity: 1, unitPrice: '$82.80', originalUnitPrice: '$92.00', total: '$82.80' };
  const struckClasses = ['line-through', 'text-xs', 'tabular-nums', 'text-muted-foreground/70'];

  it('(OP1) on a wide window draws the struck original above the paid unit price in the Price cell', () => {
    render(<OrderDetail {...base} lineItems={[discounted]} />);
    const original = screen.getByTestId('order-detail-line-original-price-0');
    const price = screen.getByTestId('order-detail-line-price-0');
    expect(original.textContent).toBe('$92.00');
    expect(original.dataset.class?.split(' ')).toEqual(expect.arrayContaining(struckClasses));
    expect(original.parentElement).toBe(price.parentElement);
    expect(original.compareDocumentPosition(price) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(price.textContent).toBe('$82.80');
    expect(screen.queryByTestId('order-detail-line-sub-0')).toBeNull();
  });

  it('(OP2) on a phone draws "<paid> · <struck original>" in the sub-line', () => {
    Object.assign(dimensions, { width: 360, height: 740 });
    render(<OrderDetail {...base} lineItems={[discounted]} />);
    const price = screen.getByTestId('order-detail-line-price-0');
    const original = screen.getByTestId('order-detail-line-original-price-0');
    expect(price.textContent).toBe('$82.80 · $92.00');
    expect(price.contains(original)).toBe(true);
    expect(original.textContent).toBe('$92.00');
    expect(original.dataset.class?.split(' ')).toContain('line-through');
    expect(within(screen.getByTestId('order-detail-items-head')).queryByText('Price')).toBeNull();
  });

  it.each([
    ['equal to the unit price', '$82.80'],
    ['absent', undefined],
    ['empty', ''],
  ])('(OP3) draws no struck price when originalUnitPrice is %s', (_, originalUnitPrice) => {
    const line = { ...discounted, originalUnitPrice };
    const { unmount } = render(<OrderDetail {...base} lineItems={[line]} />);
    expect(screen.queryByTestId('order-detail-line-original-price-0')).toBeNull();
    expect(screen.getByTestId('order-detail-line-price-0').textContent).toBe('$82.80');
    unmount();
    Object.assign(dimensions, { width: 360, height: 740 });
    render(<OrderDetail {...base} lineItems={[line]} />);
    expect(screen.queryByTestId('order-detail-line-original-price-0')).toBeNull();
    expect(screen.getByTestId('order-detail-line-price-0').textContent).toBe('$82.80');
  });

  it('(OP3) draws no struck price at quantity 2 when originalUnitPrice equals the unit price', () => {
    const line = { name: 'Cup', quantity: 2, unitPrice: '$7.00', originalUnitPrice: '$7.00', total: '$14.00' };
    const { unmount } = render(<OrderDetail {...base} lineItems={[line]} />);
    expect(screen.queryByTestId('order-detail-line-original-price-0')).toBeNull();
    expect(screen.getByTestId('order-detail-line-price-0').textContent).toBe('$7.00');
    expect(screen.getByTestId('order-detail-line-total-0').textContent).toBe('$14.00');
    unmount();
    Object.assign(dimensions, { width: 360, height: 740 });
    render(<OrderDetail {...base} lineItems={[line]} />);
    expect(screen.queryByTestId('order-detail-line-original-price-0')).toBeNull();
    expect(screen.getByTestId('order-detail-line-price-0').textContent).toBe('$7.00');
    expect(screen.getByTestId('order-detail-line-total-0').textContent).toBe('$14.00');
  });

  it('(OP4) draws no struck price without a unit price', () => {
    // Line 0 carries a unit price so the Price column is drawn; line 1 has an original but no unit price.
    const lines = [
      { name: 'Watch', quantity: 1, unitPrice: '$82.80', total: '$82.80' },
      { name: 'Cup', quantity: 1, originalUnitPrice: '$92.00', total: '$82.80' },
    ];
    const { unmount } = render(<OrderDetail {...base} lineItems={lines} />);
    expect(screen.queryByTestId('order-detail-line-original-price-1')).toBeNull();
    expect(screen.queryByText('$92.00')).toBeNull();
    unmount();
    Object.assign(dimensions, { width: 360, height: 740 });
    render(<OrderDetail {...base} lineItems={lines} />);
    expect(screen.queryByTestId('order-detail-line-original-price-1')).toBeNull();
    expect(screen.queryByText('$92.00')).toBeNull();
  });

  it('(PP4) a 768 x 480 window is wide', () => {
    Object.assign(dimensions, { width: 768, height: 480 });
    render(<OrderDetail {...base} lineItems={phoneLines} />);
    expect(within(screen.getByTestId('order-detail-items-head')).getByText('Price')).toBeDefined();
    const price = screen.getByTestId('order-detail-line-price-0');
    expect(screen.getByTestId('order-detail-line-sub-0').contains(price)).toBe(false);
  });

  it('(IT3) draws the line total bold', () => {
    render(<OrderDetail {...base} />);
    const total = screen.getByTestId('order-detail-line-total-0');
    expect(total.textContent).toBe('20.00');
    expect(total.dataset.class?.split(' ')).toContain('font-bold');
  });

  it('(IT4) shows the SKU chip and the thumbnail only when given', () => {
    const { rerender } = render(<OrderDetail {...base} lineItems={[
      { ...lineItems[0], sku: '24-MG02', imageUrl: 'https://example.test/w.png' },
    ]} />);
    expect(screen.getByTestId('order-detail-line-sku-0').textContent).toBe('24-MG02');
    expect(screen.getByTestId('order-detail-line-image-0')).toBeDefined();
    rerender(<OrderDetail {...base} />);
    expect(screen.queryByTestId('order-detail-line-sku-0')).toBeNull();
    expect(screen.queryByTestId('order-detail-line-image-0')).toBeNull();
  });

  it('(IT5) heads the Items and Totals sections in semibold foreground', () => {
    render(<OrderDetail {...base} />);
    for (const label of ['Items', 'Totals']) {
      const classes = screen.getByText(label).dataset.class?.split(' ');
      expect(classes).toContain('font-semibold');
      expect(classes).toContain('text-foreground');
      expect(classes).not.toContain('text-muted-foreground');
    }
  });

  it('(IT6) runs the Items rule, the head rule and the Totals rule full width', () => {
    render(<OrderDetail {...base} />);
    for (const [testID, border] of [
      ['order-detail-items', 'border-t'],
      ['order-detail-items-head', 'border-b'],
      ['order-detail-totals', 'border-t'],
    ] as const) {
      const classes = screen.getByTestId(testID).dataset.class?.split(' ');
      expect(classes).toContain('-mx-4');
      expect(classes).toContain('px-4');
      expect(classes).toContain(border);
    }
  });

  it('(LR1) draws py-2.5 rows with a hairline between lines and none under the last', () => {
    const { rerender } = render(<OrderDetail {...base} lineItems={[lineItems[0], { name: 'Cup', quantity: 1, total: '5.00' }]} />);
    const first = screen.getByTestId('order-detail-line-0').dataset.class?.split(' ');
    expect(first).toEqual(expect.arrayContaining(['py-2.5', 'border-b', 'border-border/60']));
    const last = screen.getByTestId('order-detail-line-1').dataset.class?.split(' ');
    expect(last).toContain('py-2.5');
    expect(last).not.toContain('border-b');
    rerender(<OrderDetail {...base} />);
    expect(screen.getByTestId('order-detail-line-0').dataset.class?.split(' ')).not.toContain('border-b');
  });

  it('(LR2) always draws a 28 px muted thumbnail box with no border, holding the image when there is one', () => {
    const { rerender } = render(<OrderDetail {...base} lineItems={[{ ...lineItems[0], imageUrl: 'https://example.test/w.png' }]} />);
    const expectBox = () => {
      const thumb = screen.getByTestId('order-detail-line-thumb-0');
      const classes = thumb.dataset.class?.split(' ') ?? [];
      expect(classes).toEqual(expect.arrayContaining(['h-7', 'w-7', 'rounded', 'bg-muted']));
      expect(classes.filter((c) => c.startsWith('border'))).toEqual([]);
      return thumb;
    };
    expect(within(expectBox()).getByTestId('order-detail-line-image-0')).toBeDefined();
    rerender(<OrderDetail {...base} />);
    expectBox();
    expect(screen.queryByTestId('order-detail-line-image-0')).toBeNull();
  });

  it('(LR3) draws the section headings, line name and line total at text-base', () => {
    render(<OrderDetail {...base} />);
    for (const node of [screen.getByText('Items'), screen.getByText('Totals'), screen.getByText('Widget'),
      screen.getByTestId('order-detail-line-total-0')]) {
      const classes = node.dataset.class?.split(' ');
      expect(classes).toContain('text-base');
      expect(classes).not.toContain('text-sm');
    }
  });

  it('renders the meta line joined with " · ", dropping empty parts', () => {
    render(<OrderDetail {...base} meta={['Today · 14:30', '', 'US Store', 'Brenda Walsh']} />);
    expect(screen.getByTestId('order-detail-meta').textContent).toBe('Today · 14:30 · US Store · Brenda Walsh');
  });
  it('renders no meta line without meta', () => {
    const { rerender } = render(<OrderDetail {...base} />);
    expect(screen.queryByTestId('order-detail-meta')).toBeNull();
    rerender(<OrderDetail {...base} meta={['', '']} />);
    expect(screen.queryByTestId('order-detail-meta')).toBeNull();
  });
  const storeMeta = ['Today · 04:10', { text: 'AL 12345 Store', emphasis: true }, 'Demo Cashier'];
  const storeMetaText = 'Today · 04:10 · AL 12345 Store · Demo Cashier';
  const badge = <Text testID="meta-badge">POS</Text>;

  it('draws the emphasized store name at text-base in the foreground within the joined meta line', () => {
    render(<OrderDetail {...base} meta={storeMeta} />);
    const meta = screen.getByTestId('order-detail-meta');
    expect(meta.textContent).toBe(storeMetaText);
    const metaClasses = meta.dataset.class?.split(' ');
    expect(metaClasses).toContain('min-w-0');
    expect(metaClasses).toContain('text-sm');
    expect(metaClasses).not.toContain('text-xs');
    expect(metaClasses).toContain('text-muted-foreground');
    const emphasis = screen.getByTestId('order-detail-meta-emphasis');
    expect(emphasis.textContent).toBe('AL 12345 Store');
    const emphasisClasses = emphasis.dataset.class?.split(' ');
    expect(emphasisClasses).toContain('text-foreground');
    expect(emphasisClasses).toContain('text-base');
    expect(emphasisClasses).toContain('font-medium');
    expect(emphasisClasses).not.toContain('text-xs');
    expect(emphasisClasses).not.toContain('text-sm');
  });
  it('renders plain object parts as text and drops empty emphasized parts', () => {
    render(<OrderDetail {...base} meta={['A', { text: 'B' }, { text: '', emphasis: true }, 'C']} />);
    expect(screen.getByTestId('order-detail-meta').textContent).toBe('A · B · C');
    expect(screen.queryByTestId('order-detail-meta-emphasis')).toBeNull();
  });
  it('joins the meta line with the locale separator, around an emphasized part', () => {
    render(<I18nProvider locale="en" resources={{ en: { 'common.detail_separator': ' / ' } }}>
      <OrderDetail {...base} meta={['A', { text: 'B', emphasis: true }, 'C']} />
    </I18nProvider>);
    expect(screen.getByTestId('order-detail-meta').textContent).toBe('A / B / C');
    expect(screen.getByTestId('order-detail-meta-emphasis').textContent).toBe('B');
  });
  it('(N6) lets the accessory wrap without adding a gap after the separator', () => {
    render(<OrderDetail {...base} meta={storeMeta} metaAccessory={badge} />);
    const classes = screen.getByTestId('order-detail-meta-row').dataset.class?.split(' ');
    expect(classes).toContain('flex-wrap');
    expect(classes?.some(name => name.startsWith('gap-'))).toBe(false);
  });
  it('places the accessory in the row and ends the meta text with a separator before it, as v2', () => {
    render(<OrderDetail {...base} meta={storeMeta} metaAccessory={badge} />);
    const row = within(screen.getByTestId('order-detail-meta-row'));
    expect(row.getByTestId('meta-badge').textContent).toBe('POS');
    expect(row.getByTestId('order-detail-meta').textContent).toBe(storeMetaText + ' · ');
  });
  it('ends the meta text with the locale separator before the accessory', () => {
    render(<I18nProvider locale="en" resources={{ en: { 'common.detail_separator': ' / ' } }}>
      <OrderDetail {...base} meta={['A', 'B']} metaAccessory={badge} />
    </I18nProvider>);
    expect(screen.getByTestId('order-detail-meta').textContent).toBe('A / B / ');
  });
  it('leaves plain meta text muted and unwrapped without an accessory', () => {
    render(<OrderDetail {...base} meta={['A']} />);
    expect(screen.queryByTestId('order-detail-meta-row')).toBeNull();
    expect(screen.getByTestId('order-detail-meta').dataset.class?.split(' ')).toContain('text-muted-foreground');
  });
  it('shows the accessory alone when all meta parts are empty', () => {
    render(<OrderDetail {...base} meta={['', { text: '' }]} metaAccessory={badge} />);
    expect(within(screen.getByTestId('order-detail-meta-row')).getByTestId('meta-badge').textContent).toBe('POS');
    expect(screen.queryByTestId('order-detail-meta')).toBeNull();
  });
  it('omits the meta row for a false accessory', () => {
    render(<OrderDetail {...base} meta={['A']} metaAccessory={false} />);
    expect(screen.queryByTestId('order-detail-meta-row')).toBeNull();
  });
  it('renders discount with coupon chip, shipping with method, and fees', () => {
    render(<OrderDetail {...base} {...extras} />);
    for (const t of ['Discount', '-$2.00', 'SAVE10, VIP', 'Shipping', '· Flat rate', '$5.00', 'Fees', '$1.50']) {
      expect(screen.getByText(t)).toBeDefined();
    }
  });
  it('hides discount, shipping and fees rows when omitted', () => {
    const { rerender } = render(<OrderDetail {...base} />);
    for (const t of ['Discount', 'Shipping', 'Fees']) {
      expect(screen.queryByText(t)).toBeNull();
    }
    rerender(<OrderDetail {...base} discount="" />);
    expect(screen.queryByText('Discount')).toBeNull();
  });
  it('renders tax lines under Tax', () => {
    render(<OrderDetail {...base} taxLines={taxLines} />);
    for (const t of ['US 10%', '$9.20', 'US AL 2%', '$2.02']) {
      expect(screen.getByText(t)).toBeDefined();
    }
    expect(screen.getByTestId('order-detail-tax-line-1').textContent).toContain('US AL 2%');
  });
  it('orders the totals as v2 does', () => {
    const text = render(<OrderDetail {...base} {...extras} taxLines={taxLines} />).container.textContent ?? '';
    const order = ['Subtotal', 'Discount', 'Shipping', 'Fees', 'Tax', 'US 10%'].map((label) => text.indexOf(label));
    order.push(text.indexOf('Total', order[5]));
    order.forEach((at, i) => expect(at).toBeGreaterThan(i === 0 ? -1 : order[i - 1]));
  });

  describe('totals ink (OD-TOTALS-TEXT-BASE)', () => {
    it('(TT1) draws muted labels and tabular foreground amounts at body size', () => {
      render(<OrderDetail {...base} {...extras} taxLines={taxLines} />);
      const totals = within(screen.getByTestId('order-detail-totals'));
      for (const label of ['Subtotal', 'Discount', 'Shipping', 'Fees', 'Tax']) {
        const classes = totals.getByText(label).dataset.class?.split(' ');
        expect(classes).toEqual(expect.arrayContaining(['text-base', 'text-muted-foreground']));
        expect(classes).not.toContain('text-sm');
      }
      for (const amount of ['20.00', '-$2.00', '$5.00', '$1.50', '2.00']) {
        const classes = totals.getByText(amount).dataset.class?.split(' ');
        expect(classes).toEqual(expect.arrayContaining(['text-base', 'tabular-nums', 'text-foreground']));
        expect(classes).not.toContain('text-sm');
      }
    });

    it('(TT2) draws the Total in semibold under a hairline', () => {
      render(<OrderDetail {...base} />);
      const row = within(screen.getByTestId('order-detail-totals')).getByTestId('order-detail-total');
      const rowClasses = row.dataset.class?.split(' ');
      expect(rowClasses).toEqual(expect.arrayContaining(['border-t', 'border-border', 'pt-2']));
      expect(rowClasses).not.toContain('mt-1');
      for (const text of ['Total', '22.00']) {
        const classes = within(row).getByText(text).dataset.class?.split(' ');
        expect(classes).toEqual(expect.arrayContaining(['text-base', 'font-semibold', 'text-foreground']));
        expect(classes).not.toContain('font-bold');
        expect(classes).not.toContain('text-sm');
      }
    });

    it('(TT3) spaces rows by 8 px and keeps tax lines small and indented', () => {
      render(<OrderDetail {...base} taxLines={taxLines} />);
      const classes = screen.getByTestId('order-detail-totals').dataset.class?.split(' ');
      expect(classes).toContain('gap-2');
      expect(classes).not.toContain('gap-1');
      const line = screen.getByTestId('order-detail-tax-line-0');
      expect(line.dataset.class?.split(' ')).toContain('pl-3');
      for (const text of [taxLines[0].label, taxLines[0].amount]) {
        expect(within(line).getByText(text).dataset.class?.split(' ')).toContain('text-xs');
      }
    });

    it("(TT4) the Discount and Shipping rows shrink their label side as v2's MoneyList", () => {
      render(<OrderDetail {...base} {...extras} />);
      for (const [id, label] of [
        ['order-detail-discount', 'Discount'],
        ['order-detail-shipping', 'Shipping'],
      ]) {
        const row = screen.getByTestId(id);
        expect(row.dataset.class?.split(' ')).toContain('gap-2');
        const text = within(row).getByText(label);
        expect(text.dataset.class?.split(' ')).toContain('shrink');
        expect(text.parentElement?.dataset.class?.split(' ')).toEqual(expect.arrayContaining(['min-w-0', 'flex-1']));
      }
      expect(screen.getByText('SAVE10, VIP').parentElement?.dataset.class?.split(' ')).toContain('shrink');
      expect(screen.getByText('· Flat rate').dataset.class?.split(' ')).toContain('shrink');
    });

    it('(TT5) draws the exemption block at text-xs', () => {
      const { rerender } = render(<OrderDetail {...base} taxExemptReason={{ text: 'Charity', certificateId: 'ST5-0042' }} />);
      const block = within(screen.getByTestId('order-detail-tax-exempt-reason'));
      for (const text of ['Exemption reason', 'Charity', 'Certificate', 'ST5-0042']) {
        const classes = block.getByText(text).dataset.class?.split(' ');
        expect(classes).toEqual(expect.arrayContaining(['text-xs', 'text-muted-foreground']));
      }
      rerender(<OrderDetail {...base} taxExemptReason={{ text: 'Charity', notSent: true }} />);
      expect(screen.getByText('Kept on this till; not sent to the store.').dataset.class?.split(' ')).toContain('text-xs');
    });
  });

  it('D1 shows the staff-only reason and certificate under Tax', () => {
    render(<OrderDetail {...base} taxExemptReason={{ text: 'Charity', certificateId: 'ST5-0042' }} />);
    expect(screen.getByTestId('order-detail-tax-exempt-reason').textContent).toBe('Exemption reasonCharityCertificateST5-0042');
  });
  it('D2 marks a reason kept on this till', () => {
    render(<OrderDetail {...base} taxExemptReason={{ text: 'Charity', notSent: true }} />);
    expect(screen.getByText('Kept on this till; not sent to the store.')).toBeDefined();
    expect(screen.queryByText('Certificate')).toBeNull();
  });
  it('D3 omits the exemption reason when not supplied', () => {
    render(<OrderDetail {...base} />);
    expect(screen.queryByTestId('order-detail-tax-exempt-reason')).toBeNull();
  });

  describe('released card payments', () => {
    const first = { id: 'b', amount: '$12.00', reference: 'PAY-7', name: 'Ana', time: 'Dec 2 at 14:30', reason: 'Reader offline' };
    const second = { id: 'a', amount: '$8.00', name: 'Sam', time: 'Dec 2 at 14:35', reason: 'Timed out' };
    const title = 'Released card payments';
    const warning = 'The till could not check this payment, and it is not part of what was paid.';
    const firstLine = `$12.00, released by Ana on Dec 2 at 14:30: Reader offline. ${warning}`;
    const secondLine = `$8.00, released by Sam on Dec 2 at 14:35: Timed out. ${warning}`;
    const reference = 'Payment reference: PAY-7';
    const noReference = 'It had no payment reference. Check the money with the card provider by hand.';

    it('R1 omits the block and heading for absent and empty lists', () => {
      const { rerender } = render(<OrderDetail {...base} />);
      expect(screen.queryByTestId('order-detail-released')).toBeNull();
      expect(screen.queryByText(title)).toBeNull();
      rerender(<OrderDetail {...base} releasedPayments={[]} />);
      expect(screen.queryByTestId('order-detail-released')).toBeNull();
      expect(screen.queryByText(title)).toBeNull();
    });

    it('R2 shows the release and its reference between payment and footer', () => {
      render(<OrderDetail {...base} paymentSlot={<Text>Paid</Text>} releasedPayments={[first]} footerSlot={<Text>Note</Text>} />);
      const block = screen.getByTestId('order-detail-released');
      expect(block.previousElementSibling?.textContent).toBe('Paid');
      expect(block.nextElementSibling?.textContent).toBe('Note');
      expect(block.dataset.class).toBe('-mx-4 border-t border-border px-4 pt-3');
      expect(block.textContent).toBe(title + firstLine + reference);
      expect(within(block).getByText(title).dataset.class).toBe('text-base font-semibold text-foreground');
      const entry = within(block).getByTestId('order-detail-released-b');
      expect(within(entry).getByText(firstLine).dataset.class).toBe('text-sm text-foreground');
      const ref = within(entry).getByTestId('order-detail-released-reference-b');
      expect(ref.textContent).toBe(reference);
      expect(ref.dataset.class).toBe('text-sm text-muted-foreground');
      expect(screen.queryByText(noReference)).toBeNull();
    });

    it.each([second, { ...second, reference: '  \t ' }])('R3 shows the manual check for a missing or blank reference (%#)', (payment) => {
      render(<OrderDetail {...base} releasedPayments={[payment]} />);
      const entry = screen.getByTestId('order-detail-released-a');
      expect(entry.textContent).toBe(secondLine + noReference);
      const check = within(entry).getByTestId('order-detail-released-no-reference-a');
      expect(check.textContent).toBe(noReference);
      expect(check.dataset.class).toBe('text-sm text-foreground');
      expect(screen.queryByTestId('order-detail-released-reference-a')).toBeNull();
    });

    it('R4 keeps both entries in host order with their own second lines without a payment slot', () => {
      render(<OrderDetail {...base} releasedPayments={[first, second]} footerSlot={<Text>Note</Text>} />);
      const block = screen.getByTestId('order-detail-released');
      expect(block.previousElementSibling).toBe(screen.getByTestId('order-detail-totals'));
      expect(block.nextElementSibling?.textContent).toBe('Note');
      expect(block.textContent).toBe(title + firstLine + reference + secondLine + noReference);
      expect(within(block).getByTestId('order-detail-released-b').textContent).toBe(firstLine + reference);
      expect(within(block).getByTestId('order-detail-released-a').textContent).toBe(secondLine + noReference);
    });

    it('R5 leaves all host totals and refund parts unchanged', () => {
      const props = { ...base, ...extras, taxLines, refundParts: [{ label: 'Refund owed to Card', amount: '$4.00' }] };
      const { rerender } = render(<OrderDetail {...props} />);
      const before = screen.getByTestId('order-detail-totals').textContent;
      rerender(<OrderDetail {...props} releasedPayments={[first, second]} />);
      const totals = screen.getByTestId('order-detail-totals');
      expect(totals.textContent).toBe(before);
      for (const amount of [base.subtotal, base.tax, base.total, '$4.00']) {
        expect(within(totals).getByText(amount)).toBeDefined();
      }
    });
  });

  it('draws no actions row when no action is passed', () => {
    render(<OrderDetail {...base} footerSlot={<Text>Note</Text>} />);
    expect(screen.queryByTestId('order-detail-actions')).toBeNull();
  });
  it('keeps the footer mounted while onRefund comes and goes', () => {
    let mounts = 0;
    function Probe() {
      useEffect(() => { mounts += 1; }, []);
      return <Text testID="footer-probe">Footer</Text>;
    }
    const { rerender } = render(<OrderDetail {...base} footerSlot={<Probe />} />);
    const footer = screen.getByTestId('footer-probe');
    expect(screen.queryByTestId('order-detail-actions')).toBeNull();

    rerender(<OrderDetail {...base} footerSlot={<Probe />} onRefund={vi.fn()} />);
    expect(screen.getByTestId('footer-probe')).toBe(footer);
    expect(mounts).toBe(1);
    expect(screen.getByTestId('order-detail-actions')).toBeDefined();
    expect(screen.getByTestId('order-detail-refund')).toBeDefined();

    rerender(<OrderDetail {...base} footerSlot={<Probe />} />);
    expect(screen.getByTestId('footer-probe')).toBe(footer);
    expect(mounts).toBe(1);
    expect(screen.queryByTestId('order-detail-actions')).toBeNull();
  });
  it('keeps the payment slot mounted when Sync arrives', () => {
    let mounts = 0;
    function Probe() {
      useEffect(() => { mounts += 1; }, []);
      return <Text testID="payment-probe">Payment</Text>;
    }
    const { rerender } = render(<OrderDetail {...base} paymentSlot={<Probe />} />);
    const payment = screen.getByTestId('payment-probe');
    rerender(<OrderDetail {...base} paymentSlot={<Probe />} onSync={vi.fn()} />);
    expect(screen.getByTestId('payment-probe')).toBe(payment);
    expect(mounts).toBe(1);
  });
  it.each([
    ['onDelete', 'order-detail-delete'],
    ['onRefund', 'order-detail-refund'],
    ['onSync', 'order-detail-sync'],
    ['onReceipt', 'order-detail-receipt'],
    ['onReopen', 'order-detail-reopen'],
  ])('keeps the footer and payment slots mounted while %s comes and goes', (prop, buttonId) => {
    let footerMounts = 0;
    let paymentMounts = 0;
    function FooterProbe() {
      useEffect(() => { footerMounts += 1; }, []);
      return <Text testID="footer-probe">Footer</Text>;
    }
    function PaymentProbe() {
      useEffect(() => { paymentMounts += 1; }, []);
      return <Text testID="payment-probe">Payment</Text>;
    }
    const slots = { footerSlot: <FooterProbe />, paymentSlot: <PaymentProbe /> };
    const { rerender } = render(<OrderDetail {...base} {...slots} />);
    const footer = screen.getByTestId('footer-probe');
    const payment = screen.getByTestId('payment-probe');
    expect(screen.queryByTestId('order-detail-actions')).toBeNull();

    rerender(<OrderDetail {...base} {...slots} {...{ [prop]: vi.fn() }} />);
    expect(screen.getByTestId('footer-probe')).toBe(footer);
    expect(screen.getByTestId('payment-probe')).toBe(payment);
    expect(footerMounts).toBe(1);
    expect(paymentMounts).toBe(1);
    expect(screen.getByTestId('order-detail-actions')).toBeDefined();
    expect(screen.getByTestId(buttonId)).toBeDefined();

    rerender(<OrderDetail {...base} {...slots} />);
    expect(screen.getByTestId('footer-probe')).toBe(footer);
    expect(screen.getByTestId('payment-probe')).toBe(payment);
    expect(footerMounts).toBe(1);
    expect(paymentMounts).toBe(1);
    expect(screen.queryByTestId('order-detail-actions')).toBeNull();
  });
  it('each action button shows only when its callback is passed and calls it', () => {
    const actions = { onReceipt: 'order-detail-receipt', onSync: 'order-detail-sync', onReopen: 'order-detail-reopen' };
    for (const [prop, id] of Object.entries(actions)) {
      const fn = vi.fn();
      render(<OrderDetail {...base} {...{ [prop]: fn }} />);
      expect(screen.getByTestId('order-detail-actions')).toBeDefined();
      for (const other of Object.values(actions)) {
        if (other !== id) expect(screen.queryByTestId(other)).toBeNull();
      }
      fireEvent.click(screen.getByTestId(id));
      expect(fn).toHaveBeenCalledTimes(1);
      cleanup();
    }
  });
  it('hides Delete and Refund when only Sync is passed', () => {
    render(<OrderDetail {...base} onSync={vi.fn()} />);
    expect(screen.queryByTestId('order-detail-delete')).toBeNull();
    expect(screen.queryByTestId('order-detail-refund')).toBeNull();
  });
  it('draws the actions row with only Refund and calls it on press', () => {
    const onRefund = vi.fn();
    render(<OrderDetail {...base} onRefund={onRefund} />);
    expect(screen.getByTestId('order-detail-actions')).toBeDefined();
    fireEvent.click(screen.getByTestId('order-detail-refund'));
    expect(onRefund).toHaveBeenCalledTimes(1);
  });
  it('Delete asks first and calls onDelete only on confirm', () => {
    const onDelete = vi.fn();
    render(<><OrderDetail {...base} onDelete={onDelete} /><PortalHost /></>);
    fireEvent.click(screen.getByTestId('order-detail-delete'));
    expect(onDelete).not.toHaveBeenCalled();
    expect(screen.getByText('Delete order #1042')).toBeDefined();
    fireEvent.click(screen.getByTestId('order-detail-delete-dialog-cancel'));
    expect(onDelete).not.toHaveBeenCalled();
    expect(screen.queryByText('Delete order #1042')).toBeNull();
    fireEvent.click(screen.getByTestId('order-detail-delete'));
    fireEvent.click(screen.getByTestId('order-detail-delete-dialog-confirm'));
    expect(onDelete).toHaveBeenCalledTimes(1);
  });
  it('draws Delete before Refund with only those actions passed', () => {
    render(<OrderDetail {...base} onDelete={vi.fn()} onRefund={vi.fn()} />);
    expect(screen.getByTestId('order-detail-actions')).toBeDefined();
    expect(screen.getByTestId('order-detail-delete').compareDocumentPosition(
      screen.getByTestId('order-detail-refund'),
    ) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
  it('reopenDisabled disables Re-open', () => {
    const onReopen = vi.fn();
    render(<OrderDetail {...base} onReopen={onReopen} reopenDisabled />);
    const reopen = screen.getByTestId('order-detail-reopen');
    expect(reopen.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(reopen);
    expect(onReopen).not.toHaveBeenCalled();
  });
  it('(OD1) onClose draws Close in the right-hand group before Receipt and Re-open, labelled Close, and calls it on press', () => {
    const onClose = vi.fn();
    const onReceipt = vi.fn();
    const onReopen = vi.fn();
    render(<OrderDetail {...base} onSync={vi.fn()} onClose={onClose} onReceipt={onReceipt} onReopen={onReopen} />);
    const sync = screen.getByTestId('order-detail-sync');
    const close = screen.getByTestId('order-detail-close');
    const receipt = screen.getByTestId('order-detail-receipt');
    const reopen = screen.getByTestId('order-detail-reopen');
    expect(sync.compareDocumentPosition(close) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(close.compareDocumentPosition(receipt) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(receipt.compareDocumentPosition(reopen) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(close.parentElement).toBe(receipt.parentElement);
    expect(close.parentElement).not.toBe(sync.parentElement);
    expect(within(close).getByText('Close')).toBeDefined();
    fireEvent.click(close);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onReceipt).not.toHaveBeenCalled();
    expect(onReopen).not.toHaveBeenCalled();
  });
  it('(OD2) onClose alone draws the actions row', () => {
    render(<OrderDetail {...base} onClose={vi.fn()} />);
    expect(screen.getByTestId('order-detail-actions')).toBeDefined();
    expect(screen.getByTestId('order-detail-close')).toBeDefined();
  });
  it('(OD3) syncDisabled disables Sync', () => {
    const onSync = vi.fn();
    const { rerender } = render(<OrderDetail {...base} onSync={onSync} syncDisabled />);
    const sync = screen.getByTestId('order-detail-sync');
    expect(sync.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(sync);
    expect(onSync).not.toHaveBeenCalled();
    rerender(<OrderDetail {...base} onSync={onSync} />);
    const enabledSync = screen.getByTestId('order-detail-sync');
    expect(enabledSync.getAttribute('aria-disabled')).not.toBe('true');
    fireEvent.click(enabledSync);
    expect(onSync).toHaveBeenCalledTimes(1);
  });
  it('(OD4) a host that passes neither prop renders the row as before', () => {
    render(<OrderDetail {...base} onDelete={vi.fn()} onRefund={vi.fn()} onSync={vi.fn()} onReceipt={vi.fn()} onReopen={vi.fn()} />);
    const actions = screen.getByTestId('order-detail-actions').querySelectorAll('[data-testid^="order-detail-"]');
    expect(Array.from(actions, (action) => action.getAttribute('data-testid'))).toEqual([
      'order-detail-delete', 'order-detail-refund', 'order-detail-sync', 'order-detail-receipt', 'order-detail-reopen',
    ]);
    expect(screen.getByTestId('order-detail-sync').getAttribute('aria-disabled')).not.toBe('true');
  });

  const invoice = <Button testID="host-invoice" onPress={vi.fn()}><UIText>Invoice</UIText></Button>;

  it("(OD5) actions alone draws the actions row with the host's button, which calls its own handler", () => {
    const onInvoice = vi.fn();
    render(<OrderDetail {...base} actions={<Button testID="host-invoice" onPress={onInvoice}><UIText>Invoice</UIText></Button>} />);
    const row = screen.getByTestId('order-detail-actions');
    fireEvent.click(within(row).getByTestId('host-invoice'));
    expect(onInvoice).toHaveBeenCalledTimes(1);
  });

  it('(OD6) actions sit in the right-hand group after Receipt and before Re-open', () => {
    render(<OrderDetail {...base} onSync={vi.fn()} onClose={vi.fn()} onReceipt={vi.fn()} onReopen={vi.fn()} actions={invoice} />);
    const close = screen.getByTestId('order-detail-close');
    const receipt = screen.getByTestId('order-detail-receipt');
    const host = screen.getByTestId('host-invoice');
    const reopen = screen.getByTestId('order-detail-reopen');
    expect(host.parentElement).toBe(receipt.parentElement);
    expect(host.parentElement).not.toBe(screen.getByTestId('order-detail-sync').parentElement);
    expect(close.compareDocumentPosition(receipt) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(receipt.compareDocumentPosition(host) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(host.compareDocumentPosition(reopen) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it.each([false, null, undefined, 0, '', true])('(OD7) a falsy or true actions draws no row: %s', (value) => {
    render(<OrderDetail {...base} actions={value} />);
    expect(screen.queryByTestId('order-detail-actions')).toBeNull();
  });

  it('(OD8) keeps the footer and payment slots mounted while actions comes and goes', () => {
    let footerMounts = 0;
    let paymentMounts = 0;
    function FooterProbe() {
      useEffect(() => { footerMounts += 1; }, []);
      return <Text testID="footer-probe">Footer</Text>;
    }
    function PaymentProbe() {
      useEffect(() => { paymentMounts += 1; }, []);
      return <Text testID="payment-probe">Payment</Text>;
    }
    const slots = { footerSlot: <FooterProbe />, paymentSlot: <PaymentProbe /> };
    const { rerender } = render(<OrderDetail {...base} {...slots} />);
    const footer = screen.getByTestId('footer-probe');
    const payment = screen.getByTestId('payment-probe');
    expect(screen.queryByTestId('order-detail-actions')).toBeNull();

    rerender(<OrderDetail {...base} {...slots} actions={invoice} />);
    expect(screen.getByTestId('footer-probe')).toBe(footer);
    expect(screen.getByTestId('payment-probe')).toBe(payment);
    expect(footerMounts).toBe(1);
    expect(paymentMounts).toBe(1);
    expect(screen.getByTestId('order-detail-actions')).toBeDefined();
    expect(screen.getByTestId('host-invoice')).toBeDefined();

    rerender(<OrderDetail {...base} {...slots} />);
    expect(screen.getByTestId('footer-probe')).toBe(footer);
    expect(screen.getByTestId('payment-probe')).toBe(payment);
    expect(footerMounts).toBe(1);
    expect(paymentMounts).toBe(1);
    expect(screen.queryByTestId('order-detail-actions')).toBeNull();
  });

  it('(OD9) with actions and every built-in action, the row keeps the built-in order', () => {
    render(<OrderDetail {...base} onDelete={vi.fn()} onRefund={vi.fn()} onSync={vi.fn()}
      onClose={vi.fn()} onReceipt={vi.fn()} onReopen={vi.fn()} actions={invoice} />);
    const actions = screen.getByTestId('order-detail-actions').querySelectorAll('[data-testid]');
    expect(Array.from(actions, (action) => action.getAttribute('data-testid'))).toEqual([
      'order-detail-delete', 'order-detail-refund', 'order-detail-sync', 'order-detail-close',
      'order-detail-receipt', 'host-invoice', 'order-detail-reopen',
    ]);
  });
});
