import { useMemo, useRef, useState } from 'react';
import { Platform, ScrollView, Text, useWindowDimensions, View } from 'react-native';
import { Stack, router } from 'expo-router';
import { Button, IconButton, PrinterIcon, ReceiptSheet, SalesCardPanel, SalesRoom, Text as ButtonText, type ReceiptSheetTemplate, type SalesFilters, type SalesPanelId } from '@tallyui/components';
import { DEFAULT_REPORT_TEMPLATE, buildReportDocument, comparisonRange, createClosureContext, createSystemPrintTransport, daysOf, inRange, presetRange, renderLogiclessTemplate, salesFigures, toPrintError, type ReportOrder, type ReportRefund, type ReportTable, type SalesFigures } from '@tallyui/pos';

// The demo passes no printHtml, so native printing rejects as unavailable and the sheet shows the error.
const PRINT = createSystemPrintTransport();
const WIDE_MIN_WIDTH = 768; // Matches the filters bar's breakpoint.
const NZD = new Intl.NumberFormat('en-NZ', { style: 'currency', currency: 'NZD' });
const TIMEZONE = 'Pacific/Auckland';
const ORDER_TIME = new Intl.DateTimeFormat('en-US', { timeZone: TIMEZONE, hourCycle: 'h23', hour: '2-digit', minute: '2-digit' });
const HOUR = 3_600_000;
const coffee = { id: 'drinks', name: 'Drinks' };
const bakery = { id: 'bakery', name: 'Bakery' };
const house = { id: 'house', name: 'House roast' };

// Fixture orders over the last five weeks, each with the status, cashier and register the app would filter on.
const FIXTURES = [
  [2, 'completed', 'u1', 'r1', 1850], [5, 'processing', 'u2', 'r1', 920], [9, 'on-hold', 'u1', 'r2', 3100],
  [26, 'completed', 'u2', 'r2', 1450], [30, 'completed', 'u1', 'r1', 2600], [60, 'completed', 'u1', 'r1', 780],
  [170, 'processing', 'u2', 'r2', 4200], [200, 'completed', 'u1', 'r1', 1200], [400, 'completed', 'u2', 'r1', 2950],
  [520, 'completed', 'u1', 'r2', 640], [700, 'completed', 'u2', 'r1', 3800], [820, 'completed', 'u1', 'r1', 1990],
] as const;
const ORDERS = FIXTURES.map(([hoursAgo, status, cashierId, registerId, totalMinor], i) => {
  const taxMinor = Math.round(totalMinor * 0.13);
  const order: ReportOrder = {
    id: `o${i}`, cashierId, at: new Date(Date.now() - hoursAgo * HOUR).toISOString(), totalMinor, taxMinor, discountMinor: i % 4 === 0 ? 100 : 0,
    inStore: i % 3 !== 2,
    ...(i % 3 === 0 ? { reference: `10${i}` } : {}),
    lines: [
      { key: 'flat-white', name: 'Flat white', quantity: 2, netMinor: Math.round((totalMinor - taxMinor) * 0.6), taxMinor: 0, costMinor: 180, category: coffee, brand: house },
      { key: 'scone', name: 'Cheese scone', quantity: 1, netMinor: Math.round((totalMinor - taxMinor) * 0.4), taxMinor: 0, costMinor: i === 0 ? null : 120, category: bakery },
    ],
    payments: i === 0 ? [{ method: 'cash', amountMinor: 1000 }, { method: 'card', amountMinor: 850 }] : [{ method: i % 3 ? 'card' : 'cash', amountMinor: totalMinor }],
    taxes: [{ ratePpm: 130_000, label: 'GST', taxMinor, netMinor: totalMinor - taxMinor }],
    refunds: [],
  };
  return { order, status, cashierId, registerId };
});
const REFUNDS: ReportRefund[] = [
  { id: 'r1', orderId: 'o1', at: new Date(Date.now() - 3 * HOUR).toISOString(), amountMinor: 450, reason: 'Damaged' },
  { id: 'r2', orderId: 'o6', at: new Date(Date.now() - 150 * HOUR).toISOString(), amountMinor: 900 },
];
// The cards with a detail panel.
const PANELS: SalesPanelId[] = ['orders', 'payments', 'where-sold', 'products', 'categories', 'brands', 'taxes', 'cashiers', 'refunds'];
const PANEL_TITLES: Record<SalesPanelId, string> = {
  orders: 'Orders', payments: 'Payments', 'where-sold': 'Where sold', products: 'Products',
  categories: 'Categories', brands: 'Brands', taxes: 'Taxes', cashiers: 'Cashiers', refunds: 'Refunds',
};
// v2 falls back to its built-in report template when the store has none.
const REPORT_TEMPLATES: ReceiptSheetTemplate[] = [{ id: 'report', title: 'Report' }];
const REGISTERS = [{ value: 'r1', label: 'Front counter' }, { value: 'r2', label: 'Window' }];
const cashierName = (id: string) => ({ u1: 'Aroha', u2: 'Sam' } as Record<string, string>)[id];

function summaryTable(figures: SalesFigures): ReportTable {
  const { totals, payments, taxes } = figures;
  const dated = totals.refundBasis === 'dated';
  const refunded = dated ? totals.refundsMinor : totals.embeddedRefundsMinor;
  // The demo's currency is NZD, which has two decimals.
  const row = (key: string, label: string, count: number | '', minor: number | '') => ({
    key, cells: [label, String(count), minor === '' ? '' : NZD.format(minor / 100)],
    raw: [label, count, minor === '' ? '' : minor / 100],
  });
  const total = (label: string, minor: number) => ({
    total: [label, '', NZD.format(minor / 100)], totalRaw: [label, '', minor / 100],
  });
  const sales = total('Total sales', totals.grossMinor);
  return {
    head: ['', 'Count', 'Amount'], keys: ['label', 'count', 'amount'],
    types: ['text', 'number', 'money'], align: ['left', 'right', 'right'], rows: [], ...sales,
    groups: [
      { key: 'sales', label: 'Sales', ...sales, rows: [
        row('orders', 'Orders', totals.orderCount, ''),
        row('net', 'Net sales', '', totals.netMinor),
        row('tax', 'Tax', '', totals.taxMinor),
        ...(refunded > 0 ? [row('refunded', 'Refunded', dated ? figures.refunds.count : '', -refunded)] : []),
        row('discounts', 'Discounts', '', totals.discountMinor),
      ] },
      { key: 'payments', label: 'Payment methods', ...total('Taken', payments.takenMinor),
        // Match the Payments card's fallback (components reports/cards.tsx paymentLabel).
        rows: payments.rows.map(({ method, label, orders, amountMinor }) =>
          row(method, label || (method === 'unpaid' ? 'Unpaid' : method === 'unknown' ? 'Unknown' : method), orders, amountMinor)) },
      ...(taxes.length ? [{ key: 'taxes', label: 'Taxes', ...total('Tax collected', taxes.reduce((sum, tax) => sum + tax.taxMinor, 0)),
        rows: taxes.map(({ key, label, taxMinor }) => row(key, label || 'Tax', '', taxMinor)) }] : []),
    ],
  };
}

export default function SalesRoomScreen() {
  const wide = useWindowDimensions().width >= WIDE_MIN_WIDTH;
  const [filters, setFilters] = useState<SalesFilters>(() => ({
    preset: 'today', range: presetRange('today', new Date(), TIMEZONE), compare: 'previous', status: 'done', cashierId: null, registerId: null,
  }));
  const [opened, setOpened] = useState<string>();
  const [exported, setExported] = useState<string>();
  const [printed, setPrinted] = useState<string>();
  const [report, setReport] = useState<{ title: string; html: string; printLabel: string }>();
  const [reportPrinted, setReportPrinted] = useState(false);
  const [reportPrinting, setReportPrinting] = useState(false);
  const [reportError, setReportError] = useState<string>();
  // A print that settles after its sheet closes or a new report opens changes nothing.
  const printJob = useRef(0);
  const [leftOut, setLeftOut] = useState<ReadonlySet<string>>(() => new Set());
  const panel = PANELS.find((id) => id === opened);
  const filteredOrders = useMemo(() => ORDERS.filter((row) => (filters.status === 'all' || row.status !== 'on-hold')
    && (!filters.cashierId || row.cashierId === filters.cashierId)
    && (!filters.registerId || row.registerId === filters.registerId)).map((row) => row.order),
  [filters.status, filters.cashierId, filters.registerId]);
  const periodOrders = useMemo(() => filteredOrders.filter((order) => inRange(order.at, filters.range, TIMEZONE))
    .sort((newer, older) => older.at.localeCompare(newer.at)), [filteredOrders, filters.range]);
  const figures = useMemo(() => {
    const excludedIds = new Set(periodOrders.filter((order) => leftOut.has(order.id)).map((order) => order.id));
    const orders = filteredOrders.filter((order) => !excludedIds.has(order.id));
    const ids = new Set(orders.map((order) => order.id));
    const oneDay = filters.preset === 'custom'
      ? daysOf(filters.range).length === 1 : filters.preset === 'today' || filters.preset === 'yesterday';
    return salesFigures({
      orders, refunds: REFUNDS.filter((refund) => ids.has(refund.orderId)), range: filters.range, timezone: TIMEZONE,
      bucket: oneDay ? 'hour' : 'day',
      compare: comparisonRange(filters.range, oneDay ? filters.compare : 'previous', filters.preset === 'custom' ? undefined : filters.preset),
    });
  }, [filters, filteredOrders, periodOrders, leftOut]);

  function openReport(table: ReportTable, key: string, title: string, printLabel: string) {
    // The demo has no store-zone day boundaries, so the range days are printed as UTC days.
    const context = createClosureContext({ currency: 'NZD', store: { name: 'Demo store' }, timezone: 'UTC' });
    const document = buildReportDocument(table, {
      key, title, label: `${figures.range.from} – ${figures.range.to}`,
      storeId: 'demo', registerId: filters.registerId ?? '',
      registerName: REGISTERS.find((register) => register.value === filters.registerId)?.label ?? 'All registers',
      from: `${figures.range.from}T00:00:00Z`, to: `${figures.range.to}T23:59:59Z`, generatedAt: context.printedAt,
    }, context);
    setPrinted(`Printed ${document.report.title}: ${document.report.count} rows`);
    printJob.current++;
    setReportPrinting(false);
    setReport({ title: document.report.title, printLabel, html: renderLogiclessTemplate(DEFAULT_REPORT_TEMPLATE, document) });
    setReportPrinted(false);
    setReportError(undefined);
  }
  const printSummary = () => openReport(summaryTable(figures), 'sales-summary', 'Sales summary', 'Print summary');

  return (
    <>
      <Stack.Screen options={{ title: 'Sales room' }} />
      <ScrollView className="flex-1 bg-background" contentContainerClassName="gap-4 p-4">
        <Button testID="reports-to-closures" variant="outline" size="sm" className="min-h-11 self-start"
          onPress={() => router.replace('/pos/reports/closures')}>
          <ButtonText>Closures</ButtonText>
        </Button>
        <SalesRoom figures={figures} filters={filters} onFiltersChange={setFilters} currency="NZD" timezone={TIMEZONE}
          statusOptions={[{ value: 'done', label: 'Completed & processing' }, { value: 'all', label: 'Every status' }]}
          cashierOptions={[{ value: 'u1', label: 'Aroha' }, { value: 'u2', label: 'Sam' }]}
          registerOptions={REGISTERS}
          allLeftOut={periodOrders.length > 0 && periodOrders.every((order) => leftOut.has(order.id))}
          cashierName={cashierName} onOpenCard={setOpened}
          actions={<View className="flex-row items-center gap-2">
            {wide
              ? <Button testID="sales-print-summary" variant="outline" size="sm" accessibilityLabel="Print summary" onPress={printSummary}>
                  <PrinterIcon size={16} className="text-foreground" /><ButtonText>Print summary</ButtonText>
                </Button>
              : <IconButton testID="sales-print-summary" variant="outline" size="sm" accessibilityLabel="Print summary" onPress={printSummary}>
                  <PrinterIcon size={16} className="text-foreground" />
                </IconButton>}
            <Button testID="sales-export" variant="outline" size="sm" onPress={() => setExported('sales-summary.csv')}><ButtonText>Export CSV</ButtonText></Button>
          </View>} />
        {opened && !panel && <Text className="text-sm text-muted-foreground">{`Opened ${opened}`}</Text>}
        {exported && <Text className="text-sm text-muted-foreground">{`Exported ${exported}`}</Text>}
        {printed && <Text className="text-sm text-muted-foreground">{printed}</Text>}
      </ScrollView>
      {panel && (
        <SalesCardPanel card={panel} figures={figures} currency="NZD" scope={`${figures.range.from} – ${figures.range.to}`}
          orders={periodOrders} leftOut={leftOut} onLeftOutChange={setLeftOut} orderTime={(order) => ORDER_TIME.format(new Date(order.at))}
          refundTime={(refund) => ORDER_TIME.format(new Date(refund.at))}
          cashierName={cashierName} onClose={() => setOpened(undefined)} onExportCsv={(csv, filename) => setExported(filename)}
          onPrint={(table) => {
            openReport(table, `sales-${panel}`, PANEL_TITLES[panel], 'Print report');
            return true;
          }} />
      )}
      <ReceiptSheet open={report !== undefined} onOpenChange={(open) => {
        if (!open) {
          printJob.current++;
          setReportPrinting(false);
          setReport(undefined);
        }
      }}
        title={report?.title ?? 'Report'} templates={REPORT_TEMPLATES} templateId="report" printLabel={report?.printLabel ?? 'Print report'}
        printing={reportPrinting} printed={reportPrinted} onPrint={() => {
          if (!report) return;
          const job = ++printJob.current;
          setReportPrinting(true);
          setReportError(undefined);
          PRINT.print({ id: `report-${Date.now()}`, kind: 'report', html: report.html })
            .then(
              () => { if (job === printJob.current) setReportPrinted(true); },
              (error: unknown) => { if (job === printJob.current) setReportError(toPrintError(error).message); },
            )
            .finally(() => { if (job === printJob.current) setReportPrinting(false); });
        }}>
        <>
          {report && (Platform.OS === 'web'
            ? <iframe sandbox="" title={report.title} srcDoc={report.html} data-testid="report-print-preview"
                style={{ width: '100%', height: 480, border: 0, backgroundColor: 'white' }} />
            : <Text className="text-sm text-foreground">{report.title}</Text>)}
          {reportError && <Text testID="report-print-error" className="text-sm text-destructive">{`Could not print: ${reportError}`}</Text>}
        </>
      </ReceiptSheet>
    </>
  );
}
