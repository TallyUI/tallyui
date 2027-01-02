# @tallyui/core

## 6.65.0

### Minor Changes

- 09965e5: A store can be told which register session took a payment when its sale was finished in another one.

  New: the `paymentSession` store capability, and `createPaymentSessions`. Make one per store and pass it as `paymentSessions` to both the order outbox and the register outbox. A payment then names its session while the store does not have that session's closing report yet, and that report waits for the sale under the time limit it already has. Without the option, or at a store that does not declare the capability, everything is sent as before.

  On WooCommerce the connector sends the payment's own session. When the store already holds the payment under another session, because an answer was lost, the connector sends it once more as the store holds it. It does the same with the order itself when the store holds it with, or without, its session named.

  **When the first session's report has already gone:** the store counts the whole payment in the session that finished the sale, and the till counts it in the session that took it. The two reports add up to the same money. When the sale was finished with no session, that payment is in none of the store's reports.

- 95f99e6: One order that cannot be read no longer stops a whole refunds read. `getOrders` takes an optional `onUnreadable(id)`: an order the store sent but the connector cannot read is left out and its ID is given to the callback. Without it the call rejects, as before. `useStoreRefundsInRange` uses it: in a report with a scope the refund of such an order is in `unscoped`, and its order is named in the new `unreadableOrders`. Show both, because such a refund is not in the report's refund figure.

## 6.64.0

### Minor Changes

- e0262ce: A sale can hold a returned item next to the items sold: a line with a quantity of -1 or less at its normal price, which takes its price and tax off the total. This part is the sale, the storing and the sending of it (`setQuantity(lineId, -1)`).

  **The return is not tied to the sale the item came from.** The old order does not change, so the same item can still be refunded there, and the customer would get the money twice.

  It works only when the app asks for it (`useSale`'s `returnLines` option, off by default) and the store declares the new `returnLines` capability: WooCommerce from WCPOS 2.0.11. Otherwise no returned item can be made. A returned item and a coupon cannot be in one sale. A sale that totals less than zero takes no payment and cannot be completed, on every store and for any reason, an item with a negative price included: the till now says so before the payment, and the WooCommerce connector no longer sends such an order to be paid; one of exactly zero completes without a payment. A returned line has no discount, cannot be split by items, and an order that holds one cannot be opened again for editing.

  If the store stops taking returned items while such a sale holds a captured card payment, the sale can only be parked. That lasts until the store takes returned items again, and nothing is lost. While a card payment is still in motion, the parked copy opens only to settle that payment.

  Going back to an earlier version: a parked sale with a returned item is read there with that item at 0, so the till asks too much. Finish or empty such sales first.

## 6.63.0

### Minor Changes

- eaccdf2: The till checks the device's clock when a register is opened, because a wrong clock puts the wrong time on every sale and report.

  - A clock set before 2020, or more than 24 hours ahead of a Medusa or Vendure store, is refused: the cashier sets the date and time first. Those stores would refuse the opening and every sale.
  - A clock 10 minutes or more away from the store's time is asked about, and so is one more than a day behind the last use of the register when the store can't be reached. The cashier can open the register anyway. Who did that, and which times were shown, is kept with the session. A record of the register that is dated in the future is asked about once, not at every opening.
  - **For apps:** pass `readStoreClock` to `useRegisterSession`, from the connector's new `storeClock`. `OpenRegisterCard` shows the refusal and the question. An opening screen of your own must handle `RegisterClockRefusedError` and `RegisterClockQuestionError`, and answer the question with `acceptClock`.
  - The Medusa and Vendure plugins must send `storeTime` in `GET /tally/v1/info`. With an older plugin the till only compares with the register's last use.
  - The register sessions schema is now version 4. This is one-way: an app rolled back to an earlier version can't read the register sessions.

- 17f5162: A Medusa or Vendure store can now say in `/tally/v1/info` that it understands a payment taken while no register session was open (`paymentWithoutSession: 1`). At such a store the till leaves that payment out of the session's expected cash and tells the store so, at any order version. No store plugin declares it yet, so no figure changes. A server on `@tallyui/core` that does not declare it refuses such a sale, and the cashier is told why and what to do. Known limit (#3559): when a store declares it and later stops, a sale completed before that is refused until the store declares it again; a server that ignores the field takes the sale and expects more cash than the till. The contract is `docs/contract/payment-without-session.md`.
- fff3b14: The till can leave a payment that was taken while it knew no open register session out of the expected cash and the takings of the session that completes its sale. It does so only at a store that declares `paymentWithoutSession`, and no connector declares it yet, so expected cash and takings stay as they were. At such a store the sale stays in the sales total, and the closing report names the payment with "Not counted in this session; In the sales total", so takings plus those lines equal the sales total.

  WooCommerce does not declare it, because WCPOS 2.0.12 would then leave the payment out of its sales total and its running total too. Its expected cash stays too high by such a payment, and the closing report goes on naming it (#3554).

  New: the `paymentWithoutSession` store capability, `noSession` on an `order.create` payment, `in_sales` on a closure's `taken_outside_session` rows, `payBackSessionOf`, which names the session that must be open to hand a payment back, and `REOPEN_PAYMENT_NO_SESSION`, the sentence shown when a reopened sale with such a payment can't be paid back.

  The order database moves to schema version 38 and does not go back: an older build does not show orders stored by this one.

- c641214: The till can record a payment of a finished sale under another method, for example 12.00 rung up as cash that was paid by card. The store is asked first, and nothing moves on the till until it says yes; then the amount counts under the new method in expected cash and takings. The sales total, running total, tax and balance never move.

  It works for payments recorded by hand, on the register and in the open session that took them, on a sale without a refund, at a WooCommerce store whose WCPOS lists `tender_correction`.

  The closing report names the session's changed payment methods under "Payment methods changed", and those the store had not confirmed under "Payment changes not confirmed". The second list still counts under the old method. The closing sheet shows both; a printed report shows them when its template prints `tender_corrections` and `tender_corrections_unconfirmed`. A change confirmed after the close is on no report.

  New: the `tenderCorrection` connector call and store capability; `correctTender`, `checkTenderCorrection` and the `tenderCorrection` option of `useOrderOutbox`; `tenderCorrectionBlock`; `closureFigures().tenderCorrections` and `.tenderCorrectionsUnconfirmed`; the `paymentMethods` prop of `ClosureSheet`.

- d8ad043: A till can now list and search the people who may work at it, for example to fill the Cashier filter on the orders list. The new optional connector method is `searchCashiers(context, query, options?)`, and the WooCommerce connector has it. It lists a store's administrators, shop managers and cashiers by last name, a page at a time, with the store's count of all matches. A cashier's login can list them too, not only a manager's.

  Each person comes with an id, a name and, when the account has one, an email. Addresses and tax numbers are never passed on. Medusa, Vendure and Shopify do not have the method yet, so an app shows no cashier search there.

  New types: `StoreCashier` and `StoreCashierPage`.

## 6.62.0

### Minor Changes

- bfc957c: On a Vendure store that counts what is left to refund, the till uses the store's own count. An item refunded in the dashboard over two payments, or returned to stock there, no longer blocks the others, and after a cancelled item each item keeps its own part of the discount. Apps pass `refundItemsLeft: true` to `getVendureOrder` and price a discounted line with `vendureDiscountedLineTotal`.

### Patch Changes

- c5b0298: An order with an item the customer handed back in the same sale can now be refunded, never for more than what is left on the order. The handed-back item itself has nothing to refund. Before, the refund form crashed on such an order.
- 1e11988: A sale paid with several payments is accepted by a WCPOS 2.0 store. The connector refused it after the money was taken, and `multiplePayments` was false there; it is now true, so an app that hides split payment by it will show it. A store whose price decimals are fewer than its currency's (US dollars at 0, for example) rounds each payment, so `multiplePayments` stays false there and a split it cannot keep is refused before an order is made.

## 6.61.0

### Minor Changes

- a4fc6c2: `RefundForm` and `RefundModal` take `partQuantities`, to refund part of a unit such as 0.5 of a line of 2.5. Pass it only for a store that books part quantities in a refund. Without it, an order with a part quantity now shows a message instead of crashing the form. `QuantityKeypad` takes `allowDecimal` for up to six decimal places, and `@tallyui/core` exports `formatQuantity`.
- b78efb5: On WooCommerce, a refund that waits to be sent again is no longer sent when the order has had another refund in the meantime. It is marked as not sent, and the order is free for a new refund. A refund that is parked for a manager stays parked. `submitOrderRefund` has a new outcome for this, `refunded_since`, which an app must show: the refund may still be owed. The new `RefundNotSentNotice` shows it, and also tells the cashier when nothing was sent because the order could not be read.

### Patch Changes

- d49864e: A WooCommerce refund is refused when the store already gave back so much for an item that it would be refunded for more than it cost, apart from one minor unit for the net and one for each tax rate per earlier refund, which rounding can take. This holds for every app, also one that does not pass `partQuantities`. The message says how much is left for that item. With this limit in place an app may pass `partQuantities: true` to `wooRefundToStore`, but only while the store's `decimalQuantity` capability is 1, read afresh for each refund. The refund sums refuse a stored quantity above the safe integers.

## 6.60.0

### Minor Changes

- 48ab20a: Changing the customer of a stored WooCommerce order now also puts the new customer's tax IDs on it. Before, the order and its receipt kept the previous customer's. Give the picked customer its `taxIds` in the order edit form's `renderPicker`, next to the addresses, and they go to the store in the same change. The customer row shows the tax IDs the order holds, and says so when some of them are not the new customer's, for example one that another plugin wrote. An empty `taxIds` list, or a change to no customer, removes the previous customer's tax IDs; a picked customer without `taxIds` leaves them and the row says so. The WooCommerce connector leaves `taxIds` out of a customer who has none, so pass `customer.taxIds ?? []`. New in core: `OrderEditSnapshot.taxIds`, `taxIds` on a customer change, and `sameOrderEditTaxIds`.
- 7f2de85: Saving a customer's tax IDs on WooCommerce no longer deletes a VAT number that another plugin wrote over the till's own without a word. `getCustomer` and `updateCustomer` give a number that is stored but not in the store's list as `Customer.unlistedTaxIds`. An `updateCustomer` patch with `taxIds` is refused with the new `CustomerTaxIdsChangedError`, and nothing is saved, while such a number is stored and the patch does not name it in the new `seenTaxIds`. An app that edits a customer's tax IDs shows both lists and sends both back as `seenTaxIds`; the save is then also refused when any of them changed in between. A patch without `taxIds` is not checked and changes no tax ID. Not noticed: a number under a key that WCPOS itself does not read, or under a key with a leading underscore. A number written between the connector's read and its save is refused by the store with HTTP 409; one written inside the plugin's own save, between its revision check and its tax ID write, is still lost.
- 359477d: A customer search takes a sort: `searchCustomers` and `searchCustomersPage` have a new option `sort`, in the shape `CustomersList` reports from its column heads. The WooCommerce connector sorts by first name, last name, email and creation date, with or without a search text, and names those fields in the new `customerSorts`. A connector without `customerSorts` ignores the option, so show no sort there.
- 8fd276d: Products can be sorted by sales, creation date, last change and menu order. A catalogue's `sort.field` may now be `sales`, `created`, `modified` or `menuOrder`. They read four new optional product traits: `getSalesCount`, `getCreatedAt`, `getModifiedAt` and `getMenuOrder`. The WooCommerce connector has all four; with traits that lack one, the products keep the order they came in. `PRODUCT_SORT_FIELDS` still lists the six default columns only.
- a7fdd40: The refund sums (`refundableLines`, `priceRefund`, `refundTaxOf`) and the WooCommerce refund body (`wooRefundToStore`) can take a part quantity, such as 0.5 of a line of 2.5, when the app asks for it with `partQuantities: true`. Nothing changes for an app that does not. Do not pass it for WooCommerce yet: until the till limits each line by money (#3422), one line can be refunded for more than it cost.
- 20844ad: A connector can list the store's shipping methods with the new optional `shippingMethods(context)`, and the WooCommerce connector does. Pass the list to `Cart` or `ChargeForm` as `shippingMethods`, and the shipping form shows its Shipping Method select. The read is online only and rejects when the store cannot be read, so an app can keep the list it has.

## 6.59.0

### Minor Changes

- 1ab613f: The WooCommerce connector reads a customer's tax ids, so the sale and the till's receipt show them. The store still puts the customer's own tax ids on the order, with their label and verification, unless the cashier changes them on the sale; ids removed on a sale now stay off the order. A store that copies them says so with the new capability `customerTaxIdsCopied`. **This stores orders at schema version 36: after going back to an older version of the app, orders stored by this one are not shown until you upgrade again.** The orders list now also says it when a sale with a part quantity and a coupon known only by its code went without its tax ids, custom fields, edited SKUs or virtual and downloadable marks; orders from before this version can show that notice too, and it is true for them. An app that shows its own notice for `extrasNotSent` should also show the new `taxIdsRemoval`. An app that parks carts itself must keep the customer's `taxIds` and `taxIdSource`, or ids the cashier removed come back on the order. `setCustomer` needs the customer's `taxIds` as read; without them the sale shows none and the cashier cannot remove them.
- 9f3ed2f: A till that picks a register now continues the store's closure numbers and running totals instead of starting at 1. Registers from `listRegisters` can carry `counters`, and the WooCommerce connector fills them in. Pass the whole register to `bindRegister`: with only the id and name, nothing changes. For a register that is already picked, call the newly exported `adoptStoreCounters` at start-up and on reconnect. On WooCommerce, the till also takes the store's counters when a closing report comes back with another number or is refused for its number, so the next report has the right number. The first closing report after the update can therefore jump to a higher number, with higher running totals. A closing report without breakdowns no longer stops the renumbering of the others.
- d2c2822: A connector can say that its store cannot let another till take over an open register: `registerTakeOver: false` in its capabilities. The WooCommerce connector says so, because WCPOS refuses such an opening again. `useRegisterSession` then gives `conflict.canTakeOver` as false, `actions.takeOver()` refuses without writing anything, and the message for a register that is open elsewhere only offers another register. Hide your Take over button when `conflict.canTakeOver` is false. `RegisterSessionConflictError` takes an optional `canTakeOver` argument, true when left out.
- 3dd578a: On a WooCommerce site with WCPOS Pro stores, each register and closing report is now read against its own store, not the first one. Money in another currency is left out and never converted: the register or report says why in `currencyMismatch`, the closures screens show the reason and how many reports their sums leave out, and such a report cannot be recounted. A register whose store has another currency cannot be picked, and a till already bound to one is stopped at its next opening. When the currency cannot be told, the till opens and sells but does not use the store's totals. At a site with Pro stores the running totals no longer come with `listRegisters`. The new optional connector method `registerTotals` reads them and gives them only when all of the register's reports are in the till's currency. Pass the bound register's row to `useRegisterSession` as `storeRegister` and `registerTotals` as `readStoreTotals`, each row's `currencyMismatch` to `RegisterPicker`, and `onChooseRegister` to `OpenRegisterCard`. The two running totals in `RegisterInfo.counters` are now optional. A closing report whose running totals add up another currency too comes without them, and `StoreClosure.runningTotalsMismatch` says why: `other`, `unknown`, `missing_report` when a report number is not in the store's list, or `too_many` for a register with more than 1,000 reports. A site without Pro stores works as before, but for one more read before a recount is sent.
- 6edbc7c: A `Customer` can carry `username`, `role` and `modifiedAt`, and the WooCommerce connector fills them. Creating a WooCommerce customer now also saves the billing and shipping address and the tax ids; before, they were dropped without a message. **A sale right after a customer is created at the till can now have another total, because it is taxed by the saved address**, and that customer's next order gets the tax ids from the store, with their label and no verification, unless the cashier types ids on the sale.
- ad3b1d4: An order read from the store can carry `modifiedAt`, `completedAt` and `customerNote`, and the WooCommerce connector fills them. The WooCommerce connector now also sorts the order list: by date, last change, order number, status, customer, total and payment method, in both directions. Number sorts by the order's id and customer by the customer's id, not by a name or a custom order number.

## 6.58.0

### Minor Changes

- cc5ae99: The till can now learn what became of a card payment the store had not confirmed (#1810). It asks a store that advertises `payment.outcomes`, when `useOrderOutbox` is given `paymentOutcomes`; call `askPaymentOutcomes()` when the till comes back online. A payment that is decided after its session closed is listed on the register's next Z, under "Card payments decided after their session closed", with its own totals. The closed Z does not change, and the new Z's own sales, takings and tax do not include it. The orders list and the closure sheet show the latest answer, and a card payment to check that came from an earlier session now names that session.

  Register contract 8 sends the store which sales and card payments a closure left out (`leftOut`) and which earlier ones were decided since (`latePayments`). Orders move to schema version 35. That step is one-way: an older version of the app does not see orders stored by this one.

  A Z template of your own has to print `late_card_payments` to show the list on paper.

- 68ef256: A dated refund row with a negative amount and no kind is no longer counted, so apps that pass these rows directly must use their connector's mapper or send positive amounts. A row with `kind: 'correction'` and a zero or negative amount takes back a failed refund on the day the store records the correction. The correction needs an id of its own, and a store must send it only to apps on this version or later, because an older one counts it as a second refund.
- 27b0e88: The store settings carry the store's own time zone in `timezone`, so an app can print and report in the store's time instead of the device's. The WooCommerce connector fills it from the store, or from the WordPress site when the store has none, and leaves it out when neither gives a zone the device can use. The connector also exports `readWooSiteInfo`, which reads the WordPress, WooCommerce and WCPOS versions a store runs, for a "Copy debug info" text. `@tallyui/components` now exports `addressLines`, which lays out an address the way its country writes it.

## 6.57.0

### Minor Changes

- 2574a6b: The store can now tell which register session took each payment. Until now it put all of an order's money in the order's own session. With 6.00 taken in one session, the sale parked, and 4.00 taken in the next, the store was 6.00 short on the first closure and 6.00 over on the second, while both drawers were right.

  - `order.create` 17 carries an optional `payments[].sessionId`, only on a payment that was taken in another session than the order's.
  - Register contract 7 carries an optional `heldPayments` on the closure: the money it counted that is on no order the store holds. That is money on a parked sale or the live cart, on a discarded parked sale, and on a sale the store refused that has not been finished again.
  - Register contract 7 also carries an optional `refundIds`: the refunds the closure counted. A refund made in one session and paid out in a later one was counted by the till in the session that paid it, and by the store in the other. A store that claims contract 7 takes off the refunds the closure names.
  - `useRegisterSession` has the new action `closureApprovalInput(counted)`, which returns the variance and both lists together for an approval request. `closeSession` takes the approved lists back as `approvedRefundIds` and `approvedHeldPayments` and refuses the close when one has changed.
  - A cash or external payment has one id from the moment it is added. It keeps it when the sale is parked, finished, or reopened after the store refused it. This includes a reader payment that a driver in the app charges: its `collect` now gets a UUIDv7 as `legId`, 36 characters, where it got a shorter id before. Check that your provider takes a reference of that length.

  A store should claim `order.create` 17 and register 7 together. With only one of them, one of the two closures is still wrong. A store that claims neither gets the same commands as before, but it must accept a payment id it has seen on a refused order when the replacement order brings it.

  The till's order store moves to schema version 33. The migration changes nothing in a row, but it is one-way: an older app version doesn't see the orders stored after it.

- eec024a: A refund that waits for a manager is no longer dropped when it is sent again and the store refuses the resend. Until now, "Check again" pressed by a cashier without the refund right could end the till's record of a refund the provider had paid, and a second refund could then pay the customer twice.

  The till now ends such a refund only when the store says that it will never pay it, with the new optional `released: true` on a `rejected` command result. A first send that is refused ends as before. A resend that is refused without the mark keeps the refund, and `submitOrderRefund` answers `needs_admin`. A refund that had no answer yet then has the reason `resend_rejected`. One that was parked as `session_closed` gets the reason `resent` as soon as it is sent again, whatever the answer, so the notice no longer says "Not paid." about it.

  While one refund of an order has no final answer, `submitOrderRefund` refuses another refund of that order on every store. Before, only stores with `readRefund` had this.

  New: `releaseRefund` in `@tallyui/pos` and the `release` prop of `RefundNeedsAdminNotice` let a manager release such a refund by hand, with a typed reason and an audit record. The button only appears when the app passes a manager check.

  Apps and stores should do five things when they take this version: set `released: true` when a refund is given up for good, answer a resend from the parked command before any other check, pass the manager check, attach a log sink to `registerFactsLogger` that takes `warn` entries and throws when it can't keep one, and give the refund after a release a new `clientRefundId`. Without the manager check a refund the store never releases keeps holding its order on the till. Without the sink the release is recorded only on the refund itself.

## 6.56.0

## 6.55.0

## 6.54.0

## 6.53.0

### Minor Changes

- bf60e1a: If the store repeatedly asks for sign-in while recording payments on an order it already has, the till now prompts the cashier to sign in again. The sale stays pending and the till keeps trying to record the payments. A refused `pay` outcome can carry `signIn: true` when the store refused the login and not the order.

  A 403 on such a payment never counts as proof that the login works, whatever its code, so it never takes the sign-in prompt down. `pay` outcomes carry `forbidden: true` for it.

- ba71f65: The till can record a refund that went back only in part. Only the amount returned lowers the expected drawer balance. The rest appears as "Refunds owed" on the Z and in the live drawer view. No connector sends `owed` yet.

  With a transport that provides `readRefund`, a refund now stays pending when the returned and owed amounts in a send's answer add up to a different total than the till asked for.

- 2d0f44e: A connector must send `pageMethods` for every payment it refunds from the store's own payment page. For each refund key other than `cash` that the till cannot match exactly to a local page payment, it uses this field to put card refunds on the gateway's own Z line and cash refunds against drawer cash. Without the field, the till matches payments as before.

  The Z report also corrects the tax of a refund that is part page payment and part the store's own payment, whether or not the store sends the field: it counts only the tax on the part the till counts, where it counted the whole refund's tax.

- c27116b: Call `refreshStock(productIds)` on the stock runner to check selected products without reading the whole catalogue. Medusa implements the new optional `fetchForProducts` adapter method. If reads overlap, each row keeps the result of the read that started later.

### Patch Changes

- 42fa05f: Reprinted receipts now show your store’s name for cash on delivery while the till still counts the payment as cash.
- 3755539: Filter Medusa order history to orders with no customer by passing `customerId: 'guest'` to `listOrders`. This requires MedusaPOS plugin contract 34 or later.
- 047b72b: A refund answer with `owed: undefined`, or an owed part with `message: undefined`, reads as if the field were left out. A connector that runs inside the app can hand over such an object, and the till used to refuse the whole answer, which left the refund waiting although the store had made it.

## 6.52.0

### Minor Changes

- e6c1941: A till payment for an order the customer has already paid on its pay page is no longer recorded or retried. The WooCommerce settle answers `changed` with `paid: true` when payments the till did not take cover the order's total. The Orders list then tells the cashier that the customer has paid twice. When such a covered order is cancelled, refunded, failed or in the trash, or carries a refund, the answer is a plain `changed`: the cashier checks the order.

  `SettlePayRequest` gains `waitForGateway`, which the pushed-sale settler sets. While a gateway payment on the order is still under way, the settle then records nothing and answers `retry` with `payment_in_motion`. If the store's gateway attempts cannot be read, it refuses. A settle without it does not wait, as before. An order that other payments cover answers `changed` with or without it, where it could answer refused or `done` before.

  `checkTender` refuses the tender on a pushed sale while no order outbox carries the `orderPay` option. Pass that option to the outbox wherever a sale can be pushed.

  The Orders list has its own sentences for `store_order_paid`, `store_order_changed`, `store_order_gone` and `store_refused`. Hosts that translate the catalogue have four new `orders.refusal_*` keys to add.

## 6.51.0

### Minor Changes

- 774aa84: Barcode is a product edit field. `ProductEditSnapshot` gains an optional `barcode: { value: string | null }` (the platform's own barcode field, never a fallback to EAN or UPC) and `ProductEditChange` gains `{ field: 'barcode', from, to }`; core refuses an empty or untrimmed value, and `null` clears the barcode.

  Medusa reads and writes a variant's raw `barcode` (`POST /admin/products/:id/variants/:variant_id`). A 400, such as the store's duplicate barcode refusal, comes back as refused with the store's message; a 403 is forbidden. The snapshot offers the barcode whenever the variant response carries the field, even when no price binds.

  The Products screen columns take an opt-in `barcode` option that adds a Barcode column after the name. A single-variant row edits its barcode inline: it saves on blur or Enter, trims the value, saves an emptied box as no barcode, and on a refusal puts the old barcode back and shows the store's message. A row with more than one variant, or a host that passes `readOnly`, shows the barcode as plain text.

  `useProductEdit` reads a barcode change's current value like a SKU's, and Vendure never offers a barcode edit.

- 6046c15: Settle a sale the till already pushed onto its own store order. `createPushedSettler` gives the order outbox an `orderPay` route: a pushed sale is never sent as a new order, and its payments go onto the order the store already holds. While the till cannot read its order-pay links, the outbox holds every send and shows a sync problem. `createOrderPayPush` now requires that route as `outboxRoute`, and refuses to push until an outbox carries it. `createOrderPayStore` takes a function that opens the collection, and opens it again after a failure. A settle answered `changed` may carry `paid: true` when the store order was paid with other money.
- 0ac2d0a: A refused product edit now says why. `ProductEditResult`'s `refused` result takes an optional `reason`, and `ProductEditNotice` carries the result's `message` and `reason`. The products screen shows "The sale price must be lower than the regular price. Nothing was saved." when the reason is `sale_not_below_regular`, which the WooCommerce connector now sends, and shows the connector's own message for any other `invalid` refusal. A refusal with no message reads as before. Medusa and Vendure no longer pass on the server's HTTP 400 text, so those refusals show the generic sentence, Vendure limits its plugin's refusal message to 200 characters, and the screen treats a blank message as missing.
- 303ea6d: A refund whose answer never arrived can be read from the store before it is sent again. `submitOrderRefund` takes an `OrderRefundTransport`, a `CommandTransport` with an optional `readRefund`. When a connector gives it, a pending refund is sent again only after the store says it has no such refund, and another refund of the same order is refused with `RefundAnswerPendingError` until the first one is settled. A pending refund that reads `absent` is sent again only when every other pending refund of the order also reads `absent`. A refund that the read finds with another total than the till asked for stays pending. A transport without `readRefund` works as before. Core gains the `OrderRefundReading` type for the read's answer.
- 6048469: A WooCommerce cash-on-delivery payment now reads as cash. A payable order-pay reading carries `drawerMethodIds`, the page's methods whose money goes in the till's drawer: the store's enabled cash methods other than `pos_cash`, which the pay page drops.
- f2402bc: Order pay can push a sale as a pending, unpaid store order before the store's pay page opens (WOO-ORDER-PAY 3d2a).

  `OrderPay` gains an optional `push(context, { pushId, recordId, envelope, local, adoptOnly })`, which answers `pushed`, `absent`, `refused` or `retry`. The WooCommerce connector implements it as `wooOrderPay.push`:

  - It reads the store by the record uuid before it creates anything, so a lost create answer is read back and the order is adopted, never created twice.
  - It creates only when the store's uuid resolver says no such record exists. The create carries no payment and no close.
  - It adopts a found order only when that order is still `pending` or `pos-open` with nothing paid. Any other found order is refused as `store_order_changed`.
  - `adoptOnly` reads and never creates.
  - It refuses a malformed request before sending anything. That includes a `pushId` whose read mutation id would equal its own.

  `SettlePayment` gains `methodId`. The refused-order settle records a leg under the till's own method id when the store lists that method, and as `pos_cash` or `pos_card` otherwise. When the store's method list cannot be read, it retries before recording anything.

- 5e5a78f: Add an optional `orderPay` connector surface and capability: the WooCommerce connector (WCPOS 2.0.7 and up) reads an order's pay link and says whether the till can send it to the store's order-pay page, with the order key kept out of every log, error and serialised form.

### Patch Changes

- ee552ea: Order pay: `createOrderPayPush` puts a sale on the store as a pending order, takes it back when the cashier returns to the cart, and cancels it after a void. `orderPayCartLocked` and `orderPayTenderRefusal` tell a till when to lock the cart and when to refuse a tender. The outbox refuses an unpaid push form. The WooCommerce settle cancel now also cancels an unpaid order in status `failed`, such as one whose card was declined on the payment page. No till uses the module yet.

## 6.50.0

## 6.49.1

## 6.49.0

### Minor Changes

- 60a91f7: SalesCards: the Where sold card draws its channels as WCPOS v2's donut ring, one arc per channel over the period's gross, with the gross in whole units and "N channels" in its centre and the legend beside or under the ring. The card head and legend amounts are unchanged. `@tallyui/core` adds `useFormatWholeMoney()`, which formats money with no decimal places in the nearest MoneyFormatProvider's locale and store format.

## 6.48.0

## 6.47.0

### Minor Changes

- 8129bd0: With an unrounded basis, `priceRefund` and `RefundForm` now cap each line at its remaining paid amount when every earlier refund line includes `totalMinor` (#2705). Any excess is split by weight across the selected lines, preserving the order refund total. If any earlier amount is missing, the split stays unchanged.

## 6.46.0

### Minor Changes

- 7ab7451: priceRefund's unrounded basis takes an optional paidMinor, the order's line money (#2722). When what was paid is below the lines' exact unrounded gross, the difference is deducted before flooring, so each refund is what was paid less the exact value of the units kept, as the store's server prices it. Orders paid at or above their exact gross price as before.

## 6.45.1

### Patch Changes

- ece5864: priceRefund no longer refunds more than was paid on lines worth under one minor unit per unit when the unrounded basis has no refundedMinor (#2686): without refundedMinor no refund gets the one-minor-unit minimum.

## 6.45.0

### Minor Changes

- b8f34ce: `priceRefund` takes an optional fourth argument, `UnroundedRefundBasis`: each line's unrounded gross as the store holds it, the currency, and optionally what earlier refunds already took. With it, the cumulative amount refunded on the order's lines stays at or under the floor of the unrounded value of the units returned so far, and the refund that returns the last unit takes exactly what is left of what was paid. Without it, results are unchanged (TallyUI#2495).

### Patch Changes

- 232bf1f: RefundForm takes an optional `unroundedBasis` and passes it to `priceRefund` and `refundTaxOf`, whose new optional `unrounded` argument keeps its per-rate rows on the capped line figures. `priceRefund` refuses a basis line whose unrounded gross is more than one minor unit per unit away from the line's paid figure (a wrong currency or a 100x figure), and the form shows a message instead of refunding. Without the basis nothing changes (#2668).
  In own-payment-only mode, RefundForm refuses `unroundedBasis` together with a non-zero `remainderShareMinor` on the refund that empties the order.

## 6.44.0

### Minor Changes

- 16798e5: Server terminal lookup by clientPaymentId (#2466, first part). `ServerTerminalClient` gains an optional `find(clientPaymentId)`, and an ok `ServerTerminalAnswer` may carry the server's `amountMinor`. When a held server card leg has no payment intent (the till went down between sending collect and the first answer) and the app's client has `find`, the server terminal driver's `settle` reads the payment through it once; without `find` nothing changes. A `find` answer of `unknown_payment` sets `notFound` on `PaymentStateUnknownError` only when the leg id's UUIDv7 time is at least 60 s old when the answer arrives, so a collect the server is still processing is never read as no payment. A captured result reports the server's amount when the answer carries one; `settleTerminalLeg` records an intent learned this way before it bars capture. The restore lookup, the Release gating and the amount fact follow in the next part.

## 6.43.0

## 6.42.0

## 6.41.0

## 6.40.0

### Patch Changes

- ca033f4: A store's `stripe_refused` with no payment intent now declines the card payment as not started instead of leaving it unknown.

  Host contract: your server terminal client must throw on a transport failure or a timeout, and must never turn one into a refusal code such as `stripe_refused` or `reader_offline`. The till declines a refusal with no payment intent as "no card held", and it only trusts that because a thrown call keeps the payment unknown. A payment leg whose call ever threw is never collected again under the same leg id, in the same app run or after a park and resume (#2476).

## 6.39.0

## 6.38.0

## 6.37.0

## 6.36.0

### Minor Changes

- 3570445: `PaymentMethodDescriptor.unavailable?: { message }` marks a method the store offers but cannot use right now. TenderPane lists it under "not available right now" with the connector's message, never opens on it and offers no Take or Send on it.

## 6.35.0

### Minor Changes

- b00411d: WooCommerce coupon recalculation on a sale with a fractional line quantity follows WooCommerce's own discount steps: limited coupons apply part of a unit, items sort by WooCommerce's price key, fixed-product and fixed-cart amounts keep fractional cents, and the remainder adds whole cents. Sales where every quantity is a whole number are unchanged.

## 6.34.1

## 6.34.0

### Minor Changes

- 0e8da41: order.create 16 carries a fractional line quantity on the 10^-6 grid, checked by the server shape and version gate. The quantity helpers (`QUANTITY_PLACES`, `isValidQuantity`, `lineGrossMinor`, `addQuantities`) now live in core; `@tallyui/pos` re-exports them unchanged.
  `parseCommandResult` and `knownWarnings` take an optional `orderCreateVersion`: a fractional `insufficient_stock` quantity is kept only when it is 16 or more, so a host replaying a v16 result passes the version it sent.
  `isValidQuantity` no longer accepts a quantity that rounds to zero units.

### Patch Changes

- 3f0afec: The till sends order.create 16 for a sale with a part quantity, as stored and never rounded, and stores it in pos_orders schema 32 (identity migration).
  finalize refuses a part-quantity sale unless the store declares `decimalQuantity` and order.create 16, and refuses it with any coupon.
  Whole-number sales send the same bytes as before.
  Core exports `isWireQuantity`, and a NaN quantity is reported as not a finite number.

## 6.33.0

### Minor Changes

- f0f423b: Add the optional `cashierCheckId` to order.create 15 and order.refund 3. Stores can report `cashier_check_refused` without refusing the command or flagging it for cashier attention.
- 8e95777: fiscalFiguresErrors and precheckCommand take the store's money precision and compare the ISO display block with store-unit payload figures exactly; ServerCapabilities gains moneyUnits from /tally/v1/info; new types RegisterClosureNumberInvalidData, RegisterErrorDataMap and CommandErrorDataMap. Without a precision, nothing changes.

### Patch Changes

- e4267f8: Add a Vendure register transport for contract 6 that sends exact store-unit amounts and converts register answers back to ISO minor units. Hosts can check the channel currency and precision before syncing.

## 6.32.0

## 6.31.0

### Minor Changes

- 51480ee: The closure history shows the cashier's count note (#1218).

  - `StoreClosure` gains an optional `countNote`, cleaned by `countNoteOf`.
  - The WooCommerce connector reads it from the store's `breakdowns.variance_note`. A blind user's row has none.
  - `storeClosureOf` carries a local closure's note, so a closure this till has not synced yet shows it too.
  - `ClosurePanel` shows `Note · <note>` under the figures, as WCPOS v2 does. The line shows even when the store withholds the figures.

### Patch Changes

- 784d2b4: useStoreSettings adopts settings in the commit that returns them, so the tax index never runs ahead of the till's settings (#2386). The new optional `hold` keeps a sale's settings and the connector's index through context changes until `hold` is false or the connector instance changes.

## 6.30.0

### Minor Changes

- 8589646: A closure sends the cashier's count note to the store when the store's register contract is 5 (`contracts.register` includes 5), as closure.submit version 5 with `countNote`. The till sends the note as it keeps it, minus NUL, other control characters and broken characters, with line breaks kept, trimmed and cut to 1000 characters; a blank note is left out. Below 5 the till sends the same bytes as 6.29.0. The WooCommerce connector posts the note as WCPOS v2's `breakdowns.variance_note` and advertises register contract 5 when register sessions are on, so the store's closure, Z report and CSV now show the note. The count screen's Note field takes at most 1000 characters. Core exports `countNoteOf` and `COUNT_NOTE_MAX_CODE_POINTS`.
- 439cbca: Fixes a Medusa tax bug in 6.29.0 (#2380): when two store-settings reads overlapped, a read the till dropped could still rebuild the connector's tax-override index, so a product with a tax override could be taxed at the wrong rate. Reads overlap whenever `useStoreSettings`' context changes mid-read. That happens on a cold start from cached settings, when capabilities arrive after mount, and on a region change, retry or reconnect.

  - `TallyConnector` gains an optional `adoptStoreSettings(settings)`. `useStoreSettings` calls it with each result it accepts, before `ready`, and never with one it drops.
  - Once a Medusa connector has been given settings by `adoptStoreSettings` or `hydrateMedusaTaxOverrides`, only those two calls rebuild its index; its own `storeSettings` reads no longer do. A host that restores cached settings with `hydrateMedusaTaxOverrides` and sells while `useStoreSettings` loads therefore keeps the cached rates until the new settings are accepted.
  - A host that calls `storeSettings` directly and never adopts or hydrates keeps the 6.29.0 behaviour: the latest read builds the index.

## 6.29.0

### Minor Changes

- 652c54a: Cart and ChargeForm now cap SKUs and names at the order.create bounds by default, so a host that passes no caps can no longer let a cashier type a value the store will refuse or cut. A custom line's SKU is capped at 64 characters, a catalogue line's at 100, and any new or changed name at 255 (a longer name kept by the store still saves unchanged). A `skuMaxLength` the host passes still wins. Core exports the two new bounds as `ORDER_CUSTOM_LINE_SKU_MAX` and `ORDER_NAME_MAX`, next to `ORDER_LINE_SKU_MAX`.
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

- ac5a659: Medusa product and product-type tax overrides now reach the till.

  - `storeSettings` adds an `override:<taxRateId>` key to `taxRatesPpm` for each override rate in the store country's tax region.
  - Each `createMedusaConnector()` instance's `getTaxClass` picks the right key for a product. A product rule beats a type rule, and ties go to Medusa's list order.
  - A host that restores cached settings calls the new `hydrateMedusaTaxOverrides(connector, settings)`. If the overrides cannot be indexed, `getTaxClass` throws instead of charging the default rate.
  - The region's default rate stays the default even when it carries rules.
  - Province tax regions and shipping-option overrides are not applied yet.
  - The static `medusaProductTraits` export has no `getTaxClass`.

## 6.28.0

## 6.27.0

## 6.26.0

### Minor Changes

- 86ac3d5: `StoreOrder.customer` gains optional `phone` and `taxIds` (`CustomerTaxId[]`), so a connector can carry the customer's phone and tax IDs as the store records them on the order. Each is absent when the store records none or the connector does not read it; `taxIds` is never an empty array. A store-order reprint already printed `taxIds` on the plain receipt; the WCPOS receipt source for a store order (`wcposSourceFromStoreOrder`) now carries them too, as the till's own sources do. The phone is not printed.

## 6.25.0

## 6.24.0

### Minor Changes

- efaf122: A paired customer display now reads the store's display advertisement (ADR-085 d7) with its token, so it uses the store's ICE (TURN) servers and snapshot setting instead of only what it was built with.

  - `DisplaySignalling` gains an optional `readAdvertisement(dctx, token)`. Its refusals are the same as `readSnapshot`'s. A connector parses the server's `customerDisplay` with `parseDisplayAdvertisement` and throws `DisplaySignallingError('server')` when that gives `undefined`.
  - `createMemoryDisplaySignalling` implements it, behind the same token check as `readSnapshot`. A new `advertisement` option sets what it returns; the default is `DEFAULT_ICE_SERVERS` with snapshots on.
  - `createDisplayClient` reads it once per paired session, before it starts polling. On a network or server error it keeps `options.advertisement`, which is now the fallback. It waits up to 10 s for the read; after that the polls start with the fallback, and a late answer only gives links opened afterwards the store's ICE servers. A refused token forgets the display, as every other paired call does. A signalling without `readAdvertisement` behaves exactly as before.

- 73afdd1: `StoreOrder` gains optional `billingAddress` and `shippingAddress` fields (`CustomerAddress`), which hold the order's own addresses as the store records them. A field is absent when the store has no address or the connector does not read it; it is never an empty object. `StoreOrder.shipping`, the order's shipping charges, is unchanged.

  `toMedusaStoreOrder` maps Medusa's `billing_address` and `shipping_address`, and the Medusa orders connector now asks for both whenever it lists or reads orders. The WooCommerce and Vendure connectors do not map addresses yet.

## 6.23.1

## 6.23.0

## 6.22.0

## 6.21.0

## 6.20.0

## 6.19.0

### Minor Changes

- 1e9ae2f: `ProductEditSnapshot` and `ProductEditChange` gain the optional catalogue fields `name`, `sku`, `status`, `categories` and `meta`, with `readOnly` reasons for a catalogue field a target cannot edit, and `decideProductEdit` applies their rules (ADR-095 d9): change-only validation first, set comparison for category ids, locked and internal-prefixed meta keys refused, and the status and category options checked against the fresh read just before the write. The existing price and stock fields are unchanged.

## 6.18.0

### Minor Changes

- 955a25a: A refund result may carry `ownPaymentMinor`: the part of `totalMinor` refunded to a payment the store took itself, outside every till tender (a web order paid online, refunded at the till). `parseCommandResult` accepts it, keeps it and checks that `byMethod` plus `ownPaymentMinor` sum to `totalMinor`; `deriveSessionFigures` and the till's drawer figures (expected per tender, refund totals) never count it. Results without it parse as before. (#1914)

## 6.17.0

## 6.16.1

## 6.16.0

## 6.15.0

## 6.14.0

### Minor Changes

- 2e79454: `ConnectorAuth.signIn` takes the till's other stored credentials as `init.credentials`. Vendure's sign-in now reads the store's capabilities with them, so a multi-channel server answers for the till's channel (pass `{ credentials: { channel_token } }`). Without them, sign-in behaves as before.

## 6.13.0

### Minor Changes

- 5c3bccf: `ServerTerminalClient` (core) describes a store server's card-terminal endpoints, and `createServerTerminalDriver({ provider, client })` (pos) turns one into a payment driver that takes `server` capture methods, retries with the leg's known payment intent, and acts on each refusal code (#1741).

## 6.12.0

## 6.11.0

### Patch Changes

- 7b6c54f: A closure sends `openingFloat` only when the store's register contract is 4 (`contracts.register` includes 4), as closure.submit version 4. Below 4 it sends the 6.9.0 bytes again: 6.10.0 sent the float to every store, and a store that checks payloads strictly refused the closure. The WooCommerce connector advertises register contract 4 when register sessions are on, so its closures keep the float.

## 6.10.0

### Minor Changes

- f7b42e3: `CommandWarning` gains `payment_capture_failed` (`clientPaymentId`, `paymentIntentId`, `holdReleased`) and `payment_capture_uncertain` (`clientPaymentId`, `paymentIntentId`), for a store that captures a card payment inside order.create (#1741); `knownWarnings` keeps them and `parseCommandResult` accepts them when `clientPaymentId` is 1 to 64 characters and `paymentIntentId` 1 to 255; the orders list tells the cashier which card payment did not go through and whether the customer was charged. When the capture's outcome is unknown, it tells the cashier to check with the card payment provider before taking payment again.
- 3538b16: A store closure can carry its opening float (`openingFloat`, counted and expected); the WooCommerce connector reads it from the closure's breakdowns.
- 2d55198: The closure command carries the opening float when the till recorded one. The WooCommerce close posts it as `breakdowns.opening_float`, as WCPOS v2 does.
- 2a78fea: `ServerCapabilities.decimalQuantity?: 1` (ADR-091): the server accepts a fractional line quantity and the store wants fractions. The WooCommerce connector sets it when the store's `decimal_qty` is on and the store is on stock WCPOS 2.0.7 or later (order.create 14); nothing reads it yet, so quantities stay whole numbers.
- 776aa1e: `StockLevel` gains an optional `poolId` for stock shared by several variants (absent: the variant's own stock). With `preventOverselling`, `useSale` counts every cart line in the same pool against its quantity, so variants sharing one stock cannot oversell it. Pools are read through `stockFor`.

## 6.9.1

## 6.9.0

## 6.8.0

### Minor Changes

- 39168da: `@tallyui/core`: order.create version 14 is 13 plus a custom line's `custom.virtual?: true` and `custom.downloadable?: true`, informational facts that set the store product's flags (ADR-099, `docs/contract/order-create-v14.md`). `ServerCapabilities.customLineFacts` (`{ virtual?: true; downloadable?: true }`) lists the facts a server records, and `parseInfoCapabilities` reads it. `precheckCommand` refuses either fact below 14, and `payloadShapeErrors` accepts only the literal `true` on a custom line.

  `@tallyui/pos`: `pos_orders` goes to schema version 26 (identity migration) and stores the facts; `ORDER_CREATE_MAX_VERSION` is 14. The till sends 14 only when the cap allows it and the store's `customLineFacts` lists every fact on the sale (pass `getCustomLineFacts` to `useOrderOutbox`; without it the till never sends 14, even when the cart offers the facts); otherwise it sends 13 or lower without the facts, keeps them stored, and the order view marks them not sent. `useSale().addCustomLine` takes `virtual` and `downloadable` and refuses one the store does not list with `CUSTOM_FACT_REFUSED`. A store on an older cap, such as a WooCommerce store below order.create 14, never offers the facts.

- e6d40a2: `@tallyui/core`: add the optional `orderEdit` connector surface (ADR-100): one stored-order field per call, compare-and-set, never queued or forced; with `decideOrderEdit` and the status guard.

  `@tallyui/pos`: add `orderEditLock`: why a stored order's Edit tab is locked (offline, storage, `held` while this till's live or parked sale holds the reopened order, or `reopen` while a reopened sale is still unsent).

  `@tallyui/core`: `decideOrderEdit` takes the connector's `fields` as an optional third argument and refuses a change to an unlisted field, or an unlisted compound address part, as `invalid`.

  `@tallyui/pos`: `useSale().holdsStoreOrder(orderId, { ignoreReceipt: true })` leaves out the live sale while its receipt shows, for the order-edit lock; without the option it is unchanged.

- 96af8f8: `OrderEditStatus` and `OrderEditForm`'s status row take an optional `unavailable` list: targets the order cannot take now, each shown under the status select with the connector's reason (ADR-100).
- 412f0c1: `ListOrdersQuery.sort` and `TallyConnector.orderSorts`: a closed set of server-side order sorts a connector declares per key and direction. A connector that declares none refuses a sort with `UnsupportedOrderSortError` (via `assertOrderFiltersSupported`'s new third argument) and keeps newest first.

## 6.7.0

### Minor Changes

- eb656a2: A store closure can name its closer (`closedBy`); the WooCommerce connector reads it.

## 6.6.0

### Minor Changes

- 2563bae: `ProductTraits.getBrands?` returns every brand a product carries as `ProductBrand` (`{ id, name }`), in the document's order; the Reports Brands card groups on the first. Optional: a connector without it has no brands, and the Brands card leaves its lines out.
- 2b323bb: `ClosureReads.recount` gains two typed refusals: `approval_locked` when the store refuses further approval attempts for that name for now (WooCommerce answers 429 `wcpos_approval_locked`), and `invalid` when the store refuses the body (400 `rest_invalid_param`). The WooCommerce connector now returns these instead of throwing. A consumer that switches over `refused` exhaustively needs the two new cases.

## 6.5.0

## 6.4.0

## 6.3.0

### Minor Changes

- 6b6a030: Catalogue drops the On Sale chip and ignores its filter when the optional `salePrices` trait is `false`. The Vendure connector sets it to `false` because Vendure applies promotions at the order level.

## 6.2.0

### Minor Changes

- 2e92422: `order.refund` v2 adds optional signed `cashRoundingMinor` on the refund that takes every line's whole remaining quantity. `refundPayloadErrors` takes a version (default 1). Set `RefundForm`'s `refundVersion` to 2 when the server advertises support to return rounding separately from goodwill; the default still folds rounding into `adjustmentMinor`.

## 6.1.0

### Minor Changes

- 788868e: `StoreOrder` gains an optional signed `cashRoundingMinor` (ADR-094), already counted in `totalMinor`. A store-sourced reprint shows it as the Rounding row, the WCPOS template prints it as a tax-free Rounding fee, and `reportOrderFromStoreOrder` carries it as `roundingMinor`, so a rounded cash sale read back from the store adds up. Connectors set it when the store records the till's rounding.

## 6.0.0

### Minor Changes

- a2b7192: Add optional per-rate `taxLines` on `StoreOrderLine` and `StoreOrderCharge` (ADR-097).

  Add `refundTaxOf`, a refund's tax by rate (ADR-097). Rows are apportioned by Sainte-Laguë over the cumulative refunded tax, so no refund records a negative rate. A shipping amount with no shipping lines, or outside what is left, records no tax (`undefined`).

  `pos_refunds` moves to schema version 1 (ADR-097): a refund record can carry its tax by rate (`PosRefund.tax`), and `submitOrderRefund` takes an optional `tax`, recorded when an attempt is first written; a new envelope that replaces a rejected or unsent attempt records its own `tax`, or none.

  The Z takes each till refund's tax off the rate it was charged at, in the session the refund was made (ADR-097). `breakdowns` gains `refunds_tax_minor`, `refunds_tax_unassigned_minor` (refund tax with no recorded rate, its own figure) and `refunds_tax_partial`; the Z document carries `refund_tax_note` (`REFUND_TAX_NOTE`) and `refund_tax_unassigned`, and the closure sheet shows the note. A session with no refunds is unchanged.

  ClosureSheet shows REFUND_TAX_NOTE when a session's refund tax is not all by rate (ADR-097).

  `RefundForm` takes optional `shippingLines` and `orderTaxLines` and calls `onConfirm(value, { tax })` with the refund's tax by rate (ADR-097), or `onConfirm(value, {})` when it records none; pass `tax` to `submitOrderRefund`. `RefundFormValue` is unchanged, and a one-argument `onConfirm` still works.
  `lines` may carry each line's `taxLines`, which the refund's tax by rate reads.

  **Upgrade notes**

  - **Apps must switch.** Open the collection with `await addPosRefundCollection(db)`, which migrates a version-0 collection safely. `posRefundCollection()` now throws at start with an error naming `addPosRefundCollection`, because adding the collection with `addCollections` would run RxDB's own migration.
  - **Storage is one-way.** Once a till has opened this version, `pos_refunds` is at schema version 1. Never roll an app back across this version.

## 5.13.0

## 5.12.0

## 5.11.0

## 5.10.0

## 5.9.1

## 5.9.0

### Minor Changes

- 089be5c: `@tallyui/core`: order.create version 13 is 12 plus `taxExemptReason` (`OrderCreateTaxExemptReason`, `{ text, certificateId? }`), a staff-only reason on a tax-exempt sale, gated by the new `ServerCapabilities.taxExemptReason` (`'optional' | 'required'`). `precheckCommand` takes `supported.taxExemptReason` and refuses the field without the capability, below 13 or on order.update, and an exempt order without a reason under `'required'`; `payloadShapeErrors` and `payloadBoundErrors` check its shape and the `ORDER_TAX_EXEMPT_REASON_MAX` (200) and `ORDER_TAX_EXEMPT_CERTIFICATE_MAX` (64) bounds (`docs/contract/order-create-v13.md`). The till does not send 13 yet.

## 5.8.0

### Minor Changes

- b9381a5: Core adds optional display token renewal and its reference server and contract cases (ADR-096).
  The Medusa connector implements the display token renewal route (ADR-096).

## 5.7.0

### Minor Changes

- 498c8f7: Adds the optional `TallyConnector.productEdit` surface with `decideProductEdit` and the `editProducts` cashier permission (ADR-095).
  No connector grants the permission yet.
  `ProductEditPricesChangedError` (a `CustomerServiceError` with `priceIds`) reports a write whose answer shows other prices than those sent.

## 5.6.1

## 5.6.0

## 5.5.0

### Minor Changes

- 488a2d9: Catalogue now applies the Featured chip itself, as it does In Stock and On Sale, and draws it only for connectors that implement the new optional `getFeatured` product trait. WooCommerce implements it with product schema version 5, so a till resyncs its products once.
- a26b6d0: Adds the plumbing for a tax-exempt sale: `ServerCapabilities.taxExempt` and order.create's optional `taxExempt: true`, sent at the order's content version only to a store whose connector declares it. `precheckCommand` refuses it from a server without the capability and on order.update, and an exempt payload must carry no tax. No connector declares it yet, and the WooCommerce transport refuses an exempt sale. Nothing changes for any other sale.

  pos_orders moves to schema version 24 (identity migration).

- fcb0216: Refuse to reopen store orders recorded as tax exempt (`TAX_EXEMPT_REOPEN_REFUSED`), preserve rate codes when resending an exempt sale, and require `taxExemptCoupons` to take a coupon on an exempt sale (`TAX_EXEMPT_COUPONS`).
- 251ab2d: The WooCommerce connector can send a coupon-free tax-exempt sale to a stock, tax-exclusive WCPOS `1.10.N` (N ≥ 20) or `2.0.N` (N ≥ 5) store. The transport reads `/status` and `/site` and sends `is_vat_exempt: 'yes'` exactly when the store declares `taxExempt`, using the same gate with no option to wire. A failed read retries the batch (after sign-in if unauthorized); it never refuses the sale. `precheckCommand` now requires `taxExemptCoupons` as well as `taxExempt` for an exempt sale carrying coupons.

## 5.4.0

## 5.3.0

### Minor Changes

- 9943567: ADR-048's rounding tolerance counts discounted lines on a store that taxes each discount as its own row. `TallyConnector` gains an optional `discountsAreTaxedRows`, and `needsAttention` takes a matching option, which `OrdersList` reads from the connector. When it is set, a `total_mismatch` bridge is a notice only up to ⌈(lines + fees + shipping + discounted lines) / 2⌉ minor units, where a discounted line is one the `order.create` payload sends with `discountMinor` above 0. Without it, nothing changes. `@tallyui/connector-vendure` sets `discountsAreTaxedRows: true`; an app that builds its own connector object must set it too. The vendurepos plugin must count its per-rate tolerance T from the same rows of the payload (vendurepos/app#532). The bound was probed on tax-exclusive lines of quantity 1; inclusive channels, quantity above 1, fees and shipping were not probed.

## 5.2.0

### Minor Changes

- 429e1ae: A fee or shipping charge entered in a mode other than the store's is sent in its own mode (`amountIncludesTax`), but only to a store whose connector declares `chargeTaxMode`. connector-vendure maps `/tally/v1/info`'s `chargeTaxMode: { v: 1 }`.

  This ends the one-cent drift of an inclusive fee in a tax-exclusive Vendure store. Without the capability, order.create sends the same bytes as before.

  - **Apps:** nothing to do beyond passing the connector's capabilities to `finalizeOrder`, as before. The WooCommerce and Medusa connectors need no change.
  - **Servers built on `@tallyui/core/server`:** a server whose connector declares the capability must pass `supported.chargeTaxMode: true` to `precheckCommand`. Otherwise it refuses every sale that carries `amountIncludesTax` with `invalid_payload`.
  - **Storage is one-way.** `pos_orders` moves to schema version 23, an identity migration: no stored order is rewritten, and v23 only adds the optional `entered` on fee and shipping items. Once a till has opened this version, an older build opens the store but shows none of its orders, as with versions 21 and 22. The sales it rings meanwhile are migrated in when the till opens at 23 again. Never roll an app back across this version.

- fd25afd: **Behaviour change.** Cancel order on store and Give back and cancel are offered only while the register session that took every till payment is still open, and the outbox checks again when the store answers. An app that wires `onCancelOnStore` (5.1.0) loses the button until it passes `OrdersList`'s `openSessionId` and `useOrderOutbox`'s `openSessionId`. An app with no register sessions loses it. Once that session has closed, a manager must settle the sale in the store's admin.

  A refused sale left part paid on the store can now offer “Give back and cancel” through `OrdersList`'s `onReverseOnStore`. The WooCommerce connector implements the optional `RefusedOrderSettlement.reverse`: it voids only the till's recorded manual payments, then reads the order again before cancelling. The outbox's `reverseOnStore` keeps the attempt, command ids and confirmed voids across retries. The till names each payment to give back by hand and leaves that money out of its expected figures; if a step fails, the row stays in Needs attention with the confirmed progress.

  The cancel notice of 5.1.0 was wrong. It asked for cash given back after Cancel order on store to be recorded as a pay-out, which counted that cash twice against the store's figures. It now lists what to give back, and the till's expected cash, drawer terms and closure leave out the payments of an order cancelled on the store and each payment the store confirmed voided.

- 7cff720: Refunds price from an order line's as-sold figures when the store sends them: `StoreOrderLine` gains optional `soldTotalMinor`, `soldTaxMinor` and `returnedQuantity`, which connector-medusa maps from MedusaPOS plugin contract 7. A connector may declare `lineTotalsShrinkOnReturn` (connector-medusa does); the refund form then refuses a partial refund of a line without sold figures and asks for the store plugin to be updated. New `useOptionalConnector()`. Other connectors are unchanged. The medusapos app must pass the store's own rejection message (money_drift) on to the cashier: reject the refund form's confirm with an Error carrying that message, or pass it as `error`, and the form shows it as written.

## 5.1.0

### Minor Changes

- b1962cf: `precheckCommand` now refuses an order.create payload that fails the shape check at every version, not only version 5 and later, as `invalid_payload` with the same messages. The same applies to an order.update's create part at any `createVersion`. A command the store has already applied still replays as `duplicate` when the plugin runs its replay lookup before `precheckCommand`, as documented.
- aba5fd7: A refused sale whose order the store created part paid can now have the rest recorded on the store from the till, with no new money taken. `@tallyui/core` adds `SettlePayment`, `SettlePayRequest` and `SettlePayResult`, and `RefusedOrderSettlement` gains an optional `pay`. The WooCommerce connector's `pay` reads the order, records the till's unrecorded payments under new ids only when the store's amount due is exactly their sum and the order is still open, then reads it again: only a completed order is `done`. `@tallyui/pos` adds `canPayRestOnStore`, `unrecordedLegs` and the outbox's `payRestOnStore`; `useOrderOutbox`'s `storeSettlement` option takes the connector's `pay` too and the hook returns `payRestOnStore(orderId)`. The attempt and its payment ids are stored as `storeSettlement` (kind `pay`) before the call, so a repeat sends the same ids; no schema change. `settledOnStore` now counts a `gone` settlement as settled only when the store had recorded nothing. `OrdersList` takes `onPayRestOnStore`, which adds "Pay the rest on store" behind a confirm dialog naming each payment to record; with it, a row with money recorded on the store has no Retry. `OrderSyncNotices` says where the pay stands, never with the store's code or message, and a cancelled sale with cash legs now asks the cashier to record any cash they gave back as a pay-out.
- 93fb2b9: Adds `TallyConnector.settleRefusedOrder` with the `SettleOutcome`, `SettleCancelRequest` and `RefusedOrderSettlement` types, and the WooCommerce `settleRefusedOrder.cancel`: it reads the order the store created before refusing a sale through a WCPOS 2.0 read push, and cancels it with the revision that read returned only when the store's record shows nothing paid and the order is still pending or open; otherwise it answers `changed`, `refused`, `gone` or `retry`.

### Patch Changes

- 2ef5a3d: `precheckCommand` now also refuses a malformed order.refund, order.reopen or register command payload as `invalid_payload`, with the messages of `refundPayloadErrors`, `reopenPayloadErrors` and `registerPayloadErrors` (at most 10, joined with `; `). The version check still answers first. Plugins still run the shape check themselves before any lookup; this is a backstop for one that skips it.

## 5.0.0

### Minor Changes

- 501e189: A cash payment that settles a sale under its method's rounding records the difference in `Order.cashRoundings`, counted in the total and stored in `pos_orders` 21 (identity migration). A rounded sale needs a store whose connector declares the `cashRounding` capability on `ServerCapabilities`; without it the till does not round, finalize refuses an order with entries, and `precheckCommand` refuses `cashRoundings` as `invalid_payload`.
- bfab53c: Order payloads whose display figures do not add up (ADR-063 I1–I3) are now refused as invalid_payload.

  A store that takes this version refuses such a payload from any till, including one an older till still holds in its outbox. The check runs on version 3 and later payloads that carry `display` and `taxByRate` and pass the shape check; a version 3 or 4 payload that fails the shape check is not checked here. A command the store has already applied still replays as `duplicate`. The oldest `@tallyui/pos` proven to satisfy I1–I3 is 3.20.1: 200 seeded sales built by each of 3.20.1, 4.0.0, 4.1.0 and 4.2.0 pass the new check (both tax modes, line and order discounts, coupons, fees and shipping). 3.10.0 and 3.3.0 could not be run, and the other versions were not run. The run does not build return lines, reopened orders or charges with `amountIncludesTax`, and those versions have no cash rounding. On Woo with prices including tax it leaves out fees and shipping (#1341), and an order discount with a coupon (#1342): a check that predates this change can already refuse those sales.

- 86f3d40: `parseCommandResult` accepts a stock-only refund result: `totalMinor` 0, `byMethod` `{}`, `refunds` `[]` (ADR-080, #1330).
- 96f8789: `StoreOrderRefund` gains optional `lines` (`StoreOrderRefundLine`): the order lines a store refund paid back (#1324).
- d104073: Add the parked needs_admin command outcome while preserving transport retries.
  Keep a marker on pending refunds and expose RefundNeedsAdminNotice with Check again.
  Tell cashiers when stuck sales need a manager in the store admin.
- 8e15960: A store sale now counts on its paid day. `ListOrdersQuery` gains an optional `modifiedAfter` filter (WooCommerce `modified_after`), and the WooCommerce connector lists it. The new `salesRangeQuery` builds a sales report's read: with `modifiedAfter` it fetches orders changed since the range start and created before its end. `reportOrderFromStoreOrder` places a store order on `paidAt`, or on `placedAt` when the order has none. So a WooCommerce order created in a report's range but paid after it now counts on its paid day, as in WCPOS v2.

  Upgrading: build a report's read with `salesRangeQuery`. A report that still reads a WooCommerce store with `dateRange: { after, before }` now loses every order paid on a later day than it was created, because the created-day read fetches it and `salesFigures` drops it from that day.

- 837bb5f: `@tallyui/core/server` now installs in a store without react: `react` becomes an optional peer, and the built server entry imports no react, rxdb or rxjs. Core now exports the till's BigInt refund share, `refundableLines`, `priceRefund` and their types `RefundableOrderLine`, `EarlierRefund`, `RefundableLine`, `PricedRefundLine` and `PricedRefund`, with `roundRatio` and `RoundingMode`, from both its root and `./server`. `@tallyui/pos` re-exports the same functions under the same names. `SUPPORTED_REGISTER_VERSIONS` now lists 1, 2 and 3, the register versions the till builds.

  This is not a major change. No export is removed or renamed, and the `react` peer only loosens. `SUPPORTED_REGISTER_VERSIONS` is documented as the till's capability, and a server passes its own list to `precheckCommand`. A server that passed core's constant as its own list will now accept register versions 2 and 3.

- 710b62f: `StoreOrder.cashierId`, `storeId` and `registerId` (all optional) name the cashier, store and register the store records for an order, as `ListOrdersQuery` filters them. WooCommerce reads `_pos_user`, `_pos_store` (a WordPress id; 0 means none) and `_wcpos_register` (written only by WCPOS, so absent on orders TallyUI rings).
- 04c375d: `StoreOrder.createdVia` (optional) says where the store records the order was created, in the platform's own words; WooCommerce reads it from `created_via`. Absent when the store records none.
- e5c8503: `StoreOrder.needsPayment` (optional) says the store reports the order still owes money; WooCommerce reads it from `needs_payment`. Reports label a store order's unpaid remainder `unpaid` when it is true, so Taken no longer counts it; when the flag is false or absent the remainder stays `unknown` and counts toward Taken, as before.
- 1704c9d: `StoreOrder` gains an optional `paidAt`: when the store recorded the order as paid, as an ISO 8601 UTC instant. It is absent while the order is unpaid, or when the store records no paid date. The WooCommerce connector reads it from `date_paid_gmt` and never falls back to the site-local `date_paid`. A value that does not parse leaves no `paidAt`.
- eda38cf: `@tallyui/core` gains the optional, online, read-only `TallyConnector.listRefunds` member, its `StoreRefund`, `StoreRefundOrphan`, `ListRefundsQuery` and `StoreRefundPage` types, and `StoreRefundsUnsupportedError`, so refunds can be dated by when they were made (ADR-081 decision 7).

  `@tallyui/connector-woocommerce` implements `listRefunds` over WCPOS 2.0's `wcpos/v2/refunds` read, reading each refund's currency from its order and rejecting with `StoreRefundsUnsupportedError` below WCPOS 2.0.0.

### Patch Changes

- 2ebf613: A till now lowers its perpetual refunds to the store's figure after its newest applied closure, once nothing of its own is unsent, and raises them only from the store's figures at its newest closure number.

## 4.2.0

## 4.1.0

## 4.0.1

## 4.0.0

### Major Changes

- c83dcda: **4.0.0: the till's customer-display API takes a device key.** This is a breaking change for apps that implement `DisplaySignalling` or call `createTillPairing` or `createTillDisplayService`.

  Migration:

  - `DisplaySignalling`'s nine till methods take `TillDevice { deviceId, deviceKey }` in place of `deviceId`. Implement the new `registerDevice`, and handle the `device_refused` refusal.
  - `createTillPairing` and `createTillDisplayService` take `device` (from `createTillDevice`) in place of `deviceId`.
  - Store the device key next to the device id, and never replicate it. An existing till registers on first use and keeps its paired displays.

### Minor Changes

- fae1b1a: `@tallyui/core` adds `MoneyFormatProvider`, `useFormatMoney` and `useCurrencySymbol`. `@tallyui/pos`'s `CurrencyProvider` renders the provider, and every `@tallyui/components` money amount and money-input symbol now reads the store's money format when one is provided. Without a provider, nothing changes. `discountLabel` takes an optional formatter as its third argument.
- 028c0e3: `ProductCategory` takes an optional `imageUrl`, the category's picture for browse tiles.
- 3942708: `fnv1a32(text, { pad })`: the 32-bit FNV-1a hash the platform apps use for database names, as lowercase hex (inventory C22).
- 81198d2: `formatMoney(money, locale, format)` takes an optional store money format (`MoneyFormat`: currency position, thousand and decimal separators, decimals, symbol), as WooCommerce stores set them; without one it reads exactly as before, through Intl. `@tallyui/pos`'s `CurrencyProvider` now formats through it, and its `CurrencyFormat` type is `MoneyFormat`.
- fed2ec4: order.create version 10: a payment may carry `methodId`, the payment method's own id (shape-checked: 1–64, no NUL; refused below 10). New `wireMethodOf` and `legMethodId` helpers.
- 1f40158: `ratePpmFromPercent` is exported from `@tallyui/core` and `@tallyui/core/server` (moved from `@tallyui/pos`, which still re-exports it), so servers can convert rate percentages without vendoring pos.
- bc9a686: `reopenPayloadErrors` and `updatePayloadErrors` accept a `baseRevision` of up to 128 characters (ADR-090); a store revision is an opaque token, and WooCommerce's is 71. Ids stay at 64.
- c9403ce: `@tallyui/core/server` now ships a CommonJS build beside the ESM one, so CommonJS backend plugins can `require('@tallyui/core/server')`. The `./server` export map gains a `require` condition (`dist/server/index.cjs`, types `dist/server/index.d.cts`); `import` resolves exactly as before. The main entry and `./rxdb` stay ESM-only.
- b6e936c: **Breaking for DisplaySignalling implementers**

  - The nine till methods take `TillDevice { deviceId, deviceKey }` in place of `deviceId`, and `registerDevice` and the `device_refused` refusal are new.
  - `createTillPairing` and `createTillDisplayService` take `device` (from `createTillDevice`) in place of `deviceId`.
  - Migration: a plugin adds the register route and checks the key on every till route; an app stores the key next to the device id (never replicated); an existing till registers on first use and keeps its paired displays.

  A till now proves itself to the store with a key the store issued, so knowing a till's device id is no longer enough to act as that till on its customer displays.

- d034d9f: A store can report the lines whose figures it computed differently with the new `line_figures_mismatch` warning, which `parseCommandResult` and `knownWarnings` accept. `moneyDivergence(order)` gives a sale's differing order figures and line ids, and the orders list counts the differing lines.
- 82ec063: `ServerCapabilities.pluginContract` carries `/tally/v1/info`'s top-level `pluginContract`. The Medusa connector's `listOrders` sends register filters and 1-6 digit searches (display numbers) through the MedusaPOS plugin's `GET /tally/v1/orders` at plugin contract 3, reading the rows from the admin API so every order maps the same way; `medusaOrderFilters(capabilities)` gives the filter fields a store honours (#1114).
- e48cac6: `minorToMajor` is exported from the `@tallyui/core` root and `minorUnitDigits` from `@tallyui/core/server`, so each money converter has one name everywhere. `currencyDecimals`, `moneyToMajor` and `@tallyui/pos`'s `minorToDecimal` are deprecated in their favour; nothing is removed.
- ccb28e1: `normalizeMoneyText(text, format?)` reads a typed amount in the store's separators, and `useMoneyFormat()` returns the nearest MoneyFormatProvider's format (#672).
- 1821a2c: order.create version 11: version 10 plus the customer's `billing` / `shipping` on a sale with no `taxAddress`, as informational fields. `SUPPORTED_ORDER_CREATE_VERSIONS` and the version types gain 11; `precheckCommand` accepts untaxed addresses at 11 and still refuses them at 9 and 10.
- 74191f9: `@tallyui/core`: order.create version 12 is 11 plus `customer.taxIds`, a catalogue line's `sku` and order `meta`, as informational fields, with their shape and bound checks in `precheckCommand` and the `ORDER_TAX_IDS_MAX`, `ORDER_TAX_ID_TYPE_MAX`, `ORDER_TAX_ID_VALUE_MAX`, `ORDER_META_MAX`, `ORDER_META_KEY_MAX` and `ORDER_LINE_SKU_MAX` constants (ADR-092).

  `@tallyui/pos`: the till sends a sale's tax ids, meta and edited catalogue SKU at order.create 12 (`INFORMATIONAL_EXTRAS_ORDER_CREATE_VERSION`, now `ORDER_CREATE_MAX_VERSION`) only when the store's cap allows it, and `pos_orders` goes to schema 18 (identity migration, one-way like 17) to store them and `attentionHandledFor`. `markAttentionHandled(orders, orderId)` marks a refused or warned order handled, and `needsAttention` leaves it out until a requeue gives it a new command id.

- 0eb7640: order.create version 9 (#790): `OrderCreateCoupon.lines` (`OrderCreateCouponLine`) carries each coupon's share of each line. `SUPPORTED_ORDER_CREATE_VERSIONS` adds 9, `precheckCommand`, `payloadShapeErrors` and `payloadBoundErrors` check it (docs/contract/order-create-v9.md), and version 9 needs no `taxAddress`.
- f5a739f: `order.reopen` version 1 (ADR-090), an online command that reopens a store order for editing. `@tallyui/core` adds the envelope, payload and result types, `reopenPayloadErrors` (the strict shape check), the `order.reopen` type in `validateBatch`, an optional `orderReopen` list in `precheckCommand`, the `reopen` result in `parseCommandResult`, the refusal codes (`payment_in_motion`, `order_state`, `revision_conflict`, `forbidden`), `SUPPORTED_ORDER_REOPEN_VERSIONS` and the `orderReopen` capability from `/tally/v1/info`. Nothing sends it yet.
- 3b25108: `order.update` v1 (ADR-090): the contract for sending a reopened sale's whole new state. Types, a payload shape check (`updatePayloadErrors`), store ids on kept lines, fees and shipping (`storeLineId`) and on payments (`paymentId`), precheck, the `orderUpdate` capability and `SUPPORTED_ORDER_UPDATE_VERSIONS`. Nothing sends it yet.
- 7a6075b: `@tallyui/core` adds the `ProductTerm` type and an optional `getTerms` product trait, so a connector can report a product's terms (facet values, tags, brands) each in its group; without it a product has no terms.
  `@tallyui/pos` adds `productTerms`, `listTermGroups` (each group and term once, sorted by name like `listCategories`) and `hasTerm`.
- 2cb63cb: ServerCapabilities.receiptEmail: parseInfoCapabilities reads `/tally/v1/info`'s `receiptEmail: { v: n }` (a safe integer above 0); a malformed value is left out with one warning.
- 6e191c9: New exports the platform apps copied before: `deriveSessionFigures` and `deriveVariance` on `@tallyui/core`'s browser-safe main entry; `tenderLabel` and a new `syncStatusQuiet` predicate (true when `SyncStatus` would show only "Sales are up to date.") on `@tallyui/components`.
- 2bdae98: Adds an optional, online `closures` connector surface (ADR-093): read the store's Z closures, append a recount and record a reprint. `Correction` and `ApproverCredentials` move to core (pos and the Woo connector re-export them); `Correction` gains `late_refund`, which `deriveSettled` counts on the refund side. The Woo connector implements it for WCPOS 2.0.
- f51a692: A store order read now carries what a reopen needs to write the order back: the order's `revision`, an `id` on each fee, shipping line and payment record, and the recorded `taxStatus` on a fee or shipping line, a fee's `taxClass` and a shipping line's `methodId`. All new fields are optional. The WooCommerce connector fills them from the order resource and the WCPOS payment ledger.

  An order list page now leaves out an order the connector cannot read and counts it in `unreadable`, instead of failing the whole page. An order whose payment record the connector cannot read carries `paymentRecordUnreadable`.

- 28ba50e: StoreTaxRate gains optional `rules` for a backend's override-rate conditions.
- cc6f6cf: `StoreSettings` gains `preventOverselling` and `StockLevel` gains `backorders` (`no` | `notify` | `yes`). The WooCommerce connector reads the store's `prevent_overselling` and each product's and variation's `backorders`, which WCPOS v2's stock guard needs. The product schema goes to version 3, so a till resyncs its products once.
- 23a6813: `StoreSettings.moneyFormat` carries the store's own money format (core's `MoneyFormat`). The WooCommerce connector fills it from WCPOS's store row (currency position, thousand and decimal separators, decimals) and WooCommerce's currency symbol, so CAD reads `$`; pass it to `CurrencyProvider`'s `format`.

### Patch Changes

- e928f11: A display's check code is unique among its till's live pending pairings, and the in-memory reference server now rerolls only against that till.
- ac46fa5: The `DisplaySignalling` docs now say the till's `deviceId` is a bearer secret on some backends (ADR-085, #753): an implementation never logs it, puts it in an error, a response or a display's view, or returns it to another device. The pairing and display service options say the same.
- 61846d3: The tender pane offers every manual-capture payment method the host passes, records each as its wire method plus its own `methodId`, and labels ledger, takings and report rows with the method's title; takings and report rows key by kind and id (`legMethodId`), so two methods never merge. `takingsByMethod` returns an object with no prototype; read it with `Object.hasOwn`, not `hasOwnProperty`.
- c9201a2: Internal tidy: `precheckCommand` builds its rejections through one helper, core uses `OrderCreatePayload` internally (the deprecated `OrderCreatePayloadV3` alias stays exported), and the order.create version docs now list version 6. Behaviour unchanged.
- a171cf5: `precheckCommand` refuses an order.create 9 payload that carries a customer address without `taxAddress` (#790).

  The order outbox treats an `unsupported_version` downgrade that would not go strictly lower, or would stay above the store's cap, as a terminal rejection instead of resending (#790).

## 3.20.1

## 3.20.0

### Minor Changes

- 749894f: `StoreOrderPage` gains an optional `total`, every order the query matches, and the WooCommerce connector fills it from `X-WP-Total`, for v2's "Showing N of M" (#769).
- 5f3475b: `StoreSettings` gains `taxClasses`, each tax class's slug and display name, and the WooCommerce connector fills it from `taxes/classes`, so a renamed class shows its WooCommerce name (#770).

## 3.19.0

### Minor Changes

- a3387fc: Customers carry an optional `createdAt`, and the optional connector method `searchCustomersPage` returns a page of a customer search with the store's total (`CustomerPage`); the WooCommerce connector fills both, from `date_created_gmt` and the `X-WP-Total` header (#680).
- 1af7329: The second-device customer display's signalling seam (ADR-085 U2, #684, #705). `TallyConnector.displaySignalling` is an optional `DisplaySignalling`: a till side (mint a code, list pending claims with their check codes, confirm or decline, list and forget displays, a signal mailbox, the snapshot post) under a cashier session holding `customer_display.pair` (`DISPLAY_PAIR_CAPABILITY`), and a display side (claim, collect the token once, its own mailbox, the snapshot read) gated by the display's token. Every refusal is a `DisplaySignallingError`. `ServerCapabilities.customerDisplay` carries `/tally/v1/info`'s display advertisement, read by `parseDisplayAdvertisement` with `DEFAULT_ICE_SERVERS`. `rateLimitSource` keys failed claims per source (IPv6 by /64). `@tallyui/core/server` adds `createMemoryDisplaySignalling`, an in-memory reference server, and `displaySignallingContract`, the shared suite each plugin's connector runs against its own routes through a `DisplaySignallingHarness`.
- 434c143: order.create version 8 taxes a sale on the customer's address (#722, step 2). Version 8 is version 7 plus `payload.taxAddress` (`'billing'` or `'shipping'`, the address the till matched the rates against) and the customer's `billing` and `shipping` addresses. A till sends 8 only when a sale was taxed on one of the customer's addresses, and never downgrades such a sale: capped below 8, `toOrderCreateEnvelope` throws `UnsupportedOrderVersionError(8, cap)` and the outbox sends it at 8, never at a version whose server would tax it on the base. A sale taxed on the base sends the same bytes as before. The server precheck refuses `taxAddress` or customer addresses below 8, and 8 without `taxAddress`.

  `@tallyui/pos`: `saleTaxContexts(settings, { orderCreateVersion })` re-matches rates by the customer's address only from order.create 8 (`TAX_ADDRESS_ORDER_CREATE_VERSION`); without the option, or below 8, every customer gets the store's context. `finalizeOrder` takes `taxLocation` and stores the tax address with the customer's addresses. `useSale` refuses a customer whose rates differ from the sale's once tender has begun (`CUSTOMER_RETAX_REFUSED`), telling the cashier to cancel the payment and change the customer in the cart, or start a new order. This is an interim: #759 re-taxes the sale on a customer change, as WCPOS v2 does. `pos_orders` moves to schema 12; its migration is the identity, and a schema-11 till opening a schema-12 store finds no orders.

  `@tallyui/connector-woocommerce`: `wooStoreSettings` fills `taxRateTable` whenever the store has a base address and advertises order.create 8 where it advertised 7. `toWooOrderPayload` sends a version-8 sale's tax address as WCPOS's `_woocommerce_pos_tax_based_on` meta, with the customer's billing and shipping addresses.

- a15835f: `ListOrdersQuery` takes v2's order-history filters (#721): `status`, `customerId`, `cashierId`, `registerId`, `paymentMethod`, `storeId`, `createdVia` and `dateRange` (`after` and `before` as ISO 8601 UTC instants ending in `Z`). A connector lists the fields its `listOrders` honours in the new optional `TallyConnector.orderFilters` and maps each its own way; any other set field is refused with `UnsupportedOrderFilterError` (`code: 'unsupported_order_filter'`, `fields`), which `assertOrderFiltersSupported` gives. Also exports `OrderFilterField`, `ORDER_FILTER_FIELDS`, `orderFilterFields` and `assertOrderDateRange`.
- f819768: `receiptTemplates()` lists the store's renderable print templates; WooCommerce reads them from the WCPOS templates route and labels them with the `wcpos` data model.
- 2e691f2: `OrderBuilder.setCoupons` takes a store-priced coupon context (`StorePricedCouponContext`): the store's per-line amounts come off the lines in any rounding mode, `Order.coupons` and `display.coupons` carry each code's share of the settlement totals, and `couponPricesStale` flags an order changed since the store priced it, which `finalizeOrder` refuses; `couponPricingBasis` gives what the prices depend on. `parseInfoCapabilities` reads `coupons: true` from `/tally/v1/info` (#709).
- 3a6eb07: `SyncContext` takes an optional `fetch`, resolved per request and defaulting to `globalThis.fetch`, so a host can pass a wrapper such as `meteredFetch` to count requests.
  The WooCommerce connector sends every pull, reconcile, settings, payment-methods, receipt-templates and customers request through `context.fetch` when it is set.
- 41aa864: WooCommerce's tax location, the pure pieces (#722). `woocommerceTax.orderTaxLocation(base, taxBasedOn, order?)` resolves the address an order is taxed by, as `WC_Abstract_Order::get_tax_location()` does: `shipping` falls back to billing and then to the shop base, `billing` to the shop base, and the order's `_woocommerce_pos_tax_based_on` (`TAX_BASED_ON_META_KEY`) overrides the store's basis when valid; `normalizeTaxBasedOn` turns anything else into `base`. `StoreSettings` gains three optional fields a connector fills: `taxBasedOn`, `baseTaxAddress` and `taxRateTable` (the unfiltered WooCommerce rate table). `taxSettingsForLocation(settings, location)` in `@tallyui/pos` re-derives `taxRates` and `taxRatesPpm` for an address from `taxRateTable` (a class's ppm includes compound rates; a class with no matching rate is 0), and returns the settings unchanged when there is no table. Nothing uses them yet.

## 3.18.0

### Minor Changes

- 455c39f: `StoreSettings` gains an optional `allTaxRates`: every tax rate the store defines, with where it applies, for an app's "View all tax rates" table (`StoreTaxRate`, `StoreTaxRateLocation`). The WooCommerce connector fills it from the `/taxes` rates it already reads; the filtered `taxRates` and `taxRatesPpm` the cart uses are unchanged (#669).

## 3.17.0

## 3.16.0

## 3.15.0

### Minor Changes

- c2319ab: Fixes the connectivity label and the update-required latch from 3.14.0.

  - **`noResponse`** (`@tallyui/core`, new): a connector tags its fetch rejections with `fetch(url, init).catch(noResponse)`, so that the neutral rule reads them as offline. A bare `TypeError` no longer counts as offline, since our own code throws those too; a platform network code such as `ECONNREFUSED`, on the error or its `cause`, still does.
  - **Any answer from the store ends offline:** an error with a numeric `status`, such as a 401 or a 404, shows the store is reachable.
  - **The latch holds a push without dropping it.** While it is set, the pull returns empty pages and a push waits, with one error per latch and no retries, and neither calls the store. A push already in flight finishes and is not sent again. `resetUpdateRequired()` re-probes: the pull asks the store again and held writes go in order.
  - **A pause no longer loses or doubles a push** that is held, in flight or waiting to retry. The push waits, before and after the send, until the replication starts again. `startReplication` now retries a failed push itself, still with one error per failed attempt, so a pause during that wait loses no rows. This includes the pause after a sign-in error on the pull. Only a cancel ends the wait.

  Known limit: if a paused replication is cancelled after its rows were sent, the next replication sends them again, because RxDB never recorded them.

## 3.14.0

### Minor Changes

- c2319ab: Adds a connectivity label and an update-required latch.

  - **`classifyFailure()`:** a connector may map its own request failures to `offline`, `degraded` or an update-required refusal with this optional method. A connector without it gets a neutral rule: no response is offline, and a timeout or a 5xx is degraded.
  - **`createConnectivityTracker`** (`@tallyui/database`) turns request outcomes into a label for the UI. After 30 seconds of failures it reads `offline` or `degraded`, and it goes back to `online` on the first success. The label only reports: being offline or degraded does not stop replication.
  - **The update-required latch** is the only thing that holds sync. While it is set, `startReplication` neither pulls nor pushes, so unsent writes wait in the queue. It stays set until `resetUpdateRequired()` is called.

## 3.13.0

### Minor Changes

- 73387ab: Adds cashier permissions: a connector may describe the signed-in cashier with an optional `cashier()` that returns neutral permissions (`viewReports`, `manageClosures`, `approveVariance`, `refund`, `discount`). In `@tallyui/pos`, `can()` and the `useCashier` hook read them and give the blind-count flag and a Reports gate; a connector without `cashier()` still allows everything, as before.
- 0bf0072: Add an optional, online-only `updateCustomer(context, id, patch)` connector method with a `CustomerPatch` type, and let `Customer` and `CustomerInput` carry billing and shipping addresses (`CustomerAddress`) and tax ids (`CustomerTaxId`).
- 135eda4: `CustomerServiceError` now has an optional `status`: the HTTP status the store answered with, or undefined when no response came. The WooCommerce, Medusa and Vendure connectors set it, so a retry can check the status instead of parsing the message.
- 7e12633: Core now describes a payment method in a backend-neutral way (`PaymentMethodDescriptor`), and a connector may list its methods with an optional `paymentMethods()`. A connector without it still offers cash and the card terminal, through `defaultPaymentMethods()` and `paymentMethodOf()`.
- c31eef8: Add the core types for register contract 3 (ADR-082): `ServerCapabilities.registerApproval` (the store's approval threshold, read from `/tally/v1/info`), an optional opaque `approval` on the closure payload, and the `register_approval_required` and `register_approval_invalid` conflict codes with their data types.
- 9f04b1b: Connectors can now offer the store's register directory through an optional `listRegisters`, which returns each register's id, name, default float and expected close time. `@tallyui/pos` adds `suggestFloat`, which suggests a register's opening float: its default float, else the cash counted at the last close.
- 80c7a6b: A cashier can now add a note to a sale with `useSale().setNote()`; it is kept when the sale is parked and resumed, and cleared by a new sale. The note is sent to the store as `order.create` version 7, only to servers that advertise version 7 (ADR-083).

### Patch Changes

- dfda46e: `SUPPORTED_ORDER_CREATE_VERSIONS` now lists versions 5 and 6, which the till already sends. A new test keeps it in step with the order.create envelope's version type.

## 3.12.0

### Minor Changes

- b1397a3: `OrderCreateLine` takes `anyAttributes`, the names of the attributes the cashier picked for a variant's "Any" option groups. It is a version-6 field, checked by the precheck and the shape check (#495).
- e32dda1: Order history and reprint (G7, ADR-081). `TallyConnector` gains optional `listOrders` and `getOrders`, which read the store's orders online as `StoreOrder`s, with the store's line ids and prior refunds; a connector without them is unchanged. The WooCommerce connector implements both over WCPOS `wcpos/v2/orders`. `@tallyui/pos` adds `buildReceiptDataFromPosOrder` and `buildReceiptDataFromStoreOrder`, which build a receipt marked as a reprint (`fiscal.is_reprint`, `reprint_count`) from a stored order, and `Receipt` takes a prebuilt `receipt` and a `doneLabel`.

## 3.11.0

### Patch Changes

- 916055f: Remove an unused type import. No behaviour change.
- 1cebe19: Drop dead re-exports from internal modules. The package entry points export the same names as before.

## 3.10.0

> **Storage, one way: `pos_orders` moves from schema version 8 to 9.** Every stored order is kept byte for byte, but a till that goes back to a build on version 8 shows no orders and sends none of its pending ones until it is upgraded again. Nothing is deleted.

### Minor Changes

- 38d3032: A coupon sale is sent as `order.create` version 6 (#501, ADR-077 step d4a). No app passes a coupon source yet, so nothing changes for a cashier.
  - Version 6 is version 5 plus the order's `coupons` (`code`, `couponId`, `discountMinor`, `discountTaxMinor`), each line's `regularUnitPriceMinor` and `attributes` when stored, and the receipt's `display.coupons`. `precheckCommand` accepts it, refuses those fields below version 6, and checks that each receipt coupon row names a coupon in the payload, once.
  - In version 6, `subtotalMinor` and `taxMinor` are net of the coupons, and the top-level `discountMinor` still sums only the lines' discounts.
  - `CommandRejectionCode` gains `coupon_invalid` (with `OrderCreateCouponInvalidData`: `storeCode`, `couponCode`) and `total_mismatch` (with `OrderCreateTotalMismatchData`).
  - Only a coupon sale goes as 6. A sale without coupons is sent as before, byte for byte, whatever the store advertises.
  - A coupon sale never goes below 6: `useSale` offers coupons only when the store also accepts version 6, `finalizeOrder` refuses a coupon sale to a store below 6, and the outbox keeps a coupon sale at 6 after an `unsupported_version` answer, so an older store refuses it instead of receiving it without its coupons.
  - The till's highest `order.create` version (`ORDER_CREATE_MAX_VERSION` in `@tallyui/pos`'s command module, not exported from the package) is 6, and a test pins it to `pos_orders`' `sentVersion` and `downgradedFrom` maxima.

### Patch Changes

- f50fca2: `CatalogueReconcileAdapter.enqueue` entries may carry `refreshOnly`.

## 3.9.2

### Patch Changes

- fc37285: `@tallyui/pos` no longer imports from `@tallyui/core/server`, whose barrel reaches `node:crypto`. Browser bundlers such as Expo Snack could not build `@tallyui/pos`, and so `@tallyui/components`, because of it. `parseCommandResult` and `CommandResultError` are now exported from `@tallyui/core` as well as from `@tallyui/core/server`, and pos imports them from there. CI now checks that no browser-facing package's dist reaches `@tallyui/core/server` or a Node built-in.

## 3.9.1

## 3.9.0

### Minor Changes

- 39a4583: `@tallyui/core` exports the WooCommerce coupon engine as `woocommerceCoupons` (#501, ADR-077 phase b), next to `woocommerceTax`. It has `recalculateCoupons`, `validateCoupon`, `toCouponConfigs` and `enrichCategoriesWithAncestors`, with their input, result and rejection types. Nothing in TallyUI calls it yet; the sale builder will in phase (d).
- 3e2245a: `order.refund` version 1 (ADR-080), an online refund command on the command channel. `@tallyui/core` adds the envelope and payload types, `refundPayloadErrors` (the strict shape check), the `order.refund` type in `validateBatch`, an optional `orderRefund` list in `precheckCommand`, the `refund` result in `parseCommandResult`, the refusal codes (`nothing_to_refund`, `quantity_exceeds`, `amount_mismatch`, `order_state`, `not_till_order`, `forbidden`, `no_open_session`), the `orderRefund` capability from `/tally/v1/info`, and refunds in `deriveSessionFigures`: a session's expected figures fall by the refunds it made, and it returns `refundsTotalMinor` when refunds are passed (callers that pass none get the same result as before). `@tallyui/pos` adds `sendOrderRefund(transport, envelope)`, which sends one refund and never queues it. `@tallyui/connector-vendure`'s `getVendureOrder` also reads each line's placed quantity and prorated prices and each refund's amounts and metadata, and `vendureRefundable(order)` computes what is left to refund.
- a3dc028: The order builder can apply WooCommerce coupons (#501, ADR-077 step d1). `createOrderBuilder` takes an optional `couponContext` (the coupon configs, product categories and the store's sequential-discount setting), and `setCoupons(codes)` replays the codes through the ported engine on a WooCommerce tax context. The order then carries `coupons` (`{ code, discountMinor, discountTaxMinor }`), its lines and totals are the post-coupon figures, and `display.coupons` shows one row per coupon while the display lines keep their pre-coupon amounts. Codes are trimmed, lower-cased and deduplicated. An unknown code, or one that excludes sale items, throws a `RangeError`. Other tax contexts ignore the codes. Drafts do not save coupons yet (step d2), and `useSale` does not expose them yet (step d3). `@tallyui/core` also exports `woocommerceCoupons.calculateOrderTotals` and `StoreSettings.calcDiscountsSequentially`, which the WooCommerce connector now reads from the store's settings.
- 006cfb2: `ServerCapabilities` gains an optional `coupons` (#501, ADR-077 ruling R3). Absent means the store does not accept an order's coupons. The WooCommerce connector's `readWooCapabilities` now also reads `GET wcpos/v2/site`. `coupons` is true only when its `wcpos_version` is woocommerce-pos 1.9.0 or later; every unclear or failed read gives false. `orderCreate` is decided as before. Nothing reads `coupons` yet.
- 19093c2: The WooCommerce connector now has a `coupons` collection (#500, ADR-077 amendment 2). Its only source is a catalogue reconcile over the store's published coupons. Each coupon's fingerprint is `date_modified_gmt|usage_count|used_by`, because using a coupon does not move its modified time. A coupon whose fingerprint differs is refetched by id. A draft arrives deleted. A coupon that is trashed or no longer published is removed only after the store confirms it by id. `TallyConnector.reconcile` gains an optional `coupons` key. A connector without it has no coupons. Nothing reads the collection yet, and no app starts the coupons reconcile yet.

### Patch Changes

- c1bf800: Every exports entry gains a `default` condition so CommonJS and `require`-condition resolvers (Node `require`, webpack, Snack's bundler) resolve the packages; `smoke:pack` checks `require.resolve` for every entry.

## 3.8.0

### Minor Changes

- 6158b2a: Variation attributes through the product traits (#494). Core adds `VariantSummary.options` (the variant's value in each option group, keyed by group name; a group the variant accepts any value of has no key), the `VariantOptionGroup` type and the optional `ProductTraits.getVariantOptions` (the option groups in the backend's display order). The WooCommerce connector implements both: groups are the parent's attributes with `variation: true`, by `position`, with an `id` only for global attributes; replication now keeps each variation attribute's numeric `id`. Additive: no schema change, and variations stored before this release gain the id when they are next pulled.

## 3.7.1

## 3.7.0

## 3.6.0

### Minor Changes

- 2894a59: App and plugin authors can use the register v2 contract (ADR-078): optional open fields `deviceName` and `supersedes`, optional result fields `session.openedAt`, `session.openingFloatMinor`, `resumed` and `superseded`, the `superseded` session status, conflict codes `register_session_superseded` and `register_supersede_forbidden`, error-data types `RegisterSessionAlreadyOpenData` and `RegisterSessionSupersededData`, and the `register_session_unknown` order warning. Payload shape checks and warning readers support these fields; the till does not send v2 yet.

## 3.5.3

## 3.5.2

## 3.5.1

## 3.5.0

### Minor Changes

- a5b432e: Products report flat categories with string ids through the new optional `getCategories` trait (WooCommerce and Medusa categories, Vendure collections, Shopify product type). `@tallyui/pos` adds `productCategories`, `listCategories` and `inCategory`, which fall back to `getCategoryNames` for connectors without the trait.

## 3.4.0

## 3.3.0

### Minor Changes

- 820b8c2: `order.create` version 5 (ADR-075): fees, shipping and custom lines in the command types, with `precheckCommand` and the payload, bounds and fiscal-figure checks; v5 fields are refused below version 5.
- 585af9b: `woocommerceTax`: WooCommerce tax primitives ported from WCPOS's order-math (MIT): `calculateTaxes` (compound, priority order, PHP rounding), `filterTaxRates` (address matching), and the rounding and tax-class helpers, for the WooCommerce connector (ADR-076).
- 71be352: A `woocommerce` tax strategy (ADR-076): several rates per class with priority and compound tax, and WooCommerce's per-rate per-line rounding (or at subtotal), through `StoreSettings.taxRates` and `TaxContext.getTaxRates`; other strategies are unchanged.

### Patch Changes

- fcace3b: `ServerCapabilities.lineTax` and `parseLineTax`: a store's `/tally/v1/info` says whether it accepts tax-free and tax-classed fees, shipping and custom lines (order.create 5).
- 9f7cffe: A WooCommerce order can carry several payments when the store's plugin records the list
  (`order_payments_list`): the primary tender names the payment method and `_woocommerce_pos_payments` keeps all of
  them. `ServerCapabilities.multiplePayments` tells the app whether to offer split tender. The connector also reports `lineTax: { none: true, classes: true }` itself, since WCPOS has no `/tally/v1/info`.
- c7aa412: Woo products carry `tax_class` and `tax_status` (schema version 2: a till resyncs its products once) through the `getTaxClass`/`getTaxStatus` traits. Core adds the optional `getTaxStatus` trait, which the cart and `addProduct` pass to the line.
- 611ce1c: The connector now reads the store's tax settings and capabilities (the WooCommerce tax strategy, ADR-076); `parseTaxRounding` accepts the `woocommerce` granularity.

## 3.2.1

## 3.2.0

## 3.1.1

### Patch Changes

- 63a7431: `TallyConnector` gains an optional `emailReceipt(context, orderId, email, { saveToBilling? })` for connectors that can email a store order's receipt (online only, not idempotent).

## 3.1.0

## 3.0.4

## 3.0.3

## 3.0.2

## 3.0.1

## 3.0.0

### Major Changes

- 668f71f: Breaking: `precheckCommand` now takes the server's own supported versions as a required second argument, `{ orderCreate, register }`, and checks against them; its `unsupported_version` message and `data` name the server's list, not core's (#297). Plugins MUST pass their supported versions: `precheckCommand(envelope, { orderCreate: [1, 2, 3], register: [1] })`; an empty list throws a `TypeError`. This is part of 3.0.0's breaking changes and adds no extra major. `SUPPORTED_ORDER_CREATE_VERSIONS` and `SUPPORTED_REGISTER_VERSIONS` stay exported as the till's capability (what `toOrderCreateEnvelope` can produce), not what a server supports.

### Minor Changes

- 4de75c2: A batch over 50 commands is answered `413` with `{ code: 'batch_too_large', maxCommands: 50, message: 'At most 50 commands are allowed' }`, never `400` (ADR-038, Front desk ruling 18): `@tallyui/core/server`'s `validateBatch` returns that `body` on its `413` failure so plugins send it as is. `@tallyui/core/server` now also exports `MAX_COMMANDS_PER_BATCH`, and `@tallyui/core` and `@tallyui/core/server` export the `BatchTooLargeBody` type.
- 894b6ae: **One catalogue reconcile runner** replaces the id and fingerprint reconcile runners (#248, part A). `startIdReconcile` and `startFingerprintReconcile` remain as thin wrappers with their options and results.

  - **`startCatalogueReconcile` (new)** compares the backend's product listing with the till in one pass and hands what differs to the collection's pull. It:
    - stays within a request budget (30 a minute by default) instead of a page cap, so large catalogues never truncate;
    - keeps its daily gate and a resume cursor in RxDB local documents, so it does not run on every start, and it resumes after an interruption;
    - deletes only in an uninterrupted pass, and only what the connector confirms gone. The mass-delete brake is checked on the candidates _before_ the connector is asked, and the connector is asked in chunks (`confirmChunk`, default 100), each within the budget;
    - stops or skips by `errorKind`;
    - logs what it did through an optional `log` callback.
  - **Behaviour changes for the existing runners:**
    - there is no pass 5 s after every start: the daily gate is checked at the start delay and then hourly;
    - `maxPages` is ignored;
    - requests are paced by the budget;
    - differences are refetched page by page;
    - apps that run more than one runner on the same collection pass a distinct `stateId`.
  - **`createReconcileFeed`:**
    - it takes an optional `key` to match fetched documents by the local primary key, so it works where `doc.id` is not the primary key; `fetchByIds` then receives the queued entries;
    - a `tombstone` entry is deleted without a fetch;
    - a fetched document keeps a `_deleted` the connector set.
  - **`@tallyui/core`** adds `CatalogueReconcileAdapter` and `TallyConnector.reconcile.catalogue`.
  - **Connector collections** enable RxDB local documents.

- 04905ef: `Catalogue` now applies the provider's reconciled stock overlay itself (tiles, search and the variant chooser agree), and `useStockOverlaid` and `useStockOverlayAsOf` are new.
- faa7cda: Expose ConnectorUnauthorizedError for expired or rejected stored credentials in Vendure and Medusa requests.
- 9f34416: `@tallyui/core/server` adds the batch envelope check, the per-command version pre-check, the supported versions, `totalWarnings` and `parseCommandResult` (throwing `CommandResultError`), byte-identical to the medusapos plugin's.
- fb57e1d: `@tallyui/core/server` adds the register payload check (`registerPayloadErrors`), the expected-cash derivation (`deriveSessionFigures`, `deriveVariance`) and the register conflict codes (`RegisterConflictCode`, `RegisterOutcome`), byte-identical to the medusapos plugin's.
- 898e98b: Add `@tallyui/core/server`, the plugins' shared contract: money, fingerprint, the `order.create` payload shape and fiscal figures, byte-identical to the medusapos plugin's.
- 75c5dce: `@tallyui/core/server`'s envelope types now admit register commands and any validated version, and it exports `BatchOutcome` with `inProgressOutcome` and `transientOutcome`. It also exports `CommandRejectionCode` and `platformErrorResult` (a new `platform_error` code).
- ba63f04: `CommandWarning` gains `{ code: 'customer_ignored'; customerId: string }` (#266): a sale whose `customerId` doesn't resolve is kept as a guest sale. `knownWarnings` keeps it and `parseCommandResult` accepts it when `customerId` is 1 to 64 characters; the orders list renders it.
- 0d04d13: Add neutral Customer, CustomerInput and CustomerServiceError exports and optional online-only customer search, create and get connector methods.

  Implement customer search, create and get for Medusa's admin-user connector.

- 78d324e: Add useSale.setCustomer and ReceiptData.header.customer, customerTraits, CustomerPicker, generic CustomerSelect/CustomerCard with traits overrides, CustomerForm.showAddress, and the receipt's customer line.

  CustomerSelect rows are now pressable, so choosing a result works on the web (it previously did nothing).

- 7fee0c1: A WooCommerce product whose uuid changed in the store is replaced on the till in one pass (#331). The till delivers it under its new uuid and removes the old copy. Before this fix, it removed the old copy and dropped the new one, so the product was missing until the next daily check, and it was removed without the usual by-id check.

  - **The reconcile feed:** when an entry that has a local copy is fetched back under a different primary key but the same remote id, the feed delivers that document as well as removing the old copy.
  - **`combinePullAdapters`** takes an optional `key` for resolving duplicates across its sub-adapters. It defaults to `doc.id`, as before. WooCommerce passes the uuid (its primary key): two documents that share a store id, such as a product's new copy and its old copy's removal, must both reach the collection.

- 24b74fd: `CommandWarning` gains `{ code: 'figures_mismatch'; fields: Array<{ field: 'subtotalMinor' | 'taxMinor' | 'discountMinor' | (string & {}); tillMinor: number; serverMinor: number }> }` (#257): one warning per sale listing each of the till's figures that differs from the server's own computation. `parseCommandResult` accepts it when `fields` is non-empty, each `field` is one of the three names with none repeated, and each entry's two values are different safe integers. `knownWarnings` applies the same rules but keeps a field name it doesn't know (any non-empty string), since a newer store may send one; the orders list renders it, an unknown field by its raw name.
- eb5a032: A `/tally/v1/info` answer that says nothing about the store no longer means the default tax rounding (a follow-up to #339).

  - **Unknown:** a 2xx that is not JSON, and a `taxRounding` value that is present but malformed, now read as "unknown" (`undefined`), like a network failure or a 5xx. The till's store settings wait and retry instead of selling on a guessed rounding.
  - **Unchanged:** a 404 still means an older plugin (`orderCreate: 1`, the default rounding), and so does a well-formed body with no `taxRounding` key.
  - **Type change:** `parseInfoCapabilities` now returns `ServerCapabilities | undefined`. It is `undefined` when the body carries a malformed `taxRounding`.

- 54ee98a: `@tallyui/core/server` adds the `internal_error` rejection code and `internalErrorResult`.
- 27d736e: `CommandWarning` gains `bridgeMinor` on `total_mismatch` and a new `tax_rate_mismatch` code, and the till now ignores warning codes it doesn't know (`knownWarnings`), instead of showing them as a store total.
- e59ebec: Each line is taxed at its product's tax class, not the store's default (#288). `ProductTraits` gains an optional `getTaxClass(doc, variantId?)`, the backend's tax class id, a key of `StoreSettings.taxRatesPpm`. `addProduct` and `addEntryToCart` pass it to `addLine` through the new `AddLineInput.taxClass`, which the tax context resolves; a connector without the accessor is unchanged (the default rate). `TaxProvider` taxes a class with no rate at the default rate and warns once per class through the new `taxLogger`. connector-vendure replicates each variant's `taxCategory { id }` and implements the accessor, and its store settings give every tax category with no enabled rate in the default zone an explicit 0 rate, as Vendure charges; its product schema goes to version 2, so the products collection is dropped and downloaded again on the first sync after the upgrade.
- 2ecaa36: A replication adapter can set `pull.batchSize`, and the Medusa connector pulls 500 products per page.
- 901fa66: Add `order.create` envelope version 3, its display and tax-rate wire types, and the payload's `sessionId` and customer reference.

  At capability 3, `finalizeOrder` copies the receipt's `display` and `taxByRate` into the sale. Version 3 sends those figures and the sale's session (stamped or late) as `sessionId`. Older orders keep their existing envelope version.

  Move `pos_orders` to schema version 3 with a `sessionId` index and the optional `sentVersion` and `downgradedFrom` fields (declared for the outbox's version fallback, not yet written). Apps must open `pos_orders` with `addPosOrderCollection`, which migrates it.

- bf2d805: `order.create` version 4 (#286): every `discountMinor`, the order's and each line's, is tax-exclusive, so their sum still holds. Core accepts version 4 with version 3's fields. The till's envelope builder (`toOrderCreateEnvelope`) produces version 4 when capped at 4 or more and the order's `sentVersion` doesn't hold it lower. The till doesn't send version 4 yet: the outbox doesn't pass the server's max, so it still sends version 3 or lower with the same figures, byte-identical.
- ca0beac: Fall back to the server's supported order.create version while preserving stored fiscal figures and command IDs. Record the sent version and downgrade in the order audit, and expose command error details.
- af623c9: The order.create string lengths move from `payloadShapeErrors` to the new `payloadBoundErrors`, which `precheckCommand` calls after the replay lookup, so an applied order resent with a long title replays as `duplicate`; `payloadShapeErrors` keeps the types, the `customerId` and `sessionId` bounds and the NUL check. `useSale` applies a tender before logging a dropped reference, and `add()` refuses a product whose id or v3 tax code finalize would refuse; the tender's reference field caps at 255 characters. `finalizeOrder` now freezes the sent form (names and discount labels cut, an unsendable customer email or id left out) and `toOrderCreateEnvelope` sends the stored order unchanged, so every resend is byte-identical.
- ef2f64e: The shared order.create shape check bounds string lengths and refuses NUL, and so does the v3 fiscal-figures check for its display and tax-code strings. The till cuts long names when it stores the order, refuses over-long pass-through references at finalize (and a payment reference as it's entered), refuses a searched or parked customer whose email or id the server would refuse, and validates the customer email at entry. Tills should ship this clamp before plugins adopt the new bounds, so no till sends a sale the server would now refuse.
- 457162d: **One reconcile feed per store session** (#307, a release gate). The WooCommerce and Medusa reconcile feeds were module-level singletons, so after a store switch in one runtime, store A's queued tombstones and refetches could reach store B's database.

  - **New factories.** `createWooCommerceConnector()`, `createMedusaConnector()` and `createMedusaAdminUserConnector()` each build their own feed; `createVendureConnector(options)` already did. **Build a connector per store session**, anew on each sign-in or store change.
  - **Deprecated exports.** `woocommerceConnector`, `medusaConnector`, `medusaAdminUserConnector` and `vendureConnector` are deprecated: one instance for the whole app can leak queued reconcile work across stores. **They are removed in 4.0.**
  - **A development warning.** `startReplication` warns once when the same adapter object replicates into two collections at once.
  - **Refetch budget by requests.** `refetchBatchSize` on the reconcile adapters makes a page that enqueues `n` refetches take `ceil(n / refetchBatchSize)` request-budget slots (WooCommerce 100, Medusa 100, Vendure 1,000).
  - **WooCommerce 426 errors.** A foreign (non-WCPOS) 426 keeps the store's `code` beside its message, and the message is capped at 200 characters.

- 222543b: Add `RegisterCommandType`, `RegisterCommandEnvelope` and `AnyCommandEnvelope`, register payloads and results, and the register server capability. `CommandType` and `CommandEnvelope` are unchanged.

  Record the local `register_commands` ledger through `reconcileRegisterCommands`, gated in `useRegisterSession` by its new `commands` and `capabilities` options. Commands are recorded but not sent. Medusa reads the `register` contract.

- 8141c1c: Guard register commands, movement reasons and register ids, exporting RegisterMovementReasonError and RegisterIdInvalidError. Harden register outbox result handling and batch limits.

  Make CommandBatchRequest generic while preserving its existing default envelope type.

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

- 5ed6281: The till computes tax with the store's rounding strategy (#287, ADR-071). `ServerCapabilities` gains `taxRounding` (core exports `TaxRounding`): `per_order`, `per_line_items` or `per_rate_group_items`, each with `half_away_from_zero` or `half_up`, or `custom`. Absent, and `custom`, mean today's `per_order` with half away from zero. `TaxProvider` takes `rounding` and `rateCodes` (tax class → the backend's rate name, for `per_rate_group_items`); the order records the strategy as `taxRounding`, and `taxLinesByRate` takes it as a fourth argument. The algorithms are in `docs/contract/field-kinds.md`.
- 5a204a9: `StoreSettings` gains a derived `taxRounding`. `useStoreSettings` fills it from the context's capabilities, or else from one read of the connector's `capabilities()` made before the settings are ready, so each sign-in emits the settings once with the rounding known and no later change holds a sale; a failed read or a connector without `capabilities` gives the default rounding. `taxProviderProps` passes it to `TaxProvider` as `rounding`, so the till rounds tax like the store with no app code (#324). `custom` passes no rounding, and an explicit `rounding` prop still wins.
- 7d1bc98: Add `parseTaxRounding` and `parseInfoCapabilities`, which read `/tally/v1/info` including its top-level `taxRounding` (#287). The Medusa connector's capability read now carries the store's `taxRounding`.
- 8cf3ea4: A till tells "sign in again" apart from "signed in, but not allowed" (found by the Medusa POS app's adoption).

  - **`ConnectorUnauthorizedError.status`** is now required, typed `401 | 403`, and set by meaning at every connector.
    - `401`: the credentials are not accepted, so sign in again. `code: 'unauthorized'`, fixed by the till.
    - `403`: the till is signed in but not allowed. `code: 'forbidden'`, fixed by the store.
    - Vendure answers a signed-out session with 403 too. Its connector checks who is signed in first, so a confirmed sign-out is always `401`.
  - **A 403 on the pull** gives the `forbidden` notice, never a sign-out. The pull retries on the store schedule and clears by itself once the store owner grants the permission. SyncStatus shows "Products aren't updating: your account isn't allowed to do this on this store." with "You can keep selling. Ask the store owner."
  - **The customer picker** shows "Your account isn't allowed to do this on this store. Ask the store owner." for a 403, instead of asking the cashier to sign in again.

- e15f389: The Vendure connector supplies its tax rate names, so a `per_rate_group_items` store groups a sale's tax the way Vendure does (#324). Apps no longer fetch the names themselves.

  - **`StoreSettings.taxRateCodes`** (core, optional): the backend's tax rate name per tax class, keyed like `taxRatesPpm`, including `default`.
  - **`vendureStoreSettings`** reads each rate's `name` in the tax-rate query it already runs, so no extra request is made. Only the rates `taxRatesPpm` uses count, and `default` follows the same default-category rule. `taxRateCodes` is left out when no names come back.
  - **`taxProviderProps(settings)`** passes `taxRateCodes` to `<TaxProvider>` as `rateCodes`.

- ddd9e85: The WooCommerce catalogue reconcile uses the WCPOS products fast path (#313). When `wcpos/v2/status` lists `products_id_fast_path` in `capabilities`, the whole catalogue is listed in one request (`per_page=-1`, `_fields=id,date_modified_gmt,stock_quantity,stock_status`) instead of pages of 100. A store that refuses it, or answers with something that is not a list, is listed page by page in the same pass.

  - **Keyed on the remote id:** both WooCommerce listings key on the numeric product id, never the till-local uuid.
  - **`CatalogueReconcileAdapter.matchKey`** (core, optional): an adapter whose listing carries no primary key declares how to match a local document. The catalogue runner indexes the local documents by it for each pass. Deletion is unchanged: `confirmGone`, then the mass-delete brake, by primary key.
  - **`remote` on the keyed reconcile feed** (core, optional): a listed product the till does not hold yet is matched back by its remote id, so it is delivered rather than dropped.

### Patch Changes

- 5c90aed: `parseCommandResult` now accepts a `total_mismatch`'s `bridgeMinor` and the `tax_rate_mismatch` warning code, so a plugin replaying a stored v3 result no longer fails. `knownWarnings` is lenient about a bad optional `bridgeMinor` (dropping just that field, not the whole warning) and about a non-array `warnings` value. `OrdersList`'s rounding line now reads "Store calculated …; a rounding line of … brought it to …". `Catalogue` keeps its input array's identity when the stock overlay changes nothing, and takes the latest of `lastStockCheckAt`, the provider's `stockOverlayAsOf` and `lastSyncedAt` for its "stock as of" time.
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

- c48e1dd: Store settings follow-ups to #339 and #341 (#340):

  - **A signed-out till is asked to sign in**, not shown "Retrying…". When the capabilities read fails with an error only the till can fix, `useStoreSettings` gives `error` without `nextRetryAt` and doesn't retry by itself, so the app prompts. That covers a till-class error (a 401, or a till that needs updating) and a `SignInError` with `code: 'invalid_credentials'`; any other sign-in error still waits and retries. Every other failure still waits and retries.
  - **A `/tally/v1/info` JSON body that isn't an object** (`null`, an array or a scalar) is unknown, not the default rounding.

- 1f4d0ab: `isStorageWorkerStartError` and `isStorageWorkerFailure` also recognise RxDB's RM1, a stale storage worker built on another RxDB version (for example a cached old worker after an upgrade), so apps show their reload advice for it. Both call the new `isRxdbRemoteVersionMismatch` in `@tallyui/core`, which recognises RM1 by structure only: an RxError's own `code`, or the remote storage's `could not create instance ` wrapping of an RxError's JSON. `@tallyui/storage-sqlite` now has `@tallyui/core` as a peer dependency.
- 3cf5452: Follow-ups to the 401/403 split (#345):

  - **Vendure:** a signed-in user missing a permission (confirmed by the session probe) is now `ConnectorUnauthorizedError` with `status: 403`, the `forbidden` notice, instead of a plain transient error.
  - **WooCommerce:** a 403 from the JWT-auth plugin (`jwt_auth_*`) reaches the till only with a valid token on WCPOS 1.10.0–1.10.7 (wcpos/woocommerce-pos#1863). It is now `WooPluginUpdateRequiredError` (`unsupported_store`, WCPOS 1.10.8): the store owner updates WCPOS, and the till is never sent into a sign-in loop.
  - **`ConnectorUnauthorizedError`:** only a 403 is `forbidden`. A caller that omits `status` gets `unauthorized`, as before 3.0.
  - **Docs:** the customer picker's `onError`, the replication guide's error classes, and the connector comments now say that only a 401 means sign in again.

## 3.0.0-next.2

### Patch Changes

- [#351](https://github.com/TallyUI/tallyui/pull/351) [`c48e1dd`](https://github.com/TallyUI/tallyui/commit/c48e1dd808622191fb97104ecd58cc8cde7dde0d) Thanks [@kilbot](https://github.com/kilbot)! - Store settings follow-ups to #339 and #341 (#340):

  - **A signed-out till is asked to sign in**, not shown "Retrying…". When the capabilities read fails with an error only the till can fix, `useStoreSettings` gives `error` without `nextRetryAt` and doesn't retry by itself, so the app prompts. That covers a till-class error (a 401, or a till that needs updating) and a `SignInError` with `code: 'invalid_credentials'`; any other sign-in error still waits and retries. Every other failure still waits and retries.
  - **A `/tally/v1/info` JSON body that isn't an object** (`null`, an array or a scalar) is unknown, not the default rounding.

- [#349](https://github.com/TallyUI/tallyui/pull/349) [`3cf5452`](https://github.com/TallyUI/tallyui/commit/3cf5452ba0f6a2f25e88c230201d0e0e68e2e5b5) Thanks [@kilbot](https://github.com/kilbot)! - Follow-ups to the 401/403 split (#345):

  - **Vendure:** a signed-in user missing a permission (confirmed by the session probe) is now `ConnectorUnauthorizedError` with `status: 403`, the `forbidden` notice, instead of a plain transient error.
  - **WooCommerce:** a 403 from the JWT-auth plugin (`jwt_auth_*`) reaches the till only with a valid token on WCPOS 1.10.0–1.10.7 (wcpos/woocommerce-pos#1863). It is now `WooPluginUpdateRequiredError` (`unsupported_store`, WCPOS 1.10.8): the store owner updates WCPOS, and the till is never sent into a sign-in loop.
  - **`ConnectorUnauthorizedError`:** only a 403 is `forbidden`. A caller that omits `status` gets `unauthorized`, as before 3.0.
  - **Docs:** the customer picker's `onError`, the replication guide's error classes, and the connector comments now say that only a 401 means sign in again.

## 3.0.0-next.1

### Minor Changes

- [#333](https://github.com/TallyUI/tallyui/pull/333) [`7fee0c1`](https://github.com/TallyUI/tallyui/commit/7fee0c19d57eb45130549101e5dd32cf593fdeea) Thanks [@kilbot](https://github.com/kilbot)! - A WooCommerce product whose uuid changed in the store is replaced on the till in one pass (#331). The till delivers it under its new uuid and removes the old copy. Before this fix, it removed the old copy and dropped the new one, so the product was missing until the next daily check, and it was removed without the usual by-id check.

  - **The reconcile feed:** when an entry that has a local copy is fetched back under a different primary key but the same remote id, the feed delivers that document as well as removing the old copy.
  - **`combinePullAdapters`** takes an optional `key` for resolving duplicates across its sub-adapters. It defaults to `doc.id`, as before. WooCommerce passes the uuid (its primary key): two documents that share a store id, such as a product's new copy and its old copy's removal, must both reach the collection.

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

- [#334](https://github.com/TallyUI/tallyui/pull/334) [`e15f389`](https://github.com/TallyUI/tallyui/commit/e15f389e077a535b06a65e00c3989e7a652d7990) Thanks [@kilbot](https://github.com/kilbot)! - The Vendure connector supplies its tax rate names, so a `per_rate_group_items` store groups a sale's tax the way Vendure does (#324). Apps no longer fetch the names themselves.

  - **`StoreSettings.taxRateCodes`** (core, optional): the backend's tax rate name per tax class, keyed like `taxRatesPpm`, including `default`.
  - **`vendureStoreSettings`** reads each rate's `name` in the tax-rate query it already runs, so no extra request is made. Only the rates `taxRatesPpm` uses count, and `default` follows the same default-category rule. `taxRateCodes` is left out when no names come back.
  - **`taxProviderProps(settings)`** passes `taxRateCodes` to `<TaxProvider>` as `rateCodes`.

- [#330](https://github.com/TallyUI/tallyui/pull/330) [`ddd9e85`](https://github.com/TallyUI/tallyui/commit/ddd9e85008f43e780cc0ee3754463eb7aa819a2a) Thanks [@kilbot](https://github.com/kilbot)! - The WooCommerce catalogue reconcile uses the WCPOS products fast path (#313). When `wcpos/v2/status` lists `products_id_fast_path` in `capabilities`, the whole catalogue is listed in one request (`per_page=-1`, `_fields=id,date_modified_gmt,stock_quantity,stock_status`) instead of pages of 100. A store that refuses it, or answers with something that is not a list, is listed page by page in the same pass.

  - **Keyed on the remote id:** both WooCommerce listings key on the numeric product id, never the till-local uuid.
  - **`CatalogueReconcileAdapter.matchKey`** (core, optional): an adapter whose listing carries no primary key declares how to match a local document. The catalogue runner indexes the local documents by it for each pass. Deletion is unchanged: `confirmGone`, then the mass-delete brake, by primary key.
  - **`remote` on the keyed reconcile feed** (core, optional): a listed product the till does not hold yet is matched back by its remote id, so it is delivered rather than dropped.

## 3.0.0-next.0

### Major Changes

- [#298](https://github.com/TallyUI/tallyui/pull/298) [`668f71f`](https://github.com/TallyUI/tallyui/commit/668f71f6cf06af4a41fe686e98546f25e2e191ee) Thanks [@kilbot](https://github.com/kilbot)! - Breaking: `precheckCommand` now takes the server's own supported versions as a required second argument, `{ orderCreate, register }`, and checks against them; its `unsupported_version` message and `data` name the server's list, not core's (#297). Plugins MUST pass their supported versions: `precheckCommand(envelope, { orderCreate: [1, 2, 3], register: [1] })`; an empty list throws a `TypeError`. This is part of 3.0.0's breaking changes and adds no extra major. `SUPPORTED_ORDER_CREATE_VERSIONS` and `SUPPORTED_REGISTER_VERSIONS` stay exported as the till's capability (what `toOrderCreateEnvelope` can produce), not what a server supports.

### Minor Changes

- [#249](https://github.com/TallyUI/tallyui/pull/249) [`4de75c2`](https://github.com/TallyUI/tallyui/commit/4de75c2e844d53fdbccd40c4ad4d4004a0641f57) Thanks [@kilbot](https://github.com/kilbot)! - A batch over 50 commands is answered `413` with `{ code: 'batch_too_large', maxCommands: 50, message: 'At most 50 commands are allowed' }`, never `400` (ADR-038, Front desk ruling 18): `@tallyui/core/server`'s `validateBatch` returns that `body` on its `413` failure so plugins send it as is. `@tallyui/core/server` now also exports `MAX_COMMANDS_PER_BATCH`, and `@tallyui/core` and `@tallyui/core/server` export the `BatchTooLargeBody` type.

- [#284](https://github.com/TallyUI/tallyui/pull/284) [`894b6ae`](https://github.com/TallyUI/tallyui/commit/894b6aec27fcc157e65e68fee1f8134ef201712f) Thanks [@kilbot](https://github.com/kilbot)! - **One catalogue reconcile runner** replaces the id and fingerprint reconcile runners (#248, part A). `startIdReconcile` and `startFingerprintReconcile` remain as thin wrappers with their options and results.

  - **`startCatalogueReconcile` (new)** compares the backend's product listing with the till in one pass and hands what differs to the collection's pull. It:
    - stays within a request budget (30 a minute by default) instead of a page cap, so large catalogues never truncate;
    - keeps its daily gate and a resume cursor in RxDB local documents, so it does not run on every start, and it resumes after an interruption;
    - deletes only in an uninterrupted pass, and only what the connector confirms gone. The mass-delete brake is checked on the candidates _before_ the connector is asked, and the connector is asked in chunks (`confirmChunk`, default 100), each within the budget;
    - stops or skips by `errorKind`;
    - logs what it did through an optional `log` callback.
  - **Behaviour changes for the existing runners:**
    - there is no pass 5 s after every start: the daily gate is checked at the start delay and then hourly;
    - `maxPages` is ignored;
    - requests are paced by the budget;
    - differences are refetched page by page;
    - apps that run more than one runner on the same collection pass a distinct `stateId`.
  - **`createReconcileFeed`:**
    - it takes an optional `key` to match fetched documents by the local primary key, so it works where `doc.id` is not the primary key; `fetchByIds` then receives the queued entries;
    - a `tombstone` entry is deleted without a fetch;
    - a fetched document keeps a `_deleted` the connector set.
  - **`@tallyui/core`** adds `CatalogueReconcileAdapter` and `TallyConnector.reconcile.catalogue`.
  - **Connector collections** enable RxDB local documents.

- [#210](https://github.com/TallyUI/tallyui/pull/210) [`04905ef`](https://github.com/TallyUI/tallyui/commit/04905efd0c23a77159ce0682ed34df4567896bf0) Thanks [@kilbot](https://github.com/kilbot)! - `Catalogue` now applies the provider's reconciled stock overlay itself (tiles, search and the variant chooser agree), and `useStockOverlaid` and `useStockOverlayAsOf` are new.

- [#196](https://github.com/TallyUI/tallyui/pull/196) [`faa7cda`](https://github.com/TallyUI/tallyui/commit/faa7cda925c6ca52e47357bd09d920813051c62b) Thanks [@kilbot](https://github.com/kilbot)! - Expose ConnectorUnauthorizedError for expired or rejected stored credentials in Vendure and Medusa requests.

- [#206](https://github.com/TallyUI/tallyui/pull/206) [`9f34416`](https://github.com/TallyUI/tallyui/commit/9f34416619db35733ef85d98b225be5c046d12d5) Thanks [@kilbot](https://github.com/kilbot)! - `@tallyui/core/server` adds the batch envelope check, the per-command version pre-check, the supported versions, `totalWarnings` and `parseCommandResult` (throwing `CommandResultError`), byte-identical to the medusapos plugin's.

- [#208](https://github.com/TallyUI/tallyui/pull/208) [`fb57e1d`](https://github.com/TallyUI/tallyui/commit/fb57e1d8d97c3e03603a3bcc49470ce73bdb3b6d) Thanks [@kilbot](https://github.com/kilbot)! - `@tallyui/core/server` adds the register payload check (`registerPayloadErrors`), the expected-cash derivation (`deriveSessionFigures`, `deriveVariance`) and the register conflict codes (`RegisterConflictCode`, `RegisterOutcome`), byte-identical to the medusapos plugin's.

- [#206](https://github.com/TallyUI/tallyui/pull/206) [`898e98b`](https://github.com/TallyUI/tallyui/commit/898e98ba31387bbece8b79c5c0cc50d27f8cd3af) Thanks [@kilbot](https://github.com/kilbot)! - Add `@tallyui/core/server`, the plugins' shared contract: money, fingerprint, the `order.create` payload shape and fiscal figures, byte-identical to the medusapos plugin's.

- [#211](https://github.com/TallyUI/tallyui/pull/211) [`75c5dce`](https://github.com/TallyUI/tallyui/commit/75c5dced41a1c99da03614304fc87adad4bc684c) Thanks [@kilbot](https://github.com/kilbot)! - `@tallyui/core/server`'s envelope types now admit register commands and any validated version, and it exports `BatchOutcome` with `inProgressOutcome` and `transientOutcome`. It also exports `CommandRejectionCode` and `platformErrorResult` (a new `platform_error` code).

- [#273](https://github.com/TallyUI/tallyui/pull/273) [`ba63f04`](https://github.com/TallyUI/tallyui/commit/ba63f04ef725774ec762a34a619534abb3bf2339) Thanks [@kilbot](https://github.com/kilbot)! - `CommandWarning` gains `{ code: 'customer_ignored'; customerId: string }` (#266): a sale whose `customerId` doesn't resolve is kept as a guest sale. `knownWarnings` keeps it and `parseCommandResult` accepts it when `customerId` is 1 to 64 characters; the orders list renders it.

- [#204](https://github.com/TallyUI/tallyui/pull/204) [`0d04d13`](https://github.com/TallyUI/tallyui/commit/0d04d13eff8a3bf7aed7cf747464e145a74dea35) Thanks [@kilbot](https://github.com/kilbot)! - Add neutral Customer, CustomerInput and CustomerServiceError exports and optional online-only customer search, create and get connector methods.

  Implement customer search, create and get for Medusa's admin-user connector.

- [#205](https://github.com/TallyUI/tallyui/pull/205) [`78d324e`](https://github.com/TallyUI/tallyui/commit/78d324edabe07b30953c7c0c4c1947455c544bb4) Thanks [@kilbot](https://github.com/kilbot)! - Add useSale.setCustomer and ReceiptData.header.customer, customerTraits, CustomerPicker, generic CustomerSelect/CustomerCard with traits overrides, CustomerForm.showAddress, and the receipt's customer line.

  CustomerSelect rows are now pressable, so choosing a result works on the web (it previously did nothing).

- [#281](https://github.com/TallyUI/tallyui/pull/281) [`24b74fd`](https://github.com/TallyUI/tallyui/commit/24b74fdfe39198c124cac707c31106affd7cc93b) Thanks [@kilbot](https://github.com/kilbot)! - `CommandWarning` gains `{ code: 'figures_mismatch'; fields: Array<{ field: 'subtotalMinor' | 'taxMinor' | 'discountMinor' | (string & {}); tillMinor: number; serverMinor: number }> }` (#257): one warning per sale listing each of the till's figures that differs from the server's own computation. `parseCommandResult` accepts it when `fields` is non-empty, each `field` is one of the three names with none repeated, and each entry's two values are different safe integers. `knownWarnings` applies the same rules but keeps a field name it doesn't know (any non-empty string), since a newer store may send one; the orders list renders it, an unknown field by its raw name.

- [#216](https://github.com/TallyUI/tallyui/pull/216) [`54ee98a`](https://github.com/TallyUI/tallyui/commit/54ee98a583d5543538fb0641aa322a87e5f8cfaf) Thanks [@kilbot](https://github.com/kilbot)! - `@tallyui/core/server` adds the `internal_error` rejection code and `internalErrorResult`.

- [#207](https://github.com/TallyUI/tallyui/pull/207) [`27d736e`](https://github.com/TallyUI/tallyui/commit/27d736e4ad8cbba835de31fa8492af28d59deea1) Thanks [@kilbot](https://github.com/kilbot)! - `CommandWarning` gains `bridgeMinor` on `total_mismatch` and a new `tax_rate_mismatch` code, and the till now ignores warning codes it doesn't know (`knownWarnings`), instead of showing them as a store total.

- [#292](https://github.com/TallyUI/tallyui/pull/292) [`e59ebec`](https://github.com/TallyUI/tallyui/commit/e59ebecfc580bc5bca706c8e37fc825281a88cef) Thanks [@kilbot](https://github.com/kilbot)! - Each line is taxed at its product's tax class, not the store's default (#288). `ProductTraits` gains an optional `getTaxClass(doc, variantId?)`, the backend's tax class id, a key of `StoreSettings.taxRatesPpm`. `addProduct` and `addEntryToCart` pass it to `addLine` through the new `AddLineInput.taxClass`, which the tax context resolves; a connector without the accessor is unchanged (the default rate). `TaxProvider` taxes a class with no rate at the default rate and warns once per class through the new `taxLogger`. connector-vendure replicates each variant's `taxCategory { id }` and implements the accessor, and its store settings give every tax category with no enabled rate in the default zone an explicit 0 rate, as Vendure charges; its product schema goes to version 2, so the products collection is dropped and downloaded again on the first sync after the upgrade.

- [#192](https://github.com/TallyUI/tallyui/pull/192) [`2ecaa36`](https://github.com/TallyUI/tallyui/commit/2ecaa3661eae0ad8ec5d0ce3a344dc24262f387b) Thanks [@kilbot](https://github.com/kilbot)! - A replication adapter can set `pull.batchSize`, and the Medusa connector pulls 500 products per page.

- [#179](https://github.com/TallyUI/tallyui/pull/179) [`901fa66`](https://github.com/TallyUI/tallyui/commit/901fa666f4ab345bf07b2d6b38c6e5dc58596f39) Thanks [@kilbot](https://github.com/kilbot)! - Add `order.create` envelope version 3, its display and tax-rate wire types, and the payload's `sessionId` and customer reference.

  At capability 3, `finalizeOrder` copies the receipt's `display` and `taxByRate` into the sale. Version 3 sends those figures and the sale's session (stamped or late) as `sessionId`. Older orders keep their existing envelope version.

  Move `pos_orders` to schema version 3 with a `sessionId` index and the optional `sentVersion` and `downgradedFrom` fields (declared for the outbox's version fallback, not yet written). Apps must open `pos_orders` with `addPosOrderCollection`, which migrates it.

- [#291](https://github.com/TallyUI/tallyui/pull/291) [`bf2d805`](https://github.com/TallyUI/tallyui/commit/bf2d805334c83d4f20f408e185add336331de38e) Thanks [@kilbot](https://github.com/kilbot)! - `order.create` version 4 (#286): every `discountMinor`, the order's and each line's, is tax-exclusive, so their sum still holds. Core accepts version 4 with version 3's fields. The till's envelope builder (`toOrderCreateEnvelope`) produces version 4 when capped at 4 or more and the order's `sentVersion` doesn't hold it lower. The till doesn't send version 4 yet: the outbox doesn't pass the server's max, so it still sends version 3 or lower with the same figures, byte-identical.

- [#182](https://github.com/TallyUI/tallyui/pull/182) [`ca0beac`](https://github.com/TallyUI/tallyui/commit/ca0beacdafb14f3b5cae7c7593de23ed82b0d2d5) Thanks [@kilbot](https://github.com/kilbot)! - Fall back to the server's supported order.create version while preserving stored fiscal figures and command IDs. Record the sent version and downgrade in the order audit, and expose command error details.

- [#224](https://github.com/TallyUI/tallyui/pull/224) [`af623c9`](https://github.com/TallyUI/tallyui/commit/af623c91f4c4469e9da9740fcea470ec33f6bc5f) Thanks [@kilbot](https://github.com/kilbot)! - The order.create string lengths move from `payloadShapeErrors` to the new `payloadBoundErrors`, which `precheckCommand` calls after the replay lookup, so an applied order resent with a long title replays as `duplicate`; `payloadShapeErrors` keeps the types, the `customerId` and `sessionId` bounds and the NUL check. `useSale` applies a tender before logging a dropped reference, and `add()` refuses a product whose id or v3 tax code finalize would refuse; the tender's reference field caps at 255 characters. `finalizeOrder` now freezes the sent form (names and discount labels cut, an unsendable customer email or id left out) and `toOrderCreateEnvelope` sends the stored order unchanged, so every resend is byte-identical.

- [#222](https://github.com/TallyUI/tallyui/pull/222) [`ef2f64e`](https://github.com/TallyUI/tallyui/commit/ef2f64ec52c1f3048c603de92acab7685bed8fe8) Thanks [@kilbot](https://github.com/kilbot)! - The shared order.create shape check bounds string lengths and refuses NUL, and so does the v3 fiscal-figures check for its display and tax-code strings. The till cuts long names when it stores the order, refuses over-long pass-through references at finalize (and a payment reference as it's entered), refuses a searched or parked customer whose email or id the server would refuse, and validates the customer email at entry. Tills should ship this clamp before plugins adopt the new bounds, so no till sends a sale the server would now refuse.

- [#315](https://github.com/TallyUI/tallyui/pull/315) [`457162d`](https://github.com/TallyUI/tallyui/commit/457162d04dcd3c6f588cdb6ab90efea36081f4df) Thanks [@kilbot](https://github.com/kilbot)! - **One reconcile feed per store session** (#307, a release gate). The WooCommerce and Medusa reconcile feeds were module-level singletons, so after a store switch in one runtime, store A's queued tombstones and refetches could reach store B's database.

  - **New factories.** `createWooCommerceConnector()`, `createMedusaConnector()` and `createMedusaAdminUserConnector()` each build their own feed; `createVendureConnector(options)` already did. **Build a connector per store session**, anew on each sign-in or store change.
  - **Deprecated exports.** `woocommerceConnector`, `medusaConnector`, `medusaAdminUserConnector` and `vendureConnector` are deprecated: one instance for the whole app can leak queued reconcile work across stores. **They are removed in 4.0.**
  - **A development warning.** `startReplication` warns once when the same adapter object replicates into two collections at once.
  - **Refetch budget by requests.** `refetchBatchSize` on the reconcile adapters makes a page that enqueues `n` refetches take `ceil(n / refetchBatchSize)` request-budget slots (WooCommerce 100, Medusa 100, Vendure 1,000).
  - **WooCommerce 426 errors.** A foreign (non-WCPOS) 426 keeps the store's `code` beside its message, and the message is capped at 200 characters.

- [#188](https://github.com/TallyUI/tallyui/pull/188) [`222543b`](https://github.com/TallyUI/tallyui/commit/222543b8c9130d2c79a294603195940143bd611c) Thanks [@kilbot](https://github.com/kilbot)! - Add `RegisterCommandType`, `RegisterCommandEnvelope` and `AnyCommandEnvelope`, register payloads and results, and the register server capability. `CommandType` and `CommandEnvelope` are unchanged.

  Record the local `register_commands` ledger through `reconcileRegisterCommands`, gated in `useRegisterSession` by its new `commands` and `capabilities` options. Commands are recorded but not sent. Medusa reads the `register` contract.

- [#202](https://github.com/TallyUI/tallyui/pull/202) [`8141c1c`](https://github.com/TallyUI/tallyui/commit/8141c1cb1591a8b8299ffc00fe4f9a77a7cd8289) Thanks [@kilbot](https://github.com/kilbot)! - Guard register commands, movement reasons and register ids, exporting RegisterMovementReasonError and RegisterIdInvalidError. Harden register outbox result handling and batch limits.

  Make CommandBatchRequest generic while preserving its existing default envelope type.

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

- [#309](https://github.com/TallyUI/tallyui/pull/309) [`5ed6281`](https://github.com/TallyUI/tallyui/commit/5ed62816fe28a3ef3b001600b9d6a08de22d4a7e) Thanks [@kilbot](https://github.com/kilbot)! - The till computes tax with the store's rounding strategy (#287, ADR-071). `ServerCapabilities` gains `taxRounding` (core exports `TaxRounding`): `per_order`, `per_line_items` or `per_rate_group_items`, each with `half_away_from_zero` or `half_up`, or `custom`. Absent, and `custom`, mean today's `per_order` with half away from zero. `TaxProvider` takes `rounding` and `rateCodes` (tax class → the backend's rate name, for `per_rate_group_items`); the order records the strategy as `taxRounding`, and `taxLinesByRate` takes it as a fourth argument. The algorithms are in `docs/contract/field-kinds.md`.

- [#326](https://github.com/TallyUI/tallyui/pull/326) [`5a204a9`](https://github.com/TallyUI/tallyui/commit/5a204a949e33f53d6087845d59e4bab1fe4a1474) Thanks [@kilbot](https://github.com/kilbot)! - `StoreSettings` gains a derived `taxRounding`. `useStoreSettings` fills it from the context's capabilities, or else from one read of the connector's `capabilities()` made before the settings are ready, so each sign-in emits the settings once with the rounding known and no later change holds a sale; a failed read or a connector without `capabilities` gives the default rounding. `taxProviderProps` passes it to `TaxProvider` as `rounding`, so the till rounds tax like the store with no app code (#324). `custom` passes no rounding, and an explicit `rounding` prop still wins.

- [#322](https://github.com/TallyUI/tallyui/pull/322) [`7d1bc98`](https://github.com/TallyUI/tallyui/commit/7d1bc98b842258d67f6d5d380bc925e16e649ca2) Thanks [@kilbot](https://github.com/kilbot)! - Add `parseTaxRounding` and `parseInfoCapabilities`, which read `/tally/v1/info` including its top-level `taxRounding` (#287). The Medusa connector's capability read now carries the store's `taxRounding`.

### Patch Changes

- [#213](https://github.com/TallyUI/tallyui/pull/213) [`5c90aed`](https://github.com/TallyUI/tallyui/commit/5c90aed083d8245e12a645aafa9c9e6a3e7bbc61) Thanks [@kilbot](https://github.com/kilbot)! - `parseCommandResult` now accepts a `total_mismatch`'s `bridgeMinor` and the `tax_rate_mismatch` warning code, so a plugin replaying a stored v3 result no longer fails. `knownWarnings` is lenient about a bad optional `bridgeMinor` (dropping just that field, not the whole warning) and about a non-array `warnings` value. `OrdersList`'s rounding line now reads "Store calculated …; a rounding line of … brought it to …". `Catalogue` keeps its input array's identity when the stock overlay changes nothing, and takes the latest of `lastStockCheckAt`, the provider's `stockOverlayAsOf` and `lastSyncedAt` for its "stock as of" time.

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

- [#280](https://github.com/TallyUI/tallyui/pull/280) [`1f4d0ab`](https://github.com/TallyUI/tallyui/commit/1f4d0ab8006f41586740195831aaa0c9adc17f15) Thanks [@kilbot](https://github.com/kilbot)! - `isStorageWorkerStartError` and `isStorageWorkerFailure` also recognise RxDB's RM1, a stale storage worker built on another RxDB version (for example a cached old worker after an upgrade), so apps show their reload advice for it. Both call the new `isRxdbRemoteVersionMismatch` in `@tallyui/core`, which recognises RM1 by structure only: an RxError's own `code`, or the remote storage's `could not create instance ` wrapping of an RxError's JSON. `@tallyui/storage-sqlite` now has `@tallyui/core` as a peer dependency.

## 2.0.0

### Minor Changes

- [#23](https://github.com/TallyUI/tallyui/pull/23) [`53af670`](https://github.com/TallyUI/tallyui/commit/53af670cfbc598d5fed275a7ecc5927752716a4b) Thanks [@kilbot](https://github.com/kilbot)! - **Breaking:** the cart and checkout components are presentational and take `Money`. `CartLine` takes `name`, `quantity`, `unitPrice` and `lineTotal`. `CartTotal` takes `subtotal`, `taxLines`, `discount` and `total`. `CashTendered` and `ChangeDisplay` take `Money` amounts. All of them format with `formatMoney`, so there is no `getPrice`, float arithmetic or hard-coded `'$'`. `CartPanel` is generic, and `CartLineItem` is removed. Totals come from `@tallyui/pos`; the components no longer compute tax. The cash input keeps the text as typed and emits integer minor units.

  `@tallyui/core` adds `moneyFromDecimalString`, which parses typed decimal text into `Money` using integer arithmetic.

- [#54](https://github.com/TallyUI/tallyui/pull/54) [`50317c8`](https://github.com/TallyUI/tallyui/commit/50317c8520ebc04f2f6cdd47b9b9c6a0ed3efdd6) Thanks [@kilbot](https://github.com/kilbot)! - Connectors can sign a user in: `ConnectorAuth` gains an optional `signIn(baseUrl, { email, password }, init?)` that resolves to a `SignInResult` (`token`, optional ISO 8601 `expiresAt`) and rejects with a `SignInError` whose `code` is `invalid_credentials`, `unsupported` or `failed`. The app stores the token and passes it back to `getHeaders` as `token`.

  Vendure's auth gains a sign-in flow: it runs the Admin API `login` mutation and takes the token from the `vendure-auth-token` header (the server's `tokenMethod` must include `'bearer'`). Its fields are now `url`, `email`, `password` and an optional `channel_token`. `getHeaders` sends `credentials.api_key` as `vendure-api-key`, otherwise `credentials.token` as a Bearer token, plus `vendure-token` when `channel_token` is set. The old `auth_token` credential is still accepted as a deprecated alias for `token`.

  Medusa's `medusaAdminUserAuth` signs in through `POST /auth/user/emailpass` and reads `expiresAt` from the JWT's `exp`. `medusaSecretKeyAuth` has no sign-in.

- [#58](https://github.com/TallyUI/tallyui/pull/58) [`3e09957`](https://github.com/TallyUI/tallyui/commit/3e099573c771f130ffb6a5a3736527e908899257) Thanks [@kilbot](https://github.com/kilbot)! - Add `combinePullAdapters` to `@tallyui/core`: it combines several pull adapters into the one adapter a collection replicates with, calling them one after another with a checkpoint per sub-adapter. Two replications on one collection can skip each other's pulled versions, so run one per collection.

  Vendure's `replication.products` now includes a variant feed that re-delivers parent products whose variants changed. Vendure does not bump `Product.updatedAt` on a variant price or stock edit, so the product feed alone misses those changes. An existing install's product-feed checkpoint carries over; the variant feed runs one full pass on first sync.

- [#18](https://github.com/TallyUI/tallyui/pull/18) [`a219ae0`](https://github.com/TallyUI/tallyui/commit/a219ae03588234d6e1a685a9924b52e115dcb7d1) Thanks [@kilbot](https://github.com/kilbot)! - Adds the TallyUI Sync Protocol command contract: the `CommandEnvelope`, `CommandResult`, `CommandWarning` and `OrderCreatePayload` types (with their line and payment types), the batch request and response types, the constants `COMMANDS_PATH`, `PROTOCOL_HEADER`, `PROTOCOL_VERSION` and `MAX_COMMANDS_PER_BATCH`, and the `isCommandBatchResponse` guard. These are the shapes pinned in ADR-038 and ADR-039, shared by the POS outbox and backend plugins.

- [#115](https://github.com/TallyUI/tallyui/pull/115) [`4df9be4`](https://github.com/TallyUI/tallyui/commit/4df9be400debddb67859482c17f9e68dadbf46d1) Thanks [@kilbot](https://github.com/kilbot)! - Discounts are pre-tax (ADR-062). An order discount is allocated across the lines in proportion to their own-mode amounts (the new `allocateOrderDiscount`, largest-remainder rounding), each line carries its share in `orderDiscountMinor` and is taxed after it, so an order discount now lowers the tax instead of coming off the total after tax. A discounted `order.create` is version 2, with `discountMinor` on each discounted line and on the payload; a discount-free payload stays version 1, byte-identical. `finalize` still rejects discounts until the plugins honour version 2. Receipt lines show their `discountMinor`. Stacked percentage order discounts are additive, each computed on the pre-order-discount base rather than compounding on what an earlier discount leaves, and every discount (line or order, percentage or fixed) is clamped to 0 so a negative value can never raise a price.

- [#99](https://github.com/TallyUI/tallyui/pull/99) [`9649259`](https://github.com/TallyUI/tallyui/commit/96492599bdb93fa573f588ae84585dc027289da8) Thanks [@kilbot](https://github.com/kilbot)! - `ReconcileFeedEntry` (core) gains `refreshOnly?: boolean`: a missing product is skipped instead of tombstoned when its entry is refresh-only, so only the id reconcile's braked entries can delete (ADR-060, backlog 43). Merging in `enqueue` keeps `refreshOnly` true only when every entry queued for that id was refresh-only, so a deletable id-reconcile entry is never downgraded by a later refresh-only one. The fingerprint runner (`startFingerprintReconcile`, database) now enqueues its entries this way; the id runner is unchanged.

  `FingerprintReconcileState` (database) gains `lastResultAt`/`lastErrorAt`, stamped from an injectable `now` (default `Date.now`), so a kept `lastResult` next to a newer `lastError` can be told apart from a current one. The new `isFingerprintResultCurrent(state)` helper does that comparison (backlog 46).

- [#85](https://github.com/TallyUI/tallyui/pull/85) [`609ebd8`](https://github.com/TallyUI/tallyui/commit/609ebd82c27cabb9c6875f090736693e22331a09) Thanks [@kilbot](https://github.com/kilbot)! - Add the fingerprint reconcile (ADR-060 amendment 8): a neutral runner that compares a remote fingerprint per product against the local documents and re-delivers products whose fingerprint differs, through the collection's pull. `@tallyui/core` adds the `FingerprintReconcileAdapter` contract (`fetchPages`, a pure `fingerprint` and `enqueue`) and an optional `reconcile.prices` on `TallyConnector`. `@tallyui/database` adds `startFingerprintReconcile`, which runs no pass at start by default and otherwise mirrors the id reconcile: a complete, successful pass only, `state$` (`running`, `lastResult`, `lastError`), and `stop()`. `@tallyui/connector-medusa` adds `reconcile.prices`, a nightly base-price backstop (`MEDUSA_PRICE_RECONCILE_INTERVAL_MS`) for the variant feed (ADR-060 job D1): it fingerprints each product's base prices (variant id, currency and amount, sorted, price-list prices excluded) from `/admin/product-variants`. Nothing is written locally; corrections arrive only through the reconcile feed's pull.

- [#97](https://github.com/TallyUI/tallyui/pull/97) [`f8b0dac`](https://github.com/TallyUI/tallyui/commit/f8b0dacda6140d9c1e1d8445fd6ebd01e7577005) Thanks [@kilbot](https://github.com/kilbot)! - A fresh install downloads the catalogue once. A pull adapter can now declare `pull.seedCheckpoint`; on a fresh install (no stored checkpoint) `combinePullAdapters` reads every seed before any feed runs and starts that feed from it. The Medusa and Vendure variant feeds seed their cursor at the newest variant's `updated_at`, so their first pass no longer re-delivers every product the product feed has just delivered, and a variant edit made during the product feed's first pass still arrives. An install upgrading from a stored checkpoint is never seeded and keeps the variant feed's full healing pass.

- [#65](https://github.com/TallyUI/tallyui/pull/65) [`a0b7981`](https://github.com/TallyUI/tallyui/commit/a0b7981ca645ea9f64ae17eccbdf13a9599f332e) Thanks [@kilbot](https://github.com/kilbot)! - `@tallyui/core` adds `resolvePriceRange(variants, currency?)`, the lowest and
  highest current price across a product's variants. `ProductPrice` uses it to
  show `from <lowest price>` when a product's variants are priced differently,
  instead of just the default variant's price. New `showFromPrice` (default
  `true`) and `fromLabel` (default `'from'`) props control and opt out of this.

- [#61](https://github.com/TallyUI/tallyui/pull/61) [`540044c`](https://github.com/TallyUI/tallyui/commit/540044c6768f54bd1c33cc6ff0d4ccc2094244a8) Thanks [@kilbot](https://github.com/kilbot)! - Add the id reconcile (ADR-060): a periodic pass that reads every live product id and its live variant ids, so a deleted product or a deleted variant (whose parent's `updatedAt` does not change) reaches the local copy. `@tallyui/core` adds the `IdReconcileAdapter` contract and `createReconcileFeed`, which turns queued corrections into a pull-only adapter meant as the last key of `combinePullAdapters`. `@tallyui/database` adds the `startIdReconcile` runner. `@tallyui/connector-vendure` implements the Vendure side and wires it into `replication.products` and `reconcile.ids`. Nothing is written locally into the replicated collection; corrections arrive only through the collection's own pull.

- [#92](https://github.com/TallyUI/tallyui/pull/92) [`945bb83`](https://github.com/TallyUI/tallyui/commit/945bb83ab34c64ec28a88980b59539b2fc679a17) Thanks [@kilbot](https://github.com/kilbot)! - Medusa prices as Medusa charges them (ADR-060 D2b). `SyncContext` gains an optional `pricingContext` (from `storeSettings()`), `ProductPrice` an optional `taxInclusive`, and `TallyConnector.reconcile` a `calculatedPrices` slot. With a pricing context, every Medusa product document build fills each variant's `calculated_price` from the store API (`null` when the sales channel or region does not sell it), and the traits price from it: sale lists as a sale against the original price, override lists as the base price, `null` as unsellable. `reconcile.calculatedPrices` re-delivers products whose calculated prices changed with no timestamp bump; run it every `MEDUSA_CALCULATED_PRICE_RECONCILE_INTERVAL_MS` (30 minutes) with `maxPages: 1000`. Without a pricing context, documents and prices are unchanged.

- [#11](https://github.com/TallyUI/tallyui/pull/11) [`f90e59d`](https://github.com/TallyUI/tallyui/commit/f90e59d6ecf29dd23e16028c5e7f0d5ed1841f99) Thanks [@kilbot](https://github.com/kilbot)! - Add backend-neutral price and stock traits. `ProductTraits` gains `getPrices` (a price list of integer minor-unit `Money` entries, `base` or `sale`, per currency) and `getStock` (`in_stock | out_of_stock | backorder | unknown` plus an optional quantity). Core adds `resolvePrice`, `moneyFromMajor`, `moneyToMajor` and `minorUnitDigits`. Every connector maps its own shape into them; WooCommerce's `instock`/`outofstock`/`onbackorder` strings now stay inside the WooCommerce connector. The string-price and WooCommerce-style stock accessors remain and are deprecated.

- [#11](https://github.com/TallyUI/tallyui/pull/11) [`2a05ecb`](https://github.com/TallyUI/tallyui/commit/2a05ecbe89ce4b1ba1d8537546fdc181e5f2d55a) Thanks [@kilbot](https://github.com/kilbot)! - Build the product components on the neutral traits. `ProductPrice` resolves the price list and formats it with Intl in the price's own currency (new `currency` and `locale` props; `currencySymbol` is now only the fallback for an unknown currency). `ProductStockBadge` reads `getStock`. `ProductImage` gains `showPlaceholder`, an initial tile for products without images. Core adds `formatMoney`, a `traitContext` prop on `ConnectorProvider` for store-level facts like the store currency, and `useTraitContext`. `@tallyui/pos` adds `searchProducts`, name/SKU/barcode search through traits that works the same on every backend.

- [#120](https://github.com/TallyUI/tallyui/pull/120) [`e0062ce`](https://github.com/TallyUI/tallyui/commit/e0062cecd0510d3330218b555f556e19bc90e764) Thanks [@kilbot](https://github.com/kilbot)! - A per-store `order.create` capability check replaces the global discount guard (ADR-062). `@tallyui/core` gains `ServerCapabilities`, `SignInResult.capabilities`, `SyncContext.capabilities`, `TallyConnector.capabilities?()` and `resolveCapabilities(fresh, stored)`. `@tallyui/connector-medusa` reads the store's supported `order.create` versions from `GET /tally/v1/info`: a 404 or a malformed response means an old plugin (version 1), a network failure or a 5xx is unknown and keeps the last known value, and a 401 throws. `medusaSignIn` returns the read capabilities, and both Medusa connectors expose `capabilities(context)` for a restored session. `finalizeOrder` in `@tallyui/pos` now rejects a discount only when the store's capability is below 2, so a store whose plugin has caught up finalizes a discounted order as `order.create` version 2.

- [#95](https://github.com/TallyUI/tallyui/pull/95) [`f1af98c`](https://github.com/TallyUI/tallyui/commit/f1af98ce0161ded267e873ead952e8d7deafe471) Thanks [@kilbot](https://github.com/kilbot)! - `OrderCreateLine` gains an optional `taxInclusive` (ADR-038 amendment 2). It is the line's own tax mode, sent only when that mode differs from the order's `pricesIncludeTax`. Single-mode orders produce byte-identical payloads. `finalize` still rejects converted lines until the Medusa plugin honours the field.

- [#157](https://github.com/TallyUI/tallyui/pull/157) [`125c85a`](https://github.com/TallyUI/tallyui/commit/125c85a2c517df2e31f86f041afdc990360c9766) Thanks [@kilbot](https://github.com/kilbot)! - `readFresh`, `countFresh` and `watchFresh` move to a new, side-effect-free subpath, `@tallyui/core/rxdb`. Core now lists `rxdb` (`>=16`) and `rxjs` (`>=7`) as optional peer dependencies, needed only by that subpath; core's main entry stays free of both. `@tallyui/pos` re-exports the helpers unchanged. The id and fingerprint reconciles in `@tallyui/database` read the local products with `readFresh` instead of a cached `find()`, so a product the pull inserts or deletes while a pass reads them no longer leaves every later pass reading a stale list (RxDB 16.21.1 bug 4): an inserted product is now checked, and tombstoned or re-fetched, on the next pass, and a deleted one is no longer re-enqueued or counted towards the mass-delete brake.

- [#164](https://github.com/TallyUI/tallyui/pull/164) [`24b0563`](https://github.com/TallyUI/tallyui/commit/24b056353b5dbce1ecd21ac237a635195e66e588) Thanks [@kilbot](https://github.com/kilbot)! - Register screens (WCPOS `next` port, ADR-032), driven by `useRegisterSession`: `RegisterPicker`, `OpenRegisterCard`, `RegisterBar` (one status pill; "Register ›"), `MovementSheet` (labelled "Amount" and "Reason"; a reason for every movement; same-tick taps coalesced), `RegisterPanel` (expected in the drawer; Undo by reversal; blind mode hides amounts) and `RegisterColumn`. `@tallyui/core` adds `currencySymbol(currency, locale?)`.

- [#11](https://github.com/TallyUI/tallyui/pull/11) [`bc0a224`](https://github.com/TallyUI/tallyui/commit/bc0a224dac666df2e62b0e1b38eaf0e15a7ad0f4) Thanks [@kilbot](https://github.com/kilbot)! - Add `isSellable` and `getVariantCount` product traits to core and all four connectors.

- [#57](https://github.com/TallyUI/tallyui/pull/57) [`55ae68f`](https://github.com/TallyUI/tallyui/commit/55ae68fdc986aa655c09091eea93981904653ad9) Thanks [@kilbot](https://github.com/kilbot)! - `SignInErrorCode` splits the old `failed` in two: `failed` now means no response arrived (a network error), and the new `server_error` means a response arrived but was unusable (a bad status, a malformed body, or a missing token). `SignInError` gains an optional `status` from a third constructor argument. Callers that switch on `code` should handle `server_error`.

  Medusa's sign-in now treats `mfa_required: true` and `verification_required: true` the same as a `location` body: `unsupported`, and no token is ever returned from a body like that. A malformed response body, any other non-OK status and a missing or non-string token are now `server_error` with the HTTP status.

  Vendure's sign-in now treats `NATIVE_AUTH_STRATEGY_ERROR` as `unsupported`, since native email/password auth is disabled on the server. A malformed response body, a non-OK status, GraphQL errors, a missing `data.login` and any other `ErrorResult` are now `server_error` with the HTTP status.

- [#64](https://github.com/TallyUI/tallyui/pull/64) [`402ec36`](https://github.com/TallyUI/tallyui/commit/402ec3608a1cbbdf75c3abd007105753cc54b2f9) Thanks [@kilbot](https://github.com/kilbot)! - Both connectors now store a product's variants sorted by id, since neither Medusa nor Vendure guarantees variant order across requests: `@tallyui/core` adds `compareIds`, and the Medusa and Vendure product projections (`toDocument`, `toProductDocument`) sort `variants` with it before the document is stored. Traits that read `variants[0]` (`getPrices`, `getSku`, `getPrice`, `getStockQuantity`, `getBarcode` and others) now see a stable variant across runs.

  Already-stored documents take the new order the next time they are delivered. Vendure's variant feed re-delivers every product on its first pass anyway, so it heals immediately.

- [#55](https://github.com/TallyUI/tallyui/pull/55) [`350967d`](https://github.com/TallyUI/tallyui/commit/350967db9352b3e581522d63a62c5a7643fe7ac5) Thanks [@kilbot](https://github.com/kilbot)! - Stock reads use the reconciled overlay (ADR-060) and show how fresh it is. `@tallyui/core` now holds `withStockOverlay` and `getProductStock` (`@tallyui/pos` re-exports them), adds `STOCK_LEVELS_LAST_PASS`, `stockOverlay` and `stockOverlayAsOf` props on `ConnectorProvider`, and a `useProductStock(doc)` hook that returns overlay stock plus `asOf`, or `getStock(doc)` when no overlay is given. `@tallyui/database`: `startStockReconcile` also returns `state$` (`running`, `truncated`, `lastError`, `lastCompletedAt`), `reconcileStock()` resolves with `completedAt`, and each successful pass stores `{ completedAt }` in the `last-pass` local document of `stock_levels`, which `createTallyDatabase` now creates with local documents (apps that create the collection themselves use the new `stockLevelsCollection` config; without local documents a pass rejects with a clear error); a restarted runner seeds `lastCompletedAt` from it. `@tallyui/pos` adds `stockOverlayAsOf$`. `ProductStockBadge` reads stock through `useProductStock` and appends " · as of <time>" when an overlay is given (`showAsOf={false}` hides it).

- [#53](https://github.com/TallyUI/tallyui/pull/53) [`e3b8686`](https://github.com/TallyUI/tallyui/commit/e3b86868f5db11fbdba5302b40a6bbd9ce0f91f6) Thanks [@kilbot](https://github.com/kilbot)! - Add a stock reconcile pass (ADR-060). `@tallyui/core` adds the `StockReconcileAdapter` contract (`fetchPages` and a pure `overlay`) and an optional `reconcile.stock` on `TallyConnector`. `@tallyui/database` adds the local-only `stock_levels` collection (`STOCK_LEVELS_COLLECTION`, `stockLevelsSchema`), which `createTallyDatabase` creates for connectors with `reconcile.stock`, and `startStockReconcile`, which re-reads stock every 5 minutes (and on demand through `reconcileStock()`) into that collection: it writes only changed rows, removes keys the backend no longer returns, writes nothing after a failed, truncated or stopped read, and never writes the replicated products. `@tallyui/pos` adds `stockOverlay$`, `withStockOverlay` and `getProductStock`, which read stock from the overlay where it has an entry and from the replicated product otherwise. The Vendure connector reconciles variant `stockLevels`, and the Medusa connector reconciles inventory item location levels, so stock changes that bump no product timestamp reach the POS.

- [#87](https://github.com/TallyUI/tallyui/pull/87) [`ac2a24a`](https://github.com/TallyUI/tallyui/commit/ac2a24a147d1a759e7c5e28e73d0be90caa5e29b) Thanks [@kilbot](https://github.com/kilbot)! - `TallyConnector` gains an optional `storeSettings(context, choice?)` (TV4): one read-only call for the store's currency, `pricesIncludeTax`, `taxRatesPpm` and an opaque connector-specific `pricingContext`, so the app can feed the connector's own tax-inclusivity option and the POS `TaxProvider` from a single source of truth instead of two hand-matched settings. Rejects with a `StoreSettingsError` (`choice_required` with `choices`, or `failed`).

  Vendure's `storeSettings` reads the active channel's currency and `pricesIncludeTax`, and the default tax zone's enabled, non-customer-group rates keyed by tax category id (rounded to integer ppm once, at the connector's edge). `default` is the `isDefault` category's rate, or, when none is flagged, the first category Vendure's own `taxCategories` lists — the same fallback Vendure uses for a variant created without a category — and is 0 when that category has no rate in the zone. `createVendureConnector`'s `pricesIncludeTax` option is unchanged; pass `settings.pricesIncludeTax` from `storeSettings` instead of hand-matching it to the POS.

- [#19](https://github.com/TallyUI/tallyui/pull/19) [`8df0569`](https://github.com/TallyUI/tallyui/commit/8df0569d849f6099ec260eeb06e5c230172e12b5) Thanks [@kilbot](https://github.com/kilbot)! - Adds variant traits. `VariantSummary` (`id`, `title`, `sku`, `barcode`, `prices`, `stock`) and the optional `ProductTraits.getVariants` describe every purchasable variant of a product, and `findVariantByCode` finds a variant by barcode or SKU for scanning. The Medusa connector implements `getVariants`; its product-level `getPrices` and `getStock` results are unchanged.

### Patch Changes

- [#94](https://github.com/TallyUI/tallyui/pull/94) [`373e438`](https://github.com/TallyUI/tallyui/commit/373e438372d59d7a1664bb871fe0a4df21ef17be) Thanks [@kilbot](https://github.com/kilbot)! - `resolvePrice` keeps a price's `taxInclusive` flag on `current` and `was`. Each order-builder line keeps its price's own tax mode (`LineItem.taxInclusive`, plus `priceTaxModeConverted` when it differs from the store's `pricesIncludeTax`), so a customer pays exactly the shelf price and an inclusive price in an exclusive store is no longer taxed twice. Orders whose prices carry no flag, or one that agrees with the store, total exactly as before. The receipt shows a converted line in the order's mode, by its share of the order's once-rounded tax, so the lines still add up.

  In priced mode, the Medusa traits' deprecated `getPrice` and `getRegularPrice` return the resolved calculated price instead of the admin prices, and `isSellable` is false when no variant yields a price (for example a `calculated_price` with null amounts).

- [#11](https://github.com/TallyUI/tallyui/pull/11) [`b1b6e30`](https://github.com/TallyUI/tallyui/commit/b1b6e300b3c10fbe45559da7f48c9719f1965f9d) Thanks [@kilbot](https://github.com/kilbot)! - Report product-level stock across all variants, showing the total quantity only when every variant has tracked, known stock.
  Draw the search magnifier with an attached, rounded handle and a larger ring.

## 0.2.0

### Minor Changes

- [#4](https://github.com/TallyUI/tallyui/pull/4) [`4389cb4`](https://github.com/TallyUI/tallyui/commit/4389cb408d81c7857ede11f735b0666d69323c90) Thanks [@kilbot](https://github.com/kilbot)! - Initial npm release with build tooling
