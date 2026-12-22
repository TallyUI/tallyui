import {
  ConnectorUnauthorizedError, CustomerServiceError, decideProductEdit, minorToMajor, minorUnitDigits, moneyFromMajor, ProductEditPricesChangedError,
  type ProductEdit, type ProductEditBasis, type ProductEditChange, type ProductEditResult, type ProductEditSnapshot,
  type ProductEditTarget, type SyncContext,
} from '@tallyui/core';
import { createWooCall, type Answer } from './commands/http';
import { WCPOS_UUID_META_KEY } from './replication/products';
import { wooPluginSupportsOrderEdit, wooPluginSupportsStockDelta } from './store-settings';
import { throwIfUnauthorized } from './unauthorized';

type Row = Record<string, unknown>;
type PriceChange = Extract<ProductEditChange, { field: 'basePrice' | 'salePrice' }>;
type WooChange = PriceChange | Extract<ProductEditChange, { field: 'stockOnHand' | 'manageStock' }>;
type Store = { basis: ProductEditBasis; iso: number; decimals: number; version: unknown; collection: 'products' | 'variations' };
type Fields = { snapshot: ProductEditSnapshot; saleFloor?: number; saleAmount?: number };

const isRow = (value: unknown): value is Row => typeof value === 'object' && value !== null && !Array.isArray(value);
const text = (value: unknown) => (typeof value === 'string' && value.length > 0 ? value : undefined);

function posUuid(row: Row): string | undefined {
  const entry = Array.isArray(row.meta_data) ? row.meta_data.find((meta) => isRow(meta) && meta.key === WCPOS_UUID_META_KEY) : undefined;
  const uuid = isRow(entry) ? text(entry.value) : undefined;
  return uuid && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(uuid) ? uuid : undefined;
}

function price(value: unknown, iso: number) {
  if (typeof value !== 'string' || !/^\d+(?:\.\d+)?$/.test(value)) return undefined;
  const [whole, fraction = ''] = value.split('.');
  const floor = Number(whole + fraction.slice(0, iso).padEnd(iso, '0'));
  const exact = Number.isSafeInteger(floor) && !/[1-9]/.test(fraction.slice(iso));
  return { floor, exact };
}

function fields(row: Row, revision: unknown, store: Store): Fields {
  const snapshot: ProductEditSnapshot = {};
  if (!wooPluginSupportsOrderEdit(store.version) || !posUuid(row) || !text(revision) ||
      (store.collection === 'products' && row.type !== 'simple' && row.type !== 'variable')) return { snapshot };
  if (typeof row.manage_stock === 'boolean') {
    snapshot.manageStock = { value: row.manage_stock ? 'on' : 'off' };
    const quantity = row.stock_quantity;
    if (row.manage_stock && wooPluginSupportsStockDelta(store.version) &&
        (quantity === null || (typeof quantity === 'number' && Number.isSafeInteger(quantity)))) {
      snapshot.stockOnHand = { quantity };
    }
  } else if (store.collection === 'variations' && row.manage_stock === 'parent') {
    snapshot.manageStock = { value: 'inherit' };
  }
  if (store.collection === 'products' && row.type === 'variable') return { snapshot };
  const regular = price(row.regular_price, store.iso);
  const sale = price(row.sale_price, store.iso);
  // An unreadable sale price could be cleared by a regular price edit.
  if (regular?.exact && (row.sale_price === '' || sale !== undefined)) snapshot.basePrice = { ...store.basis, amount: regular.floor };
  if (!row.date_on_sale_from && !row.date_on_sale_to && (row.sale_price === '' || sale?.exact)) {
    snapshot.salePrice = { ...store.basis, amount: sale?.floor ?? null };
  }
  // Even a scheduled or sub-minor sale can be cleared by lowering the regular price.
  // For an integer target, sale >= target exactly when floor(sale) >= target.
  const result: Fields = { snapshot, saleFloor: sale?.floor };
  // Compare the sale amount the till shows.
  if (sale !== undefined) result.saleAmount = moneyFromMajor(row.sale_price as string, store.basis.currency)?.amount;
  return result;
}

function priceRefusal(change: PriceChange, fresh: Fields): Extract<ProductEditResult, { status: 'refused' }> | undefined {
  const invalid = { status: 'refused', code: 'invalid', reason: 'sale_not_below_regular', message: 'The sale price must be lower than the regular price.' } as const;
  if (change.field === 'basePrice') return fresh.saleFloor !== undefined && fresh.saleFloor >= change.to ? invalid : undefined;
  if (change.to === null) return undefined;
  const regular = fresh.snapshot.basePrice?.amount;
  if (regular === undefined) return { status: 'refused', code: 'invalid', message: 'This product has no regular price the till can read, so the sale price was not saved.' };
  return change.to >= regular ? invalid : undefined;
}

function writeRefusal(change: WooChange, fresh: Fields): Extract<ProductEditResult, { status: 'refused' }> | undefined {
  if (change.field === 'basePrice' || change.field === 'salePrice') return priceRefusal(change, fresh);
  if (change.field === 'manageStock' && change.from === 'inherit' && change.to === 'off') {
    return { status: 'refused', code: 'invalid', message: "This variation uses its parent product's stock. Change it on the parent product." };
  }
}

function priceString(to: number, { iso, decimals }: Store): string {
  if (decimals < iso) return minorToMajor(to / 10 ** (iso - decimals), decimals);
  const amount = minorToMajor(to, iso);
  if (decimals === iso) return amount;
  return amount + (iso === 0 ? '.' : '') + '0'.repeat(decimals - iso);
}

const isConflict = (answer: Answer) => answer.status === 409 && isRow(answer.body) && answer.body.code === 'woo_rxdb_sync_conflict';
const failed = (what: string) => new CustomerServiceError('server', `connector-woocommerce: product edit write failed (${what})`);

function conflictBody(answer: Answer, store: Store) {
  const body = answer.body as Row;
  const revision = text(body.currentRevision);
  if (!isRow(body.current) || !revision) throw failed('woo_rxdb_sync_conflict');
  return { ...fields(body.current, revision, store), revision };
}

function answerResult(answer: Answer, store: Store, change: WooChange, previousSaleAmount: number | undefined): ProductEditResult {
  const { status } = answer;
  const body = isRow(answer.body) ? answer.body : {};
  const code = text(body.code);
  const message = typeof body.message === 'string' ? { message: body.message.slice(0, 200) } : {};
  if (status === 200 && isRow(body.document) && text(body.currentRevision)) {
    const { snapshot, saleAmount } = fields(body.document, body.currentRevision, store);
    if (change.field === 'stockOnHand') {
      // An intervening sale can change the count after the revision check.
      if (!snapshot.stockOnHand) throw failed('missing stock_quantity');
    } else if (change.field === 'manageStock') {
      const value = snapshot.manageStock?.value;
      if (!value || (change.to === 'off' && value === 'on')) throw failed('unexpected manage_stock');
      if (change.to === 'on' && value !== 'on') {
        return { status: 'refused', code: 'invalid',
          message: 'The store did not turn on stock management for this product. It may be turned off for the whole store in WooCommerce.' };
      }
    } else if (snapshot[change.field]?.amount !== change.to) {
      throw new ProductEditPricesChangedError([change.field === 'basePrice' ? 'regular_price' : 'sale_price']);
    }
    if (change.field === 'basePrice' && saleAmount !== previousSaleAmount) {
      throw new ProductEditPricesChangedError(['sale_price']);
    }
    return { status: 'saved', snapshot };
  }
  if (status === 401) throw new ConnectorUnauthorizedError(`WooCommerce product edit: HTTP ${status}`, 401);
  if (status === 403 || code === 'rest_forbidden' || code === 'woocommerce_rest_cannot_edit') return { status: 'refused', code: 'forbidden', ...message };
  if (status === 404 && code === 'woo_rxdb_sync_record_not_found') return { status: 'refused', code: 'not_found' };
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

export function createWooProductEdit(options?: { newId?: () => string }): ProductEdit {
  const newId = options?.newId ?? newWooId;

  const readRow = async (context: SyncContext, { productId, variantId }: ProductEditTarget) => {
    const id = variantId ?? productId;
    if (!/^[1-9]\d*$/.test(id)) return null;
    const collection = variantId === undefined ? 'products' : 'variations';
    const get = async (path: string): Promise<unknown> => {
      const response = await (context.fetch ?? globalThis.fetch)(`${context.baseUrl}/${path}`, {
        method: 'GET', headers: context.headers, signal: context.signal,
      }).catch(() => undefined);
      throwIfUnauthorized(response, path);
      if (!response?.ok) {
        if (path === 'site') return undefined;
        throw new CustomerServiceError('server', `connector-woocommerce: product edit read failed (HTTP ${response?.status ?? 0})`);
      }
      return path === 'site' ? response.json().catch(() => undefined) : response.json();
    };
    const [site, stores, body] = await Promise.all([get('site'), get('stores'), get(`${collection}?include=${id}&per_page=1`)]);
    const row = Array.isArray(body) ? body.find((entry): entry is Row => isRow(entry) && String(entry.id) === id) : undefined;
    if (!row || (variantId !== undefined && String(row.parent_id) !== productId)) return null;
    const settings = Array.isArray(stores) ? stores[0] : undefined;
    if (!isRow(settings) || typeof settings.currency !== 'string') throw new CustomerServiceError('server', 'WooCommerce stores: missing currency');
    const currency = settings.currency.toUpperCase();
    const iso = minorUnitDigits(currency);
    const d = settings.price_num_decimals;
    const store: Store = {
      basis: { currency, taxInclusive: settings.prices_include_tax === 'yes' },
      iso, decimals: typeof d === 'number' && Number.isInteger(d) && d >= 0 ? d : iso,
      version: isRow(site) ? site.wcpos_version : undefined, collection,
    };
    const revision = text(row._rxdb_revision);
    return { ...fields(row, revision, store), store, revision, uuid: posUuid(row) };
  };

  return {
    read: async (context, target) => (await readRow(context, target))?.snapshot ?? null,
    async update(context, target, change) {
      // Core rejects invalid amounts before inspecting a store value.
      const check = decideProductEdit(change, {});
      if ('status' in check && check.status === 'refused') return check;
      const fresh = await readRow(context, target);
      const decision = decideProductEdit(change, fresh?.snapshot ?? null);
      if ('status' in decision) return decision;
      if (!fresh?.uuid || !fresh.revision || (change.field !== 'basePrice' && change.field !== 'salePrice' &&
          change.field !== 'stockOnHand' && change.field !== 'manageStock')) throw failed('unexpected write decision');
      const refusal = writeRefusal(change, fresh);
      if (refusal) return refusal;
      const { store, uuid, revision } = fresh;
      const { decimals, iso, collection, basis } = store;
      let payload: Row;
      if (change.field === 'stockOnHand') {
        payload = { stock_quantity: change.to };
      } else if (change.field === 'manageStock') {
        payload = { manage_stock: change.to === 'on' };
      } else {
        if (change.to !== null && decimals < iso && change.to % 10 ** (iso - decimals) !== 0) {
          return { status: 'refused', code: 'invalid', message: `This store keeps ${basis.currency} prices to ${decimals} decimal places, so this price cannot be saved exactly.` };
        }
        const field = change.field === 'basePrice' ? 'regular_price' : 'sale_price';
        payload = { [field]: change.to === null ? '' : priceString(change.to, store) };
      }
      const { call } = createWooCall({ baseUrl: context.baseUrl, getHeaders: () => context.headers, fetch: context.fetch });
      const push = (baseRevision: string) => call(`push/${collection}`, { method: 'POST',
        body: { mutationId: newId(), operation: 'update', collection, recordId: uuid, baseRevision, payload } });
      const answer = await push(revision);
      if (!isConflict(answer)) return answerResult(answer, store, change, fresh.saleAmount);
      const current = conflictBody(answer, store);
      const again = decideProductEdit(change, current.snapshot);
      if ('status' in again) return again;
      const currentRefusal = writeRefusal(change, current);
      if (currentRefusal) return currentRefusal;
      const retried = await push(current.revision);
      if (isConflict(retried)) return { status: 'conflict', snapshot: conflictBody(retried, store).snapshot };
      return answerResult(retried, store, change, current.saleAmount);
    },
  };
}

export const wooProductEdit: ProductEdit = createWooProductEdit();
