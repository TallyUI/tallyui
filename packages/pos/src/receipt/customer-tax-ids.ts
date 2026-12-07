import type { CustomerTaxId } from '@tallyui/core';
import { WCPOS_TAX_ID_LABELS } from '../receipt-template/wcpos/format';
import type { ReceiptData } from './types';

// The WCPOS label rule (wcpos/format.ts) without store i18n.
export function receiptCustomerTaxIds(ids: readonly CustomerTaxId[] | undefined): NonNullable<ReceiptData['header']['customerTaxIds']> | undefined {
  const resolved = [];
  for (const { type, value, country, label } of ids ?? []) {
    if (typeof type !== 'string' || !type || typeof value !== 'string' || !value) continue;
    resolved.push({ type, value, ...(country ? { country } : {}),
      label: label?.trim() ? label : Object.hasOwn(WCPOS_TAX_ID_LABELS, type) ? WCPOS_TAX_ID_LABELS[type] : 'Tax ID' });
  }
  return resolved.length ? resolved : undefined;
}
