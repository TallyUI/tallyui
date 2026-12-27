import type { ReactElement, ReactNode } from 'react';
import { act, cleanup, fireEvent, render as renderUi, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CustomerAddress } from '@tallyui/core';
import { PortalHost } from '@tallyui/primitives';
import { OrderEditForm, type OrderEditCustomer, type OrderEditFormProps, type OrderEditSaveResult } from '../order/order-edit-form';
import { Select } from '../ui/select';
import { findFiber, renderedClasses } from './fiber';

const ID = 'order-edit-form';
// The status Select opens into a portal.
const Host = ({ children }: { children: ReactNode }) => <>{children}<PortalHost /></>;
const render = (ui: ReactElement) => renderUi(ui, { wrapper: Host });
const OPTIONS = [{ value: 'pending', label: 'Pending' }, { value: 'on-hold', label: 'On hold' }, { value: 'cancelled', label: 'Cancelled' }];
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((yes) => { resolve = yes; });
  return { promise, resolve };
}
const saver = <T,>(result: OrderEditSaveResult<T> = { kind: 'saved' }) =>
  vi.fn<(change: { from: T; to: T }) => Promise<OrderEditSaveResult<T>>>(async () => result);
const byId = (testID: string) => screen.getByTestId(testID);
const disabled = (testID: string) => byId(testID).getAttribute('aria-disabled') === 'true';
const noteInput = () => byId(`${ID}-note-input`) as HTMLTextAreaElement;
const typeNote = (text: string) => fireEvent.change(noteInput(), { target: { value: text } });
const press = async (testID: string) => { await act(async () => { fireEvent.click(byId(testID)); }); };
const pick = (value: string) => { fireEvent.click(byId(`${ID}-status-select`)); fireEvent.click(byId(`${ID}-status-select-${value}`)); };
type PickerProps = Parameters<NonNullable<NonNullable<OrderEditFormProps['customer']>['renderPicker']>>[0];
const status = (onSave?: ReturnType<typeof saver<string>>) =>
  ({ value: 'pending', label: 'Pending', options: OPTIONS, onSave }) satisfies OrderEditFormProps['status'];

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('OrderEditForm', { timeout: 20_000 }, () => {
  describe('customer tax IDs', () => {
    const value = { id: '12', label: 'Brenda' };
    const taxIds = [{ type: 'eu_vat', value: 'DE123', label: 'VAT' }, { type: 'gb_vat', value: 'GB456' }];
    const customer = { value, renderPicker: () => null, onSave: saver<OrderEditCustomer>() };

    it('F1 shows two stored numbers under the customer name', () => {
      render(<OrderEditForm customer={{ ...customer, taxIds }} />);
      const line = byId(`${ID}-customer-tax-ids`);
      expect(line.textContent).toBe('Tax IDs: DE123, GB456');
      expect(byId(`${ID}-customer-value`).nextElementSibling).toBe(line);
      expect(renderedClasses(line)).toEqual(expect.arrayContaining(['text-sm', 'text-muted-foreground']));
    });

    it('F2 omits the line for absent or empty IDs', () => {
      const { rerender } = render(<OrderEditForm customer={customer} />);
      expect(screen.queryByTestId(`${ID}-customer-tax-ids`)).toBeNull();
      rerender(<OrderEditForm customer={{ ...customer, taxIds: [] }} />);
      expect(screen.queryByTestId(`${ID}-customer-tax-ids`)).toBeNull();
    });

    it('F3 shows the number on a read-only customer row', () => {
      render(<OrderEditForm customer={{ value, taxIds: taxIds.slice(0, 1), reason: 'Locked' }} />);
      expect(byId(`${ID}-customer-tax-ids`).textContent).toBe('Tax IDs: DE123');
    });

    it('F4 shows the correction sentence only when taxIdsDiffer is set', () => {
      const { rerender } = render(<OrderEditForm customer={{ ...customer, taxIds }} />);
      const warning = `${ID}-customer-tax-ids-differ`;
      expect(screen.queryByTestId(warning)).toBeNull();
      expect(screen.queryByTestId(`${ID}-customer-error`)).toBeNull();
      rerender(<OrderEditForm customer={{ ...customer, taxIds, taxIdsDiffer: true }} />);
      expect(byId(warning).textContent).toBe("Some tax IDs on this order are not this customer's. Correct them at the store.");
      expect(renderedClasses(byId(warning))).toContain('text-foreground');
      expect(byId(`${ID}-customer-tax-ids`).nextElementSibling).toBe(byId(warning));
      expect(screen.queryByTestId(`${ID}-customer-error`)).toBeNull();
      rerender(<OrderEditForm customer={{ ...customer, taxIds: [], taxIdsDiffer: true }} />);
      expect(byId(warning)).toBeTruthy();
      expect(screen.queryByTestId(`${ID}-customer-error`)).toBeNull();
    });
  });

  it('BC6 uses text-base for the note row Save label', () => {
    render(<OrderEditForm note={{ value: 'old', onSave: saver<string>() }} />);
    const classes = renderedClasses(within(byId(`${ID}-note-save`)).getByText('Save'));
    expect(classes).toContain('text-base');
    expect(classes).not.toContain('text-sm');
  });

  it('(f1) flag-off: with no row props only the empty text shows', () => {
    const { container } = render(<OrderEditForm />);
    expect(byId(`${ID}-empty`).textContent).toBe('Nothing on this order can be edited here.');
    expect(container.querySelector('[data-testid$="-save"]')).toBeNull();
    expect(container.querySelector('input, textarea')).toBeNull();
  });

  it('(f2) read-only: a row without onSave draws no verb and shows its reason', () => {
    const { container } = render(<OrderEditForm status={{ value: 'processing', label: 'Processing', options: OPTIONS, reason: 'Set by the store' }}
      note={{ value: 'Leave at door' }} />);
    expect(screen.queryByTestId(`${ID}-status-save`)).toBeNull();
    expect(screen.queryByTestId(`${ID}-status-select`)).toBeNull();
    expect(byId(`${ID}-status-reason`).textContent).toBe('Set by the store');
    expect(byId(`${ID}-status-value`).textContent).toBe('Processing');
    expect(screen.queryByTestId(`${ID}-note-save`)).toBeNull();
    expect(container.querySelector('textarea')).toBeNull();
    expect(byId(`${ID}-note-value`).textContent).toBe('Leave at door');
    expect(screen.queryByTestId(`${ID}-empty`)).toBeNull();
  });

  it('(f3) note save: sends the trimmed draft from the base, then the base is the sent value', async () => {
    const onSave = saver<string>();
    render(<OrderEditForm note={{ value: 'old', onSave }} />);
    expect(disabled(`${ID}-note-save`)).toBe(true);
    typeNote('  hi  ');
    expect(disabled(`${ID}-note-save`)).toBe(false);
    await press(`${ID}-note-save`);
    expect(onSave).toHaveBeenCalledExactlyOnceWith({ from: 'old', to: 'hi' });
    expect(disabled(`${ID}-note-save`)).toBe(true);
  });

  it('(f4) refused: the store message, or the generic text, under the row; the draft stays', async () => {
    const onSave = saver<string>({ kind: 'refused', message: 'No way' });
    render(<OrderEditForm note={{ value: 'old', onSave }} />);
    typeNote('new');
    await press(`${ID}-note-save`);
    expect(byId(`${ID}-note-error`).textContent).toBe('No way');
    expect(byId(`${ID}-note-error`).getAttribute('role')).toBe('alert');
    expect(noteInput().value).toBe('new');
    onSave.mockResolvedValueOnce({ kind: 'refused' });
    await press(`${ID}-note-save`);
    expect(byId(`${ID}-note-error`).textContent).toBe('The store refused this change.');
    expect(onSave).toHaveBeenLastCalledWith({ from: 'old', to: 'new' });
  });

  it('(f5) a rejected onSave shows the generic failure; the draft stays', async () => {
    const onSave = vi.fn(async () => { throw new Error('network'); });
    render(<OrderEditForm note={{ value: 'old', onSave }} />);
    typeNote('new');
    await press(`${ID}-note-save`);
    expect(byId(`${ID}-note-error`).textContent).toBe('Could not save. Check the connection and try again.');
    expect(noteInput().value).toBe('new');
    expect(disabled(`${ID}-note-save`)).toBe(false);
  });

  it('(f6) conflict on note: fresh value shown, draft kept, next Save sends the fresh value as from', async () => {
    const onSave = saver<string>({ kind: 'conflict', fresh: 'theirs' });
    render(<OrderEditForm note={{ value: 'old', onSave }} />);
    typeNote('mine');
    await press(`${ID}-note-save`);
    const conflict = byId(`${ID}-note-conflict`).textContent;
    expect(conflict).toContain('Changed in the store since you opened it; nothing was saved.');
    expect(conflict).toContain('theirs');
    expect(byId(`${ID}-note-conflict`).getAttribute('role')).toBe('alert');
    expect(noteInput().value).toBe('mine');
    onSave.mockResolvedValueOnce({ kind: 'saved' });
    await press(`${ID}-note-save`);
    expect(onSave).toHaveBeenLastCalledWith({ from: 'theirs', to: 'mine' });
    expect(screen.queryByTestId(`${ID}-note-conflict`)).toBeNull();
  });

  it('(f7) conflict on status: the pick resets to the fresh value and Update is disabled', async () => {
    const onSave = saver<string>({ kind: 'conflict', fresh: 'cancelled' });
    render(<OrderEditForm status={status(onSave)} />);
    pick('on-hold');
    await press(`${ID}-status-save`);
    expect(onSave).toHaveBeenCalledExactlyOnceWith({ from: 'pending', to: 'on-hold' });
    expect(byId(`${ID}-status-select`).textContent).toContain('Cancelled');
    expect(disabled(`${ID}-status-save`)).toBe(true);
    expect(byId(`${ID}-status-conflict`).textContent).toMatch(/cancelled/i);
  });

  it('(f7b) conflict on customer: the pick resets to the fresh customer and Change customer is disabled', async () => {
    const onSave = saver<OrderEditCustomer>({ kind: 'conflict', fresh: { id: '31', label: 'Cy' } });
    const renderPicker = vi.fn((_props: PickerProps) => null);
    render(<OrderEditForm customer={{ value: { id: '12', label: 'Brenda' }, onSave, renderPicker }} />);
    act(() => { renderPicker.mock.lastCall?.[0].onSelect({ id: '7', label: 'Ann' }); });
    await press(`${ID}-customer-save`);
    expect(onSave).toHaveBeenCalledExactlyOnceWith({ from: { id: '12', label: 'Brenda' }, to: { id: '7', label: 'Ann' } });
    expect(renderPicker.mock.lastCall?.[0].selected).toStrictEqual({ id: '31', label: 'Cy' });
    expect(byId(`${ID}-customer-value`).textContent).toBe('Cy');
    expect(byId(`${ID}-customer-conflict`).textContent).toContain('Cy');
    expect(disabled(`${ID}-customer-save`)).toBe(true);
  });

  it('(f8) status: picking never saves; Update sends the pick, and is disabled until it differs', async () => {
    const onSave = saver<string>();
    render(<OrderEditForm status={status(onSave)} />);
    expect(byId(`${ID}-status-select`).textContent).toContain('Pending');
    expect(disabled(`${ID}-status-save`)).toBe(true);
    pick('pending');
    expect(disabled(`${ID}-status-save`)).toBe(true);
    pick('on-hold');
    expect(onSave).not.toHaveBeenCalled();
    expect(disabled(`${ID}-status-save`)).toBe(false);
    await press(`${ID}-status-save`);
    expect(onSave).toHaveBeenCalledExactlyOnceWith({ from: 'pending', to: 'on-hold' });
  });

  it('(f9) one call at a time: a double press sends once and every verb waits for the answer', async () => {
    const held = deferred<OrderEditSaveResult<string>>();
    const onSave = vi.fn(() => held.promise);
    const statusSave = saver<string>();
    render(<OrderEditForm note={{ value: 'old', onSave }} status={status(statusSave)} />);
    typeNote('new');
    pick('on-hold');
    await act(async () => { fireEvent.click(byId(`${ID}-note-save`)); fireEvent.click(byId(`${ID}-note-save`)); });
    expect(onSave).toHaveBeenCalledTimes(1);
    expect(disabled(`${ID}-note-save`)).toBe(true);
    expect(disabled(`${ID}-status-save`)).toBe(true);
    await act(async () => { held.resolve({ kind: 'refused' }); });
    expect(disabled(`${ID}-note-save`)).toBe(false);
    expect(disabled(`${ID}-status-save`)).toBe(false);
  });

  // React 19 no longer warns on a set-state after unmount, so the `mounted` guard is checked by the code, not by this test.
  it('(f10) unmount while pending: a late answer after unmount does not throw', async () => {
    const held = deferred<OrderEditSaveResult<string>>();
    const error = vi.spyOn(console, 'error');
    const { unmount } = render(<OrderEditForm note={{ value: 'old', onSave: () => held.promise }} />);
    typeNote('new');
    await press(`${ID}-note-save`);
    unmount();
    await act(async () => { held.resolve({ kind: 'conflict', fresh: 'theirs' }); await held.promise; });
    expect(error).not.toHaveBeenCalled();
  });

  describe('a pick that carries addresses', () => {
    const BRENDA = { id: '12', label: 'Brenda' };
    const pickOf = (): OrderEditCustomer => ({ id: '7', label: 'Ann', billingAddress: { city: 'Leeds', email: 'ann@example.com' }, shippingAddress: { city: 'York' } });
    async function change(result: OrderEditSaveResult<OrderEditCustomer>) {
      const onSave = saver<OrderEditCustomer>(result);
      const renderPicker = vi.fn((_props: PickerProps) => null);
      render(<OrderEditForm customer={{ value: BRENDA, onSave, renderPicker }} />);
      act(() => { renderPicker.mock.lastCall?.[0].onSelect(pickOf()); });
      await press(`${ID}-customer-save`);
      return { onSave, selected: () => renderPicker.mock.lastCall?.[0].selected };
    }

    it('(F1) Change customer sends the addresses with the customer', async () => {
      const { onSave } = await change({ kind: 'saved' });
      expect(onSave.mock.calls).toStrictEqual([[{ from: BRENDA, to: pickOf() }]]);
    });

    it('(F2) a conflict shows the fresh customer and drops the pick, addresses included', async () => {
      const { selected } = await change({ kind: 'conflict', fresh: { id: '31', label: 'Cy' } });
      expect(byId(`${ID}-customer-value`).textContent).toBe('Cy');
      expect(selected()).toStrictEqual({ id: '31', label: 'Cy' });
    });

    it('(F3) a refusal keeps the pick with its addresses; pressing again sends the same', async () => {
      const { onSave, selected } = await change({ kind: 'refused', message: 'No' });
      expect(selected()).toStrictEqual(pickOf());
      await press(`${ID}-customer-save`);
      expect(onSave.mock.calls).toStrictEqual([[{ from: BRENDA, to: pickOf() }], [{ from: BRENDA, to: pickOf() }]]);
    });
  });

  it('(f11) customer: the picker stages, Change customer sends; a guest reads as Guest', async () => {
    const onSave = saver<OrderEditCustomer>();
    let picker: { selected: OrderEditCustomer; onSelect: (next: OrderEditCustomer) => void; disabled: boolean } | undefined;
    const renderPicker = vi.fn((props: NonNullable<typeof picker>) => { picker = props; return null; });
    render(<OrderEditForm customer={{ value: { id: '12', label: 'Brenda' }, onSave, renderPicker }} />);
    expect(picker?.selected).toEqual({ id: '12', label: 'Brenda' });
    expect(byId(`${ID}-customer-value`).textContent).toBe('Brenda');
    expect(disabled(`${ID}-customer-save`)).toBe(true);
    act(() => { picker?.onSelect({ id: '7', label: 'Ann' }); });
    expect(onSave).not.toHaveBeenCalled();
    expect(picker?.selected).toEqual({ id: '7', label: 'Ann' });
    await press(`${ID}-customer-save`);
    expect(onSave).toHaveBeenCalledExactlyOnceWith({ from: { id: '12', label: 'Brenda' }, to: { id: '7', label: 'Ann' } });
    cleanup();
    render(<OrderEditForm customer={{ value: { id: null, label: '' }, onSave, renderPicker }} />);
    expect(byId(`${ID}-customer-value`).textContent).toBe('Guest');
  });

  it('(f11b) customer: a different customer with the same name is a change; the same id again is not', async () => {
    const onSave = saver<OrderEditCustomer>();
    let picker: { onSelect: (next: OrderEditCustomer) => void } | undefined;
    const renderPicker = (props: NonNullable<typeof picker>) => { picker = props; return null; };
    render(<OrderEditForm customer={{ value: { id: '12', label: 'John Smith' }, onSave, renderPicker }} />);
    act(() => { picker?.onSelect({ id: '31', label: 'John Smith' }); });
    expect(disabled(`${ID}-customer-save`)).toBe(false);
    await press(`${ID}-customer-save`);
    expect(onSave).toHaveBeenCalledExactlyOnceWith({ from: { id: '12', label: 'John Smith' }, to: { id: '31', label: 'John Smith' } });
    cleanup();
    render(<OrderEditForm customer={{ value: { id: '12', label: 'John Smith' }, onSave, renderPicker }} />);
    act(() => { picker?.onSelect({ id: '31', label: 'John Smith' }); });
    act(() => { picker?.onSelect({ id: '12', label: 'John Smith' }); });
    expect(disabled(`${ID}-customer-save`)).toBe(true);
  });

  it('(f12) address: a changed part enables Save and sends the whole draft; an emptied absent part does not; email on billing only', async () => {
    const base: CustomerAddress = { address1: '1 Main St', city: 'Hull', country: 'GB' };
    const onSave = saver<CustomerAddress>();
    render(<OrderEditForm billingAddress={{ value: base, onSave, showEmail: true }} shippingAddress={{ value: base, onSave: saver() }} />);
    expect(byId(`${ID}-billing-fields-email`)).toBeTruthy();
    expect(screen.queryByTestId(`${ID}-shipping-fields-email`)).toBeNull();
    fireEvent.change(byId(`${ID}-billing-fields-company`), { target: { value: '' } });
    expect(disabled(`${ID}-billing-save`)).toBe(true);
    fireEvent.change(byId(`${ID}-billing-fields-city`), { target: { value: 'York' } });
    expect(disabled(`${ID}-billing-save`)).toBe(false);
    await press(`${ID}-billing-save`);
    expect(onSave).toHaveBeenCalledExactlyOnceWith({ from: base, to: { ...base, city: 'York' } });
  });

  it('(f12b) address: a host base holding \'\' for an empty part is the same address once that part is emptied again', async () => {
    const base: CustomerAddress = { address1: '1 Main St', city: 'Hull', country: 'GB', company: '' };
    const onSave = saver<CustomerAddress>();
    render(<OrderEditForm billingAddress={{ value: base, onSave }} />);
    fireEvent.change(byId(`${ID}-billing-fields-company`), { target: { value: 'Acme' } });
    expect(disabled(`${ID}-billing-save`)).toBe(false);
    fireEvent.change(byId(`${ID}-billing-fields-company`), { target: { value: '' } });
    expect(disabled(`${ID}-billing-save`)).toBe(true);
    fireEvent.change(byId(`${ID}-billing-fields-city`), { target: { value: 'York' } });
    await press(`${ID}-billing-save`);
    expect(onSave).toHaveBeenCalledExactlyOnceWith({ from: base, to: { address1: '1 Main St', city: 'York', country: 'GB' } });
    expect(onSave.mock.calls[0]?.[0].from).toStrictEqual(base);
  });

  it.each([
    ['offline', 'Editing needs a connection to the store.'],
    ['storage', 'Editing is paused while local storage has a problem.'],
    ['held', 'This order is open in a sale on this till. Finish or discard that sale to edit it.'],
    ['reopen', 'Editing waits until the reopened sale has been sent.'],
  ] as const)('(f13) locked %s: the reason shows and every verb and input is disabled', (locked, text) => {
    const address: CustomerAddress = { city: 'Hull' };
    const props = (lock?: typeof locked): OrderEditFormProps => ({
      locked: lock, note: { value: 'old', onSave: saver() }, status: status(saver()),
      customer: { value: { id: '12', label: 'Brenda' }, onSave: saver(), renderPicker: ({ onSelect, disabled: off }) =>
        <button type="button" data-testid="pick-ann" disabled={off} onClick={() => onSelect({ id: '7', label: 'Ann' })}>Ann</button> },
      billingAddress: { value: address, onSave: saver() }, shippingAddress: { value: address, onSave: saver() },
    });
    const { rerender } = render(<OrderEditForm {...props()} />);
    expect(screen.queryByTestId(`${ID}-locked`)).toBeNull();
    // Make every row dirty first, so only the lock can disable its verb.
    typeNote('new');
    pick('on-hold');
    fireEvent.click(byId('pick-ann'));
    fireEvent.change(byId(`${ID}-billing-fields-city`), { target: { value: 'York' } });
    fireEvent.change(byId(`${ID}-shipping-fields-city`), { target: { value: 'York' } });
    for (const row of ['note', 'status', 'customer', 'billing', 'shipping']) expect(disabled(`${ID}-${row}-save`), row).toBe(false);
    const cities = () => ['billing', 'shipping'].map((key) => (byId(`${ID}-${key}-fields-city`) as HTMLInputElement).readOnly);
    expect(cities()).toStrictEqual([false, false]);
    rerender(<OrderEditForm {...props(locked)} />);
    expect(byId(`${ID}-locked`).textContent).toContain(text);
    for (const row of ['note', 'status', 'customer', 'billing', 'shipping']) expect(disabled(`${ID}-${row}-save`), row).toBe(true);
    expect(noteInput().readOnly).toBe(true);
    expect(cities()).toStrictEqual([true, true]);
    expect((byId('pick-ann') as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(byId(`${ID}-status-select`));
    expect(screen.queryAllByRole('option')).toHaveLength(0);
  });

  it('(f14) the base follows the host: a clean draft takes the new value, a dirty one stays and saves from it after Keep mine', async () => {
    const onSave = saver<string>();
    const { rerender } = render(<OrderEditForm note={{ value: 'old', onSave }} />);
    rerender(<OrderEditForm note={{ value: 'store 1', onSave }} />);
    expect(noteInput().value).toBe('store 1');
    expect(disabled(`${ID}-note-save`)).toBe(true);
    typeNote('mine');
    rerender(<OrderEditForm note={{ value: 'store 2', onSave }} />);
    expect(noteInput().value).toBe('mine');
    await press(`${ID}-note-save`);
    expect(onSave).not.toHaveBeenCalled();
    await press(`${ID}-note-keep-mine`);
    await press(`${ID}-note-save`);
    expect(onSave).toHaveBeenCalledExactlyOnceWith({ from: 'store 2', to: 'mine' });
  });

  it('(f15) a store note with outer whitespace opens clean: Save is disabled and nothing is sent', async () => {
    const onSave = saver<string>();
    render(<OrderEditForm note={{ value: 'Leave at door\n', onSave }} />);
    expect(disabled(`${ID}-note-save`)).toBe(true);
    await press(`${ID}-note-save`);
    expect(onSave).not.toHaveBeenCalled();
  });

  it('(f16) note: the trimmed text decides dirty on Save and clean on a host re-read', async () => {
    const onSave = saver<string>();
    const { rerender } = render(<OrderEditForm note={{ value: 'hi', onSave }} />);
    typeNote('hi ');
    expect(disabled(`${ID}-note-save`)).toBe(true);
    typeNote('hey ');
    await press(`${ID}-note-save`);
    expect(onSave).toHaveBeenCalledExactlyOnceWith({ from: 'hi', to: 'hey' });
    rerender(<OrderEditForm note={{ value: 'X', onSave }} />);
    expect(noteInput().value).toBe('X');
    expect(disabled(`${ID}-note-save`)).toBe(true);
  });

  it('(f17) customer: the same id under another label is unchanged, so a host re-read replaces it', () => {
    const onSave = saver<OrderEditCustomer>();
    const renderPicker = vi.fn((_props: PickerProps) => null);
    const { rerender } = render(<OrderEditForm customer={{ value: { id: '12', label: 'Brenda' }, onSave, renderPicker }} />);
    act(() => { renderPicker.mock.lastCall?.[0].onSelect({ id: '12', label: 'Brenda Walsh' }); });
    expect(disabled(`${ID}-customer-save`)).toBe(true);
    rerender(<OrderEditForm customer={{ value: { id: '7', label: 'Ann' }, onSave, renderPicker }} />);
    expect(renderPicker.mock.lastCall?.[0].selected).toEqual({ id: '7', label: 'Ann' });
    expect(disabled(`${ID}-customer-save`)).toBe(true);
  });

  it('(f18) each row is a group named by its title', () => {
    render(<OrderEditForm note={{ value: 'old', onSave: saver() }} billingAddress={{ value: { city: 'Hull' }, onSave: saver() }} />);
    expect(screen.getByRole('group', { name: 'Customer note' })).toBe(byId(`${ID}-note`));
    expect(screen.getByRole('group', { name: 'Billing address' })).toBe(byId(`${ID}-billing`));
  });

  const HELD = { value: 'cancelled', label: 'Cancelled', reason: 'Refund the payment first' };

  it('(f18) unavailable: each target shows as a muted line with its reason and is not in the list', () => {
    render(<OrderEditForm status={{ value: 'pending', label: 'Pending', options: OPTIONS.slice(0, 2), unavailable: [HELD], onSave: saver() }} />);
    expect(byId(`${ID}-status-unavailable-cancelled`).textContent).toBe('Cancelled: Refund the payment first');
    fireEvent.click(byId(`${ID}-status-select`));
    expect(screen.queryByTestId(`${ID}-status-select-cancelled`)).toBeNull();
    expect(byId(`${ID}-status-select-on-hold`)).toBeTruthy();
  });

  it('(f19) a value in both options and unavailable is unavailable', () => {
    render(<OrderEditForm status={{ value: 'pending', label: 'Pending', options: OPTIONS, unavailable: [HELD], onSave: saver() }} />);
    fireEvent.click(byId(`${ID}-status-select`));
    expect(screen.queryByTestId(`${ID}-status-select-cancelled`)).toBeNull();
    expect(byId(`${ID}-status-unavailable-cancelled`).textContent).toBe('Cancelled: Refund the payment first');
  });

  it('(f20) only unavailable targets: the row is read-only and draws no line', () => {
    render(<OrderEditForm status={{ value: 'pending', label: 'Pending', options: OPTIONS.slice(2), unavailable: [HELD], reason: 'Nothing to change',
      onSave: saver() }} />);
    expect(screen.queryByTestId(`${ID}-status-select`)).toBeNull();
    expect(screen.queryByTestId(`${ID}-status-save`)).toBeNull();
    expect(byId(`${ID}-status-reason`).textContent).toBe('Nothing to change');
    expect(screen.queryByTestId(`${ID}-status-unavailable-cancelled`)).toBeNull();
  });

  it('(f21) without unavailable the row is unchanged', () => {
    const { container } = render(<OrderEditForm status={status(saver())} />);
    expect(container.querySelector(`[data-testid^="${ID}-status-unavailable"]`)).toBeNull();
    fireEvent.click(byId(`${ID}-status-select`));
    for (const option of OPTIONS) expect(byId(`${ID}-status-select-${option.value}`)).toBeTruthy();
  });

  describe('a store value that arrives while the cashier edits (#3356)', () => {
    const MEANWHILE = 'Changed in the store while you were editing.';
    const ANSWERED = 'Changed in the store since you opened it; nothing was saved.';
    const FAILED = 'Could not save. Check the connection and try again.';
    const at = (city: string, more: CustomerAddress = {}): CustomerAddress => ({ address1: '1 Main St', city, country: 'GB', ...more });
    const PEOPLE: Record<string, string> = { '12': 'Brenda', '7': 'Ann', '31': 'Cy', '40': 'Dee' };
    const person = (id: string): OrderEditCustomer => ({ id, label: PEOPLE[id]! });
    const STATUSES = [...OPTIONS, { value: 'processing', label: 'Processing' }];
    let picker: PickerProps | undefined;
    const renderPicker = (props: PickerProps) => { picker = props; return null; };
    const choose = (next: OrderEditCustomer) => act(() => { picker?.onSelect(next); });
    const type = (id: string, value: string) => fireEvent.change(byId(`${ID}-${id}`), { target: { value } });
    const read = (id: string) => (byId(`${ID}-${id}`) as HTMLInputElement).value;
    const box = (id: string) => screen.queryByTestId(`${ID}-${id}-conflict`);
    const boxes = () => screen.queryAllByTestId(/-conflict$/).length;
    const choices = () => screen.queryAllByTestId(/-(use-store|keep-mine)$/).length;
    const verbOff = (id: string) => disabled(`${ID}-${id}-save`);

    type Save = (change: { from: unknown; to: unknown }) => Promise<OrderEditSaveResult<unknown>>;
    /** One row type: four different values, how the cashier stages one, what the row shows, and the line the box draws for one. */
    interface Kind { id: string; base: unknown; mine: unknown; theirs: unknown; newest: unknown; props: (value: unknown, onSave?: Save) => OrderEditFormProps;
      edit: (value: unknown) => void; shows: () => string | undefined; name: (value: unknown) => string; line: (value: unknown) => string }
    const asIs = (value: unknown) => value as string;
    const cityOf = (value: unknown) => (value as CustomerAddress).city!;
    const addressKind = (id: 'billing' | 'shipping'): Kind => ({ id, base: at('Hull'), mine: at('York'), theirs: at('Leeds'), newest: at('Bath'),
      props: (value, onSave) => ({ [`${id}Address`]: { value, onSave } }), edit: (value) => type(`${id}-fields-city`, cityOf(value)),
      shows: () => read(`${id}-fields-city`), name: cityOf, line: (value) => `City: ${cityOf(value)}` });
    const statusName = (value: unknown) => STATUSES.find((option) => option.value === value)!.label;
    const customerName = (value: unknown) => (value as OrderEditCustomer).label;
    const NOTE: Kind = { id: 'note', base: 'old', mine: 'mine', theirs: 'theirs', newest: 'newest', name: asIs, line: asIs,
      props: (value, onSave) => ({ note: { value, onSave } }) as OrderEditFormProps, edit: (value) => typeNote(asIs(value)), shows: () => noteInput().value };
    const BILLING = addressKind('billing');
    const TYPED = [NOTE, BILLING, addressKind('shipping')];
    const PICKED: Kind[] = [
      { id: 'status', base: 'pending', mine: 'on-hold', theirs: 'cancelled', newest: 'processing', name: statusName, line: statusName,
        props: (value, onSave) => ({ status: { value, label: statusName(value), options: STATUSES, onSave } }) as OrderEditFormProps,
        edit: (value) => pick(asIs(value)), shows: () => byId(`${ID}-status-select`).textContent ?? undefined },
      { id: 'customer', base: person('12'), mine: person('7'), theirs: person('31'), newest: person('40'), name: customerName, line: customerName,
        props: (value, onSave) => ({ customer: { value, onSave, renderPicker } }) as OrderEditFormProps,
        edit: (value) => choose(value as OrderEditCustomer), shows: () => picker?.selected.label },
    ];
    const EVERY = [...TYPED, ...PICKED];

    /** The row at its base with `mine` staged; `give` is the host passing another value. */
    function start(kind: Kind, onSave: Save = saver<unknown>(), base = kind.base) {
      const { rerender } = render(<OrderEditForm {...kind.props(base, onSave)} />);
      kind.edit(kind.mine);
      const give = (value: unknown, more: OrderEditFormProps = {}) => rerender(<OrderEditForm {...kind.props(value, onSave)} {...more} />);
      return { give, rerender, onSave, save: () => press(`${ID}-${kind.id}-save`) };
    }
    function held() {
      let resolve!: (value: OrderEditSaveResult<unknown>) => void;
      let reject!: (error: Error) => void;
      const answer = new Promise<OrderEditSaveResult<unknown>>((yes, no) => { resolve = yes; reject = no; });
      return { onSave: vi.fn<Save>(() => answer), resolve: (value: OrderEditSaveResult<unknown>) => act(async () => { resolve(value); }),
        reject: () => act(async () => { reject(new Error('network')); }) };
    }
    /** D1: the box with the store's value and both buttons, the draft kept, the verb off. */
    function expectQuestion(kind: Kind, value: unknown, draft = kind.mine) {
      expect(box(kind.id)?.getAttribute('role')).toBe('alert');
      expect(box(kind.id)?.textContent).toBe(`${MEANWHILE}${kind.line(value)}Use the store'sKeep mine`);
      expect(kind.shows()).toBe(kind.name(draft));
      expect(verbOff(kind.id)).toBe(true);
    }
    /** D2: the box without buttons, the pick reset, the verb off. */
    function expectReset(kind: Kind, value: unknown) {
      expect(box(kind.id)?.textContent).toBe(`${MEANWHILE}${kind.line(value)}`);
      expect(kind.shows()).toContain(kind.name(value));
      expect(choices()).toBe(0);
      expect(verbOff(kind.id)).toBe(true);
    }
    const expectTold = (kind: Kind, value: unknown) => (TYPED.includes(kind) ? expectQuestion(kind, value) : expectReset(kind, value));
    const expectClean = (kind: Kind, value: unknown) => {
      expect(boxes()).toBe(0);
      expect(kind.shows()).toContain(kind.name(value));
      expect(verbOff(kind.id)).toBe(true);
    };

    it.each(TYPED)('R1 $id: a new store value under a changed draft asks, and Save is off', async (kind) => {
      const { give, onSave, save } = start(kind);
      give(kind.theirs);
      expectQuestion(kind, kind.theirs);
      await save();
      expect(onSave).not.toHaveBeenCalled();
    });

    it.each(TYPED)('R2 $id: Keep mine sends the draft from the new store value', async (kind) => {
      const { give, onSave, save } = start(kind);
      give(kind.theirs);
      await press(`${ID}-${kind.id}-keep-mine`);
      expect(boxes()).toBe(0);
      expect(verbOff(kind.id)).toBe(false);
      await save();
      expect(onSave).toHaveBeenCalledExactlyOnceWith({ from: kind.theirs, to: kind.mine });
    });

    it.each(TYPED)("R3 $id: Use the store's shows the store's value and sends nothing", async (kind) => {
      const { give, onSave } = start(kind);
      give(kind.theirs);
      await press(`${ID}-${kind.id}-use-store`);
      expectClean(kind, kind.theirs);
      expect(onSave).not.toHaveBeenCalled();
    });

    it.each(PICKED)('R4 $id: the pick is reset and the box says so', (kind) => {
      start(kind).give(kind.theirs);
      expectReset(kind, kind.theirs);
    });

    it.each(EVERY)('R5 $id: a failed save that had landed is clean once the value arrives', async (kind) => {
      const { give, save } = start(kind, vi.fn<Save>(async () => { throw new Error('network'); }));
      await save();
      expect(byId(`${ID}-${kind.id}-error`).textContent).toBe(FAILED);
      give(kind.mine);
      expectClean(kind, kind.mine);
      expect(screen.queryByTestId(`${ID}-${kind.id}-error`)).toBeNull();
    });

    it.each(EVERY)('R6 $id: a clean row follows, and a box already open goes', (kind) => {
      const { give } = start(kind);
      kind.edit(kind.base);
      give(kind.newest);
      expectClean(kind, kind.newest);
      kind.edit(kind.mine);
      give(kind.theirs);
      expectTold(kind, kind.theirs);
      kind.edit(kind.theirs);
      give(kind.newest);
      expectClean(kind, kind.newest);
    });

    it.each([...EVERY.map((kind) => ({ kind, id: kind.id, how: 'as sent', arrives: kind.mine })), { kind: NOTE, id: 'note', how: 'tidied', arrives: 'Mine.' },
      { kind: BILLING, id: 'billing', how: 'tidied', arrives: at('YORK') }])('R7 $id: its own save brings the value $how: no box', async ({ kind, arrives }) => {
      const answer = held();
      const { give, save } = start(kind, answer.onSave);
      await save();
      give(arrives);
      expect(boxes()).toBe(0);
      await answer.resolve({ kind: 'saved' });
      expectClean(kind, kind.mine);
    });

    it.each([{ kind: NOTE, id: 'note', arrives: 'Mine.', more: 'mine, more' }, { kind: BILLING, id: 'billing', arrives: at('YORK'), more: at('Yorkshire') }])(
      'R7 $id: typed on during its own save: no box, the longer draft can be saved', async ({ kind, arrives, more }) => {
        const answer = held();
        const { give, save } = start(kind, answer.onSave);
        await save();
        kind.edit(more);
        give(arrives);
        await answer.resolve({ kind: 'saved' });
        expect(boxes()).toBe(0);
        expect(verbOff(kind.id)).toBe(false);
        await save();
        expect(answer.onSave).toHaveBeenLastCalledWith({ from: kind.mine, to: more });
      });

    it.each([...EVERY.map((kind) => ({ kind, id: kind.id, how: 'fails' })), { kind: NOTE, id: 'note', how: 'is refused' }])(
      'R8 $id: another value arrives during a save that $how: told after the answer, with the error', async ({ kind, how }) => {
        const answer = held();
        const { give, save } = start(kind, answer.onSave);
        await save();
        give(kind.theirs);
        expect(boxes()).toBe(0);
        expect(kind.shows()).toContain(kind.name(kind.mine));
        await (how === 'fails' ? answer.reject() : answer.resolve({ kind: 'refused', message: 'No' }));
        expectTold(kind, kind.theirs);
        expect(byId(`${ID}-${kind.id}-error`).textContent).toBe(how === 'fails' ? FAILED : 'No');
      });

    it.each([NOTE, BILLING].flatMap((kind) => ['during', 'after'].map((when) => ({ kind, id: kind.id, when }))))(
      'R9 $id: a conflict answer whose value arrives $when the save has no buttons; a later value asks', async ({ kind, when }) => {
        const answer = held();
        const { give, save } = start(kind, answer.onSave);
        await save();
        if (when === 'during') give(kind.theirs);
        await answer.resolve({ kind: 'conflict', fresh: kind.theirs });
        if (when === 'after') give(kind.theirs);
        expect(box(kind.id)?.textContent).toBe(`${ANSWERED}${kind.line(kind.theirs)}`);
        expect(verbOff(kind.id)).toBe(false);
        give(kind.newest);
        expectQuestion(kind, kind.newest);
      });

    it.each(TYPED)('R10 $id: the open question takes the newest value', async (kind) => {
      const { give, onSave, save } = start(kind);
      for (const value of [kind.theirs, kind.newest, kind.theirs, kind.newest]) {
        give(value);
        expectQuestion(kind, value);
      }
      await press(`${ID}-${kind.id}-keep-mine`);
      await save();
      expect(onSave).toHaveBeenCalledExactlyOnceWith({ from: kind.newest, to: kind.mine });
    });

    it.each(TYPED)('R11 $id: after Keep mine another value asks again', async (kind) => {
      const { give } = start(kind);
      give(kind.theirs);
      await press(`${ID}-${kind.id}-keep-mine`);
      give(kind.newest);
      expectQuestion(kind, kind.newest);
    });

    it('R12 a note save that brings a changed billing address asks in billing at once, not in note', async () => {
      const answer = held();
      const { give, save } = start(NOTE, answer.onSave, 'old');
      give('old', { billingAddress: { value: at('Hull'), onSave: saver() } });
      BILLING.edit(BILLING.mine);
      await save();
      give('mine', { billingAddress: { value: at('Leeds'), onSave: saver() } });
      expectQuestion(BILLING, BILLING.theirs);
      await answer.resolve({ kind: 'saved' });
      expectQuestion(BILLING, BILLING.theirs);
      expect(box('note')).toBeNull();
    });

    it('R13 the address box names every part that differs from the draft, in a question and in a conflict answer', async () => {
      const base = at('Hull', { company: 'Acme', phone: '1' });
      const stored = at('Hull', { phone: '2' });
      const lines = 'Company: (empty)City: HullPhone: 2';
      start(BILLING, undefined, base).give(stored);
      expect(box('billing')?.textContent).toContain(`${MEANWHILE}${lines}`);
      cleanup();
      const { save } = start(BILLING, saver<unknown>({ kind: 'conflict', fresh: stored }), base);
      await save();
      expect(box('billing')?.textContent).toBe(`${ANSWERED}${lines}`);
      for (const [part, value] of [['company', ''], ['city', 'Hull'], ['phone', '2']]) type(`billing-fields-${part}`, value!);
      expect(box('billing')?.textContent).toBe(`${ANSWERED}1 Main St, Hull, GB`);
    });

    it('R14 a note the store emptied reads as (empty)', async () => {
      start(NOTE).give('');
      expect(box('note')?.textContent).toContain(`${MEANWHILE}(empty)`);
      cleanup();
      await start(NOTE, saver<unknown>({ kind: 'conflict', fresh: '' })).save();
      expect(box('note')?.textContent).toBe(`${ANSWERED}(empty)`);
    });

    it.each([{ kind: PICKED[1]!, id: 'customer', what: 'another label', same: { id: '12', label: 'Brenda Walsh' } }, { kind: NOTE, id: 'note', what: 'outer whitespace', same: ' old\n' },
      { kind: BILLING, id: 'billing', what: "'' for an absent part", same: at('Hull', { company: '' }) }])('R15 $id: $what is not a change', ({ kind, same }) => {
      start(kind).give(same);
      expect(boxes()).toBe(0);
      expect(kind.shows()).toBe(kind.name(kind.mine));
      expect(verbOff(kind.id)).toBe(false);
    });

    it('R16 locked: both buttons are off', () => {
      const { give } = start(NOTE);
      give('theirs');
      const off = () => ['use-store', 'keep-mine'].map((key) => disabled(`${ID}-note-${key}`));
      expect(off()).toStrictEqual([false, false]);
      give('theirs', { locked: 'offline' });
      expect(off()).toStrictEqual([true, true]);
    });

    it.each(TYPED)('R17 $id: a row that turns read-only draws no question; editable again, it is back', (kind) => {
      const { give, rerender } = start(kind);
      give(kind.theirs);
      rerender(<OrderEditForm {...kind.props(kind.theirs)} />);
      expect(boxes() + choices()).toBe(0);
      give(kind.theirs);
      expectQuestion(kind, kind.theirs);
    });

    it.each(EVERY)('R18 $id: a row not passed for a while keeps its draft and compares with the last value seen', (kind) => {
      const { give, rerender } = start(kind);
      rerender(<OrderEditForm />);
      give(kind.base);
      expect(boxes()).toBe(0);
      expect(kind.shows()).toContain(kind.name(kind.mine));
      expect(verbOff(kind.id)).toBe(false);
      rerender(<OrderEditForm />);
      give(kind.theirs);
      expectTold(kind, kind.theirs);
    });

    it.each(TYPED)("R19 $id: typing the store's value hides the question; typing away shows it", (kind) => {
      const { give } = start(kind);
      give(kind.theirs);
      kind.edit(kind.theirs);
      expectClean(kind, kind.theirs);
      kind.edit(kind.newest);
      expectQuestion(kind, kind.theirs, kind.newest);
    });

    it.each(['use-store', 'keep-mine'])('R20 %s after a failed save takes the error down', async (choice) => {
      const { give, save } = start(NOTE, vi.fn<Save>(async () => { throw new Error('network'); }));
      await save();
      give('theirs');
      expectQuestion(NOTE, 'theirs');
      expect(byId(`${ID}-note-error`).textContent).toBe(FAILED);
      await press(`${ID}-note-${choice}`);
      expect(screen.queryByTestId(`${ID}-note-error`)).toBeNull();
    });

    it.each(EVERY)('R21 $id: two values arrive during a save that fails: the newest is told', async (kind) => {
      const answer = held();
      const { give, save } = start(kind, answer.onSave);
      await save();
      give(kind.theirs);
      give(kind.newest);
      await answer.reject();
      expectTold(kind, kind.newest);
    });

    it('R22 a value that came during a save that was saved is not told after a later failure', async () => {
      const answer = held();
      const { give, save } = start(NOTE, vi.fn<Save>(async () => { throw new Error('network'); }).mockImplementationOnce(answer.onSave));
      await save();
      give('theirs');
      await answer.resolve({ kind: 'saved' });
      typeNote('newest');
      await save();
      expect(byId(`${ID}-note-error`).textContent).toBe(FAILED);
      expect(boxes()).toBe(0);
    });

    it('R23 the choice in one row works while another row is being saved', async () => {
      const answer = held();
      const { give, save } = start(NOTE, answer.onSave);
      const billing = (city: string) => ({ billingAddress: { value: at(city), onSave: saver<CustomerAddress>() } });
      give('old', billing('Hull'));
      BILLING.edit(BILLING.mine);
      await save();
      give('old', billing('Leeds'));
      expectQuestion(BILLING, BILLING.theirs);
      await press(`${ID}-billing-use-store`);
      expectClean(BILLING, BILLING.theirs);
      await answer.resolve({ kind: 'saved' });
      expectClean(BILLING, BILLING.theirs);
    });

    /** The handler a button or field has now; kept in a variable, it is the one drawn before what comes next. */
    const handler = (testID: string, prop = 'onPress') => findFiber(byId(testID), ({ memoizedProps }) =>
      memoizedProps?.testID === testID && typeof memoizedProps[prop] === 'function')!.memoizedProps![prop] as (text?: string) => void;

    describe('a press that began before the value arrived (#3372)', () => {
      const run = (onPress: () => void) => act(async () => { onPress(); });
      const saveOf = (kind: Kind) => handler(`${ID}-${kind.id}-save`);
      const STATUS = PICKED[0]!;

      it.each(TYPED)('P1/P2 $id: the newest Save handler sends nothing while the question is open; after Keep mine it does', async (kind) => {
        const { give, onSave } = start(kind);
        give(kind.theirs);
        expectQuestion(kind, kind.theirs);
        await run(saveOf(kind));
        expect(onSave).not.toHaveBeenCalled();
        expectQuestion(kind, kind.theirs);
        await run(handler(`${ID}-${kind.id}-keep-mine`));
        await run(saveOf(kind));
        expect(onSave).toHaveBeenCalledExactlyOnceWith({ from: kind.theirs, to: kind.mine });
      });

      it.each(PICKED)('P3 $id: the newest handler sends nothing after the pick was reset; with a new pick it does', async (kind) => {
        const { give, onSave } = start(kind);
        give(kind.theirs);
        expectReset(kind, kind.theirs);
        await run(saveOf(kind));
        expect(onSave).not.toHaveBeenCalled();
        expectReset(kind, kind.theirs);
        kind.edit(kind.newest);
        await run(saveOf(kind));
        expect(onSave).toHaveBeenCalledExactlyOnceWith({ from: kind.theirs, to: kind.newest });
      });

      /** Save's handler taken, `theirs` arrived and told, then that handler run: one call with the old `from`. */
      async function late(kind: Kind, onSave: Save) {
        const row = start(kind, onSave);
        const old = saveOf(kind);
        row.give(kind.theirs);
        expectTold(kind, kind.theirs);
        await run(old);
        expect(onSave).toHaveBeenCalledExactlyOnceWith({ from: kind.base, to: kind.mine });
        return row;
      }

      it.each([{ p: 'P4', kind: NOTE, id: 'note', how: 'refused' }, { p: 'P5', kind: BILLING, id: 'billing', how: 'failed' },
        { p: 'P8', kind: STATUS, id: 'status', how: 'refused' }])('$p $id: the older handler sends the old from; $how, the newer value is told with the error', async ({ kind, how }) => {
        const answer = held();
        await late(kind, answer.onSave);
        expect(boxes()).toBe(0);
        expect(kind.shows()).toContain(kind.name(kind.mine));
        await (how === 'failed' ? answer.reject() : answer.resolve({ kind: 'refused', message: 'No' }));
        expectTold(kind, kind.theirs);
        expect(byId(`${ID}-${kind.id}-error`).textContent).toBe(how === 'failed' ? FAILED : 'No');
      });

      it.each(EVERY)('P6 $id: the older handler, saved: no box, clean on what was sent', async (kind) => {
        const { onSave, save } = await late(kind, saver<unknown>());
        expectClean(kind, kind.mine);
        kind.edit(kind.newest);
        await save();
        expect(onSave).toHaveBeenLastCalledWith({ from: kind.mine, to: kind.newest });
      });

      it('P7 note: the older handler, a conflict with a third value: the box is the answer about that one', async () => {
        await late(NOTE, saver<unknown>({ kind: 'conflict', fresh: NOTE.newest }));
        expect(box('note')?.textContent).toBe(`${ANSWERED}newest`);
        expect(noteInput().value).toBe('mine');
        expect(verbOff('note')).toBe(false);
      });

      it.each(TYPED)('P9 $id: a choice drawn for one value does not answer for the next', async (kind) => {
        const { give } = start(kind);
        give(kind.theirs);
        expectQuestion(kind, kind.theirs);
        const old = ['use-store', 'keep-mine'].map((key) => handler(`${ID}-${kind.id}-${key}`));
        give(kind.newest);
        expectQuestion(kind, kind.newest);
        for (const choice of old) {
          await run(choice);
          expectQuestion(kind, kind.newest);
        }
        await run(handler(`${ID}-${kind.id}-use-store`));
        expectClean(kind, kind.newest);
      });

      // The company is a part the box did not name yet, so its lines change with that letter.
      it.each([{ kind: NOTE, id: 'note', more: () => typeNote('mine!'), line: 'newest' },
        { kind: BILLING, id: 'billing', more: () => type('billing-fields-company', 'A'), line: 'Company: (empty)' }])(
        'P10 $id: another value brings new buttons in the same box; typing keeps them', ({ kind, more, line }) => {
          const { give } = start(kind);
          const keep = () => byId(`${ID}-${kind.id}-keep-mine`);
          give(kind.theirs);
          expectQuestion(kind, kind.theirs);
          const [first, alert] = [keep(), box(kind.id)];
          give(kind.newest);
          expectQuestion(kind, kind.newest);
          const second = keep();
          expect(second).not.toBe(first);
          expect(box(kind.id)).toBe(alert);
          more();
          expect(box(kind.id)?.textContent).toContain(line);
          expect(keep()).toBe(second);
        });
    });

    describe('an edit made on an older value (#3373)', () => {
      /** The row's input handler as drawn now, called later with a value of the row. */
      function editor(kind: Kind): (value: unknown) => void {
        if (kind.id === 'customer') {
          const { onSelect } = picker!;
          return (value) => act(() => { onSelect(value as OrderEditCustomer); });
        }
        if (kind.id === 'status') {
          const select = findFiber(byId(`${ID}-status-select`), (fiber) => fiber.type === Select)!;
          const onPick = select.memoizedProps!.onValueChange as (option: { value: string; label: string }) => void;
          return (value) => act(() => { onPick({ value: asIs(value), label: statusName(value) }); });
        }
        const onText = kind === NOTE ? handler(`${ID}-note-input`, 'onChangeText') : handler(`${ID}-${kind.id}-fields-city`, 'onChangeText');
        return (value) => act(() => { onText(kind.name(value)); });
      }
      /** The row clean on `base`, its handler taken there, then `value` arrived and shown. */
      function arrived(kind: Kind, value = kind.theirs, base = kind.base) {
        const row = start(kind, undefined, base);
        kind.edit(base);
        expectClean(kind, base);
        const old = editor(kind);
        row.give(value);
        expectClean(kind, value);
        return { ...row, old };
      }
      const ADDRESSES = TYPED.slice(1);
      const longer = (kind: Kind) => (kind === NOTE ? 'mine!' : at('York!'));

      it.each(TYPED)('L1 $id: the older handler asks; Keep mine and Save send from the new value', async (kind) => {
        const { old, onSave, save } = arrived(kind);
        old(kind.mine);
        expectQuestion(kind, kind.theirs);
        await save();
        expect(onSave).not.toHaveBeenCalled();
        await press(`${ID}-${kind.id}-keep-mine`);
        await save();
        expect(onSave).toHaveBeenCalledExactlyOnceWith({ from: kind.theirs, to: kind.mine });
      });

      // This form passes no country options, so Country is a text field here (L3).
      it.each(ADDRESSES.flatMap((kind) => [{ l: 'L2', kind, id: kind.id, part: 'city', late: 'Hullx', line: 'City: Hull' },
        { l: 'L3', kind, id: kind.id, part: 'country', late: 'FR', line: 'Country: GB' }]))(
        '$l $id: only the phone changed; the older $part handler asks about both parts', async ({ kind, part, late, line }) => {
          const { give, onSave, save } = start(kind, undefined, at('Hull', { phone: '1' }));
          kind.edit(kind.base);
          const old = handler(`${ID}-${kind.id}-fields-${part}`, 'onChangeText');
          give(at('Hull', { phone: '2' }));
          expect(read(`${kind.id}-fields-phone`)).toBe('2');
          act(() => { old(late); });
          expect(box(kind.id)?.textContent).toBe(`${MEANWHILE}${line}Phone: 2Use the store'sKeep mine`);
          expect(read(`${kind.id}-fields-${part}`)).toBe(late);
          expect(verbOff(kind.id)).toBe(true);
          await save();
          expect(onSave).not.toHaveBeenCalled();
          await press(`${ID}-${kind.id}-use-store`);
          expectClean(kind, kind.base);
          expect(['country', 'phone'].map((key) => read(`${kind.id}-fields-${key}`))).toStrictEqual(['GB', '2']);
        });

      it.each(PICKED)('L4 $id: a pick with the older handler is dropped and told; a new pick is sent from the new value', async (kind) => {
        const { old, onSave, save } = arrived(kind);
        old(kind.mine);
        expectReset(kind, kind.theirs);
        editor(kind)(kind.newest);
        expect(kind.shows()).toContain(kind.name(kind.newest));
        await save();
        expect(onSave).toHaveBeenCalledExactlyOnceWith({ from: kind.theirs, to: kind.newest });
      });

      it.each(EVERY)('L5 $id: a late edit to the new value, or back to the old one, is clean', (kind) => {
        for (const late of [kind.theirs, kind.base]) {
          arrived(kind).old(late);
          expectClean(kind, kind.theirs);
          cleanup();
        }
      });

      it.each(TYPED)('L6 $id: a handler drawn under the first question types under the second', (kind) => {
        const { give } = start(kind);
        give(kind.theirs);
        expectQuestion(kind, kind.theirs);
        const old = editor(kind);
        give(kind.newest);
        expectQuestion(kind, kind.newest);
        old(longer(kind));
        expectQuestion(kind, kind.newest, longer(kind));
      });

      it.each(TYPED)('L7 $id: a handler drawn before our own save was answered types on with no question', async (kind) => {
        const { give, onSave, save } = start(kind);
        const old = editor(kind);
        await save();
        give(kind.mine);
        expectClean(kind, kind.mine);
        old(longer(kind));
        expect(boxes()).toBe(0);
        expect(verbOff(kind.id)).toBe(false);
        await save();
        expect(onSave).toHaveBeenLastCalledWith({ from: kind.mine, to: longer(kind) });
      });

      it.each(TYPED)('L9 $id: the field is a new one only after a clean row took another value', async (kind) => {
        const { give, save } = start(kind);
        const field = () => byId(kind === NOTE ? `${ID}-note-input` : `${ID}-${kind.id}-fields-city`);
        kind.edit(kind.base);
        const first = field();
        give(kind.theirs);
        expectClean(kind, kind.theirs);
        const second = field();
        expect(second).not.toBe(first);
        kind.edit(kind.mine);
        give(kind.newest);
        expectQuestion(kind, kind.newest);
        expect(field()).toBe(second);
        kind.edit(longer(kind));
        expect(field()).toBe(second);
        await press(`${ID}-${kind.id}-keep-mine`);
        await save();
        expect(field()).toBe(second);
        give(longer(kind));
        expectClean(kind, longer(kind));
        expect(field()).toBe(second);
        give(kind === NOTE ? ' mine!\n' : at('York!', { company: '' }));
        expectClean(kind, longer(kind));
        expect(field()).toBe(second);
      });

      it('L10 note: two edits from one drawing end as the last one', async () => {
        const { onSave, save } = start(NOTE);
        const old = editor(NOTE);
        old('a');
        old('ab');
        expect(boxes()).toBe(0);
        await save();
        expect(onSave).toHaveBeenCalledExactlyOnceWith({ from: 'old', to: 'ab' });
      });

      it('L11 note: a late edit does not make the value last seen look new', async () => {
        const { old, save } = arrived(NOTE);
        typeNote('mine');
        await save();
        expectClean(NOTE, 'mine');
        old('old!');
        expectQuestion(NOTE, 'mine', 'old!');
      });

      it.each(EVERY)('L12 $id: the store took the same value as the draft; an older handler that goes on is told', (kind) => {
        const { give } = start(kind);
        const old = editor(kind);
        give(kind.mine);
        expectClean(kind, kind.mine);
        old(kind.newest);
        if (TYPED.includes(kind)) expectQuestion(kind, kind.mine, kind.newest);
        else expectReset(kind, kind.mine);
      });

      it.each(EVERY)('L13 $id: the change was told and answered; an older handler that goes on is told again', async (kind) => {
        const { give } = start(kind);
        const old = editor(kind);
        give(kind.theirs);
        expectTold(kind, kind.theirs);
        if (TYPED.includes(kind)) await press(`${ID}-${kind.id}-keep-mine`);
        old(kind.newest);
        if (TYPED.includes(kind)) expectQuestion(kind, kind.theirs, kind.newest);
        else expectReset(kind, kind.theirs);
      });
    });

    describe('a customer change', () => {
      const BOTH = { billingAddress: at('Ann bill'), shippingAddress: at('Ann ship') };
      const cities = () => ['billing', 'shipping'].map((key) => read(`${key}-fields-city`));
      const verbsOff = () => ['billing', 'shipping'].map(verbOff);
      /** Both addresses typed for Brenda, then Ann picked with `carried` and Change customer pressed; the answer is held. */
      async function change(carried: Partial<OrderEditCustomer>, before: (give: (rows: OrderEditFormProps) => void) => void | Promise<void> = () => {}) {
        const answer = held();
        const billing = saver<CustomerAddress>();
        const customer = { value: person('12'), onSave: answer.onSave, renderPicker } as OrderEditFormProps['customer'];
        const rows = (bill = 'Hull', ship = 'Hull'): OrderEditFormProps =>
          ({ customer, billingAddress: { value: at(bill), onSave: billing }, shippingAddress: { value: at(ship), onSave: saver() } });
        const { rerender } = render(<OrderEditForm {...rows()} />);
        const give = (next: OrderEditFormProps) => rerender(<OrderEditForm {...next} />);
        type('billing-fields-city', 'York');
        type('shipping-fields-city', 'Leeds');
        await before((next) => give({ ...rows(), ...next }));
        choose({ ...person('7'), ...carried });
        await press(`${ID}-customer-save`);
        expect(answer.onSave).toHaveBeenCalledTimes(1);
        return { answer, billing, give, arrive: (bill: string, ship: string) => give(rows(bill, ship)) };
      }

      it.each(['saved', 'already'] as const)('C1 %s: both typed addresses go and the new ones show, with no box at any time', async (kind) => {
        const { answer, billing, arrive } = await change(BOTH);
        arrive('Ann bill', 'Ann ship');
        expect(boxes()).toBe(0);
        await answer.resolve({ kind });
        expect(boxes()).toBe(0);
        expect(cities()).toStrictEqual(['Ann bill', 'Ann ship']);
        expect(verbsOff()).toStrictEqual([true, true]);
        type('billing-fields-city', 'Bath');
        await press(`${ID}-billing-save`);
        expect(billing).toHaveBeenCalledExactlyOnceWith({ from: at('Ann bill'), to: at('Bath') });
      });

      it('C2 the new addresses arrive after the answer: shown, no box', async () => {
        const { answer, arrive } = await change(BOTH);
        await answer.resolve({ kind: 'saved' });
        expect(cities()).toStrictEqual(['Hull', 'Hull']);
        arrive('Ann bill', 'Ann ship');
        expect(cities()).toStrictEqual(['Ann bill', 'Ann ship']);
        expect(boxes()).toBe(0);
      });

      it('C3 only billing carried: the typed shipping address stays', async () => {
        const { answer, arrive } = await change({ billingAddress: BOTH.billingAddress });
        arrive('Ann bill', 'Hull');
        await answer.resolve({ kind: 'saved' });
        expect(cities()).toStrictEqual(['Ann bill', 'Leeds']);
        expect(verbsOff()).toStrictEqual([true, false]);
        expect(boxes()).toBe(0);
      });

      it.each(['conflict', 'refused', 'failed'])('C4 %s: both typed addresses stay; one that changed meanwhile asks', async (how) => {
        for (const arrives of [false, true]) {
          const { answer, arrive } = await change(BOTH);
          if (arrives) arrive('Bath', 'Hull');
          expect(boxes()).toBe(0);
          await (how === 'failed' ? answer.reject() : answer.resolve(how === 'conflict' ? { kind: how, fresh: person('31') } : { kind: 'refused' }));
          expect(cities()).toStrictEqual(['York', 'Leeds']);
          expect(verbsOff()).toStrictEqual([arrives, false]);
          expect(!!box('billing')).toBe(arrives);
          expect(choices()).toBe(arrives ? 2 : 0);
          expect(box('shipping')).toBeNull();
          cleanup();
        }
      });

      it('C5 a pick without addresses keeps both typed addresses', async () => {
        const { answer } = await change({});
        await answer.resolve({ kind: 'saved' });
        expect(cities()).toStrictEqual(['York', 'Leeds']);
        expect(verbsOff()).toStrictEqual([false, false]);
      });

      it('C6 a carried address whose row is read-only or not passed drops nothing', async () => {
        const { answer, arrive } = await change(BOTH, (give) => give({ billingAddress: { value: at('Hull') }, shippingAddress: undefined }));
        await answer.resolve({ kind: 'saved' });
        arrive('Hull', 'Hull');
        expect(cities()).toStrictEqual(['York', 'Leeds']);
        expect(boxes()).toBe(0);
      });

      it('C7 an address typed during the customer save goes too', async () => {
        const { answer, arrive } = await change(BOTH);
        arrive('Ann bill', 'Ann ship');
        type('billing-fields-city', 'Bath');
        await answer.resolve({ kind: 'saved' });
        expect(cities()).toStrictEqual(['Ann bill', 'Ann ship']);
        expect(boxes()).toBe(0);
      });

      it('C8 the error of an address save that failed before goes with the typed address', async () => {
        const { answer, arrive } = await change(BOTH, async (give) => {
          give({ billingAddress: { value: at('Hull'), onSave: vi.fn(async () => { throw new Error('network'); }) } });
          await press(`${ID}-billing-save`);
        });
        expect(byId(`${ID}-billing-error`).textContent).toBe(FAILED);
        arrive('Ann bill', 'Ann ship');
        await answer.resolve({ kind: 'saved' });
        expect(cities()).toStrictEqual(['Ann bill', 'Ann ship']);
        expect(screen.queryByTestId(`${ID}-billing-error`)).toBeNull();
      });

      it.each(['billing', 'shipping'])('L8 %s: a handler drawn before the answer asks about the new address (#3373)', async (id) => {
        const { answer, billing, arrive } = await change(BOTH);
        const [kind, value] = id === 'billing' ? [BILLING, at('Ann bill')] : [TYPED[2]!, at('Ann ship')];
        const old = handler(`${ID}-${id}-fields-city`, 'onChangeText');
        arrive('Ann bill', 'Ann ship');
        await answer.resolve({ kind: 'saved' });
        expect(cities()).toStrictEqual(['Ann bill', 'Ann ship']);
        act(() => { old('Yorkx'); });
        expectQuestion(kind, value, at('Yorkx'));
        await press(`${ID}-${id}-save`);
        expect(billing).not.toHaveBeenCalled();
        expectQuestion(kind, value, at('Yorkx'));
      });
    });
  });
});
