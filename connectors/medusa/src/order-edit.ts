import { ConnectorUnauthorizedError, decideOrderEdit, noResponse, type OrderEdit, type OrderEditField, type OrderEditSnapshot, type SyncContext } from '@tallyui/core';
import { ADDRESS_FIELDS, toAddress } from './customers';

export const MEDUSA_ORDER_EDIT_FIELDS: readonly OrderEditField[] = ['billingAddress', 'shippingAddress', 'status'];

const addressKeys = { billingAddress: 'billing_address', shippingAddress: 'shipping_address' } as const;
const canceledReason = "Canceled orders can't be edited";
const statusLabels = new Map([
  ['pending', 'Pending'], ['completed', 'Completed'], ['canceled', 'Canceled'], ['draft', 'Draft'],
  ['archived', 'Archived'], ['requires_action', 'Requires action'],
]);

async function request(context: SyncContext, orderId: string, body?: object) {
  const url = `${context.baseUrl}/admin/orders/${encodeURIComponent(orderId)}`;
  const response = await (context.fetch ?? globalThis.fetch)(body ? url : `${url}?fields=id,status,billing_address.*,shipping_address.*`, {
    ...(body ? { method: 'POST', headers: { ...context.headers, 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
      : { method: 'GET', headers: context.headers }),
    signal: context.signal,
  }).catch(noResponse);
  if (response.status === 401 || (!body && response.status === 403)) {
    throw new ConnectorUnauthorizedError(`Medusa rejected the credentials (HTTP ${response.status})`, response.status);
  }
  return response;
}

async function snapshot(response: Response): Promise<OrderEditSnapshot> {
  const order = (await response.json())?.order;
  if (!order || typeof order !== 'object' || Array.isArray(order)) throw new Error('Medusa order edit: unexpected response');
  const status: string = order.status;
  const readOnly: NonNullable<OrderEditSnapshot['readOnly']> = {
    status: { value: { value: status, label: statusLabels.get(status) ?? status, options: [] }, reason: 'Change the status in Medusa Admin' },
  };
  const result: OrderEditSnapshot = { readOnly };
  for (const field of ['billingAddress', 'shippingAddress'] as const) {
    const raw = order[addressKeys[field]];
    const value = raw ? toAddress(raw) : {};
    if (status === 'canceled') readOnly[field] = { value, reason: canceledReason };
    else if (!raw) readOnly[field] = { value, reason: field === 'billingAddress' ? 'No billing address on this order' : 'No shipping address on this order' };
    else result[field] = value;
  }
  return result;
}

async function read(context: SyncContext, orderId: string) {
  const response = await request(context, orderId);
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`Medusa order edit: HTTP ${response.status}`);
  return snapshot(response);
}

export const medusaOrderEdit: OrderEdit = {
  fields: MEDUSA_ORDER_EDIT_FIELDS,
  read,
  async update(context, orderId, change) {
    const address = change.field === 'billingAddress' || change.field === 'shippingAddress' ? change : undefined;
    if (address?.to?.email) return { status: 'refused', code: 'invalid' };
    const fresh = await read(context, orderId);
    if (fresh?.readOnly?.status?.value.value === 'canceled') return { status: 'refused', code: 'order_state', message: canceledReason };
    const decision = decideOrderEdit(change, fresh, MEDUSA_ORDER_EDIT_FIELDS);
    if (!('action' in decision)) return decision;
    if (!address) return { status: 'refused', code: 'invalid' };
    if ((address.to.country ?? '').trim().toLowerCase() !== (fresh?.[address.field]?.country ?? '').trim().toLowerCase()) {
      return { status: 'refused', code: 'invalid', message: "Medusa can't change an order's country" };
    }
    const fields = ADDRESS_FIELDS.filter(([key]) => key !== 'country').map(([key, field]) => [field, address.to[key] ?? '']);
    const response = await request(context, orderId, { [addressKeys[address.field]]: Object.fromEntries(fields) });
    if (response.status === 200) return { status: 'saved', snapshot: await snapshot(response) };
    if ([400, 403, 404].includes(response.status)) {
      const body = await response.json();
      if (response.status === 400) return { status: 'refused', code: 'invalid', message: body.message.slice(0, 200) };
      return { status: 'refused', code: response.status === 403 ? 'forbidden' : 'not_found' };
    }
    throw new Error(`Medusa order edit: HTTP ${response.status}`);
  },
};
