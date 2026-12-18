import * as React from 'react';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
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

function open(props: Pick<LinePopoverProps, 'kind' | 'commit' | 'quickDiscounts' | 'onRemove'> & Partial<Pick<LinePopoverProps, 'value'>>) {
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

it('the quantity stepper row draws v2\'s flat cells under a hairline', () => {
  open({ kind: 'quantity', commit: 'close', value: 3 });
  const row = classes(screen.getByTestId('quantity-popover-steppers'));
  expect(row).toContain('border-b');
  expect(row).toContain('border-border');
  expect(row).toContain('-mx-4');
  expect(row).toContain('px-4');
  for (const cell of ['step-down', 'qty', 'step-up']) {
    const face = classes(screen.getByTestId(`quantity-popover-${cell}`));
    for (const token of ['border', 'border-input', 'border-border', 'bg-card']) expect(face).not.toContain(token);
    if (cell !== 'qty') {
      expect(face).toContain('min-h-11');
      expect(face).toContain('web:hover:bg-accent');
      expect(face).toContain('active:bg-accent');
    }
  }
});

it('the stepper qty clips in its cell and steps down a size past five characters', () => {
  open({ kind: 'quantity', commit: 'close', value: 3 });
  const cell = classes(screen.getByTestId('quantity-popover-qty'));
  expect(cell).toContain('overflow-hidden');
  expect(cell).toContain('min-w-0');
  expect(cell).toContain('px-0');
  expect(cell).not.toContain('px-3');
  const text = screen.getByTestId('quantity-popover-qty-value');
  expect(classes(text)).toContain('max-w-full');
  expect(classes(text)).toContain('text-lg');
  for (const key of '12345') act(() => { fireEvent.keyDown(document, { key }); });
  expect(classes(text)).toContain('text-lg');
  act(() => { fireEvent.keyDown(document, { key: '6' }); });
  expect(classes(text)).toContain('text-xs');
  expect(classes(text)).not.toContain('text-lg');
});

it('the value line above the keypad keeps to the panel width', () => {
  open({ kind: 'price' });
  expect(classes(screen.getByTestId('price-popover-value'))).toContain('max-w-full');
});

it('at 1 the trash cell is flat too', () => {
  open({ kind: 'quantity', commit: 'close', value: 1, onRemove: () => {} });
  const face = classes(screen.getByTestId('quantity-popover-remove'));
  expect(face).toContain('min-h-11');
  expect(face).toContain('web:hover:bg-accent');
  expect(face).toContain('active:bg-accent');
  for (const token of ['border', 'border-border', 'bg-card']) expect(face).not.toContain(token);
});

it('quick keys rest as plain primary text between hairlines; the lit one is filled', () => {
  open({ kind: 'price', quickDiscounts: [5, 10, 15] });
  expect(classes(screen.getByTestId('price-quick-discounts'))).toContain('border-y');
  const five = screen.getByTestId('price-discount-5');
  const ten = screen.getByTestId('price-discount-10');
  const face = classes(five);
  expect(face).toContain('web:hover:bg-accent');
  expect(face).not.toContain('web:hover:bg-primary');
  expect(face).not.toContain('bg-card');
  expect(face).not.toContain('bg-primary');
  expect(face).not.toContain('border');
  const ink = classes(within(five).getByText('−5%'));
  expect(ink).toContain('text-primary');
  expect(ink).not.toContain('text-primary-foreground');
  fireEvent.click(ten);
  expect(classes(ten)).toContain('bg-primary');
  expect(classes(ten)).toContain('web:hover:bg-primary');
  expect(classes(ten)).toContain('active:bg-primary');
  expect(classes(ten)).not.toContain('web:hover:bg-accent');
  expect(classes(within(ten).getByText('−10%'))).toContain('text-primary-foreground');
  expect(classes(five)).not.toContain('bg-primary');
});
