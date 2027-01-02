/** Whether the register outbox knows that the store can name this session: it has the session, and not its closing report. */
type CanName = (sessionId: string) => Promise<boolean>;

/**
 * Whether a payment taken in another session than its sale's may name that session to the store (`paymentSession`). It may only
 * while the till knows that the store does not have that session's closing report. Every doubt is a "no", and then the sale goes
 * as it does for a store without the capability.
 * Make one per store and give the same one to the order outbox and the register outbox. Its methods are for those two.
 */
export interface PaymentSessions {
  /** Whether the store takes a payment's session now; false when it cannot be told. */
  isDeclared(): boolean;
  /** The register outbox gives its answer while it runs; the returned function lets go. Without one every answer is "no". */
  attach(canName: CanName): () => void;
  /** Which of these sessions a batch may name. Each is under way until `done()`, and its closing report waits for that. Never rejects. */
  name(sessionIds: Iterable<string>): Promise<{ sessions: ReadonlySet<string>; done(): void }>;
  /** The session's closing report goes, or may have gone: from this call on, and for the life of this object, no batch names the
   * session. Resolves once no batch that names it is under way. Never rejects. */
  reporting(sessionId: string): Promise<void>;
}

export function createPaymentSessions(options: {
  /** Whether the store declares `paymentSession: 1`, read each time. */
  isDeclared(): boolean;
}): PaymentSessions {
  // In memory only. After a restart the register outbox marks every closing it finds, since each may have been sent before.
  const reported = new Set<string>();
  const underWay = new Map<string, number>();
  const waiting = new Map<string, Array<() => void>>();
  let canName: CanName | undefined;

  function release(sessionId: string) {
    const left = underWay.get(sessionId)! - 1;
    if (left) { underWay.set(sessionId, left); return; }
    underWay.delete(sessionId);
    const resolvers = waiting.get(sessionId) ?? [];
    waiting.delete(sessionId);
    for (const resolve of resolvers) resolve();
  }

  return {
    isDeclared() {
      try { return options.isDeclared() === true; } catch { return false; }
    },
    attach(answer) {
      canName = answer;
      // A replaced outbox must not take away the answer of the one that replaced it.
      return () => { if (canName === answer) canName = undefined; };
    },
    async name(sessionIds) {
      const asked = canName;
      const answers = await Promise.all([...new Set(sessionIds)].map(async (sessionId) => {
        try { return { sessionId, yes: await asked?.(sessionId) === true }; } catch { return { sessionId, yes: false }; }
      }));
      // No await from here to the return: a report marked before this is seen, and one marked after it waits for `done`.
      const sessions = new Set(answers.filter(({ sessionId, yes }) => yes && canName === asked && !reported.has(sessionId))
        .map(({ sessionId }) => sessionId));
      for (const sessionId of sessions) underWay.set(sessionId, (underWay.get(sessionId) ?? 0) + 1);
      let ended = false;
      return { sessions, done() {
        if (ended) return;
        ended = true;
        sessions.forEach(release);
      } };
    },
    reporting(sessionId) {
      reported.add(sessionId);
      if (!underWay.has(sessionId)) return Promise.resolve();
      return new Promise((resolve) => { waiting.set(sessionId, [...(waiting.get(sessionId) ?? []), resolve]); });
    },
  };
}
