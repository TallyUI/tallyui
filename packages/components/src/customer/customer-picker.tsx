import { useEffect, useRef, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { FontTextInput } from '../ui/input/font-text-input';
import { customerTraits, CustomerServiceError, ConnectorUnauthorizedError, type Customer, type CustomerInput } from '@tallyui/core';
import { cn } from '@tallyui/theme';
import { Avatar, avatarInitials } from '../ui';
import { CustomerSelect } from './customer-select';
import { useCustomerPages } from './use-customer-pages';
import { GuestGlyph } from './customer-dropdown';
import { CustomerForm, type CustomerFormValues } from './customer-form';
import { spacePressProps } from '../lib/space-press';
import type { TFunction } from 'i18next';
import { useT } from '../i18n';

export interface CustomerPickerProps {
  /** The connector's searchCustomers, bound to its context by the app. `page` (1-based) asks for the next `CUSTOMER_PAGE_SIZE` when the cashier reaches the end of the list; absent means the first page. */
  search: (query: string, page?: number) => Promise<Customer[]>;
  /** The customers to list for an empty query, as CustomerDropdown's `browse`: called at mount and whenever a typed query is cleared (including by a pick from a search), while online. `page` (1-based) asks for the next CUSTOMER_PAGE_SIZE at the end of the list; absent means the first page. Absent: an empty query lists nothing. */
  browse?: (page?: number) => Promise<Customer[]>;
  /** The connector's createCustomer, bound; absent hides "New customer". */
  create?: (input: CustomerInput) => Promise<Customer>;
  selected: Customer | null;
  onSelect: (customer: Customer | null) => void;
  /** Called for errors the picker can't explain to the cashier, including `ConnectorUnauthorizedError`: sign in again only when its `code` is `'unauthorized'` (401). `'forbidden'` (403) means signed in but not allowed; never sign out for it. */
  onError?: (error: unknown) => void;
  /** false disables search and create (online only in v1). */
  online: boolean;
  /** Debounce before a search, ms. */
  debounceMs?: number;
  className?: string;
  /** testID of the search field, for e2e tests. Default `customer-picker-search`. */
  testID?: string;
  /** Draws v2's initials avatar on each result row (the selected customer's card above stays without one). Default `false`. */
  showAvatar?: boolean;
  /** Draws a Guest row above the results, as v2's `withGuest`; pressing it calls `onSelect(null)`. Default `false`. */
  withGuest?: boolean;
}

/** `@tallyui/core/server`'s `payloadBoundErrors` bound on `customer.email`, in UTF-16 code units. */
const EMAIL_MAX = 254;
/** A simple shape, not RFC 5322: one `@`, a non-empty local part, a domain with text either side of a dot, no whitespace or NUL. */
const EMAIL_SHAPE = /^[^\s@\u0000]+@[^\s@\u0000]+\.[^\s@\u0000]+$/u;

/** The cashier's text, read from the `customers.invalid_email` catalogue key, for an email the store's shape check would refuse, else undefined (CustomerPicker's and CustomerEditor's). */
export function customerEmailError(email: string, t: TFunction): string | undefined {
  return email.length > EMAIL_MAX || !EMAIL_SHAPE.test(email) ? t('customers.invalid_email', { max: EMAIL_MAX }) : undefined;
}

/** The cashier's text for a customer search or create error, read from the `customers.error_*` catalogue keys; an `invalid` error keeps the store's own reason (CustomerPicker's, CustomerEditor's and CustomerDropdown's). */
export function customerErrorText(error: unknown, t: TFunction): string {
  if (error instanceof CustomerServiceError) {
    return error.code === 'network' ? t('customers.error_network')
      : error.code === 'server' ? t('customers.error_server') : error.message;
  }
  return error instanceof ConnectorUnauthorizedError && error.code === 'unauthorized' ? t('customers.error_unauthorized')
    : error instanceof ConnectorUnauthorizedError && error.code === 'forbidden' ? t('customers.error_forbidden')
      : t('customers.error_unknown');
}

export function CustomerPicker({ search, browse, create, selected, onSelect, onError, online, debounceMs = 250, className, testID = 'customer-picker-search', showAvatar = false, withGuest = false }: CustomerPickerProps) {
  const t = useT();
  const [query, setQuery] = useState('');
  const pages = useCustomerPages({ search, browse, query, online, debounceMs, active: true, describe: (error) => customerErrorText(error, t), onError });
  const { customers, error, noResults, setError } = pages;
  const [showForm, setShowForm] = useState(false);
  const [creating, setCreating] = useState(false);
  const [values, setValues] = useState<CustomerFormValues>({ firstName: '', lastName: '', email: '', phone: '', address: '' });
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);

  function handleError(error: unknown) {
    setError(customerErrorText(error, t));
    if (!(error instanceof CustomerServiceError)) onError?.(error);
  }

  async function submit() {
    const email = values.email.trim();
    if (!online || !create || creating || !email) return;
    // The till sends this email in order.create, whose shape check refuses one over 254 characters: refuse it here instead.
    const emailError = customerEmailError(email, t);
    if (emailError) return setError(emailError);
    setCreating(true);
    setError(null);
    try {
      const created = await create({ email,
        ...(values.firstName.trim() ? { firstName: values.firstName.trim() } : {}),
        ...(values.lastName.trim() ? { lastName: values.lastName.trim() } : {}),
        ...(values.phone.trim() ? { phone: values.phone.trim() } : {}),
      });
      // The host closed the picker while this create was in flight: a late create must not pick a customer.
      if (!mounted.current) return;
      onSelect(created);
      setValues({ firstName: '', lastName: '', email: '', phone: '', address: '' });
      setShowForm(false);
    } catch (error) {
      if (mounted.current) handleError(error); else if (!(error instanceof CustomerServiceError)) onError?.(error);
    } finally {
      if (mounted.current) setCreating(false);
    }
  }

  const chooseGuest = () => { onSelect(null); setQuery(''); };
  return <View className={cn('gap-3', className)}>
    {/* v2's chosen-customer chip (the cart's Chip with a CustomerAvatar): initials and name, no email or address; the same chip as CustomerDropdown's closed trigger. */}
    {selected && <View className="gap-2">
      <View testID="customer-picker-chosen"
        className="min-h-11 min-w-0 shrink flex-row items-center gap-1.5 self-start rounded-full border border-border bg-card px-3">
        <Avatar tone="primary" size="xs" className="shrink-0" fallback={avatarInitials(selected.name)} aria-hidden />
        <Text numberOfLines={1} className="min-w-0 shrink text-foreground">{selected.name}</Text>
      </View>
      <Pressable accessibilityRole="button" className="items-center rounded-lg border border-border px-4 py-3" onPress={() => onSelect(null)}><Text className="text-sm font-semibold text-foreground">{t('customer_picker.remove_customer')}</Text></Pressable>
    </View>}
    <Text className="text-xs font-medium text-muted-foreground">{t('common.search_customers_label')}</Text>
    <FontTextInput accessibilityLabel={t('common.search_customers_label')} testID={testID} value={query} onChangeText={setQuery} editable={online}
      className="rounded-lg border border-border bg-card px-3 py-2 text-sm text-foreground"
      placeholderTextColorClassName="accent-muted-foreground" placeholder={t('customer_picker.name_or_email')} />
    {!online && <Text className="text-sm text-muted-foreground">{t('customer_picker.offline')}</Text>}
    {noResults && <Text className="text-sm text-muted-foreground">{t('customer_picker.no_results')}</Text>}
    {error && <Text accessibilityRole="alert" className="text-sm text-destructive">{error}</Text>}
    {withGuest && <Pressable role="option" aria-selected={selected === null} testID="customer-picker-option-guest" accessibilityLabel={t('common.guest')}
      onPress={chooseGuest} {...spacePressProps(chooseGuest)} className="min-h-11 flex-row items-center gap-2 rounded-md px-2">
      <GuestGlyph />
      <Text className="text-foreground">{t('common.guest')}</Text>
    </Pressable>}
    <CustomerSelect customers={customers} traits={customerTraits} onSearch={setQuery} showSearch={false} showAvatar={showAvatar}
      onEndReached={() => void pages.more()}
      onSelect={(customer) => { onSelect(customer); setQuery(''); }} />
    {create && <Pressable accessibilityRole="button" disabled={!online || creating} onPress={() => setShowForm(true)}
      className={cn('items-center rounded-lg border border-border px-4 py-3', (!online || creating) && 'opacity-50')}>
      <Text className="text-sm font-semibold text-foreground">{t('customer_picker.new_customer')}</Text>
    </Pressable>}
    {showForm && <View>
      <CustomerForm values={values} showAddress={false}
        onChangeField={(field, value) => setValues((current) => ({ ...current, [field]: value }))} />
      <View className="flex-row gap-3">
        <Pressable accessibilityRole="button" disabled={!online || creating || !values.email.trim()} onPress={submit}
          className={cn('items-center rounded-lg bg-primary px-4 py-3', (!online || creating || !values.email.trim()) && 'opacity-50')}>
          <Text className="text-sm font-semibold text-primary-foreground">{t('customer_picker.save_customer')}</Text>
        </Pressable>
        <Pressable accessibilityRole="button" className="items-center rounded-lg border border-border px-4 py-3"
          onPress={() => { setShowForm(false); setValues({ firstName: '', lastName: '', email: '', phone: '', address: '' }); }}>
          <Text className="text-sm font-semibold text-foreground">{t('common.cancel')}</Text>
        </Pressable>
      </View>
    </View>}
  </View>;
}
