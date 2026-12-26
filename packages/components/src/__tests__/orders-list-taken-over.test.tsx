import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { createRxDatabase, type RxCollection, type RxDatabase } from 'rxdb';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { formatMoney } from '@tallyui/core';
import { markTakenOverHandled, posOrderCollection, takenOverSessions, uuidv7, type PosOrder, type TakenOverSession } from '@tallyui/pos';
import { OrdersList } from '../sale/orders-list';

afterEach(cleanup);
const at = '2026-12-20T12:00:00.000Z';
const order = (id: string, fields: Partial<PosOrder> = {}): PosOrder => ({ id, sessionId: 's1', commandId: `c-${id}`, createdAt: at, updatedAt: at, currency: 'EUR', pricesIncludeTax: false,
  lines: [], customer: null, totalMinor: 1000, subtotalMinor: 1000, taxMinor: 0, discountMinor: 0, syncStatus: 'applied',
  payments: [{ id: `p-${id}`, method: 'cash', amountMinor: 1000 }], taxRounding: { granularity: 'per_order', mode: 'half_away_from_zero' }, ...fields });
const sales = (count: number) => Array.from({ length: count }, (_, index) => ({ orderId: `o${index}`, commandId: `c${index}` }));
const entry = (fields: Partial<TakenOverSession> = {}): TakenOverSession => ({ sessionId: 's1', registerId: 'reg-raw-id', takenOverAt: at, deviceName: 'Front till',
  count: 3, totals: [{ currency: 'EUR', count: 3, totalMinor: 12000 }], markable: sales(3), ...fields });
const money = (amount: number, currency = 'EUR') => formatMoney({ amount, currency });
const props = { orders: [] as PosOrder[], onRetry: async () => 0, formatDate: (iso: string) => `date:${iso.slice(0, 10)}`, registerName: () => 'Register 1' as string | undefined };
const headers = () => screen.queryAllByRole('heading').map((heading) => heading.textContent);
/** The card's lines of text, its button aside. */
const lines = (id = 's1') => Array.from(screen.getByTestId(`taken-over-${id}`).children).filter((node) => node.getAttribute('role') !== 'button').map((node) => node.textContent);
const button = (id = 's1') => screen.getByTestId(`taken-over-${id}-handled`);
const press = async (id = 's1') => { await act(async () => { fireEvent.click(button(id)); }); };
const disabled = (id = 's1') => button(id).getAttribute('aria-disabled') === 'true';
function deferred() {
  let resolve!: () => void, reject!: (error: Error) => void;
  const promise = new Promise<void>((done, fail) => { resolve = done; reject = fail; });
  return { promise, resolve, reject };
}

describe('OrdersList taken-over sessions (#3302)', () => {
  it('L1 shows nothing new without entries', () => {
    const html = (orders: PosOrder[], more: object) => {
      const view = render(<OrdersList {...props} orders={orders} {...more} />);
      const found = view.container.innerHTML.replace(/id="[^"]*"|aria-describedby="[^"]*"/g, '');
      expect(headers()).toEqual(orders.some(({ syncStatus }) => syncStatus === 'rejected') ? ['Needs attention', 'Recent'] : ['Recent']);
      view.unmount();
      return found;
    };
    for (const orders of [[], [order('a')], [order('a', { syncStatus: 'rejected' })]]) {
      const without = html(orders, {});
      expect(html(orders, { takenOver: [], onTakenOverHandled: async () => {} })).toBe(without);
      expect(without).not.toContain('taken-over');
    }
  });

  it('L2 shows the section for an entry alone', () => {
    render(<OrdersList {...props} takenOver={[entry()]} />);
    expect(headers()).toEqual(['Needs attention', 'Recent']);
    expect(lines()).toEqual(['Register 1 was taken over by another till', 'Taken over by Front till, date:2026-12-20', `3 sales, ${money(12000)} in total, are on no closing report.`]);
  });

  it('L3 puts the entry above an order that needs attention', () => {
    render(<OrdersList {...props} orders={[order('a', { syncStatus: 'rejected' })]} takenOver={[entry()]} />);
    expect(headers()).toEqual(['Needs attention', 'Recent']);
    expect(screen.getByTestId('taken-over-s1').compareDocumentPosition(screen.getAllByTestId('order-row-a')[0]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('L4 without a name the title says so, and the id is nowhere', () => {
    for (const registerName of [undefined, () => undefined]) {
      const view = render(<OrdersList {...props} registerName={registerName} takenOver={[entry()]} onTakenOverHandled={async () => {}} />);
      expect(lines()[0]).toBe('A register was taken over by another till');
      expect(button().getAttribute('aria-label')).toBe('Mark as handled: A register was taken over by another till');
      expect(view.container.innerHTML).not.toContain('reg-raw-id');
      view.unmount();
    }
  });

  it.each<[string, Partial<TakenOverSession>, string | undefined]>([
    ['both', {}, 'Taken over by Front till, date:2026-12-20'], ['device', { takenOverAt: undefined }, 'Taken over by Front till'],
    ['time', { deviceName: undefined }, 'Taken over date:2026-12-20'], ['none', { takenOverAt: undefined, deviceName: undefined }, undefined],
  ])('L5 the by-line with %s', (_name, fields, expected) => {
    render(<OrdersList {...props} takenOver={[entry(fields)]} />);
    expect(lines().slice(1, -1)).toEqual(expected ? [expected] : []);
  });

  it('L6 one sale, and a sentence per currency', () => {
    render(<OrdersList {...props} takenOver={[entry({ count: 4, markable: sales(4), totals: [{ currency: 'EUR', count: 1, totalMinor: 500 }, { currency: 'USD', count: 3, totalMinor: 900 }] })]} />);
    expect(lines().slice(2)).toEqual([`1 sale, ${money(500)} in total, is on no closing report.`, `3 sales, ${money(900, 'USD')} in total, are on no closing report.`]);
  });

  it.each([[1, 'EUR', 'sale', 'was'], [2, 'EUR', 'sales', 'were'], [2, 'USD', 'sales', 'were']] as const)('L7 names %i marked earlier in %s', (count, currency, noun, verb) => {
    render(<OrdersList {...props} takenOver={[entry({ handled: [{ currency, count, totalMinor: 700 }] })]} />);
    expect(lines().slice(3)).toEqual([`${count} more ${noun}, ${money(700, currency)} in total, ${verb} marked as handled earlier.`]);
  });

  it.each([[2, '1 of these sales can be marked once it is sent and has no entry of its own.'],
    [1, '2 of these sales can be marked once they are sent and have no entry of their own.'], [3, undefined]] as const)('L8 with %i of 3 markable', (count, expected) => {
    render(<OrdersList {...props} takenOver={[entry({ markable: sales(count) })]} />);
    expect(lines().slice(3)).toEqual(expected ? [expected] : []);
  });

  it('L9 shows the button only with a handler and a sale to mark', () => {
    const view = render(<OrdersList {...props} takenOver={[entry()]} />);
    expect(screen.queryByTestId('taken-over-s1-handled')).toBeNull();
    view.rerender(<OrdersList {...props} takenOver={[entry({ markable: [] })]} onTakenOverHandled={async () => {}} />);
    expect(screen.queryByTestId('taken-over-s1-handled')).toBeNull();
    view.rerender(<OrdersList {...props} takenOver={[entry()]} onTakenOverHandled={async () => {}} />);
    expect(button().textContent).toBe('Mark as handled');
    expect(button().getAttribute('aria-label')).toBe('Mark as handled: Register 1 was taken over by another till');
  });

  it('L10 one press runs once, and two entries are independent', async () => {
    const runs = { s1: deferred(), s2: deferred() }, first = entry(), second = entry({ sessionId: 's2' });
    const handled = vi.fn(({ sessionId }: TakenOverSession) => runs[sessionId as 's1' | 's2'].promise);
    render(<OrdersList {...props} takenOver={[first, second]} onTakenOverHandled={handled} />);
    // Both presses in one act: the button is not drawn disabled yet, so only the guard stops the second.
    await act(async () => { fireEvent.click(button()); fireEvent.click(button()); });
    expect(handled.mock.calls).toEqual([[first]]);
    expect([disabled(), disabled('s2')]).toEqual([true, false]);
    await press('s2');
    expect(handled.mock.calls).toEqual([[first], [second]]);
    await act(async () => { runs.s1.resolve(); });
    expect([disabled(), disabled('s2')]).toEqual([false, true]);
    await act(async () => { runs.s2.resolve(); });
    expect(disabled('s2')).toBe(false);
  });

  it('L11 a failure shows an alert, and a later success clears it', async () => {
    const handled = vi.fn<(entry: TakenOverSession) => Promise<void>>().mockRejectedValueOnce(new Error('disk full')).mockResolvedValueOnce();
    render(<OrdersList {...props} takenOver={[entry()]} onTakenOverHandled={handled} />);
    await press();
    expect(within(screen.getByTestId('taken-over-s1')).getByRole('alert').textContent).toBe('This could not be saved. Try again.');
    expect(disabled()).toBe(false);
    await press();
    expect(handled).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('L19 the alert shows only while there is a button to press again', async () => {
    const handled = vi.fn<(entry: TakenOverSession) => Promise<void>>().mockRejectedValueOnce(new Error('disk full')).mockResolvedValueOnce();
    const list = (fields?: Partial<TakenOverSession>) => <OrdersList {...props} takenOver={[entry(fields)]} onTakenOverHandled={handled} />;
    const view = render(list());
    await press();
    expect(screen.getByTestId('taken-over-s1-error')).toBeTruthy();
    view.rerender(list({ markable: [] }));
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByTestId('taken-over-s1-handled')).toBeNull();
    view.rerender(list());
    await press();
    expect(handled).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it.each([['   ', 'A register was taken over by another till'], [' Register 1 ', 'Register 1 was taken over by another till']])('L20 trims the register name "%s"', (name, title) => {
    render(<OrdersList {...props} registerName={() => name} takenOver={[entry()]} />);
    expect(lines()[0]).toBe(title);
  });

  it('L12 with the real functions the card is gone after the press', async () => {
    const db: RxDatabase = await createRxDatabase({ name: `takenoverui${uuidv7().replaceAll('-', '')}`, multiInstance: false, storage: wrappedValidateAjvStorage({ storage: getRxStorageMemory() }) });
    try {
      const { pos_orders } = await db.addCollections({ pos_orders: posOrderCollection() }) as unknown as { pos_orders: RxCollection<PosOrder> };
      await pos_orders.bulkInsert([order('a'), order('b')]);
      const session = { id: 's1', register_id: 'reg-raw-id', status: 'superseded' as const, opened_at_gmt: at };
      const read = async () => {
        const orders = (await pos_orders.find().exec()).map((row) => row.toJSON() as PosOrder);
        return { orders, takenOver: takenOverSessions({ sessions: [session], orders }) };
      };
      const list = async () => <OrdersList {...props} {...await read()} onTakenOverHandled={(pressed) => markTakenOverHandled(pos_orders, pressed)} />;
      const view = render(await list());
      expect(lines()[1]).toBe(`2 sales, ${money(2000)} in total, are on no closing report.`);
      await press();
      await vi.waitFor(async () => { expect((await read()).takenOver).toEqual([]); });
      view.rerender(await list());
      expect(screen.queryByTestId('taken-over-s1')).toBeNull();
      expect(headers()).toEqual(['Recent']);
    } finally {
      await db.remove();
    }
  });
});
