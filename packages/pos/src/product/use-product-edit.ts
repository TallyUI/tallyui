import { useEffect, useMemo, useRef, useState } from 'react';
import type { Cashier, ProductEdit, ProductEditChange, ProductEditField, ProductEditSnapshot, ProductEditTarget, SyncContext } from '@tallyui/core';
import { can } from '../cashier/can';

export type ProductEditPhase = 'idle' | 'reading' | 'open' | 'saving';

export type ProductEditNotice =
  | { kind: 'conflict' | 'already'; field: ProductEditField; snapshot: ProductEditSnapshot }
  | { kind: 'refused'; field: ProductEditField; code: 'invalid' | 'forbidden' | 'not_found' }
  | { kind: 'read_failed'; field: ProductEditField; error: unknown }
  | { kind: 'unconfirmed'; field: ProductEditField; error: unknown };

export interface ProductEditCell {
  phase: ProductEditPhase;
  snapshot: ProductEditSnapshot | null;
  notice: ProductEditNotice | null;
}

/** The value a cell asks for: minor units (or null to clear a sale price) for prices, a count for stock, on/off for manage stock. */
export type ProductEditValue = number | null | 'on' | 'off';

export interface ProductEditController {
  targetOf(doc: unknown): ProductEditTarget | null;
  stateOf(target: ProductEditTarget): ProductEditCell;
  open(target: ProductEditTarget, field: ProductEditField): void;
  commit(target: ProductEditTarget, field: ProductEditField, to: ProductEditValue): void;
  dismiss(target: ProductEditTarget): void;
}

export interface UseProductEditOptions {
  productEdit: ProductEdit | undefined;
  context: SyncContext | null;
  cashier: Cashier | null | undefined;
  targetOf: (doc: unknown) => ProductEditTarget | null;
}

interface Entry extends ProductEditCell {
  field: ProductEditField;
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
    // Catalogue fields (ADR-095 d9) are wired in VP-10.2n S2.
    default: return null;
  }
}

export function useProductEdit({ productEdit, context, cashier, targetOf }: UseProductEditOptions): ProductEditController | null {
  const [entries, setEntries] = useState<Record<string, Entry>>({});
  const latest = useRef(entries);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  return useMemo<ProductEditController | null>(() => {
    if (!productEdit || !context || !can(cashier, 'editProducts')) return null;

    function put(key: string, entry: Entry) {
      latest.current = { ...latest.current, [key]: entry };
      setEntries(latest.current);
    }

    async function settle(key: string, pending: Entry, failure: 'read_failed' | 'unconfirmed', run: () => Promise<ProductEditCell>) {
      put(key, pending);
      let cell: ProductEditCell;
      try {
        cell = await withinWait(run);
      } catch (error) {
        cell = { phase: 'idle', snapshot: null, notice: { kind: failure, field: pending.field, error } };
      }
      if (mounted.current) put(key, { ...pending, ...cell });
    }

    return {
      targetOf,
      stateOf(target) {
        const entry = entries[keyOf(target)];
        if (!entry) return { phase: 'idle', snapshot: null, notice: null };
        const { phase, snapshot, notice } = entry;
        return { phase, snapshot, notice };
      },
      open(target, field) {
        const key = keyOf(target);
        const entry = latest.current[key];
        if (entry?.phase === 'reading' || entry?.phase === 'saving') return;

        const notice = entry?.notice ?? null;
        void settle(key, { phase: 'reading', snapshot: entry?.snapshot ?? null, notice, field }, 'read_failed', async () => {
          const snapshot = await productEdit.read(context, target);
          return snapshot ? { phase: 'open', snapshot, notice: latest.current[key].notice } : {
            phase: 'idle', snapshot: null, notice: { kind: 'refused', field, code: 'not_found' },
          };
        });
      },
      commit(target, field, to) {
        const key = keyOf(target);
        const entry = latest.current[key];
        if (entry?.phase !== 'open' || !entry.snapshot) return;
        const change = changeFrom(entry.snapshot, field, to);
        if (!change) return;

        void settle(key, { ...entry, phase: 'saving', field, notice: null }, 'unconfirmed', async () => {
          const result = await productEdit.update(context, target, change);
          if (result.status === 'refused') {
            return { phase: 'open', snapshot: entry.snapshot, notice: { kind: 'refused', field, code: result.code } };
          }
          const { status, snapshot } = result;
          return { phase: 'open', snapshot, notice: status === 'saved' ? null : { kind: status, field, snapshot } };
        });
      },
      dismiss(target) {
        const key = keyOf(target);
        const entry = latest.current[key];
        if (entry?.notice) put(key, { ...entry, notice: null });
      },
    };
  }, [entries, productEdit, context, cashier, targetOf]);
}
