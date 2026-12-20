import { describe, expectTypeOf, it } from 'vitest';
import type { OrderPay, OrderPayPage, OrderPayReading, ServerCapabilities, TallyConnector } from '@tallyui/core';

describe('Order pay types', () => {
  it('is an optional connector surface and capability', () => {
    expectTypeOf<TallyConnector['orderPay']>().toEqualTypeOf<OrderPay | undefined>();
    expectTypeOf<ServerCapabilities['orderPay']>().toEqualTypeOf<true | undefined>();
  });

  it('exposes a page only on a payable reading and no raw link or order key', () => {
    const check = (reading: OrderPayReading) => {
      if (reading.status === 'payable') {
        expectTypeOf(reading.page).toEqualTypeOf<OrderPayPage>();
        // @ts-expect-error the link is private to the page
        void reading.page.href;
        // @ts-expect-error the page has no raw URL
        void reading.page.url;
        // @ts-expect-error the order key is secret
        void reading.page.key;
      } else {
        // @ts-expect-error a refusal has no page
        void reading.page;
      }
    };
    expectTypeOf(check).parameter(0).toEqualTypeOf<OrderPayReading>();
  });
});
