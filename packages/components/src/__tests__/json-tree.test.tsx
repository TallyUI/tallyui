import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { JsonTree } from '../record';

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
    ['true', '#2aa198', '#2aa198'], ['null', '#d33682', '#d33682'],
    ['"paid"', '#cb4b16', '#cb4b16'], ['undefined', '#586e75', '#586e75'],
    ['Infinity', '#268bd2', '#268bd2'], ['NaN', '#859900', '#076678'],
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
