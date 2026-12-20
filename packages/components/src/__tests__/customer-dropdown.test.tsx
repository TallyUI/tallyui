import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ConnectorUnauthorizedError, CustomerServiceError, type Customer } from '@tallyui/core';
import { Popover, PortalHost } from '@tallyui/primitives';
import { I18nProvider } from '../i18n';
import { CustomerDropdown, type CustomerDropdownProps } from '../customer/customer-dropdown';
import { ShortcutProvider, useShortcut } from '../shell/shortcuts';
import { findFiber, renderedClasses, renderedClassName } from './fiber';

const alice: Customer = { id: 'alice', name: 'Alice Martin', email: 'alice@test.com' };
const abby: Customer = { id: 'abby', name: 'Abby', email: 'abby@test.com' };
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
const props = (over: Partial<CustomerDropdownProps> = {}): CustomerDropdownProps => ({ search: vi.fn(), selected: null, onSelect: vi.fn(), online: true, ...over });
const ui = (p: CustomerDropdownProps) => <><CustomerDropdown {...p} /><PortalHost /></>;
const chip = () => screen.getByTestId('customer-dropdown-chip');
const field = () => screen.queryByLabelText('Search customers');
const typeQuery = (value: string) => fireEvent.change(field()!, { target: { value } });
const advance = (ms = 250) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const names = () => screen.getAllByRole('option').map((option) => option.getAttribute('aria-label'));
const key = (target: Element | Document, name: string) => act(() => { fireEvent.keyDown(target, { key: name }); fireEvent.keyUp(target, { key: name }); });
/** `n` customers with ids (and names) `c<offset + i>`. */
const many = (n: number, offset = 0): Customer[] => Array.from({ length: n }, (_, i) => ({ id: `c${offset + i}`, name: `c${offset + i}` }));
const list = () => screen.getByTestId('customer-dropdown-list');
// jsdom measures everything as 0, so any scroll reads as "at the end". react-native-web's ScrollView calls onScroll once at
// the start of a scroll and once more at its end (a 100 ms timer); running that timer here, while the page just asked for is
// still in flight, makes one endReached() one whole scroll gesture, and the next scroll starts afresh (no throttle wait).
const endReached = () => act(async () => { fireEvent.scroll(list()); vi.advanceTimersByTime(100); });

beforeEach(() => vi.useFakeTimers());
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe('CustomerDropdown', () => {
  const classOf = (node: Element) => renderedClassName(node)?.split(/\s+/);

  it('PE3: opening the chip replaces its base border with the selected fill colour', () => {
    render(ui(props()));
    const closed = renderedClasses(chip());
    expect(closed).toContain('border-border');
    expect(closed).toContain('bg-card');

    fireEvent.click(chip());
    const open = renderedClasses(chip());
    expect(open).toContain('border-selected');
    expect(open).toContain('bg-selected');
    expect(open).not.toContain('border-border');
    expect(open).not.toContain('border-primary/30');
  });

  it("CP1 customer rows carry the 20 px avatar beside the name line; Guest's glyph is 20 px", async () => {
    render(ui(props({ browse: async () => [alice] })));
    fireEvent.click(chip());
    await advance();
    const customer = screen.getByTestId('customer-dropdown-option-alice');
    expect(classOf(customer)).toContain('items-start');
    expect(classOf(customer)).not.toContain('items-center');
    const avatar = classOf(customer.firstElementChild!);
    expect(avatar).toEqual(expect.arrayContaining(['h-5', 'w-5', 'mt-0.5']));
    expect(avatar).not.toContain('h-6');
    const guest = screen.getByTestId('customer-dropdown-option-guest');
    expect(classOf(guest)).toContain('items-center');
    const glyph = classOf(guest.firstElementChild!);
    expect(glyph).toEqual(expect.arrayContaining(['h-5', 'w-5']));
    expect(glyph).not.toContain('h-6');
  });

  it('CP2 rows tint light primary on hover and focus, not grey', async () => {
    render(ui(props({ browse: async () => [alice] })));
    fireEvent.click(chip());
    await advance();
    for (const id of ['guest', 'alice']) {
      const classes = classOf(screen.getByTestId(`customer-dropdown-option-${id}`));
      expect(classes).toContain('web:hover:bg-primary/10');
      expect(classes).toContain('web:focus:bg-primary/10');
      expect(classes).not.toContain('web:focus:bg-accent');
    }
  });

  it('CP3 the search field focuses to one 2px primary border, 46px tall, and blur restores it', () => {
    render(ui(props()));
    fireEvent.click(chip());
    fireEvent.focus(field()!);
    const focused = classOf(field()!.parentElement!);
    expect(focused).toEqual(expect.arrayContaining(['border-2', 'border-primary', 'px-[11px]', 'h-[46px]', 'ring-0']));
    expect(focused).not.toContain('ring-2');
    expect(focused).not.toContain('ring-offset-2');
    expect(focused).not.toContain('px-3');

    fireEvent.blur(field()!);
    const blurred = classOf(field()!.parentElement!);
    expect(blurred).toEqual(expect.arrayContaining(['border', 'border-input', 'px-3', 'h-[46px]']));
    expect(blurred).not.toContain('border-2');
    expect(blurred).not.toContain('border-primary');
    expect(blurred).not.toContain('ring-2');
  });

  it("CP4 the closed chip's Guest glyph is v2's 20 px xs", () => {
    render(ui(props({ selected: null })));
    const glyph = classOf(chip().firstElementChild!);
    expect(glyph).toEqual(expect.arrayContaining(['h-5', 'w-5']));
    expect(glyph).not.toContain('h-6');
  });

  it("CP5 the closed chip draws a selected customer's initials on the 20 px avatar, semibold", () => {
    render(ui(props({ selected: alice })));
    const avatar = classOf(chip().firstElementChild!);
    expect(avatar).toEqual(expect.arrayContaining(['h-5', 'w-5', 'shrink-0']));
    expect(avatar).not.toContain('h-6');
    const initials = classOf(within(chip()).getByText('AM'));
    expect(initials).toEqual(expect.arrayContaining(['text-[10px]', 'font-semibold']));
    expect(initials).not.toContain('font-medium');
  });

  it('CP6 the search panel opens centred under the chip', () => {
    render(ui(props()));
    fireEvent.click(chip());
    const panel = findFiber(screen.getByTestId('customer-dropdown'), (fiber) => fiber.type === Popover.Content);
    expect(panel?.memoizedProps?.align).toBe('center');
    expect(panel?.memoizedProps?.avoidCollisions).not.toBe(false);
  });

  it("CP7 the search panel is v2's flat panel: rounded-lg, no shadow", () => {
    render(ui(props()));
    fireEvent.click(chip());
    const panel = findFiber(screen.getByTestId('customer-dropdown'), (fiber) => fiber.type === Popover.Content);
    expect(panel).toBeTruthy();
    const tokens = String(panel?.memoizedProps?.className ?? '').split(/\s+/);
    expect(tokens).toContain('rounded-lg');
    expect(tokens).not.toContain('rounded-md');
    expect(tokens.some((name) => name.startsWith('shadow'))).toBe(false);
  });

  it('(SH1) the chip and its name can shrink; the label and pin cannot', () => {
    render(ui(props({ selected: alice, onEditAddress: vi.fn() })));
    for (const element of [chip(), chip().parentElement!, screen.getByText('Customer').parentElement!]) {
      expect(classOf(element)).toEqual(expect.arrayContaining(['min-w-0', 'shrink']));
    }
    expect(classOf(screen.getByText(alice.name))).toContain('shrink');
    expect(classOf(screen.getByTestId('customer-dropdown-address'))).toContain('shrink-0');
    expect(classOf(screen.getByText('Customer'))).toContain('shrink-0');
  });

  it('(SH2) the plain chip (no address pin) and its name can shrink', () => {
    render(ui(props({ selected: alice })));
    expect(classOf(chip())).toEqual(expect.arrayContaining(['min-w-0', 'shrink']));
    expect(classOf(screen.getByText(alice.name))).toContain('shrink');
  });

  it('keeps the customer overlay out of the tab order and hidden from screen readers', () => {
    render(ui(props()));
    fireEvent.click(chip());
    const overlay = screen.getByTestId('customer-dropdown-overlay');
    expect(overlay.getAttribute('tabindex')).toBe('-1');
    expect(overlay.getAttribute('aria-hidden')).toBe('true');
  });

  it('K6 blocks checkout while the customer picker is open, from its search field too', () => {
    const run = vi.fn();
    function Checkout() {
      useShortcut('sale.checkout', run);
      return null;
    }
    render(<ShortcutProvider><Checkout />{ui(props())}</ShortcutProvider>);
    fireEvent.click(chip());
    expect(fireEvent.keyDown(field()!, { code: 'KeyP', key: 'π', altKey: true })).toBe(true);
    expect(run).not.toHaveBeenCalled();
    key(field()!, 'Escape');
    expect(field()).toBeNull();
    expect(fireEvent.keyDown(document.body, { code: 'KeyP', key: 'p', altKey: true })).toBe(false);
    expect(run).toHaveBeenCalledTimes(1);
  });

  it("shows Guest on the chip, then the picked customer's name", () => {
    const { rerender } = render(ui(props()));
    // v2's GuestAvatar: a glyph, never initials.
    expect(chip().textContent).toBe('Guest');
    expect(chip().getAttribute('aria-label')).toBe('Customer: Guest');
    rerender(ui(props({ selected: alice })));
    expect(chip().textContent).toContain('AM');
    expect(chip().textContent).toContain('Alice Martin');
  });

  it('no pin without onEditAddress', () => {
    render(ui(props()));
    expect(screen.queryByTestId('customer-dropdown-address')).toBeNull();
  });

  it('the pin opens the address editor, not the search', () => {
    const onEditAddress = vi.fn();
    render(ui(props({ onEditAddress })));
    const pin = screen.getByLabelText('Edit Customer Address');
    fireEvent.click(pin);
    expect(onEditAddress).toHaveBeenCalledOnce();
    expect(field()).toBeNull();
    expect(chip().textContent).not.toContain('Select Customer');
    fireEvent.click(chip());
    expect(field()).not.toBeNull();
    expect(screen.queryByTestId('customer-dropdown-address')).toBeNull();
  });

  it('opens a search panel with Guest first and searches only a typed query', async () => {
    const response = deferred<Customer[]>();
    const search = vi.fn(() => response.promise);
    render(ui(props({ search })));
    fireEvent.click(chip());
    expect(chip().textContent).toContain('Select Customer');
    expect(document.activeElement).toBe(field());
    expect(names()).toEqual(['Guest']);
    await advance();
    expect(search).not.toHaveBeenCalled();
    typeQuery('al');
    await advance();
    expect(search).toHaveBeenCalledExactlyOnceWith('al');
    await act(async () => response.resolve([alice, abby]));
    expect(names()).toEqual(['Guest', 'Alice Martin, alice@test.com', 'Abby, abby@test.com']);
    expect(screen.getByText('alice@test.com')).toBeDefined();
  });

  it('translates the option name and email join in search results', async () => {
    const response = deferred<Customer[]>();
    const search = vi.fn(() => response.promise);
    render(<I18nProvider locale="fr" resources={{ fr: { 'customer_dropdown.option_label': '{name} – {email}' } }}>
      {ui(props({ search }))}
    </I18nProvider>);
    fireEvent.click(chip());
    typeQuery('al');
    await advance();
    await act(async () => response.resolve([alice, abby, { id: 'noemail', name: 'Nomail' }]));
    expect(names()).toContain('Alice Martin – alice@test.com');
    expect(names()).toContain('Abby – abby@test.com');
    expect(names()).toContain('Nomail');
  });

  it('drops a stale response', async () => {
    const older = deferred<Customer[]>();
    const newer = deferred<Customer[]>();
    const search = vi.fn().mockReturnValueOnce(older.promise).mockReturnValueOnce(newer.promise);
    render(ui(props({ search, debounceMs: 50 })));
    fireEvent.click(chip());
    typeQuery('a');
    await advance(50);
    typeQuery('ab');
    await advance(50);
    expect(search.mock.calls).toEqual([['a'], ['ab']]);
    await act(async () => newer.resolve([abby]));
    await act(async () => older.resolve([alice]));
    expect(names()).toEqual(['Guest', 'Abby, abby@test.com']);
  });

  it('without browse, a blank query sends nothing and lists Guest alone', async () => {
    const search = vi.fn(async () => [alice]);
    render(ui(props({ search })));
    fireEvent.click(chip());
    await advance();
    expect(search).not.toHaveBeenCalled();
    expect(names()).toEqual(['Guest']);
    typeQuery('al');
    await advance();
    await act(async () => {});
    expect(names()).toEqual(['Guest', 'Alice Martin, alice@test.com']);
    typeQuery('');
    await advance();
    expect(names()).toEqual(['Guest']);
    expect(search).toHaveBeenCalledOnce();
  });

  it('browse lists customers under Guest on open and when the query is cleared', async () => {
    const browse = vi.fn(async () => [abby, alice]);
    const search = vi.fn(async () => [alice]);
    render(ui(props({ search, browse })));
    expect(browse).not.toHaveBeenCalled();
    fireEvent.click(chip());
    await advance(0);
    await act(async () => {});
    expect(browse).toHaveBeenCalledExactlyOnceWith();
    expect(search).not.toHaveBeenCalled();
    expect(names()).toEqual(['Guest', 'Abby, abby@test.com', 'Alice Martin, alice@test.com']);
    typeQuery('al');
    await advance();
    await act(async () => {});
    expect(names()).toEqual(['Guest', 'Alice Martin, alice@test.com']);
    expect(search).toHaveBeenCalledExactlyOnceWith('al');
    typeQuery('');
    await advance();
    await act(async () => {});
    expect(browse).toHaveBeenCalledTimes(2);
    expect(names()).toEqual(['Guest', 'Abby, abby@test.com', 'Alice Martin, alice@test.com']);
    cleanup();
    const offline = vi.fn(async () => [abby]);
    render(ui(props({ browse: offline, online: false })));
    fireEvent.click(chip());
    await advance();
    expect(offline).not.toHaveBeenCalled();
    expect(names()).toEqual(['Guest']);
  });

  it('drops a stale browse response', async () => {
    const older = deferred<Customer[]>();
    const browse = vi.fn(() => older.promise);
    render(ui(props({ search: vi.fn(async () => [alice]), browse, debounceMs: 50 })));
    fireEvent.click(chip());
    await advance(0);
    expect(browse).toHaveBeenCalledOnce();
    typeQuery('al');
    await advance(50);
    await act(async () => {});
    expect(names()).toEqual(['Guest', 'Alice Martin, alice@test.com']);
    await act(async () => older.resolve([abby]));
    expect(names()).toEqual(['Guest', 'Alice Martin, alice@test.com']);
  });

  it('a search with no matches leaves only Guest and no empty text', async () => {
    render(ui(props({ search: vi.fn(async () => []) })));
    fireEvent.click(chip());
    typeQuery('zzz');
    await advance();
    expect(names()).toEqual(['Guest']);
    expect(screen.queryByText(/No customers found/)).toBeNull();
  });

  it('picking a customer or Guest calls onSelect and closes', async () => {
    const onSelect = vi.fn();
    render(ui(props({ search: vi.fn(async () => [alice]), onSelect })));
    fireEvent.click(chip());
    typeQuery('al');
    await advance();
    fireEvent.click(screen.getByRole('option', { name: 'Alice Martin, alice@test.com' }));
    expect(onSelect).toHaveBeenLastCalledWith(alice);
    expect(field()).toBeNull();
    fireEvent.click(chip());
    expect(field()).toHaveProperty('value', '');
    expect(names()).toEqual(['Guest']);
    fireEvent.click(screen.getByRole('option', { name: 'Guest' }));
    expect(onSelect.mock.calls).toEqual([[alice], [null]]);
    expect(field()).toBeNull();
  });

  it('offline: the field is read-only, the note shows, Guest still picks', async () => {
    const search = vi.fn(async () => [alice]);
    const onSelect = vi.fn();
    render(ui(props({ search, onSelect, online: false })));
    fireEvent.click(chip());
    expect(field()).toHaveProperty('readOnly', true);
    expect(screen.getByText('Connect to search customers.')).toBeDefined();
    typeQuery('al');
    await advance();
    expect(search).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('option', { name: 'Guest' }));
    expect(onSelect).toHaveBeenCalledExactlyOnceWith(null);
  });

  it('errors: a network error shows its text without onError; unauthorized calls onError', async () => {
    for (const [error, message, report] of [[new CustomerServiceError('network', 'offline'), "Couldn't reach the store. Try again.", false],
      [new ConnectorUnauthorizedError('expired credentials', 401), 'Sign in again to continue.', true]] as const) {
      const response = deferred<Customer[]>();
      const onError = vi.fn();
      const { unmount } = render(ui(props({ search: () => response.promise, onError })));
      fireEvent.click(chip());
      typeQuery('a');
      await advance();
      await act(async () => response.reject(error));
      expect(screen.getByRole('alert').textContent).toBe(message);
      expect(onError.mock.calls).toEqual(report ? [[error]] : []);
      expect(names()).toEqual(['Guest']);
      unmount();
    }
  });

  it('the error text reads from the catalogue', async () => {
    const response = deferred<Customer[]>();
    render(<I18nProvider locale="fr" resources={{ fr: { 'customers.error_network': 'Boutique injoignable' } }}>{ui(props({ search: () => response.promise }))}</I18nProvider>);
    fireEvent.click(chip());
    typeQuery('a');
    await advance();
    await act(async () => response.reject(new CustomerServiceError('network', 'offline')));
    expect(screen.getByRole('alert').textContent).toBe('Boutique injoignable');
  });

  it('keyboard: ArrowDown from the field focuses Guest, Escape closes and refocuses the chip', () => {
    render(ui(props()));
    fireEvent.click(chip());
    expect(document.activeElement).toBe(field());
    key(document.activeElement!, 'ArrowDown');
    expect(document.activeElement).toBe(screen.getByRole('option', { name: 'Guest' }));
    key(document.activeElement!, 'ArrowDown');
    expect(document.activeElement).toBe(field());
    key(document.activeElement!, 'ArrowUp');
    expect(document.activeElement).toBe(screen.getByRole('option', { name: 'Guest' }));
    key(document, 'Escape');
    expect(field()).toBeNull();
    expect(document.activeElement).toBe(chip());
    fireEvent.click(chip());
    expect(document.activeElement).toBe(field());
    key(field()!, 'Escape');
    expect(field()).toBeNull();
    expect(document.activeElement).toBe(chip());
  });

  it('Enter on a focused option picks it', async () => {
    const onSelect = vi.fn();
    render(ui(props({ search: vi.fn(async () => [alice, abby]), onSelect })));
    fireEvent.click(chip());
    typeQuery('a');
    await advance();
    key(document.activeElement!, 'ArrowUp');
    expect(document.activeElement).toBe(screen.getByRole('option', { name: 'Abby, abby@test.com' }));
    key(document.activeElement!, 'Enter');
    expect(onSelect).toHaveBeenCalledExactlyOnceWith(abby);
    expect(field()).toBeNull();
  });

  it('one page only when the app ignores the page argument', async () => {
    const fifty = many(50);
    const browse = vi.fn(async (_page?: number) => fifty);
    render(ui(props({ browse })));
    fireEvent.click(chip());
    await advance();
    await endReached();
    await advance();
    expect(browse.mock.calls).toEqual([[], [2]]);
    expect(names()).toHaveLength(51);
    expect(new Set(names()).size).toBe(51);
    await endReached();
    await advance();
    expect(browse).toHaveBeenCalledTimes(2);
  });

  it('end-reached appends the next page', async () => {
    const browse = vi.fn(async (page?: number) => (page === 2 ? many(50, 50) : many(50)));
    const search = vi.fn(async (_query: string, page?: number) => (page === 2 ? many(3, 200) : many(50, 100)));
    render(ui(props({ search, browse })));
    fireEvent.click(chip());
    await advance();
    await endReached();
    await advance();
    expect(browse.mock.calls).toEqual([[], [2]]);
    expect(names()).toEqual(['Guest', ...many(100).map((customer) => customer.name)]);
    // Typed searches page too, as v2.
    typeQuery('c');
    await advance();
    await endReached();
    await advance();
    expect(search.mock.calls).toEqual([['c'], ['c', 2]]);
    expect(names()).toHaveLength(54);
  });

  it('a stale page response is dropped', async () => {
    const second = deferred<Customer[]>();
    const browse = vi.fn((page?: number) => (page === 2 ? second.promise : Promise.resolve(many(50))));
    render(ui(props({ browse })));
    fireEvent.click(chip());
    await advance();
    await endReached();
    // v2's latch: one later page in flight at a time.
    await endReached();
    expect(browse.mock.calls).toEqual([[], [2]]);
    key(document, 'Escape');
    fireEvent.click(chip());
    await advance();
    expect(browse.mock.calls).toEqual([[], [2], []]);
    expect(names()).toHaveLength(51);
    await act(async () => second.resolve(many(50, 50)));
    expect(names()).toEqual(['Guest', ...many(50).map((customer) => customer.name)]);
  });

  it('no request offline', async () => {
    const browse = vi.fn(async (_page?: number) => many(50));
    const { rerender } = render(ui(props({ browse, online: false })));
    fireEvent.click(chip());
    await endReached();
    await advance();
    expect(browse).not.toHaveBeenCalled();
    rerender(ui(props({ browse, online: true })));
    await advance();
    expect(names()).toHaveLength(51);
    rerender(ui(props({ browse, online: false })));
    await endReached();
    await advance();
    expect(browse).toHaveBeenCalledExactlyOnceWith();
  });

  it('no further request once a short page says there is no more', async () => {
    const browse = vi.fn(async (page?: number) => (page === 2 ? many(10, 50) : many(50)));
    render(ui(props({ browse })));
    fireEvent.click(chip());
    await advance();
    await endReached();
    await advance();
    expect(names()).toHaveLength(61);
    await endReached();
    await advance();
    await endReached();
    await advance();
    expect(browse).toHaveBeenCalledTimes(2);
    cleanup();
    const few = vi.fn(async (_page?: number) => many(3));
    render(ui(props({ browse: few })));
    fireEvent.click(chip());
    await advance();
    await endReached();
    await advance();
    expect(few).toHaveBeenCalledOnce();
  });

  it("clears a later page's error once the retry loads", async () => {
    let calls = 0;
    const browse = vi.fn(async (page?: number) => {
      if (page !== 2) return many(50);
      if (calls++ === 0) throw new CustomerServiceError('network', 'offline');
      return many(10, 50);
    });
    render(ui(props({ browse })));
    fireEvent.click(chip());
    await advance();
    await endReached();
    await advance();
    expect(screen.getByRole('alert').textContent).toBe("Couldn't reach the store. Try again.");
    await endReached();
    await advance();
    expect(browse.mock.calls).toEqual([[], [2], [2]]);
    expect(names()).toHaveLength(61);
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('GN guest name', () => {
  it('GN1 shows the trimmed billing name and initials ahead of shipping', () => {
    render(ui(props({ addresses: {
      billing: { firstName: ' Jane ', lastName: 'Doe' },
      shipping: { firstName: 'Sam', lastName: 'Lee' },
    } })));
    expect(screen.getByRole('button', { name: 'Customer: Jane Doe' })).toBe(chip());
    expect(within(chip()).getByText('Jane Doe').textContent).toBe('Jane Doe');
    expect(chip().firstElementChild?.textContent).toBe('JD');
    expect(renderedClasses(chip().firstElementChild!)).not.toContain('bg-muted');
  });

  it('GN2 prefers a shipping last name and its initial to the billing email', () => {
    render(ui(props({ addresses: { billing: { email: 'x@y.example' }, shipping: { lastName: 'Lee' } } })));
    expect(chip().lastElementChild?.textContent).toBe('Lee');
    expect(chip().firstElementChild?.textContent).toBe('L');
  });

  it('GN3 shows the billing email beside the Guest glyph for a blank name', () => {
    render(ui(props({ addresses: { billing: { firstName: '  ', email: 'jane@shop.example' } } })));
    expect(screen.getByRole('button', { name: 'Customer: jane@shop.example' })).toBe(chip());
    expect(chip().textContent).toBe('jane@shop.example');
    expect(within(chip()).queryByText(/^(J|JA|JS)$/)).toBeNull();
    expect(renderedClasses(chip().firstElementChild!)).toContain('bg-muted');
  });

  it.each([{}, { addresses: {} }])('GN4 shows Guest with the glyph for %j', (over) => {
    render(ui(props(over)));
    expect(chip().textContent).toBe('Guest');
    expect(renderedClasses(chip().firstElementChild!)).toContain('bg-muted');
  });

  it("GN5 a selected customer's chip follows the billing name", () => {
    render(ui(props({ selected: alice, addresses: { billing: { firstName: 'Jane', lastName: 'Doe' } } })));
    expect(screen.getByRole('button', { name: 'Customer: Jane Doe' })).toBe(chip());
    expect(chip().lastElementChild?.textContent).toBe('Jane Doe');
    expect(chip().firstElementChild?.textContent).toBe('JD');
    expect(renderedClasses(chip().firstElementChild!)).not.toContain('bg-muted');
  });

  it('GN6 keeps the Guest row labelled Guest when the chip names the billing person', () => {
    render(ui(props({ addresses: { billing: { firstName: 'Jane', lastName: 'Doe' } } })));
    fireEvent.click(chip());
    expect(screen.getByRole('option', { name: 'Guest' })).toBe(screen.getByTestId('customer-dropdown-option-guest'));
  });

  it("GN7 a selected customer's chip prefers the shipping name to the billing email", () => {
    render(ui(props({ selected: alice, addresses: {
      billing: { email: 'x@y.example' },
      shipping: { firstName: 'Sam', lastName: 'Lee' },
    } })));
    expect(chip().lastElementChild?.textContent).toBe('Sam Lee');
    expect(chip().firstElementChild?.textContent).toBe('SL');
  });

  it("GN8 keeps the selected customer's name ahead of the billing email when the billing name is blank", () => {
    render(ui(props({ selected: alice, addresses: { billing: { firstName: '  ', email: 'jane@shop.example' } } })));
    expect(screen.getByRole('button', { name: 'Customer: Alice Martin' })).toBe(chip());
    expect(chip().lastElementChild?.textContent).toBe('Alice Martin');
    expect(chip().firstElementChild?.textContent).toBe('AM');
  });

  it.each([{}, { addresses: {} }])("GN9 keeps the selected customer's name and initials for %j", (over) => {
    render(ui(props({ selected: alice, ...over })));
    expect(chip().lastElementChild?.textContent).toBe('Alice Martin');
    expect(chip().firstElementChild?.textContent).toBe('AM');
  });

  it("GN10 keeps the customer's own name on the row when the chip names the billing person", async () => {
    render(ui(props({ selected: alice, addresses: { billing: { firstName: 'Jane', lastName: 'Doe' } }, browse: async () => [alice] })));
    fireEvent.click(chip());
    await advance();
    expect(screen.getByRole('option', { name: /^Alice Martin/ })).toBe(screen.getByTestId('customer-dropdown-option-alice'));
  });
});

describe('CustomerDropdown disabledReason', () => {
  const REASON = 'The till cannot tell which tax applies at this address.';
  const pin = () => screen.getByTestId('customer-dropdown-address');
  const described = () => {
    const id = pin().getAttribute('aria-describedby');
    return id ? document.getElementById(id)?.textContent ?? null : null;
  };

  it('CD-R1 with an address the pin stays enabled, opens the editor and is described by the reason', () => {
    const onEditAddress = vi.fn();
    render(ui(props({ onEditAddress, hasAddress: true, disabledReason: REASON })));
    expect(pin().getAttribute('aria-disabled')).not.toBe('true');
    expect(pin().style.cursor).not.toBe('default');
    fireEvent.click(pin());
    expect(onEditAddress).toHaveBeenCalledOnce();
    expect(described()).toBe(REASON);
  });

  it('CD-R2 with no address the pin is disabled, does nothing, and is described by the reason', () => {
    const onEditAddress = vi.fn();
    render(ui(props({ onEditAddress, disabledReason: REASON })));
    expect(pin().getAttribute('aria-disabled')).toBe('true');
    expect(pin().hasAttribute('disabled')).toBe(false);
    expect(pin().getAttribute('tabindex')).not.toBe('-1');
    expect(pin().style.cursor).toBe('default');
    fireEvent.click(pin());
    expect(onEditAddress).not.toHaveBeenCalled();
    expect(described()).toBe(REASON);
  });

  it('CD-R3 with no reason (absent or empty) the pin is as before: enabled, not described', () => {
    for (const disabledReason of [undefined, '']) {
      const onEditAddress = vi.fn();
      render(ui(props({ onEditAddress, disabledReason })));
      expect(pin().getAttribute('aria-disabled')).not.toBe('true');
      expect(pin().hasAttribute('aria-describedby')).toBe(false);
      fireEvent.click(pin());
      expect(onEditAddress).toHaveBeenCalledOnce();
      expect(document.body.textContent).not.toContain(REASON);
      cleanup();
    }
  });

  it("CD-R4 the pin's tooltip shows the reason in the popover's text colour", () => {
    render(ui(props({ onEditAddress: vi.fn(), hasAddress: true, disabledReason: REASON })));
    fireEvent.focus(pin());
    const hintId = pin().getAttribute('aria-describedby');
    const matches = screen.getAllByText(REASON).filter((node) => node.id !== hintId);
    expect(matches).toHaveLength(1);
    const node = matches[0]!;
    const fiber = findFiber(node, (fiber) => typeof fiber.type !== 'string' && fiber.memoizedProps?.children === REASON);
    expect(fiber?.memoizedProps?.className).toContain('text-popover-foreground');
  });

  it('CD-R5 the same pin becomes enabled when an address appears and the reason remains', () => {
    const onEditAddress = vi.fn();
    const initial = props({ onEditAddress, disabledReason: REASON });
    const { rerender } = render(ui(initial));
    const button = pin();
    expect(button.getAttribute('aria-disabled')).toBe('true');
    expect(button.style.cursor).toBe('default');
    rerender(ui({ ...initial, hasAddress: true }));
    expect(pin()).toBe(button);
    expect(button.getAttribute('aria-disabled')).not.toBe('true');
    expect(button.style.cursor).not.toBe('default');
    fireEvent.click(button);
    expect(onEditAddress).toHaveBeenCalledOnce();
  });
});

// #1882b: on web an icon's own class beats the colour it would inherit from its parent, so the pin carries its colour.
describe('CustomerDropdown address pin colour', () => {
  const classOf = () => (screen.getByTestId('customer-dropdown-address').querySelector('svg')?.getAttribute('class') ?? '').split(/\s+/);

  it('is the foreground with an address and muted without one', () => {
    render(ui(props({ onEditAddress: vi.fn(), hasAddress: true })));
    expect(classOf()).toContain('text-foreground');
    expect(classOf()).not.toContain('text-muted-foreground');
    cleanup();
    render(ui(props({ onEditAddress: vi.fn() })));
    expect(classOf()).toContain('text-muted-foreground');
  });
});
