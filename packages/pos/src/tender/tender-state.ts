import type { Payment } from '../order/types';
import { WEDGE_END_OF_SCAN_MS } from '../scanner/wedge-detector';
import { unitAllocationsFromLegs, type UnitAllocations } from './split-units';

/** The transport a payment terminal is reached over: hardware-neutral, not tied to any backend. */
export type PaymentTransport = 'bluetooth' | 'usb' | 'network' | 'tap_to_pay';

export type TenderView = 'select' | 'amount' | 'cancel';
export type TenderLineId = string | number;

export type TenderPlan =
  | {
      kind: 'even'; ways: number;
      /** @deprecated The captured-leg count when the plan was set; read only when `before` is absent (#1133). */
      from: number;
      /** Every payment id on the order when the plan was set; the plan's legs are the captured legs and legs in motion not in it (#1133, TallyUI#1329). */
      before?: readonly string[];
    }
  | {
      kind: 'fixed';
      firstMinor: number;
      title: string | null;
      /** Equal shares the rest is split into after the first payment; absent means 1. */
      thenWays?: number;
      /** @deprecated The captured-leg count when the plan was set; read only when `before` is absent (#1133). */
      from: number;
      /** Every payment id on the order when the plan was set; the plan's legs are the captured legs and legs in motion not in it (#1133, TallyUI#1329). */
      before?: readonly string[];
    }
  | {
      kind: 'items'; lineIds: TenderLineId[]; firstMinor: number; ways: number;
      /** @deprecated The captured-leg count when the plan was set; read only when `before` is absent (#1133). */
      from: number;
      /** Every payment id on the order when the plan was set; the plan's legs are the captured legs and legs in motion not in it (#1133, TallyUI#1329). */
      before?: readonly string[];
    };
/** @deprecated The split sub-view retired in WCPOS v2 split V1; kept for existing callers. */
export type SplitTab = 'even' | 'amount' | 'percent' | 'item';

export interface TenderState {
  view: TenderView;
  /** Method id being tendered; null in the 'select' and 'cancel' views. */
  methodId: string | null;
  readerId: string | null;
  transport: PaymentTransport | null;
  /** Keypad entry in minor units. */
  entryMinor: number;
  /** False until the cashier has touched the keypad since the entry was pre-filled. */
  entryDirty: boolean;
  /** The entry came from the chip of a method without change: an amount to pay, not notes handed over. Anything else that writes the entry clears it. In percent entry every accepted `set-entry` sets it (one over 100 is refused and changes nothing), and the next digit starts a new number (#3189). */
  entryShare?: boolean;
  /** The digits typed did not fit, so the whole entry is refused: it is worth 0 and takes no digit until it is cleared or something else writes the entry. */
  entryRefused?: true;
  /** A barcode scan left the previous entry in place. The next write to the entry clears the message. */
  entryScanned?: true;
  /** The entry from before a run of fast digits, for a scan to go back to. */
  entryBefore?: Pick<TenderState, 'entryMinor' | 'entryDirty' | 'entryShare' | 'entryRefused' | 'entryMode'> & { /** The time of the last key an unmounted pane saw. */ endedAt?: number; /** A scan may still have been running when that pane went away. */ open?: true };
  /** The payments the entry was last pre-typed for, so that a pane mounted again knows whether they changed. */
  preTypedLegs?: string;
  /** Money reads the keypad as minor units; percent reads it as a whole percent of the balance. */
  entryMode: 'money' | 'percent';
  plan: TenderPlan | null;
  splitView: boolean;
  splitTab: SplitTab;
  pickedLineIds: TenderLineId[];
  linesPaidBy: Record<TenderLineId, string[]>;
  /** THIS payment's picked units per line (`String(line id)`); cleared when the payment is pressed. */
  pickedUnits: Record<string, number>;
  /** Each pressed payment's units, frozen at its press (`tender-started` with `paymentId`). Read paid units with `paidUnitsByLine`. */
  unitAllocations: UnitAllocations;
}

/** '0'..'9' plus the two edit keys. There is deliberately no decimal key: digits shift in from the right. */
export type TenderKey =
  '0' | '1' | '2' | '3' | '4' | '5' | '6' | '7' | '8' | '9' | 'clear' | 'backspace';

export type TenderAction =
  | {
      type: 'pick-method';
      methodId: string;
      prefillMinor: number;
      readerId: string | null;
      transport?: PaymentTransport | null;
    }
  | { type: 'pick-transport'; transport: PaymentTransport }
  | { type: 'pick-reader'; readerId: string | null }
  | { type: 'tender-started'; paymentId?: string; /** The units the recorded leg carries; frozen in place of pickedUnits when given (`{}` for a money-only leg). */ units?: Readonly<Record<string, number>> }
  | { type: 'run-start'; /** The time of a new pane's first key, which may still belong to the run before. */ at?: number; /** That key came in the middle of a scan. */ midScan?: boolean }
  | { type: 'run-end'; /** The time of the last key the pane saw. */ at?: number; /** A scan may still be running. */ open?: boolean }
  | { type: 'key'; key: TenderKey; run?: true }
  | { type: 'scan-read' }
  | { type: 'set-entry'; minor: number; run?: true; /** The chip of a method without change (`entryShare`). Not read in percent entry, where every accepted value counts as a chip. */ share?: boolean }
  | { type: 'set-entry-mode'; mode: 'money' | 'percent' }
  | { type: 'back' }
  | {
      type: 'tender-recorded';
      rowsSinceFrom: { title: string; amountMinor: number }[];
      /** The order's balance once this row counts, so the next leg can be pre-typed. */
      balanceMinor: number;
      /** The payments this pre-types for, saved as `preTypedLegs`; without it the state keeps the one it has. */
      legsKey?: string;
    }
  | { type: 'open-split' }
  | { type: 'close-split' }
  | { type: 'set-split-tab'; tab: SplitTab }
  | { type: 'toggle-split-line'; lineId: TenderLineId }
  | { type: 'set-split-units'; lineId: TenderLineId; units: number; unpaidUnits: number }
  | { type: 'set-plan'; plan: TenderPlan; balanceMinor: number }
  | { type: 'clear-plan'; balanceMinor: number }
  | { type: 'arm-custom' }
  | { type: 'request-cancel' }
  | { type: 'reset' };
/** $9,999,999.99 at two decimals — a till will never legitimately take more, and it stops a stuck key running the display off the screen. */
export const MAX_TENDER_MINOR = 999999999;
/** In percent entry `entryMinor` is the percent itself. One over this is refused, never read as the whole rest (#3182). */
const MAX_PERCENT = 100;
export const initialTenderState: TenderState = {
  view: 'select',
  methodId: null,
  readerId: null,
  transport: null,
  entryMinor: 0,
  entryDirty: false,
  entryMode: 'money',
  plan: null,
  splitView: false,
  splitTab: 'even',
  pickedLineIds: [],
  linesPaidBy: {},
  pickedUnits: {},
  unitAllocations: {},
};

/**
 * Reducer init. An order whose method the checkout store already holds — a URL seed, or a
 * tab the cashier is coming back to — reopens its keypad prefilled with the balance, exactly
 * as a tap on that tile would. Everything else starts from scratch.
 */
export function initTenderState({
  methodId,
  balanceMinor,
  payments,
}: {
  methodId: string | null;
  balanceMinor: number;
  payments?: readonly Payment[];
}): TenderState {
  const state = payments ? { ...initialTenderState, unitAllocations: unitAllocationsFromLegs(payments ?? []) } : initialTenderState;
  if (!methodId) return state;
  return { ...state, view: 'amount', methodId, entryMinor: balanceMinor };
}

export function tenderReducer(state: TenderState, action: TenderAction): TenderState {
  if (action.type === 'run-start' || action.type === 'run-end') {
    if (!state.entryBefore) return state;
    const { entryBefore: { endedAt, open, ...before }, ...current } = state;
    if (action.type === 'run-end') {
      const at = action.at ?? endedAt;
      // No known time: on a busy page the keys of a scan can still be waiting, so keep the saved entry.
      return at === undefined ? state : { ...current, entryBefore: { ...before, endedAt: at, ...(action.open ? { open: true as const } : {}) } };
    }
    if (action.at === undefined) return current;
    if (endedAt === undefined) return state;
    return Math.abs(action.at - endedAt) >= WEDGE_END_OF_SCAN_MS && !(open && action.midScan) ? current : { ...current, entryBefore: before };
  }
  // Every action that writes the entry starts from `unrefused`, so neither message outlives the entry.
  const { entryRefused, entryScanned: _scanned, entryBefore, ...rest } = state;
  const unrefused: TenderState = rest;
  if ((action.type === 'key' || action.type === 'set-entry') && action.run) {
    const { entryMinor, entryDirty, entryShare, entryMode } = state;
    unrefused.entryBefore = entryBefore ?? { entryMinor, entryDirty, entryShare, entryRefused, entryMode };
  }
  switch (action.type) {
    case 'pick-method':
      if (entryBefore && !entryBefore.entryRefused) unrefused.entryBefore = entryBefore;
      return {
        ...unrefused,
        view: 'amount',
        methodId: action.methodId,
        readerId: action.readerId,
        transport: action.transport ?? null,
        // The prefill is money, so percent entry keeps its own number.
        entryMinor: (state.entryDirty && !entryRefused) || state.entryMode === 'percent' ? state.entryMinor : action.prefillMinor,
        entryDirty: state.entryDirty && !entryRefused,
      };
    case 'pick-transport':
      return { ...state, transport: action.transport };
    case 'pick-reader':
      return { ...state, readerId: action.readerId };
    case 'key': {
      if (state.view !== 'amount') {
        return state;
      }
      if (action.key === 'backspace') {
        return { ...unrefused, entryMinor: Math.floor(state.entryMinor / 10), entryDirty: true, entryShare: undefined };
      }
      if (action.key === 'clear') {
        return { ...unrefused, entryMinor: 0, entryDirty: true, entryShare: undefined };
      }
      // The rest of a scanned barcode must not become a new amount.
      if (entryRefused) return action.run || entryBefore ? { ...unrefused, entryRefused } : state;
      const digit = Number(action.key);
      if (!state.entryDirty || (state.entryMode === 'percent' && state.entryShare)) {
        return { ...unrefused, entryMinor: digit, entryDirty: true, entryShare: undefined };
      }
      const entryMinor = state.entryMinor * 10 + digit;
      // Dirty, because an untouched entry means the whole balance.
      if (entryMinor > (state.entryMode === 'percent' ? MAX_PERCENT : MAX_TENDER_MINOR)) return { ...unrefused, entryMinor: 0, entryShare: undefined, entryRefused: true };
      return { ...unrefused, entryMinor, entryShare: undefined };
    }
    case 'scan-read': {
      if (state.view !== 'amount') return state;
      if (!entryBefore || entryBefore.entryMode !== state.entryMode) {
        return entryRefused ? state : { ...unrefused, entryScanned: true };
      }
      const { entryMinor, entryDirty, entryShare, entryMode } = entryBefore;
      return { ...unrefused, entryMinor, entryDirty, entryShare, entryMode,
        ...(entryBefore.entryRefused ? { entryRefused: true as const } : { entryScanned: true as const }) };
    }
    case 'set-entry':
      if (state.entryMode === 'percent' && action.minor > MAX_PERCENT) return state;
      return {
        ...unrefused,
        entryMinor: Math.max(0, Math.min(action.minor, MAX_TENDER_MINOR)),
        entryDirty: true,
        entryShare: state.entryMode === 'percent' || action.share ? true : undefined,
      };
    case 'set-entry-mode':
      return { ...unrefused, entryMode: action.mode, entryMinor: 0, entryDirty: false, entryShare: undefined };
    case 'tender-started': {
      // A leg is being recorded: the method stays chosen for the next one; the entry
      // clears until `tender-recorded` pre-types the next planned leg. Picked units freeze
      // to the pressed payment's id, so a void of that payment later frees them. When the action names the leg's units, those freeze, not the raw picks.
      const leg = action.units ?? state.pickedUnits;
      const freeze = action.paymentId !== undefined && Object.keys(leg).length > 0;
      const clear = action.paymentId !== undefined && Object.keys(state.pickedUnits).length > 0;
      const units = {
        ...(freeze ? { unitAllocations: { ...state.unitAllocations, [String(action.paymentId)]: leg } } : {}),
        ...(clear ? { pickedUnits: {} } : {}),
      };
      return { ...unrefused, entryMinor: 0, entryDirty: false, entryShare: undefined, entryMode: 'money', splitView: false, ...units };
    }
    case 'back':
      return {
        ...unrefused,
        view: 'select',
        methodId: null,
        readerId: null,
        transport: null,
        entryMinor: 0,
        entryDirty: false,
        entryShare: undefined,
        entryMode: 'money',
      };
    case 'tender-recorded': {
      const linesPaidBy = { ...state.linesPaidBy };
      if (
        state.plan?.kind === 'items' &&
        action.rowsSinceFrom.reduce((sum, row) => sum + row.amountMinor, 0) >= state.plan.firstMinor
      ) {
        for (const id of state.plan.lineIds) {
          // Preserve the group's original methods when subsequently taking the rest.
          linesPaidBy[id] ??= [...new Set(action.rowsSinceFrom.map((row) => row.title))];
        }
      } else if (state.plan?.kind === 'items') {
        for (const id of state.plan.lineIds) {
          delete linesPaidBy[id];
        }
      }
      // The method stays chosen for the next leg (the selector is always on screen now);
      // the entry pre-types the next planned leg, or the balance when no plan is left.
      const rows = action.rowsSinceFrom.map((row) => ({
        minor: row.amountMinor,
        title: row.title,
      }));
      const plan = activePlan(state.plan, rows.length, action.balanceMinor);
      const entryMinor = plan
        ? planLegs(plan, rows, action.balanceMinor).thisPaymentMinor
        : action.balanceMinor;
      // An even or fixed plan with no legs left is cleared, so reopening Split offers picks again (#2050).
      // Items plans are kept: at a balance of 0 their picks are moot. Only `plan` changes; the rest is computed from the pre-clear plan.
      const cleared = state.plan !== null && state.plan.kind !== 'items' && plan === null;
      return {
        ...unrefused,
        ...(cleared ? { plan: null } : {}),
        ...(action.legsKey !== undefined ? { preTypedLegs: action.legsKey } : {}),
        view: state.methodId ? 'amount' : 'select',
        entryMinor,
        entryDirty: false,
        entryShare: undefined,
        entryMode: 'money',
        // Split closed means no picks: while units are picked (a leg recorded or settled elsewhere), Split stays open.
        splitView: Object.keys(state.pickedUnits).length > 0 ? state.splitView : false,
        pickedLineIds: [],
        linesPaidBy,
      };
    }
    case 'open-split':
      return {
        ...state,
        splitView: true,
        pickedLineIds:
          state.plan?.kind === 'items'
            ? state.plan.lineIds.filter((id) => !state.linesPaidBy[id])
            : state.pickedLineIds,
      };
    // Split closed means no picks: every action that closes Split clears pickedUnits, except tender-recorded (above) and tender-started without a payment id (S5); allocations stay.
    case 'close-split':
      return { ...state, splitView: false, pickedUnits: {} };
    case 'set-split-tab':
      return { ...state, splitTab: action.tab };
    case 'toggle-split-line':
      if (state.linesPaidBy[action.lineId]) return state;
      return {
        ...state,
        pickedLineIds: state.pickedLineIds.includes(action.lineId)
          ? state.pickedLineIds.filter((id) => id !== action.lineId)
          : [...state.pickedLineIds, action.lineId],
      };
    case 'set-split-units': {
      // A fractional or negative count is refused outright: such a line cannot be split by units.
      if (!Number.isInteger(action.units) || action.units < 0) return state;
      if (!Number.isInteger(action.unpaidUnits) || action.unpaidUnits < 0) return state;
      // No picks under a plan: the planned leg is paid by money, so a pick would freeze into its allocations.
      if (state.plan && action.units > 0) return state;
      const units = Math.min(action.units, action.unpaidUnits);
      const next = { ...state.pickedUnits, [String(action.lineId)]: units };
      return { ...state, pickedUnits: Object.fromEntries(Object.entries(next).filter(([, n]) => n > 0)) };
    }
    case 'set-plan':
      return {
        ...unrefused,
        plan: action.plan,
        splitView: false,
        pickedUnits: {},
        pickedLineIds: [],
        entryMinor:
          state.view === 'amount'
            ? planLegs(action.plan, [], action.balanceMinor).thisPaymentMinor
            : state.entryMode === 'percent' ? 0 : state.entryMinor,
        entryDirty: state.view !== 'amount' && state.entryMode === 'money' && state.entryDirty && !entryRefused,
        entryShare: undefined,
        entryMode: 'money',
      };
    case 'clear-plan':
    case 'arm-custom':
      return {
        ...unrefused,
        plan: null,
        splitView: false,
        pickedUnits: {},
        view: action.type === 'arm-custom' ? 'amount' : state.view,
        entryMinor: action.type === 'clear-plan' ? action.balanceMinor : 0,
        entryDirty: false,
        entryShare: undefined,
        entryMode: 'money',
      };
    case 'request-cancel':
      return { ...state, view: 'cancel', splitView: false, pickedUnits: {} };
    case 'reset':
      return initialTenderState;
  }
}
/**
 * What the leg applies to the order. Cash may be tendered above the balance;
 * the excess is change, never an overpayment on the order.
 */
export function appliedMinor(entryMinor: number, balanceMinor: number): number {
  return Math.max(0, Math.min(entryMinor, balanceMinor));
}
/** Change handed back. Zero for any tender whose method cannot give change. */
export function changeMinor(
  entryMinor: number,
  appliedAmountMinor: number,
  givesChange: boolean,
): number {
  return givesChange ? Math.max(0, entryMinor - appliedAmountMinor) : 0;
}
/**
 * Quick tendered amounts under a cash keypad: the balance itself, then the next
 * whole 5, 10 and 50 above it. Deduped, ascending, never below the balance.
 * The caller supplies those major-unit steps already scaled to minor units.
 */
export function quickTenderedAmounts(
  balanceMinor: number,
  stepsMinor: readonly number[],
): number[] {
  if (balanceMinor === 0) {
    return [];
  }

  const amounts = new Set<number>([balanceMinor]);
  for (const stepMinor of stepsMinor) {
    if (stepMinor <= 0) continue;
    const remainder = balanceMinor % stepMinor;
    amounts.add(remainder === 0 ? balanceMinor : balanceMinor + stepMinor - remainder);
  }
  return [...amounts].sort((left, right) => left - right);
}
/**
 * Even split shares. Returns the next tender's share, rounded half-up to the
 * minor unit; the last leg remains whatever balance is left.
 */
export function evenSplitShareMinor(balanceMinor: number, ways: number): number {
  if (ways < 2) {
    return balanceMinor;
  }
  const wholeShare = Math.floor(balanceMinor / ways);
  const remainder = balanceMinor % ways;
  return wholeShare + (remainder * 2 >= ways ? 1 : 0);
}

/** Round a percentage half-up to minor units, never outside the remaining balance; a percent over 100 is a share of nothing. */
export function percentOfMinor(balanceMinor: number, percent: number): number {
  if (percent > MAX_PERCENT) return 0;
  return Math.max(0, Math.min(balanceMinor, Math.round((balanceMinor * percent) / 100)));
}

/** Completion is derived from payment rows, never an extra counter in the reducer. */
export function activePlan(
  plan: TenderPlan | null,
  taken: number,
  balanceMinor: number,
): TenderPlan | null {
  if (!plan || balanceMinor === 0) return null;
  if (plan.kind !== 'items' && taken >= (plan.kind === 'even' ? plan.ways : 1 + (plan.thenWays ?? 1)))
    return null;
  return plan;
}

export interface PlanLeg {
  minor: number;
  state: 'done' | 'now' | 'todo' | 'rest';
  title?: string;
}

/** Label pieces stay untranslated here; the flow supplies localized copy and item names. */
export function planLegs(
  plan: TenderPlan,
  rowsSinceFrom: { minor: number; title: string }[],
  balanceMinor: number,
) {
  const taken = rowsSinceFrom.length;
  const legs: PlanLeg[] = rowsSinceFrom.map((row) => ({ ...row, state: 'done' }));
  const groupPaid = rowsSinceFrom.reduce((sum, row) => sum + row.minor, 0);
  const groupLeft =
    plan.kind === 'items'
      ? Math.min(balanceMinor, Math.max(0, plan.firstMinor - groupPaid))
      : balanceMinor;
  const rest = plan.kind === 'items' && groupLeft === 0;
  const ways = plan.kind === 'fixed' ? 1 + (plan.thenWays ?? 1) : Math.max(plan.ways, taken + 1);
  const firstFixed = plan.kind === 'fixed' && taken === 0;
  const left = firstFixed || rest ? 1 : Math.max(1, ways - taken);
  const amount = rest ? balanceMinor : groupLeft;
  const each =
    plan.kind === 'fixed' && taken === 0
      ? Math.min(plan.firstMinor, balanceMinor)
      : evenSplitShareMinor(amount, left);
  let remaining = amount;
  for (let i = 0; i < left; i++) {
    const minor = Math.min(remaining, i === left - 1 && !firstFixed ? remaining : each);
    legs.push({ minor, state: i === 0 ? 'now' : 'todo' });
    remaining -= minor;
  }
  if (firstFixed && remaining > 0) {
    const thenWays = plan.thenWays ?? 1;
    const share = evenSplitShareMinor(remaining, thenWays);
    for (let i = 0; i < thenWays; i++) {
      const minor = Math.min(remaining, i === thenWays - 1 ? remaining : share);
      legs.push({ minor, state: 'todo' });
      remaining -= minor;
    }
  }
  if (plan.kind === 'items' && !rest && balanceMinor > groupLeft)
    legs.push({ minor: balanceMinor - groupLeft, state: 'rest' });
  const title = plan.kind === 'fixed' && taken === 0 ? plan.title : null;
  return { legs, thisPaymentMinor: each, label: { n: taken + 1, ways, rest, title } };
}
