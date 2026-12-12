import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { I18nProvider } from '../i18n';
import { JsonTree } from '../record';
import { IconSetProvider } from '../ui';

afterEach(cleanup);

const order = { id: 7, billing: { city: 'Paris' }, items: [1, 2] };

it('opens only the root by default and counts the closed containers', () => {
  render(<JsonTree value={order} />);
  expect(screen.getByTestId('json-tree')).toBeTruthy();
  expect(screen.getByText('"id":')).toBeTruthy();
  expect(screen.getByText('7')).toBeTruthy();
  const billing = screen.getByTestId('json-tree-toggle-root.billing');
  const items = screen.getByTestId('json-tree-toggle-root.items');
  expect(billing.getAttribute('aria-expanded')).toBe('false');
  expect(items.getAttribute('aria-expanded')).toBe('false');
  expect(within(billing).getByText('{…}')).toBeTruthy();
  expect(within(items).getByText('[…]')).toBeTruthy();
  expect(within(billing).getByText('1 item')).toBeTruthy();
  expect(within(items).getByText('2 items')).toBeTruthy();
  expect(screen.queryByText('"Paris"')).toBeNull();
});

it('toggles billing and reports its expanded state', () => {
  render(<JsonTree value={order} />);
  const billing = screen.getByTestId('json-tree-toggle-root.billing');
  fireEvent.click(within(billing).getByText('"billing":'));
  expect(billing.getAttribute('aria-expanded')).toBe('true');
  expect(screen.getByText('"city":')).toBeTruthy();
  expect(screen.getByText('"Paris"')).toBeTruthy();
  fireEvent.click(within(billing).getByText('{'));
  expect(billing.getAttribute('aria-expanded')).toBe('false');
  expect(screen.queryByText('"city":')).toBeNull();
  expect(screen.queryByText('"Paris"')).toBeNull();
});

it('opens the second level and displays unquoted array indices', () => {
  render(<JsonTree value={order} collapsed={2} />);
  expect(screen.getByText('"Paris"')).toBeTruthy();
  expect(screen.getByText('0:')).toBeTruthy();
  expect(screen.getByText('1:')).toBeTruthy();
});

it('expands and shortens a string longer than 30 characters', () => {
  const value = '0123456789'.repeat(4);
  render(<JsonTree value={value} />);
  const preview = '"012345678901234567890123456789..."';
  fireEvent.click(screen.getByText(preview));
  fireEvent.click(screen.getByText(`"${value}"`));
  expect(screen.getByText(preview)).toBeTruthy();
});

it('does not add type labels', () => {
  render(<JsonTree value={['paid', 1, 1.5, true]} />);
  for (const label of ['string', 'number', 'int', 'boolean']) {
    expect(screen.queryByText(label)).toBeNull();
  }
});

it('colours each value by its type in both themes', () => {
  render(<JsonTree value={[1, 1.5, true, null, 'paid', undefined, Infinity, NaN]} />);
  for (const [text, light, dark] of [
    ['1', '#268bd2', '#268bd2'], ['1.5', '#859900', '#859900'],
    ['true', '#2aa198', '#2aa198'], ['null', '#d33682', '#d7468c'],
    ['"paid"', '#cb4b16', '#cf5929'], ['undefined', '#586e75', '#6e8187'],
    ['Infinity', '#268bd2', '#268bd2'], ['NaN', '#859900', '#3e8896'],
  ]) {
    const node = screen.getByText(text);
    const key = Object.keys(node).find(name => name.startsWith('__reactFiber$'))!;
    type Fiber = { type: unknown; memoizedProps: { className?: string }; return?: Fiber };
    let fiber: Fiber | undefined = (node as unknown as Record<string, Fiber>)[key];
    while (fiber && (typeof fiber.type === 'string' || !fiber.memoizedProps.className)) fiber = fiber.return;
    expect(fiber?.memoizedProps.className?.split(' ')).toEqual(expect.arrayContaining([
      `text-[${light}]`, `dark:text-[${dark}]`,
    ]));
  }
});

it('marks a cycle but expands shared objects on separate paths', () => {
  const shared = { city: 'Paris' };
  const record: Record<string, unknown> = { billing: shared, shipping: shared };
  record.self = record;
  render(<JsonTree value={record} collapsed={3} />);
  expect(screen.getByText('[Circular]')).toBeTruthy();
  expect(screen.getAllByText('"Paris"')).toHaveLength(2);
});

it('uses the default or supplied empty text for an undefined root', () => {
  const { rerender } = render(<JsonTree value={undefined} />);
  expect(screen.getByText('No data')).toBeTruthy();
  rerender(<JsonTree value={undefined} emptyText="Nothing" />);
  expect(screen.getByText('Nothing')).toBeTruthy();
});

it('prints dates and bigints without type labels', () => {
  const iso = '2026-12-02T00:00:00.000Z';
  render(<JsonTree value={[new Date(iso), new Date(NaN), 10n]} />);
  expect(screen.getByText(iso)).toBeTruthy();
  expect(screen.getByText('Invalid Date')).toBeTruthy();
  expect(screen.getByText('10n')).toBeTruthy();
});

it('shows empty objects and arrays inline with zero counts', () => {
  render(<JsonTree value={[{}, []]} testID="order" />);
  for (const [index, braces] of ['{}', '[]'].entries()) {
    const row = within(screen.getByTestId(`order-toggle-root.${index}`));
    expect(row.getByText(braces)).toBeTruthy();
    expect(row.getByText('0 items')).toBeTruthy();
  }
});

it('(j1) expands a long string with a button but leaves a short string plain', () => {
  const short = '0123456789';
  const long = short.repeat(4);
  render(<JsonTree value={{ s: long, short }} />);
  const button = screen.getByTestId('json-tree-string-root.s');
  expect(screen.getByRole('button', { name: `"${long.slice(0, 30)}..."` })).toBe(button);
  expect(button.getAttribute('aria-expanded')).toBe('false');
  fireEvent.click(button);
  expect(button.getAttribute('aria-expanded')).toBe('true');
  expect(button.textContent).toBe(`"${long}"`);
  expect(screen.getByText(`"${short}"`)).toBeTruthy();
  expect(screen.queryByTestId('json-tree-string-root.short')).toBeNull();
});

it('(j2) points arrows down for open containers and right for closed or empty ones', () => {
  render(<JsonTree value={{ billing: { city: 'Paris' }, empty: [] }} />);
  expect(screen.getByTestId('json-tree-toggle-root').textContent).toContain('▾');
  const billing = screen.getByTestId('json-tree-toggle-root.billing');
  expect(billing.textContent).toContain('▸');
  expect(billing.querySelector('[aria-hidden="true"]')?.textContent).toBe('▸ ');
  expect(billing.getAttribute('aria-label')).not.toMatch(/[▸▾]/);
  fireEvent.click(billing);
  expect(billing.textContent).toContain('▾');
  const empty = screen.getByTestId('json-tree-toggle-root.empty');
  fireEvent.click(empty);
  expect(empty.textContent).toContain('▸');
});

it('(j3) omits all copy buttons without copyText', () => {
  render(<JsonTree value={order} />);
  expect(screen.queryAllByTestId(/-copy-/)).toHaveLength(0);
});

it('(j4) copies a container without toggling it and copies leaf values as text', () => {
  const copyText = vi.fn();
  render(<JsonTree value={order} copyText={copyText} />);
  const billing = screen.getByTestId('json-tree-toggle-root.billing');
  expect(billing.getAttribute('aria-expanded')).toBe('false');
  fireEvent.click(screen.getByTestId('json-tree-copy-root.billing'));
  expect(copyText).toHaveBeenCalledTimes(1);
  expect(copyText).toHaveBeenCalledWith(JSON.stringify({ city: 'Paris' }, null, 2));
  expect(billing.getAttribute('aria-expanded')).toBe('false');
  fireEvent.click(billing);
  fireEvent.click(screen.getByTestId('json-tree-copy-root.billing.city'));
  expect(copyText).toHaveBeenLastCalledWith('Paris');
  fireEvent.click(screen.getByTestId('json-tree-copy-root.id'));
  expect(copyText).toHaveBeenLastCalledWith('7');
});

it('(j5) replaces circular references but preserves shared branches and bigint text', () => {
  const shared = { amount: 2n };
  const record: Record<string, unknown> = { x: 1, first: shared, second: shared };
  record.self = record;
  const copyText = vi.fn();
  render(<JsonTree value={record} copyText={copyText} />);
  fireEvent.click(screen.getByTestId('json-tree-copy-root'));
  expect(copyText).toHaveBeenCalledWith(JSON.stringify({
    x: 1, first: { amount: '2n' }, second: { amount: '2n' }, self: '[Circular]',
  }, null, 2));
});

it("(j6) names the copy button with the raw key, and 'Copy all' at the root", () => {
  render(<JsonTree value={order} copyText={vi.fn()} collapsed={2} />);
  expect(screen.getByRole('button', { name: 'Copy billing' })).toBe(screen.getByTestId('json-tree-copy-root.billing'));
  expect(screen.getByRole('button', { name: 'Copy 0' })).toBe(screen.getByTestId('json-tree-copy-root.items.0'));
  expect(screen.getByRole('button', { name: 'Copy all' })).toBe(screen.getByTestId('json-tree-copy-root'));
});

it('(j7) uses the catalogue for singular and plural counts and the default empty text', () => {
  const { rerender } = render(<JsonTree value={order} />);
  expect(screen.getByText('1 item')).toBeTruthy();
  expect(screen.getByText('2 items')).toBeTruthy();
  rerender(<JsonTree value={undefined} />);
  expect(screen.getByText('No data')).toBeTruthy();
  const resources = { fr: { 'json_tree.items_one': '{count} élément', 'json_tree.items_other': '{count} éléments', 'json_tree.no_data': 'Aucune donnée' } };
  rerender(<I18nProvider locale="fr" resources={resources}><JsonTree value={order} /></I18nProvider>);
  expect(screen.getByText('1 élément')).toBeTruthy();
  expect(screen.getByText('2 éléments')).toBeTruthy();
  rerender(<I18nProvider locale="fr" resources={resources}><JsonTree value={undefined} /></I18nProvider>);
  expect(screen.getByText('Aucune donnée')).toBeTruthy();
});

it('(j8) names each toggle by its raw key and count, without the arrow', () => {
  render(<JsonTree value={{ billing: { a: 1 }, id: 7, note: 'x' }} />);
  expect(screen.getByTestId('json-tree-toggle-root.billing').getAttribute('aria-label')).toBe('billing, 1 item');
  expect(screen.getByTestId('json-tree-toggle-root').getAttribute('aria-label')).toBe('3 items');
});

it('(j9) reads the toggle join from the catalogue', () => {
  render(<I18nProvider locale="fr" resources={{ fr: { 'json_tree.toggle_label': '{name} – {items}' } }}>
    <JsonTree value={{ billing: { a: 1 }, id: 7, note: 'x' }} />
  </I18nProvider>);
  expect(screen.getByTestId('json-tree-toggle-root.billing').getAttribute('aria-label')).toBe('billing – 1 item');
  expect(screen.getByTestId('json-tree-toggle-root').getAttribute('aria-label')).toBe('3 items');
});

it('(n3a) draws the copy button with the copy icon, not the ⧉ character, and still copies', () => {
  const copyText = vi.fn();
  const set = { copy: () => <svg data-glyph="copy" /> };
  render(<IconSetProvider set={set}><JsonTree value={order} copyText={copyText} /></IconSetProvider>);
  const button = screen.getByTestId('json-tree-copy-root.billing');
  expect(button.textContent).not.toContain('⧉');
  expect(button.querySelector('[data-glyph="copy"]')).not.toBeNull();
  fireEvent.click(button);
  expect(copyText).toHaveBeenCalledWith(JSON.stringify({ city: 'Paris' }, null, 2));
});

// jsdom renders no NativeWind classes: read the className the nearest component above a host node was rendered with.
function ownClassName(node: Element) {
  const key = Object.keys(node).find(name => name.startsWith('__reactFiber$'))!;
  type Fiber = { type: unknown; memoizedProps: { className?: string }; return?: Fiber };
  let fiber: Fiber | undefined = (node as unknown as Record<string, Fiber>)[key];
  while (fiber && typeof fiber.type === 'string') fiber = fiber.return;
  return fiber?.memoizedProps.className ?? '';
}
const classes = (node: Element) => ownClassName(node).split(' ');

it('(H1) hides each copy button on web until its own row is hovered or the button is focused', () => {
  render(<JsonTree value={order} copyText={vi.fn()} copyOnHover />);
  fireEvent.click(screen.getByTestId('json-tree-toggle-root.billing'));
  for (const id of ['json-tree-copy-root', 'json-tree-copy-root.billing', 'json-tree-copy-root.billing.city']) {
    const button = screen.getByTestId(id);
    expect(classes(button)).toEqual(expect.arrayContaining(['web:can-hover:opacity-0', 'web:group-hover:opacity-100', 'web:focus:opacity-100']));
    expect(classes(button.parentElement!)).toContain('group');
    // group-hover matches any .group ancestor: exactly one, or hovering a row reveals buttons below it.
    const root = screen.getByTestId('json-tree');
    let groups = 0;
    for (let node = button.parentElement; node; node = node === root ? null : node.parentElement) {
      if (classes(node).includes('group')) groups++;
    }
    expect(groups).toBe(1);
  }
});

it('(H2) keeps every copy button visible and no row grouped without copyOnHover', () => {
  render(<JsonTree value={order} copyText={vi.fn()} collapsed={2} />);
  const buttons = screen.getAllByTestId(/-copy-/);
  expect(buttons.length).toBeGreaterThan(0);
  for (const button of buttons) {
    expect(ownClassName(button)).not.toContain('opacity-0');
    expect(classes(button.parentElement!)).not.toContain('group');
  }
});

it('(H3) still copies a container with copyOnHover', () => {
  const copyText = vi.fn();
  render(<JsonTree value={order} copyText={copyText} copyOnHover />);
  fireEvent.click(screen.getByTestId('json-tree-copy-root.billing'));
  expect(copyText).toHaveBeenCalledTimes(1);
  expect(copyText).toHaveBeenCalledWith(JSON.stringify({ city: 'Paris' }, null, 2));
});

it('(H4) renders no copy buttons for copyOnHover without copyText', () => {
  render(<JsonTree value={order} copyOnHover />);
  expect(screen.queryAllByTestId(/-copy-/)).toHaveLength(0);
});

it("(H5) groups a container's header row, not the view that wraps its children", () => {
  render(<JsonTree value={order} copyText={vi.fn()} copyOnHover />);
  const header = screen.getByTestId('json-tree-toggle-root.billing').parentElement!;
  expect(classes(header)).toContain('group');
  expect(classes(header.parentElement!)).not.toContain('group');
});

it('(H6) hides a copy button only on devices that can hover, so touch-only web shows it (#2002)', () => {
  render(<JsonTree value={order} copyText={vi.fn()} copyOnHover />);
  const own = classes(screen.getByTestId('json-tree-copy-root'));
  expect(own).toContain('web:can-hover:opacity-0');
  expect(own).not.toContain('web:opacity-0');
});
