import type { JSX } from 'react';
import { Text, View } from 'react-native';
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

// WCPOS v2's cart-header.tsx format uses the billing name, then shipping, for a customer's sale too.
// Like the customer chip, we then try the customer's own name, then billing email, then Guest.
export function CheckoutTitle({ order, locale, hour12, now = new Date(), testID = 'checkout-title' }: CheckoutTitleProps): JSX.Element {
  const t = useT();
  const appLocale = useIntlLocale();
  const created = new Date(order.createdAt);
  const { billing, shipping } = order.addresses ?? { billing: order.customer?.billing, shipping: order.customer?.shipping };
  const rest = [addressName(billing) || addressName(shipping) || order.customer?.name || billing?.email?.trim() || t('common.guest')];
  if (!Number.isNaN(created.getTime())) {
    rest.push(created.toDateString() === now.toDateString() ? t('pos_checkout.today') : created.toLocaleDateString(locale ?? appLocale, { day: 'numeric', month: 'short' }));
    rest.push(created.toLocaleTimeString(locale ?? appLocale, { hour: '2-digit', minute: '2-digit', hour12 }));
  }
  const separator = t('common.detail_separator');
  // v2's stilled cart header: a ruled row, py-2 around a 44 px line; the reference semibold in the
  // foreground, the rest muted, all at body size (#1954 kept: only the reference is bold).
  return <View className="border-b border-border px-3 py-2">
    <View className="min-h-11 justify-center">
      <Text testID={testID} role="heading" aria-level={2} className="text-base text-muted-foreground">
        <Text className="font-semibold text-foreground">{orderReference(order)}</Text>
        {`${separator}${rest.join(separator)}`}
      </Text>
    </View>
  </View>;
}
