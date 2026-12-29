// RegisterColumn is new to TallyUI (design item 6, LEDGER 53): swaps the cart column for
// register selection, opening or counting when the till needs it, and offers Close register
// when an open session runs overdue with an empty cart.
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { closeSession, startCounting, type useRegisterSession } from '@tallyui/pos';
import { RegisterColumn } from '../register/register-column';
import { backdateSession, createRegisterDb, RegisterHarness, seedSession, type RegisterDb } from './register-harness';

let db: RegisterDb;
beforeEach(async () => {
  db = await createRegisterDb();
});
afterEach(async () => {
  cleanup();
  await db.remove();
});

const registers = [{ id: 'register', name: 'Front' }];

it('renders the picker when unbound', () => {
  const onPick = vi.fn();
  render(
    <RegisterHarness db={db} overrides={{ registerId: null }}>
      {(register) => (
        <RegisterColumn register={register} registerId={null} registers={registers} onPick={onPick} currency="EUR">
          <div>Cart</div>
        </RegisterColumn>
      )}
    </RegisterHarness>,
  );
  expect(screen.getByTestId('register-picker')).toBeTruthy();
  expect(screen.queryByTestId('register-picker-switch-hint')).toBeNull();
  fireEvent.click(screen.getByTestId('register-picker-row-register'));
  expect(onPick).toHaveBeenCalledWith('register');
});

it('shows the switch footnote when unbound with pickerSwitchHint', () => {
  render(
    <RegisterHarness db={db} overrides={{ registerId: null }}>
      {(register) => (
        <RegisterColumn register={register} registerId={null} registers={registers} onPick={vi.fn()} pickerSwitchHint currency="EUR">
          <div>Cart</div>
        </RegisterColumn>
      )}
    </RegisterHarness>,
  );
  expect(screen.getByTestId('register-picker-switch-hint')).toBeTruthy();
});

it('forwards the unreachable state and its callbacks to the picker', () => {
  const onPickerRetry = vi.fn();
  const onOpenRegisterGuide = vi.fn();
  render(
    <RegisterHarness db={db} overrides={{ registerId: null }}>
      {(register) => (
        <RegisterColumn
          register={register} registerId={null} registers={registers} onPick={vi.fn()} currency="EUR"
          pickerUnreachable onPickerRetry={onPickerRetry} onOpenRegisterGuide={onOpenRegisterGuide}
        >
          <div>Cart</div>
        </RegisterColumn>
      )}
    </RegisterHarness>,
  );
  expect(screen.getByTestId('register-picker-unreachable')).toBeTruthy();
  fireEvent.click(screen.getByTestId('register-picker-unreachable-retry'));
  expect(onPickerRetry).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByTestId('register-picker-unreachable-guide'));
  expect(onOpenRegisterGuide).toHaveBeenCalledTimes(1);
});

it('renders the open card when bound with no session', async () => {
  render(
    <RegisterHarness db={db}>
      {(register) => (
        <RegisterColumn register={register} registerId="register" registers={registers} onPick={vi.fn()} currency="EUR">
          <div>Cart</div>
        </RegisterColumn>
      )}
    </RegisterHarness>,
  );
  expect(await screen.findByTestId('open-register-card')).toBeTruthy();
});

it.each([true, false])('renders the open card keypad only when requested (keypad: %s)', async (enabled) => {
  render(
    <RegisterHarness db={db}>
      {(register) => (
        <RegisterColumn register={register} registerId="register" registers={registers} onPick={vi.fn()} currency="EUR"
          {...(enabled && { openCard: { keypad: true } })}>
          <div>Cart</div>
        </RegisterColumn>
      )}
    </RegisterHarness>,
  );
  await screen.findByTestId('open-register-card');
  if (enabled) expect(screen.getByTestId('open-register-keypad')).toBeTruthy();
  else expect(screen.queryByTestId('open-register-keypad')).toBeNull();
});

it('F18: a refused register offers to choose another through openCard', async () => {
  const onChooseRegister = vi.fn();
  render(
    <RegisterHarness db={db} overrides={{ storeRegister: { id: 'register', name: 'Front', currencyMismatch: 'other' } }}>
      {(register) => (
        <RegisterColumn register={register} registerId="register" registers={registers} onPick={vi.fn()} currency="EUR" openCard={{ onChooseRegister }}>
          <div>Cart</div>
        </RegisterColumn>
      )}
    </RegisterHarness>,
  );
  fireEvent.click(await screen.findByTestId('open-register-choose'));
  expect(onChooseRegister).toHaveBeenCalledTimes(1);
});

it.each([true, false])('shows three skeletons instead of the open card while loading (open session: %s)', async (open) => {
  if (open) await seedSession(db);
  render(
    <RegisterHarness db={db}>
      {(register) => (
        <RegisterColumn register={register} registerId="register" registers={registers} onPick={vi.fn()} currency="EUR">
          <div>Cart</div>
        </RegisterColumn>
      )}
    </RegisterHarness>,
  );
  const loading = screen.getByTestId('register-column-loading');
  expect(loading.children).toHaveLength(3);
  for (const row of Array.from(loading.children)) expect(row.getAttribute('aria-busy')).toBe('true');
  expect(screen.queryByTestId('open-register-card')).toBeNull();
  expect(screen.queryByText('Cart')).toBeNull();
  if (open) expect(await screen.findByText('Cart')).toBeTruthy();
  else expect(await screen.findByTestId('open-register-card')).toBeTruthy();
  expect(screen.queryByTestId('register-column-loading')).toBeNull();
});

it('shows the picker instead of skeletons when unbound even if the hook reports loading', () => {
  render(
    <RegisterHarness db={db} overrides={{ registerId: null }}>
      {(register) => (
        <RegisterColumn register={{ ...register, loading: true }} registerId={null} registers={registers} onPick={vi.fn()} currency="EUR">
          <div>Cart</div>
        </RegisterColumn>
      )}
    </RegisterHarness>,
  );
  expect(screen.getByTestId('register-picker')).toBeTruthy();
  expect(screen.queryByTestId('register-column-loading')).toBeNull();
});

it('renders the count slot while counting, and children once selling', async () => {
  const session = await seedSession(db);
  await startCounting(db.register_sessions, session.id);
  render(
    <RegisterHarness db={db}>
      {(register) => (
        <RegisterColumn
          register={register}
          registerId="register"
          registers={registers}
          onPick={vi.fn()}
          currency="EUR"
          countSlot={<div data-testid="count-slot">Counting…</div>}
        >
          <div data-testid="cart">Cart</div>
        </RegisterColumn>
      )}
    </RegisterHarness>,
  );
  await waitFor(() => expect(screen.getByTestId('count-slot')).toBeTruthy());
  expect(screen.queryByTestId('cart')).toBeNull();
});

it('offers Close register when overdue with an empty cart, and starts counting', async () => {
  const session = await seedSession(db);
  await backdateSession(db, session.id);
  render(
    <RegisterHarness db={db} overrides={{ expectedCloseTime: '00:00' }}>
      {(register) => (
        <RegisterColumn
          register={register}
          registerId="register"
          registers={registers}
          onPick={vi.fn()}
          currency="EUR"
          cartEmpty
        >
          <div data-testid="cart">Cart</div>
        </RegisterColumn>
      )}
    </RegisterHarness>,
  );
  await waitFor(() => expect(screen.getByTestId('register-column-overdue')).toBeTruthy());
  fireEvent.click(screen.getByTestId('register-column-close-overdue'));
  await new Promise((resolve) => setTimeout(resolve, 20));
  const row = await db.register_sessions.findOne(session.id).exec();
  expect(row?.status).toBe('counting');
});

it('says in the overdue banner why the register cannot be closed yet, and closes on a later press (#3490)', async () => {
  const session = await seedSession(db);
  await backdateSession(db, session.id);
  let saving = true;
  const overrides = { expectedCloseTime: '00:00', liveSale: () => ({ takenLegs: [], saving }) };
  render(
    <RegisterHarness db={db} overrides={overrides}>
      {(register) => (
        <RegisterColumn register={register} registerId="register" registers={registers} onPick={vi.fn()} currency="EUR" cartEmpty>
          <div data-testid="cart">Cart</div>
        </RegisterColumn>
      )}
    </RegisterHarness>,
  );
  await waitFor(() => expect(screen.getByTestId('register-column-overdue')).toBeTruthy());
  expect(screen.queryByTestId('register-column-overdue-error')).toBeNull();
  fireEvent.click(screen.getByTestId('register-column-close-overdue'));
  await waitFor(() => expect(screen.getByTestId('register-column-overdue-error').textContent).toBe(
    'A sale has not been saved yet. It may no longer be on the screen. Wait a minute, then try again. If it is still on the screen, press Continue or retry it first.',
  ));
  expect((await db.register_sessions.findOne(session.id).exec())?.status).toBe('open');
  saving = false;
  fireEvent.click(screen.getByTestId('register-column-close-overdue'));
  await waitFor(async () => expect((await db.register_sessions.findOne(session.id).exec())?.status).toBe('counting'));
  expect(screen.queryByTestId('register-column-overdue-error')).toBeNull();
});

/** The overdue banner of a real open session, with `startCounting` faked. */
async function renderOverdue(startCounting: () => Promise<never>) {
  const session = await seedSession(db);
  await backdateSession(db, session.id);
  render(
    <RegisterHarness db={db} overrides={{ expectedCloseTime: '00:00' }}>
      {(register) => (
        <RegisterColumn register={{ ...register, actions: { ...register.actions, startCounting } }}
          registerId="register" registers={registers} onPick={vi.fn()} currency="EUR" cartEmpty>
          <div data-testid="cart">Cart</div>
        </RegisterColumn>
      )}
    </RegisterHarness>,
  );
  await waitFor(() => expect(screen.getByTestId('register-column-overdue')).toBeTruthy());
  await act(async () => {}); // RNW applies a press config in an effect (#1439).
}

it('CP1 a second press on the overdue Close register while the first runs does nothing (#3523)', async () => {
  let end!: () => void;
  const startCounting = vi.fn()
    .mockImplementationOnce(() => new Promise<void>((resolve) => { end = resolve; }))
    .mockImplementation(() => Promise.reject(new Error('invalid_session_transition:counting->counting')));
  await renderOverdue(startCounting);
  await act(async () => {
    fireEvent.click(screen.getByTestId('register-column-close-overdue'));
    fireEvent.click(screen.getByTestId('register-column-close-overdue'));
  });
  expect(screen.queryByTestId('register-column-overdue-error')).toBeNull();
  expect(startCounting).toHaveBeenCalledTimes(1);
  await act(async () => { end(); });
  expect(screen.queryByTestId('register-column-overdue-error')).toBeNull();
  expect(startCounting).toHaveBeenCalledTimes(1);
});

it('CP3 a refused press on the overdue Close register says why, and the next press tries again (#3523)', async () => {
  const startCounting = vi.fn()
    .mockImplementationOnce(() => Promise.reject(new Error('Finish first')))
    .mockImplementation(() => Promise.resolve());
  await renderOverdue(startCounting);
  await act(async () => { fireEvent.click(screen.getByTestId('register-column-close-overdue')); });
  expect(screen.getByTestId('register-column-overdue-error').textContent).toBe('Finish first');
  await act(async () => { fireEvent.click(screen.getByTestId('register-column-close-overdue')); });
  expect(startCounting).toHaveBeenCalledTimes(2);
  expect(screen.queryByTestId('register-column-overdue-error')).toBeNull();
});

it('offers Finish closing for a close that didn\'t finish, and resumes it', async () => {
  const session = await seedSession(db);
  // An interrupted close: the session is stored closed, but its closure row was never written
  // (use-register-session.test.tsx's own pattern for this state).
  await closeSession(db.register_sessions, session.id, { counted: { cash: 10000 } });
  render(
    <RegisterHarness db={db}>
      {(register) => (
        <RegisterColumn register={register} registerId="register" registers={registers} onPick={vi.fn()} currency="EUR">
          <div data-testid="cart">Cart</div>
        </RegisterColumn>
      )}
    </RegisterHarness>,
  );
  await waitFor(() => expect(screen.getByTestId('register-column-finish-close')).toBeTruthy());
  expect(screen.queryByTestId('cart')).toBeNull();
  fireEvent.click(screen.getByTestId('register-column-finish-close-button'));
  await waitFor(() => expect(screen.getByTestId('open-register-card')).toBeTruthy());
  const closure = await db.closures.findOne(session.id).exec();
  expect(closure?.counted).toEqual({ cash: 10000 });
});

it('shows the close error and keeps the card when finishing fails', async () => {
  const session = await seedSession(db);
  await closeSession(db.register_sessions, session.id, { counted: { cash: 10000 } });
  vi.spyOn(db.closures, 'insert').mockRejectedValueOnce(new Error('Write failed'));
  render(
    <RegisterHarness db={db}>
      {(register) => (
        <RegisterColumn register={register} registerId="register" registers={registers} onPick={vi.fn()} currency="EUR">
          <div data-testid="cart">Cart</div>
        </RegisterColumn>
      )}
    </RegisterHarness>,
  );
  await waitFor(() => expect(screen.getByTestId('register-column-finish-close')).toBeTruthy());
  fireEvent.click(screen.getByTestId('register-column-finish-close-button'));
  await waitFor(() => expect(screen.getByTestId('register-column-finish-close-error').textContent).toBe('Write failed'));
  expect(screen.getByTestId('register-column-finish-close')).toBeTruthy();
});

it('does not offer Close register when the cart has lines', async () => {
  let overdue = false;
  const session = await seedSession(db);
  await backdateSession(db, session.id);
  render(
    <RegisterHarness db={db} overrides={{ expectedCloseTime: '00:00' }}>
      {(register) => {
        overdue = register.overdue;
        return (
        <RegisterColumn register={register} registerId="register" registers={registers} onPick={vi.fn()} currency="EUR">
          <div data-testid="cart">Cart</div>
        </RegisterColumn>
        );
      }}
    </RegisterHarness>,
  );
  await waitFor(() => expect(overdue).toBe(true));
  expect(screen.getByTestId('cart')).toBeTruthy();
  expect(screen.queryByTestId('register-column-overdue')).toBeNull();
});

// Close-in-flight: `closeSession` stores the session closed before its closure lands, and the
// Finish-closing card mustn't flash (with an enabled button) in that moment.
type Hook = { current?: ReturnType<typeof useRegisterSession> };
function renderCounting(hook: Hook) {
  return render(
    <RegisterHarness db={db}>
      {(register) => {
        hook.current = register;
        return (
          <RegisterColumn
            register={register}
            registerId="register"
            registers={registers}
            onPick={vi.fn()}
            currency="EUR"
            countSlot={<div data-testid="count-slot">Counting…</div>}
          >
            <div data-testid="cart">Cart</div>
          </RegisterColumn>
        );
      }}
    </RegisterHarness>,
  );
}

it('shows the count slot, not Finish closing, while a close is in flight', async () => {
  const session = await seedSession(db);
  await startCounting(db.register_sessions, session.id);
  const insert = db.closures.insert.bind(db.closures);
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const spy = vi.spyOn(db.closures, 'insert').mockImplementation((async (row: Parameters<typeof insert>[0]) => {
    await gate;
    return insert(row);
  }) as typeof insert);
  const hook: Hook = {};
  renderCounting(hook);
  await waitFor(() => expect(screen.getByTestId('count-slot')).toBeTruthy());
  const close = hook.current!.actions.closeSession({ counted: { cash: 10000 } });
  await waitFor(() => expect(spy).toHaveBeenCalled());
  await waitFor(() => expect(hook.current?.session?.status).toBe('closed'));
  expect(screen.getByTestId('count-slot')).toBeTruthy();
  expect(screen.queryByTestId('register-column-finish-close')).toBeNull();
  release();
  await act(() => close);
  await waitFor(() => expect(screen.getByTestId('open-register-card')).toBeTruthy());
});

it('shows Finish closing after a close fails', async () => {
  const session = await seedSession(db);
  await startCounting(db.register_sessions, session.id);
  vi.spyOn(db.closures, 'insert').mockRejectedValueOnce(new Error('Write failed'));
  const hook: Hook = {};
  renderCounting(hook);
  await waitFor(() => expect(screen.getByTestId('count-slot')).toBeTruthy());
  await act(async () => {
    await expect(hook.current!.actions.closeSession({ counted: { cash: 10000 } })).rejects.toThrow('Write failed');
  });
  await waitFor(() => expect(screen.getByTestId('register-column-finish-close')).toBeTruthy());
  expect(screen.queryByTestId('count-slot')).toBeNull();
  const button = screen.getByTestId('register-column-finish-close-button');
  expect(button.getAttribute('aria-disabled')).not.toBe('true');
  expect(button.id).toBe('register-column-finish-close-button');
});
