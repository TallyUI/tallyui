import { describe, expect, it } from 'vitest';
import { ConnectorUnauthorizedError, CustomerServiceError, type FailureClass, type UpdateRequired } from '@tallyui/core';

import {
  createConnectivityTracker, reduceConnectivity, INITIAL_CONNECTIVITY, type ConnectivityEvent, type ConnectivitySnapshot,
} from './connectivity';

const run = (events: ConnectivityEvent[], from: ConnectivitySnapshot = INITIAL_CONNECTIVITY) => events.reduce(reduceConnectivity, from);
const fail = (at: number, failure: FailureClass = 'offline'): ConnectivityEvent => ({ type: 'failure', at, failure });
const till: UpdateRequired = { reason: 'till_update_required', fixedBy: 'till', status: 426 };
const store: UpdateRequired = { reason: 'unsupported_store', fixedBy: 'store', minVersion: '1.9.0' };

describe('reduceConnectivity', () => {
  it('goes online to offline after 30 s of failures, and back online on one success', () => {
    const offline = run([fail(1_000), fail(31_000)]);
    expect(offline).toEqual({ state: 'offline', updateRequired: null, failingSince: 1_000 });
    expect(run([{ type: 'success', at: 32_000 }], offline)).toEqual(INITIAL_CONNECTIVITY);
  });

  it('leaves the state alone inside the confirmation window', () => {
    expect(run([fail(0), fail(10_000), fail(20_000)]).state).toBe('online');
  });

  it('is degraded from 29 s of failure (the window less its tolerance), not before', () => {
    expect(run([fail(0, 'degraded'), fail(28_999, 'degraded')]).state).toBe('online');
    expect(run([fail(0, 'degraded'), fail(29_000, 'degraded')]).state).toBe('degraded');
  });

  it('takes the latest failure class once confirmed', () => {
    expect(run([fail(0, 'degraded'), fail(30_000, 'degraded'), fail(31_000, 'offline')]).state).toBe('offline');
  });

  it('starts a new window after a success', () => {
    expect(run([fail(0), { type: 'success', at: 20_000 }, fail(25_000), fail(40_000)]).state).toBe('online');
  });

  it('latches update-required, holds it across successes, keeps the first, and clears only on reset', () => {
    const latched = run([fail(0, { updateRequired: till }), { type: 'success', at: 1 }, fail(2, { updateRequired: store })]);
    expect(latched).toEqual({ state: 'online', updateRequired: till, failingSince: null });
    expect(run([{ type: 'reset-update-required' }], latched).updateRequired).toBeNull();
  });

  it('treats the refusal as an answer: it ends a failure run', () => {
    expect(run([fail(0), fail(10_000, { updateRequired: till }), fail(30_000)]).state).toBe('online');
  });

  it('is offline at once when the link drops', () => {
    expect(run([fail(0), { type: 'link-down' }])).toEqual({ state: 'offline', updateRequired: null, failingSince: null });
  });

  it('link-up keeps a link-down offline until the store answers', () => {
    const offline = run([{ type: 'link-down' }, { type: 'link-up' }]);
    expect(offline.state).toBe('offline');
    expect(reduceConnectivity(offline, { type: 'success', at: 1 })).toEqual(INITIAL_CONNECTIVITY);
  });

  it('link-up keeps a failure-confirmed offline', () => {
    const offline = run([fail(0), fail(30_000)]);
    expect(reduceConnectivity(offline, { type: 'link-up' })).toBe(offline);
  });

  it('link-up leaves degraded alone; while latched it ends offline at once', () => {
    const degraded = run([fail(0, 'degraded'), fail(30_000, 'degraded')]);
    expect(reduceConnectivity(degraded, { type: 'link-up' })).toBe(degraded);
    const offline = run([fail(0, { updateRequired: till }), { type: 'link-down' }]);
    expect(reduceConnectivity(offline, { type: 'link-up' })).toMatchObject({ state: 'online', updateRequired: till });
  });

  it('any answer from the store ends offline', () => {
    const answer = (at: number, failure: FailureClass): ConnectivityEvent => ({ type: 'failure', at, failure, answered: true });
    const confirmed = run([fail(0), fail(30_000)]);
    const dropped = run([{ type: 'link-down' }]);
    for (const offline of [confirmed, dropped]) {
      expect(run([answer(40_000, null)], offline)).toEqual(INITIAL_CONNECTIVITY);
      expect(run([answer(40_000, 'degraded')], offline).state).toBe('degraded');
      expect(run([answer(40_000, 'offline')], offline).state).toBe('degraded');
      expect(reduceConnectivity(offline, fail(40_000, null))).toBe(offline);
    }
  });

  it('re-anchors the window when the clock goes back', () => {
    expect(run([fail(100_000), fail(50_000), fail(70_000)])).toMatchObject({ state: 'online', failingSince: 50_000 });
  });

  it('returns the same object when nothing changes', () => {
    const offline = run([fail(0), fail(30_000)]);
    expect(reduceConnectivity(offline, fail(40_000, null))).toBe(offline);
    expect(reduceConnectivity(offline, fail(50_000))).toBe(offline);
    expect(reduceConnectivity(INITIAL_CONNECTIVITY, { type: 'success', at: 1 })).toBe(INITIAL_CONNECTIVITY);
    expect(reduceConnectivity(INITIAL_CONNECTIVITY, { type: 'link-up' })).toBe(INITIAL_CONNECTIVITY);
    expect(reduceConnectivity(INITIAL_CONNECTIVITY, { type: 'reset-update-required' })).toBe(INITIAL_CONNECTIVITY);
  });
});

describe('createConnectivityTracker', () => {
  it('linkUp keeps offline and emits linkUp$ once per call while offline', () => {
    const tracker = createConnectivityTracker({ connector: { classifyFailure: () => ({ updateRequired: till }) } });
    const states: ConnectivitySnapshot['state'][] = [];
    let probes = 0;
    tracker.linkUp$.subscribe(() => { probes++; });
    tracker.snapshot$.subscribe(({ state }) => states.push(state));
    tracker.linkUp();
    expect(probes).toBe(0);
    tracker.linkDown();
    tracker.linkUp();
    tracker.linkUp();
    expect(states).toEqual(['online', 'offline']);
    expect(probes).toBe(2);

    tracker.recordFailure(new Error('426'));
    tracker.linkDown();
    tracker.linkUp();
    expect(probes).toBe(2);
    expect(tracker.current().state).toBe('online');
  });

  it('emits only on change and classifies with its connector', () => {
    let at = 0;
    const tracker = createConnectivityTracker({
      now: () => at,
      connector: { classifyFailure: (error) => ((error as { code?: string }).code === 'gate' ? { updateRequired: till } : 'degraded') },
    });
    const seen: ConnectivitySnapshot[] = [];
    tracker.snapshot$.subscribe((snapshot) => seen.push(snapshot));
    tracker.recordSuccess();
    expect(tracker.recordFailure(new Error('x'))).toBe('degraded');
    at = 30_000;
    tracker.recordFailure(new Error('x'));
    expect(tracker.current().state).toBe('degraded');
    expect(tracker.recordFailure({ code: 'gate' })).toEqual({ updateRequired: till });
    tracker.resetUpdateRequired();
    expect(seen.map((s) => [s.state, s.updateRequired?.reason ?? null])).toEqual([
      ['online', null], ['online', null], ['degraded', null], ['online', 'till_update_required'], ['online', null],
    ]);
  });

  it('uses the neutral rule without a connector', () => {
    const tracker = createConnectivityTracker({ now: () => 0 });
    expect(tracker.recordFailure(new CustomerServiceError('network', 'no answer'))).toBe('offline');
    tracker.linkDown();
    expect(tracker.current().state).toBe('offline');
  });

  it('reads a status on the error as an answer: a 401 while offline is online', () => {
    const tracker = createConnectivityTracker({ now: () => 0 });
    tracker.linkDown();
    expect(tracker.recordFailure(new ConnectorUnauthorizedError('sign in', 401))).toBeNull();
    expect(tracker.current()).toEqual(INITIAL_CONNECTIVITY);
  });
});
