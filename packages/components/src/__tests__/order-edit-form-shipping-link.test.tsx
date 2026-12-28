import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CustomerAddress } from '@tallyui/core';
import { PortalHost } from '@tallyui/primitives';
import { OrderEditForm, type OrderEditChange, type OrderEditCustomer, type OrderEditFormProps, type OrderEditSaveResult } from '../order/order-edit-form';

const COPY = { firstName: 'Ann', lastName: 'Lee', company: 'Books', phone: '01234', address1: '12 High St', address2: 'Suite 2',
  city: 'Leeds', state: 'Yorkshire', postcode: 'LS1', country: 'GB' };
const BILLING = { ...COPY, email: 'ann@example.com' };
const OTHER = { ...COPY, city: 'Hull' };
const STORE = { ...COPY, city: 'Sheffield' };
const EDIT = { ...BILLING, city: 'York' };
const SHIP = { ...COPY, city: 'York' };
const SAVED = { kind: 'saved' } as const;

type Answer = OrderEditSaveResult<CustomerAddress>;
const saver = () => vi.fn<(change: OrderEditChange<CustomerAddress>) => Promise<Answer>>(async () => SAVED);
function hold(save: ReturnType<typeof saver>) {
  let resolve!: (value: Answer) => void;
  save.mockReturnValueOnce(new Promise<Answer>((yes) => { resolve = yes; }));
  return { resolve, finish: () => act(async () => { resolve(SAVED); }) };
}

const byId = (id: string) => screen.getByTestId(`order-edit-form-${id}`);
const query = (id: string) => screen.queryByTestId(`order-edit-form-${id}`);
const click = (id: string) => fireEvent.click(byId(id));
const press = async (id: string) => { await act(async () => { click(id); }); };
const disabled = (id: string) => byId(id).getAttribute('aria-disabled') === 'true';
const type = (id: string, value: string) => fireEvent.change(byId(id), { target: { value } });
const edit = () => type('billing-fields-city', EDIT.city);
const expectLinked = (save = false) => {
  expect(byId('shipping-linked').textContent).toBe('Same as billing');
  expect(byId('shipping-different').textContent).toBe('Use a different address');
  expect(screen.queryAllByTestId(/^order-edit-form-shipping-fields-/)).toHaveLength(0);
  if (save) expect(disabled('shipping-save')).toBe(false);
  else expect(query('shipping-save')).toBeNull();
};
const expectInputs = (address: CustomerAddress) => {
  expect(query('shipping-linked')).toBeNull();
  for (const [part, value] of Object.entries(address)) expect(byId(`shipping-fields-${part}`)).toHaveProperty('value', value);
  expect(query('shipping-fields-email')).toBeNull();
};
const expectNoLinks = () => {
  for (const id of ['shipping-linked', 'shipping-different', 'shipping-same']) expect(query(id)).toBeNull();
  expect(screen.queryByText('Same as billing')).toBeNull();
};
function mount(value: CustomerAddress = COPY, props: OrderEditFormProps = {}) {
  const billing = saver();
  const shipping = saver();
  const report = vi.fn();
  const form = (next: OrderEditFormProps) => <><OrderEditForm shippingFollowsBilling onUnsavedChange={report}
    billingAddress={{ value: BILLING, onSave: billing, showEmail: true }} shippingAddress={{ value, onSave: shipping }}
    {...props} {...next} /><PortalHost /></>;
  const { rerender, unmount } = render(form({}));
  return { billing, shipping, report, rerender: (next: OrderEditFormProps) => rerender(form(next)), unmount };
}

afterEach(cleanup);

describe('OrderEditForm shippingFollowsBilling', { timeout: 20_000 }, () => {
  it('K1: without the prop matching shipping stays editable and billing saves alone', async () => {
    const billing = saver();
    const shipping = saver();
    render(<><OrderEditForm billingAddress={{ value: BILLING, onSave: billing }} shippingAddress={{ value: COPY, onSave: shipping }} /><PortalHost /></>);
    expectNoLinks();
    expectInputs(COPY);
    expect(disabled('shipping-save')).toBe(true);
    edit();
    await press('billing-save');
    expect(billing).toHaveBeenCalledExactlyOnceWith({ from: BILLING, to: EDIT });
    expect(shipping).not.toHaveBeenCalled();
  });

  it('K2: matching shipping reads Same as billing', () => {
    mount();
    expectLinked();
  });

  it('K3: empty shipping reads Same as billing', () => {
    mount({});
    expectLinked();
  });

  it('K4: different shipping has its own fields and a link back to billing', () => {
    mount(OTHER);
    expectInputs(OTHER);
    expect(byId('shipping-same').textContent).toBe('Same as billing');
  });

  it('K5: shipping gets the complete copy without email only after billing saves', async () => {
    const { billing, shipping, report } = mount();
    const wait = hold(billing);
    edit();
    click('billing-save');
    expect(billing).toHaveBeenCalledExactlyOnceWith({ from: BILLING, to: EDIT });
    expect(shipping).not.toHaveBeenCalled();
    await wait.finish();
    expect(shipping.mock.calls).toStrictEqual([[{ from: COPY, to: SHIP }]]);
    expectLinked();
    expect(report).toHaveBeenLastCalledWith([]);
  });

  it('K6: empty shipping sends the empty address as from', async () => {
    const { billing, shipping, report } = mount({});
    const wait = hold(billing);
    edit();
    click('billing-save');
    expect(billing).toHaveBeenCalledExactlyOnceWith({ from: BILLING, to: EDIT });
    expect(shipping).not.toHaveBeenCalled();
    await wait.finish();
    expect(shipping.mock.calls).toStrictEqual([[{ from: {}, to: SHIP }]]);
    expectLinked();
    expect(report).toHaveBeenLastCalledWith([]);
  });

  it.each(['conflict', 'refused', 'throws'] as const)('K7: billing %s leaves shipping linked and unwritten', async (answer) => {
    const { billing, shipping } = mount();
    if (answer === 'throws') billing.mockRejectedValueOnce(new Error('network'));
    else if (answer === 'conflict') billing.mockResolvedValueOnce({ kind: 'conflict', fresh: { ...BILLING, city: STORE.city } });
    else billing.mockResolvedValueOnce({ kind: 'refused' });
    edit();
    await press('billing-save');
    expect(billing).toHaveBeenCalledExactlyOnceWith({ from: BILLING, to: EDIT });
    expect(shipping).not.toHaveBeenCalled();
    if (answer === 'conflict') expect(byId('billing-conflict').textContent).toContain(STORE.city);
    else expect(byId('billing-error').textContent).toContain(answer === 'throws' ? 'Could not save' : 'The store refused');
    expect(byId('billing-fields-city')).toHaveProperty('value', EDIT.city);
    expectLinked();
  });

  it('K8: a shipping conflict opens the copy and offers to save from the fresh address', async () => {
    const { billing, shipping, report } = mount();
    shipping.mockResolvedValueOnce({ kind: 'conflict', fresh: STORE });
    edit();
    await press('billing-save');
    expect(billing).toHaveBeenCalledExactlyOnceWith({ from: BILLING, to: EDIT });
    expect(shipping.mock.calls).toStrictEqual([[{ from: COPY, to: SHIP }]]);
    expectInputs(SHIP);
    expect(byId('shipping-conflict').textContent).toContain(STORE.city);
    expect(disabled('shipping-save')).toBe(false);
    expect(report).toHaveBeenLastCalledWith(['shippingAddress']);
    await press('shipping-save');
    expect(shipping.mock.calls[1]).toStrictEqual([{ from: STORE, to: SHIP }]);
    expect(report).toHaveBeenLastCalledWith([]);
  });

  it.each(['refused', 'throws'] as const)('K9: shipping %s leaves the copy open to retry', async (answer) => {
    const { billing, shipping, report } = mount();
    if (answer === 'throws') shipping.mockRejectedValueOnce(new Error('network'));
    else shipping.mockResolvedValueOnce({ kind: 'refused', message: 'Address refused' });
    edit();
    await press('billing-save');
    expect(billing).toHaveBeenCalledOnce();
    expectInputs(SHIP);
    expect(byId('shipping-error').textContent).toContain(answer === 'throws' ? 'Could not save' : 'Address refused');
    expect(report).toHaveBeenLastCalledWith(['shippingAddress']);
    await press('shipping-save');
    expect(shipping.mock.calls).toStrictEqual([[{ from: COPY, to: SHIP }], [{ from: COPY, to: SHIP }]]);
    expect(report).toHaveBeenLastCalledWith([]);
  });

  it('K10: Use a different address starts with the typed billing address and saves separately', async () => {
    const { billing, shipping } = mount();
    edit();
    click('shipping-different');
    expectInputs(SHIP);
    await press('billing-save');
    expect(billing).toHaveBeenCalledExactlyOnceWith({ from: BILLING, to: EDIT });
    expect(shipping).not.toHaveBeenCalled();
    expectInputs(SHIP);
  });

  it('K11: choosing Same as billing alone offers a shipping Save until written', async () => {
    const { billing, shipping, report } = mount(OTHER);
    click('shipping-same');
    expectLinked(true);
    expect(report).toHaveBeenLastCalledWith(['shippingAddress']);
    await press('shipping-save');
    expect(shipping.mock.calls).toStrictEqual([[{ from: OTHER, to: COPY }]]);
    expect(billing).not.toHaveBeenCalled();
    expectLinked();
    expect(report).toHaveBeenLastCalledWith([]);
  });

  it('K12: editing billing after choosing Same as billing moves both writes to billing Save', async () => {
    const { billing, shipping, report } = mount(OTHER);
    const wait = hold(billing);
    click('shipping-same');
    edit();
    expectLinked();
    expect(report).toHaveBeenLastCalledWith(['billingAddress', 'shippingAddress']);
    click('billing-save');
    expect(billing).toHaveBeenCalledExactlyOnceWith({ from: BILLING, to: EDIT });
    expect(shipping).not.toHaveBeenCalled();
    await wait.finish();
    expect(shipping.mock.calls).toStrictEqual([[{ from: OTHER, to: SHIP }]]);
    expectLinked();
    expect(report).toHaveBeenLastCalledWith([]);
  });

  it('K13: a new shipping address drops the unsaved choice', async () => {
    const { billing, shipping, report, rerender } = mount(OTHER);
    click('shipping-same');
    expectLinked(true);
    rerender({ shippingAddress: { value: STORE, onSave: shipping } });
    expectInputs(STORE);
    expect(report).toHaveBeenLastCalledWith([]);
    edit();
    await press('billing-save');
    expect(billing).toHaveBeenCalledOnce();
    expect(shipping).not.toHaveBeenCalled();
  });

  it('K14: a billing re-read matching shipping never hides typed shipping or a store question', () => {
    const { billing, shipping, rerender } = mount(OTHER);
    type('shipping-fields-city', SHIP.city);
    rerender({ billingAddress: { value: { ...BILLING, city: OTHER.city }, onSave: billing } });
    expectInputs(SHIP);
    rerender({ billingAddress: { value: { ...BILLING, city: STORE.city }, onSave: billing }, shippingAddress: { value: STORE, onSave: shipping } });
    expectInputs(SHIP);
    expect(byId('shipping-conflict').textContent).toContain(STORE.city);
    expect(byId('shipping-keep-mine')).toBeTruthy();
    expect(byId('shipping-use-store')).toBeTruthy();
    expect(disabled('shipping-save')).toBe(true);
  });

  it('K15: a shipping re-read during billing cannot replace the from of the press', async () => {
    const { billing, shipping, report, rerender } = mount();
    const wait = hold(billing);
    shipping.mockResolvedValueOnce({ kind: 'conflict', fresh: STORE });
    edit();
    click('billing-save');
    expect(billing).toHaveBeenCalledOnce();
    rerender({ shippingAddress: { value: STORE, onSave: shipping } });
    await wait.finish();
    expect(shipping.mock.calls).toStrictEqual([[{ from: COPY, to: SHIP }]]);
    expectInputs(SHIP);
    expect(byId('shipping-conflict').textContent).toContain(STORE.city);
    expect(report).toHaveBeenLastCalledWith(['shippingAddress']);
    await press('shipping-save');
    expect(shipping.mock.calls[1]).toStrictEqual([{ from: STORE, to: SHIP }]);
  });

  it('K16: replacement rows cannot redirect the second write to another order', async () => {
    const { billing, shipping, rerender } = mount();
    const wait = hold(billing);
    const newBilling = saver();
    const newShipping = saver();
    edit();
    click('billing-save');
    rerender({ billingAddress: { value: BILLING, onSave: newBilling }, shippingAddress: { value: COPY, onSave: newShipping } });
    await wait.finish();
    expect(billing).toHaveBeenCalledExactlyOnceWith({ from: BILLING, to: EDIT });
    expect(shipping.mock.calls).toStrictEqual([[{ from: COPY, to: SHIP }]]);
    expect(newBilling).not.toHaveBeenCalled();
    expect(newShipping).not.toHaveBeenCalled();
  });

  it('K17: locking during billing leaves the copy unsaved and disabled', async () => {
    const { billing, shipping, report, rerender } = mount();
    const wait = hold(billing);
    edit();
    click('billing-save');
    rerender({ locked: 'offline' });
    await wait.finish();
    expect(billing).toHaveBeenCalledExactlyOnceWith({ from: BILLING, to: EDIT });
    expect(shipping).not.toHaveBeenCalled();
    expectInputs(SHIP);
    expect(report).toHaveBeenLastCalledWith(['shippingAddress']);
    expect(disabled('shipping-save')).toBe(true);
  });

  it('K18: unmounting during billing still sends shipping without updating the form', async () => {
    const { billing, shipping, report, unmount } = mount();
    const wait = hold(billing);
    edit();
    click('billing-save');
    unmount();
    await wait.finish();
    expect(billing).toHaveBeenCalledOnce();
    expect(shipping.mock.calls).toStrictEqual([[{ from: COPY, to: SHIP }]]);
    expect(report.mock.calls).toEqual([[['billingAddress']], [[]]]);
  });

  it('K19: either read-only address prevents linking', () => {
    const { rerender } = mount(COPY, { shippingAddress: { value: COPY } });
    expectNoLinks();
    expect(byId('shipping-value').textContent).toContain(COPY.city);
    expect(byId('billing-fields-city')).toHaveProperty('value', BILLING.city);
    rerender({ shippingAddress: { value: COPY, onSave: saver() }, billingAddress: { value: BILLING } });
    expectNoLinks();
    expect(byId('billing-value').textContent).toContain(BILLING.city);
    expectInputs(COPY);
  });

  it('K20: saving a customer drops the choice and follows the stored addresses again', async () => {
    const change = vi.fn(async () => SAVED);
    const { shipping, report, rerender } = mount(OTHER, { customer: {
      value: { id: '1', label: 'Ann' }, onSave: change,
      renderPicker: ({ onSelect }) => <button type="button" onClick={() => onSelect({ id: '2', label: 'Ben' })}>Ben</button>,
    } });
    click('shipping-same');
    expectLinked(true);
    fireEvent.click(screen.getByText('Ben'));
    await press('customer-save');
    expect(change).toHaveBeenCalledOnce();
    expect(shipping).not.toHaveBeenCalled();
    expectInputs(OTHER);
    expect(report).toHaveBeenLastCalledWith([]);
    rerender({ shippingAddress: { value: COPY, onSave: shipping } });
    expectLinked();
  });

  it('K21: changing only billing email leaves matching shipping alone', async () => {
    const { billing, shipping } = mount();
    type('billing-fields-email', 'new@example.com');
    await press('billing-save');
    expect(billing).toHaveBeenCalledExactlyOnceWith({ from: BILLING, to: { ...BILLING, email: 'new@example.com' } });
    expect(shipping).not.toHaveBeenCalled();
    expectLinked();
  });

  it('K22: a lock disables both link buttons', () => {
    const { shipping, rerender } = mount(COPY, { locked: 'offline' });
    expectLinked();
    expect(disabled('shipping-different')).toBe(true);
    click('shipping-different');
    expectLinked();
    rerender({ shippingAddress: { value: OTHER, onSave: shipping } });
    expect(disabled('shipping-same')).toBe(true);
    click('shipping-same');
    expectInputs(OTHER);
  });

  it('K23: a second press during either write sends nothing more', async () => {
    const { billing, shipping } = mount();
    const first = hold(billing);
    const second = hold(shipping);
    edit();
    await act(async () => {
      click('billing-save');
      click('billing-save');
      expect(billing).toHaveBeenCalledOnce();
      expect(shipping).not.toHaveBeenCalled();
      first.resolve(SAVED);
      await billing.mock.results[0].value;
      await Promise.resolve();
      expect(shipping).toHaveBeenCalledOnce();
      click('billing-save');
    });
    expect(disabled('billing-save')).toBe(true);
    click('billing-save');
    await second.finish();
    expect(billing).toHaveBeenCalledOnce();
    expect(shipping).toHaveBeenCalledOnce();
    expectLinked();
  });

  it.each(['conflict', 'refused'] as const)('K24: chosen Same as billing, then billing Save: shipping %s opens the copy', async (answer) => {
    const { billing, shipping, report } = mount(OTHER);
    shipping.mockResolvedValueOnce(answer === 'conflict' ? { kind: 'conflict', fresh: STORE } : { kind: 'refused', message: 'Address refused' });
    click('shipping-same');
    edit();
    await press('billing-save');
    expect(billing).toHaveBeenCalledOnce();
    expect(shipping.mock.calls).toStrictEqual([[{ from: OTHER, to: SHIP }]]);
    expectInputs(SHIP);
    expect(byId(answer === 'conflict' ? 'shipping-conflict' : 'shipping-error').textContent).toContain(answer === 'conflict' ? STORE.city : 'Address refused');
    expect(report).toHaveBeenLastCalledWith(['shippingAddress']);
    await press('shipping-save');
    expect(shipping.mock.calls[1]).toStrictEqual([{ from: answer === 'conflict' ? STORE : OTHER, to: SHIP }]);
    expect(report).toHaveBeenLastCalledWith([]);
  });

  it.each(['conflict', 'refused'] as const)('K25: chosen Same as billing, then shipping Save: %s opens the copy', async (answer) => {
    const { billing, shipping, report } = mount(OTHER);
    shipping.mockResolvedValueOnce(answer === 'conflict' ? { kind: 'conflict', fresh: STORE } : { kind: 'refused', message: 'Address refused' });
    click('shipping-same');
    await press('shipping-save');
    expect(shipping.mock.calls).toStrictEqual([[{ from: OTHER, to: COPY }]]);
    expect(billing).not.toHaveBeenCalled();
    expectInputs(COPY);
    expect(byId(answer === 'conflict' ? 'shipping-conflict' : 'shipping-error').textContent).toContain(answer === 'conflict' ? STORE.city : 'Address refused');
    expect(report).toHaveBeenLastCalledWith(['shippingAddress']);
    await press('shipping-save');
    expect(shipping.mock.calls[1]).toStrictEqual([{ from: answer === 'conflict' ? STORE : OTHER, to: COPY }]);
    expect(report).toHaveBeenLastCalledWith([]);
  });

  it('R1: a re-read showing that billing landed offers the missing shipping copy', async () => {
    const { billing, shipping, report, rerender } = mount();
    billing.mockRejectedValueOnce(new Error('network'));
    edit();
    await press('billing-save');
    expect(byId('billing-error').textContent).toContain('Could not save');
    expect(shipping).not.toHaveBeenCalled();
    const billingAddress = { value: EDIT, onSave: billing };
    rerender({ billingAddress, shippingAddress: { value: COPY, onSave: shipping } });
    expectLinked(true);
    expect(query('billing-error')).toBeNull();
    expect(report).toHaveBeenLastCalledWith(['shippingAddress']);
    await press('shipping-save');
    expect(shipping.mock.calls).toStrictEqual([[{ from: COPY, to: SHIP }]]);
    rerender({ billingAddress, shippingAddress: { value: SHIP, onSave: shipping } });
    expectLinked();
    expect(report).toHaveBeenLastCalledWith([]);
  });

  it('R2: refused billing stays linked and retrying billing sends the copy', async () => {
    const { billing, shipping } = mount();
    billing.mockResolvedValueOnce({ kind: 'refused', message: 'Address refused' });
    edit();
    await press('billing-save');
    expectLinked();
    expect(byId('billing-error').textContent).toBe('Address refused');
    expect(shipping).not.toHaveBeenCalled();
    await press('billing-save');
    expect(billing).toHaveBeenCalledTimes(2);
    expect(shipping.mock.calls).toStrictEqual([[{ from: COPY, to: SHIP }]]);
  });

  it('R3: saving a refused copy from its fields restores the link for the next billing change', async () => {
    const { billing, shipping, rerender } = mount();
    shipping.mockResolvedValueOnce({ kind: 'refused' });
    edit();
    await press('billing-save');
    expectInputs(SHIP);
    expect(byId('shipping-error')).toBeTruthy();
    await press('shipping-save');
    expect(shipping.mock.calls).toStrictEqual([[{ from: COPY, to: SHIP }], [{ from: COPY, to: SHIP }]]);
    rerender({ billingAddress: { value: EDIT, onSave: billing }, shippingAddress: { value: SHIP, onSave: shipping } });
    expectLinked();
    type('billing-fields-city', STORE.city);
    await press('billing-save');
    expect(billing.mock.calls[1]).toStrictEqual([{ from: EDIT, to: { ...EDIT, city: STORE.city } }]);
    expect(shipping.mock.calls[2]).toStrictEqual([{ from: SHIP, to: STORE }]);
  });

  it('R4: a re-read showing that the failed copy landed clears the error and restores the link', async () => {
    const { billing, shipping, report, rerender } = mount();
    shipping.mockRejectedValueOnce(new Error('network'));
    edit();
    await press('billing-save');
    expectInputs(SHIP);
    expect(byId('shipping-error').textContent).toContain('Could not save');
    rerender({ billingAddress: { value: EDIT, onSave: billing }, shippingAddress: { value: SHIP, onSave: shipping } });
    expectLinked();
    expect(query('shipping-error')).toBeNull();
    expect(report).toHaveBeenLastCalledWith([]);
  });

  it('R5: saving a separate shipping address equal to billing keeps the fields separate', async () => {
    const { billing, shipping, rerender } = mount({});
    click('shipping-different');
    expectInputs(COPY);
    await press('shipping-save');
    expect(shipping.mock.calls).toStrictEqual([[{ from: {}, to: COPY }]]);
    rerender({ shippingAddress: { value: COPY, onSave: shipping } });
    expectInputs(COPY);
    edit();
    await press('billing-save');
    expect(billing).toHaveBeenCalledExactlyOnceWith({ from: BILLING, to: EDIT });
    expect(shipping).toHaveBeenCalledOnce();
  });

  const customer = { id: '1', label: 'Ann' };
  const ben = { id: '2', label: 'Ben' };
  const pick = { ...ben, billingAddress: { ...EDIT, firstName: 'Ben', email: 'ben@example.com' } };

  it.each([{}, { shippingAddress: undefined }])('R6: a linked billing-only pick carries shipping without email and drops typed addresses (%j)', async (extra) => {
    const change = vi.fn(async () => SAVED);
    const { billing, shipping, report, rerender } = mount(OTHER, { customer: {
      value: customer, onSave: change,
      renderPicker: ({ onSelect }) => <button type="button" onClick={() => onSelect({ ...pick, ...extra })}>Ben</button>,
    } });
    type('shipping-fields-city', STORE.city);
    click('shipping-same');
    type('billing-fields-city', STORE.city);
    expectLinked();
    fireEvent.click(screen.getByText('Ben'));
    await press('customer-save');
    const address = { ...SHIP, firstName: 'Ben' };
    expect(change.mock.calls).toStrictEqual([[{ from: customer, to: { ...pick, shippingAddress: address } }]]);
    expect(report).toHaveBeenLastCalledWith([]);
    rerender({ billingAddress: { value: pick.billingAddress, onSave: billing }, shippingAddress: { value: address, onSave: shipping } });
    expect(byId('billing-fields-city')).toHaveProperty('value', address.city);
    expectLinked();
    expect(report).toHaveBeenLastCalledWith([]);
  });

  it.each([
    { row: 'R7: separate shipping', value: OTHER, selected: pick },
    { row: 'R8: explicit empty shipping', value: COPY, selected: { ...pick, shippingAddress: {} } },
    { row: 'R8: explicit shipping', value: COPY, selected: { ...pick, shippingAddress: STORE } },
    { row: 'R9: no addresses', value: COPY, selected: ben },
    { row: 'R10: Use a different address', value: COPY, selected: pick, own: true },
  ])('$row sends the pick unchanged', async ({ value, selected, own }) => {
    const change = vi.fn(async () => SAVED);
    mount(value, { customer: {
      value: customer, onSave: change,
      renderPicker: ({ onSelect }) => <button type="button" onClick={() => onSelect(selected)}>Ben</button>,
    } });
    if (own) click('shipping-different');
    if (own || value === OTHER) expectInputs(value);
    else expectLinked();
    fireEvent.click(screen.getByText('Ben'));
    await press('customer-save');
    expect(change.mock.calls).toStrictEqual([[{ from: customer, to: selected }]]);
  });

  it('R11: Same as billing drops the typed shipping address and its error', async () => {
    const { shipping, report } = mount();
    click('shipping-different');
    type('shipping-fields-city', OTHER.city);
    shipping.mockResolvedValueOnce({ kind: 'refused' });
    await press('shipping-save');
    expectInputs(OTHER);
    expect(byId('shipping-error')).toBeTruthy();
    click('shipping-same');
    expectLinked();
    expect(query('shipping-error')).toBeNull();
    expect(report).toHaveBeenLastCalledWith([]);
  });

  it('R12: a refused customer change keeps the choice to save shipping as billing', async () => {
    mount(OTHER, { customer: {
      value: customer, onSave: async () => ({ kind: 'refused' }),
      renderPicker: ({ onSelect }) => <button type="button" onClick={() => onSelect(pick)}>Ben</button>,
    } });
    click('shipping-same');
    expectLinked(true);
    fireEvent.click(screen.getByText('Ben'));
    await press('customer-save');
    expect(byId('customer-error')).toBeTruthy();
    expectLinked(true);
  });

  it.each([
    { value: COPY, button: 'shipping-different' },
    { value: OTHER, button: 'shipping-same' },
  ])('R13: $button is disabled during a Save', async ({ value, button }) => {
    const { billing } = mount(value);
    const wait = hold(billing);
    edit();
    expect(disabled(button)).toBe(false);
    click('billing-save');
    expect(disabled(button)).toBe(true);
    await wait.finish();
    expect(disabled(button)).toBe(false);
  });

  it.each([
    { row: 'T1', name: 'a billing conflict keeps the copy on the next pick', copy: true },
    { row: 'T2', name: 'Use a different address cancels the copy even with clean shipping', copy: false },
    { row: 'T3', name: 'typed shipping stops the copy', copy: false },
    { row: 'T4', name: 'a new shipping address from the store stops the copy', copy: false },
    { row: 'T5', name: 'a refused pick still copies billing on the next pick', copy: true },
    { row: 'T6', name: 'a written pick ends the link remembered for a conflict', copy: false },
  ])('$row: $name', async ({ row, copy }) => {
    const change = vi.fn<(change: OrderEditChange<OrderEditCustomer>) => Promise<OrderEditSaveResult<OrderEditCustomer>>>(async () => SAVED);
    change.mockResolvedValueOnce(row === 'T5' ? { kind: 'refused' } : { kind: 'conflict', fresh: customer });
    const next = { id: '3', label: 'Jo', billingAddress: BILLING };
    const { billing, shipping, rerender } = mount(COPY, { customer: {
      value: customer, onSave: change,
      renderPicker: ({ onSelect }) => <>
        <button type="button" onClick={() => onSelect(pick)}>Ben</button>
        <button type="button" onClick={() => onSelect(next)}>Jo</button>
      </>,
    } });
    const linkedPick = { ...pick, shippingAddress: { ...SHIP, firstName: 'Ben' } };
    expectLinked();
    fireEvent.click(screen.getByText('Ben'));
    await press('customer-save');
    expect(change.mock.calls).toStrictEqual([[{ from: customer, to: linkedPick }]]);
    if (row === 'T5') {
      expect(byId('customer-error')).toBeTruthy();
      expectLinked();
    } else {
      expect(byId('customer-conflict')).toBeTruthy();
      rerender({ billingAddress: { value: { ...BILLING, city: STORE.city }, onSave: billing },
        shippingAddress: { value: row === 'T4' ? OTHER : COPY, onSave: shipping } });
      expectInputs(row === 'T4' ? OTHER : COPY);
    }
    if (row === 'T2') {
      click('shipping-same');
      expectLinked(true);
      click('shipping-different');
      expectInputs(STORE);
      type('shipping-fields-city', COPY.city);
      expect(disabled('shipping-save')).toBe(true);
    }
    if (row === 'T3') type('shipping-fields-city', OTHER.city);
    fireEvent.click(screen.getByText('Ben'));
    await press('customer-save');
    expect(change).toHaveBeenCalledTimes(2);
    if (row === 'T6') {
      expectInputs(COPY);
      fireEvent.click(screen.getByText('Jo'));
      await press('customer-save');
      expect(change).toHaveBeenCalledTimes(3);
      expect(change.mock.calls[2]![0].to).toStrictEqual(next);
    } else {
      expect(change.mock.calls[1]).toStrictEqual([{ from: customer, to: copy ? linkedPick : pick }]);
    }
  });

  it.each([
    { row: 'T7', answer: 'refused' },
    { row: 'T11', answer: 'thrown' },
  ])('$row: undoing a $answer billing save lets a later store change separate shipping', async ({ answer }) => {
    const { billing, shipping, report, rerender } = mount();
    if (answer === 'refused') billing.mockResolvedValueOnce({ kind: 'refused' });
    else billing.mockRejectedValueOnce(new Error('network'));
    edit();
    await press('billing-save');
    expect(byId('billing-error')).toBeTruthy();
    expectLinked();
    type('billing-fields-city', BILLING.city);
    expectLinked();
    expect(report).toHaveBeenLastCalledWith([]);
    const fresh = { ...BILLING, city: STORE.city };
    rerender({ billingAddress: { value: fresh, onSave: billing } });
    expectInputs(COPY);
    expect(report).toHaveBeenLastCalledWith([]);
    edit();
    await press('billing-save');
    expect(billing).toHaveBeenLastCalledWith({ from: fresh, to: EDIT });
    expect(shipping).not.toHaveBeenCalled();
  });

  it('T8: taking the conflicting billing value leaves shipping separate and clean', async () => {
    const { billing, shipping, report } = mount();
    const fresh = { ...BILLING, city: STORE.city };
    billing.mockResolvedValueOnce({ kind: 'conflict', fresh });
    edit();
    await press('billing-save');
    expect(byId('billing-conflict').textContent).toContain(fresh.city);
    expectLinked();
    type('billing-fields-city', fresh.city);
    expectInputs(COPY);
    expect(report).toHaveBeenLastCalledWith([]);
    edit();
    await press('billing-save');
    expect(billing).toHaveBeenLastCalledWith({ from: fresh, to: EDIT });
    expect(shipping).not.toHaveBeenCalled();
  });

  it.each([
    { row: 'T9', name: 'the store returns the sent billing' },
    { row: 'T10', name: 'the cashier accepts the rewritten postcode' },
    { row: 'T12', name: 'the cashier accepts the first billing after a refused second save' },
  ])('$row: shipping needs the copy after a lost answer when $name', async ({ row }) => {
    const { billing, shipping, report, rerender } = mount();
    billing.mockRejectedValueOnce(new Error('network'));
    edit();
    if (row === 'T10') type('billing-fields-postcode', 'YO11AA');
    await press('billing-save');
    expect(byId('billing-error').textContent).toContain('Could not save');
    expect(billing).toHaveBeenCalledExactlyOnceWith({ from: BILLING, to: row === 'T10' ? { ...EDIT, postcode: 'YO11AA' } : EDIT });
    if (row === 'T12') {
      billing.mockResolvedValueOnce({ kind: 'refused' });
      type('billing-fields-city', OTHER.city);
      await press('billing-save');
      expect(byId('billing-error').textContent).toContain('The store refused');
    }
    const stored = row === 'T10' ? { ...EDIT, postcode: 'YO1 1AA' } : EDIT;
    rerender({ billingAddress: { value: stored, onSave: billing } });
    if (row !== 'T9') await press('billing-use-store');
    expectLinked(true);
    expect(report).toHaveBeenLastCalledWith(['shippingAddress']);
    expect(shipping).not.toHaveBeenCalled();
    await press('shipping-save');
    expect(shipping.mock.calls).toStrictEqual([[{ from: COPY, to: { ...SHIP, postcode: stored.postcode } }]]);
    expect(report).toHaveBeenLastCalledWith([]);
  });

  it('T13: undoing refused billing keeps the cashier’s choice to copy it', async () => {
    const { billing, shipping, report } = mount(OTHER);
    click('shipping-same');
    billing.mockResolvedValueOnce({ kind: 'refused' });
    edit();
    await press('billing-save');
    expect(byId('billing-error')).toBeTruthy();
    type('billing-fields-city', BILLING.city);
    expectLinked(true);
    expect(report).toHaveBeenLastCalledWith(['shippingAddress']);
    expect(shipping).not.toHaveBeenCalled();
  });

  it('T14: undoing refused billing with unchanged addresses leaves the link clean', async () => {
    const { billing, shipping, report } = mount();
    billing.mockResolvedValueOnce({ kind: 'refused' });
    edit();
    await press('billing-save');
    expect(byId('billing-error')).toBeTruthy();
    type('billing-fields-city', BILLING.city);
    expectLinked();
    expect(report).toHaveBeenLastCalledWith([]);
    expect(shipping).not.toHaveBeenCalled();
  });

  it('T15: passing through the old city after a lost answer keeps the next billing save linked', async () => {
    const { billing, shipping, report, rerender } = mount();
    billing.mockRejectedValueOnce(new Error('network'));
    edit();
    await press('billing-save');
    type('billing-fields-city', BILLING.city);
    expect(report).toHaveBeenLastCalledWith([]);
    type('billing-fields-city', OTHER.city);
    rerender({ billingAddress: { value: EDIT, onSave: billing } });
    await press('billing-keep-mine');
    expectLinked();
    expect(report).toHaveBeenLastCalledWith(['billingAddress', 'shippingAddress']);
    const wait = hold(billing);
    click('billing-save');
    expect(billing.mock.calls).toStrictEqual([
      [{ from: BILLING, to: EDIT }],
      [{ from: EDIT, to: { ...BILLING, city: OTHER.city } }],
    ]);
    expect(shipping).not.toHaveBeenCalled();
    await wait.finish();
    expect(shipping.mock.calls).toStrictEqual([[{ from: COPY, to: OTHER }]]);
    expectLinked();
    expect(report).toHaveBeenLastCalledWith([]);
  });

  it('T16: restoring the old city still offers the shipping copy when the store returns the sent billing', async () => {
    const { billing, shipping, report, rerender } = mount();
    billing.mockRejectedValueOnce(new Error('network'));
    edit();
    await press('billing-save');
    type('billing-fields-city', BILLING.city);
    expect(report).toHaveBeenLastCalledWith([]);
    rerender({ billingAddress: { value: EDIT, onSave: billing } });
    expectLinked(true);
    expect(report).toHaveBeenLastCalledWith(['shippingAddress']);
    expect(shipping).not.toHaveBeenCalled();
    await press('shipping-save');
    expect(billing).toHaveBeenCalledExactlyOnceWith({ from: BILLING, to: EDIT });
    expect(shipping.mock.calls).toStrictEqual([[{ from: COPY, to: SHIP }]]);
    expectLinked();
    expect(report).toHaveBeenLastCalledWith([]);
  });

  it('T17: accepting the sent billing in a later conflict offers the shipping copy', async () => {
    const { billing, shipping, report } = mount();
    billing.mockRejectedValueOnce(new Error('network'));
    billing.mockResolvedValueOnce({ kind: 'conflict', fresh: EDIT });
    edit();
    await press('billing-save');
    type('billing-fields-city', BILLING.city);
    type('billing-fields-city', OTHER.city);
    await press('billing-save');
    expect(byId('billing-conflict').textContent).toContain(EDIT.city);
    edit();
    expectLinked(true);
    expect(report).toHaveBeenLastCalledWith(['shippingAddress']);
    expect(shipping).not.toHaveBeenCalled();
    await press('shipping-save');
    expect(billing.mock.calls).toStrictEqual([
      [{ from: BILLING, to: EDIT }],
      [{ from: BILLING, to: { ...BILLING, city: OTHER.city } }],
    ]);
    expect(shipping.mock.calls).toStrictEqual([[{ from: COPY, to: SHIP }]]);
    expectLinked();
    expect(report).toHaveBeenLastCalledWith([]);
  });

  it('T18: a confirmed email-only save leaves shipping free to separate on a later store change', async () => {
    const { billing, shipping, report, rerender } = mount();
    const sent = { ...BILLING, email: 'new@example.com' };
    billing.mockRejectedValueOnce(new Error('network'));
    type('billing-fields-email', sent.email);
    await press('billing-save');
    rerender({ billingAddress: { value: sent, onSave: billing, showEmail: true } });
    expectLinked();
    expect(report).toHaveBeenLastCalledWith([]);
    const fresh = { ...sent, city: STORE.city };
    rerender({ billingAddress: { value: fresh, onSave: billing, showEmail: true } });
    expectInputs(COPY);
    expect(report).toHaveBeenLastCalledWith([]);
    edit();
    await press('billing-save');
    expect(billing.mock.calls).toStrictEqual([
      [{ from: BILLING, to: sent }],
      [{ from: fresh, to: { ...sent, city: EDIT.city } }],
    ]);
    expect(shipping).not.toHaveBeenCalled();
    expect(report).toHaveBeenLastCalledWith([]);
  });

  it.each([
    { row: 'T19', answer: 'a shipping conflict' },
    { row: 'T20', answer: 'a written shipping save' },
    { row: 'T21', answer: 'a written unlinked billing save' },
  ])('$row: $answer ends the copy remembered for a customer conflict', async ({ row }) => {
    const change = vi.fn<(change: OrderEditChange<OrderEditCustomer>) => Promise<OrderEditSaveResult<OrderEditCustomer>>>(async () => SAVED);
    change.mockResolvedValueOnce({ kind: 'conflict', fresh: customer });
    const { billing, shipping, rerender } = mount(COPY, { customer: {
      value: customer, onSave: change,
      renderPicker: ({ onSelect }) => <button type="button" onClick={() => onSelect(pick)}>Ben</button>,
    } });
    fireEvent.click(screen.getByText('Ben'));
    await press('customer-save');
    expect(byId('customer-conflict')).toBeTruthy();
    const fresh = { ...BILLING, city: STORE.city };
    rerender({ billingAddress: { value: fresh, onSave: billing } });
    expectInputs(COPY);
    if (row === 'T21') {
      edit();
      await press('billing-save');
      expect(billing).toHaveBeenCalledExactlyOnceWith({ from: fresh, to: EDIT });
      expect(shipping).not.toHaveBeenCalled();
      expectInputs(COPY);
    } else {
      if (row === 'T19') shipping.mockResolvedValueOnce({ kind: 'conflict', fresh: OTHER });
      type('shipping-fields-city', SHIP.city);
      await press('shipping-save');
      expect(shipping).toHaveBeenCalledExactlyOnceWith({ from: COPY, to: SHIP });
      if (row === 'T19') {
        expect(byId('shipping-conflict').textContent).toContain(OTHER.city);
        type('shipping-fields-city', OTHER.city);
      }
      expectInputs(row === 'T19' ? OTHER : SHIP);
      expect(disabled('shipping-save')).toBe(true);
    }
    fireEvent.click(screen.getByText('Ben'));
    await press('customer-save');
    expect(change.mock.calls).toStrictEqual([
      [{ from: customer, to: { ...pick, shippingAddress: { ...SHIP, firstName: 'Ben' } } }],
      [{ from: customer, to: pick }],
    ]);
  });

  it('T22: restoring the old city after a lost answer leaves a colleague’s billing separate', async () => {
    const { billing, shipping, report, rerender } = mount();
    billing.mockRejectedValueOnce(new Error('network'));
    edit();
    await press('billing-save');
    expect(billing).toHaveBeenCalledExactlyOnceWith({ from: BILLING, to: EDIT });
    type('billing-fields-city', BILLING.city);
    expectLinked();
    expect(report).toHaveBeenLastCalledWith([]);
    const fresh = { ...BILLING, city: STORE.city };
    rerender({ billingAddress: { value: fresh, onSave: billing } });
    expectInputs(COPY);
    expect(report).toHaveBeenLastCalledWith([]);
    edit();
    await press('billing-save');
    expect(billing).toHaveBeenLastCalledWith({ from: fresh, to: EDIT });
    expect(shipping).not.toHaveBeenCalled();
    expect(report).toHaveBeenLastCalledWith([]);
  });
});
