import { noResponse, type ShippingMethodOption, type SyncContext } from '@tallyui/core';
import { decodeHtmlEntities } from './traits/decode-entities';
import { throwIfUnauthorized } from './unauthorized';

// The POS order schema limits a stored shipping line's methodId to 64 characters.
const MAX_METHOD_ID_LENGTH = 64;

export async function wooShippingMethods(context: SyncContext): Promise<ShippingMethodOption[]> {
  const response = await (context.fetch ?? globalThis.fetch)(`${context.baseUrl}/shipping_methods`, {
    method: 'GET', headers: context.headers, signal: context.signal,
  }).catch(noResponse);
  if (response.status === 404) return [];
  throwIfUnauthorized(response, 'shipping methods');
  if (!response.ok) throw new Error(`WooCommerce shipping methods: HTTP ${response.status}`);
  const rows: unknown = await response.json();
  if (!Array.isArray(rows)) throw new Error('WooCommerce shipping methods: unexpected response');

  const methods: ShippingMethodOption[] = [];
  const seen = new Set<string>();
  for (const row of rows as unknown[]) {
    if (typeof row !== 'object' || row === null || !('id' in row)) continue;
    const { id } = row;
    if (typeof id !== 'string' || id.length === 0 || id.length > MAX_METHOD_ID_LENGTH || seen.has(id)) continue;
    seen.add(id);
    const title = 'title' in row && typeof row.title === 'string' ? decodeHtmlEntities(row.title) : '';
    methods.push({ id, label: title.trim() ? title : id });
  }
  return methods;
}
