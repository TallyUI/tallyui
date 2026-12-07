import { describe, expect, it, vi } from 'vitest';
import { ADDRESS_ZONE_UNKNOWN, type CustomerSummary, type Payment, type SaleAddresses, type SaleTaxContext, type SaleTaxInput } from '@tallyui/pos';
import { UNKNOWN_COUNTRY, addressDisabledReason, demoTaxContextFor, guestAddressSettings } from './guest-address';

type SaleLike = Parameters<typeof addressDisabledReason>[0];

const US = { country: UNKNOWN_COUNTRY, city: 'Austin' };
const AU = { country: 'AU', city: 'Sydney' };
const known = demoTaxContextFor(guestAddressSettings);
const sam: CustomerSummary = { id: 'sam', name: 'Sam Lee', email: 'sam@example.com' };
const cashLeg: Payment = { id: 'leg-1', method: 'cash', amountMinor: 500 };

const sale = (addresses: SaleAddresses, over: Partial<SaleLike> = {}): SaleLike => ({
  stage: { kind: 'cart' }, order: { payments: [] }, addresses, addressSource: 'entered', ...over,
});
/** Wraps a taxContextFor and records every input it is called with. */
function spy(inner: (input: SaleTaxInput) => SaleTaxContext = known) {
  return vi.fn((input: SaleTaxInput) => inner(input));
}

describe('addressDisabledReason', () => {
  it('H1 a guest with an entered unknown-zone address in the cart at cap 11 gets ADDRESS_ZONE_UNKNOWN', () => {
    expect(addressDisabledReason(sale({ billing: US }), null, known, 11)).toBe(ADDRESS_ZONE_UNKNOWN);
    expect(addressDisabledReason(sale({ shipping: US }), null, known, 11)).toBe(ADDRESS_ZONE_UNKNOWN);
  });

  it('H2 the same sale at cap 8, or with no cap, gets null', () => {
    expect(addressDisabledReason(sale({ billing: US }), null, known, 8)).toBeNull();
    expect(addressDisabledReason(sale({ billing: US }), null, known, undefined)).toBeNull();
  });

  it("H3 the customer's own unknown-zone address (addressSource 'customer') gets null", () => {
    expect(addressDisabledReason(sale({ billing: US }, { addressSource: 'customer' }), { ...sam, billing: US }, known, 11)).toBeNull();
  });

  it('H4 for a guest, the cleared zone is asked with null', () => {
    const taxContextFor = spy();
    addressDisabledReason(sale({ billing: US }), null, taxContextFor, 11);
    expect(taxContextFor.mock.calls.map(([input]) => input)).toStrictEqual([{ billing: US }, null]);
  });

  it("H5 with a customer, cleared is the customer without addresses and current carries the sale's addresses", () => {
    const taxContextFor = spy();
    const picked = { ...sam, billing: AU, shipping: AU };
    expect(addressDisabledReason(sale({ billing: US }), picked, taxContextFor, 11)).toBe(ADDRESS_ZONE_UNKNOWN);
    expect(taxContextFor.mock.calls.map(([input]) => input)).toStrictEqual([{ ...sam, billing: US }, sam]);
  });

  it('H6 a captured cash leg with a moved unknown context gets null: Clear would not work (RULED 3)', () => {
    const au = known({ billing: AU });
    const moved = (input: SaleTaxInput) => input?.billing?.country === UNKNOWN_COUNTRY ? { ...au, unknown: true as const } : known(input);
    const paid = sale({ billing: US }, { order: { payments: [cashLeg] } });
    expect(addressDisabledReason(paid, null, moved, 11)).toBeNull();
    // The base context for the same leg: Clear leaves the tax as it is, so the refusal stands.
    expect(addressDisabledReason(paid, null, known, 11)).toBe(ADDRESS_ZONE_UNKNOWN);
  });

  it('H7 a known address (AU) gets null', () => {
    expect(addressDisabledReason(sale({ billing: AU }), null, known, 11)).toBeNull();
    expect(known({ billing: AU }).unknown).toBeUndefined();
    expect(known({ billing: AU }).taxContext).not.toBe(known(null).taxContext);
  });
});
