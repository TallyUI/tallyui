import {
  ConnectorUnauthorizedError, decideOrderEdit, sameOrderEditTaxIds, type OrderEdit, type OrderEditAddress, type OrderEditChange, type OrderEditField,
  type OrderEditResult, type OrderEditSnapshot, type OrderEditStatus, type OrderEditValues, type SyncContext,
} from '@tallyui/core';
import { createWooCall, type Answer } from './commands/http';
import { wooTaxId } from './commands/transport';
import { fromWooTaxIds } from './customers';
import { blankPaidDate, LEDGER_NO_MONEY_STATUSES, paymentLedger } from './orders';
import { WCPOS_UUID_META_KEY } from './replication/products';
import { wooPluginSupportsOrderEdit } from './store-settings';
import { throwIfUnauthorized } from './unauthorized';

type Row = Record<string, unknown>;

/** The order fields a WCPOS 2.0.4+ store takes through a push/orders `update` (ADR-100). */
export const WOO_ORDER_EDIT_FIELDS: readonly OrderEditField[] = ['customerNote', 'customer', 'billingAddress', 'shippingAddress', 'status'];

const isRow = (value: unknown): value is Row => typeof value === 'object' && value !== null && !Array.isArray(value);
const text = (value: unknown) => (typeof value === 'string' && value.length > 0 ? value : undefined);

// Woo's address keys and the OrderEditAddress key each maps to; shipping has no email.
const WOO_ADDRESS = [
  ['first_name', 'firstName'], ['last_name', 'lastName'], ['company', 'company'], ['address_1', 'address1'],
  ['address_2', 'address2'], ['city', 'city'], ['state', 'state'], ['postcode', 'postcode'], ['country', 'country'],
  ['phone', 'phone'], ['email', 'email'],
] as const;
const addressKeys = (kind: 'billing' | 'shipping') => WOO_ADDRESS.filter(([key]) => kind === 'billing' || key !== 'email');

/** The non-empty strings of a read Woo address. */
function fromWooAddress(raw: unknown, kind: 'billing' | 'shipping'): OrderEditAddress {
  const address: OrderEditAddress = {};
  for (const [key, field] of addressKeys(kind)) {
    const value = isRow(raw) ? raw[key] : undefined;
    if (typeof value === 'string' && value.length > 0) address[field] = value;
  }
  return address;
}

/** The whole Woo address, '' for an absent key: a replacement, not a merge. */
function wooAddress(address: OrderEditAddress, kind: 'billing' | 'shipping'): Record<string, string> {
  return Object.fromEntries(addressKeys(kind).map(([key, field]) => [key, address[field] ?? '']));
}

const STATUS_LABELS: Record<string, string> = { pending: 'Pending payment', 'on-hold': 'On hold', cancelled: 'Cancelled' };
const option = (value: string) => ({ value, label: STATUS_LABELS[value] });

function ledgerBlock(row: Row): null | 'money' | 'in_motion' | 'unreadable' {
  const entries = Array.isArray(row.meta_data) ? row.meta_data.filter((meta) => isRow(meta) && meta.key === '_wcpos_payments') : [];
  // paymentLedger reads the first entry only; a second one could hold money the first does not show.
  if (entries.length > 1) return 'unreadable';
  const ledger = paymentLedger(row.meta_data);
  if (ledger.present) {
    if (ledger.payments === null) return 'unreadable';
    if (!ledger.payments.every((payment): payment is { status: string } => isRow(payment) && typeof payment.status === 'string')) return 'unreadable';
    if (ledger.payments.some(({ status }) => status === 'pending' || status === 'authorized')) return 'in_motion';
    if (ledger.payments.some((payment) => !LEDGER_NO_MONEY_STATUSES.has(payment.status))) return 'money';
  }
  return null;
}

function attemptBlock(row: Row): null | 'in_motion' | 'unreadable' {
  const entries = Array.isArray(row.meta_data) ? row.meta_data.filter((meta) => isRow(meta) && meta.key === '_wcpos_gateway_attempts') : [];
  if (!entries.length) return null;
  if (entries.length > 1) return 'unreadable';
  let value: unknown = entries[0].value;
  if (value === '') return null;
  if (typeof value === 'string') {
    try { value = JSON.parse(value); } catch { return 'unreadable'; }
  }
  if (!isRow(value)) return 'unreadable';
  if (!('attempts' in value)) return null;
  if (!isRow(value.attempts)) return 'unreadable';
  const attempts = Object.values(value.attempts);
  // Stock WCPOS reads an entry only when it is an object with a string fate (Attempts::of); anything else is unreadable here.
  if (!attempts.every((entry): entry is Row => isRow(entry) && typeof entry.fate === 'string')) return 'unreadable';
  return attempts.some((entry) => entry.awaiting != null) ? 'in_motion' : null;
}

/** ADR-100 condition 4 follows settle's unpaid rule; the store's own rule is Ledger::balance() and Sale_State::has_money(). */
function cancelBlock(row: Row): null | 'money' | 'in_motion' | 'unreadable' {
  const block = ledgerBlock(row);
  if (block !== null) return block;
  if (!blankPaidDate(row.date_paid) || !blankPaidDate(row.date_paid_gmt)) return 'money';
  if (text(row.transaction_id) || (Array.isArray(row.refunds) && row.refunds.length > 0)) return 'money';
  return null;
}

function posUuid(row: Row): string | undefined {
  const entry = Array.isArray(row.meta_data) ? row.meta_data.find((meta) => isRow(meta) && meta.key === WCPOS_UUID_META_KEY) : undefined;
  const uuid = isRow(entry) ? text(entry.value) : undefined;
  return uuid && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(uuid) ? uuid : undefined;
}

// WCPOS hides keys it owns from tax_ids (#3407). Another plugin can change their values
// without moving the order revision, so include those numbers in the snapshot.
function orderTaxIds(row: Row) {
  const ids = fromWooTaxIds(row.tax_ids);
  const meta = Array.isArray(row.meta_data) ? row.meta_data.filter(isRow) : [];
  const owned = meta.find((entry) => entry.key === '_wcpos_tax_ids_owned_keys')?.value;
  if (!Array.isArray(owned)) return ids;
  for (const entry of meta) {
    if (typeof entry.key !== 'string' || !owned.includes(entry.key)) continue;
    const raw = isRow(entry.value) ? entry.value.vat_number : entry.value;
    const value = typeof raw === 'string' ? raw.trim() : Number.isFinite(raw) ? String(raw) : '';
    if (!value) continue;
    const id = { type: 'other', value };
    if (!ids.some((listed) => sameOrderEditTaxIds([listed], [id]))) ids.push(id);
  }
  return ids;
}

/** One wc/v3 order row as the Edit tab opens it: only what this order can take now is writable. */
function toSnapshot(row: Row, revision: unknown, version: unknown): OrderEditSnapshot {
  const billing = isRow(row.billing) ? row.billing : {};
  const customerId = Number(row.customer_id);
  const name = `${text(billing.first_name) ?? ''} ${text(billing.last_name) ?? ''}`.trim();
  const value = typeof row.status === 'string' ? row.status.replace(/^wc-/, '') : '';
  const label = STATUS_LABELS[value] ?? value;
  const values: Omit<OrderEditValues, 'status'> = {
    customerNote: typeof row.customer_note === 'string' ? row.customer_note : '',
    customer: Number.isInteger(customerId) && customerId > 0
      ? { id: String(customerId), label: name || text(billing.email) || `#${customerId}` }
      : { id: null, label: 'Guest' },
    billingAddress: fromWooAddress(row.billing, 'billing'),
    shippingAddress: fromWooAddress(row.shipping, 'shipping'),
  };
  const readOnlyStatus: OrderEditStatus = { value, label, options: [] };
  const snapshot: OrderEditSnapshot = text(revision) ? { revision: revision as string } : {};
  // Never a push without the revision and the POS id, nor to a store without the update push (ADR-100 condition 2).
  const blocked = !wooPluginSupportsOrderEdit(version) ? 'Needs WooCommerce POS 2.0.4 or later'
    : !text(revision) ? 'The store sent no revision for this order'
      : !posUuid(row) ? 'The store sent no POS id for this order' : undefined;
  if (blocked) {
    snapshot.readOnly = {
      customerNote: { value: values.customerNote, reason: blocked }, customer: { value: values.customer, reason: blocked },
      billingAddress: { value: values.billingAddress, reason: blocked }, shippingAddress: { value: values.shippingAddress, reason: blocked },
      status: { value: readOnlyStatus, reason: blocked },
    };
    return snapshot;
  }
  Object.assign(snapshot, values);
  if (Array.isArray(row.tax_ids)) snapshot.taxIds = orderTaxIds(row);
  if (value !== 'pending' && value !== 'on-hold') {
    snapshot.readOnly = { status: { value: readOnlyStatus, reason: value === 'pos-open' ? 'Open on a till' : `Not editable from ${label}` } };
    return snapshot;
  }
  // Reopening from the order view belongs to ADR-090, not orderEdit: never trigger stock WCPOS's reopen-on-pending here.
  const completed = Array.isArray(row.meta_data) && row.meta_data.some((meta) => isRow(meta) && (meta.key === '_wcpos_completed_at' || meta.key === '_wcpos_completions'));
  let options = completed ? [option('on-hold')] : [option('pending'), option('on-hold')];
  const unavailable = completed ? [{ ...option('pending'), reason: 'Reopen the sale on the till' }] : [];
  // Stock WCPOS completes a sale with a ledger row or an awaiting attempt when it moves to the gateway's POS status, which may be on-hold (#1714).
  const origin = ledgerBlock(row) ?? attemptBlock(row);
  if (value === 'pending' && origin !== null) {
    options = options.filter((target) => target.value !== 'on-hold');
    unavailable.push({ ...option('on-hold'), reason: {
      money: 'Finish the sale on the till', in_motion: 'Payment in progress. Finish or cancel it first.', unreadable: "Can't check payments",
    }[origin] });
  }
  // Stock WCPOS cancels an order with captured money, so Cancelled is offered only when the payments show none (condition 4).
  const block = cancelBlock(row);
  if (block === null) options.push(option('cancelled'));
  else unavailable.push({ ...option('cancelled'), reason: {
    in_motion: 'Payment in progress. Finish or cancel it first.', money: 'Refund the payment first', unreadable: "Can't check payments",
  }[block] });
  if (!options.length) {
    const reason = unavailable.find((target) => target.value === 'on-hold')!.reason;
    snapshot.readOnly = { status: { value: readOnlyStatus, reason } };
    return snapshot;
  }
  snapshot.status = { value, label, options, ...(unavailable.length ? { unavailable } : {}) };
  return snapshot;
}

/** The wire payload of one change: the customer's addresses and tax IDs can travel with the customer. */
function payload(change: OrderEditChange): Row {
  switch (change.field) {
    case 'customerNote': return { customer_note: change.to };
    case 'customer': return {
      customer_id: change.to.id === null ? 0 : Number(change.to.id),
      ...(change.billingAddress ? { billing: wooAddress(change.billingAddress.to, 'billing') } : {}),
      ...(change.shippingAddress ? { shipping: wooAddress(change.shippingAddress.to, 'shipping') } : {}),
      ...(change.taxIds ? { tax_ids: change.taxIds.to.map((id) => ({
        ...(id.label !== undefined ? { label: id.label } : {}), ...wooTaxId(id),
      })) } : {}),
    };
    case 'billingAddress': return { billing: wooAddress(change.to, 'billing') };
    case 'shippingAddress': return { shipping: wooAddress(change.to, 'shipping') };
    case 'status': return { status: change.to };
  }
}

const isConflict = (answer: Answer) => answer.status === 409 && isRow(answer.body) && answer.body.code === 'woo_rxdb_sync_conflict';
const ORDER_STATE_CODES = ['wcpos_status_not_pushable', 'wcpos_money_in_motion', 'reopen_required', 'wcpos_currency_locked', 'wcpos_tax_location_locked'];
const failed = (what: string) => new Error(`connector-woocommerce: order edit write failed (${what})`);

/** Any answer other than a stale-revision 409. Only the store's known refusals are terminal; the rest throws, never queued. */
function answerResult(answer: Answer, version: unknown): OrderEditResult {
  const { status } = answer;
  const body = isRow(answer.body) ? answer.body : {};
  const code = text(body.code);
  const message = typeof body.message === 'string' ? { message: body.message.slice(0, 200) } : {};
  if (status >= 200 && status < 300) {
    if (status === 200 && isRow(body.document) && typeof body.currentRevision === 'string') {
      return { status: 'saved', snapshot: toSnapshot(body.document, body.currentRevision, version) };
    }
    throw failed(`HTTP ${status}`);
  }
  if (status === 401) throw new ConnectorUnauthorizedError(`WooCommerce order edit: HTTP ${status}`, 401);
  if (status === 403 || code === 'rest_forbidden' || code === 'woocommerce_rest_cannot_edit') return { status: 'refused', code: 'forbidden', ...message };
  if (status === 404 && code === 'woo_rxdb_sync_record_not_found') return { status: 'refused', code: 'not_found' };
  if (status === 422 && code && ORDER_STATE_CODES.includes(code)) return { status: 'refused', code: 'order_state', ...message };
  if (status === 400 || status === 422) return { status: 'refused', code: 'invalid', ...message };
  throw failed(code ?? `HTTP ${status}`);
}

function newWooId(): string {
  if (!globalThis.crypto?.getRandomValues) throw new Error('connector-woocommerce: no random source');
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/**
 * WCPOS 2.0.4+: reads an order through the wcpos/v2 orders proxy and writes one field per call with an `update` push to
 * push/orders, compare-and-set on its `_rxdb_revision`, never forced, never queued (ADR-100).
 */
export function createWooOrderEdit(options?: { newId?: () => string }): OrderEdit {
  const newId = options?.newId ?? newWooId;

  const readRow = async (context: SyncContext, orderId: string) => {
    if (!/^[1-9]\d*$/.test(orderId)) return null;
    const get = (path: string) => (context.fetch ?? globalThis.fetch)(`${context.baseUrl}/${path}`, {
      method: 'GET', headers: context.headers, signal: context.signal,
    });
    const readFailed = (status: number) => new Error(`connector-woocommerce: order edit read failed (HTTP ${status})`);
    // `undefined` only for a store that answered without a version; no answer says nothing about the store, so it throws.
    const readVersion = async (): Promise<unknown> => {
      let site: Response;
      try {
        site = await get('site');
      } catch {
        throw readFailed(0);
      }
      throwIfUnauthorized(site, 'site');
      if (!site.ok) throw readFailed(site.status);
      const body: unknown = await site.json().catch(() => { throw readFailed(site.status); });
      return isRow(body) ? body.wcpos_version : undefined;
    };
    const readOrders = async (): Promise<unknown> => {
      let response: Response;
      try {
        response = await get(`orders?include=${orderId}&per_page=1`);
      } catch {
        throw readFailed(0);
      }
      throwIfUnauthorized(response, 'orders');
      if (!response.ok) throw readFailed(response.status);
      return response.json().catch(() => { throw readFailed(response.status); });
    };
    const [site, orders] = await Promise.allSettled([readVersion(), readOrders()]);
    if (site.status === 'rejected' || orders.status === 'rejected') {
      // Both have ended, so the error does not depend on which came first: a refused sign-in, else the orders' own, else the site's.
      const errors: unknown[] = [orders, site].flatMap((read) => (read.status === 'rejected' ? [read.reason] : []));
      throw errors.find((error) => error instanceof ConnectorUnauthorizedError) ?? errors[0];
    }
    const [version, body] = [site.value, orders.value];
    const row = Array.isArray(body) ? body.find((entry): entry is Row => isRow(entry) && String(entry.id) === orderId) : undefined;
    if (!row) return null;
    return { snapshot: toSnapshot(row, row._rxdb_revision, version), uuid: posUuid(row), version };
  };

  return {
    fields: WOO_ORDER_EDIT_FIELDS,
    read: async (context, orderId) => (await readRow(context, orderId))?.snapshot ?? null,
    async update(context, orderId, change) {
      // Woo shipping has no email: a value its table has no key for is refused, never dropped. A customer id the store
      // cannot hold is not sent.
      const shipping = change.field === 'shippingAddress' ? change.to : change.field === 'customer' ? change.shippingAddress?.to : undefined;
      const kept = addressKeys('shipping').map(([, field]) => field as string);
      if (shipping && Object.entries(shipping).some(([field, value]) => !kept.includes(field) && text(value))) return { status: 'refused', code: 'invalid' };
      if (change.field === 'customer' && change.to?.id !== null && !/^[1-9]\d*$/.test(String(change.to?.id))) return { status: 'refused', code: 'invalid' };
      const fresh = await readRow(context, orderId);
      const decision = decideOrderEdit(change, fresh?.snapshot ?? null, WOO_ORDER_EDIT_FIELDS);
      if (!('action' in decision)) return decision;
      const { uuid, version } = fresh!;
      const revision = fresh!.snapshot.revision;
      if (!uuid || !revision) throw failed('no revision');
      const { call } = createWooCall({ baseUrl: context.baseUrl, getHeaders: () => context.headers, fetch: context.fetch });
      const push = (recordId: string, baseRevision: string) => call('push/orders', { method: 'POST',
        body: { mutationId: newId(), operation: 'update', collection: 'orders', recordId, baseRevision, payload: payload(change) } });
      const answer = await push(uuid, revision);
      if (!isConflict(answer)) return answerResult(answer, version);
      // WCPOS 2.0.11 omits tax_ids from the 409's current record, so read the full order after each conflict.
      const current = await readRow(context, orderId);
      const again = decideOrderEdit(change, current?.snapshot ?? null, WOO_ORDER_EDIT_FIELDS);
      if (!('action' in again)) return again;
      if (!current?.uuid || !current.snapshot.revision) throw failed('no revision');
      const retried = await push(current.uuid, current.snapshot.revision);
      if (!isConflict(retried)) return answerResult(retried, current.version);
      const latest = await readRow(context, orderId);
      return latest ? { status: 'conflict', snapshot: latest.snapshot } : { status: 'refused', code: 'not_found' };
    },
  };
}

export const wooOrderEdit: OrderEdit = createWooOrderEdit();
