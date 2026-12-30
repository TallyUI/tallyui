// @vitest-environment node
// ADR-107: a Medusa or Vendure store gives `paymentWithoutSession` in its info answer, at any order.create version; without it the connector gives none.
import { expect, it, vi } from 'vitest';
import type { SyncContext } from '@tallyui/core';
import { medusaCapabilities } from '@tallyui/connector-medusa';
import { vendureConnector } from '@tallyui/connector-vendure';

it.each([
  ['Medusa', medusaCapabilities],
  ['Vendure', (context: SyncContext) => vendureConnector.capabilities!(context)],
])('PW80: %s gives paymentWithoutSession only when its store declares it', async (_, capabilities) => {
  const read = (declared: object) => capabilities({ connectorId: 'store', baseUrl: 'https://store.test', headers: {}, signal: new AbortController().signal,
    fetch: vi.fn<typeof globalThis.fetch>(async () => Response.json({ contracts: { 'order.create': [1, 2, 3, 4] }, ...declared })) });
  expect(await read({ paymentWithoutSession: 1 })).toMatchObject({ orderCreate: 4, paymentWithoutSession: 1 });
  const without = await read({});
  expect(without).toMatchObject({ orderCreate: 4 });
  expect(without).not.toHaveProperty('paymentWithoutSession');
});
