import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { formatMoney, MoneyFormatProvider, type MoneyFormat } from '@tallyui/core';
import type { RefundSelection } from '@tallyui/pos';
import { PortalHost } from '@tallyui/primitives';
import { I18nProvider } from '../i18n';
import { RefundForm, type RefundFormProps } from '../order/refund-form';
import { ChargeForm, type ChargeFormProps } from '../sale/charge-form';
import { DiscountForm, parseDiscount } from '../sale/discount-form';
import { plus } from './refund-quantity';

vi.mock('react-native', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react-native')>()),
  useWindowDimensions: () => ({ width: 1280, height: 800, scale: 1, fontScale: 1 }),
}));
// The Confirm press guard reads this clock; here it moves 1 s per read, so every Confirm press lands after the guard.
vi.mock('../lib/clock', () => { let now = 0; return { monotonicNow: () => (now += 1000) }; });

// A barcode scanner in keyboard mode types its digits and then Enter into the focused field.
afterEach(cleanup);

const ISBN = '9780201379624';
const UPC = '036000291452';
const NINES = '9'.repeat(400);
const TOO_LARGE = 'That number is too large. Nothing was changed.';
const DECIMALS = 'Use at most 2 decimal places.';
/** 12,000,000.00: ten times this is above the limit every amount has. */
const LARGE = 1_200_000_000;
const EURO: MoneyFormat = { decimalSeparator: ',', thousandSeparator: '.' };
/** 2 ** 53 + 1 in the store's separators: past the largest safe integer in minor units. */
const UNSAFE = '9.007.199.254.740.993,00';

const alert = () => screen.queryByRole('alert')?.textContent;

describe('ChargeForm', () => {
  const KINDS = ['fee', 'shipping', 'custom'] as const;
  const field = () => screen.getByRole<HTMLInputElement>('textbox', { name: 'Amount' });
  const type = (value: string) => fireEvent.change(field(), { target: { value } });
  const submit = () => fireEvent.click(screen.getByTestId('charge-form-submit'));

  function open({ format, ...props }: Partial<ChargeFormProps> & { format?: MoneyFormat } = {}) {
    const onApply = vi.fn<ChargeFormProps['onApply']>(() => null);
    const onClose = vi.fn();
    render(<MoneyFormatProvider format={format}>
      <ChargeForm currency="USD" kind="fee" onApply={onApply} onClose={onClose} {...props} />
    </MoneyFormatProvider>);
    return { onApply, onClose };
  }
  type Form = ReturnType<typeof open>;

  function refused({ onApply, onClose }: Form, typed: string, message = TOO_LARGE) {
    expect(alert()).toBe(message);
    expect(field().value).toBe(typed);
    expect(onApply).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  }
  function applied({ onApply, onClose }: Form, amountMinor: number) {
    expect(alert()).toBeUndefined();
    expect(onApply).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ amountMinor }));
    expect(onClose).toHaveBeenCalledOnce();
  }

  it.each(KINDS.flatMap((kind) => [['D1', kind, ISBN], ['D2', kind, UPC]] as const))('%s: a %s of %s is refused, by Add and by Enter', (_, kind, code) => {
    const form = open({ kind });
    type(code);
    submit();
    refused(form, code);
    cleanup();
    const scanned = open({ kind });
    type(code);
    fireEvent.keyDown(field(), { key: 'Enter' });
    refused(scanned, code);
  });

  it('D3: the largest fee is applied and one cent more is refused', () => {
    const most = open();
    type('9999999.99');
    submit();
    applied(most, 999_999_999);
    cleanup();
    const over = open();
    type('10000000');
    submit();
    refused(over, '10000000');
  });

  it('D4: 400 digits get the same message', () => {
    const form = open();
    type(NINES);
    submit();
    refused(form, NINES);
  });

  it.each([
    ['unchanged', undefined, LARGE], ['up to ten times', '120000000', LARGE * 10], ['above ten times', '120000001', null],
  ] as const)('D5: a stored fee of 12,000,000.00, %s', (_, typed, amountMinor) => {
    const form = open({ initial: { name: 'Fee', amountMinor: LARGE } });
    if (typed) type(typed);
    submit();
    if (amountMinor === null) refused(form, typed!); else applied(form, amountMinor);
  });

  it.each([['a scan', `-${ISBN}`], ['400 digits', `-${NINES}`]])('D6: a negative fee keeps its own message (%s)', (_, typed) => {
    const form = open();
    type(typed);
    submit();
    refused(form, typed, 'A fee cannot be negative. Use Add Discount instead.');
  });

  it('D7: a percent is left to the builder', () => {
    const { onApply } = open({ allowPercent: true });
    fireEvent.click(screen.getByTestId('charge-form-unit-percent'));
    type(ISBN);
    submit();
    expect(onApply).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ percent: Number(ISBN), amountMinor: 0 }));
  });

  it.each(['9.780.201.379.624,00', UNSAFE])("D8: %s in the store's separators is refused", (typed) => {
    const form = open({ format: EURO });
    type(typed);
    submit();
    refused(form, typed);
  });

  it('D9: a number typed in its place is applied once', () => {
    const form = open();
    type(ISBN);
    submit();
    refused(form, ISBN);
    type('5');
    submit();
    applied(form, 500);
  });

  it('D10: a currency without decimals has the same limit in minor units', () => {
    const most = open({ kind: 'custom', currency: 'JPY' });
    type('999999999');
    submit();
    applied(most, 999_999_999);
    cleanup();
    const over = open({ kind: 'custom', currency: 'JPY' });
    type('1000000000');
    submit();
    refused(over, '1000000000');
  });

  it.each([['D23', `${ISBN}.123`, TOO_LARGE], ['D24', '5.123', DECIMALS]])('%s: a fee of %s is refused', (_, typed, message) => {
    const form = open();
    type(typed);
    submit();
    refused(form, typed, message);
  });
});

describe('DiscountForm', () => {
  it.each([
    ['D11: a fixed 13-digit scan', 'fixed', ISBN, TOO_LARGE], ['D11: a fixed 12-digit scan', 'fixed', UPC, TOO_LARGE],
    ['D11: 400 fixed digits', 'fixed', NINES, TOO_LARGE],
    ['D12: the largest fixed amount', 'fixed', '9999999.99', { type: 'fixed', value: 999_999_999 }],
    ['D12: a cent more', 'fixed', '10000000', TOO_LARGE],
    ['D13: a scan as a percentage', 'percentage', ISBN, 'A percentage can be at most 100.'],
    ['D14: a scan with three decimals', 'fixed', `${ISBN}.123`, DECIMALS],
  ] as const)('%s', (_, type, text, expected) => {
    expect(parseDiscount(type, text, 'EUR')).toEqual(expected);
  });

  it('D15: the form refuses the scan in its own language and stays open', () => {
    const onApply = vi.fn(() => null);
    const onClose = vi.fn();
    const french = 'Ce nombre est trop grand.';
    render(<I18nProvider locale="fr" resources={{ fr: { 'pos_cart.number_too_large': french } }}>
      <DiscountForm currency="EUR" onApply={onApply} onClose={onClose} />
    </I18nProvider>);
    fireEvent.click(screen.getByRole('button', { name: 'Amount' }));
    const field = screen.getByRole<HTMLInputElement>('textbox', { name: 'Discount value' });
    fireEvent.change(field, { target: { value: ISBN } });
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
    expect(alert()).toBe(french);
    expect(field.value).toBe(ISBN);
    expect(onApply).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });
});

describe('RefundForm', () => {
  const eur = (amount: number) => formatMoney({ amount, currency: 'EUR' });
  type Field = 'adjustment' | 'shipping';
  const field = (name: Field) => screen.getByTestId<HTMLInputElement>(`refund-${name}`);
  const type = (name: Field, value: string) => fireEvent.change(field(name), { target: { value } });
  const invalid = () => screen.queryByTestId('refund-invalid')?.textContent;
  const submit = () => screen.getByTestId<HTMLButtonElement>('refund-submit');

  /** An order of 29.00 with 5.00 of shipping left, and a reason typed. */
  function open({ format, ...props }: Partial<RefundFormProps> & { format?: MoneyFormat } = {}) {
    const onConfirm = vi.fn();
    const onSelectionChange = vi.fn<(selection: RefundSelection) => void>();
    render(<MoneyFormatProvider format={format}>
      <RefundForm lines={[{ id: 'a', name: 'Shirt', quantity: 2, totalMinor: 2000, taxMinor: 400 }]} refunds={[]} currency="EUR"
        orderReference="1042" orderTotalMinor={2900} refundableShippingMinor={500} lineLayout="table"
        onConfirm={onConfirm} onCancel={() => {}} onSelectionChange={onSelectionChange} {...props} />
      <PortalHost />
    </MoneyFormatProvider>);
    fireEvent.change(screen.getByTestId('refund-reason'), { target: { value: 'Damaged' } });
    return { onConfirm, onSelectionChange };
  }

  function refused({ onConfirm }: ReturnType<typeof open>, name: Field, typed: string, message: string = TOO_LARGE) {
    expect(invalid()).toBe(message);
    expect(submit().disabled).toBe(true);
    expect(field(name).value).toBe(typed);
    fireEvent.click(submit());
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(onConfirm).not.toHaveBeenCalled();
  }
  async function confirms({ onConfirm }: ReturnType<typeof open>, value: object) {
    expect(invalid()).toBeUndefined();
    fireEvent.click(submit());
    await act(async () => { fireEvent.click(screen.getByTestId('refund-confirm')); });
    expect(onConfirm).toHaveBeenCalledOnce();
    expect(onConfirm.mock.calls[0]![0]).toMatchObject(value);
  }

  it.each<[string, string, MoneyFormat?]>([
    ['D16: a scan', ISBN], ["D16: 16 digits in the store's separators", UNSAFE, EURO],
    ['D17: a scan behind a minus', `-${ISBN}`], ['D17: 400 digits behind a minus', `-${NINES}`],
  ])('%s as the adjustment is refused', (_, typed, format) => {
    const form = open({ format });
    type('adjustment', typed);
    refused(form, 'adjustment', typed);
  });

  it('D18: with a quote the adjustment is refused and never sent to be priced', () => {
    const form = open({ quote: { selectionKey: 'another', status: 'loading' } });
    type('adjustment', '1');
    expect(form.onSelectionChange).toHaveBeenLastCalledWith(expect.objectContaining({ adjustmentMinor: 100 }));
    const asked = form.onSelectionChange.mock.calls.length;
    type('adjustment', ISBN);
    refused(form, 'adjustment', ISBN);
    expect(form.onSelectionChange).toHaveBeenCalledTimes(asked);
  });

  it.each([[ISBN, TOO_LARGE], ['6', `Shipping can be at most ${eur(500)}.`]])('D19: shipping of %s with 5.00 left', (typed, message) => {
    const form = open();
    type('shipping', typed);
    refused(form, 'shipping', typed, message);
  });

  it('D20a: an adjustment within a large order is accepted', async () => {
    const form = open({ orderTotalMinor: LARGE });
    type('adjustment', '11000000');
    await confirms(form, { adjustmentMinor: 1_100_000_000, totalMinor: 1_100_000_000 });
  });

  describe('an order of 12,000,000.00 with 500,000.00 left after a refund by amount only', () => {
    const openMostlyRefunded = () => open({
      lines: [{ id: 'a', name: 'Shirt', quantity: 1, totalMinor: LARGE, taxMinor: 0 }],
      orderTotalMinor: LARGE, refundedMinor: 1_150_000_000, refundableShippingMinor: 0,
    });

    it('D20b: a returned line is brought down to what is left by a negative adjustment', async () => {
      const form = openMostlyRefunded();
      plus('a');
      expect(invalid()).toBe('You can refund at most €500,000.00.');
      type('adjustment', '-11500000');
      await confirms(form, {
        lines: [{ orderLineId: 'a', quantity: 1, restock: true }], adjustmentMinor: -1_150_000_000, totalMinor: 50_000_000,
      });
    });

    it('D20c: an adjustment above what is left is still refused', () => {
      const form = openMostlyRefunded();
      type('adjustment', '20000000');
      refused(form, 'adjustment', '20000000', 'You can refund at most €500,000.00.');
    });

    it.each([ISBN, `-${ISBN}`])('D20d: a scan of %s is still too large', (typed) => {
      const form = openMostlyRefunded();
      type('adjustment', typed);
      refused(form, 'adjustment', typed);
    });
  });

  it('D21: shipping up to a large refundable amount is accepted', async () => {
    const form = open({ orderTotalMinor: LARGE + 2400, refundableShippingMinor: LARGE });
    type('shipping', '12000000');
    await confirms(form, { shippingMinor: LARGE, totalMinor: LARGE });
  });

  it('D22: emptying the field takes the message away and the refund works', async () => {
    const form = open();
    type('adjustment', ISBN);
    refused(form, 'adjustment', ISBN);
    type('adjustment', '');
    expect(invalid()).toBe('Choose something to refund.');
    type('shipping', '5');
    await confirms(form, { shippingMinor: 500, adjustmentMinor: 0, totalMinor: 500 });
  });

  it.each([['D23', `${ISBN}.123`, TOO_LARGE], ['D24', '5.123', DECIMALS]])('%s: an adjustment of %s is refused', (_, typed, message) => {
    const form = open();
    type('adjustment', typed);
    refused(form, 'adjustment', typed, message);
  });
});
