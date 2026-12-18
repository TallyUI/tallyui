import type { CustomerAddress } from '@tallyui/core';
import { addressPersonName } from '../order/sale-addresses';

type Named = Pick<CustomerAddress, 'firstName' | 'lastName'>;
export interface ReceiptAddresses { billing?: Named; shipping?: Named }

/** The address that names the receipt's person: billing when it has a first or last name, else shipping when it has one, else undefined. */
export function receiptPersonAddress(addresses: ReceiptAddresses | null | undefined): Named | undefined {
  if (addressPersonName(addresses?.billing)) return addresses?.billing;
  return addressPersonName(addresses?.shipping) ? addresses?.shipping : undefined;
}

/** The receipt's customer name, in the customer chip's order (#2671, #2689): the billing name, the shipping name, the customer's name, the customer's email; undefined when none is set. */
export function receiptCustomerName(customer: { name?: string; email?: string } | null | undefined, addresses: ReceiptAddresses | null | undefined): string | undefined {
  return addressPersonName(receiptPersonAddress(addresses)) || customer?.name || customer?.email || undefined;
}
