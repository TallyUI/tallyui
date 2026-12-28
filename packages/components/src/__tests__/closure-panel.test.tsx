import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { formatMoney, type Correction, type StoreClosure } from '@tallyui/core';
import type { StoreClosureState } from '@tallyui/pos';
import { PortalHost } from '@tallyui/primitives';
import { I18nProvider } from '../i18n';
import { ClosurePanel, type ClosurePanelProps } from '../reports';

const closure: StoreClosure = {
  id: 'z1', number: 7, registerId: 'front', sessionId: 's1', reason: 'Day end',
  openedAt: '2026-11-30T08:00:00Z', closedAt: '2026-11-30T10:00:00Z', printCount: 0, unsyncedCount: 0,
  expected: { cash: 10000, card: 5000 }, counted: { cash: 9500, card: 5000 }, variance: { cash: -500, card: 0 },
};
const state = (value: StoreClosure | null, overrides: Partial<StoreClosureState> = {}): StoreClosureState => ({
  closure: value, loading: false, error: undefined, refetch: vi.fn(async () => {}), ...overrides,
});
const recount = (id: number, counted: Record<string, number>, approver: Correction['approver'] = null): Correction => ({
  id, type: 'recount', figures: { counted }, created_at: `2026-11-30T10:0${id}:00Z`,
  actor: { id: 'a', name: 'Ana' }, approver, reason: 'Miscount',
});
const lateSale = (id: number, cash: number): Correction => ({
  id, type: 'late_sale', figures: { expected_delta: { cash } }, created_at: `2026-11-30T10:0${id}:00Z`,
  actor: { id: 'a', name: 'Ana' }, approver: null, reason: '',
});
const money = (minor: number) => formatMoney({ amount: minor, currency: 'EUR' });
const reversedRefund: Correction = {
  ...lateSale(1, 0), type: 'late_refund', figures: { expected_delta: { external: 1200 }, refunds_delta: -1200 },
};
const text = (part: string) => screen.getByTestId(`closure-panel-${part}`).textContent;

function setup(value: StoreClosureState, props: Partial<ClosurePanelProps> = {}) {
  const onClose = vi.fn();
  render(<ClosurePanel state={value} currency="EUR" online onClose={onClose} {...props} />,
    { wrapper: ({ children }) => <>{children}<PortalHost /></> });
  return onClose;
}

afterEach(cleanup);

describe('ClosurePanel', () => {
  it('formats correction dates in the app language', () => {
    const correction = recount(1, { cash: 10000 });
    render(<I18nProvider locale="de">
      <ClosurePanel state={state({ ...closure, corrections: [correction] })} currency="EUR" online onClose={vi.fn()} />
      <PortalHost />
    </I18nProvider>);
    const date = new Date(correction.created_at);
    const options = { dateStyle: 'medium', timeStyle: 'short' } as const;
    expect(screen.getByText(new Intl.DateTimeFormat('de', options).format(date))).toBeTruthy();
    expect(screen.queryByText(new Intl.DateTimeFormat('en', options).format(date))).toBeNull();
  });

  it('titles the panel with the closure number and shows the scope', () => {
    setup(state(closure), { scope: 'Front counter · 10:00' });
    expect(text('title')).toBe('Closure #7');
    expect(text('scope')).toBe('Front counter · 10:00');
  });

  it('shows settled figures after a recount, and lists a tender only a correction adds', () => {
    setup(state({ ...closure, corrections: [recount(1, { cash: 10000 }),
      { ...lateSale(2, 0), figures: { expected_delta: { voucher: 300 } } }] }));
    expect(text('counted-cash')).toBe(money(10000));
    expect(text('expected-cash')).toBe(money(10000));
    expect(text('variance-cash')).toBe(money(0));
    expect(text('variance-eyebrow')).toContain('Exact');
    expect(text('expected-voucher')).toContain(money(300));
  });

  it('U1: an uncounted tender shows expected only', () => {
    setup(state({ ...closure, expected: { ...closure.expected, external: 531 } }));
    expect(text('counted-external')).toBe('Not counted');
    expect(text('expected-external')).toBe(`Expected ${money(531)}`);
    expect(screen.queryByTestId('closure-panel-variance-external')).toBeNull();
  });

  it('U2: an uncounted tender hides a settled variance', () => {
    setup(state({ ...closure, corrections: [{ ...lateSale(1, 0), figures: { expected_delta: { external: 531 } } }] }));
    expect(text('counted-external')).toBe('Not counted');
    expect(text('expected-external')).toBe(`Expected ${money(531)}`);
    expect(screen.queryByTestId('closure-panel-variance-external')).toBeNull();
  });

  it('U3: a tender counted at zero still shows its shortfall', () => {
    setup(state({ ...closure, expected: { ...closure.expected, external: 531 }, counted: { ...closure.counted, external: 0 } }));
    expect(text('counted-external')).toBe(`Counted ${money(0)}`);
    expect(text('expected-external')).toBe(`Expected ${money(531)}`);
    expect(text('variance-external')).toBe(`${money(531)} short`);
  });

  it('signs the cash hero short and over', () => {
    setup(state(closure));
    expect(text('variance-cash')).toBe(`−${money(500)}`);
    expect(text('variance-eyebrow')?.toLowerCase()).toContain('short');
    cleanup();
    setup(state({ ...closure, counted: { cash: 10300, card: 5000 }, variance: { cash: 300, card: 0 } }));
    expect(text('variance-cash')).toBe(`+${money(300)}`);
    expect(text('variance-eyebrow')?.toLowerCase()).toContain('over');
  });

  it('formats a zero-digit currency in the figures and the notice', () => {
    const yen = (minor: number) => formatMoney({ amount: minor, currency: 'JPY' });
    setup(state({
      ...closure, expected: { cash: 10000 }, counted: { cash: 9500 }, variance: { cash: -500 },
      corrections: [recount(1, { cash: 10000 })],
    }), { currency: 'JPY' });
    expect(text('settled')).toBe(`Recorded ${yen(9500)} · ${yen(500)} short. Settled at ${yen(10000)} after 1 recount.`);
    expect(text('counted-cash')).toBe(yen(10000));
  });

  it('names the recorded result and the recount count in the notice', () => {
    setup(state({ ...closure, corrections: [recount(1, { cash: 10000 })] }));
    expect(text('settled')).toBe(`Recorded ${money(9500)} · ${money(500)} short. Settled at ${money(10000)} after 1 recount.`);
    cleanup();
    setup(state({ ...closure, corrections: [recount(1, { cash: 9800 }), recount(2, { cash: 10000 })] }));
    expect(text('settled')).toMatch(/after 2 recounts\.$/);
  });

  it('uses the late wording when no recount settled the closure', () => {
    setup(state({ ...closure, corrections: [lateSale(1, 200)] }));
    expect(text('settled')).toMatch(/after a late sale, refund or movement\.$/);
    expect(text('settled')).not.toContain('recount');
  });

  it('shows no notice without corrections or when a correction changed nothing', () => {
    setup(state(closure));
    expect(screen.queryByTestId('closure-panel-settled')).toBeNull();
    cleanup();
    setup(state({ ...closure, corrections: [recount(1, { cash: 9500 })] }));
    expect(screen.queryByTestId('closure-panel-settled')).toBeNull();
    expect(text('correction-1')).toContain('Recount');
  });

  it('shows the count note', () => {
    setup(state({ ...closure, countNote: 'Till short' }));
    expect(text('note')).toBe('Note · Till short');
  });

  it('omits the note line when the closure has no count note', () => {
    setup(state(closure));
    expect(screen.queryByTestId('closure-panel-note')).toBeNull();
  });

  it('shows the count note when the store withheld the figures', () => {
    setup(state({ ...closure, expected: undefined, corrections: [recount(1, { cash: 10000 })], countNote: 'Till short' }));
    expect(text('note')).toBe('Note · Till short');
  });

  it('shows no money when the store withheld the figures', () => {
    setup(state({ ...closure, expected: undefined, corrections: [recount(1, { cash: 10000 })] }));
    expect(screen.queryByTestId('closure-panel-figures')).toBeNull();
    expect(screen.queryByTestId('closure-panel-settled')).toBeNull();
    expect(text('correction-1')).toContain('Recount');
    for (const minor of [9500, 10000, 500]) expect(screen.getByTestId('closure-panel').textContent).not.toContain(money(minor));
  });

  it('lists each correction with type, actor, approver when present, reason and time', () => {
    const first = recount(1, { cash: 10000 }, { id: 'm', name: 'Mo' });
    setup(state({ ...closure, corrections: [first, { ...lateSale(2, -200), type: 'late_refund' }] }));
    const time = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(first.created_at));
    for (const value of ['Recount', 'Ana · Approved by Mo', 'Miscount', time]) expect(text('correction-1')).toContain(value);
    expect(text('correction-2')).toContain('Late refund');
    expect(text('correction-2')).not.toContain('Approved by');
  });

  it('L1: labels a reversed refund and shows its signed card and refund amounts', () => {
    setup(state({ ...closure, corrections: [reversedRefund] }));
    expect(text('correction-1')).toContain('Refund reversed');
    expect(text('correction-1')).not.toContain('Late refund');
    expect(text('correction-1-delta-external')).toBe(`Card expected +${money(1200)}`);
    expect(text('correction-1-delta-refunds')).toBe(`Refunds −${money(1200)}`);
  });

  it('L2: labels a late refund and shows its signed cash and refund amounts', () => {
    setup(state({ ...closure, corrections: [{ ...reversedRefund, figures: { expected_delta: { cash: -200 }, refunds_delta: 200 } }] }));
    expect(text('correction-1')).toContain('Late refund');
    expect(text('correction-1-delta-cash')).toBe(`Cash expected −${money(200)}`);
    expect(text('correction-1-delta-refunds')).toBe(`Refunds +${money(200)}`);
  });

  it('L3: keeps the late refund label and omits absent and zero refund amounts', () => {
    setup(state({ ...closure, corrections: [
      { ...reversedRefund, figures: {} }, { ...reversedRefund, id: 2, figures: { refunds_delta: 0 } },
    ] }));
    for (const id of [1, 2]) {
      expect(text(`correction-${id}`)).toContain('Late refund');
      expect(screen.queryByTestId(`closure-panel-correction-${id}-delta-refunds`)).toBeNull();
    }
  });

  it('L4: shows non-zero sale and movement deltas, and none for a recount', () => {
    setup(state({ ...closure, corrections: [
      { ...lateSale(1, 500), figures: { expected_delta: { cash: 500, voucher: 0 }, sales_delta: 500 } },
      { ...lateSale(2, 0), type: 'late_movement', figures: { cash_delta: -300 } },
      recount(3, { cash: 9500 }),
    ] }));
    expect(text('correction-1-delta-cash')).toBe(`Cash expected +${money(500)}`);
    expect(text('correction-1-delta-sales')).toBe(`Sales +${money(500)}`);
    expect(screen.queryByTestId('closure-panel-correction-1-delta-voucher')).toBeNull();
    expect(text('correction-2-delta-cash')).toBe(`Cash expected −${money(300)}`);
    expect(screen.queryAllByTestId(/^closure-panel-correction-3-delta-/)).toHaveLength(0);
  });

  it('L5: names the changed tender without repeating unchanged cash figures', () => {
    setup(state({ ...closure, corrections: [reversedRefund] }));
    expect(text('settled')).toBe('Card settled after a late sale, refund or movement. Cash is as recorded.');
    expect(text('settled')).not.toContain(money(9500));
    expect(text('settled')).not.toContain(money(10000));
  });

  it('L6: keeps the recount notice when only card changes', () => {
    setup(state({ ...closure, corrections: [recount(1, { cash: 9500, card: 4000 })] }));
    expect(text('settled')).toMatch(/after 1 recount\.$/);
    expect(text('settled')).not.toContain('Cash is as recorded');
  });

  it('D1: shows only the cash movement when other deltas are present', () => {
    setup(state({ ...closure, corrections: [
      { ...lateSale(1, 0), type: 'late_movement', figures: { cash_delta: -300, expected_delta: { cash: -300 }, sales_delta: 400 } },
    ] }));
    expect(text('correction-1-delta-cash')).toBe(`Cash expected −${money(300)}`);
    expect(screen.queryAllByTestId(/^closure-panel-correction-1-delta-/)).toHaveLength(1);
  });

  it('D2: shows expected cash and sales for a late sale, not the movement amount', () => {
    setup(state({ ...closure, corrections: [
      { ...lateSale(1, 500), figures: { cash_delta: 999, expected_delta: { cash: 500 }, sales_delta: 500 } },
    ] }));
    expect(text('correction-1-delta-cash')).toBe(`Cash expected +${money(500)}`);
    expect(text('correction-1-delta-sales')).toBe(`Sales +${money(500)}`);
    expect(text('correction-1')).not.toContain(money(999));
    expect(screen.queryAllByTestId(/^closure-panel-correction-1-delta-/)).toHaveLength(2);
  });

  it('D3: shows expected cash and refunds for a late refund, not the movement amount', () => {
    setup(state({ ...closure, corrections: [
      { ...reversedRefund, figures: { cash_delta: 700, expected_delta: { cash: -200 }, refunds_delta: 200 } },
    ] }));
    expect(text('correction-1-delta-cash')).toBe(`Cash expected −${money(200)}`);
    expect(text('correction-1-delta-refunds')).toBe(`Refunds +${money(200)}`);
    expect(text('correction-1')).not.toContain(money(700));
  });

  it('offers Recount only with onRecount, disabled offline', () => {
    const onRecount = vi.fn();
    setup(state(closure));
    expect(screen.queryByTestId('closure-panel-recount')).toBeNull();
    cleanup();
    setup(state(closure), { onRecount, online: false });
    expect(screen.getByTestId('closure-panel-recount').getAttribute('aria-disabled')).toBe('true');
    expect(text('recount-offline')).toBe('Connect to recount');
    cleanup();
    setup(state({ ...closure, expected: undefined }), { onRecount });
    fireEvent.click(screen.getByTestId('closure-panel-recount'));
    expect(onRecount).toHaveBeenCalledTimes(1);
  });

  it('disables Recount while loading, after an error, or with no closure', () => {
    for (const value of [state(closure, { loading: true }), state(closure, { error: new Error('Nope') }), state(null)]) {
      setup(value, { onRecount: vi.fn() });
      expect(screen.getByTestId('closure-panel-recount').getAttribute('aria-disabled')).toBe('true');
      cleanup();
    }
  });

  it('shows loading, error with Retry, and empty states', () => {
    setup(state(null, { loading: true }));
    expect(text('loading')).toBe('Loading…');
    cleanup();
    const failed = state(closure, { error: new Error('Store down') });
    setup(failed);
    expect(text('error')).toBe('Store down');
    fireEvent.click(screen.getByTestId('closure-panel-retry'));
    expect(failed.refetch).toHaveBeenCalledTimes(1);
    cleanup();
    setup(state(null));
    expect(text('empty')).toBe('No closure to show');
  });

  it('calls onClose from Close', () => {
    const onClose = setup(state(closure));
    fireEvent.click(screen.getByTestId('closure-panel-close'));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('offers Print closure only with onPrint, in the footer, and prints once per press', async () => {
    setup(state(closure));
    expect(screen.queryByTestId('closure-panel-print')).toBeNull();
    cleanup();
    const onPrint = vi.fn();
    setup(state(closure), { onPrint });
    expect(text('print')).toBe('Print closure');
    expect(screen.getByTestId('closure-panel-footer').contains(screen.getByTestId('closure-panel-print'))).toBe(true);
    fireEvent.click(screen.getByTestId('closure-panel-print'));
    expect(onPrint).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(text('print')).toBe('Print closure'));
  });

  it('shows Printing… and disables Print while a print is pending', async () => {
    let finish: (value: boolean | void) => void = () => {};
    const onPrint = vi.fn(() => new Promise<boolean | void>((resolve) => { finish = resolve; }));
    setup(state(closure), { onPrint });
    fireEvent.click(screen.getByTestId('closure-panel-print'));
    expect(text('print')).toBe('Printing…');
    expect(screen.getByTestId('closure-panel-print').getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(screen.getByTestId('closure-panel-print'));
    expect(onPrint).toHaveBeenCalledTimes(1);
    await act(async () => finish());
    expect(text('print')).toBe('Print closure');
    expect(screen.queryByTestId('closure-panel-print-error')).toBeNull();
  });

  it('shows the failure line when onPrint resolves false', async () => {
    setup(state(closure), { onPrint: vi.fn(async () => false) });
    expect(screen.queryByTestId('closure-panel-print-error')).toBeNull();
    fireEvent.click(screen.getByTestId('closure-panel-print'));
    await waitFor(() => expect(text('print-error')).toBe('Printing failed. Try again.'));
  });

  it('shows the thrown message when onPrint rejects', async () => {
    setup(state(closure), { onPrint: vi.fn(async () => { throw new Error('Printer offline'); }) });
    fireEvent.click(screen.getByTestId('closure-panel-print'));
    await waitFor(() => expect(text('print-error')).toBe('Printer offline'));
  });

  it('keeps Print enabled offline and disables it with no closure', () => {
    setup(state(closure), { onPrint: vi.fn(), online: false });
    expect(screen.getByTestId('closure-panel-print').getAttribute('aria-disabled')).not.toBe('true');
    cleanup();
    setup(state(null, { loading: true }), { onPrint: vi.fn() });
    expect(screen.getByTestId('closure-panel-print').getAttribute('aria-disabled')).toBe('true');
  });

  it('orders the footer Close, Print closure, Recount…', () => {
    setup(state(closure), { onPrint: vi.fn(), onRecount: vi.fn() });
    const ids = Array.from(screen.getByTestId('closure-panel-footer').querySelectorAll('[data-testid]'))
      .map((node) => node.getAttribute('data-testid'))
      .filter((id) => ['closure-panel-close', 'closure-panel-print', 'closure-panel-recount'].includes(id ?? ''));
    expect(ids).toEqual(['closure-panel-close', 'closure-panel-print', 'closure-panel-recount']);
  });
});

it.each([['other', "Another store's currency"], ['unknown', 'Currency not known']] as const)(
  'R7 a report with currency mismatch %s: the reason in place of the figures, no recount', (currencyMismatch, reason) => {
    const onRecount = vi.fn();
    setup(state({ ...closure, currencyMismatch }), { onRecount }); // Figures and all: the panel leaves them out itself.
    expect(text('currency')).toBe(reason);
    expect(screen.queryByTestId('closure-panel-figures')).toBeNull();
    expect(text('body')).not.toMatch(/\d/);
    const button = screen.getByTestId('closure-panel-recount');
    expect((button as HTMLButtonElement).disabled || button.getAttribute('aria-disabled') === 'true').toBe(true);
    fireEvent.click(button);
    expect(onRecount).not.toHaveBeenCalled();
  });

it('R7 a report without a mismatch shows no currency reason and can be recounted', () => {
  const onRecount = vi.fn();
  setup(state(closure), { onRecount });
  expect(screen.queryByTestId('closure-panel-currency')).toBeNull();
  fireEvent.click(screen.getByTestId('closure-panel-recount'));
  expect(onRecount).toHaveBeenCalledTimes(1);
});

describe('ClosurePanel correction times', () => {
  const correction = { ...recount(1, { cash: 10000 }), created_at: '2026-11-30T23:30:00Z' };
  const corrected = { ...closure, corrections: [correction] };
  const date = new Date(correction.created_at);
  const options = { dateStyle: 'medium', timeStyle: 'short' } as const;

  it.each([
    ['P1', 'Pacific/Auckland', 'America/New_York'],
    ['P2', 'America/New_York', 'Pacific/Auckland'],
  ])('%s shows the correction time in %s', (_, timezone, otherZone) => {
    const expected = new Intl.DateTimeFormat('en', { ...options, timeZone: timezone }).format(date);
    setup(state(corrected), { timezone });
    const first = text('correction-1');
    expect(first).toContain(expected);
    cleanup();
    setup(state(corrected), { timezone: otherZone });
    expect(text('correction-1')).not.toBe(first);
  });

  it('P3 uses the device zone when timezone is omitted', () => {
    setup(state(corrected));
    expect(text('correction-1')).toContain(new Intl.DateTimeFormat('en', options).format(date));
  });

  it('P4 uses the device zone for device', () => {
    setup(state(corrected), { timezone: 'device' });
    expect(text('correction-1')).toContain(new Intl.DateTimeFormat('en', options).format(date));
  });

  it('P5 uses the device zone for an unknown zone', () => {
    setup(state(corrected), { timezone: 'Not/AZone' });
    expect(text('correction-1')).toContain(new Intl.DateTimeFormat('en', options).format(date));
  });

  it('P6 shows the raw correction time for an invalid date', () => {
    setup(state({ ...closure, corrections: [{ ...correction, created_at: 'no date' }] }), { timezone: 'Pacific/Auckland' });
    expect(text('correction-1')).toContain('no date');
  });
});
