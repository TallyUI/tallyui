# Command contract: field kinds

Every field the command contract declares, with its kind and the version
that declared it. The contract is ADR-038 (`order.create` and the
transport), amended by ADR-062 (version 2), ADR-065 (version 3) and
ADR-068 (the `register.*` commands). ADR-070 decision (3) (ruling 19)
says an instruction field is honoured or refused, never ignored, and that
the contract lists each field with its kind: this page is that list
(#262).
The TypeScript shapes are in `packages/core/src/types/commands.ts`, and
every field of a command's envelope and payload there has a row here.

## The kinds (ruling 19)

- An **instruction** field asks the server to do something different
  (where stock comes from, which customer, which price), and is honoured
  or refused.
- An **informational** field is the till's own record (`title`,
  `subtotalMinor`, `taxMinor`, `deviceId`, `attempt`); a server may leave
  it unused.
- "**instruction (honoured by recording)**" is also used, for example
  `payments[].method`, which a server records on the payment.
- **client time** marks a timestamp taken from the till's clock:
  - every `createdAt`, the envelope's and each payload's;
  - `openedAt`, `closedAt`, and `at` on the session and closure commands.
  
  It adds to the field's kind; it doesn't replace it. Every client-time
  field has the same bounds and the same refusal, set out once under
  "Malformed commands".

## Malformed commands

A command whose own figures contradict each other, or carries a malformed
value, is malformed and is refused as `invalid_payload`. That is a check
of the command, not of the server's view of it, and it applies to a field
of either kind. An informational field is never refused because it
differs from the server's own computation (ADR-070 decision 3).

**Every client-time field has one set of bounds, in every command, on
every backend** (Front desk, 2026-09-30). These are the fields marked
"client time" in the tables below: every `createdAt`, the envelope's and
each payload's (`order.create`, `register.*`, `register.movement.*`), and
`openedAt`, `closedAt` and `at` on the session and closure commands. It's
a rule on the field kind, not on one command type, and a malformed value
is refused whether the field is an instruction or informational
(ruling 19).
- **Format first:** client time must be RFC 3339 with a Z or offset
  (Front desk, 2026-09-30). A time read in the server's own zone would
  shift sale times silently.
  - **The accepted form**, exactly:
    `YYYY-MM-DDTHH:MM:SS[.fraction](Z|+HH:MM|-HH:MM)`.
    - An uppercase `T` and `Z`, never a space or a lowercase letter.
    - Seconds are required. Fractional seconds are allowed: one or more
      digits after the `.`, with no upper limit. Every digit in the value
      is an ASCII `0`–`9`. The reference servers keep the time as a
      JavaScript `Date`, so digits past the third (milliseconds) are
      accepted and dropped when the time is stored. The till sends
      `toISOString()`, so `.000Z` is normal.
    - An offset is `+HH:MM` or `-HH:MM`, with hours `00`–`23` and
      minutes `00`–`59`, and `-00:00` is accepted as UTC.
    - The date and time must be real calendar values: no `24:00`, no
      `2026-02-30`, and no leap second `:60`. Each of those is
      malformed.
  - **Anything else** that reaches the client-time stage is malformed:
    no zone, `+HHMM`, a date alone, a lowercase `t` or `z`, or a space
    separator. The message, verbatim on every backend, is
    `{path} must be an RFC 3339 time with Z or an offset`.
  - **It's checked before the bounds.** A field that fails the format
    gets only this message, not the bounds message. It follows the same
    stage, order, `; ` joining and limit of 10 as the bounds messages
    below.
  - **What core refuses earlier keeps core's message.** A value that
    isn't a string never reaches this stage: an envelope `createdAt`
    fails the batch's shape check, and a register command's time field
    that `Date.parse` can't read is refused by its payload check as
    `expected a valid date`. This rule covers the strings that reach the
    client-time stage.
  - **Never check the format with `Date.parse` alone.** V8's
    `Date.parse` accepts `2026-02-30`, `24:00`, a lowercase `t` or `z`,
    a space separator, a time with no zone (read as local time) and a
    `+HHMM` offset. Check the form against the pattern above, then the
    offset's hour and minute ranges, then that the date and time are
    real.
- **Upper bound:** at most 24 hours ahead of the server's clock, per ADR-038's value checks.
- **Lower bound:** not earlier than `2020-01-01T00:00:00Z`.
- **Outside either bound, it's malformed.** The server refuses the
  command as `invalid_payload`, naming the field's path (for example
  `createdAt`, `payload.createdAt` or `payload.closedAt`), with the same
  message shape for every command. It's never clamped to the bound.
- **The message, verbatim on every backend** (Front desk, 2026-09-30):
  `{path} must be a time from {floor} to {upperBound}`, for example
  `payload.closedAt must be a time from 2020-01-01T00:00:00Z to 2026-10-01T14:05:00Z`.
  - `{path}` is `createdAt` for the envelope and `payload.<field>` for
    every payload field.
  - `{floor}` is `2020-01-01T00:00:00Z`. `{upperBound}` is the server's
    clock plus 24 hours, read once per request, so every command in a
    batch gets the same bound. The check compares against that exact
    bound; the message shows it truncated to the second. Both times are
    ISO 8601 in UTC with `Z` and no fraction.
  - The client-time check is its own stage: after the command's other
    validation (`precheckCommand`) and before the command is claimed, so
    a replay returns its stored result and a refused command is never
    claimed. Its refusal carries only client-time messages: one per
    field that fails the format or the bounds, joined with `; `, at most 10, the envelope's
    field first, then the payload's in the order of its table on this
    page.

An offline till's old sales and sessions stay well inside the lower
bound; a time before it can only come from a broken clock.

## Instructions the server can't carry out

A refusal is for a problem that would make every sale from this till fail
until the store is fixed (a stock location, a sales channel), so it is
noticed at once and the retry applies. A problem with one sale's own
references (a customer unknown, deleted or in another channel) never
holds the sale: the sale is kept as a guest sale with a `customer_ignored`
warning naming the id, because a sale stuck in an outbox for days is
worse.

`customer_ignored` is one of `CommandWarning`'s codes in `@tallyui/core`
(#266): `{ code: 'customer_ignored'; customerId: string }`, the id the
till sent (1 to 64 characters), for a customer unknown, deleted or in
another channel. A warning never rejects a sale.

`figures_mismatch` (#257) is one warning per sale, `{ code:
'figures_mismatch'; fields: Array<{ field; tillMinor; serverMinor }> }`,
with one entry for each of `subtotalMinor`, `taxMinor` and
`discountMinor` that differs from the server's own computation.

`line_figures_mismatch` is one warning per sale, `{ code:
'line_figures_mismatch'; lines: Array<{ lineId; field; tillMinor;
serverMinor }> }`, with one entry for each line figure (`subtotalMinor`,
`taxMinor`, `discountMinor`, `totalMinor`) that differs from the
server's own computation, `lineId` being the line's `clientLineId`. It
is never sent inside `figures_mismatch`, so an older till keeps the
order-level figures.

## Reading the tables

- **Field** is the full path from the envelope; `[]` stands for every
  element of an array.
- **Since** is the version of that command type which declared the field.
  A field is refused in an earlier version, naming the version it needs
  (ADR-070 decision 1). `order.create` has versions 1, 2 (ADR-062) and 3
  (ADR-065); each `register.*` command versions on its own, and all five
  are at version 1. `order.refund` has version 1 only (ADR-080).
- An object or array has its own row, and each field inside it has one
  too. `payload` has no kind of its own: its fields are the rows of each
  command's table.
- A new field gets its row here, with its kind, when it is added
  (ADR-070 decision 3).

## Envelope (every command type)

The same seven fields in `CommandEnvelope` (`order.create`),
`RegisterCommandEnvelope` (the five `register.*` types) and
`OrderRefundEnvelope` (`order.refund`, whose `type` is `order.refund`
and `version` is 1: `commands.ts:37–38`).

| Field | Kind | Since |
|---|---|---|
| `id` | instruction | 1 |
| `type` | instruction | 1 |
| `version` | instruction | 1 |
| `payload` | none (its fields below) | 1 |
| `createdAt` | informational, client time; the time of the Retry for a sale refused for its time (#3593) | 1 |
| `deviceId` | informational | 1 |
| `attempt` | informational | 1 |

## `order.create`

Version 5 (ADR-075) adds fees, shipping and custom lines. “Recorded” fields use
the existing instruction (honoured by recording) kind. Charge identities are
stable per order and link each display row to its payload entry. Display mode
must equal the order's tax mode when charges are present; subtotal excludes charges.

| Field | Kind | Since |
|---|---|---|
| `payload.clientOrderId` | instruction | 1 |
| `payload.createdAt` | instruction (honoured by recording), client time; the time of the Retry for a sale refused for its time (#3593) | 1 |
| `payload.currency` | instruction | 1 |
| `payload.pricesIncludeTax` | instruction | 1 |
| `payload.lines` | instruction | 1 |
| `payload.lines[].clientLineId` | informational | 1 |
| `payload.lines[].variantId` | instruction | 1 |
| `payload.lines[].title` | informational | 1 |
| `payload.lines[].sku` | informational (ADR-092): a catalogue line's edited SKU, 1–100 characters; never on a custom line | 12 |
| `payload.lines[].quantity` | instruction | 1 |
| `payload.lines[].unitPriceMinor` | instruction | 1 |
| `payload.lines[].taxInclusive` | instruction | 1 (ADR-038 amendment 2, without a version bump) |
| `payload.lines[].discountMinor` | instruction | 2 (net from 4, see Amounts) |
| `payload.lines[].custom` | instruction (non-catalogue line, no variantId; takes discounts) | 5 |
| `payload.lines[].custom.name` | instruction (honoured by recording), 1–255 characters | 5 |
| `payload.lines[].custom.sku` | instruction (honoured by recording), optional, ≤ 64 characters | 5 |
| `payload.lines[].custom.taxStatus` | instruction (`taxable` or `none`) | 5 |
| `payload.lines[].custom.taxClass` | instruction (absent means standard), ≤ 64 characters | 5 |
| `payload.lines[].custom.virtual` | informational (ADR-099): `true` when present; sets the store product's virtual flag; needs the server's `customLineFacts.virtual` | 14 |
| `payload.lines[].custom.downloadable` | informational (ADR-099): `true` when present; sets the store product's downloadable flag; needs the server's `customLineFacts.downloadable` | 14 |
| `payload.fees`, `payload.shipping` | instruction (omitted when none; never discounted) | 5 |
| `payload.fees[].clientFeeId`, `payload.shipping[].clientShippingId` | identity (UUID, stable per order, ≤ 36 characters) | 5 |
| `payload.fees[].name`, `payload.shipping[].name` | instruction (honoured by recording), 1–255 characters | 5 |
| `payload.fees[].amountMinor`, `payload.shipping[].amountMinor` | instruction (integer ≥ 0 in the order's tax mode) | 5 |
| `payload.fees[].taxStatus`, `payload.shipping[].taxStatus` | instruction (`taxable` or `none`) | 5 |
| `payload.fees[].taxClass`, `payload.shipping[].taxClass` | instruction (absent means standard), ≤ 64 characters | 5 |
| `payload.fees[].taxMinor`, `payload.shipping[].taxMinor` | informational (integer ≥ 0; server differences give total_mismatch) | 5 |
| `payload.shipping[].methodId` | instruction (honoured by recording), ≤ 64 characters; absent means POS-entered | 5 |
| `payload.display.fees`, `payload.display.shipping` | instruction (honoured by recording), one row per payload charge | 5 |
| `payload.display.fees[].clientFeeId`, `payload.display.shipping[].clientShippingId` | identity (matches the payload charge) | 5 |
| `payload.display.fees[].amountMinor`, `payload.display.shipping[].amountMinor` | instruction (honoured by recording), integer in display mode, equal to payload charge | 5 |
| `payload.subtotalMinor` | informational | 1 |
| `payload.discountMinor` | instruction | 2 (net from 4, see Amounts) |
| `payload.taxMinor` | informational | 1 |
| `payload.totalMinor` | instruction | 1 |
| `payload.payments` | instruction | 1 |
| `payload.payments[].clientPaymentId` | identity (one id per payment for its whole life; the server accepts an id it saw on a refused order when a replacement order brings it) | 1 |
| `payload.payments[].method` | instruction (honoured by recording) | 1 |
| `payload.payments[].amountMinor` | instruction | 1 |
| `payload.payments[].tenderedMinor` | informational | 1 |
| `payload.payments[].changeMinor` | informational | 1 |
| `payload.payments[].reference` | informational; on a server-capture leg (6.14+) it is the PaymentIntent, which the store verifies (ADR-101) | 1 |
| `payload.payments[].methodId` | informational | 10 |
| `payload.payments[].sessionId` (optional; only when it is not the order's session) | instruction (honoured by recording) | 17 |
| `payload.payments[].noSession` (optional; `true` only) | instruction (honoured by recording) | any; marked only for a store that declares `paymentWithoutSession: 1` |
| `payload.display` | informational | 3 |
| `payload.display.currency` | informational | 3 |
| `payload.display.exponent` | informational | 3 |
| `payload.display.taxInclusive` | informational | 3 |
| `payload.display.subtotalMinor` | informational | 3 |
| `payload.display.discountMinor` | informational | 3 |
| `payload.display.taxMinor` | informational | 3 |
| `payload.display.totalMinor` | informational | 3 |
| `payload.display.orderDiscountMinor` | informational | 3 |
| `payload.display.lines` | informational | 3 |
| `payload.display.lines[].clientLineId` | informational | 3 |
| `payload.display.lines[].amountMinor` | informational | 3 |
| `payload.display.lines[].discounts` | informational | 3 |
| `payload.display.lines[].discounts[].discountId` | informational | 3 |
| `payload.display.lines[].discounts[].label` | informational | 3 |
| `payload.display.lines[].discounts[].amountMinor` | informational | 3 |
| `payload.taxByRate` | informational | 3 |
| `payload.taxByRate[].ratePpm` | informational | 3 |
| `payload.taxByRate[].code` | informational | 3 |
| `payload.taxByRate[].netMinor` | informational | 3 |
| `payload.taxByRate[].taxMinor` | informational | 3 |
| `payload.taxByRate[].grossMinor` | informational | 3 |
| `payload.customer` | instruction | 1 |
| `payload.customer.email` | instruction | 1 |
| `payload.customer.customerId` | instruction | 3 |
| `payload.customer.billing` | informational (#722) | 8, and 11 without `taxAddress` |
| `payload.customer.billing.*` | informational (#722) | 8, and 11 without `taxAddress` |
| `payload.customer.shipping` | informational (#722) | 8, and 11 without `taxAddress` |
| `payload.customer.shipping.*` | informational (#722) | 8, and 11 without `taxAddress` |
| `payload.customer.taxIds` | informational (ADR-092), at most 10 entries | 12 |
| `payload.customer.taxIds[].type` | informational (ADR-092), 1–32 characters | 12 |
| `payload.customer.taxIds[].value` | informational (ADR-092), 1–64 characters | 12 |
| `payload.customer.taxIds[].country` | informational (ADR-092), optional ISO 3166-1 alpha-2 code | 12 |
| `payload.registerId` | informational | 1 |
| `payload.cashierRef` | informational | 1 |
| `payload.cashierCheckId` | informational, store-issued id the till echoes, 1–255 characters | 15 |
| `payload.locationId` | instruction | 1 |
| `payload.sessionId` | instruction (honoured by recording) | 3 |
| `payload.note` | informational (ADR-083) | 7 |
| `payload.meta` | informational (ADR-092), at most 50 entries, keys unique | 12 |
| `payload.meta[].key` | informational (ADR-092), 1–255 characters, not starting with `_` | 12 |
| `payload.meta[].value` | informational (ADR-092), 0–1000 characters | 12 |
| `payload.taxAddress` | instruction, amount-bearing (#722): the address the sale was taxed on | 8 |
| `payload.coupons[].lines` | informational, amount-bearing (#790) | 9 |
| `payload.coupons[].lines[].clientLineId` | informational (#790) | 9 |
| `payload.coupons[].lines[].discountMinor` | informational, amount-bearing (#790) | 9 |
| `payload.coupons[].lines[].discountTaxMinor` | informational, amount-bearing (#790) | 9 |
| `payload.taxExempt` | instruction (tax exempt per sale): `true` when present; needs the server's `taxExempt` capability, and `taxExemptCoupons` too when the order carries coupons; never on `order.update` | the order's content version (capability, no version of its own) |
| `payload.taxExemptReason` | informational, staff-only: only on a tax-exempt order; needs the server's `taxExemptReason` capability; never on `order.update` | 13 |
| `payload.taxExemptReason.text` | informational, staff-only: 1–200 characters, trimmed | 13 |
| `payload.taxExemptReason.certificateId` | informational, staff-only: 1–64 characters, trimmed, optional | 13 |

- A discount, on the order or a line, is the cashier's price decision:
  the server honours it by applying or recording it, or refuses it.
  `payload.discountMinor` must equal the sum of `lines[].discountMinor`;
  a difference is a check of the command against itself, so
  `invalid_payload` (`@tallyui/core/server`'s
  `order-payload-shape.ts:58`), not a comparison with the server's
  computation. What each `discountMinor` means in each version is under
  "Amounts" below.
- `payload.customer` absent or `null` is the walk-in customer (ADR-038).
  A `customerId` the store cannot resolve (unknown, deleted or in another
  channel) is one sale's own reference, so the sale is kept as a guest
  sale with `customer_ignored`, never refused.
- `payload.taxAddress` (`billing` or `shipping`) names the customer
  address the till taxed the sale on, so the server taxes the order on
  the same address; it decides the tax, so a server that cannot honour it
  refuses the version. Absent means the store's base address. Version 8
  always carries it, with a non-empty `country` on that address; the
  addresses (`firstName`, `lastName`, `company`, `address1`, `address2`,
  `city`, `state`, `postcode`, `country`, `phone`, each at most 255
  characters) travel with it at 8 and later.
- `payload.customer.billing` / `.shipping` without `taxAddress` (version 11) are the customer's addresses on a sale not taxed by address: informational, stored on the order, never used to tax it (`docs/contract/order-create-v11.md`). Below 11 they are dropped, and at 9 and 10 an address without `taxAddress` is `invalid_payload`.
- `payload.coupons[].lines` (version 9) is each coupon's share of each line it reduced, apportioned so the shares sum exactly to the coupon's figures (`docs/contract/order-create-v9.md`). A server may ignore it and allocate the coupon itself, as at version 6. A server that writes per-line adjustments uses it as sent. At 9 every coupon carries it; below 9 none does.
- `payload.taxExempt` (tax exempt per sale) is an instruction.
  - **What it asks:** the store charges no tax on any line, fee or
    shipping. Every tax figure on such a payload is 0;
    `order-payload-shape.ts:77-96` refuses any other figure as
    `invalid_payload`.
  - **When it is sent:** at the order's content version, only to a store
    whose connector declares the `taxExempt` capability (ADR-094's
    capability pattern). With coupons it also needs `taxExemptCoupons`.
  - **The server's own check:** a server's batch guard (`precheckCommand`)
    refuses the field when its own `supported` list does not declare the
    capability (`batch.ts:138-142`). It refuses the field on
    `order.update` outright (`batch.ts:118`). So a plugin should build its
    `/tally/v1/info` declaration and that `supported` list from one
    constant.
  - **How a store declares it:**
    - A Vendure plugin's `/tally/v1/info` carries top-level
      `taxExempt: true`, a sibling of `contracts`. It adds
      `taxExemptCoupons: true` when a coupon's discount on an exempt
      order also carries no tax.
    - The Vendure connector counts only the literal `true`, and
      `taxExemptCoupons` only beside `taxExempt`
      (`connectors/vendure/src/capabilities.ts`).
    - The Woo connector derives `taxExempt` from the store's WCPOS
      version, whether the store is the fork, and its price mode
      (`wooTaxExemptGate`). It never declares `taxExemptCoupons`.
    - Medusa declares neither.
  - **The meaning is fixed for good** (front desk ruling, 2026-11-27):
    `taxExempt: true` means "an accepted exempt order carries zero tax".
    - Both fields stay bare booleans.
    - Any change of meaning gets a new field name, never a
      reinterpretation of this one. Published tills open on `true`, and a
      revert does not recall them.
- `payload.payments[].methodId` (version 10) is the payment method's own id on the platform, 1–64 characters, no NUL; `method` still decides cash. At 10 a leg may carry it; below 10 none does.
- `payload.customer.taxIds`, a catalogue line's `payload.lines[].sku` and `payload.meta` (version 12, ADR-092) are the sale's tax ids, an edited SKU and the order's custom fields: informational, stored on the order (`docs/contract/order-create-v12.md`). Below 12 they are dropped, and a payload below 12 that carries one is `invalid_payload` (`<field> requires version 12`).
- `payload.taxExemptReason` (version 13) is why a tax-exempt sale is exempt, plus an optional certificate number: informational and staff-only, never on a receipt, the customer display, the note or an error (`docs/contract/order-create-v13.md`). It needs the server's `taxExemptReason` capability. Under `'optional'` a cap below 13 drops it; under `'required'` an exempt sale never goes below 13.
- `payload.lines[].custom.virtual` and `payload.lines[].custom.downloadable` (version 14, ADR-099) are a custom line's facts: informational, no figure depends on them (`docs/contract/order-create-v14.md`). Only `true` is sent. The till sends them only when the server's `customLineFacts` lists every fact on the sale; otherwise the sale goes at 13 or lower without them and the order view marks them not sent. A payload below 14 that carries one is `invalid_payload` (`lines[<i>].custom.<fact> requires version 14`).
- `payload.payments[].sessionId` (version 17, ADR-107) is the register session that took this payment, 1 to 36 characters. Without it a new payment belongs to the session of the command that brings it, and a payment the server already has keeps the session it was recorded with. The server's figure for a session leaves out a payment that another session took (`docs/contract/order-create-v17.md`). A payload below 17 that carries one is `invalid_payload` (`payments[<i>].sessionId requires version 17`).
- `payload.payments[].noSession` (ADR-107) says that no register session took this payment. It has no version: it is sent at every one. The till marks a payment only for a store that declares `paymentWithoutSession: 1`, and sends the mark again even when the store has stopped. A server that does not declare it refuses the field with `invalid_payload` and `data: { paymentWithoutSession: 1 }` (`docs/contract/payment-without-session.md`).
- `payload.sessionId` is the session the server's register figures count
  the sale in (ADR-068 decision 13), and `payload.registerId` is the
  till's device id, never the drawer (ADR-068 decision 7a). A server
  without register support records `sessionId` verbatim; today medusapos
  keeps it as the order's `tally_session_id` metadata and vendurepos as
  `tallySessionId`.

### Amounts

What each amount in `order.create` means, as the till computes it today
(`@tallyui/pos` on `main`; file:line below is in `packages/pos/src`). It
is the contract a backend compares its own figures with, for example for
`figures_mismatch`: medusapos/app#133 and vendurepos/app#38 map their
figures to it. Every number in the examples was printed by running the
till's own `createOrderBuilder`, `finalizeOrder` and
`toOrderCreateEnvelope`.

The builder recomputes every figure on each change to the sale
(`order/order-builder.ts:151`, `:260`). `finalizeOrder` copies the
figures and adds `taxByRate` (`pos-order/finalize.ts:189`, `:204`), and
`toOrderCreateEnvelope` sends the stored order unchanged, so a resend
never recomputes (`pos-order/command.ts:56`).

#### Tax modes

- A line's **own mode** is its price's `taxInclusive` flag, or the
  order's `pricesIncludeTax` when the price has none
  (`order/order-builder.ts:273`).
- `lines[].taxInclusive` is sent only when that mode differs from
  `pricesIncludeTax` (`pos-order/finalize.ts:145`,
  `order/order-builder.ts:311`); absent means the order's mode.
- An order with such a line is **mixed**. That line's `unitPriceMinor`
  is in its own mode, and so is its `discountMinor` up to version 3.

#### Discounts and how the order discount is spread

- A line discount is on `unitPriceMinor × quantity`: a percentage of
  it, or a fixed amount capped at what the earlier ones leave
  (`order/order-builder.ts:105`).
- An order discount is applied before tax is computed: each line is
  taxed on its amount after its share of it. It is not tax-exclusive,
  because its base is the sum of every line's amount after its line
  discounts, each in its own mode (tax-inclusive for an inclusive line),
  so a mixed order's base mixes modes. A percentage is taken of that
  base (several percentages add up rather than compound); a fixed
  amount of what is left (`order/order-builder.ts:158`).
- The order discount is then spread over the lines in proportion to
  those same after-line-discount amounts, by largest remainder, ties to
  the earlier line (`order/allocate-order-discount.ts:11`,
  `order/order-builder.ts:166`). Each line's share is part of its
  `discountMinor`, in the line's own mode.
- Each line is taxed on `unitPriceMinor × quantity − discountMinor`
  (`order/order-builder.ts:115`): after both kinds of discount.

#### Definitions

- `lines[].unitPriceMinor`: the unit price as sold, before any
  discount, in the line's own mode (`order/order-builder.ts:297`,
  `pos-order/command.ts:86`).
- `lines[].discountMinor`: the line's own discounts plus its share of
  the order discount; absent when 0 (`order/order-builder.ts:114`,
  `pos-order/command.ts:88`).
  - **Version 4:** tax-exclusive (net). An exclusive line's is
    unchanged; an inclusive line's discount D on its amount A
    (`unitPriceMinor × quantity`) is `net(A) − net(A − D)`, exact in
    micro-units from the line's tax, rounded half away from zero per
    line (`pos-order/command.ts:48`).
  - **Version 3 and earlier:** in the line's own mode.
- `payload.discountMinor`: the order's line and order discounts
  together, the sum of `lines[].discountMinor` in every version (core's
  `order-payload-shape.ts:58` refuses a command where it differs).
  Absent when 0. It is never the order discount alone.
  - **Version 4:** tax-exclusive, like `subtotalMinor`: since
    `totalMinor = subtotalMinor + taxMinor`, the discount that produced
    that subtotal is net of tax too. Core accepts version 4, and the
    till's envelope builder (`toOrderCreateEnvelope`) produces it when
    capped at 4 or more (`pos-order/command.ts:70`).
  - **Version 3 and earlier:** the sum of each line's discount in its
    own mode, so it is tax-inclusive in an inclusive order and mixes
    modes in a mixed one (the mixed example below: 750 = 596
    tax-inclusive + 154 tax-free).
  - **The till sends version 4 to a server that advertises 4.** An
    order goes out at the version of its first send, and every retry
    resends it (`sentVersion`), even after the server upgrades. When
    the server's max is unknown, the till sends 3 or lower. So
    `discountMinor` is net only in a version-4 command; a backend
    that advertises 4 still receives version 3 for orders first sent
    before it did.
- `payload.taxMinor`: the sum of every line's exact tax, rounded once
  for the order (`order/order-builder.ts:36`, `:38`); line tax is on
  the line's amount after all discounts.
- `payload.totalMinor`: what the customer pays. It is the sum of every
  line's amount after all discounts, each in its own mode, plus the
  exclusive lines' tax rounded once (`order/order-builder.ts:41`); the
  payments sum to it (`pos-order/finalize.ts:171`).
- `payload.subtotalMinor`: `totalMinor − taxMinor`
  (`order/order-builder.ts:42`), so **after all discounts and without
  tax, in every mode**, whatever `pricesIncludeTax` says. It is not a
  before-discount subtotal. A backend whose own subtotal is before
  discounts compares its after-discount, tax-free figure with it.
- `display.*` (v3) is the receipt, in the order's mode
  (`display.taxInclusive` = `pricesIncludeTax`,
  `pos-order/finalize.ts:193`):
  - `display.lines[].amountMinor`: `unitPriceMinor × quantity`, before
    any discount; a line in the other mode is converted, and such lines
    also take the rounding residue (`order/order-builder.ts:190`,
    `:208`).
  - `display.lines[].discounts[].amountMinor`: each line discount,
    converted on its own into the order's mode
    (`order/order-builder.ts:185`, `:46`).
  - `display.orderDiscountMinor`: the lines' order-discount shares,
    each converted on its own, summed (`order/order-builder.ts:188`,
    `:195`). In a mixed order it is not the amount the cashier entered.
  - `display.discountMinor`: `orderDiscountMinor` plus every line
    discount row (`order/order-builder.ts:196`).
  - `display.subtotalMinor`: before discounts, in the order's mode:
    `totalMinor + discountMinor` when inclusive, `totalMinor −
    taxMinor + discountMinor` when exclusive
    (`order/order-builder.ts:198`).
  - `display.taxMinor` and `display.totalMinor` equal `payload.taxMinor`
    and `payload.totalMinor` (`pos-order/finalize.ts:192`).
- `taxByRate[]` (v3), one entry per tax `code` and `ratePpm`
  (`tax/exact.ts:180`, called at `pos-order/finalize.ts:189`):
  - `netMinor`: the tax-free base of each line carrying that rate,
    summed. An exclusive line's base is its amount after discounts; an
    inclusive line's is that amount minus its own tax, **rounded per
    line** (`tax/exact.ts:192`). Under stacked rates (ADR-040) a line's
    net is the taxable base for each rate, so `taxByRate[].netMinor` is
    per rate and not additive across rates, and it is rounded per line
    where `subtotalMinor` is one figure, so nobody sums the nets
    against `subtotalMinor`.
  - `taxMinor`: the rate's exact tax floored, then the order's leftover
    units by largest remainder, ties to the higher rate, so the rates
    sum to `payload.taxMinor` (`tax/exact.ts:203`, `:210`). That sum
    always holds: finalize throws otherwise
    (`pos-order/finalize.ts:196`), and core's v3 check refuses a
    command where it differs (`@tallyui/core/server`'s
    `fiscal-figures.ts:59`).
  - `grossMinor`: `netMinor + taxMinor` (`pos-order/finalize.ts:190`).

#### Rounding

- **Tax is rounded once per order, half away from zero.** Each line's
  tax is kept exact in micro-units (a millionth of a minor unit):
  exclusive tax is exactly `amount × ratePpm`; inclusive tax is
  `amount × rate / (1 + rate)` rounded half away from zero to a
  micro-unit (`tax/exact.ts:24`). The order's micro-units are summed and
  rounded half away from zero to a minor unit by `roundMicrosToMinor`
  (`tax/exact.ts:48`) at `order/order-builder.ts:38`.
- The total adds the exclusive lines' tax, rounded on its own by the
  same function (`order/order-builder.ts:41`). In a single-mode order
  that is the same rounding (exclusive) or nothing (inclusive); in a
  mixed order it is a second rounding, and `subtotalMinor` absorbs any
  difference.
- An inclusive line with stacked rates splits its tax across them by
  truncating division, the last rate taking the rest
  (`order/order-builder.ts:120`); the line's sum is unchanged.
- A percentage discount is rounded half away from zero
  (`order/order-builder.ts:25`, `:145`); a fixed one is whole minor
  units already. The order discount's spread is by largest remainder.
- Display conversions round each amount on its own
  (`order/order-builder.ts:46`); `taxByRate` floors and hands out the
  remainder, as above.
- `computeOrderTax` (`tax/exact.ts:75`) is exported but not on the sale
  path; it is not how `order.create`'s figures are made.

##### Store rounding strategies (#287)

Everything above is the **default**: `per_order`, half away from zero.
A server that advertises `ServerCapabilities.taxRounding` gets its own
strategy instead (ADR-071). It is a capability, not an `order.create`
version: the envelope and its versions don't change. The app passes it
to `TaxProvider` as `rounding`; each sale takes it from its tax context
when it starts, and the order records it as `taxRounding`. Each
granularity reproduces a store's own arithmetic to the unit, from
@vendure/core 3.7.3's code (file:line in `dist/`), measured by
vendurepos on 9,680 orders (vendurepos/app#38, comment 5904115438).

The three granularities are `per_order`, `per_line_items` and
`per_rate_group_items`, with the algorithms in the table below. Two
more points apply to them all:
- **Stacked rates.** `r` is the sum of a line's rates, because Vendure
  sums a line's tax lines (`order-line.entity.js:121-122`). Vendure's
  default gives a line one tax line
  (`default-tax-line-calculation-strategy.js:14`). A custom
  `TaxLineCalculationStrategy` may return several
  (`tax-line-calculation-strategy.d.ts:36`). With stacked rates the
  till's order figures (subtotal, tax, total) follow Vendure exactly.
  Under `per_rate_group_items` the per-rate rows match too: each row is
  its group's tax (`order-level-tax-calculation-strategy.js:51-76`).
  Under `per_line_items` only the per-rate rows can differ, by up to a
  unit per stacked item: Vendure rounds each rate's share of an item's
  tax on its own (`default-order-tax-calculation-strategy.js:38-86`),
  while the till gives the last rate the remainder so its `taxByRate`
  rows always sum to `taxMinor` (#312). A server whose tax-line strategy
  isn't Vendure's default advertises `custom`.
- **Code:** `tax/exact.ts:129` (`roundedTaxByRate`), and for the
  order figures `order/order-builder.ts:33`.
- **Known gap: inclusive lines under `per_rate_group_items`.**
  - Vendure charges `Σ rounded item nets + Σ group taxes`, which can
    differ from the shelf prices: two 0.10 lines at 19% and two at 7%
    pay 0.38, not 0.40.
  - The display (ADR-063) has no row for such a difference. So an
    order with **any** inclusive line keeps the default `per_order`
    figures and `taxByRate` rows for the whole order, a mixed order
    included. The till logs one warning per tax context
    (`tax/exact.ts:133`, `order/order-builder.ts:170`).
  - Until the contract carries a display rounding row (#310), such
    stores see `figures_mismatch` on those baskets, as a warning, never
    a refusal.
  - All-exclusive orders follow Vendure exactly.
- **Rate names.** The till knows a line's rate name only when the app
  maps each tax class to it: `TaxProvider`'s `rateCodes` (tax class →
  the backend's rate name). A line priced from a tax class (#288)
  carries it as `taxLines[].code` (`order/order-builder.ts:271`); an
  unmapped class carries none.
- **Modes.** `half_away_from_zero` is the till's own rounding.
  `half_up` is `Math.round`'s rule, Vendure's `DefaultMoneyStrategy`
  (`default-money-strategy.js:19-21`). They differ **only on an exact
  negative half**: −59.5 is −59 half up and −60 away from zero; +59.5
  is 60 in both. Every rounding the strategy makes uses the mode
  (`tax/exact.ts:41`). Discount percentages and display conversions
  keep half away from zero. **A Vendure store advertises `half_up`.**
- **`custom`** (no mode): the store's rounding can't be described, for
  example a custom money or tax strategy. The till computes exactly as
  with no strategy. **Such a server never emits `figures_mismatch` for
  `subtotalMinor` or `taxMinor`.**
- **Identities.** The identities table below is for the default. Under
  the item granularities, `totalMinor = subtotalMinor + taxMinor` and
  `Σ taxByRate[].taxMinor = taxMinor` still hold. So does every
  inclusive-column identity: an inclusive line always pays its amount,
  and the known gap above keeps it so.

**How a server advertises it.** The response of
`GET {baseUrl}/tally/v1/info` (ADR-062) carries a **top-level
`taxRounding` key, a sibling of `contracts`**, whose value is exactly
core's `TaxRounding`:

```json
{ "contracts": { "order.create": [1, 2, 3] },
  "taxRounding": { "granularity": "per_rate_group_items", "mode": "half_up" } }
```

or `"taxRounding": { "granularity": "custom" }`. Core's
`parseInfoCapabilities` reads it (`parseTaxRounding`), for the Medusa and
Vendure connectors alike:
- **Absent** means the default (`per_order`, half away from zero).
- **Malformed** (an unknown granularity, a missing or unknown `mode` on a
  granularity that needs one, `null`, or not an object) makes the whole
  read unknown, with one warning: the till's store settings wait and
  retry, and never sell on the default (#341). A 2xx whose body is not
  JSON is unknown too, without a warning. A 404 is an older plugin and
  means the default.
- **`custom` ignores `mode`**: a `mode` sent with it is dropped.
- Extra keys are dropped.

##### The algorithms side by side, from the stores' code (#287)

These are the algorithms as each store's code runs them on a till's
sale, and as the till builds them. Notation: a line's `A` is
`unitPriceMinor × quantity` before any discount, and its `D` is its
`lines[].discountMinor` (its line discounts plus its share of the order
discount, ADR-062). Both are in the line's own mode. `r` is the sum of
its rates, and `round` is the mode. Vendure rounds half up everywhere
(`default-money-strategy.js:19-21`).

**How a till's discount reaches Vendure** (vendurepos/app, per
vendurepos):
- Each discounted line gets one negative `TALLY-DISCOUNT` surcharge with
  `listPrice = −lines[i].discountMinor`, `listPriceIncludesTax` set to
  the line's mode, and the line's own `taxLines`
  (`packages/vendure-plugin/src/service/order-create.service.ts:654-663`).
- The order discount is never posted on its own. The till has already
  spread it onto the lines (`src/vendored/payload-shape.ts:53-56`).
- No promotions run (`applyPriceAdjustments(ctx, order, [])`,
  `order-create.service.ts:667`). So a line's `proratedLinePrice` is
  the undiscounted line, `A`.

| Step | `per_order` (the till's default; medusapos, `half_away_from_zero`) | `per_line_items` (Vendure's default + surcharges; Vendure advertises `half_up`) | `per_rate_group_items` (Vendure's order-level + surcharges; Vendure advertises `half_up`) |
|---|---|---|---|
| Items taxed | each line at `A − D` | each line at `A`, and each discount surcharge at `−D`, as separate items | the same items as `per_line_items` |
| Item net | exclusive `A − D`; inclusive not rounded | exclusive `A`, `−D`; inclusive `round(A / (1 + r))`, `round(−D / (1 + r))` | the same as `per_line_items` |
| Item tax | exact micro-units, not rounded | exclusive `round(A × r)`, `round(−D × r)`; inclusive gross − net | none: taxed per group |
| Where rounding happens | once: `round(Σ exact tax)` | once per item | inclusive item nets (not built: the known gap), then once per group: `round(Σ net × rate)` |
| `taxMinor` | that one rounding | Σ item taxes | Σ group taxes |
| `subtotalMinor` | `totalMinor − taxMinor` | Σ item nets | Σ item nets |
| `totalMinor` | Σ inclusive `A − D` + Σ exclusive `A − D` + `round(Σ exclusive tax)` | `subtotalMinor + taxMinor`, which is Σ `A − D` for inclusive items | `subtotalMinor + taxMinor`, which can differ from Σ `A − D` for inclusive items |
| `taxByRate` rows | each rate floored, the remainder by largest remainder | per rate, Σ item taxes at that rate; a stacked item's shares by `r_i / r`, the last rate taking the rest | one row per group: Σ item nets, and the group's tax |

- **`per_order`:**
  - The till: `order/order-builder.ts:34-42`.
  - The store's rounding is the medusapos plugin's, not Medusa core's
    (per medusapos):
    - Medusa 2.21 never rounds order totals. They stay BigNumber
      decimals (`toPrecision(20)`: `@medusajs/utils`
      `totals/big-number.js:24-28`,
      `totals/create-raw-properties-from-bignumber.js:39-41`), and
      `totals/cart/index.js:61`, `:106` and `:116` add item taxes
      without rounding.
    - The plugin rounds once per order, half away from zero:
      `majorToMinor` in medusapos's
      `packages/medusa-plugin/src/workflows/tally-order-create/money.ts:15-32`.
      It uses BigInt, rounds the magnitude up when remainder × 2 ≥
      divisor, then applies the sign. It is applied to the order total
      at `run.ts:189`.
    - The plugin doesn't convert tax on main yet. The measurement of 0
      differences in 340,230 sales applied the same `majorToMinor` to
      `raw_tax_total`, which is how medusapos#133's `figures_mismatch`
      will compare.
- **`per_line_items`:**
  - A line's price and price with tax are
    `roundMoney(unitPrice, quantity)`, which is `Math.round(value × quantity)`
    (`order-line.entity.js:193-204`, `:249-261`; `round-money.js:13-18`).
  - A surcharge's price is `round(listPrice)` exclusive or
    `round(netPriceOf(listPrice, r))` inclusive. Its price with tax is
    `round(grossPriceOf(listPrice, r))` exclusive or `round(listPrice)`
    inclusive (`surcharge.entity.js:33-38`).
  - So with `listPrice = −D`:
    - exclusive: the price is `−D` and the tax is `round(−D × r)`;
    - inclusive: the price with tax is `−D`, the net is
      `round(−D / (1 + r))`, and the tax is `−D` minus that net.
  - The totals add up the lines and the surcharges
    (`default-order-tax-calculation-strategy.js:22-29`).
  - Each item's tax-summary share is `round(item tax × r_i / r)` (`:38-86`).
    That is exactly the item's tax when the item has one rate. With
    stacked rates the till's last rate takes the rest instead, so its
    rows always sum to `taxMinor`. Vendure's own summary can miss its
    tax by a unit there.
  - The till: each line with `D > 0` becomes two items, `A` and `−D`
    (`tax/exact.ts:139`). A return line's negative `discountMinor` is
    the cap that holds it at 0, not a discount, so it stays one item.
- **`per_rate_group_items`:**
  - Lines join their groups at `proratedLinePrice`
    (`order-level-tax-calculation-strategy.js:84-87`), and surcharges at
    `surcharge.price` (`:88-91`).
  - A surcharge carries its line's tax lines, so it has the same key
    (`:103`) and joins its line's group.
  - Each group's tax is `round(taxPayableOn(Σ net, rate))`
    (`:37-39`, summary `:51-77`), and the totals are `:44-49`.
  - On an all-exclusive order, item nets aren't rounded. So each
    group's Σ net is Σ `A` + Σ `−D` = Σ `A − D`: the same figures as
    folding the discounts into the lines (0 of 1,000 measured).
- **Why half up matters for discounts:**
  - A discount item's tax is negative, so an exact half such as `−0.5`
    differs by mode. At 25% that happens when `D mod 4 = 2`.
  - With half away from zero, 491 of the 1,000 default/exclusive
    baskets differ from Vendure. With half up, 0 differ.
- **Worked example: default strategy, exclusive, 25%.**
  - The basket: TOTE 1499 × 3 = 4497 with `D` 899, and TEE 1999 × 5 = 9995
    with `D` 2520.
  - Vendure: 1124 − 225 + 2499 − 630 = **2768**.
  - Discounts folded into the lines: `round(3598 × 25% = 899.5) = 900`,
    and `round(7475 × 25% = 1868.75) = 1869`, so 2769.
- **Worked example: the same basket inclusive, order-level.**
  - The nets are 3598, −719, 7996 and −2016, which sum to 8859.
  - The tax is `round(2214.75) = 2215`.
  - The total is 11074, against 11073 on the shelf (Σ `A − D`).
  - The till, under the known gap, keeps `per_order`'s 8858 / 2215 /
    11073 here.
  - The vendurepos plugin (vendurepos/app main,
    `packages/vendure-plugin/src/service/order-create.service.ts:670-678`)
    adds an untaxed surcharge `sku: 'TALLY-ROUNDING'`. Its `listPrice` is
    `bridgeMinor = payload.totalMinor − serverMinor`, −1 here, so that
    the order charges the till's 11073. It records `total_mismatch`
    with `bridgeMinor`.
  - #310's display rounding row will be the receipt's explanation of
    that same bridge.

**Folding the discounts into the lines** (the dropped plain `per_line`)
matches no store's code on a discounted basket. On undiscounted
baskets it is `per_line_items` exactly. On discounted ones it differed
from Vendure on 387 of 1,000 exclusive and 290 of 1,000 inclusive
baskets.

**The display gap (#310) under the item granularities:**
- `per_line_items`: no gap. Each item pays its own price with tax, so
  an inclusive line pays `A` and its surcharge `−D`, and the total is
  Σ `A − D`, which is what the display shows.
- `per_rate_group_items`: any order with an inclusive item (line or
  surcharge) could differ from Σ `A − D`, in either direction: +1 in the
  example above. Discounts add items, so a difference is more likely.
  That is the known gap above.

**The measurement.**
- The set is vendurepos's #38 measurement (vendurepos/app#38):
  - 9,680 orders, of which 1,420 are scored undiscounted baskets;
  - 1,000 discounted v2 baskets saved through real Vendure 3.7.3 in each
    of 4 cells: default and order-level strategy, prices exclusive and
    inclusive.
  - Their data reproduces Vendure's own figures in 4,000 of 4,000
    cases.
- Of 1,000 baskets per cell, those where the tax differs:

  | Rule | default excl | default incl | order-level excl | order-level incl |
  |---|---:|---:|---:|---:|
  | discounts folded into the line (dropped) | 387 | 290 | 0 | 98 |
  | per item, half up | 0 | 0 | 0 | 0 |
  | per item, half away from zero | 491 | 0 | 0 | 0 |

  In the order-level inclusive cell, the folded rule's subtotal differs
  on 290 baskets and its total on 294.
- The data stays in vendurepos. To score the till, one of two things
  is needed:
  1. vendurepos calls `@tallyui/pos`'s
     `taxFiguresForBasket(currency, pricesIncludeTax, lines, rounding)`
     (`order/tax-figures.ts`) over its saved baskets and reports the
     counts per cell. This is preferred, because no data leaves
     vendurepos.
     - Each line is `{ unitPriceMinor, quantity, discountMinor,
       taxInclusive, taxLines: [{ code, ratePpm }] }`.
     - It returns `{ subtotalMinor, taxMinor, totalMinor, taxByRate }`,
       exactly as a sale computes them, the known gap included.
  2. vendurepos exports anonymised fixtures that a TallyUI test
     replays. Each basket needs:
     - each line's `A`, `D`, mode, rate name and value;
     - Vendure's `subTotal`, `subTotalWithTax`, the bridge and
       `taxSummary`.
- Either way, the bar is 0 differences in every cell, and on the 1,420
  undiscounted baskets.

#### Identities

| Identity | Exclusive | Inclusive | Mixed |
|---|---|---|---|
| `totalMinor = subtotalMinor + taxMinor`, except when the lines sum below 0 (a net return): then `totalMinor` is clamped at 0 while `subtotalMinor + taxMinor` stays negative (`order/order-builder.ts:42`) | holds | holds | holds |
| `Σ taxByRate[].taxMinor = taxMinor` (`pos-order/finalize.ts:196`; core refuses otherwise) | holds | holds | holds |
| `subtotalMinor = Σ unitPriceMinor × quantity − Σ lines[].discountMinor` | holds | no | no |
| `totalMinor = Σ unitPriceMinor × quantity − Σ lines[].discountMinor` | no | holds | no |
| `display.totalMinor = display.subtotalMinor − display.discountMinor (+ taxMinor when exclusive)` | holds | holds | holds |
| `display.subtotalMinor = Σ display.lines[].amountMinor` | holds | holds | holds |
| `display.discountMinor = display.orderDiscountMinor + Σ discount rows` | holds | holds | holds |
| `display.subtotalMinor = Σ unitPriceMinor × quantity` | holds | holds | no |

The rows with `Σ lines[].discountMinor` use version 3's figures, each
line's discount in its own mode. In version 4, `Σ net(A) −
payload.discountMinor = subtotalMinor` holds in all four worked
examples below, with each line's net(A) exact and the sum rounded once
(`pos-order/command-v4.test.ts`). It is not listed as an identity,
because each line's net discount is rounded on its own.

`totalMinor = subtotalMinor − discountMinor + taxMinor` is never an
identity: `subtotalMinor` has already had every discount taken off, so
subtracting `discountMinor` again is wrong. With no discount it is just
`subtotalMinor + taxMinor`.

#### Worked examples

Rate 10% (`ratePpm` 100000), AUD. Line a is 2 × 12.50 with a 10% line
discount; line b is 1 × 9.99; a fixed 5.00 order discount. Line a's
discount is 250 + a 346 share and line b's a 154 share (500 spread
2250 : 999). "Mixed" is an inclusive order whose line b is exclusive
(`lines[1].taxInclusive: false`), then an exclusive order whose line b
is inclusive.

| Field | Exclusive | Inclusive | Mixed (incl. order) | Mixed (excl. order) |
|---|---|---|---|---|
| `lines[0]` unit × qty, `discountMinor` | 1250 × 2, 596 | 1250 × 2, 596 | 1250 × 2, 596 | 1250 × 2, 596 |
| `lines[1]` unit × qty, `discountMinor` | 999 × 1, 154 | 999 × 1, 154 | 999 × 1, 154 (excl.) | 999 × 1, 154 (incl.) |
| `subtotalMinor` | 2749 | 2499 | 2576 | 2672 |
| `discountMinor`, version 3 (as sent today) | 750 | 750 | 750 | 750 |
| version 4: `lines[].discountMinor`, `discountMinor` | 596, 154; 750 | 542, 140; 682 | 542, 154; 696 | 596, 140; 736 |
| `taxMinor` | 275 | 250 | 258 | 267 |
| `totalMinor` | 3024 | 2749 | 2834 | 2939 |
| `display.subtotalMinor` | 3499 | 3499 | 3599 | 3408 |
| `display.discountMinor` | 750 | 750 | 765 | 736 |
| `display.orderDiscountMinor` | 500 | 500 | 515 | 486 |
| `display.lines[].amountMinor` | 2500, 999 | 2500, 999 | 2500, 1099 | 2500, 908 |
| `display.lines[].discounts[]` | [250], [] | [250], [] | [250], [] | [250], [] |
| `taxByRate[0]` net, tax, gross | 2749, 275, 3024 | 2499, 250, 2749 | 2576, 258, 2834 | 2672, 267, 2939 |

- Exclusive: tax is (1904 + 845) × 10% = 274.9, so 275.
- Inclusive: tax is 173.090909 + 76.818182 = 249.909091, so 250; the
  customer pays 3499 − 750 = 2749.
- Mixed, inclusive order: the total is 1904 + 845 + 85 (line b's 84.5
  tax, rounded half away from zero) = 2834; the tax is 257.590909, so
  258. Version 3's `discountMinor` 750 adds line a's tax-inclusive 596
  to line b's tax-free 154; version 4 sends line a's as 542 net, so
  696. The display shows line b's share as 169 and the order discount
  as 515.
- In the exclusive order version 3's 750 is already tax-exclusive, so
  version 4 sends the same figures; in the inclusive and mixed orders
  they differ.

Where rounding shows (three lines of 1 × 3.33 at 10%):

| Field | Exclusive | Inclusive |
|---|---|---|
| each line's exact tax (minor units) | 33.3 | 30.272727 |
| `taxMinor` (once per order) | 100 (per line would be 99) | 91 (per line would be 90) |
| `subtotalMinor`, `totalMinor` | 999, 1099 | 908, 999 |
| `taxByRate[0]` net, tax, gross | 999, 100, 1099 | 909, 91, 1000 |

In the inclusive order `taxByRate`'s net is 3 × (333 − 30) = 909 and its
gross 1000, one more than `subtotalMinor` and `totalMinor`: the nets are
rounded per line, which is why they are not summed against the
subtotal. `taxByRate[0].taxMinor` is 100 and 91, equal to `taxMinor`,
as in every example here. A single
line of 0.25 at 10% exclusive has 2.5 cents of tax and sends
`taxMinor` 3 (half away from zero; half to even would give 2).

## `order.refund`

Version 1 (ADR-080) is an online refund against one order, counted in
the session that made it. The till sends it alone, as a one-command
batch, and never puts it on an outbox; the command `id` is the
idempotency key (ADR-080 decisions 1 and 2, `docs/DECISIONS.md:5363`,
`:5371`). The payload is `OrderRefundPayload` and each line an
`OrderRefundLine` (`packages/core/src/types/commands.ts:28–35`). The
shared shape check is `refundPayloadErrors` in `@tallyui/core/server`
(`packages/core/src/server/refund-payload-shape.ts`, cited below as
`refund-payload-shape.ts`); a plugin runs it before any lookup
(`refund-payload-shape.ts:1`, `docs/DECISIONS.md:5394`).

Amounts are integers in the store's minor units, with tax: the payload
carries no currency field, and quantities, not prices, for its lines
(`commands.ts:30–35`, `docs/DECISIONS.md:5396`).

| Field | Kind | Required | Units and values | Since |
|---|---|---|---|---|
| `payload.clientRefundId` | identity, instruction (honoured by recording) | yes | string, 1–64 characters | 1 |
| `payload.orderId` | instruction | yes | string, 1–64 characters: the store's order id | 1 |
| `payload.clientOrderId` | informational | no | string, 1–64 characters when present | 1 |
| `payload.lines` | instruction | yes (may be empty) | array, at most 500 | 1 |
| `payload.lines[].orderLineId` | instruction | yes | string, 1–64 characters: the store's line id, unique in `lines` | 1 |
| `payload.lines[].quantity` | instruction | yes | integer ≥ 1, units of the line | 1 |
| `payload.lines[].restock` | instruction | yes | boolean | 1 |
| `payload.shippingMinor` | instruction | yes | integer ≥ 0, minor units with tax (unsigned) | 1 |
| `payload.adjustmentMinor` | instruction | yes | integer, minor units with tax (signed) | 1 |
| `payload.totalMinor` | instruction | yes | integer ≥ 0, minor units with tax (unsigned) | 1 |
| `payload.destination` | instruction | yes | `original_method` or `cash` | 1 |
| `payload.reason` | instruction (honoured by recording) | yes | string, non-empty after trim, at most 500 characters | 1 |
| `payload.registerId` | instruction | yes | string, 1–64 characters | 1 |
| `payload.sessionId` | instruction | yes | string, 1–64 characters | 1 |
| `payload.cashierRef` | informational | no | string, 1–64 characters when present | 1 |
| `payload.cashierCheckId` | informational | no | string, 1–255 characters, no NUL, when present: the store-issued cashier check id the till echoes | 3 |
| `payload.createdAt` | informational, client time | yes | ISO 8601 string, the till's clock | 1 |

### What the server checks

The shape check (`refundPayloadErrors`) refuses as `invalid_payload`;
the rest are the refusal codes of ADR-080 decision 5
(`OrderRefundRejectionCode`, `commands.ts:46–47`;
`docs/DECISIONS.md:5408–5418`), each a per-command `rejected` result.

- **The envelope.** `type` `order.refund` passes `validateBatch`
  (`packages/core/src/server/batch.ts`). `precheckCommand` refuses a
  `version` the server's own `supported.orderRefund` list does not hold
  as `unsupported_version`, with `data: { orderRefund }` the server's
  highest version, or 0 and the message "this server takes no refunds"
  when it lists none (`unsupportedOptional` in `batch.ts`). At a
  supported version it then repeats the shape check and refuses a
  malformed payload as `invalid_payload`, at most ten errors (#1346).
  Core checks
  `SUPPORTED_ORDER_REFUND_VERSIONS = [1, 2, 3]`
  (`packages/core/src/server/versions.ts`). Version 2 is version 1 plus
  the optional `cashRoundingMinor` below (ADR-080 amendment 4); the till
  sends it only to a server that lists 2. Version 3 is version 2 plus the
  optional `cashierCheckId`; core checks it, and the till does not build
  it yet.
- **The payload as a whole.** It must be a plain object, or the only
  error is `payload: expected an object` (`refund-payload-shape.ts:4–9`).
  A field outside the table is `<field>: unknown field for order.refund
  version <n>`, at the envelope's version, and one inside a line is
  `lines[<i>].<field>: …` (`refund-payload-shape.ts:10–14`, `:30–34`).
  `precheckCommand` checks the payload at the envelope's version
  (`batch.ts:105`). Every other error reads
  `<path>: expected <rule>`, and the check stops at 10 errors
  (`refund-payload-shape.ts:6–8`). Every string must be NUL-free
  (`refund-payload-shape.ts:10–12`; `docs/DECISIONS.md:5394`).
- **`clientRefundId`, `orderId`, `registerId`, `sessionId`.** A
  non-empty string of at most 64 characters (`refund-payload-shape.ts:20–26`).
  `clientRefundId` is the refund's own identity, minted once by the till,
  recorded and not an idempotency key (`docs/DECISIONS.md:5381`); the
  till keys its local `pos_refunds` record by it
  (`packages/pos/src/refund/submit-order-refund.ts:22`,
  `packages/pos/src/refund/pos-refund.ts:17`). The vendurepos plugin
  refuses a new command id whose `clientRefundId` it has already applied,
  as `invalid_payload` with the message `clientRefundId: <id> is already
  refund <refundId>` (ADR-080 amendment 3, `docs/DECISIONS.md:5530–5533`).
  `orderId` is the store's order id, `StoreOrder.id`
  (`packages/core/src/types/orders.ts:44`). An order the server will not
  refund is `order_state` with `data: { state }`, and an order the POS
  did not take is `not_till_order` (`docs/DECISIONS.md:5415–5416`).
- **`registerId` and `sessionId`.** `sessionId` must be an open session
  of `registerId` on the store, or the refusal is `no_open_session` with
  `data: { sessionId }`: unknown, counting, closed or superseded
  (`docs/DECISIONS.md:5418`; `commands.ts:55`). The session must be
  open, not counting (`docs/DECISIONS.md:5425`). The refund counts in this session's
  register figures, never the sale's (`docs/DECISIONS.md:5432–5435`); at
  the till, `deriveExpected` lowers expected per method by each applied
  record of the session (`packages/pos/src/register/expected.ts:78–80`).
- **`clientOrderId` and `cashierRef`.** Optional; when present, a
  non-empty string of at most 64 characters (`refund-payload-shape.ts:22–25`).
  ADR-080 gives them no other rule (`docs/DECISIONS.md:5383`, `:5391`).
- **`lines`.** An array of at most 500, which may be empty when only
  shipping or an adjustment is refunded (`refund-payload-shape.ts:27`;
  `docs/DECISIONS.md:5384`). Each line is a plain object
  (`refund-payload-shape.ts:31–34`):
  - `orderLineId` is a non-empty string of at most 64 characters, unique
    in `lines` (`refund-payload-shape.ts:40–46`). It names
    `StoreOrderLine.id` (`orders.ts:7`).
  - `quantity` is a safe integer of at least 1
    (`refund-payload-shape.ts:47`). More than the line's refundable
    quantity, or a line not on the order, is `quantity_exceeds` with
    `data: { lines: [{ orderLineId, quantity, refundableQuantity }] }`
    (`docs/DECISIONS.md:5413`; `commands.ts:49`).
  - `restock` is a boolean (`refund-payload-shape.ts:48`). The plugin
    restocks, refunds and records the refund in one unit
    (`docs/DECISIONS.md:5428–5431`).
- **`shippingMinor`, `totalMinor`.** A safe integer of at least 0
  (`refund-payload-shape.ts:50–52`).
- **`adjustmentMinor`.** A safe integer, either sign
  (`refund-payload-shape.ts:53`): a manual adjustment, with tax, added to
  the refund (`docs/DECISIONS.md:5386`). In version 1 it also carries a
  rounded sale's cash rounding on the refund that empties every line
  (ADR-094 item 4); in version 2 it is goodwill only.
- **`cashRoundingMinor`** (version 2 and later). Optional; when present, a
  non-zero safe integer, either sign (`refund-payload-shape.ts:49`); in
  version 1 it is an unknown field. The till sends it only on the
  refund that takes every line's whole remaining quantity of a sale with
  cash rounding, whatever the destination, equal to the sale's stored
  rounding with its sign unchanged (ADR-080 amendment 4). It is not
  taxed. Where it lands when the sale has no cash leg is the store's
  call, but the store must not refuse or strand the refund for it.
- **`totalMinor` against the server's figure.** The server computes its
  own total (lines, shipping and `adjustmentMinor`, plus
  `cashRoundingMinor` in version 2) and refuses a difference, or a total above the order's
  refundable money, as `amount_mismatch` with `data: { expectedMinor,
  serverMinor }` (`docs/DECISIONS.md:5387`, `:5414`; `commands.ts:51`).
  No lines, no shipping and no adjustment, or a total of 0 with no
  lines, is `nothing_to_refund` (`docs/DECISIONS.md:5556`). The shape
  check accepts a `totalMinor` of 0. Lines at a total of 0 are a
  stock-only return, which the server applies with no refund (see the
  result below; #1330).
- **`destination`.** `original_method` or `cash`
  (`refund-payload-shape.ts:54`). It decides the tender the store
  attributes the refund to in the result's `byMethod`: `cash` for a cash
  destination, else the original payment's method
  (`docs/DECISIONS.md:5404–5406`).
- **`reason`.** A string, non-empty after trim, of at most 500
  characters (`refund-payload-shape.ts:56–57`). The store's refunds, read
  back, carry a `reason` (`StoreOrderRefund`, `orders.ts:40`).
- **`createdAt`.** When the cashier confirmed, from the till's clock
  (`docs/DECISIONS.md:5392`). The shape check asks only for a non-empty
  string that `Date.parse` can read, or `createdAt: expected a valid
  date` (`refund-payload-shape.ts:59–60`). That makes it a client-time
  field, so the format and bounds under "Malformed commands" apply by
  field kind; core has no shared check for that stage.
- **Permission.** Credentials without the store's refund permission are
  `forbidden` (`docs/DECISIONS.md:5417`).

An `applied` result carries `refund: { totalMinor, byMethod, refunds:
[{ id, paymentId, totalMinor, state }] }`, not `serverRefs`
(`commands.ts:40–44`, `docs/DECISIONS.md:5400–5407`). `refunds` is
empty only for a stock-only return: `totalMinor` 0 and `byMethod` `{}`;
any money needs at least one refund (`parseCommandResult`,
`docs/DECISIONS.md:5540–5548`, #1330). A store may add `ownPaymentMinor`, the part refunded to a payment it took itself
outside every till tender; `byMethod` plus `ownPaymentMinor` then sum to `totalMinor`, drawer figures never count it (#1914), and the Z counts only the till's share of its tax (#1916).
For every refunded payment made on the store's own page, the connector must send its `methodId`, `name` and `cash` flag (true for drawer cash) in `pageMethods` under the same key as its amount in `byMethod` (ADR-080 amendment 7).

### Amounts

The till sends quantities; the line amounts are the server's. The till
computes `totalMinor` as each line's share of the store's line total, by
the plugin's own rule, plus `shippingMinor` and `adjustmentMinor`
(ADR-080). `@tallyui/pos` does not build the
payload: `submitOrderRefund` and `sendOrderRefund` take a finished
envelope (`packages/pos/src/refund/submit-order-refund.ts`,
`packages/pos/src/refund/send-order-refund.ts`).

On Vendure the line's share is its cumulative share of
`proratedLinePriceWithTax` (ADR-080 amendment 2). With `N` the line's
quantity, `T` its
`proratedLinePriceWithTax`, `r` the quantity already refunded over
refunds not `Failed`, and `q` the quantity refunded now, the share is
`round((r + q) × T / N) − round(r × T / N)`, rounding half up
(`Math.round`). `vendureLineRefundWithTax` computes it, and throws a
`RangeError` for a quantity that is not an integer from 1 to the line's
refundable quantity (`connectors/vendure/src/refunds.ts`).
On a store that counts what is left to refund, `N`, `r` and `T` come from
the store's row for the line, and a discounted line's `T` includes its
part of the till's discount (ADR-080 amendment 12).
Refunding a whole line returns exactly `T`, and partial refunds add up
to it: three one-unit refunds of a 3-unit line totalling 1249 are 416,
417 and 416, where `3 × proratedUnitPriceWithTax` would give 1248.
Refundable shipping is `shippingWithTax` less the shipping of refunds not `Failed`, at least 0
(`connectors/vendure/src/refunds.ts:58`).

### The answer to a resend: `released`

A `rejected` result may carry `released: true` beside `error`. It says that
the store looked this command id up, made no payment or refund for it, and
never will. Without it the till keeps a resent refund `pending` and holds
its order, so set it when a refund is given up for good, and on every
replay of that refusal while it is still true. Any value other than `true`
counts as missing. The first send of a command needs no mark. Answer a
resend of a parked command from the parked command, before any other
check. The rules are in ADR-039, amendment of 2026-12-24 (#3250).

## `register.session.open`

| Field | Kind | Since |
|---|---|---|
| `payload.sessionId` | instruction | 1 |
| `payload.registerId` | instruction | 1 |
| `payload.storeKey` | informational | 1 |
| `payload.businessDay` | instruction (honoured by recording) | 1 |
| `payload.openedAt` | instruction (honoured by recording), client time | 1 |
| `payload.openedBy` | instruction (honoured by recording) | 1 |
| `payload.expectedFloatMinor` | informational | 1 |
| `payload.countedFloatMinor` | instruction | 1 |
| `payload.openingVarianceMinor` | informational | 1 |

`countedFloatMinor` is the float the server's expected cash starts from
(ADR-068 decision 13); `openingVarianceMinor` is the till's own
`countedFloatMinor − expectedFloatMinor` (`countVariance` in
`@tallyui/pos`).

## `register.session.transition`

| Field | Kind | Since |
|---|---|---|
| `payload.sessionId` | instruction | 1 |
| `payload.status` | instruction | 1 |
| `payload.at` | instruction (honoured by recording), client time | 1 |
| `payload.counted` (map: payment-method kind to minor units) | instruction (honoured by recording) | 1 |
| `payload.closedBy` | instruction (honoured by recording) | 1 |
| `payload.approvedBy` | instruction (honoured by recording) | 1 |

`counted`, `closedBy` and `approvedBy` belong to a closing transition
only.

## `register.movement.record`

| Field | Kind | Since |
|---|---|---|
| `payload.movementId` | instruction | 1 |
| `payload.sessionId` | instruction | 1 |
| `payload.type` | instruction | 1 |
| `payload.amountMinor` | instruction | 1 |
| `payload.reason` | instruction (honoured by recording) | 1 |
| `payload.createdAt` | instruction (honoured by recording), client time | 1 |
| `payload.createdBy` | instruction (honoured by recording) | 1 |

## `register.movement.void`

| Field | Kind | Since |
|---|---|---|
| `payload.movementId` | instruction | 1 |
| `payload.sessionId` | instruction | 1 |
| `payload.voids` | instruction | 1 |
| `payload.createdAt` | instruction (honoured by recording), client time | 1 |
| `payload.createdBy` | instruction (honoured by recording) | 1 |

## `register.closure.submit`

| Field | Kind | Since |
|---|---|---|
| `payload.closureId` | instruction | 1 |
| `payload.sessionId` | instruction | 1 |
| `payload.registerId` | instruction | 1 |
| `payload.number` | instruction | 1 |
| `payload.businessDay` | instruction (honoured by recording) | 1 |
| `payload.openedAt` | instruction (honoured by recording), client time | 1 |
| `payload.closedAt` | instruction (honoured by recording), client time | 1 |
| `payload.closedBy` | instruction (honoured by recording) | 1 |
| `payload.approvedBy` | instruction (honoured by recording) | 1 |
| `payload.tillExpected` (map: payment-method kind to minor units) | instruction (honoured by recording) | 1 |
| `payload.counted` (map: payment-method kind to minor units) | instruction (honoured by recording) | 1 |
| `payload.periodSalesTotalMinor` | instruction (honoured by recording) | 1 |
| `payload.periodRefundsTotalMinor` | instruction (honoured by recording) | 1 |
| `payload.perpetualSalesTotalMinor` | instruction (honoured by recording) | 1 |
| `payload.perpetualRefundsTotalMinor` | instruction (honoured by recording) | 1 |
| `payload.unsyncedCount` | informational | 1 |
| `payload.unsyncedTotalMinor` | informational | 1 |
| `payload.softwareVersion` | informational | 1 |
| `payload.openingFloat` (object, minor units; omitted when the till has no sendable float) | informational | 1 |
| `payload.openingFloat.countedMinor` | informational | 1 |
| `payload.openingFloat.expectedMinor` (optional) | informational | 1 |
| `payload.openingFloat.varianceMinor` (optional, signed) | informational | 1 |
| `payload.countNote` (string, 1 to 1000 code points, no NUL; omitted when the till has no note) | informational | 5 |
| `payload.refundIds` (list of 1 to 64 characters each, no NUL; omitted when the till does not say, `[]` when it counted none) | instruction | 7 |
| `payload.heldPayments` (list; omitted when the till does not say, `[]` when there is none) | instruction | 7 |
| `payload.heldPayments[].clientPaymentId` (1 to 64 characters, no NUL, each once) | identity (the same id a later order may bring) | 7 |
| `payload.heldPayments[].method` | instruction | 7 |
| `payload.heldPayments[].amountMinor` (above 0) | instruction | 7 |
| `payload.orderIds` | instruction | 1 |
| `payload.movementIds` | instruction | 1 |

`tillExpected` and `counted` are the fiscal record, never overwritten by
the server's figures; `orderIds` and `movementIds` decide which orders and
movements the server's closed figure counts (ADR-068 decision 13).
`refundIds` (version 7, ADR-080 amendment 8) decides which refunds that figure
is less by. Without it, refunds count by their own `sessionId`.
`heldPayments` (version 7, ADR-107) is the money `tillExpected` counts that
is on no order the server holds. The server adds it to the payments of the
orders in `orderIds` that this session took or that name no session, each
`clientPaymentId` once. Money no till took is left out
(`docs/contract/order-create-v17.md`).

## Declared maps

`counted` (in `register.session.transition` and
`register.closure.submit`) and `tillExpected` are the contract's only
declared maps (ADR-070 decision 1). Each key is a payment-method kind,
`cash` or `external` (`PaymentMethodKind`), the same vocabulary as
`order.create`'s `payments[].method`; each value is an integer in minor
units. An unknown key is refused as `invalid_payload` naming the full
path, and a key that a later version declares is refused naming the
version it needs. Today medusapos refuses any key other than `cash` or
`external` (medusapos/app#137); core's shared check will do the same
(#256), and vendurepos has no register commands yet.
