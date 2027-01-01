// The Return item key (#3641 PR 2). RK1 to RK13 are the rows of its spec: 2 shirts at 12.00 and a mug at 5.00, no tax, 29.00.
import type { ComponentProps, ReactNode } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createRxDatabase, type RxCollection, type RxDatabase } from 'rxdb';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import { wooProductTraits as traits } from '@tallyui/connector-woocommerce';
import { catalogueEntries, createOrderBuilder, createTaxContext, orderDraftSchema, RETURN_WITH_COUPON, TaxProvider, useSale, woocommerceDiscountCodes, writeOrderDraft } from '@tallyui/pos';
import { PortalHost } from '@tallyui/primitives';
import { Cart } from '../sale/cart';
import { NUMBER_TOO_LARGE, READ_AS_SCAN } from '../sale/entry-limits';
import { LinePopover } from '../sale/line-popover';
import { Tender } from '../sale/tender';
import { useTender } from '../sale/use-tender';
import { click } from './sale-harness';

vi.mock('react-native', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react-native')>()),
  useWindowDimensions: () => ({ width: 1280, height: 800, scale: 1, fontScale: 1 }),
}));

type Sale = ReturnType<typeof useSale>;
type Options = Partial<Parameters<typeof useSale>[1]>;
type CartProps = Partial<ComponentProps<typeof Cart>>;
type Approve = NonNullable<ComponentProps<typeof Cart>['approveReturn']>;
const [shirt, mug] = catalogueEntries([{ id: 10, name: 'Shirt', price: '12.00' }, { id: 20, name: 'Mug', price: '5.00' }], traits, { currency: 'EUR' });
const rate = { id: 1, code: 'VAT', label: 'VAT', rate: '10.0000', priority: 1, compound: false, shipping: true };
// Only the custom line of RK29 has a class, so everything else stays untaxed.
const tax = { pricesIncludeTax: false, ratesPpm: { default: 0 }, rounding: { granularity: 'woocommerce' as const, roundAtSubtotal: false },
  taxRates: { standard: [], low: [rate], high: [{ ...rate, id: 2, rate: '25.0000' }] } };
const without = { orderCreate: 14, coupons: true } as Options['capabilities'];
const store = { ...without, returnLines: true } as Options['capabilities'];
const discountCodes = woocommerceDiscountCodes.createDiscountCodes({
  find: async (code) => (code === 'ten' ? { id: 101, code: 'ten', discount_type: 'percent', amount: '10' } : null),
  productCategories: async () => new Map<number, { id: number }[]>() });

let db: RxDatabase<{ pos_drafts: RxCollection }> | undefined;
afterEach(async () => { cleanup(); vi.useRealTimers(); await db?.remove(); db = undefined; });

/** The base sale under the Cart; `options` go to useSale, `view` draws something else from the sale. */
function till(options: Options = {}, cart: CartProps = {}, view?: (sale: Sale) => ReactNode) {
  let latest!: Sale;
  function Till({ now }: { now: Options }) {
    latest = useSale({ currency: 'EUR' }, { registerId: 'r', cashierRef: '7', capabilities: store, returnLines: true, discountCodes, ...options, ...now });
    return view ? view(latest) : <Cart sale={latest} lineEditor="popover" lineCommit="close" {...cart} />;
  }
  const tree = (now: Options = {}) => <><TaxProvider {...tax}><Till now={now} /></TaxProvider><PortalHost /></>;
  const { rerender } = render(tree());
  act(() => { latest.add(shirt, traits); });
  act(() => { latest.add(mug, traits); });
  const [shirts, id] = latest.order.lineItems.map((line) => line.id);
  const set = (quantity: number, line = id) => act(() => { expect(latest.setQuantity(line, quantity)).toBeNull(); });
  set(2, shirts);
  return {
    id, set, sale: () => latest, use: (now: Options) => rerender(tree(now)),
    /** The mug's quantity (null: no mug) and the total, with no refusal shown. */
    holds(quantity: number | null, totalMinor: number) {
      expect(latest.order.lineItems.map((line) => line.quantity)).toEqual(quantity === null ? [2] : [2, quantity]);
      expect(latest.order.totalMinor).toBe(totalMinor);
      expect(latest.error).toBeNull();
    },
  };
}
const byId = (name: string) => screen.getByTestId(`quantity-popover-${name}`);
const query = (name: string) => screen.queryByTestId(`quantity-popover-${name}`);
const press = (...names: string[]) => names.forEach((name) => fireEvent.click(byId(name)));
const SIGN = 'keypad-key-sign';
const open = () => click('Edit quantity of Mug');
const key = (name: string) => fireEvent.keyDown(document.activeElement!, { key: name });
const lit = () => byId(SIGN).getAttribute('aria-pressed');
const disabled = (element: HTMLElement) => element.getAttribute('aria-disabled') === 'true';
const COMMITS = [['close', 'done', 'qty-value'], ['apply', 'apply', 'value']] as const;

/** `approveReturn` with its answers held back. */
interface Answer { resolve: (yes: boolean) => void; reject: (error: Error) => void }
function question() {
  let last!: Answer;
  const approveReturn = vi.fn<Approve>(() => new Promise<boolean>((resolve, reject) => { last = { resolve, reject }; }));
  return { approveReturn, answer: (say: (answer: Answer) => void) => act(async () => { say(last); }) };
}
const yes = (answer: Answer) => answer.resolve(true);

describe.each(COMMITS)('with lineCommit="%s"', (lineCommit, done, value) => {
  it('RK1, RK2: Return item turns the line into a returned item, and back', () => {
    const t = till({}, { lineCommit });
    open();
    expect(byId(SIGN).textContent).toBe('Return item');
    expect(lit()).toBe('false');
    expect(query('action-discount')).not.toBeNull();
    press(SIGN);
    expect(lit()).toBe('true');
    expect(byId(value).textContent).toBe('−1');
    t.holds(1, 2900);
    press(done);
    t.holds(-1, 1900);
    open();
    expect(lit()).toBe('true');
    expect(query('action-discount')).toBeNull();
    press(SIGN);
    expect(lit()).toBe('false');
    press(done);
    t.holds(1, 2900);
  });
  it('RK5: turns the sign of a typed number; a digit keeps the sign, and the last Backspace clears it', () => {
    const t = till({}, { lineCommit });
    open();
    const shows = (text: string, ...keys: string[]) => { press(...keys); expect(byId(value).textContent).toBe(text); };
    shows('−12', SIGN, 'keypad-key-1', 'keypad-key-2');
    shows('1', 'keypad-key-backspace', 'keypad-key-backspace');
    shows('1', SIGN, SIGN);
    shows('−3', 'keypad-key-3', SIGN);
    t.holds(1, 2900);
    press(done);
    t.holds(-3, 900);
  });
  it('RK6: Escape writes nothing', () => {
    const t = till({}, { lineCommit }), before = t.sale().order;
    open();
    press(SIGN);
    expect(lit()).toBe('true');
    key('Escape');
    expect(t.sale().order).toBe(before);
    t.holds(1, 2900);
  });
});

it('RK3, RK4: minus goes on from -1; plus stops there and the line stays', () => {
  const t = till();
  t.set(-1);
  open();
  expect(query('remove')).toBeNull();
  press('step-down');
  t.holds(-2, 1400);
  press('step-up');
  t.holds(-1, 1900);
  expect(disabled(byId('step-up'))).toBe(true);
  press('step-up');
  t.holds(-1, 1900);
});

it('RK4b: so does the inline plus', () => {
  const t = till({}, { lineEditor: 'inline' });
  t.set(-2);
  click('Increase Mug');
  t.holds(-1, 1900);
  expect(disabled(screen.getByRole('button', { name: 'Increase Mug' }))).toBe(true);
  click('Increase Mug');
  t.holds(-1, 1900);
  expect(screen.getAllByTestId('cart-line-quantity-value').map((node) => node.textContent)).toEqual(['2', '−1']);
});

it('RK7: refused while the sale holds a coupon', async () => {
  const t = till();
  await act(async () => { expect(await t.sale().applyCoupon('ten')).toBeNull(); });
  expect(t.sale().order.totalMinor).toBe(2610);
  open();
  press(SIGN, 'done');
  expect(t.sale().order.lineItems.map((line) => line.quantity)).toEqual([2, 1]);
  expect(t.sale().order.totalMinor).toBe(2610);
  expect(t.sale().error).toBe(RETURN_WITH_COUPON);
  expect(screen.getAllByText(RETURN_WITH_COUPON).length).toBeGreaterThan(0);
});

it.each<[string, Options]>([['RK8: the app did not ask', { returnLines: undefined }], ['RK8: the app said no', { returnLines: false }],
  ['RK9: the store does not take them', { capabilities: without }]])('%s: no key, and a negative quantity removes the line', (_row, options) => {
  const t = till(options);
  expect(t.sale().returnLines).toBe(false);
  open();
  expect(query(SIGN)).toBeNull();
  key('-');
  expect(byId('qty-value').textContent).toBe('1');
  press('done');
  t.holds(1, 2900);
  t.set(-1);
  t.holds(null, 2400);
});

describe('approveReturn', () => {
  it.each<[string, (answer: Answer) => void, number, number]>([
    ['yes', yes, -1, 1900], ['no', (answer) => answer.resolve(false), 1, 2900],
    ['an error', (answer) => answer.reject(new Error('offline')), 1, 2900]])('RK10, RK24: nothing is written before the answer; %s', async (_answer, say, quantity, total) => {
    const { approveReturn, answer } = question(), t = till({}, { approveReturn });
    open();
    press(SIGN);
    expect(approveReturn).not.toHaveBeenCalled();
    press('done');
    t.holds(1, 2900);
    expect(approveReturn.mock.calls).toEqual([[{ orderId: t.sale().order.id, lineId: t.id, name: 'Mug', quantity: -1, unitPriceMinor: 500 }]]);
    await answer(say);
    t.holds(quantity, total);
  });
  it('RK10b: a throw is a no', async () => {
    const approveReturn = vi.fn<Approve>(() => { throw new Error('broken'); }), t = till({}, { approveReturn });
    open();
    press(SIGN);
    await act(async () => { press('done'); });
    expect(approveReturn).toHaveBeenCalledTimes(1);
    t.holds(1, 2900);
  });
  it.each(['popover', 'inline'] as const)('RK10c: the %s minus asks when it gives back more', async (lineEditor) => {
    const { approveReturn, answer } = question(), t = till({}, { lineEditor, approveReturn });
    t.set(-1);
    if (lineEditor === 'inline') click('Decrease Mug');
    else { open(); press('step-down'); }
    t.holds(-1, 1900);
    expect(approveReturn.mock.calls.map(([input]) => input.quantity)).toEqual([-2]);
    await answer(yes);
    t.holds(-2, 1400);
  });
  it('RK11: plus gives back less and is written at once', () => {
    const { approveReturn } = question(), t = till({}, { approveReturn });
    t.set(-2);
    open();
    press('step-up');
    t.holds(-1, 1900);
    expect(approveReturn).not.toHaveBeenCalled();
  });

  type Till = ReturnType<typeof till>;
  it.each<[string, (t: Till) => unknown]>([
    ['the quantity changed', (t) => t.set(3)],
    ['the price changed', (t) => act(() => { expect(t.sale().setUnitPrice(t.id, 900)).toBeNull(); })],
    ['the line was removed', (t) => act(() => { t.sale().remove(t.id); })],
    ['the sale was parked', (t) => act(async () => { expect(await t.sale().park()).toBeNull(); })],
    ['the payment started', (t) => { act(() => { t.sale().startTender('cash'); }); expect(t.sale().stage.kind).toBe('tender'); }],
    ['returned lines went off', (t) => t.use({ returnLines: false })],
  ])('RK12: a yes writes nothing once %s', async (_change, change) => {
    db = await createRxDatabase<{ pos_drafts: RxCollection }>({ name: `returnkey${Math.random().toString(36).slice(2)}`, multiInstance: false,
      storage: wrappedValidateAjvStorage({ storage: getRxStorageMemory() }) });
    await db.addCollections({ pos_drafts: { schema: orderDraftSchema } });
    const { approveReturn, answer } = question(), t = till({ drafts: db.pos_drafts, autosave: false }, { approveReturn });
    open();
    press(SIGN, 'done');
    expect(approveReturn).toHaveBeenCalledTimes(1);
    await change(t);
    const before = t.sale().order;
    await answer(yes);
    expect(t.sale().order).toEqual(before);
    expect(t.sale().order.lineItems.every((line) => line.quantity > 0)).toBe(true);
    expect(t.sale().error).toBeNull();
  });
  it('RK19: one question at a time', async () => {
    const { approveReturn, answer } = question(), t = till({}, { approveReturn });
    open();
    press(SIGN, 'done');
    open();
    press('keypad-key-4', SIGN, 'done');
    expect(approveReturn).toHaveBeenCalledTimes(1);
    t.holds(1, 2900);
    await answer(yes);
    t.holds(-1, 1900);
    open();
    press('step-down');
    expect(approveReturn).toHaveBeenCalledTimes(2);
  });

  /** The mug at `quantity`, with a price typed in its Price form or its price popover. */
  function priced(quantity: number, lineEditor: 'inline' | 'popover' = 'inline') {
    const { approveReturn, answer } = question(), onPriceChange = vi.fn();
    const t = till({}, { lineEditor, canEditPrice: true, approveReturn, onPriceChange });
    t.set(quantity);
    const type = (price: number) => {
      if (lineEditor === 'popover') {
        click('Edit price of Mug');
        fireEvent.click(screen.getByTestId(`price-popover-keypad-key-${price}`));
        return fireEvent.click(screen.getByTestId('price-popover-done'));
      }
      fireEvent.click(screen.getAllByText('Price', { ignore: '[role="columnheader"], [role="columnheader"] *' })[1]);
      fireEvent.change(screen.getByTestId('price-input'), { target: { value: String(price) } });
      fireEvent.change(screen.getByTestId('price-reason'), { target: { value: 'Old receipt' } });
      return fireEvent.click(screen.getByTestId('price-apply'));
    };
    return { t, type, approveReturn, answer, onPriceChange, unitPrice: () => t.sale().order.lineItems.find((line) => line.id === t.id)!.unitPriceMinor };
  }
  it.each<['inline' | 'popover', string, (answer: Answer) => void, number, number]>([
    ['inline', 'yes', yes, 700, 1700], ['popover', 'yes', yes, 700, 1700], ['inline', 'no', (answer) => answer.resolve(false), 500, 1900],
    ['inline', 'an error', (answer) => answer.reject(new Error('offline')), 500, 1900],
  ])('RK20: a higher price on a returned line asks first (%s); %s', async (lineEditor, _answer, say, price, total) => {
    const { t, type, approveReturn, answer, onPriceChange, unitPrice } = priced(-1, lineEditor);
    type(7);
    expect(approveReturn.mock.calls).toEqual([[{ orderId: t.sale().order.id, lineId: t.id, name: 'Mug', quantity: -1, unitPriceMinor: 700 }]]);
    expect(unitPrice()).toBe(500);
    t.holds(-1, 1900);
    expect(onPriceChange).not.toHaveBeenCalled();
    await answer(say);
    expect(unitPrice()).toBe(price);
    t.holds(-1, total);
    const reason = lineEditor === 'inline' ? 'Old receipt' : undefined;
    expect(onPriceChange.mock.calls).toEqual(price === 700 ? [[{ lineId: t.id, fromMinor: 500, toMinor: 700, reason }]] : []);
    expect(approveReturn).toHaveBeenCalledTimes(1);
  });
  it.each([['RK21: a lower price on a returned line', -1, 3, 2100], ['RK22: a higher price on a sold line', 1, 7, 3100]])('%s is written at once', (_row, quantity, price, total) => {
    const { t, type, approveReturn, onPriceChange, unitPrice } = priced(quantity);
    type(price);
    expect(approveReturn).not.toHaveBeenCalled();
    expect(unitPrice()).toBe(price * 100);
    t.holds(quantity, total);
    expect(onPriceChange).toHaveBeenCalledTimes(1);
  });
  it.each<[string, (t: Till) => unknown]>([
    ['RK23: the quantity changed', (t) => t.set(-2)],
    ['RK23: the price changed', (t) => act(() => { expect(t.sale().setUnitPrice(t.id, 600)).toBeNull(); })],
    ['RK26: the payment screen opened', (t) => { act(() => { t.sale().startTender('cash'); }); expect(t.sale().stage.kind).toBe('tender'); }],
  ])('%s: a yes to the price writes nothing', async (_row, change) => {
    const { t, type, approveReturn, answer, onPriceChange } = priced(-1);
    type(7);
    expect(approveReturn).toHaveBeenCalledTimes(1);
    await change(t);
    const before = t.sale().order;
    await answer(yes);
    expect(t.sale().order).toEqual(before);
    expect(onPriceChange).not.toHaveBeenCalled();
  });
  it('RK25: a yes is written on the payment screen where the cart stays editable', async () => {
    const { approveReturn, answer } = question(), t = till({}, { lineEditor: 'inline', approveReturn });
    t.set(-1);
    act(() => { t.sale().startTender('cash'); });
    expect(t.sale().stage.kind).toBe('tender');
    click('Decrease Mug');
    expect(approveReturn).toHaveBeenCalledTimes(1);
    t.holds(-1, 1900);
    await answer(yes);
    expect(t.sale().stage.kind).toBe('tender');
    t.holds(-2, 1400);
  });
});

// A custom line of 10.00 in the 10% class beside the 29.00: 11.00 with its tax, 12.50 in the 25% class.
describe('RK29: the tax of a custom line in its Edit form', { timeout: 20_000 }, () => {
  /** Opens Edit on the custom line at `quantity`. `pick` tries the 25% class and says whether it could; `save` also renames the line. */
  function editing(quantity: number, cart: CartProps) {
    const t = till({ capabilities: { ...store!, lineTax: { none: true, classes: true } } },
      { taxClasses: [{ id: 'low', label: 'Low' }, { id: 'high', label: 'High' }], ...cart });
    act(() => { expect(t.sale().addCustomLine({ name: 'Engraving', priceMinor: 1000, taxClass: 'low', quantity })).toHaveProperty('id'); });
    const line = () => t.sale().order.lineItems[2];
    fireEvent.click(screen.getByRole('button', { name: /^Engraving, .+, actions$/ }));
    click('Edit Engraving');
    return {
      t, line,
      pick() {
        fireEvent.click(screen.getByTestId('line-record-tax'));
        const high = screen.queryByTestId('line-record-tax-class-high');
        if (high) fireEvent.click(high);
        return high !== null;
      },
      save() {
        fireEvent.change(screen.getByRole('textbox', { name: 'Name' }), { target: { value: 'Engraved' } });
        click('Save');
        expect(screen.queryByTestId('line-record-editor')).toBeNull();
        expect(line().name).toBe('Engraved');
      },
    };
  }
  it.each<[string, boolean, number, boolean, number, number]>([
    ['TE1: a returned line under approveReturn keeps its tax', true, -1, false, 1800, 1800],
    ['TE2: a sold line under approveReturn takes another', true, 1, true, 4000, 4150],
    ['TE3: a returned line without approveReturn takes another', false, -1, true, 1800, 1650],
  ])('%s', (_row, asks, quantity, picks, before, after) => {
    const { approveReturn } = question(), { t, line, pick, save } = editing(quantity, asks ? { approveReturn } : {});
    expect(t.sale().order.totalMinor).toBe(before);
    expect(pick()).toBe(picks);
    save();
    expect(line()).toMatchObject({ quantity, taxClass: picks ? 'high' : 'low' });
    expect(t.sale().order.totalMinor).toBe(after);
    expect(approveReturn).not.toHaveBeenCalled();
  });
  it('TE5: a class picked before the line became a returned one is not saved', () => {
    const { t, line, pick, save } = editing(1, { approveReturn: question().approveReturn });
    expect(pick()).toBe(true);
    expect(screen.getByTestId('line-record-tax').textContent).toContain('High');
    t.set(-1, line().id);
    expect(t.sale().order.totalMinor).toBe(1800);
    save();
    expect(line()).toMatchObject({ quantity: -1, taxClass: 'low' });
    expect(t.sale().order.totalMinor).toBe(1800);
  });
});

// The same 29.00 and custom line. `before`, `after`: the total when asked and once changed; `never`: what the yes would have made of it.
describe('RK30: a yes counts only for the tax and the sale it was asked about', { timeout: 20_000 }, () => {
  type Asked = Awaited<ReturnType<typeof asked>>;
  interface Start { quantity?: number; taxStatus?: 'none'; exempt?: boolean; price?: boolean; customers?: boolean; fee?: Parameters<Sale['addFee']>[0] }
  /** The manager is asked to return the custom line or, with `price`, to raise a returned one to 12.00. */
  async function asked({ quantity = 1, taxStatus, exempt = false, price = false, customers = false, fee }: Start = {}) {
    db = await createRxDatabase<{ pos_drafts: RxCollection }>({ name: `returnkey${Math.random().toString(36).slice(2)}`, multiInstance: false,
      storage: wrappedValidateAjvStorage({ storage: getRxStorageMemory() }) });
    await db.addCollections({ pos_drafts: { schema: orderDraftSchema } });
    // A customer pays 25% where a guest pays 10%; `raise` gives the guest the 25% too.
    const dear = createTaxContext({ ...tax, taxRates: { ...tax.taxRates, low: tax.taxRates.high } });
    let guest = createTaxContext(tax), drawn = true;
    const location = { taxBasedOn: 'billing', location: { country: '', state: '', city: '', postcode: '' }, addressUsed: 'base' } as const;
    const taxContextFor: Options['taxContextFor'] = (customer) => ({ taxContext: customer ? dear : guest, location });
    const { approveReturn, answer } = question();
    const t = till({ drafts: db.pos_drafts, autosave: false, capabilities: { ...store!, taxExempt: true }, ...(customers ? { taxContextFor } : {}) }, {},
      (sale) => (drawn ? <Cart sale={sale} lineEditor="popover" lineCommit="close" canEditPrice approveReturn={approveReturn} /> : null));
    act(() => { expect(t.sale().addCustomLine({ name: 'Engraving', priceMinor: 1000, taxClass: 'low', taxStatus, quantity })).toHaveProperty('id'); });
    if (exempt) act(() => { expect(t.sale().setTaxExempt(true)).toBe(true); });
    if (fee) act(() => { expect(t.sale().addFee(fee)).toHaveProperty('id'); });
    const { id } = t.sale().order.lineItems[2];
    const before = t.sale().order.totalMinor;
    click(`Edit ${price ? 'price' : 'quantity'} of Engraving`);
    if (price) for (const name of ['keypad-key-1', 'keypad-key-2', 'done']) fireEvent.click(screen.getByTestId(`price-popover-${name}`));
    else press(SIGN, 'done');
    expect(approveReturn.mock.calls).toEqual([[{ orderId: t.sale().order.id, lineId: id, name: 'Engraving',
      quantity: price ? quantity : -quantity, unitPriceMinor: price ? 1200 : 1000 }]]);
    return {
      t, id, before, approveReturn, answer, sale: t.sale, raise() { guest = dear; }, unmount() { drawn = false; t.use({}); },
      /** The quantity of every line, and the total. */
      holds(quantities: number[], totalMinor: number) {
        expect(t.sale().order.lineItems.map((line) => line.quantity)).toEqual(quantities);
        expect(t.sale().order.totalMinor).toBe(totalMinor);
      },
    };
  }
  const edit = (patch: Parameters<Sale['updateLine']>[1]) => ({ sale, id }: Asked) => act(() => { expect(sale().updateLine(id, patch)).toBeNull(); });
  // #3656 item 5: a percent fee follows the lines, so the returned line takes its part of the fee down with it.
  const tenPercent = { name: 'Service', amountMinor: 0, percent: 10, taxStatus: 'none' } as const;
  const taxedFee = { name: 'Service', amountMinor: 0, percent: 10, taxClass: 'low', amountIncludesTax: true } as const;
  const addFee = (fee: Parameters<Sale['addFee']>[0]) => ({ sale }: Asked) => act(() => { expect(sale().addFee(fee)).toHaveProperty('id'); });
  const editFee = (patch: Parameters<Sale['updateFee']>[1]) => ({ sale }: Asked) => act(() => { expect(sale().updateFee(sale().order.fees![0].id, patch)).toBeNull(); });
  const notExempt = ({ sale }: Asked) => { act(() => { expect(sale().setTaxExempt(false)).toBe(true); }); expect(sale().taxExempt).toBe(false); };

  it.each<[string, Start, number, (a: Asked) => unknown, number[], number, number | null]>([
    ['TQ1: the line went from the 10% class to the 25% class', {}, 4000, edit({ taxClass: 'high' }), [2, 1, 1], 4150, 1650],
    ['TQ2: the tax of the line was switched off', {}, 4000, edit({ taxStatus: 'none' }), [2, 1, 1], 3900, 1900],
    ['TQ2: the tax of the line was switched on', { taxStatus: 'none' }, 3900, edit({ taxStatus: 'taxable' }), [2, 1, 1], 4000, 1800],
    ['TQ3: the exemption was switched off', { exempt: true }, 3900, notExempt, [2, 1, 1], 4000, 1800],
    ['TQ4: a customer with other rates was set', { customers: true }, 4000, ({ sale }) => {
      act(() => { sale().setCustomer({ id: '7', name: 'Ada' }); });
      expect(sale().order.customer).toMatchObject({ id: '7' });
    }, [2, 1, 1], 4150, 1650],
    // A way to other rates that leaves `epoch` as it was. Another: RK31.
    ['TQ4: the rates changed, and the payment was started and cancelled', { customers: true }, 4000, ({ sale, raise }) => {
      act(() => { sale().startTender('cash'); });
      raise();
      act(() => { sale().cancelTender(); });
      expect(sale().stage.kind).toBe('cart');
    }, [2, 1, 1], 4150, 1650],
    ['TQ5: the sale was parked and resumed', {}, 4000, async ({ sale, id }) => {
      const parked = sale().order.id;
      await act(async () => { expect(await sale().park()).toBeNull(); });
      expect(sale().order.lineItems).toEqual([]);
      await act(async () => { expect(await sale().resume(parked)).toBeNull(); });
      expect([sale().order.id, sale().order.lineItems[2].id]).toEqual([parked, id]);
    }, [2, 1, 1], 4000, 1800],
    ['TQ6: the line was split', { quantity: 2 }, 5100, ({ sale, id }) => act(() => { expect(sale().splitLine(id)).toBeNull(); }), [2, 1, 1, 1], 5100, 1800],
    ['TQ7: a new sale was started', {}, 4000, ({ sale }) => act(() => { expect(sale().newSale()).toBeNull(); }), [], 0, null],
    ['TQ8: the Cart was unmounted', {}, 4000, ({ unmount }) => {
      unmount();
      expect(screen.queryByRole('button', { name: 'Edit quantity of Engraving' })).toBeNull();
    }, [2, 1, 1], 4000, 1800],
    ['TQ10: the exemption was switched off while a higher price was asked', { quantity: -1, exempt: true, price: true }, 1900, notExempt, [2, 1, -1], 1800, 1580],
    ['TQ11: a percent fee was added', {}, 4000, addFee(tenPercent), [2, 1, 1], 4390, 1990],
    ['TQ11: a second percent fee was added', { fee: tenPercent }, 4390, addFee({ ...tenPercent, name: 'Delivery', percent: 5 }), [2, 1, 1], 4585, 2085],
    ['TQ11: the percent fee was removed', { fee: tenPercent }, 4390, ({ sale }) => act(() => { expect(sale().removeFee(sale().order.fees![0].id)).toBeNull(); }),
      [2, 1, 1], 4000, 1800],
    ['TQ12: the percent fee went from 10% to 20%', { fee: tenPercent }, 4390, editFee({ percent: 20 }), [2, 1, 1], 4780, 2180],
    ['TQ13: the tax of the percent fee was switched on', { fee: tenPercent }, 4390, editFee({ taxStatus: 'taxable', taxClass: 'low' }), [2, 1, 1], 4429, 2009],
    ['TQ14: the percent fee no longer includes its tax', { fee: taxedFee }, 4390, editFee({ amountIncludesTax: false }), [2, 1, 1], 4429, 2009],
    // An exempt sale shows no rates, but a percent fee that includes its tax is still less that tax.
    ['TQ16: the percent fee of an exempt sale no longer includes its tax', { fee: taxedFee, exempt: true }, 4255, editFee({ amountIncludesTax: false }), [2, 1, 1], 4290, 2090],
    ['TQ16: the tax of the percent fee of an exempt sale was switched off', { fee: taxedFee, exempt: true }, 4255, editFee({ taxStatus: 'none' }), [2, 1, 1], 4290, 2090],
  ])('%s: the yes writes nothing', async (_row, start, before, change, quantities, after, never) => {
    const a = await asked(start);
    expect(a.before).toBe(before);
    await change(a);
    a.holds(quantities, after);
    await a.answer(yes);
    expect(a.sale().order.totalMinor).not.toBe(never);
    a.holds(quantities, after);
    expect(a.approveReturn).toHaveBeenCalledTimes(1);
  });
  it.each<[string, (a: Asked) => unknown, string]>([
    ['nothing changed', () => {}, 'Engraving'], ['only the name changed', edit({ name: 'Engraved' }), 'Engraved'],
  ])('TQ9: %s: the yes is written as asked', async (_row, change, name) => {
    const a = await asked();
    await change(a);
    a.holds([2, 1, 1], 4000);
    await a.answer(yes);
    expect(a.sale().order.lineItems[2]).toMatchObject({ id: a.id, name, unitPriceMinor: 1000, taxClass: 'low' });
    a.holds([2, 1, -1], 1800);
  });
  it.each<[string, Start, (a: Asked) => unknown, number[], number, number[], number]>([
    ['a fixed fee was added', {}, addFee({ name: 'Bag', amountMinor: 500, taxStatus: 'none' }), [2, 1, 1], 4500, [2, 1, -1], 2300],
    ['only the name of the percent fee changed', { fee: tenPercent }, editFee({ name: 'Table service' }), [2, 1, 1], 4390, [2, 1, -1], 1990],
    ['only the name of the percent fee of an exempt sale changed', { fee: taxedFee, exempt: true }, editFee({ name: 'Table service' }), [2, 1, 1], 4255, [2, 1, -1], 2073],
    ['another item was added to a sale with a percent fee', { fee: tenPercent },
      ({ sale }) => act(() => { expect(sale().addCustomLine({ name: 'Ribbon', priceMinor: 500, taxStatus: 'none' })).toHaveProperty('id'); }),
      [2, 1, 1, 1], 4940, [2, 1, -1, 1], 2540],
  ])('TQ15: %s: the yes is written as asked', async (_row, start, change, asks, before, quantities, after) => {
    const a = await asked(start);
    await change(a);
    a.holds(asks, before);
    await a.answer(yes);
    a.holds(quantities, after);
  });
});

// #3656 item 1: a parked sale with a payment keeps the rates it was parked with until that payment ends. Only the rates on the line tell.
const second = { ...rate, id: 3, code: 'CITY', priority: 2 };
it.each([
  ['10% became 25%', [rate], tax.taxRates.high, 3500, 3650, null],
  ['the second 10% became compound', [rate, second], [rate, { ...second, compound: true }], 3600, 3610, null],
  ['the second 10% was dropped', [rate, second], [rate], 3600, 3500, null],
  ['10% stayed', [rate], [rate], 3500, 3500, 1300],
  ['10% became another 10%', [rate], [{ ...rate, id: 4, code: 'NEW' }], 3500, 3500, 1300],
  ['10% on a percent fee became 25%', [rate], tax.taxRates.high, 3774, 3825, null],
  ['10% on a percent fee stayed', [rate], [rate], 3774, 3774, 1554],
  // Exempt: no rate shows on the sale, but an amount that includes its tax is still less that tax.
  ['25% became 10% on an exempt sale', tax.taxRates.high, [rate], 3200, 3309, null],
  ['25% stayed on an exempt sale', tax.taxRates.high, tax.taxRates.high, 3200, 3200, 1600],
  ['25% on a percent fee became 10% on an exempt sale', tax.taxRates.high, [rate], 3672, 3709, null],
  ['25% on a percent fee stayed on an exempt sale', tax.taxRates.high, tax.taxRates.high, 3672, 3672, 1512],
])('RK31: %s at the store while the sale was parked, and its payment is voided while the manager is asked', { timeout: 20_000 }, async (row, before, after, held, voided, returned) => {
  const onFee = row.includes('percent fee'); // the fee is taxed then, and the line is not
  const exempt = row.includes('exempt'); // the price of the line, or the fee, includes its tax then
  db = await createRxDatabase<{ pos_drafts: RxCollection }>({ name: `returnkey${Math.random().toString(36).slice(2)}`, multiInstance: false,
    storage: wrappedValidateAjvStorage({ storage: getRxStorageMemory() }) });
  await db.addCollections({ pos_drafts: { schema: orderDraftSchema } });
  const builder = createOrderBuilder({ currency: 'EUR', taxContext: createTaxContext({ ...tax, taxRates: { ...tax.taxRates, low: before } }) });
  builder.addLine({ productId: '10', variantId: '10', name: 'Shirt', quantity: 2, unitPrice: { amount: 1200, currency: 'EUR' } });
  builder.addLine({ productId: 'engraving', variantId: 'engraving', name: 'Engraving', unitPrice: { amount: 1000, currency: 'EUR', ...(exempt && !onFee ? { taxInclusive: true } : {}) },
    ...(onFee ? { taxStatus: 'none' } : { taxClass: 'low' }) });
  if (onFee) builder.addFee({ name: 'Service', amountMinor: 0, percent: 10, taxClass: 'low', ...(exempt ? { amountIncludesTax: true } : {}) });
  if (exempt) builder.setTaxExempt(true);
  builder.addPayment({ method: 'external', status: 'pending', amountMinor: 1000 });
  const parked = builder.getSnapshot();
  await writeOrderDraft(db.pos_drafts, parked);
  const now = createTaxContext({ ...tax, taxRates: { ...tax.taxRates, low: after } });
  const { approveReturn, answer } = question();
  const t = till({ drafts: db.pos_drafts, autosave: false, capabilities: { ...store!, taxExempt: true }, taxContextFor: () => ({ taxContext: now,
    location: { taxBasedOn: 'billing', location: { country: '', state: '', city: '', postcode: '' }, addressUsed: 'base' } }) }, { approveReturn });
  act(() => { expect(t.sale().newSale()).toBeNull(); });
  await act(async () => { expect(await t.sale().resume(parked.id)).toBeNull(); });
  const holds = (quantity: number, totalMinor: number) => {
    expect(t.sale().order.lineItems.map((line) => line.quantity)).toEqual([2, quantity]);
    expect(t.sale().order.totalMinor).toBe(totalMinor);
  };
  holds(1, held); // at the parked rates, whatever the store's are now
  click('Edit quantity of Engraving');
  press(SIGN, 'done');
  expect(approveReturn).toHaveBeenCalledTimes(1);
  act(() => { expect(t.sale().voidTender(t.sale().order.payments[0].id)).toBe(true); });
  holds(1, voided);
  await answer(({ resolve }) => resolve(true));
  if (returned === null) holds(1, voided); else holds(-1, returned); // null: the yes writes nothing
});

it('RK13: returned lines go off while the mug is at -2: plus is disabled, and the line can be removed', () => {
  const t = till();
  t.set(-2);
  t.use({ returnLines: false });
  open();
  expect(query(SIGN)).toBeNull();
  expect(disabled(byId('step-up'))).toBe(true);
  press('step-up');
  t.holds(-2, 1400);
  press('remove');
  t.holds(null, 2400);
});

describe('RK14: the keyboard', () => {
  const wait = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });

  it.each(['-', '−'])('"%s" turns the sign', (sign) => {
    vi.useFakeTimers();
    const t = till();
    open();
    for (const shown of ['−1', '1', '−1']) {
      wait(300);
      key(sign);
      expect(byId('qty-value').textContent).toBe(shown);
    }
    t.holds(1, 2900);
    press('done');
    t.holds(-1, 1900);
  });

  it('a scan whose code holds a - writes nothing', () => {
    vi.useFakeTimers();
    const t = till(), before = t.sale().order;
    open();
    wait(300);
    for (const name of [...'400-638-1333', 'Enter']) { key(name); wait(4); }
    wait(1000);
    expect(t.sale().order).toBe(before);
    t.holds(1, 2900);
    expect(screen.getByTestId('cart-line-price-error').textContent).toBe(READ_AS_SCAN);
  });
});

it('RK15: a number over the limit is refused with the sign too', () => {
  const t = till(), before = t.sale().order;
  open();
  press(...Array.from({ length: 7 }, () => 'keypad-key-9'), SIGN);
  expect(byId('qty-value').textContent).toBe('−9999999');
  press('done');
  expect(screen.getByText(NUMBER_TOO_LARGE)).toBeTruthy();
  expect(t.sale().order).toBe(before);
});

// The sale takes whole quantities only, so the part quantity is drawn from a changed copy.
const withMug = (sale: Sale, change: object): Sale => ({ ...sale, order: { ...sale.order,
  lineItems: sale.order.lineItems.map((line) => (line.name === 'Mug' ? { ...line, ...change } : line)) } });
it.each([['a negative price', { unitPriceMinor: -500 }], ['a part quantity', { quantity: 0.5 }]])('RK16: no key on a line with %s', (_row, change) => {
  till({}, {}, (sale) => <Cart lineEditor="popover" lineCommit="close" sale={withMug(sale, change)} />);
  open();
  expect(query('keypad-key-3')).not.toBeNull();
  expect(query(SIGN)).toBeNull();
});

it('RK17: no picking by item on the payment screen while an item is returned', () => {
  function Pay({ sale }: { sale: Sale }) {
    const tender = useTender(sale);
    return <Tender sale={sale} tender={tender} pickList={<Cart sale={sale} showTotal={false} picker={tender.picker} />} />;
  }
  const t = till({}, {}, (sale) => <Pay sale={sale} />), toggle = () => screen.getByTestId('tender-pick-items');
  const split = () => { act(() => { t.sale().startTender('cash'); }); fireEvent.click(screen.getByTestId('tender-split-chip')); };
  split();
  expect(disabled(toggle())).toBe(false);
  act(() => { t.sale().cancelTender(); });
  t.set(-1);
  split();
  expect(t.sale().order.totalMinor).toBe(1900);
  expect(disabled(toggle())).toBe(true);
  fireEvent.click(toggle());
  expect(screen.queryByTestId('tender-pick-list')).toBeNull();
});

it.each([true, false])('RK27: the inline minus removes a line of 0.5 (returnLines: %s)', (returnLines) => {
  const t = till({ returnLines }, {}, (sale) => <Cart sale={withMug(sale, { quantity: 0.5 })} />);
  click('Decrease Mug');
  t.holds(null, 2400);
});

it('RK28: an item returned mid-split clears every pick, and no line offers units to pick', () => {
  let tender!: ReturnType<typeof useTender>;
  function Bill({ sale }: { sale: Sale }) {
    tender = useTender(sale);
    return <><Cart sale={sale} picker={tender.picker} /><Tender sale={sale} tender={tender} /></>;
  }
  const t = till({}, {}, (sale) => <Bill sale={sale} />), shirts = t.sale().order.lineItems[0].id;
  act(() => { t.sale().startTender('cash'); });
  fireEvent.click(screen.getByTestId('tender-split-chip'));
  for (let unit = 0; unit < 2; unit += 1) fireEvent.click(screen.getByTestId(`cart-line-${shirts}-pick-plus`));
  expect(tender.state.pickedUnits).toEqual({ [shirts]: 2 });
  t.set(-1);
  expect(t.sale().stage.kind).toBe('tender');
  expect(tender.state.pickedUnits).toEqual({});
  expect(screen.queryAllByTestId(/-pick-plus$/)).toHaveLength(0);
});

it('RK18: draws a true minus sign and hands over the number', () => {
  const onApply = vi.fn(() => null);
  const line = (value: number) => <><LinePopover kind="quantity" lineName="Mug" currency="EUR" value={value} commit="close" signed onApply={onApply} /><PortalHost /></>;
  const { rerender } = render(line(1));
  open();
  press(SIGN);
  expect(byId('qty-value').textContent).toBe('\u22121');
  press('done');
  expect(onApply.mock.calls).toEqual([[-1]]);
  rerender(line(-1));
  expect(byId('trigger-value').textContent).toBe('\u22121');
});
