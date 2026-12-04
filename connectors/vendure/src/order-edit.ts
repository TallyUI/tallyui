import { ConnectorUnauthorizedError, decideOrderEdit, type OrderEdit, type OrderEditField, type OrderEditSnapshot, type SyncContext } from '@tallyui/core';
import { gql, VendureApiError } from './replication/products';

export const VENDURE_ORDER_EDIT_FIELDS: readonly OrderEditField[] = ['billingAddress', 'shippingAddress', 'status'];

// The way back runs even after the caller gave up, so it gets its own time limit instead of the caller's signal.
const WAY_BACK_TIMEOUT_MS = 30_000;
const ADDR = 'fullName company streetLine1 streetLine2 city province postalCode countryCode phoneNumber';
const ORDER = `id state nextStates totalWithTax billingAddress { ${ADDR} } shippingAddress { ${ADDR} }`;
const READ = `query ($id: ID!) { order(id: $id) { ${ORDER} } }`;
const TRANSITION = `mutation ($id: ID!, $state: String!) { transitionOrderToState(id: $id, state: $state) {
  ... on Order { ${ORDER} } ... on OrderStateTransitionError { errorCode message transitionError }
} }`;
const TO_MODIFYING = `mutation ($id: ID!, $state: String!) { transitionOrderToState(id: $id, state: $state) {
  ... on Order { ${ORDER} history(options: { sort: { createdAt: DESC }, take: 1 }) { items { type data } } }
  ... on OrderStateTransitionError { errorCode message transitionError }
} }`;
const MODIFY = `mutation ($input: ModifyOrderInput!) { modifyOrder(input: $input) {
  ... on Order { ${ORDER} } ... on ErrorResult { errorCode message }
} }`;

type RawAddress = Record<string, unknown> | null;
interface RawOrder {
  state: string; nextStates: string[]; totalWithTax: number;
  billingAddress: RawAddress; shippingAddress: RawAddress;
  history?: { items: { type: string; data?: { from?: unknown; to?: unknown } }[] };
}
interface ErrorResult { errorCode: string; message: string }

async function readOrder(context: SyncContext, id: string): Promise<RawOrder | null> {
  const order = (await gql(context, READ, { id }))?.data?.order;
  if (typeof order !== 'object' || Array.isArray(order)) throw new Error('Vendure order edit: unexpected response');
  return order;
}

function toSnapshot(order: RawOrder): OrderEditSnapshot {
  const { state } = order;
  const readOnly: NonNullable<OrderEditSnapshot['readOnly']> = {
    status: { value: { value: state, label: state, options: [] }, reason: 'Change the state in Vendure Admin' },
  };
  const snapshot: OrderEditSnapshot = { readOnly };
  for (const field of ['billingAddress', 'shippingAddress'] as const) {
    const raw = order[field];
    const value = Object.fromEntries([
      ['firstName', raw?.fullName], ['company', raw?.company], ['address1', raw?.streetLine1],
      ['address2', raw?.streetLine2], ['city', raw?.city], ['state', raw?.province],
      ['postcode', raw?.postalCode], ['country', raw?.countryCode], ['phone', raw?.phoneNumber],
    ].filter(([, part]) => typeof part === 'string' && part.length > 0));
    if (order.nextStates.includes('Modifying')) snapshot[field] = value;
    else readOnly[field] = { value, reason: state === 'Cancelled' ? "Cancelled orders can't be edited"
      : state === 'Modifying' ? 'This order is being modified in Vendure Admin' : `Vendure can't modify an order in state ${state}` };
  }
  return snapshot;
}

async function transition(context: SyncContext, id: string, state: string, query = TRANSITION): Promise<RawOrder | (ErrorResult & { transitionError: string })> {
  return (await gql(context, query, { id, state })).data.transitionOrderToState;
}

async function transitionBack(context: SyncContext, id: string, state: string): Promise<RawOrder> {
  try {
    // The way back has its own signal with a time limit.
    const result = await transition({ ...context, signal: AbortSignal.timeout(WAY_BACK_TIMEOUT_MS) }, id, state);
    if ('errorCode' in result) throw new Error(result.transitionError);
    return result;
  } catch (error) {
    throw new Error(`Vendure order edit: order left in Modifying: ${error instanceof Error ? error.message : String(error)}`);
  }
}

export const vendureOrderEdit: OrderEdit = {
  fields: VENDURE_ORDER_EDIT_FIELDS,
  async read(context, orderId) {
    const order = await readOrder(context, orderId);
    return order === null ? null : toSnapshot(order);
  },
  async update(context, orderId, change) {
    const { field } = change;
    if (field !== 'billingAddress' && field !== 'shippingAddress') return { status: 'refused', code: 'invalid' };
    const { to } = change;
    if (to?.email) return { status: 'refused', code: 'invalid' };
    if (!to?.address1 || !to.country) return { status: 'refused', code: 'invalid', message: 'Vendure addresses need address1 and country' };
    const order = await readOrder(context, orderId);
    if (order === null) return { status: 'refused', code: 'not_found' };
    const fresh = toSnapshot(order);
    const unavailable = fresh.readOnly?.[field];
    if (unavailable) return { status: 'refused', code: 'order_state', message: unavailable.reason };
    const decision = decideOrderEdit(change, fresh, VENDURE_ORDER_EDIT_FIELDS);
    if (!('action' in decision)) return decision;

    const inputKey = field === 'billingAddress' ? 'updateBillingAddress' : 'updateShippingAddress';
    const address = {
      fullName: [to.firstName, to.lastName].filter(Boolean).join(' '), company: to.company ?? '',
      streetLine1: to.address1, streetLine2: to.address2 ?? '', city: to.city ?? '', province: to.state ?? '',
      postalCode: to.postcode ?? '', countryCode: to.country, phoneNumber: to.phone ?? '',
    };
    const input = { orderId, [inputKey]: address, options: { recalculateShipping: false, freezePromotions: true } };
    let priorState = order.state;
    let modifyingNext: readonly string[] = [];
    try {
      const result = await transition(context, orderId, 'Modifying', TO_MODIFYING);
      if ('errorCode' in result) return { status: 'refused', code: 'order_state', message: result.transitionError };
      modifyingNext = result.nextStates;
      const entry = result.history?.items?.[0];
      if (entry?.type === 'ORDER_STATE_TRANSITION' && entry.data?.to === 'Modifying' && typeof entry.data.from === 'string' && entry.data.from.length > 0) {
        priorState = entry.data.from;
      }
    } catch (error) {
      if (error instanceof ConnectorUnauthorizedError && error.status === 403) return { status: 'refused', code: 'forbidden' };
      const current = await readOrder({ ...context, signal: AbortSignal.timeout(WAY_BACK_TIMEOUT_MS) }, orderId);
      if (current?.state === 'Modifying') await transitionBack(context, orderId, order.state);
      throw error;
    }

    let status: 'saved' | 'already' = 'saved';
    let restored: RawOrder;
    try {
      if (priorState !== order.state) return { status: 'refused', code: 'order_state', message: 'This order changed in Vendure Admin; reopen it and try again' };
      // A custom OrderProcess may not let Modifying return to the prior state, so refuse before writing.
      if (!modifyingNext.includes(priorState)) {
        return { status: 'refused', code: 'order_state', message: `Vendure's order process can't return this order to ${priorState} after a change; edit it in Vendure Admin` };
      }
      for (const dryRun of [true, false]) {
        const result: RawOrder | ErrorResult = (await gql(context, MODIFY, { input: { ...input, dryRun } })).data.modifyOrder;
        if ('errorCode' in result) {
          if (result.errorCode === 'NO_CHANGES_SPECIFIED_ERROR') { status = 'already'; break; }
          if (result.errorCode === 'ORDER_MODIFICATION_STATE_ERROR') return { status: 'refused', code: 'order_state' };
          return { status: 'refused', code: 'invalid', message: result.message.slice(0, 200) };
        }
        if (dryRun && result.totalWithTax !== order.totalWithTax) {
          return { status: 'refused', code: 'order_state', message: 'This change alters the order total; edit it in Vendure Admin' };
        }
      }
    } catch (error) {
      if (error instanceof ConnectorUnauthorizedError && error.status === 403) return { status: 'refused', code: 'forbidden' };
      if (error instanceof VendureApiError && error.status === 200) {
        return { status: 'refused', code: 'invalid', message: error.message.replace(/^Vendure GraphQL error: /, '').slice(0, 200) };
      }
      throw error;
    } finally {
      restored = await transitionBack(context, orderId, priorState);
    }
    return { status, snapshot: toSnapshot(restored) };
  },
};
