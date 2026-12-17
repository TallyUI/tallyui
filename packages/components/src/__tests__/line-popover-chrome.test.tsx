import * as React from 'react';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { PortalHost } from '@tallyui/primitives';
import { LinePopover, type LinePopoverProps } from '../sale/line-popover';

vi.mock('react-native', async (importOriginal) => {
  const rn = await importOriginal<typeof import('react-native')>();
  const withClass = (Base: React.ElementType) =>
    React.forwardRef((props: { className?: string }, ref) => <Base ref={ref} {...props} dataSet={{ class: props.className }} />);
  return { ...rn, View: withClass(rn.View), Text: withClass(rn.Text), Pressable: withClass(rn.Pressable) };
});

afterEach(cleanup);

function open(props: Pick<LinePopoverProps, 'kind' | 'commit' | 'quickDiscounts'>) {
  render(<><LinePopover lineName="Shirt" currency="EUR" value={props.kind === 'price' ? 1250 : 1} onApply={() => null} {...props} /><PortalHost /></>);
  fireEvent.click(screen.getByRole('button', { name: `Edit ${props.kind} of Shirt` }));
}

const classes = (element: HTMLElement) => element.getAttribute('data-class')!.split(/\s+/);

it.each([['quantity', 'Quantity for Shirt'], ['price', 'Price for Shirt']] as const)(
  'the open %s panel shows no title text, and the dialog is still named by it', (kind, title) => {
    open({ kind });
    expect(screen.getByRole('dialog', { name: title })).toBe(screen.getByTestId(`${kind}-popover`));
    expect(screen.queryByText(title)).toBeNull();
  },
);

it('Done is an unfilled cell with a primary ✓', () => {
  open({ kind: 'price', commit: 'close' });
  const done = screen.getByTestId('price-popover-done');
  const face = classes(done);
  expect(face).toContain('active:bg-accent');
  expect(face).not.toContain('bg-primary');
  expect(face).not.toContain('border');
  const ink = done.querySelector('svg')?.getAttribute('class')?.split(/\s+/);
  expect(ink).toContain('text-primary');
  expect(ink).not.toContain('text-primary-foreground');
});

it('quick keys rest as plain primary text between hairlines; the lit one is filled', () => {
  open({ kind: 'price', quickDiscounts: [5, 10, 15] });
  expect(classes(screen.getByTestId('price-quick-discounts'))).toContain('border-y');
  const five = screen.getByTestId('price-discount-5');
  const ten = screen.getByTestId('price-discount-10');
  const face = classes(five);
  expect(face).not.toContain('bg-card');
  expect(face).not.toContain('bg-primary');
  expect(face).not.toContain('border');
  const ink = classes(within(five).getByText('−5%'));
  expect(ink).toContain('text-primary');
  expect(ink).not.toContain('text-primary-foreground');
  fireEvent.click(ten);
  expect(classes(ten)).toContain('bg-primary');
  expect(classes(within(ten).getByText('−10%'))).toContain('text-primary-foreground');
  expect(classes(five)).not.toContain('bg-primary');
});
