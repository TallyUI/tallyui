import { describe, expect, it } from 'vitest';
import { heldByStoredOrder, ownDraftPayments, ownPayments } from './own-payments';
import type { Payment } from './types';

const T1 = '2026-12-23T10:00:00.000Z', T2 = '2026-12-23T10:05:00.000Z';
const cash: Payment = { id: 'a', method: 'cash', amountMinor: 500, takenAt: T1 };
const server: Payment = { id: 's', method: 'external', methodId: 'card', captureMode: 'server', amountMinor: 500, takenAt: T1 };

describe('ownPayments: what a copy of a finished sale took itself', () => {
  it.each<[string, Payment, Parameters<typeof ownPayments>[1], boolean]>([
    ['cash the order holds under a new id', cash, [{ id: 'new', method: 'cash', takenAt: T1 }], false],
    ['cash taken at another time', cash, [{ id: 'new', method: 'cash', takenAt: T2 }], true],
    ['cash, and the order holds an external payment of that time', cash, [{ id: 'new', method: 'external', takenAt: T1 }], true],
    ['the same id is no match for a payment finalize renames', cash, [{ id: 'a', method: 'cash', takenAt: T2 }], true],
    ['a reader payment the order holds', server, [{ id: 's', method: 'external', takenAt: T2 }], false],
    ['a reader payment, and the order holds another one of that time', server, [{ id: 'other', method: 'external', takenAt: T1 }], true],
    ['a pending reader payment', { ...server, status: 'pending', takenAt: undefined }, [], true],
    ['a captured reader payment with no time', { ...server, takenAt: undefined }, [], true],
    ['an authorized external payment with no time', { ...cash, method: 'external', status: 'authorized', takenAt: undefined }, [], true],
    ['a pre-filled tender: captured, no time', { ...cash, takenAt: undefined }, [{ id: 'new', method: 'cash', takenAt: T1 }], false],
    ['two missing times never match', { ...cash, status: 'pending', takenAt: undefined }, [{ id: 'new', method: 'cash' }], true],
    ['a reopened payment', { ...cash, reopened: true }, [], false],
    ['a voided payment', { ...cash, status: 'voided' }, [], false],
    ['a failed payment', { ...server, status: 'failed' }, [], false],
  ])('%s', (_name, leg, stored, own) => {
    expect(ownPayments([leg], stored)).toEqual(own ? [leg] : []);
  });

  it('amounts are not compared: finalize nets change off a cash payment', () => {
    expect(heldByStoredOrder({ ...cash, amountMinor: 900 }, [{ id: 'new', method: 'cash', takenAt: T1 }])).toBe(true);
  });

  it('reads a draft, and finds nothing in one it cannot read', () => {
    expect(ownDraftPayments(JSON.stringify({ payments: [{ ...cash, reopened: true }, server] }), [])).toEqual([server]);
    for (const data of [undefined, 'not JSON', 'null', '{}', '{"payments":7}', '{"payments":[null]}']) expect(ownDraftPayments(data, [])).toEqual([]);
  });
});
