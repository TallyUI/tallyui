# order.create version 14: a custom line's virtual and downloadable facts

Status: built (ADR-099, front desk ruling 2026-12-02): server checks in `@tallyui/core/server`, the till in
`@tallyui/pos`. A server advertises 14 only when it records the facts, and its connector declares each fact it records
in the `customLineFacts` trait.

## Why

WCPOS v2's Misc product dialog offers Virtual and Downloadable for a custom item. Up to 13 nothing carries them: a
custom line's `custom` is closed, so the store's synthetic product is always physical and not downloadable.

## The version

- **Version 14 is version 13 plus two optional custom-line facts**, `lines[].custom.virtual` and
  `lines[].custom.downloadable`. Every field of 1–13 keeps its meaning; versions 1–13 are unchanged.
- **When the till sends 14:** all four hold.
  1. A custom line on the sale carries a fact.
  2. The server advertises 14 and its connector's `customLineFacts` lists every fact on the sale.
  3. The sale carries figures (version 4 or more).
  4. Every coupon carries its per-line amounts (`coupons[].lines`, version 9).
  A version-14 payload carries 13's tax-exempt reason, 12's tax ids, SKU and meta, and every earlier field, as those
  versions do.
- **14 is all or nothing.** If the trait leaves out any fact on the sale, the sale goes at 13 or lower with no fact.
- **A retry keeps its bytes.** An order already sent at 14 is resent at 14 without reading the trait again.
- **Every other order goes exactly as today.** The version and the bytes match the build before 14, and the v3–v13
  golden fixtures stay unchanged.

## The trait

`ServerCapabilities.customLineFacts` is `{ virtual?: true; downloadable?: true }`, per fact: a platform declares only
what it honours. `parseInfoCapabilities` reads it from `GET /tally/v1/info`:

- an object whose only keys are `virtual` and/or `downloadable`, each `true`, is kept;
- `{}` is left out, without a warning;
- any other value is left out and warns `customLineFacts: expected an object of true flags`.

Absent means none. The till offers a fact only when the trait lists it and the cap allows 14, and
`useSale().addCustomLine` refuses an unlisted fact.

## The fields

- `custom.virtual`: `true` when present; the store's synthetic product is virtual.
- `custom.downloadable`: `true` when present; the store's synthetic product is downloadable.
- Only `true` is sent; absent means not. Both are informational: no total, tax figure, tender, refund or till count
  depends on them.

## Downgrade

If the trait or the cap is gone by send time, or the server answers `unsupported_version` at 14, the sale is sent at 13
or lower without the facts. The till keeps the stored facts, and the order view marks each one not sent.

## Server checks (`@tallyui/core/server`)

`precheckCommand` refuses either fact below 14 with `invalid_payload`: `lines[<i>].custom.virtual requires version 14`
and `lines[<i>].custom.downloadable requires version 14`, joined with `; ` in line order, then key order. The 13 row
(`taxExemptReason requires version 13`) comes first in the ladder. It checks the version only: there is no
`supported.customLineFacts` parameter.

`payloadShapeErrors` accepts the two keys on a custom line only, and only the literal `true`:
`lines[<i>].custom.virtual: expected true`, and the same for `downloadable`.

`order.update` carries the facts in its wrapped create payload at `createVersion` 14 under the same checks.

## What a server does with it

- WooCommerce (WCPOS ≥ 1.9.0) sets `virtual` and `downloadable` on the synthetic product of a `product_id` 0 item.
- Medusa and Vendure do not declare the trait.

## The till's storage

`pos_orders` 26 stores the facts in a line's `custom`, `sentVersion` / `downgradedFrom` go up to 14, and
`ORDER_CREATE_MAX_VERSION` is 14.

The till sends 14 only when the host passes `getCustomLineFacts` to `useOrderOutbox` and it lists every fact on the
sale. The cart reads the trait from the store's capabilities, so a host that declares the trait but does not pass
`getCustomLineFacts` offers the facts and then sends 13 without them; the order view marks them not sent. A host
that shows the facts must wire both.
