import { describe, expectTypeOf, it } from 'vitest';
import type { OrderEdit, OrderEditChange, OrderEditResult, OrderEditSnapshot, OrderEditStatus, OrderEditStatusUnavailable, TallyConnector } from '@tallyui/core';

describe('Order edit types', () => {
  it('C3 allows the tax IDs part only on a customer change', () => {
    // @ts-expect-error a note change cannot carry tax IDs
    const stray: OrderEditChange = { field: 'customerNote', from: '', to: 'Ring', taxIds: { from: [], to: [] } };
    expectTypeOf(stray).toEqualTypeOf<OrderEditChange>();
    expectTypeOf<Extract<OrderEditChange, { field: 'customer' }>>().toHaveProperty('taxIds');
  });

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

  it('(u-t) unavailable is optional and additive', () => {
    expectTypeOf<OrderEditStatus['unavailable']>().toEqualTypeOf<readonly OrderEditStatusUnavailable[] | undefined>();
    const plain = { value: 'pending', label: 'Pending', options: [] } satisfies OrderEditStatus;
    expectTypeOf(plain).toExtend<OrderEditStatus>();
    const snapshot: OrderEditSnapshot = { status: plain };
    expectTypeOf(snapshot).toEqualTypeOf<OrderEditSnapshot>();
  });
});
