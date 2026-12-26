import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { Cashier, ProductEdit, ProductEditChange, ProductEditField, ProductEditSnapshot, ProductEditTarget, SyncContext } from '@tallyui/core';
import { can } from '../cashier/can';

export type ProductEditPhase = 'idle' | 'reading' | 'open' | 'saving';

/** `key` names the meta key on a notice that a meta commit ends in; every other notice leaves it off. */
export type ProductEditNotice =
  | { kind: 'conflict' | 'already'; field: ProductEditField; key?: string; snapshot: ProductEditSnapshot }
  | { kind: 'refused'; field: ProductEditField; key?: string; code: 'invalid' | 'forbidden' | 'not_found'; message?: string; reason?: 'sale_not_below_regular' }
  | { kind: 'read_failed'; field: ProductEditField; key?: string; error: unknown }
  | { kind: 'unconfirmed'; field: ProductEditField; key?: string; error: unknown };

export interface ProductEditCell {
  phase: ProductEditPhase;
  snapshot: ProductEditSnapshot | null;
  notice: ProductEditNotice | null;
  earlierNotices?: readonly ProductEditNotice[];
}

/** The value a commit asks for. Prices: minor units (`null` clears a sale price). Stock: a count. Manage stock: `'on'` or `'off'`. Name and status: a string. Sku and barcode: a string, or `null` to clear it. Categories: the full id list. Meta: one key and its new value (`null` deletes it). */
export type ProductEditValue = number | string | null | readonly string[] | { key: string; value: string | null };

export interface ProductEditController {
  targetOf(doc: unknown): ProductEditTarget | null;
  stateOf(target: ProductEditTarget): ProductEditCell;
  open(target: ProductEditTarget, field: ProductEditField): void;
  commit(target: ProductEditTarget, field: ProductEditField, to: ProductEditValue): void;
  dismiss(target: ProductEditTarget, notice?: ProductEditNotice): void;
}

export interface UseProductEditOptions {
  productEdit: ProductEdit | undefined;
  context: SyncContext | null;
  cashier: Cashier | null | undefined;
  targetOf: (doc: unknown) => ProductEditTarget | null;
  /**
   * Called once for each change that was sent, except a refused one. The store's value may now
   * differ from the till's copy, so a host can ask for a product pull. Do not rely on it for a
   * late answer: a change unanswered after 15 seconds ends as `unconfirmed` and is not reported
   * again. Not called when the store, cashier or permission changed before the answer.
   */
  onSettled?: (target: ProductEditTarget, outcome: 'saved' | 'already' | 'conflict' | 'unconfirmed') => void;
}

interface Entry extends ProductEditCell {
  field: ProductEditField;
  key?: string; // a meta commit's key; absent for any other field and after an open
}

/**
 * How long a connector's read or write may take before the cell stops waiting (#1515).
 * 15 s covers a slow admin API round trip on a poor till connection. An answer after
 * that is ignored: the cashier sees read_failed or unconfirmed and checks the store.
 */
const PRODUCT_EDIT_WAIT_MS = 15_000;

function withinWait<T>(run: () => Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const expiry = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('The store did not answer within 15 seconds.')), PRODUCT_EDIT_WAIT_MS);
  });
  return Promise.race([run(), expiry]).finally(() => clearTimeout(timer));
}

function keyOf({ productId, variantId }: ProductEditTarget) {
  return JSON.stringify([productId, variantId]);
}

// A new read answers the previous read's outcome, while a save's outcome stays.
function noticeOnRead(entry?: Entry) {
  const notice = entry?.notice ?? null;
  if (entry?.phase === 'idle' && (notice?.kind === 'read_failed' || (notice?.kind === 'refused' && notice.code === 'not_found'))) return null;
  return notice;
}

/** The ids of a categories commit, or null when `to` is not an array of strings. */
function idsOf(to: ProductEditValue): readonly string[] | null {
  return Array.isArray(to) && to.every((id) => typeof id === 'string') ? to : null;
}

/** The key and value of a meta commit, or null when `to` is not a `{ key: string; value: string | null }` object. */
function metaOf(to: ProductEditValue): { key: string; value: string | null } | null {
  if (typeof to !== 'object' || to === null || Array.isArray(to)) return null;
  const { key, value } = to as { key?: unknown; value?: unknown };
  return typeof key === 'string' && (value === null || typeof value === 'string') ? { key, value } : null;
}

function changeFrom(snapshot: ProductEditSnapshot, field: ProductEditField, to: ProductEditValue): ProductEditChange | null {
  switch (field) {
    case 'basePrice': {
      if (!snapshot.basePrice || typeof to !== 'number') return null;
      const { amount: from, currency, taxInclusive } = snapshot.basePrice;
      return from === to ? null : { field, from, to, basis: { currency, taxInclusive } };
    }
    case 'salePrice': {
      if (!snapshot.salePrice || (to !== null && typeof to !== 'number')) return null;
      const { amount: from, currency, taxInclusive } = snapshot.salePrice;
      return from === to ? null : { field, from, to, basis: { currency, taxInclusive } };
    }
    case 'stockOnHand': {
      if (!snapshot.stockOnHand || typeof to !== 'number') return null;
      const { quantity: from, location } = snapshot.stockOnHand;
      return from === to ? null : { field, from, to, locationId: location?.id ?? null };
    }
    case 'manageStock': {
      if (!snapshot.manageStock || (to !== 'on' && to !== 'off')) return null;
      const { value: from } = snapshot.manageStock;
      return from === to ? null : { field, from, to };
    }
    case 'name': {
      if (!snapshot.name || typeof to !== 'string') return null;
      const { value: from } = snapshot.name;
      return from === to ? null : { field, from, to };
    }
    case 'sku': {
      if (!snapshot.sku || (to !== null && typeof to !== 'string')) return null;
      const { value: from } = snapshot.sku;
      return from === to ? null : { field, from, to };
    }
    case 'barcode': {
      if (!snapshot.barcode || (to !== null && typeof to !== 'string')) return null;
      const { value: from } = snapshot.barcode;
      return from === to ? null : { field, from, to };
    }
    case 'status': {
      if (!snapshot.status || typeof to !== 'string') return null;
      const { value: from } = snapshot.status;
      return from === to ? null : { field, from, to };
    }
    case 'categories': {
      const ids = idsOf(to);
      if (!snapshot.categories || !ids) return null;
      // Categories compare as sets (ADR-095 d9): the same distinct ids in any order send nothing.
      const current = new Set(snapshot.categories.ids);
      const next = new Set(ids);
      const same = current.size === next.size && Array.from(next).every((id) => current.has(id));
      return same ? null : { field, from: Array.from(snapshot.categories.ids), to: Array.from(ids) };
    }
    case 'meta': {
      const edit = metaOf(to);
      if (!snapshot.meta || !edit) return null;
      const { values, locked, lockedPrefixes } = snapshot.meta;
      const { key, value } = edit;
      // A locked key, or one with the platform's internal prefix, is never written (ADR-095 d9).
      if (key === '' || locked.includes(key) || lockedPrefixes.some((prefix) => key.startsWith(prefix))) return null;
      // A key missing from values compares as null: from null creates it, to null deletes it.
      const from = Object.hasOwn(values, key) ? values[key] : null;
      return from === value ? null : { field, key, from, to: value };
    }
  }
}

export function useProductEdit({ productEdit, context, cashier, targetOf, onSettled }: UseProductEditOptions): ProductEditController | null {
  const { connectorId, baseUrl, pricingContext } = context ?? {};
  const pricing = pricingContext && JSON.stringify(pricingContext, Object.keys(pricingContext).sort());
  const cashierId = cashier?.id;
  const mayEdit = can(cashier, 'editProducts');
  // Returning to the same store after a switch starts a distinct session.
  const session = useMemo(() => ({ connectorId, baseUrl, pricing, cashierId, mayEdit }),
    [connectorId, baseUrl, pricing, cashierId, mayEdit]);
  const [state, setState] = useState<{ session: typeof session; entries: Record<string, Entry> }>({ session, entries: {} });
  const latest = useRef(state.entries);
  const saves = useRef(new Map<string, { changes: ProductEditChange[]; next: number }>());
  const owner = useRef(session);
  const active = useRef<typeof session | null>(null);
  const source = useRef<{ productEdit: ProductEdit; context: SyncContext } | null>(null);
  const settled = useRef(onSettled);
  useLayoutEffect(() => {
    source.current = productEdit && context ? { productEdit, context } : null;
    settled.current = onSettled;
  });
  useLayoutEffect(() => {
    const queues = saves.current;
    if (owner.current !== session) {
      owner.current = session;
      latest.current = {};
      queues.clear();
    }
    active.current = session;
    return () => {
      active.current = null;
      // A hidden editor can return to the same session. Keep only changes already sent.
      for (const queue of queues.values()) queue.changes.length = queue.next;
    };
  }, [session]);

  return useMemo<ProductEditController | null>(() => {
    if (!productEdit || !context || !mayEdit) return null;
    const entries = state.session === session ? state.entries : {};

    function put(key: string, entry: Entry, current = active.current) {
      if (current !== session) return;
      latest.current = { ...latest.current, [key]: entry };
      setState({ session, entries: latest.current });
    }

    async function settle(key: string, pending: Entry, failure: 'read_failed' | 'unconfirmed', run: () => Promise<ProductEditCell>,
      save?: (change: ProductEditChange, previous: ProductEditCell) => void, previous?: ProductEditCell, sent?: ProductEditTarget) {
      put(key, pending);
      let cell: ProductEditCell;
      try {
        cell = await withinWait(run);
      } catch (error) {
        const tag = pending.key === undefined ? {} : { key: pending.key };
        cell = { phase: 'idle', snapshot: null, notice: { kind: failure, field: pending.field, ...tag, error } };
      }
      if (owner.current !== session) return;
      // Read before the merge below, which can put an earlier change's notice on this cell.
      const outcome = cell.notice?.kind ?? 'saved';
      if (sent && outcome !== 'refused' && outcome !== 'read_failed') {
        try {
          settled.current?.(sent, outcome);
        } catch {
          // The host's error must not stop the cell or the waiting changes.
        }
      }
      if (previous?.notice) {
        if (cell.notice) cell.earlierNotices = [...(previous.earlierNotices ?? []), previous.notice];
        else cell = { ...previous, snapshot: cell.snapshot };
      }
      const queue = saves.current.get(key);
      if (active.current === session && cell.phase === 'open' && queue && queue.next < queue.changes.length && save && source.current) {
        return save(queue.changes[queue.next++], cell);
      }
      saves.current.delete(key);
      put(key, { field: pending.field, ...cell }, owner.current);
    }

    return {
      targetOf,
      stateOf(target) {
        const entry = entries[keyOf(target)];
        if (!entry) return { phase: 'idle', snapshot: null, notice: null };
        const { phase, snapshot, notice } = entry;
        if (entry.earlierNotices) return { phase, snapshot, notice, earlierNotices: entry.earlierNotices };
        return { phase, snapshot, notice };
      },
      open(target, field) {
        if (active.current !== session || !source.current) return;
        const { productEdit, context } = source.current;
        const key = keyOf(target);
        const entry = latest.current[key];
        if (entry?.phase === 'reading' || entry?.phase === 'saving') return;

        const notice = noticeOnRead(entry);
        void settle(key, { ...entry, phase: 'reading', snapshot: entry?.snapshot ?? null, notice, field }, 'read_failed', async () => {
          const snapshot = await productEdit.read(context, target);
          return snapshot ? { ...latest.current[key], phase: 'open', snapshot } : {
            phase: 'idle', snapshot: null, notice: { kind: 'refused', field, code: 'not_found' },
          };
        });
      },
      commit(target, field, to) {
        if (active.current !== session || !source.current) return;
        const key = keyOf(target);
        const entry = latest.current[key];
        if ((entry?.phase !== 'open' && entry?.phase !== 'saving') || !entry.snapshot) return;
        const change = changeFrom(entry.snapshot, field, to);
        const shown = entries[key]?.snapshot;
        if (!change || !shown) return;
        if (shown !== entry.snapshot) {
          if (change.field === 'categories') {
            // Reuse the set comparison against the newest ids.
            if (!shown.categories || changeFrom(shown, field, change.from)) return;
          } else {
            const rendered = changeFrom(shown, field, to);
            if (!rendered || rendered.field !== change.field || rendered.from !== change.from || rendered.to !== change.to) return;
            if ('basis' in change && (!('basis' in rendered) || rendered.basis.currency !== change.basis.currency ||
              rendered.basis.taxInclusive !== change.basis.taxInclusive)) return;
            if ('locationId' in change && (!('locationId' in rendered) || rendered.locationId !== change.locationId)) return;
            if ('key' in change && (!('key' in rendered) || rendered.key !== change.key)) return;
          }
        }

        // Keep finished changes too, so each field or meta key is sent only once per run.
        const run = saves.current.get(key);
        if (entry.phase === 'saving' && !run) return;
        const queue = run?.changes ?? [];
        if (queue.some((other) => other.field === field && (change.field !== 'meta' ||
          (other.field === 'meta' && other.key === change.key)))) return;
        queue.push(change);
        if (queue.length > 1) return;
        saves.current.set(key, { changes: queue, next: 1 });
        const save = (change: ProductEditChange, previous: ProductEditCell) => {
          const { productEdit, context } = source.current!;
          const { field } = change;
          const tag = change.field === 'meta' ? { key: change.key } : {};
          void settle(key, { phase: 'saving', snapshot: entry.snapshot, notice: null, field, ...tag }, 'unconfirmed', async () => {
            const result = await productEdit.update(context, target, change);
            if (result.status === 'refused') {
              return { phase: 'open', snapshot: previous.snapshot, notice: {
                kind: 'refused', field, ...tag, code: result.code,
                ...(result.message !== undefined ? { message: result.message } : {}),
                ...(result.reason !== undefined ? { reason: result.reason } : {}),
              } };
            }
            const { status, snapshot } = result;
            return { phase: 'open', snapshot, notice: status === 'saved' ? null : { kind: status, field, ...tag, snapshot } };
          }, save, previous, target);
        };
        save(change, { ...entry, notice: null });
      },
      dismiss(target, notice) {
        const key = keyOf(target);
        const entry = latest.current[key];
        if (!entry?.notice) return;
        const { earlierNotices = [], ...rest } = entry;
        const kept = notice ? [...earlierNotices, entry.notice].filter((item) => item !== notice) : [];
        put(key, { ...rest, notice: kept.pop() ?? null, ...(kept.length ? { earlierNotices: kept } : {}) });
      },
    };
  }, [state, session, productEdit, context, mayEdit, targetOf]);
}
