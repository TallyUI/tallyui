import type { JSX } from 'react';
import { Text } from 'react-native';
import { orderReference } from './order-reference';

export interface CheckoutTitleProps {
  order: { id: string; serverRefs?: { displayId?: string }; customer: { name: string } | null; createdAt: string };
  /** Formatting locale; defaults to the device's. */
  locale?: string;
  /** 12- or 24-hour clock; defaults to the locale's. */
  hour12?: boolean;
  /** The moment "Today" is judged against; defaults to now. Injected so tests need no clock. */
  now?: Date;
  testID?: string;
}

// WCPOS v2's checkout-column.tsx title (PARITY.md:910); no skeleton because the sale is in memory.
export function CheckoutTitle({ order, locale, hour12, now = new Date(), testID = 'checkout-title' }: CheckoutTitleProps): JSX.Element {
  const created = new Date(order.createdAt);
  const parts = [orderReference(order), order.customer?.name || 'Guest'];
  if (!Number.isNaN(created.getTime())) {
    parts.push(created.toDateString() === now.toDateString() ? 'Today' : created.toLocaleDateString(locale, { day: 'numeric', month: 'short' }));
    parts.push(created.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit', hour12 }));
  }
  return <Text testID={testID} role="heading" aria-level={2} className="px-3 py-2 text-sm font-semibold text-foreground">
    {parts.join(' · ')}
  </Text>;
}
