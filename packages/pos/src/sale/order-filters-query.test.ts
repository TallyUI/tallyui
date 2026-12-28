import { describe, expect, it } from 'vitest';
import { assertOrderDateRange } from '@tallyui/core';
import { orderFiltersQuery } from './order-filters-query';

describe('orderFiltersQuery', () => {
  it('copies set fields and leaves unset fields absent', () => {
    const query = orderFiltersQuery({ status: 'completed', cashierId: '7', createdVia: 'woocommerce-pos', storeId: undefined }, 'UTC');
    expect(query).toStrictEqual({ status: 'completed', cashierId: '7', createdVia: 'woocommerce-pos' });
    expect(Object.keys(query)).not.toContain('storeId');
    expect(orderFiltersQuery({
      status: 's', customerId: '0', cashierId: 'c', registerId: 'r', paymentMethod: 'pos_cash', storeId: '2', createdVia: 'v',
    }, 'UTC')).toStrictEqual({
      status: 's', customerId: '0', cashierId: 'c', registerId: 'r', paymentMethod: 'pos_cash', storeId: '2', createdVia: 'v',
    });
    expect(orderFiltersQuery({}, 'UTC')).toStrictEqual({});
  });

  it('turns one Sydney store day into the instants it starts and the next day starts', () => {
    expect(orderFiltersQuery({ dateRange: { from: '2026-11-11', to: '2026-11-11' } }, 'Australia/Sydney').dateRange)
      .toStrictEqual({ after: '2026-11-10T13:00:00.000Z', before: '2026-11-11T13:00:00.000Z' });
  });

  it('uses each end its own offset across the Sydney DST change on 2026-10-04', () => {
    // AEST (+10) on 3 October; AEDT (+11) from 02:00 on 4 October.
    expect(orderFiltersQuery({ dateRange: { from: '2026-10-03', to: '2026-10-04' } }, 'Australia/Sydney').dateRange)
      .toStrictEqual({ after: '2026-10-02T14:00:00.000Z', before: '2026-10-04T13:00:00.000Z' });
    expect(orderFiltersQuery({ dateRange: { from: '2026-10-04', to: '2026-10-04' } }, 'Australia/Sydney').dateRange)
      .toStrictEqual({ after: '2026-10-03T14:00:00.000Z', before: '2026-10-04T13:00:00.000Z' });
  });

  it.each([
    ['D1 Santiago, forward at midnight', 'America/Santiago', '2026-09-06', '2026-09-06T04:00:00.000Z', '2026-09-07T03:00:00.000Z'],
    ['D2 Havana, forward at midnight', 'America/Havana', '2026-03-08', '2026-03-08T05:00:00.000Z', '2026-03-09T04:00:00.000Z'],
    ['D3 Azores, forward at midnight', 'Atlantic/Azores', '2026-03-29', '2026-03-29T01:00:00.000Z', '2026-03-30T00:00:00.000Z'],
    ['D4 Santiago, the day before D1 ends where D1 starts', 'America/Santiago', '2026-09-05', '2026-09-05T04:00:00.000Z', '2026-09-06T04:00:00.000Z'],
    ['D5 Havana, midnight twice, starts at the first', 'America/Havana', '2026-11-01', '2026-11-01T04:00:00.000Z', '2026-11-02T05:00:00.000Z'],
    ['D6 London, forward later in the night', 'Europe/London', '2026-03-29', '2026-03-29T00:00:00.000Z', '2026-03-29T23:00:00.000Z'],
    ['D6 London, back later in the night', 'Europe/London', '2026-10-25', '2026-10-24T23:00:00.000Z', '2026-10-26T00:00:00.000Z'],
  ])('starts the day at its first instant: %s', (_name, timezone, day, after, before) => {
    expect(orderFiltersQuery({ dateRange: { from: day, to: day } }, timezone).dateRange).toStrictEqual({ after, before });
  });

  it('gives midnight Z in UTC, across a month end', () => {
    expect(orderFiltersQuery({ dateRange: { from: '2026-10-28', to: '2026-10-31' } }, 'UTC').dateRange)
      .toStrictEqual({ after: '2026-10-28T00:00:00.000Z', before: '2026-11-01T00:00:00.000Z' });
  });

  it('gives a range that passes assertOrderDateRange', () => {
    for (const timezone of ['UTC', 'Australia/Sydney', 'America/New_York', 'device']) {
      const { dateRange } = orderFiltersQuery({ dateRange: { from: '2026-03-01', to: '2026-11-11' } }, timezone);
      expect(() => assertOrderDateRange(dateRange)).not.toThrow();
      expect(dateRange?.after).toMatch(/\.000Z$/);
      expect(dateRange?.before).toMatch(/\.000Z$/);
    }
  });
});
