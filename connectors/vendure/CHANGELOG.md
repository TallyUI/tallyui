# @tallyui/connector-vendure

## 6.65.0

### Minor Changes

- 95f99e6: One order that cannot be read no longer stops a whole refunds read. `getOrders` takes an optional `onUnreadable(id)`: an order the store sent but the connector cannot read is left out and its ID is given to the callback. Without it the call rejects, as before. `useStoreRefundsInRange` uses it: in a report with a scope the refund of such an order is in `unscoped`, and its order is named in the new `unreadableOrders`. Show both, because such a refund is not in the report's refund figure.

### Patch Changes

- Updated dependencies [09965e5]
- Updated dependencies [95f99e6]
  - @tallyui/core@6.65.0

## 6.64.0

### Patch Changes

- Updated dependencies [e0262ce]
  - @tallyui/core@6.64.0

## 6.63.0

### Minor Changes

- eaccdf2: The till checks the device's clock when a register is opened, because a wrong clock puts the wrong time on every sale and report.

  - A clock set before 2020, or more than 24 hours ahead of a Medusa or Vendure store, is refused: the cashier sets the date and time first. Those stores would refuse the opening and every sale.
  - A clock 10 minutes or more away from the store's time is asked about, and so is one more than a day behind the last use of the register when the store can't be reached. The cashier can open the register anyway. Who did that, and which times were shown, is kept with the session. A record of the register that is dated in the future is asked about once, not at every opening.
  - **For apps:** pass `readStoreClock` to `useRegisterSession`, from the connector's new `storeClock`. `OpenRegisterCard` shows the refusal and the question. An opening screen of your own must handle `RegisterClockRefusedError` and `RegisterClockQuestionError`, and answer the question with `acceptClock`.
  - The Medusa and Vendure plugins must send `storeTime` in `GET /tally/v1/info`. With an older plugin the till only compares with the register's last use.
  - The register sessions schema is now version 4. This is one-way: an app rolled back to an earlier version can't read the register sessions.

- 17f5162: A Medusa or Vendure store can now say in `/tally/v1/info` that it understands a payment taken while no register session was open (`paymentWithoutSession: 1`). At such a store the till leaves that payment out of the session's expected cash and tells the store so, at any order version. No store plugin declares it yet, so no figure changes. A server on `@tallyui/core` that does not declare it refuses such a sale, and the cashier is told why and what to do. Known limit (#3559): when a store declares it and later stops, a sale completed before that is refused until the store declares it again; a server that ignores the field takes the sale and expects more cash than the till. The contract is `docs/contract/payment-without-session.md`.

### Patch Changes

- a4ece9e: The store's time for the clock check at register opening is asked uncached. An answer kept by a browser, a page cache or a CDN carries an old time, and the till would then ask about a clock that is right. The WooCommerce connector also adds a changing `_` value to the address, because a page cache in front of a WordPress site can keep the answer whatever the browser asks for.
- Updated dependencies [eaccdf2]
- Updated dependencies [17f5162]
- Updated dependencies [fff3b14]
- Updated dependencies [c641214]
- Updated dependencies [d8ad043]
  - @tallyui/core@6.63.0

## 6.62.0

### Minor Changes

- e7b484e: An order read from Vendure now carries its billing and shipping address, so the order list can show the billing address. A receipt reprinted from an order names the person of the billing address, then of the shipping address, before the customer's account name, as the till's own receipt does.
- bfc957c: On a Vendure store that counts what is left to refund, the till uses the store's own count. An item refunded in the dashboard over two payments, or returned to stock there, no longer blocks the others, and after a cancelled item each item keeps its own part of the discount. Apps pass `refundItemsLeft: true` to `getVendureOrder` and price a discounted line with `vendureDiscountedLineTotal`.

### Patch Changes

- Updated dependencies [c5b0298]
- Updated dependencies [1e11988]
- Updated dependencies [bfc957c]
  - @tallyui/core@6.62.0

## 6.61.0

### Patch Changes

- Updated dependencies [a4fc6c2]
- Updated dependencies [d49864e]
- Updated dependencies [b78efb5]
  - @tallyui/core@6.61.0

## 6.60.0

### Patch Changes

- Updated dependencies [48ab20a]
- Updated dependencies [7f2de85]
- Updated dependencies [359477d]
- Updated dependencies [8fd276d]
- Updated dependencies [a7fdd40]
- Updated dependencies [20844ad]
  - @tallyui/core@6.60.0

## 6.59.0

### Minor Changes

- 9f3ed2f: A till that picks a register now continues the store's closure numbers and running totals instead of starting at 1. Registers from `listRegisters` can carry `counters`, and the WooCommerce connector fills them in. Pass the whole register to `bindRegister`: with only the id and name, nothing changes. For a register that is already picked, call the newly exported `adoptStoreCounters` at start-up and on reconnect. On WooCommerce, the till also takes the store's counters when a closing report comes back with another number or is refused for its number, so the next report has the right number. The first closing report after the update can therefore jump to a higher number, with higher running totals. A closing report without breakdowns no longer stops the renumbering of the others.
- ffe31f6: The Vendure connector can ask how an unconfirmed card payment ended: `paymentOutcomes` sends `POST /tally/v1/payment-outcomes` for up to 50 payments. Nothing changes until the Vendure POS plugin answers the route and lists `payment.outcomes` in its contracts, and the app hands the function to `useOrderOutbox` for such a store. The route is expected to accept `TallyPosSell` or `CreateOrder`.

### Patch Changes

- 3dd578a: On a WooCommerce site with WCPOS Pro stores, each register and closing report is now read against its own store, not the first one. Money in another currency is left out and never converted: the register or report says why in `currencyMismatch`, the closures screens show the reason and how many reports their sums leave out, and such a report cannot be recounted. A register whose store has another currency cannot be picked, and a till already bound to one is stopped at its next opening. When the currency cannot be told, the till opens and sells but does not use the store's totals. At a site with Pro stores the running totals no longer come with `listRegisters`. The new optional connector method `registerTotals` reads them and gives them only when all of the register's reports are in the till's currency. Pass the bound register's row to `useRegisterSession` as `storeRegister` and `registerTotals` as `readStoreTotals`, each row's `currencyMismatch` to `RegisterPicker`, and `onChooseRegister` to `OpenRegisterCard`. The two running totals in `RegisterInfo.counters` are now optional. A closing report whose running totals add up another currency too comes without them, and `StoreClosure.runningTotalsMismatch` says why: `other`, `unknown`, `missing_report` when a report number is not in the store's list, or `too_many` for a register with more than 1,000 reports. A site without Pro stores works as before, but for one more read before a recount is sent.
- Updated dependencies [1ab613f]
- Updated dependencies [9f3ed2f]
- Updated dependencies [d2c2822]
- Updated dependencies [3dd578a]
- Updated dependencies [6edbc7c]
- Updated dependencies [ad3b1d4]
  - @tallyui/core@6.59.0

## 6.58.0

### Minor Changes

- cc5ae99: The till can now learn what became of a card payment the store had not confirmed (#1810). It asks a store that advertises `payment.outcomes`, when `useOrderOutbox` is given `paymentOutcomes`; call `askPaymentOutcomes()` when the till comes back online. A payment that is decided after its session closed is listed on the register's next Z, under "Card payments decided after their session closed", with its own totals. The closed Z does not change, and the new Z's own sales, takings and tax do not include it. The orders list and the closure sheet show the latest answer, and a card payment to check that came from an earlier session now names that session.

  Register contract 8 sends the store which sales and card payments a closure left out (`leftOut`) and which earlier ones were decided since (`latePayments`). Orders move to schema version 35. That step is one-way: an older version of the app does not see orders stored by this one.

  A Z template of your own has to print `late_card_payments` to show the list on paper.

### Patch Changes

- Updated dependencies [cc5ae99]
- Updated dependencies [68ef256]
- Updated dependencies [27b0e88]
  - @tallyui/core@6.58.0

## 6.57.0

### Patch Changes

- 2574a6b: The store can now tell which register session took each payment. Until now it put all of an order's money in the order's own session. With 6.00 taken in one session, the sale parked, and 4.00 taken in the next, the store was 6.00 short on the first closure and 6.00 over on the second, while both drawers were right.

  - `order.create` 17 carries an optional `payments[].sessionId`, only on a payment that was taken in another session than the order's.
  - Register contract 7 carries an optional `heldPayments` on the closure: the money it counted that is on no order the store holds. That is money on a parked sale or the live cart, on a discarded parked sale, and on a sale the store refused that has not been finished again.
  - Register contract 7 also carries an optional `refundIds`: the refunds the closure counted. A refund made in one session and paid out in a later one was counted by the till in the session that paid it, and by the store in the other. A store that claims contract 7 takes off the refunds the closure names.
  - `useRegisterSession` has the new action `closureApprovalInput(counted)`, which returns the variance and both lists together for an approval request. `closeSession` takes the approved lists back as `approvedRefundIds` and `approvedHeldPayments` and refuses the close when one has changed.
  - A cash or external payment has one id from the moment it is added. It keeps it when the sale is parked, finished, or reopened after the store refused it. This includes a reader payment that a driver in the app charges: its `collect` now gets a UUIDv7 as `legId`, 36 characters, where it got a shorter id before. Check that your provider takes a reference of that length.

  A store should claim `order.create` 17 and register 7 together. With only one of them, one of the two closures is still wrong. A store that claims neither gets the same commands as before, but it must accept a payment id it has seen on a refused order when the replacement order brings it.

  The till's order store moves to schema version 33. The migration changes nothing in a row, but it is one-way: an older app version doesn't see the orders stored after it.

- Updated dependencies [2574a6b]
- Updated dependencies [eec024a]
  - @tallyui/core@6.57.0

## 6.56.0

### Patch Changes

- @tallyui/core@6.56.0

## 6.55.0

### Patch Changes

- @tallyui/core@6.55.0

## 6.54.0

### Patch Changes

- @tallyui/core@6.54.0

## 6.53.0

### Minor Changes

- 45e041f: `refreshStock(productIds)` on the stock runner now works with Vendure: it re-reads the stock of just those products' variants.

### Patch Changes

- Updated dependencies [42fa05f]
- Updated dependencies [3755539]
- Updated dependencies [bf60e1a]
- Updated dependencies [ba71f65]
- Updated dependencies [047b72b]
- Updated dependencies [2d0f44e]
- Updated dependencies [c27116b]
  - @tallyui/core@6.53.0

## 6.52.0

### Patch Changes

- Updated dependencies [e6c1941]
  - @tallyui/core@6.52.0

## 6.51.0

### Minor Changes

- 4befc14: `listOrders` now filters order history on the server. `createVendureConnector` declares `orderFilters`: `status` (sent as `state`), `customerId` (through `customer(id) { orders }`) and `dateRange` (on `orderPlacedAt`, with `after` inclusive), plus `cashierId` and `registerId` (the vendurepos plugin's `tallyCashierRef` and `tallyRegisterId`) unless `tallyFields: false`. An empty `status`, `customerId`, `cashierId` or `registerId` resolves an empty page without a request. `paymentMethod`, `storeId`, `createdVia` and `modifiedAfter` are still refused, because Vendure's order list cannot filter on them. A search within one customer's orders now matches only the order code, because Vendure's customer orders route has no customer-name filter field. New exports: `VENDURE_ORDER_FILTERS` and `vendureOrderFilters(tallyFields)`.

  `dateRange` needs the Vendure server process (`TZ=UTC`) and its database session in UTC. `orderPlacedAt` is a timestamp without time zone, so on a server off UTC the window shifts by the offset, and the hours at one end are silently missed (#2987).

### Patch Changes

- 774aa84: Barcode is a product edit field. `ProductEditSnapshot` gains an optional `barcode: { value: string | null }` (the platform's own barcode field, never a fallback to EAN or UPC) and `ProductEditChange` gains `{ field: 'barcode', from, to }`; core refuses an empty or untrimmed value, and `null` clears the barcode.

  Medusa reads and writes a variant's raw `barcode` (`POST /admin/products/:id/variants/:variant_id`). A 400, such as the store's duplicate barcode refusal, comes back as refused with the store's message; a 403 is forbidden. The snapshot offers the barcode whenever the variant response carries the field, even when no price binds.

  The Products screen columns take an opt-in `barcode` option that adds a Barcode column after the name. A single-variant row edits its barcode inline: it saves on blur or Enter, trims the value, saves an emptied box as no barcode, and on a refusal puts the old barcode back and shows the store's message. A row with more than one variant, or a host that passes `readOnly`, shows the barcode as plain text.

  `useProductEdit` reads a barcode change's current value like a SKU's, and Vendure never offers a barcode edit.

- 0ac2d0a: A refused product edit now says why. `ProductEditResult`'s `refused` result takes an optional `reason`, and `ProductEditNotice` carries the result's `message` and `reason`. The products screen shows "The sale price must be lower than the regular price. Nothing was saved." when the reason is `sale_not_below_regular`, which the WooCommerce connector now sends, and shows the connector's own message for any other `invalid` refusal. A refusal with no message reads as before. Medusa and Vendure no longer pass on the server's HTTP 400 text, so those refusals show the generic sentence, Vendure limits its plugin's refusal message to 200 characters, and the screen treats a blank message as missing.
- Updated dependencies [774aa84]
- Updated dependencies [ee552ea]
- Updated dependencies [6046c15]
- Updated dependencies [0ac2d0a]
- Updated dependencies [303ea6d]
- Updated dependencies [6048469]
- Updated dependencies [f2402bc]
- Updated dependencies [5e5a78f]
  - @tallyui/core@6.51.0

## 6.50.0

### Patch Changes

- @tallyui/core@6.50.0

## 6.49.1

### Patch Changes

- @tallyui/core@6.49.1

## 6.49.0

### Patch Changes

- Updated dependencies [60a91f7]
  - @tallyui/core@6.49.0

## 6.48.0

### Patch Changes

- @tallyui/core@6.48.0

## 6.47.0

### Patch Changes

- Updated dependencies [8129bd0]
  - @tallyui/core@6.47.0

## 6.46.0

### Patch Changes

- Updated dependencies [7ab7451]
  - @tallyui/core@6.46.0

## 6.45.1

### Patch Changes

- Updated dependencies [ece5864]
  - @tallyui/core@6.45.1

## 6.45.0

### Patch Changes

- Updated dependencies [232bf1f]
- Updated dependencies [b8f34ce]
  - @tallyui/core@6.45.0

## 6.44.0

### Patch Changes

- Updated dependencies [16798e5]
  - @tallyui/core@6.44.0

## 6.43.0

### Patch Changes

- @tallyui/core@6.43.0

## 6.42.0

### Patch Changes

- @tallyui/core@6.42.0

## 6.41.0

### Patch Changes

- @tallyui/core@6.41.0

## 6.40.0

### Patch Changes

- Updated dependencies [ca033f4]
  - @tallyui/core@6.40.0

## 6.39.0

### Patch Changes

- @tallyui/core@6.39.0

## 6.38.0

### Minor Changes

- 47933f6: `vendureOrderToIso(order, moneyPrecision)` converts an Admin API order's money from the store's units to ISO minor units, with the same rounding as `toVendureStoreOrder`, so a screen that reads the raw order shows the receipt's figures.

### Patch Changes

- @tallyui/core@6.38.0

## 6.37.0

### Patch Changes

- @tallyui/core@6.37.0

## 6.36.0

### Patch Changes

- Updated dependencies [3570445]
  - @tallyui/core@6.36.0

## 6.35.0

### Patch Changes

- Updated dependencies [b00411d]
  - @tallyui/core@6.35.0

## 6.34.1

### Patch Changes

- c8180d2: Include till discounts in Vendure refund line amounts and return the order's rounding when refunding everything left on stores with non-ISO money precision.
  `VendureOrder` surcharges now carry their `id`.
  - @tallyui/core@6.34.1

## 6.34.0

### Minor Changes

- b19c22d: Use `vendureRegisterApprovalToStore` before posting an approval and `vendureRegisterReadToIso`, `vendureClosureReadToIso`, and `vendureSalesReportToIso` when reading store figures. Convert each tender with `vendurePaymentMethodToIso` so an unpayable rounding increment affects only that method. Refund rejections now convert `expectedRoundingMinor` exactly or replace it with `expectedRoundingOffGrid: true` when it cannot be paid (closes #2426).

### Patch Changes

- Updated dependencies [0e8da41]
- Updated dependencies [3f0afec]
  - @tallyui/core@6.34.0

## 6.33.0

### Minor Changes

- 04ace4d: On a Vendure store that keeps money to more or fewer decimal places than the currency (3 for EUR, 2 for JPY), sales now reach the store at their right amounts: wrap the order outbox's transport with createVendureOrderTransport. A sale the store cannot hold exactly is refused on the till instead of being sent.
- 7a09260: Hosts on a `moneyUnits: 'store'` plugin can use ISO readers and exact store-unit writers for closures, registers, refunds, settlement and the approval threshold.
- e4267f8: Add a Vendure register transport for contract 6 that sends exact store-unit amounts and converts register answers back to ISO minor units. Hosts can check the channel currency and precision before syncing.

### Patch Changes

- 98dbe8d: createVendureOrderTransport also sends order.update (a reopened sale's new state) in the store's money units, and refuses one the store cannot hold exactly.
- 7a09260: When a store cannot record a register amount exactly, show the cashier the amount and the required precision. Include the figures in the error data so apps can localise the message.
- 668df26: On a store that keeps more decimals than the currency, createVendureOrderTransport drops a mismatch warning whose till and store figures round to the same amount, instead of reporting a difference of nothing.
- Updated dependencies [f0f423b]
- Updated dependencies [8e95777]
- Updated dependencies [e4267f8]
  - @tallyui/core@6.33.0

## 6.32.0

### Patch Changes

- @tallyui/core@6.32.0

## 6.31.0

### Patch Changes

- Updated dependencies [51480ee]
- Updated dependencies [784d2b4]
  - @tallyui/core@6.31.0

## 6.30.0

### Patch Changes

- Updated dependencies [8589646]
- Updated dependencies [439cbca]
  - @tallyui/core@6.30.0

## 6.29.0

### Minor Changes

- 6e6e00b: `StoreOrderRefund` gains an optional `refundedAt`: when the store recorded the refund, as an ISO 8601 UTC instant (#1961).

  | Connector   | Source of `refundedAt`                                            |
  | ----------- | ----------------------------------------------------------------- |
  | Medusa      | the refund's `created_at`                                         |
  | Vendure     | the refund's `createdAt`. The order query now selects that field. |
  | WooCommerce | not filled yet (#2352)                                            |

  An unreadable date leaves the field out and never makes the order unreadable.

- f8dd4c7: Vendure refunds work when the store keeps money more precisely or less precisely than the currency (JPY or KWD at the default precision 2, #2331).

  - `vendureRefundToStore` builds the store-unit refund payload once, when the refund is built. It reprices lines from a fresh order read with the store's own rule, scales other amounts exactly or refuses them, and refuses a till total outside a derived rounding bound. `vendureRefundResultToIso` converts the store's answer back to ISO minor units; `VendureRefundPrecisionError` names the refused field.
  - `submitOrderRefund` takes an optional `wire` (core type `OrderRefundWire`). It is stored once with the command and sent as the payload on every send of that command id, resends included. The stored envelope stays in ISO minor units for every reader. With no `wire` nothing changes.
  - `RefundForm` caps the refund that empties the order at the remaining total when rounded line figures exceed it by at most one minor unit per line.

### Patch Changes

- 539e64d: An empty `stockLocationId` now counts as unset: stock sums every location instead of showing every tracked variant sold out. A host that stores an unset till location as an empty string sees real stock again.
- 905acce: Vendure product edit works when the store keeps money at a different precision from the currency, such as JPY or KWD at Vendure's default precision 2 (#2331). The product sheet reads the base price in the currency's own minor units (raw 19990 is 200 yen). A price change is checked against a fresh read and sent in the store's units, with the store's own stored price as `from`. A price the store cannot hold exactly, such as 1.234 KWD at precision 2, is refused without a request. Stores whose precision matches the currency are unchanged.
- Updated dependencies [ac5a659]
- Updated dependencies [652c54a]
- Updated dependencies [6e6e00b]
- Updated dependencies [f8dd4c7]
  - @tallyui/core@6.29.0

## 6.28.0

### Minor Changes

- 9120eda: The Vendure connector now rescales prices and order-history amounts from the store's `moneyStrategyPrecision` to the currency's minor units: a JPY store's ¥199.90 now reads ¥200, not ¥19,990. Each tax is the rounded gross less the rounded net. Use the new `vendureMoneyPrecision` reader at setup, pass the stored value as `moneyPrecision`, and call `checkVendureMoneyPrecision` on reconnect. Refunds and writes are unchanged in this release.

### Patch Changes

- @tallyui/core@6.28.0

## 6.27.0

### Patch Changes

- @tallyui/core@6.27.0

## 6.26.0

### Patch Changes

- Updated dependencies [86ac3d5]
  - @tallyui/core@6.26.0

## 6.25.0

### Patch Changes

- b538112: A store that does not answer now reads as offline. On Vendure, the shared Admin API `gql` helper and the product sync's own `gql` rethrow a fetch rejection as a `NoResponseError` (`code: 'network'`, the original as `cause`). Shopify's product pull and its three sync fetches do the same. An abort passes through unchanged.

  Every Vendure call through `gql` sees the new error: products, orders, order edits, global and store settings, reconcile, variant feeds and customers. Orders, settings, reconcile and feeds pass it through, so they read as offline. Customers keep their `network` code. Store settings and the order-edit transition back wrap it in their own error. In both wrapped cases the message is now "No response from the store" instead of the browser's "Failed to fetch".

  - @tallyui/core@6.25.0

## 6.24.0

### Minor Changes

- 5857f2b: The Vendure connector now implements `productEdit` (#2031) through the Vendure POS plugin's `GET` and `POST /tally/v1/products/:id/edit` routes. A till can change a product's name and status, and a variant's SKU, base price, stock on hand and stock tracking.

  The plugin runs the compare-and-set in one locked transaction, and the connector passes its answer through. Sale price, collections and custom fields are never sent: core decides them from a fresh read, and since Vendure never offers them, a valid change is a conflict.

  How the connector handles the plugin's answers:

  - a 401 or 403 runs the same session check as the capability route;
  - the plugin's own 404 reads `null` and is refused `not_found`;
  - a 503 while the record is locked is a `CustomerServiceError`;
  - a plugin without the routes fails the read.

  This needs a Vendure POS plugin release with the product edit routes (vendurepos #785).

### Patch Changes

- e828a79: A signed-in 403 from a Vendure POS plugin route now names every permission the route accepts, instead of saying only that `CreateOrder` is missing. For the capability read that is `TallyPosSell, CreateOrder`. For product edit it is `TallyPosSell, CreateOrder, UpdateCatalog, UpdateProduct` (#2085).
- Updated dependencies [efaf122]
- Updated dependencies [73afdd1]
  - @tallyui/core@6.24.0

## 6.23.1

### Patch Changes

- @tallyui/core@6.23.1

## 6.23.0

### Patch Changes

- @tallyui/core@6.23.0

## 6.22.0

### Patch Changes

- @tallyui/core@6.22.0

## 6.21.0

### Patch Changes

- @tallyui/core@6.21.0

## 6.20.0

### Patch Changes

- @tallyui/core@6.20.0

## 6.19.0

### Patch Changes

- Updated dependencies [1e9ae2f]
  - @tallyui/core@6.19.0

## 6.18.0

### Patch Changes

- Updated dependencies [955a25a]
  - @tallyui/core@6.18.0

## 6.17.0

### Patch Changes

- @tallyui/core@6.17.0

## 6.16.1

### Patch Changes

- @tallyui/core@6.16.1

## 6.16.0

### Minor Changes

- 5686c86: Category browse tiles show a Vendure collection's featured asset: products now fetch `collections { featuredAsset { id preview } }` and `getCategories` returns it as `imageUrl`. The products schema goes to version 5, so the products collection drops and resyncs once.

### Patch Changes

- @tallyui/core@6.16.0

## 6.15.0

### Patch Changes

- @tallyui/core@6.15.0

## 6.14.0

### Minor Changes

- bb3a222: Use the new `customFields` option to select product and variant fields by name. Their values are stored on `doc.customFields` and `doc.variants[i].customFields`, respectively. The product schema moves to v4, so products resync once on upgrade. Without field lists, the queries are unchanged.

### Patch Changes

- 2e79454: `ConnectorAuth.signIn` takes the till's other stored credentials as `init.credentials`. Vendure's sign-in now reads the store's capabilities with them, so a multi-channel server answers for the till's channel (pass `{ credentials: { channel_token } }`). Without them, sign-in behaves as before.
- Updated dependencies [2e79454]
  - @tallyui/core@6.14.0

## 6.13.0

### Patch Changes

- Updated dependencies [5c3bccf]
  - @tallyui/core@6.13.0

## 6.12.0

### Patch Changes

- @tallyui/core@6.12.0

## 6.11.0

### Patch Changes

- Updated dependencies [7b6c54f]
  - @tallyui/core@6.11.0

## 6.10.0

### Minor Changes

- f136820: Admin users can edit an order's billing or shipping address through Vendure's Modifying state; edits that would alter the order total are refused.

### Patch Changes

- 3cf4be7: `vendureRefundable` now counts the units of a Failed refund marked by the vendurepos plugin (`metadata.tallyFailedObservedAt`) as refunded, but does not subtract its shipping or money. The refund form no longer offers those units again (vendurepos/app#614).
- 2443f5d: An address edit is refused before anything is written when the store's order process does not let `Modifying` return to the order's prior state.
- Updated dependencies [f7b42e3]
- Updated dependencies [3538b16]
- Updated dependencies [2d55198]
- Updated dependencies [2a78fea]
- Updated dependencies [776aa1e]
  - @tallyui/core@6.10.0

## 6.9.1

### Patch Changes

- @tallyui/core@6.9.1

## 6.9.0

### Patch Changes

- @tallyui/core@6.9.0

## 6.8.0

### Patch Changes

- 648da7b: Every request goes through `SyncContext.fetch` when the host passes one (it was ignored on `@tallyui/connector-medusa`, `@tallyui/connector-vendure` and `@tallyui/connector-shopify`). This includes Medusa's customer search, create, get and update, and the capability re-read on Medusa and Vendure.
- Updated dependencies [39168da]
- Updated dependencies [e6d40a2]
- Updated dependencies [96af8f8]
- Updated dependencies [412f0c1]
  - @tallyui/core@6.8.0

## 6.7.0

### Patch Changes

- Updated dependencies [eb656a2]
  - @tallyui/core@6.7.0

## 6.6.0

### Patch Changes

- Updated dependencies [2563bae]
- Updated dependencies [2b323bb]
  - @tallyui/core@6.6.0

## 6.5.0

### Patch Changes

- @tallyui/core@6.5.0

## 6.4.0

### Patch Changes

- @tallyui/core@6.4.0

## 6.3.0

### Minor Changes

- 6b6a030: Catalogue drops the On Sale chip and ignores its filter when the optional `salePrices` trait is `false`. The Vendure connector sets it to `false` because Vendure applies promotions at the order level.

### Patch Changes

- Updated dependencies [6b6a030]
  - @tallyui/core@6.3.0

## 6.2.0

### Patch Changes

- Updated dependencies [2e92422]
  - @tallyui/core@6.2.0

## 6.1.0

### Patch Changes

- Updated dependencies [788868e]
  - @tallyui/core@6.1.0

## 6.0.0

### Patch Changes

- Updated dependencies [a2b7192]
  - @tallyui/core@6.0.0

## 5.13.0

### Patch Changes

- @tallyui/core@5.13.0

## 5.12.0

### Patch Changes

- @tallyui/core@5.12.0

## 5.11.0

### Patch Changes

- @tallyui/core@5.11.0

## 5.10.0

### Patch Changes

- @tallyui/core@5.10.0

## 5.9.1

### Patch Changes

- @tallyui/core@5.9.1

## 5.9.0

### Minor Changes

- 905d444: The Vendure connector reads the store's tax exemption reason policy and disables tax exemption when the store requires a reason but cannot receive it.

### Patch Changes

- Updated dependencies [089be5c]
  - @tallyui/core@5.9.0

## 5.8.0

### Minor Changes

- d4cee85: readVendureCapabilities maps the plugin's /info cashRounding advertisement to the cashRounding capability in the same read (ADR-094).

### Patch Changes

- Updated dependencies [b9381a5]
  - @tallyui/core@5.8.0

## 5.7.0

### Patch Changes

- Updated dependencies [498c8f7]
  - @tallyui/core@5.7.0

## 5.6.1

### Patch Changes

- a0eacac: A Vendure store order now carries `taxExempt: true` when the plugin marked the order exempt in its `tallySnapshot`, so a store reprint prints the Tax exempt line.
  - @tallyui/core@5.6.1

## 5.6.0

### Patch Changes

- @tallyui/core@5.6.0

## 5.5.0

### Minor Changes

- 573adbd: Read Vendure's `taxExempt` and `taxExemptCoupons` capabilities from `/tally/v1/info`.

### Patch Changes

- Updated dependencies [488a2d9]
- Updated dependencies [a26b6d0]
- Updated dependencies [fcb0216]
- Updated dependencies [251ab2d]
  - @tallyui/core@5.5.0

## 5.4.0

### Patch Changes

- @tallyui/core@5.4.0

## 5.3.0

### Minor Changes

- 720b21d: The Vendure connector declares `discountsAreTaxedRows: true`, so the till's ADR-048 rounding tolerance counts discounted lines on Vendure stores (#1402). An app that builds its connector with `createVendureConnector` needs no change.

### Patch Changes

- Updated dependencies [9943567]
  - @tallyui/core@5.3.0

## 5.2.0

### Minor Changes

- 429e1ae: A fee or shipping charge entered in a mode other than the store's is sent in its own mode (`amountIncludesTax`), but only to a store whose connector declares `chargeTaxMode`. connector-vendure maps `/tally/v1/info`'s `chargeTaxMode: { v: 1 }`.

  This ends the one-cent drift of an inclusive fee in a tax-exclusive Vendure store. Without the capability, order.create sends the same bytes as before.

  - **Apps:** nothing to do beyond passing the connector's capabilities to `finalizeOrder`, as before. The WooCommerce and Medusa connectors need no change.
  - **Servers built on `@tallyui/core/server`:** a server whose connector declares the capability must pass `supported.chargeTaxMode: true` to `precheckCommand`. Otherwise it refuses every sale that carries `amountIncludesTax` with `invalid_payload`.
  - **Storage is one-way.** `pos_orders` moves to schema version 23, an identity migration: no stored order is rewritten, and v23 only adds the optional `entered` on fee and shipping items. Once a till has opened this version, an older build opens the store but shows none of its orders, as with versions 21 and 22. The sales it rings meanwhile are migrated in when the till opens at 23 again. Never roll an app back across this version.

### Patch Changes

- Updated dependencies [429e1ae]
- Updated dependencies [fd25afd]
- Updated dependencies [7cff720]
  - @tallyui/core@5.2.0

## 5.1.0

### Patch Changes

- Updated dependencies [2ef5a3d]
- Updated dependencies [b1962cf]
- Updated dependencies [aba5fd7]
- Updated dependencies [93fb2b9]
  - @tallyui/core@5.1.0

## 5.0.0

### Patch Changes

- 1910512: `@tallyui/connector-vendure` `listOrders` now refuses every filter field (`status`, `customerId`, `dateRange` and the rest) with `UnsupportedOrderFilterError`, as the `ListOrdersQuery` contract says, instead of dropping it and returning the whole store. Paging and `search` are unchanged.
- Updated dependencies [501e189]
- Updated dependencies [bfab53c]
- Updated dependencies [86f3d40]
- Updated dependencies [96f8789]
- Updated dependencies [d104073]
- Updated dependencies [2ebf613]
- Updated dependencies [8e15960]
- Updated dependencies [837bb5f]
- Updated dependencies [710b62f]
- Updated dependencies [04c375d]
- Updated dependencies [e5c8503]
- Updated dependencies [1704c9d]
- Updated dependencies [eda38cf]
  - @tallyui/core@5.0.0

## 4.2.0

### Patch Changes

- 113f633: `listOrders` returns Vendure's `totalItems` as the page's `total`, so order download progress can show how many orders the store holds.
  - @tallyui/core@4.2.0

## 4.1.0

### Patch Changes

- @tallyui/core@4.1.0

## 4.0.1

### Patch Changes

- @tallyui/core@4.0.1

## 4.0.0

### Minor Changes

- 791429d: `listVendureCustomers(context, options?)` lists a page of the store's customers with Vendure's list options passed through, the store's total, each customer's `createdAt` and its default billing and shipping addresses.
- ca32a01: Vendure products now carry their option groups: `getVariants` gives each variant's `options` keyed by group name (a cart line reads "Size: 32"), and the new `getVariantOptions` lists the groups and their values in the order the API returns them for the catalogue's option pickers. The products schema goes from version 2 to 3, so the products collection drops and resyncs once on upgrade (ADR-060 amendment 9); orders, register sessions and stock levels on the till are kept. Take the upgrade on a till while it is online, so the catalogue refills straight away.

### Patch Changes

- 1b9f3e0: Internal tidy: the WooCommerce order, customer and order-push code use `WCPOS_UUID_META_KEY` instead of spelling the meta key, and stale doc comments are corrected (the Woo coupon order.create version, Medusa's ignored `maxPages` advice, the errors Vendure's `gql` throws). Behaviour unchanged.
- a1363ea: Internal tidy: the Vendure price fingerprint builds each variant's entry in one place, order history reuses its one tally-fields option, `REQUIRED_MULTI_INSTANCE_BY_ENGINE` keys on `WEB_STORAGE_ENGINE`, and stale planning and version comments are corrected. Behaviour unchanged.
- 7d90f84: A Vendure variant whose options all name groups the product does not have now gives `options: undefined`, as a product with no option groups does, instead of `{}`.
- Updated dependencies [fae1b1a]
- Updated dependencies [028c0e3]
- Updated dependencies [3942708]
- Updated dependencies [81198d2]
- Updated dependencies [fed2ec4]
- Updated dependencies [1f40158]
- Updated dependencies [bc9a686]
- Updated dependencies [c9403ce]
- Updated dependencies [e928f11]
- Updated dependencies [ac46fa5]
- Updated dependencies [c83dcda]
- Updated dependencies [b6e936c]
- Updated dependencies [d034d9f]
- Updated dependencies [82ec063]
- Updated dependencies [e48cac6]
- Updated dependencies [ccb28e1]
- Updated dependencies [1821a2c]
- Updated dependencies [74191f9]
- Updated dependencies [0eb7640]
- Updated dependencies [f5a739f]
- Updated dependencies [3b25108]
- Updated dependencies [61846d3]
- Updated dependencies [7a6075b]
- Updated dependencies [2cb63cb]
- Updated dependencies [6e191c9]
- Updated dependencies [2bdae98]
- Updated dependencies [f51a692]
- Updated dependencies [28ba50e]
- Updated dependencies [c9201a2]
- Updated dependencies [a171cf5]
- Updated dependencies [cc6f6cf]
- Updated dependencies [23a6813]
  - @tallyui/core@4.0.0

## 3.20.1

### Patch Changes

- @tallyui/core@3.20.1

## 3.20.0

### Patch Changes

- Updated dependencies [749894f]
- Updated dependencies [5f3475b]
  - @tallyui/core@3.20.0

## 3.19.0

### Patch Changes

- Updated dependencies [a3387fc]
- Updated dependencies [1af7329]
- Updated dependencies [434c143]
- Updated dependencies [a15835f]
- Updated dependencies [f819768]
- Updated dependencies [2e691f2]
- Updated dependencies [3a6eb07]
- Updated dependencies [41aa864]
  - @tallyui/core@3.19.0

## 3.18.0

### Patch Changes

- Updated dependencies [455c39f]
  - @tallyui/core@3.18.0

## 3.17.0

### Patch Changes

- @tallyui/core@3.17.0

## 3.16.0

### Patch Changes

- @tallyui/core@3.16.0

## 3.15.0

### Patch Changes

- Updated dependencies [c2319ab]
  - @tallyui/core@3.15.0

## 3.14.0

### Patch Changes

- Updated dependencies [c2319ab]
  - @tallyui/core@3.14.0

## 3.13.0

### Minor Changes

- 135eda4: `CustomerServiceError` now has an optional `status`: the HTTP status the store answered with, or undefined when no response came. The WooCommerce, Medusa and Vendure connectors set it, so a retry can check the status instead of parsing the message.
- e77573e: The Vendure connector now provides `listOrders` and `getOrders`, so the shared order history and receipt reprint work on Vendure. It maps Vendure's orders to `StoreOrder` (new `toVendureStoreOrder`, `createVendureOrders` and `listVendureOrderDetails`); pass `tallyFields: false` to `createVendureConnector` on a server without the vendurepos plugin.
- 58c9f24: The Vendure connector can now edit a customer (`updateCustomer`), using Vendure's `updateCustomer` mutation for names, email and phone and its customer address book for the billing and shipping addresses. Company and tax ids are not stored, because Vendure customers have neither.

### Patch Changes

- Updated dependencies [73387ab]
- Updated dependencies [0bf0072]
- Updated dependencies [135eda4]
- Updated dependencies [dfda46e]
- Updated dependencies [7e12633]
- Updated dependencies [c31eef8]
- Updated dependencies [9f04b1b]
- Updated dependencies [80c7a6b]
  - @tallyui/core@3.13.0

## 3.12.0

### Patch Changes

- Updated dependencies [b1397a3]
- Updated dependencies [e32dda1]
  - @tallyui/core@3.12.0

## 3.11.0

### Patch Changes

- Updated dependencies [916055f]
- Updated dependencies [1cebe19]
  - @tallyui/core@3.11.0

## 3.10.0

> **Storage, one way: `pos_orders` moves from schema version 8 to 9.** Every stored order is kept byte for byte, but a till that goes back to a build on version 8 shows no orders and sends none of its pending ones until it is upgraded again. Nothing is deleted.

### Patch Changes

- 7649149: A refund line's amount is now its cumulative share of the line total, the vendurepos plugin's rule (ADR-080 amendment 2). `getVendureOrder` also reads each line's `proratedLinePriceWithTax`. `vendureRefundable` gives each line `lineTotalWithTax`, and the new `vendureLineRefundWithTax(line, quantity)` returns `round((r + q) × T / N) − round(r × T / N)`. A whole-line refund is now exactly the line total; per-unit `unitRefundWithTax` could miss it by a few minor units, and the plugin refused it with `amount_mismatch`. `unitRefundWithTax` stays for display and is deprecated.
- Updated dependencies [f50fca2]
- Updated dependencies [38d3032]
  - @tallyui/core@3.10.0

## 3.9.2

### Patch Changes

- Updated dependencies [fc37285]
  - @tallyui/core@3.9.2

## 3.9.1

### Patch Changes

- @tallyui/core@3.9.1

## 3.9.0

### Minor Changes

- 3e2245a: `order.refund` version 1 (ADR-080), an online refund command on the command channel. `@tallyui/core` adds the envelope and payload types, `refundPayloadErrors` (the strict shape check), the `order.refund` type in `validateBatch`, an optional `orderRefund` list in `precheckCommand`, the `refund` result in `parseCommandResult`, the refusal codes (`nothing_to_refund`, `quantity_exceeds`, `amount_mismatch`, `order_state`, `not_till_order`, `forbidden`, `no_open_session`), the `orderRefund` capability from `/tally/v1/info`, and refunds in `deriveSessionFigures`: a session's expected figures fall by the refunds it made, and it returns `refundsTotalMinor` when refunds are passed (callers that pass none get the same result as before). `@tallyui/pos` adds `sendOrderRefund(transport, envelope)`, which sends one refund and never queues it. `@tallyui/connector-vendure`'s `getVendureOrder` also reads each line's placed quantity and prorated prices and each refund's amounts and metadata, and `vendureRefundable(order)` computes what is left to refund.
- 0b8a4da: Order history for Vendure (ADR-079). `listVendureOrders(context, options)` reads the channel's placed orders, newest first and paged, through the Admin API. It filters on the server by placed date, state, register (`tallyRegisterId`), cashier (`tallyCashierRef`), customer, and a search on order code or customer last name. `getVendureOrder(context, id)` reads one order with its lines, totals, tax summary, payments and refunds. Both return Vendure's own fields unmapped, need `ReadOrder` (and `ReadCustomer` for the customer filter), and write nothing locally. Pass `tallyFields: false` on a server without the vendurepos plugin.

### Patch Changes

- c1bf800: Every exports entry gains a `default` condition so CommonJS and `require`-condition resolvers (Node `require`, webpack, Snack's bundler) resolve the packages; `smoke:pack` checks `require.resolve` for every entry.
- Updated dependencies [39a4583]
- Updated dependencies [c1bf800]
- Updated dependencies [3e2245a]
- Updated dependencies [a3dc028]
- Updated dependencies [006cfb2]
- Updated dependencies [19093c2]
  - @tallyui/core@3.9.0

## 3.8.0

### Patch Changes

- Updated dependencies [6158b2a]
  - @tallyui/core@3.8.0

## 3.7.1

### Patch Changes

- @tallyui/core@3.7.1

## 3.7.0

### Patch Changes

- @tallyui/core@3.7.0

## 3.6.0

### Patch Changes

- Updated dependencies [2894a59]
  - @tallyui/core@3.6.0

## 3.5.3

### Patch Changes

- @tallyui/core@3.5.3

## 3.5.2

### Patch Changes

- @tallyui/core@3.5.2

## 3.5.1

### Patch Changes

- @tallyui/core@3.5.1

## 3.5.0

### Minor Changes

- a5b432e: Products report flat categories with string ids through the new optional `getCategories` trait (WooCommerce and Medusa categories, Vendure collections, Shopify product type). `@tallyui/pos` adds `productCategories`, `listCategories` and `inCategory`, which fall back to `getCategoryNames` for connectors without the trait.

### Patch Changes

- Updated dependencies [a5b432e]
  - @tallyui/core@3.5.0

## 3.4.0

### Patch Changes

- @tallyui/core@3.4.0

## 3.3.0

### Patch Changes

- Updated dependencies [820b8c2]
- Updated dependencies [fcace3b]
- Updated dependencies [9f7cffe]
- Updated dependencies [c7aa412]
- Updated dependencies [611ce1c]
- Updated dependencies [585af9b]
- Updated dependencies [71be352]
  - @tallyui/core@3.3.0

## 3.2.1

### Patch Changes

- @tallyui/core@3.2.1

## 3.2.0

### Minor Changes

- 5f588a6: `vendureAuth` gains `fieldSets` (email and password, or a device key) and honours an optional credential `kind: 'password' | 'api-key'`, so a SignIn screen can offer a device key without its own form; credentials without `kind` behave as before.

### Patch Changes

- @tallyui/core@3.2.0

## 3.1.1

### Patch Changes

- Updated dependencies [63a7431]
  - @tallyui/core@3.1.1

## 3.1.0

### Patch Changes

- @tallyui/core@3.1.0

## 3.0.4

### Patch Changes

- 88e36d1: Customer search, creation and lookup (`searchCustomers`, `createCustomer`, `getCustomer`) over the Admin API in the session's channel; needs `ReadCustomer` and `CreateCustomer`.
  - @tallyui/core@3.0.4

## 3.0.3

### Patch Changes

- @tallyui/core@3.0.3

## 3.0.2

### Patch Changes

- @tallyui/core@3.0.2

## 3.0.1

### Patch Changes

- @tallyui/core@3.0.1

## 3.0.0

### Minor Changes

- faa7cda: Expose ConnectorUnauthorizedError for expired or rejected stored credentials in Vendure and Medusa requests.
- 457162d: **One reconcile feed per store session** (#307, a release gate). The WooCommerce and Medusa reconcile feeds were module-level singletons, so after a store switch in one runtime, store A's queued tombstones and refetches could reach store B's database.

  - **New factories.** `createWooCommerceConnector()`, `createMedusaConnector()` and `createMedusaAdminUserConnector()` each build their own feed; `createVendureConnector(options)` already did. **Build a connector per store session**, anew on each sign-in or store change.
  - **Deprecated exports.** `woocommerceConnector`, `medusaConnector`, `medusaAdminUserConnector` and `vendureConnector` are deprecated: one instance for the whole app can leak queued reconcile work across stores. **They are removed in 4.0.**
  - **A development warning.** `startReplication` warns once when the same adapter object replicates into two collections at once.
  - **Refetch budget by requests.** `refetchBatchSize` on the reconcile adapters makes a page that enqueues `n` refetches take `ceil(n / refetchBatchSize)` request-budget slots (WooCommerce 100, Medusa 100, Vendure 1,000).
  - **WooCommerce 426 errors.** A foreign (non-WCPOS) 426 keeps the store's `code` beside its message, and the message is capped at 200 characters.

- ce4f796: Replication pull errors are handled according to who can fix them, instead of every error being retried every 5 s forever. A till repeating a rejected token is the traffic a store's security plugin blocks.

  - `@tallyui/core`:
    - An error class declares `fixedBy: 'till' | 'store'` with a string `code`; `errorKind(error)` returns `'till'`, `'store'` or `'transient'`.
    - `SyncNotice` (`{ code, since, fixedBy, software?, minVersion?, fix? }`) describes a stopped pull.
    - `ConnectorUnauthorizedError` is fixed by the till.
  - `@tallyui/database` `startReplication` handles the three kinds and returns RxDB's state plus `notice$` and `resume()`:
    - **till:** one request, one notice, then the pull stays stopped until the app calls `resume()`, after sign-in. The pull stays stopped even when RxDB restarts the loop on page visibility.
    - **store:** one notice, then one attempt every 5 minutes (or the error's `retryAfterMs`, up to 1 hour). The notice clears itself on the first success, so a till recovers within 5 minutes of the owner's fix.
    - **transient:** a doubling delay from `retryTime` to 5 minutes. It waits at least a valid `retryAfterMs` (a finite number of zero or more), capped at 1 hour.
  - `@tallyui/components`: `SyncStatus` takes an optional `pullNotice` and tells the cashier in plain words that they can keep selling and who needs to act. It never shows a code, a backend name or a version the notice doesn't carry.
  - `@tallyui/connector-woocommerce`:
    - `WooDateFilterError` is fixed by the store, and carries `software` and `minVersion`.
    - `WooMissingUuidError` gains `code: 'missing_plugin'` and is fixed by the store.
  - `@tallyui/connector-vendure`: a new `VendureTimezoneConfigError` (`store_misconfigured`, with a plain `fix`) replaces the plain error when the `updatedAt` probe shows a server that isn't in UTC.

- 7d1bc98: Read the store's capabilities and `taxRounding` from the Vendure plugin's `/tally/v1/info` (#287): `vendureSignIn` returns `capabilities`, and the connector gains `capabilities(context)` for a restored session or an API key.
- e15f389: The Vendure connector supplies its tax rate names, so a `per_rate_group_items` store groups a sale's tax the way Vendure does (#324). Apps no longer fetch the names themselves.

  - **`StoreSettings.taxRateCodes`** (core, optional): the backend's tax rate name per tax class, keyed like `taxRatesPpm`, including `default`.
  - **`vendureStoreSettings`** reads each rate's `name` in the tax-rate query it already runs, so no extra request is made. Only the rates `taxRatesPpm` uses count, and `default` follows the same default-category rule. `taxRateCodes` is left out when no names come back.
  - **`taxProviderProps(settings)`** passes `taxRateCodes` to `<TaxProvider>` as `rateCodes`.

### Patch Changes

- eb5a032: A `/tally/v1/info` answer that says nothing about the store no longer means the default tax rounding (a follow-up to #339).

  - **Unknown:** a 2xx that is not JSON, and a `taxRounding` value that is present but malformed, now read as "unknown" (`undefined`), like a network failure or a 5xx. The till's store settings wait and retry instead of selling on a guessed rounding.
  - **Unchanged:** a 404 still means an older plugin (`orderCreate: 1`, the default rounding), and so does a well-formed body with no `taxRounding` key.
  - **Type change:** `parseInfoCapabilities` now returns `ServerCapabilities | undefined`. It is `undefined` when the body carries a malformed `taxRounding`.

- e59ebec: Each line is taxed at its product's tax class, not the store's default (#288). `ProductTraits` gains an optional `getTaxClass(doc, variantId?)`, the backend's tax class id, a key of `StoreSettings.taxRatesPpm`. `addProduct` and `addEntryToCart` pass it to `addLine` through the new `AddLineInput.taxClass`, which the tax context resolves; a connector without the accessor is unchanged (the default rate). `TaxProvider` taxes a class with no rate at the default rate and warns once per class through the new `taxLogger`. connector-vendure replicates each variant's `taxCategory { id }` and implements the accessor, and its store settings give every tax category with no enabled rate in the default zone an explicit 0 rate, as Vendure charges; its product schema goes to version 2, so the products collection is dropped and downloaded again on the first sync after the upgrade.
- d225c58: Internal `@tallyui/*` peer dependencies are published as a caret range (for example `^2.1.0`) instead of an exact version. The packages still release together at one version.
- 6673faf: RxDB 17.5.0.

  - **`@tallyui/storage-sqlite`:**
    - Its `rxdb-premium` peer is now `17.5.0`. Apps install `rxdb-premium@17.5.0` together with `rxdb@17.5.0`.
    - Its storages set RxDB 17's premium flag at import and when called, so the 13-collection cap never applies.
  - **`@tallyui/pos`:**
    - Its `rxdb` peer is now `~17.5.0`.
    - Opening `pos_orders` rejects with `PosOrderOpenClosedError` when the database closes during a migration: RxDB 17.5.0 cancels the migration on close. The open first waits for any write already in flight, so none reaches a closed store.
    - An open that needs no migration resolves only once RxDB allows writes, so a sale saved straight after it is never refused with COL25.
  - **`@tallyui/database`:**
    - `createTallyDatabase` returns an RxDB 17 database.
    - In development it adds RxDB's dev-mode plugin when a database is created, not at import.
  - **Stored data:** a till's SQLite data written by RxDB 16.21.1 opens unchanged under 17.5.0, and migrates its schema versions.

  **Upgrade notes**

  - **Storage is one-way.** Once a till has opened this version, `pos_orders` is at schema version 4, and an older build
    (such as `@tallyui/pos` 2.0.0 on RxDB 16.21.1) opens it without an error but shows no orders, so it sends none of the
    pending ones until the till is upgraded again. Nothing is deleted: the next upgrade recovers every order, including a
    sale rung during the rollback. Never roll an app back across this version, and never re-ring sales it hides: a
    re-rung sale is a second sale, and the upgrade sends both. See ADR-069 in `docs/DECISIONS.md`.
  - Web apps ship the 17.5.0 storage worker with the 17.5.0 main thread. A cached 16.x worker with a 17.5.0 main
    thread is untested and unsupported.
  - Apps pin `rxdb` and `rxdb-premium` to exactly `17.5.0`.
  - RxDB 17 defaults a replication's `toggleOnDocumentVisible` to true (16.21.1: false). It then resyncs when the tab
    becomes visible, and no longer simulates activity to keep a hidden tab awake, so a browser may throttle a hidden
    tab's pull. RxDB pauses a hidden tab's replication only when that tab isn't the leader; a single-instance database
    is always the leader (read in 17.5.0's `plugins/replication` source, not tested).

- 9885075: Match variant barcodes and SKUs in product search, and skip disabled Vendure variants when reading the product barcode.
- 3cf5452: Follow-ups to the 401/403 split (#345):

  - **Vendure:** a signed-in user missing a permission (confirmed by the session probe) is now `ConnectorUnauthorizedError` with `status: 403`, the `forbidden` notice, instead of a plain transient error.
  - **WooCommerce:** a 403 from the JWT-auth plugin (`jwt_auth_*`) reaches the till only with a valid token on WCPOS 1.10.0–1.10.7 (wcpos/woocommerce-pos#1863). It is now `WooPluginUpdateRequiredError` (`unsupported_store`, WCPOS 1.10.8): the store owner updates WCPOS, and the till is never sent into a sign-in loop.
  - **`ConnectorUnauthorizedError`:** only a 403 is `forbidden`. A caller that omits `status` gets `unauthorized`, as before 3.0.
  - **Docs:** the customer picker's `onError`, the replication guide's error classes, and the connector comments now say that only a 401 means sign in again.

- 8cf3ea4: A till tells "sign in again" apart from "signed in, but not allowed" (found by the Medusa POS app's adoption).

  - **`ConnectorUnauthorizedError.status`** is now required, typed `401 | 403`, and set by meaning at every connector.
    - `401`: the credentials are not accepted, so sign in again. `code: 'unauthorized'`, fixed by the till.
    - `403`: the till is signed in but not allowed. `code: 'forbidden'`, fixed by the store.
    - Vendure answers a signed-out session with 403 too. Its connector checks who is signed in first, so a confirmed sign-out is always `401`.
  - **A 403 on the pull** gives the `forbidden` notice, never a sign-out. The pull retries on the store schedule and clears by itself once the store owner grants the permission. SyncStatus shows "Products aren't updating: your account isn't allowed to do this on this store." with "You can keep selling. Ask the store owner."
  - **The customer picker** shows "Your account isn't allowed to do this on this store. Ask the store owner." for a 403, instead of asking the cashier to sign in again.

- 9cd4024: A GraphQL `FORBIDDEN` answer throws `ConnectorUnauthorizedError` only when a probe (`{ activeAdministrator { id } }`, same headers) finds nobody signed in (#274). With a live administrator it is a plain `Error` naming the missing permission, and a failed probe is a plain, transient `Error`, so a missing permission no longer signs the till out into a sign-in loop.
- Updated dependencies [4de75c2]
- Updated dependencies [894b6ae]
- Updated dependencies [04905ef]
- Updated dependencies [faa7cda]
- Updated dependencies [9f34416]
- Updated dependencies [fb57e1d]
- Updated dependencies [898e98b]
- Updated dependencies [75c5dce]
- Updated dependencies [ba63f04]
- Updated dependencies [0d04d13]
- Updated dependencies [78d324e]
- Updated dependencies [7fee0c1]
- Updated dependencies [24b74fd]
- Updated dependencies [eb5a032]
- Updated dependencies [54ee98a]
- Updated dependencies [27d736e]
- Updated dependencies [e59ebec]
- Updated dependencies [2ecaa36]
- Updated dependencies [901fa66]
- Updated dependencies [bf2d805]
- Updated dependencies [ca0beac]
- Updated dependencies [af623c9]
- Updated dependencies [ef2f64e]
- Updated dependencies [5c90aed]
- Updated dependencies [668f71f]
- Updated dependencies [457162d]
- Updated dependencies [222543b]
- Updated dependencies [8141c1c]
- Updated dependencies [ce4f796]
- Updated dependencies [6673faf]
- Updated dependencies [c48e1dd]
- Updated dependencies [1f4d0ab]
- Updated dependencies [5ed6281]
- Updated dependencies [5a204a9]
- Updated dependencies [7d1bc98]
- Updated dependencies [3cf5452]
- Updated dependencies [8cf3ea4]
- Updated dependencies [e15f389]
- Updated dependencies [ddd9e85]
  - @tallyui/core@3.0.0

## 3.0.0-next.2

### Patch Changes

- [#349](https://github.com/TallyUI/tallyui/pull/349) [`3cf5452`](https://github.com/TallyUI/tallyui/commit/3cf5452ba0f6a2f25e88c230201d0e0e68e2e5b5) Thanks [@kilbot](https://github.com/kilbot)! - Follow-ups to the 401/403 split (#345):

  - **Vendure:** a signed-in user missing a permission (confirmed by the session probe) is now `ConnectorUnauthorizedError` with `status: 403`, the `forbidden` notice, instead of a plain transient error.
  - **WooCommerce:** a 403 from the JWT-auth plugin (`jwt_auth_*`) reaches the till only with a valid token on WCPOS 1.10.0–1.10.7 (wcpos/woocommerce-pos#1863). It is now `WooPluginUpdateRequiredError` (`unsupported_store`, WCPOS 1.10.8): the store owner updates WCPOS, and the till is never sent into a sign-in loop.
  - **`ConnectorUnauthorizedError`:** only a 403 is `forbidden`. A caller that omits `status` gets `unauthorized`, as before 3.0.
  - **Docs:** the customer picker's `onError`, the replication guide's error classes, and the connector comments now say that only a 401 means sign in again.

- Updated dependencies [[`c48e1dd`](https://github.com/TallyUI/tallyui/commit/c48e1dd808622191fb97104ecd58cc8cde7dde0d), [`3cf5452`](https://github.com/TallyUI/tallyui/commit/3cf5452ba0f6a2f25e88c230201d0e0e68e2e5b5)]:
  - @tallyui/core@3.0.0-next.2

## 3.0.0-next.1

### Minor Changes

- [#334](https://github.com/TallyUI/tallyui/pull/334) [`e15f389`](https://github.com/TallyUI/tallyui/commit/e15f389e077a535b06a65e00c3989e7a652d7990) Thanks [@kilbot](https://github.com/kilbot)! - The Vendure connector supplies its tax rate names, so a `per_rate_group_items` store groups a sale's tax the way Vendure does (#324). Apps no longer fetch the names themselves.

  - **`StoreSettings.taxRateCodes`** (core, optional): the backend's tax rate name per tax class, keyed like `taxRatesPpm`, including `default`.
  - **`vendureStoreSettings`** reads each rate's `name` in the tax-rate query it already runs, so no extra request is made. Only the rates `taxRatesPpm` uses count, and `default` follows the same default-category rule. `taxRateCodes` is left out when no names come back.
  - **`taxProviderProps(settings)`** passes `taxRateCodes` to `<TaxProvider>` as `rateCodes`.

### Patch Changes

- [#341](https://github.com/TallyUI/tallyui/pull/341) [`eb5a032`](https://github.com/TallyUI/tallyui/commit/eb5a0322fe11b55e9158fb3374be14a12ac6b78b) Thanks [@kilbot](https://github.com/kilbot)! - A `/tally/v1/info` answer that says nothing about the store no longer means the default tax rounding (a follow-up to #339).

  - **Unknown:** a 2xx that is not JSON, and a `taxRounding` value that is present but malformed, now read as "unknown" (`undefined`), like a network failure or a 5xx. The till's store settings wait and retry instead of selling on a guessed rounding.
  - **Unchanged:** a 404 still means an older plugin (`orderCreate: 1`, the default rounding), and so does a well-formed body with no `taxRounding` key.
  - **Type change:** `parseInfoCapabilities` now returns `ServerCapabilities | undefined`. It is `undefined` when the body carries a malformed `taxRounding`.

- [#342](https://github.com/TallyUI/tallyui/pull/342) [`8cf3ea4`](https://github.com/TallyUI/tallyui/commit/8cf3ea4a442a67ff0b229a6498503fd8b65a2ae5) Thanks [@kilbot](https://github.com/kilbot)! - A till tells "sign in again" apart from "signed in, but not allowed" (found by the Medusa POS app's adoption).

  - **`ConnectorUnauthorizedError.status`** is now required, typed `401 | 403`, and set by meaning at every connector.
    - `401`: the credentials are not accepted, so sign in again. `code: 'unauthorized'`, fixed by the till.
    - `403`: the till is signed in but not allowed. `code: 'forbidden'`, fixed by the store.
    - Vendure answers a signed-out session with 403 too. Its connector checks who is signed in first, so a confirmed sign-out is always `401`.
  - **A 403 on the pull** gives the `forbidden` notice, never a sign-out. The pull retries on the store schedule and clears by itself once the store owner grants the permission. SyncStatus shows "Products aren't updating: your account isn't allowed to do this on this store." with "You can keep selling. Ask the store owner."
  - **The customer picker** shows "Your account isn't allowed to do this on this store. Ask the store owner." for a 403, instead of asking the cashier to sign in again.

- Updated dependencies [[`7fee0c1`](https://github.com/TallyUI/tallyui/commit/7fee0c19d57eb45130549101e5dd32cf593fdeea), [`eb5a032`](https://github.com/TallyUI/tallyui/commit/eb5a0322fe11b55e9158fb3374be14a12ac6b78b), [`8cf3ea4`](https://github.com/TallyUI/tallyui/commit/8cf3ea4a442a67ff0b229a6498503fd8b65a2ae5), [`e15f389`](https://github.com/TallyUI/tallyui/commit/e15f389e077a535b06a65e00c3989e7a652d7990), [`ddd9e85`](https://github.com/TallyUI/tallyui/commit/ddd9e85008f43e780cc0ee3754463eb7aa819a2a)]:
  - @tallyui/core@3.0.0-next.1

## 3.0.0-next.0

### Minor Changes

- [#196](https://github.com/TallyUI/tallyui/pull/196) [`faa7cda`](https://github.com/TallyUI/tallyui/commit/faa7cda925c6ca52e47357bd09d920813051c62b) Thanks [@kilbot](https://github.com/kilbot)! - Expose ConnectorUnauthorizedError for expired or rejected stored credentials in Vendure and Medusa requests.

- [#315](https://github.com/TallyUI/tallyui/pull/315) [`457162d`](https://github.com/TallyUI/tallyui/commit/457162d04dcd3c6f588cdb6ab90efea36081f4df) Thanks [@kilbot](https://github.com/kilbot)! - **One reconcile feed per store session** (#307, a release gate). The WooCommerce and Medusa reconcile feeds were module-level singletons, so after a store switch in one runtime, store A's queued tombstones and refetches could reach store B's database.

  - **New factories.** `createWooCommerceConnector()`, `createMedusaConnector()` and `createMedusaAdminUserConnector()` each build their own feed; `createVendureConnector(options)` already did. **Build a connector per store session**, anew on each sign-in or store change.
  - **Deprecated exports.** `woocommerceConnector`, `medusaConnector`, `medusaAdminUserConnector` and `vendureConnector` are deprecated: one instance for the whole app can leak queued reconcile work across stores. **They are removed in 4.0.**
  - **A development warning.** `startReplication` warns once when the same adapter object replicates into two collections at once.
  - **Refetch budget by requests.** `refetchBatchSize` on the reconcile adapters makes a page that enqueues `n` refetches take `ceil(n / refetchBatchSize)` request-budget slots (WooCommerce 100, Medusa 100, Vendure 1,000).
  - **WooCommerce 426 errors.** A foreign (non-WCPOS) 426 keeps the store's `code` beside its message, and the message is capped at 200 characters.

- [#259](https://github.com/TallyUI/tallyui/pull/259) [`ce4f796`](https://github.com/TallyUI/tallyui/commit/ce4f796aff7c739cb555b61f9a167cc803d8b5c2) Thanks [@kilbot](https://github.com/kilbot)! - Replication pull errors are handled according to who can fix them, instead of every error being retried every 5 s forever. A till repeating a rejected token is the traffic a store's security plugin blocks.

  - `@tallyui/core`:
    - An error class declares `fixedBy: 'till' | 'store'` with a string `code`; `errorKind(error)` returns `'till'`, `'store'` or `'transient'`.
    - `SyncNotice` (`{ code, since, fixedBy, software?, minVersion?, fix? }`) describes a stopped pull.
    - `ConnectorUnauthorizedError` is fixed by the till.
  - `@tallyui/database` `startReplication` handles the three kinds and returns RxDB's state plus `notice$` and `resume()`:
    - **till:** one request, one notice, then the pull stays stopped until the app calls `resume()`, after sign-in. The pull stays stopped even when RxDB restarts the loop on page visibility.
    - **store:** one notice, then one attempt every 5 minutes (or the error's `retryAfterMs`, up to 1 hour). The notice clears itself on the first success, so a till recovers within 5 minutes of the owner's fix.
    - **transient:** a doubling delay from `retryTime` to 5 minutes. It waits at least a valid `retryAfterMs` (a finite number of zero or more), capped at 1 hour.
  - `@tallyui/components`: `SyncStatus` takes an optional `pullNotice` and tells the cashier in plain words that they can keep selling and who needs to act. It never shows a code, a backend name or a version the notice doesn't carry.
  - `@tallyui/connector-woocommerce`:
    - `WooDateFilterError` is fixed by the store, and carries `software` and `minVersion`.
    - `WooMissingUuidError` gains `code: 'missing_plugin'` and is fixed by the store.
  - `@tallyui/connector-vendure`: a new `VendureTimezoneConfigError` (`store_misconfigured`, with a plain `fix`) replaces the plain error when the `updatedAt` probe shows a server that isn't in UTC.

- [#322](https://github.com/TallyUI/tallyui/pull/322) [`7d1bc98`](https://github.com/TallyUI/tallyui/commit/7d1bc98b842258d67f6d5d380bc925e16e649ca2) Thanks [@kilbot](https://github.com/kilbot)! - Read the store's capabilities and `taxRounding` from the Vendure plugin's `/tally/v1/info` (#287): `vendureSignIn` returns `capabilities`, and the connector gains `capabilities(context)` for a restored session or an API key.

### Patch Changes

- [#292](https://github.com/TallyUI/tallyui/pull/292) [`e59ebec`](https://github.com/TallyUI/tallyui/commit/e59ebecfc580bc5bca706c8e37fc825281a88cef) Thanks [@kilbot](https://github.com/kilbot)! - Each line is taxed at its product's tax class, not the store's default (#288). `ProductTraits` gains an optional `getTaxClass(doc, variantId?)`, the backend's tax class id, a key of `StoreSettings.taxRatesPpm`. `addProduct` and `addEntryToCart` pass it to `addLine` through the new `AddLineInput.taxClass`, which the tax context resolves; a connector without the accessor is unchanged (the default rate). `TaxProvider` taxes a class with no rate at the default rate and warns once per class through the new `taxLogger`. connector-vendure replicates each variant's `taxCategory { id }` and implements the accessor, and its store settings give every tax category with no enabled rate in the default zone an explicit 0 rate, as Vendure charges; its product schema goes to version 2, so the products collection is dropped and downloaded again on the first sync after the upgrade.

- [#186](https://github.com/TallyUI/tallyui/pull/186) [`d225c58`](https://github.com/TallyUI/tallyui/commit/d225c5819954f7c3e91e0c9180cb634530304061) Thanks [@kilbot](https://github.com/kilbot)! - Internal `@tallyui/*` peer dependencies are published as a caret range (for example `^2.1.0`) instead of an exact version. The packages still release together at one version.

- [#223](https://github.com/TallyUI/tallyui/pull/223) [`6673faf`](https://github.com/TallyUI/tallyui/commit/6673fafcc682e825c94cfc66932da07cabd24e35) Thanks [@kilbot](https://github.com/kilbot)! - RxDB 17.5.0.

  - **`@tallyui/storage-sqlite`:**
    - Its `rxdb-premium` peer is now `17.5.0`. Apps install `rxdb-premium@17.5.0` together with `rxdb@17.5.0`.
    - Its storages set RxDB 17's premium flag at import and when called, so the 13-collection cap never applies.
  - **`@tallyui/pos`:**
    - Its `rxdb` peer is now `~17.5.0`.
    - Opening `pos_orders` rejects with `PosOrderOpenClosedError` when the database closes during a migration: RxDB 17.5.0 cancels the migration on close. The open first waits for any write already in flight, so none reaches a closed store.
    - An open that needs no migration resolves only once RxDB allows writes, so a sale saved straight after it is never refused with COL25.
  - **`@tallyui/database`:**
    - `createTallyDatabase` returns an RxDB 17 database.
    - In development it adds RxDB's dev-mode plugin when a database is created, not at import.
  - **Stored data:** a till's SQLite data written by RxDB 16.21.1 opens unchanged under 17.5.0, and migrates its schema versions.

  **Upgrade notes**

  - **Storage is one-way.** Once a till has opened this version, `pos_orders` is at schema version 4, and an older build
    (such as `@tallyui/pos` 2.0.0 on RxDB 16.21.1) opens it without an error but shows no orders, so it sends none of the
    pending ones until the till is upgraded again. Nothing is deleted: the next upgrade recovers every order, including a
    sale rung during the rollback. Never roll an app back across this version, and never re-ring sales it hides: a
    re-rung sale is a second sale, and the upgrade sends both. See ADR-069 in `docs/DECISIONS.md`.
  - Web apps ship the 17.5.0 storage worker with the 17.5.0 main thread. A cached 16.x worker with a 17.5.0 main
    thread is untested and unsupported.
  - Apps pin `rxdb` and `rxdb-premium` to exactly `17.5.0`.
  - RxDB 17 defaults a replication's `toggleOnDocumentVisible` to true (16.21.1: false). It then resyncs when the tab
    becomes visible, and no longer simulates activity to keep a hidden tab awake, so a browser may throttle a hidden
    tab's pull. RxDB pauses a hidden tab's replication only when that tab isn't the leader; a single-instance database
    is always the leader (read in 17.5.0's `plugins/replication` source, not tested).

- [#203](https://github.com/TallyUI/tallyui/pull/203) [`9885075`](https://github.com/TallyUI/tallyui/commit/98850759e9531a13b004a6be7be1115392f46a1d) Thanks [@kilbot](https://github.com/kilbot)! - Match variant barcodes and SKUs in product search, and skip disabled Vendure variants when reading the product barcode.

- [#279](https://github.com/TallyUI/tallyui/pull/279) [`9cd4024`](https://github.com/TallyUI/tallyui/commit/9cd4024d27e30261cac3c7a58be342c712f0bc7a) Thanks [@kilbot](https://github.com/kilbot)! - A GraphQL `FORBIDDEN` answer throws `ConnectorUnauthorizedError` only when a probe (`{ activeAdministrator { id } }`, same headers) finds nobody signed in (#274). With a live administrator it is a plain `Error` naming the missing permission, and a failed probe is a plain, transient `Error`, so a missing permission no longer signs the till out into a sign-in loop.

- Updated dependencies [[`4de75c2`](https://github.com/TallyUI/tallyui/commit/4de75c2e844d53fdbccd40c4ad4d4004a0641f57), [`894b6ae`](https://github.com/TallyUI/tallyui/commit/894b6aec27fcc157e65e68fee1f8134ef201712f), [`04905ef`](https://github.com/TallyUI/tallyui/commit/04905efd0c23a77159ce0682ed34df4567896bf0), [`faa7cda`](https://github.com/TallyUI/tallyui/commit/faa7cda925c6ca52e47357bd09d920813051c62b), [`9f34416`](https://github.com/TallyUI/tallyui/commit/9f34416619db35733ef85d98b225be5c046d12d5), [`fb57e1d`](https://github.com/TallyUI/tallyui/commit/fb57e1d8d97c3e03603a3bcc49470ce73bdb3b6d), [`898e98b`](https://github.com/TallyUI/tallyui/commit/898e98ba31387bbece8b79c5c0cc50d27f8cd3af), [`75c5dce`](https://github.com/TallyUI/tallyui/commit/75c5dced41a1c99da03614304fc87adad4bc684c), [`ba63f04`](https://github.com/TallyUI/tallyui/commit/ba63f04ef725774ec762a34a619534abb3bf2339), [`0d04d13`](https://github.com/TallyUI/tallyui/commit/0d04d13eff8a3bf7aed7cf747464e145a74dea35), [`78d324e`](https://github.com/TallyUI/tallyui/commit/78d324edabe07b30953c7c0c4c1947455c544bb4), [`24b74fd`](https://github.com/TallyUI/tallyui/commit/24b74fdfe39198c124cac707c31106affd7cc93b), [`54ee98a`](https://github.com/TallyUI/tallyui/commit/54ee98a583d5543538fb0641aa322a87e5f8cfaf), [`27d736e`](https://github.com/TallyUI/tallyui/commit/27d736e4ad8cbba835de31fa8492af28d59deea1), [`e59ebec`](https://github.com/TallyUI/tallyui/commit/e59ebecfc580bc5bca706c8e37fc825281a88cef), [`2ecaa36`](https://github.com/TallyUI/tallyui/commit/2ecaa3661eae0ad8ec5d0ce3a344dc24262f387b), [`901fa66`](https://github.com/TallyUI/tallyui/commit/901fa666f4ab345bf07b2d6b38c6e5dc58596f39), [`bf2d805`](https://github.com/TallyUI/tallyui/commit/bf2d805334c83d4f20f408e185add336331de38e), [`ca0beac`](https://github.com/TallyUI/tallyui/commit/ca0beacdafb14f3b5cae7c7593de23ed82b0d2d5), [`af623c9`](https://github.com/TallyUI/tallyui/commit/af623c91f4c4469e9da9740fcea470ec33f6bc5f), [`ef2f64e`](https://github.com/TallyUI/tallyui/commit/ef2f64ec52c1f3048c603de92acab7685bed8fe8), [`5c90aed`](https://github.com/TallyUI/tallyui/commit/5c90aed083d8245e12a645aafa9c9e6a3e7bbc61), [`668f71f`](https://github.com/TallyUI/tallyui/commit/668f71f6cf06af4a41fe686e98546f25e2e191ee), [`457162d`](https://github.com/TallyUI/tallyui/commit/457162d04dcd3c6f588cdb6ab90efea36081f4df), [`222543b`](https://github.com/TallyUI/tallyui/commit/222543b8c9130d2c79a294603195940143bd611c), [`8141c1c`](https://github.com/TallyUI/tallyui/commit/8141c1cb1591a8b8299ffc00fe4f9a77a7cd8289), [`ce4f796`](https://github.com/TallyUI/tallyui/commit/ce4f796aff7c739cb555b61f9a167cc803d8b5c2), [`6673faf`](https://github.com/TallyUI/tallyui/commit/6673fafcc682e825c94cfc66932da07cabd24e35), [`1f4d0ab`](https://github.com/TallyUI/tallyui/commit/1f4d0ab8006f41586740195831aaa0c9adc17f15), [`5ed6281`](https://github.com/TallyUI/tallyui/commit/5ed62816fe28a3ef3b001600b9d6a08de22d4a7e), [`5a204a9`](https://github.com/TallyUI/tallyui/commit/5a204a949e33f53d6087845d59e4bab1fe4a1474), [`7d1bc98`](https://github.com/TallyUI/tallyui/commit/7d1bc98b842258d67f6d5d380bc925e16e649ca2)]:
  - @tallyui/core@3.0.0-next.0

## 2.0.0

### Major Changes

- [#15](https://github.com/TallyUI/tallyui/pull/15) [`807d8da`](https://github.com/TallyUI/tallyui/commit/807d8dafc973fa7d48ca564da0a5d41935b66f8f) Thanks [@kilbot](https://github.com/kilbot)! - Product replication adapters are now pull-only. The `push` handler is removed from `medusaProductReplication`, `wooProductReplication`, `vendureProductReplication` and `shopifyProductReplication`. Catalogue data is server-owned, so the POS never writes products. The old push handlers also turned every HTTP or network error into a fake conflict, which made RxDB silently revert local edits.

  This removes a public member. Nothing in TallyUI called it, but code that called `adapter.push` directly must stop doing so.

### Minor Changes

- [#54](https://github.com/TallyUI/tallyui/pull/54) [`50317c8`](https://github.com/TallyUI/tallyui/commit/50317c8520ebc04f2f6cdd47b9b9c6a0ed3efdd6) Thanks [@kilbot](https://github.com/kilbot)! - Connectors can sign a user in: `ConnectorAuth` gains an optional `signIn(baseUrl, { email, password }, init?)` that resolves to a `SignInResult` (`token`, optional ISO 8601 `expiresAt`) and rejects with a `SignInError` whose `code` is `invalid_credentials`, `unsupported` or `failed`. The app stores the token and passes it back to `getHeaders` as `token`.

  Vendure's auth gains a sign-in flow: it runs the Admin API `login` mutation and takes the token from the `vendure-auth-token` header (the server's `tokenMethod` must include `'bearer'`). Its fields are now `url`, `email`, `password` and an optional `channel_token`. `getHeaders` sends `credentials.api_key` as `vendure-api-key`, otherwise `credentials.token` as a Bearer token, plus `vendure-token` when `channel_token` is set. The old `auth_token` credential is still accepted as a deprecated alias for `token`.

  Medusa's `medusaAdminUserAuth` signs in through `POST /auth/user/emailpass` and reads `expiresAt` from the JWT's `exp`. `medusaSecretKeyAuth` has no sign-in.

- [#45](https://github.com/TallyUI/tallyui/pull/45) [`14620d9`](https://github.com/TallyUI/tallyui/commit/14620d9ee5853f61ad5b638acd57f0236e6bcb8f) Thanks [@kilbot](https://github.com/kilbot)! - Fix Vendure product pagination with fixed timestamp windows and ID ordering. Add an opt-in barcode field and stock-location configuration, use available stock from stockLevels, and support the Admin API in the mock.

  Complete pull passes using totalItems, restart empty mid-pass pages, and use a pass-start high-water mark with idle detection to preserve updates in RxDB replication. Include GraphQL error messages on failed HTTP responses. Existing users must set barcodeField to read barcodes: getBarcode now returns undefined unless barcodeField is configured.

  Guard each pull pass against skewed Vendure updatedAt filters and add updatedAtSkewMs to widen lower bounds when the server cannot run with TZ=UTC.

- [#58](https://github.com/TallyUI/tallyui/pull/58) [`3e09957`](https://github.com/TallyUI/tallyui/commit/3e099573c771f130ffb6a5a3736527e908899257) Thanks [@kilbot](https://github.com/kilbot)! - Add `combinePullAdapters` to `@tallyui/core`: it combines several pull adapters into the one adapter a collection replicates with, calling them one after another with a checkpoint per sub-adapter. Two replications on one collection can skip each other's pulled versions, so run one per collection.

  Vendure's `replication.products` now includes a variant feed that re-delivers parent products whose variants changed. Vendure does not bump `Product.updatedAt` on a variant price or stock edit, so the product feed alone misses those changes. An existing install's product-feed checkpoint carries over; the variant feed runs one full pass on first sync.

- [#50](https://github.com/TallyUI/tallyui/pull/50) [`2424107`](https://github.com/TallyUI/tallyui/commit/2424107478e6770f59580e870a71511b2e11bd13) Thanks [@kilbot](https://github.com/kilbot)! - Add variant summaries for barcode scanning and variant pickers. Add a pricesIncludeTax option, defaulting to false, so product and variant prices use net amounts by default and gross amounts for tax-inclusive channels.

- [#61](https://github.com/TallyUI/tallyui/pull/61) [`540044c`](https://github.com/TallyUI/tallyui/commit/540044c6768f54bd1c33cc6ff0d4ccc2094244a8) Thanks [@kilbot](https://github.com/kilbot)! - Add the id reconcile (ADR-060): a periodic pass that reads every live product id and its live variant ids, so a deleted product or a deleted variant (whose parent's `updatedAt` does not change) reaches the local copy. `@tallyui/core` adds the `IdReconcileAdapter` contract and `createReconcileFeed`, which turns queued corrections into a pull-only adapter meant as the last key of `combinePullAdapters`. `@tallyui/database` adds the `startIdReconcile` runner. `@tallyui/connector-vendure` implements the Vendure side and wires it into `replication.products` and `reconcile.ids`. Nothing is written locally into the replicated collection; corrections arrive only through the collection's own pull.

- [#11](https://github.com/TallyUI/tallyui/pull/11) [`f90e59d`](https://github.com/TallyUI/tallyui/commit/f90e59d6ecf29dd23e16028c5e7f0d5ed1841f99) Thanks [@kilbot](https://github.com/kilbot)! - Add backend-neutral price and stock traits. `ProductTraits` gains `getPrices` (a price list of integer minor-unit `Money` entries, `base` or `sale`, per currency) and `getStock` (`in_stock | out_of_stock | backorder | unknown` plus an optional quantity). Core adds `resolvePrice`, `moneyFromMajor`, `moneyToMajor` and `minorUnitDigits`. Every connector maps its own shape into them; WooCommerce's `instock`/`outofstock`/`onbackorder` strings now stay inside the WooCommerce connector. The string-price and WooCommerce-style stock accessors remain and are deprecated.

- [#11](https://github.com/TallyUI/tallyui/pull/11) [`bc0a224`](https://github.com/TallyUI/tallyui/commit/bc0a224dac666df2e62b0e1b38eaf0e15a7ad0f4) Thanks [@kilbot](https://github.com/kilbot)! - Add `isSellable` and `getVariantCount` product traits to core and all four connectors.

- [#57](https://github.com/TallyUI/tallyui/pull/57) [`55ae68f`](https://github.com/TallyUI/tallyui/commit/55ae68fdc986aa655c09091eea93981904653ad9) Thanks [@kilbot](https://github.com/kilbot)! - `SignInErrorCode` splits the old `failed` in two: `failed` now means no response arrived (a network error), and the new `server_error` means a response arrived but was unusable (a bad status, a malformed body, or a missing token). `SignInError` gains an optional `status` from a third constructor argument. Callers that switch on `code` should handle `server_error`.

  Medusa's sign-in now treats `mfa_required: true` and `verification_required: true` the same as a `location` body: `unsupported`, and no token is ever returned from a body like that. A malformed response body, any other non-OK status and a missing or non-string token are now `server_error` with the HTTP status.

  Vendure's sign-in now treats `NATIVE_AUTH_STRATEGY_ERROR` as `unsupported`, since native email/password auth is disabled on the server. A malformed response body, a non-OK status, GraphQL errors, a missing `data.login` and any other `ErrorResult` are now `server_error` with the HTTP status.

- [#64](https://github.com/TallyUI/tallyui/pull/64) [`402ec36`](https://github.com/TallyUI/tallyui/commit/402ec3608a1cbbdf75c3abd007105753cc54b2f9) Thanks [@kilbot](https://github.com/kilbot)! - Both connectors now store a product's variants sorted by id, since neither Medusa nor Vendure guarantees variant order across requests: `@tallyui/core` adds `compareIds`, and the Medusa and Vendure product projections (`toDocument`, `toProductDocument`) sort `variants` with it before the document is stored. Traits that read `variants[0]` (`getPrices`, `getSku`, `getPrice`, `getStockQuantity`, `getBarcode` and others) now see a stable variant across runs.

  Already-stored documents take the new order the next time they are delivered. Vendure's variant feed re-delivers every product on its first pass anyway, so it heals immediately.

- [#53](https://github.com/TallyUI/tallyui/pull/53) [`e3b8686`](https://github.com/TallyUI/tallyui/commit/e3b86868f5db11fbdba5302b40a6bbd9ce0f91f6) Thanks [@kilbot](https://github.com/kilbot)! - Add a stock reconcile pass (ADR-060). `@tallyui/core` adds the `StockReconcileAdapter` contract (`fetchPages` and a pure `overlay`) and an optional `reconcile.stock` on `TallyConnector`. `@tallyui/database` adds the local-only `stock_levels` collection (`STOCK_LEVELS_COLLECTION`, `stockLevelsSchema`), which `createTallyDatabase` creates for connectors with `reconcile.stock`, and `startStockReconcile`, which re-reads stock every 5 minutes (and on demand through `reconcileStock()`) into that collection: it writes only changed rows, removes keys the backend no longer returns, writes nothing after a failed, truncated or stopped read, and never writes the replicated products. `@tallyui/pos` adds `stockOverlay$`, `withStockOverlay` and `getProductStock`, which read stock from the overlay where it has an entry and from the replicated product otherwise. The Vendure connector reconciles variant `stockLevels`, and the Medusa connector reconciles inventory item location levels, so stock changes that bump no product timestamp reach the POS.

- [#87](https://github.com/TallyUI/tallyui/pull/87) [`ac2a24a`](https://github.com/TallyUI/tallyui/commit/ac2a24a147d1a759e7c5e28e73d0be90caa5e29b) Thanks [@kilbot](https://github.com/kilbot)! - `TallyConnector` gains an optional `storeSettings(context, choice?)` (TV4): one read-only call for the store's currency, `pricesIncludeTax`, `taxRatesPpm` and an opaque connector-specific `pricingContext`, so the app can feed the connector's own tax-inclusivity option and the POS `TaxProvider` from a single source of truth instead of two hand-matched settings. Rejects with a `StoreSettingsError` (`choice_required` with `choices`, or `failed`).

  Vendure's `storeSettings` reads the active channel's currency and `pricesIncludeTax`, and the default tax zone's enabled, non-customer-group rates keyed by tax category id (rounded to integer ppm once, at the connector's edge). `default` is the `isDefault` category's rate, or, when none is flagged, the first category Vendure's own `taxCategories` lists — the same fallback Vendure uses for a variant created without a category — and is 0 when that category has no rate in the zone. `createVendureConnector`'s `pricesIncludeTax` option is unchanged; pass `settings.pricesIncludeTax` from `storeSettings` instead of hand-matching it to the POS.

- [#112](https://github.com/TallyUI/tallyui/pull/112) [`8a3f323`](https://github.com/TallyUI/tallyui/commit/8a3f3239553128f86e5ffd841566687a4dd72a35) Thanks [@kilbot](https://github.com/kilbot)! - Adds a nightly price reconcile pass (`reconcile.prices`), a fingerprint backstop for tax-rate changes: a zone's rate change for a category moves every affected variant's `priceWithTax` without bumping the variant's `updatedAt`, so neither the product feed nor the variant feed re-delivers it (ADR-060).

- [#110](https://github.com/TallyUI/tallyui/pull/110) [`b814bf3`](https://github.com/TallyUI/tallyui/commit/b814bf3c167d6b7dd8dfec9e6d89b47b34f87928) Thanks [@kilbot](https://github.com/kilbot)! - Fixes three Vendure stock gaps (backlog 28, from the #45 stock review): a variant with `trackInventory` `FALSE`, or `INHERIT` with the global setting off, is now always in stock; `outOfStockThreshold` (per variant, or the global one through `useGlobalOutOfStockThreshold`) is now subtracted from available stock, matching Vendure's own saleable rule; `getStockStatus` and `getStockQuantity` now aggregate every variant, as `getStock` already did, instead of reading variant 0 only.

  Adds `vendureGlobalStockSettings(context)` for the channel's stock defaults, and `createVendureConnector` options `globalTrackInventory` and `globalOutOfStockThreshold`.

  The Vendure product schema is now version 1, declaring `variants[].trackInventory`, `outOfStockThreshold`, `useGlobalOutOfStockThreshold` and `enabled`. **The first sync after upgrading resyncs the Vendure catalogue once**: a schema version bump drops the stored products and downloads them again (ADR-060 amendment 9). A collection created with `vendureProductSchema` outside `createTallyDatabase` must use `connectorCollection(vendureProductSchema)` from `@tallyui/database`.

### Patch Changes

- [#97](https://github.com/TallyUI/tallyui/pull/97) [`f8b0dac`](https://github.com/TallyUI/tallyui/commit/f8b0dacda6140d9c1e1d8445fd6ebd01e7577005) Thanks [@kilbot](https://github.com/kilbot)! - A fresh install downloads the catalogue once. A pull adapter can now declare `pull.seedCheckpoint`; on a fresh install (no stored checkpoint) `combinePullAdapters` reads every seed before any feed runs and starts that feed from it. The Medusa and Vendure variant feeds seed their cursor at the newest variant's `updated_at`, so their first pass no longer re-delivers every product the product feed has just delivered, and a variant edit made during the product feed's first pass still arrives. An install upgrading from a stored checkpoint is never seeded and keeps the variant feed's full healing pass.

- [#88](https://github.com/TallyUI/tallyui/pull/88) [`5053527`](https://github.com/TallyUI/tallyui/commit/5053527066d9f9f49efff37ccf18ce2910518b89) Thanks [@kilbot](https://github.com/kilbot)! - no longer publishes test files

- [#11](https://github.com/TallyUI/tallyui/pull/11) [`b1b6e30`](https://github.com/TallyUI/tallyui/commit/b1b6e300b3c10fbe45559da7f48c9719f1965f9d) Thanks [@kilbot](https://github.com/kilbot)! - Report product-level stock across all variants, showing the total quantity only when every variant has tracked, known stock.
  Draw the search magnifier with an attached, rounded handle and a larger ring.

- [#113](https://github.com/TallyUI/tallyui/pull/113) [`5885373`](https://github.com/TallyUI/tallyui/commit/58853734233d57ae3ceae4d67f3a64bd08aa569f) Thanks [@kilbot](https://github.com/kilbot)! - A variant disabled in Vendure (`enabled: false`, replicated since #110) is no longer offered, priced or counted: `getVariants`, `getPrices`, `getPrice`, `getRegularPrice`, `getStock` and `getVariantCount` now consider live variants only, and `isSellable` also requires at least one when the product has variants at all. A product with none left is not sellable, so `addProduct` refuses it (#104).

- [#114](https://github.com/TallyUI/tallyui/pull/114) [`51d4818`](https://github.com/TallyUI/tallyui/commit/51d4818161349bdb0cf9145a1a00a4bac4d5b4c8) Thanks [@kilbot](https://github.com/kilbot)! - Vendure pull robustness (backlog 29, 30, 31). The high-water mark and both skew probes now select only `id updatedAt`, not the full product query. A mid-pass checkpoint in the shape saved before #45's pass-state fields (`skip` and `updatedAt` alone) is recognised and normalised into a clean restart of the pass from offset 0, instead of resuming at an offset that no longer lines up with this pull's fixed-window paging. The skew guard's probe re-reads the high-water mark once before throwing, so a product deleted between the mark read and the probe settles into a clean pass instead of an error RxDB then has to retry.

- Updated dependencies [[`53af670`](https://github.com/TallyUI/tallyui/commit/53af670cfbc598d5fed275a7ecc5927752716a4b), [`50317c8`](https://github.com/TallyUI/tallyui/commit/50317c8520ebc04f2f6cdd47b9b9c6a0ed3efdd6), [`3e09957`](https://github.com/TallyUI/tallyui/commit/3e099573c771f130ffb6a5a3736527e908899257), [`a219ae0`](https://github.com/TallyUI/tallyui/commit/a219ae03588234d6e1a685a9924b52e115dcb7d1), [`4df9be4`](https://github.com/TallyUI/tallyui/commit/4df9be400debddb67859482c17f9e68dadbf46d1), [`9649259`](https://github.com/TallyUI/tallyui/commit/96492599bdb93fa573f588ae84585dc027289da8), [`609ebd8`](https://github.com/TallyUI/tallyui/commit/609ebd82c27cabb9c6875f090736693e22331a09), [`f8b0dac`](https://github.com/TallyUI/tallyui/commit/f8b0dacda6140d9c1e1d8445fd6ebd01e7577005), [`a0b7981`](https://github.com/TallyUI/tallyui/commit/a0b7981ca645ea9f64ae17eccbdf13a9599f332e), [`540044c`](https://github.com/TallyUI/tallyui/commit/540044c6768f54bd1c33cc6ff0d4ccc2094244a8), [`945bb83`](https://github.com/TallyUI/tallyui/commit/945bb83ab34c64ec28a88980b59539b2fc679a17), [`f90e59d`](https://github.com/TallyUI/tallyui/commit/f90e59d6ecf29dd23e16028c5e7f0d5ed1841f99), [`2a05ecb`](https://github.com/TallyUI/tallyui/commit/2a05ecbe89ce4b1ba1d8537546fdc181e5f2d55a), [`e0062ce`](https://github.com/TallyUI/tallyui/commit/e0062cecd0510d3330218b555f556e19bc90e764), [`f1af98c`](https://github.com/TallyUI/tallyui/commit/f1af98ce0161ded267e873ead952e8d7deafe471), [`373e438`](https://github.com/TallyUI/tallyui/commit/373e438372d59d7a1664bb871fe0a4df21ef17be), [`b1b6e30`](https://github.com/TallyUI/tallyui/commit/b1b6e300b3c10fbe45559da7f48c9719f1965f9d), [`125c85a`](https://github.com/TallyUI/tallyui/commit/125c85a2c517df2e31f86f041afdc990360c9766), [`24b0563`](https://github.com/TallyUI/tallyui/commit/24b056353b5dbce1ecd21ac237a635195e66e588), [`bc0a224`](https://github.com/TallyUI/tallyui/commit/bc0a224dac666df2e62b0e1b38eaf0e15a7ad0f4), [`55ae68f`](https://github.com/TallyUI/tallyui/commit/55ae68fdc986aa655c09091eea93981904653ad9), [`402ec36`](https://github.com/TallyUI/tallyui/commit/402ec3608a1cbbdf75c3abd007105753cc54b2f9), [`350967d`](https://github.com/TallyUI/tallyui/commit/350967db9352b3e581522d63a62c5a7643fe7ac5), [`e3b8686`](https://github.com/TallyUI/tallyui/commit/e3b86868f5db11fbdba5302b40a6bbd9ce0f91f6), [`ac2a24a`](https://github.com/TallyUI/tallyui/commit/ac2a24a147d1a759e7c5e28e73d0be90caa5e29b), [`8df0569`](https://github.com/TallyUI/tallyui/commit/8df0569d849f6099ec260eeb06e5c230172e12b5)]:
  - @tallyui/core@2.0.0

## 1.0.0

### Minor Changes

- [#4](https://github.com/TallyUI/tallyui/pull/4) [`4389cb4`](https://github.com/TallyUI/tallyui/commit/4389cb408d81c7857ede11f735b0666d69323c90) Thanks [@kilbot](https://github.com/kilbot)! - Initial npm release with build tooling

### Patch Changes

- Updated dependencies [[`4389cb4`](https://github.com/TallyUI/tallyui/commit/4389cb408d81c7857ede11f735b0666d69323c90)]:
  - @tallyui/core@0.2.0
