import type { CustomerTraits } from './traits/customer';

/** A customer's postal address. Platform-neutral; every field optional. `country` is an ISO 3166-1 alpha-2 code. */
export interface CustomerAddress {
  firstName?: string; lastName?: string; company?: string;
  address1?: string; address2?: string; city?: string; state?: string; postcode?: string; country?: string;
  phone?: string; email?: string;
}

/**
 * A tax registration number (VAT, ABN, GST, EIN…). `type` is the connector's own id for the scheme; WCPOS v2's set is
 * eu_vat, gb_vat, au_abn, br_cpf, br_cnpj, in_gst, it_cf, it_piva, es_nif, ar_cuit, sa_vat, ca_gst_hst, us_ein, other.
 */
export interface CustomerTaxId { type: string; value: string; country?: string; label?: string }

/** A store customer, as the till shows and picks it (programme item 14). Platform-neutral. */
export interface Customer {
  /** The platform's id: order.create v3 sends it as `customer.customerId`. */
  id: string;
  /** Display name: first + last, else company, else email, else id. Never empty. */
  name: string;
  firstName?: string; lastName?: string; email?: string; phone?: string; company?: string;
  billing?: CustomerAddress; shipping?: CustomerAddress; taxIds?: CustomerTaxId[];
  /** Numbers another plugin changed that the store's list omits. Only on a single read or update, never on a search. No order carries them. */
  unlistedTaxIds?: CustomerTaxId[];
  /** When the store created the customer: an ISO 8601 UTC instant (`2026-10-06T03:10:29Z`). Absent when the store doesn't say. */
  createdAt?: string;
  /** When the store last changed the customer: an ISO 8601 UTC instant, like `createdAt`. Absent when the store doesn't say. */
  modifiedAt?: string;
  /** The store's login name for the customer. Absent when the store doesn't say. */
  username?: string;
  /** The store's own name for the account's role (e.g. `customer`). Absent when the store doesn't say. */
  role?: string;
}

/** One page of a customer search: the customers on it, and how many the whole search matches when the store says. */
export interface CustomerPage {
  customers: Customer[];
  /** Every customer the query matches across all pages; undefined when the store gives no count. */
  total?: number;
}

/** Someone who may work a till, as a cashier filter lists them: no address and no tax number. */
export interface StoreCashier { id: string; name: string; email?: string }

export interface StoreCashierPage {
  cashiers: StoreCashier[];
  /** Every cashier the query matches across all pages; undefined when the store gives no count. */
  total?: number;
}

export type CustomerSortField = 'first_name' | 'last_name' | 'email' | 'date_created';

/** The shape `CustomersList` reports from its column heads, so an app can pass it straight to customer search. */
export interface CustomerSort { field: CustomerSortField; dir: 'asc' | 'desc' }

/** What the till collects to create a customer. v1 requires an email; addresses and tax ids are optional. */
export interface CustomerInput {
  email: string; firstName?: string; lastName?: string; phone?: string; company?: string;
  billing?: CustomerAddress; shipping?: CustomerAddress; taxIds?: CustomerTaxId[];
}

/**
 * A change to an existing customer: any subset of {@link CustomerInput}. A field left out is unchanged; `billing`,
 * `shipping` and `taxIds`, when given, replace the stored value whole (`taxIds: []` removes every tax id).
 */
export type CustomerPatch = Partial<CustomerInput> & {
  /** Both `taxIds` and `unlistedTaxIds` seen when the form opened. When saving `taxIds`, the connector refuses a mismatch with the store. */
  seenTaxIds?: CustomerTaxId[];
};

export const customerTraits: CustomerTraits<Customer> = {
  getId: (customer) => customer.id,
  getName: (customer) => customer.name,
  getEmail: (customer) => customer.email,
  getPhone: (customer) => customer.phone,
  getAddressSummary: () => undefined,
};

/** A customer call that failed for a reason other than credentials (credentials throw ConnectorUnauthorizedError). */
export class CustomerServiceError extends Error {
  /** The HTTP status the store answered with, when the connector has it; undefined for a network failure (no response). */
  readonly status?: number;
  constructor(readonly code: 'network' | 'server' | 'invalid', message: string, options?: { status?: number }) {
    super(message);
    this.name = 'CustomerServiceError';
    this.status = options?.status;
  }
}

/** The store holds different tax IDs. The connector refused the update before sending it. */
export class CustomerTaxIdsChangedError extends CustomerServiceError {
  readonly taxIds: readonly CustomerTaxId[];
  constructor(taxIds: readonly CustomerTaxId[]) {
    super('invalid', taxIds.length
      ? `The store holds other tax IDs for this customer: ${taxIds.map(({ value }) => value).join(', ')}. Nothing was saved.`
      : 'The store no longer holds tax IDs for this customer. Nothing was saved.');
    this.name = 'CustomerTaxIdsChangedError';
    this.taxIds = taxIds;
  }
}
