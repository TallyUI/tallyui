import {
  CustomerTaxIdsChangedError, sameOrderEditTaxIds,
  CustomerServiceError, type Customer, type CustomerAddress, type CustomerInput, type CustomerPage, type CustomerPatch, type CustomerSort, type CustomerSortField, type CustomerTaxId, type StoreCashier, type StoreCashierPage, type SyncContext,
} from '@tallyui/core';
import { checkResponse, WCPOS_UUID_META_KEY } from './replication/products';

type WooCustomerRow = {
  id: number | string;
  first_name?: string | null;
  last_name?: string | null;
  email?: string | null;
  username?: string | null;
  role?: string | null;
  date_created_gmt?: string | null;
  date_modified_gmt?: string | null;
  billing?: WooAddressRow | null;
  shipping?: Omit<WooAddressRow, 'email'> | null;
  tax_ids?: unknown;
  meta_data?: { key?: string; value?: unknown }[];
  _rxdb_revision?: unknown;
};

// Woo's address keys and the CustomerAddress field each comes from; shipping has no email.
const WOO_ADDRESS = [
  ['first_name', 'firstName'], ['last_name', 'lastName'], ['company', 'company'], ['address_1', 'address1'],
  ['address_2', 'address2'], ['city', 'city'], ['postcode', 'postcode'], ['country', 'country'], ['state', 'state'],
  ['email', 'email'], ['phone', 'phone'],
] as const;

type WooAddressRow = { [key in (typeof WOO_ADDRESS)[number][0]]?: string | null };

/** The inverse of toWooAddress: the non-empty fields of a read Woo address, or undefined when none is left. */
export function fromWooAddress(raw: WooAddressRow | null | undefined, kind: 'billing' | 'shipping'): CustomerAddress | undefined {
  const address: CustomerAddress = {};
  for (const [key, field] of WOO_ADDRESS) {
    const value: unknown = raw?.[key];
    if ((kind === 'billing' || key !== 'email') && typeof value === 'string' && value.length > 0) address[field] = value;
  }
  return Object.keys(address).length > 0 ? address : undefined;
}

/** The whole Woo address, '' for an absent field, so a patch replaces the stored address rather than merging into it. */
function toWooAddress(address: CustomerAddress, kind: 'billing' | 'shipping'): Record<string, string> {
  return Object.fromEntries(WOO_ADDRESS.filter(([key]) => kind === 'billing' || key !== 'email')
    .map(([key, field]) => [key, address[field] ?? '']));
}

/** The non-empty fields of a Woo address, for a create: there is no stored value for a blank one to clear. */
function filledWooAddress(address: CustomerAddress | undefined, kind: 'billing' | 'shipping'): Record<string, string> {
  return Object.fromEntries(Object.entries(toWooAddress(address ?? {}, kind)).filter(([, value]) => value));
}

/** The store's tax ids. An editor saves the list whole, so a usable entry is never left out, however many or long they are. */
export function fromWooTaxIds(raw: unknown): CustomerTaxId[] {
  const text = (value: unknown) => (typeof value === 'string' ? value.trim() : '');
  return (Array.isArray(raw) ? raw : []).flatMap((entry: Record<string, unknown> | null) => {
    const [type, value, label] = [text(entry?.type), text(entry?.value), text(entry?.label)];
    const country = typeof entry?.country === 'string' && /^[a-z]{2}$/i.test(entry.country) ? entry.country.toUpperCase() : '';
    return type && value ? [{ type, value, ...(country ? { country } : {}), ...(label ? { label } : {}) }] : [];
  });
}

const cleanTaxNumber = (value: string) => value.replace(/\s/g, '').toUpperCase();

/**
 * Whether a customer's stored number is the listed one, as listed or as WCPOS writes it: with the country in front for an EU or
 * UK VAT number. `eu_vat_data` keeps the number as it was entered, often without those letters, beside its `country` (#3542).
 */
function isListedCustomerTaxId(listed: CustomerTaxId, id: CustomerTaxId, country: string): boolean {
  const number = cleanTaxNumber(listed.value);
  const prefix = ['eu_vat', 'gb_vat'].includes(listed.type) && !/^[A-Z]{2}/.test(number) ? listed.country ?? '' : '';
  const forms = [number, cleanTaxNumber(prefix) + number];
  const stored = cleanTaxNumber(id.value);
  return forms.includes(stored) || forms.includes(country + stored);
}

/** The same distinct numbers on both sides: order and repeats do not count, so a number listed twice needs to be seen once. */
function sameCustomerTaxNumbers(a: CustomerTaxId[], b: CustomerTaxId[]): boolean {
  const numbers = (ids: CustomerTaxId[]) => [...new Set(ids.map(({ value }) => cleanTaxNumber(value)))].sort().join('\n');
  return numbers(a) === numbers(b);
}

/** Adds the numbers in matching metadata that `ids` lacks. An order compares them without the country letters. */
export function addUnlistedTaxIds(
  ids: CustomerTaxId[], meta: unknown, matches: (key: string) => boolean,
  isListed: typeof isListedCustomerTaxId = (listed, id) => sameOrderEditTaxIds([listed], [id]),
): CustomerTaxId[] {
  const isRow = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
  if (!Array.isArray(meta)) return ids;
  for (const entry of meta) {
    if (!isRow(entry) || typeof entry.key !== 'string' || !matches(entry.key)) continue;
    const raw = isRow(entry.value) ? entry.value.vat_number : entry.value;
    const value = typeof raw === 'string' ? raw.trim() : Number.isFinite(raw) ? String(raw) : '';
    if (!value) continue;
    const id = { type: 'other', value };
    const country = isRow(entry.value) && typeof entry.value.country === 'string' ? cleanTaxNumber(entry.value.country) : '';
    if (!ids.some((listed) => isListed(listed, id, country))) ids.push(id);
  }
  return ids;
}

function toWooTaxIds(taxIds: CustomerTaxId[]): CustomerTaxId[] {
  return taxIds.map(({ type, value, country, label }) => ({
    type, value, ...(country !== undefined ? { country } : {}), ...(label !== undefined ? { label } : {}),
  }));
}

function refuseShippingEmail({ shipping }: CustomerPatch): void {
  if (shipping?.email) throw new CustomerServiceError('invalid', 'WooCommerce shipping addresses have no email');
}

/** Woo's `*_gmt` dates are UTC without a zone suffix (the ones without `_gmt` are site-local); undefined for any other form. */
function fromWooGmt(date: unknown): string | undefined {
  return typeof date === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/.test(date) ? `${date}Z` : undefined;
}

function toWooPatch(patch: CustomerPatch): Record<string, unknown> {
  const contact = {
    ...(patch.phone !== undefined ? { phone: patch.phone } : {}), ...(patch.company !== undefined ? { company: patch.company } : {}),
  };
  const billing = patch.billing ? { ...toWooAddress(patch.billing, 'billing'), ...contact } : contact;
  return {
    ...(patch.firstName !== undefined ? { first_name: patch.firstName } : {}),
    ...(patch.lastName !== undefined ? { last_name: patch.lastName } : {}),
    ...(patch.email !== undefined ? { email: patch.email } : {}),
    ...(Object.keys(billing).length > 0 ? { billing } : {}),
    ...(patch.shipping ? { shipping: toWooAddress(patch.shipping, 'shipping') } : {}),
    ...(patch.taxIds ? { tax_ids: toWooTaxIds(patch.taxIds) } : {}),
  };
}

export function toWooCustomer(raw: WooCustomerRow): Customer {
  const customer: Customer = { id: String(raw.id), name: String(raw.id) };
  for (const [key, value] of [
    ['firstName', raw.first_name || raw.billing?.first_name],
    ['lastName', raw.last_name || raw.billing?.last_name],
    ['email', raw.email || raw.billing?.email],
    ['phone', raw.billing?.phone], ['company', raw.billing?.company],
    ['username', raw.username], ['role', raw.role],
    ['createdAt', fromWooGmt(raw.date_created_gmt)], ['modifiedAt', fromWooGmt(raw.date_modified_gmt)],
  ] as const) {
    if (typeof value === 'string' && value.length > 0) customer[key] = value;
  }
  const billing = fromWooAddress(raw.billing, 'billing');
  if (billing) customer.billing = billing;
  const shipping = fromWooAddress(raw.shipping, 'shipping');
  if (shipping) customer.shipping = shipping;
  const taxIds = fromWooTaxIds(raw.tax_ids);
  if (taxIds.length > 0) customer.taxIds = taxIds;
  customer.name = [customer.firstName, customer.lastName].filter(Boolean).join(' ') || customer.company || customer.email || customer.id;
  return customer;
}

// Customers have no owned-key list. WCPOS lists every number from these keys except the ones it wrote (#3407).
const CUSTOMER_TAX_KEYS = new Set([
  'eu_vat_data', 'vat_number', 'billing_vat_number', 'billing_eu_vat_number', 'billing_vat', 'vat_id', 'billing_vat_id',
  'billing_cpf', 'billing_cnpj', 'billing_gstin', 'billing_cf', 'billing_codice_fiscale', 'billing_piva', 'billing_partita_iva',
  'billing_nif', 'billing_dni', 'billing_cuit', 'billing_tax_number',
]);

function customerForEdit(row: WooCustomerRow): Customer {
  const customer = toWooCustomer(row);
  if (Array.isArray(row.tax_ids)) {
    const listed = customer.taxIds ?? [];
    const stored = addUnlistedTaxIds([...listed], row.meta_data, (key) => CUSTOMER_TAX_KEYS.has(key), isListedCustomerTaxId);
    if (stored.length > listed.length) customer.unlistedTaxIds = stored.slice(listed.length);
  }
  return customer;
}

function newWooId(): string {
  if (!globalThis.crypto?.getRandomValues) throw new Error('connector-woocommerce: no random source');
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export async function customerRequest(context: SyncContext, route: string, init: RequestInit = {}) {
  let response: Response;
  try {
    response = await (context.fetch ?? globalThis.fetch)(`${context.baseUrl}/${route}`, {
      ...init, headers: { ...init.headers, ...context.headers }, signal: context.signal,
    });
  } catch (error) {
    throw new CustomerServiceError('network', error instanceof Error ? error.message : String(error));
  }
  if ([401, 403, 426].includes(response.status)) await checkResponse(response);
  const body = await response.json().catch(() => undefined);
  if (!response.ok) {
    const invalid = [400, 404, 422].includes(response.status);
    throw new CustomerServiceError(invalid ? 'invalid' : 'server', invalid ? body?.message ?? `HTTP ${response.status}` : `HTTP ${response.status}`, { status: response.status });
  }
  return { status: response.status, body, headers: response.headers };
}

// WooCommerce calls the creation date `registered_date` and returns HTTP 400 for `orderby=date_created`.
const WOO_CUSTOMER_ORDER_BY: Record<CustomerSortField, string> = {
  first_name: 'first_name', last_name: 'last_name', email: 'email', date_created: 'registered_date',
};
export const WOO_CUSTOMER_SORTS: readonly CustomerSortField[] = Object.keys(WOO_CUSTOMER_ORDER_BY) as CustomerSortField[];

// Who may work a till: the roles WCPOS v2 asks for. The filter is `roles`; `role` is never sent with it.
const WOO_CASHIER_ROLES = 'administrator,shop_manager,cashier';

/** Only what a cashier filter needs. The row also holds the person's addresses and tax numbers: they stop here. */
function toStoreCashier(raw: WooCustomerRow): StoreCashier {
  const text = (value: unknown) => (typeof value === 'string' ? value.trim() : '');
  const fullName = (from: { first_name?: unknown; last_name?: unknown } | null | undefined) =>
    [text(from?.first_name), text(from?.last_name)].filter(Boolean).join(' ');
  const id = String(raw.id);
  const email = text(raw.email);
  return { id, name: fullName(raw) || fullName(raw.billing) || text(raw.username) || email || id, ...(email ? { email } : {}) };
}

/** `per_page` for a customers list: 1 to 50, 20 when the app names none. */
const customerPageSize = (limit: number | undefined) => String(Math.max(1, Math.min(50, limit ?? 20)));

/** One page of a customers list, with the store's count when it gives one. `page` goes last, and only above 1. */
async function readCustomerList(context: SyncContext, params: URLSearchParams, requested = 1): Promise<{ rows: WooCustomerRow[]; total?: number }> {
  const page = Number.isFinite(requested) ? Math.max(1, Math.floor(requested)) : 1;
  if (page > 1) params.append('page', String(page));
  const { body, headers } = await customerRequest(context, `customers?${params}`, { method: 'GET' });
  if (!Array.isArray(body)) throw new CustomerServiceError('server', 'unexpected response');
  // The wcpos/v2 proxy returns wc/v3's response with its headers, so `X-WP-Total` counts every match.
  const total = headers.get('X-WP-Total');
  return { rows: body, ...(total && /^\d+$/.test(total) ? { total: Number(total) } : {}) };
}

export function createWooCustomers(options?: { newId?: () => string }) {
  const newId = options?.newId ?? newWooId;
  /** The one customer row with this numeric id (any role), or undefined when the store has none. */
  const readCustomerRow = async (context: SyncContext, id: string): Promise<WooCustomerRow | undefined> => {
    const params = new URLSearchParams({ include: id, per_page: '1', role: 'all' });
    const { body } = await customerRequest(context, `customers?${params}`, { method: 'GET' });
    if (!Array.isArray(body)) throw new CustomerServiceError('server', 'unexpected response');
    return body.find((row: WooCustomerRow) => String(row.id) === id);
  };
  const api = {
    async searchCustomers(context: SyncContext, query: string, options?: { limit?: number; sort?: CustomerSort }): Promise<Customer[]> {
      return (await api.searchCustomersPage(context, query, { limit: options?.limit, sort: options?.sort })).customers;
    },

    async searchCustomersPage(context: SyncContext, query: string, options?: { limit?: number; page?: number; sort?: CustomerSort }): Promise<CustomerPage> {
      const q = query.trim();
      const perPage = customerPageSize(options?.limit);
      // An empty query defaults to WCPOS v2's customer-picker order, last name ascending. The wcpos/v2
      // customers proxy applies `orderby=last_name` (woocommerce-pos Collection_Rules customer sorts).
      const params = q
        ? new URLSearchParams({ search: q, role: 'customer', per_page: perPage })
        : new URLSearchParams({ role: 'customer', per_page: perPage, orderby: 'last_name', order: 'asc' });
      if (options?.sort) {
        params.set('orderby', WOO_CUSTOMER_ORDER_BY[options.sort.field]);
        params.set('order', options.sort.dir);
      }
      const { rows, ...count } = await readCustomerList(context, params, options?.page);
      return { customers: rows.map(toWooCustomer), ...count };
    },

    // No row is dropped by its `role`: the store names a person's first role only, so a cashier who also shops can
    // come back as `customer`.
    async searchCashiers(context: SyncContext, query: string, options?: { limit?: number; page?: number }): Promise<StoreCashierPage> {
      const q = query.trim();
      const params = new URLSearchParams({
        ...(q ? { search: q } : {}), roles: WOO_CASHIER_ROLES, per_page: customerPageSize(options?.limit), orderby: 'last_name', order: 'asc',
      });
      const { rows, ...count } = await readCustomerList(context, params, options?.page);
      return { cashiers: rows.map(toStoreCashier), ...count };
    },

    async getCustomer(context: SyncContext, id: string): Promise<Customer | null> {
      if (!/^\d+$/.test(id)) return null;
      const raw = await readCustomerRow(context, id);
      return raw ? customerForEdit(raw) : null;
    },

    async createCustomer(context: SyncContext, input: CustomerInput): Promise<Customer> {
      refuseShippingEmail(input);
      const mutationId = newId();
      const recordId = newId();
      const fields = {
        ...(input.email ? { email: input.email } : {}),
        ...(input.firstName ? { first_name: input.firstName } : {}),
        ...(input.lastName ? { last_name: input.lastName } : {}),
      };
      const shipping = filledWooAddress(input.shipping, 'shipping');
      const { status, body } = await customerRequest(context, 'push/customers', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mutationId, operation: 'create', collection: 'customers', recordId, baseRevision: null,
          payload: { ...fields, billing: {
            ...fields, ...filledWooAddress(input.billing, 'billing'),
            ...(input.phone ? { phone: input.phone } : {}), ...(input.company ? { company: input.company } : {}),
          },
          ...(Object.keys(shipping).length > 0 ? { shipping } : {}),
          ...(input.taxIds?.length ? { tax_ids: toWooTaxIds(input.taxIds) } : {}) },
        }),
      });
      if ((status !== 200 && status !== 201) || !body?.document) throw new CustomerServiceError('server', 'unexpected response');
      return toWooCustomer(body.document);
    },

    // WCPOS's own write surface, as WCPOS v2's customer edit uses it: an `update` push of the changed Woo REST fields,
    // keyed by the record's uuid and current revision, which only the customer read carries.
    async updateCustomer(context: SyncContext, id: string, patch: CustomerPatch): Promise<Customer> {
      if (!/^\d+$/.test(id)) throw new CustomerServiceError('invalid', 'Unknown customer');
      refuseShippingEmail(patch);
      const row = await readCustomerRow(context, id);
      if (!row) throw new CustomerServiceError('invalid', 'Unknown customer');
      const uuid = Array.isArray(row.meta_data) ? row.meta_data.find((entry) => entry?.key === WCPOS_UUID_META_KEY)?.value : undefined;
      if (typeof uuid !== 'string' || !uuid) throw new CustomerServiceError('server', 'unexpected response');
      const current = customerForEdit(row);
      if (patch.taxIds && Array.isArray(row.tax_ids)) {
        const stored = [...(current.taxIds ?? []), ...(current.unlistedTaxIds ?? [])];
        if (patch.seenTaxIds ? !sameCustomerTaxNumbers(patch.seenTaxIds, stored) : current.unlistedTaxIds) {
          throw new CustomerTaxIdsChangedError(stored);
        }
      }
      const payload = toWooPatch(patch);
      if (Object.keys(payload).length === 0) return current;
      const { status, body } = await customerRequest(context, 'push/customers', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mutationId: newId(), operation: 'update', collection: 'customers', recordId: uuid,
          baseRevision: typeof row._rxdb_revision === 'string' ? row._rxdb_revision : null, payload,
        }),
      });
      if (status !== 200 || !body?.document) throw new CustomerServiceError('server', 'unexpected response');
      return customerForEdit(body.document);
    },

    async emailReceipt(context: SyncContext, orderId: string, email: string, options?: { saveToBilling?: boolean }): Promise<void> {
      if (!/^[1-9]\d*$/.test(orderId)) throw new CustomerServiceError('invalid', 'Invalid order ID');
      const { status, body } = await customerRequest(context, `orders/${encodeURIComponent(orderId)}/email`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, ...(options?.saveToBilling ? { save_to: 'billing' } : {}) }),
      });
      if (status !== 200 || body?.success !== true) throw new CustomerServiceError('server', 'unexpected response');
    },
  };
  return api;
}
