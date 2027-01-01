/**
 * The tender pane, laid out as WCPOS v2's (monorepo main, packages/core/src/screens/main/pos/checkout/tender/):
 * BalanceHeadline from ledger-pane.tsx, LedgerLegs (now tender-ledger.tsx's TenderLedger), then the method tiles, entry, quick-cash chips,
 * keypad and commit from tender-pane.tsx's TenderKeypad. Copy is read with useT, under v2's catalogue keys. Every figure
 * comes from pos (useSale's captured-only totals, tenderRounding, quickTenderedAmounts, planLegs).
 * The caption row and the hero figure follow tender-pane.tsx's caption row and AmountFigure (v2 :390-459).
 */
import { useCallback, useEffect, useLayoutEffect, useReducer, useRef, useState, type ComponentProps, type JSX, type ReactNode } from 'react';
import { Platform, Pressable, ScrollView, Text, View } from 'react-native';
import { FontTextInput } from '../ui/input/font-text-input';
import { useFormatMoney, minorUnitDigits, wireMethodOf, type PaymentMethodDescriptor } from '@tallyui/core';
import {
  goneLineWayOut,
  activePlan, CASH_PICK_ENTRIES_MAX, changeMinor, countsTowardPaid, driverForMethod, evenSplitShareMinor, inMotionMinor, isInMotion, legStatus, nearestPayableCash, percentOfMinor, planLegs, quickTenderedAmounts, remainderEntriesMinor, roundedPickTarget, SALE_FINISHED_ELSEWHERE_IN_MOTION, SALE_SETTLE_ONLY, SALE_SETTLE_ONLY_PARK, settleOnlySentence, TENDER_GATE_NOT_ASKED, tenderRounding, tillLegsTheStoreRefuses, writeOffLeg,
  type PaymentDriver, type PaymentDriverRegistry, type TenderAction, type TenderKey, type TenderPlan, type TenderState, type useSale,
} from '@tallyui/pos';
import { cn } from '@tallyui/theme';
import { QUICK_CASH_STEPS } from '../checkout/cash-tendered';
import { useT } from '../i18n';
import { typedOrScanned } from '../lib/typed-or-scanned';
import { ignoreHeldEnterProps } from '../lib/held-enter';
import { useIsPhone } from '../lib/use-is-phone';
import { useShortcutBlock } from '../shell/shortcuts';
import { READ_AS_SCAN_CHECK } from './entry-limits';
import { saleErrorText } from './sale-error-text';
import { DiscardPayBack } from './discard-pay-back';
import { DIGIT_ROWS, Keypad } from '../input/keypad';
import { offeredMethods, tenderOf } from './offered-methods';
import { heldTillLeg } from './held-leg';
import { CancelPaymentView, cancelLegs, legDescriptor, voidableLeg } from './cancel-payment-view';
import { cancelLine, legTitle, TenderLedger } from './tender-ledger';
import { PaidHeadline } from './paid-headline';
import { copyChangeMinor, payBackCuts, payBackLine, payBackRefused, refundDueMinor, tillChangeMinor } from './till-change';
import { claimTake, releaseTake, useTakeInFlight } from './take-in-flight';
import { readCompleteArm, refuseCancel, setCompleteArm, useCompleteArm } from './complete-arm';
import { leaveTakenEntry, takeTakenEntry, useTakenEntry } from './taken-entry';
import { ReaderConnection } from './reader-connection';
import { TerminalLegView, type TerminalLegPhase } from './terminal-leg-view';
import { useDriverStatus } from './use-driver-status';
import { refusalOf, voidLeg } from './void-leg';
import { claimVoid, releaseVoid, useVoidInFlight } from './void-in-flight';
import { pickFigure } from './use-tender';
import { BackspaceIcon } from '../ui/icon/backspace-icon';
import { CashRegisterIcon } from '../ui/icon/cash-register-icon';
import { ChevronDownIcon } from '../ui/icon/chevron-down-icon';
import { CreditCardIcon } from '../ui/icon/credit-card-icon';
import { XIcon } from '../ui/icon/x-icon';

type Sale = ReturnType<typeof useSale>;
type Leg = Sale['order']['payments'][number];
type Approval = { orderId: string; frozen: string; input: Parameters<Sale['addTender']>[0]; units: TenderState['pickedUnits'] };
/** A terminal leg the pane is showing: while the reader collects, then a failed or voided ending until the cashier moves on. */
type Terminal = { phase: TerminalLegPhase; amountMinor: number; units?: TenderState['pickedUnits']; outcome: 'failed' | 'voided' | null; failureReason: string | null; method: PaymentMethodDescriptor; driver: PaymentDriver; cancel: () => void };
/** collectTerminalLeg's `unrecorded` reasons that leave a partial leg, which TenderLedger's partial line shows: an under-charge and an over-charge. */
const PARTIAL_REASONS: readonly (string | null)[] = ['under_charge', 'over_charge'];
/** #1241: how long a completion this pane started may run before the pane says the store isn't answering (the Tally Woo checkout memo's 4 s). */
const SLOW_SAVE_MS = 4000;

export interface TenderPaneProps {
  sale: Sale;
  /** The tender reducer's state (`tenderReducer` in @tallyui/pos); the host owns the reducer. */
  state: TenderState;
  dispatch: (action: TenderAction) => void;
  /** Defaults to `defaultPaymentMethods()`. Each manual-capture method is offered, recorded as its wire method (`wireMethodOf`) plus its own id; a device method only with its driver in `drivers`. */
  methods?: PaymentMethodDescriptor[];
  /** Draws the payments ledger in the pane. Pass `false` when the host shows it in the cart column, as v2 does (Cart's `tenderLedger`). Default `true`. */
  ledger?: boolean;
  /** Draws the Back button. With no money taken here, or while the sale's error is `TENDER_GATE_NOT_ASKED` and it can't be completed, it calls `sale.cancelTender`. Otherwise it completes a fully paid sale once when `offline` is unset and nothing is saving. It ignores presses during that save and opens the cancel-payment view when completion is unavailable. Pass `false` when the host leaves the tender stage itself, as v2's phone checkout does. Default `true`. */ back?: boolean;
  /** Each change to a defined value after the pane mounts acts as a press of Back. With money taken here it completes a fully paid sale once when `offline` is unset and nothing is saving, ignores presses during that save and opens the cancel-payment view when completion is unavailable. Otherwise, or while the sale's error is `TENDER_GATE_NOT_ASKED` and it can't be completed, it calls `sale.cancelTender`. The pane mounts at each tender start, so a value set before or between tenders does nothing. Ignored while a take is in flight and while the view is open. For a host exit drawn with back={false}, such as v2's phone header close. */ backRequest?: number;
  /** Passed to the ledger: v2's "Cancel this payment?" before a leg is voided. Default `false`: Cancel payment voids at once. */
  confirmVoid?: boolean;
  /** Passed to the ledger: runs before Cancel payment voids a leg; the void waits for it, and `false` or a throw keeps the leg. */
  beforeVoid?: ComponentProps<typeof TenderLedger>['beforeVoid'];
  /** Passed to the ledger: runs after a void `beforeVoid` approved, with whether the leg was voided; `false` means the host reverses its journal entry. */
  afterVoid?: ComponentProps<typeof TenderLedger>['afterVoid'];
  approveRelease?: ComponentProps<typeof TenderLedger>['approveRelease'];
  /** Passed to the ledger */
  partialDriver?: ComponentProps<typeof TenderLedger>['partialDriver'];
  /** Asks before the pane takes a leg. Only `true` takes; `false`, any other value, a throw or a rejection takes nothing. The host must always settle it (its own timeout): the pane never times out. */
  beforeTake?: (take: { methodId: string; amountMinor: number }) => boolean | Promise<boolean>;
  /** After the pane records a new leg, with addTender's id. */
  onTaken?: (paymentId: string) => void;
  /** WCPOS v2's one-step checkout. When a payment recorded through Take or Send or recovered through Check payment leaves nothing due and no leg in motion, the pane calls `sale.complete` once. A sale already paid when tender opens and a sale with nothing to pay both wait for Complete sale. A refused or failed complete leaves the leg recorded and turns Complete sale into Retry, with the reason under it. Retry only calls sale.complete() again. Default false. After 4 s of a completion it started, the pane says the store isn't answering until that completion settles (#1241). */
  completeOnPaid?: boolean;
  /** Shows "Offline" beside Split and an offline line on every method tile (see `settlesLater`). Disables nothing, but Back does not complete a paid sale while this is set. */
  offline?: boolean;
  /** While `offline`: true gives a tile v2's "Sent when back online" and "Store may refuse" lines; false gives "Needs a connection". Absent, every tile reads "Offline". Advisory: nothing is disabled. Called while rendering each tile, so keep it pure and cheap. */
  settlesLater?: (method: PaymentMethodDescriptor) => boolean;
  /** Passed to the ledger: a host's own muted line under a leg (e.g. "Recorded offline"). */
  legNote?: ComponentProps<typeof TenderLedger>['legNote'];
  /** Adds WCPOS v2's Percent tile to the split strip: the cashier pays a whole percent of the rest. Default false. */
  percentSplit?: boolean;
  /** Offers a method when its provider's driver takes its capture mode: Send collects on its reader (collectTerminalLeg). Absent, only manual methods are offered. */
  drivers?: PaymentDriverRegistry;
  /** Opens the host's card-reader settings, from the reader line above the keypad (ReaderConnection's `onOpenSettings`). */
  onOpenReaderSettings?: () => void;
  /** v2's phone Pay by item: the host's pick list (Cart with useTender's `picker`). While Split is open with no plan, a Pick items toggle swaps the quick chips and keypad for this list, under the reader line; Back to keypad returns. Absent, a boolean, `0` or `''`: no toggle (default). */
  pickList?: ReactNode;
  /** On the web, a physical keyboard works the keypad while focus is inside the pane (default true). Pass false when the host takes keys itself, e.g. a barcode scanner whose first digit would otherwise reach the entry. */
  physicalKeys?: boolean;
  /** Keeps Take or Complete sale below the scrolling content. The host gives the pane a bounded height and does not wrap it in a ScrollView. Default false. */
  pinnedAction?: boolean;
}

/** order.create's bound on `payments[].reference`, in UTF-16 units. */
const REFERENCE_MAX = 255;
/** v2 tender-pane.tsx:514-515 uses `TileGrid columns={phone ? 2 : 5}` for two columns on a phone so six gateways' names fit in three rows, never an ellipsis. */
const TILE_COLUMNS = 5;
const PHONE_TILE_COLUMNS = 2;
/** The 768 px tablet's checkout column needs three tiles a row (#2180). This differs from v2, which uses only the window size. */
const NARROW_GRID_TILE_COLUMNS = 3;
/** A conservative floor for a tile: at 79 px "Sent when back online" wraps to three lines (#2180); a 320 px phone's 91 px tiles keep it to two. */
const TILE_MIN_WIDTH = 96;
/** The phone flag comes from useIsPhone() (v2's device.ts), so an on-screen keyboard on the web does not count.
 * A phone gets two columns. A wide window gets five unless the measured grid would make a tile narrower than TILE_MIN_WIDTH, then three (#2180). */
export function tenderTileColumns(phone: boolean, gridWidth?: number): number {
  if (phone) return PHONE_TILE_COLUMNS;
  if (gridWidth !== undefined && gridWidth > 0) return gridWidth >= TILE_COLUMNS * TILE_MIN_WIDTH + (TILE_COLUMNS - 1) * 8 ? TILE_COLUMNS : NARROW_GRID_TILE_COLUMNS;
  return TILE_COLUMNS;
}
/** A cut tile shows that the row scrolls. v2 keeps a 112 px minimum and has no rule for showing a cut tile. */
export function splitWayWidth(count: number, rowWidth?: number): number | undefined {
  const minimum = 112;
  const gap = 8;
  if (rowWidth === undefined || !(rowWidth > 0) || count * minimum + (count - 1) * gap <= rowWidth) return undefined;
  const whole = Math.max(1, Math.floor((rowWidth - minimum / 2) / (minimum + gap)));
  return Math.max(minimum, Math.floor((rowWidth - whole * gap) / (whole + 0.5)));
}
/** v2 tender-pane.tsx keypadRows: 123 / 456 / 789, then C, 0, backspace. No decimal key: digits shift in from the right. */
const keypadRows = (t: ReturnType<typeof useT>) => [...DIGIT_ROWS,
  [{ name: 'clear', label: t('pos_checkout.clear_amount'), text: 'C' }, { name: '0', label: '0' }, { name: 'backspace', label: t('common.backspace'), icon: BackspaceIcon }]];
const button = 'min-h-11 justify-center rounded-md border border-border bg-card px-4 py-2';
/** v2's Chip (components/chip): a full pill, 44 px, px-3, regular weight; on is the selected fill and ink. */
const chip = (on: boolean) => cn('min-h-11 flex-row items-center justify-center rounded-full border px-3', on ? 'border-selected bg-selected' : 'border-border bg-card');
const chipText = (on: boolean) => cn('text-base font-normal', on ? 'text-selected-foreground' : 'text-foreground');
/** v2 tender-pane.tsx "Split the rest" strip: 2 to 6 equal ways. */
const SPLIT_WAYS = [2, 3, 4, 5, 6];
/** v2 tender-pane.tsx:177: preset whole percentages of the rest. */
const PERCENTS = [10, 20, 25, 50];

// v2 tiles.ts:131-149 keeps SDK-owned sign-in reachable from the selected tile; a reason this pane does not know (a driver built against a newer @tallyui/pos) gets v2's update-the-app line.
function unavailableKey(driver: PaymentDriver | undefined): string | null {
  if (!driver) return null;
  const availability = driver.availability();
  if (availability.available) return null;
  switch (availability.reason) {
    case 'unsupported': return 'pos_checkout.update_app_to_use';
    case 'web': return 'pos_checkout.driver_web_store_setting';
    case 'permission': return 'pos_checkout.driver_permission';
    case 'bluetooth_off': return 'pos_checkout.driver_bluetooth_off';
    case 'not_logged_in': return driver.capabilities.discovery === 'sdk_ui' ? null : 'pos_checkout.driver_not_logged_in';
    default: return 'pos_checkout.update_app_to_use';
  }
}

/** A device tile's reader dot, green when its driver holds a connected reader; the selected tile adds the battery when known. */
function DeviceTileStatus({ id, driver, selected }: { id: string; driver: PaymentDriver | undefined; selected: boolean }) {
  const t = useT();
  const { connection, reader } = useDriverStatus(driver);
  return <View className="flex-row items-center gap-1">
    <View testID={`tender-method-${id}-dot`} className={cn('h-2 w-2 rounded-full', connection === 'connected' && reader !== null ? 'bg-success' : 'bg-muted-foreground opacity-50')} />
    {selected && reader?.battery != null ? <Text testID={`tender-method-${id}-battery`} className="text-xs text-muted-foreground">{t('pos_checkout.reader_battery_percent', { battery: reader.battery })}</Text> : null}
  </View>;
}

/** The host's `settlesLater` for one tile; a throw reads as "needs a connection". */
function settlesLaterSafe(settlesLater: (method: PaymentMethodDescriptor) => boolean, method: PaymentMethodDescriptor): boolean {
  try { return settlesLater(method) === true; } catch { return false; }
}

/** An offline tile's line (v2 tender-pane.tsx MethodStatus): "Offline" when the host gave no `settlesLater` (`later` null), else v2's settles-later pair or "Needs a connection". */
function OfflineTileLine({ id, later }: { id: string; later: boolean | null }) {
  const t = useT();
  if (later === null) return <Text testID={`tender-method-${id}-offline`} className="text-sm text-muted-foreground">{t('tender.offline_tile')}</Text>;
  if (later) return <View testID={`tender-method-${id}-sent-later`} className="items-center">
    <Text className="text-center text-xs text-warning-text">{t('tender.sent_when_back_online')}</Text>
    <Text className="text-center text-xs text-warning-text">{t('tender.store_may_refuse')}</Text>
  </View>;
  return <Text testID={`tender-method-${id}-needs-connection`} className="text-sm text-muted-foreground">{t('tender.needs_a_connection')}</Text>;
}

// Only Complete sale can confirm a payment that is just filled in.
function hasFilledInPayment(sale: Sale): boolean {
  return sale.order.payments.some((leg) => countsTowardPaid(leg) && leg.takenAt === undefined && !sale.tenderHeld(leg.id));
}

/** Captured legs and legs in motion in ledger order excluding `plan.before`, or sliced from `plan.from` when `before` is absent. */
const rowsSince = (payments: readonly Leg[], plan: TenderPlan | null) => {
  const counted = payments.filter((leg) => countsTowardPaid(leg) || isInMotion(leg));
  const before = plan?.before;
  return (before ? counted.filter((leg) => !before.includes(leg.id)) : counted.slice(plan?.from ?? 0))
    .map((leg) => ({ title: leg.method, amountMinor: leg.amountMinor }));
};

export function TenderPane({ sale, state, dispatch, methods, ledger = true, back = true, backRequest, confirmVoid, beforeVoid, afterVoid, approveRelease, partialDriver, beforeTake, onTaken, completeOnPaid, offline, settlesLater, legNote, percentSplit, drivers, onOpenReaderSettings, pickList, physicalKeys = true, pinnedAction = false }: TenderPaneProps): JSX.Element | null {
  const formatMoney = useFormatMoney();
  const phone = useIsPhone();
  const [gridWidth, setGridWidth] = useState<number | undefined>();
  const [splitRowWidth, setSplitRowWidth] = useState<number | undefined>();
  const tileColumns = tenderTileColumns(phone, gridWidth);
  const { order, stage } = sale;
  useShortcutBlock(stage.kind === 'tender');
  const t = useT();
  const [reference, setReference] = useState('');
  const [refusal, setRefusal] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [saleChanged, setSaleChanged] = useState(false);
  const [terminal, setTerminal] = useState<Terminal | null>(null);
  const [unrecorded, setUnrecorded] = useState(false);
  const [held, setHeld] = useState(false);
  const [unavailableOpen, setUnavailableOpen] = useState(false);
  const [picking, setPicking] = useState(false);
  // A driver registered after the pane mounts (an SDK that starts late) gets its device tile on the registry's notice.
  const [, driversChanged] = useReducer((n: number) => n + 1, 0);
  useEffect(() => drivers?.subscribe(driversChanged), [drivers]);
  // A reader's answer can come after its payment is drawn: the entry it clears is pre-typed again.
  const [entryCleared, preTypeAgain] = useReducer((n: number) => n + 1, 0);
  const pending = useTakeInFlight(order.id);
  const voiding = useVoidInFlight(order.id);
  const send = (action: TenderAction) => { if (!pending) dispatch(action); };
  const mounted = useRef(false);
  const [slow, setSlow] = useState(false);
  const saving = useRef<{ promise: Promise<void>; timer: ReturnType<typeof setTimeout> } | null>(null);
  useLayoutEffect(() => {
    setSlow(false);
    return () => { clearTimeout(saving.current?.timer); saving.current = null; };
  }, [order.id]);
  // Tracking lives in the pane: a pane remounted during a save starts without the notice.
  const trackComplete = useCallback((complete: Sale['complete']) => {
    const promise = complete();
    if (saving.current) return;
    saving.current = { promise, timer: setTimeout(() => setSlow(true), SLOW_SAVE_MS) };
    const settle = () => {
      if (saving.current?.promise !== promise) return;
      clearTimeout(saving.current.timer);
      saving.current = null;
      setSlow(false);
    };
    void promise.then(settle, settle);
  }, []);
  const [approvals, setApprovals] = useState<Approval[]>([]);
  const outstanding = useRef(new Set<string>());
  useLayoutEffect(() => {
    mounted.current = true;
    const held = outstanding.current;
    return () => { mounted.current = false; for (const id of held) { held.delete(id); releaseTake(id); } };
  }, []);
  const balance = order.balanceDueMinor;
  // Its payments can only be checked, cancelled or voided: no new one is entered and nothing is completed.
  const settling = sale.settleOnly === true;
  const entering = balance > 0 && !settling;
  // What Take can still pay: pos caps a leg at the balance less the legs in motion (use-sale.ts addTender).
  // The split plan divides this amount too (TallyUI#1329).
  const dueNow = Math.max(0, balance - inMotionMinor(order.payments));
  const percentHeld = percentSplit === true && state.entryMode === 'percent';
  // Only an active plan ends percent entry (v2 tender-pane.tsx:776, !plan), so a used-up plan left in state keeps it open.
  const planActive = activePlan(state.plan, rowsSince(order.payments, state.plan).length, dueNow) !== null;
  const percentStale = (percentHeld && (planActive || Object.keys(state.pickedUnits).length > 0)) || (percentSplit !== true && state.entryMode === 'percent');
  // Leaving the tender stage ends the cancel-payment view (state adjusted while rendering, so it never outlives the stage).
  if (stage.kind !== 'tender' && cancelling) setCancelling(false);
  if (stage.kind !== 'tender' && saleChanged) setSaleChanged(false);
  if (stage.kind !== 'tender' && terminal) setTerminal(null);
  const scannedMinor = state.entryScanned ? state.entryMinor : null;
  const legsKey = order.payments.map((leg) => `${leg.id}:${legStatus(leg)}`).join(',');
  const lastLegsKey = useRef<string | null>(state.preTypedLegs ?? null);
  // The ledger changed (a leg taken or voided) and the entry is untouched: pre-type the next leg or plan share.
  // With no active plan (none set, or every share taken) the entry pre-types the balance and Take's hint names the cap
  // (row 500), or for untouched cash the amount line does (payMinor below); an active plan pre-types its share of dueNow (TallyUI#1329).
  useEffect(() => {
    const sameLegs = lastLegsKey.current === legsKey;
    if (state.entryDirty || percentHeld) return;
    lastLegsKey.current = legsKey;
    const rowsSinceFrom = rowsSince(order.payments, state.plan);
    const plan = activePlan(state.plan, rowsSinceFrom.length, dueNow);
    // Restoring an untouched entry also changes entryDirty. Don't erase the scan message by pre-typing it again.
    if (sameLegs && scannedMinor !== null && scannedMinor === (plan
      ? planLegs(plan, rowsSinceFrom.map(({ title, amountMinor }) => ({ title, minor: amountMinor })), dueNow).thisPaymentMinor : balance)) return;
    dispatch({ type: 'tender-recorded', rowsSinceFrom, balanceMinor: plan ? dueNow : balance, legsKey });
  }, [order.payments, legsKey, dueNow, balance, scannedMinor, state.entryDirty, state.plan, percentHeld, entryCleared, dispatch]);
  useLayoutEffect(() => { if (percentStale) dispatch({ type: 'set-entry-mode', mode: 'money' }); }, [percentStale, dispatch]);
  // An earlier pane's Send was recorded after it unmounted. A layout effect, so no key or Send meets the old entry.
  const takenEntry = useTakenEntry(stage, order.id);
  useLayoutEffect(() => {
    const note = takeTakenEntry(stage, order.id);
    if (!note) return;
    dispatch({ type: 'tender-started', paymentId: note.paymentId, units: note.units });
    // The pre-type above may have run for this payment already, so the next one is pre-typed here.
    const rowsSinceFrom = rowsSince(order.payments, state.plan);
    dispatch({ type: 'tender-recorded', rowsSinceFrom, balanceMinor: activePlan(state.plan, rowsSinceFrom.length, dueNow) ? dueNow : balance, legsKey });
  }, [takenEntry, stage, order.id, order.payments, legsKey, state.plan, dueNow, balance, dispatch]);
  useEffect(() => { setRefusal(false); setUnrecorded(false); setHeld(false); }, [legsKey]);
  useLayoutEffect(() => { setSaleChanged(false); }, [legsKey]);
  // ADR-090 gate 36c: once the store's legs cover the total, finalize refuses every till leg; name them and offer their void.
  const refused = tillLegsTheStoreRefuses(order);
  const goneLine = order.lineItems.some((line) => line.unavailable === true);
  const canComplete = !pending && balance === 0 && !order.payments.some(isInMotion) && refused.length === 0 && !goneLine;
  const closeTried = useRef<string | null>(null);
  useEffect(() => { if (!canComplete) closeTried.current = null; }, [canComplete]);
  // Once the cashier has taken full payment, closing means Done (v2 checkout-body.ts leaveOrCancel, monorepo#4026).
  const pressBack = () => {
    if (settling) return sale.cancelTender(); // the sale stays open to be parked, so nothing has to be cancelled first
    if (!cancelLegs(order).length) return sale.cancelTender();
    if (canComplete) {
      if (saving.current || (sale.saving && !sale.error)) return;
      // Saving with an error means a failed save, which Retry or the cancel view settles.
      if (!offline && !sale.saving && closeTried.current !== order.id && !hasFilledInPayment(sale)) {
        closeTried.current = order.id;
        trackComplete(sale.complete);
        return;
      }
    }
    // The finished order holds every payment here too, so there is nothing to void. And the sentence that sends the cashier
    // back to the sale must not lead to voiding: the payments stay on the sale (#3653).
    if (!cancelLegs(order, sale.heldElsewhere).length || sale.error === TENDER_GATE_NOT_ASKED) return sale.cancelTender();
    setCancelling(true);
  };
  const latest = useRef({ sale, state, dispatch, legsKey, pressBack, pending, cancelling, completeOnPaid, input: null as Parameters<Sale['addTender']>[0] | null });
  latest.current = { sale, state, dispatch, legsKey, pressBack, pending, cancelling, completeOnPaid, input: null };
  // The on-screen keypad's send while it shows (set just before the main return), else null: physical keys go nowhere.
  const keypadKeys = useRef<{ sendKey: (key: TenderKey, run?: true) => void; send: (action: TenderAction) => void; root: { current: unknown } } | null>(null);
  keypadKeys.current = null;
  const paneRoot = useRef<View>(null);
  // A digit from the physical keyboard reached the keypad, and since then only characters other than Space were typed: a
  // scanned code may end in a letter or a sign.
  const digitLast = useRef(false);
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof document === 'undefined') return;
    const inField = (target: EventTarget | null) => target instanceof HTMLElement && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT'
      || (target.hasAttribute('contenteditable') && target.getAttribute('contenteditable') !== 'false'));
    // A scan ends in Enter, which would press the focused tile or chip and lift the refusal. In capture: Pressable stops Enter.
    const onKeyDownCapture = (event: KeyboardEvent) => {
      if (event.key !== 'Enter') {
        const character = event.key?.length === 1 && event.key !== ' ';
        if (event.key !== undefined && !character && !event.ctrlKey && !event.metaKey && !event.altKey && !/^(Shift|Control|Alt|AltGraph|Meta|CapsLock|NumLock|Dead|Process|Unidentified)$/.test(event.key)) digitLast.current = false;
        return;
      }
      const root = keypadKeys.current?.root.current as Node | null | undefined;
      if (!digitLast.current || !latest.current.state.entryRefused || !root?.contains(event.target as Node) || inField(event.target)) return;
      event.preventDefault();
      event.stopPropagation();
    };
    const rootFor = (event: KeyboardEvent) => {
      if (event.isComposing || event.keyCode === 229 || event.ctrlKey || event.metaKey || event.altKey) return;
      const root = keypadKeys.current?.root.current as Node | null | undefined;
      if (!root || !(event.target instanceof Node) || !root.contains(event.target) || inField(event.target)) return;
      for (const overlay of Array.from(document.querySelectorAll('[role="dialog"],[role="alertdialog"]'))) if (!overlay.contains(root)) return;
      return root;
    };
    const digit = (key: string) => /^[0-9]$/.test(key);
    const runKey = (key: string) => {
      if (!keypadKeys.current) return;
      keypadKeys.current.sendKey(key as TenderKey, true);
      digitLast.current = true;
    };
    const keys = typedOrScanned({
      takesKey: event => digit(event.key) && !!rootFor(event),
      runKey, queueEnter: false,
      onStart: (at, midScan) => latest.current.dispatch({ type: 'run-start', at, midScan }),
      onEnd: (at, open) => latest.current.dispatch({ type: 'run-end', at, open }),
      onScan: () => keypadKeys.current?.send({ type: 'scan-read' }),
      onPendingPress: event => {
        const root = keypadKeys.current?.root.current as Node | null | undefined;
        if (!root?.contains(event.target as Node) || inField(event.target)) return;
        event.preventDefault();
        event.stopPropagation();
        keys.handOver();
      },
    });
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      const root = rootFor(event);
      if (!root) return;
      if (digit(event.key)) {
        keys.handled(event);
        if (keys.scanned()) return;
        keys.handOver();
        event.preventDefault();
        runKey(event.key);
        return;
      }
      const hosted = root.parentElement?.closest('[role="dialog"],[role="alertdialog"]') != null;
      let key: TenderKey;
      if (event.key === 'Backspace') key = 'backspace';
      else if (event.key === 'Delete' || (event.key === 'Escape' && !hosted)) key = 'clear';
      else return;
      event.preventDefault();
      keypadKeys.current?.sendKey(key);
      digitLast.current = false;
    };
    document.addEventListener('keydown', onKeyDownCapture, true);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      keys.stop();
      document.removeEventListener('keydown', onKeyDownCapture, true);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, []);
  const previousRequest = useRef(backRequest);
  useEffect(() => {
    if (Object.is(previousRequest.current, backRequest)) return;
    previousRequest.current = backRequest;
    const current = latest.current;
    if (backRequest !== undefined && current.sale.stage.kind === 'tender' && !current.pending && !current.cancelling) current.pressBack();
  }, [backRequest]);
  const snapshot = () => {
    const { sale: current, state: entry, legsKey: legs, input } = latest.current;
    return JSON.stringify([current.order.id, current.stage.kind, legs, current.order.balanceDueMinor, entry.methodId, entry.entryMinor, entry.entryMode, entry.entryDirty, entry.pickedUnits, entry.plan, input]);
  };
  const arm = useCompleteArm(stage, order.id);
  const taken = useCallback((id: string | null, units: TenderState['pickedUnits'], zeroDue = false) => {
    if (id === null) { setRefusal(true); return; }
    setRefusal(false);
    setReference('');
    dispatch({ type: 'tender-started', paymentId: id, units });
    if (!zeroDue) { try { onTaken?.(id); } catch { /* the leg stays taken */ } }
  }, [dispatch, onTaken]);
  // A collect settles after later renders: its outcome reports through the latest taken, so a fresh onTaken is the one called.
  const takenNow = useRef(taken);
  takenNow.current = taken;
  useLayoutEffect(() => {
    if (!approvals.length) return;
    setApprovals([]);
    for (const { orderId, frozen, input, units } of approvals) {
      if (!outstanding.current.has(orderId)) continue;
      try {
        if (!mounted.current || stage.kind !== 'tender' || sale.order.id !== orderId) continue;
        if (snapshot() !== frozen) setSaleChanged(true);
        else {
          let id: string | null;
          try { id = sale.addTender(input); } catch { id = null; }
          if (completeOnPaid && id !== null) setCompleteArm(stage, orderId, id);
          taken(id, units);
        }
      } finally { if (outstanding.current.delete(orderId)) releaseTake(orderId); }
    }
  }, [approvals, stage, sale, taken, completeOnPaid]);
  const offered = offeredMethods(methods, drivers);
  const driverOf = (descriptor: PaymentMethodDescriptor | null) => drivers ? driverForMethod(drivers, descriptor) : undefined;
  const blockedOf = offered.map((tile) => {
    if (tile.unavailable) return { tile, reason: tile.unavailable.message };
    const key = unavailableKey(driverOf(tile));
    return { tile, reason: key === null ? null : t(key, { title: tile.title }) };
  });
  const choosable = blockedOf.flatMap(({ tile, reason }) => reason === null ? [tile] : []);
  const unavailable = blockedOf.flatMap(({ tile, reason }) => reason === null ? [] : [{ tile, reason }]);
  // The till's own voids read manual methods only: sale.voidTender cannot give back what a reader charged.
  const tillMethods = offeredMethods(methods);
  // The pay-back plan and its method title read the sale's list, the one line removal and finalize use.
  const planMethods = sale.paymentMethods;
  const descriptorOf = (id: string) => offered.find((method) => method.id === id && !method.unavailable);
  const method = state.methodId ? descriptorOf(state.methodId) ?? null : null;
  // A device method collects on its provider's reader (collectTerminalLeg); Send waits for a connected reader.
  const driver = driverOf(method);
  const device = driver !== undefined;
  const driverStatus = useDriverStatus(driver);
  const ready = driverStatus.connection === 'connected' && driverStatus.reader !== null;
  // Read and clear the live arm before completing so only one mounted pane can use it.
  useEffect(() => {
    const current = latest.current.sale;
    const legId = readCompleteArm(current.stage, current.order.id)?.legId;
    if (legId == null || current.settleOnly || current.stage.kind !== 'tender') return;
    if (!completeOnPaid || !current.order.payments.some((leg) => leg.id === legId && (countsTowardPaid(leg) || isInMotion(leg)))) {
      setCompleteArm(current.stage, current.order.id, null);
      return;
    }
    // The open cancel-payment view keeps the arm for Keep taking payment.
    if (!canComplete || cancelling) return;
    if (hasFilledInPayment(current)) {
      setCompleteArm(current.stage, current.order.id, null);
      return;
    }
    setCompleteArm(current.stage, current.order.id, null, true);
    trackComplete(current.complete);
  }, [arm, canComplete, cancelling, legsKey, completeOnPaid, trackComplete]);
  if (stage.kind !== 'tender') return null;

  const percent = percentHeld && !percentStale;
  const percentRest = Math.max(0, balance - inMotionMinor(order.payments));
  const share = percent ? percentOfMinor(percentRest, state.entryMinor) : 0;
  // Cash nobody typed is how much to pay, not notes handed over: at most what can be paid now, and no change (#3165, #3163).
  // An amount set by the chip of a method without change (entryShare) is the same (#3173).
  const untouchedCash = !percent && (!state.entryDirty || state.entryShare === true) && method !== null && wireMethodOf(method) === 'cash';
  const payMinor = percent ? share : untouchedCash ? Math.min(state.entryMinor, percentRest) : null;
  const money = (minor: number) => formatMoney({ amount: minor, currency: order.currency }) ?? '';
  // ADR-072: change comes only from cash, so a non-cash method's `change: true` gives none (take() records no change for it).
  const givesChange = method !== null && wireMethodOf(method) === 'cash' && method.capabilities.change === true;
  // v2 split-payments #by-item greys out Pick items while the sale has a returned item; TallyUI's is a line with a negative quantity (a returned item) or a negative price.
  const hasReturn = order.lineItems.some((line) => line.unitPriceMinor < 0 || line.quantity < 0);
  // Picks are never charged on a return sale, whichever reducer drives the pane.
  const pick = state.plan || hasReturn || Object.keys(state.pickedUnits).length === 0 ? null : pickFigure(order, state.pickedUnits);
  const target = pick ? Math.min(pick.minor, balance - inMotionMinor(order.payments)) : balance;
  const partPick = pick !== null && target < balance;
  // ADR-094: the pane rounds exactly when addTender does: only on a store whose connector declares cashRounding, and only while no leg is in motion.
  const rounds = sale.capabilities?.cashRounding === true && inMotionMinor(order.payments) === 0;
  // ADR-094 item 7 (carry): a cash part pick rounds its target less the live entries; addTender rounds the leg, the pane shows the same figure.
  const pickRounding = rounds && method !== null && wireMethodOf(method) === 'cash' && method.capture.mode === 'manual' && method.defaults.rounding ? method.defaults.rounding : null;
  const entries = remainderEntriesMinor(order);
  const pickTarget = partPick ? roundedPickTarget(target, pickRounding, entries) : target;
  const entry = state.entryDirty && !untouchedCash ? state.entryMinor : pickTarget;
  // Digits that did not fit: the entry is worth 0 and nothing can be taken, a rest that rounds to nothing included.
  const entryRefused = state.entryRefused === true;
  const wholeDueMinor = tenderRounding(state, balance, method, entries).roundedDueMinor;
  // A rest that rounds to nothing takes no cash: the amount line keeps the share.
  const shareFigures = (minor: number) => tenderRounding({ entryMinor: minor, entryDirty: minor !== balance, share: wholeDueMinor > 0 }, balance, rounds ? method : null, entries);
  const figures = partPick ? tenderRounding({ entryMinor: entry, entryDirty: state.entryDirty }, pickTarget, null) : payMinor !== null ? shareFigures(payMinor) : tenderRounding(state, balance, rounds ? method : null, entries);
  // Promotion: a carried pick at the whole-settle due is taken as that settle (addTender), so it meets the settle's 16-entry cap.
  const promoted = partPick && pickRounding !== null && pickTarget === wholeDueMinor;
  // "Rounded from": a pick's own goods when its amount differs from them; a settle's balance.
  const roundedFrom = entryRefused ? null : promoted ? (pickTarget !== balance ? balance : null) : partPick ? (pickTarget !== target ? target : null) : figures.roundingMinor !== 0 ? balance : null;
  const cashNotPayable = rounds && pick === null && method !== null && wireMethodOf(method) === 'cash' && method.capture.mode === 'manual' && method.defaults.rounding
    && figures.roundingMinor === 0 && figures.appliedMinor < figures.roundedDueMinor
    ? nearestPayableCash(figures.entryMinor, method.defaults.rounding.incrementMinor) : null;
  const cashWaits = sale.capabilities?.cashRounding === true && inMotionMinor(order.payments) > 0 && method !== null
    && wireMethodOf(method) === 'cash' && method.capture.mode === 'manual' && method.defaults.rounding && (partPick
      ? nearestPayableCash(target, method.defaults.rounding.incrementMinor) !== null
      : figures.entryMinor > 0 && nearestPayableCash(Math.min(figures.entryMinor, balance - inMotionMinor(order.payments)), method.defaults.rounding.incrementMinor) !== null);
  // order-payload-shape.ts's 16-entry cap: a pick that would add an entry is refused once the sale has CASH_PICK_ENTRIES_MAX.
  const pickLimit = partPick && !promoted && pickTarget !== target && (order.cashRoundings ?? []).length >= CASH_PICK_ENTRIES_MAX;
  const pickRefused = (partPick && entry > 0 && (givesChange ? entry < pickTarget : entry !== pickTarget))
    || (pick !== null && !partPick && figures.appliedMinor > 0 && figures.appliedMinor < figures.roundedDueMinor);
  // Row 500: judged against the due less the legs in motion, as addTender records the leg's change.
  // ADR-094: a cash due rounded to nothing still settles the sale (v2 tender-pane.tsx:1062), where the store's connector declares cashRounding.
  const zeroDue = sale.capabilities?.cashRounding === true && !partPick && figures.roundedDueMinor === 0 && figures.roundingMinor !== 0
    && inMotionMinor(order.payments) === 0;
  // The 16-entry cap as addTender applies it: a settle that adds an entry is refused at 16; a write-off onto a leg with one is not.
  const lastCounted = writeOffLeg(order);
  const settleLimit = ((!partPick && sale.capabilities?.cashRounding === true && figures.roundingMinor !== 0) || (promoted && pickTarget !== balance))
    && (order.cashRoundings ?? []).length > CASH_PICK_ENTRIES_MAX
    && !(zeroDue && lastCounted !== undefined && (order.cashRoundings ?? []).some((e) => e.paymentId === lastCounted.id));
  // With no other method, a cash-only store frees an entry by voiding its latest rounded cash leg, which no later cash leg's entry blocks; a device method offered with its driver is another way; a method marked `unavailable` is not.
  const otherWay = offered.some((m) => !m.unavailable && !(wireMethodOf(m) === 'cash' && m.defaults.rounding));
  const lastRounded = order.payments.filter(countsTowardPaid).filter((leg) => leg.method === 'cash' && (order.cashRoundings ?? []).some((e) => e.paymentId === leg.id)).at(-1);
  const entryChange = zeroDue ? 0 : partPick ? changeMinor(figures.entryMinor, figures.appliedMinor, givesChange)
    : changeMinor(figures.entryMinor, Math.min(figures.appliedMinor, Math.max(0, balance - inMotionMinor(order.payments)) + figures.roundingMinor), givesChange);
  const left = dueNow + figures.roundingMinor - figures.appliedMinor;
  const noChange = !partPick && method !== null && !givesChange && figures.entryMinor > balance;
  // Take records only dueNow here (pos caps the leg), so the hint names it without blocking.
  const capped = !partPick && method !== null && !givesChange && dueNow > 0 && figures.entryMinor > dueNow;
  const cannotTake = entryRefused || (figures.appliedMinor <= 0 && !zeroDue) || (partPick && pickTarget === 0) || noChange || pickRefused || cashNotPayable !== null || cashWaits || pickLimit || settleLimit || (!partPick && balance - inMotionMinor(order.payments) <= 0) || percentStale || (percent && share === 0);
  const changeLeads = !cannotTake && entryChange > 0;
  // v2 tender-pane.tsx:405-410: the caption names the balance only when it differs from the figure shown.
  const balanceInCaption = settling || balance === 0 || figures.entryMinor !== balance;
  const rows = rowsSince(order.payments, state.plan).map(({ title, amountMinor }) => ({ title, minor: amountMinor }));
  const plan = activePlan(state.plan, rows.length, dueNow);
  const planned = plan ? planLegs(plan, rows, dueNow) : null;
  const counted = order.payments.filter(countsTowardPaid).length;
  const splitOn = state.splitView || plan !== null;
  // The pane does no pick arithmetic: the list's picks reach it through the shared reducer, as on the tablet bill.
  // A boolean, 0 or '' is no list: the common `cond && <Cart/>` and `n && <Cart/>` idioms yield them.
  // `state.plan === null` matches useTender's picker: the last leg of an even or fixed plan clears it (`tender-recorded`), so `state.plan === null` is true again once its legs are all taken.
  const pickOffered = pickList != null && typeof pickList !== 'boolean' && pickList !== 0 && pickList !== '' && state.splitView && state.plan === null && !plan && !percent && balance > 0;
  // Split closed, a plan set or percent entry: reopening starts on the keypad (state adjusted while rendering, as above).
  // sale.add works in tender, so a return line can arrive mid-split: the view goes back to the keypad and useTender drops the picks.
  if ((!pickOffered || hasReturn) && picking) setPicking(false);
  const pickView = pickOffered && picking && !hasReturn;
  // The reader line stays above the keypad, and above the pick list in the pick view.
  const readerLine = method && device && driver ? <ReaderConnection driver={driver} method={method} onOpenSettings={onOpenReaderSettings} disabled={pending || unavailableKey(driver) !== null} /> : null;
  // v2 tender-figures.ts: a typed part payment comes first, and the ways divide what is left after it.
  const typed = state.entryDirty && figures.appliedMinor > 0 && figures.appliedMinor < dueNow;
  const restMinor = dueNow - (typed ? (partPick ? target : figures.appliedMinor) : 0);
  const showPercentTile = percentSplit === true && pick === null && plan === null;
  const typeOn = !PERCENTS.includes(state.entryMinor); // v2 tender-pane.tsx:834-857 always has one percent chip pressed.
  const wayWidth = splitWayWidth(SPLIT_WAYS.length + (showPercentTile ? 1 : 0), splitRowWidth);
  const wayStyle = wayWidth === undefined ? undefined : { width: wayWidth, flexGrow: 0, flexShrink: 0, flexBasis: 'auto' as const };
  const thisPaymentMinor = planned ? planned.thisPaymentMinor : balance;
  // The chips name what can be paid now: a share that settles is the rounded due, as on the amount line (#3173).
  const dueMinor = partPick ? pickTarget : shareFigures(Math.min(thisPaymentMinor, dueNow)).entryMinor;
  const chips = !percent && givesChange ? quickTenderedAmounts(dueMinor, QUICK_CASH_STEPS.map((step) => step * 10 ** minorUnitDigits(order.currency))) : [];
  // v2 tender-pane.tsx:942-954: a method that gives no change gets one chip setting the entry to the due figure; hidden in percent entry, as v2 does.
  const balanceChip = method !== null && !givesChange && state.entryMode !== 'percent' && dueNow > 0 ? dueMinor : null;
  const unstamped = order.payments.filter((leg) => leg.takenAt === undefined && !sale.tenderHeld(leg.id));
  const [prefill] = unstamped;
  // startTender('external')'s one unstamped card leg for the rest, beside any kept taken or voided legs: its reference is edited in place.
  const cardReference = unstamped.length === 1 && prefill.method === 'external' && legStatus(prefill) === 'captured' && balance === 0;
  const hint = entryRefused ? '' : cashNotPayable ? (cashNotPayable.belowMinor === 0 ? t('pos_checkout.cash_not_payable_above', { above: money(cashNotPayable.aboveMinor) })
    : t('pos_checkout.cash_not_payable', { below: money(cashNotPayable.belowMinor), above: money(cashNotPayable.aboveMinor) }))
    : cashWaits ? t('pos_checkout.cash_waits_for_payment')
    : pickLimit ? t('pos_checkout.cash_pick_limit')
    : settleLimit ? (otherWay ? t('pos_checkout.cash_settle_limit')
      : lastRounded && voidableLeg(order, tillMethods, lastRounded) ? t('pos_checkout.cash_settle_limit_void', { amount: money(lastRounded.amountMinor) })
        : t('pos_checkout.cash_settle_limit_park', { amount: lastRounded ? money(lastRounded.amountMinor) : '' }))
    : percent ? (state.entryMinor > 100 ? t('pos_cart.percentage_max')
      : share === 0 ? t('pos_checkout.percent_takes_nothing', { percent: state.entryMinor, amount: money(percentRest) })
      : zeroDue || figures.roundingMinor !== 0 || figures.appliedMinor >= percentRest ? t('pos_checkout.percent_of_amount', { percent: state.entryMinor, amount: money(percentRest) })
      : t('pos_checkout.percent_of_amount_type', { percent: state.entryMinor, amount: money(percentRest) }))
    : partPick ? (pickTarget === 0 ? t('pos_checkout.pick_rounds_to_nothing')
    : pickRefused || entry === pickTarget ? t('pos_checkout.pick_amount_due', { amount: money(pickTarget) })
    : givesChange && entry > pickTarget ? (cannotTake ? '' : t('pos_checkout.change_due', { amount: money(entry - pickTarget) })) : '')
    : pickRefused ? t('pos_checkout.pick_amount_due', { amount: money(figures.roundedDueMinor) })
    : capped || (noChange && dueNow === balance) ? t('pos_checkout.no_change_for_method', { amount: money(dueNow), method: method?.title })
    : zeroDue ? ''
    : entryChange > 0 ? (cannotTake ? '' : t('pos_checkout.change_due', { amount: money(entryChange) }))
      : !cannotTake && figures.appliedMinor < dueNow && figures.entryMinor > 0 ? t('pos_checkout.part_payment_left', { left: money(left) }) : '';
  const refusedLegs = order.payments.filter((leg) => refused.includes(leg.id));
  const refusedMinor = refusedLegs.reduce((total, leg) => total + leg.amountMinor, 0);
  // A refused leg the till cannot void (held, or refund-only) leaves the sale only able to park (ADR-072 d3, amended 2026-11-22).
  const kept = refusedLegs.filter((leg) => !voidableLeg(order, tillMethods, leg));
  // A per-item pick rides on the terminal leg as its units (#1702); Send is blocked while the method's driver reports it unavailable (#1703).
  const sendBlocked = device && (!ready || unavailableKey(driver) !== null);
  // ADR-090 gate 36 (desk Q4): changeDueMinor counts locked legs; what they hold beyond the total is the store's refund due, never till change.
  const refundDueNow = refundDueMinor(order);
  // Match uvp2's finalizeOrder pay-back condition term for term.
  const cutsNow = payBackCuts(order, planMethods);
  const changeNow = tillChangeMinor(order, planMethods);
  const payBackRefusal = payBackRefused(t, money, order, planMethods, () => sale.readerPaymentTaken());
  const owesNothing = !payBackRefusal && changeNow <= 0 && !cutsNow?.length && refundDueNow === 0;
  // The order that finished this sale elsewhere has settled the payments it holds: no figure here may tell the till to hand that money out again.
  // Cash taken here that it does not hold is not settled, so its change still shows.
  const moneyOut = !sale.finishedElsewhere;
  const refundDue = moneyOut ? refundDueNow : 0, cuts = moneyOut ? cutsNow : null, tillChange = moneyOut ? changeNow : copyChangeMinor(order, sale.heldElsewhere), cannotPayBack = moneyOut ? payBackRefusal : null;

  // Cash without change hands over what the sale takes, so no change is stored that the till never shows (#3173).
  const cashMinor = partPick || givesChange ? figures.appliedMinor : Math.min(figures.appliedMinor, dueNow + figures.roundingMinor);

  function takeInput(method: PaymentMethodDescriptor) {
    const tender = tenderOf(method);
    // No pick stands (a plan is set, or nothing is picked): the leg carries no units. Otherwise it carries the picks that stand (pickFigure), never the raw ones.
    const units = pick === null ? {} : { units: pick.picks };
    return tender.method === 'cash'
      ? { ...tender, ...units, amountMinor: partPick ? target : givesChange ? figures.entryMinor : cashMinor, ...(partPick ? { tenderedMinor: entry, ...(method.capture.mode === 'manual' && method.defaults.rounding ? { rounding: method.defaults.rounding } : {}) } : {}),
        ...(!partPick && method.capture.mode === 'manual' && method.defaults.rounding ? { rounding: method.defaults.rounding } : {}) }
      : { ...tender, ...units, amountMinor: partPick ? target : figures.appliedMinor, ...(reference ? { reference } : {}) };
  }

  // addTender records an external leg capped at the balance less the legs in motion; the reader is asked for that amount.
  function externalMinor(method: PaymentMethodDescriptor): number {
    return Math.min(takeInput(method).amountMinor, dueNow);
  }
  if (method && (beforeTake || pending)) latest.current.input = takeInput(method);

  /** Send: one pending leg through sale.collectTerminalLeg, which owns every write to it; the take claim holds until the collect settles, even past an unmount. */
  async function collect(deviceMethod: PaymentMethodDescriptor, retry?: Terminal) {
    function retryFits(currentOrder: Sale['order'], { amountMinor, units }: Terminal) {
      const due = Math.max(0, currentOrder.balanceDueMinor - inMotionMinor(currentOrder.payments));
      if (amountMinor > due) return false;
      if (!units) return true;
      if (currentOrder.lineItems.some((line) => line.unitPriceMinor < 0 || line.quantity < 0)) return false;
      const current = pickFigure(currentOrder, units);
      return current !== null && Object.entries(units).every(([id, n]) => current.picks[id] === n) && Math.min(current.minor, due) === amountMinor;
    }
    if (retry && !retryFits(order, retry)) { setRefusal(true); return; }
    const reader = driverStatus.reader;
    if (!driver || !ready || !reader || pending || voiding) return;
    const orderId = order.id;
    const { amountMinor, units: sent } = retry ?? takeInput(deviceMethod);
    const picked = retry ? state.pickedUnits : sent;
    function putPickBack() {
      if (!sent || !picked) return;
      for (const lineId of Object.keys(sent)) {
        if (!Object.hasOwn(picked, lineId)) continue;
        const units = picked[lineId];
        dispatch({ type: 'set-split-units', lineId, units, unpaidUnits: units });
      }
    }
    // The view shows the recorded, capped amount.
    const shownMinor = retry?.amountMinor ?? externalMinor(deviceMethod);
    const frozen = beforeTake ? snapshot() : '';
    if (!claimTake(orderId)) return;
    setCompleteArm(stage, orderId, null);
    try {
      setUnrecorded(false);
      setHeld(false);
      if (beforeTake) {
        let answer: boolean;
        try { answer = await beforeTake({ methodId: deviceMethod.id, amountMinor: shownMinor }); } catch { answer = false; }
        if (answer !== true || !mounted.current) return;
        if (snapshot() !== frozen) { setSaleChanged(true); return; }
        if (retry && !retryFits(latest.current.sale.order, retry)) { setRefusal(true); return; }
      }
      let cancelPressed = false; // this Send's own Cancel; Try again starts another
      setTerminal({ phase: 'collecting', amountMinor: shownMinor, ...(sent ? { units: sent } : {}), outcome: null, failureReason: null, method: deviceMethod, driver, cancel: () => { cancelPressed = true; } });
      let result: Awaited<ReturnType<Sale['collectTerminalLeg']>>;
      try { result = await latest.current.sale.collectTerminalLeg({ driver, method: deviceMethod, amountMinor, transport: reader.transport, cancelRequested: () => cancelPressed, ...(sent ? { units: sent } : {}) }); }
      catch {
        // collectTerminalLeg never throws, but a host's wrapped sale can: end on the failed view so the cashier has a way out, and put the pick back as on a decline (#1702).
        if (mounted.current) putPickBack();
        if (mounted.current) setTerminal((current) => current && { ...current, phase: 'final', outcome: 'failed', failureReason: null });
        return;
      }
      // The leg is already written by the core; an unmounted pane only drops its view.
      const recorded = result.outcome === 'captured' || result.outcome === 'authorized';
      if (recorded && latest.current.completeOnPaid) setCompleteArm(stage, orderId, result.legId);
      if (!mounted.current) {
        if (recorded && result.legId !== null) leaveTakenEntry(stage, { orderId, paymentId: result.legId, units: sent ?? {} });
        return;
      }
      // The leg is reported to onTaken even if the stage changed meanwhile: the money was taken on the reader.
      if (recorded) { setTerminal(null); takenNow.current(result.legId, sent ?? {}); preTypeAgain(); }
      else if (result.outcome === 'failed' || result.outcome === 'voided') {
        const outcome = result.outcome;
        // Put the pick back for Choose another way (#1702). Try again uses the original units even if the pick changes.
        putPickBack();
        setTerminal((current) => current && { ...current, phase: 'final', outcome, failureReason: result.failureReason });
      } else if (result.outcome === 'refused') { setTerminal(null); setRefusal(!latest.current.sale.finishedElsewhere); } // that sentence says why
      else if (result.outcome === 'held') { setTerminal(null); setHeld(true); }
      else { setTerminal(null); if (!PARTIAL_REASONS.includes(result.failureReason)) setUnrecorded(true); }
    } finally { releaseTake(orderId); }
  }

  function take() {
    if (method && device) { void collect(method); return; }
    if (!method || pickRefused || pending || voiding) return;
    setCompleteArm(stage, order.id, null);
    if (saleChanged) setSaleChanged(false);
    const input = latest.current.input ?? takeInput(method);
    if (!beforeTake || zeroDue) {
      const id = sale.addTender(input);
      if (completeOnPaid && id !== null) setCompleteArm(stage, order.id, id);
      return taken(id, pick === null || zeroDue ? {} : pick.picks, zeroDue);
    }
    const frozen = snapshot();
    if (!claimTake(order.id)) return;
    void (async () => {
      let answer: boolean;
      try { answer = await beforeTake({ methodId: method.id, amountMinor: tenderOf(method).method === 'cash' ? cashMinor : externalMinor(method) }); }
      catch { answer = false; }
      if (answer !== true || !mounted.current) { releaseTake(order.id); return; }
      outstanding.current.add(order.id);
      setApprovals((previous) => [...previous, { orderId: order.id, frozen, input, units: pick === null ? {} : pick.picks }]);
    })();
  }

  const alternate = terminal ?
    <TerminalLegView amountMinor={terminal.amountMinor} currency={order.currency} phase={terminal.phase} outcome={terminal.outcome}
      failureReason={terminal.failureReason === 'coupon_carry_stale' && sale.finishedElsewhere ? 'finished_elsewhere' : terminal.failureReason}
      method={terminal.method} driver={terminal.driver} onChooseAnother={() => setTerminal(null)}
      onCancel={() => {
        setTerminal((current) => current && { ...current, phase: 'cancelling' });
        // Before the reader is asked, collectTerminalLeg sees the press and voids the leg; after that the collect's own cancelled result ends it.
        terminal.cancel();
        void terminal.driver.cancel?.().catch(() => { /* the reader's own result still settles the collect */ });
      }}
      onRetry={() => { setTerminal(null); void collect(terminal.method, terminal); }} /> : cancelling ?
    <CancelPaymentView sale={sale} methods={methods} beforeVoid={beforeVoid} afterVoid={afterVoid} onClose={() => setCancelling(false)} onRefused={() => {
      const current = latest.current.sale;
      refuseCancel(current.stage, current.order.id);
      setCancelling(false);
    }} /> : null;

  // Backspace on untouched cash starts from the amount on the line, which can differ from the pre-typed balance.
  // So does a digit after the chip of a method without change (entryShare); untouched cash nobody set is replaced.
  let firstKey = true; // Several queued digits can arrive before the next render.
  const sendKey = (key: TenderKey, run?: true) => {
    if (firstKey && (key === 'backspace' || (key !== 'clear' && state.entryShare)) && untouchedCash && figures.entryMinor !== state.entryMinor) {
      send({ type: 'set-entry', minor: figures.entryMinor, ...(run && { run }) });
    }
    firstKey = false;
    send({ type: 'key', key, ...(run && { run }) });
  };
  if (!alternate && physicalKeys && entering && !pickView) keypadKeys.current = { sendKey, send, root: paneRoot };
  const takeBlock = !alternate && entering && (method || refusal || unrecorded || (held && !ledger)) ? <>
    {refusal ? <Text accessibilityRole="alert" className="text-destructive">{t('tender.not_taken')}</Text> : null}
    {unrecorded ? <Text accessibilityRole="alert" testID="tender-terminal-unrecorded" className="text-destructive">{t('pos_checkout.terminal_unrecorded')}</Text> : null}
    {/* When the pane renders its own ledger, the ledger's line says it, so the pane says nothing more. */}
    {held && !ledger ? <Text accessibilityRole="alert" testID="tender-terminal-held" className="text-destructive">{t('pos_checkout.server_leg_unknown')}</Text> : null}
    {method ? <Pressable testID="tender-take" accessibilityRole="button" aria-busy={pending || undefined} disabled={cannotTake || pending || voiding || sendBlocked}
      onPress={take} {...ignoreHeldEnterProps()} className={cn('rounded-md bg-primary px-4 py-3', (cannotTake || sendBlocked) && 'opacity-50')}>
      <Text className="text-center font-semibold text-primary-foreground">{t(device ? 'pos_checkout.send_amount_to' : 'pos_checkout.take_amount_in', { amount: money(entryRefused ? 0 : tenderOf(method).method === 'cash' ? cashMinor : externalMinor(method)), method: method.title })}</Text>
    </Pressable> : null}
  </> : null;
  const completion = alternate ? null : <>
    {settling ? null : <Pressable testID="tender-complete" accessibilityRole="button" disabled={!canComplete} onPress={() => trackComplete(sale.complete)} {...ignoreHeldEnterProps()}
      className={cn('rounded-md bg-primary px-4 py-3', !canComplete && 'opacity-50')}>
      <Text className="text-center font-semibold text-primary-foreground">{t(completeOnPaid && arm?.tried && sale.error ? 'tender.retry_complete' : 'tender.complete_sale')}</Text>
    </Pressable>}
    {/* complete()'s refusal in the headline's own words is not said twice. */}
    {sale.error && sale.error !== sale.finishedElsewhere && !(settling && [SALE_SETTLE_ONLY, SALE_SETTLE_ONLY_PARK].includes(sale.error)) && saleErrorText(t, sale.error) !== payBackRefusal ? <Text accessibilityRole="alert" className="text-destructive">{saleErrorText(t, sale.error)}</Text> : null}
    {slow && !sale.canContinue ? <Text accessibilityRole="alert" testID="tender-slow-save" className="text-foreground">{t('tender.slow_save')}</Text> : null}
    {sale.canContinue ? <>
      <Text className="text-foreground">{t('tender.stored_will_send')}</Text>
      <Pressable accessibilityRole="button" onPress={() => sale.continueSale()} className="rounded-md bg-primary px-4 py-3">
        <Text className="text-center font-semibold text-primary-foreground">{t('tender.continue')}</Text>
      </Pressable>
    </> : null}
  </>;
  // Above every view, so it stays where it is when the view changes. The reader view has a Cancel, no Void. It tells; only Send to a reader is refused, by the sale.
  const finishedElsewhere = sale.finishedElsewhere ? <Text accessibilityRole="alert" testID="tender-finished-elsewhere" className="text-destructive">
    {terminal && sale.finishedElsewhere === SALE_FINISHED_ELSEWHERE_IN_MOTION ? t('tender.finished_elsewhere_cancel') : saleErrorText(t, sale.finishedElsewhere)}
  </Text> : null;
  const notice = finishedElsewhere ?? (settling ? <Text accessibilityRole="alert" testID="tender-settle-only" className="text-destructive">{saleErrorText(t, settleOnlySentence(order))}</Text> : null);
  const content = alternate ?? <>
    <View testID="tender-headline" className="items-center gap-1">
      <View className="flex-row flex-wrap items-center justify-center gap-2">
        <Text testID="tender-caption" className="text-xs uppercase tracking-wide text-muted-foreground">
          {order.paidMinor > 0 ? t('pos_checkout.remaining') : t('pos_checkout.to_pay')}
          {balanceInCaption ? <>{' '}<Text testID="tender-balance">{money(balance)}</Text></> : null}
        </Text>
        {entering ? <Pressable testID="tender-split-chip" accessibilityRole="button" disabled={pending} aria-pressed={splitOn} className={chip(splitOn)}
          onPress={() => {
            if (splitOn) {
              send({ type: 'clear-plan', balanceMinor: balance });
              for (const lineId of Object.keys(state.pickedUnits)) send({ type: 'set-split-units', lineId, units: 0, unpaidUnits: 0 });
            } else send({ type: 'open-split' });
          }}>
          <Text className={chipText(splitOn)}>{t('pos_checkout.split')}</Text>
        </Pressable> : null}
        {offline ? <Text testID="tender-offline" className="text-xs text-warning-text">{t('tender.offline_tile')}</Text> : null}
      </View>
      {/* #1955 Q2/Q3: paid, not yet completed: PaidHeadline makes the change (or Paid in full) the hero, as v2's paid screen
          headline, and lists a split's counted legs under it; never Paid in full while a pay-back or refund-due line shows:
          money is still owed back. Neither when the pay-back is refused: the sale cannot finish as it stands. On a sale finished
          elsewhere the change is the line below, never the headline. */}
      {cannotPayBack ? <Text testID="tender-pay-back-refused" role="alert" className="text-center text-destructive">{cannotPayBack}</Text>
        : balance === 0 && ((moneyOut && tillChange > 0) || owesNothing)
        ? <PaidHeadline change={moneyOut && tillChange > 0 ? money(tillChange) : undefined}
          tenders={order.payments.filter(countsTowardPaid).map((leg) => ({ key: leg.id, title: legTitle(methods, leg) ?? leg.methodId ?? leg.method, amount: money(leg.amountMinor) }))} /> : null}
      {order.paidMinor > 0 ? <Text testID="tender-paid" className="text-sm text-muted-foreground">{t('pos_checkout.paid_of_total', { paid: money(order.paidMinor), total: money(order.totalMinor) })}</Text> : null}
      {(balance > 0 || !moneyOut) && tillChange > 0 ? <Text testID="tender-change" className="text-lg font-semibold text-success">{t('pos_checkout.change_due', { amount: money(tillChange) })}</Text> : null}
      {cuts?.map((cut, index) => <Text key={cut.paymentId} testID={`tender-pay-back-${index}`} className="text-lg font-semibold text-foreground">{payBackLine(t, money, cut, order, planMethods)}</Text>)}
      {refundDue > 0 ? <Text testID="tender-refund-due" className="text-lg font-semibold text-foreground">{t('pos_checkout.refund_due', { amount: money(refundDue) })}</Text> : null}
    </View>

    {entering ? <View testID="tender-figure" className="items-center gap-1">
      {changeLeads ? <>
        <Text testID="tender-entry-hint" className="text-4xl font-bold text-success">{hint}</Text>
        <Text testID="tender-tendered-line" className="min-h-6 text-sm text-muted-foreground">{t('pos_checkout.tendered')} <Text testID="tender-entry-amount" className="font-semibold text-foreground">{money(figures.entryMinor)}</Text>{order.totalMinor !== balance ? ` ${t('pos_checkout.total_after_tendered', { total: t('common.total'), amount: money(order.totalMinor) })}` : ''}</Text>
        {roundedFrom !== null ? <Text className="text-sm text-muted-foreground">{t('pos_checkout.rounded_from', { amount: money(roundedFrom) })}</Text> : null}
      </> : <>
        <Text testID="tender-entry-amount" className={cn('text-4xl font-bold text-foreground', !state.entryDirty && 'opacity-70')}>{money(figures.entryMinor)}</Text>
        {roundedFrom !== null ? <Text className="text-sm text-muted-foreground">{t('pos_checkout.rounded_from', { amount: money(roundedFrom) })}</Text> : null}
        <Text testID="tender-entry-hint" className={cn('min-h-6 text-center text-sm', noChange || capped || pickRefused || cashWaits || pickLimit || settleLimit ? 'text-warning-text' : 'text-muted-foreground')}>{hint}</Text>
      </>}
      {entryRefused ? <Text role="alert" testID="tender-entry-refused" className="text-destructive">{t('tender.entry_too_large')}</Text>
        : state.entryScanned ? <Text role="alert" testID="tender-entry-scanned" className="text-destructive">{saleErrorText(t, READ_AS_SCAN_CHECK)}</Text> : null}
    </View> : null}

    {ledger || settling ? <TenderLedger sale={sale} methods={methods} confirmVoid={confirmVoid} beforeVoid={beforeVoid} afterVoid={afterVoid} approveRelease={approveRelease} partialDriver={partialDriver} drivers={drivers} legNote={legNote} /> : null}

    {/* cardReference holds only for an external leg; the edit keeps that leg's method and its own methodId. A sale finished as another order takes no edit. */}
    {!settling && cardReference && !device && !sale.finishedElsewhere ? <FontTextInput accessibilityLabel={t('tender.terminal_reference')} placeholder={t('tender.terminal_reference')} maxLength={REFERENCE_MAX}
      value={prefill.reference ?? ''} onChangeText={(text) => sale.setTender({ method: 'external', ...(prefill.methodId !== undefined ? { methodId: prefill.methodId } : {}), amountMinor: prefill.amountMinor, reference: text })}
      className="rounded-md border border-border px-3 py-2 text-foreground" /> : null}

    {entering ? <View testID="tender-entry" className={cn('gap-3', !pickView && 'grow')}>
      <View testID="tender-methods" className="w-full gap-2" onLayout={(e) => { const next = Math.round(e.nativeEvent.layout.width); setGridWidth((prev) => (prev === next ? prev : next)); }}>
        {Array.from({ length: Math.ceil(choosable.length / tileColumns) }, (_, row) => (
          <View key={row} className="flex-row gap-2">
            {Array.from({ length: tileColumns }, (_, column) => {
              const tile = choosable[row * tileColumns + column];
              if (!tile) return <View key={column} className="min-w-0 flex-1" />;
              const selected = tile.id === state.methodId;
              const Icon = tile.kind === 'cash' ? CashRegisterIcon : CreditCardIcon;
              const tileDevice = driverOf(tile);
              return <View key={tile.id} className="min-w-0 flex-1">
                <Pressable key={tile.id} testID={`tender-method-${tile.id}`} accessibilityRole="button" accessibilityState={{ selected: tile.id === state.methodId }}
                  // react-native-web does not render accessibilityState.selected.
                  disabled={pending} aria-selected={tile.id === state.methodId}
                  onPress={() => send({ type: 'pick-method', methodId: tile.id, prefillMinor: !entryRefused && (state.view === 'amount' || state.entryMode === 'percent') ? state.entryMinor : thisPaymentMinor, readerId: null })}
                  className={cn('min-h-16 items-center justify-center gap-1 rounded-md border bg-card px-2 py-2', selected ? 'border-primary bg-muted' : 'border-border')}>
                  <Icon size={20} testID={`tender-method-${tile.id}-icon`} />
                  <Text numberOfLines={2} className="text-center font-semibold text-foreground">{tile.title}</Text>
                  {tileDevice ? <DeviceTileStatus id={tile.id} driver={tileDevice} selected={selected} /> : null}
                  {offline ? <OfflineTileLine id={tile.id} later={settlesLater ? settlesLaterSafe(settlesLater, tile) : null} /> : null}
                </Pressable>
              </View>;
            })}
          </View>
        ))}
      </View>
      {unavailable.length > 0 ? <>
        <Pressable testID="tender-unavailable-toggle" accessibilityRole="button" aria-expanded={unavailableOpen} disabled={pending}
          onPress={() => setUnavailableOpen((open) => !open)} className="min-h-11 flex-row items-center justify-center gap-1 self-center px-2">
          <Text className="text-center text-sm text-muted-foreground" numberOfLines={2}>{unavailable.length === 1
            ? t('pos_checkout.method_not_available_right_now', { method: unavailable[0].tile.title })
            : t('pos_checkout.not_available_right_now_n', { n: unavailable.length })}</Text>
          <View style={unavailableOpen ? { transform: [{ rotate: '180deg' }] } : undefined}><ChevronDownIcon size={16} className="text-muted-foreground" /></View>
        </Pressable>
        {unavailableOpen && unavailable.map(({ tile, reason }) => {
          const Icon = tile.kind === 'cash' ? CashRegisterIcon : CreditCardIcon;
          return <View key={tile.id} testID={`tender-unavailable-${tile.id}`} className="flex-row items-center gap-2 rounded-md bg-muted p-2">
            <Icon size={20} /><Text className="text-sm text-foreground">{tile.title}</Text>
            <Text testID={`tender-unavailable-${tile.id}-reason`} className="flex-1 text-sm text-muted-foreground">{reason}</Text>
          </View>;
        })}
      </> : null}
      {planned ? <Text testID="tender-plan" className="text-sm text-muted-foreground">{t('pos_checkout.n_of_ways', { n: planned.label.n, ways: planned.label.ways })}</Text> : null}
      {method && wireMethodOf(method) === 'external' && !device ? <FontTextInput accessibilityLabel={t('tender.terminal_reference')} placeholder={t('tender.terminal_reference')} maxLength={REFERENCE_MAX}
        value={reference} onChangeText={setReference} editable={!pending} className="rounded-md border border-border px-3 py-2 text-foreground" /> : null}
      {state.splitView && !plan ? percent ? <>
        <Text testID="tender-percent-heading" className="text-center text-sm text-muted-foreground">{t('pos_checkout.percent_of_the_rest')}</Text>
        <View testID="tender-percent-chips" className="flex-row flex-wrap justify-center gap-2">
          {PERCENTS.map((value) => {
            const on = state.entryMinor === value;
            return <Pressable key={value} testID={`tender-percent-${value}`} accessibilityRole="button" aria-pressed={on} disabled={pending}
              onPress={() => send({ type: 'set-entry', minor: value })} className={chip(on)}>
              <Text className={chipText(on)}>{t('pos_checkout.split_percent_value', { percent: value })}</Text>
            </Pressable>;
          })}
          <Pressable testID="tender-percent-type" accessibilityRole="button" aria-pressed={typeOn} disabled={pending}
            onPress={() => send({ type: 'set-entry', minor: 0 })} className={chip(typeOn)}>
            <Text className={chipText(typeOn)}>{t('pos_checkout.percent_type')}</Text>
          </Pressable>
        </View>
      </> : <>
        <Text testID="tender-split-heading" className="text-center text-sm text-muted-foreground">
          {typed ? t('pos_checkout.after_this_payment', { amount: money(restMinor) }) : t('pos_checkout.split_the_rest')}
        </Text>
        {/* v2 tender-pane.tsx:783-795 keeps one row that scrolls sideways, never a second row. This supersedes the wrap of #1478. */}
        <View className="w-full" onLayout={(e) => { const next = Math.round(e.nativeEvent.layout.width); setSplitRowWidth((prev) => (prev === next ? prev : next)); }}>
        <ScrollView testID="tender-split-ways" horizontal showsHorizontalScrollIndicator={false}
          keyboardShouldPersistTaps="handled" contentContainerClassName="grow gap-2">
          {showPercentTile ? <View className="min-w-28 flex-1" style={wayStyle}>
            <Pressable testID="tender-percent" accessibilityRole="button" disabled={pending} onPress={() => send({ type: 'set-entry-mode', mode: 'percent' })}
              className="min-h-16 items-center justify-center gap-1 rounded-md border border-border bg-card px-2 py-2">
              <Text className="font-semibold text-foreground">{t('pos_checkout.percent_tile')}</Text>
              <Text className="text-sm text-muted-foreground">{t('pos_checkout.percent_tile_sub')}</Text>
            </Pressable>
          </View> : null}
          {SPLIT_WAYS.map((count) => <View key={count} className="min-w-28 flex-1" style={wayStyle}>
            <Pressable testID={`tender-split-even-${count}`} accessibilityRole="button" disabled={pending}
              onPress={() => send({ type: 'set-plan', balanceMinor: dueNow, plan: typed
                ? { kind: 'fixed', firstMinor: figures.appliedMinor, title: null, thenWays: count, from: counted, before: order.payments.map((leg) => leg.id) }
                : { kind: 'even', ways: count, from: counted, before: order.payments.map((leg) => leg.id) } })}
              className="min-h-16 items-center justify-center gap-1 rounded-md border border-border bg-card px-2 py-2">
              <Text className="font-semibold text-foreground">{t('pos_checkout.n_ways', { ways: count })}</Text>
              <Text className="text-sm text-muted-foreground">{t('pos_checkout.amount_each', { amount: money(evenSplitShareMinor(restMinor, count)) })}</Text>
            </Pressable>
          </View>)}
        </ScrollView></View>
        {/* A plain button whose label names the action (v2's Pick items / Back to keypad); no aria-pressed, which would contradict the label. */}
        {pickOffered ? <Pressable testID="tender-pick-items" accessibilityRole="button" disabled={pending || hasReturn}
          onPress={() => setPicking(!pickView)} className={cn(button, hasReturn && 'opacity-50', pickView && 'border-primary bg-muted')}>
          <Text className="text-center font-semibold text-foreground">{t(pickView ? 'pos_checkout.back_to_keypad' : 'pos_checkout.pick_items')}</Text>
        </Pressable> : null}
      </> : null}
      {pickView ? <>{readerLine}<View testID="tender-pick-list">{pickList}</View></> : <>
      {/* v2's quick chips carry no on-state (v2 tender-pane.tsx:937-964). */}
      {chips.length || balanceChip !== null || cashNotPayable || pick !== null ? <View testID="tender-quick" className="flex-row flex-wrap justify-center gap-2">
        {pick !== null ? order.lineItems.map((line) => {
          const lineId = line.id;
          if (!Object.hasOwn(pick.picks, lineId)) return null;
          const units = pick.picks[lineId];
          return <View key={lineId} testID={`tender-picked-${lineId}`} className={cn(chip(false), 'min-h-[46px] max-w-full gap-2 pr-0')}>
            <Text className={cn(chipText(false), 'min-w-0 shrink')} numberOfLines={1}>{t('pos_checkout.units_of_name', { units, name: line.name })}</Text>
            <Pressable testID={`tender-picked-${lineId}-remove`} accessibilityRole="button" accessibilityLabel={t('common.remove')} disabled={pending}
              onPress={() => send({ type: 'set-split-units', lineId, units: 0, unpaidUnits: 0 })}
              className="min-h-11 min-w-11 items-center justify-center border-l border-border">
              <XIcon size={16} className="text-foreground" />
            </Pressable>
          </View>;
        }) : null}
        {pick !== null && order.display.discountMinor > 0 ? <Text testID="tender-discount-note" className="w-full text-center text-xs text-muted-foreground">
          {t('pos_checkout.prices_include_discount')}
        </Text> : null}
        {cashNotPayable ? [cashNotPayable.belowMinor, cashNotPayable.aboveMinor].filter((minor) => minor !== 0).map((minor) => <Pressable key={minor}
          testID={minor === cashNotPayable.belowMinor ? 'tender-payable-below' : 'tender-payable-above'} accessibilityRole="button" onPress={() => {
            if (percent) send({ type: 'set-entry-mode', mode: 'money' });
            send({ type: 'set-entry', minor });
          }} className={chip(false)}>
          <Text className={chipText(false)}>{money(minor)}</Text>
        </Pressable>) : null}
        {/* v2 tender-pane.tsx:937-964 shows the steps, then Exact last. */}
        {chips.slice(1).concat(chips.slice(0, 1)).map((minor) => <Pressable key={minor} testID={minor === chips[0] ? 'tender-quick-exact' : `tender-quick-${minor}`} accessibilityRole="button"
          onPress={() => send({ type: 'set-entry', minor })} className={chip(false)}>
          <Text className={chipText(false)}>{minor === chips[0] ? t('pos_checkout.exact_amount', { amount: money(minor) }) : money(minor)}</Text>
        </Pressable>)}
        {balanceChip !== null ? <Pressable testID="tender-quick-balance" accessibilityRole="button"
          onPress={() => send({ type: 'set-entry', minor: balanceChip, share: true })} className={chip(false)}>
          <Text className={chipText(false)}>{plan ? t('pos_checkout.exact_amount', { amount: money(balanceChip) })
            : figures.entryMinor === balanceChip && (state.entryDirty || dueNow === balance) ? t('pos_checkout.full_balance_label') : t('pos_checkout.full_balance', { amount: money(balanceChip) })}</Text>
        </Pressable> : null}
      </View> : null}
      {readerLine}
      <View testID="tender-keypad-room" className="grow">
        <Keypad testID="tender-keypad" fit="shrink" rows={keypadRows(t)} onPress={(name) => sendKey(name as TenderKey)} />
      </View>
      </>}
      {!pinnedAction ? takeBlock : null}
    </View> : null}

    {saleChanged ? <Text accessibilityRole="alert" testID="tender-sale-changed" className="text-destructive">{t('tender.sale_changed')}</Text> : null}
    {refused.length > 0 ? <>
      <Text testID="tender-store-holds" className="text-foreground">{kept.length ? t('pos_checkout.store_holds_park', { amount: money(kept.reduce((total, leg) => total + leg.amountMinor, 0)) })
        : t('pos_checkout.store_holds_payment', { amount: money(refusedMinor) })}</Text>
      {refusedLegs.filter((leg) => !heldTillLeg(order, leg)).map((leg) => voidableLeg(order, tillMethods, leg)
        ? <Pressable key={leg.id} testID={`tender-leg-${leg.id}-refused-void`} accessibilityRole="button" disabled={pending || (sale.isEarlierCash(leg.id) && voiding)} onPress={async () => {
          if (!sale.isEarlierCash(leg.id) || refusalOf(sale, leg.id)) { voidLeg(sale, leg.id); return; }
          if (!claimVoid(order.id, leg.id)) return;
          try {
            if (beforeVoid) {
              try { if (await beforeVoid(leg) === false) return; } catch { return; }
            }
            const voided = await voidLeg(sale, leg.id);
            try { if (beforeVoid) afterVoid?.(leg, voided); } catch { /* the host reports its own error */ }
          } finally { releaseVoid(order.id, leg.id); }
        }} className={button}>
          <Text className="text-center text-foreground">{t('pos_checkout.cancel_payment')}</Text>
        </Pressable>
        : <Text key={leg.id} testID={`tender-leg-${leg.id}-refused-refund`} className="text-foreground">{cancelLine(t, money, leg, legDescriptor(tillMethods, leg), false, leg.amountMinor, legTitle(methods, leg))}</Text>)}
    </> : null}
    {goneLine && moneyOut ? <Text testID="tender-line-unavailable" className="text-destructive">{t({ remove: 'pos_checkout.line_unavailable', discard: 'pos_checkout.line_unavailable_discard', cancel_payment: 'pos_checkout.line_unavailable_cancel' }[goneLineWayOut(order) ?? 'remove'])}</Text> : null}
    <DiscardPayBack sale={sale} testID="tender-discard-pay-back" />
    {!pinnedAction || balance > 0 || settling ? completion : null}
    {back ? <Pressable accessibilityRole="button" disabled={pending} onPress={pressBack} className={button}><Text className="text-center text-foreground">{t('common.back')}</Text></Pressable> : null}
  </>;

  if (!pinnedAction) return <View ref={alternate ? undefined : paneRoot} dataSet={{ print: 'hide' }} testID="tender-pane"
    className={alternate ? 'gap-4 bg-card p-4' : 'grow gap-4 bg-card p-4'}>{notice}{content}</View>;

  const pinned = settling ? null : balance > 0 ? takeBlock : completion;
  return <View ref={paneRoot} dataSet={{ print: 'hide' }} testID="tender-pane" className="flex-1 min-h-0 bg-card">
    <ScrollView testID="tender-scroll" className="flex-1" contentContainerClassName="grow gap-4 p-4" keyboardShouldPersistTaps="handled">
      {notice}{content}
    </ScrollView>
    {pinned ? <View testID="tender-pinned" className="gap-3 px-4 pb-4 pt-2">{pinned}</View> : null}
  </View>;
}
