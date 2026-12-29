import { minorUnitDigits, normalizeMoneyText, type MoneyFormat } from '@tallyui/core';
import { MAX_TENDER_MINOR } from '@tallyui/pos';

// The largest number a line's keypad or form writes. A barcode scanner types its digits and Enter into whatever is open, so
// a number over the limit is refused whole: dropping only the digits past it would write what is left.
export const MAX_QUANTITY = 999_999;
export const MAX_COUNT = 9_999_999;
export const NUMBER_TOO_LARGE = 'That number is too large. Nothing was changed.';
export const READ_AS_SCAN = 'This was read as a barcode scan, so the typed number was not used. If you typed it, enter it again.';
// The tender pane cannot always tell which digits came from the scan, so this does not say the number was not used.
export const READ_AS_SCAN_CHECK = 'This was read as a barcode scan. Check the number shown, and enter it again if it is wrong.';

/** `parsePrice`'s answer for `text`, or the refusal when it is over the limit: the largest tender, or ten times the stored
 * price for a currency with two decimals and large amounts. */
export function limitPrice(parsed: number | string, text: string, currency: string, storedMinor = 0, format?: MoneyFormat): number | string {
  const most = Math.max(MAX_TENDER_MINOR, storedMinor * 10);
  if (typeof parsed === 'number') return parsed > most ? NUMBER_TOO_LARGE : parsed;
  // parsePrice calls digits past the largest safe integer "Enter a number."
  const raw = normalizeMoneyText(text, format).trim().replace(',', '.');
  return /^\d+(\.\d+)?$/.test(raw) && Number(raw) * 10 ** minorUnitDigits(currency) > most ? NUMBER_TOO_LARGE : parsed;
}

/** Whether `message` refuses a typed number for its digits: too large, or more decimals than the currency has. */
export const refusesDigits = (message: string) => message === NUMBER_TOO_LARGE || /^Use at most \d+ decimal places\.$/.test(message);

/** Whether a register's cash amount (a count, a float, a paid in or out) is a scanned barcode: 12 or more digits before the
 * decimal separator, leading zeros included (UPC-A has 12, EAN-13 and GTIN-14 more). It counts digits, not value: a sum limit
 * could stop a currency with small units from closing, and one taken from the expected cash would tell it to a blind cashier. */
export const tooManyDigits = (text: string | undefined) => /^\d{12}/.test(text ?? '');
