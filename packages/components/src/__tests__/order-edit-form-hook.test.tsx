/** OrderEditForm on the real useOrderEdit: the order in which the hook passes a new value and answers the save (#3356). */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { OrderEdit, OrderEditSnapshot, StoreOrder, SyncContext, TallyConnector } from '@tallyui/core';
import { useOrderEdit } from '@tallyui/pos';
import { PortalHost } from '@tallyui/primitives';
import { OrderEditForm, type OrderEditCustomer } from '../order/order-edit-form';

const context: SyncContext = { connectorId: 'fake', baseUrl: 'https://store.test', headers: {} };
const ORDER: StoreOrder = { id: '1', reference: '1', status: 'pending', placedAt: '2026-12-01T10:00:00Z', currency: 'USD', pricesIncludeTax: false,
  customer: null, lines: [], fees: [], shipping: [], coupons: [], taxLines: [], discountMinor: 0, discountTaxMinor: 0, taxMinor: 0, totalMinor: 100,
  payments: [], refunds: [] };
const options = [{ value: 'pending', label: 'Pending' }, { value: 'on-hold', label: 'On hold' }];
const SNAPSHOT: OrderEditSnapshot = { customerNote: 'Front door', customer: { id: '12', label: 'Brenda' }, billingAddress: { city: 'Hull' },
  shippingAddress: { city: 'Hull' }, status: { ...options[0]!, options } };
const ANN = { customer: { id: '7', label: 'Ann' }, billingAddress: { city: 'Leeds' }, shippingAddress: { city: 'Bath' } };
const LOCK = { online: true, storageDegraded: false, rows: [] };

const byId = (id: string) => screen.getByTestId(`order-edit-form-${id}`);
const off = (row: string) => byId(`${row}-save`).getAttribute('aria-disabled') === 'true';
const boxes = () => screen.queryAllByTestId(/-conflict$/).length;
const type = (id: string, value: string) => fireEvent.change(byId(id), { target: { value } });
const read = (id: string) => (byId(id) as HTMLInputElement).value;
const flush = () => act(async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); });
const press = async (id: string) => { fireEvent.click(byId(id)); await flush(); };
let pickCustomer: (next: OrderEditCustomer) => void;
const pickAnn = () => act(() => { pickCustomer({ ...ANN.customer, billingAddress: ANN.billingAddress, shippingAddress: ANN.shippingAddress }); });

function Till({ connector, shippingFollowsBilling }: { connector: Pick<TallyConnector, 'orderEdit' | 'getOrders'>; shippingFollowsBilling: boolean }) {
  const { edit } = useOrderEdit({ connector, context, orderId: '1', order: ORDER, lock: LOCK });
  if (edit.kind !== 'open') return null;
  const { customer, ...rows } = edit.form;
  return <><OrderEditForm {...rows} shippingFollowsBilling={shippingFollowsBilling}
    customer={customer && { ...customer, renderPicker: ({ onSelect }) => { pickCustomer = onSelect; return null; } }} /><PortalHost /></>;
}
async function open(snapshot = SNAPSHOT, { shippingFollowsBilling = false } = {}) {
  const readEdit = vi.fn<OrderEdit['read']>().mockResolvedValue(snapshot);
  const update = vi.fn<OrderEdit['update']>();
  const getOrders = vi.fn<NonNullable<TallyConnector['getOrders']>>().mockResolvedValue([ORDER]);
  const connector = { orderEdit: { fields: ['customerNote', 'customer', 'billingAddress', 'shippingAddress', 'status'], read: readEdit, update } as OrderEdit, getOrders };
  render(<Till connector={connector} shippingFollowsBilling={shippingFollowsBilling} />);
  await flush();
  return { readEdit, update, getOrders };
}

afterEach(cleanup);

describe('OrderEditForm on useOrderEdit', { timeout: 20_000 }, () => {
  it('F5 a rejected write followed by the new customer with old IDs shows the error, IDs and warning', async () => {
    const taxIds = [{ type: 'gb_vat', value: 'GB789' }];
    const { readEdit, update } = await open({ ...SNAPSHOT, taxIds });
    update.mockRejectedValueOnce(new Error('net'));
    readEdit.mockResolvedValue({ ...SNAPSHOT, ...ANN, taxIds });
    act(() => { pickCustomer({ ...ANN.customer, billingAddress: ANN.billingAddress, shippingAddress: ANN.shippingAddress,
      taxIds: [{ type: 'eu_vat', value: 'DE123' }] }); });
    await press('customer-save');
    expect(readEdit).toHaveBeenCalledTimes(2);
    expect(byId('customer-value').textContent).toBe('Ann');
    expect(byId('customer-error').textContent).toBe('The save may be incomplete.');
    expect(byId('customer-tax-ids').textContent).toBe('Tax IDs: GB789');
    expect(byId('customer-tax-ids-differ').textContent).toBe("Some tax IDs on this order are not this customer's. Correct them at the store.");
  });

  it('F6 a rejected write followed by the old customer keeps the connection error', async () => {
    const { readEdit, update } = await open({ ...SNAPSHOT, taxIds: [{ type: 'gb_vat', value: 'GB789' }] });
    update.mockRejectedValueOnce(new Error('net'));
    act(() => { pickCustomer({ ...ANN.customer, taxIds: [{ type: 'eu_vat', value: 'DE123' }] }); });
    await press('customer-save');
    expect(readEdit).toHaveBeenCalledTimes(2);
    expect(byId('customer-value').textContent).toBe('Brenda');
    expect(byId('customer-error').textContent).toBe('Could not save. Check the connection and try again.');
  });

  it("F7 a rejected pick followed by the old customer keeps the connection error and the old customer's warning", async () => {
    const taxIds = [{ type: 'gb_vat', value: 'GB789' }];
    const { readEdit, update } = await open({ ...SNAPSHOT, customer: ANN.customer, taxIds });
    const brenda = { ...SNAPSHOT, taxIds };
    update.mockResolvedValueOnce({ status: 'saved', snapshot: brenda });
    act(() => { pickCustomer({ ...SNAPSHOT.customer!, taxIds: [{ type: 'eu_vat', value: 'DE123' }] }); });
    await press('customer-save');
    const warning = "Some tax IDs on this order are not this customer's. Correct them at the store.";
    expect(byId('customer-tax-ids-differ').textContent).toBe(warning);

    update.mockRejectedValueOnce(new Error('net'));
    readEdit.mockResolvedValue(brenda);
    pickAnn();
    await press('customer-save');
    expect(readEdit).toHaveBeenCalledTimes(2);
    expect(byId('customer-value').textContent).toBe('Brenda');
    expect(byId('customer-error').textContent).toBe('Could not save. Check the connection and try again.');
    expect(byId('customer-tax-ids-differ').textContent).toBe(warning);
  });

  it('F8 saving a customer with an empty list removes the tax IDs and warning', async () => {
    const { update } = await open({ ...SNAPSHOT, taxIds: [{ type: 'gb_vat', value: 'GB789' }] });
    update.mockResolvedValueOnce({ status: 'saved', snapshot: { ...SNAPSHOT, ...ANN, taxIds: [] } });
    act(() => { pickCustomer({ ...ANN.customer, taxIds: [] }); });
    await press('customer-save');
    expect(update).toHaveBeenCalledTimes(1);
    expect(update.mock.calls[0]![2]).toMatchObject({ taxIds: { from: [{ type: 'gb_vat', value: 'GB789' }], to: [] } });
    expect(byId('customer-value').textContent).toBe('Ann');
    expect(screen.queryByTestId('order-edit-form-customer-tax-ids')).toBeNull();
    expect(screen.queryByTestId('order-edit-form-customer-tax-ids-differ')).toBeNull();
  });

  it('F9 saving a customer with unknown IDs shows the retained IDs and warning', async () => {
    const taxIds = [{ type: 'gb_vat', value: 'GB789' }];
    const { update } = await open({ ...SNAPSHOT, taxIds });
    update.mockResolvedValueOnce({ status: 'saved', snapshot: { ...SNAPSHOT, ...ANN, taxIds } });
    pickAnn();
    await press('customer-save');
    expect(byId('customer-value').textContent).toBe('Ann');
    expect(byId('customer-tax-ids').textContent).toBe('Tax IDs: GB789');
    expect(byId('customer-tax-ids-differ').textContent).toBe("Some tax IDs on this order are not this customer's. Correct them at the store.");
  });

  it('F10 picking the old customer again after a failed change does not show the incomplete save message', async () => {
    const taxIds = [{ type: 'gb_vat', value: 'GB789' }];
    const { readEdit, update } = await open({ ...SNAPSHOT, customer: ANN.customer, taxIds });
    const brenda = { ...SNAPSHOT, taxIds };
    update.mockResolvedValueOnce({ status: 'saved', snapshot: brenda });
    act(() => { pickCustomer({ ...SNAPSHOT.customer!, taxIds: [{ type: 'eu_vat', value: 'DE123' }] }); });
    await press('customer-save');

    update.mockRejectedValueOnce(new Error('net'));
    readEdit.mockResolvedValue(brenda);
    act(() => { pickCustomer({ ...ANN.customer, taxIds: [{ type: 'eu_vat', value: 'FR456' }] }); });
    await press('customer-save');
    act(() => { pickCustomer(SNAPSHOT.customer!); });
    expect(byId('customer-value').textContent).toBe('Brenda');
    expect(byId('customer-tax-ids-differ')).toBeTruthy();
    expect(byId('customer-error').textContent).toBe('Could not save. Check the connection and try again.');
  });

  it('F11 picking a third customer without saving keeps the incomplete save message', async () => {
    const taxIds = [{ type: 'gb_vat', value: 'GB789' }];
    const { readEdit, update } = await open({ ...SNAPSHOT, taxIds });
    update.mockRejectedValueOnce(new Error('net'));
    readEdit.mockResolvedValue({ ...SNAPSHOT, ...ANN, taxIds });
    act(() => { pickCustomer({ ...ANN.customer, taxIds: [{ type: 'eu_vat', value: 'DE123' }] }); });
    await press('customer-save');
    expect(byId('customer-error').textContent).toBe('The save may be incomplete.');
    act(() => { pickCustomer({ id: '18', label: 'Chris' }); });
    expect(byId('customer-value').textContent).toBe('Ann');
    expect(byId('customer-error').textContent).toBe('The save may be incomplete.');
  });

  it('F12 a retry that lands ends the incomplete save message, also when the store keeps another number', async () => {
    const taxIds = [{ type: 'gb_vat', value: 'GB789' }];
    const { update } = await open({ ...SNAPSHOT, taxIds });
    const pick = () => act(() => { pickCustomer({ ...ANN.customer, taxIds: [] }); });
    update.mockRejectedValueOnce(new Error('net'));
    pick();
    await press('customer-save');
    expect(byId('customer-error').textContent).toBe('Could not save. Check the connection and try again.');
    update.mockResolvedValueOnce({ status: 'saved', snapshot: { ...SNAPSHOT, customer: ANN.customer, taxIds } });
    pick();
    await press('customer-save');
    expect(byId('customer-value').textContent).toBe('Ann');
    expect(byId('customer-tax-ids-differ')).toBeTruthy();
    expect(screen.queryByTestId('order-edit-form-customer-error')).toBeNull();
  });

  it('F13 a rejected pick with unknown IDs followed by Ann with the old number shows only the tax ID warning', async () => {
    const taxIds = [{ type: 'gb_vat', value: 'GB789' }];
    const { readEdit, update } = await open({ ...SNAPSHOT, taxIds });
    update.mockRejectedValueOnce(new Error('net'));
    readEdit.mockResolvedValue({ ...SNAPSHOT, ...ANN, taxIds });
    pickAnn();
    await press('customer-save');
    expect(byId('customer-value').textContent).toBe('Ann');
    expect(byId('customer-tax-ids-differ').textContent).toBe("Some tax IDs on this order are not this customer's. Correct them at the store.");
    expect(screen.queryByTestId('order-edit-form-customer-error')).toBeNull();
  });

  it('F14 a rejected guest pick without a list followed by a guest with the old number shows the incomplete save message', async () => {
    const taxIds = [{ type: 'gb_vat', value: 'GB789' }];
    const guest = { id: null, label: '' };
    const { readEdit, update } = await open({ ...SNAPSHOT, taxIds });
    update.mockRejectedValueOnce(new Error('net'));
    readEdit.mockResolvedValue({ ...SNAPSHOT, customer: guest, taxIds });
    act(() => { pickCustomer(guest); });
    await press('customer-save');
    expect(byId('customer-value').textContent).toBe('Guest');
    expect(byId('customer-error').textContent).toBe('The save may be incomplete.');
  });

  it('F15 a rejected pick with an empty list followed by Ann with the old number shows the incomplete save message', async () => {
    const taxIds = [{ type: 'gb_vat', value: 'GB789' }];
    const { readEdit, update } = await open({ ...SNAPSHOT, taxIds });
    update.mockRejectedValueOnce(new Error('net'));
    readEdit.mockResolvedValue({ ...SNAPSHOT, ...ANN, taxIds });
    act(() => { pickCustomer({ ...ANN.customer, taxIds: [] }); });
    await press('customer-save');
    expect(byId('customer-value').textContent).toBe('Ann');
    expect(byId('customer-error').textContent).toBe('The save may be incomplete.');
  });

  it("H1 a failed note save whose re-read brings a colleague's note asks before the next save", async () => {
    const { readEdit, update } = await open();
    update.mockRejectedValueOnce(new Error('net'));
    readEdit.mockResolvedValue({ ...SNAPSHOT, customerNote: 'Back door' });
    type('note-input', 'Side door');
    await press('note-save');
    expect(byId('note-conflict').textContent).toContain('Back door');
    expect(byId('note-error')).toBeTruthy();
    expect(off('note')).toBe(true);
    await press('note-save');
    expect(update).toHaveBeenCalledTimes(1);
    update.mockResolvedValueOnce({ status: 'saved', snapshot: { ...SNAPSHOT, customerNote: 'Side door' } });
    await press('note-keep-mine');
    await press('note-save');
    expect(update).toHaveBeenLastCalledWith(context, '1', { field: 'customerNote', from: 'Back door', to: 'Side door' });
    expect(boxes()).toBe(0);
  });

  it('H2 a failed note save that had landed is clean after the re-read', async () => {
    const { readEdit, update } = await open();
    update.mockRejectedValueOnce(new Error('net'));
    readEdit.mockResolvedValue({ ...SNAPSHOT, customerNote: 'Side door' });
    type('note-input', 'Side door');
    await press('note-save');
    expect(readEdit).toHaveBeenCalledTimes(2);
    expect(boxes()).toBe(0);
    expect(screen.queryByTestId('order-edit-form-note-error')).toBeNull();
    expect(off('note')).toBe(true);
  });

  it("H3 a billing address typed for the previous customer is never written over the new customer's", async () => {
    const { update } = await open();
    update.mockResolvedValue({ status: 'saved', snapshot: { ...SNAPSHOT, ...ANN } });
    type('billing-fields-city', 'York');
    pickAnn();
    await press('customer-save');
    expect(read('billing-fields-city')).toBe('Leeds');
    expect(boxes()).toBe(0);
    expect(off('billing')).toBe(true);
    await press('billing-save');
    expect(update).toHaveBeenCalledTimes(1);
  });

  // A note save reads no order again, so the note is held in the update itself.
  it.each([
    { row: 'note', stored: { customerNote: 'Side door' }, stage: () => type('note-input', 'Side door') },
    { row: 'status', stored: { status: { ...options[1]!, options } }, stage: () => { fireEvent.click(byId('status-select')); fireEvent.click(byId('status-select-on-hold')); } },
    { row: 'customer', stored: ANN, stage: () => { type('billing-fields-city', 'York'); pickAnn(); } },
  ])('H4 $row: no box while its save is held in the hook, and none after', async ({ row, stored, stage }) => {
    const { update, getOrders } = await open();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    update.mockImplementation(async () => { if (row === 'note') await gate; return { status: 'saved', snapshot: { ...SNAPSHOT, ...stored } }; });
    getOrders.mockImplementation(async () => { await gate; return [ORDER]; });
    stage();
    await press(`${row}-save`);
    expect(getOrders).toHaveBeenCalledTimes(row === 'note' ? 0 : 1);
    expect(update).toHaveBeenCalledTimes(1);
    if (row === 'status') expect(byId('status-value').textContent).toBe('On hold'); // the new value has arrived
    expect(boxes()).toBe(0);
    await act(async () => { release(); });
    await flush();
    expect(boxes()).toBe(0);
    expect(off(row)).toBe(true);
    if (row === 'customer') expect(read('billing-fields-city')).toBe('Leeds');
  });

  it('R14 a lost billing answer followed by the new billing offers the copy from the old shipping', async () => {
    const { readEdit, update } = await open(SNAPSHOT, { shippingFollowsBilling: true });
    const billingAddress = { city: 'York' };
    const stored = { ...SNAPSHOT, billingAddress };
    update.mockRejectedValueOnce(new Error('net'));
    readEdit.mockResolvedValue(stored);
    type('billing-fields-city', billingAddress.city);
    await press('billing-save');
    expect(update).toHaveBeenCalledExactlyOnceWith(context, '1', { field: 'billingAddress', from: SNAPSHOT.billingAddress, to: billingAddress });
    expect(readEdit).toHaveBeenCalledTimes(2);
    expect(byId('shipping-linked').textContent).toBe('Same as billing');
    expect(off('shipping')).toBe(false);
    update.mockResolvedValueOnce({ status: 'saved', snapshot: { ...stored, shippingAddress: billingAddress } });
    await press('shipping-save');
    expect(update).toHaveBeenLastCalledWith(context, '1', { field: 'shippingAddress', from: SNAPSHOT.shippingAddress, to: billingAddress });
  });

  it('R15: a billing-only customer pick still sends shipping after a billing conflict', async () => {
    const { update } = await open(SNAPSHOT, { shippingFollowsBilling: true });
    const fresh = { ...SNAPSHOT, billingAddress: { city: 'York' } };
    const billingAddress = { ...ANN.billingAddress, email: 'ann@example.com' };
    const pick = { ...ANN.customer, billingAddress };
    const change = { field: 'customer', from: SNAPSHOT.customer, to: ANN.customer,
      shippingAddress: { from: SNAPSHOT.shippingAddress, to: ANN.billingAddress } };
    update.mockResolvedValueOnce({ status: 'conflict', snapshot: fresh });
    act(() => { pickCustomer(pick); });
    await press('customer-save');
    expect(read('billing-fields-city')).toBe(fresh.billingAddress.city);
    expect(read('shipping-fields-city')).toBe('Hull');
    update.mockResolvedValueOnce({ status: 'saved', snapshot: { ...SNAPSHOT, customer: ANN.customer, billingAddress, shippingAddress: ANN.billingAddress } });
    act(() => { pickCustomer(pick); });
    await press('customer-save');
    expect(update.mock.calls).toStrictEqual([
      [context, '1', { ...change, billingAddress: { from: SNAPSHOT.billingAddress, to: billingAddress } }],
      [context, '1', { ...change, billingAddress: { from: fresh.billingAddress, to: billingAddress } }],
    ]);
  });
});
