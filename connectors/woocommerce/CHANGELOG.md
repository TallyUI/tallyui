# @tallyui/connector-woocommerce

## 6.65.0

### Minor Changes

- 09965e5: A store can be told which register session took a payment when its sale was finished in another one.

  New: the `paymentSession` store capability, and `createPaymentSessions`. Make one per store and pass it as `paymentSessions` to both the order outbox and the register outbox. A payment then names its session while the store does not have that session's closing report yet, and that report waits for the sale under the time limit it already has. Without the option, or at a store that does not declare the capability, everything is sent as before.

  On WooCommerce the connector sends the payment's own session. When the store already holds the payment under another session, because an answer was lost, the connector sends it once more as the store holds it. It does the same with the order itself when the store holds it with, or without, its session named.

  **When the first session's report has already gone:** the store counts the whole payment in the session that finished the sale, and the till counts it in the session that took it. The two reports add up to the same money. When the sale was finished with no session, that payment is in none of the store's reports.

- 95f99e6: One order that cannot be read no longer stops a whole refunds read. `getOrders` takes an optional `onUnreadable(id)`: an order the store sent but the connector cannot read is left out and its ID is given to the callback. Without it the call rejects, as before. `useStoreRefundsInRange` uses it: in a report with a scope the refund of such an order is in `unscoped`, and its order is named in the new `unreadableOrders`. Show both, because such a refund is not in the report's refund figure.

### Patch Changes

- Updated dependencies [09965e5]
- Updated dependencies [95f99e6]
  - @tallyui/core@6.65.0

## 6.64.0

### Minor Changes

- e0262ce: A sale can hold a returned item next to the items sold: a line with a quantity of -1 or less at its normal price, which takes its price and tax off the total. This part is the sale, the storing and the sending of it (`setQuantity(lineId, -1)`).

  **The return is not tied to the sale the item came from.** The old order does not change, so the same item can still be refunded there, and the customer would get the money twice.

  It works only when the app asks for it (`useSale`'s `returnLines` option, off by default) and the store declares the new `returnLines` capability: WooCommerce from WCPOS 2.0.11. Otherwise no returned item can be made. A returned item and a coupon cannot be in one sale. A sale that totals less than zero takes no payment and cannot be completed, on every store and for any reason, an item with a negative price included: the till now says so before the payment, and the WooCommerce connector no longer sends such an order to be paid; one of exactly zero completes without a payment. A returned line has no discount, cannot be split by items, and an order that holds one cannot be opened again for editing.

  If the store stops taking returned items while such a sale holds a captured card payment, the sale can only be parked. That lasts until the store takes returned items again, and nothing is lost. While a card payment is still in motion, the parked copy opens only to settle that payment.

  Going back to an earlier version: a parked sale with a returned item is read there with that item at 0, so the till asks too much. Finish or empty such sales first.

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

- 652f718: A WooCommerce refund of everything on a cash-rounded sale can now hand the rounding back. `wooRefundQuote` and `wooRefundToStore` take `cashRoundingMinor` when the refund gives back the last items of the order and the amount is exactly what is left of the order's Rounding fee; the fee goes on the refund as its own line. It is refused when an earlier refund in the store may have given it back already (money put to no row of the order, more on a row than was sold on it, or a row sold below 0 that it touched and did not take back whole), unless the new refund takes all the money left. Before, any refund with that field was refused. Refunds without the field are unchanged.
- 532778d: Refunding a WooCommerce order now tells the cashier, before confirming, about money the refund does not explain. If the merchant already gave back an amount in the store without saying for what, the till names that amount. If every item comes back while an amount was taken off the order, such as a deposit, the till says how much of it is not settled; when the order has no shipping or fee, it says nothing. The cashier then chooses "Refund anyway" or "Cancel"; the refund amount does not change. `wooRefundQuote` returns the figures as `unnamedRefundedMinor` and `unsettledDeductionMinor`, and `RefundForm` shows them when the app passes them on in its `quote`.

### Patch Changes

- a4ece9e: The store's time for the clock check at register opening is asked uncached. An answer kept by a browser, a page cache or a CDN carries an old time, and the till would then ask about a clock that is right. The WooCommerce connector also adds a changing `_` value to the address, because a page cache in front of a WordPress site can keep the answer whatever the browser asks for.
- d5845a3: An order read from WooCommerce now carries the tax IDs the store keeps on it, in `customer.taxIds`. `OrderCustomer` shows them on the opened order and a reprint of a store order prints them. A guest order that has tax IDs but no name and no email now has a `customer` instead of `null`.

  A payment moved to another method in WCPOS ("Change tender") is now read as the one payment that stands. Before, the order view and the reprint also listed the first payment and its negative counter-row. The amounts add up to the same sum.

- fc79cef: WooCommerce: a refund on an order whose payment method was changed in WCPOS is read correctly when the first answer was lost or incomplete. Before, it could stay unconfirmed at the till, or the till could say the rest was owed on the old payment method: the changed payment was counted as still owed, or the payment that replaced it was not known.
- dc96e1a: When another plugin changed a customer's tax number to one that differs only by its country letters, such as 123456789 where the store lists DE123456789, the next save of the customer's tax numbers overwrote it without a word. The connector now gives that number as an unlisted one, so the cashier can be shown it, and refuses to save the tax numbers until it has been seen. The refusal names the numbers the store holds. A number the store lists under two types needs to be seen only once. A number that WCPOS itself wrote in another form is still not reported, and the numbers on an order compare as before.
- Updated dependencies [eaccdf2]
- Updated dependencies [17f5162]
- Updated dependencies [fff3b14]
- Updated dependencies [c641214]
- Updated dependencies [d8ad043]
  - @tallyui/core@6.63.0

## 6.62.0

### Minor Changes

- 6ee8bfd: A refund that waits for the store's answer can now say why none comes. When the plugin that owns the WooCommerce refund route is off or gone, reading the refund gives the reason `refund_route_missing` instead of `refunds_read`. The new `refundRouteMissing(outcome)` recognises that case, and the new `storeCannotAnswer` prop of `RefundNeedsAdminNotice` adds a line with the cause and what to do. The refund stays held as before.
- fa7fde1: An order read from WooCommerce now carries its billing and shipping address, so the order list can show the billing address. A reprinted receipt of an order with no billing name shows the shipping name before the email.
- e4289f3: The WooCommerce connector can say what a refund would be when an item or the order has less money left than the items cost, and builds a refund for exactly that amount. The amounts per item now always add up to the refund's amount, which WooCommerce 11.3 and later asks for.

### Patch Changes

- 1e11988: A sale paid with several payments is accepted by a WCPOS 2.0 store. The connector refused it after the money was taken, and `multiplePayments` was false there; it is now true, so an app that hides split payment by it will show it. A store whose price decimals are fewer than its currency's (US dollars at 0, for example) rounds each payment, so `multiplePayments` stays false there and a split it cannot keep is refused before an order is made.
- ec8c394: An amount from WooCommerce that ends on half a cent is rounded up exactly, from the store's own text. This is how WooCommerce itself shows such an amount: `wc_price` rounds it half up to the store's number of decimals. Before, some of them (5.015, 1.035) were rounded down, so an item without tax could read as having 0.01 of tax and could not be refunded. An item's net can therefore read 0.01 higher than before and its tax 0.01 lower; its total, with tax, is the same as before.
- Updated dependencies [c5b0298]
- Updated dependencies [1e11988]
- Updated dependencies [bfc957c]
  - @tallyui/core@6.62.0

## 6.61.0

### Minor Changes

- d49864e: A WooCommerce refund is refused when the store already gave back so much for an item that it would be refunded for more than it cost, apart from one minor unit for the net and one for each tax rate per earlier refund, which rounding can take. This holds for every app, also one that does not pass `partQuantities`. The message says how much is left for that item. With this limit in place an app may pass `partQuantities: true` to `wooRefundToStore`, but only while the store's `decimalQuantity` capability is 1, read afresh for each refund. The refund sums refuse a stored quantity above the safe integers.
- b78efb5: On WooCommerce, a refund that waits to be sent again is no longer sent when the order has had another refund in the meantime. It is marked as not sent, and the order is free for a new refund. A refund that is parked for a manager stays parked. `submitOrderRefund` has a new outcome for this, `refunded_since`, which an app must show: the refund may still be owed. The new `RefundNotSentNotice` shows it, and also tells the cashier when nothing was sent because the order could not be read.

### Patch Changes

- 5e7f466: A sale with a total of 0 and no payment now reaches the WooCommerce store. Before, the connector refused it for good after the till had completed it.
- Updated dependencies [a4fc6c2]
- Updated dependencies [d49864e]
- Updated dependencies [b78efb5]
  - @tallyui/core@6.61.0

## 6.60.0

### Minor Changes

- 48ab20a: Changing the customer of a stored WooCommerce order now also puts the new customer's tax IDs on it. Before, the order and its receipt kept the previous customer's. Give the picked customer its `taxIds` in the order edit form's `renderPicker`, next to the addresses, and they go to the store in the same change. The customer row shows the tax IDs the order holds, and says so when some of them are not the new customer's, for example one that another plugin wrote. An empty `taxIds` list, or a change to no customer, removes the previous customer's tax IDs; a picked customer without `taxIds` leaves them and the row says so. The WooCommerce connector leaves `taxIds` out of a customer who has none, so pass `customer.taxIds ?? []`. New in core: `OrderEditSnapshot.taxIds`, `taxIds` on a customer change, and `sameOrderEditTaxIds`.
- 7f2de85: Saving a customer's tax IDs on WooCommerce no longer deletes a VAT number that another plugin wrote over the till's own without a word. `getCustomer` and `updateCustomer` give a number that is stored but not in the store's list as `Customer.unlistedTaxIds`. An `updateCustomer` patch with `taxIds` is refused with the new `CustomerTaxIdsChangedError`, and nothing is saved, while such a number is stored and the patch does not name it in the new `seenTaxIds`. An app that edits a customer's tax IDs shows both lists and sends both back as `seenTaxIds`; the save is then also refused when any of them changed in between. A patch without `taxIds` is not checked and changes no tax ID. Not noticed: a number under a key that WCPOS itself does not read, or under a key with a leading underscore. A number written between the connector's read and its save is refused by the store with HTTP 409; one written inside the plugin's own save, between its revision check and its tax ID write, is still lost.
- 359477d: A customer search takes a sort: `searchCustomers` and `searchCustomersPage` have a new option `sort`, in the shape `CustomersList` reports from its column heads. The WooCommerce connector sorts by first name, last name, email and creation date, with or without a search text, and names those fields in the new `customerSorts`. A connector without `customerSorts` ignores the option, so show no sort there.
- 8fd276d: Products can be sorted by sales, creation date, last change and menu order. A catalogue's `sort.field` may now be `sales`, `created`, `modified` or `menuOrder`. They read four new optional product traits: `getSalesCount`, `getCreatedAt`, `getModifiedAt` and `getMenuOrder`. The WooCommerce connector has all four; with traits that lack one, the products keep the order they came in. `PRODUCT_SORT_FIELDS` still lists the six default columns only.
- a7fdd40: The refund sums (`refundableLines`, `priceRefund`, `refundTaxOf`) and the WooCommerce refund body (`wooRefundToStore`) can take a part quantity, such as 0.5 of a line of 2.5, when the app asks for it with `partQuantities: true`. Nothing changes for an app that does not. Do not pass it for WooCommerce yet: until the till limits each line by money (#3422), one line can be refunded for more than it cost.
- 8a5eb42: WooCommerce products keep their brands, sales count, creation date and menu order. `getBrands` answers a product's brands, so an app can fill the Brands pill and the Brands card in Reports. A variable product's choices now stand in the order the merchant set in WooCommerce, with ties by id; before, they stood in id order. The product schema goes to version 7: a till drops its stored products once and pulls them again. The sales count is the one the product had when the till last pulled it.
- 20844ad: A connector can list the store's shipping methods with the new optional `shippingMethods(context)`, and the WooCommerce connector does. Pass the list to `Cart` or `ChargeForm` as `shippingMethods`, and the shipping form shows its Shipping Method select. The read is online only and rejects when the store cannot be read, so an app can keep the list it has.

### Patch Changes

- 378aa56: Changing the customer of a stored WooCommerce order no longer deletes a VAT number that another plugin wrote over the till's own without a word. The store lists only its own number in that case. The connector now also gives the stored one in `OrderEditSnapshot.taxIds`, so the order edit form shows it, and a change made before it was seen comes back as a conflict. A number written in the moment between the connector's read and its write is still lost. Where the merchant named an own key for a tax ID in WCPOS's settings, a number already there is still replaced: on a customer every time, on an order until WCPOS has written once.
- c372bd2: A refund the store refuses outright on its first send no longer blocks further refunds of that order. That is the case when the login may not refund, the order is gone, or the store has no refund route, for example because WCPOS Pro is off. The refund can go again. Before an app sends it again, it must show the cashier any refund of the same line made in between: the store would pay both. A refund whose first answer was lost stays held, as before.
- Updated dependencies [48ab20a]
- Updated dependencies [7f2de85]
- Updated dependencies [359477d]
- Updated dependencies [8fd276d]
- Updated dependencies [a7fdd40]
- Updated dependencies [20844ad]
  - @tallyui/core@6.60.0

## 6.59.0

### Minor Changes

- 1ab613f: The WooCommerce connector reads a customer's tax ids, so the sale and the till's receipt show them. The store still puts the customer's own tax ids on the order, with their label and verification, unless the cashier changes them on the sale; ids removed on a sale now stay off the order. A store that copies them says so with the new capability `customerTaxIdsCopied`. **This stores orders at schema version 36: after going back to an older version of the app, orders stored by this one are not shown until you upgrade again.** The orders list now also says it when a sale with a part quantity and a coupon known only by its code went without its tax ids, custom fields, edited SKUs or virtual and downloadable marks; orders from before this version can show that notice too, and it is true for them. An app that shows its own notice for `extrasNotSent` should also show the new `taxIdsRemoval`. An app that parks carts itself must keep the customer's `taxIds` and `taxIdSource`, or ids the cashier removed come back on the order. `setCustomer` needs the customer's `taxIds` as read; without them the sale shows none and the cashier cannot remove them.
- 9f3ed2f: A till that picks a register now continues the store's closure numbers and running totals instead of starting at 1. Registers from `listRegisters` can carry `counters`, and the WooCommerce connector fills them in. Pass the whole register to `bindRegister`: with only the id and name, nothing changes. For a register that is already picked, call the newly exported `adoptStoreCounters` at start-up and on reconnect. On WooCommerce, the till also takes the store's counters when a closing report comes back with another number or is refused for its number, so the next report has the right number. The first closing report after the update can therefore jump to a higher number, with higher running totals. A closing report without breakdowns no longer stops the renumbering of the others.
- d2c2822: A connector can say that its store cannot let another till take over an open register: `registerTakeOver: false` in its capabilities. The WooCommerce connector says so, because WCPOS refuses such an opening again. `useRegisterSession` then gives `conflict.canTakeOver` as false, `actions.takeOver()` refuses without writing anything, and the message for a register that is open elsewhere only offers another register. Hide your Take over button when `conflict.canTakeOver` is false. `RegisterSessionConflictError` takes an optional `canTakeOver` argument, true when left out.
- 3dd578a: On a WooCommerce site with WCPOS Pro stores, each register and closing report is now read against its own store, not the first one. Money in another currency is left out and never converted: the register or report says why in `currencyMismatch`, the closures screens show the reason and how many reports their sums leave out, and such a report cannot be recounted. A register whose store has another currency cannot be picked, and a till already bound to one is stopped at its next opening. When the currency cannot be told, the till opens and sells but does not use the store's totals. At a site with Pro stores the running totals no longer come with `listRegisters`. The new optional connector method `registerTotals` reads them and gives them only when all of the register's reports are in the till's currency. Pass the bound register's row to `useRegisterSession` as `storeRegister` and `registerTotals` as `readStoreTotals`, each row's `currencyMismatch` to `RegisterPicker`, and `onChooseRegister` to `OpenRegisterCard`. The two running totals in `RegisterInfo.counters` are now optional. A closing report whose running totals add up another currency too comes without them, and `StoreClosure.runningTotalsMismatch` says why: `other`, `unknown`, `missing_report` when a report number is not in the store's list, or `too_many` for a register with more than 1,000 reports. A site without Pro stores works as before, but for one more read before a recount is sent.
- 6edbc7c: A `Customer` can carry `username`, `role` and `modifiedAt`, and the WooCommerce connector fills them. Creating a WooCommerce customer now also saves the billing and shipping address and the tax ids; before, they were dropped without a message. **A sale right after a customer is created at the till can now have another total, because it is taxed by the saved address**, and that customer's next order gets the tax ids from the store, with their label and no verification, unless the cashier types ids on the sale.
- ad3b1d4: An order read from the store can carry `modifiedAt`, `completedAt` and `customerNote`, and the WooCommerce connector fills them. The WooCommerce connector now also sorts the order list: by date, last change, order number, status, customer, total and payment method, in both directions. Number sorts by the order's id and customer by the customer's id, not by a name or a custom order number.

### Patch Changes

- f73adf8: The Edit tab of a stored order tells the cashier the truth when the store does not answer. A failed WooCommerce `/site` read now fails the order edit read, where it used to show every field as read-only with "Needs WooCommerce POS 2.0.4 or later". After a save the store refused because the order is gone, `useOrderEdit` gives `not_found` instead of leaving a form open that can never be saved. When a save fails and the read after it fails too, the form stays open with what the cashier typed. No host change is needed.
- aa66b8e: On WooCommerce a variable product keeps its variations when the daily catalogue check corrects it, for example after a stock change the normal sync missed. Before, the corrected product arrived without variations and could not be sold until it was changed in the store. A till that already lost them gets them back at its next catalogue check.
- Updated dependencies [1ab613f]
- Updated dependencies [9f3ed2f]
- Updated dependencies [d2c2822]
- Updated dependencies [3dd578a]
- Updated dependencies [6edbc7c]
- Updated dependencies [ad3b1d4]
  - @tallyui/core@6.59.0

## 6.58.0

### Minor Changes

- 27b0e88: The store settings carry the store's own time zone in `timezone`, so an app can print and report in the store's time instead of the device's. The WooCommerce connector fills it from the store, or from the WordPress site when the store has none, and leaves it out when neither gives a zone the device can use. The connector also exports `readWooSiteInfo`, which reads the WordPress, WooCommerce and WCPOS versions a store runs, for a "Copy debug info" text. `@tallyui/components` now exports `addressLines`, which lays out an address the way its country writes it.

### Patch Changes

- Updated dependencies [cc5ae99]
- Updated dependencies [68ef256]
- Updated dependencies [27b0e88]
  - @tallyui/core@6.58.0

## 6.57.0

### Patch Changes

- 9ef8c8b: WooCommerce payments now name the register session of their sale. The WCPOS plugin counts a payment in a session's expected cash only when the payment's own record names that session. The connector sent none, so the store's figure for a session missed every sale paid at the till, and a till that closed right could be asked for a manager's approval.

  - Every payment record sent to a store with the payments ledger (WCPOS 2.0.0 and later) carries `session_id`, the order's session. An order without a session sends the same record as before.
  - A payment that an older build recorded without a session, and whose answer was lost, is sent once more as the store knows it, so the sale is not refused. That payment stays without a session on the store.
  - Not covered: a payment taken in another session than the one its sale was finished in is named under the finishing session, because WooCommerce does not take a session for each payment yet. Payments settled on an order that is already on the store name no session.
  - Not covered: the store counts what it holds when the closure arrives. A sale that arrives after its closure is missing from the store's figure, and a late sale that arrives before the closure is counted in it although the till's Z leaves it out. The store can still ask for a manager's approval then.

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

### Minor Changes

- 66abcdb: Add a WooCommerce refund builder and transport that require WCPOS Pro. The transport reads the store before resending a refund and recognises its own refund by its key. When a payment provider could have paid a refund the store does not show, the refund stays unknown and is never sent again.

### Patch Changes

- 79602b0: After a lost answer, a WooCommerce refund with another till's key no longer counts as a possible copy of this one. A refund without a key still does.
  - @tallyui/core@6.54.0

## 6.53.0

### Minor Changes

- 99cf00d: `productEdit` can now change a product's or variation's stock count and turn stock management on or off. Counts need WCPOS 2.0.8 or later, where a sale made during the edit is kept; the stock management switch needs 2.0.4. A variation that uses its parent's stock shows no count of its own. If stock management is off for the whole store, turning it on for a product is refused with a message. Variable products offer stock but no price.

### Patch Changes

- 42fa05f: Reprinted receipts now show your store’s name for cash on delivery while the till still counts the payment as cash.
- bf60e1a: If the store repeatedly asks for sign-in while recording payments on an order it already has, the till now prompts the cashier to sign in again. The sale stays pending and the till keeps trying to record the payments. A refused `pay` outcome can carry `signIn: true` when the store refused the login and not the order.

  A 403 on such a payment never counts as proof that the login works, whatever its code, so it never takes the sign-in prompt down. `pay` outcomes carry `forbidden: true` for it.

- Updated dependencies [42fa05f]
- Updated dependencies [3755539]
- Updated dependencies [bf60e1a]
- Updated dependencies [ba71f65]
- Updated dependencies [047b72b]
- Updated dependencies [2d0f44e]
- Updated dependencies [c27116b]
  - @tallyui/core@6.53.0

## 6.52.0

### Minor Changes

- e6c1941: A till payment for an order the customer has already paid on its pay page is no longer recorded or retried. The WooCommerce settle answers `changed` with `paid: true` when payments the till did not take cover the order's total. The Orders list then tells the cashier that the customer has paid twice. When such a covered order is cancelled, refunded, failed or in the trash, or carries a refund, the answer is a plain `changed`: the cashier checks the order.

  `SettlePayRequest` gains `waitForGateway`, which the pushed-sale settler sets. While a gateway payment on the order is still under way, the settle then records nothing and answers `retry` with `payment_in_motion`. If the store's gateway attempts cannot be read, it refuses. A settle without it does not wait, as before. An order that other payments cover answers `changed` with or without it, where it could answer refused or `done` before.

  `checkTender` refuses the tender on a pushed sale while no order outbox carries the `orderPay` option. Pass that option to the outbox wherever a sale can be pushed.

  The Orders list has its own sentences for `store_order_paid`, `store_order_changed`, `store_order_gone` and `store_refused`. Hosts that translate the catalogue have four new `orders.refusal_*` keys to add.

### Patch Changes

- Updated dependencies [e6c1941]
  - @tallyui/core@6.52.0

## 6.51.0

### Minor Changes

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
- 94c6294: The WooCommerce connector now implements `productEdit` for the regular and sale price of a simple product or a variation, on stores with WCPOS 2.0.4 or later. Each call writes one price, compare-and-set on the store's own revision. An edit that would leave the sale price at or above the regular price is refused with "The sale price must be lower than the regular price." and writes nothing. If the store changes the sale price while saving a regular price, the edit throws `ProductEditPricesChangedError`, whose message the till shows, instead of reporting it as saved. A scheduled sale price is not offered for editing.

### Patch Changes

- ee552ea: Order pay: `createOrderPayPush` puts a sale on the store as a pending order, takes it back when the cashier returns to the cart, and cancels it after a void. `orderPayCartLocked` and `orderPayTenderRefusal` tell a till when to lock the cart and when to refuse a tender. The outbox refuses an unpaid push form. The WooCommerce settle cancel now also cancels an unpaid order in status `failed`, such as one whose card was declined on the payment page. No till uses the module yet.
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

### Minor Changes

- 650261a: A sale with a part quantity can take coupons: `finalizeOrder` no longer refuses it (`PART_QUANTITY_COUPONS` is kept but deprecated), the till sends it at order.create 16 with its coupons, and the WooCommerce transport sends each line's price as the unit price less its per-unit cut, rounded to six places, halves away from zero. A sold line's price never goes below 0, a return line's price is not floored at 0, and an exclusive sold line discounted past its gross is refused as `invalid_payload`.

### Patch Changes

- @tallyui/core@6.39.0

## 6.38.0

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

- 858f758: Term names and coupon messages now decode Latin-1 and typographic named entities (é, ’, …, €) and map numeric references 128 to 159 through Windows-1252, as browsers do.
- Updated dependencies [b00411d]
  - @tallyui/core@6.35.0

## 6.34.1

### Patch Changes

- @tallyui/core@6.34.1

## 6.34.0

### Minor Changes

- bf8dac9: A stock WCPOS 2.0.7+ store with decimal quantities on declares order.create 16; line totals are exact for part quantities, and a cashier check id, which Woo cannot carry, is dropped with a cashier_check_refused warning.

### Patch Changes

- Updated dependencies [0e8da41]
- Updated dependencies [3f0afec]
  - @tallyui/core@6.34.0

## 6.33.0

### Patch Changes

- Updated dependencies [f0f423b]
- Updated dependencies [8e95777]
- Updated dependencies [e4267f8]
  - @tallyui/core@6.33.0

## 6.32.0

### Patch Changes

- @tallyui/core@6.32.0

## 6.31.0

### Minor Changes

- 51480ee: The closure history shows the cashier's count note (#1218).

  - `StoreClosure` gains an optional `countNote`, cleaned by `countNoteOf`.
  - The WooCommerce connector reads it from the store's `breakdowns.variance_note`. A blind user's row has none.
  - `storeClosureOf` carries a local closure's note, so a closure this till has not synced yet shows it too.
  - `ClosurePanel` shows `Note · <note>` under the figures, as WCPOS v2 does. The line shows even when the store withholds the figures.

### Patch Changes

- Updated dependencies [51480ee]
- Updated dependencies [784d2b4]
  - @tallyui/core@6.31.0

## 6.30.0

### Minor Changes

- 8589646: A closure sends the cashier's count note to the store when the store's register contract is 5 (`contracts.register` includes 5), as closure.submit version 5 with `countNote`. The till sends the note as it keeps it, minus NUL, other control characters and broken characters, with line breaks kept, trimmed and cut to 1000 characters; a blank note is left out. Below 5 the till sends the same bytes as 6.29.0. The WooCommerce connector posts the note as WCPOS v2's `breakdowns.variance_note` and advertises register contract 5 when register sessions are on, so the store's closure, Z report and CSV now show the note. The count screen's Note field takes at most 1000 characters. Core exports `countNoteOf` and `COUNT_NOTE_MAX_CODE_POINTS`.

### Patch Changes

- Updated dependencies [8589646]
- Updated dependencies [439cbca]
  - @tallyui/core@6.30.0

## 6.29.0

### Minor Changes

- 95743ed: The WooCommerce product traits add `getTerms`. It returns each product tag as a term in a Tag group, in the product's order, and leaves out tags without a name. With `showFilterBar` and `termPills`, Catalogue now shows a Tag pill for WooCommerce stores. Brands are not terms yet.

### Patch Changes

- 82d337d: WooCommerce coupon refusal messages now go through the same HTML entity decoder as category and tag names. A refusal that carries `&#0;` or a surrogate reference such as `&#xD800;` keeps it as written, instead of putting a NUL or a broken character in the message the cashier sees. A non-breaking space (`&nbsp;`, as in a price with a spaced currency symbol) now reads as a plain space instead of the literal `&nbsp;`.
- b35778a: Category and tag names from WooCommerce are now shown with their HTML entities decoded. WordPress returns term names escaped, so the till showed `Fish &amp; Chips` in category columns, the product edit sheet and Tag pills; it now shows `Fish & Chips`. The decode happens when the traits read a name, so stored documents and category ids are unchanged.
- Updated dependencies [ac5a659]
- Updated dependencies [652c54a]
- Updated dependencies [6e6e00b]
- Updated dependencies [f8dd4c7]
  - @tallyui/core@6.29.0

## 6.28.0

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

- e34f667: A request that gets no response from the WooCommerce store now reads as offline. Closures, register session approval, payment methods, receipt templates, catalogue and coupon reconcile, the reconcile feed, registers, the product pull and product sync tag a fetch rejection with `noResponse` from `@tallyui/core`, so `neutralFailureClass` answers `offline` instead of `null`; the error is a `NoResponseError` (`code: 'network'`) with the original as `cause`. An abort or timeout passes through unchanged. The command transport, customers, order edit, store settings, capabilities and the payment methods' store-currency read already turned a rejection into their own result and are unchanged.
  - @tallyui/core@6.25.0

## 6.24.0

### Patch Changes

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

### Patch Changes

- @tallyui/core@6.16.0

## 6.15.0

### Patch Changes

- @tallyui/core@6.15.0

## 6.14.0

### Patch Changes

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

- 7b6c54f: A closure sends `openingFloat` only when the store's register contract is 4 (`contracts.register` includes 4), as closure.submit version 4. Below 4 it sends the 6.9.0 bytes again: 6.10.0 sent the float to every store, and a store that checks payloads strictly refused the closure. The WooCommerce connector advertises register contract 4 when register sessions are on, so its closures keep the float.
- Updated dependencies [7b6c54f]
  - @tallyui/core@6.11.0

## 6.10.0

### Minor Changes

- 3538b16: A store closure can carry its opening float (`openingFloat`, counted and expected); the WooCommerce connector reads it from the closure's breakdowns.
- 2d55198: The closure command carries the opening float when the till recorded one. The WooCommerce close posts it as `breakdowns.opening_float`, as WCPOS v2 does.
- 2a78fea: `ServerCapabilities.decimalQuantity?: 1` (ADR-091): the server accepts a fractional line quantity and the store wants fractions. The WooCommerce connector sets it when the store's `decimal_qty` is on and the store is on stock WCPOS 2.0.7 or later (order.create 14); nothing reads it yet, so quantities stay whole numbers.
- 7189f8f: A variation whose `manage_stock` is `"parent"` (it sells from its parent's stock) now reports the parent's stock with `poolId` set to the parent's id while the parent manages stock, so the till's stock guard can count such variations against the one parent quantity. The product schema moves to version 6 so a variation's `manage_stock` may be stored as `"parent"`; a till resyncs its products once.

### Patch Changes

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

- d7dc9dd: Order edit: a gateway-attempt entry that stock WCPOS would not read (not an object, or no string `fate`) now counts as unreadable, so On hold is not offered on that order.
- 1e88008: An inclusive-price store on stock WCPOS 2.0.7+ now gets order.create 14 like an exclusive one (#1667 proven live).
  - @tallyui/core@6.9.0

## 6.8.0

### Minor Changes

- 3419b4f: Stock WCPOS 2.0.7+ stores with exclusive prices advertise order.create 13. The connector declares no exemption-reason capability, so the till never sends a staff-only reason to WooCommerce and the bytes stay 12's.
- fcf723c: Stock WCPOS 2.0.7+ stores take order.create 9, so the sale note (7) and the tax address (8) reach WooCommerce; 2.0.4 to 2.0.6 stay at 6.
- 47a2bfe: Stock WCPOS 2.0.7+ stores with exclusive prices now accept order.create 12 and save the customer's tax ids, order custom fields and edited catalogue SKUs. An edited SKU is stored as hidden `_sku` line meta, so WCPOS receipts and emails still print the catalogue SKU.
- 21f7cf8: A stock WCPOS 2.0.7+ store with exclusive prices now takes order.create 10. The ledger records a payment's own method id when the store lists it as recordable, otherwise using `pos_cash` or `pos_card` as before.
- 2699abe: `@tallyui/connector-woocommerce`: a stock WCPOS 2.0.7+ store with exclusive prices now advertises order.create 14 and declares `customLineFacts: { virtual: true, downloadable: true }`; no other store declares it. The transport writes a custom line's `virtual: true` and `downloadable: true` only inside that line's `_woocommerce_pos_data` JSON, after `price`, `regular_price` and `tax_status`, which WCPOS reads to set the product's flags (ADR-099 d7). A sale without the facts maps to the same bytes as before.

  `@tallyui/components`: the cart's Add charge form shows the "+ Virtual" and "+ Downloadable" rows on a custom item only for a fact the store lists at order.create 14, and passes the chosen facts to `useSale().addCustomLine` (ADR-099 d4).

- 1a38fe1: Add `orderEdit` for WCPOS 2.0.4+ stores: one order field per call (note, customer, addresses, status), compare-and-set, never queued (ADR-100).
- 89d48f8: `listOrders` now sends `paymentMethod` to WCPOS `wcpos/v2/orders` as `payment_method`, matching the order's gateway or any split tender's gateway. Both `orderFilters` and `WOO_ORDER_FILTERS` now list `paymentMethod`. An empty `paymentMethod` resolves no orders without a request. `registerId` is still refused.
- 60adeef: Stock WCPOS 2.0.7+ stores with exclusive prices now accept order.create 11 and save customer billing and shipping addresses without changing how the sale is taxed.

### Patch Changes

- 345226d: The WooCommerce connector now drops order custom fields whose key starts with `_`, so a WCPOS or WooCommerce internal key such as `_order_total` or `_woocommerce_pos_uuid` can never reach an order's meta.
- dc47a05: Order view: a pending POS order no longer offers On hold while its payments show money, a payment is in progress or awaiting, or the payments cannot be read, because stock WCPOS may complete the sale on that move (#1714). A completed pending sale with no status move left shows its status as read-only with the reason.
- Updated dependencies [39168da]
- Updated dependencies [e6d40a2]
- Updated dependencies [96af8f8]
- Updated dependencies [412f0c1]
  - @tallyui/core@6.8.0

## 6.7.0

### Minor Changes

- eb656a2: A store closure can name its closer (`closedBy`); the WooCommerce connector reads it.

### Patch Changes

- Updated dependencies [eb656a2]
  - @tallyui/core@6.7.0

## 6.6.0

### Minor Changes

- 2b323bb: `ClosureReads.recount` gains two typed refusals: `approval_locked` when the store refuses further approval attempts for that name for now (WooCommerce answers 429 `wcpos_approval_locked`), and `invalid` when the store refuses the body (400 `rest_invalid_param`). The WooCommerce connector now returns these instead of throwing. A consumer that switches over `refused` exhaustively needs the two new cases.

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

### Patch Changes

- Updated dependencies [089be5c]
  - @tallyui/core@5.9.0

## 5.8.0

### Patch Changes

- Updated dependencies [b9381a5]
  - @tallyui/core@5.8.0

## 5.7.0

### Patch Changes

- Updated dependencies [498c8f7]
  - @tallyui/core@5.7.0

## 5.6.1

### Patch Changes

- @tallyui/core@5.6.1

## 5.6.0

### Patch Changes

- @tallyui/core@5.6.0

## 5.5.0

### Minor Changes

- 488a2d9: Catalogue now applies the Featured chip itself, as it does In Stock and On Sale, and draws it only for connectors that implement the new optional `getFeatured` product trait. WooCommerce implements it with product schema version 5, so a till resyncs its products once.
- 251ab2d: The WooCommerce connector can send a coupon-free tax-exempt sale to a stock, tax-exclusive WCPOS `1.10.N` (N ≥ 20) or `2.0.N` (N ≥ 5) store. The transport reads `/status` and `/site` and sends `is_vat_exempt: 'yes'` exactly when the store declares `taxExempt`, using the same gate with no option to wire. A failed read retries the batch (after sign-in if unauthorized); it never refuses the sale. `precheckCommand` now requires `taxExemptCoupons` as well as `taxExempt` for an exempt sale carrying coupons.
- 2e49b52: The WooCommerce command transport reads `/site` for coupon sales, `/status` and `/site` for cash rounding, and `/status` for split tender. The `acceptsCoupons`, `acceptsCashRounding` and `acceptsPaymentsList` options are deprecated: `false` still closes the corresponding gate, but `true` no longer opens it without store support. Removing the three options is a breaking change and will only happen in a major release.

### Patch Changes

- a26b6d0: Adds the plumbing for a tax-exempt sale: `ServerCapabilities.taxExempt` and order.create's optional `taxExempt: true`, sent at the order's content version only to a store whose connector declares it. `precheckCommand` refuses it from a server without the capability and on order.update, and an exempt payload must carry no tax. No connector declares it yet, and the WooCommerce transport refuses an exempt sale. Nothing changes for any other sale.

  pos_orders moves to schema version 24 (identity migration).

- fcb0216: Refuse to reopen store orders recorded as tax exempt (`TAX_EXEMPT_REOPEN_REFUSED`), preserve rate codes when resending an exempt sale, and require `taxExemptCoupons` to take a coupon on an exempt sale (`TAX_EXEMPT_COUPONS`).
- Updated dependencies [488a2d9]
- Updated dependencies [a26b6d0]
- Updated dependencies [fcb0216]
- Updated dependencies [251ab2d]
  - @tallyui/core@5.5.0

## 5.4.0

### Patch Changes

- @tallyui/core@5.4.0

## 5.3.0

### Patch Changes

- Updated dependencies [9943567]
  - @tallyui/core@5.3.0

## 5.2.0

### Minor Changes

- fd25afd: **Behaviour change.** Cancel order on store and Give back and cancel are offered only while the register session that took every till payment is still open, and the outbox checks again when the store answers. An app that wires `onCancelOnStore` (5.1.0) loses the button until it passes `OrdersList`'s `openSessionId` and `useOrderOutbox`'s `openSessionId`. An app with no register sessions loses it. Once that session has closed, a manager must settle the sale in the store's admin.

  A refused sale left part paid on the store can now offer “Give back and cancel” through `OrdersList`'s `onReverseOnStore`. The WooCommerce connector implements the optional `RefusedOrderSettlement.reverse`: it voids only the till's recorded manual payments, then reads the order again before cancelling. The outbox's `reverseOnStore` keeps the attempt, command ids and confirmed voids across retries. The till names each payment to give back by hand and leaves that money out of its expected figures; if a step fails, the row stays in Needs attention with the confirmed progress.

  The cancel notice of 5.1.0 was wrong. It asked for cash given back after Cancel order on store to be recorded as a pay-out, which counted that cash twice against the store's figures. It now lists what to give back, and the till's expected cash, drawer terms and closure leave out the payments of an order cancelled on the store and each payment the store confirmed voided.

### Patch Changes

- Updated dependencies [429e1ae]
- Updated dependencies [fd25afd]
- Updated dependencies [7cff720]
  - @tallyui/core@5.2.0

## 5.1.0

### Minor Changes

- aba5fd7: A refused sale whose order the store created part paid can now have the rest recorded on the store from the till, with no new money taken. `@tallyui/core` adds `SettlePayment`, `SettlePayRequest` and `SettlePayResult`, and `RefusedOrderSettlement` gains an optional `pay`. The WooCommerce connector's `pay` reads the order, records the till's unrecorded payments under new ids only when the store's amount due is exactly their sum and the order is still open, then reads it again: only a completed order is `done`. `@tallyui/pos` adds `canPayRestOnStore`, `unrecordedLegs` and the outbox's `payRestOnStore`; `useOrderOutbox`'s `storeSettlement` option takes the connector's `pay` too and the hook returns `payRestOnStore(orderId)`. The attempt and its payment ids are stored as `storeSettlement` (kind `pay`) before the call, so a repeat sends the same ids; no schema change. `settledOnStore` now counts a `gone` settlement as settled only when the store had recorded nothing. `OrdersList` takes `onPayRestOnStore`, which adds "Pay the rest on store" behind a confirm dialog naming each payment to record; with it, a row with money recorded on the store has no Retry. `OrderSyncNotices` says where the pay stands, never with the store's code or message, and a cancelled sale with cash legs now asks the cashier to record any cash they gave back as a pay-out.
- 93fb2b9: Adds `TallyConnector.settleRefusedOrder` with the `SettleOutcome`, `SettleCancelRequest` and `RefusedOrderSettlement` types, and the WooCommerce `settleRefusedOrder.cancel`: it reads the order the store created before refusing a sale through a WCPOS 2.0 read push, and cancels it with the revision that read returned only when the store's record shows nothing paid and the order is still pending or open; otherwise it answers `changed`, `refused`, `gone` or `retry`.

### Patch Changes

- 27a3830: A WooCommerce POS 2.0 sale the store refused after it had created the order now says so. The transport adds the order's `displayId` next to `orderId` in the refusal's `error.data`. The new `storeOrderLeft` in `@tallyui/pos` reads that order's reference and how much was recorded on it at the refusal. `OrderSyncNotices` shows it under the refusal sentence ("Order #1001 was left pending on the online store. Nothing was paid there.", or "left part paid" with the amount and the total), and uses the general refusal sentence in place of `invalid_payload`'s for such a sale. `needsAttention` keeps such a sale even when it was marked handled.
- f34ab3c: On a WooCommerce store, a sale with a fee or shipping could be refused by the server because a charge's receipt row was one cent off the amount sent for it. The till now sends each fee and shipping charge at its receipt row on WooCommerce-rounded sales, and the WooCommerce order's body is unchanged, as it is priced from the stored charge; the stored sale and its totals are unchanged.
- f20e9ed: On a tax-inclusive WooCommerce store, a sale with a till discount and a coupon could reach WooCommerce without the till discount when the coupon took off more tax than the discount, so the order total in WooCommerce was higher than the sale. The till now sends each line's discount net of its tax before the coupon, and the WooCommerce order always carries the line discount.
- Updated dependencies [2ef5a3d]
- Updated dependencies [b1962cf]
- Updated dependencies [aba5fd7]
- Updated dependencies [93fb2b9]
  - @tallyui/core@5.1.0

## 5.0.0

### Minor Changes

- 8e15960: A store sale now counts on its paid day. `ListOrdersQuery` gains an optional `modifiedAfter` filter (WooCommerce `modified_after`), and the WooCommerce connector lists it. The new `salesRangeQuery` builds a sales report's read: with `modifiedAfter` it fetches orders changed since the range start and created before its end. `reportOrderFromStoreOrder` places a store order on `paidAt`, or on `placedAt` when the order has none. So a WooCommerce order created in a report's range but paid after it now counts on its paid day, as in WCPOS v2.

  Upgrading: build a report's read with `salesRangeQuery`. A report that still reads a WooCommerce store with `dateRange: { after, before }` now loses every order paid on a later day than it was created, because the created-day read fetches it and `salesFigures` drops it from that day.

- 710b62f: `StoreOrder.cashierId`, `storeId` and `registerId` (all optional) name the cashier, store and register the store records for an order, as `ListOrdersQuery` filters them. WooCommerce reads `_pos_user`, `_pos_store` (a WordPress id; 0 means none) and `_wcpos_register` (written only by WCPOS, so absent on orders TallyUI rings).
- 04c375d: `StoreOrder.createdVia` (optional) says where the store records the order was created, in the platform's own words; WooCommerce reads it from `created_via`. Absent when the store records none.
- e5c8503: `StoreOrder.needsPayment` (optional) says the store reports the order still owes money; WooCommerce reads it from `needs_payment`. Reports label a store order's unpaid remainder `unpaid` when it is true, so Taken no longer counts it; when the flag is false or absent the remainder stays `unknown` and counts toward Taken, as before.
- 1704c9d: `StoreOrder` gains an optional `paidAt`: when the store recorded the order as paid, as an ISO 8601 UTC instant. It is absent while the order is unpaid, or when the store records no paid date. The WooCommerce connector reads it from `date_paid_gmt` and never falls back to the site-local `date_paid`. A value that does not parse leaves no `paidAt`.
- eda38cf: `@tallyui/core` gains the optional, online, read-only `TallyConnector.listRefunds` member, its `StoreRefund`, `StoreRefundOrphan`, `ListRefundsQuery` and `StoreRefundPage` types, and `StoreRefundsUnsupportedError`, so refunds can be dated by when they were made (ADR-081 decision 7).

  `@tallyui/connector-woocommerce` implements `listRefunds` over WCPOS 2.0's `wcpos/v2/refunds` read, reading each refund's currency from its order and rejecting with `StoreRefundsUnsupportedError` below WCPOS 2.0.0.

- 0226b90: The WooCommerce connector carries cash rounding (ADR-094): each `cashRoundings` entry is sent as a tax-none `Rounding` fee line with its signed amount. Only the fork's `order_create_v5` stores declare `cashRounding`; stock stores do not, because nothing has been proven there. The app must pass `acceptsCashRounding` to the command transport from `ServerCapabilities.cashRounding`, as it passes `acceptsCoupons` from `coupons`. Without that option, or on a WCPOS 2.0 store, a rounded sale is refused at push with `cash_rounding_unsupported` and no request is made.

### Patch Changes

- 9fcdb7b: A fork store that reports WooCommerce POS 2.0 or later no longer declares cash rounding, so the till no longer rounds a sale that the store would refuse. A fork store whose version cannot be read no longer declares it either.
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

- 4985b75: The command transport now retries an unreadable `/site` with what the store answered: `status_404` when the WCPOS plugin is missing (so the till's "couldn't find the plugin" notice shows again), `status_<n>` for other errors, `network` or `timeout` with no answer. Only a 2xx without a readable `wcpos_version` stays `store_version_unknown`.
- 07babf0: A `/site` read answered 401, or 403 `rest_forbidden`, now returns `unauthorized`, as the register transport does, so a till that restarts with an expired token asks for sign-in instead of retrying forever.
  - @tallyui/core@4.2.0

## 4.1.0

### Patch Changes

- @tallyui/core@4.1.0

## 4.0.1

### Patch Changes

- @tallyui/core@4.0.1

## 4.0.0

### Minor Changes

- 2bdae98: Adds an optional, online `closures` connector surface (ADR-093): read the store's Z closures, append a recount and record a reprint. `Correction` and `ApproverCredentials` move to core (pos and the Woo connector re-export them); `Correction` gains `late_refund`, which `deriveSettled` counts on the refund side. The Woo connector implements it for WCPOS 2.0.
- f51a692: A store order read now carries what a reopen needs to write the order back: the order's `revision`, an `id` on each fee, shipping line and payment record, and the recorded `taxStatus` on a fee or shipping line, a fee's `taxClass` and a shipping line's `methodId`. All new fields are optional. The WooCommerce connector fills them from the order resource and the WCPOS payment ledger.

  An order list page now leaves out an order the connector cannot read and counts it in `unreadable`, instead of failing the whole page. An order whose payment record the connector cannot read carries `paymentRecordUnreadable`.

- 5b8ad63: A WooCommerce customer read by search, get, create or update now carries its `billing` and `shipping` address, mapped from the Woo address fields under `CustomerAddress` names. Empty and null fields are left out, an address with no field left is left out, and shipping never carries an email. An edit that saves a read customer's address back now sends the stored address instead of a blank one.

  A customer whose Woo billing holds only contact details (name, company, email, phone) now reads with a `billing` of those fields. A picked customer's address reaches a sale only on a store whose POS tax basis (`tax_based_on`) is billing or shipping and that takes order.create 8: there it sets the tax location and goes on the order. On a store taxed on its base address, nothing about the sale changes.

- c5e8951: Product and variation documents keep WooCommerce's `low_stock_amount`; the product schema goes to version 4, so a till resyncs its products once.
- 1d16b4f: Stock WCPOS 2.0.4+ stores (2.0 line) without the `order_create_v5` flag take order.create 6 (fees, shipping, custom lines, coupons).
- 099c8bc: Stock WCPOS 1.10.20+ stores with no capability flags take order.create 7 (fees, shipping, custom lines, coupons, notes); a `none` shipping line carries its tax status to the store.
- cc6f6cf: `StoreSettings` gains `preventOverselling` and `StockLevel` gains `backorders` (`no` | `notify` | `yes`). The WooCommerce connector reads the store's `prevent_overselling` and each product's and variation's `backorders`, which WCPOS v2's stock guard needs. The product schema goes to version 3, so a till resyncs its products once.
- 2de9dca: Send `X-WCPOS-Protocol: 3`, and pay WCPOS 2.0.x sales through the payment ledger: the order is pushed `pending`, then each payment is recorded (or a free sale closed) before the sale counts as applied. WCPOS 1.10.x and fork stores get the same push body as before. A ledger sale whose store total differs from the till's is refused before any payment is recorded, and a payment the store may have recorded is retried rather than reported unpaid.
- b465d5f: Reads WCPOS 2.0's registers (`listRegisters`) and the store's variance threshold (`registerApproval`).
- 33d9d27: Sends register sessions, movements and closures to WCPOS 2.0 (`createWooRegisterTransport`, `wooApproveSession`) and reads the store's `register_sessions` setting as `register: 3`.
- 23a6813: `StoreSettings.moneyFormat` carries the store's own money format (core's `MoneyFormat`). The WooCommerce connector fills it from WCPOS's store row (currency position, thousand and decimal separators, decimals) and WooCommerce's currency symbol, so CAD reads `$`; pass it to `CurrencyProvider`'s `format`.

### Patch Changes

- 1b9f3e0: Internal tidy: the WooCommerce order, customer and order-push code use `WCPOS_UUID_META_KEY` instead of spelling the meta key, and stale doc comments are corrected (the Woo coupon order.create version, Medusa's ignored `maxPages` advice, the errors Vendure's `gql` throws). Behaviour unchanged.
- e69a10b: Internal tidy: the customer row read, the payment-ledger check and the stored-line lookup are each written once. Behaviour and exports unchanged.
- 74b6cac: Internal tidy: the command transport resolves its capability options in one place. No behaviour change.
- 5358713: Internal tidy: the store-settings and payment-method reads share one 401/403 refusal check. Errors are unchanged.
- 2e98257: On a store whose prices exclude tax, a fee or shipping charge entered as including tax is sent at its 6-decimal net, so the store's tax and total equal the till's (before this, they could differ by 0.01 either way, depending on the rate).
- 81c579a: The closures and registers readers ask for their own route before the store list, so a store without them gets the empty answer.
- 3820381: Fix: a WooCommerce order read reports the payments the order actually holds. These are the captured rows of the WCPOS payment ledger, or, for an order without one, a single payment of the total only when the order is paid. An unpaid order no longer reads as fully paid.
- 316f607: The product pull accepts WCPOS 2.0.x's bare-array /variations answer as well as 1.10.x's sync envelope.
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

- 821fd07: On a tax-inclusive store, a line with a coupon now posts its net before the coupon, so WooCommerce applies the coupon once and stores the total the till charged (it applied it twice: FIVEOFF stored 7.25 against 12.25 charged).
  - @tallyui/core@3.20.1

## 3.20.0

### Minor Changes

- 749894f: `StoreOrderPage` gains an optional `total`, every order the query matches, and the WooCommerce connector fills it from `X-WP-Total`, for v2's "Showing N of M" (#769).
- 5f3475b: `StoreSettings` gains `taxClasses`, each tax class's slug and display name, and the WooCommerce connector fills it from `taxes/classes`, so a renamed class shows its WooCommerce name (#770).

### Patch Changes

- Updated dependencies [749894f]
- Updated dependencies [5f3475b]
  - @tallyui/core@3.20.0

## 3.19.0

### Minor Changes

- a3387fc: Customers carry an optional `createdAt`, and the optional connector method `searchCustomersPage` returns a page of a customer search with the store's total (`CustomerPage`); the WooCommerce connector fills both, from `date_created_gmt` and the `X-WP-Total` header (#680).
- 434c143: order.create version 8 taxes a sale on the customer's address (#722, step 2). Version 8 is version 7 plus `payload.taxAddress` (`'billing'` or `'shipping'`, the address the till matched the rates against) and the customer's `billing` and `shipping` addresses. A till sends 8 only when a sale was taxed on one of the customer's addresses, and never downgrades such a sale: capped below 8, `toOrderCreateEnvelope` throws `UnsupportedOrderVersionError(8, cap)` and the outbox sends it at 8, never at a version whose server would tax it on the base. A sale taxed on the base sends the same bytes as before. The server precheck refuses `taxAddress` or customer addresses below 8, and 8 without `taxAddress`.

  `@tallyui/pos`: `saleTaxContexts(settings, { orderCreateVersion })` re-matches rates by the customer's address only from order.create 8 (`TAX_ADDRESS_ORDER_CREATE_VERSION`); without the option, or below 8, every customer gets the store's context. `finalizeOrder` takes `taxLocation` and stores the tax address with the customer's addresses. `useSale` refuses a customer whose rates differ from the sale's once tender has begun (`CUSTOMER_RETAX_REFUSED`), telling the cashier to cancel the payment and change the customer in the cart, or start a new order. This is an interim: #759 re-taxes the sale on a customer change, as WCPOS v2 does. `pos_orders` moves to schema 12; its migration is the identity, and a schema-11 till opening a schema-12 store finds no orders.

  `@tallyui/connector-woocommerce`: `wooStoreSettings` fills `taxRateTable` whenever the store has a base address and advertises order.create 8 where it advertised 7. `toWooOrderPayload` sends a version-8 sale's tax address as WCPOS's `_woocommerce_pos_tax_based_on` meta, with the customer's billing and shipping addresses.

- f819768: `receiptTemplates()` lists the store's renderable print templates; WooCommerce reads them from the WCPOS templates route and labels them with the `wcpos` data model.
- 3a6eb07: `SyncContext` takes an optional `fetch`, resolved per request and defaulting to `globalThis.fetch`, so a host can pass a wrapper such as `meteredFetch` to count requests.
  The WooCommerce connector sends every pull, reconcile, settings, payment-methods, receipt-templates and customers request through `context.fetch` when it is set.
- 564433e: `listOrders` now filters order history on the server. The connector declares `orderFilters` (`status`, `customerId`, `cashierId`, `storeId`, `createdVia`, `dateRange`, also exported as `WOO_ORDER_FILTERS`) and sends them to WCPOS `wcpos/v2/orders` as `status`, `customer`, `pos_cashier`, `pos_store`, `created_via` and `after`/`before`, with `dates_are_gmt=true` and the bounds converted to WooCommerce's strict whole-second comparison. `registerId` and `paymentMethod`, which WCPOS does not filter on, are refused with `UnsupportedOrderFilterError` before any request instead of being dropped, and an id that is not all digits, or an empty `status` or `createdVia`, resolves an empty page without a request.
- 5ebdb30: The WooCommerce connector's `paymentMethods` lists the store's POS-enabled payment gateways from WCPOS's `wcpos/v2/payment-methods` route, with money limits and cash rounding in minor units, and falls back to cash and the card terminal on a plugin older than 2.0.0 (#679).
- be21652: A sale's note reaches the WooCommerce order as its customer note (order.create 7, ADR-083), on stores that take coupon orders; on other stores the till shows the note as not sent.
- 13708fa: The WooCommerce connector reads the store's tax basis and base tax address (#722, step 1). When the store calculates taxes, `wooStoreSettings` sets `taxBasedOn` from the store's `tax_based_on` in `wcpos/v2/stores` (normalised, so anything other than `base`, `billing` or `shipping` reads as `base`), and `baseTaxAddress` to the same address it already matches rates against (`tax_address` when it has a country, else the `store_*` fields), with each field a string. It leaves `baseTaxAddress` out when neither address has a country, and sets neither field when taxes are off. These fields are for display only. The connector does not fill `taxRateTable` and does not tax by the customer's address, so the rates the cart uses and every amount stay the same. Per-customer taxing comes later, together with an order.create change so that the server agrees.

### Patch Changes

- 369b380: Variable products from WCPOS 1.10.20 and later no longer fail validation in dev builds: a product's stored `meta_data` now keeps only the entries with string values, so object meta such as `_woocommerce_pos_variable_prices` is dropped (#713).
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

### Minor Changes

- 455c39f: `StoreSettings` gains an optional `allTaxRates`: every tax rate the store defines, with where it applies, for an app's "View all tax rates" table (`StoreTaxRate`, `StoreTaxRateLocation`). The WooCommerce connector fills it from the `/taxes` rates it already reads; the filtered `taxRates` and `taxRatesPpm` the cart uses are unchanged (#669).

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

### Minor Changes

- add0b19: `searchCustomers` now lists a first page of customers, by last name as WCPOS v2's customer picker does, when the query is empty or whitespace, so a customer dropdown can show customers as soon as it opens.

### Patch Changes

- Updated dependencies [c2319ab]
  - @tallyui/core@3.14.0

## 3.13.0

### Minor Changes

- 135eda4: `CustomerServiceError` now has an optional `status`: the HTTP status the store answered with, or undefined when no response came. The WooCommerce, Medusa and Vendure connectors set it, so a retry can check the status instead of parsing the message.
- e4e59d7: The WooCommerce connector now has `updateCustomer`: it edits a customer's name, email, phone, company, billing and shipping addresses and tax ids through WCPOS's own `push/customers` update, the same route `createCustomer` uses.

### Patch Changes

- 6014050: A catalogue reconcile pass that lists no page now skips the deletion check, so it no longer raises a false "kept on this till" message every hour (#376). The WooCommerce catalogue check now restarts in full after its listing fails on a fresh pass, instead of resuming and skipping deletions for a day (#376).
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

### Minor Changes

- 6a6e925: A line's picked "Any" options go to WooCommerce as line meta, keyed as WooCommerce keys a local attribute, so the order shows the cashier's choice instead of an empty value. Every line without picks is sent as before (#495).
- e32dda1: Order history and reprint (G7, ADR-081). `TallyConnector` gains optional `listOrders` and `getOrders`, which read the store's orders online as `StoreOrder`s, with the store's line ids and prior refunds; a connector without them is unchanged. The WooCommerce connector implements both over WCPOS `wcpos/v2/orders`. `@tallyui/pos` adds `buildReceiptDataFromPosOrder` and `buildReceiptDataFromStoreOrder`, which build a receipt marked as a reprint (`fiscal.is_reprint`, `reprint_count`) from a stored order, and `Receipt` takes a prebuilt `receipt` and a `doneLabel`.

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

### Minor Changes

- 133faac: The WooCommerce connector sends a coupon sale (#501, ADR-077 step d4a-woo).
  - A store that lists `order_create_v5` and passes the coupons gate (plugin 1.9.0 or later) is advertised `orderCreate: 6`. `WOO_ORDER_CREATE_VERSION` is still 5.
  - `createWooCommandTransport` takes `acceptsCoupons` (a boolean or a function, read at push time). Absent or false, a sale that still carries coupons is refused as `coupon_invalid` (`storeCode: 'coupons_unsupported'`) without a request, so wire it to the store's `coupons` capability to send coupon sales.
  - A version-6 envelope with coupons is pushed with `coupon_lines` (the codes, in the order applied), and each line carries its POS price and regular price in `_woocommerce_pos_data`, so WooCommerce applies the coupons to the till's prices.
  - On a tax-inclusive line, `price` is the gross unit price after the line's own discounts, taken from the till's stored line; without it the order is refused as `unsupported_tax_mode`.
  - A store's coupon refusal (`woocommerce_rest_invalid_coupon`) is rejected as `coupon_invalid`, never retried, with the store's message as plain text, `storeCode`, and `couponCode` when the message names a coupon of the sale.
  - A store total that differs after the order is created stays `applied`, with the store order's refs and the `total_mismatch` warning (ADR-077's R4 exception).
  - An envelope without coupons is pushed exactly as before.

### Patch Changes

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

- a3dc028: The order builder can apply WooCommerce coupons (#501, ADR-077 step d1). `createOrderBuilder` takes an optional `couponContext` (the coupon configs, product categories and the store's sequential-discount setting), and `setCoupons(codes)` replays the codes through the ported engine on a WooCommerce tax context. The order then carries `coupons` (`{ code, discountMinor, discountTaxMinor }`), its lines and totals are the post-coupon figures, and `display.coupons` shows one row per coupon while the display lines keep their pre-coupon amounts. Codes are trimmed, lower-cased and deduplicated. An unknown code, or one that excludes sale items, throws a `RangeError`. Other tax contexts ignore the codes. Drafts do not save coupons yet (step d2), and `useSale` does not expose them yet (step d3). `@tallyui/core` also exports `woocommerceCoupons.calculateOrderTotals` and `StoreSettings.calcDiscountsSequentially`, which the WooCommerce connector now reads from the store's settings.
- 006cfb2: `ServerCapabilities` gains an optional `coupons` (#501, ADR-077 ruling R3). Absent means the store does not accept an order's coupons. The WooCommerce connector's `readWooCapabilities` now also reads `GET wcpos/v2/site`. `coupons` is true only when its `wcpos_version` is woocommerce-pos 1.9.0 or later; every unclear or failed read gives false. `orderCreate` is decided as before. Nothing reads `coupons` yet.
- 19093c2: The WooCommerce connector now has a `coupons` collection (#500, ADR-077 amendment 2). Its only source is a catalogue reconcile over the store's published coupons. Each coupon's fingerprint is `date_modified_gmt|usage_count|used_by`, because using a coupon does not move its modified time. A coupon whose fingerprint differs is refetched by id. A draft arrives deleted. A coupon that is trashed or no longer published is removed only after the store confirms it by id. `TallyConnector.reconcile` gains an optional `coupons` key. A connector without it has no coupons. Nothing reads the collection yet, and no app starts the coupons reconcile yet.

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

### Minor Changes

- 6158b2a: Variation attributes through the product traits (#494). Core adds `VariantSummary.options` (the variant's value in each option group, keyed by group name; a group the variant accepts any value of has no key), the `VariantOptionGroup` type and the optional `ProductTraits.getVariantOptions` (the option groups in the backend's display order). The WooCommerce connector implements both: groups are the parent's attributes with `variation: true`, by `position`, with an `id` only for global attributes; replication now keeps each variation attribute's numeric `id`. Additive: no schema change, and variations stored before this release gain the id when they are next pulled.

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

- 692b6f9: `readWooCapabilities` reports `orderCreate: 5` only when the store's `/status` capabilities list `order_create_v5`, which only the TallyUI fork of the plugin advertises. A store that does not list it, whatever its WCPOS version or payment list support, gets `orderCreate: 3`, so the till does not offer fees, shipping or custom lines there and never sends them. The connector no longer requests `/site`.
  - @tallyui/core@3.5.3

## 3.5.2

### Patch Changes

- @tallyui/core@3.5.2

## 3.5.1

### Patch Changes

- 11564ed: `readWooCapabilities` reports `orderCreate: 5` only for a store that proves it takes version 5: `/wcpos/v2/status` lists `order_create_v5` or `order_payments_list`, or `/wcpos/v2/site` reports WCPOS 1.10.20 or later (the oldest release with a proven v5 push). Any other store, including one whose version cannot be read, gets `orderCreate: 3`, so fees, shipping and custom lines are not offered there.
  - @tallyui/core@3.5.1

## 3.5.0

### Minor Changes

- a5b432e: Products report flat categories with string ids through the new optional `getCategories` trait (WooCommerce and Medusa categories, Vendure collections, Shopify product type). `@tallyui/pos` adds `productCategories`, `listCategories` and `inCategory`, which fall back to `getCategoryNames` for connectors without the trait.

### Patch Changes

- Updated dependencies [a5b432e]
  - @tallyui/core@3.5.0

## 3.4.0

### Patch Changes

- 268d8a4: WooCommerce orders carry a discounted line as a price override, as WCPOS does: its `subtotal` equals its discounted `total`, so WooCommerce's discount total shows coupons only (ADR-077). A discounted tax-inclusive line is no longer refused: it pushes its stored 6dp net.
- bf1c33d: The WooCommerce transport maps order.create version 5: fees as `fee_lines`, shipping as `shipping_lines` and custom lines as a WCPOS misc product (`product_id` 0 with `_woocommerce_pos_data`), and the connector now reports `orderCreate: 5`.
  - @tallyui/core@3.4.0

## 3.3.0

### Patch Changes

- f604f87: Orders with fees, shipping or custom lines can be completed and sent as `order.create` version 5 to a store that
  accepts it (others refuse at completion, naming the plugin upgrade). `pos_orders` moves to version 8, which also
  records the woocommerce tax rounding (ADR-075, ADR-076). **Version 8 is one-way: a till that opens this release
  can't go back.**
- cec1088: The WooCommerce transport pushes tax-inclusive lines with the till's 6dp ex-tax net, as WooCommerce rebuilds a line's tax from it (ADR-076); a discounted tax-inclusive line is still refused. `CommandTransport.send` takes an optional, local-only `OrderTransportContext`.
- 9f7cffe: A WooCommerce order can carry several payments when the store's plugin records the list
  (`order_payments_list`): the primary tender names the payment method and `_woocommerce_pos_payments` keeps all of
  them. `ServerCapabilities.multiplePayments` tells the app whether to offer split tender. The connector also reports `lineTax: { none: true, classes: true }` itself, since WCPOS has no `/tally/v1/info`.
- c7aa412: Woo products carry `tax_class` and `tax_status` (schema version 2: a till resyncs its products once) through the `getTaxClass`/`getTaxStatus` traits. Core adds the optional `getTaxStatus` trait, which the cart and `addProduct` pass to the line.
- 611ce1c: The connector now reads the store's tax settings and capabilities (the WooCommerce tax strategy, ADR-076); `parseTaxRounding` accepts the `woocommerce` granularity.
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

### Patch Changes

- @tallyui/core@3.2.0

## 3.1.1

### Patch Changes

- f2a1a0f: Customers on WCPOS 1.10.x (`searchCustomers`, `getCustomer`, `createCustomer` over `wcpos/v2/customers` and `push/customers`) and `emailReceipt` over `wcpos/v2/orders/<id>/email`, with the same contract as the Vendure connector.
- Updated dependencies [63a7431]
  - @tallyui/core@3.1.1

## 3.1.0

### Patch Changes

- @tallyui/core@3.1.0

## 3.0.4

### Patch Changes

- @tallyui/core@3.0.4

## 3.0.3

### Patch Changes

- 1d8cbc0: catalogueEntries accepts a trait context and no longer requires getVariants (a product without it sells as one variant from its own traits); Catalogue passes its currency; connector-woocommerce adds getVariants for non-variable products (variable products need their variations synced, a later release).
- 843a06b: createWooCommandTransport sends the order outbox's order.create commands to WCPOS 1.10.x's wcpos/v2/push/orders as paid orders (one cash or card payment, tax-exclusive or untaxed stores; ADR-073).
- 21823a4: Variable products carry their variations, read from WCPOS 1.10.x's flat wcpos/v2/variations route (no per-product route exists there), so getVariants returns them (titled from their attribute options). The products collection schema goes to version 1, so the catalogue resyncs once.
  - @tallyui/core@3.0.3

## 3.0.2

### Patch Changes

- @tallyui/core@3.0.2

## 3.0.1

### Patch Changes

- d29d97d: Read WCPOS 1.10.x product uuids from the `_woocommerce_pos_uuid` meta and barcodes from `global_unique_id` when the top-level fields are absent, so the connector syncs from the released WCPOS Free plugin (1.10.20).
  - @tallyui/core@3.0.1

## 3.0.0

### Minor Changes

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

- ad18929: The WooCommerce connector names its auth failures, so the app can tell "sign in again" apart from "store broken": a 401 or 403 from the product pull rejects with `ConnectorUnauthorizedError` (re-exported from the connector, as Medusa does), and `auth.getHeaders` without a WCPOS token throws `WooMissingTokenError`, a subclass of `ConnectorUnauthorizedError`, instead of sending `Bearer undefined`. Other HTTP errors keep their message and class.
- 136343c: The WooCommerce connector gets a daily reconciliation pass (#248, part B), a safety net for edits the incremental pull can miss: the spring-forward hour, an over-excluding filter, a same-second edit, a shift without `X-WP-Total`, trashed or unpublished products, and stock written without a modified-time bump.

  - `reconcile.catalogue` lists the published catalogue with no date filter, comparing date, stock quantity and stock status. It re-reads deletion candidates by id and removes only those that are gone, trashed or unpublished. Everything else it re-pulls through the collection's own pull.
  - `replication.products` now combines the product pull with the reconcile feed, with `legacyKey: 'products'`, so existing installs keep their checkpoint.
  - A product the store cannot be asked about (no numeric id) is never deleted.
  - The WCPOS bulk-ID fast path is read from `wcpos/v2/status` `capabilities` (`products_id_fast_path`). It stays dormant until wcpos/woocommerce-pos#2113 ships.
  - `@tallyui/database`: the catalogue runner's gate check has a 60-second floor, so a bad interval can no longer re-arm it on every tick.

- ddd9e85: The WooCommerce catalogue reconcile uses the WCPOS products fast path (#313). When `wcpos/v2/status` lists `products_id_fast_path` in `capabilities`, the whole catalogue is listed in one request (`per_page=-1`, `_fields=id,date_modified_gmt,stock_quantity,stock_status`) instead of pages of 100. A store that refuses it, or answers with something that is not a list, is listed page by page in the same pass.

  - **Keyed on the remote id:** both WooCommerce listings key on the numeric product id, never the till-local uuid.
  - **`CatalogueReconcileAdapter.matchKey`** (core, optional): an adapter whose listing carries no primary key declares how to match a local document. The catalogue runner indexes the local documents by it for each pass. Deletion is unchanged: `confirmGone`, then the mass-delete brake, by primary key.
  - **`remote` on the keyed reconcile feed** (core, optional): a listed product the till does not hold yet is matched back by its remote id, so it is delivered rather than dropped.

- fb4b983: A `jwt_auth_*` 403 is now `WooTokenRefusedError` (`store_misconfigured`, `fixedBy: 'store'`, with a `fix`), replacing `WooPluginUpdateRequiredError` (#360). The old error told the store owner to update to WCPOS 1.10.8, but the same 403 also arrives on 1.10.8 and later, so the new one names no version: "The store refused the sign-in token (403). Ask the store owner to check the JWT Authentication plugin's settings, or pair the till again." `SyncStatus` shows "a setting on the online store needs changing" with the fix. **Breaking for importers:** `WooPluginUpdateRequiredError` is no longer exported.
- 508876e: The WooCommerce connector now requires **WooCommerce 5.8 or later** (for `modified_after` on the products route; `dates_are_gmt` arrived in 5.4).

  - **The GMT question goes to the store.** The product pull asks the store whether anything changed since the last pass, in GMT: the mark request sends `modified_after=<last mark>&dates_are_gmt=true`, and an empty answer ends the poll. Before, the pull compared the first row of a local-time sort, so in a daylight-saving fall-back hour an edit could wait until the next one.
  - **Stores that ignore the filter are refused.** If a store returns a product outside the requested window (WooCommerce before 5.8, or a proxy that drops the parameter), the pull throws the new `WooDateFilterError` (`code: 'unsupported_store'`) instead of trusting it.
  - **Dates carry no offset.** Dates are sent as GMT digits without an offset, because WordPress parses an offset-bearing date in the site's timezone before it compares it with the GMT column.
  - The connector has a README.

- 3b206d6: The connector now authenticates with a WCPOS bearer token and the `X-WCPOS: 1` header against `<site>/wp-json/wcpos/v2` (WCPOS Free 1.10.0 or later); the consumer key and secret fields are removed; a pulled product without a uuid throws `WooMissingUuidError`.
- cbf26fd: The WooCommerce connector sends WCPOS's protocol signal, so a WCPOS 2.0 store does not refuse it (#296). Every request carries `X-WCPOS-Protocol: 2` and `X-WCPOS-Client: tallyui/<connector version>`. WCPOS's 2.0 gate refuses POS-marked `wcpos/v2` requests without protocol 2, and protocol 2 is a pure declaration the connector already conforms to. The headers are harmless on WCPOS 1.x.

  If a store still answers 426 (`wcpos_update_required`), the new `WooTillUpdateRequiredError` (`till_update_required`, fixed by the till) stops the product pull after one request. `SyncStatus` then tells the cashier: "Products aren't updating: this till needs updating."

### Patch Changes

- 7fee0c1: A WooCommerce product whose uuid changed in the store is replaced on the till in one pass (#331). The till delivers it under its new uuid and removes the old copy. Before this fix, it removed the old copy and dropped the new one, so the product was missing until the next daily check, and it was removed without the usual by-id check.

  - **The reconcile feed:** when an entry that has a local copy is fetched back under a different primary key but the same remote id, the feed delivers that document as well as removing the old copy.
  - **`combinePullAdapters`** takes an optional `key` for resolving duplicates across its sub-adapters. It defaults to `doc.id`, as before. WooCommerce passes the uuid (its primary key): two documents that share a store id, such as a product's new copy and its old copy's removal, must both reach the collection.

- d225c58: Internal `@tallyui/*` peer dependencies are published as a caret range (for example `^2.1.0`) instead of an exact version. The packages still release together at one version.
- 1223353: A stale duplicate copy of a store product no longer stays on the till for good (#369). When two local products share one store id, the catalogue check now makes the copy its index did not pick a deletion candidate, and logs a `duplicate` event with the code `duplicate_match_key`. The copy is tombstoned only when `confirmGone` proves the store doesn't back it, and the mass-delete brake still applies. WooCommerce's `confirmGone` now also confirms a local whose id is live but whose uuid isn't the store's for that id. The store listing is the source of truth, and a later pull restores anything the store still backs.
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

- d9ecbb8: Only WCPOS's own protocol gate counts as "this till needs updating" (#302):

  - **The plugin's gate:** a 426 whose body carries `code: "wcpos_update_required"` still raises `WooTillUpdateRequiredError`.
  - **Any other 426** (from a proxy or another plugin, or with no or another body) is now a transient error, retried with backoff, so it never tells a cashier to update the till.

  The built connector now bundles only its version from `package.json`, not the whole file.

- 154e552: The product pull sends `dates_are_gmt=true` with every `modified_after`, so WooCommerce compares the GMT checkpoint against `post_modified_gmt` instead of the store's local time; on a store west of UTC the next pull no longer skips edits made in between.
- 87087f1: When the catalogue check's fast path fails, or answers with something that is not a list, the page-by-page fallback now starts with an empty page (#331). Its first request then takes its own request-budget slot, as the status read does, instead of sharing the failed fast-path request's slot. A pass that falls back reports one more page.
- e0f0afb: The WooCommerce product pull makes one request per quiet poll in two more cases: after the most recently edited product is trashed (the store's newest product is then older than the pull's lower bound; it was 3 requests), and on a store with no products (it was 4). The stored `restarts` counter is gone: every shrink of the window restarts the pass, bounded by the per-call request budget. A stored checkpoint that still carries `restarts` keeps working.
- a0256e1: The product pull no longer skips products that share a `date_modified_gmt` second across a page boundary. It pulls in passes, like the Medusa connector: each pass fixes an inclusive lower bound (`modified_after` one second earlier), pages that window by product id with an offset, restarts if `X-WP-Total` drops between pages (after three restarts, a fresh pass starts in the same call), ends on a short or empty page when a proxy strips `X-WP-Total`, and moves the lower bound to the newest `date_modified_gmt` in the store when the pass began. Because RxDB does not store the checkpoint of a pull that returns no documents, the handler never carries state in an empty result: a pass that ends on an empty page chains into the next pass in the same call, and each call makes at most four requests. When nothing has changed since the last pass, the pull makes one small request and returns nothing. `WooProductCheckpoint` is now `{ modified, offset, pass_mark?, pass_count?, restarts? }`; a stored `{ id, modified }` checkpoint is read as the start of a pass.
- b8aba84: The product pull marks every product whose `status` is not `publish` (draft, pending, private, or none) as `_deleted`, so RxDB removes it from the POS catalogue, and a product that is published again comes back. The pull still reads every status through the modified-date cursor and sends no `status` parameter, so a product that goes from published to draft is seen and removed rather than left on the till.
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

- [#330](https://github.com/TallyUI/tallyui/pull/330) [`ddd9e85`](https://github.com/TallyUI/tallyui/commit/ddd9e85008f43e780cc0ee3754463eb7aa819a2a) Thanks [@kilbot](https://github.com/kilbot)! - The WooCommerce catalogue reconcile uses the WCPOS products fast path (#313). When `wcpos/v2/status` lists `products_id_fast_path` in `capabilities`, the whole catalogue is listed in one request (`per_page=-1`, `_fields=id,date_modified_gmt,stock_quantity,stock_status`) instead of pages of 100. A store that refuses it, or answers with something that is not a list, is listed page by page in the same pass.

  - **Keyed on the remote id:** both WooCommerce listings key on the numeric product id, never the till-local uuid.
  - **`CatalogueReconcileAdapter.matchKey`** (core, optional): an adapter whose listing carries no primary key declares how to match a local document. The catalogue runner indexes the local documents by it for each pass. Deletion is unchanged: `confirmGone`, then the mass-delete brake, by primary key.
  - **`remote` on the keyed reconcile feed** (core, optional): a listed product the till does not hold yet is matched back by its remote id, so it is delivered rather than dropped.

### Patch Changes

- [#333](https://github.com/TallyUI/tallyui/pull/333) [`7fee0c1`](https://github.com/TallyUI/tallyui/commit/7fee0c19d57eb45130549101e5dd32cf593fdeea) Thanks [@kilbot](https://github.com/kilbot)! - A WooCommerce product whose uuid changed in the store is replaced on the till in one pass (#331). The till delivers it under its new uuid and removes the old copy. Before this fix, it removed the old copy and dropped the new one, so the product was missing until the next daily check, and it was removed without the usual by-id check.

  - **The reconcile feed:** when an entry that has a local copy is fetched back under a different primary key but the same remote id, the feed delivers that document as well as removing the old copy.
  - **`combinePullAdapters`** takes an optional `key` for resolving duplicates across its sub-adapters. It defaults to `doc.id`, as before. WooCommerce passes the uuid (its primary key): two documents that share a store id, such as a product's new copy and its old copy's removal, must both reach the collection.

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

- [#228](https://github.com/TallyUI/tallyui/pull/228) [`ad18929`](https://github.com/TallyUI/tallyui/commit/ad1892916f57a79de120371d9d3450ae1fe8c907) Thanks [@kilbot](https://github.com/kilbot)! - The WooCommerce connector names its auth failures, so the app can tell "sign in again" apart from "store broken": a 401 or 403 from the product pull rejects with `ConnectorUnauthorizedError` (re-exported from the connector, as Medusa does), and `auth.getHeaders` without a WCPOS token throws `WooMissingTokenError`, a subclass of `ConnectorUnauthorizedError`, instead of sending `Bearer undefined`. Other HTTP errors keep their message and class.

- [#305](https://github.com/TallyUI/tallyui/pull/305) [`136343c`](https://github.com/TallyUI/tallyui/commit/136343c74aaa647e4155c37b88f120cd406c68f1) Thanks [@kilbot](https://github.com/kilbot)! - The WooCommerce connector gets a daily reconciliation pass (#248, part B), a safety net for edits the incremental pull can miss: the spring-forward hour, an over-excluding filter, a same-second edit, a shift without `X-WP-Total`, trashed or unpublished products, and stock written without a modified-time bump.

  - `reconcile.catalogue` lists the published catalogue with no date filter, comparing date, stock quantity and stock status. It re-reads deletion candidates by id and removes only those that are gone, trashed or unpublished. Everything else it re-pulls through the collection's own pull.
  - `replication.products` now combines the product pull with the reconcile feed, with `legacyKey: 'products'`, so existing installs keep their checkpoint.
  - A product the store cannot be asked about (no numeric id) is never deleted.
  - The WCPOS bulk-ID fast path is read from `wcpos/v2/status` `capabilities` (`products_id_fast_path`). It stays dormant until wcpos/woocommerce-pos#2113 ships.
  - `@tallyui/database`: the catalogue runner's gate check has a 60-second floor, so a bad interval can no longer re-arm it on every tick.

- [#244](https://github.com/TallyUI/tallyui/pull/244) [`508876e`](https://github.com/TallyUI/tallyui/commit/508876eb9f9d5203628f00aa048dd8ef6aea2547) Thanks [@kilbot](https://github.com/kilbot)! - The WooCommerce connector now requires **WooCommerce 5.8 or later** (for `modified_after` on the products route; `dates_are_gmt` arrived in 5.4).

  - **The GMT question goes to the store.** The product pull asks the store whether anything changed since the last pass, in GMT: the mark request sends `modified_after=<last mark>&dates_are_gmt=true`, and an empty answer ends the poll. Before, the pull compared the first row of a local-time sort, so in a daylight-saving fall-back hour an edit could wait until the next one.
  - **Stores that ignore the filter are refused.** If a store returns a product outside the requested window (WooCommerce before 5.8, or a proxy that drops the parameter), the pull throws the new `WooDateFilterError` (`code: 'unsupported_store'`) instead of trusting it.
  - **Dates carry no offset.** Dates are sent as GMT digits without an offset, because WordPress parses an offset-bearing date in the site's timezone before it compares it with the GMT column.
  - The connector has a README.

- [#226](https://github.com/TallyUI/tallyui/pull/226) [`3b206d6`](https://github.com/TallyUI/tallyui/commit/3b206d60649bf1cf998f3f0ecfd1378243bd4d79) Thanks [@kilbot](https://github.com/kilbot)! - The connector now authenticates with a WCPOS bearer token and the `X-WCPOS: 1` header against `<site>/wp-json/wcpos/v2` (WCPOS Free 1.10.0 or later); the consumer key and secret fields are removed; a pulled product without a uuid throws `WooMissingUuidError`.

- [#299](https://github.com/TallyUI/tallyui/pull/299) [`cbf26fd`](https://github.com/TallyUI/tallyui/commit/cbf26fd25ae98e4289548d1ef556fefe272a4124) Thanks [@kilbot](https://github.com/kilbot)! - The WooCommerce connector sends WCPOS's protocol signal, so a WCPOS 2.0 store does not refuse it (#296). Every request carries `X-WCPOS-Protocol: 2` and `X-WCPOS-Client: tallyui/<connector version>`. WCPOS's 2.0 gate refuses POS-marked `wcpos/v2` requests without protocol 2, and protocol 2 is a pure declaration the connector already conforms to. The headers are harmless on WCPOS 1.x.

  If a store still answers 426 (`wcpos_update_required`), the new `WooTillUpdateRequiredError` (`till_update_required`, fixed by the till) stops the product pull after one request. `SyncStatus` then tells the cashier: "Products aren't updating: this till needs updating."

### Patch Changes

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

- [#308](https://github.com/TallyUI/tallyui/pull/308) [`d9ecbb8`](https://github.com/TallyUI/tallyui/commit/d9ecbb83be8f73962192ef19d27edbdb191e5c38) Thanks [@kilbot](https://github.com/kilbot)! - Only WCPOS's own protocol gate counts as "this till needs updating" (#302):

  - **The plugin's gate:** a 426 whose body carries `code: "wcpos_update_required"` still raises `WooTillUpdateRequiredError`.
  - **Any other 426** (from a proxy or another plugin, or with no or another body) is now a transient error, retried with backoff, so it never tells a cashier to update the till.

  The built connector now bundles only its version from `package.json`, not the whole file.

- [#227](https://github.com/TallyUI/tallyui/pull/227) [`154e552`](https://github.com/TallyUI/tallyui/commit/154e5521faa6bce5b6cf7515eccabf2f423c2acc) Thanks [@kilbot](https://github.com/kilbot)! - The product pull sends `dates_are_gmt=true` with every `modified_after`, so WooCommerce compares the GMT checkpoint against `post_modified_gmt` instead of the store's local time; on a store west of UTC the next pull no longer skips edits made in between.

- [#244](https://github.com/TallyUI/tallyui/pull/244) [`e0f0afb`](https://github.com/TallyUI/tallyui/commit/e0f0afbe00e23e00cd7d0cc8d6bf4338aff2611b) Thanks [@kilbot](https://github.com/kilbot)! - The WooCommerce product pull makes one request per quiet poll in two more cases: after the most recently edited product is trashed (the store's newest product is then older than the pull's lower bound; it was 3 requests), and on a store with no products (it was 4). The stored `restarts` counter is gone: every shrink of the window restarts the pass, bounded by the per-call request budget. A stored checkpoint that still carries `restarts` keeps working.

- [#233](https://github.com/TallyUI/tallyui/pull/233) [`a0256e1`](https://github.com/TallyUI/tallyui/commit/a0256e100bec0a5139a84d15fef61ef51a3033f2) Thanks [@kilbot](https://github.com/kilbot)! - The product pull no longer skips products that share a `date_modified_gmt` second across a page boundary. It pulls in passes, like the Medusa connector: each pass fixes an inclusive lower bound (`modified_after` one second earlier), pages that window by product id with an offset, restarts if `X-WP-Total` drops between pages (after three restarts, a fresh pass starts in the same call), ends on a short or empty page when a proxy strips `X-WP-Total`, and moves the lower bound to the newest `date_modified_gmt` in the store when the pass began. Because RxDB does not store the checkpoint of a pull that returns no documents, the handler never carries state in an empty result: a pass that ends on an empty page chains into the next pass in the same call, and each call makes at most four requests. When nothing has changed since the last pass, the pull makes one small request and returns nothing. `WooProductCheckpoint` is now `{ modified, offset, pass_mark?, pass_count?, restarts? }`; a stored `{ id, modified }` checkpoint is read as the start of a pass.

- [#229](https://github.com/TallyUI/tallyui/pull/229) [`b8aba84`](https://github.com/TallyUI/tallyui/commit/b8aba849b08dbdc90ed31f7dfe3e916e40f58616) Thanks [@kilbot](https://github.com/kilbot)! - The product pull marks every product whose `status` is not `publish` (draft, pending, private, or none) as `_deleted`, so RxDB removes it from the POS catalogue, and a product that is published again comes back. The pull still reads every status through the modified-date cursor and sends no `status` parameter, so a product that goes from published to draft is seen and removed rather than left on the till.

- Updated dependencies [[`4de75c2`](https://github.com/TallyUI/tallyui/commit/4de75c2e844d53fdbccd40c4ad4d4004a0641f57), [`894b6ae`](https://github.com/TallyUI/tallyui/commit/894b6aec27fcc157e65e68fee1f8134ef201712f), [`04905ef`](https://github.com/TallyUI/tallyui/commit/04905efd0c23a77159ce0682ed34df4567896bf0), [`faa7cda`](https://github.com/TallyUI/tallyui/commit/faa7cda925c6ca52e47357bd09d920813051c62b), [`9f34416`](https://github.com/TallyUI/tallyui/commit/9f34416619db35733ef85d98b225be5c046d12d5), [`fb57e1d`](https://github.com/TallyUI/tallyui/commit/fb57e1d8d97c3e03603a3bcc49470ce73bdb3b6d), [`898e98b`](https://github.com/TallyUI/tallyui/commit/898e98ba31387bbece8b79c5c0cc50d27f8cd3af), [`75c5dce`](https://github.com/TallyUI/tallyui/commit/75c5dced41a1c99da03614304fc87adad4bc684c), [`ba63f04`](https://github.com/TallyUI/tallyui/commit/ba63f04ef725774ec762a34a619534abb3bf2339), [`0d04d13`](https://github.com/TallyUI/tallyui/commit/0d04d13eff8a3bf7aed7cf747464e145a74dea35), [`78d324e`](https://github.com/TallyUI/tallyui/commit/78d324edabe07b30953c7c0c4c1947455c544bb4), [`24b74fd`](https://github.com/TallyUI/tallyui/commit/24b74fdfe39198c124cac707c31106affd7cc93b), [`54ee98a`](https://github.com/TallyUI/tallyui/commit/54ee98a583d5543538fb0641aa322a87e5f8cfaf), [`27d736e`](https://github.com/TallyUI/tallyui/commit/27d736e4ad8cbba835de31fa8492af28d59deea1), [`e59ebec`](https://github.com/TallyUI/tallyui/commit/e59ebecfc580bc5bca706c8e37fc825281a88cef), [`2ecaa36`](https://github.com/TallyUI/tallyui/commit/2ecaa3661eae0ad8ec5d0ce3a344dc24262f387b), [`901fa66`](https://github.com/TallyUI/tallyui/commit/901fa666f4ab345bf07b2d6b38c6e5dc58596f39), [`bf2d805`](https://github.com/TallyUI/tallyui/commit/bf2d805334c83d4f20f408e185add336331de38e), [`ca0beac`](https://github.com/TallyUI/tallyui/commit/ca0beacdafb14f3b5cae7c7593de23ed82b0d2d5), [`af623c9`](https://github.com/TallyUI/tallyui/commit/af623c91f4c4469e9da9740fcea470ec33f6bc5f), [`ef2f64e`](https://github.com/TallyUI/tallyui/commit/ef2f64ec52c1f3048c603de92acab7685bed8fe8), [`5c90aed`](https://github.com/TallyUI/tallyui/commit/5c90aed083d8245e12a645aafa9c9e6a3e7bbc61), [`668f71f`](https://github.com/TallyUI/tallyui/commit/668f71f6cf06af4a41fe686e98546f25e2e191ee), [`457162d`](https://github.com/TallyUI/tallyui/commit/457162d04dcd3c6f588cdb6ab90efea36081f4df), [`222543b`](https://github.com/TallyUI/tallyui/commit/222543b8c9130d2c79a294603195940143bd611c), [`8141c1c`](https://github.com/TallyUI/tallyui/commit/8141c1cb1591a8b8299ffc00fe4f9a77a7cd8289), [`ce4f796`](https://github.com/TallyUI/tallyui/commit/ce4f796aff7c739cb555b61f9a167cc803d8b5c2), [`6673faf`](https://github.com/TallyUI/tallyui/commit/6673fafcc682e825c94cfc66932da07cabd24e35), [`1f4d0ab`](https://github.com/TallyUI/tallyui/commit/1f4d0ab8006f41586740195831aaa0c9adc17f15), [`5ed6281`](https://github.com/TallyUI/tallyui/commit/5ed62816fe28a3ef3b001600b9d6a08de22d4a7e), [`5a204a9`](https://github.com/TallyUI/tallyui/commit/5a204a949e33f53d6087845d59e4bab1fe4a1474), [`7d1bc98`](https://github.com/TallyUI/tallyui/commit/7d1bc98b842258d67f6d5d380bc925e16e649ca2)]:
  - @tallyui/core@3.0.0-next.0

## 2.0.0

### Major Changes

- [#15](https://github.com/TallyUI/tallyui/pull/15) [`807d8da`](https://github.com/TallyUI/tallyui/commit/807d8dafc973fa7d48ca564da0a5d41935b66f8f) Thanks [@kilbot](https://github.com/kilbot)! - Product replication adapters are now pull-only. The `push` handler is removed from `medusaProductReplication`, `wooProductReplication`, `vendureProductReplication` and `shopifyProductReplication`. Catalogue data is server-owned, so the POS never writes products. The old push handlers also turned every HTTP or network error into a fake conflict, which made RxDB silently revert local edits.

  This removes a public member. Nothing in TallyUI called it, but code that called `adapter.push` directly must stop doing so.

### Minor Changes

- [#11](https://github.com/TallyUI/tallyui/pull/11) [`f90e59d`](https://github.com/TallyUI/tallyui/commit/f90e59d6ecf29dd23e16028c5e7f0d5ed1841f99) Thanks [@kilbot](https://github.com/kilbot)! - Add backend-neutral price and stock traits. `ProductTraits` gains `getPrices` (a price list of integer minor-unit `Money` entries, `base` or `sale`, per currency) and `getStock` (`in_stock | out_of_stock | backorder | unknown` plus an optional quantity). Core adds `resolvePrice`, `moneyFromMajor`, `moneyToMajor` and `minorUnitDigits`. Every connector maps its own shape into them; WooCommerce's `instock`/`outofstock`/`onbackorder` strings now stay inside the WooCommerce connector. The string-price and WooCommerce-style stock accessors remain and are deprecated.

- [#11](https://github.com/TallyUI/tallyui/pull/11) [`bc0a224`](https://github.com/TallyUI/tallyui/commit/bc0a224dac666df2e62b0e1b38eaf0e15a7ad0f4) Thanks [@kilbot](https://github.com/kilbot)! - Add `isSellable` and `getVariantCount` product traits to core and all four connectors.

### Patch Changes

- [#88](https://github.com/TallyUI/tallyui/pull/88) [`5053527`](https://github.com/TallyUI/tallyui/commit/5053527066d9f9f49efff37ccf18ce2910518b89) Thanks [@kilbot](https://github.com/kilbot)! - no longer publishes test files

- Updated dependencies [[`53af670`](https://github.com/TallyUI/tallyui/commit/53af670cfbc598d5fed275a7ecc5927752716a4b), [`50317c8`](https://github.com/TallyUI/tallyui/commit/50317c8520ebc04f2f6cdd47b9b9c6a0ed3efdd6), [`3e09957`](https://github.com/TallyUI/tallyui/commit/3e099573c771f130ffb6a5a3736527e908899257), [`a219ae0`](https://github.com/TallyUI/tallyui/commit/a219ae03588234d6e1a685a9924b52e115dcb7d1), [`4df9be4`](https://github.com/TallyUI/tallyui/commit/4df9be400debddb67859482c17f9e68dadbf46d1), [`9649259`](https://github.com/TallyUI/tallyui/commit/96492599bdb93fa573f588ae84585dc027289da8), [`609ebd8`](https://github.com/TallyUI/tallyui/commit/609ebd82c27cabb9c6875f090736693e22331a09), [`f8b0dac`](https://github.com/TallyUI/tallyui/commit/f8b0dacda6140d9c1e1d8445fd6ebd01e7577005), [`a0b7981`](https://github.com/TallyUI/tallyui/commit/a0b7981ca645ea9f64ae17eccbdf13a9599f332e), [`540044c`](https://github.com/TallyUI/tallyui/commit/540044c6768f54bd1c33cc6ff0d4ccc2094244a8), [`945bb83`](https://github.com/TallyUI/tallyui/commit/945bb83ab34c64ec28a88980b59539b2fc679a17), [`f90e59d`](https://github.com/TallyUI/tallyui/commit/f90e59d6ecf29dd23e16028c5e7f0d5ed1841f99), [`2a05ecb`](https://github.com/TallyUI/tallyui/commit/2a05ecbe89ce4b1ba1d8537546fdc181e5f2d55a), [`e0062ce`](https://github.com/TallyUI/tallyui/commit/e0062cecd0510d3330218b555f556e19bc90e764), [`f1af98c`](https://github.com/TallyUI/tallyui/commit/f1af98ce0161ded267e873ead952e8d7deafe471), [`373e438`](https://github.com/TallyUI/tallyui/commit/373e438372d59d7a1664bb871fe0a4df21ef17be), [`b1b6e30`](https://github.com/TallyUI/tallyui/commit/b1b6e300b3c10fbe45559da7f48c9719f1965f9d), [`125c85a`](https://github.com/TallyUI/tallyui/commit/125c85a2c517df2e31f86f041afdc990360c9766), [`24b0563`](https://github.com/TallyUI/tallyui/commit/24b056353b5dbce1ecd21ac237a635195e66e588), [`bc0a224`](https://github.com/TallyUI/tallyui/commit/bc0a224dac666df2e62b0e1b38eaf0e15a7ad0f4), [`55ae68f`](https://github.com/TallyUI/tallyui/commit/55ae68fdc986aa655c09091eea93981904653ad9), [`402ec36`](https://github.com/TallyUI/tallyui/commit/402ec3608a1cbbdf75c3abd007105753cc54b2f9), [`350967d`](https://github.com/TallyUI/tallyui/commit/350967db9352b3e581522d63a62c5a7643fe7ac5), [`e3b8686`](https://github.com/TallyUI/tallyui/commit/e3b86868f5db11fbdba5302b40a6bbd9ce0f91f6), [`ac2a24a`](https://github.com/TallyUI/tallyui/commit/ac2a24a147d1a759e7c5e28e73d0be90caa5e29b), [`8df0569`](https://github.com/TallyUI/tallyui/commit/8df0569d849f6099ec260eeb06e5c230172e12b5)]:
  - @tallyui/core@2.0.0

## 1.0.0

### Minor Changes

- [#4](https://github.com/TallyUI/tallyui/pull/4) [`4389cb4`](https://github.com/TallyUI/tallyui/commit/4389cb408d81c7857ede11f735b0666d69323c90) Thanks [@kilbot](https://github.com/kilbot)! - Initial npm release with build tooling

### Patch Changes

- Updated dependencies [[`4389cb4`](https://github.com/TallyUI/tallyui/commit/4389cb408d81c7857ede11f735b0666d69323c90)]:
  - @tallyui/core@0.2.0
