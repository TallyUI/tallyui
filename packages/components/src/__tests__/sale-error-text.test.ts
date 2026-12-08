import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import * as pos from '@tallyui/pos';
import { CASH_NOT_PAYABLE, CASH_PICK_LIMIT, CASH_SETTLE_LIMIT, CASH_WAITS_FOR_PAYMENT, VOID_LATER_CASH_FIRST, reopenLegNotRefundable } from '@tallyui/pos';
import { saleErrorText } from '../sale/sale-error-text';
import { useT } from '../i18n';
import en from '../i18n/locales/en/components.json';

const t = ((key: string) => `T:${key}`) as never;
const catalogue = en as Record<string, string>;

describe('every refusal use-sale.ts exports has a catalogue key (ADR-102 points 3, 6, 7)', () => {
  const source = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '../../../pos/src/sale/use-sale.ts'), 'utf8');
  const exported = pos as unknown as Record<string, unknown>;
  // A refusal is a constant whose source value is a string literal or the leg refusal; numbers and loggers are not.
  const refusals = [...source.matchAll(/^export const ([A-Z][A-Z0-9_]*) = (?:['"]|reopenLegNotRefundable\()/gm)].map((match) => match[1]);

  it('finds every refusal in the source', () => {
    expect(refusals.length).toBeGreaterThanOrEqual(65);
  });

  it('maps each refusal to a catalogue key whose English is the refusal', () => {
    const failures = refusals.flatMap((name) => {
      const refusal = exported[name];
      if (typeof refusal !== 'string') return [`${name}: not exported from @tallyui/pos`];
      const shown = saleErrorText(t, refusal);
      if (shown === refusal || !shown.startsWith('T:')) return [`${name}: no key`];
      const key = shown.slice('T:'.length);
      if (!(key in catalogue)) return [`${name}: ${key} is not in components.json`];
      return catalogue[key] === refusal ? [] : [`${name}: ${key} English differs from the constant`];
    });
    expect(failures).toEqual([]);
  });

  it('maps the method-labelled leg refusal to its key with the method', () => {
    const withOptions = ((key: string, options?: object) => ({ key, options })) as never;
    expect(saleErrorText(withOptions, reopenLegNotRefundable('Visa'))).toEqual({
      key: 'pos_sale.reopen_leg_not_refundable_method',
      options: { method: 'Visa' },
    });
    const { result } = renderHook(() => useT());
    expect(saleErrorText(result.current, reopenLegNotRefundable('Visa'))).toBe(reopenLegNotRefundable('Visa'));
  });
});

describe('saleErrorText', () => {
  it('translates the cash waiting refusal through its matching English catalogue key', () => {
    expect(saleErrorText(t, CASH_WAITS_FOR_PAYMENT)).toBe('T:pos_checkout.cash_waits_for_payment');
    expect((en as Record<string, string>)['pos_checkout.cash_waits_for_payment']).toBe(CASH_WAITS_FOR_PAYMENT);
  });
  it('translates the cash payable refusal through its matching English catalogue key', () => {
    const english = (en as Record<string, string>)['pos_checkout.cash_not_payable_typed'];
    expect(english).toBeTypeOf('string');
    expect(english).toBe(CASH_NOT_PAYABLE);
    expect(saleErrorText(t, CASH_NOT_PAYABLE)).toBe('T:pos_checkout.cash_not_payable_typed');
  });
  it('translates the cash pick limit through its matching English catalogue key', () => {
    expect(saleErrorText(t, CASH_PICK_LIMIT)).toBe('T:pos_checkout.cash_pick_limit');
    expect((en as Record<string, string>)['pos_checkout.cash_pick_limit']).toBe(CASH_PICK_LIMIT);
  });
  it('translates the cash settle limit through its matching English catalogue key', () => {
    expect(saleErrorText(t, CASH_SETTLE_LIMIT)).toBe('T:pos_checkout.cash_settle_limit');
    expect((en as Record<string, string>)['pos_checkout.cash_settle_limit']).toBe(CASH_SETTLE_LIMIT);
  });
  it('translates the core void refusal through its catalogue key', () => {
    expect(saleErrorText(t, VOID_LATER_CASH_FIRST)).toBe('T:pos_checkout.void_later_cash_first');
  });
  it('shows any other sale error as given', () => {
    expect(saleErrorText(t, 'Something else.')).toBe('Something else.');
  });
  it('the catalogue English is the core string', () => {
    expect((en as Record<string, string>)['pos_checkout.void_later_cash_first']).toBe(VOID_LATER_CASH_FIRST);
  });
});
