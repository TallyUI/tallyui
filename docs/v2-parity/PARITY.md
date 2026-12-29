# v2 parity checklist: screen by screen against demo.wcpos.com

- **Date:** 2026-11-17 (refresh of the 2026-11-10 round); Tally Woo column
  re-scored from code 2026-11-23; shared-library claims checked against main
  2026-11-26 · **Owner:** the
  TallyUI shared-libraries worker
- **Reference:** WCPOS 2.0.0 at `https://demo.wcpos.com/pos`; its source is
  `packages/core/src/screens/main` in the WCPOS monorepo.
- **Compared:** Tally Woo, medusapos (`https://demo.medusapos.com`) and
  vendurepos (`https://demo.vendurepos.com`), as a cashier sees them today.
- **Plan:** each row names the unit in [PLAN.md](PLAN.md) or the merged
  TallyUI PR that closes it, or `new` when nothing covers it yet.

Every row has:

- a **status**:
  - `match`: a cashier would not notice a difference. It is given only with a
    fresh demo screenshot beside v2's.
  - `close`: the same job gets done, with a different look or one step more.
  - `gap`: the screen exists but misses something a v2 cashier uses.
  - `missing`: there is no such screen or control.
  - `not reachable`: no public demo to look at, and for Tally Woo no
    row of the code read covers it (see below).
  - `done`: the app's own check found the job closed on its main, read
    from the code and its demo notes. Nobody has put a fresh screenshot
    beside v2's yet, so it is not `match`.
  - `disputed`: the same check found the rest of the row closed, and what
    is left is a difference the app keeps on purpose or a decision has
    parked. The row names it. It stays open until the front desk rules.
- a **kind**:
  - `feature`: the cashier cannot do the job, or does it another way;
  - `visual`: the job is the same, but the screen looks or is laid out
    differently;
  - `motion`: v2 animates something that the app snaps or does not show.
- a **fix location**: `@tallyui/components` when one shared change reaches
  every app, or the one app (`medusapos`, `vendurepos`) when the shared part
  already exists and the app has not adopted it or the gap is its own.
- an **owner**, on every open row (`-` on a `match` or `done` row), read from the
  code on main, not from the row text:
  - `host`: every shared part the row needs is on main, so the app
    closes it alone;
  - `shared`: a TallyUI package (components, pos, core, primitives,
    theme, database, storage-sqlite or a connector) still has to do
    something. A row with both a shared and an app part is `shared`; its
    app part is on that app's list too.
  - `shared, held <date>`: the front desk has parked the shared part on that
    date. The row still counts as open and as `shared`, but nobody builds it
    until the hold is lifted. The shared-libraries work on this map is done
    when no open `shared` row is left that is not held.

## How each app was reached

- **v2:** `https://demo.wcpos.com/pos`. Sign in with the user name and
  password the WordPress sign-in page prints for the public demo, then join
  the "Front Counter" register. Every shot uses one open cart (order #35898,
  "POS - Open", one Affirm Water Bottle). Nothing was paid, refunded, closed
  or saved there: the tender, refund and register-close screens were opened
  and then left. The motion clip that adds a line removed that line again.
- **medusapos:** `https://demo.medusapos.com`, then "Enter the demo" as the
  cashier. The register was opened with a 100 float. To reach the receipt,
  one cash sale of a Butter Croissant was completed. The close count was
  started and left with "Back to selling".
- **vendurepos:** `https://demo.vendurepos.com`, then "Enter the demo". The
  register was opened with a 100 float. To reach the receipt, orders and
  refund screens, one cash sale of a Cold Brew was completed. The refund form
  was opened and closed without refunding.
- **Tally Woo:** scored from a code read, with no screenshots: the
  2026-11-23 code parity table, monorepo 3a43096a3 against
  tallyui-woocommerce 1778057 with @tallyui/* 4.2.0 (the table is kept
  outside the repo; its row numbers are cited below).
  - Its demo is still not reachable: the README's demo
    (`https://tallyui-woocommerce.vercel.app`) asks for a WCPOS cashier
    account, and the demo store that ADR 0007 names is behind a password
    kept outside the repos.
  - `match` is never given from code, since it needs a fresh screenshot.
    Every row cites the table's row numbers.
  - The Tally Woo screens below are still from 2026-11-10.

The screenshots are JPEG at quality 70:

- 1280x800, plus 390x844 for the phone sale screen;
- taken on 2026-11-17 between 15:00 and 16:10 CET;
- taken with Playwright Chromium, using scratch scripts kept outside the repo
  (the 2026-11-10 round used [`scripts/parity/capture.mjs`](../../scripts/parity/capture.mjs));
- with demo passwords printed on a sign-in page masked before the shot.

Motion clips are GIFs of a Playwright video:

- recorded at 1280x800 (and 1280x720 for the keypad), saved at half size;
- each under 1 MB;
- in `screens/<app>/motion/`.

## Scoreboard

There are 33 screen sections and 5 motion rows. The counts are per app.

| App | match | done | disputed | close | gap | missing | not reachable |
|---|---|---|---|---|---|---|---|
| Tally Woo | 0 | 0 | 0 | 3 | 28 | 2 | 5 |
| medusapos | 1 | 29 | 5 | 1 | 1 | 1 | 0 |
| vendurepos | 1 | 0 | 0 | 19 | 15 | 3 | 0 |

Open rows (neither `match` nor `done`), by kind:

| App | feature | visual | motion | open in all |
|---|---|---|---|---|
| Tally Woo | 27 | 6 | 5 | 38 |
| medusapos | 6 | 2 | 0 | 8 |
| vendurepos | 19 | 13 | 5 | 37 |

Recounted from the rows on 2026-12-20 (1780d1f50): the tables above had
left out the Partial terminal capture section, one `missing` feature row
per app. No row's status changed.

Later that day the medusapos rows moved to what medusapos's own check found
on its main (ae3558fe, `@tallyui/*` 6.50.0): 28 rows are `done` and 5
`disputed`. Its 3 shared rows stayed open; two of them name the part the app
has since closed. That evening the receipt row became `done` too, which
makes 29. The price row lost its shared part on all three apps the
same day, since v2 does not apply the price as you type. The check read the code and the app's demo notes. It does
not show how the motion rows look. The screenshots and clips below, and the
text under each table, are from before it.

On 2026-12-22 the section [Menus and pickers on a phone](#menus-and-pickers-on-a-phone)
was added: one open shared row per app. The counts above and below include it.

Open rows by owner, recounted on 2026-12-20, with that section added:

| App | host | shared | open in all |
|---|---|---|---|
| Tally Woo | 28 | 10 | 38 |
| medusapos | 5 | 3 | 8 |
| vendurepos | 33 | 4 | 37 |
| All | 66 | 17 | 83 |

Of the 17 shared rows, 7 are held since 2026-12-20: the decimal quantity
keypad, picking a customer offline, the store's own open orders, the three
partial terminal capture rows, and writing a cancelled payment back to the
Woo store. The other 10 can be built.

Re-checked against main on 2026-12-19 (856fc9ea1), from the code, not the row
text: 44 open rows whose shared part is now done on main name the app as
their fix location, with the PR or path in the row or its Closes it. Their
status is unchanged, since a status scores what each app's demo shows and
only a fresh screenshot moves it. 14 open rows still name a shared package,
each for a part still open there (for example partial-as-tender, connector writes).

What changed since 2026-11-10:

- Both apps now have v2's shell, from the shared components merged since
  then:
  - the icon rail;
  - the QTY/ITEM/PRICE/TOTAL cart table;
  - one Checkout button;
  - open orders as tabs;
  - the line keypads with −5/−10/−15%;
  - the register side sheet;
  - a Reports screen;
  - ten themes.
- The open rows are now:
  - the tender and split flow;
  - receipts;
  - coupons;
  - the category tiles, merged in #823 but not adopted by either app;
  - offline;
  - motion: v2 animates its lines, sheets and lists, and TallyUI draws them
    with no enter or exit animation;
  - a set of rows only medusapos misses (orders, order detail, refund,
    customers) and two only vendurepos misses (cart note, cashier sheet).

## Next, by what a cashier notices first

Shared rows first: one fix reaches both apps.

medusapos has since closed its part of this list, except the `disputed`
points in its rows (2026-12-20). What is left here is for vendurepos and
Tally Woo.

1. **Category tiles** ([Categories](#categories); visual; each app adopts #823).
   The first screen shows a row of chips. In v2 it is coloured tiles with
   product counts.
2. **Tile press and add feedback**
   ([Motion: product tile press and add](#motion-product-tile-press-and-add);
   motion; each app).
   - v2 shows a count badge on the tile and an "added to cart" toast.
   - medusapos shows neither.
   - Neither app has a press state.
   - All three are done in `@tallyui/components` (#634, #866, #959); the apps
     adopt them.
3. **Cart line enter and leave**
   ([Motion: cart line enter and leave](#motion-cart-line-enter-and-leave);
   motion; each app). v2 lines swipe and fly off when removed.
   In both apps a line pops in and vanishes. The shared swipe is merged
   (#1401, #1404) and published in 5.3.0, as is the row's add pulse and
   leave collapse (#887); the apps take that version.
4. **Tender** ([Tender](#tender); visual; each app). v2 replaces
   the products column with the tender pane and turns the cart into a
   payments ledger. The apps tender inside the cart column, and Complete sale
   is a separate step. PLAN unit 16 is merged, and v2's layout and its
   one-step completion (`completeOnPaid`, #2124, opt-in) are in
   `@tallyui/components` for the apps to adopt (see [Tender](#tender)).
5. **Split payment** ([Split payment](#split-payment); feature;
   each app). It is missing in both apps; vendurepos's demo card
   still advertises it. PLAN units 14 and 16 are merged, and the shared Split
   is done (#894); it needs adoption.
6. **Receipt** ([Receipt and print](#receipt-and-print); feature;
   each app). Neither app offers a template, printer, email or
   PDF, though `ReceiptSheet` has them (see [Receipt and print](#receipt-and-print)).
   PLAN unit 28 is partly done; 29 is merged.
7. **Coupon** ([Coupon](#coupon); feature; each app). Shared coupons
   (#712–#792) are merged, but neither demo offers a coupon code.
8. **Offline** ([Offline](#offline); feature; each app). Neither
   app says the till is offline, though the toast and the Offline pill exist
   (see [Offline](#offline)). PLAN unit 34 (34a, 34b, 34c); 34a's lost-response
   report is the one shared part still open.
9. **Sheet and modal open and close**
   ([Motion: sheet and modal open and close](#motion-sheet-and-modal-open-and-close);
   motion; each app). The shared slide is in `ui/dialog/motion.ts`.
10. **Lists and skeletons**
    ([Motion: list transitions and skeletons](#motion-list-transitions-and-skeletons);
    motion; each app). The shared skeletons, column fades (#1155, #1661) and
    category deal are done.
11. **Products screen** ([Products](#products); feature;
    each app). Both apps have only the read-only table on the
    sale screen; the shared Products screen is done (#945, #1511).
12. **Filter pills** ([Product search and scan](#product-search-and-scan);
    feature; each app). `ProductFilterBar` has every v2 pill.
    `Catalogue` applies In Stock and On Sale (#1352), and Featured (#1419) for a
    connector with the optional `getFeatured` trait (WooCommerce only so far);
    the apps adopt the pills.

Rows only one app has:

13. **Keypad over the till**
    ([Motion: price keypad over the till](#motion-price-keypad-over-the-till);
    vendurepos). A white backdrop blanked the products and the cart behind the
    keypad, at both 1280x800 and 1280x720. Fixed in `@tallyui/primitives`
    (f1748d1b, #867); vendurepos takes the new version.
14. **medusapos orders, order detail and refund** ([Orders list](#orders-list),
    [Order detail](#order-detail), [Refund](#refund); medusapos). Done
    in the app (2026-12-20), except the two `disputed` points in the order
    detail row.
15. **vendurepos cart note** ([Cart note](#cart-note); vendurepos). The app
    should adopt the cart note row (#820).
16. **vendurepos cashier sheet**
    ([Cashier switch and sign-out](#cashier-switch-and-sign-out); vendurepos).
    It has email, store and Sign out only.
17. **Cart line record editor** ([Cart line: edit the whole line](#cart-line-edit-the-whole-line);
    feature; each app). v2's swiped line offers Edit, which opens
    the whole line in one form. `@tallyui/components` has Edit in the strip and a
    record form for name, SKU and regular price (R4, #1565); meta, categories and
    the JSON tab are out (front desk ruling, 2026-11-30).

## Audit disagreements

Each app keeps its own audit. All three were last dated 2026-11-10 and were
read here without changes.

- **medusapos** `AUDIT.md` (and `DEMO-PARITY.md`, 2026-11-16, "1/44 match")
  disagreed with the demo. Both have been updated since, and the rows below
  follow them as of 2026-12-20. In November:
  - it says Reports are missing, but there is a Reports screen;
  - it says Theme is missing, but there are ten themes;
  - it says tender has no keypad, but the tender pane has one;
  - it says open orders are missing, but there are sale tabs;
  - it says offline is "Has", but no offline indicator shows.
- **vendurepos** `AUDIT.md` (and `CHECKLIST.md`, "21/56") disagrees with the
  demo:
  - it says there is no order detail view, but there is a detail page;
  - it says refund has no till UI, but there is an inline refund;
  - it says Customers, Reports and Theme are missing, but all three exist;
  - it says offline is "Present", but no indicator shows;
  - the demo card offers "Split a payment", but the tender has no Split.
- **Tally Woo** `AUDIT.md` (DEMO-PARITY round 15, "No row reached match")
  cannot be checked: there is no reachable demo.

---

## Login and store pick

**v2:** a WordPress sign-in page, then a "which register are you at" list
for a new device.

| App | Status | Kind | Fix in | What differs | Owner |
|---|---|---|---|---|---|
| Tally Woo | gap | feature | Tally Woo | Connect and saved sites match, but a store behind a Cloudflare challenge fails to connect, the first store is always taken, and there is one local register (rows 3, 4, 134 missing) (code read 23 Nov, rows 1, 2, 3, 4, 134). | host |
| medusapos | done | feature | | The demo sign-in, then the shared `RegisterPicker` and `OpenRegisterCard`. | - |
| vendurepos | close | feature | vendurepos | A demo card with one "Enter the demo" button; the register opens straight onto an opening-float form. | host |

| v2 | Tally Woo (11-10) | medusapos | vendurepos |
|---|---|---|---|
| ![v2 sign-in](screens/v2/login.jpg) | ![Tally Woo connect](screens/tally-woo/login.jpg) | ![medusapos demo page](screens/medusapos/login.jpg) | ![vendurepos demo page](screens/vendurepos/login.jpg) |
| ![v2 register pick](screens/v2/store-pick.jpg) | ![Tally Woo refused](screens/tally-woo/store-pick.jpg) | ![medusapos register pick](screens/medusapos/store-pick.jpg) | (one demo store, no pick) |

**Closes it:** PLAN unit 31 (register directory) is merged in core.
`listRegisters()` is in the Woo connector (#1121); Medusa and Vendure have
none. The sign-in itself is
each platform's own.

## Sale screen, wide

**v2:**
- an icon rail;
- products and cart in two columns;
- photo tiles;
- filter pills;
- the QTY/ITEM/PRICE/TOTAL cart table with taxes per rate;
- one "Checkout $X" button;
- open orders as tabs under the cart.

| App | Status | Kind | Fix in | What differs | Owner |
|---|---|---|---|---|---|
| Tally Woo | gap | feature | Tally Woo | The rail, screen bar and cart header match, but the rail has a fixed width, 640 to 899 px gets the phone layout, taxes always itemise as "Tax n%", and with no outbox the tender reads "Taking payment arrives in the next update" (code read 23 Nov, rows 9, 10, 12, 14, 15, 49, 83, 92, 93). On main (checked 20 Dec 2026): `POSLayout` `breakpoint` sets where the wide layout starts, and `Cart` `taxDisplay="single"` shows one tax line (f20b7d290). | host |
| medusapos | done | visual | | `Catalogue` with poster tiles and product thumbnails in the tiles and the table. | - |
| vendurepos | close | visual | `@tallyui/components` | The same shell, with photo tiles. There is a title bar with "Sync now" and "Register ›" over the rail, and the cart column is narrower. | host |

| v2 | medusapos | vendurepos |
|---|---|---|
| ![v2](screens/v2/sale-wide.jpg) | ![medusapos](screens/medusapos/sale-wide.jpg) | ![vendurepos](screens/vendurepos/sale-wide.jpg) |

**Closes it:**
- the shell: done (#631, #637, #643, #644, #686, #723, #765–#768,
  #772–#775);
- photos: medusapos maps product thumbnails into its tiles.

## Sale screen, phone

**v2:** at 390 px, products and cart are two bottom tabs, and the cart tab
carries a count badge (the total is on the Checkout button above it;
re-read from `sale-phone.jpg`, 19 Dec 2026).

| App | Status | Kind | Fix in | What differs | Owner |
|---|---|---|---|---|---|
| Tally Woo | gap | visual | Tally Woo | The Products and Cart tab bar and the phone drawer are there; the tab bar has no count animation or haptic (code read 23 Nov, rows 11, 17). | host |
| medusapos | done | visual | | The app's own bottom tabs, with the cart count and a "New" badge. | - |
| vendurepos | close | visual | vendurepos | Products and Cart are tabs at the top, not the bottom. The shared bottom tabs are done (#961); the app passes `tabBar="bottom"`. | host |

| v2 | medusapos | vendurepos |
|---|---|---|
| ![v2](screens/v2/sale-phone.jpg) | ![medusapos](screens/medusapos/sale-phone.jpg) | ![vendurepos](screens/vendurepos/sale-phone.jpg) |

**Closes it:** PLAN unit 4 (Scale) is merged. One bottom-tab layout in the
shared shell is done (#961; `POSLayout tabBar="bottom"`, demo `apps/demo/app/pos/phone-sale.tsx`).

## Menus and pickers on a phone

**v2:** on a phone, every menu, select, combobox and popover on a trigger opens as a
bottom sheet: full width, rounded top corners, the screen dimmed behind it. A press
outside, Escape, Android's back button or a pick closes it. On a wider screen it stays
anchored to its trigger. Read from `packages/components/src/lib/overlay/index.tsx`
(`AnchoredOverlay`) and v2's own gallery snapshots (`select--sheet`,
`dropdown-menu--sheet`, `combobox--sheet`, `popover--sheet`), monorepo 8d1161be2.

| App | Status | Kind | Fix in | What differs | Owner |
|---|---|---|---|---|---|
| Tally Woo | gap | visual | `@tallyui/components` | On a phone the shared comboboxes and the customer picker stay anchored to their trigger, as on a wide screen (read from the shared code; the app's demo was not looked at). Selects, dropdown menus, `PopoverContent`, the order date filter, the report date range, the menu chips, the tax and variations pickers and the cart line's keypad open as a bottom sheet. | shared |
| medusapos | gap | visual | `@tallyui/components` | On a phone the shared comboboxes and the customer picker stay anchored to their trigger, as on a wide screen (read from the shared code; the app's demo was not looked at). Selects, dropdown menus, `PopoverContent`, the order date filter, the report date range, the menu chips, the tax and variations pickers and the cart line's keypad open as a bottom sheet. | shared |
| vendurepos | gap | visual | `@tallyui/components` | On a phone the shared comboboxes and the customer picker stay anchored to their trigger, as on a wide screen (read from the shared code; the app's demo was not looked at). Selects, dropdown menus, `PopoverContent`, the order date filter, the report date range, the menu chips, the tax and variations pickers and the cart line's keypad open as a bottom sheet. | shared |

**Closes it:** the shared `Select` and `DropdownMenu` are bottom sheets on a phone
(slice 1), and so is `PopoverContent` with the date filters and menu chips built on it
(slice 2), the tax and variations pickers (slice 2b), and the cart line's and count
keypads (slice 4).
A native app also wraps its root in `SheetInsetProvider`. A popover with text
fields passes `sheet={false}`, because the on-screen keyboard could cover a sheet. Still to
do are `Combobox` and the customer picker, which need a check with a real phone keyboard.
Tooltips and the right-click menu stay as they are, as in v2.

## Product search and scan

**v2:** one search box with a scan button and filter pills (In Stock,
Featured, On Sale, Category, Tags, Brands); results stay as tiles.

| App | Status | Kind | Fix in | What differs | Owner |
|---|---|---|---|---|---|
| Tally Woo | gap | feature | Tally Woo | Search and scan work locally, but search has no debounce or meta keys, there is no Featured or Brands pill, an out-of-stock scan is always refused, there is no BLE, and nothing looks the store up when a search or scan misses (row 53 missing) (code read 23 Nov, rows 52, 53, 56, 57, 59, 60, 61, 62, 63). On main (checked 20 Dec 2026): `Catalogue` `searchDebounceMs` and `searchText` (78b75dd9b), the Featured pill (`getFeatured`, #1419), the Brands pill (26377f65), `DeviceScanControls` for BLE (#1558) and `onCodeMiss` for a miss (56155368c); an out-of-stock scan is refused only under `preventOverselling` (#1575). | host |
| medusapos | disputed | feature | medusapos | In Stock, On Sale, Tag and Collection pills, and a store lookup on a scan miss. One point is open: no Featured or Brand pill, since Medusa has neither. | host |
| vendurepos | close | feature | vendurepos | The same, plus a scan button; only an In Stock pill. The shared pills are the same. | host |

| v2 | medusapos | vendurepos |
|---|---|---|
| ![v2](screens/v2/search.jpg) | ![medusapos](screens/medusapos/search.jpg) | ![vendurepos](screens/vendurepos/search.jpg) |

**Closes it:**
- the scanner: done (#692–#734, #825–#828);
- the Featured, On Sale, Tag and Brand pills: done in the library
  (`ProductFilterBar`: the chips in d96bfc25, term groups in 26377f65). On
  Woo, the term-feeds connector unit carries their data;
- the pill copy: the Tags and Brands pills read v2's plural labels (`common.tags`, `common.brands`; FILTER-BAR-PLURAL-COPY).

## Categories

**v2:** the product column opens on coloured category tiles with a product
count ("Clothing · 160 products"), then a breadcrumb.

| App | Status | Kind | Fix in | What differs | Owner |
|---|---|---|---|---|---|
| Tally Woo | gap | feature | Tally Woo | Browse by categories and tags is there; brands and shortcuts are listed but disabled (row 55 missing) (code read 23 Nov, rows 54, 55). | host |
| medusapos | done | visual | | `Catalogue`'s category tiles and category nav; tiles are the default. | - |
| vendurepos | gap | visual | vendurepos | The same chips. | host |

| v2 | medusapos | vendurepos |
|---|---|---|
| ![v2](screens/v2/categories.jpg) | ![medusapos](screens/medusapos/categories.jpg) | ![vendurepos](screens/vendurepos/categories.jpg) |

**Closes it:** the category browse in components is merged (#823, on #634).
Each app adopts it.

## Variable product

**v2:** the tile drills into the product, with attribute chips (size, colour)
to pick the variation.

| App | Status | Kind | Fix in | What differs | Owner |
|---|---|---|---|---|---|
| Tally Woo | close | visual | Tally Woo | Variations in place, as a popover or as expanded rows, with the attribute picker; look not compared (code read 23 Nov, row 58). | host |
| medusapos | done | visual | | `Catalogue`'s variant tiles and attribute chips. | - |
| vendurepos | close | visual | vendurepos | The same variant list. The shared chips are the same. | host |

| v2 | medusapos | vendurepos |
|---|---|---|
| ![v2](screens/v2/variable.jpg) | ![medusapos](screens/medusapos/variable.jpg) | ![vendurepos](screens/vendurepos/variable.jpg) |

**Closes it:** the variations popover (#736) is merged. The attribute chips
are done (`packages/components/src/product/variant-tile.tsx`, one chip per option value as in v2's `option-chips.tsx`; `variation-picker.tsx`). Attributes on the line are #495, needs-paul.

## Cart line: quantity

**v2:** the QTY box opens a keypad beside the line, with − and + and a trash
button.

| App | Status | Kind | Fix in | What differs | Owner |
|---|---|---|---|---|---|
| Tally Woo | gap | feature | `@tallyui/components`, Tally Woo | The quantity keypad and add or split line are there, but a decimal quantity throws and nothing guards against overselling (rows 66, 67 missing) (code read 23 Nov, rows 65, 66, 67, 69). On main (checked 20 Dec 2026): the overselling guard (#1575, #1646) and decimal quantities on the wire (order.create 16, #2425, #2427, #2429); the decimal keypad (D1-PR4) is still held. | shared, held 2026-12-20 |
| medusapos | done | visual | | The shared keypad popover; Done or a press outside commits. | - |
| vendurepos | close | visual | vendurepos | The same keypad, with Discount added. The shared keypad is the same. | host |

| v2 | medusapos | vendurepos |
|---|---|---|
| ![v2](screens/v2/line-quantity.jpg) | ![medusapos](screens/medusapos/line-quantity.jpg) | ![vendurepos](screens/vendurepos/line-quantity.jpg) |

**Closes it:** the keypad is done. The −, + and trash buttons and dropping
Apply are done (42e15170, #989, `line-popover.tsx`; demo `?commit=close`, #1785).

## Cart line: price and discount

**v2:** the price opens a keypad with −5%, −10% and −15%. ✓, Enter or a press
outside writes the new price, and the old one shows struck through; typing
alone changes nothing on the line. There is no separate line-discount form.

| App | Status | Kind | Fix in | What differs | Owner |
|---|---|---|---|---|---|
| Tally Woo | close | visual | Tally Woo | The price keypad with quick-discount keys is the library's line popover; look not compared (code read 23 Nov, row 69). v2's commit on close is `lineCommit="close"`. | host |
| medusapos | done | visual | | The shared keypad popover with `lineCommit="close"`: no Apply or Cancel, and Done or a press outside writes the price. | - |
| vendurepos | close | visual | vendurepos | On 17 Nov: the keypad and quick discounts, plus Discount, Apply and Cancel buttons. The app takes v2's commit on close with `lineCommit="close"`. | host |

| v2 | medusapos | vendurepos |
|---|---|---|
| ![v2](screens/v2/line-price.jpg) | ![medusapos](screens/medusapos/line-price.jpg) | ![vendurepos](screens/vendurepos/line-price.jpg) |

**Closes it:** the keypad is done. Dropping Apply and Cancel is done: with
`commit="close"` the popover is v2's grow keypad, and Done or a press outside
writes the price (42e15170, #989; `packages/components/src/sale/line-popover.tsx:54`),
which the apps take by passing it. The old price struck through is done on the
line (`packages/components/src/cart/cart-line.tsx:87`). Nothing shared is
open. This map used to say that v2's line changes while the cashier types; it
does not (read 20 Dec 2026): v2's price keypad calls `onChange` only when it
closes, and its own test pins that (`packages/components/src/price-keypad` in
the WCPOS monorepo). See also
[Motion: price keypad over the till](#motion-price-keypad-over-the-till).

## Cart line: edit the whole line

**v2:** swiping a product line open shows Edit and Remove. Edit opens the line
in a record dialog: a form with name, quantity, price and regular price, SKU,
categories and meta, plus a JSON tab
(`pos/cart/cells/edit-cart-item-button.tsx`, `edit-line-item/form.tsx`).

| App | Status | Kind | Fix in | What differs | Owner |
|---|---|---|---|---|---|
| Tally Woo | gap | feature | Tally Woo | The app's lines edit per cell (quantity and price popovers) until it takes the components release with R4's record form (name, SKU, regular price; no categories, meta or JSON tab). The shared form is done (#1565); the app adopts it. | host |
| medusapos | done | feature | | The swipe strip's Edit opens the shared `LineRecordEditor`. | - |
| vendurepos | gap | feature | vendurepos | The same. | host |

**Closes it:** `@tallyui/components` Cart's product-line strip offers Edit
beside Remove, and Edit opens an inline record form (name, SKU, regular price)
that writes changed fields through `sale.updateLine` (R4). The per-cell
popovers stay as they are. Categories, meta and the JSON tab are left out
(front desk ruling, 2026-11-30); each app gets the form on its next
components bump.

## Fee and shipping

**v2:** the cart's "+" menu holds Add new customer, Misc product, Fee,
Discount and Shipping. The fee sheet has a name, an amount in $ or %,
"Amount includes tax" and a tax rate.

| App | Status | Kind | Fix in | What differs | Owner |
|---|---|---|---|---|---|
| Tally Woo | gap | feature | Tally Woo | The add menu is there, but the fee add form has no percent or includes-tax switch, shipping has no method select, and the misc product has no SKU, virtual, downloadable or categories (code read 23 Nov, rows 73, 74, 75, 92). Virtual and downloadable: the ChargeForm rows are in components (D6-1, #1658); the wire (ADR-099, order.create 14) is carried by connector-woocommerce (`commands/transport.ts:234`). On main (checked 20 Dec 2026): `ChargeForm` `allowPercent` and `amountIncludesTax` (2c680adb4), `shippingMethods` (1387aa1ed) and the misc `sku` (aab706bd3). | host |
| medusapos | disputed | feature | medusapos | The fee takes a percent and an includes-tax switch. One point is open: the shipping form has no store shipping methods. | host |
| vendurepos | close | feature | vendurepos | "Add charge" expands inline (Fee, Shipping, Custom item), with a name, an amount and tax-class chips; no %. | host |

| v2 | medusapos | vendurepos |
|---|---|---|
| ![v2 menu](screens/v2/fee-shipping.jpg) | ![medusapos](screens/medusapos/fee-shipping.jpg) | ![vendurepos](screens/vendurepos/fee-shipping.jpg) |
| ![v2 fee](screens/v2/fee.jpg) | ![medusapos fee](screens/medusapos/fee.jpg) | ![vendurepos fee](screens/vendurepos/fee.jpg) |

**Closes it:** the fee percent and includes-tax switch are done in `ChargeForm` (`allowPercent`, `amountIncludesTax`, 2c680adb4), as are the shipping method select (`shippingMethods`, 1387aa1ed) and the misc SKU (`sku`, aab706bd3); each app adopts them (checked 20 Dec 2026).

## Coupon

**v2:** "Add Discount" has two tabs, Quick discount and Coupon; the coupon
tab picks from the store's coupons.

| App | Status | Kind | Fix in | What differs | Owner |
|---|---|---|---|---|---|
| Tally Woo | gap | feature | Tally Woo | Coupon validation is faithful, but coupons are picked from synced ones only with no typed code, and the order discount is a library discount, not v2's server coupon line (code read 23 Nov, rows 76, 77). On main (checked 20 Dec 2026): the Coupon tab applies a typed code (`DiscountForm`, f64c6082c), and connector-woocommerce writes `coupon_lines` (`commands/transport.ts:298`). | host |
| medusapos | done | feature | | `DiscountForm`'s Coupon tab, with the store's coupons or a typed code. | - |
| vendurepos | gap | feature | vendurepos | "Order discount" (Percent or Amount) inline; no coupon code. | host |

| v2 | medusapos | vendurepos |
|---|---|---|
| ![v2](screens/v2/coupon.jpg) | ![medusapos](screens/medusapos/coupon.jpg) | ![vendurepos](screens/vendurepos/coupon.jpg) |

**Closes it:**
- shared coupons are merged (#712, #725, #787, #791, #792);
- each app wires its platform's promotions to them (Medusa promotions,
  Vendure coupon codes).

## Customer pick

**v2:** "Customer: Guest" in the cart header opens a search dropdown over the
store's customers, with an address button beside it.

| App | Status | Kind | Fix in | What differs | Owner |
|---|---|---|---|---|---|
| Tally Woo | gap | feature | Tally Woo | Customer search is online only, so no customer can be picked offline, and the cart customer's billing and shipping cannot be edited (row 81 missing) (code read 23 Nov, rows 79, 81). | shared, held 2026-12-20 |
| medusapos | done | visual | | `CustomerDropdown`, with Edit address. | - |
| vendurepos | close | visual | vendurepos | The search opens inline above the cart, with "New customer". The shared dropdown is the same. | host |

| v2 | medusapos | vendurepos |
|---|---|---|
| ![v2](screens/v2/customer.jpg) | ![medusapos](screens/medusapos/customer.jpg) | ![vendurepos](screens/vendurepos/customer.jpg) |

**Closes it:** the customer dropdown is done (`packages/components/src/customer/customer-dropdown.tsx`; demo `customer-dropdown.tsx`).

## Customer create

**v2:** "Add new customer" in the "+" menu opens a full form: name, email,
phone, and billing and shipping addresses.

| App | Status | Kind | Fix in | What differs | Owner |
|---|---|---|---|---|---|
| Tally Woo | gap | feature | Tally Woo | Name, email and phone; no addresses (code read 23 Nov, row 80). | host |
| medusapos | done | feature | | `CustomerForm` with the app's own billing and shipping address fields; state or province is free text. | - |
| vendurepos | close | feature | vendurepos | The same short form, inline. The shared addresses are the same. | host |

| v2 | medusapos | vendurepos |
|---|---|---|
| ![v2](screens/v2/customer-create.jpg) | ![medusapos](screens/medusapos/customer-create.jpg) | ![vendurepos](screens/vendurepos/customer-create.jpg) |

**Closes it:** PLAN unit 7 (`updateCustomer` with addresses) is merged, as
are its connector units (#611, #613, #614). The address fields in the form
are done (a95ffbf7; `customer-form.tsx` with `AddressEditor`).

## Cart note

**v2:** the cart's Order details sheet holds:
- a customer note;
- the hand-over block (status, cashier, store, register);
- tax exempt and hidden fields;
- Void, Close, Print and Sync order.

| App | Status | Kind | Fix in | What differs | Owner |
|---|---|---|---|---|---|
| Tally Woo | gap | feature | Tally Woo | The order note is there, but the Order details sheet holds Note, Void, Print and Close only, with no hand-over or custom fields, no tax exempt and no save to the server (rows 85, 88 missing) (code read 23 Nov, rows 85, 86, 87, 88). | shared |
| medusapos | close | feature | medusapos | The app's own note sheet now has the note, custom fields, print, void and JSON. The hand-over block is the shared part still open. | shared |
| vendurepos | missing | feature | vendurepos | "Order details" holds only Void and Close; no note. | shared |

| v2 | medusapos | vendurepos |
|---|---|---|
| ![v2](screens/v2/note.jpg) | ![medusapos](screens/medusapos/note.jpg) | ![vendurepos](screens/vendurepos/note.jpg) |

**Closes it:**
- PLAN unit 6 and the cart note row (#820) are merged, and vendurepos adopts
  them;
- the hand-over block is `new`; tax exempt is done (`cart.tsx`, `build-receipt-data.ts`; demo switch #1874);
- Tally Woo: the staff-only tax-exempt reason (order.create 13) is not carried. Stock WCPOS 2.0.7 has no field for it
  and adding one is a plugin change; Paul's call, not built (desk ruling, 3 Dec 2026).

## Park and open orders

**v2:** every open sale is a tab under the cart ("Guest $16.83 · 5 h"), with
a count and a "+" for a new one.

| App | Status | Kind | Fix in | What differs | Owner |
|---|---|---|---|---|---|
| Tally Woo | gap | feature | Tally Woo | Tabs, ages and a new order are there, but open orders are local to this device, with no server pos-open orders (code read 23 Nov, row 89). | shared, held 2026-12-20 |
| medusapos | done | visual | | `OpenSaleTabs`, with the age warning on. | - |
| vendurepos | close | visual | vendurepos | Tabs under the cart plus "Parked (1)" over the cart. The shared tabs are the same. | host |

| v2 | medusapos | vendurepos |
|---|---|---|
| ![v2](screens/v2/open-orders.jpg) | ![medusapos](screens/medusapos/open-orders.jpg) | ![vendurepos](screens/vendurepos/open-orders.jpg) |

**Closes it:** done (PLAN unit 19). The tab ages are done (b084d5ad; `open-sale-tabs.tsx`).

## Tender

**v2:**
- the tender pane replaces the products column: Payments and Legacy tabs, a
  "TO PAY" headline with Split, method tiles, quick-cash chips, a keypad and
  "Take $16.83 in Cash";
- the cart side becomes a payments ledger;
- the sale completes when it is paid.

| App | Status | Kind | Fix in | What differs | Owner |
|---|---|---|---|---|---|
| Tally Woo | gap | feature | Tally Woo, `@tallyui/connector-woocommerce` | The cash keypad, quick-cash chips, change and slow-save notice are there, but the tender is two hard-coded tiles (cash and a typed card reference), with no store gateways, order-pay webview, readers, tips or pay later, no rounded due at 4.2.0, and a hard-coded order status (rows 95, 96, 103, 104, 106, 110 missing) (code read 23 Nov, rows 95, 96, 97, 98, 99, 100, 101, 102, 103, 104, 106, 110, 112, 113, 114). Tips and pay later are held 2026-12-20; the order-pay step is open. | shared |
| medusapos | disputed | visual | medusapos | The pane covers the products and the cart is the payments ledger, as v2. One point is open: Take and Complete sale stay two steps (`completeOnPaid` is not passed), by a front desk decision of 2026-12-11. | host |
| vendurepos | gap | visual | vendurepos | The same pane across the full width. The shared pieces are the same. | host |

| v2 | medusapos | vendurepos |
|---|---|---|
| ![v2](screens/v2/tender.jpg) | ![medusapos](screens/medusapos/tender.jpg) | ![vendurepos](screens/vendurepos/tender.jpg) |

**Closes it:** PLAN units 14, 15, 16 and 17 are merged: legs, rounding, the
keypad and chips, and the driver. Unit 18 is done (`TerminalLegView` d9e0fde4 #1682,
wired into `TenderPane` b032c993 #1706, demo `terminal-sale.tsx`). v2's layout is in `@tallyui/components`, for the apps to adopt:
- the pane over the products column: `POSLayout`'s `renderCheckout`
  (`packages/components/src/layout/pos-layout.tsx:42`);
- the cart as the ledger: `TenderLedger`'s `closing` mode
  (`packages/components/src/sale/tender-ledger.tsx:39`).

The sale completing when paid is done as an opt-in: `TenderPane`'s
`completeOnPaid` calls `sale.complete()` once a leg leaves nothing due (dc60e9c3,
#2124; `packages/components/src/sale/tender-pane.tsx:74`). It defaults to off,
so Complete sale stays a second press unless the host turns it on; the wide and phone sale demos
(`apps/demo/app/pos/wide-sale.tsx`, `phone-sale.tsx`) pass it, so a cash Take that pays in full goes straight to the receipt there.

Ruled on 4 Dec 2026, from review 1725 of the tile availability work:
- N1, done: unavailable tiles leave the grid and go into the collapsed
  "Not available right now" list, each with its reason (36fd5292, #1757; `tender-pane.tsx`, testID `tender-unavailable-toggle`).
- N5, nothing to build: v2's default pick skips a disabled tile, and
  TallyUI's cannot land on one. `openingMethodId`
  (`packages/components/src/sale/use-tender.ts`) opens only on a manual
  method, and only a device tile is ever disabled.
- N2, parked: no driver_web "Having trouble" link until tallyui.com has a
  card-reader docs page for it to open.

## Partial terminal capture

**v2:** when a card reader takes less than it was asked for, the device leg
posts the captured amount (`amount: result.amount`) to the store's capture
route and trusts the balance the server returns (`device-leg.ts:245-262`;
`sale-completion.ts:340`). The partial counts as a tender, and the cashier
collects the rest with another leg.

| App | Status | Kind | Fix in | What differs | Owner |
|---|---|---|---|---|---|
| Tally Woo | missing | feature | `@tallyui/pos`, `@tallyui/connector-woocommerce` | #1662 records an under-charge as an unresolved partial: "The reader took X of Y". The cashier voids it or confirms a refund on the reader. It is never counted toward the sale (front desk ruling, 2 Dec). | shared, held 2026-12-20 |
| medusapos | missing | feature | `@tallyui/pos` | The same as Tally Woo. | shared, held 2026-12-20 |
| vendurepos | missing | feature | `@tallyui/pos` | The same as Tally Woo. | shared, held 2026-12-20 |

**Closes it:**
- partial-as-tender: a connector that can settle a partial capture on the
  server says so in a capability, and the till then journals the captured
  amount as a paid leg. This is not started and was kept out of #1662 by the
  2 Dec ruling;
- until then, the till refuses to discard a sale with an unresolved partial
  (`PARTIAL_UNRESOLVED`: void or refund what the reader took first), and
  that refusal stays (front desk ruling, 16 Dec). A sale holding a payment
  leg is autosaved as a live draft (#1357, U3 b): after a restart the newest
  same-session, same-register draft holding only till legs and whole server
  card legs comes back into the cart, and any other (an earlier session's,
  one holding a device card leg, or one holding a partial server leg) is
  listed as an unfinished parked sale (U3 c). A restored captured server leg
  stays counted and blocks completion until one re-read confirms or voids
  it. A restored pending leg with no payment intent counts nothing, has no
  local void, and is released only after the cashier confirms that the
  store's payments show no charge, with a register fact written first (front
  desk rulings, 17 Dec). Checking that leg by clientPaymentId is #2466.

## Split payment

**v2:** "Split" on the TO PAY headline. Each payment is a leg in the ledger,
and a leg can be voided.

| App | Status | Kind | Fix in | What differs | Owner |
|---|---|---|---|---|---|
| Tally Woo | gap | feature | Tally Woo, `@tallyui/connector-woocommerce` | Split by ways and by percent is there, a store before 2.0 must report `order_payments_list` (a 2.0 store takes several payments through its ledger, #3500), a cancelled payment is only written to a local journal, and split by items is not mounted (row 109 missing) (code read 23 Nov, rows 107, 108, 109, 111). WCPOS 2.0.11 keeps a payment it started itself as `voided` or `failed`, neither counted as paid, and has a void route for it; a payment cancelled only on the till cannot be added afterwards, since a new record must be `captured` or `authorized` (`includes/Payments/Contract/Ledger.php:66-71`, `:634-637`; checked 20 Dec 2026). | shared, held 2026-12-20 |
| medusapos | done | feature | | The tender pane's Split: by ways, by percent and by items through the picker. The chips and the one-row ways strip of #2969 come with the release after 6.50.0. | - |
| vendurepos | missing | feature | vendurepos | There is no Split control, although the demo card says "Split a payment". The shared Split is the same. | host |

| v2 | medusapos | vendurepos |
|---|---|---|
| ![v2](screens/v2/split.jpg) | (no split control) | (no split control) |

**Closes it:** PLAN units 14 (payment legs) and 16 are merged, but neither
demo shows a split. The shared pane's Split entry is done (`TenderPane` in `tender-pane.tsx`, #894;
the ways are a fixed list inside the pane, not an export; `percentSplit` for percent); each app still adopts it.

## Receipt and print

**v2:** a Receipt sheet with a template choice, a printer, a preview, Email,
Download PDF and Print.

| App | Status | Kind | Fix in | What differs | Owner |
|---|---|---|---|---|---|
| Tally Woo | gap | feature | Tally Woo | Store templates, zoom, email with its offline queue and order sync are there, but every print is the browser dialog, with no printer switcher, PDF or real printer output, and no logo or QR outside store templates (rows 118, 120, 126 missing) (code read 23 Nov, rows 116, 117, 118, 119, 120, 121, 122, 123, 124, 125, 126). On main (checked 20 Dec 2026): the printer switcher (#1033), Download PDF (#1150) and ESC/POS output (`packages/pos/src/print/escpos`). | host |
| medusapos | done | feature | | The app's own paid screen now has the preview with zoom, Download PDF, an email queue, and template and printer pickers. The receipt email goes through medusapos's own server route, as vendurepos's does (front desk ruling, 2026-12-20); medusapos reports that route and the app's send as shipped. | - |
| vendurepos | gap | feature | vendurepos | A receipt in the cart column with "Print receipt" and "New sale". No email, template or PDF. The shared sheet is the same. | host |

| v2 | medusapos | vendurepos |
|---|---|---|
| ![v2](screens/v2/receipt.jpg) | ![medusapos](screens/medusapos/receipt.jpg) | ![vendurepos](screens/vendurepos/receipt.jpg) |

**Closes it:**
- PLAN unit 28 is partly done (#609: no refund, Z or report defaults); 29 and
  38 are merged, but neither app offers a template or a printer;
- `ReceiptSheet` (`packages/components/src/sale/receipt-sheet.tsx`) has the
  template and printer rows (printer switcher #1033), the preview with zoom
  (#2530), email (#984), Download PDF (#1150) and the header close X (#964), and
  ESC/POS printing is in `packages/pos/src/print/escpos`: the apps adopt them;
- the Medusa `emailReceipt` connector unit (not started).

## Orders list

**v2:** a table of the store's orders. Filters: status, payment method,
customer, cashier, store, register and date. It pages through the server's
history.

| App | Status | Kind | Fix in | What differs | Owner |
|---|---|---|---|---|---|
| Tally Woo | gap | feature | Tally Woo | A table with day headings, paging, search, scan and tap-to-filter, but fetched online a page at a time, with six columns, no payment-method or register pill and no sort (row 144 missing) (code read 23 Nov, rows 142, 143, 144, 145, 146, 147, 148, 149). The shared Payment Method and Register pills (#737, `order/order-filter-bar.tsx`) and the sortable `OrderTable` (#1648) are done; the app adopts them. | host |
| medusapos | done | feature | | The store's orders from `listOrders`, with `OrderFilterBar` and the app's own table. | - |
| vendurepos | close | feature | vendurepos | An "All orders / This till" table with Status, Customer, Cashier, register and Date filters. There is no payment-method filter. connector-vendure lists its `orderFilters` since #2983 and leaves payment method out, because Vendure's order list cannot filter on it (`store-orders.ts:162`; checked 20 Dec 2026); that filter needs a field from the app's own Vendure plugin. | host |

| v2 | medusapos | vendurepos |
|---|---|---|
| ![v2](screens/v2/orders.jpg) | ![medusapos](screens/medusapos/orders.jpg) | ![vendurepos](screens/vendurepos/orders.jpg) |

**Closes it:**
- medusapos: adopt the Medusa `listOrders` connector unit, merged in
  9dc9ce38 (#540, ADR-081; `connectors/medusa/src/orders.ts:313`);
- vendurepos: done (#595).

Still open, every app: the stored orders list does not show a sale's
unresolved partial terminal capture ("The reader took X of Y"). It needs a
`pos_orders` schema bump to carry the partial, so it is not built yet (front
desk ruling, 2 Dec, #1662 S1b point 4).

## Order detail

**v2:** a side sheet with View, Edit and JSON tabs: lines, totals and
payments, plus Delete, Refund, Sync, Close, Receipt and Re-open.

| App | Status | Kind | Fix in | What differs | Owner |
|---|---|---|---|---|---|
| Tally Woo | gap | feature | Tally Woo | The View tab shows items, totals, payments, refunds and the customer, with print and per-order sync, but there is no Edit or JSON tab and no re-open, delete, invoice actions or edit (rows 154, 155, 156, 157 missing) (code read 23 Nov, rows 130, 150, 151, 152, 153, 154, 155, 156, 157, 158). | host |
| medusapos | disputed | feature | medusapos | `OrderDetail` with Re-open, Receipt, Refund and Sync. Two points are open: no Edit tab (the app offers Re-open instead) and no Delete (Medusa has no order delete). | host |
| vendurepos | close | feature | vendurepos | A full page with lines, totals and paid, "Refund items", "Receipt" and "Back to orders". No Re-open or Sync. | host |

| v2 | medusapos | vendurepos |
|---|---|---|
| ![v2](screens/v2/order-detail.jpg) | ![medusapos](screens/medusapos/order-detail.jpg) | ![vendurepos](screens/vendurepos/order-detail.jpg) |

**Closes it:**
- PLAN unit 20, and the Medusa `listOrders` unit;
- Re-open is ADR-090 (#833–#852, open #853);
- the Edit tab is ADR-100 (`orderEdit`); known gap, stricter than v2 and accepted on 3 Dec 2026: Tally Woo keeps Cancelled
  unavailable while any captured, pending or authorized POS payment row remains, even after a full refund, where v2 nets
  refunds (`allowedOrderStatuses`).
- Woo order Edit: Pending payment is not offered on a completed POS sale; reopen it on the till (ADR-090).

## Refund

**v2:** a refund sheet: quantity per line, a custom amount, a reason, and
Process Refund.

| App | Status | Kind | Fix in | What differs | Owner |
|---|---|---|---|---|---|
| Tally Woo | missing | feature | Tally Woo, `@tallyui/connector-woocommerce` | The app imports no refund code, though the library has the form, and the connector has no refund write; only refunded orders display (code read 23 Nov, rows 131, 132, 133). | shared |
| medusapos | done | feature | | `RefundModal`, opened from the order. | - |
| vendurepos | close | feature | vendurepos | Inline on the order page: a quantity per item, a restock switch, a reason, Refund and Cancel. There is no custom amount. | host |

| v2 | medusapos | vendurepos |
|---|---|---|
| ![v2](screens/v2/refund.jpg) | (no refund control) | ![vendurepos](screens/vendurepos/refund.jpg) |

**Closes it:** PLAN units 9, 20 and 21 are merged. medusapos needs its
orders (`listOrders`) first.

## Customers

**v2:** a Customers screen in the rail: a searchable table (name, email,
billing address, date created) and an add button.

| App | Status | Kind | Fix in | What differs | Owner |
|---|---|---|---|---|---|
| Tally Woo | gap | feature | Tally Woo | A customers table with server search and an add form, but one server page only, fewer columns, a four-field add form, and rows that cannot be opened or edited (row 170 missing) (code read 23 Nov, rows 167, 168, 169, 170, 171). | host |
| medusapos | done | feature | | The app's own list: it fills on open and pages with Load more. | - |
| vendurepos | close | feature | vendurepos | A customers table with search (#822). | host |

| v2 | medusapos | vendurepos |
|---|---|---|
| ![v2](screens/v2/customers.jpg) | ![medusapos](screens/medusapos/customers.jpg) | ![vendurepos](screens/vendurepos/customers.jpg) |

**Closes it:**
- vendurepos: done (#822);
- medusapos: lists the store's customers on open, `new`.

## Products

**v2:** a Products screen in the rail: a table with stock, a manage-stock
switch, variations and prices, edited in place.

| App | Status | Kind | Fix in | What differs | Owner |
|---|---|---|---|---|---|
| Tally Woo | gap | feature | Tally Woo | A read-only products table with search, scan and count, but no inline price, sale price or stock edit and no edit dialog, with fewer columns, sorts and filter chips (rows 160, 161, 162 missing) (code read 23 Nov, rows 159, 160, 161, 162, 163, 164, 165, 166). connector-woocommerce has a `productEdit` for the regular and sale price since #2995 (20 Dec 2026): it refuses a sale price at or above the regular price and writes nothing. No host turns it on until a live proof on a local wp-env store with WCPOS 2.0.4 or later has run (regular and sale edit on a simple product and a variation, the sale-not-below-regular refusal, a stale-revision retry, a store with fewer price decimals than the currency); the result goes here. Since #3103 (22 Dec 2026) it also edits the stock count and the manage-stock switch, and the same live proof has to cover both (a count, a switch each way, a variation that follows its parent, a store with stock management off). | shared |
| medusapos | done | feature | | `ProductTable` with the edit sheet; writes go through `connector-medusa`. | - |
| vendurepos | gap | feature | vendurepos | The same read-only table view. The shared screen is the same. | host |

| v2 | medusapos | vendurepos |
|---|---|---|
| ![v2](screens/v2/products.jpg) | ![medusapos](screens/medusapos/products.jpg) | ![vendurepos](screens/vendurepos/products.jpg) |

**Closes it:** the shared products screen is done (9f3e83e6 `productsScreenColumns`, 89d0f763 edit cells, ADR-095, demo `products-edit` dcc71a5c, expandable variations in `product-table.tsx`), as is the demo toolbar (#1871). Stock edits are each platform's own API.

**Products on a phone.** v2 (monorepo 22547bb05, `products.tsx`
`renderCoarseItem`, `row.tsx` `ProductRow`) draws the list as touch rows under
a coarse pointer: a 40 px image, the name and SKU, and the price over the stock
badge with a chevron; a variable product adds its variations button. TallyUI's
`ProductTable layout="auto"` draws those rows under 768 px (the CustomersList
rule) and adds the categories and option lines to the row, since the demo has
no editor behind the row press. The demo Products screen opts in
(PRODUCTS-PHONE-LAYOUT).

## Register: open, cash in and out

**v2:** the register side sheet: the drawer total, Paid in, Paid out, No
sale, the expected cash, Print X-report and Close register.

| App | Status | Kind | Fix in | What differs | Owner |
|---|---|---|---|---|---|
| Tally Woo | gap | feature | Tally Woo | Open with a float and paid in, paid out and no sale are the library's, but the panel is a centred dialog with no Print X-report, and no sale opens no drawer (row 129 missing) (code read 23 Nov, rows 129, 135, 136, 137). | host |
| medusapos | match | visual | | The same side sheet: drawer total, session sales, Paid in, Paid out, No sale, float, expected, Print X-report, Close register. | - |
| vendurepos | match | visual | | The same side sheet. | - |

| v2 | medusapos | vendurepos |
|---|---|---|
| ![v2](screens/v2/register.jpg) | ![medusapos](screens/medusapos/register.jpg) | ![vendurepos](screens/vendurepos/register.jpg) |

**Closes it:** done (#735). The "Other tenders" line is done (e2be8d19, #716; `register-side-sheet.tsx`, `register-panel.tsx`).

## Register close (X and Z)

**v2:** the close sheet: a keypad cash count, a note, "Count by notes and
coins", and "Close & print".

| App | Status | Kind | Fix in | What differs | Owner |
|---|---|---|---|---|---|
| Tally Woo | gap | feature | Tally Woo | The denomination count with over and short and session sync are there, but a close over the variance threshold is refused with nowhere to approve, and closures have no recount (row 139 missing) (code read 23 Nov, rows 138, 139, 140, 141). | host |
| medusapos | done | visual | | `RegisterCount`, and `RecountSheet` on a closure. | - |
| vendurepos | close | visual | vendurepos | The same count. The shared count is the same. | host |

| v2 | medusapos | vendurepos |
|---|---|---|
| ![v2](screens/v2/register-close.jpg) | ![medusapos](screens/medusapos/register-close.jpg) | ![vendurepos](screens/vendurepos/register-close.jpg) |

**Closes it:** PLAN unit 13 (manager approval) is merged. Unit 32 (recount) is merged: typed refusals (#1578), shared count fields (#1580), the pos recount layer (#1584), `ClosurePanel` (#1589), `RecountSheet` (#1594) and the demo wiring (#1613). Unit 27 (the Closures room) is merged: `ClosureList` (#1622), `ClosureStats` (#1628), `SessionCard` (#1632), `ClosuresRoom` (#1635), closed-by (#1639) and the demo screen (#1645). The keypad-first count is done (1234170d, #948).

The closures-room plan's PR 6 is in pos: `useClosureRows` pages `closures.list`
50 at a time and merges it with local rows through the pure `mergeClosureRows`
(`packages/pos/src/register/use-closure-rows.ts`). The demo's Closures room keeps
its fixed rows: it has no store connector, so an app host wires the hook.

Ruled on 4 Dec 2026, done (#1764, #1766): `StoreClosure` carries the opening float, as v2
shows it, and the Woo `toClosure` keeps the breakdowns. This is a one-way core
contract change.

## Reports

**v2:** a Reports screen: a hero total, a sales chart, Orders, Payments and
Where-sold cards, and Print summary.

| App | Status | Kind | Fix in | What differs | Owner |
|---|---|---|---|---|---|
| Tally Woo | gap | feature | Tally Woo | Periods, presets, compare and the hourly chart are there, but reports cover this device only, count rejected and pending sales, subtract no refunds, and have no Brands or Refunds cards or panels (code read 23 Nov, rows 176, 177, 178, 179, 180). | host |
| medusapos | done | visual | | `SalesCards`; a card opens the app's own panel, with CSV and print. No Brands card, since Medusa has no product brand. | - |
| vendurepos | close | visual | vendurepos | The same. | host |

| v2 | medusapos | vendurepos |
|---|---|---|
| ![v2](screens/v2/reports.jpg) | ![medusapos](screens/medusapos/reports.jpg) | ![vendurepos](screens/vendurepos/reports.jpg) |

**Closes it:** PLAN unit 25 is done. Unit 26 is merged in components: the card panels with full rows and Export CSV, including Categories, Cashiers, Where sold and Brands (#1614, #1616, #1617, #1618), v2's Print on each panel (#1631), and its Orders panel with the order reference (#1633, #1636). The demo's Sales room passes the period's orders, the left-out set and `allLeftOut` (#1752, #1755), and its Print builds the report document. v2's fallback `DEFAULT_REPORT_TEMPLATE` and the `ReceiptSheet` `printLabel` are merged in pos and components (#1763, unit 26 PR6); the demo's Print renders that template (#1786, #1870). Unit 27 (the Closures room) is merged; see Register close.

Left out of the Orders panel: v2's "Rung up later" badge on a late order (`orders-panel.tsx`, `row.late`). TallyUI has no manager sale-day correction, so `ReportOrder` has no late flag; if that correction lands, the flag is a one-way pos addition.

## Settings: display, theme and scale

**v2:** Settings › Theme: ten themes, Scale, and icon sets.

| App | Status | Kind | Fix in | What differs | Owner |
|---|---|---|---|---|---|
| Tally Woo | gap | visual | Tally Woo | Light, dark and system, ten themes, fonts and Scale are there; there is no icon-set choice (code read 23 Nov, rows 19, 20). On main (checked 20 Dec 2026): icon sets in `DisplaySettings` (#1604). | host |
| medusapos | done | visual | | Scale, icon sets and fonts in the app's own settings screen. | - |
| vendurepos | close | visual | vendurepos | General (prices, quick discounts, products per row) and Theme; no Scale. | host |

| v2 | medusapos | vendurepos |
|---|---|---|
| ![v2](screens/v2/settings-display.jpg) | ![medusapos](screens/medusapos/settings-display.jpg) | ![vendurepos](screens/vendurepos/settings-display.jpg) |

**Closes it:** PLAN unit 22 (on 3, 4 and 5) is merged, and so are v2's icon
sets in `DisplaySettings` (#1604, #1606, #1607, #1608). Each app adopts the
Scale and icon-set sections.

## Settings: printers

**v2:** Settings › Printing: printers, paper width, auto-print and receipt
templates.

| App | Status | Kind | Fix in | What differs | Owner |
|---|---|---|---|---|---|
| Tally Woo | gap | feature | Tally Woo | Network printer profiles and a printer per template are saved, then never used at print, with no code page, columns or cut; auto print opens the browser dialog, and there is no discovery, test print or setup report (row 128 missing) (code read 23 Nov, rows 124, 127, 128). On main (checked 20 Dec 2026): `PrinterForm` code page and columns (999bccc90) and discovery (`onDiscover`, #2100), and `PrintingSettings` test print and setup report (`onTest`, `onCopySetupReport`, 508526191). | host |
| medusapos | disputed | feature | medusapos | A Printing section with `PrinterForm`: test print, open drawer, code page and width. Two points are open: USB and Bluetooth discovery, and the setup report, both parked by the front desk on 2026-12-11. | host |
| vendurepos | gap | feature | vendurepos | Printing holds one "Print after each sale" switch. The shared section is the same. | host |

| v2 | medusapos | vendurepos |
|---|---|---|
| ![v2](screens/v2/settings-hardware.jpg) | (no section) | ![vendurepos](screens/vendurepos/settings-hardware.jpg) |

**Closes it:** PLAN units 29 (print transport) and 38 (ESC/POS) are merged.
A Printing settings section with printers and templates is done (#941 98288ed3, 257aafa7; demo `printing-settings.tsx`), as are the code page and columns (999bccc90), discovery (#2100) and the test print and setup report (508526191).

## Settings: barcode

**v2:** Settings › Barcode Scanning: the key-timing threshold, minimum
length, prefix and suffix, sound, direct connection, and a test field.

| App | Status | Kind | Fix in | What differs | Owner |
|---|---|---|---|---|---|
| Tally Woo | gap | feature | Tally Woo | Thresholds, prefix, suffix, sound and the test panel are there; no BLE, keyboard register flow, device chooser or reset notice (code read 23 Nov, row 42). | host |
| medusapos | done | feature | | `BarcodeScanningSettings` with prefix, suffix and the Sound section. | - |
| vendurepos | close | feature | vendurepos | Scanner: minimum length, prefix, suffix, sounds and a test field; no key timing. The shared section has the key-timing threshold (#943); the app adopts it. | host |

| v2 | medusapos | vendurepos |
|---|---|---|
| ![v2](screens/v2/settings-barcode.jpg) | ![medusapos](screens/medusapos/settings-barcode.jpg) | ![vendurepos](screens/vendurepos/settings-barcode.jpg) |

**Closes it:** PLAN unit 39 is partly done. `BarcodeScanningSettings` draws
v2's Scanning section (threshold, minimum characters, prefix, suffix; #943)
and the Barcode Scanning Test verdict over the app's own key capture and
`analyzeScanTrace` (#1152), with its keystroke timing chart and Recent
attempts when the app passes the keys and history. The Scanner section (saved
scanners and the Direct connection sheet over `DeviceScanControls`) is #1558.
The Sound section (on/off, the three themes with previews, volume, success and
failure sounds, and vibration when the app passes it) is the optional `sound`
prop; each app still needs its own scan-sound player and stored settings.
Each app owns its key capture: the demo shows one (#1872), and each app still
needs its own. The shared scanner rules are
merged (#825–#827).

## Cashier switch and sign-out

**v2:** the avatar opens a user sheet:
- sales today;
- "Hand the till to" another cashier;
- the store switch;
- Sign out.

| App | Status | Kind | Fix in | What differs | Owner |
|---|---|---|---|---|---|
| Tally Woo | gap | feature | Tally Woo | Sales today, the drawer, "Hand the till to" and Sign out are there, but there is no store or register switch or open-carts count, though the library sheet has those rows (row 6 missing) (code read 23 Nov, rows 5, 6). | host |
| medusapos | done | feature | | `CashierSheet`, with Hand the till to. | - |
| vendurepos | gap | feature | vendurepos | The email, the store and Sign out only. | host |

| v2 | medusapos | vendurepos |
|---|---|---|
| ![v2](screens/v2/cashier.jpg) | ![medusapos](screens/medusapos/cashier.jpg) | ![vendurepos](screens/vendurepos/cashier.jpg) |

**Closes it:** the shared sheet is ready-queue row S9: `CashierSheet` (S9a,
#982) has the header, Your sales today and Sign out, and now also "Hand the
till to" (530744b7) and the Store and Register rows with Switch
(bef8aebb). PLAN unit 33 is the handover slip and switch confirm, not the
sheet. The open-carts count on each cashier row is deferred (ruled 4 Dec
2026): drafts carry no cashier, so it needs a one-way `order_drafts` schema
change, which waits until a cashier-scoped draft is needed elsewhere. vendurepos adopts the sheet (`cashier()` is not started in any
connector).

## Offline

**v2:** with the network gone, a "Device went offline" toast and an Offline
pill; search and sales carry on.

| App | Status | Kind | Fix in | What differs | Owner |
|---|---|---|---|---|---|
| Tally Woo | close | visual | Tally Woo | The online, offline and unreachable toasts, the pill and the session hold banner are there (code read 23 Nov, rows 23, 24). | host |
| medusapos | done | feature | | The app's own "Device went offline" toast, after 5 seconds as in v2, and an Offline state in the header. | - |
| vendurepos | gap | feature | vendurepos | The same; no indicator. | host |

| v2 | medusapos | vendurepos |
|---|---|---|
| ![v2](screens/v2/offline.jpg) | ![medusapos](screens/medusapos/offline.jpg) | ![vendurepos](screens/vendurepos/offline.jpg) |

**Closes it:** the shared pieces exist for the apps to adopt:
- the "Device went offline" toast (`packages/components/src/shell/connectivity-toast.tsx`);
- the RegisterBar's Offline pill (`packages/components/src/register/register-bar.helpers.ts:64`).

PLAN unit 34 is still open: 34a is partly done (#636; no connector reports a
lost response to the tracker). 34b is done in babee47f (#1570), reworked in #1761; 34c is done in 099c69d9 (#1573). Unit 23
(outbox health) is merged.

Ruled on 4 Dec 2026 for 34b: v2 wins. When the link comes back the till stays
offline until the probe answers (v2 `use-online-status.web.tsx`), instead of
clearing offline at once as PLAN 34b says.

---

## Motion

v2 animates with Reanimated: springs, layout entering and exiting, and
skeletons. TallyUI's `packages/components/src` animates with React Native's
`Animated` instead (no Reanimated):
- shared timings and springs in `lib/motion.ts`, and sheet and dialog motion
  in `ui/dialog/motion.ts`;
- cart rows in `cart/cart-row-motion.tsx` and `cart/cart-line-strip.tsx`;
- the column crossfade in `layout/pos-layout.tsx`, and the tile badge in
  `product/in-cart-badge.tsx`;
- a `Skeleton` (`ui/skeleton`), used in `product/product-table.tsx`.

The rows below name the shared work still open; the rest is adoption in each
app. Any motion added honours the platform's reduce-motion setting, as v2's
does.

Each clip is shown v2 | medusapos | vendurepos.

### Motion: product tile press and add

**v2:** a press on the tile adds the line. The tile gets a count badge, and
an "added to cart" toast slides in.

| App | Status | Kind | Fix in | What differs | Owner |
|---|---|---|---|---|---|
| Tally Woo | not reachable | motion | | No table row states this animation's presence or absence in code (code read 23 Nov, no covering row). | host |
| medusapos | done | motion | | The shared press state and count badge, with the app's own added toast. | - |
| vendurepos | gap | motion | vendurepos | A count badge and a toast; no press state. The shared press veil is done (below); the app adopts it. | host |

| v2 | medusapos | vendurepos |
|---|---|---|
| ![v2](screens/v2/motion/add-line.gif) | ![medusapos](screens/medusapos/motion/add-line.gif) | ![vendurepos](screens/vendurepos/motion/add-line.gif) |

**Closes it:** done in `@tallyui/components` (re-checked 19 Dec 2026): the
press veil on a pressed tile and the in-cart count beat (b13aefe2, #866;
`packages/components/src/sale/catalogue.tsx:989`, `product/press-veil.tsx`),
the count badge (d96bfc25, #634; `catalogue.tsx:990`) and the "added to cart"
toast (#959; `packages/components/src/shell/added-to-cart-toast.tsx`, drawn by
the demo's `catalogue-search-row.tsx`). Each app adopts them.

### Motion: cart line enter and leave

**v2:** the source shows lines that can be swiped, peeked with a spring and
flown off on removal (`pos/cart/cells/line-strip.tsx:177-261`, reduce-motion
aware). Open-order tabs themselves do not animate: the only tab motion is the
"+" cell widening to "New" with its label fading (`pos/cart/tabs.tsx:127,
446-451`), already matched in `OpenSaleTabs` (re-read 17 Dec).

| App | Status | Kind | Fix in | What differs | Owner |
|---|---|---|---|---|---|
| Tally Woo | not reachable | motion | | No table row states this animation's presence or absence in code (code read 23 Nov, no covering row). | host |
| medusapos | done | motion | | The shared `Cart` rows: add pulse, leave collapse and swipe. | - |
| vendurepos | gap | motion | vendurepos | The same. | host |

The same clips as above (add, then remove the line).

**Closes it:** the swipe in `CartLineStrip`, in two slices. Slice one: fee and
shipping rows drag open onto Edit and Remove, and fling off. Slice two: product
lines get the same strip with Remove only; Edit joins it with the
[line record editor](#cart-line-edit-the-whole-line). Both slices are merged
(#1401, #1404) and published in `@tallyui/components` 5.3.0. A line's add
pulse and its tinted collapse on removal are done too (5f465fa5, #887;
`packages/components/src/cart/cart-row-motion.tsx`). A known gap on
web: a mouse drag that starts on a press target may also click it (#1405,
still open on 19 Dec 2026).

### Motion: sheet and modal open and close

**v2:** the Add Fee sheet slides from the left over a scrim. The register
sheet slides from the right, and Escape closes it.

| App | Status | Kind | Fix in | What differs | Owner |
|---|---|---|---|---|---|
| Tally Woo | not reachable | motion | | No table row states this animation's presence or absence in code (code read 23 Nov, no covering row). | host |
| medusapos | done | motion | | Add Fee is a side sheet; the shared dialog motion draws the slide. | - |
| vendurepos | gap | motion | vendurepos | The register sheet appears with no slide; Add charge expands inline. The shared slide is the same. | host |

| v2 | medusapos | vendurepos |
|---|---|---|
| ![v2](screens/v2/motion/sheets.gif) | ![medusapos](screens/medusapos/motion/sheets.gif) | ![vendurepos](screens/vendurepos/motion/sheets.gif) |

### Motion: list transitions and skeletons

**v2:** the source shows skeleton rows while data loads:
- cart rows (`pos/cart/index.tsx:54`);
- products (`pos/products/index.tsx:391`);
- syncing table rows (`components/data-table/index.tsx:405`);
- the checkout title (`checkout-column.tsx:46`).

**TallyUI progress:** Skeletons are in place for products (#940, #1148), the customers and orders lists (#1408), and the register column's loading rows (#1410). The checkout title itself is `CheckoutTitle` (#1571: reference · customer or Guest · day · time), drawn by `Cart` with `checkoutTitle` during tender. It has no skeleton, since the sale is in memory. The demo turns it on (`split-sale.tsx`, `sale-charges.tsx`, #1785). The products/checkout column fades in on each swap with v2's `CROSSFADE` and respects reduced motion (`POSLayout`, #1155), and the leaving column fades out over the same `CROSSFADE`, as v2's `FadeOut` (947dc900, #1661; `useLeavingColumn` in `packages/components/src/layout/pos-layout.tsx:33`). Unlike v2 it has no tear roll, since TallyUI has no tear theme trait. The category deal is done (ac8af99c, `components/src/sale/category-deal.tsx`, used at `catalogue.tsx`).

The products and checkout columns roll or crossfade
(`pos/columns/pos-columns.tsx:123`), and categories drill with a "deal"
animation (`pos/products/deal-stack.tsx`). The clip goes Sale → Orders →
Customers → Sale.

| App | Status | Kind | Fix in | What differs | Owner |
|---|---|---|---|---|---|
| Tally Woo | not reachable | motion | | No table row states this animation's presence or absence in code (code read 23 Nov, no covering row). | host |
| medusapos | done | motion | | Skeletons on Products, Orders, Customers and Coupons; the shared column fades and category deal. | - |
| vendurepos | gap | motion | vendurepos | The same. | host |

| v2 | medusapos | vendurepos |
|---|---|---|
| ![v2](screens/v2/motion/lists.gif) | ![medusapos](screens/medusapos/motion/lists.gif) | ![vendurepos](screens/vendurepos/motion/lists.gif) |

### Motion: price keypad over the till

**v2:** the price keypad opens as a popover beside the line; the cart and
the products stay visible behind it.

| App | Status | Kind | Fix in | What differs | Owner |
|---|---|---|---|---|---|
| Tally Woo | not reachable | motion | | No table row states this animation's presence or absence in code (code read 23 Nov, no covering row). | host |
| medusapos | done | motion | | The shared popover fade (`POPOVER_MOTION`). | - |
| vendurepos | gap | motion | vendurepos | The popover opens low on the left. A white backdrop blanks the products grid and the cart below the popover's top edge, at 1280x800 and at 1280x720. This confirms the Steward's report. | host |

| | v2 | medusapos | vendurepos |
|---|---|---|---|
| 1280x800 | ![v2](screens/v2/motion/keypad.gif) | ![medusapos](screens/medusapos/motion/keypad.gif) | ![vendurepos](screens/vendurepos/motion/keypad.gif) |
| 1280x720 | ![v2](screens/v2/motion/keypad-720.gif) | ![medusapos](screens/medusapos/motion/keypad-720.gif) | ![vendurepos](screens/vendurepos/motion/keypad-720.gif) |

**Closes it:** fixed in f1748d1b (#867): the page-wide white layer was the
primitives' web positioning of floating content. vendurepos takes the
`@tallyui/primitives` version that carries it. The open animation is done:
`LinePopover` fades in and out over v2's anchored popover timing (e19664f6,
`packages/components/src/sale/line-popover.tsx:70`, `POPOVER_MOTION` in
`packages/components/src/ui/dialog/motion.ts`).
