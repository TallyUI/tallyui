import { minorUnitDigits } from '@tallyui/core';
import type { ReportTable } from './report-document';
import type { SalesFigures } from './sales-figures';

export type SalesSummaryLabels = {
  count: string; amount: string;
  sales: string; orders: string; netSales: string; tax: string; refunded: string; refundsNotCounted: string; discounts: string; totalSales: string;
  /** The Refunded row on the embedded basis; else the host's `refunded`. */ refundedOnSales?: string;
  paymentMethods: string; taken: string; unpaid: string; unknown: string;
  taxes: string; taxFallback: string; taxCollected: string;
};

// Ports v2's summarySpec English strings.
const ENGLISH: Required<SalesSummaryLabels> = {
  count: 'Count', amount: 'Amount', sales: 'Sales', orders: 'Orders', netSales: 'Net sales', tax: 'Tax',
  refunded: 'Refunded', refundedOnSales: 'Refunded on these sales', refundsNotCounted: 'Refunds not counted', discounts: 'Discounts', totalSales: 'Total sales', paymentMethods: 'Payment methods',
  taken: 'Taken', unpaid: 'Unpaid', unknown: 'Unknown', taxes: 'Taxes', taxFallback: 'Tax', taxCollected: 'Tax collected',
};

export function salesSummaryTable(
  figures: SalesFigures,
  options: { currency: string; formatMoney: (minor: number) => string; labels?: Partial<SalesSummaryLabels> },
): ReportTable {
  const { totals, payments, taxes } = figures;
  const labels = { ...ENGLISH, ...options.labels };
  const scale = 10 ** minorUnitDigits(options.currency);
  const dated = totals.refundBasis === 'dated';
  const refunded = dated ? totals.refundsMinor : totals.embeddedRefundsMinor;
  const refundCount = dated ? figures.refunds.count : figures.refunds.embedded?.count ?? '';
  const refundsNotCounted = (totals.uncountedRefunds ?? 0) + (totals.unscopedRefunds ?? 0);
  // A host that translated only `refunded` gets that word, not English.
  const refundedLabel = dated ? labels.refunded : options.labels?.refundedOnSales ?? options.labels?.refunded ?? ENGLISH.refundedOnSales;
  const row = (key: string, label: string, count: number | '', minor: number | '') => ({
    key, cells: [label, String(count), minor === '' ? '' : options.formatMoney(minor)],
    raw: [label, count, minor === '' ? '' : minor / scale],
  });
  const total = (label: string, minor: number) => ({
    total: [label, '', options.formatMoney(minor)], totalRaw: [label, '', minor / scale],
  });
  const sales = total(labels.totalSales, totals.grossMinor);
  return {
    head: ['', labels.count, labels.amount], keys: ['label', 'count', 'amount'],
    types: ['text', 'number', 'money'], align: ['left', 'right', 'right'], rows: [], ...sales,
    groups: [
      { key: 'sales', label: labels.sales, ...sales, rows: [
        row('orders', labels.orders, totals.orderCount, ''),
        row('net', labels.netSales, '', totals.netMinor),
        row('tax', labels.tax, '', totals.taxMinor),
        ...(refunded !== 0 || refundCount
          ? [row('refunded', refundedLabel, refundCount, refunded === 0 ? 0 : -refunded)] : []),
        ...(refundsNotCounted > 0 ? [row('refunds_not_counted', labels.refundsNotCounted, refundsNotCounted, '')] : []),
        row('discounts', labels.discounts, '', totals.discountMinor),
      ] },
      { key: 'payments', label: labels.paymentMethods, ...total(labels.taken, payments.takenMinor),
        rows: payments.rows.map(({ method, label, orders, amountMinor }) =>
          row(method, label || (method === 'unpaid' ? labels.unpaid : method === 'unknown' ? labels.unknown : method), orders, amountMinor)) },
      ...(taxes.length ? [{ key: 'taxes', label: labels.taxes, ...total(labels.taxCollected, taxes.reduce((sum, tax) => sum + tax.taxMinor, 0)),
        rows: taxes.map(({ key, label, taxMinor }) => row(key, label || labels.taxFallback, '', taxMinor)) }] : []),
    ],
  };
}
