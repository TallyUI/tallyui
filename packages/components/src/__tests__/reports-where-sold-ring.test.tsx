import { cleanup, render, screen, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { formatMoney } from '@tallyui/core';
import { salesFigures, type ReportOrder, type SalesFigures } from '@tallyui/pos';
import { PortalHost } from '@tallyui/primitives';
import { I18nProvider } from '../i18n';
import { SalesCards } from '../reports';
import { DonutRing, ringSegments } from '../reports/donut';

const range = { from: '2026-11-11', to: '2026-11-11' };
const at = '2026-11-11T09:00:00Z';
const order = (id: string, at: string, totalMinor: number, overrides: Partial<ReportOrder> = {}): ReportOrder => ({
  id, at, totalMinor, taxMinor: 0, discountMinor: 0, payments: [], taxes: [], refunds: [],
  lines: [{ key: `p-${id}`, name: 'Coffee', quantity: 1, netMinor: totalMinor, taxMinor: 0 }], ...overrides,
});
const figuresOf = (orders: ReportOrder[]) => salesFigures({ orders, range, timezone: 'UTC' });
const online = [order('a', at, 400), order('b', at, 600)];
const figures = figuresOf([
  order('store', at, 1500, { inStore: true, payments: [{ method: 'cash', amountMinor: 1500 }] }),
  ...online,
]);
const wrapper = ({ children }: { children: ReactNode }) => <I18nProvider locale="en">{children}<PortalHost /></I18nProvider>;
const renderCards = (figures: SalesFigures) => render(<SalesCards figures={figures} currency="EUR" />, { wrapper });
const money = (amount: number) => formatMoney({ amount, currency: 'EUR' });

afterEach(cleanup);

describe('Where sold ring', () => {
  it('draws one arc per channel and keeps the legend', () => {
    renderCards(figures);
    const ring = screen.getByTestId('card-where-sold-ring');
    expect(ring.querySelectorAll('circle')).toHaveLength(2);
    const storeRow = within(screen.getByTestId('card-where-sold-legend-0'));
    const onlineRow = within(screen.getByTestId('card-where-sold-legend-1'));
    expect(storeRow.getByText('In store')).toBeTruthy();
    expect(storeRow.getByText(money(1500)!)).toBeTruthy();
    expect(onlineRow.getByText('Online')).toBeTruthy();
    expect(onlineRow.getByText(money(1000)!)).toBeTruthy();
    const centre = screen.getByTestId('card-where-sold-ring-figure').textContent;
    expect(screen.getByTestId('card-where-sold-figure').textContent).toBe(money(2500));
    expect(centre).toBe(formatMoney({ amount: 2500, currency: 'EUR' }, undefined, { decimals: 0 }));
    expect(screen.getByTestId('card-where-sold-ring-label').textContent).toBe('2 channels');
  });

  it('the centre rounds the gross to whole units, the head keeps it exact', () => {
    renderCards(figuresOf([order('store', at, 85295, { inStore: true })]));
    expect(screen.getByTestId('card-where-sold-figure').textContent).toBe(money(85295));
    const centre = screen.getByTestId('card-where-sold-ring-figure').textContent;
    expect(centre).toBe(formatMoney({ amount: 85295, currency: 'EUR' }, undefined, { decimals: 0 }));
    expect(centre).not.toContain('.95');
  });

  it("the ring's segments sum to the card's total from the same figures", () => {
    renderCards(figures);
    const segments = ringSegments(figures.whereSold.channel.map((row) => ({ key: row.key, value: row.amountMinor })), figures.totals.grossMinor);
    const C = 2 * Math.PI * 46;
    expect(segments.reduce((sum, segment) => sum + segment.value, 0)).toBe(figures.totals.grossMinor);
    expect(segments.reduce((sum, segment) => sum + segment.share, 0)).toBeCloseTo(1, 10);
    expect(segments[0].offset).toBeCloseTo(0, 10);
    expect(segments[1].offset).toBeCloseTo(-C * 1500 / 2500, 10);
    expect(screen.getByTestId('card-where-sold-figure').textContent).toBe(money(figures.totals.grossMinor));
  });

  it('one channel reads 1 channel', () => {
    renderCards(figuresOf(online));
    expect(screen.getByTestId('card-where-sold-ring').querySelectorAll('circle')).toHaveLength(1);
    expect(screen.getByTestId('card-where-sold-ring-label').textContent).toBe('1 channel');
  });

  it('a channel with zero gross draws no arc but keeps its legend row', () => {
    renderCards(figuresOf([order('store', at, 0, { inStore: true })]));
    expect(screen.getByTestId('card-where-sold-ring').querySelectorAll('circle')).toHaveLength(0);
    expect(within(screen.getByTestId('card-where-sold-legend-0')).getByText('In store')).toBeTruthy();
    expect(screen.getByTestId('card-where-sold-ring-label').textContent).toBe('1 channel');
  });

  it('no orders shows the empty line and no ring', () => {
    renderCards(figuresOf([]));
    expect(screen.getByTestId('card-where-sold-empty')).toBeTruthy();
    expect(screen.queryByTestId('card-where-sold-ring')).toBeNull();
  });

  it('ringSegments draws over the positive parts when one is negative', () => {
    const segments = ringSegments([{ key: 'a', value: 300 }, { key: 'b', value: -100 }], 200);
    expect(segments).toHaveLength(1);
    expect(segments[0]).toMatchObject({ share: 1, value: 300 });
  });

  it('ringSegments never passes a full circle when the parts sum past the total', () => {
    const segments = ringSegments([{ key: 'a', value: 600 }, { key: 'b', value: 900 }], 1000);
    const C = 2 * Math.PI * 46;
    expect(segments.reduce((sum, segment) => sum + segment.share, 0)).toBeCloseTo(1, 10);
    expect(segments[0].share).toBe(600 / 1500);
    const last = segments[segments.length - 1];
    expect(-last.offset + last.dash).toBeLessThanOrEqual(C);
  });

  it('an app-added channel past the gross keeps the ring, centre and head on the channel sum', () => {
    const channel = [...figures.whereSold.channel, { ...figures.whereSold.channel[1], key: 'web', amountMinor: 1500 }];
    renderCards({ ...figures, whereSold: { ...figures.whereSold, channel } });
    expect(screen.getByTestId('card-where-sold-ring').querySelectorAll('circle')).toHaveLength(3);
    expect(screen.getByTestId('card-where-sold-figure').textContent).toBe(money(4000));
    const centre = screen.getByTestId('card-where-sold-ring-figure').textContent;
    expect(centre).toBe(formatMoney({ amount: 4000, currency: 'EUR' }, undefined, { decimals: 0 }));
    expect(screen.getByTestId('card-where-sold-ring-label').textContent).toBe('3 channels');
    const segments = ringSegments(channel.map((row) => ({ key: row.key, value: row.amountMinor })), 4000);
    expect(segments.reduce((sum, segment) => sum + segment.share, 0)).toBeCloseTo(1, 10);
  });

  it('a negative channel keeps the head and centre on the signed gross, not the positive parts', () => {
    const channel = [
      { ...figures.whereSold.channel[0], amountMinor: 3000 },
      { ...figures.whereSold.channel[1], amountMinor: -500 },
    ];
    renderCards({ ...figures, totals: { ...figures.totals, grossMinor: 2500 }, whereSold: { ...figures.whereSold, channel } });
    expect(screen.getByTestId('card-where-sold-figure').textContent).toBe(money(2500));
    const centre = screen.getByTestId('card-where-sold-ring-figure').textContent;
    expect(centre).toBe(formatMoney({ amount: 2500, currency: 'EUR' }, undefined, { decimals: 0 }));
  });

  it('the other cards keep their bar', () => {
    renderCards(figures);
    expect(screen.getByTestId('card-payments').querySelectorAll('circle')).toHaveLength(0);
  });

  it('folds channels past five into one Other arc in c5', () => {
    const channel = [700, 600, 500, 400, 300, 200, 100].map((amountMinor, i) => ({
      ...figures.whereSold.channel[1], key: `w${i + 1}`, amountMinor,
    }));
    renderCards({ ...figures, totals: { ...figures.totals, grossMinor: 2800 }, whereSold: { ...figures.whereSold, channel } });
    const circles = screen.getByTestId('card-where-sold-ring').querySelectorAll('circle');
    expect(circles).toHaveLength(6);
    expect(circles[5].getAttribute('stroke')).toBe('#8d94a0');
    expect(within(screen.getByTestId('card-where-sold-legend-5')).getByText('Other')).toBeTruthy();
  });

  it('DonutRing gives the sixth part the fifth stroke colour', () => {
    const parts = Array.from({ length: 6 }, (_, i) => ({ key: String(i), value: 100 }));
    render(
      <DonutRing testID="ring" parts={parts} total={600} centre={{ figure: '6', label: '6 channels' }}>
        {null}
      </DonutRing>,
    );
    const circles = screen.getByTestId('ring').querySelectorAll('circle');
    expect(circles).toHaveLength(6);
    expect(circles[5].getAttribute('stroke')).toBe('#8d94a0');
  });

  it("an arc after a part with no arc keeps its own part's colour", () => {
    render(
      <DonutRing testID="ring"
        parts={[{ key: 'store', value: 0 }, { key: 'online', value: 1000 }]}
        total={1000} centre={{ figure: '10', label: '2 channels' }}>
        {null}
      </DonutRing>,
    );
    const circles = screen.getByTestId('ring').querySelectorAll('circle');
    expect(circles).toHaveLength(1);
    expect(circles[0].getAttribute('stroke')).toBe('#00a166');
  });
});
