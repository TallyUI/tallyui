import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { formatMoney, MoneyFormatProvider } from '@tallyui/core';
import { PortalHost } from '@tallyui/primitives';
import { csvFromCells, salesFigures, type PosRefund, type ReportOrder, type ReportRefund, type ReportTable, type SalesFigures } from '@tallyui/pos';
import { SalesCardPanel, SalesCards, type SalesCardPanelProps, type SalesPanelId } from '../reports';
import { ScaleProvider } from '../scale/scale-provider';

vi.mock('react-native', async (importOriginal) => {
  const rn = await importOriginal<typeof import('react-native')>();
  return { ...rn, View: (props: React.ComponentProps<typeof rn.View>) => <rn.View {...props}
    {...(props.testID?.startsWith('orders-panel-row-') && { dataSet: { class: props.className ?? '' } })} />,
  // react-native-web atomizes className, so copy a Text's className to data-class for the alignment checks.
  Text: (props: React.ComponentProps<typeof rn.Text>) => <rn.Text {...props} {...{ dataSet: { class: props.className ?? '' } }} /> };
});

const day = { from: '2026-11-11', to: '2026-11-11' };
const drinks = { id: 'drinks', name: 'Drinks' };
const acme = { id: 'acme', name: 'Acme' };
const beta = { id: 'beta', name: 'Beta' };
const order = (id: string, totalMinor: number, overrides: Partial<ReportOrder> = {}): ReportOrder => ({
  id, at: '2026-11-11T09:00:00Z', totalMinor, taxMinor: 0, discountMinor: 0, payments: [], taxes: [], refunds: [],
  lines: [{ key: `p-${id}`, name: 'Coffee', quantity: 1, netMinor: totalMinor, taxMinor: 0 }], ...overrides,
});
const figuresOf = (orders: ReportOrder[]) => salesFigures({ orders, range: day, timezone: 'UTC' });
const payments = figuresOf([order('a', 1500, { taxMinor: 300, payments: [{ method: 'cash', amountMinor: 1500 }] }), order('b', 1000)]);
// One costed line (Coffee) and one with no cost (Scone, no category).
const costed = figuresOf([order('a', 2500, { lines: [
  { key: 'coffee', name: 'Coffee', quantity: 1, netMinor: 1500, taxMinor: 0, costMinor: 500, category: drinks },
  { key: 'scone', name: 'Scone', quantity: 1, netMinor: 1000, taxMinor: 0, costMinor: null },
] })]);
const branded = figuresOf([order('a', 9000, { lines: [
  { key: 'l1', name: 'Widget', quantity: 2, netMinor: 2000, taxMinor: 0, costMinor: 1200, brand: acme },
  { key: 'l2', name: 'Gadget', quantity: 1, netMinor: 1000, taxMinor: 0, costMinor: null, brand: acme },
  { key: 'l3', name: 'Bolt', quantity: 1, netMinor: 1000, taxMinor: 0, costMinor: 400, brand: beta },
  { key: 'l4', name: 'Loose', quantity: 1, netMinor: 5000, taxMinor: 0, costMinor: 1000 },
] })]);
const money = (minor: number) => formatMoney({ amount: minor, currency: 'EUR' });
const text = (testID: string) => screen.getByTestId(testID).textContent;
const classes = (el: Element) => el.getAttribute('data-class')?.split(' ') ?? [];
const cells = (testID: string) => Array.from(screen.getByTestId(testID).children, (cell) => cell.textContent);
const head = () => Array.from(screen.getByTestId('detail-panel-table').querySelectorAll('[role="columnheader"]'), (cell) => cell.textContent);
/** Whether each cell's text carries text-right: the head's cells, or a row's by testID. */
const rightAligned = (testID?: string) => Array.from(testID ? screen.getByTestId(testID).children
  : screen.getByTestId('detail-panel-table').querySelectorAll('[role="columnheader"]'),
(cell) => (cell.querySelector('[data-class]')?.getAttribute('data-class') ?? '').split(/\s+/).includes('text-right'));

function setup(card: SalesPanelId | null, figures: SalesFigures, props: Partial<SalesCardPanelProps> = {}) {
  const onClose = vi.fn();
  const onExportCsv = vi.fn();
  const { rerender } = render(
    <SalesCardPanel card={card} figures={figures} currency="EUR" scope="Today · Front" onClose={onClose} onExportCsv={onExportCsv} {...props} />,
    { wrapper: ({ children }) => <>{children}<PortalHost /></> },
  );
  return { onClose, onExportCsv, rerender };
}

afterEach(cleanup);

describe('SalesCardPanel', () => {
  it('cashiers panel names each cashier through cashierName, with orders, average order and amount, and a total row', () => {
    const figures = figuresOf([order('a', 1000, { cashierId: 'u1' }), order('b', 2001, { cashierId: 'u1' }), order('c', 500)]);
    setup('cashiers', figures, { cashierName: (id) => (id === 'u1' ? 'Aroha' : undefined) });
    expect(head()).toEqual(['Cashier', 'Orders', 'Avg order', 'Amount']);
    expect(screen.getByText('Sales by cashier')).toBeTruthy();
    expect(cells('detail-panel-row-0')).toEqual(['Aroha', '2', money(1501), money(3001)]);
    expect(cells('detail-panel-row-1')).toEqual(['Unknown', '1', money(500), money(500)]);
    expect(cells('detail-panel-total')).toEqual(['Total', '3', money(1167), money(3501)]);
  });

  it('cashiers panel reads Unknown for an order with no cashier even when cashierName names everything', () => {
    setup('cashiers', figuresOf([order('a', 500)]), { cashierName: () => 'X' });
    expect(cells('detail-panel-row-0')[0]).toBe('Unknown');
  });

  it('an id cashierName cannot name reads Unknown, and Export CSV names the file sales-cashiers', () => {
    const figures = figuresOf([order('x', 700, { cashierId: 'u9' })]);
    const { onExportCsv } = setup('cashiers', figures, { cashierName: () => undefined });
    expect(cells('detail-panel-row-0')[0]).toBe('Unknown');
    fireEvent.click(screen.getByTestId('detail-panel-export'));
    expect(onExportCsv).toHaveBeenCalledWith(csvFromCells([
      ['Cashier', 'Orders', 'Avg order', 'Amount'], ['Unknown', '1', money(700), money(700)], ['Total', '1', money(700), money(700)],
    ]), 'sales-cashiers-2026-11-11-2026-11-11.csv');
  });

  it('where-sold panel lists In store and Online with orders, amount and share, and a total row', () => {
    const figures = figuresOf([order('a', 3000, { inStore: true }), order('b', 1000, { inStore: true }), order('c', 1000)]);
    setup('where-sold', figures);
    expect(screen.getByText('Channels')).toBeTruthy();
    expect(head()).toEqual(['Channel', 'Orders', 'Amount', 'Share']);
    expect(cells('detail-panel-row-0')).toEqual(['In store', '2', money(4000), '80.0%']);
    expect(cells('detail-panel-row-1')).toEqual(['Online', '1', money(1000), '20.0%']);
    expect(cells('detail-panel-total')).toEqual(['Total', '3', money(5000), '100.0%']);
  });

  it('where-sold panel with no sales has no rows and a blank total share', () => {
    setup('where-sold', figuresOf([]));
    expect(screen.queryByTestId('detail-panel-row-0')).toBeNull();
    expect(cells('detail-panel-total')).toEqual(['Total', '0', money(0), '']);
  });

  it('where-sold panel exports as sales-channels', () => {
    const { onExportCsv } = setup('where-sold', figuresOf([order('a', 500, { inStore: true })]));
    fireEvent.click(screen.getByTestId('detail-panel-export'));
    expect(onExportCsv).toHaveBeenCalledWith(csvFromCells([
      ['Channel', 'Orders', 'Amount', 'Share'], ['In store', '1', money(500), '100.0%'], ['Total', '1', money(500), '100.0%'],
    ]), 'sales-channels-2026-11-11-2026-11-11.csv');
  });

  it('payments panel lists every method with orders, amount and share, and a total row', () => {
    setup('payments', payments);
    expect(screen.getByText('Sales by payment method')).toBeTruthy();
    expect(text('detail-panel-scope')).toBe('Today · Front');
    expect(head()).toEqual(['Method', 'Orders', 'Amount', 'Share']);
    expect(cells('detail-panel-row-0')).toEqual(['cash', '1', money(1500), '60.0%']);
    expect(cells('detail-panel-row-1')).toEqual(['Unknown', '1', money(1000), '40.0%']);
    expect(cells('detail-panel-total')).toEqual(['Total', '2', money(2500), '']);
    expect(text('detail-panel-status')).toBe(`2 orders · ${money(2500)}`);
  });

  it('products panel adds Cost, Profit and Margin % and names missing costs in the footer', () => {
    setup('products', costed);
    expect(screen.getByText('Top products')).toBeTruthy();
    expect(head()).toEqual(['Product', 'Qty', 'Amount', 'Cost', 'Profit', 'Margin %']);
    expect(cells('detail-panel-row-0')).toEqual(['Coffee', '1', money(1500), money(500), money(1000), '66.7%']);
    expect(cells('detail-panel-row-1')).toEqual(['Scone', '1', money(1000), '—', '—', '—']);
    expect(cells('detail-panel-total')).toEqual(['All products', '2', money(2500), money(500), money(1000), '66.7%']);
    expect(text('detail-panel-status')).toBe(`1 order · ${money(2500)} · cost missing on 1 of 2 items`);
  });

  it('categories panel puts Share after the margin columns and names the uncategorised row', () => {
    setup('categories', costed);
    expect(screen.getByText('Sales by category')).toBeTruthy();
    expect(head()).toEqual(['Category', 'Qty', 'Amount', 'Cost', 'Profit', 'Margin %', 'Share']);
    expect(cells('detail-panel-row-0')).toEqual(['Drinks', '1', money(1500), money(500), money(1000), '66.7%', '60.0%']);
    expect(cells('detail-panel-row-1')).toEqual(['Uncategorised', '1', money(1000), '—', '—', '—', '40.0%']);
    expect(cells('detail-panel-total')).toEqual(['Total', '2', money(2500), money(500), money(1000), '66.7%', '']);
  });

  it('brands panel lists each brand with its margin and share, and totals the branded lines only', () => {
    setup('brands', branded);
    expect(screen.getByText('Sales by brand')).toBeTruthy();
    expect(head()).toEqual(['Brand', 'Qty', 'Amount', 'Cost', 'Profit', 'Margin %', 'Share']);
    expect(cells('detail-panel-row-0')).toEqual(['Acme', '3', money(3000), money(1200), money(800), '40.0%', '75.0%']);
    expect(cells('detail-panel-row-1')).toEqual(['Beta', '1', money(1000), money(400), money(600), '60.0%', '25.0%']);
    expect(cells('detail-panel-total')).toEqual(['Total', '4', money(4000), money(1600), money(1400), '46.7%', '']);
    expect(text('detail-panel-status')).toContain('cost missing on 1 of 4 items');
    expect(screen.queryByTestId('detail-panel-empty')).toBeNull();
  });

  it('brands panel totals margin over a costed row and a fully uncosted row', () => {
    setup('brands', figuresOf([order('a', 4000, { lines: [
      { key: 'l1', name: 'Widget', quantity: 1, netMinor: 1000, taxMinor: 0, costMinor: 600, brand: acme },
      { key: 'l2', name: 'Bolt', quantity: 2, netMinor: 3000, taxMinor: 0, costMinor: null, brand: beta },
    ] })]));
    expect(cells('detail-panel-row-0')).toEqual(['Beta', '2', money(3000), '—', '—', '—', '75.0%']);
    expect(cells('detail-panel-row-1')).toEqual(['Acme', '1', money(1000), money(600), money(400), '40.0%', '25.0%']);
    expect(cells('detail-panel-total')).toEqual(['Total', '3', money(4000), money(600), money(400), '40.0%', '']);
    expect(text('detail-panel-status')).toContain('cost missing on 2 of 3 items');
  });

  it('brands panel with no costed brand line shows unknown cost, profit and margin in the total', () => {
    setup('brands', figuresOf([order('a', 700, { lines: [
      { key: 'l1', name: 'Widget', quantity: 1, netMinor: 700, taxMinor: 0, costMinor: null, brand: acme },
    ] })]));
    expect(cells('detail-panel-total')).toEqual(['Total', '1', money(700), '—', '—', '—', '']);
  });

  it('brands panel with no branded lines says so', () => {
    setup('brands', figuresOf([order('a', 500)]));
    expect(text('detail-panel-empty')).toBe('No brands on these products');
  });

  it("categories Share is of the categories' net, not of gross, so a taxed period still adds to 100%", () => {
    setup('categories', figuresOf([order('t', 2300, { taxMinor: 300, lines: [
      { key: 'coffee', name: 'Coffee', quantity: 1, netMinor: 1200, taxMinor: 180, costMinor: 400, category: drinks },
      { key: 'scone', name: 'Scone', quantity: 1, netMinor: 800, taxMinor: 120, costMinor: null },
    ] })]));
    expect(cells('detail-panel-row-0').at(-1)).toBe('60.0%');
    expect(cells('detail-panel-row-1').at(-1)).toBe('40.0%');
  });

  it('categories Share is blank, not NaN, when the categories net to zero', () => {
    setup('categories', figuresOf([order('z', 0, { lines: [
      { key: 'free', name: 'Sample', quantity: 1, netMinor: 0, taxMinor: 0, costMinor: null, category: drinks },
    ] })]));
    const row = screen.getByTestId('detail-panel-row-0');
    expect(row.lastElementChild?.textContent).toBe('');
  });

  it('taxes panel shows Net and Gross as — when a rate\'s net is unknown', () => {
    setup('taxes', figuresOf([
      order('a', 1150, { taxMinor: 150, taxes: [{ ratePpm: 150_000, label: 'GST', taxMinor: 150, netMinor: 1000 }] }),
      order('b', 550, { taxMinor: 50, taxes: [{ ratePpm: 100_000, label: '', taxMinor: 50, netMinor: null }] }),
    ]));
    expect(screen.getByText('Taxes collected')).toBeTruthy();
    expect(head()).toEqual(['Rate', 'Net', 'Tax', 'Gross']);
    expect(cells('detail-panel-row-0')).toEqual(['GST', money(1000), money(150), money(1150)]);
    expect(cells('detail-panel-row-1')).toEqual(['Tax', '—', money(50), '—']);
    expect(cells('detail-panel-total')).toEqual(['Total', money(1500), money(200), money(1700)]);
  });

  it('Export CSV hands over the shown rows and v2\'s file name, and is absent without onExportCsv', () => {
    const { onExportCsv } = setup('payments', payments);
    fireEvent.click(screen.getByTestId('detail-panel-export'));
    expect(onExportCsv).toHaveBeenCalledWith(csvFromCells([
      ['Method', 'Orders', 'Amount', 'Share'], ['cash', '1', money(1500), '60.0%'], ['Unknown', '1', money(1000), '40.0%'],
      ['Total', '2', money(2500), ''],
    ]), 'sales-payments-2026-11-11-2026-11-11.csv');
    cleanup();
    setup('payments', payments, { onExportCsv: undefined });
    expect(screen.queryByTestId('detail-panel-export')).toBeNull();
  });

  it('Close calls onClose; a null card renders no panel', () => {
    const { onClose } = setup('taxes', payments);
    fireEvent.click(screen.getByTestId('detail-panel-close'));
    expect(onClose).toHaveBeenCalledTimes(1);
    cleanup();
    setup(null, payments);
    expect(screen.queryByTestId('detail-panel')).toBeNull();
  });
});

describe('SalesCards heads', () => {
  it('cards show a chevron only when onOpenCard is given', () => {
    const onOpenCard = vi.fn();
    render(<SalesCards figures={payments} currency="EUR" onOpenCard={onOpenCard} />);
    expect(screen.getByTestId('card-payments-chevron')).toBeTruthy();
    fireEvent.click(screen.getByTestId('card-payments-open'));
    expect(onOpenCard).toHaveBeenCalledWith('payments');
    cleanup();
    render(<SalesCards figures={payments} currency="EUR" />);
    expect(screen.queryByTestId('card-payments-chevron')).toBeNull();
    expect(screen.queryByTestId('card-payments-open')).toBeNull();
  });

  it("the card chevron is v2's default icon, 4.5 spacing units (18 Regular, 22.5 Spacious)", () => {
    for (const [scale, width] of [[undefined, '18'], ['spacious', '22.5']] as const) {
      const cards = <SalesCards figures={payments} currency="EUR" onOpenCard={vi.fn()} />;
      render(scale ? <ScaleProvider scale={scale}>{cards}</ScaleProvider> : cards);
      expect(screen.getByTestId('card-payments-chevron').getAttribute('width')).toBe(width);
      cleanup();
    }
  });
});

describe('SalesCards legends', () => {
  it('folds the rows past the legend limit into one Other row with their total', () => {
    const methods = ['cash', 'card', 'm3', 'm4', 'm5', 'm6', 'm7'];
    // Rows sort by amount, so the 200 and 100 payments (m6, m7) fold into Other: 300.
    const orders = methods.map((method, i) => order(`o${i}`, 700 - i * 100, { payments: [{ method, amountMinor: 700 - i * 100 }] }));
    render(<SalesCards figures={figuresOf(orders)} currency="EUR" />);
    // The 300 head row also shows money(300), so read the Other row's own text.
    const row = within(screen.getByTestId('card-payments')).getByText('Other').parentElement;
    expect(row?.textContent).toContain(money(300));
  });

  it('joins each top product share and sold count with the catalogue separator', () => {
    render(<SalesCards figures={costed} currency="EUR" />);
    const products = within(screen.getByTestId('card-products'));
    expect(products.getByText('60.0% · 1 sold')).toBeTruthy();
    expect(products.getByText('40.0% · 1 sold')).toBeTruthy();
  });
});

// ADR-094, front desk 22 Nov Q3: a 10.02 sale at 10% taken as 10.00 in cash. Rounding is in gross, in no rate's net or tax.
const rounded = figuresOf([order('r', 1000, { taxMinor: 91, roundingMinor: -2,
  lines: [{ key: 'p-r', name: 'Coffee', quantity: 1, netMinor: 911, taxMinor: 91 }],
  taxes: [{ ratePpm: 100_000, label: 'GST', taxMinor: 91, netMinor: 911 }] })]);

describe('SalesCardPanel printing', () => {
  it('REPORTS-ACTION-TEXT-SIZE: the footer button labels are text-base (14 px), as v2', () => {
    setup('payments', payments, { onPrint: vi.fn() });
    for (const [id, label] of [
      ['detail-panel-close', 'Close'],
      ['detail-panel-export', 'Export CSV'],
      ['detail-panel-print', 'Print report'],
    ] as const) {
      const el = within(screen.getByTestId(id)).getByText(label, { exact: true });
      expect(classes(el)).toContain('text-base');
      expect(classes(el)).not.toContain('text-sm');
    }
  });

  it('has no Print button without onPrint', () => {
    setup('payments', payments);
    expect(screen.queryByTestId('detail-panel-print')).toBeNull();
  });

  it.each([['payments', payments], ['taxes', rounded]] as const)('prints the same head, rows and total as the %s CSV', async (card, figures) => {
    const onPrint = vi.fn<(table: ReportTable) => void>();
    const { onExportCsv } = setup(card, figures, { onPrint });
    fireEvent.click(screen.getByTestId('detail-panel-export'));
    await act(async () => { fireEvent.click(screen.getByTestId('detail-panel-print')); });
    const [table] = onPrint.mock.calls[0];
    expect(table.rows).toHaveLength(2);
    expect(csvFromCells([table.head, ...table.rows.map((row) => row.cells), table.total])).toBe(onExportCsv.mock.calls[0][0]);
  });

  it.each([['GBP', 10, 25], ['JPY', 1000, 2500]] as const)('prints raw %s money in major units with right-aligned money columns', async (currency, amount, total) => {
    const onPrint = vi.fn<(table: ReportTable) => void>();
    setup('payments', payments, { currency, onPrint });
    await act(async () => { fireEvent.click(screen.getByTestId('detail-panel-print')); });
    const [table] = onPrint.mock.calls[0];
    expect(table.keys).toEqual(['method', 'orders', 'amount', 'share']);
    expect(table.types).toEqual(['text', 'number', 'money', 'number']);
    expect(table.align).toEqual(['left', 'right', 'right', 'right']);
    expect(table.rows[1]).toEqual({ key: 'unknown', cells: ['Unknown', '1', formatMoney({ amount: 1000, currency }), '40.0%'], raw: ['Unknown', 1, amount, 40] });
    expect(table.totalRaw).toEqual(['Total', 2, total, '']);
  });

  it.each([
    ['cashiers', payments, ['cashier', 'orders', 'avg_order', 'amount'], ['text', 'number', 'money', 'money'],
      '', ['Unknown', 2, 12.5, 25], ['Total', 2, 12.5, 25]],
    ['where-sold', payments, ['channel', 'orders', 'amount', 'share'], ['text', 'number', 'money', 'number'],
      'online', ['Online', 2, 25, 100], ['Total', 2, 25, 100]],
    ['categories', costed, ['category', 'qty', 'amount', 'cost', 'profit', 'margin', 'share'], ['text', 'number', 'money', 'money', 'money', 'number', 'number'],
      'drinks', ['Drinks', 1, 15, 5, 10, (10 / 15) * 100, 60], ['Total', 2, 25, 5, 10, (10 / 15) * 100, '']],
    ['brands', branded, ['brand', 'qty', 'amount', 'cost', 'profit', 'margin', 'share'], ['text', 'number', 'money', 'money', 'money', 'number', 'number'],
      'acme', ['Acme', 3, 30, 12, 8, 40, 75], ['Total', 4, 40, 16, 14, (14 / 30) * 100, '']],
    ['taxes', rounded, ['rate', 'net', 'tax', 'gross'], ['text', 'money', 'money', 'money'],
      'rounding', ['Rounding', '', '', -0.02], ['Total', 9.11, 0.91, 10]],
  ] as const)('prints the %s keys, types, raw values and exported CSV cells', async (card, figures, keys, types, rowKey, raw, totalRaw) => {
    const onPrint = vi.fn<(table: ReportTable) => void>();
    const { onExportCsv } = setup(card, figures, { onPrint });
    fireEvent.click(screen.getByTestId('detail-panel-export'));
    await act(async () => { fireEvent.click(screen.getByTestId('detail-panel-print')); });
    const [table] = onPrint.mock.calls[0];
    expect(table.keys).toEqual(keys);
    expect(table.types).toEqual(types);
    expect(table.rows.find((row) => row.key === rowKey)?.raw).toEqual(raw);
    expect(table.totalRaw).toEqual(totalRaw);
    expect(csvFromCells([table.head, ...table.rows.map((row) => row.cells), table.total])).toBe(onExportCsv.mock.calls[0][0]);
  });

  it('row keys are the source ids, and an empty id never collides with another row', async () => {
    const onPrint = vi.fn<(table: ReportTable) => void>();
    setup('cashiers', figuresOf([order('a', 1500, { cashierId: '1' }), order('b', 1000)]), { onPrint });
    await act(async () => { fireEvent.click(screen.getByTestId('detail-panel-print')); });
    const [table] = onPrint.mock.calls[0];
    expect(table.rows.map((row) => row.key)).toEqual(['1', '']);
  });

  it("prints raw '' for unknown cost, profit and margin, and margin as a percent number", async () => {
    const onPrint = vi.fn<(table: ReportTable) => void>();
    setup('products', costed, { onPrint });
    await act(async () => { fireEvent.click(screen.getByTestId('detail-panel-print')); });
    const [table] = onPrint.mock.calls[0];
    expect(table.keys).toEqual(['product', 'qty', 'amount', 'cost', 'profit', 'margin']);
    expect(table.types).toEqual(['text', 'number', 'money', 'money', 'money', 'number']);
    const scone = table.rows.find((row) => row.key === 'scone');
    const coffee = table.rows.find((row) => row.key === 'coffee');
    expect(scone?.raw.slice(3)).toEqual(['', '', '']);
    expect(scone?.cells.slice(3)).toEqual(['—', '—', '—']);
    expect(coffee?.raw[3]).toBe(5);
    expect(coffee?.raw[5]).toBe((10 / 15) * 100);
  });

  it.each([
    ['rejecting', (): Promise<never> => Promise.reject(new Error('offline'))],
    ['returning false', (): boolean => false],
    ['throwing', (): never => { throw new Error('offline'); }],
  ] as const)('shows the failure line for onPrint %s', async (_label, onPrint) => {
    setup('payments', payments, { onPrint });
    fireEvent.click(screen.getByTestId('detail-panel-print'));
    expect((await screen.findByTestId('detail-panel-error')).textContent).toBe('Could not print. Try again.');
  });

  it('disables Print while printing', () => {
    const onPrint = vi.fn();
    setup('payments', payments, { printing: true, onPrint });
    const button = screen.getByTestId('detail-panel-print');
    expect(button.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(button);
    expect(onPrint).not.toHaveBeenCalled();
  });

  it('a print error does not follow the panel to another card', async () => {
    const onPrint = () => false;
    const { rerender, onClose } = setup('payments', payments, { onPrint });
    fireEvent.click(screen.getByTestId('detail-panel-print'));
    await screen.findByTestId('detail-panel-error');
    rerender(<SalesCardPanel card={null} figures={payments} currency="EUR" onClose={onClose} onPrint={onPrint} />);
    rerender(<SalesCardPanel card="taxes" figures={rounded} currency="EUR" onClose={onClose} onPrint={onPrint} />);
    expect(screen.queryByTestId('detail-panel-error')).toBeNull();
    expect(screen.getByTestId('detail-panel-print').getAttribute('aria-disabled')).not.toBe('true');
  });

  it('keeps Print available when switching away from a pending print', async () => {
    let finish!: (result: boolean) => void;
    const onPrint = () => new Promise<boolean>((resolve) => { finish = resolve; });
    const { rerender, onClose } = setup('payments', payments, { onPrint });
    fireEvent.click(screen.getByTestId('detail-panel-print'));
    rerender(<SalesCardPanel card="taxes" figures={rounded} currency="EUR" onClose={onClose} onPrint={onPrint} />);
    expect(screen.getByTestId('detail-panel-print').getAttribute('aria-disabled')).not.toBe('true');
    await act(async () => { finish(false); });
    expect(screen.queryByTestId('detail-panel-error')).toBeNull();
  });

  it('clears the failure on retry and disables Print until the retry finishes', async () => {
    let finish!: () => void;
    const pending = new Promise<void>((resolve) => { finish = resolve; });
    setup('payments', payments, { onPrint: vi.fn().mockReturnValueOnce(false).mockReturnValueOnce(pending) });
    const button = screen.getByTestId('detail-panel-print');
    fireEvent.click(button);
    await screen.findByTestId('detail-panel-error');
    fireEvent.click(button);
    expect(screen.queryByTestId('detail-panel-error')).toBeNull();
    expect(button.getAttribute('aria-disabled')).toBe('true');
    await act(async () => { finish(); });
    expect(button.getAttribute('aria-disabled')).not.toBe('true');
  });
});

/** A shown money cell back to minor units; '' is no amount. */
const minorOf = (cell: string | null) => {
  if (cell === '') return 0;
  for (let minor = -2000; minor <= 2000; minor++) if (money(minor) === cell) return minor;
  throw new Error(`not a money cell: ${cell}`);
};

describe('cash rounding in the taxes figures', () => {
  it('the taxes panel shows a Rounding row for a rounded period and none otherwise', () => {
    setup('taxes', rounded);
    expect(cells('detail-panel-row-0')).toEqual(['GST', money(911), money(91), money(1002)]);
    expect(cells('detail-panel-row-1')).toEqual(['Rounding', '', '', money(-2)]);
    expect(cells('detail-panel-total')).toEqual(['Total', money(911), money(91), money(1000)]);
    cleanup();
    setup('taxes', figuresOf([order('a', 1150, { taxMinor: 150, taxes: [{ ratePpm: 150_000, label: 'GST', taxMinor: 150, netMinor: 1000 }] })]));
    expect(screen.queryByTestId('detail-panel-row-1')).toBeNull();
    expect(screen.queryByText('Rounding')).toBeNull();
  });

  it("the taxes panel's Net, Tax and Rounding add up to its Gross", () => {
    setup('taxes', rounded);
    const rows = ['detail-panel-row-0', 'detail-panel-row-1'].map((testID) => cells(testID).slice(1).map(minorOf));
    const [net, tax, gross] = cells('detail-panel-total').slice(1).map(minorOf);
    // Each column sums to its total.
    [net, tax, gross].forEach((total, column) => expect(rows.reduce((sum, row) => sum + row[column], 0)).toBe(total));
    const rounding = rows[1][2];
    expect([net, tax, rounding, gross]).toEqual([911, 91, -2, 1000]);
    expect(net + tax + rounding).toBe(gross);
    cleanup();
    // The Taxes card: four stats, Net, Tax, Rounding, Gross, and the shown three add up to the shown Gross.
    render(<SalesCards figures={rounded} currency="EUR" />);
    const stats = within(screen.getByTestId('card-taxes')).getAllByText(/^(Net|Tax|Rounding|Gross)$/)
      .map((label) => [label.textContent, label.nextSibling?.textContent ?? null]);
    expect(stats).toEqual([['Net', money(911)], ['Tax', money(91)], ['Rounding', money(-2)], ['Gross', money(1000)]]);
    expect(stats.slice(0, 3).reduce((sum, [, value]) => sum + minorOf(value), 0)).toBe(minorOf(stats[3][1]));
  });
});

describe('orders panel', () => {
  const orders = [order('a', 250), order('b', 500), order('c', 750)];
  const many = Array.from({ length: 61 }, (_, index) => order(String(index + 1), 100, { reference: String(index + 1) }));

  it('orders columns and Counted total row', async () => {
    const sale = order('sale', 450, { reference: '42', cashierId: 'u1', payments: [{ method: 'cash', amountMinor: 450 }] });
    const onPrint = vi.fn<(table: ReportTable) => void>();
    setup('orders', figuresOf([orders[0]]), { orders: [sale, orders[0]], leftOut: new Set(['sale']),
      orderTime: () => '14:05', cashierName: (id) => id === 'u1' ? 'Aroha' : undefined, onPrint });
    await act(async () => { fireEvent.click(screen.getByTestId('detail-panel-print')); });
    const [table] = onPrint.mock.calls[0];
    expect(table.head).toEqual(['Order', 'Time', 'Cashier', 'Paid by', 'Total', 'Counted']);
    expect(table.rows[0].cells).toEqual(['#42', '14:05', 'Aroha', 'Cash', money(450), 'No']);
    expect(table.total).toEqual(['Counted', '', '', '', money(250), '']);
  });

  it("Order is #reference, else the host's local number, else Unknown", () => {
    const sales = [order('a', 250, { reference: '42' }), ...orders.slice(1)];
    setup('orders', figuresOf(sales), { orders: sales, orderReference: ({ id }) => id === 'c' ? '' : `local-${id}` });
    for (const [id, label] of [['a', '#42'], ['b', 'local-b'], ['c', 'Unknown']]) {
      expect(screen.getByTestId(`orders-panel-tick-${id}`).getAttribute('aria-label')).toBe(`Include order ${label.replace(/^#/, '')}`);
      expect(cells(`orders-panel-row-${id}`)).toContain(`${label}Unknown · Unknown`);
    }
  });

  it('split tender joins labels', () => {
    const sales = [order('a', 250, { payments: [
      { method: 'card', label: 'Visa', amountMinor: 150 }, { method: 'cash', label: 'Notes', amountMinor: 100 },
    ] })];
    setup('orders', figuresOf(sales), { orders: sales });
    expect(screen.getByText('Visa, Notes')).toBeTruthy();
  });

  it('a repeated payment label shows once', () => {
    const sales = [order('a', 250, { payments: [
      { method: 'cash', amountMinor: 100 }, { method: 'card', label: 'Visa', amountMinor: 100 },
      { method: 'cash', label: 'Cash', amountMinor: 50 },
    ] })];
    setup('orders', figuresOf(sales), { orders: sales });
    expect(screen.getByText('Cash, Visa')).toBeTruthy();
  });

  it('no payment and needsPayment reads Unpaid', () => {
    const sales = [order('a', 250, { needsPayment: true })];
    setup('orders', figuresOf(sales), { orders: sales });
    expect(cells('orders-panel-row-a')).toContain(`${money(250)}Unpaid`);
  });

  it('no payment otherwise reads Unknown', () => {
    setup('orders', figuresOf(orders), { orders });
    expect(cells('orders-panel-row-a')).toContain(`${money(250)}Unknown`);
  });

  it('CSV carries every order even past 60 rows', () => {
    const { onExportCsv } = setup('orders', figuresOf(many), { orders: many });
    fireEvent.click(screen.getByTestId('detail-panel-export'));
    const lines = onExportCsv.mock.calls[0][0].split('\r\n') as string[];
    expect(lines).toHaveLength(63);
    expect(lines.slice(1, -1).map((line) => line.split(',')[0])).toEqual(many.map(({ reference }) => `"#${reference}"`));
  });

  it('Print hands over every order and raw yes/no', async () => {
    const onPrint = vi.fn<(table: ReportTable) => void>();
    setup('orders', figuresOf(many.slice(0, 60)), { orders: many, leftOut: new Set(['61']), onPrint });
    await act(async () => { fireEvent.click(screen.getByTestId('detail-panel-print')); });
    const [table] = onPrint.mock.calls[0];
    expect(table.rows).toHaveLength(61);
    expect(table.rows.map(({ key }) => key)).toEqual(many.map(({ id }) => id));
    expect(table.rows[0].raw[5]).toBe('yes');
    expect(table.rows[60].raw[5]).toBe('no');
  });

  it("paints 60 rows and 'and N more'", () => {
    setup('orders', figuresOf(many), { orders: many });
    expect(screen.getAllByTestId(/^orders-panel-row-/)).toHaveLength(60);
    expect(screen.getByTestId('orders-panel-row-60')).toBeTruthy();
    expect(screen.queryByTestId('orders-panel-row-61')).toBeNull();
    expect(text('orders-panel-more')).toBe('and 1 more');
  });

  it('unticking calls onLeftOutChange with the id', () => {
    const onLeftOutChange = vi.fn();
    setup('orders', figuresOf(orders.slice(1)), { orders, leftOut: new Set(['a']), onLeftOutChange });
    fireEvent.click(screen.getByTestId('orders-panel-tick-b'));
    expect(onLeftOutChange).toHaveBeenCalledWith(new Set(['a', 'b']));
  });

  it('tick-all re-includes when some are left out', () => {
    const onLeftOutChange = vi.fn();
    setup('orders', figuresOf(orders.slice(1)), { orders, leftOut: new Set(['a', 'elsewhere']), onLeftOutChange });
    fireEvent.click(screen.getByTestId('orders-panel-tick-all'));
    expect(onLeftOutChange).toHaveBeenCalledWith(new Set(['elsewhere']));
  });

  it('tick-all leaves every order out when none is', () => {
    const onLeftOutChange = vi.fn();
    setup('orders', figuresOf(orders), { orders, onLeftOutChange });
    fireEvent.click(screen.getByTestId('orders-panel-tick-all'));
    expect(onLeftOutChange).toHaveBeenCalledWith(new Set(['a', 'b', 'c']));
  });

  it('tick-all is indeterminate when some are left out', () => {
    setup('orders', figuresOf(orders.slice(1)), { orders, leftOut: new Set(['a']) });
    expect(screen.getByTestId('orders-panel-tick-all').getAttribute('aria-checked')).toBe('mixed');
    expect(screen.getByTestId('orders-panel-tick-all').parentElement?.textContent).toContain('All orders1 left out');
  });

  it('tick-all is disabled with no orders', () => {
    setup('orders', figuresOf([]), { orders: [] });
    expect(screen.getByTestId('orders-panel-tick-all').getAttribute('aria-disabled')).toBe('true');
    expect(screen.getByTestId('orders-panel-tick-all').getAttribute('aria-checked')).toBe('false');
  });

  it('empty state', () => {
    setup('orders', figuresOf([]), { orders: [] });
    expect(text('orders-panel-empty')).toBe('No orders in this period');
  });

  it("aside reads '2 of 3 counted · the numbers follow'", () => {
    setup('orders', figuresOf(orders.slice(1)), { orders, leftOut: new Set(['a']) });
    expect(text('detail-panel-status')).toBe('2 of 3 counted · the numbers follow');
  });

  it("aside reads '3 of 3 counted'", () => {
    setup('orders', figuresOf(orders), { orders, leftOut: new Set(['elsewhere']) });
    expect(text('detail-panel-status')).toBe('3 of 3 counted');
  });

  it('loading hides Export and disables Print', () => {
    const onPrint = vi.fn();
    setup('orders', figuresOf(orders), { orders, loading: true, onPrint });
    expect(text('orders-panel-loading')).toBe('Loading...');
    expect(screen.queryByTestId('orders-list')).toBeNull();
    expect(screen.queryByTestId('detail-panel-export')).toBeNull();
    const print = screen.getByTestId('detail-panel-print');
    expect(print.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(print);
    expect(onPrint).not.toHaveBeenCalled();
  });

  it('a left-out row is dimmed', () => {
    setup('orders', figuresOf(orders.slice(1)), { orders, leftOut: new Set(['a']) });
    expect(screen.getByTestId('orders-panel-row-a').getAttribute('data-class')?.split(/\s+/)).toContain('opacity-50');
    expect(screen.getByTestId('orders-panel-row-b').getAttribute('data-class')?.split(/\s+/)).not.toContain('opacity-50');
  });
});

describe('refunds panel', () => {
  const at = '2026-11-11T10:00:00Z';
  const refundOrders = [order('o1', 3000, { reference: '1042' }), order('o2', 2000)];
  const refunds: ReportRefund[] = [
    { id: 'r1', orderId: 'o1', at, amountMinor: 450, reason: 'Damaged' },
    { id: 'r2', orderId: 'gone', at, amountMinor: 900 },
    { id: 'r3', orderId: 'o2', at, amountMinor: 100 },
  ];
  const figures = salesFigures({ orders: refundOrders, refunds, range: day, timezone: 'UTC' });

  const embedded = figuresOf([
    order('A', 10000, { reference: '1042', refunds: [{ id: 'r1', amountMinor: 1000 }, { id: 'r2', amountMinor: 500 }] }),
    order('B', 5000, { refunds: [{ id: 'r3', amountMinor: 500 }] }), order('C', 5000),
  ]);
  const embeddedHead = ['Order', 'Amount'];
  const embeddedRows = [['#1042', money(1000)], ['#1042', money(500)], ['#B', money(500)]];
  const embeddedTotal = ['Refunded on these sales', money(2000)];
  const onSalesLabel = "Refunded on this period's sales, on any day";
  const exportedTotal = [onSalesLabel, money(2000)];

  it('L1 shows and exports the refunds on the period’s sales in two columns', () => {
    const { onExportCsv } = setup('refunds', embedded);
    expect(head()).toEqual(embeddedHead);
    expect(embeddedRows.map((_, i) => cells(`detail-panel-row-${i}`))).toEqual(embeddedRows);
    expect(screen.queryByTestId('detail-panel-row-3')).toBeNull();
    expect(cells('detail-panel-total')).toEqual(embeddedTotal);
    expect(text('refunds-panel-basis')).toBe("Refunded on this period's sales, on any day");
    fireEvent.click(screen.getByTestId('detail-panel-export'));
    expect(onExportCsv.mock.calls[0][0]).toBe(csvFromCells([embeddedHead, ...embeddedRows, exportedTotal]));
  });

  it('L2 prints the same two-column table and total', async () => {
    const onPrint = vi.fn<(table: ReportTable) => void>();
    setup('refunds', embedded, { onPrint });
    await act(async () => { fireEvent.click(screen.getByTestId('detail-panel-print')); });
    const [table] = onPrint.mock.calls[0];
    expect(table.keys).toEqual(['order', 'amount']);
    expect(table.head).toEqual(embeddedHead);
    expect(table.rows.map((row) => row.cells)).toEqual(embeddedRows);
    expect(table.total).toEqual(exportedTotal);
    expect(table.totalRaw).toEqual([onSalesLabel, 20]);
  });

  it('P1 P2 P3 print and CSV name the refunds in full; the screen keeps the short total and the sentence', async () => {
    const onPrint = vi.fn<(table: ReportTable) => void>();
    const { onExportCsv } = setup('refunds', figuresOf([order('A', 10000, { refunds: [{ id: 'r1', amountMinor: 1037 }] })]), { onPrint });
    await act(async () => { fireEvent.click(screen.getByTestId('detail-panel-print')); });
    const [table] = onPrint.mock.calls[0];
    expect(table.total).toEqual([onSalesLabel, money(1037)]);
    expect(table.totalRaw).toEqual([onSalesLabel, 10.37]);
    fireEvent.click(screen.getByTestId('detail-panel-export'));
    expect(onExportCsv.mock.calls[0][0]).toBe(csvFromCells([embeddedHead, ['#A', money(1037)], [onSalesLabel, money(1037)]]));
    expect(cells('detail-panel-total')).toEqual(['Refunded on these sales', money(1037)]);
    expect(text('refunds-panel-basis')).toBe(onSalesLabel);
  });

  it('L3 hides the table and basis while loading refunds', () => {
    setup('refunds', embedded, { refundsLoading: true });
    expect(screen.queryByTestId('detail-panel-table')).toBeNull();
    expect(screen.queryByTestId('refunds-panel-basis')).toBeNull();
  });

  it('L4 counts the amount owed once for an order with two embedded refunds', () => {
    const owed: PosRefund = {
      id: 'r1', commandId: 'cmd', sessionId: 'session', registerId: 'till', envelope: {} as PosRefund['envelope'],
      createdAt: at, updatedAt: at, orderId: 'A', status: 'applied', result: {
        totalMinor: 600, byMethod: { card: 600 },
        refunds: [{ id: 'r1', paymentId: 'p', state: 'succeeded', totalMinor: 600 }],
        owed: [{ paymentId: 'p', methodId: 'card', totalMinor: 400 }],
      },
    };
    setup('refunds', embedded, { refunds: [owed] });
    expect(text('refunds-panel-owed')).toBe(`Refund owed ${money(400)}`);
  });

  it('L5 keeps four columns and no basis note for dated refunds', () => {
    setup('refunds', figures);
    expect(head()).toEqual(['Order', 'Time', 'Reason', 'Amount']);
    expect(screen.queryByTestId('refunds-panel-basis')).toBeNull();
  });

  const refund = { id: 'r', orderId: 'o1', at, amountMinor: 1000 };
  it.each([
    [undefined, 'Refund reversed'],
    ['Card declined', 'Refund reversed · Card declined'],
  ] as const)('10 T2 shows signed rows and balances CSV and print with reason %s', async (reason, label) => {
    const period = salesFigures({ orders: [order('o1', 10000)], range: day, timezone: 'UTC', refunds: [
      refund, { ...refund, id: 'c', amountMinor: -1000, kind: 'correction', reason },
    ] });
    const onPrint = vi.fn<(table: ReportTable) => void>();
    const { onExportCsv } = setup('refunds', period, { onPrint });
    expect(cells('detail-panel-row-0')).toEqual(['#o1', 'Unknown', '—', money(1000)]);
    expect(cells('detail-panel-row-1')).toEqual(['#o1', 'Unknown', label, money(-1000)]);
    expect(screen.queryByTestId('detail-panel-row-2')).toBeNull();
    expect(cells('detail-panel-total')).toEqual(['Refunded', '', '', money(0)]);
    fireEvent.click(screen.getByTestId('detail-panel-export'));
    const lines: string[] = onExportCsv.mock.calls[0][0].split('\r\n');
    expect(lines.slice(1)).toEqual([
      csvFromCells([['#o1', 'Unknown', '—', money(1000)]]),
      csvFromCells([['#o1', 'Unknown', label, money(-1000)]]),
      csvFromCells([['Refunded', '', '', money(0)]]),
    ]);
    const amounts = lines.slice(1).map(line => Number(line.split('"').at(-2)!.replace(/[^0-9-]/g, '')));
    expect(amounts[0] + amounts[1]).toBe(amounts[2]);
    await act(async () => { fireEvent.click(screen.getByTestId('detail-panel-print')); });
    const [table] = onPrint.mock.calls[0];
    expect(table.rows.map(row => row.raw[3])).toEqual([10, -10]);
    expect(table.rows.reduce((sum, row) => sum + Number(row.raw[3]), 0)).toBe(table.totalRaw[3]);
    expect(table.totalRaw[3]).toBe(0);
  });

  it.each([
    ['11 T6', [refund, { ...refund, id: 'bad', amountMinor: -1000, reason: 'Bad amount' }], 1000],
    ['12 unknown kind', [{ ...refund, kind: 'future' as 'correction' }], 0],
  ] as const)('%s marks the amount unreadable on screen, in CSV and in print', async (_, rows, total) => {
    const period = salesFigures({ orders: [order('o1', 10000)], range: day, timezone: 'UTC', refunds: rows });
    const onPrint = vi.fn<(table: ReportTable) => void>();
    const { onExportCsv } = setup('refunds', period, { onPrint });
    const expected = ['#o1', 'Unknown', 'Not counted: the amount could not be read', '—'];
    expect(cells(`detail-panel-row-${rows.length - 1}`)).toEqual(expected);
    expect(cells('detail-panel-total')[3]).toBe(money(total));
    fireEvent.click(screen.getByTestId('detail-panel-export'));
    expect(onExportCsv.mock.calls[0][0].split('\r\n').at(-2)).toBe(csvFromCells([expected]));
    await act(async () => { fireEvent.click(screen.getByTestId('detail-panel-print')); });
    expect(onPrint.mock.calls[0][0].rows.at(-1)?.raw[3]).toBe('');
  });

  it.each([
    ['S1', '$6.00', '$6.00', undefined, undefined],
    ['S5', '$6.00', '$6.00', undefined, undefined],
    ['S8', '$6.00', '$6.00', 'Refund owed $4.00', undefined],
    ['S9', '$6.00', '$7.00', 'Refund owed $4.00', undefined],
    ['S10', '$6.00', '$6.00', undefined, undefined],
    ['S11', '$10.00', '$10.00', undefined, 'Refund not confirmed $10.00'],
  ] as const)('%s: refund parts below the table count each order in the period once', (row, amount, total, owed, pending) => {
    const totalMinor = row === 'S11' ? 1000 : 600;
    const rows = [{ id: 'r1', orderId: 'o1', at, amountMinor: totalMinor }];
    if (row === 'S9') rows.push({ id: 'r2', orderId: 'o1', at, amountMinor: 100 });
    if (row === 'S10') rows.push({ id: 'r3', orderId: 'o2', at: '2026-11-10T10:00:00Z', amountMinor: 600 });
    const period = salesFigures({ orders: refundOrders, refunds: rows, range: day, timezone: 'UTC' });
    const refund: PosRefund = {
      id: 'r', commandId: 'cmd', sessionId: 'session', registerId: 'till', envelope: {} as PosRefund['envelope'],
      createdAt: at, updatedAt: at,
      orderId: row === 'S5' ? 'other' : row === 'S10' ? 'o2' : 'o1', status: 'applied', result: {
        totalMinor, byMethod: { card: totalMinor },
        refunds: [{ id: 'r', paymentId: 'p', state: row === 'S11' ? 'pending' : 'succeeded', totalMinor }],
        owed: row === 'S11' ? [] : [{ paymentId: 'p', methodId: 'card', totalMinor: 400 }],
      },
    };
    render(<MoneyFormatProvider locale="en-US">
      <SalesCardPanel card="refunds" figures={period} currency="USD" orders={refundOrders} refunds={row === 'S1' ? undefined : [refund]} onClose={vi.fn()} />
      <PortalHost />
    </MoneyFormatProvider>);
    expect(cells('detail-panel-row-0')[3]).toBe(amount);
    expect(cells('detail-panel-total')).toEqual(['Refunded', '', '', total]);
    expect(screen.queryByTestId('refunds-panel-owed')?.textContent).toBe(owed);
    expect(screen.queryByTestId('refunds-panel-unconfirmed')?.textContent).toBe(pending);
    if (owed || pending) expect(screen.getByTestId('detail-panel-table').nextElementSibling?.textContent).toBe(owed ?? pending);
  });

  it('C1: Refunds title and head; Order is the order\'s #reference, its local number, else #orderId', () => {
    setup('refunds', figures, { orders: refundOrders, orderReference: (o) => (o.id === 'o2' ? '#L7' : '') });
    expect(screen.getByText('Refunds')).toBeTruthy();
    expect(head()).toEqual(['Order', 'Time', 'Reason', 'Amount']);
    expect(cells('detail-panel-row-0')[0]).toBe('#1042');
    expect(cells('detail-panel-row-1')[0]).toBe('#gone');
    expect(cells('detail-panel-row-2')[0]).toBe('#L7');
  });

  it('C2: Time comes from refundTime, else Unknown; a missing reason reads —; Amount is the row\'s money', () => {
    setup('refunds', figures, { orders: refundOrders, refundTime: (refund) => (refund.id === 'r1' ? '10:00' : '') });
    expect(cells('detail-panel-row-0')).toEqual(['#1042', '10:00', 'Damaged', money(450)]);
    expect(cells('detail-panel-row-1')).toEqual(['#gone', 'Unknown', '—', money(900)]);
    cleanup();
    setup('refunds', figures, { orders: refundOrders });
    expect(cells('detail-panel-row-0')[1]).toBe('Unknown');
  });

  it('C3: total row is Refunded with the period\'s refunded amount; CSV is sales-refunds with v2\'s head', async () => {
    const onPrint = vi.fn<(table: ReportTable) => void>();
    const { onExportCsv } = setup('refunds', figures, { orders: refundOrders, onPrint });
    expect(cells('detail-panel-total')).toEqual(['Refunded', '', '', money(figures.refunds.amountMinor)]);
    expect(figures.refunds.amountMinor).toBe(1450);
    fireEvent.click(screen.getByTestId('detail-panel-export'));
    const [csv, filename] = onExportCsv.mock.calls[0];
    expect(filename).toBe('sales-refunds-2026-11-11-2026-11-11.csv');
    expect(csv.split(/\r?\n/)[0]).toBe(csvFromCells([['Order', 'Time', 'Reason', 'Amount']]));
    await act(async () => { fireEvent.click(screen.getByTestId('detail-panel-print')); });
    const [table] = onPrint.mock.calls[0];
    expect(table.keys).toEqual(['order', 'time', 'reason', 'amount']);
    expect(table.types).toEqual(['text', 'text', 'text', 'money']);
    expect(table.align).toEqual(['left', 'left', 'left', 'right']);
    expect(table.rows.map((row) => row.key)).toEqual(['r1', 'r2', 'r3']);
    expect(table.rows[1].raw).toEqual(['#gone', 'Unknown', '', 9]);
    expect(table.totalRaw).toEqual(['Refunded', '', '', 14.5]);
  });

  it('S1: on screen Time and Reason are left-aligned and Amount right, as the table\'s align; Payments keeps its money column right', () => {
    setup('refunds', figures, { orders: refundOrders });
    expect(rightAligned()).toEqual([false, false, false, true]);
    expect(rightAligned('detail-panel-row-0')).toEqual([false, false, false, true]);
    cleanup();
    setup('payments', payments);
    expect(rightAligned()).toEqual([false, true, true, true]);
    expect(rightAligned('detail-panel-row-0')).toEqual([false, true, true, true]);
  });

  it.each([
    ['payments', false],
    ['refunds', true],
  ] as const)('S12: refund parts stay hidden on the %s card with refundsLoading %s', (card, refundsLoading) => {
    const period = salesFigures({ orders: refundOrders, refunds: [{ id: 'r1', orderId: 'o1', at, amountMinor: 600 }], range: day, timezone: 'UTC' });
    const refund: PosRefund = {
      id: 'r', commandId: 'cmd', sessionId: 'session', registerId: 'till', envelope: {} as PosRefund['envelope'],
      createdAt: at, updatedAt: at, orderId: 'o1', status: 'applied', result: {
        totalMinor: 600, byMethod: { card: 600 },
        refunds: [{ id: 'r', paymentId: 'p', state: 'pending', totalMinor: 600 }],
        owed: [{ paymentId: 'p', methodId: 'card', totalMinor: 400 }],
      },
    };
    const panel = (shown: 'payments' | 'refunds', loading: boolean) => render(<MoneyFormatProvider locale="en-US">
      <SalesCardPanel card={shown} figures={period} currency="USD" orders={refundOrders} refunds={[refund]} refundsLoading={loading} onClose={vi.fn()} />
      <PortalHost />
    </MoneyFormatProvider>);
    panel('refunds', false);
    expect(screen.getByTestId('refunds-panel-owed')).toBeTruthy();
    expect(screen.getByTestId('refunds-panel-unconfirmed')).toBeTruthy();
    cleanup();
    panel(card, refundsLoading);
    expect(screen.queryByTestId('refunds-panel-owed')).toBeNull();
    expect(screen.queryByTestId('refunds-panel-unconfirmed')).toBeNull();
  });

  it('C4: figures a host built with no rows key render no rows and do not throw', () => {
    const { count, amountMinor, orders } = figures.refunds;
    setup('refunds', { ...figures, refunds: { count, amountMinor, orders } });
    expect(screen.queryByTestId('detail-panel-row-0')).toBeNull();
    expect(cells('detail-panel-total')[0]).toBe('Refunded');
  });

  it('C5: the panel and CSV use the period order number, then the refund’s parent number, then the order id', () => {
    const withNumbers = salesFigures({ orders: refundOrders, range: day, timezone: 'UTC', refunds: [
      { ...refunds[0], orderReference: '999' }, { ...refunds[1], orderReference: '1077' }, { ...refunds[2], orderId: 'gone2' },
    ] });
    const { onExportCsv } = setup('refunds', withNumbers, { orders: refundOrders });
    const expected = ['#1042', '#1077', '#gone2'];
    expect([0, 1, 2].map((index) => cells(`detail-panel-row-${index}`)[0])).toEqual(expected);
    fireEvent.click(screen.getByTestId('detail-panel-export'));
    const lines = onExportCsv.mock.calls[0][0].split('\r\n') as string[];
    expect(lines.slice(1, -1).map((line) => line.split(',')[0])).toEqual(expected.map((number) => `"${number}"`));
  });

  it('C5b: for a period order without a number, the app\'s number comes before the one the refund carries', () => {
    const withNumber = salesFigures({ orders: refundOrders, range: day, timezone: 'UTC', refunds: [{ ...refunds[2], orderReference: '888' }] });
    setup('refunds', withNumber, { orders: refundOrders, orderReference: (order) => (order.id === 'o2' ? '#L7' : '') });
    expect(cells('detail-panel-row-0')[0]).toBe('#L7');
    cleanup();
    setup('refunds', withNumber, { orders: refundOrders });
    expect(cells('detail-panel-row-0')[0]).toBe('#888');
  });

  it('C6: only the Refunds card waits for refunds and it does not wait for orders', () => {
    const onPrint = vi.fn();
    setup('refunds', figures, { refundsLoading: true, onPrint });
    expect(text('refunds-panel-loading')).toBe('Still loading refunds for this range');
    expect(screen.queryByTestId('detail-panel-table')).toBeNull();
    expect(screen.queryByTestId('detail-panel-export')).toBeNull();
    expect(screen.getByTestId('detail-panel-print').getAttribute('aria-disabled')).toBe('true');
    cleanup();
    setup('payments', payments, { refundsLoading: true });
    expect(screen.getByTestId('detail-panel-table')).toBeTruthy();
    expect(screen.getByTestId('detail-panel-export')).toBeTruthy();
    cleanup();
    setup('refunds', figures, { loading: true });
    expect(screen.getByTestId('detail-panel-table')).toBeTruthy();
    expect(screen.getByTestId('detail-panel-export')).toBeTruthy();
  });

  const bad = { ...refund, id: 'bad', amountMinor: -1000 };
  it.each([
    ['C2 unreadableRefunds 1 and no rows', [], 1, '1 refund could not be read and is not counted'],
    ['C3 one bad row, which says so itself', [bad], 0, undefined],
    ['C4 one bad row and unreadableRefunds 2', [bad], 2, '2 refunds could not be read and are not counted'],
    ['C6 a refund that counts and unreadableRefunds 1', [refund], 1, '1 refund could not be read and is not counted'],
    ['V11 a correction that counts and unreadableRefunds 1', [{ ...bad, kind: 'correction' }], 1, '1 refund could not be read and is not counted'],
    ['V12 an unknown kind above zero, NaN and unreadableRefunds 1', [
      { ...refund, id: 'kind', kind: 'future' as 'correction' }, { ...refund, id: 'nan', amountMinor: NaN },
    ], 1, '1 refund could not be read and is not counted'],
  ] as const)('%s: the line counts only what the table cannot show', (_, rows, unreadableRefunds, line) => {
    setup('refunds', salesFigures({ orders: refundOrders, range: day, timezone: 'UTC', refunds: rows, unreadableRefunds }));
    expect(screen.queryByTestId('refunds-panel-uncounted')?.textContent).toBe(line);
  });

  it('C5: the uncounted line stays hidden while refunds load and on the Orders panel', () => {
    const period = salesFigures({ orders: refundOrders, range: day, timezone: 'UTC', refunds: [], unreadableRefunds: 1 });
    setup('refunds', period, { refundsLoading: true });
    expect(screen.queryByTestId('refunds-panel-uncounted')).toBeNull();
    cleanup();
    setup('orders', period, { orders: refundOrders });
    expect(screen.queryByTestId('refunds-panel-uncounted')).toBeNull();
    cleanup();
    setup('refunds', period);
    expect(screen.getByTestId('refunds-panel-uncounted')).toBeTruthy();
  });

  const leftOut = ['refunds-panel-unscoped', 'refunds-panel-orders-unreadable'];
  const leftOutLines = () => leftOut.map((id) => screen.queryByTestId(id)?.textContent);
  it.each([
    ['LO13 one refund that matches no report', { unscopedRefunds: 1 }, ['1 refund could not be matched to this report and is not counted', undefined]],
    ['LO14 two orders that could not be read', { unreadableRefundOrders: 2 }, [undefined, '2 orders with refunds could not be read']],
    ['LO15 both', { unscopedRefunds: 2, unreadableRefundOrders: 1 }, ['2 refunds could not be matched to this report and are not counted', '1 order with a refund could not be read']],
    ['LO16 neither', {}, [undefined, undefined]],
  ])('%s: the Refunds panel says so', (_, counts, lines) => {
    setup('refunds', salesFigures({ orders: refundOrders, range: day, timezone: 'UTC', refunds: [refund], ...counts }));
    expect(leftOutLines()).toEqual(lines);
  });

  it('LO17: both lines stay hidden while refunds load and on the Orders panel', () => {
    const period = salesFigures({ orders: refundOrders, range: day, timezone: 'UTC', refunds: [], unscopedRefunds: 1, unreadableRefundOrders: 1 });
    setup('refunds', period, { refundsLoading: true });
    expect(leftOutLines()).toEqual([undefined, undefined]);
    cleanup();
    setup('orders', period, { orders: refundOrders });
    expect(leftOutLines()).toEqual([undefined, undefined]);
  });

  /** Presses each row in turn; every press must call once. */
  const pressRows = (count: number, onOpenOrder: ReturnType<typeof vi.fn>) => Array.from({ length: count }, (_, i) => {
    onOpenOrder.mockClear();
    fireEvent.click(screen.getByTestId(`detail-panel-row-${i}`));
    expect(onOpenOrder).toHaveBeenCalledTimes(1);
    return onOpenOrder.mock.calls[0][0];
  });

  it('O1 O2 a press on a row opens that refund\'s order, on both bases', () => {
    const onOpenOrder = vi.fn();
    setup('refunds', figures, { orders: refundOrders, onOpenOrder });
    expect(pressRows(3, onOpenOrder)).toEqual(['o1', 'gone', 'o2']);
    cleanup();
    setup('refunds', embedded, { onOpenOrder });
    expect(pressRows(3, onOpenOrder)).toEqual(['A', 'A', 'B']);
  });

  it('O3 the button in a row opens its order once, and is the row\'s only button', () => {
    const onOpenOrder = vi.fn();
    setup('refunds', figures, { orders: refundOrders, onOpenOrder });
    const row = screen.getByTestId('detail-panel-row-1');
    expect(row.getAttribute('tabindex')).toBe('-1');
    const button = screen.getByTestId('detail-panel-row-1-open');
    expect(within(row).getAllByRole('button')).toEqual([button]);
    expect(button.getAttribute('aria-label')).toBe('Open order #gone');
    fireEvent.click(button);
    expect(onOpenOrder).toHaveBeenCalledExactlyOnceWith('gone');
  });

  it('O4 a reversed refund and one without an amount open their own order', () => {
    const onOpenOrder = vi.fn();
    setup('refunds', salesFigures({ orders: refundOrders, range: day, timezone: 'UTC', refunds: [
      refunds[0], { id: 'c', orderId: 'o2', at, amountMinor: -100, kind: 'correction' }, { id: 'nan', orderId: 'gone', at, amountMinor: NaN },
    ] }), { orders: refundOrders, onOpenOrder });
    expect(cells('detail-panel-row-1')[2]).toBe('Refund reversed');
    expect(cells('detail-panel-row-2')[3]).toBe('—');
    expect(pressRows(3, onOpenOrder)).toEqual(['o1', 'o2', 'gone']);
  });

  it('O5 O7 without the prop a row is no button; cells, CSV and print are the same either way', async () => {
    const read = async (props: Partial<SalesCardPanelProps>) => {
      const onPrint = vi.fn<(table: ReportTable) => void>();
      const { onExportCsv } = setup('refunds', figures, { orders: refundOrders, onPrint, ...props });
      fireEvent.click(screen.getByTestId('detail-panel-export'));
      await act(async () => { fireEvent.click(screen.getByTestId('detail-panel-print')); });
      return { rows: [0, 1, 2].map((i) => cells(`detail-panel-row-${i}`)), csv: onExportCsv.mock.calls, print: onPrint.mock.calls };
    };
    const without = await read({});
    expect(screen.queryByTestId('detail-panel-row-0-open')).toBeNull();
    const row = screen.getByTestId('detail-panel-row-0');
    expect(row.hasAttribute('tabindex')).toBe(false);
    expect(() => fireEvent.click(row)).not.toThrow();
    cleanup();
    expect(await read({ onOpenOrder: vi.fn() })).toEqual(without);
  });

  it('O6 the total row and a Payments row cannot be pressed', () => {
    const onOpenOrder = vi.fn();
    setup('refunds', figures, { onOpenOrder });
    fireEvent.click(screen.getByTestId('detail-panel-total'));
    expect(within(screen.getByTestId('detail-panel-total')).queryByRole('button')).toBeNull();
    cleanup();
    // A period that has a refund too, so a Payments row stands where a refund's row would.
    setup('payments', figuresOf([order('A', 1500, { payments: [{ method: 'cash', amountMinor: 1500 }], refunds: [{ id: 'r1', amountMinor: 100 }] })]), { onOpenOrder });
    fireEvent.click(screen.getByTestId('detail-panel-row-0'));
    expect(screen.queryByTestId('detail-panel-row-0-open')).toBeNull();
    expect(onOpenOrder).not.toHaveBeenCalled();
  });
});
