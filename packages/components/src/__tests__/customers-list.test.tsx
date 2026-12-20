import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Customer } from '@tallyui/core';
import { DropdownMenu as DropdownMenuPrimitive, PortalHost } from '@tallyui/primitives';
import { CustomersList, type CustomersListProps } from '../customer/customers-list';
import { I18nProvider } from '../i18n';
import { ScaleProvider } from '../scale/scale-provider';
import { IconButton } from '../ui/icon-button';
import { findFiber, renderedClassName, renderedProp } from './fiber';

// jsdom's window is 0x0; a mutable window (390 wide, reset before each test) lets a test seed the first frame from 1280.
const dimensions = { width: 390, height: 844, scale: 1, fontScale: 1 };
vi.mock('react-native', async (importOriginal) => ({
  ...await importOriginal<typeof import('react-native')>(), useWindowDimensions: () => dimensions,
}));

const ada: Customer = { id: 'ada', name: 'Ada Lovelace', email: 'ada@example.test', billing: { city: 'London', country: 'GB' } };
const bo: Customer = { id: 'bo', name: 'Bo' };
const cy: Customer = { id: 'cy', name: 'Cy Twain', email: 'cy@example.test', billing: { country: 'US' } };
const three = [ada, bo, cy];

const props = (over: Partial<CustomersListProps> = {}): CustomersListProps => ({ customers: three, query: '', onQueryChange: vi.fn(), ...over });
const row = (id: string) => screen.getByTestId(`customers-list-row-${id}`);
const field = () => screen.getByTestId('customers-list-search');
/** Gives the scroll node the sizes react-native-web reads (scrollTop, scrollHeight, offsetHeight), then scrolls it once. */
const scrollTo = (top: number) => {
  const node = screen.getByTestId('customers-list-scroll');
  Object.defineProperty(node, 'scrollTop', { configurable: true, value: top });
  Object.defineProperty(node, 'scrollHeight', { configurable: true, value: 1000 });
  Object.defineProperty(node, 'offsetHeight', { configurable: true, value: 100 });
  act(() => { fireEvent.scroll(node); });
};

beforeEach(() => { vi.useFakeTimers(); dimensions.width = 390; dimensions.height = 844; });
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe('CustomersList', () => {
  it('CL1: rows in order with name, email and location', () => {
    render(<CustomersList {...props()} />);
    expect(screen.getAllByTestId(/^customers-list-row-/).map((node) => node.getAttribute('data-testid'))).toEqual(['customers-list-row-ada', 'customers-list-row-bo', 'customers-list-row-cy']);
    expect(within(row('ada')).getByText('Ada Lovelace')).toBeDefined();
    expect(within(row('ada')).getByText('ada@example.test')).toBeDefined();
    expect(within(row('ada')).getByText('London, GB')).toBeDefined();
    expect(within(row('cy')).getByText('Cy Twain')).toBeDefined();
    expect(within(row('cy')).getByText('cy@example.test')).toBeDefined();
    expect(within(row('cy')).getByText('US')).toBeDefined();
    // Bo: the initial, the name, and nothing else.
    expect(row('bo').textContent).toBe('BBo');
  });

  it('CL1b: the location is capped at a third of the row inline, as RN-web\'s one-line maxWidth 100% beats max-w-1/3 (v2 row.tsx)', () => {
    render(<CustomersList {...props()} />);
    const location = within(row('ada')).getByText('London, GB');
    expect(location.style.maxWidth).toBe('33.333%');
  });

  it('CL2: rows open the customer only with onOpen', () => {
    const onOpen = vi.fn();
    render(<CustomersList {...props({ onOpen })} />);
    fireEvent.click(screen.getByRole('button', { name: 'Open customer: Ada Lovelace' }));
    expect(onOpen).toHaveBeenCalledExactlyOnceWith(ada);
    cleanup();
    render(<CustomersList {...props()} />);
    expect(screen.queryAllByRole('button')).toHaveLength(0);
  });

  it('CL3: typing in the search field calls onQueryChange', () => {
    const onQueryChange = vi.fn();
    render(<CustomersList {...props({ onQueryChange })} />);
    expect(field().getAttribute('placeholder')).toBe('Search Customers');
    fireEvent.change(field(), { target: { value: 'lo' } });
    expect(onQueryChange).toHaveBeenCalledExactlyOnceWith('lo');
  });

  it('CL4: no customers and no query shows the empty state', () => {
    render(<CustomersList {...props({ customers: [] })} />);
    const empty = screen.getByTestId('customers-list-empty');
    expect(within(empty).getByText('No customers yet')).toBeDefined();
    expect(within(empty).getByText('Customers you add, and anyone who buys from you, will appear here.')).toBeDefined();
    expect(screen.queryByTestId('customers-list-no-results')).toBeNull();
  });

  it('CL5: no customers for a query shows no results with Clear search', () => {
    const onQueryChange = vi.fn();
    render(<CustomersList {...props({ customers: [], query: 'zz', onQueryChange })} />);
    const block = screen.getByTestId('customers-list-no-results');
    expect(within(block).getByText('No customers match your search')).toBeDefined();
    expect(screen.queryByTestId('customers-list-empty')).toBeNull();
    fireEvent.click(within(block).getByRole('button', { name: 'Clear search' }));
    expect(onQueryChange).toHaveBeenCalledExactlyOnceWith('');
  });

  it('CL-E1: the empty block shows a heading, description and one glyph', () => {
    render(<CustomersList {...props({ customers: [] })} />);
    const block = screen.getByTestId('customers-list-empty');
    const content = within(block);
    const title = content.getByTestId('customers-list-empty-title');
    expect(content.getByRole('heading', { name: 'No customers yet' })).toBe(title);
    expect(title.textContent).toBe('No customers yet');
    expect(content.getByTestId('customers-list-empty-description').textContent).toBe('Customers you add, and anyone who buys from you, will appear here.');
    expect(block.querySelectorAll('svg')).toHaveLength(1);
  });

  it('CL-E2: the no-results block keeps the Clear search button and its ID', () => {
    const onQueryChange = vi.fn();
    render(<CustomersList {...props({ customers: [], query: 'zz', onQueryChange })} />);
    const content = within(screen.getByTestId('customers-list-no-results'));
    expect(content.getByRole('heading', { name: 'No customers match your search' })).toBe(content.getByTestId('customers-list-no-results-title'));
    const button = content.getByRole('button', { name: 'Clear search' });
    expect(button).toBe(content.getByTestId('customers-list-clear-search'));
    fireEvent.click(button);
    expect(onQueryChange).toHaveBeenCalledExactlyOnceWith('');
    expect(screen.queryByTestId('customers-list-no-results-action')).toBeNull();
  });

  it('CL6: loading with no rows and no query draws five skeleton rows, no loading row and no empty block', () => {
    render(<I18nProvider locale="en"><CustomersList {...props({ customers: [], loading: true })} /></I18nProvider>);
    const skeleton = screen.getByTestId('customers-list-skeleton');
    expect(skeleton.getAttribute('aria-busy')).toBe('true');
    expect(screen.getByLabelText('Loading customers…')).toBe(skeleton);
    expect(within(skeleton).getAllByTestId('customers-list-skeleton-row')).toHaveLength(5);
    expect(screen.queryByTestId('customers-list-loading')).toBeNull();
    expect(screen.queryByTestId('customers-list-empty')).toBeNull();
    expect(screen.queryByTestId('customers-list-no-results')).toBeNull();
  });

  it('CL7: onEndReached within a tenth of the visible height of the end, not before', () => {
    const onEndReached = vi.fn();
    render(<CustomersList {...props({ onEndReached })} />);
    // 1000 - (895 + 100) = 5, within 10% of 100.
    scrollTo(895);
    expect(onEndReached).toHaveBeenCalledOnce();
    cleanup();
    const early = vi.fn();
    render(<CustomersList {...props({ onEndReached: early })} />);
    // 1000 - (850 + 100) = 50, half the visible height away.
    scrollTo(850);
    expect(early).not.toHaveBeenCalled();
  });

  it('CL8: an error shows as an alert above the first row', () => {
    render(<CustomersList {...props({ error: 'Could not reach the store.' })} />);
    const alert = screen.getByRole('alert');
    expect(alert.textContent).toBe('Could not reach the store.');
    expect(alert.compareDocumentPosition(row('ada')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('CL9: the placeholder is translated', () => {
    render(<I18nProvider locale="fr" resources={{ fr: { 'common.search_customers': 'Rechercher' } }}><CustomersList {...props()} /></I18nProvider>);
    expect(field().getAttribute('placeholder')).toBe('Rechercher');
  });

  it('CL10: a search in flight shows the loading row instead of skeleton or empty states', () => {
    render(<CustomersList {...props({ customers: [], query: 'zz', loading: true })} />);
    expect(screen.getByTestId('customers-list-loading')).toBeDefined();
    expect(screen.queryByTestId('customers-list-skeleton')).toBeNull();
    expect(screen.queryByTestId('customers-list-empty')).toBeNull();
    expect(screen.queryByTestId('customers-list-no-results')).toBeNull();
  });

  it('CL11: paging keeps the customer rows and shows the loading row', () => {
    render(<CustomersList {...props({ customers: three, loading: true })} />);
    expect(screen.getByTestId('customers-list-loading')).toBeDefined();
    expect(screen.queryByTestId('customers-list-skeleton')).toBeNull();
    for (const customer of three) expect(row(customer.id)).toBeDefined();
  });

  it('CL12: an empty list that is not loading shows the empty state instead of skeleton rows', () => {
    render(<CustomersList {...props({ customers: [], loading: false })} />);
    expect(screen.getByTestId('customers-list-empty')).toBeDefined();
    expect(screen.queryByTestId('customers-list-skeleton')).toBeNull();
  });

  it('S1: the search field is v2\'s magnifier field, a searchbox named Search Customers', () => {
    render(<CustomersList {...props()} />);
    const searchbox = screen.getByRole('searchbox', { name: 'Search Customers' });
    expect(searchbox).toBe(field());
    // The magnifier sits in the field's bordered frame, before the input.
    const icon = field().parentElement!.querySelector('svg');
    expect(icon).not.toBeNull();
    expect(icon!.compareDocumentPosition(field()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('S2: actions come after the search field, in the same row', () => {
    render(<CustomersList {...props({ actions: <button data-testid="add">Add</button> })} />);
    const add = screen.getByTestId('add');
    const searchRow = field().parentElement!.parentElement!;
    expect(searchRow.contains(add)).toBe(true);
    expect(field().compareDocumentPosition(add) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});

describe('CustomersList table', () => {
  const dan: Customer = { id: 'dan', name: 'Dan Bishop', firstName: 'Dan', lastName: 'Bishop', email: 'dan@example.test', createdAt: '2026-08-21T12:00:00Z',
    billing: { firstName: 'Dan', lastName: 'Bishop', address1: '770 Spring Court', city: 'Santa Fe', state: 'NM', postcode: '87595', country: 'US' } };
  const eve: Customer = { id: 'eve', name: 'Eve', firstName: 'Eve' };
  const head = () => screen.queryByTestId('customers-list-head');
  const lines = (id: string) => Array.from(screen.getByTestId(`customers-list-address-${id}`).children).map((node) => node.textContent);
  /** Fires the root View's RN layout event: react-native-web keeps onLayout on the node; jsdom has no ResizeObserver to call it. */
  const layoutAt = (width: number) => {
    const root = screen.getByTestId('customers-list') as HTMLElement & { __reactLayoutHandler: (event: unknown) => void };
    act(() => root.__reactLayoutHandler({ nativeEvent: { layout: { x: 0, y: 0, width, height: 600 } } }));
  };

  it('CS0: without sort the heads stay plain: no aria-sort, no sort buttons, no chevron, even with onSortChange', () => {
    const onSortChange = vi.fn();
    for (const extra of [{}, { onSortChange }]) {
      render(<CustomersList {...props({ layout: 'table', ...extra })} />);
      expect(head()!.querySelector('[aria-sort]')).toBeNull();
      expect(within(head()!).queryAllByRole('button')).toHaveLength(0);
      expect(screen.queryAllByTestId(/^customers-list-sort-/)).toHaveLength(0);
      fireEvent.click(within(head()!).getByText('Last Name'));
      expect(onSortChange).not.toHaveBeenCalled();
      cleanup();
    }
  });

  it('CS1: sort last_name asc marks Last Name ascending with the one chevron, the other sortable heads none, and Billing Address and the avatar head nothing', () => {
    render(<CustomersList {...props({ layout: 'table', sort: { field: 'last_name', dir: 'asc' }, onSortChange: vi.fn() })} />);
    const headers = head()!.querySelectorAll('[role="columnheader"]');
    expect(Array.from(headers, (node) => node.getAttribute('aria-sort'))).toEqual([null, 'none', 'ascending', 'none', null, 'none']);
    const chevron = screen.getByTestId(/^customers-list-sort-.+-(asc|desc)$/);
    expect(chevron.getAttribute('data-testid')).toBe('customers-list-sort-last_name-asc');
    expect(headers[2].contains(chevron)).toBe(true);
    expect(renderedProp(chevron, 'style', { skipHost: true })).toEqual({ transform: [{ rotate: '180deg' }] });
  });

  it('CS2: the four sortable heads are Sort by buttons reachable by Tab; pressing the active head flips it, another head sorts ascending', () => {
    const onSortChange = vi.fn();
    const { rerender } = render(<CustomersList {...props({ layout: 'table', sort: { field: 'last_name', dir: 'asc' }, onSortChange })} />);
    const buttons = within(head()!).getAllByRole('button');
    const names = ['Sort by First Name', 'Sort by Last Name', 'Sort by Email', 'Sort by Date Created'];
    expect(buttons).toEqual(names.map((name) => within(head()!).getByRole('button', { name })));
    for (const button of buttons) expect(button.getAttribute('tabindex')).toBe('0');
    fireEvent.click(buttons[1]);
    expect(onSortChange).toHaveBeenNthCalledWith(1, { field: 'last_name', dir: 'desc' });
    fireEvent.click(buttons[2]);
    expect(onSortChange).toHaveBeenNthCalledWith(2, { field: 'email', dir: 'asc' });
    rerender(<CustomersList {...props({ layout: 'table', sort: { field: 'last_name', dir: 'desc' }, onSortChange })} />);
    fireEvent.click(within(head()!).getByRole('button', { name: 'Sort by Last Name' }));
    expect(onSortChange).toHaveBeenNthCalledWith(3, { field: 'last_name', dir: 'asc' });
  });

  it('CS3: a desc sort draws an unrotated chevron and the rows keep the given order', () => {
    render(<CustomersList {...props({ layout: 'table', customers: [eve, dan], sort: { field: 'date_created', dir: 'desc' } })} />);
    const chevron = screen.getByTestId('customers-list-sort-date_created-desc');
    expect(chevron.style.transform).not.toContain('rotate');
    expect(screen.getAllByTestId(/^customers-list-row-/).map((node) => node.getAttribute('data-testid')))
      .toEqual(['customers-list-row-eve', 'customers-list-row-dan']);
  });

  it('CS4: sort without onSortChange shows aria-sort and the chevron but no buttons', () => {
    render(<CustomersList {...props({ layout: 'table', sort: { field: 'email', dir: 'asc' } })} />);
    const headers = head()!.querySelectorAll('[role="columnheader"]');
    expect(headers[3].getAttribute('aria-sort')).toBe('ascending');
    expect(screen.getByTestId('customers-list-sort-email-asc')).toBeDefined();
    expect(within(head()!).queryAllByRole('button')).toHaveLength(0);
  });

  it('CS5: hovering an inactive head draws a muted up chevron, and leaving removes it', () => {
    render(<CustomersList {...props({ layout: 'table', sort: { field: 'last_name', dir: 'asc' }, onSortChange: vi.fn() })} />);
    const email = screen.getByTestId('customers-list-sort-email');
    act(() => { fireEvent.pointerEnter(email, { pointerType: 'mouse' }); });
    const chevron = screen.getByTestId('customers-list-sort-email-hover');
    expect(chevron.style.transform).toContain('rotate(180deg)');
    expect(renderedClassName(chevron)).toBe('text-muted-foreground');
    expect(screen.getByTestId('customers-list-sort-last_name-asc')).toBeDefined();
    act(() => { fireEvent.pointerLeave(email, { pointerType: 'mouse' }); });
    expect(screen.queryByTestId('customers-list-sort-email-hover')).toBeNull();
  });

  it('CS6: hovering the active head adds no hover chevron, and the active chevron is text-foreground', () => {
    render(<CustomersList {...props({ layout: 'table', sort: { field: 'last_name', dir: 'asc' }, onSortChange: vi.fn() })} />);
    act(() => { fireEvent.pointerEnter(screen.getByTestId('customers-list-sort-last_name'), { pointerType: 'mouse' }); });
    expect(screen.queryAllByTestId(/-hover$/)).toHaveLength(0);
    expect(renderedClassName(screen.getByTestId('customers-list-sort-last_name-asc'))).toBe('text-foreground');
  });

  it('CS7: each Sort by button fills its head (flex-1 self-stretch)', () => {
    render(<CustomersList {...props({ layout: 'table', sort: { field: 'last_name', dir: 'asc' }, onSortChange: vi.fn() })} />);
    for (const field of ['first_name', 'last_name', 'email', 'date_created']) {
      const classes = renderedClassName(screen.getByTestId(`customers-list-sort-${field}`))!.split(/\s+/);
      expect(classes).toContain('flex-1');
      expect(classes).toContain('self-stretch');
    }
  });

  it("CS8: the sort chevrons are v2's xs, 3.5 spacing units (14 px Regular, 17.5 px Spacious)", () => {
    for (const [scale, width] of [[undefined, '14'], ['spacious', '17.5']] as const) {
      const list = <CustomersList {...props({ layout: 'table', sort: { field: 'last_name', dir: 'asc' }, onSortChange: vi.fn() })} />;
      render(scale ? <ScaleProvider scale={scale}>{list}</ScaleProvider> : list);
      act(() => { fireEvent.pointerEnter(screen.getByTestId('customers-list-sort-email'), { pointerType: 'mouse' }); });
      expect(screen.getByTestId('customers-list-sort-last_name-asc').querySelector('svg')?.getAttribute('width')).toBe(width);
      expect(screen.getByTestId('customers-list-sort-email-hover').querySelector('svg')?.getAttribute('width')).toBe(width);
      cleanup();
    }
  });

  it("CS9: row chevrons 4.5 spacing units (18 Regular, 22.5 Spacious), table open caret 4 units (16, 20) as v2's IconButton sm", () => {
    for (const [scale, rowWidth, caretWidth] of [[undefined, '18', '16'], ['spacious', '22.5', '20']] as const) {
      const list = <CustomersList {...props({ onOpen: vi.fn() })} />;
      render(scale ? <ScaleProvider scale={scale}>{list}</ScaleProvider> : list);
      const icons = row('ada').querySelectorAll('svg');
      expect(icons[icons.length - 1].getAttribute('width')).toBe(rowWidth);
      cleanup();
      const table = <CustomersList {...props({ layout: 'table', onOpen: vi.fn() })} />;
      render(scale ? <ScaleProvider scale={scale}>{table}</ScaleProvider> : table);
      expect(screen.getByTestId('customers-list-open-ada').querySelector('svg')?.getAttribute('width')).toBe(caretWidth);
      cleanup();
    }
  });

  it('formats the creation date in the app language by default', () => {
    render(<I18nProvider locale="de"><CustomersList {...props({ customers: [dan], layout: 'table' })} /></I18nProvider>);
    const date = new Date(dan.createdAt!);
    const options = { weekday: 'short', day: 'numeric', month: 'short' } as const;
    const created = screen.getByTestId('customers-list-created-dan').textContent;
    expect(created).toBe(new Intl.DateTimeFormat('de', options).format(date));
    expect(created).not.toBe(new Intl.DateTimeFormat('en', options).format(date));
  });

  it('T1: layout="table" draws the five header labels and a row of first, last, email, address lines and date', () => {
    render(<CustomersList {...props({ customers: [dan], layout: 'table' })} />);
    expect(Array.from(head()!.querySelectorAll('[role="columnheader"]')).map((node) => node.textContent))
      .toEqual(['', 'First Name', 'Last Name', 'Email', 'Billing Address', 'Date Created']);
    const cells = Array.from(row('dan').querySelectorAll('[role="cell"]')).map((node) => node.textContent);
    expect(cells.slice(1, 4)).toEqual(['Dan', 'Bishop', 'dan@example.test']);
    expect(lines('dan')).toEqual(['Dan Bishop', '770 Spring Court', 'Santa Fe, NM 87595', 'US']);
    const created = screen.getByTestId('customers-list-created-dan').textContent;
    expect(created).toBe(new Intl.DateTimeFormat(undefined, { weekday: 'short', day: 'numeric', month: 'short' }).format(new Date(dan.createdAt!)));
    expect(created).not.toBe('');
  });

  it('T-H11: every head, the avatar head included, is v2\'s 44 px (h-11), not h-9', () => {
    render(<CustomersList {...props({ customers: [dan], layout: 'table' })} />);
    const headers = head()!.querySelectorAll('[role="columnheader"]');
    expect(headers).toHaveLength(6);
    for (const node of Array.from(headers)) {
      const classes = renderedClassName(node)!.split(/\s+/);
      expect(classes).toContain('h-11');
      expect(classes).not.toContain('h-9');
    }
  });

  it('T-A1: the avatar column is a weight-1 column like First name, its avatar at the left, 12 px in', () => {
    render(<CustomersList {...props({ customers: [dan], layout: 'table' })} />);
    const headers = head()!.querySelectorAll('[role="columnheader"]');
    const cell = row('dan').querySelector('[role="cell"]')!;
    for (const node of [headers[0], cell]) {
      expect(renderedProp(node, 'style', { skipHost: true })).toEqual({ flex: 1 });
      const classes = renderedClassName(node)!.split(/\s+/);
      expect(classes).not.toContain('flex-none');
      expect(classes).toContain('px-3');
    }
    expect(renderedClassName(cell)!.split(/\s+/)).toContain('items-start');
    expect(renderedProp(headers[1], 'style', { skipHost: true })).toEqual({ flex: 1 });
  });

  it('T2: layout="list", and auto before any layout, draw the rows with no head', () => {
    render(<CustomersList {...props({ layout: 'list' })} />);
    expect(head()).toBeNull();
    expect(within(row('ada')).getByText('London, GB')).toBeDefined();
    cleanup();
    render(<CustomersList {...props()} />);
    expect(head()).toBeNull();
    expect(within(row('ada')).getByText('London, GB')).toBeDefined();
    expect(screen.queryByTestId('customers-list-address-ada')).toBeNull();
  });

  it('T2b: auto with a 1280 window draws the table head on the first frame', () => {
    dimensions.width = 1280;
    dimensions.height = 800;
    render(<CustomersList {...props({ customers: [dan] })} />);
    expect(head()).not.toBeNull();
    expect(lines('dan')).toHaveLength(4);
  });

  it('T2c: auto with a 1280 window and a layout at 500 draws the rows', () => {
    dimensions.width = 1280;
    dimensions.height = 800;
    render(<CustomersList {...props({ customers: [dan] })} />);
    layoutAt(500);
    expect(head()).toBeNull();
    expect(within(row('dan')).getByText('Santa Fe, US')).toBeDefined();
  });

  it('T3: no createdAt gives an empty date cell; formatCreated gets the ISO string and its text is drawn', () => {
    const formatCreated = vi.fn((iso: string) => `day of ${iso}`);
    render(<CustomersList {...props({ customers: [dan, eve], layout: 'table', formatCreated })} />);
    expect(formatCreated).toHaveBeenCalledWith('2026-08-21T12:00:00Z');
    expect(formatCreated).not.toHaveBeenCalledWith(undefined);
    expect(screen.getByTestId('customers-list-created-dan').textContent).toBe('day of 2026-08-21T12:00:00Z');
    expect(screen.getByTestId('customers-list-created-eve').textContent).toBe('');
  });

  it('T4: without onOpen rows have no chevron or button; with it, the row keeps role="row" and is no tab stop (tabindex never 0), and the row and the chevron button open the customer', () => {
    render(<CustomersList {...props({ customers: [dan], layout: 'table' })} />);
    expect(screen.queryAllByRole('button')).toHaveLength(0);
    expect(screen.queryByTestId('customers-list-open-dan')).toBeNull();
    expect(row('dan').querySelectorAll('[role="cell"]')).toHaveLength(6);
    expect(head()!.querySelectorAll('[role="columnheader"]')).toHaveLength(6);
    cleanup();
    const onOpen = vi.fn();
    render(<CustomersList {...props({ customers: [dan], layout: 'table', onOpen })} />);
    expect(row('dan').getAttribute('role')).toBe('row');
    expect(row('dan').getAttribute('tabindex')).toBe('-1');
    expect(row('dan').querySelectorAll('[role="cell"]')).toHaveLength(7);
    // row > cell, never row > button > cell: the only button is the chevron's, inside its cell.
    expect(Array.from(row('dan').children).map((node) => node.getAttribute('role'))).toEqual(Array(7).fill('cell'));
    expect(within(row('dan')).getAllByRole('button')).toEqual([screen.getByTestId('customers-list-open-dan')]);
    expect(head()!.querySelectorAll('[role="columnheader"]')).toHaveLength(7);
    fireEvent.click(row('dan'));
    expect(onOpen).toHaveBeenCalledExactlyOnceWith(dan);
  });

  it('T6: pressing the chevron button opens the customer once, not again through the row', () => {
    const onOpen = vi.fn();
    render(<CustomersList {...props({ customers: [dan], layout: 'table', onOpen })} />);
    const open = screen.getByRole('button', { name: 'Open customer: Dan Bishop' });
    expect(open).toBe(screen.getByTestId('customers-list-open-dan'));
    fireEvent.click(open);
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(onOpen).toHaveBeenCalledWith(dan);
  });

  it('T7: an unparseable createdAt renders as is instead of throwing', () => {
    const bad: Customer = { ...dan, id: 'bad', createdAt: 'not-a-date' };
    expect(() => render(<CustomersList {...props({ customers: [bad], layout: 'table' })} />)).not.toThrow();
    expect(screen.getByTestId('customers-list-created-bad').textContent).toBe('not-a-date');
  });

  it('T5: auto switches to the table at 800 wide and back to the list at 500', () => {
    render(<CustomersList {...props({ customers: [dan] })} />);
    expect(head()).toBeNull();
    layoutAt(800);
    expect(head()).not.toBeNull();
    expect(lines('dan')).toHaveLength(4);
    layoutAt(500);
    expect(head()).toBeNull();
    expect(within(row('dan')).getByText('Santa Fe, US')).toBeDefined();
  });
});

describe('CustomersList card and caption', () => {
  const ten: Customer[] = Array.from({ length: 10 }, (_, index) => ({ id: `c${index}`, name: `Customer ${index}` }));
  const count = () => screen.queryByTestId('customers-list-count');

  it('C1 (a): with a total at least the rows drawn, the caption reads "Showing N of M", both numbers localised', () => {
    // The suite runs in en-US, so 5150 prints as "5,150".
    expect(new Intl.NumberFormat().resolvedOptions().locale).toBe('en-US');
    render(<CustomersList {...props({ customers: ten, total: 25 })} />);
    expect(count()!.textContent).toBe('Showing 10 of 25');
    cleanup();
    render(<CustomersList {...props({ customers: ten, total: 5150 })} />);
    expect(count()!.textContent).toBe('Showing 10 of 5,150');
  });

  it('C2 (b): with no total, the caption reads "Showing N"', () => {
    render(<CustomersList {...props({ customers: ten })} />);
    expect(count()!.textContent).toBe('Showing 10');
  });

  it('C3 (c): a total smaller than the rows drawn is not printed', () => {
    render(<CustomersList {...props({ customers: ten, total: 3 })} />);
    expect(count()!.textContent).toBe('Showing 10');
  });

  it('C4 (d): with no customers there is no caption', () => {
    render(<CustomersList {...props({ customers: [], total: 25 })} />);
    expect(count()).toBeNull();
  });

  it('C5 (e): the caption reads the nearest I18nProvider\'s catalogue', () => {
    render(<I18nProvider locale="en" resources={{ en: { 'common.showing_of': '«{shown}/{total}»' } }}>
      <CustomersList {...props({ customers: ten, total: 25 })} />
    </I18nProvider>);
    expect(count()!.textContent).toBe('«10/25»');
  });

  it('C6 (f): off a phone the rows sit in a bordered, rounded, card-filled frame, with the caption after it', () => {
    dimensions.width = 1280;
    dimensions.height = 800;
    render(<CustomersList {...props({ customers: ten, total: 25 })} />);
    const card = screen.getByTestId('customers-list-card');
    expect((renderedClassName(card) ?? '').split(/\s+/)).toEqual(expect.arrayContaining(['rounded-lg', 'border', 'border-border', 'bg-card']));
    expect(card.contains(screen.getByTestId('customers-list-scroll'))).toBe(true);
    expect(card.compareDocumentPosition(count()!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('C7: off a phone the caption has no top padding and the card\'s mb-2 sits over it', () => {
    dimensions.width = 1280;
    dimensions.height = 800;
    render(<CustomersList {...props({ customers: ten, total: 25 })} />);
    const classes = renderedClassName(screen.getByTestId('customers-list-caption'))!.split(/\s+/);
    expect(classes).toContain('pb-3');
    expect(classes).not.toContain('pt-1');
    expect(classes).not.toContain('py-1');
  });

  it('C8: off a phone the card sits 12 px in (mx-3), right under the search row\'s 12 px padding, v2\'s page gutter', () => {
    dimensions.width = 1280;
    dimensions.height = 800;
    render(<CustomersList {...props()} />);
    const classes = renderedClassName(screen.getByTestId('customers-list-card'))!.split(/\s+/);
    expect(classes).toContain('mx-3');
    expect(classes).not.toContain('mt-1');
    expect(classes).not.toContain('mx-2');
    expect(classes).not.toContain('mt-2');
    const searchRow = findFiber(field(), (fiber) =>
      typeof fiber.type !== 'string' && String(fiber.memoizedProps?.className).includes('flex-row items-center gap-2'));
    const rowClasses = (searchRow!.memoizedProps!.className as string).split(/\s+/);
    expect(rowClasses).toContain('p-3');
    expect(rowClasses).not.toContain('p-2');
  });

  it('C9: off a phone the caption lines up with the cells: px-6 (card 12 + cell 12)', () => {
    dimensions.width = 1280;
    dimensions.height = 800;
    render(<CustomersList {...props()} />);
    const classes = renderedClassName(screen.getByTestId('customers-list-caption'))!.split(/\s+/);
    expect(classes).toContain('px-6');
    expect(classes).not.toContain('px-5');
  });

  it('C10: off a phone the card leaves 8 px below it (mb-2)', () => {
    dimensions.width = 1280;
    dimensions.height = 800;
    render(<CustomersList {...props()} />);
    const classes = renderedClassName(screen.getByTestId('customers-list-card'))!.split(/\s+/);
    expect(classes).toContain('mb-2');
  });

  it('P1: on a phone the card runs edge to edge with only a top border', () => {
    render(<CustomersList {...props()} />);
    const classes = renderedClassName(screen.getByTestId('customers-list-card'))!.split(/\s+/);
    expect(classes).toEqual(expect.arrayContaining(['border-t', 'border-border', 'bg-card']));
    expect(classes).not.toContain('mx-3');
    expect(classes).not.toContain('rounded-lg');
    expect(classes).not.toContain('border');
  });

  it('P2: on a phone the search row keeps v2\'s 8 px sides (px-2) and 16 px above and below', () => {
    render(<CustomersList {...props()} />);
    const searchRow = findFiber(field(), (fiber) =>
      typeof fiber.type !== 'string' && String(fiber.memoizedProps?.className).includes('flex-row items-center gap-2'));
    const rowClasses = (searchRow!.memoizedProps!.className as string).split(/\s+/);
    expect(rowClasses).toContain('px-2');
    expect(rowClasses).toContain('py-4');
    expect(rowClasses).not.toContain('p-4');
    expect(rowClasses).not.toContain('p-3');
  });

  it('P3: on a phone the caption keeps a 16 px gutter at the sides and bottom', () => {
    render(<CustomersList {...props({ customers: ten, total: 25 })} />);
    const classes = renderedClassName(screen.getByTestId('customers-list-caption'))!.split(/\s+/);
    expect(classes).toContain('px-4');
    expect(classes).toContain('pb-4');
    expect(classes).not.toContain('pt-1');
    expect(classes).not.toContain('px-6');
    expect(classes).not.toContain('pb-3');
  });

  it('P4: a short landscape window uses the phone card', () => {
    dimensions.width = 1280;
    dimensions.height = 400;
    const innerHeight = window.innerHeight;
    Object.defineProperty(window, 'innerHeight', { configurable: true, writable: true, value: 400 });
    try {
      render(<CustomersList {...props()} />);
      const classes = renderedClassName(screen.getByTestId('customers-list-card'))!.split(/\s+/);
      expect(classes).toContain('border-t');
      expect(classes).not.toContain('mx-3');
    } finally {
      Object.defineProperty(window, 'innerHeight', { configurable: true, writable: true, value: innerHeight });
    }
  });

  it('P5: on a phone the card leaves 8 px below it (mb-2)', () => {
    render(<CustomersList {...props()} />);
    const classes = renderedClassName(screen.getByTestId('customers-list-card'))!.split(/\s+/);
    expect(classes).toContain('mb-2');
  });

  it('S1: without onSync the caption draws no sync button', () => {
    render(<CustomersList {...props({ customers: ten, total: 25 })} />);
    expect(screen.queryByTestId('customers-list-sync')).toBeNull();
  });

  it('S2: with onSync the caption ends with a Sync button that calls it once', () => {
    const onSync = vi.fn();
    render(<CustomersList {...props({ customers: ten, total: 25, onSync })} />);
    const sync = screen.getByRole('button', { name: 'Sync' });
    expect(sync.getAttribute('data-testid')).toBe('customers-list-sync');
    expect(screen.getByTestId('customers-list-caption').contains(sync)).toBe(true);
    expect(count()!.compareDocumentPosition(sync) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    fireEvent.click(sync);
    expect(onSync).toHaveBeenCalledTimes(1);
  });

  it('S3: with onSync and no rows the sync button still draws, the count does not', () => {
    render(<CustomersList {...props({ customers: [], loading: false, query: '', onSync: vi.fn() })} />);
    expect(screen.getByTestId('customers-list-sync')).toBeDefined();
    expect(count()).toBeNull();
  });

  it('S4: syncing turns the refresh glyph and marks the button busy; not syncing, it rests', () => {
    const onSync = vi.fn();
    const { rerender } = render(<CustomersList {...props({ onSync })} syncing />);
    expect(renderedClassName(screen.getByTestId('customers-list-sync-glyph'))).toContain('animate-spin');
    expect(screen.getByTestId('customers-list-sync').getAttribute('aria-busy')).toBe('true');
    rerender(<CustomersList {...props({ onSync })} syncing={false} />);
    expect(renderedClassName(screen.getByTestId('customers-list-sync-glyph'))).not.toContain('animate-spin');
  });

  it('S5: without onClearAndSync a right-click opens no menu and the name stays Sync', () => {
    render(<><CustomersList {...props({ onSync: vi.fn() })} /><PortalHost /></>);
    fireEvent.contextMenu(screen.getByRole('button', { name: 'Sync' }));
    expect(screen.queryByTestId('customers-list-sync-menu')).toBeNull();
  });

  it('S6: with onClearAndSync the button is named for the long press, a press syncs and opens no menu', () => {
    const onSync = vi.fn();
    const onClearAndSync = vi.fn();
    render(<><CustomersList {...props({ onSync, onClearAndSync })} /><PortalHost /></>);
    fireEvent.click(screen.getByRole('button', { name: 'Press to sync, long press for more options' }));
    expect(onSync).toHaveBeenCalledTimes(1);
    expect(onClearAndSync).not.toHaveBeenCalled();
    expect(screen.queryByTestId('customers-list-sync-menu')).toBeNull();
  });

  it('S7: a right-click opens Sync and Clear and Refresh; each item calls its own handler', () => {
    const onSync = vi.fn();
    const onClearAndSync = vi.fn();
    render(<><CustomersList {...props({ onSync, onClearAndSync })} /><PortalHost /></>);
    fireEvent.contextMenu(screen.getByTestId('customers-list-sync'));
    const menu = screen.getByTestId('customers-list-sync-menu');
    expect(menu.textContent).toContain('Sync');
    expect(menu.textContent).toContain('Clear and Refresh');
    fireEvent.click(screen.getByTestId('customers-list-sync-menu-clear'));
    expect(onClearAndSync).toHaveBeenCalledTimes(1);
    expect(onSync).not.toHaveBeenCalled();
    fireEvent.contextMenu(screen.getByTestId('customers-list-sync'));
    fireEvent.click(screen.getByTestId('customers-list-sync-menu-sync'));
    expect(onSync).toHaveBeenCalledTimes(1);
    expect(onClearAndSync).toHaveBeenCalledTimes(1);
  });

  it('S8: with onClearAndSync the button wires a long press', () => {
    const onSync = vi.fn();
    const { rerender } = render(<CustomersList {...props({ onSync, onClearAndSync: vi.fn() })} />);
    expect(renderedProp(screen.getByTestId('customers-list-sync'), 'onLongPress')).toBeTypeOf('function');
    rerender(<CustomersList {...props({ onSync })} />);
    expect(renderedProp(screen.getByTestId('customers-list-sync'), 'onLongPress')).toBeUndefined();
  });

  it('S12 the sync menu opens on top, aligned to the button\'s end (v2 sync-button.tsx side="top" align="end")', () => {
    render(<><CustomersList {...props({ onSync: vi.fn(), onClearAndSync: vi.fn() })} /><PortalHost /></>);
    fireEvent.contextMenu(screen.getByTestId('customers-list-sync'));
    const content = findFiber(screen.getByTestId('customers-list-sync-menu'), (fiber) => fiber.type === DropdownMenuPrimitive.Content);
    expect(content).toBeDefined();
    expect(content!.memoizedProps!.side).toBe('top');
    expect(content!.memoizedProps!.align).toBe('end');
  });

  it('S13 the hidden menu trigger is out of the Tab order', () => {
    render(<><CustomersList {...props({ onSync: vi.fn(), onClearAndSync: vi.fn() })} /><PortalHost /></>);
    const sync = screen.getByTestId('customers-list-sync');
    const triggers = within(screen.getByTestId('customers-list-caption')).getAllByRole('button', { hidden: true })
      .filter((button) => button !== sync);
    expect(triggers).toHaveLength(1);
    const [trigger] = triggers;
    expect(trigger.getAttribute('tabindex')).toBe('-1');
    const primitive = findFiber(trigger, (fiber) => fiber.type === DropdownMenuPrimitive.Trigger);
    expect(primitive).toBeDefined();
    expect(primitive!.memoizedProps!.tabIndex).toBe(-1);
  });

  it('S9 with onClearAndSync the sync button offers screen readers a Clear and Refresh action', () => {
    const onSync = vi.fn();
    const onClearAndSync = vi.fn();
    const { rerender } = render(<CustomersList {...props({ onSync, onClearAndSync })} />);
    const sync = screen.getByTestId('customers-list-sync');
    expect(renderedProp(sync, 'accessibilityActions')).toEqual([{ name: 'clearAndRefresh', label: 'Clear and Refresh' }]);
    const action = renderedProp(sync, 'onAccessibilityAction') as (event: { nativeEvent: { actionName: string } }) => void;
    action({ nativeEvent: { actionName: 'clearAndRefresh' } });
    expect(onClearAndSync).toHaveBeenCalledTimes(1);
    expect(onSync).not.toHaveBeenCalled();
    action({ nativeEvent: { actionName: 'activate' } });
    expect(onClearAndSync).toHaveBeenCalledTimes(1);
    expect(onSync).not.toHaveBeenCalled();
    rerender(<CustomersList {...props({ onSync })} />);
    const plain = screen.getByTestId('customers-list-sync');
    expect(renderedProp(plain, 'accessibilityActions')).toBeUndefined();
    expect(renderedProp(plain, 'onAccessibilityAction')).toBeUndefined();
  });

  it('S10 Shift+F10 and the Menu key open the sync menu; F10 alone does not', () => {
    const onSync = vi.fn();
    const { rerender } = render(<><CustomersList {...props({ onSync, onClearAndSync: vi.fn() })} /><PortalHost /></>);
    const sync = screen.getByTestId('customers-list-sync');
    expect(fireEvent.keyDown(sync, { key: 'F10' })).toBe(true);
    expect(screen.queryByTestId('customers-list-sync-menu')).toBeNull();
    expect(fireEvent.keyDown(sync, { key: 'F10', shiftKey: true })).toBe(false);
    expect(screen.getByTestId('customers-list-sync-menu')).toBeTruthy();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByTestId('customers-list-sync-menu')).toBeNull();
    expect(fireEvent.keyDown(sync, { key: 'ContextMenu' })).toBe(false);
    expect(screen.getByTestId('customers-list-sync-menu')).toBeTruthy();
    fireEvent.keyDown(document, { key: 'Escape' });
    rerender(<><CustomersList {...props({ onSync })} /><PortalHost /></>);
    const plain = screen.getByTestId('customers-list-sync');
    // Pressable installs its own DOM key handler even without an IconButton handler.
    const button = findFiber(plain, (fiber) => fiber.type === IconButton);
    expect(button).toBeDefined();
    expect(button?.memoizedProps?.onKeyDown).toBeUndefined();
    fireEvent.keyDown(plain, { key: 'F10', shiftKey: true });
    expect(screen.queryByTestId('customers-list-sync-menu')).toBeNull();
  });

  it('S11 once open, the focus is in the menu, ArrowDown reaches Sync then Clear and Refresh, Escape returns it to the sync button', () => {
    render(<><CustomersList {...props({ onSync: vi.fn(), onClearAndSync: vi.fn() })} /><PortalHost /></>);
    const sync = screen.getByTestId('customers-list-sync');
    act(() => sync.focus());
    fireEvent.contextMenu(sync);
    const menu = screen.getByTestId('customers-list-sync-menu');
    expect(menu.contains(document.activeElement)).toBe(true);
    fireEvent.keyDown(menu, { key: 'ArrowDown' });
    const first = screen.getByTestId('customers-list-sync-menu-sync');
    expect(document.activeElement).toBe(first.closest('[role="menuitem"]'));
    fireEvent.keyDown(first, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(screen.getByTestId('customers-list-sync-menu-clear').closest('[role="menuitem"]'));
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByTestId('customers-list-sync-menu')).toBeNull();
    expect(document.activeElement).toBe(sync);
  });
});
