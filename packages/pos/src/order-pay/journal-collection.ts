import { writeSingle, type RxCollection, type RxDatabase, type RxJsonSchema } from 'rxdb';
import { readFresh } from '../rxdb';
import type { OrderPayJournal, OrderPayLink, OrderPayLinkReader, OrderPayLinkWriter } from './types';

export const ORDER_PAY_JOURNAL_COLLECTION = 'order_pay_journal';

export interface OrderPayJournalDoc {
  saleId: string;
  attempt?: string;
  link?: OrderPayLink;
  updatedAt: string;
}

const schema: RxJsonSchema<OrderPayJournalDoc> = {
  title: 'Order pay journal', version: 0, primaryKey: 'saleId', type: 'object', additionalProperties: false,
  properties: {
    saleId: { type: 'string', maxLength: 100 },
    attempt: { type: 'string' },
    link: {
      type: 'object', additionalProperties: false,
      properties: {
        recordId: { type: 'string' },
        pushId: { type: 'string' },
        state: { type: 'string', enum: ['pushing', 'pushed', 'cancelling', 'voiding'] },
        currency: { type: 'string' },
        storeOrderId: { type: 'string' },
        displayId: { type: 'string' },
        totalMinor: { type: 'integer' },
        cancelAttemptId: { type: 'string' },
        at: { type: 'string' },
      },
      required: ['recordId', 'pushId', 'state', 'currency', 'at'],
    },
    updatedAt: { type: 'string' },
  },
  required: ['saleId', 'updatedAt'],
};

function orderPayJournalCollection() {
  return { schema } as const;
}

type OrderPayJournalCollection = RxCollection<OrderPayJournalDoc>;

export async function addOrderPayJournalCollection(db: RxDatabase): Promise<OrderPayJournalCollection> {
  const added = await db.addCollections({ [ORDER_PAY_JOURNAL_COLLECTION]: orderPayJournalCollection() });
  return added[ORDER_PAY_JOURNAL_COLLECTION] as OrderPayJournalCollection;
}

export class OrderPayJournalNotReadyError extends Error {
  constructor() { super('order pay journal: not ready'); }
}

export class OrderPayLinkConflictError extends Error {
  constructor() { super('order pay journal: link conflict'); }
}

export interface OrderPayStore {
  journal: OrderPayJournal;
  links: OrderPayLinkReader;
  linkWriter: OrderPayLinkWriter;
}

async function read(collection: OrderPayJournalCollection, saleId: string) {
  const [doc] = await collection.storageInstance.findDocumentsById([saleId], false);
  return doc && !doc._deleted ? doc : undefined;
}

// One tab, one database (single-instance storage), so one collection object holds every store's calls.
const tailsByCollection = new WeakMap<OrderPayJournalCollection, Map<string | undefined, Promise<void>>>();

export function createOrderPayStore(collection: OrderPayJournalCollection | Promise<OrderPayJournalCollection>
  | (() => Promise<OrderPayJournalCollection>)): OrderPayStore {
  let opened: OrderPayJournalCollection | undefined;
  let openingError: unknown = new OrderPayJournalNotReadyError();
  let opening = false;
  function open(promise: Promise<OrderPayJournalCollection>) {
    opening = true;
    promise.then(value => { opened = value; opening = false; }, cause => { openingError = cause; opening = false; });
  }
  if (typeof collection === 'function') open(collection());
  else if (collection instanceof Promise) open(collection);
  else opened = collection;

  // Each tail settles successfully even if the caller got a rejection. Listings wait for all current tails.
  function run<T>(saleId: string | undefined, work: (ready: OrderPayJournalCollection) => Promise<T>): Promise<T> {
    const ready = opened;
    if (!ready) {
      if (!opening && typeof collection === 'function') open(collection());
      return Promise.reject(openingError);
    }
    let tails = tailsByCollection.get(ready);
    if (!tails) {
      tails = new Map();
      tailsByCollection.set(ready, tails);
    }
    const before = saleId === undefined ? Promise.all(tails.values()) : tails.get(saleId);
    const result = Promise.resolve(before).then(() => work(ready));
    const done = () => { if (tails.get(saleId) === tail) tails.delete(saleId); };
    const tail = result.then(done, done);
    tails.set(saleId, tail);
    return result;
  }

  const all = () => run(undefined, async ready => {
    const docs = await readFresh(ready, { selector: {}, sort: [{ saleId: 'asc' }] });
    return docs.flatMap(({ saleId, link }) => link ? [{ saleId, link }] : []);
  });

  return {
    journal: {
      get: saleId => run(saleId, async ready => {
        const attempt = (await read(ready, saleId))?.attempt;
        if (attempt === undefined) return undefined;
        try { return JSON.parse(attempt); }
        catch { throw new Error('order pay journal: unreadable entry'); }
      }),
      put: entry => run(entry.saleId, async ready => {
        const { saleId } = entry;
        const link = (await read(ready, saleId))?.link;
        await ready.upsert({ saleId, attempt: JSON.stringify(entry), ...(link ? { link } : {}), updatedAt: new Date().toISOString() });
      }),
    },
    links: {
      get: saleId => run(saleId, async ready => {
        const link = (await read(ready, saleId))?.link;
        return link && { ...link };
      }),
      all,
      pushedRecordIds: async () => (await all()).map(({ link }) => link.recordId),
    },
    linkWriter: {
      put: (saleId, link) => run(saleId, async ready => {
        const previous = await read(ready, saleId);
        if (previous?.link ? previous.link.recordId !== link.recordId : link.state !== 'pushing') {
          throw new OrderPayLinkConflictError();
        }
        const attempt = previous?.attempt;
        await ready.upsert({ saleId, link, ...(attempt !== undefined ? { attempt } : {}), updatedAt: new Date().toISOString() });
      }),
      clear: (saleId, recordId) => run(saleId, async ready => {
        const previous = await read(ready, saleId);
        if (previous?.link?.recordId !== recordId) return false;
        const { link: _link, ...rest } = previous;
        const document = { ...rest, updatedAt: new Date().toISOString(), _deleted: rest.attempt === undefined };
        await writeSingle(ready.storageInstance, { previous, document }, 'order-pay-clear');
        return true;
      }),
    },
  };
}
