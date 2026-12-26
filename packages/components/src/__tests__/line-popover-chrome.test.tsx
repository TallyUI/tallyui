import * as React from 'react';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { PortalHost } from '@tallyui/primitives';
import { LinePopover, type LinePopoverProps } from '../sale/line-popover';

vi.mock('react-native', async (importOriginal) => {
  const rn = await importOriginal<typeof import('react-native')>();
  const withClass = (Base: React.ElementType) =>
    React.forwardRef((props: { className?: string }, ref) => <Base ref={ref} {...props} dataSet={{ class: props.className }} />);
  return { ...rn, View: withClass(rn.View), Text: withClass(rn.Text), Pressable: withClass(rn.Pressable),
    useWindowDimensions: () => ({ width: 1280, height: 800, scale: 1, fontScale: 1 }),
    Animated: { ...rn.Animated, View: withClass(rn.Animated.View) } };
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
  expect(row).not.toContain('-mx-4');
  expect(row).not.toContain('px-4');
  expect(row).not.toContain('gap-2');
  for (const cell of ['step-down', 'qty', 'step-up']) {
    const face = classes(screen.getByTestId(`quantity-popover-${cell}`));
    expect(face).toContain('h-12');
    for (const token of ['border', 'border-input', 'border-border', 'bg-card']) expect(face).not.toContain(token);
    if (cell !== 'qty') {
      expect(face).not.toContain('min-h-11');
      expect(face).toContain('web:hover:bg-accent');
      expect(face).toContain('active:bg-accent');
    }
  }
});

it("the compact quantity panel is v2's 146 px edge-to-edge keypad", () => {
  open({ kind: 'quantity', commit: 'close', value: 3 });
  const panel = classes(screen.getByTestId('quantity-popover-panel'));
  expect(panel).toContain('w-[146px]');
  expect(panel).not.toContain('w-64');
  expect(panel).not.toContain('p-4');
  const panelView = classes(screen.getByTestId('quantity-popover-steppers').parentElement!);
  expect(panelView).toContain('gap-0');
  expect(panelView).not.toContain('gap-3');
  const key = classes(screen.getByTestId('quantity-popover-keypad-key-5'));
  expect(key).toContain('h-12');
  expect(key).not.toContain('px-4');
  expect(key).not.toContain('min-h-11');
  expect(classes(screen.getByTestId('quantity-popover-keypad'))).not.toContain('gap-2');
  expect(classes(screen.getByTestId('quantity-popover-done'))).toContain('h-12');
});

it("the compact price panel is v2's 194 px edge-to-edge keypad", () => {
  open({ kind: 'price', commit: 'close', quickDiscounts: [5, 10, 15] });
  const panel = classes(screen.getByTestId('price-popover-panel'));
  expect(panel).toEqual(expect.arrayContaining(['w-[194px]', 'overflow-hidden']));
  for (const token of ['w-64', 'w-[146px]', 'p-4']) expect(panel).not.toContain(token);
  const row = screen.getByTestId('price-popover-value-row');
  const panelView = classes(row.parentElement!);
  expect(panelView).toContain('gap-0');
  expect(panelView).not.toContain('gap-3');
  expect(classes(row)).toEqual(expect.arrayContaining(['h-12', 'items-end', 'border-b', 'px-1']));
  const value = classes(screen.getByTestId('price-popover-value'));
  expect(value).toEqual(expect.arrayContaining(['text-base', 'font-semibold', 'max-w-full']));
  expect(value).not.toContain('text-sm');
  expect(value).not.toContain('text-2xl');
  const discounts = classes(screen.getByTestId('price-quick-discounts'));
  expect(discounts).toContain('border-b');
  expect(discounts).not.toContain('border-y');
  expect(discounts).not.toContain('py-1');
  const five = classes(screen.getByTestId('price-discount-5'));
  expect(five).toEqual(expect.arrayContaining(['h-12', 'px-0', 'web:focus-visible:ring-inset']));
  for (const token of ['min-h-11', 'rounded-md', 'px-3']) expect(five).not.toContain(token);
  const key = classes(screen.getByTestId('price-popover-keypad-key-5'));
  expect(key).toContain('h-12');
  expect(key).not.toContain('min-h-11');
  expect(key).not.toContain('px-4');
  expect(classes(screen.getByTestId('price-popover-keypad'))).not.toContain('gap-2');
  expect(classes(screen.getByTestId('price-popover-done'))).toEqual(expect.arrayContaining(['h-12', 'web:focus-visible:ring-inset']));
  expect(screen.queryByTestId('quantity-popover-steppers')).toBeNull();
});

it('the compact quantity panel draws its cells\' focus ring inset', () => {
  open({ kind: 'quantity', commit: 'close', onRemove: () => {} });
  for (const cell of ['remove', 'step-up', 'done']) {
    expect(classes(screen.getByTestId(`quantity-popover-${cell}`))).toContain('web:focus-visible:ring-inset');
  }
  cleanup();
  open({ kind: 'price', commit: 'close' });
  expect(classes(screen.getByTestId('price-popover-done'))).toContain('web:focus-visible:ring-inset');
  cleanup();
  open({ kind: 'price' });
  expect(classes(screen.getByTestId('price-popover-apply'))).not.toContain('web:focus-visible:ring-inset');
});

it("the compact and padded panels are v2's flat panel: rounded-lg, no shadow", () => {
  for (const props of [{ kind: 'quantity', commit: 'close', value: 3 }, { kind: 'price' }] as const) {
    open(props);
    const tokens = classes(screen.getByTestId(`${props.kind}-popover-panel`));
    expect(tokens).toContain('rounded-lg');
    expect(tokens).not.toContain('rounded-md');
    expect(tokens.some((name) => name.startsWith('shadow'))).toBe(false);
    cleanup();
  }
});

it('the apply price and apply quantity panels keep their padded size', () => {
  for (const props of [{ kind: 'price' }, { kind: 'quantity' }] as const) {
    open(props);
    const panel = classes(screen.getByTestId(`${props.kind}-popover-panel`));
    expect(panel).toEqual(expect.arrayContaining(['w-64', 'p-4']));
    const key = classes(screen.getByTestId(`${props.kind}-popover-keypad-key-5`));
    expect(key).toEqual(expect.arrayContaining(['min-h-11', 'px-4']));
    expect(classes(screen.getByTestId(`${props.kind}-popover-keypad-key-5`).parentElement!)).toContain('gap-2');
    cleanup();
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
  expect(classes(text)).toContain('text-base');
  expect(classes(text)).not.toContain('text-lg');
  for (const key of '12345') act(() => { fireEvent.keyDown(document, { key }); });
  expect(classes(text)).toContain('text-base');
  act(() => { fireEvent.keyDown(document, { key: '6' }); });
  expect(classes(text)).toContain('text-xs');
  expect(classes(text)).not.toContain('text-base');
});

it('the value line above the keypad keeps to the panel width', () => {
  open({ kind: 'price' });
  expect(classes(screen.getByTestId('price-popover-value'))).toContain('max-w-full');
});

it('at 1 the trash cell is flat too', () => {
  open({ kind: 'quantity', commit: 'close', value: 1, onRemove: () => {} });
  const face = classes(screen.getByTestId('quantity-popover-remove'));
  expect(face).toContain('h-12');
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
  expect(face).toContain('min-h-11');
  expect(face).toContain('rounded-md');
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
