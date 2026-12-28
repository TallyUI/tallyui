import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CustomerAddress } from '@tallyui/core';
import { PortalHost } from '@tallyui/primitives';
import { OrderEditForm, type OrderEditChange, type OrderEditFormProps, type OrderEditSaveResult } from '../order/order-edit-form';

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
});
