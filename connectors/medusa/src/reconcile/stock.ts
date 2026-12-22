import type { StockReconcileAdapter } from '@tallyui/core';
import { adminGet } from '../admin-get';
import { MAX_IDS_PER_REQUEST } from './ids';

type Level = { stocked_quantity: number; reserved_quantity: number; location_id?: string };

/** Admin API list limit; about 6 requests for 5,000 inventory items. */
const PAGE_SIZE = 1000;
const FIELDS = 'id,location_levels.stocked_quantity,location_levels.reserved_quantity,location_levels.location_id';
const PRODUCT_FIELDS = [
  'id', '+variants.inventory_items.inventory_item_id',
  '+variants.inventory_items.inventory.location_levels.stocked_quantity',
  '+variants.inventory_items.inventory.location_levels.reserved_quantity',
  '+variants.inventory_items.inventory.location_levels.location_id',
].join(',');

const levels = (inventory: { location_levels?: Level[] }) =>
  (inventory.location_levels ?? []).map(({ stocked_quantity, reserved_quantity, location_id }) => ({
    stocked_quantity, reserved_quantity, ...(location_id === undefined ? {} : { location_id }),
  }));

/**
 * Compare quantities per location so swapping counts between locations is a change.
 * Documents replicated without location IDs are overlaid once with the reconciled levels.
 */
const pairsKey = (levels: Level[] = []) =>
  levels.map((l) => JSON.stringify([l.location_id ?? '', l.stocked_quantity, l.reserved_quantity])).sort().join();

/**
 * Stock reconciler for Medusa v2 products (ADR-060). Inventory changes never
 * touch the product, so replication misses them. Pages are keyed by
 * inventory item id; each value is its location levels' quantities.
 */
export const medusaStockReconcile: StockReconcileAdapter = {
  async *fetchPages(context) {
    for (let offset = 0, count = 1; offset < count; offset += PAGE_SIZE) {
      // Offset paging needs a total order, or items can be skipped or repeated between pages.
      const params = new URLSearchParams({ limit: String(PAGE_SIZE), offset: String(offset), fields: FIELDS, order: 'id' });
      const data = await adminGet(`/admin/inventory-items?${params}`, context) as { inventory_items: Array<{ id: string; location_levels?: Level[] }>; count: number };
      count = data.count;
      yield new Map(data.inventory_items.map((item) => [item.id, levels(item)]));
    }
  },
  async fetchForProducts(productIds, context) {
    const stock = new Map<string, Level[]>();
    for (let i = 0; i < productIds.length; i += MAX_IDS_PER_REQUEST) {
      const chunk = productIds.slice(i, i + MAX_IDS_PER_REQUEST);
      const params = new URLSearchParams({ fields: PRODUCT_FIELDS, limit: String(chunk.length) });
      for (const id of chunk) params.append('id[]', id);
      const data = await adminGet(`/admin/products?${params}`, context);
      for (const product of data.products ?? []) {
        for (const variant of product.variants ?? []) {
          for (const { inventory_item_id, inventory } of variant.inventory_items ?? []) {
            if (inventory_item_id && inventory) stock.set(inventory_item_id, levels(inventory));
          }
        }
      }
    }
    return stock;
  },
  overlay(doc, stock) {
    let changed = false;
    const variants = (doc.variants ?? []).map((variant: any) => {
      let variantChanged = false;
      const inventory_items = (variant.inventory_items ?? []).map((item: any) => {
        const levels = stock.get(item.inventory_item_id) as Level[] | undefined;
        if (!levels || pairsKey(levels) === pairsKey(item.inventory?.location_levels)) return item;
        variantChanged = true;
        return { ...item, inventory: { ...item.inventory, location_levels: levels } };
      });
      if (!variantChanged) return variant;
      changed = true;
      return { ...variant, inventory_items };
    });
    return changed ? { variants } : undefined;
  },
};
