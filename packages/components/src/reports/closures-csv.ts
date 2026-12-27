import { minorUnitDigits } from '@tallyui/core';
import { csvFromCells, minorToDecimal, settledOf } from '@tallyui/pos';
import type { ClosureRow } from './closure-rows';

export function closuresCsv(rows: readonly ClosureRow[], options: { currency: string; storeName?: string }): string {
  const settled = rows.map(row => ({ row, figures: row.closure.currencyMismatch ? null : settledOf(row.closure) }));
  const tenders = [...new Set(settled.flatMap(({ figures }) => figures ? [
    ...Object.keys(figures.expected), ...Object.keys(figures.counted), ...Object.keys(figures.variance),
  ] : []))];
  const header = ['Business day', 'Closure', 'Register', 'Store', 'Opened', 'Closed', 'Closer',
    ...tenders.flatMap(tender => [`Expected (${tender})`, `Counted (${tender})`, `Variance (${tender})`]), 'Status'];
  const digits = minorUnitDigits(options.currency);
  const decimal = (minor: number) => minorToDecimal(minor, digits);
  const lines = settled.map(({ row, figures }) => {
    const { closure } = row;
    return [row.day, closure.number, row.registerName || closure.registerId.slice(0, 8),
      options.storeName || closure.storeId || '', closure.openedAt, closure.closedAt, row.closerName || 'Cashier',
      ...tenders.flatMap(tender => {
        const expected = figures?.expected[tender], counted = figures?.counted[tender];
        if (tender !== 'cash' && counted === undefined) return [expected === undefined ? '' : decimal(expected), '', ''];
        const result = figures?.variance[tender] ?? (expected === undefined ? null : (counted ?? 0) - expected);
        return [expected === undefined ? '' : decimal(expected),
          counted === undefined && expected === undefined ? '' : decimal(counted ?? 0),
          result === null ? '' : `${decimal(Math.abs(result))} ${result < 0 ? 'short' : result > 0 ? 'over' : 'Exact'}`];
      }),
      [row.unsynced ? 'Unsynced' : closure.correctionsCount || closure.corrections?.length ? 'Corrected' : '',
        closure.currencyMismatch ? `Money left out: ${closure.currencyMismatch === 'other' ? "another store's currency" : 'currency not known'}` : '',
      ].filter(Boolean).join('; '),
    ];
  });
  const left = rows.filter(row => row.closure.currencyMismatch).length;
  return csvFromCells([header, ...lines, ...(left ? [['Reports with money left out', left]] : [])]);
}
