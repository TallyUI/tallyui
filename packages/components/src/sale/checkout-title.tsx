import type { JSX } from 'react';
import { Text } from 'react-native';
import type { AddressEditorValue } from '../customer/address-editor';
import { addressName } from '../customer/address-name';
import { useIntlLocale, useT } from '../i18n';
import { orderReference } from './order-reference';

export interface CheckoutTitleProps {
  order: {
    id: string;
    serverRefs?: { displayId?: string };
    customer: { name: string; billing?: AddressEditorValue['billing']; shipping?: AddressEditorValue['shipping'] } | null;
    addresses?: { billing?: AddressEditorValue['billing']; shipping?: AddressEditorValue['shipping'] };
    createdAt: string;
  };
  /** Formatting locale; defaults to the app's language (useIntlLocale). */
  locale?: string;
  /** 12- or 24-hour clock; defaults to the locale's. */
  hour12?: boolean;
  /** The moment "Today" is judged against; defaults to now. Injected so tests need no clock. */
  now?: Date;
  testID?: string;
}

// WCPOS v2's checkout-column.tsx title (PARITY.md:910) uses cart-header.tsx's format({ billing, shipping, id }).
export function CheckoutTitle({ order, locale, hour12, now = new Date(), testID = 'checkout-title' }: CheckoutTitleProps): JSX.Element {
  const t = useT();
  const appLocale = useIntlLocale();
  const created = new Date(order.createdAt);
  const { billing, shipping } = order.addresses ?? { billing: order.customer?.billing, shipping: order.customer?.shipping };
  const rest = [order.customer?.name || addressName(billing) || addressName(shipping) || billing?.email?.trim() || t('common.guest')];
  if (!Number.isNaN(created.getTime())) {
    rest.push(created.toDateString() === now.toDateString() ? t('pos_checkout.today') : created.toLocaleDateString(locale ?? appLocale, { day: 'numeric', month: 'short' }));
    rest.push(created.toLocaleTimeString(locale ?? appLocale, { hour: '2-digit', minute: '2-digit', hour12 }));
  }
  const separator = t('common.detail_separator');
  // Only the reference is bold, as in v2's title (#1954); the rest is normal weight.
  return <Text testID={testID} role="heading" aria-level={2} className="px-3 py-2 text-sm text-foreground">
    <Text className="font-semibold">{orderReference(order)}</Text>
    {`${separator}${rest.join(separator)}`}
  </Text>;
}
