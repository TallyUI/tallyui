import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Platform } from 'react-native';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PortalHost } from '@tallyui/primitives';
import { ignoreHeldEnterProps } from '../lib/held-enter';
import { RefundForm } from '../order/refund-form';
import { MovementSheet } from '../register/movement-sheet';
import { OpenRegisterCard } from '../register/open-register-card';
import { quantityBox } from './refund-quantity';
import { createRegisterDb, RegisterHarness, seedHeldCash, seedSession, type RegisterDb } from './register-harness';

let now = 0;
vi.mock('../lib/clock', () => ({ monotonicNow: () => now }));
beforeEach(() => { now = 0; });

// jsdom omits the browser's default click on Enter keydown.
function press(el: HTMLElement, key: string, repeat = false) {
  const go = fireEvent.keyDown(el, { key, repeat });
  if (go && key === 'Enter') fireEvent.click(el);
  return go;
}

describe('opening the register', () => {
  let db: RegisterDb;
  const openSession = vi.fn();
  const onOpened = vi.fn();
  const button = () => screen.getByTestId('open-register-button');

  beforeEach(async () => {
    openSession.mockClear();
    onOpened.mockClear();
    db = await createRegisterDb();
    await seedHeldCash(db, 'first', 600);
    render(
      <RegisterHarness db={db}>
        {(register) => (
          <OpenRegisterCard
            register={{ ...register, actions: { ...register.actions, openSession: (input) => {
              openSession(input);
              return register.actions.openSession(input);
            } } }}
            currency="EUR" onOpened={onOpened} />
        )}
      </RegisterHarness>,
    );
    await screen.findByTestId('open-register-held-cash');
    fireEvent.change(screen.getByTestId('open-register-amount'), { target: { value: '5.00' } });
  });
  afterEach(async () => {
    cleanup();
    await db.remove();
  });

  it('H1 and H2 ignore held Enter after the refusal and open once on fresh Enter', async () => {
    expect(press(button(), 'Enter')).toBe(true);
    await screen.findByText('Open €1.00 short');
    // The label is drawn before react-native-web takes the button's new press handler (a passive effect): settle it first.
    await act(async () => {});
    expect(openSession).toHaveBeenCalledTimes(1);
    now = 500;
    expect(press(button(), 'Enter', true)).toBe(false);
    expect(openSession).toHaveBeenCalledTimes(1);
    expect(onOpened).not.toHaveBeenCalled();
    expect(await db.register_sessions.count().exec()).toBe(0);

    expect(press(button(), 'Enter')).toBe(true);
    await waitFor(() => expect(onOpened).toHaveBeenCalledWith(0));
    expect(onOpened).toHaveBeenCalledTimes(1);
    expect(openSession).toHaveBeenCalledTimes(2);
    expect(await db.register_sessions.count().exec()).toBe(1);
  });

  it('H3 ignores held Enter before a refusal', async () => {
    expect(button().textContent).toBe('Open register');
    expect(press(button(), 'Enter', true)).toBe(false);
    expect(openSession).not.toHaveBeenCalled();
    expect(await db.register_sessions.count().exec()).toBe(0);
  });

  it('H6 leaves repeated Tab, Escape and Space alone on Open register', () => {
    for (const key of ['Tab', 'Escape', ' ']) {
      expect(press(button(), key, true)).toBe(true);
    }
    expect(openSession).not.toHaveBeenCalled();
  });
});

describe('confirming a refund', () => {
  const onConfirm = vi.fn();
  beforeEach(() => {
    onConfirm.mockClear();
    render(<PortalHost />);
    render(
      <RefundForm
        lines={[{ id: 'line-b', name: 'Mug', quantity: 1, totalMinor: 500, taxMinor: 100 }]}
        refunds={[]} currency="EUR" orderReference="1042" orderTotalMinor={600} refundedMinor={0}
        onConfirm={onConfirm} onCancel={vi.fn()} />
    );
    expect(press(quantityBox('line-b'), 'Enter')).toBe(true);
    expect(press(screen.getByTestId('count-popover-step-up'), 'Enter')).toBe(true);
    expect(press(screen.getByTestId('count-popover-done'), 'Enter')).toBe(true);
    fireEvent.change(screen.getByTestId('refund-reason'), { target: { value: 'Damaged' } });
    expect(press(screen.getByTestId('refund-submit'), 'Enter')).toBe(true);
    now = 500;
  });
  afterEach(cleanup);

  it('H4 and H5 ignore held Enter after 500 ms and refund once on fresh Enter', async () => {
    const button = screen.getByTestId('refund-confirm');
    expect(press(button, 'Enter', true)).toBe(false);
    expect(onConfirm).not.toHaveBeenCalled();

    await act(async () => { expect(press(button, 'Enter')).toBe(true); });
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it('H6 leaves repeated Space and Escape alone on Confirm', () => {
    const button = screen.getByTestId('refund-confirm');
    expect(press(button, ' ', true)).toBe(true);
    expect(press(button, 'Escape', true)).toBe(true);
    expect(onConfirm).not.toHaveBeenCalled();
  });
});

describe('recording a cash movement', () => {
  let db: RegisterDb;
  const recordMovement = vi.fn();
  const onDone = vi.fn();
  const button = () => screen.getByTestId('movement-confirm');
  const armed = () => screen.queryByTestId('movement-overdraw-armed');
  const movements = () => db.cash_movements.find().exec();

  const payOut = async (amount: string) => {
    render(
      <RegisterHarness db={db}>
        {(register) => register.session && (
          <MovementSheet inline type="paid_out" currency="EUR" onDone={onDone} onOpenChange={vi.fn()}
            register={{ ...register, actions: { ...register.actions, recordMovement: (input) => {
              recordMovement(input);
              return register.actions.recordMovement(input);
            } } }} />
        )}
      </RegisterHarness>,
    );
    fireEvent.change(await screen.findByTestId('movement-amount'), { target: { value: amount } });
    fireEvent.change(screen.getByTestId('movement-reason'), { target: { value: 'Bank' } });
  };
  const expectRecordedOnce = async (amountMinor: number) => {
    await waitFor(() => expect(onDone).toHaveBeenCalledWith(expect.any(String), 'paid_out', amountMinor));
    expect(recordMovement).toHaveBeenCalledTimes(1);
    expect((await movements()).map((row) => row.amountMinor)).toEqual([amountMinor]);
  };

  beforeEach(async () => {
    recordMovement.mockClear();
    onDone.mockClear();
    db = await createRegisterDb();
    await seedSession(db, 50000);
  });
  afterEach(async () => {
    cleanup();
    await db.remove();
  });

  it('M1, M2 and M3 arm on Enter, ignore held Enter and record once on fresh Enter', async () => {
    await payOut('800');
    expect(armed()).toBeNull();
    expect(press(button(), 'Enter')).toBe(true);
    expect(armed()).not.toBeNull();
    expect(recordMovement).not.toHaveBeenCalled();

    expect(press(button(), 'Enter', true)).toBe(false);
    expect(recordMovement).not.toHaveBeenCalled();
    expect(armed()).not.toBeNull();
    expect(await movements()).toHaveLength(0);

    expect(press(button(), 'Enter')).toBe(true);
    await expectRecordedOnce(80000);
  });

  it('M4 and M5 ignore held Enter without an overdraw and record once on fresh Enter', async () => {
    await payOut('100');
    expect(press(button(), 'Enter', true)).toBe(false);
    expect(recordMovement).not.toHaveBeenCalled();
    expect(await movements()).toHaveLength(0);

    expect(press(button(), 'Enter')).toBe(true);
    await expectRecordedOnce(10000);
  });

  it('M6 leaves repeated Space and Escape alone on the movement button', async () => {
    await payOut('100');
    expect(press(button(), ' ', true)).toBe(true);
    expect(press(button(), 'Escape', true)).toBe(true);
    expect(recordMovement).not.toHaveBeenCalled();
  });
});

it('H7 returns no props off the web', () => {
  const original = Platform.OS;
  try {
    Platform.OS = 'ios';
    expect(ignoreHeldEnterProps()).toStrictEqual({});
  } finally {
    Platform.OS = original;
  }
});
