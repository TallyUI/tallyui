import { describe, expectTypeOf, it } from 'vitest';
import type { ShippingMethodOption, SyncContext, TallyConnector } from '@tallyui/core';

describe('ShippingMethodOption types', () => {
  it('M1 has exactly a string id and a string label', () => {
    expectTypeOf<ShippingMethodOption>().toEqualTypeOf<{ id: string; label: string }>();
  });

  it('M11 makes the connector shipping method read optional', () => {
    expectTypeOf<Pick<TallyConnector, 'shippingMethods'>>().toEqualTypeOf<{
      shippingMethods?: (context: SyncContext) => Promise<ShippingMethodOption[]>;
    }>();
  });
});
