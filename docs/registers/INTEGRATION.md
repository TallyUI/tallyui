# Adding registers to a POS app

Registers are TallyUI's cash-drawer sessions: opening a till with a float,
taking cash movements during the day, counting and closing it into a Z
report. This guide is for a developer wiring registers into a POS app built
on any commerce backend. It assumes the app already has a working database,
catalogue and sale screen from the main [integration guide](../../apps/web/content/docs/integration.mdx).

Everything here is backend-neutral. Nothing in `@tallyui/pos` or
`@tallyui/components`'s register pieces knows the name of any commerce
platform, and neither does this page.

## What registers are

A register session moves through three states: `open` (selling), `counting`
(the drawer is being counted at close) and `closed` (a Z report exists). While
open, cash movements — paid in, paid out, a no-sale drawer pop — are recorded
against it. Closing it counts the drawer, compares the count against the
expected cash, and writes a closure: TallyUI's Z report. A closure over a
configured variance threshold needs manager approval before it can be
written. "Blind" mode hides the expected figure from the cashier while
counting, so the count isn't just typed back from the screen.

Sessions, movements and closures are written on the till first. When the
store advertises the `register` contract, each fact is also queued as a
`register.*` command and sent to the server (see
[how registers reach the server](#how-registers-reach-the-server)). Against a
store that does not advertise it, registers stay local, as before.
Full detail, including every edge case below, is in
[`DECISIONS.md#adr-032-how-wcpos-code-reaches-tallyui-plan-d3`](../DECISIONS.md#adr-032-how-wcpos-code-reaches-tallyui-plan-d3)
("ADR-032").

## The collections

Registers add four local-only collections to the app's per-backend
database, alongside the `pos_orders` collection every TallyUI app already
opens:

- `register_sessions` — created with `registerSessionCollection()`. This
  collection also hosts the register's identity and counters as an RxDB
  local document (a Tally database has no database-level local documents),
  so pass this same collection wherever a function below asks for a
  "register host".
- `cash_movements` — paid-in, paid-out, no-sale and void rows.
- `closures` — one row per Z report.
- `register_commands` — the command ledger, created with
  `registerCommandCollection()` (`packages/pos/src/register/register-commands.ts`).
  It is both the send queue and the record of what was sent. See
  [how registers reach the server](#how-registers-reach-the-server).

All four are local and never replicated. This isn't a shortcut: writing
locally into a collection that *is* replicated from a server loses the next
pulled version of that document, because the local write is never sent back
(the `#53` rule). Registers avoid the problem by not replicating at all.

`pos_orders` is opened the usual way, with `addPosOrderCollection`, so its
migrations run before anything reads from it.

```ts
import {
  registerSessionCollection, cashMovementSchema, closureSchema, registerCommandCollection, ensureRegister, addPosOrderCollection,
} from '@tallyui/pos';

declare const db: /* the app's per-backend RxDatabase */ any;
declare const platform: string; // e.g. 'ios', 'web'

// pos_orders first: addPosOrderCollection settles its migration before anything reads it.
const orders = await addPosOrderCollection(db);
await db.addCollections({
  register_sessions: registerSessionCollection(),
  cash_movements: { schema: cashMovementSchema },
  closures: { schema: closureSchema },
  register_commands: registerCommandCollection(),
});

// The register host is the register_sessions collection. ensureRegister mints the till's
// identity document on first use and returns the existing one after that.
const register = db.register_sessions;
await ensureRegister(register, platform);
```

Expose `register_sessions`, `cash_movements`, `closures` and `orders`
alongside wherever the app already exposes its other collections — a
`useRegisterSession` caller needs all four plus the register host. To sync,
also pass `register_commands` (the hook's `commands` option, `null` while it
opens).

TallyUI databases are single-instance: one tab, one database, no leader
election to coordinate (ADR-061). Registers add no multi-tab concerns of
their own.

## `useRegisterSession`

`useRegisterSession` is the till's register session as React state, plus its
actions. The app supplies every input; there's no context. The hook records
register commands in `register_commands` but never sends them; the register
outbox does (see [how registers reach the server](#how-registers-reach-the-server)).

### Options

All of `sessions`, `movements`, `closures` and `orders` (the four
collections above) and `register` (the host, typed `RegisterHost | null`)
are nullable: pass `null` while the database is still opening, and the hook
reports no session rather than throwing.

- `sessions`, `movements`, `closures`, `orders`, `register` — the
  collections and host, or `null` while they're opening.
- `storeKey` — the app's own neutral key for this backend connection (for
  example, the connector id plus the base URL). It's how the register
  document keeps one till's binding separate from another backend's.
- `registerId` — the register (the cash **drawer**) this till is bound to,
  or `null` when it isn't bound to one yet. This is a different thing from
  any device or till identifier the app already tracks; `PosOrder` itself
  has an unrelated `registerId` field, so don't reuse one name for both.
  Binding itself (choosing a drawer, remembering the choice) is entirely
  the app's own concern — see `bindRegister`, `observeRegister$` and
  `getBoundRegisterId` in `@tallyui/pos`. Pass `bindRegister` the whole row
  from `listRegisters`, not only its id and name: see **The closure counters**
  below.
- `enabled` — the store uses register sessions at all. `false` turns
  everything off.
- `actor` — the signed-in cashier, `{ id, name }`, used for `opened_by`,
  `closed_by` and the audit log.
- `timezone` — an IANA zone, or `'device'`, deciding which business day a
  session opens on.
- `softwareVersion` — the app's version, stamped on the closure.
- `storeRegister` (optional) — the bound register's row from the app's last
  `listRegisters`. Leave it out while the app does not know it. The hook reads
  the row's `currencyMismatch`, see **Several currencies** below.
- `readStoreTotals` (optional) — the connector's `registerTotals`, as
  `(registerId) => connector.registerTotals(context, registerId)`. Leave it out
  when the connector has none. The hook asks in the background and nothing waits
  for it.
- `readStoreClock` (optional) — the connector's `storeClock`, as
  `() => connector.storeClock(context)`. Leave it out when the connector has
  none. Opening a register waits for it for up to 3 seconds. See
  [The device's clock](#the-devices-clock).
- `drafts` (required) — the sale's `order_drafts` collection, or `null` if
  the app never parks a sale. A parked sale's taken legs count on the Z of
  the session that took them.
- `currency` (optional) — pass the session currency from the host. A parked sale in another currency stays off the tender sums; the Z lists its legs taken in this session by currency and method in `breakdowns.other_currency_parked`.
- A parked sale discarded with an approval (`discardWithApproval`) stays in `order_drafts` and its legs keep counting. The Z of each session whose legs it holds lists it in `breakdowns.discarded_parked_sales` (draft id, parked time, customer, total, `by_method`, approver, discard time; `unreadable` when its payments could not be read, `currency` when it is not the session's). The Z of the session that discarded it always lists it too, with only that session's own legs in `by_method` (empty when it took none, or when an order of that session already holds all of them). When the manager was asked about cash, the row also has `cash_given_back_minor` and `cash_kept_minor`, each only when above zero (#3273).
- A payment taken while the till knew no open session carries the mark `noSessionRegisterId`, and the Z names it in `breakdowns.taken_outside_session` (`payment_id`, `sale_id`, `method`, `amount_minor`, `taken_at`, `counted`, `discarded` when its sale was discarded, `currency` when it is not the session's). The register that took the payment names it on its next Z, once; a Z that counts the payment always names it, with `counted: true`. A completed sale's uncounted payment from before the register's first opening on this till is on no Z. The live sale's come from the optional `outsideSessionLegs` of `sale.registerView()`. The closure sheet shows the list. The closure document carries it as `taken_outside_session`, so a printed report shows it only when its template prints that section.
- The Z names every changed payment method of its session (ADR-111): `breakdowns.tender_corrections` when the store confirmed the change before the close, `breakdowns.tender_corrections_unconfirmed` when it had not. A row has `order_id`, `sale` (the store's number, else the till's id), `payment_id`, `amount_minor`, `currency` when it is not the session's, `from_method`, `from_method_id`, `to_method`, `to_method_id`, `by`, `by_name`, `approved_by`, `approved_by_name` and `at`. The rows move no figure: a confirmed amount already counts under the new method, an unconfirmed one still under the old. Neither key is there without such a change. The closure sheet shows both lists. The closure document carries them as `tender_corrections` and `tender_corrections_unconfirmed`, so a printed report shows them only when its template prints those sections; pass `tenderLabels` for the shop's own method names.
- What such a payment does to the figures depends on the store (`paymentWithoutSession` in its capabilities). No connector declares it yet, so today the payment is counted and its line reads "Counted in this session"; on WooCommerce that is an accepted limit (#3554). A store that declares it is told that no session holds the payment. The closing report then leaves it out of expected cash and of the takings, its line reads "Not counted in this session; In the sales total", and its row has `in_sales: true`. The sale stays in the sales total, so takings by method plus those lines equal it. The panel's "Session sales" includes it too. A card among them that the store confirms or refuses after the close corrects the sales in the next report of the register whose report sold it, also when the sale was completed again later or on another register. A refused sale that is reopened keeps what the store was told the first time, also at a store that no longer declares it, so the payment is in the sales of one report only. If a session was open but the till did not know it, the cash is in the drawer and the report shows that amount as over, with the payment named beside it. With two registers open at once, the first to close sells and names the payment, so the drawer that is over can be the other one's. At any other store the payment is counted in the session that completes the sale, and its line reads "Counted in this session".
- `liveSale` (required) — a getter returning `{ takenLegs, saving, cashRoundings, saleId, outsideSessionLegs? }`
  (`sale.registerView()`), or `null` if the app has no live sale. A leg still
  in the cart (after `cancelTender`, say) then counts on its session's Z.
  `cashRoundings` is optional: the live sale's rounding entries for those
  legs, counted on the Z with them.
  `saleId` is optional: the live sale's id. With it, a sale counts once even when its draft or its stored order is also present
  (the stored order first, then the live sale, then the draft).
  The register is created before the sale, so read the sale through a ref:
  ```ts
  const saleRef = useRef<ReturnType<typeof useSale> | null>(null)
  const register = useRegisterSession({ …, liveSale: () => saleRef.current?.registerView() ?? { takenLegs: [], saving: false } })
  const sale = useSale(…)
  saleRef.current = sale
  ```
  While `saving` is true (a completion is in flight or its failed save has not been cleared, or a
  park or resume is in flight), `startCounting` and `closeSession` throw `RegisterSaleSavingError`.
  Live figures omit its legs then, since the stored order may already count them. Wait for the save,
  or retry it if it failed, then close.
  Both also refuse while a till whose screen was left is still saving a sale of this session, for at most
  60 seconds from the start of the save. The time between the press on Complete and the start of the save is not part of
  those 60 seconds; it has its own limit of 60 seconds. After that the register can be closed, and an order that lands later is
  not on that closure. Closing is not refused for that sale when `isStored` had already found its order before the screen was left.
  While a close is in flight, the sale's `complete`, `park`, `resume` and `switchSale` refuse with `REGISTER_CLOSING`
  (#1275): the close reads the orders, the parked drafts and the live cart separately, and a sale moving
  its legs between them would drop them from the Z or count them twice.
- `tenderInProgress` — true while a sale is at tender. While true,
  `startCounting` and `closeSession` refuse before any write, so a till
  can't close under a payment in progress.
- `varianceThreshold` — the count variance, in minor units, above which a
  close needs manager approval.
- `expectedCloseTime` — `'HH:mm'` on the device's clock. A session is due
  at the first such time after it opened (opened after the time, it is due
  at the same time the next day, as in WCPOS v2) and is `overdue` from then
  until it is closed, overnight included.
- `blind` — hides expected figures from the cashier while counting.
- `labels` — `{ registerName?, resolveCashierName? }`, for the closure's
  register name and turning a cashier id into a display name.

`terms` and `expected` are render-time figures. `closeSession` and the count gates call the getter when they run, so they are always right. An app that runs `useRegisterSession` in a provider above the sale must re-render it when the sale's legs change (for example, call both hooks in one component), or the shown figures lag.

### Returns

The fields this guide's screens need: `session`, `expected`, `salesCount`,
`overdue`, `lastClosure`, `saleSession` (pass this straight to `useSale`,
below), `unlistedRefunds` (late refunds on no session's report) and `actions` (`openSession`, `startCounting`, `backToSelling`,
`closeSession`, `recordMovement`, `voidMovement`). There's also a top-level
`requireOpen()` and `requireSaleSession()` — not among the `actions` — described under
[wiring the sale](#wiring-the-sale).

### Errors

Each action can throw one of these. Most carry a message a cashier can read
as it is. `RegisterSessionRequiredError` carries a code
(`register_session_not_open`), so map it to your own copy, for example "Open
the register to take payment.":

- `RegisterTenderInProgressError` — counting or closing while a sale is at
  tender.
- `RegisterSessionRequiredError` — a money action with no open session.
- `RegisterApprovalRequiredError` — closing over the variance threshold with
  no approval.
- `RegisterMovementStrandedError` — a movement or void that raced a close
  and can't be proven counted or uncounted; see
  [what a cashier may see](#what-a-cashier-may-see).
- `RegisterSessionAlreadyOpenError` — opening while the register already has
  a live session, or another open is already running.
- `RegisterCloseIncompleteError` — opening while an earlier close on this
  register didn't finish; finish it first.
- `RegisterLateRefundsChangedError`: opening with `lateRefunds` that no
  longer match `unlistedRefunds`; ask again and retry.

### The device's clock

`openSession` checks the clock before it writes anything of the opening and can
reject with two errors. `OpenRegisterCard` handles both. An opening screen of
your own must do the same. Without the answer below, a cashier can be stopped
from opening even when the clock is right, because the till may be comparing
with a report that was made while it was wrong:

- `RegisterClockRefusedError` (`shown`): the clock can't be right. Show the time
  and ask the cashier to set the date and time on the device. There is no way
  past.
- `RegisterClockQuestionError` (`shown`, `compared`, `comparedWith`): the clock
  is off from the store's time (`'store'`) or behind the last use of this
  register (`'last_use'`). Show both times and let the cashier open the register
  anyway. Then call `openSession` again with the same input plus
  `acceptClock: { shown, compared, comparedWith }`. The answer counts for 10
  minutes and is kept with the session in `opening_clock`.

The till waits up to 3 seconds for `readStoreClock`. After that it opens or asks
without the store's time; the request itself is not cancelled and its answer is
ignored. An app that passes no `readStoreClock` still gets the check against
2020 and against the last use.

After an answer about the last use, the records that were already there and lie
after that opening, up to the date asked about, are no longer compared with. So
one report with a date in the future is asked about once. A clock that really is
behind is also asked about only once, as long as the store's time isn't known.
Pass `readStoreClock` to have it asked at every opening. It also matters for a
cashier who sets the device forward to the date in the question: without the
store's time the till then opens without asking, and a store that refuses times
in the future refuses that opening later.

### Refunds from an earlier session

A refund the store answers while no session is open is on no report. The
same goes for a refund made in a session that another till took over, or
that was abandoned: such a session never gets a closure here. The register
lists each of them in `unlistedRefunds`, and `OpenRegisterCard` asks about
each one with cash. An opening screen of your own must do the same: show
each row with `cashMinor` above zero and when it was made (`refundedAt`),
ask "Was this refund paid out already?" without a default, and pass every
answer:

```ts
await register.actions.openSession({
  expectedFloatMinor, countedFloatMinor, heldCashMinor: register.heldCashMinor,
  lateRefunds: [{ refundId, cashMinor, answer: 'paid_out' }], // or 'not_yet'
});
```

- `paid_out`: the cash left the drawer before this session. No figure of
  this session changes; its Z lists the refund with the closure it belongs
  to, if it has one.
- `not_yet`: the cash comes out of this drawer, so it lowers the expected
  cash.
- When only rows without cash wait, pass `lateRefunds: []`. They are listed
  on the Z without a question.

`closureNumber` and `closedAt` are absent when the refund's session has no
closure on this till, so don't print them unchecked. The same goes for the Z:
`breakdowns.noted_late_refunds[].closure_number`, which a print template reads
as `closure.noted_late_refunds[].closure_number`, is absent for such a refund.
If the till renumbers the closure a row names after the store refused its
number, the number in the row follows; a report printed before that keeps the old one.

A refund that another register's session on this till counts is not in the
list. It is on that register's Z, or will be when that session closes.

A refund can come up again. When the session it was answered for is taken
over or abandoned, that session has no closure, so the next opening asks
again and the new answer replaces the old one.

What this does not cover: the sales of a session that was taken over or
abandoned are still on no Z of this till. The orders list can say so for a
session that was taken over (see "Take over and supersede" below); for an
abandoned one nothing does yet (#3312). A refund of either comes up only
when that register is opened on this till again. If it was last
counted on, or answered for, a session whose closure is older than
`refund_ids`, it never comes up, because that closure can't say whether it
counted it. And if the customer was paid from the drawer after another till
took the register over, that till shows the shortage; the answer here is
"Already paid".

Leave `lateRefunds` out and the register opens as before, but the refunds
stay on no report. The answers are stored on the refund record at schema
version 3, so an app rolled back to an older version doesn't see those
records.

## Wiring the sale

Pass `saleSession` (from `useRegisterSession`) to `useSale`'s `session`
option. `useSale.complete()` then stamps the finalized order with the
session through `stampSession` before handing it to `onSaleCompleted`.

The session stamped is the one in force when the tender started, not
whatever `saleSession` is by the time the sale completes: `startTender` pins
it for that tender, so a session that closes mid-tender doesn't change which
session the sale belongs to (#170, and #172 for a session opened just before). `useRegisterSession`'s
`tenderInProgress` option must reflect the sale being at tender (that is,
`sale.stage.kind === 'tender'`), so counting or closing can't start under a
payment in progress.

Pass the register's `actions` to `useSale`'s `earlierCash` option as well. A
sale can be parked with a cash payment and resumed after that session closed.
The closed Z counted the cash in, so giving it back belongs to the session
that is open now. With `earlierCash`, cancelling such a payment records a
`paid_out` movement here first, and only then voids the payment. When that
close didn't count the payment, it is only voided. When a finished order of the
same sale already holds the payment, it is kept, and that copy can't be
completed until the app restarts: refund the order instead. Pass `orders` to `useSale` too, the
collection the register gets, so that completing or resuming the copy clears it.
With `enabled: false` it is only voided too. Without `earlierCash`, the till refuses to cancel the payment
and says to finish the sale and refund it. Don't write a paid-out for it yourself, for example in `beforeVoid`: the
drawer would be short by it twice. `voidMovement` refuses such a movement with
`RegisterMovementLinkedError`, because its payment is voided.

```ts
const sale = useSale(settings, { ...options, session: register.saleSession, earlierCash: register.actions });
```

**The tender gate has two points**, per ADR-032.

When tender starts, call `register.requireSaleSession()` (not under
`actions`), and pass what it returns to `startTender`:

```ts
const confirmed = await register.requireSaleSession();
sale.startTender('cash', { session: confirmed ?? undefined });
```

The rendered `saleSession` lags a session opened a moment earlier. A cashier
who taps Open and then Cash straight away would otherwise start a tender
before the new session has rendered. `requireSaleSession()` reads storage,
and the tender pins exactly the session it confirmed. If a tender still pins
none while a session is present at `complete()`, `useSale` stamps that
session and logs a warning.

This is one case of a general rule — a decision that gates money or a Z
always reads stored state, never a rendered value — documented in
[`docs/rxdb/query-cache-reads.md`](../rxdb/query-cache-reads.md#rule-decisions-that-gate-money-or-a-z-read-stored-state).

Call `register.requireOpen()` again just before a card terminal captures.
Both calls throw
`RegisterSessionRequiredError` when there's no open session — map that to a
cashier-facing prompt to open the register — and resolve to `null` when
`enabled` is `false`, which also means "sessions are off for this store".
An app whose database is still opening must refuse payment on its own in
that window, since neither call can yet tell "not open" from "still
opening".

Browsing the catalogue and building the cart are **never** blocked by the
register — only taking payment is gated. Don't call `requireSaleSession()` before
the cashier reaches the tender step.

## The screens

All from `packages/components/src/register/`. Each takes `register`
(`useRegisterSession`'s return value) as its main prop.

- **`RegisterPicker`** — the register-choice screen, shown before a till is
  bound. Takes the app's own list of registers (`registers`) and `onPick`;
  binding on the pick is the app's job. Pass each row's `currencyMismatch` on: a
  register whose store has another currency then says so and cannot be chosen.
- **`OpenRegisterCard`** — opens a session, prefilled from
  `configuredFloatMinor` or the last counted cash. Takes `register`,
  `currency` and `configuredFloatMinor?`. Pass `onChooseRegister` too, to open
  your picker when the register's store has another currency.
- **`RegisterBar`** — the till's one status bar: register name (multi-register
  stores only), a status pill, and a button to open the register panel. The
  pill's states are `'Choose a register'`, `'Offline'`, `'Approval needed'`,
  `'Counting'`, `'Overdue'` and `'Register closed'` (or no pill at all).
  `onPressPill`, if given, turns the pill into a button: with no session it
  should open whatever gate or picker the app shows for that state, and with
  a session it should open the register panel. Without `onPressPill` the
  pill is a plain badge.
- **`RegisterColumn`** — swaps a column's content wholesale for the picker,
  the open card, or `countSlot` while counting; otherwise renders its
  `children` (the cart), with an overdue banner when `cartEmpty` and the
  session is overdue. Because it replaces its children entirely, compose
  `RegisterPicker` or `OpenRegisterCard` directly if the cart needs to stay
  visible beside them, and use `RegisterColumn` only once a session exists.
- **`MovementSheet`** — records one paid-in, paid-out or no-sale movement.
  Takes `register`, the `type`, `currency`, and `onOpenDrawer?` (called after
  a no-sale, since that's the point of recording one).
- **`RegisterPanel`** — the drawer panel: expected figures (hidden while
  blind), movement buttons, the movement list with Undo, and Close register.
  Takes `register`, `currency`, `registerName?`, `open` and `onOpenChange`.
- **`RegisterCount`** — counts the drawer at close: denomination tiles or a
  typed amount, other tenders, a live variance line, Close (gated by
  `approve` above the threshold) or Back to selling. Takes `register`,
  `currency` and `approve?` — see [approval](#approval).
- **`ClosureSheet`** — the closed-session confirmation, from
  `register.lastClosure`. Takes `register`, `currency`, and an optional
  `onPrint` (no button renders without it — printing isn't wired here).

`RegisterPicker` and `OpenRegisterCard` no longer force `flex-1` on
themselves; pass `className` for the layout the app needs.

For phone-width layouts, `Catalogue` (in `packages/components/src/sale/`)
takes a `statusAccessory` prop, rendered at the end of its status line —
this is where a register control fits without a second header strip.

## Approval

`RegisterCount`'s `approve` prop is the app's own gate:

```ts
approve?: () => Promise<{ approvedBy: string; approvedByName?: string } | null>;
```

The app decides how a manager proves themselves — for example, a second
admin sign-in. `null` means approval was refused or cancelled; the count
stays open. `approve` runs regardless of `blind`, since dropping it there
would leave a blind count with no gate at all above the threshold.

`useRegisterSession`'s own `closeSession` action enforces the same gate
independently, reading the stored session fresh rather than trusting the
screen's snapshot: a close above `varianceThreshold` with no `approvedBy`
throws `RegisterApprovalRequiredError` before any write, blind mode
included. A resumed close (one already recorded as closed) isn't gated
again.

`approvedBy` reaches the Z as `breakdowns.approved_by`, and a supplied
`approvedByName` as `approved_by_name`. If the app doesn't have a name at
close time — a close resumed after a restart, say — `labels.resolveCashierName`
(an id-to-name lookup passed to `useRegisterSession`) fills it in instead.

## One root `PortalHost`

Mount exactly one `<PortalHost />` (from `@tallyui/primitives`) once, at the
app's root, after navigation — never per screen. `RegisterPanel`,
`MovementSheet`, `RegisterCount`'s dialogs and `ClosureSheet` all render
through it; a second, per-screen host renders them under that screen's own
header instead of above it. This isn't specific to registers — see the
existing [integration guide](../../apps/web/content/docs/integration.mdx),
which covers the same rule for the rest of the app.

## What a cashier may see

- **A late sale.** `useSale.complete()` runs after the money is taken, so if
  the stamp is refused there (the session closed mid-tender, or went
  missing), the sale still
  completes. It carries `lateSessionId` instead of `sessionId`, and a
  `late-sale` register fact is recorded. The closed Z is never changed to
  add it. Surface it somewhere — an orders list, or on the Z itself — so it
  isn't invisible. (ADR-032, "late sale".)
- **The orphan-stamp sweep.** An order stamped to a session whose closure
  doesn't list it — because its insert raced a close — becomes a late sale
  the same way, automatically. `useRegisterSession` runs this sweep on
  start, after its own `closeSession`, and when it sees a closure it hasn't
  checked before. A grace period keeps a very recent closure from being
  marked fully swept before a still-landing insert reaches it. (ADR-032,
  "the orphan-stamp sweep".)
- **A stranded movement.** A movement or void that races a close, and whose
  session has no closure yet (or an unlisted one), is kept — never silently
  dropped — and flagged with `RegisterMovementStrandedError`. The rule is
  that the local store never deletes a cash record it can't prove is
  uncounted.
- **A hung or failed save.** A sale whose save neither confirms nor fails
  outright is handled by `useSale` and `useOrderOutbox.isStored`, not
  anything register-specific: the app offers Retry once a save has failed,
  and Continue once the order is confirmed stored. Register writes (opening
  a session, movements) aren't counted in `useOrderOutbox`'s
  `savesInFlight`, so don't rely on that count to hold up a sign-out while a
  register write is still landing.

See ADR-032 for the exact windows these come from, and
[ADR-052](../DECISIONS.md#adr-052-neutral-pos-app-pieces-move-from-medusaposapp-into-tallyui)
for how `useSale`'s idempotent completion and Retry/Continue work in general.

## How registers reach the server

Register facts ride the same neutral `POST /tally/v1/commands` transport as
`order.create`. The design is ADR-068 in
[`DECISIONS.md`](../DECISIONS.md#adr-068-registers-sync-to-the-server-as-register-commands-on-the-command-outbox);
take over and supersede are ADR-078.

- **Five commands:** `register.session.open`, `register.session.transition`,
  `register.movement.record`, `register.movement.void` and
  `register.closure.submit`. The builders and the ledger schema are in
  `packages/pos/src/register/register-commands.ts`.
- **A capability gates it.** A store advertises `contracts.register` on
  `GET /tally/v1/info`; core reads it as `ServerCapabilities.register`
  (`packages/core/src/types/connector.ts`). With no `register` contract,
  nothing is recorded or sent.
  - **Version 1** is ADR-068.
  - **Version 2** adds the take-over open (ADR-078).
  - **Version 3** adds the store's approval (ADR-082). The open and the
    closure go as command version 3, and a closure carries the store's opaque
    `approval`. When the store advertises `registerApproval`, a close whose
    cash variance is over its `thresholdMinor` needs that approval. With no
    `registerApproval`, the app's own threshold asks only for `approvedBy`.
  - **Version 4** adds the opening float. `register.closure.submit` goes as
    version 4 with `openingFloat` (counted, expected and variance, in minor
    units). Figures the store would refuse are left out rather than block the
    closure (`closureCommand` in `register-commands.ts`). Advertise 4 only once
    the store accepts `openingFloat`. Below 4, a closure built now never
    carries it. A closure that 6.10.0 queued below version 4 with the float is
    requeued without it when it is renumbered or reapproved
    (`register-adoption.ts`); otherwise it is sent as queued.
  - **Version 5** adds the count note (#1218). `register.closure.submit` goes
    as version 5 with `countNote`, the cashier's note from the count screen,
    which the till keeps as `breakdowns.variance_note`. Before sending, core's
    `countNoteOf` removes NUL, other control characters and lone surrogates,
    keeps line feeds, trims, and cuts the note to 1000 code points
    (`COUNT_NOTE_MAX_CODE_POINTS`). A note left blank is not sent. Advertise 5
    only once the store keeps `countNote`; the WooCommerce connector posts it
    as WCPOS v2's `breakdowns.variance_note`. A store that prints the note or
    exports it to a spreadsheet must escape it, because it is the cashier's own
    text. A closure queued below version 5 keeps its bytes. Renumbering keeps
    the note only on a row of version 5 or later, and reapproval keeps it only
    for such a row at contract 5 or later.
  - **Version 6** is version 5 with the money in the store's own units. It is
    sent only to a store that advertises `moneyUnits: 'store'`.
  - **Version 7** adds `heldPayments` (ADR-107): the payments this closure's
    `tillExpected` counts that are on no order the store holds, as
    `{ clientPaymentId, method, amountMinor }`. That is money on a parked sale
    or the live cart, on a discarded parked sale, and on a sale the store
    refused that has not been finished again. A sale the store has not answered
    is not in the list; `unsyncedCount` names it. No field means the till does
    not say, and `[]` means there is none. A closure queued below version 7
    never gets the list. A store that advertises 7 without `moneyUnits` gets
    plain minor units.

    It also adds `refundIds` (ADR-080 amendment 8): the ids
    (`clientRefundId`) of the refunds this closure counted, the session's
    own and the late ones it paid out. No field means the till does not say,
    and the store counts refunds by their own `sessionId`. `[]` means the
    till counted none, and neither does the store. A refund with no answer at
    the close and one of a sale an admin rejected are not in the list. One
    that moved only the store's own payment takes nothing off either figure:
    it is left out, or named when the till holds that payment itself. On the
    store:

    - Take only refunds the store recorded from a till, in its own scope. An id it does not know is ignored, and the difference shows as a variance.
    - Count each id once, and a refund in one closure only. Leave out an id that another closure already named, and check that under a lock. A closure without the list has named no refund, also when you took one off it by its own `sessionId`. So while a store moves to contract 7, one refund can come off both closures: the earlier one is as wrong as before, the later one is right.
    - Of a refund paid back partly to the store's own payment, count only the till's part. A method in the refund's `pageMethods` is left out, unless its `cash` is true: then its amount comes off `cash`.
    - A refund the store recorded that no closure ever names, and that no closure without the list counted by its own `sessionId`, is in no closure's expected. That happens when the till never got an answer it could use, when the answer landed while no session was open (TallyUI#1550) or the app gave no open session, when a manager released it, and when an admin rejected its sale. No variance points to it: it is seen in the store's own refund list. (If the cash was handed over all the same, the drawer is short by it, and that shows as a variance.)

    What the store does with it, together with `payments[].sessionId` of
    [`order.create` version 17](../contract/order-create-v17.md):

    - **A closed session.** Expected = the float, the closure's movements, the payments of the orders in the closure's `orderIds` whose own session is this one or that name no session, and the closure's `heldPayments`, each `clientPaymentId` once. The store checks each held `clientPaymentId` when the closure arrives. The closure's amount stands when the store has nothing recorded for that payment yet, or when the recorded method is the same and the recorded total is not larger: a parked 20.00 finished later at 15.00 with change keeps 20.00, because the drawer was counted against it. Otherwise the recorded payment counts, with its own method and amount, so a closure can't hide a shortage by naming less. Recorded means on any order the store holds, also one this closure does not list; a refused order or a draft does not count. Refunds come off it: the ones the closure's `refundIds` names, at the store's own amounts and methods (ADR-080 amendment 8), or this session's own when the closure has no `refundIds`.
    - An order that is not in the closure's `orderIds` adds nothing to that closure. So a late sale stays out of it, as it stays out of the till's Z. `orderIds` lists `clientOrderId`s. For a payment an `order.update` brought, the one that counts is the update's own, not the one the store order was created with.
    - **An open session.** Expected so far counts the payments whose own session is this one, on the orders the store has. Money on a parked sale is not known to the store until the closure names it.
    - **A payment's own session** is its `sessionId`, else the session of the command that brought it. On an `order.update`, a payment the store already has (it comes with its `paymentId`) keeps the session the store recorded for it, and the till sends no `sessionId` on it.
    - **A payment marked `noSession`.** It never counts in the expected cash of a session, also not when a closure's `orderIds` lists its order. The order's other payments follow the rules here. See `docs/contract/payment-without-session.md`.
    - **A payment that names no session.** A command at version 1 or 2 names none, and cash taken on the store's pay page comes with no command. Such a payment counts in the closure whose `orderIds` lists the command's `clientOrderId`, or that of the order the page was opened for. Until that closure arrives, the open session's figure misses it. Other money on the order that no till took, such as a card payment on the pay page or a payment made in the web shop, was never in a till's drawer and counts in no closure.
    - A payment that names a session already closed changes neither that closure nor the open one.
    - A held payment that no order ever names (discarded, given back later, or on a refused sale nobody reopens) stays in the closure that took it. When such a payment is cancelled in a later session, the till records a `paid_out` there (#3253). Discarding the sale records one too when the manager says that the cash was given back and the app passes its register to `useParkedSales` (#3273).

    | Store | Till | Result |
    |---|---|---|
    | older | new | Neither field is sent. Same bytes as today, same false variance as today. |
    | claims 17 only | new | Closure 2 right, closure 1 still short. |
    | claims 7 only | new | Closure 1 right, closure 2 still over. |
    | claims both | new | Both right. |
    | claims both | older | Neither field arrives. Today's rule. |

    So a host claims order.create 17 and register 7 together, in one release of its store side.

    Before a close that needs an approval, read `actions.closureApprovalInput(counted)`.
    It returns the variance and, at version 7, the same `refundIds` and
    `heldPayments` the closure will carry. `refundIds` is missing when the app
    passes no `refunds` collection, or when an id can't be sent. Give all of them to your approval route,
    and return them as `approvedVariance`, `approvedRefundIds` and
    `approvedHeldPayments`. The close is refused when one of them has changed
    since; the order of the ids does not matter. A list the host does not
    return is not checked. `approvalNeeded` carries both lists for a refused
    closure.
  - **Version 8** adds `leftOut` and `latePayments` (#1810): the card
    payments and sales this closure left out because a capture was failed or
    unconfirmed, and the ones of earlier closures decided since. The fields and
    what a store does with them are in
    [payment outcomes](../contract/payment-outcomes-v1.md). In the closed
    session rule above, a payment named in `leftOut.paymentIds` adds nothing to
    expected. A closure queued below version 8 never gets either field. A store
    can claim register 8 without answering `payment.outcomes`, and the other
    way round. The approval route does not need them: the
    approval is about the cash variance, and both fields name card payments.
- **A local command ledger.** `reconcileRegisterCommands` appends each fact to
  `register_commands` with a fixed key, a per-register `seq` and fixed bytes,
  so a retry sends the same command. The ledger is never pruned.
- **A sender that goes strictly in order.** `createRegisterOutbox` and
  `useRegisterOutbox` (`packages/pos/src/outbox/register-outbox.ts`) send each
  register's commands in `seq` order and stop at the first one the server does
  not apply. The app creates it with a `CommandTransport`, the till's
  `deviceId`, and the `register_commands` collection, and starts it behind the
  capability.
- **A closing report that waits for its sales** (ADR-108), only when the app asks
  for it. Give `closureWaitsForSales: { orders, backendNotFound }` to the
  register outbox when the store works out the closing report from the orders it
  holds, as WCPOS does. Leave it out when the store keeps the till's own figures.
  `orders` is the till's `pos_orders`; `backendNotFound` is the one
  `createBackendNotFound()` tracker the order outbox was given too. The report
  then waits until its session's pending sales are answered, for 30 minutes at
  most. Time the store cannot be reached or asks for a sign-in is counted apart,
  for 24 hours at most; from a day after the close, 30 minutes with the app open
  in one go are enough, also after a restart. A gap of 30 minutes or more, such as
  a device that slept, starts those 30 minutes again. The
  register's next opening stays behind it, and the cashier can open and sell
  meanwhile. Until the report goes, the store has the session open, so another
  till cannot open that register. `OutboxState.closureWaitsForSales` is how many
  sales are waited for.
- **A payment that names its own session** (ADR-107), when its sale was finished
  in another one. Make one `createPaymentSessions({ isDeclared })` per store and
  give it as `paymentSessions` to the order outbox and the register outbox. With
  `closureWaitsForSales` the report of the payment's session also waits for that
  sale, unless the sale is an edit of an order the store already has.
- **`order.create` version 3 carries the sale's `sessionId`**
  (`packages/pos/src/pos-order/command.ts`), see
  [ADR-065](../DECISIONS.md#adr-065-ordercreate-version-3-carries-the-receipts-figures-on-every-sale-pos_orders-goes-to-schema-version-2).

### Take over and supersede (ADR-078)

- **One live session per register.** If another till already holds the
  register, the server refuses the open with `register_session_already_open`.
  The local session becomes `conflict`, and the cashier chooses.
- **Take over** sends the open again with `supersedes` set to the live
  session. The server marks that session `superseded` and opens the new one.
  `useRegisterSession` exposes it, and `takeOverSession` is in
  `packages/pos/src/register/register-adoption.ts`.
- **A store may not support Take over.** Its connector then sets
  `registerTakeOver: false` in the capabilities, whatever its `register`
  version; WooCommerce does, because its sessions route takes no `supersedes`.
  `conflict.canTakeOver` is false there, and also below contract 2. Show the
  Take over button only when it is true: `actions.takeOver()` refuses with
  `REGISTER_TAKEOVER_UNSUPPORTED` otherwise, and Choose another register is
  the only way on.
- **The sales of the session that was taken over are on no Z**, because it
  ends without a closure. `takenOverSessions` gives one entry per such session
  of this till: how many of its sales are on no closing report and their total.
  Pass the entries to `OrdersList` as `takenOver`, with `registerName`, and
  `onTakenOverHandled` calling `markTakenOverHandled`. Give it every order of
  the till, not only the recent ones, and the same `discountsAreTaxedRows` as
  the list. Without these props nothing tells the cashier. The figure is what
  the sales came to when they were made; a refund is not taken off, and a sale
  reopened from the store counts without the money the store already had. The
  entry goes by the session a sale belongs to: a payment taken in the session
  that was taken over, on a sale that another session finished or still holds
  parked, is on no Z and not in the entry either; a payment another session
  took on a sale finished in this one is in the entry and on that session's Z.
  A session whose sales were all marked as handled gives no entry.
- **Choose another register** abandons the conflict session (`abandonSession`).
- **Same device, same register:** an open from the live session's own device
  resumes it. The local row keeps its own id and records `server_session_id`.
- **Superseded sessions don't block the ledger.** Commands naming a superseded
  session get their own final refusal, and the commands behind them still go
  (`NON_BLOCKING_REJECTIONS` in `register-outbox.ts`).
- **Refused approvals don't block the ledger either** (contract 3). A closure
  the store refused `register_approval_required` or `register_approval_invalid`
  holds only the register's next closure. `useRegisterSession` returns it as
  `approvalNeeded` (with the variance to approve and whether its session is
  `liveAtStore`); `actions.reapproveClosure` sends it again with a new proof
  and a new command id. While the session is `liveAtStore`, a close over the
  threshold needs the store's proof, not `approvedBy` alone. The exception is
  a till that cannot reach the store: when the close's own approval request
  fails with an error `neutralFailureClass` calls `'offline'`, ask your manager
  gate and return `approvedBy` with that error as `storeUnreachable`. Still
  return the `approvedVariance` the manager agreed to, so a sale that lands after
  the approval asks again. The close
  goes without a proof, and `approvalNeeded` asks for one later. Until the store
  applies the closure with its proof, `closureApprovalStatus` is `unverified`
  and the closure sheet shows "Approval not yet verified by the store" beside
  the approver's name.
- **The till's name** (`deviceName`, 1 to 64 characters) is sent on the v2 open.
- `adoptRegisterResults` (same file as `takeOverSession`) reads the server's
  answers back into the local session rows.

- **The closure counters** (`RegisterInfo.counters`: the register's last closure
  number and its running sales and refunds totals at the store) are a floor for
  the till's own. Each figure only rises, and one the till is ahead on stays.
  Two things can still lower one. After a report is refused for its number, that
  report and the till's later unsent ones are renumbered on from the store's
  counters, and the till is set to the last of them. And the refunds total follows
  the store once nothing of the till's own is unsent. The WooCommerce connector reads the counters from
  WCPOS; on other stores they arrive when the server puts `counters` on its
  register rows.
  - **When a cashier picks a register,** pass the whole row:
    `bindRegister(host, storeKey, row)`. The binding and the counters are one
    write. Without the counters a new till starts at closure 1 with totals of
    nothing.
  - **At start-up and on reconnect,** for the register already bound, call
    `adoptStoreCounters(host, storeKey, row.id, [row.counters])` with its row from
    `listRegisters`. Don't call `bindRegister` there: a cashier may have picked
    another register while the list was loading, and it would undo that pick.
  - **After a closing report,** `useRegisterSession` adopts what the store
    answers, for the register it is given. An answer for another register is
    adopted when that register is picked again. An app that runs the outbox
    without this hook calls `adoptRegisterResults` itself. On WooCommerce the
    connector asks for the register's counters only when the report came back with
    another number, or was refused for its number.
  - **Not covered.** If another till closes the same register after the list was
    read, this till's next report still carries the old number and totals, and is
    corrected by the store's answer. A report already written, but not sent, keeps
    its number and totals until that answer. A paper copy printed before then
    shows the till's own figures.
    When a till picks a register while a report of its own is unsent and another
    till has closed that register, the next report's running totals leave the
    unsent report out until the store has answered.
  - **Still refused.** A report that WCPOS refused for its number before this
    existed stays refused: its answer had no counters, and picking the register
    again does not send it. The same goes for one refused a second time, which
    stays refused for good, and for one where the store knew no such register or
    gave no counters that can be read. Everything that register sends after it
    waits too: every later report, opening and cash movement. The way out is
    `dropRegisterCommands`, with the ids of the store's own record of the drop. It
    gives the report up: the store never gets it, and what waited is then sent. On
    WooCommerce the report is also what closes the session at the store, so without
    it the session stays unclosed there and the register's next opening is refused
    until somebody closes it at the store.
  - **Late sales and refunds.** When WCPOS adds one to a report, its running
    totals differ from the till's while the number is the same. The till takes
    the higher ones at the next pick or start-up call.
  - **Several currencies (#3335).** The till's currency is that of the first store
    the site lists. The till takes money from the store only when it is known to be
    in that currency. An amount is never converted, and one that is left out is
    never shown as 0. A row says why its money is missing in `currencyMismatch`:
    - `other`: the register's store has another currency. The row has no float and
      no counters, `bindRegister` throws `RegisterOtherCurrencyError`, and
      `openSession` throws it for a till that was bound before. A session that is
      already open goes on and can be closed. Offer the picker when
      `registerRefused` is true.
    - `unknown`: the currency could not be told. The till opens and sells. It takes
      the closure number only, and `storeTotalsUnused` is true.
  - **WooCommerce with Pro stores.** The rows of `listRegisters` have the closure
    number in `counters` but no running totals, because the store adds the reports
    of a register that moved between stores into one total, whatever their
    currencies. `registerTotals` reads the register's reports, up to 1,000, and
    gives the totals only when every report from number 1 is there and in the till's
    currency. The till takes them only if they arrive before the session's first
    sale; otherwise it counts on from its own and asks again after the next close. A
    cashier who may not see the reports of every store the register was in gets the
    number only. A site without Pro stores works as before; only a recount asks for
    one thing more, because it reads the report before it sends the count.
  - **Running totals that differ.** The till always sends the running total it
    counted itself. When that differs from the store's, WCPOS notes a
    `total_mismatch` finding on the report and keeps its own total. Don't correct
    this by sending the store's figure.
  - **Closing reports.** A report in another or an unknown currency has no money and
    its own `currencyMismatch`. The closures screens show the reason, leave the
    report out of the sums and say how many were left out. It cannot be recounted.
  - **Running totals on a report.** The report's own money can be right while its
    running totals (`perpetualSalesTotalMinor`, `perpetualRefundsTotalMinor`) add up
    two currencies, because the register moved between stores. Those two are then
    left out, and `runningTotalsMismatch` says why. Show the reason that is given:
    - `other`: a report they add up is in another currency.
    - `missing_report`: a report number below this one is not in the store's list.
      WCPOS allows gaps in the numbers, and it leaves out the reports of stores the
      user may not see. A register that only ever worked in one currency stays
      without these two totals as long as the number is missing (#3371). Tell the
      cashier so, for example: "No running totals: a report number of this register
      is missing at the store, or you may not see that report."
    - `unknown`: that could not be told, for example because the store did not
      answer or a report names no currency.
    - `too_many`: the register has more than 1,000 reports, too many to check. It
      does not mean that currencies differ (#3371).

    At a site with Pro stores a read of reports with running totals asks for the
    currencies of that register's reports, up to ten requests for each register.
    Once all reports are known to be in one currency, that is remembered until the
    app restarts, and a new report costs one request. `missing_report`, `unknown`
    and `too_many` are not remembered: every read asks again. A site without Pro
    stores is not asked.
  - **Several stores are not supported yet.** The till's orders do not name their
    store (#3339).

### Not built yet

- **Server anchoring.** `expected` and `salesCount` are still worked out on the
  till. The reserved `server_expected` and `server_sales_count` fields on the
  session are not filled (`packages/pos/src/register/use-register-session.ts`
  lists this as not ported).
- **No sale joins a counting session:** a sale at that point still becomes a
  late sale, but no server check backs it.

## Gotchas

Collected from a real app's first integration:

- **Same database.** Add the register collections in the **same** per-backend database as `pos_orders`, after `addPosOrderCollection`, and call `ensureRegister` once per open. They share one instance, one close and one storage watchdog with the rest of that database. A close waits for held cash work, and refuses sales, only in the database of the `orders` and `sessions` it was given: with those two from different databases it can miss some. Cash work and sales whose database is not known count for every database.
- **One hook instance.** Run one `useRegisterSession` per backend connection, high enough (in a provider, say) that the sale screen and the count screen share it. `tenderInProgress` has to be reported up from wherever tender actually starts and ends.
- **Same `storeKey`.** Use the same `storeKey` for the register as for everything else scoped to that backend connection.
- **`registerId` means the drawer.** `useRegisterSession`'s `registerId` is the cash drawer. If the app already has a device or till id (for example the value it passes as `PosOrder.registerId`), give the drawer a distinct name in app code, such as `boundRegisterId`.
- **A store that's still opening.** `requireOpen()` and `requireSaleSession()` resolve `null` when `enabled` is `false`. An app whose store is still opening must refuse payment itself in that window, or a sale can complete with no session. The same goes for cancelling a payment: while `enabled` is `false`, cancelling cash of an earlier session is a plain void with no paid-out, so hold cancelling back until the store's settings are known.
- **`RegisterColumn` replaces its children wholesale.** If the cart needs to stay visible next to the picker or the open card, compose those two directly above the cart, and use `RegisterColumn` only once a session exists, for its `countSlot`.
- **The pill must never be a dead label.** Wire `onPressPill` so that with no session it opens whatever the app shows to start one (on a phone, that likely means showing the cart area even while it's empty), and with a session it opens the register panel.
- **Phone layout:**
  - put the bar in an existing row (`Catalogue`'s `statusAccessory`, or a row already in the cart) rather than adding a header strip;
  - pass a `className` that strips `RegisterBar`'s own padding and border when it's embedded that way;
  - keep any status text short, since it truncates next to an accessory;
  - hide the bar on the receipt screen.
- **Simulating a stuck save in tests.** The storage read behind a session stamp happens before the order insert, so a dead storage worker can show up as a read failure before any write stalls. To simulate a stuck save, hold the insert, not the worker.
- **`approve()`** should resolve `{ approvedBy, approvedByName? }` without storing any credentials, and should refuse cleanly when it can't run (offline, say). Give `labels.resolveCashierName` a real id-to-name lookup, so a close resumed after a restart still shows the approver's name, not their id.
- **Discarding a parked sale that holds money needs your approval (ADR-103).** `useParkedSales().discard` refuses a draft with a taken payment, with or without a register session, or unreadable data with `PARKED_DISCARD_NEEDS_APPROVAL`. An app without register sessions needs an approval step too; it passes a fixed id of its own, such as its register id, as `sessionId`. Run your own approval gate (the same one as for the close variance), then call `discardWithApproval(id, { sessionId, approvedBy, approvedByName?, reason? })` with the open session's id. The draft stays in `order_drafts` as a record, so its payments stay on the Z; don't delete it yourself. The Z of the session that approved the discard names the sale, without the amount of a payment taken without a register session. The register that took such a payment names it on its next Z, in `breakdowns.taken_outside_session`, unless an earlier Z already did; a payment stored before that mark existed is on no Z. With register sessions, approve while one is open: the Z of the session whose id was passed names the discarded sale and its approver in `breakdowns.discarded_parked_sales`, and so does the Z of each session that took one of its payments. Under any other id, a sale without such a session is not in that list. A parked sale with a payment that was entered but never completed is refused with `PARKED_PAYMENT_ENTERED`: offer the same approval for it. Such a sale can't be opened again when the store's currency changed, or when a tax setting changed and the sale also holds a payment; that approval is then its way out. The approval is final: a refused order that was reopened into this sale can't be reopened again. Its record keeps the entered payment as `enteredPayment`; the Z of the session that discarded it names the sale, without that amount.
- **Ask whether the cash of a discarded sale was given back (#3273).** Pass `useParkedSales(drafts, { cash: { earlierCash: register.actions, orders, currency } })` and give its `discardCash` to `<ParkedSales>`. The dialog then asks, and calls `onDiscard(id, cash)` with the answer. Show the amount and the answer in your approval step, and pass `cash` on to `discardWithApproval(id, { …, cash })`. Without an answer it refuses with `PARKED_CASH_ANSWER_NEEDED`. "Given back" writes the `paid_out` itself, so take out one your app writes for this case. If you leave the option out, the discard records no pay-out, and cash given back leaves the drawer short.
