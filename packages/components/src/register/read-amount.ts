import type { MoneyFormat } from '@tallyui/core';
import { normalizeAmount } from '@tallyui/pos';
import { readMoneyText } from '../lib/money-input';

const namesSeparator = (format?: MoneyFormat) => !!(format?.decimalSeparator || format?.thousandSeparator);

/** A register amount's typed text as canonical text; undefined when it cannot be read. Without a separator in the format,
 * a comma with one or two digits behind it is the decimal comma, as in the movement sheet. */
export function readAmount(text: string, format?: MoneyFormat): string | undefined {
  if (namesSeparator(format)) return readMoneyText(text, format);
  // normalizeAmount('.') is '0': a lone point must not count as 0.00.
  return /\d/.test(text) ? normalizeAmount(text) : undefined;
}

/** The text a keypad press continues from: a decimal comma read without a format becomes the keypad's point.
 * Any other text stays as typed: '100.' without its point would take the next digit as 1005. */
export function keypadText(text: string, format?: MoneyFormat): string {
  if (namesSeparator(format) || !text.includes(',')) return text;
  const read = normalizeAmount(text);
  return read.includes(',') ? text : read;
}
