import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { formatMoney } from '@tallyui/core';
import { displayCart, initialDisplayState, type DisplayConfig, type DisplayState, type ReceiptData } from '@tallyui/pos';
import { CustomerDisplayScreen } from '../sale/customer-display-screen';

afterEach(() => cleanup());

const money = (amount: number) => formatMoney({ amount, currency: 'USD' }, 'en-US')!;
const config: DisplayConfig = {
  contract: '1.0', display: { id: 'd1', name: 'Counter' },
  store: { id: 's1', name: 'Corner Shop', currency: 'USD', locale: 'en-US' },
  presentation_hints: {}, i18n: { welcome: 'Hello there' }, idle: { afterCompleteMs: 8000 },
};
const receipt: ReceiptData = {
  schemaVersion: '1.4.0', software: { name: 'TallyUI', plugin_version: '', app_version: '', app_build: '', platform: '' },
  register: { id: '', name: '' }, fiscal: { document_type: 'sale', is_reprint: false, reprint_count: 0, qr_payload: '' },
  currency: 'USD', header: { storeName: 'Receipt Shop', orderNumber: '1', date: '' }, footer: {},
  lineItems: [{ name: 'Tea', sku: '', quantity: 2, unitPriceMinor: 150, lineTotalMinor: 300, displayAmountMinor: 300,
    displayDiscounts: [], attributes: { Size: 'Large' } }],
  fees: [], shipping: [], discounts: [], orderDiscountMinor: 0, payments: [{ method: 'cash', amountMinor: 100 }],
  changeDueMinor: 0,
  totals: { taxInclusive: false, subtotalMinor: 300, discountMinor: 0, taxLines: [], taxMinor: 30, totalMinor: 330 },
};
const cart = displayCart(receipt);
const show = (state: DisplayState) => render(<CustomerDisplayScreen state={state} />);

describe('CustomerDisplayScreen', () => {
  it.each([['started', 'Stripe'], ['complete', 'Cash'], ['declined', 'Stripe']] as const)('shows the tender under the %s amount', (state, method) => {
    show({ config, view: { screen: 'payment', cart, payment: { state, leg: { method, amountMinor: 500 } } } });
    expect(screen.getByTestId('customer-display-payment-method').textContent).toBe(method);
    expect(screen.getByTestId('customer-display-payment').textContent).toContain(`${money(state === 'complete' ? 330 : 500)}${method}`);
  });
  it.each(['', '  ', undefined])('omits a single tender line without a label (%s)', (method) => {
    show({ config, view: { screen: 'payment', cart, payment: { state: 'started', ...(method === undefined ? {} : { leg: { method, amountMinor: 500 } }) } } });
    expect(screen.queryByTestId('customer-display-payment-method')).toBeNull();
  });
  it.each(['Cash', ''])('shows only labelled split legs, retaining their indices (first label: %s)', (first) => {
    const legs = [{ method: first, amountMinor: 300 }, { method: ' Stripe ', amountMinor: 700 }];
    show({ config, view: { screen: 'payment', cart, payment: { state: 'complete', leg: legs[1], legs } } });
    if (first) expect(screen.getByTestId('customer-display-payment-leg-0').textContent).toBe(`Cash ${money(300)}`);
    else expect(screen.queryByTestId('customer-display-payment-leg-0')).toBeNull();
    expect(screen.getByTestId('customer-display-payment-leg-1').textContent).toBe(`Stripe ${money(700)}`);
    expect(screen.queryByTestId('customer-display-payment-method')).toBeNull();
  });
  it('D3: shows picked cash tender and change while paid and due count only the applied money', () => {
    const pickedCart = displayCart({
      ...receipt, totals: { ...receipt.totals, totalMinor: 2000 },
      payments: [{ method: 'cash', amountMinor: 2000, changeMinor: 1500 }, { method: 'external', amountMinor: 300 }],
    });
    const leg = { method: 'cash', amountMinor: 500, tenderedMinor: 2000, changeMinor: 1500 };
    show({ config, view: { screen: 'payment', cart: pickedCart, payment: { state: 'approved', leg } } });
    const text = screen.getByTestId('customer-display-payment').textContent;
    expect(text).toContain(`Approved${money(500)}cashTendered ${money(2000)}Change ${money(1500)}`);
    expect(text).toContain(`Paid so far${money(800)}`);
    cleanup();
    show({ config, view: { screen: 'payment', cart: pickedCart, payment: {
      state: 'approved', leg: { method: 'cash', amountMinor: 500 },
    } } });
    const plain = screen.getByTestId('customer-display-payment').textContent;
    expect(plain).not.toContain('Tendered');
    expect(plain).not.toContain('Change');
    cleanup();
    show({ config, view: { screen: 'payment', cart: pickedCart, payment: { state: 'approved' } } });
    expect(screen.getByTestId('customer-display-payment').textContent).toContain(`Approved${money(1200)}`);
  });

  it('D3b: shows only the complete card change for a completed cash pick', () => {
    const pickedCart = displayCart({
      ...receipt, totals: { ...receipt.totals, totalMinor: 2000 }, changeDueMinor: 1500,
      payments: [{ method: 'cash', amountMinor: 2000, changeMinor: 1500 }, { method: 'external', amountMinor: 300 }],
    });
    show({ config, view: { screen: 'payment', cart: pickedCart, payment: {
      state: 'complete', leg: { method: 'cash', amountMinor: 500, tenderedMinor: 2000, changeMinor: 1500 },
    } } });
    const text = screen.getByTestId('customer-display-payment').textContent!;
    expect(text).toContain('Paid in full');
    expect(text).toContain(`Change ${money(1500)}`);
    expect(text).not.toContain('Tendered');
    expect(text.split('Change').length - 1).toBe(1);
  });

  it('shows the store and the configured welcome when idle', () => {
    show({ config, view: { screen: 'idle', reason: 'no_cart' } });
    expect(screen.getByTestId('customer-display-idle').textContent).toBe('Corner ShopHello there');
    cleanup();
    show(initialDisplayState);
    expect(screen.getByTestId('customer-display-idle').textContent).toBe('Welcome');
  });

  it('lists the items with their attributes and the totals panel', () => {
    show({ config, view: { screen: 'cart', cart } });
    const text = screen.getByTestId('customer-display-cart').textContent;
    expect(text).toContain(`Your items2 ×TeaSize: Large${money(300)}`);
    expect(text).toContain(`Corner ShopSubtotal${money(300)}Tax${money(30)}Total${money(330)}`);
  });

  it.each([
    ['started', undefined, `Total${money(330)}Paid so far${money(100)}Please present your card${money(230)}`],
    ['declined', undefined, `Declined${money(230)}Please try another card or ask staff`],
    ['approved', 'Thanks', `Approved${money(230)}Thanks`],
    ['complete', undefined, `Paid in full${money(330)}Thank you`],
  ] as const)('shows the %s payment card', (state, message, expected) => {
    show({ config, view: { screen: 'payment', cart, payment: { state, ...(message ? { message } : {}) } } });
    expect(screen.getByTestId('customer-display-payment').textContent).toContain(expected);
  });

  it('shows the leg amount and the change when given', () => {
    show({ config, view: { screen: 'payment', cart, payment: { state: 'started', leg: { method: 'Card', amountMinor: 50 } } } });
    expect(screen.getByTestId('customer-display-payment').textContent).toContain(`Please present your card${money(50)}`);
    cleanup();
    show({ config, view: { screen: 'payment', cart: displayCart({ ...receipt, changeDueMinor: 70 }), payment: { state: 'complete' } } });
    expect(screen.getByTestId('customer-display-payment').textContent).toContain(`Change ${money(70)}Thank you`);
  });

  it('shows a reopened sale\'s refund due under its own label, never as change (ADR-090)', () => {
    const reopened = displayCart({
      ...receipt, payments: [{ method: 'external', amountMinor: 1130 }], changeDueMinor: 0, refundDueMinor: 800,
    });
    show({ config, view: { screen: 'cart', cart: reopened } });
    expect(screen.getByTestId('customer-display-refund-due').textContent).toBe(`Refund due${money(800)}`);
    expect(screen.getByTestId('customer-display-cart').textContent).toContain(`Total${money(330)}Refund due${money(800)}`);
    cleanup();
    show({ config, view: { screen: 'payment', cart: reopened, payment: { state: 'started' } } });
    expect(screen.getByTestId('customer-display-payment').textContent).toContain(`Total${money(330)}Refund due${money(800)}`);
    cleanup();
    show({ config, view: { screen: 'payment', cart: reopened, payment: { state: 'complete' } } });
    const complete = screen.getByTestId('customer-display-payment').textContent;
    expect(complete).toContain(`Paid in full${money(330)}Refund due ${money(800)}Thank you`);
    expect(complete).not.toContain('Change');
    cleanup();
    show({ config: { ...config, i18n: { refund_due: 'Owed to you' } }, view: { screen: 'payment', cart: reopened, payment: { state: 'complete' } } });
    expect(screen.getByTestId('customer-display-payment').textContent).toContain(`Owed to you ${money(800)}`);
    cleanup();
    show({ config, view: { screen: 'cart', cart } });
    expect(screen.queryByTestId('customer-display-refund-due')).toBeNull();
  });

  describe('You saved (DISPLAY-YOU-SAVED)', () => {
    const saving = (totalSavedMinor?: number, more: Partial<ReceiptData> = {}) =>
      displayCart({ ...receipt, ...more, totals: { ...receipt.totals, ...(totalSavedMinor === undefined ? {} : { totalSavedMinor }) } });
    const cartText = () => screen.getByTestId('customer-display-cart').textContent!;

    it('S1: the cart says what the customer saved, after the total', () => {
      show({ config, view: { screen: 'cart', cart: saving(1500) } });
      expect(screen.getByTestId('customer-display-saved').textContent).toBe('You saved $15.00');
      const total = cartText().indexOf(`Total${money(330)}`);
      expect(total).toBeGreaterThan(-1);
      expect(cartText().indexOf('You saved $15.00')).toBeGreaterThan(total);
    });

    it.each([['S2: an absent saving', undefined], ['S3: a saving of 0', 0]] as const)('%s draws no box and no stray text', (_row, saved) => {
      show({ config, view: { screen: 'cart', cart: saving(saved) } });
      expect(screen.queryByTestId('customer-display-saved')).toBeNull();
      expect(cartText()).not.toContain('You saved');
      expect(cartText().endsWith(`Total${money(330)}`)).toBe(true);
    });

    it('S4: the box sits between the total and the refund due', () => {
      show({ config, view: { screen: 'cart', cart: saving(1500, { refundDueMinor: 800 }) } });
      const [total, saved, refund] = [`Total${money(330)}`, 'You saved $15.00', `Refund due${money(800)}`].map((text) => cartText().indexOf(text));
      expect(total).toBeGreaterThan(-1);
      expect(saved).toBeGreaterThan(total!);
      expect(refund).toBeGreaterThan(saved!);
    });

    it.each(['started', 'approved', 'declined', 'complete'] as const)('S5: the %s payment view draws no box', (state) => {
      show({ config, view: { screen: 'payment', cart: saving(1500), payment: { state } } });
      expect(screen.queryByTestId('customer-display-saved')).toBeNull();
      expect(screen.getByTestId('customer-display-payment').textContent).not.toContain('You saved');
    });

    it('S6: the idle view draws no box', () => {
      show({ config, view: { screen: 'idle', reason: 'no_cart' } });
      expect(screen.queryByTestId('customer-display-saved')).toBeNull();
      expect(screen.getByTestId('customer-display-idle').textContent).not.toContain('You saved');
    });

    it('S7: the store\'s own label wins', () => {
      show({ config: { ...config, i18n: { you_saved: 'Gespart' } }, view: { screen: 'cart', cart: saving(1500) } });
      expect(screen.getByTestId('customer-display-saved').textContent).toBe('Gespart $15.00');
    });
  });
});
