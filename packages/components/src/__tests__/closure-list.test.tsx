import * as React from 'react';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { formatMoney, type StoreClosure } from '@tallyui/core';
import { I18nProvider } from '../i18n';
import { ClosureList, type ClosureListProps, type ClosureRow } from '../reports';
import { ScaleProvider } from '../scale/scale-provider';

const tablet = { width: 1024, height: 768, scale: 1, fontScale: 1 };
let dimensions = tablet;
vi.mock('react-native', async (importOriginal) => {
  const rn = await importOriginal<typeof import('react-native')>();
  const withClass = (Base: React.ElementType) => React.forwardRef((props: { className?: string }, ref) =>
    <Base ref={ref} {...props} dataSet={{ class: props.className }} />);
  return { ...rn, useWindowDimensions: () => dimensions, View: withClass(rn.View),
    Text: withClass(rn.Text), Pressable: withClass(rn.Pressable) };
});
afterEach(() => { cleanup(); dimensions = tablet; });

const today = '2026-12-03', yesterday = '2026-12-02', older = '2026-12-01';
const defaults = { now: () => new Date('2026-12-02T11:30:00Z'), timezone: 'Pacific/Auckland', currency: 'NZD' };
const row = (id: string, day = today, closure: Partial<StoreClosure> = {}): ClosureRow => ({ day, closure: {
  id, number: 7, registerId: 'register-front', sessionId: `s-${id}`, reason: 'Day end',
  openedAt: '2026-12-02T11:00:00Z', closedAt: '2026-12-02T11:25:00Z', printCount: 0, unsyncedCount: 0,
  expected: { cash: 1000 }, counted: { cash: 975 }, ...closure,
} });
const setup = (rows: readonly ClosureRow[], props: Partial<ClosureListProps> = {}) =>
  render(<ClosureList {...defaults} rows={rows} {...props} />);
const money = (amount: number) => formatMoney({ amount, currency: defaults.currency });
const get = (id: string) => screen.getByTestId(id);
const text = (id: string) => get(id).textContent;
const classes = (id: string) => get(id).getAttribute('data-class')?.split(' ');
const clickTab = (name: string) => fireEvent.click(get(`closures-filter-${name}`));

describe('ClosureList', () => {
  it('formats day headings and row times in the app language', () => {
    const item = row('a', older);
    const list = <ClosureList {...defaults} rows={[item]} />;
    const view = render(<I18nProvider locale="de">{list}</I18nProvider>);
    const date = new Date(`${older}T00:00:00Z`);
    const options = { weekday: 'long', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' } as const;
    const heading = within(get(`closure-day-${older}`));
    expect(heading.getByText(new Intl.DateTimeFormat('de', options).format(date))).toBeTruthy();
    expect(heading.queryByText(new Intl.DateTimeFormat('en', options).format(date))).toBeNull();

    view.rerender(<I18nProvider locale="ar_EG">{list}</I18nProvider>);
    const times = within(get('closure-row-a')).getByText(/→/).textContent?.split(' · ')[0];
    const time = { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: defaults.timezone } as const;
    const dates = [new Date(item.closure.openedAt), new Date(item.closure.closedAt)];
    expect(times).toBe(dates.map(new Intl.DateTimeFormat('ar-EG', time).format).join(' → '));
    expect(times).not.toBe(dates.map(new Intl.DateTimeFormat('en', time).format).join(' → '));
  });

  it("renders today's rows under today's heading when a later day exists", () => {
    const later = '2026-12-04';
    setup([row('now'), row('later', later)]);
    expect(screen.getAllByTestId(/^closure-(day|row)-/).map((el) => el.dataset.testid)).toEqual([
      `closure-day-${today}`, 'closure-row-now', `closure-day-${later}`, 'closure-row-later',
    ]);
  });

  it.each([[today, 'short', 'text-destructive-text'], [yesterday, 'over', 'text-success']])('colours the day result by its sign: %s', (day, sign, tone) => {
    setup([row('short'), row('over', yesterday, { counted: { cash: 1025 } })]);
    expect(within(get(`closure-day-${day}`)).getByText(`${money(25)} ${sign}`).dataset.class?.split(' ')).toContain(tone);
  });

  it("a short day's result uses the muted-safe ink, the row keeps destructive", () => {
    setup([row('short')]);
    const dayClasses = within(get(`closure-day-${today}`)).getByText(`${money(25)} short`).dataset.class?.split(' ');
    expect(dayClasses).toContain('text-destructive-text');
    expect(dayClasses).not.toContain('text-destructive');
    expect(classes('closure-difference-short')).toContain('text-destructive');
  });

  it('shows the raw day when it is not a date', () => {
    setup([row('bad', 'oops')]);
    expect(within(get('closure-day-oops')).getByText('oops')).toBeTruthy();
  });

  it.each([1024, 375])('has a chevron on each row at width %i', (width) => {
    dimensions = { ...tablet, width };
    setup([row('first'), row('second')]);
    for (const id of ['first', 'second']) expect(within(get(`closure-row-${id}`)).getByTestId(`closure-chevron-${id}`)).toBeTruthy();
  });

  it("has v2's default-size chevron, 4.5 spacing units (18 Regular, 22.5 Spacious)", () => {
    setup([row('first')]);
    expect(get('closure-chevron-first').getAttribute('width')).toBe('18');
    cleanup();
    render(<ScaleProvider scale="spacious"><ClosureList {...defaults} rows={[row('first')]} /></ScaleProvider>);
    expect(get('closure-chevron-first').getAttribute('width')).toBe('22.5');
  });

  it('groups stamped days newest first and keeps input order within a day', () => {
    const rows = Object.freeze([row('first', older), row('b', yesterday), row('a', today), row('c', yesterday)]);
    setup(rows);
    expect(screen.getAllByTestId(/^closure-(day|row)-/).map((el) => el.dataset.testid)).toEqual([
      `closure-day-${today}`, 'closure-row-a', `closure-day-${yesterday}`, 'closure-row-b', 'closure-row-c',
      `closure-day-${older}`, 'closure-row-first',
    ]);
    expect(text(`closure-day-${yesterday}`)).toContain(`${money(1950)} counted · ${money(50)} short`);
  });

  it('shows only Unsynced before Corrected, and puts the drawer result last', () => {
    dimensions = { ...tablet, width: 375 };
    setup([{ ...row('a', today, { correctionsCount: 1 }), unsynced: true }, row('b', today, { correctionsCount: 2 })]);
    expect(text('closure-badge-a')).toBe('Unsynced');
    expect(within(get('closure-row-a')).queryByText('Corrected')).toBeNull();
    expect(text('closure-badge-b')).toBe('Corrected');
    expect(get('closure-result-a').nextElementSibling).toBe(get('closure-badge-a'));
  });

  it('badges carried closures after Unsynced and before Corrected', () => {
    const carried = { reason: 'store_switch', correctionsCount: 1 };
    setup([{ ...row('a', today, carried), unsynced: true }, row('b', today, carried), row('c')]);
    expect(text('closure-badge-a')).toBe('Unsynced');
    expect(text('closure-badge-b')).toBe('Carried');
    expect(classes('closure-badge-b')).toContain('bg-warning/15');
    expect(screen.queryByTestId('closure-badge-c')).toBeNull();
  });

  it('opens the tapped closure', () => {
    const onSelect = vi.fn();
    const tapped = { ...row('b'), registerName: 'Front counter', closerName: 'Ana' };
    setup([row('a'), tapped], { onSelect });
    expect(within(get('closure-row-b')).getByText('Closure #7 · Front counter')).toBeTruthy();
    fireEvent.click(get('closure-row-b'));
    expect(onSelect).toHaveBeenCalledExactlyOnceWith(tapped);
  });

  it('labels Today and Yesterday in store time', () => {
    setup([row('a'), row('b', yesterday), row('c', older)]);
    const longDate = new Intl.DateTimeFormat(undefined, {
      weekday: 'long', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC',
    }).format(new Date(`${older}T00:00:00Z`));
    for (const [day, label] of [[today, 'Today'], [yesterday, 'Yesterday'], [older, longDate]]) {
      expect(within(get(`closure-day-${day}`)).getByText(label)).toBeTruthy();
    }
    expect(within(get('closure-row-a')).getByText('00:00 → 00:25 · Unknown cashier')).toBeTruthy();
    expect(within(get('closure-row-a')).getByText('Closure #7 · register')).toBeTruthy();
  });

  it('dims and disables unavailable rows while keeping their figures', () => {
    const onSelect = vi.fn();
    setup([{ ...row('a'), unavailable: true }], { onSelect });
    expect(get('closure-row-a').getAttribute('aria-disabled')).toBe('true');
    expect(classes('closure-row-a')).toContain('opacity-45');
    fireEvent.click(get('closure-row-a'));
    expect(onSelect).not.toHaveBeenCalled();
    expect(text('closure-unavailable-a')).toBe('Unavailable offline');
    expect(text('closure-counted-a')).toBe(money(975));
  });

  it('distinguishes short, over and exact drawer results with semantic tokens', () => {
    setup([row('short'), row('over', yesterday, { corrections: [{ id: 1, type: 'recount', figures: { counted: { cash: 1025 } },
      actor: { id: 'a', name: 'Ana' }, approver: null, reason: 'Miscount', created_at: '2026-12-02T11:30:00Z' }] }),
    row('exact', older, { counted: { cash: 1000 } })]);
    expect(text('closure-badge-over')).toBe('Corrected');
    expect(text('closure-counted-over')).toBe(money(1025));
    expect(text(`closure-day-${yesterday}`)).toContain(`${money(1025)} counted · ${money(25)} over`);
    expect(text(`closure-day-${older}`)).toContain(`${money(1000)} counted · Exact`);
    for (const [id, signed, tone, tint, word, badgeInk] of [
      ['short', `−${money(25)}`, 'text-destructive', 'bg-destructive/15', 'Short', 'text-destructive-text'],
      ['over', `+${money(25)}`, 'text-success', 'bg-success/15', 'Over', 'text-success'],
      ['exact', `${money(0)}`, 'text-muted-foreground', 'bg-muted', 'Exact', 'text-muted-foreground'],
    ]) {
      expect(text(`closure-difference-${id}`)).toBe(signed);
      expect(classes(`closure-difference-${id}`)).toEqual(expect.arrayContaining(['tabular-nums', tone]));
      expect(text(`closure-result-${id}`)).toBe(word);
      expect(classes(`closure-result-${id}`)).toContain(tint);
      const badgeClasses = within(get(`closure-result-${id}`)).getByText(word).dataset.class?.split(' ');
      expect(badgeClasses).toContain(badgeInk);
      if (id === 'short') expect(badgeClasses).not.toContain('text-destructive');
    }
  });

  it('reads the settled variance before the cash difference, per row and per day', () => {
    setup([row('over', today, { expected: { cash: 12000 }, counted: { cash: 12000 }, variance: { cash: 150 } })],
      { currency: 'GBP' });
    expect(text('closure-result-over')).toBe('Over');
    expect(text('closure-difference-over')).toBe('+£1.50');
    expect(text(`closure-day-${today}`)).toContain('£120.00 counted · £1.50 over');
    expect(classes('closure-difference-over')).toContain('text-success');
    expect(classes('closure-result-over')).toContain('bg-success/15');
    expect(within(get(`closure-day-${today}`)).getByText('£1.50 over').dataset.class?.split(' ')).toContain('text-success');
  });

  it('a row with counted cash but no expected cash reads Exact, as v2', () => {
    setup([row('exact', today, { expected: {}, counted: { cash: 975 } })]);
    expect(text('closure-result-exact')).toBe('Exact');
    expect(text('closure-difference-exact')).toBe(money(0));
    expect(classes('closure-difference-exact')).not.toContain('text-success');
    expect(classes('closure-difference-exact')).not.toContain('text-destructive');
    expect(classes('closure-result-exact')).not.toContain('bg-success/15');
    expect(classes('closure-result-exact')).not.toContain('bg-destructive/15');
    expect(text(`closure-day-${today}`)).not.toMatch(/over|short/i);
  });

  it('a day mixing a no-expected row with a short row reads short', () => {
    setup([
      row('none', today, { expected: {}, counted: { cash: 975 } }),
      row('short', today, { expected: { cash: 1000 }, counted: { cash: 975 } }),
    ]);
    expect(text(`closure-day-${today}`)).toContain(`${money(25)} short`);
    expect(within(get(`closure-day-${today}`)).getByText(`${money(25)} short`).dataset.class?.split(' ')).toContain('text-destructive-text');
  });

  it('filters All, Open and Closed without changing the scope count', () => {
    const onFilterChange = vi.fn();
    const props = { ...defaults, rows: [row('a')], openSessions: 1, sessionRows: <span>Open till</span>, onFilterChange };
    const view = render(<ClosureList {...props} />);
    const till = screen.getByText('Open till');
    for (const filter of ['open', 'closed', 'all']) {
      clickTab(filter);
      expect(onFilterChange).toHaveBeenLastCalledWith(filter);
      expect(screen.getByText('2 sessions')).toBeTruthy();
      expect(screen.getByText('Open till')).toBe(till);
      expect(till.parentElement?.style.display === 'none').toBe(filter === 'closed');
      expect(screen.queryAllByTestId(/^closure-row-/)).toHaveLength(filter === 'open' ? 0 : 1);
    }
    view.rerender(<ClosureList {...props} filter="open" />);
    clickTab('closed');
    expect(onFilterChange).toHaveBeenLastCalledWith('closed');
    expect(screen.queryByTestId('closure-row-a')).toBeNull();
    view.rerender(<ClosureList {...props} scopeFrom={older} scopeTo={yesterday} filter="all" />);
    expect(screen.getByText('1 session')).toBeTruthy();
    expect(till.parentElement?.style.display).toBe('none');
  });

  it('labels narrow-window figures and keeps the result beside the status badge', () => {
    dimensions = { ...tablet, width: 375 };
    setup([{ ...row('a'), unsynced: true }]);
    expect(text('closure-figures-a')).toBe(`Expected ${money(1000)} · Counted ${money(975)} · Difference −${money(25)}`);
    expect(screen.queryByTestId('closures-head')).toBeNull();
    for (const cell of ['expected', 'counted', 'difference']) expect(screen.queryByTestId(`closure-${cell}-a`)).toBeNull();
    expect(get('closure-result-a').parentElement).toBe(get('closure-badge-a').parentElement);
    expect(get('closure-result-a').nextElementSibling).toBe(get('closure-badge-a'));
  });

  it('shows Today with an open session and no closed rows, keeping the empty-scope message', () => {
    const view = setup([], { openSessions: 1, scopeDay: today });
    expect(text(`closure-day-${today}`)).toBe('Today');
    expect(screen.getByText('No closures today')).toBeTruthy();
    expect(screen.queryByTestId('closures-empty')).toBeNull();
    clickTab('open');
    expect(screen.queryByText('No closures today')).toBeNull();
    view.rerender(<ClosureList {...defaults} rows={[]} />);
    expect(text('closures-empty')).toBe('No closures in this period');
  });

  it('dashes the money cells when the store withholds figures', () => {
    setup([row('full'), row('withheld', today, { expected: undefined })]);
    expect(text('closure-result-full')).toBe('Short');
    for (const cell of ['expected', 'counted', 'difference']) expect(text(`closure-${cell}-withheld`)).toBe('—');
    expect(screen.queryByTestId('closure-result-withheld')).toBeNull();
    expect(text(`closure-day-${today}`)).toBe('Today');
  });

  it('hides the count while the read is unknown', () => {
    setup([row('a')], { unknown: true });
    expect(screen.queryByText(/\d+ sessions?/)).toBeNull();
    expect(get('closure-row-a')).toBeTruthy();
  });
});

describe.each([[1280, 800], [390, 844]])('R8 reports in another or an unknown currency (%i x %i)', (width, height) => {
  const left = (id: string, currencyMismatch: 'other' | 'unknown', day = yesterday) =>
    row(id, day, { currencyMismatch }); // Figures and all: the list leaves them out itself, whatever a connector gives.
  const show = (rows: readonly ClosureRow[]) => { dimensions = { ...tablet, width, height }; setup(rows); };

  it.each([['other', "Another store's currency"], ['unknown', 'Currency not known']] as const)('%s: dashes and the reason, never 0', (mismatch, reason) => {
    show([left('a', mismatch)]);
    expect(text('closure-currency-a')).toBe(reason);
    if (width === 1280) for (const id of ['expected', 'counted', 'difference']) expect(text(`closure-${id}-a`)).toBe('—');
    else expect(text('closure-figures-a')).toBe('Expected — · Counted — · Difference —');
    expect(screen.queryByTestId('closure-result-a')).toBeNull();
    expect(text('closure-row-a')).not.toContain('0.00');
  });

  it('one of three: the day sums the other two and says one is left out', () => {
    show([row('a', yesterday), left('b', 'other'), row('c', yesterday)]);
    expect(text(`closure-day-${yesterday}`)).toBe(`Yesterday${money(1950)} counted · ${money(50)} short · 1 report left out`);
  });

  it('only such reports: no sum, and how many', () => {
    show([left('a', 'other'), left('b', 'unknown')]);
    expect(text(`closure-day-${yesterday}`)).toBe('Yesterday2 reports left out');
  });

  it('beside a report whose figures are withheld: no sum, as today', () => {
    show([left('a', 'other'), row('b', yesterday, { counted: undefined })]);
    expect(text(`closure-day-${yesterday}`)).toBe('Yesterday1 report left out');
    expect(screen.queryByTestId('closure-currency-b')).toBeNull();
  });
});
