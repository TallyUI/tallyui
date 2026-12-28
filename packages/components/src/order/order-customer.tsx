import { Text, View } from 'react-native';
import type { CustomerAddress, CustomerTaxId, StoreOrder } from '@tallyui/core';
import { cn } from '@tallyui/theme';
import { addressLines } from '../customer/address-lines';
import { addressName } from '../customer/address-name';
import { GuestGlyph } from '../customer/customer-dropdown';
import { useT } from '../i18n';
import { Avatar, avatarInitials } from '../ui';

export interface OrderCustomerProps {
  order: Pick<StoreOrder, 'customer' | 'customerNote' | 'billingAddress' | 'shippingAddress'>;
  className?: string;
}

const trimmed = (value?: string) => value?.trim() || undefined;

function hasAddress(address: CustomerAddress | undefined): address is CustomerAddress {
  return !!address && [address.firstName, address.lastName, address.company, address.address1, address.address2,
    address.city, address.postcode, address.country].some(trimmed);
}

function addressKey(address?: CustomerAddress) {
  return [address?.address1, address?.address2, address?.city, address?.state, address?.postcode, address?.country]
    .map((field) => trimmed(field)?.toLowerCase()).filter(Boolean).join('|');
}

function AddressBlock({ address, caption, testID }: { address: CustomerAddress; caption: string; testID: string }) {
  return <View testID={testID}>
    <Text className="text-sm font-semibold text-foreground">{caption}</Text>
    {addressLines(address, { showName: true }).map((line, index) => (
      <Text key={index} className="text-sm text-foreground">{line}</Text>
    ))}
  </View>;
}

function TaxIds({ ids }: { ids: CustomerTaxId[] }) {
  const t = useT();
  const labels: Record<string, string> = {
    ar_cuit: t('tax_id.label.ar_cuit'),
    au_abn: t('tax_id.label.au_abn'),
    br_cnpj: t('tax_id.label.br_cnpj'),
    br_cpf: t('tax_id.label.br_cpf'),
    ca_gst_hst: t('tax_id.label.ca_gst_hst'),
    es_nif: t('tax_id.label.es_nif'),
    eu_vat: t('tax_id.label.eu_vat'),
    gb_vat: t('tax_id.label.gb_vat'),
    in_gst: t('tax_id.label.in_gst'),
    it_cf: t('tax_id.label.it_cf'),
    it_piva: t('tax_id.label.it_piva'),
    other: t('tax_id.label.other'),
    sa_vat: t('tax_id.label.sa_vat'),
    us_ein: t('tax_id.label.us_ein'),
  };
  return <View testID="order-customer-tax-ids">
    <Text className="text-sm font-semibold text-foreground">{t('tax_id.section_label')}</Text>
    {ids.map(({ type, value, label }, index) => (
      <View key={index} testID={`order-customer-tax-id-${index}`} className="flex-row flex-wrap gap-x-2">
        <Text className="text-sm text-muted-foreground">{trimmed(label) ?? (Object.hasOwn(labels, type) ? labels[type] : labels.other)}</Text>
        <Text className="text-sm text-foreground">{value.trim()}</Text>
      </View>
    ))}
  </View>;
}

export function OrderCustomer({ order, className }: OrderCustomerProps) {
  const t = useT();
  const { customer, billingAddress: billing, shippingAddress: shipping } = order;
  const person = addressName(billing) || addressName(shipping) || trimmed(customer?.name);
  const id = trimmed(customer?.id);
  const email = trimmed(billing?.email) ?? trimmed(customer?.email);
  const name = person ?? trimmed(customer?.email) ?? email ?? (id ? t('store_order_columns.customer_id', { id }) : t('common.guest'));
  const phone = trimmed(billing?.phone) ?? trimmed(customer?.phone);
  const note = trimmed(order.customerNote);
  const showBilling = hasAddress(billing);
  const showShipping = hasAddress(shipping) && addressKey(shipping) !== addressKey(billing);
  const taxIds = customer?.taxIds?.filter(({ value }) => trimmed(value)) ?? [];

  return <View testID="order-customer" className={cn('gap-3', className)}>
    <Text className="text-base font-semibold text-foreground">{t('common.customer')}</Text>
    <View className="flex-row items-center gap-3">
      <View aria-hidden>
        {person ? <Avatar tone="primary" size="md" fallback={avatarInitials(person)} /> : <GuestGlyph size="md" />}
      </View>
      <View className="min-w-0 flex-1">
        <Text testID="order-customer-name" className="text-base font-semibold text-foreground">{name}</Text>
        {email && email !== name ? <Text testID="order-customer-email" className="text-sm text-muted-foreground">{email}</Text> : null}
        {phone ? <Text testID="order-customer-phone" className="text-sm text-muted-foreground">{phone}</Text> : null}
      </View>
    </View>
    {note ? <View testID="order-customer-note" className="border-l-4 border-primary bg-muted p-3">
      <Text className="text-sm font-bold text-foreground">{t('common.customer_note')}</Text>
      <Text className="text-sm text-foreground">{note}</Text>
    </View> : null}
    {showBilling || showShipping || taxIds.length ? <View testID="order-customer-details" className="gap-3">
      {showBilling ? <AddressBlock address={billing} caption={t('common.billing_address')} testID="order-customer-billing" /> : null}
      {showShipping ? <AddressBlock address={shipping} caption={t('common.shipping_address')} testID="order-customer-shipping" /> : null}
      {taxIds.length ? <TaxIds ids={taxIds} /> : null}
    </View> : null}
  </View>;
}
