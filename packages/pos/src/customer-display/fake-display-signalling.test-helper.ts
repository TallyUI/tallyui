import {
  DisplaySignallingError, type DisplayAdvertisement, type DisplaySignalling, type DisplaySignallingContext,
  type DisplaySignallingErrorCode, type SignalMessage,
} from '@tallyui/core';
import type { SignalPort } from './webrtc';

type DisplayMethod = 'claim' | 'collect' | 'displaySendSignal' | 'displayReceiveSignals' | 'readSnapshot' | 'renew' | 'readAdvertisement';
type CollectResult = Awaited<ReturnType<DisplaySignalling['collect']>>;

const tillOnly = () => Promise.reject(new Error('fake display signalling: this till-side call is not faked'));

/**
 * A fake `DisplaySignalling` whose display-side methods are real over in-memory inboxes, and whose claim, collect and
 * refusals a test scripts. The till side is only a `SignalPort` that puts its sends in the display's inbox and hears
 * what the display sends.
 */
export class FakeDisplaySignalling implements DisplaySignalling {
  token: string | null = 'tok-1';
  previous: string | null = null;
  declare renew?: DisplaySignalling['renew'];
  declare readAdvertisement?: DisplaySignalling['readAdvertisement'];
  readonly renews: Array<{ token: string; expiresAt: string } | DisplaySignallingErrorCode> = [];
  private nextToken = 2;
  private readonly holds = new Map<DisplayMethod, Promise<unknown>>();
  checkCode = '4321';
  snapshot: unknown | null = null;
  readonly displayInbox: SignalMessage[] = [];
  readonly tillHeard: SignalMessage[] = [];
  /** Each display-side call, in order, with its arguments after the context. */
  readonly calls: Array<{ method: DisplayMethod; args: unknown[] }> = [];
  /** What the next collects answer, in order; when empty, `pending` with `checkCode`. */
  readonly collects: Array<CollectResult | DisplaySignallingErrorCode> = [];
  private readonly refusals: Array<{ method: DisplayMethod; code: DisplaySignallingErrorCode }> = [];
  private readonly tillListeners = new Set<(message: SignalMessage) => void>();

  /** The till's port: a send lands in the display's inbox, and every display send reaches its listeners. */
  readonly tillPort: SignalPort = {
    send: (message) => void this.displayInbox.push(message),
    onSignal: (listener) => {
      this.tillListeners.add(listener);
      return () => void this.tillListeners.delete(listener);
    },
  };

  /** The next call to `method` is refused with `code`; scripting it twice refuses two calls. */
  refuse(method: DisplayMethod, code: DisplaySignallingErrorCode) {
    this.refusals.push({ method, code });
  }
  count(method: DisplayMethod) {
    return this.calls.filter((call) => call.method === method).length;
  }

  hold(method: DisplayMethod) {
    let resolve!: (value?: unknown) => void;
    let reject!: (code: DisplaySignallingErrorCode) => void;
    this.holds.set(method, new Promise((accept, refuse) => {
      resolve = accept;
      reject = (code) => refuse(new DisplaySignallingError(code));
    }));
    return { resolve, reject };
  }

  private enter<Method extends DisplayMethod>(method: Method, args: unknown[], token?: string) {
    this.calls.push({ method, args });
    const hold = this.holds.get(method);
    this.holds.delete(method);
    const index = this.refusals.findIndex((refusal) => refusal.method === method);
    if (index >= 0) throw new DisplaySignallingError(this.refusals.splice(index, 1)[0].code);
    if (token !== undefined && token !== this.token && token !== this.previous) throw new DisplaySignallingError('token_refused');
    return hold as Promise<Awaited<ReturnType<NonNullable<DisplaySignalling[Method]>>> | undefined> | undefined;
  }

  enableRenew() {
    this.renew = async (_dctx, token) => {
      const held = await this.enter('renew', [token], token);
      const next = held ?? this.renews.shift() ?? {
        token: `tok-${this.nextToken++}`, expiresAt: new Date(Date.now() + 2 * 24 * 60 * 60_000).toISOString(),
      };
      if (typeof next === 'string') throw new DisplaySignallingError(next);
      this.previous = this.token;
      this.token = next.token;
      return next;
    };
  }

  /** Gives the fake a `readAdvertisement` answering `advertisement`; `refuse` or `hold` it like any other call. */
  enableReadAdvertisement(advertisement: DisplayAdvertisement) {
    this.readAdvertisement = async (_dctx, token) => await this.enter('readAdvertisement', [token], token) ?? advertisement;
  }

  async claim(_dctx: DisplaySignallingContext, request: { code: string; displayName: string; token?: string }) {
    return await this.enter('claim', [request]) ?? { claimSecret: 'secret-1', checkCode: this.checkCode };
  }
  async collect(_dctx: DisplaySignallingContext, claimSecret: string): Promise<CollectResult> {
    const next = await this.enter('collect', [claimSecret]) ?? this.collects.shift();
    if (typeof next === 'string') throw new DisplaySignallingError(next);
    if (next?.status === 'paired') this.token = next.token;
    return next ?? { status: 'pending', checkCode: this.checkCode };
  }
  async displaySendSignal(_dctx: DisplaySignallingContext, token: string, message: SignalMessage) {
    await this.enter('displaySendSignal', [token, message], token);
    this.tillHeard.push(message);
    this.tillListeners.forEach((listener) => listener(message));
  }
  async displayReceiveSignals(_dctx: DisplaySignallingContext, token: string) {
    return await this.enter('displayReceiveSignals', [token], token) ?? this.displayInbox.splice(0);
  }
  async readSnapshot(_dctx: DisplaySignallingContext, token: string) {
    const held = await this.enter('readSnapshot', [token], token);
    return held === undefined ? this.snapshot : held;
  }

  registerDevice = tillOnly;
  mint = tillOnly;
  pending = tillOnly;
  confirm = tillOnly;
  decline = tillOnly;
  list = tillOnly;
  forget = tillOnly;
  sendSignal = tillOnly;
  receiveSignals = tillOnly;
  postSnapshot = tillOnly;
}
