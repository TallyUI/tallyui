import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Text } from 'react-native';
import { formatMoney, type StoreOrder } from '@tallyui/core';
import { buildReceiptDataFromStoreOrder, type PosOrder } from '@tallyui/pos';
import { I18nProvider } from '../i18n';
import { Receipt } from '../sale/receipt';
import { paymentMethodOf } from '@tallyui/core';
import { buildReceiptDataFromPosOrder, createOrderBuilder } from '@tallyui/pos';
import { blue, pricing, sale, SaleHarness, traits } from './sale-harness';

const money = (amount: number) => formatMoney({ amount, currency: 'EUR' })!;
const store = { name: 'Shop' };

afterEach(() => cleanup());

describe('receipt pay-back rows', () => {
  const cash = { id: 'cash', method: 'cash', amountMinor: 600, tenderedMinor: 600, changeMinor: 0, paidBackMinor: 400, paidBackKind: 'cash_returned' } as const;
  const card = { id: 'card', method: 'external', methodId: 'reader', amountMinor: 600, paidBackMinor: 400, paidBackKind: 'terminal_refund_owed' } as const;
  function show(payments: PosOrder['payments'], reprint: boolean, title?: string) {
    const paymentMethods = title === undefined ? undefined : [{ ...paymentMethodOf('external'), id: 'reader', title }];
    const totalMinor = payments.reduce((sum, leg) => sum + leg.amountMinor, 0);
    const builder = createOrderBuilder({ currency: 'EUR', taxContext: { getTaxRatePpm: () => 0, pricesIncludeTax: false } });
    builder.addLine({ productId: 'kept', name: 'Kept', unitPrice: { amount: totalMinor, currency: 'EUR' } });
    for (const leg of payments) builder.addPayment({ method: leg.method, reopened: true, amountMinor: leg.amountMinor + (leg.paidBackMinor ?? 0) });
    const order = { ...builder.getSnapshot(), reopenedFor: 'unknown_variant' as const };
    const posOrder: PosOrder = { id: order.id, createdAt: order.createdAt, updatedAt: order.updatedAt, commandId: 'cmd', syncStatus: 'pending',
      lines: [], customer: null, currency: 'EUR', pricesIncludeTax: false, taxRounding: { granularity: 'per_order', mode: 'half_away_from_zero' },
      discountMinor: 0, subtotalMinor: totalMinor, taxMinor: 0, totalMinor, payments, refundDueMinor: order.paidMinor - totalMinor };
    if (reprint) render(<Receipt receipt={buildReceiptDataFromPosOrder(posOrder, { storeName: 'Shop', ...(paymentMethods && { paymentMethods }) })} actions={false} />);
    else render(<Receipt order={order} posOrder={posOrder} paymentMethods={paymentMethods} store={store} cashier="Alex" registerId="front" actions={false} />);
    expect(screen.queryByText('Refund due')).toBeNull();
    expect(screen.queryByTestId(/refund-owed-action/)).toBeNull();
  }

  it.each([false, true])('V1: the cash handed over and a separate return, reprint=%s', (reprint) => {
    show([cash], reprint);
    expect(screen.getByLabelText(`Cash tendered: ${money(1000)}`)).toBeTruthy();
    expect(screen.getByTestId('receipt-paid-back-0').textContent).toBe(`Cash returned${money(400)}`);
    expect(screen.queryByText('Change')).toBeNull();
  });

  it.each([
    ['V3', false, 'Card', 'Card'], ['V3P', true, 'Card', 'Card'],
    ['V3N', false, '', 'this payment method'], ['V3PN/V44b', true, undefined, 'this payment method'],
  ] as const)('%s: names the owed method without prompting a payout', (_row, reprint, title, label) => {
    show([card], reprint, title);
    expect(screen.getByTestId('receipt-paid-back-0').textContent).toBe(`Refund owed to ${label}${money(400)}`);
    expect(screen.queryByText('Change')).toBeNull();
  });

  it.each([false, true])('T2: a later card cut to 0 next to a kept card prints one card row and its Refund owed row, reprint=%s', (reprint) => {
    show([{ id: 'card1', method: 'external', methodId: 'reader', amountMinor: 500 }, { ...card, id: 'card2', amountMinor: 0, paidBackMinor: 600 }], reprint, 'Card');
    expect(screen.getByTestId('receipt-paid-back-0').textContent).toBe(`Refund owed to Card${money(600)}`);
    expect(screen.getAllByLabelText(/^(Cash tendered|Card terminal): /).map((row) => row.getAttribute('aria-label'))).toStrictEqual([`Card terminal: ${money(500)}`]);
    expect(screen.queryByTestId('receipt-paid-back-1')).toBeNull();
  });

  it('V5: zero cash prints what was handed over, its cash-returned row and the owed card refund', () => {
    show([{ ...cash, amountMinor: 0, tenderedMinor: 0, paidBackMinor: 200 }, card], false);
    expect(screen.getByLabelText(`Cash tendered: ${money(200)}`)).toBeTruthy();
    expect(screen.getByTestId('receipt-paid-back-0').textContent).toBe(`Cash returned${money(200)}`);
    expect(screen.getByTestId('receipt-paid-back-1').textContent).toBe(`Refund owed to this payment method${money(400)}`);
  });

  it('V26: prints both cash returns in stored order, with each payment as handed over', () => {
    show([cash, { ...cash, id: 'cash2', amountMinor: 0, tenderedMinor: 0, paidBackMinor: 200 }], false);
    expect(screen.getAllByText('Cash tendered')).toHaveLength(2);
    expect(screen.getByLabelText(`Cash tendered: ${money(1000)}`)).toBeTruthy();
    expect(screen.getByLabelText(`Cash tendered: ${money(200)}`)).toBeTruthy();
    expect(screen.getByTestId('receipt-paid-back-0').textContent).toBe(`Cash returned${money(400)}`);
    expect(screen.getByTestId('receipt-paid-back-1').textContent).toBe(`Cash returned${money(200)}`);
  });

  for (const reprint of [false, true]) {
    it.each<[string, PosOrder['payments'], string[]]>([
      ['V1', [cash], [`Cash tendered: ${money(1000)}`]],
      ['V3', [card], [`Card terminal: ${money(600)}`]],
      ['V5', [{ ...cash, amountMinor: 0, tenderedMinor: 0, paidBackMinor: 200 }, card], [`Cash tendered: ${money(200)}`, `Card terminal: ${money(600)}`]],
      ['F2T', [{ ...cash, amountMinor: 20, tenderedMinor: 50, changeMinor: 30, paidBackMinor: 10 }], [`Cash tendered: ${money(50)}`]],
    ])(`%s: prints payment amounts in stored order, reprint=${reprint}`, (_name, payments, labels) => {
      show(payments, reprint);
      expect(screen.getAllByLabelText(/^(Cash tendered|Card terminal): /).map((row) => row.getAttribute('aria-label'))).toStrictEqual(labels);
    });
  }

  it('F2T: prints the original 0.20 change and the 0.10 cash returned separately', () => {
    show([{ ...cash, amountMinor: 20, tenderedMinor: 50, changeMinor: 30, paidBackMinor: 10 }], false);
    expect(screen.getByLabelText(`Change: ${money(20)}`)).toBeTruthy();
    expect(screen.getByTestId('receipt-paid-back-0').textContent).toBe(`Cash returned${money(10)}`);
  });
});

describe('Receipt', () => {
  it('A12: shows the awaiting-store notice when the order is unconfirmed', () => {
    render(<SaleHarness>{() => null}</SaleHarness>);
    render(<Receipt order={sale.order} store={store} cashier="Alex" registerId="register-1" actions={false} awaitingStore />);
    expect(screen.getByTestId('receipt-awaiting-store').textContent).toBe('Awaiting store · not yet confirmed');
  });

  it('A13: omits the awaiting-store notice when the flag is false or omitted', () => {
    render(<SaleHarness>{() => null}</SaleHarness>);
    const props = { order: sale.order, store, cashier: 'Alex', registerId: 'register-1', actions: false };
    const { rerender } = render(<Receipt {...props} awaitingStore={false} />);
    expect(screen.queryByTestId('receipt-awaiting-store')).toBeNull();
    rerender(<Receipt {...props} />);
    expect(screen.queryByTestId('receipt-awaiting-store')).toBeNull();
  });

  it('prints the register name when given, after the cashier', () => {
    render(<SaleHarness>{() => null}</SaleHarness>);
    render(<Receipt order={sale.order} store={store} cashier="Alex" registerId="register-1"
      registerName="Front till" newSale={() => {}} />);
    const register = screen.getByTestId('receipt-register');
    expect(register.textContent).toBe('Register: Front till');
    expect(screen.getByText('Cashier: Alex').compareDocumentPosition(register) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it.each([false, true])('prints a "Name: Value" row per attribute under the line name (attributes: %s)', (withAttributes) => {
    render(<SaleHarness>{() => null}</SaleHarness>);
    act(() => { sale.add(withAttributes ? { ...blue, variant: { ...blue.variant, options: { Size: 'M', Color: 'Black' } } } : blue, traits); });
    const { container } = render(<Receipt order={sale.order} store={store} cashier="Alex" registerId="register-1" newSale={() => {}} />);
    expect(container.textContent).toContain(withAttributes ? 'ShirtSize: MColor: Black1 ×' : 'Shirt1 ×');
    expect(container.textContent?.includes('Size: M')).toBe(withAttributes);
  });

  it('prints no register line without a register name', () => {
    render(<SaleHarness>{() => null}</SaleHarness>);
    const { container } = render(<Receipt order={sale.order} store={store} cashier="Alex" registerId="register-1" newSale={() => {}} />);
    expect(screen.queryByTestId('receipt-register')).toBeNull();
    expect(container.textContent).not.toContain('register-1');
  });

  it.each([false, true])('prints fee and shipping rows after Subtotal and before tax, preserving the rows without charges (%s)', (charges) => {
    render(<SaleHarness capabilities={{ orderCreate: 5 }}>{() => null}</SaleHarness>);
    act(() => {
      sale.add(blue, traits);
      if (charges) {
        sale.addFee({ name: 'Bag', amountMinor: 120 });
        sale.addShipping({ name: 'Delivery', amountMinor: 240 });
      }
    });
    const { display } = sale.order;
    const { container } = render(<Receipt order={sale.order} store={store} cashier="Alex" registerId="register-1" newSale={() => {}} />);
    const labels = Array.from(container.querySelectorAll('[aria-label]'), (element) => element.getAttribute('aria-label'));
    expect(labels).toEqual([
      `1 × ${money(1250)}: ${money(display.lines[0].amountMinor)}`,
      `Subtotal: ${money(display.subtotalMinor)}`,
      ...(charges ? [`Bag: ${money(display.fees![0].amountMinor)}`, `Delivery: ${money(display.shipping![0].amountMinor)}`] : []),
      `Tax 25%: ${money(display.taxMinor)}`,
      `Total: ${money(display.totalMinor)}`, `Change: ${money(sale.order.changeDueMinor)}`,
    ]);
  });

  it('prints charges after the order discount and before tax', () => {
    render(<SaleHarness capabilities={{ orderCreate: 5 }}>{() => null}</SaleHarness>);
    act(() => { sale.add(blue, traits); });
    act(() => { sale.add(blue, traits); });
    act(() => { sale.addFee({ name: 'Bag', amountMinor: 120 }); });
    act(() => { sale.addShipping({ name: 'Delivery', amountMinor: 240 }); });
    act(() => { sale.applyDiscount(null, { type: 'percentage', value: 10 }); });
    const { container } = render(<Receipt order={sale.order} store={store} cashier="Alex" registerId="register-1" newSale={() => {}} />);
    const labels = Array.from(container.querySelectorAll('[aria-label]'), (element) => element.getAttribute('aria-label'));
    const indices = ['Subtotal:', 'Order discount:', 'Bag:', 'Delivery:', 'Tax 25%:', 'Total:']
      .map((prefix) => labels.indexOf(labels.find((label) => label?.startsWith(prefix))!));
    indices.forEach((index, position) => {
      expect(index).toBeGreaterThanOrEqual(0);
      if (position > 0) expect(index).toBeGreaterThan(indices[position - 1]);
    });
  });

  it('prints the finalized order reference and time when given the PosOrder', () => {
    render(<SaleHarness>{() => null}</SaleHarness>);
    const posOrder = { id: '0192aaaa-bbbb-7ccc-8ddd-eeee12345678', createdAt: '2026-10-06T12:12:46.000Z' } as PosOrder;
    const formatDate = (iso: string) => `date:${iso}`;
    const { rerender } = render(<Receipt order={sale.order} posOrder={posOrder} store={store} cashier="Alex"
      registerId="register-1" newSale={() => {}} formatDate={formatDate} />);
    expect(screen.getByTestId('receipt-order').textContent).toBe('Order 12345678');
    expect(screen.getByText(formatDate(posOrder.createdAt))).toBeTruthy();
    rerender(<Receipt order={sale.order} posOrder={{ ...posOrder, serverRefs: { displayId: '303', orderId: 'o', totalMinor: 0 } }}
      store={store} cashier="Alex" registerId="register-1" newSale={() => {}} formatDate={formatDate} />);
    expect(screen.getByTestId('receipt-order').textContent).toBe('Order 12345678 · #303');
    expect(screen.getByText(formatDate(posOrder.createdAt))).toBeTruthy();
  });

  it.each([[6, true], [7, false], [undefined, false]] as const)('shows the note, and says it was not sent at version %s: %s (ADR-083)', (sentVersion, notSent) => {
    render(<SaleHarness>{() => null}</SaleHarness>);
    const note = 'Deliver after 5';
    const posOrder = { id: '0192aaaa-bbbb-7ccc-8ddd-eeee12345678', createdAt: '2026-10-06T12:12:46.000Z', note, sentVersion } as PosOrder;
    render(<Receipt order={{ ...sale.order, note }} posOrder={posOrder} store={store} cashier="Alex" registerId="register-1" newSale={() => {}} />);
    expect(screen.getByTestId('receipt-note').textContent).toContain(note);
    const label = screen.queryByTestId('receipt-note-not-sent');
    expect(label?.textContent ?? null).toBe(notSent ? "The customer note couldn't be sent to the store." : null);
    if (label) expect(label.closest('[data-print="hide"]')).not.toBeNull();
  });

  it('shows no note row without a note', () => {
    render(<SaleHarness>{() => null}</SaleHarness>);
    render(<Receipt order={{ ...sale.order, note: '' }} posOrder={{ id: 'x', createdAt: '2026-10-06T12:12:46.000Z', sentVersion: 6 } as PosOrder}
      store={store} cashier="Alex" registerId="register-1" newSale={() => {}} />);
    expect(screen.queryByTestId('receipt-note')).toBeNull();
  });

  it('marks a receipt rendered before finalize as a draft', () => {
    render(<SaleHarness>{() => null}</SaleHarness>);
    render(<Receipt order={sale.order} store={store} cashier="Alex" registerId="register-1" newSale={() => {}} />);
    expect(screen.getByTestId('receipt-order').textContent).toBe(`Order ${sale.order.id.slice(-8)} (draft)`);
  });

  it('prints the footer slot after Change and before the on-screen buttons', () => {
    render(<SaleHarness>{() => null}</SaleHarness>);
    const { container } = render(<Receipt order={sale.order} store={store} cashier="Alex" registerId="register-1"
      newSale={() => {}} footerSlot={<Text>Register: Front till</Text>} />);
    const footer = screen.getByTestId('receipt-footer');
    const change = screen.getByLabelText(/^Change:/);
    const print = screen.getByText('Print receipt');
    expect(footer.textContent).toContain('Register: Front till');
    expect(change.compareDocumentPosition(footer) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(footer.compareDocumentPosition(print) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(print.closest('[data-print="hide"]')).not.toBeNull();
    for (let element: HTMLElement | null = footer; element; element = element.parentElement) {
      expect(element.getAttribute('data-print')).not.toBe('hide');
      if (element === container) break;
    }
  });

  it('renders no footer wrapper without a footer slot', () => {
    render(<SaleHarness>{() => null}</SaleHarness>);
    render(<Receipt order={sale.order} store={store} cashier="Alex" registerId="register-1" newSale={() => {}} />);
    expect(screen.queryByTestId('receipt-footer')).toBeNull();
  });

  it.each([[], [[]], <></>, 0, '', false, true].map(footerSlot => ({ footerSlot })))('(RF1) omits the footer for $footerSlot', ({ footerSlot }) => {
    render(<SaleHarness>{() => null}</SaleHarness>);
    render(<Receipt order={sale.order} store={store} cashier="Alex" registerId="register-1" newSale={() => {}} footerSlot={footerSlot} />);
    expect(screen.queryByTestId('receipt-footer')).toBeNull();
  });

  it('(RF2) keeps Print receipt when the footer disappears and returns', () => {
    render(<SaleHarness>{() => null}</SaleHarness>);
    const props = { order: sale.order, store, cashier: 'Alex', registerId: 'register-1', newSale: () => {} };
    const footer = <Text>Register: Front till</Text>;
    const { rerender } = render(<Receipt {...props} footerSlot={footer} />);
    const print = screen.getByText('Print receipt');
    expect(screen.getByTestId('receipt-footer')).toBeTruthy();
    rerender(<Receipt {...props} footerSlot={[]} />);
    expect(screen.queryByTestId('receipt-footer')).toBeNull();
    expect(screen.getByText('Print receipt')).toBe(print);
    rerender(<Receipt {...props} footerSlot={footer} />);
    expect(screen.getByTestId('receipt-footer')).toBeTruthy();
    expect(screen.getByText('Print receipt')).toBe(print);
  });

  it('actions={false} draws no buttons and still renders the receipt body', () => {
    render(<SaleHarness>{() => null}</SaleHarness>);
    render(<Receipt order={sale.order} store={store} cashier="Alex" registerId="register-1" actions={false} />);
    expect(screen.queryByText('Print receipt')).toBeNull();
    expect(screen.queryByText('New sale')).toBeNull();
    expect(screen.getByText('Shop')).toBeTruthy();
    expect(screen.getByLabelText(/^Total:/)).toBeTruthy();
  });

  it('an actions node renders in place of the default buttons, print-hidden', () => {
    render(<SaleHarness>{() => null}</SaleHarness>);
    render(<Receipt order={sale.order} store={store} cashier="Alex" registerId="register-1" actions={<Text>Host footer</Text>} />);
    expect(screen.getByText('Host footer').closest('[data-print="hide"]')).not.toBeNull();
    expect(screen.queryByText('Print receipt')).toBeNull();
    expect(screen.queryByText('New sale')).toBeNull();
  });

  it('without actions, Print receipt and New sale render and New sale calls newSale', () => {
    render(<SaleHarness>{() => null}</SaleHarness>);
    const newSale = vi.fn();
    render(<Receipt order={sale.order} store={store} cashier="Alex" registerId="register-1" newSale={newSale} />);
    expect(screen.getByText('Print receipt')).toBeTruthy();
    fireEvent.click(screen.getByText('New sale'));
    expect(newSale).toHaveBeenCalledTimes(1);
  });

  it('with printed, Print reads Print again', () => {
    render(<SaleHarness>{() => null}</SaleHarness>);
    render(<Receipt order={sale.order} store={store} cashier="Alex" registerId="register-1" newSale={() => {}} printed />);
    expect(screen.getByText('Print again')).toBeTruthy();
    expect(screen.queryByText('Print receipt')).toBeNull();
  });

  it('with printed={false}, Print reads Print receipt', () => {
    render(<SaleHarness>{() => null}</SaleHarness>);
    render(<Receipt order={sale.order} store={store} cashier="Alex" registerId="register-1" newSale={() => {}} printed={false} />);
    expect(screen.getByText('Print receipt')).toBeTruthy();
    expect(screen.queryByText('Print again')).toBeNull();
  });

  it('T7: the Standard receipt shows each tax ID under the customer', () => {
    const gb = { type: 'gb_vat', value: 'GB123456789' };
    const z9 = { type: 'zz_unknown', value: 'Z9' };
    const customer = { id: 'c1', name: 'Alice' };
    render(<SaleHarness>{() => null}</SaleHarness>);
    act(() => sale.setCustomer({ ...customer, taxIds: [gb, z9] }));
    const props = { store, cashier: 'Alex', registerId: 'register-1', newSale: () => {} };
    const { rerender } = render(<Receipt order={sale.order} {...props} />);
    const vat = screen.getByText('VAT No.: GB123456789');
    expect(screen.getByText('Customer: Alice').nextElementSibling).toBe(vat);
    expect(vat.nextElementSibling).toBe(screen.getByText('Tax ID: Z9'));
    rerender(<Receipt order={{ ...sale.order, customer }} {...props} />);
    expect(screen.queryByTestId('receipt-customer-tax-id')).toBeNull();
  });

  it('shows the customer under the cashier when there is one', () => {
    render(<SaleHarness>{() => null}</SaleHarness>);
    act(() => sale.setCustomer({ id: 'customer-1', name: 'Jane Smith' }));
    const { rerender } = render(<Receipt order={sale.order} store={store} cashier="Alex" registerId="register-1" newSale={() => {}} />);
    expect(screen.getByText('Cashier: Alex').nextElementSibling).toBe(screen.getByText('Customer: Jane Smith'));
    rerender(<Receipt order={{ ...sale.order, customer: null }} store={store} cashier="Alex" registerId="register-1" newSale={() => {}} />);
    expect(screen.queryByText(/^Customer:/)).toBeNull();
  });

  // Ported from medusapos/app `563b03c4` `tests/sale.test.tsx` (ADR-052, TV6b), `settings` -> `store`.
  it('shows the cashier display name when supplied to the receipt', () => {
    render(<SaleHarness>{() => null}</SaleHarness>);
    render(<Receipt order={sale.order} store={store} cashier="Alex Shopkeeper" registerId="register-1" newSale={() => {}} />);
    expect(screen.getByText('Cashier: Alex Shopkeeper')).toBeTruthy();
    expect(screen.queryByText(/^Register:/)).toBeNull();
  });

  // Ported from medusapos/app `563b03c4` `tests/discount.test.tsx` (ADR-052, TV6b) — receipt-level only;
  // its cart assertions are already covered by cart.test.tsx (TV6a) and dropped here so this suite never
  // touches Cart. The discounts are applied through sale.applyDiscount directly, bypassing the cart UI.
  // medusapos's own VAT label became TV6a/TV6b's default taxLabel ("Tax n%"), so the tax row reads
  // "Tax 25%" here, not "VAT 25%".
  it.each([
    [false, { subtotalMinor: 2500, discountMinor: 300, taxMinor: 550, totalMinor: 2750 }],
    [true, { subtotalMinor: 2500, discountMinor: 300, taxMinor: 440, totalMinor: 2200 }],
  ])("cart and receipt show order.display's rows, which add up (prices include tax: %s)", (inclusive, expected) => {
    render(<SaleHarness settings={{ ...pricing, pricesIncludeTax: inclusive }} capabilities={{ orderCreate: 2 }}>{() => null}</SaleHarness>);
    act(() => { sale.add(blue, traits); sale.add(blue, traits); });
    const [line] = sale.order.lineItems;
    act(() => { sale.applyDiscount(line.id, { type: 'percentage', value: 10 }); });
    act(() => { sale.applyDiscount(null, { type: 'fixed', value: 50 }); });
    const { display } = sale.order;
    // The line before its discounts (€25.00), its 10% as a row (€2.50), and the order discount as one row (€0.50).
    expect(display).toEqual({ taxInclusive: inclusive, ...expected, orderDiscountMinor: 50,
      lines: [{ lineId: line.id, amountMinor: 2500, discounts: [{ discountId: sale.order.lineItems[0].discounts[0].id, amountMinor: 250 }] }] });
    const order = sale.order;
    cleanup();
    render(<Receipt order={order} store={store} cashier="cashier" registerId="register-1" newSale={() => {}} />);
    // The line and its discount sub-row, then Subtotal, Line discounts, Order discount, tax and Total.
    const tax = `${inclusive ? 'incl. ' : ''}Tax 25%: ${money(display.taxMinor)}`;
    const rows = [`2 × ${money(1250)}: ${money(2500)}`, `10% off: −${money(250)}`, `Subtotal: ${money(2500)}`,
      `Line discounts: −${money(250)}`, `Order discount: −${money(50)}`, tax, `Total: ${money(display.totalMinor)}`];
    const labels = Array.from(document.querySelectorAll('[aria-label]'), (element) => element.getAttribute('aria-label'));
    expect(labels.filter((label) => rows.includes(label!))).toEqual(rows);
  });

  it('shows an order discount once, in the totals (the demo receipt)', () => {
    render(<SaleHarness capabilities={{ orderCreate: 2 }}>{() => null}</SaleHarness>);
    act(() => { sale.add(blue, traits); sale.add(blue, traits); });
    act(() => { sale.applyDiscount(null, { type: 'percentage', value: 10 }); });
    render(<Receipt order={sale.order} store={store} cashier="cashier" registerId="register-1" newSale={() => {}} />);
    const labels = Array.from(document.querySelectorAll('[aria-label]'), (element) => element.getAttribute('aria-label'));
    const amount = `−${money(sale.order.display.orderDiscountMinor)}`;
    expect(labels.filter((label) => label?.includes(amount))).toEqual([`Order discount: ${amount}`]);
    expect(labels.some((label) => label?.startsWith('Discount:') || label?.startsWith('Line discounts:'))).toBe(false);
  });

  it('shows discountLabel for a stacked percentage and a stacked fixed discount on the same line', () => {
    render(<SaleHarness capabilities={{ orderCreate: 2 }}>{() => null}</SaleHarness>);
    act(() => { sale.add(blue, traits); sale.add(blue, traits); });
    const [line] = sale.order.lineItems;
    act(() => { sale.applyDiscount(line.id, { type: 'percentage', value: 10 }); });
    act(() => { sale.applyDiscount(line.id, { type: 'fixed', value: 250 }); });
    render(<Receipt order={sale.order} store={store} cashier="cashier" registerId="register-1" newSale={() => {}} />);
    expect(screen.getByLabelText(`10% off: −${money(250)}`)).toBeTruthy();
    expect(screen.getByLabelText(`${money(250)} off: −${money(250)}`)).toBeTruthy();
    expect(screen.queryByLabelText(/^Order discount/)).toBeNull();
  });

  it('prints a carried coupon row under its own label, without " off", after the cart discount', () => {
    render(<SaleHarness capabilities={{ orderCreate: 2 }}>{() => null}</SaleHarness>);
    act(() => { sale.add(blue, traits); sale.add(blue, traits); });
    const [line] = sale.order.lineItems;
    act(() => { sale.applyDiscount(line.id, { type: 'percentage', value: 10 }); });
    const order = { ...sale.order, coupons: [{ code: 'save', couponId: 'c1', discountMinor: 80, discountTaxMinor: 0, carried: true as const,
      lines: [{ lineId: line.id, discountMinor: 80, discountTaxMinor: 0, amountMinor: 80 }] }] };
    cleanup();
    render(<Receipt order={order} store={store} cashier="cashier" registerId="register-1" newSale={() => {}} />);
    const labels = Array.from(document.querySelectorAll('[aria-label]'), (element) => element.getAttribute('aria-label'));
    expect(labels.slice(1, 3)).toEqual([`10% off: −${money(250)}`, `coupon save not accepted at send: −${money(80)}`]);
  });

  it('defaults taxLabel to `Tax ${ratePpm / 10000}%`, and a custom taxLabel replaces it', () => {
    render(<SaleHarness>{() => null}</SaleHarness>);
    act(() => sale.add(blue, traits));
    render(<Receipt order={sale.order} store={store} cashier="cashier" registerId="register-1" newSale={() => {}} />);
    expect(screen.getByText('Tax 25%')).toBeTruthy();
    cleanup();
    render(<Receipt order={sale.order} store={store} cashier="cashier" registerId="register-1" newSale={() => {}}
      taxLabel={(ratePpm) => `VAT ${ratePpm / 10000}%`} />);
    expect(screen.getByText('VAT 25%')).toBeTruthy();
    expect(screen.queryByText('Tax 25%')).toBeNull();
  });

  it('shows the store name and an optional address', () => {
    render(<SaleHarness>{() => null}</SaleHarness>);
    act(() => sale.add(blue, traits));
    render(<Receipt order={sale.order} store={{ name: 'Corner Shop' }} cashier="cashier" registerId="register-1" newSale={() => {}} />);
    expect(screen.getByText('Corner Shop')).toBeTruthy();
    cleanup();
    render(<Receipt order={sale.order} store={{ name: 'Corner Shop', address: '1 High Street' }} cashier="cashier" registerId="register-1" newSale={() => {}} />);
    expect(screen.getByText('1 High Street')).toBeTruthy();
  });

  it('defaults topInset to 0 (no spacer), and a positive topInset reserves a print-hidden spacer above the receipt', () => {
    render(<SaleHarness>{() => null}</SaleHarness>);
    act(() => sale.add(blue, traits));
    const { container } = render(<Receipt order={sale.order} store={store} cashier="cashier" registerId="register-1" newSale={() => {}} />);
    expect(container.firstElementChild?.getAttribute('data-print')).not.toBe('hide');
    cleanup();
    const withInset = render(<Receipt order={sale.order} store={store} cashier="cashier" registerId="register-1" newSale={() => {}} topInset={40} />);
    const spacer = withInset.container.firstElementChild as HTMLElement;
    expect(spacer.getAttribute('data-print')).toBe('hide');
    expect(spacer.style.height).toBe('40px');
  });

  it('formats the receipt date in the store language by default', () => {
    render(<SaleHarness>{() => null}</SaleHarness>);
    act(() => sale.add(blue, traits));
    const order = { ...sale.order, createdAt: '2026-09-11T09:30:00Z' };
    render(<I18nProvider locale="de">
      <Receipt order={order} store={store} cashier="cashier" registerId="register-1" newSale={() => {}} />
    </I18nProvider>);
    const date = new Date(order.createdAt);
    const options = { dateStyle: 'medium', timeStyle: 'short' } as const;
    expect(screen.getByText(new Intl.DateTimeFormat('de', options).format(date))).toBeTruthy();
    expect(screen.queryByText(new Intl.DateTimeFormat('en', options).format(date))).toBeNull();
  });

  it('formats the order date with a small Intl.DateTimeFormat default, and a custom formatDate replaces it', () => {
    render(<SaleHarness>{() => null}</SaleHarness>);
    act(() => sale.add(blue, traits));
    const defaultLabel = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(sale.order.createdAt));
    render(<Receipt order={sale.order} store={store} cashier="cashier" registerId="register-1" newSale={() => {}} />);
    expect(screen.getByText(defaultLabel)).toBeTruthy();
    cleanup();
    render(<Receipt order={sale.order} store={store} cashier="cashier" registerId="register-1" newSale={() => {}} formatDate={() => 'CUSTOM DATE'} />);
    expect(screen.getByText('CUSTOM DATE')).toBeTruthy();
    expect(screen.queryByText(defaultLabel)).toBeNull();
  });

  it('shows no reprint marker in the order form', () => {
    render(<SaleHarness>{() => null}</SaleHarness>);
    act(() => sale.add(blue, traits));
    render(<Receipt order={sale.order} store={store} cashier="cashier" registerId="register-1" newSale={() => {}} />);
    expect(screen.queryByTestId('receipt-reprint')).toBeNull();
    expect(screen.getByText('New sale')).toBeTruthy();
  });
});

describe('Receipt with a prebuilt receipt', () => {
  const storeOrder: StoreOrder = {
    id: '136', reference: '136', status: 'completed', placedAt: '2026-10-06T04:54:03.000Z', currency: 'USD',
    pricesIncludeTax: false, customer: null,
    lines: [{ id: '20', name: 'Espresso', sku: 'COF-ESP', quantity: 3, subtotalMinor: 900, subtotalTaxMinor: 97, totalMinor: 800, taxMinor: 86 }],
    fees: [], shipping: [], coupons: [],
    taxLines: [{ label: 'CA State', ratePpm: 72500, amountMinor: 86 }],
    discountMinor: 100, discountTaxMinor: 11, taxMinor: 86, totalMinor: 886,
    payments: [{ method: 'pos_card', title: 'Card', kind: 'external', amountMinor: 886 }], refunds: [],
  };
  const receipt = buildReceiptDataFromStoreOrder(storeOrder, { storeName: 'Reprint Shop', register: 'register-1', registerName: 'Front till' });

  it.each([1, 2, 9, 13])('row %i prints refund information in order without an action', (row) => {
    const data = { ...receipt };
    const expected: string[] = [];
    const usd = (amount: number) => formatMoney({ amount, currency: 'USD' });
    if (row === 13) {
      data.paidBack = [{ method: 'external', kind: 'terminal_refund_owed', amountMinor: 150 }];
      data.refundDueMinor = 150;
      expected.push(`Refund owed to this payment method: ${usd(150)}`);
    }
    if (row !== 1) {
      data.refundsOwed = [{ method: 'card', amountMinor: 400, methodTitle: 'Card' }];
      expected.push(`Refund owed to Card: ${usd(400)}`);
    }
    if (row === 9) {
      data.refundsUnconfirmedMinor = 600;
      expected.push(`Refund not confirmed: ${usd(600)}`);
    }
    render(<Receipt receipt={data} actions={false} />);
    expect(screen.queryAllByLabelText(/^Refund /).map((el) => el.getAttribute('aria-label'))).toStrictEqual(expected);
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('keeps only Print receipt and New sale as default actions when a refund is owed', () => {
    const refundsOwed = [{ method: 'card', amountMinor: 400, methodTitle: 'Card' }];
    render(<Receipt receipt={{ ...receipt, refundsOwed }} newSale={vi.fn()} />);
    expect(screen.getByText('Refund owed to Card')).toBeTruthy();
    expect(screen.getAllByRole('button').map((button) => button.textContent)).toEqual(['Print receipt', 'New sale']);
  });

  it('Cod title T1 shows the store payment title on the reprint', () => {
    const reprint = buildReceiptDataFromStoreOrder({
      ...storeOrder, payments: [{ method: 'delivery', title: 'Cash on delivery', printTitle: true, kind: 'cash', amountMinor: 886 }],
    }, { storeName: 'Reprint Shop', register: 'register-1', registerName: 'Front till' });
    render(<Receipt receipt={reprint} newSale={() => {}} />);
    expect(screen.getByText('Cash on delivery')).toBeTruthy();
    expect(screen.queryByText('Cash tendered')).toBeNull();
  });

  it('shows a Refund due row and a zero Change on a reopened sale paid beyond its new total', () => {
    render(<Receipt receipt={{ ...receipt, refundDueMinor: 800, changeDueMinor: 0 }} newSale={() => {}} />);
    const amount = formatMoney({ amount: 800, currency: receipt.currency })!;
    expect(screen.getByText('Refund due')).toBeTruthy();
    expect(screen.getByLabelText(`Refund due: ${amount}`).textContent).toBe(`Refund due${amount}`);
    expect(screen.queryByLabelText(/^Change:/)).toBeNull();
  });

  it('shows no Refund due row without refund-due', () => {
    render(<Receipt receipt={receipt} newSale={() => {}} />);
    expect(screen.queryByText('Refund due')).toBeNull();
  });

  it('shows the awaiting-store line before the store name only on unconfirmed receipts', () => {
    const { rerender } = render(<Receipt receipt={{ ...receipt, awaitingStore: true }} newSale={() => {}} />);
    const notice = screen.getByTestId('receipt-awaiting-store');
    expect(notice.textContent).toBe('Awaiting store · not yet confirmed');
    expect(notice.compareDocumentPosition(screen.getByText(receipt.header.storeName)) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    rerender(<Receipt receipt={receipt} newSale={() => {}} />);
    expect(screen.queryByTestId('receipt-awaiting-store')).toBeNull();
  });

  it('renders a prebuilt reprint receipt', () => {
    const newSale = vi.fn();
    render(<Receipt receipt={receipt} newSale={newSale} doneLabel="Done" formatDate={(iso) => `date:${iso}`} />);
    expect(screen.getByTestId('receipt-order').textContent).toBe('Order 136');
    expect(screen.getByTestId('receipt-reprint').textContent).toBe('Reprint 1');
    expect(screen.getByText('Reprint Shop')).toBeTruthy();
    expect(screen.getByText('date:2026-10-06T04:54:03.000Z')).toBeTruthy();
    expect(screen.queryByText(/^Cashier:/)).toBeNull();
    expect(screen.getByTestId('receipt-register').textContent).toBe('Register: Front till');
    expect(screen.getByLabelText(`Discount off: −${formatMoney({ amount: 100, currency: 'USD' })}`)).toBeTruthy();
    expect(screen.getByLabelText(`Card terminal: ${formatMoney({ amount: 886, currency: 'USD' })}`)).toBeTruthy();
    expect(screen.queryByLabelText(/^Change:/)).toBeNull();
    expect(screen.queryByText('New sale')).toBeNull();
    fireEvent.click(screen.getByText('Done'));
    expect(newSale).toHaveBeenCalledTimes(1);
  });

  it('prints a reprinted carried coupon row without " off", and the other row with it', () => {
    const line = { ...receipt.lineItems[0], displayDiscounts: [{ label: 'Discount', amountMinor: 100 }, { label: 'coupon save not accepted at send', amountMinor: 80 }] };
    render(<Receipt receipt={{ ...receipt, lineItems: [line] }} newSale={() => {}} />);
    expect(screen.getByLabelText(`Discount off: −${formatMoney({ amount: 100, currency: 'USD' })}`)).toBeTruthy();
    expect(screen.getByLabelText(`coupon save not accepted at send: −${formatMoney({ amount: 80, currency: 'USD' })}`)).toBeTruthy();
  });

  it('labels a payment the till does not take by its method and shows change when there is some', () => {
    render(<Receipt receipt={{ ...receipt, payments: [{ method: 'Bank', amountMinor: 886 }, { method: 'cash', amountMinor: 900 }], changeDueMinor: 14,
      header: { ...receipt.header, cashier: 'Bob' } }} newSale={() => {}} />);
    expect(screen.getByLabelText(`Bank: ${formatMoney({ amount: 886, currency: 'USD' })}`)).toBeTruthy();
    expect(screen.getByLabelText(`Cash tendered: ${formatMoney({ amount: 900, currency: 'USD' })}`)).toBeTruthy();
    expect(screen.getByLabelText(`Change: ${formatMoney({ amount: 14, currency: 'USD' })}`)).toBeTruthy();
    expect(screen.getByText('Cashier: Bob')).toBeTruthy();
    expect(screen.getByText('New sale')).toBeTruthy();
  });

  it.each([true, false])('reads the not-sent flag from a prebuilt receipt: %s (ADR-083)', (notSent) => {
    render(<Receipt receipt={{ ...receipt, footer: { note: 'Deliver after 5', ...(notSent ? { noteNotSent: true } : {}) } }} newSale={() => {}} />);
    expect(screen.getByTestId('receipt-note').textContent).toContain('Deliver after 5');
    expect(screen.queryByTestId('receipt-note-not-sent') !== null).toBe(notSent);
  });

  it('uses orderReference with a posOrder in the receipt form', () => {
    const posOrder = { id: '0192aaaa-bbbb-7ccc-8ddd-eeee12345678', createdAt: '2026-10-06T12:12:46.000Z',
      serverRefs: { displayId: '136', orderId: '136', totalMinor: 886 } } as PosOrder;
    render(<Receipt receipt={receipt} posOrder={posOrder} newSale={() => {}} formatDate={(iso) => `date:${iso}`} />);
    expect(screen.getByTestId('receipt-order').textContent).toBe('Order 12345678 · #136');
    expect(screen.getByText(`date:${receipt.header.date}`)).toBeTruthy();
  });

  // 900 subtotal − 100 discount = 800 net; 800 × 0% = 0 tax, so 800 + 0 = 800 total.
  const exemptTotals = { ...receipt.totals, taxExempt: true as const, taxInclusive: false, taxMinor: 0, totalMinor: 800,
    taxLines: [{ label: 'Tax 0%', ratePpm: 0, amountMinor: 0 }] };
  const zeroTax = formatMoney({ amount: 0, currency: receipt.currency });

  it('R8 prints one exempt row instead of the zero-rate row and keeps the total', () => {
    render(<Receipt receipt={{ ...receipt, totals: exemptTotals }} actions={false} />);
    expect(screen.getByLabelText(`Tax exempt: ${zeroTax}`)).toBeTruthy();
    expect(screen.queryByText(/Tax 0%/)).toBeNull();
    expect(screen.getByLabelText(`Total: ${formatMoney({ amount: 800, currency: receipt.currency })}`)).toBeTruthy();
  });

  it('R9 prints the exempt row without an inclusive tax prefix', () => {
    render(<Receipt receipt={{ ...receipt, totals: { ...exemptTotals, taxInclusive: true } }} actions={false} />);
    expect(screen.getByLabelText(`Tax exempt: ${zeroTax}`)).toBeTruthy();
    expect(screen.queryByText('incl. Tax exempt')).toBeNull();
    expect(screen.queryByText(/Tax 0%/)).toBeNull();
  });

  it('G5 prints the charged tax row even when receipt totals say exempt', () => {
    render(<Receipt receipt={{ ...receipt, totals: { ...receipt.totals, taxExempt: true as const } }} actions={false} />);
    expect(screen.queryByLabelText(/^Tax exempt/)).toBeNull();
    expect(screen.getByLabelText(`Tax 7.25%: ${formatMoney({ amount: 86, currency: receipt.currency })}`)).toBeTruthy(); // 886 total − 800 net
  });
});
