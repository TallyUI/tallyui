import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { IceServer } from '@tallyui/core';
import type { SignalPort } from './webrtc';
import {
  COLLECT_POLL_MS, OPEN_SIGNAL_POLL_MS, DISPLAY_SIGNAL_POLL_MS, SNAPSHOT_POLL_MS, createDisplayClient, type DisplayClient,
  type DisplayClientPhase,
} from './display-client';
import { createDisplayLink } from './display-link';
import { initialDisplayState } from './display-state';
import { FakeDisplaySignalling } from './fake-display-signalling.test-helper';
import { line, receiptWith } from './fixture.test-helper';
import { displayCart, makeEnvelope, type DisplayConfig, type DisplayEnvelope } from './protocol';
import { RENEW_MAX_MS, RENEW_MIN_MS, RENEW_RETRY_MS } from './renew-schedule';
import { DISPLAY_TEMPLATE, HELLO_RETRY_MS } from './use-customer-display';
import { FakeNetwork } from './webrtc/fake-peer.test-helper';
import { createTillPeerLink } from './webrtc/peer-link';

const context = { baseUrl: 'https://store.test' };
const config: DisplayConfig = {
  contract: '1.0', display: { id: 'd1', name: 'Counter' },
  store: { id: 's1', name: 'Corner Shop', currency: 'USD', locale: 'en-US' },
  presentation_hints: {}, i18n: {}, idle: { afterCompleteMs: 8000 },
};
const tea = receiptWith([line('Tea')]);
tea.header.customer = 'Ada Lovelace';
const teaCart = makeEnvelope('cart.updated', displayCart(tea));
const coffeeCart = makeEnvelope('cart.updated', displayCart(receiptWith([line('Coffee')])));
const idle = makeEnvelope('display.idle', { reason: 'no_cart' });
const body = (seq: number, event: DisplayEnvelope, cfg: unknown = config) => ({ v: 1, seq, config: cfg, event });
const advance = (ms: number) => vi.advanceTimersByTimeAsync(ms);

function memoryTokens(initial: string | null) {
  let value = initial;
  return {
    load: vi.fn(async () => value),
    save: vi.fn(async (next: string) => void (value = next)),
    clear: vi.fn(async () => void (value = null)),
  };
}

function setup({ token = 'tok-1', snapshot = false, iceServers = [], onError, fake = new FakeDisplaySignalling() }: {
  token?: string | null; snapshot?: boolean; iceServers?: IceServer[]; onError?: (error: unknown) => void; fake?: FakeDisplaySignalling;
} = {}) {
  const network = new FakeNetwork();
  const tokens = memoryTokens(token);
  const errors: unknown[] = [];
  const phases: DisplayClientPhase[] = [];
  const client = createDisplayClient({
    signalling: fake, context, tokens, advertisement: { iceServers, snapshot }, createPeer: network.createPeer,
    onError: onError ?? ((error) => errors.push(error)),
  });
  client.onChange(() => phases.push(client.phase));
  return { fake, network, tokens, errors, phases, client };
}
type Setup = ReturnType<typeof setup>;

function paired(client: DisplayClient) {
  const { phase } = client;
  if (phase.phase !== 'paired') throw new Error(`expected paired, got ${phase.phase}`);
  return phase;
}

/** A till peer link through the fake. With `answer`, U4's display link answers each hello with the config. */
function till(s: Setup, { answer = true, signal = s.fake.tillPort as SignalPort } = {}) {
  const link = createTillPeerLink({ signal, iceServers: [], createPeer: s.network.createPeer });
  const heard: DisplayEnvelope[] = [];
  link.onMessage((envelope) => heard.push(envelope));
  return { link, heard, display: answer ? createDisplayLink(link, { config }) : null };
}

/** A paired client with an open link: the next inbox poll is then exactly `OPEN_SIGNAL_POLL_MS` away. */
async function linkedUp(options: { snapshot?: boolean; answer?: boolean } = {}) {
  const s = setup(options);
  await advance(0);
  const t = till(s, options);
  await advance(DISPLAY_SIGNAL_POLL_MS);
  await advance(DISPLAY_SIGNAL_POLL_MS);
  expect(paired(s.client).link).toBe('open');
  return { ...s, t };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('token renewal (ADR-096 item 7)', () => {
  const minute = 60_000;
  const saveRetry = 10_000; // TallyUI's save retry interval.
  const renewCalls = (fake: FakeDisplaySignalling) => fake.calls.filter(({ method }) => method === 'renew');
  const inbox = (fake: FakeDisplaySignalling) => fake.calls.filter(({ method }) => method === 'displayReceiveSignals');
  const answer = (token: string) => ({ token, expiresAt: new Date(Date.now() + 30 * minute).toISOString() });

  it('does not read renew from a connector without it', async () => {
    const fake = new FakeDisplaySignalling();
    expect('renew' in fake).toBe(false);
    const readRenew = vi.fn();
    const { client } = setup({ fake: new Proxy(fake, { get(target, key, receiver) {
      if (key === 'renew') readRenew();
      return Reflect.get(target, key, receiver);
    } }) });
    await advance(11 * minute);
    expect(readRenew).not.toHaveBeenCalled();
    expect(renewCalls(fake)).toEqual([]);
    expect(new Set(inbox(fake).map(({ args }) => args[0]))).toEqual(new Set(['tok-1']));
    expect(paired(client).online).toBe(true);
    client.close();
  });

  it('waits ten minutes on startup and uses only the saved successor thereafter', async () => {
    const { fake, tokens, client } = setup({ snapshot: true });
    fake.enableRenew();
    await advance(RENEW_MIN_MS - 1);
    expect(renewCalls(fake)).toEqual([]);
    await advance(1);
    expect(renewCalls(fake).map(({ args }) => args)).toEqual([['tok-1']]);
    expect(tokens.save).toHaveBeenCalledWith('tok-2');
    const adopted = fake.calls.length;
    await advance(SNAPSHOT_POLL_MS);
    const later = fake.calls.slice(adopted);
    expect(later.map(({ method }) => method)).toEqual(expect.arrayContaining(['displayReceiveSignals', 'readSnapshot']));
    expect(new Set(later.map(({ args }) => args[0]))).toEqual(new Set(['tok-2']));
    client.close();
  });

  it('renews immediately after collecting and saving a token', async () => {
    const { fake, tokens, client } = setup({ token: null });
    fake.enableRenew();
    fake.collects.push({ status: 'paired', token: 'tok-9', displayId: 'd1' });
    await client.claim('123456', 'Counter');
    await advance(COLLECT_POLL_MS);
    expect(renewCalls(fake).map(({ args }) => args)).toEqual([['tok-9']]);
    expect(tokens.save.mock.calls).toEqual([['tok-9'], ['tok-2']]);
    expect(await tokens.load()).toBe('tok-2');
    client.close();
  });

  it('renews the adopted token halfway to its expiry', async () => {
    const { fake, client } = setup({ token: null });
    fake.enableRenew();
    fake.collects.push({ status: 'paired', token: 'tok-1', displayId: 'd1' });
    await client.claim('123456', 'Counter');
    fake.renews.push({ token: 'tok-2', expiresAt: new Date(Date.now() + COLLECT_POLL_MS + 30 * minute).toISOString() });
    await advance(COLLECT_POLL_MS + 15 * minute - 1);
    expect(fake.count('renew')).toBe(1);
    await advance(1);
    expect(renewCalls(fake).map(({ args }) => args)).toEqual([['tok-1'], ['tok-2']]);
    client.close();
  });

  it('retries an unanswered renew and drops the earlier answer', async () => {
    const { fake, tokens, client } = setup();
    fake.enableRenew();
    const first = fake.hold('renew');
    await advance(RENEW_MIN_MS);
    const second = fake.hold('renew');
    await advance(RENEW_RETRY_MS);
    expect(renewCalls(fake).map(({ args }) => args)).toEqual([['tok-1'], ['tok-1']]);
    second.resolve(answer('tok-3'));
    await advance(0);
    first.resolve(answer('tok-2'));
    await advance(DISPLAY_SIGNAL_POLL_MS);
    expect(tokens.save.mock.calls).toEqual([['tok-3']]);
    expect(await tokens.load()).toBe('tok-3');
    expect(inbox(fake).at(-1)?.args).toEqual(['tok-3']);
    expect(paired(client).online).toBe(true);
    client.close();
  });

  it('marks a network refusal offline and retries forty seconds after sending', async () => {
    const { fake, client } = setup();
    fake.enableRenew();
    const inboxCall = fake.hold('displayReceiveSignals');
    const renew = fake.hold('renew');
    await advance(RENEW_MIN_MS + minute / 2);
    renew.reject('network');
    await advance(RENEW_RETRY_MS - minute / 2 - 1);
    expect(paired(client).online).toBe(false);
    expect(fake.count('renew')).toBe(1);
    await advance(1);
    expect(fake.count('renew')).toBe(2);
    expect(paired(client).online).toBe(true);
    client.close();
    inboxCall.resolve();
  });

  it('uses the successor from memory and retries a failed save until it succeeds', async () => {
    const { fake, tokens, client, errors } = setup();
    fake.enableRenew();
    const error = new Error('save failed');
    tokens.save.mockRejectedValueOnce(error);
    await advance(RENEW_MIN_MS + DISPLAY_SIGNAL_POLL_MS);
    expect(errors).toEqual([error]);
    expect(inbox(fake).at(-1)?.args).toEqual(['tok-2']);
    await advance(saveRetry - DISPLAY_SIGNAL_POLL_MS - 1);
    expect(tokens.save.mock.calls).toEqual([['tok-2']]);
    await advance(1);
    expect(await tokens.load()).toBe('tok-2');
    await advance(saveRetry);
    expect(tokens.save.mock.calls).toEqual([['tok-2'], ['tok-2']]);
    client.close();
  });

  it('ignores an inbox refusal for the token it no longer holds', async () => {
    const { fake, tokens, client, errors } = setup();
    fake.enableRenew();
    const pending = fake.hold('displayReceiveSignals');
    await advance(RENEW_MIN_MS);
    expect(inbox(fake).map(({ args }) => args)).toEqual([['tok-1']]);
    expect(await tokens.load()).toBe('tok-2');
    pending.reject('token_refused');
    await advance(0);
    expect(paired(client).online).toBe(true);
    expect(tokens.clear).not.toHaveBeenCalled();
    expect(errors).toEqual([]);
    client.close();
  });

  it('forgets the display when renewal of its current token is refused', async () => {
    const { fake, tokens, client } = setup();
    fake.enableRenew();
    fake.renews.push('token_refused');
    await advance(RENEW_MIN_MS);
    expect(client.phase).toEqual({ phase: 'enter-code', error: 'forgotten' });
    expect(tokens.clear).toHaveBeenCalledTimes(1);
  });

  it('cancels the scheduled start renew on close', async () => {
    const { fake, client } = setup();
    fake.enableRenew();
    await advance(0);
    client.close();
    await advance(11 * minute);
    expect(fake.count('renew')).toBe(0);
  });

  it('does not save a renew answer received after close', async () => {
    const { fake, tokens, client } = setup();
    fake.enableRenew();
    const pending = fake.hold('renew');
    await advance(RENEW_MIN_MS);
    expect(fake.count('renew')).toBe(1);
    client.close();
    pending.resolve(answer('tok-2'));
    await advance(0);
    expect(tokens.save).not.toHaveBeenCalled();
  });

  it('presents the old token until the renewed one is saved', async () => {
    const { fake, tokens, client } = setup();
    fake.enableRenew();
    let resolve!: () => void;
    tokens.save.mockImplementationOnce(() => new Promise((done) => { resolve = () => done(undefined); }));

    await advance(RENEW_MIN_MS);
    await advance(3 * DISPLAY_SIGNAL_POLL_MS);
    expect(tokens.save).toHaveBeenCalledWith('tok-2');
    const renewIndex = fake.calls.findIndex(({ method }) => method === 'renew');
    const polls = fake.calls.slice(renewIndex).filter(({ method }) => method === 'displayReceiveSignals');
    expect(new Set(polls.map(({ args }) => args[0]))).toEqual(new Set(['tok-1']));

    resolve();
    await advance(DISPLAY_SIGNAL_POLL_MS);
    expect(inbox(fake).at(-1)?.args[0]).toBe('tok-2');
    client.close();
  });

  it('adopts the renewed token from memory when its save does not settle in 30 s', async () => {
    const { fake, tokens, client, errors } = setup();
    fake.enableRenew();
    tokens.save.mockImplementationOnce(() => new Promise(() => {}));
    await advance(RENEW_MIN_MS);
    await advance(30_000 + 2 * DISPLAY_SIGNAL_POLL_MS);
    expect(inbox(fake).at(-1)?.args).toEqual(['tok-2']);
    expect(errors).toEqual([new Error('display token save timed out')]);
    expect(tokens.save.mock.calls).toEqual([['tok-2']]);
    await advance(saveRetry);
    expect(tokens.save.mock.calls).toEqual([['tok-2'], ['tok-2']]);
    client.close();
  });

  it('retries an uncoded renew error like a lost answer', async () => {
    const { fake, tokens, client, errors, phases } = setup();
    fake.enableRenew();
    const first = fake.hold('renew');
    const error = new Error('boom');
    await advance(RENEW_MIN_MS);
    first.resolve(Promise.reject(error));
    await advance(RENEW_RETRY_MS);
    expect(errors).toEqual([error]);
    expect(renewCalls(fake).map(({ args }) => args)).toEqual([['tok-1'], ['tok-1']]);
    expect(tokens.save).toHaveBeenCalledWith('tok-2');
    expect(paired(client).online).toBe(true);
    expect(phases.some((phase) => phase.phase === 'paired' && !phase.online)).toBe(false);
    client.close();
  });

  it('waits a day after a coded refusal', async () => {
    const { fake, client } = setup();
    fake.enableRenew();
    const pending = fake.hold('displayReceiveSignals');
    fake.renews.push('forbidden');
    await advance(RENEW_MIN_MS + RENEW_MAX_MS - 1000);
    expect(fake.count('renew')).toBe(1);
    await advance(1000);
    expect(fake.count('renew')).toBe(2);
    client.close();
    pending.resolve();
  });

  it('stops the old save retries once a later renew is saved', async () => {
    const { fake, tokens, client } = setup();
    fake.enableRenew();
    const pending = fake.hold('displayReceiveSignals');
    const save = tokens.save.getMockImplementation()!;
    tokens.save.mockImplementation((token) => token === 'tok-2' ? Promise.reject(new Error('save failed')) : save(token));
    await advance(RENEW_MIN_MS + 15_000);
    expect(tokens.save.mock.calls).toEqual([['tok-2'], ['tok-2']]);
    await advance(RENEW_MAX_MS - 15_000 - 1);
    const beforeRenew = tokens.save.mock.calls.length;
    await advance(1);
    expect(await tokens.load()).toBe('tok-3');
    await advance(minute);
    expect(tokens.save.mock.calls.slice(beforeRenew)).toEqual([['tok-3']]);
    client.close();
    pending.resolve();
  });
});

describe('createDisplayClient: pairing', () => {
  it('starts at enter-code with no token, and paired with one', async () => {
    const fresh = setup({ token: null });
    expect(fresh.client.phase).toEqual({ phase: 'starting' });
    await advance(0);
    expect(fresh.client.phase).toEqual({ phase: 'enter-code' });
    const known = setup();
    await advance(0);
    expect(known.client.phase).toEqual({ phase: 'paired', link: 'none', source: 'none', online: true });
    expect(known.fake.calls[0]).toEqual({ method: 'displayReceiveSignals', args: ['tok-1'] });
    fresh.client.close();
    known.client.close();
  });

  it('claims, waits with the check code, then saves the token and pairs; a claim passes the stored token', async () => {
    const s = setup({ token: null });
    await advance(0);
    const claimed = s.client.claim('123456', 'Counter');
    expect(s.client.phase).toEqual({ phase: 'claiming' });
    await claimed;
    expect(s.client.phase).toEqual({ phase: 'waiting', checkCode: '4321' });
    expect(s.fake.calls[0]).toEqual({ method: 'claim', args: [{ code: '123456', displayName: 'Counter' }] });
    await s.client.claim('999999', 'Other');
    expect(s.fake.count('claim')).toBe(1);
    s.fake.checkCode = '8765';
    await advance(COLLECT_POLL_MS);
    expect(s.client.phase).toEqual({ phase: 'waiting', checkCode: '8765' });
    expect(s.fake.calls[1]).toEqual({ method: 'collect', args: ['secret-1'] });
    s.fake.collects.push({ status: 'paired', displayId: 'd1', token: 'tok-2' });
    await advance(COLLECT_POLL_MS);
    expect(s.tokens.save).toHaveBeenCalledWith('tok-2');
    expect(paired(s.client).link).toBe('none');
    await s.client.claim('654321', 'Counter');
    expect(s.fake.calls.filter((call) => call.method === 'claim').at(-1)?.args)
      .toEqual([{ code: '654321', displayName: 'Counter', token: 'tok-2' }]);
    s.client.close();
  });

  it('keeps waiting through a network refusal from collect, then pairs', async () => {
    const s = setup({ token: null });
    await advance(0);
    await s.client.claim('123456', 'Counter');
    s.fake.collects.push('network', { status: 'paired', displayId: 'd1', token: 'tok-2' });
    await advance(COLLECT_POLL_MS);
    expect(s.fake.count('collect')).toBe(1);
    expect(s.client.phase).toEqual({ phase: 'waiting', checkCode: '4321' });
    await advance(COLLECT_POLL_MS);
    expect(s.tokens.save).toHaveBeenCalledWith('tok-2');
    expect(paired(s.client).link).toBe('none');
    expect(s.phases.map((phase) => phase.phase)).toEqual(['enter-code', 'claiming', 'waiting', 'paired']);
    s.client.close();
  });

  it('gives each refusal its error, and cancel goes back with none', async () => {
    const s = setup({ token: null });
    await advance(0);
    s.fake.refuse('claim', 'claim_refused');
    await s.client.claim('111111', 'Counter');
    expect(s.client.phase).toEqual({ phase: 'enter-code', error: 'claim_refused' });
    s.fake.refuse('claim', 'network');
    await s.client.claim('111111', 'Counter');
    expect(s.client.phase).toEqual({ phase: 'enter-code', error: 'network' });
    s.fake.refuse('claim', 'server');
    await s.client.claim('111111', 'Counter');
    expect(s.client.phase).toEqual({ phase: 'enter-code', error: 'server' });
    await s.client.claim('111111', 'Counter');
    s.fake.collects.push('collect_refused');
    await advance(COLLECT_POLL_MS);
    expect(s.client.phase).toEqual({ phase: 'enter-code', error: 'collect_refused' });
    await s.client.claim('111111', 'Counter');
    s.client.cancel();
    expect(s.client.phase).toEqual({ phase: 'enter-code' });
    await advance(COLLECT_POLL_MS * 3);
    expect(s.fake.count('collect')).toBe(1);
    expect(s.errors).toEqual([]);
    s.client.close();
  });
});

describe('createDisplayClient: the peer link', () => {
  it('answers an offer, says hello until the matching config, and ignores what comes before it', async () => {
    const s = await linkedUp({ answer: false });
    const hellos = () => s.t.heard.filter((envelope) => envelope.action === 'display.hello');
    expect(hellos()[0].payload).toEqual({ template: DISPLAY_TEMPLATE });
    expect(s.fake.tillHeard.map((message) => message.type)).toContain('answer');
    s.t.link.send(teaCart);
    s.t.link.send(makeEnvelope('display.config', config, 'someone-else'));
    await advance(HELLO_RETRY_MS);
    expect(s.client.state).toBe(initialDisplayState);
    expect(paired(s.client).source).toBe('none');
    const sent = hellos().length;
    expect(sent).toBeGreaterThan(1);
    expect(new Set(hellos().map((hello) => hello.id)).size).toBe(1);
    s.t.link.send(makeEnvelope('display.config', config, hellos()[0].id));
    s.t.link.send(teaCart);
    await advance(HELLO_RETRY_MS * 2);
    expect(s.client.state).toEqual({ config, view: { screen: 'cart', cart: teaCart.payload } });
    expect(paired(s.client).source).toBe('peer');
    expect(hellos()).toHaveLength(sent);
    s.client.close();
  });

  it("gives the display's peer the till's candidates from the inbox", async () => {
    const s = await linkedUp();
    // The till's peer is the network's first, so its two host candidates are `candidate:1-1` and `candidate:1-2`.
    const tillCandidates = [1, 2].map((n) => ({ candidate: `candidate:1-${n}`, sdpMid: '0' }));
    expect(s.fake.displayInbox).toEqual([]);
    expect(s.network.peers[1].added).toEqual(tillCandidates);
    s.client.close();
  });

  it('replaces the link when a second offer arrives', async () => {
    const s = await linkedUp();
    const t2 = till(s);
    await advance(OPEN_SIGNAL_POLL_MS);
    await advance(DISPLAY_SIGNAL_POLL_MS);
    expect(s.network.peers).toHaveLength(4);
    expect(s.network.peers[1].connectionState).toBe('closed');
    expect(s.t.link.state).toBe('closed');
    expect(paired(s.client).link).toBe('open');
    t2.display?.showCart(tea);
    await advance(10);
    expect(s.client.state.view).toEqual({ screen: 'cart', cart: teaCart.payload });
    s.client.close();
  });

  it('goes to closed, then none, when the link closes', async () => {
    const s = await linkedUp();
    s.t.link.close();
    await advance(10);
    const links = s.phases.map((phase) => (phase.phase === 'paired' ? phase.link : null));
    expect(links.slice(-2)).toEqual(['closed', 'none']);
    s.client.close();
  });

  it('keeps an open link when a poll fails with network, and is online again after the next success', async () => {
    const s = await linkedUp();
    s.fake.refuse('displayReceiveSignals', 'network');
    await advance(OPEN_SIGNAL_POLL_MS);
    expect(paired(s.client)).toMatchObject({ link: 'open', online: false });
    s.t.display?.showCart(tea);
    await advance(10);
    expect(s.client.state.view).toEqual({ screen: 'cart', cart: teaCart.payload });
    await advance(OPEN_SIGNAL_POLL_MS);
    expect(paired(s.client)).toMatchObject({ link: 'open', online: true });
    s.client.close();
  });
});

describe('createDisplayClient: the snapshot fallback', () => {
  it('applies a snapshot while the link is connecting, and the same body twice changes nothing', async () => {
    const s = setup({ snapshot: true });
    await advance(0);
    // A till that never hears the answer, so the display's link stays connecting.
    till(s, { answer: false, signal: { send: (message) => void s.fake.displayInbox.push(message), onSignal: () => () => {} } });
    await advance(DISPLAY_SIGNAL_POLL_MS);
    expect(paired(s.client).link).toBe('connecting');
    s.fake.snapshot = body(1, teaCart);
    await advance(SNAPSHOT_POLL_MS);
    expect(s.client.state).toEqual({ config, view: { screen: 'cart', cart: teaCart.payload } });
    expect(paired(s.client)).toMatchObject({ link: 'connecting', source: 'snapshot' });
    const before = s.client.state;
    await advance(SNAPSHOT_POLL_MS);
    expect(s.client.state).toBe(before);
    s.client.close();
  });

  it('does not read the snapshot while the link is open', async () => {
    const s = await linkedUp({ snapshot: true });
    const reads = s.fake.count('readSnapshot');
    s.fake.snapshot = body(9, coffeeCart);
    await advance(SNAPSHOT_POLL_MS * 5);
    expect(s.fake.count('readSnapshot')).toBe(reads);
    expect(s.client.state.view.screen).toBe('idle');
    s.client.close();
  });

  it('ignores a lower seq and a malformed body', async () => {
    const s = setup({ snapshot: true });
    s.fake.snapshot = body(2, teaCart);
    await advance(0);
    s.fake.snapshot = body(1, coffeeCart);
    await advance(SNAPSHOT_POLL_MS);
    expect(s.client.state.view).toEqual({ screen: 'cart', cart: teaCart.payload });
    expect(s.errors).toEqual([]);
    for (const bad of [{ ...body(3, coffeeCart), v: 2 }, body(3, coffeeCart, { contract: '2.0' }), body(3, makeEnvelope('display.hello', { template: DISPLAY_TEMPLATE })), 'text']) {
      s.fake.snapshot = bad;
      await advance(SNAPSHOT_POLL_MS);
    }
    expect(s.client.state.view).toEqual({ screen: 'cart', cart: teaCart.payload });
    expect(s.errors).toHaveLength(4);
    s.client.close();
  });

  it('keeps polling when the onError handler itself throws', async () => {
    let calls = 0;
    const s = setup({ snapshot: true, onError: () => { calls += 1; throw new Error('handler failed'); } });
    s.fake.snapshot = 'text';
    await advance(0);
    expect(calls).toBe(1);
    s.fake.snapshot = body(2, teaCart);
    await advance(SNAPSHOT_POLL_MS);
    expect(s.client.state.view).toEqual({ screen: 'cart', cart: teaCart.payload });
    s.client.close();
  });

  it('never reads when the advertisement has no snapshot', async () => {
    const s = setup();
    s.fake.snapshot = body(1, teaCart);
    await advance(SNAPSHOT_POLL_MS * 5);
    expect(s.fake.count('readSnapshot')).toBe(0);
    expect(s.client.state).toBe(initialDisplayState);
    s.client.close();
  });

  it('clears the cart and the customer when a snapshot says idle', async () => {
    const s = setup({ snapshot: true });
    s.fake.snapshot = body(1, teaCart);
    await advance(0);
    expect(JSON.stringify(s.client.state)).toContain('Ada Lovelace');
    s.fake.snapshot = body(1, idle);
    await advance(SNAPSHOT_POLL_MS);
    expect(s.client.state).toEqual({ config, view: { screen: 'idle', reason: 'no_cart' } });
    expect(JSON.stringify(s.client.state)).not.toMatch(/Ada Lovelace|Tea/);
    s.client.close();
  });
});

describe('createDisplayClient: forgotten and closed', () => {
  const expectForgotten = (s: Setup) => {
    expect(s.tokens.clear).toHaveBeenCalledTimes(1);
    expect(s.client.state).toBe(initialDisplayState);
    expect(s.client.phase).toEqual({ phase: 'enter-code', error: 'forgotten' });
  };

  it('forgets on a refused token from the inbox poll: the link closes and every timer stops', async () => {
    const s = await linkedUp();
    s.t.display?.showCart(tea);
    await advance(10);
    expect(s.client.state.view.screen).toBe('cart');
    s.fake.token = null;
    await advance(OPEN_SIGNAL_POLL_MS);
    expectForgotten(s);
    expect(s.network.peers[1].connectionState).toBe('closed');
    const calls = s.fake.calls.length;
    await advance(60_000);
    expect(s.fake.calls).toHaveLength(calls);
  });

  it('forgets on a refused token from readSnapshot', async () => {
    const s = setup({ snapshot: true });
    s.fake.snapshot = body(1, teaCart);
    await advance(0);
    expect(s.client.state.view.screen).toBe('cart');
    s.fake.refuse('readSnapshot', 'token_refused');
    await advance(SNAPSHOT_POLL_MS);
    expectForgotten(s);
    const calls = s.fake.calls.length;
    await advance(60_000);
    expect(s.fake.calls).toHaveLength(calls);
  });

  it('calls nothing after close, even with a claim in flight', async () => {
    const s = await linkedUp({ snapshot: true });
    const heard = vi.fn();
    s.client.onChange(heard);
    s.client.close();
    const calls = s.fake.calls.length;
    await advance(60_000);
    await s.client.claim('123456', 'Counter');
    s.client.cancel();
    expect(s.fake.calls).toHaveLength(calls);
    expect(heard).not.toHaveBeenCalled();
    const pending = setup({ token: null });
    await advance(0);
    const claimed = pending.client.claim('123456', 'Counter');
    pending.client.close();
    await claimed;
    await advance(COLLECT_POLL_MS * 3);
    expect(pending.fake.count('collect')).toBe(0);
    expect(pending.client.phase).toEqual({ phase: 'claiming' });
  });
});

describe("createDisplayClient: the store's advertisement, read with the token (#1579)", () => {
  const store = { iceServers: [{ urls: 'turn:t.example' }], snapshot: false };
  const fallback = [{ urls: 'stun:fallback.example' }];
  const withRead = () => {
    const fake = new FakeDisplaySignalling();
    fake.enableReadAdvertisement(store);
    return fake;
  };
  /** The till offers, and the display's peer (the network's second) answers it on the next inbox poll. */
  const displayPeer = async (s: Setup) => {
    till(s);
    await advance(DISPLAY_SIGNAL_POLL_MS);
    expect(s.network.peers).toHaveLength(2);
    return s.network.peers[1];
  };
  // Mirrors the source's (unexported) ADVERTISEMENT_READ_TIMEOUT_MS in display-client.ts.
  const ADVERTISEMENT_READ_TIMEOUT_MS = 10_000;
  const late = { iceServers: [{ urls: 'turn:late.example' }], snapshot: false };
  /** A paired client whose held read has just timed out: the polls run on the fallback. */
  const timedOut = async () => {
    const fake = withRead();
    const read = fake.hold('readAdvertisement');
    const s = setup({ fake, snapshot: true, iceServers: fallback });
    await advance(ADVERTISEMENT_READ_TIMEOUT_MS - 1);
    expect(s.fake.count('displayReceiveSignals')).toBe(0);
    expect(s.fake.count('readSnapshot')).toBe(0);
    await advance(1);
    expect(s.fake.count('displayReceiveSignals')).toBe(1);
    expect(s.fake.count('readSnapshot')).toBe(1);
    return { ...s, read };
  };

  it("opens the peer with the store's ICE servers and follows its snapshot flag", async () => {
    const s = setup({ fake: withRead(), snapshot: true, iceServers: fallback });
    await advance(0);
    expect(s.fake.calls[0]).toEqual({ method: 'readAdvertisement', args: ['tok-1'] });
    expect((await displayPeer(s)).config.iceServers).toEqual(store.iceServers);
    await advance(SNAPSHOT_POLL_MS * 3);
    expect(s.fake.count('readSnapshot')).toBe(0);
    s.client.close();
  });

  it('falls back to its own advertisement when the read fails with network, and still pairs', async () => {
    const fake = withRead();
    fake.refuse('readAdvertisement', 'network');
    const s = setup({ fake, snapshot: true, iceServers: fallback });
    await advance(0);
    expect(paired(s.client).online).toBe(true);
    expect(s.fake.count('readSnapshot')).toBe(1);
    expect((await displayPeer(s)).config.iceServers).toEqual(fallback);
    expect(s.errors).toEqual([]);
    s.client.close();
  });

  it('reports an uncoded read error and falls back', async () => {
    const fake = new FakeDisplaySignalling();
    const error = new Error('boom');
    fake.readAdvertisement = async () => { throw error; };
    const s = setup({ fake, iceServers: fallback });
    await advance(0);
    expect(s.errors).toEqual([error]);
    expect((await displayPeer(s)).config.iceServers).toEqual(fallback);
    s.client.close();
  });

  it('forgets the display on a refused token and starts no poll', async () => {
    const fake = withRead();
    fake.refuse('readAdvertisement', 'token_refused');
    const s = setup({ fake, snapshot: true });
    await advance(60_000);
    expect(s.client.phase).toEqual({ phase: 'enter-code', error: 'forgotten' });
    expect(s.tokens.clear).toHaveBeenCalledTimes(1);
    expect(await s.tokens.load()).toBeNull();
    expect(s.fake.count('displayReceiveSignals')).toBe(0);
    expect(s.fake.count('readSnapshot')).toBe(0);
  });

  it('without readAdvertisement, opens the peer with its own ICE servers', async () => {
    const s = setup({ iceServers: fallback });
    expect('readAdvertisement' in s.fake).toBe(false);
    await advance(0);
    expect((await displayPeer(s)).config.iceServers).toEqual(fallback);
    s.client.close();
  });

  it('reads with the collected token before the first inbox poll', async () => {
    const s = setup({ fake: withRead(), token: null });
    await advance(0);
    await s.client.claim('123456', 'Counter');
    const read = s.fake.hold('readAdvertisement');
    s.fake.collects.push({ status: 'paired', displayId: 'd1', token: 'tok-9' });
    await advance(COLLECT_POLL_MS);
    expect(paired(s.client).link).toBe('none');
    expect(s.fake.calls.filter(({ method }) => method === 'readAdvertisement')).toEqual([{ method: 'readAdvertisement', args: ['tok-9'] }]);
    await advance(DISPLAY_SIGNAL_POLL_MS * 3);
    expect(s.fake.count('displayReceiveSignals')).toBe(0);
    read.resolve(store);
    await advance(0);
    expect(s.fake.calls.at(-1)).toEqual({ method: 'displayReceiveSignals', args: ['tok-9'] });
    s.client.close();
  });

  it("drops the last session's store ICE servers when a later session's read fails with network", async () => {
    const first = { iceServers: [{ urls: 'turn:first.example' }], snapshot: false };
    const fake = new FakeDisplaySignalling();
    fake.enableReadAdvertisement(first);
    const s = setup({ fake, iceServers: fallback });
    await advance(0);
    expect((await displayPeer(s)).config.iceServers).toEqual(first.iceServers);
    s.fake.token = null;
    await advance(OPEN_SIGNAL_POLL_MS);
    expect(s.client.phase).toEqual({ phase: 'enter-code', error: 'forgotten' });
    await s.client.claim('123456', 'Counter');
    s.fake.refuse('readAdvertisement', 'network');
    s.fake.collects.push({ status: 'paired', displayId: 'd1', token: 'tok-2' });
    await advance(COLLECT_POLL_MS);
    expect(s.fake.calls.filter(({ method }) => method === 'readAdvertisement').map(({ args }) => args))
      .toEqual([['tok-1'], ['tok-2']]);
    expect(paired(s.client).online).toBe(true);
    const peers = s.network.peers.length;
    till(s);
    await advance(DISPLAY_SIGNAL_POLL_MS);
    expect(s.network.peers).toHaveLength(peers + 2);
    expect(s.network.peers[peers + 1].config.iceServers).toEqual(fallback);
    expect(s.errors).toEqual([]);
    s.client.close();
  });

  it('starts no poll when closed while the read is pending', async () => {
    const fake = withRead();
    const read = fake.hold('readAdvertisement');
    const s = setup({ fake, snapshot: true });
    await advance(0);
    s.client.close();
    expect(vi.getTimerCount()).toBe(0);
    await advance(ADVERTISEMENT_READ_TIMEOUT_MS);
    read.resolve(store);
    await advance(60_000);
    expect(s.fake.calls.map(({ method }) => method)).toEqual(['readAdvertisement']);
  });

  it('starts the polls on its own advertisement when the read does not settle in time (A8)', async () => {
    const s = await timedOut();
    expect((await displayPeer(s)).config.iceServers).toEqual(fallback);
    s.client.close();
  });

  it("keeps one poll loop when the read answers after the timeout, and opens later links with the store's ICE servers (A9)", async () => {
    const s = await timedOut();
    const inbox = s.fake.count('displayReceiveSignals');
    const snapshots = s.fake.count('readSnapshot');
    s.read.resolve(late);
    await advance(DISPLAY_SIGNAL_POLL_MS);
    expect(s.fake.count('displayReceiveSignals')).toBe(inbox + 1);
    expect(s.fake.count('readSnapshot')).toBe(snapshots);
    expect((await displayPeer(s)).config.iceServers).toEqual(late.iceServers);
    s.client.close();
  });

  it('keeps one poll loop when the read answers in time and the timeout passes (A10)', async () => {
    const s = setup({ fake: withRead(), iceServers: fallback });
    await advance(0);
    expect(s.fake.count('displayReceiveSignals')).toBe(1);
    await advance(ADVERTISEMENT_READ_TIMEOUT_MS);
    const inbox = s.fake.count('displayReceiveSignals');
    await advance(DISPLAY_SIGNAL_POLL_MS);
    expect(s.fake.count('displayReceiveSignals')).toBe(inbox + 1);
    expect((await displayPeer(s)).config.iceServers).toEqual(store.iceServers);
    s.client.close();
  });

  it("ignores session 1's pending read once session 2 has started (A11)", async () => {
    const fake = withRead();
    const first = fake.hold('readAdvertisement');
    const s = setup({ fake, iceServers: fallback });
    await advance(0);
    expect(s.fake.count('readAdvertisement')).toBe(1);
    await s.client.claim('123456', 'Counter');
    s.fake.token = 'tok-2';
    s.fake.collects.push({ status: 'paired', displayId: 'd1', token: 'tok-2' });
    await advance(COLLECT_POLL_MS);
    expect(s.fake.calls.filter(({ method }) => method === 'readAdvertisement').map(({ args }) => args))
      .toEqual([['tok-1'], ['tok-2']]);
    expect(s.fake.count('displayReceiveSignals')).toBe(1);
    first.resolve(late);
    await advance(DISPLAY_SIGNAL_POLL_MS);
    expect(s.fake.count('displayReceiveSignals')).toBe(2);
    expect(s.fake.count('readSnapshot')).toBe(0);
    expect((await displayPeer(s)).config.iceServers).toEqual(store.iceServers);
    s.client.close();
  });
});
