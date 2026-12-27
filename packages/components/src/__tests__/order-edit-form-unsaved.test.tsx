import { StrictMode } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CustomerAddress } from '@tallyui/core';
import { PortalHost } from '@tallyui/primitives';
import { OrderEditForm, type OrderEditCustomer, type OrderEditFormProps, type OrderEditRowName, type OrderEditSaveResult } from '../order/order-edit-form';

const saved = async () => ({ kind: 'saved' } as const);
const note = { value: 'old', onSave: saved };
const address = { value: { city: 'Hull' }, onSave: saved };
const status = { value: 'pending', label: 'Pending', onSave: saved, options: [
  { value: 'pending', label: 'Pending' }, { value: 'on-hold', label: 'On hold' }, { value: 'cancelled', label: 'Cancelled' },
] };
const customer = {
  value: { id: '12', label: 'Brenda' }, onSave: saved,
  renderPicker: ({ onSelect, disabled }) => <button type="button" disabled={disabled}
    onClick={() => onSelect({ id: '7', label: 'Ann', billingAddress: { city: 'Leeds' } })}>Ann</button>,
} satisfies OrderEditFormProps['customer'];

function Host(props: OrderEditFormProps) {
  return <><OrderEditForm note={note} {...props} /><PortalHost /></>;
}

const byId = (id: string) => screen.getByTestId(`order-edit-form-${id}`);
const type = (id: string, value: string) => fireEvent.change(byId(id), { target: { value } });
const typeNote = (value: string) => type('note-input', value);
const click = (id: string) => fireEvent.click(byId(id));
const pickStatus = () => { click('status-select'); click('status-select-on-hold'); };
const pickCustomer = () => fireEvent.click(screen.getByText('Ann'));
const disabled = (row: string) => byId(`${row}-save`).getAttribute('aria-disabled') === 'true';

function held<T>() {
  let resolve!: (value: OrderEditSaveResult<T>) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<OrderEditSaveResult<T>>((yes, no) => { resolve = yes; reject = no; });
  return {
    onSave: vi.fn(() => promise),
    finish: (result: OrderEditSaveResult<T> | 'failed') => act(async () => {
      if (result === 'failed') reject(new Error('network'));
      else resolve(result);
    }),
  };
}

afterEach(cleanup);

describe('OrderEditForm onUnsavedChange', { timeout: 20_000 }, () => {
  it('N1 stays silent when opened and closed clean', () => {
    const report = vi.fn();
    const { unmount } = render(<Host onUnsavedChange={report} />);
    expect(report).not.toHaveBeenCalled();
    unmount();
    expect(report).not.toHaveBeenCalled();
  });

  it('N2 reports a typed note once across further typing', () => {
    const report = vi.fn();
    render(<Host onUnsavedChange={report} />);
    typeNote('new');
    expect(report).toHaveBeenCalledExactlyOnceWith(['note']);
    typeNote('new text');
    expect(report).toHaveBeenCalledTimes(1);
  });

  it('N3 clears a note typed back to the stored value, including with spaces at the ends', () => {
    const report = vi.fn();
    const { unmount } = render(<Host onUnsavedChange={report} />);
    typeNote('mine');
    typeNote('old');
    typeNote('new');
    typeNote('  old  ');
    unmount();
    expect(report.mock.calls).toEqual([[['note']], [[]], [['note']], [[]]]);
  });

  it('N4 lists note and billing in form order, then all five rows in form order', () => {
    const report = vi.fn();
    render(<Host onUnsavedChange={report} billingAddress={address} shippingAddress={address} customer={customer} status={status} />);
    type('billing-fields-city', 'York');
    typeNote('mine');
    expect(report).toHaveBeenLastCalledWith(['note', 'billingAddress']);
    type('shipping-fields-city', 'Bath');
    pickStatus();
    pickCustomer();
    expect(report).toHaveBeenLastCalledWith(['customer', 'status', 'note', 'billingAddress', 'shippingAddress']);
  });

  it('N5 reports a status or customer pick before saving', () => {
    const report = vi.fn();
    render(<Host onUnsavedChange={report} status={status} customer={customer} />);
    pickStatus();
    expect(report).toHaveBeenCalledExactlyOnceWith(['status']);
    click('status-select');
    click('status-select-pending');
    pickCustomer();
    expect(report).toHaveBeenLastCalledWith(['customer']);
  });

  it('N6 keeps the row while a save is under way', async () => {
    const report = vi.fn();
    const save = held<string>();
    render(<Host onUnsavedChange={report} note={{ ...note, onSave: save.onSave }} />);
    typeNote('mine');
    click('note-save');
    expect(save.onSave).toHaveBeenCalledOnce();
    expect(disabled('note')).toBe(true);
    expect(report).toHaveBeenCalledExactlyOnceWith(['note']);
    await save.finish({ kind: 'saved' });
  });

  it('N7 clears the row on saved or already', async () => {
    for (const kind of ['saved', 'already'] as const) {
      const report = vi.fn();
      const save = held<string>();
      const { unmount } = render(<Host onUnsavedChange={report} note={{ ...note, onSave: save.onSave }} />);
      typeNote('mine');
      click('note-save');
      expect(save.onSave).toHaveBeenCalledOnce();
      expect(report).toHaveBeenCalledExactlyOnceWith(['note']);
      await save.finish({ kind });
      expect(report.mock.calls).toEqual([[['note']], [[]]]);
      unmount();
    }
  });

  it('N8 keeps note and address drafts on refusal, failure or conflict', async () => {
    for (const kind of ['refused', 'failed', 'conflict'] as const) {
      const report = vi.fn();
      const text = held<string>();
      const billing = held<CustomerAddress>();
      const { unmount } = render(<Host onUnsavedChange={report} note={{ ...note, onSave: text.onSave }}
        billingAddress={{ ...address, onSave: billing.onSave }} />);
      typeNote('mine');
      click('note-save');
      expect(text.onSave).toHaveBeenCalledOnce();
      expect(report).toHaveBeenCalledExactlyOnceWith(['note']);
      await text.finish(kind === 'failed' ? kind : kind === 'refused' ? { kind } : { kind, fresh: 'theirs' });
      expect(report).toHaveBeenCalledExactlyOnceWith(['note']);
      type('billing-fields-city', 'York');
      click('billing-save');
      expect(billing.onSave).toHaveBeenCalledOnce();
      expect(report).toHaveBeenLastCalledWith(['note', 'billingAddress']);
      await billing.finish(kind === 'failed' ? kind : kind === 'refused' ? { kind } : { kind, fresh: { city: 'Bath' } });
      expect(report.mock.calls).toEqual([[['note']], [['note', 'billingAddress']]]);
      unmount();
    }
  });

  it('N9 drops status and customer picks on conflict', async () => {
    const report = vi.fn();
    const changeStatus = held<string>();
    const changeCustomer = held<OrderEditCustomer>();
    render(<Host onUnsavedChange={report} status={{ ...status, onSave: changeStatus.onSave }}
      customer={{ ...customer, onSave: changeCustomer.onSave }} />);
    pickStatus();
    click('status-save');
    expect(changeStatus.onSave).toHaveBeenCalledOnce();
    expect(report).toHaveBeenCalledExactlyOnceWith(['status']);
    await changeStatus.finish({ kind: 'conflict', fresh: 'cancelled' });
    expect(report).toHaveBeenLastCalledWith([]);
    pickCustomer();
    click('customer-save');
    expect(changeCustomer.onSave).toHaveBeenCalledOnce();
    expect(report).toHaveBeenLastCalledWith(['customer']);
    await changeCustomer.finish({ kind: 'conflict', fresh: { id: '31', label: 'Cy' } });
    expect(report.mock.calls).toEqual([[['status']], [[]], [['customer']], [[]]]);
  });

  it('N10 keeps a draft through a store change and Keep mine, then clears on Use the store’s', () => {
    const report = vi.fn();
    const { rerender } = render(<Host onUnsavedChange={report} />);
    typeNote('mine');
    rerender(<Host onUnsavedChange={report} note={{ ...note, value: 'theirs' }} />);
    expect(report).toHaveBeenCalledExactlyOnceWith(['note']);
    click('note-keep-mine');
    expect(report).toHaveBeenCalledExactlyOnceWith(['note']);
    rerender(<Host onUnsavedChange={report} note={{ ...note, value: 'newer' }} />);
    expect(report).toHaveBeenCalledExactlyOnceWith(['note']);
    click('note-use-store');
    expect(report).toHaveBeenLastCalledWith([]);
  });

  it('N11 clears a typed address when saving a customer who brings that address', async () => {
    const report = vi.fn();
    render(<Host onUnsavedChange={report} billingAddress={address} customer={customer} />);
    type('billing-fields-city', 'York');
    pickCustomer();
    expect(report).toHaveBeenLastCalledWith(['customer', 'billingAddress']);
    await act(async () => { click('customer-save'); });
    expect(report).toHaveBeenLastCalledWith([]);
  });

  it('N12 retains the draft while the row is read-only or absent', () => {
    const report = vi.fn();
    const { rerender } = render(<Host onUnsavedChange={report} />);
    typeNote('mine');
    rerender(<Host onUnsavedChange={report} note={{ value: 'old' }} />);
    expect(report).toHaveBeenCalledExactlyOnceWith(['note']);
    rerender(<Host onUnsavedChange={report} note={undefined} />);
    expect(report).toHaveBeenCalledExactlyOnceWith(['note']);
    rerender(<Host onUnsavedChange={report} />);
    expect((byId('note-input') as HTMLTextAreaElement).value).toBe('mine');
    expect(report).toHaveBeenCalledExactlyOnceWith(['note']);
  });

  it('N13 clears once on unmount using the newest callback', () => {
    const first = vi.fn();
    const latest = vi.fn();
    const { rerender, unmount } = render(<Host onUnsavedChange={first} />);
    typeNote('mine');
    rerender(<Host onUnsavedChange={latest} />);
    expect(latest).not.toHaveBeenCalled();
    unmount();
    expect(first).toHaveBeenCalledExactlyOnceWith(['note']);
    expect(latest).toHaveBeenCalledExactlyOnceWith([]);
  });

  it('N14 ignores ten callback replacements and reports the next change only to the newest after commit', () => {
    const first = vi.fn();
    const { rerender } = render(<Host onUnsavedChange={first} />);
    typeNote('mine');
    const callbacks = Array.from({ length: 10 }, () => vi.fn((_rows: readonly OrderEditRowName[]) => disabled('note')));
    for (const callback of callbacks) rerender(<Host onUnsavedChange={callback} />);
    for (const callback of callbacks) expect(callback).not.toHaveBeenCalled();
    typeNote('old');
    expect(first).toHaveBeenCalledExactlyOnceWith(['note']);
    for (const callback of callbacks.slice(0, -1)) expect(callback).not.toHaveBeenCalled();
    expect(callbacks.at(-1)).toHaveBeenCalledExactlyOnceWith([]);
    expect(callbacks.at(-1)).toHaveReturnedWith(true);
  });

  it('N15 leaves the note reported under StrictMode', () => {
    const report = vi.fn();
    render(<StrictMode><Host onUnsavedChange={report} /></StrictMode>);
    typeNote('mine');
    expect(report).toHaveBeenCalledExactlyOnceWith(['note']);
  });

  it('N16 reports exactly the committed changes for typing note, typing billing and saving note', async () => {
    const report = vi.fn((rows: readonly OrderEditRowName[]) => {
      if (rows.length) return [disabled('note'), disabled('billing')];
    });
    render(<Host onUnsavedChange={report} billingAddress={address} />);
    typeNote('mine');
    type('billing-fields-city', 'York');
    await act(async () => { click('note-save'); });
    expect(report.mock.calls).toEqual([[['note']], [['note', 'billingAddress']], [['billingAddress']]]);
    expect(report.mock.results.map((result) => result.value)).toEqual([[false, true], [false, false], [true, false]]);
  });
});
