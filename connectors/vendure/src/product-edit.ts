import { CustomerServiceError, decideProductEdit, minorUnitDigits, type ProductEdit, type ProductEditChange, type ProductEditResult, type ProductEditSnapshot, type ProductEditTarget, type SyncContext } from '@tallyui/core';
import { DEFAULT_VENDURE_MONEY_PRECISION, vendureIsoMinor } from './money-precision';
import { routeRefusal } from './session-probe';

// The Vendure POS plugin's GET and POST /tally/v1/products/:id/edit (#2031). The plugin runs the compare-and-set in one
// locked transaction on the raw stored price.

// The permissions the plugin's GET and POST /tally/v1/products/:id/edit accept (their @Allow, product-edit.controller.ts);
// a signed-in 403 lacks all of them.
const PRODUCT_EDIT_ACCEPTS = ['TallyPosSell', 'CreateOrder', 'UpdateCatalog', 'UpdateProduct'] as const;
const NOT_FOUND = Symbol('not_found');
const plain = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

async function request(context: SyncContext, target: ProductEditTarget, change?: ProductEditChange) {
  const path = `/tally/v1/products/${encodeURIComponent(target.productId)}/edit`;
  const init = change
    ? { method: 'POST', headers: { 'Content-Type': 'application/json', ...context.headers },
        body: JSON.stringify({ change, ...(target.variantId === undefined ? {} : { variantId: target.variantId }) }) }
    : { method: 'GET', headers: context.headers };
  const query = !change && target.variantId !== undefined ? `?variantId=${encodeURIComponent(target.variantId)}` : '';
  let response: Response;
  try {
    response = await (context.fetch ?? globalThis.fetch)(`${context.baseUrl}${path}${query}`, { ...init, signal: context.signal });
  } catch (error) {
    if (context.signal?.aborted) throw error;
    const message = error && typeof error === 'object' && 'message' in error && typeof error.message === 'string' ? error.message : String(error);
    throw new CustomerServiceError('network', message);
  }
  if (response.status === 401 || response.status === 403) {
    throw await routeRefusal(context, path, response.status, PRODUCT_EDIT_ACCEPTS)
      ?? new CustomerServiceError('server', `Vendure refused ${path} and the session check failed (HTTP ${response.status})`, { status: response.status });
  }
  return response;
}

function unexpected(response: Response) {
  return new CustomerServiceError('server', 'unexpected response', { status: response.status });
}

async function json(response: Response): Promise<unknown> {
  try { return await response.json(); } catch { return undefined; }
}

/** A 2xx body, or `NOT_FOUND` for the plugin's own 404, which always carries a `code`; one without is a plugin that predates the routes. */
async function answer(response: Response): Promise<unknown> {
  const body = await json(response);
  if (response.status === 404) {
    if (plain(body) && typeof body.code === 'string') return NOT_FOUND;
    throw new CustomerServiceError('server', 'The Vendure POS plugin has no product edit route; update the plugin', { status: 404 });
  }
  if (response.status === 503) {
    throw new CustomerServiceError('server', plain(body) && typeof body.message === 'string' ? body.message : 'busy', { status: 503 });
  }
  if (!response.ok) throw new CustomerServiceError('server', `HTTP ${response.status}`, { status: response.status });
  if (body === undefined) throw unexpected(response);
  return body;
}

/** The plugin's result with only the contract's keys, or `undefined` when it is not one. */
function toResult(body: unknown): ProductEditResult | undefined {
  if (!plain(body)) return undefined;
  const { status, snapshot, code, message } = body;
  if ((status === 'saved' || status === 'already' || status === 'conflict') && plain(snapshot)) return { status, snapshot: snapshot as ProductEditSnapshot };
  if (status !== 'refused' || (code !== 'invalid' && code !== 'forbidden' && code !== 'not_found') || (message !== undefined && typeof message !== 'string')) return undefined;
  return { status, code, ...(message === undefined ? {} : { message }) };
}

async function readRaw(context: SyncContext, target: ProductEditTarget): Promise<ProductEditSnapshot | null> {
  const response = await request(context, target);
  const body = await answer(response);
  if (body === NOT_FOUND) return null;
  if (!plain(body) || !Object.hasOwn(body, 'snapshot') || (body.snapshot !== null && !plain(body.snapshot))) throw unexpected(response);
  return body.snapshot as ProductEditSnapshot | null;
}

function isoSnapshot(snapshot: ProductEditSnapshot, precision: number): ProductEditSnapshot {
  const { basePrice } = snapshot;
  // Leave salePrice unchanged: the Vendure plugin never offers it.
  if (!basePrice) return snapshot;
  return { ...snapshot, basePrice: { ...basePrice, amount: vendureIsoMinor(basePrice.amount, precision, basePrice.currency) } };
}

async function read(context: SyncContext, target: ProductEditTarget, precision: number) {
  const raw = await readRaw(context, target);
  return raw && isoSnapshot(raw, precision);
}

export const createVendureProductEdit = (moneyPrecision = DEFAULT_VENDURE_MONEY_PRECISION): ProductEdit => ({
  read: (context, target) => read(context, target, moneyPrecision),
  async update(context, target, change) {
    // Vendure never offers these fields; core decides from a fresh read, so a field missing from the snapshot is a conflict
    // as every connector answers (integration conformance), where the plugin would answer invalid.
    if (change.field === 'salePrice' || change.field === 'categories' || change.field === 'meta') {
      const decision = decideProductEdit(change, await read(context, target, moneyPrecision));
      if ('status' in decision) return decision;
      throw new CustomerServiceError('server', 'unexpected write decision');
    }
    if (change.field === 'basePrice') {
      const { currency } = change.basis;
      const exponent = !currency || currency === 'XXX' ? moneyPrecision : minorUnitDigits(currency);
      if (exponent !== moneyPrecision) {
        if (!Number.isSafeInteger(change.to)) return { status: 'refused', code: 'invalid' };
        const factor = 10 ** Math.abs(moneyPrecision - exponent);
        if (moneyPrecision < exponent && change.to % factor !== 0) {
          return { status: 'refused', code: 'invalid', message: `This store keeps ${currency} prices to ${moneyPrecision} decimal places, so this price cannot be saved exactly.` };
        }
        const scaled = moneyPrecision > exponent ? change.to * factor : change.to / factor;
        if (!Number.isSafeInteger(scaled)) return { status: 'refused', code: 'invalid' };
        const raw = await readRaw(context, target);
        const decision = decideProductEdit(change, raw && isoSnapshot(raw, moneyPrecision));
        if ('status' in decision) return decision;
        // The plugin's compare-and-set on the raw from still guards a change between the GET and the POST.
        change = { ...change, from: raw!.basePrice!.amount, to: scaled };
      }
    }
    const response = await request(context, target, change);
    if (response.status === 400) {
      // Nest's body parser answers malformed JSON with 400.
      const body = await json(response);
      return { status: 'refused', code: 'invalid', ...(plain(body) && typeof body.message === 'string' ? { message: body.message.slice(0, 200) } : {}) };
    }
    const body = await answer(response);
    if (body === NOT_FOUND) return { status: 'refused', code: 'not_found' };
    const result = toResult(body);
    if (!result) throw unexpected(response);
    return 'snapshot' in result ? { ...result, snapshot: isoSnapshot(result.snapshot, moneyPrecision) } : result;
  },
});
