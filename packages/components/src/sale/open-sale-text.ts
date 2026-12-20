import { useEffect, useState } from 'react';
import type { useFormatMoney } from '@tallyui/core';
import { isPartlyPaid, type OpenSale } from '@tallyui/pos';
import type { useT } from '../i18n';

export const AGE_TICK_MS = 60_000; // Ages tick once a minute (v2).
export const STALE_AFTER_MS = 60 * 60_000; // A sale parked for an hour is one somebody forgot (v2).

export function useNowMs(intervalMs: number): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(timer);
  }, [intervalMs]);
  return now;
}

export function saleName(sale: Pick<OpenSale, 'billingName' | 'customerName'>): string | undefined {
  return sale.billingName || sale.customerName || undefined;
}

/** v2 cart/tab-who.ts reads the billing name first, for a customer's sale too. Then we use the customer name, then the cart contents. */
export function who(sale: OpenSale, t: ReturnType<typeof useT>): string {
  const name = saleName(sale);
  if (name) return name;
  if (sale.itemCount === 0) return t('common.guest');
  const items = sale.itemCount === 1 && sale.firstItem ? sale.firstItem : t('pos_cart.items_count', { count: sale.itemCount });
  return t('pos_cart.guest_with', { what: items });
}

export function saleStatus(sale: OpenSale, t: ReturnType<typeof useT>, formatMoney: ReturnType<typeof useFormatMoney>, currency: string): {
  label: string; tone: 'warning' | 'info' | 'ok';
} | null {
  const awaiting = sale.awaitingStore === true;
  if (!awaiting && sale.atReceipt === true) return { label: t('pos_checkout.chip_paid_receipt'), tone: 'ok' };
  if (!awaiting && !isPartlyPaid(sale)) return null;
  const label = awaiting && sale.balanceDueMinor <= 0 ? t('pos_checkout.chip_paid_awaiting_store')
    : t(awaiting ? 'pos_checkout.chip_awaiting_store_due' : 'pos_checkout.chip_partly_paid', { due: formatMoney({ amount: sale.balanceDueMinor, currency }) });
  return { label, tone: awaiting ? 'warning' : 'info' };
}
