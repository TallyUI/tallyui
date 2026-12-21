import type { SyncContext } from './connector';
import { CustomerServiceError } from './customers';

/** One product, or one of its variants, that a till edits. */
export interface ProductEditTarget { productId: string; variantId?: string }

/** A stored price: integer minor units of `currency`, on the stated tax basis. The connector converts; the UI never does. */
export interface ProductEditPrice { amount: number; currency: string; taxInclusive: boolean }

/** The currency and tax basis a price edit was opened on, copied from the snapshot. */
export interface ProductEditBasis { currency: string; taxInclusive: boolean }

/** A status the connector will accept for this product; `leavesTill` marks one the till's next pull removes the product for (ADR-095 d9). */
export interface ProductEditStatusOption { value: string; label: string; leavesTill: boolean }
/** A category the connector can assign, with its name. */
export interface ProductEditCategoryOption { id: string; name: string }
/** The catalogue fields of ADR-095 d9. */
export type ProductEditCatalogueField = 'name' | 'sku' | 'barcode' | 'status' | 'categories' | 'meta';

/**
 * What this one target can edit, read fresh from the store, bound to the one record a write would touch.
 * A key is present only when the target maps to exactly one writable record; otherwise the field is read-only.
 */
export interface ProductEditSnapshot {
  basePrice?: ProductEditPrice;
  /** `amount: null` = no sale price set. */
  salePrice?: { amount: number | null; currency: string; taxInclusive: boolean };
  /** The stored on-hand count at one location, never a displayed "available" figure. `quantity: null` = tracked but unset. */
  stockOnHand?: { quantity: number | null; location?: { id: string; name: string } };
  manageStock?: { value: 'on' | 'off' | 'inherit' };
  name?: { value: string };
  /** `value: null` = no sku set. On a variant-only platform this key appears on the variant target. */
  sku?: { value: string | null };
  /** `value: null` = no barcode set. The platform's own barcode field, never a fallback to another code (EAN, UPC). On a variant-only platform this key appears on the variant target. */
  barcode?: { value: string | null };
  /** `options` always include the current value. */
  status?: { value: string; options: ProductEditStatusOption[] };
  /** `label` is the connector's own word for categories (e.g. "Collections"). */
  categories?: { ids: string[]; options: ProductEditCategoryOption[]; label: string };
  /** `values`: keys bound to exactly one string. `locked`: every other key the store holds (repeated, non-string, internal); never written. `lockedPrefixes`: the platform's internal key pattern. */
  meta?: { values: Record<string, string>; locked: string[]; lockedPrefixes: string[] };
  /** A catalogue field absent from this snapshot may carry the reason it is read-only, in the connector's words (as ADR-100 d2). */
  readOnly?: { [K in ProductEditCatalogueField]?: { reason: string } };
}

/** Exactly one field per call: `from` is the value the edit was opened on, `to` the new value. Copy a price's basis or stock's `location?.id ?? null` from that snapshot. */
export type ProductEditChange =
  | { field: 'basePrice'; from: number; to: number; basis: ProductEditBasis }
  | { field: 'salePrice'; from: number | null; to: number | null; basis: ProductEditBasis }
  | { field: 'stockOnHand'; from: number | null; to: number; locationId: string | null }
  | { field: 'manageStock'; from: 'on' | 'off' | 'inherit'; to: 'on' | 'off' }
  | { field: 'name'; from: string; to: string }
  | { field: 'sku'; from: string | null; to: string | null }
  | { field: 'barcode'; from: string | null; to: string | null }
  | { field: 'status'; from: string; to: string }
  | { field: 'categories'; from: string[]; to: string[] }
  | { field: 'meta'; key: string; from: string | null; to: string | null };

/** The one field named by a change. */
export type ProductEditField = ProductEditChange['field'];

/** The store's answer to a one-field edit. */
export type ProductEditResult =
  /** The store's values after the write. */
  | { status: 'saved'; snapshot: ProductEditSnapshot }
  /** The store already held `to`; nothing was written. Never show this as the cashier's own save or proof an earlier send landed. */
  | { status: 'already'; snapshot: ProductEditSnapshot }
  /** Nothing was written; `snapshot` is the store's fresh value. */
  | { status: 'conflict'; snapshot: ProductEditSnapshot }
  /** `reason` names a rule the till has its own words for. `message` is the connector's own text for any other refusal. */
  | { status: 'refused'; code: 'invalid' | 'forbidden' | 'not_found'; message?: string; reason?: 'sale_not_below_regular' };

/** `update` wrote, and the store's answer shows prices other than those sent; nothing is repaired. Show the message and keep it on screen. */
export class ProductEditPricesChangedError extends CustomerServiceError {
  /** Each changed, missing or new price id; the edited price is included when it did not show the amount sent. */
  readonly priceIds: readonly string[];
  constructor(priceIds: readonly string[], options?: { status?: number }) {
    super('server', `Prices on this product changed unexpectedly (${priceIds.join(', ')}). Check them in the store's admin.`, options);
    this.name = 'ProductEditPricesChangedError';
    this.priceIds = priceIds;
  }
}

/** Online only. Both methods reject with `ConnectorUnauthorizedError` for credentials and `CustomerServiceError` for transport failures. A rejection from `update` does not prove nothing was written: `ProductEditPricesChangedError` means the write landed; read again. */
export interface ProductEdit {
  /** Read when the edit opens. `null` means nothing on this target is editable. */
  read(context: SyncContext, target: ProductEditTarget): Promise<ProductEditSnapshot | null>;
  /** Submit exactly one field for the target. */
  update(context: SyncContext, target: ProductEditTarget, change: ProductEditChange): Promise<ProductEditResult>;
}

/** Compare against the fresh store value before writing (ADR-095). A resend that finds `to` does not write again. */
export function decideProductEdit(change: ProductEditChange, fresh: ProductEditSnapshot | null): { action: 'write' } | ProductEditResult {
  if (change.field === 'name' || change.field === 'sku' || change.field === 'barcode' || change.field === 'status' || change.field === 'categories' ||
      change.field === 'meta') return decideCatalogueEdit(change, fresh);
  let current: ProductEditChange['from'] | undefined;
  if ((change.field === 'basePrice' || change.field === 'salePrice') &&
      (typeof change.basis?.currency !== 'string' || typeof change.basis?.taxInclusive !== 'boolean')) return { status: 'refused', code: 'invalid' };
  switch (change.field) {
    case 'basePrice':
      if (!Number.isSafeInteger(change.to) || change.to < 0) return { status: 'refused', code: 'invalid' };
      current = fresh?.basePrice?.amount;
      break;
    case 'salePrice':
      if (change.to !== null && (!Number.isSafeInteger(change.to) || change.to < 0)) return { status: 'refused', code: 'invalid' };
      current = fresh?.salePrice?.amount;
      break;
    case 'stockOnHand':
      if ((typeof change.locationId !== 'string' && change.locationId !== null) || !Number.isSafeInteger(change.to)) return { status: 'refused', code: 'invalid' };
      current = fresh?.stockOnHand?.quantity;
      break;
    case 'manageStock':
      if (change.to !== 'on' && change.to !== 'off') return { status: 'refused', code: 'invalid' };
      current = fresh?.manageStock?.value;
      break;
  }
  if (fresh === null) return { status: 'refused', code: 'not_found' };
  if (current === undefined) return { status: 'conflict', snapshot: fresh };
  if (change.field === 'stockOnHand' && (fresh.stockOnHand?.location?.id ?? null) !== change.locationId) return { status: 'conflict', snapshot: fresh };
  if (change.field === 'basePrice' || change.field === 'salePrice') {
    const price = fresh[change.field];
    if (price?.currency !== change.basis.currency || price.taxInclusive !== change.basis.taxInclusive) return { status: 'conflict', snapshot: fresh };
  }
  if (current === change.to) return { status: 'already', snapshot: fresh };
  if (current === change.from) return { action: 'write' };
  return { status: 'conflict', snapshot: fresh };
}

type ProductEditCatalogueChange = Extract<ProductEditChange, { field: ProductEditCatalogueField }>;

/** Same distinct ids, in any order. */
function sameIds(a: readonly string[], b: readonly string[]): boolean {
  const left = new Set(a);
  const right = new Set(b);
  return left.size === right.size && Array.from(left).every((id) => right.has(id));
}

/** Validation that needs no store read (ADR-095 d9, step 1). */
function invalidCatalogueChange(change: ProductEditCatalogueChange): boolean {
  switch (change.field) {
    case 'name': return typeof change.to !== 'string' || change.to.trim() === '';
    case 'sku': return change.to !== null && (typeof change.to !== 'string' || change.to === '');
    case 'barcode': return change.to !== null && (typeof change.to !== 'string' || change.to === '' || change.to !== change.to.trim());
    case 'status': return typeof change.to !== 'string';
    case 'categories': return !Array.isArray(change.from) || !Array.isArray(change.to) ||
      change.to.some((id, index, ids) => typeof id !== 'string' || id === '' || ids.indexOf(id) !== index);
    case 'meta': return typeof change.key !== 'string' || change.key === '' || change.key !== change.key.trim() ||
      (change.to !== null && typeof change.to !== 'string');
  }
}

/** The catalogue fields of ADR-095 d9; the options checks run against the fresh read just before the write, as order edits do. */
function decideCatalogueEdit(change: ProductEditCatalogueChange, fresh: ProductEditSnapshot | null): { action: 'write' } | ProductEditResult {
  if (invalidCatalogueChange(change)) return { status: 'refused', code: 'invalid' };
  if (fresh === null) return { status: 'refused', code: 'not_found' };
  if (change.field === 'categories') {
    const categories = fresh.categories;
    if (categories === undefined) return { status: 'conflict', snapshot: fresh };
    if (sameIds(categories.ids, change.to)) return { status: 'already', snapshot: fresh };
    if (!sameIds(categories.ids, change.from)) return { status: 'conflict', snapshot: fresh };
    if (!change.to.every((id) => categories.options.some((option) => option.id === id))) return { status: 'refused', code: 'invalid' };
    return { action: 'write' };
  }
  let current: string | null;
  if (change.field === 'meta') {
    const { key } = change;
    const meta = fresh.meta;
    if (meta === undefined) return { status: 'conflict', snapshot: fresh };
    if (meta.locked.includes(key) || meta.lockedPrefixes.some((prefix) => key.startsWith(prefix))) return { status: 'refused', code: 'invalid' };
    current = Object.hasOwn(meta.values, key) ? meta.values[key] : null;
  } else {
    const held = fresh[change.field];
    if (held === undefined) return { status: 'conflict', snapshot: fresh };
    current = held.value;
  }
  if (current === change.to) return { status: 'already', snapshot: fresh };
  if (current !== change.from) return { status: 'conflict', snapshot: fresh };
  if (change.field === 'status' && !(fresh.status?.options ?? []).some((option) => option.value === change.to)) {
    return { status: 'refused', code: 'invalid' };
  }
  return { action: 'write' };
}
