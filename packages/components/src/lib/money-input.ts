import { minorUnitDigits, normalizeMoneyText, type MoneyFormat } from '@tallyui/core';

/** Minor units as input text: sign, no grouping, the currency's places, in the store's decimal separator ('.' without one). */
export function moneyInputText(minor: number, currency: string, format?: MoneyFormat): string {
  const digits = minorUnitDigits(currency);
  const text = String(Math.abs(minor)).padStart(digits + 1, '0');
  const separator = format?.decimalSeparator || '.';
  return (minor < 0 ? '-' : '') + (digits ? `${text.slice(0, -digits)}${separator}${text.slice(-digits)}` : text);
}

/** Typed text as canonical text for the pos helpers (unchanged without a format); undefined is refused text. */
export function readMoneyText(text: string, format?: MoneyFormat): string | undefined {
  if (!format) return text;
  const canonical = normalizeMoneyText(text, format);
  return /^-?\d+(\.\d+)?$/.test(canonical) ? canonical : undefined;
}

/** typed text as the keypad's buffer, from the amount the field reads; undefined when the field refuses it */
export function keypadBuffer(text: string, separator: string, format?: MoneyFormat): string | undefined {
  const escaped = separator.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  if (new RegExp(`^-?\\d*(${escaped}\\d*)?$`).test(text)) return text;
  if (!format) return undefined;
  const read = readMoneyText(text, format);
  if (read === undefined) return undefined;
  if (/[.,]\s*$/.test(text) && /^-?\d+$/.test(read)) return read + separator;
  return read.replace('.', () => separator);
}
