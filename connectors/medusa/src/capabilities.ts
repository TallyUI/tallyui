import { parseInfoCapabilities, SignInError, type ServerCapabilities } from '@tallyui/core';

/** Path of Medusa's own contract-capability endpoint (ADR-062), relative to the backend's base URL. */
export const CAPABILITIES_PATH = '/tally/v1/info';

/**
 * Reads the store's contract capabilities (ADR-062) and `taxRounding` (#287), with the
 * connector's usual injectable `fetch`. A 404 means an old plugin and gives the default;
 * a network failure, non-2xx other than 404/401, non-JSON 2xx or malformed `taxRounding`
 * is unknown and gives `undefined`. A 401 means rejected/expired credentials and throws.
 * Also reads the store's top-level `cashRounding` declaration (ADR-094).
 * Also reads the store's top-level `chargeTaxMode` declaration (MedusaPOS contract 15).
 */
export async function readCapabilities(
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
  if (res.status === 401) throw new SignInError('invalid_credentials', `Medusa rejected the credentials reading capabilities (HTTP 401)`);
  if (res.status === 404) return { orderCreate: 1 };
  if (!res.ok) return undefined;
  let body: unknown;
  try {
    body = await res.json();
  } catch {
    return undefined;
  }
  const warn = (reason: string) => console.warn(`@tallyui/connector-medusa: ${reason}`);
  const capabilities = parseInfoCapabilities(body, warn);
  if (!capabilities) return undefined;
  // ADR-094: the store carries order.create's cashRoundings only when its /info says cashRounding: true (#1526).
  const { cashRounding, chargeTaxMode } = body as { cashRounding?: unknown; chargeTaxMode?: unknown };
  if (cashRounding === true) capabilities.cashRounding = true;
  else if (cashRounding !== undefined) warn('ignoring a malformed cashRounding');
  // MedusaPOS contract 15: order.create takes a fee's and a shipping charge's own amountIncludesTax only when /info says chargeTaxMode: true (#1591).
  if (chargeTaxMode === true) capabilities.chargeTaxMode = true;
  else if (chargeTaxMode !== undefined) warn('ignoring a malformed chargeTaxMode');
  return capabilities;
}
