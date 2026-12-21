import type { ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, renderHook, screen, within } from '@testing-library/react';
import { MoneyFormatProvider, moneyFromDecimalString, useFormatMoney } from '@tallyui/core';
import { PortalHost } from '@tallyui/primitives';
import { COUPONS_NEED_CONNECTION, DISCOUNTS_UNSUPPORTED, type AppliedDiscount, type CouponRefusal } from '@tallyui/pos';
import { I18nProvider } from '../i18n';
import { DiscountChips, DiscountForm, discountLabel, parseDiscount, type DiscountCoupon } from '../sale/discount-form';
import { ownClassName, renderedClassName, renderedClasses } from './fiber';

const innerHeight = window.innerHeight;
function setInnerHeight(value: number) {
  Object.defineProperty(window, 'innerHeight', { configurable: true, writable: true, value });
}

const dimensions = { width: 1280, height: 800, scale: 1, fontScale: 1 };
vi.mock('react-native', async (importOriginal) => ({
  ...await importOriginal<typeof import('react-native')>(),
  useWindowDimensions: () => dimensions,
}));

beforeEach(() => {
  Object.assign(dimensions, { width: 1280, height: 800 });
  setInnerHeight(800);
});
afterEach(() => cleanup());
afterEach(() => setInnerHeight(innerHeight));

// react-native-web 0.21 drops accessibilityHint from the DOM, so the real IconButton renders through a wrapper that
// records the props it was given, by testID.
const iconButtonProps = vi.hoisted(() => new Map<string, Record<string, unknown>>());
vi.mock('../ui/icon-button', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../ui/icon-button')>();
  const { createElement } = await import('react');
  return { ...actual, IconButton: (props: Record<string, unknown>) => {
    iconButtonProps.set(String(props.testID), props);
    return createElement(actual.IconButton, props);
  } };
});

const classes = (node: Element) => (renderedClassName(node) ?? '').split(' ');

describe('parseDiscount', () => {
  it.each([
    ['0.125', 'KWD', { type: 'fixed', value: 125 }],
    ['0.125', 'EUR', 'Use at most 2 decimal places.'],
    ['5', 'JPY', { type: 'fixed', value: 5 }],
  ] as const)('parses fixed %s in %s', (text, currency, expected) => {
    expect(parseDiscount('fixed', text, currency)).toEqual(expected);
  });

  it.each([
    ['12.5', { type: 'percentage', value: 12.5 }],
    ['12.555', 'Use at most 2 decimal places.'],
  ] as const)('parses percentage %s with at most 2 decimals', (text, expected) => {
    expect(parseDiscount('percentage', text, 'KWD')).toEqual(expected);
  });
});

describe('discountLabel', () => {
  it('uses the supplied formatter for a fixed discount', () => {
    const discount: AppliedDiscount = { id: 'd1', type: 'fixed', value: 2000, amountMinor: 1250 };
    expect(discountLabel(discount, 'EUR', () => 'X')).toBe('X');
  });

  it('shows amountMinor (the #129 caps), not the requested amount', () => {
    // A fixed discount clamped by the discount engine: value (requested) is 2000, amountMinor (actual) is 1250.
    const discount: AppliedDiscount = { id: 'd1', type: 'fixed', value: 2000, amountMinor: 1250 };
    expect(discountLabel(discount, 'EUR')).toBe('€12.50');
  });

  it('shows a percentage discount by its value, which is never capped', () => {
    const discount: AppliedDiscount = { id: 'd1', type: 'percentage', value: 10, amountMinor: 250 };
    expect(discountLabel(discount, 'EUR')).toBe('10%');
  });
});

describe('DiscountForm', () => {
  it('(L1) only the inline body supplies its own side padding', () => {
    const props = { currency: 'EUR', onApply: vi.fn(), onClose: vi.fn() };
    const dialog = render(<DiscountForm layout="dialog" {...props} />);
    expect(classes(screen.getByTestId('discount-form'))).toContain('flex-1');
    expect(classes(screen.getByTestId('discount-form'))).not.toContain('px-3');
    dialog.unmount();
    render(<DiscountForm {...props} />);
    expect(classes(screen.getByTestId('discount-form'))).toContain('px-3');
  });

  it('(K4) only the dialog has an Amount key column and a card-colored field', () => {
    const props = { currency: 'EUR', onApply: vi.fn(), onClose: vi.fn() };
    const dialog = render(<DiscountForm layout="dialog" {...props} />);
    const amountKey = () => screen.getAllByText('Amount').find(node => !node.closest('button, [role="button"]'));
    expect(classes(amountKey()!.parentElement!)).toEqual(expect.arrayContaining(['w-32', 'shrink-0']));
    expect(classes(screen.getByTestId('discount-amount-input'))).toContain('bg-card');
    dialog.unmount();
    render(<DiscountForm {...props} />);
    expect(amountKey()).toBeUndefined();
    expect(classes(screen.getByRole('textbox'))).toContain('bg-background');
  });

  it("NK2: the dialog Amount and Coupon keys use v2's muted 13 px property key style", () => {
    render(<><DiscountForm layout="dialog" currency="EUR" onApply={vi.fn()} onClose={vi.fn()} onApplyCoupon={vi.fn()} /><PortalHost /></>);
    for (const name of ['Amount', 'Coupon']) {
      if (name === 'Coupon') fireEvent.click(screen.getByTestId('add-discount-kind-coupon'));
      const key = screen.getAllByText(name).find(node => classes(node.parentElement!).includes('w-32'));
      const ink = classes(key!);
      expect(ink).toEqual(expect.arrayContaining(['text-sm', 'text-muted-foreground']));
      expect(ink).not.toContain('text-base');
      expect(ink).not.toContain('text-foreground');
    }
  });

  it("DP1: on a phone the dialog's keys stack above their fields", () => {
    Object.assign(dimensions, { width: 390, height: 844 });
    setInnerHeight(844);
    render(<DiscountForm layout="dialog" currency="EUR" onApply={vi.fn()} onClose={vi.fn()} onApplyCoupon={vi.fn()} />);
    const amount = screen.getByTestId('discount-row-amount');
    expect(ownClassName(amount).split(/\s+/)).not.toContain('flex-row');
    expect(ownClassName(amount).split(/\s+/)).toContain('gap-2');
    expect(ownClassName(amount.firstElementChild!).split(/\s+/)).not.toContain('w-32');
    const value = ownClassName(amount.children[1]).split(/\s+/);
    expect(value).toEqual(expect.arrayContaining(['flex-row', 'items-center', 'gap-2']));
    expect(value).not.toContain('gap-3');
    const line = within(amount).getByTestId('discount-percent-switch').parentElement!;
    expect(ownClassName(line).split(/\s+/)).toContain('flex-row');
    expect(line.contains(screen.getByTestId('discount-amount-input'))).toBe(true);

    fireEvent.click(screen.getByTestId('add-discount-kind-coupon'));
    const coupon = screen.getByTestId('discount-row-coupon');
    expect(ownClassName(coupon).split(/\s+/)).not.toContain('flex-row');
    expect(ownClassName(coupon.firstElementChild!).split(/\s+/)).not.toContain('w-32');
    expect(within(coupon).getByTestId('add-coupon-combobox')).toBeTruthy();
  });

  it('DP2: off a phone the keys keep their 128 px column', () => {
    render(<DiscountForm layout="dialog" currency="EUR" onApply={vi.fn()} onClose={vi.fn()} onApplyCoupon={vi.fn()} />);
    const amount = screen.getByTestId('discount-row-amount');
    const value = ownClassName(amount.children[1]).split(/\s+/);
    expect(value).toEqual(expect.arrayContaining(['flex-row', 'items-center', 'gap-2', 'flex-1', 'min-w-0']));
    expect(value).not.toContain('gap-3');
    for (const name of ['amount', 'coupon']) {
      if (name === 'coupon') fireEvent.click(screen.getByTestId('add-discount-kind-coupon'));
      const row = screen.getByTestId(`discount-row-${name}`);
      expect(ownClassName(row).split(/\s+/)).toEqual(expect.arrayContaining(['flex-row', 'gap-3']));
      expect(ownClassName(row.firstElementChild!).split(/\s+/)).toEqual(expect.arrayContaining(['w-32', 'shrink-0']));
    }
  });

  it('(DR2) the amount input node survives a height change across 480', () => {
    const props = { onApply: vi.fn(), onClose: vi.fn() };
    const tree = () => <DiscountForm layout="dialog" currency="EUR" {...props} />;
    const { rerender } = render(tree());
    const input = screen.getByTestId('discount-amount-input');
    act(() => input.focus());
    expect(document.activeElement).toBe(input);

    dimensions.height = 390;
    setInnerHeight(390);
    rerender(tree());
    expect(screen.getByTestId('discount-amount-input')).toBe(input);
    expect(document.activeElement).toBe(input);
  });

  it('applying a valid entry calls onApply and closes the form', () => {
    const onApply = vi.fn().mockReturnValue(null);
    const onClose = vi.fn();
    render(<DiscountForm title="Discount on Shirt" currency="EUR" onApply={onApply} onClose={onClose} />);
    fireEvent.change(screen.getByRole('textbox', { name: 'Discount value' }), { target: { value: '10' } });
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
    expect(onApply).toHaveBeenCalledWith({ type: 'percentage', value: 10 });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("a refusal string from onApply shows inline, and the form stays open", () => {
    const onApply = vi.fn().mockReturnValue('The discount is more than the line');
    const onClose = vi.fn();
    render(<DiscountForm title="Discount on Shirt" currency="EUR" onApply={onApply} onClose={onClose} />);
    fireEvent.click(screen.getByRole('button', { name: 'Amount' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Discount value' }), { target: { value: '50' } });
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
    expect(screen.getByRole('alert').textContent).toBe('The discount is more than the line');
    expect(onClose).not.toHaveBeenCalled();
  });

  it('a mapped pos refusal from onApply shows through its catalogue key (French)', () => {
    const fr = { fr: { 'pos_sale.discounts_unsupported': 'Ce magasin n’accepte pas les remises.' } };
    const onClose = vi.fn();
    render(<I18nProvider locale="fr" resources={fr}>
      <DiscountForm title="Discount on Shirt" currency="EUR" onApply={() => DISCOUNTS_UNSUPPORTED} onClose={onClose} />
    </I18nProvider>);
    fireEvent.change(screen.getByRole('textbox', { name: 'Discount value' }), { target: { value: '10' } });
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
    expect(screen.getByRole('alert').textContent).toBe('Ce magasin n’accepte pas les remises.');
    expect(onClose).not.toHaveBeenCalled();
  });

  it('bad input shows the parse error and never calls onApply', () => {
    const onApply = vi.fn();
    render(<DiscountForm title="Order discount" currency="EUR" onApply={onApply} onClose={vi.fn()} />);
    fireEvent.change(screen.getByRole('textbox', { name: 'Discount value' }), { target: { value: '120' } });
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
    expect(screen.getByRole('alert').textContent).toBe('A percentage can be at most 100.');
    expect(onApply).not.toHaveBeenCalled();
  });

  it('TOGGLE-ARIA-PRESSED: dialog discount switches from Amount to Percent', () => {
    render(<DiscountForm layout="dialog" currency="EUR" onApply={vi.fn()} onClose={vi.fn()} />);
    const group = within(screen.getByTestId('discount-percent-switch'));
    const amount = group.getByRole('button', { name: 'Amount' });
    const percent = group.getByRole('button', { name: 'Percent' });
    expect(amount.getAttribute('aria-pressed')).toBe('true');
    expect(percent.getAttribute('aria-pressed')).toBe('false');
    expect(amount.getAttribute('aria-selected')).toBeNull();
    expect(percent.getAttribute('aria-selected')).toBeNull();
    fireEvent.click(percent);
    expect(amount.getAttribute('aria-pressed')).toBe('false');
    expect(percent.getAttribute('aria-pressed')).toBe('true');
    expect(amount.getAttribute('aria-selected')).toBeNull();
    expect(percent.getAttribute('aria-selected')).toBeNull();
  });

  it('dialog layout: no heading and no group name, the field before Percent/Amount, starts at Amount', () => {
    render(<DiscountForm layout="dialog" title="Order discount" currency="EUR" onApply={vi.fn()} onClose={vi.fn()} />);
    expect(screen.queryByText('Order discount')).toBeNull();
    expect(screen.queryByRole('group', { name: 'Order discount' })).toBeNull();
    expect(screen.getByTestId('discount-form').getAttribute('aria-label')).toBeNull();
    const order = screen.getByTestId('discount-amount-input').compareDocumentPosition(screen.getByTestId('discount-percent-switch'));
    expect(order & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Amount' }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByRole('button', { name: 'Amount' }).getAttribute('aria-selected')).toBeNull();
  });

  it('D-U2: the dialog unit toggle is one joined box, symbol and %, the selected half tinted; the field is right-aligned with a zero placeholder', () => {
    render(<DiscountForm layout="dialog" currency="EUR" onApply={vi.fn()} onClose={vi.fn()} />);
    const group = screen.getByTestId('discount-percent-switch');
    expect(group.getAttribute('role')).toBe('group');
    expect(renderedClasses(group)).toEqual(expect.arrayContaining(['w-28', 'border', 'overflow-hidden', 'min-h-11', 'rounded-md']));
    const amount = within(group).getByRole('button', { name: 'Amount' });
    const percent = within(group).getByRole('button', { name: 'Percent' });
    const amountLabel = within(amount).getByText('€');
    const percentLabel = within(percent).getByText('%');
    expect(amount.compareDocumentPosition(percent) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(ownClassName(percent).split(/\s+/)).toContain('border-l');
    expect(ownClassName(amount).split(/\s+/)).not.toContain('border-l');
    const expectSelected = (selected: HTMLElement, other: HTMLElement) => {
      expect(ownClassName(selected).split(/\s+/)).toContain('bg-selected');
      expect(renderedClasses(selected === amount ? amountLabel : percentLabel)).toContain('text-selected-foreground');
      expect(selected.getAttribute('aria-pressed')).toBe('true');
      expect(selected.getAttribute('aria-selected')).toBeNull();
      expect(ownClassName(other).split(/\s+/)).not.toContain('bg-selected');
      expect(ownClassName(other).split(/\s+/)).not.toContain('bg-primary');
      expect(renderedClasses(other === amount ? amountLabel : percentLabel)).toContain('text-muted-foreground');
      expect(other.getAttribute('aria-pressed')).toBe('false');
      expect(other.getAttribute('aria-selected')).toBeNull();
    };
    expectSelected(amount, percent);
    const field = screen.getByTestId('discount-amount-input');
    expect(renderedClasses(field)).toContain('text-right');
    expect(field.getAttribute('placeholder')).toBe('0.00');
    fireEvent.click(percent);
    expectSelected(percent, amount);
    expect(field.getAttribute('placeholder')).toBe('0');
  });

  it('TOGGLE-ARIA-PRESSED: inline discount switches from Percent to Amount', () => {
    render(<DiscountForm currency="EUR" onApply={vi.fn()} onClose={vi.fn()} />);
    const percent = screen.getByRole('button', { name: 'Percent' });
    const amount = screen.getByRole('button', { name: 'Amount' });
    expect(percent.getAttribute('aria-pressed')).toBe('true');
    expect(amount.getAttribute('aria-pressed')).toBe('false');
    expect(percent.getAttribute('aria-selected')).toBeNull();
    expect(amount.getAttribute('aria-selected')).toBeNull();
    fireEvent.click(amount);
    expect(percent.getAttribute('aria-pressed')).toBe('false');
    expect(amount.getAttribute('aria-pressed')).toBe('true');
    expect(percent.getAttribute('aria-selected')).toBeNull();
    expect(amount.getAttribute('aria-selected')).toBeNull();
  });

  it('the inline field stays left-aligned and its buttons show Percent and Amount', () => {
    render(<DiscountForm currency="EUR" onApply={vi.fn()} onClose={vi.fn()} />);
    expect(renderedClasses(screen.getByRole('textbox'))).not.toContain('text-right');
    expect(screen.getByRole('button', { name: 'Percent' }).textContent).toBe('Percent');
    expect(screen.getByRole('button', { name: 'Amount' }).textContent).toBe('Amount');
  });

  it('(G1) dialog: neither tab names a group of its own', () => {
    render(<><DiscountForm layout="dialog" title="Order discount" currency="EUR" onApply={vi.fn()} onClose={vi.fn()}
      onApplyCoupon={vi.fn()} coupons={[{ code: 'SAVE10' }]} /><PortalHost /></>);
    expect(screen.queryByRole('group', { name: 'Order discount' })).toBeNull();
    expect(screen.queryByRole('group', { name: 'Discount' })).toBeNull();
    expect(screen.getByTestId('discount-form').getAttribute('aria-label')).toBeNull();
    expect(screen.getByTestId('discount-form').getAttribute('role')).toBeNull();
    fireEvent.click(screen.getByTestId('add-discount-kind-coupon'));
    expect(screen.getByTestId('add-coupon-combobox')).toBeTruthy();
    expect(screen.queryByRole('group', { name: 'Order discount' })).toBeNull();
    expect(screen.queryByRole('group', { name: 'Discount' })).toBeNull();
    expect(screen.getByTestId('discount-form').getAttribute('role')).toBeNull();
    expect(screen.getByTestId('discount-form').getAttribute('aria-label')).toBeNull();
  });

  it('(G2) inline: the group keeps its title as its name and shows it as a heading', () => {
    render(<DiscountForm title="Order discount" currency="EUR" onApply={vi.fn()} onClose={vi.fn()} />);
    expect(screen.getByRole('group', { name: 'Order discount' })).toBeTruthy();
    expect(screen.getByText('Order discount')).toBeTruthy();
    expect(screen.getByTestId('discount-form').getAttribute('role')).toBe('group');
    expect(screen.getByTestId('discount-form').getAttribute('aria-label')).toBe('Order discount');
  });

  it('dialog layout: Add discount applies a fixed entry and closes', () => {
    const onApply = vi.fn().mockReturnValue(null);
    const onClose = vi.fn();
    render(<DiscountForm layout="dialog" currency="EUR" onApply={onApply} onClose={onClose} />);
    fireEvent.change(screen.getByTestId('discount-amount-input'), { target: { value: '5' } });
    fireEvent.click(screen.getByTestId('add-discount-submit'));
    expect(onApply).toHaveBeenCalledWith({ type: 'fixed', value: 500 });
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('button', { name: 'Apply' })).toBeNull();
  });

  it('dialog layout: a refusal shows inline and stays open; Cancel closes', () => {
    const onClose = vi.fn();
    render(<DiscountForm layout="dialog" currency="EUR" onApply={() => 'No discounts'} onClose={onClose} />);
    fireEvent.change(screen.getByTestId('discount-amount-input'), { target: { value: '5' } });
    fireEvent.click(screen.getByTestId('add-discount-submit'));
    expect(screen.getByRole('alert').textContent).toBe('No discounts');
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('no title: the group is labelled Discount and no heading renders', () => {
    render(<DiscountForm currency="EUR" onApply={vi.fn()} onClose={vi.fn()} />);
    expect(screen.getByRole('group', { name: 'Discount' })).toBeTruthy();
    expect(screen.queryByText('Discount')).toBeNull();
    expect(screen.getByTestId('discount-form').getAttribute('aria-label')).toBe('Discount');
  });
});

describe('DiscountForm autoFocus', () => {
  const props = { currency: 'EUR', onApply: vi.fn(), onClose: vi.fn() };

  it('(AF1) dialog layout with autoFocus: the amount field has focus after mount', () => {
    render(<DiscountForm {...props} layout="dialog" autoFocus />);
    expect(document.activeElement).toBe(screen.getByTestId('discount-amount-input'));
  });

  it.each(['dialog', 'inline'] as const)('(AF2) without autoFocus the amount field does not take focus (%s)', (layout) => {
    render(<DiscountForm {...props} layout={layout} />);
    const field = layout === 'dialog' ? screen.getByTestId('discount-amount-input') : screen.getByRole('textbox', { name: 'Discount value' });
    expect(document.activeElement).not.toBe(field);
  });

  it('(AF3) inline layout with autoFocus focuses its field', () => {
    render(<DiscountForm {...props} layout="inline" autoFocus />);
    expect(document.activeElement).toBe(screen.getByRole('textbox', { name: 'Discount value' }));
  });

  it('(AF4) with coupon tabs, returning to Quick discount focuses the field again', () => {
    render(<><DiscountForm {...props} layout="dialog" onApplyCoupon={vi.fn()} autoFocus /><PortalHost /></>);
    fireEvent.click(screen.getByTestId('add-discount-kind-coupon'));
    expect(screen.queryByTestId('discount-amount-input')).toBeNull();
    expect(document.activeElement?.getAttribute('data-testid')).not.toBe('discount-amount-input');
    fireEvent.click(screen.getByTestId('add-discount-kind-quick'));
    expect(document.activeElement).toBe(screen.getByTestId('discount-amount-input'));
  });

  it('(AF5) autoFocus does not steal focus on rerender', () => {
    const tree = () => <><DiscountForm {...props} layout="dialog" autoFocus /><input data-testid="other" /></>;
    const { rerender } = render(tree());
    const other = screen.getByTestId('other');
    other.focus();
    rerender(tree());
    expect(document.activeElement).toBe(other);
  });

  it('(AF6) autoFocus does not take focus back on an internal state change', () => {
    render(<><DiscountForm {...props} autoFocus /><input data-testid="other" /></>);
    const other = screen.getByTestId('other');
    other.focus();
    fireEvent.click(screen.getByRole('button', { name: 'Amount' }));
    expect(screen.getByRole('textbox', { name: 'Discount value' }).getAttribute('placeholder')).toBe('EUR');
    expect(document.activeElement).toBe(other);
  });
});

describe('DiscountForm coupon tab', () => {
  const COUPONS: DiscountCoupon[] = [
    { code: 'SUMMER10', detail: 'Summer sale', amountLabel: '10%' },
    { code: 'FIVEOFF', detail: 'Fixed cart discount', amountLabel: '€5.00' },
    { code: 'VIP', amountLabel: '20%' },
  ];
  const press = (testID: string) => fireEvent.click(screen.getByTestId(testID));
  function renderTabs(onApplyCoupon: (code: string) => Promise<string | null> = vi.fn().mockResolvedValue(null), coupons = COUPONS) {
    const onClose = vi.fn();
    render(<><DiscountForm layout="dialog" currency="EUR" onApply={vi.fn()} onClose={onClose}
      onApplyCoupon={onApplyCoupon} coupons={coupons} /><PortalHost /></>);
    press('add-discount-kind-coupon');
    return onClose;
  }
  const submit = () => screen.getByTestId('add-coupon-submit');
  const pick = (code: string) => { press('add-coupon-combobox'); press(`add-coupon-option-${code}`); };
  const search = (text: string) => fireEvent.change(screen.getByTestId('add-coupon-search-input'), { target: { value: text } });
  const optionCodes = () => screen.queryAllByTestId(/^add-coupon-option-/).map((row) => row.getAttribute('data-testid')!.slice('add-coupon-option-'.length));

  it('(DR1) crossing the phone breakpoint keeps the coupon search input, its focus and the open list', () => {
    const props = { onApply: vi.fn(), onClose: vi.fn(), onApplyCoupon: vi.fn().mockResolvedValue(null), coupons: COUPONS };
    const tree = () => <><DiscountForm layout="dialog" currency="EUR" {...props} /><PortalHost /></>;
    const { rerender } = render(tree());
    press('add-discount-kind-coupon');
    press('add-coupon-combobox');
    const input = screen.getByTestId('add-coupon-search-input');
    act(() => input.focus());
    expect(document.activeElement).toBe(input);

    for (const size of [{ width: 390, height: 844 }, { width: 1280, height: 800 }]) {
      Object.assign(dimensions, size);
      setInnerHeight(size.height);
      rerender(tree());
      expect(screen.getByTestId('add-coupon-search-input')).toBe(input);
      expect(document.activeElement).toBe(input);
      const comboboxes = screen.getAllByRole('combobox', { hidden: true });
      expect(comboboxes).toHaveLength(1);
      expect(comboboxes[0].getAttribute('aria-expanded')).toBe('true');
      expect(screen.getByRole('listbox')).toBeTruthy();
      expect(screen.getByTestId('add-coupon-option-SUMMER10')).toBeTruthy();
    }
  });

  it('CT1: shows and applies a trimmed typed code, then closes on success', async () => {
    const onApplyCoupon = vi.fn().mockResolvedValue(null);
    const onClose = renderTabs(onApplyCoupon);
    press('add-coupon-combobox');
    search(' SAVE10 ');
    expect(screen.getByTestId('add-coupon-combobox').textContent).toBe('SAVE10');
    expect(submit().getAttribute('aria-disabled')).toBeNull();
    await act(async () => { fireEvent.click(submit()); });
    expect(onApplyCoupon).toHaveBeenCalledExactlyOnceWith('SAVE10');
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('CT2: a case-insensitive match sends the listed spelling', async () => {
    const onApplyCoupon = vi.fn().mockResolvedValue(null);
    renderTabs(onApplyCoupon);
    press('add-coupon-combobox');
    search('summer10');
    await act(async () => { fireEvent.click(submit()); });
    expect(onApplyCoupon).toHaveBeenCalledExactlyOnceWith('SUMMER10');
  });

  it('CT3: a refused typed code shows the refusal and leaves Apply enabled', async () => {
    const refusal = 'Coupon "SAVE10" does not exist.';
    const onClose = renderTabs(vi.fn().mockResolvedValue(refusal));
    press('add-coupon-combobox');
    search('SAVE10');
    await act(async () => { fireEvent.click(submit()); });
    expect(screen.getByRole('alert').textContent).toBe(refusal);
    expect(onClose).not.toHaveBeenCalled();
    expect(submit().getAttribute('aria-disabled')).toBeNull();
  });

  it('CT3b: a mapped pos refusal shows through its catalogue key (French)', async () => {
    const fr = { fr: { 'pos_sale.coupons_need_connection': 'Les coupons ont besoin d’une connexion au magasin.' } };
    const onClose = vi.fn();
    render(<I18nProvider locale="fr" resources={fr}>
      <DiscountForm layout="dialog" currency="EUR" onApply={vi.fn()} onClose={onClose}
        onApplyCoupon={vi.fn().mockResolvedValue(COUPONS_NEED_CONNECTION)} coupons={COUPONS} /><PortalHost />
    </I18nProvider>);
    press('add-discount-kind-coupon');
    press('add-coupon-combobox');
    search('SAVE10');
    await act(async () => { fireEvent.click(submit()); });
    expect(screen.getByRole('alert').textContent).toBe('Les coupons ont besoin d’une connexion au magasin.');
    expect(onClose).not.toHaveBeenCalled();
  });

  it('CT4: typing after a pick sends the typed code', async () => {
    const onApplyCoupon = vi.fn().mockResolvedValue(null);
    renderTabs(onApplyCoupon);
    pick('VIP');
    press('add-coupon-combobox');
    search('NEW5');
    await act(async () => { fireEvent.click(submit()); });
    expect(onApplyCoupon).toHaveBeenCalledExactlyOnceWith('NEW5');
  });

  it('CT5: whitespace alone leaves Apply disabled and sends nothing', async () => {
    const onApplyCoupon = vi.fn().mockResolvedValue(null);
    renderTabs(onApplyCoupon);
    press('add-coupon-combobox');
    search('   ');
    expect(submit().getAttribute('aria-disabled')).toBe('true');
    await act(async () => { fireEvent.click(submit()); });
    expect(onApplyCoupon).not.toHaveBeenCalled();
  });

  it.each([{}, { coupons: [] }])('CT6: the Coupon tab accepts a typed code with props %j', async (props) => {
    const onApplyCoupon = vi.fn().mockResolvedValue(null);
    render(<><DiscountForm layout="dialog" currency="EUR" onApply={vi.fn()} onClose={vi.fn()}
      onApplyCoupon={onApplyCoupon} {...props} /><PortalHost /></>);
    expect(screen.getByTestId('add-discount-kind-coupon')).toBeTruthy();
    press('add-discount-kind-coupon');
    press('add-coupon-combobox');
    search('SAVE10');
    await act(async () => { fireEvent.click(submit()); });
    expect(onApplyCoupon).toHaveBeenCalledExactlyOnceWith('SAVE10');
  });

  it('CT7: picking a coupon after searching keeps it selected for Apply', async () => {
    const onApplyCoupon = vi.fn().mockResolvedValue(null);
    renderTabs(onApplyCoupon);
    press('add-coupon-combobox');
    search('vi');
    press('add-coupon-option-VIP');
    expect(screen.getByTestId('add-coupon-combobox').textContent).toBe('VIP');
    expect(submit().getAttribute('aria-disabled')).toBeNull();
    await act(async () => { fireEvent.click(submit()); });
    expect(onApplyCoupon).toHaveBeenCalledExactlyOnceWith('VIP');
  });

  it('CT8: typing and erasing a code clears the previous pick', async () => {
    const onApplyCoupon = vi.fn().mockResolvedValue(null);
    renderTabs(onApplyCoupon);
    pick('VIP');
    press('add-coupon-combobox');
    search('x');
    search('');
    expect(screen.getByTestId('add-coupon-combobox').textContent).toBe('Select coupon...');
    expect(submit().getAttribute('aria-disabled')).toBe('true');
    await act(async () => { fireEvent.click(submit()); });
    expect(onApplyCoupon).not.toHaveBeenCalled();
  });

  it('CT9: typing unselects the previously picked row', () => {
    renderTabs();
    pick('VIP');
    press('add-coupon-combobox');
    search('v');
    expect(screen.getByTestId('add-coupon-option-VIP').getAttribute('aria-selected')).not.toBe('true');
  });

  it('CT10: reopening the picker shows only the picked row as selected', () => {
    renderTabs();
    pick('VIP');
    press('add-coupon-combobox');
    expect(screen.getByTestId('add-coupon-option-VIP').getAttribute('aria-selected')).toBe('true');
    expect(screen.getByTestId('add-coupon-option-SUMMER10').getAttribute('aria-selected')).not.toBe('true');
  });

  it('CT11: picking another coupon after typing shows and applies the new pick', async () => {
    const onApplyCoupon = vi.fn().mockResolvedValue(null);
    renderTabs(onApplyCoupon);
    pick('VIP');
    press('add-coupon-combobox');
    search('su');
    press('add-coupon-option-SUMMER10');
    expect(screen.getByTestId('add-coupon-combobox').textContent).toBe('SUMMER10');
    await act(async () => { fireEvent.click(submit()); });
    expect(onApplyCoupon).toHaveBeenCalledExactlyOnceWith('SUMMER10');
  });

  // Enter in the search (RN-web's submitEditing) applies the typed code and closes the list (#1836).
  it('CT12: Enter in the search applies the typed code and closes the list', async () => {
    const onApplyCoupon = vi.fn().mockResolvedValue('refused');
    renderTabs(onApplyCoupon);
    press('add-coupon-combobox');
    search('SAVE10');
    await act(async () => { fireEvent.keyDown(screen.getByTestId('add-coupon-search-input'), { key: 'Enter' }); });
    expect(onApplyCoupon).toHaveBeenCalledExactlyOnceWith('SAVE10');
    expect(screen.queryByTestId('add-coupon-search-input')).toBeNull();
  });

  it('CT13: Enter with an empty search calls nothing', async () => {
    const onApplyCoupon = vi.fn().mockResolvedValue(null);
    renderTabs(onApplyCoupon);
    press('add-coupon-combobox');
    await act(async () => { fireEvent.keyDown(screen.getByTestId('add-coupon-search-input'), { key: 'Enter' }); });
    expect(onApplyCoupon).not.toHaveBeenCalled();
    expect(screen.getByTestId('add-coupon-search-input')).toBeTruthy();
  });

  it('dialog without onApplyCoupon: no Quick discount / Coupon tabs, today\'s body', () => {
    render(<DiscountForm layout="dialog" currency="EUR" onApply={vi.fn()} onClose={vi.fn()} coupons={COUPONS} />);
    expect(screen.queryByTestId('add-discount-kind-quick')).toBeNull();
    expect(screen.queryByTestId('add-discount-kind-coupon')).toBeNull();
    expect(screen.queryByText('Quick discount')).toBeNull();
    expect(screen.getByTestId('discount-amount-input')).toBeTruthy();
    expect(screen.getByTestId('add-discount-submit')).toBeTruthy();
  });

  it('dialog with onApplyCoupon: tabs start on Quick discount; Coupon shows the coupon picker', () => {
    render(<><DiscountForm layout="dialog" currency="EUR" onApply={vi.fn()} onClose={vi.fn()}
      onApplyCoupon={vi.fn()} /><PortalHost /></>);
    expect(screen.getByTestId('add-discount-kind-quick').getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByTestId('add-discount-kind-coupon').getAttribute('aria-pressed')).toBe('false');
    expect(screen.getByText('Quick discount')).toBeTruthy();
    expect(screen.getByTestId('discount-amount-input')).toBeTruthy();
    expect(screen.getByTestId('add-discount-submit')).toBeTruthy();
    expect(screen.queryByTestId('add-coupon-combobox')).toBeNull();
    press('add-discount-kind-coupon');
    expect(screen.getByTestId('add-discount-kind-coupon').getAttribute('aria-pressed')).toBe('true');
    expect(screen.queryByTestId('discount-amount-input')).toBeNull();
    expect(screen.getByTestId('add-coupon-combobox').textContent).toBe('Select coupon...');
    expect(screen.getAllByText('Coupon')).toHaveLength(2); // the tab and the row label
    // coupons defaults to []: the picker opens on the empty state.
    press('add-coupon-combobox');
    expect(screen.getByTestId('add-coupon-search-input').getAttribute('placeholder')).toBe('Search coupons...');
    expect(screen.getByText('No coupons found')).toBeTruthy();
  });

  it('(L2) leaves extra space below the segments', () => {
    renderTabs();
    expect(classes(screen.getByTestId('add-discount-kind-quick').parentElement!)).toContain('mb-4');
  });

  it('(L3) extends both footer rules while keeping their actions inset', () => {
    renderTabs();
    expect(classes(submit().parentElement!)).toEqual(expect.arrayContaining(['-mx-4', 'px-4']));
    press('add-discount-kind-quick');
    expect(classes(screen.getByTestId('add-discount-submit').parentElement!)).toEqual(expect.arrayContaining(['-mx-4', 'px-4']));
  });

  it('(K1) switches Apply from the selected palette to primary when a coupon is picked', () => {
    renderTabs();
    expect(classes(submit())).toContain('bg-selected');
    expect(classes(submit())).not.toContain('bg-primary');
    expect(classes(submit())).not.toContain('opacity-50');
    expect(classes(screen.getByText('Apply'))).toContain('text-selected-foreground');
    pick('SUMMER10');
    expect(classes(submit())).toContain('bg-primary');
    expect(classes(submit())).not.toContain('bg-selected');
    expect(classes(screen.getByText('Apply'))).toContain('text-primary-foreground');
  });

  it('(K3) spaces the Coupon key and picker 12 px apart', () => {
    renderTabs();
    const row = screen.getByTestId('discount-row-coupon');
    expect(within(row).getByText('Coupon')).toBeTruthy();
    expect(classes(row)).toContain('gap-3');
  });

  it('(D1) draws the Quick discount / Coupon tabs as an attached segmented control with the selected fill', () => {
    render(<DiscountForm layout="dialog" currency="EUR" onApply={vi.fn()} onClose={vi.fn()} onApplyCoupon={vi.fn()} />);
    const quick = screen.getByTestId('add-discount-kind-quick');
    const coupon = screen.getByTestId('add-discount-kind-coupon');
    expect(classes(quick.parentElement!)).toEqual(expect.arrayContaining(['rounded-lg', 'border', 'border-border', 'bg-card', 'overflow-hidden']));
    expect(classes(quick)).toEqual(expect.arrayContaining(['flex-1', 'bg-selected']));
    expect(classes(coupon)).toContain('flex-1');
    expect(classes(coupon)).not.toContain('bg-selected');
    expect(classes(screen.getByText('Quick discount'))).toContain('text-selected-foreground');
    expect(classes(screen.getByText('Coupon'))).toContain('text-muted-foreground');
  });

  it('the 44 px coupon trigger is a button that opens the list', () => {
    renderTabs();
    const trigger = screen.getByTestId('add-coupon-combobox');
    expect(classes(trigger)).toContain('h-11');
    expect(classes(trigger)).not.toContain('h-10');
    expect(trigger.getAttribute('role')).toBe('button');
    press('add-coupon-combobox');
    expect(screen.getByTestId('add-coupon-option-SUMMER10')).toBeTruthy();
  });

  it('(R8a) the coupon trigger ends with a chevron hidden from accessibility', () => {
    renderTabs();
    const chevron = screen.getByTestId('add-coupon-chevron');
    expect(screen.getByTestId('add-coupon-combobox').contains(chevron)).toBe(true);
    expect(chevron.getAttribute('aria-hidden')).toBe('true');
  });

  it('(R8b) the segment labels, the Coupon key and the picker placeholder come from the catalogue', () => {
    const marked = { fr: { 'pos_cart.quick_discount': '«Quick»', 'common.coupon': '«Coupon»', 'pos_cart.select_coupon': '«Select»' } };
    render(<I18nProvider locale="fr" resources={marked}>
      <DiscountForm layout="dialog" currency="EUR" onApply={vi.fn()} onClose={vi.fn()} onApplyCoupon={vi.fn()} coupons={COUPONS} /><PortalHost />
    </I18nProvider>);
    expect(screen.getByTestId('add-discount-kind-quick').textContent).toBe('«Quick»');
    expect(screen.getByTestId('add-discount-kind-coupon').textContent).toBe('«Coupon»');
    press('add-discount-kind-coupon');
    // The segment and the row's key column both say «Coupon».
    expect(screen.getAllByText('«Coupon»')).toHaveLength(2);
    expect(screen.getByTestId('add-coupon-combobox').textContent).toBe('«Select»');
  });

  it('(R8c) the footer is bordered on both tabs', () => {
    render(<><DiscountForm layout="dialog" currency="EUR" onApply={vi.fn()} onClose={vi.fn()} onApplyCoupon={vi.fn()} coupons={COUPONS} /><PortalHost /></>);
    expect(classes(screen.getByTestId('add-discount-submit').parentElement!)).toContain('border-t');
    press('add-discount-kind-coupon');
    expect(classes(submit().parentElement!)).toContain('border-t');
  });

  it('Apply is disabled until a coupon is picked', async () => {
    const onApplyCoupon = vi.fn().mockResolvedValue(null);
    renderTabs(onApplyCoupon);
    expect(submit().getAttribute('aria-disabled')).toBe('true');
    await act(async () => { fireEvent.click(submit()); });
    expect(onApplyCoupon).not.toHaveBeenCalled();
    pick('FIVEOFF');
    expect(screen.getByTestId('add-coupon-combobox').textContent).toBe('FIVEOFF');
    expect(submit().getAttribute('aria-disabled')).toBeNull();
  });

  it('picking a coupon and Apply calls onApplyCoupon with its code and closes on null', async () => {
    const onApplyCoupon = vi.fn().mockResolvedValue(null);
    const onClose = renderTabs(onApplyCoupon);
    pick('SUMMER10');
    await act(async () => { fireEvent.click(submit()); });
    expect(onApplyCoupon).toHaveBeenCalledExactlyOnceWith('SUMMER10');
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('a refusal from onApplyCoupon shows inline and the dialog stays open', async () => {
    const onClose = renderTabs(vi.fn().mockResolvedValue('Coupon "VIP" has expired.'));
    pick('VIP');
    await act(async () => { fireEvent.click(submit()); });
    expect(screen.getByRole('alert').textContent).toBe('Coupon "VIP" has expired.');
    expect(onClose).not.toHaveBeenCalled();
    expect(submit().getAttribute('aria-disabled')).toBeNull();
    // Changing the pick clears the refusal (v2 add-coupon.tsx:62-67).
    pick('FIVEOFF');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('a rejected onApplyCoupon shows "Failed to apply coupon."', async () => {
    const onClose = renderTabs(vi.fn().mockRejectedValue(new Error('network down')));
    pick('SUMMER10');
    await act(async () => { fireEvent.click(submit()); });
    expect(screen.getByRole('alert').textContent).toBe('Failed to apply coupon.');
    expect(onClose).not.toHaveBeenCalled();
    // Changing the search clears the error (v2 add-coupon.tsx:166-172).
    press('add-coupon-combobox');
    search('s');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('Search coupons narrows the list by code or detail; no match shows No coupons found', () => {
    renderTabs();
    press('add-coupon-combobox');
    expect(optionCodes()).toEqual(['SUMMER10', 'FIVEOFF', 'VIP']);
    search('summer');
    expect(optionCodes()).toEqual(['SUMMER10']);
    search('CART');
    expect(optionCodes()).toEqual(['FIVEOFF']);
    search('nothing-like-it');
    expect(optionCodes()).toEqual([]);
    expect(screen.getByText('No coupons found')).toBeTruthy();
  });

  it('a row shows its code, detail and amountLabel', () => {
    renderTabs();
    press('add-coupon-combobox');
    const row = screen.getByTestId('add-coupon-option-SUMMER10');
    expect(row.textContent).toBe('SUMMER10Summer sale10%');
    expect(screen.getByTestId('add-coupon-option-VIP').textContent).toBe('VIP20%');
  });

  describe('New coupon button (v2 add-coupon.tsx:110-143)', () => {
    const OFFLINE = 'Coupons are created when the store is reachable';
    function renderNew(props: { onNewCoupon?: () => void; newCouponDisabledReason?: string }) {
      const onApplyCoupon = vi.fn().mockResolvedValue(null);
      const onClose = vi.fn();
      render(<><DiscountForm layout="dialog" currency="EUR" onApply={vi.fn()} onClose={onClose}
        onApplyCoupon={onApplyCoupon} coupons={COUPONS} {...props} /><PortalHost /></>);
      return { onApplyCoupon, onClose };
    }

    it('(K2) draws the New coupon plus in the muted foreground', () => {
      renderNew({ onNewCoupon: vi.fn() });
      press('add-discount-kind-coupon');
      const icon = screen.getByTestId('add-coupon-new').querySelector('svg')!;
      expect(classes(icon)).toContain('text-muted-foreground');
      expect(classes(icon)).not.toContain('text-foreground');
    });

    it('T1: without onNewCoupon there is no New coupon button', () => {
      renderNew({});
      press('add-discount-kind-coupon');
      expect(screen.getByTestId('add-coupon-combobox')).toBeTruthy();
      expect(screen.queryByTestId('add-coupon-new')).toBeNull();
    });

    it('T2: with onNewCoupon, "New coupon" calls it once and neither closes nor applies', () => {
      const onNewCoupon = vi.fn();
      const { onApplyCoupon, onClose } = renderNew({ onNewCoupon });
      press('add-discount-kind-coupon');
      const button = screen.getByRole('button', { name: 'New coupon' });
      expect(button).toBe(screen.getByTestId('add-coupon-new'));
      expect(button.getAttribute('aria-disabled')).toBeNull();
      expect(button.style.cursor).not.toBe('default');
      expect(iconButtonProps.get('add-coupon-new')?.accessibilityHint).toBeUndefined();
      fireEvent.click(button);
      expect(onNewCoupon).toHaveBeenCalledTimes(1);
      expect(onClose).not.toHaveBeenCalled();
      expect(onApplyCoupon).not.toHaveBeenCalled();
    });

    it('T3: with a disabled reason, the button is disabled, does nothing, and its hint is the reason', () => {
      const onNewCoupon = vi.fn();
      renderNew({ onNewCoupon, newCouponDisabledReason: OFFLINE });
      press('add-discount-kind-coupon');
      const button = screen.getByTestId('add-coupon-new');
      expect(button.getAttribute('aria-label')).toBe('New coupon');
      expect(button.getAttribute('aria-disabled')).toBe('true');
      expect(button.hasAttribute('disabled')).toBe(false);
      expect(button.getAttribute('tabindex')).not.toBe('-1');
      expect(button.style.cursor).toBe('default');
      const props = iconButtonProps.get('add-coupon-new');
      expect(props?.['aria-disabled']).toBe(true);
      expect(props?.disabled).toBeUndefined();
      expect(props?.onPress).not.toBe(onNewCoupon);
      fireEvent.click(button);
      fireEvent.keyDown(button, { key: 'Enter' });
      expect(onNewCoupon).not.toHaveBeenCalled();
      expect(iconButtonProps.get('add-coupon-new')?.accessibilityHint).toBe(OFFLINE);
    });

    it('T4: the Quick discount tab never shows the New coupon button', () => {
      renderNew({ onNewCoupon: vi.fn() });
      expect(screen.getByTestId('discount-amount-input')).toBeTruthy();
      expect(screen.queryByTestId('add-coupon-new')).toBeNull();
      press('add-discount-kind-coupon');
      expect(screen.getByTestId('add-coupon-new')).toBeTruthy();
      press('add-discount-kind-quick');
      expect(screen.queryByTestId('add-coupon-new')).toBeNull();
    });

    it('T5: on web, a disabled button is described by a hidden element holding the reason (aria-describedby)', () => {
      renderNew({ onNewCoupon: vi.fn(), newCouponDisabledReason: OFFLINE });
      press('add-discount-kind-coupon');
      const describedBy = screen.getByTestId('add-coupon-new').getAttribute('aria-describedby');
      expect(describedBy).toBeTruthy();
      expect(document.getElementById(describedBy!)?.textContent).toBe(OFFLINE);
    });

    it('T6: an enabled button has no aria-describedby and no hidden reason', () => {
      renderNew({ onNewCoupon: vi.fn() });
      press('add-discount-kind-coupon');
      expect(screen.getByTestId('add-coupon-new').hasAttribute('aria-describedby')).toBe(false);
      expect(document.body.textContent).not.toContain(OFFLINE);
    });

    it('T7: when the store is reachable again the same New coupon button becomes enabled', () => {
      const onNewCoupon = vi.fn();
      const props = { onApply: vi.fn(), onClose: vi.fn(), onApplyCoupon: vi.fn(), coupons: COUPONS, onNewCoupon };
      const { rerender } = render(<><DiscountForm layout="dialog" currency="EUR" {...props} newCouponDisabledReason={OFFLINE} /><PortalHost /></>);
      press('add-discount-kind-coupon');
      const button = screen.getByTestId('add-coupon-new');
      expect(button.getAttribute('aria-disabled')).toBe('true');
      expect(button.style.cursor).toBe('default');
      rerender(<><DiscountForm layout="dialog" currency="EUR" {...props} /><PortalHost /></>);
      expect(screen.getByTestId('add-coupon-new')).toBe(button);
      expect(button.getAttribute('aria-disabled')).toBeNull();
      expect(button.style.cursor).not.toBe('default');
      fireEvent.click(button);
      expect(onNewCoupon).toHaveBeenCalledOnce();
    });
  });
});

describe('DiscountChips', () => {
  const discounts: AppliedDiscount[] = [{ id: 'd1', type: 'percentage', value: 10, amountMinor: 250 }];

  it('renders nothing with no discounts', () => {
    const { container } = render(<DiscountChips discounts={[]} currency="EUR" onRemove={vi.fn()} />);
    expect(container.textContent).toBe('');
  });

  it("shows a line discount's own display amount", () => {
    render(<DiscountChips discounts={discounts} currency="EUR" onRemove={vi.fn()}
      amounts={[{ discountId: 'd1', amountMinor: 250 }]} />);
    expect(screen.getByText('10% −€2.50')).toBeTruthy();
  });

  it('removing a chip calls onRemove with the discount id', () => {
    const onRemove = vi.fn();
    render(<DiscountChips discounts={discounts} currency="EUR" onRemove={onRemove} />);
    fireEvent.click(screen.getByRole('button', { name: /^Remove discount/ }));
    expect(onRemove).toHaveBeenCalledWith('d1');
  });
});

describe('parseDiscount with the store separators (#672)', () => {
  const COMMA = { decimalSeparator: ',', thousandSeparator: '.' };

  it('DF1: reads the format, and without one is unchanged', () => {
    expect(parseDiscount('fixed', '1.234,50', 'EUR', COMMA)).toEqual({ type: 'fixed', value: 123450 });
    expect(parseDiscount('percentage', '12,75', 'EUR', COMMA)).toEqual({ type: 'percentage', value: 12.75 });
    expect(parseDiscount('fixed', '1,234.50', 'EUR')).toBe('Enter a number.');
  });
});

describe('parseDiscount refuses an ambiguous amount (#1073)', () => {
  const DOT = { decimalSeparator: '.', thousandSeparator: ',' };
  const COMMA = { decimalSeparator: ',', thousandSeparator: '.' };
  const APOS = { decimalSeparator: '.', thousandSeparator: "'" };

  it.each([
    ['1..50', DOT], ['9.99.', DOT], ['12..5', DOT], ['0.5.0', DOT], ['1,234,56', DOT], ['1.234.56', DOT],
    ['1.234.56', COMMA], ['1,23.45', DOT], ['1234,567', DOT], ['1,5', APOS],
  ] as const)('C1: refuses %j in %j like any non-number', (text, format) => {
    expect(parseDiscount('fixed', text, 'KWD', format)).toBe('Enter a number.');
    expect(parseDiscount('fixed', text, 'USD', format)).toBe('Enter a number.');
    expect(parseDiscount('percentage', text, 'USD', format)).toBe('Enter a number.');
  });

  it('C2: DiscountForm reads the provider format', () => {
    const onApply = vi.fn().mockReturnValue(null);
    render(<MoneyFormatProvider format={COMMA}>
      <DiscountForm title="Order discount" currency="EUR" onApply={onApply} onClose={vi.fn()} />
    </MoneyFormatProvider>);
    fireEvent.click(screen.getByRole('button', { name: 'Amount' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Discount value' }), { target: { value: '1.234,50' } });
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
    expect(onApply).toHaveBeenCalledWith({ type: 'fixed', value: 123450 });
  });
});

// ADR-102 slice 2b2: a coded refusal shows in the locale's words (v2's keys and English); an unknown code shows its refusal.
describe('DiscountForm coupon tab coded refusals', () => {
  const press = (testID: string) => fireEvent.click(screen.getByTestId(testID));
  const submit = () => screen.getByTestId('add-coupon-submit');
  async function refuse(refusal: CouponRefusal, wrap: (node: ReactElement) => ReactElement = (node) => node) {
    const onClose = vi.fn();
    render(wrap(<><DiscountForm layout="dialog" currency="EUR" onApply={vi.fn()} onClose={onClose}
      onApplyCoupon={vi.fn().mockResolvedValue(refusal)} coupons={[{ code: 'VIP' }]} /><PortalHost /></>));
    press('add-discount-kind-coupon');
    press('add-coupon-combobox'); press('add-coupon-option-VIP');
    await act(async () => { fireEvent.click(submit()); });
    expect(onClose).not.toHaveBeenCalled();
    return screen.getByRole('alert').textContent;
  }
  const money = (amount: string) => {
    const { result } = renderHook(() => useFormatMoney());
    return result.current(moneyFromDecimalString(amount, 'EUR')!)!;
  };

  it.each<[string, CouponRefusal['params'], () => string]>([
    ['not_found', { code: 'vip' }, () => 'Coupon not found'],
    ['already_applied', { code: 'vip' }, () => 'This coupon is already on the order.'],
    ['expired', { code: 'vip' }, () => 'This coupon has expired.'],
    ['usage_limit_reached', { code: 'vip' }, () => 'This coupon has reached its usage limit.'],
    ['usage_limit_reached_for_customer', { code: 'vip' }, () => 'This customer has already used this coupon the maximum number of times.'],
    ['minimum_spend_not_met', { code: 'vip', amount: '20.00' }, () => `This coupon needs a minimum spend of ${money('20.00')}.`],
    ['maximum_spend_exceeded', { code: 'vip', amount: '10.5' }, () => `This coupon only applies to orders of ${money('10.5')} or less.`],
    ['individual_use', { code: 'VIP' }, () => "VIP can't be combined with other coupons. Remove the others to use it."],
    ['individual_use_conflict', { code: 'SOLO' }, () => "SOLO is already on the order, and it can't be combined with other coupons."],
    ['email_required', { code: 'vip' }, () => 'This coupon is restricted to certain customers. Add a customer with an email address to the order first.'],
    ['email_not_allowed', { code: 'vip' }, () => "This coupon is restricted to certain customers, and this customer's email isn't one of them."],
    ['not_applicable_to_cart', { code: 'vip' }, () => "This coupon can't be applied to this cart."],
  ])('C1: %s shows v2\'s English for its key, not the refusal', async (code, params, expected) => {
    const shown = await refuse({ refusal: 'Some other English', code, params });
    expect(shown).toBe(expected());
    expect(shown).not.toContain('Some other English');
  });

  it('C2: French shows the locale\'s words with the code in them', async () => {
    const fr = { fr: { 'pos_cart.coupon_rejected_individual_use': '{code} ne peut pas être combiné.' } };
    expect(await refuse({ refusal: 'x', code: 'individual_use', params: { code: 'VIP' } },
      (node) => <I18nProvider locale="fr" resources={fr}>{node}</I18nProvider>)).toBe('VIP ne peut pas être combiné.');
  });

  it('C3: an unknown code shows its refusal as given', async () => {
    expect(await refuse({ refusal: 'Store says no', code: 'mystery' })).toBe('Store says no');
  });

  // #2001 review F2: a spend limit in the dialog's currency; extra trailing zeros are cut, anything else shows as given.
  const minor = (amount: number, currency: string) => {
    const { result } = renderHook(() => useFormatMoney());
    return result.current({ amount, currency })!;
  };
  it.each<[number, string, string | number | undefined, () => string]>([
    [1, 'USD', '20.00', () => minor(2000, 'USD')],
    [2, 'USD', '20.5', () => minor(2050, 'USD')],
    [3, 'USD', '20.005', () => '20.005'],
    [4, 'JPY', '500.00', () => minor(500, 'JPY')],
    [5, 'JPY', '500', () => minor(500, 'JPY')],
    [6, 'JPY', '500.50', () => '500.50'],
    [7, 'KWD', '1.250', () => minor(1250, 'KWD')],
    [8, 'KWD', '1.25', () => minor(1250, 'KWD')],
    [9, 'USD', 20, () => minor(2000, 'USD')],
    [10, 'USD', undefined, () => ''],
    [11, 'KWD', '1.2500', () => minor(1250, 'KWD')],
    [12, 'USD', '20.000.5', () => '20.000.5'],
    [13, 'JPY', '500.00.5', () => '500.00.5'],
    [14, 'KWD', '1.2550', () => minor(1255, 'KWD')],
    [15, 'USD', '20.990', () => minor(2099, 'USD')],
  ])('C6 row %i: %s minimum spend %j', async (_row, currency, amount, expected) => {
    const onClose = vi.fn();
    const params = amount === undefined ? { code: 'x' } : { code: 'x', amount };
    render(<><DiscountForm layout="dialog" currency={currency} onApply={vi.fn()} onClose={onClose}
      onApplyCoupon={vi.fn().mockResolvedValue({ refusal: 'x', code: 'minimum_spend_not_met', params })} coupons={[{ code: 'VIP' }]} /><PortalHost /></>);
    press('add-discount-kind-coupon');
    press('add-coupon-combobox'); press('add-coupon-option-VIP');
    await act(async () => { fireEvent.click(submit()); });
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole('alert').textContent).toBe(`This coupon needs a minimum spend of ${expected()}.`);
  });
});
