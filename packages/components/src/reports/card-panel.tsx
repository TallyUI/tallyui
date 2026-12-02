/**
 * A Sales room card's figure in full: the side panel its head opens. Port of WCPOS v2
 * `screens/main/reports/panels/` (`panel.tsx`, `specs.ts`, `export-csv.ts`); copy is v2's
 * English. An unknown cost or margin shows `—`, never 0, as on the cards.
 */
import type { JSX } from 'react';
import { ScrollView } from 'react-native';
import { useFormatMoney } from '@tallyui/core';
import { csvFromCells, type GroupRow, type Margin, type SalesFigures } from '@tallyui/pos';
import { cn } from '@tallyui/theme';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '../ui/dialog';
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from '../ui/table';
import { Button } from '../ui/button';
import { Text } from '../ui/text';
import { UNKNOWN, categoryLabel, channelLabel, ordersNote, paymentLabel, percent, productLabel, taxLabel } from './cards';

export type SalesPanelId = 'payments' | 'where-sold' | 'products' | 'categories' | 'brands' | 'taxes' | 'cashiers';
export interface SalesCardPanelProps {
  /** The open card; null = closed. */
  card: SalesPanelId | null;
  figures: SalesFigures;
  currency: string;
  /** Names a cashier id (v2 useReportCashierNames); unresolved and '' read "Unknown". Pass the same function as SalesRoom's. */
  cashierName?: (id: string) => string | undefined;
  /** The scope line under the title, e.g. "Today · Front counter"; the app words it. */
  scope?: string;
  onClose: () => void;
  /** Export CSV shows only when given; receives the CSV text and v2's file name. */
  onExportCsv?: (csv: string, filename: string) => void;
}

const UNKNOWN_CASHIER = 'Unknown';
const TITLES: Record<SalesPanelId, string> = {
  payments: 'Sales by payment method', products: 'Top products', categories: 'Sales by category', taxes: 'Taxes collected',
  brands: 'Sales by brand', cashiers: 'Sales by cashier', 'where-sold': 'Channels',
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
function panelCells(card: SalesPanelId, figures: SalesFigures, money: (minor: number) => string, cashierName: SalesCardPanelProps['cashierName']) {
  const { totals } = figures;
  const share = (minor: number) => (totals.grossMinor === 0 ? '' : percent(minor / totals.grossMinor));
  // Cost and Profit are unknown when no item was costed.
  const margins = (margin: Margin, quantity: number) => {
    const costed = margin.missingQuantity < quantity;
    return [costed ? money(margin.costMinor) : UNKNOWN, costed ? money(margin.profitMinor) : UNKNOWN,
      margin.marginPct === null ? UNKNOWN : percent(margin.marginPct)];
  };
  const groupRow = (row: GroupRow, label: string) => [label, String(row.quantity), money(row.netMinor), ...margins(row.margin, row.quantity)];
  const groupTotal = (rows: GroupRow[], label: string) => [label, String(rows.reduce((sum, row) => sum + row.quantity, 0)),
    money(rows.reduce((sum, row) => sum + row.netMinor, 0)), ...margins(totals.margin, totals.items)];
  switch (card) {
    case 'cashiers': return {
      head: ['Cashier', 'Orders', 'Avg order', 'Amount'],
      rows: figures.cashiers.map((row) => [(row.key && cashierName?.(row.key)) || UNKNOWN_CASHIER, String(row.orders),
        money(Math.round(row.amountMinor / row.orders)), money(row.amountMinor)]),
      total: ['Total', String(totals.orderCount), money(totals.averageMinor), money(totals.grossMinor)],
    };
    case 'payments': return {
      head: ['Method', 'Orders', 'Amount', 'Share'],
      rows: figures.payments.rows.map((row) => [paymentLabel(row), String(row.orders), money(row.amountMinor), share(row.amountMinor)]),
      total: ['Total', String(totals.orderCount), money(totals.grossMinor), ''],
    };
    case 'where-sold': {
      const { channel } = figures.whereSold;
      return {
        head: ['Channel', 'Orders', 'Amount', 'Share'],
        rows: channel.map((row) => [channelLabel(row), String(row.orders), money(row.amountMinor), percent(row.share)]),
        total: ['Total', String(channel.reduce((sum, row) => sum + row.orders, 0)),
          money(channel.reduce((sum, row) => sum + row.amountMinor, 0)),
          totals.grossMinor === 0 ? '' : percent(channel.reduce((sum, row) => sum + row.share, 0))],
      };
    }
    case 'products': return {
      head: ['Product', 'Qty', 'Amount', 'Cost', 'Profit', 'Margin %'],
      rows: figures.products.map((row) => groupRow(row, productLabel(row))),
      total: groupTotal(figures.products, 'All products'),
    };
    case 'categories': {
      const categoryNet = figures.categories.reduce((sum, row) => sum + row.netMinor, 0);
      return {
        head: ['Category', 'Qty', 'Amount', 'Cost', 'Profit', 'Margin %', 'Share'],
        rows: figures.categories.map((row) => [...groupRow(row, categoryLabel(row)), categoryNet === 0 ? '' : percent(row.netMinor / categoryNet)]),
        total: [...groupTotal(figures.categories, 'Total'), ''],
      };
    }
    case 'brands': {
      const brandNet = figures.brands.reduce((sum, row) => sum + row.netMinor, 0);
      const quantity = figures.brands.reduce((sum, row) => sum + row.quantity, 0);
      const sum = sumMargins(figures.brands);
      return {
        head: ['Brand', 'Qty', 'Amount', 'Cost', 'Profit', 'Margin %', 'Share'],
        rows: figures.brands.map((row) => [...groupRow(row, productLabel(row)), brandNet === 0 ? '' : percent(row.netMinor / brandNet)]),
        total: ['Total', String(quantity), money(brandNet), ...margins(sum, quantity), ''],
        costMissing: sum.missingLines > 0 ? ` · cost missing on ${sum.missingQuantity} of ${quantity} items` : '',
      };
    }
    case 'taxes': return {
      head: ['Rate', 'Net', 'Tax', 'Gross'],
      rows: [...figures.taxes.map((row) => [taxLabel(row), row.netMinor === null ? UNKNOWN : money(row.netMinor), money(row.taxMinor),
        row.netMinor === null ? UNKNOWN : money(row.netMinor + row.taxMinor)]),
        // Rounding is in gross, in no rate's net or tax: each column sums to its total.
        ...(totals.roundingMinor !== 0 ? [['Rounding', '', '', money(totals.roundingMinor)]] : [])],
      total: ['Total', money(totals.netMinor), money(totals.taxMinor), money(totals.grossMinor)],
    };
  }
}

// 9 px per character covers text-sm digits and currency letters, plus the px-2 padding (16 px).
const columnWidth = (longestCellLength: number) => longestCellLength * 9 + 16;

function Cells({ cells, widths, head }: { cells: string[]; widths: number[]; head?: boolean }): JSX.Element {
  const Cell = head ? TableHead : TableCell;
  return (
    <>
      {cells.map((cell, i) => (
        <Cell key={i} style={i === 0 ? { flex: 1, minWidth: 0 } : { width: widths[i] }} className="px-2 py-2">
          <Text numberOfLines={i === 0 ? 1 : undefined} className={cn(!head && 'text-sm', i > 0 && 'text-right tabular-nums')}>{cell}</Text>
        </Cell>
      ))}
    </>
  );
}

export function SalesCardPanel({ card, figures, currency, cashierName, scope, onClose, onExportCsv }: SalesCardPanelProps): JSX.Element {
  const formatMoney = useFormatMoney();
  const money = (minor: number) => formatMoney({ amount: minor, currency }) ?? '';
  const { totals } = figures;
  const cells = card === null ? null : panelCells(card, figures, money, cashierName);
  const lines = cells ? [cells.head, ...cells.rows, cells.total] : [];
  const widths = (cells?.head ?? []).map((_, i) => columnWidth(Math.max(...lines.map((line) => line[i]?.length ?? 0))));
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
          <Table testID="detail-panel-table" className="flex-1">
            <TableHeader><TableRow><Cells cells={cells.head} widths={widths} head /></TableRow></TableHeader>
            <ScrollView className="flex-1">
              <TableBody>
                {card === 'brands' && figures.brands.length === 0 && (
                  <TableRow testID="detail-panel-empty-row">
                    <TableCell className="flex-1 px-2 py-2">
                      <Text testID="detail-panel-empty" className="text-sm text-muted-foreground">No brands on these products</Text>
                    </TableCell>
                  </TableRow>
                )}
                {cells.rows.map((row, i) => <TableRow key={i} testID={`detail-panel-row-${i}`}><Cells cells={row} widths={widths} /></TableRow>)}
              </TableBody>
            </ScrollView>
            <TableFooter><TableRow testID="detail-panel-total" className="border-0"><Cells cells={cells.total} widths={widths} /></TableRow></TableFooter>
          </Table>
          <DialogFooter testID="detail-panel-footer" className="flex-row items-center gap-2">
            <Text testID="detail-panel-status" className="flex-1 text-sm text-muted-foreground">
              {`${ordersNote(totals.orderCount)} · ${money(totals.grossMinor)}${cells.costMissing ?? costMissing}`}
            </Text>
            <Button testID="detail-panel-close" variant="outline" className="min-h-11" onPress={onClose}><Text>Close</Text></Button>
            {onExportCsv && (
              <Button testID="detail-panel-export" variant="outline" className="min-h-11"
                onPress={() => onExportCsv(csvFromCells([cells.head, ...cells.rows, cells.total]), `sales-${CSV_NAMES[card] ?? card}-${figures.range.from}-${figures.range.to}.csv`)}>
                <Text>Export CSV</Text>
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      )}
    </Dialog>
  );
}
