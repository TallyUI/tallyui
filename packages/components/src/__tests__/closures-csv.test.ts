import { describe, expect, it } from 'vitest';
import type { ClosureRow } from '../reports/closure-rows';
import { closuresCsv } from '../reports/closures-csv';

const options = { currency: 'GBP' };
const row: ClosureRow = { day: '2026-12-01', registerName: 'Māru', closerName: 'Ana', closure: {
  id: 'one', number: 7, registerId: 'register-front', storeId: 'West', sessionId: 'morning', reason: 'Day end',
  openedAt: '2026-12-01T08:00:00Z', closedAt: '2026-12-01T12:00:00Z', printCount: 0, unsyncedCount: 0,
  expected: { cash: 1000 }, counted: { cash: 975 },
} };

describe('closuresCsv', () => {
  it('exports the rows with stable columns, all tenders, direction, badge precedence and UTF-8 names', () => {
    const first = { ...row, unsynced: true, closure: { ...row.closure, correctionsCount: 1 } };
    const second = { ...row, registerName: '', closerName: '', closure: { ...row.closure, id: 'two', number: 8,
      correctionsCount: 2, expected: { card: 500 }, counted: { card: 540 } } };
    expect(closuresCsv([first, second], options)).toBe([
      '"Business day","Closure","Register","Store","Opened","Closed","Closer","Expected (cash)","Counted (cash)","Variance (cash)","Expected (card)","Counted (card)","Variance (card)","Status"',
      '"2026-12-01","7","Māru","West","2026-12-01T08:00:00Z","2026-12-01T12:00:00Z","Ana","10.00","9.75","0.25 short","","","","Unsynced"',
      '"2026-12-01","8","register","West","2026-12-01T08:00:00Z","2026-12-01T12:00:00Z","Cashier","","","","5.00","5.40","0.40 over","Corrected"',
    ].join('\r\n'));
  });

  it('neutralizes a formula in a name', () => {
    expect(closuresCsv([{ ...row, registerName: '=1+2' }], options)).toContain(`,"'=1+2",`);
  });

  it('neutralizes a leading minus in a name', () => {
    expect(closuresCsv([{ ...row, closerName: '-Ana' }], options)).toContain(`,"'-Ana",`);
  });

  it('exports an expected-only tender with zero counted and its shortage', () => {
    const onlyExpected = { ...row, closure: { ...row.closure, counted: {} } };
    expect(closuresCsv([onlyExpected], options)).toContain('"10.00","0.00","10.00 short",""');
  });

  const uncountedCard = { ...row.closure, expected: { cash: 1000, card: 500 }, counted: { cash: 1000 } };

  it.each([undefined, { cash: 0, card: -500 }])('leaves uncounted card cells empty with variance %j', variance => {
    const closure = { ...uncountedCard, variance };
    const [header, cells] = closuresCsv([{ ...row, closure }], options).split('\r\n').map(line => line.split(','));
    expect(cells[header.indexOf('"Expected (card)"')]).toBe('"5.00"');
    expect(cells[header.indexOf('"Counted (card)"')]).toBe('""');
    expect(cells[header.indexOf('"Variance (card)"')]).toBe('""');
    expect(cells[header.indexOf('"Counted (cash)"')]).toBe('"10.00"');
    expect(cells[header.indexOf('"Variance (cash)"')]).toBe('"0.00 Exact"');
  });

  it('updates expected card after a late sale without exporting a count or variance', () => {
    const closure = { ...uncountedCard, corrections: [{
      id: 1, type: 'late_sale' as const, created_at: '2026-12-02T09:00:00Z', actor: { id: 'a', name: 'Ana' },
      approver: null, reason: 'Late card sale', figures: { expected_delta: { card: 200 } },
    }] };
    const [header, cells] = closuresCsv([{ ...row, closure }], options).split('\r\n').map(line => line.split(','));
    expect(cells[header.indexOf('"Expected (card)"')]).toBe('"7.00"');
    expect(cells[header.indexOf('"Counted (card)"')]).toBe('""');
    expect(cells[header.indexOf('"Variance (card)"')]).toBe('""');
  });

  it("exports a recounted closure's SETTLED figures and keeps Corrected", () => {
    const recounted = { ...row, closure: { ...row.closure, variance: { cash: -25 }, corrections: [{
      id: 1, type: 'recount' as const, created_at: '2026-12-02T09:00:00Z', actor: { id: 'a', name: 'Ana' },
      approver: null, reason: 'Recounted drawer', figures: { counted: { cash: 1050 } },
    }] } };
    expect(closuresCsv([recounted], options)).toContain('"10.00","10.50","0.50 over","Corrected"');
  });

  it('a withheld closure has empty tender cells', () => {
    const withheld = { ...row, closure: { ...row.closure, counted: undefined, expected: { hidden: 100 } } };
    const [header, , last] = closuresCsv([row, withheld], options).split('\r\n');
    expect(header).not.toContain('hidden');
    expect(last).toBe('"2026-12-01","7","Māru","West","2026-12-01T08:00:00Z","2026-12-01T12:00:00Z","Ana","","","",""');
  });

  it('the written variance wins over counted minus expected', () => {
    const closure = { ...row.closure, expected: { card: 1000 }, counted: { cash: 500, card: 975 },
      variance: { cash: 500, card: -30 } };
    const [header, cells] = closuresCsv([{ ...row, closure }], options).split('\r\n').map(line => line.split(','));
    expect(cells[header.indexOf('"Variance (cash)"')]).toBe('"5.00 over"');
    expect(cells[header.indexOf('"Variance (card)"')]).toBe('"0.30 short"');
  });

  it("the store name wins over the closure's store id", () => {
    const cells = closuresCsv([row], { ...options, storeName: 'Main St' }).split('\r\n')[1].split(',');
    expect(row.closure.storeId).toBe('West');
    expect(cells[3]).toBe('"Main St"');
  });

  it.each([
    [-25, 1000, 975, '0.25 short'], [40, 1000, 1040, '0.40 over'], [0, 1000, 1000, '0.00 Exact'],
    [undefined, 1000, 975, '0.25 short'], [undefined, 1000, undefined, '10.00 short'], [undefined, undefined, 975, ''],
  ] as const)('exports variance %s, expected %s and counted %s as "%s"', (variance, expected, counted, cell) => {
    const cash = (amount?: number): Record<string, number> => amount === undefined ? {} : { cash: amount };
    const closure = { ...row.closure, variance: cash(variance), expected: cash(expected), counted: cash(counted) };
    const cells = closuresCsv([{ ...row, closure }], options).split('\r\n')[1].split(',');
    expect(cells[9]).toBe(`"${cell}"`);
    if (counted === undefined) expect(cells[8]).toBe('"0.00"');
  });
});

describe('R10 reports in another or an unknown currency', () => {
  const left = (currencyMismatch: 'other' | 'unknown', more: Partial<ClosureRow> = {}): ClosureRow => ({ ...row, ...more,
    closure: { ...row.closure, number: 8, currencyMismatch, correctionsCount: 1 } }); // Figures and all: the file leaves them out itself.
  const lines = (rows: ClosureRow[]) => closuresCsv(rows, options).split('\r\n');
  const header = '"Business day","Closure","Register","Store","Opened","Closed","Closer","Expected (cash)","Counted (cash)","Variance (cash)","Status"';
  const plain = '"2026-12-01","7","Māru","West","2026-12-01T08:00:00Z","2026-12-01T12:00:00Z","Ana","10.00","9.75","0.25 short",""';
  const start = '"2026-12-01","8","Māru","West","2026-12-01T08:00:00Z","2026-12-01T12:00:00Z","Ana","","","",';

  it('keep their place with empty money cells and the reason, and a last line counts them', () => {
    expect(lines([left('other'), row, left('unknown', { unsynced: true })])).toEqual([
      header,
      `${start}"Corrected; Money left out: another store's currency"`,
      plain,
      `${start}"Unsynced; Money left out: currency not known"`,
      '"Reports with money left out","2"',
    ]);
  });

  it('without one the file is what it was', () => {
    expect(closuresCsv([row], options)).toBe(`${header}\r\n${plain}`);
  });
});
