import * as React from 'react';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PortalHost } from '@tallyui/primitives';
import {
  PrinterForm, type DiscoveredPrinter, type PrinterConnection, type PrinterFormProps, type PrinterSearch, type PrinterSearchProgress,
} from '../settings';

afterEach(cleanup);

const front: readonly DiscoveredPrinter[] = [{ name: 'Front', address: '10.0.0.7' }];
const kitchen: readonly DiscoveredPrinter[] = [{ name: 'Kitchen', address: '10.0.0.9' }];
const HINT = 'If your printer shows a different IP address, add it manually.';

interface Running {
  kind: PrinterConnection; search: PrinterSearch;
  resolve: (printers: readonly DiscoveredPrinter[]) => Promise<void>;
  reject: (reason: unknown) => Promise<void>;
  report: (progress: PrinterSearchProgress) => void;
}

/** A host that never looks at the signal: each search settles only when the test says so. */
const setup = (props: Partial<PrinterFormProps> = {}) => {
  const searches: Running[] = [];
  const onDiscover = vi.fn<NonNullable<PrinterFormProps['onDiscover']>>((kind, search) => new Promise((resolve, reject) => {
    searches.push({
      kind, search,
      resolve: (printers) => act(async () => { resolve(printers); }),
      reject: (reason) => act(async () => { reject(reason); }),
      report: (progress) => act(() => { search.onProgress(progress); }),
    });
  }));
  const form = (mode: 'visible' | 'hidden') => (
    <React.Activity mode={mode}>
      <PrinterForm connections={['network', 'bluetooth', 'usb']} onSave={vi.fn(() => null)} onCancel={vi.fn()} onDiscover={onDiscover} {...props} />
      <PortalHost />
    </React.Activity>
  );
  const { rerender, unmount } = render(form('visible'));
  return { onDiscover, searches, unmount, show: (mode: 'visible' | 'hidden') => rerender(form(mode)) };
};
const press = (button: string) => fireEvent.click(screen.getByTestId(`printer-form-${button}`));
const query = (id: string) => screen.queryByTestId(`printer-form-${id}`);
const box = () => query('progress');
const bar = () => within(screen.getByTestId('printer-form-progress')).getByRole('progressbar');
const drawn = () => (bar().firstElementChild as HTMLElement).style.transform;
const busy = () => {
  const discover = screen.getByTestId('printer-form-discover');
  return [discover.getAttribute('aria-disabled') === 'true', discover.getAttribute('aria-busy') === 'true',
    within(discover).queryByRole('progressbar') !== null];
};
const FREE = [false, false, false];
const BUSY = [true, true, true];
/** Presses Find Printers and returns the search it started. */
const find = (searches: Running[]) => { press('discover'); return searches[searches.length - 1]; };

describe('PrinterForm Find Printers progress', () => {
  it('F1: hands the host a live signal and onProgress, synchronously in the press', () => {
    const { onDiscover } = setup();
    let duringPress = 0;
    act(() => {
      screen.getByTestId('printer-form-discover').click();
      duringPress = onDiscover.mock.calls.length;
    });
    expect(duringPress).toBe(1);
    expect(onDiscover).toHaveBeenCalledOnce();
    const [kind, search] = onDiscover.mock.calls[0];
    expect(kind).toBe('network');
    expect(search.signal).toBeInstanceOf(AbortSignal);
    expect(search.signal.aborted).toBe(false);
    expect(search.onProgress).toBeTypeOf('function');
  });

  it('F2: draws only the Stop button for a host that never reports progress', async () => {
    const { searches } = setup();
    expect(query('discover-stop')).toBeNull();
    const search = find(searches);
    expect(busy()).toEqual(BUSY);
    expect(screen.getByRole('button', { name: 'Stop' })).toBe(query('discover-stop'));
    expect(box()).toBeNull();
    await search.resolve(front);
    expect(query('found-0')).toBeTruthy();
    expect(query('discover-stop')).toBeNull();
    expect(box()).toBeNull();
  });

  it('F3: draws the count, the bar and the hint', () => {
    const { searches } = setup();
    find(searches).report({ tested: 12, total: 254 });
    const text = 'Checking common printer addresses… 12 / 254';
    expect(within(box()!).getByText(text)).toBeTruthy();
    expect(within(box()!).getByText(HINT)).toBeTruthy();
    expect(bar().getAttribute('aria-label')).toBe(text);
    expect(bar().getAttribute('aria-valuenow')).toBe('12');
    expect(bar().getAttribute('aria-valuemax')).toBe('254');
    expect(drawn()).toBe(`translateX(-${100 - (12 / 254) * 100}%)`);
    expect(box()!.closest('[aria-live]')).toBeNull();
    expect(box()!.querySelector('[aria-live]')).toBeNull();
  });

  it('F4: follows later reports, also when the host reuses one object', () => {
    const { searches } = setup();
    const search = find(searches);
    const progress = { tested: 12, total: 254 };
    search.report(progress);
    progress.tested = 200;
    search.report(progress);
    expect(within(box()!).getByText('Checking common printer addresses… 200 / 254')).toBeTruthy();
    expect(bar().getAttribute('aria-valuenow')).toBe('200');
  });

  it('F5: says how many it checked beside the found list', async () => {
    const { searches } = setup();
    const search = find(searches);
    search.report({ tested: 12, total: 100 });
    search.report({ tested: 200, total: 254 });
    await search.resolve(front);
    expect(box()!.textContent).toBe(`Checked 254 common printer addresses${HINT}`);
    expect(within(box()!).queryByRole('progressbar')).toBeNull();
    expect(query('found-0')?.getAttribute('aria-label')).toBe('Front, 10.0.0.7');
    expect(box()!.compareDocumentPosition(query('found')!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(query('discover')!.compareDocumentPosition(box()!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // A report after the end changes nothing.
    search.report({ tested: 1, total: 9 });
    expect(box()!.textContent).toBe(`Checked 254 common printer addresses${HINT}`);
  });

  it('F5: counts a single address in the singular', async () => {
    const { searches } = setup();
    const search = find(searches);
    search.report({ tested: 1, total: 1 });
    await search.resolve(front);
    expect(within(box()!).getByText('Checked 1 common printer address')).toBeTruthy();
  });

  it('F6: says how many it checked beside No printers found', async () => {
    const { searches } = setup();
    const search = find(searches);
    search.report({ tested: 254, total: 254 });
    await search.resolve([]);
    expect(box()!.textContent).toBe(`Checked 254 common printer addresses${HINT}`);
    expect(within(box()!).queryByRole('progressbar')).toBeNull();
    expect(query('found-empty')?.textContent).toBe('No printers found');
  });

  it('F7: opens the checked line to the addresses', async () => {
    const { searches } = setup();
    const search = find(searches);
    search.report({ tested: 2, total: 2, addresses: ['10.0.0.1', '10.0.0.2'] });
    expect(query('progress-toggle')).toBeNull();
    await search.resolve([]);
    const toggle = screen.getByRole('button', { name: 'Checked 2 common printer addresses' });
    expect(toggle).toBe(query('progress-toggle'));
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(query('progress-addresses')).toBeNull();
    press('progress-toggle');
    expect(query('progress-addresses')?.textContent).toBe('10.0.0.1, 10.0.0.2');
  });

  it.each([['absent', undefined], ['empty', []]])('F7: is plain text when the last addresses are %s', async (_, addresses) => {
    const { searches } = setup();
    const search = find(searches);
    search.report({ tested: 1, total: 2, addresses: ['10.0.0.1'] });
    search.report({ tested: 2, total: 2, addresses });
    await search.resolve([]);
    expect(within(box()!).getByText('Checked 2 common printer addresses')).toBeTruthy();
    expect(query('progress-toggle')).toBeNull();
  });

  it('F8: closes the box when the search fails', async () => {
    const { searches } = setup();
    const search = find(searches);
    search.report({ tested: 12, total: 254 });
    await search.reject(new Error('denied'));
    expect(box()).toBeNull();
    expect(query('error')?.textContent).toBe('Could not search for printers');
    expect(busy()).toEqual(FREE);
  });

  it('F9: Stop aborts and frees the form at once, though the host ignores the signal', () => {
    const { searches } = setup();
    const search = find(searches);
    search.report({ tested: 12, total: 254 });
    press('discover-stop');
    expect(search.search.signal.aborted).toBe(true);
    expect(busy()).toEqual(FREE);
    expect(query('discover-stop')).toBeNull();
    expect(box()).toBeNull();
    expect(query('error')).toBeNull();
  });

  it('F10: draws what a stopped search had found', async () => {
    const { searches } = setup();
    const search = find(searches);
    search.report({ tested: 12, total: 254 });
    press('discover-stop');
    await search.resolve(front);
    expect(query('found-0')?.getAttribute('aria-label')).toBe('Front, 10.0.0.7');
    expect(box()).toBeNull();
  });

  it('F10: drops what a stopped search had found once another connection is shown', async () => {
    const { searches } = setup();
    const search = find(searches);
    press('discover-stop');
    press('connection-bluetooth');
    await search.resolve(front);
    expect(query('found')).toBeNull();
  });

  it('F11: a stopped search that found nothing does not say No printers found', async () => {
    const { searches } = setup();
    const search = find(searches);
    press('discover-stop');
    await search.resolve([]);
    expect(query('found-empty')).toBeNull();
    expect(query('found')).toBeNull();
  });

  it('F12: a stopped search that rejects shows no error', async () => {
    const { searches } = setup();
    const search = find(searches);
    press('discover-stop');
    await search.reject(new DOMException('Aborted', 'AbortError'));
    expect(query('error')).toBeNull();
    expect(busy()).toEqual(FREE);
  });

  it('F13: a stopped search cannot draw progress', () => {
    const { searches } = setup();
    const search = find(searches);
    press('discover-stop');
    search.report({ tested: 13, total: 254 });
    expect(box()).toBeNull();
  });

  it('F14: a stopped search is ignored once a newer one has started', async () => {
    const { searches } = setup();
    const first = find(searches);
    press('discover-stop');
    const second = find(searches);
    expect(searches).toHaveLength(2);
    second.report({ tested: 5, total: 254 });
    first.report({ tested: 99, total: 100 });
    await first.resolve(front);
    expect(query('found')).toBeNull();
    expect(busy()).toEqual(BUSY);
    expect(within(box()!).getByText('Checking common printer addresses… 5 / 254')).toBeTruthy();
    await second.resolve(kitchen);
    expect(query('found-0')?.getAttribute('aria-label')).toBe('Kitchen, 10.0.0.9');
    expect(query('found-1')).toBeNull();
    expect(busy()).toEqual(FREE);
  });

  it('F15: a search left running on another connection is still there on the way back', () => {
    const { searches } = setup();
    const search = find(searches);
    search.report({ tested: 12, total: 254 });
    press('connection-bluetooth');
    expect(search.search.signal.aborted).toBe(false);
    expect(box()).toBeNull();
    expect(query('discover-stop')).toBeNull();
    expect(busy()).toEqual(FREE);
    search.report({ tested: 40, total: 254 });
    expect(box()).toBeNull();
    press('connection-network');
    expect(busy()).toEqual(BUSY);
    expect(query('discover-stop')).toBeTruthy();
    expect(within(box()!).getByText('Checking common printer addresses… 40 / 254')).toBeTruthy();
  });

  it('F15: a search that finishes while another connection is shown leaves no box behind', async () => {
    const { searches } = setup();
    const search = find(searches);
    search.report({ tested: 12, total: 254 });
    press('connection-bluetooth');
    await search.resolve(front);
    press('connection-network');
    expect(box()).toBeNull();
    expect(query('found')).toBeNull();
    expect(busy()).toEqual(FREE);
  });

  it('F16: a search on another connection stops the earlier one', async () => {
    const { searches } = setup();
    const network = find(searches);
    network.report({ tested: 12, total: 254 });
    press('connection-bluetooth');
    const bluetooth = find(searches);
    expect(bluetooth.kind).toBe('bluetooth');
    expect(network.search.signal.aborted).toBe(true);
    expect(bluetooth.search.signal.aborted).toBe(false);
    await network.resolve(front);
    expect(busy()).toEqual(BUSY);
    press('connection-network');
    expect(busy()).toEqual(FREE);
    expect(box()).toBeNull();
  });

  it('F17: leaving the form aborts the search and nothing is drawn after', async () => {
    const complaints = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { searches, unmount } = setup();
    const search = find(searches);
    unmount();
    expect(search.search.signal.aborted).toBe(true);
    search.report({ tested: 12, total: 254 });
    await search.resolve([]);
    expect(query('progress')).toBeNull();
    expect(complaints).not.toHaveBeenCalled();
    complaints.mockRestore();
  });

  it('F17: a form hidden while searching comes back free, not busy for good', () => {
    const { searches, show } = setup();
    const search = find(searches);
    search.report({ tested: 12, total: 254 });
    show('hidden');
    expect(search.search.signal.aborted).toBe(true);
    show('visible');
    expect(busy()).toEqual(FREE);
    expect(query('discover-stop')).toBeNull();
    expect(box()).toBeNull();
    press('discover');
    expect(searches).toHaveLength(2);
    expect(searches[1].search.signal.aborted).toBe(false);
  });

  it.each(['resolves', 'rejects'])('F18: never aborts a search after it %s', async (end) => {
    const { searches, unmount } = setup();
    const search = find(searches);
    await (end === 'resolves' ? search.resolve(front) : search.reject(new Error('denied')));
    const next = find(searches);
    press('discover-stop');
    expect(next.search.signal.aborted).toBe(true);
    expect(search.search.signal.aborted).toBe(false);
    await next.resolve([]);
    const last = find(searches);
    await last.resolve([]);
    unmount();
    expect(last.search.signal.aborted).toBe(false);
  });

  it.each([0, -5, NaN, Infinity])('F19: draws no box for a total of %s', async (total) => {
    const { searches } = setup();
    const search = find(searches);
    search.report({ tested: 1, total });
    expect(box()).toBeNull();
    expect(document.body.innerHTML).not.toContain('NaN');
    await search.resolve([]);
    expect(box()).toBeNull();
    expect(document.body.innerHTML).not.toContain('NaN');
  });

  it.each([[300, 254, 'translateX(-0%)'], [-3, 0, 'translateX(-100%)'], [NaN, 0, 'translateX(-100%)']])(
    'F20: keeps a tested count of %s within the total', (tested, shown, transform) => {
      const { searches } = setup();
      find(searches).report({ tested, total: 254 });
      expect(within(box()!).getByText(`Checking common printer addresses… ${shown} / 254`)).toBeTruthy();
      expect(bar().getAttribute('aria-valuenow')).toBe(String(shown));
      expect(drawn()).toBe(transform);
    });

  it.each(['bluetooth', 'usb'])('F21: draws no box for %s, and the search goes on', async (kind) => {
    const { searches } = setup();
    press(`connection-${kind}`);
    const search = find(searches);
    search.report({ tested: 1, total: 3 });
    expect(box()).toBeNull();
    expect(busy()).toEqual(BUSY);
    // Nor is it kept for the network connection.
    press('connection-network');
    expect(box()).toBeNull();
    press(`connection-${kind}`);
    await search.resolve(front);
    expect(query('found-0')).toBeTruthy();
    expect(box()).toBeNull();
  });

  it('F22: draws progress reported before onDiscover returns', () => {
    setup({ onDiscover: (_, { onProgress }) => { onProgress({ tested: 12, total: 254 }); return new Promise(() => {}); } });
    press('discover');
    expect(within(box()!).getByText('Checking common printer addresses… 12 / 254')).toBeTruthy();
    expect(bar().getAttribute('aria-valuenow')).toBe('12');
  });

  it('F23: choosing a found printer closes the box with the list', async () => {
    const { searches } = setup();
    const search = find(searches);
    search.report({ tested: 254, total: 254 });
    await search.resolve(front);
    expect(box()).toBeTruthy();
    press('found-0');
    expect(query('found')).toBeNull();
    expect(box()).toBeNull();
  });

  it('F24: a new search clears the earlier box', async () => {
    const { searches } = setup();
    const search = find(searches);
    search.report({ tested: 254, total: 254 });
    await search.resolve([]);
    expect(box()).toBeTruthy();
    press('discover');
    expect(box()).toBeNull();
  });

  it('F24: changing the connection clears the earlier box for good', async () => {
    const { searches } = setup();
    const search = find(searches);
    search.report({ tested: 254, total: 254 });
    await search.resolve([]);
    expect(box()).toBeTruthy();
    press('connection-bluetooth');
    expect(box()).toBeNull();
    press('connection-network');
    expect(box()).toBeNull();
  });
});
