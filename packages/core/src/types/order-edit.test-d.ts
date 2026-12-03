import { describe, expectTypeOf, it } from 'vitest';
import type { OrderEdit, OrderEditChange, OrderEditResult, TallyConnector } from '@tallyui/core';

describe('Order edit types', () => {
  it('allows compound address parts only on a customer change', () => {
    // @ts-expect-error a status change carries no compound address part
    const stray: OrderEditChange = { field: 'status', from: 'pending', to: 'on-hold', billingAddress: { from: {}, to: {} } };
    expectTypeOf(stray).toEqualTypeOf<OrderEditChange>();
    expectTypeOf<Extract<OrderEditChange, { field: 'customer' }>>().toHaveProperty('billingAddress');
  });

  it('has no force or overwrite result', () => {
    expectTypeOf<OrderEditResult['status']>().toEqualTypeOf<'saved' | 'already' | 'conflict' | 'refused'>();
    type Keys = OrderEditResult extends infer R ? R extends unknown ? keyof R : never : never;
    expectTypeOf<Extract<Keys, 'force' | 'overwrite'>>().toBeNever();
  });

  it('is an optional connector surface', () => {
    expectTypeOf<TallyConnector['orderEdit']>().toEqualTypeOf<OrderEdit | undefined>();
  });
});
