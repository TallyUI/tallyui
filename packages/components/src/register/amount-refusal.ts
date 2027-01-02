import { validAmount } from '@tallyui/pos';
import type { useT } from '../i18n';
import { tooManyDigits } from '../sale/entry-limits';

export type AmountRefusal = 'too_large' | 'places' | 'amount';

/** Why a register amount is refused: a scanned barcode, one behind an amount that already has its decimals, or text that is
 * no amount. `canonical` is what `readAmount` made of `text`. A blank field has no reason. */
export function amountRefusal(text: string, canonical: string | undefined, digits: number): AmountRefusal | undefined {
  if (!text.trim()) return undefined;
  if (tooManyDigits(canonical)) return 'too_large';
  const places = /^\d*\.(\d+)$/.exec(canonical ?? '')?.[1];
  if (places && places.length > digits) return 'places';
  return canonical === undefined || !validAmount(canonical, digits) ? 'amount' : undefined;
}

export function amountRefusalText(t: ReturnType<typeof useT>, refusal: AmountRefusal, digits: number): string {
  if (refusal === 'too_large') return t('tender.entry_too_large');
  if (refusal === 'amount') return t('movement_sheet.invalid_amount');
  return digits === 0 ? t('movement_sheet.invalid_whole') : t('movement_sheet.invalid_places', { digits });
}
