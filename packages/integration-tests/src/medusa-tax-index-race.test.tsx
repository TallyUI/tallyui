import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { StoreSettingsError } from '@tallyui/core';
import type { SyncContext, TallyConnector } from '@tallyui/core';
import { createMedusaConnector, hydrateMedusaTaxOverrides } from '@tallyui/connector-medusa';
import { createOrderBuilder, createTaxContext, taxProviderProps, useStoreSettings } from '@tallyui/pos';
import type { StoreSettingsState } from '@tallyui/pos';
import fixture from '../../../connectors/medusa/src/store-settings.fixture.json';

afterEach(cleanup);

const capabilities = { orderCreate: 3, taxRounding: { granularity: 'per_rate_group_items', mode: 'half_up' } } as const;
const prices = [{ currency_code: 'eur', amount: 10 }];
const book = { id: 'prod_book', title: 'Book', variants: [{ id: 'var_book', prices }] };
const mug = { id: 'prod_mug', title: 'Mug', variants: [{ id: 'var_mug', prices }] };

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => { resolve = done; });
  return { promise, resolve };
}

function race() {
  const entered = deferred();
  const gate = deferred();
  function context(id: string, rate: number): SyncContext {
    return { connectorId: 'medusa', baseUrl: 'https://medusa.test', headers: {}, capabilities,
      fetch: async (input) => {
        const { pathname } = new URL(String(input));
        if (pathname === '/admin/stores') return Response.json(fixture.stores);
        if (pathname === '/admin/regions') return Response.json(fixture.regions);
        if (pathname === '/admin/price-preferences') return Response.json(fixture.pricePreferences);
        if (pathname === '/admin/api-keys') return Response.json(fixture.apiKeys);
        if (pathname === '/admin/tax-regions') {
          if (id === 'txr_b') {
            entered.resolve();
            await gate.promise;
          }
          return Response.json({ tax_regions: [{ country_code: 'de', province_code: null, tax_rates: [
            { id: 'txr_de', rate: 19, is_default: true },
            { id, rate, rules: [{ reference: 'product', reference_id: book.id }] },
          ] }] });
        }
        throw new Error(`Unexpected request: ${pathname}`);
      },
    };
  }
  const connector = { ...createMedusaConnector(), capabilities: vi.fn(async () => capabilities) };
  const mount = (initial: SyncContext) => renderHook(({ ctx }) => useStoreSettings({
    connector, context: ctx, loadChoice: () => ({ country: 'de' }), saveChoice: vi.fn(),
  }), { initialProps: { ctx: initial } });
  return { connector, mount, storeA: context('txr_b', 7), storeB: context('txr_c', 5), entered: entered.promise, open: gate.resolve };
}

function expectStoreB(connector: TallyConnector, state: StoreSettingsState) {
  expect(state.state).toBe('ready');
  if (state.state !== 'ready') return;
  expect(connector.traits.product.getTaxClass!(book)).toBe('override:txr_c');
  const taxContext = createTaxContext(taxProviderProps(state.settings));
  const builder = createOrderBuilder({ currency: state.settings.currency, taxContext });
  builder.addProduct(book, connector.traits.product);
  builder.addProduct(mug, connector.traits.product);
  expect(builder.getSnapshot().lineItems.map((line) => [line.productId, line.taxLines[0].ratePpm])).toEqual([
    ['prod_book', 50000], ['prod_mug', 190000],
  ]);
}

it.each([
  ['I3: context changes mid-request', true],
  ['I4: capabilities arrive after mount', false],
] as const)('%s, older read resolves last', async (_name, hasCapabilities) => {
  const { connector, mount, storeA, storeB, entered, open } = race();
  const { result, rerender } = mount(hasCapabilities ? storeA : { ...storeA, capabilities: undefined });
  await entered;
  rerender({ ctx: storeB });
  await waitFor(() => expect(result.current.state).toBe('ready'));
  expect(connector.capabilities).toHaveBeenCalledTimes(hasCapabilities ? 0 : 1);
  await act(async () => open());
  expectStoreB(connector, result.current);
});

it('I5: error → retry(), then a context change; the retry’s read resolves last', async () => {
  const { connector, mount, storeA, storeB, entered, open } = race();
  const fetch = vi.fn(storeA.fetch!).mockResolvedValueOnce(Response.json({}, { status: 500 }));
  const { result, rerender } = mount({ ...storeA, fetch });
  await waitFor(() => expect(result.current.state).toBe('error'));
  const failed = result.current;
  if (failed.state !== 'error') return;
  expect(failed.error).toBeInstanceOf(StoreSettingsError);
  expect(failed.error).toMatchObject({ code: 'failed' });
  act(() => failed.retry());
  await entered;
  rerender({ ctx: storeB });
  await waitFor(() => expect(result.current.state).toBe('ready'));
  await act(async () => open());
  expectStoreB(connector, result.current);
});

it('I6: ready → refresh(), then a context change; the refresh’s read resolves last', async () => {
  const { connector, mount, storeA, storeB, entered, open } = race();
  const fetch = vi.fn(storeB.fetch!);
  const { result, rerender } = mount({ ...storeB, fetch });
  await waitFor(() => expect(result.current.state).toBe('ready'));
  const ready = result.current;
  if (ready.state !== 'ready') return;
  fetch.mockImplementation(storeA.fetch!);
  act(() => ready.refresh());
  await entered;
  rerender({ ctx: storeB });
  await waitFor(() => expect(result.current.state).toBe('ready'));
  await act(async () => open());
  expectStoreB(connector, result.current);
});

it('I7: unmount with a read in flight; the read lands after unmount', async () => {
  const { connector, mount, storeA, storeB, entered, open } = race();
  const { result, rerender, unmount } = mount(storeB);
  await waitFor(() => expect(result.current.state).toBe('ready'));
  const adopted = result.current;
  rerender({ ctx: storeA });
  await entered;
  unmount();
  await act(async () => open());
  expectStoreB(connector, adopted);
});

it('I8: cached settings keep their index until the hook adopts store B', async () => {
  const { connector, mount, storeA, storeB, open } = race();
  open();
  const cachedA = await createMedusaConnector().storeSettings!(storeA, { country: 'de' });
  hydrateMedusaTaxOverrides(connector, cachedA);
  const gate = deferred();
  connector.capabilities.mockReturnValueOnce(gate.promise.then(() => capabilities));
  const fetch = vi.fn(storeB.fetch!);
  const read = vi.spyOn(connector, 'storeSettings');
  const { result } = mount({ ...storeB, capabilities: undefined, fetch });
  await waitFor(() => expect(fetch.mock.calls.some(([input]) => new URL(String(input)).pathname === '/admin/tax-regions')).toBe(true));
  await act(async () => { await read.mock.results[0]!.value; });
  expect(result.current.state).toBe('loading');
  expect(connector.traits.product.getTaxClass!(book)).toBe('override:txr_b');
  await act(async () => gate.resolve());
  await waitFor(() => expect(result.current.state).toBe('ready'));
  expectStoreB(connector, result.current);
});

it('I9: a refresh with failed capabilities keeps store B’s settings and index', async () => {
  const { connector, mount, storeA, storeB, open } = race();
  const fetch = vi.fn(storeB.fetch!);
  const { result } = mount({ ...storeB, capabilities: undefined, fetch });
  await waitFor(() => expect(result.current.state).toBe('ready'));
  const ready = result.current;
  if (ready.state !== 'ready') return;
  open();
  fetch.mockImplementation(storeA.fetch!);
  connector.capabilities.mockRejectedValueOnce(new Error('Capabilities unavailable'));
  const read = vi.spyOn(connector, 'storeSettings');
  act(() => ready.refresh());
  await waitFor(() => expect(result.current).toMatchObject({ state: 'ready', refreshError: expect.any(Error) }));
  await read.mock.results[0]!.value;
  expectStoreB(connector, result.current);
});
