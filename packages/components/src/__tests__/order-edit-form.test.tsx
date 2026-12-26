import type { ReactElement, ReactNode } from 'react';
import { act, cleanup, fireEvent, render as renderUi, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CustomerAddress } from '@tallyui/core';
import { PortalHost } from '@tallyui/primitives';
import { OrderEditForm, type OrderEditCustomer, type OrderEditFormProps, type OrderEditSaveResult } from '../order/order-edit-form';
import { renderedClasses } from './fiber';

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

  it('(f14) the base follows the host: a clean draft takes the new value, a dirty one stays and saves from it', async () => {
    const onSave = saver<string>();
    const { rerender } = render(<OrderEditForm note={{ value: 'old', onSave }} />);
    rerender(<OrderEditForm note={{ value: 'store 1', onSave }} />);
    expect(noteInput().value).toBe('store 1');
    expect(disabled(`${ID}-note-save`)).toBe(true);
    typeNote('mine');
    rerender(<OrderEditForm note={{ value: 'store 2', onSave }} />);
    expect(noteInput().value).toBe('mine');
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
});
