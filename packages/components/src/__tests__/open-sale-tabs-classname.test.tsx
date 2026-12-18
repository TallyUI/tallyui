import * as React from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { OpenSaleTabs } from '../sale/open-sale-tabs';

// react-native-web atomizes className into hashed classes, so copy it to a data attribute.
vi.mock('react-native', async (importOriginal) => {
  const rn = await importOriginal<typeof import('react-native')>();
  const withClass = (Base: React.ElementType) =>
    React.forwardRef((props: { className?: string }, ref) => <Base ref={ref} {...props} dataSet={{ class: props.className }} />);
  return { ...rn, View: withClass(rn.View), Pressable: withClass(rn.Pressable), Text: withClass(rn.Text) };
});

afterEach(() => cleanup());

function barClass(className?: string): string {
  render(<OpenSaleTabs sales={[]} currency="EUR" onSelect={vi.fn()} onNew={vi.fn()} className={className} />);
  return screen.getByTestId('open-sale-tabs').getAttribute('data-class') ?? '';
}

it('keeps the top border by default', () => {
  expect(barClass()).toContain('border-t');
});

it('merges className onto the root, after the default classes', () => {
  const classes = barClass('border-t-0 border-b').split(/\s+/);
  expect(classes).toContain('border-b');
  expect(classes).toContain('border-t-0');
  expect(classes).not.toContain('border-t');
});

it('is v2\'s 52 px strip (h-13), not h-14', () => {
  const classes = barClass().split(/\s+/);
  expect(classes).toContain('h-13');
  expect(classes).not.toContain('h-14');
});

it('gives every tab and the + cell v2\'s hover and press fill, and the open tab no resting fill', () => {
  const sales = [
    { id: 'a', itemCount: 1, totalMinor: 100, paidMinor: 0, balanceDueMinor: 100, current: true },
    { id: 'b', itemCount: 1, totalMinor: 100, paidMinor: 0, balanceDueMinor: 100, current: false },
  ];
  render(<OpenSaleTabs sales={sales} currency="EUR" onSelect={vi.fn()} onNew={vi.fn()} />);
  for (const id of ['open-sale-tab-a', 'open-sale-tab-b', 'new-sale-tab']) {
    const classes = (screen.getByTestId(id).getAttribute('data-class') ?? '').split(/\s+/);
    expect(classes).toContain('web:hover:bg-accent');
    expect(classes).toContain('active:bg-accent');
    if (id === 'open-sale-tab-a') {
      expect(classes.some((token) => token.startsWith('bg-'))).toBe(false);
      expect(classes).toContain('border-primary');
    }
  }
});

it('gives the blank cart\'s + cell, its active tab, no resting fill: only the hover and press fill and the underline', () => {
  const sales = [
    { id: 'a', itemCount: 1, totalMinor: 100, paidMinor: 0, balanceDueMinor: 100, current: false },
  ];
  render(<OpenSaleTabs sales={sales} currency="EUR" onSelect={vi.fn()} onNew={vi.fn()} />);
  const cell = screen.getByTestId('new-sale-tab');
  expect(cell.getAttribute('aria-selected')).toBe('true');
  const classes = (cell.getAttribute('data-class') ?? '').split(/\s+/);
  expect(classes).toContain('web:hover:bg-accent');
  expect(classes).toContain('active:bg-accent');
  expect(classes).toContain('border-primary');
  expect(classes.some((token) => token.startsWith('bg-'))).toBe(false);
});
