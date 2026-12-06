import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MoneyFormatProvider } from '@tallyui/core';
import { typeDecimal } from '../input/decimal-entry';
import { readMoneyText } from '../lib/money-input';
import { MovementSheet } from '../register/movement-sheet';
import { RegisterCount } from '../register/register-count';
import { createRegisterDb, RegisterHarness, seedSession, type RegisterDb } from './register-harness';

const DOT = { decimalSeparator: '.', thousandSeparator: ',' };
const COMMA = { decimalSeparator: ',', thousandSeparator: '.' };
const APOS = { decimalSeparator: '.', thousandSeparator: "'" };

describe('keypad after typed text', () => {
  it.each([
    ['K1', COMMA, '1.5', [['0', '1,50'], ['0', '1,50']], '1.50'],
    ['K2', DOT, '1,5', [['0', '1.50'], ['0', '1.50']], '1.50'],
    ['K3', COMMA, '1.500', [['0', '15000']], '15000'],
    ['K4', COMMA, '1.', [['5', '1,5']], '1.5'],
    ['K5', COMMA, '1.234,5', [['0', '1234,50'], ['0', '1234,50']], '1234.50'],
    ['K6', APOS, '1,5', [['0', '1,5'], ['decimal', '1,5']], undefined],
    ['K7', COMMA, '1.5', [['decimal', '1,5']], '1.5'],
    ['K8', COMMA, '1.500', [['backspace', '150']], '150'],
    ['K10', COMMA, '12,', [['5', '12,5'], ['5', '12,55'], ['5', '12,55']], '12.55'],
    ['K11', APOS, '1,', [['5', '1,']], undefined],
    ['K12', DOT, '1,', [['5', '1.5']], '1.5'],
    ['K13', DOT, '1,500', [['backspace', '150'], ['5', '1505']], '1505'],
    ['K14', DOT, '1,5000', [['backspace', '1.500']], '1.500'],
    ['K15', APOS, '1,5', [['backspace', '1,']], undefined],
    ['K16', COMMA, '1, ', [['5', '1,5']], '1.5'],
    ['K17', DOT, '1. ', [['5', '1.5']], '1.5'],
    ['K18', COMMA, '0,00', [['backspace', '0,0']], '0.0'],
  ] as const)('%s: keys continue from %j input %s', (_id, format, text, steps, read) => {
    let buffer: string = text;
    for (const [key, expected] of steps) {
      buffer = typeDecimal(buffer, key, 2, format.decimalSeparator, format);
      expect(buffer).toBe(expected);
    }
    expect(readMoneyText(buffer, format)).toBe(read);
  });

  it('K9: without a format, the keypad keeps the raw buffer', () => {
    expect(typeDecimal('1,5', '0', 2, '.')).toBe('1,50');
  });
});

describe('typed amounts and the register keypads', () => {
  let db: RegisterDb;
  beforeEach(async () => { db = await createRegisterDb(); });
  afterEach(async () => {
    cleanup();
    await db.remove();
  });

  it.each([
    ['C1', '1.5', ['0', '0'], '1,50', 150],
    ['C2', '0.00', ['5'], '5', 500],
  ] as const)('%s: the count submits the amount shown after typing %s', async (_id, value, keys, shown, cash) => {
    const session = await seedSession(db);
    await (await db.register_sessions.findOne(session.id).exec())?.incrementalPatch({ status: 'counting' });
    const closeSession = vi.fn();
    render(
      <MoneyFormatProvider format={COMMA}>
        <RegisterHarness db={db}>
          {(register) => register.session && (
            <RegisterCount currency="EUR" register={{ ...register, actions: { ...register.actions, closeSession } }} />
          )}
        </RegisterHarness>
      </MoneyFormatProvider>,
    );
    const field = await screen.findByTestId<HTMLInputElement>('count-amount');
    fireEvent.change(field, { target: { value } });
    for (const key of keys) fireEvent.click(screen.getByTestId(`count-key-${key}`));
    expect(field.value).toBe(shown);
    fireEvent.click(screen.getByTestId('count-close'));
    await waitFor(() => expect(closeSession).toHaveBeenCalledWith(expect.objectContaining({ counted: { cash } })));
  });

  it.each([
    ['C3', COMMA, '1.5', 'Put 1,50 € in'],
    ['C4', DOT, '1,5', 'Put 1.50 € in'],
  ] as const)('%s: the movement records the amount in the confirm label', async (_id, format, value, label) => {
    await seedSession(db);
    render(
      <MoneyFormatProvider locale="en" format={{ ...format, position: 'right_space', symbol: '€' }}>
        <RegisterHarness db={db}>
          {(register) => register.session && (
            <MovementSheet register={register} type="paid_in" currency="EUR" keypad onOpenChange={vi.fn()} />
          )}
        </RegisterHarness>
      </MoneyFormatProvider>,
    );
    fireEvent.change(await screen.findByTestId('movement-amount'), { target: { value } });
    const zero = screen.getByTestId('movement-keypad-key-0');
    fireEvent.click(zero);
    fireEvent.click(zero);
    fireEvent.change(screen.getByTestId('movement-reason'), { target: { value: 'Change' } });
    const confirm = screen.getByTestId('movement-confirm');
    expect(confirm.textContent).toBe(label);
    fireEvent.click(confirm);
    await waitFor(async () => expect((await db.cash_movements.find().exec())[0]?.amountMinor).toBe(150));
  });
});
