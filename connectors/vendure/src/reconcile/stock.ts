import type { StockReconcileAdapter } from '@tallyui/core';

import { gql } from '../replication/products';

type StockLevel = { stockLocationId: string; stockOnHand: number; stockAllocated: number };

/** Admin API maximum `take`. */
const PAGE_SIZE = 1000;
// Each product brings all its variants, so keep this page smaller than the variant list's.
const PRODUCTS_PER_REQUEST = 100;

const STOCK_LEVELS = 'stockLevels { stockLocationId stockOnHand stockAllocated }';

const VARIANT_STOCK_QUERY = `
  query VariantStock($options: ProductVariantListOptions) {
    productVariants(options: $options) {
      items { id ${STOCK_LEVELS} }
      totalItems
    }
  }
`;

const PRODUCT_STOCK_QUERY = `
  query ProductStock($options: ProductListOptions) {
    products(options: $options) { items { variants { id ${STOCK_LEVELS} } } }
  }
`;

/** Compared by value as sorted tuples; neither key nor level order is guaranteed. */
const levelsKey = (levels: StockLevel[] = []) =>
  levels.map((l) => JSON.stringify([l.stockLocationId, l.stockOnHand, l.stockAllocated])).sort().join();

/**
 * Stock reconciler for Vendure products (ADR-060). Stock edits bump only the
 * variant's updatedAt and allocations bump nothing, so replication misses them.
 * Pages are keyed by variant id; each value is the variant's stockLevels.
 */
export const vendureStockReconcile: StockReconcileAdapter = {
  async *fetchPages(context) {
    for (let skip = 0, total = 1; skip < total; skip += PAGE_SIZE) {
      const body = await gql(context, VARIANT_STOCK_QUERY, { options: { take: PAGE_SIZE, skip, sort: { id: 'ASC' } } });
      const { items, totalItems } = body.data.productVariants as { items: Array<{ id: string; stockLevels: StockLevel[] }>; totalItems: number };
      total = totalItems;
      yield new Map(items.map((v) => [v.id, v.stockLevels]));
    }
  },
  async fetchForProducts(productIds, context) {
    const stock = new Map<string, StockLevel[]>();
    for (let i = 0; i < productIds.length; i += PRODUCTS_PER_REQUEST) {
      const ids = productIds.slice(i, i + PRODUCTS_PER_REQUEST);
      const body = await gql(context, PRODUCT_STOCK_QUERY, { options: { take: ids.length, filter: { id: { in: ids } } } });
      for (const product of body.data.products.items) {
        for (const variant of product.variants ?? []) stock.set(variant.id, variant.stockLevels);
      }
    }
    return stock;
  },
  overlay(doc, stock) {
    const variants: any[] = doc.variants ?? [];
    let changed = false;
    const next = variants.map((v) => {
      const levels = stock.get(v.id) as StockLevel[] | undefined;
      if (!levels || levelsKey(levels) === levelsKey(v.stockLevels)) return v;
      changed = true;
      return { ...v, stockLevels: levels };
    });
    return changed ? { variants: next } : undefined;
  },
};
