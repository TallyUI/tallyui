import { createWooCommerceConnector } from '@tallyui/connector-woocommerce';
import { describeProductEditConformance, type ProductEditHarness } from './conformance';

const baseUrl = 'https://shop.example/wp-json/wcpos/v2';
const productUuid = '3dab2e35-80a6-4719-8c81-97fd7bebb52d';
const variationUuid = '3e450687-efb8-42bd-a23e-94dc36fc8f5b';
const basis = { currency: 'USD', taxInclusive: false };

const harness = {
  setup(field, value) {
    let revision = 0;
    let writes = 0;
    const product = {
      id: 23, type: 'simple', regular_price: '15.00', sale_price: '8.00',
      manage_stock: true, stock_quantity: 5, _rxdb_revision: `rev${++revision}`,
      meta_data: [{ key: '_woocommerce_pos_uuid', value: productUuid }],
    };
    const parent = { id: 42, type: 'variable', manage_stock: false, stock_quantity: 9 };
    const variation = {
      id: 47, type: 'variation', parent_id: parent.id, manage_stock: false, stock_quantity: null,
      meta_data: [{ key: '_woocommerce_pos_uuid', value: variationUuid }], _rxdb_revision: `rev${++revision}`,
    };
    const variationDocument = () => !variation.manage_stock && parent.manage_stock
      ? { ...variation, manage_stock: 'parent', stock_quantity: parent.stock_quantity }
      : variation;

    function changeBehindTheTill(next: unknown) {
      if (field === 'manageStock') {
        variation.manage_stock = next === 'on';
        parent.manage_stock = next === 'inherit';
        variation._rxdb_revision = `rev${++revision}`;
      } else {
        if (field === 'basePrice' && typeof next === 'number') product.regular_price = (next / 100).toFixed(2);
        if (field === 'salePrice') product.sale_price = typeof next === 'number' ? (next / 100).toFixed(2) : '';
        if (field === 'stockOnHand' && typeof next === 'number') product.stock_quantity = next;
        product._rxdb_revision = `rev${++revision}`;
      }
    }
    changeBehindTheTill(value);

    function stored() {
      switch (field) {
        case 'basePrice': return Math.round(Number(product.regular_price) * 100);
        case 'salePrice': return product.sale_price === '' ? null : Math.round(Number(product.sale_price) * 100);
        case 'stockOnHand': return product.stock_quantity;
        case 'manageStock': return variation.manage_stock ? 'on' : parent.manage_stock ? 'inherit' : 'off';
      }
    }

    const send: typeof fetch = async (input, init) => {
      const route = String(input).slice(baseUrl.length + 1);
      if (init?.method === 'GET') {
        if (route === 'site') return Response.json({ wcpos_version: '2.0.11' });
        if (route === 'stores') return Response.json([{ currency: 'USD', prices_include_tax: 'no', price_num_decimals: 2 }]);
        if (route === 'products?include=23&per_page=1') return Response.json([product]);
        if (route === 'variations?include=47&per_page=1') return Response.json([variationDocument()]);
      }
      if (init?.method !== 'POST' || (route !== 'push/products' && route !== 'push/variations')) {
        throw new Error(`Unexpected ${init?.method} ${route}`);
      }
      const body: unknown = JSON.parse(String(init.body));
      const isVariation = route === 'push/variations';
      const record = isVariation ? variation : product;
      const document = () => isVariation ? variationDocument() : product;
      if (!body || typeof body !== 'object' || !('recordId' in body) || body.recordId !== record.meta_data[0].value ||
          !('baseRevision' in body) || !('payload' in body) || !body.payload || typeof body.payload !== 'object') {
        throw new Error('Unexpected WooCommerce push');
      }
      if (body.baseRevision !== record._rxdb_revision) {
        return Response.json({
          code: 'woo_rxdb_sync_conflict', current: document(), currentRevision: record._rxdb_revision,
        }, { status: 409 });
      }
      Object.assign(record, body.payload);
      record._rxdb_revision = `rev${++revision}`;
      writes++;
      return Response.json({ document: document(), currentRevision: record._rxdb_revision });
    };

    const edit = createWooCommerceConnector().productEdit;
    if (!edit) throw new Error('WooCommerce productEdit missing');
    return {
      edit, stored, writes: () => writes, changeBehindTheTill,
      target: field === 'manageStock' ? { productId: '42', variantId: '47' } : { productId: '23' },
      context: { connectorId: 'woocommerce', baseUrl, headers: { Authorization: 'Bearer till' }, fetch: send },
    };
  },
} satisfies ProductEditHarness;

describeProductEditConformance('woocommerce', harness, [
  { field: 'basePrice', from: 1500, to: 1250, basis, other: 1000 },
  { field: 'salePrice', from: 800, to: 900, basis, other: 700 },
  { field: 'stockOnHand', from: 5, to: 7, locationId: null, other: 3 },
  { field: 'manageStock', from: 'off', to: 'on', other: 'inherit' },
]);
