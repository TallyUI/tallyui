import { parseInfoCapabilities, type ServerCapabilities } from '@tallyui/core';

import { routeRefusal } from './session-probe';

/** The plugin's capability endpoint on Vendure's REST server (ADR-062), relative to the base URL. */
export const CAPABILITIES_PATH = '/tally/v1/info';

// The permissions the plugin's GET /tally/v1/info accepts (its @Allow, info.controller.ts); a signed-in 403 lacks all of them.
const CAPABILITIES_ACCEPTS = ['TallyPosSell', 'CreateOrder'] as const;

// order.create 13 carries taxExemptReason (core versions.ts)
const TAX_EXEMPT_REASON_ORDER_CREATE = 13;

/**
 * Reads the store's contract capabilities (ADR-062), `taxRounding` (#287), `chargeTaxMode`, `cashRounding`, `refundItemsLeft`, `taxExempt`,
 * `taxExemptCoupons` and `taxExemptReason` with the connector's own headers, ignoring tax exemption when a reason is required below order.create 13.
 * A 404 means an old plugin and gives the default; a network failure,
 * non-2xx other than 404/401/403, non-JSON 2xx or malformed `taxRounding` is unknown and gives
 * `undefined`. The route answers a dead session and a session
 * holding none of `TallyPosSell` and `CreateOrder` alike with 403, so a 401/403 asks who is signed in (#279): nobody
 * throws `ConnectorUnauthorizedError` 401, an administrator throws `ConnectorUnauthorizedError`
 * 403 naming both permissions (#2085), and a failed check is unknown.
 */
export async function readVendureCapabilities(
  baseUrl: string,
  headers: Record<string, string>,
  init: { fetch?: typeof fetch; signal?: AbortSignal } = {},
): Promise<ServerCapabilities | undefined> {
  const doFetch = init.fetch ?? globalThis.fetch;
  let res: Response;
  try {
    res = await doFetch(`${baseUrl}${CAPABILITIES_PATH}`, { method: 'GET', headers, signal: init.signal });
  } catch {
    return undefined;
  }
  if (res.status === 401 || res.status === 403) {
    const refusal = await routeRefusal({ connectorId: 'vendure', baseUrl, headers, signal: init.signal, fetch: init.fetch }, CAPABILITIES_PATH, res.status, CAPABILITIES_ACCEPTS);
    if (refusal) throw refusal;
    return undefined;
  }
  if (res.status === 404) return { orderCreate: 1 };
  if (!res.ok) return undefined;
  let body: unknown;
  try {
    body = await res.json();
  } catch {
    return undefined;
  }
  const warn = (reason: string) => console.warn(`@tallyui/connector-vendure: ${reason}`);
  const capabilities = parseInfoCapabilities(body, warn);
  if (!capabilities) return undefined;
  const { chargeTaxMode, cashRounding, refundItemsLeft } = body as { chargeTaxMode?: unknown; cashRounding?: unknown; refundItemsLeft?: unknown };
  if (chargeTaxMode !== undefined) {
    if (chargeTaxMode && typeof chargeTaxMode === 'object' && !Array.isArray(chargeTaxMode) && 'v' in chargeTaxMode
      && typeof chargeTaxMode.v === 'number' && Number.isSafeInteger(chargeTaxMode.v) && chargeTaxMode.v >= 1) capabilities.chargeTaxMode = true;
    else warn('ignoring a malformed chargeTaxMode');
  }
  if (cashRounding !== undefined) {
    if (cashRounding && typeof cashRounding === 'object' && !Array.isArray(cashRounding) && 'v' in cashRounding
      && typeof cashRounding.v === 'number' && Number.isSafeInteger(cashRounding.v) && cashRounding.v >= 1) capabilities.cashRounding = true;
    else warn('ignoring a malformed cashRounding');
  }
  if (refundItemsLeft !== undefined) {
    if (refundItemsLeft && typeof refundItemsLeft === 'object' && !Array.isArray(refundItemsLeft) && 'v' in refundItemsLeft
      && typeof refundItemsLeft.v === 'number' && Number.isSafeInteger(refundItemsLeft.v) && refundItemsLeft.v >= 1) capabilities.refundItemsLeft = true;
    else warn('ignoring a malformed refundItemsLeft');
  }
  const { taxExempt, taxExemptCoupons, taxExemptReason } = body as { taxExempt?: unknown; taxExemptCoupons?: unknown; taxExemptReason?: unknown };
  const unsupportedReason = taxExempt === true && taxExemptReason === 'required' && capabilities.orderCreate < TAX_EXEMPT_REASON_ORDER_CREATE;
  if (taxExempt === true) capabilities.taxExempt = true;
  else if (taxExempt !== undefined) warn('ignoring a malformed taxExempt');
  if (taxExemptCoupons === true) {
    if (taxExempt === true) capabilities.taxExemptCoupons = true;
    else warn('ignoring taxExemptCoupons without taxExempt');
  } else if (taxExemptCoupons !== undefined && !unsupportedReason) warn('ignoring a malformed taxExemptCoupons');
  if (unsupportedReason) {
    delete capabilities.taxExempt;
    delete capabilities.taxExemptCoupons;
    warn('ignoring taxExempt: taxExemptReason is required but order.create is below 13');
  } else if (taxExemptReason === 'optional' || taxExemptReason === 'required') {
    if (taxExempt === true) capabilities.taxExemptReason = taxExemptReason;
    else warn('ignoring taxExemptReason without taxExempt');
  } else if (taxExemptReason !== undefined) warn('ignoring a malformed taxExemptReason');
  return capabilities;
}
