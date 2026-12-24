import type { useT } from '../i18n';
import { tooManyDigits } from '../sale/entry-limits';

export type AmountRefusal = 'too_large' | 'places';

/** Why a register amount's digits are refused: a scanned barcode, or one behind an amount that already has its decimals.
 * Other text the field refuses has no reason here. */
export function amountRefusal(canonical: string | undefined, digits: number): AmountRefusal | undefined {
  if (tooManyDigits(canonical)) return 'too_large';
  const places = /^\d*\.(\d+)$/.exec(canonical ?? '')?.[1];
  return places && places.length > digits ? 'places' : undefined;
}

export function amountRefusalText(t: ReturnType<typeof useT>, refusal: AmountRefusal, digits: number): string {
  if (refusal === 'too_large') return t('tender.entry_too_large');
  return digits === 0 ? t('movement_sheet.invalid_whole') : t('movement_sheet.invalid_places', { digits });
}
