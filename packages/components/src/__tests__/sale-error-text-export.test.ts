import { describe, expect, it } from 'vitest';
import { CASH_NOT_PAYABLE } from '@tallyui/pos';
import { saleErrorText } from '../index';
import { saleErrorText as fromModule } from '../sale/sale-error-text';

const t = ((key: string, options?: Record<string, unknown>) => options ? `T:${key}:${JSON.stringify(options)}` : `T:${key}`) as never;

describe('saleErrorText package root export', () => {
  it('E1 translates the cash refusal', () => {
    expect(saleErrorText(t, CASH_NOT_PAYABLE)).toBe('T:pos_checkout.cash_not_payable_typed');
  });

  it('E2 translates the decimal-places limit with the digit count', () => {
    expect(saleErrorText(t, 'Use at most 2 decimal places.')).toBe('T:pos_cart.max_decimals:{"digits":2}');
  });

  it('E3 returns the store message unchanged', () => {
    expect(saleErrorText(t, 'The store said no.')).toBe('The store said no.');
  });

  it('E4 exports the same function as the module', () => {
    expect(saleErrorText).toBe(fromModule);
  });
});
