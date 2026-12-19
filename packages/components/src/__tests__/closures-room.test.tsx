import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ClosuresRoom, type ClosureRow, type ClosuresRoomProps, type OpenSessionRow } from '../reports';

vi.mock('react-native', async (importOriginal) => {
  const rn = await importOriginal<typeof import('react-native')>();
  return { ...rn,
    Text: (props: React.ComponentProps<typeof rn.Text>) => <rn.Text {...props} {...{ dataSet: { class: props.className ?? '' } }} /> };
});

afterEach(cleanup);

const row: ClosureRow = { day: '2026-12-01', closure: {
  id: 'one', number: 7, registerId: 'reg', sessionId: 'morning', reason: 'Day end', printCount: 0, unsyncedCount: 0,
  openedAt: '2026-12-01T08:00:00Z', closedAt: '2026-12-01T12:00:00Z', expected: { cash: 1000 }, counted: { cash: 975 },
} };
const session: OpenSessionRow = { id: 'afternoon', registerName: 'Front', openedAt: '2026-12-01T13:00:00Z',
  status: 'open', openedBy: 'ana' };
const defaults: ClosuresRoomProps = { rows: [row], currency: 'GBP', timezone: 'UTC', status: 'ready',
  now: () => new Date('2026-12-01T14:00:00Z'), scopeFrom: row.day, scopeTo: '2026-12-02' };
const setup = (props: Partial<ClosuresRoomProps> = {}) => render(<ClosuresRoom {...defaults} {...props} />);
const get = (id: string) => screen.getByTestId(id);
const click = (id: string) => fireEvent.click(get(id));
const classes = (el: Element) => el.getAttribute('data-class')?.split(' ') ?? [];

describe('ClosuresRoom', () => {
  it('composes stats, list and one session card per shown session', async () => {
    const onPrintXReport = vi.fn();
    setup({ sessions: [session, { ...session, id: 'second', openedBy: 'other', registerName: 'Back' }], cashierId: 'ana', onPrintXReport });
    expect(get('closure-stat-sessions').textContent).toBe('2');
    const list = within(get('closure-list'));
    expect(list.getByText('2 sessions')).toBeTruthy();
    expect(list.getByTestId('reports-session-card').textContent).toContain('Open · Front');
    expect(list.queryByText(/Open · Back/)).toBeNull();
    expect(screen.queryByTestId('closures-export')).toBeNull();
    await act(async () => { click('reports-session-print'); });
    expect(onPrintXReport).toHaveBeenCalledWith(session);
  });

  it("a historical scope leaves today's open sessions out of the stats", () => {
    setup({ scopeFrom: '2026-11-20', scopeTo: '2026-11-25', now: () => new Date('2026-12-01T14:00:00Z'),
      rows: [{ ...row, openingFloatMinor: 1000 }], sessions: [{ ...session, countedFloatMinor: 5000 }] });
    expect(get('closure-stat-sessions').textContent).toBe('1');
    expect(get('closure-stat-cash-at-open').textContent).toContain('£10.00');
  });

  it('REPORTS-ACTION-TEXT-SIZE: the Export CSV label is text-base (14 px), as v2', () => {
    setup({ onExportCsv: vi.fn(), storeName: 'West' });
    const el = within(get('closures-export')).getByText('Export CSV', { exact: true });
    expect(classes(el)).toContain('text-base');
    expect(classes(el)).not.toContain('text-sm');
  });

  it('exports the rows through onExportCsv with the closures file name', () => {
    const onExportCsv = vi.fn();
    setup({ onExportCsv, storeName: 'West' });
    click('closures-export');
    expect(onExportCsv).toHaveBeenCalledWith([
      '"Business day","Closure","Register","Store","Opened","Closed","Closer","Expected (cash)","Counted (cash)","Variance (cash)","Status"',
      '"2026-12-01","7","reg","West","2026-12-01T08:00:00Z","2026-12-01T12:00:00Z","Cashier","10.00","9.75","0.25 short",""',
    ].join('\r\n'), 'closures-2026-12-01-2026-12-02.csv');
  });

  it('disables export while the Open filter is selected', () => {
    const onExportCsv = vi.fn();
    setup({ onExportCsv });
    click('closures-filter-open');
    expect(get('closures-export').getAttribute('aria-disabled')).toBe('true');
    click('closures-export');
    expect(onExportCsv).not.toHaveBeenCalled();
    click('closures-filter-closed');
    click('closures-export');
    expect(onExportCsv).toHaveBeenCalledOnce();
  });

  it("shows the export error when the host's export rejects", async () => {
    setup({ onExportCsv: vi.fn().mockRejectedValueOnce(new Error('Export rejected')) });
    click('closures-export');
    expect((await screen.findByTestId('closures-export-error')).textContent).toBe('Export failed. Try again.');
    click('closures-export');
    expect(screen.queryByTestId('closures-export-error')).toBeNull();
  });

  it.each([
    ['loading', 'Loading...'], ['unavailable', 'Unavailable offline'],
    ['denied', 'Report access is not permitted'], ['error', 'Could not load closures'],
  ] as const)('shows the %s status row', (status, message) => {
    setup({ status, rows: [] });
    expect(get(`closures-${status}`).textContent).toBe(message);
    expect(screen.queryByTestId('closures-empty')).toBeNull();
  });

  it('loads the next page on demand', () => {
    const onLoadMore = vi.fn();
    setup({ hasMore: true, onLoadMore });
    expect(screen.getByText('1 loaded · more to load')).toBeTruthy();
    click('closures-load-more');
    expect(onLoadMore).toHaveBeenCalledOnce();
  });

  it('retries from the error footer', () => {
    const onRetry = vi.fn();
    setup({ status: 'error', hasMore: true, onRetry });
    expect(screen.queryByTestId('closures-load-more')).toBeNull();
    click('closures-retry');
    expect(onRetry).toHaveBeenCalledOnce();
  });

  it('does not open an unavailable closure', () => {
    const onSelect = vi.fn();
    setup({ rows: [{ ...row, unavailable: true }], onSelect });
    click('closure-row-one');
    expect(onSelect).not.toHaveBeenCalled();
  });

  it('opens a closure', () => {
    const onSelect = vi.fn();
    setup({ onSelect });
    click('closure-row-one');
    expect(onSelect).toHaveBeenCalledWith(row);
  });

  it('renders the host panel', () => {
    setup({ panel: <div data-testid="host-panel" /> });
    expect(get('reports-closures').lastElementChild).toBe(get('host-panel'));
  });

  it('hides stats when blind', () => {
    setup({ blind: true });
    expect(screen.queryAllByTestId(/^closure-stat-/)).toHaveLength(0);
    expect(get('closure-list')).toBeTruthy();
  });
});
