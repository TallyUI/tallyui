import { expect, it } from 'vitest';
import type { Payment } from '../order/types';
import { createTaxContext } from '../tax/tax-context';
import { ADDRESS_ZONE_UNKNOWN, addressClearAllowed, addressTenderRefusal } from './address-zone';

const props = { pricesIncludeTax: false, ratesPpm: { default: 100000 } };
const current = { taxContext: createTaxContext(props), unknown: true as const };
const different = { taxContext: createTaxContext(props) };
const entered = { stage: { kind: 'cart' }, payments: [], addresses: { shipping: { country: 'XX' } }, addressSource: 'entered' as const };
const cash: Payment = { id: 'cash', method: 'cash', amountMinor: 500, status: 'captured' };

it('returns null below order.create 11 without reading the sale', () => {
  const unread = {
    get stage(): never { throw new Error('read stage'); },
    get payments(): never { throw new Error('read payments'); },
    get addresses(): never { throw new Error('read addresses'); },
    get addressSource(): never { throw new Error('read addressSource'); },
  };
  expect(addressTenderRefusal(unread, current, different, 10)).toBeNull();
});

it('refuses an entered address in an unknown zone at 11 when Clear works', () => {
  expect(addressTenderRefusal(entered, current, different, 11)).toBe(ADDRESS_ZONE_UNKNOWN);
});

it('allows a prefilled customer address in an unknown zone', () => {
  expect(addressTenderRefusal({ ...entered, addressSource: 'customer' }, current, current, 11)).toBeNull();
});

it('allows an entered address in a known zone', () => {
  expect(addressTenderRefusal(entered, different, different, 11)).toBeNull();
});

it('allows an entered sale with no address', () => {
  expect(addressTenderRefusal({ ...entered, addresses: {} }, current, current, 11)).toBeNull();
});

it('allows when the cap is unknown', () => {
  expect(addressTenderRefusal(entered, current, current, undefined)).toBeNull();
});

it('does not refuse when Clear would not work (RULED 3)', () => {
  expect(addressTenderRefusal({ ...entered, payments: [cash] }, current, different, 11)).toBeNull();
});

const grid = [
  ['cart, no captured money', 'cart', [], different, true],
  ['cart, captured money, same context', 'cart', [cash], { taxContext: current.taxContext }, true],
  ['tender, no money', 'tender', [], current, false],
  ['cart, leg in motion', 'cart', [{ ...cash, method: 'external', status: 'pending' }], current, false],
  ['cart, captured money, different context', 'cart', [cash], different, false],
  ['cart, captured money, absent context', 'cart', [cash], undefined, false],
] as const;

it.each(grid)('addressClearAllowed: %s', (_title, kind, payments, cleared, allowed) => {
  expect(addressClearAllowed({ stage: { kind }, payments }, current, cleared)).toBe(allowed);
});

it('addressTenderRefusal refuses exactly where addressClearAllowed holds', () => {
  for (const [, kind, payments, cleared] of grid) {
    const sale = { ...entered, stage: { kind }, payments };
    expect(addressTenderRefusal(sale, current, cleared, 11) !== null).toBe(addressClearAllowed(sale, current, cleared));
  }
});
