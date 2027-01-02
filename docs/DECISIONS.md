# Decisions log

Architecture decision records for TallyUI, newest decisions appended at the
end. Each entry says what was decided, why, what it costs, and where the
evidence lives. This log is how Paul stays in the loop without running the
programme day to day (see [BRIEF.md](BRIEF.md)).

**How to add an entry.** Append `ADR-NNN` with the next number. Fill in date,
status, source, context, decision and consequences. Back the decision with
numbers where there are any: test counts, benchmarks, measured behaviour. A
decision that needs Paul is marked **Needs Paul** until he answers, and his
answer is quoted with its date. To change a decision, add a new entry that
supersedes the old one, and mark the old one *Superseded by ADR-NNN*. Never
rewrite history.

**Statuses:** Accepted · Accepted, partly implemented · Under review (a later
finding questions it; see the linked plan) · Superseded · Needs Paul.

Entries ADR-001 to ADR-018 record decisions that were already in the repo
when this log began on 2026-09-23. They are reconstructed from commits, PR
bodies and design docs, and the source is given for each.

---

## ADR-001 RxDB is the local, offline database

- **Date:** 2026-02-24 · **Status:** Accepted · **Source:** be4d433,
  `apps/web` architecture docs
- **Context:** A POS has to keep selling when the network drops, and WCPOS
  already runs on RxDB. Reusing its model shortens the port.
- **Decision:** Every TallyUI app stores its data in RxDB, and the
  collections are built from connector schemas. RxDB is pinned exactly
  (16.21.1).
- **Consequences:** Queries are reactive and RxDB's replication protocol is
  available. No premium plugins are used, and schema migrations are not yet
  addressed (every schema is version 0).

## ADR-002 Connectors own raw schemas; UI reads through traits

- **Date:** 2026-02-24 · **Status:** Accepted · **Source:** be4d433,
  `packages/core/src/types/connector.ts`
- **Context:** A universal product schema loses platform data. Raw platform
  data in components forces `if (connector === …)` branches.
- **Decision:** Each connector stores documents in its platform's own shape
  and ships a trait (accessor) set. Components never read documents directly;
  they call `useProductTraits()` and friends.
- **Consequences:** Components are neutral by construction. Every new
  capability needs a trait in every connector, so the trait set must stay
  small and neutral. Today it covers products only (customers are optional
  and unimplemented).

## ADR-003 ReplicationAdapter over RxDB `replicateRxCollection`; server wins

- **Date:** 2026-02-25 · **Status:** Partly superseded by ADR-024 (see
  [programme plan](plans/2026-09-programme.md) §Sync) · **Source:** PR #1,
  PR #2, `docs/plans/2026-02-25-rxdb-replication-design.md`, 49b0338
- **Context:** The first `CollectionSync` interface (fetch all ids, fetch
  modified after, push) needed a custom engine. RxDB already ships a
  checkpointed pull/push protocol.
- **Decision:** Each connector provides a `ReplicationAdapter` per collection
  (pull handler + checkpoint, optional `stream$`, push handler), run by
  `startReplication()` over `replicateRxCollection`. Conflicts resolve server
  wins. Polling is used until a live stream exists. `CollectionSync` is
  deprecated.
- **Consequences:** All four connectors have product adapters. Server wins is
  only implicit, because no `conflictHandler` is set anywhere. The deprecated
  `sync` is still a required connector field. Nothing in the repo calls
  `startReplication` yet.
- **Why superseded in part:** WCPOS 1.10 deliberately did *not* use
  `replicateRxCollection`. It needed partial, demand-driven replicas for
  large catalogues, request budgets per lane, and dead-letter handling for
  failed writes. ADR-024 keeps RxDB replication for *reads* only (pull-only)
  and moves writes to a command outbox. Demand-driven replicas wait on the
  M2 benchmark.

## ADR-004 Platform storage: IndexedDB on web, own expo-sqlite storage on native

- **Date:** 2026-02-25 · **Status:** Superseded by ADR-031 · **Source:** PR #1,
  b15ed8b
- **Context:** RxDB's SQLite and OPFS storages are premium (paid). The
  product is open source.
- **Decision:** Dexie/IndexedDB on web; a hand-written RxStorage over
  expo-sqlite (`@tallyui/storage-sqlite`) on native; memory for SSR and
  tests.
- **Consequences:** There is no licence cost, but we own a storage engine. As
  of 2026-09-23 it is not atomic (one `runSync` per row, no transaction), is
  synchronous only, and has only ever run against a regex mock of SQLite.
  WCPOS is retiring its premium OPFS/filesystem engine after durability
  problems and moving to SQLite (premium storages), which supports SQLite
  as the substrate. The open-source-versus-premium question is re-opened in
  the programme plan (a decision for Paul).

## ADR-005 Mock API as the single fixture source

- **Date:** 2026-02-25 · **Status:** Accepted, partly implemented ·
  **Source:** PR #3
- **Decision:** A Hono app on Cloudflare Workers (`apps/mock-api`, live at
  mock.tallyui.com) serves a neutral catalogue through per-platform transforms
  for WooCommerce, Medusa, Shopify and Vendure.
- **Consequences:** Trait round-trip tests use its data. Its HTTP routes are
  not exercised by any connector test, and its Vendure and WooCommerce shapes
  no longer match the connectors (Vendure: `/shop-api` vs `/admin-api`;
  WooCommerce: no `uuid`).

## ADR-006 Uniwind + Tailwind 4 styling with a shared theme

- **Date:** 2026-02-25, tokens expanded 2026-02-26 · **Status:** Accepted ·
  **Source:** 04664f9, PR #6
- **Decision:** Components style with `className` via Uniwind; semantic
  tokens (shadcn-style) live in `@tallyui/theme`. Apps are Expo 54, React 19,
  React Native 0.81, react-native-web.
- **Consequences:** One styling language across web and native. The PR #6
  token rename left 23 stale class uses in components (for example
  `bg-surface`, `*-danger`).

## ADR-007 Own headless primitives, forked from rn-primitives

- **Date:** 2026-02-25 · **Status:** Accepted, partly implemented ·
  **Source:** PR #5, `docs/plans/2026-02-25-primitives-library-design.md`
- **Decision:** `@tallyui/primitives` holds headless, accessible building
  blocks (compound components, `asChild`, controllable state, `.web.tsx`
  splits). `@tallyui/components` is the styled layer on top.
- **Consequences:** 7.7k lines with 32 test files. Popover and menu
  positioning on web is a stub. The package is `private`, yet components
  import it at runtime, so the published components cannot install cleanly.

## ADR-008 tsup builds, changesets releases, GitHub CI

- **Date:** 2026-02-25 · **Status:** Accepted, partly implemented ·
  **Source:** b9497bb, PR #4
- **Decision:** ESM + d.ts builds with tsup; changesets for versioning and
  npm publishing; CI runs install, build, typecheck, test, the docs build and
  Playwright e2e.
- **Consequences:** npm holds the 2026-02-25 releases only. The Release
  workflow has been disabled since a failed run on 2026-02-26, and nine
  changesets are pending. Package versions are inconsistent (1.0.0 / 0.2.0 /
  0.1.0).

## ADR-009 Stateless, layered components with uncontrolled defaults

- **Date:** 2026-02-25/26 · **Status:** Accepted · **Source:** PR #4, PR #8
- **Decision:** Three tiers: primitive, composite, layout. Composites use
  layout plus slots and hold no internal state. Prefer sibling composites to
  mode props.
- **Consequences:** The components are clean and presentational, but they
  are not yet bound to `@tallyui/pos` state (the cart has its own model).

## ADR-010 Framework-free POS business logic in `@tallyui/pos`

- **Date:** 2026-02-26 · **Status:** Accepted, partly implemented ·
  **Source:** PR #9
- **Decision:** Tax, currency, order builder and manager, discounts, split
  payments, receipt data, scoped logging and RxDB repositories live in one
  reactive package with no UI dependency. Orders can be parked locally and
  resumed.
- **Consequences:** The package predates neutral Money (ADR-012). It still
  prices in floating-point major units through the deprecated `getPrice`,
  applies the order discount after tax, and has no finalise, push or refund
  step.

## ADR-011 pnpm 11 with supply-chain hardening

- **Date:** 2026-05-13, merged 2026-09-23 · **Status:** Accepted ·
  **Source:** PR #10, 51e06f9
- **Decision:** pnpm 11.1.1; `minimumReleaseAge` 1440 minutes;
  `blockExoticSubdeps`; an explicit `allowBuilds` list in
  `pnpm-workspace.yaml`.
- **Consequences:** New dependency versions must be at least 24 hours old.
  Unlisted build scripts fail the install.

## ADR-012 Neutral money, stock and sellability traits

- **Date:** 2026-09-22, merged 2026-09-23 · **Status:** Accepted, partly
  implemented · **Source:** PR #11, f90e59d, bc0a224
- **Context:** A Medusa POS slice against a real Medusa 2.21 store (2,005
  products) showed that WooCommerce's price strings, regular/sale trio and
  `instock` enum had leaked into core.
- **Decision:** `getPrices()` returns integer minor-unit `Money`, with
  `resolvePrice` and `formatMoney` alongside it. `getStock()` returns a
  neutral level, and `isSellable` and `getVariantCount` are added. The trait
  context carries the currency. The old accessors are deprecated.
- **Consequences:** Product display components are neutral. The deprecated
  accessors are still *required* by `ProductTraits`, and pos and the cart
  still use them. Removing them is programme work.

## ADR-013 React 19 dev pin in packages; AJV validation in dev mode

- **Date:** 2026-09-22 · **Status:** Accepted · **Source:** 184901f
- **Context:** Duplicate React copies crashed apps, and RxDB dev mode refuses
  storage without a validator (DVM1).
- **Consequences:** Apps can run the packages from source. Separately,
  `createTallyDatabase` sets `ignoreDuplicate: true`, which RxDB rejects
  outside dev mode (error DB9), so the database cannot be created in a
  production build (`packages/database/src/create-db.ts:58`). This is fixed
  in the programme's first job.

## ADR-014 Platform POS apps and their fixtures live in their own repositories

- **Date:** 2026-09-23 · **Status:** Accepted (Paul) · **Source:**
  4851d8d, PR #11
- **Context:** Each platform's POS will differ enough to need its own
  repository. TallyUI must stay clean and platform-agnostic.
- **Decision:** TallyUI holds platform-neutral pieces: core, components,
  POS logic, database, sync kit and connectors. A platform's POS app, server
  plugin and dev fixtures (such as the seeded Medusa store) live in that
  platform's repository and consume TallyUI as a dependency. The Medusa app
  and dev store moved to `medusapos/app` (last TallyUI version fe44431).
  Creating a new repository or organisation needs Paul's go-ahead.
- **Consequences:** No app inside TallyUI exercises `@tallyui/pos` or
  replication end to end. That coverage has to come from contract tests here
  and from the platform repositories.

## ADR-015 Medusa connector conventions

- **Date:** 2026-09-22 · **Status:** Accepted · **Source:** PR #11
- **Decision:** A Medusa secret key is sent as the Basic auth username.
  Medusa amounts are major units and are converted to minor. Stock comes from
  inventory location levels. Pulls page by `id` inside a fixed `updated_at`
  window (`pass_max`), and documents are projected onto the schema.
- **Consequences:** This is the reference pattern for the other connectors,
  whose checkpoints are currently unsound (ties are dropped or pages skipped).

## ADR-016 SVG icon system with react-native-svg as a peer

- **Date:** 2026-09-23 · **Status:** Accepted · **Source:** PR #12
- **Decision:** `createSvgIcon` builds 24×24 stroke icons that use
  `currentColor`, with react-native-svg ≥15 as a peer dependency.
- **Consequences:** Apps must install react-native-svg, and the demo app does
  not yet.

## ADR-017 End-to-end testing with Playwright (web) and Maestro (native)

- **Date:** 2026-02-25 · **Status:** Accepted, partly implemented ·
  **Source:** 930de4b
- **Consequences:** Only four primitive flows are covered on each platform.

## ADR-018 Codex implements from Claude-written specs; Claude reviews

- **Date:** 2026-09-22 · **Status:** Accepted (Paul, machine-wide) ·
  **Source:** PRs #11 and #12, `~/.claude/CLAUDE.md`
- **Decision:** A Claude session writes a small, bounded spec with runnable
  acceptance commands. Codex implements it, and the Claude session reviews
  the full diff and reruns the acceptance commands before committing.
- **Consequences:** Every programme job must be sized to one spec: named
  files, a line budget and a stop rule.

---

## ADR-019 Programme brief adopted

- **Date:** 2026-09-23 · **Status:** Accepted (Paul) · **Source:**
  [BRIEF.md](BRIEF.md)
- **Decision:** TallyUI is the shared base for open-source POS plugins for
  Medusa, then Vendure, then Shopify if viable, porting the best of WCPOS.
  Each platform gets a WCPOS-grade offline sync engine. medusapos.com and
  vendurepos.com carry each product's site and web demo. WCPOS `main` is the
  current release and the WCPOS `next` branches plus the roadmap are the
  target (Paul via Front desk, 2026-09-23).
- **Consequences:** The programme plan in
  [plans/2026-09-programme.md](plans/2026-09-programme.md) sets the
  milestones. Its open decisions (D1–D7) are listed there with
  recommendations.

## ADR-020 Platform order: Medusa, then Vendure; Shopify parked

- **Date:** 2026-09-23 · **Status:** Accepted (programme lead); Shopify part
  paused by Paul, see ADR-030 · **Source:** plan §1.4
- **Context:** Medusa has the most sync-ready API (`with_deleted=true` on
  every list route, no maximum page size, barcode filters), MIT licensing,
  a live domain and a seeded dev store. Vendure has no POS today and a clean
  plugin model (MIT allowed under its GPL plugin exception). Shopify bars a
  third-party POS without written authorisation. From the Shopify API Terms
  (https://www.shopify.com/legal/api-terms, last updated 2026-02-27,
  retrieved 2026-09-23):
  - §2.3.18: "not, except with Shopify's express written authorization,
    (i) use an alternative to Shopify Checkout for checkout or payment
    processing for Shopify Merchants, or register any transactions through
    the Shopify API in connection with such activity, or (ii) use Shopify
    Checkout in any manner other than a Pop-up Implementation"
  - §2.3.10: "not, except as authorized by Shopify in writing, use Shopify
    Confidential Information or access to the Shopify API to substantially
    replicate products or services offered by Shopify or any Shopify Related
    Entity"

  And from the App Store requirements
  (https://shopify.dev/docs/apps/launch/shopify-app-store/app-store-requirements,
  retrieved 2026-09-23):
  - 1.1.8: "Build apps for Shopify POS only, not third-party systems.
    Shopify is not currently accepting apps that connect to a POS system
    outside of Shopify."
- **Decision:** Build Medusa first. Vendure starts once the sync
  conformance suite is green on Medusa. No Shopify POS work until Paul
  decides.

## ADR-021 TallyUI owns a neutral transactional model

- **Date:** 2026-09-23 · **Status:** Accepted · **Source:** plan §2.1
- **Context:** WCPOS keeps its client document model WooCommerce-shaped on
  purpose (WCPOS ADR 0029 §5), and no WCPOS roadmap item plans to change
  that.
- **Decision:** Orders, line items, payments, register sessions and
  closures are TallyUI-defined documents with opaque string ids. They are
  templated on WCPOS `next`'s payments contract (method descriptor and
  payment ledger) and register-session design. Connectors map them out to
  the platform. The catalogue stays connector-native behind traits
  (ADR-002).
- **Consequences:** The reverse of WCPOS's choice. A future WooCommerce
  connector maps into the neutral model like any other backend.

## ADR-022 Money is integer minor units everywhere

- **Date:** 2026-09-23 · **Status:** Accepted · **Source:** plan §2.1
- **Decision:** All money in core, pos and components uses core `Money`
  (integer minor units plus currency). Floats, `parseFloat` and
  `toFixed(2)` are removed outside display formatting.

## ADR-023 The TallyUI Sync Protocol, with a conformance suite

- **Date:** 2026-09-23 · **Status:** Superseded as the target protocol
  by ADR-067 · **Source:** plan §1.3, §1.5, §2.1
- **Superseded by ADR-067 (2026-09-28):** TSP v1 is no longer the target
  protocol. TallyUI consumes the WCPOS sync engine, and the target is the
  engine's protocol as each driver maps it onto its platform. The TSP
  plugin and connector stay in service for the Medusa and Vendure testers
  until their drivers exist.
- **Context:** RxDB's server package is SSPL. replication-graphql would need
  subscriptions Vendure lacks. ElectricSQL, PowerSync and Zero read the
  platform's Postgres directly, bypass price, channel and tax logic, and
  (Zero) reject offline writes. WCPOS proved a checkpointed feed with
  tombstones plus idempotent writes.
- **Decision:** TSP v1 over HTTP + SSE: `manifest`, `pull/:collection` with
  an opaque checkpoint and tombstones, `commands`, `stream`,
  `ids/:collection`. `@tallyui/sync-protocol` carries the types and a
  black-box conformance suite that tests guarantees (no missed or
  resurrected rows under out-of-order commits, ties and deletes;
  idempotent replay). `@tallyui/sync-server` is the shared,
  framework-agnostic Node core. Platform plugins are thin and live in their
  platform's repository (ADR-014).
- **Consequences:** The cost of a new backend is measurable (plugin line
  count, days to a green suite). A checkpoint can start as a
  high-water-mark keyset and become a journal without client change.

## ADR-024 Reads by pull-only RxDB replication; writes by a command outbox

- **Date:** 2026-09-23 · **Status:** Accepted; supersedes the server-wins
  part of ADR-003; amended by ADR-061 and ADR-067 · **Source:** plan §2.1
- **Decision:** Server-owned collections (catalogue, prices, stock levels,
  tax, config) replicate pull-only. POS facts are commands in a durable,
  leader-elected outbox, keyed by UUIDv7 as the idempotency key:
  `order.create` with as-sold prices, `stock.adjust` as deltas, and
  `customer.create` / `customer.patch` merged field by field against a base
  value. Explicit refusals go to a visible "needs attention" queue.
  Transport errors are retried and never become conflicts. A pull never
  overwrites a record with pending commands. Full replicas are scoped to the
  POS channel and location, with at most 11 collections (open-source RxDB 17
  caps a realm at 13), and `multiInstance` with leader election.
  **Amended by ADR-061:** databases are single-instance, and
  `multiInstance` with leader election is unsupported.
  **Amended by ADR-067:** pull-only reads and the `order.create` outbox
  remain for Medusa and Vendure until their engine drivers exist, then
  retire platform by platform. The WooCommerce app uses the engine's
  demand-driven partial replicas and mutation queue from the start.
- **Consequences:** Product push handlers are removed from every connector.
  Demand-driven partial replicas (the WCPOS approach) are adopted only if
  the M2 benchmark misses its budget.
- **The outbox reads past RxDB's query cache (2026-09-26).** RxDB 16.21.1's
  bug 4 (TallyUI's local repro): a document written while a cached query's
  storage read is in flight never reaches that query, so a raced sale stayed
  unsent until a restart. `createOrderOutbox` reads its pending batch, its
  pending count, the rejected orders to requeue and an order's state before
  patching with `readFresh`/`countFresh` (`@tallyui/pos`), which send RxDB's
  prepared query straight to the storage.
  - Live displays a cashier would act on (`useRegisterSession`, `useOrderOutbox`'s recent list)
    use `watchFresh` (`@tallyui/pos`) instead of a cached `find().$`, for the same reason.
    It re-reads once per bulk write (`collection.eventBulks$`; SQLite: per 199 documents), not per document.
  - The helpers now live in `@tallyui/core/rxdb`, a side-effect-free subpath with `rxdb`/`rxjs` as optional peers (core's main entry stays RxDB-free; `@tallyui/pos` re-exports them and never imports `@tallyui/database` at runtime), and the id and fingerprint reconciles read their local products with `readFresh`.

## ADR-025 No RxDB premium or SSPL code in TallyUI library packages

- **Date:** 2026-09-23 · **Status:** Superseded by ADR-031 ·
  **Source:** plan §1.5, D2
- **Decision:** Library packages depend only on Apache-2.0 RxDB. A lint rule
  bans `rxdb-premium` and `rxdb-server` imports there. Storage stays
  injectable, so an app may choose premium storage.

## ADR-026 TallyUI is MIT-licensed

- **Date:** 2026-09-23 · **Status:** Accepted · **Source:** package
  manifests
- **Context:** Every package manifest already declares MIT, but the public
  repository has no LICENSE file.
- **Decision:** Add an MIT LICENSE file at the root.

## ADR-027 medusapos.com demo runs in the browser first (plan D5)

- **Date:** 2026-09-23 · **Status:** Accepted (Front desk, 2026-09-23, as
  recommended in the plan) · **Source:** plan D5, PR #13 review
- **Decision:** The M4 demo at demo.medusapos.com is an in-browser demo:
  seeded RxDB with a simulated backend, no server, no API key in the
  bundle, no running cost. A public Medusa instance (about US$20–40 a month)
  comes only once the Medusa plugin is stable.

## ADR-028 Vendure repositories are created when M6 starts (plan D6)

- **Date:** 2026-09-23 · **Status:** Accepted (Front desk, 2026-09-23, as
  recommended in the plan) · **Source:** plan D6, PR #13 review
- **Decision:** The `vendurepos` GitHub organisation and repository are
  created when M6 (Vendure) starts, not before. Paul points vendurepos.com's
  DNS at Vercel then. The worker confirms the org creation with Paul at that
  point, under the standing rule that a new repository or organisation needs
  his go-ahead (ADR-014).

## ADR-029 medusapos/app PR #3 becomes the baseline once CI is green (plan D7)

- **Date:** 2026-09-23 · **Status:** Accepted (Front desk, 2026-09-23, as
  recommended in the plan) · **Source:** plan D7, PR #13 review
- **Decision:** Add CI (typecheck and unit tests) to medusapos/app. Merge
  draft PR #3 (the Medusa dev store and first app) as the baseline once that
  CI is green. The app is then rebuilt on the M1–M3 packages rather than
  grown from the sample register on `main`.

## ADR-030 Shopify is paused, not dropped (plan D1)

- **Date:** 2026-09-23 · **Status:** Accepted (Paul, via the Front desk) ·
  **Source:** plan D1
- **Decision:** No Shopify POS work. The Shopify connector stays as a
  read-only catalogue example. The legal finding (API Terms §2.3.18 and
  §2.3.10, App Store requirement 1.1.8, quoted in ADR-020) is kept, in case
  Paul later asks Shopify for written authorisation. The focus is Medusa,
  then Vendure.

## ADR-031 RxDB Premium with SQLite storage, as in WCPOS (plan D2)

- **Date:** 2026-09-23 · **Status:** Accepted (Paul, via the Front desk);
  supersedes ADR-004 and ADR-025 · **Source:** plan D2
- **Context:** I had recommended open-source storage by default, with
  premium as an option. Paul overruled that: "Open source is not the
  priority; good apps are." If premium ever has to go, we write our own
  adapters, but not now.
- **Decision:**
  - TallyUI and its apps target the RxDB premium SQLite storages on web and
    native, following WCPOS `next` (SQLite-wasm on the web after the OPFS
    engine's retirement).
  - `rxdb` and `rxdb-premium` are pinned together at the version WCPOS pins
    (17.4.0 on 2026-09-23), so fixes and patches are shared.
  - **Amendment (2026-09-29, Front desk):** TallyUI runs 17.5.0 ahead of
    WCPOS. On 17.4.0, reopening `pos_orders` after an interrupted
    migration loops forever (upstream bug 3); 17.5.0 fixes it. WCPOS moves
    to 17.5.0 in its own PRs, and the pins meet again there. 17.5.0
    cancels a running migration when the database closes, so
    `openPosOrders` settles with its closed error once the calls already in
    flight have finished.
  - Library packages may import premium. The lint ban from ADR-025 is
    withdrawn.
  - `@tallyui/storage-sqlite` is retired once premium SQLite lands.
- **Install:**
  - Local: `RXDB_PREMIUM=<token>` in a git-ignored `.env` at the project
    root; rxdb-premium's installer searches parent directories.
  - CI: WCPOS's pattern, which writes the `RXDB_LICENSE_KEY` secret into
    `package.json` `accessTokens["rxdb-premium"]` before `pnpm install`.
- **Consequences:**
  - Installing needs a licence key, in CI and on every developer machine.
  - The 13-collection cap of open-source RxDB no longer binds.
  - The MVP may ship on Dexie if the key has not arrived. Storage is
    injected, so switching is one change.

## ADR-032 How WCPOS code reaches TallyUI (plan D3)

- **Date:** 2026-09-23 · **Status:** Accepted (Front desk, on the MVP
  criterion) · **Source:** plan D3 · **Amended by ADR-068:** registers
  sync to the server as `register.*` commands (c2)
- **Decision:**
  - Port the neutral payments, tender and register logic from WCPOS `next`
    into `@tallyui/pos`, carrying the WCPOS tests over.
  - Copy the stable neutral packages (printer, scanner, receipt schema and
    renderer) only when a milestone needs them.
  - Nothing changes in the WCPOS repositories without Paul.
- **Amendment 1 (2026-09-25): port provenance and a re-sync checklist.**
  - **Port provenance:**
    - The tender reducer (#118): WCPOS `next` `3b5331b5c`, `tender-state.ts`.
    - The register maths (registers job a1):
      `3b5331b5c`, plus the three commits that introduced it on `next` —
      `4311853a1` (roadmap#269, sessions and movements), `e555d6143`
      (roadmap#270, counting and closure) and `21b57723e` (#2131, the
      closures room). Refund attribution (`attributeRefunds`) is deferred
      until TallyUI has a refund model (a decision for Paul).
  - **Re-sync from `next` checklist**, for job a2 or any later port from
    the same WCPOS sources:
    - Diff each source path between the pinned commit above and the new
      `next` head.
    - Port behaviour changes with their tests.
    - Keep the neutral changes: integer minor units (with a required
      `exponent` wherever typed text becomes minor units), no WooCommerce
      meta, no outbox fields.
    - Update the pinned commit in this entry.
    - Run the ported tests.
- **Amendment 2 (2026-09-25, the Front desk): register sessions (registers
  job a2), from the same WCPOS `next` commit.**
  - **Three local-only collections** in `@tallyui/pos`:
    `register_sessions`, `cash_movements` and `closures`. They start at
    version 0, the app creates them, and they are never replicated.
    - WCPOS's outbox fields are removed, and so are the closures' server
      and print fields.
    - The optional fields for a server to acknowledge a session
      (`pending_status`, `server_status`, `status_at`, `approver_token`,
      `server_expected` and `server_sales_count`) are kept, so that job c
      needs no schema bump.
  - **The register's identity and counters** are a local document on
    `register_sessions`, because the Tally database has no database-level
    local documents (#74). Store binding uses one neutral `storeKey`
    string. Adopting the server's counters is job c. (Built: from a command's
    result in #651, and from the register's row when a till picks it with
    `RegisterInfo.counters`.)
  - **A sale's session:**
    - `PosOrder.sessionId` is set only by `stampSession`, which checks the
      session is live (`finalizeOrder` takes no session).
    - **Amended (the Front desk, 2026-09-28):** it is no longer device-only.
      `order.create` version 3 sends the sale's session, stamped or late, as
      one payload field, `sessionId` (see ADR-065's amendment). Registers c2
      needs it to anchor each session's expected cash on the server, and
      adding it later would have cost a version 4. Below version 3 it is
      never sent.
    - Adding it bumped `posOrderSchema` to version 1, with an identity
      migration.
    - Apps create `pos_orders` with `posOrderCollection()`, which carries
      the migration strategies, so they can't be forgotten.
    - Within one run, RxDB 16.21 keeps an order that fails validation
      during migration: it stops with DM4 and keeps the version-0 storage
      (`migration.test.ts`). **Across runs, RxDB's own open path can lose
      that order.** A failed run can leave its checkpoint past it, and the
      next run then removes the version-0 storage without copying it. This
      was reproduced with 451 orders: RxDB's path ended with 450. That's
      one more reason apps must use `addPosOrderCollection` (next bullet),
      which resets the checkpoint.
    - **Apps open `pos_orders` with `addPosOrderCollection(db)`** (2026-09-25,
      medusapos #64 review). RxDB 16.21 trusts its stored migration status:
      after a DM4, `migratePromise` rejects at once while the migration runs
      on, so on SQLite a close interrupts it on every open; and a `DONE` left
      from before a rollback lets the store open before the version-0 app's
      new sales have moved. A failed run's checkpoint can also be past an
      order it never copied, which the next run then removes. The function
      resets the status and that checkpoint (never an order or its storage),
      awaits the migration itself, holds a close until it settles, and
      resolves only when no version-0 order is left.
      - **A close waits for the whole open (2026-09-27, CI run
        36330600164).** The close-wait handler used to be registered only
        after the open's first awaits. RxDB reads `db.onClose` once, when the
        database is idle, and creating or removing the checkpoint store
        doesn't keep it busy. So a close landing there closed `pos_orders` and
        the internal store under the open, which failed with rxdb-premium's
        raw `ReferenceError: context is not defined`. No order was lost, but a
        write to a closed SQLite instance poisons every later write on that
        handle until restart. Now the handler is registered before the first
        await, and it waits (up to `POS_ORDER_MIGRATION_CLOSE_WAIT_MS`) for
        every open on that database, not only its migration.
      - **The coded error:** if the database's close had already begun when
        the open was called, or the close stopped waiting for it, the open
        stops before any further write. It then rejects with
        `PosOrderOpenClosedError` (`code: 'POS_ORDER_OPEN_CLOSED'`), which
        means "closed during the open, reopen". Any other rejection is a real
        failure.
      - **A close that stops waiting mid-migration (2026-09-27, the #152
        review).** When the wait expires while RxDB's migration is still
        running, the close goes on to close the current version's store and
        the internal store, and the migration used to keep writing into them:
        on SQLite a raw `SQLite.bulkWrite() already closed`, an unhandled
        rejection, and a poisoned handle whose next open failed the same way
        (rxdb-premium bug 6). No order was lost. Now, from the moment the
        close gives up (before it closes any store), the run's reads and
        writes of those two stores stop in `addPosOrderCollection`: one of the
        current version rejects the run's push, so the run ends in `ERROR`,
        and a status write is dropped. SQLite's own close waits for a write
        called before it, so no write reaches a closed instance; the open
        rejects with `PosOrderOpenClosedError`, and the next open on the same
        handle migrates every order.
  - **A closed session is final.** WCPOS's server refuses writes to it;
    until job c the store does: nothing leaves `closed`, movements need an
    `open` or `counting` session, and `writeClosure` a closed one.
  - **Orders the server rejected still count in the drawer**, because the
    cash was taken.
  - **The read-then-insert windows (#123 and #126 reviews, 2026-09-25):**
    the local store checks a session, then writes, and a close can land in
    between. There are two such windows:
    - **A movement:** `recordMovement` checks the session, inserts the
      movement, then re-reads the session. The re-read narrows the window,
      but a close that lands after it can still freeze a closure without
      the movement. The principle is that the local store never deletes a
      cash record it cannot prove is uncounted. So a movement that races a
      close is removed (`RegisterSessionClosedError`) only when the
      session's closure row is already frozen without it. Before that row
      exists, it's kept and flagged stranded (`RegisterMovementStrandedError`),
      never deleted: `writeClosure` freezes its caller's movement list and
      reserves the draft before inserting the row, so the local store can't
      prove whether the movement is counted.
    - **A sale:** `stampSession` checks the session, then the caller
      inserts the order into the outbox. A close that lands in between is
      missed, and the closure freezes without the sale.
    - **Narrowed before c2 (the #156 review, 2026-09-28):** a server close
      can land in either window, and nothing local holds it off.
      - **The orphan-stamp sweep** (`sweepOrphanStamps`) finds each order
        stamped with a closed session whose closure doesn't list it, and
        makes it a late sale: `sessionId` removed, `lateSessionId` set, a
        `late-sale` fact. `useRegisterSession` runs it on start, after each
        `writeClosure` in `closeSession` (a resumed close too), and when a
        closure it hasn't seen appears, such as one c2 writes. It never
        touches the closure, an order the closure lists, an order whose
        session has no closure yet, a late order or another register's
        orders.
      - **Bounded by `swept_closure_ids` (the #158 follow-ups, 2026-09-28):**
        a per-register set on the register document, so a closure it has
        already checked costs the sweep no `pos_orders` query, and the
        set needs no schema bump (the register document is a local
        document). An id joins the set only after that closure's orders are
        patched, so a crash in between just leaves it unswept for the next
        run; the patch is already idempotent. A `sessionId` index on
        `pos_orders` would narrow the query further, but is deferred to the
        ADR-065 v3 envelope job, so tills migrate the schema once.
      - **A grace period, and a full sweep at start (the same follow-ups,
        the hole the bound left open, 2026-09-28).** `writeClosure` can
        freeze a closure before an insert racing its close lands; a sweep
        run right after finds nothing there yet, and marking the closure
        swept at once would then hide that insert forever. So a closure
        joins `swept_closure_ids` only once it is older than
        `SWEEP_GRACE_MS` (10 minutes) by its `closed_at`; until then every
        sweep re-checks it, which costs little, since there are few recent
        closures. Separately, the sweep `useRegisterSession` runs on start
        ignores the set outright and checks every closure of the register,
        which is what repairs a closed session's insert (or a server close)
        that landed while the app was closed; the bounded, fast-path sweep
        still runs after `closeSession`'s own closure and when a closure it
        hasn't seen appears. A save that hangs longer than the grace can
        still land after its closure is marked swept, and is then caught by
        the next start's full sweep instead of the one right after it; this
        is acceptable, because a save hung that long already ends in the
        storage prompt or a restart.
      - **A void re-reads its session** after its writes, as
        `recordMovement` does. On a closed session, a reversal its closure
        doesn't list, or with no closure yet (or no `closures` passed), is
        kept and flagged stranded (`RegisterMovementStrandedError`).

    The server closes both windows in job c, by refusing writes to a
    closed session.
- **Late sale (the Front desk, 2026-09-25).** The one outcome that must be
  impossible is money taken with no recorded order. `useSale.complete()`
  runs after the money is taken, so when `stampSession` refuses there, for
  any reason (the session closed, went missing, or a crash between the
  app's recheck and the stamp):
  - the sale is still finalized and handed to `onSaleCompleted`, so it is
    queued to the outbox;
  - it has no `sessionId`; `lateSessionId` (local only, `pos_orders`
    version 2) holds the id of the session it tried;
  - a `late-sale` register fact records the order, that session and the
    register;
  - the closed Z is never changed;
  - `needsAttention` surfaces the order, and `OrdersList` explains it.

  A refusal in `finalizeOrder`, before any stamp, still stops the sale.
- **Registers c1b done (2026-09-25): `useRegisterSession`**, a neutral port
  of WCPOS `next`'s `use-register-session.ts` at `3b5331b5c`.
  - **The app supplies every input:** the collections (`pos_orders`
    included), the register host, `storeKey`, `registerId`, `enabled`, the
    cashier, the timezone and the labels. There's no context, no WooCommerce
    store document and no engine query, and nothing is sent to a server.
  - **Expected cash and the sales count are derived locally**, from the
    `pos_orders` stamped with the session's id and its movements.
  - **Not ported:** `retryMovement` and `refusedMovements`, anchor
    invalidation, the server figures, `unsyncedCount` and the `sync_status`
    filters (all job c2); refunds and refund parents (no refund model yet).
  - **The checkout gate has two points.** The app calls `requireOpen()`
    when tender starts and again just before a card terminal captures, and
    useSale's `complete()` stamps through `stampSession`.
  - **The tender block:** while `tenderInProgress` is true, `startCounting`
    and `closeSession` throw `RegisterTenderInProgressError` before any
    write, so a till can't close under a payment in progress. The flag is
    read through a latest-value ref, so older `actions` see it too.
  - **A second open is refused** (`RegisterSessionAlreadyOpenError`) while
    the collection has an `open` or `counting` session for the register, or
    while another open for that register is still running in any hook
    instance.
  - **An interrupted close blocks a new open** (`RegisterCloseIncompleteError`,
    PR #143 review). A new session opened then would lock the till: its own
    close fails with `closure_write_incomplete` behind the earlier
    reservation. So `openSession` refuses while the register's closure
    reservation is unapplied, or while a closed session has no closure row.
    The current session is the one an unapplied reservation names, even
    when its closure row exists (the till died before `advancePerpetual`),
    so the next close finishes it.
  - **A resumed close uses the count persisted on the session**, not the one
    typed on the retry. This is a deliberate difference: WCPOS uses the
    retry's.
  - **The close reads its orders and movements straight from the storage.**
    In RxDB 16.21.1 a document written a microtask or so after a query first
    subscribes never reaches that cached query, and its `exec()` returns the
    stale result (bug 4 in the local RxDB repro). A Z froze without a sale.
    The live `expected` and `salesCount`, and the outbox's pending query, are
    exposed to the same bug; they are not fixed here.
  - **The live-session checks read storage by primary key** (the stamp, the
    movement gate and `recordMovement`'s re-read), not a cached `findOne`, so
    a status writer that skips that query (registers c2's server sync) can't
    leave them stale. The 2026-09-28 query-cache audit found them
    (`docs/rxdb/query-cache-reads.md`).
  - **A double-tapped close logs `session-closed` once.**
  - **Known difference, left for later:** `overdue` keeps WCPOS's rule and
    reads the close time on the device's clock, not the store's timezone.
- **The approval gate (the Front desk, 2026-09-28)** is enforced in
  `useRegisterSession`'s `closeSession` as well as `RegisterCount`, by one
  rule (`closeNeedsApproval`): over `varianceThreshold`, a close without
  `approvedBy` throws `RegisterApprovalRequiredError` before any write, blind
  mode included (until registers c2's server gate); a resumed close isn't
  gated again. `approvedBy` is written in the closing write and reaches the Z
  as `breakdowns.approved_by`, and a supplied name as `approved_by_name`.
  The gate reads the stored session and derives expected cash from
  `readFresh` movements and orders, as `writeClosure` does, never from the
  rendered snapshot (the #168 review).
  - **Residual window, a registers c2 item:** a sale stamped after the
    gate's read, whose insert lands before `writeClosure` reads the orders,
    is frozen into the Z without a fresh approval check.
    - `stampSession` accepts a counting session, and the orphan sweep skips
      orders the closure lists.
    - It's unreachable through this hook today: `requireOpen` accepts only
      an open session, and `startCounting` refuses during a tender. It
      becomes reachable with c2's server sync, a direct store call, or an
      app stamping outside the tender flag.
    - **The two ways to close it** (the Front desk, 2026-09-28): re-check
      the variance on `writeClosure`'s own rows and mark the Z
      `approval_required` if it crossed, or refuse stamps once the session
      is counting. Both are decisions about a session already closed, so
      they belong with c2's server gate.
- **What comes next, in order (the Front desk, 2026-09-28):**
  1. **The register screens:** the picker, the open card, the bar, the
     movement sheet, the panel and a column gate, then the count and the
     closure sheet. They are WCPOS `next`'s `pos/cart/register-*` screens,
     neutralised and driven by `useRegisterSession`. They come first because
     they make registers usable by testers, before any migration.
  2. **The ADR-065 `order.create` v3 envelope,** with `pos_orders` schema v3
     and a `sessionId` index, so tills migrate once. It is specced on Opus
     and implemented by Codex once Codex is back.
  3. **Registers c2 (server sync).**

## ADR-033 Business model deferred; hardware drivers kept splittable (plan D4)

- **Date:** 2026-09-23 · **Status:** Accepted as an interim rule (Paul, via
  the Front desk); the model itself is deferred · **Source:** plan D4
- **Context:** The model will probably mirror WCPOS: a free core, and a paid
  Pro tier that keeps the terminal and hardware machinery private.
- **Decision (until Paul decides):**
  - Terminal and hardware drivers are not published as MIT in public
    repositories.
  - The neutral interfaces (the `PaymentDriver` contract, the receipt
    schema, the scanner events) and a simulated driver live in TallyUI.
  - Real drivers live in a separately packaged module that can become a
    paid tier.
  - The core library and the Medusa MVP stay open.

## ADR-034 MVP first: the shortest path to a testable Medusa POS

- **Date:** 2026-09-23 · **Status:** Accepted (Paul's overriding priority,
  via the Front desk) · **Source:** plan §2.2
- **Decision:** Before anything else, ship a minimal Medusa POS that real
  people can test. A tester sells offline in a hosted web app, reconnects,
  and sees every order land in Medusa exactly once.
- **In scope:**
  - A command outbox and one idempotent `order.create` endpoint in a small
    Medusa plugin (the TSP `commands` shape).
  - `pos` and the cart on integer `Money`.
  - Login as a Medusa admin user, and cash or recorded-external payments.
  - Web only.
- **Deferred until after the MVP:** the conformance suite, the pull, stream
  and ids side of TSP, registers, split tender, hardware, native builds, the
  RxDB upgrade and the in-browser demo.
- **Target:** testable by 2026-10-02, committed by 2026-10-06.

## ADR-035 Replication baseline; Medusa product pages stay at 100

- **Date:** 2026-09-23 · **Status:** Accepted (programme lead) · **Source:**
  PR #16 (benchmark harness)
- **Measurement:** local Medusa 2.21 dev store, 2,005 products with
  variants, prices and inventory levels, pulled through
  `medusaProductReplication` into memory-storage RxDB 16.21.1 on the Mac
  mini. Three runs per batch size:
  - batch 100: median **12.52 s** (range 12.47–12.63), 160 docs/s,
    21 requests, 58.2 MB peak heap;
  - batch 500: median 16.76 s (range 16.64–16.85), 120 docs/s, 5 requests,
    48.2 MB.
- **Decision:** keep Medusa product pulls at 100 per page. The Admin API is
  the bottleneck, at about 600 ms per 100-product page, and its per-page cost
  grows faster than linearly with the nested fields. So larger pages are
  slower. The real gain is a plugin-side pull route after the MVP. This
  12.52 s median is the "before" number for Job 4 (the RxDB upgrade).
- **Note on the M2 target:** M2's p50 ≤ 30 s initial-sync target is
  measured end to end in the browser. It includes browser storage writes
  on top of this 12.5 s of network and server time, which leaves about
  17 s for storage.

## ADR-036 Medusa `order.create` recipe, verified on medusa-dev (MVP spike)

- **Date:** 2026-09-23 · **Status:** Accepted (programme lead) · **Source:**
  spike against the local Medusa 2.21 dev store, order `display_id` 301
- **Question:** Can an offline POS sale land in Medusa at the *as-sold*
  price, with Medusa's tax, paid, and with stock decremented?
- **Answer: yes, in six Admin API calls.** The test sale was SHIRT-S-WHITE
  sold at €8.50 × 2 (list price €10) plus the fixture mug at list €12 × 1,
  with a temporary DE 19% default tax rate:
  1. `POST /admin/draft-orders` with `region_id`, `sales_channel_id`,
     `email`, a shipping and billing address (its country drives tax),
     `items[{variant_id, quantity, unit_price, metadata}]` and `metadata`.
     A line without `unit_price` gets the list price. The override is kept:
     €8.50 per unit, line tax €3.23, draft total €34.51.
  2. `POST /admin/draft-orders/{id}/convert-to-order`. Prices and tax
     survive: subtotal €29.00, tax €5.51, total €34.51. Stock is only
     *reserved* here (reserved 0 → 2). **No payment collection is
     created.**
  3. `POST /admin/payment-collections {order_id, amount}`.
  4. `POST /admin/payment-collections/{id}/mark-as-paid {order_id}`. The
     collection becomes `completed`, and the order's `payment_status`
     becomes `captured` with €34.51 paid.
  5. `POST /admin/orders/{id}/fulfillments {items, location_id,
     no_notification}`, once per group. Medusa refuses to fulfil items that
     need shipping together with items that don't. No shipping method is
     needed. Stock is decremented: stocked 1,000,000 → 999,998, reserved
     2 → 0.
  6. `POST /admin/orders/{id}/complete`. Final state: `completed`,
     `captured`, `fulfilled`.

  Order and line `metadata` (the client UUIDs and `tally_created_at`)
  round-trip unchanged. The temporary tax rate was deleted afterwards.
- **Consequences for the plugin and the POS:**
  - These six calls are not atomic, so the plugin runs them as **one
    Medusa workflow with compensation**, behind the idempotency ledger. The
    POS sends one `order.create` command.
  - `created_at` is server time. The sale time lives in
    `metadata.tally_created_at`, and POS reports use it.
  - Medusa computes tax from the address. The plugin uses the **stock
    location's address** for walk-in sales. The POS's local tax must match
    Medusa's per-line rounding. The MVP e2e test ("totals match to the
    cent") guards this.
  - The dev store seed has **no tax rates** (tax is 0). Its seed gains a
    rate, so the e2e test exercises tax.
  - Still open: whether `email` can be omitted for walk-in sales (the spike
    passed one), and whether price-list prices interact with the override.
    The override is expected to win; this is checked in the plugin's tests.

## ADR-037 Tax is computed exactly and rounded once, at the order total

- **Date:** 2026-09-23 · **Status:** Accepted (programme lead) · **Source:**
  follow-up spike on medusa-dev (a throwaway draft and a cancelled order)
- **Evidence:**
  - Medusa does **not round line tax**. At 19%, €1.50 × 1 gives tax
    €0.285; €0.35 × 3 gives €0.1995; €0.05 × 1 gives €0.0095 (stored at
    precision 20).
  - The order total was **€3.094**. Paying the rounded €3.09 gave
    `payment_status: captured` with a pending difference of 0, so Medusa
    rounds only at the payment boundary.
- **Decision:**
  - Every amount that changes hands (unit prices, line subtotals, order
    totals, tenders, change) is integer minor units (`Money`).
  - Tax rates are integer parts per million (19% = 190000; 7.25% = 72500).
  - Line tax is kept **exactly**, as an integer in micro-minor-units
    (`amountMinor × ratePpm`, divided by 10⁶ only at the end). It is summed
    across lines and rounded **once, half away from zero**, when the order
    total is formed.
  - Tax-inclusive prices extract tax the same way: exactly, rounded once.
  - No floating-point arithmetic touches money.
- **Consequences:**
  - `@tallyui/pos` gets the exact tax API (job T1).
  - The POS's total equals Medusa's total rounded to the cent. **Medusa's own
    stored totals keep sub-cent fractions**, for example €3.094 where the
    customer paid €3.09. So a merchant's Medusa reports will disagree with
    the POS by up to half a cent per order.
  - **The authoritative number for the merchant is the amount actually
    tendered, which is the POS total** (integer minor units). The plugin
    sets the payment collection amount to exactly that.
- **MVP guard (job A10):** for every order, |Medusa order total − POS
  total| ≤ 1 minor unit, and the payment collection amount equals the POS
  total exactly.
- **Post-MVP fix, to investigate:** Medusa 2.21 exposes no rounding setting
  that I know of, and its tax provider interface returns *rates*, not
  amounts, so a provider cannot post rounded line tax. Two candidates, both
  unverified: posting explicit rounded tax lines when the plugin creates the
  order, or a plugin-side totals adjustment. Either must be proven on
  medusa-dev before we rely on it.

## ADR-038 The `order.create` command contract (T6/T8 ↔ A3/A4)

- **Date:** 2026-09-23 · **Status:** Accepted (programme lead); the
  interface between the TallyUI and medusapos tracks · **Source:** plan §2.2,
  ADR-036, ADR-037 · **Amended by ADR-068:** the five `register.*` command
  types and the `register_*` conflict codes
- **Transport:** `POST /tally/v1/commands`, header `X-Tally-Protocol: 1`.
  - Body: `{ commands: CommandEnvelope[] }`, at most 50, processed in
    order. More than 50 is answered `413` with
    `{ code: 'batch_too_large', maxCommands: 50, message: 'At most 50
    commands are allowed' }` (`@tallyui/core/server`'s `validateBatch`,
    `MAX_COMMANDS_PER_BATCH`), never `400`: a `400` would read as a bad
    command, and a till's poisoned-order isolation (programme item 24)
    would hunt for one that doesn't exist (Front desk ruling 18,
    2026-09-30). Today TallyUI tills send at most 10 per batch, and a
    `413` is `refused`: sending pauses and no order changes until the
    outbox is next flushed, so one oversized order or a proxy limit holds
    up every later sale. Programme item 55 makes the till follow these
    rules, which describe what it will do, not what it does today: a till
    never sends more than the server's limit. On a `413` it halves the
    batch and sends again, using `maxCommands` from the body when it is
    present; a `413` without the code (a proxy or a body-size limit) is
    handled the same way. When a batch of one is still answered `413`,
    that order is shown as refused because it is too large for the store
    to accept, and the orders behind it are sent. A `413` never marks an
    order as poisoned and never holds up the queue. A body over the
    server's size limit is answered `413` with
    `{ code: 'body_too_large', maxBytes, message }`, never
    `invalid_payload`. Under item 55 the till treats it as it treats
    `batch_too_large`: it halves the batch and sends again, and a single
    order that is still too large is shown as refused; today it is
    `refused` like any `413`. The size limit belongs to each
    backend's body parser; `validateBatch` receives a parsed body and does
    not check it.
  - A `200` response is `{ results: CommandResult[] }`, in the same order.
  - Retryable (the client keeps the command and backs off): network errors,
    `5xx`, `429`, and `409 {code: 'in_progress'}` (the same id is being
    applied concurrently).
  - Authentication is the platform's own admin auth (for Medusa, an admin
    user's JWT bearer token).
- **Types** (in `@tallyui/core`, job T6):

```ts
interface CommandEnvelope<P = unknown> {
  id: string;            // UUIDv7, the idempotency key; never reused
  type: 'order.create';  // more types later
  version: 1;
  payload: P;
  createdAt: string;     // ISO 8601, client clock (sale time, or the Retry's: #3593)
  deviceId: string;
  attempt: number;       // 1-based, informational
}

interface CommandResult {
  id: string;
  status: 'applied' | 'duplicate' | 'rejected';
  serverRefs?: { orderId: string; displayId?: string; totalMinor: number };
  warnings?: Array<{ code: 'total_mismatch'; expectedMinor: number; serverMinor: number }>;
  error?: { code: string; message: string }; // only when rejected
}

interface OrderCreatePayload {
  clientOrderId: string;          // PosOrder id (UUIDv7)
  createdAt: string;              // sale time, ISO 8601
  currency: string;               // ISO 4217, upper case
  pricesIncludeTax: boolean;
  lines: Array<{
    clientLineId: string;         // UUIDv7
    variantId: string;            // platform variant id (opaque)
    title?: string;
    quantity: number;             // positive integer
    unitPriceMinor: number;       // as sold, integer minor units
  }>;
  subtotalMinor: number;          // POS-computed
  taxMinor: number;               // POS-computed, rounded once (ADR-037)
  totalMinor: number;             // POS-computed
  payments: Array<{
    clientPaymentId: string;      // UUIDv7
    method: 'cash' | 'external';  // 'external' = card on a standalone terminal
    amountMinor: number;          // amount applied to the order
    tenderedMinor?: number;       // cash handed over
    changeMinor?: number;
    reference?: string;
  }>;
  customer?: { email?: string } | null; // null = walk-in
  registerId?: string;            // the till's DEVICE id (amendment 2026-09-29), not the drawer
  cashierRef?: string;
  locationId?: string;            // stock location; server default if absent
}
```

- **Server semantics (Medusa plugin, jobs A3/A4):**
  - A command's `id` is claimed in a ledger. A replay of an applied id
    returns `duplicate` with the original `serverRefs`. The same id with a
    different payload fingerprint is `rejected` with code
    `idempotency_mismatch`.
  - `order.create` runs ADR-036's six steps as one workflow with
    compensation. Unit prices are converted from minor to major units. The
    walk-in address comes from the stock location.
    `metadata.tally_client_id`, `metadata.tally_created_at` and per-line
    `metadata.tally_line_uuid` are set.
  - The payment collection amount is the sum of `payments[].amountMinor`.
  - If Medusa's total, rounded to the cent, differs from `totalMinor`, the
    order is still applied (the ledger records facts). The result carries a
    `total_mismatch` warning, which the POS surfaces.
  - A permanent refusal (unknown variant, invalid quantity, payments less
    than the rounded total) is `rejected` with a stable `error.code`.
- **Change rule:** changing any of these shapes needs a new ADR and a
  `version` bump, agreed by both tracks. Each declared field's kind is
  listed in [contract/field-kinds.md](contract/field-kinds.md) (ADR-070).
- **Amended by ADR-062:** a discounted order is `version: 2`, with
  `discountMinor` on its lines and payload; a discount-free one stays
  version 1, byte-identical.
- **Amendment (2026-09-24):** a new rejection code `invalid_payload` is
  returned as `status: 'rejected'` when a command's payload fails shape
  validation. This check runs before the ledger claim; it is deterministic,
  so a replay of the same command returns the same rejection. It is not
  retried. Introduced by medusapos/app ADR 0004.
- **Amendment (2026-09-28):** a new rejection code `store_configuration`.
  - It is returned as `status: 'rejected'`, with `error: { code: 'store_configuration', message }`, when the plugin's own pre-workflow checks find the store can't take the sale: a missing sales channel, stock location, address or shipping option, or a shipping-profile mismatch.
  - The `message` is the reason for an admin, for example "Missing shipping option; set plugin option shippingOptionId".
  - The check runs **before any write**, and the command is **not recorded in the ledger**. Once the store is fixed, resending the **same** command id applies it; a new id also works.
  - So unlike `invalid_payload`, it isn't final. The outbox should keep the order `rejected` with its reason, and let Retry resend it after the store is fixed (backlog item 52).
  - The platform's own internal failures stay transient: 503, retried.
  - Introduced by medusapos/app#94.
- **Amendment (2026-09-29, `platform_error`):** a new rejection code
  `platform_error` (Front desk ruling; TallyUI #211).
  - It is returned as `status: 'rejected'`, with `error: { code:
    'platform_error', message: '<platformCode>: <platformMessage>', data: {
    platformCode, platformMessage } }`, for a platform-native error that no
    contract code covers and that the plugin has judged **permanent**: its
    `platformCode` is on the plugin's own explicit list of permanent codes,
    and a replay would fail the same way until the store's data or
    configuration changes. State-dependent errors (a state transition, stock,
    a declined payment) are not on that list. `@tallyui/core/server`'s
    `platformErrorResult()` builds it.
  - It is for `order.create` only, for now. A rejected register command
    halts that register's queue until registers c2c lands, so register
    refusals keep ADR-068's codes. A permanent platform error on a register
    command that no ADR-068 code covers stays transient (503, retried) until
    then.
  - **Only when nothing of the sale remains**, neither in the database nor
    outside it (emitted events and emails, external payment or fulfilment
    calls, queued jobs). That means the sale's writes were rolled back, or
    the plugin compensated them completely. The reason: the till offers
    Retry for it, and requeue resends under a **new** command id, so
    anything left behind would become a second sale.
  - **How a plugin records it without keeping the sale:** it rolls back the
    sale's writes while keeping its ledger claim (for example, the sale's
    steps run inside a savepoint), then stores the rejection on the claim
    and commits. It never commits the rejection together with any of the
    sale's writes.
    - Writing the rejection in a separate transaction after a full rollback
      leaves a window in which a resend of the same id can claim and run.
      The savepoint avoids that.
    - On Vendure, an `ErrorResult` is a returned value, not a thrown error,
      so it counts as this rollback's trigger only once the plugin has
      turned it into that rollback.
    - **The order of the steps** (Front desk, 2026-09-29), for
      `order.create`:
      - **Shape** first, before any database access, in
        `@tallyui/core/server`'s `payloadShapeErrors`: types, the
        existing `customerId` 64 and `sessionId` 36 checks, and U+0000 in
        any string. A NUL in `clientOrderId` would make the lookup itself
        fail (Postgres 22021) before any claim exists.
      - **Then the replay lookup and the collision lookup**, so a resent
        command that was already applied always replays as `duplicate`,
        whatever the later checks say.
      - **Then the value refusals**, still before the claim:
        - amount ranges and the v3 fiscal-figure checks. These are
          `@tallyui/core/server`'s `precheckCommand`, which a plugin calls
          after its replay lookup, never before it;
        - the string lengths, in `payloadBoundErrors`, called by
          `precheckCommand`: `customer.email` at most 254 characters and
          every other string field 255. The v3 `display` and `taxByRate`
          strings get the same 255 bound and NUL check in
          `fiscalFiguresErrors`. A length rule tightened later must never
          turn an applied command's resend into `invalid_payload`;
        - the till freezes the sent form when it stores the order (Front
          desk, 2026-09-29, reversing #222's rule): a line name or
          discount label is cut to 255 characters with NUL stripped, and
          a customer email or id the shape check would refuse is left
          out. The envelope sends the stored values unchanged, so every
          resend is byte-identical, and an order stored by an older till
          is sent exactly as that till sent it. The receipt shows the
          frozen form too (`withSentForm`).
          An order stored by an older till and still unsent at the upgrade
          is frozen the same way by the outbox before its first send from
          the upgraded till (Front desk, 2026-09-29): its line names,
          discount labels and payment references are cut to their bound,
          never its ids, and an unsendable customer email or id is left out.
          The frozen form is written back to the stored order, so anything
          shown from the stored order (the orders list, a reprint) and the
          server see the same bytes; a receipt the older till printed
          before the upgrade keeps the full name. If such an order had in
          fact been sent and applied before the upgrade, its resend answers
          `idempotency_mismatch`, a reconciliation state, never a lost sale.
          Only the till's own ids (`clientOrderId`, `clientLineId`,
          `clientPaymentId`, the command id) are bounded by construction.
          A line's `variantId` or `productId`, `registerId` and
          `cashierRef` come from the catalogue or the app's settings, which
          finalize and `useSale` check but an older till's stored order
          never went through. If one is over its bound, the order is
          answered `invalid_payload` and shows under "Needs attention". A
          requeue gives it a new command id but resends the same
          `variantId` (or `productId`, `registerId`, `cashierRef`), so it
          is reconciled by hand at the store.
        - on the Vendure plugin, a future bound on `payload.createdAt`
          (Vendure's `tallySaleAt`). It may be at most 24 hours ahead of
          the server's clock. There is no lower bound, because an offline
          till legitimately sends old sales. The Medusa plugin has no such
          bound. On Vendure this needs a replay read before ADR-047's
          `INSERT … ON CONFLICT` claim.
          **Amended 2026-09-30 (Front desk):** the bounds are now one rule
          on every backend, for every client-time field in every command:
          each `createdAt` (envelope and payload, `order.create` and
          `register.*`), and `openedAt`, `closedAt` and `at`:
          - at most 24 hours ahead of the server's clock;
          - not earlier than `2020-01-01T00:00:00Z`.

          Outside either bound, the field is refused as
          `invalid_payload` naming it, never clamped
          (`docs/contract/field-kinds.md`, "Malformed commands").
      - **Shape and value refusals answer `invalid_payload`.** It keeps its
        single meaning for `order.create`: decided before the claim, never
        stored. This widens the 2026-09-24 amendment's "fails shape
        validation" to value refusals. A resend gets the same answer while
        the bytes, or for `createdAt` the clock, disagree; the till's Retry
        mints a new id.
        - **Amended 2026-12-30 (#3593): Retry of a sale refused for its
          time.** When the refusal names the sale's time and nothing else,
          Retry sends the sale with the time of the Retry, in the envelope
          and the payload, for `order.create` and `order.update`. A second
          refusal for the time takes the time of the next Retry. A refusal
          for anything else keeps the time last sent.
          - The till's own `createdAt` never changes. Receipts, the till's
            reports, the register close and the order of the list keep the
            first time. *(Superseded 2027-01-02 for the till's reports,
            #3679: see the last entry of this list.)*
          - The time sent is stored on the sale as `sendAt` (orders schema
            39, one-way), so a resend carries the same bytes.
          - From `order.create` 12 the first time goes to the store as the
            order meta entry "Till clock at sale". It comes last: an entry
            of that name the app gave wins, and a full list of 50 leaves it
            out. A sale sent below version 12 carries the new time without
            the entry, and so does a sale with part quantities whose
            coupons go as codes only.
          - The accepted effect: the store's reports show the sale on the
            day of the Retry, not on the day it was taken.
          - Limit: a sale reopened after its session's close takes the first
            time with it. The store may refuse it for its time once more,
            and a Retry then sends it.
          - **Amended 2027-01-02 (Front desk, #3679):** the till's report
            row takes the send time for a sale that was refused for its time
            and sent again. The receipt, the register close and the list
            order keep the first time. A refused sale that was never sent
            again keeps `createdAt`. Only a sale refused for its time gets a
            send time, so its first time is the one known to be wrong, and
            the till's report agrees with the store's day. An app that picks
            its rows by `createdAt` before `reportOrderFromPosOrder` must
            widen that read, or the sale is on no day of the report.
        - **Amended 2026-12-30 (#3570): the till checks its clock when a
          register opens.** `actions.openSession` looks at the device's
          clock once, after the checks that need no write and before
          anything of the opening is written. A late refund that changed
          meanwhile can still refuse the opening after it.
          - Before 2020 on any store, or more than 24 hours ahead of a store
            that refuses such times (Medusa and Vendure) while that store's
            time is known: refused, with no way past.
          - 10 minutes or more away from the store's time, either way: the
            cashier is asked. On WooCommerce that is also the answer to a
            clock more than 24 hours ahead, because WooCommerce keeps any
            readable time.
          - When the store's time is not known within 3 seconds, the clock
            is compared with the last use of this register on this till, and
            a clock more than 24 hours behind it is asked about. It is a
            question and not a refusal, because the till's own records may
            have been made with a wrong clock.
          - It is asked once per such record. After "Open anyway" to that
            question, this register's times after that opening, up to the
            date asked about, are left out when they were already on
            record. A closing report tells: its number rises, so one
            numbered after the answered session's own report was made later
            and counts. A session without a closing report has no number
            and is left out up to that date. The answered session's own
            times always count. If the answered session has no report,
            because another till took it over or it was abandoned, the
            number of the report that was asked about is used. If that
            has none either, every session with a report counts.
          - Numbers can change. When the store refuses a report's number,
            the unsent reports are numbered again by their closing time,
            and one dated in the future can be asked about again. If the
            count goes back, for example because the store was restored,
            later reports are left out until their numbers pass the
            answered one's or the date is reached.
          - The till can't tell a record from the future from a clock that
            is really behind. So where the store's time is not known, a
            clock that is behind is asked about once too, and the answer
            stays with that session.
          - "Open anyway" is kept with the session as `opening_clock` (who,
            the time shown, the time compared, and with what;
            `register_sessions` schema 4, one-way) and is recorded as the
            fact `register.opening-clock-accepted`. It is not sent to the
            store and not printed on the closing report. It counts for 10
            minutes of the device's clock.
          - Not covered: a clock that changes while the register is open,
            and a register whose opening a store has refused already.
        - A byte-only check of a per-sale fact that has its own code
          (`invalid_quantity`, `underpaid`) may instead run after the claim
          and be stored under that code (below). The two answers are
          replay-equivalent. A new plugin should prefer the pre-claim
          `invalid_payload`.
        - `unsupported_version` keeps its own code, before the claim, and
          is recorded nowhere.
        - Register commands keep ADR-068's own rules. For example, the
          closure `registerId` check answers `invalid_payload` after a
          lookup.
      - Then the claim.
      - Then the plugin's deterministic checks, before the first write of
        the sale, on every platform. They split into two classes.
        - **Not stored, claim released:** anything about the store-wide
          setup the plugin needs for any sale. That is `store_configuration`
          (the 2026-09-28 amendment), plus `unsupported_currency` and
          `unsupported_tax_mode`, which this ruling gives the same
          treatment. Once the store is fixed, the **same** command id
          applies.
          - A platform's order limits (Vendure's `orderItemsLimit` and
            `orderLineItemsLimit`, or their equivalents) are store-wide
            setup too. The plugin checks against the configured limits
            before the first write. Exceeding one answers
            `store_configuration`, and raising the limit lets the same
            command id through. If Vendure itself raises the limit error
            after the draft is created, the Vendure rule below applies:
            a full rollback, and a transient answer.
          - `unsupported_tax_mode` may be detected mid-workflow (on Medusa,
            when the Admin API rejects ADR-039's paths 1 and 2). If it is
            found after the first write, the plugin compensates, then answers
            `unsupported_tax_mode`, unstored, with the claim released.
        - **Stored on the claim, with no savepoint:** the sale's own
          per-sale facts: `unknown_variant` (a variant that is missing,
          deleted or disabled, a product that isn't published, a variant in
          the wrong channel), `invalid_quantity` and `underpaid`.

          Nothing of the sale exists yet, so a stored rejection is safe,
          because the till's Retry mints a new command id and re-evaluates.
          (2026-12-10, #1925: `unknown_variant` reopens instead, and
          `invalid_quantity` and `underpaid` are decided by the payload alone,
          so the till offers no Retry for them; the cashier marks the sale
          handled and rings it again.)
          A deterministic rejection stored under a stable per-sale code is
          replay-equivalent and harmless: a replay gets the same answer
          either way.
      - Only a permanent condition that appears after those checks (for
        example, a variant deleted concurrently), and `internal_error`, are
        left on the savepoint path. On Vendure, `internal_error` arises only
        before the first write, where nothing needs a savepoint (see below).
      - Races that clear on retry stay transient.
    - **On Vendure, events published inside the savepoint still fire after
      the stored rejection commits.** Events are deferred to the outer
      transaction's commit (`@vendure/core` 3.7.3,
      `dist/event-bus/event-bus.js` lines 241–270), and a savepoint rollback
      doesn't cancel them (`TransactionSubscriber.awaitTransactionEvent`).
      This was verified in the vendurepos S1 and VP2a work.
      - So a savepoint rejection is allowed only for an error raised
        **before the first event is published**. On Vendure that is the
        first write: the draft order is created (ADR-047 step 2), then the
        customer (step 4), and each publishes an event.
      - **On Vendure no error from a recipe step after the first write is
        stored** (Front desk, 2026-09-29). The deterministic checks above
        still run before that write, and are stored as ruled.
        - A permanent platform error after the first write rolls back
          **fully** and stays transient (503). A full rollback drops the
          published events (below), and the till flags the order after 15
          minutes of such answers (TallyUI #212).
        - A plugin bug after a write marks the row as needing an admin.
        - `internal_error` is allowed only for a plugin bug **before** the
          first write, never after it.
      - **Where a rollback can't undo what was published**, a permanent error
        after the first event means part of the sale remains. The plugin
        applies the sale with a warning, or marks the row as needing an
        admin if it can't complete it.
      - Whenever a plugin marks the row, it commits the sale's writes so far
        together with the marked claim, and does not roll back the
        savepoint, so the admin has an order to apply or reject.
      - The plugin's own event subscribers ignore events for an order that no
        longer exists.
    - The savepoint recipe above amends ADR-047's "a thrown error rolls back
      and returns 503" for classified permanent errors only.
    - **A full transaction rollback, by contrast, drops the events published
      inside it.** This was verified by reading the source (the vendurepos
      worker, 2026-09-29, `@vendure/core` 3.7.3 and TypeORM 0.3.31 on
      Postgres; confirmed by an independent review). It is not yet covered
      by a runtime test. It applies to `EventBus.ofType()` and `filter()`
      subscribers such as EmailPlugin and the search index.
      - `event-bus.js` lines 241–270 (`awaitActiveTransactions`) wait on
        `TransactionSubscriber.awaitCommit`. On a
        `TransactionSubscriberError` they return `undefined`, which the
        `filter(notNullOrUndefined)` at lines 95 and 107 drops.
      - TypeORM's `PostgresQueryRunner.js` lines 155–167: a full `ROLLBACK`
        clears `isTransactionActive` and broadcasts
        `AfterTransactionRollback`, which makes `awaitCommit` throw
        (`transaction-subscriber.js` lines 48–66). `ROLLBACK TO SAVEPOINT`
        keeps the transaction active, so the event is released at the
        outer `COMMIT`.
      - So ADR-047's transient path (a thrown error, a full rollback, 503)
        stays safe even after events have been published (from the first
        write, ADR-047 step 2, on),
        for core, EmailPlugin and DefaultSearchPlugin subscribers.
      - **The tally plugin must pass the transactional `RequestContext`**
        (from `withTransaction` or `@Transaction()`) into every service
        call. An event whose context carries no transaction manager with a
        query runner is delivered at once (lines 243–249), whoever publishes
        it, and would escape a rollback.
      - **Merchant code that runs inside the transaction is outside this
        guarantee.** Its external side effects survive a full rollback. For
        example:
        - blocking event handlers (`event-bus.js` lines 83 and 166), which
          run inside `publish()`. Core registers none for order events, and
          EmailPlugin none at all;
        - `OrderProcess`, `PaymentProcess` and `FulfillmentProcess` hooks
          (`onTransitionStart` and `onTransitionEnd`), which the step-6 and
          step-7 transitions run;
        - merchant strategies with side effects, and TypeORM entity
          subscribers;
        - jobs a merchant enqueues directly rather than from an event
          subscriber.
  - **If part of the sale remains and can't be undone**, the plugin finishes
    and applies the sale (with a warning where one fits), and never rejects
    it. After a complete compensation, either `platform_error` (if the error
    is permanent) or transient (ADR-039) is allowed, or, for
    `unsupported_tax_mode`, the unstored answer described in the step
    order. A transient result releases the claim and the till resends the
    **same** id, so it too is safe only once nothing remains.
  - **If compensation itself fails**, the plugin never returns
    `platform_error` and never releases the claim. The claim stays in
    progress, so the till's resends of the same id get `409 in_progress`,
    and the till flags the order after 15 minutes of such answers (TallyUI
    #212). The plugin logs the failure for an admin (Front desk,
    2026-09-29).
    - The ledger row is marked as needing an admin, with a distinct status
      or flag. A marked row still answers resends with `409 in_progress`
      (or `409 needs_admin`, TallyUI #1280), never `duplicate` or `rejected`. A plugin's stale-in-progress reclaim
      path (medusapos reclaims stale `in_progress` rows after a timeout)
      never re-runs the recipe on a marked row.
    - An admin resolves it by explicitly applying or rejecting the command.
    - **An admin "reject"** (Front desk, 2026-09-29), in this order:
      - It cancels the half-written order.
      - In the same transaction as the cancel, it releases that order's
        unique client order id. On Vendure it moves `tallyClientOrderId` to
        a non-unique `tallyRejectedClientOrderId`. It also flags the order
        as rejected (`metadata.tally_rejected` or equivalent), so it counts
        as never placed (see ADR-068 rule 6).
      - Only after the cancel succeeds does a compare-and-set move the row
        from marked to rejected. On Medusa, which has no single
        transaction, the plugin cancels first and stores the rejection last.
      - A crash between the two leaves the row marked, so a Retry stays
        transient.
      - Running the reject again treats an already-cancelled order as
        cancelled, and completes its flag and its client-id release. On
        Medusa a crash can fall between the cancel and the flag.
      - If the cancel fails, the reject refuses. The row stays marked, and
        the admin applies the command instead.
    - **How the rejection is stored:** as `platform_error` with
      `platformCode: 'TALLY_ADMIN_REJECTED'`, and `platformMessage`
      carrying the admin's reason.
      - The `TALLY_` prefix is reserved for TallyUI and is never a platform
        code. Every plugin uses this code.
      - It is the one `platform_error` stored while an order remains.
      - For the no-durable-change rule above, a cancelled order flagged
        `tally_rejected`, with its client id released, counts as no order.
        Emails already sent can't be recalled, and that is accepted.
      - Such an order arises in only two ways: this admin reject, or a
        compensation that leaves a cancelled order. That compensation must
        also set the flag and release the client id.
      - Was: "The admin is told that the till's Retry records the sale
        again, as a new sale." **Amended 2026-12-04 (Front desk).** An admin
        rejection is a person's decision about that sale, not a delivery
        failure, so it is terminal: the sale is never requeued and no Retry
        is offered. The cashier settles what the rejection leaves (cash to
        hand back, Mark handled) and, if the customer still wants the goods,
        rings a new sale. This replaces "Retry after an admin reject is
        processed as a NEW sale": a one-tap retry re-raised a sale an admin
        had just refused, and the new sale it made carried the old sale's
        tenders. (`isRequeueableOrder` answers false through
        `adminRejected(order)`, `packages/pos/src/pos-order/admin-rejected.ts`.
        Mark handled is the host's control over
        `useOrderOutbox().markAttentionHandled` (ADR-092 6f); TallyUI's
        OrdersList draws none.)
  - **A backstop against a second sale:** Retry resends the same
    `clientOrderId` under a new command id. Where a plugin has a unique
    client order id (Vendure's `tallyClientOrderId`, ADR-047 step 2), it
    never creates a second **live** order for it. Medusa's
    `metadata.tally_client_id` (ADR-038) is not unique.
  - **A `clientOrderId` collision** (a new command id, the same
    `clientOrderId`, an order that already exists) is never
    `platform_error`, which would hide an order that exists (Front desk,
    2026-09-29).
    - **The found order came from an applied command:** the plugin finds it
      in the same sales channel and answers `applied` with its
      `serverRefs`, carrying the original result's warnings. It claims and
      stores the new command id as applied, so a replay of that id returns
      `duplicate`.
      - "Applied command" means the row that last applied the order,
        following "superseded by" links.
    - **The source row is in progress, but its lease is stale:** the
      original attempt crashed, and the till has moved on to the new command
      id, so it will never resend the old one. The plugin may resume the
      found order forward under the new command's claim (state-driven
      orphan recovery) and store the new id as applied. Without this, a
      crash during the first attempt would leave the sale stuck forever.
      - It first takes over the old row's lease with a compare-and-set
        update. The update matches "in progress, not marked for an admin,
        with the lease as read", so a stale reclaim of the old id can't
        resume the same order at the same time. If the compare-and-set
        loses, the answer is transient.
      - In the same transaction that stores the new id as applied, it marks
        the old row as superseded by the new id, rather than leaving it in
        progress for good.
      - A late replay of the old id then answers `duplicate` with the
        recovered order's `serverRefs`.
      - The stale-reclaim path skips superseded rows, as it skips marked
        ones.
    - **The source row was rejected and its order cancelled** (for example
      by an admin reject): a Retry under a new command id for the same
      `clientOrderId` is processed as a **new** sale, not answered
      transient (Front desk, 2026-09-29).
      - The admin reject released the cancelled order's client id, so on
        Vendure the new sale doesn't hit the unique constraint.
      - On Medusa, the lookup skips cancelled orders flagged
        `tally_rejected`, whether or not a ledger row remains.
      - A rejected row with a live order is unreachable, by the reject's
        ordering above.
      - Since 2026-12-04 the till never sends this Retry after an admin
        reject (the amendment above). The store rule stays for any other
        rejected-and-cancelled source row.
    - **Stay transient in every other case:** the plugin can't find the
      order, the source row is in progress with a **fresh** lease, or the
      source row is marked as needing an admin. In that last case the new id
      gets no admin mark of its own. A new command id must never get round a
      live attempt or an admin mark. The till flags the order after 15
      minutes of such answers (TallyUI #212).
  - Unlike `invalid_payload`, `store_configuration`, `unsupported_currency`
    and `unsupported_tax_mode`, it **is** stored in the ledger, and a replay
    returns the recorded rejection.
  - An error the plugin can't classify stays transient (503, retried),
    never `platform_error`, except in the narrow `internal_error` case
    below. This carves one exception out of the previous
    amendment's "the platform's own internal failures stay transient": the
    exception covers only errors judged permanent under the conditions
    above.
  - The till shows the order under "Needs attention" with Retry, like any
    rejection other than `idempotency_mismatch`.
  - The Medusa plugin has no case for it today. Its unclassified errors
    stay transient (apart from `internal_error`), because Medusa's
    `INVALID_DATA` also surfaces for retryable races. A Medusa case needs
    its own ruling, with a concrete error that is never retryable.
  - Every rejection code except `register_approval_required` (which arrives
    with c2c), as a type: `CommandRejectionCode` in `@tallyui/core/server`.
- **Amendment (2026-09-29, `internal_error`):** a new rejection code
  `internal_error` (Front desk ruling; TallyUI #216), the one narrow case in
  which an unclassifiable error is stored.
  - It is returned as `status: 'rejected'`, with `error: { code:
    'internal_error', message: 'Internal error (ref <correlationId>)',
    data: { correlationId } }`. `@tallyui/core/server`'s
    `internalErrorResult()` builds it.
  - It covers only an exception from the plugin's **own code** (a
    programming error), raised after a complete rollback so that nothing of
    the sale remains, in the database or outside it. Errors from the
    database or the network, an unknown SQLSTATE, and anything else the
    plugin can't classify stay transient (503, retried).
  - **"Own code"** means the plugin's own logic: not an error thrown from
    inside the platform SDK, the database client or the HTTP client.
  - **How to record it** follows the `platform_error` recipe. Roll the
    sale's writes back while keeping the ledger claim (a savepoint), or
    compensate them completely, then store the rejection on the claim and
    commit, never together with any of the sale's writes. This amends
    ADR-047's "a thrown error rolls back and returns 503" for this case too.
  - **If compensation fails**, the same rule as for `platform_error`
    applies: never reject, keep the claim, and mark the row as needing an
    admin.
  - **An error before the ledger claim** (in validation) stays transient,
    since there is no claim to store it on. **On a register command** it
    stays transient until c2c lands.
  - **The correlation id** is opaque, for example a UUID. **The
    `store_configuration` amendment's "internal failures"** means the
    platform's failures, not the plugin's own code.
  - It is stored in the ledger and replayed as recorded. It would fail the
    same way on every retry, and a retry loop would hide the bug.
  - The message is generic, so no internal detail reaches the till. The
    correlation id links it to the plugin's log.
  - It is for `order.create` only, like `platform_error`. The till shows it
    under "Needs attention" with Retry. That is safe because nothing
    remains, and Retry only helps once the plugin is fixed.
  - **On Vendure** it is allowed only for a plugin bug **before** the first
    write (the draft order, ADR-047 step 2). After that write, a plugin bug
    marks the row as needing an admin instead (the `platform_error`
    amendment's Vendure rules, Front desk, 2026-09-29).
- **Amendment 2 (2026-09-24):** `OrderCreateLine` gains an optional
  `taxInclusive?: boolean` — this line's own tax mode, when it differs from
  the order's `pricesIncludeTax` (a price that carries its own flag, D2c).
  Absent means the order's flag, so single-mode orders, which is every
  order today, produce byte-identical payloads, and older clients are
  unaffected. **Server rule:** the plugin uses
  `line.taxInclusive ?? payload.pricesIncludeTax` as that item's tax mode;
  everything else in this ADR and ADR-039 still applies per item — ADR-039's
  paths 1 to 3, ADR-037's ≤ 1 minor-unit guard, and `total_mismatch`. An old
  plugin that receives the field ignores it: it charges in the order's mode
  and returns `total_mismatch`, exactly today's behaviour, which is why
  `finalize` rejects a converted line (the #94 guard) until the plugin
  honours the field. **Rollout order:** T1 (tallyui: the client can send the
  field, guard stays) → M (the Medusa plugin honours it) → T2 (tallyui
  removes the guard). The Vendure plugin honours the field from its first
  `order.create` commit, so there is no older-Vendure-plugin case to gate on.
  **Completed 2026-09-25:** M merged (medusapos/app #56, `3646095`), with a
  live mixed-order contract on Medusa 2.21.0 applied without warnings, and
  T2 removed the #94 guard.

## ADR-039 `order.create` edge cases (addendum to ADR-038)

- **Date:** 2026-09-23 · **Status:** Accepted (programme lead), agreed with
  the medusapos worker before A3 · **Source:** A-track questions
- **Tax-inclusive prices:** spike order #301 used the dev store's
  tax-exclusive price preference. For `pricesIncludeTax: true`, the plugin
  tries these in order:
  1. Set `is_tax_inclusive` on each draft-order item. The spike response
     already shows that field on items.
  2. If the Admin API rejects it, send a tax-exclusive `unit_price` backed
     out at full decimal precision: `unitPriceMinor × 10⁶ / (10⁶ + ratePpm)`
     as a decimal string, never rounded to the cent.
  3. If neither works, reject with `unsupported_tax_mode`.

  A3 proves whichever path it uses with an inclusive-region test. It must
  stay within ADR-037's ≤ 1 minor unit guard.
- **Walk-in customer:** omit `email` if Medusa accepts that. Otherwise use a
  **server-configured** placeholder, defaulting to `walk-in@pos.invalid`
  (the `.invalid` TLD can never receive mail). Always set
  `no_notification`. The client never invents an email.
- **Insufficient stock:** the sale physically happened, so the order is
  recorded.
  - If fulfilment is refused for some items (no stock and no backorder),
    the order is still applied and paid, those items stay unfulfilled, and
    the result carries an `insufficient_stock` warning per affected
    variant.
  - Only if Medusa refuses the order itself is it `rejected` with
    `insufficient_stock`. It then lands in the POS's "needs attention"
    list.
- **Overpayment:** if Σ `payments[].amountMinor` > `totalMinor`, the order
  is applied, with the collection amount = `totalMinor` (ADR-037). Cash
  change is already carried by `tenderedMinor` and `changeMinor`.
- **Contract change (additive, no version bump):** `CommandWarning` becomes
  a union:
  `{ code: 'total_mismatch'; expectedMinor; serverMinor } | { code: 'insufficient_stock'; variantId: string; quantity: number }`.
  Clients must ignore warning codes they don't know. From now on, adding a
  warning code is additive and needs only an ADR. Changing an existing
  shape still needs a `version` bump; adding an optional field is not a
  change, provided it doesn't change what the existing fields mean.
  ADR-048's amendment (2026-09-29) adds `total_mismatch.bridgeMinor` and
  `tax_rate_mismatch`. On the till, `knownWarnings()` enforces the
  ignore-unknown part of this rule (TallyUI #207). On the server,
  `@tallyui/core/server`'s `parseCommandResult` accepts both new shapes when
  a plugin reads a stored result back (TallyUI #213). It refuses codes it
  doesn't know, so a plugin emits a new warning code only once its
  `@tallyui/core` parses it; otherwise its own replay of a stored result
  fails.
- **Server semantics adopted from the A-track proposal:**
  - A `409 in_progress` stops the batch at that command. The response is
    HTTP 409 `{ code: 'in_progress', id }`. The client retries the whole
    batch, and earlier commands replay as `duplicate`.
  - **A `409 needs_admin` answers a command that only an admin can finish
    (TallyUI #1280).** The response is HTTP 409
    `{ code: 'needs_admin', id, reason, message }`, built by
    `needsAdminOutcome()` from `@tallyui/core/server`.
    - **Retrying:** like `in_progress`, it stops the batch at that command.
      The till keeps resending the same id on its usual backoff, and a
      later `duplicate` or `rejected` settles the command.
    - **`reason`** is snake_case, 1–40 characters.
    - **`message`** is meant for store staff, at most 500 UTF-16 units. The
      till shows it as plain text under its own lead line.
    - **Malformed answers:** if any field is missing or out of shape, or the
      `id` is not in the batch, the till reads the answer as a plain 409
      and retries.
    - **Older tills** read every 409 as a retry, so they keep working.
    - **Only the named command is parked.** Other commands in the same
      batch keep the plain `status_409` retry reason.
    - **A parked refund** stays `pending` and stores
      `error: { code: 'needs_admin', message, data: { reason, at } }`
      (pos_refunds schema unchanged). Only an applied (or `duplicate`) or
      `rejected` answer settles it; a `rejected` one only with the mark of
      the amendment below. A repeated `needs_admin` refreshes the
      marker's message, reason and `at`. A later `in_progress`, transport failure,
      `refused` or `unauthorized` answer leaves the marker in place (a resend
      turns the reason `session_closed` into `resent`, amendment below), and a
      new envelope for the same refund is refused.

    Whether the reason guarantees that no money moved:

    | `reason` | "No money moved" guaranteed | Till's refund lead line |
    |---|---|---|
    | `session_closed` | Yes. The store applied nothing for the command, and no payment or refund was made for it. A connector sends this reason only under that guarantee. | "Not paid. …" |
    | `compensation_failed` | No. Money may have moved before compensation failed. | the neutral "Not finished. …" line |
    | any other reason | No. | the neutral line |

    A row marked as needing an admin (above) may answer `409 needs_admin`
    instead of `409 in_progress`.

    - **Amendment (front desk ruling, 2026-12-24, #3250): a rejected answer to a resend ends a refund only when the store says so.**
      - **Why.** A store may check the cashier's right, the order, the amounts or the session before it looks up the command. A resend of a refund it has parked, or already paid, is then answered `rejected` by a check that knows nothing of the earlier send. The till dropped its record on that answer, and a second refund could pay the customer twice.
      - **The mark: `released: true` on the `rejected` result**, beside `error`. The store sets it only when all of this holds for this command id: it looked the command up, it has made no payment or refund for it, and it never will, whether by a late copy of an earlier send, a retry of its own or a manager's action in the store admin. It means what `released` means in an `OrderRefundReading` (ADR-080 amendment 6). A replay of a stored refusal carries it when it is still true.
      - **What the till does with a `rejected` answer:**

        | Answer | The record |
        |---|---|
        | to the first send of a command | `rejected`, final, as before; no mark needed |
        | to a resend, with `released: true` | `rejected`, final |
        | to a resend the till made after reading `absent` from the store in the same call, the record not parked | `rejected`, final: the read showed that the store holds nothing from the earlier send |
        | to any other resend | stays `pending` and parked |

      - **Fail closed.** A missing mark, or any value other than `true`, frees nothing. The parked reason frees nothing either. `session_closed` says that no money had moved when the store parked the refund, but a manager may have finished it since.
      - **What stays parked.** A record that already has a `needs_admin` marker keeps it with its message. A record without one (the first answer was lost) gets it with the till's own reason `resend_rejected` and the store's message.
      - **"Not paid." ends with the resend.** `session_closed` is shown as "Not paid." When the till sends such a refund again, it first replaces that reason with its own `resent` and keeps the store's message, before any read or send. From then on the till can't know that nothing was paid, whatever the answer is, also when none comes or the app stops. Only a new `needs_admin` answer sets the store's reason again. The app gets the outcome `needs_admin`, never `rejected`, so an app that shows `RefundNeedsAdminNotice` needs no change to show it.
      - **One unanswered refund holds its order, on every store.** While a refund of an order is `pending`, `submitOrderRefund` refuses another refund of that order with `RefundAnswerPendingError` and writes nothing. ADR-080 amendment 6 had this only for a store with a read. The command does not name the payment it gives back, so the till holds the order.
      - **What the cashier sees:** "Not finished. A manager must check this refund in the store admin before any money is handed over.", the store's own message, and Check again. A new refund of that order is refused. A refund parked as `session_closed` reads "Not paid. This refund needs a manager to finish it in the store admin." until it is sent again. A cashier without the manager right also reads that a manager can release it.
      - **What the manager sees:** the same, and Release this refund. The dialog says that the till could not check the refund, names the amount and the order, and says to look it up both with the payment provider and in the store admin, and to close it in the store admin if it is still open there. It asks for a typed reason. It says plainly: if the provider paid it, don't release it.
      - **A store on the contract before this amendment** never sends the mark, so none of its rejected resends frees a record, not even a manager's own "no" in the store admin. Such a record is freed only by an `applied` or `duplicate` answer, or by the manager's release on the till. This includes the harmless case: a first send that never reached the store, then a resend refused for its amounts.
      - **The release** is offered only where the app passes a manager check; without one there is no button. It works on a `pending` record that is not being sent. The till first writes the register fact `register.refund-released` (who, when, the typed reason, the refund id, the command id, the order, the amount, and the reason the record was parked with, which can be the till's own). If a log sink throws on it, nothing changes. Then the record becomes `rejected` with `error.code` `released_by_manager` and the same facts in `error.data`, all in one write. It sends nothing to the store and counts in no figure. The app gives the next refund a new `clientRefundId`.
      - **What the till can and can't see of the audit record.** The fact goes to the sinks the app attached to `registerFactsLogger`. The till sees a sink that throws. It can't see that no sink takes the fact, or that a sink fails later, and it then releases the refund. So the app attaches a sink that takes `warn` entries and whose `write` throws when it can't keep one. The refund record holds the facts too, until the app sends the same `clientRefundId` again with a new command: that starts the record afresh and drops them. So the app never uses the id of a released refund again.
      - **A pending record without a marker** holds its order too: the first answer was lost, or a read of the store stays unknown. Check again may settle it. When it doesn't, a manager can release it in the same way, so the app offers the release for such a record as well.
      - **For stores.** Answer a resend of a parked command from the parked command, before any other check. Set the mark when the refund is given up for good.
      - **No version bump.** `released` is a new optional field on `CommandResult`; older tills ignore it. A server that reads its stored results back with an older `@tallyui/core` loses the mark, and the till then keeps the record parked.
      - **Limits.**
        - An older till still drops the record on any `rejected` answer. This version can't bring back a record that was dropped before.
        - A manager who releases a refund that the provider did pay, or that is later finished in the store admin, makes a second payout possible. The dialog and the audit record are the only guard.
        - A refund the provider paid but the store refuses to record can't be settled as paid on the till (#3172). It holds its order there, and it is in no figure of the till.
        - The new `clientRefundId` after a release gives up one check. A store that refuses an id it has already applied (ADR-080 amendment 3) would catch a refund that was released by mistake if the id stayed the same. With a new id only its checks of quantity and amount are left, and a partial refund can pass those.
        - The hold is per till. Another till can start a refund of the same order.
  - The fingerprint is sha256 of canonical JSON of
    `{ type, version, payload }`, excluding `attempt`, `deviceId` and the
    envelope's `createdAt`.
  - The region is the one whose currency matches `payload.currency` and
    which contains the stock location's country. If there is none, reject
    with `unsupported_currency`.
  - A transient mid-workflow failure is compensated, the ledger claim is
    released, and the server returns 5xx (retryable).
  - The outbox sends **at most 10 commands per request** (each order is
    about 6 Admin steps), well under `MAX_COMMANDS_PER_BATCH` = 50.

## ADR-040 Several tax rates per line; per-rate receipt breakdown

- **Date:** 2026-09-23 · **Status:** Accepted (programme lead), requested in
  the Front desk's review of PR #17 · **Source:** ADR-037; Medusa line
  items carry an array of `tax_lines`
- **Context:** A Medusa line item can carry several tax lines. A US sale,
  for example, may have state, county and city rates on the same line. VAT
  receipts must show tax per rate. ADR-037 rounds tax once per order, while
  per-rate totals rounded separately need not add up to that figure.
- **Decision:**
  1. **Stacked, not compound.** A POS line carries an array of tax lines
     `{ code?, ratePpm, taxMicros }`. Each is applied to the same net base
     and the results are added. Tax on tax (compound) is not supported;
     Medusa does not compute it either. `LineItem.taxMicros` is the sum of
     the line's tax lines. For the MVP the tax context supplies one rate,
     so the array has one entry, but the data model is ready for many.
  2. **The order tax is rounded once** (ADR-037). It is what the customer
     pays, and Medusa accepts it.
  3. **The receipt's per-rate breakdown always adds up to the charged tax.**
     Group the exact micros by `(code, ratePpm)`, floor each group to minor
     units, and give the leftover units to the largest remainders (ties to
     the higher rate). A naive per-group rounding can be off by up to
     (groups − 1) units against the charged tax. For example, three groups
     at 0.95, 0.35 and 0.25 minor units round naively to [1, 0, 0] = 1,
     against a charged tax of 2. The receipt shows [1, 1, 0].
- **Consequences and open point:** some fiscal regimes prescribe rounding
  VAT *per rate* on the document, rather than once, and some prescribe
  per-line rounding. The fiscal-compliance work that WCPOS is doing (NF525,
  VeriFactu) will decide per jurisdiction. If a regime needs per-rate
  rounding, the order tax becomes Σ of the rounded per-rate amounts. That
  can differ from Medusa's cent-rounded total by up to (rates − 1) units,
  so ADR-037's ≤ 1 unit guard would then allow `rates − 1`. That change
  needs a new ADR.

## ADR-041 Lockstep versions for all published @tallyui packages

- **Date:** 2026-09-23 · **Status:** Accepted (Front desk, 2026-09-23) ·
  **Source:** publish-readiness PR (MVP T9/T10)
- **Context:** Package versions had drifted apart (1.0.0 / 0.2.0 / 0.1.0),
  and the packages depend on each other tightly (components → core,
  primitives, theme; pos → core). Consumers of a young library shouldn't
  have to work out which versions go together.
- **Decision:** changesets `fixed: [["@tallyui/*"]]`. Every published
  package releases at one shared version. The first release after this
  takes every package to 2.0.0 together, because majors are pending in
  components and the connectors. The private apps (demo, web, mock-api) are
  not published.
- **Consequences:** a breaking change in any package bumps the major of all
  of them. The Release workflow stays disabled until Paul supplies npm
  rights; then it is enabled deliberately, after the majors are cut.

## ADR-042 Publish to npm by trusted publishing (OIDC), with no token

- **Date:** 2026-09-23 · **Status:** Accepted (Paul, 2026-09-23) ·
  **Source:** release-trusted-publishing PR
- **Context:** Paul decided that the @tallyui packages publish from GitHub
  Actions through npm trusted publishing. The repo has no `NPM_TOKEN`
  secret and never will. npm needs npm CLI 11.5.1 or later (or a client that
  does the same OIDC exchange), `id-token: write`, a GitHub-hosted runner,
  and a trusted publisher on each package that names the org, repo and
  workflow file. Under OIDC, a public package from a public repo gets
  provenance automatically, and the registry then rejects a publish whose
  `repository.url` is missing or does not match the repo.
- **Options considered:**
  1. Keep `changeset publish` and pnpm's own publish. `changeset publish`
     runs `pnpm publish` per package in a pnpm workspace. pnpm 11 does the
     OIDC exchange and sets provenance itself, the way npm does. pnpm 11.1.1
     (pinned by ADR-011) fails with a 404 when `actions/setup-node` has
     written `_authToken=${NODE_AUTH_TOKEN}` with no token set; 11.1.3 fixed
     that ([pnpm#11513](https://github.com/pnpm/pnpm/issues/11513)).
  2. Have changesets call `npm publish --provenance`. Plain `npm publish`
     ships `workspace:*` ranges verbatim (components, database and pos use
     them), so this needs `pnpm pack` first, then `npm publish <tarball>`
     with npm 11.5.1+ installed. That means a custom publish script which
     also re-does changesets' "already published?" check and git tags.
- **Decision:** option 1, as the simpler route. Changes:
  - `packageManager` moves from pnpm 11.1.1 to 11.27.0 (it installs the
    current lockfile unchanged). The rest of ADR-011 stands. Do not take
    11.27.1: it changed signal handling in `pnpm exec`, which leaves the
    Playwright web server (`pnpm --filter @tallyui/demo exec expo start`)
    orphaned at teardown. `e2e-web` then hangs until it is cancelled.
    Measured 2026-09-23: 11.27.1 hung past 300 s, while 11.27.0 and 11.1.1
    passed 9/9 in about 40 s.
  - `release.yml` loses `NPM_TOKEN` and setup-node's `registry-url` (which
    only exists to write a token `.npmrc`). It keeps `id-token: write`, its
    filename, `changesets/action@v1` (v1 writes no `.npmrc` when there is
    no `NPM_TOKEN`) and `pnpm changeset publish`. It uses no GitHub
    environment. Each package's trusted publisher is: org `TallyUI`,
    repo `tallyui`, workflow `release.yml`, environment blank.
  - Every publishable manifest declares
    `repository: git+https://github.com/TallyUI/tallyui.git` with its
    `directory`.
- **Consequences:** No publish credential exists to leak or rotate. npm
  can only set a trusted publisher on a package that already exists, so a
  package that has never been published needs one bootstrap publish by
  hand (`@tallyui/primitives` on 2026-09-23). Provenance comes from pnpm's
  automatic detection. If detection fails, pnpm only warns and still
  publishes without provenance, so check the first release with
  `npm view @tallyui/core --json` (look for `dist.attestations`). Renaming
  `release.yml` breaks publishing until every package's trusted publisher
  is updated. ADR-041's "npm rights" now means trusted publishers, not a
  token.

## ADR-043 A worker opens the version PR; the Release workflow only publishes

- **Date:** 2026-09-23 · **Status:** Accepted (Front desk, 2026-09-23) ·
  **Source:** release-publish-only PR, [RELEASING.md](RELEASING.md)
- **Context:** GitHub's enterprise policy on the TallyUI org forbids
  GitHub Actions from creating or approving pull requests, and the setting
  cannot be changed through the API. `changesets/action` opens its
  "version packages" PR from Actions whenever changesets are pending, so
  under this policy every push to `main` carrying a changeset would fail.
  The release would then never reach its publish step.
- **Decision:** Versioning moves out of Actions. A worker on the agent
  host runs `pnpm changeset version` on a branch and opens the result as an
  ordinary PR, which is reviewed and merged like any other. The procedure
  is in [RELEASING.md](RELEASING.md). `release.yml` gains a `pending` job
  that counts `.changeset/*.md` files (not `README.md`). The `release`
  job runs only when that count is 0, and then only publishes:
  `changesets/action@v1` with `publish: pnpm changeset publish` pushes tags
  and creates GitHub releases, but it never enters version mode.
  `pull-requests: write` is dropped. The filename `release.yml`,
  `id-token: write` and the absence of a GitHub environment are kept, so
  the npm trusted publishers from ADR-042 stay valid.
- **Options not taken:** `changesets/action/publish@v2`, a publish-only
  sub-action, needs Changesets v3; the repo is on `@changesets/cli` 2.29.
  Calling `changeset publish` directly, without the action, would mean
  writing our own tag pushing and GitHub releases.
- **Consequences:** Releasing takes one extra human-reviewed PR, which
  also puts the changelog in front of a reviewer. If a changeset lands on
  `main` after the version branch is cut and before it merges, the merge
  leaves a pending changeset and publishing is skipped. The worker
  procedure rebases and re-versions to avoid this. `changeset publish` is
  idempotent, so the next version PR would publish anything that was
  missed.

## ADR-044 How RxDB Premium is installed (implements ADR-031)

- **Date:** 2026-09-24 · **Status:** Accepted (Front desk, 2026-09-24) ·
  **Source:** rxdb-premium install PR, [CONTRIBUTING.md](CONTRIBUTING.md)
- **Context:** ADR-031 chose RxDB Premium. `rxdb-premium` is a public npm
  package whose postinstall downloads an installer from
  `premium.rxdb.info`. That installer decrypts the plugins with a licence
  token, which it looks for in the `RXDB_PREMIUM` environment variable, then
  in `accessTokens` in any parent `package.json`, then in any parent
  `.env`. With no token it throws, so the install fails. It also prints the
  token to stdout.
- **Decision:**
  - `rxdb-premium` is pinned at `16.21.1`, the version `rxdb` is on. It
    goes in the `devDependencies` of `@tallyui/storage-sqlite`, the package
    the storage swap will change. No published package depends on it
    or re-exports it. ADR-031's 17.4.0 (WCPOS's pin) waits for a separate
    rxdb 16 → 17 upgrade.
  - `allowBuilds` runs `rxdb-premium`'s script and denies the scripts it
    drags in: `core-js` (banner only), `eccrypto` and `secp256k1` (native
    builds with pure-JS fallbacks; the installer works on the fallback).
  - The token is supplied only as the `RXDB_PREMIUM` environment variable.
    In CI, every `pnpm install` step gets it from the repository secret
    `RXDB_PREMIUM`. Locally, see CONTRIBUTING.md. This replaces ADR-031's
    CI note about writing `accessTokens` into `package.json`, so the token
    never touches a tracked file.
  - `sideEffectsCache` stays at pnpm's default (Front desk, 2026-09-24).
- **Consequences:**
  - A full workspace install needs the token. Dependabot PRs need it as a
    Dependabot secret. Fork PRs get no secrets, so their CI install fails.
  - Vercel deploys only the docs site, and this machine cannot reach the
    Vercel account to add a token there. So `vercel.json` installs and
    builds only `@tallyui/web` and its workspace dependencies:
    `pnpm install --frozen-lockfile --filter "@tallyui/web..."` and
    `pnpm --filter "@tallyui/web..." build`. `rxdb` and `rxdb-premium` are
    not in that set. Measured 2026-09-24 in a clean clone with no token:
    the install succeeds without `rxdb-premium`, and the build scopes 2 of
    15 projects (theme, web) and writes `apps/web/.next`. If `apps/web`
    ever depends on a package that pulls in premium, Vercel's install
    breaks again.
  - The installer prints the token. GitHub masks secrets in Actions logs,
    and Vercel never runs the installer.
  - pnpm's side-effects cache keeps the decrypted plugin files in the pnpm
    store (checked on the agent host: the store index records them for
    `rxdb-premium@16.21.1`). That is acceptable on the agent host. In CI,
    `actions/setup-node`'s `cache: pnpm` saves that store to the Actions
    cache. Revisit this if the repo starts running untrusted fork
    workflows.

## ADR-045 `@tallyui/storage-sqlite` wraps RxDB Premium SQLite; premium is a peer

- **Date:** 2026-09-24 · **Status:** Accepted (Front desk brief, 2026-09-24);
  amends ADR-031 and ADR-044 · **Source:** storage-sqlite premium PR
- **Context:** ADR-031 moved TallyUI to RxDB Premium's SQLite storage and
  said `@tallyui/storage-sqlite` would be retired. The package's own engine
  (a mango-to-SQL translator and storage instance, about 1,200 lines) was
  not atomic and had only ever run against a regex mock of SQLite (ADR-004).
  Premium's `getRxStorageSQLite({ sqliteBasics })` needs an `SQLiteBasics`
  adapter for the SQLite library in use.
- **Decision:**
  - The package is kept as a thin adapter instead of retired. Its public API
    is unchanged: `getRxStorageSQLite(database)` still takes a synchronous
    SQLite handle (the expo-sqlite `execSync`/`getAllSync`/`runSync` shape)
    and now returns premium's SQLite storage, driven through an
    `SQLiteBasics` built around that handle. The hand-written engine and
    its mock are deleted.
  - `rxdb-premium` is a **peer dependency** (exact `16.21.1`, because
    premium checks that its version equals `rxdb`'s) and stays a
    devDependency for this repo's tests. It is not a dependency, is not
    re-exported, and is not bundled: tsup marks `rxdb-premium` and its
    subpaths external, so `dist` only contains the import. Why a peer: RxDB
    Premium is licensed per project and its install needs a licence token,
    so the app that uses the storage installs it under its own licence. A
    hard dependency would make every install of the MIT package fail
    without a token. This amends ADR-044's "no published package depends on
    it" to "no published package has it as a dependency".
  - One SQLite handle serves exactly one RxDB database. Premium names its
    tables by collection, not by database, so the adapter rejects a second
    database name on the same handle rather than mixing their tables. The
    app owns the handle: closing the RxDB database does not close it.
  - Tests run on real SQLite: Node's built-in `node:sqlite`, adapted to the
    same synchronous shape. They run whenever `rxdb-premium` is installed,
    which is always in CI because the CI install has the token. Without
    premium they are skipped with a message, except under `CI`, where they
    fail.
- **Consequences:**
  - Apps using `@tallyui/storage-sqlite` must install `rxdb-premium@16.21.1`
    themselves, with an RxDB Premium licence.
  - The adapter uses the synchronous expo-sqlite API, which blocks the JS
    thread for each statement. Premium also ships an async expo adapter
    (`getSQLiteBasicsExpoSQLiteAsync`); moving to it would change the public
    API and is left for when an app measures a need.
  - Web SQLite-wasm and the rxdb 16 → 17 upgrade (ADR-031's 17.4.0 pin)
    are still separate jobs.
- **Amendment (2026-09-29, RxDB 17 upgrade; amends ADR-044 too):**
  - `rxdb` and `rxdb-premium` are now pinned at 17.5.0 (ADR-031's
    amendment), in the peer and the devDependencies. Apps install
    `rxdb-premium@17.5.0`.
  - RxDB 17 caps a process at 13 open collections unless the premium flag
    is set, and premium's storages don't set it. So `getRxStorageSQLite`,
    `getRxStorageSQLiteWasm` and the web worker (its own JS context) each
    call `setPremiumFlag()` before any collection exists. RxDB caches the
    first check.
  - The root `vitest.config.ts` sets the flag for every test through
    `packages/storage-sqlite/vitest.premium-flag.ts`, a setup file in the
    package whose devDependency already resolves `rxdb-premium`. The root
    `package.json` does not list `rxdb-premium`: a root devDependency pulls
    premium's postinstall into every filtered install, and Vercel's
    `pnpm install --frozen-lockfile --filter "@tallyui/web..."` then fails
    without the token (reproduced 2026-09-29), which ADR-044 forbids.
  - Stored data carries over. A file-backed SQLite database written by rxdb
    and premium 16.21.1 opens under 17.5.0 with all 500 probe documents
    deep-equal, including nested fields. Index and sort queries return the
    right results, and a v0 → v1 schema migration keeps all 501 with no
    duplicate (probe, 2026-09-29). The 17.0 notes need a storage migration
    only for OPFS, filesystem-node and IndexedDB with attachments, none of
    which TallyUI uses.

## ADR-046 Vendure baseline: 3.7, Admin API only, a seeded Postgres dev store

- **Date:** 2026-09-24 · **Status:** Accepted (Front desk, 2026-09-24) ·
  **Source:** [vendure/DISCOVERY.md](vendure/DISCOVERY.md) §1–2
- **Context:** Vendure's npm `latest` is 3.7.3 (released 2026-09-01), and
  3.8.0 is due 2026-09-30. Two features the POS relies on arrived in 3.6.0
  (2026-03-31): API keys (PR #3815) and `OrderLevelTaxCalculationStrategy`.
  The Shop API caps lists at 100, hides stock numbers and is built around
  one customer's session. The Admin API allows `take` ≤ 1,000 and is
  permissioned per channel. `@vendure/create`'s sample data has only 54
  products and 88 variants.
- **Decision:**
  - TallyUI targets Vendure **3.7.x**, and the plugin declares
    `compatibility: '^3.6.0'`.
  - The connector and plugin use the **Admin API only**.
  - The dev store (`vendure-dev`) is a `@vendure/create` 3.7.3 project on
    Postgres 17, with its own 2,000-product seed.
  - Where it runs is decided separately, in ADR-058 (V-D6): this Mac
    mini, bound to 127.0.0.1.
  - Its source lives in `vendurepos/app` `dev/vendure-store` (ADR-014).
  - The plugin is MIT, which Vendure's plugin exception allows
    (`license/plugin-exception.txt`: a separately distributed plugin may
    use "terms of your choice").
- **Consequences:**
  - A 3.5 store is not supported.
  - Re-read DISCOVERY §2 when 3.8 ships.
  - The e2e and the demo use Postgres, not SQLite. Search, locking and
    unique-index behaviour differ between the two, and merchants run
    Postgres or MySQL in production.

## ADR-047 Vendure `order.create` recipe: one transaction in a plugin

- **Date:** 2026-09-24 · **Status:** Accepted as the design (Front desk,
  2026-09-24). Spike S1 in [vendure/PLAN.md](vendure/PLAN.md) must prove it
  on vendure-dev before VP3
  · **Source:** DISCOVERY §2.3–2.4, Vendure 3.7.3 source
- **Context:** The Admin API can't carry an offline POS sale as it stands:
  - `AddItemToDraftOrderInput` is `{productVariantId, quantity}`, so there
    is no as-sold price;
  - `addManualPaymentToOrder` takes no amount and always pays
    `totalWithTax − covered` (`order.service.js:1327-1349`);
  - `orderPlacedAt` is hard-set to `new Date()`
    (`default-order-process.js:266-269`);
  - no mutation is idempotent;
  - `ArrangingPayment` requires a customer, a shipping line and saleable
    stock (`default-order-process.js:187-212`). Switching those checks off
    with `configureDefaultOrderProcess` is global and would change the
    merchant's web checkout.

  Medusa needed six Admin calls, compensation, resume logic and an
  advisory lock (ADR-036; the medusapos workflow is about 600 lines). A
  Vendure plugin can call the services directly inside one
  `TransactionalConnection` transaction.
- **Decision:** `POST /tally/v1/commands` (ADR-038, unchanged) is a Nest
  controller in the plugin. Each `order.create` runs in **one transaction**:
  1. Validate the payload (`invalid_payload`, before the claim). Then claim
     the command, with ADR-039's fingerprint:
     - Run `SET LOCAL lock_timeout = '5s'`, then
       `INSERT … ON CONFLICT (id) DO NOTHING RETURNING id`.
     - A plain insert is not enough. On Postgres a unique violation aborts
       the whole transaction, and `lock_timeout` defaults to 0 (wait
       forever). Vendure's transaction wrapper retries only deadlocks
       (`transaction-wrapper.js:104-107`).
     - **A concurrent duplicate waits on the first transaction.**
       - If the first transaction commits, the insert returns no row. The
         stored result is then visible under READ COMMITTED and is
         returned as `duplicate`, or as `idempotency_mismatch` if the
         fingerprint differs.
       - If the first transaction rolls back, the insert wins and this
         command runs.
       - If the 5 s timeout fires, the transaction rolls back and the
         client gets `409 in_progress`.
     - A replay after commit is a plain read.
     - MySQL/MariaDB need the equivalent (`INSERT IGNORE` with
       `innodb_lock_wait_timeout`). The MVP tests Postgres only.
  2. Create the draft order in the request's channel (`vendure-token`).
     Set the Order custom field `tallyClientOrderId` (with `unique: true`,
     which backs up the ledger) and `tallySaleAt` = `payload.createdAt`.
  3. Add each line with the **readonly** OrderLine custom field
     `tallyUnitPrice`. The plugin's `OrderItemPriceCalculationStrategy`
     returns it as `{price, priceIncludesTax: payload.pricesIncludeTax}`,
     and delegates to the previously configured strategy for every other
     order. The field must be readonly, or a Shop API customer could set
     their own price.
  4. Set the customer.
     - With an email, look the customer up. If there is one, attach it
       unchanged. `setCustomerForDraftOrder`'s path would refuse a
       registered customer's email (`EmailAddressConflictError`) or
       overwrite their name.
     - With an email and no existing customer, create a guest with
       `createOrUpdate`. Never use `createCustomer`, which makes a login
       User and publishes a registration event.
     - With no email, use the configured placeholder, `walk-in@pos.invalid`
       by default (ADR-039).
  5. Set the in-store shipping method. It costs zero, and its eligibility
     checker accepts only orders that have a `tallyClientOrderId`, so the
     web shop never offers it.
  6. If saleable stock is short, top up by the shortfall and record an
     `insufficient_stock` warning. Then transition to `ArrangingPayment`.
  7. Add the rounding surcharge, if any (ADR-048). Then add one payment
     through the plugin's `tally-pos` `PaymentMethodHandler`: the amount is
     the POS total, it is created Settled, and the method and reference go
     in its metadata. Vendure moves the order to `PaymentSettled` and
     allocates the stock.
  8. Add a manual fulfilment for every line. That records the SALE
     movement, so on-hand stock drops. Take back any top-up from step 6.
     Store the result in the ledger, then commit.

  A thrown error rolls everything back, including the ledger claim, and
  the controller returns `503`, which the client retries. The plugin never
  changes the order process, the tax strategy or the checks of the
  merchant's other orders.
- **Consequences:**
  - No compensation or resume code, which is the main saving against
    Medusa.
  - The merchant runs one migration for the custom fields and the ledger.
  - The plugin creates a `tally-pos` PaymentMethod and an in-store
    ShippingMethod per channel if they are missing.
  - The same `tally-pos` handler supports split tender later, because it
    takes amounts.
  - EventBus events (`OrderPlacedEvent` and so on) still fire after
    commit, so email and other plugins behave as for any order.
    `no_notification` has no Vendure equivalent: stores whose EmailPlugin
    mails on `OrderPlacedEvent` will email the placeholder address, which
    `.invalid` makes undeliverable.
  - **Unverified until S1:** that `OrderService` accepts a readonly custom
    field from inside the plugin, and that one transaction covers draft,
    payment and fulfilment. PLAN §4 has the fallbacks.

## ADR-048 Tax parity on Vendure: a rounding surcharge, never a config change

- **Date:** 2026-09-24 · **Status:** Accepted (Front desk, 2026-09-24);
  to be checked in spike S1 · **Source:** DISCOVERY
  §2.4.1; ADR-037, ADR-040
- **Evidence (Vendure 3.7.3 source):**
  - `DefaultMoneyStrategy.round` is `Math.round(value × quantity)`, and
    `taxPayableOn` is an unrounded float.
  - `DefaultOrderTaxCalculationStrategy` sums each line's rounded
    `proratedLinePriceWithTax`, so each line is rounded once.
  - `OrderLevelTaxCalculationStrategy` (added in 3.6.0) rounds
    `taxPayableOn(netBase, rate)` once per `(description, rate)` group.
  - The strategy is a store-wide `taxOptions` setting, so it also governs
    the web shop.
  - `addManualPaymentToOrder` cannot pay less than Vendure's total
    (ADR-047).
- **What differs from the POS:**
  - With the default strategy and tax-exclusive prices, an *n*-line order
    can differ from the POS's round-once total (ADR-037) by up to about
    ⌈*n*/2⌉ minor units.
  - With tax-exclusive prices and `OrderLevelTaxCalculationStrategy`, a
    single-rate order matches exactly: for positive amounts, `Math.round`
    equals half away from zero.
  - With tax-inclusive prices and the default strategy, the order total is
    the sum of integer gross lines, so the totals match. Only the tax split
    can differ.
  - With tax-inclusive prices and `OrderLevelTaxCalculationStrategy`, the
    totals **do not** match. It rounds each line's net price before adding
    tax. At 25%, two lines at gross 998 give 1,995 against a POS total of
    1,996 (order-line.entity.js:193-196). The gap is up to about ⌈*n*/2⌉.
  - So for single-rate orders, each pricing mode has exactly one strategy
    that matches.
- **Decision:**
  - The POS total stays authoritative (ADR-037). If Vendure's
    `totalWithTax` differs from `totalMinor`, the plugin adds **one
    Surcharge** for the difference, which may be negative. Its description
    is "POS rounding", its SKU is `TALLY-ROUNDING`, and it has **no tax
    lines** (the `addSurchargeToOrder` default). The plugin then records
    the payment at exactly `totalMinor`.
  - The result carries the existing `total_mismatch` warning, with
    `expectedMinor` and the pre-surcharge `serverMinor`, so the POS still
    shows it.
  - The plugin **never changes the merchant's tax strategy.** The
    quick-start recommends one, depending on the channel:
    - tax-exclusive channels: `OrderLevelTaxCalculationStrategy`;
    - tax-inclusive channels: the default strategy.
  - **Guard for the e2e (job VA7):** vendure-dev's e2e seed is
    tax-exclusive and runs the order-level strategy, so the surcharge is 0
    on every single-rate order. A unit test covers the other three
    combinations with |surcharge| ≤ the number of lines.
- **Consequences:**
  - The order total in Vendure equals the tendered amount to the minor
    unit. That is stricter than Medusa's ≤ 1 unit (ADR-037).
  - Both strategies skip lines that have no tax lines, so the surcharge
    adds no row to `taxSummary`.
  - The same surcharge mechanism can later carry cash rounding (for
    example 5-cent rounding in Australia or Switzerland) without a new
    contract.
  - A surcharge far above the guard means the POS and Vendure disagree
    about rates. The warning makes that visible, and the order is still
    recorded (ADR-038: the ledger records facts).
- **Amendment (2026-09-29, spike S1; Front desk ruling):** the Vendure
  plugin's warnings, as spike S1 emits them. Both are additive under
  ADR-039's warning rule (no `version` bump): a new code, and a new
  *optional* field that a till which doesn't know it never reads. Neither
  ever rejects a sale.
  - `total_mismatch` gains an optional `bridgeMinor`. It is present if and
    only if the plugin added the `TALLY-ROUNDING` surcharge, and the warning
    is emitted only then. `bridgeMinor = expectedMinor − serverMinor`,
    signed, in minor units, where `expectedMinor` is the till's
    `totalMinor` and `serverMinor` is Vendure's `totalWithTax` **before**
    the surcharge.
  - A new code, `tax_rate_mismatch`:
    `{ code: 'tax_rate_mismatch'; ratePpm; expectedMinor; serverMinor }`,
    for `order.create` version 3 only. It is emitted **once per rate**
    whose |`expectedMinor` − `serverMinor`| exceeds the tolerance
    T = ⌈(lines + surcharges) / 2⌉ minor units, and never carries several
    rates. `expectedMinor` is the till's `taxByRate[].taxMinor` for that
    rate, and `serverMinor` is that rate's tax in Vendure's `taxSummary`.
  - **The till's Needs attention (Front desk, 2026-11-26):** a `total_mismatch`
    whose |`bridgeMinor`| ≤ T is a till notice only, and the sale is not
    listed under Needs attention for it; above T it is listed, as is every
    `tax_rate_mismatch`. The till counts T from the stored order's rows of
    lines, fees and shipping. A bridge is one whole-order figure while the
    plugin's T is per rate, so the till applies a single T to the whole
    order, the stricter reading, and never multiplies it by the number of
    rates.

    **Discounts as taxed rows (Front desk, 2026-11-26, vendurepos probe):** on
    Vendure each discounted line becomes its own taxed `TALLY-DISCOUNT`
    surcharge. Vendure's default strategy rounds once per taxed row (each
    line and each discount surcharge), at most ½ each, while the till rounds
    each rate's tax once. With n taxed rows at one rate the row errors sum to
    at most n / 2, so when the store and the till break halves the same way
    |store − till| ≤ ⌊n / 2⌋ for that rate, and over the whole order
    ⌊a / 2⌋ + ⌊b / 2⌋ ≤ ⌊(a + b) / 2⌋ keeps it within ⌈rows / 2⌉. The probe
    reached that bound at 1 to 6 discounted lines, on tax-exclusive lines of
    quantity 1 with one rate each. Tax-inclusive channels, quantity above 1,
    and fee and shipping rows were not probed, and a row taxed at two rates
    is outside this bound. A connector that declares `discountsAreTaxedRows`
    (connector-vendure's) therefore counts T = ⌈(lines + fees + shipping +
    discounted lines) / 2⌉. A discounted line is one the `order.create`
    payload sends with `discountMinor` > 0, counted from the stored order as
    a version 4+ payload nets it. The vendurepos plugin counts the same rows
    from the payload (vendurepos/app#532). Without the flag, T is the count
    above, unchanged. The flag is static: on a Vendure channel set to the
    order-level strategy, where the honest difference is 0 or 1, the larger
    T can leave unlisted a bridge the count above would list, and the ruling
    accepts that.
  - Across spike S1's 12 tax cases (2 strategies × 2 pricing modes, with
    discounts, mixed rates and a negative tie), the largest per-rate
    difference was 1 and the largest bridge was 1.
  - **The till ignores warning codes it does not know** (TallyUI #207).
    `knownWarnings()` in `@tallyui/core` is the till's single reader of
    stored warnings: it keeps only known codes with well-formed fields, and
    `needsAttention` and the orders list read through it. Stored results
    keep every warning exactly as the server sent it, so a newer till can
    still show a warning an older one skipped. Before #207, the orders
    list rendered any code other than `insufficient_stock` as a store
    total.

## ADR-049 Vendure connector conventions

- **Date:** 2026-09-24 · **Status:** Accepted (Front desk, 2026-09-24);
  implemented by TV1–TV4 · **Source:** DISCOVERY §2.1,
  §2.5, §3; ADR-015
- **Context:** The current connector has four defects: no `sort`; offset
  paging under a moving `updatedAt.after` bound; a bare `customFields`
  selection that fails once a variant custom field exists
  (`graphql-custom-fields.js:85` vs `:92`); and a mock on `/shop-api`.
  Vendure's `IDOperators` have no `gt`, so a `(updatedAt, id)` keyset is
  impossible through the API. `stockOnHand` is deprecated in favour of
  `stockLevels`.
- **Decision:**
  - **Checkpoint:** Medusa's pattern (ADR-015).
    - Each pass reads `filter: {updatedAt: {after: since − 1 ms}}` (an
      inclusive bound, because `after` is strict), with `sort: {id: ASC}`,
      offset pages of 100, and a `pass_max`.
    - Default `AutoIncrementIdStrategy` ids sort by creation, so a row
      created mid-pass lands at the end.
    - Out-of-order commits and a UUID id strategy remain MVP limits,
      removed by the TSP pull (ADR-050).
  - **Barcode:** a connector option names the `ProductVariant` custom
    field, `barcode` by default. The query selects
    `customFields { <that field> }`, never `customFields` bare.
  - **Stock:** `stockLevels` for the configured stock location, falling
    back to the sum over all locations.
  - **Auth:** credential kinds `bearer` (from the `login` mutation, read
    from the `vendure-auth-token` response header) and `api-key` (the
    `vendure-api-key` header). An optional channel token is sent as
    `vendure-token`.
  - **Documents:** products with nested variants, as today. A document
    carries only fields the schema declares, as in Medusa's `toDocument`.
- **Consequences:** The mock API needs an `/admin-api` handler. A
  cookie-only store must add `bearer` to `tokenMethod`. The quick-start
  says so, and the plugin warns at start-up.
- **Amendment (2026-09-24, #45 and #48 reviews):** the checkpoint in both
  connectors is now pass-based and proven inside RxDB's real
  `replicateRxCollection` loop:
  - a pass ends on the list total;
  - the next pass's lower bound is a high-water mark read at the pass
    start;
  - an unchanged mark returns an empty page and ends the loop;
  - an empty page, or a shrinking total mid-pass, restarts the pass from
    zero;
  - pass state is cleared at completion, because RxDB merges checkpoints
    (`stackCheckpoints`).

  **Known gap, not fixed:** if a row that was already read is deleted and
  a new row enters the window in the same pass, the total is unchanged. The
  shrink check then misses it, and one row can be skipped until the next
  change to it or the reconcile pass (ADR-060). This is rare and recorded
  here deliberately.

- **Store settings (TV4a, 2026-09-24).** `storeSettings` reads the
  channel's currency and `pricesIncludeTax`, and the default tax
  zone's enabled, non-customer-group rates, keyed by tax category
  id, in integer ppm, rounded once.
  - The `default` rate is the `isDefault` category's, or, when none
    is flagged, the first category `taxCategories` lists. That is
    Vendure's own choice for a new variant
    (`product-variant.service.js:875`, 3.7.3).
  - When that category has no rate in the zone, the default is 0, as
    Vendure charges.
  - vendure-dev flags no default, so it gets Standard, 25%.

- **Sale prices come from Vendure's order, not the catalogue
  (2026-09-25, Front desk).** Core Vendure has no catalogue sale price:
  a promotion applies to an order, through its conditions and actions,
  at checkout.
  - **The catalogue shows Vendure's list price:** `priceWithTax` or
    `price`, per the channel's `pricesIncludeTax` (TV4a).
  - **Promotions are applied where Vendure applies them, in the order.**
    The POS prices a sale through Vendure's active-order calculation at
    checkout. **It never reimplements promotions client-side**, because
    their conditions (customer groups, minimum amounts, coupon codes,
    date windows) would drift from the store's.
  - **Catalogue "sale" badges are out of scope for Vendure** until a
    plugin exposes promotion previews. So `getPrices` returns only a
    `base` price, and `getSalePrice` and `isOnSale` stay empty.
  - **Unlike Medusa**, whose store API resolves sale price lists into a
    per-variant `calculated_price` (ADR-060 amendment 8, D2b), Vendure
    has no catalogue-level equivalent. That's why the two connectors
    differ here.
  - **Multi-channel choice** (which channel's token a till uses) waits
    for the Vendure POS app. Today the channel is the `channel_token`
    credential.

## ADR-050 The Vendure change feed is a journal written in the transaction

- **Date:** 2026-09-24 · **Status:** Accepted as the post-MVP design for
  M6 proper (Front desk, 2026-09-24) · **Source:** DISCOVERY §2.6, §4, §5;
  ADR-023
- **Context:**
  - Vendure soft-deletes products, variants and customers, and every list
    hides them. `deletedAt` is not in the schema.
  - Removing a product from a channel leaves no trace in the API.
  - There are no core webhooks and no GraphQL subscriptions (#2369 is open
    but backlogged).
  - The EventBus publishes after commit, in-process, with no replay. A
    crash between commit and a handler loses the event, and the worker
    process never sees the server's events.
- **Decision:** The Vendure plugin's TSP `pull` reads a journal table that
  a **TypeORM entity subscriber** writes in the same transaction as the
  change. It covers Product, ProductVariant, ProductVariantPrice,
  StockLevel, Customer and channel membership.
  - Each row is a pointer, `{seq, type, id, channelId, deleted}`, as in
    WCPOS.
  - It is read below a high-water mark by `@tallyui/sync-server`.
  - Removal from a channel is a tombstone in that channel's scope.
  - EventBus events are used only as SSE wake-up hints.
- **Consequences:**
  - The conformance suite's guarantees (no missed or resurrected rows
    under out-of-order commits, ties and deletes) hold on Vendure for the
    same reason they hold on the reference server.
  - Raw SQL imports bypass subscribers; nightly `ids` reconciliation
    catches those.
  - Separate `prices` and `stock` collections follow directly from the
    journal types.

## ADR-051 The "small backend" KPI is reported in lines and bytes

- **Date:** 2026-09-24 · **Status:** Accepted (Front desk, 2026-09-24) ·
  **Source:** DISCOVERY §6
- **Evidence:**
  - Medusa plugin: 988 non-test lines (medusapos/app `e06f477`,
    `packages/medusa-plugin`, excluding `jest.config.js`).
  - Medusa connector: 667. Together they are 1,655, so M6's "≤ 50%" is
    about **828 lines**.
  - The Vendure connector is 578 lines today, including 154 of deprecated
    `sync`.
  - My estimate for Vendure plugin + connector at the MVP is 1,050–1,350
    lines, roughly 65–80% of Medusa's. The plugin adds checkout
    configuration Medusa did not need: a price strategy, a payment
    handler, a shipping checker and custom fields.
  - medusapos code averages 55–60 characters per line, so line counts
    reward dense code.
- **Decision:**
  - The target stays at 50%.
  - It is judged like-for-like at the end of M6 proper, when both
    backends carry sign-in, store settings and the TSP pull.
  - It is measured on non-test source, in both lines and bytes, at the end
    of each Vendure milestone, and recorded in DECISIONS.md.
  - A miss is reported, not squeezed: specs never ask Codex to compress
    code to meet it.
- **Consequences:** If the MVP lands above 50%, the report says which part
  (for example checkout configuration) is Vendure-specific, and whether
  the excess belongs in `@tallyui/sync-server`.

## ADR-052 Neutral POS app pieces move from medusapos/app into TallyUI

- **Date:** 2026-09-24 · **Status:** Accepted (Front desk, 2026-09-24);
  implemented by TV5–TV7 · **Source:** medusapos/app
  origin/main `e06f477`, `apps/expo`; ADR-014
- **Evidence:** `apps/expo` has 1,165 lines of `.ts`/`.tsx` source outside
  tests and type stubs.
  - **About 560 are platform-neutral and move:** `use-sale` (79),
    `catalogue` (71), `receipt` (41), `cart` (35), `tender` (29),
    `sync-status` (20), `print-style` (14), `order-store` (54),
    `use-outbox` (61), `outbox-context` (20), `product-cache` (46),
    `register` (18), `orders` (32), `lib/cart` (22) and `lib/catalogue`
    (21).
  - **About 350 are Medusa-specific:** `session` (111), `store-settings`
    (108), `session-context` (63) and `login` (64).
  - `use-replicated-products` (106) is mixed. It contains the bearer
    workaround from medusapos #16.
  - The `index` screen (121), `_layout` and `config` (29) are app wiring
    and stay in each app.
- **Decision:**
  - Before the Vendure app is built, the neutral pieces move into
    `@tallyui/pos` (sale state, order store, outbox wiring, device id) and
    `@tallyui/components` (catalogue, cart, tender, receipt, sync status,
    orders / needs attention).
  - Sign-in and store settings become optional connector capabilities in
    core (TV3, TV4), each implemented per connector.
  - The Vendure app consumes all of these. medusapos/app switches to them
    in its own job, when convenient.
  - If the move slips, the fallback is copying the files into
    `vendurepos/app` and recording the duplication.
- **Progress:**
  - TV5 done: `useSale`, `lib/cart` and `lib/catalogue` lifted from
    medusapos/app `a1b981d` into `packages/pos/src/sale/`. Adaptations:
    `useSale` takes an optional `session?: { id, sessions }`; when set,
    `complete()` stamps the finalized order with `stampSession` before
    `onSaleCompleted` (#126). Since registers c1a, a closed or missing
    session no longer sets `error`: the sale goes on to `onSaleCompleted`
    and the receipt with `lateSessionId` (ADR-032, late sale). Without
    `session`, behaviour is unchanged. `DISCOUNTS_UNSUPPORTED` keeps finalize's literal message,
    with a test pinning the two together, since `finalize.ts` doesn't
    export it as a constant. Follow-up: medusapos/app adopts
    `@tallyui/pos`'s `useSale`/`lib/cart`/`lib/catalogue` and deletes its
    own copies, in its own job.
  - TV6a done: `Cart`, `CartBar`, `Tender`, `DiscountForm`, `DiscountChips`,
    `parseDiscount` and `discountLabel` lifted from medusapos/app
    `388495b1cdb9ef36d1af88b0e82d1171a2465ff0` into
    `packages/components/src/sale/`. Adaptations: `Cart` takes an optional
    `taxLabel?: (ratePpm: number) => string` (default
    `` `Tax ${ratePpm / 10000}%` ``), since VAT isn't universal — medusapos
    passes its own `VAT ${rate}%`; `dataSet={{ print: 'hide' }}` stays, as
    the print-style hook TV6b lifts; everything else (English strings,
    layout classes) is unchanged. `@tallyui/components` gains a runtime
    `@tallyui/pos` dependency, for types and `buildReceiptData` only
    (ADR-064). The catalogue, receipt, print style and sync status are
    TV6b.
  - TV6b done: `Catalogue`, `Receipt`, `injectPrintStyle`, `SyncStatus`
    lifted from medusapos/app `563b03c4` into
    `packages/components/src/sale/`; `lib/catalogue`'s test (TV5 lifted
    the source without it) ported into `pos/src/sale/catalogue.test.ts`.
    Adaptations: `Catalogue` takes `hour12?: boolean` (app-supplied)
    instead of reading `expo-localization`; `Receipt` takes `store: {
    name, address? }` instead of Medusa's `StoreSettings`, `topInset?:
    number` (default 0) instead of `StripHeightContext`, `formatDate?`
    (default `Intl.DateTimeFormat`) instead of an app util, and
    `taxLabel?`, defaulting like TV6a's `Cart`, instead of hard-coded
    `VAT` — keeping the `incl. ` prefix rule; `print-style.ts` drops its
    `declare module 'react-native'` block (TV6a's `uniwind-env.d.ts`
    already augments `dataSet`). `searchProducts`, `catalogueEntries`,
    `findEntryByCode`, `variantPriceLabel` join `COMPONENTS_POS_ALLOWLIST`.
  - TV7 done: the neutral outbox core lifted from medusapos/app
    `563b03c4`: `getDeviceId` (from `register`), `needsAttention` (from
    `order-store`) and `useOrderOutbox` (from `use-outbox`) into
    `packages/pos/src/`, and `OrdersList` (from the `orders` screen) into
    `packages/components/src/sale/`. Adaptations: `getDeviceId` takes the
    storage key (medusapos passes `'medusapos.register_id'`);
    `useOrderOutbox` takes `storeKey` (medusapos: the base URL), `open`,
    `transport`, `deviceId`, `onBusy` and `onOpenError` in place of the
    app's session, `openOrderStore`, `authHeaders`, `markBusy` and
    `reportStorageStartFailure`, and calls `onOpenError` for every opening
    error (medusapos filters with `isStorageWorkerFailure`); `OrdersList`
    takes `orders`, `onRetry` (the outbox's `requeue`), `formatDate?`
    (default `Intl.DateTimeFormat`, keeping an unparseable value as is) and
    `footer?` (medusapos: the feedback link). `needsAttention` joins
    `COMPONENTS_POS_ALLOWLIST`. The router, session, storage selection,
    Dexie carry-over, `product-cache` and `live-tab` stay in the app.
    SQLite/Dexie storage selection and the storage watchdog are
    platform-neutral, and the Vendure app will need them. They're deferred
    until the Vendure app is their second consumer, so the abstraction is
    cut from two real cases rather than one.
  - **complete() is idempotent for one tender (2026-09-25).** Once
    `useSale.complete()` has built the order for a tender attempt, that
    order is the sale (the Front desk). Its `id` and `commandId` are
    minted once, and every retry hands the same order to
    `onSaleCompleted`, with no new stamp and no second late-sale fact.
    Until it saves, `saving` is true and the sale is locked. A second
    call while one is in flight (a double tap) shares the first call's
    promise, and a call on the receipt does nothing. `newSale()`
    abandons it; abandoning clears the screen, never the record, so an
    order a failed save already stored stays in the outbox.
    `useOrderOutbox.record` treats an order already stored (RxDB's
    `CONFLICT`) as stored and still flushes. Since 2026-09-27 it matches on
    the `id` and the money-bearing content (`sameSale`), not the
    `commandId`: requiring the `commandId` stuck the tender on Retry after a
    rejected order was requeued (medusapos #79). Other content throws
    `OrderContentMismatchError`.
    - **Continue once stored (the Front desk, 2026-09-27).** After a failed
      save, `useSale` asks `isStored` (medusapos: the outbox's). Only once
      this order `id` is confirmed stored with the same content does `Tender`
      render Continue (`continueSale()`), leaving the order pending in the
      outbox and never handing it to `onSaleCompleted` again. Until then
      Retry is the only way out: `newSale()` is refused. A refusal during a
      save still in flight asks `isStored` afresh, so a hung save whose order
      is stored can still Continue; its later throw is only logged. A hung
      save — one whose order is built and whose save neither resolves nor
      throws — re-asks `isStored` by itself too, every 5 s while it stays
      unconfirmed, so `Tender` can still offer Continue with no user action
      (medusapos, the Front desk, 2026-09-28: its tender has no New sale
      control while saving, so it never triggered the refused-`newSale()`
      check). The refused-`newSale()` check stays for apps that have one.
      `SALE_SAVING` is exported alongside the `sale` and `outbox` loggers.
      A `newSale()` call before the
      order is even built — still finalizing or stamping — is refused too,
      unconditionally: there's nothing yet to ask `isStored` about, so
      abandoning is possible only once the order is confirmed stored
      (Continue), or from the receipt (the Front desk, 2026-09-27; #149
      review). This replaces the generation-mismatch hand-over that abandoned
      such an attempt in the background; `handOverAbandoned` is gone with it.
    - **Known gap (2026-09-27):** the pending completion lives only in
      memory. A page reload during the save loses it (same as before #145)
      and builds a new order on retry. Persisting the built order before
      capture is a design for the order.create v3 / registers c2 work.
- **Consequences:**
  - The second app costs about half the first.
  - A third backend (WooCommerce, or Shopify if it is unparked) gets the
    same screens.
  - TallyUI takes on UI that was app-local, so it must stay neutral: no
    `'$'`, no Medusa field names, currency only from the trait context.
- **Amendment (2026-10-06, Catalogue views, the Front desk):** the shared
  catalogue for 3.5.0 (table view, view toggle, persisted view state,
  categories, display options) extends this ADR's `Catalogue` rather than
  adding a second catalogue component.
  - The UI pieces are separate exports from `@tallyui/components`:
    `ProductTable`, `ViewToggle`, `CategoryNav` and later `DisplayOptions`.
    An app can use them without `Catalogue`.
  - The pure state lives in `@tallyui/pos`:
    - the sort (`sortProducts`, `productSortValue`);
    - the view-state reducer (`catalogueViewReducer`,
      `normalizeCatalogueViewState`, `resolveGridColumns`);
    - the filter (`searchProducts`);
    - the category helpers.

    pos holds no UI and never imports components, so the dependency still
    runs one way, components → pos. Each pos value components imports is
    named in `COMPONENTS_POS_ALLOWLIST` (`scripts/check-workspace-deps.mjs`).
  - Every new `Catalogue` prop is optional. With none of them, an app sees
    the Catalogue as before (grid, search, scan, variant chooser, stock
    as-of).
  - TallyUI stores nothing. The app does, through
    `loadViewState`/`saveViewState`, or by owning `viewState` and watching
    `onStateChange`.
  - An app with more products than it keeps in memory passes its own
    filtered and sorted `items`; `products` still drives scanning and the
    variant chooser.
- **Amendment 1 (front desk ruling, 2026-10-07): server order history in
  `OrdersList`.** vendurepos and medusapos both show the store's order
  history next to the till's own sales. TV7's `OrdersList` takes only the
  outbox's `PosOrder[]`. As vendurepos proposed, it gains platform-neutral
  history rows, so both apps use the same list.
  - **`history?: OrderHistoryRow[]`**, exported as a type from
    `@tallyui/components`:
    `{ id, clientOrderId?, reference, placedAt, totalMinor, currency,
    itemCount, stateLabel }`. The app maps its own store's orders into
    rows. TallyUI reads no platform field and adds no app-specific one.
  - **The outbox row wins while it exists.** A history row whose
    `clientOrderId` is the `id` of an order in `orders` is not shown. A row
    without `clientOrderId` is always shown. `clientOrderId` is the id the
    till sent as `order.create`'s `clientOrderId`, which is the `PosOrder`
    `id`.
  - **Recent merges the two lists, newest first.** Outbox orders sort by
    `createdAt` and history rows by `placedAt`. The sort is stable: at equal
    times an outbox order comes before a history row, and each list keeps
    its given order. A time that does not parse sorts after every time that
    does.
  - **Without history rows, Recent is exactly as before.** When `history`
    is absent, empty or wholly hidden by outbox orders, Recent shows
    `orders` in the given order, unsorted. Every outbox row, Needs
    attention, Retry and the empty text render byte for byte as before.
  - **A history row is read-only.** It shows
    `Order <reference> · <n> item(s)` and
    `<formatDate(placedAt)> · <total> · <stateLabel>`. `reference`,
    `itemCount` and `stateLabel` are shown as given. The row has no
    expanded detail, no Retry and no warnings, and it never appears under
    Needs attention: the outbox is the only source of what needs the
    cashier.
  - The empty text ("No sales yet") shows only when no outbox order and
    no shown history row are left.

## ADR-053 The Vendure MVP starts before the conformance gate (plan V-D1)

- **Date:** 2026-09-24 · **Status:** Accepted (Front desk, 2026-09-24);
  amends ADR-020's sequencing for the MVP only · **Source:**
  [vendure/PLAN.md](vendure/PLAN.md) §5 V-D1
- **Decision:**
  - The Vendure MVP starts once post-MVP backlog items 1–5 and 7
    ([programme plan §2.5](plans/2026-09-programme.md)) have merged:
    - 1: npm release;
    - 2: LICENSE in the tarballs, with an install smoke test;
    - 3: outbox leader election;
    - 4: surfacing 400 and 401 errors;
    - 5: the Medusa Bearer credential (merged in #35);
    - 7: the `uuidv7` in-millisecond counter.
  - ADR-020's gate, "the conformance suite is green on Medusa", stays in
    force for *M6 proper*.
- **Consequences:** The Vendure app inherits the shared outbox and
  publishing fixes, but not the TSP pull. Its MVP limits (no tombstones,
  stale prices until the next pass) match the Medusa MVP's.

## ADR-054 The vendurepos organisation, repository and npm scope (plan V-D2)

- **Date:** 2026-09-24 · **Status:** Proposed; **Needs Paul** (the Front
  desk is asking him). It would amend ADR-028's timing · **Source:**
  PLAN §5 V-D2
- **Proposal:** Create the `vendurepos` GitHub organisation, the
  `vendurepos/app` repository and the `@vendurepos` npm scope now, rather
  than when M6 starts. The repository mirrors medusapos/app and is public
  and MIT. The plugin is published as `@vendurepos/plugin` by trusted
  publishing (ADR-042's pattern).
- **Consequences if accepted:** Plan V0 can start. Until then, V0 and the
  plugin and app tracks are blocked. The TallyUI track (TV1–TV8) is not
  blocked.

## ADR-055 Demo backends run on the Coolify VPS under the demo rules (plan V-D3)

- **Date:** 2026-09-24 · **Status:** Accepted (Paul, 2026-09-24, via the
  Front desk). This replaces the plan's first V-D3 options, which proposed
  a separate VM and "never the Coolify VPS" · **Source:** Paul's
  no-new-server ruling; `~/agent/plans/medusapos-demo-backend.md`
- **Decision:**
  - **No separate server.** The Vendure MVP keeps option (a): testers
    bring their own Vendure, and the marketing demo is in-browser
    (ADR-027's pattern).
  - A Coolify-hosted demo backend is a planned follow-up, mirroring
    Medusa's under the same rules:
    - resources prefixed `vpdemo-`;
    - never the production image tags. `postgres:17-alpine`, `redis:7.2`,
      `mongo:7` and `mariadb:11` are excluded because a host cron attaches
      the production network aliases by image, so Vendure's database uses
      `postgres:16-alpine`;
    - no existing `coolify`-network alias and no WCPOS resource names;
    - memory and CPU limits;
    - a prebuilt image from GitHub Actions (GHCR), with no build on the
      VPS;
    - a nightly reset from a golden database.
  - **The Front desk executes every Coolify write,** one at a time, with
    the rollback in hand. Workers do not touch that server (see
    `~/Projects/CLAUDE.md`).
- **Consequences:**
  - The follow-up needs a Vendure `Dockerfile` and a GHCR workflow in
    `vendurepos/app`, both worker jobs. Coolify provisioning is the Front
    desk's job.
  - The host was already at a load of about 11 on 12 cores when the Medusa
    demo was planned, and Vendure runs two processes (server and worker).
    Check the load before adding it.

## ADR-056 Vercel project and domain for the Vendure POS (plan V-D4)

- **Date:** 2026-09-24 · **Status:** Accepted (Front desk, 2026-09-24) ·
  **Source:** PLAN §5 V-D4; read-only checks on this machine, 2026-09-24
- **Decision:** A Vercel project `vendurepos` on the WCPOS (Pro) team,
  deployed through the Git integration. `app.vendurepos.com` points at it
  by CNAME.
- **What this machine can do itself** (checked read-only; nothing was
  created):
  - `vercel whoami` returns `kilbot`, and `vercel teams ls` shows the
    `wcpos` team (Pro) next to the personal Hobby scope.
  - `vercel project ls --scope wcpos` lists `medusapos`
    (https://app.medusapos.com), which a worker created through this CLI
    login. So creating `vendurepos` in the same scope with the CLI is
    within reach.
  - Linking it to GitHub needs `vendurepos/app` to exist first (ADR-054),
    and the Vercel GitHub app must have access to that organisation.
  - Squarespace DNS has no API. The medusapos CNAME was added by Codex
    computer use with the keychain item `squarespace-domains`. The ledger
    records that it needed Paul's Google step-up sign-in, so expect one
    prompt to Paul.
  - `RXDB_PREMIUM` can be set in the project's environment with
    `vercel env add`, once ADR-057 allows Premium in that build.
- **Consequences:** Paul's part shrinks to the Google step-up during the
  DNS change and to ADR-054.

## ADR-057 RxDB Premium licence coverage for vendurepos (plan V-D5)

- **Date:** 2026-09-24 · **Status:** Proposed; **Needs Paul** (the Front
  desk is asking him) · **Source:** PLAN §5 V-D5; ADR-045
- **Question:** RxDB Premium is licensed per project. Does the licence
  cover medusapos and vendurepos as well as TallyUI?
- **Proposal:** Until Paul confirms, the Vendure web app runs on Dexie.
  Storage is injected, so switching is one change (ADR-031), and this does
  not block the MVP.

## ADR-058 Vendure dev and e2e stores on the Mac mini (plan V-D6)

- **Date:** 2026-09-24 · **Status:** Accepted (Front desk, 2026-09-24) ·
  **Source:** PLAN §5 V-D6; `~/Projects/CLAUDE.md` (test stores are
  placed by the Front desk with Paul)
- **Decision:**
  - vendure-dev (127.0.0.1:3000) and the e2e store (:3100, with its own
    database) run on this Mac mini, bound to 127.0.0.1, on Postgres 17
    from brew, like medusa-dev. Neither is exposed publicly.
  - Only one test suite runs at a time.
  - CI e2e runs on GitHub Actions with a Postgres service.
- **Consequences:** Plan job VA1 can start as soon as ADR-054 is accepted.

## ADR-059 The Vendure barcode custom field is opt-in (amends ADR-049)

- **Date:** 2026-09-24 · **Status:** Accepted (implemented in TV1, #45) ·
  **Source:** Vendure 3.7.3 `graphql-custom-fields.js:85` vs `:92`;
  DISCOVERY §2.1
- **Context:** ADR-049 said the barcode custom field would default to
  `barcode`. But the query can only name a field that exists:
  - on a store with no `ProductVariant` custom fields, `customFields` is a
    `JSON` scalar, and selecting `customFields { barcode }` fails GraphQL
    validation;
  - on a store with custom fields, selecting `customFields` bare fails.

  So no default works for every store.
- **Decision:**
  - `createVendureConnector({ barcodeField })` names the field. Without it,
    no custom fields are queried and `getBarcode` returns `undefined`.
  - The Vendure plugin (job VP1) adds the barcode custom field, and the
    Vendure app passes `barcodeField: 'barcode'`.
  - The rest of ADR-049 stands.
- **Consequences:** A store that keeps its barcode in a differently named
  field just passes that name. A store with no barcode field still syncs;
  scanning then matches on SKU only.

## ADR-060 Catalogue freshness: variant-level incremental pulls plus reconcile passes (Vendure and Medusa)

- **Date:** 2026-09-24 · **Status:** Accepted (Front desk, 2026-09-24), with
  eight amendments, which are folded into the decision below · **Source:**
  probes and measurements on the local
  Vendure 3.7.3 dev store (`~/Projects/vendure-dev`, UTC, 2,000 products and
  3,334 variants); Medusa 2.21 source and schema (read-only)
- **Context.** Both connectors pull products incrementally by the product's
  own `updated_at`. That misses most of what a POS needs to stay fresh:
  - **Vendure, probed:**
    - A price edit and a stock edit on a variant bump
      `ProductVariant.updatedAt` but not `Product.updatedAt`. The product
      stayed at `06:23:37.108Z` while the variant moved to `06:57:39` and
      then `06:57:41`.
    - An order allocation at `PaymentSettled` moved `stockAllocated` from
      0 to 1, and **neither timestamp changed**.
  - **Medusa, from source:** `updateInventoryLevelsWorkflow` writes only
    inventory levels. Price sets live in the pricing module. Neither
    touches the product module's `updated_at`.
  - So after the first pass, price and stock changes never arrive through
    the product feed. Stock changes from orders are invisible even to a
    variant-level feed on Vendure, and prices and stock are invisible on
    Medusa.
- **Other findings behind this ADR:**
  - **Vendure filter skew.** Vendure's `updatedAt` columns are `timestamp
    without time zone` in server-local time, but its list filters compare
    them against ISO UTC strings.
    - At UTC+2, `after(<newest updatedAt>)` returned all 2,000 rows.
    - West of UTC, it would silently miss the latest changes.
    - A consistent store needs both the Node process (`TZ=UTC`) and the
      database session (`TimeZone=UTC`) in UTC. With the process alone,
      `now()` defaults are stored in local wall time and read back as UTC,
      2 hours ahead.
    - Medusa's columns are `timestamptz` (checked in medusa-dev's schema),
      so it is immune.
    - #45 guards against the skew: it throws on a negative offset, warns
      on a positive one, and offers `updatedAtSkewMs`. An upstream issue is
      drafted in `docs/vendure/upstream-issue-updatedat-timezone.md` for
      Paul.
  - **Microsecond timestamps.** Postgres stores microseconds, and the API
    returns milliseconds, so `after(mark)` returns the mark's own row.
    Probes and bounds must allow ±1 ms.
  - **Why live tests exist.** The live test against the dev store found
    that RxDB had rejected **every** Vendure batch
    (`createdAt: must NOT have additional properties`), so the connector had
    never stored a product. Fake-server tests hid it. Every connector gets
    an env-gated live test against its dev store (Vendure in #45; Medusa is
    backlog item 27).
- **Measurements** (Vendure dev store; median of 3 runs; local machine
  shared with other workers):

  | Request | Median | Requests | Transfer |
  |---|---|---|---|
  | Full product pass, 100 per page (products with variants, stock, barcode) | 8.2–10.1 s | 20 | 1.7 MB |
  | Full product pass, 1,000 per page | 10.8–11.0 s | 2 | 1.7 MB |
  | High-water check (1 product, `updatedAt DESC`) | 8 ms in a quiet run; one 2.3 s outlier under load | 1 | < 1 KB |
  | Variant incremental, idle | 4 ms | 1 | < 1 KB |
  | Variant incremental, 10 variants changed | 23 ms | 1 | 2 KB |
  | Stock reconcile pass (all variants: `id` + `stockLevels`) | 3.7–3.8 s | 4 | 292 KB |
  | Id reconcile pass (all products: `id`) | 0.9 s | 2 | 26 KB |

  The live test replicated all 2,000 products in about 10.5 s. Medusa's
  equivalents still need measuring on medusa-dev, by a worker with its
  admin credentials.
- **Decision:**
  1. **The target is the plugin journal (ADR-050).** When it lands, it
     replaces the incremental feeds. The reconcile passes below **stay after
     it lands, as the backstop**. Everything else here is TallyUI-side and
     is the interim design until then.
  2. **A stock reconcile pass for both connectors:**
     - It reads only ids and stock: Vendure `productVariants { id
       stockLevels }` at 1,000 per page; Medusa inventory levels.
     - It patches a local document only when its stock differs.
     - **Cadence is a connector option, defaulting to 5 minutes**, run
       after first paint, one pass at a time, with a request cap per tick
       (the WCPOS politeness rules). At 3,334 variants that is 4 requests
       and 292 KB every 5 minutes.
     - **There is also an on-demand trigger, `reconcileStock()`** (amendment
       1). The app calls it on foreground and resume, and after a sale is
       refused for stock.
  3. **A Vendure variant feed.** A second incremental pull over
     `productVariants`, with the same pass and high-water design (sort by
     id, filter `updatedAt`, a total, and the unchanged-mark early return).
     For each changed variant, its parent product is re-fetched, batched by
     id, so documents keep today's product-with-variants shape. This covers
     price and variant edits for 4–23 ms per poll. The product feed stays
     for product-level fields.
     - **It runs inside the product replication, not beside it**
       (amendment 5, from the #58 review). Two pull replications on one
       collection interfere in two ways:
       - **Skipped pulls.** Each sees the other's writes as local writes,
         and skips a pulled version until its own no-op upstream catches
         up. Measured: 0 lost in 60 single-document probes, 0 lost in
         5,000 bulk documents, and one loss on CI.
       - **Stale re-puts.** Both write whole product documents with no
         ordering. A variant-feed fetch made before a product-feed rename
         can land after it and put the old name back, and neither
         checkpoint ever revisits it. The reviewer reproduced this with a
         gated test.
       - **The fix.** `combinePullAdapters` (`@tallyui/core`) runs the
         product pass and then the variant pass, **strictly in sequence
         within one handler call**, and keeps the latest fetch per id. The
         collection has one replication. This is the rule for every
         connector: **one replication per collection, with every feed
         going through the combiner.**
     - **A carrier document keeps the cursor moving.** Suppose a call's
       variant pages map to no live parents. It would return an empty page,
       and RxDB discards an empty page's checkpoint, so the cursor would
       stick mid-pass. Instead, such a call re-delivers one live product so
       the checkpoint persists.
     - **The first sync costs roughly double, once.** With no checkpoint,
       the variant pass re-delivers every product that has variants. The
       reviewer measured 12.2 s + 13.5 s at 2,000 products. This is
       accepted, because it heals changes missed before the feed existed.
       On upgrade, there is no re-download through the product feed: its
       old checkpoint carries over (`legacyKey`) and it resumes with one
       mark read. Only the variant pass runs in full.
  4. **An id reconcile pass** at app start and nightly: ids only (0.9 s at
     2,000 products). It also covers the same-millisecond high-water gap
     and ADR-049's known gap.
     - **It tombstones local documents only after a complete, successful
       pass** (amendment 2). A pass that fails or is cut short deletes
       nothing.
     - **It covers variant ids too, on both platforms** (amendment 6).
       Deleting a variant never touches its parent's timestamp:
       - on Vendure, the variant just disappears from `productVariants`;
       - on Medusa, `deleteProductVariantsWorkflow` soft-deletes the
         variant and its inventory items and leaves the product's
         `updated_at` alone. This was confirmed by an executed probe on
         medusapos's disposable e2e store.

       So a deleted variant stays sellable locally. On Medusa it gets
       worse: the stock reconcile removes the item's overlay row, so the
       overlay falls back to the replicated product's old stock.
     - **Corrections reach the collection only through the pull.**
       - After a complete pass, the id reconcile queues every local product
         that is missing on the server, or that lists a vanished variant.
       - A reconcile feed, the **last** key in the combined adapter,
         re-fetches the queued products fresh:
         - a product that still exists arrives as it is now, with its
           deleted variants gone;
         - a product that no longer exists arrives as a tombstone built
           from the local document, which keeps required fields valid.
       - Because the reconcile feed runs last, its fetch is the freshest in
         the call and wins duplicates. Nothing ever writes locally into
         the replicated collection.
       - It runs once shortly after start (a device that was off overnight
         needs a pass on wake), then nightly.
     - **Medusa's incremental filter was being ignored** (amendment 7, from
       the medusapos probe; reproduced read-only on medusa-dev). Medusa
       2.21 honours only the operator form `updated_at[$gte]`. With a 2099
       mark, `updated_at[gte]` returned all 2,005 products, and
       `updated_at[$gte]` returned 0.
       - So every Medusa pass that ran at all was a full catalogue read.
         That also hid the deleted-variant bug, which appears as soon as
         the filter works.
       - Job C2 fixes the filter and adds the id reconcile together. Every
         incremental filter is proven live with a future-dated mark,
         because fake servers honour whatever they are sent.
  5. **Medusa prices:** price-set changes need a price reconcile pass at a
     slower default cadence, or a variant-price feed if Medusa's
     variant-price routes support an `updated_at` filter. This is decided
     after measuring on medusa-dev.
     - **Measured** (amendment 8, read-only on medusa-dev, 2026-09-24):
       - `GET /admin/product-variants` lists all 5,655 variants with their
         prices.
       - A full price pass takes **6 requests** at 1,000 per page and
         **2.7 MB**, or about 1.9 MB when only `id`, `prices.amount` and
         `prices.currency_code` are selected. It took about 3–10 s on a
         loaded machine.
       - Sale prices live in price lists: 1,386 prices, one request,
         57 KB.
       - `updated_at[$gte]` on the variant route is honoured (a
         future-dated mark returns 0).
       - `prices.updated_at[$gte]` is rejected with 400.
     - **Probed** on medusapos's disposable e2e store (Medusa 2.21.0, the
       medusapos script `variant-price-edit.sh`):
       - **a price-only edit bumps the variant's `updated_at` and not the
         product's**, through both the admin dashboard's batch route
         (`POST /admin/products/:id/variants/batch`) and the single-variant
         route (`POST /admin/products/:id/variants/:variant_id`);
       - the variant went from 17:40:25.954 to 28.872, then to 31.272;
       - the product stayed at 17:40:25.802.
     - **Decision (front desk):**
       - **A Medusa variant feed catches price edits incrementally.** It
         works like Vendure's: pass-based on the variant's `updated_at`,
         re-fetching parent products as a sub-adapter of the combined pull,
         with the carrier.
       - A price-list check covers sale prices every 30 minutes.
       - A full variant-price pass with the trimmed fields runs nightly as
         the backstop.
       - All of them deliver through the pull, never as local writes, and
         their cadences are options.
       - **Replicated Medusa documents carry no sale prices today**
         (measured read-only on medusa-dev, 2026-09-24).
         - Scanning 1,161 variants fetched with the replication's fields
           found no price with a `price_list_id` or `price_set_id`, and no
           `calculated_price`. The sale prices exist only under
           `/admin/price-lists`, keyed by `price_set_id`.
         - **Decision (front desk):** the replication will fetch with a
           pricing context from the store settings (TV4), so Medusa itself
           fills in `calculated_price`, and the traits read it. A POS that
           re-implemented price-list rules, dates and customer groups would
           drift from the store.
         - The 30-minute price-list check then re-delivers products whose
           sale prices changed (job D2b, after TV4).
         - The nightly base-price pass (D2a) comes first.
         - D2b: prices come from the store API with the pricing context.
           The enrichment runs on every document build, `null` means not
           sellable, and the 30-minute calculated-price check covers edits
           that bump no timestamp.
           - **Measured** (one full calculated-price pass on medusa-dev,
             read-only, 2026-09-24, from
             `pricing/calculated.live.test.ts`): 20 requests, 2.5 s and
             4.2 MB over 2,005 products.
             - It compared 1,951 products and queued 0.
             - `unreported` was 54, exactly medusa-dev's 54 draft
               products.
             - Priced documents show a sale on 242 products (684
               variants).
             - D2a's nightly base-price pass still finds no drift.
     - **Vendure gets the same nightly base-price backstop
       (`reconcile.prices`).** Its concrete drift is a tax-rate change,
       which moves `priceWithTax` with no `updatedAt` bump.
  6. **Vendure servers run in UTC**, both the process and the database
     session, or set `updatedAtSkewMs`. The Vendure quick-start says so.
- **Job order**, decided by value to the shipping product (amendment 3).
  Each job is one Codex spec, with a real-loop or live test as its proof:
  - **A.** The shared reconcile runner, with the stock reconcile for
    **both** connectors in one job. It includes measuring Medusa inventory
    levels on medusa-dev (127.0.0.1:9000).
  - **B.** The Vendure variant feed.
  - **C.** The id reconcile, covering products and variants. It is split
    into two jobs: **C1**, the neutral contract, the runner and the
    reconcile feed, plus Vendure; and **C2**, Medusa, together with the
    `updated_at[$gte]` filter fix.
  - **D.** The Medusa price reconcile, after measurement.

  TV3 (sign-in) follows these jobs.
- **Until job A lands, neither POS (medusapos or vendurepos) treats
  replicated stock as live.** The connectors' stock is only as fresh as the
  last product-level change.
- **Amendment 9. Connector schema bumps are drop-and-resync, by rule
  (2026-09-25, backlog 44).** A connector schema describes a server-owned,
  pull-replicated collection.
  - A version bump drops its documents: `createTallyDatabase` supplies
    `v => null` strategies.
  - It also resets the checkpoint: `startReplication`'s identifier gains
    `-v<version>` above version 0. With #97's seed, the catalogue then
    downloads once.
  - **Why not an identity transform:**
    - Under a fresh replication identifier, every migrated document
      looks locally changed to the downstream. That is exactly the
      skip-the-next-pull failure the no-local-writes rule exists to
      prevent.
    - It would also keep documents the server deleted in the meantime.
  - **An upgrade arrives over the network** (a web bundle or a store
    update). So the till was online moments before, and it resyncs in
    about 17 s on medusa-dev.
  - **A consumer that wants an offline-safe upgrade must ship the bump
    while online.**
  - Local-only collections (`stock_levels`, `pos_orders`) are never part
    of this rule.
- **Amendment 10. Refresh stock when a cashier opens a product
  (2026-12-22).** The stock runner's `refreshStock(productIds)` calls the
  adapter's optional `fetchForProducts`. Medusa and Vendure implement it.
  - **For each row, the read that started later wins.** A refresh can
    run alongside a full pass or another refresh. Stamp each page and
    refresh when requested so a slow reply cannot undo a newer count.
  - A refresh never removes rows or updates `last-pass`. Reading selected
    products says nothing about the rest of the catalogue.

## ADR-061 TallyUI databases are single-instance; web storage is RxDB Premium SQLite-wasm

- **Date:** 2026-09-24 · **Status:** Accepted (Paul's ruling, via the
  Front desk); amends ADR-024 and ADR-031 · **Source:** WCPOS v1.11.0 web
  storage. WCPOS moves browser storage from the retired OPFS engine to
  SQLite-wasm (`opfs-sahpool`, WAL mode, one live tab). Sources:
  - monorepo#2146, the owner ruling closed on 2026-09-21: "web multi-tab
    ends at 2.0, as a consequence of the engine" and "one live tab, one
    dedicated worker, reload as the recovery";
  - its parent, monorepo#2137;
  - the WCPOS roadmap, `docs/research/2026-09-17-filesystem-storage-durability.md`
    §11–18;
  - monorepo PR #2190 on `next`: `adapters/default/README.md`,
    `storage-engines.ts` and `multi-instance-ruling.test.ts`;
  - in this repo, the programme plan §1.3 and `docs/vendure/DISCOVERY.md`
    ("One tab on web").
- **Context:**
  - ADR-024 assumed `multiInstance: true` with leader election, so that
    several tabs of one POS could share a database. #42 built that for the
    outbox: an RxDB-elected leader sends, and followers forward `flush()`
    through a local document.
  - On SQLite-wasm with `opfs-sahpool`, a second tab cannot open the
    storage at all, so WCPOS v1.11.0 runs one tab and has no multi-instance.
    WCPOS's earlier multi-tab write plane (wiki
    `architecture/client/web-write-leader.md`, 2026-09-22) belongs to the
    OPFS engine that v1.11.0 retires.
  - Two multi-instance defects were found on 2026-09-24:
    - RxDB 16.21.1 closes the shared BroadcastChannel before its
      leader-election `die()` posts, so every `db.close()` leaves an
      unhandled rejection;
    - follower `flush()` forwards race on their local document.

    Fixing them, and the leader-only reconcile runners planned as backlog
    item 34, would have been work for a topology WCPOS is leaving.
- **Decision:**
  1. **TallyUI databases are single-instance.** `createTallyDatabase` keeps
     `multiInstance: false` as its default, and `multiInstance: true` is
     **unsupported**: no fixes, tests or features target it.
  2. **Exactly one live tab per store; a second tab never opens storage.**
     This is how WCPOS works, where it is "forced by the engine, not
     chosen": opfs-sahpool takes exclusive OPFS access handles for the
     whole origin. Paul chose single tab over the alternatives:
     - multi-tab by routing, "the most failure-prone machinery";
     - premium IndexedDB, which measured 220–750 ms against SQLite's
       1.2–6.2 ms.

     Recovery from a dead or hung storage worker is a reload.
  3. **Web storage targets RxDB Premium SQLite, like native** (ADR-031):
     - `@sqlite.org/sqlite-wasm` on opfs-sahpool;
     - WAL, with `locking_mode` exclusive;
     - one dedicated worker owned by the live tab, through premium's
       `getRxStorageWorker` in mode `'one'`.

     `multiInstance: false` changes together with the engine, and a test
     pins the pair, as in WCPOS. The switch from today's Dexie web storage
     is a **cold resync under a new database name**, not a data migration.
  4. **Taking over from another tab** follows WCPOS:
     - A new tab asks the live tab, over a BroadcastChannel, to hand over.
     - The live tab closes its storage, stops its worker, releases the
       lock, and parks on a "POS is open in another tab" screen.
     - The live tab may delay the hand-over only while a payment or a
       storage write is in flight, and only up to a limit.
     - With no answer within a few seconds, the new tab tells the user to
       close the other one.
  5. **#42's leader-election code stays, inert, until the engine lands.**
     It lives in `packages/pos/src/outbox/order-outbox.ts`
     (`database.multiInstance` branches, and the `tally-outbox-flush`
     forwarding). With a single-instance database, `isLeader()` is always
     true, so it does nothing. After the SQLite-wasm engine lands, one PR
     removes it, together with the `multiInstance` option.

     Done in this PR.
  6. **Job order, one small spec each:**
     1. Take-over and the parked tab in TallyUI, independent of the engine:
        - a Web Lock per store;
        - the BroadcastChannel hand-over with a timeout;
        - the parked "POS is open in another tab" component;
        - deferral while a sale or a write is in flight;
        - Reload as recovery.

        Apps get this before the engine.
     2. The premium SQLite-wasm opfs-sahpool worker storage as the web
        storage, gated on the licence key (ADR-031), with WCPOS's
        storage-call deadline and worker error handling. Today's Dexie
        stays until this job lands.
     3. Removing #42's multi-instance machinery and the `multiInstance`
        option.
  7. **Cancelled:**
     - backlog item 34 (leader-only runners and follower forwarding of the
       id reconcile);
     - the multi-instance close and follower-flush fixes (their work was
       discarded, never merged);
     - the RxDB upstream issue draft
       (`docs/rxdb/upstream-issue-leader-election-close-order.md`), which is
       kept as a record, marked "not pursued", and will not be posted.
- **Consequences:**
  - The reconcile runners (ADR-060) need no leadership gating: the one tab
    runs them.
  - Every tab-coordination question goes away. For example, "which tab
    sends the outbox" and "which tab replicates" both have the same answer:
    the one tab.
  - The cost: a cashier cannot open the POS in two tabs at once. The guard
    must say so plainly.
- **Amendment 1 (2026-09-24, Front desk): the park order is close, then
  terminate.** Found while switching the Medusa POS to the new engine.
  - **The earlier order was wrong.** `live-tab.mdx` told apps to
    terminate the storage worker and then close the databases.
    - RxDB's remote `close()` sends `close` to the worker and waits for
      the reply, and it frees the database name only when the close
      finishes.
    - So with the worker terminated first, every close hangs and the name
      stays taken. The next open fails with `DB8`.
  - **Decision:**
    1. `onPark` first stops the runners.
    2. It then awaits the close of every database with the worker still
       alive, bounded by a fixed limit: `PARK_CLOSE_LIMIT_MS`, 3 s. That
       fits the new tab's 13 s "blocked" deadline (`maxDeferMs` 10 s plus
       `ackTimeoutMs` 3 s) after the longest deferral.
    3. It then terminates the worker, which releases the opfs-sahpool
       access handles.
       - `storage.terminate()` (storage-sqlite) replaces a raw
         `worker.terminate()`: in mode `'one'`, rxdb's storage-remote caches the channel
         by `workerInput`, so a raw terminate left the next open hanging.
    4. On timeout it terminates anyway, treats storage as stalled, and
       prompts a reload.
  - **One storage for all stores.** An app creates one
    `getRxStorageSQLiteWasm` storage, in mode `'one'` with one worker
    holding the exclusive pool, and opens every store's database on it. A
    second storage would start a second worker, which cannot open the pool.

## ADR-062 Discounts are pre-tax, allocated per line, and carried in `order.create` version 2

- **Date:** 2026-09-25 · **Status:** Accepted (the Front desk); amends
  ADR-038 under its change rule (a new ADR and a `version` bump) · **Source:**
  backlog item 11 (programme plan §2.5)
- **Context:** the order builder applied line discounts before tax, but
  took order discounts off the total **after** tax. They were never
  allocated to the lines, so they did not reduce the tax. VAT and sales tax
  are due on the amount actually paid, so **the after-tax order discount
  was a bug**. At 20% exclusive, a €100.00 line with 10% off the order paid
  €110.00; it now pays €108.00 (€90.00 plus €18.00 tax).
- **Decision:**
  1. **The basis is pre-tax.** A line discount reduces that line's base. An
     order discount is allocated across the lines, and each line's tax is
     then computed in its own mode (D2c) on its discounted base.
  2. **Every amount is in the line's own mode**: the shelf (gross) amount
     for an inclusive line, the pre-tax (net) amount for an exclusive one.
     A line's **pre-order-discount amount** is its `gross − line discounts`
     in that mode. In a mixed-mode order:
     - a percentage order discount applies to each line's own-mode amount,
       so an inclusive line's share reduces its gross and an exclusive
       line's share reduces its net;
     - a fixed order discount is allocated by the same amounts, and its
       cap is their sum;
     - the paid total is the sum of the lines' post-discount gross
       amounts (an exclusive line's net plus its tax, an inclusive line's
       total), with tax rounded once for the order (ADR-037);
     - the receipt's discount total is the sum of the own-mode amounts.
  3. **The order discount amount.** The base is the sum of the lines'
     pre-order-discount amounts. Several order discounts apply in order. A
     **percentage** discount is computed on the pre-order-discount base
     (additive, as in WCPOS `next` and WooCommerce's default):
     `roundHalfAway(base × pct / 100)`. A **fixed** discount is its integer
     minor value, computed against the base still remaining. Each discount
     is capped at what remains, so the total never exceeds the base.
     Sequential (compounding) discounting is a possible later option. The
     order discount is the sum of the (capped) discounts.
  4. **Allocation** (`allocateOrderDiscount` in `@tallyui/pos`, pure, for
     the plugins' reference): shares in proportion to each line's
     pre-order-discount amount, with largest-remainder rounding to the
     minor unit and ties to the earlier line. The shares sum exactly to the
     order discount, and no share exceeds its line's amount.
  5. **Lines carry their share.** `LineItem.orderDiscountMinor` is the
     share; `discountMinor` is the line discounts plus the share;
     `netMinor = gross − discountMinor` is the taxed base. The order totals
     sum the lines, with no after-tax subtraction. `order.discountMinor` is
     the sum of every discount, and `order.discounts[].amountMinor` keeps
     each order discount for display.
- **`order.create` version 2** (`@tallyui/core`):

```ts
interface CommandEnvelope<P> { /* … */ version: 1 | 2; /* … */ }
interface OrderCreateLine {
  /* …version 1 fields… */
  discountMinor?: number; // line + allocated order discount, own mode, minor units; only when > 0
}
interface OrderCreatePayload {
  /* …version 1 fields… */
  discountMinor?: number; // the order's total discount = Σ lines[].discountMinor; only when > 0
}
```

  - **The envelope's `version` is 2 only when a discount is present.** A
    discount-free payload stays **version 1 and byte-identical**, so every
    current order and every current plugin is unaffected.
  - **Server rule:** a line's charged base is
    `unitPriceMinor × quantity − discountMinor`, in the line's own mode
    (`taxInclusive ?? pricesIncludeTax`), taxed as ADR-038 and ADR-039
    describe. `subtotalMinor`, `taxMinor` and `totalMinor` are already
    after the discounts; ADR-037's ≤ 1 minor-unit guard and
    `total_mismatch` still apply.
  - **Medusa:** one line-item adjustment per discounted line on the draft
    order, carrying that line's `discountMinor` and the reason "POS
    discount"; never ad-hoc promotions. An order discount therefore
    appears in Medusa as the sum of its line adjustments.
    - **The Medusa convention (2026-09-25, the Front desk; plugin half in
      medusapos #62):** each adjustment has the description "POS
      discount" and **no `code`**. Medusa's
      `refreshDraftOrderAdjustmentsWorkflow` deletes any adjustment whose
      `code` is not an applied promotion, so a coded POS adjustment would
      vanish on the next draft-order refresh.
    - This is Medusa's convention, not part of the contract. Every other
      backend's plugin records its own equivalent here. For example, a
      Vendure plugin must say how its discount survives Vendure's own
      promotion recalculation.
  - `PosOrderLine.discountMinor` already existed and `finalize` copies it,
    so the `pos_orders` schema is unchanged (its line items do not forbid
    extra properties, and `discountMinor` was already declared).
- **Rollout, through the guard, as ADR-038 amendment 2 did (T1, M, T2):**
  1. this change: the builder computes pre-tax discounts and the client
     can send version 2, but **`finalize` still rejects any discount**
     ("finalize: discounts are not supported by the server yet
     (order.create v2)"), since an old plugin would reject a version-2
     payload or mis-apply it;
  2. the medusapos plugin honours version 2 with line adjustments;
  3. **amended 2026-09-25 (the Front desk):** the guard becomes a
     per-store capability check, below, instead of a global one, so an old
     plugin is handled for good rather than needing one more release to
     catch up.
  4. **2026-09-25 (the Front desk):** the Medusa plugin half (medusapos
     #62) is merged at `20442ab59279f91cc1df7756a2ce1959a58a90dd`. It
     serves `GET /tally/v1/info` with `contracts: { "order.create": [1,
     2] }`, applies one code-less "POS discount" adjustment per discounted
     line, and completes a 100%-discounted sale at a total of 0 without
     collecting a payment. It rejects a version-2 command with no
     `discountMinor` and a version-1 command that carries one; otherwise
     version 1 is byte-identical. The live contract on Medusa 2.21.0
     applied a mixed discounted order with no warnings, at a total of
     20.25 and tax of 4.05, equal to the client's figures. So on a store
     running it, a discounted TallyUI sale finalizes as version 2.
- **The capability check (amendment, 2026-09-25, the Front desk).** The
  plugin exposes `GET {baseUrl}/tally/v1/info`, with the same auth as
  `/tally/v1/commands` (the admin bearer), returning
  `{ "contracts": { "order.create": [1, 2] } }`: the key is exactly
  `"order.create"`, and the value is the supported integer versions. The
  connector reads it into `ServerCapabilities { orderCreate }`, the highest
  version the store accepts, with three outcomes:
  - a 2xx with a valid list gives its max; a 2xx with the field missing,
    empty or malformed, a body that isn't JSON, or a **404**, means an old
    or absent plugin and gives `{ orderCreate: 1 }`;
  - a network failure, a 5xx, or any other non-2xx that isn't a 404 or a
    401 is **unknown**, never version 1, and gives `undefined` — a till
    that's briefly offline must not start refusing discounts on a store
    that supports version 2;
  - a **401** means the credentials are rejected or expired, never version
    1, and throws `SignInError`.

  The same response carries the store's tax rounding (#287), a top-level
  `taxRounding` beside `contracts`: see "How a server advertises it" in
  `docs/contract/field-kinds.md`.

  In Medusa only `medusaAdminUserConnector` reads capabilities: the
  plugin's routes (`/tally/v1/commands` and `/tally/v1/info`) authenticate
  users only (bearer or session), so the secret-key `medusaConnector` can't
  post sales through the plugin and exposes no `capabilities()`. Finally, `finalize` throws
  "finalize: negative discount" for any negative discount, whatever the
  capability, since a negative amount would otherwise go out as version 1
  with no discount fields.

  `SyncContext.capabilities` carries the value the app is acting on, copied
  from `SignInResult.capabilities` at sign-in. `TallyConnector.capabilities?
  (context)` re-reads it for a session restored without signing in again,
  so a restored session isn't stuck blocking discounts until the cashier
  signs in again. `resolveCapabilities(fresh, stored)` in `@tallyui/core`
  is `fresh ?? stored`: a definitive fresh answer always wins, even a
  downgrade to 1; an unknown (`undefined`) read keeps the last known
  value, which the app persists with its stored session, the way it
  persists the store-settings choice. `finalize` rejects a discount only
  when `(capabilities?.orderCreate ?? 1) < 2` — `undefined` behaves as 1,
  which only happens when the value has never been read.

  **The Vendure plugin is born with version 2 and the endpoint**, so it
  never joins this rollout.
- **Consequences:**
  - Every order discount now lowers the tax. An existing test that asserted
    the after-tax total was changed to the pre-tax numbers.
  - Stacked percentage order discounts are additive: each is computed on
    the pre-order-discount base, not on what an earlier order discount
    leaves. Each is still capped at what remains, so the total never
    exceeds the base.
  - The receipt shows each line's discount (`discountMinor`, absent when
    0) and the order discounts as their own lines. Its lines still add up
    to the subtotal (exclusive) or the total (inclusive).
  - A negative discount (a negative percentage or a negative fixed value)
    is clamped to 0 in `computeDiscountAmount`, so a line or order discount
    can never raise a price. `finalize`'s guard rejects any non-zero
    discount, not only a positive one, as defence in depth.

## ADR-063 Display totals are separate from settlement totals

- **Date:** 2026-09-25 · **Status:** Accepted (the Front desk) · **Source:**
  the medusapos cart showed Subtotal 3.10 + VAT 0.78 − Discount 0.90 as a
  Total of 3.88, since `subtotalMinor` is already after the discounts.
- **Decision:** the **settlement figures** (`subtotalMinor`,
  `discountMinor`, `taxMinor`, `totalMinor`; each line in its own mode) go
  in `order.create`, unchanged. The **display figures**, `order.display`,
  are in the store's display mode and never sent to the server. A parked
  order's saved draft may carry it, and it's recomputed from the lines on
  resume, so it's never authoritative. They are the order's totals with no
  discounts, by the same arithmetic, plus the difference.
  **Exclusive display:** `subtotal − discount + tax = total`.
  **Inclusive display** (the subtotal is the shelf total):
  `subtotal − discount = total`, with the tax shown as "includes", not
  added. Both hold exactly.
- **Apps must not rebuild them:** `discountMinor` mixes inclusive lines'
  gross shares with exclusive lines' net shares, so it doesn't add up.
- **Follow-up:** the receipt adopts `display` in the next job: Subtotal,
  Includes discounts, Tax and Total come from `order.display`. The rest of
  backlog item 48 (one renderer, one envelope) stays where it is.
- **Receipt adoption (2026-09-25):** `ReceiptData.totals` now carries
  `order.display`'s figures, plus a new `taxInclusive` flag; the receipt's
  invariant is the same as `order.display`'s. Receipt lines and each line's
  own discount row are unchanged, in the line's own mode — showing them in
  the display mode for mixed carts is backlog 48.
- **Line figures (amendment, 2026-09-25):** `order.display` gains `lines`
  (each line before any discount, with its own discounts as sub-rows) and
  `orderDiscountMinor` (the order discounts as one row, not allocated). A
  line is **converted** when its own mode differs from the display mode;
  `convert(x)` takes a converted line's own-mode amount into the display
  mode **on its own**, at that line's rates: `x − round(tax in x)` or
  `x + round(tax on x)`, half away. Otherwise it's `x`.
  - Each sub-row is `convert(d.amountMinor)` (ADR-062's capped amount).
    The order row is `Σ convert(line.orderDiscountMinor)`, so it's 0 with
    no order discount. `display.discountMinor` is every sub-row plus the
    order row.
  - `display.subtotalMinor` is now `total − tax + discount` (exclusive) or
    `total + discount` (inclusive). A line in the display mode shows
    `quantity × unit price`, exactly. A converted line shows
    `convert(netMinor)` (what's left after its own discounts and its order
    share) plus its sub-rows and its converted share, so it never shows less
    than its own rows (#132 review: converting the gross on its own could
    show 6081 above rows of 6082).
  - The **residue**, subtotal − Σ line amounts, goes to the converted line
    with the **largest converted remaining** (ties to the earlier line). A
    negative residue takes a line down to its rows and share at most, then
    the next largest: six 2-cent inclusive lines at 27% can owe −3 with no
    line above 2. Putting it all on the last converted line showed a 1-cent
    line at −1 (#132 review).
  - **Invariants, exact by construction:** Σ line amounts = subtotal;
    Σ sub-rows + order row = discount; and the totals invariants above.
  - **Guards (the builder throws):** with no converted line the residue is
    0, since Σ gross = Σ net + Σ discounts. Otherwise |residue| ≤ ⌊n/2⌋ + 1,
    where n is the number of non-zero rounded conversions on converted
    lines (remainings, sub-rows and order shares): each is off by at most
    half a cent, and the order-level tax rounding by at most one more. With
    the remaining-based amounts, only the remainings' roundings reach the
    residue, so the bound has room to spare. The builder also checks that
    every figure is ≥ 0 and no line shows less than its rows plus share.
    The spill is a crash guard: it never fired in a 200k-cart fuzz.
  - **Return lines:** a negative-priced line shows what settlement charges
    for it (its converted remaining plus share) with **no discount rows**:
    its capped discounts cancel its negative gross, they aren't money off.
    It takes no residue and is outside the per-line ≥ 0 checks; the builder
    throws if a return line has rows or the display discount is negative. Settlement caps its discount part at the
    gross today, so it's charged, and shown, at 0. Refund and return lines
    get their own design when Paul opens refunds.
  - **Why the cent sits there:** the discount the cashier typed is the
    figure a customer can check, so every discount row is exact in its own
    mode, converted independently. A converted line's shown amount is
    already a rounded conversion the customer can't verify to the cent. A
    "Rounding" row is out.
  - **Consequences:** single-mode carts show the same subtotal and discount
    as before. Mixed carts can shift by about a cent, which is accepted:
    ADR-062's mixed fixture with €9.50 off B shows 3522 / 950 (was 3521 /
    949) exclusive, and 4191 / 1131 (was 4190 / 1130) inclusive. The
    receipt prints `displayAmountMinor`, `displayDiscounts` and
    `orderDiscountMinor`; `lineTotalMinor` stays, after every discount, for
    existing readers, and isn't the figure to print above the subtotal.
    `CartTotal` orders its rows Subtotal / Discount / Tax / Total and reads
    tax as "incl." when `taxInclusive`.
  - This completes the receipt half of backlog 48; one renderer is still
    open.
- **Cart line Total (amendment, 2026-12-11; Front desk ruling, 2026-12-11):**
  the Cart's line **Total** column shows the line after its own discounts,
  its order share and its coupons, in the display mode, as WCPOS v2's
  `item.total` does. The **Subtotal** column keeps `display.lines[i].amountMinor`,
  before any discount: "as in v2 and as a cashier reads those two words". This
  supersedes the pre-discount amount above for the Cart's line Total column
  only. The receipt, the totals footer and the invariants are unchanged.
  - The figure is `displayLineTotalMinor(order, lineId)` in `@tallyui/pos`, a
    pure function of the settled line. Generic stores: `convert(netMinor)`,
    the same remaining the display figures start from. WooCommerce: Woo's own
    line figure (`totalMinor` when prices include tax, else `netMinor`, ADR-076).
    A return line follows the same rules. It is not stored and is not on
    `order.display`, because order.create v3 checks each `display.lines` entry
    against a fixed key list.
  - The residue cent stays on `amountMinor`. So on the line that takes it
    (a converted line, or Woo's last shipping, fee or product row), Subtotal
    minus its rows and share can differ from Total by that cent, even with no
    discount at all. On WooCommerce, Total is the figure the store settles; on
    a generic converted line it is the settled net in the display mode. Σ line Totals = `display.subtotalMinor −
    display.discountMinor − residue`.
  - Column order: a column missing from a saved `columns.order` goes just
    before its default-order successor when the saved order lists it, else at
    the end. So an order saved before the Subtotal column existed shows
    Subtotal before Total.

## ADR-064 `@tallyui/components` may depend on `@tallyui/pos` for types and pure functions only

- **Date:** 2026-09-25 · **Status:** Accepted (Front desk, 2026-09-25) ·
  **Source:** TV6a (ADR-052), which needed `useSale`'s shape and
  `buildReceiptData` inside a lifted `Cart`.
- **Why:** components render from props alone, in the docs and every
  platform app; a hook, store, collection or the order builder would tie a
  component to React state or a live sale it doesn't own.
- **Decision:** non-test code under `packages/components/src` may import
  from `@tallyui/pos` only as `import type` (`Cart` takes `sale:
  ReturnType<typeof useSale>`), or a pure function on
  `COMPONENTS_POS_ALLOWLIST` (`buildReceiptData`, `searchProducts`,
  `catalogueEntries`, `findEntryByCode`, `variantPriceLabel`,
  `needsAttention`, `displayLineTotalMinor`, among others) — never a
  hook, store or the order builder. `useState` in `Cart`/`DiscountForm` is
  component-local React state, not a pos import.
- **Enforcement:** `scripts/check-workspace-deps.mjs`'s
  `layeringViolations` fails `pnpm check:deps` on a non-type-only,
  non-allow-listed named import from `@tallyui/pos`.

## ADR-065 `order.create` version 3 carries the receipt's figures on every sale; `pos_orders` goes to schema version 2

- **Date:** 2026-09-25 · **Status:** Accepted (the Front desk); the `pos_orders` version-2 schema landed in registers c1a (decision 4), and the version-3 envelope and `finalizeOrder` are queued after registers job c1 · **Source:** decision (e) on the half-cent gap: Medusa keeps unrounded totals, so the POS receipt and the frozen closures are the fiscal figures.
- **Context:**
  - The server needs the receipt's own figures for every sale: the display totals and lines (ADR-063), and tax by rate (`taxLinesByRate`, #134).
  - The medusapos plugin is strict (#62). It rejects a version-1 command that carries extra fields, and a version-2 command without `discountMinor`.
  - So these figures can't be added to version 1, and version 2 only covers discounted sales.
- **Decision:**
  1. **`order.create` version 3** is version 2 plus two optional fields, both in integer minor units:
     - **`display`:** the order's display totals and display lines, exactly as the receipt shows them, with the currency and its exponent;
     - **`taxByRate`:** from `taxLinesByRate`, giving each rate with its net, tax and gross.
  2. **It's sent on every sale** (discounted or not) when the store's `capabilities.orderCreate` is at least 3. Below that, the client sends version 1 or 2 exactly as ADR-062 says, so **old plugins receive nothing new**.
  3. **The figures come from the same order snapshot the receipt uses, and are never recomputed.**
     - `finalizeOrder` copies `order.display` and `taxLinesByRate(order)` onto the `PosOrder`, and the envelope builder reads them from there.
     - `display` must equal `order.display`, and Σ `taxByRate.tax` must equal `taxMinor`. Both are asserted in tests.
  4. **`pos_orders` goes to schema version 2,** adding the two optional fields.
     - It uses an identity migration strategy through `posOrderCollection()` and `addPosOrderCollection` (#131, #133, #135).
     - It gets the same migration tests as version 0 → 1: a pending order survives byte for byte, nothing is dropped, and the SQLite and memory storages are both covered.
     - **Amended (2026-09-25):** the version-2 bump landed in registers c1a, with both fields and ADR-032's `lateSessionId`, and its tests run from version 0 and from version 1. So the ADR-065 job does only the version-3 envelope and `finalizeOrder`; it writes the fields and bumps no schema.
     - **Stored names (the Front desk, 2026-09-25):** `taxByRate` is stored as `taxLinesByRate` names it, `{ ratePpm, code?, label?, netMinor, amountMinor, grossMinor }`, where `amountMinor` is the tax; the nested objects of `display` and `taxByRate` refuse unknown fields. The version-3 wire field maps `amountMinor` to the tax.
     - **Deferred (the #158 follow-ups, 2026-09-28):** a `sessionId` index on `pos_orders`, which would narrow the orphan-stamp sweep's query (ADR-032) further, is not part of this version-2 bump. It moves to this job, so the v3 schema bump carries the index and tills migrate once.
  5. **The medusapos plugin** advertises `order.create` `[1, 2, 3]` on `/tally/v1/info` and records the two fields in the order's metadata. That half is specified alongside, so both land together.
- **Consequences:**
  - Every sale made against a version-3 server carries its fiscal figures.
  - Old plugins and old clients are unchanged.
  - Apps must adopt the new `addPosOrderCollection` release before they rely on version 3.
- **Amended: what version 3 ships (the Front desk, 2026-09-28).**
  - **The content decides the version,** as ADR-062 does for discounts.
    - `finalizeOrder` writes `display` and `taxByRate` onto the `PosOrder` only when the store's `capabilities.orderCreate` is at least 3.
    - `toOrderCreateEnvelope` sends version 3 exactly when the order carries both.
    - So each order's bytes are fixed at finalize, and every retry under its `commandId` is byte-identical.
    - **The outbox's version fallback (the Front desk, 2026-09-28)** handles a plugin that can't take an order's version.
      - **Both server behaviours:**
        - newer plugins answer a per-command `rejected` with `error: { code: 'unsupported_version', data: { orderCreate: <max> } }`, checked **before the ledger claim**, so the command id is recorded nowhere;
        - already-deployed plugins answer the whole batch with a 400 `Invalid commands[i].version`, at request validation, before any command is processed.
      - **What the outbox does:**
        - it records `sentVersion` (the capped version) and `downgradedFrom` on the stored order;
        - it resends under the **same `commandId`**, dropping only `display`, `taxByRate`, `sessionId` and `customerId`;
        - the order's own figures, `display` and `taxByRate` are never changed: the receipt and the frozen Z stay the fiscal record;
        - the envelope builder caps at `order.sentVersion`, so a resend after a restart has the same bytes.
      - **A discounted order the server can only take at version 1** is rejected `unsupported_version` (requeueable), never sent without its discount.
      - **Once per order:** a second refusal at the downgraded version is terminal.
      - **Why the same `commandId`:** in both behaviours the server recorded nothing, so the rebuilt bytes can't collide. And if that ever proved wrong, the same id gives a visible `idempotency_mismatch`, whereas a new id would create a second sale. So minting a new id is never the safer choice.
    - `finalizeOrder` refuses an order whose `display` total or tax disagrees with the order, or whose tax by rate doesn't sum to its tax.
      - It also refuses display lines that don't join the order's lines by count and by id, and a `display.taxInclusive` that differs from `pricesIncludeTax` (#185).
      - It never recomputes the other display figures (subtotal, discount, order discount). They are the builder's, copied as they are, and a second copy of its conversion would refuse good sales the day the builder's rounding changes.
    - `taxByRate` carries no English `label`; it is receipt copy, not data.
  - **`sessionId` (version 3 only)** is the sale's session, stamped or late: `order.sessionId ?? order.lateSessionId`.
    - It's one field, not two, because the orphan-stamp sweep can demote a pending order from `sessionId: X` to `lateSessionId: X` after a send whose response was lost. Two fields would change the resent bytes and give a non-requeueable `idempotency_mismatch`.
    - The server tells a late sale by its session's closure `orderIds`.
    - A `sessionId` that is empty, or longer than 36 characters, is omitted client-side (#185), as `customerId` is. The plugin would refuse the whole sale as `invalid_payload`, and every writer stamps a 36-character `mintUuid()`.
  - **`customer.customerId` (version 3 only)** is the platform id of the customer picked at the till, a soft reference of at most 64 characters (programme item 14). A longer id is omitted client-side, so the sale still goes with its email.
  - **`pos_orders` is schema version 3,** not 2 as the title says, since version 2 had already landed:
    - an index on `sessionId`, with `maxLength` 36. Every writer stamps a `mintUuid()` session id, and medusapos confirmed it writes none of its own;
    - the optional `sentVersion` and `downgradedFrom`, for the outbox's version fallback;
    - an identity migration through `addPosOrderCollection`, tested from versions 0, 1 and 2 on memory and SQLite.
    - Measured: RxDB's planner picks the `sessionId` index for an equality query, and the `createdAt` index for the orphan sweep's `$in` form. It's reported here, not forced.
  - **The golden envelope** (`packages/pos/src/pos-order/__fixtures__/order-create-v3.json`) is the fullest version-3 envelope, and the medusapos plugin pins the same file.
    - TallyUI's pipeline (builder, then `finalizeOrder`, the stamp, then the envelope) is its source of truth: the hand-built first draft was regenerated from it.
    - A structural test checks its figures agree with each other.
- **Amended: version 4 (Front desk, 2026-09-30, #286).** Version 4 is
  version 3 with every `discountMinor` tax-exclusive, the order's and
  each line's, so their sum still holds. A changed meaning needs a
  version (ADR-038). Core accepts 4, and the till's envelope builder
  produces it when capped at 4 or more. The till sends it to a server
  that advertises 4: the outbox records each order's version
  (`sentVersion`, `pos_orders` v5) before its first send, and every
  retry resends that version; with the max unknown, 3. `requeue()`
  clears it, since a new `commandId` is a new idempotency key.
- **Amended: sales finalized before #834 (Front desk, 2026-11-17).**
  Before #834, `finalizeOrder` split a WooCommerce-rounded sale's tax
  by rate with each converted line in its own tax mode, while the
  receipt rounded it in the store's. The stored `taxByRate` of such a
  sale (a line with `netMicros` and a stored `taxInclusive`) is never
  trusted on read: the reprint and Reports recompute it with
  `taxedLinesFor` (`recordedTaxByRate`), which equals the stored split
  for a sale finalized after #834. Stored documents are not rewritten,
  and the `taxByRate` already sent in `order.create` stays the
  store's record; a Z report closed after #834 already recomputes.

## ADR-066 Standalone app: TallyUI with no backend

- **Date:** 2026-09-28 · **Status:** Accepted (Paul's direction, via the
  Front desk); amends ADR-014 for this one app · **Source:** Paul,
  2026-09-28; the plan is [apps/standalone/PLAN.md](apps/standalone/PLAN.md)
- **Context:**
  - Paul: "There should be a version of a POS app that uses TallyUI without
    any backend at all, ie: it should just be a standalone
    desktop/ios/android app."
  - Every POS so far pairs TallyUI with a server (Medusa, Vendure, and the
    WooCommerce track added the same day), so nothing yet proves that
    `@tallyui/pos` works without one. Reading `packages/pos/src` at
    `9408d3e` found eleven places that assume a server (the plan's table
    A–K). Two bite at once: discounts are refused when no capability has
    been read (`finalizeOrder`, `useSale`), and a connector schema's
    version bump drops every document, which is data loss when the device
    holds the only copy.
  - WCPOS `next` ADR 0029 (wiki
    `architecture/decisions/2026-08-17-backend-direction-driver-identity-envelope.md`)
    is the model: one driver per platform gathers every backend fact, the
    engine above it stays backend-agnostic, and a seam counts as real only
    once it has two adapters.
- **Decision:**
  1. **Location.** The app lives in this monorepo as `apps/standalone`,
     TallyUI's reference app. It has no platform of its own, so ADR-014's
     rule (platform apps live in their platform's repository) does not
     apply to it.
  2. **The local-only driver.** In ADR 0029's model, standalone is a
     driver whose backend is the device. It implements the same
     `TallyConnector` interface with local implementations: no-credential
     auth, local store settings, advertised capabilities, and a command
     transport that applies `order.create` in-process, idempotently. It
     has no replication and no reconcile passes.
  3. **No server first, in the pos layer.** Every `@tallyui/pos` feature
     is designed to work with no server, and gains connector behaviour
     (auth, capability gates, the outbox, replication, register egress) as
     an optional layer on top. The pos layer must not assume that auth,
     capabilities, an outbox or replication exist. A review that finds a
     new pos-layer feature needing a server to work at all sends it back.
     This rule is for the pos layer only: platform connector features
     (a plugin's journal, server approval, Z posting) are built as layers
     over it, as registers job c2 is, and need not work without their
     server.
  4. **Storage and platforms.** RxDB Premium SQLite, one live instance per
     database (ADR-031, ADR-061). Desktop through Electron, as
     `medusapos/apps/desktop` does; iOS and Android through Expo.
  5. **MVP first** (ADR-034): M0 boots with a catalogue seeded from a CSV;
     M1 sells, tenders, prints a receipt and closes with a Z read, all
     local, with a manual full backup file; M2 adds local product and
     customer management; M3 adds exports, automatic backup and restore. More than one till is left to the platforms, per
     single instance.
- **Consequences:**
  - A new optional connector package (`connectors/local`), and one
    database change: collections a device authors get real migrations and
    never the drop path. It must land before any local schema leaves
    version 0.
  - M1's one change to `@tallyui/pos` is the receipt number: a
    `mintSaleNumber` keyed by `commandId` (as `mintClosureNumber` is keyed
    by the closure), minted once before the order insert and stored on the
    order as an optional `receiptNumber`, which the receipt and every
    reprint read. It rides ADR-065's pending `pos_orders` schema bump.
  - The local transport follows the plan's local transaction contract: the
    order insert is the commit point, cached stock is recomputed from
    idempotent movements and never incremented, and transient storage
    errors retry.
  - The shims M1 relies on (no-credential auth, advertised capabilities,
    the in-process transport) each have a follow-up that turns the
    assumption into an explicit optional: optional `auth`, the order store
    split from the outbox, and removing the deprecated `sync`. The
    follow-ups are additive, ship with changesets, and leave medusapos and
    vendurepos unchanged.
  - Registers job c2 is built as a layer on `useRegisterSession`, never a
    requirement inside it.
  - The standalone e2e suite needs no dev store, so it runs in CI with no
    backend.
  - The local driver can also serve as ADR-027's in-browser demo backend.
  - The platform order of ADR-020 is unchanged; standalone is a track
    beside the platforms, not ahead of them.

## ADR-067 Sync engine: TallyUI consumes @wcpos/sync-core and @wcpos/sync-engine; connectors become drivers

- **Date:** 2026-09-28 · **Status:** Accepted (Paul's decision; design by
  the Front desk) · Supersedes ADR-023 as the target protocol; amends
  ADR-024 · **Source:** Paul, 2026-09-28; the spike and phased plan are in
  [plans/sync-engine-adoption.md](plans/sync-engine-adoption.md)
- **Context:**
  - Paul: TallyUI may consume the WCPOS packages `@wcpos/sync-core` and
    `@wcpos/sync-engine` (monorepo `next`, `packages/sync-core` and
    `packages/sync-engine`), generalising them for TallyUI where
    necessary.
  - The engine is WCPOS's answer to everything ADR-023 and ADR-024 set out
    to build: a demand-driven require plane with lanes, partial replicas
    with coverage and checkpoints, conflict states, politeness toward the
    server (server-pressure, cadence, demand-flood detection), and a
    durable mutation queue that sends `Idempotency-Key` and `If-Match`.
    It is about 42,700 lines of source with 191 test files, and it
    already speaks `wcpos/v2`, the surface the WooCommerce app writes
    through (tallyui-woocommerce D1(b)).
  - The spike (plan §1) found the packages are private, ship TypeScript
    source with no build, depend on `workspace:*` and on `@wcpos/utils` at
    runtime, and pin RxDB 17.4.0 where TallyUI is on 16.21.1. There is no
    driver interface yet: WCPOS ADR 0029 (wiki
    `architecture/decisions/2026-08-17-backend-direction-driver-identity-envelope.md`)
    deliberately gathers one Woo driver instead of designing a `Backend`
    interface from a single adapter, and 77 of the engine's 168 source
    files still reach WooCommerce shapes or `wcpos/v2` URLs directly.
- **Decision:**
  1. **The engine is shared.** The require plane, lanes, partial replicas,
     checkpoints, conflict states, politeness and the mutation queue
     (`Idempotency-Key` = mutation id, `If-Match` = base revision) are
     WCPOS's, consumed by TallyUI. TallyUI does not build a second sync
     engine.
  2. **A TallyUI connector becomes a driver** in the shape of ADR 0029:
     auth, journal tick, fetch by id, push with idempotency and revision,
     and declared capabilities. The driver owns every platform fact (ids,
     routes, payload mapping, the POS envelope carrier); the engine above
     it stays backend-agnostic.
  3. **Adoption order.** The WooCommerce app (`wcpos/tallyui-woocommerce`)
     first, on the engine as it is, since it already speaks `wcpos/v2`.
     Then the driver interface and generalisation, then a Medusa driver,
     then a Vendure driver. The standalone app (ADR-066) becomes the
     local-only driver once the interface exists.
  4. **The engine is changed only in the monorepo**, by a worker there,
     on WCPOS `next`. Each change is behaviour-neutral for WCPOS and
     passes its suite. TallyUI consumes published packages (GitHub
     Packages, prerelease versions tied to `next` commits) or, if
     publishing slips, an unedited vendored snapshot checked byte for
     byte against a monorepo commit. TallyUI never patches engine code.
  5. **RxDB 17.4.0 is a prerequisite.** The rxdb and rxdb-premium upgrade
     that ADR-031 chose and ADR-044/ADR-045 deferred is done before the
     WooCommerce app takes the engine. vendurepos and medusapos move in
     lockstep with it, and no tester's unsent command is lost: pending
     outbox commands are sent before the database is replaced, or the
     outbox is carried by RxDB's storage migration.
  6. **ADR-023 is superseded as the target protocol.** TSP v1 (`manifest`,
     `pull/:collection`, `commands`, `stream`, `ids/:collection`) is no
     longer where TallyUI is heading. The target is the engine's
     protocol, as each driver maps it onto its platform and improves on it
     where the principle below allows. The conformance
     idea survives as the engine's own contract fixtures and fakes
     (`sync-core/contracts`, `fakePullServer`, `fakeWriteServer`) and the
     driver contract tests of plan P2.
  7. **ADR-024 is amended, not withdrawn.** Pull-only reads and the
     `order.create` command outbox stay in service for the Medusa and
     Vendure testers until their drivers exist (plan P3 and P4), and are
     retired platform by platform as each moves to the engine. An outbox
     is retired only after two tests pass on its platform: pending
     commands are carried across the switch, and a crash after the server
     commits but before the device records the acknowledgement leaves no
     duplicate order.
  8. **The document model gates the driver interface.** Before the
     interface is designed (plan G2), a narrow real Medusa experiment on
     the seeded demo store (plan G4) decides whether a driver
     materialises the engine's Woo-shaped `payload` (ADR 0029 decision 5)
     or `payload` becomes driver-typed. That decision gates P2 and is
     logged as its own ADR.
- **Principle: the engine's mechanics are the input, its constraints are
  not.** Paul, 2026-09-28: "We don't have to be limited by the
  WooCommerce use-case. I am open to suggestions and cross pollination
  based on what will produce the best results. The WCPOS sync engine and
  core may be limited by PHP or server considerations that do not apply
  to Medusa or Vendure."
  - What the engine has proven (demand-driven partial replicas, coverage
    and checkpoints, conflict states, politeness, an idempotent durable
    mutation queue) is where each driver starts.
  - Where a WCPOS choice exists because of WordPress and PHP, a Node
    platform may do better, and should when the numbers say so:
    - a polled change tick and a journal of pointers, because the server
      cannot push: Medusa and Vendure can push over SSE or websockets;
    - full-document REST writes: GraphQL mutations or Medusa workflow
      APIs;
    - monotonic integer ids and existence-manifest buckets: string ids
      with timestamps or a server-side journal;
    - no cross-resource transactions on the server: real database
      transactions;
    - opaque revisions: typed revisions.
  - Every Medusa or Vendure design states which engine mechanisms it
    keeps and which it replaces, with the reason and the measurement.
    The criterion is the best result, backed by numbers and tests, not
    the smallest departure from WCPOS.
  - An improvement proven on Medusa or Vendure is a candidate for WCPOS
    v2, raised with Paul with its numbers.
- **Consequences:**
  - Phases (plan §2): P0 publish or vendor, and RxDB 17; P1 the
    WooCommerce app on the engine; P2 driver interface and
    generalisation; P3 Medusa driver; P4 Vendure driver.
  - The monorepo packaging work for P0 is small (a build and dependency
    fixes). Moving `apps/main/lib/engine-fetcher.ts` into a
    `@wcpos/sync-engine/woo-transport` door is its own job of about 3–4
    days: it imports `@wcpos/query`, four `@wcpos/utils` modules and
    apps/main's clock-skew and metrics helpers, so the logger, request
    preamble and metrics move behind injected ports. P2 is about 15–22
    working days, provisional until the G4 decision; the Medusa driver on
    top of it about 9–14 (plan §1e).
  - P2 amends WCPOS ADR 0029 decision 4 on the WCPOS side: a second
    backend is now real, so the driver interface is named from what the
    engine asks of the Woo driver, on G4's document model, with two
    adapters from the first day.
  - The engine's document model is Woo-shaped (ADR 0029 decision 5).
    TallyUI's own models stay: the pos layer keeps the neutral sale
    (ADR-062, ADR-065) and reads the catalogue through traits (ADR-002).
    The app maps a sale onto `engine.write()`, and whether a non-Woo
    driver materialises the Woo shape or the engine's `payload` becomes
    driver-typed is decided by the G4 experiment (Decision 8), which
    opens P2.
  - Programme §2.3's M1 (the TSP conformance kit) and M2 (the Medusa sync
    plugin on TSP) are frozen at what testers use today; new sync work
    goes to the plan's phases.
  - A second consumer turns the engine's two doors (`@wcpos/sync-engine`
    and `/testing`) into a contract. Breaking changes need a version bump
    and a note for TallyUI.

## ADR-068 Registers sync to the server as `register.*` commands on the command outbox

- **Date:** 2026-09-28 · **Status:** Accepted (design agreed by the Front
  desk and the medusapos track, 2026-09-28) · Amends ADR-032 and ADR-038 ·
  Widens ADR-067 decision 7, which kept the command outbox to
  `order.create`, to the register commands (the Front desk, 2026-09-28)
- **Context:**
  - Before c2, a TallyUI register is entirely local. Its sessions,
    movements and closures never leave the device, and the Z is the till's
    word alone. Nothing stops two tills opening one drawer, or a server
    closing a session the till still thinks is open.
  - The fiscal principle is "the till records facts; the server keeps
    them". The server must:
    - keep the write-once record;
    - anchor expected cash and the sales count on its own ledger;
    - refuse what one till can't know is wrong;
    - hand back the register's counters and closure number.
  - It must stay backend-agnostic. Every plugin (Medusa first, then
    Vendure, WooCommerce and Shopify) implements the same commands.
  - ADR-067 makes the WCPOS sync engine the target. Its drivers are weeks
    out, behind P0, P1 and the G4 experiment. Testers need register closes
    now, and MVP-first means they don't wait for an engine migration.
- **Decision:**
  1. **The transport is the existing command channel.**
     - Register facts ride `POST /tally/v1/commands` (ADR-038), with the
       same envelope, auth, batch limits, retry rules and idempotency
       ledger. There are no per-platform register routes.
     - Five new command types, each versioned from 1:
       - `register.session.open`;
       - `register.session.transition`;
       - `register.movement.record`;
       - `register.movement.void`;
       - `register.closure.submit`.
  2. **A capability gates it.**
     - `/tally/v1/info` lists `"register": [1]` under `contracts`, beside
       `order.create`, and `ServerCapabilities` gains `register?: number`
       (the highest listed version; missing means 0).
     - Below 1, nothing is recorded or sent: a till against an old plugin
       stays exactly as local as before.
  3. **There's a local `register_commands` collection,** which is both the
     queue and the sync ledger.
     - Its key is deterministic (`session.open:<sessionId>`,
       `session.transition:<sessionId>:<status_at>`,
       `movement.record:<movementId>`, `movement.void:<movementId>`,
       `closure.submit:<closureId>`), so an append is idempotent.
     - `reconcileRegisterCommands` appends every missing fact in fact order,
       serialised per register. Each append gets the next per-register
       `seq`, read from the ledger itself (the highest `seq` plus one), so
       the order survives a reset of the register document. A gap from a
       lost race is harmless.
     - **Which sessions:** the moment the gate first turns on for a register
       is stored as `commands_since` in its register document. A session
       **closed before** that moment is history from before the capability,
       and is never backfilled unless its open command is already in the ledger. Every other session is, whether it is still
       open or closed later, even if its open command was never recorded.
     - **Transitions are captured when they happen:** each register action
       hands the row it wrote to the queued reconcile.
       - A captured transition is appended when the ledger holds no
         transition for that session yet, even if a later transition has
         overwritten the row by the time the reconcile runs.
       - It isn't appended separately when it has the session's current
         status (the current row carries it), or is `closed` (terminal, so
         the current row carries it too). The check is by identity, never
         by a clock.
       - Otherwise the session's current state supersedes it.
       - Either way the current state is appended last, and a missing
         intermediate state is safe (decision 5a).
     - A session whose `closure.submit` command is recorded is complete,
       and the reconcile skips it.
     - **The ledger is never pruned.** An applied command stays as the
       record that its fact was sent. Deleting one would make the next
       reconcile append the fact again under a new command id, which the
       server would take as a new fact.
     - The envelope id is minted once at append and stored, so a retry
       sends the same bytes, as ADR-065 does for orders.
     - The local register write comes first, then the append. A recovery
       scan on start and after each flush appends any missing command. A
       crash delays a command; it never loses one.
     - The collection is local and never replicated. The three register
       collections get no schema bump.
  4. **Sending is serial per register, and order is the ledger's, not the
     clock's** (the Front desk, 2026-09-28).
     - A register's commands are never sent concurrently from one till.
       They go strictly by `seq`, in batches applied in array order, and
       the queue stops at the first command not applied. So the order in
       which the server applies a register's commands **is** the ledger's
       `seq` order. `seq` itself isn't on the wire, and the server doesn't
       need it. Replay safety by command id makes a redelivery a no-op.
     - `at` is a fact carried in the payload, never an ordering key.
     - That gives the dependencies for free: the open before a transition,
       a void after its target, the closing transition after every
       movement, and the closure last. A movement may follow a counting
       transition, since movements are accepted on any non-closed session.
     - **The till keeps its `seq` order true to the facts:**
       - it never appends a captured state that a transition already in the
         ledger supersedes, and a session's current state is always
         appended last among its transitions;
       - nothing in the till's sequencing compares a clock;
       - sessions go by closure number, then any closed session without a
         closure row yet (by id), then the open session;
       - within a session: its open, then any captured transitions not yet
         superseded, then its movements with voids after their targets,
         then the current state, then the closure.
     - **The ledger's `seq` can have gaps** (a lost race), and, with two
       collection instances over one database, a duplicate. The sender
       orders by `seq`, then key.
     - Orders stay on their own outbox. A closure binds its orders by
       `orderIds` whenever they land (soft references, never refusals).
     - **Movements and voids are accepted on any non-closed session,** open
       or counting, as ADR-032 allows them locally, whatever their `at`.
       They are refused once the session's closing transition, or its
       closure, has been applied. So a movement that races `startCounting`
       doesn't wedge the queue.
     - **A movement stranded after its closure stays local.** The server
       refuses it once the closure exists, and the reconcile skips a
       session whose closure is recorded. It is on the till (ADR-032's
       stranded row), not on the server.
  5a. **A transition is a state snapshot** (agreed for both tracks,
      2026-09-28). `register.session.transition` says "the session is now in
      this status", and `at` records when.
      - The last applied transition sets the status (decision 4's order).
        Nothing compares `at`.
      - A transition to the status the session already has is applied as a
        no-op.
      - A transition out of `closed` is refused (`register_session_closed`).
      - Intermediate states may be missing: the till can send open, then
        closed, without the counting in between.
      - The closing transition is terminal, and carries `counted`.
  5. **Conflict codes are neutral, and byte for byte the same on both
     tracks** (confirmed in writing to medusapos, 2026-09-28).
     - Each is a per-command `rejected` result inside a 200, with details
       in the optional `CommandError.data`, which the outbox version
       fallback already added (ADR-065):

       | Code | `error.data` |
       |---|---|
       | `register_session_already_open` | `{ sessionId }`, the winner's |
       | `register_session_closed` | none |
       | `register_approval_required` | none |
       | `register_closure_exists` | `{ closureId }` |
       | `register_closure_number_invalid` | `{ counters: { lastClosureNumber, perpetualSalesTotalMinor, perpetualRefundsTotalMinor } }` |

     - Shape errors stay `invalid_payload`. A business refusal is never a
       whole-batch 4xx.
     - **A replay returns the originally recorded result** (the Front desk,
       2026-09-29).
       - An applied command's replay comes back `duplicate`, carrying the
         result recorded when it was applied, not the current state.
       - A command whose rejection was recorded comes back `rejected`, with
         the same code and message, never `duplicate`.
       - Current state is read through `GET /tally/v1/registers/{id}`, or
         the order, never inferred from a replay. Both plugin paths already
         do this (medusapos #108, ADR 0019).
       - A refusal that wasn't recorded (state-dependent, below) is
         re-evaluated on resend, and may then apply.
       - As a belt, the till treats a `duplicate` that carries an `error` as
         rejected, and its register stops.
     - **The business conflicts (`register_*`) are recorded** in the
       server's ledger. A state-dependent refusal isn't recorded, so a
       resend of the same command id re-evaluates once the state is fixed.
       The state-dependent refusals are an unknown session, a missing void
       target, and a closure whose register isn't its session's.
     - **An unsupported register version** gets a per-command `rejected`
       with `unsupported_version` and `error.data: { register: <highest
       supported> }`, mirroring `order.create`'s `data.orderCreate`.
  6. **Server results.** `RegisterCommandResult.closure` is
     `{ serverClosureId, number, expected?, variance? }`.
     `closure.findings` stays absent or untyped until both tracks type it.
     - A closure renumbered after `register_closure_number_invalid` can't be
       resent through the same command: its key and bytes are fixed, and a
       new payload under the same command id gets `idempotency_mismatch`.
       The resend path is c2c's to define.
     - Other closures on the till can name a renumbered closure: in
       `breakdowns.noted_late_refunds`, `cards_to_check.carried` and
       `late_card_payments`. Those rows get the new number too, matched by
       session id (2026-12-26). The numbers in those rows are never sent to
       the store. A report that was already printed keeps the old number (TallyUI#660).
  6a. **The payloads (version 1),** byte for byte on both tracks. They use
      camelCase and integer minor units. An optional field is **omitted**
      when the till's value is `null` or missing, never sent as `null`.

      | Type | Payload |
      |---|---|
      | `register.session.open` | `sessionId`, `registerId`, `openedAt`, `countedFloatMinor`; optional `storeKey`, `businessDay`, `openedBy`, `expectedFloatMinor`, `openingVarianceMinor` |
      | `register.session.transition` | `sessionId`, `status` (`open`, `counting` or `closed`), `at`; when closing only, optional `counted` (tender → minor units), `closedBy`, `approvedBy` |
      | `register.movement.record` | `movementId`, `sessionId`, `type` (`paid_in`, `paid_out` or `no_sale`), `amountMinor`, `reason`, `createdAt`; optional `createdBy` |
      | `register.movement.void` | `movementId` (the void's own id), `sessionId`, `voids` (the voided movement's id), `createdAt`; optional `createdBy` |
      | `register.closure.submit` | `closureId`, `sessionId`, `registerId`, `number`, `openedAt`, `closedAt`, `tillExpected`, `counted`, `periodSalesTotalMinor`, `periodRefundsTotalMinor`, `perpetualSalesTotalMinor`, `perpetualRefundsTotalMinor`, `unsyncedCount`, `unsyncedTotalMinor`, `softwareVersion`, `orderIds`, `movementIds`; optional `businessDay`, `closedBy`, `approvedBy`, `openingFloat` (`countedMinor`, optional `expectedMinor`, `varianceMinor`), `countNote` (version 5 only) |

      - The closure payload leaves out the till's `expected`, `variance`,
        print fields and server fields. It omits `breakdowns` except for
        `breakdowns.opening_float`, which it carries as `openingFloat` because
        WCPOS v2 sends `breakdowns.opening_float` with every close. The server
        derives expected cash from its own ledger. (amended 2026-12-04)
      - At register contract 5 the closure also carries
        `breakdowns.variance_note` as `countNote`, the cashier's count note
        cleaned by core's `countNoteOf` and capped at 1000 code points,
        because WCPOS v2 sends `breakdowns.variance_note` with a close. Below
        5 it is never sent. (amended 2026-12-14, #1218)
      - `approvedBy` is `breakdowns.approved_by` when that is a non-empty
        string.
      - **Movement amounts:** `amountMinor` is always positive, and `type`
        gives the direction. `paid_in` and `paid_out` carry an integer
        greater than 0, and `no_sale` carries exactly 0. The server refuses
        anything else as `invalid_payload`. The till's `recordMovement`
        refuses the same amounts before any write
        (`RegisterMovementAmountError`), so it never queues one.
      - **`reason`** is required on every `register.movement.record`,
        `no_sale` included. It must be non-empty after trimming, and at most
        500 characters, as the till's movement sheet requires.
      - **Ids** are at most 64 characters on the wire. Session, movement and
        closure ids are 36-character UUIDs. The register id is the one the
        app binds; the till's own schemas hold at most 36 characters, so
        `bindRegister` refuses a longer one.
      - **The till's store refuses** a `reason` or register id the server
        would refuse, before any write (`RegisterMovementReasonError`,
        `RegisterIdInvalidError`), as it does amounts. Movements recorded
        before these guards were checked only by the sheet, the one writer
        TallyUI has.
      - **A closure's register:** `register.closure.submit`'s `registerId`
        must be its session's register, or the server refuses it as
        `invalid_payload`. Decision 8's "an unknown register id is accepted
        as written" applies to `register.session.open`, which creates the
        register. A closure never creates one.
      - The TypeScript shapes are `Register*Payload` in
        `packages/core/src/types/commands.ts`.
  7. **Approval.**
     - In the v1 transition, `approvedBy` stays soft: it's accepted as
       sent.
     - The signed, session-bound `approverToken` arrives only with c2c's
       approve route, and `register_approval_required` is raised only from
       then on.
     - The server's variance threshold is a plugin option.
  7a. **Two meanings of `registerId`** (vendurepos ADR 0002 review, the
      Front desk, 2026-09-29).
      - In the `register.*` commands, `registerId` is the drawer: the
        register whose sessions, movements and closures they carry.
      - In `order.create` (ADR-038), `registerId` is the till's **device**
        id, as the medusapos ADRs 0017 and 0019 already read it.
      - A sale's drawer is identified through its `sessionId` (ADR-065).
      - Every plugin must read the two fields this way, and never join an
        order to a drawer by `registerId`.
      - **On the wire, `order.create.registerId` carries the device id; in
        the till, `registerId` means the drawer** (the target c2b completes).
        - Two till fields still carry the device id, because they feed
          `order.create`: the stored order's `PosOrder.registerId` and
          `FinalizeOptions.registerId`. They must keep carrying it; putting
          the drawer id there would change the wire.
        - c2b splits `useSale`'s option: `deviceId` feeds those two fields
          and `order.create`'s `registerId`, which the wire keeps for
          compatibility. `registerId` then means the drawer everywhere
          else in the till, the fact log and the late-sale fact included.
          The old single option is deprecated, in a minor release.
  8. **Register ids are minted locally,** and the server holds soft
     references to them: an unknown register id in `register.session.open`
     is accepted as written, and creates the register.
     There's no register-creation flow in the POS.
  9. **Refunds are out of scope** until Paul's refund model.
     `period_refunds` stays 0, and the server figures exclude refunds.
     **Amended by ADR-080 (2026-10-07):** refunds are counted in the
     session that made them. `writeClosure` sets `period_refunds_total_minor`
     to the sum of the session's applied refund records
     (`packages/pos/src/register/session-store.ts:563`:
     `period_refunds_total_minor: sum(countedRefunds.flatMap(...))`), and
     `deriveSessionFigures` lowers the server figures by them.
  10. **The residual window of ADR-032** (a sale stamped between the
      count gate and `writeClosure`) closes by refusing stamps while the
      session is counting (c2b-1).
  11. **The job split** is c2a (the types, the outbox and the capability
      gate), c2b (results, anchoring and counters) and c2c (conflict
      handling, approval tokens and UI). c2a sits behind the capability,
      so it can merge before any plugin supports it.
  12. **Under ADR-067.**
      - `register.*` commands ride the command outbox under ADR-067
        decision 7, as `order.create` does.
      - When a platform's driver lands, they carry across to the engine's
        mutation queue with the command id as the `Idempotency-Key`. The
        register outbox is retired only after the same two tests as the
        order outbox pass on that platform.
      - The `register_*` conflict codes become driver-mapped.
      - Register facts are a named input to the driver interface (G2 in
        [plans/sync-engine-adoption.md](plans/sync-engine-adoption.md)).
  13. **Expected cash: the till's figures are the record, the server's a
      reconciliation view** (the Front desk, 2026-09-28, consistent with
      ADR 0012). This is the contract for the server's `expected` and
      `salesCount` (medusapos P2). The till's derivation, cited to its
      code, is in the c2 handoff note `c2-expected-derivation.md`.
      - **The fiscal record:** `register.closure.submit` carries the
        till's own `tillExpected` and `counted`, and the till's variance
        follows from them (`counted − tillExpected` for each key of
        `counted`). Those are the fiscal record.
        - The server's computed `expected` and `salesCount`, live or at
          the closure, are a reconciliation view. They never overwrite the
          till's figures.
        - Any difference (a rejected order, an unreceived order id, a late
          sale) is shown as a discrepancy with its cause, never silently
          resolved.
      - **The derivation both sides share:**
        - integer minor units only;
        - keys are payment `method` strings, with `cash` always present;
        - a sale adds each payment's `amountMinor` (net of change);
        - the float is the open's `countedFloatMinor`, on `cash`;
        - `paid_in` adds to `cash`, `paid_out` subtracts, `no_sale` and
          void rows add nothing, and a voided movement is excluded;
        - `salesCount` counts orders, not payments;
        - variance is `counted − expected` over the keys of `counted`
          (negative means short), with no rounding and no tolerance.
      1. **Late sales:** the server can't tell a late sale from a stamped
         one, since `order.create` carries one `sessionId`
         (`sessionId ?? lateSessionId`, ADR-065).
         - The server's **live** figure counts every received order with
           that `sessionId`.
         - The till's c2b anchor rule treats any local order tagged to the
           session, stamped or late, that the server's figure doesn't yet
           reflect as local-pending, and never anchors while one exists.
      2. **The closed figure:** at and after the closure, the server's
         `expected` is the float, plus the cash of the orders in the
         closure's `orderIds` that it has received, plus the movements in
         the closure's `movementIds`. A void row in the session excludes
         its target, as on the till. `salesCount` is the number of those
         orders.
         - `movementIds` is the till's frozen list (`writeClosure`).
         - A movement stranded by a racing close (ADR-032) can reach the
           server before `closure.submit` without being in that list. The
           Z doesn't count it, so neither does the closed figure.
         - That excludes late sales, as the till does, and matches the till
           exactly once every order has landed.
         - Order ids not yet received are the closure's unsynced figures.
         - Amended by ADR-107 for a store that takes order.create 17 and
           register 7: a payment another session took is left out, and the
           closure's `heldPayments` is added.
         - From contract 7 a closure may also name its refunds in
           `refundIds` (ADR-080 amendment 8). The closed figure is then
           also less those refunds, at the server's own amounts. Without
           the field, refunds count by their own `sessionId` (ADR-080
           decision 6).
      3. **Rejected orders:** the till counts their cash, which was taken,
         and lists them in `orderIds`. The server never records them, so
         its figure is lower by that cash. This is correct, and shown as
         a discrepancy with its cause (clause above). An order later
         applied, for example after a `store_configuration` retry
         (backlog 52), closes the gap.
         - With register 7 (ADR-107) the closure's `heldPayments` names
           the money of an order that was refused before the close, so
           there is no gap for it.
      4. **Orders sent without a `sessionId`** (versions 1 and 2, or a
         version 3 order downgraded by the outbox fallback): the server's
         live figure misses them until the closure binds them by
         `orderIds`. The till's c2b anchor rule treats them as
         local-pending too.
         - ADR-107 keeps this for a store that takes order.create 17 and
           register 7: a payment that names no session counts in the
           closure that lists its order.
      5. **Blind counts and variance keys:**
         - In c2 the server always returns `expected`. Blind is a till UI
           option, and any redaction waits for c2c.
         - The server computes variance over the keys of `counted`, as the
           Z does. The till's corrections figure (`deriveSettled`, all keys
           of either map) is separate, and not part of this contract.
      6. **Later admin actions never change the figure** (the Front desk,
         2026-09-28; medusapos/app#100 implements it).
         - The server's figure counts every order it received from the
           till, whatever an admin does to it later.
           - Archiving or cancelling an order after the fact never changes
             a session's live or closed figure.
           - Only an order that was never placed is excluded. On Medusa,
             an order carrying `tally_payments` counts when its status is
             `completed`, `archived` or `canceled`; `pending` and `draft`
             don't.
           - **Amendment (2026-09-29, Front desk):** these also count as
             never placed:
             - an order cancelled by an ADR-038 admin reject;
             - an order left cancelled by a compensation that returned
               `platform_error` or stayed transient.

             Each is flagged (`metadata.tally_rejected` or equivalent) and
             excluded from the register figures. Otherwise the till's Retry,
             which records the sale again, would count the same cash twice.
         - Refunds (after c2) go into a refund figure. They are never taken
           out of `expected`.
         - The reason: the till's `tillExpected` and `counted` are the
           fiscal record, so the server's view must stay comparable to
           them.
- **Consequences:**
  - **ADR-038's shapes grow additively, and no existing type narrows or
    breaks** (it's a minor release):
    - `CommandType` and `CommandEnvelope` are exactly as before
      (`'order.create'`, version `1 | 2 | 3`);
    - new beside them:
      - `RegisterCommandType`, the five types;
      - `RegisterCommandEnvelope`, the same fields with its own type and a
        numeric version, since each register type versions on its own;
      - `AnyCommandEnvelope`, the union;
    - `OrderCreateEnvelope` names the order case, and
      `toOrderCreateEnvelope` returns it;
    - `CommandResult` gains `register?`;
    - `CommandTransport<E>` is generic, bounded by `AnyCommandEnvelope`, and
      defaults to `CommandEnvelope<OrderCreatePayload>`, so an existing
      transport type-checks unchanged. The HTTP transport declares
      `CommandTransport<AnyCommandEnvelope>`, so one transport serves both
      outboxes.
    The order outbox is unchanged in behaviour.
  - **What shipped when:** c2a-1 records the commands locally behind the
    gate and sends nothing. c2a-2 sends them.
  - **Every plugin's checklist:**
    - `"register": [1]` in `/tally/v1/info`;
    - the five handlers, with ledger and fingerprint idempotency;
    - write-once register, session, movement and closure tables;
    - at most one non-closed session per register;
    - a movement's session must not be closed, and its closure not yet
      submitted (decision 4);
    - a register's commands are applied in the order received, with a
      batch in array order, and nothing compares `at` (decision 4);
    - a transition is a state snapshot: the last applied one sets the
      status, a same-status transition is an applied no-op, a transition
      out of `closed` is refused, and intermediate states may be missing
      (decision 5a);
    - `reason` is required, non-empty after trimming, at most 500
      characters, and ids are at most 64 characters (decision 6a);
    - an unsupported register version answers `unsupported_version` with
      `data.register`; state-dependent refusals aren't recorded
      (decision 5);
    - a void names a row of its own session, once;
    - a movement's `amountMinor` is > 0 for `paid_in` and `paid_out`, and
      exactly 0 for `no_sale` (decision 6a);
    - a closure's `registerId` is its session's register (decision 6a);
    - a closure number is the register's last number plus one;
    - one closure per session;
    - ledger-derived `expected` and `salesCount` from `order.create`'s
      `sessionId` (ADR-065) and the movements.
  - **Until c2c ships,** an over-threshold close isn't refused by the
    server.

## ADR-069 `pos_orders` storage is one-way at 3.0.0; apps never roll back across it

- **Date:** 2026-09-30 · **Status:** Accepted (the Front desk, from the
  independent review of #223) · Relates to ADR-032 amendment 2
- **Context:**
  - 3.0.0 (RxDB 17.5.0) opens `pos_orders` at schema version 4. A till's
    orders migrate forward from any older version, and once every order
    has moved, RxDB removes the older version's collection record.
  - RxDB only looks for older versions of a collection
    (`getOldCollectionMeta`, `getPreviousVersions`). It has no way down.
  - The #223 review opened a 3.0.0 till's file with RxDB 16.21.1, both
    with `@tallyui/pos` 2.0.0 (version 2) and with main's version 3:
    - both opened without an error and showed 0 orders;
    - the pending sales stayed untouched in the version-4 store, and
      nothing sent them;
    - a sale rung during the rollback went into a new older-version store.
  - Upgrading again with 3.0.0's `addPosOrderCollection` recovered every
    order at version 4 and removed the older records. RxDB's own open
    path (`autoMigrate`) does not: it trusts the `DONE` status the first
    upgrade stored, and leaves the rollback's sale behind.
- **Decision:**
  1. **`pos_orders` storage is one-way at 3.0.0.** A rollback deletes
     nothing, but an older build shows no orders and sends none of the
     pending ones until the till is upgraded again.
  2. **Apps never roll back across 3.0.0.** A release that moves storage
     forward is a one-way door:
     - stage it to testers first;
     - a rollback means shipping a newer build, never reinstalling an
       older one;
     - never re-ring the sales an older build hides: a re-rung sale is a
       second sale, and the next upgrade sends both.
  3. **The round trip is pinned** by `fixtures/rollback` and
     `rxdb-rollback-sqlite.test.ts` in `packages/integration-tests`: a
     file opened by 17.5.0, then by 16.21.1 with 2.0.0 (0 orders seen, one
     sale rung), must reopen under 3.0.0 with every order field for field,
     no older record, and each pending order sent once.
  4. **What recovers the rollback's sale** is `addPosOrderCollection`'s
     own open path: it adds the collection without `autoMigrate` and
     starts and awaits the migration directly. RxDB 17.5's
     `startMigration()` ignores the stored status, while
     `migratePromise()` (the `autoMigrate` path) trusts a leftover
     `DONE`. The status reset before each migrating open keeps the
     migration status record truthful for the new run: RxDB overwrites
     only `count.total` and counts `handled` on from the stored value.
     Measured on 2026-09-30: with RxDB's `autoMigrate` open, `order-0102`
     is left behind; with the status reset removed the orders still
     recover, but the status record carries over (`handled` 3 of 2), and
     "after a rollback to the version-N app" in `open.test-helper.ts`
     pins it (Front desk, 2026-09-30). Apps open `pos_orders` only
     through `addPosOrderCollection`.
- **Consequences:**
  - The changeset's upgrade notes and `@tallyui/storage-sqlite`'s README
    say this in the apps' terms, with the worker and version pins.
  - The device release gate is
    [#242](https://github.com/TallyUI/tallyui/issues/242): no app release
    on 17.5.0 storage until the upgrade is proven on the device storages.
  - The next rollback should be loud:
    [#243](https://github.com/TallyUI/tallyui/issues/243) has
    `addPosOrderCollection` refuse with a coded error when a newer
    `pos_orders` version is stored.
  - **Version 5** (`sentVersion` at the first send, #286) is one-way
    too: a version-4 build shows no orders. A 2.0.0 till (a v2 store)
    migrates in one open. A main build rolled back to 2.0.0 holds v2
    and v4 stores: the first open rejects DM4, and the reopen recovers
    every order (`rxdb-rollback-sqlite.test.ts`).
  - **Version 6** (`taxRounding`, the strategy each sale's figures were
    computed with, #287) is one-way like version 5: a version-5 build
    shows no orders. Its migration records `per_order` +
    `half_away_from_zero` on every older sale, the only rounding any
    earlier build used. 3.0.0 isn't released yet, so version 6 ships in
    it, and #242's OPFS upgrade proof is rerun against version 6 before
    3.0.0 ships.
  - Parked sales live in a collection each app supplies
    (`draftsCollection`); TallyUI's fixtures prove `pos_orders` only.

## ADR-070 Strict command payloads, a batch limit, and declared fields

- **Date:** 2026-09-30 · **Status:** Accepted (Front desk rulings for both
  backends, 2026-09-30) · **Source:** the medusapos and vendurepos workers,
  and a second opinion from Codex · **Amends:** ADR-038 (the transport and
  the payload)
- **Context:** the contract said nothing about fields a server does not
  know, or about what a batch over the limit is answered, and the two
  backends had drifted. medusapos pinned leniency
  (`payload-shape.unit.spec.ts:128`, which now changes); vendurepos wrote
  its own rule (its ADR 0002 §5). A till already treats versions as the
  gate for new fields: `@tallyui/pos` 2.0.0 sends `order.create` version 2
  exactly when a line has `discountMinor > 0`
  (`packages/pos/src/pos-order/command.ts:12` at that tag).
- **Decision (1), unknown fields are refused:**
  - A server refuses a command that carries a field its declared protocol
    version does not know (ruling 17). The answer is `invalid_payload`,
    naming the full path (for example `lines[2].discountMinr`), and the
    check covers every object in every command type: the top level,
    `lines[]`, `payments[]`, `customer`, and each register payload.
  - A field that belongs to a later version is refused in an earlier one,
    naming the version it requires.
  - Every new field needs a version bump. So a field that changes what the
    customer pays, or what stock moves, reaches an older server only in a
    version it refuses, never one it quietly ignores.
  - Keys are free only where the contract declares a map. Today those are
    `counted` and `tillExpected` in the register commands, with integer
    values in minor units; a map's keys are data and are checked by that
    map's own rule. Each key of `counted` and `tillExpected` is a payment
    method the contract declares for the command's version, the same
    vocabulary a sale's payments use; it is not store configuration. An
    unknown key is refused as `invalid_payload` naming the full path; one
    that a later version declares is refused naming the version it needs.
    Every other object accepts only the fields its version names.
  - Today (read on each main branch, 2026-09-30) both backends refuse an
    unknown field; only medusapos refuses an unknown map key:
    - TallyUI core's `payloadShapeErrors` and `registerPayloadErrors`
      accept unknown fields (`register-payload-shape.ts:1`: "Unknown
      top-level keys are allowed"); `precheckCommand` refuses only the
      version-gated fields. Strict per-version fields will come in
      TallyUI #255.
    - medusapos refuses an unknown field as `<path>: unknown field for
      order.create version <n>`, and a later-version field as `<path>:
      requires version <m>`, for every command and the envelope
      (`packages/medusa-plugin/src/workflows/tally-order-create/`
      `payload-shape.ts:19-21,38`; medusapos/app#137, merged as ccb3311).
      The register commands word it differently, naming the top-level key
      and the command type: `<key>: unknown field for <type> version 1`
      (`tally-register-command/payload-shape.ts:37`).
      Before that it refused only the fields a later version declares;
      ADR-065's "medusapos is strict (#62)" meant that version gate.
    - vendurepos refuses an unknown field as `<path>: unknown field in
      order.create version <n>`, and a later-version field as `<path>:
      requires order.create version <m>, command is version <n>`
      (`packages/vendure-plugin/src/service/strict-shape.ts:35-36`,
      vendurepos/app#36).
    - For the map keys, medusapos accepts only `cash` and `external`
      (`PaymentMethodKind`), refusing any other key by its full path
      (`tally-register-command/payload-shape.ts:23-24,54`; medusapos/app#137).
      Core's `registerPayloadErrors` still requires only an object with
      non-empty keys and safe-integer values (and no NUL in a key); checking
      the key against the declared methods will be built in TallyUI #256.
      vendurepos has no register commands yet (its M6).
  - Why: a misspelled optional money field from a buggy till must be refused
    in plain sight, not ignored in silence. Refused, the sale stays on the
    till and nothing is lost. Ignored, the till and the server would
    disagree about the price.
- **What the till does with that refusal:**
  - The result is final for that command id: the outbox marks the order
    `rejected` and never retries it by itself, so there is no loop
    (`packages/pos/src/outbox/order-outbox.ts`, where a result is written).
  - The order shows under "Needs attention" with the error's code and
    message, and a Retry button (`OrdersList`). Retry is the cashier's
    choice and sends the order again under a new command id (`requeue()`).
    An `idempotency_mismatch` gets no Retry: it is reconciled by hand.
- **Decision (2), the batch limit:**
  - A batch holds at most 50 commands. A larger one is answered `413` with
    `{ code: 'batch_too_large', maxCommands, message }`, never `400`; the
    exact body is in ADR-038 and `@tallyui/core/server`'s `validateBatch`
    (#249).
  - The till's rules, the same as ADR-038's, describe what programme item
    55 will make the till do, not what it does today: a till never sends
    more than the server's limit. On a `413` it halves the batch and sends
    again, using `maxCommands` from the body when it is present; a `413`
    without the code (a proxy or a body-size limit) is handled the same
    way. When a batch of one is still answered `413`, that order is shown
    as refused because it is too large for the store to accept, and the
    orders behind it are sent. A `413` never marks an order as poisoned and
    never holds up the queue.
  - A body over the server's size limit is answered `413` with
    `{ code: 'body_too_large', maxBytes, message }`, never
    `invalid_payload` (ruling 20). Under item 55 the till treats it as it
    treats `batch_too_large`: it halves the batch and sends again, and a
    single order that is still too large is shown as refused. The size
    limit belongs to each backend's body parser; `validateBatch` receives
    a parsed body and does not check it.
  - Today, per code (read on each main branch, 2026-09-30):
    - **vendurepos** sends `batch_too_large` with `maxCommands`
      (`packages/vendure-plugin/src/api/commands.controller.ts:23`), and
      `body_too_large` with `maxBytes: 1048576` for a body over its 1 MB
      limit, with or without `Content-Length` (`plugin.ts:27`, `:49`;
      vendurepos/app#39).
    - **medusapos** sends `batch_too_large` with `maxCommands` for more
      than 50 commands (`packages/medusa-plugin/src/api/tally/v1/`
      `commands/process.ts:31`), and `body_too_large` with
      `maxBytes: 1048576` for a body over its 1 MB limit
      (`src/api/middlewares.ts:15`); both limits are constants in
      `process.ts:17-19` (medusapos/app#134).
  - Today the outbox sends at most 10 per batch, and a `413` is `refused`:
    sending pauses and no order changes until the outbox is next flushed,
    for example by the next sale (`OutboxState.refused`). So one oversized
    order, or a proxy's body-size limit, holds up every later sale. Meeting
    the rules above is programme item 55, sequenced after item 24 because
    it shares its machinery (isolating one order and letting the rest
    through). Its acceptance covers `body_too_large` as well as
    `batch_too_large`.
- **Decision (3), a declared field is honoured or refused, never ignored**
  (ruling 19):
  - A field the contract declares, in a version the command declares, is
    either acted on by the server or refused by name.
  - "A declared field is honoured or refused, never ignored" governs
    instruction fields, those that ask the server to do something
    different (where stock comes from, which customer, which price).
    Informational fields are the till's own record (`title`,
    `subtotalMinor`, `taxMinor`, `deviceId`, `attempt`). A server may
    leave them unused, and never refuses a command because they differ
    from its own computation. A command whose own figures contradict each
    other, or carries a malformed value, is malformed and is refused as
    `invalid_payload` (version 3: `taxMinor` against `display.taxMinor`
    and the `taxByRate` sum); that is a check of the command, not of the
    server's view of it. The contract lists each declared field with its
    kind in [contract/field-kinds.md](contract/field-kinds.md) (#262); a
    new field states its kind there when it is added.
  - **An instruction the server can't carry out** (Front desk,
    2026-09-30). A refusal is for a problem that would make every sale
    from this till fail until the store is fixed (a stock location, a
    sales channel), so it is noticed at once and the retry applies. A
    problem with one sale's own references (a customer unknown, deleted
    or in another channel) never holds the sale: the sale is kept as a
    guest sale with a `customer_ignored` warning naming the id, because a
    sale stuck in an outbox for days is worse.
    - **Amendment (2026-09-30, Front desk; #266):** `CommandWarning`
      gains `{ code: 'customer_ignored'; customerId: string }`, the id the
      till sent (1 to 64 characters), for a customer unknown, deleted or
      in another channel; additive under ADR-038.
  - For money the server's computation is authoritative; what a backend
    does when the till's amounts differ from its own is stated per
    backend, from its code today, with an issue cited where a difference
    is accepted silently:
    - **medusapos** (`packages/medusa-plugin/src/workflows/`
      `tally-order-create/plan.ts` on main) prices each line from the
      till's own `unitPriceMinor`, tax mode and line discount, as a custom
      price plus a "POS discount" adjustment (:156-162); tax and totals
      are then Medusa's own. The till's `subtotalMinor`, `taxMinor` and
      `discountMinor` are kept unchanged as the fiscal record in
      `metadata.tally_pos_totals` (:136-146) and never compared, so a
      difference there passes silently (medusapos/app#133). A
      `totalMinor` that differs from Medusa's total is accepted with a
      `total_mismatch` warning (:179-180), and the payment collection is
      charged exactly the till's `totalMinor` (:110). Payments that sum
      to less than `totalMinor` are a stored `underpaid` rejection
      (:99-101), and a line discount above its line amount is
      `invalid_quantity` (:76-77); overpayment is accepted.
    - **vendurepos** (`packages/vendure-plugin/src/` on main) compares
      `totalMinor` in every version: Vendure's total is bridged to it by
      a `POS rounding` surcharge, and the result carries a
      `total_mismatch` warning (`service/order-create.service.ts:672-679`).
      In versions 1 and 2 it is the only amount compared: `subtotalMinor`
      and `taxMinor` are only type- and range-checked, so a difference
      from the server's subtotal or tax passes silently, with no warning
      and nothing stored (vendurepos/app#38). In version 3, `taxMinor`
      must also equal `display.taxMinor` and the sum of
      `taxByRate[].taxMinor` (`vendored/fiscal-figures.ts:93-95`), and
      each rate's tax is compared with Vendure's; a difference beyond
      the rounding tolerance gives a `tax_rate_mismatch` warning
      (`order-create.service.ts:681-697`). Version 3 `subtotalMinor` is
      only range-checked, as before. vendurepos's ADR 0002 §5
      (`docs/adr/0002-order-path-vendure-plugin.md`) lists every declared
      `order.create` field with its kind (vendurepos/app#36).
    - One warning for these differences, with each field's two values,
      is settled in core (#257); both backends follow it.
      - **Amendment (2026-09-30, Front desk; #257):** `CommandWarning`
        gains `{ code: 'figures_mismatch'; fields: Array<{ field:
        'subtotalMinor' | 'taxMinor' | 'discountMinor'; tillMinor:
        number; serverMinor: number }> }`: one warning per sale, one
        entry per field that differs (non-empty, no field repeated, two
        different safe integers), never a refusal. `total_mismatch`
        stays as released; additive under ADR-038.
  - `payload.locationId` is the case that prompted it (checked with both
    workers on 2026-09-30):
    - **vendurepos** refuses it with `invalid_payload`
      (`payload.locationId: not supported by this server yet`) until a
      ruling says how it is honoured (vendurepos/app#35)
      (`service/strict-shape.ts:49`, vendurepos/app#36).
    - **medusapos** honours it today: the payload's location comes first,
      then the plugin option, then the sales channel's first location. An
      unknown location, or one not assigned to the sale's sales channel,
      is answered with an unstored `store_configuration` naming
      `payload.locationId` (`packages/medusa-plugin/src/workflows/`
      `tally-order-create/run.ts:47-60`, medusapos/app#130). That code
      fits because it is a fact about the store, and the merchant can put
      it right.
- **Consequences:**
  - Both plugins refuse unknown fields with the path named
    (vendurepos/app#36, medusapos/app#137). TallyUI core's shared checks
    will do the same (#255), so a backend built on them is strict by
    default.
  - A new optional field in `order.create` always comes with a version bump
    and `precheckCommand`'s version checks, as `discountMinor` (version 2)
    and `display`/`taxByRate` (version 3) already did.

## ADR-071 Tax rounding follows the store (a capability)

- **Date:** 2026-09-30 · **Status:** Accepted (the Front desk's ruling on
  #287, 2026-09-30) · **Relates to:** ADR-062 (capabilities), ADR-063
  (display figures)
- **Context:**
  - The till rounded tax once per order, half away from zero. Not every
    backend does.
  - vendurepos measured 9,680 real orders against Vendure 3.7.3
    (vendurepos/app#38, comment 5904115438):
    - Vendure's default strategy rounds tax per line;
    - its `OrderLevelTaxCalculationStrategy` rounds once per rate
      group, keyed by the rate's name and value, and first rounds each
      line's net when prices include tax;
    - the till's tax differed from the store's by 1 to 3 minor units on
      13 to 60% of multi-line sales.
  - A till following the store's strategy matched real Vendure on all
    1,420 undiscounted baskets, in each mode.
  - Medusa rounds per order, like the till: 0 differences in 340,230
    sales.
- **Decision:**
  - **It's a capability, not an `order.create` version.** The strategy
    changes the till's own figures, and a sale's figures are frozen at
    finalize, so a later change of strategy never rewrites a sale. The
    envelope and its versions don't change.
  - **The shape** (`@tallyui/core`'s `ServerCapabilities`):

    ```ts
    taxRounding?:
      | { granularity: 'per_order' | 'per_line_items' | 'per_rate_group_items'; mode: 'half_away_from_zero' | 'half_up' }
      | { granularity: 'custom' };
    ```

  - **Absent** means an older server: `per_order`, `half_away_from_zero`,
    today's behaviour.
  - **No flags.** Each granularity's algorithm is written out exactly in
    `docs/contract/field-kinds.md` ("Store rounding strategies"), from
    Vendure's code with file:line. A store that needs a different
    algorithm gets a new granularity name, and a new mode is a docs and
    code change, not a version.
  - **Each discount is its own item (Front desk ruling, 2026-09-30).**
    The vendurepos plugin posts each discounted line undiscounted, plus
    its `discountMinor` as a negative surcharge, and Vendure rounds the
    two separately. So the Vendure granularities are `per_line_items`
    and `per_rate_group_items`. On vendurepos's 1,000 discounted
    baskets per cell, they differ from Vendure in 0 baskets, with half
    up.
  - **Plain `per_line` is dropped.** It folded each discount into its
    line's net. That matches no store's code on a discounted basket:
    387 and 290 of 1,000 differed.
  - **A Vendure store advertises `half_up`.**
  - **`half_up`** is there now because Vendure needs it: its
    `DefaultMoneyStrategy` is `Math.round`. It differs from half away
    from zero only on exact negative halves, such as a return.
  - **`custom`** is for a store whose rounding can't be described, such
    as a custom money or tax strategy. The till uses its defaults, and
    such a server never emits `figures_mismatch` for `subtotalMinor` or
    `taxMinor`.
  - **Rate identity.** `per_rate_group_items` groups by the rate's name, so
    the app maps each tax class (#288) to the backend's rate name
    (`TaxProvider`'s `rateCodes`). A line priced from its class then
    carries that name as its tax line's `code`.
  - **A new strategy is a new tax context**, so an idle sale restarts
    under it (`useSale`'s existing check). A sale in progress keeps the
    strategy it started with, and the order snapshot records it as
    `taxRounding`.
- **The sale's own record** (#287 job b): `finalizeOrder` records the
  strategy as `taxRounding` (`pos_orders` v6, never sent to the
  server), the default included, frozen with the figures. The Z report
  splits each sale by it and says when a session mixes strategies.
- **Known gap (Front desk ruling, 2026-09-30):** under Vendure's
  `per_rate_group_items`, inclusive lines can pay more or less than
  their shelf prices, and ADR-063's display has no row for that
  difference. The vendurepos plugin bridges it with an untaxed
  `TALLY-ROUNDING` surcharge; #310's row will be the receipt's
  explanation of that bridge. So
  under `per_rate_group_items` an order with any inclusive line, mixed orders
  included, keeps the default `per_order` figures and `taxByRate` rows
  for the whole order; the till logs one warning per tax context and
  never refuses the sale. All-exclusive orders follow Vendure's
  algorithm. Until the contract carries a display rounding row (#310),
  those stores see `figures_mismatch` on such baskets, as a warning,
  never a refusal.

## ADR-072 One order reference; the sale id on the stored order; split tender

- **Date:** 2026-10-06 · **Status:** Accepted (the Front desk's ruling on the
  Medusa POS demo walkthrough, 2026-10-06; split tender at vendurepos's
  request, vendurepos/app#122) · **Relates to:** ADR-052 (useSale and
  Receipt), ADR-039 (tenders above the total), ADR-069 (`pos_orders` is
  one-way)
- **Context:**
  - **No visitor could match a receipt to its Orders row** (demo walkthrough, bug 4):
    - The receipt printed the **sale** order's id ("Order 340537-1") and the sale's start time.
    - Orders printed the backend's display id ("#303") and the stored order's time.
    - `finalizeOrder` gives the stored `PosOrder` a fresh id and keeps no link to the sale's id.
  - **A sale takes one payment.** `useSale`'s `setTender` replaces `payments[0]`, so a till can't take part by card
    and the rest in cash. The order builder already sums any number of payments (`balanceDueMinor`,
    `changeDueMinor`). The `order.create` payload already carries `payments[]`, and `finalizeOrder` already copies
    every payment.
- **Decision 1, in 3.0.2: one reference, and it's the stored order's** (TallyUI #398).
  - **The receipt is the finalized order's record.** Given `posOrder` (useSale's receipt stage holds it),
    `Receipt` prints `orderReference(posOrder)` and the `PosOrder`'s `createdAt`. `orderReference` is the id's last
    8 characters, then ` · #<displayId>` once the store has one.
  - **Orders prints the same reference** on every row, local or synced.
  - **A receipt rendered without `posOrder`** (a preview before finalize) prints the sale id marked "(draft)". The
    printed or shared receipt after finalize never shows the sale id alone.
  - **Apps pass `posOrder`** at the 3.0.2 bump. No schema change.
- **Decision 2, in 3.1.0: the stored order keeps the sale's id** (`pos_orders` v7).
  - `PosOrder` gains an optional `saleId`, the sale order's id, set by `finalizeOrder`. It's for support
    traceability, from a draft or preview back to the stored order. It is never sent to the server and never printed.
  - Migration 7 is the identity: older orders have no `saleId`.
  - Like v5 and v6 (ADR-069), **v7 is one-way**. A till that opens 3.1.0 can't go back to 3.0.x. The 3.1.0 release
    notes say so, and the apps bump once for both changes in this ADR.
- **Decision 3, in 3.1.0: split tender** (additive, `useSale`).
  - **The API:**

    ```ts
    addTender(tender: { method: 'cash' | 'external'; amountMinor: number; reference?: string }): string | null; // payment id; null when refused
    removeTender(paymentId: string): void;
    ```

    The snapshot already has `order.payments` (each with `id`, `method`, `amountMinor`), `balanceDueMinor` and
    `changeDueMinor`.
  - **Change comes only from cash** (the Medusa and WCPOS convention):
    - An `external` tender is capped at the balance due when it's added. When nothing is due, it's refused
      (`null`).
    - A cash tender may exceed the balance due, and the excess is the change (ADR-039 lets the server accept a
      tender above the total).
    - So `changeDueMinor` only ever comes from cash.
    - **Amended 2026-11-22 (row 500):** a cash leg taken through `addTender` records the amount applied (at most the balance less payments in motion), the amount handed over (`tenderedMinor`) and its change (`changeMinor`, 0 included), so a later void leaves the paid figure and the cash held right; a cash `addTender` with nothing due is refused (`NOTHING_DUE`). `setTender`, old drafts and reopened legs keep the full amount handed over, and finalize nets them as before.
    - **Corrected 2026-11-22 (row 514):** reopened legs carry the stored, already netted amount (reopen.ts copies it with no `tenderedMinor`), not the full amount handed over. `changeDueMinor` now holds change only from legs without `tenderedMinor`, plus any refund due on store-held legs; change on a cash leg taken through `addTender` is that leg's `changeMinor`.
  - **The same per-payment rules as `setTender`:**
    - Refused while locked (saving), and `amountMinor` must be a positive integer.
    - A terminal reference that finalize would refuse is dropped and the payment kept, with the warning and a
      `payment_reference_dropped` local warning naming **that** payment. `useSale` tracks the dropped references
      as a set, not one id.
  - **`setTender` keeps its single-payment meaning for existing apps.** It replaces **all** payments with the one
    given (or none). `startTender('external')` still sets one card payment of the total.
    - **Amended 2026-11-22 (Front desk):** a taken leg (status `captured` with `takenAt`, or `voided` after capture) is never removed, only voided. `setTender`, `startTender` and `cancelTender` keep it, `removeTender` refuses it, and the cash to return is listed once each cash leg records its change (row to follow), as in WCPOS v2's cancel-payment view. A voided taken leg stays on the order as the record (on the sale; the completed order carries only the legs that count toward paid). Uncaptured legs (pending, authorized, failed, and `setTender`'s unstamped pre-filled leg) keep this decision. A resumed paid draft's parked live legs are held the same way until the sale resets (row 328 F3, #1208). A captured leg whose offered method cannot void it is kept, with no Cancel payment offered; the sale completes or parks. `newSale` refuses an unfinished sale holding a captured taken payment, as `closeSale` does.
    - **Amended 2026-11-22 (Front desk ruling, 2026-11-22; row 514):** on a reopened sale whose store-held legs cover the total, finalize refuses every till leg, so a till leg whose offered method cannot void it leaves the sale only able to park: for that case "the sale completes or parks" reads "the sale parks", and the till says so. The cash to return is each cash leg's own `amountMinor` (row 501, folded into row 514 as a component helper, with no public pos export); a leg without `tenderedMinor` is netted as finalize nets it. Known limitation, with no storage change: a gross cash leg in a draft saved before #1214, voided later, loses its change record, since its only record of the change handed back is the order's `changeDueMinor`. This only affects drafts saved before #1214. Where this departs from WCPOS v2: v2 keeps a sale with a refund-only leg in checkout, but here `park()` runs only from the cart, so the cancel-payment view ends with `cancelTender` (taken legs stay) and offers `tender-cancel-back` for an all-refund-only sale.
    - **Amended 2026-11-23 (Front desk rulings, 22-23 Nov; rows 516 and 517):** a leg resumed from a pre-4.2 draft that is captured but has no `takenAt` counts as taken, because the till cannot prove no money was taken, and treating it as untaken could lose a payment. While any taken leg is held, `openStoreOrder`, `resume` and the sale resets refuse with `SALE_PARTLY_PAID` and change nothing. A pre-4.2 leg already voided before the park carries no `takenAt` and is dropped, since it holds no money the till still has.
    - **Amended 2026-11-23 (Front desk, BUG 2):** a leg in motion (pending or authorized) is held too: setTender, startTender and cancelTender keep it, so Back never drops a card the terminal may still capture. Failed legs and setTender's unstamped pre-filled leg are still replaced.
    - **Amended 2026-12-24 (Front desk ruling, 2026-12-24, on #3249):** the amount `setTender` or `startTender('external')` fills in is never saved as a payment. A draft keeps it apart, as
      `enteredPayment`, and the draft's totals leave it out. When the sale is opened again, the till can't know whether that card was charged on a separate terminal, so the sale comes
      back unpaid and asks. `complete()` and every change are refused until the cashier answers with `settleEnteredPayment`. "Taken" records it then, in the session open then; "not
      taken" drops it. The parked sale can be discarded only with a manager's approval; it stays as a record with the entry, and the Z of that session names the sale without the
      amount. On a copy of a sale another order finished, the entry is matched like an untimed payment, but only with an order of the register that wrote the entry: when that order
      holds it, it is dropped and not recorded again. While the app runs, the live sale works as before. Limits: a draft an older version wrote still opens with the amount as paid; the
      entry is in no register figure until it is answered; when the order that holds the payment is first seen after "taken", the till says to give that money back.
    - **Amended 2026-12-28 (#3396):** `complete()` that fails because the till could not read (the stored orders, or whether earlier cash was given back) records the pre-filled payment
      as taken when it covers what is due, with the instant and session of the press; cash is recorded as `addTender` records it, with tendered and change. The cashier pressed Complete,
      so the money is confirmed. A refusal records nothing: there the cashier is told what to change first.
    - **Amended 2026-11-23 (Front desk, batch 11 rulings on money suspect S3):** a leg carries the session that took it (`Payment.sessionId`) and counts only on that session's Z. Q1 (a): "Money taken in a session belongs on that session's Z; a taken leg in the live cart is counted at close through liveSale", and is not counted again when the sale completes in a later session. Q2: `useRegisterSession`'s `drafts` and `liveSale` are required, not optional ("an app with no drafts passes ... null explicitly"; a major for `@tallyui/pos`). A pending or authorized leg is stamped with its session at capture, not when it is added.
    - **Amended 2026-11-23 (Front desk, #1273 ruling: A):** "close and count refuse while a completion is saving; liveSale returns { takenLegs, saving }. One condition, with its own failing test: `saving` must always end. A save that hangs must time out or fail into a state the cashier can act on (retry or set down), so a hung save can never leave a register that cannot be closed for the rest of the day; the refusal message says what to do. If today's code has no bound on the save, add it in this lap and say so in READY."
    - **Amended 2026-12-29 (#3490 item 1):** `startCounting` and `closeSession` also refuse with `RegisterSaleSavingError` while any till of this app run is completing a sale of the current session, also a till that has left the screen. The hold ends with the save, or after 60 seconds (less when `saveTimeoutMs` is less), counted from the press on Complete and again from the start of the save, so a hung save never keeps the register open. While the till is on the screen it also ends as soon as the store check (`isStored`) finds the order stored; a till that has left no longer asks. A till whose own screen still shows that sale goes on refusing until the cashier presses Continue, unless the save or a retry succeeds first. What remains: an order that lands after the limit and after the close is not on that closure's sales total.
    - **Amended 2026-12-16 (Front desk, #1357 U3 ruling):** one sale counts once on the session figures and the Z: its stored order (by `saleId`) first, then the live sale, then its draft (by draft id). `registerView()` carries `saleId`; `countEachSaleOnce` in `register/expected.ts` applies the rule for `writeClosure` and `useRegisterSession`.
    - **Amended 2026-12-03 (#1702; Front desk rulings Q-a and Q-e, 3 Dec):** a per-item pick rides on a terminal leg. `collectTerminalLeg` takes `units` and records them on the pending leg through `addTender`, which checks them as it does for a manual leg. The leg holds them while it is pending, authorized or captured, and frees them when it fails or is voided. The tender pane sends the pick. After a decline or a cancel it puts the pick back, re-clamped to what is unpaid, so Try again never sends more than the restored pick and Choose another way shows the same picks (Q-a; v2 clears the picks at the press instead). An under- or over-charged leg stays pending and keeps its units until it is resolved. If a ruling ever lets the till accept a partial reader charge, the accepted leg drops its units and becomes an amount-only leg (Q-e), so a short charge never holds goods it did not pay for.
    - **Amended 2026-12-28 (#3396):** The page tracks a sale by id until both the completion attempt and its save end, even after the till unmounts. A new till waits up to 60 seconds before checking the live draft again and parks a sale still saving. Until the save ends, that parked sale cannot be resumed, completed, reopened or discarded. The till that started the save can still retry it while it is on screen.
    - **Amended 2026-12-28 (#3396):** When autosave applies, the stored copy of a resumed sale becomes its live draft in one write. The till retries failed writes while the sale is open, and tries once more on unmount when a failed write is outstanding. While the session is missing, a sale with a payment of its own, whatever that payment's status, goes on being stored in the live copy it already has, under the session and register that copy carries. Two collections count as the same storage when the names of the database and the collection are the same, so a database closed and opened again in the page holds the same copy, and each store needs a database name of its own (amended 2026-12-29, #3510). A sale that the till has not yet tried to store under a session waits for one, and the live copy of a sale without a payment of its own is removed. A payment taken while the session is missing carries no session, so until the sale is completed it is in no session's expected cash. When a session is in force again, the sale is stored under it. A till that starts waits up to 60 seconds for the last till's writes before it reads the stored copies. The live draft of a sale that is open in a mounted till belongs to that till: another till does not park it at startup, and resuming, discarding or deleting it answers as if there were no copy. If every write fails until the page closes, the stored copy is older than the sale and can bring back a cancelled payment as held.
    - **Amended 2026-12-30 (#3591):** `resume()` of a live draft while there is no session keeps the stored copy when the sale holds a payment of its own or an amount entered but not completed. The copy stays under the session and register its `live` record names (the till's register when it names none). Before, the draft was removed and the payment was only in memory. A live draft without either, and a parked sale, also one marked `unfinished`, are still taken out when resumed without a session, and so is every draft with `autosave: false` (for a parked sale with money, changed by #3606 below).
    - **Amended 2026-12-30 (#3606):** a parked sale that holds a payment of its own or an amount entered but not completed keeps its stored copy too when it is resumed without a session. The copy stays a parked sale, with `parkedBy` and `unfinished` as they were, and has an `open` mark (`{ at }`). Every change of the sale is written to it, also after its last payment is cancelled or the entered amount is answered "not taken": cash taken next must be stored too. While a till holds the sale open, and while that till's last write still runs, no reader lists, resumes, deletes or discards the copy. After a reload no till holds it, so it is on the parked list again with its payments. Parking the sale again writes an ordinary parked sale. When a session opens, the copy becomes that session's live draft; a sale without a payment left that autosave does not save under a session (no lines, or no `orders`) has its copy removed instead. When the sale is finished the copy is removed at once, not when the receipt is left; if that fails it is marked as left, as after `newSale()`. The till that finished the sale tries the removal again once the receipt is left, as long as that till stays on screen; closed from the receipt, it does not try again. After that the next till in the same page, when it has `orders` and a session, removes a leftover live draft without a question, so a card payment in progress that only this copy still names is no longer shown. A left live draft stays stored, out of the lists, while there is no session. The mark of a left copy is in memory: when the removal fails, or the app stops between storing the order and removing the copy, the sale can be listed again after a restart (what the next till does with such a copy: #3627 below). A parked sale without a payment or an entered amount, and any draft with `autosave: false`, are taken out as before.
    - **Amended 2026-12-31 (#3627 items 4, 5 and 10):** a till that starts with `drafts` and `orders`, with or without a session and not with `autosave: false`, also checks the stored copies with an `open` mark that no mounted till holds. A discard a manager approved keeps the mark in its record, and is never checked or removed: the closing report reads it. Before it checks, the till waits, up to 60 seconds each, for the last writes of tills that left and for completions still running. A copy marked as left is removed. Any other is removed only when another stored order has its `saleId`, no entered amount is unmatched and those orders hold every payment of the copy, and only if its stored data is still what was checked. A copy that fails one of these, or whose check or removal fails, stays on the parked list, and `resume()` asks again. `resume()` now looks up a store order too when its copy has the `open` mark: it refuses while `orders` is `null` or cannot be read, removes the copy of a finished one and says so, and refuses with `SALE_FINISHED_ELSEWHERE_STORE_ORDER`, or with `PARKED_SALE_UNCHECKED` while a payment is in progress, when the finished order does not hold all of its payments, because `complete()` would not look for that order again. The till remembers which collection the copy is in: finishing and New sale mark and remove it there, also when the app has since passed another collection or none. The register's expected cash is not touched by any of this. Limits: without `orders` nothing is checked, so the finished sale stays listed, opens, and could be paid again; a store order's copy without the mark is not looked up, as before; a removal in a collection the app no longer passes is tried once, and after that only a till that starts with that collection and `orders`, without `autosave: false`, removes the copy (a copy with the `live` mark of a session needs a till with a session); a store order's copy with the `open` mark and a card payment still pending can be neither opened nor discarded when its finished order lacks any of the copy's payments; when a session opens after the app switched `drafts`, the sale is stored in the new collection and the old copy is found only by a till that starts with the old one. When the copy of a finished store order holds captured money that order lacks, and no payment in motion, `resume()` refuses with `SALE_FINISHED_ELSEWHERE_STORE_ORDER` instead of `PARKED_SALE_UNCHECKED` (#3630 item 3), and a manager discards the copy from the parked list. No app may turn on `openStoreOrder` until a leftover copy with a pending card payment can be opened or discarded (#3630 item 4).
    - **Amended 2026-12-31 (#2898):** a sale without a stored copy of its own that holds a payment of its own, or an entered amount, while no session is open is stored as an `open` copy, stamped with the cashier as `park()` does. Until now it was stored nowhere, so a failed save and a page load left cash in the drawer with no record. A home remembered from an earlier sale does not count as this sale's own. It needs `drafts` and `orders`: without `orders` the till cannot see that a stored order already finished the sale, and a copy left by a stop between the save and the removal could be saved as a second order. When a session opens, the copy becomes that session's `live` copy; the payment stays one taken without a session. The start-up check of `open` copies now also names each copy it leaves on the parked list in `demoted`, as `'card-payment'` when it holds a payment the till cannot restore, else `'not-restored'`. It names a copy once per page load, and waits for a resume in flight. No figure of a closing report changes: such a payment was already named under "taken without a register session" when a copy existed, in no takings and not in expected cash. Limits: an app without `orders` keeps the gap; nothing is stored when the write itself fails too; a payment taken while `drafts` is missing is stored only at the next change of the sale once `drafts` is there, with a session as well as without, so a page load before that leaves its cash without a record; the sale is not reopened by itself; a sale is still not stored without a session until a payment is filled in, and it then stays stored when the cashier goes back without taking it; the notice also counts a sale another cashier left, which a list of only one's own sales hides; when a session opens and closes during such a sale, the copy is that session's live copy and is not listed until the next session opens; the notice comes back at each page load until the sale is resumed, finished or discarded; discarding needs a manager approval and an open session, so a till that never opens one resumes the sale and finishes it or cancels its cash; an app whose parked list leaves out copies with the `open` mark shows the notice for a sale its list hides.
    - **Amended 2026-12-28 (#3396):** `newSale()` answers `null` when it left the sale and the refusal sentence when it did not. A sale left this way is remembered for the page until its live draft is gone: restore, resume, delete, discard, reopening a refused order and `holdsStoreOrder` treat that draft as if there were no copy, and the till tries the removal again until it succeeds. The register, its expected cash and the Z report still count it until it is gone. The mark goes by the names of the database and the collection, so it outlives a database that is closed and opened again in the page. Resuming a copy the app parked under the same id ends the mark, and so does opening the same store order again. Limits: a page reload before the removal forgets the mark, so the live draft can be restored beside an app's own copy, or beside the same store order opened again meanwhile; a copy the app stores under an id of its own is unknown to the till; when New sale is pressed after the app has switched `drafts` to another database and the sale has been stored there too, the copy in the first one stays unmarked and in place, so a later till can restore it (#3510 item 10; until the #3627 amendment above also without a second copy); an unpaid cart that has no copy of its own to keep is not marked (the cashier emptied it, its session went away, or autosave was switched off), so its old copy can come back when that removal failed, with the payments it held then.
  - **`complete()` stays gated on `balanceDueMinor === 0`.**
  - **No schema change for split tender itself:** `PosOrder.payments[]` and the payload already carry several. The
    receipt already lists each payment and the change.
- **Versioning:** 3.0.2 is a patch (Decision 1 and the other demo fixes). 3.1.0 is a minor: an additive API and an
  optional stored field, with v7's one-way storage noted.

## ADR-073 The WooCommerce order transport pushes paid orders to WCPOS 1.10.x

- **Date:** 2026-10-06 · **Status:** Accepted (front desk assignment G3, for the
  WooCommerce app's M3, a cash sale) · **Relates to:** ADR-052 (the order outbox),
  ADR-038 (command results), ADR-072
- **Context:**
  - The order outbox sends `order.create` commands through a `CommandTransport`. Medusa and Vendure have
    TallyUI's command endpoint in their plugins. WooCommerce stores run the released WCPOS plugin (1.10.x), which
    has no command endpoint.
  - **The WooCommerce lane's spike** (`M3-spike-paid-push.md`, 2026-10-06, against 1.10.20) proved that
    `POST wcpos/v2/push/orders` accepts an already-paid cash order:
    - the envelope is `{ mutationId, operation: 'create', collection: 'orders', recordId, baseRevision: null, payload }`;
    - the answer is 201 `{ document, currentRevision }`;
    - the order is created `completed` and paid, with stock decremented once;
    - a replay with the same `mutationId` returns the same order.
  - `Pos_Uuid::is_uuid` checks only the uuid **format**, so TallyUI's UUIDv7 ids qualify.
  - On a line, WooCommerce resolves the product from `variation_id`, then `product_id`. The plugin drops `sku` from
    product lines.
- **Decision:** `@tallyui/connector-woocommerce` exports `createWooCommandTransport(options)`, a `CommandTransport` for
  `order.create`.
  - **One request per command, in batch order.**
    - `mutationId` is the command id, `recordId` is the payload's `clientOrderId`, and the order's
      `_woocommerce_pos_uuid` meta equals `recordId` (the plugin refuses a disagreement with 422).
    - After some commands have answered, a 401, network failure or 5xx returns the results so far. The outbox
      leaves the rest pending, because it matches results by command id.
  - **The order payload:**
    - `status: 'completed'`, `set_paid: true`, `currency`.
    - One `line_items` entry per line:
      - `product_id` is the line's `variantId`, which for a simple product is its product id; WooCommerce also
        resolves a variation from its own id. Verify on the dev store before variation lines are demoed.
      - `quantity`.
      - `subtotal` is `unitPriceMinor × quantity` and `total` is that minus `discountMinor`, both as major-unit
        strings at the currency's exponent. The till's price is what WooCommerce records.
    - `customer_id` from `customer.customerId`, and `billing.email` from `customer.email`, when present.
  - **Payments:** one payment, `cash` → `pos_cash` "Cash". The `external` mapping (`pos_card`) is written but not
    proven, so it's verified on the dev store before it's relied on. **More than one payment is rejected**
    (`invalid_payload`) until split tender (ADR-072, 3.1.0) defines how WooCommerce records it.
  - **Tax:** WooCommerce computes an order's tax itself from net line totals. `OrderCreateLine` carries no per-line
    rate, so the transport can't derive net totals for tax-inclusive lines. An order with `pricesIncludeTax`, or
    any `taxInclusive` line, is rejected with `unsupported_tax_mode` (the existing refusal sentence). Tax-exclusive
    and untaxed stores are supported. When WooCommerce's total differs from the till's, the result carries
    `total_mismatch` (a warning, never a refusal).
  - **Results:**
    - **201 or 200:** `applied`, with `serverRefs` `{ orderId: String(document.id), displayId: String(document.number ?? document.id), totalMinor }`.
    - **`wcpos_insufficient_stock`:** `rejected` `insufficient_stock`.
    - **Other 400 or 422:** `rejected` `invalid_payload`.
    - **401:** `unauthorized`.
    - **403, 413 or 415:** `refused`.
    - **404, 409, 5xx, network or timeout:** `retry` (honouring `Retry-After`).
- **Not decided here:** inclusive-tax stores (they need per-line rates in the payload), split tender, and the
  register commands (WooCommerce has no register endpoint in 1.10.x).

## ADR-074 Medusa catalogue pull: 250 per page, price calls in parallel, stock stays on the document

- **Date:** 2026-10-06 · **Status:** Accepted (front desk assignment, option 2b of the medusapos sizing) ·
  **Amends:** ADR-035 (page size) · **Relates to:** ADR-060 (stock reconcile, D2b calculated prices)
- **Context:**
  - The medusapos lane measured the live demo's first sync (`medusapos-sync-perf-2026-10-06.md`; 1,956 products,
    `@tallyui/*` 3.0.0, medians of three fresh-browser runs): the first tile at **5.15 s** and "Up to date" at **14.74 s**.
    - Admin product pages are 68% of that, at 2.2–2.9 s per 500-product page; the server serialises them.
    - The 21 sequential store-API price calls are 21%.
    - The browser main thread is 95% idle.
  - ADR-035 kept pages at 100 on a local dev store. Commit `2ecaa36` (2026-09-28) moved to 500 without an ADR.
  - **Whole catalogue on the demo, by page size:** 100 → 8.37 s, **250 → 8.05 s**, 500 → 9.67 s. A single 250-page
    answers in about 1 s, against 2.4–2.9 s at 500.
  - **Price calls:** a page's 5 price calls took 0.64–0.69 s sequentially and 0.32–0.33 s in parallel. They didn't
    slow a concurrent admin page.
- **Decision:**
  1. **`MEDUSA_PULL_BATCH_SIZE` is 250.** This supersedes ADR-035's 100 and records the 500 interim.
  2. **`withCalculatedPrices` runs its chunk requests up to 3 at a time** (`STORE_PRICE_CONCURRENCY`).
     - The result is unchanged: responses are applied in chunk order.
     - It is still all-or-nothing: one failed request fails the call, so no half-priced document is delivered.
     - This applies to the pull, the variant feed and `fetchByIds` alike.
  3. **No prefetch of the next admin page.** A pull call returns one page, and `combinePullAdapters` runs the product,
     variant and reconcile feeds strictly in turn, so that a fetch made before another feed's newer write can't land
     after it (ADR-060). A page fetched during the previous call's pricing would cross that line. Parallel price calls
     take most of the same time off the critical path without it.
  4. **The inventory fields stay in `MEDUSA_PRODUCT_FIELDS`.** They cost about 0.33 s of server time per 500 products,
     but they carry the stock:
     - The stock overlay can only update `inventory_items` that the replicated document already has, matched by
       `inventory_item_id` (`reconcile/stock.ts`).
     - Without the fields, every managed variant reads `unknown` until a stock pass.
     - Apps that don't run `startStockReconcile` (the demo app among them) would lose stock badges entirely.
     - Revisit this only together with an overlay that can add levels to a document that has none.
- **Stock freshness (the "5-minute" overlay):**
  - Medusa inventory changes never bump a product's `updated_at` (ADR-060), so stock reaches the till only through
    stock passes: every `intervalMs` (default 5 minutes), plus whenever the app calls `reconcileStock()`.
  - The library already folds such calls into a running pass.
  - So the fix for a stale badge belongs in the app's wiring, not in this connector. Call `reconcileStock()`:
    - after first paint;
    - when a sale's order is applied or refused for stock;
    - on foreground;
    - optionally with a shorter `intervalMs` for a busy demo.
  - The integration docs already say so.
- **Expected effect** (inferred, to be re-measured on the demo with the same script after the apps take this release):
  - about 1.4 s off "Up to date" from the page size, and about 2 s off the first tile;
  - about 1.3 s more from the parallel price calls.

## ADR-075 Fee, shipping and custom lines; `order.create` version 5; `pos_orders` version 8

- **Date:** 2026-10-06 · **Status:** Accepted (the front desk's ruling on #428, 2026-10-06; assignment G5b, from
  the WooCommerce lane's M5 survey) · **Relates to:** ADR-062 (order discounts allocated per line), ADR-063 and ADR-065 (display figures, v3),
  ADR-069 (`pos_orders` one-way), ADR-070 (strict payloads: every new field is a version bump), ADR-073 (the
  WooCommerce transport)
- **Context:**
  - A till must add a **fee** (bag charge, service charge), a **shipping** charge (a phone order delivered later),
    and a **custom line** (an item not in the catalogue, sold at a typed price).
  - Today an order has only catalogue product lines. `addLine` needs a `productId` and merges equal lines. Every
    `LineItem` takes a share of the order discounts and has a display row, and `order.create` lines need a
    `variantId`.
  - WCPOS 1.10.x takes:
    - `fee_lines {name, total, tax_class, tax_status}`;
    - `shipping_lines {method_id, method_title, total}`, with tax computed by WooCommerce at the store's shipping
      tax class;
    - a misc product as `product_id: 0` with `_woocommerce_pos_data` item meta.
  - Medusa and Vendure have shipping methods and custom (non-variant) line items. Vendure also has surcharges.
- **Decision:**
  1. **Fees and shipping are their own arrays on the order, not `LineItem`s.**
     - `Order.fees: FeeLine[]` and `Order.shipping: ShippingLine[]`, each:
       `{ id, name, amountMinor (integer >= 0, in the order's tax mode), taxClass?, taxStatus: 'taxable' | 'none', taxLines, netMinor, taxMicros }`.
       A shipping line also has an optional `methodId`.
     - **Order discounts never apply to them.** ADR-062's allocation stays over product lines only, as WooCommerce's
       manual discounts and coupons do.
     - Their tax uses the same `TaxContext.getTaxRatePpm(taxClass)` and rounding as a product line. `taxStatus: 'none'`
       taxes them at 0.
     - **Totals:** `subtotalMinor` stays the product lines'. `totalMinor` adds the fees' and shipping's net and
       (exclusive) tax. `taxMinor` includes their tax.
     - **Display:** `display.fees[]` and `display.shipping[]` rows (`{ id, name, amountMinor }`), with the same
       residue rules. The receipt shows them below the subtotal, before tax.
     - **Builder methods** (and the same on `useSale`, returning a refusal or `null`): `addFee`, `updateFee`,
       `removeFee`, `addShipping`, `updateShipping`, `removeShipping`.
     - A negative fee is refused; a discount or a coupon is the way to lower a total.
  2. **A custom line is a product line marked custom.**
     - `useSale().addCustomLine({ name, priceMinor, quantity?, taxClass?, taxStatus?, sku? })` adds a `LineItem` with
       `custom: true`, a synthetic `productId` of `custom:<uuidv7>` (so it never merges with another line) and no
       `variantId`.
     - It takes discounts and its order-discount share like any line. `taxStatus: 'none'` taxes it at 0.
  3. **`order.create` version 5** carries them.
     - The payload gains `fees?: { clientFeeId, name, amountMinor, taxClass?, taxStatus, taxMinor }[]` and
       `shipping?: { clientShippingId, name, methodId?, amountMinor, taxClass?, taxStatus, taxMinor }[]`.
     - A line gains `custom?: { name, sku?, taxClass?, taxStatus }`. A custom line has no `variantId`; every other
       line still requires one.
     - `display` gains the fee and shipping rows.
     - Field kinds (ADR-070 Decision 3): `amountMinor`, `taxStatus` and `custom` are **instructions** (honoured or
       refused); `taxMinor`, `name` and `methodId` are informational.
       *Amended 2026-11-25 (#1341, Front desk):* in `woocommerce` rounding a charge's wire `amountMinor` is its
       display row, while the stored `amountMinor` stays the instruction; many one-minor-unit charges can drive the
       last row below 0, which the server check refuses.
     - `contentVersion` is 5 only when an order has a fee, shipping or a custom line. Any other order keeps
       today's version and its negotiation, so every existing store keeps selling through the upgrade window.
     - **Negotiated, as versions 2–4 are.** The till learns the store's versions from `/tally/v1/info`
       (`capabilities.orderCreate`, the outbox's `maxVersion`).
       - An order v4 can express goes out at the store's highest version, up to 5.
       - An order that **needs** 5 (a fee, shipping or a custom line) can't be expressed below it without losing
         money, so `finalizeOrder` refuses it when the store's `capabilities.orderCreate < 5`, before the money is
         taken, with a message naming the plugin upgrade the store needs.
       - A stored v5 order sent to a server that later drops below 5 is rejected `unsupported_version`, as v2
         discounts are today.
     - `precheckCommand` (`@tallyui/core/server`) refuses v5 fields below version 5.
     - #1344 (Front desk, 2026-11-25): the shape check applies at every order.create version and to order.update's create
       part, with the same code and messages as v5; the fiscal-figure checks run from v3 where `display` and `taxByRate`
       are present. This replaces the split of commit 9f344166, which left the shape check to the plugin: a plugin that
       skips `payloadShapeErrors` must not be able to accept a malformed order or wrong fiscal figures. The plugin's own
       shape check before its replay lookup still runs (ADR-038).
     - #1346: the backstop extends to order.refund, order.reopen and the register commands (`refundPayloadErrors`,
       `reopenPayloadErrors`, `registerPayloadErrors`), after the version answer, with the same code and messages.
       Plugins still run the shape check before any lookup.
  4. **`pos_orders` version 8** adds the optional `fees`, `shipping` and the line's `custom`.
     - Migration 8 is the identity.
     - **It is one-way**, like 5 to 7.
  5. **The WooCommerce transport** (ADR-073) maps them:
     - fees to `fee_lines` (`total` is the net at the currency's exponent; `tax_status` and `tax_class` as given);
     - shipping to `shipping_lines` (`method_id` defaulting to `'pos'`, `method_title`, `total` net);
     - a custom line to `product_id: 0` with `name`, `sku` and the `_woocommerce_pos_data` meta (price,
       `tax_status`, `tax_class`).

     WooCommerce computes the tax, and a different total is the existing `total_mismatch` warning. The connector's
     capabilities report `orderCreate: 5` once this ships.
- **Phasing** (one spec and one PR each):
  - (a) pos builder, totals, display and receipt, plus `useSale` (finalize refuses them until (b));
  - (b) `PosOrder` v8, finalize and the v5 envelope and precheck: **one-way**;
  - (c) the WooCommerce transport;
  - (d) components (Cart entry).
- **Consequences outside this repo** (relayed to the lanes by the front desk when phase (a) ships):
  - **woocommerce-pos (1.10.x push):** take the v5 fields through `push/orders`. That means `fee_lines`,
    `shipping_lines`, and the misc product (`product_id: 0`) as the transport maps them, confirmed against a live
    store.
  - **medusapos plugin:** accept and apply `order.create` version 5 and advertise it in `/tally/v1/info`.
  - **vendurepos plugin:** the same.
  - Until a store advertises 5, its tills refuse only fees, shipping and custom lines at finalize, naming the
    upgrade. Every other sale is unaffected.
- **Amendment 1, several payments for WooCommerce** (the front desk's ruling, 2026-10-06; split tender, ADR-072):
  - `order.create` has always carried `payments[]`, so the `/tally/v1` plugins need no change beyond confirming
    they apply several.
  - The WooCommerce transport (ADR-073) refused more than one payment because WCPOS records one `payment_method`.
    Multi-payment for WooCommerce joins the v5 contract:
    - **The primary tender** (the largest payment, the first on a tie) is `payment_method`.
    - **The full list** is order meta recorded by woocommerce-pos. The proposed key is `_woocommerce_pos_payments`;
      the plugin decides.
  - **Negotiated, like v5:** the plugin advertises support, and the connector reads it. A store that doesn't
    advertise keeps the one-payment refusal, and the app doesn't offer `SplitTender` there.
  - **Proof:** a two-payment push against the dev store.
  - The contract is in the plugin handoff (`tallyui-order-create-v5-2026-10-06.md` §6).
  - **Amended 2026-12-28 (#3500):** no released plugin advertises `order_payments_list`. A WCPOS 2.0 store records
    each payment through its ledger, so the connector takes the store's version as the answer there and does not
    read `/status` for it. A plugin before 2.0 that advertises the word keeps the negotiated rule.
    A 2.0 store whose price decimals are fewer than its currency's rounds each payment, so `multiplePayments` is false
    there. The transport reads `/stores` once per send and refuses a split that does not fit those decimals before the
    push (`price_decimals`). If the recorded payments still come back below the total, the sale is refused as
    `payments_short`, with the order and what the store recorded.
- **Not decided here:** coupons (G6); several rates per class, compound tax, and WooCommerce's shipping tax class
  from store settings (G5). Fees and shipping use the single rate per class that `TaxContext` has today, and G5
  replaces that for every line kind alike.
- **Amendment 2 (2026-11-20): the WooCommerce order-lines gate gets a version fallback** (the front desk's rulings,
  2026-11-20, on the tally-woo lane's stock-store proofs; TallyUI #1107 and #1117):
  - **What it supersedes.** The 6 Oct ruling behind TallyUI #470 made `orderCreate` above 3 capability-only: a store
    got the order-lines versions only when `/status` listed `order_create_v5` (the TallyUI fork). This amendment
    supersedes that ruling for stock WCPOS on the 1.10 line from 1.10.20 and on the 2.0 line from 2.0.4. Everywhere
    else it stands.
  - **Why.** On 20 Nov the tally-woo lane pushed to throwaway stock stores:
    - stock 1.10.20 took `order.create` v3 to v7 to the cent (128 of 128 figures);
    - stock 2.0.4, proved on TallyUI main, matched 103 of 103.
    A version number cannot tell stock from the fork, but these proofs show the stock releases take those versions.
  - **The gate** (`connectors/woocommerce/src/store-settings.ts`):
    - When `/status` lists `order_create_v5`, the flag decides as before.
    - When `/status` cannot be read, the store gets 3.
    - Otherwise the `/site` `wcpos_version` is a fallback:
      - **1.10 line (#1107):** a plain `1.10.N` with N ≥ 20 (`WOO_ORDER_LINES_FLOOR`) gets the order-lines version,
        capped at 7 (`WOO_ORDER_LINES_VERSION_CAP`). Version 8's tax address is unproven there: stock `/stores`
        answers `base`. This route applies only when `/status` sent no capabilities list.
      - **2.0 line (#1117):** a plain `2.0.N` with N ≥ 4 (`WOO_ORDER_LINES_20_FLOOR`) gets the order-lines version,
        capped at 6 (`WOO_ORDER_LINES_20_CAP`), the highest version the 2.0.4 proof shows to the cent. This applies
        with or without a capabilities list, as long as `order_create_v5` is not in it.
        **Amended 2026-12-02 (front desk ruling, Woo carriage lane; #1665):** stock 2.0.7+ gets 9, after a live
        stock 2.0.7 proof: a note, a billing and a shipping tax address, and a coupon. 2.0.4 to 2.0.6 stay at 6.
        Inclusive-price stores taxing at the customer's address are not proven live (#1667), so the connector does
        not advertise 9 to such a store until #1667 closes.
        **Amended 2026-12-02 (ADR-099 Woo carriage lane, #1675 and #1678):** each later version has its own live stock
        2.0.7 proof, and the cap for stock 2.0.7+ is now 11 (`WOO_LEDGER_ORDER_CREATE_VERSION`). 10 records the till's
        own payment method id; 11 sends the customer's billing and shipping addresses on an untaxed sale, which stock
        2.0.7 stores without taxing on them. The #1667 inclusive-price gate still holds such a store at 6.
        **Amended 2026-12-03 (#1667 closes):** the inclusive-price hold is gone, and an inclusive-price stock 2.0.7+
        store gets the same version as an exclusive one (`WOO_LEDGER_ORDER_CREATE_VERSION`, 14 today). The live
        proof, on a stock 2.0.7 store with prices including tax, tax based on billing and a CA base, took a CA sale
        and a NY sale at caps 8 and 14 (wire 8 and 10). The store's total and tax matched the till's to the cent
        (`packages/integration-tests/src/woo-inclusive-address.live.test.ts`, which asserts the total, the tax, the
        rate and the line net). A 10% and a $1 coupon on the NY sale at cap 14 matched too. A Woo till replays its
        coupons and holds no per-line split, so a coupon sale goes at wire 8 (6 untaxed); the transport sends only the
        codes and the pre-coupon nets, and the store prices the coupon itself. Those two cases cover that path. Three
        more ran live at cap 14 for a CA and a NY customer each (3 Dec): a till line discount of 1.00 with
        the 10% coupon, two products at quantities 3 and 2, and a 1.50 fixed coupon whose discount tax does not come
        out round. The total, the tax, the rate and every line's net matched to the cent. On the CA 1.50 coupon the
        store contradicts itself: its `discount_total` reads 1.42 while its coupon line reads 1.43 plus 0.07 tax, so
        a till that showed the store's `discount_total` could be a cent off; the till's own figures all matched. The
        first proof, at cap 8, pushed the NY sale cleanly with
        `woocommerce_adjust_non_base_location_prices` both on and off. The price differs: the till keeps one gross at
        every location (the filter-`false` rule, as WCPOS v2 does), so the NY customer pays 10.00, while WooCommerce's
        default checkout prices that customer at 10.47; #1715 tracks it. Undo: put back
        `&& stores[0].prices_include_tax !== 'yes'` in the 2.0.7+ branch of the gate.
      - Anything else (a prerelease, another line, no `/site` version) gets 3.
  - **Not on this route.** Split tender still needs `order_payments_list` before 2.0; a 2.0 store takes it through its ledger (#3500). Nothing is added to the WCPOS plugin.
  - **Shipping lines with tax status `none`** (#1107): the connector sends the line's tax status to the store, and in
    WooCommerce mode the till leaves the line untaxed, as the store saves it. The 1.10.20 and 2.0.4 plugin code both
    clear a `none` shipping line's tax from its meta. Whether stock 2.0.4 saves that
    line with 0.00 tax on the wire (case B) is still open; the front desk dispatches that check.
  - **Undo:** restore the capability-only gate by reverting #1107 and #1117.

## ADR-076 WooCommerce tax: the WCPOS engine ported into core, several rates per class, Woo rounding

- **Date:** 2026-10-06 · **Status:** Accepted (the front desk's ruling on #429, 2026-10-06, with the address
  fallback and the float containment below; assignment G5, from the WooCommerce lane's M5 survey; a live risk: a store with `calc_taxes = yes` sells untaxed today and gets `total_mismatch`) · **Relates to:**
  ADR-049 (store settings), ADR-071 (tax rounding is a capability), ADR-073 (the WooCommerce transport), ADR-075
  (fees and shipping)
- **Context:**
  - `TaxContext` gives one rate per class (`getTaxRatePpm`).
    - `recalculateLine` taxes each rate independently on the line's net, with no compound tax.
    - The rounding strategies are `per_order`, `per_line_items` (combined, Vendure-style) and
      `per_rate_group_items`, with no HALF_DOWN.
  - WooCommerce (1.10.20 captures, `taxes-1.10.20/`) differs on several counts:
    - It has several rates per class, picked by address with **one rate per priority**.
    - **Compound** rates apply on the price plus the earlier rates.
    - It has a per-rate `shipping` flag and a store `shipping_tax_class` (which may be `inherit`).
    - Each rate is rounded to 6 decimals per line and then, with `tax_round_at_subtotal = no` (the default), **each
      line's tax per rate** is rounded to the currency's decimals: HALF_UP when prices exclude tax, HALF_DOWN when
      they include it. With round-at-subtotal on, the 6dp sums are rounded once.
    - Products carry `tax_class` (`''` is standard) and `tax_status` (`taxable`, `shipping` or `none`).
    - Golden case: order #136 charged 1.16 on 31.75 pre-tax, with per-rate lines and a compound rate on the
      **unrounded** base (0.195525).
  - The WCPOS app already implements exactly this (`@wcpos/order-math` and `filterTaxRates`; MIT, © WCPOS, same
    owner), with 219 test cases (handoff `wcpos-tax-engine-for-tallyui-2026-10-06.md`).
- **Decision:**
  1. **Port, don't redesign.**
     - `@tallyui/core` gains `tax/woocommerce/`, a port of order-math's tax parts with an attribution header
       (`Ported from @wcpos/order-math (MIT, © 2021-2026 WCPOS)`). It contains:
       - `calculateTaxes`;
       - the precision helpers (`roundHalfUp` and `roundHalfDown` with the midpoint fix, `getRoundingPrecision`,
         `roundTaxTotal`);
       - `filterTaxRates` (address matching with postcode ranges and wildcards, cities, priority and specificity);
       - `normalizeTaxClass`;
       - `resolveInheritedShippingTaxClass`.
     - It keeps WooCommerce's float arithmetic and its PHP-style rounding, because parity with WooCommerce is the
       point. **That float maths is contained:** it lives only in the ported functions and the `woocommerce`
       rounding strategy. Nothing float-typed crosses into the integer ppm and micro paths that Medusa and Vendure
       use, and a test asserts that their golden totals are byte-identical before and after the port.
     - It replaces lodash with local code. **No coupon code** (G6).
     - Its tests are ported and adapted, except the coupon suites: `calculate-taxes`, `precision`, `sum-taxes`,
       `tax-class` and `tax-rates.helpers`.
  2. **A rate list beside the single rate.**
     - `TaxContext` gains an optional `getTaxRates(taxClass?, { shipping? })` returning
       `{ id, code, label, ratePpm, priority, compound, shipping }[]`, already filtered to the tax address.
     - `StoreSettings` gains the optional `taxRates` (by class), `taxRoundAtSubtotal`, `shippingTaxClass` and
       `taxClassSlugs`.
     - `getTaxRatePpm` stays: it's the sum of the non-compound rates, for every existing caller.
     - Medusa and Vendure are unchanged: they keep giving one rate per class.
  3. **A WooCommerce rounding strategy.** `TaxRounding` gains `{ granularity: 'woocommerce', roundAtSubtotal: boolean }`.
     - The mode follows the price mode: HALF_UP exclusive, HALF_DOWN inclusive.
     - Under it, a line's, fee's or shipping charge's tax comes from the ported `calculateTaxes`: compound in priority
       order, per-rate 6dp, the inclusive re-derive (#2333 B). Then it's rounded per rate per line, or once at
       subtotal, exactly as order-math's `calculateOrderTotals` does.
     - The other strategies are untouched.
     - `TaxProvider` passes the rate list through.
  4. **Decided open points:**
     - **A POS sale is taxed at the store's base location.** WCPOS forces `tax_based_on = base` for POS orders, and
       WooCommerce's own fallback for an unknown customer location is the base address too.
       - The address is `/stores`'s `tax_address`.
       - When that is empty, it's the store base (`store_country`, `store_state`, `store_postcode`, `store_city`).
       - Only when both are missing is there a store-settings warning and no rates.
       - *Amended 2026-11-11 (ADR-086):* a sale may be taxed on the customer's billing or shipping address when the
         store says so and the server takes order.create 8, which tells it the address.
     - **Zero-rate rows are kept**, as WooCommerce keeps them on #136. order-math drops them.
     - **Till display parity (2026-10-06):** the order's subtotal, tax, total and per-rate totals are order-math's
       integer minor-unit figures. Display rows show WooCommerce's per-item amounts rounded to currency decimals,
       never a product's unit price × quantity: 1.00 inclusive with two non-compound 5% rates is net 0.91,
       taxes 0.05 + 0.05, and line/order/display total 1.01. Any difference between the display rows plus tax
       (in the order's mode) and the order total, positive or negative, goes to the last shipping row, else the
       last fee row, else the last product row. This residue rule applies only to the `woocommerce` strategy.
       *Amended 2026-11-25 (#1341):* a charge row goes on the wire as its `amountMinor` (ADR-075); a residue that
       drives the last charge row below 0, as many one-minor-unit charges can, is refused by the server check.
     - Decimals come from `/stores`'s `price_num_decimals`.
     - A variation's `tax_class` of `parent` (or none) inherits the product's class.
     - `tax_status: shipping` on a product taxes it as none; on shipping it is taxable.
     - **The coupon reset path's** different rounding is G6's to settle, not ported here.
  5. **The WooCommerce connector:**
     - **`storeSettings`:** from `/stores[0]` and every page of `/taxes`. When `calc_taxes = no`, there are no rates.
     - **`capabilities`:** `{ orderCreate: 5, taxRounding: { granularity: 'woocommerce', roundAtSubtotal } }`.
     - **Schema:** `tax_class` and `tax_status` on products and `variation_docs`, a product schema bump, so a one-time
       catalogue resync.
     - **Traits:** `getTaxClass`, plus a `getTaxStatus` on `ProductTraits` (optional; core's `addProduct` honours it).
     - **The transport:** stops refusing inclusive prices (`unsupported_tax_mode`) and sends the 6dp ex-tax net as
       `subtotal`/`total`.
- **Phasing** (one spec and one PR each):
  - (a) the core port and its tests (pure, two-way);
  - (b) `TaxContext`/`StoreSettings`/`TaxRounding` and the builder using it (two-way, opt-in by strategy);
  - (c) the WooCommerce connector: settings, capabilities, schema and traits (resync);
  - (d) the transport's inclusive push.
- **Proof:** order #136 is a golden test end to end (connector settings to builder totals to per-rate tax lines),
  next to order-math's oracle (3 × 9.99, GB VAT + compound, round-at-subtotal on: tax 6.71, total 36.68).
- **Amendment 1 (front desk ruling, 2026-10-06): where the inclusive push gets its net.** WooCommerce rebuilds
  every line from the ex-tax `total` the POS pushes, at 6 decimals (wiki order-math-tax-parity, "Inclusive-price
  line tax comes from the pushed net"). The builder has that net (`netMicros`); the order.create envelope does not,
  and ADR-070's strict fields keep it out of the server payload.
  - **Storage:** `pos_orders` version 8 stores `netMicros` on lines, fees and shipping when the rounding is
    `woocommerce`, in the same one-way bump as ADR-075's charges. Orders under any other rounding are unchanged.
  - **Transport:** `send` takes a typed, local-only second argument with the stored order (for example
    `send(batch, { local: { orders } })`). It is never serialised and never part of any payload. The WooCommerce
    transport maps `total`/`subtotal` from `netMicros`, and other transports ignore it. A test proves that the
    envelope bytes are identical with and without the local context.
  - **Rejected:** the transport recomputing the net from rates that the app supplies (duplicate maths and a
    product-class lookup inside the transport).
- **Amendment 2 (2026-10-06): the per-rate breakdown under round-at-subtotal.** WooCommerce rounds the order tax
  once from the unrounded per-rate sums. Each rate rounded on its own can therefore differ from the order tax by a
  cent (1.00 inclusive with two 5% rates: rows 5 + 5, order tax 9). By this ADR's rule that order-math totals win,
  the last rate row takes the residue, bounded by ⌊rows / 2⌋ + 1 (`woocommerceTaxByRate`); anything beyond the bound
  throws.
- **Evidence note (front desk ruling, 2026-10-06): the inclusive cent is WooCommerce's own, so nothing changes.**
  WooCommerce 11.1.1 was run on the dev store with prices including tax and round-at-subtotal off. On two carts it
  charged the same cent as the till:
  - Cart 1 is 1.00 with two 5% rates: 1.01.
  - Cart 2 is 2 × 3.00 standard less 10% with 3.50 reduced, then 10% on the order: 8.02.
  - Woo gave those totals at storefront checkout and again after the wp-admin Recalculate code path.
  - The till stored the same cent (orders 201 and 208).
  - With round-at-subtotal on, Woo gives 1.00 and 8.01.

  So this ADR stands: no inclusive-discount gate, no search for a net that totals the shelf price, and no server
  hook. Evidence files, both outside this repo:
  - `~/agent/handoff/inclusive-cent-2026-10-06/reference-orders.md` (the orders and how each was taken);
  - `~/agent/handoff/inclusive-cent-2026-10-06/woocommerce-pos-facts.md` (Woo's code path, cited by file and line).

## ADR-077 WooCommerce discounts as price overrides, then coupons (G6)

- **Date:** 2026-10-06 · **Status:** Accepted (the front desk's rulings on #447, 2026-10-06, below; assignment G6, evidence brief by
  this lane, citations to the WCPOS wiki, WooCommerce 11.1.1 and the WooCommerce lane's M5 survey) · **Relates to:**
  ADR-062 (discounts), ADR-065 amendment v4 (net discounts), ADR-070 (strict payloads), ADR-073 (the WooCommerce
  transport), ADR-075 (charges), ADR-076 (WooCommerce tax and amendment 1's stored net)
- **Context:**
  - **Today a discount reaches WooCommerce as `subtotal − total`** (`toWooOrderPayload`: `subtotal = unit × qty`,
    `total = unit × qty − discountMinor`). A tax-inclusive discounted line is refused, because WooCommerce needs the
    ex-tax 6dp figures and the till stores only the post-discount net (`netMicros`).
  - **WooCommerce wipes that form when coupons are present.** Applying or removing any coupon resets every line's
    `total` to its `subtotal` (`recalculate_coupons`), including on a REST create that carries `coupon_lines`
    (the coupons apply after the first `calculate_totals`). So a discount sent as `subtotal − total` cannot coexist
    with coupons.
  - **WCPOS sends a manual discount as a price override** (its v1.9.0 "subtotal parity" decision): the line's
    `subtotal` and `total` are both the POS price × quantity, the cashier's intent is kept in the line's
    `_woocommerce_pos_data` (`price`, `regular_price`), and WooCommerce's `discount_total` holds coupons only. Coupons
    then discount the override price. (Wiki: `architecture/decisions/2026-04-08-subtotal-parity.md`,
    `plugin-free/pos-line-item-data.md`, `plugin-free/v2-order-update-transformations.md`.)
  - **Coupon money is WooCommerce's.** `coupon_lines[].discount`, `discount_total` and `discount_tax` are read-only
    and recomputed. Validity (`WC_Discounts::is_coupon_valid`) is checked only inside the push, so a refused coupon
    is a 400 that arrives after the payment. WooCommerce's allocation is its own: `fixed_cart` is equal per unit with
    single-cent remainders in price order, and `percent` floors per item and then adds remainders, on the original
    price unless `calc_discounts_sequentially`. On an inclusive store the discount comes off the gross and is split
    per rate (compound first) at 6dp. TallyUI's order discount is pro rata by value, so it can never be pushed as a
    coupon and still match.
  - The WCPOS 2.0 quick-discount coupon (`pos-discount` with `_wcpos_quick_discount`) exists only on woocommerce-pos
    `next`, not on 1.10.20.
- **Decision (proposed):**
  1. **Manual discounts go to WooCommerce as price overrides** (WCPOS parity). A discounted line pushes
     `subtotal = total =` its post-discount ex-tax amount: for an exclusive line `unit × qty − discountMinor` (as
     `total` is today), for an inclusive line the stored `netMicros` at 6dp (ADR-076 amendment 1). This **lifts the
     refusal of discounted tax-inclusive lines** with no new storage. Order discounts keep TallyUI's pro-rata
     allocation (ADR-062): the shares are already in each line's `discountMinor`, so the pushed lines carry them and
     WooCommerce charges what the till charged.
     - Consequence: WooCommerce's `discount_total` no longer shows manual discounts, which matches WCPOS. TallyUI's
       receipts and Z reports are unaffected, since they read the stored order.
     - The line's `_woocommerce_pos_data` (`price`, `regular_price`) records the intent once coupons arrive (phase d).
       Its exact value shape for a catalogue line is the woocommerce-pos lane's to confirm.
  2. **Coupons are WooCommerce coupons, computed on the till with WooCommerce's own allocation** under the woocommerce
     tax strategy, then pushed as `coupon_lines: [{ code }]`. WooCommerce recomputes them, and the till must match to
     the cent or the push warns `total_mismatch`.
     - **The engine is a port**, like ADR-076's tax engine: WCPOS's coupon module from `@wcpos/order-math`, handed to
       this lane by the monorepo lane (this lane does not read that repo), confined beside `tax/woocommerce`.
     - **Validation runs offline** against a replicated `coupons` collection (`GET /wcpos/v2/coupons`), mirroring
       WCPOS's client checks (its nine, `individual_use` included). The server re-checks inside the push. A coupon
       refused there leaves the paid order `rejected` with a dedicated code (`coupon_invalid`, not `invalid_payload`)
       and a cashier-facing message; the cashier settles it in WooCommerce.
     - The coupon lives on the order as its own entity (`useSale().applyCoupon(code) → refusal | null`,
       `removeCoupon`), not as a `Discount` label.
  3. **Only WooCommerce gets coupons in G6.** Medusa and Vendure promotions are server-computed; a neutral
     `coupons` field in `order.create` (a version 6) waits until a plugin lane asks for it.
  4. The quick-discount coupon is not used: TallyUI's order discount stays a price override (decision 1) until a
     store advertises the quick-discount capability and the front desk rules on switching.
- **Phasing** (one small spec and PR each):
  - (a) Price overrides on the WooCommerce push, lifting the discounted-inclusive refusal (transport only; two-way;
    3.4.x).
  - (b) The coupon engine port and offline validation, pure, with parity cases from the dev store (the WooCommerce
    lane captures WooCommerce's own figures for each coupon type, inclusive and exclusive, sequential on and off).
  - (c) The `coupons` collection and its replication in the WooCommerce connector.
  - (d) The builder and `useSale` coupon API, the push (`coupon_lines`, `_woocommerce_pos_data` intent, the
    `coupon_invalid` mapping) and the order's storage (a `pos_orders` bump, one-way).
  - (e) The Cart's coupon entry and receipt rows.
- **Rulings (front desk, 2026-10-06):**
  - **Q1, yes.** Price overrides on the WooCommerce push: `subtotal = total =` the discounted net, with the intent in
    `_woocommerce_pos_data` (WCPOS parity). Phase (a) is transport-only, in 3.4.x. `discount_total` then shows
    coupons only, as in WCPOS.
  - **Q2, a port.** WCPOS's order-math coupon module comes through a handoff from the monorepo lane, the same route
    as the tax engine, with its tests verbatim. It is not built from WooCommerce's PHP.
  - **Q3, parity.** A coupon refused after payment leaves the order `rejected` with `coupon_invalid`; nothing blocks
    the sale offline. The till keeps such a sale recoverable: it reopens it as a parked sale with the coupon removed
    and the reason shown, so the cashier can re-tender. The UI shows a staleness hint when the synced coupon copy is
    older than the store's sync interval, with no hard stop.
  - **Q4.** The WooCommerce lane checks `wcpos/v2/coupons` on the dev store (Free or Pro) and reports. If it is
    Pro-only, the refunds gate rule applies: honour the gate and show it.
- **Questions as first asked:**
  - Q1. Adopt decision 1 (price overrides), which changes what WooCommerce shows as `discount_total` for manual
    discounts?
  - Q2. The engine source: a port of WCPOS's coupon module through a monorepo-lane handoff (recommended), or an
    implementation from WooCommerce's code?
  - Q3. A coupon refused after payment: keep WCPOS's behaviour (`rejected` with `coupon_invalid`, settled in
    WooCommerce), or block the sale offline when the synced copy is older than a set age?
  - Q4. Coupon reads: the wiki disagrees on whether `wcpos/v2/coupons` is Pro-only. The WooCommerce lane checks on the
    dev store before phase (c).
- **Amendment 1 (2026-10-06): the coupon engine handoff.** The front desk had the engine written up from the
  monorepo (`main` `be44527`): `~/agent/handoff/wcpos-coupon-engine-for-tallyui-2026-10-06.md`. This lane reads its
  sections 1–4, and the specs cite its appendices by line range.
  - **What is ported:** `packages/order-math`'s coupon module, which is `discount`, `helpers`, `validate`,
    `recalculate` and `to-coupon-configs`. It comes with the `settle`, `snapshot` and `order-totals` pieces and the
    tax helpers it imports, and with its tests: 424 cases in 24 files, ported alongside the code. It is MIT, the
    same owner, kept with an attribution line. The WooCommerce parity tests restate WooCommerce's scenarios and
    numbers; they don't copy its PHP.
  - **Known gaps, not regressions.** These are missing upstream too, and phase (b) lists them:
    - `free_shipping` is not applied;
    - a coupon's `status` is not checked;
    - variation-level product restrictions don't match;
    - misc lines don't match category restrictions;
    - only `percent`, `fixed_cart` and `fixed_product` are supported (a cart carrying another type fails with
      "coupon not found");
    - usage holds are not modelled.
  - **Parity unverified.** These are marked so in the port, and the WooCommerce lane checks each on the dev store
    (the list goes into phase (b)'s spec):
    - the minimum and maximum spend basis on a store whose prices include tax;
    - the email restriction (billing email only, not the account email);
    - individual use (rejects the new coupon rather than replacing the others);
    - `fixed_cart` spreading over excluded items;
    - expiry (an instant against the end of day in the site's timezone);
    - an inclusive coupon line's `discount + discount_tax`.
  - **Not ported (upstream inconsistencies):**
    - the second coupon pipeline and its duplicated mapping (the port keeps one);
    - older lines carrying a regular-price `subtotal` (the port uses decision 1's convention only:
      `subtotal = total` = the override);
    - the mixed rounding helpers (the port uses ADR-076's rounding throughout);
    - the replay ignoring the store's calculate-taxes setting.
  - **A plugin dependency.** WooCommerce's coupon reset only keeps the override price because a woocommerce-pos PHP
    filter makes `get_subtotal()` return the POS price during `recalculate_coupons()`. The WooCommerce lane records
    which woocommerce-pos version ships that filter (1.10.20, or the v5 branch). Phase (d) sends `coupon_lines` only to
    a store whose plugin has it.
  - **Priority is unchanged:** 3.4.0 (the charges UI, #446 and phase (a)) comes first, then phase (b).
- **Amendment 2 (2026-10-07): how coupons sync (phase (c), #500).** The WooCommerce lane captured WCPOS 1.10.20
  (`coupons-1.10.20/`, Usage capture). Using a coupon and then cancelling the order moved `usage_count` 0 → 1 → 0 and
  changed `used_by`, but `date_modified_gmt` never moved. So a `modified_after` pull cannot keep coupons fresh.
  Front desk ruling:
  - **The catalogue reconcile is the coupons' only source.** It uses #248's runner. `reconcile.coupons` is a
    `CatalogueReconcileAdapter` that lists the published coupons and compares `date_modified_gmt|usage_count|used_by`,
    every 5 minutes as in WCPOS v2. The listing uses `_fields=id,date_modified_gmt,usage_count,used_by` (captured:
    exactly those fields, with `X-WP-Total`). `confirmGone` re-reads the candidates' ids from the published listing
    (`include=`, no status). An id that does not come back is gone (draft, trash or deleted), and it is removed under
    the brake. `replication.coupons` is the reconcile feed alone, and the `coupons` collection is version 0. A
    time-gated full-relist pull was considered and not adopted: it is a second mechanism, and it cannot see a
    permanent delete.
  - **Optional and capability-gated.** `reconcile.coupons` is optional per connector. The coupons feature is gated on
    it, as in ADR 0006, so a connector without it has no coupons rather than a broken pull.
  - **Same-register reuse is blocked at once.** When a local order with `coupon_lines` succeeds, the till counts that
    use at once and refetches the coupon by id. That way one register cannot apply a limit-1 coupon twice inside the
    5-minute window. The synced documents are never written locally: a local write to a replicated collection makes
    the downstream skip the next pulled version (#53). So the till's own uses live in a local-only overlay, in their
    own collection or derived from `pos_orders`. Validation adds them to the synced `usage_count` and `used_by` until
    a refetch shows them.
  - **Local validation is advisory; the store is authoritative.** Phase (d)'s mapping of a refused order shows the
    store's own coupon rejection code as the reason, alongside `coupon_invalid`. It never folds that code into a
    generic failure.
- **Amendment 3 (2026-10-07): where the port stops (phase (b), #501).** Amendment 1 had `settle`, `snapshot` and
  `order-totals` come with the port. Only `order-totals` does.
  - **Ported:** the coupon engine. It went in parts 1–3 (#503, #505, #506), and part 4 exported it as
    `woocommerceCoupons` from `@tallyui/core` (#508). Part 5 adds `order-totals` with its upstream cases and the
    #1548 compound-tax cases.
  - **Not ported:**
    - `settle.ts`. It is WCPOS's cart writer over WooCommerce order JSON, and it calls `cart-line.ts`, which the
      handoff carries only in excerpts. TallyUI's order builder (`packages/pos`, ADR-062/063) is already the cart
      writer.
    - `snapshot.ts` and `config.ts`, which only settle uses.
  - **Phase (d) instead:**
    - It calls `recalculateCoupons` from the order builder for a WooCommerce order with active coupon lines.
    - It checks the builder's `discount_total` and `discount_tax` against `calculateOrderTotals`.
    - It restates the cart-level scenarios of settle's upstream tests as builder tests: the missing-coupon gate,
      validation of the candidate codes, no partial patch, and money compared by value.
- **Amendment 4 (2026-10-07): phase (d) in five steps (#501).** Phase (b) is complete with part 5 (#510). Each step
  below is one spec and one PR. The front desk ruled on R1 and R2 the same day; the rulings follow the steps.
  - **(d1) The builder computes coupons.** Two-way; `packages/pos` and the WooCommerce connector's store settings.
    - **Input.** `createOrderBuilder` takes an optional coupon context: a lookup from code to the engine's
      `CouponDiscountConfig` (built with `toCouponConfigs` from the `coupons` collection), the product categories,
      and the store's `calc_discounts_sequentially`. The connector reads that setting into its store settings; the
      WooCommerce lane names the endpoint.
    - **API.** The builder gets an additive `setCoupons(codes)`. Classified two-way: it is optional, and no caller
      exists until (d3).
    - **Calculation.** For a WooCommerce tax context with codes set, the builder replays the coupons with
      `recalculateCoupons` over the price-overridden lines. Each line goes in as `subtotal = total =` its
      post-manual-discount net at 6dp, with its per-rate taxes from `woocommerceLine`. Each line then takes the
      engine's `total` and `taxes` as its `netMicros` and `taxLines`, and `woocommerceTotals` runs over them. The
      `Order` gains an optional `coupons: [{ code, discountMinor, discountTaxMinor }]`. Other tax contexts ignore
      codes (decision 3).
    - **Nothing persists it.** `order-drafts` leaves `coupons` out until (d2), and `useSale` exposes nothing, so no
      sale can carry a coupon yet.
    - **Tests.**
      - Builder results are checked against `calculateOrderTotals`.
      - The dev store's coupon cases (WooCommerce's own figures, from the WooCommerce lane) are pinned.
      - Settle's cart-level scenarios are restated (amendment 3).
      - An inclusive coupon over compound rates with non-default priorities is pinned. Part 5's mutation run
        found that this path in `recalculate` (the inclusive-discount tax split) has no case yet.
  - **(d2) Storage: `pos_orders` v9.** One-way, needs-paul.
    - The order gains `coupons` (`code`, `couponId`, `discountMinor`, `discountTaxMinor`), and the line gains
      #495's `attributes` (G-V2), in one bump.
    - The bump goes through the `open.ts` opener with local documents tested (ADR-078 3a: the RxDB 17.5 row-loss
      bug).
  - **(d3) The sale API and offline validation.** After (d2).
    - `useSale().applyCoupon(code) → refusal | null` and `removeCoupon(code)`.
    - `validateCoupon` runs against the `coupons` collection plus the till's local usage overlay (amendment 2).
    - The feature is gated on `reconcile.coupons`, and the sale gets the data for Q3's staleness hint.
  - **(d4) The push.** One-way: the transport payload.
    - `coupon_lines: [{ code }]` and each line's `_woocommerce_pos_data` intent.
    - A refusal maps to `coupon_invalid` and keeps the store's own code (amendment 2). The refused sale reopens as a
      parked sale with the coupon removed (Q3).
    - On an order with coupons, each line's `subtotal` is its POS price (R2). Coupons are sent only to a store whose
      woocommerce-pos is 1.9.0 or later (R2).
  - **(d5) Same-register reuse.** After (d4). The local usage overlay counts a successful coupon order at once, and
    the coupon is refetched by id (amendment 2).
  - **Rulings (front desk, 2026-10-07):**
    - **R1, one bump.** (d2) is a single `pos_orders` v9 that carries the order's coupons and #495's line
      `attributes`. It gets one needs-paul write-up naming both, with the migration path and what older builds see.
      There is no second bump this minor.
    - **R2, gate on woocommerce-pos 1.9.0, fail closed below it.** The WooCommerce lane answered, and the front desk
      confirmed it. Amendment 1's plugin dependency is corrected:
      - **The filter is gone.** woocommerce-pos removed the `get_subtotal()` filter in 8f5f0368 (2026-03-25). The
        client now sends line `subtotal` = the POS price, and WooCommerce's own `recalculate_coupons()` reset
        (`total = subtotal`) keeps the POS price. The engine's step 1 comment in `recalculate.ts`, ported verbatim
        from WCPOS, still describes the filter; it is stale, and the code is unchanged because the arithmetic is the
        same.
      - **The gate.** woocommerce-pos 1.9.0 (2026-05-15) is the first release on that model, and it has the
        `coupon_get_items_to_validate` POS hook. Before it:
        - 1.8.8 to 1.8.11 relied on the fragile filter;
        - below 1.8.8, a coupon resets POS-discounted lines to the regular price.
      - **No change to woocommerce-pos,** neither on main nor in a fork.
      - **Sources:** woocommerce-pos tags v1.9.0 and v1.8.11, `includes/Orders.php` and
        `tests/includes/Test_Orders_Coupon_Discount.php`.
      - **Below 1.9.0, or with the version unknown, coupons fail closed** behind a capability check (ADR 0006), and
        the store gets no `coupon_lines`.
      - This lane's choice, between creating the order without the coupon and refusing: **refuse, with a clear
        reason.** An order created without `coupon_lines` would record full price on the store while the customer
        paid the discounted total. So:
        - (d3) refuses `applyCoupon` with a "this store's plugin does not support coupons yet" reason when the
          capability is absent;
        - (d4) refuses a sale that still carries a coupon if the capability is gone by push time, and it takes Q3's
          path: the order is reopened as a parked sale with the coupon removed and the reason shown.
    - **R3, how the till knows the plugin version (2026-10-07).** The front desk took this lane's proposal.
      - **When the gate opens.** The coupon gate opens when `GET wcpos/v2/site` answers with a `wcpos_version` that
        parses and is 1.9.0 or later. It also opens when `/status` lists a coupon capability; the WooCommerce lane
        names that string when one exists. Nothing is added to woocommerce-pos main for it (the core plugin rule).
      - **When it stays closed.** No readable version and no capability means closed, with R2's reason. That
        includes a 1.9.x store without `/site`.
      - **A separate rule.** The `orderCreate` rule is unchanged: it is decided by capability alone, whatever the
        `/site` version. The coupon gate reads the version once per connection and keeps it with the other
        capabilities.
  - **(d1) as built (2026-10-07).**
    - **Display.** The display figures come from the lines before the replay. Each coupon is its own row in
      `display.coupons` (its discount, plus its tax in an inclusive store), and `display.discountMinor` includes
      those rows. No line's display amount contains a coupon. `Order.discountMinor` stays the manual discounts;
      coupons are carried in `Order.coupons`.
    - **Rate classes.** Rates go to the engine with their class normalised (`''` becomes `standard`). The engine's
      discount-tax split normalises the line's class but compares each rate's class as given, so an empty class
      split no tax out of the discount.
    - **`fixed_cart` splits per unit.** As in WooCommerce's `apply_coupon_fixed_cart`, the amount is shared equally
      per unit (floor, then the remainder), not in proportion to price: 3.00 off lines of 10.00 and 5.00 takes 1.50
      from each.
    - **`exclude_sale_items` is refused.** Lines do not carry their regular price, so a sale line cannot be
      identified. The line's regular unit price goes into (d2)'s v9 bump, and (d3) lifts the refusal.
    - **`discount_total` is not the coupons' sum.** WooCommerce's `discount_total` is the lines' rounded subtotal
      less their rounded total, and can differ by rounding from the coupon lines' discounts. The builder carries the
      coupon lines' figures, which are what WooCommerce stores on each coupon line.
    - **Not in d1:** the dev store's own coupon figures and settle's restated scenarios. They come with (d3)'s
      tests.
  - **(d2) as built (2026-10-07).**
    - **Version 9 declares four optional fields and writes none of them.** Nothing writes them yet, as with
      version 2 and version 3, so a till migrates once for the whole coupons phase. The migration from 8 to 9 is
      the identity.
      - The order's `coupons`: `code`, `couponId`, `discountMinor` and `discountTaxMinor`, closed and all
        required, with the discounts non-negative integers. They are written by (d3) and sent by (d4).
      - The receipt's `display.coupons`: `code` and `amountMinor`, closed. (d1) already builds these rows.
      - A line's `attributes`: name to value, strings only (#495, G-V2).
      - A line's `regularUnitPriceMinor`: the catalogue's regular unit price, in the line's own tax mode. A price
        edit overwrites `unitPriceMinor`, so the stored order needs its own copy. (d3) uses it to lift the
        `exclude_sale_items` refusal, and (d4) sends it as the line's regular price.
    - **Two later additions, inside the same version 9** (front desk rulings of 2026-10-07; no version 10):
      - `sentVersion` and `downgradedFrom` may be 6, the order.create version (d4) sends a coupon sale at. Values
        outside 1–6 are still refused.
      - The order's optional `reopenedAt`: when the till reopened a refused order as a parked sale (d4b, Q-d4b-1).
        Needs attention hides such an order, and it stays as the record of the refusal. A string of at most 40
        characters, not indexed.
    - **The line fields did not need a bump.** `lines.items` is open, so they would have been stored anyway; v9
      declares their types. The bump is needed for the order's `coupons` and for `display.coupons`, because both
      the top level and `display` are closed.
    - **No local documents.** `pos_orders` keeps none (pinned by a test), so ADR-078 3a's row-loss bug has nothing
      to lose here. The bump goes through the `addPosOrderCollection` opener.
    - **What an older build sees.** ADR-069 applies unchanged. If a till that ran this release goes back to a
      version-8 build, the older build cannot open a version-9 collection:
      - it shows no orders;
      - it sends none of its pending ones.
      Nothing is deleted. Upgrading again reopens the collection with every order. A loud refusal of a newer
      stored version is still #243.
    - **Tests.**
      - Pending and applied version-8 orders survive byte for byte on memory and on SQLite. The memory test covers
        fees, shipping, a custom line and the WooCommerce rounding, and checks `_meta`.
      - The opener's shared set now also runs from version 8.
      - The new fields round-trip, and malformed ones are refused.
    - **Drafts move to (d3).** A parked sale's draft is a JSON string, not a `pos_orders` field, so saving its
      coupon codes needs no bump. Nothing can set a code before (d3)'s `applyCoupon`, so (d3) saves and restores
      them.
  - **(d3a) as built (2026-10-07): the capability (R3).** Two-way; `@tallyui/core` and the WooCommerce connector.
    - **The field.** `ServerCapabilities` gains an optional `coupons`. Absent means closed.
    - **Reading `/site`.** `readWooCapabilities` reads `GET /site` after `/status`. It does so only when the
      `/stores` read gave a capabilities object, and it always sets `coupons` to a boolean.
      - `wooPluginSupportsCoupons` trims the version, then parses `major.minor[.patch]`, which may carry a
        pre-release and a build suffix. A missing patch counts as 0.
      - Any version above 1.9.0 is true. 1.9.0 itself is true only without a pre-release suffix: `1.9.0-beta.1` is
        false, and `1.9.0+build.5` is true.
      - Every unclear read gives false: a non-OK answer, a network error, a body that is not JSON, and a version
        that is missing, not a string or does not parse.
      - A 401 or 403 from `/site` also gives false and is not an unauthorised error, because `/stores` has already
        settled authorisation.
    - **When it is read.** It is read with the other capabilities when the till signs in or restores a session, and
      it is kept with them (`resolveCapabilities`). A conclusive fresh read replaces the stored one, so a store that
      now answers false closes the gate; an inconclusive one (`undefined`, from a failed `/stores` read) keeps it.
    - **No coupon capability yet.** No `/status` coupon capability string exists yet, so none is read.
    - **Nothing reads `coupons` yet.** The sale API (d3c) is the first reader.
  - **(d3b) as built (2026-10-07).** The order layer carries what (d3c) and (d4) need. Nothing applies a coupon yet.
    - **Coupon ids.** `OrderCouponContext` gains `couponIds`, from lower-case code to the connector's coupon id.
      Each row of `Order.coupons` names its `couponId`, and `setCoupons` refuses a code with no id.
    - **A late context.** `setCoupons(codes, context)` replaces the builder's coupon context when one is given, after
      every code passes its checks. The sale loads coupon data after the builder exists, and a line added later
      needs its product's categories, so the context cannot be fixed at creation.
    - **The regular price.** A catalogue line keeps the regular unit price (`regularUnitPriceMinor`), in its own
      tax mode, from `resolvePrice`: the base price when on sale, otherwise the price charged. It is left out when
      the sale and base prices differ in tax mode. A price edit keeps it, and lines with different regular prices
      do not merge. Custom lines have none.
    - **Drafts keep coupons.** A parked sale's draft now stores `Order.coupons`. Restoring a draft does not apply
      them: (d3c)'s sale re-applies the codes with fresh coupon data, so an expired or changed coupon is refused
      then, not replayed from the draft.
      - **Amended 2026-11-19 (Front desk):** a draft with a live or captured leg keeps its parked coupon amounts on resume, as it keeps its parked prices; no re-price until the legs are voided, after which the normal automatic re-price applies. A reopened draft whose legs are all locked re-prices on resume as before.
      - **Amended 2026-12-23 (Front desk, #3203):** one rule for the money on a parked sale. A sale that holds money the till took or has in motion (a leg that is not locked and is captured, pending or authorized) opens with the total and the tax it was parked with, or not at all: `resume` and `OrderManager.resumeOrder` refuse with `PARKED_SALE_SETTINGS_CHANGED` and the draft stays parked. This covers coupons carried by a reopened refused order and an exemption the store no longer offers. The exception of 2026-11-19 stands: a reopened store order whose payments are all locked by the store re-prices on resume and finishes as refund due or rest to pay. One till payment on it ends the exception. When the total of such a sale moved, the cashier is told the old and the new total (`parkedTotalChanged`) before paying. A move of the tax alone is not told. *Added 2026-12-23 (Front desk, #3222):* the same is told when the hold ends. The parked rates are held while a payment from the parked sale is captured or in motion; when the last one ends and the total moves, the cashier is told the old and the new total, in the same sentence. Products keep their parked price then, while fees and shipping take today's rate. Product lines keep their parked rate too, except under WooCommerce granularity, where they take today's. *(This sentence is superseded 2027-01-02, #3669, next entry.)* While a coupon cannot be priced again yet, the total on screen is told, and the total after pricing is told when it is priced.
      - **Amended 2026-12-24 (Front desk, #3212):** the rule of 2026-12-23 made a dead end: a sale with a payment in motion can't be discarded, so a refused resume left nobody a way to settle that payment. Such a sale now opens settle only. It has the price mode, tax rounding, rates, exemption and coupon amounts it was parked with, and so the parked total and tax. Its payments can be checked, cancelled, voided or released where an ordinary sale allows it, it can be parked, and everything else is refused with `SALE_SETTLE_ONLY`, completion included. Voiding cash or a hand-recorded card taken on it is allowed, as on any open sale. Settle only is decided at each resume from the sale and the settings of that moment, and is never stored on the draft: with nothing captured or in motion left, the next resume is an ordinary one at the figures of today, and under restored settings it is an ordinary one too. A sale that holds only taken money stays refused with `PARKED_SALE_SETTINGS_CHANGED`, whose text now also says that a manager can discard it. When the parked figures cannot be rebuilt to the same total and tax, a sale with a payment in motion stays refused with `PARKED_PENDING_SETTINGS_CHANGED`, which does not offer the discard. `OrderManager.resumeOrder` has no settle only sale and refuses with the same two sentences. *Added 2026-12-25 (#3246):* the sentences name only a way out that is there. With no payment in motion left, a settle only sale says `SALE_SETTLE_ONLY_PARK`, and a refused sale that can be discarded without a manager says `PARKED_SALE_SETTINGS_CHANGED_DISCARD`. What is refused did not change. When another order finished the sale, that is said first. A sale parked in another currency is still refused whatever it holds (#3240). A reader payment whose driver is missing gets a manager's release, also in a settle only sale (#3246, next bullet).
      - **Amended 2026-12-24 (Front desk, #3246):** a reader payment that this till can't cancel gets a release by a manager. It covers a payment with a payment reference whose provider has no driver on this till, one whose driver has no `void`, and an `authorized` reader payment that the till sent through its server. Where the driver can check a pending payment, the release is offered only after a check that gave no final answer. An `authorized` payment is released without a check, because no check settles it. When the provider answers a check or a cancel with "the money was taken" and the till can't record it, that answer stays on the payment (`providerTaken`), also while the sale is parked and after a restart. An answer that arrives after the sale was parked or left goes to the parked sale. The till then never offers this release for it, and `releaseUncheckableLeg` refuses one, whatever a later check says. The host checks the manager right (`approveRelease`); without it the till says why, and the sale can only be parked. The manager types what the card provider shows. The till first writes a register fact (`register.payment-released`: who, when, reason, amount, reference), and only then takes the payment off the sale; when a log sink throws on it, nothing changes. The till can't see that no sink takes the fact, or that a sink fails later, and it then releases the payment. So the app attaches a sink to `registerFactsLogger` that takes `warn` entries and whose `write` throws when it can't keep one. The till sends no cancel and never says the payment was cancelled: its row reads "Released", and the text says to look the payment up at the card provider before any money is taken again. An `authorized` payment can have no payment reference. Its release then says so in words, in the register fact, on the sale's row and on the order: there was no reference, and the money must be checked with the card provider by hand. The release stays on the payment while the sale is open or parked. A finished order keeps it in `releasedPayments` (`pos_orders` version 34, an identity migration, one-way like version 31). That list is never sent to the store, never printed and never counted in a total, a tender, a drawer figure or a report. The app shows it to a manager on the order (`OrderDetail`'s `releasedPayments`).
        Limits: a sale discarded after the release leaves only the register fact, and nothing at all when no sink kept it. A refused order that is reopened starts without the list; the refused order keeps it. An app rolled back to an older version opens without an error but doesn't see the orders stored at version 34. The till can't know whether the customer was charged: if they were, the money goes back at the card provider, outside the till, and is in no report of ours. For a payment released without a reference the till can give no reference to search for, only the amount and the time. The ledger can tell that a driver is missing only when the app passes its `drivers`: a till without a driver passes an empty registry, otherwise the row keeps the old text and offers nothing. A payment method that this till doesn't have right now (not loaded, switched off, renamed, or now set to capture on the device itself) is not a missing driver: on a till with any reader driver (also when the app passes no `methods`) the row says so and offers no release, so a method removed for good leaves such a sale parked until it is back. A payment that the provider says was taken, and that this till can't record, has no way out here either when the driver has no `void`: the sale can only be parked while the payment is sorted out with the provider. Where the driver has a `void`, or the payment has no reference, the till's own cancel stays and doesn't read that answer; the row says that the payment went through and to look it up before anything is cancelled. When the store can't save a late answer on the parked sale, the till keeps it only until the app closes, and an answer that arrives after the app closed is lost. The payment doesn't store its provider, so a method that was pointed at another provider without a driver here counts as a missing driver, and the release is offered. The older release of a payment that a restart left unchecked (`releaseUncheckedLeg`) doesn't read that answer: it asks the cashier to confirm that no charge is left with the provider. An `authorized` payment taken by a driver that captures on the device itself gets no release. A payment that is still being checked can't be released until the check ends; if the driver never answers, that is after a restart of the app. A reopened sale's own unfinished cancel (`voidReopenedHold`) has the same dead end without a driver and is not covered, and neither is a captured payment that must be read again after a restart (`restartLegs.recheck`).
      - **Amended 2027-01-02 (Front desk, #3669):** when the last payment ends, a line taxed from its class takes today's rate, as fees, shipping and WooCommerce lines do; the price stays as parked; a rate given by the app stays; the cashier is told the old and the new total as now. Before, such a line kept its parked rate for good, and one sale was taxed at two rates: a product of 20.00 and shipping of 5.00 parked at 10 % and opened at 30 %, with an untaxed fee of 10.00 and prices without tax, came to 38.50 once the payment was voided, and to 42.50 without a payment. It is 42.50 in both cases now. With prices that include tax the total stays and only the tax moves, which is still not told. Left as they are: a draft opened with a payment before this change has lost the mark that its rate came from a class, so its lines keep their rate; a copy split off while a payment holds keeps the parked rate.
      - **Amended 2026-11-22 (Front desk):** the draft's lines keep their parked tax rates, under every granularity (fees and shipping: row 497).
      - Built 2026-11-22 (row 497): `restoreOrderDraft` holds the parked tax lines of Woo lines, and of fees and shipping in every granularity, and the hold ends when no parked leg is still captured or in motion: the next build then re-derives today's rates. A fresh Woo coupon replay (`woocommerceCouponReplay`) over a held line keeps the line's parked rate (pinned under exclusive prices); the coupon's own figures, its tax split under inclusive prices included, are a separate row.
      - Built 2026-11-22 (row 498): a Woo coupon replayed over a held line re-prices at that line's parked rates (rates keyed per line in woocommerceCouponReplay), so in an inclusive store the total, and in every store the coupon's discount tax, hold under taken money. Row 497's H8 covers an exclusive store only; before this row an inclusive store's replay moved a captured 990 total to 999 (a 10% line resumed under 20%), so the line above was not proven for inclusive stores until R1.
    - **The stored order.** `finalizeOrder` writes the order's `coupons` (code, id and figures) and each line's
      `regularUnitPriceMinor` into `pos_orders` v9 (d2). An order without coupons or regular prices is stored
      exactly as before.
    - **`exclude_sale_items` stays refused.** This amends (d1)'s "(d3) lifts the refusal". The coupon engine finds
      sale lines from WCPOS's `_woocommerce_pos_data` (price below regular price). Given that data, its first step
      also resets each line's total to that price times the quantity, which drops the line's manual discounts and
      its share of the order discounts before the coupon. Lifting the refusal needs the engine to tell sale lines
      apart without that reset; until then a coupon that excludes sale items is refused with its reason. The
      regular price is still stored, because (d4) sends it.
    - **Tests.** 14 mutations of the new code were each killed by the pos tests (listed in the PR).
  - **(d3c) as built (2026-10-07): the sale applies coupons.** `@tallyui/pos`; the sale API only.
    - **`applyCoupon(code)` and `removeCoupon(code)`.** `useSale` returns both. `applyCoupon` resolves to the
      refusal to show, or null once applied. `removeCoupon` ignores the gate, so a coupon can always come off; it
      refuses only while a failed save is pending, as every mutator does, and a code that is not applied changes
      nothing. Codes are trimmed and lower-cased.
    - **The gate (R3).** `applyCoupon` refuses with "This store's plugin does not support coupons yet" when any of
      these holds:
      - the store's capabilities do not say `coupons: true`;
      - the app passed no coupon source;
      - the tax context is not WooCommerce's, where the builder would hold the code but compute no discount.

      It refuses before it looks the coupon up.
    - **The source.** The app passes `coupons: SaleCouponSource`:
      - `find(code)` gives the published coupon with its id, its usage already counting the till's own unsent
        orders (amendment 2);
      - `productCategories(ids)` gives category ids for lines restored from a parked sale.

      Building that source over the till's `coupons` collection and `pos_orders` is a later step. Until then no
      app can apply a coupon, so a visitor sees no change.
    - **Validation.** `validateCoupon` runs before the builder, against:
      - the sale's product lines in major units;
      - the codes already applied, and which of them are individual use;
      - the display subtotal as the spend basis;
      - the customer's email and numeric id;
      - the clock.

      Each refusal code has its own cashier-facing sentence (`couponRefusal`). The spend basis is parity-unverified,
      as `validate.ts` already lists.
    - **Categories.** `add()` records each product's category ids as the line is added, in one live map that every
      coupon context passes to the replay. A line added after a coupon therefore gets the coupon's category rules.
    - **Resume re-applies.** A parked sale's codes are looked up and validated again on resume, one by one, against
      the restored lines and the codes kept so far. Any code that is missing, invalid, or behind a closed gate is
      dropped, and the message says why ("Coupon x was removed: …"). The draft is removed only after this, so a
      source that fails leaves the parked sale in place.
    - **Not in d3c.** Applied coupons are not checked again when lines, the customer or the tender change. The
      store checks them again at push, and a refusal there takes (d4)'s path.
    - **Tests.** 16 mutations of the new code were each killed by the sale tests (listed in the PR).
  - **Rulings on (d4) (front desk, 2026-10-07):**
    - **Q-d4-1, version 6 is the carrier.** A coupon sale goes as `order.create` version 6. The WooCommerce coupon
      lane is the plugin lane asking for it: its mapping needs the coupons, the regular prices and the attributes in
      the envelope.
    - **Q-d4-2, one version for everything v9 stores.** Version 6 carries the order's coupons, each line's
      `regularUnitPriceMinor` and #495's `attributes`, and the receipt's coupon rows, for the same reason as R1.
    - **Q-d4-3, the refusal.** A store that refuses a coupon answers `coupon_invalid`, with the store's own code in
      `error.data.storeCode` and the coupon in `error.data.couponCode` when known (`OrderCreateCouponInvalidData`).
      The WooCommerce lane confirms the store's codes.
    - **R4, a different store total is never accepted silently.** A store that checks the envelope's grand total
      before it creates the order, and computes a different one (coupon rules or rounding drift), refuses with
      `total_mismatch` and its totals (`OrderCreateTotalMismatchData`). The reopen then treats it as for
      `coupon_invalid`: store-priced coupons are carried when the carry is exact, else it refuses with
      `coupon_carry_inexact`; dropping them is the explicit `withoutCoupons` choice. A minor-unit tolerance needs evidence from the store lane first.
    - **The R4 exception, a store that creates before it can compare.** WooCommerce creates the order, completed
      and paid, before the till sees its total. There the result stays `applied`, with `serverRefs` and the v5
      `total_mismatch` warning, and the order shows in needs-attention. There is no reopen, because the store already
      holds the sale and a resubmit would charge it twice. The result carries the POS total (`expectedMinor`), the
      store total (`serverMinor`) and the store order (`serverRefs.orderId`, `displayId`), so the merchant can fix the
      order in WooCommerce. A rejected `total_mismatch` stays for stores that check first.
    - **Order of work.** (d4a) the envelope in `@tallyui/core` and `@tallyui/pos`; (d4a-woo) the WooCommerce mapping
      in `connectors/woocommerce` (`createWooCommandTransport`), this lane's PR; the WooCommerce app then only wires
      it and proves it in a browser; then (d4b) the reopen, then (d5).
  - **(d4a) as built (2026-10-07): the envelope.** One-way; `@tallyui/core` and `@tallyui/pos`.
    - **Version 6.** Version 5 plus `payload.coupons` (`code`, `couponId`, `discountMinor`, `discountTaxMinor`, in
      the order applied), each line's `regularUnitPriceMinor` and `attributes` when stored, and `display.coupons`.
      The shared shape check validates the new fields and bounds their strings (code and display code 255, coupon
      id 64, attribute names and values 255); a duplicate code is refused. `CommandRejectionCode` gains
      `coupon_invalid` and `total_mismatch`.
    - **The precheck.** `precheckCommand` accepts version 6, refuses each version-6 field below 6 (`<field> requires
      version 6`, after the version-5 refusal), and checks that each `display.coupons` row names a code in
      `payload.coupons`, once. Unlike fee and shipping rows, it does not require a row for every payload coupon,
      because `display.coupons` is optional.
    - **Only a coupon sale goes as 6.** A sale without coupons is sent as before, byte for byte, whatever the store
      advertises; its stored regular prices and attributes stay on the till. Attributes therefore do not ride on the
      coupon gate.
    - **A coupon sale never goes below 6.** The sale offers coupons only when the store also accepts version 6;
      finalize refuses a coupon sale to a store below 6; the outbox sends a coupon sale at 6 even after an
      `unsupported_version` answer, so an older store refuses it rather than receiving it without its coupons.
    - **The cap guard.** `ORDER_CREATE_MAX_VERSION` (6) is the till's highest version. A test pins `pos_orders`'
      `sentVersion` and `downgradedFrom` maxima to it, so a version 7 fails a test instead of shipping behind the
      schema.
    - **Tests.** 17 mutations of the new code in `@tallyui/core` and `@tallyui/pos` were each killed (listed in the PR).
  - **(d4a-woo) as built (2026-10-07): the WooCommerce mapping.** One-way; `@tallyui/connector-woocommerce`.
    - **The gate.** `orderCreate` is 6 when `/status` lists `order_create_v5` and the coupons gate (R3) passes; else
      the rule before. `WOO_ORDER_CREATE_VERSION` stays 5. This amends R3's "decided by capability alone": 6 also needs the
      `/site` version, so a failed `/site` read gives 5 and closes coupons. At push time the transport's `acceptsCoupons`
      (closed when absent) refuses a sale that still carries coupons as `coupon_invalid` with
      `storeCode: 'coupons_unsupported'` and no request (R2's push-time refusal); d4b reopens it.
    - **The body.** Only an envelope with coupons changes. It gains `coupon_lines` (the codes, in the order applied)
      after `shipping_lines`, and every line gets one `_woocommerce_pos_data` entry with `price` (the line's
      pre-coupon unit price; six decimals, half up, when it is not a whole number of minor units) and `regular_price`
      (the stored regular price, or `price`). On an inclusive line `price` uses the stored gross line discount; without it
      the order is refused as `unsupported_tax_mode`. A custom line keeps its single entry, with `tax_status` after them. Line
      `subtotal` and `total` are the pre-coupon figures; WooCommerce applies the coupons itself.
    - **The refusal.** HTTP 400 `woocommerce_rest_invalid_coupon` is rejected as `coupon_invalid`, not retried. The
      message is the store's with tags removed and entities decoded (a numeric entity outside Unicode stays as text), then
      any `<` or `>` left is removed; `data` is `storeCode` and, when the first quoted text matches a coupon of
      the sale ignoring case, that `couponCode`. The store's `new_draft_order_id` is not carried.
    - **The R4 exception in practice.** A 201 whose store total differs stays `applied` with `serverRefs` and the
      `total_mismatch` warning; this needed no new code.
    - **Tests.** 14 mutations of the new code were each killed by the connector tests (listed in the PR).
  - **(d4c) as built (2026-10-14): Any picks (#495 c/d).** One-way; `@tallyui/core` and `@tallyui/pos`. It reverses one
    rule of (d4a) for one case.
    - **Why.** WooCommerce writes a variation's "Any" attribute onto the order line with an empty value (dev store
      order 348, line 325), so the cashier's pick reaches the order only if the till sends it.
    - **The marker.** A line's `anyAttributes` names the attributes the cashier picked. The picks themselves sit in
      `attributes` beside the variant's fixed options. `pos_orders` version 10 adds `lines[].anyAttributes`; its migration
      is the identity, through `addPosOrderCollection`. Older lines have none.
    - **Version 6.** `anyAttributes` is a version-6 line field. The shape check requires unique, non-empty names of at
      most 255 characters, each naming a non-empty value in the line's `attributes`. `contentVersion` is 6 for a sale
      with coupons or a picked line. A version-6 envelope carries `coupons` and `display.coupons` only when the sale has
      coupons. Finalize refuses a picked sale to a store below 6, and the outbox never downgrades one, as for coupons.
    - **What it reverses.** (d4a) said only a coupon sale goes as 6. A sale with picks now goes as 6 too. Every sale
      without picks is sent as before, byte for byte.
    - **The cart.** A pick is part of a line's identity: the same variant with different picks makes separate lines.
      Only local "Any" groups (no group `id`) can be picked; global `pa_*` attributes are #572.
    - **The picker.** `Catalogue` asks for a value for each local "Any" group when `pickAnyOptions` is set; an app sets
      it only when the store accepts order.create version 6.
    - **WooCommerce.** The transport appends `{ key, value }` line meta for each picked name, after `_woocommerce_pos_data`
      on a coupon line. The key is the name in lower case with each space as a hyphen, which is how the dev store keyed
      "Size" and "Shoe Size"; the sent value replaced Woo's own empty row rather than adding one (2026-10-14 proof). A
      name with any other character is not sent, so Woo keeps its empty row for it, as before.
  - **Rulings on (d4b) (front desk, 2026-10-07):**
    - **Q-d4b-1, the marker.** `pos_orders` v9 carries one optional `reopenedAt`. Needs attention hides a rejected
      order that has it; the order stays as the record and is never sent again. (Hiding superseded by R5 amended.)
    - **Q-d4b-2, the payments.** The parked sale carries the refused order's payments as stored, and the cashier
      collects the difference.
    - **R5, counted once.** A rejected order with `reopenedAt` counts nowhere: not in the Z report, the cash counts,
      or any local expected figure. Its payments count once, on the new order. R5 covers open sessions only
      (Q-d4b-5). (Superseded by R5 amended.)
    - **R5 amended (front desk, 2026-10-13).** A refused order counts nowhere only once a finalized successor exists:
      an order whose `saleId` is its id. Until then it counts in expected cash, `salesCount`, the close check and the
      Z as any rejected order does, and stays in Needs attention. A parked draft is not a successor, so a discarded,
      replaced or crashed draft changes nothing. `reopenedAt` has no accounting meaning. Reopening an order that
      already has a draft returns that draft; one with a finalized successor cannot be reopened. Blocking count and
      close while a draft exists was rejected: a forgotten draft would lock the session.
    - **Q-d4b-3, the rebuild.** The parked sale is rebuilt from the stored figures, with no snapshot field:
      - parked prices kept;
      - discounts as fixed amounts with their labels;
      - each product line's tax class from the catalogue, else `standard`;
      - stored regular prices kept;
      - no coupons.
    - **Q-d4b-4, the action.** A cashier action, `reopenRefusedOrder`, for `coupon_invalid` and `total_mismatch`
      only. The refusal's message is the note's prefix. Those two codes get no Retry. The UI is phase (e).
      - *Amended 2026-11-10:* the note's prefix is superseded by ADR-083 condition 1. The refusal stays on the
        refused `pos_orders` row's `error`, and the reopened draft's note holds only the cashier's note. A
        prefix left by @tallyui/pos 3.12.0 is stripped when the order.create command is built.
      - *Amended 2026-12-05 (#1817, desk ruling uvp):* `unknown_variant` reopens too (`REOPENABLE_CODES`). Its draft
        is marked `reopenedFor: 'unknown_variant'`, and on it alone the cashier may take a line off and the till pays
        the overpayment back leg by leg (ADR-090, "Pay-back on a reopened unknown_variant sale"). Neither Retry nor
        `requeue()` resends it.
      - *Amended 2026-12-23 (Front desk, #3215 item 1):* the pay-back applies to `coupon_invalid` and `total_mismatch`
        too, without the line-removal rules, when the sale's new total is below what was paid. Cash goes back first,
        then a payment whose method allows a partial refund, recorded once as "Refund owed" on the receipt, Orders
        and the Z. ADR-090, "Pay-back on a cheaper reopened sale", has the rules.
      - *Amended 2026-12-23 (Front desk, #3227):* ruling 3 of that day, a closed session keeps its refusal, extends to
        late sales (`lateSessionId`, no `sessionId`). The closure does not record whether it counted the payment, and
        finishing in the open session can count late cash twice when the opening float already holds it. So a late
        sale that came back cheaper is neither finished nor discarded unless the session it was late for is the open
        one; `overpaidLateSale` says so. The cash case could be finished before #3227 (the difference went out as
        change) and no longer can. The way out is #3229: a closure that records which payments it counted.
      - *Limit (#3230 item 1):* a cheaper sale whose cash difference was handed back, and that the store refuses again,
        can't be reopened (`paid_back`). Before #3227 that cash was stored as change and the sale reopened.
    - **Q-d4b-5, a closed session.** A refusal that arrives after the order's register session has closed is refused
      by `reopenRefusedOrder` with `session_closed`, and the order stays in Needs attention for a manual settle. The
      closed Z report has counted that cash, so carrying the payments would count it twice and dropping them would
      orphan it. The manual-settle wording is phase (e).
    - **Amended (Front desk, 2026-11-21): a coupon refused at send.** "A paid sale refused at send for its coupon is
      recorded at the amount charged. Reopen carries each coupon at its stored per-line amounts, priced at the coupon
      step and sent as line discounts with no code; a sale whose session has closed and counted it is re-sent with its
      original time and register and no session (so no late-sale correction counts it twice), marked locally as
      counted in that closure, and the frozen closure is never altered." For a coupon sale this supersedes Q-d4b-2's
      "the cashier collects the difference" and Q-d4b-3's "no coupons" as the default; the explicit `withoutCoupons`
      drop keeps them. The closed-session part supersedes Q-d4b-5 for a closure that counted the order. It is
      implemented: a carried reopen whose closed session's closure lists the order is drafted *after close* and
      finalized with its original `createdAt` and `registerId`, `countedInClosureOf` set and no session, and finalize
      refuses `AFTER_CLOSE_PAYMENTS_CHANGED` unless its payment legs are the ones that closure counted, its fees,
      shipping and tax are the refused order's, and its total is the legs' sum, so it gives no change. The Front desk
      ruling of 2026-11-21: "After-close reopen only for the exact carry, and finalize refuses
      AFTER_CLOSE_PAYMENTS_CHANGED unless payments match the refused order's in count, method and amount. An inexact
      carry or a drop after close stays refused (session_closed); it goes to the Needs-attention row for a manager,
      never a silent uncounted payment." and "a closed session whose closure does NOT list the order still refuses
      session_closed". So after close an inexact carry, a drop, a draft parked while the session was open, and a
      successor already counted (`countedInClosureOf`) refused again all refuse `session_closed`, as do a counting or
      missing session; `stampSession` leaves a counted successor in no session.
      - When the carry cannot be proven exact: "refuse the automatic carry with coupon_carry_inexact, but Needs
        attention must not be a dead end: today's drop reopen stays available there as an explicit, labelled choice
        that shows the amount still to collect ("Reopen without the coupon: 2.00 to collect"). Never automatic, never
        silent."
      - In code: `reopenRefusedOrder` refuses with `coupon_carry_inexact` and `toCollectMinor` when the rebuilt sale
        does not equal the stored one line by line, when a coupon has no per-line amounts (WooCommerce replay coupons
        and orders stored before schema 13) or names a line the order does not hold, or when the store takes
        order.create below 4 (or its capabilities are not known). A carried line's amount is its stored amountMinor,
        else, on a line only one coupon priced (outside WooCommerce rounding), the coupon total the stored line holds
        (unit price × quantity − discounts − net), else its stored shares. A line several coupons priced in a store
        whose prices include tax can therefore refuse: its shares are split ex-tax and tax separately and need not sum
        to what was charged, and a remainder would prove the line but not each coupon's part. `{ withoutCoupons: true }`
        is the explicit drop. `{ withoutCoupons: true }` against a parked carried draft refuses `carried_draft_exists`
        rather than return it. Receipts show each carried coupon as a row on each line it priced, labelled
        `coupon <code> not accepted at send`. A carried coupon whose lines are not all in the receipt's tax mode shows
        its shares on every line, and its last line takes what its other rows leave of its display row, so its rows
        add up to it even when tax rounded over lines and charges puts its shares a cent off.
      - No new money while the carried amount is stale (#3652, #3654): after a change to the sale's lines or customer
        the amount was for another sale, so `startTender`, `setTender` and `addTender` refuse with
        `COUPON_CARRY_STALE` until the change is undone. Not every change can be: a sale parked or reloaded while
        stale, taxed again at other rates, or with a split line stays stale. A change on the payment screen shows that
        sentence at once, and again after a payment is voided there, because without a reader the card is charged on a
        separate terminal before the payment is recorded. A reader not yet asked is not asked (`coupon_carry_stale`);
        the answer of one already asked is never dropped because of the coupon. A payment in motion can still be
        reached (ADR-091's rule for a stopped sale). When the till knows that another order finished the sale, a press
        on Pay or Complete answers with the sentence for a finished sale, not the coupon one: a sale reopened then
        could be paid twice. A coupon sentence already shown gives way as soon as that order is found, in the cart, on the
        payment screen and on a card reader that was not asked (#3659).
      - Status: the closed-session part is implemented (PR B, D2). Until the Needs-attention reopen row lands, the explicit
        choice exists only at the pos API. That row is not parked; Front desk, 2026-11-21, set its place: "finish coupon B
        as planned; then take the gap items that unblock the most connector rows before the Needs-attention row".
  - **A WooCommerce-side item: the refused create's leftover order** (the WooCommerce lane's probe on the dev store,
    2026-10-07; not checked on HPOS stores):
    - A create refused with `woocommerce_rest_invalid_coupon` still leaves an order in WooCommerce. It is
      `checkout-draft` and unpaid, has no coupon lines and the total without coupons, carries `_woocommerce_pos_uuid`,
      and the 400's `data.new_draft_order_id` names it.
    - A later create with the same uuid reuses that order and answers 200 with it, still `checkout-draft`: completed
      and paid are not applied, with or without the coupon. A resend would therefore look applied for an unpaid
      draft. The till never resends such an order: `requeue` skips `coupon_invalid` and `total_mismatch`, and the
      reopen's sale is a new order with a new id.
    - Still to do, on the WooCommerce side: one refused create should not leave a draft behind. The mapping cancels
      the order `new_draft_order_id` names, or the plugin removes it on refusal; reuse is ruled out by the 200 above.
      The WooCommerce lane picks the side and owns the change (TallyUI's fork for anything in the plugin).
  - **(d4b) as built (2026-10-07): the reopen.** One-way; `@tallyui/pos`.
    - **Counted once (R5).** `replacedOrderIds(orders)` finds refused orders with a finalized successor in the list.
      Until then they count like any rejected order; once replaced, they are left out of:
      - `needsAttention`;
      - the outbox's `rejected` count;
      - the Z report (`writeClosure`);
      - `useRegisterSession`'s expected figures, `salesCount` and close-approval check.

      A register session's figures read the links of a sale's chain from all refused orders (`replacedOrderIds(orders, refused)`, #3555).
      A refused order leaves a session's money figures only when a later order of the same sale is among the session's own orders, because otherwise its payments would be in no report. A later order that is there only for its card check (`toCheckSessionId`) takes no money out. It does count for the list of cards to check. That is a safeguard: a refused order has no card to check today, so the list is the same either way.
      `isReopened` only tells that a reopen was started; it has no accounting meaning.
      `requeue` never resends `coupon_invalid` or `total_mismatch`, nor (#1925, 2026-12-10) the payload-final
      `tender_mismatch`, `overpaid`, `underpaid` and `invalid_quantity`.
    - **What one sale counts as (2026-12-25, #1810).** `saleFigures(order)` is the one rule for the Z report's and the open drawer's
      sales count, and for an app's own reports. A sale the store settled away, an admin rejected or a manager discarded with pay
      back does not count. Nor does an applied sale with a till payment that failed to capture or is not confirmed; its other payments still count as taken,
      so a sale can be out of the count and the tax while its cash is in the takings. An app leaves out `replacedOrderIds(orders)`
      first.
      A later answer from the store changes both (ADR-080 amendment 10).
    - **Retry.** Needs attention offers no Retry for a code `requeue` does not resend (`isRequeueable`, exported from
      `@tallyui/pos`).
    - **`reopenRefusedOrder(orderId, deps)`.** It refuses with `ReopenRefusedOrderError`, whose `reason` is one of:
      - `not_found`;
      - `not_rejected`;
      - `code_not_reopenable`;
      - `already_replaced`, when a finalized successor exists;
      - `session_closed`, when the order's `sessionId` names a session that is not `open` or is missing. A late
        association (`lateSessionId`) does not block.
      - `coupon_carry_inexact`, with `toCollectMinor` (ADR-077 coupon amendment above);
      - `carried_draft_exists` (same amendment);
      - `open_in_cart` (2026-12-23, #3216), when a mounted `useSale` holds the sale. It comes right after
        `already_replaced`, and is asked again directly before a draft is written.
      - `returned_line` (#3648), when a line has a quantity below 0. It comes before the session and the parked draft
        are read.
    - **The parked sale.**
      - **Its id is the refused order's id.** A second call returns the draft already written, unchanged (except
        `withoutCoupons` against a carried draft; see the coupon amendment). When the sale is finalized, its `saleId`
        names the refused order, and the new order gets a fresh id. A prefixed id would be longer than the 36
        characters `saleId` allows.
      - **Line discounts.** When the receipt rows can be trusted, the line discounts come from them as fixed amounts
        with their labels, and the order discount as one fixed `Discount`. The rows can be trusted when the order has
        `display` and no line is in the other tax mode. Otherwise each line gets one fixed `Discount` of its stored
        `discountMinor`, in the line's own mode. Neither the receipt rows nor the stored discounts include coupons.
      - **Line figures.** Each line keeps its stored tax rates and regular price. Under WooCommerce rounding the tax
        class decides the rates instead: the catalogue's class (`taxClassOf`), else `standard`. Custom lines keep
        their own class and status.
      - **Fees, shipping and payments.** Fees and shipping are copied. Payments are copied with method, amount and
        reference.
      - **The customer.** It is copied when it has an id and a name and passes `customerRefusal`.
      - **The note.** It is `Refused by the store: <message>`, followed by the original note on a new line.
      - **Coupons.** None, unless the coupon amendment above carries them.
    - **The order of writes.** The draft is written first. The order is then marked with `reopenedAt` inside
      `incrementalModify`, only while it is still rejected and unmarked, so a mark made in the meantime stands.
      A crash after the draft write leaves the order counted once (the draft is not counted); the next call marks it.
    - **Resuming.** "Parked prices kept" is the caller's choice: phase (e) resumes the draft with
      `resume(id, { keepParkedPrices: true })`.
      - **Open.** A reopened draft finalized after its refused order's session has closed carries payments that closed
        Z already counted; phase (e) decides how resuming such a draft is handled.
        - *2026-12-05 (desk ruling uvp, D1):* line removal is refused on an after-close draft (`SALE_HAS_PAYMENT`).
          The rest of this open point stands.
      - **Open.** `reopenRefusedOrder` sees only parked drafts. Resuming the draft deletes it, so a second reopen
        while the sale is in the cart writes a second draft with the same payments, and two finalized successors
        would both count. Phase (e) must not offer or run Reopen while the live sale's id is the refused order's id.
        - *2026-12-23 (#3216):* closed for a sale held by a mounted `useSale`, which is refused as `open_in_cart`.
          Still open for a sale held by an `OrderManager`, for a sale screen hidden with React's `Activity`, and for a
          screen closed while its finished order is still being saved. An app names the cart's sale in `heldSaleIds`.
        - *2026-12-23 (Front desk, the successor check):* closed where the second order is made, for a `useSale` that has
          `orders`. Before it finalizes a resumed sale, or one with a `reopened` payment, that is not a store order,
          `complete()` asks `pos_orders` for an order with this `saleId` and an id of its own. If there is one, no order is made. When the
          copy holds only reopened payments, which that order holds, the copy and its draft are cleared
          (`SALE_FINISHED_ELSEWHERE`). When a payment was taken on the copy, nothing changes
          (`SALE_FINISHED_ELSEWHERE_PAID`), so the cashier can give it back. `resume` clears a copy of the first kind and
          opens one of the second, with the sentence `complete()` would give. A failed read finalizes nothing.
          A payment taken on the copy is the copy's own when that order does not hold it: a server payment is matched by
          its id, any other by its method and `takenAt`. A pre-filled payment has no time on the copy. While the app runs,
          `complete()` remembers which cart payment each payment of the order was made from. A payment is the order's when
          the order's payment has the same id, or was made from it, and in no other case (#3274): an equal payment of an
          order the till does not know, from before an app restart or from another till, does not cover it. The one
          exception is a payment whose id is not a UUID, which only a version up to 6.56.0 wrote: it is matched one for
          one by method and amount, never with a card reader payment. A payment without a time is in no register figure
          until its order is stored. When the till cannot give an own payment back, the
          sentence is `SALE_FINISHED_ELSEWHERE_READER`: park the sale and ask a manager. The start-up scan keeps a
          draft with an own payment (see the note of 2026-12-25 below), and `countEachSaleOnce` counts
          such a payment while no stored order holds it, so it is in the drawer and on the Z once. `cancelReopenedHold` and `releaseReopenedHold` ask for the finished order before they
          send anything.
          Still open: the other order's insert has not ended when the copy asks; an `OrderManager`, or a `useSale` without
          `orders`.
        - *2026-12-25 (Front desk, a leftover copy after an app restart, #3274 items 10, 13 and 14):* the stored orders are
          asked for every resumed sale that is not a store order, at `resume` and at `complete()`, not only for a sale with
          a `reopened` payment. While the app passes `orders: null` (not loaded yet), or the read fails, the answer is not
          known: `resume` leaves the sale parked (`PARKED_SALE_UNCHECKED`), `complete()` makes no order
          (`SALE_UNCHECKED`, or the save error when the read fails), and nothing is removed. The start-up scan waits for the orders. When the register answers that a finished order holds a payment, the
          draft gets `finishedCopy: true` in its saved data at once, so the answer survives a restart. It is a field in
          the draft's JSON, with no schema step: an older app ignores it and behaves as before. The start-up scan removes
          a draft of a stored order only when that order holds every live payment on it, by the rule above; one that only
          looks like an order's payment, by method and amount, keeps the draft. Opening it says to give the payment back.
          A look-alike saved by 6.56.0 or older, whose id is not a UUID, cannot be told from the order's own payment: its
          draft becomes a parked sale, and opening it clears it as finished, as before. A payment in progress, an entered
          payment and every Retry of a failed save ask for the finished order for the same sales.
          Known limit: when no write of the draft succeeds after its cash was given back, and the app then restarts
          before New sale, the old draft still names that cash and the till asks for it again. The till cannot tell.
        - *2026-12-23 (Front desk, a payment in motion on such a copy, #3221 item 14):* when another order finished the
          sale, `complete()`, `resume` and `switchSale` no longer say to finish the payment in progress, because the
          customer would pay twice. While the till can void it, the sentence is `SALE_FINISHED_ELSEWHERE_IN_MOTION`: void
          it, then park the sale and resume it to clear it. A card reader payment that is already authorized cannot be
          voided at the till, so it is answered as a captured one: `SALE_FINISHED_ELSEWHERE_READER`. With no finished
          order, `PAYMENT_IN_MOTION` stays. `complete()` asks without its lock, because a lock refuses the reader's
          answer, and the sentence fits the sale as it is after that answer.
        - *2026-12-23 (the pane tells it without a press, #3221 items 17 and 19):* `useSale` watches the stored orders
          while the sale is a reopened one, and returns the sentence as `finishedElsewhere` as soon as another order that
          finished it is stored. `TenderPane` shows it above its tender, reader and cancel-payment views. With nothing to
          give back the sentence is `SALE_FINISHED_ELSEWHERE_OPEN`: take no payment, park the sale and resume it to clear
          it. While the reader collects, the pane says to cancel the payment, since that view has no Void. It only tells:
          the pane still takes a payment, and `complete()`, `resume` and `switchSale` read the orders again and answer for
          themselves. It is null while this till saves, after a failed save and on the receipt, because the stored order
          may then be this till's own. A payment in motion that the finished order itself holds is no longer answered
          with "Void it", at any of these places. `resume` clears a parked copy whenever the finished orders hold all its
          live payments, as `complete()` does. Before, it cleared only a copy that held no payment but the reopened
          ones, so "park this sale and resume it to clear it" did not always work.
          `heldElsewhere` names the payments of the copy that the finished orders hold too. The pane's cancel-payment
          view leaves them out, and Back goes to the cart when no other payment is left, because voiding one would
          take back money the finished order counts. `newSale` and `closeSale` answer a payment on such a copy with
          `finishedElsewhere`, and `switchSale` reads the orders and answers likewise, a part payment included.
          While `finishedElsewhere` is set, the pane, the ledger and the cart show no pay-back and no refund due
          and offer no discard, because the finished order has settled the payments it holds. The change of cash taken
          on the copy that it does not hold still shows. The cart shows the sentence as well.
        - *2026-12-24 (the reader is not asked, #3235 item 1; amends the entry above):* the pane told the cashier to
          take no payment and still sent one to the card reader, and a till can't give a server card payment back.
          `useSale`'s `collectTerminalLeg` now refuses before the reader is asked. While `finishedElsewhere` is set it
          answers `refused` with that sentence and records no payment. A reopened sale reads the stored orders once more
          after the write-ahead, right before the reader: when another order has finished it by then, the payment is
          marked `failed` with the reason `finished_elsewhere`. A payment voided or removed while that read ran is not
          sent to the reader either, and is left as it is. An ordinary sale reads nothing and waits for nothing.
          The reader is still asked when the read fails or takes longer than 1500 ms, because a till that can't read
          its orders must still be able to sell; and an order that arrives while the reader collects can't stop it. Cash
          and a card payment recorded by hand are still taken with the warning, because the till can give those back.
        - *2026-12-24 (a Cancel before the reader is asked, #3248 items 1 and 2; amends the entry above):* Cancel is
          on screen while the till saves the sale and reads the stored orders, but it only told the driver, which had
          nothing to stop yet. The press was lost and the reader then asked the customer to pay. `collectTerminalLeg`
          now takes an optional `cancelRequested`. It looks at it after the write-ahead and again after that read, with
          nothing awaited between the last look and the reader. A press ends the payment as a cancellation at the
          reader does: voided, or `failed` when the till can't void it, with the reason `cancelled`. It comes before
          `finished_elsewhere`; a payment that is already gone is left as it is. The pane counts each Send's own
          Cancel, so Try again starts fresh, and it still tells the driver as well. The look after the read also uses
          the warning the till shows by then, so an order that arrives during a read that fails or takes too long
          still stops the reader. A till that restarts during these checks still lists the payment for a look-up.
        - *2026-12-28 (no new cash or hand-recorded card, #3442; amends the entries of 2026-12-23 and 2026-12-24):* a
          sale that another order had finished still took cash and a card payment recorded by hand, with only the
          warning. The reason was that the till can give those back, but until somebody noticed the warning the customer
          had paid twice. While `finishedElsewhere` is set, `addTender` and `setTender` now record nothing and set
          `SALE_FINISHED_ELSEWHERE_NOT_TAKEN`. That sentence says to hand back any cash and to reverse a card charged on
          a separate terminal on that terminal: the money may have moved before the press, nothing is recorded, and the
          till can't reverse a charge made on a terminal it does not drive. Two things stay open.
          `settleEnteredPayment(true)` still records a payment that was taken before a restart, so that it can be given
          back. Checkout still opens, because the cashier gives back earlier cash there; it fills in no card amount.
          Take stays enabled and answers with the sentence. A window stays: a payment recorded before the other order
          arrives, or before the till has read it, is on the sale, and the sentence to give it back covers that.
        - *2026-12-24 (Front desk, switching away from a partly paid sale, #3236; amends the two entries of 2026-12-23
          above):* `switchSale` refused a partly paid sale, and any sale in the tender stage, so a customer who went to
          fetch the rest of the money blocked the till. It now parks the sale with its payments, from the cart and from
          the tender stage, as v2 does. Opened again, the sale is in the cart, still paid, and Pay asks for the rest. The
          amount on the keypad is dropped. The money stays in the register session that took it, so the closure counts it
          while the sale is parked, also when the sale is finished in a later session.
          It still refuses, and changes nothing, while the sale saves, a register close runs or a card reader collects;
          with an unresolved partial charge or a payment in motion; and in the tender stage with nothing taken, with
          nothing left to pay, or with a tender that was set but not taken, which would come back from the draft as money
          taken. A payment recorded while the switch saves refuses it too, and the sale stays with both payments.
          A copy that another order finished is parked when that order holds its payments, a payment in motion included,
          and is cleared when it is opened again; `switchSale` no longer answers `SALE_FINISHED_ELSEWHERE_OPEN`. With a
          payment the order does not hold it answers what to give back. `park()` from the tender stage, `closeSale` and
          `newSale` are unchanged.
          Still open: the customer who never comes back. Their money is on the closure and no order is in the store; the
          only way to give it back is to open the sale and void the payment. When that happens in a later register
          session than the one that took the money, no closure shows the cash going out: the later one expects nothing
          back and counts short by that amount, unless a pay-out is recorded by hand. That is older than this change
          (a parked sale did it already) and is #3253.
    - **Tests.** The first review's 21 reopen mutations were each killed on its head. On the final head, 15 mutations
      of the review fixes and the amended R5 were each killed by the pos and components tests. They are listed in the
      PR.
  - **(d5) as built (2026-10-07): same-register reuse.** One-way; `@tallyui/pos`. The app wires both pieces. Nothing
    is written to `coupons` (#53).
    - **`createSaleCouponSource({ coupons, products, orders, now? })`** is the `SaleCouponSource` that `useSale` takes.
      - **`find(code)`.** It looks up the code with an indexed query, then by a lower-case scan, because WooCommerce
        may store capitals. It returns `null` when:
        - no coupon matches;
        - the `discount_type` is not `percent`, `fixed_cart` or `fixed_product`;
        - the `id` is not an integer;
        - the coupon has no `amount`.
      - **The overlay.** The till's own uses are added to `usage_count` and `used_by` (the customer's WooCommerce id,
        else their lower-cased email, as the validator compares them).
        - A `pending` order always counts.
        - An `applied` order counts while its `updatedAt` is later than the coupon document's last local write, and
          for at most `APPLIED_USE_GRACE_MS` (10 minutes) after it.
        - A `rejected` order never counts.
      - **Why the window.** RxDB's downstream writes nothing when a pulled document equals the stored one (rxdb 17.5
        `replication-protocol/downstream.js`), so the last-write time alone could count an order for ever. Once a
        coupon order applies, the store's figure is the one that counts.
      - **`productCategories`** reads the directly assigned categories from `products`.
    - **`startCouponUsageRefetch({ orders, coupons, enqueue, reSync, now? })`.** When an order with coupons becomes
      `applied` within the grace window, it hands that order's local coupon documents to the coupon feed's `enqueue`,
      as `refreshOnly` entries, and calls `reSync()` once. Each order is handled once per run.
      - A failed read is logged through `saleLogger`; the order stays handled.
      - Nothing is enqueued after `stop()`, including a read still in flight.
      - The app passes `connector.reconcile.coupons.enqueue` and the coupons replication's `reSync`.
    - **Known limits (advisory; the store decides).**
      - A pull that starts before the store records the use, and lands after the order applied, moves the coupon's
        last-write time without the use. Until the next pull, this register can then accept a limit-1 coupon once more.
        The store refuses it as `coupon_invalid`, and (d4b) reopens the sale.
      - The store records the use when it creates the order; this register marks the order applied only when the response
        arrives. A pull that lands between the two writes the coupon with the use, and the still-pending order counts it
        again. Until a later pull changes the coupon or the grace window ends, this register can then refuse the coupon as
        used up when the store would accept it.
      - Other registers see the use only on their own next pull of that coupon.
    - **Tests.** The reviewer applied 21 source mutations and 17 refetch mutations. All were killed except two refetch
      mutations, which are equivalent. The review fixes (2026-10-13) added 8 more, all killed, one of them by
      `packages/integration-tests/src/woo-coupon-refetch-wiring.test.ts`, which also proves the wiring typechecks. They
      are listed in the PR.
  - **Amendment 3 (front desk, 2026-10-07): the sale takes the platform's discount codes.** One-way; `@tallyui/pos`.
    This follows Paul's ruling of 2026-10-07: each platform keeps its own model, and the POS is not normalised to WCPOS
    v2's shape. The (d3c) sale API put WooCommerce's coupon rules inside `useSale`. (d6) moves them behind a contract
    that the connector's app supplies. No behaviour changes, and #513 to #522 are not reworked.
    - **The contract, `SaleDiscountCodes`.** `useSale({ discountCodes })` replaces the `coupons` option. It has five
      parts:
      - `supports({ capabilities, rounding })` says whether this sale can carry codes at all;
      - `find(code, state)` gives the platform's own record of the code, or a refusal in the platform's own words;
      - `check(code, found, state)` gives a refusal, or null, against the sale as it stands (its lines, the codes
        already accepted, the customer, the categories);
      - `apply(builder, state)` puts every accepted code into the order builder;
      - `beforeResume(state)`, optional, loads what a parked sale needs before its codes are checked again.

      Each call's `state.accepted` is a copy taken for that call, so an implementation that reads it after its own
      `await` does not see codes accepted later (review of #525).

      `useSale` keeps the steps and messages around it: trimming and lower-casing, the gate (capabilities say
      `coupons: true`, the store accepts `order.create` 6, and `supports`), a stale answer after `newSale`,
      re-applying on resume, and `removeCoupon` through the implementation that accepted the codes, even after the gate
      closes. A refusal is shown to the cashier as given. A thrown `apply` leaves the code off the sale. Refusing a
      code already on the sale is the platform's: WooCommerce's `find` does it before any lookup, as (d3c) did.
    - **The WooCommerce implementation.** `woocommerceDiscountCodes.createDiscountCodes(source)` is (d3c)'s rules over
      (d5)'s source, unchanged: `supports` means the WooCommerce tax strategy, `check` is `validateCoupon` with
      `couponRefusal`'s sentences, and `apply` is `setCoupons`. `createSaleCouponSource`, `startCouponUsageRefetch`,
      `couponRefusal` and the `SaleCoupon` types move with it, under `woocommerceDiscountCodes` and
      `packages/pos/src/sale/woocommerce/`.
    - **What stays WooCommerce-shaped, on purpose.** The order builder's coupon replay (`OrderCouponContext`,
      `woocommerceCouponReplay`), `pos_orders` v9's coupon fields and the `order.create` 6 envelope are as (d1) to
      (d4a) built them. They are the WooCommerce implementation's output, and they stay until a second platform needs
      a different one. Two fields of the contract's own `SaleDiscountState` are WooCommerce-shaped as well:
      - `categories` is keyed by numeric product id, as WooCommerce's ids are;
      - `settings.calcDiscountsSequentially` is a WooCommerce store setting.

      An implementation that does not need them ignores them.
    - **What another platform supplies.** A Medusa promotions row supplies its own `SaleDiscountCodes`: `find` over
      its promotions, `check` with Medusa's own rules, budgets and wording, and `apply` with Medusa's adjustments,
      which needs its own builder replay and its own fields in the envelope. Those are that row's design, under this
      contract.
    - **Tests.** 7 new tests use a non-WooCommerce fake. The reviewer applied 23 mutations: 21 were killed and 2 are
      equivalent. They are listed in the PR. #556 adds an eighth, for the copied `accepted`.

**Amended 2026-12-31 (Front desk, #3614): new store settings do not empty a sale that has no products.** New tax settings
or a new currency wait until the cart has no products, and the sale is then made again. It keeps its order discount,
its coupons, its note and its custom fields, as it already kept its customer, addresses and exempt mark. The coupons are
put on again by the implementation that found them, without `check`: an empty cart would fail a minimum spend that the
coupon passed. Two cases cannot stay:
- the currency changed: a fixed discount and every coupon go, because their amounts are in the old one. A percentage stays;
- the new settings do not take it any more: an order discount below `order.create` 2; a coupon when the store or the tax
  settings take no coupons, on an exempt sale without `taxExemptCoupons`, when `apply` throws, or while it still waits
  for its price after a parked sale was resumed. A coupon carried from a refused sale goes too. A coupon the store
  prices per line also goes when the change waited for the last product to be removed: its price names that line.

The cashier is told what went, in the front desk's words: "The store's settings changed, so the discount on this sale
was removed. Check the sale before taking payment." (or the coupon with its code, or both). It is a notice of its own
(`discountsRemoved`), not the sale's error, so nothing the cashier does next clears it: only dismissing it, another sale
or the receipt. A host can't turn it off in `Cart`. The note and custom fields are never named.

**Amended 2027-01-01 (#3638 item 3; front desk, 31 Dec: "the parked copy should carry it").** The notice is kept in the
sale's stored copy, as a key of its `data` JSON next to `enteredPayment`, so no stored schema changes. Whoever resumes the
parked sale, or opens the till again on a sale that was on the screen, sees it until it is dismissed. An app version from
before this ignores the key, and drops it when it stores the sale again.

A store order opened for editing gives nothing to the sale made after it was emptied: that is another sale. Its discount
and coupons are named, its note and custom fields go without a word, as before. A new default customer still starts
another sale without any of these.

## ADR-078 Register v2: take over a register, supersede its session, resume on the same device

- **Date:** 2026-10-06 · **Status:** Accepted (TallyUI's ruling on the medusapos proposal, #371; confirmed by
  medusapos the same day; a Codex second opinion folded in) · **Amends:** ADR-068 (register commands: the ledger
  rule, the conflict codes and the open payload) · **Relates to:** ADR-032 (local registers), ADR-065 (command
  fingerprints), ADR-070 (strict payloads)
- **Context:**
  - Under ADR-068 one live session per register is enforced by the store. A second till's open is refused
    `register_session_already_open`, and that rejection blocks every later command of the register on that till
    (`register-outbox.ts`, the ledger `break`). If the first till is lost, broken or replaced, the register cannot be
    used again until someone closes its session on the server. On the Medusa demo a visitor can reach this state in
    a minute.
  - A till that lost its local storage and opens again on the same device gets the same refusal for its own session.
  - The till sells offline before the store answers the open, and that money is real, so nothing may make an
    already-taken sale disappear or count twice.
  - Order fingerprints cover the payload, including `sessionId` (`pos-order/command.ts`). A resend under the same id
    with a different session would be a different command.
  - The store records `register_session_already_open` (ADR-068 decision 5), so a resend of the refused open's id
    replays the refusal.
- **Decision:**
  1. **Register contract version 2.** A store that advertises `contracts.register` including 2 receives the v2 open.
     A v1 store gets the v1 payload unchanged, and none of the following applies to it.
     - **`register.session.open` v2** adds optional `deviceName` (1–64 characters, trimmed) and optional
       `supersedes` (a session id). The envelope does not change: it rides every command, `order.create` included,
       whose canonical form is fingerprinted.
     - **The till's name** comes from Settings, else a platform label ("iPad", "Web browser"). A sheet that has no
       name shows "till …" plus the last 6 characters of `deviceId`.
     - **The wire session status** gains `superseded`.
  2. **Same-device resume, by alias.** An open from the live session's own `deviceId` is answered `applied`, with
     `register.session` set to the existing session and `register.resumed: { fromSessionId }`.
     - **The result carries the store's figures.** On a resume, `register.session` carries `openedAt`,
       `openingFloatMinor` (the store session's counted opening float) and `salesCount`. It also carries `expected`
       unless the store redacts it (blind).
     - **`fromSessionId` is a permanent alias** of that session. Every command naming it counts on the existing
       session whenever it arrives, `order.create` included, however often it is replayed.
     - **The till never re-keys a command or an order.** An unacknowledged command may already be at the store, and
       a re-keyed resend would put a second fingerprint under its id. The local session row records
       `server_session_id` and keeps its own id.
     - **`server_session_id` means one thing:** the store session this local id was resumed as. It is never the
       session that superseded this one, and it is `null` until a resume (the v0→v1 migration writes `null`).
     - **The store's opening float is the session's float.** The cash the till counted at its own open stays on the
       local row as a count. It is never a second float.
     - **The same-device check runs first,** before `supersedes` is considered.
  3. **Take over is a compare-and-set.** A `supersedes: <id>` open is applied in one transaction against the
     register's live session:
     - if `<id>` is still live (open or counting), it becomes `superseded`, the new session opens, and the result
       carries `register.superseded`;
     - if another session is live, the open is refused `register_session_already_open` with that session's data, and
       the cashier sees the sheet again;
     - if nothing is live any more, it is a plain open, applied with no `register.superseded`.
     A take-back by the first till is a new open with a fresh session id and `supersedes`. A superseded session is
     never live again. A replayed command id returns its stored result before any of these checks and changes
     nothing. Anyone who may open the register may take it over; `register_supersede_forbidden` is reserved. A
     `counting` session may be superseded.
  4. **`register_session_superseded` is final and does not block the ledger.** Every command naming a superseded
     session is refused with it. That is the one exception to ADR-068's rule that a rejection stops its register's
     ledger. The commands behind it are sent and get their own final answers, so the till keeps a record of every
     movement the store did not take. Facts on a later session never depended on the superseded one, so seq order
     still holds. The outbox applies the exception in both places it walks the ledger: sending, and the stuck-clock
     accounting.
  5. **An open travels alone.** The till ends a batch after `register.session.open`, so no command naming a session
     is in flight while its open can still be refused.
  6. **`register_session_already_open` blocks while its session is `conflict`** (decision 9). The commands behind
     the refused open wait for the cashier:
     - **Take over** requeues the refused open's document as `pending` in its ledger place (same `seq`, same
       `sessionId`), under a new `commandId`, with `supersedes` set to the live session id from the refusal's data.
       A new id is needed because the store replays the old one.
     - **Choose another register** marks the abandoned session's unsent register commands rejected locally with
       `register_session_abandoned`. That code never goes on the wire, and it does not block the ledger either. The
       commands are kept and shown.
  7. **An order naming a session the store does not hold is applied, never refused.** It carries the warning
     `register_session_unknown`. The store keeps the till's session id on the order, so an open or alias that arrives
     later (orders and register commands travel on different outboxes) still counts it, with no re-key. An abandoned
     session's orders stay on an id no session ever gets, and the register read lists them for reconciliation. The
     till reads the warning as "not known when applied", never as "abandoned".
  8. **Cash the store did not take stays visible.** Refused paid-in, paid-out and void commands (superseded or
     abandoned) stay on the till with their rejection. The superseded sheet lists them (count and total): "These cash
     movements were not recorded by the store. If the cash moved, record it again on the register now in use." The
     till never replays them on another session by itself.
  9. **Local session states** gain `conflict` (open refused, waiting for the cashier), `superseded` and `abandoned`
     (the cashier chose another register while in conflict). That is a local-only `register_sessions` schema bump
     (the status field's `maxLength` is 8), migrated in place.
     - **The stored status is an open string** (no enum, `maxLength` 20, still indexed), so a later local state
       costs no migration. The TypeScript union names today's states.
     - **A stored status this build does not know** (a later build wrote it, then the app was rolled back) makes
       the register "needs upgrade": no session of it is current or sellable, no transition, stamp or cash movement
       runs on it, it is never sent, and opening another session is refused. Each refusal is
       `RegisterNeedsUpgradeError`, which tells the cashier the till's data comes from a newer version.
     - **A conflict session leaves `conflict` only by becoming `open`** (take over applied, or nothing was live any
       more) **or `abandoned`.** Nothing else may make it non-current.
     - **In `useRegisterSession`,** a `conflict` session is current, so its sheet shows, but it takes no sale.
       While a register has a conflict session, opening on that register is refused locally with
       `RegisterSessionConflictError`; the only exits are Take over and Choose another register. *(Amended 26 Dec
       2026: at a store that cannot take over a register, which its connector says with `registerTakeOver: false`
       (WooCommerce), and below contract 2, Choose another register is the only exit, `conflict.canTakeOver` is
       false and the error's message does not offer Take over.)* "Current" is per
       register in `useRegisterSession`, so a conflict session stays current for its register; the app reaches
       another register from the conflict sheet only through Choose another register, which abandons first (step
       4). It never leaves a conflict session behind as non-current.
     - **`superseded` and `abandoned`** are neither current nor sellable, and neither blocks opening another
       session.
     - **`abandoned` is terminal:** no transition out, never sent, no stamp or cash movement on it.
     - **The ledger block follows the session, not the row.** A `register_session_already_open` rejection blocks its
       register's ledger only while its session is `conflict`. After Choose another register the refused open stays
       in history with its rejection and no longer blocks, in both places the outbox walks the ledger (decision 4).
       A later fresh open on that register is an ordinary open and may get the sheet again.
     - **Choose another register is one change:** the session's status and the `register_session_abandoned`
       rejections on its unsent commands (decision 6). The till's store has no transaction across collections, so
       the commands are marked first and the status last, and derivation finishes a half-done abandon (a `conflict`
       session with any command rejected `register_session_abandoned` becomes `abandoned`, and its remaining pending
       commands are marked). No crash leaves the two halves apart after start-up. Choose another register is refused
       while a Take over is in flight (the requeued open is still pending): abandoning then would discard the store's
       answer. Orders already sold on it offline keep decisions 7 and 8.
     - **Derived from stored rows.** The till derives resume, conflict and superseded state from the stored
       command rows (an applied row's `result`, a rejected row's `error.data`) when it starts and on every change to
       its register's command rows, not only from the outbox's `onResult` callback. Take over moves a conflict
       session to `open` (or back to `counting`) only when its requeued open is applied; refused again, it stays
       `conflict` with the new refusal's data. The outbox finalizes a command even when `onResult` throws. Derivation never
       moves a terminal status (`closed`, `superseded`, `abandoned`) back: a stored `abandoned` wins over the
       refused open's error data.
     - **Rolling back** past this build reads a stored `abandoned` as "needs upgrade" (above). That is accepted, and
       the changeset says so as a one-way storage note.
  10. **Sheets.**
      - **Already open:** "Register 1 is already open on another till (since <time>, <device name>). If that till is
        lost or being replaced, take over; sales already recorded there stay on that session." Buttons: Take over ·
        Choose another register.
      - **Superseded:** "Register 1 was taken over by <device name> at <time>. Sales already made on this till still
        sync and stay on its old session." Buttons: Choose another register · Sign out. It shows no closure; its
        only count is for refused cash movements (decision 8).
      - **Its sales** (#3302): they are on no closing report, so the orders list's Needs attention shows one entry per
        session that was taken over: how many of its sales are on no closing report and their total, all of them,
        whenever they were made. A sale reopened from the store counts without the money the store already had. "Mark as
        handled" marks the sales the entry can mark, and the entry goes when every sale is marked; no single sale gets a mark or
        a reason of its own. A sale that is not sent yet, or has its own row there, stays in the entry until it can be
        marked. The entry goes by the session a sale belongs to, a Z by the session each payment was taken in: a part
        payment taken in the session that was taken over, on a sale finished in another one, is not in it, and one
        another session took on a sale finished in this one is, though that session's Z has it. Sales made before a
        session was abandoned are not covered (#3312).
  11. **Error data.**
      - `register_session_already_open` and `register_session_superseded` carry the proposal's widened data. Every
        field except `sessionId` is optional to a v2 till, so a store may omit what it does not record.
      - `register_session_unknown` is a warning on an applied `order.create`, not a rejection.
- **Rejected:**
  - **Holding sales until the open is acknowledged.** A till that sells offline cannot wait.
  - **Re-keying commands and orders to the resumed session.** It changes fingerprints of commands that may already
    be at the store.
  - **`supersede: true`.** Two tills taking over at once would both win. The session id makes it a compare-and-set.
  - **`deviceName` on the envelope.** It would ride every fingerprinted command.
- **Consequences:**
  - **Changes to ADR-068:** its ledger rule gains two non-blocking codes, its open gains two fields, and its conflict
    table gains `register_session_superseded`.
  - **A closed session is finished** (Front desk, 2026-11-19). A session with a stored closure is finished: an open
    on that register starts a fresh session and is not a take-over, and the old till's later `closed` transition
    answers ok (vendurepos ADR 0006:85; medusapos follows). TallyUI tills send `closed` before the closure (ADR-068),
    so no till behaviour changes.
  - **The store's half is medusapos's** (medusapos#174 item 1, a one-way plugin PR). A WooCommerce or Vendure store
    gets the same contract when it adds registers.
  - **TallyUI build order:**
    1. Core v2 types, payload shapes and fixtures.
    2. The outbox rules (an open travels alone; two non-blocking codes).
    3. Adoption, take-over and abandon in `pos`.
    4. The two sheets in `components`.
    5. #373, one "Sign in again" strip for both outboxes.
  - **Evidence:**
    - ~/agent/handoff/register-takeover-contract-proposal-2026-10-06.md (the proposal);
    - ~/agent/handoff/register-takeover-ruling-2026-10-06.md (the ruling);
    - ~/agent/handoff/register-takeover-confirmation-2026-10-06.md (medusapos's confirmation);
    - #371.

## ADR-079 Vendure order history: online, paged Admin API reads in Vendure's own shape

- **Date:** 2026-10-07 · **Status:** Accepted (front desk assignment; vendurepos Default-order item 3) · **Relates
  to:** ADR-046 (Vendure baseline: 3.7, Admin API only), ADR-049 (Vendure connector conventions), Paul's platform ruling of 2026-10-07 (each platform its own way)
- **Context:**
  - No connector reads the store's order history. The till's own sales live in `pos_orders`, and vendurepos's
    orders panel shows only the outbox's recent sales.
  - vendurepos needs:
    - an orders list: placed orders, newest first, paged, filtered on the server by placed date, state, register,
      cashier, customer and a search;
    - an order detail with everything its receipt reprint reads.
  - Refunds come later and start from an order. The read shape must carry payment ids and states, and each refund's
    lines (~/agent/handoff/vendurepos-order-history-item3-2026-10-07.md).
  - Vendure's Admin API already serves this:
    - `orders(options: OrderListOptions)` returns `{ items, totalItems }` and `order(id)` returns one order. Both need
      `ReadOrder` and are scoped to the request's channel.
    - Plugin custom fields of string type appear as top-level `OrderFilterParameter` keys.
    - There is no customer filter; one customer's orders come through `customer(id) { orders(options) }`.
- **Decision:**
  1. **Online reads, no collection.** `@tallyui/connector-vendure` exports two plain functions, alongside
     `searchVendureCustomers`:
     - `listVendureOrders(context, options)` sends one paged Admin API query per call;
     - `getVendureOrder(context, id)` fetches one order.

     Nothing is replicated and nothing is written locally. A paged, server-filtered history does not fit a pull
     replication, and a local copy of server orders would be a second source of truth. Offline, the till still has
     its own sales in `pos_orders`.
  2. **Vendure's shape, unmapped.** The results are Vendure's own fields (`code`, `state`, `orderPlacedAt`, `lines`,
     `taxSummary`, `payments { refunds { lines } }`, …), typed field for field as `VendureOrderSummary` and
     `VendureOrder`. They are not mapped onto a TallyUI order model. Money stays in minor units with both `…WithTax`
     and plain amounts, as Vendure sends them.
  3. **Placed orders only.** With no date range given, the filter is `orderPlacedAt: { isNull: false }`, so active
     carts and drafts never show. A given range uses Vendure's `DateOperators` (`after`, `before`, `between`).
  4. **Filters are Vendure's.**
     - State: `state: { in }`.
     - Register and cashier: the vendurepos plugin's `tallyRegisterId` and `tallyCashierRef` custom fields with
       `eq`.
     - Search: `_or` of `code` and `customerLastName` with `contains`.
     - Customer: the `customer(id) { orders }` route.
     - Sort: `{ orderPlacedAt: DESC, id: DESC }`, so pages are stable.
     - Paging: `take` defaults to 25 and is truncated and clamped to 1..100.
  5. **Plugin fields are optional.** `tallyFields` (default true) selects the vendurepos plugin's order and line
     custom fields. Without them, selecting `customFields { … }` is a query error, so a server without the plugin
     passes `tallyFields: false`.
     - **Rejected orders are listed, not filtered.** The plugin marks an order its store refused with `tallyRejected`
       (with `tallyRejectedClientOrderId`); such an order counts as never placed, and the app labels it. A server
       filter `tallyRejected: { eq: false }` would also drop storefront orders, whose value is null.
  6. **Permissions.** Reads need `ReadOrder`, and the customer route also needs `ReadCustomer`. A till role with
     only `TallyPosSell` gets the connector's 403 `ConnectorUnauthorizedError` naming the paths; vendurepos grants
     both to its till role. Errors pass through `gql` unchanged.
- **Open:**
  - **A core order-history contract** waits for a second platform that builds history. Until then, no
    `TallyConnector` field and no shared order type exist.
  - **Refunded quantities** per line are computed by the app from `payments[].refunds[].lines`; the connector does
    not sum them.
- **Evidence:**
  - Vendure 3.7.3's Admin API schema and services:
    - `order.resolver.ts` and `customer.resolver.ts` (ReadOrder);
    - `OrderFilterParameter` and custom-field filter generation;
    - `parseSortParams` (keys applied in order);
    - `OrderService.findByCustomerId` (channel-scoped, excludes Draft only).
  - The live test `connectors/vendure/src/orders.live.test.ts` against the dev Vendure.

## ADR-080 `order.refund` v1: an online refund command, counted in the session that made it

- **Date:** 2026-10-07 · **Status:** Accepted (front desk assignment and rulings, 2026-10-07; vendurepos Default-order
  item 4) · **Relates to:** ADR-038 (the command contract), ADR-068 (register commands and figures), ADR-070 (strict
  payloads), ADR-079 (Vendure order history, whose "Open: refunded quantities" this settles for Vendure), Paul's
  platform ruling of 2026-10-07 (each platform its own way; WCPOS v2's refund screen is the reference for features
  and taste only)
- **Context:**
  - A till cannot refund. `periodRefundsTotalMinor` and `perpetualRefundsTotalMinor` exist in the register contract
    but are always 0, and `deriveExpected` says refund attribution is deferred (ADR-032 amendment 1).
  - vendurepos needs refunds from the order detail (ADR-079): pick lines and quantities, optionally shipping and an
    adjustment, a required reason, restock per line, and the destination (the original method or cash)
    (~/agent/handoff/vendurepos-refunds-item4-2026-10-07.md).
  - Vendure has its own refund model: `refundOrder` creates a `Refund` (`items shipping adjustment total method state
    reason lines { orderLineId quantity } paymentId metadata`) against one payment. Its documented states are
    `Pending`, `Settled` and `Failed`. It needs `UpdateOrder`, which is far broader than a till should hold.
  - WCPOS v2 refunds online only: a refund is never queued offline as done.
  - Front desk rulings (2026-10-07):
    1. Refunds need a new plugin permission, which the contract names `TallyPosRefund` on Vendure, never Vendure's
       `UpdateOrder`.
    2. Orders the POS did not take (storefront orders) get no refund at the till in v1.
    3. A refund with no open session on the till is rejected with `no_open_session`, so every refund lands in a
       session's figures.
- **Decision:**
  1. **A new command type, `order.refund`, version 1, on the same channel.** It rides `POST /tally/v1/commands` in
     the same envelope as `order.create` and the `register.*` commands (`OrderRefundEnvelope`). The command `id` is
     the idempotency key: a replay returns the originally recorded result, so a resend never refunds twice.
     - **Capability:** `/tally/v1/info` lists `"order.refund": [1]` under `contracts`, and `ServerCapabilities` gains
       `orderRefund?: number` (absent or 0: the store takes no refunds, and the app hides the action). The till's
       own capability is `SUPPORTED_ORDER_REFUND_VERSIONS = [1]` (`[1, 2]` since amendment 4).
     - **Precheck:** `precheckCommand`'s `supported` gains an optional `orderRefund` list. A server that does not
       list it answers an `order.refund` with `unsupported_version` (`data: { orderRefund: 0 }`).
  2. **Online only, never on an outbox.** The till sends one `order.refund` as a one-command batch and shows success
     only on an `applied` (or `duplicate`) result. Neither the order outbox nor the register outbox ever carries it.
     - When the answer is unknown (network, timeout, a 5xx, a bad body), the app may resend **the same envelope**,
       never a new id, so the store either replays the outcome or applies it once.
       A store that can forget the id is read first (amendment 6).
     - After a `rejected` result, a new attempt is a new command with a new id; the old id replays its rejection.
       A `rejected` answer to a resend ends the refund only when the store says so (ADR-039, amendment of 2026-12-24).
     - `@tallyui/pos` exports `sendOrderRefund(transport, envelope)` for this.
  3. **The payload (v1)**, strict per ADR-070: an unknown field is `invalid_payload` naming its path.

     | Field | Rule |
     |---|---|
     | `clientRefundId` | The refund's own identity, minted once by the till (UUID, at most 64). Recorded, not an idempotency key. |
     | `orderId` | The platform's order id, at most 64. |
     | `clientOrderId?` | The till's id for the sale, when the order has one, at most 64. |
     | `lines` | `[{ orderLineId, quantity, restock }]`: the platform's line id (at most 64, unique in the list), an integer quantity of at least 1, and a boolean. May be empty when only shipping or an adjustment is refunded. At most 500. |
     | `shippingMinor` | Integer >= 0: shipping refunded, with tax. |
     | `adjustmentMinor` | Signed integer: a manual adjustment, with tax, added to the refund. |
     | `totalMinor` | Integer >= 0: the till's expected total. The server computes its own and refuses a difference (`amount_mismatch`). |
     | `destination` | `original_method` or `cash`. |
     | `reason` | Required: non-empty after trim, at most 500 characters. |
     | `registerId`, `sessionId` | The refunding till's register and open session, at most 64 each. |
     | `cashierRef?` | At most 64. |
     | `createdAt` | ISO 8601, the till's clock: when the cashier confirmed. |

     Every string is NUL-free. `refundPayloadErrors(payload)` in `@tallyui/core/server` is the shared shape check; a
     plugin runs it before any lookup, as it does `registerPayloadErrors`.
     - **Line amounts are the server's.** The payload carries quantities, not prices. The till computes `totalMinor`
       from each line's share of the platform's line total, by the plugin's own rule, plus shipping and the
       adjustment. On Vendure, that is the cumulative share of `proratedLinePriceWithTax` (amendment 2), not a
       quantity times `proratedUnitPriceWithTax`.
  4. **The result.** An `applied` result carries `refund`, not `serverRefs`:
     `refund: { totalMinor, byMethod, refunds: [{ id, paymentId, totalMinor, state }] }`.
     - `refunds` lists the platform refunds created, at least one when money moves; their totals sum to `totalMinor`. A store may
       split one refund across several payments.
     - **Amended 2026-11-25 (#1330): a stock-only return.** A refund that returns stock but no money (a free line,
       or a line an earlier refund already paid back) is applied with `totalMinor` 0, `byMethod` `{}` and
       `refunds` `[]`. `parseCommandResult` accepts an empty `refunds` only then; any non-zero total, or any
       `byMethod` key, still needs at least one refund. A store never reports a refund id that names no real refund.
     - `byMethod` maps each register tender the money left by (`cash`, or the sale's payment method) to its amount.
       Its values sum to `totalMinor`. It is what register figures use, so the store, not the till, attributes a
       refund to a tender: `cash` for a cash destination, else the original payment's method.
     - **Amended 2026-12-07 (#1914): the store's own payment.** A refund that pays money back to a payment the store
       took itself, outside every till tender (a web order paid online, then refunded at the till), reports that part
       as `ownPaymentMinor`, a non-negative integer. Then `byMethod` plus `ownPaymentMinor` sum to `totalMinor`.
       Drawer figures never count it: no tender's expected falls by it, and it is not in `refundsTotalMinor` or
       `period_refunds_total_minor`. A result without it parses as before.
     - **Amended 2026-12-07 (#1916): the Z.** A refund whose money went only to the store's own payment (Σ `byMethod`
       0, `ownPaymentMinor` above 0) is off the Z entirely: none of its tax comes off `tax_rates`, and it is not in
       `refund_count`, `refund_ids` or `late_refunds`. A mixed refund counts only the till's share of its tax. The
       till's weight is Σ `byMethod` minus its v2 cash rounding, the own payment's weight is `ownPaymentMinor`. Its
       rates' gross splits between them by largest remainders, then the till's part splits over each rate's net and tax
       by largest remainders (`apportionLargestRemainders`). Its unassigned tax splits between them the same way. When
       the refund's tax is all by rate, the identity in amendment 4 holds. An amount that is not a safe integer ≥ 0
       keeps the whole tax, as before, and marks it partial (desk, 2026-12-07).
     - `parseCommandResult` accepts an applied result that has `serverRefs`, `register` or `refund`.
  5. **Refusal codes** (`OrderRefundRejectionCode`), each a per-command `rejected` result inside a 200:

     | Code | When | `error.data` |
     |---|---|---|
     | `nothing_to_refund` | No lines, no shipping and no adjustment, or a total of 0 with no lines. Lines at a total of 0 are a stock-only return, applied with no refund (decision 4, #1330) | none |
     | `quantity_exceeds` | A line asks for more than its refundable quantity, or a line is not on the order | `{ lines: [{ orderLineId, quantity, refundableQuantity }] }` |
     | `amount_mismatch` | The server's total differs from `totalMinor`, or exceeds the order's refundable money | `{ expectedMinor, serverMinor }` |
     | `order_state` | The order's state does not allow a refund (not placed, cancelled, …) | `{ state }` |
     | `not_till_order` | The order was not taken by the POS (ruling 2) | none |
     | `forbidden` | The till's credentials lack the store's refund permission (ruling 1) | none |
     | `no_open_session` | `sessionId` is not an open session of `registerId` on the store: unknown, counting, closed or superseded (ruling 3) | `{ sessionId }` |

     - **`not_till_order` is its own code**, not `order_state`, so the app can say why plainly. An order is the
       till's when the POS created it; on Vendure, when it has `tallyClientOrderId` and a `tally-pos` payment.
       Storefront orders are refunded by their own payment handler in the platform's admin.
     - **`forbidden` on Vendure** is the vendurepos plugin's `TallyPosRefund` permission (a `PermissionDefinition`
       beside `TallyPosSell`). Once a role stores that name, it is public API.
     - A refund needs the session **open**, not counting: a refund changes expected cash, and counting has started
       from it. If the session's open command has not reached the store yet, the refusal is `no_open_session`, and
       the app retries with a new id once the register queue has drained.
     - The shared codes still apply: `invalid_payload`, `unsupported_version`, `idempotency_mismatch`, and
       `platform_error` / `internal_error` under ADR-038's rule that the platform kept no durable change. A plugin
       restocks, refunds and records the refund in one unit: a partial write is rolled back or compensated before
       either code is returned.
  6. **Register figures count a refund in the session that made it.**
     - The session is the refund's `sessionId` (where the money left the drawer), never the sale's session.
     - Expected per tender falls by the refund's `byMethod`: a cash-destination refund lowers expected cash.
     - `periodRefundsTotalMinor` is the sum of the session's applied refunds' `totalMinor`, and
       `perpetualRefundsTotalMinor` accumulates it, as the sales totals do.
     - `deriveSessionFigures` (the server helper) takes an optional `refunds: [{ byMethod }]`, lowers expected per
       method by them (a method can go below 0), and returns `refundsTotalMinor` only when `refunds` is passed, so
       existing callers get exactly the result they had. Sales count is unchanged.
     - **No register contract version bump** (replaced by amendment 8). The fields and their meaning ("refunds in the period") already exist;
       only their value stops being always 0. A refund enters a session only through an applied `order.refund` that
       names it, which only a till with the `orderRefund` capability sends, so a register-v1 till that cannot refund
       keeps sessions with no refunds and its figures unchanged. The change is still one-way: what a closure's
       expected cash means on a store that takes refunds.
  7. **The connector read** (Vendure). `getVendureOrder` also selects each line's `orderPlacedQuantity`,
     `proratedUnitPrice`, `proratedUnitPriceWithTax` and (amendment 2) `proratedLinePriceWithTax`, and each refund's
     `items shipping adjustment metadata`. A pure `vendureRefundable(order)` computes, from the order alone:
     - per line: refunded quantity (the sum of its refund lines over refunds not `Failed`), cancelled quantity
       (`orderPlacedQuantity − quantity`, at least 0) and refundable quantity (`quantity − refunded`, at least 0);
     - refundable shipping: `shippingWithTax` less the `shipping` of refunds not `Failed`, at least 0;
     - refundable money: for each `Settled` payment, its amount less its refunds not `Failed`, summed, at least 0.

     `Pending` refunds count as refunded, so the form never offers money already on its way back. The helper only
     bounds the form; the plugin is authoritative and refuses with `quantity_exceeds` or `amount_mismatch`.
- **Not in this decision:**
  - **The till's local record of applied refunds**, which its own `tillExpected` and `periodRefundsTotalMinor` at
    close need. Settled by amendment 1. Until it lands, a session with a cash refund closes at the till with a
    variance equal to the refund, so vendurepos must not ship the refund action before it.
  - The refund screen and receipt (vendurepos's app), and the plugin's handler, `createRefund` and restocking
    (vendurepos's repo).
  - Refunds for WooCommerce and Medusa: each will be its platform's own way, on this same contract.
- **Evidence:**
  - Vendure Admin API reference (docs.vendure.io): `Refund`, `RefundLine`, `Payment`, `OrderLine`
    (`orderPlacedQuantity`, `proratedUnitPriceWithTax`); `RefundState = 'Pending' | 'Settled' | 'Failed'`.
  - The handoff ~/agent/handoff/vendurepos-refunds-item4-2026-10-07.md and the front desk's rulings.
- **Amendment 1 (front desk ruling, 2026-10-07): the till's refund record, `pos_refunds`.**
  - **A new local-only collection at version 0, never replicated.** Its primary key is the payload's
    `clientRefundId`. It is a new collection and migrates no existing data, so it is not a schema bump of an existing
    collection. `@tallyui/pos` exports `posRefundSchema` and `posRefundCollection()`; the app adds it with
    `addCollections`, as it adds `cash_movements`.
  - **A record holds one refund's current attempt:**
    - the identity fields: `id` (the `clientRefundId`), `commandId` (the attempt's envelope id), `orderId`,
      `sessionId` and `registerId`;
    - `envelope`: the envelope as sent, so an unknown answer is resent byte for byte;
    - `status`: `pending`, `applied`, `rejected` or `unsent`;
    - the store's answer: `result` (applied), `duplicate`, or `error`;
    - `createdAt` and `updatedAt`.
  - **`submitOrderRefund({ refunds, transport, envelope })` is the record flow around `sendOrderRefund`.** It writes
    the record as `pending` before the send, then stores the answer:

    | `sendOrderRefund` outcome | Record |
    |---|---|
    | `applied` (or `duplicate`) | `applied`, with `result` and `duplicate` |
    | `rejected` | `rejected`, with the store's `error`. A resend's `rejected` answer without `released: true` may leave it `pending` (ADR-039, amendment of 2026-12-24) |
    | `refused` or `unauthorized` | `unsent`: the store did not take the batch. A record this call did not write as `pending` (an earlier send's answer was unknown, or another call is sending it) may already be held by the store, so it stays `pending` (#1285) |
    | `unknown` | stays `pending` |

    - An `applied` record is final. Submitting it again returns its stored result and sends nothing.
    - A `pending` record is resent only with its own envelope. Any other attempt at that refund is refused with
      `RefundAnswerPendingError`, which carries the record so the app can resend it.
    - Calls for the same refund and envelope run one at a time in the till's process (one tab, one database), so
      a concurrent resend never answers over another send of the same envelope (#1290).
      Since #3250 this holds for all refunds of one order, on every store.
    - A `rejected` record replays its rejection for the same envelope id. An `unsent` record may be sent again with
      the same envelope, unless the order has gained a refund since (amendment 11). Either one may take a new attempt with a new envelope id (decision 2), which replaces the
      record's attempt. A refund a manager released is the exception: the app takes a new `clientRefundId`
      (ADR-039, amendment of 2026-12-24).
    - The answer is written only while the record is still that attempt's `pending`, so a late answer never
      overwrites a newer attempt or an applied record.
  - **Register figures at the till count the session's applied records**, by the record's `sessionId`, the same way
    `deriveSessionFigures` counts them on the server (decision 6):
    - `deriveExpected` takes optional refunds and lowers expected per method by each applied record's
      `result.byMethod`.
    - `writeClosure` takes optional `refunds`:
      - `till_expected` falls by their `byMethod`, unless `tillExpected` is given, which still wins.
      - `period_refunds_total_minor` is the sum of their `byMethod` amounts, and `advancePerpetual` carries it into
        the perpetual total.
      - `breakdowns.payment_methods[method].refunds_minor` holds each method's refunds.
      - `breakdowns.refund_count` is their number.
      - `breakdowns.refund_ids` and `breakdowns.pending_refund_ids` are added only when `refunds` is passed, so a
        caller that passes none gets the same closure as before.
    - `useRegisterSession` takes an optional `refunds` collection. `undefined` means the app takes no refunds;
      `null` means it is still opening, like the other collections. With it, the live expected figures, the close's
      approval gate and the Z all count the session's applied refunds.
  - **A refund still `pending` at close does not count**, and the Z lists it in `pending_refund_ids`. The cashier
    hands over money only on an `applied` answer (decision 2), so the drawer holds the money of a refund whose
    answer never came, and the till's figures follow the drawer. Closing is not blocked, so a till that has lost
    the network can still close. If the store did apply such a refund, the store's figures differ from the till's
    by that refund, and the Z shows which one.
- **Amendment 2 (front desk ruling, 2026-10-07): a refund line's amount is its cumulative share of the line total.**
  The vendurepos plugin computes each line's amount this way (vendurepos ADR 0007, decision 4.9; vendurepos/app#189)
  and refuses any other `totalMinor` with `amount_mismatch`. The till uses the same rule.
  - With `N` the line's `quantity`, `T` its `proratedLinePriceWithTax`, `r` the quantity already refunded (refund
    lines over refunds not `Failed`) and `q` the quantity refunded now, the share is
    `round((r + q) × T / N) − round(r × T / N)`, rounding half up (`Math.round`, as Vendure's `DefaultMoneyStrategy`).
  - So refunding a whole line returns exactly `T`, and partial refunds of a line add up to `T`: three one-unit
    refunds of a 3-unit line totalling 1249 are 416, 417 and 416.
  - Per-unit amounts are wrong for this. Vendure rounds `proratedUnitPriceWithTax` per unit, so
    `quantity × proratedUnitPriceWithTax` can miss the line total by a few minor units (3 × 416 = 1248, not 1249).
  - `getVendureOrder` also selects `proratedLinePriceWithTax`. `vendureRefundable` gives each line
    `lineTotalWithTax`, and `vendureLineRefundWithTax(line, quantity)` returns the share. It throws a `RangeError`
    for a quantity that is not an integer from 1 to the line's refundable quantity.
  - `unitRefundWithTax` stays, deprecated and for display only; the till never multiplies it by a quantity.
- **Amendment 3 (front desk ruling, 2026-10-07): a refusal that names an existing refund is reconciled, not failed.**
  The vendurepos plugin refuses an `order.refund` sent under a new command id whose `clientRefundId` it has already
  applied (vendurepos/app#190). The refusal is `invalid_payload` with the message
  `clientRefundId: <id> is already refund <refundId>`.
  - **The till treats that refusal as reconciled.** The refund exists on the store as `<refundId>`. It is not a
    failed refund, and the app must not offer the cashier a retry or a fresh refund of the same lines.
  - **Only that exact refusal counts.** The code is `invalid_payload` and the message names the refund's own
    `clientRefundId`. Any other `invalid_payload` is still a rejection.
  - **No code yet; this records the rule.** Today `submitOrderRefund` records every `rejected` answer as
    `rejected` (amendment 1), this one included. The change that handles it settles three things:
    - what the record becomes;
    - how the till fetches the applied refund's `byMethod`;
    - how register figures count a refund whose `applied` answer the till never saw.
- **Amendment 4 (front desk ruling, 2026-11-30): `order.refund` v2 names the cash rounding it hands back.**
  ADR-094 item 4 hands a rounded sale's cash rounding back on the refund that takes every line's whole remaining
  quantity, folded into `adjustmentMinor`. A store cannot tell that apart from a goodwill adjustment of the same
  size (TallyUI#1530, from medusapos AUDIT 11). Front desk, 30 Nov, Q1 and Q2 as ruled:
  - **Version 2 is version 1 plus an optional signed `cashRoundingMinor`.** The till sends v2 only when
    `capabilities.orderRefund >= 2`. Below that it behaves exactly as v1 does today, with no new field on the wire.
    `SUPPORTED_ORDER_REFUND_VERSIONS` is `[1, 2]`, and `refundPayloadErrors(payload, version)` accepts the field
    from version 2 on (never in version 1), as a non-zero safe integer.
  - **`totalMinor` is the exact refund plus R,** which is what the customer paid. `adjustmentMinor` is goodwill only.
  - **The field is sent only on the refund that empties every line,** and it equals the sale's stored sum, sign
    unchanged. That holds whatever the destination: "in v2 the till sends cashRoundingMinor on every emptying
    refund of a rounded sale, whatever the destination; totalMinor = exact + R = what the customer paid; the
    RefundForm cap stays as it is. Where R lands when the split has no cash leg is the backend's job, not the
    till's." A backend must not strand that refund.
  - **The till builds no envelope.** `RefundForm` takes `refundVersion` (default 1) from its caller. With 2, its
    value carries `cashRoundingMinor` and leaves it out of `adjustmentMinor`. With 1, the value is unchanged.
  - **The closure nets a v2 refund's R into `cash_rounding_minor`** with its sign flipped (TallyUI#1531). Front desk,
    30 Nov, Q3: "closure nets the refund's R into cash_rounding_minor with the sign flipped;
    period_refunds_total_minor stays cash handed back; Z shows refunds net of rounding." `writeClosure` takes the
    sum of `cashRoundingMinor` over the session's counted refunds at version 2 off the sales' rounding. A v1
    refund, and a v1 envelope that carries the field anyway, change nothing. No other figure moves, and the Z's
    Rounding row is that net figure. So over a session with a rounded sale and its full v2 refund, the rounding
    nets to 0 and the drawer returns to the float. A refund counted in a later session puts −R on that session's
    Z. The identity Σ `tax_rates` net = (`period_sales_total_minor` − `period_refunds_total_minor`) − Σ
    `tax_rates` tax − `cash_rounding_minor` holds on the refunding session's Z when refund tax is all by rate.
    Under v1 it is off by R, as before. For a part-owed refund (ADR-105) it is off by the owed amount: the full
    net, tax and rounding come off, but `period_refunds_total_minor` counts only what the store returned. It is
    not a property of every Z: a sale whose legs span two sessions
    already leaves offsetting differences on their two Zs (ADR-094), and this change neither causes nor fixes
    them. A v2 refund still pending at close and applied later counts on the session that pays it out, with its R
    and tax listed on that session's Z as a late refund (amendment 5, TallyUI#1537). The sales report is
    unchanged: it takes refunds off gross only (`grossAfterRefundsMinor`).
- **Amendment 5 (front desk ruling, 2026-11-30): a late refund counts on the session that pays it out (TallyUI#1537).**
  A refund is still `pending` when session A closes, and its `applied` answer lands while session B is open, so the
  cashier hands the cash out of B's drawer. Until now nothing counted that cash on B, because every figure filtered on
  the refund's own `sessionId`, which is A's. Front desk, 30 Nov:
  - "the cash leaves B's drawer, so B counts it."
  - "appliedSessionId on pos_refunds, schema v1 to v2 with identity migration … Set it only when the applied answer
    lands while a different session is open; never rewrite refund.sessionId."
  - "B's live expected, approval gate and till_expected count the cash with R; tax by rate and R in
    breakdowns.late_refunds[] as their own lines; out of B's tax_rates, cash_rounding_minor and
    period_refunds_total_minor."
  - "deriveSettled stays as it is in this PR."

  What changes:
  - **The record.** `pos_refunds` gains an optional `appliedSessionId`, and its schema goes from version 1 to 2 with
    an identity migration. No index is added. `sessionId` is never rewritten.
  - **The stamp.** `submitOrderRefund` takes an optional `openSessionId` (the register session open now). When the
    answer is `applied` and the open session is a different one, the stored record gets `appliedSessionId` set to
    it. No other answer is stamped, and nothing is stamped when no session is open or the open one is the refund's
    own. Apps must pass `openSessionId`; without it a late refund counts as before, on no session.
  - **The counting.** An applied refund counts on `appliedSessionId ?? sessionId` (`refundCountingSession`). So B's
    live expected, its approval gate and its `till_expected` count the late refund's money, cash with R included,
    and A no longer counts it. The drawer ledger shows its cash as its own term, `lateCashRefunds` ("Late refunds"),
    beside `cashRefunds`; session sales leave it out.
  - **The Z.** B's `tax_rates`, `cash_rounding_minor`, `period_refunds_total_minor`, refund count and refund lists
    stay B's own refunds. Each late refund is a line of its own in `breakdowns.late_refunds`: its refund, order and
    origin session, its money by method and total, its tax and tax by rate, its R with the sign flipped (v2 only),
    and `tax_partial` when its tax is not all by rate. The Z document prints them, with a note saying why they
    stand apart.

  Known gap: the store's `late_refund` correction still lowers A's settled expected by the same cash, so A's
  settled Z shows that amount over; `deriveSettled` is unchanged. The store's closures response does not carry the
  refund id of a `late_refund` correction (WCPOS `includes/Services/Closure_Store.php` `corrections_for`, read at
  woocommerce-pos 74883f42), so the till cannot tell which correction it already counted on a later session. WCPOS
  itself never reaches this case, because its refunds are synchronous. Amendment 9 covers the case where no session
  is open when the answer lands.
- **Amendment 6 (front desk ruling, 2026-12-20): a store that can forget a command is read before a resend.**
  - **Why.** Decision 2 lets the till resend the same envelope because the store replays the outcome or applies it
    once. WCPOS Pro 2.0.11 does not keep that promise: it keeps an answer for 24 hours, and the key of a run that
    died opens again after 5 minutes. The same request then runs fresh, and the customer can be paid twice.
  - **The ruling:** "an unknown answer is never resent before the till has read the order's refunds from the store.
    [...] the read comes first at any age."
  - **An optional read on the transport.** `submitOrderRefund` takes an `OrderRefundTransport`: a `CommandTransport`
    with an optional `readRefund({ envelope, lastSentAt })`, which answers an `OrderRefundReading`. A connector whose
    store replays for good (the Vendure plugin) leaves it out, and nothing changes for it.
    Since 2026-12-24 such a store too has one unanswered refund hold its order (ADR-039, #3250).
  - **With the read,** a `pending` record this call did not write itself is read first:

    | Reading | Record | Sent? |
    |---|---|---|
    | `found` | `applied`, `duplicate: true`, with the refund the store has | no |
    | `absent`, and every other `pending` refund of the order also reads `absent` | stays `pending`, `updatedAt` moves to the new send | the stored envelope, once, unless the order has gained a refund since (amendment 11) |
    | `absent`, but another `pending` refund of the order reads anything else, or its read fails | unchanged; the answer is `unknown`, `refund_answer_pending` | no |
    | `released` | `rejected` with the reading's error, so a new attempt takes a new id | no |
    | `unknown`, or the read fails, or its refund does not add up or has another total than the command | unchanged | no |

  - **One unknown refund holds the order.** While a refund of an order is `pending`, another refund of that order is
    refused with `RefundAnswerPendingError`, which carries the pending record; nothing is written. Calls for one
    order run one at a time. Only the read clears it, never a timer or a cashier's tap.
    Since 2026-12-24 a manager's release clears it too (ADR-039, #3250), and "unchanged" in the table has one
    exception: a record parked as `session_closed` gets the reason `resent` before the read.
    After `absent`, a refused or unauthorized resend also stays `pending` and holds the order. An app must show that; none does yet.
  - `lastSentAt` is the record's `updatedAt`, stamped just before the last send, or when an answer to it
    parked the refund (`needs_admin`, or a `rejected` that ends nothing). The store may receive a send after its stamp, by up to the send's timeout, so a connector adds that as
    margin. The envelope's `createdAt` is never later than the first send. A connector judges from the two whether
    the store may still hold the key.
  - **A connector ships its refund command and its read together.** A connector that already sends refunds and gains
    `readRefund` later inherits old pending records. Their `lastSentAt` may be the first send, and one order may have
    two of them. Each is read and settled only by its own retry, and one is sent after `absent` only when the
    others of its order also read `absent`; the till never settles one refund from another's call. No connector
    is in that position today.
  - The read must settle, so a connector gives it a timeout: every refund of that order waits for it.
  - **A refund paid back only in part carries `owed`.** The returned and owed parts must add up to what the till
    asked for, both on a `found` reading and on a send's answer (ADR-105, TallyUI#3003).
    - A connector never answers `found`, `applied` or `duplicate` without naming every part still owed in `owed`.
      The till cannot tell what a leg's `state` means.
    - A store that reprices the refund (a store-unit `wire`, as Vendure's) can return a complete refund with another
      total, which `found` would hold for good. Such a connector needs another comparison before it gets a read.
  - No schema change: the statuses are those of amendment 1.

- **Amendment 7 (2026-12-22): a store says which refunded methods were paid on its own page.**
  - A till without the order cannot tell a gateway key such as `external` from a till tender. A connector whose
    store takes payments on its own page must send `OrderRefundResult.pageMethods` for every page payment it refunds.
    Each entry uses the corresponding `byMethod` key and gives the gateway's `methodId`, its display `name` and
    a boolean `cash` that is true when the money went into the till's drawer. Amounts stay in `byMethod`.
    An empty `name` falls back to `methodId`.
  - The `cash` key always means drawer cash. For each other key the till first looks for an exact local page leg
    match, except for `external` when the order also has another card. Next it uses a valid `pageMethods` entry.
    Otherwise it uses the first local page card if there is no other card outside the page, or keeps the key.
    Page cash lowers drawer cash and other page refunds appear on the gateway's own Z line.
  - A server must remove page methods from `byMethod` before calling `deriveSessionFigures`, after moving the ones with
    `cash: true` to `cash`, because that helper treats every key as a till tender.
  - The WooCommerce refund transport sends this field (TallyUI#3058). No other connector does yet.
- **Amendment 8 (front desk ruling, 2026-12-24): the closure names the refunds it counted (register contract 7, vendurepos/app#595).**
  - **Why.** Amendment 5 counts a late refund on the session that pays it out, but only on the till. The store still counts it in the
    session the refund names, so it is wrong by the refund in both sessions, and either close can ask for a manager although the
    drawer is right.
  - **The field.** `register.closure.submit` version 7 takes an optional `refundIds`: the till's own refund ids (`clientRefundId`), each
    a non-empty string of at most 64 characters. It holds the applied refunds this closure counted: the session's own and the late ones
    it paid out. The till sends it only to a store whose `register` capability is 7 or more. This replaces "No register contract version
    bump" in decision 6.
    - Absent: the till does not say, and the store keeps the rule of decision 6.
    - Empty: the till counted no refund, and neither does the store.
    - An id that is empty, longer than 64 characters or holds a NUL character can't be sent. The whole list is then left out, never
      sent shortened, and the store reads it as "the till does not say".
  - **What the till leaves out:** a refund with no answer yet at close, and a refund of a sale an admin rejected. A refund that moved only
    the store's own payment takes nothing off either figure. The till leaves it out, or names it when it holds that payment itself.
  - **What the store does.** The closed `expected` falls by the named refunds, at the store's own amounts and methods, never the till's.
    - It takes only refunds this store recorded from a till, in its own scope (the channel, on Vendure).
    - Each id counts once, and in one closure only. An id that another closure already named is left out, checked under a lock.
      A closure without the list has named no refund, also when the store took one off it by decision 6. So while a store moves to
      contract 7, one refund can come off both closures: the earlier one is as wrong as before, the later one is right.
    - An id it does not know is ignored, as an order id is. The difference shows as a variance.
    - Of a refund paid back partly to the store's own payment it counts only the till's part. A method in `pageMethods` (amendment 7)
      is left out, unless its `cash` is true: then its amount comes off `cash`.
    - **Limit:** a refund the store recorded that no closure ever names, and that no closure without the list counted by decision 6, is in
      no closure's `expected`. That happens when the till never got an answer it could use, when the answer landed while no session was
      open and the cashier then said it was paid out already (amendment 9) or the app doesn't ask, when the app gave no open session
      and doesn't ask, when a manager released it, and when an admin rejected its sale. No variance points to it: it is seen in the store's own refund list. (If
      the cash was handed over all the same, the drawer is short by it, and that shows as a variance.)
    - The live figure keeps the rule of decision 6, because no closure exists yet. Until the close it can differ by a late refund,
      by one the till has no answer for, and by one of a sale an admin rejected.
  - **Totals.** `periodRefundsTotalMinor` and `perpetualRefundsTotalMinor` keep amendment 5's meaning: a late refund is in `expected` and
    not in the period total.
  - **The approval.** Where a store asks for a manager's approval of a counted drawer before the closure, that request takes the same
    optional list, so the approval and the closure are for the same variance. The till reads the list together with the variance.
  - **Queued closures** keep the version and the bytes they were first queued with. Stored closures are not recomputed.
  - `deriveSettled` and the WooCommerce connector (contract 5) do not change.
  - **Money units.** Version 7 says nothing new about them: the money is in the store's own units when the store advertises
    `moneyUnits: 'store'`, and in ISO minor units otherwise. A store without that flag may claim 7 without doing what 6 adds. The
    Vendure transport converts a version 7 command as it does today and leaves its version at 7.
- **See ADR-107 (2026-12-24):** register contract 7 also carries the closure's `heldPayments`, the money it counted that is on no order the
  store holds.
- **Amendment 9 (front desk ruling, 2026-12-25): the opening asks about a refund that is on no session's report (TallyUI#1550).**
  - **Why.** Amendment 5 counts a late refund on the session that is open when the answer lands. With no session open, the refund was on
    no report at all. Only a person knows whether its cash already left the drawer.
  - **Which refunds.** `register.unlistedRefunds`: an applied refund of this register that moved the till's money, whose session has a
    closure, and which no closure on this till lists, whatever its register: a refund answered while another register was open is on
    that register's Z. If the session that counts it can still close, it waits for that close, also on another register. A closure from before the till recorded refund ids (`refund_ids`) says nothing
    about its refunds, so a refund of such a session is not in the list.
    **Sessions that ended without a closure (front desk ruling, 2026-12-25, TallyUI#3283):** a refund made in a session of this
    register that was taken over or abandoned is in the list too, also when the store answered it before that session ended. It has no
    closure to name, so `closureNumber` and `closedAt` are absent. If it was last counted on a session, or answered for one, whose
    closure is from before `refund_ids`, it stays out of the list: that closure can't say whether it
    counted the refund, and a refund on no report is better than one counted twice.
  - **The question.** For each one with cash, the opening step asks "Was this refund paid out already?", with no answer picked, and the
    register does not open without an answer. A refund without cash gets no question.
  - **Already paid.** The refund is not in this session's expected cash, late refunds or totals. This session's Z lists it apart, in
    `breakdowns.noted_late_refunds`, with its amount, the closure of the session it was made in, who answered and when. The till can't
    know when the cash was handed over, so the Z doesn't name the count that was short. Its note says (front desk, 2026-12-25; "can show" instead
    of "shows" since 2026-12-26): "These refunds were made in an earlier session and are in no figure of this report. Cash paid out
    before this session opened can show as a shortage where the drawer was next counted: at an earlier close, or at this opening."
    It can, and need not: when the cash was paid out after the earlier close and the drawer was topped up to a set float before this
    opening, no count was short. The second sentence is there only when a
    listed refund had cash. When a listed cash refund has no closure, it ends "at an earlier close, at this opening, or on another
    till that took the register over."
  - **Not yet.** The refund counts on the new session as in amendment 5.
  - **No cash.** Listed like "Already paid", and in no figure.
  - **Stored.** The answer is on the refund record (`lateAnswer`: the session, the answer, who and when), schema version 3. It is
    written before the session, so a failed opening leaves an answer for a session that does not exist; such a refund is asked about
    again.
  - **A session that is taken over or abandoned** (`superseded`, `abandoned`) never gets a closure, so nothing answered for it is on a
    report. The refund is asked about again at the next opening, also after "Not yet", because its cash may have been paid out in
    between. The new answer replaces the old one. It can't count twice: neither status ever changes again, so of the
    sessions answered for, only the new one can close with the refund, and a refund that another register's session on this till
    counts is not asked about. A session in `conflict` can still close, so its refunds wait for it.
  - **Changed while opening.** The list is read again when the register opens. If a refund arrived, left or changed its cash,
    `openSession` throws `RegisterLateRefundsChangedError` and nothing is opened.
  - **Limits.**
    - An app that calls `openSession` without `lateRefunds` opens as before, and the refund stays unlisted until an opening that asks.
      `OpenRegisterCard` leaves `lateRefunds` out when its list is empty, so a refund that lands during that press is asked about at the
      next opening.
    - The question comes only at an opening of the register the refund was made on. The first opening after the upgrade asks about every
      older refund in that list at once.
    - An answer is final once its session is open, unless that session is taken over or abandoned: then the refund is
      asked about again. The till has no way to change an answer.
    - The sales of a session that was taken over or abandoned are still on no Z of this till. Only its refunds are named.
    - A refund of an abandoned session is asked about only when that register is opened on this till again.
    - If the customer was paid from the drawer after another till took the register over, that till shows the shortage, and the
      answer here is "Already paid". The two tills don't exchange this.
    - When the till can't read its refunds at start-up, the list is empty and the register opens without the question. A refund that
      lands in the instant between the last check and the opening isn't asked about either. Both are asked about at the next opening.
    - When an administrator rejects the sale after "Already paid" was answered, the refund stays in the Z's list.
    - A refund "already paid" is named in no closure's `refundIds`, so the store takes it off no closed `expected`.
    - The X report does not print these lines. They are on the Z.
    - The schema step is one-way: after an app rollback the older app does not see refund records stored at version 3.

- **Amendment 10 (front desk ruling, 2026-12-25): a card payment decided after its session closed (TallyUI#1810).**
  - **Why.** A store can accept a sale while a card capture failed or is not confirmed. The Z leaves such a payment out of the takings
    and its sale out of the sales count and tax. The till never learned what happened next, so the money could arrive and be on no Z.
  - **Learning it.** The till asks the store about each open payment: one that is uncertain, or failed with its hold not released. It
    asks when the outbox opens, when the app says the till is back online, and every 15 minutes for 7 days after the sale. An answer
    is a new line on the order (`paymentOutcomes`), and the last line is the payment's state. "Captured", and "failed" with the hold
    released, are final and end the asking. A read gets 60 seconds; one that fails or runs out is asked again the next time, and
    does not stop the reads after it. When a read at opening or after a reconnect fails, the next 15-minute read asks about sales
    older than 7 days too. The read is the only call: this code never captures a payment or releases a hold. The
    contract is `docs/contract/payment-outcomes-v1.md`.
  - **Same session.** An answer that lands before the close is in that session's own figures, as `saleFigures` gives them.
  - **After the close.** The next Z of the same register lists the payment under "Card payments decided after their session closed"
    (`breakdowns.late_card_payments`), and never in its own sales, takings, tax or expected. A closed Z does not change.
  - **What a line holds.** The difference between what is true now and what the Zs of this till already say, so nothing is listed
    twice. The amount is plus for a payment that was left out and is confirmed, minus for one that was counted and failed. One line of
    the sale also carries plus or minus one sale and its tax per rate, once no card on the sale is uncertain. A sale whose cash was
    counted at the close adds only its card. A payment whose state changes again gets a new line for the change on a later Z.
    The sale's part belongs to the register the sale was finished on. When none of its decided cards has a closed session there (the
    session was taken over or abandoned, or another register took the card), the part gets a line of amount 0 that names the session
    the sale was finished in.
  - **Totals.** The list has its own: added, taken off, net, sales, and tax per rate. For the payments and sales of a period, the Zs'
    own figures plus these lists add up with nothing twice and nothing missing, apart from the limits below.
  - **What a close records.** `breakdowns.left_out` names the sales and payments this Z left out. A closure from before this
    version has none, so the till can't tell whether that Z counted the payment. Such a payment is listed once, without a sign and
    outside the totals, with a sentence that says so.
  - **Not confirmed, and first heard of after the close.** The Z counted it, because the till knew of no doubt. The next session, or the
    one that is open, names it among its "Card payments to check", with the session it came from.
  - **On the wire.** Register contract 8 sends `leftOut` and `latePayments`. A closure queued below 8 never gets them.
  - **Stored.** Orders, schema version 35: `paymentOutcomes` and `captureChangedAt`.
  - **Limits.**
    - No store answers the read yet, and the app has to pass `paymentOutcomes` to `useOrderOutbox`. Without either, the till works as
      before.
    - Only the till that took the payment, and only on the same register, can list it. If that register never closes again on that
      till, the payment is on no Z.
    - After 7 days the till asks only when the outbox opens and when it comes back online, and every 15 minutes after such a
      read failed, until one succeeds.
    - A failed capture the till had already heard of before this version, and whose state does not change again, is not listed: it
      stays in its Z's figures if that Z counted it, as before this version. It still shows in Needs attention.
    - The money of a card whose session has no closure on this till is on no Z of this till, before and after this version.
    - The list names no items and no discounts. A report by day has the sale on its own day, while the list is on the later Z.
    - A sale a cashier marked as handled in Needs attention stays handled when an answer arrives later.
    - Refunds are not touched by this amendment.
    - The X report does not print the list. It is on the Z.
    - A store may ignore a left-out id that it can't match to a card payment its own reader took. It then counts the payment, and the
      difference shows as variance.
    - The schema step is one-way: after an app rollback the older app does not see orders stored at version 35.
- **Amendment 11 (front desk ruling, 2026-12-27): a refund is not sent again once the order has had another one (TallyUI#3417).**
  - **Why.** A refund that was refused is `unsent`, and one the store never got reads `absent`. Both went out again with their first
    key and body. When a colleague refunded the same goods in between, the store paid both, as long as the order had money left.
  - **The ruling:** "absent: sent once, unless the order has gained a refund since", for `unsent` records too. "The rule does not look at
    which items the new refund covers: any new refund stops the send. A parked refund stays parked."
  - **What the till does.** Nothing is sent, the record becomes or stays `unsent` with the error `refunded_since`, the order is free, and
    the outcome is `refunded_since` with a message for the cashier. An app must show it ("never a silent drop"); `RefundNotSentNotice` does.
    A refund that is still owed is made again, under a new id. A parked refund (`needs_admin`) is not sent either and stays parked;
    as in amendment 6, one parked as `session_closed` gets the reason `resent` before the read.
  - **Where "gained" comes from.** From the store, at the time of the resend: a refund of the order that was not there when this one was built.
    - After a lost answer it is part of the `absent` reading (`refundedSince`), from the same look at the store. A second look could meet
      our own refund arriving late, take it for another one and free the order, and the customer could be paid twice.
    - For an `unsent` record the transport has its own read, `readRefundedSince`. When the order can't be read, nothing is sent, the record
      does not change, and the outcome is `unknown` with the reason `order_unread`. A read the store refuses for the login is `unauthorized`.
  - **Which stores.** WooCommerce. A transport without these answers sends as before.
  - **Limits.**
    - A refund made between the read and the send is not seen.
    - The refunds known at build are read from the store when the refund is built. A refund made between the build and the first send is not
      seen by that send. A later resend sees it and stops.
    - A first request that is still running 5 minutes later can arrive after the order was freed. If the cashier has made the refund again
      by then, both can be paid: the new one was built from a read that did not have the first one yet.
- **Amendment 12 (front desk ruling, 2026-12-29): on a Vendure store that counts what is left to refund, the store's count is used (TallyUI#3486, #3497).**
  - **Why.** Decision 7 adds up the refunds in the order. Three things that happen in Vendure's dashboard make that sum wrong: one item
    refunded over two payments is counted twice; an item refunded with a return to stock leaves the line and is still subtracted from it;
    and a cancelled item leaves its part of the till's discount on the items that stay, so a customer gets too little back.
  - **The capability.** `refundItemsLeft: { v: n }` in `/tally/v1/info`, read as `ServerCapabilities.refundItemsLeft`. Without it nothing changes.
  - **The read.** `getVendureOrder(context, id, { refundItemsLeft: true })` asks for `tallyRefundItemsLeft` in the same request as the order, so
    both are of the same moment. A count that is malformed, or has no row for one of the order's lines, fails the read. It is never replaced
    by the till's own sum. An empty count (not a till order) leaves the order as on a store without the capability.
  - **The figures.** `vendureRefundable` takes quantity, quantity left, cancelled quantity and line total from the store's row, and passes on
    `uncertain` and `refundAsAmount` for the form to explain. Shipping and money left are worked out from the order as before.
  - **The ruling on the discount:** "each item keeps its own part of the discount, `discountQuantity` as a number of items." The total of a
    discounted line is `lineTotalWithTax + discount × quantity ÷ discountQuantity`, in that order and not rounded
    (`vendureDiscountedLineTotal`); amendment 2's shares are rounded from it. Two mugs of 10.00 with 5.00 off, one cancelled: the other gives
    back 7.50, where the till gave 5.00.
  - **Limits.**
    - A discount without a link to its line, on an order with several lines, is still refunded only together with everything that is left,
      and then as a whole.
    - A store that says a line's discount was given on no items contradicts itself. `vendureDiscountedLineTotal` throws for that
      line. Where the store's units differ from the currency's, the refund is refused before it is sent, also when another line was chosen.
    - A till without this change adds up the refunds itself, and a newer store refuses its amount where the two differ.

## ADR-081 Order history in core: optional `listOrders`/`getOrders`, and reprint from a stored order (G7)

- **Date:** 2026-10-14 · **Status:** Accepted (front desk ruling, 2026-10-14) · **Amended by ADR-090:** decision 5,
  reopen-to-edit · **Amended 2026-11-21:** decision 6, a ranged read with progress · **Amended 2026-11-24:**
  decision 6, a store sale counts on its paid day · **Amended 2026-11-24:** decision 7, refunds dated by when they
  were made · **Relates to:** ADR-079 (Vendure order history, whose "Open: a core order-history contract waits for a
  second platform" this settles), ADR-080 (`order.refund` v1), ADR-065 (the stored order's display figures), ADR-073
  (the WooCommerce order transport)
- **Context:**
  - The tallyui-woocommerce app's M6 needs to browse past orders, reprint one and refund it
    (~/agent/handoff/tallyui-woo-g7-gap-2026-10-14.md). Before this change, `TallyConnector` had no order read. The
    only typed target was the components' `OrderHistoryRow`, which the app had to map itself.
  - WooCommerce is the second platform to build order history, after Vendure (ADR-079). A refund needs the store's
    line ids (`OrderRefundLine.orderLineId`). The till's own sales do not have them: the push response's line ids
    are dropped. So the read has to carry them.
  - `Receipt` and `buildReceiptData` took only the order builder's `SentOrder`. So an app could not reprint a stored
    `PosOrder`, or an order read from the store, without mapping the order itself.
- **Decision:**
  1. **Two optional, online members on `TallyConnector`.**
     - `listOrders(context, query?)` returns `{ orders, hasMore }`: newest first, one page per call, with `page`,
       `perPage` (1..100, default 25) and the platform's own `search`.
     - `getOrders(context, ids)` returns the orders asked for, in that order, and leaves out any id the store does
       not have. An order the store sent but the connector cannot read rejects the call, unless the caller passes
       `onUnreadable`: then it is left out and its id is given to the callback (amended 1 Jan 2027, so one bad parent
       order does not take a whole day's refunds out of a report).
     - Both are read-only, with no collection and no cache: a local copy of server orders would be a second source
       of truth (ADR-079 decision 1).
     - They reject like `emailReceipt`: `ConnectorUnauthorizedError` for credentials, `CustomerServiceError`
       otherwise.
     - A connector without them is unchanged. The app hides history when they are `undefined`.
  2. **`StoreOrder` is a small, neutral shape.**
     - It carries the store's order and line ids, and the till's `clientOrderId`/`clientLineId` when a till created
       the order.
     - Its `status` is the platform's own word, which the app labels.
     - Every amount is in integer minor units, excluding tax, with the tax beside it, as stores record them.
     - It also carries charges, coupons, tax by rate, payments, and the refunds already recorded.
     - It is a common subset, not a TallyUI order model. Platform-specific detail stays in each connector's own
       exports. Vendure keeps `listVendureOrders`/`getVendureOrder` in its own shape (ADR-079); adopting the core
       members there is a separate job.
  3. **WooCommerce reads WCPOS `GET wcpos/v2/orders`.**
     - The list uses `page`, `per_page`, `orderby=date`, `order=desc` and `search`.
     - The by-id read uses `include=` in chunks of 100, since WCPOS has no per-id route.
     - `hasMore` comes from `X-WP-TotalPages`, or from a full page when that header is missing.
     - `clientOrderId` and `clientLineId` come from the `_woocommerce_pos_uuid` meta that the push writes.
     - A payment's `kind` is set for `pos_cash` and `pos_card` only.
  4. **Reprint from a stored order.**
     - `@tallyui/pos` adds two builders that return `ReceiptData` with `fiscal.is_reprint: true`:
       `buildReceiptDataFromPosOrder` (from `PosOrder.display` and `taxByRate`, or from the settlement figures for
       an order stored before ADR-065) and `buildReceiptDataFromStoreOrder`.
     - `reprint_count` is this reprint's ordinal, starting at 1. The app passes it in `config.fiscal`. Nothing on
       `PosOrder` counts reprints.
     - `Receipt` takes a prebuilt `receipt` instead of `order`, and a `doneLabel`. It prints `Reprint <n>` under
       the order line.
     - The `SentOrder` path and its output are unchanged.
  5. **Out of G7 core (front desk ruling, 2026-10-14).**
     - M6 drops reopen-to-edit and order notes, so neither gets core support.
     - Refunds use the existing `order.refund` v1 (ADR-080). For WooCommerce, the envelope's `id` is the refund's
       idempotency key (`X-WCPOS-Idempotency-Key`). Its transport is later work. *(Amended by a front desk ruling,
       2026-12-20: this said `clientRefundId`, which a new attempt after a rejection shares with the old one.)*
  6. **A ranged read with progress (front desk ruling, 2026-11-21).**
     - `@tallyui/pos` exports `useStoreOrdersInRange(connector, context, query)`. It calls `listOrders` one page after
       another, 100 orders a page, until a page has `hasMore: false`. It returns `{ orders, progress, unreadable,
       error, complete }`, where `progress` is `{ downloaded, total }` while pages are still being fetched and `null`
       otherwise: WCPOS v2's "Downloading orders" shape.
     - `total` is the first page's `StoreOrderPage.total`, or `null` when the store gives no count.
       `downloaded` is `orders.length + unreadable`.
     - Orders are deduplicated by id as pages land, because offset paging over a live store can repeat a row. A row
       pushed past a page boundary mid-read is missed until the next read.
     - It is still an online read, with no collection and no cache (decision 1). The app owns the date range and any
       limit on it. WCPOS v2's Reports opens on the store's today.
     - **A store sale counts on its paid day (front desk ruling, 2026-11-24: "modified_after widens the pull only;
       the paid-date test stays exact on the device").** `reportOrderFromStoreOrder` sets `at` to
       `StoreOrder.paidAt`, or `placedAt` when the order has none. `ListOrdersQuery.modifiedAfter` (WooCommerce
       `modified_after`, with `dates_are_gmt`) widens a report's read; `salesRangeQuery` sends it with
       `dateRange.before` only, and `salesFigures`' range test on the device decides. A connector that does not list
       `modifiedAfter` reads by creation date, so an order created before the range and paid in it is missed there.
       Known gap: an order whose paid date is earlier than its created date (an import, or dates edited by hand) and
       which was created after the range is not read, so it is missed from the range it was paid in.
       Only the WooCommerce connector sets `paidAt`, and it lists `modifiedAfter`. Medusa (`toMedusaStoreOrder`) and
       Vendure (`toVendureStoreOrder`) set no `paidAt`, and Shopify has no order read, so their reports stay on the
       placed day. A connector that starts setting `paidAt` lists `modifiedAfter` in the same change; otherwise its
       created-day read drops orders paid on a later day and never fetches ones created earlier, an undercount.
  7. **Refunds dated by when they were made (front desk ruling, 2026-11-24).** Built in two steps: the core member
     and the WooCommerce read, then the `@tallyui/pos` hook.
     - **The member.** `TallyConnector` gains an optional, online, read-only `listRefunds(context, query?)`. Its
       query is `{ page?, perPage? (1..100, default 25), dateRange?: { after?, before? }, orderId? }`; `dateRange`
       selects by when the refund was made, not when its order was placed. It returns `{ refunds, orphans, hasMore,
       unreadable?, total? }`, newest first, one page per call, with no collection and no cache (decision 1). It
       rejects as `listOrders` does. A connector without it is unchanged, and the app keeps counting refunds on their
       order's day (decision 6).
     - **`StoreRefund` is `{ id, orderId, refundedAt, currency, amountMinor, reason? }`.** `orderId` is the refunded
       order's `StoreOrder.id`. `currency` is that order's: a store's refund row carries none, so the connector reads
       it from the order. `amountMinor` is zero or more and gross, tax included: WooCommerce's refund `amount` is
       the refunded total with its tax. (Since 2026-12-26 a row can also be a correction, zero or less: see the
       amendment at the end of this decision.)
     - **An orphan is a refund whose order the store did not return:** `{ id, orderId, refundedAt }`, with no amount,
       because there is no currency to read it in. Orphans are returned, never dropped and never counted. A refund
       of a trashed WooCommerce order is one: the order read does not return trashed orders.
     - **WooCommerce reads WCPOS `GET wcpos/v2/refunds`**, the plugin's read-only proxy of `wc/v3/refunds` (WCPOS
       2.0.0 and later).
       - It sends `dateRange` as `after`/`before` with `dates_are_gmt=true`, rounded as `listOrders` rounds them, and
         `orderId` as `parent`. It sends `dp=6`, as WCPOS's orders proxy forces for orders, so the store's price
         decimals never round an amount.
       - Each page's parent orders are read in one `orders?include=` request, for their currency only. A parent that
         read leaves out makes an orphan.
       - `refundedAt` is `date_created_gmt` read as UTC; `amountMinor` is `|amount|` in the parent's currency.
     - **Below WCPOS 2.0.0, "not supported".** The connector reads `/site` `wcpos_version` until a store answers 2.0.0
       or later, then keeps that answer.
       - A version below 2.0.0, a 2.0.0 prerelease, or an answer with no readable version makes `listRefunds` reject
         with `StoreRefundsUnsupportedError` before any refunds request. The app treats that like an absent member.
       - A failed `/site` read rejects as any read does; neither a failure nor an unsupported answer is kept, so a
         store upgraded to 2.0 is seen on the next call.
       - The connector never guesses from a 404.
     - **`@tallyui/pos` scopes and counts refunds; nothing is silently counted or dropped.**
       `useStoreRefundsInRange(connector, context, { range, timezone, currency, scope? })` pages `listRefunds` as
       decision 6 pages orders. Its `refunds` is `undefined` when the store has no dated refunds, so the report uses
       the embedded basis. It returns `{ refunds, orphans, unreadable, unscoped, otherCurrency, progress, error,
       complete }`. `unreadable` counts the rows the connector could not read: shown with a count, never summed.
       Refunds are kept once by id across pages, as decision 6 keeps orders.
       - **Scope.** When the report is scoped by store, cashier, register or where the order was made (`createdVia`,
         #3567), a refund counts only when its order matches that scope. Each
         page's orders are fetched with one `getOrders` call, each order once per read. An
         order still missing, or one that carries no scope field (for example, an order TallyUI rang, which has no
         register: ADR-090 decision 6), makes the refund `unscoped`: shown with a count, never summed. An order with
         a different value in any set field puts the refund outside the report, even when another set field is
         missing. With no scope the orders are fetched only for their numbers: a lookup that fails in any way, or
         takes longer than 15 seconds, leaves the numbers out and every refund is still counted (#2142).
         An order the connector could not read counts as missing here, and its id is in `unreadableOrders`.
       - **Currency.** A refund counts only in the report's currency. One in another currency goes to
         `otherCurrency`, shown with its own count and amount per currency, never summed into the report's figures.
       - **One refund figure per report, named.** `SalesTotals` gains `refundBasis: 'dated' | 'embedded'` and
         `grossAfterRefundsMinor = grossMinor` less the basis figure. With `listRefunds`, the basis is `dated`: the
         hook's counted refunds, `refundsMinor`. Without it, the basis is `embedded`: the orders' own refunds,
         `embeddedRefundsMinor`. So the basis is `dated` exactly when `salesFigures` is given `refunds` (even
         empty), and `embedded` when it is given none. A report never subtracts both; the other figure may be shown,
         never subtracted.
       - **Tax basis.** A refund is gross, so it comes off `grossMinor` (tax included) only, never off `netMinor`
         (`grossMinor − taxMinor − roundingMinor`) or any product, category or tax row. No net-of-tax refund figure
         is derived, because a refund row gives no tax split.
       - **Day boundaries.** The report range is store days in the store's timezone. The hook converts its first and
         last day's bounds to UTC instants with a `Z` for `dateRange.after`/`before`, and `salesFigures` places each
         refund on its store day by `refundedAt` (`businessDayOf`). With `compare`, the hook's `range` spans both
         periods; `salesFigures` places each refund in its own period. The report uses `refunds` only once the read
         is `complete`; a read in progress or ended by an error is partial and is shown as such, never summed. A
         read that ends in an error leaves `refunds` partial and `complete` false: the report shows the error and no
         refund figure, and never falls back to the embedded basis. With a spanning range, `unscoped`,
         `otherCurrency`, `orphans` and `unreadable` count the whole read, not each period. The consuming app tests
         the error state when it wires the hook (G3c).
     - **Other connectors.** Medusa and Vendure do not change: their refunds sit under payments, and whether those
       rows carry a date is not checked. Adopting the member is a separate job for each platform.
     - **Amended 2026-12-26: a refund row can take a refund back.** A card refund can fail after the store recorded
       it. `StoreRefund.kind: 'correction'` marks the row that says so. A refund's `amountMinor` is zero or more, a
       correction's zero or less, and the total is the signed sum of the rows. The connector sets the kind on
       purpose; a minus alone never decides it, because WooCommerce's own rows are negative refunds. A correction
       counts on the day the store recorded it, so a closed day's figures do not change, and a period may have
       refunds below zero. It is not counted as a refund. A correction has an id of its own, because a repeated id is
       dropped. A row whose sign and kind disagree, whose kind is not known or whose amount is not a whole number is
       left out of every figure, and `salesFigures` counts it in `totals.uncountedRefunds`, which the card shows. The
       hook leaves such a row of the report in `refunds`; one in another currency, with a date that cannot be read,
       or whose register, cashier or store is not known adds to `unreadable`, and one of another register, cashier
       or store is counted nowhere. The app passes `unreadable` to `salesFigures`
       as `unreadableRefunds`, which adds it to the report period's `uncountedRefunds` only, because the count does
       not say which day a row is from. Since 1 January 2027 the app also passes the number of `unscoped` refunds
       and of `unreadableOrders`, as `unscopedRefunds` and `unreadableRefundOrders`; each has its own count on the
       report period and its own line under the refund figure. `StoreOrder.refunds` leaves out a failed refund and its
       correction, because the refund form reads it. Finished totals an app passes in `SalesFigures` keep their sign:
       no absolute value and no clamp at zero. TallyUI before this version adds a correction as a second refund, so a
       connector sends one only in an app that knows the kind.
- **Open:**
  - **Live confirmation.** The WooCommerce mapping is tested against the order document recorded from WCPOS
    1.10.20's push response (order 136), plus one order derived from it by hand. That `wcpos/v2/orders` returns the
    same resource, with `refunds[]` and line `meta_data`, still needs a live read on the dev store.
  - **Multiple payments.** An order paid with several payments (`_woocommerce_pos_payments`) is read as one payment
    of the order total.
  - **Cash tendered on a store order.** A `StoreOrder` carries no tendered amount or change. So a reprint of a
    WooCommerce cash order prints the order total as cash tendered, with no change. A `PosOrder` reprint prints what
    was tendered, as the first receipt did.
  - **Coupons on the printed receipt.** `Receipt` prints no coupon rows. Its "Line discounts" row is the total
    discount less the order discount, so it includes coupons. This was already the case for a sale's own receipt
    before G7, and reprints match it.
  - **What a stored order cannot give back.** A `PosOrder` reprint matches the original `ReceiptData` figures
    (totals, tax rows and their labels, line totals including converted lines). But a `PosOrder` keeps no discount
    labels, so a reprint lists the order discount as one `Order discount` row. When lines were converted, that row is
    in the display mode. An order finalized below `order.create` v3 (no `display`) keeps a converted line's discount
    only in the line's own mode. Its line totals and order total still match, but `displayAmountMinor`, `subtotalMinor`
    and `discountMinor` can differ from the original by that discount's tax conversion.
  - **Refunds, live read.** The WooCommerce refunds mapping is tested against a `wcpos/v2/refunds` page and its
    parent orders recorded from a local wp-env store with WCPOS 2.0.3, never a dev or demo store.
  - **Refunds at `dp=6`.** The recorded page was read without `dp`, so its amounts have two decimals; the `dp=6`
    answer is not recorded.
  - **Refunds, cost.** A store-wide read of a long range costs one parent read per refunds page, plus one
    `getOrders` read per scoped page.
- **Evidence:** `connectors/woocommerce/src/orders.test.ts`, `packages/pos/src/receipt/reprint.test.ts`,
  `packages/components/src/__tests__/receipt.test.tsx`, `packages/core/src/__tests__/connector-orders.test.ts`,
  `connectors/woocommerce/src/refunds.test.ts`, `packages/core/src/__tests__/connector-refunds.test.ts`,
  `packages/pos/src/store-orders/use-store-refunds-in-range.test.tsx`, `packages/pos/src/reports/sales-figures.test.ts`.

## ADR-082 Register contract 3: the close carries the store's approval

- **Date:** 2026-11-10 · **Status:** Accepted (front desk, 2026-11-10, with decision 9 as its condition) · **Amends:** ADR-068 (decision 5's conflict table, decision 7's
  approval, and the ledger rule), ADR-078 (decision 4's non-blocking codes) · **Relates to:** ADR-032 (local
  registers), ADR-070 (strict payloads), medusapos ADR 0023 (the store's half, shipped in plugin 0.3.0, medusapos#254),
  Paul's platform ruling of 2026-10-07 (each platform its own way; the core carries the platform's proof and invents
  no approval model of its own)
- **Context:**
  - Today only the till checks an over-threshold close. `closeSession` throws `RegisterApprovalRequiredError` when
    `closeNeedsApproval` says so and no `approvedBy` is given (`packages/pos/src/register/use-register-session.ts:433-443`).
    `approvedBy` is whatever the app passes. It reaches the Z as `breakdowns.approved_by` and the closure command as
    `approvedBy` (`packages/pos/src/register/register-commands.ts:91`). Nothing at the store checks it.
  - ADR-068 decision 7 left the verified approval to "c2c's approve route", and kept `register_approval_required`
    unraised until then (this file, lines 3586-3588). Its consequences say that until then, the server does not refuse
    an over-threshold close (line 3767).
  - medusapos has shipped the store's half (plugin 0.3.0, `ab091be`). Paths below are in
    `~/Projects/medusapos/packages/medusa-plugin/src`. The plugin:
    - advertises `contracts.register: [1, 2, 3]` and a top-level `registerApproval: { thresholdMinor }` on
      `/tally/v1/info` (`api/tally/v1/versions.ts:9`, `api/tally/v1/info/route.ts:13`). The default threshold is 500
      minor units;
    - issues an opaque proof from `POST /tally/v1/register-approvals`. The body is `{ sessionId, variance, email,
      password }` and the answer is `{ approval, approvedBy, approvedByName, expiresAt }` (ADR 0023, lines 66-83). The
      proof can be used once, is bound to one session and one variance, and lives 15 minutes;
    - checks `approval` on `register.closure.submit` only when the envelope version is 3 or more
      (`modules/tally-register/service.ts:234`). Over the threshold with no `approval`, it refuses
      `register_approval_required` with `data: { sessionId, thresholdMinor, variance }` (`service.ts:248-252`). A bad
      proof is refused `register_approval_invalid`, with `data.reason` set to `unknown`, `expired`, `used`,
      `session_mismatch` or `variance_mismatch` (ADR 0023, lines 102-107). Refusals are stored, and a stored refusal
      replays for its command id (ADR 0023, lines 110-112);
    - counts a close as over when `|counted.cash − tillExpected.cash| > thresholdMinor` (`service.ts:250`). That is
      TallyUI's `overThreshold` rule (`packages/pos/src/register/register-count.helpers.ts:32-33`). The variance the
      proof is bound to is `counted − tillExpected` for every key of `counted` (`service.ts:248`);
    - numbers closures in order. It inserts a closure only when its `number` is the register's last number plus one
      (`service.ts:265`). Any other number is refused `register_closure_number_invalid`.
  - ADR 0023 says the wire contract is TallyUI's, so vendurepos copies it as it is ("What vendurepos can copy"). ADR 0023
    also leaves two things to TallyUI: the recovery from a refused proof, and asking for approval only after the store
    has applied the session's open (lines 74 and 116-121).
  - Today the till sends every closure at version 1 (`register-commands.ts:86`), and the plugin records each one as
    "recorded, not verified". So nothing breaks now, and nothing is verified.
  - Core has no field for any of this:
    - `ServerCapabilities` has no threshold (`packages/core/src/types/connector.ts:41-63`);
    - `RegisterClosureSubmitPayload` has no `approval` (`packages/core/src/types/commands.ts:206-214`);
    - `RegisterConflictCode` has neither code (`packages/core/src/server/register-outcome.ts:3-9`);
    - `packages/core/src/server/rejection-codes.ts:5-6` still says `register_approval_required` "arrives with registers
      c2c".
  - WCPOS v2 asks for a manager online and binds the approval to the exact counted map (monorepo
    `packages/core/src/screens/main/pos/cart/approve-sheet.tsx`, `isSameCount`). A refused override sends the session
    back to counting (`packages/query/src/register-session/queue.ts:300-318`). v2 is the reference for the feature,
    not for its shape (Paul, 2026-10-07).
- **Decision:**
  1. **Contract 3, and what the outbox sends (a).**
     - A store is at register contract 3 when `capabilities.register >= 3`.
     - At 3, `closureCommand` builds `register.closure.submit` at version 3. It adds `approval` when the session has
       one.
     - Below 3, or when the contract is unknown, the closure is built as it is today: version 1, no `approval`, the
       same bytes.
     - The other commands keep their versions. The open is version 2 from contract 2 (`register-commands.ts:135`).
       Transitions and movements stay at version 1.
     - The version is chosen when `reconcileRegisterCommands` first inserts the row, and the row's bytes never change
       after that. So a closure queued at contract 2 still goes as version 1 if the store later says 3. A version 3 row
       is never downgraded. A store that drops 3 refuses that row `unsupported_version`, which blocks, as it does today.
  2. **The approval is opaque and stays local (b).**
     - `approval` is a string. Core and pos never parse, decode, sign or compare it. The payload check takes it as an
       optional non-empty string, like `approvedBy` (`packages/core/src/server/register-payload-shape.ts:74-76`).
     - `closeSession`, in the store and in the hook, takes `approval?` next to `approvedBy`. It writes it to the
       session's `approver_token` (`packages/pos/src/register/schemas.ts:49, 125`), in the same write that closes the
       session and sets `approved_by`. The field already exists and is unused (a WCPOS port), so there is no schema
       bump.
     - `reconcileRegisterCommands` reads `approver_token` from the session when it builds the closure at contract 3.
       From then on the proof lives in the `register_commands` row's payload.
     - Both collections are local only and never replicated (`schemas.ts:6-7`; ADR-068 decision 3). The proof never
       goes in `closures`, `breakdowns`, the Z, a CSV export, a register fact or a log context. The `approval-granted`
       fact keeps `approvedBy` only (`use-register-session.ts:471`).
     - Its lifetime is the store's: it is dead after its first use, or 15 minutes after it was issued. The till keeps
       no clock and does not read `expiresAt`. An expired proof is refused `expired` and recovered (decision 7).
     - The session's copy is not cleared after use. It is local, dead after use, and worth nothing beyond its one
       session and variance (ADR 0023, question 3).
     - This amends ADR-068 decision 7. The field is `approval`, not `approverToken`, and it is opaque, not "signed".
  3. **The threshold comes from the connector's capabilities (c).**
     - `ServerCapabilities` gains `registerApproval?: { thresholdMinor: number }`.
     - `parseInfoCapabilities` reads it from the top level of `/tally/v1/info`, beside `taxRounding`
       (`connector.ts:126-149`). `thresholdMinor` must be a non-negative safe integer. A malformed value is ignored
       with a warning, as a malformed `lineTax` is.
     - It is a capability, not a connector method. It is read, stored and refreshed with the other capabilities. It
       reaches `useRegisterSession` through `options.capabilities`, as `register` does (`use-register-session.ts:163`).
       A method would mean a second fetch for one number.
     - There is no `required` flag. A verified approval is needed when `register >= 3` and `registerApproval` is
       present. That is exactly when the plugin enforces it (`service.ts:234, 249-251`), and the plugin sends no such
       flag (`info/route.ts:13`).
     - The store's threshold wins over the app's `varianceThreshold` option (`use-register-session.ts:112-113`). The
       hook returns the threshold it gates with as `varianceThreshold`, so `RegisterCount` and the gate agree. A store
       without `registerApproval` keeps the app's threshold.
     - The rule stays `overThreshold`: the absolute cash variance is greater than the threshold.
     - pos exports one helper, `closureVariance(counted, tillExpected)`. It returns `counted − tillExpected` for each
       key of `counted`, which is the plugin's rule. The hook exposes this figure for the count being closed, read
       the way the gate reads it (`use-register-session.ts:434-441`). The app sends it to its route as `variance`.
  4. **Live at the store (d).**
     - A session is live at the store when both of these hold:
       - its `session.open:<id>` row is `applied`. A resumed open counts, and so does a `duplicate` with no error, which
         the outbox records as applied;
       - the session is not `conflict`, `superseded` or `abandoned`.
     - Nothing else in the ledger is needed. A later transition does not change whether the store holds the session.
       A closed session with no applied closure is still live for this purpose, because the route accepts it (ADR 0023,
       line 72).
     - pos gets a pure helper, `isLiveAtStore(session, openRow)`, beside adoption in
       `packages/pos/src/register/register-adoption.ts`. `useRegisterSession` returns `liveAtStore`. The hook already
       watches that row (`use-register-session.ts:198`).
     - The app asks for approval with the local session id. The store resolves the alias (ADR 0023, line 70).
  5. **Closing over the threshold at contract 3.**
     - **When the session is live,** the close needs both `approval` and `approvedBy`, from the route's answer.
       Without `approval`, it throws `RegisterApprovalRequiredError` before any write, as it does today without
       `approvedBy`.
     - **Before writing,** the hook compares the approved variance with the variance it is about to close with. The
       app passes the `variance` it sent to the route as `approvedVariance`. If they differ, the close throws
       `RegisterApprovalRequiredError`, and the cashier asks again. This catches a sale or a movement that landed between
       the approval and the close. A change that lands after the check still reaches the store, which refuses it
       `variance_mismatch`. Decision 7 recovers that.
     - **When the session is not live** (the store has not applied its open), the route can't be used. The close
       then goes with `approvedBy` only, as at contract 2. The till queues a version 3 closure with no `approval`. The
       store refuses it `register_approval_required`, and decision 7 asks again once the till is live.
     - **Offline exception (21 Dec 2026).** Once the store has applied the open, a close over the threshold needs
       the store's proof. If this close's own approval request cannot reach the store, the host may ask its manager
       gate and return `approvedBy` with the caught error as `storeUnreachable`. Only an error `neutralFailureClass`
       calls `'offline'` lets the close go without proof. The store refuses it `register_approval_required`, and
       decision 7 asks again once the till is live. A client-only signal cannot prove the store was unreachable,
       so the store stays the authority. The host still returns `approvedVariance`, so a sale or a movement that
       lands after the manager's approval asks again.
     - **Under the threshold,** an `approval` the app passes is still sent. The store verifies and records it (ADR 0023,
       line 112).
     - **A resumed close** (the stored session is already closed) is not gated again, as today.
  6. **The two refusals in the outbox.**
     - `RegisterConflictCode` gains `register_approval_required` and `register_approval_invalid`. Core types their data
       as `RegisterApprovalRequiredData { sessionId; thresholdMinor; variance }` and `RegisterApprovalInvalidData
       { reason }`. `rejection-codes.ts` drops its c2c exception. These are TallyUI's codes on TallyUI's wire, as ADR
       0023 says.
     - Neither refusal blocks the register's other commands, just as `register_session_superseded` doesn't (ADR-078
       decision 4).
     - But the walk stops before the register's next `register.closure.submit`. The store numbers closures in order
       (`service.ts:265`). A later closure sent past the refused one would be refused
       `register_closure_number_invalid`. That refusal blocks, and ADR-068 decision 6 gives a renumbered closure no way
       to be resent. The next session's open, sales, transitions and movements still go.
     - Both ledger walks follow this rule:
       - In `run` (`packages/pos/src/outbox/register-outbox.ts:143-153`), the refused row is skipped, and the register's
         walk ends at its next closure row.
       - In `updateState` (lines 106-121), the refused row does not block. Held closure rows are outside the sendable
         part of the ledger, so they keep no stuck clock. The card in decision 7 speaks for them, not the stuck strip.
     - The rows stay `rejected`. Adoption leaves the session as it is: `closed`.
  7. **Recovery (e).**
     - `useRegisterSession` returns `approvalNeeded` for a rejected closure row with either code. It gives:
       - the `closureId` and `sessionId`;
       - the `variance`, from `data.variance` or else computed from the row's stored `counted` and `tillExpected`;
       - the code, and the `reason` if there is one.

       It is built from the rows, so it survives a restart.
     - The app shows its own "Manager approval needed again" card. It runs its approval route while `liveAtStore` is
       true.
     - A new pos action, `reapproveClosure({ closureId, approval, approvedBy })`, requeues the row the way take over
       does (`register-adoption.ts:70-76`). It keeps:
       - the same key and the same `seq`.

       It changes:
       - a new `uuidv7` command id;
       - version 3;
       - `syncStatus: 'pending'`;
       - no error;
       - the payload's new `approval` and `approvedBy`.

       Everything else in the payload stays, so the store sees the same `closureId`, number and figures.
     - It throws unless the row is rejected with one of the two codes and the contract is 3 or more.
     - It needs a new command id because the store replays a stored refusal for its command id (ADR 0023, line 110).
     - This is a second exception to "the bytes of an existing key never change", beside take over. The reason is the
       same: the old command id is dead at the store.
     - The local closure and its Z are not rewritten. If another manager approves, the store records that manager,
       from the proof (`service.ts:281-283`), and the local Z keeps the first name. The store's record is the
       verified one.
     - Nothing retries on its own. A new proof is needed, and only a manager can give one.
  8. **Other platforms are unchanged (f).**
     - **WooCommerce.** Its connector reads `wcpos/v2/status` capabilities and sets no `register` contract
       (`connectors/woocommerce/src/store-settings.ts:118-150`). It never reaches contract 3.
     - **Vendure.** Its connector uses the same `parseInfoCapabilities` (`connectors/vendure/src/capabilities.ts:44`). It
       reads `registerApproval` once vendurepos advertises it with contract 3, and needs no TallyUI change for that.
       Until then, nothing changes.
     - Core's server-side default, `SUPPORTED_REGISTER_VERSIONS = [1]` (`packages/core/src/server/versions.ts:9`),
       stays. A server adds 3 when it implements it.

       Amended 2026-11-22 (Front desk ruling, 2026-11-22, arch 1a): core's `SUPPORTED_REGISTER_VERSIONS` lists what
       the till builds, `[1, 2, 3]`, and a test holds it equal to the versions `register-commands.ts` produces. A server
       still passes its own list.
     - Each platform owns its approval route, its dialog, its credential check and who counts as a manager (Paul,
       2026-10-07). TallyUI only carries the store's opaque proof.
- **Rejected:**
  - **The proof on the closing transition.** The closure is the only command that carries both `counted` and
    `tillExpected` (ADR 0023, line 95).
  - **A connector method in core that asks for the approval.** Core would then own the credential flow and a
    TallyUI-wide approval model. Each platform checks managers its own way.
  - **A `required` flag in `/info`.** The plugin sends none. Working it out from the contract and the threshold matches
    what the plugin enforces.
  - **Storing the proof on the closure or in its breakdowns.** The breakdowns are the Z, and they are exported.
  - **Holding every command behind a refused approval.** The register would stop on one dead proof. Only the next
    closure needs to wait.
  - **No hold at all.** The next closure would be lost to `register_closure_number_invalid`.
  - **Refusing an offline over-threshold close.** A till that sells offline must be able to close offline.
  - **Binding to the counted map, as WCPOS v2 does.** medusapos binds the variance and has shipped it. For one closure,
    `tillExpected` is fixed, so the two checks are the same.
- **Consequences:**
  - **Changes to ADR-068:** decision 5's conflict table gains two codes with data. Decision 7's token is `approval`, and
    it is opaque. "Until c2c ships" ends for stores at contract 3.
  - **Changes to ADR-078:** the non-blocking rule gains two codes, and the walk holds the next closure behind them.
  - **A till whose capabilities are unknown when it closes** queues a version 1 closure. The store records it as
    unverified. A store that wants every close verified sets `minRegisterContract: 3` (ADR 0023, line 114).
  - **A renumbered closure keeps its approval (#661, 2026-11-19).** A #657 renumber gives a closure a new number and
    a new command id. No store binds the approval to either, so the proof stays valid and the contract is unchanged.
    The store lanes answered:
    - **medusapos** binds the approval to the register session and the exact variance per tender. The approval is
      single-use and expires. It records the closure id and the command id only when the approval is used
      (`service.ts:255-260`, `:283-284`).
    - **vendurepos** has no server check yet. Its lane is adding one on the medusapos shape.
    - **WooCommerce.** TallyUI's fork has no register commands. Core woocommerce-pos 2.0.2 checks a recount approval
      on each request, by manager credentials and a capability for the `closure_id` in the URL
      (`Closures_Controller.php:134-147`), not by number or command id.
    - So a store that later binds the approval to the closure number or the command id breaks the renumber. That is a
      contract change and comes back here first.
  - **Units 2, 3 and 4 below ship in one TallyUI release.** The plugin already advertises contract 3. A release with
    unit 2 alone would send version 3 closures whose refusals block the register.
  - **Door: one-way.**
    - The wire changes: a new envelope version, a new field, and two codes that stores keep in their ledgers and
      replay for good.
    - Version 3 rows that carry a proof stay in local `register_commands` and can't be rewritten later.
    - It touches money (the closure and the Z) and auth (manager approval).
    - `ServerCapabilities` and `closeSession` are public API. vendurepos copies the wire.
    - Each PR gets `door:one-way`, `needs-paul` and `blast:shared`.
  - **TallyUI build order** (one PR each):
    1. **Core.**
       - `registerApproval` on `ServerCapabilities` and in `parseInfoCapabilities`;
       - `approval?` on `RegisterClosureSubmitPayload` and in `registerPayloadErrors`;
       - the two codes and their data types;
       - the `rejection-codes.ts` comment;
       - fixtures.

       Files: `packages/core/src/types/connector.ts`, `packages/core/src/types/commands.ts`,
       `packages/core/src/server/register-payload-shape.ts`, `packages/core/src/server/register-outcome.ts`,
       `packages/core/src/server/rejection-codes.ts`, their tests in `packages/core/src/__tests__/`, and a changeset.
       Acceptance includes `packages/integration-tests`.
    2. **The closure command and the close.**
       - `closureCommand` at version 3, with `approval` (and `BuiltCommand` versions `1 | 2 | 3`);
       - `reconcileRegisterCommands` passes the contract and the session's `approver_token`;
       - `closeSession` takes `approval` and `approvedVariance`, as in decision 5;
       - `closureVariance`;
       - the store's threshold wins.

       Files: `packages/pos/src/register/register-commands.ts`, `packages/pos/src/register/session-store.ts`,
       `packages/pos/src/register/register-count.helpers.ts`, `packages/pos/src/register/use-register-session.ts`, their
       tests, and a changeset.
    3. **The outbox rules.** The two codes are non-blocking, and the register's next closure is held, in both walks.
       Files: `packages/pos/src/outbox/register-outbox.ts`, its tests, and a changeset.
    4. **Live at the store, and recovery.**
       - `isLiveAtStore` and `reapproveClosure`;
       - `liveAtStore` and `approvalNeeded` from `useRegisterSession`.

       Files: `packages/pos/src/register/register-adoption.ts`, `packages/pos/src/register/use-register-session.ts`,
       their tests, and a changeset.
    5. **The medusapos app** (its own repo and worker), on the release with units 2-4:
       - the approval dialog against its route;
       - `approval`, `approvedBy` and `approvedVariance` passed to `closeSession`;
       - the "Manager approval needed again" card, from `approvalNeeded`.
- **Rulings (front desk, 2026-11-10):** all six questions were decided as recommended:
  - Over the threshold and offline, the close is allowed with a recorded approver, and the store asks again later
    (decision 5). This holds on the condition in decision 9.
  - The store's threshold overrides the app's `varianceThreshold` (decision 3).
  - The two codes are owned by core as TallyUI's wire (decision 6).
  - The register's next closure is held behind a refused approval (decision 6).
  - The approval is bound to the variance, as medusapos does, not the counted map (decision 7's rejected list).
  - When a second manager re-approves, the local Z keeps the first approver's name (decision 7). The store's record is
    the verified one.
- **Decision 9, the front desk's condition: an approval is shown as unverified until the store accepts it.**
  - A recorded approver must never be read as a verified one.
  - This applies to a closure that needs a verified approval (contract 3, `registerApproval` present, over the
    threshold). Until its `register.closure.submit` row is `applied`, the Z and the outbox show it as "Approval not yet
    verified by the store". This covers an offline close, a close queued without `approval`, a pending row, and a row
    refused with either code.
  - The status is derived from the closure row; nothing new is stored. pos exports it as `closureApprovalStatus`, with
    the values `'verified' | 'unverified' | 'not_required'`. `useRegisterSession` returns it for each closure it lists.
  - The Z component and the outbox health view (unit 23) render `unverified` beside the approver's name. They show
    the name alone only once the status is `verified`.
  - This goes into build unit 4, with the Z rendering in `@tallyui/components`.
- **Evidence:** medusapos `docs/adr/0023-pos-sign-in-and-approval.md` and plugin commit `ab091be` (medusapos#254);
  `packages/pos/src/register/register-commands.ts`, `register-adoption.ts`, `use-register-session.ts`,
  `register-count.helpers.ts`, `schemas.ts`; `packages/pos/src/outbox/register-outbox.ts`;
  `packages/core/src/types/connector.ts`; WCPOS v2 `approve-sheet.tsx` and `queue.ts` (monorepo `main`).

## ADR-083 order.create v7: the sale note

- **Date:** 2026-11-10 · **Status:** Accepted (front desk, 2026-11-10; #601, with the two conditions under
  Consequences) · **Relates to:** ADR-038 (commands), ADR-062 and
  ADR-077 (how versions 2 and 6 were added), ADR-070 (strict payloads and field kinds)
- **Context:**
  - The till already keeps a note on the sale: `OrderBuilder.setNote`, drafts park and resume it, `newSale()` clears
    it, `finalizeOrder` stores it on the `pos_orders` row. It never leaves the till, and `useSale` has no way to set it.
  - No `order.create` version carries a note, and servers refuse fields they do not know (medusapos's plugin checks
    the payload's shape), so the note cannot be added to version 6 in place.
  - WCPOS v2 sends the cart's note as WooCommerce's `customer_note`, with no length cap
    (`packages/core/src/screens/main/pos/cart/buttons/edit-order-meta/form.tsx:82`, monorepo `main` 5ac185b0e).
- **Decision:**
  1. **Version 7 is version 6 plus an optional top-level `payload.note`**: a non-empty string of at most
     `ORDER_NOTE_MAX` (1000) UTF-16 units, exported by `@tallyui/core`. v2 has no cap; 1000 bounds the wire and is
     ours to raise. `useSale().setNote(text)` sets it on the open sale.
  2. **Sent only when there is a note.** The till sends 7 only for a sale with a non-empty note, with figures
     (content version 3 or more), when the cap (`maxVersion` from the server's advertised list, and any stored
     `sentVersion`) is at least 7. Every other field follows the version the sale would have gone at without the
     note, so a note adds `note` and nothing else; a sale without a note is sent byte for byte as before.
  3. **Version selection is unchanged.** The outbox still caps a first send at the server's advertised
     `order.create` maximum and stores `sentVersion`. A server that does not list 7 gets 6 or lower without the note;
     an `unsupported_version` answer to a 7 downgrades it the same way. Unlike coupons (ADR-077), the note may be
     dropped, so the sale is better recorded without it than refused. A dropped note must be shown as not sent
     (condition 2 under Consequences).
  4. **Frozen like other text.** `freezeSentForm` cuts the note with `cutText` (NUL stripped; over the cap,
     999 units plus '…'), and the receipt shows the frozen note.
  5. **Server checks.** `precheckCommand` refuses `note` below 7 (`note requires version 7`);
     `payloadShapeErrors` requires a non-empty string; `payloadBoundErrors` bounds it at `ORDER_NOTE_MAX`; the NUL
     check covers it. Field kind: informational (`docs/contract/field-kinds.md`).
  6. **`pos_orders` goes to schema version 11**, which lets `sentVersion` and `downgradedFrom` be 7. Its migration
     is the identity, through `addPosOrderCollection`. `ORDER_CREATE_MAX_VERSION` is 7.
- **Consequences:**
  - One-way: an older build cannot open schema 11, and an older server refuses a 7 it does not list (the till then
    downgrades).
  - No connector advertises 7 yet, so no note is sent until one maps it: WooCommerce `customer_note`, Medusa order
    `metadata`, Vendure `addNoteToOrder`. Each connector's own version list decides, as for 5 and 6.
    `SUPPORTED_ORDER_CREATE_VERSIONS` (core's own list, pinned to the envelope's version union by
    `versions.test.ts`) lists 7; it is not what a connector advertises.
  - **Two conditions (front desk, 2026-11-10).** A follow-up unit must meet both before any connector advertises
    `order.create` 7:
    1. **The wire `note` never carries the till's "Refused by the store: …" prefix.** A reopened refused sale
       (ADR-077 d4b) puts that prefix in its note today. The prefix goes in a till-only field, or is stripped when
       the command is built, so no connector can show it to a customer.
    2. **A dropped note is shown as not sent.** When a sale with a note goes out below 7 and the note is dropped,
       the till's order view and receipt view say that the note was not sent to the store. A note such as "deliver
       after 5" that is lost silently is a defect, not an informational loss.
- **Evidence:** `packages/pos/src/pos-order/command-v7.test.ts` (golden `__fixtures__/order-create-v7.json`),
  `packages/core/src/server/order-create-v7.test.ts`, `packages/pos/src/sale/use-sale-note.test.tsx`,
  `packages/pos/src/pos-order/migration.test.ts`, `packages/integration-tests/src/pos-orders-open-sqlite.test.ts`.

## ADR-084 v2 parity: sync, hardware, the customer display and the Woo target (front desk rulings)

- **Date:** 2026-11-10 · **Status:** Accepted (front desk, 2026-11-10) · **Amends:** ADR-067 (deferred), ADR-073
  (superseded once the Woo transport unit lands) · **Relates to:** ADR-033, `docs/v2-parity/PLAN.md` Part C (Q1-Q4)
- **Context:** WCPOS 2.0 shipped on 2026-11-09. It is now the target for TallyUI's shared libraries and for the three
  platform apps. The v2 parity plan raised four questions that the backlog could not settle alone.
- **Decision:**
  1. **Sync (Q1).**
     - ADR-067 is **deferred, not withdrawn**. TallyUI keeps its own sync: pull, reconcile and the command outbox.
       It ports the v2 behaviours it lacks (plan unit 34).
     - The ported behaviours sit behind the same seams `@wcpos/sync-core` and `@wcpos/sync-engine` would fill. The
       units that port them name the seam in their PR.
     - Switching to the packages needs two things to be true:
       - the packages are public;
       - Paul says to switch.
     - Until then, monorepo `main` is read only as reference, and nothing reads the private packages.
  2. **Hardware in the MIT packages (Q2).**
     - These go in the MIT packages: the hardware interfaces (`PaymentDriver`, `PrintTransport`), the simulated card
       driver, the system print transport and the ESC/POS encoder. They are protocols and logic.
     - Vendor SDK drivers (Stripe Terminal, SumUp, Epson, Star and the like) stay out. Paul decides them, and the
       front desk asks him; none are built meanwhile.
     - ADR-033's rule that hardware drivers stay splittable stands.
  3. **Customer display (Q3).**
     - The first transport is a second window on the same device, over BroadcastChannel (plan unit 37). It is proven
       in Playwright Chromium.
     - LAN pairing comes later, through each backend's own server-plugin signalling. It does not copy v2's
       WordPress/Pro WebRTC path.
  4. **The WooCommerce target (Q4).**
     - The Woo connector moves onto WCPOS 2.0's `wcpos/v2` endpoints: the payments ledger, `orders/{id}/close` and
       refunds. ADR-073's 1.10.x push transport is retired when that unit lands.
     - Any server change goes only into TallyUI's own fork of the plugin. Nothing goes to `wcpos/woocommerce-pos` or
       `woocommerce-pos-pro`.
     - Development uses TallyUI's own dev store. Nothing is installed, updated or written on dev-pro, dev-free or
       demo.wcpos.com, because they share the production database.
     - A real WCPOS bug found on the way is reported to the front desk in one line. It is not fixed here.
- **Consequences:**
  - Plan unit 34 (connectivity and the update latch) is unblocked.
  - Units 17, 29 and 38 build the interfaces, the simulated driver, the system transport and the ESC/POS encoder,
    and nothing vendor-specific.
  - Unit 37 is unblocked.
  - The Woo transport unit starts when the tallyui-woocommerce worker asks for it. The worker asked on 2026-11-10.
  - Door: one-way for Q4 (the order wire to Woo stores). Q1-Q3 are two-way.

## ADR-085 The customer display on a second device: WebRTC, signalled by each backend's plugin (amends ADR-084 d3)

- **Date:** 2026-11-11 · **Status:** Accepted in direction by the front desk on 2026-11-11 (one-way). The security floor and the
  pairing rules below were added at its ruling. · **Amends:** ADR-084 decision 3 · **Amended:** 2026-11-20, decision 5 (the till device key, #754)
  · **Relates to:** #684, `docs/v2-parity/PLAN.md` A10, A11, Q3 and units 36-37, ADR-084 decision 4 (the plugin fork)
- **Name:** this ADR does not say "LAN" in its title. The display page loads from the app's web origin, and STUN can
  find a route between two networks, so the display is not limited to the shop's network. "Second device" means
  the display is a different device from the till. The same-device display (units 36-37) stays as it is.
- **Context:**
  - **What ADR-084 d3 leaves open.** It says pairing comes "through each backend's own server-plugin signalling" and
    "does not copy v2's WordPress/Pro WebRTC path". It does not say:
    - whether that rules out WebRTC itself, or only v2's signalling and page;
    - who serves the display page;
    - how a display device, which has no cashier login, authenticates;
    - where the registry of paired displays lives;
    - which ICE servers the peers use.
  - **What exists.** Units 36 and 37 built the display protocol (the envelope and the snapshot) and the same-device
    BroadcastChannel transport. No connector, capability or type in core concerns a display.
  - **What changed in v2.** PLAN A11 records v2 with `iceServers: []`. That was true when the plan was read
    (`5ac185b0e`), but no longer: monorepo commit `51e7c4351` (2026-11-10, #3482) changed it.
    - **The reason given in the commit:** "With iceServers: [] the only candidates were mDNS .local host names, which
      fail when the Wi-Fi blocks multicast between clients (the display then shows 'can't reach the POS on this
      network')." Browsers hide a peer's local address behind an mDNS `.local` name, so on a shop network that does not
      pass multicast between clients, LAN-only ICE finds no route.
    - **The fix:** the POS offerer now defaults to two operators' public STUN servers
      (`services/customer-display/ice-servers.ts`, `DEFAULT_ICE_SERVERS`):
      `stun:stun.cloudflare.com:3478` and `stun:stun.l.google.com:19302`. Two operators mean one outage does not cost
      the candidate.
    - **The store can replace the list.** The store's display advertisement may carry `iceServers`, which replaces the
      default; `[]` is LAN-only. `parseIceServers` refuses a URL that is not `stun:`, `stuns:`, `turn:` or `turns:`, and
      a TURN entry without both username and credential, because `RTCPeerConnection` throws on either. A refused list
      falls back to the default.
    - **The snapshot fallback.** The same commit added a REST fallback for when no data channel opens. The display
      session posts `{ v: 1, seq, config, event }` snapshots through the signalling mailbox whenever its channel to
      that display is not open: after the first offer, and again after a drop, with a `seq` bump. Its rules
      (`display-session.ts`, `snapshot.ts`):
      - at most one POST per second, trailing edge, with one in flight;
      - the identical body re-sent every 20 s, because the server serves a snapshot for 60 s;
      - a body refused with 400 or 413 is not re-sent;
      - each message capped at 200 KiB, with the note truncated first;
      - displays the registry reports offline are skipped;
      - snapshots stop once the channel opens.

      An advertisement of `snapshot: 1` turns this on.
- **Decision:**
  1. **Transport: WebRTC for the sale data.**
     - The till offers and each display answers, over one ordered data channel per display. Units 36 and 37's
       envelope and snapshot are carried unchanged.
     - The server carries signalling only (offers, answers, ICE candidates), plus the snapshot fallback in 7.
     - d3's "does not copy v2's path" means v2's WordPress/Pro signalling routes and its WordPress-served page. It
       does not rule out WebRTC. PLAN A11 already names WebRTC.
  2. **Signalling: each backend's own server plugin.**
     - For Woo, that is TallyUI's fork of woocommerce-pos, never `wcpos/woocommerce-pos` or `-pro` (ADR-084 d4). For
       the other two, the medusapos and vendurepos plugins.
     - Core gets one optional, platform-neutral signalling seam on the connector (unit U2), and a display
       advertisement in `ServerCapabilities`. A connector without it has no second-device display, and the
       same-device display keeps working.
     - Each plugin implements the routes its own way, as its platform does: its auth, its storage, its route style.
       The seam fixes what core needs (mint a code, claim a code, confirm or decline a claim, collect the token, list
       displays, a signal mailbox, forget) and the
       security floor in 4 and 5. Every plugin must meet that floor; it may be stricter.
  3. **The display page comes from each app's own web build,** at `/customer-display`. The till shows that URL, as
     v2 shows its page URL. The plugin serves no UI. The plugin units find out what each plugin needs for the app's
     origin to call its signalling routes (CORS, for example).
  4. **Pairing and display auth: the security floor, fixed in the core seam (U2).** U2 states these as the seam's
     contract and ships a shared contract suite. Each plugin's connector runs that suite against its own routes in its
     U7.
     - **Who may mint.** Minting a code needs a logged-in cashier session that holds the named capability
       `customer_display.pair`. Each platform maps that capability onto its own roles. A request without it is refused,
       and no code is made.
     - **Codes.** A code is single use. The first claim that names it spends it, and no later claim can use it. A code
       expires 10 minutes after it is minted, or sooner. It is at least 6 digits from a cryptographic random source,
       and the till shows it with its expiry, as v2 does. Mints are limited per till device to at most 5 unspent codes
       at once. A refused claim does not say whether the code exists, has expired or was spent.
     - **The till confirms every claim.** A claim does not issue a token.
       - The claim records a pending pairing with the display's name. It returns a claim secret to the display: 128
         bits, stored only as a hash.
       - The till that minted the code shows "<name> wants to pair". The cashier who has just minted the code is
         standing at it and confirms or declines.
       - Only a confirm, made by a cashier session that holds `customer_display.pair` on that till device, issues the
         token. The display collects the token once, by presenting its claim secret.
       - A decline, or a claim not confirmed before the code expires, deletes the pending pairing. Nothing is issued.

       So a guessed code yields nothing without the cashier.
     - **Guessing is bounded before confirmation as well.** A wrong guess names no code, so it spends nothing, and two
       limits apply:
       - **Per source.** At most 10 failed claims a minute from one source. An IPv4 address is one source. An IPv6
         address counts by its /64 prefix, because one host can hold a whole /64.
       - **Store-wide.** At most 100 failed claims in a 10-minute window, across all sources. When the cap is reached,
         every claim is refused for the rest of that window. An attacker can trigger this pause on purpose, but it
         only delays pairing: it exposes nothing and blocks nothing else.
     - **Tokens.** A confirmed pairing issues a per-display token: 128 bits from a cryptographic random source. The
       display receives it once, when it collects it, and the server stores only its SHA-256 hash. The token is scoped
       to that one display: its signalling mailbox and its snapshot read. It gives no other access to the store.
     - **The snapshot read is gated by the same token.** A read without the display's token is refused, so a snapshot
       is never readable by display id alone.
     - **Forget** deletes the registry row and the token hash at once, so the token stops working on its next call. A
       forgotten display can pair again only with a new code.
  5. **The till device, the cashier and who owns a display.**
     - **The till device id** is the till's own id, generated once and kept in a local collection that is never
       replicated (CLAUDE.md), as the #682 scanner profiles are. The display token is kept the same way on the display
       device.
     - **Binding to the cashier's session.** The till sends its device id and key (below) on every signalling call it makes, and the
       server accepts a device id only on a request authenticated by a cashier session that holds
       `customer_display.pair`. At mint, the server records the device id and the cashier who minted the code. The
       confirmed display's registry row records the owning till device id and that cashier. When the cashier logs out,
       the till's signalling stops. The display stays paired, and the till picks it up again when a cashier with the
       capability logs in on the same device.
     - **One display belongs to one till.** A display whose pairing with a second till is confirmed moves to that
       till: at the confirm, the server deletes its old row and old token, then makes the new ones, in one step. The
       first till sees it gone at its next list. One till may own several displays (9).
     - **The till device key (amended 20 Nov 2026, TallyUI#754).** A till registers once under a cashier session
       with `customer_display.pair`; the server issues a 128-bit key, stores only its SHA-256 hash, and refuses every
       till call without the matching key (`device_refused`). A key is re-issued only after the device is pruned (30
       days idle, nothing owned) or reset by an admin (Front desk, 19 Nov 2026). The hash comparison is
       constant-time. The key is never logged or returned after issue, and an admin reset revokes the old key at
       once. An admin reset deletes the device record with every display, code and pending pairing it owns, so the
       id registers as new; a reset never returns an id to the keyless pre-migration state. The till keeps the key
       next to its device id, never replicated (`createTillDevice`); a key that fails to save is held only in memory,
       so after a restart that till is refused until an admin resets it.
       - **Adoption, a known limit.** A device id that owned rows before the key existed adopts them once: only
         inside `registerDevice`, under a cashier session with `customer_display.pair`, only for an id that existed
         before the migration, and logged with the cashier id. After that adoption, or after the first keyed
         registration, the id never adopts again. Until a pre-migration till registers, anyone holding a cashier
         session with the capability and that till's device id can adopt its displays first.
       - **The device id is not a credential anywhere.** The id that order data carries (`order.create`, register
         sessions) is not a credential, and the key is what proves a till. U8 gives the display service its own
         display id, separate from the order-data device id.
  6. **The registry lives on the server:** display id, name, owning till device id, the cashier who paired it, last
     seen and connected, as in v2. The till keeps no replicated copy.
     - **Pruning.** Unspent codes, and pending pairings that were never confirmed, are deleted when the code expires.
       A registry row whose display has not been seen for 30 days is deleted with its token hash, and that display
       must pair again.
  7. **ICE: what connects on an ordinary shop network,** following v2's finding above.
     - The default list is v2's two public STUN servers.
     - The STUN list is a store setting, sent in the display advertisement. `none` (an empty list) is allowed, for a
       store whose network passes multicast or that will not contact third-party hosts.
     - The list is validated as v2's `parseIceServers` does, and a refused list falls back to the default.
     - Privacy: STUN sees only the till's and the display's public addresses. No sale data passes through it.
  8. **The snapshot fallback is carried over** with v2's rules above, and is advertised the same way. While the peer
     link is down, the display still shows the sale.
     - **Retention.** The server keeps only the latest snapshot for each display, and for at most 60 s; then it deletes
       it. Forget deletes it at once.
     - **Clearing.** When the sale goes idle, the till sends an idle snapshot in place of the cart, so the customer's
       name and the cart leave the server at once, not after 60 s. On idle, and when its token is refused (it was
       forgotten), the display clears the customer name and the cart from its screen and memory. A forgotten display
       then shows the enter-code screen.
     - The cost: while the peer link is down, the sale snapshot passes through the store's server, bounded by the
       200 KiB cap and the 60 s lifetime.
  9. **Several displays per till.** The till fans each envelope out to every connected display it owns.
  10. **Web first.** The web till and the web display come first. A native till follows as its own unit, with an
      injected peer factory (v2's `peer.native.ts` pattern), and adds a native dependency.
  11. **When the till loses the server.** A data channel that is already open carries on, because sale data goes
      peer to peer. Pairing, list and forget wait for the server. A display whose channel drops reconnects only
      once the server is back, and the snapshot fallback stops until then.
  12. **WCPOS Pro displays are parked.** Driving WCPOS Pro's own WebRTC displays (its advertisement and its pairing
      mailbox) is out of scope (#684, rescoped 2026-11-11). The parity notice lists it as a known difference.
  13. **Naming.** The settings screen is `CustomerDisplaySettings`. The existing `DisplaySettings` (theme, scale and
      fonts) keeps its name.
- **Consequences:**
  - #684's units, in order. U1 comes after #683 and needs nothing from this ADR; the front desk cleared it to start
    on 2026-11-11. U2 and later start only after the parity list's remaining items and A1/B9 (#694, #695) are
    merged. Every unit's PR carries the tests in its row.

    | Unit | What it builds | Package | Door | Acceptance (tests in the unit's PR) |
    |---|---|---|---|---|
    | U1 | The live-sale publisher | pos | two-way | Unit tests against a recording display link. The cart gives `cart.updated`. Tender gives `payment.state` started. Each leg change gives approved, declined or complete, as v2's `derivePaymentEvent` does. The receipt gives complete, then idle after `afterCompleteMs`. An empty new sale gives idle. The same state twice is sent once. |
    | U2 | The signalling seam, the advertisement and the contract suite | core | two-way | The seam's types. A contract suite of the floor in 4–6, run against an in-memory reference server: mint without the capability refused; code reuse and expiry refused; a claim issues no token until the minting till's cashier confirms, a decline or expiry issues none, and a confirm without the capability or from another till is refused; 10 failed claims a minute per source refused, with two addresses in one IPv6 /64 counted as one source; the store-wide 100 failed claims per 10 minutes pauses every claim until the window ends; token and claim secret stored hashed; snapshot read without the token refused; Forget revokes the token; a confirmed pairing with a second till moves the display; expired codes and dead rows pruned. |
    | U3 | The WebRTC transport | pos | two-way | Unit tests with a fake `RTCPeerConnection` that refuses what Chromium refuses. A Playwright Chromium proof: two pages open a data channel through an in-memory relay and carry an envelope both ways. |
    | U4 | The till display service, with fan-out and the snapshot fallback | pos | two-way | Unit tests: fan-out to every owned display; each fallback rule in 8 (rate, 20 s re-send, no re-send after 400 or 413, the 200 KiB cap with the note cut first, offline displays skipped, stop on open); the idle snapshot that clears; offline behaviour in 11. |
    | U5 | `CustomerDisplaySettings` and the display's enter-code screen | components | two-way | Component tests: list, pair with the code and its expiry, the till's "wants to pair" prompt with confirm and decline, forget, each refusal shown; the display clears and shows enter-code when its token is refused. |
    | U6 | The two-device proof against the U2 reference server, in Playwright Chromium | e2e | two-way | Two browser contexts: pair, with the cashier confirming on the till, a sale shows on the display, Forget clears it. With the peer link blocked, the display still shows the sale through the snapshot fallback. |
    | U7 | Woo signalling: routes in TallyUI's fork, plus the connector | Woo connector | one-way | The U2 contract suite passes against the fork's routes on the local Woo dev store, plus the fork's own PHP tests. |
    | U8 | App wiring | tallyui-woocommerce | two-way | An e2e test on the tally-woo app against the local Woo store: a paired display shows a real sale. D8 moves to done only on this test. |

  - Medusa and Vendure each need their own U7, in their own lanes, and run the same contract suite. None is needed for
    the Woo display.
  - PLAN A11's `iceServers: []` line is superseded by decision 7.
  - Door: **one-way**, because it fixes a plugin contract and a device-auth model across three backends. The units
    are two-way except U7.

## ADR-086 order.create v8: a sale taxed on the customer's address

- **Date:** 2026-11-11 · **Status:** Proposed (front desk ruling on #722 step 2, 2026-11-11; one-way, merges on
  Paul's word) · **Amends:** ADR-076 decision 4 ("A POS sale is taxed at the store's base location") · **Amended:**
  2026-11-19 (decision 2, front desk ruling Q7.1) · **Relates to:** ADR-038 (commands), ADR-083 (how version 7 was
  added), ADR-070 (strict payloads and field kinds)
- **Context:**
  - A WooCommerce store can tax on the customer's billing or shipping address (`tax_based_on`). The till has the
    pieces (#722 step 1: `taxBasedOn`, `baseTaxAddress`; `saleTaxContexts` re-matches the rate table per customer)
    but taxed every sale on the base, because no `order.create` version told the server which address was used, so
    the server would tax the order on its base and total it differently.
  - WCPOS already reads the order's `_woocommerce_pos_tax_based_on` meta in `woocommerce_order_get_tax_location`
    (POS orders only): `billing` taxes on the order's billing address, `shipping` on its shipping address with no
    fallback, anything else on the base (Pro with `_pos_store`: that store's tax address). `push/orders` passes
    `meta_data`, `billing` and `shipping` through to wc/v3, whose create runs `calculate_totals()` after the meta and
    `created_via` are on the order. Source reading by the tallyui-woocommerce lane
    (`~/agent/handoff/tally-woo-721-722-evidence.md` §3 and addenda); no server change is needed. Not proven live:
    the dev store runs with `calc_taxes: no`.
- **Decision:**
  1. **Version 8 is version 7 plus `payload.taxAddress` (`'billing' | 'shipping'`) and `payload.customer.billing` /
     `customer.shipping`** (`OrderAddress`, exported by `@tallyui/core`: ten optional strings of at most 255 UTF-16
     units, no email). A v8 payload always has `taxAddress`, and that address has a non-empty `country`.
  2. **Sent only for a sale taxed on the customer's address.** A sale taxed on the base goes out byte for byte as
     before (the v1–v7 golden fixtures are unchanged). A v8 sale with a note carries it.
     **Amended 2026-11-19 (front desk ruling, Q7.1):** a sale with a non-empty billing or shipping address and no
     taxAddress goes out at order.create 11 (10 plus those addresses, informational) when the store's cap is 11 or more
     and the sale meets 10's own requirements; otherwise the addresses are dropped silently and the sale goes exactly
     as before. Versions 8, 9 and 10 are unchanged ("a live version's meaning never changes"). finalizeOrder stores the
     customer's non-empty addresses on every order. Contract: docs/contract/order-create-v11.md. The ruling, verbatim:
     "Q7.1 wording, desk reading to use in the ADR: (3), narrowed. A sale that carries a non-empty billing or shipping
     address and no taxAddress goes out at 9 when the store's cap is 9 or more, with the addresses as informational
     fields; a sale with no address keeps the version it has today, byte-identical (test it). Below cap 9 the
     addresses are dropped silently, never an UnsupportedOrderVersionError, and version and bytes are as today (the
     v8-only backend test, plus a cap-4 one). v8 and the taxAddress path unchanged. Reason: v2 writes billing and
     shipping on every order, and under (2) the editor is cosmetic on a plain sale. Storage per your point 5.
     Must-be-right terms stand: Opus re-derive, new golden fixtures for the lifted case, READY to the desk before
     merge; connector lanes map the fields after." and then "11. Good catch: a live version's meaning never changes.
     Reading (3) stands under version 11 (10 plus untaxed addresses): lifted only when the cap is 11 or more and the
     sale meets 10's own requirements (figures, coupons carrying lines); otherwise addresses dropped silently and the
     sale goes exactly as today. v8, v9, v10 byte-identical, with a test at each cap (4, 8, 9, 10).
     ORDER_CREATE_MAX_VERSION to 11, contract doc order-create-v11.md. Must-be-right terms unchanged."
  3. **Never downgraded.** Below 8 a server taxes on the base, so a `taxAddress` order capped below 8 throws
     `UnsupportedOrderVersionError(8, cap)` and the outbox sends it at 8, as coupons (ADR-077) are never dropped.
  4. **The till re-taxes by address only when the server takes 8.** `saleTaxContexts(settings, { orderCreateVersion })`
     re-matches per customer only with `taxRateTable`, `baseTaxAddress` and a version of at least 8
     (`TAX_ADDRESS_ORDER_CREATE_VERSION`); otherwise every customer gets the store's context, the option absent
     included.
  5. **The sale's rates and its customer always agree.** Once a sale's rates are fixed (tender, receipt, money
     captured or in motion), `setCustomer` refuses a customer whose address would move them
     (`CUSTOMER_RETAX_REFUSED`) and keeps the customer. This replaces v2's "re-tax when the cart is back" for that
     case: a customer whose rates differ can no longer ride a sale taxed for someone else, which the server would
     total differently. `finalizeOrder` stores `taxAddress` and the frozen addresses from the location the sale was
     taxed with, never from a fresh lookup.
  6. **Server checks.** `precheckCommand` refuses `taxAddress` or a customer address below 8, and a version-8 payload
     without `taxAddress`; `payloadShapeErrors` checks the enum, the address keys and the taxed address's country;
     `payloadBoundErrors` bounds each address string. Field kinds: `taxAddress` amount-bearing, the addresses
     informational (`docs/contract/field-kinds.md`).
  7. **`pos_orders` goes to schema version 12**: `taxAddress`, the customer's `billing` and `shipping`, and
     `sentVersion` / `downgradedFrom` up to 8. The migration is the identity, through `addPosOrderCollection`.
     `ORDER_CREATE_MAX_VERSION` is 8. pos_orders 17 lets sentVersion and downgradedFrom be 11.
  8. **WooCommerce.** The connector advertises 8 wherever it advertised 7 (`order_create_v5` and the coupons gate),
     fills `taxRateTable` with the whole fetched table when it has a base address, and sends a v8 sale's
     `taxAddress` as `_woocommerce_pos_tax_based_on` meta with the full wc/v3 `billing` (with the email) and
     `shipping`. It never sends `base` as the meta value, nor `created_via` (the server stamps it).
- **Consequences:**
  - One-way. Downgrade, measured (`packages/integration-tests/src/pos-orders-open-sqlite.test.ts`): a schema-11 build
    opening a schema-12 store throws nothing and sees an **empty** `pos_orders`; the schema-12 build reopening it
    finds every row unchanged. An older build therefore cannot see, resend or report unsent orders while it runs.
    An older server that does not list 8 never gets a `taxAddress` sale, because the till taxes on the base unless
    the capability says 8.
  - Medusa and Vendure keep their version lists; each maps a tax address its own way when it needs one.
  - An app turns this on by passing `saleTaxContexts(settings, { orderCreateVersion: capabilities.orderCreate })` to
    `useSale`'s `taxContextFor`; no app in this repo does yet.
  - The parity proof is a model of the server built from the evidence file
    (`woo-tax-address-parity.test.ts`); a live proof needs a store with `calc_taxes: yes`.
- **Evidence:** `packages/pos/src/pos-order/command-v8.test.ts` (golden `__fixtures__/order-create-v8.json`),
  `packages/core/src/server/order-create-v8.test.ts`, `packages/pos/src/sale/use-sale-tax-location.test.tsx`,
  `packages/pos/src/tax/sale-tax-contexts.test.ts`, `packages/pos/src/pos-order/migration.test.ts`,
  `packages/integration-tests/src/pos-orders-open-sqlite.test.ts`,
  `packages/integration-tests/src/woo-tax-address-parity.test.ts`;
  for the 2026-11-19 amendment, `packages/pos/src/pos-order/command-v11.test.ts` (golden
  `__fixtures__/order-create-v11.json`), `packages/core/src/server/order-create-v11.test.ts`,
  `packages/pos/src/pos-order/finalize.test.ts`, `packages/pos/src/outbox/order-outbox-downgrade-bound.test.ts`.

## ADR-087 Appearance: themes, icon sets and font sets (deferred)

- **Date:** 2026-11-12 · **Status:** Deferred (front desk ruling on Tally Woo rows A12/D5, 2026-11-12) · **Relates
  to:** ADR-084 (v2 parity)
- **Context:**
  - WCPOS v2's Appearance settings offer a theme (light, dark, ocean, sunset, monochrome, paper, warm, bold, market;
    monorepo `apps/main/global.css:341-1353`, `packages/components/src/lib/themes.ts:56+`), a font set (auto, system,
    instrument, grotesk, fraunces, manrope; `themes.ts:6-31`) and an icon set (auto, tabler, hugeicons, phosphor;
    `packages/components/src/icon/sets.ts:7-11`, where auto follows the theme through `THEME_ICON_SET`,
    `themes.ts:163`).
  - TallyUI already has v2's scale (`auto | compact | regular | spacious`: `packages/theme/src/scale.ts`,
    `ScaleProvider`, the Display settings row), and light and dark token sets in `packages/theme/src/tokens.css`.
- **Decision:**
  1. None of this is built in the current gap round. Rows A12 and D5 count as "deferred: ADR", not open gaps.
  2. This ADR is written in full after the functional rows (selling, payments, refunds, reports) reach parity.
  3. Its order is fixed now: theme tokens first (the nine v2 themes as token sets over the existing scale system),
     the icon-set abstraction second, font sets last (they carry a loading cost).
  4. From now on no component hard-codes an icon library import, so the later abstraction stays cheap. Icons go
     through `packages/components/src/ui/icon` (`createSvgIcon`).
- **Today's icon imports (2026-11-12):** no package under `packages/` imports an icon library; every component icon is
  an inline path through `createSvgIcon` (`packages/components/src/ui/icon/*`, `register/register-side-sheet.tsx`).
  The one library import is `lucide-react` in the docs site (`apps/web/package.json`), which is not a POS surface
  and is outside this rule.
- **Consequences:** apps keep the light and dark tokens until the ADR lands; a consumer that wants a v2 theme sooner
  overrides the tokens in its own CSS.

## ADR-088 order.create v9: each store-priced coupon's per-line amounts

- **Date:** 2026-11-12 · **Status:** Accepted (front desk ruling on #786 / #790, 2026-11-12; one-way, merged in
  #791 on the desk's call for pre-beta TallyUI: v9 is dormant until a server advertises 9) · **Contract:**
  `docs/contract/order-create-v9.md` · **Relates to:** ADR-086 (how version 8 was
  added), ADR-077 (coupons), ADR-070 (strict payloads and field kinds)
- **Context:**
  - A store-priced coupon (#709, Medusa and Vendure) arrives priced per line, but order.create 6–8 carried only its
    total, so a server that stores line-level adjustments had to split it again and could split it differently
    from the till (#786).
  - WooCommerce replay coupons are recomputed by Woo from `coupons[].code` and need no split.
- **Decision:**
  1. **Version 9 is version 8 with `coupons[].lines`** (`{ clientLineId, discountMinor, discountTaxMinor }`), in
     the contract's figures; `taxAddress` becomes optional at 9 and follows the sale.
  2. **Sent only when every coupon is store-priced and the server advertises 9.** Below 9 no coupon carries
     `lines`, and the bytes are exactly today's (the v3/v6/v7/v8 golden fixtures are unchanged). A sale with any
     WooCommerce replay coupon never goes at 9.
  3. **Downgraded freely.** The per-line amounts are an addition that a v8 server never needed, so an
     `unsupported_version` answer resends at the version 3.20.1 picks, and the stored `lines` are kept.
  4. **The till stores the split.** `finalizeOrder` keeps the builder's `lines`, mapped to the stored line ids;
     `pos_orders` goes to schema version 13 (coupon `lines`, `sentVersion` / `downgradedFrom` up to 9). The
     migration is the identity, through `addPosOrderCollection`. `ORDER_CREATE_MAX_VERSION` is 9.
  5. **A coupon is taken off once** (contract): a server writes the per-line amounts or recomputes from the codes,
     never both, and always from a pre-coupon amount.
- **Consequences:**
  - One-way. Downgrade, measured (`packages/integration-tests/src/pos-orders-open-sqlite.test.ts`): a schema-12 build
    opening a schema-13 store throws nothing and sees an **empty** `pos_orders`; the schema-13 build reopening it
    finds every row unchanged, as for 11→12.
  - While a schema-12 build runs on a schema-13 store, the sales queued there are invisible and unsent; nothing is
    lost, and they send on re-upgrade.
  - WooCommerce keeps advertising 8. Medusa and Vendure advertise 9 when their plugins store the amounts.
- **Evidence:** `packages/pos/src/pos-order/command-v9.test.ts` (golden `__fixtures__/order-create-v9.json`),
  `packages/core/src/server/order-create-v9.test.ts`, `packages/pos/src/order/store-priced-coupon-lines.test.ts`,
  `packages/pos/src/pos-order/migration.test.ts`, `packages/integration-tests/src/pos-orders-open-sqlite.test.ts`.

## ADR-089 Extension API v1 (experimental)

- **Date:** 2026-11-16 · **Status:** Accepted, experimental (front desk ruling on the extensibility proposal,
  2026-11-16: GO on the first slice; the desk reviews this ADR and the public types before merge) · **Package:**
  `packages/extensions` (`@tallyui/extensions`, private, 0.x) · **Relates to:** ADR-009 (stateless components),
  ADR-064 (components import pos only as types), ADR-077 (discount codes as a strategy), ADR-087 (themes deferred)
- **Context:**
  - Every consumer app extends the POS by props and by spreading the `useSale()` result: medusapos fills Cart
    `afterSubtotal` with its own `CouponField` and wraps `startTender` in `useGatedSale`; vendurepos and the Woo app
    override `startTender` and `cancelTender` the same way. Nothing isolates a failing addition, and nothing names
    the places an addition may go.
  - The design and the measured demand are in the proposal (`~/agent/research/tallyui-extensibility/PROPOSAL.md`,
    §1-4 and §8), modelled on roadmap#120's three tiers and WCPOS v2's slot registry and action pipeline.
- **Decision:**
  1. **Three tiers, one manifest.** Tier A: an in-app module with React blocks and hooks (this slice). Tier B:
     declared data (fields, settings) rendered by the host. Tier C: sandboxed mini-apps. All three are described by
     the same manifest; only tier A exists in v1.
  2. **A new package, `@tallyui/extensions`,** owns the contract, so its version is the contract's version. It
     imports no other `@tallyui/*` package at runtime; pos's sale reaches it structurally (`SaleLike`), and
     `packages/components` is untouched: a host fills a component's existing slot prop with `<ExtensionTarget>`.
  3. **Targets are a closed vocabulary.** A target id (v1: `pos.cart.after-subtotal`) is added only in a release of
     this package, together with its sources and block props. An unknown id refuses the whole manifest.
  4. **Read views and capabilities.** A block never holds the sale object: it gets read-only `{ value, subscribe }`
     views and an `api` holding only the capabilities it declared and the app granted (v1: `sale.read`,
     `sale.coupons`). The `sale` view carries only what the known consumers read (stage, currency, coupons, the two
     coupon-pricing flags); a field is added when a consumer needs it, not before.
  5. **The manifest's static part is data.** Everything except the lazy `load()` functions survives
     `JSON.stringify`, so a catalogue can describe an extension that has not been loaded, and an extension whose
     targets never mount costs nothing.
  6. **Instance-scoped host, all or nothing.** `createExtensionHost({ extensions, grant })` validates each manifest
     and either accepts it whole or refuses it with a reason (`ExtensionRefusal`); nothing is half-loaded. There is
     no global registry and importing the package registers nothing, so two hosts (tests, two apps) never interfere.
  7. **Isolation is part of the contract.** Each entry renders inside its own error boundary: a block that throws,
     or whose `load()` rejects, renders nothing and is logged with its extension id; its siblings and the cart are
     unaffected. Entries render by `order` (default 100), then extension id.
  8. **Money math is a strategy, not a hook.** Prices, tax, totals and rounding stay with single-owner strategies
     (`SaleDiscountCodes`, `currentPrice`, `taxContextFor` on `useSale`), because totals must agree with the
     server's `order.create` and work offline. Hooks (the action pipeline, slice spec 2) may observe, rewrite an
     action's payload or refuse it; they never filter a total.
  9. **Version window.** `EXTENSION_API_VERSION` is 1. Before 1.0 of the package the host accepts exactly the current
     version and the contract may change in any commit; the "current and previous version" window begins at 1.0,
     which the front desk calls once two apps consume the package. `engines` (a TallyUI version range) is left out
     until then: a private, unversioned package has no release to check against.
  10. **Not published.** The package is `private` and in the changesets `ignore` list, so it is never versioned with
      the fixed `@tallyui/*` group, tagged or published; it is merged to main only.
  11. **The action pipeline (added 2026-11-16, slice spec 2).** Events are a closed vocabulary like targets (v1:
      `checkout.tender.start`, payload `{ method }`). A manifest's `hooks` names, per event, a lazy handler and a tier;
      `host.dispatch(event, payload, sources)` resolves to the refusal to show or `null`, and never rejects. The
      semantics are WCPOS v2's dispatcher, cut to what a gate needs:
      - **Two tiers, guards first.** The `guard` tier fails closed: the first refusal is the answer, a failing guard
        refuses with `GUARD_FAILED`, and either ends the dispatch, so extension hooks observe only a tender start
        that goes ahead and their time never delays a guard. The `extension` tier fails open: a throw, a rejected
        load, a timeout or a malformed verdict skips the hook, and its `{ refuse }` is ignored and logged, so an
        add-on can never stop a sale. (The first cut ran extensions first; no WCPOS v2 reason backed that order, and
        the front desk's review of #813 reversed it.)
      - **One budget per tier per dispatch** (`ACTION_BUDGET_MS`, 1500 ms for tender start), shared by the tier's
        hooks and counting each hook's first `load()`. A resolved module is cached; a rejected load is retried on
        the next dispatch.
      - **Three strikes.** Each failure of a hook that ran is a strike. A hook starved because its tier's budget was
        already spent takes no strike (that dispatch it is skipped, or a guard refuses with `GUARD_FAILED`), so a
        slow neighbour cannot switch it off. On the third (`ACTION_HOOK_STRIKES`) the hook is switched off
        for the host's life. A switched-off extension hook leaves the chain, but a switched-off guard keeps
        refusing: a register-open check that stopped running must not silently let tenders through.
      - **Views by grant.** A hook's frozen `ctx.view` holds `sale` and `register` (`RegisterView { open }`, the new
        `register.read` capability) only when granted, as for blocks (D4).
      - **Deferred:** the Koa-style `next`, payload rewriting and after-work arrive with the first event whose payload
        a hook may rewrite; per-hook order and required guards arrive with a second guard consumer. Until then a
        handler returns a verdict and nothing else, which keeps D8's line (observe or refuse) trivially true.
      - **`useSale` stays independent.** `@tallyui/pos` is published and cannot depend on this private package, so
        it takes a structural `tenderGate` (slice spec 2b) that an app wires to `host.dispatch`.
- **Out of v1:** other targets and events, providers through the manifest, the settings page and safe mode, custom
  fields (an `order.create` meta block gets its own ADR, phase 3), theming (ADR-087), tier C, a development-mode
  failure chip and the unmounted-target warning.
- **Consequences:** an app opts in by creating a host and placing `<ExtensionTarget>` in its slots; an app that
  creates none behaves exactly as before. The slice's exit test is medusapos's `CouponField` and `useGatedSale`
  rewritten as one extension with no other TallyUI change.
- **Evidence:** `packages/extensions/src/host.test.ts`, `react.test.tsx`, `sale-source.test.tsx`, `pipeline.test.ts`.

## ADR-090 Reopen a store order to edit it: `order.reopen` v1 and `order.update` v1 (parity D7)

- **Date:** 2026-11-17 · **Status:** Accepted with conditions (front desk ruling on the D7 reopen draft, 2026-11-16:
  departures 1 to 4 are architecture, the desk's call; conditions Q1, the spike's store and the paid-above-total
  section are written in below; spike result and condition 4 added 2026-11-17, phases c to e wait for the desk)
  · **Amends:** ADR-081 decision 5 ("M6 drops reopen-to-edit … no core support")
  · **Relates to:** ADR-038 (the command contract), ADR-070 (strict payloads), ADR-073 (the WooCommerce order
  transport), ADR-080 (`order.refund` v1, whose pattern this follows), WCPOS v2's reopen (the reference for features
  and taste)
- **Context (v2 facts; M = wcpos monorepo origin/main, W = woocommerce-pos origin/main 18c41490):**
  - **Reopen is a status change, and every payment still counts**
    (W `docs/adr/0040-server-derives-paid-no-money-epoch.md:11-12,85-89`). It is refused only while money is in
    motion, i.e. a provider leg is `pending` or `authorized`, a gateway attempt is unresolved, or a refund allocation
    is pending: HTTP 422 `wcpos_money_in_motion`,
    `data: { payment_id, attempt_id }` (W `Order_Writer.php:765-801`, `Sale_State.php:147-165`).
  - **The write** is `POST wcpos/v2/push/orders` with
    `{ mutationId, operation: 'update', collection: 'orders', recordId, baseRevision, payload }`, `Idempotency-Key`
    and `If-Match` (M `sync-core/src/recordPushAdapter.ts:205-237`). The payload is `status: 'pos-open'` plus identity
    meta (M `pos-carrier/carrier.ts:46-59,159-188`). It carries no lines and no totals.
  - **The server decides which statuses reopen.** It reopens a locked order (not editable, or completion stands) to
    `pos-open`. Its other refusals are `wcpos_status_not_pushable`, `wcpos_currency_locked` and `reopen_required`
    (W `Sale_State.php:23,108-124`).
  - **After a reopen** the order is the cart. Completion is `POST wcpos/v2/orders/{id}/close`, and the server derives
    paid (ADR 0040 rule 1). The balance is total − paid + refunded (W `Ledger.php:503`, `signed_balance`). A
    gateway-paid order's tender is adopted as a captured row (W `Order_Writer.php:453,708-713`).
  - v2 writes `pos-open` locally first and rolls it back on a refusal
    (M `packages/core/src/screens/main/orders/commands/use-order-record.ts:23-48`, undo at `:54-93`).
  - TallyUI's store orders are online reads (ADR-081). The order outbox only creates. `reopenRefusedOrder` (ADR-077
    d4b) is unrelated: it turns a refused local sale back into a parked cart.
- **Departures from v2 (accepted by the desk as architecture):**
  1. **Capability-gated.** `ServerCapabilities.orderReopen?: number`; absent or 0 hides the action. WCPOS 1.10.x has
     neither the reopen money gate nor `orders/{id}/close`; both first ship in WCPOS v2.0.0 (W 27218c53, tag
     v2.0.0-beta.1).
  2. **Online only, nothing optimistic.** The till sends, waits for the store's verdict, and only then builds the cart.
     Offline the action is disabled. Online the cashier sees what v2 shows, since v2 also waits before opening the cart.
  3. **Edits reach the store once, at checkout** (`order.update` on the order outbox), not edit by edit. Until then the
     store shows the order at `pos-open` with its old lines. An abandoned reopen leaves it at `pos-open`, as in v2.
  4. **Scope cut:** no invoice "Send again" trigger; Re-open is offered from the order detail only.

  Everything else keeps v2's semantics: the server decides which statuses reopen, every payment still counts, the
  only money refusal is a payment in motion, at most one reopen per order is in flight, degraded storage blocks the
  reopen, and the till never writes a paid status.
- **Decision:**
  1. **`order.reopen` v1, an online command on ADR-080's pattern.** It rides `POST /tally/v1/commands` in the shared
     envelope (`OrderReopenEnvelope`) as a one-command batch; neither outbox ever carries it. The command `id` is the
     idempotency key: when the answer is unknown the till resends the same envelope; after a rejection a new attempt
     has a new id.
     - **Capability:** `/tally/v1/info` lists `"order.reopen": [1]` under `contracts`; `ServerCapabilities` gains
       `orderReopen?: number`. The till's own is `SUPPORTED_ORDER_REOPEN_VERSIONS = [1]`. `precheckCommand`'s
       `supported` gains an optional `orderReopen`; without it the answer is `unsupported_version`
       (`data: { orderReopen: 0 }`).
     - **Payload v1** (strict, ADR-070; `reopenPayloadErrors`): `orderId` (the platform's order id), `clientOrderId?`
       (the till's id for the sale, when it has one), `baseRevision?` (the store's revision as last read, for platforms
       that check it), `cashierRef` and `registerId` (the identity the store records), `storeId?`, each a non-empty
       string of at most 64 characters with no NUL (`baseRevision` at most 128: a Woo `_rxdb_revision` is
       `sha256:` plus 64 hex, 71 characters, and the revision is an opaque token, never stripped; desk Q3,
       2026-11-17), and `createdAt` (a valid date). No lines and no totals. The `order.update` payload and the
       till's rebuild use the same 128 bound for `baseRevision`; ids stay at 64.
     - **Applied result:** `reopen: { orderId, status, revision? }`. The till then reads the order with the
       connector's `getOrder` and builds the cart from that read, never from the list it opened the detail from. A
       `duplicate` (already open with this identity) counts as applied.
     - **Refusals (`OrderReopenRejectionCode`):**
       - `payment_in_motion`, `data: { paymentId?, attemptId? }`. The store's message stays `error.message`, and the
         app shows it first, as v2 does.
       - `order_state`, `data: { state, storeCode? }`: the store will not reopen this status or currency.
       - `revision_conflict`: `baseRevision` is stale; the app re-reads and asks again.
       - `forbidden`: the credentials may not reopen.

       The shared codes (`invalid_payload`, `unsupported_version`, `platform_error`, `internal_error`) still apply.
  2. **When Re-open is offered:** `orderReopen >= 1`, the till is online, storage is not degraded (v2 #163 R5), and no
     reopen of that order is in flight (a module-level in-flight set in `@tallyui/pos`, as in v2). No status filter on
     the client: the store decides. Storefront orders included (desk, Q2: as v2).
  3. **The reopened sale.** Lines keep the order's own unit prices and quantities, not re-priced from the catalogue.
     Every payment already on the order enters as a captured leg that counts toward paid and cannot be removed or
     voided at the till. The sale carries `storeOrderId` and `baseRevision`. Tax is the store's: the till shows the
     store's totals and re-quotes after edits, as it does today (desk, Q3: as recommended); ADR-073's
     `unsupported_tax_mode` still applies.
  4. **`order.update` v1, the outbox command for a reopened sale's checkout.** A `pos_orders` row with `storeOrderId`
     goes out as `order.update`, never `order.create`. Its payload is the `order.create` payload at the till's version
     plus `orderId` and `baseRevision`; `lines`, `fees`, `shipping` and `payments` are the whole new state (absent
     `fees` or `shipping` means the sale has none, so the store's are removed), and payments already on the
     order carry their store `paymentId` and are not re-taken. The body names the `order.create` version it follows
     in `createVersion` and is checked by that version's rules. Kept lines, fees and shipping carry the store's
     `storeLineId`, one id space unique across the three (WooCommerce order items; v2 removes fees and shipping by
     id, spike Q7); an item without one is new. Its result has `order.create`'s `serverRefs`. New
     refusals: `payment_in_motion`; `reopen_required` (the store order is no longer open: the sale goes to Needs
     attention and the cashier may reopen again); `revision_conflict`. Capability `orderUpdate`: a store that lists
     `order.reopen` lists `order.update`. Its core types land with phase c, because the spike (phase b) settles the
     line and payment shapes.
  5. **`pos_orders` gains `storeOrderId?` and `baseRevision?`** in phase c: a schema bump, one-way (ADR-069).
     Version 15 (W4-0, desk Q3 and Q4, 2026-11-17) is an identity migration: `baseRevision` goes to at most 128
     characters, and an optional `refundDueMinor` (an integer of at least 0) is added for a reopened sale that ends
     overpaid. Finalize writes it; readers use the stored value.
  6. **WooCommerce mapping** (WCPOS >= 2.0.0; `orderReopen` is advertised only from that plugin version):
     - `order.reopen` is a `wcpos/v2/push/orders` `operation: 'update'` with `recordId` = the order's
       `_woocommerce_pos_uuid`, `baseRevision`, `If-Match`, and `Idempotency-Key` = the command id. The payload is
       `status: 'pos-open'`, `_pos_user` and `_pos_store` only. **`_wcpos_register` and `_wcpos_till` are never
       written** (desk, Q1): they feed WCPOS register and closure reports, and TallyUI on Woo has no register sync
       (ADR-073). If the store refuses an update without them, the spike reports the refusal to the desk; no value is
       invented.
     - `order.update` is the same endpoint's update with the new lines and only this session's payments, then
       `POST wcpos/v2/orders/{id}/close`. The till never writes `completed` or `set_paid`; the server derives paid.
     - The `line_items` diff (existing ids, removed lines) and how a split payment is recorded on an update are proved
       by a spike before the transport is written. **The spike runs on a local wp-env or Docker store with WCPOS 2.0.3
       only, never dev-free, dev-pro or demo** (they share the production MariaDB).
  7. **Medusa and Vendure:** not decided here. Their capability stays absent, so the action stays hidden.
- **The phase b spike** (2026-11-17, local wp-env only: WooCommerce 10.4.3 with woocommerce-pos v2.0.3;
  report and captures in `~/agent/research/tallyui-shared/spikes/2026-11-17-d7b-woo-reopen/REPORT.md`).
  - **`order.reopen` v1 holds unchanged.** Every store answer maps to an existing v1 code. No core change is needed
    before a release.
  - **Q1 stands: no refusal to report.** A reopen with only `status`, `_pos_user` and `_pos_store` is accepted (200).
    `_wcpos_register` and `_wcpos_till` are left as the order has them.
  - **No status is refused.** Completed, processing, on-hold, pending, cancelled, refunded and storefront orders all
    reopen.
  - **What the Woo transport adds (phase d):**
    - **`recordId`.** It is the order's `_woocommerce_pos_uuid`. The `wcpos/v2/orders?include=<id>` read stamps one
      on a storefront order. The till carries the uuid and the revision from the detail read it built the cart from.
      Reading again just before the push would replace `baseRevision` and defeat the conflict check, so that read
      happens only when the uuid is missing.
    - **`baseRevision`.** It is mandatory on Woo (428 without it). The connector's precheck refuses a reopen without
      one as `invalid_payload`. The applied `revision` is the ack's `currentRevision`. A 409 conflict carries
      `currentRevision` and the document.
    - **`cashierRef`.** It goes to `_pos_user`, which the store honours only when it equals the credential's own WP
      user and otherwise silently ignores. The connector's precheck therefore refuses (`invalid_payload`) a
      `cashierRef` that is not the credential's user id, so nothing is dropped silently.
    - **`registerId` and `storeId`.** `registerId` is never written. `_pos_store` comes from `storeId` and is omitted
      when absent, as in v2.
  - **Refusal mapping.**

    | Tally code | Woo answer |
    |---|---|
    | `payment_in_motion` | 422 `wcpos_money_in_motion` (`data.payment_id` or `attempt_id`); on close, 409 `wcpos_payment_in_flight` |
    | `revision_conflict` | 409 `woo_rxdb_sync_conflict`; money commands say 409 `wcpos_revision_stale` |
    | `order_state` | 404 `woo_rxdb_sync_record_not_found` (`state: 'not_found'`); 422 `wcpos_status_not_pushable` |
    | `forbidden` | 403 `woocommerce_pos_rest_forbidden` |
    | `unsupported_version` | 426 `wcpos_update_required` |
    | `internal_error` (a till bug, never shown as a store refusal) | 422 `woo_rxdb_sync_bad_mutation_id`; 422 `woo_rxdb_sync_header_body_mismatch`; 428 |

  - **What `order.update` v1 adds in phase c (to decision 4):**
    - **Store line identity.** Each line of a reopened sale carries the store's line id (`storeLineId?`). Woo's
      `line_items` replaces the whole set: a kept line is sent by id, a removed line as `product_id: null`, and a new
      line without an id. A kept line sent without its id would be a new line, and the old one removed. This is read
      from the code, not run.
    - **Version floor, base revision and pairing (W4a).** An update builds at `max(5, content)` order.create version,
      capped at the store's cap, and is refused (`UnsupportedOrderVersionError(5, cap)`) only when that cap is below 5
      (desk Q1, 2026-11-17); with no fees it is the version-4 payload except the number. The till never builds an
      update without `baseRevision` or without figures. Store ids pair with items by client id, never by position
      (gate 8).
    - **An update the till cannot build (W4b).** The outbox does not send a reopened sale whose `order.update` it cannot build: no base revision, no figures, or a store whose `order.create` maximum is below the version the update needs (at least 5). The row stays pending, so it counts as unsent at register close. It carries `error.code` `update_unsendable` and shows in Needs attention: "The store can't accept this change yet. Ask the owner to update the POS plugin, then press Retry." The rest of the batch still goes. Later rows of the same store order wait behind it. Nothing retries it automatically; Retry (`requeue`) clears the mark and tries again. `requeue` no longer resends a reopened sale refused with `reopen_required` or `revision_conflict`: the cashier reopens the order again, a fresh read, and Needs attention says so with no Retry: "This order was changed in the online store after it was reopened here, so your change wasn't sent. Reopen the order and make the change again." (W4c). This follows the desk's Q2 ruling of 2026-11-17.
    - **The way out of a held update (desk ruling, 2026-11-17).** A reopen needs a store that offers `order.reopen`, so the row is reached only when the store later drops below `order.create` 5 (a plugin rolled back). The way out is the store: the owner brings the POS plugin back up, then the cashier presses Retry. Until then the row stays in Needs attention and counts as unsent at every close; if the store can't take it, the owner settles the order in the store by hand. A cashier action "Settled in the store" (`pos_orders` v16 `settledManuallyAt`: hides the row, releases the held commands, keeps the new legs in takings) was considered and is held until a real case appears.
    - **Explicit line money.** Every changed line carries its own `subtotal` and `total` (ex tax): the order's unit
      price × the new quantity. wc/v3 does not reprice a quantity change (the spike's 3 × 4.00 billed 8.00).
    - **Write order:**
      1. one push with the lines;
      2. one `orders/{id}/payments` record per new payment, chaining `revision`;
      3. `orders/{id}/close`.

      A record that settles the balance completes the sale by itself, and close then confirms idempotently.
    - **Payments already on the order are never sent.** Resending one is 422 `wcpos_command_conflict`.
    - **`reopen_required`** is 422 `reopen_required` (`data.order_status`).
    - **Refund-due is shown, never as Change (W4e).**
      - The receipt shows a "Refund due" row, live and on reprint, and the orders list shows a "Refund due" line, when a reopened sale's new total is below what the store already holds.
      - Readers use the stored `refundDueMinor`. `refundDueOf` computes `sum(payments) − total` only for a row without it.
      - On the live receipt, the figure is the locked legs beyond the new total, and it is taken out of `changeDueMinor`. So every reader of the receipt data (template, ESC/POS, customer display) stops showing it as change.
      - Their own refund-due rows, and the tender pane, are a separate PR that gates phase e wiring (desk Q4, 2026-11-17).
    - **Pay-back on a cheaper reopened sale (Front desk, 2026-12-23, #3215 item 1).** A `coupon_invalid` or
      `total_mismatch` sale whose new total is below what was paid finishes under the rules of the next entry (order of
      pay-back, sessions, the stored sale, the register), with these differences.
      - **No line comes off.** A reopen without the coupon re-works the sale's cash rounding for the lower total. For
        that it needs `deps.paymentMethods`; when it can't re-work it, `complete()` refuses `REOPEN_ROUNDING_CHANGED`.
      - **When no payment can take it back**, `complete()` and the tender pane refuse in one sentence with the amount
        and the way out: cancel the reader payment (`overpaidOnReader`), or discard the sale
        (`overpaidNotRefundable`; `overpaidCaptured` once a cancel answered that the reader payment is already taken).
        A payment added after the reopen comes off first (`overpaidNewPayment`).
      - **A closed session** keeps the Q8 refusal. `overpaidSessionClosed` names the amount and says that the closed Z
        already holds the payment. A late sale gets `overpaidLateSale` instead, because that closure may not hold it.
        A reopened payment without a session of its own is judged by the session of its refused order; a reopen now
        writes that session on the copied payment, for `unknown_variant` too, so the session that took the money
        counts it whichever session finishes the sale.
      - **No session.** A payment that no register session took needs none: the sale finishes, and the discard and the
        reader payment's cancel and release work, with no session open or another one open. A payment of a session is
        given back in that session only, while it is open. An `unknown_variant` sale still needs its session.
      - **The discard** is offered only when the sale can't be finished. For these two codes it may record a captured
        reader payment, or a method the till can't refund, once as "Refund owed". The dialog names the method and the
        amount. This widens D1 and D3 of 2026-12-06 for these two codes only.
      - **Named limit.** A person with access to the payment provider makes that refund. The till does not check that it
        happened, and nothing in the till clears the record: the receipt, Orders and the Z go on showing it as owed.
    - **Pay-back on a reopened unknown_variant sale (desk ruling, 2026-12-05).** The ruling, quoted:
      "Q1 yes: refundDue for display plus per-leg paidBackMinor with a kind. Kinds in this version are only cash_returned and terminal_refund_owed. No terminal_refund_done and no state machine: an owed refund is recorded once, a reprint shows it as owed, and nothing ever prompts a second payout."
      - **Scope.** A till sale refused with `unknown_variant` and reopened (`reopenedFor`). Never a store reopen
        (W4f's locked legs keep their own refund due) and never an after-close draft.
      - **Removal (uvp1).** `useSale.remove` refuses, in this order: `REOPEN_COUPON_LINES` while a coupon is on the
        draft (Q4); `SALE_HAS_PAYMENT` after close (D1). Then `REOPEN_LINE_STILL_SOLD` (#1816) while a line is marked `unavailable` and the line being removed is not. It then re-derives the cash rounding on the remaining cash
        settlement (Q7), capped so the total is never above what was paid, and refuses `REOPEN_ROUNDING_CHANGED`
        (Q13) when the rounding cannot be re-derived within one step. Then `REOPEN_LAST_LINE` when no line is left,
        the new total is 0 (Q3) or no leg can carry the rounding; `REOPEN_SERVER_LEG` when cash and partially
        refundable legs cannot cover the overpayment and a server-capture leg is on the sale (Q5/Q12; there is no
        `capturePartial`); `REOPEN_LEG_NOT_REFUNDABLE` otherwise when no leg may take the rest; and last
        `REOPEN_ROUNDING_CHANGED` when a kept rounding entry names a leg the pay-back cuts to 0 (Q13). The reopened
        order's fixed cart discount scales pro rata (Q10). `complete()` also refuses `REOPEN_ROUNDING_CHANGED` when
        the draft keeps rounding entries but the store no longer declares `cashRounding` (Q13).
        `complete()` refuses `REOPEN_LINE_UNAVAILABLE` (#1816) while a marked line remains.
      - **Order of pay-back (D6).** Cash legs first, last leg first; then external legs whose method allows a
        partial refund (`refunds.partial`, `refunds.via` not `none`), last leg first.
      - **Sessions (Q8).** Reopen already refuses `session_closed` unless the refused order's session is open,
        apart from the after-close coupon draft, on which removal is refused (Q-d4b-5, D1). When money is
        paid back, `complete()` refuses `REOPEN_SESSION_CLOSED` unless there is an open session and every counting
        leg was taken in it, and also when stamping the open session fails; the sale stays open, not finished.
        Finalize throws if the counting legs are not all in one session.
      - **The stored sale (uvp2, `pos_orders` v29).** Each cut leg keeps its net `amountMinor`, `paidBackMinor` and
        `paidBackKind` (`cash_returned` or `terminal_refund_owed`). `refundDueMinor` is the sum of the cuts. No change
        is computed; a cash leg with a recorded tender adds its cut to its `changeMinor`. A leg cut to 0 is kept
        locally and left off the wire, and a cash rounding that names one is refused (Q6). The order.create bytes carry no new field.
      - **Second reopen.** A successor that paid money back is refused `paid_back`, so the owed figure cannot be
        hidden by a second rejection.
      - **The register (uvp3, Q11).** "Refunds owed": `deriveDrawerTerms().terminalRefundsOwed`, frozen
        as the closure's `terminal_refunds_owed` and shown on the Z. It is apart from cards to check and outside
        expected and every total. A leg cut to 0 is left out of the drawer ledger, takings by method and the sales
        report.
      - **Screens (uvp4).** The tender pane shows "Return … in cash" and "Refund … to …" in place of Change for the
        overpayment, planned with `useSale`'s `paymentMethods`, the list line removal and finalize use (uvp4c); a
        tendered cash leg's own change still shows (uvp4b), on the receipt too, even when the leg is cut to 0. The
        receipt and the reprint list each cut leg (`ReceiptData.paidBack`), and their `refundDueMinor` is only the
        terminal amount still owed (`terminalRefundOwedMinor`); the receipt rows read "Cash returned" and "Refund owed
        to …". Orders shows "Refund owed". Nothing
        offers an action or a prompt.
        - *Amended 2026-12-06 (#1834, desk ruling Q1 of 5 Dec):* every receipt path (the Receipt component,
          `renderReceiptHtml`, ESC/POS and the reprint) prints each `cash_returned` cash leg as the customer handed it
          over, including a leg cut to 0, as the WCPOS store template already did. All of them share `handedOverLegs`.
          Change stays the leg's original change, and the Cash returned rows stay separate, so payment rows − Change −
          Cash returned = total. The reprint still drops each row's `changeMinor`; nothing printed reads it.
      - **Not in this version.** Quantity decrease (Q2); partial capture (Q5/Q12, #1822); a terminal-refund-done state.
    - **The writer (W4f).** `finalizeOrder` completes a reopened sale; the backstop that refused one is gone.
      - It writes `storeOrderId`, `baseRevision` and `refundDueMinor` on every reopened row, 0 included. It also writes `storeLineId` on each kept line, fee and shipping line, and `storePaymentId` on each payment the store already holds. W4 alone writes these (desk ruling); a till sale gets none of them, and its stored form is unchanged.
      - Before any id is minted it refuses what core's `updatePayloadErrors` would refuse:
        - gate 1: a store id over 64 characters, a revision over 128, an empty value, or a NUL (desk Q3);
        - gate 3: a `storeLineId` used twice across lines, fees and shipping, or a `storePaymentId` used twice.
        - A drift test pins the till's rule to core's.
      - A payment the store holds must be locked, `external`, and carry its store id (desk Q7). Store ids or locked legs on a sale that reopened nothing are refused.
      - When the locked legs cover the new total, the sale completes as refund due (`locked − total`), with no till leg and no change (desk Q6). Otherwise change comes only from unlocked cash, and the refund due is 0.
      - The reconcile is `sum(payments) − refundDue = total`.
  - **Read model.** A reopen fills an empty `_pos_user_created` with the reopening cashier. A storefront order
    reopened at the till then reads as created by that cashier.
- **The edited total below what is already paid (desk condition 4).**
  - **WCPOS v2 completes the sale.** It neither refuses nor gives change. The balance is
    `max(0, total − paid + refunded)` and overpaid is `max(0, paid − total)` (M `derive.ts:114,164-165`). Checkout
    shows "Done" (M `checkout-body.ts:24-26`), and the zero-balance press closes the order
    (M `use-tender-flow.ts:944-971`). Overpaid is only logged (`settlement.boundary-overpaid`,
    M `boundary-commit.ts:207-209,228`); no screen reads it.
  - **The store does the same** (spike Q9). A sale paid 12.10 and edited to 8.80 closes 200 `completed` with
    `balance: 0.00, refund_due: 3.30`. The payment stays captured with nothing refunded.
  - **TallyUI keeps v2's behaviour:** the close completes and no refusal is added.
  - **The till never records a change leg for a negative remainder.** The money stays on the order as the store's
    `refund_due`, so it is never settled silently as cash change.
  - **After the close,** the completed sale shows "Refund due" with the amount (paid − total), and offers ADR-080's
    `order.refund` for it. The cashier may leave it, and it stays on the store order as `refund_due`. A forced prompt
    is not added, since v2 has none.
- **Phases** (each its own spec and PR; one-way, blast:shared): (a) core: `order.reopen` types, payload check,
  precheck, result parsing and capability parsing; (b) the Woo spike; (c) pos: `sendOrderReopen`, the reopened sale,
  `pos_orders` vN, `order.update` types and the outbox; (d) the Woo transport; (e) the app's action (tally-woo).

## ADR-091 Decimal (fractional) line quantities (parity "Decimal quantities", #486)

- **Date:** 2026-11-19 · **Status:** Accepted; build reopened for WooCommerce 2.0.x on 2026-12-02 (see the
  amendment below), deferred elsewhere (front desk ruling on the tally-woo gap vet,
  2026-11-19: "P = 6 (a v2 store order with six places must rebuild, not be refused)", "Option 3 (number in storage,
  BigInt units at the edge, no float multiplication, the mutation named) is accepted", "no decimal PRs until a
  connector can set decimalQuantity") · **Relates to:** ADR-038 (the command contract), ADR-070 (strict payloads),
  ADR-073 (the WooCommerce order transport), ADR-080 (`order.refund` v1), ADR-086 (order.create versions). WCPOS
  v2's quantity keypad is the reference for features and taste.
- **Context (M = wcpos monorepo origin/main):**
  - **v2:** the cashier types any positive quantity with up to six places (`QUANTITY_PLACES`,
    M `packages/components/src/quantity-keypad/index.tsx:15,85`), shown with the store's separators
    (M `packages/core/src/screens/main/hooks/use-number-format.ts:19-21`). There is no client gate: the store
    refuses a fraction unless WooCommerce POS `decimal_qty` is on. The stock cell passes `decimals = 0`.
  - **The server (WCPOS 1.10.20):** integers are relaxed only on the `wcpos/v1` orders route; the v2 push lane stays
    integer-only, and the store object exposes no `decimal_qty` to a cashier.
  - **TallyUI today is integer-only end to end:** the builder (`packages/pos/src/order/order-builder.ts`),
    `LineItem.quantity`, exact tax (`tax/exact.ts`), the pos_orders line `quantity: {type: 'integer'}`, the
    store-order rebuild (`order/from-store-order.ts`), `insufficient_stock` (`core/src/known-warnings.ts`,
    `core/src/server/command-result.ts`), refunds (`core/src/server/refund-payload-shape.ts`,
    `pos/src/refund/refundable-lines.ts`), `splitLine` and the keypad (`components/src/sale/line-popover.tsx`).
  - Medusa and Vendure quantities are integers.
- **Options for the stored quantity:**
  1. An integer in units of 10^-P, as money is stored in minor units. Exact, but every stored line migrates.
  2. A decimal string. Exact, but every arithmetic site parses it, and RxDB indexes and queries see a string.
  3. A number with a places rule. Today's integer rows stay valid; arithmetic converts to scaled integers at the edge.
- **Decision:**
  1. **Representation: option 3.** `quantity` stays a JS number in storage, on the wire and in the API. Every money
     computation converts it once to integer units of 10^-P and uses `BigInt` arithmetic; no float multiplication
     anywhere. A quantity is valid when it is finite, > 0 and `q × 10^P` is an integer within tolerance
     (`isValidQuantity`). Existing rows need no rewrite.
  2. **Places: P = 6**, v2's `QUANTITY_PLACES`, exported as `QUANTITY_PLACES` from `@tallyui/pos`. A v2 store order
     with six places rebuilds; it is not refused.
  3. **Line maths:** the line gross is `round(unitPriceMinor × units / 10^P)`, half away from zero, with the existing
     rounding helper; exact tax takes the same units. An integer quantity gives byte-identical results to today.
  4. **Storage:** the next free pos_orders version changes the line `quantity` to `number` (exclusive minimum 0), an
     identity migration through `addPosOrderCollection`. `order_drafts` (JSON) needs no bump; `restoreOrderDraft`
     accepts the fraction.
  5. **Wire:** the next free `order.create` version may carry a fractional `quantity`. Every older version refuses a
     fraction client-side with `invalid_quantity`, before it reaches the outbox; the `sentVersion`/`downgradedFrom`
     maxima move with it. `parseCommandResult` and `knownWarnings` accept a fractional `insufficient_stock.quantity`
     only on results from that version.
  6. **Capability:** `ServerCapabilities.decimalQuantity?: 1`. When it is absent, the keypad stays integer-only and
     the connector refuses a fraction locally. Medusa and Vendure never set it.
  7. **Keypad:** `allowDecimal?: boolean` on the quantity keypad, default false, with the store's decimal separator.
     Stock entry stays integer, as in v2.
  8. **Refunds:** a refund line quantity stays an integer ≥ 1. A fractional line refunds whole, or by amount.
     Cashier copy where a unit refund is refused: "This line has a part quantity. Refund the whole line, or refund an
     amount."
  9. **Split by units** is refused on a fractional line (`splitLine` keeps refusing). Cashier copy: "This line has a
     part quantity, so it can't be split by units."
  10. **Out of scope:** weight-embedded barcodes and fractional stock.
- **Build deferred:** no decimal PRs until a connector can set `decimalQuantity`, since a keypad nothing can accept is
  a dead setting. Whether the released WooCommerce POS 2.0.x plugin serves it is being checked; a yes reopens the
  build.
- **Amended 2026-12-02 (front desk rulings Q-A to Q-F on the D1 vet; parity D1):**
  - **Context corrected.**
    - v2 gates quantity entry on the store's `decimal_qty` (Woo "Enable decimal quantities") since 2026-10-31
      (M `packages/core/src/screens/main/components/amount-field/use-amount.ts:30-34`). It is not ungated.
    - Released WCPOS 2.0.7 relaxes the line `quantity` to a number on the WCPOS write lane TallyUI uses, when
      `decimal_qty` is on. It keeps `/refunds` line quantities integer.
    - The store object TallyUI reads carries `decimal_qty`. This rests on the plugin's code and its own contract
      tests; the wire PR proves it live.
  - **Build reopened for WooCommerce 2.0.x only.** The Woo connector sets `decimalQuantity` from the store's
    `decimal_qty`. Medusa and Vendure stay integer until each has its own proof.
  - **Wire amounts.** The till's rounded line gross (decision 3), in exact minor units, is what goes on the wire,
    never a float `toFixed`.
    - Before the wire PR merges, the money combination rows are proven against a dev store on released 2.0.7.
    - If WooCommerce's totals diverge, the line falls back to the 6-place net, and the rows that diverge are named
      to the front desk.
    - A row that needs a WooCommerce POS plugin change stops the lane for Paul's call.
  - **Coupons.** `limit_usage_to_x_items` follows WooCommerce's fractional `apply_quantity`, not ceil(quantity)
    units.
  - **Refunds (decision 8, narrowed).**
    - A fractional line refunds by amount only, whole or partial, with no line quantity. The quantity is never
      rounded.
    - Restock is off for a fractional line, and the cashier copy says plainly that stock was not returned.
  - **Display.** One `formatQuantity` (at most six places, trimmed, with the store's separators) for the cart, the
    receipt and reprints.
  - **Setting side effect.** On the store, `decimal_qty` also makes WooCommerce's stock amounts float store-wide.
    That is the store owner's choice, and it is noted on the TallyUI setting's docs page.
- **Amended 2026-12-15 (front desk ruling on #2427):** order.create 16 includes 14's custom-line facts; a connector
  with a 16 lane must take them. The till sends a fractional sale's `virtual` and `downloadable` facts at 16 even
  when the store's `customLineFacts` trait does not list them, so an order sent at 14 or later always carried its
  facts and the till's "not sent" notice stays empty for it. The WooCommerce connector lists both facts on its 16
  lane.
- **Amended 2027-01-01 (front desk ruling on the #3641 design note): a sale can hold a returned line.** The rule
  "above 0" holds for a sold line. Where the store declares `returnLines`, a line may also have a whole quantity of -1
  or less at its positive price. Its net and tax are negative and rounded like a sold line's.
  - Declared for WooCommerce from WCPOS 2.0.11; absent means off, and Medusa and Vendure do not declare it.
  - A returned line carries no discount and takes no share of an order discount, whose cap is what was sold. A percent
    fee has a basis of at least 0.
  - Never in one sale with a coupon: WooCommerce sets the total of a line below 0 to 0 when it applies one. Refused at
    the till both ways, by `finalizeOrder` and by the connector. A stored draft that holds both opens, but takes no
    payment and does not complete (#3648).
  - A parked sale with a payment in motion opens settle only when the store no longer takes returned lines, if it still
    adds up to its parked figures. When one of these rules, or a stale carried coupon (#3654), stops new money on an
    open sale that holds a payment in motion, the payment screen still opens, with the refusal shown and no payment
    added, so that payment can be checked or cancelled (#3648). The tender gate is not asked for that opening, so that
    screen takes no new money, also after the refusal goes away, until `startTender` has asked the gate and it passed
    (#3653). Back in the tender pane then returns to the sale at once and keeps every payment. Completing never asks the
    gate, as before.
  - A total below 0 takes no payment and does not complete. `useSale`, `finalizeOrder` and the connector each refuse it.
    A total of exactly 0 completes without a payment. Cash rounding does not lift a total from below 0.
  - `addEntryToCart` matches sold lines only, so a scan never raises a returned line.
  - The app asks for it as well (front desk ruling on #3647): `useSale`'s `returnLines` option, off by default. Both
    the option and the capability are needed; with one of them missing the cart has no key and a quantity below 0
    removes the line.
  - The key is v2's: it turns the sign of the shown quantity. `Cart`'s `approveReturn` is the host's manager check, off
    by default and not in v2. It is asked before a write gives back more, by quantity or by price. A yes counts only for
    what was asked: nothing is written if the line's quantity, price or tax, a percent fee, the sale's customer or
    exemption, or its step changed meanwhile, or if the sale was parked. The tax includes the rates on the line: a
    resumed sale goes to today's rates when its payment ends (#3656). A percent fee counts because a returned line takes
    its part of it down with it. On an exempt sale the fee's tax behind the exemption is compared: a fee that includes
    its tax is less that tax there. While the host passes it, the tax of a returned custom line cannot be edited.
    Another exemption, customer, address, percent fee or catalogue price (on resume) later, or the end of a resumed
    sale's payment, can still raise what an approved line gives back, and is not asked about.
  - Limits, accepted: the return is not tied to the old sale, so the same item can be refunded again on its original
    order; a build from before this counts a parked returned line as 0 and asks too much; the returned line itself
    cannot be refunded, and an order that holds one is not reopened.
  - Item counts (closing report, sales reports, badges, order list) add the quantities as they are, so they are net.
- **Amended 2026-12-27 (Front desk): a part of a part-quantity line can be refunded, WooCommerce only.** The ruling:
  "Part-quantity refunds: yes, in proportion as v2 does, WooCommerce only. Other connectors keep what they do until a
  store run says otherwise." For a store with the `decimalQuantity` capability it replaces decision 8 and the
  "Refunds" rule of the 2026-12-02 amendment.
  - A refund line's quantity is then any quantity on the grid of decision 1, up to what is left of the line. Net and
    tax are shares of the line in proportion, taken from the running total of the line's refunds, so the refunds of a
    line add up to the line. A whole-quantity line can be refunded in parts too.
  - Restock works for such a line: the store puts the part back into stock.
  - The 2026-12-02 amendment says WooCommerce POS keeps `/refunds` line quantities integer. That holds for WCPOS Pro
    before 2.0.6. From 2.0.6 on it takes them as WooCommerce does, which with `decimal_qty` on is a decimal.
  - The store does not check a refund line's quantity against the line: on a test store it took 5 of a line of 2.5. The
    till is the only guard for the quantity. The store does check the amount, but only against what is left of the order.
  - The host asks for part quantities, only while the capability is there, read afresh. With `decimal_qty` off the same
    store cuts the quantity to a whole number (0.5 to 0, 1.5 to 1), pays the money in full and puts only the whole units
    back into stock. It reads earlier part refunds the same way.
  - **A WooCommerce refund line is limited by money too (#3422).** The store cuts quantities and takes an amount without
    any quantity, so a line can read as not refunded while its money is already back. When the order has more money on it
    than that line, from other items, shipping or fees, the line could then be refunded for more than it cost. The till
    now adds up what every refund of the order gave back for the line, net and tax, and refuses a refund that would take
    the line above what it was sold for. Each earlier refund with a quantity may differ by one minor unit for the net
    and one for each tax rate, because another till or the store admin may have rounded each on its own. This holds with
    and without the option. A line that adds no money to the refund, such as a free item, is not limited.
  - Limits of that check. An amount the store ties to no line, or to a line that is not on the order, can't be counted.
    Net and tax are added up together, not compared one by one. A store that shows fewer price decimals than its currency
    has (TWD or INR at 0) rounds earlier refunds by more than the allowance, so the last units of a line can be refused;
    the connector only logs a warning about such a store. A quantity the store cut to 0 gets no allowance either, so the
    other half can be refused over one minor unit, and a small goodwill amount stops the refund of the last unit. These
    refusals are safe: the merchant refunds the rest in the store. The allowance grows with each earlier refund that has
    a quantity, so a line of many cheap units can get back more than it cost by that sum.
  - An item the merchant has part-refunded in the store admin is therefore not refunded in full by the till. Front desk,
    2026-12-27: "the words say how much is left for it and "refund the rest in your store". If the till can work out what
    is left for that item, it offers that amount instead of only refusing; if it cannot, refusing is right." The refusal
    names the amount.
  - **The offer.** `wooRefundQuote` says what a refund would be, and `wooRefundToStore` builds it from the same function.
    A line that would go above the limit gives back what is left of its net and of its tax, the tax by what is left at
    each rate. It is still refused when nothing is left, when more net or more tax went back than was sold, or when the
    earlier refunds of a line with several rates can't be read by rate. After the lines comes the order: when they add
    up to more than is left on it, the nets are lowered first, then the taxes, each in proportion. That is done when
    every remaining item is chosen, or when the order's total covers its lines. For that check, shipping and fees come
    off the total with their tax, and one minor unit is allowed for each line, shipping row and fee taken off. If it
    does not cover them, a gift card may have paid part, what is left may belong to the other items, and the refund is
    refused.
  - The send reads the store again and takes only the total it then works out itself; any other total is refused. A
    line for which nothing can be offered is refused with its own sentence before the order's, also on an order with one
    item whose money is all given back. The amounts per line now always add up to the refund's amount (#3445).
  - Limits of the offer. Front desk, 2026-12-28: "an earlier refund that carries money with quantity 0 and no line it can
    be put to is skipped, so only the order total limits it". Two quotes with the same total but other amounts per line
    are not told apart at the send: the fresh amounts go out. A negative fee stays in the total, because it can be a
    gift card. Some of the items on a sale with a negative fee, or whose total was rounded down, by more than the
    allowance are then refused when the order's limit would lower them; choosing every item works. A returned item, or a
    credit written as an order line, counts as part of the order, so one item can take all that is left on it.
  - **What a refund leaves open (2026-12-30, #3587 and #3589).** Two cases could give a customer more than the merchant
    means, with nothing on the till to say so: the merchant gave back a plain amount in the store that names no item,
    and the till then refunds an item in full; or every item comes back on an order that had an amount taken off, a
    deposit for instance, and nobody settles that amount. Front desk, 2026-12-30: "the cashier is told first that an
    amount was already refunded without saying for what, with the amount, and then chooses; no refusal", and "The refund
    amount stays as it is, and before confirming the cashier is told that an amount taken off the order was not settled,
    with the amount." So `wooRefundQuote` carries two figures more, and the refund, its request and its refusals stay as
    they were.
    `unnamedRefundedMinor`: per earlier refund, its amount less the money of its rows that name an item, a shipping row
    or a fee of this order, and 0 when they fit within half a minor unit or once each figure is rounded. A row above 0 on
    something not sold below 0 counts as money given back.
    `unsettledDeductionMinor`: once no item sold above 0 is left to refund, what the items and fees sold below 0 took off
    the order, less what refunds took back of each of them, this one included. It is never more than what the customer
    still has for it: the shipping and fees that no refund took back, less the first figure, and less what the order's rows
    add up to beyond its total, which a gift card without a row paid. So it is 0 when the order never had shipping or a fee above 0. A cash
    rounding fee never counts, nor does shipping sold below 0. An exchange counts too: a returned item that is not in the
    refund took money off the order in the same way.
    Limits: an item whose money was all given back without a quantity still counts as left to refund, so the second
    figure is not worked out until that item is taken back. A deposit that the merchant settled by giving less for an
    item is still told, because the store does not say why an item went back for less. An amount that is missing from the
    order's total without a row is not told by itself. An answer of the store without the list of shipping or fee rows makes
    a named refund of them look unnamed. A plain refund that the merchant makes between the quote and
    the send is not told; the order's limit still holds. An app that does not pass the quote's figures on to the form
    shows nothing. A plain refund that was for an item is still taken off the second figure, so an open deposit can be told
    too low or not at all; the first sentence shows then. The second figure is also silent when the money that stays is on no
    row: the order's total is above its rows, or the store's answer has no shipping or fee rows. It can be one cent per row off
    when a row with parts of a cent was refunded earlier in whole cents. An order with one shipping row above 0 and another
    below 0 can be told more than what stays paid for. A reason that the merchant typed with a plain refund is not shown.
  - Without the option, and with an unrounded basis, quantities stay as they were: whole quantities, anything
    else refused.
  - **Cash rounding on WooCommerce (2026-12-30, #3584).** A cash-rounded sale holds its rounding as a fee called
    "Rounding". The refund that empties every line may hand it back (`cashRoundingMinor`, ADR-080 amendment 4): the fee
    goes on the refund as a line of its own, quantity 0 and its signed amount, as WCPOS v2 does. The lines of the items
    then keep their full amounts, rounded up or down. The amount must be exactly what is left of the fee on the order;
    any other amount, or one sent while an item stays behind, is refused. A fee counts as rounding when it has no tax and
    is named "Rounding", or carries WCPOS v2's own mark, which covers translated names. Without the field nothing changes:
    a sale rounded up keeps its rounding, and a sale rounded down gives back no more than is left on the order, so the
    items are lowered when nothing else is on it, and not when shipping is.
    An earlier refund may have held the rounding without naming it: its money is not all put to rows of the order,
    a row got back more than was sold on it, or a row sold below 0 (a deposit taken off) is on an earlier refund, even with
    no money, and was not taken back whole. A row sold below 0 that no refund touched is accepted.
    Then the rounding is refused, unless the refund takes all the money left on the order. The goods can still be
    refunded without it. An amount counts as put to rows when it is their sum, exact or with each net and tax rounded.
    The rounded sum can leave up to half a minor unit per figure with the customer, as the till's own part refunds can.
    Three refusals are stricter than needed. A line refunded in parts can come back a cent dearer than it was sold,
    because the tax of each part is rounded; one refund in the store is enough for that when tax is added to the
    price. So the minor unit the till allows such a line does not count here. One of two units sold below 0 that
    was honestly taken back counts as not whole. And a refund that carries a deposit at 0.00 without giving any of it
    back is refused like one that hides the rounding there.
    Limits: rounding that the merchant put on the shipping, or on a fee that was not refunded in full, looks the same as
    a part refund of it. It is not noticed, so the customer gets the rounding a second time. The same goes for rounding
    typed onto an item that was refunded for less than it was sold for, also while a deposit taken off was left alone: it
    looks like a smaller refund of the item. On a sale
    rounded down, an item, the shipping or a fee refunded short by the rounding is not noticed either, and the customer
    gets the rounding too little. The caller must ask for what is left of the fee, not for what the sale held. Once every item was given
    back without the rounding, or an item was given back by its money alone, the till has no refund left to send the
    rounding with, and the merchant gives it back in the store.
- **Consequences:** one pos_orders bump and one order.create bump; integer-only sales are unchanged on both. Older
  tills never send a fractional order of their own; a fractional store order read by an older till is refused at
  rebuild, which is safe. The build is about three PRs: pos maths and `isValidQuantity`, storage and wire, and the
  keypad.
- **Evidence to come with the PRs:** `1.5 × 333` minor → `500`, `0.125 × 1000` → `125`; tax per rate equals the
  integer path at q = 2; `0`, `-1`, `NaN`, `Infinity` and `1.0000001` are refused; an older order.create version
  refuses 1.5; mutation: float multiplication fails the `1.5 × 333` test.

## ADR-092 order.create v12: tax ids, a catalogue line's SKU and order meta (tally-woo 02, 07, 08a)

- **Date:** 2026-11-19 · **Status:** Accepted (front desk, 2026-11-19: the 02/07/08a group takes pos_orders 18 /
  order.create 12; 03 rides it) · **Relates to:** ADR-038 (the command contract), ADR-070 (strict payloads and field
  kinds), ADR-083 and ADR-086 (how order.create versions are added), ADR-090 (`order.update` carries the create
  payload), ADR-091 (decimal quantities take the next free versions after these). The tally-woo gap vet (§02, §03,
  §07, §08), which the front desk accepted on 2026-11-19, is the source. WCPOS v2 is the reference for features and
  taste.
- **Context (M = wcpos monorepo origin/main):**
  - **Tax ids:** a customer can carry tax ids (`CustomerTaxId {type, value, country?, label?}`,
    `packages/core/src/types/customers.ts`), but a sale cannot. The wire `customer` is
    `{email?, customerId?, billing?, shipping?}` (`packages/core/src/types/commands.ts`). v2's cart edits an order's
    tax ids for B2B invoices.
  - **A catalogue line's SKU:** a catalogue line goes out as `variantId`, `title`, `quantity` and its figures. Only a
    custom line carries a SKU, inside `custom`. v2's line dialog edits a line's name and SKU
    (M `packages/core/src/screens/main/pos/cart/cells/edit-line-item/form.tsx`), and nothing on the wire carries an
    edited SKU.
  - **Order meta:** v2 lets the cashier add custom fields (`meta_data`) to an order. No order.create version carries
    meta, and servers refuse unknown fields, so meta cannot be added to version 11 in place.
  - **Attention "handled" (tally-woo 03):** this needs one field on the stored order. It rides the same storage
    version, so the till takes one migration, not two.
- **Decision:**
  1. **Version 12 is version 11 plus three optional fields.** Each is informational
     (`docs/contract/field-kinds.md`):
     - **a.** `customer.taxIds?: {type, value, country?}[]`, at most 10 entries. `type` is 1–32 UTF-16 units (the
       connector's scheme id), `value` is 1–64 units, and `country` is an ISO 3166-1 alpha-2 code. `label` stays on
       the till and is not sent. Amended by ADR-109: at a store that copies the customer's own ids, ids the cashier did
       not touch are not sent, and removed ones are sent as an empty list.
     - **b.** A catalogue line's `sku?: string`, 1–100 units (front desk: WooCommerce's product lookup table holds
       100, and a real store SKU must never fail a sale on our bound). A custom line keeps `custom.sku`, unchanged.
     - **c.** A top-level `meta?: {key, value}[]`, at most 50 entries, with keys unique in the list. `key` is 1–255
       units and does not start with `_` (WooCommerce treats an underscore key as private). `value` is 0–1000 units
       (`ORDER_NOTE_MAX`).
  2. **Sent only when needed.** The till sends 12 only for a sale that carries one of 1a–1c, when the cap allows 12
     (the server's advertised maximum, and any stored `sentVersion`). Every other field follows the version the sale
     would have gone at without them, and a sale without any of the three is sent byte for byte as today (the
     v3–v11 golden fixtures are unchanged). A catalogue line's `sku` goes out only when it differs from the SKU the
     line was added with.
  3. **Downgrade.** A server that does not list 12 gets 11 or lower without the three fields. An
     `unsupported_version` answer to a 12 downgrades the same way. The stored fields are kept. Dropped tax ids, meta
     and an edited SKU are shown as not sent (condition 1).
  4. **Frozen like other text.** `freezeSentForm` cuts each string to its bound with `cutText`, with NUL stripped. A
     meta key that starts with `_` is refused when it is set, so it is never sent. Setting a key that is already
     there replaces its value.
  5. **Server checks.** `precheckCommand` refuses each field below 12 (`<field> requires version 12`).
     `payloadShapeErrors` and `payloadBoundErrors` enforce 1a–1c, and the NUL check covers every new string.
  6. **The till's sale model** (one setter PR per row):
     - **a. Tax ids (02):** `useSale` sets the sale's tax ids, on the cart only. A guest sale refuses them, as
       `setAddresses` refuses addresses; when guest sales get addresses, tax ids follow them. Drafts park and
       resume them. Saving tax ids to the customer belongs to the customer editor (parity 10.1), not to this setter.
       Amended by ADR-109: the sale also remembers whether its list is the customer's own or was set on the sale.
     - **b. Line name and SKU (07):** `updateLine` edits them, on the cart only. A line whose name or SKU was edited
       never merges in `addLine`, so a later scan of the same product adds a new line. That holds when a parked sale
       is resumed through `addLine` too.
     - **c. Regular price (07):** editing it re-runs line pricing. It is not money-neutral: it has been on the wire
       since version 6, and receipts print it as "was".
     - **d. Meta (08a):** `useSale` sets order meta, on the cart only. Drafts park and resume it.
     - **e. Requested status (08b)** is held, and is not part of this version.
     - **f. Attention "handled" (03):** a stamp `attentionHandledFor: commandId` on the stored order. `needsAttention`
       leaves an order out while its `commandId` equals the stamp. A requeued order gets a new `commandId`, so a
       fresh refusal brings it back. A pending order refuses the stamp. `pos_orders` is till-local, so the write
       breaks no replication rule. Amended 2026-11-25 (#1101): the stamp does not hide a refused sale whose order the
       store created (`storeOrderLeft`). Amended again 2026-11-25 (#1101): a refused sale settled on the store
       (`storeSettlement` done or gone) leaves `needsAttention`. Amended 2026-12-16 (#2447): an admin-rejected sale
       (`adminRejected`) is the exception to the first amendment. The plugin's reject already cancelled its store
       order, so the stamp hides it even when it carries `data.orderId`, and the till offers no cancel, pay the rest
       or reverse on that order. `storeOrderLeft` still returns the id, so the Z exclusion (`adminRejectedOrderIds`) is
       unchanged.
  7. **Storage:** `pos_orders` goes to schema version 18. It adds `customer.taxIds`, `meta`, a line's edited `sku`
     and `attentionHandledFor`, and lets `sentVersion` and `downgradedFrom` be 12. The migration is the identity,
     through `addPosOrderCollection`. `ORDER_CREATE_MAX_VERSION` becomes 12.
- **Conditions:**
  1. Before any connector advertises 12, the till's order view says which of a sale's tax ids, meta and edited SKU
     a downgrade did not send to the store.
- **Consequences:** one-way. An older build opening a schema-18 store must be measured again for 17→18 in
  `pos-orders-open-sqlite.test.ts`, as earlier bumps were. An older server refuses a 12 it does not list, and the
  till downgrades. No connector advertises 12 until its plugin maps all three fields and condition 1 holds. The
  build is one schema-and-wire PR (with 03's stamp and `needsAttention`), then one PR per setter (02, 07, 08a),
  then condition 1. Each is one-way.
- **Evidence to come with the PRs:** a v12 golden fixture, and the v3–v11 fixtures unchanged; server prechecks that
  refuse each field below 12; the bounds at their limits and one past them; an identity migration test 17→18; a
  requeued order that comes back into `needsAttention` after it was stamped.

**Amended 2026-12-30: a custom line's tax and facts.** `updateLine` also edits a custom line's `taxClass`, `taxStatus`,
`virtual` and `downloadable`. The order is then what it would have been with the new values from the start, with one
exception: on a sale held on its saved rates the edited line takes today's rate and the other lines keep theirs. There a
shipping charge that inherits its class keeps its saved rate only while that class is unchanged, also when a line is added
or removed. A patch that leaves the tax as it is never works the rate out again, so a sale on its saved rates keeps them.
Amended 2027-01-01: the same holds for a fee and a shipping charge on such a sale. One whose tax status or class is edited
takes today's rate from then on, also when the edit is put back; the other lines and charges keep theirs. A WooCommerce
shipping charge has no class of its own, so there only its tax status counts.
A product line refuses these fields: its tax is the store's, and order.create has no field to say otherwise.

## ADR-093 Store closures as an optional, online `TallyConnector.closures?` surface

- **Date:** 2026-11-20 · **Status:** Accepted (front desk, 2026-11-20: the tally-woo 24 group declares `Correction`
  and `ApproverCredentials` in core within a 40-line cap, and this entry lands before any code) · **Relates to:**
  ADR-081 (optional, online `listOrders`/`getOrders`, the model for this surface), ADR-068 and ADR-082 (closures
  are submitted through the register outbox), ADR-032 amendment 1 (the pos `settled-figures` port, whose
  `Correction` shape this keeps). The tally-woo spec 24 (`woo-closures-read-recount`) is the source. WCPOS v2 is
  the reference for features and taste.
- **Context:**
  - WCPOS v2's closure room reads the store's Z closures, shows each one's corrections, records a reprint and sends
    a late recount. TallyUI had no closure read on `TallyConnector`: a till saw only its own local closures.
  - `Correction` is declared in `@tallyui/pos` (`register/settled-figures.ts`), so a connector cannot return one
    without importing pos.
  - A recount by a cashier without the right to manage closures carries a manager's sign-in. Register contract 3
    (ADR-082) needs the same credentials for its approval, so the type is shared.
- **Decision:**
  1. **Optional and online.** `closures?` is an optional, read-through member of `TallyConnector`, with no
     collection, no cache and no replication: a local copy of server closures would be a second source of truth
     (ADR-081 decision 1). A connector without it is unchanged, and the app hides its server-closure features, as
     it hides order history without `listOrders`. Medusa and Vendure are untouched until they implement it.
  2. **Reads and appended corrections only.** Closures are still submitted through the register outbox (ADR-068,
     ADR-082). This surface reads them (`list`, `get`, `last`), appends a recount as a correction (`recount`) and
     records a reprint (`markPrinted`). It never edits a closure's recorded figures.
  3. **Shared types in core.** `Correction` moves from pos to core, and pos re-exports it, so nothing that imports it
     from `@tallyui/pos` changes. Its `type` union is widened with `'late_refund'` (WCPOS v2.0.4 appends one), and
     `deriveSettled` treats a late refund as a late sale on the refund side (front desk, 2026-11-20). `ApproverCredentials` (`{username, password}`) lives in core, used by
     the register approval and the recount alike.
  4. **Credentials.** `ApproverCredentials` go straight to the store, once per call. A connector never logs them,
     keeps them or puts them in an error.
  5. **Blind figures.** Figures a store withholds from the signed-in user are absent, never zero.
  6. **Money.** Every amount is in integer minor units, as elsewhere in core; a connector converts the store's
     decimals both ways.
  7. **The closer.** Amended 2026-12-02 (Front desk), verbatim: "a closure may name its closer as `closedBy`,
     shaped like `Correction.actor`. The field is optional; absent means the store did not say, never anonymous."
     The WooCommerce connector reads `closed_by` and `breakdowns.labels.closed_by_name`. A blind user's row has no
     `breakdowns`, so it names the closer by id alone.
  8. **The opening float.** Amended 2026-12-04 (Front desk), verbatim: "349 should-3: yes, StoreClosure carries the
     opening float and Woo toClosure keeps breakdowns." A closure may carry `openingFloat` (`counted`, `expected`, minor units),
     each half optional; absent means the store did not say, never 0. The WooCommerce connector reads `breakdowns.opening_float.counted`
     and `.expected`; a blind user's row has no `breakdowns`, so it has no float, and a malformed value leaves its half absent
     rather than failing the read.

## ADR-094 Cash rounding is an order field

- **Date:** 2026-11-22 · **Status:** Accepted (front desk, 2026-11-22; the gate amended the same day to the
  `cashRounding` capability) · **Relates to:** ADR-048 (its note that the Vendure surcharge mechanism can later carry
  cash rounding; nothing in ADR-048 is amended here), ADR-038 and ADR-070 (the order.create contract and its strict
  payloads). WCPOS v2 is the reference for features and taste.
- **Decision** (Front desk, 2026-11-22, verbatim): "Cash rounding is an order field, not a fee and not change: a cash
  leg that settles the sale at a rounded due records the signed difference as an entry in cashRoundings
  {paymentId, minor}, counted in totalMinor. Part payments and non-cash legs are never rounded. A remainder that
  rounds to zero closes the sale. An entry lives while its leg counts toward paid and clears when the leg is voided or
  fails; it is never re-derived under taken money. Each connector carries it its platform's way." A till rounds only
  against a store whose connector declares the cashRounding capability. Amended 2026-11-28 (item 8): when another leg
  that an entry depended on stops counting, the entry is re-derived or dropped. Otherwise it is never re-derived under
  taken money.
- **Details:**
  1. **Zero remainder.** When the remainder rounds to 0, the entry's `paymentId` is the last leg in `order.payments`
     that counts toward paid and is a cash leg; when no counting leg is cash, it is the last counting leg (`writeOffLeg`).
     Voiding the leg clears the entry. Amended 2026-11-26 (the carry rule, amending #1365 of the same day): #1365 put
     the write-off on the last counting leg that was not a cash pick, so it could sit on a card under a later cash
     entry; since every entry now counts toward a remainder (item 7), it goes on the last cash leg. A non-cash leg
     carries the write-off only when no counting leg is cash at the moment of the write-off; a cash leg taken later
     rounds against it and carries its own entry, and the void rules (items 6 and 8) keep the two consistent: the
     write-off depended on every leg that counted when it was made, so voiding any of them re-derives it. The write-off
     counts on the Z of the session that took the cash leg it sits on (session-store.ts, unchanged), so when a sale's
     legs were taken in two sessions its write-off can move from the card leg's session to the cash leg's; cash
     rounding then sits with the cash. With
     no such leg (the whole sale rounds to 0) the Take is refused with `NOTHING_TO_ROUND_AGAINST` and adds no entry.
     While any leg is pending or authorized nothing rounds (from Q2: only a leg that settles the sale rounds): a cash
     leg is recorded unrounded, net of the legs in motion, a zero cash Take is a no-op with no error, and the tender
     pane shows no rounding. The leg it records must still be a whole number of cash steps: on a store that declares
     cashRounding, a cash leg whose amount (the entry, capped at the due less the legs in motion) is not a multiple
     of the increment is refused with `CASH_WAITS_FOR_PAYMENT`, and the pane disables Take with the same message.
     The cashier finishes or cancels the payment in motion first; then this rule applies as usual (desk, 2026-11-24:
     "(a) Leg in motion: 31.25 sale, cash 10.00, card 21.23 pending, cash 21.30 records a 0.02 cash leg.").
  2. **Storage.** `pos_orders` goes to version 21 with an identity migration; an unrounded order is stored byte for
     byte as before, with no `cashRoundings` key.
  3. **The capability, not a version.** `ServerCapabilities.cashRounding` is set only by a connector that carries the
     entry. There is no order.create 13 and `ORDER_CREATE_MAX_VERSION` stays 12: `cashRoundings` rides at the
     order's content version. Without the flag the till is unchanged, finalize refuses an order with entries, and
     `precheckCommand` refuses an order.create (or an order.update's create part) carrying `cashRoundings` as
     `invalid_payload` rather than dropping the field, since a dropped entry is a wrong total.
     **Amended 2026-11-23 (Front desk, S7):** "Without the cashRounding flag the pane does not round and takes the exact due; nothing is sent that the store refuses." The pane rounds exactly when addTender does.
  4. **Refunds.** Amended 22 Nov (batch 6), front desk, verbatim:
     > "Q1 yes: the refund taking every line's whole remaining quantity returns the order's rounding through adjustmentMinor, and the refundable figure shown equals what will be accepted (tests: 1.02→1.00 shows and refunds 1.00; 1.03→1.05 refunds 1.05, nothing stranded; a final partial refund that completes the order also carries the rounding)."
     > "Q2 no for now, backlog row, but the refund screen must not offer cash for an amount that is not a multiple of the increment without saying so: a one-line notice now, rounding later."

     The refund form carries Q1 as `cashRoundingMinor` and Q2's notice as `cashIncrementMinor`; rounding a cash refund to the increment is a backlog row.
  5. **Carriers:** WooCommerce a tax-free fee_line 'Rounding' (PR B, on the fork only,
     and only on a store whose WCPOS version reads as below 2.0: a 2.0+ ledger store's transport refuses it (S9), and an unreadable version fails closed (desk, 2026-11-24)); Medusa and Vendure in their
     plugin lanes; until a store's connector declares `cashRounding`, a till never rounds and a rounded sale is
     refused at finalize.
  6. **The sale rounds once.** Amended 2026-11-24 (Front desk, S8), verbatim: "the sale rounds once ... cash rounding
     is a property of what the customer pays in cash for the sale, not of each trip to the till; paying 33.80 for
     33.70 of goods is the bug, whichever path got there." A settling cash leg rounds the balance less the live
     entries (the sale's unrounded remainder; 0 when that is not positive), so every such leg is a multiple of the
     increment, the live entries sum to one rounding of the sale, and earlier entries are never rewritten.
     A leg carrying an entry cannot be voided while a later live cash leg carries one: `voidTender` refuses with `VOID_LATER_CASH_FIRST` (the pure rule is `cashVoidRefusal`, reason `later_cash_rounding`), so cash entries unwind latest first. A non-cash leg's entry (the zero-remainder write-off) never blocks, so a leg the till cannot void never strands one it can; the cancel view voids latest first and checks the refusal before `beforeVoid`. Amended 2026-11-24 (Front desk, S8 (i)), verbatim: "Refuse the void of a cash leg carrying a rounding entry while a later live cash leg carries one; the cashier voids the later cash first." Amended again 2026-11-24 (Front desk), verbatim: "Refuse the void only when a later live CASH leg carries a rounding entry. A card leg's entry never blocks: it is a book write-off of a remainder, no cash moved on it, and a refusal that can strand a sale breaks the condition I set ("must never strand a sale"), which outranks the half-increment invariant." So the bound is stated for closed sales only (Front desk, 2026-11-24: entries on an open sale are history, not a debt; what a merchant's books see is the closed sale). For a CLOSED sale, paid minus the goods total equals the sum of the live entries.
     **The bound (2026-11-26, the carry rule).** On a sale closed under this rule, the live entries sum into R(mode),
     the range of `roundToIncrement(u) − u` for the cash method's increment inc: (−inc/2, inc/2] for nearest, [0, inc)
     for up, (−inc, 0] for down. Connectors check against R per mode; that is the number they use. Why it holds:
     every rounding event (a settle, a carried pick, a write-off) rounds the goods less the live entries, so it leaves
     S = round(x) − x, which is in R. A leg carrying an entry cannot be voided while a later live cash leg carries one
     (`cashVoidRefusal`, whatever the earlier leg's method), so the entries are a stack. A void pops back to an
     earlier S and re-derives the settle or write-off that depended on the voided leg (item 8). A search pins it
     (`cash-rounding.search.test.ts`: every reached state, open or closed, has S in R, and none is stranded; after
     every void, each live part still holds for the legs that count). Its
     limits: at most 16 entries (the order.create cap); goods sets of 2 to 3 increments plus a few minor units, and the
     fixed rows of the #1365 and S8 reviews; multi-unit picks beyond merged lines are not searched; sales closed before
     this change may hold larger sums and are read as they are, with no migration. Reopening such a sale and closing
     it again under this rule does not bring its sum back into R. The till rounds against the stored entries, so the
     sale can close with its sum still outside R (a search row closes the stored-reopen sale at +15 at increment 5).
     One new entry, not necessarily the last, can reach one increment or more (the search's rows end with −22, and
     with −20 followed by −2). Finishing it by card adds no entry. An open or reopened sale may carry more while open,
     and must always be completable or cancellable.
  7. **A cash part pick rounds against the sale's live entries (the carry).** Amended 2026-11-24 (Front desk, picks/legs ruling (b), option 1),
     verbatim: "Cash rounding belongs to the cash actually handed over, so a cash part-pick leg rounds its own target
     and carries its own rounding entry; per-payer sums differing from whole-sale rounding is how rounding stores work
     in practice and is accepted." This narrows the Decision's "Part payments ... are never rounded" for cash picks
     only:
     - Amended 2026-11-26 (the carry rule; front desk design approval of the same day): per-pick rounding is retired.
       On a `cashRounding` store with no leg in motion, `addTender` rounds a cash part pick (a leg carrying `units`
       and `tenderedMinor`) as its goods less the live entries, `roundedPickTarget` (0 when that is not positive). The
       leg records the rounded amount and its entry, the amount less the goods. A pick that rounds to 0 is refused,
       and the pane says cash cannot pay it. A pick whose rounded amount reaches the whole-settle due is that settle:
       its entry is the due less the balance, it keeps its units, and the pane prefills the due, enables Take and
       applies the settle cap. The pane's "Rounded from" line shows the pick's goods for a carried pick; a settle
       keeps the balance.
     - A card or other non-cash pick is never rounded.
     - A cash remainder rounds against every live entry: `remainderEntriesMinor` sums them all, cash picks' included.
     - The sale's `cashRoundings` is the sum of the leg entries, and the sale's total paid is the items total plus
       that sum.
     - Example (increment 0.05, nearest): two items of 3.33. Pick one and hand over 5.00: the leg is 3.35, with
       change 1.65 and an entry of +0.02. The other 3.33 is then paid in cash: 3.33 less the +0.02 is 3.31, so that
       leg is 3.30, with an entry of −0.03. The sale closes at 3.35 + 3.30 = 6.65, as one cash payment of the whole
       6.66 would.
     - A split-cash payer can be off their own share by up to one increment less one minor unit, in every mode,
       while the sale's entries stay in R(mode) (item 6).
     - A void of a rounded pick leg clears its entry, as for any leg (item 6's latest-first rule applies). Refunds do
       not read leg entries. A refund of every line returns the order's whole rounding (the sum of all entries)
       through item 4's `adjustmentMinor` (v1; `order.refund` v2 names it as `cashRoundingMinor`, ADR-080
       amendment 4). A partial refund returns none of a pick's entry, as for any other entry.
     - **While a leg is in motion** nothing rounds (item 1). A cash pick whose target is not a whole number of cash
       steps is refused with `CASH_WAITS_FOR_PAYMENT`, as any cash leg is then (front desk, 2026-11-24: "a cash pick
       is refused or rounded in that state"). A pick already payable in steps is taken, unrounded, with no entry.
     - **Entry cap.** The order.create shape accepts at most 16 entries. A cash pick that would add an entry is
       refused with `CASH_PICK_LIMIT` once the sale has 15, so one slot stays free for the leg that settles the sale.
       A pick that rounds exactly adds no entry and is still taken.
       At 16 live entries, a cash leg that would add a 17th entry is refused with `CASH_SETTLE_LIMIT`. That covers a
       settle that rounds, a carried pick promoted to a settle, and a zero-remainder write-off onto a cash leg with no
       entry yet. It can happen after a void
       frees the balance, or on a reopened order. Card, or a cash leg that needs no entry, still finishes the sale.
     - The 2026-11-24 known gaps are closed by the carry rule (2026-11-26): a whole-balance pick's entry, a
       write-off on a cash pick, and the `down`-mode sum beyond one increment (−8 at increment 5) all count toward a
       later remainder now, since every entry does. Reopen drops the legs' units; that no longer changes what a
       remainder rounds against.
     - **Connector shapes.** A connector carrying `cashRounding` must accept any entry with |minor| < inc on a cash
       leg, of either sign in every mode; several entries per sale, up to 16; and an entry on a non-cash leg (the
       zero-remainder write-off when no counting leg was cash), which may sit before later cash legs' entries. The
       till no longer makes that shape on a new sale, because a write-off is re-derived when a leg it depended on is
       voided (item 8). Connectors still accept it: sales stored before item 8 can carry it, and so can their
       reopens. The entries' sum is in R(mode) (item 6). The one exception is a sale stored before the carry rule and closed again
       after a reopen: its sum can stay outside R, and one new entry, not necessarily the last, can reach one
       increment or more (item 6). Copyable order.create rows are in the PR that made the carry rule.
     - **Per-entry basis: considered and rejected** (Front desk, 2026-11-26; #1368, #1364). Each entry would have
       carried the amounts it rounded, as an order.create v13 field and a `pos_orders` v23 field. Two reasons
       rule it out. First, the aggregate bound (item 6) is the check, and a basis would prove only the till's
       arithmetic. Second, it cannot explain entries stored before the carry rule. `units` on the wire (#1364) is
       not sent either: with the aggregate bound as the check, it adds nothing a server can check. A connector
       checks a closed sale's sum of live entries against R(mode) (item 6), not each entry against a basis; the
       stored-reopen exception above still applies.
  8. **A void re-derives what depended on the voided leg (#1477).** Amended 2026-11-28 (Front desk, Q1), verbatim:
     "yes to the selective re-derive (each entry records the leg it depended on; a void drops or recomputes only
     those). Refusing a void is off the table, as ruled on 24 Nov." Entries are created exactly as before. Only what
     they record changes, and what a void does with it.
     - **What an entry records.** An entry is the sum of its *parts*, one per rounding event on its leg. Each part
       records:
       - its kind: a settle (item 6, including a pick promoted to a settle), a carried pick (item 7) or a write-off
         (item 1);
       - its amount;
       - `dependsOn`, the legs it depended on.

       For a settle or a write-off, `dependsOn` is every leg that counted toward paid when the part was made. A
       carried pick's part depends on no other leg. Its amount is its leg's amount less its goods, and the
       latest-first refusal (item 6, widened under "The void" below) keeps it from outliving an entry it rounded
       against.
     - **The balance.** Every rule here reads the same two numbers. The balance B is the goods plus the live entries
       less the legs that count (`balanceDueMinor`). The unrounded remainder is B less the live entries: that is the
       goods less the counting legs, since every entry counts toward a remainder (item 7). When the remainder is
       positive, a settle's leg amount A is its rounded value, and the settle's part is A − B. When it rounds to 0 and
       B is positive, the write-off's part is −B. A re-run computes B and the remainder with the voided leg not
       counting and the re-run part not live; every other live part, carried picks included, stays in both.
     - **Where parts live.** Parts are sale state. The open sale and its parked draft keep them, so a park and resume
       keeps them. They never reach `pos_orders`, order.create, the receipt, the Z or the customer display. Each of
       those reads `cashRoundings` exactly as before. `cashRoundings` holds one entry per leg, the sum of its parts,
       and only where that sum is not 0.
       - An entry whose parts sum to 0 is no entry, so the 16-entry cap counts it as none. Its parts are kept, so a
         later void can bring back the part that remains. Example: a pick's +0.02 merged with a write-off's −0.02.
       - An entry with no parts is one part of unknown kind with no dependencies. This covers an entry read from a
         stored order on reopen, and one from a draft parked before this item. It clears with its own leg, as before,
         and no other void re-derives it. It is a known limit, alongside item 6's stored-reopen exception.
     - **The void.** A leg L is voided when it passes `cashVoidRefusal`. Amended 2026-11-29 (Front desk, #1477
       ruling): the refusal also applies when L carries a non-zero entry and a later live cash leg holds a non-zero
       pick or unknown part, even when that later leg's entry nets to 0. Under this item a merge is no longer
       permanent: a re-run can drop the write-off that netted the later leg to 0, and bring back a pick that was
       carried against L's entry. The refusal is the same `VOID_LATER_CASH_FIRST`, naming the later cash leg to void
       first.
       - *Witness* (increment 0.10, down; goods 1.06, 2.02, 2.09, 2.06, 2.03, 2.00, 2.07, 2.04, 2.01). L20 is a
         carried pick, 1.06 paid 1.00 (−0.06). L21 is a later carried pick, 2.07 paid 2.10 (+0.03). A −0.03
         write-off then nets L21 to 0, and voiding L20 would drop that write-off, bring back L21's +0.03 and leave
         the sum at +0.02, outside R. So the void of L20 is refused until L21 is voided.
       - *Known exposure.* A later cash leg that is locked (a reopened store order's leg) cannot be voided, so a
         refusal that names it cannot be unwound at the till. This is the same as today's refusal, and is not fixed
         here.

       Then:
       1. L's own entry clears, as before.
       2. In leg order, each part on another live leg whose `dependsOn` includes L is run again, using the rule it
          was made under:
          - **A settle** stays only if its leg amount A is still the rounded remainder. If so, its part becomes A − B
            and drops when that is 0. Otherwise it drops: the leg is now a part payment, and the next settle rounds
            the sale. A void only raises the remainder, so A is never more than the new rounded remainder.
          - **A write-off** stays only if B is still positive and the remainder still rounds to 0. If so, its part
            becomes −B. Otherwise it drops, and the sale is open again.
          - **A carried pick** is never touched.

       The same applies to any leg that stops counting, for example a pending leg that fails. A void never moves
       money: no leg's amount changes, so the drawer count is unchanged, and only the rounding line moves.
     - **Worked cases** (increment 0.05, nearest):
       - *The issue's scenario.* Goods 10.04. Cards pay 5.02 and 5.00, and a zero tap writes off −0.02 onto the
         second card. Voiding the first card re-runs the write-off: B is 5.04, which does not round to 0, so it
         drops. Cash of 5.05 then settles +0.01, and the sale closes with one entry of +0.01. Before this item it
         closed with −0.02 and +0.03.
       - *Merged to 0.* Goods 6.66. A pick of 3.33 is paid 3.35 (+0.02). A card pays 3.31, so B is 0.02, the
         remainder is 0, and a zero tap writes off −0.02 onto the pick's leg. The pick's entry nets to 0 and is no
         entry. Voiding the card drops the write-off (B 3.33, remainder 3.31), so the pick's +0.02 is back. A cash
         settle of 3.30 then adds 3.30 − 3.33 = −0.03, and the sale closes at 6.65, as item 7's example does.
       - *A void with no later close.* Goods 10.04. A card pays 0.01, then cash 10.05 settles (+0.02). Voiding the
         card re-runs the settle: B and the remainder are 10.04, and 10.05 is still its rounded value, so the part
         becomes +0.01. The sale stays closed at +0.01. Dropping the part instead would leave 10.05 against 10.04,
         with no rounding and 0.01 change.
       - *A carried pick, then a settle that depends on a voided leg* (Front desk, 2026-11-29). Goods 6.66. A pick
         of 3.33 is paid 3.35 (+0.02). A card pays 0.01, and cash settles 3.30 against B 3.32 (−0.02). Voiding the
         card re-runs the settle only. B is 3.33 and the remainder is 3.31, which still rounds to 3.30, so the part
         becomes −0.03. The pick's +0.02 is untouched. The sale stays closed at 6.65, and its sum of −0.01 is in R.
     - **What follows.** On a new sale with no carried pick, a closed sale carries at most one entry, and that entry
       is in R(mode): at most half the increment for `nearest`. A sale with carried picks carries one entry per pick
       plus the closing one, and their sum stays in R(mode), as item 7 allows.
     - **Tests.** The 15 rows of the #1477 investigation, plus the carried-pick case above, are copied into the repo
       spec. The issue's scenario is the lead test. Each row asserts:
       - the entries' count and sign;
       - their sum in R;
       - the order.create `cashRoundings`.

       The search test also checks that every live part holds after every void. Where a stored row's end entries
       change, the PR lists the row.
- **Consequences:** one-way: one pos_orders bump. Unrounded sales are unchanged on the wire at every order.create
  version. Item 8 adds no bump and no wire change: parts are draft state.

## ADR-095 Edit products in place: an optional, online `TallyConnector.productEdit?` that refuses conflicts (parity row 11)

- **Date:** 2026-11-28 · **Status:** Accepted (front desk ruling, 2026-11-28); amended 2026-12-08 by d9 (catalogue
  fields, front desk ruling, 2026-12-08) · **Relates to:** ADR-081 and ADR-093, the optional online surface model.
- **Context:** Parity row 11 asks for a cashier to correct a price or a stock count from the products screen. The
  products collection is replicated pull-only from the store, so a local write would be lost on the next pull, and
  a store value can move between the till's pull and the cashier's edit. Each platform keeps prices and stock its own
  way, so the contract has to say which one record a write touches and what happens when that record has moved.
- **Decision:**
  1. **Optional and online.** There is no local write: the till never touches replicated `products` documents.
     The cell shows the result's snapshot until the next pull. Without the surface, the products screen stays read-only.
  2. **Snapshot per target, read when the edit opens.** A key is present only when the product or variant binds to
     exactly one writable record for that field. The displayed value is not the writable value. Stock is the count
     on hand at one location, never the displayed “available” figure.
  3. **One field per call.** `from` is the value the edit opened on; `to` is the requested value. `decideProductEdit`
     checks the following in order. A resend runs the same table: finding `to` ends the call without a second write.

     | First matching condition | Decision |
     |---|---|
     | `to` is invalid for this field | Refuse: `invalid`. |
     | The fresh snapshot is `null` | Refuse: `not_found`. |
     | The field is absent from the fresh snapshot | `conflict`, with the fresh snapshot. |
     | The fresh field value equals `to`, including when `from` equals `to` | `already`, with the fresh snapshot; no write. |
     | The fresh field value equals `from` | Write; `saved` carries the store's values after the write. |
     | Otherwise | `conflict`, with the fresh snapshot; no write. |

     Prices are non-negative safe integers in minor units; a sale price may also be cleared with `null`. Stock is a
     safe integer and may be negative. The manage-stock switch can be set to `on` or `off`.
     A price change carries `basis`, the currency and tax basis it was opened on; a fresh price on any other basis is a conflict, even when its amount matches.
     A stock change carries `locationId` from the opening snapshot (or `null` without a location); a fresh count at any other location is a conflict.
  4. **No overwrite.** The desk ruled: "a conflict shows the fresh value and nothing else, no overwrite or retry-with-force anywhere in the API (keep it out of the types so nobody adds it later)".
     `already` is never rendered as "saved by you": nothing was written, and it does not prove an earlier send landed.
  5. **Stock.** The desk ruled: "stock is an absolute count with a store-enforced precondition, or it is not offered".
     A count typed as 12 means there are 12. Receiving stock is a different feature.
  6. **Price and manage-stock** use read, compare, then write. That leaves a window. Between the till's fresh read
     and its write, a person editing the same field in the store admin can land first, and the till's write then
     replaces it. The window runs from the till's fresh read to the store applying the write; on Medusa that spans the product read, the price-list and preference reads and the write itself, and for a product's name, status and categories only the product read and the write, because the category list is read first. It is accepted because only people change these fields: sales never
     move a price or the manage-stock switch.
     Manage-stock carries no location because it is a switch on the variant or product.
  7. **Who may edit.** The editor needs both the surface and the `editProducts` permission. The store still authorizes
     the write itself. `editProducts` is opt-in: a connector without `cashier()`, or a `null` cashier, never grants it; the other permissions keep allow-all in those cases.
  8. **Per platform, each its own way.** Each connector slice proves its own fields with fixtures and lists them here:
     - Medusa (slice C1): `basePrice` binds to exactly one rule-free default price in the till currency with an exact minor-unit amount;
       the bound price itself has no quantity bounds; other tiers are echoed untouched. A price whose rules or quantity bounds are missing from the read is never bound.
       Rules, tiers or a region preference that disagrees with the currency tax basis
       (exclusive by default) can leave it read-only. The write echoes every other default by id with its currency and quantity bounds, but no amount or rules:
       Medusa deletes omitted defaults, and releases before 2.22.1 dedupe by a hash of currency and bounds, not by id.
       A variant whose defaults share currency and bounds, counting a 0 bound as none, is read-only. It never sends price-list price ids, which the admin variant read includes without a marker.
       This shape is proven from 2.11.2 to 2.23.1, and the 2.23.2 snapshot of 27 Nov 2026, by running each release's own `updatePriceSets_` on the bodies this connector sends, but not yet on a live store.
       Releases 2.10.0 to 2.11.1 hash a 0 bound like none; the `||` key in `bind` covers them.
       Releases 2.0 to 2.9 use another write path that replaces the set and are unproven. Only the read-back compare protects them.
       The server reports no version, so every release is written to. Rerun the proof on every Medusa release the connector adopts.
       After the write, the connector compares every response price with the read, and the edited price with the amount sent; any changed, missing or new price fails the edit with `ProductEditPricesChangedError`, which names the price ids and asks for a check in the store's admin, without repairing anything.
       Because the echo is built from the fresh read, a default price an admin adds to the same variant inside the window is deleted by Medusa when the write lands.
       There is no sale price (a sale
       is a price list), stock (no store-enforced precondition), or manage-stock (disabling it unlinks inventory items).
       Also on a variant: `barcode` and `sku` (the variant's own; the inventory item's SKU is not touched). On the product: `name` (its title), `status` and
       `categories`, each its own request, checked against the product Medusa answers with. Proven with fixtures from the 2.21.0 code, not on a live store.
     - WooCommerce (slice C2): price, sale price and manage-stock through the plugin's existing push route with its
       base revision, never with `force`; no stock. On a revision conflict, compare the edited field in the fresh
       record with `from`. If equal, retry the write once with the fresh revision; if different, return a conflict.
     - Vendure: later, fixtures only.
     - Shopify: none.
  9. **Catalogue fields (amendment, 2026-12-08, parity VP-10.2n).** The product edit sheet adds five fields to the
     same surface: `name`, `sku`, `status`, `categories` and `meta`. Each is optional in the snapshot and follows
     d1 to d8 unchanged: no local write, one field per call, `from` and `to`, the d3 table, no overwrite, and the
     `editProducts` permission. A connector puts a key in the snapshot only for a field it can write to exactly one
     record of that target; an absent key means the field is read-only on that target. As in ADR-100 d2, the
     snapshot's `readOnly` may name an absent field with a reason in the connector's words, shown beside the
     read-only value. The desk ruled: "taxClass and JSON leave the change list. JSON stays the read-only tab." and
     "name, sku, status, categories, meta are optional fields, absent means read-only, each connector declares only
     what it honours."

     | Field | Target | Snapshot key | Change | Invalid when |
     |---|---|---|---|---|
     | name | product | `name: { value: string }` | `{ field: 'name'; from: string; to: string }` | `to` is empty after trimming |
     | sku | product or variant | `sku: { value: string \| null }` | `{ field: 'sku'; from: string \| null; to: string \| null }` | `to` is an empty string (clearing is `null`) |
     | status | product | `status: { value: string; options: { value: string; label: string; leavesTill: boolean }[] }` | `{ field: 'status'; from: string; to: string }` | `to` is not one of the fresh `options` |
     | categories | product | `categories: { ids: string[]; options: { id: string; name: string }[]; label: string }` | `{ field: 'categories'; from: string[]; to: string[] }` | `to` holds an empty or repeated id, or an id not in the fresh `options` |
     | meta | product | `meta: { values: Record<string, string>; locked: string[]; lockedPrefixes: string[] }` | `{ field: 'meta'; key: string; from: string \| null; to: string \| null }` | `key` is empty, has leading or trailing space, is in the fresh `locked`, or starts with one of the fresh `lockedPrefixes` |

     - **Check order.** The rows of d3 that need only the change run first. A check that needs the fresh snapshot
       (status and categories options) runs just before the write, after `already` and the `from`
       compare, as ADR-100's `decideOrderEdit` does with its status options. A resend after a saved change
       therefore answers `already`. `options` always include the current value. The meta `locked` and
       `lockedPrefixes` check is the exception: it runs on the fresh snapshot before the compare and before
       `already`, because a locked key is not in `values`, so a change with `to: null` would otherwise answer
       `already` for a key the store still holds. A locked or internal key is refused `invalid` whatever its
       `from` and `to`.
     - **name** is sent as the sheet built it: the sheet trims it before building the change. A variant target has
       no name and no categories, as in v2's variation form.
     - **status** uses the platform's own values and labels, as the order status does. It is a product field
       only: a variant's own status (WooCommerce variations carry one) is shown read-only. `leavesTill` marks a value
       the till's next pull removes the product for (WooCommerce: any value other than `publish`,
       `connectors/woocommerce/src/replication/products.ts:112`). The desk ruled: "a change that takes the product
       off the till (Woo non-publish) asks for confirmation in the sheet and says so in plain words before saving;
       conformance pins that the product then leaves the till on the next pull without an error." The core
       conformance suite has no pull, so that pin belongs to the first connector slice that sets `leavesTill`: its
       replication test saves such a status and shows that the next pull removes the product without an error.
     - **sku** is a product field only where the platform keeps a sku on the product (WooCommerce, for every
       product type). Where sku lives on the variant (Medusa, Vendure, WooCommerce variations) the key appears on
       the variant target. The desk ruled: "the sheet edits it on the variant row, never as a product field that
       silently writes nothing." A store that refuses the sku, such as a duplicate, answers
       `refused` with code `invalid` and the store's `message`.
     - **categories** compares `from`, `to` and the fresh ids as sets: order and the store's sort do not matter.
       `options` are the categories the connector can assign, with names, and `label` is the connector's own word
       for them. If a store fills an empty set itself (a default category), the saved snapshot shows what the
       store kept; each connector slice proves its own behaviour.
     - **meta** edits one key per call. `values` holds only keys that bind to exactly one string value. Every other
       key the store holds for the target is listed in `locked`: repeated keys, non-string values, and keys the
       platform treats as internal. `lockedPrefixes` names the platform's internal pattern, so a key the product
       does not hold yet is refused too (WooCommerce: `['_']`, the convention the connector's order-meta push
       already follows at `connectors/woocommerce/src/commands/transport.ts:251-252`). The sheet trims `key`
       before building the change. A key in neither list and with no locked prefix compares as `null`, so
       `from: null` creates it and `to: null` deletes it. A `locked` key is never written.
     - **taxClass is not offered.** Medusa has no product tax class (tax is set by tax-rate rules), and a tax class
       changes the tax on every later sale.
     - **JSON** stays `RecordTabs`' read-only tab, last after the host's tabs, as v2's record dialog has it.
     - **The sheet** follows v2's product edit modal for taste. The desk ruled: "v2 is the taste reference, not a
       parity list, and nothing v2 offers is removed from what the sheet can show." So every field v2's modal shows
       is shown: the writable ones from the snapshot, the rest read-only from the stored product (for example tax,
       barcode and the variations count, and meta entries in `locked`, in the meta group as v2 shows them). Each
       field saves on its own explicit action; v2's auto-save writes its local database, which d1 forbids.
     - **Per platform.** Each connector adds these fields in its own slice, with its own fixtures, under d8. Medusa
       never removes a product on pull (`connectors/medusa/src/replication/products.ts:97`), so its statuses carry
       `leavesTill: false`. Vendure reads collections today (`connectors/vendure/src/traits/product.ts:209-212`);
       writing them waits for its fixtures. Shopify: no write path, so every field is read-only and there is no
       connector work (paused).
     - **Slices.** S0 this amendment; S1 core types, `decideProductEdit` and the conformance suite; S2 the
       `@tallyui/pos` edit controller; S3 the `ProductEditSheet` component and its docs page; S4 the demo and e2e.
       Each slice adds only these fields and no other field type.

## ADR-096 Display token renewal: an optional `DisplaySignalling.renew?` with a short overlap (amends ADR-085 d4, d6)

- **Date:** 2026-11-28 · **Status:** Proposed (one-way). The frame is the front desk's ruling on medusapos #684(d),
  2026-11-28: a display token may expire only once the seam has a renew call. The overlap rules in 3 to 5 are this
  ADR's. · **Amends:** ADR-085 decision 4 (tokens) and decision 6 (pruning) · **Relates to:** #684, medusapos #684(d)
- **Context:** ADR-085 gives each paired display a token that never expires; only 30 days unseen prunes it. A plugin
  that wants tokens to expire (medusapos: 30 days from issue) needs a way to replace a live token without asking the
  cashier to pair again. Replacing a token is the risky step: if the answer that carries the new token is lost, the
  display must not be stranded, and a copied old token must not keep working.
- **Decision:**
  1. **Optional seam call.** `DisplaySignalling.renew?(dctx, token): Promise<{ token; expiresAt }>`, display side,
     gated by the token like every display call. It is optional: a connector without it keeps today's behaviour, and
     the display client only renews when the call exists. A plugin that expires tokens must implement it.
  2. **Lifetime.** Each token, from `collect` or from `renew`, has its own expiry, set by the plugin, at least 2 days
     after it is issued. `renew` returns it as `expiresAt`, ISO 8601, so a client that renews once a day keeps a
     margin; `collect` returns no expiry, so the client renews right after it (item 7).
     The reference server uses 30 days. A call with an expired token is `token_refused` and revokes nothing; the
     display pairs again, and its row stays until the till forgets it or pruning removes it.
  3. **One successor, a short overlap.** `renew` with the display's current token issues a new token (128 bits,
     base64url, stored only as its SHA-256 hash) and makes it current. The old token becomes *superseded*: it keeps
     working for every token call during a short overlap, so a request already in flight, or a lost answer, does
     not strand the display. The overlap is at least 60 seconds and at most 10 minutes; the reference server uses 5
     minutes. Renewal does not extend the overlap. The superseded token works until its overlap ends or the current
     token is itself renewed, whichever comes first. A server may refuse to renew the current token while its
     predecessor is inside the overlap, dropping nothing; a server that remembers may instead drop the display when
     that predecessor is next presented. The overlap governs a superseded token: reaching its own
     expiry does not end the overlap early.
  4. **A lost answer.** `renew` with the superseded token, inside the overlap, while its successor has never been
     presented, issues a fresh successor in place of the unseen one, which is refused from then on. This is the only
     way a token is renewed twice.
  5. **Reuse is revocation.** The display is dropped (its row, every token hash it holds and its snapshot, as `forget` does),
     and the call gets `token_refused`, when:
     - the superseded token is presented after its overlap, by any token call (`claim` is not a token call: it is
       gated by the code, and a superseded token there neither moves nor revokes the display); or
     - `renew` is called with the superseded token after its successor has been presented.

     The cashier then pairs the display again. A server may also remember each superseded token, a replaced unseen
     successor included, until that token's own expiry, and drop the display when one is presented; the reference
     server does this, and plugins should. A server that remembers bounds the set for each display: room for at least
     two entries per day of token lifetime; when it is full the display is dropped, and it never forgets the oldest
     entry to make room. A server that keeps only one generation back treats an older token as
     unknown. Both answer `token_refused`, and the display client tolerates either: a dropped display shows the
     pairing screen and pairs again, never retrying in a loop.
  6. **Refusals say nothing.** Expired, superseded-after-overlap, unknown and forgotten tokens all give
     `token_refused`, so a caller learns nothing about which case it hit. Every successful `renew` is a token call
     and updates `lastSeenAt`. `claim`'s move (ADR-085 d5) matches the current token only.
  7. **The display client** renews right after `collect`, once at start when it holds a token, and again before half
     of the time left to `expiresAt` has passed, at most 24 hours apart. The client never renews a token within 10
     minutes (the longest overlap) of the renew that issued it, the start renew included, and it adopts only the
     answer to its latest attempt. It saves the new token before using it. If the save fails, it
     uses the new token from memory, as ADR-085 d5 holds a device key it could not save, and retries the save; once
     it has used the new token it never presents the old one again. One renew is in flight at a time, and the client
     retries a renew with no answer between 30 and 50 seconds after sending it, so the retry lands inside the
     shortest overlap. A `token_refused` for a token the
     client no longer holds is ignored. (Slice B, its own PR.)
  8. **Conformance.** `displaySignallingContract` checks 1 to 6 whenever the implementation has `renew`, against the
     floors above (60 seconds, 10 minutes, 2 days), never against the reference server's own values. The cases
     accept a server that keeps one generation back and a server that remembers more.
- **Consequences:** Adding `renew?` is additive, so core takes it as a minor. A display that is offline for longer than
  the overlap, just after the server applied a renew whose answer it never received, must pair again; the overlap is
  kept short on purpose. Rotation detects a copied superseded token: presenting it after its overlap revokes the
  display, and so does presenting it, once a later renew has replaced it, at any time before its own expiry on a
  server that remembers it. A copied
  current token is caught only when the real display presents a token the server still remembers. On a server that
  keeps one generation back, a thief who renews twice holds the pairing, and keeps receiving the till's snapshots,
  until the cashier forgets that display. Two residual cases also make a display
  pair again without an attacker: a renew the network delivers after its own retry's successor was presented, which
  the server cannot tell from theft; and a display restarted, inside or after the overlap, after it used a new token
  that it held only in memory, or one restarted before the save of a renewed token finished, since its start renew
  waits 10 minutes. The Medusa connector calls
  `POST /tally/v1/display/renew` with the token in the header, as the other display calls do; the medusapos plugin
  adds the route and turns on expiry only at the release that carries slice B.

## ADR-097 Refund tax: a till refund records its tax by rate, and the Z takes it off that rate

- **Date:** 2026-11-29 · **Status:** Accepted (front desk: batch 6, 2026-11-22; batch 8, 2026-11-23; rulings of
  2026-11-29) · **Relates to:** ADR-080 and its amendments (till refunds), ADR-070 (strict payloads: the refund's tax
  is not on the wire), ADR-078 3a (the opener that migrates a collection), ADR-094 (the Z's cash rounding line, whose
  shape the unassigned figure follows), ADR-090 ruling 38 (the Z's store-paid tax note). WCPOS v2 is the reference for
  features and taste.
- **Decision.** Front desk, 2026-11-22 (batch 6), verbatim: "D1 yes: PosRefund.tax and pos_refunds v0→v1 identity
  migration, one-way, READY with the diff and a migration test on a v0 fixture. D2 changed: derive the per-rate figures
  from the refunded lines' own tax rows (exact per line, quantity-proportional within a line with the leftover cent
  rule the order builder uses), not a proportional split of the order; taxMinor alone only when the lines carry no tax
  rows. The Z's per-rate table must stay right after a partial mixed-rate refund, so add that test. D3 changed: a
  shipping refund records its tax by the same per-line rule when the shipping line carries tax rows; adjustment
  refunds record none, with the Z note; store-recorded refunds stay amount-only. Add an ADR for refund tax covering
  D1-D3."

  Front desk, 2026-11-23 (batch 8), verbatim: "Q1 accepted as recommended (optional taxLines on StoreOrderLine and
  StoreOrderCharge, used when present; single-rate order takes the line tax whole; otherwise unassigned; Woo fills rows
  in the next PR; FYI to medusapos and vendurepos), with one addition: unassigned refund tax is its own figure in the
  closure data, so rates minus assigned refund tax minus unassigned equals total tax on the Z, and a test proves that
  sum on a partial mixed-rate refund with no rows. The ADR records the fallback order. Q2 yes, as the 3.7.0 precedent.
  Q3 (a): "Refund tax is shown by rate for returned items and shipping only. Adjustment refunds, and refund tax with no
  recorded rate, are listed separately." (it must be true: the unassigned figure is shown, per Q1)."

  Front desk, 2026-11-29, verbatim: "Q1 yes, as a fix: apportion against the basis priceRefund uses (soldTaxMinor when
  present), fixture with sold figures, and a test that the per-rate rows sum to priceRefund's tax share on a Medusa
  line. Q2 yes: d7 stands, drop the report part; ship PosRefund.tax + v1 migration + Z per-rate refund rows; backlog
  line "refunds on the report's tax rows = d7 amendment". Q3 yes: store refunds stay amount-only; backlog line."

  Front desk, 2026-11-29 (after the re-derive), verbatim: "Q1 yes, Sainte-Laguë over the cumulative refunded tax, each
  refund recording the difference from what earlier refunds recorded. Fixed tie-break (lowest row index), and a
  property test over 3+ rows and random refund sequences: no negative per-rate figure in any refund, each refund's rows
  sum to its tax, a full refund lands exactly on the sold rows, and 1–2 rows match the largest-remainder figures. Your
  7-over-1/3/3 case as a named fixture. Amend the ADR line that named largest remainders. Q2 yes: no tax recorded when
  shippingLines is absent or the shipping amount is out of range, so the Z flags it. Test both. Q3 yes, your wording as
  written." The Q3 wording: "Refund tax is shown by rate for returned items and shipping. Refund tax with no recorded
  rate is listed separately; adjustment refunds and older refunds are in the refund total only."
- **Details:**
  1. **The rule** (`refundTaxOf`, `packages/pos/src/refund/refund-tax.ts`). A refunded line's tax basis is
     `soldTaxMinor` when present, else `taxMinor`, as `priceRefund` prices it (2026-11-29 Q1). Its tax goes to a rate
     in this fallback order (batch 8 Q1):
     1. **The line's own rows.** When the line's `taxLines` amounts are whole, not negative and sum to the basis, the
        line's cumulative tax for the quantity refunded so far (quantity-proportional, half up) is apportioned over
        the rows by Sainte-Laguë (highest averages, divisors 1, 3, 5, …, ties to the lowest row index), before and
        after this refund. Each row takes the difference, so repeated partial refunds of a line sum to its tax
        exactly. Sainte-Laguë is house-monotone, so no refund records a negative figure on a rate. Largest remainders,
        named here first, is not: a quantity-5 line with tax 7 over rows 1/3/3, refunded 2, 1, 1 and 1, recorded −1 on
        a rate (2026-11-29 re-derive; test RT13). On one or two rows the two methods give the same figures (RT12).
     2. **A single-rate order.** Otherwise, when the order's own rows (`orderTaxLines`) are all one rate, the line's
        whole tax share goes to that rate.
     3. **Unassigned.** Otherwise the tax counts in `taxMinor` and in no row.

     Shipping (D3) takes a share of the shipping lines' tax in proportion to the amount refunded, cumulative against
     the shipping refunded before, and then follows the same fallback order over the shipping lines' rows. Its net is
     split over the shipping lines the same cumulative way, by Sainte-Laguë on each line's total, so a full shipping
     refund lands each rate's net on its line (second re-derive, 2026-11-29; RT16, RT17, RT19). When a shipping amount
     is refunded but the shipping lines are absent, the amount is outside what is left to refund, or a shipping value
     is negative or not a whole number of minor units, `refundTaxOf` returns no tax at all, so the record has no `tax`
     and the Z flags it (2026-11-29 Q2; RT18, RT20). An adjustment carries no tax.
  2. **Storage (D1).** `pos_refunds` moves to schema version 1 with an optional `tax: { taxMinor, rates? }` and an
     identity migration. The collection opens through `addPosRefundCollection(db)`, built on the ADR-078 3a opener.
     `posRefundCollection()` throws, naming the new opener (batch 8 Q2). `submitOrderRefund` takes an optional `tax`
     and records it when an attempt is first written: a resend of the same envelope keeps it, and a new envelope that
     replaces a rejected or unsent attempt records its own call's `tax`, or none. The migration test runs on a v0 record in memory storage.
  3. **The form.** `RefundForm` computes the tax and calls `onConfirm(value, { tax })`. It takes optional
     `shippingLines` and `orderTaxLines`. `extra.tax` is absent when `refundTaxOf` records none. `RefundFormValue`, the
     wire payload, is unchanged, and the caller passes `tax` to `submitOrderRefund`.
  4. **The Z.** In `writeClosure`, each counted refund's rates come off the session's `tax_rates` rows. A rate is
     matched first by code and rate, then to the one row at that rate, and otherwise becomes a new row. Rows may go
     negative, because a refund counts in the session it was made in.

     `breakdowns` gains three keys, each present only when set:
     - `refunds_tax_minor`, the sum of the counted refunds' `tax.taxMinor`;
     - `refunds_tax_unassigned_minor`, the part of it with no rate, which is its own figure (batch 8 Q1);
     - `refunds_tax_partial`, set when a counted refund has no `tax`, a non-zero `adjustmentMinor` or an unassigned
       part.

     On the Z, Σ `tax_rates[].tax_minor` − `refunds_tax_unassigned_minor` = the session's sales tax −
     `refunds_tax_minor` (test B8, on a partial mixed-rate refund with no rows).

     The Z document carries `refund_tax_note` (`REFUND_TAX_NOTE`, the 2026-11-29 Q3 wording, which replaced batch 8
     Q3 (a)) when the flag is set.
     It shows the unassigned figure as `refund_tax_unassigned`, under TallyUI's own label key
     `reports.document.refund_tax_unassigned`, which the WCPOS server template does not have. `ClosureSheet` shows the
     note.
  5. **Not done here, backlog lines** (2026-11-29 Q2 and Q3):
     - "refunds on the report's tax rows = d7 amendment"
     - "use store refund lines' tax when present"

     Each connector fills `taxLines` in its own lane: WooCommerce in its next PR, with an FYI to medusapos and
     vendurepos (batch 8 Q1).
- **Consequences:**
  - The `pos_refunds` migration is one-way: an app on this release cannot be rolled back onto version 0 data.
  - A refund recorded before version 1 has no `tax`. Its tax stays out of both the rates and the unassigned figure,
    and the Z only flags it with the note.
  - A refund whose sale was made in an earlier session takes its tax off this session's row for that rate. That row
    can go negative.
  - The note shows whenever a counted refund carries an adjustment, including the cash rounding share that a final
    refund returns through `adjustmentMinor` (ADR-094 item 4). An `order.refund` v2 refund carries that share as
    `cashRoundingMinor` instead (ADR-080 amendment 4), so the note shows for it only on goodwill, and the closure
    takes that share off `cash_rounding_minor` (TallyUI#1531).
  - A refund that returns shipping with no shipping lines records no tax, like a refund made before version 1. The
    note's "older refunds" is meant to cover both.
  - Sainte-Laguë starts each row from a proven lower bound of its share, ⌈(w·(2T − n) − W) / 2W⌉ for weight w of W
    total, T units and n rows, so at most n units are left to hand out by highest average, whatever T is. It gives
    the same figures as handing out every unit in turn (AS1; desk read, 2026-11-29). The earlier unit-by-unit loop
    froze the refund form on a zero-decimal currency's tax.

## ADR-098 Keyboard shortcuts: `shell/shortcuts` in components, v2's eight chords, rebindable with fixed conflict rules

- **Date:** 2026-11-30 · **Status:** Accepted (front desk ruling, 2026-11-30) · **Relates to:** vendurepos row 21a.
  The proposal is `~/agent/handoff/tallyui-shortcuts-proposal-2026-11-30.md`. WCPOS v2's `extensions/hotkeys`
  (wiki `architecture/client/commands.md`) is the reference for the chords and their behaviour.
- **Decision.** Front desk, 2026-11-30, verbatim: "Shortcuts proposal ruled by the desk (30 Nov): approved as
  written, build PR 1 after row 527. 1. Home: @tallyui/components, shell/shortcuts, pure parts as plain functions.
  Name "shortcuts" agreed. 2. Rebinding: yes, the controlled `bindings` prop and resolveBindings go in PR 1, since the
  conflict rules are the part that is costly to add later. No persistence in TallyUI; the app owns it. 3. Defaults:
  v2's eight chords, matched on event.code. 4. Row 21a is done at PR 1 plus PR 2 (the block while a dialog is open,
  and the cart and checkout chords), released, with vendurepos wiring them. PR 2 must not ship without
  useShortcutBlock: Alt+P behind an open refund or payment form is a money bug, so test it. PR 3: the help sheet yes,
  after PR 2; the recorder waits until an app asks for a settings screen. Scope guard: nothing beyond the proposal; no
  native keyboard module; Escape handlers stay where they are. Both PRs are two-way and additive: merge on green with
  your one review. Add an ADR line for the name and the conflict rules."
- **Details:**
  1. **The name is "shortcut"**, not "command": core's `CommandEnvelope` and `CommandType` already mean commands sent
     to the server.
  2. **The conflict rules.** These live in `resolveBindings`, a pure function in
     `packages/components/src/shell/shortcuts/resolve-bindings.ts`.
     - A chord needs Alt, Ctrl or Meta, so a bare key never fights the scanner wedge or typing. An unparsable chord
       is `invalid`.
     - A chord using Ctrl or Meta with W, T, R, L, N or Q, or any chord on Tab, is `reserved`.
     - A refused override falls back to the action's default chord. A refused default leaves the action unbound.
     - Overrides beat defaults. An override that takes another action's default chord unbinds that action
       (`displaced`).
     - Two or more overrides on one chord bind none of them (`duplicate`), and the same holds for two defaults with
       no override.
     - An override for an id nothing defines is `unknown`.
     - `null` unbinds an action, with no conflict.
     - The provider reports each conflict once through `onConflict`, when it first appears in a resolution.
  3. **Running.** While the provider is enabled on web, there is one `window` keydown listener.
     - A chord runs only while a mounted `useShortcut` holds its id; otherwise nothing is prevented.
     - A run calls `preventDefault`, never `stopPropagation`.
     - A press whose previous run has not settled is dropped.
     - Dead keys and composed characters are left alone inside fields.
     - Native adds no listener.

## ADR-099 order.create v14: a custom line's virtual and downloadable facts, behind a per-fact `customLineFacts` trait (parity D6-2)

- **Date:** 2026-12-02 · **Status:** Accepted (front desk ruling, 2026-12-02). **Relates to:** ADR-070 (strict payloads,
  field kinds); ADR-075 (custom lines, v5); ADR-090 (`order.update` carries the create payload); ADR-092 (the v12
  pattern: sent only when needed, downgrade shown); parity row 397 (Tally Woo misc product). The draft and its
  research are `~/agent/handoff/tallyui-vets/2026-12-02-adr-099-d6-2-draft.md` and
  `~/agent/handoff/tallyui-vets/2026-12-02-d6-2-downstream.md`, read against WCPOS 2.0.4 and WooCommerce 11.3.1.
- **Ruling.** Front desk, 2026-12-02, verbatim: "Fable read of ADR-099: accepted as drafted (per-fact trait, true-only
  keys, hidden without the trait, downgrade shown as not sent, conditions 1 and 2). Record it in DECISIONS.md with this
  ruling quoted. One addition: the My Account › Downloads residual goes in the Woo dev-store proof as an explicit
  screenshot, since v2 does the same it is accepted, not fixed." And on sequencing: "no dark schema bump. Sequence
  instead: 1. The 22 Nov hold on Woo carriage of order.create 9–12 is lifted today. Run it as its own lane: one PR per
  version, 9 up to 13, each with a dev-store proof that the WCPOS plugin as released (2.0.x) honours what the version
  carries, and a golden fixture. Scope guard: connector-side mapping only. If any version needs a change in
  woocommerce-pos or -pro, stop at that version and send me the exact gap: additions to the core plugin for TallyUI
  are Paul's call, not mine. Codex writes each PR from your spec; no additions beyond the version's fields. 2. D6-2
  (pos_orders 26, order.create 14, schema-and-wire plus the Woo mapping of d7 and the host wiring) is built when
  carriage reaches 13, so it ships lit on Woo. Until then the parity row reads "waiting on Woo carriage (lane open)",
  not "not reachable". Medusa and Vendure do not declare the trait; no emulation."
- **Context.**
  - v2's Misc product dialog offers Virtual and Downloadable. D6-1 (ChargeForm rows behind props) carries them in the
    form. Nothing carries them on the wire yet: `custom` is closed (`order-payload-shape.ts`, and `custom` in
    `pos_orders` has `additionalProperties: false`).
  - WCPOS honours both since v1.9.0. For a `product_id` 0 item, `order_item_product` builds a synthetic
    `WC_Product_Simple` from the `_woocommerce_pos_data` item meta and calls `set_virtual(true)` and
    `set_downloadable(true)` (`woocommerce-pos:includes/Orders.php:828-833`). It does so on every read of the item,
    not only at create.
  - The Woo transport caps order.create at 5 to 8 (`connectors/woocommerce/src/store-settings.ts`), so a v14 field
    reaches Woo only after the carriage of 9 to 13 is built (the ruling's lane).
- **Decision.**
  1. **Version 14** is 13 plus two optional custom-line facts, `custom.virtual?: true` and `custom.downloadable?: true`.
     - Only `true` is sent; absent means not. WCPOS reads them with `! empty()`.
     - Both are informational in `field-kinds.md` terms: no figure depends on them.
  2. **The trait.** `ServerCapabilities.customLineFacts?: { virtual?: true; downloadable?: true }`.
     - It is per fact: a platform declares only what it honours.
     - It is parsed once in `parseInfoCapabilities`.
     - The Woo connector declares it only when its own order.create cap reaches 14.
     - Medusa and Vendure do not declare it (ruling).
  3. **Sent only when needed** (ADR-092 d2). The till sends 14 only for a sale whose custom line carries a fact, when
     the cap allows 14 and the trait lists that fact. Every other sale is sent byte for byte as today, and the v3 to
     v13 golden fixtures stay as they are.
  4. **Hidden without the trait, never dropped silently.**
     - The host passes ChargeForm's `virtual` and `downloadable` props only for the facts the trait lists, and only
       when the cap allows 14.
     - `useSale.addCustomLine` refuses an unlisted fact, with a refusal string.
     - If the trait or the cap is gone by send time, the sale downgrades as ADR-092 d3 does: it is sent at 13 or lower
       without the facts, the stored facts are kept, and the order view marks them not sent.
  5. **Server checks.** `precheckCommand` refuses either key below 14. `payloadShapeErrors` accepts only the literal
     `true`, and only on a custom line.
  6. **Storage.**
     - `pos_orders` goes to 26 with an identity migration through `addPosOrderCollection`.
     - `order_drafts` takes no bump, because its `data` is JSON. The builder's `LineItem` and the draft restore carry
       the facts, and `finalize.ts` copies them into `custom`.
     - `ORDER_CREATE_MAX_VERSION` becomes 14.
  7. **Woo mapping.** The two keys go into the `_woocommerce_pos_data` JSON beside `price`, `regular_price` and
     `tax_status`, and nowhere else.
  8. **`order.update`** carries the facts through the wrapped create payload once a transport implements it. A future
     Woo update transport reuses d7.
  9. **Out of scope:** categories (D6-3, deferred).
- **Downstream effect per connector.**

  | Fact | WooCommerce (WCPOS ≥ 1.9.0) | Medusa | Vendure |
  |---|---|---|---|
  | virtual | **Shipping:** no change on the POS path. REST create never calls `needs_shipping`, and shipping comes only from `shipping_lines`. Later readers of `$order->needs_shipping()` see "no shipping" for the item, which is the intended meaning. **Tax:** none; the location comes from order meta or the store base, and the rate from tax status and class. **Stock:** none; `product_id` 0 is skipped. | Not declared (ruling) | Not declared (ruling) |
  | downloadable | **Shipping, tax, stock:** none. **Status:** none; the plugin sets the gateway status (default `completed`). **Downloads:** none granted, since the synthetic product has no files. **Residual:** `has_downloadable_item()` is true, so My Account › Downloads may list the order with no files. v2 behaves the same: accepted, shown as a screenshot in the dev-store proof. | Not declared | Not declared |
  | Till | No till figure reads either fact. | same | same |
- **Conditions.**
  1. No connector declares a fact until its server honours it the platform's way, proven on a dev store. For Woo that
     proof includes the Downloads screenshot.
  2. Before any connector declares the trait, the order view's "not sent" display covers the two facts.
- **Consequences.**
  - The change is one-way: `pos_orders` 26 and order.create 14.
  - It is built only after the Woo carriage reaches 13, as one schema-and-wire PR plus the Woo mapping (d7) and the
    host wiring, so it ships lit on Woo.
  - Until then, the parity row reads "waiting on Woo carriage (lane open)".
- **Evidence to come with the PRs.**
  - A v14 golden fixture, with v3 to v13 unchanged.
  - Prechecks that refuse each key below 14, and any value other than `true`.
  - The flag-off refusal in `addCustomLine`.
  - A draft round trip that keeps the facts.
  - A downgrade that keeps the stored facts and shows them not sent.
  - The 25 to 26 identity migration.
  - Owner mutations M13 (accept at v13), M14 (drop the trait gate) and M15 (write `virtual` outside
    `_woocommerce_pos_data`).

## ADR-100 Edit a stored order's fields: an optional, online `TallyConnector.orderEdit?` that refuses conflicts (parity D4a)

- **Date:** 2026-12-03 · **Status:** Accepted (front desk ruling, 2026-12-03). **Relates to:**
  - ADR-081 (store orders are read online and never stored);
  - ADR-090 (`order.reopen` and `order.update`: the outbox whole-state checkout of a reopened sale);
  - ADR-095 (`productEdit`: one field per call, from/to, conflict refused, no force; the pattern copied here);
  - the parity row for the order detail Edit tab (`docs/v2-parity/PARITY.md:631`).

  The draft is `~/agent/handoff/tallyui-vets/2026-12-03-d4a-adr-draft.md`. The vet that asked for it is `~/agent/handoff/tallyui-vets/2026-12-02-d3-d4-order-json-edit.md` (§3, §5 ruling 5).
- **Ruling.** Front desk, 2026-12-02: the stored-order write path gets its own ADR before any host wiring.

  Front desk, 2026-12-03, after reading §A in full, verbatim: "Accepted, C1 to C7 as recommended. A stored-order edit is its own online orderEdit surface, one field per call, compare-and-set, never forced and never queued; order.update stays ADR-090's outbox command. The till writes no audit note; a Woo note for address or customer-note edits is a fork-only plugin gap and not built now."

  It added two conditions, recorded as Conditions 4 and 5 below. C1 to C7 are the draft's §C:
  - C1: a new surface, not a widened order.update.
  - C2: keep the cashier's text and address draft on a conflict.
  - C3: the Medusa status and customer rows wait.
  - C4: Vendure addresses wait.
  - C5: the Woo status row only from a pushable status, never to pos-open.
  - C6: no new permission.
  - C7: no note from the till.

- **Context.**
  - **v2's Edit tab**, in monorepo `packages/core/src/screens/main/orders/edit/form.tsx`:
    - Fields: the customer, the customer note, billing and shipping, plus currency, meta_data and tax_ids (:97-105). Status is a separate form (:107).
    - Fields autosave (:212-225). Changing the customer is one compound write: customer_id, billing, shipping and tax_ids together (:395-435).
    - Payment is locked (:663-676).
    - The status select is disabled unless the current status is pushable (:493-500, :589). Before writing, it re-checks `allowedOrderStatuses` against the latest record, and an unchanged status writes nothing (:239-256).
    - `allowedOrderStatuses` hides Cancelled while captured money can still be refunded (monorepo `packages/order-math/src/payments/derive.ts:113-127`).
    - The Edit tab is not offered to free users (`modal.tsx:25,47`).
  - **v2 is local-first:**
    - It patches its local order and queues a push (monorepo `query/src/mutations/resident.ts:417-471`). The push waits up to 45 s (`push-record.ts:22,50-56,93-95`). If the push is refused, the form reverts and shows a toast (`form.tsx:357-376`).
    - Offline, the write stays queued and the form says it is still sending (`write-drain-lane.ts:377-378`; `form.tsx:353-358,383`).
    - On a 409 it rebases blindly once, with no field compare (`create-rxdb-sync-engine.ts:623-639`; `drainMutationQueue.ts:1104-1125`). A second 409 parks the row as `conflicted` (:641-693).
    - v2's client writes no order note of its own.
  - **WCPOS 2.0.x receives the write** at `POST wcpos/v2/push/orders` (`woocommerce-pos:includes/API/V2/Write_Controller.php:115-125`), which forwards it as a `PUT wc/v3/orders/<id>` (`Order_Writer.php:116-118`). The endpoint:
    - answers 428 when `baseRevision` is missing (:470-477);
    - answers 409 `woo_rxdb_sync_conflict` with `current`, `currentRevision` and `differs` when the revision is stale (:492-497, :816-825); the revision is a canonical hash (`Order_Serializer.php:340-347`), and the compare and the write run under a per-record lock (:183-192, :483);
    - accepts only the statuses pos-open, pending, on-hold and cancelled (`Pushable_Document.php:36`); any other status answers 422 `wcpos_status_not_pushable` (:90-112);
    - gates money-sensitive keys, including status, customer_id, billing and shipping (`Order_Writer.php:42`, `money_gate` :782-807);
    - writes the note "Customer changed from … via WCPOS." on a customer change (`includes/Services/Order_Notes.php:139-147`, called at `Order_Writer.php:865` at v2.0.5, and at `Order_Writer.php:841` at v2.0.3 and v2.0.4), on every supported version. No note is written for an address, customer-note or meta edit.
  - **TallyUI today:**
    - `StoreOrder` is "read online (ADR-081); never stored by the till" (`packages/core/src/types/orders.ts:73-126`). It carries `revision?` (:90-91) and the platform's own `status`, but no note and no addresses.
    - The only order writes are the outbox commands. `order.update` v1 is the whole order.create payload plus `orderId`, `baseRevision?` and `createVersion` (`packages/core/src/types/commands.ts:93-100`).
    - `order.update` exists only for a reopened sale's checkout (ADR-090 d4), is driven by `pos_orders` rows (`packages/pos/src/outbox/order-outbox.ts:59`), and is refused with `payment_in_motion | reopen_required | revision_conflict` (`commands.ts:102`).
    - No connector writes a single field of a stored order. The Woo connector's settle path already sends a partial `push/orders` update with a `baseRevision` (`connectors/woocommerce/src/commands/settle.ts:152-153`) and reads `current` and `currentRevision` back from a 409 (`settle.ts:21,26-53`).
  - **Medusa 2.21** has `POST /admin/orders/:id` (`AdminUpdateOrder`, `@medusajs/medusa/dist/api/admin/orders/validators.js:108-114`):
    - It accepts only email, shipping_address, billing_address, locale and metadata. There is no customer_id.
    - It refuses a canceled order and a change of address country (`core-flows/dist/order/workflows/update-order.js:34-49`; `order-validation.js:11-15`).
    - It records each changed field as an order change, with `created_by` and the old and new values (`update-order.js:131-201`).
    - Changing the customer is a separate transfer flow (`AdminTransferOrder`, `validators.js:97-102`). Not proven here.
    - There is no order-note entity.
    - Its statuses are pending, completed, draft, archived, canceled and requires_action (`utils/dist/order/status.js:14-35`). Cancel and complete are their own workflows, with rules on fulfilments (`cancel-order.js:38-48`; `order-module-service.js:1749-1788`).
    - `Order.version` exists (`order/dist/models/order.js:34`), but no update takes a precondition on it.
  - **Vendure 3.7** has no `updateOrder` (`@vendure/core` `admin-api/order.api.graphql`). What it does have:
    - `setOrderCustomer` (:25) writes an `ORDER_CUSTOMER_UPDATED` history entry naming the administrator (`order.service.js:420-453`).
    - `addNoteToOrder` (:15).
    - `transitionOrderToState` (:18) and `cancelOrder` (:12), which follow the order process (`default-order-process.js:56-114`).
    - Addresses on a placed order change only through `modifyOrder` in the `Modifying` state (:30; `order-modifier.js:327-329`).
    - There is no version precondition.
  - **So each platform has its own shape.** One whole-order "update" would force Woo's shape on Medusa and Vendure (Paul, 2026-10-07).

- **Decision.**
  1. **A new optional online surface, not a widened `order.update`.**
     - `TallyConnector.orderEdit?: OrderEdit` sits beside `productEdit?` (`packages/core/src/types/connector.ts:519-523`).
     - `order.update` keeps its ADR-090 meaning: the outbox command that re-sends a reopened sale's whole state. Its v1 shape does not change.
     - An Edit-tab edit is not an outbox command and does not travel the batch route.
  2. **The writable fields are a declared capability, with two levels.**
     - `OrderEdit.fields: readonly OrderEditField[]` is static per connector and store protocol. The Edit tab never shows a row that is not listed.
     - `read(context, orderId)` returns an `OrderEditSnapshot`. A field's key is present only when that field can be written on this order right now. When it is absent, the row shows the value read-only, with a reason in the connector's words.
     - The fields: `customerNote` (string), `customer` (`{ id: string | null; label: string }`, where null is a guest), `billingAddress` and `shippingAddress` (`OrderAddress`, `commands.ts:512-523`; Woo billing adds `email`), and `status` (`{ value: string; label: string; options: readonly { value: string; label: string }[]; unavailable?: readonly { value: string; label: string; reason: string }[] }`, where the options are what the connector will accept from the current value, and `unavailable` names targets it will not take now with the reason the cashier sees, such as Cancelled while money is held; amended 3 Dec 2026).
     - The snapshot carries the connector's own opaque `revision?`, which the core never reads.
  3. **One field per call, compare-and-set, no force** (ADR-095 d3 and d4, taken whole).
     - `update(context, orderId, change)` takes `{ field, from, to }` and returns:
       - `saved` with the fresh snapshot;
       - `already`;
       - `conflict` with the fresh snapshot;
       - `refused` with `invalid | forbidden | not_found | order_state` and an optional store message.
     - A core `decideOrderEdit` applies ADR-095's table in this order: invalid, then not_found, then field absent (conflict), then fresh equals `to` (already), then fresh equals `from` (write), otherwise conflict.
     - Addresses compare by value over the `OrderAddress` keys.
     - One compound case is allowed. A `customer` change may carry the picked customer's billing and shipping (v2 `form.tsx:421-428`), but only where the connector lists those address fields. Each part carries its own `from`; any mismatch makes the whole call a conflict, and nothing is written.
     - The same change carries the picked customer's tax ids (added 2026-12-27, #3349; v2 `form.tsx:395-435`). `OrderEditSnapshot.taxIds` is there only when the connector can write them on this order now, so they are no field of their own and `fields` does not list them. They compare by number only, because the plugin writes a number in its own form (`Tax_Id_Writer.php:343-368` at v2.0.11). The row shows the ids the order holds, and says so when the order names the new customer but not exactly the ids that were sent: an id of another plugin stays on the order, and a save can stop between the customer and the ids. A pick with an empty list, or no customer at all, removes the previous customer's ids, as v2 does, also on a paid order or one with an invoice number: the cashier changed the customer on purpose, and nothing else in the till touches the ids. A pick without a list means "not known": v2 clears the ids then too, but the till cannot vouch for that, so it sends none, and the row says that some ids are not this customer's while one of the numbers from before the pick is on the order and is not known to be the picked customer's. The numbers from before are those in the store's answer to the save; when the save failed, was already done, or its answer carried no tax ids, those the till last read. Limits: an id that another plugin keeps under its own name stays on the order (the row says so; v2 has the same gap), and an id written this way has no verification. When another plugin changes a key that WCPOS wrote, the store goes on listing WCPOS's own number, and the next write that carries tax ids deletes or replaces the other one without a word (#3407; v2 writes through the same code). So the WooCommerce connector reads the keys WCPOS owns and adds a number that is stored but not listed to `taxIds`, and a customer change that carries tax ids and has not seen it is a conflict. Left over: a number written between that read and the write, because the order's revision does not move; a number the other plugin removed; and a number in a key that only the merchant's own key setting in WCPOS names, until WCPOS has written that key once: the store does not list it, and the connector cannot know the key. A customer record has the same gap, but its row does not say which keys WCPOS owns. So the connector looks at the 18 keys WCPOS itself reads a tax id from, gives a number found there and not listed as `Customer.unlistedTaxIds` on a single read and on an update's answer (never in a search, and never in `taxIds`, so no order carries it), and refuses an update that carries `taxIds` with `CustomerTaxIdsChangedError` while such a number is stored and the caller has not named it in `seenTaxIds`. A caller that sends `seenTaxIds` is also refused when a listed number changed. A customer's numbers compare exactly, apart from spaces and case (2026-12-29, #3542): a stored number that differs from the listed one only by its country letters is unlisted, unless it is the form WCPOS itself writes, while an order's numbers still compare without the letters. A number listed twice, under two types, needs to be seen once. Accepted: when the store lists a number without its letters, an `eu_vat_data` entry with the same number is not reported, whatever country it names, so a save can replace that country. No form in the shared packages writes a customer's tax ids, so this guards apps that do. Left over there: a number in a key of the merchant's own that is none of the 18, also after WCPOS has written it, and a number the store keeps under the key with a leading underscore, because the row carries neither the owned keys nor such a key.
     - Currency and meta_data are out of scope, and tax ids outside a customer change.
     - No `force`, `overwrite` or retry-with-force goes in any type.
  4. **Conflict: what the cashier sees.**
     - The row shows the store's fresh value under "Changed in the store since you opened it; nothing was saved."
     - For text and address rows, the cashier's draft stays in the input. Saving again sends the fresh value as `from`, so it is a new, deliberate write, never an automatic one.
     - Status and customer rows reset to the fresh value.
     - A value can also arrive with no conflict answer: the order is read again after a failed save, or a customer change brings new addresses. A changed draft never takes it unseen (#3356). Text and address rows show it, keep the draft and hold Save until the cashier picks "Use the store's" or "Keep mine". Status and customer rows drop the pick and show it. Text typed on the old value that reaches the form after the new one counts as typed first (#3373). A pick from a list that stayed open counts as made on the new value: the row shows that value, and the pick still needs its button.
     - When that read after a failed save fails too, the form stays open on the last snapshot, so nothing typed is lost. A save refused with `not_found` closes the form: the order is gone (#3359).
     - A customer change that writes an address drops what was typed in that address row: it was meant for the previous customer. The note's draft stays, because the change does not touch the note. v2 does the same with its form.
     - Woo's revision conflict is narrowed to the field, as in ADR-095's Woo C2. On a 409 the connector reads the order again and runs `decideOrderEdit` on that read. Only when that decision is still `write` does it retry, once, with that read's revision and a new `mutationId`; otherwise it returns that decision. (Amended 2026-12-27, #3349: it used the answer's `current` before, but that record has no `tax_ids` at v2.0.11, so a customer change with ids became a false conflict and the next save sent none.) Comparing the field alone is not enough: a capture that lands between read and write moves the revision but not the status, and would let a cancel through over captured money. v2's blind rebase is not copied.
  5. **Offline: refused, never queued.**
     - The Edit tab's inputs are disabled while offline or while storage is degraded, with the reason shown. The rule is the same as `isReopenOffered` (`packages/pos/src/reopen/send-order-reopen.ts:57-60`).
     - Why: a store order is not stored on the till (ADR-081), and the order outbox is driven by `pos_orders` rows (`order-outbox.ts:59`). So a queued edit would need a new local collection and a new outbox.
     - A queued conflict would also surface after the cashier has gone. And a status write has effects in the store (stock, emails) **(inference for each platform's hooks)**.
     - This matches ADR-090 d2, ADR-095 d1 and `updateCustomer` (`connector.ts:463-468`).
     - This departs knowingly from v2's local-first queue.
  6. **Status transitions: the connector decides, and the till refuses on top.**
     - The connector puts in `status.options` only what its platform accepts from the current value.
     - The core refuses:
       - a `to` that is not in the fresh options;
       - `pos-open` or any "reopen" target (that is ADR-090's own action);
       - any paid or complete status (ADR-090: the till never writes a paid status);
       - refunded (only `order.refund` reaches it).
     - **Woo:** the options are pending, on-hold and cancelled (`Pushable_Document.php:36` without pos-open). The row is offered only when the current status is itself pushable. Cancelled is left out while captured money can still be refunded (v2's `derive.ts:113-127` rule, read from the order's payments).
     - Gap (desk 3 Dec 2026): on a completed POS sale (`_wcpos_completed_at` or `_wcpos_completions` present) Pending payment is unavailable with 'Reopen the sale on the till'; reopen from the order view is ADR-090's job, not orderEdit's. Pending or authorized ledger rows give 'Payment in progress. Finish or cancel it first.'
     - Gap (#1714, 3 Dec 2026): from **pending**, On hold is unavailable while the `_wcpos_payments` ledger shows money ('Finish the sale on the till') or money in motion ('Payment in progress. Finish or cancel it first.'), while a `_wcpos_gateway_attempts` entry is awaiting payment (the in-motion reason), or while either cannot be read ("Can't check payments").
       - Why: on stock WCPOS 2.0.7, a move to a gateway's POS order status (on-hold for bacs and cheque by default, `Payment_Gateways_Section.php:268-280`; looked up by `Orders.php:758-770`) completes the sale when three things hold. The order has a register origin, which is a captured ledger row (`Completion_Stamp.php:31,51-57,277-284,292-299`); an awaiting attempt can mint that row when it reconciles (`Attempts.php:301-314`). A `date_paid` is already set (`Paid_Date_Suppression.php:37-42`, called from `Orders.php:262-273`). Captured money covers the sale (`Ledger.php:2505-2508`). Read from source, not proven live; #1714's live proof is still open.
       - The connector cannot read the gateway's POS status, and it deliberately does not narrow on a captured row, on `date_paid` or on the captured cover. So every pending POS order with any ledger row that is not failed or voided (refunded and unknown statuses included), an awaiting attempt, or an unreadable ledger or attempts meta loses On hold, including orders with no paid date, which 2.0.7 cannot complete. Over-blocking only hides that one status move.
       - An attempts entry counts as readable only in the shape stock WCPOS reads: an object with a string `fate` (`Attempts.php:57-59`, `Attempts::of`). Any other entry makes the whole attempts meta unreadable, even beside an awaiting one. A readable entry with no `awaiting` key is idle, as the store defaults it (`Attempts.php:39`). Review 1731 S1; before, a non-object entry was skipped and On hold stayed open.
       - A paid date or transaction id alone does not block On hold; those still block Cancelled.
       - A completed pending sale whose On hold is blocked has no status move left: its status row is read-only with the On hold reason.
       - Left open (#1726): on-hold → pending under a `pending` POS status (a completion), on-hold → pending under an on-hold POS status (a reopen that writes `_wcpos_completions` on a legacy paid order), and Cancelled while a payment attempt is awaiting.
     - **Medusa and Vendure:** the status row is read-only in this ADR. Their cancel and complete are workflows with money and fulfilment effects (`cancel-order.js:38-48`; `default-order-process.js:56-114`), so each needs its own decision.
  7. **Audit: the till writes no note of its own. The platform's record is the audit.**
     - Medusa records order changes with `created_by` (`update-order.js:131-201`).
     - Vendure's `setOrderCustomer` writes history naming the administrator (`order.service.js:420-453`).
     - The WCPOS plugin notes a customer change on every supported version (`Order_Notes.php:139-147`; called at `Order_Writer.php:841` at v2.0.3).
     - WooCommerce core's own note on a status change is **(inference, not verified here)**.
     - A Woo address or customer-note edit leaves no note, the same as v2. If the desk wants one, that is a gap in the plugin, to be filled in TallyUI's fork of woocommerce-pos (never in `wcpos/woocommerce-pos`). It is not a second write from the till.
     - A second write from the till (edit, then add a note) was rejected because it is not atomic: the edit can land while the note fails.
  8. **Replicated collections are not touched.**
     - Store orders are never replicated or stored by the till (ADR-081), and `orderEdit` writes only to the store.
     - The view shows the snapshot from the result. After a customer, address or status result (saved, already or conflict), on any order status, it re-reads the order with `getOrders` (`connector.ts:497`) before the save settles, so a total the store recalculated shows at once; a note result needs no re-read, as StoreOrder carries no note. A connector without `getOrders` gets no Edit tab.
     - The `pos_orders` row (the frozen form of the sale as sent) is never written by an edit.
  9. **No edit while a reopen is in flight.**
     - The Edit tab is disabled while the till holds an unsent `pos_orders` row whose `storeOrderId` is this order, meaning a reopened sale whose `order.update` is still pending, or while this till's live or parked sale holds the reopened order (useSale holdsStoreOrder).
     - Otherwise that whole-state update would overwrite the edited note, customer and addresses, or be refused with `revision_conflict` and not resent (`order-outbox.ts:31-36`).
     - The lock answers `held` for that case, so the cashier sees why: the sale is open on this till.
     - Known limit: a reopen held by another till is not covered by this lock; the connector's conflict result is the guard there (desk ruling, 3 Dec 2026).
  10. **Per connector, in this ADR:**

      | Field | Woo (WCPOS ≥ 2.0.4, protocol 3) | Medusa 2.21 | Vendure 3.7 | Shopify |
      |---|---|---|---|---|
      | customerNote | yes (`customer_note`) | no: no field (no metadata emulation) | no | none |
      | customer | yes (`customer_id`, plus addresses and tax ids as one compound write) | no, until a transfer fixture proves it | yes (`setOrderCustomer`) | none |
      | billingAddress | yes | yes, no country change | no: `Modifying` only (later slice) | none |
      | shippingAddress | yes | yes, no country change | no: `Modifying` only (later slice) | none |
      | status | pending / on-hold / cancelled, from a pushable status | read-only | read-only | none |
      | concurrency | `baseRevision`, 409 narrowed to the field | read, compare, write (window accepted, ADR-095 d6) | read, compare, write (window accepted) | n/a |

      - Woo writes through `push/orders` `operation:'update'` with a partial payload, as settle does (`settle.ts:152-153`).
      - Medusa refuses a canceled order with `order_state`.
      - A connector without `orderEdit` shows no Edit tab.
  11. **Permission.**
      - No new cashier permission (ruling C6). The store authorises the write, and a refusal comes back as `forbidden`.
      - An opt-in `editOrders`, like `editProducts` (`packages/core/src/types/cashier.ts:10`), was considered and not taken.

- **Conditions.**
  1. Each connector slice proves every row of its column against a dev store with a golden fixture, including the refusals: Woo's 409 narrowing, a non-pushable status, and Medusa's canceled order and country change.
  2. The Woo slice requires WCPOS ≥ 2.0.4.
  3. A host lights the Edit tab only when the connector has `orderEdit`. A flag-off test shows no tab.
  4. **Woo Cancelled (front desk, 2026-12-03).** Cancelled is offered only when the order has no captured, unrefunded money. A test pins this by reading the order's payments, not its status.
  5. **The reopen-in-flight lock (front desk, 2026-12-03).** Decision 9 is tested in the core contract PR, not left to the host.

- **Consequences.**
  - The Edit tab works one field at a time and online only, which is slower than v2's autosave when the network is poor. A conflict never overwrites.
  - Medusa and Vendure start with fewer rows than Woo. Each later slice (Vendure addresses through `Modifying`; status on either; a Medusa customer transfer) is its own ADR amendment.
  - `order.update` stays a single-purpose outbox command.

- **Evidence.** It comes with the PRs: a dev-store proof per connector, the decision-table tests, the offline-disabled test, and the reopen-in-flight guard test.

## ADR-101 Server card legs keep one id from collect to order.create; a pre-6.11 leg is refused and voided, never re-sent (ruling A)

- **Date:** 2026-12-04 · **Status:** Accepted (front desk rulings, 2026-12-04). **Relates to:**
  - ADR-038 (the `order.create` contract: `clientPaymentId` is a UUIDv7);
  - PR #1799 (`feat/server-leg-persistence`), its review `~/agent/handoff/tallyui-vets/2026-12-04-rev-1799-server-leg.md` (Q4), and the specs `2026-12-04-spec-server-leg-a2.md` and `2026-12-04-spec-server-leg-legacy-refuse.md` in the same folder.
- **Ruling.**
  - Front desk, 2026-12-04, ruling A: "the stored payment keeps the till leg id as clientPaymentId in order.create and stores capture mode and payment intent; no wire change". Non-server legs keep the fresh `newId()` finalize gives them. (Changed by ADR-107, 2026-12-24: a cash or external payment also has one id from when it is added; only a payment of an older draft still gets a new one.)
  - Front desk, 2026-12-04, on the review's Q4, verbatim: "complete() refuses before finalize with "This card payment was taken before an update and can't be sent with this sale. Refund it with the card provider, then void it here and take the card again."; voidTender allows only a captured server leg whose id is not a UUID (becomes voided, sale stays). Remove serverPaymentId, legacyLegId, payment_id_renewed and the v27 legacyLegId field; keep ruling A's one id for 6.11+."
- **Context.**
  - A server-capture card leg (`captureMode: 'server'`) is charged by the store's server, which records the payment under the `clientPaymentId` the till gave the reader collect (`CollectInput.legId`). order.create must send that same id. The one store that captures (vendurepos) writes the collect id into the PaymentIntent metadata, and order.create refuses with `payment_unverified` when the tender's `clientPaymentId` differs. medusapos has no server capture.
  - Before ruling A, finalize gave every leg a fresh UUIDv7 (`finalize.ts`, MVP T5), because builder ids (`<ms>-<n>`) are not UUIDs and the store ledger requires one (`connectors/woocommerce/src/commands/transport.ts:128`).
  - From 6.11 a server leg is minted with a UUIDv7 when it is added (`use-sale.ts` `addOne`), and finalize keeps it. finalize refuses a server leg whose id is not a UUID.
  - A leg taken on 6.8 to 6.10 by a host that set `captureMode: 'server'` by hand, and parked, has a builder id. Under the UUID guard alone that sale could never complete: the leg cannot be removed (taken) or voided (not pending) (review Q4).
- **Decision.**
  - **One id (6.11+).** A server leg's builder id is its collect's `clientPaymentId`, the stored payment id and order.create's `clientPaymentId`. The stored payment also keeps `captureMode` and `paymentIntentId` (`pos_orders` v27). Nothing new went over the wire then; since 6.14 the PaymentIntent rides in `reference` (next bullet). Finalize never mints a server leg's id; it comes from the leg.
  - **The PaymentIntent rides in `reference` (desk ruling (a), 2026-12-05).** order.create and order.update send a server leg's `paymentIntentId` as the payment's `reference`, because the store verifies the intent from there. A server leg's own reference stays on the stored order and is not sent. Other legs are unchanged. No wire field, version or schema change.
  - **A pre-6.11 server leg is never sent.**
    - `complete()` refuses a sale with a captured server leg whose id is not a UUID, before finalize, with `SERVER_LEG_BEFORE_UPDATE`. Nothing is stored or sent.
    - `voidTender` voids such a leg in place. It stays on the sale as voided and counts nothing. Every earlier refusal (locked, reopened, counted after close, saving, partial) still wins.
    - The cashier refunds the charge with the card provider, voids the leg and takes the card again. The new leg has a UUID, so the sale finalizes under ruling A's one id.
    - finalize keeps its UUID guard as the backstop.
  - A separate server id minted for the legacy leg was tried on this PR and withdrawn, because the store verifies the collect's id and refuses a different one.
- **Consequences.**
  - A reopened sale reuses its refused order's `clientPaymentId`s, so the store must accept a known `clientPaymentId` on a successor order (review Q5). That is store-side work, named in #1799.
  - The refund of a voided legacy leg happens outside the till, with the card provider. The till records only the void.

## ADR-102 Translation: the i18next layer is ratified, the library ships English only, and refusals cross package seams as codes (VP-9.3)

- **Date:** 2026-12-08 · **Status:** Accepted (front desk ruling, 2026-12-08). **Relates to:**
  - VP-9.3 (`docs/v2-parity/PARITY.md`); WCPOS v2 `packages/core/src/contexts/translations/` (the reference);
  - `apps/web/content/docs/components/i18n-provider.mdx`;
  - the evidence, with file:line for every point below: `~/agent/handoff/tallyui-vets/2026-12-08-vp93-i18n-findings.md`.
- **Ruling.** Front desk, 2026-12-08, verbatim: "(1) yes, ratify i18next as built with v2 key names, so WCPOS's existing translations can be reused by the WooCommerce app unchanged; say that reason in the ADR. (2) yes, English only in the library, no fetching, app passes locale and catalogues. (3) yes; couponRefusal's {code, params} is additive only: the existing English string stays in the same field so no consumer breaks, and the enforcing test fails on any pos refusal constant without a key. (4) yes. (5) yes, with money untouched on MoneyFormatProvider; add that a missing key falls back to English and never renders a raw key to a cashier. (6) yes: coverage and plural tests first, then the 8 slices, each two-way, 200 lines, no new dependency. Order the slices so the sale screen (268 strings) goes first."
- **Context.**
  - `@tallyui/components` already ships `I18nProvider` and `useT` (`packages/components/src/i18n/index.tsx`), a port of WCPOS v2's translations context. It uses i18next and react-i18next at the same versions as v2, an English catalogue of 338 keys (`i18n/locales/en/components.json`, 160 of them with v2's exact key names), `{name}` interpolation, `_one`/`_other` plurals and a `fr_CA` → `fr` → `en` fallback. 34 component files call `useT()`. No ADR covered it until this one.
  - The port dropped what only WCPOS needs: the jsDelivr fetch from `wcpos/translations`, the catalogue cache in the WCPOS user database, and the WordPress and `expo-localization` locale lookup. The locale is a prop; without one, the device's.
  - About 750 literal-string lines remain in `components/src` and about 290 in `pos/src`; the sale screen holds 268. pos exports 63 English refusal constants from `pos/src/sale/use-sale.ts`; `components/src/sale/sale-error-text.ts` maps 8 of them, and five call sites render the error as given. `couponRefusal` (`pos/src/sale/woocommerce/coupons.ts`) builds English from a code and params it already holds.
  - Text, money and dates take their locale from three unjoined places, and three date sites hard-code `'en-GB'` (`ui/calendar/index.tsx`, `reports/date-range-menu.tsx`, `reports/hero.tsx`).
- **Decision.**
  1. **i18next as built, with v2's key names.** The catalogue stays i18next JSON, and a string that v2 has keeps v2's key, so WCPOS's existing translations can be reused by the WooCommerce app unchanged. No dependency-free translator in core and no props-only copy.
  2. **The library ships English only and never fetches.** The app picks the locale and passes other languages' catalogues through `I18nProvider resources`, which merge over the bundled English. Where other languages come from is the app's business; a shared pipeline would be a later ADR.
  3. **Refusals cross package seams as codes, additively.**
     - pos keeps its exported refusal constants and their English values; hosts compare against them.
     - components maps every exported pos refusal to a key (`saleErrorText` grows from 8 to all of them), and the sites that render an error as given go through it.
     - `couponRefusal` gains `{ code, params }`. The existing English string stays in the same field, so no consumer breaks; components translates from the code.
     - A test fails when pos exports a refusal constant that has no key.
  4. **Store and connector data never goes through `t`:** product, line, payment-method, tax-line, status and tax-ID labels, the store's receipt i18n and the customer display's `config.i18n` stay as given. Connector-written UI copy (auth field labels, order-edit `reason` sentences) is not store data: it becomes keys under `connector.<id>.…`, shipped by the connector as an English fragment the app merges into `resources`.
  5. **One UI locale for text and dates; money is untouched.** Dates and relative times read the `I18nProvider` locale (a `useLocale()` beside `useT()`), and the `'en-GB'` hard-codes go. Money stays on `MoneyFormatProvider`, unchanged.
  6. **A cashier never sees a raw key.** A key missing from the chosen language falls back to English through the `fallbackLng: 'en'` chain. A key missing from English fails the build: the coverage test (next point) checks every literal `t('…')` key, and a key built at runtime is taken only from a typed list that the same test enumerates.
  7. **Guard rails first, then the sale screen.**
     - Slice 1: the key-coverage test, v2's plural-shape test (every plural base has `_other`; `_one` keeps `{count}`), and the stale line in `i18n-provider.mdx` that says only the tender pane is translated.
     - Then the sale screen (268 strings), in this order: pos refusals mapped (point 3); cart and line editing; catalogue and search; sale tabs and parking; orders list and sync status; receipt sheet and customer-display pairing; one locale for dates (point 5).
     - Settings, register and reports follow in the same pattern after the sale screen.
     - Each slice is two-way, at most 200 lines, and adds no dependency.
  8. **A default name that gets stored is translated once, when it is applied.**
     - **Ruling.** Amended 2026-12-10 (Front desk, D3 of the slice 5 inventory), verbatim: "Translate at the moment of apply with the cashier's current locale, store the resulting string as given, a caller-supplied value always wins, and never re-translate a stored name on read (a receipt must show what was saved). Same for the pairing default 'Customer display'."
     - **Which names.**
       - `ChargeForm` sends a blank name as `t('pos_cart.fee')`, `t('common.shipping')` or `t('common.product')`. This is what WCPOS v2's `add-fee.tsx:71`, `add-shipping.tsx:73` and `add-misc-product.tsx:91` do.
       - `CustomerDisplayPairing`'s `defaultName` falls back to `t('customer_display.default_name')` (slice 5g, #2139).
     - **What follows.**
       - A stored name is in the language of whoever applied it, as in v2.
       - Nothing may compare a stored name against a default to detect "unnamed".
  - Tests keep rendering without a provider and asserting the English wording. Key-returning `t` mocks, which v2 uses in 317 files, are not adopted, because they leave the wording untested.
- **Consequences.**
  - No wire, storage or public API change in any slice (point 8 changes only the language a default name is stored in, not any field or shape); the refusal constants and `couponRefusal`'s English field keep their values.
  - i18next and react-i18next stay `dependencies`, not peers. `useT` passes its own instance, so an app on another react-i18next major gets a working second copy at a bundle cost.
  - A server render without `locale` takes the server's locale; an SSR app must always pass `locale`. The provider page says so.
  - Plurals rely on `Intl.PluralRules`. Its support on the platform apps' Hermes versions is checked in slice 1.
  - Not decided here: other languages' source and pipeline, and how medusapos and vendurepos choose their locale (their own repos).

## ADR-103 A parked sale that holds money is discarded only with an approval, and leaves a record (U6, ruling A3)

- **Sources.**
  - vendurepos U6 slice 2 (vendurepos#506).
  - The design note `~/agent/handoff/tallyui-vets/2026-12-16-design-u6-parked-discard-record.md`, with the desk's rulings appended.
  - Ruling A3 (4 Dec 2026).
- **Ruling.** Front desk, 16 Dec 2026, verbatim: "U6 parked discard record — Q1: yes, the currency fix first as its own one-way PR; other-currency legs off the tender sums, shown on the named line with their currency. Q2: yes, bug fix with a CONSUMERS entry. Q3: yes. Added: a tombstone is pruned only after every Z that names it is frozen AND stored, never on close being pressed."
- **Context.**
  - `useParkedSales().discard` and `OrderManager.deleteParkedOrder` used to `remove()` the draft.
  - A parked sale holding cash taken on the open session then dropped out of the session's expected figures and its Z, and nothing recorded why.
  - An unreadable draft was always discardable.
- **Decision.**
  1. **A3, written down here.** A parked sale holding a payment in motion (a held or authorized card leg) cannot be discarded (`PARKED_PAYMENT_IN_MOTION`), with or without an approval.
  2. **Plain discard refuses money.** On both paths, a draft that holds taken legs (the ones `parkedTakenLegs` counts on the Z), or whose data or payments cannot be read, refuses with `PARKED_DISCARD_NEEDS_APPROVAL`. A draft with no money discards as before. "No money" follows the count: a captured leg with no `sessionId` (from before S3) or one marked `reopened` counts on no Z, so it needs no approval.
     **Amended 2026-12-29 (#3517, point 2):** a captured leg with no `sessionId` needs the approval too, session or not in force today. It is money taken here that no report showed at the time (since the amendment of ADR-107 of the same day the register's next Z names one taken from then on): 4.00 of a sale returned, 6.00 taken while the till had no session, and the only copy of that 6.00 went with one press. The count is unchanged: `sessionTakenLegs` and `parkedTakenLegs` still leave such a leg out, so it enters no expected figure. A leg marked `reopened` still needs none, because its refused order holds it.
  3. **The approved discard is a tombstone, not a delete.**
     - `useParkedSales().discardWithApproval(id, { sessionId, approvedBy, approvedByName?, reason? })` stamps `discarded: { at, sessionId, approvedBy, approvedByName?, reason? }` as a top-level key of the draft's `data` JSON, as T10's `parkedBy` is.
     - An unreadable draft is wrapped as `{ discarded, raw }`, with `raw` kept byte for byte.
     - There is no schema bump and no new collection.
     - Approval is the host's own gate, as for the close variance; TallyUI adds no permission.
  4. **The money keeps counting, with no change to the count.** A tombstone stays in `drafts`, so its taken legs count on the session that took them, exactly as before the discard.
  5. **A tombstone is not a parked sale.**
     - It never lists in `parkedOrderSummaries$`.
     - It never resumes or switches in (`PARKED_SALE_DISCARDED`).
     - It never holds a store order.
     - It never reopens: `reopenRefusedOrder` refuses `discarded_draft`.
     - A second discard of either kind leaves the first record unchanged.
  6. **Still to come.** The named Z line `breakdowns.discarded_parked_sales[]` (slice B2); pruning only once every Z that names the tombstone is frozen and stored (B3); `ParkedSales` sending such a row to the host's approval (B4).
- **Consequences.**
  - A host that discarded paid drafts with `discard` now gets a refusal and must call `discardWithApproval` with its own approval. This is the bug fix: the money stays on the Z.
  - Tombstones accumulate in `order_drafts` until B3 prunes them.
  - The outbox discard of a rejected order is not covered here (#2467: a repro first).
- **Amendment, 25 Dec 2026 (#3273): the discard asks about the cash.**
  - A parked sale that holds cash asks the manager whether that cash was given back. There is no default answer.
  - "Given back": cash of a session already closed is recorded as paid out in the open session, as a cancel does (ADR-107), with the
    movement id made from the payment's id. So a cancel and a discard never both pay out the same cash. The payment is voided in the same
    write as the discard. Cash of the open session gets no movement: voiding its payment takes it out of what the drawer should hold.
  - "Kept": nothing is recorded as paid out and the payment stays as it is. The drawer keeps counting it, as before this amendment.
  - No question for cash that a stored order of the sale holds, or that is already recorded as given back. The second kind is voided with
    the discard.
  - The question names an amount and the answer repeats it. When the cash changed in between, the discard is refused and asked again.
  - The record and the close say how much was given back and how much was kept.
  - The pay-out is written before the discard. If the app stops between the two, the next discard finds the pay-out and does not ask about
    that cash again.
  - A close of the register and such a discard never run at the same time. A discard that has started is finished before the close counts the
    drawer, and a discard asked for during a close is refused. Otherwise the Z could count cash that the discard gives back.
  - A sale that was resumed or removed while it was being discarded is not discarded, and the till says so, also when
    there was no question about cash. A pay-out already recorded for it
    stays: completing or cancelling the payment on the resumed sale finds it (ADR-107).
  - When the pay-out is recorded and the discard is then refused, for whatever reason, the till says that it is recorded, that no cash
    goes out again, and that a finished order is not refunded before a manager has checked it.
  - When one payment of several is recorded and the next one is refused, the till says that a part is recorded and asks about the rest.
  - No question for a payment that is locked, names no session or is in another currency than the register's, nor for a pre-filled payment
    nobody completed. These are discarded as before (the approval: see decision 2, amended 2026-12-29).
    **Amended 2026-12-30 (#3517):** cash that names no session but names the register that took it is asked about too; ADR-107 says what giving
    it back records.
  - An app that does not pass its register to `useParkedSales`, or has register sessions switched off, discards as before, without a question.

## ADR-104 The refund form's confirm step follows v2's button order on the wide order layout

- **Sources.** Ready-queue item REFUND-CONFIRM-ROW-RIGHT, from the #2942 review. The lane that took it stopped
  before a PR because the order puts a money action under the pointer.
- **Ruling.** Front desk, 20 Dec 2026, verbatim: "REFUND-CONFIRM-ROW-RIGHT: follow v2. On the wide order layout
  Confirm takes Process Refund's slot; narrow layout stays as it is. The lane goes on."
- **Context.**
  - `RefundForm`'s first step ends with Process Refund at the right edge of a right-aligned footer.
  - Its confirm step kept its two buttons left-aligned, so at 1280 px the action jumped from the right edge to the
    left and the sheet grew.
  - v2 confirms in an AlertDialog whose footer is right-aligned, Cancel then Confirm.
- **Decision.**
  1. On the wide order layout the confirm step uses the same right-aligned footer as the first step, with v2's
     order: Cancel, then Confirm. Confirm takes the slot Process Refund had.
  2. The narrow layout is unchanged.
- **Consequences.**
  - A second press on the same spot confirms the refund. This was weighed against "Cancel takes the slot" (not
    v2's order) and the desk chose v2.
  - The PR is a money screen: it gets an independent review and comes READY to the desk.
- **Amendment, 21 Dec 2026 (TallyUI#3006).** The confirm step is an alert dialog over the form at every width, as in
  v2, and no longer a second footer.
  - Why: with only the footer changed, the quantities, shipping, adjustment, reason, restock and destination stayed
    live, so a cashier could read one amount and confirm another.
  - The dialog keeps v2's button order, Cancel then Confirm. Confirm no longer takes Process Refund's slot; decisions 1
    and 2 above are superseded. The form keeps its first footer behind the dialog, and Cancel or Escape returns to it
    unchanged.
  - Opening the dialog takes the focus out of a text field of the form. On native and iPad Safari a press on a button
    does not, so further keys would have changed the amount behind the dialog.
  - While the refund is being sent, Cancel is disabled and Escape and Android back do nothing. v2 lets the dialog
    close then; the refund goes through all the same, which reads as a cancelled refund.
  - The 500 ms guard stays: a double click on Process Refund can land on Confirm.
  - A host that renders `RefundForm` inline now needs a mounted `PortalHost`, as every dialog does.

## ADR-105 A refund with a part still owed: how the till records it (amends ADR-080; TallyUI#3003)

- **Sources.**
  - The design note `~/agent/handoff/tallyui-vets/2026-12-20-refund-owed-legs-design.md` (slice 2a of
    WOO-REFUND-WRITE), its store facts read from WCPOS Free and Pro at v2.0.11.
  - The earlier ruling it follows (front desk, 20 Dec 2026): "record only the legs the store says went back, show the
    rest as still owed, and the refund is not marked complete while a leg is owed."
- **Ruling.** Front desk, 20 Dec 2026, verbatim: "Refund owed legs (#3003): A yes, record the owed part once and show
  it, no pay-out button. B yes, a leg the provider has not confirmed counts as returned and is marked not confirmed.
  C yes, an order with no payment ledger and an unclear provider answer stays unknown and is never released by the
  till; it clears only by a store read that shows the provider's result, never by a cashier or a manager PIN."
- **Context.**
  - After a failed leg, WCPOS Pro keeps the WooCommerce refund at its full amount and writes an order note to
    return that part another way. The till cannot refund that part again through the store, and nothing in the store
    says when a person has returned it.
  - A leg the provider took but has not confirmed is `pending` in Pro, which asks the provider again later when its
    adapter can.
  - On an order with no payment ledger, a refund to the original method whose provider answer is unclear is deleted
    by WooCommerce, so the store shows nothing.
- **Decision.**
  1. **A. An owed part is recorded once and shown.** It appears on the order, the receipt and the Z. There is no
     button and no prompt to pay it out, as for `terminal_refund_owed` (5 Dec 2026). The order's other refunds are
     not held while a part is owed.
  2. **B. A leg the provider has not confirmed counts as returned**, and is marked "not confirmed" wherever the leg
     is shown.
  3. **C. No ledger and an unclear provider answer: unknown until the store shows the result.** The read never
     answers `absent` or `released` for such a refund. The till never releases it. It clears only by a store read that
     shows the provider's result, never by a cashier or a manager PIN.
- **Consequences.**
  - An order keeps saying a part is still owed after someone has returned it by hand.
  - If a `pending` leg later fails, this version of the till is not told.
  - A refund under C can hold the order's refunds until the store shows the provider's result.
- **Amendment 1 (front desk ruling, 2026-12-23): C also covers an order with a payment ledger.**
  - **Why.** A gateway can pay a refund and then time out. WCPOS Pro then deletes the WooCommerce refund and gives the
    key back, ledger or not, so the store keeps no trace. The key's stored answer is a WordPress transient, so clearing
    the object cache can lose it before its 24 hours are over.
  - **The ruling:** "Paying a customer twice is the worst outcome [...] Where a provider could have paid the refund, the
    read stays unknown and the till never resends or releases."
  - **When a provider could have paid it.** The refund goes to the original method, and a payment that held money when
    the refund was built, or holds money in the order's record now, names a `provider` or is neither cash nor taken by
    hand (`capture_mode: manual`). An order without a ledger stays under C as it was. Till cash, till card, cash on
    delivery and a refund paid out in cash can still read `absent` and `released`.
  - **The cost.** A refund that never reached the store is held too, and holds the order's other refunds.
  - **Before any host is wired** (TallyUI#3172): "a stuck refund needs a way out, by a person who has checked the
    provider, with an audit record" and "the stuck state must say plainly on the till what to check and where."

## ADR-106 Paying a POS order on the store's order-pay page (WOO-ORDER-PAY)

- **Sources.**
  - The vet `~/agent/handoff/tallyui-vets/2026-12-20-vet-woo-order-pay.md` and the rulings in
    `~/agent/handoff/tallyui-vets/2026-12-20-woo-money-rulings.md` (three sets, 20 Dec 2026).
  - PR 1 of 4, TallyUI#3010: the WooCommerce connector reads an order's pay link and says whether the page can be
    offered.
- **Rulings.** Front desk, 20 Dec 2026, verbatim:
  - O1 (second set): "the pay page is offered only as the sale's single, full payment; a sale with any till payment
    shows why it is not offered. The order-pay row is then done at that scope; note the limit on the PARITY row."
  - O2, amended (third set): "the till cannot filter the store's pay page and nothing is added to the WCPOS plugin
    for this. The till offers the pay page as before; on return it reads the order from the store and records the
    payment method the store says. If that is pos_cash, the till records the cash in the open register's drawer for
    that amount (no register open: the till refuses to open the pay page for an order that can be paid by cash, with
    one sentence saying to open the register); pos_card and the Pro server or device gateways are recorded as the
    store names them, with no till-side charge. Never rewrite an old order. PR 3 carries the combination table for
    these cases and comes as READY."
  - PR 3 ruling, Front desk, 21 Dec 2026, verbatim:
    "(a) COD counts as cash: its amount goes to the drawer's expected figure, and the read must give the cod row kind cash
    (orders.ts:55 maps only pos_cash and pos_card today; fix it in PR 3 with a test).
    (b) The gate is narrower than the literal O2. drawerMethodIds = the cash-kind methods the pay page can actually take for this order.
    The page drops pos_cash, so pos_cash is never in the set; on a default store that is {cod} when COD is enabled, else empty. Empty set: no gate, no drawer tag.
    (c) A host that runs without register sessions (useSale's session unset) always gets the page: no gate, no drawer tag.
    The gate applies only where register sessions are in use and the set is non-empty. The pay page must not disappear from stores that never open a register.
    PR 3's combination table carries these three as rows, each with a test. O2's wording in the plan is corrected to match, in the same PR."
    The desk agreed on 21 Dec that a host without register sessions is one whose useRegisterSession `enabled` is false
    (the leg's `sessionsOn` input), not one whose sale has no session.
  - O3: "the URL with the token is never logged, never put in an error report and never kept in webview history
    after the step closes."
  - O4: "the host app injects the webview; the shared packages take no dependency. Web hosts get the same step
    through a new window or redirect, decided in the first PR's vet, not assumed."
  - O5: "four money PRs, each READY to me with its combination table".
- **Context.**
  - WCPOS's order-pay page takes the whole order total. At v2.0.11 it lists every available POS gateway except
    `pos_cash`: `Manual_Handler` marks `pos_cash` as not available on the page, and
    `Webview_Passthrough::drop_full_total_gateways` drops it from a POS order's page. COD resolves to kind cash and
    stays.
  - The page refuses every full-total gateway once the order holds a counting till payment.
- **Decision.**
  1. The page is offered only as the sale's single, full payment (O1).
  2. The till does not filter the page's gateways and adds nothing to WCPOS for it (O2). After the page, the till
     reads the order and records the method the store names; a method goes to the open register's drawer only when
     it is a cash-kind method the page offers for this order (the store's reading names them; the page drops `pos_cash`,
     so on a default store this is COD when enabled). The page needs an open register only where the host keeps register
     sessions and that set is non-empty; a host without sessions always gets the page and tags no drawer. Every other method gets no till-side charge.
  3. The pay link holds the order key, and the link the till opens also carries the cashier's token: it is never
     logged, put in an error report or kept in webview history (O3).
  4. Hosts own the webview; the shared packages take no dependency on one (O4).
  5. Old orders are never rewritten.
- **Consequences.**
  - Because the page drops `pos_cash`, the drawer methods are the other enabled cash-kind methods, COD on a default
    store, which the WooCommerce read gives kind cash (PR 3 ruling (a)).
  - A coupon on the page can change the total after the till's read, so PR 2 records what the store says was paid,
    not the read total.
  - Ruling G (Front desk, 21 Dec 2026): the till takes no tender while the sale's page attempt is open, checking,
    paid or not paid (`orderPayLocksTill`). A not-paid attempt frees the till only after a store read shows the order
    unpaid (`releaseTill`, journal state `released`); offline, the till stays locked.
  - PR 3d (Front desk Q1, 21 Dec 2026): a pushed sale's record uuid and store order id live in the local
    `order_pay_journal` collection, keyed by the sale's builder id, never in `pos_orders`. Hosts add it in the same
    database as `pos_orders` and `order_drafts`, so whatever clears or exports the till's data takes it too: a wiped
    till keeps no link without its sale and a kept till loses no link.
  - Ruling C (Front desk, 21 Dec 2026): cash the page took books to the session open when the till learns of it,
    like refunds (ADR-080 am. 5). With no session open it is held as unknown, shown as such, and booked to the next
    session that opens; never dropped, never booked to a closed session. This supersedes the PR 2 vet's P3-b note,
    which would have applied it by the ADR-032 late-session rule. A page payment carries no session of its own: it
    counts in its order's, and the order gets that only through `stampSession`, because the closure and the live view
    select orders by `order.sessionId`. Held is therefore page cash on an order with no session, a late sale included.
  - Ruling D (Front desk, 21 Dec 2026): when the store's total differs from the till's, no payment is recorded and
    the sale is marked 'the store total differs'. Only a store read clears the mark, after which the till shows the
    store's figures. The till never completes or prints such a sale from its own total.
  - Ruling E (Front desk, 21 Dec 2026, second ruling on PR 3): "card and gateway legs from the page count in the Z's
    per-method totals, not in expected cash, like today's card legs." `takingsByMethod` counts them, and so does the
    stored Z: `payment_methods` lists each under its own gateway key with its title, and `period_sales_total_minor`
    includes it. The Z's expected, counted and variance figures leave it out, because no one counts it at the till.
    The key is escaped as `tax_rates` keys are, since RxDB reads stored fields by dot path.
  - Keys for page payments (Front desk, 21 Dec 2026, on #3049): page cash is `cash`, in the Z, in `takingsByMethod` and
    in the sales report. Any other page payment is `method:gateway`, always with a colon, so a gateway whose own id is
    `external` is `external:external` and cannot meet the till's counted `external`. The live view and the report use
    the plain key; only the stored Z escapes it. The name is the gateway title the store gave, else the gateway id,
    never a transaction id.
  - Refunds of page payments (same ruling): "a refund of a page card or gateway payment comes off that payment's own
    line (same escaped key, refunds_minor), is in period_refunds_total_minor once, and never touches expected, counted
    or variance of any counted tender". WCPOS 2.0.11 answers such a refund with an allocation that names the payment's
    row id and its gateway id. `splitPageRefunds` moves the amount to the page leg with that gateway id. An `external`
    or unknown key moves only when the page payment is the order's one non-cash payment; beside a till card payment it
    stays with the till, unless the store names it as a page payment (ADR-080 amendment 7). A refund in a later session is listed in that session's Z, as for other tenders.
  - A refund handed out in cash is cash that left the drawer, so it lowers expected cash whatever the page took. A
    refund of page cash does too.
  - Opening count (Front desk, 21 Dec 2026, fifth ruling on PR 3): with cash held, the opening screen names the amount
    and asks the cashier to put it in the drawer and count everything. The opening float is the count less the held
    cash, and the held cash books as that session's sale, so expected cash equals the count. A count below the held
    cash is refused and counted again; no negative float is stored. The session keeps both figures
    (`opening_counted_minor`, `opening_held_minor`), and the Z shows them.
  - Held cash that is not in the drawer (Front desk, 21 Dec 2026, with the sixth ruling on PR 3): "First low count
    refused as now; a second confirm of the same low count opens with float 0, the held 6.00 books, the 1.00 shows as
    that session's variance, the record keeps counted 5.00 and held 6.00, and the confirm sentence states the shortfall
    in figures before the cashier accepts. No negative float is ever stored." Without it, held cash that went missing
    would keep the register closed. `openSession` takes `acceptBelowHeld` for the second confirm. `OpenRegisterCard`
    sends it only for the same count and the same held cash, and not within 500 ms of the refusal, so a double tap
    cannot accept a shortfall. Editing the count forgets the refusal.
  - The same ruling, for a page sale that missed its session's Z: it books to the next session that opens, whichever
    method paid it, because a sale lands in exactly one Z. Only its cash enters the opening count.
  - The hold is by order, not by amount (Front desk, 21 Dec 2026, sixth ruling on PR 3). At opening the session stores
    the ids of the held orders whose cash made up `opening_held_minor` (`opening_held_order_ids`), and held page
    cash books into a session only if its order is on that list. Any other held page cash waits for the next opening.
    Page cash on an order that already belongs to the open session is not held, and counts without the list. A page sale
    without cash may still book to the open session.
  - A listed order that is not booked yet is tried again while the session is open and before the closing figures are
    read. If it still cannot be booked, the close is refused (`RegisterPageSaleNotBookedError`): no closure, no
    closure number and no change to the session. Other waiting sales may have been booked by the same step. The seventh
    ruling below gives the one way to close without it.
    A listed order the store has cancelled does not block the close. A close done on the server cannot be refused by the
    till: the sale then stays held and is listed at the next opening.
  - Three additions the Front desk asked for with its approval of #3047 (21 Dec 2026). (1) After five failed tries in a
    row the refusal names the sale and the way out. A failed try is one booking pass that leaves a listed sale
    unbooked: at the opening, on the 30 second retry, at a close or when the closing variance is read. The count is kept
    per session while the app runs. (2) A listed sale that is not in the session's sales, for
    example one the store cancelled, leaves its cash in the drawer as variance; the closure names that amount and the
    orders in `breakdowns.held_cash_not_in_sales`. It is information only and enters no other figure. (3) The 30 second
    retry runs only while a listed sale is still held.
  - Closing without a sale that will not book (Front desk, 21 Dec 2026, seventh ruling on PR 3, on #3052): "a register
    nobody can close is never the answer. After 5 failed tries the refusal names the sale and its amount, and a second,
    separate confirm closes without it." Its conditions: "(1) the confirm shows the sale and the amount before it acts,
    and if the host has a manager or closure right it is required for this step, the existing one, no new right; (2) the
    Z says in plain words that one sale of X was held out of this close and why, and records who confirmed and when;
    (3) the sale stays held, is listed at the next opening and books there, so it is in exactly one Z; (4) no other close
    path may skip a held sale". As built: `closeSession({ leaveOut })` takes the sales and amounts the cashier saw, and
    refuses when they are not exactly the ones still held. With a `varianceThreshold` set, an approver is required
    whatever the count, and `RegisterCount` asks the host's `approve` whenever there is one. Within the threshold the
    hook takes the approver's id on trust and does not ask for the store's proof, so this close works while the store is
    unreachable. Over the threshold ADR-082 d5 applies, including its offline path. The eighth ruling (Front desk,
    21 Dec 2026, on #3052) says "Next PR, straight after (call it 3c6): the offline path for both kinds of close, so ADR-082 d5 holds again. Same rule as online: the sale is named with its amount, a second separate confirm, the Z says one sale of X was held out, who confirmed and when; the sale stays held and books at the next opening, in exactly one Z." The session keeps
    `closed_without` and the closure `breakdowns.held_out_sales`: the sale, the store order, the amount and its cash, who
    confirmed and when. Expected cash is unchanged: float 100.00 with 6.00 held gives expected 100.00, counted 106.00,
    +6.00 over, and the Z names the 6.00 and the sale. Cash held out this way is not also in `held_cash_not_in_sales`.
  - A page sale booked at the opening into a session that then ends without a close (`abandoned`, or `superseded` by
    the store) reaches no Z on the till: the sale keeps that session's id, that session gets no closure, and the next
    session does not take the sale. The same is true of every till sale in such a session. A sale whose booking had
    failed is still held, and the next opening lists it.
  - Currency: a session counts one currency. When the host passes `currency`, the held amount and the list take only
    orders in it, and a page sale in another currency stays held, with or without cash, until a session opens in its
    currency. Nothing is converted or added across currencies. Without `currency` every order counts, so a host that
    can change currency must pass it.
  - Known behaviour, accepted in the same ruling: a late page sale's cash may already have been in its own session's
    drawer when that session was counted. The next opening still says it was taken before the session opened and asks
    for it in the count, so that float comes out low by the amount and the earlier session over by it. The two net out
    and both figures are on record.

## ADR-107 A payment names the session that took it

- **Date:** 2026-12-24 · **Status:** Accepted (front desk ruling, 2026-12-24, on #3262).

**Context.** The till counts a payment in the session that took it. The store was never told which session that was, so it put all of an
order's money in the order's own session. With 6.00 taken in session 1, the sale parked, and 4.00 taken in session 2, the store was 6.00 short
on closure 1 and 6.00 over on closure 2, while both drawers were right.

**Decision.**

1. **The order.** `order.create` version 17 is 16 plus an optional `payments[].sessionId`. The till sends 17 only when a payment's session
   differs from the order's `sessionId`, only on the payments where it differs, and only to a store that claims 17. Every other sale keeps its
   version and its bytes. `order.update` carries the same field at `createVersion` 17. Claiming 17 does not turn on part quantities; that still
   needs `decimalQuantity`.
2. **The closure.** Register contract 7 carries an optional `heldPayments: { clientPaymentId, method, amountMinor }[]` beside `refundIds`: the
   money this closure's `tillExpected` counts that is on no order the store holds. It has three sources: a parked sale or the live cart; a
   discarded parked sale whose money still counts; and a sale the store refused that has not been finished again. A sale the store has not
   answered is not in the list: its order is on its way and `unsyncedCount` names it. When a refusal left an order in the store with some
   payments recorded on it, only the other payments are in the list. Absent means the till did not say. `[]` means there is none. The approval
   request before a close carries the same list, from the same read as its variance.
3. **One id for one payment.** A cash or external payment gets a UUIDv7 when it is added to the sale, and keeps it when the sale is finished,
   parked, resumed, or reopened after the store refused it. A reader payment the store's server charges already worked this way. One that a
   driver in the app charges now does too, so that driver's `collect` gets a UUIDv7 as `legId` where it got `<milliseconds>-<n>`.

**Why ruling A (4 December) wanted a fresh id, and why that no longer holds.** Ids made by the order builder looked like `<milliseconds>-<n>`.
The store's ledger needs a UUID, so finishing a sale gave each payment a new one, and ruling A kept the till's own id for reader payments only.
A payment that is given a UUIDv7 when it is added already has an id the ledger takes. A payment from an older draft still has the old kind of
id, and finishing still gives that one a new UUID.

**What the store does.** This amends ADR-068 decision 13.2 for a store that claims both numbers. The closure's `orderIds` still decide which
orders count. What changes is that a payment another session took is left out of those orders, and `heldPayments` is added.

- **A closed session.** Expected = the float, the closure's movements, the payments of the orders in the closure's
  `orderIds` whose own session is this one or that name no session, and the closure's `heldPayments`, each `clientPaymentId` once. The
  store checks each held id when the closure arrives. The closure's amount stands when the store has nothing recorded for that payment yet,
  or when the recorded method is the same and the recorded total is not larger, because the drawer was counted against it. Otherwise the
  recorded payment counts, with its own method and amount. Recorded means on any order the store holds, also one this closure does not list;
  a refused order or a draft does not count. (Amended 2026-12-27, below.)
  Refunds come off it: the ones the closure's `refundIds` names, at the store's own amounts and methods (ADR-080 amendment 8), or this
  session's own when the closure has no `refundIds`.
- An order that is not in the closure's `orderIds` adds nothing to that closure. So a late sale stays out of it, as it stays out of the
  till's Z. `orderIds` lists `clientOrderId`s. For a payment an `order.update` brought, the one that counts is the update's own, not the
  one the store order was created with.
- **An open session.** Expected so far counts the payments whose own session is this one, on the orders the store has. Money on a parked
  sale is not known to the store until the closure names it.
- **A payment's own session** is its `sessionId`, else the session of the command that brought it. On an `order.update`, a payment the
  store already has (it comes with its `paymentId`) keeps the session the store recorded for it, and the till sends no `sessionId` on it.
- **A payment that names no session.** A command at version 1 or 2 names none, and cash taken on the store's pay page comes with no
  command. Such a payment counts in the closure whose `orderIds` lists the command's `clientOrderId`, or that of the order the page was
  opened for. Until that closure arrives, the open session's figure misses it. Other money on the order that no till took, such as a card
  payment on the pay page or a payment made in the web shop, was never in a till's drawer and counts in no closure.
- A payment that names a session already closed changes neither that closure nor the open one.
- A held payment that no order ever names (discarded, given back later, or on a refused sale nobody reopens) stays in the closure that
  took it. When such a payment is cancelled in a later session, the till records a `paid_out` there (#3253).
  Discarding the sale records one too when the manager says that the cash was given back (#3273, ADR-103).

| Store | Till | Result |
|---|---|---|
| older | new | Neither field is sent. Same bytes as today, same false variance as today. |
| claims 17 only | new | Closure 2 right, closure 1 still short. |
| claims 7 only | new | Closure 1 right, closure 2 still over. |
| claims both | new | Both right. |
| claims both | older | Neither field arrives. Today's rule. |

So a host claims 17 and 7 together, in one release of its store side.

**Consequences.**

- A sale reopened after the store refused it keeps its cash and external payment ids too, not only its reader ids. A store must accept a
  `clientPaymentId` it has seen on a refused order when the replacement order brings it (ADR-101 said this for reader payments).
  WooCommerce does: WCPOS 2.0.11 looks for a repeated id only inside one order, and its one search across orders is for a late card answer.
- A payment removed and added again is a new payment with a new id. An amount changed while the sale was parked keeps its id. The closure's
  amount stands unless the store has already recorded a larger one, or one with another method.

**Limits.**

- A store that claims only one of the two numbers is right on only one of the two closures.
- An order at a version below 4, with a coupon that has no line shares, or with a custom-line fact the store does not take, can't go at 17.
  Its payments' sessions are not sent. A payment that an earlier closure already named in `heldPayments` then counts again in the closure
  that lists the order, and the store's figure for that later closure is over by it.
- An order already sent below 17 keeps its version when the store claims 17 later, so its payments' sessions are not sent either.
- The till takes a payment out of its own figure when the store answers that its capture failed or is uncertain, and all of a sale's
  payments when the sale is cancelled on the store. The store's rule still counts them, as decision 13.2 of ADR-068 did for cash, so the
  store's figure is over by them (#3265).
- The till's order store moves to schema version 33. Its migration changes nothing in a row, but it is one-way: after a rollback the older app
  doesn't see the orders stored at version 33.
- The till checks an approved list only when the host returns it, as `approvedHeldPayments` or `approvedRefundIds`.
- A list with a payment that can't be sent (an id that is empty, longer than 64 characters or holds a NUL character) is left out whole, and the
  store reads it as "the till did not say". It is never sent shortened.
- WooCommerce takes neither field: the plugin counts a payment only in the session named on the payment's own record (WCPOS 2.0.0 and later).
  Its connector therefore puts the order's session on every payment record it sends. What stays open there:
  - A payment taken in another session than the order's is named under the order's session. The store's figure is short by it on the closure
    that took it, and over by it on the closure that lists the order, so the store can ask for a manager's approval on either one.
  - Money still on a parked sale at close stays unseen by that store until the sale is finished.
  - The store counts what it holds when the closure arrives, and the till sends orders and closures separately. A sale that arrives after
    its closure is missing from the store's figure. A late sale that arrives before the closure is counted in it, although the till's Z
    leaves it out. The store can ask for a manager's approval in both cases.
  - A payment an older build recorded has no session on the store, and stays without one. The store refuses the same payment id with a changed
    record (422 `wcpos_command_conflict`), so the connector then sends the older record once more, and the sale goes through.
  - After a rollback to an older app, a payment that was sent with its session and whose answer was lost is sent again without it. The store
    refuses that, and the sale shows as rejected with its order number.
  - An order below content version 3 has no session on the wire, so its payments name none.
  - Payments settled on an order that already exists on the store (order-pay) name no session, and a free sale has no payment to carry one.
- **A sale refused after the close.** At the close it had no answer, so it is in `unsyncedCount` and not in `heldPayments`, and a closure that
  was sent does not change. If the store then refuses it, the store's figure for that closure stays short by it, also after the sale is
  reopened and finished.

**Amended 2026-12-29 (Front desk): a payment taken while the till knows no open session is named, and no figure changes.** The ruling: "Name it,
no figure changes. Mark the payment ("no session, known"), list it at the next close of the register that took it: "Cash taken outside a
session", order, amount, method, time; cards in the same list. Parked and discarded stay out of expected as today. A completed one stays counted
as today, and its line says so ("counted in this session"), so rows 2 and 4 are explained on the report. Apps without register sessions see no
change." Rows 2 and 4 are sales parked with such a payment and completed in the next session. Such a payment names no session. Until its sale is completed in a session no Z shows it, and a Z that counts it did not say when it
was taken.

- The till marks the payment with the register that took it, and the mark stays through park, resume, completion and a reopen. It is not sent.
- The next Z of that register names it once, with its sale, method, amount and time.
- Expected, counted, over or short, takings, totals and what is sent stay as they were. The closure sheet shows the list. The closure document
  carries it as `taken_outside_session`; a printed report shows it only when its template prints that section.
- Details of the implementation, not of the ruling: a Z that counts the payment always names it and says so. A discarded sale's payment is
  named too and the line says so, unless an earlier Z of that register already named it. A completed sale's uncounted payment from before the register's first opening on this till is on no Z, so
  an app that starts using sessions does not get all its older sales on a report.
- Limits: a sale still on the screen in another currency than the session's is listed in the session's currency. When a till moves to
  another register for good, the payments the old register took and never named stay unnamed, unless a session of the new one counts them. A payment of an old draft
  whose id is not a UUID gets a new id at completion, and can then be on two reports. When a sale is discarded, the question about giving cash
  back covers only the cash of a session, and the line does not say that the other cash was handed back.
- The till's order store moves to schema version 37. Its migration changes nothing in a row, but it is one-way, as version 36 was.

**Amended 2026-12-29 (Front desk): a payment taken while the till knows no open session leaves the expected figure, at a store that can be told.**
The store must leave it out on the same sale, or its closure shows a false difference, so the till decides once per sale and stores the decision.

**The rule (narrowed 2027-01-01, see the amendment below).** Money taken and its cash rounding follow the payment's session: expected cash,
takings by method, held money, cards to check, the sales total and the running total. The number of sales, tax and discounts follow the sale's
session. A payment with no session counts in the sales total of the session that completed its sale. A reminder to the cashier (terminal refunds owed, cards to check) about a payment that has no session is
listed by the session that sold it, so it is never on no list; it moves no figure.

| What reads a payment's session | Follows |
|---|---|
| Expected cash, takings by method, held money, the payments a report counts | the payment |
| The sales total, the running total, the cash rounding of completed sales, the panel's "Session sales" | the payment's session, else the sale's |
| The number of sales, tax, discounts | the sale |
| Money of parked and discarded sales, and its cash rounding | the payment (there is no sale yet) |
| The open session that takes over a card to check | the payment |
| Payments a report left out | the payment's session, else the sale's |
| The later correction when the store confirms or refuses a card, and the report named beside a card that was taken over | the report that has the payment in its sales total (`in_sales`), else the payment's session, else the sale's |
| Terminal refunds owed, cards to check that no session took over | the payment's session, else the sale's |
| Cards an open session takes over because the report before it left them out | the report that has the payment in its sales total (`in_sales`), else the payment's session, else the sale's |
| Whether money may be handed back: completing cheaper, discarding, giving back or cancelling at the store, cancelling or releasing a card reader's hold | the payment's session, else every session the sale was completed in (`soldInSessionIds` and the order's): all must be the open one; with no such list, the order's |

The report named beside a card is text for the cashier: no figure and no count moves by it.

A new read of a payment's session is placed by this rule, not by copying the read beside it.

- **The fact.** When a sale completes, the till writes `sentWithoutSession` on a payment that has the mark above and no session, and only when
  the store declares `paymentWithoutSession: 1`. A refused sale that is reopened keeps it, and is
  completed again with it whatever the store declares by then, because an earlier report may already have sold the payment. The reopened
  payment also keeps every session the sale was completed in (`soldInSessionIds`, never sent). Any of their reports may have sold the payment,
  so its money goes back only while each of them is the open session (`payBackSessionOf`). Asking only the first or only the last let a sale
  refused in S2, completed on another register and brought back to S2 pay money back although the other report had sold it. The cost: a sale
  with such a payment, completed in two sessions, can no longer be made cheaper or discarded at the till, and a manager has to settle it.
  A completion after its session closed counts as one of the two, also when no report sold the sale: the till is then too strict, never too loose. Order schema 38 stores
  both, and does not go back.
- **The till.** Such a payment is in no session's expected cash, takings by method or held money. Its sale stays in the sales total, the running
  total and the cash rounding of the session that completed it. The rounding is in one report only, as the sale is.
- **The store.** The command says `noSession` on the payment and still names the order's session, when the order has one: a sale
  completed again after its report has none. It goes at every version of order.create, because the capability decides, not a version.
- **The report adds up.** The line says "Not counted in this session; In the sales total" (`in_sales`), and takings by method plus the lines with
  `in_sales` equal the sales total. Such a line stands once over all closures in the till's database, of every register, so a sale refused,
  reopened and completed on another register is in one sales total only. With both registers open, the first to close has it, and
  names the payment. The other report, whose drawer may hold that cash, is then over without naming it.
- **A card the store confirms or refuses after the close** corrects the report that sold the payment (`in_sales`), once, in the next report of
  that report's register. This holds when the sale was refused, reopened and completed again in a later session or on another register: the
  order then names the later session, whose report never sold the payment. When no report has the payment with `in_sales`, the sale's session
  is used.
- **A card to check is listed once.** The session that sold it lists it, or the next opening on that register. The next opening skips it when the
  report of the session that completed the sale again has already listed it, also on another register.
- **What this costs.** When a session was open but the till did not know it, the cash is really in the drawer. The sale is then completed in that
  session, and the report shows the amount as over, with the payment named beside it. The till cannot tell this from cash the opening float
  already includes. Till and store agree. If that same amount is then missing from the drawer, the report shows no difference: the payment
  named beside it is the only sign. Money handed back from such a payment does not lower the expected cash either: 10.00 that is part of an
  opening float of 100.00, on a sale then made 8.00, leaves 98.00 in the drawer against 100.00 expected.
- **A store that does not declare it, and a sale completed before the update,** keep the figures they had: the payment is counted, and its line
  says "Counted in this session".
- **WooCommerce: no version declares it.** WCPOS 2.0.12 leaves the payment out of the expected cash when the payment's record names no session and
  the order's `_wcpos_session` does. But it adds up its sales total and its running total from the same payments and ignores the totals the till
  sends. Measured on 2.0.12 with a sale of 12.00, 5.00 of it without a session: expected cash 107.00 on both sides, sales 12.00 at the till and
  7.00 at the store. The store's running total stays 5.00 short from then on, and it records a mismatch on that report and on the next one. So a
  WooCommerce store keeps the old figures. **Accepted limit (#3554):** its expected cash is too high by the payment taken without a session,
  at the till and in the store, and the report names that payment. A drawer figure that is high and named can be explained at the count; a sales
  total that is short for good cannot be repaired. A plugin version is declared only when expected cash, sales total and running total all agree
  there. The kept script measures them, `payment-without-session.measured.json` holds the result, and a test refuses a version without it.
- **Limit.** A sale the store refused because it no longer sells an item, reopened with money to hand back, cannot be finished when one of its
  payments has no session: the till cannot say which drawer the money goes back from. Nor can the till discard it with the
  money paid back while an item that can be sold is on it. The cashier is told why in plain words, and to ask a manager.
- **Medusa and Vendure.** Their connectors read `paymentWithoutSession: 1` from `/tally/v1/info`. It is a capability and not a version of
  order.create (as `cashRoundings` in ADR-094): an order can have to go at an older version, for example with a coupon stored without its line
  shares, and at a version number the field would then be left out with nobody told. `precheckCommand` refuses the field with
  `invalid_payload` and `data: { paymentWithoutSession: 1 }` on a server that does not declare it. A plugin declares it only after expected
  cash, sales total and running total all agree on a real store of that platform. None declares it yet, so this rule changes no figure on any
  report. The contract is `docs/contract/payment-without-session.md`.
- **Accepted limit (#3559): a store that declares it and later stops.** The till decides once, when the sale is completed, and never asks again,
  because an earlier report may already have used the mark. A sale completed before the store stopped and sent after it is refused: the sale
  and its money stay on the till, the cashier is told to ask a manager, and Retry works once the store declares it again. A server that
  ignores fields it does not know takes the sale instead and counts the payment in the session, so its expected cash is then higher than
  the till's.

**Amended 2026-12-27 (Front desk): a closure can't name less for a held payment than the store recorded.** The first rule was that the
closure's amount always stands. That lets a closure hide a shortage. Float 11.00, a 10.00 cash sale, 10.00 taken out of the drawer: the
closure names that payment as `external` 0.01 and counts 11.00, the variance is 0, and nobody is asked. With the new rule the store expects
21.00, the variance is -10.00, and a manager has to approve.

A larger amount still stands. A cashier takes 20.00, parks the sale and closes. The sale is finished the next day at 15.00 with 5.00 change,
and that order can reach the store before the first closure does. The first drawer was counted against 20.00. An amount that is too high can
only ask for a manager too early. A sale that reaches the store after its closure is not compared: the closure's figures stay as they were
stored.

**Amended 2026-12-24 (Front desk, #3253): cash of an earlier session that is given back is paid out of this one.** A sale can be parked with
a cash payment, its session closed, and the payment cancelled in a later session. The closed Z counted the cash in, and that stays right. The
later drawer gives the cash back, so its expected cash falls by that amount.

- When a captured cash payment is cancelled and the session that took it is closed, the till first records a `paid_out` movement in the
  session that is open now, and only then voids the payment. It does so only when that session's closure counted the payment: the closure
  lists it in its held payments. A closure from an older version has no such list; there a payment taken after the close was not counted. A
  payment that was not counted is only voided, because no drawer figure holds it. The amount is the payment less the change that was given
  on it. The movement's reason names the sale. No manager is needed.
- It is an ordinary `register.movement.record`, so no store needs a change. The X, the count and the Z of this session show it as cash paid
  out, not as a refund.
- Nothing is voided when no session is open here, when the movement can't be saved, when the session that took the cash is still open (the
  cash then goes back there), when this till doesn't know that session, or while either session is closing. The till says what to do.
- The movement's id is made from the payment's id (a UUID of version 8), so `pos_cash_movements` keeps its schema. A second press, or a press
  after a restart, finds the movement and finishes the void without a second pay-out. When a close raced the movement, the till reads the
  closure: a movement the closure doesn't list was never counted, so a new one is recorded. When nothing can prove it either way, the till
  does nothing and says so.
- When the movement was recorded but the payment is still on the sale, completing the sale takes that payment off first, says so and stops.
- Undo is refused for such a movement, because the payment it belongs to is voided.
- The till says before the press that the cash was taken in another session and that, if that session's close counted it, giving it back is
  recorded as paid out in this one.
- When a stored order of the same sale already holds the payment, nothing is recorded or voided. The till says that this copy can't be
  completed and to refund the order. Until the app restarts it then treats the copy like a reopened sale that another order finished
  (`finishedElsewhere`): completing or resuming the copy clears it, and one with a payment of its own is kept until that is given back.
  That includes a pre-filled payment of the same method and amount as one of that order, unless that order's payment has
  the same id or was made from it. One added before the app last started is still matched by method and amount.
  When `useSale` has no `orders`, `complete()` only refuses. A payment is the same one when its id matches, or for cash when it was taken at the same time: an
  older version saved ids that the order replaced. A close counts such a payment through the order, so its held payments list it only when
  the store rejected the order, or when the order was made after that close. While the orders are still loading, a payment the closure doesn't list stays unproven and is kept.
- A store that switched register sessions off cancels and completes as before, with no movement, when the app passes `earlierCash`.

**Amended 2026-12-30 (Front desk, #3517): cash taken with no session, once a closing report has named it, is cash of an earlier session.**
Such a payment carries the register that took it and no session. A closing report of that register names it under "taken without a register
session", and the next float holds it. The till reads that register's closing reports on this device when the payment is cancelled, or when its
parked sale is discarded with the cash given back:

- Named: a `paid_out` in the session open here, with the same question and the same movement id. With no session open here, nothing is done.
- Taken on this register and not named: the payment is voided at once, with no movement.
- Taken on this register, and a session that closed after the payment has no closing report yet: refused until the report is there.
- Taken on another register: named by that register's closing report, it is paid out here. Not named, it is refused. Give it back there, or
  close that register first.
- A payment with no session and no register (saved by an old version) is voided as before, and a discard does not ask about it.

Limits of this amendment:

- The app passes the register's `actions` to the sale as `earlierCash`. Without it such a payment can't be cancelled, only kept: the sale is
  finished and refunded. A sale that can't be completed, because the store's settings changed, is parked.
- A closure without the list (written before #3266) is judged by the time on the payment. If the device's clock was set back between the sale
  and that close, a payment the close did count can look later than it: it is then voided with no movement, and the drawer is short.
- A cash payment taken after its session closed is in no session's figures. That was so before; when its sale is completed, it stays so.
- If the app stops between the two writes and nobody opens the sale again, the drawer shows a pay-out nobody made. If the store switches
  sessions off in between, the till no longer looks for the movement, and completing the sale keeps the payment.
- A parked sale that a manager discards asks whether its cash was given back (#3273, ADR-103). In an app that does not pass its register to
  `useParkedSales` it records no `paid_out`, so cash given back then still leaves the drawer short.
- Cash only. A voided card payment of an earlier session moves no cash, but the closed Z still counts it in that method's takings.
- A parked cash payment that names no session and no register (saved by an old version) is voided as before, with no movement.
- The till assumes that cash a closing report named was counted into the next float, as it does for cash of an earlier session. If it had
  been put aside, the drawer shows a pay-out for money that was never in it.
- When cash taken with no session is cancelled at the same moment as its register closes, or as a late closing report is written, both can
  miss it: the closing report names a payment that was given back with no pay-out.
- Cash taken after a session's closing report and before the next session opens is named only by the next report. Given back during that next
  session, it is not recorded, although a counted opening float held it (#3582).
- A closing report names a parked payment only when the app gave the register its drafts. Cash it could not name is given back with no
  movement on the register that took it, and stays refused on another one.
- A cash payment saved without its tendered amount (an old build, or an app that adds the payment itself) is counted by a close at the full
  amount handed over, so that session's expected cash is too high by the change, with or without this amendment. The pay-out is less the change.

**Amended 2027-01-01 (Front desk, #3664): a payment stays in its session when its sale is finished elsewhere.**
"Money taken and its cash rounding follow the payment's session; number of sales, tax and discounts follow the sale's." The rule of 29 December
said every sales figure follows the sale's session. Read to the letter, a sale paid in two sessions had its first payment in no report at all.

**Example.** A sale of 4.00. The cashier takes 1.00 in session S1 and parks the sale. It is opened on another register in session S2, 3.00 is
taken there and the sale is finished. The report of S1 has 1.00 of expected cash, takings and sales total, and no sale. The report of S2 has
3.00 of each, and one sale with all its tax and discounts. The two sales totals add up to the 4.00, once. Before this change the 1.00
was in the drawer of S1 and in neither report: S1 was 1.00 over, and the sales totals were 1.00 short. The same happened when the sale was
finished with register sessions switched off; S1 now has its 1.00 there too.

- **S1 closed before the sale was finished.** Its report already has the 1.00, from the parked sale, and does not change. S2 has 3.00.
- **What a report of S1 shows.** Its sales total can be above zero with no sale counted. The tax and the discounts of the whole sale are in the
  report of the session that finished it, so in one report the tax need not match its sales total. Over all sessions it does, when every part of the sale was
  taken in a session and the sale was finished in one. Finished with sessions switched off, its tax and discounts are in no session, as before.
- **A sale the store refuses.** The 1.00 stays in S1 as held money, as it does for a refused sale of S1. When an admin rejected the sale, or it was
  settled away, nothing of it counts. A refused sale that is reopened and finished in S2 counts the payment once.
- **A card of S1 that the store has not confirmed** is not counted. S1's report lists it as left out. The
  session open on that till when the store's answer arrives lists it to check, else S1 does. What the store says after S1 closed corrects
  the next report of S1's register, once.
- **The field.** The order stores `otherSessionTakenAt`, the time of the latest till payment that names another session than the order does, or
  that names one when the order has none. It is an index only: it finds the sales, and each payment's own session decides. It is never sent.
  Order schema 40 stores it, and its migration sets it on stored sales whose payments name their session. It does not go back. No
  stored report is changed. A stored order whose payments cannot be read gets no mark, and the till still opens.
- **Not counted:** a payment marked `sentWithoutSession`. It has no session, and the rule above for it stays.
- **What the store is told.** At `order.create` 17 a payment names its session. A store below 17 gets the name only when it declares
  `paymentSession: 1`, and only while the till knows that the store does not have that session's closing report. The register outbox
  decides this from the store's own answers, never from the till's clock. In every doubt it can see (the till knows that another device closed the
  session, an answer was lost, the app was restarted with the closing in its queue) the sale goes as it does without the capability, so that the store's running total stays whole. A till that
  has not yet heard of a close on another device still names the session. The till never sends a
  sale that names S1 after its own report of S1, and that report waits for such a sale as long as it waits for the session's own sales.
  A sale already on its way is waited for until its request ends, also when the store stops declaring the capability meanwhile.
- **When S1's report went first,** the sale does not name S1. The store then counts the whole payment in S2, and the till counts it in S1: for
  a 12.00 sale with 5.00 taken in S1, the store shows 12.00 in S2 and the till 5.00 in S1 and 7.00 in S2. The sum is the same.
  A sale that is then finished with no session has no S2: its 5.00 is in no report of the store, whether S1 is named or not.
- **WooCommerce** has no such capability of its own. The connector declares it for the WCPOS versions it was measured on
  (`WOO_PAYMENT_SESSION_VERSIONS`). At any other version the till's report is right and the store's report of S1 misses the payment.
  WCPOS ties a sale's `mutationId` to the first order it got under it, and that order names its own session only while a payment names
  another one. So a sale whose answer was lost can come back in the other form, and WCPOS refuses it with
  `woo_rxdb_sync_bad_mutation_id`. The connector then sends the order once more in the other form, and no more than once.

## ADR-108 A closing report waits for its sales, on a store that counts them itself

- **Date:** 2026-12-26 · **Status:** Accepted · **Relates to:** ADR-068 (the ledger's strict order), ADR-078, ADR-082, ADR-077 (sales the
  store refused)

**Context.** The till sends sales and register facts through two outboxes that do not wait for each other. A store that keeps the till's own
figures (Medusa, Vendure) is not hurt by that. WCPOS works the closing report out itself, from the orders it holds when the report arrives. A
report that overtakes the sales of its session is short, and WCPOS puts the late sales on it as corrections. WCPOS v2 holds the report back for
this reason (`closure-wait.ts`).

**Decision.**

1. **A host option.** `closureWaitsForSales: { orders, backendNotFound }` on `createRegisterOutbox` and `useRegisterOutbox`. Without it nothing
   changes. A host for WooCommerce gives it; hosts for Medusa and Vendure leave it out.
2. **What holds the report.** The sales of its session that are still to be sent (`syncStatus: 'pending'`) and are not already counted in
   another session's closing report. A sale the store refused does not hold it, and neither does a sale whose recorded update the store cannot
   take. Refunds do not hold it.
3. **How long.** Until the last of those sales is answered, or for 30 minutes (`CLOSURE_WAIT_MS`). Time in which the store cannot be reached or
   asks for a sign-in is not part of the 30 minutes: then neither the sales nor the report can go, and a report let go in that time would leave
   first at the sign-in, before its sales. That time has its own limit of 24 hours (`CLOSURE_WAIT_STANDSTILL_MS`), because it can be that only the
   sales' requests fail: a browser reports an error page without CORS headers as a network failure. "Cannot be reached" means the 5 minutes
   after a request that got no answer at all (`network`); a timeout counts as an answer here, and so does a 403 that is not a sign-in (on the
   order-pay and register routes WordPress' `rest_forbidden` is one). Sales sent by the order-pay push count like the others. While the outbox
   is switched off neither time runs. Both are kept in memory only, so a restart starts them again. That alone would hold the report for ever at
   a till that is closed every night, so a report made 24 hours ago or more needs only 30 minutes of the two times together,
   in one go: the app stays open for them. A report's age counts from when the till stored it, which is normally the close.
4. **What waits behind it.** Everything later in that register's ledger, so the next opening never reaches the store before the closing report.
   Other registers' reports go on, also when this register's sales cannot be read. The till does not wait: the cashier opens the drawer and sells. Those sales go through the order outbox, so
   they can reach the store before their opening. That was possible before; now it can last as long as the wait.
5. **The report itself does not change.** It is printed at the close, so `unsyncedCount` stays what it was then, also when the sales went first.
6. **What the cashier sees.** `OutboxState.closureWaitsForSales` counts the sales waited for, and `SyncStatus` says so when it has nothing more
   urgent to say.

**Consequences.**

- Until the report goes, the store still has the session open, so another till cannot open that register there.
- A refused sale is counted in the till's report, because its money was taken, and the report does not name it. The store's figures lack it, and
  the unsent count covers only sales that had no answer at the close. The manager finds it under Needs attention. Holding the report for it would
  not help: it is not sent again until someone acts.
- After 30 minutes, or 24 hours out of reach, the report goes and WCPOS adds the late sales as corrections, as before this decision. From a
  day after the close, 30 minutes with the app open in one go are enough, whatever the reason. A till that was offline that long often sends the
  report first when the connection is back, before its sales.
- "In one go" ends with a gap of 30 minutes or more in which nothing was counted: the device slept, the outbox was stopped or switched off. The
  30 minutes then start again, so a till that wakes gives its sales time to go first. The two full limits, 30 answered minutes and 24 hours out
  of reach, keep what they had counted. A device that is never awake for 30 minutes between such sleeps has only those two. They
  count time awake: at two hours a day out of reach, in short stretches, the 24 hours take about 12 days.
- An old report that was let go and whose sending keeps failing for 30 minutes is held again, for up to 30 minutes at a
  time, until one of the two full limits is reached. If the connection comes back in such a time, the report waits for its sales
  again, for the rest of the 30 minutes at most.
- A failed read of the till's own updates does not end the minute checks, also while a sign-in is wanted.
- The report's age is read from the till's clock. A clock set forward by a day makes a new report count as old, but the jump is a gap,
  so it still waits its 30 minutes; a report dated in the future is
  not old, so it gets the longer limits until the clock has caught up.
- A sale holds the report of the session it is bound to. When part of its money was taken in another session, or it is carried to another
  session's check, that session's report does not wait for it.
- A report the store refused and that is put back later waits for its sales again, up to a new 30 minutes.
- The order outbox and the register outbox must be given the same `createBackendNotFound()` tracker. Without that this outbox cannot see that the
  sales fail for want of a connection or a sign-in, and the 30 minutes run on.

## ADR-109 A store that copies the customer's tax ids is not sent them

- **Date:** 2026-12-26 · **Status:** Accepted (front desk ruling, 2026-12-26: design A and orders schema 36) · **Relates to:** ADR-092
  (tax ids on a sale)

**Context.** WCPOS copies a customer's tax ids to a new order itself, with their label and their verification, when the order brings no
`tax_ids`. Our WooCommerce connector did not read a customer's tax ids, so a sale sent none and the copy was right. Once the connector reads
them, a sale would send type, number and country (ADR-092 1a), and WCPOS would store those in place of its better copy. And ids a cashier
removes on a sale would come back: a sale without ids sends no field, which WCPOS reads as "copy them".

**Decision.**

1. **A capability.** `customerTaxIdsCopied: true` says that the store gives a new order its customer's own tax ids when order.create names the
   customer and has no `taxIds`. A connector sets it in code. WooCommerce does; no other connector here does.
2. **A mark on the sale.** At such a store the sale's customer carries `taxIdSource`. `'customer'`: the list is the customer's own and was not
   touched on this sale. `'sale'`: the list was set on this sale, also when it is empty or was changed back. Setting the same list again does
   not count as touching it. The order keeps the mark, and so does a refused sale that is reopened. A sale that has a mark was made at such a
   store, so ids changed or removed while the capability cannot be read are marked too. When it cannot be read at payment, a removal keeps
   its mark and any other mark is dropped. A customer picked while the capability is not known gets no mark. Nor does a refused sale whose
   mark was dropped at payment get one when it is reopened: ids removed from it while the capability still cannot be read come back, and
   nothing says so.
3. **What is sent.** With `'customer'`: no `taxIds`, and the ids do not lift the version. With `'sale'`: the list, and an empty list when the
   ids were removed. Without a mark: as before. The mark counts only when the sale's customer has an id.
4. **When the extras do not go** a removal cannot be sent: below version 12, and in a part-quantity sale (version 16) with a coupon that has
   only its code. The orders list then says that the removed tax ids could not be removed at the store. A changed list does not go either; the
   store copies the customer's own ids, the ones the cashier replaced, and the list says that the tax ids couldn't be sent. Below version 3
   the order names no customer at all, so there is nothing to copy; the orders list says there too that the removed ids could not be removed.
5. **A list the till cannot take** (more than 10, a number over 64 characters, the same id twice) no longer blocks the customer at such a
   store. The customer is picked without ids, and the store copies its own list.
6. **Storage.** Orders go to schema version 36 with `customer.taxIdSource`. The migration changes no order.

**Checked on a real store** (WCPOS Pro 2.0.11, WooCommerce 10.4.3, 26 December 2026): an order with `tax_ids: []` has no tax ids, and one
without the field has both of its customer's, with country and label. The two requests were written by hand.

**Consequences.**

- When the cashier changes one id on a sale, the whole list goes without labels and verification, as ADR-092 1a sends it.
- When the till cannot take a customer's list (5), the sale and the till's own receipt show no ids, while the store's order has them all. Ids
  the cashier types then go in place of the whole list (#3325).
- A copy of a customer that a till synced before this version has no ids. The sale shows none, and the store still copies them. The cashier
  cannot remove them, because an empty list on a customer without ids changes nothing. This lasts until the till reads that customer again. It
  is the same in an app that gives `setCustomer` a customer without `taxIds`; both screens of the demo do.
- A list without a mark goes as the sale's own, without labels and verification. When the capability cannot be read at payment and that order
  then goes without its extras (4), the orders list says that the tax ids couldn't be sent, although the store copied the same ids itself.
- An app that parks carts itself must keep `taxIds` and `taxIdSource`. Without them ids the cashier removed come back on the order.
- The order-pay route stores no version for a sale, so there the till cannot say that a removal did not go.
- A customer whose id is not a number gets no customer and no tax ids on a WooCommerce order, and no notice. WooCommerce ids are numbers.
- A reopened store order carries no mark, and is saved as before.
- The schema step is one-way. After an app rollback the older app does not see orders stored at version 36. They are still there, and an
  upgrade shows them again.

## ADR-110 A price typed on the till stays when the sale comes back

- **Date:** 2026-12-29 · **Status:** Accepted · **Relates to:** ADR-092, #3544

**Decision.** A catalogue line whose unit price a cashier typed is marked, and re-pricing on resume leaves it and does not count it in the
message. Confirming the amount the line already has marks nothing. The mark is kept with the open or parked sale and on the stored order's line.

**Consequences.**

- A sale parked before this version has no mark, so its typed prices still move to today's price once.
- A price typed back to the catalogue's stays marked: it does not follow the catalogue either.
- When a scan joins a typed line, all of that line stays at the typed price.
- A sale the store refused keeps the mark when it is reopened; it is on the stored order's line, and is not sent or printed.
- Nothing removes the mark, on purpose: a cashier's price is changed by a cashier. An app that sets a price nobody typed passes `typed: false`.

## ADR-111 The payment method of a finished sale is changed on the store first

- **Date:** 2026-12-31 · **Status:** Accepted · **Relates to:** ADR-078, ADR-107, #3618

**Decision.** A payment recorded under the wrong method (12.00 as cash that was paid by card) can be recorded under the right one. The till
asks the store and changes nothing until the store says yes. No money is taken or given back, and the sales total, running total, tax and
balance never move. After the yes the amount counts under the new method in expected cash and takings.

It is offered only when all of these hold:

- the store lists the ability (WooCommerce: `tender_correction` in `/status`);
- the store accepted the sale, and no later sale replaced it;
- the sale is this register's, the payment belongs to the session it has open now, and the drawer is not being counted;
- no part of the payment was paid back and no hold on it was cancelled;
- the payment was recorded by hand (cash or an external method), not by a provider, the store's server or its payment page;
- the sale has no refund, except one the store rejected;
- no other change of this payment waits for an answer.

The change is written on the stored sale before the store is asked. When the first request ends before anything was sent, or with a no,
the change is dropped. When it was sent and no answer comes, the payment stays under its old method and the sale keeps the change as not
confirmed. Asking again sends the same change while the session is open or being counted. After the close it
only reads. A change found on the store is recorded. When the store refuses, no longer has the sale, or answers that the change is not
there, the change is dropped. When the store's payments could not be read (no answer, a refused login, a refused read), the change keeps
waiting, because the first request may have landed. Asking again does not look again for a refund or a later sale; the store judges those.

A copy of the sale that the till still holds (parked, in the cart, or cash to give back) knows its payment by the method it was taken
with, not by the one it has now. Otherwise the same payment would be counted, or handed back, a second time.

The closing report names both kinds, for information: `breakdowns.tender_corrections` for changes the store confirmed before the close,
`breakdowns.tender_corrections_unconfirmed` for changes without an answer. The second kind is still counted under the old method, and the
report says that the store may count it under the new one. A written report never changes.

**Consequences.**

- A change confirmed after the close moves the sale's payment and is on no report: not on the one already written, nor on the next.
- After the close, a request still on its way can reach the store after the till has read that the change is not there. The till then shows
  the old method and the store the new one. The payment method can be looked up on the order in the store.
- A change waits for as long as the store's payments can't be read, and nothing on the till dismisses it. The register can still close;
  the amount counts under the old method, and a further change of that payment is refused until then.
- The till also looks by itself for a change that waits, in `useOrderOutbox`: at start, then after 10 seconds, a minute
  and every five minutes; a change or a check by hand starts these waits again. It only reads and records only a yes; it never sends a
  change again and never drops one. A change older than a day is read until the store has answered once in that run.
- A payment a reader took keeps its capture mode on the stored sale, so it is not "recorded by hand". Two cases have no such mark: a
  payment stored before this version, and one on a refused sale that was reopened and finished again. Both are told apart only by the
  till's list of methods: `SalePayments` gives no button when the payment's own method is listed with a reader. The mode is not carried
  back on reopening because `useSale` does not restore a draft with a `device` payment: after a reload the sale would be among the
  parked sales, with its payments, instead of in the cart.
- A yes that comes between the count and the report's own read makes the report differ from the count by that payment, as with "Check
  again". The report shows the change and the difference.
- Another till does not learn of the change.
- Payments of a closed session, or taken on another register, can't be changed here.
- The stored payment keeps what it was (`correctedFrom`, oldest first), with who asked, who approved and when.
