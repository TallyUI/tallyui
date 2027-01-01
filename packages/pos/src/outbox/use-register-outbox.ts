import type { RegisterCommandEnvelope } from '@tallyui/core';
import { useEffect, useRef, useState } from 'react';
import type { RxCollection } from 'rxdb';
import type { PosOrder } from '../pos-order';
import type { RegisterCommandCollection } from '../register/register-commands';
import type { RegisterSessionCollection } from '../register/session-store';
import type { BackendNotFound } from './backend-not-found';
import { createRegisterOutbox, type RegisterOutboxOptions } from './register-outbox';
import type { CommandTransport, OutboxState } from './types';

const idle: OutboxState = { pending: 0, sending: false };

export interface UseRegisterOutboxOptions {
  /** `register_commands` (see `registerCommandCollection()`); `null` while it opens or when there's no store. A new collection (a store switch) restarts the outbox. */
  commands: RegisterCommandCollection | null;
  /** The till's `register_sessions`; abandoned sessions unblock refused opens. A new collection restarts the outbox. */
  sessions?: RegisterSessionCollection | null;
  /** Builds the transport; called when the outbox is created: on each new collection or device id (twice under React StrictMode's double effect, which stops the first outbox). */
  transport(): CommandTransport<RegisterCommandEnvelope>;
  /** The device id sent on every command. A change restarts the outbox. */
  deviceId: string;
  /** Passed through to createRegisterOutbox (same meaning). The latest function is called each time, so a new one does not restart the outbox. */
  isEnabled?: () => boolean;
  /** Called with each result. The latest function is called each time; a new one does not restart the outbox. */
  onResult?: RegisterOutboxOptions['onResult'];
  backendNotFound?: RegisterOutboxOptions['backendNotFound'];
  /** Passed through to createRegisterOutbox (same meaning); it needs `sessions` too. Give `useOrderOutbox` the same one, and keep it
   * for the life of the hook: a new one is only taken up together with a new outbox. */
  paymentSessions?: RegisterOutboxOptions['paymentSessions'];
  /** Passed through to createRegisterOutbox (same meaning). While `orders` is `null` (still opening) no outbox runs, so no closing
   * report goes out unguarded. Another `orders` collection restarts the outbox; a new object with the same one does not.
   * Keep the same `backendNotFound` for the life of the hook: a new one is only taken up together with a new outbox. */
  closureWaitsForSales?: { orders: RxCollection<PosOrder> | null; backendNotFound: BackendNotFound };
}
export interface UseRegisterOutboxResult {
  /** The outbox state, or idle ({ pending: 0, sending: false }) while there is no collection. */
  state: OutboxState;
  /** Sends pending till updates; does nothing while there is no collection. */
  flush(): Promise<void>;
  /** Moves rejected till updates back to pending (see RegisterOutbox.requeue); resolves to 0 while there is no collection. */
  requeue(commandIds?: string[]): Promise<number>;
}

export function useRegisterOutbox(options: UseRegisterOutboxOptions): UseRegisterOutboxResult {
  const { commands, sessions, deviceId } = options;
  const orders = options.closureWaitsForSales?.orders; // undefined without the option, null while it opens
  const latest = useRef(options);
  latest.current = options;
  const current = useRef<{ commands: RegisterCommandCollection; deviceId: string; orders?: RxCollection<PosOrder>; outbox: ReturnType<typeof createRegisterOutbox> } | null>(null);
  const [state, setState] = useState<OutboxState>(idle);

  useEffect(() => {
    setState(idle);
    if (!commands || orders === null) return;
    const outbox = createRegisterOutbox({ collection: commands, deviceId, transport: latest.current.transport(),
      sessions: sessions ?? undefined,
      isEnabled: latest.current.isEnabled ? () => latest.current.isEnabled?.() ?? true : undefined,
      onResult: latest.current.onResult ? async (command, result) => { await latest.current.onResult?.(command, result); } : undefined,
      backendNotFound: latest.current.backendNotFound,
      paymentSessions: latest.current.paymentSessions,
      closureWaitsForSales: orders && { orders, backendNotFound: latest.current.closureWaitsForSales!.backendNotFound } });
    current.current = { commands, deviceId, orders, outbox };
    const status = outbox.state$.subscribe(setState);
    outbox.start();
    return () => { outbox.stop(); status.unsubscribe(); current.current = null; setState(idle); };
  }, [commands, sessions, deviceId, orders]);

  const isCurrent = (active: typeof current.current) => active?.commands === commands && active?.deviceId === deviceId && active.orders === orders;
  return { state: isCurrent(current.current) ? state : idle,
    async flush() {
      const active = current.current;
      if (isCurrent(active)) await active!.outbox.flush();
    },
    async requeue(commandIds) {
      const active = current.current;
      return isCurrent(active) ? active!.outbox.requeue(commandIds) : 0;
    } };
}
