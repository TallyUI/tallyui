// Port of WCPOS v2 (monorepo main) packages/components/src/lib/decimal-entry.ts and keypad/index.tsx's decimalRow; MIT, WCPOS.
import type { MoneyFormat } from '@tallyui/core';
import type { TFunction } from 'i18next';
import { keypadBuffer } from '../lib/money-input';
import { BackspaceIcon } from '../ui/icon/backspace-icon';
import { DIGIT_ROWS, type KeypadKey } from './keypad';

/** v2's typeDecimal: `separator` once and only with places, a digit past the places refused, a lone 0 replaced; with a format, continue from the amount the field reads. */
export function typeDecimal(buffer: string, key: string, places: number, separator = '.', format?: MoneyFormat): string {
  if (format) {
    const canonical = keypadBuffer(buffer, separator, format);
    if (canonical === undefined) return key === 'backspace' ? buffer.slice(0, -1) : buffer;
    buffer = canonical;
  }
  if (key === 'backspace') return buffer.slice(0, -1);
  if (key === 'decimal') return places > 0 && !buffer.includes(separator) ? `${buffer || '0'}${separator}` : buffer;
  if (!/^[0-9]$/.test(key)) return buffer;
  const point = buffer.indexOf(separator);
  if (point >= 0) return buffer.length - point > places ? buffer : buffer + key;
  return buffer === '0' ? key : buffer + key;
}

/** `DIGIT_ROWS` and the last row: the decimal key (`separator`), 0 and backspace with places; a wide 0 and backspace without. `t` supplies the decimal and backspace keys' names. */
export function decimalRows(t: TFunction, places: number, separator = '.'): KeypadKey[][] {
  const backspace = { name: 'backspace', label: t('common.backspace'), icon: BackspaceIcon };
  return [...DIGIT_ROWS, places
    ? [{ name: 'decimal', label: t('common.decimal_point'), text: separator }, { name: '0', label: '0' }, backspace]
    : [{ name: '0', label: '0', span: 2 }, backspace]];
}
