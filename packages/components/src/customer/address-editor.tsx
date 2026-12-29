/** An order's billing and shipping as WCPOS v2's address rows (`components/customer/address-rows.tsx:100-140`, MIT, WCPOS):
 * an add button until the address is present, then a row with a summary, Edit and Remove, the parts opening beneath it. */
import { useId, useState, type JSX, type ReactElement } from 'react';
import { View } from 'react-native';
import type { CustomerAddress } from '@tallyui/core';
import { cn } from '@tallyui/theme';
import { useT } from '../i18n';
import { reasonDisabledProps } from '../lib/reason-disabled';
import { Button } from '../ui/button';
import { Text } from '../ui/text';
import { Tooltip, TooltipContent, TooltipTrigger } from '../ui/tooltip';
import { AddressFields, ShippingAddressFields, type AddressFieldsProps } from './address-fields';

export interface AddressEditorValue { billing?: CustomerAddress; shipping?: CustomerAddress }

export interface AddressEditorProps {
  value: AddressEditorValue;
  onChange: (next: AddressEditorValue) => void;
  countries?: AddressFieldsProps['countries'];
  statesFor?: AddressFieldsProps['statesFor'];
  /** The store's country: a new address starts with it (v2 address-rows.tsx:115-119). */
  defaultCountry?: string;
  /** `false` leaves the Email input out of the billing address, for a store whose billing address holds no email of its own.
   * An email already there is kept. Default true. */
  billingEmail?: boolean;
  /** Prefix for every testID. Default 'address-editor'. */
  testID?: string;
  /** Why the cashier cannot add or edit an address now (a host-derived refusal, e.g. ADDRESS_ZONE_UNKNOWN).
   * Blocks Add and Edit, never Remove: clearing stays reachable. Shown as tooltip and accessibility hint. */
  disabledReason?: string;
}

/** Keep Add and Edit focusable for their reason tooltip while withholding the action. */
const gate = (reason: string | undefined, hintId: string | undefined) =>
  reason ? reasonDisabledProps(reason, hintId) : {};
const withTip = (reason: string | undefined, control: ReactElement) => reason
  ? <Tooltip><TooltipTrigger asChild>{control}</TooltipTrigger><TooltipContent><Text>{reason}</Text></TooltipContent></Tooltip> : control;

const SUMMARY_PARTS = ['address1', 'address2', 'city', 'state', 'postcode', 'country'] as const;

/** The set address parts joined with ", "; with none, the name, else the company, else ''. */
function summary(address: CustomerAddress): string {
  const parts = SUMMARY_PARTS.map((part) => address[part]).filter(Boolean);
  if (parts.length) return parts.join(', ');
  return [address.firstName, address.lastName].filter(Boolean).join(' ') || address.company || '';
}

function AddressRow({ id, heading, address, open, onEdit, onRemove, disabledReason, hintId }: {
  id: string;
  heading: string;
  address: CustomerAddress;
  open: boolean;
  onEdit: () => void;
  onRemove: () => void;
  /** Blocks Edit only; Remove is never blocked. */
  disabledReason?: string;
  hintId?: string;
}) {
  const t = useT();
  const text = summary(address);
  const verb = (name: string, copy: string, onPress: () => void, expanded?: boolean, reason?: string) => withTip(reason, <Button variant="link" size="sm"
    testID={`${id}-${name}`} onPress={reason ? undefined : onPress} aria-expanded={expanded} {...gate(reason, hintId)}
    className={cn('h-11 px-2', reason && 'opacity-50 web:hover:no-underline')}><Text>{copy}</Text></Button>);
  return <View className="gap-1">
    <Text className="text-sm font-medium text-foreground">{heading}</Text>
    <View className="flex-row items-center gap-1">
      <Text testID={`${id}-summary`} numberOfLines={1} className={`flex-1 text-sm ${text ? 'text-foreground' : 'text-muted-foreground'}`}>{text}</Text>
      {verb('edit', t('common.edit'), onEdit, open, disabledReason)}
      {verb('remove', t('common.remove'), onRemove)}
    </View>
  </View>;
}

/** A controlled editor for an order's billing and shipping. No dialog: the app places it in its own. */
export function AddressEditor({ value, onChange, countries, statesFor, defaultCountry, billingEmail = true, testID = 'address-editor', disabledReason }: AddressEditorProps): JSX.Element {
  const t = useT();
  const hintId = useId();
  const reason = disabledReason || undefined;
  const locked = !!reason;
  const [open, setOpen] = useState({ billing: false, shipping: false });
  const { billing, shipping } = value;
  const toggle = (name: 'billing' | 'shipping') => () => setOpen((current) => ({ ...current, [name]: !current[name] }));
  const add = (name: 'billing' | 'shipping', label: string) => withTip(reason, <Button variant="link" size="sm" testID={`${testID}-${name}-add`}
    onPress={reason ? undefined : () => { onChange({ ...value, [name]: defaultCountry ? { country: defaultCountry } : {} }); setOpen((current) => ({ ...current, [name]: true })); }}
    {...gate(reason, hintId)} className={cn('h-11 self-start px-0', reason && 'opacity-50 web:hover:no-underline')}><Text>{t('common.add_value', { label })}</Text></Button>);
  const remove = (name: 'billing' | 'shipping') => () => {
    onChange({ ...value, [name]: undefined });
    setOpen((current) => ({ ...current, [name]: false }));
  };

  return <View className="gap-4">
    {billing ? <View className="gap-3">
      <AddressRow id={`${testID}-billing`} heading={t('common.billing_address')} address={billing} open={open.billing}
        onEdit={toggle('billing')} onRemove={remove('billing')} disabledReason={reason} hintId={hintId} />
      {open.billing && <AddressFields value={billing} showEmail={billingEmail} onChange={(next) => onChange({ ...value, billing: next })}
        countries={countries} statesFor={statesFor} testID={`${testID}-billing`} disabled={locked} />}
    </View> : add('billing', t('common.billing_address'))}
    {/* Not re-keyed: ShippingAddressFields reads its link once, at mount (address-fields.tsx). */}
    {billing ? <ShippingAddressFields billing={billing} value={shipping} onChange={(next) => onChange({ ...value, shipping: next })}
      countries={countries} statesFor={statesFor} testID={`${testID}-shipping`} disabled={locked} />
      : shipping ? <View className="gap-3">
        <AddressRow id={`${testID}-shipping`} heading={t('common.shipping_address')} address={shipping} open={open.shipping}
          onEdit={toggle('shipping')} onRemove={remove('shipping')} disabledReason={reason} hintId={hintId} />
        {open.shipping && <AddressFields value={shipping} onChange={(next) => onChange({ ...value, shipping: next })}
          countries={countries} statesFor={statesFor} testID={`${testID}-shipping`} disabled={locked} />}
      </View> : add('shipping', t('common.shipping_address'))}
    {/* RN-web drops accessibilityHint; aria-describedby carries it on web. */}
    {reason ? <Text id={hintId} className="hidden">{reason}</Text> : null}
  </View>;
}
