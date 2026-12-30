// @vitest-environment node
// ADR-107: only a connector that measured its store gives `paymentWithoutSession`; a store cannot claim it in its info answer.
import { expect, it, vi } from 'vitest';
import type { SyncContext } from '@tallyui/core';
import { medusaCapabilities } from '@tallyui/connector-medusa';
import { vendureConnector } from '@tallyui/connector-vendure';

it.each([
  ['Medusa', medusaCapabilities],
  ['Vendure', (context: SyncContext) => vendureConnector.capabilities!(context)],
])('PW80: %s does not give paymentWithoutSession', async (_, capabilities) => {
  const fetch = vi.fn<typeof globalThis.fetch>(async () => Response.json({ contracts: { 'order.create': [1, 2, 3, 4] }, paymentWithoutSession: 1 }));
  const read = await capabilities({ connectorId: 'store', baseUrl: 'https://store.test', headers: {}, signal: new AbortController().signal, fetch });
  expect(read).toMatchObject({ orderCreate: 4 });
  expect(read).not.toHaveProperty('paymentWithoutSession');
});
