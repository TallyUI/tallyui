import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import * as React from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import type { StockLevel, VariantOptionGroup, VariantSummary } from '@tallyui/core';
import { PortalHost } from '@tallyui/primitives';
import { variantPriceLabel } from '@tallyui/pos';
import { VariationPicker, type VariationPickerProps } from '../product/variation-picker';
import { renderedProp } from './fiber';

// Preserve the original classes in data-class before react-native-web atomizes them.
vi.mock('react-native', async (importOriginal) => {
  const rn = await importOriginal<typeof import('react-native')>();
  const withClass = (Base: React.ElementType) =>
    React.forwardRef((props: { className?: string }, ref) => (
      <Base ref={ref} {...props} dataSet={{ class: props.className }} />
    ));
  return { ...rn, Pressable: withClass(rn.Pressable), Text: withClass(rn.Text) };
});

afterEach(cleanup);

const variant = (id: string, options: Record<string, string>, amount: number, stock: StockLevel = { status: 'in_stock', quantity: 4 }): VariantSummary =>
  ({ id, options, prices: [{ kind: 'base', amount, currency: 'EUR' }], stock });
const groups: VariantOptionGroup[] = [
  { name: 'Size', values: ['S', 'M', 'L'] },
  { name: 'Colour', values: ['Red', 'Blue'] },
];
const sRed = variant('s-red', { Size: 'S', Colour: 'Red' }, 1000);
const sBlue = variant('s-blue', { Size: 'S', Colour: 'Blue' }, 1000);
const mRed = variant('m-red', { Size: 'M', Colour: 'Red' }, 1200, { status: 'out_of_stock', quantity: 0 });
const lAny = variant('l-any', { Size: 'L' }, 1500);
const tee = [sRed, sBlue, mRed, lAny];

function mount(props: Partial<VariationPickerProps> = {}) {
  const onAdd = vi.fn(props.onAdd ?? (() => undefined));
  render(<><VariationPicker title="Tee" groups={groups} variants={tee} currency="EUR" {...props} onAdd={onAdd} /><PortalHost /></>);
  return onAdd;
}
const press = (value: string) => fireEvent.click(screen.getByTestId(`variation-option-${value}`));
const addButton = () => screen.getByTestId('variation-popover-add-to-cart');

it('shows Add with the price once the picks match, and adds only when it is pressed', () => {
  const onAdd = mount();
  expect(screen.getByTestId('variation-popover')).toBeTruthy();
  press('Blue');
  expect(screen.queryByTestId('variation-popover-add-to-cart')).toBeNull();
  press('Red');
  expect(screen.queryByTestId('variation-popover-add-to-cart')).toBeNull();
  press('M');
  press('Red');
  expect(addButton().textContent).toBe(`Add to Cart: ${variantPriceLabel(mRed, 'EUR')}`);
  expect(screen.getByTestId('variation-popover-stock-badge').textContent).toBe('Out of Stock');
  expect(onAdd).not.toHaveBeenCalled();
  fireEvent.click(addButton());
  expect(onAdd).toHaveBeenCalledExactlyOnceWith(mRed, {});
});

it('(VS1) a group with one value is picked on opening; Add waits for the other group and a press', () => {
  const sReg = variant('s-reg', { Size: 'S', Fit: 'Regular' }, 1000);
  const mReg = variant('m-reg', { Size: 'M', Fit: 'Regular' }, 1100);
  const onAdd = mount({
    groups: [{ name: 'Size', values: ['S', 'M'] }, { name: 'Fit', values: ['Regular'] }],
    variants: [sReg, mReg],
  });
  expect(screen.getByTestId('variation-option-Regular').getAttribute('aria-pressed')).toBe('true');
  expect(screen.getByTestId('variation-option-S').getAttribute('aria-pressed')).not.toBe('true');
  expect(screen.getByTestId('variation-option-M').getAttribute('aria-pressed')).not.toBe('true');
  expect(screen.queryByTestId('variation-popover-add-to-cart')).toBeNull();
  press('S');
  expect(addButton().textContent).toBe(`Add to Cart: ${variantPriceLabel(sReg, 'EUR')}`);
  expect(onAdd).not.toHaveBeenCalled();
  fireEvent.click(addButton());
  expect(onAdd).toHaveBeenCalledExactlyOnceWith(sReg, {});
});

it("(VS2) after a pick, the other group's only fitting value is picked, and it never adds on its own", () => {
  const onAdd = mount();
  press('M');
  expect(screen.getByTestId('variation-option-Red').getAttribute('aria-pressed')).toBe('true');
  expect(screen.getByTestId('variation-option-Blue').getAttribute('aria-disabled')).toBe('true');
  expect(addButton().textContent).toBe(`Add to Cart: ${variantPriceLabel(mRed, 'EUR')}`);
  expect(onAdd).not.toHaveBeenCalled();
});

it('(VS3) a group an Any variant leaves open is not picked', () => {
  mount();
  press('L');
  expect(screen.getByTestId('variation-option-Red').getAttribute('aria-pressed')).not.toBe('true');
  expect(screen.getByTestId('variation-option-Blue').getAttribute('aria-pressed')).not.toBe('true');
  expect(screen.queryByTestId('variation-popover-add-to-cart')).toBeNull();
});

it('(VS4) an auto-pick follows the other group; a pressed one stays', () => {
  mount();
  press('M');
  press('S');
  expect(screen.getByTestId('variation-option-Red').getAttribute('aria-pressed')).not.toBe('true');
  expect(screen.queryByTestId('variation-popover-add-to-cart')).toBeNull();
  press('M');
  press('Red');
  press('S');
  expect(screen.getByTestId('variation-option-Red').getAttribute('aria-pressed')).toBe('true');
  expect(screen.getByTestId('variation-popover-stock-badge').textContent).toBe('In Stock (4)');
});

it('(VS5) every group with one value left: Add shows on opening, and adds only on a press', () => {
  const onAdd = mount({
    groups: [{ name: 'Size', values: ['M'] }, { name: 'Colour', values: ['Red'] }],
    variants: [mRed],
  });
  expect(addButton().textContent).toBe(`Add to Cart: ${variantPriceLabel(mRed, 'EUR')}`);
  expect(onAdd).not.toHaveBeenCalled();
  fireEvent.click(addButton());
  expect(onAdd).toHaveBeenCalledExactlyOnceWith(mRed, {});
});

it('(VS6) a long-label select group is picked the same way', () => {
  const cotton = variant('cotton', { Size: 'M', Material: 'Organic cotton' }, 2000);
  const polyester = variant('poly', { Size: 'S', Material: 'Recycled polyester' }, 1800);
  const onAdd = mount({
    groups: [{ name: 'Size', values: ['S', 'M'] }, { name: 'Material', values: ['Organic cotton', 'Recycled polyester'] }],
    variants: [cotton, polyester],
  });
  const trigger = screen.getByTestId('variation-select-Material');
  expect(trigger.textContent).toBe('Select an option');
  press('M');
  expect(trigger.textContent).toBe('Organic cotton');
  fireEvent.click(addButton());
  expect(onAdd).toHaveBeenCalledExactlyOnceWith(cotton, {});
});

it('(VS7) select items are not disabled by a zero match (v2 select.tsx)', () => {
  mount({
    groups: [
      { name: 'Size', values: ['S', 'M'] },
      { name: 'Material', values: ['Organic cotton', 'Recycled polyester', 'Bamboo'] },
    ],
    variants: [
      variant('m-cotton', { Size: 'M', Material: 'Organic cotton' }, 2000),
      variant('m-poly', { Size: 'M', Material: 'Recycled polyester' }, 1800),
      variant('s-bamboo', { Size: 'S', Material: 'Bamboo' }, 1900),
    ],
  });
  press('M');
  const trigger = screen.getByTestId('variation-select-Material');
  expect(trigger.textContent).toBe('Select an option');
  fireEvent.click(trigger);
  const bamboo = screen.getByRole('option', { name: 'Bamboo' });
  expect(bamboo.getAttribute('aria-disabled')).not.toBe('true');
  fireEvent.click(bamboo);
  expect(trigger.textContent).toBe('Bamboo');
  expect(screen.getByTestId('variation-popover-unavailable').textContent).toBe('Variant not available');
  expect(screen.queryByTestId('variation-popover-add-to-cart')).toBeNull();
});

it('a disabled option cannot be picked, and a picked chip pressed again keeps it (v2 buttons.tsx:36)', () => {
  mount();
  press('M');
  expect(screen.getByTestId('variation-option-Blue').getAttribute('aria-disabled')).toBe('true');
  expect(screen.getByTestId('variation-option-S').getAttribute('aria-disabled')).not.toBe('true');
  press('Blue');
  expect(screen.getByTestId('variation-option-Blue').getAttribute('aria-pressed')).not.toBe('true');
  press('M');
  expect(screen.getByTestId('variation-option-M').getAttribute('aria-pressed')).toBe('true');
  expect(screen.getByTestId('variation-option-Blue').getAttribute('aria-disabled')).toBe('true');
  press('S');
  expect(screen.getByTestId('variation-option-S').getAttribute('aria-pressed')).toBe('true');
  expect(screen.getByTestId('variation-option-Blue').getAttribute('aria-disabled')).not.toBe('true');
});

it('(VP1) a picked chip group stays free to change: an impossible pair says not available, then the other switch adds', () => {
  const mRed2 = variant('m-red', { Size: 'M', Colour: 'Red' }, 1200);
  const sBlue2 = variant('s-blue', { Size: 'S', Colour: 'Blue' }, 1000);
  const onAdd = mount({
    groups: [{ name: 'Size', values: ['S', 'M'] }, { name: 'Colour', values: ['Red', 'Blue'] }],
    variants: [mRed2, sBlue2],
  });
  press('M');
  press('Red');
  expect(screen.getByTestId('variation-option-S').getAttribute('aria-disabled')).not.toBe('true');
  expect(screen.getByTestId('variation-option-Blue').getAttribute('aria-disabled')).not.toBe('true');
  press('Blue');
  expect(screen.getByTestId('variation-option-Blue').getAttribute('aria-pressed')).toBe('true');
  expect(screen.getByTestId('variation-popover-unavailable').textContent).toBe('Variant not available');
  expect(screen.queryByTestId('variation-popover-add-to-cart')).toBeNull();
  press('S');
  expect(addButton()).toBeTruthy();
  fireEvent.click(addButton());
  expect(onAdd).toHaveBeenCalledExactlyOnceWith(sBlue2, {});
});

it('(VP2) the same for a long-label select group', () => {
  const cotton = variant('cotton', { Size: 'M', Material: 'Organic cotton' }, 2000);
  const polyester = variant('poly', { Size: 'S', Material: 'Recycled polyester' }, 1800);
  const onAdd = mount({
    groups: [{ name: 'Size', values: ['S', 'M'] }, { name: 'Material', values: ['Organic cotton', 'Recycled polyester'] }],
    variants: [cotton, polyester],
  });
  press('M');
  const trigger = screen.getByTestId('variation-select-Material');
  fireEvent.click(trigger);
  fireEvent.click(screen.getByRole('option', { name: 'Organic cotton' }));
  fireEvent.click(trigger);
  const recycled = screen.getByRole('option', { name: 'Recycled polyester' });
  expect(recycled.getAttribute('aria-disabled')).not.toBe('true');
  fireEvent.click(recycled);
  expect(screen.getByTestId('variation-popover-unavailable').textContent).toBe('Variant not available');
  expect(screen.queryByTestId('variation-popover-add-to-cart')).toBeNull();
  press('S');
  expect(addButton()).toBeTruthy();
  fireEvent.click(addButton());
  expect(onAdd).toHaveBeenCalledExactlyOnceWith(polyester, {});
});

it('(VC1) options draw as v2 chips: 44 px, pill, selected fill, dimmed at 45%, one line', () => {
  mount();
  const classesOf = (element: Element) => (element.getAttribute('data-class') ?? '').split(/\s+/);
  const resting = classesOf(screen.getByTestId('variation-option-S'));
  expect(resting).toEqual(expect.arrayContaining(['h-ctl', 'rounded-full', 'border-border', 'bg-card']));
  expect(resting).not.toContain('rounded-lg');
  expect(resting).not.toContain('py-1.5');
  expect(resting).not.toContain('bg-primary/10');
  for (const value of groups.flatMap(({ values }) => values)) {
    expect(renderedProp(screen.getByText(value), 'numberOfLines', { skipHost: true })).toBe(1);
  }
  press('S');
  expect(classesOf(screen.getByTestId('variation-option-S'))).toEqual(expect.arrayContaining(['bg-selected', 'border-selected']));
  expect(classesOf(screen.getByText('S'))).toEqual(expect.arrayContaining(['text-selected-foreground', 'text-base']));
  press('M');
  const blue = screen.getByTestId('variation-option-Blue');
  expect(classesOf(blue)).toContain('opacity-45');
  expect(blue.getAttribute('aria-disabled')).toBe('true');
});

it('says "Variant not available" for complete picks no variant matches', () => {
  // Disabled values keep every pick reachable, so a no-match comes from the variants changing under the picks
  // (a resync drops S-Red while it is picked).
  const onAdd = vi.fn();
  const { rerender } = render(<VariationPicker title="Tee" groups={groups} variants={tee} currency="EUR" onAdd={onAdd} />);
  press('S');
  press('Red');
  expect(screen.queryByTestId('variation-popover-unavailable')).toBeNull();
  rerender(<VariationPicker title="Tee" groups={groups} variants={[sBlue, mRed, lAny]} currency="EUR" onAdd={onAdd} />);
  expect(screen.getByTestId('variation-popover-unavailable').textContent).toBe('Variant not available');
  expect(screen.queryByTestId('variation-popover-add-to-cart')).toBeNull();
  expect(onAdd).not.toHaveBeenCalled();
});

it('a group whose values are long renders a Select with its placeholder, not chips', () => {
  const material = { name: 'Material', values: ['Organic cotton', 'Recycled polyester'] };
  const cotton = variant('cotton', { Material: 'Organic cotton' }, 2000);
  const onAdd = mount({ groups: [material], variants: [cotton, variant('poly', { Material: 'Recycled polyester' }, 1800)] });
  expect(screen.queryByTestId('variation-option-Organic cotton')).toBeNull();
  const trigger = screen.getByTestId('variation-select-Material');
  expect(trigger.textContent).toBe('Select an option');
  fireEvent.click(trigger);
  fireEvent.click(screen.getByRole('option', { name: 'Organic cotton' }));
  fireEvent.click(addButton());
  expect(onAdd).toHaveBeenCalledExactlyOnceWith(cotton, {});
});

it('switches to a Select when the values join to exactly 15 characters, and keeps chips at 14', () => {
  const fifteen = { name: 'Fit', values: ['Extra', 'Large', 'Small'] };
  mount({ groups: [fifteen], variants: fifteen.values.map((value) => variant(value, { Fit: value }, 1000)) });
  expect(screen.getByTestId('variation-select-Fit')).toBeTruthy();
  expect(screen.queryByTestId('variation-option-Extra')).toBeNull();
  cleanup();
  const fourteen = { name: 'Fit', values: ['Extra', 'Large', 'Tiny'] };
  mount({ groups: [fourteen], variants: fourteen.values.map((value) => variant(value, { Fit: value }, 1000)) });
  expect(screen.getByTestId('variation-option-Extra')).toBeTruthy();
  expect(screen.queryByTestId('variation-select-Fit')).toBeNull();
});

it('preventOverselling disables Add for an out-of-stock match', () => {
  const onAdd = mount({ preventOverselling: true });
  press('M');
  press('Red');
  expect(addButton().getAttribute('aria-disabled')).toBe('true');
  fireEvent.click(addButton());
  expect(onAdd).not.toHaveBeenCalled();
});

it("passes the picked colour as the Any variant's anyPicks", () => {
  const onAdd = mount();
  press('L');
  press('Blue');
  expect(screen.getByTestId('variation-popover-stock-badge').textContent).toBe('In Stock (4)');
  fireEvent.click(addButton());
  expect(onAdd).toHaveBeenCalledExactlyOnceWith(lAny, { Colour: 'Blue' });
});

it("(VS8) an auto-picked value reaches the Any variant's anyPicks without a press", () => {
  const onAdd = mount({
    groups: [{ name: 'Size', values: ['L'] }, { name: 'Colour', values: ['Blue'] }],
    variants: [lAny],
  });
  fireEvent.click(addButton());
  expect(onAdd).toHaveBeenCalledExactlyOnceWith(lAny, { Colour: 'Blue' });
});

it('disables Add while the onAdd promise is pending', async () => {
  let settle: () => void = () => undefined;
  const onAdd = mount({ onAdd: () => new Promise<void>((resolve) => { settle = resolve; }) });
  press('S');
  press('Red');
  fireEvent.click(addButton());
  expect(addButton().getAttribute('aria-disabled')).toBe('true');
  fireEvent.click(addButton());
  expect(onAdd).toHaveBeenCalledTimes(1);
  await act(async () => { settle(); });
  expect(addButton().getAttribute('aria-disabled')).not.toBe('true');
});
