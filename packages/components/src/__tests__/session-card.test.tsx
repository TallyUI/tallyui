import * as React from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '../i18n';
import { SessionCard, type OpenSessionRow, type SessionCardProps } from '../reports';

vi.mock('react-native', async (importOriginal) => {
  const rn = await importOriginal<typeof import('react-native')>();
  const withClass = (Base: React.ElementType) => React.forwardRef((props: { className?: string }, ref) =>
    <Base {...props} ref={ref} dataSet={{ class: props.className }} />);
  return { ...rn, View: withClass(rn.View), Text: withClass(rn.Text) };
});

afterEach(cleanup);

const session: OpenSessionRow = {
  id: 'morning', registerName: 'Front', status: 'open', openedAt: '2026-12-02T08:30:00Z',
  openedBy: 'cashier-7', openedByName: 'Ana', sales: 3, expectedMinor: 12550,
};
const defaults = { session, currency: 'GBP', timezone: 'Europe/Madrid' };
const setup = (props: Partial<SessionCardProps> = {}) => render(<SessionCard {...defaults} {...props} />);
const button = () => screen.getByTestId('reports-session-print');

describe('SessionCard', () => {
  it('formats the opening time in the app language and store time zone', () => {
    render(<I18nProvider locale="ar_EG"><SessionCard {...defaults} /></I18nProvider>);
    const date = new Date(session.openedAt);
    const options = { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: defaults.timezone } as const;
    const since = screen.getByText(/^since /).textContent;
    expect(since).toBe(`since ${new Intl.DateTimeFormat('ar-EG', options).format(date)} · Ana · 3 sales`);
    expect(since).not.toContain(new Intl.DateTimeFormat('en', options).format(date));
  });

  it('keeps expected hidden for blind cashiers but retains the opener and sales count', () => {
    const print = vi.fn();
    setup({ blind: true, onPrintXReport: print });
    expect(screen.queryByTestId('session-expected')).toBeNull();
    expect(screen.queryByText('Expected')).toBeNull();
    expect(screen.getByText('since 09:30 · Ana · 3 sales')).toBeTruthy();
    expect(button().getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(button());
    expect(print).not.toHaveBeenCalled();
  });

  it("shows expected cash and the opener's time in the store zone", () => {
    setup({ session: { ...session, status: 'counting', sales: 1 } });
    const status = screen.getByTestId('session-status');
    expect(status.textContent).toBe('Counting · Front');
    expect(status.querySelector('[aria-hidden]')?.getAttribute('data-class')).toContain('bg-warning');
    expect(screen.getByText('since 09:30 · Ana · 1 sale')).toBeTruthy();
    expect(screen.getByTestId('session-expected').textContent).toBe('£125.50');
    expect(screen.getByText('Expected')).toBeTruthy();
  });

  it('names an open session Open with the ok dot', () => {
    setup();
    const status = screen.getByTestId('session-status');
    expect(status.textContent).toBe('Open · Front');
    const title = Array.from(status.querySelectorAll('[data-class]')).find((el) => el.textContent === 'Open · Front');
    expect(title?.getAttribute('data-class')).toContain('text-base');
    expect(title?.getAttribute('data-class')).not.toContain('text-sm');
    expect(status.querySelector('[aria-hidden]')?.getAttribute('data-class')).toContain('bg-success');
    expect(screen.getByTestId('reports-session-card').textContent).not.toContain('●');
  });

  it('draws the open session only for the cashier who opened it', () => {
    const view = setup({ cashierId: session.openedBy });
    expect(screen.getByTestId('reports-session-card')).toBeTruthy();
    view.rerender(<SessionCard {...defaults} cashierId="cashier-8" />);
    expect(view.container.firstChild).toBeNull();
  });

  it('renders nothing for a closed session', () => {
    const view = setup({ session: { ...session, status: 'closed' as OpenSessionRow['status'] } });
    expect(view.container.firstChild).toBeNull();
  });

  it('print X-report calls the host', async () => {
    const print = vi.fn();
    setup({ onPrintXReport: print });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Print X-report' })); });
    expect(print).toHaveBeenCalledTimes(1);
  });

  it('a print rejection says printing failed, and the next press clears it', async () => {
    let finish!: () => void;
    const pending = new Promise<void>((resolve) => { finish = resolve; });
    const print = vi.fn().mockRejectedValueOnce(new Error('offline')).mockReturnValueOnce(pending);
    setup({ onPrintXReport: print });
    await act(async () => { fireEvent.click(button()); });
    expect(screen.getByTestId('session-print-error').textContent).toBe('Printing failed. Try again.');
    expect(button().getAttribute('aria-disabled')).not.toBe('true');
    await act(async () => { fireEvent.click(button()); });
    expect(screen.queryByTestId('session-print-error')).toBeNull();
    expect(button().getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(button());
    expect(print).toHaveBeenCalledTimes(2);
    await act(async () => { finish(); });
    expect(button().getAttribute('aria-disabled')).not.toBe('true');
  });

  it('no Print button without onPrintXReport', () => {
    setup();
    expect(screen.queryByTestId('reports-session-print')).toBeNull();
  });

  it('falls back to Cashier with no opener name and drops the sales count when unknown', () => {
    setup({ session: { ...session, openedByName: undefined, sales: undefined, expectedMinor: undefined } });
    expect(screen.getByText('since 09:30 · Cashier')).toBeTruthy();
    expect(screen.queryByTestId('session-expected')).toBeNull();
  });
});
