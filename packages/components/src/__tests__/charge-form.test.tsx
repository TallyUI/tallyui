import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { Platform } from 'react-native';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MoneyFormatProvider } from '@tallyui/core';
import { PortalHost } from '@tallyui/primitives';
import { I18nProvider } from '../i18n';
import { ChargeForm, type ChargeFormProps } from '../sale/charge-form';
import { ownClassName, renderedClasses } from './fiber';

const innerHeight = window.innerHeight;
function setInnerHeight(value: number) {
  Object.defineProperty(window, 'innerHeight', { configurable: true, writable: true, value });
}

const dimensions = { width: 1280, height: 800, scale: 1, fontScale: 1 };
vi.mock('react-native', async (importOriginal) => ({
  ...await importOriginal<typeof import('react-native')>(),
  useWindowDimensions: () => dimensions,
}));

beforeEach(() => { Object.assign(dimensions, { width: 1280, height: 800 }); });
afterEach(() => cleanup());
afterEach(() => setInnerHeight(innerHeight));
const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const input = (name: string, value: string) => fireEvent.change(screen.getByRole('textbox', { name }), { target: { value } });
const pick = (testID: string) => {
  fireEvent.click(screen.getByTestId('charge-form-tax'));
  fireEvent.click(screen.getByTestId(testID));
};
const taxClasses = [{ id: 'reduced', label: 'Reduced' }];
const NAME_LABEL = { fee: 'Fee Name', shipping: 'Shipping Method Title', custom: 'Name' } as const;

describe('ChargeForm layout="dialog"', () => {
  it('L1: names no group of its own and places the fields and unit toggle beside their keys', () => {
    render(<ChargeForm currency="EUR" kind="fee" layout="dialog" allowPercent onApply={vi.fn()} onClose={vi.fn()} />);
    expect(screen.queryByRole('group', { name: 'Add fee' })).toBeNull();
    expect(screen.queryByText('Add fee')).toBeNull();
    for (const [suffix, name] of [['name', 'Fee Name'], ['amount', 'Amount']]) {
      const row = screen.getByTestId(`charge-form-row-${suffix}`);
      expect(renderedClasses(row.firstElementChild!)).toContain('w-32');
      expect(within(row).getByText(name)).toBeTruthy();
      expect(within(row).getByRole('textbox', { name })).toBeTruthy();
    }
    const amount = within(screen.getByTestId('charge-form-row-amount'));
    expect(amount.getByTestId('charge-form-unit-amount')).toBeTruthy();
    expect(amount.getByTestId('charge-form-unit-percent')).toBeTruthy();
  });

  it('L2: places Cancel before the submit in a bordered footer', () => {
    render(<ChargeForm currency="EUR" kind="fee" layout="dialog" onApply={vi.fn()} onClose={vi.fn()} />);
    const cancel = screen.getByTestId('charge-form-cancel');
    const submit = screen.getByTestId('charge-form-submit');
    expect(cancel.compareDocumentPosition(submit) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(cancel.parentElement).toBe(submit.parentElement);
    expect(renderedClasses(submit.parentElement!)).toContain('border-t');
  });

  it.each(['inline', 'dialog'] as const)('L3: %s applies the same fee and tax overrides and closes', (layout) => {
    const onApply = vi.fn().mockReturnValue(null);
    const onClose = vi.fn();
    render(<><ChargeForm currency="EUR" kind="fee" layout={layout} allowPercent pricesIncludeTax={false}
      lineTax={{ none: true, classes: true }} taxClasses={taxClasses} onApply={onApply} onClose={onClose} /><PortalHost /></>);
    input('Fee Name', ' Service ');
    input('Amount', '2,50');
    if (layout === 'dialog') {
      pick('charge-form-tax-class-reduced');
      pick('charge-form-tax-not-taxable');
    } else {
      fireEvent.click(screen.getByRole('switch', { name: 'No tax' }));
      click('Reduced');
    }
    fireEvent.click(screen.getByRole('switch', { name: 'Amount Includes Tax' }));
    click('Add to Cart');
    expect(onApply).toHaveBeenCalledExactlyOnceWith({ kind: 'fee', name: 'Service', amountMinor: 250,
      taxStatus: 'none', taxClass: 'reduced', amountIncludesTax: true });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('TOGGLE-ARIA-PRESSED: charge unit switches from amount to percent', () => {
    render(<ChargeForm currency="EUR" kind="fee" layout="dialog" allowPercent onApply={vi.fn()} onClose={vi.fn()} />);
    const amount = screen.getByTestId('charge-form-unit-amount');
    const percent = screen.getByTestId('charge-form-unit-percent');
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

  it('L4: switching to percent changes the unit and applies a percentage', () => {
    const onApply = vi.fn().mockReturnValue(null);
    render(<ChargeForm currency="EUR" kind="fee" layout="dialog" allowPercent onApply={onApply} onClose={vi.fn()} />);
    fireEvent.click(screen.getByTestId('charge-form-unit-percent'));
    // The unit shows on the toggle only: the dialog's amount box has no symbol of its own.
    expect(screen.queryByTestId('charge-form-currency')).toBeNull();
    expect(screen.getByTestId('charge-form-unit-percent').getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByTestId('charge-form-unit-percent').getAttribute('aria-selected')).toBeNull();
    input('Amount', '10');
    click('Add to Cart');
    expect(onApply).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ percent: 10, amountMinor: 0 }));
  });

  // Money pin: the amount box's look changes, the charge each unit sends does not.
  it('P1: the dialog fee with the unit toggle applies 12.50 as money and as a percent exactly', () => {
    const onApply = vi.fn().mockReturnValue(null);
    render(<ChargeForm currency="EUR" kind="fee" layout="dialog" allowPercent onApply={onApply} onClose={vi.fn()} />);
    input('Amount', '12.50');
    click('Add to Cart');
    expect(onApply).toHaveBeenCalledExactlyOnceWith({ kind: 'fee', name: 'Fee', amountMinor: 1250, taxStatus: undefined, taxClass: undefined });
    cleanup();
    const onPercent = vi.fn().mockReturnValue(null);
    render(<ChargeForm currency="EUR" kind="fee" layout="dialog" allowPercent onApply={onPercent} onClose={vi.fn()} />);
    fireEvent.click(screen.getByTestId('charge-form-unit-percent'));
    input('Amount', '12.50');
    click('Add to Cart');
    expect(onPercent).toHaveBeenCalledExactlyOnceWith({ kind: 'fee', name: 'Fee', amountMinor: 0, percent: 12.5,
      taxStatus: undefined, taxClass: undefined });
  });

  // v2 fee.jpg: beside the $ / % toggle the Amount box shows right-aligned digits and a muted zero, no symbol.
  it.each([['EUR', '0.00', '€'], ['JPY', '0', '¥']] as const)('M3/A1: with the unit toggle the %s amount box has no symbol, a %s placeholder and right-aligned digits',
    (currency, zero, symbol) => {
      render(<ChargeForm currency={currency} kind="fee" layout="dialog" allowPercent onApply={vi.fn()} onClose={vi.fn()} />);
      const amount = () => screen.getByRole('textbox', { name: 'Amount' });
      expect(screen.getByText('Amount')).toBeTruthy();
      expect(amount().getAttribute('aria-label')).toBe('Amount');
      expect(screen.getByTestId('charge-form-unit-amount').textContent).toBe(symbol);
      expect(screen.queryByTestId('charge-form-currency')).toBeNull();
      expect(amount().getAttribute('placeholder')).toBe(zero);
      expect(renderedClasses(amount())).toContain('text-right');
      fireEvent.click(screen.getByTestId('charge-form-unit-percent'));
      expect(amount().getAttribute('placeholder')).toBe(zero);
      expect(renderedClasses(amount())).toContain('text-right');
      expect(screen.queryByTestId('charge-form-currency')).toBeNull();
    });

  it.each([
    ['M1', { kind: 'custom' }, 'Price'],
    ['M2/A2', { kind: 'shipping', allowPercent: true }, 'Amount'],
    ['M4/A2', { kind: 'fee' }, 'Amount'],
  ] as const)('%s: dialog without a unit toggle shows a right-aligned zero without a symbol', (_, props, label) => {
    for (const [currency, zero] of [['EUR', '0.00'], ['JPY', '0']] as const) {
      render(<ChargeForm currency={currency} layout="dialog" {...props} onApply={vi.fn()} onClose={vi.fn()} />);
      expect(screen.getByText(label)).toBeTruthy();
      const amount = screen.getByRole('textbox', { name: label });
      expect(amount.getAttribute('aria-label')).toBe(label);
      expect(screen.queryByTestId('charge-form-currency')).toBeNull();
      expect(amount.getAttribute('placeholder')).toBe(zero);
      expect(renderedClasses(amount)).toContain('text-right');
      cleanup();
    }
  });

  it.each([['M5', 'fee'], ['M5', 'shipping'], ['M6', 'custom']] as const)('%s: inline %s keeps the symbol and left-aligned Amount without a placeholder', (_, kind) => {
    render(<ChargeForm currency="EUR" kind={kind} layout="inline" onApply={vi.fn()} onClose={vi.fn()} />);
    expect(screen.getByText('Amount')).toBeTruthy();
    expect(screen.getByTestId('charge-form-currency').textContent).toBe('€');
    const amount = screen.getByRole('textbox', { name: 'Amount' });
    expect(amount.getAttribute('aria-label')).toBe('Amount');
    expect(amount.hasAttribute('placeholder')).toBe(false);
    expect(renderedClasses(amount)).not.toContain('text-right');
  });

  it('M7: switching from Custom item to Fee changes Price back to Amount in the dialog', () => {
    render(<ChargeForm currency="EUR" layout="dialog" onApply={vi.fn()} onClose={vi.fn()} />);
    for (const [kind, label] of [['Custom item', 'Price'], ['Fee', 'Amount']] as const) {
      click(kind);
      expect(screen.getByText(label)).toBeTruthy();
      const amount = screen.getByRole('textbox', { name: label });
      expect(amount.getAttribute('aria-label')).toBe(label);
      expect(screen.queryByTestId('charge-form-currency')).toBeNull();
      expect(amount.getAttribute('placeholder')).toBe('0.00');
      expect(renderedClasses(amount)).toContain('text-right');
    }
  });

  it.each([['custom', 'Price', '2,50'], ['shipping', 'Amount', '2.50']] as const)('the %s dialog applies %s as EUR minor units', (kind, label, text) => {
    const onApply = vi.fn().mockReturnValue(null);
    render(<ChargeForm currency="EUR" kind={kind} layout="dialog" onApply={onApply} onClose={vi.fn()} />);
    input(label, text);
    click('Add to Cart');
    expect(onApply).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ kind, amountMinor: 250 }));
  });

  it('a blank custom item Price in the dialog still asks for a price', () => {
    const onApply = vi.fn();
    render(<ChargeForm currency="EUR" kind="custom" layout="dialog" onApply={onApply} onClose={vi.fn()} />);
    click('Add to Cart');
    expect(onApply).not.toHaveBeenCalled();
    expect(screen.getByRole('alert').textContent).toBe('Enter a price.');
  });

  it('L5: defaults to the inline heading, stacked fields and submit before Cancel', () => {
    render(<ChargeForm currency="EUR" kind="fee" onApply={vi.fn()} onClose={vi.fn()} />);
    expect(screen.getByText('Add fee')).toBeTruthy();
    expect(screen.queryByTestId('charge-form-row-name')).toBeNull();
    const submit = screen.getByTestId('charge-form-submit');
    const cancel = screen.getByTestId('charge-form-cancel');
    expect(submit.compareDocumentPosition(cancel) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('L6: shows the shipping method row for shipping with methods', () => {
    render(<ChargeForm currency="EUR" kind="shipping" layout="dialog" shippingMethods={[{ id: 'flat', label: 'Flat rate' }]}
      onApply={vi.fn()} onClose={vi.fn()} />);
    expect(within(screen.getByTestId('charge-form-row-method')).getByText('Shipping Method')).toBeTruthy();
  });

  it.each(['fee', 'shipping'] as const)('L7: the %s dialog in a tax-inclusive store draws Name, (Method,) Amount, Amount Includes Tax and Tax rows', (kind) => {
    render(<><ChargeForm currency="EUR" kind={kind} layout="dialog" allowPercent pricesIncludeTax lineTax={{ none: true, classes: true }}
      taxClasses={taxClasses} shippingMethods={[{ id: 'flat', label: 'Flat rate' }]} onApply={vi.fn()} onClose={vi.fn()} /><PortalHost /></>);
    const rows = screen.getAllByTestId(/^charge-form-row-/);
    expect(rows.map(row => row.getAttribute('data-testid'))).toEqual([
      'charge-form-row-name', ...(kind === 'shipping' ? ['charge-form-row-method'] : []),
      'charge-form-row-amount', 'charge-form-row-includes-tax', 'charge-form-row-tax',
    ]);
    expect(rows[0].firstElementChild!.textContent).toBe(NAME_LABEL[kind]);
    for (const row of rows) {
      if (row.getAttribute('data-testid') !== 'charge-form-row-includes-tax') {
        expect(renderedClasses(row.firstElementChild!)).toContain('w-32');
      }
    }
    expect(screen.getByTestId('charge-form-includes-tax').getAttribute('aria-checked')).toBe('true');
    if (kind === 'shipping') {
      expect(screen.queryByTestId('charge-form-unit')).toBeNull();
      expect(within(screen.getByTestId('charge-form-row-amount')).queryByTestId('charge-form-currency')).toBeNull();
    }
  });

  it("KT1: dialog keys are v2's key type (normal weight, muted); the inline labels keep theirs", () => {
    const props: ChargeFormProps = { currency: 'EUR', kind: 'fee', pricesIncludeTax: true, lineTax: { none: true, classes: true },
      taxClasses, onApply: vi.fn(), onClose: vi.fn() };
    render(<><ChargeForm {...props} layout="dialog" /><PortalHost /></>);
    for (const [suffix, key] of [['name', 'Fee Name'], ['amount', 'Amount'], ['includes-tax', 'Amount Includes Tax'], ['tax', 'Tax']]) {
      const row = screen.getByTestId(`charge-form-row-${suffix}`);
      const classes = renderedClasses(within(row).getByText(key));
      expect(classes).toContain('font-normal');
      expect(classes).toContain('text-muted-foreground');
      expect(classes).not.toContain('font-medium');
    }
    cleanup();
    render(<><ChargeForm {...props} /><PortalHost /></>);
    const inline = renderedClasses(screen.getByText('Fee Name'));
    expect(inline).toContain('font-medium');
    expect(inline).toContain('text-muted-foreground');
  });

  it("KP1: on a phone the dialog's keys stack above their fields; the switch row stays one line", () => {
    Object.assign(dimensions, { width: 390, height: 844 });
    const form = <><ChargeForm currency="EUR" kind="fee" layout="dialog" allowPercent pricesIncludeTax
      lineTax={{ none: true, classes: true }} taxClasses={taxClasses} onApply={vi.fn()} onClose={vi.fn()} /><PortalHost /></>;
    render(form);
    for (const suffix of ['name', 'amount', 'tax']) {
      const row = screen.getByTestId(`charge-form-row-${suffix}`);
      expect(ownClassName(row)).not.toContain('flex-row');
      expect(ownClassName(row.firstElementChild!)).not.toContain('w-32');
    }
    const amount = screen.getByTestId('charge-form-row-amount');
    const value = ownClassName(amount.children[1]).split(/\s+/);
    expect(value).toEqual(expect.arrayContaining(['flex-row', 'items-center', 'gap-2']));
    expect(value).not.toContain('gap-3');
    const amountBox = screen.getByRole('textbox', { name: 'Amount' }).parentElement!;
    const line = screen.getByTestId('charge-form-unit').parentElement!;
    expect(amountBox.parentElement).toBe(line);
    expect(ownClassName(line)).toContain('flex-row');
    expect(ownClassName(screen.getByTestId('charge-form-row-includes-tax'))).toContain('flex-row');
    cleanup();
    Object.assign(dimensions, { width: 844, height: 390 });
    setInnerHeight(390);
    render(form);
    const name = screen.getByTestId('charge-form-row-name');
    expect(ownClassName(name)).not.toContain('flex-row');
    expect(ownClassName(name.firstElementChild!)).not.toContain('w-32');
    cleanup();
    Object.assign(dimensions, { width: 1280, height: 800 });
    setInnerHeight(800);
    render(form);
    const wideAmount = screen.getByTestId('charge-form-row-amount');
    const wideValue = ownClassName(wideAmount.children[1]).split(/\s+/);
    expect(wideValue).toEqual(expect.arrayContaining(['flex-row', 'items-center', 'gap-2', 'flex-1', 'min-w-0']));
    expect(wideValue).not.toContain('gap-3');
  });

  it('(KR1) the Fee Name input node and its focus survive a width change across 768', () => {
    setInnerHeight(800);
    const props = { lineTax: { none: true, classes: true }, taxClasses, onApply: vi.fn(), onClose: vi.fn() };
    const tree = () => <><ChargeForm currency="EUR" kind="fee" layout="dialog" allowPercent pricesIncludeTax
      {...props} /><PortalHost /></>;
    const { rerender } = render(tree());
    const input = screen.getByRole('textbox', { name: 'Fee Name' });
    act(() => input.focus());
    expect(document.activeElement).toBe(input);

    dimensions.width = 390;
    rerender(tree());
    expect(screen.getByRole('textbox', { name: 'Fee Name' })).toBe(input);
    expect(document.activeElement).toBe(input);
  });

  it("KB1: an on-screen keyboard (only the visual height shrinks) keeps the dialog's wide key rows", () => {
    Object.assign(dimensions, { width: 1024, height: 300 });
    setInnerHeight(768);
    render(<><ChargeForm currency="EUR" kind="fee" layout="dialog" allowPercent pricesIncludeTax
      lineTax={{ none: true, classes: true }} taxClasses={taxClasses} onApply={vi.fn()} onClose={vi.fn()} /><PortalHost /></>);
    for (const suffix of ['name', 'amount', 'tax']) {
      const row = screen.getByTestId(`charge-form-row-${suffix}`);
      expect(ownClassName(row)).toContain('flex-row');
      expect(ownClassName(row.firstElementChild!)).toContain('w-32');
    }
  });

  it("KB2: a phone-tall layout viewport still stacks the dialog's rows even if the visual height is tall", () => {
    Object.assign(dimensions, { width: 1024, height: 800 });
    setInnerHeight(400);
    render(<><ChargeForm currency="EUR" kind="fee" layout="dialog" allowPercent pricesIncludeTax
      lineTax={{ none: true, classes: true }} taxClasses={taxClasses} onApply={vi.fn()} onClose={vi.fn()} /><PortalHost /></>);
    const row = screen.getByTestId('charge-form-row-name');
    expect(ownClassName(row)).not.toContain('flex-row');
    expect(ownClassName(row.firstElementChild!)).not.toContain('w-32');
  });

  it('KB3: on native the window height decides (no layout viewport)', () => {
    try {
      Platform.OS = 'ios';
      Object.assign(dimensions, { width: 1024, height: 300 });
      setInnerHeight(768);
      render(<><ChargeForm currency="EUR" kind="fee" layout="dialog" allowPercent pricesIncludeTax
        lineTax={{ none: true, classes: true }} taxClasses={taxClasses} onApply={vi.fn()} onClose={vi.fn()} /><PortalHost /></>);
      expect(ownClassName(screen.getByTestId('charge-form-row-name'))).not.toContain('flex-row');
    } finally {
      Platform.OS = 'web';
    }
  });

  it.each(['inline', 'dialog'] as const)('L4: %s stretches the Fee Name field and the Amount border only in the dialog', (layout) => {
    render(<ChargeForm currency="EUR" kind="fee" layout={layout} onApply={vi.fn()} onClose={vi.fn()} />);
    const name = renderedClasses(screen.getByRole('textbox', { name: 'Fee Name' }));
    const amount = renderedClasses(screen.getByRole('textbox', { name: 'Amount' }).parentElement!);
    if (layout === 'dialog') {
      expect(name).toContain('flex-1');
      expect(amount).toContain('flex-1');
    } else {
      expect(name).not.toContain('flex-1');
      expect(amount).not.toContain('flex-1');
      expect(name).toContain('rounded-md');
      expect(amount).toContain('rounded-md');
    }
  });

  it('the Fee Name and Amount boxes are card-coloured, as v2\'s field box; the inline form keeps the background fill', () => {
    const dialog = render(<ChargeForm currency="EUR" kind="fee" layout="dialog" allowPercent onApply={vi.fn()} onClose={vi.fn()} />);
    const name = renderedClasses(screen.getByRole('textbox', { name: 'Fee Name' }));
    const amount = ownClassName(screen.getByRole('textbox', { name: 'Amount' }).parentElement!).split(/\s+/);
    expect(name).toContain('bg-card');
    expect(name).not.toContain('bg-background');
    expect(amount).toContain('bg-card');
    expect(amount).not.toContain('bg-background');
    dialog.unmount();
    render(<ChargeForm currency="EUR" kind="fee" allowPercent onApply={vi.fn()} onClose={vi.fn()} />);
    const inlineName = renderedClasses(screen.getByRole('textbox', { name: 'Fee Name' }));
    const inlineAmount = ownClassName(screen.getByRole('textbox', { name: 'Amount' }).parentElement!).split(/\s+/);
    expect(inlineName).toContain('bg-background');
    expect(inlineName).not.toContain('bg-card');
    expect(inlineAmount).toContain('bg-background');
    expect(inlineAmount).not.toContain('bg-card');
  });

  // v2 fee.jpg: the dialog's inputs are min-h-11, level with the 44 px unit buttons.
  it('H11: the dialog Name, SKU and Price boxes are min-h-11; the inline form keeps its classes', () => {
    render(<ChargeForm currency="EUR" kind="custom" layout="dialog" sku onApply={vi.fn()} onClose={vi.fn()} />);
    fireEvent.click(screen.getByTestId('charge-form-add-sku'));
    expect(renderedClasses(screen.getByRole('textbox', { name: 'Name' }))).toContain('min-h-11');
    expect(renderedClasses(screen.getByTestId('charge-form-sku-input'))).toContain('min-h-11');
    expect(renderedClasses(screen.getByRole('textbox', { name: 'Price' }).parentElement!)).toContain('min-h-11');
    cleanup();
    render(<ChargeForm currency="EUR" kind="custom" sku onApply={vi.fn()} onClose={vi.fn()} />);
    const inline = renderedClasses(screen.getByRole('textbox', { name: 'Name' }));
    expect(inline).not.toContain('min-h-11');
    expect(inline).toContain('py-2');
    expect(renderedClasses(screen.getByRole('textbox', { name: 'Amount' }).parentElement!)).not.toContain('min-h-11');
  });

  // v2 fee.jpg: Amount Includes Tax is a key row with a switch at the field column's right edge.
  it('D-IT1: the dialog Amount Includes Tax is a key row with a switch, and applies amountIncludesTax', () => {
    const onApply = vi.fn().mockReturnValue(null);
    render(<ChargeForm currency="EUR" kind="fee" layout="dialog" pricesIncludeTax={false} onApply={onApply} onClose={vi.fn()} />);
    const row = screen.getByTestId('charge-form-row-includes-tax');
    expect(within(row).getByText('Amount Includes Tax')).toBeTruthy();
    const key = renderedClasses(row.firstElementChild!);
    expect(key).toContain('flex-1');
    expect(key).toContain('min-w-0');
    expect(key).not.toContain('w-32');
    expect(row.firstElementChild!.textContent).toBe('Amount Includes Tax');
    const toggle = within(row).getByRole('switch', { name: 'Amount Includes Tax' });
    expect(toggle.getAttribute('data-testid')).toBe('charge-form-includes-tax');
    for (let node = toggle.parentElement; node && node !== row.parentElement; node = node.parentElement) {
      expect(ownClassName(node).split(/\s+/)).not.toContain('bg-primary');
    }
    expect(toggle.getAttribute('aria-checked')).toBe('false');
    fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-checked')).toBe('true');
    input('Amount', '1');
    click('Add to Cart');
    expect(onApply).toHaveBeenCalledExactlyOnceWith({ kind: 'fee', name: 'Fee', amountMinor: 100,
      taxStatus: undefined, taxClass: undefined, amountIncludesTax: true });
  });

  it('D-IT2: the dialog switch starts at the store mode, and a percent fee hides the row', () => {
    render(<ChargeForm currency="EUR" kind="fee" layout="dialog" allowPercent pricesIncludeTax onApply={vi.fn()} onClose={vi.fn()} />);
    expect(screen.getByRole('switch', { name: 'Amount Includes Tax' }).getAttribute('aria-checked')).toBe('true');
    fireEvent.click(screen.getByTestId('charge-form-unit-percent'));
    expect(screen.queryByTestId('charge-form-row-includes-tax')).toBeNull();
    expect(screen.queryByRole('switch', { name: 'Amount Includes Tax' })).toBeNull();
  });

  it('D-IT3: in a tax-inclusive store, turning the switch off, on and off again applies amountIncludesTax false', () => {
    const onApply = vi.fn().mockReturnValue(null);
    render(<ChargeForm currency="EUR" kind="fee" layout="dialog" pricesIncludeTax onApply={onApply} onClose={vi.fn()} />);
    const toggle = screen.getByRole('switch', { name: 'Amount Includes Tax' });
    expect(toggle.getAttribute('aria-checked')).toBe('true');
    fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-checked')).toBe('false');
    fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-checked')).toBe('true');
    fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-checked')).toBe('false');
    input('Amount', '1');
    click('Add to Cart');
    expect(onApply).toHaveBeenCalledExactlyOnceWith({ kind: 'fee', name: 'Fee', amountMinor: 100,
      taxStatus: undefined, taxClass: undefined, amountIncludesTax: false });
  });

  it('D-IT4: in a tax-exclusive store, turning the switch on and back off applies the store mode (no amountIncludesTax)', () => {
    const onApply = vi.fn().mockReturnValue(null);
    render(<ChargeForm currency="EUR" kind="fee" layout="dialog" pricesIncludeTax={false} onApply={onApply} onClose={vi.fn()} />);
    const toggle = screen.getByRole('switch', { name: 'Amount Includes Tax' });
    expect(toggle.getAttribute('aria-checked')).toBe('false');
    fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-checked')).toBe('true');
    fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-checked')).toBe('false');
    input('Amount', '1');
    click('Add to Cart');
    expect(onApply).toHaveBeenCalledTimes(1);
    expect(onApply.mock.lastCall![0]).toMatchObject({ kind: 'fee', amountMinor: 100 });
    expect(onApply.mock.lastCall![0]).not.toHaveProperty('amountIncludesTax');
  });

  // v2 fee.jpg: the $ / % toggle is one joined 112 px box; the selected half is bg-selected.
  it('D-U1: the dialog unit toggle is one joined box and the selected half is tinted', () => {
    render(<ChargeForm currency="EUR" kind="fee" layout="dialog" allowPercent onApply={vi.fn()} onClose={vi.fn()} />);
    const group = screen.getByTestId('charge-form-unit');
    expect(group.getAttribute('role')).toBe('group');
    expect(renderedClasses(group)).toEqual(expect.arrayContaining(['w-28', 'border', 'overflow-hidden', 'min-h-11', 'rounded-md']));
    const half = (which: 'amount' | 'percent') => {
      const element = screen.getByTestId(`charge-form-unit-${which}`);
      return { element, classes: ownClassName(element).split(/\s+/),
        ink: renderedClasses(within(element).getByText(which === 'percent' ? '%' : '€')) };
    };
    const expectSelected = (selected: 'amount' | 'percent', other: 'amount' | 'percent') => {
      expect(half(selected).classes).toContain('bg-selected');
      expect(half(selected).ink).toContain('text-selected-foreground');
      expect(half(selected).element.getAttribute('aria-pressed')).toBe('true');
      expect(half(selected).element.getAttribute('aria-selected')).toBeNull();
      expect(half(other).classes).not.toContain('bg-selected');
      expect(half(other).classes).not.toContain('bg-primary');
      expect(half(other).ink).toContain('text-muted-foreground');
      expect(half(other).element.getAttribute('aria-pressed')).toBe('false');
      expect(half(other).element.getAttribute('aria-selected')).toBeNull();
    };
    expect(half('percent').classes).toContain('border-l');
    expect(half('amount').classes).not.toContain('border-l');
    expectSelected('amount', 'percent');
    fireEvent.click(half('percent').element);
    expectSelected('percent', 'amount');
  });

  it('D-U2: the inline form keeps the two-button unit toggle and the Pressable Amount Includes Tax', () => {
    render(<ChargeForm currency="EUR" kind="fee" allowPercent pricesIncludeTax={false} onApply={vi.fn()} onClose={vi.fn()} />);
    expect(screen.queryByTestId('charge-form-unit')).toBeNull();
    expect(screen.queryByTestId('charge-form-row-includes-tax')).toBeNull();
    expect(ownClassName(screen.getByTestId('charge-form-unit-amount')).split(/\s+/)).toContain('bg-primary');
    expect(ownClassName(screen.getByTestId('charge-form-unit-percent')).split(/\s+/)).toEqual(expect.arrayContaining(['bg-card', 'border']));
    const toggle = screen.getByRole('switch', { name: 'Amount Includes Tax' });
    expect(toggle.textContent).toBe('Amount Includes Tax');
    expect(ownClassName(toggle).split(/\s+/)).toEqual(expect.arrayContaining(['bg-card', 'border']));
  });
});

describe('ChargeForm layout="dialog" Tax select (FEE-TAX-ROW-SELECT)', () => {
  const classes = [{ id: 'reduced-rate', label: 'Reduced rate' }, { id: 'zero-rate', label: 'Zero rate' }];
  const fee = (props: Partial<ChargeFormProps> = {}) => {
    const onApply = vi.fn().mockReturnValue(null);
    render(<><ChargeForm currency="EUR" kind="fee" layout="dialog" lineTax={{ none: true, classes: true }}
      taxClasses={classes} onApply={onApply} onClose={vi.fn()} {...props} /><PortalHost /></>);
    return onApply;
  };

  it('TS1: the Tax row defaults to No class and sends a taxable fee without a class', () => {
    const onApply = fee();
    expect(within(screen.getByTestId('charge-form-row-tax')).getByText('Tax')).toBeTruthy();
    expect(screen.getByTestId('charge-form-tax').textContent).toBe('No class');
    expect(screen.queryByRole('switch', { name: 'No tax' })).toBeNull();
    expect(screen.queryByRole('group', { name: 'Tax class' })).toBeNull();
    input('Amount', '1');
    click('Add to Cart');
    expect(onApply).toHaveBeenCalledExactlyOnceWith({ kind: 'fee', name: 'Fee', amountMinor: 100,
      taxStatus: undefined, taxClass: undefined });
  });

  it('TS2: shows the selected label and sends the class id', () => {
    const onApply = fee();
    pick('charge-form-tax-class-reduced-rate');
    expect(screen.getByTestId('charge-form-tax').textContent).toBe('Reduced rate');
    input('Amount', '1');
    click('Add to Cart');
    expect(onApply).toHaveBeenCalledExactlyOnceWith({ kind: 'fee', name: 'Fee', amountMinor: 100,
      taxStatus: undefined, taxClass: 'reduced-rate' });
  });

  it('TS3: No tax keeps the class and No class clears both overrides', () => {
    // Refuse the first submission so the same form stays open for the second pick.
    const onApply = fee().mockReturnValueOnce('refused');
    pick('charge-form-tax-class-reduced-rate');
    pick('charge-form-tax-not-taxable');
    expect(screen.getByTestId('charge-form-tax').textContent).toBe('No tax');
    input('Amount', '1');
    click('Add to Cart');
    expect(onApply).toHaveBeenCalledExactlyOnceWith({ kind: 'fee', name: 'Fee', amountMinor: 100,
      taxStatus: 'none', taxClass: 'reduced-rate' });
    pick('charge-form-tax-no-class');
    click('Add to Cart');
    expect(onApply).toHaveBeenCalledTimes(2);
    expect(onApply).toHaveBeenNthCalledWith(2, { kind: 'fee', name: 'Fee', amountMinor: 100,
      taxStatus: undefined, taxClass: undefined });
  });

  it('TS4: omits No tax when lineTax.none is false', () => {
    fee({ lineTax: { none: false, classes: true } });
    fireEvent.click(screen.getByTestId('charge-form-tax'));
    expect(screen.queryByTestId('charge-form-tax-not-taxable')).toBeNull();
    expect(screen.getByTestId('charge-form-tax-no-class')).toBeTruthy();
  });

  it.each([
    ['No tax', { taxStatus: 'none', taxClass: 'zero-rate' }, 'none', 'zero-rate'],
    ['Zero rate', { taxClass: 'zero-rate' }, undefined, 'zero-rate'],
    ['gone', { taxClass: 'gone' }, undefined, 'gone'],
  ] as const)('TS5: an edited fee shows %s and saves its tax settings', (label, tax, taxStatus, taxClass) => {
    const onApply = fee({ initial: { name: 'Bag', amountMinor: 100, ...tax } });
    expect(screen.getByTestId('charge-form-tax').textContent).toBe(label);
    click('Save');
    const call = onApply.mock.calls[0][0];
    expect(call).toMatchObject({ taxStatus, taxClass });
    expect(call).toHaveProperty('taxStatus', taxStatus);
  });

  it.each([
    [{ none: true, classes: false }, classes],
    [{ none: true, classes: true }, []],
  ] as const)('TS6: keeps the No tax switch without available classes (%s, %s)', (lineTax, taxClasses) => {
    fee({ lineTax, taxClasses });
    expect(screen.queryByTestId('charge-form-row-tax')).toBeNull();
    expect(screen.getByRole('switch', { name: 'No tax' })).toBeTruthy();
  });

  it('TS7: inline keeps the Tax class chips and No tax switch', () => {
    fee({ layout: 'inline' });
    expect(screen.queryByTestId('charge-form-tax')).toBeNull();
    expect(screen.getByRole('group', { name: 'Tax class' })).toBeTruthy();
    expect(screen.getByRole('switch', { name: 'No tax' })).toBeTruthy();
  });

  describe.each(['inline', 'dialog'] as const)('TS8: %s payload parity', (layout) => {
    it.each([
      ['default', undefined, undefined],
      ['Reduced rate', undefined, 'reduced-rate'],
      ['Reduced rate then No tax', 'none', 'reduced-rate'],
    ] as const)('sends the same fee for %s', (steps, taxStatus, taxClass) => {
      const onApply = fee({ layout });
      if (steps !== 'default') {
        if (layout === 'dialog') pick('charge-form-tax-class-reduced-rate');
        else click('Reduced rate');
      }
      if (steps === 'Reduced rate then No tax') {
        if (layout === 'dialog') pick('charge-form-tax-not-taxable');
        else fireEvent.click(screen.getByRole('switch', { name: 'No tax' }));
      }
      input('Amount', '1');
      click('Add to Cart');
      expect(onApply).toHaveBeenCalledExactlyOnceWith({ kind: 'fee', name: 'Fee', amountMinor: 100, taxStatus, taxClass });
    });
  });

  it.each([
    ['Zero rate', { taxClass: 'zero-rate' }, 'zero-rate'],
    ['No class', {}, undefined],
  ] as const)('TS9: with lineTax.none false, a saved not-taxable line shows its class, not No tax (%s)', (label, tax, expected) => {
    const onApply = fee({ lineTax: { none: false, classes: true }, initial: { name: 'Bag', amountMinor: 100, taxStatus: 'none', ...tax } });
    const trigger = screen.getByTestId('charge-form-tax');
    expect(trigger.textContent).toBe(label);
    expect(trigger.textContent).not.toBe('No tax');
    click('Save');
    const call = onApply.mock.calls[0][0];
    expect(call).toHaveProperty('taxStatus', 'none');
    expect(call).toHaveProperty('taxClass', expected);
  });
});

describe('ChargeForm', () => {
  it.each([
    ['fee', 'Fee Name', 'Fee'],
    ['shipping', 'Shipping Method Title', 'Shipping'],
    ['custom', 'Name', 'Product'],
  ] as const)('N1: shows the %s label and placeholder in both layouts', (kind, label, placeholder) => {
    for (const layout of ['inline', 'dialog'] as const) {
      render(<ChargeForm currency="EUR" kind={kind} layout={layout} onApply={vi.fn()} onClose={vi.fn()} />);
      expect(screen.getByText(label)).toBeTruthy();
      expect(screen.getByRole('textbox', { name: label }).getAttribute('placeholder')).toBe(placeholder);
      cleanup();
    }
  });

  it('TOGGLE-ARIA-PRESSED: charge kind switches from fee to shipping', () => {
    render(<ChargeForm currency="EUR" onApply={vi.fn()} onClose={vi.fn()} />);
    const fee = screen.getByRole('button', { name: 'Fee' });
    const shipping = screen.getByRole('button', { name: 'Shipping' });
    expect(fee.getAttribute('aria-pressed')).toBe('true');
    expect(shipping.getAttribute('aria-pressed')).toBe('false');
    expect(fee.getAttribute('aria-selected')).toBeNull();
    expect(shipping.getAttribute('aria-selected')).toBeNull();
    click('Shipping');
    expect(fee.getAttribute('aria-pressed')).toBe('false');
    expect(shipping.getAttribute('aria-pressed')).toBe('true');
    expect(fee.getAttribute('aria-selected')).toBeNull();
    expect(shipping.getAttribute('aria-selected')).toBeNull();
  });

  it('N2: switching kinds updates the label and placeholder and keeps the typed name', () => {
    render(<ChargeForm currency="EUR" onApply={vi.fn()} onClose={vi.fn()} />);
    input('Fee Name', 'Bag');
    click('Shipping');
    const shipping = screen.getByRole<HTMLInputElement>('textbox', { name: 'Shipping Method Title' });
    expect(shipping.getAttribute('placeholder')).toBe('Shipping');
    expect(shipping.value).toBe('Bag');
    click('Custom item');
    const custom = screen.getByRole<HTMLInputElement>('textbox', { name: 'Name' });
    expect(custom.getAttribute('placeholder')).toBe('Product');
    expect(custom.value).toBe('Bag');
  });

  it('N3: names the inline edit group and prefills the shipping title', () => {
    render(<ChargeForm currency="EUR" kind="shipping" initial={{ name: 'Courier', amountMinor: 500 }} onApply={vi.fn()} onClose={vi.fn()} />);
    expect(screen.getByRole<HTMLInputElement>('textbox', { name: 'Shipping Method Title' }).value).toBe('Courier');
    expect(screen.getByRole('group', { name: 'Edit Courier' })).toBeTruthy();
  });

  it('N4: names the inline fee group Add fee', () => {
    render(<ChargeForm currency="EUR" kind="fee" onApply={vi.fn()} onClose={vi.fn()} />);
    expect(screen.getByRole('group', { name: 'Add fee' })).toBeTruthy();
  });

  it.each([['Fee', 'fee'], ['Shipping', 'shipping'], ['Custom item', 'custom']] as const)('applies %s and closes', (label, kind) => {
    const onApply = vi.fn().mockReturnValue(null);
    const onClose = vi.fn();
    render(<ChargeForm currency="EUR" onApply={onApply} onClose={onClose} />);
    click(label);
    expect(screen.getByRole('button', { name: label }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByRole('button', { name: label }).getAttribute('aria-selected')).toBeNull();
    input(NAME_LABEL[kind], ' Wrapping ');
    input('Amount', '1,50');
    click('Add to Cart');
    expect(onApply).toHaveBeenCalledExactlyOnceWith({ kind, name: 'Wrapping', amountMinor: 150,
      taxStatus: undefined, taxClass: undefined });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it.each([['fee', 'Add fee'], ['shipping', 'Add shipping'], ['custom', 'Add custom item']] as const)(
    'with kind %s, applies that kind without the kind row', (kind, name) => {
      const onApply = vi.fn().mockReturnValue(null);
      render(<ChargeForm currency="EUR" kind={kind} onApply={onApply} onClose={() => {}} />);
      for (const label of ['Fee', 'Shipping', 'Custom item']) expect(screen.queryByRole('button', { name: label })).toBeNull();
      expect(screen.getByRole('group', { name })).toBeTruthy();
      input(NAME_LABEL[kind], 'Wrapping');
      input('Amount', '1');
      click('Add to Cart');
      expect(onApply).toHaveBeenCalledExactlyOnceWith({ kind, name: 'Wrapping', amountMinor: 100,
        taxStatus: undefined, taxClass: undefined });
    });

  it('shows the store shipping tax notice for kind shipping', () => {
    render(<ChargeForm currency="EUR" kind="shipping" shippingTaxFromStore onApply={() => null} onClose={() => {}} />);
    expect(screen.getByText("Shipping is taxed at the store's shipping tax class.")).toBeTruthy();
  });

  it('without kind, is named Add charge and shows the kind row', () => {
    render(<ChargeForm currency="EUR" onApply={() => null} onClose={() => {}} />);
    expect(screen.getByRole('group', { name: 'Add charge' })).toBeTruthy();
    for (const label of ['Fee', 'Shipping', 'Custom item']) expect(screen.getByRole('button', { name: label })).toBeTruthy();
  });

  it.each([
    ['Bag', '', 'Enter a price.'], ['Bag', 'abc', 'Enter a number.'],
    ['Bag', '-1', 'A fee cannot be negative. Use Add Discount instead.'], ['Bag', '1.234', 'Use at most 2 decimal places.'],
  ])('rejects name %s and amount %s', (name, amount, message) => {
    const onApply = vi.fn();
    const onClose = vi.fn();
    render(<ChargeForm currency="EUR" onApply={onApply} onClose={onClose} />);
    input('Fee Name', name);
    input('Amount', amount);
    click('Add to Cart');
    expect(screen.getByRole('alert').textContent).toBe(message);
    expect(onApply).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("a blank name applies the kind's v2 default", () => {
    for (const [kind, name] of [['fee', 'Fee'], ['shipping', 'Shipping'], ['custom', 'Product']] as const) {
      const onApply = vi.fn().mockReturnValue(null);
      render(<ChargeForm currency="EUR" kind={kind} onApply={onApply} onClose={() => {}} />);
      input(NAME_LABEL[kind], ' ');
      input('Amount', '1');
      click('Add to Cart');
      expect(onApply).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ kind, name }));
      cleanup();
    }
  });

  it("a fee refuses a negative amount with v2's message", () => {
    for (const [kind, message] of [['fee', 'A fee cannot be negative. Use Add Discount instead.'],
      ['shipping', 'Enter a price of 0 or more.']] as const) {
      const onApply = vi.fn().mockReturnValue(null);
      render(<ChargeForm currency="EUR" kind={kind} onApply={onApply} onClose={() => {}} />);
      input(NAME_LABEL[kind], 'Bag');
      input('Amount', '-2');
      click('Add to Cart');
      expect(screen.getByRole('alert').textContent).toBe(message);
      expect(onApply).not.toHaveBeenCalled();
      cleanup();
    }
  });

  it('a zero fee is refused, zero shipping and a zero custom item apply', () => {
    for (const kind of ['fee', 'shipping', 'custom'] as const) {
      const onApply = vi.fn().mockReturnValue(null);
      render(<ChargeForm currency="EUR" kind={kind} onApply={onApply} onClose={() => {}} />);
      input(NAME_LABEL[kind], 'Bag');
      input('Amount', '0');
      click('Add to Cart');
      if (kind === 'fee') {
        expect(screen.getByRole('alert').textContent).toBe('Enter an amount greater than zero');
        expect(onApply).not.toHaveBeenCalled();
      } else expect(onApply).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ kind, amountMinor: 0 }));
      cleanup();
    }
  });

  it.each([undefined, { none: false, classes: true }, { none: true, classes: false }])('gates No tax on lineTax.none (%s)', (lineTax) => {
    render(<ChargeForm currency="EUR" lineTax={lineTax} onApply={() => null} onClose={() => {}} />);
    expect(Boolean(screen.queryByRole('switch', { name: 'No tax' }))).toBe(lineTax?.none === true);
  });

  it.each([
    [undefined, taxClasses, false], [{ none: true, classes: false }, taxClasses, false],
    [{ none: true, classes: true }, undefined, false], [{ none: true, classes: true }, [], false],
    [{ none: true, classes: true }, taxClasses, true],
  ] as const)('gates the class picker on the capability and entries (%s, %s)', (lineTax, classes, shown) => {
    render(<ChargeForm currency="EUR" lineTax={lineTax} taxClasses={classes} onApply={() => null} onClose={() => {}} />);
    expect(Boolean(screen.queryByRole('group', { name: 'Tax class' }))).toBe(shown);
    if (shown) {
      expect(screen.getByRole('button', { name: 'No class' }).getAttribute('aria-pressed')).toBe('true');
      expect(screen.getByRole('button', { name: 'No class' }).getAttribute('aria-selected')).toBeNull();
    }
  });

  it('TOGGLE-ARIA-PRESSED: charge tax class switches from No class to Reduced', () => {
    render(<ChargeForm currency="EUR" lineTax={{ none: true, classes: true }} taxClasses={taxClasses}
      onApply={vi.fn().mockReturnValue(null)} onClose={() => {}} />);
    const noClass = screen.getByRole('button', { name: 'No class' });
    const reduced = screen.getByRole('button', { name: 'Reduced' });
    expect(noClass.getAttribute('aria-pressed')).toBe('true');
    expect(reduced.getAttribute('aria-pressed')).toBe('false');
    expect(noClass.getAttribute('aria-selected')).toBeNull();
    expect(reduced.getAttribute('aria-selected')).toBeNull();
    click('Reduced');
    expect(noClass.getAttribute('aria-pressed')).toBe('false');
    expect(reduced.getAttribute('aria-pressed')).toBe('true');
    expect(noClass.getAttribute('aria-selected')).toBeNull();
    expect(reduced.getAttribute('aria-selected')).toBeNull();
  });

  it('applies the selected tax status and class, and returns to the standard defaults', () => {
    const onApply = vi.fn().mockReturnValue(null);
    render(<ChargeForm currency="EUR" lineTax={{ none: true, classes: true }} taxClasses={taxClasses}
      onApply={onApply} onClose={() => {}} />);
    input('Fee Name', 'Bag');
    input('Amount', '1');
    fireEvent.click(screen.getByRole('switch', { name: 'No tax' }));
    click('Reduced');
    expect(screen.getByRole('switch', { name: 'No tax' }).getAttribute('aria-checked')).toBe('true');
    expect(screen.getByRole('button', { name: 'Reduced' }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByRole('button', { name: 'Reduced' }).getAttribute('aria-selected')).toBeNull();
    click('Add to Cart');
    expect(onApply).toHaveBeenLastCalledWith({ kind: 'fee', name: 'Bag', amountMinor: 100, taxStatus: 'none', taxClass: 'reduced' });
    fireEvent.click(screen.getByRole('switch', { name: 'No tax' }));
    click('No class');
    expect(screen.getByRole('switch', { name: 'No tax' }).getAttribute('aria-checked')).toBe('false');
    expect(screen.getByRole('button', { name: 'Reduced' }).getAttribute('aria-pressed')).toBe('false');
    expect(screen.getByRole('button', { name: 'Reduced' }).getAttribute('aria-selected')).toBeNull();
    click('Add to Cart');
    expect(onApply).toHaveBeenLastCalledWith({ kind: 'fee', name: 'Bag', amountMinor: 100, taxStatus: undefined, taxClass: undefined });
  });

  it('hides and omits tax overrides for shipping taxed by the store', () => {
    const onApply = vi.fn().mockReturnValue(null);
    render(<ChargeForm currency="EUR" lineTax={{ none: true, classes: true }} taxClasses={taxClasses}
      shippingTaxFromStore onApply={onApply} onClose={() => {}} />);
    fireEvent.click(screen.getByRole('switch', { name: 'No tax' }));
    click('Reduced');
    click('Shipping');
    expect(screen.queryByRole('switch', { name: 'No tax' })).toBeNull();
    expect(screen.queryByRole('group', { name: 'Tax class' })).toBeNull();
    expect(screen.getByText("Shipping is taxed at the store's shipping tax class.")).toBeTruthy();
    input('Shipping Method Title', 'Delivery');
    input('Amount', '2');
    click('Add to Cart');
    expect(onApply).toHaveBeenCalledExactlyOnceWith({ kind: 'shipping', name: 'Delivery', amountMinor: 200,
      taxStatus: undefined, taxClass: undefined });
    click('Custom item');
    expect(screen.getByRole('switch', { name: 'No tax' })).toBeTruthy();
    expect(screen.getByRole('group', { name: 'Tax class' })).toBeTruthy();
    expect(screen.queryByText("Shipping is taxed at the store's shipping tax class.")).toBeNull();
  });

  describe('No tax on store-taxed shipping with shippingNoTax (#1115)', () => {
    const STORE_NOTE = "Shipping is taxed at the store's shipping tax class.";
    const noTax = () => screen.getByRole('switch', { name: 'No tax' });
    const mountShipping = (props: Partial<ChargeFormProps> = {}) => {
      const onApply = vi.fn().mockReturnValue(null);
      render(<ChargeForm currency="EUR" kind="shipping" shippingTaxFromStore shippingNoTax {...props} onApply={onApply} onClose={() => {}} />);
      return onApply;
    };

    it('C1: shows the No tax switch and no Tax class group, and sends taxStatus none', () => {
      const onApply = mountShipping();
      expect(noTax()).toBeTruthy();
      expect(screen.queryByRole('group', { name: 'Tax class' })).toBeNull();
      input('Shipping Method Title', 'Delivery');
      input('Amount', '2');
      fireEvent.click(noTax());
      click('Add to Cart');
      expect(onApply).toHaveBeenCalledExactlyOnceWith({ kind: 'shipping', name: 'Delivery', amountMinor: 200,
        taxStatus: 'none', taxClass: undefined });
    });

    it('C2: applied without toggling, the line stays taxable', () => {
      const onApply = mountShipping();
      input('Shipping Method Title', 'Delivery');
      input('Amount', '2');
      click('Add to Cart');
      expect(onApply).toHaveBeenCalledExactlyOnceWith({ kind: 'shipping', name: 'Delivery', amountMinor: 200,
        taxStatus: undefined, taxClass: undefined });
    });

    it('C3: an untaxed line opens with the switch on, and toggled off it applies taxable', () => {
      const onApply = mountShipping({ initial: { name: 'Courier', amountMinor: 500, taxStatus: 'none' } });
      expect(noTax().getAttribute('aria-checked')).toBe('true');
      fireEvent.click(noTax());
      click('Save');
      expect(onApply).toHaveBeenCalledExactlyOnceWith({ kind: 'shipping', name: 'Courier', amountMinor: 500,
        taxStatus: undefined, taxClass: undefined });
    });

    it('C4: the store notice shows while No tax is off and is gone once it is on', () => {
      mountShipping();
      expect(screen.getByText(STORE_NOTE)).toBeTruthy();
      fireEvent.click(noTax());
      expect(screen.queryByText(STORE_NOTE)).toBeNull();
      fireEvent.click(noTax());
      expect(screen.getByText(STORE_NOTE)).toBeTruthy();
    });

    it('C5: without kind the form opens on Fee with no No tax switch; Shipping shows it', () => {
      mountShipping({ kind: undefined });
      expect(screen.getByRole('button', { name: 'Fee' }).getAttribute('aria-pressed')).toBe('true');
      expect(screen.getByRole('button', { name: 'Fee' }).getAttribute('aria-selected')).toBeNull();
      expect(screen.queryByRole('switch', { name: 'No tax' })).toBeNull();
      click('Shipping');
      expect(noTax()).toBeTruthy();
    });

    it("C6: turning No tax on keeps the line's own tax class", () => {
      const onApply = mountShipping({ lineTax: { none: true, classes: true },
        initial: { name: 'Delivery', amountMinor: 200, taxClass: 'reduced-rate' } });
      fireEvent.click(noTax());
      click('Save');
      expect(onApply).toHaveBeenCalledExactlyOnceWith({ kind: 'shipping', name: 'Delivery', amountMinor: 200,
        taxStatus: 'none', taxClass: 'reduced-rate' });
    });

    it('C7: without shippingTaxFromStore, No tax follows lineTax.none, not shippingNoTax', () => {
      mountShipping({ shippingTaxFromStore: undefined, lineTax: { none: false, classes: true }, taxClasses });
      expect(screen.queryByRole('switch', { name: 'No tax' })).toBeNull();
      expect(screen.getByRole('group', { name: 'Tax class' })).toBeTruthy();
    });
  });

  it('shows a refusal inline and closes only on Cancel', () => {
    const onApply = vi.fn().mockReturnValue('This sale is being saved. Retry to finish it.');
    const onClose = vi.fn();
    render(<ChargeForm currency="EUR" onApply={onApply} onClose={onClose} />);
    input('Fee Name', 'Bag');
    input('Amount', '1');
    click('Add to Cart');
    expect(screen.getByRole('alert').textContent).toBe('This sale is being saved. Retry to finish it.');
    expect(onClose).not.toHaveBeenCalled();
    click('Cancel');
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onApply).toHaveBeenCalledTimes(1);
  });

  it.each(['inline', 'dialog'] as const)('KEEP-OPEN: %s stays open with its values when onApply returns false', (layout) => {
    const onApply = vi.fn<ChargeFormProps['onApply']>().mockReturnValue(false);
    const onClose = vi.fn();
    render(<><ChargeForm currency="EUR" kind="fee" layout={layout} onApply={onApply} onClose={onClose} /><PortalHost /></>);
    input('Fee Name', 'Bag');
    input('Amount', '2,50');
    click('Add to Cart');
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole<HTMLInputElement>('textbox', { name: 'Fee Name' }).value).toBe('Bag');
    expect(screen.getByRole<HTMLInputElement>('textbox', { name: 'Amount' }).value).toBe('2,50');
    expect(screen.queryByRole('alert')).toBeNull();
    click('Add to Cart');
    expect(onApply).toHaveBeenCalledTimes(2);
    expect(onApply.mock.calls[1]).toEqual(onApply.mock.calls[0]);
  });

  it('KEEP-OPEN: false clears an earlier refusal and a later null closes', () => {
    const onApply = vi.fn()
      .mockReturnValueOnce('This sale is being saved. Retry to finish it.')
      .mockReturnValueOnce(false)
      .mockReturnValueOnce(null);
    const onClose = vi.fn();
    render(<ChargeForm currency="EUR" kind="fee" layout="inline" onApply={onApply} onClose={onClose} />);
    input('Fee Name', 'Bag');
    input('Amount', '2,50');
    click('Add to Cart');
    expect(screen.getByRole('alert').textContent).toBe('This sale is being saved. Retry to finish it.');
    click('Add to Cart');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole<HTMLInputElement>('textbox', { name: 'Fee Name' }).value).toBe('Bag');
    expect(screen.getByRole<HTMLInputElement>('textbox', { name: 'Amount' }).value).toBe('2,50');
    click('Add to Cart');
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("shows visible name and Amount labels, translatable by the app's catalogue", () => {
    render(<ChargeForm currency="EUR" onApply={() => null} onClose={() => {}} />);
    for (const name of ['Fee Name', 'Amount']) expect(screen.getByText(name)).toBeTruthy();
    for (const name of ['Fee Name', 'Amount']) expect(screen.getByRole('textbox', { name })).toBeTruthy();
    cleanup();
    render(<I18nProvider locale="fr" resources={{ fr: { 'pos_cart.fee_name': 'Nom des frais', 'common.amount': 'Montant' } }}>
      <ChargeForm currency="EUR" onApply={() => null} onClose={() => {}} /></I18nProvider>);
    for (const name of ['Nom des frais', 'Montant']) expect(screen.getByText(name)).toBeTruthy();
    expect(screen.getByRole('textbox', { name: 'Nom des frais' })).toBeTruthy();
    expect(screen.getByRole('textbox', { name: 'Montant' })).toBeTruthy();
  });

  it("shows the sale currency's symbol as the amount affix, never a hard-coded code", () => {
    const onApply = vi.fn().mockReturnValue(null);
    render(<ChargeForm currency="GBP" onApply={onApply} onClose={() => {}} />);
    expect(screen.getByTestId('charge-form-currency').textContent).toBe('£');
    expect(screen.getByRole('textbox', { name: 'Amount' }).hasAttribute('placeholder')).toBe(false);
    for (const currency of ['EUR', '€']) expect(screen.queryByText(currency)).toBeNull();
    input('Fee Name', 'Bag');
    input('Amount', '12.34');
    click('Add to Cart');
    expect(onApply).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ name: 'Bag', amountMinor: 1234 }));
  });

  describe('percent and Amount Includes Tax (vendurepos gap 2.10)', () => {
    const includesTax = () => screen.queryByRole('switch', { name: 'Amount Includes Tax' });
    const unit = (which: 'amount' | 'percent') => fireEvent.click(screen.getByTestId(`charge-form-unit-${which}`));
    const NEGATIVE = 'A fee cannot be negative. Use Add Discount instead.';

    it('F1: without the new props, no % button and no Amount Includes Tax switch', () => {
      render(<ChargeForm currency="EUR" onApply={() => null} onClose={() => {}} />);
      for (const kind of ['Fee', 'Shipping']) {
        click(kind);
        expect(screen.queryByRole('button', { name: '%' })).toBeNull();
        expect(includesTax()).toBeNull();
      }
    });

    it('F2: a fee at % applies amountMinor 0 and the percent, without amountIncludesTax', () => {
      const onApply = vi.fn().mockReturnValue(null);
      render(<ChargeForm currency="EUR" allowPercent onApply={onApply} onClose={() => {}} />);
      expect(screen.getByTestId('charge-form-unit-amount').textContent).toBe('€');
      unit('percent');
      expect(screen.getByTestId('charge-form-unit-percent').getAttribute('aria-pressed')).toBe('true');
      expect(screen.getByTestId('charge-form-unit-percent').getAttribute('aria-selected')).toBeNull();
      expect(screen.getByTestId('charge-form-currency').textContent).toBe('%');
      input('Amount', '12,5');
      click('Add to Cart');
      expect(onApply).toHaveBeenCalledExactlyOnceWith({ kind: 'fee', name: 'Fee', amountMinor: 0, percent: 12.5,
        taxStatus: undefined, taxClass: undefined });
      expect(Object.keys(onApply.mock.calls[0][0])).not.toContain('amountIncludesTax');
    });

    it('F3: leaving Fee hides the toggle and parses the amount as money', () => {
      const onApply = vi.fn().mockReturnValue(null);
      render(<ChargeForm currency="EUR" allowPercent onApply={onApply} onClose={() => {}} />);
      unit('percent');
      click('Shipping');
      expect(screen.queryByRole('button', { name: '%' })).toBeNull();
      input('Amount', '3');
      click('Add to Cart');
      expect(onApply).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ kind: 'shipping', amountMinor: 300 }));
      expect(Object.keys(onApply.mock.calls[0][0])).not.toContain('percent');
    });

    it.each([['', 'Enter an amount greater than zero'], ['0', 'Enter an amount greater than zero'], ['-5', NEGATIVE]])(
      'F4: a percent of %j is refused', (amount, message) => {
        const onApply = vi.fn().mockReturnValue(null);
        render(<ChargeForm currency="EUR" allowPercent onApply={onApply} onClose={() => {}} />);
        unit('percent');
        input('Amount', amount);
        click('Add to Cart');
        expect(screen.getByRole('alert').textContent).toBe(message);
        expect(onApply).not.toHaveBeenCalled();
      });

    it.each([true, false])('F5: with pricesIncludeTax %s, fee and shipping show the switch at the store mode', (store) => {
      const onApply = vi.fn().mockReturnValue(null);
      render(<ChargeForm currency="EUR" pricesIncludeTax={store} onApply={onApply} onClose={() => {}} />);
      for (const kind of ['Fee', 'Shipping']) {
        click(kind);
        expect(includesTax()!.getAttribute('aria-checked')).toBe(String(store));
        input('Amount', '1');
        click('Add to Cart');
        expect(Object.keys(onApply.mock.lastCall![0])).not.toContain('amountIncludesTax');
        fireEvent.click(includesTax()!);
        click('Add to Cart');
        expect(onApply.mock.lastCall![0]).toMatchObject({ amountIncludesTax: !store });
        fireEvent.click(includesTax()!);
      }
      click('Custom item');
      expect(includesTax()).toBeNull();
    });

    it('F6: editing a percent fee starts on % without the switch', () => {
      const onApply = vi.fn().mockReturnValue(null);
      render(<ChargeForm currency="EUR" kind="fee" allowPercent pricesIncludeTax
        initial={{ name: 'Service', amountMinor: 500, percent: 10, amountIncludesTax: false }} onApply={onApply} onClose={() => {}} />);
      expect(screen.getByRole<HTMLInputElement>('textbox', { name: 'Amount' }).value).toBe('10');
      expect(screen.getByTestId('charge-form-unit-percent').getAttribute('aria-pressed')).toBe('true');
      expect(screen.getByTestId('charge-form-unit-percent').getAttribute('aria-selected')).toBeNull();
      expect(includesTax()).toBeNull();
      click('Save');
      expect(onApply.mock.lastCall![0]).toMatchObject({ amountMinor: 0, percent: 10 });
      expect(Object.keys(onApply.mock.lastCall![0])).not.toContain('amountIncludesTax');
      unit('amount');
      expect(includesTax()!.getAttribute('aria-checked')).toBe('false');
      input('Amount', '2');
      click('Save');
      expect(onApply.mock.lastCall![0]).toMatchObject({ amountMinor: 200 });
      expect(Object.keys(onApply.mock.lastCall![0])).not.toContain('percent');
    });

    it("F7: without the new props, an edit keeps the charge's percent and mode", () => {
      const onApply = vi.fn().mockReturnValue(null);
      render(<ChargeForm currency="EUR" kind="fee"
        initial={{ name: 'Service', amountMinor: 500, percent: 10, amountIncludesTax: false }} onApply={onApply} onClose={() => {}} />);
      click('Save');
      expect(onApply.mock.lastCall![0]).toMatchObject({ percent: 10, amountIncludesTax: false });
    });

    it('F8: a fee switched to % hides the switch and sends no amountIncludesTax; back to the amount, it shows again', () => {
      const onApply = vi.fn().mockReturnValue(null);
      render(<ChargeForm currency="EUR" kind="fee" allowPercent pricesIncludeTax={false} onApply={onApply} onClose={() => {}} />);
      fireEvent.click(includesTax()!);
      expect(includesTax()!.getAttribute('aria-checked')).toBe('true');
      unit('percent');
      expect(includesTax()).toBeNull();
      input('Amount', '10');
      click('Add to Cart');
      expect(onApply.mock.lastCall![0]).toMatchObject({ amountMinor: 0, percent: 10 });
      expect(Object.keys(onApply.mock.lastCall![0])).not.toContain('amountIncludesTax');
      unit('amount');
      expect(includesTax()).not.toBeNull();
    });

    it("F9: editing a fee with its own mode to % drops the charge's amountIncludesTax", () => {
      const onApply = vi.fn().mockReturnValue(null);
      render(<ChargeForm currency="EUR" kind="fee" allowPercent pricesIncludeTax={false}
        initial={{ name: 'Wrap', amountMinor: 100, amountIncludesTax: true }} onApply={onApply} onClose={() => {}} />);
      expect(includesTax()!.getAttribute('aria-checked')).toBe('true');
      unit('percent');
      input('Amount', '5');
      click('Save');
      expect(onApply.mock.lastCall![0]).toMatchObject({ amountMinor: 0, percent: 5 });
      expect(Object.keys(onApply.mock.lastCall![0])).not.toContain('amountIncludesTax');
    });
  });
});

describe('ChargeForm reads the store money format (#1086)', () => {
  const DOT = { decimalSeparator: '.', thousandSeparator: ',' };
  const COMMA = { decimalSeparator: ',', thousandSeparator: '.' };
  const mount = (format?: typeof COMMA, props: Partial<ChargeFormProps> = {}) => {
    const onApply = vi.fn().mockReturnValue(null);
    const form = <ChargeForm currency="EUR" {...props} onApply={onApply} onClose={() => {}} />;
    render(format ? <MoneyFormatProvider format={format}>{form}</MoneyFormatProvider> : form);
    return onApply;
  };
  const amount = () => screen.getByRole('textbox', { name: 'Amount' }) as HTMLInputElement;

  it('CF1: COMMA reads a grouped fee', () => {
    const onApply = mount(COMMA);
    input('Amount', '1.234,50');
    click('Add to Cart');
    expect(onApply.mock.lastCall![0]).toMatchObject({ kind: 'fee', amountMinor: 123450 });
  });

  it.each([
    ['CF2', COMMA, 'EUR', '1.234.56'],
    ['CF3', DOT, 'KWD', '0,500'],
  ] as const)('%s: refuses %j in %j %s', (_id, format, currency, text) => {
    const onApply = mount(format, { currency });
    input('Amount', text);
    click('Add to Cart');
    expect(screen.getByRole('alert').textContent).toBe('Enter a number.');
    expect(onApply).not.toHaveBeenCalled();
  });

  it("CF4: without a provider '1,5' is 150 and '1.234,50' is refused", () => {
    const onApply = mount();
    input('Amount', '1,5');
    click('Add to Cart');
    expect(onApply.mock.lastCall![0]).toMatchObject({ amountMinor: 150 });
    cleanup();
    const refused = mount();
    input('Amount', '1.234,50');
    click('Add to Cart');
    expect(screen.getByRole('alert').textContent).toBe('Enter a number.');
    expect(refused).not.toHaveBeenCalled();
  });

  it('CF5: COMMA prefills an edited amount in its separator, so a typed digit is a third decimal place', () => {
    const onApply = mount(COMMA, { initial: { name: 'Wrap', amountMinor: 1250 } });
    expect(amount().value).toBe('12,50');
    input('Amount', amount().value + '5');
    click('Save');
    expect(screen.getByRole('alert').textContent).toBe('Use at most 2 decimal places.');
    expect(onApply).not.toHaveBeenCalled();
  });

  it('CF6: COMMA reads a grouped negative fee as negative', () => {
    const onApply = mount(COMMA);
    input('Amount', '-1.234,50');
    click('Add to Cart');
    expect(screen.getByRole('alert').textContent).toBe('A fee cannot be negative. Use Add Discount instead.');
    expect(onApply).not.toHaveBeenCalled();
  });

  describe('submit label', () => {
    it('L1: reads Add to Cart when adding', () => {
      mount();
      expect(screen.getByRole('button', { name: 'Add to Cart' })).toBeTruthy();
      expect(screen.queryByRole('button', { name: 'Apply' })).toBeNull();
      expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
    });

    it('L2: reads Save when editing', () => {
      mount(undefined, { initial: { name: 'Wrap', amountMinor: 100 } });
      expect(screen.getByRole('button', { name: 'Save' })).toBeTruthy();
      expect(screen.queryByRole('button', { name: 'Add to Cart' })).toBeNull();
      expect(screen.queryByRole('button', { name: 'Apply' })).toBeNull();
    });

    it('L3: reads the add label from the app catalogue', () => {
      render(<I18nProvider locale="en" resources={{ en: { 'common.add_to_cart': 'Into the cart' } }}>
        <ChargeForm currency="EUR" onApply={() => null} onClose={() => {}} /></I18nProvider>);
      expect(screen.getByRole('button', { name: 'Into the cart' })).toBeTruthy();
    });
  });

  describe('SKU row', () => {
    const sku = (props: Partial<ChargeFormProps> = {}) => {
      const onApply = vi.fn().mockReturnValue(null);
      render(<ChargeForm currency="EUR" kind="custom" onApply={onApply} onClose={() => {}} {...props} />);
      return onApply;
    };
    const addRow = () => screen.queryByTestId('charge-form-add-sku');
    const field = () => screen.queryByTestId('charge-form-sku-input');

    it('K-CAP1: a SKU over the cap is refused without applying', () => {
      const onApply = sku({ sku: true, skuMaxLength: 4 });
      fireEvent.click(addRow()!);
      input('SKU', 'ABCDE');
      input('Name', 'Gift');
      input('Amount', '2');
      click('Add to Cart');
      expect(onApply).not.toHaveBeenCalled();
      expect(screen.getByText('Use at most 4 characters for the SKU.')).toBeTruthy();
      expect(screen.getByRole('alert').textContent).toBe('Use at most 4 characters for the SKU.');
    });

    it('K-CAP2: a trimmed SKU at the cap is applied', () => {
      const onApply = sku({ sku: true, skuMaxLength: 4 });
      fireEvent.click(addRow()!);
      input('SKU', ' ABCD ');
      input('Name', 'Gift');
      input('Amount', '2');
      click('Add to Cart');
      expect(onApply).toHaveBeenCalledWith(expect.objectContaining({ sku: 'ABCD' }));
    });

    it('K-CAP3: a hidden initial SKU is kept even when longer than the cap', () => {
      const onApply = sku({ skuMaxLength: 2, initial: { name: 'Bag', amountMinor: 100, sku: 'LONGSKU' } });
      click('Save');
      expect(onApply).toHaveBeenCalledWith(expect.objectContaining({ sku: 'LONGSKU' }));
    });

    it('K-CAP4: a visible, unchanged initial SKU over the cap is refused', () => {
      const onApply = sku({ sku: true, skuMaxLength: 2, initial: { name: 'Bag', amountMinor: 100, sku: 'LONGSKU' } });
      expect(screen.getByDisplayValue('LONGSKU')).toBeTruthy();
      click('Save');
      expect(onApply).not.toHaveBeenCalled();
      expect(screen.getByText('Use at most 2 characters for the SKU.')).toBeTruthy();
    });

    it('K-CAP5: with sku and no skuMaxLength, a SKU over 64 is refused', () => {
      const onApply = sku({ sku: true });
      fireEvent.click(addRow()!);
      input('SKU', 'C'.repeat(65));
      input('Amount', '2');
      click('Add to Cart');
      expect(onApply).not.toHaveBeenCalled();
      expect(screen.getByRole('alert').textContent).toBe('Use at most 64 characters for the SKU.');
    });

    it('K-CAP6: a name over 255 is refused without applying', () => {
      const onApply = sku();
      input('Name', 'N'.repeat(256));
      input('Amount', '2');
      click('Add to Cart');
      expect(onApply).not.toHaveBeenCalled();
      expect(screen.getByRole('alert').textContent).toBe('Use at most 255 characters for the name.');
    });

    it('K-CAP7: a name of 255 is applied', () => {
      const onApply = sku();
      const name = 'N'.repeat(255);
      input('Name', name);
      input('Amount', '2');
      click('Add to Cart');
      expect(onApply).toHaveBeenCalledWith(expect.objectContaining({ name }));
    });

    it('K-CAP8: an unchanged initial name over 255 is applied', () => {
      const name = 'F'.repeat(300);
      const onApply = sku({ kind: 'fee', initial: { name, amountMinor: 100 } });
      input('Amount', '2');
      click('Save');
      expect(onApply).toHaveBeenCalledWith(expect.objectContaining({ name }));
      expect(screen.queryByRole('alert')).toBeNull();
    });

    it('K-CAP8b: an unchanged padded initial name over 255 is applied', () => {
      const name = ' ' + 'F'.repeat(300) + ' ';
      const onApply = sku({ kind: 'fee', initial: { name, amountMinor: 100 } });
      input('Amount', '2');
      click('Save');
      expect(onApply).toHaveBeenCalledWith(expect.objectContaining({ name: 'F'.repeat(300) }));
      expect(screen.queryByRole('alert')).toBeNull();
    });

    it('K-CAP9: an edited name over 255 is refused even when the initial name was long', () => {
      const onApply = sku({ kind: 'fee', initial: { name: 'F'.repeat(300), amountMinor: 100 } });
      input('Fee Name', 'G'.repeat(256));
      click('Save');
      expect(onApply).not.toHaveBeenCalled();
      expect(screen.getByRole('alert').textContent).toBe('Use at most 255 characters for the name.');
    });

    it('K-CAP10: a name of 255 with surrounding spaces is applied', () => {
      const onApply = sku();
      const name = 'N'.repeat(255);
      input('Name', '  ' + name + '  ');
      input('Amount', '2');
      click('Add to Cart');
      expect(onApply).toHaveBeenCalledWith(expect.objectContaining({ name }));
    });

    it('K1: the add-row opens the field and the trimmed SKU is sent', () => {
      const onApply = sku({ sku: true });
      expect(addRow()).toBeTruthy();
      expect(field()).toBeNull();
      fireEvent.click(addRow()!);
      expect(field()).toBeTruthy();
      expect(addRow()).toBeNull();
      fireEvent.change(field()!, { target: { value: ' MISC-1 ' } });
      input('Name', 'Gift');
      input('Amount', '2');
      click('Add to Cart');
      expect(onApply.mock.calls[0][0]).toMatchObject({ kind: 'custom', name: 'Gift', amountMinor: 200, sku: 'MISC-1' });
    });

    it('K2: a closed or blank field sends no sku key', () => {
      const closed = sku({ sku: true });
      input('Amount', '2');
      click('Add to Cart');
      expect(closed.mock.calls[0][0]).not.toHaveProperty('sku');
      cleanup();
      const blank = sku({ sku: true });
      fireEvent.click(addRow()!);
      fireEvent.change(field()!, { target: { value: '  ' } });
      input('Amount', '2');
      click('Add to Cart');
      expect(blank.mock.calls[0][0]).not.toHaveProperty('sku');
    });

    it('K3: the fee kind has no add-row', () => {
      sku({ sku: true, kind: 'fee' });
      expect(addRow()).toBeNull();
    });

    it('K4: without sku there is no add-row', () => {
      sku();
      expect(addRow()).toBeNull();
    });

    it('K5: an edited charge with a SKU opens the field and saves it unchanged', () => {
      const onApply = sku({ sku: true, initial: { name: 'Gift wrap', amountMinor: 200, sku: 'GW-1' } });
      expect(addRow()).toBeNull();
      expect((field() as HTMLInputElement).value).toBe('GW-1');
      click('Save');
      expect(onApply.mock.calls[0][0]).toMatchObject({ sku: 'GW-1' });
    });

    it('K6: without sku, an edited charge keeps its own SKU', () => {
      const onApply = sku({ initial: { name: 'Gift wrap', amountMinor: 200, sku: 'GW-1' } });
      expect(addRow()).toBeNull();
      click('Save');
      expect(onApply.mock.calls[0][0]).toMatchObject({ sku: 'GW-1' });
    });
  });

  describe('virtual and downloadable', () => {
    it('v1: a host without either prop gets the original charge', () => {
      const onApply = mount(undefined, { kind: 'custom' });
      expect(screen.queryByTestId('charge-form-add-virtual')).toBeNull();
      expect(screen.queryByTestId('charge-form-add-downloadable')).toBeNull();
      input('Amount', '2');
      click('Add to Cart');
      expect(onApply.mock.calls[0][0]).toStrictEqual({ kind: 'custom', name: 'Product', amountMinor: 200,
        taxStatus: undefined, taxClass: undefined });
      expect(onApply.mock.calls[0][0]).not.toHaveProperty('virtual');
      expect(onApply.mock.calls[0][0]).not.toHaveProperty('downloadable');
    });

    it('v2: adding Virtual opens the switch on and sends true', () => {
      const onApply = mount(undefined, { kind: 'custom', virtual: true });
      click('+ Virtual');
      expect(screen.getByRole('switch', { name: 'Virtual', checked: true })).toBe(screen.getByTestId('charge-form-virtual'));
      input('Amount', '2');
      click('Add to Cart');
      expect(onApply.mock.calls[0][0]).toHaveProperty('virtual', true);
      expect(onApply.mock.calls[0][0]).not.toHaveProperty('downloadable');
    });

    it('v3: removing Virtual closes the row and sends false', () => {
      const onApply = mount(undefined, { kind: 'custom', virtual: true });
      click('+ Virtual');
      click('Remove Virtual');
      expect(screen.getByTestId('charge-form-add-virtual')).toBeTruthy();
      expect(screen.queryByRole('switch', { name: 'Virtual' })).toBeNull();
      input('Amount', '2');
      click('Add to Cart');
      expect(onApply.mock.calls[0][0]).toHaveProperty('virtual', false);
    });

    it('v4: switching Virtual off keeps the row open and sends false', () => {
      const onApply = mount(undefined, { kind: 'custom', virtual: true });
      click('+ Virtual');
      fireEvent.click(screen.getByTestId('charge-form-virtual'));
      expect(screen.getByRole('switch', { name: 'Virtual', checked: false })).toBeTruthy();
      input('Amount', '2');
      click('Add to Cart');
      expect(onApply.mock.calls[0][0]).toHaveProperty('virtual', false);
    });

    it('v5: Downloadable follows SKU and Virtual, adds on and removes to false', () => {
      const onApply = mount(undefined, { kind: 'custom', sku: true, virtual: true, downloadable: true });
      expect(screen.getAllByTestId(/^charge-form-add-/).map(row => row.getAttribute('data-testid')))
        .toEqual(['charge-form-add-sku', 'charge-form-add-virtual', 'charge-form-add-downloadable']);
      click('+ Downloadable');
      expect(screen.getByRole('switch', { name: 'Downloadable', checked: true })).toBe(screen.getByTestId('charge-form-downloadable'));
      input('Amount', '2');
      click('Add to Cart');
      expect(onApply.mock.calls[0][0]).toHaveProperty('downloadable', true);
      expect(onApply.mock.calls[0][0]).not.toHaveProperty('virtual');
      click('Remove Downloadable');
      expect(screen.getByTestId('charge-form-add-downloadable')).toBeTruthy();
      expect(screen.queryByRole('switch', { name: 'Downloadable' })).toBeNull();
      click('Add to Cart');
      expect(onApply.mock.calls[1][0]).toHaveProperty('downloadable', false);
    });

    it.each([true, false])('v6: keeps initial values with the controls enabled: %s', (enabled) => {
      const initial = { name: 'Gift', amountMinor: 200, virtual: true, downloadable: false };
      const onApply = mount(undefined, { kind: 'custom', initial, ...(enabled ? { virtual: true, downloadable: true } : {}) });
      if (enabled) {
        expect(screen.getByRole('switch', { name: 'Virtual', checked: true })).toBeTruthy();
        expect(screen.getByTestId('charge-form-add-downloadable')).toBeTruthy();
      } else {
        expect(screen.queryByTestId('charge-form-virtual')).toBeNull();
      }
      click('Save');
      expect(onApply.mock.calls[0][0]).toMatchObject({ virtual: true, downloadable: false });
    });

    it.each(['fee', 'shipping'] as const)('v7: the %s kind never offers the rows', (kind) => {
      mount(undefined, { kind, virtual: true, downloadable: true });
      expect(screen.queryByTestId('charge-form-add-virtual')).toBeNull();
      expect(screen.queryByTestId('charge-form-add-downloadable')).toBeNull();
      expect(screen.queryByRole('switch', { name: 'Virtual' })).toBeNull();
      expect(screen.queryByRole('switch', { name: 'Downloadable' })).toBeNull();
    });

    it('v8: a row added on Custom item does not ride on a fee after switching kind', () => {
      const onApply = mount(undefined, { virtual: true, downloadable: true });
      click('Custom item');
      click('+ Virtual');
      click('Fee');
      input('Amount', '2');
      click('Add to Cart');
      expect(onApply.mock.calls[0][0]).toMatchObject({ kind: 'fee' });
      expect(onApply.mock.calls[0][0]).not.toHaveProperty('virtual');
      expect(onApply.mock.calls[0][0]).not.toHaveProperty('downloadable');
    });
  });

  describe('shipping method (D7)', () => {
    const methods = [{ id: 'flat_rate', label: 'Flat rate' }, { id: 'local_pickup', label: 'Local pickup' }];
    const ship = (props: Partial<ChargeFormProps> = {}) => {
      const onApply = vi.fn().mockReturnValue(null);
      render(<><ChargeForm currency="EUR" kind="shipping" onApply={onApply} onClose={() => {}} {...props} /><PortalHost /></>);
      return onApply;
    };
    const trigger = () => screen.queryByTestId('charge-form-method');

    it('(a) the picked method goes to onApply as methodId', () => {
      const onApply = ship({ shippingMethods: methods });
      expect(screen.getByText('Shipping Method')).toBeTruthy();
      expect(trigger()!.textContent).toBe('Select Shipping Method');
      fireEvent.click(trigger()!);
      fireEvent.click(screen.getByTestId('charge-form-method-flat_rate'));
      expect(trigger()!.textContent).toBe('Flat rate');
      input('Amount', '5');
      click('Add to Cart');
      expect(onApply).toHaveBeenCalledExactlyOnceWith({ kind: 'shipping', name: 'Shipping', amountMinor: 500,
        taxStatus: undefined, taxClass: undefined, methodId: 'flat_rate' });
    });

    it('(b) with no pick, onApply gets no methodId key', () => {
      const onApply = ship({ shippingMethods: methods });
      input('Amount', '5');
      click('Add to Cart');
      expect(onApply.mock.calls[0][0]).not.toHaveProperty('methodId');
    });

    it('(c) without shippingMethods, no select and no methodId key', () => {
      const onApply = ship();
      expect(trigger()).toBeNull();
      input('Amount', '5');
      click('Add to Cart');
      expect(onApply).toHaveBeenCalledExactlyOnceWith({ kind: 'shipping', name: 'Shipping', amountMinor: 500,
        taxStatus: undefined, taxClass: undefined });
      expect(onApply.mock.calls[0][0]).not.toHaveProperty('methodId');
    });

    it('M6: an empty shippingMethods list shows no select and omits the methodId key', () => {
      const onApply = ship({ shippingMethods: [] });
      expect(trigger()).toBeNull();
      input('Amount', '5');
      click('Add to Cart');
      expect(onApply.mock.calls[0][0]).not.toHaveProperty('methodId');
    });

    it('(d) the fee kind shows no select', () => {
      const onApply = ship({ kind: 'fee', shippingMethods: methods });
      expect(trigger()).toBeNull();
      input('Amount', '5');
      click('Add to Cart');
      expect(onApply.mock.calls[0][0]).not.toHaveProperty('methodId');
    });

    it('(e) an edited line shows its method and saves it unchanged', () => {
      const onApply = ship({ shippingMethods: methods, initial: { name: 'Pickup', amountMinor: 0, methodId: 'local_pickup' } });
      expect(trigger()!.textContent).toBe('Local pickup');
      click('Save');
      expect(onApply.mock.calls[0][0]).toMatchObject({ methodId: 'local_pickup' });
    });

    it('(f) a method the list no longer has shows by its id and is kept', () => {
      const onApply = ship({ shippingMethods: methods, initial: { name: 'Old', amountMinor: 100, methodId: 'gone' } });
      expect(trigger()!.textContent).toBe('gone');
      click('Save');
      expect(onApply.mock.calls[0][0]).toMatchObject({ methodId: 'gone' });
    });

    it('(f2) without shippingMethods, an edited line keeps its own methodId', () => {
      const onApply = ship({ initial: { name: 'Old', amountMinor: 100, methodId: 'flat_rate' } });
      expect(trigger()).toBeNull();
      click('Save');
      expect(onApply.mock.calls[0][0]).toMatchObject({ methodId: 'flat_rate' });
    });
  });
});

describe('ChargeForm native labels', () => {
  it.each([
    ['fee', 'inline'],
    ['fee', 'dialog'],
    ['shipping', 'inline'],
    ['shipping', 'dialog'],
    ['custom', 'inline'],
    ['custom', 'dialog'],
  ] as const)('NL1: the %s name input matches its visible label in the %s layout', (kind, layout) => {
    render(<ChargeForm currency="EUR" kind={kind} layout={layout} onApply={vi.fn()} onClose={vi.fn()} />);
    const name = screen.getByRole('textbox', { name: NAME_LABEL[kind] });
    expect(name.getAttribute('aria-label')).toBe(NAME_LABEL[kind]);
  });

  it('NL2: the name input label follows the selected kind', () => {
    render(<ChargeForm currency="EUR" onApply={vi.fn()} onClose={vi.fn()} />);
    expect(screen.getByRole('textbox', { name: NAME_LABEL.fee }).getAttribute('aria-label')).toBe(NAME_LABEL.fee);
    click('Shipping');
    expect(screen.getByRole('textbox', { name: NAME_LABEL.shipping }).getAttribute('aria-label')).toBe(NAME_LABEL.shipping);
    click('Custom item');
    expect(screen.getByRole('textbox', { name: NAME_LABEL.custom }).getAttribute('aria-label')).toBe(NAME_LABEL.custom);
  });

  it('NL3: the amount input is labelled Amount', () => {
    render(<ChargeForm currency="EUR" kind="fee" onApply={vi.fn()} onClose={vi.fn()} />);
    expect(screen.getByRole('textbox', { name: 'Amount' }).getAttribute('aria-label')).toBe('Amount');
  });

  it('NL4: the SKU input is labelled SKU', () => {
    render(<ChargeForm currency="EUR" kind="custom" sku initial={{ name: 'Bag', amountMinor: 100, sku: 'X' }}
      onApply={vi.fn()} onClose={vi.fn()} />);
    expect(screen.getByTestId('charge-form-sku-input').getAttribute('aria-label')).toBe('SKU');
  });

  it('NL5: the method trigger is labelled Shipping Method', () => {
    const methods = [{ id: 'flat_rate', label: 'Flat rate' }, { id: 'local_pickup', label: 'Local pickup' }];
    render(<><ChargeForm currency="EUR" kind="shipping" shippingMethods={methods} onApply={vi.fn()} onClose={vi.fn()} /><PortalHost /></>);
    expect(screen.getByTestId('charge-form-method').getAttribute('aria-label')).toBe('Shipping Method');
  });
});
