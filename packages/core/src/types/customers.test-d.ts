import { describe, expectTypeOf, it } from 'vitest';
import type { Customer, CustomerAddress, CustomerInput, CustomerPage, CustomerPatch, CustomerSort, CustomerSortField, CustomerTaxId, StoreCashier, StoreCashierPage, SyncContext, TallyConnector } from '@tallyui/core';

describe('TallyConnector.updateCustomer', () => {
  it('is optional, takes context, id and patch, and resolves a Customer', () => {
    expectTypeOf<Pick<TallyConnector, 'updateCustomer'>>().toEqualTypeOf<{
      updateCustomer?: (context: SyncContext, id: string, patch: CustomerPatch) => Promise<Customer>;
    }>();
  });

  it('a connector without updateCustomer still compiles', () => {
    const value: Pick<TallyConnector, 'searchCustomers' | 'createCustomer' | 'getCustomer' | 'updateCustomer'> = {};
    expectTypeOf(value.updateCustomer).toEqualTypeOf<((context: SyncContext, id: string, patch: CustomerPatch) => Promise<Customer>) | undefined>();
  });
});

describe('CustomerPatch', () => {
  it('is a partial of CustomerInput with optional seenTaxIds', () => {
    expectTypeOf<CustomerPatch>().toEqualTypeOf<Partial<CustomerInput> & { seenTaxIds?: CustomerTaxId[] }>();
    expectTypeOf<CustomerPatch['email']>().toEqualTypeOf<string | undefined>();
  });

  it('carries addresses and tax ids', () => {
    expectTypeOf<CustomerPatch['billing']>().toEqualTypeOf<CustomerAddress | undefined>();
    expectTypeOf<CustomerPatch['shipping']>().toEqualTypeOf<CustomerAddress | undefined>();
    expectTypeOf<CustomerPatch['taxIds']>().toEqualTypeOf<CustomerTaxId[] | undefined>();
  });
});

describe('Customer', () => {
  it('carries the same addresses and tax ids', () => {
    expectTypeOf<Customer['billing']>().toEqualTypeOf<CustomerAddress | undefined>();
    expectTypeOf<Customer['shipping']>().toEqualTypeOf<CustomerAddress | undefined>();
    expectTypeOf<Customer['taxIds']>().toEqualTypeOf<CustomerTaxId[] | undefined>();
    expectTypeOf<Customer['unlistedTaxIds']>().toEqualTypeOf<CustomerTaxId[] | undefined>();
    expectTypeOf<CustomerInput>().not.toHaveProperty('unlistedTaxIds');
    expectTypeOf<CustomerInput>().not.toHaveProperty('seenTaxIds');
  });
});

describe('TallyConnector.searchCustomersPage', () => {
  it('is optional, takes a 1-based page and resolves a CustomerPage', () => {
    expectTypeOf<Pick<TallyConnector, 'searchCustomersPage'>>().toEqualTypeOf<{
      searchCustomersPage?: (context: SyncContext, query: string, options?: { limit?: number; page?: number; sort?: CustomerSort }) => Promise<CustomerPage>;
    }>();
  });

  it('a page may carry no total', () => {
    expectTypeOf<CustomerPage['total']>().toEqualTypeOf<number | undefined>();
  });
});

describe('TallyConnector.searchCashiers', () => {
  it('is optional, takes a limit and a 1-based page and resolves a StoreCashierPage', () => {
    expectTypeOf<Pick<TallyConnector, 'searchCashiers'>>().toEqualTypeOf<{
      searchCashiers?: (context: SyncContext, query: string, options?: { limit?: number; page?: number }) => Promise<StoreCashierPage>;
    }>();
  });

  it('a cashier carries an id, a name and maybe an email, and a page maybe a total', () => {
    expectTypeOf<StoreCashier>().toEqualTypeOf<{ id: string; name: string; email?: string }>();
    expectTypeOf<StoreCashierPage>().toEqualTypeOf<{ cashiers: StoreCashier[]; total?: number }>();
  });
});

describe('TallyConnector customer sorting', () => {
  it('T2: searchCustomers accepts a limit and a sort', () => {
    expectTypeOf<Pick<TallyConnector, 'searchCustomers'>>().toEqualTypeOf<{
      searchCustomers?: (context: SyncContext, query: string, options?: { limit?: number; sort?: CustomerSort }) => Promise<Customer[]>;
    }>();
  });

  it('T3: customerSorts is an optional readonly list of fields', () => {
    expectTypeOf<Pick<TallyConnector, 'customerSorts'>>().toEqualTypeOf<{ customerSorts?: readonly CustomerSortField[] }>();
  });
});

describe('Customer.createdAt', () => {
  it('is an optional string the till never sends', () => {
    expectTypeOf<Customer['createdAt']>().toEqualTypeOf<string | undefined>();
    expectTypeOf<CustomerInput>().not.toHaveProperty('createdAt');
  });
});

describe('Customer.username, role and modifiedAt', () => {
  it('T1: are optional strings the till never sends', () => {
    expectTypeOf<Customer['username' | 'role' | 'modifiedAt']>().toEqualTypeOf<string | undefined>();
    // Each on its own: the union above also holds when only one of the three is optional.
    expectTypeOf<Pick<Customer, 'username' | 'role' | 'modifiedAt'>>().toEqualTypeOf<{ username?: string; role?: string; modifiedAt?: string }>();
    expectTypeOf<Extract<keyof CustomerPatch, 'username' | 'role' | 'modifiedAt'>>().toEqualTypeOf<never>();
  });
});

describe('CustomerTaxId', () => {
  it('requires type and value', () => {
    // @ts-expect-error: value is required
    const missing: CustomerTaxId = { type: 'eu_vat' };
    expectTypeOf(missing).not.toBeNever();
  });
});
