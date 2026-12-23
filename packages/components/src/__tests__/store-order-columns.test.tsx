import * as React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, renderHook, screen, within } from '@testing-library/react';
import type { StoreOrder } from '@tallyui/core';
import type { PosRefund } from '@tallyui/pos';
import { PortalHost } from '@tallyui/primitives';
import { OrderTable, type OrderTableProps } from '../order/order-table';
import {
  DEFAULT_STORE_ORDER_COLUMNS, useStoreOrderColumns, type StoreOrderColumnsOptions,
  useStoreOrderListRow, type StoreOrderListRowOptions,
} from '../order/store-order-columns';
import { IconSetProvider, tablerIconSet } from '../ui';

// react-native-web atomizes className into hashed classes, so copy it to a data attribute.
vi.mock('react-native', async (importOriginal) => {
  const rn = await importOriginal<typeof import('react-native')>();
  const withClass = (Base: React.ElementType) =>
    React.forwardRef((props: { className?: string }, ref) => <Base ref={ref} {...props} dataSet={{ class: props.className }} />);
  return { ...rn, Text: withClass(rn.Text), View: withClass(rn.View), Pressable: withClass(rn.Pressable) };
});

type Fields = Pick<StoreOrder, 'id'> & Partial<StoreOrder>;
const order = (fields: Fields): StoreOrder => ({
  reference: fields.id, status: 'completed', placedAt: '2026-12-01T09:00:00Z', customer: { id: 'cus_' + fields.id, name: 'N' + fields.id },
  lines: [], fees: [], shipping: [], coupons: [], taxLines: [], refunds: [], payments: [],
  discountMinor: 0, discountTaxMinor: 0, taxMinor: 0, totalMinor: 1000, currency: 'USD', pricesIncludeTax: false, ...fields,
});
const baseOptions: StoreOrderColumnsOptions = { formatDate: (iso) => 'D:' + iso, locale: 'en-US' };

function Table({ options, ...props }: { options?: Partial<StoreOrderColumnsOptions> } & Omit<OrderTableProps<StoreOrder>, 'columns' | 'getRowId'>) {
  const columns = useStoreOrderColumns({ ...baseOptions, ...options });
  return <OrderTable columns={columns} getRowId={(o) => o.id} {...props} />;
}
const columnsOf = (options: Partial<StoreOrderColumnsOptions> = {}) =>
  renderHook(() => useStoreOrderColumns({ ...baseOptions, ...options })).result.current;
const rowIds = () => screen.getAllByTestId(/^order-table-row-/).map((row) => row.getAttribute('data-testid')!.slice(16));
const pillOf = (text: string) => screen.getByText(text).parentElement!;
const classesOf = (el: Element) => el.getAttribute('data-class')?.split(' ') ?? [];
const all = ['status', 'number', 'customer', 'billing', 'date_created', 'date_paid', 'created_via', 'cashier', 'register', 'payment_method', 'total'];

afterEach(() => cleanup());

describe('useStoreOrderListRow', () => {
  function List({ items, formatDay, refunds }: { items: StoreOrder[] } & Pick<StoreOrderListRowOptions, 'formatDay' | 'refunds'>) {
    const listRow = useStoreOrderListRow({ ...baseOptions, formatDay, refunds });
    return <Table items={items} layout="list" listRow={listRow} />;
  }

  it('(R1) pairs the order reference (not its id) with the customer name or Guest on the first line', () => {
    render(<List items={[order({ id: 'a', reference: '1042' }), order({ id: 'g', customer: null })]} />);
    const customer = screen.getByTestId('store-order-list-customer-a');
    expect(customer.textContent).toBe('· Na');
    expect(customer.parentElement).toBe(screen.getByText('#1042').parentElement);
    expect(screen.queryByText('#a')).toBeNull();
    expect(screen.getByTestId('store-order-list-customer-g').textContent).toBe('· Guest');
  });

  it('(R2) joins the date or day with the payment titles, omitting missing payments', () => {
    const paid = order({ id: 'a', payments: [
      { method: 'pos_cash', title: 'Cash', amountMinor: 750 }, { method: 'pos_card', title: 'Card', amountMinor: 250 },
    ] });
    const items = [paid, order({ id: 'b' })];
    const { rerender } = render(<List items={items} />);
    expect(screen.getByTestId('store-order-list-meta-a').textContent).toBe(' · D:' + paid.placedAt + ' · Cash + Card');
    rerender(<List items={items} formatDay={() => 'DAY'} />);
    expect(screen.getByTestId('store-order-list-meta-a').textContent).toBe(' · DAY · Cash + Card');
    expect(screen.getByTestId('store-order-list-meta-b').textContent).toBe(' · DAY');
  });

  it('(R3) puts the status badge on the second line', () => {
    render(<List items={[order({ id: 'a' })]} />);
    expect(screen.getByTestId('store-order-list-meta-a').parentElement!.contains(screen.getByText('Completed'))).toBe(true);
  });

  it('(R4) shows the total with refunds underneath', () => {
    render(<List items={[order({ id: 'a', refunds: [{ id: 'r1', amountMinor: 500 }] })]} />);
    expect(screen.getByText('$10.00').parentElement!.textContent).toBe('$10.00−$5.00');
    expect(screen.getByText('−$5.00')).toBeDefined();
  });

  it.each([
    ['S1', 600, '−$6.00', undefined, undefined],
    ['S2', 600, '−$6.00', 'Refund owed $4.00', undefined],
    ['S3', 1000, '−$10.00', undefined, 'Refund not confirmed $10.00'],
    ['S4', 600, '−$6.00', 'Refund owed $4.00', 'Refund not confirmed $6.00'],
    ['S5', 600, '−$6.00', undefined, undefined],
  ] as const)('%s: refund lines below the refunded amount in the total cell and phone row', (row, totalMinor, refunded, owed, pending) => {
    const items = [order({ id: 'a', refunds: [{ id: 'r', amountMinor: totalMinor }] })];
    const refund: PosRefund = {
      id: 'r', commandId: 'cmd', sessionId: 'session', registerId: 'till', envelope: {} as PosRefund['envelope'],
      createdAt: items[0]!.placedAt, updatedAt: items[0]!.placedAt,
      orderId: row === 'S5' ? 'other' : 'a', status: 'applied', result: {
        totalMinor, byMethod: { card: totalMinor },
        refunds: [{ id: 'r', paymentId: 'p', state: row === 'S3' || row === 'S4' ? 'pending' : 'succeeded', totalMinor }],
        owed: row === 'S3' ? [] : [{ paymentId: 'p', methodId: 'card', totalMinor: 300 }, { paymentId: 'g', methodId: 'gift', totalMinor: 100 }],
      },
    };
    const refunds = row === 'S1' ? undefined : [refund];
    for (const view of [<Table key="table" items={items} options={{ visible: ['total'], refunds }} />, <List key="phone" items={items} refunds={refunds} />]) {
      const { unmount } = render(view);
      expect(screen.getByText('$10.00').parentElement!.textContent).toBe('$10.00' + refunded + (owed ?? '') + (pending ?? ''));
      expect(screen.queryByTestId('store-order-refund-owed-a')?.textContent).toBe(owed);
      expect(screen.queryByTestId('store-order-refund-unconfirmed-a')?.textContent).toBe(pending);
      unmount();
    }
  });
});

describe('useStoreOrderColumns', () => {
  it('(n1) draws the Order Number cell as the bare reference', () => {
    render(<Table items={[order({ id: 'a', reference: '35896' })]} />);
    expect(screen.getByText('35896')).toBeDefined();
    expect(screen.queryByText('#35896')).toBeNull();
  });

  it('(s1) gives each column its sortValue', () => {
    const columns = columnsOf({ visible: all });
    const sortOf = (id: string, o: StoreOrder) => columns.find((c) => c.id === id)!.sortValue?.(o);
    const o = order({ id: 'a', status: 'on-hold', reference: '12', totalMinor: 1234,
      payments: [{ method: 'pos_cash', title: 'Cash', amountMinor: 1000 }, { method: 'pos_card', title: 'Card', amountMinor: 234 }] });
    const guest = order({ id: 'g', customer: null, paidAt: '2026-12-02T10:00:00Z' });
    expect(sortOf('status', o)).toBe('on-hold');
    expect(sortOf('number', o)).toBe('12');
    expect(sortOf('customer', o)).toBe('Na');
    expect(sortOf('customer', guest)).toBeUndefined();
    expect(sortOf('customer', order({ id: 'e', customer: { id: 'cus_e', email: 'e@x.test' } }))).toBe('e@x.test');
    expect(sortOf('customer', order({ id: 'i', customer: { id: 'cus_i' } }))).toBe('ID: cus_i');
    expect(sortOf('date_created', o)).toBe(Date.parse('2026-12-01T09:00:00Z'));
    expect(sortOf('date_paid', o)).toBeUndefined();
    expect(sortOf('date_paid', guest)).toBe(Date.parse('2026-12-02T10:00:00Z'));
    expect(sortOf('payment_method', o)).toBe('Cash + Card');
    expect(sortOf('total', o)).toBe(1234);
    for (const id of ['created_via', 'cashier', 'register']) expect(columns.find((c) => c.id === id)!.sortValue).toBeUndefined();
  });

  it('(s2) sorts Total by the number, not the formatted text', () => {
    // A natural text sort orders "$9.00" before "$10.00" too, but puts "$1,000.00" before "$900.00".
    render(<Table items={[order({ id: 'ten', totalMinor: 1000 }), order({ id: 'nine', totalMinor: 900 }),
      order({ id: 'thousand', totalMinor: 100000 }), order({ id: 'nine-hundred', totalMinor: 90000 })]}
    defaultSort={{ field: 'total', dir: 'asc' }} />);
    expect(rowIds()).toEqual(['nine', 'ten', 'nine-hundred', 'thousand']);
  });

  it('(s3) sorts Status by the raw word, not the label', () => {
    render(<Table items={[order({ id: 'p', status: 'pending' }), order({ id: 'c', status: 'completed' }),
      order({ id: 'h', status: 'on-hold' }), order({ id: 'd', status: 'checkout-draft' })]}
    defaultSort={{ field: 'status', dir: 'asc' }} />);
    // By label it would be Completed, Draft, On hold, Pending.
    expect(rowIds()).toEqual(['d', 'c', 'h', 'p']);
  });

  it('(s4) joins the payments, with the method for one without a title', () => {
    render(<Table items={[
      order({ id: 'a', payments: [{ method: 'pos_cash', title: 'Cash', amountMinor: 1 }, { method: 'pos_card', title: 'Card', amountMinor: 2 }] }),
      order({ id: 'b', payments: [{ method: 'stripe', amountMinor: 3 }] }),
    ]} />);
    expect(screen.getByText('Cash + Card')).toBeDefined();
    expect(screen.getByText('stripe')).toBeDefined();
  });

  it('(s5) puts a guest last under Customer and shows a plain "Guest"', () => {
    render(<Table options={{ onFilterCustomer: vi.fn() }} defaultSort={{ field: 'customer', dir: 'asc' }} items={[
      order({ id: 'g', customer: null }), order({ id: 'z', customer: { id: 'c1', name: 'Zoe' } }),
      order({ id: 'a', customer: { id: 'c2', name: 'Amy' } })]} />);
    expect(rowIds()).toEqual(['a', 'z', 'g']);
    expect(screen.getByText('Guest')).toBeDefined();
    expect(screen.queryByTestId('store-order-customer-g')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Filter orders by Guest' })).toBeNull();
  });

  it('(s6) a status chip filters by the raw word and does not open the order', () => {
    const onFilterStatus = vi.fn();
    const onOpen = vi.fn();
    render(<Table options={{ onFilterStatus }} onOpen={onOpen} items={[order({ id: 'h', status: 'on-hold' })]} />);
    const chip = screen.getByTestId('store-order-status-h');
    expect(chip.getAttribute('role')).toBe('button');
    expect(chip.getAttribute('aria-label')).toBe('Filter orders by On hold');
    fireEvent.click(chip);
    expect(onFilterStatus).toHaveBeenCalledTimes(1);
    expect(onFilterStatus).toHaveBeenCalledWith('on-hold');
    expect(onOpen).not.toHaveBeenCalled();
    cleanup();
    render(<Table items={[order({ id: 'h', status: 'on-hold' })]} />);
    expect(screen.queryByTestId('store-order-status-h')).toBeNull();
    expect(screen.queryByRole('button', { name: /^Filter orders by/ })).toBeNull();
  });

  it('(s7) a customer chip filters by the customer', () => {
    const onFilterCustomer = vi.fn();
    render(<Table options={{ onFilterCustomer }} items={[order({ id: 'a', customer: { id: 'cus_9', name: 'Ana' } }),
      order({ id: 'n', customer: { name: 'No Id' } })]} />);
    const chip = screen.getByTestId('store-order-customer-a');
    expect(chip.getAttribute('aria-label')).toBe('Filter orders by Ana');
    fireEvent.click(chip);
    expect(onFilterCustomer).toHaveBeenCalledTimes(1);
    expect(onFilterCustomer).toHaveBeenCalledWith({ id: 'cus_9', name: 'Ana' });
    expect(screen.queryByTestId('store-order-customer-n')).toBeNull();
  });

  it('(s8) returns the visible ids in the fixed order, the default seven by default', () => {
    expect(columnsOf().map((c) => c.id)).toEqual([...DEFAULT_STORE_ORDER_COLUMNS]);
    expect(DEFAULT_STORE_ORDER_COLUMNS).toEqual(['status', 'number', 'customer', 'billing', 'date_created', 'payment_method', 'total']);
    expect(columnsOf({ visible: ['total', 'register', 'status', 'date_paid'] }).map((c) => c.id))
      .toEqual(['status', 'date_paid', 'register', 'total']);
    expect(columnsOf({ visible: all }).map((c) => c.header)).toEqual(['Status', 'Order Number', 'Customer', 'Billing Address', 'Date Created',
      'Date Paid', 'Created Via', 'Cashier', 'Register', 'Payment Method', 'Total']);
  });

  describe('(s9) the total and its refund line', () => {
    const totalCell = (refunds: StoreOrder['refunds'], currency = 'USD') => {
      render(<Table options={{ visible: ['total'] }} items={[order({ id: 'o', totalMinor: 2000, currency, refunds })]} />);
      return screen.getByTestId('order-table-row-o').textContent;
    };
    it('(s9) none, USD: the total only', () => {
      expect(totalCell([])).toBe('$20.00');
      expect(screen.queryByText(/−/)).toBeNull();
    });
    it('(s9) one of 500, USD', () => {
      expect(totalCell([{ id: 'r1', amountMinor: 500 }])).toBe('$20.00−$5.00');
      expect(screen.getByText('−$5.00').getAttribute('data-class')?.split(' ')).toContain('text-destructive-text');
      expect(screen.getByText('−$5.00').getAttribute('data-class')?.split(' ')).toContain('text-sm');
    });
    it('(s9) two, 500 and 250, USD: one summed line', () => {
      expect(totalCell([{ id: 'r1', amountMinor: 500 }, { id: 'r2', amountMinor: 250 }])).toBe('$20.00−$7.50');
      expect(screen.getAllByText(/−/)).toHaveLength(1);
    });
    it('(s9) one of 500, EUR order: both lines in EUR', () => {
      expect(totalCell([{ id: 'r1', amountMinor: 500 }], 'EUR')).toBe('€20.00−€5.00');
    });
    it('(s9) one of 500, XXX order: plain decimals, never "undefined"', () => {
      expect(totalCell([{ id: 'r1', amountMinor: 500 }], 'XXX')).toBe('20.00−5.00');
    });
  });

  it('(s17) the billing address cell', () => {
    render(<Table options={{ visible: ['billing'] }} items={[
      order({ id: 'us', billingAddress: { firstName: 'Liam', lastName: 'Walsh', address1: '770 Spring Court',
        city: 'Santa Fe', state: 'NM', postcode: '87595', country: 'US' } }),
      order({ id: 'cc', billingAddress: { country: 'US' } }),
      order({ id: 'none' }),
    ]} />);
    expect(Array.from(screen.getByTestId('store-order-billing-us').children, (line) => line.textContent))
      .toEqual(['770 Spring Court', 'Santa Fe, NM 87595', 'US']);
    expect(Array.from(screen.getByTestId('store-order-billing-cc').children, (line) => line.textContent)).toEqual(['US']);
    expect(screen.queryByTestId('store-order-billing-none')).toBeNull();
    expect(screen.getByTestId('order-table-row-none').textContent).toBe('');
    const [billing] = columnsOf({ visible: ['billing'] });
    expect(billing.sortValue).toBeUndefined();
    expect(billing.flex).toBe(2);
  });

  it('(s10) a customer without a name shows their email, then their id, and is still a chip', () => {
    const onFilterCustomer = vi.fn();
    render(<Table options={{ onFilterCustomer }} items={[order({ id: 'e', customer: { id: 'cus_e', email: 'e@x.test' } }),
      order({ id: 'i', customer: { id: 'cus_i' } })]} />);
    const emailChip = screen.getByTestId('store-order-customer-e');
    const idChip = screen.getByTestId('store-order-customer-i');
    expect(emailChip.getAttribute('aria-label')).toBe('Filter orders by e@x.test');
    expect(emailChip.textContent).toBe('e@x.test');
    expect(idChip.getAttribute('aria-label')).toBe('Filter orders by ID: cus_i');
    expect(screen.queryByText('Guest')).toBeNull();
    fireEvent.click(idChip);
    expect(onFilterCustomer).toHaveBeenCalledWith({ id: 'cus_i', name: undefined });
  });

  it('(s11) cashier and register show the id when the label is empty', () => {
    const columns = columnsOf({ visible: ['cashier', 'register'], cashierLabel: () => '', registerLabel: () => '' });
    render(<OrderTable columns={columns} getRowId={(o) => o.id} items={[order({ id: 'o', cashierId: 'u7', registerId: 'reg2' })]} />);
    const rowText = screen.getByTestId('order-table-row-o').textContent;
    expect(rowText).toContain('u7');
    expect(rowText).toContain('reg2');
  });

  it('(s12) a customer is an outlined rounded pill, and still a filter button', () => {
    const onFilterCustomer = vi.fn();
    const customer = { id: 'cus_9', name: 'Ana' };
    render(<Table options={{ onFilterCustomer }} items={[order({ id: 'a', customer })]} />);
    expect(classesOf(pillOf('Ana'))).toEqual(expect.arrayContaining(['rounded-full', 'border', 'border-border']));
    expect(classesOf(screen.getByText('Ana'))).toContain('text-sm');
    const button = screen.getByTestId('store-order-customer-a');
    expect(button.contains(pillOf('Ana'))).toBe(true);
    fireEvent.click(button);
    expect(onFilterCustomer).toHaveBeenCalledTimes(1);
    expect(onFilterCustomer).toHaveBeenCalledWith(customer);
  });

  it('(s13) a guest is a pill that does not filter', () => {
    render(<Table options={{ onFilterCustomer: vi.fn() }} items={[order({ id: 'g', customer: null })]} />);
    expect(classesOf(pillOf('Guest'))).toEqual(expect.arrayContaining(['rounded-full', 'border']));
    expect(screen.queryByRole('button', { name: 'Filter orders by Guest' })).toBeNull();
  });

  it('(s14) without onFilterCustomer a customer is still a pill, and not a button', () => {
    render(<Table items={[order({ id: 'a', customer: { id: 'cus_9', name: 'Ana' } })]} />);
    expect(classesOf(pillOf('Ana'))).toContain('rounded-full');
    expect(screen.queryByTestId('store-order-customer-a')).toBeNull();
  });

  it('(s15) a cashier is a pill, and an order with no cashier draws none', () => {
    render(<Table options={{ visible: ['cashier'], cashierLabel: (id) => (id === 'u1' ? 'Brenda Walsh' : undefined) }}
      items={[order({ id: 'c', cashierId: 'u1' }), order({ id: 'n' })]} />);
    expect(classesOf(pillOf('Brenda Walsh'))).toEqual(expect.arrayContaining(['rounded-full', 'border']));
    expect(screen.getByTestId('order-table-row-c').querySelector('[data-class*="rounded-full"]')).not.toBeNull();
    expect(screen.getByTestId('order-table-row-n').querySelector('[data-class*="rounded-full"]')).toBeNull();
  });

  it('(e) created_via is v2\'s 46 px centred column with no head text, still named Created Via', () => {
    const [column] = columnsOf({ visible: ['created_via'] });
    expect(column.hideHeader).toBe(true);
    expect(column.width).toBe(46);
    expect(column.align).toBe('center');
    expect(column.header).toBe('Created Via');
  });

  it('(f) created_via draws the host\'s glyph for a named word, v2\'s help glyph labelled with the word otherwise, and nothing without one', () => {
    const createdVia = (word: string) => (word === 'woocommerce-pos' ? { icon: <svg data-testid="glyph" />, label: 'POS Store' } : undefined);
    render(<Table options={{ visible: ['created_via'], createdVia }} items={[order({ id: 'p', createdVia: 'woocommerce-pos' }),
      order({ id: 'c', createdVia: 'checkout' }), order({ id: 'n' })]} />);
    const cell = screen.getByTestId('store-order-created-via-p');
    expect(cell.contains(screen.getByTestId('glyph'))).toBe(true);
    expect(screen.getByRole('button', { name: 'POS Store' })).toBe(cell);
    expect(screen.getByTestId('order-table-row-p').textContent).toBe('');
    const help = screen.getByTestId('store-order-created-via-c');
    expect(screen.getByRole('button', { name: 'checkout' })).toBe(help);
    expect(help.querySelectorAll('svg')).toHaveLength(1);
    expect(help.querySelector('svg')!.getAttribute('width')).toBe('18');
    expect(screen.getByTestId('order-table-row-c').textContent).toBe('');
    expect(screen.getByTestId('order-table-row-n').textContent).toBe('');
    expect(screen.getByTestId('order-table-row-n').querySelector('[data-testid^="store-order-created-via-"]')).toBeNull();
  });

  it('(f) without createdVia every word draws the help glyph labelled with the word', () => {
    render(<Table options={{ visible: ['created_via'] }} items={[order({ id: 'p', createdVia: 'woocommerce-pos' })]} />);
    expect(screen.getByRole('button', { name: 'woocommerce-pos' })).toBe(screen.getByTestId('store-order-created-via-p'));
    expect(screen.getByTestId('order-table-row-p').textContent).toBe('');
  });

  it('(f2) the help glyph\'s tooltip shows the word on focus', () => {
    render(<><Table options={{ visible: ['created_via'] }} items={[order({ id: 'c', createdVia: 'checkout' })]} /><PortalHost /></>);
    expect(screen.queryByText('checkout')).toBeNull();
    act(() => { fireEvent.focus(screen.getByTestId('store-order-created-via-c')); });
    expect(screen.getByText('checkout')).toBeTruthy();
  });

  it('(f3) the help glyph draws the active icon set\'s help glyph', () => {
    const table = <Table options={{ visible: ['created_via'] }} items={[order({ id: 'c', createdVia: 'checkout' })]} />;
    const { rerender } = render(table);
    const plain = screen.getByTestId('store-order-created-via-c').querySelector('svg')!.innerHTML;
    rerender(<IconSetProvider set={tablerIconSet}>{table}</IconSetProvider>);
    expect(screen.getByTestId('store-order-created-via-c').querySelector('svg')!.innerHTML).not.toBe(plain);
  });

  it('(f4) the created_via help glyph uses the muted foreground tone', () => {
    render(<Table options={{ visible: ['created_via'] }} items={[order({ id: 'c', createdVia: 'checkout' })]} />);
    const classes = screen.getByTestId('store-order-created-via-c').querySelector('svg')!.classList;
    expect(classes).toContain('text-muted-foreground');
    expect(classes).not.toContain('text-foreground');
  });

  it('(f5) the help glyph\'s tooltip shows the word after 150 ms of hover', () => {
    vi.useFakeTimers();
    try {
      render(<><Table options={{ visible: ['created_via'] }} items={[order({ id: 'c', createdVia: 'checkout' })]} /><PortalHost /></>);
      fireEvent.pointerEnter(screen.getByTestId('store-order-created-via-c'));
      act(() => { vi.advanceTimersByTime(149); });
      expect(screen.queryByText('checkout')).toBeNull();
      act(() => { vi.advanceTimersByTime(1); });
      expect(screen.getByText('checkout')).toBeTruthy();
    } finally {
      vi.useRealTimers();
    }
  });

  it('(f6) every created_via cell is a button trigger, named or not, with no image role', () => {
    const createdVia = (word: string) => (word === 'woocommerce-pos' ? { icon: <svg data-testid="glyph" />, label: 'POS Store' } : undefined);
    render(<Table options={{ visible: ['created_via'], createdVia }} items={[order({ id: 'p', createdVia: 'woocommerce-pos' }),
      order({ id: 'c', createdVia: 'checkout' })]} />);
    const pos = screen.getByTestId('store-order-created-via-p');
    const checkout = screen.getByTestId('store-order-created-via-c');
    expect(screen.getByRole('button', { name: 'POS Store' })).toBe(pos);
    expect(screen.getByRole('button', { name: 'checkout' })).toBe(checkout);
    expect(within(pos).queryAllByRole('img')).toHaveLength(0);
    expect(within(checkout).queryAllByRole('img')).toHaveLength(0);
  });

  it("(f7) the named glyph's tooltip shows the host's label on focus", () => {
    const createdVia = (word: string) => (word === 'woocommerce-pos' ? { icon: <svg data-testid="glyph" />, label: 'POS Store' } : undefined);
    render(<><Table options={{ visible: ['created_via'], createdVia }} items={[order({ id: 'p', createdVia: 'woocommerce-pos' })]} /><PortalHost /></>);
    expect(screen.queryByText('POS Store')).toBeNull();
    act(() => { fireEvent.focus(screen.getByTestId('store-order-created-via-p')); });
    expect(screen.getByText('POS Store')).toBeTruthy();
  });

  it('(f8) Enter on the created_via button is left to it and never opens the order', () => {
    const onOpen = vi.fn();
    render(<Table options={{ visible: ['created_via'] }} onOpen={onOpen} items={[order({ id: 'a', createdVia: 'checkout' }),
      order({ id: 'b', createdVia: 'checkout' })]} />);
    fireEvent.keyDown(screen.getByTestId('order-table-keyboard'), { key: 'ArrowDown' });
    fireEvent.keyDown(screen.getByTestId('store-order-created-via-b'), { key: 'Enter' });
    expect(onOpen).not.toHaveBeenCalled();
  });

  it("(f9) the trigger washes v2's muted accent fraction on hover", () => {
    render(<Table options={{ visible: ['created_via'] }} items={[order({ id: 'c', createdVia: 'checkout' })]} />);
    const classes = classesOf(screen.getByTestId('store-order-created-via-c'));
    expect(classes).toContain('web:hover:bg-accent/15');
    expect(classes).not.toContain('web:hover:bg-accent');
  });

  it('(g) the created_via head draws no text and is named Created Via', () => {
    render(<Table layout="table" options={{ visible: ['date_created', 'created_via', 'cashier'] }} items={[order({ id: 'a' })]} />);
    const head = screen.getByTestId('order-table-head-created_via');
    expect(head.textContent).toBe('');
    expect(screen.getByRole('columnheader', { name: 'Created Via' })).toBe(head);
    expect(screen.getAllByRole('columnheader').map((cell) => cell.textContent)).toEqual(['Date Created', '', 'Cashier']);
  });

  it('(s16) customer and cashier pills hold one truncated line', () => {
    const customerName = 'Alexandra Elizabeth Montgomery-Wellington Bennett';
    const cashierName = 'Christopher Sebastian Fitzgerald-Harrington Walsh';
    render(<Table options={{ visible: ['customer', 'cashier'], cashierLabel: () => cashierName }}
      items={[order({ id: 'a', customer: { id: 'cus_9', name: customerName }, cashierId: 'u1' })]} />);
    for (const name of [customerName, cashierName]) {
      const style = getComputedStyle(screen.getByText(name));
      expect(style.textOverflow).toBe('ellipsis');
      expect(style.whiteSpace).toBe('nowrap');
    }
  });
});
