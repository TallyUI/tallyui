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
  const name = rest[0];
  const tail = rest.slice(1);
  const label = `${orderReference(order)}${separator}${rest.join(separator)}`;
  // v2's stilled cart header row (cart-header.tsx) uses px-2 and stays on one line.
  // Only the customer name shrinks and truncates. The heading's aria-label keeps the whole line
  // as its name. Only the reference is bold (#1954).
  // The View is accessible so VoiceOver on iOS reads it as one heading element.
  return <View className="border-b border-border px-2 py-2">
    <View className="min-h-11 justify-center">
      <View testID={testID} accessible role="heading" aria-level={2} aria-label={label} className="min-w-0 flex-row items-center">
        <Text className="shrink-0 text-base font-semibold text-foreground">{orderReference(order)}</Text>
        <Text className="shrink-0 text-base text-muted-foreground">{separator}</Text>
        <Text testID={`${testID}-customer`} numberOfLines={1} className="min-w-0 shrink text-base text-muted-foreground">{name}</Text>
        {tail.length > 0 ? <Text className="shrink-0 text-base text-muted-foreground">{`${separator}${tail.join(separator)}`}</Text> : null}
      </View>
    </View>
  </View>;
}
