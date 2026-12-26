// The store of one register or closing report, and whether its money is in the till's currency (#3335).
import { noResponse, type RegisterInfo, type SyncContext } from '@tallyui/core';
import { throwIfUnauthorized } from './unauthorized';

type Store = Record<string, unknown>;
export type CurrencyMismatch = NonNullable<RegisterInfo['currencyMismatch']>;

/** WCPOS reads a row with store null or 0 as unassigned (Store_Reach.php, v2.0.11): the default store, id 0. */
export const isDefaultStore = (storeId: unknown): boolean => storeId === null || storeId === undefined || storeId === 0;

/** The store `GET stores` lists for a row's `store_id`; undefined when the list does not have it. */
function listedStore(stores: unknown, storeId: unknown): Store | undefined {
  const id = isDefaultStore(storeId) ? 0 : storeId;
  return Array.isArray(stores) ? stores.find((store) => store?.id === id) : undefined;
}

/** A store's currency, upper-cased; undefined when it cannot be read. */
export function storeCurrency(store: unknown): string | undefined {
  const currency = (store as Store | null | undefined)?.currency;
  return typeof currency === 'string' && currency !== '' ? currency.toUpperCase() : undefined;
}

/** One GET of the store's API; a request without an answer rejects. */
export const wooGet = (context: SyncContext, path: string): Promise<Response> =>
  (context.fetch ?? globalThis.fetch)(`${context.baseUrl}/${path}`, { method: 'GET', headers: context.headers, signal: context.signal }).catch(noResponse);

const proSites = new Set<string>();
// A trailing slash does not make another site.
const site = (baseUrl: string) => baseUrl.split('/').filter(Boolean).join('/');
/** Pro stores were seen at this site since the app started: a register without a store may once have belonged to one. */
export const sawProStores = (baseUrl: string): boolean => proSites.has(site(baseUrl));
export const noteProStores = (baseUrl: string): void => { proSites.add(site(baseUrl)); };

/** The stores one call reads its rows against. */
export interface WooStores {
  /** The till's currency: the first listed store's. */
  currency: string;
  /** Every store listed has the till's currency. */
  oneCurrency: boolean;
  /** A row's own store, and why its money is not the till's. A store that is not listed is asked for by id, at most once, only for a row that needs it. */
  of(storeId: unknown): Promise<{ store?: Store; mismatch?: CurrencyMismatch }>;
  /** The site has WCPOS Pro stores: the list has one, or this row belongs to one (Pro not activated lists store 0 alone). */
  pro(storeId: unknown): boolean;
}

/** `GET stores`, once. */
export async function wooStores(context: SyncContext): Promise<WooStores> {
  const get = async (path: string) => {
    const response = await wooGet(context, path);
    throwIfUnauthorized(response, path);
    return response;
  };
  const response = await get('stores');
  if (!response.ok) throw new Error(`WooCommerce stores: HTTP ${response.status}`);
  const stores = await response.json();
  if (!Array.isArray(stores) || stores.length === 0) throw new Error('WooCommerce stores: expected a non-empty array');
  if (typeof stores[0]?.currency !== 'string') throw new Error('WooCommerce stores: expected a currency');
  const currency = stores[0].currency.toUpperCase();

  const readDefault = async (): Promise<Store | undefined> => {
    const answer = await get('stores/0');
    if (answer.status === 404) return undefined;
    if (!answer.ok) throw new Error(`WooCommerce stores/0: HTTP ${answer.status}`);
    return answer.json();
  };
  // Never fails the rows of other stores. With Pro not activated a manager is given store 0's data for any id, so the id is compared.
  const readStore = async (id: unknown): Promise<Store | undefined> => {
    const path = `stores/${encodeURIComponent(String(id))}`;
    const answer = await wooGet(context, path).catch(() => undefined);
    if (answer?.status === 401) throwIfUnauthorized(answer, path);
    const store = answer?.ok ? await answer.json().catch(() => undefined) : undefined;
    return store?.id === id ? store : undefined;
  };
  const asked = new Map<unknown, Promise<Store | undefined>>();
  const ask = (id: unknown) => {
    const answer = asked.get(id) ?? (id === 0 ? readDefault() : readStore(id));
    asked.set(id, answer);
    return answer;
  };
  return {
    currency,
    oneCurrency: stores.every((store) => storeCurrency(store) === currency),
    async of(storeId) {
      const store = listedStore(stores, storeId) ?? await ask(isDefaultStore(storeId) ? 0 : storeId);
      const own = storeCurrency(store);
      return { store, ...(own === currency ? {} : { mismatch: own === undefined ? 'unknown' : 'other' }) };
    },
    pro: (storeId) => !isDefaultStore(storeId) || stores.some((store) => !isDefaultStore(store?.id)),
  };
}
