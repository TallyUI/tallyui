import { describe, expect, it } from 'vitest';
import { ORDER_NOTE_MAX } from '../commands';
import { decideOrderEdit, isRefusedOrderEditStatus, sameOrderEditAddress, sameOrderEditTaxIds, type OrderEditChange, type OrderEditSnapshot } from './order-edit';

const billing = { firstName: 'Ann', lastName: 'Lee', city: 'Perth', email: 'ann@example.com' };
const shipping = { firstName: 'Ann', city: 'Perth', country: 'AU' };
const fresh: OrderEditSnapshot = {
  customerNote: 'Leave at the door',
  customer: { id: '12', label: 'Ann Lee' },
  billingAddress: billing,
  shippingAddress: shipping,
  status: { value: 'pending', label: 'Pending payment', options: [
    { value: 'pending', label: 'Pending payment' }, { value: 'on-hold', label: 'On hold' }, { value: 'cancelled', label: 'Cancelled' },
  ] },
  revision: 'r1',
};
const invalid = { status: 'refused', code: 'invalid' };
const conflict = (snapshot: OrderEditSnapshot) => ({ status: 'conflict', snapshot });
const already = (snapshot: OrderEditSnapshot) => ({ status: 'already', snapshot });
const write = { action: 'write' };

describe('customer tax IDs', () => {
  const from = [{ type: 'gb_vat', value: 'GB789' }];
  const to = [{ type: 'eu_vat', value: 'DE123456' }];
  const current = { ...fresh, taxIds: from };
  const change: OrderEditChange = {
    field: 'customer', from: fresh.customer!, to: { id: '9', label: 'Bo' },
    billingAddress: { from: billing, to: { city: 'Berlin' } },
    shippingAddress: { from: shipping, to: { city: 'Bonn' } }, taxIds: { from, to },
  };

  it('C1 writes from the stored IDs and conflicts on changed or missing IDs', () => {
    expect(decideOrderEdit(change, current, ['customer', 'billingAddress', 'shippingAddress'])).toEqual(write);
    const moved = { ...fresh, taxIds: [{ type: 'other', value: '99' }] };
    expect(decideOrderEdit(change, moved)).toEqual(conflict(moved));
    expect(decideOrderEdit(change, fresh)).toEqual(conflict(fresh));
  });

  it('C2 already requires the customer, addresses and IDs at the target', () => {
    const partial = { ...current, customer: change.to, billingAddress: change.billingAddress!.to, shippingAddress: change.shippingAddress!.to };
    expect(decideOrderEdit(change, partial)).toEqual(conflict(partial));
    const complete = { ...partial, taxIds: to };
    expect(decideOrderEdit(change, complete)).toEqual(already(complete));
  });

  it('C3 validates the field, list, type and value without count or length limits', () => {
    const note = { field: 'customerNote', from: fresh.customerNote!, to: 'Ring', taxIds: { from, to } } as const;
    expect(decideOrderEdit(note, current)).toEqual(invalid);
    for (const bad of [null, {}, [null], [{ type: 'vat' }], [{ type: 'vat', value: 1 }], [...to, { type: 'vat', value: '  ' }],
      [{ value: '1' }], [{ type: 1, value: '1' }], [{ type: ' ', value: '1' }]]) {
      expect(decideOrderEdit({ ...change, taxIds: { from, to: bad as typeof to } }, current)).toEqual(invalid);
    }
    const many = Array.from({ length: 11 }, (_, i) => ({ type: 'other', value: String(i).padStart(80, '0') }));
    expect(decideOrderEdit({ ...change, taxIds: { from, to: many } }, current)).toEqual(write);
  });

  it('C4 compares numbers both ways ignoring order, duplicates, metadata, whitespace, case and an added prefix', () => {
    const ids = (...values: string[]) => values.map((value) => ({ type: 'other', value, country: 'FR', label: 'Local' }));
    expect(sameOrderEditTaxIds([...from, ...to], ids('de 123\t456', 'GB789', 'GB789'))).toBe(true);
    expect(sameOrderEditTaxIds(ids('de 123 456'), to)).toBe(true);
    expect(sameOrderEditTaxIds(ids('123456'), to)).toBe(true);
    expect(sameOrderEditTaxIds(to, ids('123456'))).toBe(true);
    for (const value of ['FR123456', 'D123456', '00123456', 'ABC123456']) {
      expect(sameOrderEditTaxIds(to, ids(value))).toBe(false);
    }
    expect(sameOrderEditTaxIds(ids('123456'), ids('00123456'))).toBe(false);
    expect(sameOrderEditTaxIds([...from, ...to], to)).toBe(false);
    expect(sameOrderEditTaxIds(to, [...from, ...to])).toBe(false);
    expect(sameOrderEditTaxIds([], [])).toBe(true);
  });

  it('C5 clears unchanged IDs, conflicts on moved IDs and requires an empty list for already', () => {
    const clear: OrderEditChange = { field: 'customer', from: change.from, to: change.to, taxIds: { from, to: [] } };
    expect(decideOrderEdit(clear, current)).toEqual(write);
    const cleared = { ...fresh, customer: change.to, taxIds: [] };
    expect(decideOrderEdit(clear, cleared)).toEqual(already(cleared));
    const moved = { ...fresh, taxIds: to };
    expect(decideOrderEdit(clear, moved)).toEqual(conflict(moved));
    const partial = { ...current, customer: change.to };
    expect(decideOrderEdit(clear, partial)).toEqual(conflict(partial));
  });
});

describe('decideOrderEdit', () => {
  it('(o1) applies the decision table, one row each', () => {
    const note = { field: 'customerNote', from: 'Leave at the door', to: 'Ring twice' } as const;
    expect(decideOrderEdit({ ...note, to: 5 } as unknown as OrderEditChange, fresh)).toEqual(invalid);
    expect(decideOrderEdit(note, null)).toEqual({ status: 'refused', code: 'not_found' });
    const { customerNote: _, ...withoutNote } = fresh;
    expect(decideOrderEdit(note, withoutNote)).toEqual(conflict(withoutNote));
    const atTo = { ...fresh, customerNote: 'Ring twice' };
    expect(decideOrderEdit(note, atTo)).toEqual(already(atTo));
    expect(decideOrderEdit(note, fresh)).toEqual(write);
    const other = { ...fresh, customerNote: 'Back door' };
    expect(decideOrderEdit(note, other)).toEqual(conflict(other));
  });

  it('(o2) keeps the order of the table', () => {
    const tooLong = { field: 'customerNote', from: '', to: 'x'.repeat(ORDER_NOTE_MAX + 1) } as const;
    expect(decideOrderEdit(tooLong, null)).toEqual(invalid);
    const unchanged = { field: 'customerNote', from: 'Leave at the door', to: 'Leave at the door' } as const;
    expect(decideOrderEdit(unchanged, fresh)).toEqual(already(fresh));
  });

  it('(o3) compares the customer by id alone', () => {
    const atTo = { ...fresh, customer: { id: '7', label: 'Other name' } };
    const change: OrderEditChange = { field: 'customer', from: { id: '12', label: 'Ann Lee' }, to: { id: '7', label: 'Ann' } };
    expect(decideOrderEdit(change, atTo)).toEqual(already(atTo));
  });

  it('(o4) writes a guest and refuses an empty id', () => {
    const change: OrderEditChange = { field: 'customer', from: { id: '12', label: 'Ann Lee' }, to: { id: null, label: 'Guest' } };
    expect(decideOrderEdit(change, fresh)).toEqual(write);
    expect(decideOrderEdit({ ...change, to: { id: '', label: 'Guest' } }, fresh)).toEqual(invalid);
  });

  it('(o5) compares addresses by value', () => {
    expect(sameOrderEditAddress({ company: '', city: 'Perth' }, { city: 'Perth' })).toBe(true);
    expect(decideOrderEdit({ field: 'billingAddress', from: { ...billing, company: '' }, to: { ...billing, city: 'Fremantle' } }, fresh)).toEqual(write);
    const moved = { ...fresh, shippingAddress: { ...shipping, city: 'Broome' } };
    expect(decideOrderEdit({ field: 'shippingAddress', from: shipping, to: { ...shipping, phone: '0400' } }, moved)).toEqual(conflict(moved));
    expect(decideOrderEdit({ field: 'shippingAddress', from: shipping, to: { ...shipping, address1: 'x'.repeat(256) } }, fresh)).toEqual(invalid);
    expect(decideOrderEdit({ field: 'shippingAddress', from: shipping, to: { ...shipping, address1: 'x'.repeat(255) } }, fresh)).toEqual(write);
  });

  it('(o5b) conflicts when the store changed only the billing email', () => {
    const emailMoved = { ...fresh, billingAddress: { ...billing, email: 'ann@store.example' } };
    expect(decideOrderEdit({ field: 'billingAddress', from: billing, to: { ...billing, city: 'Fremantle' } }, emailMoved)).toEqual(conflict(emailMoved));
    const compound: OrderEditChange = {
      field: 'customer', from: { id: '12', label: 'Ann Lee' }, to: { id: '9', label: 'Bo' },
      billingAddress: { from: billing, to: { firstName: 'Bo', city: 'Albany', email: 'bo@example.com' } },
    };
    expect(decideOrderEdit(compound, emailMoved)).toEqual(conflict(emailMoved));
  });

  describe('(o6) a compound customer change', () => {
    const newBilling = { firstName: 'Bo', city: 'Albany', email: 'bo@example.com' };
    const newShipping = { firstName: 'Bo', city: 'Albany' };
    const change: OrderEditChange = {
      field: 'customer', from: { id: '12', label: 'Ann Lee' }, to: { id: '9', label: 'Bo' },
      billingAddress: { from: billing, to: newBilling }, shippingAddress: { from: shipping, to: newShipping },
    };

    it('writes when all three parts are at from', () => {
      expect(decideOrderEdit(change, fresh)).toEqual(write);
    });

    it('conflicts when billing changed in the store, so nothing is written', () => {
      const changed = { ...fresh, billingAddress: { ...billing, city: 'Bunbury' } };
      expect(decideOrderEdit(change, changed)).toEqual(conflict(changed));
    });

    it('is already when all three parts are at to', () => {
      const atTo = { ...fresh, customer: { id: '9', label: 'Bo' }, billingAddress: newBilling, shippingAddress: newShipping };
      expect(decideOrderEdit(change, atTo)).toEqual(already(atTo));
    });

    it('conflicts when the compound billing field is absent from fresh', () => {
      const { billingAddress: _, ...withoutBilling } = fresh;
      expect(decideOrderEdit(change, withoutBilling)).toEqual(conflict(withoutBilling));
    });

    it('conflicts on any mismatch: the customer already at to, billing still at from (ADR-100 d3)', () => {
      const { shippingAddress: _, ...customerAndBilling } = change as Extract<OrderEditChange, { field: 'customer' }>;
      const half = { ...fresh, customer: { id: '9', label: 'Bo' } };
      expect(decideOrderEdit(customerAndBilling, half)).toEqual(conflict(half));
    });

    it('refuses a compound part on another field at run time', () => {
      const stray = { field: 'status', from: 'pending', to: 'on-hold', billingAddress: { from: billing, to: newBilling } };
      expect(decideOrderEdit(stray as unknown as OrderEditChange, fresh)).toEqual(invalid);
    });
  });

  describe('(o7) the status guard', () => {
    it.each([
      'pos-open', 'wc-processing', 'Completed', 'refunded', 'pos-reopened', 'wc-wc-processing', ' completed ', 'WC-Refunded', '\tpos-open', ' WC-Completed ',
    ])('refuses %j even when the store offers it', (to) => {
      const offered = { ...fresh, status: { ...fresh.status!, options: [...fresh.status!.options, { value: to, label: to }] } };
      expect(decideOrderEdit({ field: 'status', from: 'pending', to }, offered)).toEqual(invalid);
    });

    it('writes on-hold', () => {
      expect(decideOrderEdit({ field: 'status', from: 'pending', to: 'on-hold' }, fresh)).toEqual(write);
    });

    it.each(['on-hold', 'wc-on-hold'])('does not refuse %s in the guard', (status) => {
      expect(isRefusedOrderEditStatus(status)).toBe(false);
    });

    it('conflicts with the fresh snapshot when the store moved, before any options refusal', () => {
      const moved = { ...fresh, status: { value: 'cancelled', label: 'Cancelled', options: [] } };
      expect(decideOrderEdit({ field: 'status', from: 'pending', to: 'on-hold' }, moved)).toEqual(conflict(moved));
      const narrow = { ...fresh, status: { ...fresh.status!, options: fresh.status!.options.filter((o) => o.value !== 'on-hold') } };
      expect(decideOrderEdit({ field: 'status', from: 'pending', to: 'on-hold' }, narrow)).toEqual({ status: 'refused', code: 'order_state' });
    });

    it('refuses a status the store does not offer from the current one', () => {
      const narrow = { ...fresh, status: { ...fresh.status!, options: fresh.status!.options.filter((o) => o.value !== 'cancelled') } };
      expect(decideOrderEdit({ field: 'status', from: 'pending', to: 'cancelled' }, narrow)).toEqual({ status: 'refused', code: 'order_state' });
    });

    it('is already when the store holds to', () => {
      const onHold = { ...fresh, status: { ...fresh.status!, value: 'on-hold', label: 'On hold' } };
      expect(decideOrderEdit({ field: 'status', from: 'pending', to: 'on-hold' }, onHold)).toEqual(already(onHold));
    });
  });

  it('(o8) bounds the note at ORDER_NOTE_MAX', () => {
    const from = 'Leave at the door';
    expect(decideOrderEdit({ field: 'customerNote', from, to: 'x'.repeat(ORDER_NOTE_MAX + 1) }, fresh)).toEqual(invalid);
    expect(decideOrderEdit({ field: 'customerNote', from, to: 'x'.repeat(ORDER_NOTE_MAX) }, fresh)).toEqual(write);
  });

  it('(o10) refuses an unlisted field or compound address part when the connector passes its fields (ADR-100 d3)', () => {
    const compound: OrderEditChange = {
      field: 'customer', from: { id: '12', label: 'Ann Lee' }, to: { id: '9', label: 'Bo' },
      billingAddress: { from: billing, to: { firstName: 'Bo', city: 'Albany' } },
    };
    expect(decideOrderEdit(compound, fresh, ['customer'])).toEqual(invalid);
    expect(decideOrderEdit({ ...compound, billingAddress: undefined, shippingAddress: { from: shipping, to: shipping } }, fresh, ['customer', 'billingAddress'])).toEqual(invalid);
    expect(decideOrderEdit(compound, null, ['customer'])).toEqual(invalid);
    expect(decideOrderEdit(compound, fresh, ['customer', 'billingAddress'])).toEqual(write);
    expect(decideOrderEdit({ field: 'status', from: 'pending', to: 'on-hold' }, fresh, ['customerNote'])).toEqual(invalid);
    const { billingAddress: _, ...withoutBilling } = fresh;
    expect(decideOrderEdit(compound, withoutBilling)).toEqual(conflict(withoutBilling));
  });

  it('(o9) never reads the snapshot readOnly', () => {
    const { customerNote: _, ...rest } = fresh;
    const readOnly: OrderEditSnapshot = { ...rest, readOnly: { customerNote: { value: 'Leave at the door', reason: 'Locked' } } };
    expect(decideOrderEdit({ field: 'customerNote', from: 'Leave at the door', to: 'Ring twice' }, readOnly)).toEqual(conflict(readOnly));
  });

  it('(o-u) a status listed only in unavailable is refused order_state', () => {
    const held: OrderEditSnapshot = { ...fresh, status: { value: 'pending', label: 'Pending payment',
      options: [{ value: 'pending', label: 'Pending payment' }, { value: 'on-hold', label: 'On hold' }],
      unavailable: [{ value: 'cancelled', label: 'Cancelled', reason: 'Refund the payment first' }] } };
    expect(decideOrderEdit({ field: 'status', from: 'pending', to: 'cancelled' }, held)).toEqual({ status: 'refused', code: 'order_state' });
  });
});
