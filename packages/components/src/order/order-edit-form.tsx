/** The order detail Edit tab (ADR-100): one field per call as `{ from, to }`, an explicit verb per row, the store's answer shown
 * under the row. Callback-only: the host maps its connector's `orderEdit` to these rows; the form itself writes nothing. */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { View } from 'react-native';
import type { CustomerAddress, CustomerTaxId } from '@tallyui/core';
import { cn } from '@tallyui/theme';
import { useT } from '../i18n';
import { conflictOf as sharedConflictOf, ConflictBox, dirty, follow, offers, setDraft, startRow, type RowHandle as SharedHandle, type RowKind, type RowState as SharedState } from '../lib/edit-row';
import { ADDRESS_LABELS, AddressFields, sameAsBilling, type AddressFieldsProps } from '../customer/address-fields';
import { Button } from '../ui/button';
import { Notice } from '../ui/notice';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../ui/select';
import { Text } from '../ui/text';
import { Textarea } from '../ui/textarea';

/** What the store answered for one `{ from, to }` call (ADR-100 d3); a host maps its connector's result to this. */
export type OrderEditSaveResult<T> =
  | { kind: 'saved' }
  | { kind: 'already' }
  | { kind: 'conflict'; fresh: T }
  | { kind: 'refused'; message?: string };

export interface OrderEditChange<T> { from: T; to: T }

/** One row. Without `onSave` it is read-only and shows `reason` when given. */
export interface OrderEditRow<T> {
  value: T;
  onSave?: (change: OrderEditChange<T>) => Promise<OrderEditSaveResult<T>>;
  reason?: string;
}

/** A null id is a guest. */
export interface OrderEditCustomer {
  id: string | null;
  label: string;
  /** Set by the host's picker on a pick, so the order takes the picked customer's addresses with the customer; absent leaves the order's address as it is. */
  billingAddress?: CustomerAddress;
  /** As `billingAddress`, for the order's shipping address. With `shippingFollowsBilling`, a pick without it can give shipping the billing address. */
  shippingAddress?: CustomerAddress;
  /** Set by the host's picker on a pick. Absent means not known; useOrderEdit then leaves the order's tax IDs as they are, except for a change to no customer, which clears them. */
  taxIds?: CustomerTaxId[];
}

export interface OrderEditStatusOption { value: string; label: string }
export interface OrderEditStatusUnavailable { value: string; label: string; reason: string }

export type OrderEditRowName = 'customer' | 'status' | 'note' | 'billingAddress' | 'shippingAddress';

export interface OrderEditFormProps {
  /** Rows whose text or pick differs from the store's value, shown or not. Called when the list changes and with [] when the form goes if any remain. */
  onUnsavedChange?: (rows: readonly OrderEditRowName[]) => void;
  note?: OrderEditRow<string>;
  customer?: OrderEditRow<OrderEditCustomer> & {
    /** The tax IDs the order holds now, shown under the customer's name. */
    taxIds?: CustomerTaxId[];
    /** Some tax IDs on the order are not the ones sent with its customer, or, when none were sent, are left from before: the row says so. */
    taxIdsDiffer?: true;
    /** The host's picker (its CustomerDropdown, say). The form stages the pick; Change customer sends it. */
    renderPicker?: (props: { selected: OrderEditCustomer; onSelect: (next: OrderEditCustomer) => void; disabled: boolean }) => ReactNode;
  };
  billingAddress?: OrderEditRow<CustomerAddress> & { showEmail?: boolean };
  shippingAddress?: OrderEditRow<CustomerAddress>;
  /** Show empty or matching shipping as "Same as billing". Saving billing then makes two writes, billing first,
   * when shipping needs the copy. A customer pick with only a billing address gives it to shipping too.
   * Both address rows must be writable. This is WCPOS v2's rule for WooCommerce.
   * Apps on other platforms decide whether to opt in. Default false. */
  shippingFollowsBilling?: boolean;
  /** Country options for both address rows. Absent: Country is a text input. */
  countries?: AddressFieldsProps['countries'];
  /** A country's state options for both address rows. Absent, or none for that country: State is a text input. */
  statesFor?: AddressFieldsProps['statesFor'];
  status?: OrderEditRow<string> & { label: string; options: readonly OrderEditStatusOption[]; unavailable?: readonly OrderEditStatusUnavailable[] };
  locked?: 'offline' | 'storage' | 'held' | 'reopen';
  /** Default 'order-edit-form'. */
  testID?: string;
  className?: string;
}

/** While `saving` covers the row, `arrived` waits. */
interface RowState<T> extends SharedState<T> { saving?: boolean; arrived?: { value: T }; failedTo?: { value: T } }
type RowHandle<T> = SharedHandle<T, RowState<T>>;

const ADDRESS_KEYS: readonly (keyof CustomerAddress)[] = ['firstName', 'lastName', 'company', 'address1', 'address2', 'city', 'state',
  'postcode', 'country', 'phone', 'email'];
/** By value over the address keys; '' reads as absent. */
const sameAddress = (a: CustomerAddress, b: CustomerAddress) => ADDRESS_KEYS.every((key) => (a[key] ?? '') === (b[key] ?? ''));
const sameText = (a: string, b: string) => a === b;
const NOTE: RowKind<string> = { same: sameText, unchanged: (draft, base) => draft.trim() === base.trim(), resets: false };
const STATUS: RowKind<string> = { same: sameText, unchanged: sameText, resets: true };
const ADDRESS: RowKind<CustomerAddress> = { same: sameAddress, unchanged: sameAddress, resets: false };
const CUSTOMER: RowKind<OrderEditCustomer> = { same: (a, b) => a.id === b.id && a.label === b.label, unchanged: (draft, base) => draft.id === base.id, resets: true };
const addressLine = (address: CustomerAddress) => [address.address1, address.city, address.postcode, address.country].filter(Boolean).join(', ');
// Stable stand-ins for an absent row, so its state never sees a "new" value.
const NO_ADDRESS: CustomerAddress = {};
const NO_CUSTOMER: OrderEditCustomer = { id: null, label: '' };

/** The save that covered the row has its answer. `judge`: the answer said nothing newer about this row, so what arrived under it counts now. */
function settle<T>({ arrived, ...state }: RowState<T>, answer: Partial<RowState<T>>, judge: boolean, kind: RowKind<T>): RowState<T> {
  const next = { ...state, ...answer, saving: false };
  return judge && arrived ? follow(next, arrived.value, kind) : next;
}

function useRowState<T>(value: T | undefined, absent: T, kind: RowKind<T>): RowHandle<T> {
  const [state, setState] = useState<RowState<T>>(() => startRow(value ?? absent));
  if (value === undefined || kind.same(state.seen, value)) return [state, setState, kind];
  const next = state.saving ? { ...state, seen: value, arrived: { value } } : follow<T, RowState<T>>(state, value, kind);
  setState(next);
  return [next, setState, kind];
}

function Row({ id, title, reason, verb, conflict, error, children }: {
  id: string;
  title: string;
  reason?: string;
  verb?: { label: string; disabled: boolean; busy: boolean; onPress: () => void };
  conflict?: ReturnType<typeof sharedConflictOf>;
  error?: string;
  children: ReactNode;
}) {
  const t = useT();
  return <View testID={id} role="group" accessibilityLabel={title} className="gap-2 border-b border-border px-4 py-3">
    <Text className="text-sm font-medium text-muted-foreground">{title}</Text>
    {children}
    {reason ? <Text testID={`${id}-reason`} className="text-sm text-muted-foreground">{reason}</Text> : null}
    <ConflictBox id={id} t={t} conflict={conflict} />
    {error ? <Text role="alert" testID={`${id}-error`} className="text-sm text-destructive">{error}</Text> : null}
    {verb ? <Button testID={`${id}-save`} variant="outline" className="self-end" disabled={verb.disabled}
      accessibilityState={{ disabled: verb.disabled, busy: verb.busy }} onPress={verb.onPress}>
      <Text>{verb.label}</Text>
    </Button> : null}
  </View>;
}

export function OrderEditForm({ note, customer, billingAddress, shippingAddress, shippingFollowsBilling, countries, statesFor, status, onUnsavedChange, locked, testID = 'order-edit-form', className }: OrderEditFormProps) {
  const t = useT();
  const [pending, setPending] = useState(false);
  // E3: the ref stops a second press in the same frame, before `pending` has re-rendered the verbs disabled.
  const busy = useRef(false);
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const noteRow = useRowState(note?.value, '', NOTE);
  const customerRow = useRowState(customer?.value, NO_CUSTOMER, CUSTOMER);
  const statusRow = useRowState(status?.value, '', STATUS);
  const billingRow = useRowState(billingAddress?.value, NO_ADDRESS, ADDRESS);
  const shippingRow = useRowState(shippingAddress?.value, NO_ADDRESS, ADDRESS);
  const blocked = !!locked || pending;
  const lock = useRef(locked);
  useEffect(() => { lock.current = locked; }, [locked]);
  const [choice, setChoice] = useState<'own' | { same: number; kept?: { from: CustomerAddress; sent: CustomerAddress[]; moved?: boolean; unsure: boolean } }>();
  const [customerLink, setCustomerLink] = useState<number>();
  const [shipping, setShipping] = shippingRow;
  const matches = sameAsBilling(shipping.base, billingRow[0].base);
  if (choice && choice !== 'own' && choice.kept && !billingRow[0].saving) {
    const { same, kept } = choice;
    const { base } = billingRow[0];
    if (!kept.unsure) {
      if (!dirty(billingRow)) setChoice(undefined);
    } else if (!sameAddress(base, kept.from)) {
      if (dirty(billingRow)) {
        if (!kept.moved) setChoice({ same, kept: { ...kept, moved: true } });
      } else {
        const landed = kept.moved || kept.sent.some((sent) => sameAddress(base, sent));
        setChoice(landed && !matches ? { same } : undefined);
      }
    }
  }
  const canLink = shippingFollowsBilling && !!billingAddress?.onSave && !!shippingAddress?.onSave;
  const choseSame = canLink && choice !== 'own' && choice?.same === shipping.moves;
  const linked = choseSame || (canLink && choice !== 'own' && !dirty(shippingRow) && matches);
  const { email: _email, ...copy } = billingRow[0].draft;
  const saveShipping = choseSame && !matches && !dirty(billingRow);
  const canSave = <T,>(handle: RowHandle<T>) => linked && Object.is(handle, shippingRow) ? saveShipping : offers(handle);

  const unsaved: OrderEditRowName[] = [];
  if (dirty(customerRow)) unsaved.push('customer');
  if (dirty(statusRow)) unsaved.push('status');
  if (dirty(noteRow)) unsaved.push('note');
  if (dirty(billingRow)) unsaved.push('billingAddress');
  if (dirty(shippingRow) || (choseSame && !matches)) unsaved.push('shippingAddress');

  const previous = useRef<readonly OrderEditRowName[]>([]);
  const latest = useRef(onUnsavedChange);
  useEffect(() => {
    latest.current = onUnsavedChange;
    const last = previous.current;
    if (last.length === unsaved.length && last.every((name, i) => name === unsaved[i])) return;
    previous.current = unsaved;
    onUnsavedChange?.(unsaved);
  });
  useEffect(() => () => {
    if (!previous.current.length) return;
    previous.current = [];
    latest.current?.([]);
  }, []);

  async function write<T>(onSave: NonNullable<OrderEditRow<T>['onSave']>, from: T, to: T, kind: RowKind<T>): Promise<Partial<RowState<T>>> {
    try {
      const result = await onSave({ from, to });
      if (result.kind === 'conflict') {
        // E5: the fresh value is the next `from`; status and customer reset their pick, text and address keep the draft.
        return { base: result.fresh, fresh: { value: result.fresh }, ...(kind.resets ? { draft: result.fresh } : {}) };
      }
      if (result.kind === 'refused') return { error: result.message || t('order_edit.refused') };
      return { base: to };
    } catch {
      return { error: t('order_edit.failed'), failedTo: { value: to } };
    }
  }

  /** `carried`: the address rows a customer change writes too. */
  async function send<T>(row: OrderEditRow<T> | undefined, handle: RowHandle<T>, to: T, carried: readonly RowHandle<CustomerAddress>[]) {
    const [state, setState, kind] = handle;
    const onSave = row?.onSave;
    // Check again, not only `disabled`: React Native checks that at the start of a press and runs the newest handler at its end.
    if (!onSave || locked || busy.current || !canSave(handle)) return;
    const billingLinked = linked && Object.is(handle, billingRow);
    const shippingLinked = linked && Object.is(handle, shippingRow);
    const saveCopy = billingLinked && !sameAddress(copy, shipping.base) ? shippingAddress?.onSave : undefined;
    busy.current = true;
    setPending(true);
    // A handler drawn before the newest value sends the old `from`, so that value waits for the answer as if it came during the save.
    setState((current) => ({ ...current, ...(current.base === state.base ? {}
      : { base: state.base, arrived: { value: current.base }, ...(kind.resets ? { draft: state.draft } : {}) }), fresh: undefined, error: undefined, failedTo: undefined, saving: true }));
    for (const [, setAddress] of carried) setAddress((current) => ({ ...current, saving: true }));
    if (saveCopy) setShipping((current) => ({ ...current, saving: true }));
    const next = await write(onSave, state.base, to, kind);
    const written = !next.error && !next.fresh;
    // Keep the order and shipping base of this press. Only the lock can cancel the second write.
    const second = written && saveCopy && !(mounted.current && lock.current)
      ? await write(saveCopy, shipping.base, copy, ADDRESS) : undefined;
    busy.current = false;
    if (!mounted.current) return;
    setPending(false);
    setState((current) => settle(current, shippingLinked ? { ...next, draft: to } : next, next.error !== undefined, kind));
    if (saveCopy) setShipping((current) => settle(current, written
      ? { draft: copy, fresh: undefined, error: undefined, failedTo: undefined, ...second } : {}, !second || !!second.error, ADDRESS));
    if (billingLinked) {
      const kept = choseSame ? choice?.kept : undefined;
      if (written) setChoice(undefined);
      else if (choseSame && !kept) setChoice({ same: shipping.moves });
      else {
        const prior = kept?.unsure ? kept : { from: billingRow[0].base, sent: [], unsure: false };
        setChoice({ same: shipping.moves, kept: next.failedTo
          ? { ...prior, sent: [...prior.sent, billingRow[0].draft], unsure: true } : prior });
      }
    }
    const savingCustomer = Object.is(handle, customerRow);
    if (shippingLinked || (savingCustomer && written)) setChoice(undefined);
    if (Object.is(handle, shippingRow) || (written && (savingCustomer || Object.is(handle, billingRow)))) setCustomerLink(undefined);
    else if (savingCustomer && linked) setCustomerLink(shipping.moves);
    // Written for the new customer: a typed address was the previous customer's, so it goes.
    for (const [, setAddress] of carried) setAddress((current) =>
      settle(current, written ? { draft: current.base, fresh: undefined, error: undefined } : {}, true, ADDRESS));
  }

  const verb = <T,>(label: string, handle: RowHandle<T>, row: OrderEditRow<T>, to: T, carried: readonly RowHandle<CustomerAddress>[] = []) =>
    ({ label, disabled: blocked || !canSave(handle), busy: pending, onPress: () => { void send(row, handle, to, carried); } });
  const conflictOf = <T,>(handle: RowHandle<T>, editable: boolean, lines: (value: T) => readonly string[]) =>
    sharedConflictOf(t, handle, editable, !!locked, lines);
  /** Save sends the whole address, so each part it would overwrite is named. */
  const addressLines = (value: CustomerAddress, draft: CustomerAddress) => {
    const parts = ADDRESS_KEYS.filter((key) => (value[key] ?? '') !== (draft[key] ?? ''));
    return parts.length ? parts.map((key) => t('common.attribute_value', { name: t(ADDRESS_LABELS[key]), value: value[key] || t('order_edit.empty_value') }))
      : [addressLine(value)];
  };
  const id = (row: string) => `${testID}-${row}`;
  const customerText = (value: OrderEditCustomer) => (value.id === null ? t('order_edit.guest') : value.label);
  // A value in both lists is a connector bug: it reads as unavailable.
  const unavailable = (status?.unavailable ?? []).filter((entry, i, all) => all.findIndex((e) => e.value === entry.value) === i);
  const options = (status?.options ?? []).filter((option) => !unavailable.some((entry) => entry.value === option.value));
  const statusText = (value: string) => (options.find((option) => option.value === value) ?? unavailable.find((entry) => entry.value === value))?.label
    ?? (value === status?.value ? status.label : value);

  const rows: ReactNode[] = [];
  if (customer) {
    const [state] = customerRow;
    const editable = !!customer.onSave && !!customer.renderPicker;
    let to = state.draft;
    const retryLinked = canLink && customerLink === shipping.moves && !dirty(shippingRow) && choice !== 'own';
    if ((linked || retryLinked) && to.billingAddress && to.shippingAddress === undefined) {
      const { email: _billingEmail, ...shippingAddress } = to.billingAddress;
      to = { ...to, shippingAddress };
    }
    const carried = [...(to.billingAddress && billingAddress?.onSave ? [billingRow] : []),
      ...(to.shippingAddress && shippingAddress?.onSave ? [shippingRow] : [])];
    // A re-read matching the picked customer clears the row error even if the tax IDs did not land.
    const error = state.failedTo && customer.taxIdsDiffer && state.failedTo.value.id === state.base.id
      && (state.failedTo.value.taxIds || state.failedTo.value.id === null) ? t('order_edit.failed_part') : state.error;
    rows.push(<Row key="customer" id={id('customer')} title={t('order_edit.customer')} reason={editable ? undefined : customer.reason}
      verb={editable ? verb(t('order_edit.change_customer'), customerRow, customer, to, carried) : undefined}
      conflict={conflictOf(customerRow, editable, (value) => [customerText(value)])} error={error}>
      <Text testID={`${id('customer')}-value`} className="text-sm text-foreground">{customerText(state.base)}</Text>
      {customer.taxIds?.length ? <Text testID={`${id('customer')}-tax-ids`} className="text-sm text-muted-foreground">
        {t('order_edit.tax_ids', { ids: customer.taxIds.map(({ value }) => value).join(', ') })}
      </Text> : null}
      {customer.taxIdsDiffer ? <Text testID={`${id('customer')}-tax-ids-differ`} className="text-sm text-foreground">
        {t('order_edit.tax_ids_differ')}
      </Text> : null}
      {editable ? customer.renderPicker?.({ selected: state.draft, onSelect: (next) => setDraft(customerRow, next), disabled: blocked }) : null}
    </Row>);
  }
  if (status) {
    const [state] = statusRow;
    const editable = !!status.onSave && options.length > 0;
    rows.push(<Row key="status" id={id('status')} title={t('order_edit.status')} reason={editable ? undefined : status.reason}
      verb={editable ? verb(t('order_edit.update_status'), statusRow, status, state.draft) : undefined}
      conflict={conflictOf(statusRow, editable, (value) => [statusText(value)])} error={state.error}>
      <Text testID={`${id('status')}-value`} className="text-sm text-foreground">{status.label}</Text>
      {editable ? <Select value={{ value: state.draft, label: statusText(state.draft) }} disabled={!!locked}
        onValueChange={(option) => { if (option) setDraft(statusRow, option.value); }}>
        <SelectTrigger testID={`${id('status')}-select`} accessibilityLabel={t('order_edit.status')} className={cn('h-11', locked && 'opacity-50')}>
          <SelectValue placeholder={t('order_edit.status')} className="text-sm text-foreground" numberOfLines={1} />
        </SelectTrigger>
        <SelectContent>
          {options.map((option) => <SelectItem key={option.value} value={option.value} label={option.label}
            testID={`${id('status')}-select-${option.value}`} className="min-h-11">
            <Text className="text-sm">{option.label}</Text>
          </SelectItem>)}
        </SelectContent>
      </Select> : null}
      {editable ? unavailable.map((entry) => <Text key={entry.value} testID={`${id('status')}-unavailable-${entry.value}`} className="text-sm text-muted-foreground">
        {t('order_edit.unavailable', { label: entry.label, reason: entry.reason })}
      </Text>) : null}
    </Row>);
  }
  if (note) {
    const [state] = noteRow;
    const editable = !!note.onSave;
    const to = state.draft.trim();
    rows.push(<Row key="note" id={id('note')} title={t('order_edit.note')} reason={editable ? undefined : note.reason}
      verb={editable ? verb(t('common.save'), noteRow, note, to) : undefined}
      conflict={conflictOf(noteRow, editable, (value) => [value.trim() ? value : t('order_edit.empty_value')])} error={state.error}>
      {editable ? <Textarea key={state.field} testID={`${id('note')}-input`} accessibilityLabel={t('order_edit.note')} value={state.draft} editable={!locked}
        onChangeText={(text) => setDraft(noteRow, text)} className={cn(locked && 'opacity-50')} />
        : <Text testID={`${id('note')}-value`} className="text-sm text-foreground">{note.value}</Text>}
    </Row>);
  }
  const address = (key: 'billing' | 'shipping', row: OrderEditRow<CustomerAddress> | undefined, handle: RowHandle<CustomerAddress>, showEmail: boolean) => {
    if (!row) return;
    const [state] = handle;
    const editable = !!row.onSave;
    const follows = key === 'shipping' && linked;
    rows.push(<Row key={key} id={id(key)} title={t(`order_edit.${key}`)} reason={editable ? undefined : row.reason}
      verb={editable && (!follows || saveShipping) ? verb(t('common.save'), handle, row, follows ? copy : state.draft) : undefined}
      conflict={conflictOf(handle, editable, (value) => addressLines(value, state.draft))} error={state.error}>
      {follows ? <Text testID={`${id(key)}-linked`} className="text-sm text-muted-foreground">{t('pos_cart.same_as_billing')}</Text>
        : editable ? <AddressFields key={state.field} value={state.draft} onChange={(next) => setDraft(handle, next)} countries={countries} statesFor={statesFor} showEmail={showEmail} testID={`${id(key)}-fields`} disabled={!!locked} />
        : <Text testID={`${id(key)}-value`} className="text-sm text-foreground">{addressLine(row.value)}</Text>}
      {key === 'shipping' && canLink ? <Button variant="link" size="sm" testID={`${id(key)}-${linked ? 'different' : 'same'}`}
        disabled={blocked} className="h-11 self-start px-0" onPress={() => {
          setChoice(linked ? 'own' : { same: shipping.moves });
          setShipping((current) => ({ ...current, draft: linked ? copy : current.base, fresh: undefined, error: undefined }));
        }}><Text>{linked ? t('pos_cart.use_different_address') : t('pos_cart.same_as_billing')}</Text></Button> : null}
    </Row>);
  };
  address('billing', billingAddress, billingRow, !!billingAddress?.showEmail);
  address('shipping', shippingAddress, shippingRow, false);

  return <View testID={testID} className={cn('gap-1', className)}>
    {locked ? <Notice tone="warning" testID={id('locked')} title={t(`order_edit.locked_${locked}`)} className="mx-4" /> : null}
    {rows.length ? rows : <Text testID={id('empty')} className="px-4 py-3 text-sm text-muted-foreground">{t('order_edit.empty')}</Text>}
  </View>;
}
