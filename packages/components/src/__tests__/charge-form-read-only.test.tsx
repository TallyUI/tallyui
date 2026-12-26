import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PortalHost } from '@tallyui/primitives';
import { ChargeForm, type ChargeFormProps } from '../sale/charge-form';
import { renderedClasses } from './fiber';

const dimensions = { width: 1280, height: 800, scale: 1, fontScale: 1 };
vi.mock('react-native', async (importOriginal) => ({
  ...await importOriginal<typeof import('react-native')>(),
  useWindowDimensions: () => dimensions,
}));
afterEach(cleanup);

const taxes = { lineTax: { none: true, classes: true }, taxClasses: [{ id: 'reduced', label: 'Reduced' }, { id: 'zero', label: 'Zero' }], pricesIncludeTax: false };
const bag = { name: 'Bag', amountMinor: 500 };
const taxed = { ...bag, taxStatus: 'none' as const, taxClass: 'reduced', amountIncludesTax: true };

const mount = (props: Partial<ChargeFormProps>) => {
  const onApply = vi.fn().mockReturnValue(null);
  render(<><ChargeForm currency="EUR" kind="fee" onApply={onApply} onClose={() => {}} {...props} /><PortalHost /></>);
  return onApply;
};
const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const input = (name: string, value: string) => fireEvent.change(screen.getByRole('textbox', { name }), { target: { value } });
const amount = () => screen.getByRole<HTMLInputElement>('textbox', { name: 'Amount' });
const toggle = (name: string) => screen.getByRole('switch', { name });
const disabled = (node: Element) => node.getAttribute('aria-disabled') === 'true' || (node as HTMLButtonElement).disabled === true;
/** Renames the fee, saves, and gives the one argument `onApply` got. */
const rename = (onApply: ReturnType<typeof mount>, field = 'Fee Name', submit = 'Save') => {
  input(field, 'Tote');
  click(submit);
  expect(onApply).toHaveBeenCalledTimes(1);
  return onApply.mock.calls[0][0];
};
/** Presses every inline tax control: both switches, by click and Space, and each class button. */
const pressTaxes = () => {
  for (const name of ['Amount Includes Tax', 'No tax']) {
    fireEvent.click(toggle(name));
    fireEvent.keyDown(toggle(name), { key: ' ' });
  }
  for (const name of ['No class', 'Reduced', 'Zero']) click(name);
};
const plain = { kind: 'fee', name: 'Tote', amountMinor: 500, taxStatus: undefined, taxClass: undefined };
const kept = { kind: 'fee', name: 'Tote', amountMinor: 500, taxStatus: 'none', taxClass: 'reduced', amountIncludesTax: true };

describe('ChargeForm amountReadOnly', () => {
  it.each(['inline', 'dialog'] as const)('F1: %s renames a fee and keeps its amount in a dimmed, read-only field', (layout) => {
    const onApply = mount({ layout, initial: bag, amountReadOnly: true });
    expect(amount().readOnly).toBe(true);
    let node: Element | null = amount();
    while (node && !renderedClasses(node).includes('opacity-50')) node = node.parentElement;
    expect(node?.contains(screen.getByRole('textbox', { name: 'Fee Name' }))).toBe(false);
    expect(rename(onApply)).toStrictEqual(plain);
  });

  it('F2: a percent fee keeps its percent, and its unit cannot be switched', () => {
    const onApply = mount({ allowPercent: true, initial: { ...bag, percent: 7.5 }, amountReadOnly: true });
    for (const unit of ['amount', 'percent']) expect(disabled(screen.getByTestId(`charge-form-unit-${unit}`))).toBe(true);
    fireEvent.click(screen.getByTestId('charge-form-unit-amount'));
    expect(screen.getByTestId('charge-form-unit-percent').getAttribute('aria-pressed')).toBe('true');
    expect(amount().value).toBe('7.5');
    expect(rename(onApply)).toStrictEqual({ ...plain, percent: 7.5 });
  });

  it.each([['F3', -250], ['F4', 0]])('%s: a stored amount of %i is applied unchecked', (_row, amountMinor) => {
    const onApply = mount({ initial: { ...bag, amountMinor }, amountReadOnly: true });
    expect(rename(onApply)).toStrictEqual({ ...plain, amountMinor });
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('F5: without amountReadOnly a negative amount is refused', () => {
    const onApply = mount({ initial: { ...bag, amountMinor: -250 } });
    click('Save');
    expect(screen.getByRole('alert')).toBeTruthy();
    expect(onApply).not.toHaveBeenCalled();
  });

  it('F6: an add ignores amountReadOnly', () => {
    const onApply = mount({ amountReadOnly: true });
    expect(amount().readOnly).toBe(false);
    input('Amount', '3');
    expect(rename(onApply, 'Fee Name', 'Add to Cart')).toStrictEqual({ ...plain, amountMinor: 300 });
  });

  it('F7: a shipping line changes title and method, not amount', () => {
    const onApply = mount({ kind: 'shipping', initial: { ...bag, methodId: 'post' }, amountReadOnly: true,
      shippingMethods: [{ id: 'post', label: 'Post' }, { id: 'courier', label: 'Courier' }] });
    fireEvent.click(screen.getByTestId('charge-form-method'));
    fireEvent.click(screen.getByTestId('charge-form-method-courier'));
    expect(rename(onApply, 'Shipping Method Title')).toStrictEqual({ ...plain, kind: 'shipping', methodId: 'courier' });
  });

  it('F8: a percent fee keeps its percent without allowPercent', () => {
    expect(rename(mount({ initial: { ...bag, percent: 7.5 }, amountReadOnly: true }))).toStrictEqual({ ...plain, percent: 7.5 });
  });
});

describe('ChargeForm taxReadOnly', () => {
  it('T1: every tax control pressed, the three tax values stay', () => {
    const onApply = mount({ ...taxes, initial: taxed, taxReadOnly: true });
    pressTaxes();
    expect(rename(onApply)).toStrictEqual(kept);
  });

  it.each(['Amount Includes Tax', 'No tax'])('T2: Space on %s changes nothing', (name) => {
    const onApply = mount({ ...taxes, initial: taxed, taxReadOnly: true });
    expect(disabled(toggle(name))).toBe(true);
    expect(renderedClasses(toggle(name))).toContain('opacity-50');
    // The handler prevents the default when it acts, so `true` is the guard itself.
    expect(fireEvent.keyDown(toggle(name), { key: ' ' })).toBe(true);
    expect(toggle(name).getAttribute('aria-checked')).toBe('true');
    expect(rename(onApply)).toStrictEqual(kept);
  });

  it('T3: the dialog Tax select stays closed and its switch stays on', () => {
    const onApply = mount({ ...taxes, layout: 'dialog', initial: taxed, taxReadOnly: true });
    const select = screen.getByTestId('charge-form-tax');
    expect(renderedClasses(select)).toContain('opacity-50');
    fireEvent.click(select);
    for (const key of ['Enter', ' ', 'ArrowDown']) fireEvent.keyDown(select, { key });
    expect(screen.queryByTestId('charge-form-tax-not-taxable')).toBeNull();
    fireEvent.click(toggle('Amount Includes Tax'));
    fireEvent.keyDown(toggle('Amount Includes Tax'), { key: ' ' });
    expect(toggle('Amount Includes Tax').getAttribute('aria-checked')).toBe('true');
    expect(rename(onApply)).toStrictEqual(kept);
  });

  it('T4: the tax class buttons are disabled and keep the class', () => {
    const onApply = mount({ ...taxes, initial: taxed, taxReadOnly: true });
    click('Zero');
    expect(rename(onApply).taxClass).toBe('reduced');
    for (const name of ['No class', 'Reduced', 'Zero']) {
      expect(disabled(screen.getByRole('button', { name }))).toBe(true);
      expect(screen.getByRole('button', { name }).getAttribute('aria-pressed')).toBe(String(name === 'Reduced'));
    }
  });

  it('T5: a fee without tax values gets none', () => {
    const onApply = mount({ ...taxes, initial: bag, taxReadOnly: true });
    pressTaxes();
    expect(rename(onApply)).toStrictEqual(plain);
  });

  it.each([['T6', 'fee', 'Fee Name'], ['T7', 'shipping', 'Shipping Method Title'], ['T7', 'custom', 'Name']] as const)(
    '%s: an added %s is taxable, without class or flag', (_row, kind, field) => {
      const onApply = mount({ ...taxes, kind, pricesIncludeTax: true, taxReadOnly: true });
      for (const control of [...screen.getAllByRole('switch'), ...['No class', 'Reduced', 'Zero'].map((name) => screen.getByRole('button', { name }))]) {
        expect(disabled(control)).toBe(true);
        fireEvent.click(control);
      }
      input('Amount', '5');
      expect(rename(onApply, field, 'Add to Cart')).toStrictEqual({ ...plain, kind });
    });

  it('T8: the amount can still change', () => {
    const onApply = mount({ ...taxes, initial: taxed, taxReadOnly: true });
    input('Amount', '6');
    expect(rename(onApply)).toStrictEqual({ ...kept, amountMinor: 600 });
  });

  it('T9: with amountReadOnly alone, the includes-tax switch still works', () => {
    const onApply = mount({ ...taxes, initial: bag, amountReadOnly: true });
    fireEvent.click(toggle('Amount Includes Tax'));
    expect(rename(onApply)).toStrictEqual({ ...plain, amountIncludesTax: true });
  });

  it.each([true, false])('T10: both read-only, only the name changes (allowPercent %s)', (allowPercent) => {
    const both = { ...taxes, allowPercent, amountReadOnly: true, taxReadOnly: true };
    expect(rename(mount({ ...both, initial: taxed }))).toStrictEqual(kept);
    cleanup();
    const { amountIncludesTax: _flag, ...percentKept } = { ...kept, percent: 7.5 };
    expect(rename(mount({ ...both, initial: { ...taxed, percent: 7.5 } }))).toStrictEqual(percentKept);
  });
});

it('N1: without the props every control works and the arguments are as before', () => {
  const live = () => {
    expect(amount().readOnly).toBe(false);
    for (const control of [...screen.getAllByRole('switch'), ...screen.getAllByRole('button')]) expect(disabled(control)).toBe(false);
  };
  const fee = mount({ ...taxes, allowPercent: true, initial: taxed });
  live();
  expect(rename(fee)).toStrictEqual(kept);
  cleanup();
  const shipping = mount({ ...taxes, kind: 'shipping', initial: bag });
  live();
  fireEvent.click(toggle('Amount Includes Tax'));
  expect(rename(shipping, 'Shipping Method Title')).toStrictEqual({ ...plain, kind: 'shipping', amountIncludesTax: true });
  cleanup();
  const add = mount({ ...taxes, allowPercent: true });
  live();
  fireEvent.click(toggle('No tax'));
  click('Zero');
  input('Amount', '5');
  expect(rename(add, 'Fee Name', 'Add to Cart')).toStrictEqual({ ...plain, taxStatus: 'none', taxClass: 'zero' });
});
