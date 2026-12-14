import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import { createElement, startTransition, StrictMode, Suspense, use, useLayoutEffect } from 'react';
import type { ReactNode } from 'react';
import { act, render, renderHook, waitFor } from '@testing-library/react';
import { ConnectorUnauthorizedError, SignInError, StoreSettingsError } from '@tallyui/core';
import type { ServerCapabilities, StoreSettings, StoreSettingsChoice, SyncContext, TallyConnector, TaxRounding } from '@tallyui/core';
import { useStoreSettings } from './use-store-settings';
import type { StoreSettingsState } from './use-store-settings';

const context: SyncContext = { connectorId: 'fake', baseUrl: 'https://store.test', headers: {} };
const settings: StoreSettings = { currency: 'EUR', pricesIncludeTax: false, taxRatesPpm: { default: 0 } };
const choices = { countries: ['de', 'fr'] };

function fakeConnector(storeSettings?: TallyConnector['storeSettings']): TallyConnector {
  return { storeSettings } as unknown as TallyConnector;
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

describe('useStoreSettings', () => {
  describe('adoptStoreSettings', () => {
    const taxRounding: TaxRounding = { granularity: 'per_rate_group_items', mode: 'half_up' };
    const withRounding: SyncContext = { ...context, capabilities: { orderCreate: 3, taxRounding } };
    function mount(connector: TallyConnector, initial = context) {
      return renderHook(({ ctx }) => useStoreSettings({ connector, context: ctx, loadChoice: () => undefined, saveChoice: vi.fn() }),
        { initialProps: { ctx: initial } });
    }

    function renderTill(storeSettings: NonNullable<TallyConnector['storeSettings']>, hold = false, initial = context, strict = false) {
      let rendered: StoreSettingsState;
      const adoptStoreSettings = vi.fn((value: StoreSettings) => {
        expect(rendered.state).toBe('ready');
        if (rendered.state === 'ready') expect(rendered.settings).toBe(value);
      });
      const connector = { ...fakeConnector(storeSettings), adoptStoreSettings };
      const commits: { context: SyncContext; connector: TallyConnector; store: StoreSettingsState }[] = [];
      function Till(props: { hold: boolean; context: SyncContext; connector: typeof connector }) {
        const store = useStoreSettings({ ...props, loadChoice: () => undefined, saveChoice: vi.fn() });
        rendered = store;
        useLayoutEffect(() => {
          commits.push({ context: props.context, connector: props.connector, store });
          if (store.state === 'ready') expect(props.connector.adoptStoreSettings.mock.lastCall?.[0]).toBe(store.settings);
        });
        return null;
      }
      const view = render(createElement(Till, { hold, context: initial, connector }), { reactStrictMode: strict });
      return {
        commits,
        adoptStoreSettings,
        state: () => rendered.state,
        ready: () => {
          if (rendered.state !== 'ready') throw new Error(`Expected ready, got ${rendered.state}`);
          return rendered;
        },
        rerender: (held: boolean, ctx = initial, next = connector) => view.rerender(createElement(Till, { hold: held, context: ctx, connector: next })),
      };
    }

    it('S-A1: adopts once after the till renders ready with that settings object', async () => {
      const pending = deferred<StoreSettings>();
      const till = renderTill(() => pending.promise, false, withRounding);
      expect(till.state()).toBe('loading');
      await act(async () => pending.resolve(settings));
      expect(till.adoptStoreSettings).toHaveBeenCalledOnce();
      expect(till.adoptStoreSettings.mock.calls[0][0]).toBe(till.ready().settings);
    });

    it('S-A2: when the context changes mid-flight, only the second result is adopted', async () => {
      const first = deferred<StoreSettings>();
      const stale = { ...settings, currency: 'USD' };
      const storeSettings = vi.fn<NonNullable<TallyConnector['storeSettings']>>()
        .mockReturnValueOnce(first.promise).mockResolvedValueOnce(settings);
      const adoptStoreSettings = vi.fn();
      const { result, rerender } = mount({ ...fakeConnector(storeSettings), adoptStoreSettings });
      await waitFor(() => expect(storeSettings).toHaveBeenCalledOnce());
      rerender({ ctx: { ...context } });
      await waitFor(() => expect(result.current.state).toBe('ready'));
      await act(async () => first.resolve(stale));
      expect(adoptStoreSettings).toHaveBeenCalledExactlyOnceWith(settings);
    });

    it('S-A3: a rejected refresh keeps ready with the old settings without adopting again', async () => {
      const failure = new StoreSettingsError('failed', 'offline');
      const storeSettings = vi.fn<NonNullable<TallyConnector['storeSettings']>>()
        .mockResolvedValueOnce(settings).mockRejectedValueOnce(failure);
      const adoptStoreSettings = vi.fn();
      const { result } = mount({ ...fakeConnector(storeSettings), adoptStoreSettings });
      await waitFor(() => expect(result.current.state).toBe('ready'));
      const ready = result.current;
      if (ready.state !== 'ready') return;
      await act(async () => ready.refresh());
      expect(result.current).toMatchObject({ state: 'ready', refreshError: failure });
      if (result.current.state === 'ready') expect(result.current.settings).toBe(ready.settings);
      expect(adoptStoreSettings).toHaveBeenCalledExactlyOnceWith(settings);
    });

    it('S-A4: a connector without adoptStoreSettings still reaches ready', async () => {
      const { result } = mount(fakeConnector(async () => settings));
      await waitFor(() => expect(result.current.state).toBe('ready'));
    });

    it('S-A5: the adopted object includes context taxRounding and is the state’s settings object', async () => {
      const adoptStoreSettings = vi.fn<(value: StoreSettings) => void>();
      const { result } = mount({ ...fakeConnector(async () => settings), adoptStoreSettings }, withRounding);
      await waitFor(() => expect(result.current.state).toBe('ready'));
      expect(adoptStoreSettings).toHaveBeenCalledExactlyOnceWith({ ...settings, taxRounding });
      if (result.current.state === 'ready') expect(adoptStoreSettings.mock.calls[0][0]).toBe(result.current.settings);
    });

    const settingsB = { ...settings, currency: 'USD' };
    const settingsC = { ...settings, currency: 'GBP' };

    it('S-H1: an unheld refresh adopts the new settings once in the commit that shows them', async () => {
      const storeSettings = vi.fn().mockResolvedValueOnce(settings).mockResolvedValueOnce(settingsB);
      const till = renderTill(storeSettings);
      await waitFor(() => expect(till.ready().settings).toBe(settings));
      await act(async () => till.ready().refresh());
      expect(till.ready().settings).toBe(settingsB);
      expect(till.adoptStoreSettings.mock.calls).toEqual([[settings], [settingsB]]);
    });

    it('S-H2: a held sale keeps showing and rating with A when the refresh to B finishes', async () => {
      const pending = deferred<StoreSettings>();
      const storeSettings = vi.fn().mockResolvedValueOnce(settings).mockReturnValueOnce(pending.promise);
      const till = renderTill(storeSettings);
      await waitFor(() => expect(till.ready().settings).toBe(settings));
      till.rerender(true);
      act(() => till.ready().refresh());
      expect(till.ready().refreshing).toBe(true);
      await act(async () => pending.resolve(settingsB));
      expect(till.ready().refreshing).toBeFalsy();
      expect(till.ready().settings).toBe(settings);
      expect(till.adoptStoreSettings).toHaveBeenCalledExactlyOnceWith(settings);
    });

    it('S-H3: releasing a held sale adopts C once and never adopts B', async () => {
      const storeSettings = vi.fn().mockResolvedValueOnce(settings).mockResolvedValueOnce(settingsB).mockResolvedValueOnce(settingsC);
      const till = renderTill(storeSettings);
      await waitFor(() => expect(till.ready().settings).toBe(settings));
      till.rerender(true);
      await act(async () => till.ready().refresh());
      expect(till.ready().settings).toBe(settings);
      await act(async () => till.ready().refresh());
      expect(till.ready().settings).toBe(settings);
      expect(till.adoptStoreSettings).toHaveBeenCalledExactlyOnceWith(settings);
      till.rerender(false);
      expect(till.ready().settings).toBe(settingsC);
      expect(till.adoptStoreSettings.mock.calls).toEqual([[settings], [settingsC]]);
    });

    it('S-H4: holding from mount still shows and adopts the first ready settings', async () => {
      const till = renderTill(async () => settings, true);
      await waitFor(() => expect(till.ready().settings).toBe(settings));
      expect(till.adoptStoreSettings).toHaveBeenCalledExactlyOnceWith(settings);
    });

    for (const pendingOnRelease of [false, true]) {
      it.each([false, true])(`S-H5: a held store switch keeps A until release (pending: ${pendingOnRelease}, strict: %s)`, async (strict) => {
        const next = { ...context, baseUrl: 'https://other.test' };
        const pending = deferred<StoreSettings>();
        const till = renderTill(async (ctx) => ctx === next ? pending.promise : settings, false, context, strict);
        await waitFor(() => expect(till.ready().settings).toBe(settings));
        till.rerender(true);
        till.rerender(true, next);
        if (!pendingOnRelease) await act(async () => pending.resolve(settingsB));
        expect(till.ready().settings).toBe(settings);
        for (const { store } of till.commits.filter((commit) => commit.context === next)) {
          expect(store).toMatchObject({ state: 'ready', settings });
        }
        expect(till.adoptStoreSettings).toHaveBeenCalledExactlyOnceWith(settings);
        till.rerender(false, next);
        if (pendingOnRelease) {
          expect(till.state()).toBe('loading');
          await act(async () => pending.resolve(settingsB));
        }
        expect(till.ready().settings).toBe(settingsB);
        expect(till.adoptStoreSettings.mock.calls).toEqual([[settings], [settingsB]]);
      });
    }

    it.each([false, true])('S-H6: a fast context switch keeps the held settings in every commit (strict: %s)', async (strict) => {
      const next = { ...context, baseUrl: 'https://other.test' };
      const till = renderTill(async (ctx) => ctx === next ? settingsB : settings, true, context, strict);
      await waitFor(() => expect(till.ready().settings).toBe(settings));
      await act(async () => till.rerender(true, next));
      for (const { store } of till.commits.filter((commit) => commit.context === next)) {
        expect(store).toMatchObject({ state: 'ready', settings });
      }
      expect(till.adoptStoreSettings).toHaveBeenCalledExactlyOnceWith(settings);
      till.rerender(false, next);
      expect(till.ready().settings).toBe(settingsB);
      expect(till.adoptStoreSettings.mock.calls).toEqual([[settings], [settingsB]]);
    });

    it.each([[false, false], [false, true], [true, false], [true, true]])('S-H7: a connector swap never commits the previous connector’s settings (hold: %s, strict: %s)', async (hold, strict) => {
      const till = renderTill(async () => settings, hold, context, strict);
      await waitFor(() => expect(till.ready().settings).toBe(settings));
      const next = { ...fakeConnector(async () => settingsB), adoptStoreSettings: vi.fn<(value: StoreSettings) => void>() };
      till.rerender(hold, context, next);
      await waitFor(() => expect(till.ready().settings).toBe(settingsB));
      const switched = till.commits.filter((commit) => commit.connector === next);
      expect(switched[0].store.state).toBe('loading');
      for (const { store } of switched) if (store.state === 'ready') expect(store.settings).toBe(settingsB);
      expect(till.adoptStoreSettings).toHaveBeenCalledExactlyOnceWith(settings);
      expect(next.adoptStoreSettings).toHaveBeenCalledExactlyOnceWith(settingsB);
    });

    it('S-H8: a refresh requiring a choice keeps held settings until release', async () => {
      const storeSettings = vi.fn().mockResolvedValueOnce(settings).mockRejectedValueOnce(new StoreSettingsError('choice_required', 'pick a country', choices));
      const till = renderTill(storeSettings, true);
      await waitFor(() => expect(till.ready().settings).toBe(settings));
      act(() => till.ready().refresh());
      expect(till.ready().refreshing).toBe(true);
      await act(async () => {});
      expect(till.ready().settings).toBe(settings);
      expect(till.ready()).not.toHaveProperty('refreshing');
      till.rerender(false);
      expect(till.state()).toBe('choose');
      expect(till.adoptStoreSettings).toHaveBeenCalledExactlyOnceWith(settings);
    });

    it.each([[false, false], [false, true], [true, false], [true, true]])('S-H9: refreshing committed A while a transition to B is suspended (hold: %s, strict: %s)', async (hold, strict) => {
      const next = { ...context, baseUrl: 'https://other.test' };
      const pending = deferred<StoreSettings>();
      const storeSettings = vi.fn(async (ctx: SyncContext) => ctx === next ? pending.promise : settings);
      const adoptStoreSettings = vi.fn<(value: StoreSettings) => void>();
      const connector = { ...fakeConnector(storeSettings), adoptStoreSettings };
      const gate = deferred<void>();
      const enteredGate = deferred<void>();
      const commits: { ctx: SyncContext; store: StoreSettingsState; adopted?: StoreSettings }[] = [];
      function Till({ ctx, held }: { ctx: SyncContext; held: boolean }) {
        const store = useStoreSettings({ connector, context: ctx, hold: held, loadChoice: () => undefined, saveChoice: vi.fn() });
        useLayoutEffect(() => {
          commits.push({ ctx, store, adopted: adoptStoreSettings.mock.lastCall?.[0] });
        });
        return null;
      }
      function Gate() {
        enteredGate.resolve();
        use(gate.promise);
        return null;
      }
      const { createRoot } = await vi.importActual<{
        createRoot(host: HTMLElement): { render(tree: ReactNode): void; unmount(): void };
      }>('react-dom/client');
      const root = createRoot(document.createElement('div'));
      const draw = (ctx: SyncContext, held = hold) => {
        const tree = createElement(Suspense, { fallback: null }, createElement(Till, { ctx, held }), ctx === next ? createElement(Gate) : null);
        root.render(strict ? createElement(StrictMode, null, tree) : tree);
      };
      const env = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
      const previous = env.IS_REACT_ACT_ENVIRONMENT;
      env.IS_REACT_ACT_ENVIRONMENT = false;
      try {
        draw(context);
        await vi.waitFor(() => expect(commits.at(-1)?.store.state).toBe('ready'));
        const readyStart = commits.length - 1;
        const mountCalls = storeSettings.mock.calls.length;
        startTransition(() => draw(next));
        await enteredGate.promise;
        const committed = commits.at(-1)!;
        expect(committed.ctx).toBe(context);
        if (committed.store.state !== 'ready') throw new Error('Expected committed A to be ready');
        storeSettings.mockResolvedValueOnce(settingsC);
        committed.store.refresh();
        await vi.waitFor(() => expect(storeSettings).toHaveBeenCalledTimes(mountCalls + 1));
        gate.resolve();
        await vi.waitFor(() => expect(commits.at(-1)?.ctx).toBe(next));
        await act(async () => pending.resolve(settingsB));
        const releaseStart = commits.length;
        if (hold) {
          for (const { store, adopted } of commits.slice(readyStart)) {
            expect(store).toMatchObject({ state: 'ready', settings });
            expect(adopted).toBe(settings);
          }
          draw(next, false);
        }
        await vi.waitFor(() => expect(commits.at(-1)?.store).toMatchObject({ state: 'ready', settings: settingsB }));
        for (const { ctx, store, adopted } of hold ? commits.slice(releaseStart) : commits) {
          if (store.state === 'ready') {
            expect(adopted).toBe(store.settings);
            if (ctx === next) expect(store.settings).toBe(settingsB);
          } else if (ctx === next) expect(store.state).toBe('loading');
        }
        expect(storeSettings.mock.calls[mountCalls][0]).toBe(context);
      } finally {
        root.unmount();
        env.IS_REACT_ACT_ENVIRONMENT = previous;
      }
    });

    it('HB1/HB4: a changed refresh is marked but not adopted until release', async () => {
      const till = renderTill(vi.fn().mockResolvedValueOnce(settings).mockResolvedValueOnce(settingsB));
      await waitFor(() => expect(till.ready().settings).toBe(settings));
      till.rerender(true);
      await act(async () => till.ready().refresh());
      expect(till.ready().heldBack).toBe(true);
      expect(till.ready().settings).toBe(settings);
      expect(till.adoptStoreSettings.mock.calls).toEqual([[settings]]);
      till.rerender(false);
      expect(till.ready().heldBack).toBeUndefined();
      expect(till.ready().settings).toBe(settingsB);
      expect(till.adoptStoreSettings.mock.calls).toEqual([[settings], [settingsB]]);
    });

    it('HB2: a context that requires a choice marks the held settings', async () => {
      const next = { ...context };
      const till = renderTill(async (ctx) => {
        if (ctx === next) throw new StoreSettingsError('choice_required', 'pick a country', choices);
        return settings;
      });
      await waitFor(() => expect(till.ready().settings).toBe(settings));
      await act(async () => till.rerender(true, next));
      expect(till.ready().settings).toBe(settings);
      expect(till.ready().heldBack).toBe(true);
    });

    it('HB3: an equal refresh does not mark the held settings', async () => {
      const till = renderTill(vi.fn().mockResolvedValueOnce(settings).mockResolvedValueOnce({ ...settings }));
      await waitFor(() => expect(till.ready().settings).toBe(settings));
      till.rerender(true);
      await act(async () => till.ready().refresh());
      expect(till.ready().heldBack).toBeUndefined();
    });

    it('HB5: an unheld refresh never commits heldBack', async () => {
      const till = renderTill(vi.fn().mockResolvedValueOnce(settings).mockResolvedValueOnce(settingsB));
      await waitFor(() => expect(till.ready().settings).toBe(settings));
      await act(async () => till.ready().refresh());
      expect(till.ready().settings).toBe(settingsB);
      for (const { store } of till.commits) expect(store).not.toHaveProperty('heldBack');
    });

    it('HB6: neither a pending refresh nor its failure marks the held settings', async () => {
      const pending = deferred<void>();
      const error = new Error('refresh failed');
      const till = renderTill(vi.fn().mockResolvedValueOnce(settings).mockImplementationOnce(async () => {
        await pending.promise;
        throw error;
      }));
      await waitFor(() => expect(till.ready().settings).toBe(settings));
      till.rerender(true);
      act(() => till.ready().refresh());
      expect(till.ready().refreshing).toBe(true);
      expect(till.ready().heldBack).toBeUndefined();
      await act(async () => pending.resolve());
      expect(till.ready().refreshError).toBe(error);
      expect(till.ready().heldBack).toBeUndefined();
    });

    it('HB7: an unsupported context marks the held settings, but the next pending context does not', async () => {
      const till = renderTill(async () => settings);
      await waitFor(() => expect(till.ready().settings).toBe(settings));
      till.rerender(true);
      const { connector } = till.commits[0];
      delete connector.storeSettings;
      await act(async () => till.rerender(true, { ...context }));
      expect(till.ready().heldBack).toBe(true);
      const pending = deferred<StoreSettings>();
      connector.storeSettings = () => pending.promise;
      await act(async () => till.rerender(true, { ...context }));
      expect(till.ready().settings).toBe(settings);
      expect(till.ready().heldBack).toBeUndefined();
    });

    it('HB8: a changed choice marks equal settings as held back', async () => {
      const firstChoice = { country: 'de' };
      const nextChoice = { country: 'fr' };
      const next = { ...context };
      const adoptStoreSettings = vi.fn<(value: StoreSettings) => void>();
      const connector = { ...fakeConnector(async (ctx) => ctx === next ? { ...settings } : settings), adoptStoreSettings };
      const { result, rerender } = renderHook(
        ({ ctx, hold }) => useStoreSettings({
          connector, context: ctx, hold, loadChoice: () => ctx === next ? nextChoice : firstChoice, saveChoice: vi.fn(),
        }),
        { initialProps: { ctx: context, hold: false } },
      );
      await waitFor(() => expect(result.current).toMatchObject({ state: 'ready', choice: firstChoice }));
      rerender({ ctx: context, hold: true });
      await act(async () => rerender({ ctx: next, hold: true }));
      expect(result.current).toMatchObject({ state: 'ready', heldBack: true });
      if (result.current.state !== 'ready') throw new Error('Expected ready');
      expect(result.current.choice).toEqual(firstChoice);
      expect(result.current.settings).toBe(settings);
      expect(adoptStoreSettings).toHaveBeenCalledTimes(1);
      expect(adoptStoreSettings.mock.calls[0][0]).toBe(settings);
    });

    it('S-H10: an unchanged held render returns the same object', async () => {
      const till = renderTill(vi.fn().mockResolvedValueOnce(settings).mockResolvedValueOnce(settingsB));
      await waitFor(() => expect(till.ready().settings).toBe(settings));
      till.rerender(true);
      await act(async () => till.ready().refresh());
      const held = till.ready();
      expect(held.settings).toBe(settings);
      till.rerender(true);
      expect(till.ready()).toBe(held);
    });

    it('S-H11: a replacement connector adopts even when it returns the same settings object', async () => {
      const till = renderTill(async () => settings);
      await waitFor(() => expect(till.ready().settings).toBe(settings));
      const next = { ...fakeConnector(async () => settings), adoptStoreSettings: vi.fn<(value: StoreSettings) => void>() };
      till.rerender(false, context, next);
      await waitFor(() => expect(till.ready().settings).toBe(settings));
      expect(next.adoptStoreSettings).toHaveBeenCalledExactlyOnceWith(settings);
    });

    it.each([false, true])('S-H12: same-store context changes resolve in the background until release (strict: %s)', async (strict) => {
      const country = { ...context, country: 'de' };
      const retry = { ...country, attempt: 2 };
      const storeSettings = vi.fn(async (ctx: SyncContext) => ctx === retry ? settingsC : ctx === country ? settingsB : settings);
      const till = renderTill(storeSettings, false, context, strict);
      await waitFor(() => expect(till.ready().settings).toBe(settings));
      const heldStart = till.commits.length;
      till.rerender(true);
      for (const ctx of [country, retry]) {
        await act(async () => till.rerender(true, ctx));
        expect(storeSettings.mock.lastCall?.[0]).toBe(ctx);
      }
      for (const { store } of till.commits.slice(heldStart)) expect(store).toMatchObject({ state: 'ready', settings });
      expect(till.adoptStoreSettings).toHaveBeenCalledExactlyOnceWith(settings);
      till.rerender(false, retry);
      expect(till.ready().settings).toBe(settingsC);
      expect(till.adoptStoreSettings.mock.calls).toEqual([[settings], [settingsC]]);
    });

    it.each([false, true])('S-H13: releasing before a store switch shows loading then adopts B (strict: %s)', async (strict) => {
      const next = { ...context, baseUrl: 'https://other.test' };
      const till = renderTill(async (ctx) => ctx === next ? settingsB : settings, true, context, strict);
      await waitFor(() => expect(till.ready().settings).toBe(settings));
      till.rerender(false);
      till.rerender(false, next);
      await waitFor(() => expect(till.ready().settings).toBe(settingsB));
      const switched = till.commits.filter((commit) => commit.context === next);
      expect(switched[0].store.state).toBe('loading');
      for (const { store } of switched) {
        if (store.state === 'ready') expect(store.settings).toBe(settingsB);
        else expect(store.state).toBe('loading');
      }
      expect(till.adoptStoreSettings.mock.calls).toEqual([[settings], [settingsB]]);
    });

    it.each([false, true])('S-H14: a held context change whose request fails keeps the held settings; release shows the error (strict: %s)', async (strict) => {
      const country = { ...context, country: 'de' };
      const till = renderTill(async (ctx) => {
        if (ctx === country) throw new Error('boom');
        return settings;
      }, false, context, strict);
      await waitFor(() => expect(till.ready().settings).toBe(settings));
      const start = till.commits.length;
      till.rerender(true);
      await act(async () => till.rerender(true, country));
      for (const { store } of till.commits.slice(start)) expect(store).toMatchObject({ state: 'ready', settings });
      expect(till.adoptStoreSettings).toHaveBeenCalledExactlyOnceWith(settings);
      till.rerender(false, country);
      expect(till.state()).toBe('error');
      expect(till.adoptStoreSettings.mock.calls).toEqual([[settings]]);
    });

    it.each([false, true])('S-H15: a held context change that needs a choice keeps the held settings; release shows the choice (strict: %s)', async (strict) => {
      const country = { ...context, country: 'de' };
      const till = renderTill(async (ctx) => {
        if (ctx === country) throw new StoreSettingsError('choice_required', 'pick a country', choices);
        return settings;
      }, false, context, strict);
      await waitFor(() => expect(till.ready().settings).toBe(settings));
      const start = till.commits.length;
      till.rerender(true);
      await act(async () => till.rerender(true, country));
      for (const { store } of till.commits.slice(start)) expect(store).toMatchObject({ state: 'ready', settings });
      expect(till.adoptStoreSettings).toHaveBeenCalledExactlyOnceWith(settings);
      till.rerender(false, country);
      expect(till.state()).toBe('choose');
      expect(till.adoptStoreSettings.mock.calls).toEqual([[settings]]);
    });
  });

  it('is loading, then ready', async () => {
    const pending = deferred<StoreSettings>();
    const connector = fakeConnector(() => pending.promise);
    const { result } = renderHook(() => useStoreSettings({ connector, context, loadChoice: () => undefined, saveChoice: vi.fn() }));

    expect(result.current).toEqual({ state: 'loading' });
    await act(async () => pending.resolve(settings));
    expect(result.current).toEqual({ state: 'ready', settings, choice: undefined, refresh: expect.any(Function) });
  });

  it('is choose, then choose(choice) resolves to ready and saves the pick', async () => {
    const storeSettings = vi.fn(async (_context: SyncContext, choice?: StoreSettingsChoice) => {
      if (!choice) throw new StoreSettingsError('choice_required', 'pick a country', choices);
      return settings;
    });
    const saveChoice = vi.fn();
    const connector = fakeConnector(storeSettings);
    const { result } = renderHook(() => useStoreSettings({ connector, context, loadChoice: () => undefined, saveChoice }));

    await waitFor(() => expect(result.current.state).toBe('choose'));
    const current = result.current;
    if (current.state !== 'choose') return;
    expect(current.choices).toEqual(choices);

    act(() => current.choose({ country: 'de' }));
    await waitFor(() => expect(result.current).toEqual({ state: 'ready', settings, choice: { country: 'de' }, refresh: expect.any(Function) }));
    expect(saveChoice).toHaveBeenCalledExactlyOnceWith({ country: 'de' });
  });

  it('is error, then retry() resolves to ready', async () => {
    const failure = new StoreSettingsError('failed', 'offline');
    const storeSettings = vi.fn<NonNullable<TallyConnector['storeSettings']>>().mockRejectedValueOnce(failure).mockResolvedValue(settings);
    const connector = fakeConnector(storeSettings);
    const { result } = renderHook(() => useStoreSettings({ connector, context, loadChoice: () => undefined, saveChoice: vi.fn() }));

    await waitFor(() => expect(result.current.state).toBe('error'));
    const current = result.current;
    if (current.state !== 'error') return;
    expect(current.error).toBe(failure);

    act(() => current.retry());
    await waitFor(() => expect(result.current.state).toBe('ready'));
    expect(storeSettings).toHaveBeenCalledTimes(2);
  });

  it('discards a stale result when the context changes mid-flight', async () => {
    const first = deferred<StoreSettings>();
    const second = deferred<StoreSettings>();
    const storeSettings = vi.fn<NonNullable<TallyConnector['storeSettings']>>()
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise);
    const connector = fakeConnector(storeSettings);
    const otherContext: SyncContext = { ...context, baseUrl: 'https://other.test' };
    const { result, rerender } = renderHook(
      ({ ctx }) => useStoreSettings({ connector, context: ctx, loadChoice: () => undefined, saveChoice: vi.fn() }),
      { initialProps: { ctx: context } },
    );
    await waitFor(() => expect(storeSettings).toHaveBeenCalledTimes(1));

    rerender({ ctx: otherContext });
    await waitFor(() => expect(storeSettings).toHaveBeenCalledTimes(2));
    expect(storeSettings).toHaveBeenLastCalledWith(otherContext, undefined);

    await act(async () => first.resolve({ ...settings, currency: 'USD' }));
    expect(result.current).toEqual({ state: 'loading' });

    await act(async () => second.resolve(settings));
    expect(result.current).toEqual({ state: 'ready', settings, choice: undefined, refresh: expect.any(Function) });
  });

  it('is unsupported when the connector has no storeSettings', async () => {
    const loadChoice = vi.fn(() => undefined);
    const connector = fakeConnector();
    const { result } = renderHook(() => useStoreSettings({ connector, context, loadChoice, saveChoice: vi.fn() }));

    await waitFor(() => expect(result.current).toEqual({ state: 'unsupported' }));
    expect(loadChoice).not.toHaveBeenCalled();
  });

  it('after unmount, a pending resolution never updates state', async () => {
    const pending = deferred<StoreSettings>();
    const connector = fakeConnector(() => pending.promise);
    const { result, unmount } = renderHook(() => useStoreSettings({ connector, context, loadChoice: () => undefined, saveChoice: vi.fn() }));
    expect(result.current).toEqual({ state: 'loading' });

    unmount();
    await act(async () => pending.resolve(settings));
    expect(result.current).toEqual({ state: 'loading' }); // no update reached it; a mid-flight resolve after unmount would warn
  });

  it('retry() after a failed initial resolve reuses the stored choice', async () => {
    const failure = new StoreSettingsError('failed', 'offline');
    const storeSettings = vi.fn<NonNullable<TallyConnector['storeSettings']>>().mockRejectedValueOnce(failure).mockResolvedValue(settings);
    const connector = fakeConnector(storeSettings);
    const { result } = renderHook(() => useStoreSettings({ connector, context, loadChoice: () => ({ country: 'de' }), saveChoice: vi.fn() }));

    await waitFor(() => expect(result.current.state).toBe('error'));
    const current = result.current;
    if (current.state !== 'error') return;

    act(() => current.retry());
    await waitFor(() => expect(result.current.state).toBe('ready'));
    expect(storeSettings).toHaveBeenNthCalledWith(1, context, { country: 'de' });
    expect(storeSettings).toHaveBeenNthCalledWith(2, context, { country: 'de' }); // reloaded, not just remembered
  });

  it('retry() after choose(pick) fails reuses that pick, not the stored choice', async () => {
    const failure = new StoreSettingsError('failed', 'offline');
    const storeSettings = vi.fn<NonNullable<TallyConnector['storeSettings']>>()
      .mockRejectedValueOnce(new StoreSettingsError('choice_required', 'pick a country', choices))
      .mockRejectedValueOnce(failure)
      .mockResolvedValue(settings);
    const connector = fakeConnector(storeSettings);
    const { result } = renderHook(() => useStoreSettings({ connector, context, loadChoice: () => ({ country: 'fr' }), saveChoice: vi.fn() }));

    await waitFor(() => expect(result.current.state).toBe('choose'));
    const choosing = result.current;
    if (choosing.state !== 'choose') return;
    act(() => choosing.choose({ country: 'de' }));

    await waitFor(() => expect(result.current.state).toBe('error'));
    const failed = result.current;
    if (failed.state !== 'error') return;
    act(() => failed.retry());

    await waitFor(() => expect(result.current.state).toBe('ready'));
    expect(storeSettings).toHaveBeenNthCalledWith(3, context, { country: 'de' });
  });

  describe('taxRounding (#324)', () => {
    const vendure: TaxRounding = { granularity: 'per_rate_group_items', mode: 'half_up' };
    const withCapabilities = (capabilities: TallyConnector['capabilities']) =>
      ({ storeSettings: async () => settings, capabilities }) as unknown as TallyConnector;
    /** Records every state the hook returns; `readies()` is each distinct ready `settings` identity, in order. */
    const track = (connector: TallyConnector, ctx: SyncContext = context) => {
      const seen: StoreSettingsState[] = [];
      const hook = renderHook(() => {
        const state = useStoreSettings({ connector, context: ctx, loadChoice: () => undefined, saveChoice: vi.fn() });
        seen.push(state);
        return state;
      });
      const readies = () => [...new Set(seen.flatMap((s) => (s.state === 'ready' ? [s.settings] : [])))];
      return { result: hook.result, readies };
    };
    /** The one ready settings of a resolve: a second identity, e.g. a late patch, fails. */
    const resolved = async (connector: TallyConnector, ctx: SyncContext = context) => {
      const { result, readies } = track(connector, ctx);
      await waitFor(() => expect(result.current.state).toBe('ready'));
      await act(async () => {}); // a later change would land here
      expect(readies()).toHaveLength(1);
      return readies()[0];
    };

    it("takes the context's capabilities, without reading the connector's, and emits once", async () => {
      const capabilities = vi.fn();
      const ctx = { ...context, capabilities: { orderCreate: 3, taxRounding: vendure } };
      expect(await resolved(withCapabilities(capabilities), ctx)).toEqual({ ...settings, taxRounding: vendure });
      expect(capabilities).not.toHaveBeenCalled();
    });

    it("reads the connector's capabilities once when the context has none", async () => {
      const capabilities = vi.fn(async () => ({ orderCreate: 3, taxRounding: vendure }));
      expect(await resolved(withCapabilities(capabilities))).toEqual({ ...settings, taxRounding: vendure });
      expect(capabilities).toHaveBeenCalledExactlyOnceWith(context);
    });

    it('waits for a read landing after the settings, then emits the settings once, with the rounding', async () => {
      const read = deferred<ServerCapabilities | undefined>();
      const storeSettings = vi.fn(async () => settings);
      const { result, readies } = track({ storeSettings, capabilities: () => read.promise } as unknown as TallyConnector);
      await act(async () => {});
      expect(storeSettings).toHaveBeenCalledOnce();
      expect(result.current).toEqual({ state: 'loading' });

      await act(async () => read.resolve({ orderCreate: 3, taxRounding: vendure }));
      await act(async () => {});
      expect(result.current.state).toBe('ready');
      expect(readies()).toEqual([{ ...settings, taxRounding: vendure }]);
    });

    it('a connector without capabilities gives the settings without taxRounding, emitted once', async () => {
      const got = await resolved(fakeConnector(async () => settings));
      expect(got).toEqual(settings);
      expect(got).not.toHaveProperty('taxRounding');
    });

    it('leaves the field out when the capabilities read carries none', async () => {
      const got = await resolved(withCapabilities(async () => ({ orderCreate: 3 })));
      expect(got).not.toHaveProperty('taxRounding');
    });

    describe('unavailable capabilities', () => {
      beforeEach(() => {
        vi.useFakeTimers();
        vi.setSystemTime(100_000);
      });
      afterEach(() => vi.useRealTimers());

      it.each([
        new ConnectorUnauthorizedError('x', 401),
        new SignInError('invalid_credentials', 'x'),
      ])('does not retry a till error (%s)', async (failure) => {
        const capabilities = vi.fn().mockRejectedValue(failure);
        const { result } = track(withCapabilities(capabilities));
        await act(async () => {});
        expect(result.current.state).toBe('error');
        if (result.current.state !== 'error') return;
        expect(result.current.error).toBe(failure);
        expect(result.current).not.toHaveProperty('nextRetryAt');
        await act(async () => { await vi.advanceTimersByTimeAsync(5_000); });
        expect(capabilities).toHaveBeenCalledOnce();
      });

      it.each([
        new ConnectorUnauthorizedError('x', 403),
        new SignInError('server_error', 'x'),
        new Error('offline'),
      ])('retries a non-till error (%s)', async (failure) => {
        const capabilities = vi.fn().mockRejectedValue(failure);
        const { result } = track(withCapabilities(capabilities));
        await act(async () => {});
        expect(result.current.state).toBe('error');
        if (result.current.state !== 'error') return;
        expect(result.current.error).toMatchObject({ name: 'StoreCapabilitiesUnavailableError', cause: failure });
        expect(result.current.nextRetryAt).toBe(105_000);
      });

      it('a throwing read waits and re-reads after 5 seconds, then emits the rounding', async () => {
        const failure = new Error('offline');
        const capabilities = vi.fn().mockRejectedValueOnce(failure).mockResolvedValue({ orderCreate: 3, taxRounding: vendure });
        const { result, readies } = track(withCapabilities(capabilities));
        await act(async () => {});
        expect(result.current.state).toBe('error');
        if (result.current.state !== 'error') return;
        expect(result.current.error).toMatchObject({ name: 'StoreCapabilitiesUnavailableError', cause: failure });
        expect(result.current.nextRetryAt).toBe(105_000);
        expect(readies()).toEqual([]);

        await act(async () => { await vi.advanceTimersByTimeAsync(4_999); });
        expect(capabilities).toHaveBeenCalledTimes(1);
        await act(async () => { await vi.advanceTimersByTimeAsync(1); });
        expect(capabilities).toHaveBeenCalledTimes(2);
        expect(result.current.state).toBe('ready');
        expect(readies()).toEqual([{ ...settings, taxRounding: vendure }]);
      });

      it('an undefined read stays unresolved and retries', async () => {
        const capabilities = vi.fn().mockResolvedValueOnce(undefined).mockResolvedValue({ orderCreate: 3, taxRounding: vendure });
        const { result, readies } = track(withCapabilities(capabilities));
        await act(async () => {});
        expect(result.current.state).toBe('error');
        if (result.current.state !== 'error') return;
        expect(result.current.error).toMatchObject({ name: 'StoreCapabilitiesUnavailableError', cause: undefined });
        expect(result.current.nextRetryAt).toBe(105_000);
        expect(readies()).toEqual([]);

        await act(async () => { await vi.advanceTimersByTimeAsync(5_000); });
        expect(capabilities).toHaveBeenCalledTimes(2);
        expect(readies()).toEqual([{ ...settings, taxRounding: vendure }]);
      });

      it('doubles the retry delay and caps it at five minutes', async () => {
        const capabilities = vi.fn(async () => undefined);
        const { result } = track(withCapabilities(capabilities));
        await act(async () => {});
        for (const delay of [5_000, 10_000, 20_000, 40_000, 80_000, 160_000, 300_000, 300_000]) {
          expect(result.current.state).toBe('error');
          if (result.current.state !== 'error') return;
          expect(result.current.nextRetryAt).toBe(Date.now() + delay);
          await act(async () => { await vi.advanceTimersByTimeAsync(delay); });
        }
        expect(capabilities).toHaveBeenCalledTimes(9);
        expect(result.current.state).toBe('error');
        if (result.current.state === 'error') expect(result.current.nextRetryAt).toBe(Date.now() + 300_000);
      });

      it('clears the retry timer on unmount', async () => {
        const capabilities = vi.fn(async () => undefined);
        const connector = withCapabilities(capabilities);
        const { result, unmount } = renderHook(() => useStoreSettings({ connector, context, loadChoice: () => undefined, saveChoice: vi.fn() }));
        await act(async () => {});
        expect(result.current.state).toBe('error');
        unmount();
        await act(async () => { await vi.advanceTimersByTimeAsync(5_000); });
        expect(capabilities).toHaveBeenCalledOnce();
      });

      it('manual retry cancels the scheduled retry', async () => {
        const capabilities = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue({ orderCreate: 3, taxRounding: vendure });
        const connector = withCapabilities(capabilities);
        const { result } = renderHook(() => useStoreSettings({ connector, context, loadChoice: () => undefined, saveChoice: vi.fn() }));
        await act(async () => {});
        expect(result.current.state).toBe('error');
        if (result.current.state !== 'error') return;
        act(() => result.current.state === 'error' && result.current.retry());
        await act(async () => {});
        expect(result.current.state).toBe('ready');
        await act(async () => { await vi.advanceTimersByTimeAsync(5_000); });
        expect(capabilities).toHaveBeenCalledTimes(2);
      });

      it('a successful manual retry prevents the old timer from reading again', async () => {
        const capabilities = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue({ orderCreate: 3, taxRounding: vendure });
        const { result } = track(withCapabilities(capabilities));
        await act(async () => {});
        expect(result.current.state).toBe('error');
        if (result.current.state !== 'error') return;
        await act(async () => { await vi.advanceTimersByTimeAsync(2_000); });
        act(() => result.current.state === 'error' && result.current.retry());
        await act(async () => {});
        expect(result.current.state).toBe('ready');
        expect(vi.getTimerCount()).toBe(0);
        await act(async () => { await vi.advanceTimersByTimeAsync(3_001); });
        expect(capabilities).toHaveBeenCalledTimes(2);
      });

      it('resets the backoff after an automatic retry reaches choose and the pick fails', async () => {
        const capabilities = vi.fn()
          .mockRejectedValueOnce(new Error('offline'))
          .mockResolvedValueOnce({ orderCreate: 3, taxRounding: vendure })
          .mockRejectedValueOnce(new Error('offline again'));
        let picks = 0;
        const storeSettings = vi.fn(async (_context: SyncContext, choice?: StoreSettingsChoice) => {
          if (!choice) throw new StoreSettingsError('choice_required', 'pick a country', choices);
          if (picks++ === 0) throw new StoreSettingsError('failed', 'pick failed');
          return settings;
        });
        const connector = { storeSettings, capabilities } as unknown as TallyConnector;
        const { result } = track(connector);
        await act(async () => {});
        expect(result.current.state).toBe('error');
        await act(async () => { await vi.advanceTimersByTimeAsync(5_000); });
        expect(result.current.state).toBe('choose');
        act(() => result.current.state === 'choose' && result.current.choose({ country: 'de' }));
        await act(async () => {});
        expect(result.current.state).toBe('error');
        act(() => result.current.state === 'error' && result.current.retry());
        await act(async () => {});
        expect(result.current.state).toBe('error');
        if (result.current.state === 'error') expect(result.current.nextRetryAt).toBe(Date.now() + 5_000);
        expect(capabilities).toHaveBeenCalledTimes(3);
      });

      it('resets the backoff after success before a new failure', async () => {
        const capabilities = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({ orderCreate: 3, taxRounding: vendure }).mockRejectedValueOnce(new Error('offline again'));
        const connector = withCapabilities(capabilities);
        const { result, rerender } = renderHook(
          ({ ctx }: { ctx: SyncContext }) => useStoreSettings({ connector, context: ctx, loadChoice: () => undefined, saveChoice: vi.fn() }),
          { initialProps: { ctx: context } },
        );
        await act(async () => {});
        expect(result.current.state).toBe('error');
        if (result.current.state !== 'error') return;
        act(() => result.current.state === 'error' && result.current.retry());
        await act(async () => {});
        expect(result.current.state).toBe('ready');
        rerender({ ctx: { ...context, baseUrl: 'https://other.test' } });
        await act(async () => {});
        expect(result.current.state).toBe('error');
        if (result.current.state === 'error') expect(result.current.nextRetryAt).toBe(105_000);
        expect(capabilities).toHaveBeenCalledTimes(3);
      });
    });

    it("reads once through a choose, reusing the request's read for the pick", async () => {
      const capabilities = vi.fn(async () => ({ orderCreate: 3, taxRounding: vendure }));
      const storeSettings = async (_context: SyncContext, choice?: StoreSettingsChoice) => {
        if (!choice) throw new StoreSettingsError('choice_required', 'pick a country', choices);
        return settings;
      };
      const { result, readies } = track({ storeSettings, capabilities } as unknown as TallyConnector);
      await waitFor(() => expect(result.current.state).toBe('choose'));
      const current = result.current;
      if (current.state !== 'choose') return;

      act(() => current.choose({ country: 'de' }));
      await waitFor(() => expect(result.current.state).toBe('ready'));
      await act(async () => {});
      expect(readies()).toEqual([{ ...settings, taxRounding: vendure }]);
      expect(capabilities).toHaveBeenCalledOnce();
    });
  });

  it('ignores a choose captured before a store switch, leaving the new store untouched', async () => {
    const storeSettingsA = vi.fn(async () => {
      throw new StoreSettingsError('choice_required', 'pick a country', choices);
    });
    const connectorA = fakeConnector(storeSettingsA);
    const pendingB = deferred<StoreSettings>();
    const storeSettingsB = vi.fn(() => pendingB.promise);
    const connectorB = fakeConnector(storeSettingsB);
    const saveChoiceB = vi.fn();

    const { result, rerender } = renderHook(
      ({ connector, saveChoice }: { connector: TallyConnector; saveChoice: typeof saveChoiceB }) =>
        useStoreSettings({ connector, context, loadChoice: () => undefined, saveChoice }),
      { initialProps: { connector: connectorA, saveChoice: vi.fn() } },
    );

    await waitFor(() => expect(result.current.state).toBe('choose'));
    const stale = result.current;
    if (stale.state !== 'choose') return;

    rerender({ connector: connectorB, saveChoice: saveChoiceB });
    await waitFor(() => expect(storeSettingsB).toHaveBeenCalledTimes(1));
    const beforeStale = result.current;

    act(() => stale.choose({ country: 'de' }));

    expect(saveChoiceB).not.toHaveBeenCalled();
    expect(storeSettingsB).toHaveBeenCalledTimes(1); // the stale choose triggered no extra resolve
    expect(result.current).toEqual(beforeStale);
  });
});
