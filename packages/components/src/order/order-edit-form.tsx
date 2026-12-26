/** The order detail Edit tab (ADR-100): one field per call as `{ from, to }`, an explicit verb per row, the store's answer shown
 * under the row. Callback-only: the host maps its connector's `orderEdit` to these rows; the form itself writes nothing. */
import { useEffect, useRef, useState, type Dispatch, type ReactNode, type SetStateAction } from 'react';
import { View } from 'react-native';
import type { CustomerAddress } from '@tallyui/core';
import { cn } from '@tallyui/theme';
import { useT } from '../i18n';
import { AddressFields } from '../customer/address-fields';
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
  /** As `billingAddress`, for the order's shipping address. */
  shippingAddress?: CustomerAddress;
}

export interface OrderEditStatusOption { value: string; label: string }
export interface OrderEditStatusUnavailable { value: string; label: string; reason: string }

export interface OrderEditFormProps {
  note?: OrderEditRow<string>;
  customer?: OrderEditRow<OrderEditCustomer> & {
    /** The host's picker (its CustomerDropdown, say). The form stages the pick; Change customer sends it. */
    renderPicker?: (props: { selected: OrderEditCustomer; onSelect: (next: OrderEditCustomer) => void; disabled: boolean }) => ReactNode;
  };
  billingAddress?: OrderEditRow<CustomerAddress> & { showEmail?: boolean };
  shippingAddress?: OrderEditRow<CustomerAddress>;
  status?: OrderEditRow<string> & { label: string; options: readonly OrderEditStatusOption[]; unavailable?: readonly OrderEditStatusUnavailable[] };
  locked?: 'offline' | 'storage' | 'held' | 'reopen';
  /** Default 'order-edit-form'. */
  testID?: string;
  className?: string;
}

/** `base` is what the next call sends as `from` (E4); `seen` is the last `value` prop, to notice a host re-read. */
interface RowState<T> { seen: T; base: T; draft: T; fresh?: { value: T }; error?: string }
type RowHandle<T> = readonly [RowState<T>, Dispatch<SetStateAction<RowState<T>>>];

const ADDRESS_KEYS: readonly (keyof CustomerAddress)[] = ['firstName', 'lastName', 'company', 'address1', 'address2', 'city', 'state',
  'postcode', 'country', 'phone', 'email'];
/** By value over the address keys; '' reads as absent. */
const sameAddress = (a: CustomerAddress, b: CustomerAddress) => ADDRESS_KEYS.every((key) => (a[key] ?? '') === (b[key] ?? ''));
const sameCustomer = (a: OrderEditCustomer, b: OrderEditCustomer) => a.id === b.id && a.label === b.label;
const sameText = (a: string, b: string) => a === b;
/** A row's "unchanged" test: the clean check on a host re-read and the verb's dirty test use the same one. */
const unchangedNote = (draft: string, base: string) => draft.trim() === base.trim();
const unchangedCustomer = (draft: OrderEditCustomer, base: OrderEditCustomer) => draft.id === base.id;
const addressLine = (address: CustomerAddress) => [address.address1, address.city, address.postcode, address.country].filter(Boolean).join(', ');
// Stable stand-ins for an absent row, so its state never sees a "new" value.
const NO_ADDRESS: CustomerAddress = {};
const NO_CUSTOMER: OrderEditCustomer = { id: null, label: '' };

function useRowState<T>(value: T, same: (a: T, b: T) => boolean, unchanged: (draft: T, base: T) => boolean = same): RowHandle<T> {
  const [state, setState] = useState<RowState<T>>(() => ({ seen: value, base: value, draft: value }));
  if (same(state.seen, value)) return [state, setState];
  // E4: the host re-read the order. The base follows it; a clean draft follows too, a dirty one is kept.
  const next = { ...state, seen: value, base: value, draft: unchanged(state.draft, state.base) ? value : state.draft };
  setState(next);
  return [next, setState];
}

function Row({ id, title, reason, verb, conflict, error, children }: {
  id: string;
  title: string;
  reason?: string;
  verb?: { label: string; disabled: boolean; busy: boolean; onPress: () => void };
  conflict?: { text: string; fresh: string };
  error?: string;
  children: ReactNode;
}) {
  return <View testID={id} role="group" accessibilityLabel={title} className="gap-2 border-b border-border px-4 py-3">
    <Text className="text-sm font-medium text-muted-foreground">{title}</Text>
    {children}
    {reason ? <Text testID={`${id}-reason`} className="text-sm text-muted-foreground">{reason}</Text> : null}
    {conflict ? <View testID={`${id}-conflict`} role="alert" className="gap-1 rounded-md border border-warning/45 bg-warning-bg px-3 py-2">
      <Text className="text-sm text-foreground">{conflict.text}</Text>
      <Text className="text-sm font-medium text-foreground">{conflict.fresh}</Text>
    </View> : null}
    {error ? <Text role="alert" testID={`${id}-error`} className="text-sm text-destructive">{error}</Text> : null}
    {verb ? <Button testID={`${id}-save`} variant="outline" className="self-end" disabled={verb.disabled}
      accessibilityState={{ disabled: verb.disabled, busy: verb.busy }} onPress={verb.onPress}>
      <Text>{verb.label}</Text>
    </Button> : null}
  </View>;
}

export function OrderEditForm({ note, customer, billingAddress, shippingAddress, status, locked, testID = 'order-edit-form', className }: OrderEditFormProps) {
  const t = useT();
  const [pending, setPending] = useState(false);
  // E3: the ref stops a second press in the same frame, before `pending` has re-rendered the verbs disabled.
  const busy = useRef(false);
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const noteRow = useRowState(note?.value ?? '', sameText, unchangedNote);
  const customerRow = useRowState(customer?.value ?? NO_CUSTOMER, sameCustomer, unchangedCustomer);
  const statusRow = useRowState(status?.value ?? '', sameText);
  const billingRow = useRowState(billingAddress?.value ?? NO_ADDRESS, sameAddress);
  const shippingRow = useRowState(shippingAddress?.value ?? NO_ADDRESS, sameAddress);
  const blocked = !!locked || pending;

  async function send<T>(row: OrderEditRow<T> | undefined, [state, setState]: RowHandle<T>, to: T, resetOnConflict: boolean) {
    const onSave = row?.onSave;
    if (!onSave || locked || busy.current) return;
    busy.current = true;
    setPending(true);
    setState((current) => ({ ...current, fresh: undefined, error: undefined }));
    let next: Partial<RowState<T>>;
    try {
      const result = await onSave({ from: state.base, to });
      if (result.kind === 'conflict') {
        // E5: the fresh value is the next `from`; status and customer reset their pick, text and address keep the draft.
        next = { base: result.fresh, fresh: { value: result.fresh }, ...(resetOnConflict ? { draft: result.fresh } : {}) };
      } else if (result.kind === 'refused') next = { error: result.message || t('order_edit.refused') };
      else next = { base: to };
    } catch {
      next = { error: t('order_edit.failed') };
    }
    busy.current = false;
    if (!mounted.current) return;
    setPending(false);
    setState((current) => ({ ...current, ...next }));
  }

  const setDraft = <T,>([, setState]: RowHandle<T>, draft: T) => setState((current) => ({ ...current, draft }));
  const verb = <T,>(label: string, handle: RowHandle<T>, dirty: boolean, row: OrderEditRow<T>, to: T, reset: boolean) =>
    ({ label, disabled: blocked || !dirty, busy: pending, onPress: () => { void send(row, handle, to, reset); } });
  const conflictOf = <T,>([state]: RowHandle<T>, text: (value: T) => string) =>
    state.fresh ? { text: t('order_edit.conflict'), fresh: text(state.fresh.value) } : undefined;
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
    rows.push(<Row key="customer" id={id('customer')} title={t('order_edit.customer')} reason={editable ? undefined : customer.reason}
      verb={editable ? verb(t('order_edit.change_customer'), customerRow, !unchangedCustomer(state.draft, state.base), customer, state.draft, true) : undefined}
      conflict={conflictOf(customerRow, customerText)} error={state.error}>
      <Text testID={`${id('customer')}-value`} className="text-sm text-foreground">{customerText(state.base)}</Text>
      {editable ? customer.renderPicker?.({ selected: state.draft, onSelect: (next) => setDraft(customerRow, next), disabled: blocked }) : null}
    </Row>);
  }
  if (status) {
    const [state] = statusRow;
    const editable = !!status.onSave && options.length > 0;
    rows.push(<Row key="status" id={id('status')} title={t('order_edit.status')} reason={editable ? undefined : status.reason}
      verb={editable ? verb(t('order_edit.update_status'), statusRow, state.draft !== state.base, status, state.draft, true) : undefined}
      conflict={conflictOf(statusRow, statusText)} error={state.error}>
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
      verb={editable ? verb(t('common.save'), noteRow, !unchangedNote(state.draft, state.base), note, to, false) : undefined}
      conflict={conflictOf(noteRow, (value) => value)} error={state.error}>
      {editable ? <Textarea testID={`${id('note')}-input`} accessibilityLabel={t('order_edit.note')} value={state.draft} editable={!locked}
        onChangeText={(text) => setDraft(noteRow, text)} className={cn(locked && 'opacity-50')} />
        : <Text testID={`${id('note')}-value`} className="text-sm text-foreground">{note.value}</Text>}
    </Row>);
  }
  const address = (key: 'billing' | 'shipping', row: OrderEditRow<CustomerAddress> | undefined, handle: RowHandle<CustomerAddress>, showEmail: boolean) => {
    if (!row) return;
    const [state] = handle;
    const editable = !!row.onSave;
    rows.push(<Row key={key} id={id(key)} title={t(`order_edit.${key}`)} reason={editable ? undefined : row.reason}
      verb={editable ? verb(t('common.save'), handle, !sameAddress(state.draft, state.base), row, state.draft, false) : undefined}
      conflict={conflictOf(handle, addressLine)} error={state.error}>
      {editable ? <AddressFields value={state.draft} onChange={(next) => setDraft(handle, next)} showEmail={showEmail} testID={`${id(key)}-fields`} disabled={!!locked} />
        : <Text testID={`${id(key)}-value`} className="text-sm text-foreground">{addressLine(row.value)}</Text>}
    </Row>);
  };
  address('billing', billingAddress, billingRow, !!billingAddress?.showEmail);
  address('shipping', shippingAddress, shippingRow, false);

  return <View testID={testID} className={cn('gap-1', className)}>
    {locked ? <Notice tone="warning" testID={id('locked')} title={t(`order_edit.locked_${locked}`)} className="mx-4" /> : null}
    {rows.length ? rows : <Text testID={id('empty')} className="px-4 py-3 text-sm text-muted-foreground">{t('order_edit.empty')}</Text>}
  </View>;
}
