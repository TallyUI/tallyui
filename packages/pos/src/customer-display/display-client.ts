import {
  DisplaySignallingError, type DisplayAdvertisement, type DisplaySignalling, type DisplaySignallingContext, type SignalMessage,
} from '@tallyui/core';
import type { DisplayClock } from './display-link';
import { displayReducer, initialDisplayState, type DisplayState } from './display-state';
import { decode, makeEnvelope, type DisplayConfig, type DisplayEnvelope } from './protocol';
import { nextRenewDelay, RENEW_MAX_MS, RENEW_MIN_MS, RENEW_RETRY_MS } from './renew-schedule';
import { systemClock, SALE_ACTIONS, quietly } from './snapshot-fallback';
import { DISPLAY_TEMPLATE, HELLO_RETRY_MS } from './use-customer-display';
import { createDisplayPeerLink, type PeerFactory, type PeerLink, type PeerLinkState } from './webrtc';

/** TallyUI's choice: how often a waiting display asks whether the cashier has confirmed.
 * @deprecated Internal tuning value, not supported API; leaves the public entry at the next major. */
export const COLLECT_POLL_MS = 2000;
/** TallyUI's choice: how often a paired display drains its inbox while no link is open.
 * @deprecated Internal tuning value, not supported API; leaves the public entry at the next major. */
export const DISPLAY_SIGNAL_POLL_MS = 1000;
/** TallyUI's choice: how often it drains its inbox while a link is open, so a re-linking till's offer is still seen.
 * @deprecated Internal tuning value, not supported API; leaves the public entry at the next major. */
export const OPEN_SIGNAL_POLL_MS = 5000;
/** TallyUI's choice: how often it reads the snapshot fallback while no link is open.
 * @deprecated Internal tuning value, not supported API; leaves the public entry at the next major. */
export const SNAPSHOT_POLL_MS = 2000;
/** TallyUI's choice: how long to wait before retrying a failed token save. */
const RENEW_SAVE_RETRY_MS = 10_000;
// A renewed token's save that has not settled by then counts as failed: the token is used from memory (review of #1503).
const RENEW_SAVE_TIMEOUT_MS = 30_000;
// TallyUI's choice: a store advertisement read that has not settled by then is not waited for; the display starts with `advertisement` (review of #2116).
const ADVERTISEMENT_READ_TIMEOUT_MS = 10_000;

/** Where the display keeps its token; U8 binds it to a local collection that is never replicated (ADR-085 d5). */
export interface DisplayTokenStore {
  load(): Promise<string | null>;
  save(token: string): Promise<void>;
  clear(): Promise<void>;
}
export type DisplayClientError = 'claim_refused' | 'collect_refused' | 'forgotten' | 'network' | 'server';
export type DisplayClientPhase =
  | { phase: 'starting' }
  | { phase: 'enter-code'; error?: DisplayClientError }
  | { phase: 'claiming' }
  | { phase: 'waiting'; checkCode: string }
  | { phase: 'paired'; link: PeerLinkState | 'none'; source: 'peer' | 'snapshot' | 'none'; online: boolean };
type Paired = Extract<DisplayClientPhase, { phase: 'paired' }>;
export interface DisplayClientOptions {
  signalling: DisplaySignalling;
  context: DisplaySignallingContext;
  tokens: DisplayTokenStore;
  /**
   * The fallback advertisement: its ICE servers for the peer, and whether to read snapshots. Used when the signalling
   * has no `readAdvertisement`, or when reading the store's advertisement with the token fails.
   */
  advertisement: DisplayAdvertisement;
  createPeer?: PeerFactory;
  clock?: DisplayClock;
  onError?: (error: unknown) => void;
}
export interface DisplayClient {
  readonly phase: DisplayClientPhase;
  /** What the screen shows: the reducer's state, `initialDisplayState` until a config arrives. */
  readonly state: DisplayState;
  /** Called after any change to `phase` or `state`; returns the unsubscribe. */
  onChange(listener: () => void): () => void;
  /** Claims `code` as `displayName`, passing the current token if there is one (so a confirm moves this display). */
  claim(code: string, displayName: string): Promise<void>;
  /** Stops waiting for the confirm, and goes back to `enter-code` with no error. */
  cancel(): void;
  close(): void;
}

const codeOf = (error: unknown) => (error instanceof DisplaySignallingError ? error.code : undefined);

/** U4's snapshot body as two envelopes, or null when any part of it cannot be trusted (ADR-085 d8). */
function parseSnapshot(body: unknown): { seq: number; config: DisplayEnvelope; event: DisplayEnvelope } | null {
  if (typeof body !== 'object' || body === null) return null;
  const { v, seq, config, event } = body as Record<string, unknown>;
  if (v !== 1 || typeof seq !== 'number' || !Number.isFinite(seq)) return null;
  try {
    const configResult = decode(JSON.stringify(makeEnvelope('display.config', config as DisplayConfig, 'snapshot')));
    const eventResult = decode(JSON.stringify(event));
    if (!configResult.ok || configResult.envelope.action !== 'display.config') return null;
    if (!eventResult.ok || !SALE_ACTIONS.has(eventResult.envelope.action)) return null;
    return { seq, config: configResult.envelope, event: eventResult.envelope };
  } catch {
    return null;
  }
}

/**
 * The second-device display's side (ADR-085 d4, d5, d8, d11; #705): pairs through the signalling seam, answers each
 * offer from its till with a peer link, says hello, and shows what the till sends, reading the snapshot fallback while
 * no link is open. A refused token clears the token and the screen, and goes back to the enter-code screen.
 */
export function createDisplayClient(options: DisplayClientOptions): DisplayClient {
  const { signalling, context, tokens, advertisement, createPeer, clock = systemClock, onError } = options;
  const listeners = new Set<() => void>();
  const timers = new Set<unknown>();
  let phase: DisplayClientPhase = { phase: 'starting' };
  let state: DisplayState = initialDisplayState;
  let token: string | null = null;
  let closed = false;
  // Bumped whenever the client leaves a claim or a pairing, so a call that settles afterwards is dropped.
  let epoch = 0;
  let link: { peer: PeerLink; deliver(message: SignalMessage): void } | null = null;
  let inboxTimer: unknown = null;
  let lastSeq = -Infinity;
  let lastSnapshot = '';
  // The paired session's advertisement: the store's when `readAdvertisement` answered, `advertisement` otherwise.
  let effective = advertisement;

  const notify = () => listeners.forEach((listener) => listener());
  const setPhase = (next: DisplayClientPhase) => {
    phase = next;
    notify();
  };
  const patchPaired = (patch: Partial<Paired>) => {
    if (phase.phase !== 'paired') return;
    const next: Paired = { ...phase, ...patch };
    if (next.link !== phase.link || next.source !== phase.source || next.online !== phase.online) setPhase(next);
  };
  const report = (error: unknown) => quietly(() => onError?.(error));
  const live = (session: number) => !closed && session === epoch;
  const after = (ms: number, run: () => void) => {
    const handle = clock.setTimeout(() => {
      timers.delete(handle);
      run();
    }, ms);
    timers.add(handle);
    return handle;
  };
  const linkOpen = () => link?.peer.state === 'open';

  /** Leaves the current claim or pairing: every timer stops, the link closes, and the screen is emptied (d8). */
  const stop = () => {
    epoch += 1;
    timers.forEach((handle) => clock.clearTimeout(handle));
    timers.clear();
    inboxTimer = null;
    const current = link;
    link = null;
    current?.peer.close();
    lastSeq = -Infinity;
    lastSnapshot = '';
    state = initialDisplayState;
  };

  const forget = () => {
    stop();
    token = null;
    tokens.clear().catch(report);
    setPhase({ phase: 'enter-code', error: 'forgotten' });
  };

  /** One token call while paired: a refused token forgets the display; `network` or `server` only marks it offline (d11). */
  async function pairedCall<T>(session: number, presented: string | null, work: (paired: string) => Promise<T>): Promise<{ value: T } | null> {
    if (presented === null) return null;
    try {
      const value = await work(presented);
      if (!live(session)) return null;
      patchPaired({ online: true });
      return { value };
    } catch (error) {
      if (!live(session)) return null;
      const code = codeOf(error);
      if (code === 'token_refused') {
        if (presented === token) forget();
      } else if (code === 'network' || code === 'server') patchPaired({ online: false });
      else report(error);
      return null;
    }
  }

  const openLink = (session: number, offer: SignalMessage) => {
    const previous = link;
    link = null;
    previous?.peer.close();
    let portListener: ((message: SignalMessage) => void) | null = null;
    const peer = createDisplayPeerLink({
      iceServers: effective.iceServers,
      createPeer,
      signal: {
        send: (message) => void pairedCall(session, token, (paired) => signalling.displaySendSignal(context, paired, message)),
        onSignal: (listener) => {
          portListener = listener;
          return () => {
            portListener = null;
          };
        },
      },
    });
    const current = { peer, deliver: (message: SignalMessage) => portListener?.(message) };
    link = current;
    const hello = makeEnvelope('display.hello', { template: DISPLAY_TEMPLATE });
    let configured = false;
    let retry: unknown = null;
    const sayHello = () => {
      if (link !== current || configured) return;
      peer.send(hello);
      retry = after(HELLO_RETRY_MS, sayHello);
    };
    peer.onMessage((envelope) => {
      if (link !== current) return;
      if (!configured) {
        // As useCustomerDisplay: nothing is applied before the config that answers this hello.
        if (envelope.action !== 'display.config' || envelope.id !== hello.id) return;
        configured = true;
        if (retry !== null) clock.clearTimeout(retry);
      }
      state = displayReducer(state, envelope);
      if (phase.phase === 'paired' && phase.source !== 'peer') patchPaired({ source: 'peer' });
      else notify();
    });
    peer.onStateChange((next) => {
      if (link !== current) return;
      patchPaired({ link: next });
      if (next === 'open') sayHello();
      if (next !== 'closed') return;
      link = null;
      patchPaired({ link: 'none' });
      if (inboxTimer !== null) {
        clock.clearTimeout(inboxTimer);
        timers.delete(inboxTimer);
        inboxTimer = after(DISPLAY_SIGNAL_POLL_MS, () => void pollInbox(session));
      }
    });
    patchPaired({ link: peer.state });
    current.deliver(offer);
  };

  async function pollInbox(session: number) {
    inboxTimer = null;
    const result = await pairedCall(session, token, (paired) => signalling.displayReceiveSignals(context, paired));
    if (!live(session)) return;
    for (const message of result?.value ?? []) {
      if (!live(session)) return;
      if (message.type === 'offer') openLink(session, message);
      else if (message.type === 'ice') link?.deliver(message);
    }
    inboxTimer = after(linkOpen() ? OPEN_SIGNAL_POLL_MS : DISPLAY_SIGNAL_POLL_MS, () => void pollInbox(session));
  }

  const applySnapshot = (body: unknown) => {
    if (body === null || linkOpen()) return;
    const parsed = parseSnapshot(body);
    if (!parsed) return report(new Error('display snapshot: malformed body ignored'));
    const key = JSON.stringify(body);
    if (parsed.seq < lastSeq || key === lastSnapshot) return;
    lastSeq = parsed.seq;
    lastSnapshot = key;
    state = displayReducer(displayReducer(state, parsed.config), parsed.event);
    if (phase.phase === 'paired' && phase.source !== 'snapshot') patchPaired({ source: 'snapshot' });
    else notify();
  };

  async function pollSnapshot(session: number) {
    if (!linkOpen()) {
      const result = await pairedCall(session, token, (paired) => signalling.readSnapshot(context, paired));
      if (!live(session)) return;
      if (result) applySnapshot(result.value);
    }
    after(SNAPSHOT_POLL_MS, () => void pollSnapshot(session));
  }

  const startPolls = (session: number) => {
    void pollInbox(session);
    if (effective.snapshot) void pollSnapshot(session);
  };

  /**
   * Reads the store's advertisement with the token, then starts the polls; a refused token has forgotten the display.
   * A read that has not settled after `ADVERTISEMENT_READ_TIMEOUT_MS` is not waited for: the polls start with
   * `advertisement`. The polls start once per session, on whichever comes first, and only while the session is live.
   * A late answer for a live session only gives `effective` the store's ICE servers, for links opened afterwards; the
   * snapshot choice made when the polls started stands.
   */
  async function readAdvertisementThenPoll(session: number, read: NonNullable<DisplaySignalling['readAdvertisement']>) {
    let started = false;
    const start = () => {
      if (started || !live(session)) return;
      started = true;
      startPolls(session);
    };
    const timer = after(ADVERTISEMENT_READ_TIMEOUT_MS, start);
    const result = await pairedCall(session, token, (paired) => read(context, paired));
    if (!live(session)) return;
    if (started) {
      if (result) effective = { ...effective, iceServers: result.value.iceServers };
      return;
    }
    clock.clearTimeout(timer);
    timers.delete(timer);
    if (result) effective = result.value;
    start();
  }

  const startPaired = (paired: string, collected = false) => {
    token = paired;
    const session = epoch;
    effective = advertisement;
    setPhase({ phase: 'paired', link: 'none', source: 'none', online: true });
    const read = signalling.readAdvertisement?.bind(signalling);
    if (read) void readAdvertisementThenPoll(session, read);
    else startPolls(session);
    if (!('renew' in signalling) || !signalling.renew || !live(session)) return;
    const renew = signalling.renew.bind(signalling);
    let latest = 0;
    let saveGeneration = 0;
    const attempt = async () => {
      const presented = token;
      if (presented === null) return;
      const id = ++latest;
      const retry = after(RENEW_RETRY_MS, () => void attempt());
      let next;
      try {
        next = await renew(context, presented);
      } catch (error) {
        if (!live(session) || id !== latest) return;
        const code = codeOf(error);
        if (code === 'network' || code === 'server') return patchPaired({ online: false });
        if (code === 'token_refused') {
          if (presented === token) forget();
          return;
        }
        if (codeOf(error) === undefined) return report(error);
        clock.clearTimeout(retry);
        timers.delete(retry);
        after(RENEW_MAX_MS, () => void attempt());
        return report(error);
      }
      if (!live(session) || id !== latest) return;
      clock.clearTimeout(retry);
      timers.delete(retry);
      patchPaired({ online: true });
      if (!live(session)) return;
      const generation = ++saveGeneration;
      const saveFailed = (error: unknown) => {
        if (!live(session) || generation !== saveGeneration) return;
        after(RENEW_SAVE_RETRY_MS, () => {
          if (token !== null && generation === saveGeneration) void tokens.save(token).catch(saveFailed);
        });
        report(error);
      };
      let failure;
      let saveTimer: unknown;
      const timeout = new Promise<never>((_, reject) => {
        saveTimer = after(RENEW_SAVE_TIMEOUT_MS, () => reject(new Error('display token save timed out')));
      });
      try { await Promise.race([tokens.save(next.token), timeout]); } catch (error) { failure = { error }; }
      clock.clearTimeout(saveTimer);
      timers.delete(saveTimer);
      if (!live(session) || id !== latest) return;
      token = next.token;
      after(nextRenewDelay(next.expiresAt, Date.now()), () => void attempt());
      if (failure) saveFailed(failure.error);
    };
    if (collected) void attempt();
    else after(RENEW_MIN_MS, () => void attempt());
  };

  async function pollCollect(session: number, claimSecret: string) {
    try {
      const result = await signalling.collect(context, claimSecret);
      if (!live(session)) return;
      if (result.status === 'pending') {
        if (phase.phase === 'waiting' && phase.checkCode !== result.checkCode) setPhase({ phase: 'waiting', checkCode: result.checkCode });
        after(COLLECT_POLL_MS, () => void pollCollect(session, claimSecret));
        return;
      }
      await tokens.save(result.token).catch(report);
      if (live(session)) startPaired(result.token, true);
    } catch (error) {
      if (!live(session)) return;
      const code = codeOf(error);
      // The claim secret outlives a dropped request, so a transport failure keeps waiting rather than strand the claim.
      if (code === 'network' || code === 'server') after(COLLECT_POLL_MS, () => void pollCollect(session, claimSecret));
      else setPhase({ phase: 'enter-code', error: 'collect_refused' });
    }
  }

  const loading = tokens.load().then(
    (stored) => {
      token = stored;
      if (closed || phase.phase !== 'starting') return;
      if (stored) startPaired(stored);
      else setPhase({ phase: 'enter-code' });
    },
    (error: unknown) => {
      report(error);
      if (!closed && phase.phase === 'starting') setPhase({ phase: 'enter-code' });
    },
  );

  return {
    get phase() {
      return phase;
    },
    get state() {
      return state;
    },
    onChange(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    async claim(code, displayName) {
      if (closed || phase.phase === 'claiming' || phase.phase === 'waiting') return;
      stop();
      const session = epoch;
      setPhase({ phase: 'claiming' });
      await loading;
      if (!live(session)) return;
      try {
        const { claimSecret, checkCode } = await signalling.claim(context, { code, displayName, ...(token ? { token } : {}) });
        if (!live(session)) return;
        setPhase({ phase: 'waiting', checkCode });
        after(COLLECT_POLL_MS, () => void pollCollect(session, claimSecret));
      } catch (error) {
        if (!live(session)) return;
        const refusal = codeOf(error);
        if (refusal !== 'claim_refused' && refusal !== 'network' && refusal !== 'server') report(error);
        setPhase({ phase: 'enter-code', error: refusal === 'claim_refused' || refusal === 'network' ? refusal : 'server' });
      }
    },
    cancel() {
      if (closed || (phase.phase !== 'claiming' && phase.phase !== 'waiting')) return;
      stop();
      setPhase({ phase: 'enter-code' });
    },
    close() {
      if (closed) return;
      stop();
      closed = true;
      listeners.clear();
    },
  };
}
