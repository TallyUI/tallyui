import { useRef, useState } from 'react';
import { Pressable, Text, View, type ViewProps } from 'react-native';
import { FontTextInput } from '../ui/input/font-text-input';

import type { CustomerTaxId } from '@tallyui/core';
import { cn } from '@tallyui/theme';

import { useT } from '../i18n';
import { Checkbox } from '../ui/checkbox';
import { AddressEditor, type AddressEditorProps, type AddressEditorValue } from './address-editor';
import { PartPicker } from './address-fields';

export interface CustomerFormValues {
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
  address: string;
  company?: string;
}

export interface CustomerFormProps extends Omit<ViewProps, 'children'> {
  values: CustomerFormValues;
  onChangeField: (field: keyof CustomerFormValues, value: string) => void;
  onSubmit?: () => void;
  submitLabel?: string;
  showAddress?: boolean;
  /** Billing and shipping. With `onChangeAddresses` too, an `AddressEditor` replaces the free-text Address field. */
  addresses?: AddressEditorValue;
  /** Receives the next billing and shipping; the `AddressEditor` shows only when this and `addresses` are both set. */
  onChangeAddresses?: (next: AddressEditorValue) => void;
  /** Passed through to `AddressEditor`. */
  countries?: AddressEditorProps['countries'];
  /** Passed through to `AddressEditor`. */
  statesFor?: AddressEditorProps['statesFor'];
  /** Passed through to `AddressEditor`: a new address starts in this country. */
  defaultCountry?: AddressEditorProps['defaultCountry'];
  /** Passed through to `AddressEditor`: `false` leaves the Email input out of the billing address. Default true. */
  billingEmail?: AddressEditorProps['billingEmail'];
  /** A Company field after Email and Phone (v2 customer-form.tsx:171-172). Default false. */
  showCompany?: boolean;
  /** #1792: an opt-in Tax ID section (v2's cti-1 row). Absent: no section. Rows commit to `onChange` when a Type is picked,
   *  a text field loses focus, or a row is removed; only rows with a type and a number are sent. `onChange` returning false
   *  shows a refusal. `types` makes Type a picker (else free text); `saveToCustomer` absent means per sale only. */
  taxIds?: {
    value: readonly CustomerTaxId[];
    onChange: (next: CustomerTaxId[]) => boolean | void;
    types?: readonly { value: string; label: string }[];
    saveToCustomer?: { checked: boolean; onCheckedChange: (checked: boolean) => void };
  };
  /** Shown as an alert under the Email field. The form does not validate; the caller decides. */
  emailError?: string;
  className?: string;
}

function FormField({
  label,
  value,
  onChangeText,
  className,
  ...props
}: { label: string; value: string; onChangeText: (t: string) => void } & Record<string, any>) {
  return (
    <View className="gap-1">
      <Text className="text-xs font-medium text-muted-foreground">{label}</Text>
      <FontTextInput
        value={value}
        onChangeText={onChangeText}
        placeholderTextColorClassName="accent-muted-foreground"
        className={cn('rounded-lg border border-border bg-card px-3 py-2 text-sm text-foreground', className)}
        {...props}
      />
    </View>
  );
}

function TaxIdSection({ id, value, onChange, types, saveToCustomer }: { id: string } & NonNullable<CustomerFormProps['taxIds']>) {
  const t = useT();
  const [draft, storeDraft] = useState(() => value.map(row => ({ ...row, country: row.country ?? '' })));
  const draftRef = useRef(draft);
  const setDraft = (next: typeof draft) => { draftRef.current = next; storeDraft(next); };
  const listOf = (rows: typeof draft) => rows.filter(({ type, value }) => type.trim() && value.trim())
    .map(row => ({ type: row.type, value: row.value, ...(row.country.trim() ? { country: row.country } : {}), ...(row.label !== undefined ? { label: row.label } : {}) }));
  const lastSent = useRef(listOf(draft));
  const lastRefused = useRef<string | undefined>(undefined);
  const [touched, setTouched] = useState(() => new Set<number>());
  const [refused, setRefused] = useState(false);
  function commit(next: typeof draft, index?: number) {
    if (index !== undefined) setTouched(previous => new Set(previous).add(index));
    const list = listOf(next);
    const json = JSON.stringify(list);
    if (json === JSON.stringify(lastSent.current)) { setRefused(false); lastRefused.current = undefined; return; }
    if (json === lastRefused.current) return;
    const rejected = onChange(list) === false;
    setRefused(rejected);
    lastRefused.current = rejected ? json : undefined;
    if (!rejected) lastSent.current = list;
  }
  const labelClass = 'text-xs font-medium text-muted-foreground';
  return <View className="gap-3">
    <Text className={labelClass}>{t('customers.tax_id')}</Text>
    {draft.map((row, index) => {
      const prefix = `${id}-tax-ids-${index}`;
      const write = (field: keyof typeof row, text: string, send = false) => {
        const next = draftRef.current.map((entry, pos) => {
          if (pos !== index) return entry;
          const updated = { ...entry, [field]: text };
          if (field === 'type' && text !== entry.type) delete updated.label;
          return updated;
        });
        setDraft(next);
        if (send) commit(next);
      };
      const fieldProps = (field: 'type' | 'value' | 'country') => ({ testID: `${prefix}-${field}`, value: row[field],
        onFocus: () => { lastRefused.current = undefined; },
        onChangeText: (text: string) => write(field, text), onBlur: () => commit(draftRef.current, index), onSubmitEditing: () => commit(draftRef.current, index) });
      const typeLabel = t('customers.tax_id_type');
      return <View key={prefix} className="gap-1">
        <View testID={prefix} className="flex-row flex-wrap items-end gap-3">
          {types ? <View className="gap-1"><Text className={labelClass}>{typeLabel}</Text>
            <PartPicker id={`${prefix}-type`} label={typeLabel} placeholder={t('common.add_value', { label: typeLabel })}
              value={row.type || undefined} options={types} onPick={(text) => { lastRefused.current = undefined; write('type', text, true); }} /></View>
            : <FormField label={typeLabel} {...fieldProps('type')} />}
          <FormField label={t('customers.tax_id_value')} {...fieldProps('value')} />
          <FormField label={t('common.country')} {...fieldProps('country')} autoCapitalize="characters" maxLength={2} className="w-20" />
          <Pressable accessibilityRole="button" testID={`${prefix}-remove`} onPress={() => {
            setTouched(previous => new Set([...previous].filter(pos => pos !== index).map(pos => pos > index ? pos - 1 : pos)));
            const next = draft.filter((_, pos) => pos !== index); setDraft(next); commit(next);
          }}><Text className="text-sm text-primary">{t('common.remove')}</Text></Pressable>
        </View>
        {touched.has(index) && !!(row.type || row.value || row.country) && (!row.type.trim() || !row.value.trim()) &&
          <Text testID={`${prefix}-incomplete`} className="text-xs text-muted-foreground">{t('customers.tax_id_incomplete')}</Text>}
      </View>;
    })}
    {saveToCustomer && <View className="flex-row items-center gap-2"><Checkbox testID={`${id}-tax-ids-save`} {...saveToCustomer}
      accessibilityLabel={t('customers.tax_id_save_to_customer')} /><Text>{t('customers.tax_id_save_to_customer')}</Text></View>}
    {refused && <Text role="alert" testID={`${id}-tax-ids-error`} className="text-xs text-destructive">{t('customers.tax_id_refused')}</Text>}
    <Pressable accessibilityRole="button" testID={`${id}-tax-ids-add`} className="self-start flex-row items-center gap-1 rounded-lg border border-border px-3 py-2"
      onPress={() => setDraft([...draft, { type: '', value: '', country: '' }])}><Text className="text-sm text-foreground">+ {t('customers.tax_id')}</Text></Pressable>
  </View>;
}

export function CustomerForm({
  values,
  onChangeField,
  onSubmit,
  submitLabel,
  showAddress = true,
  addresses,
  onChangeAddresses,
  countries,
  statesFor,
  defaultCountry,
  billingEmail,
  showCompany = false,
  taxIds,
  emailError,
  className,
  ...viewProps
}: CustomerFormProps) {
  const t = useT();
  const id = viewProps.testID ?? 'customer-form';
  return (
    <View className={cn('gap-3 p-4', className)} {...viewProps}>
      <View className="flex-row gap-3">
        <View className="flex-1">
          <FormField label={t('common.first_name')} value={values.firstName} onChangeText={(v) => onChangeField('firstName', v)} placeholder={t('customer_form.first_name_placeholder')} />
        </View>
        <View className="flex-1">
          <FormField label={t('common.last_name')} value={values.lastName} onChangeText={(v) => onChangeField('lastName', v)} placeholder={t('customer_form.last_name_placeholder')} />
        </View>
      </View>
      <FormField label={t('common.email')} value={values.email} onChangeText={(v) => onChangeField('email', v)} placeholder={t('customer_form.email_placeholder')} keyboardType="email-address" />
      {emailError ? <Text role="alert" testID={`${id}-email-error`} className="text-xs text-destructive">{emailError}</Text> : null}
      <FormField label={t('common.phone')} value={values.phone} onChangeText={(v) => onChangeField('phone', v)} placeholder={t('customer_form.phone_placeholder')} keyboardType="phone-pad" />
      {showCompany && <FormField label={t('common.company')} value={values.company ?? ''} onChangeText={(v) => onChangeField('company', v)} />}
      {taxIds && <TaxIdSection id={id} {...taxIds} />}
      {addresses && onChangeAddresses ? (
        <AddressEditor value={addresses} onChange={onChangeAddresses} countries={countries} statesFor={statesFor}
          defaultCountry={defaultCountry} billingEmail={billingEmail} testID={`${id}-addresses`} />
      ) : (
        showAddress && <FormField label={t('customer_form.address')} value={values.address} onChangeText={(v) => onChangeField('address', v)} placeholder={t('customer_form.address_placeholder')} multiline />
      )}

      {onSubmit && (
        <Pressable onPress={onSubmit} className="items-center rounded-lg bg-primary px-4 py-3">
          <Text className="text-sm font-semibold text-primary-foreground">{submitLabel ?? t('customer_form.save_customer')}</Text>
        </Pressable>
      )}
    </View>
  );
}
