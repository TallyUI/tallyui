// OrdersList (ADR-052, TV7), lifted from medusapos/app `563b03c4` `app/orders.tsx`. medusapos/app does have a test
// of the screen, `describe('Orders screen and sync status')` in `apps/expo/tests/products-screen.test.tsx`
// (medusapos/app `563b03c4487cbdcab6fbfb53d8a19afd9112b1094`, the same pin TV7 lifted from): the five tests below
// marked "Ported from medusapos/app" carry that describe's titles word for word, adapted to OrdersList's props
// (`orders`, `onRetry`, `formatDate`, `footer`) in place of the screen, `useOutboxContext` and `requeue`. Left out
// (2026-09-27 review): "redirects Orders to login when signed out" (session/routing, stays in the app, not
// OrdersList) and "shows retry seconds and updates the countdown" (exercises `<SyncStatus>` directly, not
// OrdersList). Every other test here is TallyUI's own, written from OrdersList's code.
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ConnectorProvider, formatMoney, MoneyFormatProvider, paymentMethodOf, type TallyConnector } from '@tallyui/core';
import { UPDATE_UNSENDABLE_MESSAGE, type PosOrder, type PosRefund } from '@tallyui/pos';
import { I18nProvider } from '../i18n';
import { ownClassName } from './fiber';
import { OrdersList, OrderSyncNotices, type OrderHistoryRow } from '../sale/orders-list';
import { orderReference } from '../sale/order-reference';

afterEach(() => cleanup());

function order(id: string, overrides: Partial<PosOrder> = {}): PosOrder {
  const createdAt = '2026-09-25T10:00:00.000Z';
  return {
    id, commandId: `command-${id}`, createdAt, updatedAt: createdAt, currency: 'EUR', pricesIncludeTax: false,
    lines: [{ id: `line-${id}`, productId: 'shirt', variantId: 'blue', name: 'Blue shirt', sku: 'BLUE', quantity: 2,
      unitPriceMinor: 600, discountMinor: 0, netMinor: 1200, taxLines: [] }],
    payments: [{ id: `payment-${id}`, method: 'cash', amountMinor: 1200 }], customer: null,
    subtotalMinor: 1200, discountMinor: 0, taxMinor: 0, totalMinor: 1200, syncStatus: 'pending',
    taxRounding: { granularity: 'per_order', mode: 'half_away_from_zero' }, ...overrides,
  };
}
function historyRow(id: string, overrides: Partial<OrderHistoryRow> = {}): OrderHistoryRow {
  return {
    id, reference: `R-${id}`, placedAt: '2026-09-25T09:00:00.000Z', totalMinor: 1500,
    currency: 'EUR', itemCount: 3, stateLabel: 'Delivered', ...overrides,
  };
}
const formatDate = (iso: string) => `date:${iso.slice(0, 10)}`;
const headers = () => screen.getAllByRole('heading').map((heading) => heading.textContent);

describe('OrdersList refund-due', () => {
  it.each([1, 2, 9, 13])('row %i shows applied refund parts only on expansion, separately from pay-back', (row) => {
    const sale = order('local', { serverRefs: { orderId: 'store', totalMinor: 1200 } });
    if (row === 13) sale.payments = [{ id: 'card', method: 'external', amountMinor: 1200,
      paidBackMinor: 150, paidBackKind: 'terminal_refund_owed' }];
    const refund: PosRefund = {
      id: 'r', commandId: 'cmd', sessionId: 'session', registerId: 'till', envelope: {} as PosRefund['envelope'],
      createdAt: sale.createdAt, updatedAt: sale.createdAt, orderId: 'store', status: 'applied',
      result: {
        totalMinor: 600, byMethod: { card: 600 }, owed: [{ paymentId: 'p', methodId: 'card', totalMinor: 400 }],
        refunds: [{ id: 'r', paymentId: 'p', state: row === 9 ? 'pending' : 'succeeded', totalMinor: 600 }],
      },
    };
    const props = { orders: [sale], onRetry: async () => 0 };
    const { rerender } = render(<OrdersList {...props} refunds={row === 1 ? undefined : [refund]} />);
    expect(screen.queryByTestId(/order-refund-parts/)).toBeNull();
    const buttons = screen.getAllByRole('button').length;
    fireEvent.click(screen.getByTestId('order-row-local'));
    const eur = (amount: number) => formatMoney({ amount, currency: 'EUR' });
    const detail = within(screen.getByTestId('order-detail-local'));
    expect(detail.queryByTestId('order-refund-parts-owed-local')?.textContent).toBe(row === 1 ? undefined : `Refund owed ${eur(400)}`);
    expect(detail.queryByTestId('order-refund-parts-unconfirmed-local')?.textContent).toBe(row === 9 ? `Refund not confirmed ${eur(600)}` : undefined);
    expect(detail.queryByTestId('order-refund-owed-local')?.textContent).toBe(row === 13 ? `Refund owed ${eur(150)}` : undefined);
    expect(screen.getAllByRole('button')).toHaveLength(buttons);
    const gift = { ...refund, result: { ...refund.result!, owed: [{ paymentId: 'g', methodId: 'gift', totalMinor: 200 }] } };
    rerender(<OrdersList {...props} refunds={[refund, gift]} />);
    expect(screen.getByTestId('order-refund-parts-owed-local').textContent).toBe(`Refund owed ${eur(600)}`);
    rerender(<OrdersList orders={[order('local')]} onRetry={props.onRetry} refunds={[{ ...refund, orderId: 'local' }]} />);
    expect(screen.queryByTestId(/order-refund-parts/)).toBeNull();
  });

  it.each(['cash', 'card', 'both'])('shows only what is still owed after %s pay-back', (kind) => {
    const payments: PosOrder['payments'] = [
      ...(kind === 'card' ? [] : [{ id: 'cash', method: 'cash' as const, amountMinor: kind === 'cash' ? 1200 : 0, paidBackMinor: 200, paidBackKind: 'cash_returned' as const }]),
      ...(kind === 'cash' ? [] : [{ id: 'card', method: 'external' as const, amountMinor: 1200, paidBackMinor: 400, paidBackKind: 'terminal_refund_owed' as const }]),
    ];
    render(<OrdersList orders={[order('uvp', { payments, refundDueMinor: kind === 'both' ? 600 : kind === 'cash' ? 200 : 400 })]} onRetry={async () => 0} />);
    fireEvent.click(screen.getByTestId('order-row-uvp'));
    expect(screen.queryByTestId('order-refund-due-uvp')).toBeNull();
    if (kind === 'cash') expect(screen.queryByTestId('order-refund-owed-uvp')).toBeNull();
    else expect(screen.getByTestId('order-refund-owed-uvp').textContent).toBe(`Refund owed ${formatMoney({ amount: 400, currency: 'EUR' })}`);
    expect(screen.queryByTestId(/refund-owed-action/)).toBeNull();
  });
  it('names an owed refund only when the till does not know its method (#3215)', () => {
    const leg = (id: string, paidBackMinor: number, methodId?: string): PosOrder['payments'][number] =>
      ({ id, method: 'external', methodId, amountMinor: 0, paidBackMinor, paidBackKind: 'terminal_refund_owed' });
    const cash: PosOrder['payments'][number] = { id: 'cash', method: 'cash', amountMinor: 0, paidBackMinor: 92, paidBackKind: 'cash_returned' };
    const text = (payments: PosOrder['payments'], known = true) => {
      const { unmount } = render(<OrdersList orders={[order('uvp', { payments })]} onRetry={async () => 0}
        paymentMethods={known ? [paymentMethodOf('cash'), { ...paymentMethodOf('external'), title: 'Bank terminal' }] : undefined} />);
      fireEvent.click(screen.getByTestId('order-row-uvp'));
      const { textContent } = screen.getByTestId('order-refund-owed-uvp');
      unmount();
      return textContent;
    };
    const eur = (amount: number) => formatMoney({ amount, currency: 'EUR' });
    expect(text([leg('card', 2592)])).toBe(`Refund owed ${eur(2592)}`);
    expect(text([leg('reader', 2500), cash])).toBe(`Refund owed ${eur(2500)}`);
    expect(text([leg('gift', 2592, 'gift-card')])).toBe(`Refund owed ${eur(2592)} (gift-card)`);
    expect(text([leg('card', 2000), leg('gift', 592, 'gift-card'), cash])).toBe(`Refund owed ${eur(2592)} (Bank terminal, gift-card)`);
    expect(text([leg('gift', 2592, 'gift-card')], false)).toBe(`Refund owed ${eur(2592)}`);
  });
  it('shows Refund due in an expanded order that the store owes money back on', () => {
    render(<OrdersList orders={[order('o1', { refundDueMinor: 800 })]} onRetry={async () => 0} />);
    expect(screen.queryByTestId('order-refund-due-o1')).toBeNull();
    fireEvent.click(screen.getByTestId('order-row-o1'));
    expect(screen.getByTestId('order-refund-due-o1').textContent).toBe(`Refund due ${formatMoney({ amount: 800, currency: 'EUR' })}`);
  });

  it('shows no Refund due line for an ordinary order', () => {
    render(<OrdersList orders={[order('o1')]} onRetry={async () => 0} />);
    fireEvent.click(screen.getByTestId('order-row-o1'));
    expect(screen.queryByTestId('order-refund-due-o1')).toBeNull();
  });
});

describe('OrdersList row hint on web', () => {
  it('describes each row by its own hidden hint element (aria-describedby)', () => {
    render(<OrdersList orders={[order('o1'), order('o2')]} onRetry={async () => 0} />);
    const ids = ['o1', 'o2'].map((id) => screen.getByTestId(`order-row-${id}`).getAttribute('aria-describedby'));
    for (const id of ids) {
      expect(id).toBeTruthy();
      expect(document.getElementById(id!)?.textContent).toBe('Shows the items and payments of this sale');
    }
    expect(ids[0]).not.toBe(ids[1]);
  });

  it('gives an order shown in both sections a different hint id in each', () => {
    const since = new Date(2026, 8, 29, 14, 2).getTime();
    const stuck = order('s', { createdAt: '2026-09-25T09:00:00.000Z' });
    render(<OrdersList orders={[stuck, order('p'), order('x', { commandId: 'command-a', syncStatus: 'applied' })]} onRetry={async () => 0}
      formatDate={formatDate} stuck={{ commandIds: ['command-s', 'command-a'], reason: 'status_503', since,
        orders: ['command-s', 'command-a'].map((commandId) => ({ commandId, since, reason: 'status_503' })) }} />);
    const rows = screen.getAllByTestId('order-row-s');
    expect(rows).toHaveLength(2);
    const ids = rows.map((row) => row.getAttribute('aria-describedby')!);
    expect(ids[0]).not.toBe(ids[1]);
    for (const id of ids) {
      expect(id).toBeTruthy();
      expect(id).not.toMatch(/\s/);
      const matches = document.querySelectorAll(`[id="${id}"]`);
      expect(matches).toHaveLength(1);
      expect(matches[0].textContent).toBe('Shows the items and payments of this sale');
    }
  });
});

describe('OrdersList sale note (ADR-083 condition 2)', () => {
  it.each<[string, Partial<PosOrder>, boolean]>([
    ['capped below 7', { note: 'Deliver after 5', sentVersion: 6, syncStatus: 'applied' }, true],
    ['downgraded from 7', { note: 'Deliver after 5', sentVersion: 6, downgradedFrom: 7 }, true],
    ['sent at 7', { note: 'Deliver after 5', sentVersion: 7, syncStatus: 'applied' }, false],
    ['not sent yet', { note: 'Deliver after 5' }, false],
    ['without a note', { sentVersion: 6 }, false],
  ])('says the note was not sent only when it went below 7 (%s)', (_name, overrides, notSent) => {
    render(<OrdersList orders={[order('o1', overrides)]} onRetry={async () => 0} />);
    expect(screen.queryByTestId('order-note-not-sent-o1')?.textContent ?? null)
      .toBe(notSent ? "The customer note couldn't be sent to the store." : null);
  });

  it('OL1 says the tax ids were not sent below 12 (ADR-092 condition 1)', () => {
    render(<OrdersList orders={[order('o1', { customer: { taxIds: [{ type: 'eu_vat', value: 'DE123456789' }] }, sentVersion: 11 })]} onRetry={async () => 0} />);
    expect(screen.getByTestId('order-tax-ids-not-sent-o1').textContent).toBe("The customer's tax IDs couldn't be sent to the store.");
  });

  it.each<[string, PosOrder['customer'], 11 | 12, 'none' | 'list' | 'removal']>([
    ["the customer's own ids", { id: '9', taxIds: [{ type: 'eu_vat', value: 'DE1' }], taxIdSource: 'customer' }, 11, 'none'],
    ["the sale's own list", { id: '9', taxIds: [{ type: 'eu_vat', value: 'DE1' }], taxIdSource: 'sale' }, 11, 'list'],
    ['removed ids', { id: '9', taxIdSource: 'sale' }, 11, 'removal'],
    ['removed ids sent at 12', { id: '9', taxIdSource: 'sale' }, 12, 'none'],
  ])('TI-E2 says only what the store does not have: %s at %#', (_name, customer, sentVersion, shown) => {
    render(<OrdersList orders={[order('o1', { customer, sentVersion })]} onRetry={async () => 0} />);
    expect(screen.queryByTestId('order-tax-ids-not-sent-o1') !== null).toBe(shown === 'list');
    expect(screen.queryByTestId('order-tax-ids-removal-not-sent-o1')?.textContent ?? null)
      .toBe(shown === 'removal' ? "The tax IDs removed from this sale couldn't be removed at the store." : null);
  });

  it('V8 says removed ids were not removed at the store when a code-only coupon kept them out of a part-quantity sale sent at 16', () => {
    const base = order('o1');
    render(<OrdersList orders={[{ ...base, customer: { id: '9', taxIdSource: 'sale' }, lines: [{ ...base.lines[0], quantity: 1.5 }],
      coupons: [{ code: 'ten', couponId: '303', discountMinor: 50, discountTaxMinor: 0 }], sentVersion: 16 }]} onRetry={async () => 0} />);
    expect(screen.queryByTestId('order-tax-ids-not-sent-o1')).toBeNull();
    expect(screen.queryByTestId('order-tax-ids-removal-not-sent-o1')?.textContent)
      .toBe("The tax IDs removed from this sale couldn't be removed at the store.");
  });

  it('shows the note in the expanded order', () => {
    render(<OrdersList orders={[order('o1', { note: 'Deliver after 5' }), order('o2')]} onRetry={async () => 0} />);
    expect(screen.queryByTestId('order-note-o1')).toBeNull();
    fireEvent.click(screen.getByTestId('order-row-o1'));
    fireEvent.click(screen.getByTestId('order-row-o2'));
    expect(screen.getByTestId('order-note-o1').textContent).toBe('Customer note: Deliver after 5');
    expect(screen.queryByTestId('order-note-o2')).toBeNull();
  });
});

describe('OrdersList onOpen', () => {
  it('renders no Open buttons when onOpen is absent', () => {
    render(<OrdersList orders={[order('o1')]} history={[historyRow('h1')]} onRetry={async () => 0} />);
    expect(screen.queryByText('Open')).toBeNull();
    expect(screen.queryAllByTestId(/^(order|history)-open-/)).toHaveLength(0);
  });

  it('opens the same till order without expanding its lines', () => {
    const orders = [order('o1')];
    const onOpen = vi.fn();
    render(<OrdersList orders={orders} onRetry={async () => 0} onOpen={onOpen} />);
    fireEvent.click(screen.getByTestId('order-open-o1'));
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(onOpen.mock.calls[0][0]).toBe(orders[0]);
    expect(screen.queryByTestId('order-detail-o1')).toBeNull();
  });

  it('opens the same history row', () => {
    const history = [historyRow('h1')];
    const onOpen = vi.fn();
    render(<OrdersList orders={[]} history={history} onRetry={async () => 0} onOpen={onOpen} />);
    fireEvent.click(screen.getByTestId('history-open-h1'));
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(onOpen.mock.calls[0][0]).toBe(history[0]);
  });

  it('opens a rejected till order from each section', () => {
    const orders = [order('o1', { syncStatus: 'rejected' })];
    const onOpen = vi.fn();
    render(<OrdersList orders={orders} onRetry={async () => 0} onOpen={onOpen} />);
    const buttons = screen.getAllByTestId('order-open-o1');
    expect(buttons).toHaveLength(2);
    buttons.forEach((button, index) => {
      fireEvent.click(button);
      expect(onOpen).toHaveBeenCalledTimes(index + 1);
      expect(onOpen.mock.calls[index][0]).toBe(orders[0]);
    });
  });

  it('still expands the till row without opening the order', () => {
    const onOpen = vi.fn();
    render(<OrdersList orders={[order('o1')]} onRetry={async () => 0} onOpen={onOpen} />);
    fireEvent.click(screen.getByTestId('order-row-o1'));
    expect(screen.getByTestId('order-detail-o1')).toBeTruthy();
    expect(onOpen).not.toHaveBeenCalled();
  });

  // Keyboard: the Open control is a native <button type="button">, which a browser activates with Enter and Space.
  // react-native-web leaves that click to the browser, and jsdom does not synthesise it from key events.
  it('renders each Open control as a native button, which the keyboard activates', () => {
    render(<OrdersList orders={[order('o1')]} history={[historyRow('h1')]} onRetry={async () => 0} onOpen={vi.fn()} />);
    for (const testId of ['order-open-o1', 'history-open-h1']) {
      const button = screen.getByTestId(testId);
      expect(button.tagName).toBe('BUTTON');
      expect(button.getAttribute('type')).toBe('button');
    }
  });

  it('names each Open button with its order reference', () => {
    const sale = order('o1', { serverRefs: { orderId: 'server', displayId: '42', totalMinor: 1200 } });
    render(<OrdersList orders={[sale]} history={[historyRow('h1')]} onRetry={async () => 0} onOpen={vi.fn()} />);
    expect(screen.getByRole('button', { name: 'Open order R-h1' })).toBeTruthy();
    expect(screen.getByRole('button', { name: `Open order ${orderReference(sale)}` })).toBeTruthy();
  });
});

// #269: each refusal code's sentence, word for word as the Front desk accepted it (2026-09-30).
const refusals = {
  invalid_payload: "The online store refused this sale: this till sent it in a form the store can't read. Ask the store owner to look at the till's sync log.",
  unsupported_version: "The online store refused this sale: the store's software is older than this till's. Ask the store owner to update the POS plugin.",
  idempotency_mismatch: "The online store has a different sale under this sale's number. Don't send it again; ask the store owner to compare the two.",
  store_configuration: 'The online store refused this sale: a setting on the store needs changing. Once the store owner fixes it, press Retry.',
  platform_error: "The online store refused this sale. Ask the store owner to look at the till's sync log.",
  internal_error: "The online store hit a fault in its POS plugin and refused this sale. Ask the store owner to look at the till's sync log.",
  insufficient_stock: "The online store refused this sale: it doesn't have enough stock of one of the items.",
  unsupported_tax_mode: "The online store refused this sale: its tax settings can't take a sale like this one. Ask the store owner to check them.",
  unknown_variant: 'The online store refused this sale: an item on it no longer exists in the store. Reopen it to take that item off and sell it again.',
  invalid_quantity: "The online store refused this sale: a quantity or a discount on it isn't allowed.",
  underpaid: 'The online store refused this sale: the payments add up to less than the total.',
  unsupported_currency: "The online store refused this sale: the store doesn't take this currency.",
};

// #1962 10.3l: store_configuration's sentence where its row draws no Retry.
const configurationNoRetry = 'The online store refused this sale: a setting on the store needs changing. Ask the store owner to fix it.';
const reopenAgain = "This order was changed in the online store after it was reopened here, so your change wasn't sent. Reopen the order and make the change again.";

describe('OrdersList reopened sale (ADR-090 W4c)', () => {
  it('shows an unsendable update under Needs attention with a working Retry', async () => {
    const onRetry = vi.fn(async () => 1);
    render(<OrdersList orders={[order('u', { storeOrderId: 's1', error: { code: 'update_unsendable', message: 'x' } })]}
      onRetry={onRetry} />);
    expect(headers()).toEqual(['Needs attention', 'Recent']);
    const attention = within(screen.getByRole('heading', { name: 'Needs attention' }).parentElement!);
    expect(attention.getByTestId('order-row-u')).toBeTruthy();
    expect(attention.getByText(UPDATE_UNSENDABLE_MESSAGE)).toBeTruthy();
    expect(screen.getAllByRole('button', { name: 'Retry' })).toHaveLength(1);
    await act(async () => { fireEvent.click(attention.getByRole('button', { name: 'Retry' })); });
    expect(onRetry).toHaveBeenCalledTimes(1);
    expect(onRetry).toHaveBeenCalledWith(['u']);
  });

  it.each(['reopen_required', 'revision_conflict'])('asks to reopen again without Retry for a reopened %s', (code) => {
    render(<OrdersList orders={[order('r', { syncStatus: 'rejected', storeOrderId: 's1', error: { code, message: 'x' } })]}
      onRetry={async () => 0} />);
    expect(screen.getAllByText(reopenAgain)).toHaveLength(2);
    expect(screen.queryByText(refusals.platform_error)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
  });

  it.each(['reopen_required', 'revision_conflict'])('keeps the fallback sentence and Retry for a new sale with %s', (code) => {
    render(<OrdersList orders={[order('r', { syncStatus: 'rejected', error: { code, message: 'x' } })]}
      onRetry={async () => 0} />);
    expect(screen.getAllByText(refusals.platform_error)).toHaveLength(2);
    expect(screen.getAllByRole('button', { name: 'Retry' })).toHaveLength(1);
  });

  it.each([false, true])('shows neither sentence nor Retry for pending without an error (stuck: %s)', (isStuck) => {
    const entry = { commandId: 'command-p', since: 0, reason: 'status_503' };
    render(<OrdersList orders={[order('p', { storeOrderId: 's1' })]} onRetry={async () => 0}
      stuck={isStuck ? { ...entry, commandIds: [entry.commandId], orders: [entry] } : undefined} />);
    expect(screen.queryByText(UPDATE_UNSENDABLE_MESSAGE)).toBeNull();
    expect(screen.queryByText(reopenAgain)).toBeNull();
    expect(screen.queryByText(refusals.platform_error)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
  });
});

describe('OrdersList', () => {
  it('formats order dates in the app language by default', () => {
    const sale = order('sale');
    render(<I18nProvider locale="de"><OrdersList orders={[sale]} onRetry={async () => 0} /></I18nProvider>);
    const date = new Date(sale.createdAt);
    const options = { dateStyle: 'medium', timeStyle: 'short' } as const;
    const shown = within(screen.getByTestId('order-row-sale')).getByText(/Waiting to sync/).textContent?.split(' · ')[0];
    expect(shown).toBe(new Intl.DateTimeFormat('de', options).format(date));
    expect(shown).not.toBe(new Intl.DateTimeFormat('en', options).format(date));
  });

  it('says there are no sales yet when the list is empty', () => {
    render(<OrdersList orders={[]} onRetry={async () => 0} />);
    expect(headers()).toEqual(['Recent']);
    expect(screen.getByTestId('orders-empty').textContent).toBe('No sales yet. Completed sales appear here.');
  });

  it('expands a row to show its items and payments, and collapses it again', () => {
    const sale = order('sale', {
      lines: [
        { ...order('espresso').lines[0], name: 'Espresso', quantity: 2 },
        { ...order('croissant').lines[0], name: 'Croissant', quantity: 1 },
      ],
      payments: [{ id: 'cash', method: 'cash', amountMinor: 1200 }],
    });
    render(<OrdersList orders={[sale]} onRetry={async () => 0} />);
    const row = screen.getByTestId('order-row-sale');
    expect(row.getAttribute('role')).toBe('button');
    expect(screen.queryByTestId('order-detail-sale')).toBeNull();
    expect(row.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(row);
    expect(screen.getByTestId('order-detail-sale')).toBeTruthy();
    expect(screen.getByText('2 × Espresso')).toBeTruthy();
    expect(screen.getByText('1 × Croissant')).toBeTruthy();
    expect(screen.getByText(`Cash ${formatMoney({ amount: 1200, currency: 'EUR' })}`)).toBeTruthy();
    expect(row.getAttribute('aria-expanded')).toBe('true');
    fireEvent.click(row);
    expect(screen.queryByTestId('order-detail-sale')).toBeNull();
    expect(row.getAttribute('aria-expanded')).toBe('false');
  });

  it('keeps Retry outside the row button', () => {
    render(<OrdersList orders={[order('r', { syncStatus: 'rejected' })]} onRetry={async () => 0} />);
    const row = screen.getAllByTestId('order-row-r')[0];
    const retry = screen.getByRole('button', { name: 'Retry' });
    expect(row.parentElement?.contains(retry)).toBe(true);
    expect(row.contains(retry)).toBe(false);
  });

  it('shows customer omissions and dropped payment references under Needs attention', () => {
    render(<OrdersList orders={[order('local', { syncStatus: 'applied', localWarnings: [
      { code: 'customer_omitted', field: 'email' }, { code: 'customer_omitted', field: 'id' },
      { code: 'payment_reference_dropped', paymentId: 'payment-local' },
    ] })]} onRetry={async () => 0} />);
    expect(headers()).toEqual(['Needs attention', 'Recent']);
    for (const field of ['email', 'id']) expect(screen.getAllByText(`The customer's ${field} couldn't be sent to the store, so the order isn't linked to them.`)).toHaveLength(2);
    expect(screen.getAllByText("The terminal's payment reference couldn't be kept; the payment is recorded without it.")).toHaveLength(2);
  });

  it('shows only Recent when no order needs attention, with each status label, money and date', () => {
    render(<OrdersList orders={[order('a'), order('b', { syncStatus: 'applied', serverRefs: { orderId: 'o', displayId: '42', totalMinor: 1200 } })]}
      onRetry={async () => 0} formatDate={formatDate} />);
    expect(headers()).toEqual(['Recent']);
    const money = formatMoney({ amount: 1200, currency: 'EUR' });
    expect(screen.getByText(`date:2026-09-25 · ${money} · Waiting to sync`)).toBeTruthy();
    expect(screen.getByText(`date:2026-09-25 · ${money} · Synced`)).toBeTruthy();
    expect(screen.getByText('Order b · #42 · 2 items')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
  });

  it('shows the same reference as the receipt', () => {
    const synced = order('0192aaaa-bbbb-7ccc-8ddd-eeee12345678', {
      syncStatus: 'applied', serverRefs: { displayId: '303', orderId: 'o', totalMinor: 1200 },
    });
    render(<OrdersList orders={[synced]} onRetry={async () => 0} />);
    expect(screen.getByText('Order 12345678 · #303 · 2 items')).toBeTruthy();
  });

  it('lists rejected and warned orders under Needs attention as well as Recent', () => {
    const rejected = order('r', { syncStatus: 'rejected', error: { code: 'platform_error', message: 'Variant was removed' } });
    const warned = order('w', { syncStatus: 'applied', warnings: [{ code: 'insufficient_stock', variantId: 'blue', quantity: 1 }] });
    render(<OrdersList orders={[rejected, warned, order('p')]} onRetry={async () => 0} formatDate={formatDate} />);
    expect(headers()).toEqual(['Needs attention', 'Recent']);
    expect(screen.getAllByText(/· Not accepted$/)).toHaveLength(2);
    expect(screen.getAllByText(refusals.platform_error)).toHaveLength(2);
    expect(screen.getAllByText('1 sold without stock: Blue shirt')).toHaveLength(2);
    expect(screen.getAllByRole('button', { name: 'Retry' })).toHaveLength(1);
  });

  it('offers Reopen but not Retry for an unknown_variant refusal', () => {
    const rejected = order('r', { syncStatus: 'rejected', error: { code: 'unknown_variant', message: 'gone' } });
    render(<OrdersList orders={[rejected]} onReopen={vi.fn()} onRetry={async () => 0} />);
    expect(screen.getByTestId('order-r-reopen').getAttribute('aria-label')).toMatch(/^Reopen order /);
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
    expect(screen.getAllByText(refusals.unknown_variant)).toHaveLength(2);
  });

  it('shows the unknown_variant refusal without either action when onReopen is absent', () => {
    const rejected = order('r', { syncStatus: 'rejected', error: { code: 'unknown_variant', message: 'gone' } });
    render(<OrdersList orders={[rejected]} onRetry={async () => 0} />);
    expect(screen.queryByTestId('order-r-reopen')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
    expect(screen.getAllByText(refusals.unknown_variant)).toHaveLength(2);
  });

  it('shows a stock warning as the units of this sale sold without stock', () => {
    const warned = order('card', {
      syncStatus: 'applied',
      lines: [{ id: 'line-card', productId: 'card', variantId: 'variant_card', name: 'Botanical Greeting Card',
        sku: 'CARD', quantity: 1, unitPriceMinor: 1200, discountMinor: 0, netMinor: 1200, taxLines: [] }],
      warnings: [{ code: 'insufficient_stock', variantId: 'variant_card', quantity: 1 }],
    });
    render(<OrdersList orders={[warned]} onRetry={async () => 0} />);
    expect(screen.getAllByText('1 sold without stock: Botanical Greeting Card')).toHaveLength(2);
    expect(screen.queryByText(/Stock short by/)).toBeNull();
  });

  // A stuck order's line: the same words for any reason, the hour numeric as the status line has it (#245).
  const stuckTime = (at: number) => new Date(at).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  const stuckLine = (at: number) => `Hasn't reached the online store since about ${stuckTime(at)}.`;

  it('Pushed notice N1 names the store order once and explains the waiting payment without a code', () => {
    const firstFailedAt = new Date(2026, 8, 29, 9, 15).getTime();
    const since = new Date(2026, 8, 29, 13, 40).getTime();
    const processing = 'The store is still processing a payment on it.';
    for (const displayId of ['804', '#804']) {
      for (const [reason, explanation] of [
        ['payment_in_motion', processing], ['wcpos_payment_locked', processing], ['status_403', "Check it in the store's admin."],
      ]) {
        const entry = { commandId: 'command-s', since, firstFailedAt, reason, pushed: { displayId } };
        const { container } = render(<OrdersList orders={[order('s')]} onRetry={async () => 0}
          stuck={{ commandIds: ['command-s'], since, firstFailedAt, reason, orders: [entry] }} />);
        expect(screen.getAllByText(`Order #804 is on the online store. Its payment has been waiting there since ${stuckTime(firstFailedAt)}. ${explanation}`)).toHaveLength(2);
        expect(container.textContent).not.toContain(reason);
        expect(container.textContent).not.toContain('reached the online store');
        cleanup();
      }
    }
  });

  it('Pushed notice N2 uses about and the since time when the first failure is unknown', () => {
    const since = new Date(2026, 8, 29, 13, 40).getTime();
    const entry = { commandId: 'command-s', since, reason: 'payment_in_motion', pushed: { displayId: '804' } };
    render(<OrdersList orders={[order('s')]} onRetry={async () => 0}
      stuck={{ commandIds: ['command-s'], since, reason: entry.reason, orders: [entry] }} />);
    expect(screen.getAllByText(`Order #804 is on the online store. Its payment has been waiting there since about ${stuckTime(since)}. The store is still processing a payment on it.`)).toHaveLength(2);
  });

  it('Pushed notice N3 says this sale without a store number for both exact and approximate times', () => {
    const since = new Date(2026, 8, 29, 13, 40).getTime();
    const failed = new Date(2026, 8, 29, 9, 15).getTime();
    for (const [firstFailedAt, time] of [[failed, stuckTime(failed)], [undefined, `about ${stuckTime(since)}`]] as const) {
      const entry = { commandId: 'command-s', since, firstFailedAt, reason: 'status_403', pushed: {} };
      render(<OrdersList orders={[order('s')]} onRetry={async () => 0}
        stuck={{ commandIds: ['command-s'], since, firstFailedAt, reason: entry.reason, orders: [entry] }} />);
      expect(screen.getAllByText(`This sale is on the online store. Its payment has been waiting there since ${time}. Check it in the store's admin.`)).toHaveLength(2);
      cleanup();
    }
  });

  it('shows the wall-clock first failure, else says about the virtual since', () => {
    const firstFailedAt = new Date(2026, 8, 29, 9, 15).getTime();
    const since = new Date(2026, 8, 29, 13, 40).getTime();
    const entry = { commandId: 'command-s', since, firstFailedAt, reason: 'status_503' };
    const stuck = { commandIds: ['command-s'], since, firstFailedAt, reason: 'status_503', orders: [entry] };
    render(<OrdersList orders={[order('s')]} onRetry={async () => 0} stuck={stuck} />);
    expect(screen.getAllByText(`Hasn't reached the online store since ${stuckTime(firstFailedAt)}.`)).toHaveLength(2);
    cleanup();
    render(<OrdersList orders={[order('s')]} onRetry={async () => 0}
      stuck={{ ...stuck, firstFailedAt: undefined, orders: [{ ...entry, firstFailedAt: undefined }] }} />);
    expect(screen.getAllByText(`Hasn't reached the online store since about ${stuckTime(since)}.`)).toHaveLength(2);
  });

  it.each(['timeout', 'status_503'])('shows a stuck %s order with the same words', (reason) => {
    const since = new Date(2026, 8, 29, 14, 2).getTime();
    render(<OrdersList orders={[order('s')]} onRetry={async () => 0}
      stuck={{ commandIds: ['command-s'], reason, since, orders: [{ commandId: 'command-s', since, reason }] }} />);
    expect(screen.getAllByText(stuckLine(since))).toHaveLength(2);
  });

  it('lists a stuck pending order under Needs attention, with since when it has not reached the store', () => {
    const since = new Date(2026, 8, 29, 14, 2).getTime();
    const line = stuckLine(since);
    const stuck = order('s', { createdAt: '2026-09-25T09:00:00.000Z' });
    render(<OrdersList orders={[stuck, order('p'), order('x', { commandId: 'command-a', syncStatus: 'applied' })]} onRetry={async () => 0}
      formatDate={formatDate} stuck={{ commandIds: ['command-s', 'command-a'], reason: 'status_503', since,
        orders: ['command-s', 'command-a'].map((commandId) => ({ commandId, since, reason: 'status_503' })) }} />);
    expect(headers()).toEqual(['Needs attention', 'Recent']);
    expect(screen.getAllByText(line)).toHaveLength(2);
    const attention = screen.getAllByText(/· Waiting to sync$/);
    expect(attention).toHaveLength(3);
    expect(attention[0].parentElement?.nextSibling?.textContent).toBe(line);
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
    cleanup();
    render(<OrdersList orders={[stuck]} onRetry={async () => 0} formatDate={formatDate} />);
    expect(headers()).toEqual(['Recent']);
    expect(screen.queryByText(/reached the online store/)).toBeNull();
  });

  it('shows each stuck order with its own since, not the earliest across them, with the hour numeric', () => {
    const [early, late] = [new Date(2026, 8, 29, 9, 15).getTime(), new Date(2026, 8, 29, 13, 40).getTime()];
    expect(stuckTime(early)).not.toBe(stuckTime(late));
    const { container } = render(<OrdersList orders={[order('a'), order('b', { createdAt: '2026-09-25T09:00:00.000Z' })]}
      onRetry={async () => 0} formatDate={formatDate} stuck={{ commandIds: ['command-a', 'command-b'], since: early, reason: 'no_progress',
        orders: [{ commandId: 'command-a', since: early, reason: 'status_503' }, { commandId: 'command-b', since: late, reason: 'timeout' }] }} />);
    expect(screen.getAllByText(stuckLine(early))).toHaveLength(2);
    expect(screen.getAllByText(stuckLine(late))).toHaveLength(2);
    // 9:15, never 09:15.
    const twoDigit = new Date(early).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
    expect(twoDigit).toMatch(/^09/);
    expect(stuckTime(early)).toMatch(/^9\D/);
    expect(container.textContent).not.toContain(twoDigit);
  });

  it.each(['timeout', 'status_503', 'status_404', 'no_progress'])('shows no reason code for a stuck %s order', (reason) => {
    const since = Date.now();
    const { container } = render(<OrdersList orders={[order('s')]} onRetry={async () => 0} formatDate={formatDate}
      stuck={{ commandIds: ['command-s'], reason, since, orders: [{ commandId: 'command-s', since, reason }] }} />);
    expect(screen.getAllByText(stuckLine(since))).toHaveLength(2);
    expect(container.textContent).not.toMatch(/status_|\([^)]*\)|Not syncing|keeps failing|refusing|no answer/);
    expect(container.textContent).not.toContain(reason);
  });

  it.each(Object.entries(refusals))('shows a %s refusal as its sentence in both sections, never the store\'s message or the code', (code, sentence) => {
    const message = `Store says ${code} happened (distinctive)`;
    const { container } = render(<OrdersList orders={[order('r', { syncStatus: 'rejected', error: { code, message } })]}
      onRetry={async () => 0} formatDate={formatDate} />);
    expect(headers()).toEqual(['Needs attention', 'Recent']);
    // Recent draws no Retry, so its store_configuration copy names no button (#1962 10.3l); Needs attention keeps "press Retry." (L1).
    const recent = within(screen.getByRole('heading', { name: 'Recent' }).parentElement!);
    expect(within(screen.getByRole('heading', { name: 'Needs attention' }).parentElement!).getByText(sentence)).toBeTruthy();
    expect(recent.getByText(code === 'store_configuration' ? configurationNoRetry : sentence)).toBeTruthy();
    expect(container.textContent).not.toContain(message);
    expect(container.textContent).not.toContain(code);
    for (const element of Array.from(container.querySelectorAll('*'))) expect(element.textContent).not.toMatch(/^\s*:|:\s*$|\w+_\w+:/);
    // idempotency_mismatch and unknown_variant aren't requeueable (unknown_variant reopens instead), nor are the payload-final
    // invalid_quantity and underpaid (#1925): no Retry. Every other code keeps it under Needs attention.
    expect(screen.queryAllByRole('button', { name: 'Retry' }))
      .toHaveLength(['idempotency_mismatch', 'unknown_variant', 'invalid_quantity', 'underpaid'].includes(code) ? 0 : 1);
  });

  it('#1925: draws no Retry for a sale refused overpaid, which the payload alone decides', () => {
    render(<OrdersList orders={[order('r', { syncStatus: 'rejected', error: { code: 'overpaid', message: 'x' } })]} onRetry={async () => 0} />);
    expect(screen.getAllByText(refusals.platform_error)).toHaveLength(2);
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
  });

  it('L2: a store_configuration refusal on a store-created order with no Retry names no button', () => {
    const { container } = render(<OrdersList orders={[order('r', { syncStatus: 'rejected',
      error: { code: 'store_configuration', message: 'x', data: { orderId: '115', displayId: '1001' } } })]}
      onRetry={async () => 0} onCancelOnStore={async () => ({ kind: 'done', status: 'cancelled' })} />);
    expect(screen.getAllByText(configurationNoRetry)).toHaveLength(2);
    expect(container.textContent).not.toContain('press');
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
  });

  // ADR-107: the store no longer declares paymentWithoutSession, and a payment on the sale is marked as taken with no session open.
  const refusedNoSession = 'The online store refused this sale: part of it was paid while no register session was open, and the store no longer accepts that. Ask a manager.';
  const invalidPayload = (data?: Record<string, unknown>) => order('r', { syncStatus: 'rejected', error: { code: 'invalid_payload', message: 'x', ...(data ? { data } : {}) } });
  const again = ' Once the store accepts it again, press ';

  it.each([[undefined, `${refusedNoSession}${again}Retry.`], ['Sync', `${refusedNoSession}${again}Sync.`], [null, refusedNoSession]])(
    'NS17 names the payment taken with no session open, with retryLabel %j', (retryLabel, sentence) => {
      expect(render(<OrderSyncNotices order={invalidPayload({ paymentWithoutSession: 1 })} retryLabel={retryLabel} />).container.textContent).toBe(sentence);
    });

  it('NS17 draws its Retry under Needs attention', async () => {
    const onRetry = vi.fn(async () => 1);
    render(<OrdersList orders={[invalidPayload({ paymentWithoutSession: 1 })]} onRetry={onRetry} />);
    const attention = within(screen.getByRole('heading', { name: 'Needs attention' }).parentElement!);
    expect(attention.getByText(`${refusedNoSession}${again}Retry.`)).toBeTruthy();
    await act(async () => { fireEvent.click(attention.getByRole('button', { name: 'Retry' })); });
    expect(onRetry).toHaveBeenCalledWith(['r']);
  });

  it.each([[undefined], [{ paymentWithoutSession: 2 }], [{ orderCreate: 3 }]])('NS18 keeps today\'s sentence for invalid_payload with data %j', (data) => {
    expect(render(<OrderSyncNotices order={invalidPayload(data)} />).container.textContent).toBe(refusals.invalid_payload);
  });

  it('NS19 names it too when the refused sale left an order on the store', () => {
    render(<OrdersList orders={[invalidPayload({ paymentWithoutSession: 1, orderId: '115', displayId: '1001' })]}
      onRetry={async () => 0} onCancelOnStore={async () => ({ kind: 'done', status: 'cancelled' })} />);
    expect(screen.getAllByText(refusedNoSession)).toHaveLength(2);
    expect(screen.queryByText(refusals.platform_error)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
  });

  it('AR4 shows the refusal but offers Retry only for the non-admin platform error', () => {
    const orders = ['TALLY_ADMIN_REJECTED', 'NOT_FOUND'].map(platformCode => order(platformCode, {
      syncStatus: 'rejected', error: { code: 'platform_error', message: 'Refused', data: { platformCode } },
    }));
    render(<OrdersList orders={orders} onRetry={async () => 0} />);
    const attention = within(screen.getByRole('heading', { name: 'Needs attention' }).parentElement!);
    const admin = within(attention.getByTestId('order-row-TALLY_ADMIN_REJECTED').parentElement!);
    const other = within(attention.getByTestId('order-row-NOT_FOUND').parentElement!);
    expect(admin.getByText(refusals.platform_error)).toBeTruthy();
    expect(admin.queryByRole('button', { name: 'Retry' })).toBeNull();
    expect(other.getByRole('button', { name: 'Retry' })).toBeTruthy();
  });

  it.each([
    ['an unknown code', { code: 'future_code', message: 'Something new (distinctive)' }],
    ['no error', undefined],
  ])('shows the generic sentence, with Retry, for a rejected order with %s', (_, error) => {
    const { container } = render(<OrdersList orders={[order('r', { syncStatus: 'rejected', error })]} onRetry={async () => 0} />);
    expect(screen.getAllByText(refusals.platform_error)).toHaveLength(2);
    expect(container.textContent).not.toMatch(/future_code|distinctive/);
    expect(screen.getAllByRole('button', { name: 'Retry' })).toHaveLength(1);
  });

  it('asks for a manual check instead of Retry on an idempotency mismatch', () => {
    render(<OrdersList orders={[order('m', { syncStatus: 'rejected', error: { code: 'idempotency_mismatch', message: 'Differs' } })]}
      onRetry={async () => 0} />);
    expect(screen.getAllByText(refusals.idempotency_mismatch)).toHaveLength(2);
    expect(screen.queryByText('Differs')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
  });

  // Registers c1a (ADR-032, late sale).
  it('explains a late sale under Needs attention and Recent, with Retry only when it is also rejected', () => {
    const late = 'Taken after the register closed. It is not in that register\'s closure.';
    const view = render(<OrdersList orders={[order('l', { lateSessionId: 'closed' })]} onRetry={async () => 0} />);
    expect(headers()).toEqual(['Needs attention', 'Recent']);
    expect(screen.getAllByText(late)).toHaveLength(2);
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
    view.rerender(<OrdersList orders={[order('l', { lateSessionId: 'closed', syncStatus: 'rejected', error: { code: 'invalid', message: 'no' } })]}
      onRetry={async () => 0} />);
    expect(screen.getAllByText(late)).toHaveLength(2);
    expect(screen.getAllByRole('button', { name: 'Retry' })).toHaveLength(1);
  });

  // ADR-077, Front desk 2026-11-21: a carried sale re-sent after its closed session's closure counted it.
  it('explains a sale recorded after its register closed, and leaves the late line to late sales', () => {
    const after = 'Recorded after the register closed. Its payment is in that register\'s closure.';
    const late = 'Taken after the register closed. It is not in that register\'s closure.';
    const view = render(<OrdersList orders={[order('a', { countedInClosureOf: 'closed' })]} onRetry={async () => 0} />);
    expect(screen.getAllByText(after).length).toBeGreaterThan(0);
    expect(screen.queryByText(late)).toBeNull();
    view.rerender(<OrdersList orders={[order('l', { lateSessionId: 'closed' })]} onRetry={async () => 0} />);
    expect(screen.getAllByText(late)).toHaveLength(2);
    expect(screen.queryByText(after)).toBeNull();
  });

  it('calls onRetry with the order id and stays retrying until the order leaves rejected', async () => {
    const rejected = order('r', { syncStatus: 'rejected', error: { code: 'platform_error', message: 'gone' } });
    let settle!: (count: number) => void;
    const onRetry = vi.fn(() => new Promise<number>((resolve) => { settle = resolve; }));
    const view = render(<OrdersList orders={[rejected]} onRetry={onRetry} />);
    const retry = () => screen.getByRole('button', { name: 'Retry' });
    expect(retry().getAttribute('aria-disabled')).toBeNull();
    await act(async () => { fireEvent.click(retry()); });
    expect(onRetry).toHaveBeenCalledWith(['r']);
    expect(retry().getAttribute('aria-disabled')).toBe('true');
    await act(async () => { fireEvent.click(retry()); });
    expect(onRetry).toHaveBeenCalledTimes(1);
    await act(async () => { settle(1); });
    expect(retry().getAttribute('aria-disabled')).toBe('true');
    view.rerender(<OrdersList orders={[{ ...rejected, syncStatus: 'pending', error: undefined }]} onRetry={onRetry} />);
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
  });

  it('enables Retry again when nothing was requeued', async () => {
    const onRetry = vi.fn(async () => 0);
    render(<OrdersList orders={[order('r', { syncStatus: 'rejected' })]} onRetry={onRetry} />);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Retry' })); });
    expect(onRetry).toHaveBeenCalledWith(['r']);
    expect(screen.getByRole('button', { name: 'Retry' }).getAttribute('aria-disabled')).toBeNull();
  });

  it('renders the footer after the sections, and keeps an unparseable date as is by default', () => {
    render(<OrdersList orders={[order('a', { createdAt: 'corrupt date' })]} onRetry={async () => 0}
      footer={<span>Send feedback</span>} />);
    expect(screen.getByText('Send feedback')).toBeTruthy();
    expect(screen.getByText(/^corrupt date · /)).toBeTruthy();
  });

  // Ported from medusapos/app `563b03c4`'s `describe('Orders screen and sync status')`.
  it('shows only Recent when no orders need attention', () => {
    render(<OrdersList orders={[order('a'), order('b', { syncStatus: 'applied' })]} onRetry={async () => 0}
      footer={<a href="#">Send feedback</a>} />);
    expect(headers()).toEqual(['Recent']);
    expect(screen.getByRole('link', { name: 'Send feedback' })).toBeTruthy();
  });

  it.each([16, 15] as const)('W1 shows the fractional stock warning only at 16 (sent at %i)', sentVersion => {
    const warned = order('warned', { syncStatus: 'applied', sentVersion,
      warnings: [{ code: 'insufficient_stock', variantId: 'blue', quantity: 0.5 }] });
    render(<OrdersList orders={[warned]} onRetry={async () => 0} formatDate={formatDate} />);
    expect(screen.queryAllByText('0.5 sold without stock: Blue shirt')).toHaveLength(sentVersion === 16 ? 2 : 0);
  });

  it('lists attention first, including errors, both warnings, totals and server display IDs', () => {
    // A single, one-item line (unlike this file's other orders' default quantity of 2), to match
    // medusapos/app's savedSale() and its "1 item"/"3 items" assertions below.
    const base = order('base', { lines: [{ id: 'line-base', productId: 'shirt', variantId: 'blue', name: 'Blue shirt',
      sku: 'BLUE', quantity: 1, unitPriceMinor: 1200, discountMinor: 0, netMinor: 1200, taxLines: [] }],
      subtotalMinor: 1200, totalMinor: 1200 });
    const rejected = { ...base, id: 'rejected', syncStatus: 'rejected' as const, error: { code: 'invalid', message: 'Unknown variant' } };
    const warned = { ...base, id: 'warned', syncStatus: 'applied' as const, serverRefs: { orderId: 'server', displayId: '42', totalMinor: 1000 },
      lines: base.lines.map((line) => ({ ...line, quantity: 3 })),
      warnings: [{ code: 'insufficient_stock' as const, variantId: 'blue', quantity: 2 },
        { code: 'total_mismatch' as const, serverMinor: 1000, expectedMinor: 1200 }] };
    render(<OrdersList orders={[rejected, warned, base]} onRetry={async () => 0} formatDate={formatDate} />);
    expect(headers()).toEqual(['Needs attention', 'Recent']);
    const money = formatMoney({ amount: base.totalMinor, currency: base.currency });
    for (const label of [refusals.platform_error, '2 sold without stock: Blue shirt',
      `Store total ${formatMoney({ amount: 1000, currency: base.currency })} vs POS ${formatMoney({ amount: 1200, currency: base.currency })}`,
      'Order warned · #42 · 3 items']) {
      expect(screen.getAllByText(label)).toHaveLength(2);
    }
    expect(screen.getAllByText(/^Order (rejected|base) · 1 item$/)).toHaveLength(3);
    const dateAndTotal = `${formatDate(base.createdAt)} · ${money}`;
    expect(screen.getByText(`${dateAndTotal} · Waiting to sync`)).toBeTruthy();
    expect(screen.getAllByText(`${dateAndTotal} · Synced`)).toHaveLength(2);
    expect(screen.getAllByText(`${dateAndTotal} · Not accepted`)).toHaveLength(2);
  });

  it.each(['invalid', 'idempotency_mismatch', 'coupon_invalid', 'total_mismatch', 'warnings'])('offers Retry only for requeueable rejections: %s', async (kind) => {
    const base = order('r');
    const orders: PosOrder[] = [kind === 'warnings'
      ? { ...base, syncStatus: 'applied', warnings: [{ code: 'total_mismatch', serverMinor: 1000, expectedMinor: 1200 }] }
      : { ...base, syncStatus: 'rejected', error: { code: kind, message: 'Rejected' } }];
    const onRetry = vi.fn().mockResolvedValue(1);
    render(<OrdersList orders={orders} onRetry={onRetry} />);
    if (kind === 'invalid') {
      await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Retry' })); });
      expect(onRetry).toHaveBeenCalledExactlyOnceWith(['r']);
    } else {
      expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
      expect(onRetry).not.toHaveBeenCalled();
    }
    expect(screen.queryAllByText(refusals.idempotency_mismatch)).toHaveLength(kind === 'idempotency_mismatch' ? 2 : 0);
  });

  it('renders no warning line and no NaN for an unknown warning code', () => {
    const warned = order('w', { syncStatus: 'applied', warnings: [{ code: 'future_code' }] as unknown as PosOrder['warnings'] });
    render(<OrdersList orders={[warned]} onRetry={async () => 0} />);
    expect(screen.queryByText(/NaN/)).toBeNull();
    expect(headers()).toEqual(['Recent']);
  });

  it('renders no Needs attention section or warning line for register_session_unknown', () => {
    const warned = order('w', { syncStatus: 'applied',
      warnings: [{ code: 'register_session_unknown', sessionId: 's-1' }] });
    const { container } = render(<OrdersList orders={[warned]} onRetry={async () => 0} />);
    expect(headers()).toEqual(['Recent']);
    const warnedText = container.textContent;
    cleanup();
    const unwarned = order('w', { syncStatus: 'applied', warnings: [] });
    const { container: unwarnedContainer } = render(<OrdersList orders={[unwarned]} onRetry={async () => 0} />);
    expect(warnedText).toBe(unwarnedContainer.textContent);
  });

  it('renders a tax_rate_mismatch with the rate as a percentage and both amounts', () => {
    const warned = order('w', { syncStatus: 'applied',
      warnings: [{ code: 'tax_rate_mismatch', ratePpm: 55000, expectedMinor: 120, serverMinor: 100 }] });
    render(<OrdersList orders={[warned]} onRetry={async () => 0} />);
    const expected = `Tax at 5.5%: store ${formatMoney({ amount: 100, currency: 'EUR' })} vs POS ${formatMoney({ amount: 120, currency: 'EUR' })}`;
    expect(screen.getAllByText(expected)).toHaveLength(2);
  });

  it('renders a customer_ignored as a guest sale naming the id', () => {
    const warned = order('w', { syncStatus: 'applied', warnings: [{ code: 'customer_ignored', customerId: 'cus_1' }] });
    render(<OrdersList orders={[warned]} onRetry={async () => 0} />);
    const expected = "The online store didn't recognise the customer on this sale, so it was saved as a guest sale. Customer id: cus_1.";
    expect(screen.getAllByText(expected)).toHaveLength(2);
  });

  const eur = (amount: number) => formatMoney({ amount, currency: 'EUR' });
  const card = `The ${eur(1200)} card payment`;
  const capture = { clientPaymentId: 'leg-card', paymentIntentId: 'pi-1' };
  it.each(['payment_capture_failed', 'payment_capture_uncertain'] as const)('labels an applied sale with a %s "Synced, not paid"', (code) => {
    const warning = code === 'payment_capture_failed' ? { ...capture, code, holdReleased: true } : { ...capture, code };
    const sale = order('w', { syncStatus: 'applied', payments: [{ id: 'leg-card', method: 'external', amountMinor: 1200 }], warnings: [warning] });
    render(<OrdersList orders={[sale]} formatDate={formatDate} onRetry={async () => 0} />);
    const dateAndTotal = `${formatDate(sale.createdAt)} · ${eur(sale.totalMinor)}`;
    expect(screen.getAllByText(`${dateAndTotal} · Synced, not paid`)).toHaveLength(2);
    expect(screen.queryAllByText(`${dateAndTotal} · Synced`)).toHaveLength(0);
  });

  it.each([
    [{ path: 'payments[0]', clientPaymentId: 'leg-card' }, `the ${eur(1200)} card payment`],
    [{ path: 'payments[0]', clientPaymentId: 'gone' }, 'a card payment'],
    [undefined, 'a card payment'],
  ] as const)('payment_unverified with data %j names %s', (data, what) => {
    const rejected = order('r', { syncStatus: 'rejected', error: { code: 'payment_unverified', message: 'x', ...(data ? { data } : {}) },
      payments: [{ id: 'leg-card', method: 'external', amountMinor: 1200 }] });
    render(<OrdersList orders={[rejected]} onRetry={async () => 0} />);
    expect(screen.getAllByText(`The online store refused this sale: it could not confirm ${what} with the card payment provider. Check that payment with the provider before taking payment again.`)).toHaveLength(2);
    expect(screen.queryByText(refusals.platform_error)).toBeNull();
  });

  it.each([
    ['renders a payment_capture_failed with the hold released', { ...capture, code: 'payment_capture_failed', holdReleased: true },
      `${card} did not go through. The customer was not charged. This sale is not paid.`],
    ['renders a payment_capture_failed with the hold kept', { ...capture, code: 'payment_capture_failed', holdReleased: false },
      `${card} did not go through. The customer was not charged, but a hold may show on their card for a few days. This sale is not paid.`],
    ['renders a payment_capture_uncertain', { ...capture, code: 'payment_capture_uncertain' },
      `${card} may or may not have gone through. Check it with the card payment provider before taking payment again; the store has not recorded this sale as paid.`],
    ['names a card payment it cannot find as "A card payment"', { ...capture, clientPaymentId: 'gone', code: 'payment_capture_failed', holdReleased: true },
      'A card payment did not go through. The customer was not charged. This sale is not paid.'],
  ] as const)('%s', (_name, warning, expected) => {
    const warned = order('w', { syncStatus: 'applied', payments: [{ id: 'leg-card', method: 'external', amountMinor: 1200 }], warnings: [warning] });
    render(<OrdersList orders={[warned]} onRetry={async () => 0} />);
    expect(screen.getAllByText(expected)).toHaveLength(2);
  });

  it.each([
    [`The online store worked out different figures for this sale. Subtotal: till ${eur(1050)}, store ${eur(1000)}.`,
      [{ field: 'subtotalMinor', tillMinor: 1050, serverMinor: 1000 }] as const],
    [`The online store worked out different figures for this sale. Subtotal: till ${eur(1050)}, store ${eur(1000)}. Tax: till ${eur(210)}, store ${eur(200)}.`,
      [{ field: 'subtotalMinor', tillMinor: 1050, serverMinor: 1000 }, { field: 'taxMinor', tillMinor: 210, serverMinor: 200 }] as const],
    [`The online store worked out different figures for this sale. grandTotalMinor: till ${eur(100)}, store ${eur(200)}.`,
      [{ field: 'grandTotalMinor', tillMinor: 100, serverMinor: 200 }] as const],
  ])('renders a figures_mismatch as one line: %s', (expected, fields) => {
    const warned = order('w', { syncStatus: 'applied', warnings: [{ code: 'figures_mismatch', fields: [...fields] }] });
    render(<OrdersList orders={[warned]} onRetry={async () => 0} />);
    expect(screen.getAllByText(expected)).toHaveLength(2);
  });

  const lineFigures = (lines: Array<{ lineId: string; field: string }>) => order('w', { syncStatus: 'applied',
    warnings: [{ code: 'line_figures_mismatch', lines: lines.map((line, i) => ({ ...line, tillMinor: 100 + i, serverMinor: 90 })) }] });
  it('counts one line for a line_figures_mismatch over one line\'s tax and total, with no Store total (O1)', () => {
    render(<OrdersList orders={[lineFigures([{ lineId: 'l1', field: 'taxMinor' }, { lineId: 'l1', field: 'totalMinor' }])]} onRetry={async () => 0} />);
    expect(screen.getAllByText('The online store worked out different figures for one line of this sale.').length).toBeGreaterThan(0);
    expect(screen.queryByText(/Store total/)).toBeNull();
  });

  it('counts 2 lines for a line_figures_mismatch over two lines (O2)', () => {
    render(<OrdersList orders={[lineFigures([{ lineId: 'l1', field: 'taxMinor' }, { lineId: 'l2', field: 'taxMinor' }])]} onRetry={async () => 0} />);
    expect(screen.getAllByText('The online store worked out different figures for 2 lines of this sale.').length).toBeGreaterThan(0);
  });

  it('lists a line_figures_mismatch order under Needs attention as well as Recent (O3)', () => {
    render(<OrdersList orders={[lineFigures([{ lineId: 'l1', field: 'totalMinor' }])]} onRetry={async () => 0} />);
    expect(headers()).toEqual(['Needs attention', 'Recent']);
    expect(screen.getAllByText('The online store worked out different figures for one line of this sale.')).toHaveLength(2);
  });

  it('C1 renders the rounding line only in Recent for a bridge within tolerance', () => {
    const warned = order('w', { syncStatus: 'applied',
      warnings: [{ code: 'total_mismatch', expectedMinor: 1200, serverMinor: 1199, bridgeMinor: 1 }] });
    render(<OrdersList orders={[warned]} onRetry={async () => 0} />);
    const expected = `Store calculated ${formatMoney({ amount: 1199, currency: 'EUR' })}; a rounding line of +${formatMoney({ amount: 1, currency: 'EUR' })} brought it to ${formatMoney({ amount: 1200, currency: 'EUR' })}`;
    expect(headers()).toEqual(['Recent']);
    expect(screen.getAllByText(expected)).toHaveLength(1);
  });

  it.each([
    ['C2 discounts are taxed rows', { discountsAreTaxedRows: true }, ['Recent']],
    ['C3 no provider', null, ['Needs attention', 'Recent']],
    ['C4 connector without the flag', {}, ['Needs attention', 'Recent']],
  ] as const)('%s', (_name, connector, sections) => {
    const base = order('w');
    const warned = order('w', { syncStatus: 'applied',
      lines: [0, 1].map((index) => ({ ...base.lines[0], id: `line-${index}`, discountMinor: 5 })),
      warnings: [{ code: 'total_mismatch', expectedMinor: 1200, serverMinor: 1198, bridgeMinor: 2 }] });
    const list = <OrdersList orders={[warned]} onRetry={async () => 0} />;
    render(connector ? <ConnectorProvider connector={connector as unknown as TallyConnector}>{list}</ConnectorProvider> : list);
    const expected = `Store calculated ${formatMoney({ amount: 1198, currency: 'EUR' })}; a rounding line of +${formatMoney({ amount: 2, currency: 'EUR' })} brought it to ${formatMoney({ amount: 1200, currency: 'EUR' })}`;
    expect(headers()).toEqual(sections);
    expect(screen.getAllByText(expected)).toHaveLength(sections.length);
  });

  it('renders the rounding line for a total_mismatch with a positive bridgeMinor', () => {
    const warned = order('w', { syncStatus: 'applied',
      warnings: [{ code: 'total_mismatch', expectedMinor: 1200, serverMinor: 1195, bridgeMinor: 5 }] });
    render(<OrdersList orders={[warned]} onRetry={async () => 0} />);
    const expected = `Store calculated ${formatMoney({ amount: 1195, currency: 'EUR' })}; a rounding line of +${formatMoney({ amount: 5, currency: 'EUR' })} brought it to ${formatMoney({ amount: 1200, currency: 'EUR' })}`;
    expect(screen.getAllByText(expected)).toHaveLength(2);
  });

  it('renders the rounding line for a total_mismatch with a negative bridgeMinor', () => {
    const warned = order('w', { syncStatus: 'applied',
      warnings: [{ code: 'total_mismatch', expectedMinor: 1195, serverMinor: 1200, bridgeMinor: -5 }] });
    render(<OrdersList orders={[warned]} onRetry={async () => 0} />);
    const expected = `Store calculated ${formatMoney({ amount: 1200, currency: 'EUR' })}; a rounding line of ${formatMoney({ amount: -5, currency: 'EUR' })} brought it to ${formatMoney({ amount: 1195, currency: 'EUR' })}`;
    expect(screen.getAllByText(expected)).toHaveLength(2);
  });

  it.each([0, 1])('blocks repeat Retry taps until requeue resolves %s or the order leaves rejected', async (result) => {
    const rejected: PosOrder = { ...order('r'), syncStatus: 'rejected' };
    let resolve!: (count: number) => void;
    const onRetry = vi.fn(() => new Promise<number>((done) => { resolve = done; }));
    render(<OrdersList orders={[rejected]} onRetry={onRetry} />);
    const retry = screen.getByRole('button', { name: 'Retry' });
    act(() => { fireEvent.click(retry); fireEvent.click(retry); });
    expect(onRetry).toHaveBeenCalledExactlyOnceWith(['r']);
    expect(retry.getAttribute('aria-disabled')).toBe('true');
    await act(async () => { resolve(result); });
    expect(retry.getAttribute('aria-disabled')).toBe(result === 0 ? null : 'true');
    fireEvent.click(retry);
    expect(onRetry).toHaveBeenCalledTimes(result === 0 ? 2 : 1);
  });

  it.each(['pending', 'applied'] as const)('clears Retry state when the outbox reports %s', async (syncStatus) => {
    const rejected: PosOrder = { ...order('r'), syncStatus: 'rejected' };
    const onRetry = vi.fn().mockResolvedValue(1);
    const view = render(<OrdersList orders={[rejected]} onRetry={onRetry} />);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Retry' })); });
    view.rerender(<OrdersList orders={[{ ...rejected, syncStatus }]} onRetry={onRetry} />);
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
    view.rerender(<OrdersList orders={[rejected]} onRetry={onRetry} />);
    expect(screen.getByRole('button', { name: 'Retry' }).getAttribute('aria-disabled')).toBeNull();
  });
});

describe('OrdersList history loading', () => {
  it('HL1: an empty Recent draws five skeleton rows while history loads', () => {
    render(<OrdersList orders={[]} historyLoading onRetry={async () => 0} />);
    const loading = screen.getByTestId('orders-loading');
    expect(loading.getAttribute('aria-busy')).toBe('true');
    expect(screen.getByLabelText('Loading orders…')).toBe(loading);
    expect(within(loading).getAllByTestId('orders-loading-row')).toHaveLength(5);
    expect(screen.queryByTestId('orders-empty')).toBeNull();
  });

  it('HL2: an outbox order is shown instead of skeleton rows', () => {
    render(<OrdersList orders={[order('a')]} historyLoading onRetry={async () => 0} />);
    expect(screen.queryByTestId('orders-loading')).toBeNull();
    expect(screen.getByTestId('order-row-a')).toBeTruthy();
  });

  it('HL3: a history row is shown instead of skeleton rows', () => {
    render(<OrdersList orders={[]} history={[historyRow('h1')]} historyLoading onRetry={async () => 0} />);
    expect(screen.queryByTestId('orders-loading')).toBeNull();
    expect(screen.getByTestId('history-row-h1')).toBeTruthy();
  });

  it('HL4: an empty Recent shows the empty line when historyLoading is absent or false', () => {
    const { rerender } = render(<OrdersList orders={[]} onRetry={async () => 0} />);
    expect(screen.getByTestId('orders-empty')).toBeTruthy();
    expect(screen.queryByTestId('orders-loading')).toBeNull();
    rerender(<OrdersList orders={[]} historyLoading={false} onRetry={async () => 0} />);
    expect(screen.getByTestId('orders-empty')).toBeTruthy();
    expect(screen.queryByTestId('orders-loading')).toBeNull();
  });
});

describe('OrdersList history rows (ADR-052 amendment 1)', () => {
  it.each([
    ['S1', undefined, undefined],
    ['S5', undefined, undefined],
    ['S6', 'Refund owed $4.00', undefined],
    ['S7', undefined, 'Refund not confirmed $10.00'],
  ] as const)('%s: history shows refund parts below the summary without expanding', (row, owed, pending) => {
    const history = [historyRow('h1', { currency: 'USD' })];
    const totalMinor = row === 'S7' ? 1000 : 600;
    const refund: PosRefund = {
      id: 'r', commandId: 'cmd', sessionId: 'session', registerId: 'till', envelope: {} as PosRefund['envelope'],
      createdAt: history[0]!.placedAt, updatedAt: history[0]!.placedAt,
      orderId: row === 'S5' ? 'other' : 'h1', status: 'applied', result: {
        totalMinor, byMethod: { card: totalMinor },
        refunds: [{ id: 'r', paymentId: 'p', state: row === 'S7' ? 'pending' : 'succeeded', totalMinor }],
        owed: row === 'S7' ? [] : [{ paymentId: 'p', methodId: 'card', totalMinor: 400 }],
      },
    };
    render(<MoneyFormatProvider locale="en-US">
      <OrdersList orders={[]} history={history} refunds={row === 'S1' ? undefined : [refund]} onRetry={async () => 0} formatDate={formatDate} />
    </MoneyFormatProvider>);
    const historyRowEl = screen.getByTestId('history-row-h1');
    expect(historyRowEl.textContent).toBe('Order R-h1 · 3 itemsdate:2026-09-25 · $15.00 · Delivered' + (owed ?? '') + (pending ?? ''));
    expect(within(historyRowEl).queryByTestId('history-refund-owed-h1')?.textContent).toBe(owed);
    expect(within(historyRowEl).queryByTestId('history-refund-unconfirmed-h1')?.textContent).toBe(pending);
  });

  it('shows a history row read-only with its reference, item count, date, total and state label as given', () => {
    render(<OrdersList orders={[]} history={[historyRow('h1')]} onRetry={async () => 0} formatDate={formatDate} />);
    expect(headers()).toEqual(['Recent']);
    expect(screen.getByText('Order R-h1 · 3 items')).toBeTruthy();
    expect(screen.getByText(`date:2026-09-25 · ${formatMoney({ amount: 1500, currency: 'EUR' })} · Delivered`)).toBeTruthy();
    expect(screen.queryByTestId('orders-empty')).toBeNull();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('says 1 item for a history row with one item', () => {
    render(<OrdersList orders={[]} history={[historyRow('h1', { itemCount: 1 })]} onRetry={async () => 0} />);
    expect(screen.getByText('Order R-h1 · 1 item')).toBeTruthy();
  });

  it('hides a history row while the outbox has its clientOrderId, and shows it once the outbox drops the order', () => {
    const history = [historyRow('h1', { clientOrderId: 'o1' }), historyRow('h2', { clientOrderId: 'other' }), historyRow('h3')];
    const { rerender } = render(<OrdersList orders={[order('o1')]} history={history} onRetry={async () => 0} />);
    expect(screen.queryByTestId('history-row-h1')).toBeNull();
    expect(screen.getByTestId('history-row-h2')).toBeTruthy();
    expect(screen.getByTestId('history-row-h3')).toBeTruthy();
    expect(screen.getByTestId('order-row-o1')).toBeTruthy();
    rerender(<OrdersList orders={[]} history={history} onRetry={async () => 0} />);
    expect(screen.getByTestId('history-row-h1')).toBeTruthy();
  });

  it('merges outbox orders and history rows newest first', () => {
    const orders = [order('o10', { createdAt: '2026-09-25T10:00:00.000Z' }), order('o12', { createdAt: '2026-09-25T12:00:00.000Z' })];
    const history = [historyRow('h11', { placedAt: '2026-09-25T11:00:00.000Z' }), historyRow('h13', { placedAt: '2026-09-25T13:00:00.000Z' })];
    render(<OrdersList orders={orders} history={history} onRetry={async () => 0} />);
    expect(screen.getAllByTestId(/^(order|history)-row-/).map((row) => row.getAttribute('data-testid'))).toEqual([
      'history-row-h13', 'order-row-o12', 'history-row-h11', 'order-row-o10',
    ]);
  });

  it('puts an outbox order before a history row at the same time, and unparseable times last in given order', () => {
    const orders = [order('o', { createdAt: '2026-09-25T10:00:00.000Z' }), order('bad-o', { createdAt: 'not a date' })];
    const history = [historyRow('bad-h', { placedAt: 'nope' }), historyRow('h', { placedAt: '2026-09-25T10:00:00.000Z' })];
    render(<OrdersList orders={orders} history={history} onRetry={async () => 0} />);
    expect(screen.getAllByTestId(/^(order|history)-row-/).map((row) => row.getAttribute('data-testid'))).toEqual([
      'order-row-o', 'history-row-h', 'order-row-bad-o', 'history-row-bad-h',
    ]);
  });

  it('never lists a history row under Needs attention, and gives it no Retry', () => {
    render(<OrdersList orders={[order('r', { syncStatus: 'rejected', error: { code: 'platform_error', message: 'x' } })]}
      history={[historyRow('h1')]} onRetry={async () => 0} />);
    expect(headers()).toEqual(['Needs attention', 'Recent']);
    expect(screen.getAllByTestId('history-row-h1')).toHaveLength(1);
    expect(screen.getAllByRole('button', { name: 'Retry' })).toHaveLength(1);
  });

  it('renders exactly as before when history is absent, empty or wholly hidden', () => {
    const orders = [
      order('late', { createdAt: '2026-09-25T12:00:00.000Z' }),
      order('early', { createdAt: '2026-09-25T08:00:00.000Z' }),
      order('rej', { syncStatus: 'rejected', createdAt: '2026-09-25T10:00:00.000Z' }),
    ];
    // Each render takes a fresh useId for the row hints, so the hint ids are blanked before comparing.
    const html = (container: HTMLElement) => container.innerHTML.replace(/(\bid|aria-describedby)="[^"]*"/g, '$1=""');
    const original = html(render(<OrdersList orders={orders} onRetry={async () => 0} />).container);
    expect(screen.getAllByTestId(/^(order|history)-row-/).map((row) => row.getAttribute('data-testid')).slice(-3)).toEqual([
      'order-row-late', 'order-row-early', 'order-row-rej',
    ]);
    cleanup();
    const empty = html(render(<OrdersList orders={orders} history={[]} onRetry={async () => 0} />).container);
    expect(empty).toBe(original);
    cleanup();
    const hidden = html(render(<OrdersList orders={orders} history={[historyRow('x', { clientOrderId: 'late' })]} onRetry={async () => 0} />).container);
    expect(hidden).toBe(original);
  });

  it('shows the empty text only when no outbox order and no shown history row are left', () => {
    render(<OrdersList orders={[]} history={[historyRow('h1')]} onRetry={async () => 0} />);
    expect(screen.queryByTestId('orders-empty')).toBeNull();
    cleanup();
    render(<OrdersList orders={[]} history={[]} onRetry={async () => 0} />);
    expect(screen.getByTestId('orders-empty')).toBeTruthy();
  });
});

describe('OrdersList Retry place', () => {
  it('puts Retry after the notes and before the store warnings under Needs attention', () => {
    const rejected = order('r', { syncStatus: 'rejected', error: { code: 'platform_error', message: 'store message' },
      note: 'Deliver after 5', sentVersion: 6, warnings: [{ code: 'total_mismatch', serverMinor: 1000, expectedMinor: 1200 }] });
    render(<OrdersList orders={[rejected]} onRetry={async () => 0} />);
    const [sentence] = screen.getAllByText("The online store refused this sale. Ask the store owner to look at the till's sync log.");
    const [note] = screen.getAllByTestId('order-note-not-sent-r');
    const retry = screen.getByRole('button', { name: 'Retry' });
    const [warning] = screen.getAllByText(`Store total ${formatMoney({ amount: 1000, currency: 'EUR' })} vs POS ${formatMoney({ amount: 1200, currency: 'EUR' })}`);
    for (const [before, after] of [[sentence, note], [note, retry], [retry, warning]]) {
      expect(before.compareDocumentPosition(after) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }
  });
});

describe('card payment decisions in order notices', () => {
  const uncertain = { code: 'payment_capture_uncertain', clientPaymentId: 'p', paymentIntentId: 'pi' } as const;
  const failed = { ...uncertain, code: 'payment_capture_failed', holdReleased: false } as const;
  const hold = { state: 'failed', paymentId: 'p', holdReleased: false, at: '2026-12-21T11:00:00Z' } as const;
  const released = { ...hold, holdReleased: true };
  const captured = { state: 'captured', paymentId: 'p', at: '2026-12-21T12:00:00Z' } as const;
  const confirmed = 'Card payment of €8.00 confirmed by the store';
  const original = 'The €8.00 card payment may or may not have gone through. Check it with the card payment provider before taking payment again; the store has not recorded this sale as paid.';
  function show(paymentOutcomes: PosOrder['paymentOutcomes'], overrides: Partial<PosOrder> = {}) {
    const sale = order('sale', { syncStatus: 'applied', payments: [{ id: 'p', method: 'external', amountMinor: 800 }],
      warnings: [uncertain], paymentOutcomes, ...overrides });
    return render(<OrderSyncNotices order={sale} />).container;
  }

  it('O1 replaces the uncertain warning with a neutral confirmation', () => {
    expect(show([captured]).textContent).toBe(confirmed);
    const border = ownClassName(screen.getByText(confirmed).parentElement!);
    expect(border).toContain('border-border');
    expect(border).not.toContain('border-warning');
  });

  it('O2 replaces the uncertain warning when the hold was released', () => {
    expect(show([released]).textContent).toBe('Card payment of €8.00 was not taken');
  });

  it('O3 says the hold is still open', () => {
    expect(show([hold]).textContent).toBe('Card payment of €8.00 was not taken, hold still open');
  });

  it('O4 shows the latest answer when a failed capture is later confirmed', () => {
    expect(show([hold, captured]).textContent).toBe(confirmed);
  });

  it('O5 shows one notice per decided payment even with two warnings', () => {
    expect(show([captured], { warnings: [uncertain, failed] }).textContent).toBe(confirmed);
    expect(screen.getAllByText(confirmed)).toHaveLength(1);
  });

  it('O6 keeps both original warnings without an answer', () => {
    expect(show(undefined, { warnings: [uncertain, failed] }).textContent).toBe(original +
      'The €8.00 card payment did not go through. The customer was not charged, but a hold may show on their card for a few days. This sale is not paid.');
  });

  it('O7 an answer for another payment leaves this warning alone', () => {
    const payments = ['p', 'other'].map(id => ({ id, method: 'external' as const, amountMinor: 800 }));
    expect(show([{ ...captured, paymentId: 'other' }], { payments }).textContent).toBe(original);
    cleanup();
    const failedText = show(undefined, { payments, warnings: [failed] }).textContent;
    cleanup();
    expect(show([{ ...captured, paymentId: 'other' }], { payments, warnings: [failed] }).textContent).toBe(failedText);
  });

  it.each([
    [captured, 'A card payment was confirmed by the store'],
    [released, 'A card payment was not taken'],
    [hold, 'A card payment was not taken, hold still open'],
  ] as const)('O8 omits the amount for a missing payment (%j)', (answer, expected) => {
    expect(show([answer], { payments: [], warnings: [failed] }).textContent).toBe(expected);
  });

  it('O9 keeps the original warning on a pending order', () => {
    expect(show([captured], { syncStatus: 'pending' }).textContent).toBe(original);
  });
});
