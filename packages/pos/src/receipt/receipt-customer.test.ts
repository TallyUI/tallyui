import { describe, expect, it } from 'vitest';
import { receiptCustomerName, receiptPersonAddress } from './receipt-customer';

const customer = { name: 'Alice', email: 'alice@example.com' };
const billing = { firstName: ' Grace ', lastName: ' Hopper ' };
const shipping = { firstName: 'Ada', lastName: 'Lovelace' };
const blank = { firstName: '  ', lastName: '  ' };

describe('receiptCustomerName', () => {
  it('prefers the billing person over shipping, the customer name and email', () => {
    expect(receiptCustomerName(customer, { billing, shipping })).toBe('Grace Hopper');
  });

  it('uses a billing surname alone and falls back to shipping for blank names', () => {
    expect(receiptCustomerName(customer, { billing: { lastName: 'Hopper' }, shipping })).toBe('Hopper');
    expect(receiptCustomerName(customer, { billing: blank, shipping })).toBe('Ada Lovelace');
  });

  it('uses the customer name or email only when neither address names a person', () => {
    expect(receiptCustomerName(customer, { shipping })).toBe('Ada Lovelace');
    expect(receiptCustomerName(customer, { billing: blank, shipping: blank })).toBe('Alice');
    expect(receiptCustomerName({ name: '', email: customer.email }, undefined)).toBe(customer.email);
    expect(receiptCustomerName(null, null)).toBeUndefined();
  });

  it('names a guest from billing', () => {
    expect(receiptCustomerName(null, { billing })).toBe('Grace Hopper');
  });
});

it('receiptPersonAddress returns shipping when billing is blank, or undefined when neither has a name', () => {
  expect(receiptPersonAddress({ billing: blank, shipping })).toBe(shipping);
  expect(receiptPersonAddress({ billing: blank, shipping: blank })).toBeUndefined();
});
