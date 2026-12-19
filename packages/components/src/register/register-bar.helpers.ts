/**
 * The register bar's status pill: one pill, one place. Port provenance (ADR-032 amendment 1):
 * WCPOS `next` `3b5331b5c` `register-bar.helpers.ts` (LEDGER 48).
 *
 * Neutral changes: WCPOS decides "choosing a register" from a WooCommerce binding status
 * (`bindingStatus: 'bound' | 'choose' | 'none' | 'unknown'`) and folds the store's display name
 * into `place`. TallyUI's binding is entirely the app's own (ADR-032 amendment 1's "Not ported"
 * note), so this takes the plain `registerId` the app already passes to `useRegisterSession`
 * (`null` means unbound) instead, and drops the store name — RegisterBar here shows only the
 * register name (`multiRegister` decides whether that's shown at all) and the status pill.
 * An unreachable list counts as offline, and an empty list means "No register" when unbound. RegisterBar maps plain English pills through registerBarPillText to the components catalogue.
 * English reads as the pill except 'Choose a register', whose catalogue copy is v2's 'Choose register'.
 */

import type { RegisterSession } from '@tallyui/pos';
import type { TFunction } from 'i18next';

export type RegisterBarPill =
  | 'Choose a register'
  | 'No register'
  | 'Close not finished'
  | 'Offline'
  | `Offline · ${number} sale to send`
  | `Offline · ${number} sales to send`
  | `${number} sale awaiting store`
  | `${number} sales awaiting store`
  | 'Approval needed'
  | 'Counting'
  | 'Overdue'
  | 'Register closed';

/** The pill's display text from the components catalogue; English reads as the pill except 'Choose a register', whose catalogue copy is v2's 'Choose register'. `awaitingStore` is the count the pill was built from. */
export function registerBarPillText(t: TFunction, pill: RegisterBarPill, awaitingStore: number): string {
  switch (pill) {
    case 'Choose a register': return t('register.choose_register');
    case 'No register': return t('register_bar.no_register');
    case 'Close not finished': return t('register_bar.close_not_finished');
    case 'Offline': return t('common.status_offline');
    case 'Approval needed': return t('register_panel.approval_needed');
    case 'Counting': return t('register.status_counting');
    case 'Overdue': return t('register_bar.overdue');
    case 'Register closed': return t('register_bar.register_closed');
  }
  return pill.startsWith('Offline · ')
    ? t('register_bar.offline_to_send', { count: awaitingStore })
    : t('register_bar.awaiting_store', { count: awaitingStore });
}

/**
 * Priority, matching WCPOS (LEDGER 48): unbound tills show "No register" for an empty list or prompt a choice unless the list is unreachable (treated as offline);
 * then a closed session whose close isn't in flight (TallyUI: it blocks selling until Finish
 * closing); then an unreachable store reads as offline, counting sales still to send, ahead of any
 * session state; approval needed outranks plain counting; an open, overdue session outranks a
 * session-less "closed" pill; online sales awaiting the store rank last.
 */
export function describeRegisterBarPill({
  registerId,
  online,
  awaitingStore = 0,
  registerList,
  sessionStatus,
  overdue = false,
  approvalRequired = false,
  sessionsOn = false,
  closing = false,
}: {
  /** The register this till is bound to, or `null` when it isn't bound yet. */
  registerId: string | null;
  online: boolean;
  /** Sales taken that the store has still to hear (v2's useAwaitingStoreCount); 0 or omitted counts nothing. */
  awaitingStore?: number;
  /** The state of the store's register list when it is not a usable list: `unreachable` (it failed to load, as RegisterPicker's `unreachable`) or `empty` (the store has no registers). Omitted means the list loaded with registers. Read only while no register is chosen. A bound till keeps its session pills, as in v2. */
  registerList?: 'unreachable' | 'empty';
  /** `conflict` and `superseded` (ADR-078 decision 9) get no pill of their own yet; step 3b decides theirs. */
  sessionStatus?: RegisterSession['status'] | null;
  overdue?: boolean;
  approvalRequired?: boolean;
  /** The store uses register sessions at all (`useRegisterSession`'s `enabled`). */
  sessionsOn?: boolean;
  /** A close is in flight (`useRegisterSession`'s `closing`), so a closed session isn't unfinished. */
  closing?: boolean;
}): RegisterBarPill | null {
  if (registerId === null) {
    if (registerList === 'empty') return 'No register';
    if (registerList !== 'unreachable') return 'Choose a register';
  }
  if (sessionStatus === 'closed' && !closing) return 'Close not finished';
  if (!online || (registerId === null && registerList === 'unreachable')) return awaitingStore > 0
    ? `Offline · ${awaitingStore} ${awaitingStore === 1 ? 'sale' : 'sales'} to send`
    : 'Offline';
  if (sessionStatus === 'counting' && !approvalRequired) return 'Counting';
  if (approvalRequired) return 'Approval needed';
  if (sessionStatus === 'open' && overdue) return 'Overdue';
  if (sessionsOn && !sessionStatus) return 'Register closed';
  // Online, the sales the store has not answered rank last: they need no action (v2).
  return awaitingStore > 0
    ? `${awaitingStore} ${awaitingStore === 1 ? 'sale' : 'sales'} awaiting store`
    : null;
}
