import type { RxJsonSchema } from 'rxdb';

/**
 * WooCommerce Product RxDB schema.
 * Closely mirrors the WooCommerce REST API product shape.
 * Ported from @wcpos/database.
 */
export const wooProductSchema: RxJsonSchema<any> = {
  title: 'WooCommerce Product',
  version: 7, // 3: backorders (A16); 4: low_stock_amount; 5: featured; 6: a variation's manage_stock may be "parent"; 7: brands, date_created_gmt, total_sales, menu_order; a till resyncs its products once
  type: 'object',
  primaryKey: 'uuid',
  properties: {
    uuid: {
      type: 'string',
      maxLength: 36,
    },
    id: {
      type: 'integer',
      multipleOf: 1,
      minimum: 0,
      maximum: 2147483647,
    },
    name: {
      type: 'string',
    },
    slug: {
      type: 'string',
    },
    type: {
      type: 'string',
      default: 'simple',
      enum: ['simple', 'grouped', 'external', 'variable'],
    },
    status: {
      type: 'string',
      default: 'publish',
      enum: ['draft', 'pending', 'private', 'publish'],
    },
    sku: {
      type: 'string',
    },
    barcode: {
      type: 'string',
      maxLength: 255,
    },
    price: {
      type: 'string',
    },
    regular_price: {
      type: 'string',
    },
    sale_price: {
      type: 'string',
    },
    tax_class: {
      type: 'string',
    },
    tax_status: {
      type: 'string',
    },
    on_sale: {
      type: 'boolean',
    },
    featured: { type: 'boolean' },
    total_sales: { type: 'integer' },
    menu_order: { type: 'integer' },
    description: {
      type: 'string',
    },
    short_description: {
      type: 'string',
    },
    stock_quantity: {
      type: ['number', 'null'],
    },
    low_stock_amount: {
      type: ['number', 'null'],
    },
    stock_status: {
      type: 'string',
      default: 'instock',
      enum: ['instock', 'outofstock', 'onbackorder', 'lowstock'],
      maxLength: 255,
    },
    manage_stock: {
      type: 'boolean',
      default: false,
    },
    backorders: { type: 'string' },
    categories: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          id: { type: 'integer' },
          name: { type: 'string' },
          slug: { type: 'string' },
        },
      },
    },
    tags: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          id: { type: 'integer' },
          name: { type: 'string' },
          slug: { type: 'string' },
        },
      },
    },
    brands: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          id: { type: 'integer' },
          name: { type: 'string' },
          slug: { type: 'string' },
        },
      },
    },
    images: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          id: { type: 'integer' },
          src: { type: 'string' },
          name: { type: 'string' },
          alt: { type: 'string' },
        },
      },
    },
    attributes: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          id: { type: 'integer' },
          name: { type: 'string' },
          position: { type: 'integer' },
          visible: { type: 'boolean' },
          variation: { type: 'boolean' },
          options: {
            type: 'array',
            items: { type: 'string' },
          },
        },
      },
    },
    variations: {
      type: 'array',
      items: { type: 'integer' },
    },
    // Embedded from wcpos/v2/variations; WCPOS 1.10.x has no per-product route.
    variation_docs: { type: 'array', items: { type: 'object', properties: {
      id: { type: 'integer' }, sku: { type: 'string' }, barcode: { type: 'string' },
      menu_order: { type: 'integer' },
      price: { type: 'string' }, regular_price: { type: 'string' }, sale_price: { type: 'string' },
      tax_class: { type: 'string' }, tax_status: { type: 'string' },
      on_sale: { type: 'boolean' }, stock_status: { type: 'string' }, stock_quantity: { type: ['number', 'null'] },
      low_stock_amount: { type: ['number', 'null'] },
      manage_stock: { anyOf: [{ type: 'boolean' }, { type: 'string' }] }, backorders: { type: 'string' }, status: { type: 'string' }, purchasable: { type: 'boolean' },
      attributes: { type: 'array', items: { type: 'object', properties: { name: { type: 'string' }, option: { type: 'string' } } } },
    } } },
    meta_data: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          id: { type: 'integer' },
          key: { type: 'string' },
          value: { type: 'string' },
        },
      },
    },
    date_created_gmt: { type: ['string', 'null'] },
    date_modified_gmt: {
      type: 'string',
    },
  },
  indexes: ['id', 'barcode', 'stock_status'],
  required: ['uuid'],
};
