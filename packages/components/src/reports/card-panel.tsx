/**
 * A Sales room card's figure in full: the side panel its head opens. Port of WCPOS v2
 * `screens/main/reports/panels/` (`panel.tsx`, `specs.ts`, `export-csv.ts`); copy is v2's
 * English. An unknown cost or margin shows `—`, never 0, as on the cards.
 */
import { useState, type JSX } from 'react';
import { ScrollView } from 'react-native';
import { minorUnitDigits, useFormatMoney } from '@tallyui/core';
import type { ReportOrder, ReportRefund, ReportTable } from '@tallyui/pos';
import { csvFromCells, type GroupRow, type Margin, type SalesFigures } from '@tallyui/pos';
import { cn } from '@tallyui/theme';
import { useT } from '../i18n';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '../ui/dialog';
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from '../ui/table';
import { Button } from '../ui/button';
import { Text } from '../ui/text';
import { OrdersChecklist } from './orders-checklist';
import { UNKNOWN, categoryLabel, channelLabel, ordersNote, paymentLabel, percent as formatPercent, productLabel, taxLabel } from './cards';

export type SalesPanelId = 'orders' | 'payments' | 'where-sold' | 'products' | 'categories' | 'brands' | 'taxes' | 'cashiers' | 'refunds';
export interface SalesCardPanelProps {
  /** The open card; null = closed. */
  card: SalesPanelId | null;
  figures: SalesFigures;
  currency: string;
  /** Names a cashier id (v2 useReportCashierNames); unresolved and '' read "Unknown". Pass the same function as SalesRoom's. */
  cashierName?: (id: string) => string | undefined;
  /** Every order in the period, including those left out, newest first as supplied by the host. */
  orders?: readonly ReportOrder[];
  /** Ids of orders left out of the figures. */
  leftOut?: ReadonlySet<string>;
  /** Receives the whole new set of left-out ids. */
  onLeftOutChange?: (ids: ReadonlySet<string>) => void;
  /** Formats the order's local time in the store zone, e.g. 14:05. */
  orderTime?: (order: ReportOrder) => string;
  /** Supplies the local number when the order has no reference. */
  orderReference?: (order: ReportOrder) => string;
  /** Formats the refund's local time in the store zone, e.g. 14:05. */
  refundTime?: (refund: ReportRefund) => string;
  /** The orders are still loading. */
  loading?: boolean;
  /** The period's refunds are still being read: the Refunds panel waits (v2 "Still loading refunds for this range"). */
  refundsLoading?: boolean;
  /** The scope line under the title, e.g. "Today · Front counter"; the app words it. */
  scope?: string;
  onClose: () => void;
  /** Export CSV shows only when given; receives the CSV text and v2's file name. */
  onExportCsv?: (csv: string, filename: string) => void;
  /** Shows Print report; receives the whole table and can return false to report failure. */
  onPrint?: (table: ReportTable) => Promise<boolean | void> | boolean | void;
  /** Disables Print report while the host is printing. */
  printing?: boolean;
}

const UNKNOWN_CASHIER = 'Unknown';
const TITLES: Record<SalesPanelId, string> = {
  payments: 'Sales by payment method', products: 'Top products', categories: 'Sales by category', taxes: 'Taxes collected',
  orders: 'Orders', brands: 'Sales by brand', cashiers: 'Sales by cashier', 'where-sold': 'Channels', refunds: 'Refunds',
};
const CSV_NAMES: Partial<Record<SalesPanelId, string>> = { 'where-sold': 'channels' };

/** The rows' margins summed (the panel sees rows, not lines): marginPct as marginOf computes it. */
function sumMargins(rows: readonly GroupRow[]): Margin {
  const sum: Margin = { costedNetMinor: 0, costMinor: 0, profitMinor: 0, marginPct: null, missingLines: 0, missingQuantity: 0 };
  for (const { margin } of rows) {
    sum.costedNetMinor += margin.costedNetMinor;
    sum.costMinor += margin.costMinor;
    sum.profitMinor += margin.profitMinor;
    sum.missingLines += margin.missingLines;
    sum.missingQuantity += margin.missingQuantity;
  }
  sum.marginPct = sum.costedNetMinor !== 0 ? sum.profitMinor / sum.costedNetMinor : null;
  return sum;
}

/** The panel's cells as shown (and exported): head, one line per row, the total row. */
function panelValues(card: SalesPanelId, { figures, currency, cashierName, orders, leftOut, orderTime, orderReference, refundTime }: SalesCardPanelProps, formatMoney: (minor: number) => string, t: ReturnType<typeof useT>) {
  const { totals } = figures;
  const divisor = 10 ** minorUnitDigits(currency);
  const money = (minor: number) => ({ cell: formatMoney(minor), raw: minor / divisor });
  const percent = (fraction: number) => ({ cell: formatPercent(fraction), raw: fraction * 100 });
  const share = (minor: number) => (totals.grossMinor === 0 ? '' : percent(minor / totals.grossMinor));
  // Cost and Profit are unknown when no item was costed.
  const margins = (margin: Margin, quantity: number) => {
    const costed = margin.missingQuantity < quantity;
    return [costed ? money(margin.costMinor) : UNKNOWN, costed ? money(margin.profitMinor) : UNKNOWN,
      margin.marginPct === null ? UNKNOWN : percent(margin.marginPct)];
  };
  const groupRow = (row: GroupRow, label: string) => [label, row.quantity, money(row.netMinor), ...margins(row.margin, row.quantity)];
  const groupTotal = (rows: GroupRow[], label: string) => [label, rows.reduce((sum, row) => sum + row.quantity, 0),
    money(rows.reduce((sum, row) => sum + row.netMinor, 0)), ...margins(totals.margin, totals.items)];
  switch (card) {
    case 'orders': return {
      head: ['Order', 'Time', 'Cashier', 'Paid by', 'Total', 'Counted'],
      keys: ['order', 'time', 'cashier', 'paid_by', 'total', 'counted'], source: orders ?? [],
      rows: (orders ?? []).map((order) => {
        const labels = order.payments.map(({ label, method }) => label || (method === 'cash' ? 'Cash' : 'Unknown'));
        const excluded = leftOut?.has(order.id);
        return [order.reference ? `#${order.reference}` : orderReference?.(order) || 'Unknown',
          orderTime?.(order) || 'Unknown', (order.cashierId && cashierName?.(order.cashierId)) || 'Unknown',
          labels.length ? [...new Set(labels)].join(', ') : order.needsPayment ? 'Unpaid' : 'Unknown',
          money(order.totalMinor), { cell: excluded ? 'No' : 'Yes', raw: excluded ? 'no' : 'yes' }];
      }),
      total: ['Counted', '', '', '', money(totals.grossMinor), ''],
    };
    case 'cashiers': return {
      head: ['Cashier', 'Orders', 'Avg order', 'Amount'],
      keys: ['cashier', 'orders', 'avg_order', 'amount'], source: figures.cashiers,
      rows: figures.cashiers.map((row) => [(row.key && cashierName?.(row.key)) || UNKNOWN_CASHIER, row.orders,
        money(Math.round(row.amountMinor / row.orders)), money(row.amountMinor)]),
      total: ['Total', totals.orderCount, money(totals.averageMinor), money(totals.grossMinor)],
    };
    case 'payments': return {
      head: ['Method', 'Orders', 'Amount', 'Share'],
      keys: ['method', 'orders', 'amount', 'share'], source: figures.payments.rows,
      rows: figures.payments.rows.map((row) => [paymentLabel(row, t), row.orders, money(row.amountMinor), share(row.amountMinor)]),
      total: ['Total', totals.orderCount, money(totals.grossMinor), ''],
    };
    case 'where-sold': {
      const { channel } = figures.whereSold;
      return {
        head: ['Channel', 'Orders', 'Amount', 'Share'],
        keys: ['channel', 'orders', 'amount', 'share'], source: channel,
        rows: channel.map((row) => [channelLabel(row, t), row.orders, money(row.amountMinor), percent(row.share)]),
        total: ['Total', channel.reduce((sum, row) => sum + row.orders, 0),
          money(channel.reduce((sum, row) => sum + row.amountMinor, 0)),
          totals.grossMinor === 0 ? '' : percent(channel.reduce((sum, row) => sum + row.share, 0))],
      };
    }
    case 'products': return {
      head: ['Product', 'Qty', 'Amount', 'Cost', 'Profit', 'Margin %'],
      keys: ['product', 'qty', 'amount', 'cost', 'profit', 'margin'], source: figures.products,
      rows: figures.products.map((row) => groupRow(row, productLabel(row, t))),
      total: groupTotal(figures.products, 'All products'),
    };
    case 'categories': {
      const categoryNet = figures.categories.reduce((sum, row) => sum + row.netMinor, 0);
      return {
        head: ['Category', 'Qty', 'Amount', 'Cost', 'Profit', 'Margin %', 'Share'],
        keys: ['category', 'qty', 'amount', 'cost', 'profit', 'margin', 'share'], source: figures.categories,
        rows: figures.categories.map((row) => [...groupRow(row, categoryLabel(row, t)), categoryNet === 0 ? '' : percent(row.netMinor / categoryNet)]),
        total: [...groupTotal(figures.categories, 'Total'), ''],
      };
    }
    case 'brands': {
      const brandNet = figures.brands.reduce((sum, row) => sum + row.netMinor, 0);
      const quantity = figures.brands.reduce((sum, row) => sum + row.quantity, 0);
      const sum = sumMargins(figures.brands);
      return {
        head: ['Brand', 'Qty', 'Amount', 'Cost', 'Profit', 'Margin %', 'Share'],
        keys: ['brand', 'qty', 'amount', 'cost', 'profit', 'margin', 'share'], source: figures.brands,
        rows: figures.brands.map((row) => [...groupRow(row, productLabel(row, t)), brandNet === 0 ? '' : percent(row.netMinor / brandNet)]),
        total: ['Total', quantity, money(brandNet), ...margins(sum, quantity), ''],
        costMissing: sum.missingLines > 0 ? ` · cost missing on ${sum.missingQuantity} of ${quantity} items` : '',
      };
    }
    case 'taxes': return {
      head: ['Rate', 'Net', 'Tax', 'Gross'],
      keys: ['rate', 'net', 'tax', 'gross'], source: figures.taxes,
      rows: [...figures.taxes.map((row) => [taxLabel(row, t), row.netMinor === null ? UNKNOWN : money(row.netMinor), money(row.taxMinor),
        row.netMinor === null ? UNKNOWN : money(row.netMinor + row.taxMinor)]),
        // Rounding is in gross, in no rate's net or tax: each column sums to its total.
        ...(totals.roundingMinor !== 0 ? [['Rounding', '', '', money(totals.roundingMinor)]] : [])],
      total: ['Total', money(totals.netMinor), money(totals.taxMinor), money(totals.grossMinor)],
    };
    case 'refunds': {
      const refunds = figures.refunds.rows ?? [];
      return {
        head: ['Order', 'Time', 'Reason', 'Amount'],
        keys: ['order', 'time', 'reason', 'amount'], source: refunds,
        rows: refunds.map((refund) => {
          const order = orders?.find(({ id }) => id === refund.orderId);
          return [(order && (order.reference ? `#${order.reference}` : orderReference?.(order)))
            || `#${typeof refund.orderReference === 'string' && refund.orderReference !== '' ? refund.orderReference : refund.orderId}`,
            refundTime?.(refund) || 'Unknown', refund.reason || UNKNOWN, money(Math.abs(refund.amountMinor))];
        }),
        total: ['Refunded', '', '', money(figures.refunds.amountMinor)],
      };
    }
  }
}

function panelCells(...args: Parameters<typeof panelValues>) {
  const { head, keys, rows, total, source, costMissing } = panelValues(...args);
  const types: ReportTable['types'] = keys.map((key) => ['amount', 'avg_order', 'net', 'tax', 'gross', 'total', 'cost', 'profit'].includes(key) ? 'money'
    : ['orders', 'qty', 'share', 'margin'].includes(key) ? 'number' : 'text');
  const line = (values: typeof total | (typeof rows)[number]) => ({
    cells: values.map((value) => typeof value === 'object' ? value.cell : String(value)),
    raw: values.map((value) => typeof value === 'object' ? (value.cell === '' ? '' : value.raw) : value === UNKNOWN ? '' : value),
  });
  const summary = line(total);
  const table: ReportTable = { head, keys, types, align: types.map((type, index) => index === 0 || type === 'text' ? 'left' : 'right'),
    rows: rows.map((row, index) => {
      const item = source[index];
      return { key: item ? ('id' in item ? item.id : 'method' in item ? item.method : item.key) : 'rounding', ...line(row) };
    }), total: summary.cells, totalRaw: summary.raw };
  return { table, costMissing };
}

// 9 px per character covers text-sm digits and currency letters, plus the px-2 padding (16 px).
const columnWidth = (longestCellLength: number) => longestCellLength * 9 + 16;

/** On screen a column is right-aligned only where the table's `align` (as Print and CSV) says right. */
function Cells({ cells, widths, align, head }: { cells: string[]; widths: number[]; align: ReportTable['align']; head?: boolean }): JSX.Element {
  const Cell = head ? TableHead : TableCell;
  return (
    <>
      {cells.map((cell, i) => (
        <Cell key={i} style={i === 0 ? { flex: 1, minWidth: 0 } : { width: widths[i] }} className="px-2 py-2">
          <Text numberOfLines={i === 0 ? 1 : undefined} className={cn(!head && 'text-sm', align[i] === 'right' && 'text-right tabular-nums')}>{cell}</Text>
        </Cell>
      ))}
    </>
  );
}

export function SalesCardPanel(props: SalesCardPanelProps): JSX.Element {
  const t = useT();
  const { card, figures, currency, scope, onClose, onExportCsv, onPrint, printing, leftOut, onLeftOutChange } = props;
  const [printState, setPrintState] = useState<{ card: SalesPanelId | null; status: 'idle' | 'printing' | 'error' }>({ card, status: 'idle' });
  if (printState.card !== card) setPrintState({ card, status: 'idle' });
  const formatMoney = useFormatMoney();
  const money = (minor: number) => formatMoney({ amount: minor, currency }) ?? '';
  const { totals } = figures;
  const panel = card === null ? null : panelCells(card, props, money, t);
  const cells = panel?.table;
  const waiting = (card === 'orders' && props.loading) || (card === 'refunds' && props.refundsLoading);
  const excluded = card === 'orders' ? cells?.rows.filter(({ key }) => leftOut?.has(String(key))).length ?? 0 : 0;
  const lines = cells ? [cells.head, ...cells.rows.map((row) => row.cells), cells.total] : [];
  const widths = card === 'orders' ? [] : (cells?.head ?? []).map((_, i) => columnWidth(Math.max(...lines.map((line) => line[i]?.length ?? 0))));
  const costMissing = (card === 'products' || card === 'categories') && totals.margin.missingLines > 0
    ? ` · cost missing on ${totals.margin.missingQuantity} of ${totals.items} items` : '';

  return (
    <Dialog open={card !== null} onOpenChange={(open) => !open && onClose()}>
      {card !== null && cells && (
        <DialogContent side="right" testID="detail-panel" className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>{TITLES[card]}</DialogTitle>
            {scope && <DialogDescription testID="detail-panel-scope">{scope}</DialogDescription>}
          </DialogHeader>
          {waiting ? (card === 'orders' ? <Text testID="orders-panel-loading">Loading...</Text>
            : <Text testID="refunds-panel-loading">Still loading refunds for this range</Text>) : card === 'orders' ? (
            <OrdersChecklist rows={cells.rows} leftOut={leftOut} excluded={excluded} onLeftOutChange={onLeftOutChange} />
          ) : <Table testID="detail-panel-table" className="flex-1">
            <TableHeader><TableRow><Cells cells={cells.head} widths={widths} align={cells.align} head /></TableRow></TableHeader>
            <ScrollView className="flex-1">
              <TableBody>
                {card === 'brands' && figures.brands.length === 0 && (
                  <TableRow testID="detail-panel-empty-row">
                    <TableCell className="flex-1 px-2 py-2">
                      <Text testID="detail-panel-empty" className="text-sm text-muted-foreground">No brands on these products</Text>
                    </TableCell>
                  </TableRow>
                )}
                {cells.rows.map((row, i) => <TableRow key={i} testID={`detail-panel-row-${i}`}><Cells cells={row.cells} widths={widths} align={cells.align} /></TableRow>)}
              </TableBody>
            </ScrollView>
            <TableFooter><TableRow testID="detail-panel-total" className="border-0"><Cells cells={cells.total} widths={widths} align={cells.align} /></TableRow></TableFooter>
          </Table>}
          {onPrint && printState.status === 'error' && <Text testID="detail-panel-error" className="text-destructive text-sm">Could not print. Try again.</Text>}
          <DialogFooter testID="detail-panel-footer" className="flex-row items-center gap-2">
            <Text testID="detail-panel-status" className="flex-1 text-sm text-muted-foreground">
              {card === 'orders' ? `${cells.rows.length - excluded} of ${cells.rows.length} counted${excluded ? ' · the numbers follow' : ''}`
                : `${ordersNote(totals.orderCount, t)} · ${money(totals.grossMinor)}${panel?.costMissing ?? costMissing}`}
            </Text>
            <Button testID="detail-panel-close" variant="outline" className="min-h-11" onPress={onClose}><Text>Close</Text></Button>
            {onExportCsv && !waiting && (
              <Button testID="detail-panel-export" variant="outline" className="min-h-11"
                onPress={() => onExportCsv(csvFromCells(lines), `sales-${CSV_NAMES[card] ?? card}-${figures.range.from}-${figures.range.to}.csv`)}>
                <Text>Export CSV</Text>
              </Button>
            )}
            {onPrint && (
              <Button testID="detail-panel-print" className="min-h-11" disabled={waiting || printing || printState.status === 'printing'} onPress={async () => {
                const pending = { card, status: 'printing' } as const;
                setPrintState(pending);
                let status: 'idle' | 'error';
                try { status = await onPrint(cells) === false ? 'error' : 'idle'; }
                catch { status = 'error'; }
                setPrintState((current) => current === pending ? { card, status } : current);
              }}><Text>Print report</Text></Button>
            )}
          </DialogFooter>
        </DialogContent>
      )}
    </Dialog>
  );
}
