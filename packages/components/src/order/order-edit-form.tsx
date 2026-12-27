/** The order detail Edit tab (ADR-100): one field per call as `{ from, to }`, an explicit verb per row, the store's answer shown
 * under the row. Callback-only: the host maps its connector's `orderEdit` to these rows; the form itself writes nothing. */
import { useEffect, useRef, useState, type Dispatch, type ReactNode, type SetStateAction } from 'react';
import { View } from 'react-native';
import type { CustomerAddress } from '@tallyui/core';
import { cn } from '@tallyui/theme';
import { useT } from '../i18n';
import { ADDRESS_LABELS, AddressFields } from '../customer/address-fields';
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

/** `base` is what the next call sends as `from` (E4); `seen` is the last `value` prop, to notice a host re-read. `fresh` is the store's value
 * in the box: a conflict answer's, or with `meanwhile` one that arrived under a changed draft; `count` numbers the questions in one open box.
 * While `saving` covers the row, `arrived` waits. `moves` counts the changes to `base` that came as a new `value`, so an older handler is known; `field` keys the input. */
interface RowState<T> { seen: T; base: T; draft: T; moves: number; field: number; fresh?: { value: T; meanwhile?: boolean; count?: number }; error?: string; saving?: boolean; arrived?: { value: T } }
/** `unchanged` is one test for a clean draft, the verb and a host re-read. `resets`: another store value drops the pick; else the draft stays. */
interface RowKind<T> { same: (a: T, b: T) => boolean; unchanged: (draft: T, base: T) => boolean; resets: boolean }
type RowHandle<T> = readonly [RowState<T>, Dispatch<SetStateAction<RowState<T>>>, RowKind<T>];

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

/** E4: the store's value changed. The base takes it, but a changed draft never follows unseen: the cashier is asked, or the pick is dropped. */
function follow<T>(state: RowState<T>, value: T, { unchanged, resets }: RowKind<T>): RowState<T> {
  const clean = unchanged(state.draft, state.base);
  if (unchanged(value, state.base)) return { ...state, seen: value, base: value, draft: clean ? value : state.draft };
  const next = { ...state, seen: value, base: value, moves: state.moves + 1 };
  // A new field: React Native gives the newest handler a key that was pressed on the old text.
  if (clean) return { ...next, draft: value, field: state.field + 1, fresh: undefined };
  // The store already holds the draft: a failed save had landed, or someone wrote the same.
  if (unchanged(state.draft, value)) return { ...next, draft: value, fresh: undefined, error: undefined };
  return { ...next, draft: resets ? value : state.draft, fresh: { value, meanwhile: true, count: (state.fresh?.count ?? 0) + 1 } };
}

/** The save that covered the row has its answer. `judge`: the answer said nothing newer about this row, so what arrived under it counts now. */
function settle<T>({ arrived, ...state }: RowState<T>, answer: Partial<RowState<T>>, judge: boolean, kind: RowKind<T>): RowState<T> {
  const next = { ...state, ...answer, saving: false };
  return judge && arrived ? follow(next, arrived.value, kind) : next;
}

function useRowState<T>(value: T | undefined, absent: T, kind: RowKind<T>): RowHandle<T> {
  const [state, setState] = useState<RowState<T>>(() => ({ seen: value ?? absent, base: value ?? absent, draft: value ?? absent, moves: 0, field: 0 }));
  if (value === undefined || kind.same(state.seen, value)) return [state, setState, kind];
  const next = state.saving ? { ...state, seen: value, arrived: { value } } : follow(state, value, kind);
  setState(next);
  return [next, setState, kind];
}

function Row({ id, title, reason, verb, conflict, error, children }: {
  id: string;
  title: string;
  reason?: string;
  verb?: { label: string; disabled: boolean; busy: boolean; onPress: () => void };
  conflict?: { text: string; fresh: readonly string[]; count?: number; locked: boolean; choose?: (keep: boolean) => void };
  error?: string;
  children: ReactNode;
}) {
  const t = useT();
  const choice = (key: string, label: string, keep: boolean) => <Button testID={`${id}-${key}`} variant="outline" disabled={conflict?.locked}
    onPress={() => conflict?.choose?.(keep)}><Text>{label}</Text></Button>;
  return <View testID={id} role="group" accessibilityLabel={title} className="gap-2 border-b border-border px-4 py-3">
    <Text className="text-sm font-medium text-muted-foreground">{title}</Text>
    {children}
    {reason ? <Text testID={`${id}-reason`} className="text-sm text-muted-foreground">{reason}</Text> : null}
    {conflict ? <View testID={`${id}-conflict`} role="alert" className="gap-1 rounded-md border border-warning/45 bg-warning-bg px-3 py-2">
      <Text className="text-sm text-foreground">{conflict.text}</Text>
      {conflict.fresh.map((line) => <Text key={line} className="text-sm font-medium text-foreground">{line}</Text>)}
      {/* A new question gets new buttons: React Native runs the newest handler at the end of a press, so one held for the last value must go. */}
      {conflict.choose ? <View key={conflict.count} className="flex-row flex-wrap gap-2 pt-1">
        {choice('use-store', t('order_edit.use_store'), false)}{choice('keep-mine', t('order_edit.keep_mine'), true)}
      </View> : null}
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
  const noteRow = useRowState(note?.value, '', NOTE);
  const customerRow = useRowState(customer?.value, NO_CUSTOMER, CUSTOMER);
  const statusRow = useRowState(status?.value, '', STATUS);
  const billingRow = useRowState(billingAddress?.value, NO_ADDRESS, ADDRESS);
  const shippingRow = useRowState(shippingAddress?.value, NO_ADDRESS, ADDRESS);
  const blocked = !!locked || pending;

  /** `carried`: the address rows a customer change writes too. */
  async function send<T>(row: OrderEditRow<T> | undefined, handle: RowHandle<T>, to: T, carried: readonly RowHandle<CustomerAddress>[]) {
    const [state, setState, kind] = handle;
    const onSave = row?.onSave;
    // `offers` again, not only `disabled`: React Native checks that at the start of a press and runs the newest handler at its end.
    if (!onSave || locked || busy.current || !offers(handle)) return;
    busy.current = true;
    setPending(true);
    // A handler drawn before the newest value sends the old `from`, so that value waits for the answer as if it came during the save.
    setState((current) => ({ ...current, ...(current.base === state.base ? {}
      : { base: state.base, arrived: { value: current.base }, ...(kind.resets ? { draft: state.draft } : {}) }), fresh: undefined, error: undefined, saving: true }));
    for (const [, setAddress] of carried) setAddress((current) => ({ ...current, saving: true }));
    let next: Partial<RowState<T>>;
    try {
      const result = await onSave({ from: state.base, to });
      if (result.kind === 'conflict') {
        // E5: the fresh value is the next `from`; status and customer reset their pick, text and address keep the draft.
        next = { base: result.fresh, fresh: { value: result.fresh }, ...(kind.resets ? { draft: result.fresh } : {}) };
      } else if (result.kind === 'refused') next = { error: result.message || t('order_edit.refused') };
      else next = { base: to };
    } catch {
      next = { error: t('order_edit.failed') };
    }
    busy.current = false;
    if (!mounted.current) return;
    setPending(false);
    setState((current) => settle(current, next, next.error !== undefined, kind));
    // Written for the new customer: a typed address was the previous customer's, so it goes.
    const written = !next.error && !next.fresh;
    for (const [, setAddress] of carried) setAddress((current) =>
      settle(current, written ? { draft: current.base, fresh: undefined, error: undefined } : {}, true, ADDRESS));
  }

  /** An edit made before the store's last change counts as made first: `follow` brings that change to it. */
  const setDraft = <T,>([drawn, setState, kind]: RowHandle<T>, draft: T) => setState((current) => (current.moves === drawn.moves ? { ...current, draft }
    : { ...follow({ ...current, base: drawn.base, draft }, current.base, kind), seen: current.seen }));
  const dirty = <T,>([state, , kind]: RowHandle<T>) => !kind.unchanged(state.draft, state.base);
  /** The store's value arrived under a changed draft that is kept: the cashier chooses before the next save. */
  const asks = <T,>([state, , kind]: RowHandle<T>) => !!state.fresh?.meanwhile && !kind.resets;
  /** The one condition for the verb and for `send`. */
  const offers = <T,>(handle: RowHandle<T>) => dirty(handle) && !asks(handle);
  const verb = <T,>(label: string, handle: RowHandle<T>, row: OrderEditRow<T>, to: T, carried: readonly RowHandle<CustomerAddress>[] = []) =>
    ({ label, disabled: blocked || !offers(handle), busy: pending, onPress: () => { void send(row, handle, to, carried); } });
  const conflictOf = <T,>(handle: RowHandle<T>, editable: boolean, lines: (value: T) => readonly string[]) => {
    const [{ fresh }, setState] = handle;
    if (!fresh || (asks(handle) && !(editable && dirty(handle)))) return undefined;
    const choose = (keep: boolean) => setState((current) => (current.fresh !== fresh ? current // drawn for an older value
      : { ...current, draft: keep ? current.draft : current.base, fresh: undefined, error: undefined }));
    return { text: t(fresh.meanwhile ? 'order_edit.changed_meanwhile' : 'order_edit.conflict'), fresh: lines(fresh.value), count: fresh.count, locked: !!locked,
      choose: asks(handle) ? choose : undefined };
  };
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
    const carried = [...(state.draft.billingAddress && billingAddress?.onSave ? [billingRow] : []),
      ...(state.draft.shippingAddress && shippingAddress?.onSave ? [shippingRow] : [])];
    rows.push(<Row key="customer" id={id('customer')} title={t('order_edit.customer')} reason={editable ? undefined : customer.reason}
      verb={editable ? verb(t('order_edit.change_customer'), customerRow, customer, state.draft, carried) : undefined}
      conflict={conflictOf(customerRow, editable, (value) => [customerText(value)])} error={state.error}>
      <Text testID={`${id('customer')}-value`} className="text-sm text-foreground">{customerText(state.base)}</Text>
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
    rows.push(<Row key={key} id={id(key)} title={t(`order_edit.${key}`)} reason={editable ? undefined : row.reason}
      verb={editable ? verb(t('common.save'), handle, row, state.draft) : undefined}
      conflict={conflictOf(handle, editable, (value) => addressLines(value, state.draft))} error={state.error}>
      {editable ? <AddressFields key={state.field} value={state.draft} onChange={(next) => setDraft(handle, next)} showEmail={showEmail} testID={`${id(key)}-fields`} disabled={!!locked} />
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
