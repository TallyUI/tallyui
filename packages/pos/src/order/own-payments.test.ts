import { describe, expect, it } from 'vitest';
import { draftWithoutStoredPayments, heldByStoredOrder, ownDraftPayments, ownPayments, paymentsToGiveBack, unheldPayments, withoutStoredPayments } from './own-payments';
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

  it('leaves out what the orders hold, and keeps a reopened payment they hold too', () => {
    const reopened: Payment = { ...cash, id: 'r', reopened: true }, stored = [{ id: 'new', method: 'cash' as const, takenAt: T1 }];
    expect(withoutStoredPayments([reopened, cash, server], stored)).toEqual([reopened, server]);
    const draft = Object.freeze({ id: 'sale', data: JSON.stringify({ note: 'gift', payments: [reopened, cash, server], total: 7 }) });
    expect(draftWithoutStoredPayments(draft, stored)).toEqual({ id: 'sale', data: JSON.stringify({ note: 'gift', payments: [reopened, server], total: 7 }) });
    expect(draftWithoutStoredPayments(draft, [])).toBe(draft);
  });

  it('reads a draft, and finds nothing in one it cannot read', () => {
    expect(ownDraftPayments(JSON.stringify({ payments: [{ ...cash, reopened: true }, server] }), [])).toEqual([server]);
    for (const data of [undefined, 'not JSON', 'null', '{}', '{"payments":7}', '{"payments":[null]}']) expect(ownDraftPayments(data, [])).toEqual([]);
  });
});

describe('paymentsToGiveBack: which payments of the copy the finished order answers for', () => {
  type Stored = Parameters<typeof paymentsToGiveBack>[1][number];
  const rest = { id: 'o28', method: 'cash', amountMinor: 2856, tenderedMinor: 2856, changeMinor: 0, takenAt: T1 } satisfies Stored & { changeMinor: number };
  const reopened: Payment = { id: 'r28', method: 'cash', amountMinor: 2856, takenAt: T1, reopened: true };
  const again = (amountMinor: number, id = 'r'): Payment => ({ id, method: 'cash', amountMinor, reopened: true });
  const filled = (method: 'cash' | 'external', amountMinor: number): Payment => ({ id: 'filled', method, amountMinor });
  const held = (method: 'cash' | 'external', amountMinor: number, more: Partial<Stored> = {}): Stored =>
    ({ id: `s${amountMinor}`, method, amountMinor, ...(method === 'cash' ? { tenderedMinor: amountMinor } : {}), ...more });
  const byHand: Payment = { id: 'hand', method: 'external', amountMinor: 144, takenAt: T2 };

  it.each<[string, Payment[], Stored[], string[]]>([
    ['P1 a pre-filled card it holds', [reopened, filled('external', 144)], [rest, held('external', 144, { takenAt: T2 })], []],
    ['P3 pre-filled cash it holds less the change', [reopened, filled('cash', 500)], [rest, held('cash', 144, { tenderedMinor: 500, takenAt: T2 })], []],
    ['P5 the same total in other payments', [reopened, filled('external', 144)], [rest, held('external', 100, { takenAt: T2 }), held('cash', 44, { takenAt: T2 })], ['filled']],
    ['P6 P14 its one card belongs to the card taken by hand', [reopened, byHand, filled('external', 144)], [rest, held('external', 144, { takenAt: T2 })], ['filled']],
    ['P7 its one cash payment belongs to the reopened one', [again(1500), filled('cash', 1500)], [held('cash', 1500)], ['filled']],
    ['P10 the reopened cash and the pre-filled one, with its time', [again(1500), filled('cash', 1500)], [held('cash', 1500), held('cash', 1500, { id: 'new', takenAt: T2 })], []],
    ['P10 the same, stored the other way round', [again(1500), filled('cash', 1500)], [held('cash', 1500, { id: 'new', takenAt: T2 }), held('cash', 1500)], []],
    ['P11 the reopened cash and the pre-filled one, both without a time', [again(1500), filled('cash', 1500)], [held('cash', 1500), held('cash', 1500, { id: 'new' })], []],
    ['P12 two reopened payments take one each', [again(750, 'r1'), again(750, 'r2'), filled('cash', 750)], [held('cash', 750), held('cash', 750, { id: 'second' })], ['filled']],
    ['P13 a card that was given back claims nothing', [reopened, { ...byHand, status: 'voided' }, filled('external', 144)], [rest, held('external', 144, { takenAt: T2 })], []],
    ['P13 nor does a failed one', [reopened, { ...byHand, status: 'failed' }, filled('external', 144)], [rest, held('external', 144, { takenAt: T2 })], []],
    // What finalize stores of a reopened 28.56 it paid 0.56 back on: its tendered amount is the cut one.
    ['P15 a reopened payment it paid back on', [again(2856), filled('cash', 2856)], [held('cash', 2800, { paidBackMinor: 56 })], ['filled']],
    ['P15 the same, and as much pre-filled as is left of it', [again(2856), filled('cash', 2800)], [held('cash', 2800, { paidBackMinor: 56 })], ['filled']],
    ['a reopened payment it does not hold claims no other amount', [again(1000), filled('cash', 1500)], [held('cash', 1500)], []],
    ['a payment with a time that it does not hold', [reopened, byHand], [rest, held('external', 144, { takenAt: T1 })], ['hand']],
    ['S1 a pre-filled card, and its card payment was taken on the reader', [reopened, filled('external', 144)], [rest, held('external', 144, { takenAt: T2, captureMode: 'server' })], ['filled']],
    ['S2 a pre-filled card, and it holds a reader and a manual payment', [reopened, filled('external', 144)], [rest, held('external', 144, { takenAt: T2, captureMode: 'server' }), held('external', 144, { id: 'manual', takenAt: T2 })], []],
    ['S3 a reopened card with no time and a pre-filled one, and it holds a reader payment only', [{ ...again(1500), method: 'external' }, filled('external', 1500)], [held('external', 1500, { takenAt: T2, captureMode: 'server' })], ['filled']],
  ])('%s', (_name, payments, stored, back) => {
    expect(paymentsToGiveBack(payments, stored).map((leg) => leg.id)).toEqual(back);
  });

  const fill = (id: string, amountMinor = 144, method: 'cash' | 'external' = 'external'): Payment => ({ id, method, amountMinor });
  const card = held('external', 144, { takenAt: T2 }), card2: Stored = { ...card, id: 'second' };
  const newId = '01912345-1234-7000-8000-012345678901';
  it.each<[string, [string, string][], string, string[]]>([
    ['unknown to the map', [], newId, [newId]],
    ['made from this payment', [[card.id, newId]], newId, []],
    ['made from another payment', [[card.id, 'b']], newId, [newId]],
    ['entered in an earlier run', [], 'a', []],
  ])('R11 equal card payment %s', (_name, origins, id, back) => {
    expect(paymentsToGiveBack([fill(id)], [card], new Map(origins)).map(leg => leg.id)).toEqual(back);
  });

  it('R12 only the second of two equal payments was entered after the order was stored', () => {
    const first = fill('first', 400), second = fill(newId, 400), stored = held('external', 400, { takenAt: T2 });
    expect(paymentsToGiveBack([first, second], [stored], new Map([[stored.id, first.id]]))).toEqual([second]);
  });

  it.each<[string, Payment[], Stored, string[]]>([
    ['T1 same id entered this run', [fill(newId)], { ...card, id: newId }, []],
    ['T1 same id entered earlier', [fill('a')], { ...card, id: 'a' }, []],
    ['T2 same id after cash change', [fill(newId, 500, 'cash')], held('cash', 400, { id: newId, tenderedMinor: 500 }), []],
    ['T3 an earlier equal payment leaves the stored one for its id', [fill('x'), fill('a')], { ...card, id: 'a' }, ['x']],
    ['T4 different id entered this run', [fill(newId)], { ...card, id: 'a' }, [newId]],
  ])('%s', (_name, payments, stored, back) => {
    expect(paymentsToGiveBack(payments, [stored], new Map()).map(leg => leg.id)).toEqual(back);
  });

  it('start-up matches an untimed payment by id or origin only and keeps a pending payment', () => {
    const pending = { ...fill('pending'), status: 'pending' } as const;
    expect(unheldPayments([fill(card.id), fill('old'), fill('other'), pending, reopened],
      [card, card2, { ...card, id: pending.id }], new Map([[card2.id, 'old']]))).toEqual([fill('other'), pending]);
  });

  it.each<[string, Payment[], Stored[], [string, string][] | undefined, string[]]>([
    ['U1 its card was made from another payment', [reopened, fill('b')], [rest, card], [[card.id, 'a']], ['b']],
    ['U2 its timed cash was made from another payment', [again(1500), fill('b', 1500, 'cash')], [held('cash', 1500), held('cash', 1500, { id: 'new', takenAt: T2 })], [['new', 'a']], ['b']],
    ['U3 its card was made from this payment', [reopened, fill('a')], [rest, card], [[card.id, 'a']], []],
    ['U4 the id decides, not the amount', [reopened, fill('a', 500, 'cash')], [rest, held('cash', 144, { tenderedMinor: undefined, takenAt: T2 })], [['s144', 'a']], []],
    ['U5 one known and one not', [reopened, fill('a'), fill('b')], [rest, card, card2], [['second', 'a']], []],
    ['U5 the same, the copy the other way round', [reopened, fill('b'), fill('a')], [rest, card, card2], [['second', 'a']], []],
    ['U5 the same, the other one known', [reopened, fill('a'), fill('b')], [rest, card, card2], [[card.id, 'a']], []],
    ['U5 the other one known, the other way round', [reopened, fill('b'), fill('a')], [rest, card, card2], [[card.id, 'a']], []],
    ['U6 not known at all', [reopened, fill('b')], [rest, card], undefined, []],
  ])('%s', (_name, payments, stored, madeFrom, back) => {
    expect(paymentsToGiveBack(payments, stored, madeFrom && new Map(madeFrom)).map((leg) => leg.id)).toEqual(back);
  });
});

// The till's own copy of the sale names the method a payment was taken with; the finished sale may name another one since.
describe('a payment of the finished sale whose method was changed (#3618)', () => {
  type Stored = Parameters<typeof paymentsToGiveBack>[1][number];
  type From = NonNullable<Stored['correctedFrom']>[number];
  const was = (method: 'cash' | 'external', more: Partial<From> = {}): From => ({ method, by: '7', at: T2, storePaymentId: 'store-one', ...more });
  const card: Payment = { ...cash, method: 'external', methodId: 'pos_card' };
  const now = (method: 'cash' | 'external', correctedFrom: From[], more: Partial<Stored> = {}): Stored =>
    ({ id: 'new', method, amountMinor: 500, takenAt: T1, correctedFrom, ...more });

  it.each<[string, Payment, Stored, boolean]>([
    ['OWC1 cash, now a card', cash, now('external', [was('cash')]), true],
    ['OWC1 a card, now cash', card, now('cash', [was('external')], { tenderedMinor: 500 }), true],
    ['OWC2 cash, changed three times', cash, now('cash', [was('cash'), was('external'), was('external')], { tenderedMinor: 500 }), true],
    ['OWC2 cash, changed twice, a card at the end', cash, now('external', [was('cash'), was('external')]), true],
    ['OWC3 a card of that time, where cash became a card', card, now('external', [was('cash')]), false],
    ['OWC3 cash of that time, where a card became cash', cash, now('cash', [was('external')], { tenderedMinor: 500 }), false],
    ['OWC3 cash taken at another time', cash, now('external', [was('cash')], { takenAt: T2 }), false],
  ])('%s', (_name, leg, stored, held) => {
    expect(heldByStoredOrder(leg, [stored])).toBe(held);
    expect(ownPayments([leg], [stored])).toEqual(held ? [] : [leg]);
    expect(withoutStoredPayments([leg], [stored])).toEqual(held ? [] : [leg]);
  });

  const filled = (method: 'cash' | 'external', amountMinor: number): Payment => ({ id: 'filled', method, amountMinor });
  it.each<[string, Payment, Stored, [string, string][] | undefined, boolean]>([
    ['OWC4 cash with no time, by its id', filled('cash', 500), now('external', [was('cash')], { id: 'filled', amountMinor: 400 }), undefined, false],
    ['OWC4 cash with no time, by the id it was given', filled('cash', 500), now('external', [was('cash')], { amountMinor: 400 }), [['new', 'filled']], false],
    ['OWC5 cash with no time, by its amount', filled('cash', 500), now('external', [was('cash', { tenderedMinor: 500 })]), undefined, false],
    ['OWC5 cash with no time, by what the customer gave', filled('cash', 500), now('external', [was('cash', { tenderedMinor: 500 })], { amountMinor: 400 }), undefined, false],
    ['OWC5 the same, changed back to cash', filled('cash', 500), now('cash', [was('cash', { tenderedMinor: 500 }), was('external')], { amountMinor: 400, tenderedMinor: 400 }), undefined, false],
    ['OWC5 a card with no time, now cash', filled('external', 500), now('cash', [was('external')], { tenderedMinor: 500 }), undefined, false],
    ['OWC6 cash, where a card of that amount became cash', filled('cash', 500), now('cash', [was('external')], { tenderedMinor: 500 }), undefined, true],
    ['OWC6 a card, where cash of that amount became a card', filled('external', 500), now('external', [was('cash', { tenderedMinor: 500 })]), undefined, true],
  ])('%s', (_name, leg, stored, madeFrom, back) => {
    expect(paymentsToGiveBack([leg], [stored], madeFrom && new Map(madeFrom))).toEqual(back ? [leg] : []);
  });

  it('OWC7 a payment with no time that the finished sale holds under the same id is not left over', () => {
    expect(unheldPayments([filled('cash', 500)], [now('external', [was('cash')], { id: 'filled' })])).toEqual([]);
  });
});
