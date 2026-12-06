import type { RxJsonSchema } from 'rxdb';

/**
 * RxDB schema for Vendure products.
 *
 * Mirrors the Vendure GraphQL Admin API product shape. Key differences:
 * - Uses `name` (like WooCommerce, unlike Medusa's `title`)
 * - Prices are integers in cents on `variants[].priceWithTax`
 * - Images use `assets[].preview` and `featuredAsset.preview`
 * - Categories are `collections[].name`; each collection's `featuredAsset.preview` is its category picture
 * - Stock level is a string (`IN_STOCK`, `OUT_OF_STOCK`, `LOW_STOCK`)
 * - No native barcode field (custom fields only)
 */
export const vendureProductSchema: RxJsonSchema<any> = {
  // 1: declares variant trackInventory/outOfStockThreshold/useGlobalOutOfStockThreshold/enabled
  // (backlog 28). 2: declares variant taxCategory { id } (#288). 3: declares optionGroups and
  // variant options[].groupId (vendurepos gap 2.5). 4: declares product customFields (#1742). A bump drops and resyncs
  // (ConnectorSchemas, ADR-060 amendment 9).
  // 5: declares collections[].featuredAsset (vendurepos 1.5).
  version: 5,
  primaryKey: 'id',
  type: 'object',
  properties: {
    id: { type: 'string', maxLength: 100 },
    name: { type: 'string' },
    slug: { type: 'string', maxLength: 255 },
    description: { type: 'string' },
    enabled: { type: 'boolean' },
    customFields: { type: 'object' },
    featuredAsset: {
      type: ['object', 'null'],
      properties: {
        id: { type: 'string' },
        preview: { type: 'string' },
      },
    },
    assets: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          preview: { type: 'string' },
        },
      },
    },
    collections: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          name: { type: 'string' },
          slug: { type: 'string' },
          featuredAsset: {
            type: ['object', 'null'],
            properties: { id: { type: 'string' }, preview: { type: 'string' } },
          },
        },
      },
    },
    facetValues: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          name: { type: 'string' },
          code: { type: 'string' },
          facet: {
            type: 'object',
            properties: {
              id: { type: 'string' },
              name: { type: 'string' },
            },
          },
        },
      },
    },
    variants: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          name: { type: 'string' },
          sku: { type: 'string' },
          price: { type: 'number' },
          priceWithTax: { type: 'number' },
          currencyCode: { type: 'string' },
          stockLevel: { type: 'string' },
          stockOnHand: { type: 'number' },
          stockLevels: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                stockLocationId: { type: 'string' },
                stockOnHand: { type: 'number' },
                stockAllocated: { type: 'number' },
              },
            },
          },
          trackInventory: { type: 'string' },
          outOfStockThreshold: { type: 'number' },
          useGlobalOutOfStockThreshold: { type: 'boolean' },
          enabled: { type: 'boolean' },
          featuredAsset: {
            type: ['object', 'null'],
            properties: {
              id: { type: 'string' },
              preview: { type: 'string' },
            },
          },
          options: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                id: { type: 'string' },
                name: { type: 'string' },
                code: { type: 'string' },
                groupId: { type: 'string' },
              },
            },
          },
          customFields: { type: 'object' },
          taxCategory: { type: ['object', 'null'], properties: { id: { type: 'string' } } },
        },
      },
    },
    optionGroups: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          code: { type: 'string' },
          name: { type: 'string' },
          options: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                id: { type: 'string' },
                code: { type: 'string' },
                name: { type: 'string' },
              },
            },
          },
        },
      },
    },
    updatedAt: { type: 'string', maxLength: 50 },
  },
  required: ['id'],
  indexes: ['slug', 'updatedAt'],
};
