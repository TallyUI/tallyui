import { minorUnitDigits, type SyncContext } from '@tallyui/core';
import { gql } from './replication/products';

// Vendure's DefaultMoneyStrategy stores 2 decimal places for every currency.
export const DEFAULT_VENDURE_MONEY_PRECISION = 2;

export function toIsoMinor(amount: number, precision: number, exponent: number): number {
  if (!Number.isSafeInteger(amount)) throw new RangeError('Money amount must be a safe integer');
  if (![precision, exponent].every((digits) => Number.isInteger(digits) && digits >= 0 && digits <= 8)) throw new RangeError('Money precision must be an integer from 0 to 8');
  if (precision === exponent) return amount;
  const factor = 10n ** BigInt(Math.abs(exponent - precision));
  const raw = BigInt(amount);
  const result = Number(exponent > precision ? raw * factor : (raw + BigInt(Math.sign(amount)) * (factor / 2n)) / factor);
  if (!Number.isSafeInteger(result)) throw new RangeError('Converted amount must be a safe integer');
  return result;
}
export function vendureIsoMinor(amount: number, precision: number, currency: string | undefined): number {
  return !currency || currency === 'XXX' ? amount : toIsoMinor(amount, precision, minorUnitDigits(currency));
}

export async function vendureMoneyPrecision(context: SyncContext): Promise<number> {
  const response = await gql(context, 'query { globalSettings { serverConfig { moneyStrategyPrecision } } }');
  const precision = response.data.globalSettings.serverConfig?.moneyStrategyPrecision ?? DEFAULT_VENDURE_MONEY_PRECISION;
  if (!Number.isInteger(precision) || precision < 0 || precision > 8) throw new Error('Vendure sent an unexpected moneyStrategyPrecision');
  return precision;
}

export class VendureMoneyPrecisionError extends Error {
  name = 'VendureMoneyPrecisionError';
  constructor(readonly stored: number, readonly live: number) {
    super(`This Vendure store now keeps money to ${live} decimal places instead of ${stored}. Sync is stopped so prices are not misread: sign in to the store again.`);
  }
}
export function checkVendureMoneyPrecision(stored: number, live: number): void {
  if (stored !== live) throw new VendureMoneyPrecisionError(stored, live);
}

export async function vendureChannelCurrency(context: SyncContext): Promise<string> {
  const response = await gql(context, 'query { activeChannel { defaultCurrencyCode } }');
  const code = response.data?.activeChannel?.defaultCurrencyCode;
  if (typeof code !== 'string' || !/^[A-Z]{3}$/.test(code)) throw new Error('Vendure sent an unexpected channel currency');
  return code;
}
export class VendureCurrencyPrecisionError extends Error {
  name = 'VendureCurrencyPrecisionError';
}
export function checkVendureCurrencyPrecision(currency: string, precision: number): void {
  const exponent = minorUnitDigits(currency);
  if (exponent > precision) throw new VendureCurrencyPrecisionError(`This store keeps ${currency} to ${precision} decimal places; ${currency} needs ${exponent}. Set the store's money precision to ${exponent}.`);
}
export class VendureChannelCurrencyError extends Error {
  name = 'VendureChannelCurrencyError';
  constructor(readonly stored: string, readonly live: string) {
    super(`This Vendure channel now uses ${live} instead of ${stored}. Sync is stopped so money is not misread: sign in to the store again.`);
  }
}
export function checkVendureChannelCurrency(stored: string, live: string): void {
  if (stored !== live) throw new VendureChannelCurrencyError(stored, live);
}
