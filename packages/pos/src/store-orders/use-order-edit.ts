import { useCallback, useEffect, useRef, useState } from 'react';
import { sameOrderEditTaxIds } from '@tallyui/core';
import type {
  CustomerTaxId, OrderEdit, OrderEditAddress, OrderEditChange, OrderEditCustomer, OrderEditField, OrderEditSnapshot, OrderEditStatus,
  OrderEditStatusOption, OrderEditStatusUnavailable, StoreOrder, SyncContext, TallyConnector,
} from '@tallyui/core';
import { orderEditLock, type OrderEditLock } from '../reopen/order-edit-lock';

/** One store answer, as OrderEditForm's OrderEditSaveResult (structurally equal; pos does not import components). */
export type OrderEditSaveOutcome<T> =
  | { kind: 'saved' } | { kind: 'already' } | { kind: 'conflict'; fresh: T } | { kind: 'refused'; message?: string };

/** One row, as OrderEditForm's OrderEditRow. */
export interface OrderEditRowProps<T> {
  value: T;
  onSave?: (change: { from: T; to: T }) => Promise<OrderEditSaveOutcome<T>>;
  reason?: string;
}

/** What the host's picker hands the customer row: the customer, and the addresses the order takes with it (absent: left as they are). */
type CustomerPick = OrderEditCustomer & { billingAddress?: OrderEditAddress; shippingAddress?: OrderEditAddress; taxIds?: CustomerTaxId[] };

/** Spread into <OrderEditForm>. The customer row has no picker: the host adds `renderPicker`. */
export interface OrderEditFormRows {
  note?: OrderEditRowProps<string>;
  customer?: Omit<OrderEditRowProps<CustomerPick>, 'value'> & { value: OrderEditCustomer; taxIds?: CustomerTaxId[]; taxIdsDiffer?: true };
  billingAddress?: OrderEditRowProps<OrderEditAddress> & { showEmail: boolean };
  shippingAddress?: OrderEditRowProps<OrderEditAddress>;
  status?: OrderEditRowProps<string> & { label: string; options: readonly OrderEditStatusOption[]; unavailable?: readonly OrderEditStatusUnavailable[] };
  locked?: OrderEditLock;
}

export type OrderEditView =
  | { kind: 'none' } // no Edit tab
  | { kind: 'reading' }
  | { kind: 'read_failed'; error: unknown }
  | { kind: 'not_found' }
  | { kind: 'open'; form: OrderEditFormRows };

export interface UseOrderEditOptions {
  connector: Pick<TallyConnector, 'orderEdit' | 'getOrders'> | undefined;
  context: SyncContext | null;
  orderId: string;
  /** The order the host already read for this id; taken once per orderId. Absent: the hook reads it with getOrders. */
  order?: StoreOrder;
  /** orderEditLock's inputs other than storeOrderId. */
  lock: Omit<Parameters<typeof orderEditLock>[0], 'storeOrderId'>;
}

export interface UseOrderEditResult {
  edit: OrderEditView;
  /** The order for the View tab: `options.order`, then each re-read. null until the first read lands, or when it found nothing. */
  order: StoreOrder | null;
  /** The last read of `order`. 'failed': it threw, timed out, did not return the order, or its run ended under it; `order` is the one before it. */
  orderRead: 'idle' | 'reading' | 'failed';
  /** Reads the snapshot and the order again. */
  refresh: () => void;
}

/**
 * How long a connector's read or write may take before the hook stops waiting, as useProductEdit (#1515).
 * 15 s covers a slow admin API round trip on a poor till connection. An answer after that is ignored.
 */
const ORDER_EDIT_WAIT_MS = 15_000;

function withinWait<T>(run: () => Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const expiry = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('The store did not answer within 15 seconds.')), ORDER_EDIT_WAIT_MS);
  });
  return Promise.race([run(), expiry]).finally(() => clearTimeout(timer));
}

/**
 * Fields the View tab shows or the store may recalculate totals from (front desk P5, 3 Dec 2026); StoreOrder carries no
 * note, so a note save re-reads nothing.
 */
const VIEW_FIELDS: readonly OrderEditField[] = ['customer', 'billingAddress', 'shippingAddress', 'status'];

/** One run: the inputs it reads with. Answers are kept only while it is the live run. */
interface Run {
  connector: Pick<TallyConnector, 'orderEdit' | 'getOrders'>;
  orderEdit: OrderEdit;
  context: SyncContext;
  orderId: string;
}

type Snapshot =
  | { kind: 'reading' } | { kind: 'read_failed'; error: unknown } | { kind: 'not_found' } | { kind: 'open'; snapshot: OrderEditSnapshot };

interface Viewed { orderId: string; order: StoreOrder | null; read: UseOrderEditResult['orderRead'] }

/** The field's value in `snapshot`, else its read-only value, else `from`; for status, the status value. */
function freshOf(snapshot: OrderEditSnapshot, field: OrderEditField, from: unknown): unknown {
  const value = snapshot[field] ?? snapshot.readOnly?.[field]?.value;
  if (value === undefined) return from;
  return field === 'status' ? (value as OrderEditStatus).value : value;
}

/**
 * A customer save: the customer alone in `from` and `to`, plus each address the pick carries that the connector lists and
 * `snapshot` has writable, from the snapshot's own address. An address that is not sent has no key; `{}` clears it.
 */
function customerChange(from: CustomerPick, to: CustomerPick, snapshot: OrderEditSnapshot, fields: readonly OrderEditField[]): OrderEditChange {
  const change: Extract<OrderEditChange, { field: 'customer' }> = {
    field: 'customer', from: { id: from.id, label: from.label }, to: { id: to.id, label: to.label },
  };
  for (const key of ['billingAddress', 'shippingAddress'] as const) {
    const picked = to[key];
    const current = snapshot[key];
    if (!picked || !current || !fields.includes(key)) continue;
    const address = { ...picked };
    // A customer record often has an email on both addresses, but an order's shipping has none: Woo refuses the whole change.
    if (key === 'shippingAddress') delete address.email;
    change[key] = { from: current, to: address };
  }
  const pickedIds = to.taxIds ?? (to.id === null ? [] : undefined);
  if (pickedIds && snapshot.taxIds) change.taxIds = { from: snapshot.taxIds, to: pickedIds };
  return change;
}

type SentTaxIds = Map<string | null, { exact: CustomerTaxId[] } | { stray: CustomerTaxId[] }>;

function taxIdsInDoubt({ customer, taxIds }: OrderEditSnapshot, sent: SentTaxIds): boolean {
  if (!customer || !taxIds) return false;
  const entry = sent.get(customer.id);
  if (!entry) return false;
  if ('exact' in entry) return !sameOrderEditTaxIds(taxIds, entry.exact);
  return entry.stray.some((a) => taxIds.some((b) => sameOrderEditTaxIds([a], [b])));
}

/**
 * Wires a connector's `orderEdit` (ADR-100) to OrderEditForm: rows from the edit snapshot, one `update` per save, the
 * `orderEditLock` lock, and the order the View tab shows, read again with `getOrders` after a save on a VIEW_FIELDS field
 * before that save resolves. Writes nothing locally.
 */
export function useOrderEdit({ connector, context, orderId, order: given, lock }: UseOrderEditOptions): UseOrderEditResult {
  const active = !!(connector?.orderEdit && connector.getOrders && context);
  const live = useRef<Run | null>(null);
  const taxIds = useRef<{ sent: SentTaxIds; known: Map<string | null, CustomerTaxId[]> }>({ sent: new Map(), known: new Map() });
  const givenRef = useRef(given);
  givenRef.current = given;
  const shown = useRef(orderId);
  shown.current = orderId;
  const [state, setState] = useState<{ run: Run; snapshot: Snapshot } | null>(null);
  const [viewedState, setViewed] = useState<Viewed>(() => ({ orderId, order: given ?? null, read: active && !given ? 'reading' : 'idle' }));

  let viewed = viewedState;
  if (viewed.orderId !== orderId) {
    // A new order id takes `options.order` once, as the first render did.
    viewed = { orderId, order: given ?? null, read: active && !given ? 'reading' : 'idle' };
    setViewed(viewed);
  }

  const snapSeq = useRef(0);
  const readSnapshot = useCallback(async (run: Run, phase: boolean) => {
    // An ended run's read could only stale-drop the live run's own read.
    if (live.current !== run) return;
    const mine = ++snapSeq.current;
    if (phase) setState({ run, snapshot: { kind: 'reading' } });
    let next: Snapshot;
    try {
      const snapshot = await withinWait(() => run.orderEdit.read(run.context, run.orderId));
      next = snapshot ? { kind: 'open', snapshot } : { kind: 'not_found' };
    } catch (error) {
      next = { kind: 'read_failed', error };
    }
    if (live.current !== run || snapSeq.current !== mine) return;
    // The re-read after a save that threw never closes an open form: what the cashier typed is still in it.
    setState((current) => (!phase && next.kind === 'read_failed' && current?.run === run && current.snapshot.kind === 'open'
      ? current : { run, snapshot: next }));
  }, []);

  // The newest order read wins: a save's re-read starts after every earlier read, so an older answer never replaces it.
  const seq = useRef(0);
  const readOrder = useCallback(async (run: Run) => {
    // The view has moved to another order: this read could only stale-drop the shown order's own read.
    if (shown.current !== run.orderId) return;
    const mine = ++seq.current;
    const own = (update: (current: Viewed) => Viewed) =>
      setViewed((current) => (current.orderId === run.orderId ? update(current) : current));
    // Only the live run's newest read marks or settles `read`; a dropped read leaves it to the read that is newer.
    if (live.current === run && seq.current === mine) own((current) => ({ ...current, read: 'reading' }));
    let found: StoreOrder | undefined;
    try {
      const orders = await withinWait(() => run.connector.getOrders!(run.context, [run.orderId]));
      found = orders.find((order) => order.id === run.orderId);
    } catch {
      found = undefined;
    }
    if (seq.current !== mine) return;
    // The run ended under this read (new connector or context): its answer is not applied, so what is shown may be stale.
    if (live.current !== run) {
      own((current) => (current.read === 'reading' || current.read === 'idle' ? { ...current, read: 'failed' } : current));
      return;
    }
    own((current) => (found ? { ...current, order: found, read: 'idle' } : { ...current, read: 'failed' }));
  }, []);

  useEffect(() => {
    const orderEdit = connector?.orderEdit;
    if (!orderEdit || !connector.getOrders || !context) return;
    const run: Run = { connector, orderEdit, context, orderId };
    live.current = run;
    void readSnapshot(run, true);
    if (!givenRef.current) void readOrder(run);
    return () => {
      live.current = null;
      taxIds.current = { sent: new Map(), known: new Map() };
      // A read cut short by the run's end did not land: `order` is the one before it.
      setViewed((current) => (current.orderId === run.orderId && current.read === 'reading' ? { ...current, read: 'failed' } : current));
    };
  }, [connector, context, orderId, readSnapshot, readOrder]);

  const result = { order: viewed.order, orderRead: viewed.read };
  const refresh = useCallback(() => {
    const now = live.current;
    if (!now) return;
    void readSnapshot(now, true);
    void readOrder(now);
  }, [readSnapshot, readOrder]);
  if (!active) return { edit: { kind: 'none' }, ...result, refresh };

  // A snapshot from another run is stale: the current run is only starting.
  const open = state && state.run.connector === connector && state.run.context === context && state.run.orderId === orderId ? state : null;
  if (!open || open.snapshot.kind === 'reading') return { edit: { kind: 'reading' }, ...result, refresh };
  if (open.snapshot.kind !== 'open') return { edit: open.snapshot, ...result, refresh };
  const { run, snapshot: { snapshot } } = open;

  function saver<T>(field: OrderEditField) {
    return async ({ from, to }: { from: T; to: T }): Promise<OrderEditSaveOutcome<T>> => {
      const view = VIEW_FIELDS.includes(field);
      const change = field === 'customer'
        ? customerChange(from as CustomerPick, to as CustomerPick, snapshot, run.orderEdit.fields)
        : { field, from, to } as OrderEditChange;
      const { sent, known } = taxIds.current;
      const customer = change.field === 'customer' && live.current === run ? change : undefined;
      const previous = customer && sent.get(customer.to.id);
      function rememberTaxIds(ids: CustomerTaxId[] | undefined) {
        if (!customer) return;
        if (snapshot.customer && ids && !taxIdsInDoubt({ ...snapshot, taxIds: ids }, sent)) {
          known.set(snapshot.customer.id, ids);
        }
        if (customer.taxIds) {
          sent.set(customer.to.id, { exact: customer.taxIds.to });
          known.set(customer.to.id, customer.taxIds.to);
        } else if (customer.to.id !== snapshot.customer?.id) {
          const theirs = known.get(customer.to.id);
          const stray = (ids ?? []).filter((a) => !theirs?.some((b) => sameOrderEditTaxIds([a], [b])));
          sent.set(customer.to.id, { stray });
        }
      }
      rememberTaxIds(snapshot.taxIds);
      let answer;
      try {
        answer = await withinWait(() => run.orderEdit.update(run.context, run.orderId, change));
      } catch (error) {
        // A rejection does not prove nothing was written (ADR-100): read again before the cashier retries.
        void readSnapshot(run, false);
        if (view) void readOrder(run);
        throw error;
      }
      if (customer) {
        if (answer.status === 'refused' || answer.status === 'conflict') {
          if (previous) sent.set(customer.to.id, previous);
          else sent.delete(customer.to.id);
        } else {
          if (answer.status === 'saved' && answer.snapshot.taxIds && customer.to.id !== null && customer.to.id !== snapshot.customer?.id && !(to as CustomerPick).taxIds) {
            // No tax IDs were sent, so the store did not compare them: the answer can hold newer ones than the screen did.
            rememberTaxIds(answer.snapshot.taxIds);
          }
          for (const id of sent.keys()) if (id !== customer.to.id) sent.delete(id);
        }
      }
      if (answer.status === 'refused') {
        // The order is gone at the store: as new as any saved answer, so a read started before it cannot reopen the form.
        if (answer.code === 'not_found' && live.current === run) {
          ++snapSeq.current;
          setState({ run, snapshot: { kind: 'not_found' } });
        }
        return answer.message === undefined ? { kind: 'refused' } : { kind: 'refused', message: answer.message };
      }
      // The newest snapshot wins: a save's answer is newer than any read started before it.
      if (live.current === run) ++snapSeq.current;
      if (live.current === run) setState({ run, snapshot: { kind: 'open', snapshot: answer.snapshot } });
      if (view) await readOrder(run);
      if (answer.status === 'conflict') return { kind: 'conflict', fresh: freshOf(answer.snapshot, field, change.from) as T };
      return { kind: answer.status };
    };
  }

  // A key in the snapshot is writable now; `readOnly` gives a value and reason; neither makes no row (ADR-100 d2).
  const form: OrderEditFormRows = {};
  for (const field of run.orderEdit.fields) {
    const writable = snapshot[field] !== undefined;
    const readOnly = snapshot.readOnly?.[field];
    const value = writable ? snapshot[field] : readOnly?.value;
    if (value === undefined) continue;
    const row = <T>(shown: T): OrderEditRowProps<T> =>
      (writable ? { value: shown, onSave: saver<T>(field) } : { value: shown, reason: readOnly?.reason });
    switch (field) {
      case 'customerNote':
        form.note = row(value as string);
        break;
      case 'customer':
        form.customer = row(value as OrderEditCustomer);
        if (snapshot.taxIds) form.customer.taxIds = snapshot.taxIds;
        if (taxIdsInDoubt(snapshot, taxIds.current.sent)) form.customer.taxIdsDiffer = true;
        break;
      case 'billingAddress':
        form.billingAddress = { ...row(value as OrderEditAddress), showEmail: (value as OrderEditAddress).email !== undefined };
        break;
      case 'shippingAddress':
        form.shippingAddress = row(value as OrderEditAddress);
        break;
      case 'status': {
        const status = value as OrderEditStatus;
        form.status = writable
          ? { ...row(status.value), label: status.label, options: status.options,
            ...(status.unavailable !== undefined ? { unavailable: status.unavailable } : {}) }
          : { ...row(status.value), label: status.label, options: [] };
        break;
      }
    }
  }
  const locked = orderEditLock({ ...lock, storeOrderId: orderId });
  if (locked) form.locked = locked;
  return { edit: { kind: 'open', form }, ...result, refresh };
}
