import { useState } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createRxDatabase, type RxDatabase } from 'rxdb';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import { formatMoney, type StoreSettings } from '@tallyui/core';
import { PortalHost } from '@tallyui/primitives';
import { medusaConnector } from '@tallyui/connector-medusa';
import {
  catalogueEntries, couponPricingBasis, createOrderBuilder, createTaxContext, orderDraftSchema, PARKED_SALE_SETTINGS_CHANGED, PARKED_SALE_SETTINGS_CHANGED_DISCARD, TaxProvider, taxProviderProps,
  useParkedSales, useSale, writeOrderDraft,
} from '@tallyui/pos';
import { I18nProvider } from '../i18n';
import { ParkedSales, type ParkedSalesProps } from '../sale/parked-sales';
import { formatStockSyncTime } from '../sale/catalogue';

const traits = medusaConnector.traits.product;
const entries = catalogueEntries([{
  id: 'shirt', title: 'Shirt', status: 'published', variants: [
    { id: 'blue', title: 'Blue', sku: 'BLUE', prices: [{ amount: 12.5, currency_code: 'eur' }] },
    { id: 'red', title: 'Red', sku: 'RED', prices: [{ amount: 10, currency_code: 'eur' }] },
  ],
}], traits);
const pricing: StoreSettings = { currency: 'EUR', pricesIncludeTax: false, taxRatesPpm: { default: 250000 } };
let db: RxDatabase;
let sale: ReturnType<typeof useSale>;

beforeEach(async () => {
  db = await createRxDatabase({
    name: `parkedsales${Math.random().toString(36).slice(2)}`,
    storage: wrappedValidateAjvStorage({ storage: getRxStorageMemory() }),
    multiInstance: false,
  });
  await db.addCollections({ pos_drafts: { schema: orderDraftSchema } });
});
afterEach(async () => {
  cleanup();
  await db.remove();
});

function renderSheet(overrides: Partial<Pick<ParkedSalesProps, 'parked' | 'onPark' | 'onResume' | 'onDiscard'>> = {}, wrapper?: React.ComponentType<{ children: React.ReactNode }>, settings = pricing) {
  const onOpenChange = vi.fn();
  function Harness() {
    const [open, setOpen] = useState(true);
    sale = useSale(settings, {
      registerId: 'register-1', cashierRef: 'cashier@store.test', capabilities: { orderCreate: 2 },
      drafts: db.pos_drafts,
    });
    const parkedSales = useParkedSales(db.pos_drafts);
    return <ParkedSales sale={sale} parked={parkedSales.parked} onDiscard={parkedSales.discard} currency="EUR" open={open} hour12={false}
      onOpenChange={(value) => { onOpenChange(value); setOpen(value); }} {...overrides} />;
  }
  render(<TaxProvider {...taxProviderProps(settings)}><Harness /><PortalHost /></TaxProvider>, { wrapper });
  return onOpenChange;
}

function addLines() {
  act(() => {
    sale.add(entries[0], traits);
    sale.add(entries[1], traits);
  });
}

async function parkCurrentSale() {
  const id = sale.order.id;
  fireEvent.click(screen.getByTestId('parked-sales-park'));
  await waitFor(() => {
    expect(screen.getByTestId(`parked-row-${id}`)).toBeTruthy();
    expect(sale.order.lineItems).toHaveLength(0);
  });
  return id;
}

it('disables Park for an empty cart, then stores the lines and shows their count and total', async () => {
  const onOpenChange = renderSheet();
  expect((screen.getByRole('button', { name: 'Park this sale' }) as HTMLButtonElement).disabled).toBe(true);
  addLines();
  act(() => sale.setCustomer({ id: 'c1', name: 'Alice' }));
  const before = sale.order;
  expect((screen.getByTestId('parked-sales-park') as HTMLButtonElement).disabled).toBe(false);
  const id = await parkCurrentSale();
  const drafts = await db.pos_drafts.find().exec();
  expect(drafts).toHaveLength(1);
  expect(JSON.parse(drafts[0].toJSON().data)).toEqual({ ...JSON.parse(JSON.stringify(before)), parkedBy: 'cashier@store.test' });
  const row = within(screen.getByTestId(`parked-row-${id}`));
  expect(row.getByText('2 items')).toBeTruthy();
  const total = formatMoney({ amount: before.totalMinor, currency: 'EUR' });
  expect(total).toBeDefined();
  expect(row.getByText(total!)).toBeTruthy();
  expect(row.getByText('Alice')).toBeTruthy();
  expect(row.getByText(formatStockSyncTime(new Date(drafts[0].parkedAt), undefined, false))).toBeTruthy();
  expect(row.getByRole('button', { name: 'Resume parked sale' })).toBeTruthy();
  expect(row.getByRole('button', { name: 'Discard parked sale' })).toBeTruthy();
  expect(screen.getByTestId('parked-sales')).toBeTruthy();
  expect(onOpenChange).not.toHaveBeenCalled();
});

it('formats a previous parked sale in the app language', () => {
  const parkedAt = '2025-02-12T10:42:00.000Z';
  renderSheet({
    parked: [{ id: 'previous', parkedAt, itemCount: 1, totalMinor: 1250, source: 'local' }],
  }, ({ children }) => <I18nProvider locale="fr">{children}</I18nProvider>);
  const row = within(screen.getByTestId('parked-row-previous'));
  expect(row.getByText(formatStockSyncTime(new Date(parkedAt), 'fr', false))).toBeTruthy();
  expect(row.queryByText(formatStockSyncTime(new Date(parkedAt), 'en', false))).toBeNull();
});

it('lists two parked sales newest first and only confirms one row at a time', async () => {
  renderSheet();
  addLines();
  const first = await parkCurrentSale();
  act(() => sale.add(entries[0], traits));
  const second = await parkCurrentSale();
  await act(async () => {
    await (await db.pos_drafts.findOne(first).exec())!.incrementalPatch({ parkedAt: '2026-09-20T12:00:00.000Z' });
    await (await db.pos_drafts.findOne(second).exec())!.incrementalPatch({ parkedAt: '2026-09-20T10:00:00.000Z' });
  });
  await waitFor(() => expect(screen.getAllByTestId(/^parked-row-/).map((row) => row.dataset.testid))
    .toEqual([`parked-row-${first}`, `parked-row-${second}`]));
  expect(within(screen.getByTestId(`parked-row-${second}`)).getByText('1 item')).toBeTruthy();
  fireEvent.click(screen.getByTestId(`parked-discard-${first}`));
  fireEvent.click(screen.getByTestId(`parked-discard-${second}`));
  expect(screen.queryByTestId(`parked-discard-confirm-${first}`)).toBeNull();
  expect(screen.getByTestId(`parked-discard-${first}`)).toBeTruthy();
  expect(screen.getByTestId(`parked-discard-confirm-${second}`)).toBeTruthy();
});

it('resumes the lines into the cart and closes the sheet', async () => {
  const onOpenChange = renderSheet();
  addLines();
  const lines = sale.order.lineItems.map(({ variantId, quantity }) => ({ variantId, quantity }));
  const id = await parkCurrentSale();
  fireEvent.click(screen.getByTestId(`parked-resume-${id}`));
  await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
  expect(sale.order.lineItems.map(({ variantId, quantity }) => ({ variantId, quantity }))).toEqual(lines);
  expect(await db.pos_drafts.findOne(id).exec()).toBeNull();
  expect(screen.queryByTestId('parked-sales')).toBeNull();
});

it('uses an app\'s park and resume handlers, showing refusals and closing on resume success', async () => {
  const onPark = vi.fn().mockResolvedValueOnce('Cannot park yet').mockResolvedValue(null);
  const onResume = vi.fn().mockResolvedValueOnce('Cannot resume yet').mockResolvedValue(null);
  const onOpenChange = renderSheet({
    onPark, onResume,
    parked: [{ id: 'app-draft', parkedAt: '2026-09-20T12:00:00.000Z', itemCount: 1, totalMinor: 1250, source: 'local' }],
  });
  addLines();
  const park = vi.spyOn(sale, 'park');
  const resume = vi.spyOn(sale, 'resume');
  fireEvent.click(screen.getByTestId('parked-sales-park'));
  await waitFor(() => expect(screen.getByTestId('parked-sales-error').textContent).toBe('Cannot park yet'));
  expect(onPark).toHaveBeenCalledExactlyOnceWith();
  expect(park).not.toHaveBeenCalled();
  fireEvent.click(screen.getByTestId('parked-sales-park'));
  await waitFor(() => expect(screen.queryByTestId('parked-sales-error')).toBeNull());
  expect(onPark).toHaveBeenCalledTimes(2);
  expect(park).not.toHaveBeenCalled();
  expect(onOpenChange).not.toHaveBeenCalled();
  fireEvent.click(screen.getByTestId('parked-resume-app-draft'));
  await waitFor(() => expect(screen.getByTestId('parked-sales-error').textContent).toBe('Cannot resume yet'));
  expect(onResume).toHaveBeenCalledExactlyOnceWith('app-draft');
  expect(resume).not.toHaveBeenCalled();
  expect(onOpenChange).not.toHaveBeenCalled();
  expect(screen.getByTestId('parked-sales')).toBeTruthy();
  fireEvent.click(screen.getByTestId('parked-resume-app-draft'));
  await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
  expect(onResume).toHaveBeenCalledTimes(2);
  expect(onResume).toHaveBeenLastCalledWith('app-draft');
  expect(resume).not.toHaveBeenCalled();
  expect(screen.queryByTestId('parked-sales')).toBeNull();
});

it('refuses resume over a cart with lines and keeps the draft', async () => {
  const onOpenChange = renderSheet();
  addLines();
  const id = await parkCurrentSale();
  act(() => sale.add(entries[0], traits));
  const current = sale.order;
  fireEvent.click(screen.getByTestId(`parked-resume-${id}`));
  await waitFor(() => expect(screen.getByTestId('parked-sales-error').textContent)
    .toBe('Park or clear the current sale first'));
  expect(sale.order).toEqual(current);
  expect(await db.pos_drafts.findOne(id).exec()).not.toBeNull();
  expect(onOpenChange).not.toHaveBeenCalled();
});

it('K1: without discardCash, confirms with just the id and no radios', async () => {
  const onDiscard = vi.fn(async () => {});
  renderSheet({ onDiscard });
  addLines();
  const id = await parkCurrentSale();
  fireEvent.click(screen.getByTestId(`parked-discard-${id}`));
  expect(screen.queryByRole('radio')).toBeNull();
  fireEvent.click(screen.getByTestId(`parked-discard-confirm-${id}`));
  await screen.findByTestId(`parked-discard-${id}`);
  expect(onDiscard.mock.calls).toEqual([[id]]);
});

it('asks before discarding, keeps the draft on Cancel, and removes it on Confirm', async () => {
  renderSheet();
  addLines();
  const id = await parkCurrentSale();
  fireEvent.click(screen.getByTestId(`parked-discard-${id}`));
  expect(screen.getByText('Discard this parked sale?')).toBeTruthy();
  expect(await db.pos_drafts.findOne(id).exec()).not.toBeNull();
  fireEvent.click(screen.getByTestId(`parked-discard-cancel-${id}`));
  expect(screen.queryByText('Discard this parked sale?')).toBeNull();
  expect(screen.getByTestId(`parked-resume-${id}`)).toBeTruthy();
  expect(await db.pos_drafts.findOne(id).exec()).not.toBeNull();
  fireEvent.click(screen.getByTestId(`parked-discard-${id}`));
  fireEvent.click(screen.getByTestId(`parked-discard-confirm-${id}`));
  await waitFor(() => expect(screen.queryByTestId(`parked-row-${id}`)).toBeNull());
  expect(await db.pos_drafts.findOne(id).exec()).toBeNull();
  expect(screen.getByTestId('parked-sales-empty').textContent).toBe('No parked sales.');
});

it('shows the billing name on a parked guest row', () => {
  renderSheet({ parked: [
    { id: 'guest', parkedAt: '2026-12-17T10:00:00.000Z', itemCount: 1, totalMinor: 1250, source: 'local', billingName: 'Jane Doe' },
  ] });
  expect(within(screen.getByTestId('parked-row-guest')).getByText('Jane Doe')).toBeTruthy();
});

it('shows the billing name before the customer name on a parked row', () => {
  renderSheet({ parked: [
    { id: 'customer', parkedAt: '2026-12-17T10:00:00.000Z', itemCount: 1, totalMinor: 1250, source: 'local',
      customerName: 'Acme Ltd', billingName: 'Priya Shah' },
  ] });
  const row = within(screen.getByTestId('parked-row-customer'));
  expect(row.getByText('Priya Shah')).toBeTruthy();
  expect(row.queryByText('Acme Ltd')).toBeNull();
});

it('labels only the parked sale that was unfinished when the till stopped', () => {
  const parkedAt = '2026-12-17T10:00:00.000Z';
  const row = { id: 'regular', parkedAt, itemCount: 1, totalMinor: 1250, source: 'local' } as const;
  renderSheet({ parked: [{ ...row, id: 'interrupted', unfinished: { sessionId: 's1', at: parkedAt } }, row] });
  const interrupted = within(screen.getByTestId('parked-row-interrupted'));
  expect(interrupted.getByTestId('parked-unfinished-interrupted').textContent).toBe('Unfinished: the till stopped during this sale');
  const regular = within(screen.getByTestId('parked-row-regular'));
  expect(regular.queryByTestId('parked-unfinished-regular')).toBeNull();
});

it('Close corner C2: the close button sits directly in the panel after the title', () => {
  renderSheet();
  const close = screen.getByTestId('parked-sales-dismiss');
  expect(close.parentElement).toBe(screen.getByTestId('parked-sales'));
  expect(screen.getByText('Parked sales').nextElementSibling).toBe(close);
});

it('shows an empty collection and dismisses the sheet', () => {
  const onOpenChange = renderSheet();
  expect(screen.getByText('Parked sales')).toBeTruthy();
  expect(screen.getByTestId('parked-sales-empty').textContent).toBe('No parked sales.');
  fireEvent.click(screen.getByTestId('parked-sales-dismiss'));
  expect(onOpenChange).toHaveBeenCalledWith(false);
});

it('catches a thrown resume error and keeps the draft and sheet', async () => {
  const onOpenChange = renderSheet();
  addLines();
  const id = await parkCurrentSale();
  await act(async () => {
    await (await db.pos_drafts.findOne(id).exec())!.incrementalPatch({ data: '{' });
  });
  fireEvent.click(screen.getByTestId(`parked-resume-${id}`));
  const error = await waitFor(() => screen.getByTestId('parked-sales-error'));
  expect(error.textContent).toBeTruthy();
  expect(error.textContent).not.toContain('SyntaxError');
  expect(await db.pos_drafts.findOne(id).exec()).not.toBeNull();
  expect(sale.order.lineItems).toHaveLength(0);
  expect(onOpenChange).not.toHaveBeenCalled();
});

it('shows a thrown error by its message alone, without its class name', async () => {
  class FooError extends Error {
    name = 'FooError';
  }
  renderSheet({ onResume: () => Promise.reject(new FooError('Finish first')) });
  addLines();
  const id = await parkCurrentSale();
  fireEvent.click(screen.getByTestId(`parked-resume-${id}`));
  await waitFor(() => expect(screen.getByTestId('parked-sales-error').textContent).toBe('Finish first'));
});

// #3202, P13: a sale paid under net prices with a coupon, resumed after the store changed to gross prices.
it('SW11: shows a paid sale that does not add up today in the app language, and keeps the dialog and its row', async () => {
  const builder = createOrderBuilder({ currency: 'EUR', taxContext: createTaxContext(taxProviderProps(pricing)) });
  const lineId = builder.addLine({ productId: 'shirt', name: 'Shirt', unitPrice: { amount: 1000, currency: 'EUR' } });
  builder.setCoupons(['save'], { kind: 'store-priced', basis: couponPricingBasis(builder.getSnapshot()),
    priced: new Map([['save', { couponId: 'c1', lines: [{ lineId, amountMinor: 100 }] }]]) });
  builder.addPayment({ method: 'cash', amountMinor: builder.getSnapshot().totalMinor });
  const paid = builder.getSnapshot();
  await writeOrderDraft(db.pos_drafts, paid);
  const french = 'Cette vente en attente ne correspond plus aux réglages du magasin.';
  const onOpenChange = renderSheet({}, ({ children }) => <I18nProvider locale="fr" resources={{ fr: { 'pos_sale.parked_sale_settings_changed_discard': french } }}>{children}</I18nProvider>,
    { ...pricing, pricesIncludeTax: true });
  fireEvent.click(await screen.findByTestId(`parked-resume-${paid.id}`));
  await waitFor(() => expect(screen.getByTestId('parked-sales-error').textContent).toBe(french));
  expect(screen.queryByText(PARKED_SALE_SETTINGS_CHANGED_DISCARD)).toBeNull();
  expect(onOpenChange).not.toHaveBeenCalled();
  expect(screen.getByTestId('parked-sales')).toBeTruthy();
  expect(screen.getByTestId(`parked-row-${paid.id}`)).toBeTruthy();
  expect(sale.order.lineItems).toHaveLength(0);
});

it('shows a refusal of Park in the app language, and an unknown one as given', async () => {
  const onPark = vi.fn<NonNullable<ParkedSalesProps['onPark']>>().mockResolvedValueOnce(PARKED_SALE_SETTINGS_CHANGED).mockResolvedValueOnce('The app said no.');
  renderSheet({ onPark }, ({ children }) => <I18nProvider locale="fr" resources={{ fr: { 'pos_sale.parked_sale_settings_changed': 'Refusée.' } }}>{children}</I18nProvider>);
  addLines();
  fireEvent.click(screen.getByTestId('parked-sales-park'));
  await waitFor(() => expect(screen.getByTestId('parked-sales-error').textContent).toBe('Refusée.'));
  fireEvent.click(screen.getByTestId('parked-sales-park'));
  await waitFor(() => expect(screen.getByTestId('parked-sales-error').textContent).toBe('The app said no.'));
});
