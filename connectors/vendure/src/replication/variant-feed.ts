import type { ReplicationAdapter, SyncContext } from '@tallyui/core';
import { gql, PRODUCT_LIST_QUERY, probeUpdatedAtSkew, toProductDocument, type VendureCustomFieldNames, type VendureProductCheckpoint } from './products';

/** Vendure Admin API maximum `take`; variant pages and parent re-fetch chunks use it. */
const MAX_TAKE = 1000;

const variants = (context: SyncContext, fields: string, options: Record<string, any>) => gql(context, `
  query GetVariants($options: ProductVariantListOptions) {
    productVariants(options: $options) { items { ${fields} } totalItems }
  }
`, { options }).then((res) => res.data.productVariants as { items: any[]; totalItems: number });
/** The newest variant: each pass's high water, and a fresh install's seed. */
const newest = (context: SyncContext) => variants(context, 'id updatedAt', { take: 1, sort: { updatedAt: 'DESC' } });

/**
 * Variant feed for Vendure products (ADR-060, decision 3).
 *
 * A variant price or stock edit bumps `ProductVariant.updatedAt` but not
 * `Product.updatedAt`, so the product feed never sees it. This pull adapter
 * pages changed variants with the same pass and high-water design as
 * `createVendureProductReplication` and re-delivers their parent products,
 * in the same document shape, into the `products` collection. It runs as a
 * sub-adapter of the connector's combined `replication.products` adapter
 * (`combinePullAdapters`), not as its own replication. Parents that no longer
 * exist are skipped; deletions are the id reconcile's job.
 *
 * On a fresh install `seedCheckpoint` starts the cursor at the variant high
 * water, read before the product feed's first pass, so the catalogue downloads
 * once. An upgrade (a stored product checkpoint, none for this feed) is not
 * seeded: its first pass re-delivers every product that has variants, once.
 * That is deliberate: it heals any price or stock change the product feed
 * missed before this feed existed.
 *
 * `variantPageSize` (the variant page `take`) is for tests and tuning.
 */
export const createVendureVariantFeedReplication = (barcodeField?: string, updatedAtSkewMs = 0, variantPageSize = MAX_TAKE, customFields?: VendureCustomFieldNames): ReplicationAdapter<any, VendureProductCheckpoint> => ({
  pull: {
    // The next call's unchanged-high-water check then ends at one read, unless
    // a variant changed since. The skew probe runs when a pass starts from it.
    async seedCheckpoint(context) {
      const head = await newest(context);
      return { skip: 0, updatedAt: head.items[0]?.updatedAt ?? '', passHighWater: undefined, passTotal: undefined };
    },
    async handler(lastCheckpoint, batchSize, context) {
      if (batchSize > MAX_TAKE || variantPageSize > MAX_TAKE) throw new Error('Vendure Admin API take must not exceed 1000');
      let passHighWater = lastCheckpoint?.passHighWater ?? lastCheckpoint?.updatedAt ?? '';
      let skip = lastCheckpoint?.skip ?? 0;
      let passTotal = lastCheckpoint?.passTotal;
      if (!skip) {
        const head = await newest(context);
        passHighWater = head.items[0]?.updatedAt ?? lastCheckpoint?.updatedAt ?? '';
        if (!head.items.length || (lastCheckpoint?.updatedAt && passHighWater === lastCheckpoint.updatedAt)) {
          return { documents: [], checkpoint: lastCheckpoint ?? { skip: 0, updatedAt: '' } };
        }
        await probeUpdatedAtSkew(passHighWater, updatedAtSkewMs, async (after) => {
          const probe = await variants(context, 'id updatedAt', { take: 1, sort: { updatedAt: 'DESC' }, filter: { updatedAt: { after } } });
          return probe.totalItems;
        });
      }
      const filter = lastCheckpoint?.updatedAt
        // Vendure after is strict; overlap by 1 ms to include timestamp ties.
        ? { updatedAt: { after: new Date(Date.parse(lastCheckpoint.updatedAt) - 1 - updatedAtSkewMs).toISOString() } }
        : undefined;
      const page = (from: number) => variants(context, 'id productId', { take: variantPageSize, skip: from, sort: { id: 'ASC' }, filter });

      // RxDB stops pulling on a page shorter than batchSize, so keep reading
      // variant pages until enough parents are delivered or the pass ends.
      const seen = new Set<string>();
      const documents: Record<string, unknown>[] = [];
      let complete = false;
      while (!complete && documents.length < batchSize) {
        let data = await page(skip);
        if (skip > 0 && (!data.items.length || data.totalItems < (passTotal ?? data.totalItems))) {
          skip = 0; // Rows vanished mid-pass: restart; re-reads are harmless, skips are not.
          data = await page(0);
        }
        if (skip === 0) passTotal = data.totalItems;
        const parentIds = [...new Set(data.items.map((v) => String(v.productId)))].filter((id) => !seen.has(id));
        parentIds.forEach((id) => seen.add(id));
        if (parentIds.length) { // At most variantPageSize (<= MAX_TAKE) ids: one variant page's worth.
          const res = await gql(context, PRODUCT_LIST_QUERY(barcodeField, customFields), {
            options: { take: parentIds.length, filter: { id: { in: parentIds } } },
          });
          documents.push(...(res.data?.products?.items ?? []).map(toProductDocument));
        }
        skip += data.items.length;
        complete = skip >= data.totalItems || !data.items.length;
      }

      // Keep the lower bound fixed while paging by id; advance it only at pass end.
      // RxDB merges checkpoints, so explicitly clear pass state at completion.
      const checkpoint: VendureProductCheckpoint = complete
        ? { skip: 0, updatedAt: passHighWater, passHighWater: undefined, passTotal: undefined }
        : { skip, updatedAt: lastCheckpoint?.updatedAt ?? '', passHighWater, passTotal };
      // RxDB saves no checkpoint from an empty page. If this call's variant
      // pages mapped to no live parents but the cursor moved, the cursor would
      // stick mid-pass and a later change below it would be lost. Carry the
      // checkpoint on one current product; re-delivering it is harmless.
      const moved = (['skip', 'updatedAt', 'passHighWater', 'passTotal'] as const)
        .some((key) => checkpoint[key] !== lastCheckpoint?.[key]);
      if (!documents.length && moved) {
        const res = await gql(context, PRODUCT_LIST_QUERY(barcodeField, customFields), { options: { take: 1 } });
        documents.push(...(res.data?.products?.items ?? []).map(toProductDocument));
      }
      return { documents, checkpoint };
    },
  },
});
