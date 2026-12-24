import { ConnectorUnauthorizedError, CustomerServiceError, decideProductEdit, type ProductEditChange, type ProductEditResult, type ProductEditSnapshot, type SyncContext } from '@tallyui/core';

type HeldCategory = { id: string; name: string };
type Category = HeldCategory & { handle?: unknown; parent_category_id?: unknown };
type Product = { title: string; status: string; categories: HeldCategory[] };

const STATUSES = [['draft', 'Draft'], ['proposed', 'Proposed'], ['published', 'Published'], ['rejected', 'Rejected']];
const CATEGORY_GONE: ProductEditResult = { status: 'refused', code: 'invalid', message: 'One of these categories is no longer in the store.' };

export async function request(context: SyncContext, path: string, body?: Record<string, unknown>) {
  const init = body ? { method: 'POST', headers: { ...context.headers, 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
    : { method: 'GET', headers: context.headers };
  let response: Response;
  try {
    response = await (context.fetch ?? globalThis.fetch)(`${context.baseUrl}/admin/${path}`, { ...init, signal: context.signal });
  } catch (error) {
    const message = error && typeof error === 'object' && 'message' in error && typeof error.message === 'string' ? error.message : String(error);
    throw new CustomerServiceError('network', message);
  }
  if (response.status === 401 || (!body && response.status === 403)) {
    throw new ConnectorUnauthorizedError(`Medusa rejected the credentials (HTTP ${response.status})`, response.status as 401 | 403);
  }
  return response;
}

export function unexpected(response: Response) {
  return new CustomerServiceError('server', 'unexpected response', { status: response.status });
}

export async function json(response: Response) {
  if (!response.ok) throw new CustomerServiceError('server', `HTTP ${response.status}`, { status: response.status });
  try { return await response.json(); } catch { throw unexpected(response); }
}

/** The store's refusal of a catalogue field, or undefined when it did not refuse. */
export async function refusalOf(response: Response): Promise<ProductEditResult | undefined> {
  if (response.status === 400) {
    // Show the store's text to the cashier: Medusa's unique indexes reject a duplicate barcode or SKU with a 400 naming it.
    const body = await response.json().catch(() => null);
    const message = body?.message;
    return { status: 'refused', code: 'invalid', ...(typeof message === 'string' && message.trim() ? { message } : {}) };
  }
  if (response.status === 403) return { status: 'refused', code: 'forbidden' };
  if (response.status === 404) return { status: 'refused', code: 'not_found' };
  return undefined;
}

function isCategory(row: Partial<HeldCategory> | null | undefined) {
  return typeof row?.id === 'string' && typeof row.name === 'string';
}

async function productOf(response: Response, listed: Map<string, Category> | string): Promise<Product> {
  const product = (await json(response))?.product;
  // Medusa can leave the categories out for an account that may not read them; they are read-only then.
  const categories = product?.categories ?? (typeof listed === 'string' ? [] : undefined);
  if (typeof product?.title !== 'string' || typeof product.status !== 'string' ||
      !Array.isArray(categories) || !categories.every(isCategory)) throw unexpected(response);
  return { ...product, categories };
}

/** One page of the category list, or null when the store account may not read categories. */
async function categoryPage(context: SyncContext, offset: number) {
  try {
    return await request(context, `product-categories?fields=id,name,handle,parent_category_id&order=id&limit=100&offset=${offset}`);
  } catch (error) {
    // Medusa guards categories with their own policy, so an account without it can still edit the other fields.
    if (error instanceof ConnectorUnauthorizedError && error.status === 403) return null;
    throw error;
  }
}

/** Every category of the store by id, or the reason they are read-only here. */
async function listCategories(context: SyncContext): Promise<Map<string, Category> | string> {
  const listed = new Map<string, Category>();
  let offset = 0;
  for (let page = 0; page < 20; page++) {
    const response = await categoryPage(context, offset);
    if (!response) return "Your store account can't read the categories.";
    const body = await json(response);
    const rows = body?.product_categories;
    if (!Array.isArray(rows) || !rows.every(isCategory) || !Number.isSafeInteger(body.count)) throw unexpected(response);
    for (const row of rows) listed.set(row.id, row);
    offset += rows.length;
    if (offset >= body.count) return listed;
  }
  return 'This store has too many categories to edit here.';
}

function pathOf(category: Category, all: Map<string, Category>) {
  const names: string[] = [];
  const walked = new Set<Category>();
  for (let at: Category | undefined = category; at && !walked.has(at); at = all.get(String(at.parent_category_id))) {
    walked.add(at);
    names.unshift(at.name);
  }
  return names.join(' / ');
}

function repeated(values: string[]) {
  const seen = new Set<string>();
  const twice = new Set<string>();
  for (const value of values) (seen.has(value) ? twice : seen).add(value);
  return twice;
}

/** The listed categories and the product's own, told apart by path, then by handle, where they share a name. */
function categoryOptions(listed: Map<string, Category>, held: HeldCategory[]) {
  const all = new Map<string, Category>(held.map(category => [category.id, category]));
  for (const [id, category] of listed) all.set(id, category);
  const categories = [...all.values()];
  const names = repeated(categories.map(({ name }) => name));
  const shown = categories.map(category => names.has(category.name) ? pathOf(category, all) : category.name);
  const paths = repeated(shown);
  return categories.map(({ id, name, handle }, index) =>
    ({ id, name: names.has(name) && paths.has(shown[index]) ? `${shown[index]} (${handle || id})` : shown[index] }))
    .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
}

function snapshotOf({ title, status, categories }: Product, listed: Map<string, Category> | string): ProductEditSnapshot {
  const statuses = STATUSES.some(([value]) => value === status) ? STATUSES : [...STATUSES, [status, status]];
  return {
    name: { value: title },
    // No status leaves the till: the product pull never removes a product for its status (ADR-095 d9).
    status: { value: status, options: statuses.map(([value, label]) => ({ value, label, leavesTill: false })) },
    ...(typeof listed === 'string' ? { readOnly: { categories: { reason: listed } } }
      : { categories: { ids: categories.map(({ id }) => id), options: categoryOptions(listed, categories), label: 'Categories' } }),
  };
}

function bodyOf(change: ProductEditChange) {
  switch (change.field) {
    case 'name': return { title: change.to };
    case 'status': return { status: change.to };
    // Medusa replaces the whole set with this list.
    case 'categories': return { categories: change.to.map(id => ({ id })) };
    default: throw new CustomerServiceError('server', 'unexpected write decision');
  }
}

/** The name, status and categories of one product. */
export async function readProduct(context: SyncContext, productId: string) {
  const path = `products/${encodeURIComponent(productId)}?fields=id,title,status,categories.id,categories.name`;
  // The list comes first: it can take many requests, and a write must follow the product it was decided on at once.
  const listed = await listCategories(context);
  const response = await request(context, path);
  if (response.status === 404) return null;
  return { path, listed, snapshot: snapshotOf(await productOf(response, listed), listed) };
}

/** Whether core refused well-formed categories, which leaves only an id the store no longer lists. */
function namesGoneCategory(change: ProductEditChange, decision: ProductEditResult) {
  if (change.field !== 'categories' || decision.status !== 'refused' || decision.code !== 'invalid') return false;
  // Without a product, core still refuses a malformed change as invalid, and answers not_found for any other.
  const shape = decideProductEdit(change, null);
  return 'code' in shape && shape.code === 'not_found';
}

export async function updateProduct(context: SyncContext, productId: string, change: ProductEditChange): Promise<ProductEditResult> {
  const fresh = await readProduct(context, productId);
  const decision = decideProductEdit(change, fresh?.snapshot ?? null);
  if ('status' in decision) return namesGoneCategory(change, decision) ? CATEGORY_GONE : decision;
  if (!fresh) throw new CustomerServiceError('server', 'unexpected write decision');
  const response = await request(context, fresh.path, bodyOf(change));
  if (response.status === 404 && change.field === 'categories') {
    // Medusa answers 404 for a missing category as well as a missing product.
    const again = await request(context, fresh.path);
    if (again.status !== 404) {
      await json(again);
      return CATEGORY_GONE;
    }
  }
  const refused = await refusalOf(response);
  if (refused) return refused;
  const snapshot = snapshotOf(await productOf(response, fresh.listed), fresh.listed);
  // The answer holds the value sent exactly when the same change has nothing left to write.
  const kept = decideProductEdit(change, snapshot);
  if (!('status' in kept) || kept.status !== 'already') throw unexpected(response);
  return { status: 'saved', snapshot };
}
