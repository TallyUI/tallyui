// The cart-reload Playwright test page (TallyUI#2890). Bundled by build-and-serve.mjs into /cart.js. Mounts the
// real useSale hook on persistent storage (SQLite-wasm on OPFS, the same worker as index.ts), so a reload of the
// page is a till's restart: the same database, the same register and the same session id.
import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { createRxDatabase, type RxCollection } from 'rxdb';
import { getRxStorageSQLiteWasm } from '../../../packages/storage-sqlite/src/web/index';
import { orderDraftSchema } from '../../../packages/pos/src/order/order-drafts';
import { addPosOrderCollection } from '../../../packages/pos/src/pos-order/open';
import type { PosOrder } from '../../../packages/pos/src/pos-order';
import type { RegisterSessionCollection } from '../../../packages/pos/src/register/session-store';
import { taxProviderProps } from '../../../packages/pos/src/store-settings';
import { TaxProvider } from '../../../packages/pos/src/tax';
import { useSale } from '../../../packages/pos/src/sale/use-sale';

/** Its own name, never the one sqlite-wasm.spec.ts opens. */
const DB_NAME = 'e2e_cart_reload';
const pricing = { currency: 'EUR', pricesIncludeTax: false, taxRatesPpm: { default: 0 } };
const session = { id: 's1', sessions: {} as RegisterSessionCollection };
const capabilities = { orderCreate: 12 };

export interface DraftRow { id: string; data: string }

declare global {
  interface Window { cart: { rows: () => Promise<DraftRow[]> } }
}

function Cart({ drafts, orders }: { drafts: RxCollection; orders: RxCollection<PosOrder> }) {
  const sale = useSale(pricing, { registerId: 'register-1', cashierRef: 'cashier@store.test', capabilities, session, drafts, orders });
  const [presses, setPresses] = useState(0);
  const { order, restored } = sale;
  const addLine = () => {
    const n = presses + 1;
    setPresses(n);
    sale.addCustomLine({ name: `Line ${n}`, priceMinor: 1000 + n * 250, taxStatus: 'none' });
  };
  const payPart = () => {
    sale.startTender('cash');
    sale.addTender({ method: 'cash', amountMinor: Math.floor(order.totalMinor / 2) });
  };
  return (
    <div>
      <button type="button" data-testid="add-line" onClick={addLine}>Add line</button>
      <button type="button" data-testid="pay-part" onClick={payPart}>Pay part in cash</button>
      <p data-testid="sale-id">{order.id}</p>
      <ul data-testid="lines">{order.lineItems.map((line) => <li key={line.id}>{line.name}</li>)}</ul>
      <p data-testid="total">{order.totalMinor}</p>
      <p data-testid="payments">{order.payments.length}</p>
      <p data-testid="restored">{restored ? 'yes' : 'no'}</p>
    </div>
  );
}

async function main() {
  const db = await createRxDatabase({ name: DB_NAME, storage: getRxStorageSQLiteWasm({ workerInput: '/tallyui-sqlite-worker.js' }), multiInstance: false });
  await db.addCollections({ pos_drafts: { schema: orderDraftSchema } });
  const orders = await addPosOrderCollection(db);
  const drafts = db.pos_drafts;
  window.cart = { rows: async () => (await drafts.find().exec()).map((doc) => ({ id: doc.id, data: doc.get('data') as string })) };
  createRoot(document.getElementById('root')!).render(
    <TaxProvider {...taxProviderProps(pricing)}><Cart drafts={drafts} orders={orders} /></TaxProvider>,
  );
}

void main();
