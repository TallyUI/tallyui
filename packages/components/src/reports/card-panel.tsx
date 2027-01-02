/**
 * A Sales room card's figure in full: the side panel its head opens. Port of WCPOS v2
 * `screens/main/reports/panels/` (`panel.tsx`, `specs.ts`, `export-csv.ts`); copy is v2's
 * English. An unknown cost or margin shows `—`, never 0, as on the cards.
 */
import { useState, type JSX } from 'react';
import { Pressable, ScrollView } from 'react-native';
import { minorUnitDigits, useFormatMoney } from '@tallyui/core';
import type { PosRefund, ReportOrder, ReportRefund, ReportTable } from '@tallyui/pos';
import { csvFromCells, refundPartsOf, refundRowAmount, type GroupRow, type Margin, type SalesFigures } from '@tallyui/pos';
import { cn } from '@tallyui/theme';
import { useT } from '../i18n';
import { usePreventedEnter } from '../lib/prevented-enter';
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
  /** Till refund records for the orders behind the refund rows: refunded in this period or, on a store without dated refunds, this period's orders refunded on any day. */
  refunds?: readonly PosRefund[];
  /** The orders are still loading. */
  loading?: boolean;
  /** The period's refunds are still being read: the Refunds panel waits (v2 "Still loading refunds for this range"). */
  refundsLoading?: boolean;
  /** Makes each row of the Refunds panel open its order: receives the refund's `orderId` (the store's id, or the till's own). Without it the rows cannot be pressed. */
  onOpenOrder?: (orderId: string) => void;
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

const TITLE_KEYS: Record<SalesPanelId, string> = {
  payments: 'card_panel.title_payments', products: 'sales_cards.card_products', categories: 'card_panel.title_categories', taxes: 'card_panel.title_taxes',
  orders: 'sales_cards.card_orders', brands: 'card_panel.title_brands', cashiers: 'card_panel.title_cashiers', 'where-sold': 'card_panel.title_where_sold', refunds: 'sales_cards.card_refunds',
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
      head: [t('card_panel.col_order'), t('card_panel.col_time'), t('card_panel.col_cashier'), t('card_panel.col_paid_by'), t('common.total'), t('card_panel.col_counted')],
      keys: ['order', 'time', 'cashier', 'paid_by', 'total', 'counted'], source: orders ?? [],
      rows: (orders ?? []).map((order) => {
        const labels = order.payments.map(({ label, method }) => label || (method === 'cash' ? t('common.cash') : t('sales_cards.unknown')));
        const excluded = leftOut?.has(order.id);
        return [order.reference ? `#${order.reference}` : orderReference?.(order) || t('sales_cards.unknown'),
          orderTime?.(order) || t('sales_cards.unknown'), (order.cashierId && cashierName?.(order.cashierId)) || t('sales_cards.unknown'),
          labels.length ? [...new Set(labels)].join(', ') : order.needsPayment ? t('sales_cards.unpaid') : t('sales_cards.unknown'),
          money(order.totalMinor), { cell: excluded ? t('card_panel.no') : t('card_panel.yes'), raw: excluded ? 'no' : 'yes' }];
      }),
      total: [t('card_panel.total_counted'), '', '', '', money(totals.grossMinor), ''],
    };
    case 'cashiers': return {
      head: [t('card_panel.col_cashier'), t('card_panel.col_orders'), t('card_panel.col_avg_order'), t('common.amount')],
      keys: ['cashier', 'orders', 'avg_order', 'amount'], source: figures.cashiers,
      rows: figures.cashiers.map((row) => [(row.key && cashierName?.(row.key)) || t('sales_cards.unknown'), row.orders,
        money(Math.round(row.amountMinor / row.orders)), money(row.amountMinor)]),
      total: [t('common.total'), totals.orderCount, money(totals.averageMinor), money(totals.grossMinor)],
    };
    case 'payments': return {
      head: [t('card_panel.col_method'), t('card_panel.col_orders'), t('common.amount'), t('card_panel.col_share')],
      keys: ['method', 'orders', 'amount', 'share'], source: figures.payments.rows,
      rows: figures.payments.rows.map((row) => [paymentLabel(row, t), row.orders, money(row.amountMinor), share(row.amountMinor)]),
      total: [t('common.total'), totals.orderCount, money(totals.grossMinor), ''],
    };
    case 'where-sold': {
      const { channel } = figures.whereSold;
      return {
        head: [t('card_panel.col_channel'), t('card_panel.col_orders'), t('common.amount'), t('card_panel.col_share')],
        keys: ['channel', 'orders', 'amount', 'share'], source: channel,
        rows: channel.map((row) => [channelLabel(row, t), row.orders, money(row.amountMinor), percent(row.share)]),
        total: [t('common.total'), channel.reduce((sum, row) => sum + row.orders, 0),
          money(channel.reduce((sum, row) => sum + row.amountMinor, 0)),
          totals.grossMinor === 0 ? '' : percent(channel.reduce((sum, row) => sum + row.share, 0))],
      };
    }
    case 'products': return {
      head: [t('card_panel.col_product'), t('card_panel.col_qty'), t('common.amount'), t('card_panel.col_cost'), t('card_panel.col_profit'), t('sales_cards.margin_pct')],
      keys: ['product', 'qty', 'amount', 'cost', 'profit', 'margin'], source: figures.products,
      rows: figures.products.map((row) => groupRow(row, productLabel(row, t))),
      total: groupTotal(figures.products, t('card_panel.total_all_products')),
    };
    case 'categories': {
      const categoryNet = figures.categories.reduce((sum, row) => sum + row.netMinor, 0);
      return {
        head: [t('common.category'), t('card_panel.col_qty'), t('common.amount'), t('card_panel.col_cost'), t('card_panel.col_profit'), t('sales_cards.margin_pct'), t('card_panel.col_share')],
        keys: ['category', 'qty', 'amount', 'cost', 'profit', 'margin', 'share'], source: figures.categories,
        rows: figures.categories.map((row) => [...groupRow(row, categoryLabel(row, t)), categoryNet === 0 ? '' : percent(row.netMinor / categoryNet)]),
        total: [...groupTotal(figures.categories, t('common.total')), ''],
      };
    }
    case 'brands': {
      const brandNet = figures.brands.reduce((sum, row) => sum + row.netMinor, 0);
      const quantity = figures.brands.reduce((sum, row) => sum + row.quantity, 0);
      const sum = sumMargins(figures.brands);
      return {
        head: [t('common.brand'), t('card_panel.col_qty'), t('common.amount'), t('card_panel.col_cost'), t('card_panel.col_profit'), t('sales_cards.margin_pct'), t('card_panel.col_share')],
        keys: ['brand', 'qty', 'amount', 'cost', 'profit', 'margin', 'share'], source: figures.brands,
        rows: figures.brands.map((row) => [...groupRow(row, productLabel(row, t)), brandNet === 0 ? '' : percent(row.netMinor / brandNet)]),
        total: [t('common.total'), quantity, money(brandNet), ...margins(sum, quantity), ''],
        costMissing: sum.missingLines > 0 ? `${t('common.detail_separator')}${t('card_panel.cost_missing', { missing: sum.missingQuantity, count: quantity })}` : '',
      };
    }
    case 'taxes': return {
      head: [t('card_panel.col_rate'), t('sales_cards.net'), t('sales_cards.tax'), t('sales_cards.gross')],
      keys: ['rate', 'net', 'tax', 'gross'], source: figures.taxes,
      rows: [...figures.taxes.map((row) => [taxLabel(row, t), row.netMinor === null ? UNKNOWN : money(row.netMinor), money(row.taxMinor),
        row.netMinor === null ? UNKNOWN : money(row.netMinor + row.taxMinor)]),
        // Rounding is in gross, in no rate's net or tax: each column sums to its total.
        ...(totals.roundingMinor !== 0 ? [[t('sales_cards.rounding'), '', '', money(totals.roundingMinor)]] : [])],
      total: [t('common.total'), money(totals.netMinor), money(totals.taxMinor), money(totals.grossMinor)],
    };
    case 'refunds': {
      const orderLabel = (refund: Pick<ReportRefund, 'orderId' | 'orderReference'>) => {
        const order = orders?.find(({ id }) => id === refund.orderId);
        return (order && (order.reference ? `#${order.reference}` : orderReference?.(order)))
          || `#${typeof refund.orderReference === 'string' && refund.orderReference !== '' ? refund.orderReference : refund.orderId}`;
      };
      if (totals.refundBasis === 'embedded') {
        const refunds = figures.refunds.embedded?.rows ?? [];
        return {
          head: [t('card_panel.col_order'), t('common.amount')],
          keys: ['order', 'amount'], source: refunds,
          rows: refunds.map((refund) => [orderLabel(refund), money(refund.amountMinor)]),
          total: [t('card_panel.total_refunded_on_sales'), money(totals.embeddedRefundsMinor)],
          exportedTotalLabel: t('sales_cards.refunds_on_sales'),
        };
      }
      const refunds = figures.refunds.rows ?? [];
      return {
        head: [t('card_panel.col_order'), t('card_panel.col_time'), t('card_panel.col_reason'), t('common.amount')],
        keys: ['order', 'time', 'reason', 'amount'], source: refunds,
        rows: refunds.map((refund) => {
          const amount = refundRowAmount(refund);
          const reason = amount === undefined ? t('card_panel.refund_uncounted')
            : refund.kind === 'correction' ? t('card_panel.refund_reversed') + (refund.reason ? t('common.detail_separator') + refund.reason : '')
            : refund.reason || UNKNOWN;
          return [orderLabel(refund), refundTime?.(refund) || t('sales_cards.unknown'), reason, amount === undefined ? UNKNOWN : money(amount)];
        }),
        total: [t('sales_cards.refunded'), '', '', money(figures.refunds.amountMinor)],
      };
    }
  }
}

function panelCells(...args: Parameters<typeof panelValues>) {
  const { head, keys, rows, total, source, costMissing, exportedTotalLabel } = panelValues(...args);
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
  // Print and CSV leave the sentence under the table behind, so their total row carries it.
  const exported: ReportTable = exportedTotalLabel === undefined ? table : { ...table,
    total: [exportedTotalLabel, ...table.total.slice(1)], totalRaw: [exportedTotalLabel, ...table.totalRaw.slice(1)] };
  return { table, exported, costMissing };
}

// 9 px per character covers text-sm digits and currency letters, plus the px-2 padding (16 px).
const columnWidth = (longestCellLength: number) => longestCellLength * 9 + 16;
const tableLines = (table: ReportTable) => [table.head, ...table.rows.map((row) => row.cells), table.total];

/** On screen a column is right-aligned only where the table's `align` (as Print and CSV) says right. `open` makes the first cell's text a button. */
function Cells({ cells, widths, align, head, open }: { cells: string[]; widths: number[]; align: ReportTable['align']; head?: boolean; open?: { label: string; testID: string; onPress: () => void } }): JSX.Element {
  const Cell = head ? TableHead : TableCell;
  return (
    <>
      {cells.map((cell, i) => (
        <Cell key={i} style={i === 0 ? { flex: 1, minWidth: 0 } : { width: widths[i] }} className={cn('px-2 py-2', open && 'justify-center')}>
          {open && i === 0 ? <Pressable accessibilityRole="button" accessibilityLabel={open.label} testID={open.testID} onPress={open.onPress}>
            <Text numberOfLines={1} className="text-sm text-primary">{cell}</Text>
          </Pressable> : <Text numberOfLines={i === 0 ? 1 : undefined} className={cn(!head && 'text-sm', align[i] === 'right' && 'text-right tabular-nums')}>{cell}</Text>}
        </Cell>
      ))}
    </>
  );
}

export function SalesCardPanel(props: SalesCardPanelProps): JSX.Element {
  const t = useT();
  const { card, figures, currency, scope, onClose, onExportCsv, onPrint, printing, leftOut, onLeftOutChange, onOpenOrder } = props;
  const enter = usePreventedEnter();
  const [printState, setPrintState] = useState<{ card: SalesPanelId | null; status: 'idle' | 'printing' | 'error' }>({ card, status: 'idle' });
  if (printState.card !== card) setPrintState({ card, status: 'idle' });
  const formatMoney = useFormatMoney();
  const money = (minor: number) => formatMoney({ amount: minor, currency }) ?? '';
  const { totals } = figures;
  const panel = card === null ? null : panelCells(card, props, money, t);
  const cells = panel?.table;
  const exported = panel?.exported;
  const waiting = (card === 'orders' && props.loading) || (card === 'refunds' && props.refundsLoading);
  const onSales = totals.refundBasis === 'embedded';
  // A bad row in the table says so itself; this counts the ones the table cannot show.
  const uncounted = card === 'refunds' && !waiting
    ? (totals.uncountedRefunds ?? 0) - (onSales ? 0 : (figures.refunds.rows ?? []).filter((row) => refundRowAmount(row) === undefined).length) : 0;
  const refundRows = card === 'refunds' ? (onSales ? figures.refunds.embedded?.rows : figures.refunds.rows) : undefined;
  let owedMinor = 0;
  let unconfirmedMinor = 0;
  if (card === 'refunds' && !waiting && props.refunds) {
    for (const orderId of new Set(refundRows?.map((row) => row.orderId))) {
      const parts = refundPartsOf(props.refunds, orderId);
      for (const part of parts.owed) owedMinor += part.amountMinor;
      unconfirmedMinor += parts.unconfirmedMinor;
    }
  }
  const excluded = card === 'orders' ? cells?.rows.filter(({ key }) => leftOut?.has(String(key))).length ?? 0 : 0;
  const lines = cells ? tableLines(cells) : [];
  const widths = card === 'orders' ? [] : (cells?.head ?? []).map((_, i) => columnWidth(Math.max(...lines.map((line) => line[i]?.length ?? 0))));
  const costMissing = (card === 'products' || card === 'categories') && totals.margin.missingLines > 0
    ? `${t('common.detail_separator')}${t('card_panel.cost_missing', { missing: totals.margin.missingQuantity, count: totals.items })}` : '';

  return (
    <Dialog open={card !== null} onOpenChange={(open) => !open && onClose()}>
      {card !== null && cells && exported && (
        <DialogContent side="right" testID="detail-panel" className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>{t(TITLE_KEYS[card])}</DialogTitle>
            {scope && <DialogDescription testID="detail-panel-scope">{scope}</DialogDescription>}
          </DialogHeader>
          {waiting ? (card === 'orders' ? <Text testID="orders-panel-loading">{t('card_panel.loading')}</Text>
            : <Text testID="refunds-panel-loading">{t('card_panel.refunds_loading')}</Text>) : card === 'orders' ? (
            <OrdersChecklist rows={cells.rows} leftOut={leftOut} excluded={excluded} onLeftOutChange={onLeftOutChange} />
          ) : <Table testID="detail-panel-table" className="flex-1">
            <TableHeader><TableRow><Cells cells={cells.head} widths={widths} align={cells.align} head /></TableRow></TableHeader>
            <ScrollView className="flex-1">
              <TableBody>
                {card === 'brands' && figures.brands.length === 0 && (
                  <TableRow testID="detail-panel-empty-row">
                    <TableCell className="flex-1 px-2 py-2">
                      <Text testID="detail-panel-empty" className="text-sm text-muted-foreground">{t('sales_cards.no_brands')}</Text>
                    </TableCell>
                  </TableRow>
                )}
                {cells.rows.map((row, i) => {
                  const testID = `detail-panel-row-${i}`;
                  const orderId = refundRows?.[i]?.orderId;
                  if (!onOpenOrder || orderId === undefined) return <TableRow key={i} testID={testID}><Cells cells={row.cells} widths={widths} align={cells.align} /></TableRow>;
                  const open = () => onOpenOrder(orderId);
                  // As the customers list's row: a pointer target only (focusable={false} for Android, #2013); the button in it is the keyboard and screen-reader way in.
                  return <Pressable key={i} role="row" testID={testID} tabIndex={-1} focusable={false} accessible={false}
                    {...enter.rowProps} onPress={(event) => { if (enter.isPrevented(event)) return; open(); }}
                    className="flex min-h-11 flex-row border-b border-border web:transition-colors web:hover:bg-muted/50 active:bg-accent">
                    <Cells cells={row.cells} widths={widths} align={cells.align}
                      open={{ label: t('orders.open_order_label', { reference: row.cells[0] }), testID: `${testID}-open`, onPress: open }} />
                  </Pressable>;
                })}
              </TableBody>
            </ScrollView>
            <TableFooter><TableRow testID="detail-panel-total" className="border-0"><Cells cells={cells.total} widths={widths} align={cells.align} /></TableRow></TableFooter>
          </Table>}
          {card === 'refunds' && onSales && !waiting && <Text testID="refunds-panel-basis" className="text-sm text-muted-foreground">
            {t('sales_cards.refunds_on_sales')}</Text>}
          {uncounted > 0 && <Text testID="refunds-panel-uncounted" className="text-sm text-muted-foreground">
            {t('sales_cards.refunds_uncounted', { count: uncounted })}</Text>}
          {card === 'refunds' && !waiting && !!totals.unscopedRefunds && (
            <Text testID="refunds-panel-unscoped" className="text-sm text-muted-foreground">
              {t('sales_cards.refunds_unscoped', { count: totals.unscopedRefunds })}</Text>
          )}
          {card === 'refunds' && !waiting && !!totals.unreadableRefundOrders && (
            <Text testID="refunds-panel-orders-unreadable" className="text-sm text-muted-foreground">
              {t('sales_cards.refund_orders_unreadable', { count: totals.unreadableRefundOrders })}</Text>
          )}
          {owedMinor > 0 && <Text testID="refunds-panel-owed" className="text-sm text-muted-foreground">
            {t('orders.refund_owed_amount', { amount: money(owedMinor) })}</Text>}
          {unconfirmedMinor > 0 && <Text testID="refunds-panel-unconfirmed" className="text-sm text-muted-foreground">
            {t('orders.refund_not_confirmed_amount', { amount: money(unconfirmedMinor) })}</Text>}
          {onPrint && printState.status === 'error' && <Text testID="detail-panel-error" className="text-destructive text-sm">{t('card_panel.print_failed')}</Text>}
          <DialogFooter testID="detail-panel-footer" className="flex-row items-center gap-2">
            <Text testID="detail-panel-status" className="flex-1 text-sm text-muted-foreground">
              {card === 'orders' ? `${t('card_panel.counted', { count: cells.rows.length - excluded, total: cells.rows.length })}${excluded ? `${t('common.detail_separator')}${t('card_panel.numbers_follow')}` : ''}`
                : `${ordersNote(totals.orderCount, t)}${t('common.detail_separator')}${money(totals.grossMinor)}${panel?.costMissing ?? costMissing}`}
            </Text>
            <Button testID="detail-panel-close" variant="outline" className="min-h-11" onPress={onClose}><Text className="text-base">{t('common.close')}</Text></Button>
            {onExportCsv && !waiting && (
              <Button testID="detail-panel-export" variant="outline" className="min-h-11"
                onPress={() => onExportCsv(csvFromCells(tableLines(exported)), `sales-${CSV_NAMES[card] ?? card}-${figures.range.from}-${figures.range.to}.csv`)}>
                <Text className="text-base">{t('card_panel.export_csv')}</Text>
              </Button>
            )}
            {onPrint && (
              <Button testID="detail-panel-print" className="min-h-11" disabled={waiting || printing || printState.status === 'printing'} onPress={async () => {
                const pending = { card, status: 'printing' } as const;
                setPrintState(pending);
                let status: 'idle' | 'error';
                try { status = await onPrint(exported) === false ? 'error' : 'idle'; }
                catch { status = 'error'; }
                setPrintState((current) => current === pending ? { card, status } : current);
              }}><Text className="text-base">{t('card_panel.print_report')}</Text></Button>
            )}
          </DialogFooter>
        </DialogContent>
      )}
    </Dialog>
  );
}
