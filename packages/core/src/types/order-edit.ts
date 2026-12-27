import { ORDER_NOTE_MAX } from '../commands';
import type { SyncContext } from './connector';
import type { OrderAddress } from './commands';
import type { CustomerTaxId } from './customers';

/** The writable fields of a stored order (ADR-100 d2). */
export type OrderEditField = 'customerNote' | 'customer' | 'billingAddress' | 'shippingAddress' | 'status';

/** `id: null` is a guest. `label` is for display only and is never compared. */
export interface OrderEditCustomer { id: string | null; label: string }

/**
 * Woo billing carries the order's email; other addresses leave it absent, and an absent email compares equal to `''`.
 * A key absent from `to` means `''`: the connector writes it as empty.
 */
export type OrderEditAddress = OrderAddress & { email?: string };

export interface OrderEditStatusOption { value: string; label: string }

export interface OrderEditStatusUnavailable { value: string; label: string; reason: string }

/** The current status, and what the connector accepts from it. */
export interface OrderEditStatus {
  value: string;
  label: string;
  options: readonly OrderEditStatusOption[];
  /** Targets this order cannot take now, each with the reason in the connector's words, shown to the cashier. Never a write target: decideOrderEdit refuses any status not in options. A value in both lists is a connector bug; the form treats it as unavailable. */
  unavailable?: readonly OrderEditStatusUnavailable[];
}

/** The value of each field. */
export interface OrderEditValues {
  customerNote: string;
  customer: OrderEditCustomer;
  billingAddress: OrderEditAddress;
  shippingAddress: OrderEditAddress;
  status: OrderEditStatus;
}

/**
 * One order as the Edit tab opens it, read fresh from the store. A field's key is present only when that field can be
 * written on this order now (ADR-100 d2). Otherwise `readOnly` may carry its value and the reason, in the connector's words.
 */
export type OrderEditSnapshot = Partial<OrderEditValues> & {
  /** The order's tax IDs, [] when it has none. Present only when the connector can write them with the customer on this order now. */
  taxIds?: CustomerTaxId[];
  readOnly?: { [K in OrderEditField]?: { value: OrderEditValues[K]; reason: string } };
  /** The connector's own concurrency token; the core never reads it. */
  revision?: string;
};

/** One field per call (ADR-100 d3). `from` is the value the edit was opened on, or the fresh value after a conflict. */
export type OrderEditChange =
  | { field: 'customerNote'; from: string; to: string }
  | {
      field: 'customer'; from: OrderEditCustomer; to: OrderEditCustomer;
      /** The picked customer's addresses, written together (v2 form.tsx:421-428). Each carries its own `from`. */
      billingAddress?: { from: OrderEditAddress; to: OrderEditAddress };
      shippingAddress?: { from: OrderEditAddress; to: OrderEditAddress };
      /** The picked customer's tax IDs, written together with the customer. Absent leaves the order's as they are. */
      taxIds?: { from: CustomerTaxId[]; to: CustomerTaxId[] };
    }
  | { field: 'billingAddress'; from: OrderEditAddress; to: OrderEditAddress }
  | { field: 'shippingAddress'; from: OrderEditAddress; to: OrderEditAddress }
  | { field: 'status'; from: string; to: string };

export type OrderEditResult =
  | { status: 'saved'; snapshot: OrderEditSnapshot }
  /** The store already held `to`; nothing was written. */
  | { status: 'already'; snapshot: OrderEditSnapshot }
  /** Nothing was written; `snapshot` is the store's fresh value. */
  | { status: 'conflict'; snapshot: OrderEditSnapshot }
  | { status: 'refused'; code: 'invalid' | 'forbidden' | 'not_found' | 'order_state'; message?: string };

/**
 * Online only (ADR-100 d5): never queued, never forced. `read` and `update` reject only for transport, auth or unexpected
 * server errors (`ConnectorUnauthorizedError` for credentials). A rejection from `update` does not prove nothing was
 * written: read again before retrying.
 */
export interface OrderEdit {
  /** Static per connector and store protocol: the Edit tab never shows a row that is not listed. */
  fields: readonly OrderEditField[];
  /** `null`: the order is not found. */
  read(context: SyncContext, orderId: string): Promise<OrderEditSnapshot | null>;
  update(context: SyncContext, orderId: string, change: OrderEditChange): Promise<OrderEditResult>;
}

/**
 * Statuses the till never writes through `orderEdit` (ADR-100 d6). The till never writes a paid or complete status
 * (ADR-090); refunded is reached only by `order.refund`; pos-open is ADR-090's reopen. The list covers the Woo and Medusa
 * statuses known today; a Vendure or Medusa status slice extends it.
 */
export const ORDER_EDIT_REFUSED_STATUSES: readonly string[] = Object.freeze(['pos-open', 'processing', 'completed', 'refunded']);

/** Whether the till refuses to write this status: trimmed, lowercased, every leading `wc-` stripped, then listed or a reopen target. */
export function isRefusedOrderEditStatus(value: string): boolean {
  const status = value.trim().toLowerCase().replace(/^(wc-)+/, '');
  return ORDER_EDIT_REFUSED_STATUSES.includes(status) || status.includes('reopen');
}

const ADDRESS_KEYS = ['firstName', 'lastName', 'company', 'address1', 'address2', 'city', 'state', 'postcode', 'country', 'phone', 'email'] as const;
/** The longest address value, in UTF-16 code units, as order.create's `OrderAddress` (#722). */
const ADDRESS_VALUE_MAX = 255;

/** Addresses compare by value; an absent key equals `''`. */
export function sameOrderEditAddress(a: OrderEditAddress, b: OrderEditAddress): boolean {
  return ADDRESS_KEYS.every((key) => (a?.[key] ?? '') === (b?.[key] ?? ''));
}

/** Compare numbers in both directions. The store may have supplied a two-letter country prefix. */
export function sameOrderEditTaxIds(a: CustomerTaxId[], b: CustomerTaxId[]): boolean {
  const numbers = (ids: CustomerTaxId[]) => ids.map(({ value }) => value.replace(/\s/g, '').toUpperCase());
  const left = numbers(a);
  const right = numbers(b);
  const covered = (xs: string[], ys: string[]) => xs.every((x) => ys.some((y) =>
    x === y || (/^[A-Z]{2}/.test(x) && x.slice(2) === y) || (/^[A-Z]{2}/.test(y) && y.slice(2) === x)));
  return covered(left, right) && covered(right, left);
}

const validAddress = (address: unknown): boolean => typeof address === 'object' && address !== null &&
  ADDRESS_KEYS.every((key) => {
    const value = (address as Record<string, unknown>)[key];
    return value === undefined || (typeof value === 'string' && value.length <= ADDRESS_VALUE_MAX);
  });

const invalid = { status: 'refused', code: 'invalid' } as const;

/** One value compared against the fresh store: `current` is undefined when the field is absent from the snapshot. */
interface Part<T> { current: T | undefined; from: T; to: T; same: (a: T, b: T) => boolean }
const part = <T>(current: T | undefined, from: T, to: T, same: (a: T, b: T) => boolean): Part<unknown> =>
  ({ current, from, to, same } as Part<unknown>);

const sameString = (a: string, b: string) => a === b;
const sameCustomer = (a: OrderEditCustomer, b: OrderEditCustomer) => a?.id === b?.id;

/**
 * Compare against the fresh store value before writing (ADR-100 d3, ADR-095's table). A resend that finds `to` does not write again.
 * Order: invalid; `not_found`; a field absent from fresh, `conflict`; every part at `to`, `already`; any part off its `from`,
 * `conflict`; status only, `to` not among `fresh.status.options`, refused `order_state`; otherwise `write`.
 * A store that moved returns the fresh snapshot rather than a refusal, so the row resets from it (ADR-100 d4).
 * A connector passes its own `fields`: then a change to an unlisted field, or a customer change carrying an unlisted
 * address part, is refused `invalid` (ADR-100 d3). Without `fields` an unlisted part is not checked here.
 * Tax IDs are not in fields. A connector indicates it can write them by including taxIds in the snapshot.
 */
export function decideOrderEdit(
  change: OrderEditChange, fresh: OrderEditSnapshot | null, fields?: readonly OrderEditField[],
): { action: 'write' } | OrderEditResult {
  const compound = change as { billingAddress?: unknown; shippingAddress?: unknown; taxIds?: unknown };
  if (change.field !== 'customer' && (compound.billingAddress !== undefined || compound.shippingAddress !== undefined || compound.taxIds !== undefined)) return invalid;
  if (fields && (!fields.includes(change.field)
    || (compound.billingAddress !== undefined && !fields.includes('billingAddress'))
    || (compound.shippingAddress !== undefined && !fields.includes('shippingAddress')))) return invalid;
  switch (change.field) {
    case 'customerNote':
      if (typeof change.to !== 'string' || change.to.length > ORDER_NOTE_MAX) return invalid;
      break;
    case 'customer': {
      const id = change.to?.id;
      if (id !== null && (typeof id !== 'string' || id === '')) return invalid;
      for (const address of [change.billingAddress, change.shippingAddress]) {
        if (address !== undefined && !validAddress(address?.to)) return invalid;
      }
      if (change.taxIds !== undefined && (!Array.isArray(change.taxIds?.to) || !change.taxIds.to.every((entry) =>
        typeof entry?.type === 'string' && entry.type.trim() && typeof entry.value === 'string' && entry.value.trim()))) return invalid;
      break;
    }
    case 'billingAddress':
    case 'shippingAddress':
      if (!validAddress(change.to)) return invalid;
      break;
    case 'status':
      if (typeof change.to !== 'string' || change.to === '' || isRefusedOrderEditStatus(change.to)) return invalid;
      break;
    default:
      return invalid;
  }
  if (fresh === null) return { status: 'refused', code: 'not_found' };

  const parts: Part<unknown>[] = [];
  switch (change.field) {
    case 'customerNote':
      parts.push(part(fresh.customerNote, change.from, change.to, sameString));
      break;
    case 'customer':
      parts.push(part(fresh.customer, change.from, change.to, sameCustomer));
      if (change.billingAddress) parts.push(part(fresh.billingAddress, change.billingAddress.from, change.billingAddress.to, sameOrderEditAddress));
      if (change.shippingAddress) parts.push(part(fresh.shippingAddress, change.shippingAddress.from, change.shippingAddress.to, sameOrderEditAddress));
      if (change.taxIds) parts.push(part(fresh.taxIds, change.taxIds.from, change.taxIds.to, sameOrderEditTaxIds));
      break;
    case 'billingAddress':
    case 'shippingAddress':
      parts.push(part(fresh[change.field], change.from, change.to, sameOrderEditAddress));
      break;
    case 'status':
      parts.push(part(fresh.status?.value, change.from, change.to, sameString));
      break;
  }

  if (parts.some((p) => p.current === undefined)) return { status: 'conflict', snapshot: fresh };
  if (parts.every((p) => p.same(p.current, p.to))) return { status: 'already', snapshot: fresh };
  if (!parts.every((p) => p.same(p.current, p.from))) return { status: 'conflict', snapshot: fresh };
  if (change.field === 'status' && !(fresh.status?.options ?? []).some((option) => option.value === change.to)) {
    return { status: 'refused', code: 'order_state' };
  }
  return { action: 'write' };
}
