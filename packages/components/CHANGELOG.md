# @tallyui/components

## 6.65.0

### Minor Changes

- 48e3fd0: The price keypad draws up to eight quick-discount keys instead of three, as WCPOS v2 does. The keys are drawn smallest first and each percentage once, whatever order `quickDiscounts` gives them in; more than four keys go three to a row. An app that passes more than three percentages shows more keys after this update.
- 9c9a4bf: A report's refund figure says what it left out. `salesFigures` takes `unscopedRefunds` (the number of `unscoped` refunds from `useStoreRefundsInRange`) and `unreadableRefundOrders` (the number of its `unreadableOrders`). The Refunds card and its panel then say "2 refunds could not be matched to this report and are not counted" and "1 order with a refund could not be read", and the card no longer says that there are no refunds while either count is above zero. `salesSummaryTable` adds the unmatched refunds to its row Refunds not counted. No amount changes. An app that reads refunds with `useStoreRefundsInRange` must pass both counts: without them the card, the panel and the summary say nothing about these refunds.

### Patch Changes

- Updated dependencies [326e6ae]
- Updated dependencies [a201162]
- Updated dependencies [1d0517d]
- Updated dependencies [76f5fb0]
- Updated dependencies [09965e5]
- Updated dependencies [1e1b5f2]
- Updated dependencies [9f73038]
- Updated dependencies [95f99e6]
- Updated dependencies [9c9a4bf]
- Updated dependencies [c954b56]
- Updated dependencies [61e10ac]
  - @tallyui/pos@6.65.0
  - @tallyui/core@6.65.0
  - @tallyui/primitives@6.65.0
  - @tallyui/theme@6.65.0

## 6.64.0

### Minor Changes

- 90c201a: Resuming the leftover copy of a finished store order now says that it holds a payment the finished order lacks, and that a manager can discard it and give that payment back. Before, `resume()` answered with `PARKED_SALE_UNCHECKED`, which asks the cashier to try again. It still does while a payment is in progress. New exported sentence: `SALE_FINISHED_ELSEWHERE_STORE_ORDER`.
- 82320da: A sale with no products on it keeps its order discount, its coupons, its note and its custom fields when the store's tax settings or currency change. Before, the empty sale was made again without them and nothing was said, so the products added next were sold at full price.

  Two things cannot stay. A fixed discount and any coupon go when the currency changed. A discount or a coupon goes when the new settings do not take it any more, or the coupon cannot be put on again (a coupon the store prices per line, when the change waited for the last product to be removed). The cashier is then told what went, for example "The store's settings changed, so the discount on this sale was removed. Check the sale before taking payment." `useSale` has this as `discountsRemoved`, with `dismissDiscountsRemoved()`, and `Cart` shows it until the cashier dismisses it, another sale is opened or the sale is finished. `Cart` has no setting that turns it off.

  A store order that was opened for editing and emptied gives nothing to the sale that follows it: its discount and coupons are named in the notice, its note and custom fields go as before.

- e0bfaf3: A "Return item" key on the cart's quantity keypad turns a line into a returned one and back, as in WCPOS v2. − goes on below -1, and a returned quantity is drawn with a true minus sign.

  It is off until the app asks for it: pass `returnLines: true` to `useSale`. The key shows only when the store declares the `returnLines` capability too; the sale's new `returnLines` says whether both hold. Without the option nothing changes, and a quantity below 0 removes the line as before.

  - **The return is not tied to the sale the item came from.** The same item can still be refunded on its original order, and the customer would get the money twice.
  - `Cart` takes `approveReturn`, asked before a quantity goes below 0 or further below it and before the price of a returned line goes up. Without it every cashier can return an item. A yes is dropped if the line's quantity, price or tax, the customer, the exemption or the step changed while it was asked. While it is given, the tax of a returned custom line cannot be edited.
  - A returned line has no Discount action, and a sale that holds one offers no picking by item on the payment screen.
  - A refused order that holds a returned item says "This sale holds a returned item, so it can't be reopened here."
  - `LinePopover` takes `signed`, and a `KeypadKey` takes `selected`.

- e0262ce: A sale can hold a returned item next to the items sold: a line with a quantity of -1 or less at its normal price, which takes its price and tax off the total. This part is the sale, the storing and the sending of it (`setQuantity(lineId, -1)`).

  **The return is not tied to the sale the item came from.** The old order does not change, so the same item can still be refunded there, and the customer would get the money twice.

  It works only when the app asks for it (`useSale`'s `returnLines` option, off by default) and the store declares the new `returnLines` capability: WooCommerce from WCPOS 2.0.11. Otherwise no returned item can be made. A returned item and a coupon cannot be in one sale. A sale that totals less than zero takes no payment and cannot be completed, on every store and for any reason, an item with a negative price included: the till now says so before the payment, and the WooCommerce connector no longer sends such an order to be paid; one of exactly zero completes without a payment. A returned line has no discount, cannot be split by items, and an order that holds one cannot be opened again for editing.

  If the store stops taking returned items while such a sale holds a captured card payment, the sale can only be parked. That lasts until the store takes returned items again, and nothing is lost. While a card payment is still in motion, the parked copy opens only to settle that payment.

  Going back to an earlier version: a parked sale with a returned item is read there with that item at 0, so the till asks too much. Finish or empty such sales first.

### Patch Changes

- e0bfaf3: A payment screen that was opened without asking the app's `tenderGate` takes no new money until the gate has been asked.

  `startTender` opens the payment screen without asking the gate when new payments are stopped and a card payment is still in progress, so that the payment can be checked or cancelled. If the reason went away on that screen (a line removed, or the store taking returned items again), new money could be taken without the gate. Now `addTender` and `setTender` refuse there with the new `TENDER_GATE_NOT_ASKED`: "Go back to the sale and start the payment again before you take more money." While that sentence is shown and the sale cannot complete, Back in `TenderPane` returns to the cart at once and keeps every payment on the sale. Apps without a `tenderGate` see no change.

- 77a8773: `Cart`'s `approveReturn`: a yes writes nothing if a percentage fee was added, changed or removed while the manager was asked. A percentage fee follows the lines, so with a 10% fee added meanwhile, a returned item of 10.00 took another 1.00 off the sale that the manager had not been asked about. On a tax-exempt sale it also writes nothing if the tax of a percentage fee changed behind the exemption: a fee that includes its tax is less that tax there.
- e544071: `Cart`'s `approveReturn`: a yes writes nothing if the tax rates on the line changed while the manager was asked. Before, a parked sale resumed with a payment on it could go to the store's new rates when that payment was voided or failed, and the yes could then give back more than what was approved.
- ef1d3d4: Four cases around a returned item in a sale.

  - A parked sale that holds a returned item and a card payment still in progress can be opened after the store stopped taking returned items, if it still adds up to the figures it was parked with. It opens at those figures, only to check or cancel that payment. Before, it could be neither opened nor discarded.
  - A stored sale that holds both a returned item and a coupon takes no payment and is not completed; the till says which of the two to remove. No screen makes such a sale, so this is for damaged data.
  - Reopening a refused order that holds a returned item is refused with the new `ReopenRefusal` reason `returned_line`. Before, it failed with an unnamed error. An app that lists the reasons itself adds this one.
  - When new payments are stopped (a coupon beside a returned item, a total below zero with or without one, or a store that no longer takes returns) and a card payment is still in progress, `startTender` opens the payment screen to check or cancel that payment. It shows the refusal and adds no payment, and a tender gate is not asked. Before, it stayed in the cart.

- 574e6b9: A sale whose carried coupon no longer applies takes no payment, and a card payment already in progress on it can be reached.

  A sale reopened after the store refused its coupon carries the coupon's amount. When its lines or customer change, that amount no longer applies. `startTender` already refused such a sale, but a change made on the payment screen still let a payment in, on a sale that then could not complete. Now `addTender` and `setTender` refuse it with the same sentence, and the payment screen shows that sentence as soon as the change is made. Undoing the change (a quantity, a price, a customer with the same tax rates) lets the payment in again. A sale parked or reloaded while stale stays stale.

  A card reader that has not been asked yet when such a change is made is not asked: `collectTerminalLeg` answers `failed` with the reason `coupon_carry_stale`, shown as the same sentence. A filled-in payment is no longer recorded as taken when Complete cannot read the stored orders of such a sale.

  `startTender` also refused when such a sale held a card payment in progress, so the payment could not be checked or cancelled. Now the payment screen opens on it and takes no new money.

  When the till knows that another order finished the sale, Pay and Complete answer with the sentence for a finished sale instead of the advice to reopen it without the coupon, which could have the customer pay twice.

  Without a card reader, a card charged on a separate terminal after the sentence is shown is refused when it is recorded. Undo the change, then record it; where the change cannot be undone, reverse the charge on the terminal.

- 1fda2e8: The advice to reopen a sale without its coupon goes away when another order turns out to have finished that sale.

  The sentence "The sale changed after the store refused its coupon ... Reopen the sale without the coupon to take payment" could stay on the till when the other order was found after Pay, Complete or a card reader had already shown it. Now `useSale`'s `error` gives the finished sale's own sentence as soon as that order is found, and a reader that was not asked says the sale was finished as another order. Nothing that was refused is allowed now, and every other message stays as it was.

- Updated dependencies [90c201a]
- Updated dependencies [e0bfaf3]
- Updated dependencies [82320da]
- Updated dependencies [33fc931]
- Updated dependencies [e0bfaf3]
- Updated dependencies [ef1d3d4]
- Updated dependencies [e0262ce]
- Updated dependencies [df4621b]
- Updated dependencies [574e6b9]
- Updated dependencies [1fda2e8]
  - @tallyui/pos@6.64.0
  - @tallyui/core@6.64.0
  - @tallyui/primitives@6.64.0
  - @tallyui/theme@6.64.0

## 6.63.0

### Minor Changes

- 9ae7373: Cash taken while no register session was open can now be given back later without leaving the drawer short. Once a closing report has named that cash, cancelling the payment, or discarding its parked sale with the cash given back, asks first and records a pay-out in the open session, so the count adds up. Discarding a parked sale now asks whether such cash was given back or kept, as it does for other cash. Cash that no closing report has named yet is cancelled as before on the register that took it. On another register the till refuses: "This cash was taken on another register. Give it back there, or close that register first."

  For apps: `EarlierCash` has a new optional member `noSessionCash`, which the register's `actions` provide. `returnEarlierCash` takes `noSessionRegisterId` in place of `takenIn`, and can answer `'other_register'`. `voidRefusal` has the new reason `'other_register'`, and `EARLIER_CASH_OTHER_REGISTER` is exported. For such cash `voidTender` returns `false` until the register has answered, so ask through `voidEarlierCash` when `isEarlierCash` says so. `discardCash` now gives an amount for it, and `discardWithApproval` then needs the answer.

- 6a15b38: When a parked sale's cash is recorded as given back and the discard is then refused, the till now says the cash is already recorded and not to refund the order before a manager has checked it. Before, it said to refund the order, which counted the same cash out of the drawer twice.
- eaccdf2: The till checks the device's clock when a register is opened, because a wrong clock puts the wrong time on every sale and report.

  - A clock set before 2020, or more than 24 hours ahead of a Medusa or Vendure store, is refused: the cashier sets the date and time first. Those stores would refuse the opening and every sale.
  - A clock 10 minutes or more away from the store's time is asked about, and so is one more than a day behind the last use of the register when the store can't be reached. The cashier can open the register anyway. Who did that, and which times were shown, is kept with the session. A record of the register that is dated in the future is asked about once, not at every opening.
  - **For apps:** pass `readStoreClock` to `useRegisterSession`, from the connector's new `storeClock`. `OpenRegisterCard` shows the refusal and the question. An opening screen of your own must handle `RegisterClockRefusedError` and `RegisterClockQuestionError`, and answer the question with `acceptClock`.
  - The Medusa and Vendure plugins must send `storeTime` in `GET /tally/v1/info`. With an older plugin the till only compares with the register's last use.
  - The register sessions schema is now version 4. This is one-way: an app rolled back to an earlier version can't read the register sessions.

- 7e72d21: The closing sheet says when the store has not received the closing: that it still waits to be sent, or that the store refused it or something before it, and that it is saved on this device. `useRegisterSession` returns this as `lastClosureSending` (`'waiting'`, `'refused'` or `undefined`). A till that sends no register commands shows nothing new.
- 37d82ce: A cashier can now change the tax of a custom item already in the cart, and mark it virtual or downloadable, in the line's Edit form. The tax can only be read there when `canEditTax` is off, as in Add charge. Product lines are unchanged. On a WooCommerce sale that holds its saved tax rates (one resumed with a payment on it, or one the store refused and the till reopened), shipping that takes its tax class from the items now follows a change of that class when an item is added, removed or edited; before, it kept the old rate, so the total can differ from the one shown before this version, and so can the amount given back when an item the store no longer sells is taken off a reopened sale.
- 17f5162: A Medusa or Vendure store can now say in `/tally/v1/info` that it understands a payment taken while no register session was open (`paymentWithoutSession: 1`). At such a store the till leaves that payment out of the session's expected cash and tells the store so, at any order version. No store plugin declares it yet, so no figure changes. A server on `@tallyui/core` that does not declare it refuses such a sale, and the cashier is told why and what to do. Known limit (#3559): when a store declares it and later stops, a sale completed before that is refused until the store declares it again; a server that ignores the field takes the sale and expects more cash than the till. The contract is `docs/contract/payment-without-session.md`.
- fff3b14: The till can leave a payment that was taken while it knew no open register session out of the expected cash and the takings of the session that completes its sale. It does so only at a store that declares `paymentWithoutSession`, and no connector declares it yet, so expected cash and takings stay as they were. At such a store the sale stays in the sales total, and the closing report names the payment with "Not counted in this session; In the sales total", so takings plus those lines equal the sales total.

  WooCommerce does not declare it, because WCPOS 2.0.12 would then leave the payment out of its sales total and its running total too. Its expected cash stays too high by such a payment, and the closing report goes on naming it (#3554).

  New: the `paymentWithoutSession` store capability, `noSession` on an `order.create` payment, `in_sales` on a closure's `taken_outside_session` rows, `payBackSessionOf`, which names the session that must be open to hand a payment back, and `REOPEN_PAYMENT_NO_SESSION`, the sentence shown when a reopened sale with such a payment can't be paid back.

  The order database moves to schema version 38 and does not go back: an older build does not show orders stored by this one.

- 6ece56b: A sale the store refused because of its time can be sent. When the store's only complaint is the sale's time (before 2020, or more than 24 hours ahead of the store), Retry now sends the sale with the time of the Retry. Before, every Retry sent the first time again and the sale stayed refused. Sales refused before this version are sent the same way.

  - The till keeps the first time: receipts, its own reports and the closing report don't change. **The store's reports show the sale on the day of the Retry, not on the day it was taken.**
  - A sale sent as `order.create` 12 or later normally also carries the first time, as the order meta entry "Till clock at sale". It goes without it when the sale already has 50 entries or its own entry of that name, and when it has part quantities and coupons that are sent as codes only.
  - The orders list names the cause and asks the cashier to set the date and time on the device first.
  - `isTimeRefusal(error)` is new and tells such a refusal from any other.
  - The orders schema is now version 39. This is one-way: an app rolled back to an earlier version can't read the orders.

- f2e508a: Search now ignores accents and matches every typed word in any order, as WCPOS v2 does. A cashier who types `creme`, `brulee creme` or `(crème)` finds "Crème brûlée". This covers the product search, the coupon list, the searchable filter chips, and the country and state lists; a coupon is also found by a word of its code together with a word of its detail. A scanned or typed barcode or SKU still opens only its own product, and a typed coupon code is applied as before. `searchMatcher` is exported from `@tallyui/pos`, so your own lists can search the same way.
- 77b515b: New component `SalePayments`: the payments of a finished sale, with a "Change payment method" button on each one that was recorded by hand and may still be changed. It says why a change was refused, and shows a change the store has not confirmed with "Check again". Place it in the `paymentSlot` of `OrderDetail`, or on your own sale screen.

  The order outbox now looks by itself for a change of payment method that waits for the store's answer: when it opens, then after 10 seconds, a minute and every five minutes. A change or a "Check again" starts these waits from 10 seconds. It only reads, and records only a yes. It needs the `tenderCorrection` option to be there when the outbox opens: one given later gets no look until the outbox opens again.

  A finished sale now stores the `captureMode` of a payment a card reader took, so its method is not changed by hand. Payments stored before this version do not have it.

- c641214: The till can record a payment of a finished sale under another method, for example 12.00 rung up as cash that was paid by card. The store is asked first, and nothing moves on the till until it says yes; then the amount counts under the new method in expected cash and takings. The sales total, running total, tax and balance never move.

  It works for payments recorded by hand, on the register and in the open session that took them, on a sale without a refund, at a WooCommerce store whose WCPOS lists `tender_correction`.

  The closing report names the session's changed payment methods under "Payment methods changed", and those the store had not confirmed under "Payment changes not confirmed". The second list still counts under the old method. The closing sheet shows both; a printed report shows them when its template prints `tender_corrections` and `tender_corrections_unconfirmed`. A change confirmed after the close is on no report.

  New: the `tenderCorrection` connector call and store capability; `correctTender`, `checkTenderCorrection` and the `tenderCorrection` option of `useOrderOutbox`; `tenderCorrectionBlock`; `closureFigures().tenderCorrections` and `.tenderCorrectionsUnconfirmed`; the `paymentMethods` prop of `ClosureSheet`.

- 532778d: Refunding a WooCommerce order now tells the cashier, before confirming, about money the refund does not explain. If the merchant already gave back an amount in the store without saying for what, the till names that amount. If every item comes back while an amount was taken off the order, such as a deposit, the till says how much of it is not settled; when the order has no shipping or fee, it says nothing. The cashier then chooses "Refund anyway" or "Cancel"; the refund amount does not change. `wooRefundQuote` returns the figures as `unnamedRefundedMinor` and `unsettledDeductionMinor`, and `RefundForm` shows them when the app passes them on in its `quote`.

### Patch Changes

- 657b438: `AddressFields`: picking the country the address already has no longer empties a state that the country's list does not know. Another country still drops it.
- c7ce67d: Pressing Close register twice quickly now starts the count once, and no longer shows an internal error code to the cashier.
- d75f80b: The register panel no longer shows a cashier an old refusal: it goes when they press Close register, Undo or Approve again, and when the panel is closed. Pressing Close register while the count is already running now closes the panel, and no longer shows an internal error code.
- Updated dependencies [9ae7373]
- Updated dependencies [6a15b38]
- Updated dependencies [eaccdf2]
- Updated dependencies [7e72d21]
- Updated dependencies [37d82ce]
- Updated dependencies [466b5c3]
- Updated dependencies [1b54ae5]
- Updated dependencies [6ac4c7a]
- Updated dependencies [17f5162]
- Updated dependencies [fff3b14]
- Updated dependencies [dff2f79]
- Updated dependencies [5eeaebe]
- Updated dependencies [d5abd0b]
- Updated dependencies [6ece56b]
- Updated dependencies [2a11e46]
- Updated dependencies [f2e508a]
- Updated dependencies [77b515b]
- Updated dependencies [c641214]
- Updated dependencies [dcafe0b]
- Updated dependencies [c803b5b]
- Updated dependencies [d8ad043]
- Updated dependencies [532778d]
  - @tallyui/pos@6.63.0
  - @tallyui/core@6.63.0
  - @tallyui/primitives@6.63.0
  - @tallyui/theme@6.63.0

## 6.62.0

### Minor Changes

- dcb14a6: An app can leave the billing email out of the customer form: `billingEmail={false}` on `AddressEditor` or `CustomerForm`. Without it nothing changes, and an email already on the address is kept.
- c4e7511: `ClosurePanel` takes the store's `timezone` and prints the times of a closure's corrections in it, as the closure list does.
- 880301c: `EntryKeypad` and `KEYPAD_CELLS` are exported, for apps that draw their own price and stock cells.
- 41ba9da: A sale that was already finished as another order no longer takes cash or a card payment recorded by hand. The till says the payment was not taken, to hand back any cash, and to reverse a card charged on a separate terminal on that terminal. A payment that was already taken before a restart can still be recorded and given back.
- 628adee: `OrderCustomer` shows who an order is for: name, email, phone, note, billing address, shipping address when it is another one, and tax IDs, as WCPOS v2's order view does. Put it in `OrderDetail`'s `footerSlot`.
- c15833f: `OrderEditForm` takes `countries` and `statesFor`, so an order's addresses can be edited with the same country and state pickers as a customer's.
- e508761: `OrderEditForm` takes `shippingFollowsBilling`: the shipping address reads "Same as billing" while it is empty or a copy, and saving billing then writes the copy to shipping too, as WCPOS v2 does. Off by default.
- ec4ae4b: The closing report now names payments taken while the till knew no open register session: the sale, the method, the amount, the time, and whether the payment is counted in the session being closed. The register that took a payment names it once, and a register that counts it names it too. A payment of a completed sale that was taken before the register first opened on this till is not named by that register. No figure changes. `registerView()` of a sale has a new `outsideSessionLegs`; an app that builds the live sale object itself can leave it out. An app without register sessions stores the mark on its orders too, and shows nothing new. Stored orders move to schema version 37, so a till cannot go back to an earlier release's database.
- 6ee8bfd: A refund that waits for the store's answer can now say why none comes. When the plugin that owns the WooCommerce refund route is off or gone, reading the refund gives the reason `refund_route_missing` instead of `refunds_read`. The new `refundRouteMissing(outcome)` recognises that case, and the new `storeCannotAnswer` prop of `RefundNeedsAdminNotice` adds a line with the cause and what to do. The refund stays held as before.
- 5b6ef32: The refund form says why an item gives back less than it cost, when the store's quote gives the reason.
- 81d481d: An app can let a cashier press a refund in the Refunds panel to open its order (`SalesCardPanel`'s new `onOpenOrder`). Without it nothing changes.
- 772c9da: On stores without dated refunds, the Refunds card and its panel now show what was refunded on the period's sales and say “Refunded on this period's sales, on any day”. Previously they read “None in this period”. `salesFigures` now provides the refund rows, refund count and number of refunded orders in `refunds.embedded` for these stores.
- 65ddc23: An app can hold Close on the register count while it is leaving it: `RegisterCount`'s new `disabled`. Without it nothing changes, and what was typed stays.
- 7c8a0a2: The register panel, the closure sheet and the opening card show dates in the store's time zone. RegisterPicker takes the zone as a prop. A register opened at midnight gets the day of its own opening time.

### Patch Changes

- 1744d67: When part of a sale has been paid and the remaining payment is only filled in, Back now opens the cancel-payment view instead of recording the payment and completing the sale. With `completeOnPaid`, the sale no longer completes by itself while a payment is only filled in.
- 1758647: Counting and closing the register now wait for a sale that is still being saved after its screen was left, for at most as long as the till itself waits for the save and never longer than a minute. The order used to land after the closure and was missing from that report's sales total. The message says what to do when the sale is no longer on the screen, and the overdue banner in `RegisterColumn` now shows it when "Close register" is refused.
- 3e4c2f6: A number typed fast into an open cart, refund or products keypad is written, also when two of its keys come close together. Since 6.59.0 it could be taken for a barcode scan and dropped without a message. A scan into an open keypad still changes nothing, and the till now says so.
- 69661d0: A sale could be stored twice if the till was opened again while its save was still running. The till now waits for that save. A parked sale that is still being saved can no longer be resumed or discarded, and the refusal says what to do if its cash was already given back.
- d2191cf: `OrderEditForm` with `shippingFollowsBilling` gives shipping the new customer's billing address also when the customer change is sent again after a conflict, and a billing save that failed no longer keeps the link once the old text is back, unless the answer to that save was lost.
- a5b930c: The column receipt prints the unit price under an item sold more than once, fits 58 mm paper, and never breaks a long amount in two.
- 2a0370d: The refund form says to refund the order in the store when the store's unrounded figures cannot be used, and names a returned item when that is the reason.
- 9043f14: On stores without dated refunds, the printed sales summary now says "Refunded on these sales" with the number of refunds (new optional label `refundedOnSales`), and the print and CSV of the Refunds panel say that the refunds are those on this period's sales, on any day.
- 752a43f: A barcode scan during which a busy page mounts the tender pane again in most cases leaves the amount as it was before the scan, as long as `useBarcodeScanner` stays mounted; the tender pane page in the docs names when digits can stay in it. On an untouched balance the message about the scan also stays when the pane is mounted again. The tender pane's message about a scan now asks the cashier to check the number, under the new text key `pos_checkout.read_as_scan`. For an app with its own tender reducer or `init`: `TenderState` has a new optional field `preTypedLegs`, `tender-recorded` carries an optional `legsKey`, there is a new action `run-end` with an optional time `at` and `open`, and `run-start` takes an optional `at` and `midScan`. A reducer that forgets the earlier amount on every `run-start` loses it when the pane is mounted again during a scan. A `run-end` without a time means that a pane saw no key for 150 ms: keep the time of the last key, drop `open`, and with no such time change nothing. An `init` that drops `preTypedLegs` loses the message when the pane is mounted again.
- f321c48: The tender pane keeps every digit of an amount typed quickly while `useBarcodeScanner` is listening. When it reads a scan, it puts back the entry from before the scan and tells the cashier, also for codes with capital letters. The number keypad now reads those codes as scans too.
- Updated dependencies [1758647]
- Updated dependencies [1744d67]
- Updated dependencies [6289a82]
- Updated dependencies [41ba9da]
- Updated dependencies [b6fa9b5]
- Updated dependencies [f4f8c21]
- Updated dependencies [69661d0]
- Updated dependencies [38b2193]
- Updated dependencies [9cfd15e]
- Updated dependencies [ec4ae4b]
- Updated dependencies [6ee8bfd]
- Updated dependencies [5b6ef32]
- Updated dependencies [c5b0298]
- Updated dependencies [772c9da]
- Updated dependencies [9043f14]
- Updated dependencies [7c8a0a2]
- Updated dependencies [f895f70]
- Updated dependencies [c3eb634]
- Updated dependencies [b18f334]
- Updated dependencies [6540968]
- Updated dependencies [752a43f]
- Updated dependencies [1e11988]
- Updated dependencies [f321c48]
- Updated dependencies [bfc957c]
- Updated dependencies [e4289f3]
  - @tallyui/pos@6.62.0
  - @tallyui/core@6.62.0
  - @tallyui/primitives@6.62.0
  - @tallyui/theme@6.62.0

## 6.61.0

### Minor Changes

- a4fc6c2: `RefundForm` and `RefundModal` take `partQuantities`, to refund part of a unit such as 0.5 of a line of 2.5. Pass it only for a store that books part quantities in a refund. Without it, an order with a part quantity now shows a message instead of crashing the form. `QuantityKeypad` takes `allowDecimal` for up to six decimal places, and `@tallyui/core` exports `formatQuantity`.
- b78efb5: On WooCommerce, a refund that waits to be sent again is no longer sent when the order has had another refund in the meantime. It is marked as not sent, and the order is free for a new refund. A refund that is parked for a manager stays parked. `submitOrderRefund` has a new outcome for this, `refunded_since`, which an app must show: the refund may still be owed. The new `RefundNotSentNotice` shows it, and also tells the cashier when nothing was sent because the order could not be read.

### Patch Changes

- Updated dependencies [a4fc6c2]
- Updated dependencies [d49864e]
- Updated dependencies [b78efb5]
  - @tallyui/core@6.61.0
  - @tallyui/pos@6.61.0
  - @tallyui/primitives@6.61.0
  - @tallyui/theme@6.61.0

## 6.60.0

### Minor Changes

- 48ab20a: Changing the customer of a stored WooCommerce order now also puts the new customer's tax IDs on it. Before, the order and its receipt kept the previous customer's. Give the picked customer its `taxIds` in the order edit form's `renderPicker`, next to the addresses, and they go to the store in the same change. The customer row shows the tax IDs the order holds, and says so when some of them are not the new customer's, for example one that another plugin wrote. An empty `taxIds` list, or a change to no customer, removes the previous customer's tax IDs; a picked customer without `taxIds` leaves them and the row says so. The WooCommerce connector leaves `taxIds` out of a customer who has none, so pass `customer.taxIds ?? []`. New in core: `OrderEditSnapshot.taxIds`, `taxIds` on a customer change, and `sameOrderEditTaxIds`.

### Patch Changes

- fe8f848: The timer that keeps the rest of a barcode scan from the button under a closed keypad no longer fails when the page is gone before it fires.
- 49188b6: A row of the product, customer or order table now does nothing on an Enter that your app prevented. Before, an app with its own barcode scanner listener that called `preventDefault()` on the scanner's Enter still selected the product row that was clicked last, so the cart held that product twice. The listener must run in the capture phase.
- Updated dependencies [298c8f6]
- Updated dependencies [48ab20a]
- Updated dependencies [7f2de85]
- Updated dependencies [359477d]
- Updated dependencies [8fd276d]
- Updated dependencies [107a0c4]
- Updated dependencies [cd633ad]
- Updated dependencies [efc0875]
- Updated dependencies [a7fdd40]
- Updated dependencies [20844ad]
  - @tallyui/pos@6.60.0
  - @tallyui/core@6.60.0
  - @tallyui/primitives@6.60.0
  - @tallyui/theme@6.60.0

## 6.59.0

### Minor Changes

- e52cea7: A closing report can wait for its sales. Give `closureWaitsForSales: { orders, backendNotFound }` to `createRegisterOutbox` or `useRegisterOutbox` when the store works out the closing report from the orders it holds, as WCPOS does: a report that arrives before its sales is short there. The report then waits until the session's pending sales are answered, for 30 minutes at most. Time without a connection or while the store asks for a sign-in is counted apart, for 24 hours at most; from a day after the close, 30 minutes with the app open in one go are enough, also after a restart. The register's next opening stays behind the report, and the cashier can go on selling. Pass the same `createBackendNotFound()` tracker to the order outbox and the register outbox. `OutboxState.closureWaitsForSales` counts the sales waited for, and `SyncStatus` shows it. Without the option the closing report goes as before.

  `BackendNotFound` has three new methods, `networkFailedAt()`, `signInNeeded()` and `recordReach()`; a tracker you wrote yourself needs all three. `requeue()` on the register outbox now returns its count when reading the state fails after the till updates were put back.

- 1ab613f: The WooCommerce connector reads a customer's tax ids, so the sale and the till's receipt show them. The store still puts the customer's own tax ids on the order, with their label and verification, unless the cashier changes them on the sale; ids removed on a sale now stay off the order. A store that copies them says so with the new capability `customerTaxIdsCopied`. **This stores orders at schema version 36: after going back to an older version of the app, orders stored by this one are not shown until you upgrade again.** The orders list now also says it when a sale with a part quantity and a coupon known only by its code went without its tax ids, custom fields, edited SKUs or virtual and downloadable marks; orders from before this version can show that notice too, and it is true for them. An app that shows its own notice for `extrasNotSent` should also show the new `taxIdsRemoval`. An app that parks carts itself must keep the customer's `taxIds` and `taxIdSource`, or ids the cashier removed come back on the order. `setCustomer` needs the customer's `taxIds` as read; without them the sale shows none and the cashier cannot remove them.
- c889876: Changing the customer of a stored order can take the customer's addresses with it. Give the customer your picker hands to `onSelect` its `billingAddress` and `shippingAddress`, and `useOrderEdit` sends them in the same change, when the connector lists the address and the order lets it be written. Without them the order keeps the previous customer's address, as before. An empty address clears the order's. With another address the store may work out other taxes, so the order's total can change; WCPOS 2.0.6 and later refuses the change when taxes are on, the order has a refund and its tax location would move; before 2.0.6 such an order may be recalculated. The order keeps the previous customer's tax ids.
- dec7d66: `OrderEditForm` takes an optional `onUnsavedChange` and calls it with the names of the rows that hold unsaved text or an unsaved pick, each time that list changes. An app can use it to ask the cashier before it closes the order or opens another one. The new type `OrderEditRowName` lists the names. An app that does not pass it sees no change. No host change is needed.
- 3dd578a: On a WooCommerce site with WCPOS Pro stores, each register and closing report is now read against its own store, not the first one. Money in another currency is left out and never converted: the register or report says why in `currencyMismatch`, the closures screens show the reason and how many reports their sums leave out, and such a report cannot be recounted. A register whose store has another currency cannot be picked, and a till already bound to one is stopped at its next opening. When the currency cannot be told, the till opens and sells but does not use the store's totals. At a site with Pro stores the running totals no longer come with `listRegisters`. The new optional connector method `registerTotals` reads them and gives them only when all of the register's reports are in the till's currency. Pass the bound register's row to `useRegisterSession` as `storeRegister` and `registerTotals` as `readStoreTotals`, each row's `currencyMismatch` to `RegisterPicker`, and `onChooseRegister` to `OpenRegisterCard`. The two running totals in `RegisterInfo.counters` are now optional. A closing report whose running totals add up another currency too comes without them, and `StoreClosure.runningTotalsMismatch` says why: `other`, `unknown`, `missing_report` when a report number is not in the store's list, or `too_many` for a register with more than 1,000 reports. A site without Pro stores works as before, but for one more read before a recount is sent.
- 8fe2d51: A barcode scanned with a keyboard scanner while a price, quantity or stock keypad, or the quantity keypad of a refund row, is open closes the keypad and writes nothing. Before, its digits could become the price, the quantity or the stock count. What counts as a scan follows the running `useBarcodeScanner`'s threshold and shortest barcode, or 24 ms and 8 characters without one, so a shop with shorter codes sets the shortest barcode length. New in `@tallyui/pos`: `wedgeRule`, which reads that rule. No host change is needed. Limits: this was tested with simulated key presses, not with a real scanner, and the keypad of a refund row was tested only in jsdom, not in a browser.
- 35acd87: A barcode scan is told from typing by when its keys were made, not by when the page got to them. On a slow device a keyboard scanner's keys were handled late, so `useBarcodeScanner` could report a code without its first digits, and an open keypad could take the scan as typing. New in `@tallyui/pos`: `wedgeKeyTime`, which gives a key event's time for `createWedgeDetector`'s `handleKey`. No host change is needed.
- 11bda02: The orders list can say that the sales of a session another till took over are on no closing report. `takenOverSessions` gives one entry per such session with its count and total, `OrdersList` shows it under Needs attention with the new `takenOver` and `registerName` props, and `onTakenOverHandled` with `markTakenOverHandled` marks it as handled. An app that does not pass them shows nothing new.

### Patch Changes

- 0eefef4: The products screen's Barcode column shows every digit at any width: the field wraps onto a second line and grows with its text, where it used to cut the last digits off without a sign. A read-only barcode wraps too. Enter still saves, and line breaks in a pasted barcode are dropped.
- 407dfbc: In the products table, a stock count, price, sale price or name that the cashier types and then corrects back to what the cell showed is no longer sent to the store. Until now, when another till had changed the value while the cell was reading it, that sent the old value over the new one: a sale could be undone in stock, or a sale price removed. The cell now shows the store's value. The stock and price cells of the product edit sheet do the same. A really different value is sent as before, and so is the old value when the cashier types it to undo their own last save and the store still holds that save. No host change is needed.
- d1a825f: `OrderEditForm` no longer takes a new store value under a changed draft without showing it. If the order was read again after a failed save and someone else had changed the note or an address meanwhile, the next Save wrote over that change unseen. The row now shows the store's value, and Save stays off until the cashier presses "Use the store's" or "Keep mine". A picked status or customer is reset to the store's value, with a message. Changing the customer together with the addresses drops an address typed for the previous customer. The message for a changed address now names every part that differs, such as the phone number. No host change is needed.
- de58085: `OrderEditForm` asks about text that was typed on an old store value and reached the form just after a new one. Before, the next Save could put the old address or note back over the store's new one without a question. An untouched note or address now takes a new store value in a new input, so a cashier with the cursor in it taps the field again. No host change is needed.
- be84778: On the web, the products screen's stock and price cells, and the same fields in the product edit sheet, open a keypad instead of being text fields. A number is saved once, when the keypad closes; Escape drops it. The Barcode column is a little wider. The app must mount a `PortalHost`, as for the cart's keypads. The cart's keypads no longer take a key pressed with Ctrl, Cmd or Alt, nor a key that is part of an input method's word, and Space on a focused button presses that button.
- 4b9f512: `ProductEditSheet` no longer lets a Save write over another person's change unseen. A read that comes back while the cashier has unsaved text, for example after saving another field or after Sync, can bring a new store value for the name, SKU, categories, status or a custom field. The row now shows that value, and its Save stays off until the cashier presses "Use the store's" or "Keep mine". A row that was not touched follows the store as before. The question about a status that takes a product off the till now sends only the status it named. No host change is needed.
- Updated dependencies [4aecf95]
- Updated dependencies [e99e860]
- Updated dependencies [e52cea7]
- Updated dependencies [1ab613f]
- Updated dependencies [d6ab0aa]
- Updated dependencies [c889876]
- Updated dependencies [f73adf8]
- Updated dependencies [37d55e1]
- Updated dependencies [9f3ed2f]
- Updated dependencies [d2c2822]
- Updated dependencies [3dd578a]
- Updated dependencies [8fe2d51]
- Updated dependencies [35acd87]
- Updated dependencies [11bda02]
- Updated dependencies [6edbc7c]
- Updated dependencies [ad3b1d4]
  - @tallyui/pos@6.59.0
  - @tallyui/core@6.59.0
  - @tallyui/primitives@6.59.0
  - @tallyui/theme@6.59.0

## 6.58.0

### Minor Changes

- cc5ae99: The till can now learn what became of a card payment the store had not confirmed (#1810). It asks a store that advertises `payment.outcomes`, when `useOrderOutbox` is given `paymentOutcomes`; call `askPaymentOutcomes()` when the till comes back online. A payment that is decided after its session closed is listed on the register's next Z, under "Card payments decided after their session closed", with its own totals. The closed Z does not change, and the new Z's own sales, takings and tax do not include it. The orders list and the closure sheet show the latest answer, and a card payment to check that came from an earlier session now names that session.

  Register contract 8 sends the store which sales and card payments a closure left out (`leftOut`) and which earlier ones were decided since (`latePayments`). Orders move to schema version 35. That step is one-way: an older version of the app does not see orders stored by this one.

  A Z template of your own has to print `late_card_payments` to show the list on paper.

- a631bf3: `Cart` takes three more permissions, all on by default: `canDiscount`, `canEditChargeAmount` and `canEditTax`. Off, the cashier gets no way to give or remove a discount, cannot change the amount of a fee or shipping charge, or cannot change a charge's tax. `ChargeForm` takes `amountReadOnly` and `taxReadOnly`, and `DiscountChips` shows plain badges without `onRemove`.
- 64ea401: The default button, icon button, input, select and combobox are 44 px tall instead of 40, the size WCPOS uses for touch. A layout that depends on 40 px needs `className="h-10"`.
- 25f3090: A refund made in a register session that another till took over, or that was abandoned, is no longer lost: the next opening of that register on this till asks whether it was paid out, and that session's Z lists it. Type change for apps: `closureNumber` and `closedAt` of an `UnlistedRefund` are now optional, because such a session has no closure on this till. An app with its own opening screen must not print them unchecked. For the same reason `closure_number` can be missing in a row of the Z's `noted_late_refunds`: check your print templates. Also fixed: a refund that was answered while another register was open on the same till is on that register's Z, and the opening no longer asks about it, where "Not yet" counted it a second time.
- 3e67dfd: `useColumnWidths` and `ColumnResizeHandle` are exported with their types, so a table an app draws itself can have the same resizable columns as `OrderTable` and `ProductTable`.
- 1ba0df9: On phones, Tax based on and the catalogue's variations popover now open as bottom sheets. Set `overlay` on `PopoverContent` to catch outside presses behind an anchored panel.
- 9164656: On phones, `LinePopover` and `QuantityKeypad` now open in a full-width bottom sheet with the value above the keys. Keypads that save on close show a button labelled Done.
- 04ce923: On a phone, `PopoverContent` now opens as a bottom sheet over a dimmed screen. Set `sheet={false}` to keep the anchored panel. Use `sheetScroll={false}` when the content handles scrolling and `overlayTestID` to identify the dimmed area in tests.
- 439b27f: The new Print receipts as an image switch lets shops turn on image printing for individual printers. Pass the `receiptAsImage` prop to `PrinterForm` when the transport has `drawReceipt`. The `printer_profiles` collection moves to schema version 1 and keeps existing profiles unchanged. Open it with `addPrinterProfileCollection(db)`, which now refuses a `multiInstance` database, so create the database with `multiInstance: false`. An app that adds only `{ schema: printerProfileSchema }` now fails with RxDB error `DM4` on a till that already has printers saved, while a new till opens normally. After the upgrade, an older version of the app no longer sees the saved printers. Image printing is not yet proven on a real printer.
- 68ef256: A dated refund row with a negative amount and no kind is no longer counted, so apps that pass these rows directly must use their connector's mapper or send positive amounts. A row with `kind: 'correction'` and a zero or negative amount takes back a failed refund on the day the store records the correction. The correction needs an id of its own, and a store must send it only to apps on this version or later, because an older one counts it as a second refund.
- 6d92ae1: The Refunds card can now say that a refund could not be read instead of "None in this period". Pass the hook's `unreadable` to `salesFigures` as the new `unreadableRefunds`: the card, its panel and the printed summary then count the rows the connector could not read, and bad rows that could not be placed. Without it only bad rows of the report itself with a readable date are named. `useStoreRefundsInRange` now leaves a row of the report whose amount cannot be counted in `refunds` (when its date can be read), so take sums from `salesFigures`, not from that list. `useStoreRefundsInRange` and `useStoreOrdersInRange` also count unreadable rows on a last page that brings no new row, which they dropped before; next to repeated rows, only the number above what the pages before it reported. `SalesSummaryLabels` has a new field `refundsNotCounted`: add it where an app builds the whole object, and translate it, since the printed row is in English otherwise.
- d240f52: A parked sale whose store settings changed names only a way out that is there. Once its payment is cancelled or found taken, the cart and the payment screen say to park the sale, and no longer to check or cancel the payment. A refused sale that can be discarded without a manager is no longer said to need one.

  New in `@tallyui/pos`: `SALE_SETTLE_ONLY_PARK`, `settleOnlySentence(order)` and `PARKED_SALE_SETTINGS_CHANGED_DISCARD`. An app that compares a refusal with `SALE_SETTLE_ONLY` or `PARKED_SALE_SETTINGS_CHANGED` should also expect the new sentences.

- 20362b5: The tab row and the default toggle are 44 px tall instead of 40, like the other default controls. The large toggle is 56 px instead of 44, like the large button. A layout that depends on the old size passes `className="h-10"` (or `h-11`).
- 27b0e88: The store settings carry the store's own time zone in `timezone`, so an app can print and report in the store's time instead of the device's. The WooCommerce connector fills it from the store, or from the WordPress site when the store has none, and leaves it out when neither gives a zone the device can use. The connector also exports `readWooSiteInfo`, which reads the WordPress, WooCommerce and WCPOS versions a store runs, for a "Copy debug info" text. `@tallyui/components` now exports `addressLines`, which lays out an address the way its country writes it.

### Patch Changes

- a58c09c: The close button of the refund dialog and of the centred register panel sits in the panel's top right corner at 44 px, as in the other dialogs.
- 7f85128: The −, +, remove and action buttons of the cart line and count keypads no longer act while the keypad is closing.
- 2bde913: A keyboard shortcut stops the moment its screen is removed or its button is disabled. A chord pressed in the instant after could still run the old action.
- Updated dependencies [37c28ab]
- Updated dependencies [cc5ae99]
- Updated dependencies [c5da8fa]
- Updated dependencies [25f3090]
- Updated dependencies [439b27f]
- Updated dependencies [37c28ab]
- Updated dependencies [68ef256]
- Updated dependencies [6d92ae1]
- Updated dependencies [d240f52]
- Updated dependencies [27b0e88]
- Updated dependencies [cc3340c]
  - @tallyui/pos@6.58.0
  - @tallyui/core@6.58.0
  - @tallyui/primitives@6.58.0
  - @tallyui/theme@6.58.0

## 6.57.0

### Minor Changes

- f016e48: Discarding a parked sale asks whether its cash was given back, and the drawer follows the answer.

  - `useParkedSales(drafts, { cash: { earlierCash: register.actions, orders, currency } })` has a new `discardCash(id)`: the amount to ask about, or null. `discardWithApproval` takes the answer as `cash: { answer: 'given_back' | 'kept', amountMinor }` and refuses without one when there is a question.
  - "Given back" records cash of a closed session as paid out in the open one, with the same movement a cancel makes, so it is never paid out twice. Cash of the open session is taken off its takings. "Kept" records nothing.
  - A register close waits for such a discard, and one asked for during a close is refused. A sale that was resumed or removed in the meantime is not discarded, and the till says so.
  - `<ParkedSales>` takes `discardCash`, asks the question with no answer picked, and passes the answer as the second argument of `onDiscard`.
  - The close and its document show how much was given back and how much was kept.
  - Pass both parts together: the `cash` option to `useParkedSales` and its `discardCash` to `<ParkedSales>`. With the option alone the dialog can't ask, and a sale that holds cash can't be discarded.
  - Cash that names no session, is in another currency than the register's or is on a locked payment is not asked about, as before.
  - Without the new option nothing changes: the sale is discarded without a question and nothing is recorded as paid out.

- 441e118: A card payment that the till can't cancel no longer locks its sale. When a payment's provider has no reader driver on this till, when its driver can't cancel, or when the provider may be holding the money, nobody could settle the payment: the sale could only be parked, for ever.

  A manager can now release such a payment. They look it up with the card provider and type what it shows; the till records who, when, why, the amount and the payment reference, and takes the payment off the sale. It cancels nothing and says so. When the driver can check a pending payment, the check comes first. When the provider says the money was taken and the till can't record it, the till remembers that answer on the sale, also when it comes after the sale was parked, and offers no such release.

  For an app:

  - Pass `approveRelease` to `Tender`, `TenderPane` or `Cart`'s `tenderLedger`. It is the app's own manager check. Without it the row says that only a manager can do this, and offers nothing.
  - Attach a sink to `registerFactsLogger` that takes `warn` entries and throws when it can't keep one. The release is refused when the sink throws.
  - Pass `methods` with the payment's method. On a till with a reader driver, a pending payment with a reference whose method is missing says so and gets no release. An `authorized` one can still be released.
  - A till without a reader driver passes an empty registry as `drivers`, also in `Cart`'s `tenderLedger`.
  - Show a finished order's `releasedPayments` to a manager with the new `releasedPayments` prop of `OrderDetail`. The list is never sent to the store, printed or counted in a total.

  `useSale` has the new actions `releaseUncheckableLeg` and `noteTenderTaken`. The customer display goes back to the sale instead of showing "Declined" when a payment is released.

  The till's order store moves to schema version 34. The migration changes no row, but it is one-way: an app rolled back to an older version doesn't see the orders stored at version 34.

- 8cb5a7d: Opening the register asks about a cash refund that is on no session's report.

  - A refund the store answered while no session was open was on no report. `useRegisterSession` now lists it in `unlistedRefunds`.
  - `OpenRegisterCard` asks "Was this refund paid out already?" for each one with cash, with no answer picked, and opens the register only when all are answered.
  - `openSession` takes the answers as `lateRefunds`. With "paid_out" the drawer does not change and the Z report lists the refund with the closure it belongs to. With "not_yet" the cash comes off this session's expected cash. A refund without cash is only listed.
  - `openSession` throws the new `RegisterLateRefundsChangedError` when the refunds changed since the cashier answered.
  - The closure has a new breakdown, `noted_late_refunds`; the Z report and `ClosureSheet` print it with the sentence of `notedLateRefundNote(rows)`.
  - A refund answered for a session that was then taken over or abandoned is asked about again at the next opening.
  - Without `lateRefunds`, `openSession` works as before.
  - Refund records move to schema version 3. After an app rollback the older version does not see records stored at version 3.

- bd5aafa: Cash that was taken in an earlier, closed register session and is given back now is recorded as paid out in the open session. Until now the till only voided the payment, so the open drawer came up short by that amount and no report said why.

  - **Pass `earlierCash: register.actions` to `useSale`.** Without it, cash of an earlier session can no longer be cancelled on a resumed sale: the till says to finish the sale and refund it. Pass it also when the store has register sessions switched off: such a cancel is then a plain void, as before. An app that never had register sessions is not affected.
  - If your app already writes a paid-out for this case, for example in `beforeVoid`, take that out. The drawer would be short twice.
  - The register's `actions` have three new functions, `returnEarlierCash`, `earlierCashReturned` and `sessionsOff`. The sale calls them; an app has no need to.
  - `useSale` returns `isEarlierCash(id)` and `voidEarlierCash(id)`. `voidTender` refuses such a payment, and `voidRefusal` answers `'earlier_session'` for it.
  - The payments list and the cancel-payment view say before the press that the cash was taken in another session.
  - Only cash that the earlier session's close counted is paid out. A payment taken after that close is voided as before, with no movement.
  - When a finished order already holds the payment, a leftover copy of that sale can't cancel it: nothing is recorded or voided, and the till says to refund the order. From then on that copy can't be completed into a second order: with `orders` passed to `useSale`, completing or resuming it clears it.
  - When the cash was already given back but the payment is still on the sale, for example after a crash, completing the sale takes that payment off, says so and stops. `beforeVoid` and `afterVoid` don't run for it.
  - The Undo of such a paid-out is refused, because its payment is voided.

- 319d82f: A leftover copy of a finished sale is found after an app restart too, and no draft is deleted while it holds a payment that no stored order has.

  - With `orders`, `resume` and `complete()` look for the finished order on every resumed sale, not only on a reopened one. An order opened from the store's own list is not looked up.
  - Pass `orders: null` while the collection is still loading (`useOrderOutbox().orders` is null until it is ready). The till then says that it couldn't check, leaves the sale parked or unfinished, and removes nothing. `undefined` still means that the app has no orders, and behaves as before.
  - `resume` now resolves with `PARKED_SALE_UNCHECKED` when the stored orders can't be read. For a reopened sale it used to reject.
  - Trying again after a failed save asks for the finished order every time, for the same sales. It delivers the pending order when no other order finished the sale, or when the pending order itself is already stored.
  - When the register finds that a finished order holds a payment, the parked sale remembers it after a restart. An older app ignores this.
  - At start-up a draft of a stored order is removed only when the order holds every payment on it. A payment that only has the same method and amount as one of the order's keeps the draft, and opening it says to give that payment back. The exception is a payment saved by 6.56.0 or older under an id of the old form: that draft becomes a parked sale, and opening it still clears it as finished, as before.
  - Discarding a parked sale that was resumed or removed in the meantime now always says so. `discardWithApproval` used to return without an error when there was no question about cash.
  - New exported sentences: `PARKED_SALE_UNCHECKED` and `SALE_UNCHECKED`.

- 2574a6b: The store can now tell which register session took each payment. Until now it put all of an order's money in the order's own session. With 6.00 taken in one session, the sale parked, and 4.00 taken in the next, the store was 6.00 short on the first closure and 6.00 over on the second, while both drawers were right.

  - `order.create` 17 carries an optional `payments[].sessionId`, only on a payment that was taken in another session than the order's.
  - Register contract 7 carries an optional `heldPayments` on the closure: the money it counted that is on no order the store holds. That is money on a parked sale or the live cart, on a discarded parked sale, and on a sale the store refused that has not been finished again.
  - Register contract 7 also carries an optional `refundIds`: the refunds the closure counted. A refund made in one session and paid out in a later one was counted by the till in the session that paid it, and by the store in the other. A store that claims contract 7 takes off the refunds the closure names.
  - `useRegisterSession` has the new action `closureApprovalInput(counted)`, which returns the variance and both lists together for an approval request. `closeSession` takes the approved lists back as `approvedRefundIds` and `approvedHeldPayments` and refuses the close when one has changed.
  - A cash or external payment has one id from the moment it is added. It keeps it when the sale is parked, finished, or reopened after the store refused it. This includes a reader payment that a driver in the app charges: its `collect` now gets a UUIDv7 as `legId`, 36 characters, where it got a shorter id before. Check that your provider takes a reference of that length.

  A store should claim `order.create` 17 and register 7 together. With only one of them, one of the two closures is still wrong. A store that claims neither gets the same commands as before, but it must accept a payment id it has seen on a refused order when the replacement order brings it.

  The till's order store moves to schema version 33. The migration changes nothing in a row, but it is one-way: an older app version doesn't see the orders stored after it.

- 99d7d64: A payment amount that was filled in but never completed is no longer saved as money taken. `setTender()` and `startTender('external')` fill in an amount before anybody has paid. After a restart, or when the sale was parked and opened again, the sale came back with that amount as paid, and `complete()` finished it without any payment and without a message.

  Such a sale now comes back unpaid, with a sentence that asks the cashier to check whether the payment was taken. Completing and changing it are refused until the cashier answers. `Cart` shows the sentence with "It was taken" and "It was not taken". An app with its own cart must show `sale.enteredPayment.sentence` and call `sale.settleEnteredPayment(taken)`.

  Discarding such a parked sale now needs a manager: `discard` and `deleteParkedOrder` refuse it with `PARKED_PAYMENT_ENTERED`, and `discardWithApproval` keeps it in `order_drafts` as a record. An app that sends `PARKED_DISCARD_NEEDS_APPROVAL` to its approval step must send `PARKED_PAYMENT_ENTERED` there too.

  The Z now names every parked sale a manager discarded in its session. One that an order of the same session had already finished was missing from `discarded_parked_sales`. No figure on the Z changes.

  The parked list no longer shows such an amount as paid. A sale parked by an older version still opens with it as paid.

  `Cart` no longer draws its Cash, Card terminal and Checkout buttons while it is the phone's Pick items list. The tender pane around the list takes the payment. Card terminal there filled in the whole amount as a payment.

- eec024a: A refund that waits for a manager is no longer dropped when it is sent again and the store refuses the resend. Until now, "Check again" pressed by a cashier without the refund right could end the till's record of a refund the provider had paid, and a second refund could then pay the customer twice.

  The till now ends such a refund only when the store says that it will never pay it, with the new optional `released: true` on a `rejected` command result. A first send that is refused ends as before. A resend that is refused without the mark keeps the refund, and `submitOrderRefund` answers `needs_admin`. A refund that had no answer yet then has the reason `resend_rejected`. One that was parked as `session_closed` gets the reason `resent` as soon as it is sent again, whatever the answer, so the notice no longer says "Not paid." about it.

  While one refund of an order has no final answer, `submitOrderRefund` refuses another refund of that order on every store. Before, only stores with `readRefund` had this.

  New: `releaseRefund` in `@tallyui/pos` and the `release` prop of `RefundNeedsAdminNotice` let a manager release such a refund by hand, with a typed reason and an audit record. The button only appears when the app passes a manager check.

  Apps and stores should do five things when they take this version: set `released: true` when a refund is given up for good, answer a resend from the parked command before any other check, pass the manager check, attach a log sink to `registerFactsLogger` that takes `warn` entries and throws when it can't keep one, and give the refund after a release a new `clientRefundId`. Without the manager check a refund the store never releases keeps holding its order on the till. Without the sink the release is recorded only on the refund itself.

### Patch Changes

- 657d2ab: A shortcut pressed in the moment after the screen changes now runs the current action. Until now it could run the action of the screen before, or still answer to a shortcut that had just been rebound or switched off. The same goes for a product search that reports to `onQueryChange` and for a card reader found just after the app passed `ReaderConnection` a new `handoff` or `onTransport`.
- Updated dependencies [f016e48]
- Updated dependencies [441e118]
- Updated dependencies [8cb5a7d]
- Updated dependencies [bd5aafa]
- Updated dependencies [319d82f]
- Updated dependencies [a70780d]
- Updated dependencies [2574a6b]
- Updated dependencies [99d7d64]
- Updated dependencies [eec024a]
- Updated dependencies [2978d11]
  - @tallyui/pos@6.57.0
  - @tallyui/core@6.57.0
  - @tallyui/primitives@6.57.0
  - @tallyui/theme@6.57.0

## 6.56.0

### Minor Changes

- 684a231: The card reader is no longer asked for a payment on a reopened sale that was already finished as another order. Until now the pane said "take no payment here" and still sent the payment to the reader, so the customer could be charged twice.

  `useSale`'s `collectTerminalLeg` now answers `refused` with the `finishedElsewhere` sentence as the error, and records no payment. When the other order arrives after the press but before the reader is asked, the payment is marked failed with the new reason `finished_elsewhere`, and `TerminalLegView` says why. A payment voided in that moment is not sent to the reader either.

  The reader is still asked when the till can't read its stored orders within 1.5 seconds, and an order that arrives while the reader collects does not stop it. Cash and a card payment recorded by hand are still taken with the warning, as before. Hosts that call `collectTerminalLeg` from `@tallyui/pos` with their own sale object can pass the new optional `collectRefusal`.

- 98f33c3: A parked sale with a payment still in progress can be opened again after the store's settings changed. Before, it could be neither resumed nor discarded when its total or tax would come out differently. It now opens at the figures it was parked with, only to check, cancel or void its payments and park it. Everything else on it is refused with the new `SALE_SETTLE_ONLY`, and `useSale` returns `settleOnly`. A sale that holds only taken money is still not opened; that message now also says a manager can discard it. When the parked figures of a sale with a payment in progress cannot be rebuilt, `resume` answers the new `PARKED_PENDING_SETTINGS_CHANGED`, and `OrderManager.resumeOrder` rejects with it too.

### Patch Changes

- 10a1d83: Cancel now works from the moment a card payment is sent. Until now, a Cancel pressed while the till was still saving the sale or checking its stored orders was lost: the reader was asked anyway, and the customer could pay after the cashier had cancelled. The reader is now not asked, and the payment is voided, or marked failed when the till can't void it.

  An order that finished the same sale and arrives during that check now also stops the reader when the check itself fails or takes too long.

  `TenderPane` does this by itself. Apps that call `collectTerminalLeg` with their own Cancel button should pass the new optional `cancelRequested`, a function that answers `true` once Cancel was pressed, and keep calling the driver's `cancel` as well.

- Known limits of this version:

  - Refunds: when a store has parked a refund for a manager and a later resend is answered `rejected`, the till drops the refund, although the provider may already have paid it. A second refund can then be started and the customer paid twice. Check the provider before refunding such an order again. A fix is being built (#3250).
  - Finished as another order: the card reader is still asked when the till can't read its stored orders within 1.5 seconds, or when the other order arrives while the reader collects. Cash and a card payment recorded by hand are still taken, with the warning (#3235).
  - Card payments that can't be settled on the till: a payment that has reached its provider has no way out when the app has no driver for that provider, or when the driver reports it as `authorized`. The sale can only be parked (#3246). The same holds for a parked sale in another currency than the till's (#3240).
  - A sale opened only to settle its payment, with the payment cancelled and the app closed before parking, comes back at today's figures without saying that the total moved (#3246).
  - Cash taken in one register session and given back in a later one is on no closure: the later drawer counts short by that amount until a pay-out is recorded by hand (#3253).
  - A sale whose payment a host filled in with `setTender()` or `startTender('external')`, and that is parked from the cart before it is completed, comes back as already paid (#3249). `switchSale` refuses such a sale in the tender stage and when only part of the total is filled in, but parks it from the cart when the whole total is.
  - Cash taken while the store is still pricing a kept coupon is taken at the total before the coupon, as in 6.55.0 (#3222).
  - Cheaper reopened sales:
    - A sale completed after its register session closed can't be finished or discarded once it is cheaper. The till says to ask a manager, but has no way out for the manager yet (#3229).
    - A cheaper cash sale that the store refuses a second time can't be reopened (`paid_back`, #3230).
    - Two tills that are offline from each other can both settle the same sale. For example, till 1 discards it and records 25.92 as owed, and till 2 finishes it at 23.10. The Z then shows card 23.10 and 2.82 owed, the 25.92 is on no Z, and it could be refunded while the customer keeps the goods.
  - Number limits are those of 6.55.0 (#3205).

  For hosts:

  - Show the refusal that `switchSale` resolves to.
  - An app that calls `collectTerminalLeg` with its own Cancel button should pass `cancelRequested`; `TenderPane` does it by itself.
  - `RefundForm`, `RegisterCount`, `PrinterForm` and the keypads need a `PortalHost` from `@tallyui/primitives` on every screen that shows them; without it a refund can't be confirmed.
  - No host should wire order pay or WooCommerce refunds yet (#3148, #3172).

- Updated dependencies [10a1d83]
- Updated dependencies [684a231]
- Updated dependencies
- Updated dependencies [c10edf5]
- Updated dependencies [98f33c3]
- Updated dependencies [7a3af8b]
  - @tallyui/pos@6.56.0
  - @tallyui/primitives@6.56.0
  - @tallyui/core@6.56.0
  - @tallyui/theme@6.56.0

## 6.55.0

### Minor Changes

- 7591787: A reopened sale that was already finished as another order no longer says "Finish or void the payment in progress" while a payment is running on it: finishing it would charge the customer twice. With `orders`, `complete()`, `resume` and `switchSale` now say "This sale was already finished as another order, so don't finish the payment in progress: the customer would pay twice. Void it, then park this sale and resume it to clear it." A card reader payment that is already authorized cannot be voided at the till, so the message says to park the sale and ask a manager.

  The message is exported as `SALE_FINISHED_ELSEWHERE_IN_MOTION`, with the catalogue key `pos_sale.finished_elsewhere_in_motion`.

- fb1bd5b: The tender pane now tells the cashier when a reopened sale was already finished as another order, before anything is pressed. Until now the till only said so on Complete sale, after the customer could have paid a second time. With no payment taken, the pane says "This sale was already finished as another order, so take no payment here. Park this sale and resume it to clear it." While the card reader is collecting, it says to cancel the payment first. With a payment already taken, it says to give it back or to ask a manager, as Complete sale does. The pane does not block taking a payment.

  `useSale` returns the sentence as `finishedElsewhere`, or `null`; it needs `orders`. The new message is exported as `SALE_FINISHED_ELSEWHERE_OPEN`, with the catalogue key `pos_sale.finished_elsewhere_open`. The reader's text has the key `tender.finished_elsewhere_cancel`.

  A payment still in progress on the reopened sale that the other order already holds no longer makes the till say "Void it": that payment is part of the order that finished the sale. Resuming such a parked copy now clears it, also when the other order holds every payment taken on the copy. Until now only a copy with no payment of its own was cleared.

  Back on the tender pane no longer offers to void a payment that the other order holds too. `useSale` lists those payments as `heldElsewhere`, and the cancel view leaves them out; when nothing else is left to void, Back goes to the cart, so the sale can be parked and resumed as the sentence says. Until now the cashier could void a payment that is part of the finished order. New sale, closing the sale and switching to another sale say the same sentence, instead of asking to take the rest of the payment.

  While another order has finished the sale, the till no longer shows a pay-back, refund due or discard button on the copy, in the tender pane, its ledger and the cart, and no "refund the customer" text. That order has already settled the payments it holds. The change of cash taken on the copy that the other order does not hold still shows: nobody has handed that over. `discardPayBack()` returns `null`, closing the sale no longer asks for the discard, and the cart shows the sentence under its totals.

- 63efb10: A sale the store refused with `coupon_invalid` or `total_mismatch` can be finished after a reopen makes it cheaper. Before, a card sale stopped at "finalize: change exceeds cash". The overpayment goes back as cash first, then on a payment whose method allows a part refund, recorded once as "Refund owed" on the receipt, in Orders and on the Z. When no payment can take it back, `complete()` and `TenderPane` say so with the amount and what to do. When the sale can't be finished, it can be discarded with the pay-back; for these two codes the discard also records a captured card reader payment, or a method the till can't refund, as owed. A person makes that refund with the payment provider: the till neither makes nor checks it. A sale that was completed after its register session closed can't be finished or discarded once it is cheaper, unless its own session is still open, cash included: `complete()` and the discard answer with the new `overpaidLateSale` sentence. A reopened payment that has no session of its own now keeps the session of its refused order. On a till without register sessions the finish, the discard and the reader payment's cancel and release work without one.

  `reopenRefusedOrder` takes `paymentMethods`. A host whose store rounds cash must pass the till's methods, or a cheaper sale keeps its old rounding and `complete()` refuses it. `OrdersList` takes `paymentMethods` too, and then names the method of an owed refund the till doesn't know. On a receipt such a method is named by its id. `useSale` adds `readerPaymentTaken()`.

  `complete()` now looks for an order that already finished a reopened sale before it checks the session, the cash rounding and the pay-back. Before, such a copy could ask the cashier to cancel or refund a payment that the finished order holds.

### Patch Changes

- 4ae2c03: A 12- or 13-digit barcode scanned into the amount of `ChargeForm`, the fixed amount of `DiscountForm`, or the shipping or adjustment of `RefundForm` is normally no longer taken as an amount; a shorter code still can be. An amount above 9,999,999.99 is now refused whole, with the message "That number is too large. Nothing was changed." The limit counts minor units, so it is 999,999,999 in a currency without decimals and 999,999.999 in one with three. The limit is higher when the amount it belongs to is large: ten times the charge being edited, the shipping left to refund, or the order's total for an adjustment. Percentages keep their own rules.
- Known limits of this version:

  - Finished as another order: the tender pane says that a reopened sale was already finished as another order. It warns and does not block: the till still takes a payment, and the card reader is still asked. A change that stops the reader is planned (#3235).
  - Parked sale with an unfinished card payment: when the store's tax settings changed since it was parked, or a tax exemption no longer applies, so that its total or tax would differ, it can be neither resumed nor discarded. Put the settings or the exemption back as they were, then resume it. A fix is being built (#3212).
  - Cash taken while the store is still pricing a kept coupon is taken at the total before the coupon, as in 6.54.0 (#3222).
  - Cheaper reopened sales:
    - A sale completed after its register session closed can't be finished or discarded once it is cheaper. The till says to ask a manager, but has no way out for the manager yet (#3229).
    - A cheaper cash sale that the store refuses a second time can't be reopened (`paid_back`, #3230).
    - Two tills that are offline from each other can both settle the same sale. For example, till 1 discards it and records 25.92 as owed, and till 2 finishes it at 23.10. The Z then shows card 23.10 and 2.82 owed, the 25.92 is on no Z, and it could be refunded while the customer keeps the goods.
  - Number limits:
    - Prices in the products table and the product edit sheet: a right price above 9,999,999.99 is refused unless the stored price is at least a tenth of it (#3205). Where a barcode was already saved as a price or stock count, another barcode is still accepted until the value is corrected.
    - Fees, shipping, custom amounts, fixed discounts and refund adjustments: a right amount above 9,999,999.99 (999,999.999 in KWD, 999,999,999 in JPY) is refused, unless the amount it belongs to is large. A scanned barcode can still pass on an order worth a tenth of the code's value or more.
    - Register counts, floats and cash movements: the largest amount taken is 99,999,999,999.99 (99,999,999,999 without decimals).
    - In all of these a short code, such as an EAN-8 in a register amount, can still be taken as a number.
  - A press on a row of a `Select` in the moment after its rows appear can be lost: nothing is chosen. It was seen in tests, not in a browser, and the fix is next (#3237).

  For hosts:

  - `RefundForm`, `RegisterCount`, `PrinterForm` and the keypads need a `PortalHost` from `@tallyui/primitives` on every screen that shows them; without it a refund can't be confirmed.
  - No host should wire order pay or WooCommerce refunds yet (#3148, #3172).

- 90c9d69: A 12- or 13-digit barcode scanned into an open price or stock cell of the products table or the product edit sheet is normally no longer sent to the store as a number; a shorter code still can be. A typed stock count above 9,999,999 or below -9,999,999, or a price above both 9,999,999.99 (999,999,999 in a currency without decimals) and ten times the stored price, is now refused whole, with the message "That number is too large. Nothing was changed." For a sale price, the stored price is the larger of the stored sale and regular prices. A stock count already over the limit in the store can stay as it is, or be corrected to any count up to its own size.
- b27b0fb: `RefundForm`: the confirm step no longer changes its amount while it is open. When another refund or a new store quote changes the refund, the step closes and the form says so. It names both amounts when they differ and are final; it leaves them out when the order or the currency changed, and when the refund is stock only. The refund button also closes an open quantity keypad first, so the number typed there is in the refund before the step asks.
- 4a48540: A barcode scanned into one of the register's cash amounts is no longer taken as money. In `OpenRegisterCard`, `RegisterCount`, `RecountSheet` and `MovementSheet`, a typed amount with 12 or more digits before the decimal separator, leading zeros included, is now refused whole: the screen says "That number is too large. Clear it to type an amount.", its confirm button is disabled, and nothing is recorded or sent. Amounts up to 99,999,999,999.99 work as before, and so does a cash count made with the notes and coins tiles. A stored count that is too long must be retyped before the register closes. A shorter code, such as an EAN-8, is still taken as a number.

  `OpenRegisterCard`, `RegisterCount` and `RecountSheet` also say why an amount with too many decimal places is refused ("Enter an amount with at most 2 decimal places."). Before, only the button was disabled. `RegisterCount` checks its amounts again when the cashier confirms closing without a sale that is not in this session yet, so an amount changed behind that dialog cannot close the register.

- Updated dependencies [7591787]
- Updated dependencies [fb1bd5b]
- Updated dependencies
- Updated dependencies [63efb10]
  - @tallyui/pos@6.55.0
  - @tallyui/core@6.55.0
  - @tallyui/primitives@6.55.0
  - @tallyui/theme@6.55.0

## 6.54.0

### Minor Changes

- 3bbf93e: `OrdersList` has a new optional `heldSaleIds`: the ids of every sale the till still holds, the parked sales and the sale in the cart. With it, a refused sale that was reopened and whose parked copy was then discarded offers Reopen again, so a sale whose coupon can no longer be carried can be reopened without it from the list. Leave the cart's sale out and the row could offer a second copy of a sale that is still open. Without the prop nothing changes.
- 61adeaa: A parked sale that holds a payment taken at the till now opens with the total and tax it was parked with, or not at all. Before this, a change of the store's settings after the sale was parked could open it at another total: a customer who had paid 23.80 for a sale with a fee could be shown a sale of 21.90, or owe money again.

  - `useSale().resume` answers `PARKED_SALE_SETTINGS_CHANGED` when the sale holds a till payment, captured or in motion, and its total or tax would not be the parked one. This matters when prices with or without tax, tax rounding or the tax exemption changed after the sale was parked. The sale stays parked and unchanged. Before, only a sale with a coupon whose figures did not add up was refused.
  - A sale with a carried coupon (a refused order that was reopened) is refused at `resume` too. Before, it opened and was refused at the payment.
  - A sale whose card payment is still in motion now keeps its parked prices and tax rates, as a paid sale does.
  - `OrderManager.resumeOrder` rejects with the same text, and it now keeps the coupons of a sale that holds a payment.
  - `PARKED_SALE_SETTINGS_CHANGED` has a new text: "The figures of this parked sale are not the same under the store's settings today, so it was not opened. It is still parked. It can be resumed once the settings are as they were when it was parked."
  - A reopened store order whose payments were all taken by the store still opens at the figures of today, and is then finished with a refund due or the rest to pay. When its total moved, `useSale().error` now says so, for example "The total of this sale was €23.80 when it was parked. It is now €21.90." The new export `parkedTotalChanged(from, to)` builds that sentence, and components have the key `pos_sale.parked_total_changed` for it.

  A parked sale without a payment resumes as before, at the figures of today.

- 392ae46: On a phone, menus and pick lists now slide up from the bottom of the screen, as wide as the screen, with everything behind them dimmed. They are easier to reach and to read, and a tap outside closes only the menu. Tablets and computers look the same as before. A menu inside a menu is laid out flat, under its own small heading.

  For app developers: wrap a native app's root in the new `SheetInsetProvider` so the last row stays above the phone's home indicator. The `Select` primitive's `Content` takes `presentation="sheet"`.

- fed0d05: `PrinterForm`: Find Printers now has a Stop button, and on a network search it can show how many addresses were checked. `onDiscover` gets a second argument, which is new and optional to use. Call its `onProgress` to show progress, and pass its `signal` on to your search so that Stop ends the work. `Progress` now announces its value and scales its bar by `max`.
- f664b44: PrinterForm lets apps choose which makes to offer, which make a new printer starts on, and whether it starts as the default. The form hides the Connection row when only one connection is available.
- 69397e8: `ProductEditSheet` now accepts `json` to choose what the JSON tab shows and `copyText` to enable its copy buttons.
- 22d6ea1: Pass the till's refund records as `refunds` to `OrdersList` and the receipt reprint builders to show amounts still owed and amounts the payment provider has yet to confirm. Pass `paymentMethods` to name each owed method on the receipt. For `OrderDetail`, format the result of `refundPartsOf(refunds, orderId)` and pass the rows as `refundParts`. These rows are for information only. Hosts that omit the new options see no change.

  `OrdersList` shows these amounts on history rows without expanding. Pass `refunds` to `useStoreOrderColumns`, `useStoreOrderListRow` and `SalesCardPanel` to show them on the store orders list and below the Refunds table. The panel counts each order with a refund row in the period once, with everything still owed on it, whatever the refund's date. Its printed report and CSV leave these lines out. Report figures stay the same.

- 7871d21: `RefundForm` shows each line's refund quantity in a box that opens the quantity keypad, in place of the − / + stepper. A quantity above what is left to refund is refused with a message and changes nothing. The keypad needs a `PortalHost` from `@tallyui/primitives`, which the form's confirm step already needed. Tests that pressed the stepper's + must open the box first; `refund-qty-<line id>` still finds it.

### Patch Changes

- b0ce16a: After "Full balance" on a card method and a switch to cash, a typed digit is now added to the amount on the line. With 1.00 on the line, 0 makes it 10.00, not 10.20.
- e6f01e2: The customer display now tells customers how much they saved. When the sale has a total saving, "You saved $15.00" shows in a green box under the total while the cart is on screen. A store can change the wording with the `you_saved` label.
- 551f335: Product table: you can type in one field while another field of the same product saves. A field whose own change is waiting or being saved takes no typing. If you typed there anyway, or the store changed the field's value, leave the field and come back to type.
- cd16813: A 12- or 13-digit barcode scanned into an empty quantity, price or stock count keypad is normally no longer saved as a number; a shorter code still can be. A typed quantity above 999,999, a stock count above 9,999,999, or a price above both 9,999,999.99 and ten times the stored price is now refused whole, with the message "That number is too large. Nothing was changed." The same price limit applies to the cart line's Price form and to the Regular Price in its Edit form. The − and + buttons and the quick discounts have no limit.
- 669694a: In the quantity, price and stock count keypads, Enter now does what Done or Apply does. Before, it could press − or a control behind the keypad. Moving the keyboard focus out of an open keypad closes it like a press outside, so a typed number is never left behind.
- Known limits of this version, each with its fix planned:

  - The refund confirm step can change its amount while it is open: when another refund takes the shipping, 13.00 becomes 8.00 with no message. Check the amount before you confirm (#3214).
  - Cash taken while the store is still pricing a kept coupon is taken at the total before the coupon. For example, 23.90 is taken, the total then becomes 22.71, and the till shows 1.19 change. The sale can't be completed until the price is in (#3222).
  - A refused sale can be reopened twice and finished once. If a card payment is running on the other copy, that copy says "Finish or void the payment in progress": void that payment, do not finish it. Finishing charges the customer twice, until a person refunds it at the payment provider (#3221).

  For hosts:

  - `RefundForm` and the keypads need a `PortalHost` from `@tallyui/primitives`. No host should wire order pay or WooCommerce refunds yet (#3148, #3172).

- 1afd7b0: When a host's wrapped sale answers a moment after a card reader payment is recorded, the next payment now opens on the amount still to pay, or on the next share of a split. It used to open on 0.00.
- 073d8b6: Resuming a parked sale that holds a coupon and a payment no longer throws when its figures do not add up under the store's settings of today, for example after the store switched between prices with and without tax. `resume` now answers with the new refusal `PARKED_SALE_SETTINGS_CHANGED`: the sale stays parked and unchanged, and the text says that it can be resumed once the settings are as they were. `ParkedSales` shows the refusals of Park and Resume that have a catalogue text in the app's language; the others stay in English.
- b44df76: In percent entry, the first digit after a 10, 20, 25 or 50 % chip now starts a new number, so 25 % then 1, 5 is 15 %. Before, the digit was added to the chip's number: most were ignored, and 0 after 10 % gave 100 %. An app that dispatches `set-entry` itself in percent entry gets the same rule: every accepted `set-entry` is read as a chip, so the next digit `key` starts a new number instead of adding to it.
- 847f2ab: In percent entry, a digit that would take the percent past 100 is now ignored, so typing 1, 2, 5 leaves 12 % instead of offering the whole rest. A percent over 100 that a host sets another way is refused, and is never read as the whole amount.
- 88e01c9: The quantity, price, tax, customer and variation popovers now open above a dialog and take the presses there.
- 551f335: When you edit two fields on the same product in quick succession, the till now sends the second change after the first save finishes, even if your sign-in renews during the save, and drops it if your editing session changes. If the first save is unconfirmed, or the screen is hidden, the till stops without sending the second change. If the store refuses both changes, each field shows its own notice.

  In the product table, a value typed before the product's current values have loaded is no longer sent half-typed: going back to a field turns its waiting change into a draft again, and hiding the table drops it.

  An open product edit sheet reads again when the store, cashier or pricing changes.

- f8a68e9: The product edit sheet shows every notice: one for the barcode under its row, one for a field without a row at the top with Dismiss. Reading a product again clears the message of the read that failed before it.
- dd93d8d: The product edit sheet drops what was typed for one product when it is given another, so it can no longer be saved on the wrong product.
- e48d1ba: Beside a waiting payment, the tender pane's quick chips now start from what is left to pay, so tapping Exact or Full balance no longer stores change nobody gave. A cash method that gives no change never stores change, and an amount set by the Full balance chip stays an amount to pay after a switch to cash.
- 39d19aa: When the tender pane is remounted while a card reader is collecting, the next payment now starts at what is left to pay. Before, it kept the percent, the typed amount or the picked units of the payment that had just been recorded.
- 21e8227: `RefundForm` keeps a refund quantity that is above what is left to refund in the box, shows the message under the line, and blocks the refund until the cashier corrects it. Before, the box went back to the older quantity, and that quantity could be refunded. The same happens when another refund of the order arrives in `refunds` and leaves less than the cashier chose: the confirmation closes and nothing is sent. While a quantity is too high, the refund total is zero and `onSelectionChange` is not called. While a refund is being sent, nothing it shows moves, whatever the order props or `quote` change to, and the confirmation keeps its amount while it closes. In the quantity keypads of `RefundForm`, `QuantityKeypad` and `LinePopover`, a press on − or + that is refused at once keeps the typed number, with − taking one off it and Backspace its last digit; a refusal from a promise still restores the stored count. A number too large for the keypad now shows the keypad's own message under the line.
- ac0a533: A refused sale that is open in the cart can no longer be reopened a second time. Before, when an app did not tell `OrdersList` which sale was in the cart, or called `reopenRefusedOrder` itself, the till wrote a second copy of a sale that was still open. Both copies could be finished, which made two orders for one paid sale.

  Now `reopenRefusedOrder` refuses a sale that a mounted `useSale` holds, with the new reason `open_in_cart`, and `OrdersList` says "This sale is already open in the cart. Finish it there." Nothing is written. Once the sale has left the cart, `reopenRefusedOrder` works as before. The Reopen button stays beside the sentence, so it can be pressed again then.

  This is a backstop, not a replacement for `heldSaleIds`: a sale screen hidden with React's `Activity` is not counted while it is hidden.

  If your app has its own complete map over `ReopenRefusal`, add a text for `open_in_cart`.

- 06c2827: A refused sale that was reopened twice can no longer be finished twice. A till could hold two copies of one reopened sale, for example when its sale screen was hidden while the sale was reopened from another screen. Finishing both made two orders for one payment.

  With `orders`, `useSale` now looks for an order that already finished the sale. `complete()` then makes no second order: it clears the copy and says "This sale was already finished as another order, which holds its payment. This copy was cleared." `resume` does the same for a parked copy. If a payment was also taken on the copy, `complete()` changes nothing and says to give that payment back first; `resume` opens the sale and says the same. When the till cannot give it back, as with a payment the card reader already took, it says to park the sale and ask a manager.

  A payment taken on such a copy is no longer lost. After a restart, the till keeps a copy whose payment the finished order does not hold, and the register's expected amounts and the Z count that payment. Before, the copy was removed and its payment was in no figure. A payment pre-filled with `setTender` has no time until its order is made: it does not keep a copy after a restart, and no figure counts it.

  `cancelReopenedHold` and `releaseReopenedHold` also look for that order first. If there is one, nothing is sent to the card reader.

  Pass `orders` to `useSale`: without it the check cannot run. The messages are exported as `SALE_FINISHED_ELSEWHERE`, `SALE_FINISHED_ELSEWHERE_PAID` and `SALE_FINISHED_ELSEWHERE_READER`, with catalogue keys `pos_sale.finished_elsewhere`, `pos_sale.finished_elsewhere_paid` and `pos_sale.finished_elsewhere_reader`.

- ab77b15: A barcode scanned after digits already typed no longer leaves part of itself behind as a price or a payment. On the tender pad, a digit that takes the amount past 999,999,999 minor units, or a percent past 100, now refuses the whole entry: it goes to 0, Take is disabled, and the pane shows "That number is too large. Clear it to type an amount." until the entry is cleared or set another way. The Enter that ends such a scan does nothing, so it does not press the payment method that has the focus. `TenderState` carries this as the optional `entryRefused`. On the cart line's price keypad, a price with more decimals than the currency has is refused with "Use at most 2 decimal places." instead of losing the extra digits. A shorter code that fits is still taken as a number.
- 58102ae: A cash amount the cashier did not type is now how much to pay, so it never shows or stores change: beside a waiting card payment it is what is left to pay, and a planned share that settles a rounded cash rest is the rounded amount due. An amount typed on the keypad or set with a quick-cash chip still counts as cash handed over and gives change as before.
- Updated dependencies [badc474]
- Updated dependencies [52aef3c]
- Updated dependencies
- Updated dependencies [06dd6fc]
- Updated dependencies [073d8b6]
- Updated dependencies [61adeaa]
- Updated dependencies [b44df76]
- Updated dependencies [847f2ab]
- Updated dependencies [392ae46]
- Updated dependencies [551f335]
- Updated dependencies [f8a68e9]
- Updated dependencies [e48d1ba]
- Updated dependencies [22d6ea1]
- Updated dependencies [ac0a533]
- Updated dependencies [06c2827]
- Updated dependencies [ab77b15]
- Updated dependencies [58102ae]
  - @tallyui/pos@6.54.0
  - @tallyui/primitives@6.54.0
  - @tallyui/core@6.54.0
  - @tallyui/theme@6.54.0

## 6.53.0

### Minor Changes

- 4086cce: `BarcodeScanningSettings` can show “Saved” or “Not saved” below one field's label with `fieldMark`. `SettingsRow` accepts a `labelMark` below the label.
- 27e7c9e: Cart hides the Price column while splitting a sale by item and highlights picked rows with the cost of one unit under the name. CartLine accepts `pickedUnitPrice` to show that amount.
- 08d80a3: Discounted cart lines now show the original total struck through above the amount due. Turn off On Sale under Total to hide it. You can now import `CartChargeLine` to show fees and shipping on a read-only bill.
- 47257a3: `Catalogue` accepts `noResults` so a host that filters `products` can supply the empty result title and clear its filters together with the catalogue's search and filters. Clear filters keeps the current category open.
- 09a3563: Apps can explain what happens to the outgoing cashier with `SwitchConfirm.handoverDescription` and customize the line under the awaiting-store count with `CashierSheet.awaitingStoreDescription`.
- e16f6e0: `MovementSheet` now awaits a promise returned by `onOpenDrawer` after recording a no sale. If the drawer fails to open, the sheet stays open and shows the error so the cashier can try again without recording another no sale.
- e11f8fa: `OrderDetail` can list named fees under Items with `feeLines`. Omit `tax` to hide the Tax row while keeping any tax breakdown or exemption reason visible.
- 65d6678: OrderFilterBar can show and search customer emails with `secondaryLabel` and request more customers with `onCustomerEndReached`. Date presets now update the draft range and apply only on Done.
- 6bb21e6: `OrderDetail` shows chosen option values under each item name when you pass `options`. The disabled `RefundForm` submit button keeps the final amount and destination or “Return to stock” while offline or sending a valid refund.
- fbff579: Pass `onAutosave` to `PrinterForm` to save edits to an existing printer as you make them. Close waits for the last save. New printers keep Cancel and Save.
- e336267: Use `layout="dialog"` on `PrinterForm` to keep actions and validation messages visible while the fields scroll.
- c6d207d: `PrinterForm` gains `testLoading` and `drawerLoading`, which disable Test Print or Open drawer and show a loader while the host works. As in WCPOS v2, Address and Port share one row, a warning appears when the vendor and printer language do not match, and the drawer connectors read "Pin 2 / Drawer 1" and "Pin 5 / Drawer 2". The catalogue key `printer_form.drawer_pin` is replaced by `printer_form.drawer_pin2` and `printer_form.drawer_pin5`.
- 7fe1502: `PrinterForm` now requires a `PortalHost` in the app for its Printer Language, Receipt Language, Paper Width and Drawer Connector selects. Paper Width offers 32, 42, 48 or 64 characters per line and a Custom option. A 64-column printer now matches 80 mm thermal templates.
- d5afc86: `PrinterForm` can now show the web print URL and an optional explanation below a network printer's address and port. Pass `webEndpoint` to supply these details and show the URL on each found network printer.
- 89e611b: `ProductEditSheet` accepts `readOnlyVariant` to hide Name, Categories and Variations without an edit target and `readOnlyStatus` to show the store's status when it cannot be edited. The `product_edit.variations_count_*` strings no longer include the "Managed in the product list" hint. If your app translates those strings, move the hint to `product_edit.variations_where`.
- 5c2cf1e: When no products match, ProductTable keeps the column headers, sort arrow and filter band above the empty message in table layout. Hosts that added their own headers above the empty state can remove them.
- a84d60c: Add QuantityKeypad for editing whole stock counts with immediate steps, asynchronous saves and refusal messages.
- be0b383: A cash payment on a receipt now prints the amount paid, then Tendered and Change under it, on the first print and on reprints; change prints once. This covers the `Receipt` component, the built-in thermal and HTML templates and plain ESC/POS receipts.

  `ReceiptData.payments[]` gains an optional `tender` (`paidMinor`, `tenderedMinor`, `changeMinor`), and the template data gains `tender` on each payment and `changeInLegs`. Existing fields keep their values, so a host's own template prints as before. New export: `changeLeftMinor`.

- ad8b762: Set `itemLayout="columns"` on `Receipt` to show Item, Qty, and Total columns on sales and reprints. The default layout stays stacked.
- 60b7462: Built-in receipts now show the regular unit price and line savings on sale items, plus Total saved when known and positive, on first prints and reprints.

  The new optional fields are `ReceiptLineItem.savings` (`regularUnitPriceMinor`, `savedMinor`), `ReceiptData.totals.totalSavedMinor`, `ReceiptTemplateLine.savings` (`regularPrice`, `saved`) and `ReceiptTemplateData.totalSaved`. A host's own template prints as before.

  A WCPOS-style receipt no longer fails when a line sold in a decimal quantity comes to a fraction of a cent.

- b8c7aaa: Set `priceTax` to `'excl'` to show unit prices without tax in the refund form while keeping tax in refund amounts.
- 36bcb79: `SwitchConfirm` can now show a host-provided summary above the warnings and a hand-over print error above the buttons on cashier switches.
- b37ba0e: Pass `pinnedAction` to `TenderPane` or `Tender` to keep Take, Send or Complete sale in view while the pane scrolls.
- bf909b1: On a discounted sale, the tender pane shows “Prices include the discount” under the picked items.
- 52ca78c: The tender pane shows a chip for each picked item before the quick amounts. Cashiers can tap the × to undo a pick without reopening the list.

### Patch Changes

- b938b6f: Keep scan sound preview buttons beside the theme descriptions on wide settings pages.
- 606e0e0: Android Back and web Escape now close the cart’s ⋮ menu only when it is the top layer. On web, pressing outside the menu also closes it.
- 78f3428: On phones, the cashier sheet now shows store and register names on their own lines so long names can wrap.
- ddacb0e: ChargeForm dialogs label custom item prices “Price”. All three dialogs show right-aligned digits and a zero placeholder without a currency symbol in the field.
- ad6dfe5: On the web, holding Enter can no longer confirm a refund, open a register short or record a pay-out that is more than the drawer holds. Press Enter again to confirm.
- c5522a0: The close button in dialogs and Parked sales is now larger and closer to the top-right corner, making it easier to tap.
- 525486c: Products table: after the store refuses an edit, the price, stock and name cells show the store's value again instead of the refused one. With stock management off, the locked stock cell shows no count.
- 1bf8815: Opening another quantity or price keypad closes the first one just like pressing outside it, so typed digits reach only the new keypad.
- 787fbed: Cashiers can select and record a movement reason named “Other”. The built-in “Other…” tile still clears and focuses the reason field.
- 5de43fa: `useRegisterSession` now returns `lastCountHeldCashMinor`, the cash still held from sales left out of the last closure. When no opening float is configured, `OpenRegisterCard` deducts that cash from the last count so it no longer shows or stores a false opening variance.

  `openSession` takes an optional `lastCountHeldCashMinor`: the amount the expected float was worked out with. If it no longer matches the till's records, `openSession` stores nothing and throws `RegisterHeldCashChangedError`, and the card asks for a recount. Callers that leave it out are not checked.

- 78bd481: `OrderDetail` follows WCPOS v2 in three places: an order with no items and no named fees reads "No line items." instead of showing empty column headings, a long item name takes at most two lines, and the date, store and cashier line is 13 px with a medium-weight store name and a badge that wraps below it.
- 8d857ab: Clear all now scrolls with the order filters, leaving more room for them on phones.
- fbe4d4f: For stuck sales already on the online store, order notices show the store order number when known and how long payment has been waiting. The sync status distinguishes these sales from those still waiting to reach the store.
- c62eb37: A percent share that settles a rounded cash rest is taken as the rounded amount due: the tender pane, the stored payment and the receipt no longer show cash handed over and change that never changed hands. `tenderRounding` accepts `share: true` for an entry that is a share of the rest.
- 83cb902: Clearing a Combobox or Select, including a product or order filter, now leaves no row marked as selected. Select shows its placeholder again when cleared.

  If you pass `value={undefined}` without a `defaultValue` and do not store the pick, the control now stays empty, so leave out `value` to let it keep its own selection.

- de32418: ProductEditSheet shows labels beside their values in a 128 px column and keeps them above their values on phones.
- 8db8701: If a reader payment fails again or is cancelled, Choose another way keeps the items selected when the cashier pressed Try again. The till also checks that the original payment still fits the order after approval and before sending it to the reader.
- 5fd2476: Refund line prices and amounts now show plain decimals without currency symbols or grouping. The adjustment and shipping fields align amounts to the right and show a plain zero placeholder in the store's number format.
- aa029c0: Recent attempts in the barcode scanner test now appear on individual cards with lightly shaded result labels.
- 7875dce: Pressing the magnifier in `SearchInput` now focuses the field.
- 579eef9: Customer display settings now explain how to pair another device. You can also close the scanner connection panel with the Close button at the bottom.
- 0903ef7: When the buttons sit in the footer, the confirmation window for switching cashiers, switching registers or signing out now takes up less space.
- 9d3c65f: Holding Enter on Take or Complete sale in a browser acts once: the key's repeats are ignored, so they do not record the next share of a split or retry a failed save. A new press works as before.
- Updated dependencies [08d80a3]
- Updated dependencies [42fa05f]
- Updated dependencies [645caa1]
- Updated dependencies [3755539]
- Updated dependencies [e78a3ad]
- Updated dependencies [5de43fa]
- Updated dependencies [5b305b0]
- Updated dependencies [bf60e1a]
- Updated dependencies [e8971fc]
- Updated dependencies [882fa6d]
- Updated dependencies [f2d1f8d]
- Updated dependencies [c62eb37]
- Updated dependencies [83cb902]
- Updated dependencies [7fe1502]
- Updated dependencies [be0b383]
- Updated dependencies [60b7462]
- Updated dependencies [a24e9a8]
- Updated dependencies [ba71f65]
- Updated dependencies [047b72b]
- Updated dependencies [2d0f44e]
- Updated dependencies [c27116b]
- Updated dependencies [66c2fff]
- Updated dependencies [8168f22]
- Updated dependencies [2e0ce36]
- Updated dependencies [33c57d5]
  - @tallyui/pos@6.53.0
  - @tallyui/core@6.53.0
  - @tallyui/primitives@6.53.0
  - @tallyui/theme@6.53.0

## 6.52.0

### Minor Changes

- d31484e: `TenderPane` with `completeOnPaid` now also completes a sale when the cashier recovers a reader payment with Check payment, as WCPOS v2 does. It also completes when the host mounts the pane again between the payment and the completion, for example because the layout changed; a Retry stays a Retry after such a remount. A sale that is already paid when tender opens, and a sale with nothing to pay, still wait for Complete sale (#3031).

  Nothing completes while the cancel-payment view is open. Keep taking payment then completes a sale that is already paid. After a refused Cancel and void, the sale waits for Complete sale.

- 6528e60: Four display fixes that follow WCPOS v2:

  - `MovementSheet` shows its reasons as equal tiles, two per row on a phone and three elsewhere.
  - `OrderStatus` gains `'partially-refunded'`, shown as "Partially refunded" with the warning dot. The host decides when to pass it.
  - `BarcodeInputSources` shows "None" beside Direct connection at every width, not only from 1024 px.
  - `CustomerDisplaySettings` shows the pairing code in a muted panel and, by default, the minutes left on it instead of a clock time. A host that passes `formatTime` keeps its "Expires at" sentence.

- dd590f8: A till can close over the variance threshold while the store is unreachable, for an ordinary close and for one that leaves a held page sale out. When the close's own approval request fails because the store cannot be reached, the host's `approve` returns the approver with that error as `storeUnreachable`. `RegisterCount` passes it to `closeSession`, which then closes without the store's proof, but only when core's `neutralFailureClass` calls the error offline. The store refuses the closure later, and the existing reapproval (ADR-082 decision 7) asks again once the till is live. Nothing new is stored.
- fc2b96b: A register can open when the cash the store's order-pay page took is not all in the drawer (WOO-ORDER-PAY). The first count below the held cash is still refused. `OpenRegisterCard` then names the count, the held cash and the shortfall, and its button reads "Open €1.00 short"; a second press with the same count opens the session with no float, and the shortfall shows as the session's variance at the close. A host with its own opening screen passes `acceptBelowHeld: true` to `actions.openSession` once the cashier has accepted the shortfall. The session keeps the counted and the held amount.
- 76788d4: Count the cash the store's order-pay page took before a session opened (WOO-ORDER-PAY). `useRegisterSession` returns `heldCashMinor`, and `actions.openSession` takes it: the opening float is the count less the held cash, and the waiting sales book to the new session. A count below the held cash is refused with `RegisterOpeningCountBelowHeldError` unless the cashier has accepted the shortfall (`acceptBelowHeld`), and an amount that changed while the cashier counted with `RegisterHeldCashChangedError`. `OpenRegisterCard` states the held cash, asks for a full count, and passes the amount on. A host with its own opening screen must do the same, or opening is refused while cash is held. The session row moves to schema version 3 and keeps both figures and the ids of the held orders, and the X and Z documents show the figures. Only the listed orders book their cash into the session. One that fails to book is tried again while the session is open and at the close; if it still cannot be booked, `closeSession` and `closureVariance` reject with `RegisterPageSaleNotBookedError`, whose message can be shown to a cashier. Pass `currency` so that held cash in another currency is left out.
- e6c1941: A till payment for an order the customer has already paid on its pay page is no longer recorded or retried. The WooCommerce settle answers `changed` with `paid: true` when payments the till did not take cover the order's total. The Orders list then tells the cashier that the customer has paid twice. When such a covered order is cancelled, refunded, failed or in the trash, or carries a refund, the answer is a plain `changed`: the cashier checks the order.

  `SettlePayRequest` gains `waitForGateway`, which the pushed-sale settler sets. While a gateway payment on the order is still under way, the settle then records nothing and answers `retry` with `payment_in_motion`. If the store's gateway attempts cannot be read, it refuses. A settle without it does not wait, as before. An order that other payments cover answers `changed` with or without it, where it could answer refused or `done` before.

  `checkTender` refuses the tender on a pushed sale while no order outbox carries the `orderPay` option. Pass that option to the outbox wherever a sale can be pushed.

  The Orders list has its own sentences for `store_order_paid`, `store_order_changed`, `store_order_gone` and `store_refused`. Hosts that translate the catalogue have four new `orders.refusal_*` keys to add.

- a8b07ce: List the card and gateway payments of the store's order-pay page in the stored Z (WOO-ORDER-PAY). `payment_methods` holds each under its gateway's own key, such as `external:stripe`, with the gateway's title, and `period_sales_total_minor` includes it. Expected, counted and variance figures leave it out, because no one counts it at the till. While the session is open, `deriveDrawerTerms` returns these payments as `pageTenders`, and `sessionSalesMinor` includes them. Unsynced totals and the sales report count them too, and a page payment no longer sets `tax_includes_store_paid`.

  A refund of a page payment comes off that payment's own line, as `refunds_minor` under the same key, and counts once in `period_refunds_total_minor`. It leaves the expected, counted and variance figures of every counted tender alone. A refund made in a later session is listed there. Cash handed out for a page payment, and any refund of page cash, still lowers the drawer.

  The sales report and `takingsByMethod` name page cash `cash` and every other page payment `method:gateway`. The stored Z keeps a till tender under its method alone, such as `external`, so there a page payment always has its own line. The sales report and `takingsByMethod` key a till tender by its gateway too, so a till payment and a page payment taken with the same gateway, both `external:stripe`, are added up on one line.

  `ClosureSheet` lists each of these methods by its gateway title with its sales and refunds, without counted, expected or variance lines. `RegisterSideLedger` adds them to Other tenders. A blind cashier sees neither.

- 55f85af: A register can be closed when a sale paid on the store's order-pay page cannot be added to the session that listed it at opening, and the Z says what is missing (WOO-ORDER-PAY).

  - After five failed tries, `RegisterPageSaleNotBookedError` carries `sales` and its message names each sale's amount and store order. `closeSession` then takes `leaveOut`, the sales and amounts the cashier saw, and closes without them. It refuses if they are not exactly the ones still held. With `varianceThreshold` set, `approvedBy` is required for this step whatever the count. Within the threshold the store's `approval` is not asked for, so a till that has lost the store can still close. `closureVariance` takes the same `leaveOut`.
  - `RegisterCount` names the sale and its amount, and offers "Close without this sale" behind a second confirm. It asks `approve` for every such close, with `leaveOut` in its input: pass it on to `closureVariance`. The confirm needs a `PortalHost` in the tree.
  - The closure keeps each such sale in `breakdowns.held_out_sales`, with who confirmed and when. `closureFigures` returns `heldOutSales`. `ClosureSheet`, also in a blind count, and the closure document say that the sale was held out and why. The sale stays held, and the next opening lists it. Expected cash does not include it.
  - A sale listed at opening that is not in the session's sales at the close, for example because the store cancelled it, leaves its cash and order ids in `breakdowns.held_cash_not_in_sales`. `closureFigures` returns `heldCashNotInSales`, and `ClosureSheet` and the closure document show "Held at opening, not in these sales". Expected cash and the variance are unchanged.
  - The closure document's variance note is now filled: the cashier's count note, and a sentence for each sale held out. A template that prints that note will show it.
  - The 30 second booking retry stops once no listed sale is waiting.

- 91328a3: `CustomerDisplaySettings` lists the paired displays in the style of WCPOS v2: a desktop icon tinted while the display is connected, the name, when the store last saw it, its state with a dot, and Forget in the row's menu instead of a button. Two things differ from v2: the last-seen line is left out while the display has a live link, and on a phone the menu stays at the end of the row. Forget still asks first, and its question follows a display that is renamed while it is open. The row's Forget button is gone; a host test that pressed `forget-<id>` directly now opens `display-menu-<id>` first. No prop changes.
- 5794011: `RefundForm` and `RefundModal` ask for the last confirmation in an alert dialog over the form, as WCPOS v2 does (REFUND-CONFIRM-DIALOG). Before, only the footer changed, so quantities, amounts and the destination could still be edited behind the confirmation. Cancel or Escape returns to the form as it was; while the refund is being sent the dialog stays open. The dialog has `testID="refund-confirm-dialog"`; the ids of its text and buttons are unchanged. A host that renders `RefundForm` inline now needs a `PortalHost` from `@tallyui/primitives`, or the refund cannot be confirmed.
- ec5f576: `RefundForm` lays out the order's lines as WCPOS v2 does (HOST-ASKS-REFUND-FORM). On a wide screen the six column heads stand over their values. On a phone each line stacks: the full product name with its Restock box, then price and quantity, the stepper and the amount. A host that shows the form in a narrow pane on a wide screen passes the new `lineLayout="stacked"`. Reason is a multi-line field with the same 500-character limit, and `RefundModal` is wider (`max-w-2xl`). Quantities, limits and amounts are unchanged.

### Patch Changes

- 09701eb: After a reader payment is declined or cancelled, Try again uses the original amount and items even if the cashier changes the selection. If the sale no longer allows that payment, the reader gets no new request.
- cb4fda5: `RefundForm` shortens two table headings to “Refund” and “Amount” and keeps the full labels for screen readers. Hosts with their own translations need to add `refund_form.refund_qty_short` and `refund_form.refund_amount_short`.
- c14c6c1: On phones, `RegisterCount` stacks full-width buttons with Close above Cancel. The description now wraps at any screen width.
- c12ef90: A screen reader now reads the amount on a cart row's Total button ("Bag, €0.10, actions" instead of "Edit total of Bag"). With the Total column hidden the button wraps another cell, and its name is "Bag, actions". If you build your own cart, pass the formatted total shown in the row to the new `amount` prop on `CartLineStrip`.

  The catalogue keys `pos_cart.total_actions_amount` and `pos_cart.total_actions` replace `pos_cart.edit_total_of`. Update your own translations and any tests that find the button by its old name.

- Updated dependencies [dd590f8]
- Updated dependencies [eab0355]
- Updated dependencies [fc2b96b]
- Updated dependencies [76788d4]
- Updated dependencies [e6c1941]
- Updated dependencies [a8b07ce]
- Updated dependencies [55f85af]
  - @tallyui/pos@6.52.0
  - @tallyui/core@6.52.0
  - @tallyui/primitives@6.52.0
  - @tallyui/theme@6.52.0

## 6.51.0

### Minor Changes

- 043555d: `CartLineStrip` now calls `onRemove` when you press Remove or release a drag past the remove point, before the slide. Checkout during the slide no longer charges for the removed item, and adding the same product during the slide no longer loses the added unit.

  If the host refuses the removal, the strip closes without sliding the row away. Hosts that relied on `onRemove` running after the slide should account for it now running first.

  The slide now shows only where the row stays mounted after the removal: in `Cart`, and in `CartPanel` with `pulseKey`. A host with its own list that drops the row in `onRemove` sees the row go at once, without the slide.

- 4504fdc: Keypad defaults to `fit="tile"`. Filled keys on a wide window use the scale's tile height (64 px at Regular, 56 px at Compact, 80 px at Spacious). On a phone they stay at 44 px. Cell and flush keys are unchanged.

  The new `fit="shrink"` starts keys at 44 px and lets them grow into free height up to the tile height. TenderPane, OpenRegisterCard and MovementSheet use it. In MovementSheet's dialog there is no free height, so its keys stay at 44 px.

  If you wrap the tender pane in a `ScrollView`, pass `contentContainerClassName="grow"` or `contentContainerStyle={{ flexGrow: 1 }}` to give it free height. Without it, the keys stay at 44 px.

- 774aa84: Barcode is a product edit field. `ProductEditSnapshot` gains an optional `barcode: { value: string | null }` (the platform's own barcode field, never a fallback to EAN or UPC) and `ProductEditChange` gains `{ field: 'barcode', from, to }`; core refuses an empty or untrimmed value, and `null` clears the barcode.

  Medusa reads and writes a variant's raw `barcode` (`POST /admin/products/:id/variants/:variant_id`). A 400, such as the store's duplicate barcode refusal, comes back as refused with the store's message; a 403 is forbidden. The snapshot offers the barcode whenever the variant response carries the field, even when no price binds.

  The Products screen columns take an opt-in `barcode` option that adds a Barcode column after the name. A single-variant row edits its barcode inline: it saves on blur or Enter, trims the value, saves an emptied box as no barcode, and on a refusal puts the old barcode back and shows the store's message. A row with more than one variant, or a host that passes `readOnly`, shows the barcode as plain text.

  `useProductEdit` reads a barcode change's current value like a SKU's, and Vendure never offers a barcode edit.

- aba00ee: Add the optional `handOver` prop to `OrderNoteSheet` and `Cart`'s `noteSheet` to show read-only order details under the customer note.
- 4029689: ProductTable's phone rows draw an on-sale product as v2's shelf tag, the struck regular price small and muted before the price, so the sale stays visible at 360 px without widening the price column, and a screen reader hears the price once and first, then "(was …)"; the table's Price column keeps "(was …)". `ProductPrice` takes optional `wasStyle` ('words' by default, or 'tag').
- 09451c7: ProductTableColumn takes `listTrailing`: the column's cell is also drawn at the end of each phone row, after the price and stock, as v2's Products row ends with its open chevron. With `onSelect`, the row draws its own chevron and skips these cells.
- eac5393: On the receipt, a Cart with `checkoutTitle` and `tenderLedger` stays stilled as at checkout, as WCPOS v2's StilledCart: the checkout title, read-only lines and totals, and the paid ledger (Total, Paid, Paid in full) in place of the foot, with no Cancel payment or other leg action and no Order details. `OpenSale` gains an optional `atReceipt` flag; OpenSaleTabs and OpenSalesList read it as v2's "Paid · receipt", on a success chip when the tab is not current. A host that passes none of these props sees no change.
- 363cb33: Refund form: the column heads draw at the caption rank over a hairline, the Refund Total closes under a hairline and Cancel / Process Refund sit right under a rule, as v2's refund dialog (REFUND-HEAD-CAPTION). `RefundForm` takes `layout="dialog"`, which runs that rule the full width of a host panel padded 24 px, as `RefundModal` does; the default `'inline'` keeps it inside the form. No figure, copy or flow changes.
- c8ed115: Add the optional `tillRow` prop to `SalesRoom`: v2's till strip above the filters, today the "No register on this device" card with an optional Closures button.
- 49fc89a: Add `scope` to `SalesRoom` to move the register picker into the title and `hideRegister` to `SalesFiltersBar` to omit the register chip.
- 0d0ecea: The sale and close screens draw v2's glyphs: tender cash tiles draw the cash register, the close count's result band leads with an arrow down, arrow up or check, and the line quantity popover's steppers draw minus and plus icons. The Add Discount coupon trigger is v2's 44 px field. New icons `ArrowUpIcon`, `ArrowDownIcon` and `MinusIcon` (icon names `arrowUp`, `arrowDown`, `minus`) in every icon set.

### Patch Changes

- dbbc804: Barcode Scanning settings: a long unbroken scanned code now wraps inside the test headline on a phone, and the check icon keeps its width. The page's remaining lines rank as v2's text ladder: the no-setup hint and "My scanner isn’t in the list" read as 14 px subheadings, the single-key and typing verdicts as 13 px muted key text, the scan detail as 12 px help, and the check icon is 18 px.
- 220b03d: Barcode settings test panel: the "Detected as a scan" headline and the Recent attempts heading are 14 px medium subheadings, the headline in a 36 px row, as in WCPOS v2.
- eba9d28: The cart foot's Checkout label now reads v2's `pos_cart.checkout` catalogue key ("Checkout {order_total}"), so it can be translated; English is unchanged.
- 8257147: The cart foot follows WCPOS v2's sale button and ⋮: Checkout has the commit radius (rounded-lg), px-6 and a text-lg semibold label, and the ⋮ draws the 18 px `more` icon on a rounded-lg 44 px box. CheckoutTitle sets the order reference semibold in the foreground and the rest muted at body size, on a 44 px line with a bottom rule.
- 31b3982: CashierSheet draws its sales-today and drawer figures bold, as v2's tile figure.
- 1de230f: CashierSheet draws its awaiting-store box as a warning Notice and its "Finish the payment first" hold as an info Notice. Both keep their testIDs and copy. The drawer door's "In the drawer" label is small muted text. RegisterPicker's "Which register is this device at?" prompt is base size with `pt-3`, as in WCPOS v2.
- 2b96ff9: `ChargeForm` now accepts `false` from `onApply` when the host declines a charge silently. The form stays open, keeps the entered values and clears any earlier refusal.
- dadff84: The checkout heading is WCPOS v2's stilled cart header row: px-2 and one line, where the order reference, separators, day and time keep their width and only the customer name truncates, so a long name no longer makes the row taller. The heading keeps its whole line as its accessible name. In Printing settings a long printer name truncates to one line and the Default tag keeps its width, as v2's DeviceRow.
- 1780d1f: RegisterCount's body takes v2's layout: the count note at 64 px under its label, a hairline above "Count by notes and coins" and "Other tenders", and gap-4 px-4 py-5 spacing. The register's hero figures (the side sheet's "in the drawer", the opening amount and the counted cash) draw bold at the scale's amount size, 40 px at Regular. The opening and count fields step down the font size for long amounts so every digit stays in view.
- 31b3982: RegisterCount's header drops its bottom rule and draws the register mark as the shared muted ToneDisc, as v2.
- 569aa22: CustomersList on a phone runs its list edge to edge under v2's 16 px gutter: the card keeps only its top border, with no side margin or radius, and the search row and caption sit 16 px in. Off a phone nothing changes.
- 09451c7: CustomersList's sort chevrons are v2's xs icon at every density step (14 px Regular, 17.5 px Spacious), as ProductTable and OrderTable.
- 02ea529: Dialog: the centred panel never grows past the window, and a new `DialogBody` scrolls between the title and the actions. MovementSheet, OrderNoteSheet (without its JSON tab), ShortcutHelpSheet, ClosureSheet, SwitchConfirm and RestartReleaseDialog use it, so on a short window their title stays in view and so does the confirm, Close or Done button. SwitchConfirm's default stacked buttons scroll with the text. MovementSheet's warnings stay above Confirm, outside the scrolling part.
- 192cee6: Add Discount, Add Coupon and Add Fee dialogs: a key row keeps its fields mounted when the window crosses the phone breakpoint, so focus and an open coupon list survive a resize, and the controls on a value line sit 8 px apart, as in WCPOS v2.
- 8f21fb3: On a phone the Add Discount dialog's keys stack above their fields, as v2's and Add Fee's do, so the amount has the full row.
- d95646b: The Add Discount dialog's unit pick is one joined toggle (the currency symbol and %, the chosen half tinted) beside a right-aligned amount field with a zero placeholder, as v2's.
- b60ded9: CustomersList `actions`, SettingsRow `action`, the filter pill icon and Catalogue `statusAccessory` that draw nothing (an empty array or fragment, a boolean, `''`, `0`) no longer leave an empty wrapper, and a `0` beside the catalogue status text no longer reaches the row.
- 2a93c9e: Six slots no longer draw an empty wrapper when given a value that draws nothing (an empty array or fragment, and for some also `0`, `''` or `true`): `Receipt` `footerSlot` (no dashed rule), `OrderNoteSheet` `actions` (no footer row or actions box), `ProductFilterBar` `accessory`, `RegisterPanel` `notices` (no notices container, and no longer keeps the panel showing with no session or closure), `SalesFiltersBar` `actions` and `SettingsGroup` `children` (no empty card). Each now tests its slot with the same rule as the other hosts. A slot that draws looks and behaves as before, and its neighbours keep their place when it goes empty and comes back.
- 2388e78: Filter pills: a picked pill's clear control is a 44 px cell with a 16 px X, as WCPOS v2's chip.
- 31b3982: ProductFilterBar's Tag and Brand pills read v2's singular Tag and Brand again (catalogue keys `common.tag` and `common.brand`).
- 594ff15: The register's opening and count amount fields budget 0.71 em per digit when they step the hero size down, enough for DM Sans 700's 0.704 em zero (the DM Sans · Fraunces type set), so a long amount is no longer cut by a pixel.
- 7422a47: The DropdownMenu and ContextMenu docs list the live panel and row classes, and CategoryTile's tintKey doc says a tinted tile's count uses foreground/70 ink.
- ca6d522: Dropdown and context menus draw WCPOS v2's flat panel: 8 px corners, a hairline border and no shadow, with separators in the border colour.
- 0e9f08b: Escape no longer leaves a cash movement while it is being recorded, in the register panel or in the movement dialog; before, the result or the error could go unseen.
- 557ad9e: The phone `NavDrawer` is now a layer in the primitives layer stack, as WCPOS v2's drawer closes on back: Android's hardware back closes the open drawer and is consumed, and with the drawer closed it is left to the app. While a dialog or popover is open above the drawer, Escape and back close only that overlay, and Tab stays inside it instead of being pulled back to the drawer.

  `@tallyui/primitives` now exports `useEscapeDismiss` and `useFocusTrap`, the hooks its own Dialog and Popover use, so components outside the package can join the same layer stack.

- 09451c7: Order details draws its Hidden fields count and the opened hidden values in the foreground ink, as v2's property values; the keys stay muted.
- 8371553: Order detail: the Discount and Shipping rows let their label side shrink beside the amount, as WCPOS v2's money list, so a long coupon list or shipping method no longer pushes the amount off a phone-width screen.
- ebf9aec: Scale the Last closure chevron on the open-register card with display density (18 px Regular, 22.5 px Spacious).
- 298f95c: Open-sale tabs keep WCPOS v2's 96 px floor, so a short tab stays a touch target. On a phone, an inactive tab's status chip is the coloured dot alone, and the current tab drops its status line. The status words move into the tab's accessible name.
- 1be59a7: Order detail: the Totals rows draw at body size with tabular amounts and the Total closes semibold under a hairline, as v2's money list (OD-TOTALS-TEXT-BASE).
- 7a8caad: Select, Combobox, Popover, HoverCard and Tooltip, and the customer, line, variation, tax-based-on and nav-rail panels, draw v2's flat anchored panel: rounded-lg with a hairline border and no shadow. The Select separator uses the border colour (OVERLAY-PANELS-FLAT).
- 05a0af8: CustomersList's phone search row keeps v2's 8 px sides (`px-2`), and its card ends 8 px over the caption row (`mb-2`, no top padding on the caption), as v2's TableSurface and CaptionRowInset.
- 28021aa: The phone bottom tab bar draws its Products and Cart icons at v2's 18 px instead of 20 px.
- 28021aa: PrinterForm stacks each key above its value below the sm width, as v2's PropertyRow does on a phone, so the Address field and the Receipt language chips no longer clip at 320 to 390 px; from sm up nothing moves.
- 0ac2d0a: A refused product edit now says why. `ProductEditResult`'s `refused` result takes an optional `reason`, and `ProductEditNotice` carries the result's `message` and `reason`. The products screen shows "The sale price must be lower than the regular price. Nothing was saved." when the reason is `sale_not_below_regular`, which the WooCommerce connector now sends, and shows the connector's own message for any other `invalid` refusal. A refusal with no message reads as before. Medusa and Vendure no longer pass on the server's HTTP 400 text, so those refusals show the generic sentence, Vendure limits its plugin's refusal message to 200 characters, and the screen treats a blank message as missing.
- 143919a: ProductTable's sortable heads take v2's shape, as OrderTable and CustomersList already do: hovering an inactive head shows a muted up chevron, the active chevron draws in the foreground ink, and the Sort by button fills its 44 px head and keeps the column's alignment.
- 1ee4f4b: The Products screen's inline name is v2's outline button at rest, 44 px tall with an 8 px radius, and a press turns it into a textarea that grows with a long name. A blank name keeps the field open with its error.
- 52b4ce5: The Products screen's option lines draw each value in v2's primary ink ("Size: XS, S, M"), with the label muted and the commas in the default ink. The "Tax based on" trigger ends with v2's chevron-down icon instead of a text glyph, and the tax settings' "Calculate tax based on" select draws one chevron instead of two.
- 0e9f08b: ReceiptSheet's Email Receipt opens WCPOS v2's email dialog over the sheet, with Cancel and Send in its footer, so the preview keeps its full height. Enter in the address field sends, in the dialog and in the inline ReceiptEmailForm. A send that resolves after the cashier reopened the dialog, or after the sheet closed and opened again, no longer closes the newer dialog or shows its line on the reopened sheet.
- 4c6af41: The receipt sheet's Template and Printer selects take v2's 48 px trigger and rows with base-size item text, the Print button's printer glyph is 18 px, and on a phone each key stacks over its field as v2's property rows do.
- c420ce0: ReceiptSheet: on a phone the Template and Printer keys sit in v2 PropertyRow's 36 px key column, and the stacked rows touch with no extra gap, as in v2's PropertyList (RECEIPT-STACKED-KEY-HEIGHT). The phone pins now measure select to select (RECEIPT-PHONE-GAP-PIN).
  On a short window the sheet's body scrolls and the preview stays at least 128 px tall (RECEIPT-SHORT-WELL).
- 562607c: RefundForm: Confirm ignores presses for 500 ms after the confirm step appears, so a double click on Process Refund cannot refund; on a wide window the confirm title and text sit in a card above the footer, so Confirm appears exactly where Process Refund was.
- fb890d1: RefundForm's confirm step on a wide window ends with the same right-aligned footer as its first step, Cancel then Process Refund, as WCPOS v2's confirm dialog does (ADR-104). On a phone the confirm row is unchanged.
- 812f204: The register's Paid in, Paid out and No sale tile icons are 18 px, as WCPOS v2's Icon default (REG-TILE-ICON-18). The cashier sheet's "In the drawer" card and its awaiting-store and finish-payment notices run the full content width, without the extra 12 px inset (CASHIER-DRAWER-FULL-WIDTH).
- db0c67d: RegisterPanel `presentation="side"` lists each paid in, paid out and no sale under its line in the Expected ledger, with its reason, amount and Undo, and no longer draws the "Paid in / out" toggle (a blind side sheet keeps it, since it has no ledger). Paid in and paid out still start from the side sheet's tiles; the dialog presentation is unchanged.
- 8e48f93: MenuChip draws its icon wrapper only when the icon slot draws something. The Sales room's Closures chevron is v2's 44 px touch box. `useStoreOrderListRow` starts the phone row with `#` and the reference, as v2's orders row does; the Order Number column stays the bare reference.
- 3781ac4: Row-ending chevrons in `ProductTable` (phone rows with `onSelect`, and the add cell's chevron and plus), `CustomersList` and `OrderTable` rows, `RegisterPicker`, `ClosureList` and the Sales cards are WCPOS v2's default icon size: 18 px at Regular, following the density step (22.5 px Spacious, 15.75 px Compact). The `CustomersList` and `OrderTable` wide-table open carets are v2's IconButton sm icon: 16 px at Regular, following the density step (20 px Spacious).
- c4a702c: Printing settings' empty state draws v2's 32 px printer with base-size title and hint, printer and template rows name at base size, and Display settings' theme tiles title at base size medium and mark the chosen tile bg-muted, as WCPOS v2.
- 19c36b0: ProductTable's and OrderTable's sort chevrons are v2's xs icon, 3.5 spacing units, so they follow the density step (14 px at Regular, 12.25 at Compact, 17.5 at Spacious). On the web, Shift+Enter or a multi-line paste in the Products screen's inline name field keeps the caret where the break was instead of throwing it to the end.
- 0b7de03: Tender pane: the Percent split tile shows whenever no split plan is active, the percent Type chip is pressed whenever the entry is not a preset share, and the quick amount chips no longer stay lit after a press (WCPOS v2's checkout).
- 579fba7: Back in TenderPane and Tender completes a fully paid sale, as WCPOS v2's close button does, instead of asking "Cancel this payment?". It does so once, and only while `offline` is not set and no save is running. `backRequest` does the same. A part-paid sale, an offline till, a sale that cannot complete and a save that failed still open the cancel-payment view. A host that passes `back={false}` and no `backRequest` sees no change.
- 27bc395: TenderPane draws Split, the percent chips and the quick amounts as v2's rounded chips at regular weight, lit with the selected fill, and puts Exact after the step amounts.
  The Split the rest ways keep one row that scrolls sideways instead of wrapping, as v2's. When they do not fit, the tiles are sized so that one is cut off at the edge, which shows that the row scrolls.
- 8db0984: A variant tile's parent-name line and a category tile's product count are drawn in the foreground colour at 70% (photo, tint and primary-wash faces), as WCPOS v2 does. The filled All products tile keeps its primary-foreground count (TILE-SUB-INK-70).
- 5befb81: Toggle buttons in the refund, charge, discount and price forms and the date presets announce `aria-pressed` on web, as v2's Chip does, instead of `aria-selected`, which a button does not support.
- 27e8cad: Variation options in the variations popover and ProductVariantPicker are drawn as WCPOS v2's chips: 44 px pills with the selected fill, dimmed values faded to 45%, labels on one line. In the popover, pressing the picked value again now keeps it, as in v2. A group that already has a pick stays free to change instead of locking the other values; once every group has a pick, a combination no variant has says Variant not available. Chips announce their state as v2's do: aria-pressed on the web, selected on native.
- ad73a20: VariationPicker picks a group's only value left that fits, on opening and after each pick, as WCPOS v2 does; select items are no longer disabled by a zero match.
- Updated dependencies [4168407]
- Updated dependencies [0e9f08b]
- Updated dependencies [3b44106]
- Updated dependencies [774aa84]
- Updated dependencies [557ad9e]
- Updated dependencies [97b7ee7]
- Updated dependencies [ee552ea]
- Updated dependencies [6046c15]
- Updated dependencies [0fe8ee9]
- Updated dependencies [4028fa5]
- Updated dependencies [0ac2d0a]
- Updated dependencies [eac5393]
- Updated dependencies [303ea6d]
- Updated dependencies [6048469]
- Updated dependencies [57d26af]
- Updated dependencies [297beda]
- Updated dependencies [4f90364]
- Updated dependencies [f2402bc]
- Updated dependencies [9392354]
- Updated dependencies [5e5a78f]
  - @tallyui/primitives@6.51.0
  - @tallyui/core@6.51.0
  - @tallyui/pos@6.51.0
  - @tallyui/theme@6.51.0

## 6.50.0

### Minor Changes

- a132b58: `CashierSheet` gains `signedInAt` (epoch ms). With it the header line ends with v2's time on the till ("5 m", "1 h 5 m"), ticking once a minute.
- f489c86: `ProductFilterBar` `order` and `Catalogue` `filterBarOrder` draw the built-in chips and term group pills in one order, as WCPOS v2's filter bar settings do, and without them the bar keeps chips first, then term groups.
- 2592492: `OpenSaleTabs` takes `ageWarningAfterMs`, the same threshold as `OpenSalesList`'s (default one hour), so a host can set one threshold for both. `OpenSalesList`'s child test ids derive from its `testID`, as `RecordTabs`' do; without one they stay `open-sales-close`, `open-sales-row-<id>` and so on.
- ab7439f: New `OpenSalesList`: WCPOS v2's open-orders list for the sales behind `OpenSaleTabs`' count cell. Each row shows the customer or Guest with an avatar, the items, the total, how long the sale has been open (in the warning colour after an hour, adjustable with `ageWarningAfterMs`) and the partly paid or awaiting-store chip.
- 71f76b0: POSLayout: new optional `cartHeadSlot`, drawn at the top of the split layout's cart column (as WCPOS v2's register bar heads its cart column), so the catalogue starts at the top of the screen. Without it the layout renders as before; the stacked layout ignores it.
- df75442: ProductPrice's variant range puts the caller's props on its row once and labels the row with the range; ProductTable's listVariantPrices="range" gives the phone rows v2's lowest – highest.
- 7932875: `ProductEditSheet` takes `footer`: an app's actions (WCPOS v2's Sync) drawn at the start of a ruled foot with the sheet's own Close at the end. Without it the sheet is unchanged.
- fd5a143: The Products screen's Price cell shows a variable product's lowest and highest variant price as WCPOS v2 does ("€25.00 - €28.00") instead of "from €25.00", through the new `ProductPrice` prop `variantPrices="range"`. Catalogue tiles and every other `ProductPrice` keep the "from" wording.
- 4a4eb54: `RegisterBar` and `describeRegisterBarPill` take an optional `registerList` (`'unreachable' | 'empty'`), as WCPOS v2's register bar: when the store's register list failed to load, the pill reads "Offline" (or "Offline · N sales to send"), and for a store with no registers an unbound till's pill reads "No register" (new pill value and catalogue key `register_bar.no_register`). Omitted, an unbound till still reads "Choose register".

### Patch Changes

- 22bb998: On web, an on-screen keyboard no longer flips AppShell from the nav rail to the phone drawer on a short landscape tablet: the shell's phone check now reads v2's useIsPhone, which takes the layout viewport height.
- 167d506: Button `size="lg"` is v2's 56 px commit size (`h-14 px-6`); the register's Open, Close, Cancel, Done, Print and movement confirm buttons take it in place of their `min-h-14` height overrides.
- 57cc950: Button labels take v2's sizes: a default-size Button's label grows from 13 to 14 px (`text-base`), an `lg` label from 14 to 16 px (`text-lg`), and `sm` and `icon` labels stay at 13 px. To match v2, four buttons that v2 draws small become `size="sm"` (OrderNoteSheet custom-field Remove, RefundForm Retry, PrinterForm Find printers, RegisterPanel movement Undo), ReaderConnection's settings link and OrderEditForm's row Save verb become default size, and the help links in printing, tax and barcode settings drop their 12 px override to read v2's 13 px.
- c6c2a7f: The cart line's quantity now rests in WCPOS v2's field box: a 1 px border, the card fill, an 8 px radius, and 44 px high, with the number semibold at body size, dropping to `text-xs` past five characters. The Qty column stays 48 px wide, so the item name keeps its width. The cell's padding becomes `pl-1 pr-0`, which leaves the box its 44 px and keeps it centred under the Qty head. The price trigger is unchanged: it stays borderless.
- 73784a9: Cart and charge lines draw their name and amounts at v2's body size (`text-base`, 14 px); the struck regular price uses `leading-tight` so the densest row keeps its height, and the Total column drops its left padding (as v2's) with Item keeping 4 px on its right, so a 300 px cart still holds the item name on one line.
  The Price column keeps 8 px before Total, and the Item column gives that room back by reducing its left padding by 4 px.
- 28c20da: Catalogue: at the category tiles root, a host `footer` node no longer shortens the tally beside it to the category count; it reads "3 categories · 43 products" as it does without a footer, as WCPOS v2's root footer does. A footer function still receives the category count alone as its prefix.
- 952c1d1: context menu rows take v2's 44 px MenuRow size with 14 px text; both menus' panels are min-w-50 and the sub trigger draws v2's chevron.
- 429a4ac: The till count's denomination grid keys its face tiles and empty filler cells apart, so USD under 480 px (3 columns) no longer gives the 1¢ tile and a filler the same React key.
- d4b24df: CustomersList's search row and table card sit v2's 12 px page gutter in from the screen edge (was 8 px); the card sits right under the search row's 12 px padding, and the count caption stays in line with the cells.
- a95ab4d: A test pins the label ink of a dimmed filter pill inside a product's variations: text-selected-foreground when the filter is on and text-foreground when off, as v2's Chip.
- 2f85a96: An empty array or an empty fragment passed to a slot (a footer, header, empty state or actions slot) now draws nothing, as `null` does: no empty footer bar, rule or wrapper. An array or fragment that holds something still draws. NavRail's `footer` also draws nothing for `false`, `0` or `''`, and OrderTable's `footer` and `emptyState` follow the same rule.
- f96b531: ProductEditSheet draws no ruled foot for a `footer` that is an empty array or fragment, or one holding only what `draws()` counts as nothing (`null`, booleans, `''`, `0`, `NaN`) at any depth; a fragment or array with a real node still draws the foot. Tests now pin the card fill of the SKU and custom-field inputs as well as Name.
- d20d1d7: `EmptyState` matches WCPOS v2: its description reads at body size (`text-base`, muted) instead of `text-sm`, and its row of extra controls (for example RegisterPicker's "Try again" and "Register guide") is spaced 12 px apart instead of 16 px.
- c275d81: ChargeForm dialog layout (Add Fee, Add Shipping, custom item): the Name, SKU and Amount boxes are card-coloured, as v2's field box, instead of the grey background on the white sheet. ProductEditSheet's text inputs take the same card fill. The inline ChargeForm keeps its background fill.
- 8bf57d4: The close-mode line keypads draw their value at v2's 14 px (`text-base`): the price value row grows from 13 px, and the stepper quantity steps down from 16 px, so five digits fit its cell (six and more stay `text-xs`). PrinterForm's Connection and Vendor pickers become the attached 44 px ToggleGroup with equal cells, as v2's segmented controls; below the `sm` breakpoint their label sits above the control.
- 770df19: `Label` now draws WCPOS v2's muted label ink (`text-muted-foreground`) by default instead of `text-foreground`. A `className` colour, such as `text-foreground` or a status tone, still overrides it.
- e5cb74f: The cart’s line record form no longer treats an untouched name or SKU with outer spaces as edited, and you can now save changes to a charge when its unchanged name has outer spaces and exceeds 255 characters.
- 1752432: Dropdown and context menus now draw v2's leading box and check on checkbox rows and v2's check on the selected radio row.
- 365c8ab: Dropdown menu rows are WCPOS v2's MenuRow size: at least 44 px tall with 14 px text (`min-h-11 px-2.5 py-1.5 rounded-md text-base`) on the item, sub trigger, checkbox and radio rows, in a `p-1.5` panel; the separator bleeds `-mx-1.5` and the label insets `px-2.5`.
- 5a46e84: Labels and help text across the order note sheet, the line record editor, the refund form and the register sheets take v2's ink. Field keys are muted, and help text is 12 px. Custom fields is now a level-two section heading.
- 49a98c2: OrderNoteSheet's keys (Customer note, Tax exempt, the exemption reason and certificate, custom field keys, Hidden fields) and DiscountForm's dialog Coupon and Amount keys take v2's muted 13 px regular property-key ink.
- 4179dfa: OpenSaleTabs counts a tab's age from when the sale was opened (`openedAt`), as OpenSalesList and v2 do, not from when it was last parked.
- 6d0f67e: An on-screen keyboard no longer flips the catalogue, open sale tabs, cart, order detail and register side sheet to their phone layouts: they read the layout viewport through `useIsPhone`, as v2's device.ts does.
- c51da8e: `TenderPane` lays its method tiles out two a row on a phone window (under 768 px wide or 480 px tall), as WCPOS v2's `TileGrid columns={phone ? 2 : 5}`, so Card terminal and other gateway names fit on one line. A wide window whose tile grid is too narrow for five still gets three (#2180). Hosts change nothing. Closes #2802.
- aa63b3a: ProductPrice's range row: a blank or whitespace-only `rangeSeparator` falls back to `' - '`, as v2 always draws a dash between the two prices, instead of drawing an empty Text and reading a double-spaced label.
- aacc6a9: Products edit screen: the Regular price and Sale price inputs fit their own columns, so the Sale price box no longer covers the Regular price at 1280 px.
- af4f203: `ProductEditSheet` draws no foot for a `footer` of `0`, `''` or `true`, as for `null` or `false`; before, `0` and `''` drew the ruled foot around a bare string.
- 4d4403c: Products screen columns: with `edit`, the read-only Price column stays and the editable Regular price and Sale price columns follow it, as WCPOS v2 shows all three. Price keeps the price sort; Regular price is no longer sortable.
- a2cfccb: Products screen columns: a new `nameEdit` option draws the Product cell's name as an inline field, as WCPOS v2. Focus reads the store, and blur or Enter saves a changed, non-blank name through the controller's existing name edit. Without `nameEdit` the name is unchanged plain text.
- a132b58: ReceiptSheet's Template and Printer keys take v2's muted 13 px property-key ink in a 128 px column, and their values are 14 px (`text-base`), as v2's receipt sheet.
- 36b1e77: SalesCards: the Payments, Categories, Brands, Cashiers and Taxes bars and legends take the chart palette (`bg-c1`…`bg-c5`) in row order, as Where sold's ring and WCPOS v2 do, so the first two rows no longer read as one indigo. Figures are unchanged.
- 3f2b50d: Sales room cards draw the Other row in the fifth chart hue (c5) as v2 does, the Taxes card shows every rate and cycles the five hues instead of folding a sixth rate into Other, and the Where sold ring folds past five channels into one c5 Other arc.
- 258175a: The Sales room's cashier, status and register chips and the hero's compare pill open their choices as a floating list with a check on the current row, as WCPOS v2's, so the hero and cards no longer move when a list opens.
- cc3e9fa: `ToggleGroup attached` draws v2's 44 px segmented control: the group is at least 44 px tall including its border (`min-h-ctl`), its items size by padding (`py-1.5`) instead of the size variant's 40 px height, and its labels are 14 px (`text-base`) instead of 13 px. Non-attached ToggleGroup and Toggle are unchanged. Display settings' Scale steps size to their labels with `px-2` below the `sm` breakpoint; from `sm` up they stay equal `px-3` cells.
- 34dd4b1: Test: a picked term pill's label and the on In Stock pill's X are pinned to v2's selected ink (`text-selected-foreground`).
- 4664f7d: Selected filter pills, the open customer chip and the active date preset draw their edge in v2's selected fill colour, and the selected pills' labels and icons take v2's selected ink.
- e6dd044: SettingsLayout draws its section list 224 px wide on wide screens (`w-56`, and it no longer shrinks), as WCPOS v2's settings rail does; it was 256 px.
- 74c5d32: An on-screen keyboard no longer flips the tender's payment method tiles to the phone's two columns: `TenderPane` reads the layout viewport through `useIsPhone`, as v2's device.ts does.
- 8a325c5: The Categories, Tags and Brands picker search placeholders read in Title Case ("Search Categories", "Search Tags", "Search Brands"), as WCPOS v2.
- Updated dependencies [4a69d90]
- Updated dependencies [58b0272]
- Updated dependencies [5bc6c8d]
  - @tallyui/pos@6.50.0
  - @tallyui/core@6.50.0
  - @tallyui/primitives@6.50.0
  - @tallyui/theme@6.50.0

## 6.49.1

### Patch Changes

- b8f34d6: Catalogue: Clear and Refresh also drops a stored category whose list has not loaded yet, so it does not reopen when
  the list arrives. With a `footer` in the category tiles browse, your node now starts the footer line and the tally
  sits at its right before the sync button, as in WCPOS v2.
- 0cde2f3: On web, the Add Fee / Add Shipping dialog and the order details sheet keep their wide key rows when an on-screen keyboard opens on a short landscape tablet: their phone check now reads the layout viewport height, as WCPOS v2's useIsPhone does.
- 90c5b73: The Where sold ring no longer wraps past a full circle when an app adds channel rows (such as storefront web orders) beyond the report's gross: the arcs, the ring's centre and the card's head figure all use the larger of the gross and the channel sum (TU#2847, a #2828 regression).
  - @tallyui/core@6.49.1
  - @tallyui/pos@6.49.1
  - @tallyui/primitives@6.49.1
  - @tallyui/theme@6.49.1

## 6.49.0

### Minor Changes

- 7af1e21: Catalogue: an optional `onClearAndSync` gives the footer sync button WCPOS v2's long-press menu of Sync and Clear and Refresh; Clear and Refresh clears the search and the filter bar first.
- 83f5442: The Orders Created Via cell now uses v2's icon button with its label in a tooltip for every source. The new `GlobeIcon` and `WordpressIcon` draw v2's `globe` and `wordpress` glyphs in every icon set.
- 79efec6: ProductTable `layout="auto"` draws WCPOS v2's phone touch rows while the table is narrower than 768 px (`"list"` always, `"table"` the default): the thumbnail, the name with the SKU and categories under it, a product with variants' option lines and variation count, and the price over the stock badge with its quantity. The demo Products screen opts in.

### Patch Changes

- 7dfb5ac: Catalogue's Clear and Refresh now also leaves the open category (its tiles level, the Browse all products level or a picked category chip), as WCPOS v2's reset filters does.
- e9461d9: ChargeForm `layout="dialog"` draws its keys in v2's key type (normal weight, muted), lets the Amount Includes Tax key run to its switch so it reads on one line, and on a phone (a window under 768 x 480) stacks each key above its field, so the Amount box keeps its width beside the unit toggle.
- d53955d: CustomersList's sync menu (Sync, Clear and Refresh) opens above its sync button, right edges lined up, as v2's footer does, instead of covering the button.
- a745856: ChargeForm `layout="dialog"` draws Tax as v2's key row with one select (No tax, No class, then the store's classes) in place of the No tax switch and class chips; the submitted charge is unchanged.
- dcf2e5a: ProductFilterBar's Tag and Brand pills read v2's plural Tags and Brands (new catalogue keys `common.tags` and `common.brands`).
- 024ceeb: ProductTable's phone rows: a selectable row's accessible name reads the product name once. The thumbnail is hidden from assistive tech while the row is a button; the row's price, stock and category line still read.
- 856fc9e: SalesCards keys each grid cell by its card, so a column change (600 / 1000 px) never hands one card's node, or a press on it, to another card.
- 3360328: Select (web): opening focuses the chosen option or the list; ArrowDown/ArrowUp, Home/End and typeahead move through the options, ArrowDown/ArrowUp open a closed trigger, and closing returns focus to the trigger, as v2's Radix Select.
- 7358265: Select on web: the typeahead starts afresh each time the list opens, and Tab and Shift+Tab stay inside the open list, as v2's Radix Select.
- d21d465: Select's open list is a listbox on web and each option reports aria-selected, as WAI-ARIA and v2's Radix Select do; the chosen option still takes focus when the list opens.
- 0232a5b: ViewToggle's Grid/Table radios and the Sales hero's chart-mode radios keep every option reachable by a hardware keyboard on iOS and Android: the single roving Tab stop applies on the web only.
- 60a91f7: SalesCards: the Where sold card draws its channels as WCPOS v2's donut ring, one arc per channel over the period's gross, with the gross in whole units and "N channels" in its centre and the legend beside or under the ring. The card head and legend amounts are unchanged. `@tallyui/core` adds `useFormatWholeMoney()`, which formats money with no decimal places in the nearest MoneyFormatProvider's locale and store format.
- Updated dependencies [8f14ddc]
- Updated dependencies [d21d465]
- Updated dependencies [60a91f7]
  - @tallyui/pos@6.49.0
  - @tallyui/primitives@6.49.0
  - @tallyui/core@6.49.0
  - @tallyui/theme@6.49.0

## 6.48.0

### Minor Changes

- 625c2af: New `BoxIcon`, `FileInvoiceIcon`, `TagIcon` and `TruckIcon` (icon names `product`, `invoice`, `tag`, `shipping`), WCPOS v2's cart add-menu glyphs, in the Tabler, Phosphor and Hugeicons sets.
- f09d308: `Catalogue` takes an optional `onSync` (and `syncing`): the catalogue footer row ends with v2's muted refresh icon button, labelled "Sync", as in WCPOS v2's "Showing 16 of 105 ⟳" products footer; a press calls `onSync`, and `syncing` turns the glyph and marks the button busy. With no tally and no host footer the row draws with the button alone at its right. Without `onSync` nothing new is drawn.
- b0278ad: `Catalogue` gains `filterTerms` and `onFilterTermPress`, passed to its `ProductFilterBar` as `terms` and `onTermPress`, so the Category, Tag and Brand chips in `filterChips` now draw as v2's pickers. The app applies those picks itself. When an app term pick leaves the grid empty, Catalogue shows the "no products match the picked filters" state, and Clear filters clears that pick too.
- 7bdf92f: The Orders Created Via column draws WCPOS v2's help glyph, labelled and tooltipped with the word, for a created_via word the host does not name, so the word no longer overflows the 46 px column. New `HelpIcon` (`help` in every icon set).
- 4782512: CustomersList takes optional `sort` and `onSortChange` (new `CustomersListSort` type, shaped like `OrderTableSort`): with them the First name, Last name, Email and Date created heads are "Sort by" buttons with `aria-sort`, and the active head shows v2's chevron, up for ascending. Without `sort` the heads stay plain. The list never reorders the rows; the host sorts them.
- 8ffccf3: New `WarehouseIcon`, `FeaturedIcon` and `CurrencyIcon` glyphs (icon names `warehouse`, `featured`, `currency`, WCPOS v2's product filter pill glyphs) in all three icon sets.
  `CategoryIcon` (icon name `category`) is now exported from the package root.
- d3c5e4c: `PosIcon` draws WCPOS v2's "pos" storefront glyph, the same in every icon set, with its letters cut out so the background shows through. `OrderTableColumn` takes `hideHeader`: the head draws no text and `header` stays its accessible name. `useStoreOrderColumns` takes `createdVia(word)`, which returns `{ icon, label }`. The `created_via` column is now v2's 46 px centred column with no head text, and it draws the host's glyph for each word that host names. `OrderDetail`'s meta line now ends with a separator when `metaAccessory` draws, as in v2.
- e957777: Button gains `variant="outline-destructive"`, as WCPOS v2: a red border with a neutral label at rest, filled red with the destructive foreground label on hover (web) or press. OrderDetailActions Delete and Refund and CashierSheet Sign out use it. The receipt sheet, the Order details sheet (OrderNoteSheet) and ProductEditSheet are 160 spacing units wide (640 px at Regular) as v2's xl panel, while the other side sheets stay 512 px.

### Patch Changes

- c06a8b3: ChargeForm `layout="dialog"`: Amount Includes Tax is a key row with a switch, and the currency / % toggle is one joined box with the selected half tinted, as v2's Add Fee sheet.
- 4f0fb87: OpenSaleTabs takes an optional `onNewWhenBlank`, called when + is pressed on the blank cart, so a host can close its open-sales list there as v2's + does.
- d5a05bc: Button keeps hover and press state only for the `outline-destructive` variant, so other Buttons no longer re-render on hover and press; caller hover and press handlers still run on both the Pressable and `asChild` paths.
- eca6db1: LinePopover's `commit="close"` price keypad lands its value row on the price, right edges aligned, and puts it last when it grows up, as WCPOS v2's price keypad does; CartFoot's ⋮ and Checkout sit 8 px apart, as v2.
- de962b9: Catalogue: in the category tiles browse the Category filter pill folds away inside an open level (a category or All products, and its variations drill), as v2 does; it stays when the app's Category pick is set.
- dde37ec: Tests: pin that a Tag pick inside a category level keeps the Catalogue's Category pill folded away, and that the pill returns at the root; the `filterChips` docs say when the Category pill folds away (CAT-PILL-TAG-IN-LEVEL-TEST).
- 498f97a: Tests: pin that an app filterTerms pick makes the empty catalogue read "No products match the picked filters." only while the filter bar is shown and its chip is listed; otherwise the empty store reads "No products yet." (CATALOGUE-APP-TERM-GATE-TEST).
- 0f4637c: Left sheets (Add Fee, Add Discount) sit their content 16 px in as v2's, and the ChargeForm dialog's Amount box beside the $ / % toggle shows right-aligned digits and a zero placeholder with the symbol on the toggle only.
- c9c4014: The ClosureSheet docs describe each non-cash tender's Sales and Refunds rows, and tests pin their French copy and the plus figure for a negative refund total.
- ac6a272: ClosureSheet shows each non-cash tender's Sales and, when non-zero, its Refunds above Expected, from the closure's own payment_methods, so the sheet agrees with the printed Z (#2746).
- 587c8c9: On the web, a focused `ContextMenuTrigger` now opens its menu with Shift+F10 or the Menu key, at the same place a long press opens it, and Escape returns focus to the trigger. Plain F10, a disabled trigger and a caller's `onKeyDown` that calls `preventDefault()` leave it closed. Native is unchanged.
- 0258074: Test: the orders table's created-via help glyph keeps its muted tone and its tooltip opens after 150 ms of hover.
- 0a9b0d2: ContextMenu and DropdownMenu: while a sub menu is open and focus has moved into it, its trigger row keeps a muted highlight (v2's open sub trigger); a focused trigger still shows the accent wash.
- 278d9bb: CustomersList and OrderTable sortable heads follow WCPOS v2: hovering an inactive head shows a faint up chevron, the active chevron is drawn in the foreground colour, and the Sort by button fills its whole head cell instead of only the label.
- aa6988f: A customers list row caps its location at a third of the row on the web too, with an ellipsis, as WCPOS v2, so a long location no longer takes the row's trailing space.
- bdef5cc: Settings › Display's Appearance description now reads WCPOS v2's full line: "Choose a theme for the app. Custom themes provide different color schemes."
- 63a29c5: Display settings title the theme section Appearance, lay the theme cards in v2's tile grid (up to five columns, so each card is a fifth of the page on a wide screen) and list Icons before Fonts, as WCPOS v2.
- 55dcae5: Tests only: pin that Add Fee's Amount Includes Tax switch turns back off, and that Catalogue's sync button ends a function footer's line.
- ac1b819: Tests: pin that an IconButton with no variant keeps the outer text class for its glyph, so an omitted variant never takes the primary tint (ICON-BUTTON-NO-VARIANT-TEST).
- 3fbc53f: IconButton's default, destructive and secondary variants take WCPOS v2's tinted look: no fill at rest, the glyph in primary, the bad red or the muted grey, and a 15 % wash of that colour on web hover and press.
- 11f2578: OrderDetail item rows draw as v2 (`py-2.5`, a hairline between lines, a 28 px muted thumbnail) with `text-base` headings, names and totals, and the CartLine name is regular weight.
- 689848c: Tests: pin the close-mode keypads' landing-row hairline on the side facing the keypad (below growing down, above growing up) for price and quantity, and guard the quantity grow-up e2e poll against the hidden panel's null box (LINE-GROW-UP-HAIRLINE-TEST, LINE-POPOVER-QTY-GROW-NULL-GUARD).
- 1969593: `LinePopover` with `commit="close"` opens its quantity keypad as v2's grow keypad: centred on the quantity, its − qty + row landing on the trigger, and growing up with that row last when the panel does not fit below. On the web, focus stays inside the panel on a first open that grows up.
- 4c2efe4: A disabled DropdownMenu or ContextMenu row (Item, CheckboxItem, RadioItem, SubTrigger) dims to opacity-45, as v2's MenuRow does.
- c8c20c2: The connectivity toast takes v2's 356 px card, medium title and 16 px glyph.
- d467ca5: OpenSaleTabs keeps the current tab in view when the strip overflows, as v2.
- b2e091c: On a phone, `OrderDetail` drops the Price column and draws each line's unit price in the sub-line under its name, beside the SKU chip, as WCPOS v2's order view does; tablet and desktop are unchanged.
- a9180aa: `OrderDetailLineItem` gains an optional `originalUnitPrice`, a formatted string. When it is given with a `unitPrice` and differs from it, the order view draws it struck through and muted, as WCPOS v2 does for a discounted line. On a wide window it sits above the unit price in the Price column. On a phone it follows the unit price in the line's sub-line. The host formats the value; the component computes nothing (ORDER-LINE-ORIGINAL-UNIT-PRICE).
- 18e29b7: The Orders date popover's Done draws at text-base (14 px) beside its preset rows, as v2's default Button.
- 5b33bae: The Products screen's Manage label beside the Stock switch reads at `font-medium`, as v2.
- 5acc548: The Products screen columns draw v2's 80 px thumbnail centred in a fixed image column, centre the Stock column's heading, quantity and Manage switch, and set the Manage label and variation count at `text-sm` instead of `text-xs`, as v2.
- d4d3300: The Products screen's variation count ("15 variations") reads at medium weight (500), as WCPOS v2 draws it.
- 635d7ab: RefundForm: a matching ready store quote now lifts the local pricing refusals (a refused unrounded basis, a basis with a remainder share, missing sold figures, a malformed remainder share), so the store's figure can be confirmed (#2744). The shipping cap, nothing chosen, the reason, the own-payment-only cash rounding refusal and the offline guard still apply. Without a matching ready quote nothing changes.
- 9d2c70c: Tests: RefundForm's quote-yield rows R2 and R3 use store quote totals that differ from the local figures, so their ready tests prove the confirm payload carries the quote's total (REFUND-QUOTE-YIELD-TEST-FIGURES).
- 20ba7cf: The Sales room's report cards follow WCPOS v2's column rule: the card section measures its own width and lays out three cards a row from 1000 px, two from 600 px and one below, in fixed cells, so a short last row keeps its cards one column wide. The Reports hero total and its Orders, Average order and Items figures use tabular digits.
- 53e7b91: The Reports filter chips, the hero's compare pill and their menu rows draw at text-base (14 px), the same size as the chart toggle beside them, as in WCPOS v2.
- 0255b0a: Reports: the period trigger, its preset rows, the menu's hint and Done, Closures' Export CSV and the card panel's footer buttons draw at 14 px (text-base), as v2.
- 4372faf: The Reports hero chart is 224 px tall and the report cards' head and stat grid use v2's type sizes.
- 8f789cf: ViewToggle's Grid/Table radios rove with the arrow, Home and End keys as one Tab stop, sharing the Sales hero chart toggle's keyboard handling.
- 1df0e82: A sheet's close X now follows the panel's top padding, so right sheets padded 16 px (Receipt, Order details on the right) draw it level with the title.
- 3d92854: The backorder warning toast takes v2's 356 px card, medium title and 16 px glyph, like the offline toast.
- 25a0855: Order detail footer: Delete and Refund keep their red border with neutral labels, and every footer button is 44 px, as v2. ReceiptSheet: content 16 px in from the sheet edges, the footer rule across the full sheet width, 44 px footer buttons, and the Template and Printer rows 8 px apart. OrderNoteSheet (wide): content 16 px in, the footer row under a full-width rule, Close and Print 44 px.
- 37bc2cb: ContextMenu and DropdownMenu sub menus open on mouse hover on web after v2's 100 ms delay, close when another item is hovered, and a mouse press no longer closes them.
- 2bdb0cf: Under a coarse pointer, a Switch now gives the finger v2's 44 px target both ways (52 px at Spacious) while the drawn track keeps its size.
- 7a508ec: An open-sale tab caps its customer name at 208 px with an ellipsis, as WCPOS v2, so a long billing name no longer widens its tab. The cashier sheet's "Hand the till to" rows take v2's menu-row spacing (avatar in line with the Another account plus, regular-weight name). A variant product's range price draws its "from" words as a small, regular, muted label beside the price.
- 1c57a83: Tests: pin that an order line at quantity 2 whose original unit price equals its unit price draws no struck price (ORDER-UNIT-PRICE-QTY2-TEST).
- Updated dependencies [50ce50b]
  - @tallyui/pos@6.48.0
  - @tallyui/core@6.48.0
  - @tallyui/primitives@6.48.0
  - @tallyui/theme@6.48.0

## 6.47.0

### Minor Changes

- 5202412: RefundForm and RefundModal can take the store's refund quote (#2736). `onSelectionChange` reports the cashier's selection with a `selectionKey` from the new `refundSelectionKey` in `@tallyui/pos`. The caller prices it through the store and passes the result back as `quote`. A matching ready quote supplies the shown and submitted total, the line figures and the tax by rate. A loading, stale, refused or failed quote shows the local figure marked Estimate, and Confirm stays off. A failed quote offers Retry through `onRetry`. A ready quote whose lines are all stock-only confirms at 0. Without these props both components behave as before. `@tallyui/pos` gains the `RefundSelection`, `RefundQuote` and `RefundQuoteLine` types and `refundSelectionKey`.

### Patch Changes

- 94b0ae5: The catalogue's search row, filter pills, breadcrumb, product grid and category grid share one 12 px gutter, as v2 does, and the auto column count allows for the grid's wider padding. The search field text, filter pill labels and pill picker rows are 14 px (`text-base`), as v2's.
- 497e435: Tests pin that ChargeForm's Name (per kind), Amount, SKU and Shipping Method fields pass their visible label as the native accessibility label that VoiceOver reads (CHARGE-FORM-NATIVE-LABELS).
- b4f9d29: With `layout="dialog"`, `DiscountForm` no longer names itself as a group on either the Quick discount or the Coupon tab, so the host dialog's title is its only name, as `ChargeForm`'s dialog body already does. The inline layout keeps its group named by `title` (default "Discount"). Both layouts' root now carries `testID="discount-form"`.
- 0e36ff6: Display › Fonts rows show v2's Aa, tabular 12.50 and display-face Total specimens in each set's faces and their trailing samples select the option, and the barcode sound theme rows put each description inline beside its label on one 44 px line, as v2.
- c35a6ee: Tests only: the Add Fee e2e waits for the left sheet to finish sliding in before measuring it, and a ChargeForm unit test
  pins that only the dialog layout stretches the name field and the Amount border with flex-1.
- 9b4ba1d: Printing settings: Add Printer's wrapper drops its inert z-10 now that Having trouble? has no touch band. Display settings: a test pins that the Match theme font row follows the app's active type set; FontSamples loses its unused id prop.
- b5cc247: BarcodeScanningSettings' "Troubleshooting guide", TaxCalculationSettings' "Set in WooCommerce" links and RegisterPicker's "Register guide" draw at their text height under a fine pointer, as WCPOS v2's docs links, and RegisterPicker's "Try again" takes Button sm's 36 px, so the unreachable gate's row is v2's height. Under a coarse pointer each keeps its 44 px touch target. The tax links gain the testIDs `settings-tax-locked-<id>-link`.
- 742d431: Printing settings: the Add printer button and the Receipt templates section title read in sentence case, as WCPOS v2 and the Report templates title already do.
- 83d0a08: PrintingSettings: under a fine pointer "Open the printer guide" and "Having trouble?" draw at their text height, as v2's docs links, so they sit close to Add Printer as in WCPOS v2. Under a coarse pointer the guide link keeps a 44 px touch band and "Having trouble?" is 44 px tall, as before, because Add Printer sits too close above it for a band.
- 8129bd0: With an unrounded basis, `priceRefund` and `RefundForm` now cap each line at its remaining paid amount when every earlier refund line includes `totalMinor` (#2705). Any excess is split by weight across the selected lines, preserving the order refund total. If any earlier amount is missing, the split stays unchanged.
- 547dd9e: `RegisterCount` keeps its count list at least 128 px tall on a host shorter than its header and footer: the whole count (header, list, footer) then scrolls as one so Close stays reachable, while a tall host keeps the header and footer pinned around the list as before.
- c3522c9: BarcodeScanningSettings: the Scanner section's no-setup line, registered hint, setup guide link and Direct connection row sit in v2's 8 px stack instead of their own padding. Under a coarse pointer the setup guide link keeps its 44 px tap target.
- 8ff5341: The Add Fee, Add Shipping and Custom item sheets' Name, SKU and Amount boxes are 44 px tall, level with the unit buttons. The register side sheet's content sits 16 px in, its footer rule runs the full sheet width and its close button is a 44 px target in the corner. The cashier sheet's Another account row uses an 18 px muted plus and regular text, as in WCPOS v2.
- 0f75bba: Poster product and variant tiles draw their name and price at 14 px, as WCPOS v2's tiles do. Tinted category tiles drop their grey edge. The variant drill's parent tile draws its back badge the same way the category tiles do: a white disc with a border and a chevron.
- Updated dependencies [94b0ae5]
- Updated dependencies [8129bd0]
- Updated dependencies [5202412]
  - @tallyui/pos@6.47.0
  - @tallyui/core@6.47.0
  - @tallyui/primitives@6.47.0
  - @tallyui/theme@6.47.0

## 6.46.0

### Minor Changes

- 75d40b9: ChargeForm takes `layout="dialog"`: v2's Add Fee sheet body, with a 128 px key column beside each field and a bordered footer with Cancel then Add to Cart.
- eed7d65: The package now exports `MinTargetBandProps`, the props type of `MinTargetBand`, like the other components' props types.
- 0344d66: `PrintingSettings` takes `variant="flat"`: no card around each section, a rule above every section after Printers, and printer rows, template rows, the empty state, Add Printer and "Having trouble?" start at the section title's left edge, as WCPOS v2's Settings › Printing draws inside its page card. The default `card` is unchanged.

### Patch Changes

- 968de52: The light accent token is WCPOS v2's pale blue hover and press wash (#eaf4ff). Inactive filter chips, movement-reason
  chips, open-register amount chips, the focused cart note row and pressed Toggle / non-attached ToggleGroup items rest
  on muted instead, so they look as before.
- 9269dc6: The barcode Sound theme options (Classic, Checkout, Soft) and the Display settings' Fonts and Icons options draw their labels in muted ink, as v2's radio option labels do.
- 05035b5: Test: the cart's lineEditor popover keypad test gets a 20 s timeout, like the other multi-form cart tests, after it ran past 5 s on loaded CI runners (CI flake #1691).
- 5264572: The cart's Price, Regular Price and Subtotal columns now grow to fit the amount instead of cutting it off: a €1,299.00 or €123,456.00 unit price shows in full, even in a 300 px cart. Price keeps its 64 px minimum. The item name takes the space that is left.
- e5351e0: `ChargeForm`'s name field is labelled as in WCPOS v2 for the kind being entered, "Fee Name", "Shipping Method Title" or "Name" (new catalogue keys `pos_cart.fee_name` and `pos_cart.shipping_method_title`), and its placeholder shows the default a blank name takes (Fee, Shipping or Product). With `layout="dialog"` the form no longer names itself as a group, so the host dialog's title is its only name.
- 55047e0: Flat Display settings' Fonts and Icons option rows take v2's 8 px vertical padding, so the Icons rows pitch 36 px as in v2.
- 3d178ef: MinTargetBand: its docs page and JSDoc state the clear-space condition. On the web a later sibling inside the band's reach paints over it and takes those touches; keep the clear space or lift the host's outermost wrapper with `z-10`.
- e8efe0b: The Products screen's Categories cell stays on one line and ends in an ellipsis when the names do not fit, as in WCPOS v2, instead of wrapping and making the row taller.
- e73e65a: The POS product table's categories line under the name, its Categories column and the default ProductTable's Category column stay on one line with an ellipsis, as WCPOS v2, so a long category list no longer makes a row taller.
- 7ab7451: priceRefund's unrounded basis takes an optional paidMinor, the order's line money (#2722). When what was paid is below the lines' exact unrounded gross, the difference is deducted before flooring, so each refund is what was paid less the exact value of the units kept, as the store's server prices it. Orders paid at or above their exact gross price as before.
- 1e3a063: RegisterPicker centres its unreachable gate card and its no-registers empty state vertically in the register column, as WCPOS v2 does; the register rows stay top-aligned.
- 4bf1353: RegisterPicker's scroll area grows with `flex-grow` instead of `flex-1`, so its list keeps its content height when a host renders the picker without a height of its own, as the docs example does. The unreachable gate card still centres in a bounded picker, and a new e2e case at 640x360 pins that its top is never clipped and its "Register guide" link scrolls into reach.
- Updated dependencies [968de52]
- Updated dependencies [7ab7451]
  - @tallyui/theme@6.46.0
  - @tallyui/core@6.46.0
  - @tallyui/pos@6.46.0
  - @tallyui/primitives@6.46.0

## 6.45.1

### Patch Changes

- e919705: The Barcode Scanning settings row keys are drawn in muted ink, as v2's.
- 3cdfd51: ContextMenu on web now has the same keyboard model as DropdownMenu: opening focuses the menu, ArrowDown, ArrowUp, Home and End walk its items, closing returns focus to where it was, and the browser's own context menu stays shut over it. In a context sub menu, ArrowRight on the trigger opens it into its first item, and ArrowLeft or Escape closes it with focus back on its trigger.
- 03e9450: CustomerDropdown's chip draws v2's 20 px avatar (initials and the Guest glyph), and its search panel opens centred under the chip; CustomerPicker's chosen chip uses the same 20 px avatar; Avatar initials are semibold at every size, as v2.
- 97757e6: Flat settings sections (Barcode Scanning, Theme) sit 8 px higher under the page header, and barcode settings fields 8 px closer to their section title, as WCPOS v2 draws them.
- ceed594: A customer's sale is named by its billing person, as v2: the open-sale tab and parked row read the billing name before the customer's name, and the checkout title reads the billing name, then shipping name, before the customer's name.
- 7af6de0: The package now exports `MinTargetBand` so an app's own control, such as a Catalogue `searchAccessory` icon button, can give a coarse pointer v2's 44 px target.
- 28d7f29: Test: the blank cart's + cell has no resting fill, only v2's hover and press fill.
- 2777cdd: Tests: the inline price form's quick discount keys are pinned to their unflushed row (hairlines top and bottom, rounded 44 px keys), so only the compact line popover draws them flush.
- 203349d: Tests pin the RecordTabs close slot to the control token at Spacious (52 px), and in the browser keep its touch band inside the header with the close level with the title.
- ece5864: priceRefund no longer refunds more than was paid on lines worth under one minor unit per unit when the unrounded basis has no refundedMinor (#2686): without refundedMinor no refund gets the one-minor-unit minimum.
- f6fd96b: SettingsGroup's title is a level-2 heading (role heading, aria-level 2) on both variants, as v2's section heading is.
- e4919de: Escape inside an open dropdown sub menu now returns focus to the sub menu's trigger, so a second Escape closes the menu and focus goes back to the menu's own trigger.
- 63d71c4: `DisplaySettings` flat variant: the theme cards sit 36 px under the status line, and the Theme and Scale sections end 16 and 20 px above the next rule, as on WCPOS v2's Theme page.
- Updated dependencies [82df773]
- Updated dependencies [ece5864]
- Updated dependencies [d6b322c]
  - @tallyui/pos@6.45.1
  - @tallyui/core@6.45.1
  - @tallyui/primitives@6.45.1
  - @tallyui/theme@6.45.1

## 6.45.0

### Minor Changes

- 0d92bbd: The closure freezes items sold and discounts (TallyUI#2458), and the side closure sheet shows them.
- d75ce93: useSale returns the live drafts its mount scan moved to Unfinished (`demoted`, each with a reason) and `dismissDemoted()`; Cart shows a one-line notice with Open Parked (`onOpenParked`) and Dismiss.
- 232bf1f: RefundForm takes an optional `unroundedBasis` and passes it to `priceRefund` and `refundTaxOf`, whose new optional `unrounded` argument keeps its per-rate rows on the capped line figures. `priceRefund` refuses a basis line whose unrounded gross is more than one minor unit per unit away from the line's paid figure (a wrong currency or a 100x figure), and the form shows a message instead of refunding. Without the basis nothing changes (#2668).
  In own-payment-only mode, RefundForm refuses `unroundedBasis` together with a non-zero `remainderShareMinor` on the refund that empties the order.

### Patch Changes

- 09fb811: Align the Add Discount sheet body with its title and extend the footer rule across the sheet. Quick discount now labels its field in the same 128 px column as Coupon. The disabled coupon Apply button is pale blue in light mode, and the New coupon plus uses a muted color. In every dialog with `showClose`, the close X now sits level with the title.
- 5a600fa: Dates and times that ClosureList, SessionCard, ClosurePanel, CustomersList, Receipt, OrdersList, RegisterPicker, RegisterPanel, ProductStockBadge and CustomerDisplaySettings format by default now follow the I18nProvider language (the store's locale), as v2's do, instead of the device locale. An app's own `formatDate`, `formatCreated` or `formatTime` still replaces the default. A language that Intl rejects, such as `pt_PT_ao90`, now falls back to its base language (`pt`) before English. Day-month labels use plain day numbers as v2 does (Japanese `11 9月`, not `11日 9月`), and a calendar day's accessible name keeps v2's order (`Wednesday 4 November 2026`).
- 72b270c: `BarcodeScanningSettings`: the Scanning, Sound, Scanner and Barcode Scanning Test sections are drawn flat, with a rule above each section after the first, as in WCPOS v2. "No setup needed for most scanners." is now medium weight in the foreground colour.
- 155d699: BarcodeScanningSettings: on a phone the Direct connection row stacks its label over the trigger, so the label no longer breaks mid-word; the trigger has a 44 px hit area. The Sound sub-rows are indented as in v2, and Volume's slider sits in the field column.
- ecdbf99: Barcode settings rows sit 52 px apart, and flat settings section titles (Barcode Scanning, Theme) are 14 px, as WCPOS v2 draws them.
- 079b7d2: BarcodeScanningSettings: on a wide window the Scanning rows put the label in a fixed column in regular weight with a 320px field beside it, as WCPOS v2. SettingsRow takes `labelColumnClassName`.
- 26e7a3a: BarcodeScanningSettings: on a wide window the Sound switches and the Direct connection row use the Scanning rows' fixed label column, as WCPOS v2: each switch starts in the field column, and Direct connection shows "None" there while no scanner is saved, with its trigger as a link at the end of the row. SettingsRow takes `actionClassName`.
- 3f842b1: The wide sale screen's cart column is white beside the grey products column, and every cart, fee and shipping line is a white row with a 1px rule under it, as in WCPOS v2. On the phone the grey stays below the lines, as v2 does.
- ea130ba: `Cart`: the empty cart's default icon is drawn at 32 × 32 instead of 48 × 48, as WCPOS v2's empty cart draws its cart glyph. Its muted colour is unchanged, and an `emptyIcon` you pass still replaces it.
- c4f4789: The empty `Cart` draws its line as WCPOS v2's EmptyState title: foreground colour, medium weight, centred, with v2's `gap-2 p-6` spacing. The cart icon stays muted.
- 7eb2da3: The cart's column-head row (`CartColumnHeads`) is 44 px tall (`h-11`), as WCPOS v2 and the orders, customers and products tables, instead of 36 px.
- fefa557: The cart line's price trigger stays inside its Price cell as WCPOS v2's: it fills the cell with a 4 px bleed and a long price ellipsizes on one line instead of spilling into the item name. The plain-text quantity is capped at 44 px only outside the picker, and the compact quantity panel draws its cells' focus ring inset so an edge cell's ring is not clipped.
- c4d826d: A cart line's quantity stays inside its 48 px cell, however many digits it has: the quantity trigger caps its box at 44 px and clips its number to one line, as v2 does, and so does the plain quantity on a line without one. The quantity itself is unchanged.
- 04e05db: `CashierSheet`'s header is WCPOS v2's: a small avatar on a primary disc beside the name and the ✕ shown by default (`showHeaderClose={false}` hides it). "Hand the till to" is an uppercase caption and "Your sales today" a muted label, as v2. `Avatar` gains `size="xs"` (20 px).
- be90c81: `CashierSheet`'s body scrolls between the header and the foot, so the Store and Register rows stay reachable on a short window.
- 497ded6: `CashierSheet`: content sits 16 px in, the header close button sits in the sheet's corner, and the rules above the foot links and above the actions run the full sheet width, as in WCPOS v2. Sign out and Close are 44 px tall, the Sign out label is in the neutral ink inside its red border, and the Store and Register labels sit flush left. The shared right-sheet padding is unchanged.
- 9bb26c8: `CashierSheet` is drawn on the card surface as WCPOS v2's user sheet, its header ✕ is a 44 px control, and the "Hand the till to" rows show 36 px initials on the primary disc, as does the drawer's opener. The header and hand-to avatars are hidden from screen readers, since the name follows them.
- b520c09: Catalogue draws its header and footer on the page background, right-aligns the category tally when it stands alone, and uses bold product names on poster tiles. The new `ProductFilterBar` `level` prop lets Catalogue dim and disable every filter pill except In Stock while browsing a product’s variations.
- 4498c03: The Catalogue measures its width before the first paint on web, so a remount no longer draws the grid in 2 columns for a frame (#2459).
- 553a69f: Catalogue: in the category tiles browse, a host's `items` now follow an open category level (only that category's supplied items are drawn and counted), and the footer's "Showing N of M" counts M against the supplied list when `items` is set, so N never exceeds M. With no `items`, or in chips mode, nothing changes.
- bcd6ba1: Catalogue tests pin the category level tally to the sellable supplied items, and the results to a switch from the tiles browse to chips.
- 97f2619: CategoryTile: on a tile without a photo, the corner mark is a plain glyph in the tile's ink (white on All products, dark on a tint), as v2 draws it; over a photo it keeps its small card circle.
- 7ec6cb2: CategoryTile: a tinted tile without a photo (or whose photo fails) shows only its tint, corner mark, name and count, with no big initial, as v2 draws its category tiles; the primary-wash tile without a `tintKey` keeps its initial.
- e9c863f: Show expected but uncounted tenders on the closure sheet and a Session summary on the side sheet.
- 5d65762: ComboboxInput, Input.Field and Textarea placeholders use the muted tone on web, as SearchInput does.
- 8ca6892: ComboboxInput has a test proving a caller's placeholder tone wins over its muted default, and Cart's docs list `emptyIcon` and `emptyText`.
- b8d45ae: ConnectivityToast's "Device went offline" and "Website is unreachable" warnings now look like WCPOS v2's: a pale amber card with an amber border, a warning triangle at the left, title and description in the warning ink, and compact padding. "Connection restored" keeps its green wash and takes the same compact padding.
- c740091: `UserPlusIcon` (icon name `addCustomer`, v2's user-plus in every icon set). `CustomersList` takes `syncing`, which turns the sync button's refresh glyph, and `onClearAndSync`, which makes a long press (or a right-click on web) on the sync button open v2's menu of Sync and Clear and Refresh.
- 6fb2503: CustomerDropdown rows and search field as WCPOS v2: 20 px avatars beside the name line, a light-primary hover and focus tint on rows, and a 46 px search field with one 2 px primary focus border (the dropdown's field only; the shared Input is unchanged).
- 2615b90: CustomersList ends its "Showing N of M" caption with v2's sync button when the host passes `onSync`. New `RefreshIcon` and `FiltersIcon` glyphs (icon names `refresh` and `filters`) in all three icon sets.
- b1b19c8: Shift+F10 and the Menu key open the Customers sync menu. On the web, menus take focus, let you move between items with the arrow keys, and return focus on close. The sync button offers a Clear and Refresh screen-reader action, and menu items space icons apart from their labels.
- 37aa3e9: CustomersList: the table's avatar column is v2's weight-1 column with the avatar at its left, and the list card sits 12 px under the search field.
- 69288c9: CustomersList: the "Showing N of M" caption keeps v2's 12 px gutter below it, so it no longer sits on the screen's bottom edge.
- 14d457d: `DialogContent` (centred and side sheets) and `AlertDialogContent` are drawn on the card surface, as WCPOS v2's dialogs, instead of the page background. A `bg-*` className passed by the caller still wins.
- 2399853: On web, disabled New coupon, address Add and Edit, and address pin controls show their reason tooltip on hover and keyboard focus. Dimmed filter pills keep aria-pressed and show the default cursor.
- 717f371: Display settings now show WCPOS v2's line under each section heading: the Theme section is described ("Choose a theme for the app.") and every section names its current value ("Following system theme" or "Current theme: Dark", "Current scale: Auto", "Current fonts: Match theme", "Current icons: Match theme"). `SettingsGroup` takes an optional `status` line, with `statusClassName`, drawn muted under the description.
- fe751e0: DisplaySettings: each font and icon radio takes its name from its visible label (aria-labelledby), as WCPOS v2, so a screen reader reads it once.
- 5ce5191: DisplaySettings: Theme is a row of System, Light and Dark cards with a monitor, sun and moon glyph, and Scale is one joined segmented control, as WCPOS v2's display settings are.
- b37e09f: In a variable product's drill, the filter bar accessory (the app's quick filters) is dimmed and inert as v2 dims its saved quick filters; the drill's parent tile follows `tileLayout` (the tapped poster, stacked when it has options); `footer` may be a function that receives the root's category count and draws the whole line.
- be8cc76: EmptyState draws its glyph at 32 × 32, as WCPOS v2's empty state does, instead of 48 × 48.
- 4a98f8e: EmptyState's glyph-size test now covers the no-results and failed kinds as well as empty.
- 8bfbac8: IconButton's ghost and outline variants wash with the accent on web hover as well as on press, and every IconButton is rounded-lg, as WCPOS v2's default IconButton. The cart's column-head row is pinned at 44 px (h-11), not only its cells.
- ad5de27: CustomerDropdown takes an optional `addresses` prop (the sale's addresses). For a guest sale the chip now shows the person on them, as WCPOS v2's cart chip does: the billing first and last name, or the shipping name when billing has none, with that name's initials on the avatar. A guest with no name but a billing email shows the email beside the Guest glyph. With no name and no email the chip still reads Guest. A selected customer's chip is unchanged.
- ce794c7: The CustomerDropdown chip now names a sale with a selected customer by the person on the sale's addresses, as WCPOS v2's cart chip does: the billing first and last name, else the shipping name, with that name's initials. When neither address carries a name, the chip shows the customer's own name as before. Guest sales and the dropdown's rows are unchanged.
- 248ba3b: A guest sale with a billing name is now named by it, as WCPOS v2 does. Its open-sale tab reads the billing first and last name instead of `Guest · …`, and so does its row in ParkedSales. CheckoutTitle names it by the billing name, then the shipping name, then the billing email, then Guest. `openSales` and `parkedOrderSummaries$` carry the new optional `billingName`, read from the sale's addresses. A sale with a customer still shows the customer's name.
- efd0f33: The icon set generator (`icons:build`) reads its pinned Iconify sources offline, and a test holds the committed Tabler, Hugeicons and Phosphor sets to a fresh build. The Tabler user-plus glyph keeps the generated arc (it draws the same circle).
- 3b9dac3: The keypad's backspace key now draws a thin delete-key icon, as WCPOS v2 does, instead of the font glyph ⌫. This applies to the line price popover, the register count, open and movement keypads, and the tender pane. The new `BackspaceIcon` (generic name `backspace`) is in all three icon sets. Hugeicons has no backspace glyph, so it uses Tabler's, as v2 does. `KeypadKey` gains an optional `icon`, drawn at 18 px in place of the text.
- 9150dbd: Catalogue: in the category tiles browse the footer keeps a tally in every view, as v2 does: "Showing N of M" inside a category level or a search, "N options" inside a variations drill. A `footer` function now receives that tally as its prefix (still `undefined` outside the tiles browse). The All products tile and the All products back tile no longer draw a product count; a category's back tile keeps its count.
- f5f86ca: LinePopover drops its visible title (still the dialog's accessible name) and draws Done as v2's unfilled ✓ keypad cell; the quick-discount keys are v2's plain primary-coloured cells between two hairlines, the lit one still filled.
- d948b29: LinePopover: with `commit="close"` the price popover is v2's compact keypad, a 194 px panel of edge-to-edge 48 px rows (value, quick discounts, keypad, Done). The value is one right-aligned line, and the panel no longer repeats the struck regular price, which the cart cell shows above the trigger.
- e782f4c: The cart line's quantity popover in `commit="close"` mode is drawn at WCPOS v2's compact size: a 146 px panel with no padding (three 48 px cells inside its 1 px border), and the −/+ row, keypad and Done made of edge-to-edge 48 px cells. Keypad gains a `flush` prop for that keypad.
- e6eb264: LinePopover's stepper quantity stays one line inside its cell: it steps down a size past five characters and clips with an ellipsis past the cell, as v2; the value line keeps to the panel width.
- c956be4: `LinePopover`: the quantity stepper row (−, the quantity, +) draws WCPOS v2's flat keypad cells under a hairline, not bordered boxes.
- 0bbd735: LinePopover's quantity with `commit="close"` no longer draws a large value line above the − / quantity / + row: the quantity, or the digits being typed, shows only in that row, and the hairline under it runs the panel's full width, as in WCPOS v2.
- 47718b6: New `LockIcon` glyph (icon name `lock`, v2's map id in all three icon sets), as v2's price-check-only notice.
- 3bdd6c4: Dropdown sub menus follow the WAI-ARIA menu keys on web: ArrowRight on a sub trigger opens its sub menu and focuses the first enabled item, and ArrowLeft inside the sub menu closes it and returns the focus to its trigger.
- a495f1d: Menus: the arrow keys, Home and End walk the open submenu that holds the focus instead of jumping back to the parent menu, and a context-menu event inside an open menu no longer opens the browser's own menu over it. ProductFilterBar's filter chip and term group pill menus open with Shift+F10 or the Menu key on the web and offer screen readers one action per menu item.
- 19408b6: Order details: Print draws v2's printer glyph before its word, and the "+ Custom field" button is named by its visible text (label in name), as v2.
- 5a68cd0: `OrderNoteSheet` lays out as WCPOS v2's Order details: each label sits to the left of its field (the note, Tax exempt with its hint, the exemption reason and certificate, custom fields and Hidden fields), stacked on a phone. On a phone the footer stacks full width with Print above Close and the host's actions last.
- 33dd75a: OrderNoteSheet: a header close ✕ beside the title, as WCPOS v2; the custom-field add button is v2's compact outline "+ Custom field" (accessible name "Custom field", from its visible text), Hidden fields Show/Hide is a link, and the "Custom fields" heading shows only over public fields or an open draft.
- 94c4ecc: Order detail: the store name in the meta line is one size larger (14 px) in the foreground colour, as WCPOS v2; date, time and cashier stay small and muted.
- baf053c: OpenSaleTabs: a test now pins the count cell's chevron to `showingAll` (up while the list is closed, down while it is open), and the docs say how to close the show-all list once the tabs fit again and the cell is gone.
- 3cdb154: OpenSaleTabs takes `onShowAll` and `showingAll`: while its tabs overflow, the strip starts with v2's count cell, the number of open sales and a chevron ruled off from the tabs.
- 0d6c787: OpenSaleTabs is v2's 52 px strip, and its tabs, + cell and count cell fill on hover and press as v2's do; the open tab keeps only its underline at rest (OPEN-TAB-ACTIVE-FILL).
- 64164d6: OpenSaleTabs: a parked tab's total and age are one type step larger, and the new-sale cell draws a thin plus icon, as in WCPOS v2.
- ba0f31d: `OrderDetail` draws the order status alone on its own line under the order number, at the left, as WCPOS v2 (it sat to the right of the number).
- c5dfaf4: OrderDetail now displays items in v2's table with Qty, Item, Price and Total headers. Each line accepts optional `sku`, `unitPrice` and `imageUrl` fields. The Price column appears when a line has a unit price. “Items” and “Totals” headings label the sections, and full-width rules separate them.
- 65032b8: RecordTabs takes an optional `title` and `onClose`, drawn as v2's title row with a ✕ above the tabs, and OrderDetail takes `showOrderNumber={false}` so a titled host does not draw the number twice.
- 5751d0d: OrderTable and CustomersList draw their first frame from the window width, so a cold load at 390 shows no squashed table heads and a 1280 window shows no rows flashing before the table. The RecordTabs and Dialog close buttons give a coarse pointer a 44 px target.
- bfa2a70: The orders table's store order columns show WCPOS v2's Billing Address column by default, with the order's billing address on separate lines in its country's format and a blank cell when the order has none.
- b6db2aa: CalendarIcon (icon name `calendar`, v2's Date range glyph) with its tabler, hugeicons and phosphor drawings, and CreditCardIcon.
- d378eda: Catalogue keys `common.today` and `common.yesterday` ("Today", "Yesterday"), v2's relative day labels; the demo Orders table now reads "Today · 15:10" in its Date Created cell and day headings, as WCPOS v2 does.
- b02c176: OrderTable draws WCPOS v2's two-line order rows when the table is under 768 px wide and the host passes `listRow`; the new `useStoreOrderListRow` hook gives `StoreOrder` hosts v2's row content (number and customer, then status, day and payment, with the total on the right).
- f3fd41e: useStoreOrderColumns draws the customer and cashier cells as outlined rounded pills, as WCPOS v2; a customer pill still filters when `onFilterCustomer` is set.
- 1b7c320: Adds the `order_table.search_orders` and `order_table.search_orders_label` catalogue keys, and a test pins the orders customer and cashier pills to one truncated line.
- c629c9e: The phone sale screen's Products / Cart tab bar is 65 px tall, as in v2 (it was 73 px): each tab pads 4 px above and below instead of 8 px, so the icon no longer sits low.
- eac41ff: Filter-pill pickers draw v2's 44 px rows with 12 px side padding, and a press anywhere on the picker's search field focuses its input. The combobox Input now runs its own open-on-focus handler before a caller's `onFocus` instead of being replaced by it.
- 02b8980: Settings › Printing template rows match WCPOS v2: the type chip is a grey filled chip just left of the printer select, and a hairline runs between the rows of each template section.
- 4162c32: PrintingSettings: the "Having trouble?" link draws the external-link glyph after its words, each template row's printer select is 44 px tall, and a hairline runs between printer rows, as in WCPOS v2.
- 405bd91: Printing settings: the empty state shows a printer icon and, with `onOpenHelp`, an "Open the printer guide" link; Add Printer carries a "+" icon, as in WCPOS v2.
- 81e5762: `ProductPrice` keeps its no-price dash muted when `className` sets a text colour, so the Products screen's Price column and the catalogue poster tile no longer draw "-" in the foreground colour. Adds the `products_screen.search_products` and `products_screen.search_products_label` catalogue keys.
- 85e202c: `ProductTable` centres each cell's content vertically on the row, as WCPOS v2 does, so names, prices, stock and the add button line up with the middle of the thumbnail instead of its top edge. Skeleton rows are centred the same way.
- b7d5cfe: Products screen: the Product cell of `productsScreenColumns` shows, under a variable product's name, one line per option group from the optional `getVariantOptions` trait ("Size: XS, S, M, L, XL"), then the variation count with a chevron after it ("15 variations ›"), as in WCPOS v2. A connector without `getVariantOptions` shows the count line only.
- 86e2949: ProductStockBadge takes `variant="plain"` for a dot and word with no pill; the Products screen columns use it, and draw the price in the foreground colour, as WCPOS v2.
- f752b31: ReceiptSheet draws the preview in v2's inset well with a zoom stepper (new optional `paperWidth`) and lays the Template and Printer rows out with v2's fixed key column.
- 984d287: RecordTabs: under a coarse pointer the title row is as tall as the close's 44 px touch band (v2's 48 px header at Regular), so a tap on the top edge of a tab selects the tab instead of closing the record.
- 3e7a745: RecordTabs takes an `inset` prop (default `true`). The cart's Order details sheet passes `false`, so its Form / JSON tab row runs the full width of the fields, as v2.
- 509925d: Tests pin RegisterPicker's className and RecordTabs' tab-row inset on every host; the components index calls RegisterPicker a list.
- 65d084a: `RecordTabs` draws its tabs as WCPOS v2's record dialog does: text tabs on a bordered row, the selected one underlined in the primary colour, in place of the segmented bar. Other `Tabs` users are unchanged.
- c55e913: Register side sheet: the Cancel, Print X-report and Close register footer buttons are v2's large size (56 px, larger labels). The ledger rows are inset as in v2. Other tenders is one row with its total and a chevron, and it opens to show each tender's line.
- b12caa9: RegisterBar: the status pill now sits right after the store name, as WCPOS v2 draws it, and the cashier avatar uses the primary colour.
- b3e6907: The register side sheet's header mark is WCPOS v2's round 44 px muted disc (`ToneDisc`), not a square tile.
- 7928f64: The register side sheet head and the cashier sheet's drawer door draw WCPOS v2's cash-register glyph (`CashRegisterIcon`) instead of a separate drawing.
- f097faf: RegisterPicker draws as WCPOS v2's flush list: no card and no "Choose a register" title, a muted prompt "Which register is this device at?" above the rows, and an optional muted footnote "Change it later from your avatar · Switch register." under them, shown with the new `switchHint` prop. RegisterColumn forwards it as `pickerSwitchHint`.
- 3df9cbf: RegisterPicker rows now match WCPOS v2: the register name is medium weight, the status line is body size in foreground ink, and a closed register's line gives the last closure's time as well as its date. The register bar's unbound pill reads "Choose register". A new `unreachable` state draws v2's gate card ("Can't reach this store's registers") with an optional "Try again" (`onRetry`) and "Register guide" link (`onOpenGuide`); `RegisterColumn` forwards them as `pickerUnreachable`, `onPickerRetry` and `onOpenRegisterGuide`. An empty register list now shows the same card with the cash-register glyph. `EmptyState` takes optional `children`, drawn as a centred row of extra controls.
- 08cfef2: The side register panel now has a Cancel button and a printer icon on Print X-report. The footer buttons align to the right on a wide window and stack on a phone with Close register first. Paid in, Paid out and No sale show icons above their labels, and “in the drawer” sits above the cash amount, as in WCPOS v2.
- 9dffcc8: `RegisterPanel`'s side sheet draws its lines as WCPOS v2: the session line reads "Session sales" with only the amount in bold and the sales count after it, the separate "N sales this session" line is gone while that line shows (it stays while blind), and Expected in the drawer is a regular-weight row ending in a › chevron, with no rule under it.
- 6118454: Reports: the cashier choice comes before the status choice, as in WCPOS v2. Report period dates, the hero's weekday comparison, the chart's day labels, the Orders date pill and both date calendars now use the app's language in v2's day-then-month order (French reads `Aujourd'hui – mer. 11 nov.`).
- 2d3d927: Reports filters bar as WCPOS v2: the period trigger is borderless with the preset in bold, the range muted and a chevron; Status, Everyone and register are rounded pills with a glyph before the label.
- d39eb37: Reports filter row as WCPOS v2: the cashier choice draws the new `UserStarIcon` (`cashier`) and the status choice the new `ShoppingCartCheckIcon` (`cartDone`), each with its glyph in the Tabler, Hugeicons and Phosphor sets; the period trigger reads a weekday for a single day (`Today · Wed 11 Nov`) and the month name for This Month and Last Month (`This Month · November`).
- ad584d5: The Reports hero gets v2's By hour / Running total chart toggle with optional `chartMode` and `onChartModeChange` props. Its comparison pill reports its expanded state, closes on Escape or a period change, and regains focus after a pick.
- 443a57d: `SalesHero` lays out as WCPOS v2's Reports hero: the gross total with its semibold change beneath it sits on the same row as Orders, Average order and Items (stacked under it on a window under 768 wide), and the comparison is one rounded pill. For a single day the pill opens its two choices; for a longer period it is dimmed. The figures are unchanged.
- 8e7ef8e: The Reports hero takes optional `timezone` and `now` props, and `SalesRoom` forwards its own. On today's hourly chart, the hours after now get no bar in either chart mode, as in v2; the comparison day's bars stay. The comparison list closes on Escape only while focus is in the pill or its list. The chart-mode toggle is a single Tab stop, and the arrow keys, Home and End move between its options.
- 03635d6: Table column resize handles no longer keep their bar showing after a mouse drag: on the web, focus shows the bar only when it comes from the keyboard.
- 99dc087: Table column resize handles draw no bar at rest on the web, as WCPOS v2's headers have no divider; the bar shows on hover, focus or drag.
- 48e7ba1: SaleWarningToast's backorder warning ("Shirt will be backordered") now looks like WCPOS v2's warning toast, the same as ConnectivityToast's offline warning: a pale amber card with an amber border, a warning triangle at the left, the title in the warning ink, and compact padding. It keeps its slot below AddedToCartToast.
- ab34821: While the camera scanner is open, its scan button no longer fills grey: the button stays plain and the scan icon turns the primary colour, as in WCPOS v2.
- 1e20e31: SearchInput shows a clear ✕ inside the field while it holds text (empties the field and keeps focus), and its focus border is now 2px in the primary colour, as WCPOS v2.
- 9b041b3: SearchInput tests now check a read-only search field is readonly, not only that it hides the clear button.
- 30e57dc: The sale catalogue's search field reads "Search products", as WCPOS v2, instead of "Search or scan barcode / SKU". The key `pos_products.search_or_scan` is unchanged and scanning into the field works as before.
- db65347: The closed camera scan button and the icon view toggle now use the same muted grey for their icons as WCPOS v2. The Status, Payment Method, Store and Register filter pills in Orders no longer show a chevron.
- 2511c76: `DisplaySettings` takes `variant="flat"`: no card around each section, a rule between sections and the controls aligned with the section title, as v2's Theme page draws inside its page card. The default `card` is unchanged.
- a57f1da: The short times in SyncStatus, TenderLedger, OrderSyncNotices and RegisterPicker (sync "since" sentences, leg times, Paid in full, a release's recorded time, Open since and the last closure's time) now follow the I18nProvider language, as the default dates do since the previous release, instead of the device locale. An `I18nProvider` with an empty `locale` no longer throws on mount: its fallback language is English.
- 25b54ea: Register side sheet: Other tenders leaves out a method whose net is zero, as WCPOS v2 does.
- 140ece3: `formatStockSyncTime` (the catalogue's stock "as of" time and the parked-sales time) now formats a date and time from another day together with one `Intl.DateTimeFormat`, so the locale supplies its own joiner (Japanese `9月23日 16:05`) instead of a fixed `", "`. English and French output is unchanged. `createEscPosTransport`'s `format` option now also takes `locale`, which sets the default receipt date's language, as it already does for `encodeEscPos`.
- e761855: `StoreIcon` (icon name `store`, v2's store glyph in every icon set: Tabler building-store, Phosphor storefront, Hugeicons store-01). A custom icon set may now name `store`.
- 1ee3d6c: The orders, customers and products tables draw their column-head row 44 px tall (`h-11`), as WCPOS v2, instead of 36 px.
- 0a1bf2c: Filter-pill pickers (Category, Tag, Brand, term groups, Orders customer and cashier) draw their search as WCPOS v2's rounded bordered field, with one 2 px primary border while focused, instead of a strip ruled off the list.
- 44d2eea: ProductFilterBar's Category / Tag / Brand pills (and platform term groups) draw WCPOS v2's checkbox at the left of each menu row, filled and ticked on the picked term.
- 101b4ce: Component tests read classes and props through one shared fiber reader that reads the committed React tree, so a check after a rerender sees the new props. No runtime change.
- 1d617c2: The product edit sheet tests read fibers through the shared reader, and the Orders date filter tests pin the calendar title's language and the English fallback when the app's language tag is one Intl rejects. No runtime change.
- 9678b73: Tests pin the drill's poster variant tiles to the product's photo, and the barcode settings' saved scanner row, registered hint and Sound theme rows to their inset.
- 826e0c6: Catalogue poster tiles, their loading skeleton and CategoryTile take v2's portrait shape, a square picture with a 48 px band under it.
- e399660: CheckoutTitle (and so Cart's checkout title), the ParkedSales row time and the Catalogue variant chooser's "stock as of" time now follow the I18nProvider language instead of the device locale; an explicit CheckoutTitle `locale` still wins. `receiptTemplateData` (and `renderReceiptHtml`, `encodeEscPos`) take a `locale` option (`en_US` or `en-US`) for the default receipt date; an invalid one falls back to the device default, and a `formatDate` you pass still wins. `renderStoreReceiptTemplate` passes `context.store.locale` on the tallyui data model.
- b9dc3d0: Tests now pin the Toast root's full opacity, the cashier sheet header ✕'s resting fill, the drawer opener avatar's readability and the hand-to row's accessible name.
- 74652f6: Toast titles, descriptions and the close ✕ now take the toast's own ink, so they are readable in dark mode (they were black). Warning toasts draw their ✕ in the warning ink, as WCPOS v2 does. `ToastClose` takes an optional `iconClassName` for its glyph.
- 420aac8: Toast descriptions are painted at their variant's full ink; the destructive description was under AA 4.5:1 at opacity-90.
- f3a308e: Catalogue drill: each variant tile shows the product's photo on top, and a variable product drilled from a category level reads "Categories › category › product" in its breadcrumb, as WCPOS v2.
- 13dab3b: With `tileLayout="poster"`, the catalogue drill's variant tiles are posters (a square picture and a 48 px band, the option chips over the foot), and poster words sit on WCPOS v2's card-colour fade instead of a flat panel.
- Updated dependencies [0d92bbd]
- Updated dependencies [d75ce93]
- Updated dependencies [248ba3b]
- Updated dependencies [eac41ff]
- Updated dependencies [232bf1f]
- Updated dependencies [b8f34ce]
- Updated dependencies [aff09c2]
- Updated dependencies [03fe48c]
- Updated dependencies [140ece3]
- Updated dependencies [c5be366]
- Updated dependencies [e399660]
  - @tallyui/pos@6.45.0
  - @tallyui/primitives@6.45.0
  - @tallyui/core@6.45.0
  - @tallyui/theme@6.45.0

## 6.44.0

### Minor Changes

- d14c50e: After a restart, the payment screen offers Check payment or Release according to what the store confirmed.
  The new `restartAmountChange(id)` getter lets the cart and payment screen show the till and store amounts together.

### Patch Changes

- Updated dependencies [b64fecb]
- Updated dependencies [1841df3]
- Updated dependencies [d14c50e]
- Updated dependencies [328a42c]
- Updated dependencies [16798e5]
  - @tallyui/pos@6.44.0
  - @tallyui/core@6.44.0
  - @tallyui/primitives@6.44.0
  - @tallyui/theme@6.44.0

## 6.43.0

### Minor Changes

- c595a8b: A sale holding a server card payment now survives a till restart (#1357, U3 c). A same-session live draft whose server card legs are whole, with no partial, is resumed like a till-only draft. A partial server leg or a device leg still demotes the draft to an unfinished parked sale.

  - **A restored captured leg with a payment intent** stays captured and counted, and is listed in `sale.restartLegs.recheck`. `complete()` refuses with `RESTART_PAYMENT_UNCHECKED` until a `settleTerminalLeg` re-read settles it: an authorized or captured answer clears the mark, and a declined or cancelled one voids the leg. If that session's Z was already closed with the leg counted, a `restart-leg-reversed-after-close` register fact is written first. A failed write refuses with `RESTART_REVERSAL_NOT_RECORDED`.
  - **A restored pending leg with no payment intent** counts nothing and is listed in `sale.restartLegs.unknown`. `voidRefusal` gives `'restart_unchecked'` for it. Its exit is `sale.releaseUncheckedLeg(paymentId, { noChargeFound: true })`, which writes a `restart-leg-released` fact before voiding. A failed write refuses with `RESTART_RELEASE_NOT_RECORDED`.
  - **The marks** travel with a parked sale.

  `useSale` writes the live draft ahead of the first card collect, and again when the driver reports a payment intent: The driver's `CollectInput` gains `onIntent`, and the sale port that `collectTerminalLeg` takes gains `beforeCollect`, awaited with a time cap. A failed write never blocks the payment.

  `Cart` shows a notice that can't be dismissed and lists each restored card payment. `TenderLedger` offers Check payment on a leg to re-read. On an unchecked leg it offers Release payment, behind a confirm that shows the leg's amount and recorded time, with a tick box the cashier must set before Release is enabled.

### Patch Changes

- Updated dependencies [c595a8b]
  - @tallyui/pos@6.43.0
  - @tallyui/core@6.43.0
  - @tallyui/primitives@6.43.0
  - @tallyui/theme@6.43.0

## 6.42.0

### Minor Changes

- caa7dbe: A sale that holds a payment survives a till restart (#1357, U3 b). While the live sale holds a payment leg and a session is in force, `useSale` keeps it in `drafts` as a live draft under its own id. A live draft is never listed as parked. Parking the sale turns it into an ordinary parked draft. Once the sale completes, its stored order counts in the draft's place, and starting the next sale removes the draft. The `autosave: false` option turns this off. A failed write never stops the sale; it logs a `sale-autosave-failed` fact.

  When `useSale` starts with `drafts`, `orders` and an open session:

  - A live draft whose order is already stored is deleted.
  - The newest live draft from the same session and register, holding only till legs, is resumed into an empty cart. `sale.restored` is then set until `dismissRestored()` is called or the sale changes.
  - Any other live draft becomes an ordinary parked sale marked `unfinished`. This covers a draft from an earlier session, from another register, or holding a card terminal leg; restoring a terminal leg waits for the server re-read.

  Each outcome logs a `sale-restored` fact.

  `registerView()` gives no `saleId` on the receipt. `ParkedOrderSummary` gains `unfinished?: { sessionId, at }`.

  `Cart` shows a "Sale brought back" notice with Dismiss while `sale.restored` is set. `ParkedSales` labels a row that carries `unfinished`.

### Patch Changes

- Updated dependencies [caa7dbe]
  - @tallyui/pos@6.42.0
  - @tallyui/core@6.42.0
  - @tallyui/primitives@6.42.0
  - @tallyui/theme@6.42.0

## 6.41.0

### Patch Changes

- d858ec2: Correction rows on the closure panel show their signed amounts, a reversed late refund is labelled as such, and a card-only settlement names the tender.
  Each row shows only the amounts its correction type moves, so a cash amount is never listed twice.
- b5258b2: The closures CSV now matches the closure panel: when a non-cash tender has no count, its Counted and Variance cells are empty instead of showing 0.00 and a shortage.
- 224e1f4: A discarded parked sale named on the Z of the session that discarded it, whose money was all counted on another session's Z, now prints no amount on this Z (closure document and closure sheet) instead of 0.00. Its name and approver still show.
- 4c077b1: Discarding a parked sale that holds a taken payment, or whose saved data can't be read, now needs an approval and leaves a record. Plain `discard` and `deleteParkedOrder` refuse such a draft with `PARKED_DISCARD_NEEDS_APPROVAL`. `useParkedSales().discardWithApproval(id, { sessionId, approvedBy, approvedByName?, reason? })` marks it discarded in place instead of deleting it, so its payments stay on the session's expected figures and its Z. A discarded draft no longer lists, resumes or reopens (`PARKED_SALE_DISCARDED`, reopen refusal `discarded_draft`). A draft with no money discards as before (ADR-103).
- Updated dependencies [a50f246]
- Updated dependencies [224e1f4]
- Updated dependencies [4c077b1]
  - @tallyui/pos@6.41.0
  - @tallyui/core@6.41.0
  - @tallyui/primitives@6.41.0
  - @tallyui/theme@6.41.0

## 6.40.0

### Patch Changes

- ca033f4: A store's `stripe_refused` with no payment intent now declines the card payment as not started instead of leaving it unknown.

  Host contract: your server terminal client must throw on a transport failure or a timeout, and must never turn one into a refusal code such as `stripe_refused` or `reader_offline`. The till declines a refusal with no payment intent as "no card held", and it only trusts that because a thrown call keeps the payment unknown. A payment leg whose call ever threw is never collected again under the same leg id, in the same app run or after a park and resume (#2476).

- 79d34ce: The closure panel now shows an uncounted tender as "Not counted" with its expected amount, instead of a zero count and a shortfall.
- Updated dependencies [44c5451]
- Updated dependencies [bb38bfe]
- Updated dependencies [ee18eac]
- Updated dependencies [ca033f4]
  - @tallyui/pos@6.40.0
  - @tallyui/core@6.40.0
  - @tallyui/primitives@6.40.0
  - @tallyui/theme@6.40.0

## 6.39.0

### Patch Changes

- 62bf57e: An admin-rejected sale no longer offers cancel, pay the rest or reverse on the store, no longer shows the 'left on the store' line, and can be marked handled (#2447). `adminRejected` is exported from `@tallyui/pos`.
- 47e742b: In tiles mode, a `query` that arrives in the same update as a category change (a saved filter that sets both) keeps the category open; a query on its own still leaves it.
- Updated dependencies [62bf57e]
- Updated dependencies [650261a]
  - @tallyui/pos@6.39.0
  - @tallyui/core@6.39.0
  - @tallyui/primitives@6.39.0
  - @tallyui/theme@6.39.0

## 6.38.0

### Patch Changes

- @tallyui/core@6.38.0
- @tallyui/pos@6.38.0
- @tallyui/primitives@6.38.0
- @tallyui/theme@6.38.0

## 6.37.0

### Minor Changes

- 6410e59: `CartLineStripGroup` is exported, so a cart built from `CartLineStrip` rows shows one strip at a time and can close it on scroll, as the Cart does.
- 62e9c3e: `saleErrorText(t, error)` is exported, so an app that shows a sale's error itself shows the same translated text TallyUI's components show.

### Patch Changes

- @tallyui/core@6.37.0
- @tallyui/pos@6.37.0
- @tallyui/primitives@6.37.0
- @tallyui/theme@6.37.0

## 6.36.0

### Minor Changes

- 3570445: `PaymentMethodDescriptor.unavailable?: { message }` marks a method the store offers but cannot use right now. TenderPane lists it under "not available right now" with the connector's message, never opens on it and offers no Take or Send on it.

### Patch Changes

- Updated dependencies [3570445]
  - @tallyui/core@6.36.0
  - @tallyui/pos@6.36.0
  - @tallyui/primitives@6.36.0
  - @tallyui/theme@6.36.0

## 6.35.0

### Patch Changes

- ef6d00d: RegisterPanel's inline movement step now closes on Escape without closing the panel, keeps taps under the native keyboard, and on web moves focus into the step and back to its trigger.
- eb4d914: A cart line's strip opened before its first layout now slides fully into view once its buttons are measured.
- Updated dependencies [d0d467c]
- Updated dependencies [b00411d]
  - @tallyui/pos@6.35.0
  - @tallyui/core@6.35.0
  - @tallyui/primitives@6.35.0
  - @tallyui/theme@6.35.0

## 6.34.1

### Patch Changes

- @tallyui/core@6.34.1
- @tallyui/pos@6.34.1
- @tallyui/primitives@6.34.1
- @tallyui/theme@6.34.1

## 6.34.0

### Patch Changes

- 3f0afec: The till sends order.create 16 for a sale with a part quantity, as stored and never rounded, and stores it in pos_orders schema 32 (identity migration).
  finalize refuses a part-quantity sale unless the store declares `decimalQuantity` and order.create 16, and refuses it with any coupon.
  Whole-number sales send the same bytes as before.
  Core exports `isWireQuantity`, and a NaN quantity is reported as not a finite number.
- Updated dependencies [0e8da41]
- Updated dependencies [3f0afec]
  - @tallyui/core@6.34.0
  - @tallyui/pos@6.34.0
  - @tallyui/primitives@6.34.0
  - @tallyui/theme@6.34.0

## 6.33.0

### Minor Changes

- 3ddbfbc: Thermal receipts can print Greek (`cp737`) and Cyrillic (`cp866`). The Printer form offers both under Receipt Language. Greek uses ESC/POS table 14, as Epson- and Sunmi-compatible printers number it.

### Patch Changes

- f33bad8: An open cart line strip stays open when the Cart's lines get shorter while scrolled to the bottom, or shrink until they fit. A scroll the person makes still closes it, as in WCPOS v2.
- f0f423b: Add the optional `cashierCheckId` to order.create 15 and order.refund 3. Stores can report `cashier_check_refused` without refusing the command or flagging it for cashier attention.
- 5877b31: A sale the till holds back because the store keeps money to fewer decimal places (store_precision) now says it wasn't sent, instead of saying the online store refused it.
- 02475e9: An open cart line strip shows Close only with a mouse, as in WCPOS v2. On a touch screen, a press outside, a scroll or a swipe back closes it.
- Updated dependencies [f0f423b]
- Updated dependencies [8e95777]
- Updated dependencies [3ddbfbc]
- Updated dependencies [31888e4]
- Updated dependencies [e4267f8]
  - @tallyui/core@6.33.0
  - @tallyui/pos@6.33.0
  - @tallyui/primitives@6.33.0
  - @tallyui/theme@6.33.0

## 6.32.0

### Minor Changes

- 3d35caf: Scrolling the Cart's lines now closes an open line strip, as in WCPOS v2. `CartPanel` gains an optional `onLinesScroll` prop, called when its lines region scrolls vertically.
- c8f2b0f: On web, a press anywhere outside an open cart line strip's row now closes the strip, as in WCPOS v2.
- 4bdaf79: An open cart line strip now slides in over the line's price and total, so the quantity and name stay in view, as in WCPOS v2; before, the whole row slid left. Remove now sweeps the red strip across the row before the line goes.
- 15b2acf: The customer display names the tender: one quiet line under the payment amount with the connector's own label (the payment method descriptor's title, matched by the leg's `methodId`, else its method), one line per leg with its amount on a completed split payment, and nothing for a leg with no label. **The default label changed.** A host that passes no `methodTitle` to `createSaleDisplayPublisher` used to send the raw method id (for example `external`); it now sends the descriptor title from `receipt.paymentMethods` (default: the core Cash and Card terminal methods), or an empty label, which the display does not show, when none matches. Pass `methodTitle` to keep your own labels. `DisplayPayment` gains an optional `legs` list.

### Patch Changes

- d5e49ed: On web, a press on an open cart line's own name, quantity or other cells (not the Total) now closes its strip, as in WCPOS v2; a drag that starts there still drags the strip.
- Updated dependencies [15b2acf]
- Updated dependencies [47d1824]
  - @tallyui/pos@6.32.0
  - @tallyui/core@6.32.0
  - @tallyui/primitives@6.32.0
  - @tallyui/theme@6.32.0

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
  - @tallyui/pos@6.31.0
  - @tallyui/primitives@6.31.0
  - @tallyui/theme@6.31.0

## 6.30.0

### Minor Changes

- d184bc1: `ProductTableColumn` takes an optional fixed `width` in px, as `OrderTableColumn` does. A fixed column ignores `flex`, never resizes and has no handle. With `resizableColumns`, the last column without a `width` gives up the room, so a table ending in a narrow actions column can now widen its other columns, and the actions column keeps its width (#2369).

### Patch Changes

- 8589646: A closure sends the cashier's count note to the store when the store's register contract is 5 (`contracts.register` includes 5), as closure.submit version 5 with `countNote`. The till sends the note as it keeps it, minus NUL, other control characters and broken characters, with line breaks kept, trimmed and cut to 1000 characters; a blank note is left out. Below 5 the till sends the same bytes as 6.29.0. The WooCommerce connector posts the note as WCPOS v2's `breakdowns.variance_note` and advertises register contract 5 when register sessions are on, so the store's closure, Z report and CSV now show the note. The count screen's Note field takes at most 1000 characters. Core exports `countNoteOf` and `COUNT_NOTE_MAX_CODE_POINTS`.
- Updated dependencies [8589646]
- Updated dependencies [439cbca]
  - @tallyui/core@6.30.0
  - @tallyui/pos@6.30.0
  - @tallyui/primitives@6.30.0
  - @tallyui/theme@6.30.0

## 6.29.0

### Minor Changes

- 652c54a: Cart and ChargeForm now cap SKUs and names at the order.create bounds by default, so a host that passes no caps can no longer let a cashier type a value the store will refuse or cut. A custom line's SKU is capped at 64 characters, a catalogue line's at 100, and any new or changed name at 255 (a longer name kept by the store still saves unchanged). A `skuMaxLength` the host passes still wins. Core exports the two new bounds as `ORDER_CUSTOM_LINE_SKU_MAX` and `ORDER_NAME_MAX`, next to `ORDER_LINE_SKU_MAX`.

### Patch Changes

- 6c1cf4f: Catalogue speaks its empty message to screen readers (a polite live region, `catalogue-status`), and Clear search and Clear filters return focus to the search box on the web.
- 296e587: Catalogue's hidden empty-state status stays silent while the category tiles or an open variation drill are on screen, so a screen reader no longer hears "No products" over a screen that shows tiles.
- 9aeb1ca: Catalogue counts only the products it can show. A search, category or filter that matches only unsellable products (for example Medusa drafts) now shows and announces its empty state. The matching count, `onResultsChange`, the product tally, and the category tiles and chips leave unsellable products out. Code scans and the variation drill are unchanged.
- 657e171: The Reports period menu (`DateRangeMenu`) and the Orders date pill now fit on short phones.

  - **Height:** at every width, each popover is capped at 92% of the window height. The presets and calendar scroll, and Done stays pinned.
  - **Presets below 768px:** one horizontally scrolling row of chips above the calendar, replacing the stacked list. The Reports menu drops its "Date Range" heading there.
  - **From 768px up:** the presets stay in a column beside the calendar.

- f940209: `Input.Field` can shrink below its intrinsic width (`min-w-0`), so a large-font amount field (OpenRegisterCard, RegisterCount, MovementSheet's keypad entry, customer display pairing) no longer widens a narrow page.
- 523b527: `ProductEditSheet`'s `taxClasses` doc now names Medusa's `override:<taxRateId>` keys and `medusaTaxClassLabels(settings)`, and no longer says it is always the same list `Cart` takes.
- 57c6891: ProductEditSheet no longer crashes when the connector cannot resolve a product's tax class. The Medusa connector throws when its tax-override index is incomplete, and the Tax row now shows Unknown instead. Adding the product to a cart still fails loudly, so a wrong rate is never charged.
- 4865d35: ProductTable and OrderTable resize handles share the `common.resize_column` label key; `pos_products.resize_column` is gone. The English text is unchanged. Hosts that translated `pos_products.resize_column` through I18nProvider `resources` move that translation to `common.resize_column`.
- 9d1435f: A product the channel does not sell, or a variant with no price in the sale currency, is now refused at the cart with one notice, "Not for sale at this till" (`NOT_FOR_SALE`, a `CartError` from `addEntryToCart`). This holds whether the product was scanned, tapped or found by search. It replaces the "No EUR price for …" message. It also comes before the stock refusal, so an out-of-stock draft gets this notice too. Lines already in the cart are left as they are.

  Catalogue's code lookup now hands a recognised code of an unsellable product to `onSelect`, so the cashier gets that notice instead of a "not found" miss. It goes there directly, without opening the options picker first. A sellable product sharing the code still wins, and `onCodeMiss` now fires only for a code that matches no product at all.

- 81fa9aa: `Catalogue`: a code lookup (Enter in the search box) checks sellable products first.

  - **A draft, archived or disabled product that shares a barcode or SKU** with a sellable product no longer hides it. The sellable product is selected.
  - **Out-of-stock products** are unaffected and still scan in.
  - **A code that matches only an unsellable product** goes to `onSelect`, and the cart refuses it with "Not for sale at this till" (see the `NOT_FOR_SALE` entry in this release). `onCodeMiss` fires only for a code that matches no product at all.

- 58bf14b: `TenderPane` (and `Tender`) shows "The store isn't answering. Keep waiting." when a completion it started (Complete sale, Retry, or the `completeOnPaid` call) is still running after 4 seconds. The notice clears as soon as that completion succeeds or fails. Nothing else changes: the button, its Retry label and the save itself are unchanged.
- f8dd4c7: Vendure refunds work when the store keeps money more precisely or less precisely than the currency (JPY or KWD at the default precision 2, #2331).

  - `vendureRefundToStore` builds the store-unit refund payload once, when the refund is built. It reprices lines from a fresh order read with the store's own rule, scales other amounts exactly or refuses them, and refuses a till total outside a derived rounding bound. `vendureRefundResultToIso` converts the store's answer back to ISO minor units; `VendureRefundPrecisionError` names the refused field.
  - `submitOrderRefund` takes an optional `wire` (core type `OrderRefundWire`). It is stored once with the command and sent as the payload on every send of that command id, resends included. The stored envelope stays in ISO minor units for every reader. With no `wire` nothing changes.
  - `RefundForm` caps the refund that empties the order at the remaining total when rounded line figures exceed it by at most one minor unit per line.

- Updated dependencies [8689780]
- Updated dependencies [ac5a659]
- Updated dependencies [9d1435f]
- Updated dependencies [652c54a]
- Updated dependencies [c3c7a27]
- Updated dependencies [6e6e00b]
- Updated dependencies [f8dd4c7]
  - @tallyui/pos@6.29.0
  - @tallyui/core@6.29.0
  - @tallyui/primitives@6.29.0
  - @tallyui/theme@6.29.0

## 6.28.0

### Minor Changes

- 3dd355b: Catalogue takes `resizableColumns` and passes it to the table view's ProductTable, so the POS products table resizes its columns as in WCPOS v2.
- ebfb387: OrderTable: opt into `resizableColumns` to resize columns by dragging a header edge, using the arrow keys, or using accessibility actions, as on WCPOS v2's orders screen. The last flexible column fills the remaining space, fixed-width columns and the Open column stay fixed, and widths reset when the table unmounts.
  Set `OrderTableColumn.resizable` to `false` to omit that column's resize handle.
  Every header now carries the test id `<testID>-head-<column id>`, with or without `resizableColumns`.
- 0d60c0d: RegisterPanel takes `notices`, host content drawn at the top of the panel as WCPOS v2 draws its refused-update notice, and `refusedMovementIds`, which marks refused movement rows.

### Patch Changes

- 32b1b4b: ProductTable and OrderTable with `resizableColumns`: the last flexible column now keeps a 64 px minimum, resized or not. After the first resize, the other flexible columns shrink in proportion when the table narrows, down to 64 px, and return to their widths when it widens, so the last column no longer collapses and the row no longer overflows.
- aba3f62: EmptyState titles are now level 3 headings for screen readers, and action buttons are at least 44 px tall. CustomersList now uses EmptyState for an empty list and for searches with no matches, keeping the same messages and Clear search action.
  - @tallyui/core@6.28.0
  - @tallyui/pos@6.28.0
  - @tallyui/primitives@6.28.0
  - @tallyui/theme@6.28.0

## 6.27.0

### Minor Changes

- aba33bc: Show an empty state in the Catalogue grid and table with actions to clear an unmatched search or Catalogue-applied filters.
- aab706b: Cart's line record editor and ChargeForm's custom SKU row can now refuse SKUs that exceed the store's configured length after trimming.

### Patch Changes

- @tallyui/core@6.27.0
- @tallyui/pos@6.27.0
- @tallyui/primitives@6.27.0
- @tallyui/theme@6.27.0

## 6.26.0

### Minor Changes

- b3194dc: The cart line Total now shows what the line costs after its own discounts, its share of the order discounts and its coupons, as WCPOS v2 does. The Subtotal column still shows the figure before discounts. pos adds `displayLineTotalMinor(order, lineId)`, a pure function that gives that figure in the store's display mode. On WooCommerce it returns Woo's own line figure, so the display's rounding cent stays in Subtotal. It is not stored, and order.create is unchanged.

  A column missing from a saved cart column order now goes just before its default neighbour, or at the end if that neighbour is also missing. So a store whose order was saved before the Subtotal column existed sees Subtotal before Total.

- e89eb28: `Cart` gains `onRemoved(removal)`, for WCPOS v2's "removed from cart" toast with Undo. It is called once after any of the Cart's own controls removes a line, fee or shipping row, with the row as it was just before; pass it to `sale.restore()` to put the row back. A refused remove does not call it.
- cb7643f: CartLineStrip: on the web, the open strip ends in an X Close button after Remove, and Escape closes it, after WCPOS v2's Close (which v2 shows with a mouse only; here it shows in every web browser).
- 4605f11: The cart gains WCPOS v2's Subtotal column (Cart Settings › Columns), off by default and placed between Regular Price and Total. It shows quantity × unit price before discounts and coupons: CartLine takes it as `lineSubtotal`, and the Cart passes each line's display amount. Fee and shipping rows leave the cell empty. pos's `cart.columns` setting and `CART_COLUMN_IDS` gain `subtotal`. v2's Tax switch on Subtotal and Total is not included.
- dc21d7f: `Catalogue` takes an optional `query` prop, so the app can set the search from outside: for example, a saved filter button that carries a search (v2's saved filters). A changed value shows in the box and filters at once, without the debounce and without an `onQueryChange` call. A non-empty value leaves an open category level. Values Catalogue reported through `onQueryChange` and the prop has not passed back yet count as echoes, so an echo arriving in report order never undoes newer typing. A host stores each reported value in `query` verbatim; without `onQueryChange`, every change of `query` is an outside set.
- 7b4fce3: Catalogue: in the `'drill'` variations style, a grid tile for a product with more than one variant shows how many it has under its price ("3 options"), and so does the product's Back tile in the open product, as in WCPOS v2.
- 06e83aa: At the category browse root (`categoryBrowse="tiles"`), the tally now sits on `Catalogue`'s footer line, outside the scrolling tiles, where WCPOS v2 puts it. Until now it was the last item inside the scroll. With no `footer` the line reads "3 categories · 43 products" as before. With a `footer` the line reads "3 categories ·" followed by your footer (v2's "3 categories · Showing 20 of 43"). Inside a category or a search, the footer line shows only your footer, as before.
- 3cb83cd: `closureDrawerLedger(closure)` reads a written closure's cash terms (float, cash sales and refunds, late cash refunds, paid in, paid out, expected, counted) for WCPOS v2's eod-3 drawer ledger. It gives null when a term is unreadable or the terms do not add up to the expected cash.

  `ClosureSheet presentation="side"` lists WCPOS v2's Drawer ledger under the cash hero (Float, Cash sales, Cash refunds, Paid in, Paid out, Expected, Counted, from `closureDrawerLedger`) and heads the non-cash tenders "Other tenders". The dialog presentation is unchanged.

- 81a55bb: `ClosureSheet` takes `presentation`: `'side'` draws WCPOS v2's eod-3 side sheet, titled "Closure #n written", with Print closure (outline) and Done (primary) in one footer row. The default `'dialog'` is unchanged.
- cc1c66e: ConnectorStatus: the status labels, the Last sync line and the default unsold-products line now come from the components catalogue (9 new `connector_status.*` keys, the unsold line plural-aware), so a locale can translate them. The English is unchanged, and a given `formatUnsold` still wins.
- 7fb8806: Add `EmptyState`, modelled on WCPOS v2's empty state. Its `empty`, `no-results` and `failed` kinds each pair a default icon with a title, optional description and optional action.
- 2d22223: `MovementSheet` takes `inline` and `RegisterPanel` takes `movementInline`: Pay in, Pay out and No sale can show as a step inside the register panel, under a Back button, as in WCPOS v2, instead of a second Dialog. Both default to off; nothing changes for current hosts.
- 5e91d68: `OpenSaleTabs` shows a sale that waits for the store to confirm it, as WCPOS v2 does. `OpenSale` gains an optional `awaitingStore` that the app sets from its upload queue; `openSales` leaves it unset. Such a tab reads "Paid · awaiting store", or "Awaiting store · {due} due" while a balance remains. It shows this ahead of Partly paid, with no total or age, on a warning chip when the tab is inactive and as muted text on the open tab. New catalogue keys: `pos_checkout.chip_paid_awaiting_store` and `pos_checkout.chip_awaiting_store_due`.
- 710e30e: OrderFilterBar's date pill shows WCPOS v2's presets (Today, Yesterday, This Week, Last Week, This Month, Last Month) beside its range calendar. A preset applies at once, the preset matching the set range is marked, and the calendar stops at today. The Reports period menu shares the same preset column and looks as before.
- 3f7c5b2: PrinterForm takes an optional `onOpenDrawer`. Given, an Open drawer button shows before Test Print and passes the validated current draft, so the host can open the cash drawer once without printing. It is hidden while the connection is Print Dialog, which cannot fire a drawer.
- 10cfd58: `ProductEditSheet` gains `taxClasses`, the same id and label list `Cart` takes, so the Tax row shows a tax class's name instead of the key `getTaxClass` returns (Vendure's tax category id, Woo's slug).
- c5403c5: ProductTable: with `filterPlacement="belowHeader"`, the filter band between the column headers and the rows now sits on the muted tint, as WCPOS v2's variations filter band does. The top placement is unchanged.
- b9bf815: ProductTable: opt into `resizableColumns` to resize columns by dragging a header edge, using the arrow keys, or using accessibility actions. The last column fills the remaining space, and widths reset when the table unmounts.
  Set `ProductTableColumn.resizable` to `false` to omit that column's resize handle.
- 115825c: `RegisterSideLedger` (the side register panel) now shows Expected in the drawer first, as a toggle that is closed at first, as in WCPOS v2. Pressing it shows the lines that make it up: Float, cash sales and refunds, late refunds, paid in, paid out and No sale. Other tenders, card payments to check and refunds owed stay shown.
- f25ce51: `RegisterPanel` shows WCPOS v2's Last closure row above Close register: the previous closure's number, date, counted cash and Exact, Short or Over, read from `register.lastClosure`. Blind cashiers see the number and date only. No new props.
- 0ad0823: On the web, a physical keyboard works the TenderPane keypad while focus is inside the pane: digits shift in, Backspace deletes the last digit, and Delete or Escape clears. There is no decimal key. The pane leaves keys alone in fields, with Ctrl, Cmd or Alt, while an outside dialog or popover is open, during a payment, on the pick list, and once nothing is due. Escape stays with a hosting dialog. Hosts that handle their own keys can pass `physicalKeys={false}`.

### Patch Changes

- 889da18: `BarcodeScanningSettings` now reads its Scanning section, the scan test's verdicts, suggestions and notices, and the troubleshooting link from the components catalogue, under 18 new `barcode_scanning.*` keys. Apply reuses the existing `common.apply`. The English text is unchanged. The scanned code and numbers are inserted as they are.
- e949e8a: The scan test's timing chart and Recent attempts list now read their copy from the components catalogue, under 9 new `barcode_scanning.*` keys: the chart's empty prompt, legend and bar accessible names, the Recent attempts heading, the `scan`, `too short` and `typing` badges, and the average gap. The English text is unchanged. The first bar is still named by its key alone, and the key glyphs and gap numbers stay as they are.
- 8978a8e: CartLineStrip works from the keyboard as in WCPOS v2: on the web, Enter on a closed Total opens the strip with focus on Edit (Remove when there is no Edit), and Close, or Escape from one of the strip's buttons, puts focus back on the Total. A closed strip's buttons are no longer reachable with Tab (`tabIndex={-1}`, and `focusable={false}` for Android). Pointer, touch and drag behaviour is unchanged.
- f80bcaa: The closures result note, the split-tender sub-line under the paid headline and the checkout title join their parts with `common.detail_separator`, so a locale can change the separator.
- 8ea2595: CashTendered, ChangeDisplay, ReceiptPreview and OrderSummary: "Cash Tendered", "Change Due", the receipt line's "{name} x{quantity}", and Subtotal, Tax and Total now come from the components catalogue (3 new keys; `common.subtotal`, `common.tax` and `common.total` reused), so a locale can translate them. OrderSummary's `taxLabel` falls back to `common.tax` and a given label still wins. CashTendered's amount input now has the section label as its accessible name. The English is unchanged.
- ec03202: CheckoutTitle: the fallback customer word "Guest" and the same-day word "Today" now come from the components catalogue (`common.guest` reused; 1 new key, `pos_checkout.today`), so a locale can translate them. A customer's name is shown as given, and the day and time still follow the `locale` prop. The English is unchanged.
- 04e1548: The closure list day header, the stock badge "as of" time and the tax rate reason join their parts with `common.detail_separator`, so a locale can change the separator.
- 5637787: `CustomerDisplayScreen` reads its built-in copy from the components catalogue (`customer_display.*`), so an `I18nProvider` translates it. That copy is the welcome, the item list, the totals and the payment card. A store's `config.i18n` still overrides each word first, under the same key names. English with no provider is unchanged.
- 981ca16: `CustomerForm` now reads its placeholders (First name, Last name, the email example, Phone number), the free-text Address field's label and placeholder, and its default Save Customer label from the components catalogue, under 7 new `customer_form.*` keys. A `submitLabel` you pass still wins. The English text is unchanged.
- e395498: CustomerPicker shows the chosen customer as v2's chip, an initials disc and the name in a card pill (the same chip as CustomerDropdown's), in place of the customer card with the email. Remove customer stays below it.
- 2d8f268: CustomerDropdown and CustomerSelect: the chip's label and accessible name, Guest, Select Customer, the search field's label and placeholder, the offline line, the address pin's label and CustomerSelect's default placeholder now come from the components catalogue (6 new keys; `common.guest`, `common.search_customers` and `pos_cart.edit_customer_address` reused), so a locale can translate them. The English is unchanged, and a given `placeholder` still wins.
- 936adb7: CustomerPicker: its search label and "Name or email" placeholder, Remove customer, Guest, the offline and no-results lines, and the New customer, Save Customer and Cancel buttons now come from the components catalogue (6 new `customer_picker.*` keys; `common.search_customers_label`, `common.guest` and `common.cancel` reused), so a locale can translate them. The English is unchanged.
- 8476bb7: `DisplaySettings` now reads its titles, descriptions, choices and group labels from the components catalogue, under 18 new `display_settings.*` keys; the Auto scale reuses the existing `common.auto`. The English text is unchanged. Font and icon family names (Space Grotesk, Tabler 1.5 and the rest) stay as named in every language.
- 6888f52: With `variationsStyle="drill"`, the In Stock filter now applies inside the drill too, as in WCPOS v2. While it is on, options that are out of stock are hidden, and so are backorders unless `inStockKeepsBackorder` is set. A product whose options would all be hidden still opens, with every option shown. The tile's "N options" count still counts every option. With In Stock off, every option shows, and those out of stock are marked as such. The list chooser, the popover and the table rows are unchanged.
- 449c01e: The Products screen's inline price and stock cells keep text typed while the store read is in flight and commit it once the read opens, instead of dropping it. A cell nobody typed in still shows the store's fresh value.
- a654146: The generic "Something went wrong" line is now read from the components catalogue (`common.something_went_wrong`), so an `I18nProvider` translates it. That is the line the register, refund, parked-sales and closure screens show for an error with no message. The barcode tester's "Lower minimum length" suggestion is now a plural pair (`barcode_scanning.lower_min_chars_one` and `_other`, with `{count}`), so a one-character code reads "1 character". A custom catalogue that supplied `barcode_scanning.lower_min_chars` needs the two plural keys instead.
- 0111174: The decimal keypad's Decimal point and Delete last digit keys, and the cart's More actions menu and button, now read their names from the components catalogue (`common.decimal_point`, `common.backspace`, `pos_cart.more_actions`), so an `I18nProvider` translates them. English is unchanged.
- db00c74: `CustomerDisplayScreen`'s payment card reads the order of its Tendered, Change and Refund due lines and the paid-back lines of a completed sale from `customer_display.label_amount`, and the `Tender` pane's "· Total" suffix reads from `pos_checkout.total_after_tendered`, so a locale can reorder them. The suffix keeps its `common.total` word, so a locale that already translates Total keeps it. Store overrides in `DisplayConfig.i18n` still replace the labels. `CartLine` and the customer display's item list read each line attribute from `common.attribute_value`. The English text is unchanged.
- 1e247dc: `LinePopover`: the quantity between − and + sits in a bordered box (testID `quantity-popover-qty`), as in WCPOS v2.
- d068452: The found-printer rows in `PrinterForm` and the customer options in `CustomerSelect` and `CustomerDropdown` now join their accessible names through three new keys: `printer_form.found_label`, `customer_select.option_label` and `customer_dropdown.option_label`. The English text is unchanged.
- 6d18d31: The cart line attributes, the order detail meta line and the scanner device detail join their parts with `common.detail_separator`, so a locale can change the separator.
- c5e743e: `CartNoteRow` reads its button's accessible name from the new `pos_cart.edit_note` key, and the `ChargeForm` Virtual and Downloadable remove buttons now use `common.remove_2`, so a locale can translate the whole phrase. The English text is unchanged.
- 171d736: `OrdersList`'s order detail lines and payment lines, and `Receipt`'s quantity-times-price row, read their wording from the catalogue (`orders.detail_line`, `orders.payment_line`, `orders.payment_line_reference`, `receipt.quantity_price`), so a locale can change their order and separators.
- 0dae25f: Label-value and list separators now come from the catalogue, so a locale can change them:

  - `JsonTree` toggles use `json_tree.toggle_label`.
  - `VariantTile`'s label uses `common.list_separator`.
  - `Receipt` row names, customer tax ids and line attributes use `receipt.label_value`.
  - The `Catalogue` variation filters use `pos_products.variation_filter_label`.

  The English text is unchanged.

- 2825769: The printer connection line, the open sale tab's age and the sales card panel status join their parts with `common.detail_separator`, so a locale can change the separator.
- 8950917: `productsScreenColumns` now takes an optional `t` (from `useT()`) and uses it for its headers; without one, the headers come from the bundled English catalogue. `useProductsScreenColumns` passes the provider's `t` itself. The variation count under the product name and the read-only Manage switch now follow the provider's language. One new key: `products_screen.stock_status`. English text is unchanged.
- b8f64d5: The Products screen's editable price and stock cells now read their text from the components catalogue: the field and Manage names, the store-basis line, "Not editable from the till.", the whole-number and price errors, and the store outcome notices. The product edit sheet's notices use the same keys. This adds 21 `product_edit.*` keys and 4 `products_screen.*` keys. English text is unchanged.
- b5daf28: `LiveTabScreen`, `StoreSettingsChoiceScreen` and `ProductCard` now take their default text from the components catalogue (`live_tab.*`, `store_settings_choice.*`, `common.country`, `products.not_sold_here`), so an `I18nProvider` translates it. A text prop you pass is still shown as given, `title={null}` still hides the store settings heading, and English is unchanged.
- b72d5ba: `Receipt`'s payment reference and `TerminalLegView`'s reader line read their wording from the catalogue (`receipt.amount_reference`, `pos_checkout.reader_method_line`), so a locale can change their order and separator.
- 53d7255: RefundForm: when the shipping or adjustment amount cannot be read, its message ("Enter a number.", "Use at most 2 decimal places." and the rest of parsePrice's messages) now comes from the components catalogue through the same mapping the price, discount and charge forms use, so a locale can translate it. No key was added and the English is unchanged.
- 6fe5853: `RegisterBar` shows its status pill through the components catalogue, so an `I18nProvider` translates it. This covers Choose a register, Close not finished, Offline, the offline and awaiting-store counts (with plurals), Approval needed, Counting, Overdue and Register closed. `describeRegisterBarPill` and the `RegisterBarPill` type still return the English values, unchanged. English on screen is unchanged.
- 428582a: The register panel's last closure detail, the side sheet's header line and the movement sheet's drawer line join their parts with `common.detail_separator`, so a locale can change the separator.
- 3df8d6b: The register panel, side ledger and closure sheet read their count rows and movement rows from the catalogue (`register.label_count`, `register_panel.movement_line`), so a locale can change their order and separator.
- 9a11600: The cashier sheet's drawer line, the hand-over slip's register line and the open register card's last closure read their joins from the catalogue (`cashier_sheet.register_opened`, `common.detail_separator`, `register.closure_amount`), so a locale can change their order and separator.
- 298c703: The register picker's status line, the register bar's store and register, and the session card's status and since lines read their joins from the catalogue (`register.status_line`, `register_bar.store_register`, `session_card.status_register`, `session_card.since_sales`), so a locale can change their order and separator.
- 2b5150e: The report period trigger, the orders checklist row, the closure correction's actor line and the top products share line read their joins from the catalogue (`date_range.trigger`, `orders_checklist.time_cashier`, `closure_panel.actor_approved`, `sales_cards.share_sold`), so a locale can change their order and separator.
- 31146d1: The orders rows, the catalogue status line, the variant chooser's stock line and the card reader's connected line read their joins from the catalogue (`orders.row_summary`, `pos_products.status_matching`, `pos_products.variant_stock_line`, `pos_checkout.reader_state_line`), so a locale can change their order and separator.
- e406a78: SalesFiltersBar lays out in WCPOS v2's ScopeRow regions: the period, the choices in a wrapping middle, and `actions` at the top right. On a window under 768 wide, `actions` stay on the period's line and the choices go below, instead of falling to the end of the last wrapped line. New testids `<prefix>-filters-chips` and `<prefix>-filters-top` (the period's row). Crossing 768 wide keeps the period and choices mounted; `actions` remount (#2161).
- f6938f6: The nav item's accessible name and rail hint now join the label and badge label through the new `shell_nav.label_with_badge` key, and the keyboard shortcut sheet reads its non-Mac modifier names (Alt, Ctrl, Shift, Meta) from four new `shortcut_help.key_*` keys. The English text is unchanged; the Mac glyphs, arrows and slash are unchanged.
- 35231a2: `NavRail` and `NavDrawer` now read their accessible names from the components catalogue, under 3 new `shell_nav.*` keys: the "Main" navigation landmark, the drawer's "Menu" dialog and its "Close menu" backdrop. The English names are unchanged, so tests and assistive tech that find them by name keep working.
- c85f6c1: `ShortcutHelpSheet` reads its default title and the labels of the eight built-in shortcuts from the components catalogue, under 9 new `shortcut_help.*` keys, so they follow the `I18nProvider` locale. The English text is unchanged. A `title` you pass, and the label of a consumer action (a namespaced id), show as given.
- 5555a0e: `Slider` now gives its `aria-label` or `accessibilityLabel` to the thumb, which carries `role="slider"`, rather than to the root group. Screen readers now announce the barcode sound volume and catalogue tile size sliders by name.
- 8268522: The Cart now shows one row's strip at a time, as WCPOS v2 does. Opening the Edit and Remove strip on a product, fee or shipping row closes any other row's strip that is open. On the web, the strip's Total, the camera scan button and the product edit sheet's Hidden fields toggle now carry `aria-expanded`. Before, they set only the native accessibility state, which the browser never saw.
- c28ed32: `TaxBasedOn` now reads its copy from the components catalogue, under 25 new `tax_based_on.*` keys:

  - the trigger and popover accessible names and the Shop base value;
  - the three steps' labels, titles and hints, the Change in Settings › Tax link and the None placeholder;
  - the fallback notes and the rate reasons;
  - the View all tax rates button.

  The setting names reuse `tax_settings.option_*` and the address captions reuse `common.*`. The English text is unchanged. The default `countryName` still names countries in English.

- Updated dependencies [b3194dc]
- Updated dependencies [4605f11]
- Updated dependencies [3cb83cd]
- Updated dependencies [e4deb42]
- Updated dependencies [5e91d68]
- Updated dependencies [d6aada0]
- Updated dependencies [40dee33]
- Updated dependencies [c1180cc]
- Updated dependencies [47732f2]
- Updated dependencies [86ac3d5]
  - @tallyui/pos@6.26.0
  - @tallyui/core@6.26.0
  - @tallyui/primitives@6.26.0
  - @tallyui/theme@6.26.0

## 6.25.0

### Minor Changes

- 578fabe: `CartFoot` takes `more`, v2's ⋮ target. With no `actions`, the ⋮ calls it in one press, with no menu: the ⋮ is then named by `more.label` and has `aria-haspopup="dialog"`. With `actions`, `more` is the first menu item. `Cart` with `noteSheet` passes "Order details" as `more`, so a cart with no checkout actions opens Order details from the ⋮ in one press, as WCPOS v2 does. With actions, Order details is still listed first in the menu.

  A host that passes `noteSheet` and no `checkout.actions` no longer gets a "More actions" button, a `menu` or a `menuitem`: the ⋮ is now a button named "Order details". Tests that open the menu and click its Order details item should click the ⋮ (`cart-foot-more`) instead.

- 64e2d94: CustomerDisplaySettings takes an optional `displayPageSlot`, drawn above Pair a display, where the host says where the display page lives. Nothing is drawn when it is absent, `null`, a boolean, `0`, `NaN` or `''`.
- 1e57d6c: New `ChevronUpIcon` (icon-set name `chevronUp`, mapped in the Tabler, Hugeicons and Phosphor sets). `ProductTable`'s sorted header now draws an up or down chevron beside the column name, instead of appending the text "▲" or "▼".
- 0532176: `DiscountForm` takes `autoFocus`: the amount field takes focus when the form mounts, and again when the Quick discount tab is shown, as v2's Alt+D does. Off by default, so a tablet's keyboard stays down when the form is opened by touch. `Cart` now passes it only when the `cart.discount` shortcut (Alt+D) opens the order discount form; its Discount buttons open the form without focusing it.
- 0848718: The cart and line-editing strings that i18n slice 3 left in English now read through the catalogue: the empty-cart hint, the default tax row label, the inline Decrease and Increase labels, the line discount title, the price and quantity popover trigger labels, the regular price label, the strip's Edit total label and `CartNoteInput`'s link. English text is unchanged, and a `taxLabel` or `emptyText` you pass still wins. `CartNoteInput` gains an optional `addLabel` for the collapsed link's text, for languages that should not lower-case the label.
- 0add53c: `ChargeForm` now reads its text through the catalogue (i18n slice 5f): its titles, the Fee, Shipping and Custom item toggles, the Amount unit group, No tax, the shipping-tax note, the Tax class group with No class, Cancel, and the two fee refusals. The strings WCPOS v2 has use v2's keys, so WCPOS translations carry over. The English text is unchanged.

  A blank name is now sent to `onApply` translated into the cashier's language when the charge is applied: Fee, Shipping or Product in English, as before. A typed name, or the name of a charge being edited, is sent as it is, and a stored name is never translated again (ADR-102 point 8). Store tax class labels are not translated.

- 0d65d20: `CustomerDisplayPairing` now reads its text through the catalogue (i18n slice 5g): the title, the Code and Display name labels, Pair and its hint, the five pairing errors, Check code with its hint, Cancel, and the Offline notice. Code and Offline use WCPOS v2's keys. The English text is unchanged.

  `defaultName` now defaults to the catalogue's `customer_display.default_name`, translated when the code form appears ("Customer display" in English, as before). A name the app passes still wins, and Pair sends the name as shown, so a stored display name is in the language it was paired in (ADR-102 point 8).

- a3dced5: `OrderNoteSheet` (the Order details sheet) now reads all of its text through the catalogue (i18n slice 5c). That covers:

  - the title, Close, and the note label and placeholder;
  - the Tax exempt switch, its hint and the exemption reason fields;
  - the custom-fields section, including its hidden-field count.

  The English text is unchanged, and a `label` you pass still wins. With no `label`, the placeholder reads the whole catalogue sentence "Add customer note" instead of lower-casing a word. `CartNoteInput` now treats `label={null}` the same as no label rather than throwing.

- 11cc08a: The orders list's store-side actions now read their text through the catalogue. This covers:

  - Cancel order on store, Pay the rest on store and Give back and cancel, in their busy and finish states;
  - their could-not-reach and not-finished lines;
  - the three confirm dialogs: titles, descriptions, each taken payment's line and the buttons.

  English text is unchanged, except that a payment whose currency cannot be formatted no longer shows the word "undefined" in the pay-the-rest dialog. The sync notices and the sentences the dialogs share with them (giving money back, a closed session) still show English and move over in later slices.

- 718c48d: The orders list now reads more of its sync notices from the `components` catalogue (ADR-102, #2014): the left-on-store lines, the late and counted-in-closure lines, the local warnings, and the note, tax-id, custom-field, SKU, virtual and downloadable "couldn't be sent" lines. The receipt's note-not-sent line shares `common.note_not_sent` with the orders list. A till in another language shows these lines in that language. Line names are joined in code and passed as `{names}`; each key is one whole sentence. The internal `NOTE_NOT_SENT`, `TAX_IDS_NOT_SENT`, `META_NOT_SENT`, `virtualNotSent` and `downloadableNotSent` helpers are gone. With no `I18nProvider`, the English is unchanged.
- d92d213: `OrderSyncNotices` now reads its refusal sentence (one per store error code, with the platform_error fallback), the reopen-again and card-unconfirmed sentences, the needs-admin lines and the "Hasn't reached the online store since …" line from the `components` catalogue, so a till in another language shows them in that language (ADR-102, #2014). With no `I18nProvider` the English is unchanged. `retryLabel` no longer defaults to `'Retry'`: leaving it out gives the catalogue's own sentence, which names Retry, and a string or `null` work as before. Passing the string `'Retry'` now goes through the `{label}` keys, but the English reads the same. An app whose own resend button reads something other than the catalogue's Retry word passes its label as `retryLabel`, so a translated till names the button the cashier sees.
- d8382d2: The orders list's sections, rows and row buttons read their text through the catalogue: the Needs attention and Recent headings, the loading and empty states, each row's title, status and hint, Open, Retry and Try the payment again, the expanded row's payments, refund amounts and customer note, and Reopen, Resume and Reopen without the coupon. English text is unchanged. The sync notices, the store-side cancel and reverse buttons and the pay-the-rest dialog still show English and move over in later slices.
- e9ec91d: The orders list now reads its remaining sentences through the catalogue:

  - the closed-session notice;
  - the pay-the-rest dialog's line about money already given back;
  - the give-back-and-cancel dialog's per-payment hand-back lines;
  - the reopen refusal line for each reason, and the generic one.

  English text is unchanged, except that a payment whose currency cannot be formatted no longer shows the word "undefined" in the give-back-and-cancel dialog. The sync notices still show English and move over in the next slice.

- 20055c6: `OrderSyncNotices` now reads its settlement lines from the `components` catalogue, so a till in another language shows them in that language (ADR-102, #2014). These are the lines about the till's cancel, pay of the rest and give-back of an order the store kept (paid, removed, changed, not recorded, not finished, the legs to hand back or still paid there), plus the closed-session notice. Each key is one sentence, or a pair of sentences that always show together. A line made of several keys joins them with a space. With no `I18nProvider` the English is unchanged.
- 7ca8862: The orders list reads the store's warnings on a sale from the `components` catalogue (ADR-102, #2014). These are the sold-without-stock, tax-rate, guest-sale, figures and line-figures lines, the card-payment capture lines, and the rounding-bridge and total lines. With this, every sync notice the orders list shows is in the catalogue. The figure labels reuse `common.subtotal` and `common.discount`, plus a new `common.tax`; a field id the till does not know is still shown raw. Amounts, rates and counts are formatted in code and passed as named values; each key is one whole sentence. With no `I18nProvider` the English is unchanged, except that an undefined value (a stock line whose variant is not on the sale) now renders empty, not as `undefined`.
- 6ad7d14: `ParkedSales` and `OpenSaleTabs` now read their text through the catalogue (i18n slice 5d). For `ParkedSales` this covers the title, the close, park, resume, discard and cancel buttons and their labels, the item count, the empty state and the discard prompt. For `OpenSaleTabs` it covers the guest name, the partly-paid status, the parked-age badge and the New tab; the guest and partly-paid strings use v2's keys, `pos_cart.guest_with` and `pos_checkout.chip_partly_paid`, so WCPOS translations carry over. The English text is unchanged. Customer and item names are not translated.
- fd65c8f: `PriceForm`, `DiscountForm`, `DiscountChips` and the `LinePopover` action buttons now read their text through the catalogue (i18n slice 5e).

  - **PriceForm:** the title, the price and reason labels, the placeholder, the quick-discount keys' labels, Apply and Cancel.
  - **DiscountForm:** the value and kind labels.
  - **DiscountChips:** the remove label.
  - **LinePopover:** each action button's accessible name, which is now `pos_cart.line_action`, so a locale can change the word order.

  `parsePrice` and `parseDiscount` still return the same English. The forms translate that text when they show it, so the parse errors appear in the cashier's language. The English text is unchanged. Line names, discount labels and amounts are not translated.

- e218bb5: The product parts now read their cashier-facing text through the i18n catalogue: stock labels, variant tiles, the variation picker, the in-cart badge, `ProductPrice`'s "was" and "from" text, the camera scan button and panel, and `ProductTable`. `defaultProductColumns` and `posProductColumns` accept an optional `t` (from `useT()`) in their options to translate the column headers; without it the headers stay English, and `useDefaultProductColumns` and `usePosProductColumns` pass it for you. English text is unchanged. The internal `STOCK_STATUS_LABELS` map is replaced by `STOCK_STATUS_KEYS`; the package index never exported either one.
- 6deb99a: `Receipt`'s on-screen text now reads through the catalogue (i18n slice 5a). This covers:

  - the tax, subtotal, discount, total, payment, change and refund rows;
  - the order, reprint, cashier, register and customer lines;
  - the Print receipt / Print again button;
  - the New sale button.

  English text is unchanged, and a `taxLabel` or `doneLabel` you pass still wins. Store data such as names, discount labels and charge names is never translated. The printed receipt templates in `@tallyui/pos` are not part of this change.

- 6cd8039: `ReceiptSheet` and `ReceiptEmailForm` now read their text through the catalogue (i18n slice 5b).

  - **The sheet:** the title, the Template and Printer rows and their pickers (Auto, with or without the auto printer's name), Close, Email Receipt, Download PDF, Print receipt and Print again.
  - **The email form:** the address field, the save-to-customer switch, the offline notice, Send and Send when online, and its own two errors.

  `title`, `printerLabel` and `printLabel` now default to catalogue keys, and a value the caller passes still wins. Most of the strings use WCPOS v2's keys, so WCPOS translations carry over. The English text is unchanged. A refusal the app returns from `onSend` is still shown as given, and template and printer names are not translated.

- 60e0d76: `SyncStatus` now reads every line it shows or speaks from the `components` catalogue (`sync_status.*`), so a till in another language shows the waiting counts, the sending and retrying lines, the refused and missing-store sentences, and the product pull notices in that language (ADR-102, #2014). Counts use the catalogue's plural forms. The default `pluginName` is now the catalogue's `sync_status.default_plugin_name`, and a passed `pluginName` still wins. The internal `sinceText` helper is gone: the "since about" wording now lives in its own keys. With no `I18nProvider`, the English is unchanged.
- 4b650ef: `TrashIcon` and the `trash` icon name are new. With `commit="close"`, LinePopover's Remove key draws a trash can and its Done key draws a ✓, as on WCPOS v2's grow keypad; both keep their accessible names Remove and Done.
- f5c1f88: `MovementSheet` shows WCPOS v2's line under its title: the register name (new optional `registerName` prop), the cash expected in the drawer, and the cash after this movement once the amount is valid. A blind cashier sees only the register name. The amount field now shows the currency symbol. `RegisterPanel` passes its `registerName` through.
- 5a57c6b: `MovementSheet`: a paid out that would take a known drawer below zero now shows a "More than the drawer holds" warning, tones the after-figure bad, and needs a second press to record. Editing the amount disarms it (WCPOS v2 monorepo#3617). Paid ins, no sales, blind cashiers and an after-figure of exactly zero are unchanged.
- 376f978: `ShellNavItem` gains `badgeTone` (`'destructive'` by default, or `'warning'` for an amber status badge) and a dot form, `badge: true`, which draws a small dot with no text in that tone (`badge` now takes a boolean; `false` draws nothing). `badgeLabel` gives the badge's meaning in words: while the badge is shown it joins the item's accessible name and the rail's hint. `NavRail` and `NavDrawer` draw all of it. Count badges look as they did before.
- fd32013: `OpenRegisterCard` opens a register the way WCPOS v2 does. The amount is a large figure, and the configured float and the last count are now chips ("€200.00 default float", "€570.10 last count"). The chip matching the amount shows as pressed. Above the button, the variance reads "Opening variance €370.10" instead of "€370.10 vs the expected float".

  New opt-in props:

  - `keypad`: shows a keypad whose first key replaces the suggested amount.
  - `onLastClosure`: makes the new Last closure row (Last closure, then "Closure 1 · €570.10") a button with a chevron; without it the row is plain text.
  - `onOpened(countedFloatMinor)`: lets a host show its own "Register open" toast.

  A blind cashier sees no last-count chip and no closure cash. `RegisterColumn` forwards the three through a new `openCard` prop.

  All of the card's copy now goes through the components catalogue (`register.*` keys). The field label is now "Cash in the drawer (€)", where it used to read "Cash in the drawer to start (€)".

- b40a312: `OpenSaleTabs` takes `onOverflowChange(overflowing)`: it reports once both the strip and its tabs are measured (`false` when they fit), then on every change, so a host can add a sales-list button beside a crowded strip.
- bd08a3b: The order's actions row is now its own component, `OrderDetailActions`, and `RecordTabs` takes a `footer` drawn under the panels on every tab. A host that shows `OrderDetail` in `RecordTabs` can pin Close and the order's actions under View, Edit and JSON, as v2's order dialog does. `OrderDetail` still draws the same row when its action callbacks are passed.
- 292c300: `OrderDetail` takes `actions`, the host's own buttons (for example a platform's Invoice) for the pinned actions row. They are drawn in the right-hand group after Receipt and before Re-open, so Re-open stays last. Passed alone, `actions` draws the row; `false` or `null` draws nothing, and the row is as before.
- 8075090: `OrderNoteSheet` takes `side` (default `'left'`, as before) and `actions`: the host's own footer buttons, such as WCPOS v2's Void, drawn at the footer's left before Close and Print. `Cart`'s `noteSheet` forwards both. Without them the sheet is unchanged.
- 1820788: A receipt can now be marked as still waiting for the store to confirm it.

  - `ReceiptConfig.awaitingStore` (`@tallyui/pos`) puts `awaitingStore: true` on the receipt. Every print path then starts with "Awaiting store · not yet confirmed": the HTML templates, store templates and ESC/POS. `encodeThermalTemplate` and `renderEscpos` take an `awaitingStore` option for printing a template straight to bytes.
  - `Receipt` (`@tallyui/components`) takes the same flag as an `awaitingStore` prop.

- e4c2205: The Refunds panel shows a refund's order by its store number even when the order was placed outside the report period, where it used to show the internal order id (#2102). `ReportRefund` gains an optional `orderReference`. `useStoreRefundsInRange` now fetches each page's parent orders whenever the connector has `getOrders`, with or without a scope, and sets `orderReference` from the order's `reference`. Without a scope, a failed lookup only leaves the number out and the read carries on. With a scope, a failed lookup still stops the read, as before.

  `SalesCardPanel` gains `refundsLoading` (#2103). While it is true, the Refunds panel reads "Still loading refunds for this range", hides Export CSV and disables Print report, as WCPOS v2 does. A host reading refunds with `useStoreRefundsInRange` passes `refundsLoading={progress !== null}`, which is true only while the read runs (`complete` stays false after a failed read).

- 82cab2e: RegisterCount takes an optional `notices` slot. It renders after the notes-and-coins and Other tenders rows and before Close, in blind counts too, where WCPOS v2's count pane shows its pending-records and open-carts notices.
- fc8e625: `RegisterPanel` takes `onOpenDrawer` and passes it to its `MovementSheet`, so a host using the panel can open the cash drawer when a no sale is recorded. Without it, a no sale only records the row, as before.
- 34debd1: `RegisterPicker` can show each register's live state, as WCPOS v2's picker does. `RegisterPickerRegister` takes optional `status` (`'open' | 'counting' | 'closed'`), `actor`, `openedAt` and `lastClosure`. A row reads "Open since 9:02 AM · Amy Okafor", "Counting · Sam Lee" or "Closed · last closure #41, Dec 10", with a green, amber or grey dot. A register without `status` still reads "Not opened". Every row now ends in a chevron and is at least 56 px tall, and the picker's copy goes through the components catalogue.
- 722b1cb: A reopened sale's held card payment can now be released when the card provider answers its cancel with `unknown_payment` (#1980). Before, the sale was stuck with the raw reason and no way out. `useSale` gains `releaseReopenedHold({ legId })`, which records the hold as cancelled on the refused original without calling the provider. It works only when this sale's own last `cancelReopenedHold` for the leg answered `unknown_payment` for the same payment intent; otherwise it refuses with the new `HOLD_RELEASE_UNCONFIRMED`. A release the till cannot save refuses with the new `HOLD_RELEASE_NOT_SAVED`, which says nothing was cancelled with the provider, and stays armed. Parking or resetting the sale disarms it. The tender ledger offers Release payment for such a leg behind the same confirm that names the intent. A `declined` cancel now reads as a sentence and offers no Release. An in-sale held leg answered `unknown_payment` shows its warning once instead of twice.
- dcfec54: `SalesFiltersBar`, and `SalesRoom` through it, take four optional props, so a host can build v2's report rows without copying the bar:
  - `actions`: the row's right end, as v2's Print summary or Export CSV;
  - `accessory`: a chip after Status;
  - `hideStatus`: leaves out the Status choice, for a closures screen;
  - `testIDPrefix`: defaults to `sales`, so existing testids are unchanged.
- b74e90f: `SettingsGroup` gains `variant="flat"`, which draws no card: the header and the `SettingsRow`s inside drop their side padding, so title and rows line up as on WCPOS v2's settings page. The host draws the page card and the dividers between sections. The default `card` look is unchanged. `SettingsGroup` also gains `titleClassName` and `descriptionClassName`. `SettingsRow` gains `labelClassName` and `descriptionClassName`, merged after the default text classes. Neither component now renders an empty description, and `SettingsRow` no longer renders a falsy `action` such as `0`.
- ef74547: With the stock field off, a catalogue tile's out-of-stock mark now reads "Sold out", as WCPOS v2's tile words do, in the grid and in the variant drill. `ProductStockBadge` takes an optional `label` that replaces the status word while the dot and colours still follow the status. With the stock field on, tiles keep the usual status words.
- 83f1ad1: `TenderPane` lays its method tiles out three a row while the window is narrower than 768 px or shorter than 480 px, as WCPOS v2 does on a phone, and five a row otherwise. At five a row on a 390 px phone each tile was about 65 px wide, so an offline tile's "Sent when back online" wrapped one word per line. Hosts change nothing.

### Patch Changes

- 1733079: The barcode settings' three guide links (scanner setup, service UUID, troubleshooting) draw `ExternalLinkIcon` after their text, as WCPOS v2 marks a link that leaves the app. The glyph is hidden from screen readers, so the links' names are unchanged.
- 18fcb41: `CashierSheet` and `HandoverSlip` now read their words from the components catalogue (`cashier_sheet.*`, `handover_slip.*`, plus the shared `common.close` and `switch_confirm.unsent_*` plurals), so a host's `I18nProvider` translates them. The English is unchanged. The internal `countLine` helper, which nothing else used, is removed. Tender names and the host's own values (names, times, closure labels) stay as the host passes them.
- 0f98fb1: `ClosureList` reads its words from the catalogue: the day headings, filter tabs, session count, column headers, result words, badges, row title, times line and empty lines are `closures.*` keys, so a translated catalogue reaches the closures list. The English is unchanged; the session count and its "1 session" now come from a plural pair.
- 12d89ef: `ClosurePanel` reads its words from the catalogue as `closure_panel.*` keys, with `common.retry` and `common.close` reused. The keys cover:

  - the title, loading and empty lines;
  - the variance eyebrow, the Counted and Expected labels, and the non-cash tenders' "Counted …" and "Expected …" lines;
  - the settled notice, a whole sentence per case with a plural pair for the recount count;
  - the corrections list and the print error;
  - the offline "Connect to recount" hint and the footer buttons.

  The English is unchanged. Three things still come from shared English helpers until a later change: the variance word and result text (`varianceWord` / `varianceText`), and the non-cash tender headings (`tenderLabel`).

- dbd94ed: ClosuresRoom and ClosureStats now read their text from the components catalogue (`closures.*` keys, plus `common.retry`), so a translation reaches the closures report. The English wording is unchanged. This is the first slice of the reports components; the rest follow.
- 588968e: `ConfirmDialog` with no `cancelLabel` now shows the catalogue's `common.cancel` instead of a hard-coded English `Cancel`. Under a host's `I18nProvider`, the Cancel button of the tender ledger's void, release and partial-refund dialogs, the order detail delete dialog and the discard pay-back dialog now follows the cashier's language. English is unchanged, and an explicit `cancelLabel` still wins.
- cc3b01b: `CustomerDisplaySettings` now reads its copy from the components catalogue through `useT`: 24 new `customer_display_settings.*` keys, plus the reused `common.cancel`, `common.status_offline`, `customer_display.check_code`, `customer_display.pair_error_network` and `customer_display.pair_error_server`. Under a host's `I18nProvider` the pairing flow, status lines, display states, the forget dialog and every pairing error follow the cashier's language. English is unchanged.
- c166862: A long customer name in the `CustomerDropdown` chip now truncates to one line when space is short: in a narrow cart column, or in a row beside other controls, such as v2's cart head with its add-customer +. The "Customer" label, the avatar and the address pin keep their size. Before, the name pushed the pin past the column's edge and under the controls beside it. The component's root now shrinks in a row host, so the host needs no extra class.
- 0857513: `aria-modal` now sits on Dialog and AlertDialog Content instead of their Overlay. The scrim `DialogContent` draws is no longer a Tab stop on the web, and the scrims `DialogContent` and `AlertDialogContent` draw are hidden from screen readers. Clicking the scrim still closes a Dialog.
- c2c3c80: The full-screen overlay under `DropdownMenuContent`, `SelectContent` and `ContextMenuContent` is now hidden from screen readers on the web as well as on native: it carries `aria-hidden`. react-native-web drops `accessibilityElementsHidden`, so before, a web screen reader could reach the overlay. The register closure sheet's decorative ✓ is hidden the same way.
- 06a1700: `MovementSheet` heads the amount with a question instead of "Amount (€)": "How much is leaving the drawer?" for a paid-out, WCPOS v2's wording, and its mirror "How much is going into the drawer?" for a paid-in. The field's currency adornment already shows the symbol. The question is also the field's accessible name, matching what `accessibilityLabelledBy` gave web screen readers. New catalogue keys: `register.amount_question_paid_in` and `register.amount_question_paid_out`.
- 74bbe9d: `MovementSheet` now reads the rest of its words from the components catalogue (`movement_sheet.*`, plus the shared `register.paid_in`, `paid_out` and `no_sale` titles): the title, the default reason chips, "Other…", the reason field, the four validation lines, and Record / Recording…. A host's `I18nProvider` translates them. A default reason chip records the label it shows, as a typed reason does, so a French till records "Fournisseur". Reasons passed in the `reasons` prop stay exactly as the host passes them. The English is unchanged, and the record-failure message (`errorText`) stays English for now.
- c8b0507: `OrderDetail`, `OrderDetailActions` and `OrderTable` read their words from the catalogue:

  - the detail's Items, Fees and tax-exemption labels and the not-sent line (`order_detail.*`), with Subtotal, Discount, Shipping, Tax and Total reusing `common.*`;
  - the action buttons and the delete confirmation (`order_detail_actions.*`, with Close and Receipt from `common.*`);
  - the table's sort-button, open-button and loading names (`order_table.*`, with the actions column from `common.actions`).

  The English is unchanged.

- e29dd9c: `OrderFilterBar` and `Calendar` read their words from the catalogue:

  - the filter pills' names, the search placeholders, the empty payment menu, the store menu's group labels, the Today, Yesterday and Date range pill labels, Done and Clear all (`order_filter_bar.*`, reusing `common.done` and `common.search_customers`);
  - the calendar's Previous month and Next month arrow names (`calendar.*`).

  The English is unchanged. Date text still formats in en-GB.

- 744df1c: `OrderStatusBadge` and `useStoreOrderColumns` read their words from the catalogue:

  - the status labels, such as Completed and On hold (`order_status.*`; Medusa's `canceled` shares `order_status.cancelled`, and an unknown status still shows its raw word);
  - the column headers, the "Filter orders by {name}" button names and the `ID: {id}` customer fallback (`store_order_columns.*`), with Date Created, Total and Guest reusing `common.*`.

  The English is unchanged.

- 4af4bbd: The overlays behind LinePopover, the catalogue's variation popover, TaxBasedOn and CustomerDropdown are hidden from screen readers and are no longer a Tab stop on the web, as the DropdownMenu, Select and ContextMenu overlays already are. A press outside still closes each popover.
- d9d25e6: `PrinterForm` now reads its words from the components catalogue: the row labels and their accessible names, the Network/Print Dialog/Bluetooth/USB connection choices, the Generic vendor, Automatic and the two receipt languages, the drawer pins, Find Printers, No printers found, Test Print, and the validation and printer-search errors (new `printer_form.*` keys, plus `common.name`, `common.cancel` and `common.save`). Under a host's `I18nProvider` these follow the cashier's language, and an error already on screen changes language with it. A refusal string returned by `onSave` is still shown exactly as given. Brand and protocol names (Epson, Star, ESC/POS, StarPRNT, Star Line) and the paper widths stay as they are. The English text is unchanged.
- d764845: `PrinterForm` lays each field out as a row: the label in a 128 px column with the control beside it, as WCPOS v2's Edit Printer dialog does. Its choice groups wrap when the dialog is narrow. Behaviour, labels and testIDs are unchanged; each row has a new `printer-form-row-<field>` testID.
- 473b761: `PrintingSettings` now reads its words from the components catalogue (new `printing_settings.*` keys, plus `common.edit` and `common.cancel`). This covers:

  - the Printers group;
  - the Print Dialog connection line;
  - the Default chip, Test Print and Edit;
  - the row menu and its accessible name;
  - the empty state, Add Printer and Having trouble?;
  - the template sections and their empty text;
  - the Auto and Unavailable printer labels;
  - the Thermal chip;
  - the routing selector's accessible name;
  - the delete dialog, whose Cancel is now translated too.

  Under a host's `I18nProvider` these follow the cashier's language. Printer names, template titles, addresses, Epson, Star and HTML stay as given. The English text is unchanged.

- 99731ec: `RecountSheet` and `ClosureSheet` now read their words from the components catalogue (`recount_sheet.*`, `closure_sheet.*`, plus shared `register_count`, `closure_panel`, `register_panel` and `common` keys), so a host's `I18nProvider` translates them. A recount's error message, including each store refusal, now follows a language change while it is showing. The English is unchanged. Tender names, variance words, the store's tax and refund notes, and the closure's own values (approver, note, number) stay as they were.
- f1a7848: `RefundForm`, `RefundModal` and `RefundNeedsAdminNotice` read their words from the catalogue:

  - the form's headings, field labels and hints, its validation messages, the destination choices, and the submit, confirm and cash-step lines (`refund_form.*`), with Total, Product, Price, Shipping and Cancel reusing `common.*`;
  - the modal's title and its close button's name (`refund_modal.*`);
  - the notice's Check again button (`refund_needs_admin.check_again`).

  The English and every amount are unchanged. Price-parsing messages from the price form and the needs-admin lead line from `@tallyui/pos` stay English for now.

- 62f5465: `RegisterCount`, `SwitchConfirm`, `RegisterOpenClose` and `RegisterSummary` now read their words from the catalogue (`register_count.*`, `switch_confirm.*`, `register_open_close.*`, `register_summary.*`, `common.close_register`), so a locale catalogue translates the count, close and switch screens. English is unchanged except `RegisterSummary`'s count line, which is now a proper plural: one row reads "1 transaction", not "1 transactions". `APPROVAL_REQUIRED_TEXT`, `varianceWord`, `tenderLabel` and `countLine` stay English for now.
- 3bfc504: The register's shared words now come from the components catalogue:

  - the tender names Cash and Card, through `common.cash` and the new `register_count.tender_card`;
  - the variance words exact, short and over, through `register_count.exact` and the new `register_count.variance_short` and `register_count.variance_over`;
  - the manager-approval refusal, through the new `register_count.approval_required`.

  Under a host's `I18nProvider` these words follow the cashier's language in `RegisterCount`, `RegisterPanel`, the side sheet's other-tenders lines, `RecountSheet`, `ClosureSheet`, `HandoverSlip`, `ClosurePanel` and `ClosureList`. Tender methods other than cash and card still show their key, title-cased.

  The exported `tenderLabel` and `APPROVAL_REQUIRED_TEXT` are unchanged and stay English for hosts. The English text is unchanged.

- 3a8763f: `RegisterPanel`, the register side sheet, `RegisterColumn` and `RegisterBar` now read their words from the components catalogue (`register_panel.*`, `register_side.*`, `register_column.*`, `register_bar.*`, and the shared `register.paid_in`, `register.paid_out`, `register.no_sale` and `common.close_register`), so a host's `I18nProvider` translates them. The English is unchanged. The internal `describeSession` helper now takes the translate function as its first argument. Tender names, the register bar pill, error text, the movement sheet's labels and reasons, and the clock format stay English for now.
- 3f855db: `RegisterPicker`: each register is now a `ListRow`, WCPOS v2's flush 56 pt row with a hairline, instead of a ghost button inside the card. Testids, `onPick`, the status line and the chevron are unchanged.
- e7cbf42: A reopened card hold keeps its Release payment button when the till refuses the release for a reason that a second press can get past:

  - the till couldn't save the release;
  - the register is closing;
  - the sale is still saving.

  Before, the button disappeared while the message said "Press Release payment again". Every other refusal still hides the button and leaves Cancel payment, because another press could not succeed: an unconfirmed release, a closed session, or a locked leg.

- 06f7dd1: `SalesCardPanel` now reads its words from the components catalogue: titles, column heads, total labels, the "Unknown", "Cash", "Unpaid" and Yes/No cells, the loading lines, the print error, the counted status and the Close, Export CSV and Print report buttons. Most keys are new `card_panel.*` keys; the rest reuse `sales_cards.*` and `common.*` keys. Under a host's `I18nProvider`, the panel's table follows the cashier's language on screen, in the printout and in the exported CSV. Column keys, raw values (`yes`/`no`, numbers) and the CSV file name stay the same. `orders_checklist.left_out` and `orders_checklist.more` are now plural pairs. The English text is unchanged.
- 8b0b6b6: `SalesCards` reads its words from the catalogue as `sales_cards.*` keys:

  - the nine card names, which are also each card's open-button name;
  - the empty lines and the Orders, Taxes and Refunds stat labels;
  - the cost-missing line;
  - the "N order(s)" and "N sold" notes, as plural pairs;
  - the tax "on …" note and the "Other" legend row;
  - the Unpaid, Unknown, Uncategorised, In store, Online and Tax fallbacks.

  `SalesCardPanel` passes its translator to the shared row labels, so the panel's rows show the same translated fallbacks; the panel's own headings are a later change. The English is unchanged.

- a76c2a9: `SalesHero`, `SalesFiltersBar` and `DateRangeMenu` read their words from the catalogue:

  - `hero.*`: the companions, the comparison lines (`vs last {weekday}`) and the "No comparison" label;
  - `filters_bar.*`: Everyone and All registers;
  - `date_range.*`: the presets, Custom range, the heading and the hint;
  - `common.done` for the period menu's Done button.

  The English is unchanged. Day, month and weekday names are still formatted in `en-GB`; following the app's locale is a later change.

- 824d9cf: `SessionCard` names a counting session **Counting** with an amber dot instead of always reading "● Open". The title line draws the shared status dot (`statusDotVariants`: green Open, amber Counting) beside a base-size word from the catalogue keys `register.status_open` and `register.status_counting`.
- 7651da7: `SessionCard` and the Sales panel's orders tick list read their words from the catalogue:

  - `session_card.*`: Expected, Print X-report, the print error, the "since …" line with its Cashier fallback, and the sale count as a plural pair;
  - `orders_checklist.*`: the tick names, All orders, "N left out", the empty line and "and N more".

  The English is unchanged.

- 6d242df: The barcode scanning settings' Sound section (`BarcodeSoundSection`, shown through `BarcodeScanningSettings`'s `sound` prop) now reads its words from the components catalogue through the new `barcode_sound.*` keys. This covers:

  - the Sound heading and the "Play a sound on scan" switch;
  - the theme list, with the Classic, Checkout and Soft names and descriptions;
  - the preview buttons;
  - the volume label;
  - the success, failure and vibration switches.

  Under a host's `I18nProvider` these follow the cashier's language, both as visible text and as accessible names. The English text is unchanged.

- 803457d: `TaxCalculationSettings` now reads its words from the components catalogue through the new `tax_settings.*` keys. This covers:

  - the Calculation heading;
  - the "Calculate tax based on" row and its three address options;
  - the "Select tax based on" placeholder;
  - the three read-only rows, with their Yes/No values, "Based on cart items" and the Standard class;
  - "Set in WooCommerce".

  Under a host's `I18nProvider` these follow the cashier's language. Shipping tax class names other than Standard come from the store and are shown as before. The English text is unchanged.

- a7f5a38: A slot given `0`, `''` or `false` (for example from a host's `count && <X />`) now draws nothing, exactly like `null`.

  Before this change:

  - a bare `0` was rendered inside the slot's View, so the web showed a stray "0" and native threw ("Text strings must be rendered within a <Text>");
  - `''` only made react-native-web log a warning;
  - `false` drew an empty wrapper in `NavDrawer`'s footer.

  Slots covered:

  - `CartPanel`: `header`, `footer`, `afterItems`, `emptyState`
  - `OrderSummary`: `header`, `footer`
  - `PaymentMethodCard`: `icon`
  - `ReceiptPreview`: `headerSlot`, `footerSlot`
  - `CheckoutLayout`, `POSLayout` and `SettingsLayout`: `headerSlot`
  - `OrderDetail`: `customerSlot`, `paymentSlot`, `footerSlot`, `metaAccessory`
  - `OrderList`: `headerSlot`, `emptyState`
  - `ProductGrid`: `searchSlot`, `filterSlot`, `footerSlot`, `emptyState`
  - `ProductList`: `searchSlot`, `filterSlot`, `emptyState`
  - `ProductTable`: `searchSlot`, `filterSlot` (both placements), `emptyState`
  - `RegisterOpenClose`: `cashCountSlot`, `notesSlot`
  - `Catalogue`: `searchAccessory`, `rowsSlot`, `footer` (`0` is now refused as well)
  - `NavDrawer`: `footer`
  - `ConfirmDialog`: `description`

- 259d09d: TenderPane's method tiles drop to three a row when the measured tile grid is too narrow for five tiles of at least 96 px, as in the checkout column of a 768 px tablet. The window rule (three on a phone) still applies and decides the first render. #2180.
- Updated dependencies [0857513]
- Updated dependencies [d70cad4]
- Updated dependencies [1820788]
- Updated dependencies [e4c2205]
- Updated dependencies [722b1cb]
  - @tallyui/primitives@6.25.0
  - @tallyui/pos@6.25.0
  - @tallyui/core@6.25.0
  - @tallyui/theme@6.25.0

## 6.24.0

### Minor Changes

- 350bae8: `Catalogue` takes a new `tileLayout` prop, `'card' | 'poster'`, default `'card'`. With `'poster'`, each grid product tile is drawn as v2's poster tile:

  - a square picture as wide as the tile; a product with no image shows its initial on a tinted square, so every tile in a row is the same height;
  - the words the `tileFields` prop picks, over the picture's foot;
  - the price, bold in the foreground colour.

  The loading skeleton draws square tiles to match. The drill's variant tiles, the table view and the default card are unchanged.

- 21ac3c8: `ClosurePanel` takes an optional `onPrint`. With it, the footer shows **Print closure** between Close and Recount…, as WCPOS v2's closure panel does. The button stays enabled offline and reads "Printing…" while the print runs. A `false` result shows "Printing failed. Try again." above the footer; a throw shows the error's message. Without `onPrint` the panel is unchanged, so an app that kept `ClosureSheet` only for its reprint can now open `ClosurePanel` alone.
- 81b6eae: `OrderFilterBar` takes a new `pillIcon` prop, `(pill: OrderFilterPill) => ReactElement | null`. The element it returns is drawn before that pill's label. A TallyUI icon takes the label's colour, primary when the pill is set; an icon from another set keeps its own colour. The icon is hidden from screen readers. Without `pillIcon`, the pills look as before. `OrderFilterPill` is a new exported type: `'status' | 'paymentMethod' | 'customer' | 'cashier' | 'store' | 'register' | 'date'`. This matches `ProductFilterBar`'s `chipIcon`.
- 2806b5e: Add `PaidHeadline`, the large headline once nothing is due: the change, or Paid in full, with a line listing the tenders when more than one paid. Amounts arrive formatted from the caller. `TenderPane` now renders it, keeping the `tender-change` and `tender-paid-in-full` test IDs, and adds `tender-paid-tenders` for a split tender.
- d6c4f6d: `PrinterForm` takes two new optional props.

  - `connections` sets which connection kinds the form offers: Network, Print Dialog, Bluetooth or USB. They are always drawn in that order. The default is Network and Print Dialog, as before. When editing a printer, its own connection is always offered.
  - `onDiscover` adds a Find Printers button under Address. The form calls it during the press, so a Web Bluetooth or WebUSB chooser can open from it. Choosing a found printer fills in Address, Port (network only), Vendor, and Name if Name is empty.

  The new types `PrinterConnection` and `DiscoveredPrinter` are exported.

- a0567b9: The Sales room's Refunds card now opens a panel, as the other cards do. `SalesCardPanel` takes `card="refunds"` and lists the period's refunds under Order, Time, Reason and Amount, with a Refunded total row. Export CSV names the file `sales-refunds-<from>-<to>.csv`. A new `refundTime` prop words each refund's time in the store's zone; without it the time reads Unknown.

  To feed it, `salesFigures` now sets `figures.refunds.rows`, the period's dated refunds in the order given. `ReportRefund` gains an optional `reason`, and `useStoreRefundsInRange` carries a store refund's reason through when it is not blank. Figures a host builds itself without `rows` show no refund rows, but the Refunded total still reads `amountMinor`. Refunds made at the till now carry their reason too: `reportRefundFromPosRefund` copies the refund's reason when it is not blank.

  Hosts choose which cards open a panel: add `'refunds'` to that list to show it. `SalesPanelId` now includes `'refunds'`, so a host with a `Record<SalesPanelId, …>` map (of panel titles, for example) needs a `refunds` entry to compile.

- 4f8d6af: `SelectContent` and `ContextMenuContent` now close on a press outside the list, as `DropdownMenuContent` does and as anchored menus do in WCPOS v2.

  - **Overlay:** each one renders a transparent overlay under the list by default. The first press outside only closes the list; it does not reach the control underneath. A Select or ContextMenu inside a Dialog closes and leaves the Dialog open.
  - **New props:** pass `overlay={false}` to let presses through, and `overlayTestID` to name the overlay.
  - **Escape:** the `ContextMenu` primitive's `Content` and `SubContent` now close on Escape, one layer at a time. `Content` honours `onEscapeKeyDown`, so calling `preventDefault()` keeps it open.

- 17e8fd6: TenderPane: once nothing is due and before the sale completes, a large headline shows under the caption. It reads the change (testID `tender-change`, now `text-4xl` and placed above `tender-paid`), or Paid in full (new testID `tender-paid-in-full`) when there is no change. No "Change 0.00" is shown. Paid in full is left out while a pay-back or Refund due line shows. While a balance remains, the change line keeps its old size and place (#1955).
- dc60e9c: `TenderPane` and `Tender` take `completeOnPaid` (default `false`), WCPOS v2's one-step checkout. When a leg the pane records leaves nothing due, the pane calls `sale.complete()` once. A refused or failed complete keeps every leg and shows Retry with the reason; Retry only calls `sale.complete()` again. Voiding or declining the leg that armed it cancels the automatic complete.
- cd5c937: `TenderPane` and `Tender` take `legNote`, passed to the payments ledger, the same as Cart's `tenderLedger.legNote`. While `offline`, the pane now shows "Offline" beside Split. A new `settlesLater(method)` prop picks each method tile's offline line: `true` gives WCPOS v2's "Sent when back online" and "Store may refuse", `false` gives "Needs a connection". Without `settlesLater`, every tile keeps today's "Offline" line. All of it is advisory: no tile or Take is disabled.
- 39e59ba: `CustomerDisplaySettings` no longer shows a pairing display's check code on the till, so the cashier can't confirm by glancing at two matching numbers. Each display asking to pair now has a **Check code** field, and the cashier types the code the display shows. Confirm stays disabled until the field has text. A matching code (spaces ignored) calls `onConfirm(claimId)`. A code that does not match calls `onDecline(claimId)` for that display, empties the field and says the display was refused. The refusal notice is marked as an alert (`accessibilityRole="alert"`). Each field is named for its display ("Check code for Counter"), and Enter in the field checks the code as Confirm does. The props are unchanged, so apps need no code change. Tests that drive pairing do need one: the till's `check-<claimId>` text is gone, a new `check-input-<claimId>` field takes its place, and Confirm is disabled until the code is typed there. A test that read the code from `check-<claimId>` should now read it on the display and type it into `check-input-<claimId>` before pressing Confirm. A selector on the `^check-` prefix now finds the field. `CustomerDisplayPairing`'s waiting screen now reads "The cashier types this code on the till to confirm."

### Patch Changes

- 09523dc: On web, Escape now closes an open `AlertDialog`, and so every `ConfirmDialog`, by calling `onOpenChange(false)` as Cancel does (an `onPress` on `AlertDialog.Cancel` does not run). An open AlertDialog joins the shared layer stack, so one Escape closes only the top layer. Escape on a Select inside an AlertDialog still closes only the Select, and the next Escape now closes the AlertDialog. Escape on a ConfirmDialog opened over a Dialog closes the ConfirmDialog; before this change it closed the Dialog underneath. `AlertDialog.Content` takes `onEscapeKeyDown`, as `Dialog.Content` does: call `event.preventDefault()` to keep it open. A press outside still never dismisses an AlertDialog. Native is unchanged.
- c5a102e: The tender reducer now clears an even or fixed split plan once it has no legs left: its last leg is taken (even while a balance is still due), or the balance reaches 0 first. Reopening Split then offers Pick items again instead of a plan with nothing left to pay (#2050). An items plan is kept as before. A void or declined leg after that no longer brings the plan back: the entry pre-types the balance, which equals the plan's last share when one leg is voided.
- 77cccf6: The product catalogue, category browse, product filter bar, view toggle, category nav, category tile and filter pills now read their text through `I18nProvider`, so a translation catalogue reaches them. The English is unchanged. The catalogue's loading skeleton shows under any language.
- 32237d5: ResizableSplit and CartLineStrip build their drag responder once instead of on every render. On the web, dragging the ResizableSplit handle across pane text no longer selects that text. A host `style` can no longer override ResizableSplit's `direction`.
- Updated dependencies [09523dc]
- Updated dependencies [efaf122]
- Updated dependencies [c5a102e]
- Updated dependencies [3e540ec]
- Updated dependencies [9bead19]
- Updated dependencies [c74847a]
- Updated dependencies [a0567b9]
- Updated dependencies [4f8d6af]
- Updated dependencies [0e372f7]
- Updated dependencies [73afdd1]
- Updated dependencies [9bbf49a]
- Updated dependencies [52b19b4]
  - @tallyui/primitives@6.24.0
  - @tallyui/core@6.24.0
  - @tallyui/pos@6.24.0
  - @tallyui/theme@6.24.0

## 6.23.1

### Patch Changes

- f190690: On web, Space now presses more focused controls (#2073, #2070):

  - **Primitives:** the Select trigger opens, and the DropdownMenu and ContextMenu sub-menu triggers open their sub menu.
  - **Components:** the PosLayout tabs, the ViewToggle segments, the CategoryNav chips, the CartFoot ⋮ menu items, the CustomerPicker Guest row, the OpenSaleTabs tabs and New order tab, the ChargeForm switches, the StoreSettingsChoiceScreen options, and the SalesHero and SalesFiltersBar options.

  A consumer's own `onKeyDown` on a primitive now runs before the built-in Space handler, and stops it by calling `preventDefault()`. Before this, the consumer's handler replaced the built-in one. A Space keypress that something else already default-prevented no longer presses.

- Updated dependencies [f190690]
- Updated dependencies [66d0dc4]
- Updated dependencies [3eb2d9e]
  - @tallyui/primitives@6.23.1
  - @tallyui/core@6.23.1
  - @tallyui/pos@6.23.1
  - @tallyui/theme@6.23.1

## 6.23.0

### Minor Changes

- 403d316: Every `DropdownMenuContent` now closes on a press outside the menu, as anchored menus do in WCPOS v2. The transparent overlay from #2025 is now on by default, not only when `overlayTestID` is passed. This covers the printer row and barcode source menus in settings, which used to stay open. The first press outside only closes the menu: it does not reach the control underneath. A menu inside a Dialog closes and leaves the Dialog open. Pass `overlay={false}` to keep the old pass-through behaviour. `overlayTestID` now only names the overlay.

### Patch Changes

- 8e95ca9: `ProductTable` without the add column: Space on a focused row selects it again, as Enter does, and does not scroll the page or the table. This regressed in 6.21.0 (#2043) when the row became `role="row"`, because react-native-web treats Space as a press only on button-like elements. On iOS and Android these rows are now announced as buttons. With the add column nothing changes: the row is a pointer target only, and the + is the keyboard and screen-reader way in.
  - @tallyui/core@6.23.0
  - @tallyui/pos@6.23.0
  - @tallyui/primitives@6.23.0
  - @tallyui/theme@6.23.0

## 6.22.0

### Minor Changes

- 263a9de: Cart and line-editing copy reads through the i18n catalogue (ADR-102 point 7, slice 3): CartBar, Cart, CartTotal, CartLineStrip, CartNoteInput, LinePopover and LineRecordEditor take their labels, buttons and accessibility labels from `components.json`, reusing WCPOS v2's keys where v2 has the string (`common.edit_2`, `common.remove_2`, `common.subtotal`, …). English is unchanged. `CartNoteInput`'s `label` prop no longer has a string default; with no label it renders the catalogue's `common.customer_note`.

### Patch Changes

- 7c48cdd: Search fields now have an accessible name (#2040). `SearchInput` used to point `aria-labelledby` at its icon, which has no text, so a search field without a caller-side workaround was announced with no name. It is now named by `aria-label`, else `accessibilityLabel`, else its placeholder. The `DropdownMenu` overlay also sets `focusable={false}` explicitly, as other overlay rows do (#2042); its `tabIndex={-1}` already kept it out of Android focus on React Native 0.81.
- Updated dependencies [03731a7]
  - @tallyui/pos@6.22.0
  - @tallyui/core@6.22.0
  - @tallyui/primitives@6.22.0
  - @tallyui/theme@6.22.0

## 6.21.0

### Minor Changes

- 703742b: TenderPane and Tender take `pickList`: v2's phone Pay by item. While Split is open, Pick items swaps the keypad for the host's pick list (Cart with useTender's picker) and Back to keypad returns; greyed out while the sale has a return line.

### Patch Changes

- 539014e: Combobox: a pointerdown outside the open list closes it on web, as v2's popover does (the press still lands). DiscountForm's Coupon tab: Enter in the search applies the typed code.
- 780b43d: Pick items is a plain button (no aria-pressed against its flipping label); a false pickList is no list; the reader line stays in the pick view; on a sale with a return line useTender's picker is off, so the tablet bill shows no steppers, as in v2.
- 3c4cb15: ProductTable: pressable rows keep role row (no button wrapping the cells); with the add column the row is a pointer target only and the add button is the way in. CustomersList and ProductTable pointer-only rows set focusable={false} for Android.
- Updated dependencies [539014e]
- Updated dependencies [aae1897]
  - @tallyui/primitives@6.21.0
  - @tallyui/pos@6.21.0
  - @tallyui/core@6.21.0
  - @tallyui/theme@6.21.0

## 6.20.0

### Minor Changes

- dd5c1e3: `BarcodeScanningSettings` takes an optional `test.onOpenTroubleshooting`: when given, WCPOS v2's "Troubleshooting guide" link is drawn at the foot of the Barcode Scanning Test and pressing it calls the callback (#1974).
- 5a7727b: `Catalogue` takes optional `codePrefix` and `codeSuffix` props, as WCPOS v2's Barcode Scanner Prefix and Suffix: Enter's barcode / SKU lookup (and `minCodeLength` and `onCodeMiss`) uses the text with them removed from its ends (#1946).
- dd5c1e3: `CustomersList` draws its rows in v2's bordered, rounded card, with a "Showing N of M" caption under it from the new `total` prop.
- c58ed46: CustomersList: the search field is v2's SearchInput with a magnifier, capped at 640 px, and `actions` now sits at the row's right end (it was before the field).
- dd5c1e3: `CustomersList` draws WCPOS v2's customers table (avatar, first and last name, email, the whole billing address and date created) when it is at least 768 wide; new `layout` and `formatCreated` props.
- dd5c1e3: `CartLineStrip`, WCPOS v2's Edit and Remove strip under a cart row, is exported with its `CartLineStripProps` type, so an app that builds its own cart rows can use it (#1950).
- dd5c1e3: `useRowKeyboard` and its `RowKeyboard` return type are exported, so a host's own list can give its rows ↑/↓ focus and Enter to open, as `OrderTable` does.
- a8569e8: ProductFilterBar's `chipMenu` / `groupMenu` (and Catalogue's `filterChipMenu` / `filterGroupMenu`) give a filter chip v2's long-press and right-click menu, with the host's own items (`FilterChipMenuItem`).
- dd5c1e3: Coupon refusals now carry a code: `sale.applyCouponDetailed(code)` resolves to `{ refusal, code?, params? }` (the same English `applyCoupon` gives), and DiscountForm's `onApplyCoupon` may resolve that object, so the Coupon tab shows a coded refusal in the locale's words (ADR-102). The English Coupon-tab wording for coded refusals now follows WCPOS v2's.
- dd5c1e3: `ChevronLeftIcon` is exported, and the new `ExternalLinkIcon` draws a box with an arrow out of its corner under the icon name `openExternal` (mapped in the tabler, hugeicons and phosphor sets as in WCPOS v2).
- dd5c1e3: `JsonTree` takes `copyOnHover`, which hides each copy button on web until its line is hovered or the button is focused, as WCPOS v2's JSON tab.
- dd5c1e3: `OrderNoteSheet` takes an optional `json`: when given, the sheet's fields sit under WCPOS v2's Form / JSON tabs (`RecordTabs`, testID `order-note-tabs`), with Close below the tabs; without it the sheet is unchanged. `Cart`'s `noteSheet` gains `json?: boolean`, which shows `sale.order` in that JSON tab.
- dd5c1e3: `OrderNoteSheet` takes an optional `onPrint`, and `Cart`'s `noteSheet` forwards it: WCPOS v2's Order details draws Print beside Close, and Print closes the sheet before calling `onPrint`.
- dd5c1e3: The till product columns show stock as the stock status badge, both under the name and in the Stock column, so Out of Stock and On Backorder show and untracked stock reads In Stock. A Categories column, off by default, joins the category names and sorts by them; `TABLE_COLUMN_CHOICES` gains `category` (a stored value without it reads `category: false`), and `CatalogueSettingsForm` gets its switch.
- dd5c1e3: `ProductEditSheet` edits one product or variant from the till: name, prices, SKU, stock, categories, status and custom fields, each saved on its own through `useProductEdit`, with a confirmation before a status that takes the product off the till and the stored document in a JSON tab.
- dd5c1e3: `RecordTabs` takes `copyOnHover`, default `true`, and passes it to the JSON tab's `JsonTree`, so its copy buttons show on web only while their line is hovered or focused, as WCPOS v2's JSON tab.
- dd5c1e3: RefundForm's `remainderShareMinor`: in own-payment-only mode, the emptying refund adds the store's remainder share to the total it shows and sends (#2026).
- dd5c1e3: `RefundForm` and `RefundModal` take `originalMethod.only`: the refund goes to the order's own payment alone, with no cash option and no cash rounding, and it cannot be confirmed when that payment is unavailable; an order with cash rounding is refused in that mode.
- 7c71bbb: ResizableSplit: v2's draggable two-pane divider, with a host-persisted ratio (#2023)
- dd5c1e3: `SwitchConfirm` takes `layout="footer"`, which lays its buttons out like WCPOS v2's `AlertDialogFooter` (#1968).
- dd5c1e3: `OrderSyncNotices` takes an optional `retryLabel`, so its store-configuration and update-unsendable notices name the resend button the app really shows, or none (`null`); `OrdersList` passes `null` on rows that draw no Retry (#1962).

### Patch Changes

- 1bb8259: Catalogue: when Enter's scanner prefix or suffix came off and nothing was selected, the search shows the code without them (#2024).
- dd5c1e3: `CheckoutTitle` bolds only the order reference and draws the customer, date and time at normal weight, as in WCPOS v2.
- dd5c1e3: `CustomerDisplaySettings` shows the "Pair a display" group before "Paired displays", and its pairing button reads "Generate pairing code", as in WCPOS v2 (#1973).
- dd5c1e3: `CustomersList` and `CustomerSelect` call `onEndReached` once when their rows do not fill the list, so a first page that fits the view no longer stops the next page from loading (#1881).
- dd5c1e3: The centred `DialogContent` and `AlertDialogContent` now sit in a full-screen flex wrapper with an 8 px inset, as in WCPOS v2, instead of being placed with `fixed` and a translate, so a phone keeps a margin around the panel.
- dd5c1e3: DiscountForm's dialog Coupon tab now follows v2's Add Discount sheet. It has a 128 px Coupon key column and a chevron on the picker. The dialog body fills its host's height, which puts a bordered footer at the bottom of a full-height sheet. The dialog's submit button now reads "Add Discount", and the tab, picker, footer and coupon-error labels come from the catalogue ("Discount value", "Discount kind", "Remove discount" and parseDiscount's errors stay literal, #2014). ToggleGroup's `attached` look changes to a `rounded-lg` card-filled group with `border-border` dividers and an accent hover on unselected items.
- dd5c1e3: New `selected` and `selected-foreground` colour tokens (WCPOS v2's segmented-control selection). `ToggleGroup attached` now draws v2's SegmentedControl: equal `flex-1` halves, the pressed item filled `bg-selected` with `text-selected-foreground`, the others `text-muted-foreground`; Add Discount's Quick discount / Coupon tabs use it (#1876). Apps with their own theme variants add `--color-selected` and `--color-selected-foreground` to each variant.
- dd5c1e3: On web, an icon with no `color` now draws in its TextClassContext's or its own text class, else `text-foreground`, as on native, instead of the browser's default black. NavButton and the Cart's empty icon now pass their colour to the slot icon through the context, and ToneDisc gives its glyph the tone's class; on native too, where these three icons drew in the foreground before, they now take the rail tint, the muted grey and the tone colour. An icon in app code that relied on a parent element's CSS colour must now set its own `className`.
- dd5c1e3: `JsonTree`'s `copyOnHover` hides its copy buttons only on devices that can hover (a new `can-hover` variant in the theme's tokens), so touch-only web browsers always show them.
- dd5c1e3: `LinePopover`'s price and quantity triggers now rest as WCPOS v2's quiet price cell does, borderless with a wash on hover and press, so the cashier can see they are pressable (#1948).
- dd5c1e3: `OrderNoteSheet` ends its custom fields with WCPOS v2's "Hidden fields · N fields" row when the order has private (`_`) meta; Show opens those keys and values read-only beneath it.
- dd5c1e3: `Catalogue`'s drill-in parent tile now shows the tapped product tile's own words (price, SKU, barcode, categories and stock, as the Tile Fields have them), not only the title, as WCPOS v2's parent tile does (#1947).
- dd5c1e3: `usePosProductColumns(options?, traits?)` takes the product traits as an optional second argument, so the till columns read the same filtered traits an app gives `Catalogue` (for example with private categories left out) instead of the provider's unfiltered ones.
- dd5c1e3: `RefundForm` shows each line's unit price with tax in a Price column between Product and Qty, from the sold figures when the line carries them.
- 856b3fa: `RefundForm`: an own-payment-only emptying refund that carries a `remainderShareMinor` now passes no `extra.tax`, so the Z flags that refund's tax as partial instead of recording a tax that ignores the share (#2029).
- dd5c1e3: `RegisterCount` shows the count's result as v2's box: an Expected row, then a tinted Short / Over / Exact band with the unsigned amount, in place of the one-line variance text.
- dd5c1e3: `SelectItem` draws a check in its leading slot on the chosen option, as WCPOS v2's choice lists do.
- dd5c1e3: `StoreSettingsChoiceScreen` accepts `title={null}` to hide its heading, for a host that already shows the same words in its own header.
- dd5c1e3: `ToastClose` hides its ✕ until hover only on web devices that can hover, so touch-only web and native always show it (#2004).
- dd5c1e3: A server-terminal `unknown_payment` answer, and a `declined` answer to a cancel, no longer release a held leg (#1944). The leg stays held: the void reports `ok: false`, Check payment and collect report the payment state as unknown and keep the payment intent. After checking with the card provider, the cashier releases the leg by hand with Release payment, which asks for confirmation and names the payment intent.
- Updated dependencies [dd5c1e3]
- Updated dependencies [dd5c1e3]
- Updated dependencies [dd5c1e3]
- Updated dependencies [dd5c1e3]
- Updated dependencies [dd5c1e3]
- Updated dependencies [dd5c1e3]
  - @tallyui/theme@6.20.0
  - @tallyui/pos@6.20.0
  - @tallyui/core@6.20.0
  - @tallyui/primitives@6.20.0

## 6.19.0

### Minor Changes

- 95b781e: `@tallyui/pos` adds the per-device app setting `catalogue.tableColumns` (`DEFAULT_CATALOGUE_TABLE_COLUMNS`, v2's table columns and lines under the name), which passes straight to `usePosProductColumns`.
  `CatalogueSettingsForm` gains a Columns section, drawn with `onTableColumnsChange`: switches for the SKU, Barcode, Type and Stock columns and for the Stock, SKU, Barcode and Categories lines under the product name; Restore Default Settings also restores them.
- eefc627: Receipts print the customer's Tax IDs under the customer. `ReceiptData.header.customerTaxIds` carries them with a resolved label (the ID's own label, else the built-in label for its type, else "Tax ID"), present only when the sale's customer has at least one; the Standard receipt, the thermal and HTML templates, ESC/POS and the WCPOS receipt data print them. A reprint of the till's stored order prints the same IDs, including when they were never sent to the store. The customer display is not sent the tax IDs.
- 3eca945: `CustomerDropdown` and `AddressEditor` take `disabledReason`: it blocks adding and editing an address, with the reason as tooltip and accessibility hint, while Remove stays reachable so the address can always be cleared. `ShippingAddressFields` takes `disabled`. The `ADDRESS_ZONE_UNKNOWN` copy now tells the cashier to remove any payment entered before clearing the address, since Clear is refused while a payment is entered.

### Patch Changes

- Updated dependencies [95b781e]
- Updated dependencies [eefc627]
- Updated dependencies [e65402e]
- Updated dependencies [1e9ae2f]
- Updated dependencies [3eca945]
  - @tallyui/pos@6.19.0
  - @tallyui/core@6.19.0
  - @tallyui/primitives@6.19.0
  - @tallyui/theme@6.19.0

## 6.18.0

### Minor Changes

- 1c688cb: Add `posProductColumns` and `usePosProductColumns` for WCPOS v2's till product columns, with configurable visibility and lines under the name. Catalogue's table view now accepts a `columns` prop and uses each column's sort value when available; omitting it keeps the existing trait columns.
- b2fe9ed: Cashiers can cancel a card hold on a reopened refused sale. A provider-confirmed cancellation removes the leg from the refused sale’s Z and drawer figures and marks the draft payment as cancelled.

### Patch Changes

- 4e4b506: Filter pills (ProductFilterBar and OrderFilterBar) now draw their web focus ring on the rounded pill, inset, while the pill's trigger has focus. Before, the trigger drew its own square ring, and the bar's horizontal scroll clipped it to two bars, one on each side. A selected pill's Remove button keeps its own focus outline and no longer rings the pill, and the date pill no longer shows a square browser outline inside the ring.
- Updated dependencies [a70de2e]
- Updated dependencies [5a69072]
- Updated dependencies [955a25a]
- Updated dependencies [b2fe9ed]
- Updated dependencies [95d3ce8]
- Updated dependencies [8e1ae41]
- Updated dependencies [1d801ac]
- Updated dependencies [dd4358d]
- Updated dependencies [18647be]
  - @tallyui/pos@6.18.0
  - @tallyui/core@6.18.0
  - @tallyui/primitives@6.18.0
  - @tallyui/theme@6.18.0

## 6.17.0

### Minor Changes

- 6c5229f: For a paid reopened sale whose unavailable items require discarding it, `closeSale()` now refuses and asks for a pay-back. Use `discardPayBack()` to preview the full pay-back and `discardAndPayBack()` to record it on the refused original through the new `orders` option before clearing the sale. The discarded original leaves the Z and drawer expectation, while its owed card refunds stay listed (#1895).

  Cart and Tender offer a “Discard and pay back” button with a confirmation listing each amount to return, and the host-placed `PaidBackToast` keeps terminal refund instructions visible until dismissed.

### Patch Changes

- Updated dependencies [6c5229f]
  - @tallyui/pos@6.17.0
  - @tallyui/core@6.17.0
  - @tallyui/primitives@6.17.0
  - @tallyui/theme@6.17.0

## 6.16.1

### Patch Changes

- ce9e8ff: Cancel payment on a held server card leg now voids the leg locally only when the provider confirms the cancel. A refused, failed or empty answer keeps the leg held and capture-barred, and shows "The reader couldn't void it: {reason}" under the leg; pressing Cancel payment again sends one new cancel (#1889).

  A held leg with a payment intent in a view with no payment driver (no `drivers`, as in Cart's `tenderLedger`, or a driver without `void`) is no longer voided locally: it stays held and shows "The reader couldn't void it: void_unsupported", and is resolved from the Tender view with drivers. Only a held leg with no payment intent still voids locally. Check payment now clears the leg's held error.

- Updated dependencies [7cc8ccd]
  - @tallyui/pos@6.16.1
  - @tallyui/core@6.16.1
  - @tallyui/primitives@6.16.1
  - @tallyui/theme@6.16.1

## 6.16.0

### Minor Changes

- 90562a5: `CashierSheet` gains `showHeaderClose` (v2's header ✕), `drawer.opener` is optional (the opener line has no "by" and no avatar when it is unknown), and Sign out is drawn outline-destructive on the left from 640 px, with Close on the right, as v2 and the `showClose` doc describe.
- df406cb: CategoryTile gains `tintKey` (one of six new `tile-tint` theme colours, picked from the key as WCPOS v2 does) and `filled` (a solid primary tile). CategoryBrowse tints each category by its id and fills All products; Catalogue's level-parent tile follows.
- 8c79764: CustomerForm and CustomerEditor take an opt-in `taxIds` section (#1792).
- 0d8f0ca: ProductFilterBar takes `groupIcon` (an app glyph before a `termGroups` pill's label, keyed by group id); Catalogue passes it as `filterGroupIcon`.
- 4faada4: Text inputs (InputField, Textarea, the combobox search and every form field) now draw the chosen type set's face, as Text does: the numbers face for `tabular-nums`, none for an explicit `font-mono`/`font-sans`/`font-serif`, and the caller's `style` last. Without a FontProvider, nothing changes (#1581).
- f4e2184: `MovementSheet` takes `keypad` to show v2's Pay in / Pay out keypad, which edits the same amount as the typed field. The decimal key appears only for currencies with decimal places, uses the store's decimal separator, and the keypad refuses digits beyond the currency's precision. `RegisterPanel` passes this option through as `movementKeypad`. Without it, nothing changes.
- 17d8b21: `OrderDetail` now accepts `{ text, emphasis }` meta parts: `emphasis: true` draws the text in the foreground colour, as v2 draws the store name. The new `metaAccessory` is drawn at the end of the meta line, as with v2's POS source badge. Plain strings render as before.
- 883f799: Add an optional `attached` prop to `ToggleGroup` for joined segments with dividers and a muted, semibold selection.

### Patch Changes

- b623fdd: The customer display shows a reopened sale's pay-back lines instead of change (#1825).
- 325df20: The gone-line hint now says to ask a manager if the item can't be removed, matching the refusal the cashier sees next (#1848).
- 946c956: Add `goneLineWayOut` and the `REOPEN_LINE_UNAVAILABLE_DISCARD` refusal. The Cart and Tender hints and `complete()`'s refusal now say “discard this sale and refund the customer” when the gone line can't be removed because it is the last line or the sale carries a coupon.
  When a new payment prevents removal, the hints and `REOPEN_LINE_UNAVAILABLE_CANCEL` say to cancel the new payment first, then remove the item.
- 3c189af: A keypad press after typed text continues from the amount the field reads, so a typed other separator can no longer turn into thousands (#1858).
- ac03009: The Cart's closing ledger lists the same pay-back lines and Refund due as the Tender pane, so a reopened sale that pays money back explains it in the Cart too (#1841).
- Updated dependencies [df406cb]
- Updated dependencies [b623fdd]
- Updated dependencies [325df20]
- Updated dependencies [946c956]
- Updated dependencies [3ba08aa]
- Updated dependencies [d22673f]
- Updated dependencies [a2049c8]
- Updated dependencies [e12bb2b]
  - @tallyui/theme@6.16.0
  - @tallyui/pos@6.16.0
  - @tallyui/core@6.16.0
  - @tallyui/primitives@6.16.0

## 6.15.0

### Minor Changes

- 5aedca7: Cart's `tenderLedger.readOnlyLines` draws the cart read-only during tender, as with `picker`: no line, fee or shipping edits, no discount chips, and no Order discount or Add charge. Off by default. Cart's `checkoutTitle` accepts an `hour12` option to select a 12- or 24-hour clock.
- f64c608: DiscountForm's Coupon tab applies a code typed in its search box through `onApplyCoupon`, as well as a listed one (TallyUI#1450). A typed code matching a listed one, ignoring case, sends the listed spelling; typing clears a pick.
- 68c895d: ProductFilterBar takes `wrap` (pills wrap instead of scrolling, TallyUI#1379) and `chipIcon` (an app glyph before a chip's label); Catalogue passes them as `filterBarWrap` and `filterChipIcon`, and takes a `footer` drawn under the product list.
- 53c6312: The cart marks a reopened sale's line the store no longer sells, and Tender's Complete sale waits, with the reason shown, until that line is removed.
- faa9dc2: TenderLedger (Cart `tenderLedger`) takes `legNote` for a host's muted line under a leg. The cart's closing ledger now also shows, as WCPOS v2's checkout cart does, a cash leg's Tendered and change and a Change row in the payment totals when the till hands cash back; every Cart that passes `tenderLedger` gets these two without a new prop.
- 40ee264: A reopened unknown_variant sale that paid money back says so: the tender pane shows "Return X in cash" / "Refund X to <method>" in place of change, the receipt and reprint list each leg's "Cash returned" or "Refund owed to <method>" (ReceiptData.paidBack; refundDueMinor is now only the amount still owed back to a payment method), Orders shows "Refund owed", and the closure sheet, session panel and side sheet show the register's "Refunds owed" figure. Information only: nothing prompts a payout. buildReceiptData takes the stored order as an optional third argument; terminalRefundOwedMinor is new. New optional fields name the method a refund is owed to: ReceiptConfig.paymentMethods, Receipt's paymentMethods prop and ReceiptData.paidBack[].methodTitle. Every other sale renders as before. useSale returns paymentMethods, the list its line removal and completion plan a pay-back with, and the tender pane plans from it.

### Patch Changes

- 40ee264: A sale refused with `unknown_variant` can now be reopened (`REOPENABLE_CODES`). As with `coupon_invalid` and `total_mismatch`, neither `requeue()` nor Retry resends it. The Needs attention message tells the cashier to reopen the sale, take the missing item off and sell it again.
- 40ee264: A till sale the store refused with unknown_variant can lose a whole line after it is reopened: useSale.remove refuses REOPEN_LAST_LINE, REOPEN_COUPON_LINES, REOPEN_SERVER_LEG or REOPEN_LEG_NOT_REFUNDABLE when the desk's rules forbid it, re-derives the cash rounding, and scales a fixed cart discount pro rata; complete() refuses REOPEN_SESSION_CLOSED unless every leg is in the open session. useSale takes an optional paymentMethods. A successor that paid money back cannot be reopened again (paid_back).
  The cash rounding is re-worked whenever what was paid exceeds the new total, and a rounding that would ask for more than was paid is capped at what was paid, so nothing is paid back.
  A reopened sale whose till's cash rounding changed after it was paid refuses with REOPEN_ROUNDING_CHANGED instead of failing at finalize.
- Updated dependencies [53c6312]
- Updated dependencies [53c6312]
- Updated dependencies [40ee264]
- Updated dependencies [40ee264]
- Updated dependencies [40ee264]
- Updated dependencies [40ee264]
- Updated dependencies [40ee264]
- Updated dependencies [939524c]
  - @tallyui/pos@6.15.0
  - @tallyui/core@6.15.0
  - @tallyui/primitives@6.15.0
  - @tallyui/theme@6.15.0

## 6.14.0

### Minor Changes

- 980c684: `ProductFilterBar` takes `accessory` and `Catalogue` takes `filterBarAccessory` (a `ReactNode`, default none), drawn at the end of the filter chip row, so an app can put its saved filter buttons and Save as control in the bar as WCPOS v2 does. Without it the bar is unchanged.

### Patch Changes

- Updated dependencies [24fce9b]
- Updated dependencies [7c9497f]
- Updated dependencies [2e79454]
  - @tallyui/pos@6.14.0
  - @tallyui/core@6.14.0
  - @tallyui/primitives@6.14.0
  - @tallyui/theme@6.14.0

## 6.13.0

### Minor Changes

- eae27d5: `CashierSheet` can now offer “Another account…” even with no other cashiers, show today's sales count, render app links above the footer, and provide a Close button. All four additions are optional.
- 5615536: `Catalogue` takes an optional `onCodeMiss(code)`, called when Enter in the search box finds no product by that barcode or SKU.
- 5d21d52: A closure keeps its card payments to check, the count and amount of card legs the store may not have captured, in `breakdowns.cards_to_check`; `closureFigures` reads it as `cardsToCheck`, the Z document carries it as `cards_to_check` with the new `cards_to_check` label, and the closure sheet shows it when not blind (#1741 ruling 2).
- 5c3bccf: The tender ledger gives a held card payment (ruling B) a way out: it says to check the payment before voiding it or taking payment again, with Check payment and Cancel payment. TenderPane passes its drivers to the ledger, and Cart's `tenderLedger` takes `drivers`.
  The held Void bars the leg's capture before it sends the reader cancel, and the server driver's `settle` waits for every cancel it sent for the leg before it decides.

### Patch Changes

- Updated dependencies [dd29ac3]
- Updated dependencies [5d21d52]
- Updated dependencies [7a2c7c8]
- Updated dependencies [60d941d]
- Updated dependencies [5c3bccf]
- Updated dependencies [5c3bccf]
- Updated dependencies [da9fffe]
  - @tallyui/pos@6.13.0
  - @tallyui/core@6.13.0
  - @tallyui/primitives@6.13.0
  - @tallyui/theme@6.13.0

## 6.12.0

### Minor Changes

- c33af26: `ProductTable` takes `filterPlacement: 'top' | 'belowHeader'` (default `'top'`, unchanged). `'belowHeader'` draws `filterSlot` between the column headers and the rows. With no table drawn (the empty state), it stays on top.

### Patch Changes

- Updated dependencies [5405db3]
- Updated dependencies [de0aaa0]
- Updated dependencies [a0ff3b6]
- Updated dependencies [a45ed96]
- Updated dependencies [a45ed96]
- Updated dependencies [a45ed96]
  - @tallyui/pos@6.12.0
  - @tallyui/core@6.12.0
  - @tallyui/primitives@6.12.0
  - @tallyui/theme@6.12.0

## 6.11.0

### Minor Changes

- 2d3abbf: `OrderDetail` takes `onClose`, which draws v2's Close in the actions row, and `syncDisabled`, which disables Sync. Both are optional; a host that passes neither renders as before.
- 3f4c5f2: A card payment the store answered `payment_capture_failed` or `payment_capture_uncertain` for is no longer counted as taken: it leaves the drawer's expected figures, the takings, the closure totals and the sales report. An uncertain one shows in the register panel as "Card payments to check", with its count and amount (`toCheckLedgerRows`, `DrawerTerms.cardsToCheck`) (#1741).

### Patch Changes

- 9336c36: A payment driver may declare `captureModes` (default `['device']`); the till pairs a method with a driver only when the method's capture mode is one of them, so a server-terminal driver takes `server` methods.
- Updated dependencies [3e7d694]
- Updated dependencies [9336c36]
- Updated dependencies [7b6c54f]
- Updated dependencies [b9a8f65]
- Updated dependencies [c8187bf]
- Updated dependencies [3f4c5f2]
  - @tallyui/pos@6.11.0
  - @tallyui/core@6.11.0
  - @tallyui/primitives@6.11.0
  - @tallyui/theme@6.11.0

## 6.10.0

### Minor Changes

- ba4a354: Export `DEFAULT_REPORT_TEMPLATE`, v2's fallback report template with logicless HTML for a `buildReportDocument` envelope.
  Add `printLabel` to `ReceiptSheet`, defaulting to 'Print receipt'.
- b3da268: On native, an icon given no colour is drawn in its own text class colour, the TextClassContext text colour or the theme foreground instead of black (#1686). `@tallyui/components` now has `uniwind` (^1.2.2) as a peer dependency.
- 36fd529: TenderPane moves unavailable device methods out of the grid into v2's folded "not available right now" list with each reason. The two new catalogue keys are `pos_checkout.method_not_available_right_now` and `pos_checkout.not_available_right_now_n`.

### Patch Changes

- f26fbf3: A sale whose card payment the store could not capture, or may not have captured, now reads "Synced, not paid" in the orders list, and `captureNotPaid(order)` from `@tallyui/pos` tells a host not to print a paid receipt for it. A `payment_unverified` refusal names the card payment the store could not confirm.
- f7b42e3: `CommandWarning` gains `payment_capture_failed` (`clientPaymentId`, `paymentIntentId`, `holdReleased`) and `payment_capture_uncertain` (`clientPaymentId`, `paymentIntentId`), for a store that captures a card payment inside order.create (#1741); `knownWarnings` keeps them and `parseCommandResult` accepts them when `clientPaymentId` is 1 to 64 characters and `paymentIntentId` 1 to 255; the orders list tells the cashier which card payment did not go through and whether the customer was charged. When the capture's outcome is unknown, it tells the cashier to check with the card payment provider before taking payment again.
- f09de28: On native, SVG icons inside an `Icon` wrapper or a `text-*` View wrapper now draw the wrapper's text colour instead of the theme foreground (#1686).
- 47fa9df: SalesCards and SalesRoom accept `allLeftOut` to show “Every order is left out” on the Orders card when its count is zero.
- 99ef53a: SyncStatus's store-version line now names `pluginName` and asks the store owner to check it is up to date.
- 7327c79: TenderPane: the reader line above the keypad is now disabled while the selected card-reader driver reports itself unavailable, as v2 does, so it no longer starts a reconnect or offers the reader-settings link for a driver that cannot be used. A provider-owned (`sdk_ui`) sign-in still keeps the line enabled.
- d7aa556: TenderPane: a card-reader driver that reports an unavailability reason this version does not know now shows "Update the app to use …" on its disabled tile, as v2 does, instead of a blank line. `PaymentDriver.availability()` is documented as called on every render of the tender pane: keep it cheap and never throw.
- Updated dependencies [c775c17]
- Updated dependencies [f26fbf3]
- Updated dependencies [f7b42e3]
- Updated dependencies [3538b16]
- Updated dependencies [2d55198]
- Updated dependencies [2a78fea]
- Updated dependencies [ba4a354]
- Updated dependencies [776aa1e]
- Updated dependencies [18f8155]
- Updated dependencies [d7aa556]
- Updated dependencies [1bee2e1]
- Updated dependencies [9abe2bb]
- Updated dependencies [3874b10]
  - @tallyui/pos@6.10.0
  - @tallyui/core@6.10.0
  - @tallyui/primitives@6.10.0
  - @tallyui/theme@6.10.0

## 6.9.1

### Patch Changes

- 5169d66: TenderPane: while a leg is in motion, beforeTake is told the capped amount an external take records and the reader is asked for, the amount on the button, not the whole entry.
- 39d92a2: TenderPane: while a leg is in motion, the Send and Take buttons of an external method name the capped amount the sale records and the reader is asked for, not the whole entry.
  - @tallyui/core@6.9.1
  - @tallyui/pos@6.9.1
  - @tallyui/primitives@6.9.1
  - @tallyui/theme@6.9.1

## 6.9.0

### Minor Changes

- 45622b7: A terminal leg can carry a per-item split pick: `collectTerminalLeg` takes `units`, and the tender pane's Send is no longer blocked by a pick. It sends the pick's amount and units, and a decline or cancel puts the pick back (#1702).

### Patch Changes

- d08117b: ProductTable accepts an optional `traits` prop. Catalogue passes its traits to the table so the Category column shows the same categories as the grid.
- Updated dependencies [45622b7]
  - @tallyui/pos@6.9.0
  - @tallyui/core@6.9.0
  - @tallyui/primitives@6.9.0
  - @tallyui/theme@6.9.0

## 6.8.0

### Minor Changes

- 78b75dd: `Catalogue` can debounce its search as WCPOS v2 does (`searchDebounceMs`, v2 uses 250) and find products by extra app-given text (`searchText`, e.g. a store's added search fields); `searchProducts` takes the same accessor as an optional fourth argument. Both are opt-in; without them nothing changes.
- 46b7931: `ChargeForm` offers opt-in Virtual and Downloadable rows for custom items that start switched on when added and send `false` when removed.
- 5c4dd02: Add optional per-node copy to JsonTree and RecordTabs, make long strings keyboard-expandable, show container arrows, improve dark-theme contrast, and localize tree text and close labels.
- 43d62df: New `JsonTree`: a read-only JSON inspector as WCPOS v2's record dialogs show (nested containers closed past depth 1, no type labels, item counts, long strings cut with tap-to-expand), in plain React Native with no new dependency.
- 39168da: `@tallyui/core`: order.create version 14 is 13 plus a custom line's `custom.virtual?: true` and `custom.downloadable?: true`, informational facts that set the store product's flags (ADR-099, `docs/contract/order-create-v14.md`). `ServerCapabilities.customLineFacts` (`{ virtual?: true; downloadable?: true }`) lists the facts a server records, and `parseInfoCapabilities` reads it. `precheckCommand` refuses either fact below 14, and `payloadShapeErrors` accepts only the literal `true` on a custom line.

  `@tallyui/pos`: `pos_orders` goes to schema version 26 (identity migration) and stores the facts; `ORDER_CREATE_MAX_VERSION` is 14. The till sends 14 only when the cap allows it and the store's `customLineFacts` lists every fact on the sale (pass `getCustomLineFacts` to `useOrderOutbox`; without it the till never sends 14, even when the cart offers the facts); otherwise it sends 13 or lower without the facts, keeps them stored, and the order view marks them not sent. `useSale().addCustomLine` takes `virtual` and `downloadable` and refuses one the store does not list with `CUSTOM_FACT_REFUSED`. A store on an older cap, such as a WooCommerce store below order.create 14, never offers the facts.

- 22409fe: Add OrderEditForm, the order detail Edit tab: one field per call with conflict, refusal and locked states (ADR-100).
- 96af8f8: `OrderEditStatus` and `OrderEditForm`'s status row take an optional `unavailable` list: targets the order cannot take now, each shown under the status select with the connector's reason (ADR-100).
- 054ecba: OrderTable takes dayOf for v2's day headings under the date sort, and loading for skeleton rows.
- 22da335: OrderTable with onOpen takes v2's row keyboard on the web: the up and down arrows move between orders, skipping day headings, and Enter opens the focused one.
- 5afd281: Add `OrderTable`, WCPOS v2's orders table: host columns, a header that toggles each sort asc and desc, client or host-controlled sorting, and an "Open order" chevron.
- 4b60a97: RecordTabs: a record's own tabs plus a JSON tab (JsonTree), as WCPOS v2's record dialog.
- 28856db: New `SaleWarningToast`, WCPOS v2's backorder warning toast: mount it once beside `AddedToCartToast` with `warning={sale.warning}`, and each new warning shows "Shirt will be backordered" for 4 seconds, in its own slot below the add toast. A warning present at mount never shows.
- 1387aa1: Add Shipping and Edit shipping offer a Shipping Method select, as WCPOS v2, when `ChargeForm` or `Cart` is given `shippingMethods`: the chosen id goes on the shipping line as `methodId`. Without the prop nothing changes.
- 2c269c5: useStoreOrderColumns: WCPOS v2's orders columns for StoreOrder rows, with tap-to-filter status and customer chips and a refund line under the total.
- 805da7a: Show what an under-charged terminal leg took and let the cashier void it on a supported reader or confirm a refund made on the reader.
- b032c99: `TenderPane` and `Tender` take `drivers` (a `PaymentDriverRegistry`) and `onOpenReaderSettings`. A device-capture method whose provider has a driver gets a tile with a reader status dot; selecting it shows the reader line above the keypad and turns Take into Send, which records one pending leg through the new `sale.collectTerminalLeg` and shows the terminal leg view until the reader settles. The leg counts as paid only once captured, and Complete sale stays the cashier's press. Without `drivers`, the pane is unchanged.
- d9e0fde: Adds `TerminalLegView`, `ReaderConnection` and `useDriverStatus`, WCPOS v2's terminal leg view, reader line and driver status hook over the `PaymentDriver` port; nothing wires them into `TenderPane` yet.
- 2699abe: `@tallyui/connector-woocommerce`: a stock WCPOS 2.0.7+ store with exclusive prices now advertises order.create 14 and declares `customLineFacts: { virtual: true, downloadable: true }`; no other store declares it. The transport writes a custom line's `virtual: true` and `downloadable: true` only inside that line's `_woocommerce_pos_data` JSON, after `price`, `regular_price` and `tax_status`, which WCPOS reads to set the product's flags (ADR-099 d7). A sale without the facts maps to the same bytes as before.

  `@tallyui/components`: the cart's Add charge form shows the "+ Virtual" and "+ Downloadable" rows on a custom item only for a fact the store lists at order.create 14, and passes the chosen facts to `useSale().addCustomLine` (ADR-099 d4).

### Patch Changes

- 40a92c2: `AddressFields` takes `disabled`: every part is read-only and the Country and State pickers do not open. `OrderEditForm` passes it under `locked`, so a locked form's billing and shipping parts are no longer editable.
- b179756: Barcode input sources: the row menu icon follows the active icon set.
- 947dc90: POSLayout: in the split layout the column that gives way (products when checkout opens, checkout when it closes, or the previous `columnKey`) now fades out over 200 ms while the new one fades in, as WCPOS v2's crossfade does. It stays mounted but inert to taps and the screen reader during the fade, then unmounts. Reduced motion and the stacked layout swap at once, as before.
- 2dfbc8e: A `destructive-text` ink keeps destructive words at AA on muted surfaces; the Closures day heading uses it.
- fdeab0e: The JSON tree's copy button draws a `copy` icon (a new icon name, mapped in the tabler, hugeicons and phosphor sets) instead of the `⧉` character, which older Android fonts lack.
- c011866: OrderEditForm takes the 'held' lock (a sale on this till holds the reopened order) and says why.
- cc85fa2: Dragging a cart line on web no longer paints a text selection over the catalogue.
- 3e41885: A cart line drag on web no longer springs back when the pointer leaves the cart panel.
- e0b1b57: TenderPane disables unavailable reader methods, shows the driver's reason, and blocks Send if the selected reader method becomes unavailable. Methods that use the provider's own sign-in remain selectable when signed out.
- 4862d4e: Terminal over-charges stay pending until the cashier voids the full amount taken or confirms its refund on the reader.
- 619d336: Translate connectivity and added-to-cart toasts and scanner input sources through the components catalogue.
- Updated dependencies [429e100]
- Updated dependencies [78b75dd]
- Updated dependencies [033bf22]
- Updated dependencies [2dfbc8e]
- Updated dependencies [6ecb9a9]
- Updated dependencies [39168da]
- Updated dependencies [e6d40a2]
- Updated dependencies [96af8f8]
- Updated dependencies [412f0c1]
- Updated dependencies [5680534]
- Updated dependencies [a9f7d80]
- Updated dependencies [6a1fcaa]
- Updated dependencies [6cc460b]
- Updated dependencies [93b6ff3]
- Updated dependencies [b032c99]
- Updated dependencies [4862d4e]
- Updated dependencies [bd4da78]
  - @tallyui/pos@6.8.0
  - @tallyui/theme@6.8.0
  - @tallyui/core@6.8.0
  - @tallyui/primitives@6.8.0

## 6.7.0

### Minor Changes

- 7e1857a: BarcodeScanningSettings can now register a Bluetooth serial scanner by its service-class UUID from the Direct connection sheet.
- 3c2189a: Export `ClosurePanel` and `ClosurePanelProps` from the package root, as its docs page imports them.
- 67cf127: Add `ClosureStats` to display session counts, settled cash totals and discrepancies for a closure period.
- 20374d9: Add ClosuresRoom to browse closures and open sessions and export settled closure figures as CSV.
- 7668461: Icon sets: built-in glyphs carry WCPOS v2's generic icon names (`ICON_NAMES`, `IconName`) and draw from an `IconSetProvider` set when one is given; a set may name only some icons, and the rest keep their own drawing; `createSvgIcon` takes the name as an optional third argument. Without a provider nothing changes.
- 1bfc123: Add `hugeiconsIconSet` and `phosphorIconSet` for use with `IconSetProvider`.
- 80dbbdb: Add the `ICON_SETS` registry, `resolveIconSet`, and an Icons section with family previews in `DisplaySettings`.
  Add the device-local `ui.icons` setting, which defaults to `'auto'`.
- 89f3821: `tablerIconSet`: WCPOS v2's Tabler icon set (stroke 1.5) for `IconSetProvider`, generated from `@iconify-json/tabler` by `pnpm --filter @tallyui/components icons:build`.
- 62494d5: OrderNoteSheet: WCPOS v2's Custom fields (order meta) section, opt-in through `customFields`; Cart wires it to `sale.setMeta` with `noteSheet.customFields`.
- 9ecd732: PrinterForm: a Receipt Language (ESC/POS code page) choice for ESC/POS printers: Automatic, English (cp437) or Western European (cp858).
- 973268e: Add an optional Print report action to `SalesCardPanel` that passes the host a formatted report table with raw values.
- 3b8d3c5: SalesCardPanel gains an Orders panel (as WCPOS v2): a checklist of the period's orders where unticking one leaves it out of the figures through `leftOut` and `onLeftOutChange`, and Checkbox gains an `indeterminate` state. Under a coarse pointer a Checkbox now gives a 44 pt target.
- 27e0fca: Add `SessionCard` to show the bound register's open session and let cashiers with reports access view expected cash and print an X-report.

### Patch Changes

- 7066517: SalesCardPanel opens the Brands card as "Sales by brand" (quantity, amount, cost, profit, margin and share per brand, as WCPOS v2), with its total and cost-missing note summed from the branded lines.
- d5024f9: SalesCardPanel opens the Cashiers card as "Sales by cashier" (orders, average order and amount per cashier, as WCPOS v2), and SalesRoom and SalesCardPanel take a `cashierName` lookup so a host can name cashiers who are not in its filter options.
- 5d7d8f0: SalesCardPanel: the Categories panel's Share is now each category's share of the categories' net total, so the shares add up to 100% when the period has tax (as WCPOS v2).
- ed49f84: ClosureList and ClosureStats read a closure with no expected cash as exact, as WCPOS v2 does, instead of over by its counted cash.
- 8257735: ClosureList's short/over/exact results and day summary read the written variance first, as ClosureStats and WCPOS v2 do; ClosureStats hides the result counts when figures are withheld.
- dad0d52: Make Order details custom fields read-only once payment has started, distinguish draft input labels, and clear the refusal alert on Cancel.
- f58628c: Keypad keys are filled like WCPOS v2 (muted, no border) and take a new `face` prop: `cell` draws v2's unfilled panel key, which LinePopover now uses; the empty count amount's placeholder is drawn at normal weight. TenderPane now sits on a card surface, as in v2, so its filled keys keep an edge.
- 9c37978: OrderDetail keeps one root element whatever action props it gets, so an action appearing no longer remounts its slots (#1640).
- 3a5d0e3: RecountSheet counts the 500-character reason limit in Unicode code points, clears the approval password as soon as the recount is recorded, and shows a fallback message for unknown refusal codes.
- 02f24a6: Reopen messages now describe the register session as no longer open and tell cashiers they can resume a parked sale carrying the coupons or discard it and reopen without the coupon.
- 7c60a7a: Sales report legends and the detail panel status say "1 order" for a single order instead of "1 orders".
- d7fd861: SalesCardPanel opens the Where sold card as "Channels" (orders, amount and share for In store and Online, as WCPOS v2), exported as `sales-channels-<from>-<to>.csv`.
- Updated dependencies [eb656a2]
- Updated dependencies [117c4b4]
- Updated dependencies [89ef8ef]
- Updated dependencies [3dfd721]
- Updated dependencies [80dbbdb]
- Updated dependencies [06e189c]
- Updated dependencies [0fc3a48]
- Updated dependencies [d905f20]
  - @tallyui/core@6.7.0
  - @tallyui/theme@6.7.0
  - @tallyui/pos@6.7.0
  - @tallyui/primitives@6.7.0

## 6.6.0

### Minor Changes

- 7be69e5: New `CheckoutTitle`, WCPOS v2's checkout title: the order reference, the customer (or Guest), the day and the time, as one heading. `Cart` draws it above the lines during the tender stage when given `checkoutTitle` (default `false`, so nothing changes until an app opts in). A phone checkout header can render `CheckoutTitle` on its own. There is no loading skeleton, since the sale is in memory.
- a7feea8: Sales room: a Cashiers card (WCPOS v2) shows each cashier's gross and order count in a bar and legend, named from the cashier filter's options, with "Unknown" for an order with no cashier or a cashier missing from those options. `SalesCardId` gains `'cashiers'` and `SalesCards` an optional `cashierName`.
- 1135dcf: Adds `ClosurePanel`: one store Z closure's settled figures, a recorded-vs-settled notice, its corrections and a Recount… footer.
- eef86ef: Add `RecountSheet`, a dialog that records an online recount of a store Z closure: every tender typed afresh, a required reason, and a manager's approval when the cashier needs one (ADR-093).
- 97c5642: The Sales room adds WCPOS v2's Where sold card (the period's gross split In store / Online, from `SalesFigures.whereSold.channel`) after Payments, and its Brands card (net by brand, lines with no brand left out) after Categories. Brands shows only when some line has a brand or a cost. `SalesCardId` gains `'where-sold'` and `'brands'`, so `hide`/`hideCards` can leave either out.
- a3bd156: `RegisterCount` takes WCPOS v2's close-sheet header, label and footer:

  - **Header.** A back button labelled "Back to selling", the register icon, and the title "Close {registerName}". The title falls back to "Count the drawer" without `registerName`. An optional muted `description` sits under it.
  - **Label.** The cash label reads "Cash counted, float included".
  - **Footer.** An optional `onCancel` shows Cancel beside Close in a right-aligned row.

### Patch Changes

- 4ed594c: The cart's quantity popover shows `useSale().setQuantity`'s stock refusal (PARITY 5-2): a refused Apply keeps the popover open with the message, and a refused − / + step shows it inline, instead of closing as if it had applied.
- 576af70: OrdersList: a refused Reopen shows a sentence for each reason `reopenRefusedOrder` gives, or "This sale can't be reopened here.", never the raw refusal code.
- 67ecd08: Tender split with a payment in motion: the split plan now divides what Take can still pay (the balance less pending or authorized legs), and a leg in motion takes its plan row. The "After this payment" heading, the "N ways" tiles, the "n of N" label, the pre-typed share and the cash chips now all match the amount Take records. A leg that fails or is voided leaves the plan, and the remaining ways re-divide. With nothing in motion, behaviour is unchanged.
- Updated dependencies [2563bae]
- Updated dependencies [0106357]
- Updated dependencies [79c38fa]
- Updated dependencies [86a603a]
- Updated dependencies [59a8174]
- Updated dependencies [2b323bb]
- Updated dependencies [49d8d7e]
  - @tallyui/core@6.6.0
  - @tallyui/pos@6.6.0
  - @tallyui/primitives@6.6.0
  - @tallyui/theme@6.6.0

## 6.5.0

### Minor Changes

- 1533921: `BarcodeScanningSettings` takes an optional `inputSources` prop and then draws WCPOS v2's Scanner section: saved scanners with their status and a Remove action, and a Direct connection sheet with the USB and Bluetooth-serial connect buttons. The app passes its scanner profiles, its `useDeviceScanControls()` value and `onRemove`. Without the prop nothing changes.
- 34ef9f1: Add an optional controlled Sound section to `BarcodeScanningSettings` for configuring scan feedback and requesting sound previews.
- cad8d16: `BarcodeScanningSettings`' `test` prop takes optional `keys` and `history` and then draws WCPOS v2's keystroke timing chart above the verdict and its Recent attempts list below it. Without them nothing changes.
- 3d18538: `Cart`'s product-line strip offers Edit beside Remove, as WCPOS v2's. Edit opens an inline record form with Name, SKU and, with `canEditPrice`, Regular Price (never on a custom item) that writes only the changed fields through `sale.updateLine` and shows a refusal in the form.
- 80f9f17: A late refund counts on the session that pays it out (#1537, ADR-080 amendment 5). When a refund's applied answer lands after its own session closed, while another session is open, that session's drawer hands the money over and now counts it.

  - `pos_refunds` gains an optional `appliedSessionId`. Its schema goes from version 1 to 2 with an identity migration; `sessionId` is never rewritten.
  - `submitOrderRefund` takes an optional `openSessionId`, the register session open now. Apps must pass it: it stamps `appliedSessionId` on an applied answer that lands while a different session is open. Without it a late refund counts on no session, as before.
  - `deriveExpected`, the live expected, the close's approval gate and `till_expected` count an applied refund on `appliedSessionId ?? sessionId` (`refundCountingSession`).
  - `DrawerTerms` gains a required field, `lateCashRefunds`, and the register side sheet shows it as "Late refunds".
  - `writeClosure` lists each late refund in `breakdowns.late_refunds`, with its money by method, tax by rate and rounding, and keeps it out of the session's own tax rates, rounding and refund totals.
  - The Z document adds `has_late_refunds`, `late_refunds` (with display fields and the new `late_refund` label) and `late_refund_note`, from the new exported `LATE_REFUND_NOTE`, which the closure sheet also shows.

- 85c70cd: Pickers and inline forms now block keyboard shortcuts: `PopoverContent`, `SelectContent`, `ComboboxContent`, `DropdownMenuContent`, `ContextMenuContent`, `CustomerDropdown`, the catalogue variation popover and `TaxBasedOn` while open, and `DiscountForm`, `PriceForm` and `ChargeForm` while mounted, so a chord cannot check out or void behind them. In a text field the arrow, Home/End, PageUp/PageDown, Backspace and Delete keys now go to the field whatever the modifiers, so Alt+←/→ no longer switches carts from inside a field; Alt+letter chords such as Alt+P still run there. The provider now listens in the capture phase, because react-native-web's `TextInput` stops keydown propagation: until now no chord ran from inside a react-native-web field, and from this release Alt+F, Alt+P, Alt+D, Alt+N, Alt+V and any letter chord an app binds run from fields too. A field also keeps Ctrl/Meta+A/C/V/X/Z/Y on any keyboard layout, any key pressed with AltGr, and every key during IME composition.

### Patch Changes

- 9532362: The phone-width NavDrawer blocks shortcut chords while it is open, like pickers and dialogs, so Alt+P no longer checks out behind the menu. Escape still closes it, and chords run again as it starts to slide out.
- Updated dependencies [80f9f17]
  - @tallyui/pos@6.5.0
  - @tallyui/core@6.5.0
  - @tallyui/primitives@6.5.0
  - @tallyui/theme@6.5.0

## 6.4.0

### Minor Changes

- c4b1855: `ShortcutHelpSheet` lists the provider's chords and opens with Alt+/. A row runs its action after the sheet closes, unless another overlay blocks shortcuts.

### Patch Changes

- @tallyui/core@6.4.0
- @tallyui/pos@6.4.0
- @tallyui/primitives@6.4.0
- @tallyui/theme@6.4.0

## 6.3.0

### Minor Changes

- e6228d5: Catalogue's optional `onResultsChange` callback reports the number of matching products after mount and whenever that count changes.
- 071c343: CartFoot, Cart and OpenSaleTabs register the checkout, discount and cart chords inside a `ShortcutProvider`. Use `CartFootAction.shortcut` to bind an app-provided foot action such as Void.

  `useShortcutBlock` silences every chord while a dialog, keypad popover or the tender pane is open, so Alt+P cannot check out behind a refund or payment form.

- 26554c1: Use `ShortcutProvider`, `useShortcut`, and `useShortcuts` to register and list screen-specific keyboard shortcuts. `resolveBindings` applies controlled overrides to `DEFAULT_SHORTCUTS` and consumer actions. Inside the provider, Catalogue's Alt+F focuses its search box.
- 6b6a030: Catalogue drops the On Sale chip and ignores its filter when the optional `salePrices` trait is `false`. The Vendure connector sets it to `false` because Vendure applies promotions at the order level.

### Patch Changes

- Updated dependencies [6b6a030]
  - @tallyui/core@6.3.0
  - @tallyui/pos@6.3.0
  - @tallyui/primitives@6.3.0
  - @tallyui/theme@6.3.0

## 6.2.0

### Minor Changes

- 2e92422: `order.refund` v2 adds optional signed `cashRoundingMinor` on the refund that takes every line's whole remaining quantity. `refundPayloadErrors` takes a version (default 1). Set `RefundForm`'s `refundVersion` to 2 when the server advertises support to return rounding separately from goodwill; the default still folds rounding into `adjustmentMinor`.

### Patch Changes

- Updated dependencies [62849ce]
- Updated dependencies [2e92422]
  - @tallyui/pos@6.2.0
  - @tallyui/core@6.2.0
  - @tallyui/primitives@6.2.0
  - @tallyui/theme@6.2.0

## 6.1.0

### Patch Changes

- Updated dependencies [788868e]
  - @tallyui/core@6.1.0
  - @tallyui/pos@6.1.0
  - @tallyui/primitives@6.1.0
  - @tallyui/theme@6.1.0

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

### Patch Changes

- aabfc74: On the Products screen, pressing the Manage switch while no snapshot is open reads the store's snapshot, as focusing a field does, and a later press changes the setting. A row with no stock count no longer needs another field focused first.
- ac645e8: `sale.voidRefusal(paymentId)` returns why `voidTender` would refuse a payment now, read from the live sale; `voidTender` runs the same check. The tender ledger checks it at the press and the cancel-payment view before each leg's `beforeVoid`, so the host's `beforeVoid` never journals a void the core refuses, even when the sale changed after the render. In development, passing `beforeVoid` without `afterVoid` warns once.
- Updated dependencies [89febf1]
- Updated dependencies [48ca15e]
- Updated dependencies
- Updated dependencies [a2b7192]
- Updated dependencies [ac645e8]
  - @tallyui/pos@6.0.0
  - @tallyui/core@6.0.0
  - @tallyui/primitives@6.0.0
  - @tallyui/theme@6.0.0

## 5.13.0

### Minor Changes

- b90198d: CustomerPicker takes `browse` and pages its list like CustomerDropdown, in pages of the newly exported `CUSTOMER_PAGE_SIZE` (50). CustomerSelect takes `onEndReached`.

### Patch Changes

- bd01975: Products screen price fields show a small basis line when the store's price is in another currency or tax basis than the table shows.
  - @tallyui/core@5.13.0
  - @tallyui/pos@5.13.0
  - @tallyui/primitives@5.13.0
  - @tallyui/theme@5.13.0

## 5.12.0

### Minor Changes

- 127b50d: Cart with `tenderLedger` and `noteSheet` draws an "Order details" button under the ledger in tender, so the exemption switch and reason can be reached there. `TAX_EXEMPT_REASON_REQUIRED` no longer ends with "Add it in the cart."
- dcc71a5: Components: opt in to inline regular price, sale price and stock editing in the Products table by passing `edit` to `productsScreenColumns`. The editor surface is opt-in: without `edit`, the table and its columns are unchanged.

  POS: use `useProductEdit` to read a store snapshot on focus and commit a cashier’s change against it.

- 08863a9: TenderPane and Tender take backRequest: each new value acts as a press of Back, so a host exit drawn with `back={false}` can open the cancel-payment view.

### Patch Changes

- Updated dependencies [127b50d]
- Updated dependencies [dcc71a5]
  - @tallyui/pos@5.12.0
  - @tallyui/core@5.12.0
  - @tallyui/primitives@5.12.0
  - @tallyui/theme@5.12.0

## 5.11.0

### Minor Changes

- 55a2ca0: `salesFigures` takes `bucket: 'hour'`. On a one-day range it adds `hourly`, 24 points by the store's wall-clock hour, with `comparison.hourly` for a one-day comparison. `SalesHero` draws the hourly bars when `hourly` is present. The daily series stays the default (#1232).

### Patch Changes

- Updated dependencies [ae9cd03]
- Updated dependencies [55a2ca0]
  - @tallyui/pos@5.11.0
  - @tallyui/core@5.11.0
  - @tallyui/primitives@5.11.0
  - @tallyui/theme@5.11.0

## 5.10.0

### Patch Changes

- 0ec7a55: A void now re-runs the cash rounding that depended on the voided leg, so a sale closes with one rounding entry in range instead of stacking a stale write-off with a new settle. `cashVoidRefusal` takes the sale's `cashRoundingParts()` as an optional third argument and then also refuses the void that a later cash leg's pick still depends on; anything that holds a sale should pass it (ADR-094 item 8, #1477). The `OrderBuilder` interface gains a required `getCashRoundingParts()`: an app's own hand-typed `OrderBuilder` fake or mock must add it (builders from `createOrderBuilder`, `createOrderManager` and `restoreOrderDraft` already have it).

  TenderLedger and Cancel payment pass the sale's rounding parts to the void refusal (#1477).

- Updated dependencies [4f059e5]
- Updated dependencies [4a89dcd]
- Updated dependencies [0ec7a55]
  - @tallyui/pos@5.10.0
  - @tallyui/core@5.10.0
  - @tallyui/primitives@5.10.0
  - @tallyui/theme@5.10.0

## 5.9.1

### Patch Changes

- @tallyui/pos@5.9.1
- @tallyui/core@5.9.1
- @tallyui/primitives@5.9.1
- @tallyui/theme@5.9.1

## 5.9.0

### Minor Changes

- 2c47a5a: Add staff-only exemption reasons to Order details and OrderDetail, and prompt for missing required reasons before payment.
- 3f79890: Add the optional `percentSplit` prop to TenderPane and Tender: WCPOS v2's Percent tile in the split strip.

### Patch Changes

- f7c6fbd: A payment method pressed in percent mode keeps the typed percent when the host has moved the tender view.
- 0e33b35: TenderPane's even-split tiles wrap onto more rows on a narrow pane instead of scrolling sideways.
- Updated dependencies [920a48a]
- Updated dependencies [089be5c]
- Updated dependencies [d7eba93]
- Updated dependencies [a300a0c]
- Updated dependencies [694aff8]
  - @tallyui/pos@5.9.0
  - @tallyui/core@5.9.0
  - @tallyui/primitives@5.9.0
  - @tallyui/theme@5.9.0

## 5.8.0

### Minor Changes

- e95a618: Add optional `beforeTake` and `onTaken` payment hooks and advisory `offline` method labels to TenderPane and Tender, and disable Take while `beforeVoid` is pending.

### Patch Changes

- Updated dependencies [b9381a5]
  - @tallyui/core@5.8.0
  - @tallyui/pos@5.8.0
  - @tallyui/primitives@5.8.0
  - @tallyui/theme@5.8.0

## 5.7.0

### Patch Changes

- Updated dependencies [6815b01]
- Updated dependencies [498c8f7]
  - @tallyui/pos@5.7.0
  - @tallyui/core@5.7.0
  - @tallyui/primitives@5.7.0
  - @tallyui/theme@5.7.0

## 5.6.1

### Patch Changes

- @tallyui/core@5.6.1
- @tallyui/pos@5.6.1
- @tallyui/primitives@5.6.1
- @tallyui/theme@5.6.1

## 5.6.0

### Minor Changes

- 77b1bf9: Receipts, reprints and receipt templates now show one “Tax exempt” row in place of the tax rows on exempt sales with zero tax.
- 7b6ba87: Order details offers a Tax exempt switch on eligible sales, and the Cart shows a single zero-valued tax row labeled "Tax exempt" for exempt orders.

### Patch Changes

- 6abc694: Editing a fee or shipping charge in the Cart now sends only the fields the cashier changed, so renaming a charge on a tax-exempt sale keeps its entered gross.
- Updated dependencies [77b1bf9]
  - @tallyui/pos@5.6.0
  - @tallyui/core@5.6.0
  - @tallyui/primitives@5.6.0
  - @tallyui/theme@5.6.0

## 5.5.0

### Minor Changes

- ac8af99: Opening a category by its tile deals its products out of the tile, and going back gathers them into it, unless reduced motion is on.
- f3c5b80: Add 58 mm and 80 mm paper width presets to PrinterForm’s editable Characters per Line field.
- 488a2d9: Catalogue now applies the Featured chip itself, as it does In Stock and On Sale, and draws it only for connectors that implement the new optional `getFeatured` product trait. WooCommerce implements it with product schema version 5, so a till resyncs its products once.

### Patch Changes

- Updated dependencies [488a2d9]
- Updated dependencies [93b4b9c]
- Updated dependencies [a26b6d0]
- Updated dependencies [fcb0216]
- Updated dependencies [baec438]
- Updated dependencies [251ab2d]
  - @tallyui/core@5.5.0
  - @tallyui/pos@5.5.0
  - @tallyui/primitives@5.5.0
  - @tallyui/theme@5.5.0

## 5.4.0

### Minor Changes

- 286840c: `Catalogue` supports controlled `termPicks` and reports changes through `onTermPicksChange`; with `items`, term pills are drawn only when that callback is passed, and the app applies the picks.
- f9e82d9: `Catalogue` applies the On Sale chip itself: it keeps products whose price, or a variant's price, is a sale price in `currency`.
- 72c8f14: CustomersList and OrdersList draw v2's skeleton rows while their data first loads (`historyLoading` on OrdersList).
- ce68841: `useRegisterSession` returns `loading` while a bound register waits for its first session snapshot. `RegisterColumn` shows row skeletons instead of the open card while `loading` is true.

### Patch Changes

- 10685ce: `Catalogue` reports the cleared search through `onQueryChange` when Enter selects a matching code and says "No products match the picked filters." when app-filtered `items` are empty but products are available.
- Updated dependencies [246c3eb]
- Updated dependencies [ce68841]
  - @tallyui/pos@5.4.0
  - @tallyui/core@5.4.0
  - @tallyui/primitives@5.4.0
  - @tallyui/theme@5.4.0

## 5.3.0

### Minor Changes

- 9a3f9fe: Product cart lines get the swipe strip with Remove only: drag or press the Total to open it, or fling the row off.
- 27f5f5d: A cart fee or shipping row now opens onto Edit and Remove with a leftwards drag, as WCPOS v2 does: let go past half the strip and it opens; drag past the remove point (60 % of the row, and at least 56 px past the strip) or fling it fast past the strip and the line is removed. Reduce motion snaps instead of animating. Pressing the Total still opens it.

### Patch Changes

- 9943567: ADR-048's rounding tolerance counts discounted lines on a store that taxes each discount as its own row. `TallyConnector` gains an optional `discountsAreTaxedRows`, and `needsAttention` takes a matching option, which `OrdersList` reads from the connector. When it is set, a `total_mismatch` bridge is a notice only up to ⌈(lines + fees + shipping + discounted lines) / 2⌉ minor units, where a discounted line is one the `order.create` payload sends with `discountMinor` above 0. Without it, nothing changes. `@tallyui/connector-vendure` sets `discountsAreTaxedRows: true`; an app that builds its own connector object must set it too. The vendurepos plugin must count its per-rate tolerance T from the same rows of the payload (vendurepos/app#532). The bound was probed on tax-exclusive lines of quantity 1; inclusive channels, quantity above 1, fees and shipping were not probed.
- Updated dependencies [9943567]
  - @tallyui/core@5.3.0
  - @tallyui/pos@5.3.0
  - @tallyui/primitives@5.3.0
  - @tallyui/theme@5.3.0

## 5.2.0

### Minor Changes

- fd25afd: **Behaviour change.** Cancel order on store and Give back and cancel are offered only while the register session that took every till payment is still open, and the outbox checks again when the store answers. An app that wires `onCancelOnStore` (5.1.0) loses the button until it passes `OrdersList`'s `openSessionId` and `useOrderOutbox`'s `openSessionId`. An app with no register sessions loses it. Once that session has closed, a manager must settle the sale in the store's admin.

  A refused sale left part paid on the store can now offer “Give back and cancel” through `OrdersList`'s `onReverseOnStore`. The WooCommerce connector implements the optional `RefusedOrderSettlement.reverse`: it voids only the till's recorded manual payments, then reads the order again before cancelling. The outbox's `reverseOnStore` keeps the attempt, command ids and confirmed voids across retries. The till names each payment to give back by hand and leaves that money out of its expected figures; if a step fails, the row stays in Needs attention with the confirmed progress.

  The cancel notice of 5.1.0 was wrong. It asked for cash given back after Cancel order on store to be recorded as a pay-out, which counted that cash twice against the store's figures. It now lists what to give back, and the till's expected cash, drawer terms and closure leave out the payments of an order cancelled on the store and each payment the store confirmed voided.

- 7cff720: Refunds price from an order line's as-sold figures when the store sends them: `StoreOrderLine` gains optional `soldTotalMinor`, `soldTaxMinor` and `returnedQuantity`, which connector-medusa maps from MedusaPOS plugin contract 7. A connector may declare `lineTotalsShrinkOnReturn` (connector-medusa does); the refund form then refuses a partial refund of a line without sold figures and asks for the store plugin to be updated. New `useOptionalConnector()`. Other connectors are unchanged. The medusapos app must pass the store's own rejection message (money_drift) on to the cashier: reject the refund form's confirm with an Error carrying that message, or pass it as `error`, and the form shows it as written.

### Patch Changes

- Updated dependencies [474f0bd]
- Updated dependencies [429e1ae]
- Updated dependencies [fd25afd]
- Updated dependencies [809d968]
- Updated dependencies [7cff720]
  - @tallyui/pos@5.2.0
  - @tallyui/core@5.2.0
  - @tallyui/primitives@5.2.0
  - @tallyui/theme@5.2.0

## 5.1.0

### Minor Changes

- 977dd67: A refused sale whose order the store created with nothing paid can now be cancelled on the store from the till. `@tallyui/pos` adds `canCancelOnStore`, `settledOnStore` and the outbox's `cancelOnStore`, and `useOrderOutbox` takes a `storeSettlement` option (the connector's `cancel` for the open store) and returns `cancelOnStore(orderId)`. The till stores where the cancel stands on the order as `storeSettlement`: `pos_orders` goes to schema version 22, an identity migration that is one-way, like version 21 (an older build opens a version-22 store but shows none of its orders; the sales it rings meanwhile are migrated in when the till opens at 22 again). A settled row (cancelled or gone on the store) leaves `needsAttention` and the outbox's `rejected` count, and `requeue()` never resends a row with a settlement. `discard()` now keeps a refused sale whose order the store created and resolves to false: the till settles that order instead. `OrdersList` takes `onCancelOnStore`, which adds "Cancel order on store" behind a confirm dialog; with it, such a row has no Retry, except a stock refusal, whose Retry reads "Try the payment again". `OrderSyncNotices` says where the cancel stands, never with the store's code or message.
- f20b7d2: `Cart` takes `taxDisplay`: `'itemized'` (the default, one tax row per rate, as before) or `'single'`, one Total Tax row with the order's total tax, tagged Including or Excluding tax and drawn only when that tax is not 0, as WCPOS v2 does when the store shows its tax as one total. `taxLabel` now gets a second argument, `{ code, ratePpm }`, so a platform can name two rates with the same percentage apart by their tax code; a one-argument `taxLabel` keeps working and the default label is unchanged. Receipts, `CartTotal` and every order figure are unchanged.
- aba5fd7: A refused sale whose order the store created part paid can now have the rest recorded on the store from the till, with no new money taken. `@tallyui/core` adds `SettlePayment`, `SettlePayRequest` and `SettlePayResult`, and `RefusedOrderSettlement` gains an optional `pay`. The WooCommerce connector's `pay` reads the order, records the till's unrecorded payments under new ids only when the store's amount due is exactly their sum and the order is still open, then reads it again: only a completed order is `done`. `@tallyui/pos` adds `canPayRestOnStore`, `unrecordedLegs` and the outbox's `payRestOnStore`; `useOrderOutbox`'s `storeSettlement` option takes the connector's `pay` too and the hook returns `payRestOnStore(orderId)`. The attempt and its payment ids are stored as `storeSettlement` (kind `pay`) before the call, so a repeat sends the same ids; no schema change. `settledOnStore` now counts a `gone` settlement as settled only when the store had recorded nothing. `OrdersList` takes `onPayRestOnStore`, which adds "Pay the rest on store" behind a confirm dialog naming each payment to record; with it, a row with money recorded on the store has no Retry. `OrderSyncNotices` says where the pay stands, never with the store's code or message, and a cancelled sale with cash legs now asks the cashier to record any cash they gave back as a pay-out.
- 27a3830: A WooCommerce POS 2.0 sale the store refused after it had created the order now says so. The transport adds the order's `displayId` next to `orderId` in the refusal's `error.data`. The new `storeOrderLeft` in `@tallyui/pos` reads that order's reference and how much was recorded on it at the refusal. `OrderSyncNotices` shows it under the refusal sentence ("Order #1001 was left pending on the online store. Nothing was paid there.", or "left part paid" with the amount and the total), and uses the general refusal sentence in place of `invalid_payload`'s for such a sale. `needsAttention` keeps such a sale even when it was marked handled.

### Patch Changes

- 1584891: Cash rounding (ADR-094): a closed cash sale's rounding now stays under one increment. A cash part pick rounds against the sale's earlier rounding, so two cash picks of 3.33 at a 0.05 increment take 3.35 and then 3.30, closing at 6.65 rather than 6.70; a pick that reaches the rounded due settles the sale. The zero-remainder write-off goes on the last cash leg, falling back to the last leg only when no cash leg counts.

  `roundedPickTarget` takes the sale's live entries as a new optional third argument; a call without it rounds the pick on its own, as in 5.0.0.

- 79ccd4d: `@tallyui/pos` adds the pure `writeOffLeg` helper, which `addTender` and the tender pane's 16-entry check both use for the leg a zero-remainder cash write-off goes on (the rule is in the cash-rounding entry above), so the two always agree (#1365). Cycles of voiding an earlier card and taking cash at zero after a pick can no longer write off one remainder after another and undercharge the sale.
- Updated dependencies [977dd67]
- Updated dependencies [1584891]
- Updated dependencies [79ccd4d]
- Updated dependencies [2ef5a3d]
- Updated dependencies [b1962cf]
- Updated dependencies [aba5fd7]
- Updated dependencies [27a3830]
- Updated dependencies [93fb2b9]
- Updated dependencies [f34ab3c]
- Updated dependencies [f20e9ed]
  - @tallyui/pos@5.1.0
  - @tallyui/core@5.1.0
  - @tallyui/primitives@5.1.0
  - @tallyui/theme@5.1.0

## 5.0.0

### Minor Changes

- f0fac39: Back opens a v2-style cancel-payment view when money was taken. It lists the cash to return (each cash payment's own amount after its change), what is voided and what is refunded. A payment on a store-covered reopened sale that cannot be voided shows a refund line, and the sale can only be parked.

  A correction to #1214's note: only a cash `addTender` by amount with nothing due is refused with `NOTHING_DUE`. A `setTender` or old-draft cash payment still records the amount handed over until finalize nets it.

- 501e189: A cash payment that settles a sale under its method's rounding records the difference in `Order.cashRoundings`, counted in the total and stored in `pos_orders` 21 (identity migration). A rounded sale needs a store whose connector declares the `cashRounding` capability on `ServerCapabilities`; without it the till does not round, finalize refuses an order with entries, and `precheckCommand` refuses `cashRoundings` as `invalid_payload`.
- 7ea0d85: Catalogue `tableRow.expand`: an expanded variable product's variant rows get v2's filter bar above them, with one select per option group of two or more values to narrow the rows, and a Collapse chevron that folds the row. The filters clear when the row collapses.
- 741611c: `afterVoid(leg, voided)` on `TenderLedger`, `TenderPane`, `Tender` and Cart's `tenderLedger`: runs after a void that `beforeVoid` approved, with `voidTender`'s result, so a host reverses a journalled void the till refused. A leg's `beforeVoid` now runs once across every mounted ledger and the cancel-payment view (#1271).
- d104073: Add the parked needs_admin command outcome while preserving transport retries.
  Keep a marker on pending refunds and expose RefundNeedsAdminNotice with Check again.
  Tell cashiers when stuck sales need a manager in the store admin.
- f0aaa2f: Add cashRoundingMinor to return an order's cash rounding with its final line refund, and cashIncrementMinor to show a notice when a cash refund cannot be paid exactly.
- fecef2c: SettingsLayout takes navOpen and onNavOpenChange, and a navSlot function receives closeNav so a pick closes the stacked menu.
- ed0458d: TenderLedger, Cart's tenderLedger, TenderPane and Tender take beforeVoid, a host hook that runs before Cancel payment voids a leg.

### Patch Changes

- e9b7baf: A taken tender leg is kept until voided: `setTender`, `startTender` and Back keep it, `removeTender` refuses it with `PAYMENT_TAKEN`, and `newSale` refuses an unfinished sale holding a captured one. The tender pane voids a till leg the store refuses instead of removing it.
- 6c7838f: On web, hovering a cart line's Total peeks the row 16 px left on v2's bounce, hinting that the Total opens the strip; hovering out brings it home. Reduced motion, an open strip and a leaving row do not peek.
- a502b9d: A cash payment taken through `addTender` records its own change, so `Order.paidMinor` and `changeDueMinor` no longer include change after a cash overpay; a cash payment with nothing due is refused.
- 469e97a: On a store with cash rounding, a cash payment for picked items now rounds its own amount to the cash step and records its own rounding entry, so the change given matches the cash actually taken (for example, items of 3.33 paid with 5.00 take 3.35 and give 1.65 change).
  A later cash payment for the rest rounds only the rest. A card payment for picked items is never rounded, and picked items that round to nothing in cash are refused, with a message.

  While another payment is in progress, a cash payment for picked items must be a whole number of cash steps (`CASH_WAITS_FOR_PAYMENT`). A sale takes at most 15 rounded cash payments for picked items, so that the order the store receives stays within its 16 rounding entries (`CASH_PICK_LIMIT`, `CASH_PICK_ENTRIES_MAX`). Once the sale has 16 entries, a cash payment that would add another is refused, and the rest is taken by another method (`CASH_SETTLE_LIMIT`).

  New pure helpers: `roundedPickTarget` and `remainderEntriesMinor`.

- fe90c94: The sale rounds once in cash: a cash leg that settles after a void, or after a reopen with new lines, rounds the sale's unrounded remainder.
  So the customer pays the one rounded total.

  **Breaking signature change for outside callers:** `roundedDue` and `tenderRounding` take the sale's live rounding entries as a new last parameter; a caller that leaves it out rounds a sale that already has live entries a second time. `voidTender` now refuses to void a payment carrying a rounding entry while a later live cash payment carries one (`VOID_LATER_CASH_FIRST`; the pure rule is the new `cashVoidRefusal`).

  In the components, Cancel and void now voids the taken payments latest first, and a void the core would refuse never reaches `beforeVoid`.

- ffe94bd: A store whose only method is rounded cash is told to void its latest rounded cash payment (or park the sale) at the 16-entry settle limit, instead of to use another method.
- 75678a0: With a payment in progress, a cash leg that is not a whole number of cash steps is refused with `CASH_WAITS_FOR_PAYMENT` (ADR-094), instead of recording an amount no coins can make; the tender pane disables Take with the same message.
- 8db58a3: The tender pane shows a change amount only when Take is enabled. Before, a payment still in motion for the whole balance left Take disabled, yet a cash entry showed a large green "Change" for the full amount.
- 0f77b6c: The customer email error is read from the `customers.invalid_email` catalogue key, so apps can translate it.
- 43520ae: The customer search and save error texts are read from the `customers.error_*` catalogue keys, so apps can translate them.
- 322fc9a: The packed types now load the `className` augmentation for react-native (`ViewProps`, `TextProps` and others), so an app that installs from npm no longer gets TS2322 on `<HStack className>`.
  An app that declares its own `className?: string` is unaffected. An app that declares `ViewProps.dataSet`, or one of the same props with a different type, must match ours.
- b5c6059: `OpenSaleTabs`: the + cell widens from 48 to 112 pt and the "New" label fades in when the blank cart becomes current, and narrows and fades back out when it stops being current, as in WCPOS v2. Reduced or unknown motion jumps straight to the end state.
- db82f0d: `@tallyui/components`, `@tallyui/pos` and `@tallyui/storage-sqlite` no longer ship their `*.test-d.ts` type-test files, matching `@tallyui/core` and `@tallyui/primitives`.
- 585bb79: The sales report and the Z carry a sale's cash rounding (ADR-094) as its own figure, so net, tax and rounding add up to gross. `SalesTotals` gains a required `roundingMinor`, and `netMinor` is now gross less tax less rounding, the pre-tax amount the product rows add up to; `ReportOrder` gains an optional `roundingMinor`, set by `reportOrderFromPosOrder`. `writeClosure` records a session's rounding as `breakdowns.cash_rounding_minor` (only when non-zero; `closures` stays at schema version 0), and `buildClosureDocument` shows it as `closure.cash_rounding` (`name`, `amount`, `amount_display`) with `has_cash_rounding`, labelled by the new `cash_rounding` label key ("Rounding"). The Taxes card and the taxes panel show a Rounding line when the period has one.
- b865f35: `useSale` returns `tenderHeld(paymentId)`, true when `setTender` keeps that payment. The tender pane offers the in-place terminal reference only for a payment `setTender` would replace, so a captured card payment a resumed draft kept with no `takenAt` no longer gets the input, and typing in it no longer records the card payment a second time.
- a353d7c: The Tile Size, Tile Fields and Columns headings in the catalogue and cart settings forms now carry `aria-level` 4, so they sit below a host card's title instead of rendering as an h1.
- 5eb584c: `TabsList` lays its triggers out in a row by default, as on the web; pass `flex-col` to stack them.
- 6fd93ca: Take is disabled while legs in motion cover the balance, and a stale NOTHING_DUE clears when a leg's status changes.
- 9c6ad4b: Tender's part payment and "can't give change" hints measure what is still due after payments in progress, as Take does (#1327).
- bcbb929: Tender no longer shows the "Part payment · … left after this" hint while Take is disabled (a payment in progress already covers the balance).
- 1fc5e66: A cash part payment that no cash can make is refused. The till offers the nearest payable amounts.
- 8ab788a: The tender pane no longer shows a rounded cash due on a store whose connector does not declare cashRounding; it shows and takes the exact due.
- Updated dependencies [3132605]
- Updated dependencies [f0fac39]
- Updated dependencies [e9b7baf]
- Updated dependencies [a502b9d]
- Updated dependencies [469e97a]
- Updated dependencies [fe90c94]
- Updated dependencies [501e189]
- Updated dependencies [75678a0]
- Updated dependencies [9cd0f2f]
- Updated dependencies [bfab53c]
- Updated dependencies [86f3d40]
- Updated dependencies [96f8789]
- Updated dependencies [322fc9a]
- Updated dependencies [c67f2b0]
- Updated dependencies [6e28dd6]
- Updated dependencies [cda1585]
- Updated dependencies [fd62b68]
- Updated dependencies [c283168]
- Updated dependencies [db82f0d]
- Updated dependencies [d4c0002]
- Updated dependencies [d104073]
- Updated dependencies [2ebf613]
- Updated dependencies [e3884f0]
- Updated dependencies [f6f5323]
- Updated dependencies [422a96b]
- Updated dependencies [1483634]
- Updated dependencies [1c41466]
- Updated dependencies [97d9671]
- Updated dependencies [585bb79]
- Updated dependencies [aa37c6c]
- Updated dependencies [b865f35]
- Updated dependencies [01626c6]
- Updated dependencies [dbbbc16]
- Updated dependencies [3b441fd]
- Updated dependencies [3cd4444]
- Updated dependencies [8e15960]
- Updated dependencies [837bb5f]
- Updated dependencies [710b62f]
- Updated dependencies [04c375d]
- Updated dependencies [e5c8503]
- Updated dependencies [1704c9d]
- Updated dependencies [eda38cf]
- Updated dependencies [6fd93ca]
- Updated dependencies [1fc5e66]
- Updated dependencies [9d7ef3a]
- Updated dependencies [5ac22b5]
  - @tallyui/pos@5.0.0
  - @tallyui/core@5.0.0
  - @tallyui/primitives@5.0.0
  - @tallyui/theme@5.0.0

## 4.2.0

### Minor Changes

- c93d08c: ChargeForm: `sku` adds WCPOS v2's "+ SKU" row to the custom item, and `onApply` carries the SKU.
- d49555b: PickStepper: WCPOS v2's per-unit pay-by-item stepper, the one Cart draws while it has a `picker`, is exported for apps that build their own cart on CartPanel and CartLine.
- 24abeb8: ProductTable takes `variationsButton`: a variable product's row shows v2's '{count} variations' button under the name, which expands its variants and never selects the row. Catalogue passes it as `tableRow.variationsButton`. Off by default.
- 90b8ce0: ReceiptEmailForm: WCPOS v2's receipt email form, the one ReceiptSheet draws, is exported for apps that draw the receipt inline; it shows "Email sent" or "Receipt email queued" itself after a send.
- 2c77798: The payments ledger shows each payment's time (`takenAt`) and `Paid in full · {time}` once the sale is paid, as WCPOS v2 does.
- cae5320: ProductVariantPicker: `VariantOption.dimmed` draws values that no variant takes as faded but pressable.

### Patch Changes

- 02feb90: `ReceiptSheetEmail.onSend`'s doc comment says what the form shows after a send, instead of saying the form closes.
- f0a8c08: The receipt email form shows "Could not send the receipt." when `onSend` returns an empty string or fails with an empty message, instead of showing nothing.
- beb6a55: SyncStatus says "The online store didn't say which POS plugin version it runs." under the sending or retry line when that is why sales wait.
- Updated dependencies [ca99ab3]
- Updated dependencies [3ea4653]
- Updated dependencies [2715c1a]
- Updated dependencies [e546a27]
- Updated dependencies [f3f85f7]
- Updated dependencies [61dbe03]
- Updated dependencies [99d6063]
- Updated dependencies [faa5656]
  - @tallyui/pos@4.2.0
  - @tallyui/core@4.2.0
  - @tallyui/primitives@4.2.0
  - @tallyui/theme@4.2.0

## 4.1.0

### Minor Changes

- 32852af: `OrdersList` takes `onReopen` and `onResume`. With `onReopen`, a sale the store refused with `coupon_invalid` or `total_mismatch` shows "Reopen" in Needs attention. When the coupons can't be carried exactly, it also offers "Reopen without the coupon: (amount) to collect". It never drops the coupons on its own. A reopened row reads "Reopened as a parked sale." and shows Resume when `onResume` is passed. Without either prop nothing changes.

  Refusals with these two codes now have their own sentences. In the tender ledger and pane, a held leg shows no Cancel payment, Remove payment or terminal reference. A held leg is money taken before the sale was reopened, or money the store or a closed register's closure already holds.

### Patch Changes

- 52dda13: A closing line keypad no longer swallows the click meant for the next one.
- Updated dependencies [26573b4]
  - @tallyui/primitives@4.1.0
  - @tallyui/core@4.1.0
  - @tallyui/pos@4.1.0
  - @tallyui/theme@4.1.0

## 4.0.1

### Patch Changes

- Updated dependencies [af47cbc]
  - @tallyui/pos@4.0.1
  - @tallyui/core@4.0.1
  - @tallyui/primitives@4.0.1
  - @tallyui/theme@4.0.1

## 4.0.0

### Minor Changes

- 23eb0e4: `AccordionContent`'s `className` now goes to the inner padded view (default `pb-4 pt-0`) instead of the outer collapsible container, as in WCPOS v2. This changes what the prop means: a class that used to style the outer container (a border or `overflow-*`, say) now styles the padded view inside the fold, and a padding class now replaces `pb-4 pt-0`. No in-repo caller passed `className`.
- 3c4b81b: `AccordionTrigger` draws WCPOS v2's 18px down chevron, on the right by default or before the label with `chevronPosition="left"`, and takes `headerClassName` for the outer header (merged after `flex`). The chevron turns 180° and dims to 0.8 opacity over 250ms as the item opens and back over 200ms as it closes; `AccordionContent` folds open and shut over 200ms on v2's ease, and stays mounted until the fold ends. Under reduced motion both are instant, and `forceMount` content does not fold.
- dff924f: AddedToCartToast: v2's one 'added to cart' toast that updates in place and counts a burst of adds.
- cb3f141: AddressEditor edits an order's billing and shipping as WCPOS v2's address rows: an add button until an address is present, then a summary row with Edit and Remove, and shipping Same as billing until the cashier uses a different address.
- 83eebf9: AddressFields edits a CustomerAddress's parts (country and state pickers when the app passes them, Email on request, an emptied part removed), and ShippingAddressFields shows shipping as Same as billing until the cashier uses a different address.
- 8f03c07: BarcodeScanningSettings takes an optional test prop: WCPOS v2's Barcode Scanning Test verdict (scan or typing, Apply suggestions, Shift and trailing Enter notes) for an analysis from analyzeScanTrace.
- b9fece2: New `BarcodeScanningSettings`, a port of the Scanning section of WCPOS v2's Settings › Barcode scanning: the scan threshold, minimum length, prefix and suffix, reported through `onChange` as they change.
- 4319b3c: Cart: fees and shipping are rows in the cart's Qty / Item / Price / Total columns (the entered amount under Price, the display amount under Total), after the lines, as in WCPOS v2.
- e9b3851: Cart: a fee or shipping row's Total opens WCPOS v2's line strip, a solid Edit and Remove under the row. Edit opens the charge form on that charge and applies with `updateFee` / `updateShipping`; Remove removes it. Replaces the Remove button under each charge row.
- 0d649c7: Cart takes `chargeTaxSwitch={false}` to hide the Amount Includes Tax switch on fees and shipping, so a new charge takes the store's tax mode.
- abf76a8: New `CartColumnsForm`, v2's Cart Settings › Columns. It has Show switches, nested Split, SKU and On Sale switches, Move up/down, and an optional Restore Default Settings button. It emits a `CartColumnSettings` value for `Cart`'s `columns`.
- 1c5d2f7: The cart's `columns` setting gains v2's column `order`, the `price.onSale` switch for the struck regular price, a read-only `regularPrice` column, a translated Split link and SKU head, and the newly exported `CartColumnId` type.
- 64d2391: `Cart` takes `orderDiscountChips` (default `true`): pass `false` to leave out the applied order discounts' chips under the lines when the app draws them itself, e.g. as a removable Discount row in `afterSubtotal`.
- dea8966: `Cart` takes an optional `picker` for WCPOS v2's split-by-item bill: the cart turns read-only and each unpaid line shows this payment's `− n of unpaid +` stepper with what the picked units add. `CartColumnHeads` and `CartLine` take an optional `picking`, which heads the quantity column "This payment" and widens it for the stepper; `Cart` sets it while `picker` is on.
- 3b2f99a: `Cart`'s `lineCommit="close"` now gives the price popover WCPOS v2's write-on-close keypad too: Done, Escape discards, and any other close writes the typed price through the same price path and `onPriceChange`. A price refused on such a close shows under its line until that line's next price write. `LinePopover` takes `onCloseRefused`, called with the refusal when a `commit="close"` write on a close other than Done is refused.
- c34fc71: `CartTotal`'s tax rows keep the rate's own label and carry WCPOS v2's tag beside it: "Including tax" when `taxInclusive` is `true`, "Excluding tax" when it is `false`, and no tag when it is absent. The old `incl. ` label prefix is gone. Each tax row has the test id `cart-total-tax-<index>`.
- 24f2f88: `CartTotal` takes `fees` and `shipping` and shows a Fees and a Shipping row between Discount and the tax rows when each is not 0, and `Cart` passes the order's fee and shipping lines, so the cart's totals add up to its total, as in WCPOS v2.
- ae1b243: `CashierSheet` gains v2's drawer door: the opt-in `drawer` prop (`CashierSheetDrawer`) draws "In the drawer" under "Your sales today" with the app's figure, the opener line and the register verbs, and calls `drawer.onOpen` when pressed.
- 530744b: `CashierSheet` gains v2's "Hand the till to" and hold notices: the opt-in `handTo` prop (`CashierSheetHandTo`, `CashierSheetCashier`) lists the other cashiers with their open carts and calls `handTo.onHandTo(id)` when a row is pressed; `paying` shows "Finish the payment first" and holds the rows; `awaitingStore` shows the "Awaiting store" notice.
- bef8aeb: `CashierSheet` gains v2's Store and Register rows: the opt-in `store` and `register` props (`CashierSheetPlace`) draw the name with a "Switch" verb that calls `onSwitch` so the app opens its own picker, and a `heldReason` line under the row that holds Switch.
- cb8d977: New `CashierSheet`: WCPOS v2's cashier sheet on the right edge, with the header (avatar, name and the store · register · "since" line), "Your sales today" and Sign out. It displays what the app passes and calls the app back; Sign out never closes the sheet itself, so the app can ask through `SwitchConfirm` first.
- dedcdd3: Catalogue: optional inStockKeepsBackorder keeps backorder products in the grid while the In Stock pill is on (default off, unchanged).
- 0bdf81c: `Catalogue` takes `rowsSlot` (a `ReactNode`, default none): WCPOS v2's rows between the filter chips and the products (its `ListColumn` `rows`), for notices such as "Price check only until the register is open.". It renders under the header, above the grid, the table or the category tiles, with a 16 px gutter around and between the rows. Without it the catalogue renders as before.
- 7134b8f: `Catalogue` takes `searchAccessory` (a `ReactNode`, default none), rendered at the end of the search row as WCPOS v2 puts the Product settings button beside its search; the Grid/Table `ViewToggle` (`showViewToggle`) moves from the status row into the search row, after the camera scan button, as in v2; an empty accessory (`false`, `null`, `''`) draws no row.
- a4b08be: New `CatalogueSettingsForm`, v2's product settings: Tile Size (an Auto switch, then a 2 to 8 slider) and a Tile Fields switch per tile word, with an optional Restore Default Settings button; it emits `gridColumns` for the catalogue view state and a `TileFields` for `Catalogue`'s `tileFields`.
- de520e5: Catalogue: optional `termPills` shows a searchable single-select term pill per term group (e.g. per Vendure facet) and filters the grid by the picks.
- 704a0d1: `Catalogue` takes optional `tileFields` (v2's Tile Fields), which hides or shows a grid tile's name, price, on-sale strike, SKU, barcode, categories and stock. `ProductPrice` takes optional `showWas`. Without them, tiles and prices render as before.
- 803bbca: Catalogue: `variationsStyle="drill"` swaps the grid for a variable product's variant tiles (option chips, price, stock), with the product's tile first as Back, as v2's "Open in place".
- 7be2853: `ViewToggle` takes `variant: 'icon'`, WCPOS v2's single view-mode button: one press switches to the other view (testID `view-toggle` on the control and `view-toggle-<next view>` on the button, labels "Switch to grid view" / "Switch to table view"). `Catalogue`'s search row now draws that form, and caps the search field at `max-w-160` on wide windows (not phones: width < 768 or height < 480), as in v2's PageBar, with the row's controls at its right end.
- fe3bd2a: With `categoryBrowse="tiles"`, an open category's grid starts with the category itself as a back tile (`CategoryTile` gains `back` and `accessibilityLabel`), and a search typed inside a category leaves it and searches every product, as in WCPOS v2.
- c5fd7f0: `CategoryTile` takes `stacked` and `mark` and falls back to the initial when its photo fails to load, and the `Catalogue` category browse root draws every tile as a stacked v2 poster with its folder or grid mark, hides empty categories, and ends with a "N categories · M products" footer.
- 2c680ad: `ChargeForm` takes `allowPercent` (a currency-or-% unit toggle on fees) and `pricesIncludeTax` (an Amount Includes Tax switch on fees and shipping that starts at the store's tax mode, hidden on a percent fee, which is always of the cart in the store's mode), as WCPOS v2's Add Fee and Add Shipping do; `Cart` passes both and shows a percent fee's Price cell as its percent.
- 1a77108: ChargeForm follows v2's charge rules: a blank name takes the kind's default (Fee, Shipping, Product), and a fee must be above zero, with v2's messages.
- 1b2caa8: ComboboxContent takes WCPOS v2's size: 20rem wide (never narrower than its trigger) and at most 18.75rem tall. The new ComboboxList holds the items and scrolls past that, while an input above it stays in place.
- a1e2b3f: `CartFoot` takes `note?: { text, onPress }` and `Cart` takes `checkout.note`, drawing WCPOS v2's note row above the Checkout button. It is hidden when the note is empty, quiet at rest, and on hover or focus washes and shows an edit glyph (always shown on a coarse pointer). It is 36 px high with a 44 px touch target, and pressing it calls `onPress` so the app opens its note editor.
- 028c0e3: `Catalogue` takes `categoryBrowse: 'chips' | 'tiles'` (default `'chips'`). With `'tiles'` and `showCategoryNav`, the catalogue opens on WCPOS v2's browse root: All products, then each category as a `CategoryTile` poster with its product count and picture. A tile opens its products under a "Categories › name" breadcrumb whose first crumb goes back.
- 8c87fd8: Adds `ConfirmDialog`: a title, an optional description, Cancel and a confirm button (destructive by default). It opens from a `trigger`, or is controlled with `open` and `onOpenChange`. Settings › Customer display's Forget dialog uses it.
- 827e008: ConnectivityToast, WCPOS v2's 'Device went offline' / 'Website is unreachable' / 'Connection restored' toast for a connectivity change that holds 5 s.
- 4341a30: CustomerDropdown pages: `browse(page)` and `search(query, page)` load the next 50 at the end of the list, as v2 (absent support: one page, as before).
- 3f73c6f: CustomerDropdown: optional `browse` lists customers under Guest for an empty query, as v2 does (absent: unchanged).
- d3f8db3: CustomerDropdown: Guest shows the person glyph on the chip, and optional onEditAddress/hasAddress add v2's address pin beside the chip (absent: no pin).
- 924000d: CustomerDropdown: the customer chip opens a search dropdown anchored to it (Guest first, then results), as in WCPOS v2.
- 6b173bb: DialogContent and AlertDialogContent: fade and scale in and out with WCPOS v2's dialog motion (150ms, scrim 150ms in / 200ms out); instant under reduced motion.
- 25f8f86: `ListRow` gains `size="sm"` (the row height token, 44 at Regular) and `selected`, v2's current-row mark: the row is painted `bg-muted` with a primary bar on its left edge, `selected={false}` keeps the bar's room, and the state is announced as selected (checked on a radio or checkbox).
- 8980084: `ListRow`: one flush row of a list as in WCPOS v2: a hairline under it, `leading`, body and `trailing` slots, the press and fine-pointer hover wash, the disabled dim, and a `button` role only when it has an action.
- fae1b1a: `@tallyui/core` adds `MoneyFormatProvider`, `useFormatMoney` and `useCurrencySymbol`. `@tallyui/pos`'s `CurrencyProvider` renders the provider, and every `@tallyui/components` money amount and money-input symbol now reads the store's money format when one is provided. Without a provider, nothing changes. `discountLabel` takes an optional formatter as its third argument.
- 79e5c03: OrderNoteSheet, WCPOS v2's Order details note field; Cart's optional noteSheet opens it from the ⋮ menu and the note row and writes the sale's note (no change without the prop).
- 358fa6a: OrderStatusBadge renders as StatusBadge, as in WCPOS v2: a coloured dot and a foreground `text-sm` word with no tinted pill behind it (the `bg-*/15` wash, rounded corners and padding are gone). `className` still lands on the row, so an app that wants a background can pass one.
- 64f30f9: RegisterBar draws its pill as WCPOS v2's warning dot and word, and its optional `awaitingStore` counts the sales still to send: 'Offline · N sales to send' offline, 'N sales awaiting store' online when no other pill shows.
- 96e5b2c: RegisterCount's cash field is a large figure with the currency symbol in the field, as WCPOS v2's count. ClosureSheet leads with the cash variance as a large signed figure under "Variance · short/over/Exact", over Counted and Expected boxes; `closure-counted-cash`, `closure-expected-cash` and `closure-variance-cash` now hold the figure alone (e.g. "€63.30", "−€36.70"); other tenders are unchanged.
- 502090c: `RegisterPanel` takes an optional `openedBy: { name, avatar? }` for the side sheet: the opener's name ends the header line in place of "Cashier", and WCPOS v2's "opened HH:MM by" line with the opener's avatar (or initials) sits under the drawer figure; without it nothing changes.
- 5f8a7a7: Adds `SalesCardPanel`: the Sales room's Payments, Top products, Categories and Taxes cards open their figure in full in a right-hand panel, with a title, an optional scope line, a table with a total row, the order count and gross (and any missing cost) in the footer, Close, and Export CSV when `onExportCsv` is given. A `SalesCards` head that opens a panel is now 44 pt tall, dims on press and shows a chevron after its figure; without `onOpenCard` the cards are unchanged.
- b050d25: DialogContent side="right": slides in and out with WCPOS v2's panel motion (250ms in, 200ms out, scrim fade); instant under reduced motion.
- a6b7b9a: StatusBadge: a status as a coloured dot and a word, as in WCPOS v2. Variants `default`, `ok`, `warning`, `bad`, `info`, `muted`; `size="caption"` for a row's state line or a log level.
- 0a9e866: `ToneDisc`: the round tone mark a state leads with, as in WCPOS v2: a wash and one glyph per tone (`ok`, `warning`, `bad`, `info`, `muted`), sizes `sm` 44, `default` 56 and `lg` 96, and an `icon` override. Adds the `CheckIcon`, `AlertTriangleIcon`, `AlertCircleIcon` and `InfoCircleIcon` glyphs. Needs `@tallyui/theme` with the tone tokens.
- 10760f4: Nine Tabler nav icons from WCPOS v2's rail: CashRegisterIcon, GiftIcon, ReceiptIcon, DiscountIcon, UsersIcon, ChartLineIcon, ActivityHeartbeatIcon, SettingsIcon and MessageQuestionIcon.
- 13f14a8: CustomerEditor adds or edits a customer: CustomerForm with its AddressEditor, an explicit Save and Cancel, and the store call, with Save online only.
- a95ffbf: CustomerForm can take billing and shipping through AddressEditor, an optional Company field and an email error from the caller, and its field labels are translated.
- 66ba608: `CustomerPicker` takes `showAvatar` to draw v2's initials on each result row, and `withGuest` to draw a Guest row above the results that picks `null`, as v2's customer select does. Both default to `false`.
- db64a8f: New `CustomersList`: WCPOS v2's Customers screen search field and customer rows (avatar, name, email, city and country), with empty, no-results, loading and error states, drawn from props.
- 687c1f0: Dialog: opt-in `showClose`/`closeLabel` on DialogContent and `bordered` on DialogFooter draw v2's corner close and footer divider; defaults unchanged.
- fca7e93: DiscountForm: `layout="dialog"` gains v2's Quick discount / Coupon tabs when `onApplyCoupon` is passed. The Coupon tab picks one of the app's `coupons` (the new `DiscountCoupon` type) from a searchable list and applies it; a refusal shows inline and the dialog stays open. Without `onApplyCoupon` the dialog renders as before.
- f9d9e6b: DiscountForm `layout="dialog"` (v2 Add Discount) and an optional `title`; the default rendering is unchanged.
- 9a7a39f: DiscountForm: the Coupon tab gains v2's "New coupon" (+) button through `onNewCoupon`, disabled with a reason through `newCouponDisabledReason`.
- ad3f7f6: The customer-display settings say when the store no longer recognises this till, instead of asking the cashier to sign in again.
- 2aed43a: The drill (`variationsStyle="drill"`) has a "Products › name" crumb above the variant tiles, and Escape on web goes back to the products.
- 9546b46: With `variationsStyle="drill"`, `Catalogue` draws a variable product's grid tile stacked, as WCPOS v2 does, and each variant tile shows how many of that variant the cart holds, counted from a `cartLines` line's new optional `variantId`.
- 036b664: The order view says which of a sale's tax IDs, custom fields and edited SKUs a downgrade did not send to the store (`extrasNotSent`, ADR-092 condition 1).
- 26377f6: ProductFilterBar: optional `termGroups` adds a searchable single-select term pill per group (e.g. per Vendure facet) after the built-in chips.
- d034d9f: A store can report the lines whose figures it computed differently with the new `line_figures_mismatch` warning, which `parseCommandResult` and `knownWarnings` accept. `moneyDivergence(order)` gives a sale's differing order figures and line ids, and the orders list counts the differing lines.
- 42e1517: `LinePopover` gains `commit="close"`, WCPOS v2's grow keypad: a full-width Done in place of Apply and Cancel, and on a quantity a − / + stepper row that writes at once, with − turning into Remove at a shown quantity of 1 when `onRemove` is given. Escape closes without writing, and any other close writes what was typed. `Cart` opts its quantity popover into it with `lineCommit="close"` (with `lineEditor="popover"`), which drops the popover's Remove action in favour of Remove at 1; the price popover keeps Apply and Cancel. The default draws the popover as before.
- ccb28e1: PriceForm, DiscountForm, RefundForm and CashTendered read typed money in the store's separators from MoneyFormatProvider. `parsePrice` and `parseDiscount` take an optional trailing format. Without a format, parsing is unchanged; extra decimal places are still refused, never rounded (#672).
- b13aefe: product tiles show v2's press veil and the in-cart badge plays v2's count beat, still under reduced motion.
- 5f465fa: Cart: lines, fees and shipping pulse green when added (lines also on a quantity change), and tint red and collapse when removed, as in WCPOS v2; nothing moves under reduced motion.
- ed117af: MovementSheet's confirm button names the amount as v2 does ("Put €5.00 in" / "Take €5.00 out", "Put cash in" / "Take cash out" before a valid amount; no sale keeps "Record"), with v2's `register.*` string keys; RegisterPanel takes `movementReasons` to replace the reason chips per movement type.
- d5bfbaa: MovementSheet: v2's reason chips fill the reason field; `reasons` replaces the defaults.
- 52b67b4: Shell: NavRail and NavDrawer sit on WCPOS v2's sidebar wash, and the active item lifts to a white square (a tint in dark) with the selected ink. New theme tokens: sidebar, sidebar-foreground, sidebar-border, rail-accent, rail-selected, rail-selected-foreground. Apps with their own theme variants add these six to each variant.
- d2e8b04: New `Notice` band (bad, warning, info) for form errors and attention lines, ported from WCPOS v2.
- b084d5a: `OpenSaleTabs` shows how long a parked sale has waited, in hours and in the warning colour, once it has waited an hour; `OpenSale` gains `parkedAt`.
- 563e970: `OpenSaleTabs` takes a `className`, merged onto the bar's root, so an app that places the tabs at the top of the cart can restyle it.
- 2163425: OrderDetail: optional `onReopen`, `onSync`, `onReceipt` and `reopenDisabled` draw v2's pinned order footer; nothing changes when they are omitted.
- 538a2cd: OrderDetail takes optional onRefund and onDelete: WCPOS v2's Delete and Refund buttons, drawn on the left of the actions row; Delete asks for confirmation first.
- 14b1dd7: OrderStatusBadge follows WCPOS v2 on four points: `'refunded'` now uses the muted tone shared with `'cancelled'`; the muted tone's dot is `bg-muted-foreground` and its word stays in the foreground colour, so the Cancelled dot is visible; `'trash'` (Trash) and `'checkout-draft'` (Draft) join `OrderStatus`; and a status the badge does not know shows its raw string in the default (primary) tone instead of "Pending".
- f82e8cc: OrderStatusBadge: adds WCPOS v2's `'on-hold'` (On hold), `'failed'` (Failed), `'pos-open'` (POS open) and `'pos-partial'` (POS partial) statuses with v2's tones. OrderDetail's money rows centre their amounts vertically.
- c05ed6f: `OrderSyncNotices` is exported: the per-sale sync notices `OrdersList` shows (refusal, stuck since, late session, local warnings, note not sent, the store's warnings), with `children` at Retry's place, for an app's own order screen. `OrdersList` renders it and looks the same.
- 0910c36: OrderDetail: optional discount (with coupon codes), shipping (with method), fees and per-rate tax rows, and a meta line under the header, in WCPOS v2's order view order. The hairline now sits above Total.
- 61846d3: The tender pane offers every manual-capture payment method the host passes, records each as its wire method plus its own `methodId`, and labels ledger, takings and report rows with the method's title; takings and report rows key by kind and id (`legMethodId`), so two methods never merge. `takingsByMethod` returns an object with no prototype; read it with `Object.hasOwn`, not `hasOwnProperty`.
- f6e680d: POSLayout: `tabBar="bottom"` draws v2's phone tab bar (Products / Cart with a count) and keeps both panes mounted.
- 46d6dce: `POSLayout` takes `renderCheckout`, WCPOS v2's checkout column: when given, its result takes the products column's place and the browse slot unmounts. In the split layout the cart stays beside it (as the tender ledger); in the stacked layout it is the whole body, with no tabs. It is called with the layout in force, so the pane can draw its own ledger when the cart is not on screen.
- e711ff6: POSLayout takes an optional columnKey: a new key fades the split checkout column in, as WCPOS v2 keys its column (e.g. tender to receipt).
- d7435c8: Receipts and the orders list show what the store owes back on a reopened sale as Refund due (`ReceiptData.refundDueMinor`, `refundDueOf`); the receipt's change no longer includes it.
- 999bccc: New PrinterForm: the add/edit printer form for PrintingSettings's onAdd and onEdit (network and Print Dialog printers), props only; the app saves the draft.
- cd10735: `PrintingSettings` routes each receipt, report and closure template to a printer: new optional `templates`, `routing` and `onRoutingChange` props, with an Auto choice that shows the printer `resolvePrinter` picks. Without `templates` it renders as before.
- 5085261: PrintingSettings takes optional onCopySetupReport and onOpenHelp: each printer's menu gets a "Copy setup report" item that calls the app's handler, and a "Having trouble?" link under the printer list calls onOpenHelp, as in WCPOS v2.
- 257aafa: New `PrintingSettings`, a props-only port of the Printers section of WCPOS v2's Settings › Printing: the printer list with Test Print, Edit, Set Default and a confirmed Delete, the empty state, and Add Printer.
- 1c368cf: ProductFilterBar: optional `terms` turns Category, Tag and Brand into v2's searchable picker pills; `onTermPress` still works.
- 48b07c7: ProductTable takes optional isExpanded, onToggleExpand and renderExpanded: a variable product's thumbnail toggles a block under its row, as WCPOS v2's table. Catalogue opts in with tableRow.expand, drawing each variant as a row with its option chips, price, stock and a + that adds it as the list chooser does.
- 13b6de6: `ProductTable` takes `cartQuantity(doc)`, and draws WCPOS v2's in-cart count in the add column: once the cart
  holds the product, the primary count badge takes the `+`'s place, labelled "In cart: N", and pressing it adds
  another as the `+` does. A product with variants keeps its `>`. `Catalogue`'s table view passes the counts it
  already reads from `cartLines`, as its grid tiles show them.
- 4b605c3: `ProductTable` takes `showThumbnail` and `showAddButton`, and `Catalogue` takes `tableRow: { thumbnail, addButton }` for its table view, drawing WCPOS v2's product table row: the product's thumbnail leads the row (40 px, 56 px under a coarse pointer, an initial tile when there is no image) and a `+` labelled "Add to cart" ends it, or a `>` labelled "Variations" for a product with more than one variant. The button calls `onSelect` exactly as a row press does, once. Both default off. `PlusIcon` and `ChevronRightIcon` are new exports.
- 9f3e83e: New `productsScreenColumns` and `useProductsScreenColumns` give `ProductTable` the read columns of WCPOS v2's Products screen: image, product with its variation count, stock with a Manage switch, stock status, categories and price.
- 2964ecd: `Receipt` takes `actions`: a node that replaces Print receipt and New sale (never printed), or `false` for no buttons; `newSale` is then optional.
- a51d4b2: `ReceiptSheet` takes an optional `email` prop (`ReceiptSheetEmail`) that draws WCPOS v2's receipt email form inside the sheet: "Email Receipt" opens an "Email Address" field prefilled from `defaultAddress`, an optional "Save email to the customer" switch, v2's offline notice with "Send when online", and an inline error. Send checks the address and calls `onSend`, which sends or queues in the app and returns a refusal to show or `null` to close the form. With `email` given, `onEmail` is not called; without it the sheet is unchanged.
- deb2d16: ReceiptSheet: after `email.onSend` gives null, the sheet says 'Email sent', or 'Receipt email queued' when offline (v2's copy, through the components catalogue).
- ac15b7a: `Receipt` takes an optional `printed` prop: its Print button then reads 'Print again', as `ReceiptSheet` does.
- 6d922f9: `ReceiptSheet` takes optional `printers`, `printerId`, `autoPrinterName` and `onPrinterChange`, v2's printer switcher, with Auto first. Without `printers` the Printer row shows `printerLabel` as before.
- 6b1eec0: ReceiptSheet draws v2's header close icon, footer top border and print icon; new `PrinterIcon`.
- 462cd31: ReceiptSheet takes optional onDownloadPdf and downloadingPdf: WCPOS v2's Download PDF button, drawn between Email Receipt and Print only when onDownloadPdf is given.
- 70ac42f: New `ReceiptSheet`, a props-only right-edge sheet that ports the layout of WCPOS v2's receipt print sheet: template choice, printer, the app's preview, and Close, Email Receipt and Print.
- 30c0cbf: The refund due on a reopened sale now reaches the receipt templates, ESC/POS, the WCPOS template data and the customer display, never as change (ADR-090 gate 36).
- 1234170: RegisterCount is keypad-first and folds the notes and coins tiles under "Count by notes and coins", closed by default.
  A new `onPrint` prop makes Close read "Close & print" and prints the Z report after the close lands.
- bd6fa29: `RegisterCount` folds the non-cash tender inputs under an "Other tenders" toggle, closed by default and shown only when the session expects a non-cash tender, as in WCPOS v2.
- 54c7d97: Reports: the period sales report counts a reopened sale's till money only, leaving out what the store already held, as takings do, and the Z report's breakdowns flag `tax_includes_store_paid` when its tax rates include tax on amounts paid earlier in the store (`TAX_STORE_PAID_NOTE`).
  The closure sheet shows that note when the flag is set.
- 42ca292: `SalesCards` takes `hide` (and `SalesRoom` takes `hideCards`) to leave out cards a backend's report cannot fill; without it all six show as before.
- 21ecf2b: The Sales room's Orders card shows Median and Largest, as v2 does.
- 6e191c9: New exports the platform apps copied before: `deriveSessionFigures` and `deriveVariance` on `@tallyui/core`'s browser-safe main entry; `tenderLabel` and a new `syncStatusQuiet` predicate (true when `SyncStatus` would show only "Sales are up to date.") on `@tallyui/components`.
- 26f09ed: `AppShell` takes `navFooter`, drawn at the foot of the nav rail and the phone drawer (`NavRail` and `NavDrawer` take it as `footer`), for a line such as the app version; without it nothing changes.
- d29c19c: `Skeleton` and `skeletonCount` (with `SKELETON_MAX_ROWS`), ported from WCPOS v2: a still, muted placeholder in the shape of what is loading, with `row`, `tile` and `chip` heights from the scale. `Catalogue` now draws skeleton tiles in the product tile's frame (grid view) or the table's header over skeleton rows (table view) while its first pull runs, instead of the "Loading products…" text; the text stays as the loading container's accessible label. `ProductTable` gains a `loading` prop: with no items, it draws its real header and one line placeholder per column cell instead of `emptyState`.
- cf276f5: `Tender` and `TenderPane` take `back={false}` to hide the Back button, for a host that leaves the tender stage itself (WCPOS v2's phone checkout); the default still draws Back.
- 8fbf880: The tender pane leads with the change due once the cash entered covers more than the total, with the tendered amount under it, as WCPOS v2 does.
- 40cdd3b: `TenderPane` draws WCPOS v2's Full balance chip (`tender-quick-balance`) for a picked method that gives no change, such as Card terminal. It reads "Full balance" when the entry already equals the amount due, "Full balance {amount}" otherwise, and "Exact {amount}" while a split plan is active; pressing it only sets the entry. Cash keeps its Exact and quick-cash chips unchanged. New catalogue keys: `pos_checkout.full_balance` and `pos_checkout.full_balance_label`.
- 9432192: Cart's `tenderLedger` shows the payments ledger (legs, Total, Paid, Remaining) under the cart totals during tender, as WCPOS v2's checkout cart; `Tender` and `TenderPane` take `ledger={false}` to leave it out of the pane.
- 1219ecf: The tender pane draws its payment methods as WCPOS v2's tiles: an icon above the title, equal-width in rows of five, the picked one bordered.
- 8a4e608: The tender pane has WCPOS v2's Split chip on its headline: Split the rest offers 2 to 6 equal ways, each payment is pre-typed with its share, and a method tile keeps the share that is due instead of the whole balance.
- cf82d26: The tender pane leads like WCPOS v2's: a To pay (or Remaining) caption beside Split, the amount being entered as the large figure above the method tiles, and centred quick-cash chips.
- d44f0d4: `TenderPane`, `Tender` and Cart's `tenderLedger` take an opt-in `confirmVoid`. With it, Cancel payment on a ledger leg first asks WCPOS v2's "Cancel this payment?", with the leg's amount ("Return {amount} cash to the customer" for cash, else "Void {amount} on {title}"), and `sale.voidTender` runs only on confirm; Cancel writes nothing. Default `false`: Cancel payment voids at once, as before.
- e37578d: `useTender`: Cart's unit picker and Tender share one reducer; a part pick is refused at any other amount.
- bcaef94: `Catalogue`'s `tileFields` now also drives the drill's variant tiles (name and chips, price, SKU, barcode, stock) and the loading skeleton's tile height. Without `tileFields` they render as before.
- ab8a86d: Add Shipping and Edit shipping offer No tax on a store that taxes shipping itself when `shippingNoTax` is set; the cart sets it at order.create 6 or later (#1115).

### Patch Changes

- 9975ed8: POSLayout, CheckoutLayout, SettingsLayout, LiveTabScreen and StoreSettingsChoiceScreen now draw the theme's background (bg-background); they used bg-bg, a class with no token, so they drew none.
- 7082387: Cart: Remove in a fee or shipping row's line strip flies the row off to the left before the charge is removed, as in WCPOS v2. Reduced motion removes at once. A second press is ignored, and a refused removal brings the row back. A removed row keeps its place and state while it tints and collapses.
- d0a064f: The cart's Qty head fits at phone width in every scale, and the cart heads read `pos_cart.col_*` from the components' catalogue.
- 16e40a3: Show tendered cash and change for picked units on the customer display, count only the applied money as paid, and refuse picks above the balance less payments in motion.
- 5119d20: Catalogue's category breadcrumb now splits the parent and the category with a chevron icon at wide widths, collapses to one "‹ Categories" control on a phone, wraps a long category name instead of cutting it off, and takes focus when a category is opened from its tile, with Escape going back to the tiles on web.
- 6af01ae: ChargeForm's submit button reads "Add to Cart" when adding a charge and "Save" when editing one (was "Apply"), as WCPOS v2.
- 69f335d: ChargeForm: visible, translatable Name and Amount labels; the amount shows the sale currency's symbol as an affix instead of a currency-code placeholder.
- fac09c0: POSLayout fades the products/checkout column in over 200 ms in the split layout (WCPOS v2 CROSSFADE).
- 03998b5: `CustomerDropdown` clears a next page's error once a retry of that page loads.
- 091d09a: Internal: one reduced-motion hook in components; InCartBadge behaviour is unchanged.
- e5a6a60: OrdersList explains a sale recorded after its register closed.
- 76f0747: Rename the filter's PaymentMethodKind to core's PaymentKind and the selector's PaymentMethod to PaymentSelectorMethod, keeping the old names as deprecated aliases.
- 0c678ba: Receipt shows a line row that has no matching cart discount under its own label.
- bfb1ad0: Show the unsendable-update message and Retry for pending reopened sales. Tell cashiers to reopen again after a reopen-required or revision-conflict rejection, and offer Retry only when the outbox can requeue the order.
  The unsendable-update message now tells the cashier what to do.
- 2c76884: Under a coarse pointer the category chips, tabs, Grid/Table toggle, register bar menu button and camera scan button get a hit area of at least 44 px (v2's MinTargetBand), with each control drawn at its size as before.
- 612a181: `CustomerPicker` selects nothing when a customer create resolves after the picker has unmounted (the host closed it mid-create).
- adbd169: `DialogContent side="left"` now draws a sheet on the left edge that slides in from the left, as v2's order sheet does; it was drawn as a centred dialog, which also fixes `OrderNoteSheet`.
- b6e936c: **Breaking for DisplaySignalling implementers**

  - The nine till methods take `TillDevice { deviceId, deviceKey }` in place of `deviceId`, and `registerDevice` and the `device_refused` refusal are new.
  - `createTillPairing` and `createTillDisplayService` take `device` (from `createTillDevice`) in place of `deviceId`.
  - Migration: a plugin adds the register route and checks the key on every till route; an app stores the key next to the device id (never replicated); an existing till registers on first use and keeps its paired displays.

  A till now proves itself to the store with a key the store issued, so knowing a till's device id is no longer enough to act as that till on its customer displays.

- 64e8323: `@tallyui/pos` now exports `tillLegsTheStoreRefuses`, the ids of the till legs a reopened sale may not keep once the store's own locked legs cover its total, the same rule `finalizeOrder` refuses at completion (ADR-090 gate 36c).

  The tender pane disables Complete on a reopened sale whose store payments already cover it while till money sits on the sale, says "The store already holds this sale's payment. Remove the {amount} taken here to finish.", and offers a Remove payment control on each such leg. Its refund-due line now reads from its own `pos_checkout.refund_due` key.

- e19664f: Keep force-mounted popovers at their last position while closed and stop their dismissal listeners.
  Fade the cart line keypad in and out over 200 ms, stopping keyboard input as soon as it closes.
- 1376e2d: MovementSheet disables Put/Take for an amount with more decimal places than the currency has, or too large to record, with a hint, instead of failing after the tap.
- de8c530: OpenSaleTabs: ← and → step between the open-sale tabs on the web (v2 cart/tabs.tsx).
- 1bddd27: OrderStatusBadge: accepts Medusa's `'canceled'` as well as `'cancelled'`, and shows both as "Cancelled", the spelling WCPOS v2 shows.
- f833598: ProductGrid takes an optional `footerSlot`, rendered after the last tile inside the list.
- 95d84b4: ProductTable's loading skeleton rows are now drawn at the height they are counted at (48 px, or the thumbnail plus 13 px), so they fill the table body.
- cb10230: ReceiptSheet draws its close X and footer divider with Dialog's `showClose` and `bordered`; the close X now sits in the sheet's top-right corner.
- 50fac41: RegisterCount takes an optional `failureText`, shown when closing the register or going back to selling fails.
- 7b30c77: RegisterCount takes a note with the close, and ClosureSheet shows it, as v2 does.
- a25f4f5: MovementSheet, OpenRegisterCard and RegisterCount read amounts in the store's money format. Their prefills and the count keypad write the store's decimal separator.
- 2431d40: RegisterPanel's side presentation keeps the register-panel-sales-count, -amount and -movements testIDs.
- ac96645: ChargeForm reads amounts in the store's money format. ChargeForm and CashTendered prefill with the store's decimal separator, so an edited prefill is never read as a thousands group.
- 839a1ef: SettingsGroup draws no empty card when it has no children (Printers while loading).
- dec6d41: `SwitchConfirm`: when signing out with the register still open, "Close register" is the primary button and "Sign out anyway" the outline one, as in WCPOS v2.
- 940d899: `Switch` lays its thumb out in a row, so the thumb starts at the track's left edge and slides to its right edge, as in WCPOS v2.
- 0a10a50: A tender plan records the payment ids on the order when it was set (`TenderPlan.before`, optional), and its legs are the captured legs not in that list. Voiding a payment taken before a split, or a pending one capturing later, no longer shifts the split's count or its shares. `TenderPlan.from` is deprecated and read only for a plan without `before` (#1133).
- 17ef951: The tender pane shows a reopened order's refund due (its locked legs beyond the new total) as "Refund due", never as till change, and `@tallyui/pos` now exports `lockedRefundDueMinor` (ADR-090 gate 36).
- cc7dbb2: set-split-units refuses a pick above 0 while a plan is set; close-split, set-plan, clear-plan, arm-custom and request-cancel clear the picked units; tender-started takes an optional units (the recorded leg's own) and freezes those, not the raw picks; TenderPane's Take attaches only the picks that stand on the order and passes them to tender-started. A host that owns tenderReducer can no longer record stale picks on a leg or in unitAllocations.
- 72730f5: Taking a leg records the units picked for it, so a void frees them.
- bba11e1: A payment leg records the units it paid for (`Payment.units`), and the tender pane rebuilds its unit allocations from the order's legs when it mounts again (#1133). `addTender` refuses units on a line that is not on the order, or more units than the line has unpaid.
- 3456730: Internal tidy: the cart tabs use `@tallyui/pos`'s `isPartlyPaid` instead of a copy, and the catalogue, stock badge and variations popover share one stock-status label table. Behaviour unchanged.
- 18b0a2b: ToggleGroupItem shows the pressed style (bg-accent) on the selected item(s), as Toggle does.
- 6d726e1: Warning words use the darker warning-text ink, as v2 does.
- dbcbe24: On web, the disabled New coupon button's reason and each order row's hint now reach assistive technology through `aria-describedby`, since react-native-web drops `accessibilityHint`.
- Updated dependencies [4843172]
- Updated dependencies [c91ae8c]
- Updated dependencies [16e40a3]
- Updated dependencies [f6bf0ac]
- Updated dependencies [5c4c408]
- Updated dependencies [bd5b295]
- Updated dependencies [7b30c77]
- Updated dependencies [0b3edbb]
- Updated dependencies [1455e76]
- Updated dependencies [fae1b1a]
- Updated dependencies [bfb1ad0]
- Updated dependencies [028c0e3]
- Updated dependencies [3942708]
- Updated dependencies [81198d2]
- Updated dependencies [fed2ec4]
- Updated dependencies [1f40158]
- Updated dependencies [bc9a686]
- Updated dependencies [c9403ce]
- Updated dependencies [fd522b2]
- Updated dependencies [e928f11]
- Updated dependencies [ac46fa5]
- Updated dependencies [c83dcda]
- Updated dependencies [b6e936c]
- Updated dependencies [65030d5]
- Updated dependencies [ad3f7f6]
- Updated dependencies [d4cd713]
- Updated dependencies [d0c69d6]
- Updated dependencies [6929703]
- Updated dependencies [1d13ca2]
- Updated dependencies [e4d9851]
- Updated dependencies [036b664]
- Updated dependencies [2efd121]
- Updated dependencies [64e8323]
- Updated dependencies [2558765]
- Updated dependencies [d034d9f]
- Updated dependencies [e19664f]
- Updated dependencies [82ec063]
- Updated dependencies [e48cac6]
- Updated dependencies [ccb28e1]
- Updated dependencies [52b67b4]
- Updated dependencies [250fd29]
- Updated dependencies [b084d5a]
- Updated dependencies [1821a2c]
- Updated dependencies [1821a2c]
- Updated dependencies [74191f9]
- Updated dependencies [0eb7640]
- Updated dependencies [d5f08c7]
- Updated dependencies [f5a739f]
- Updated dependencies [3b25108]
- Updated dependencies [1f3eae7]
- Updated dependencies [b153da4]
- Updated dependencies [61846d3]
- Updated dependencies [383f99c]
- Updated dependencies [e5a6a60]
- Updated dependencies [0f04e08]
- Updated dependencies [86533d4]
- Updated dependencies [048fbcf]
- Updated dependencies [bc9a686]
- Updated dependencies [fed2ec4]
- Updated dependencies [602a062]
- Updated dependencies [1f40158]
- Updated dependencies [d7435c8]
- Updated dependencies [dff26e6]
- Updated dependencies [d641cdf]
- Updated dependencies [4e9fd98]
- Updated dependencies [58602f6]
- Updated dependencies [e020d0e]
- Updated dependencies [e3afcfa]
- Updated dependencies [98a0b9a]
- Updated dependencies [bbe2e73]
- Updated dependencies [e826ec0]
- Updated dependencies [17a248e]
- Updated dependencies [8d6fa8b]
- Updated dependencies [5b1ac68]
- Updated dependencies [23af8bf]
- Updated dependencies [2b00532]
- Updated dependencies [ce450d7]
- Updated dependencies [3dea768]
- Updated dependencies [290cf51]
- Updated dependencies [f1748d1]
- Updated dependencies [9169717]
- Updated dependencies [7a6075b]
- Updated dependencies [2cb63cb]
- Updated dependencies [30c0cbf]
- Updated dependencies [6247788]
- Updated dependencies [47b5f78]
- Updated dependencies [1f298cf]
- Updated dependencies [28fbf39]
- Updated dependencies [54c7d97]
- Updated dependencies [ccb6a1e]
- Updated dependencies [3b8de1b]
- Updated dependencies [b11a976]
- Updated dependencies [25c2133]
- Updated dependencies [f1c118f]
- Updated dependencies [43b5e78]
- Updated dependencies [49af156]
- Updated dependencies [a4568f8]
- Updated dependencies [90d4b5f]
- Updated dependencies [fa7ba60]
- Updated dependencies [28351ff]
- Updated dependencies [b06d09c]
- Updated dependencies [21ecf2b]
- Updated dependencies [968782d]
- Updated dependencies [499bd46]
- Updated dependencies [6e191c9]
- Updated dependencies [c4075a9]
- Updated dependencies [3a9d3ec]
- Updated dependencies [2bdae98]
- Updated dependencies [f51a692]
- Updated dependencies [28ba50e]
- Updated dependencies [6b68595]
- Updated dependencies [0a10a50]
- Updated dependencies [594a53b]
- Updated dependencies [17ef951]
- Updated dependencies [cc7dbb2]
- Updated dependencies [a258b43]
- Updated dependencies [bba11e1]
- Updated dependencies [73a01d3]
- Updated dependencies [3cec48d]
- Updated dependencies [622196b]
- Updated dependencies [c9201a2]
- Updated dependencies [1a544e7]
- Updated dependencies [9e8f104]
- Updated dependencies [3ff125d]
- Updated dependencies [c83bb01]
- Updated dependencies [6a7f41b]
- Updated dependencies [a1363ea]
- Updated dependencies [c900357]
- Updated dependencies [a9111fc]
- Updated dependencies [a171cf5]
- Updated dependencies [5c4711c]
- Updated dependencies [1d0e548]
- Updated dependencies [cc6f6cf]
- Updated dependencies [099c8bc]
- Updated dependencies [70ead22]
- Updated dependencies [23a6813]
  - @tallyui/pos@4.0.0
  - @tallyui/primitives@4.0.0
  - @tallyui/core@4.0.0
  - @tallyui/theme@4.0.0

## 3.20.1

### Patch Changes

- @tallyui/pos@3.20.1
- @tallyui/core@3.20.1
- @tallyui/primitives@3.20.1
- @tallyui/theme@3.20.1

## 3.20.0

### Minor Changes

- e4fb919: `CartFoot`'s Checkout is at least 56 px tall (`min-h-14`) and its ⋮ is 44 × 44 px (`h-11 w-11`), WCPOS v2's sizes (#766).
- 8010117: `Cart` draws its totals and foot at WCPOS v2's inset (8 px in, 8 px apart), and `CartPanel` takes a `footerClassName` for its footer's wrapper (#765).
- 845b12f: `CartTotal` and `Cart` take `showTotal` (default `true`) so a v2-style cart can leave out the Total row, and the Total row is `font-semibold` instead of `font-bold`, as WCPOS v2 (#781).
- 378dcc6: `ProductTable` columns take `align` and `hideHeader`, heads are one line and 36 px tall, cells are padded `px-3 py-1.5`, and the default Price column is right-aligned, matching WCPOS v2's table (#768).
- 0b34330: Dialog, AlertDialog and NavDrawer backdrops paint the new per-theme `scrim` token (light 28%, dark 50% of a near-black, as WCPOS v2) instead of `bg-black/80` and `bg-black/50` (#779).
- 4244a8d: `SearchInput` is 44 px tall (`h-11`), WCPOS v2's search height, instead of sizing itself by padding (#767).
- 7896999: Switch's off track paints `bg-border` and Slider's track `bg-muted` with a `bg-card` thumb, WCPOS v2's tones, instead of `bg-input`, `bg-secondary` and `bg-background` (#780).

### Patch Changes

- Updated dependencies [6b16ac6]
- Updated dependencies [749894f]
- Updated dependencies [0b34330]
- Updated dependencies [2879bfd]
- Updated dependencies [5f3475b]
  - @tallyui/pos@3.20.0
  - @tallyui/core@3.20.0
  - @tallyui/theme@3.20.0
  - @tallyui/primitives@3.20.0

## 3.19.0

### Minor Changes

- d6c93e9: A camera barcode scanner (#720, v2's scan button and inline camera panel). `Catalogue` takes `cameraScan` (default false) and `cameraScanner`; with both it puts a `CameraScanButton` beside the search box that opens a `CameraScannerPanel`. The panel calls no pos hook: the app owns `useCameraScan` (inside its `ScanHubProvider`) and passes `{ onDetected: camera.offer, onOpen: camera.reset, scanCount: camera.scanCount }`, so accepted decodes go to the scan hub as `{ source: { kind: 'camera' } }` and the app's `useBarcodeScanner` receives them like device scans. The panel shows v2's status copy, a permission card for native apps, a flash on each `scanCount` change, and a resize handle with increment and decrement actions and a web pointer drag, reporting the height through `onHeightChange`. On the web, `ScannerViewfinder` streams `getUserMedia` into a `<video>` and decodes with the `BarcodeDetector` global when present, or with an injected `decoder` of the same `detect` shape; native apps pass their own `viewfinder`. `@tallyui/pos` adds `useCameraScan` (returning `CameraScan`: `offer`, `reset`, `scanCount`), the pure `startDecodeLoop`, `nativeBarcodeDetector`, `cameraErrorStatus`, `detectorFormatToSymbology` and their constants, and `createScanSession` takes `continuous`, under which a refused repeat restarts its cooldown, so an item resting in view is scanned once.
- 44e9e5f: `Cart` takes `columns`, v2's Cart Settings › Columns (#695): each of Qty, Image, Item, SKU, Price and Total has a `show` switch, `quantity.split` adds a Split link under a quantity above 1, and `name.sku` puts the SKU under the name. The defaults keep today's cart (Qty, Item, Price folding as before, Total). `CartColumnHeads` and `CartLine` take the same `columns`, and `CartLine` takes `sku`, `imageUrl` and `onSplit`; `cartColumnIds` gives the visible columns. `OrderBuilder.splitLine` and `useSale().splitLine` turn a line of quantity N into N lines of 1, refusing a line with a fixed discount (`SPLIT_FIXED_DISCOUNT`). `cartColumnIds` and `CartColumnSettings` are exported from the `@tallyui/components` root.
- 44faba9: An empty `Cart` now shows v2's empty state: a centred cart icon over one line, and no column heads, totals, Cash and Card terminal row or Checkout foot. A sale error on an empty cart shows under the line. The default line changed from "Scan or tap a product to start a sale." to v2's "Tap a product to start a sale"; `emptyText` and `emptyIcon` (`null` for none) replace them. A cart with only a fee or shipping row keeps its heads and foot and shows no empty line. Adds `ShoppingCartIcon`.
- 259398e: In `lineEditor="popover"` mode the cart line is one row with Discount, Price and Remove in its popovers, and the price popover shows the regular price struck through; `LinePopover` takes `actions` and `regularValue`.
- d6d37ba: ChargeForm takes `kind` to open on one kind without the kind row, for apps that host WCPOS v2's cart "+" menu.
- f256a99: Add `Calendar` (single and range modes, `min`/`max`, a week start; a plain month grid with no new dependency) and the pure month helpers it uses, and `DateRangeMenu`, the Reports period menu with the date presets beside the calendar (WCPOS v2's date button). The Sales room's period control is now that menu, so a custom range can be picked; `SalesFiltersBar` takes an optional `earliestDay`. `SalesFilters.preset` widens from `DatePreset` to `DatePreset | 'custom'`, so code that reads it must handle `'custom'`. The separate `sales-filter-dates` text is gone: the menu's trigger shows the dates.
- 062e6a2: The second-device customer display's two screens (ADR-085 U5, #684). `CustomerDisplaySettings` is the till's Settings › Customer display: it takes `useTillPairing(pairing)` and `useTillDisplays(service)` and lists the paired displays with their state (Connected, Connecting…, Waiting for the display, Offline), forgets one after an `AlertDialog` confirm, mints a code with its expiry, and shows each "wants to pair" claim with its check code and Confirm and Decline (#705). Every pairing and forget refusal, and the offline and paused statuses, show a line. `CustomerDisplayPairing` is the display device's screen: it takes `useDisplayClient(client)`, enters the code and the display's name, shows the check code while the cashier confirms, then shows the sale through `CustomerDisplayScreen` with a small Offline notice when the store can't be reached. A forgotten display goes back to enter-code with its message.
- 61c02b9: Add `OrderFilterBar`, WCPOS v2's row of order filter pills (Status, Payment Method, Customer, Cashier, Store / Created via, Register, Date range) with Clear all. It is presentational: the app passes the value, the connector's `orderFilters` and every option list, and a pill shows only when its field is supported. pos adds `OrderFilterValue` and `orderFiltersQuery(value, timezone)`, which turns the bar's value into `ListOrdersQuery` filter fields, with the store-day range as UTC instants (`before` exclusive).
- e2be8d1: `RegisterPanel` takes `presentation="side"`, WCPOS v2's right-hand register sheet (#716): a header with the store, "open since", the session's age and the opener; the cash expected in large type "in the drawer"; Session sales with the sales count; the Paid in, Paid out and No sale tiles; the drawer ledger (Float, Cash sales, Cash refunds, Paid in, Paid out and No sale, each with its count, then Expected in the drawer); Other tenders; and a footer with Print X-report and Close register. Blind counting hides every figure. The new `storeName`, `onPrintXReport` and `now` props serve the side sheet; the default `presentation="dialog"` is unchanged. `DialogContent` takes `side="right"`. `deriveDrawerTerms` gives `deriveExpected`'s figures term by term with row counts and session sales, and `useRegisterSession` returns them as `terms`.
- 1c44032: `SelectTrigger` now draws a down chevron at its right by default, the v2 way (#717). An app that passes its own chevron as a child must either remove it or pass `chevron={false}`, or it will show two. `Avatar` takes `tone` (`'muted'`, the default and today's look, or `'primary'`, v2's light initials on a solid primary circle) (#718). `CustomerSelect` takes `showAvatar` (off by default) to draw an initials avatar before each row and the selected summary, and `avatarTone` (default `'primary'`) (#714). Adds `ChevronDownIcon` and `avatarInitials`.
- aea612a: `Switch` takes `size="sm"`, a 20 px track (`h-5 w-9`) with a 16 px thumb for dense settings rows (#758); the default size renders exactly as before.
- 23ee429: The sale shows how its tax was worked out. `@tallyui/pos` adds `taxDerivation(settings, location)`, a pure function that explains the sale's tax rates: the "tax based on" setting, the address it used (and any fallback, such as shipping to billing), and each tax class with its effective rate (compound rates included) and the rates that matched, with the reason for each match (postcode, city, state, country or anywhere). When nothing matches, it says why: the order has no address, or the store has no rate for this country or address. `SaleTaxLocation` types the sale's `taxLocation`.

  `@tallyui/components` adds `TaxBasedOn`, the "Tax based on" trigger and popover that shows that derivation in three steps (setting, address, rates), with optional "Change in Settings › Tax" and "View all tax rates" links. It also adds `TaxCalculationSettings`, the Settings › Tax "Calculation" group with a "Calculate tax based on" select and read-only rows for prices entered with tax, the shipping tax class and rounding at subtotal, which are set in WooCommerce.

- 4fef712: `Catalogue` takes `variationsStyle`, v2's Product settings › Variations (#719). The default `'list'` keeps the variant list chooser; `'popover'` opens a grid tile's popover for a product with option groups, where the cashier picks one value per group (values no variant allows are dimmed), sees the matched variant's stock, and presses "Add to Cart: {price}". A full match never adds on its own, and the popover closes after Add. A product without option groups, and the table view, keep the list chooser. Adds `VariationPicker` to `@tallyui/components`, and `variantFits`, `matchVariant`, `disabledOptions` and `OptionPicks` to `@tallyui/pos`.

### Patch Changes

- 9dda986: `CartNoteInput` now calls the sale note "Customer note", since WooCommerce sends it as `customer_note` and it prints on the customer's emails and receipts. The default link reads "Add customer note" (was "Add note") and the default placeholder is "Customer note" (was "Order note..."). A new `label` prop names the note for the link, the placeholder and the input's accessibility label. Apps passing their own `placeholder` keep it. Orders now labels the note "Customer note: …" (was "Note: …"), and the line under a note the store could not take reads "The customer note couldn't be sent to the store." on the receipt and in Orders.
- ceec37c: `DialogTitle` keeps its `leading-none` when a caller passes a text size such as `text-base`, and hands the merged class to `Text` children; a caller's own `leading-*` still wins.
- 9f8d06f: Lighter control borders and a card fill, matching WCPOS v2 (#756). In the light theme `--color-input` is now `#d1d5db` (was `#848a94`), so inputs, selects, toggles and outline buttons get a light grey border that still stands out more than `--color-border`; the dark theme's value is unchanged. The outline variant of `Button` and `IconButton`, and `SelectTrigger`, now fill with `bg-card` instead of `bg-background`, so they read as white controls on a white card in the light theme and as card-coloured controls in the dark theme. `Input`, `Textarea` and the `Combobox` trigger fill with `bg-card` too, so every bordered control matches.
- Updated dependencies [d6c93e9]
- Updated dependencies [44e9e5f]
- Updated dependencies [a3387fc]
- Updated dependencies [fab0922]
- Updated dependencies [1af7329]
- Updated dependencies [b05db01]
- Updated dependencies [6a4529b]
- Updated dependencies [9f8d06f]
- Updated dependencies [434c143]
- Updated dependencies [61c02b9]
- Updated dependencies [a15835f]
- Updated dependencies [94040f9]
- Updated dependencies [f819768]
- Updated dependencies [e2be8d1]
- Updated dependencies [edeadc3]
- Updated dependencies [8352f75]
- Updated dependencies [5afa4d2]
- Updated dependencies [d3495c4]
- Updated dependencies [5cd2720]
- Updated dependencies [1ce3343]
- Updated dependencies [fa69171]
- Updated dependencies [2e691f2]
- Updated dependencies [73caa25]
- Updated dependencies [3a6eb07]
- Updated dependencies [23ee429]
- Updated dependencies [41aa864]
- Updated dependencies [b3924e8]
- Updated dependencies [b0901ea]
- Updated dependencies [e857cf2]
- Updated dependencies [4fef712]
- Updated dependencies [375a8ce]
- Updated dependencies [152277c]
  - @tallyui/pos@3.19.0
  - @tallyui/core@3.19.0
  - @tallyui/theme@3.19.0
  - @tallyui/primitives@3.19.0

## 3.18.0

### Patch Changes

- Updated dependencies [6067d23]
- Updated dependencies [4e0fbb3]
- Updated dependencies [455c39f]
  - @tallyui/pos@3.18.0
  - @tallyui/core@3.18.0
  - @tallyui/primitives@3.18.0
  - @tallyui/theme@3.18.0

## 3.17.0

### Patch Changes

- Updated dependencies [4a867a9]
- Updated dependencies [4677f1f]
- Updated dependencies [1297f1c]
  - @tallyui/pos@3.17.0
  - @tallyui/core@3.17.0
  - @tallyui/primitives@3.17.0
  - @tallyui/theme@3.17.0

## 3.16.0

### Minor Changes

- 8d0baa4: Components can now be translated: `I18nProvider` takes the store's locale (or uses the device's) and the app's catalogues for other languages, falling back from `fr_CA` to `fr` to the bundled English, and `useT` reads a string by key. The tender pane is the first area to read its strings this way; without a provider it still shows English.

### Patch Changes

- Updated dependencies [325a540]
- Updated dependencies [89973e5]
  - @tallyui/pos@3.16.0
  - @tallyui/core@3.16.0
  - @tallyui/primitives@3.16.0
  - @tallyui/theme@3.16.0

## 3.15.0

### Minor Changes

- 233cf61: Adds `CartFoot`, WCPOS v2's cart foot: a "Checkout {total}" button beside a ⋮ menu of actions the app passes as `{ label, onPress, destructive? }` items. `Cart` gains an optional `checkout` prop that shows this foot in place of its Cash and Card terminal buttons; without it, Cart is unchanged.
- 77f3612: Cart can now open WCPOS v2's keypad from a line's quantity or price with `lineEditor="popover"`, and the price keypad carries the quick-discount keys. The keypad is a new shared `Keypad` component, also used by the tender pane, and `LinePopover` is exported for apps that build their own lines.

### Patch Changes

- Updated dependencies [c2319ab]
  - @tallyui/core@3.15.0
  - @tallyui/pos@3.15.0
  - @tallyui/primitives@3.15.0
  - @tallyui/theme@3.15.0

## 3.14.0

### Minor Changes

- d28e6ea: Adds the app shell from WCPOS v2: `AppShell` puts a `NavRail` beside the page on windows at least 768 wide and 480 tall, and a `NavDrawer` on phones, with `aria-current` on the active item and a focus-trapped drawer that closes on Escape or a backdrop press. `RegisterBar` gains optional `storeName`, `cashier`, `syncStatus` and `onOpenMenu` props, and shows the menu button on its own inside a phone shell.
- 01580b8: `Cart` gains an optional `orderActions` prop, `true` by default. Pass `false` when the app hosts the Order discount and Add charge controls in its own menu, as WCPOS v2's cart "+" menu does; applied order discounts, fees and shipping still show with their Remove controls.
- d544736: Add a customer display that runs in a second window on the same device: a BroadcastChannel transport, a till-side display link that answers the display's hello and returns it to idle after a payment, a `useCustomerDisplay` hook, and the `CustomerDisplayScreen` component.
- 90463af: Adds what an app needs to confirm a cashier switch, a register switch or a sign-out: `switchWarnings()` lists what the switch leaves behind (unsent sales and till updates, parked sales, a partly paid sale, an open register), and `handoverSlip()` builds the hand-over slip with a printable X-report envelope. In `@tallyui/components`, `SwitchConfirm` asks with WCPOS v2's wording and names each warning, and `HandoverSlip` shows the slip.
- 1a5af04: The cart line's Price form can show WCPOS v2's quick-discount keys (`quickDiscounts` on `PriceForm` and `Cart`): a key takes its percentage off the line's current price and Apply writes it. The pos app settings gain `cart.quickDiscounts`, defaulting to v2's `[5, 10, 15]` and keeping only percentages above 0 and up to 100.
- 30cfc94: `RegisterCount`'s `approve` now receives the count and may return the store's `approval` and the `approvedVariance`, which go to `closeSession`, so a store-verified manager approval works through the shared component; a count edited during approval asks again, and zero-argument `approve` callers keep working. `RegisterPanel` shows an "Approval needed" card for a closure the store refused, and its new `reapprove` prop sends a new approval through `reapproveClosure`.
- f68c1d9: `Tender` is redrawn as WCPOS v2's tender pane, with a balance headline that counts captured payments only, each payment leg with its status and Cancel payment where the method can void it, a keypad, and quick-cash chips for the exact amount and the next 5, 10 and 50; `TenderPane` is the same pane for a host that owns the tender reducer. `SplitTender` is now the same component as `Tender`, and `CashTendered`'s default quick amounts round up to 5, 10 and 50.
- cdac1c6: The cart now has WCPOS v2's column heads (Qty, Item, Price, Total) through the new `CartColumnHeads`, and hides the Price column on a narrow cart or a phone. `CartLine` shows a variation's attributes under its name and, with the new `regularUnitPrice` prop, the regular price struck through when the line costs less.
- d96bfc2: Add WCPOS v2's catalogue tile details: `InCartBadge` shows how many of a product the cart holds (summed by the new `cartQuantities` from `@tallyui/pos`), `CategoryTile` shows a category's photo full-bleed with an initial fallback, and `ProductFilterBar` brings v2's filter chips with In Stock on by default. `Catalogue` takes `cartLines` and `showFilterBar` to use them.

### Patch Changes

- 0648b18: The register, parked-sales and refund screens now show a thrown error by its message alone, so a cashier reads "Finish or cancel the sale in progress first." rather than "RegisterTenderInProgressError: Finish or cancel…". An error with no message shows "Something went wrong".
- Updated dependencies [c2319ab]
- Updated dependencies [d544736]
- Updated dependencies [5f535c8]
- Updated dependencies [90463af]
- Updated dependencies [1a5af04]
- Updated dependencies [5a33bd9]
- Updated dependencies [dddbf6a]
- Updated dependencies [d96bfc2]
  - @tallyui/core@3.14.0
  - @tallyui/pos@3.14.0
  - @tallyui/primitives@3.14.0
  - @tallyui/theme@3.14.0

## 3.13.0

### Minor Changes

- 2b4e31d: Adds `RefundForm` and `RefundModal`. The cashier picks quantities up to what is still refundable, with restock, shipping, a signed adjustment, a destination and a required reason, and the form hands back the `order.refund` payload parts, priced by `priceRefund`, for the caller to send.
- 31a244c: App settings gain a device-local `ui.theme` (`system`, `light` or `dark`, default `system`). The new `DisplaySettings` component lets the user choose the theme, the UI scale and the font set, and saves each choice through `useAppSettings`.
- 9beba13: Adds open sales as cart tabs: `useSale` gains `switchSale` (it parks the current sale and opens a parked one, or a new one) and `closeSale`, and `openSales` lists the open sales for `OpenSaleTabs`, which shows each sale's customer or contents, its total and a Partly paid chip. A partly paid sale cannot be switched away from or closed until it is paid or its paid legs are voided.
- 5cb82ce: `useRegisterSession` now returns `liveAtStore`, `approvalNeeded` and `closureApprovalStatus`, and `actions.reapproveClosure` sends a closure the store refused for its approval again with a new proof; at register contract 3 a close over the threshold on a session live at the store needs the store's proof, not `approvedBy` alone. The closure sheet shows "Approval not yet verified by the store" beside the approver until the store applies the closure with its proof.
- f52d025: Adds the Reports Sales room (`SalesRoom`, with its hero chart, figure cards and filters bar) to components, and the store-time date presets it uses (`presetRange`, `DATE_PRESETS`) to pos.
- e4299f5: A reopened refused sale now keeps only the cashier's own note, so the "Refused by the store" text never goes out with `order.create` 7; a sale parked by 3.12.0 that still carries that first line has it dropped when the command is built. New `noteDelivery(order)` tells whether a stored sale's note was sent, and `Receipt` and `OrdersList` show the note and say when it couldn't be sent to the store.
- ff03391: Add font choices for the `ui.font` setting: the font-family tokens, face list and type sets (system, instrument, grotesk, fraunces, manrope) in `@tallyui/theme`, and a `FontProvider` in `@tallyui/components` that loads the chosen set through an app-supplied loader so `Text` draws its body or numbers face. No font files ship in the packages; each app bundles the OFL files and passes `loadFonts`.
- 6296a06: Add the UI scale: nine size tokens for each of the compact, regular and spacious steps with Auto picking by window size, pointer floors for controls and rows, an opt-in `@tallyui/theme/scale.css`, and a `ScaleProvider` that applies the stored `ui.scale` setting on native and mirrors it onto the web document root so portals scale too. `Text` now caps the OS text multiplier at `MAX_FONT_SCALE` (1.3) unless a caller overrides it.

### Patch Changes

- Updated dependencies [41fa7bf]
- Updated dependencies [73387ab]
- Updated dependencies [0bf0072]
- Updated dependencies [135eda4]
- Updated dependencies [31a244c]
- Updated dependencies [9beba13]
- Updated dependencies [dfda46e]
- Updated dependencies [e2d3a2b]
- Updated dependencies [13f8a3b]
- Updated dependencies [7e12633]
- Updated dependencies [c9ca7a2]
- Updated dependencies [3b32e4c]
- Updated dependencies [6995e84]
- Updated dependencies [d4ae385]
- Updated dependencies [9e0a750]
- Updated dependencies [53c6dc8]
- Updated dependencies [5fedc5d]
- Updated dependencies [d0dc455]
- Updated dependencies [9b6d07c]
- Updated dependencies [c31eef8]
- Updated dependencies [5cb82ce]
- Updated dependencies [d1c587e]
- Updated dependencies [9f04b1b]
- Updated dependencies [4a9f14c]
- Updated dependencies [f52d025]
- Updated dependencies [e4299f5]
- Updated dependencies [80c7a6b]
- Updated dependencies [09d7140]
- Updated dependencies [ff03391]
- Updated dependencies [6296a06]
  - @tallyui/pos@3.13.0
  - @tallyui/core@3.13.0
  - @tallyui/theme@3.13.0
  - @tallyui/primitives@3.13.0

## 3.12.0

### Minor Changes

- 6a6e925: `Catalogue` takes `pickAnyOptions`. When it is set, choosing a variant with local "Any" option groups first asks for a value for each group, then passes them to `onSelect` as the entry's `picks` (#495).
- 2076f68: `Cart` takes `couponDiscountMinor`, the coupon amount the app itemises under the Subtotal (`afterSubtotal`). When it is set, the totals' Discount row shows the other discounts only and is hidden when they come to 0, so a coupon is no longer counted twice. Without it, the Discount row is unchanged.
- e32dda1: Order history and reprint (G7, ADR-081). `TallyConnector` gains optional `listOrders` and `getOrders`, which read the store's orders online as `StoreOrder`s, with the store's line ids and prior refunds; a connector without them is unchanged. The WooCommerce connector implements both over WCPOS `wcpos/v2/orders`. `@tallyui/pos` adds `buildReceiptDataFromPosOrder` and `buildReceiptDataFromStoreOrder`, which build a receipt marked as a reprint (`fiscal.is_reprint`, `reprint_count`) from a stored order, and `Receipt` takes a prebuilt `receipt` and a `doneLabel`.
- f52dfcd: `OrdersList` takes `onOpen`. When it is set, each order row, from the till or the store's history, gets an Open button that passes that row to `onOpen`, so an app can open the order and reprint its receipt. A till row's press still expands its lines, and without `onOpen` the list is unchanged.

### Patch Changes

- 5df00c0: An invalid Any pick is reported as a cart error instead of being thrown. The Any picker closes when its product leaves the catalogue (#495).
- Updated dependencies [b1397a3]
- Updated dependencies [5df00c0]
- Updated dependencies [b1397a3]
- Updated dependencies [e32dda1]
  - @tallyui/core@3.12.0
  - @tallyui/pos@3.12.0
  - @tallyui/primitives@3.12.0
  - @tallyui/theme@3.12.0

## 3.11.0

### Minor Changes

- a6b1a7a: `CartTotal` and `Cart` take `afterSubtotal`, rows rendered directly under Subtotal (e.g. a platform's coupon chips).
- fc6e0d8: `CartLine` takes `attributes` and shows a "Name: Value" row for each. `Cart` and `Receipt` pass a line's attributes through (#495).

### Patch Changes

- Updated dependencies [916055f]
- Updated dependencies [6e058ac]
- Updated dependencies [1cebe19]
- Updated dependencies [9f84f24]
- Updated dependencies [fc6e0d8]
  - @tallyui/core@3.11.0
  - @tallyui/pos@3.11.0
  - @tallyui/primitives@3.11.0
  - @tallyui/theme@3.11.0

## 3.10.0

> **Storage, one way: `pos_orders` moves from schema version 8 to 9.** Every stored order is kept byte for byte, but a till that goes back to a build on version 8 shows no orders and sends none of its pending ones until it is upgraded again. Nothing is deleted.

### Patch Changes

- 3fd1ed4: Needs attention offers no Retry for a `coupon_invalid` or `total_mismatch` refusal, which the outbox does not resend (#501, ADR-077 Q-d4b-4).
- 811b1f2: `CustomerPicker`'s search field now has the testID `customer-picker-search`. A new optional `testID` prop overrides it. The accessibility label "Search customers" is unchanged.
- Updated dependencies [f50fca2]
- Updated dependencies [8c35723]
- Updated dependencies [74a58a4]
- Updated dependencies [c2efd7d]
- Updated dependencies [38d3032]
- Updated dependencies [3fd1ed4]
- Updated dependencies [f50fca2]
- Updated dependencies [10a3813]
  - @tallyui/core@3.10.0
  - @tallyui/pos@3.10.0
  - @tallyui/primitives@3.10.0
  - @tallyui/theme@3.10.0

## 3.9.2

### Patch Changes

- Updated dependencies [fc37285]
  - @tallyui/core@3.9.2
  - @tallyui/pos@3.9.2
  - @tallyui/primitives@3.9.2
  - @tallyui/theme@3.9.2

## 3.9.1

### Patch Changes

- d0df307: `OrdersList` shows the store's order history next to the till's own sales (ADR-052 amendment 1). It takes an optional `history` of platform-neutral rows (`OrderHistoryRow`: `id`, `clientOrderId?`, `reference`, `placedAt`, `totalMinor`, `currency`, `itemCount`, `stateLabel`), which the app maps from its own store.

  - A history row whose `clientOrderId` matches an outbox order is hidden while that order is in `orders`.
  - Recent merges the two lists, newest first.
  - A history row is read-only: it has no detail, no Retry, and never appears under Needs attention.

  Without `history`, `OrdersList` renders exactly as before.

  - @tallyui/core@3.9.1
  - @tallyui/pos@3.9.1
  - @tallyui/primitives@3.9.1
  - @tallyui/theme@3.9.1

## 3.9.0

### Patch Changes

- c1bf800: Every exports entry gains a `default` condition so CommonJS and `require`-condition resolvers (Node `require`, webpack, Snack's bundler) resolve the packages; `smoke:pack` checks `require.resolve` for every entry.
- Updated dependencies [39a4583]
- Updated dependencies [c1bf800]
- Updated dependencies [3e2245a]
- Updated dependencies [a3dc028]
- Updated dependencies [2a79339]
- Updated dependencies [a51d0bb]
- Updated dependencies [006cfb2]
- Updated dependencies [19093c2]
  - @tallyui/core@3.9.0
  - @tallyui/pos@3.9.0
  - @tallyui/primitives@3.9.0
  - @tallyui/theme@3.9.0

## 3.8.0

### Patch Changes

- Updated dependencies [c69c6e2]
- Updated dependencies [6158b2a]
  - @tallyui/pos@3.8.0
  - @tallyui/core@3.8.0
  - @tallyui/primitives@3.8.0
  - @tallyui/theme@3.8.0

## 3.7.1

### Patch Changes

- 9b084a1: The Slider now moves. Pressing or dragging on it sets the value from the pointer, snapped to `step` and clamped to `min`..`max`. With the thumb focused, Arrow keys move one step, Page Up/Down move ten steps, and Home/End go to `min`/`max`. The Range's width and the Thumb's position follow the value: the primitive gives `Range` a default `width` and `Thumb` a default `position: absolute; left`, and a caller's own style still wins. The slider context gains `percent`. `disabled` ignores the pointer and the keys, and the styled `Slider` dims when disabled. (#491)
- Updated dependencies [9b084a1]
  - @tallyui/primitives@3.7.1
  - @tallyui/core@3.7.1
  - @tallyui/pos@3.7.1
  - @tallyui/theme@3.7.1

## 3.7.0

### Patch Changes

- Updated dependencies [f18cc1e]
- Updated dependencies [0a90e64]
  - @tallyui/pos@3.7.0
  - @tallyui/core@3.7.0
  - @tallyui/primitives@3.7.0
  - @tallyui/theme@3.7.0

## 3.6.0

### Minor Changes

- 6c94486: Add an optional Receipt footerSlot for app content that prints after Change and above the on-screen buttons.
- 3033b49: `buildReceiptData` returns the WCPOS receipt schema 1.4 version (`RECEIPT_SCHEMA_VERSION`) and its `software`, `register` and `fiscal` blocks with 1.4 defaults; `ReceiptConfig` takes `registerName`, `software` and `fiscal`. `Receipt` takes `registerName` and prints `Register: <name>` when given (#474).

### Patch Changes

- d9a6080: An order the store applied with `register_session_unknown` is neither listed under Needs attention nor given a warning line, because the store counts it once its session arrives.
- Updated dependencies [3033b49]
- Updated dependencies [843a08c]
- Updated dependencies [d9a6080]
- Updated dependencies [2894a59]
- Updated dependencies [2faa6c1]
  - @tallyui/pos@3.6.0
  - @tallyui/core@3.6.0
  - @tallyui/primitives@3.6.0
  - @tallyui/theme@3.6.0

## 3.5.3

### Patch Changes

- @tallyui/pos@3.5.3
- @tallyui/core@3.5.3
- @tallyui/primitives@3.5.3
- @tallyui/theme@3.5.3

## 3.5.2

### Patch Changes

- 1bb2aae: The Receipt prints fee and shipping rows after Subtotal and the discount rows, before tax and Total (they printed above Subtotal). Apps whose receipts carry fees or shipping print them in this new place; receipts without charges are unchanged.
- 653b4ed: The Orders list shows an `insufficient_stock` warning as "{quantity} sold without stock: {name}" (was "Stock short by {quantity} for {name}"). From medusapos plugin 0.2.0, `quantity` is the units of this sale that stock did not cover.
  - @tallyui/core@3.5.2
  - @tallyui/pos@3.5.2
  - @tallyui/primitives@3.5.2
  - @tallyui/theme@3.5.2

## 3.5.1

### Patch Changes

- @tallyui/pos@3.5.1
- @tallyui/core@3.5.1
- @tallyui/primitives@3.5.1
- @tallyui/theme@3.5.1

## 3.5.0

### Minor Changes

- f93720a: `Catalogue` gains an opt-in category nav (`showCategoryNav`, optional `categories`). "All products" comes first, then the categories of the listed products. The choice is kept in the view state as `categoryId` (new in `CatalogueViewState`, with the `setCategory` action). Visual change: `CategoryNav` chips are now rectangular (`rounded-md`) instead of pill-shaped (`rounded-full`), in every app that renders it.
  `CategoryNav` chips are also exposed as radios (`role="radio"`, `aria-checked`) in a radiogroup labelled "Categories".
- 4579599: `Catalogue` can switch between grid and table (`showViewToggle`), take a grid column count, and keep a view state the app controls or persists (`viewState`, `defaultViewState`, `loadViewState`, `saveViewState`, `onStateChange`, `items`, `onQueryChange`); new `ViewToggle` primitive and pure `catalogueViewReducer` / `normalizeCatalogueViewState` / `resolveGridColumns`. Without the new props the Catalogue is unchanged.
- 6b2277c: Add `ProductTable` (a virtualised product table with default trait columns and header sort) and the pure `sortProducts` / `productSortValue` helpers.

### Patch Changes

- Updated dependencies [f93720a]
- Updated dependencies [4579599]
- Updated dependencies [a5b432e]
- Updated dependencies [6b2277c]
  - @tallyui/pos@3.5.0
  - @tallyui/core@3.5.0
  - @tallyui/primitives@3.5.0
  - @tallyui/theme@3.5.0

## 3.4.0

### Minor Changes

- 4ddcc43: The Cart adds, shows and removes fees, shipping and custom lines when the store accepts order.create 5 (`ChargeForm`, gated on the store's `lineTax` for tax status and class), and the receipt prints fees and shipping.

### Patch Changes

- Updated dependencies [c3acce9]
  - @tallyui/pos@3.4.0
  - @tallyui/core@3.4.0
  - @tallyui/primitives@3.4.0
  - @tallyui/theme@3.4.0

## 3.3.0

### Patch Changes

- Updated dependencies [db9d97a]
- Updated dependencies [820b8c2]
- Updated dependencies [fcace3b]
- Updated dependencies [f604f87]
- Updated dependencies [cec1088]
- Updated dependencies [9f7cffe]
- Updated dependencies [c7aa412]
- Updated dependencies [611ce1c]
- Updated dependencies [585af9b]
- Updated dependencies [71be352]
  - @tallyui/pos@3.3.0
  - @tallyui/core@3.3.0
  - @tallyui/primitives@3.3.0
  - @tallyui/theme@3.3.0

## 3.2.1

### Patch Changes

- 50ae7de: New `SplitTender` view: take several payments for one sale (cash and card), with remaining due and change, over `useSale().addTender`/`removeTender`; `Tender` is unchanged.
- Updated dependencies [a187b61]
  - @tallyui/pos@3.2.1
  - @tallyui/core@3.2.1
  - @tallyui/primitives@3.2.1
  - @tallyui/theme@3.2.1

## 3.2.0

### Minor Changes

- 2a3a3f0: `useSale` takes an optional `currentPrice(variantId)` and `resume()` then re-prices a parked sale's lines to today's prices (with a non-blocking 'Prices changed' message; `resume(id, { keepParkedPrices: true })` keeps them); `ParkedSales` takes optional `onPark`/`onResume`, so an app can drive it from its own parked store.

### Patch Changes

- d870060: Price and fixed-discount entry accept up to the currency's own decimal places, so 3-decimal currencies (KWD, BHD, OMR) can be entered to the minor unit; percentages stay at 2.
- Updated dependencies [2a3a3f0]
  - @tallyui/pos@3.2.0
  - @tallyui/core@3.2.0
  - @tallyui/primitives@3.2.0
  - @tallyui/theme@3.2.0

## 3.1.1

### Patch Changes

- Updated dependencies [63a7431]
  - @tallyui/core@3.1.1
  - @tallyui/pos@3.1.1
  - @tallyui/primitives@3.1.1
  - @tallyui/theme@3.1.1

## 3.1.0

### Patch Changes

- 7986abe: Cart can show a Price action on each line (`canEditPrice`) over `useSale().setUnitPrice`, with an optional reason passed to `onPriceChange`; new `PriceForm` and `parsePrice`.
- 4a93ef6: `CustomerSelect` renders its search input (it took `onSearch` and `placeholder` but showed no input), so apps no longer compose their own.
- ae38ef8: New `ParkedSales` sheet (components) and `useParkedSales(drafts)` hook (pos): park the current cart, and resume or discard (with confirmation) parked carts, newest first.
- Updated dependencies [ae38ef8]
- Updated dependencies [8471546]
- Updated dependencies [56b24d2]
- Updated dependencies [423bf42]
  - @tallyui/pos@3.1.0
  - @tallyui/core@3.1.0
  - @tallyui/primitives@3.1.0
  - @tallyui/theme@3.1.0

## 3.0.4

### Patch Changes

- 4946325: Catalogue takes an optional `pullError`; while it is set, a catalogue that has never synced shows 'No products yet.' instead of 'Loading products…' (a failed first pull no longer reads as loading).
- 5a2e037: RegisterPanel lists only cash under 'Expected in the drawer' and other tenders under 'Other tenders'; the `external` tender reads 'Card' in the panel, the count and the closure sheet.
  - @tallyui/pos@3.0.4
  - @tallyui/core@3.0.4
  - @tallyui/primitives@3.0.4
  - @tallyui/theme@3.0.4

## 3.0.3

### Patch Changes

- 2215eae: `orderReference` is exported from the package root, so an app's own receipt can print the same order reference as `OrdersList` and `Receipt`.
- 1d8cbc0: catalogueEntries accepts a trait context and no longer requires getVariants (a product without it sells as one variant from its own traits); Catalogue passes its currency; connector-woocommerce adds getVariants for non-variable products (variable products need their variations synced, a later release).
- Updated dependencies [e7b980a]
- Updated dependencies [c05e216]
- Updated dependencies [1d8cbc0]
  - @tallyui/pos@3.0.3
  - @tallyui/core@3.0.3
  - @tallyui/primitives@3.0.3
  - @tallyui/theme@3.0.3

## 3.0.2

### Patch Changes

- ccdaaf8: The empty cart's line is padded like the cart rows instead of sitting against the panel edge.
- 16b5627: Catalogue shows 'Loading products…' on an empty grid until the first sync completes (new optional `loading` prop, defaulting to `lastSyncedAt === null`).
- f6c511d: The receipt prints the finalized order's reference (its id's last 8 characters, plus the store's #number once synced) and time when given `posOrder`, and Orders shows the same reference, so a receipt matches its row. A receipt rendered without `posOrder` is marked '(draft)'. Apps pass useSale's receipt-stage `posOrder` to `<Receipt>`.
- a862823: OrdersList rows expand on tap to show the sale's items and payments, and an empty list says 'No sales yet. Completed sales appear here.'
- 7a0db5e: The receipt shows each discount once: the order discount appears only in the totals, and line discounts are summed once as 'Line discounts' instead of a combined 'Discount' row.
  - @tallyui/core@3.0.2
  - @tallyui/pos@3.0.2
  - @tallyui/primitives@3.0.2
  - @tallyui/theme@3.0.2

## 3.0.1

### Patch Changes

- 2416b21: A Dialog now closes on an overlay press and, on web, on Escape (the topmost dialog only; `closeOnPress={false}` or `onEscapeKeyDown` + `preventDefault()` keep it open), and RegisterPanel has a close button, so the register panel can be dismissed on web.
- Updated dependencies [2416b21]
  - @tallyui/primitives@3.0.1
  - @tallyui/pos@3.0.1
  - @tallyui/core@3.0.1
  - @tallyui/theme@3.0.1

## 3.0.0

### Minor Changes

- 04905ef: `Catalogue` now applies the provider's reconciled stock overlay itself (tiles, search and the variant chooser agree), and `useStockOverlaid` and `useStockOverlayAsOf` are new.
- 78d324e: Add useSale.setCustomer and ReceiptData.header.customer, customerTraits, CustomerPicker, generic CustomerSelect/CustomerCard with traits overrides, CustomerForm.showAddress, and the receipt's customer line.

  CustomerSelect rows are now pressable, so choosing a result works on the web (it previously did nothing).

- 130d28e: A store that keeps answering 404 is no longer silent. After 3 consecutive 404 answers the order and register outboxes set `OutboxState.backendMissing: { since }` (when the first of them arrived), and `SyncStatus` tells the cashier in plain words that sales aren't reaching the online store and are saved on the till, with a detail line for the store owner, instead of showing `retrying (status_404)`; the stuck line shows the same words, with no raw code. `SyncStatus` takes an optional `pluginName` (default `'the POS plugin'`) for that detail. The outboxes keep retrying on their normal backoff, and orders stay pending, so a 404 during a deploy blip recovers on its own. The next answer that isn't a 404 clears it; an offline (`network`) retry changes nothing.
  Pass one `createBackendNotFound()` tracker as `backendNotFound` to both `createOrderOutbox` and `createRegisterOutbox` so their 404s count together and the notice shows once, whichever outbox meets it first; without it, each outbox keeps its own.
- 9e1032f: One order the store keeps failing no longer stops every later sale. After 5 server-answered failures (offline never counts) the order outbox probes the pending queue one order per backoff interval, oldest first; once the store takes one, the orders whose probes failed are isolated and retried alone, and batching resumes. If no probe gets through, the store is down: nothing is isolated. Retries alternate between the batch (or the probe) and one due isolated order, one request per interval, so neither can starve the other, and isolated orders take turns. An order the store has kept failing for 15 minutes of answered time, on its own clock, is flagged as stuck and stays pending: `OutboxState.stuck`, with a per-order entry in `stuck.orders`, `useOrderOutbox`'s `stuckCommandIds`, `needsAttention`'s `stuckCommandIds` option, `OrdersList`'s `stuck` prop (each order with its own time and reason), and `SyncStatus`'s "Not syncing" line. An offline failure pauses every clock, and the store's next answer of any kind resumes them all; a flagged order stays flagged through an offline spell, since a paused clock keeps its answered time. The HTTP transport now reports a request that got no answer in time as `timeout`, which counts like a 503 and never pauses a clock, and keeps `network` for a store it could not reach.
- a9cdfc0: Migrate pos_orders to version 4 with optional localWarnings and serverFailures. Record omitted customer details and dropped payment references on the stored order, and show these warnings in the orders list; serverFailures is declared for the next outbox update.
- c92e96e: ProductGrid renders a virtualized FlatList, with its props unchanged.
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

- a94b255: `OutboxState` gains `rejected?: number`: the order outbox publishes the count of `pos_orders` the store refused (`syncStatus: 'rejected'`) wherever it publishes `pending`, so it rises when a batch result rejects an order and falls when `requeue()` sends one again. The register outbox leaves it unset. While `rejected` is above 0, `SyncStatus` never says "Sales are up to date.": its whole status line (label, polite live region and iOS announcement) is "1 sale needs attention · The online store refused it. Ask the store owner to look at the till's sync log." or "{n} sales need attention · The online store refused them. Ask the store owner to look at the till's sync log.", in place of the stuck and backend-missing sentences and the sending or retrying line. What else waits stays in the count: "1 sale needs attention, 5 waiting to sync · …" with other sales pending, "…, 2 till updates waiting to sync · …" with till updates, and "…, 5 sales and 2 till updates waiting to sync · …" with both. Below it, "Refused sales stay on this till under Needs attention, each with what to do next.", then the backend-missing detail when the store is missing. With `rejected` 0 or unset, nothing changes. When the store refused a whole batch (`refused` set, no sale carrying a code), the status line is the waiting count followed by " · The online store refused the last send. This till will try again with the next sale, or when the app is reopened." in place of the stuck or backend-missing sentence, and the sending or retrying line (which read "Retrying in 0 s.") is hidden; refused sales still outrank it. With only till updates waiting and the register outbox refused, it ends "…try again with the next till update." instead; with a sale waiting, the sales line wins.
- df80ead: `SyncStatus` takes an optional `registerState` (the register outbox's state): waiting till updates are counted ("1 till update waiting to sync", or named beside the sales), so it never says the sales are up to date while any wait, and with no sale waiting the backend-missing sentence says till updates aren't reaching the online store, or, once `registerState.stuck` is set, "Till updates haven't reached the online store since {time}. …". The backend-missing detail now reads "This till couldn't find {pluginName} on the online store. …". With nothing waiting, the line is only "Sales are up to date." (it replaces "All sales synced"), with no sending, retrying or problem text after it; if the store is missing, the detail reads "This till couldn't find {pluginName} on the online store the last time it checked. …". The status line's accessibility label is the whole visible line instead of "Sync status". The order and register outboxes let go of a shared `backendNotFound` tracker on `stop()` and take it up again on `start()` or `flush()`.
- 8cf3ea4: A till tells "sign in again" apart from "signed in, but not allowed" (found by the Medusa POS app's adoption).

  - **`ConnectorUnauthorizedError.status`** is now required, typed `401 | 403`, and set by meaning at every connector.
    - `401`: the credentials are not accepted, so sign in again. `code: 'unauthorized'`, fixed by the till.
    - `403`: the till is signed in but not allowed. `code: 'forbidden'`, fixed by the store.
    - Vendure answers a signed-out session with 403 too. Its connector checks who is signed in first, so a confirmed sign-out is always `401`.
  - **A 403 on the pull** gives the `forbidden` notice, never a sign-out. The pull retries on the store schedule and clears by itself once the store owner grants the permission. SyncStatus shows "Products aren't updating: your account isn't allowed to do this on this store." with "You can keep selling. Ask the store owner."
  - **The customer picker** shows "Your account isn't allowed to do this on this store. Ask the store owner." for a 403, instead of asking the cashier to sign in again.

### Patch Changes

- ba63f04: `CommandWarning` gains `{ code: 'customer_ignored'; customerId: string }` (#266): a sale whose `customerId` doesn't resolve is kept as a guest sale. `knownWarnings` keeps it and `parseCommandResult` accepts it when `customerId` is 1 to 64 characters; the orders list renders it.
- 24b74fd: `CommandWarning` gains `{ code: 'figures_mismatch'; fields: Array<{ field: 'subtotalMinor' | 'taxMinor' | 'discountMinor' | (string & {}); tillMinor: number; serverMinor: number }> }` (#257): one warning per sale listing each of the till's figures that differs from the server's own computation. `parseCommandResult` accepts it when `fields` is non-empty, each `field` is one of the three names with none repeated, and each entry's two values are different safe integers. `knownWarnings` applies the same rules but keeps a field name it doesn't know (any non-empty string), since a newer store may send one; the orders list renders it, an unknown field by its raw name.
- d6a5073: **The outbox freezes an order an older till stored before it first sends it** (`freezeSentForm`, which `finalizeOrder` uses too):

  - line names, discount labels and payment references are cut to 255 characters, but ids never are;
  - a customer email or id that `order.create` would refuse is left out;
  - the frozen form is written back, so the receipt and the store see the same bytes.

  So an order stored before the upgrade and still unsent is never refused as `invalid_payload`.

  **New type:** `SentOrder`, an `Order` whose customer id may be missing. The receipt stage, `buildReceiptData` and `Receipt` take it, and a plain `Order` still fits.

- 27d736e: `CommandWarning` gains `bridgeMinor` on `total_mismatch` and a new `tax_rate_mismatch` code, and the till now ignores warning codes it doesn't know (`knownWarnings`), instead of showing them as a store total.
- fd882bc: The stuck line says "no answer from the store" for a timeout.
- eb203b4: Review follow-ups with no behaviour change (#356, #358):
  - `SyncStatus` and `OrdersList` build their "since {time}" and "since about {time}" text with one shared helper.
  - `useRegisterOutbox`'s docs now say when `transport()` is called, and that the latest `isEnabled` and `onResult` are used without restarting the outbox.
- af623c9: The order.create string lengths move from `payloadShapeErrors` to the new `payloadBoundErrors`, which `precheckCommand` calls after the replay lookup, so an applied order resent with a long title replays as `duplicate`; `payloadShapeErrors` keeps the types, the `customerId` and `sessionId` bounds and the NUL check. `useSale` applies a tender before logging a dropped reference, and `add()` refuses a product whose id or v3 tax code finalize would refuse; the tender's reference field caps at 255 characters. `finalizeOrder` now freezes the sent form (names and discount labels cut, an unsendable customer email or id left out) and `toOrderCreateEnvelope` sends the stored order unchanged, so every resend is byte-identical.
- ef2f64e: The shared order.create shape check bounds string lengths and refuses NUL, and so does the v3 fiscal-figures check for its display and tax-code strings. The till cuts long names when it stores the order, refuses over-long pass-through references at finalize (and a payment reference as it's entered), refuses a searched or parked customer whose email or id the server would refuse, and validates the customer email at entry. Tills should ship this clamp before plugins adopt the new bounds, so no till sends a sale the server would now refuse.
- d225c58: Internal `@tallyui/*` peer dependencies are published as a caret range (for example `^2.1.0`) instead of an exact version. The packages still release together at one version.
- 6bbd1ba: Each sale records the tax rounding its figures were computed with (#287): `finalizeOrder` writes `taxRounding` on the stored order, the default (`per_order`, `half_away_from_zero`) included, and `custom` as `{ granularity: 'custom' }`. It is the till's own record and is never sent in `order.create`. The Z report splits each sale's tax by rate with the strategy that sale recorded, so its rows are the receipts' rows, and its `breakdowns.tax_rounding_mixed` is `true` when a session's sales used more than one strategy (a `custom` sale counts as the default it applied); `ClosureSheet` then says so, and `buildClosureDocument` carries the same line ready to print as `closure.tax_rounding_note` (`TAX_ROUNDING_MIXED_NOTE`), for the apps' closure templates. `PosOrder.taxRounding` is now required in the type.

  `pos_orders` moves to schema version 6: `taxRounding` is required, and the migration records the default on every older sale, the only rounding any earlier build used. Like version 5, this storage is one-way: an older build opens it but shows no orders, so never roll an app back across it (ADR-069). Before 3.0.0 ships, #242's OPFS upgrade proof is rerun against version 6.

- 5c90aed: `parseCommandResult` now accepts a `total_mismatch`'s `bridgeMinor` and the `tax_rate_mismatch` warning code, so a plugin replaying a stored v3 result no longer fails. `knownWarnings` is lenient about a bad optional `bridgeMinor` (dropping just that field, not the whole warning) and about a non-array `warnings` value. `OrdersList`'s rounding line now reads "Store calculated …; a rounding line of … brought it to …". `Catalogue` keeps its input array's identity when the stock overlay changes nothing, and takes the latest of `lastStockCheckAt`, the provider's `stockOverlayAsOf` and `lastSyncedAt` for its "stock as of" time.
- c00e1ea: `OrdersList` shows a rejected sale's refusal in the cashier's words, one sentence per error code (#269), in both Needs attention and Recent, and never the store's own message. An unknown code, or a rejected sale with no error, shows `platform_error`'s sentence: "The online store refused this sale. Ask the store owner to look at the till's sync log." An `idempotency_mismatch` shows its sentence ("… Don't send it again; ask the store owner to compare the two.") in place of the old "This sale needs checking against the store before it can be sent again." line, and still has no Retry. The order outbox logs every refusal once to the sync log as "Order refused by the store" with the order id, the code and the store's message: a warning, or an error for `unsupported_version` (whose log previously used the message itself as its text).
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

- 0e4c9cc: The "since" a cashier reads is a real time (#253). `OutboxState.stuck` (both outboxes) gains `firstFailedAt`: the wall-clock time the first failure of the current stuck run was answered, so an offline gap no longer moves it. `since` keeps its meaning, the clock's virtual start, and still drives the 15-minute threshold. `firstFailedAt` is kept in memory only. After a restart it is absent, and `SyncStatus` and `OrdersList` show the stored time instead, worded "since about 2:49 AM".
- d6079b4: `SyncStatus` inserts the plugin name and times literally (a `$&`, `$1` or `$$` in them is kept as written), and with only till updates waiting shows the register outbox's sending and retrying text and countdown. It shows no raw reason code: a stuck order now shows the "Sales haven't reached the online store since {time}." sentence (for till updates alone, "Till updates haven't …"), store missing or not. Sending and retrying are a short line of their own below the status line: "Sending…" or "Retrying in {n} s.". The status line and each pull-notice line are polite live regions (`aria-live="polite"` on web, `accessibilityLiveRegion` on Android) and on iOS are announced when their text changes, both in one announcement when they change together. What is announced is only the substance (counts, the sentence, the notice): the sending or retrying line is outside any live region, so it is never announced. `OrdersList` shows no reason code either: a stuck order reads "Hasn't reached the online store since {time}." with the hour numeric, and a rejected order shows the store's message alone (nothing when it has none), never its error code.
- e51f1b7: Times shown to a cashier no longer force a leading zero on the hour (#252): `ProductStockBadge`'s "as of" time and the catalogue's time label now read "2:49 AM", not "02:49 AM", on a 12-hour clock, like `SyncStatus` and the orders list.
- 3cf5452: Follow-ups to the 401/403 split (#345):

  - **Vendure:** a signed-in user missing a permission (confirmed by the session probe) is now `ConnectorUnauthorizedError` with `status: 403`, the `forbidden` notice, instead of a plain transient error.
  - **WooCommerce:** a 403 from the JWT-auth plugin (`jwt_auth_*`) reaches the till only with a valid token on WCPOS 1.10.0–1.10.7 (wcpos/woocommerce-pos#1863). It is now `WooPluginUpdateRequiredError` (`unsupported_store`, WCPOS 1.10.8): the store owner updates WCPOS, and the till is never sent into a sign-in loop.
  - **`ConnectorUnauthorizedError`:** only a 403 is `forbidden`. A caller that omits `status` gets `unauthorized`, as before 3.0.
  - **Docs:** the customer picker's `onError`, the replication guide's error classes, and the connector comments now say that only a 401 means sign in again.

- 6278d8d: The register outbox can start when its store opens, as the order outbox does (#290). The new `useRegisterOutbox({ commands, transport, deviceId, isEnabled?, onResult?, backendNotFound? })` runs `createRegisterOutbox` over an already-open `register_commands` collection, and calls `start()` so that till updates left pending (after a refused batch, for instance) go out when the app reopens. It returns `{ state, flush }`. A new collection or device id restarts the outbox, and `commands: null` leaves it idle. Apps that create the register outbox themselves should switch to this hook. `SyncStatus`'s till-updates refusal line now ends "…with the next till update, or when the app is reopened.", matching the sales line.
- cbf26fd: The WooCommerce connector sends WCPOS's protocol signal, so a WCPOS 2.0 store does not refuse it (#296). Every request carries `X-WCPOS-Protocol: 2` and `X-WCPOS-Client: tallyui/<connector version>`. WCPOS's 2.0 gate refuses POS-marked `wcpos/v2` requests without protocol 2, and protocol 2 is a pure declaration the connector already conforms to. The headers are harmless on WCPOS 1.x.

  If a store still answers 426 (`wcpos_update_required`), the new `WooTillUpdateRequiredError` (`till_update_required`, fixed by the till) stops the product pull after one request. `SyncStatus` then tells the cashier: "Products aren't updating: this till needs updating."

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
- Updated dependencies [d6a5073]
- Updated dependencies [eb5a032]
- Updated dependencies [54ee98a]
- Updated dependencies [27d736e]
- Updated dependencies [e59ebec]
- Updated dependencies [2ecaa36]
- Updated dependencies [901fa66]
- Updated dependencies [bf2d805]
- Updated dependencies [130d28e]
- Updated dependencies [9e1032f]
- Updated dependencies [eb203b4]
- Updated dependencies [8cd7860]
- Updated dependencies [ca0beac]
- Updated dependencies [af623c9]
- Updated dependencies [ef2f64e]
- Updated dependencies [d225c58]
- Updated dependencies [d329193]
- Updated dependencies [a9cdfc0]
- Updated dependencies [9ffa7c0]
- Updated dependencies [6bbd1ba]
- Updated dependencies [5c90aed]
- Updated dependencies [668f71f]
- Updated dependencies [457162d]
- Updated dependencies [c00e1ea]
- Updated dependencies [222543b]
- Updated dependencies [8141c1c]
- Updated dependencies [c9798a3]
- Updated dependencies [581472f]
- Updated dependencies [8ae3c53]
- Updated dependencies [ce4f796]
- Updated dependencies [6673faf]
- Updated dependencies [9885075]
- Updated dependencies [c48e1dd]
- Updated dependencies [c26ead6]
- Updated dependencies [1f4d0ab]
- Updated dependencies [0e4c9cc]
- Updated dependencies [a94b255]
- Updated dependencies [df80ead]
- Updated dependencies [5ed6281]
- Updated dependencies [5a204a9]
- Updated dependencies [7d1bc98]
- Updated dependencies [3cf5452]
- Updated dependencies [8cf3ea4]
- Updated dependencies [6278d8d]
- Updated dependencies [37aad35]
- Updated dependencies [4122dc8]
- Updated dependencies [e15f389]
- Updated dependencies [ddd9e85]
  - @tallyui/core@3.0.0
  - @tallyui/pos@3.0.0
  - @tallyui/primitives@3.0.0
  - @tallyui/theme@3.0.0

## 3.0.0-next.2

### Patch Changes

- [#359](https://github.com/TallyUI/tallyui/pull/359) [`eb203b4`](https://github.com/TallyUI/tallyui/commit/eb203b4489c58111f10011e825edeff671627ec3) Thanks [@kilbot](https://github.com/kilbot)! - Review follow-ups with no behaviour change (#356, #358):

  - `SyncStatus` and `OrdersList` build their "since {time}" and "since about {time}" text with one shared helper.
  - `useRegisterOutbox`'s docs now say when `transport()` is called, and that the latest `isEnabled` and `onResult` are used without restarting the outbox.

- [#355](https://github.com/TallyUI/tallyui/pull/355) [`0e4c9cc`](https://github.com/TallyUI/tallyui/commit/0e4c9cc3f9cd329666bf3b565dd24614bafbb590) Thanks [@kilbot](https://github.com/kilbot)! - The "since" a cashier reads is a real time (#253). `OutboxState.stuck` (both outboxes) gains `firstFailedAt`: the wall-clock time the first failure of the current stuck run was answered, so an offline gap no longer moves it. `since` keeps its meaning, the clock's virtual start, and still drives the 15-minute threshold. `firstFailedAt` is kept in memory only. After a restart it is absent, and `SyncStatus` and `OrdersList` show the stored time instead, worded "since about 2:49 AM".

- [#353](https://github.com/TallyUI/tallyui/pull/353) [`e51f1b7`](https://github.com/TallyUI/tallyui/commit/e51f1b70f0631e8f3b3d061ebb5e3aadc759fc77) Thanks [@kilbot](https://github.com/kilbot)! - Times shown to a cashier no longer force a leading zero on the hour (#252): `ProductStockBadge`'s "as of" time and the catalogue's time label now read "2:49 AM", not "02:49 AM", on a 12-hour clock, like `SyncStatus` and the orders list.

- [#349](https://github.com/TallyUI/tallyui/pull/349) [`3cf5452`](https://github.com/TallyUI/tallyui/commit/3cf5452ba0f6a2f25e88c230201d0e0e68e2e5b5) Thanks [@kilbot](https://github.com/kilbot)! - Follow-ups to the 401/403 split (#345):

  - **Vendure:** a signed-in user missing a permission (confirmed by the session probe) is now `ConnectorUnauthorizedError` with `status: 403`, the `forbidden` notice, instead of a plain transient error.
  - **WooCommerce:** a 403 from the JWT-auth plugin (`jwt_auth_*`) reaches the till only with a valid token on WCPOS 1.10.0–1.10.7 (wcpos/woocommerce-pos#1863). It is now `WooPluginUpdateRequiredError` (`unsupported_store`, WCPOS 1.10.8): the store owner updates WCPOS, and the till is never sent into a sign-in loop.
  - **`ConnectorUnauthorizedError`:** only a 403 is `forbidden`. A caller that omits `status` gets `unauthorized`, as before 3.0.
  - **Docs:** the customer picker's `onError`, the replication guide's error classes, and the connector comments now say that only a 401 means sign in again.

- [#357](https://github.com/TallyUI/tallyui/pull/357) [`6278d8d`](https://github.com/TallyUI/tallyui/commit/6278d8d44f36d4c7f8601f1222807e510662a576) Thanks [@kilbot](https://github.com/kilbot)! - The register outbox can start when its store opens, as the order outbox does (#290). The new `useRegisterOutbox({ commands, transport, deviceId, isEnabled?, onResult?, backendNotFound? })` runs `createRegisterOutbox` over an already-open `register_commands` collection, and calls `start()` so that till updates left pending (after a refused batch, for instance) go out when the app reopens. It returns `{ state, flush }`. A new collection or device id restarts the outbox, and `commands: null` leaves it idle. Apps that create the register outbox themselves should switch to this hook. `SyncStatus`'s till-updates refusal line now ends "…with the next till update, or when the app is reopened.", matching the sales line.

- Updated dependencies [[`eb203b4`](https://github.com/TallyUI/tallyui/commit/eb203b4489c58111f10011e825edeff671627ec3), [`c48e1dd`](https://github.com/TallyUI/tallyui/commit/c48e1dd808622191fb97104ecd58cc8cde7dde0d), [`0e4c9cc`](https://github.com/TallyUI/tallyui/commit/0e4c9cc3f9cd329666bf3b565dd24614bafbb590), [`3cf5452`](https://github.com/TallyUI/tallyui/commit/3cf5452ba0f6a2f25e88c230201d0e0e68e2e5b5), [`6278d8d`](https://github.com/TallyUI/tallyui/commit/6278d8d44f36d4c7f8601f1222807e510662a576)]:
  - @tallyui/pos@3.0.0-next.2
  - @tallyui/core@3.0.0-next.2
  - @tallyui/primitives@3.0.0-next.2
  - @tallyui/theme@3.0.0-next.2

## 3.0.0-next.1

### Minor Changes

- [#342](https://github.com/TallyUI/tallyui/pull/342) [`8cf3ea4`](https://github.com/TallyUI/tallyui/commit/8cf3ea4a442a67ff0b229a6498503fd8b65a2ae5) Thanks [@kilbot](https://github.com/kilbot)! - A till tells "sign in again" apart from "signed in, but not allowed" (found by the Medusa POS app's adoption).

  - **`ConnectorUnauthorizedError.status`** is now required, typed `401 | 403`, and set by meaning at every connector.
    - `401`: the credentials are not accepted, so sign in again. `code: 'unauthorized'`, fixed by the till.
    - `403`: the till is signed in but not allowed. `code: 'forbidden'`, fixed by the store.
    - Vendure answers a signed-out session with 403 too. Its connector checks who is signed in first, so a confirmed sign-out is always `401`.
  - **A 403 on the pull** gives the `forbidden` notice, never a sign-out. The pull retries on the store schedule and clears by itself once the store owner grants the permission. SyncStatus shows "Products aren't updating: your account isn't allowed to do this on this store." with "You can keep selling. Ask the store owner."
  - **The customer picker** shows "Your account isn't allowed to do this on this store. Ask the store owner." for a 403, instead of asking the cashier to sign in again.

### Patch Changes

- Updated dependencies [[`7fee0c1`](https://github.com/TallyUI/tallyui/commit/7fee0c19d57eb45130549101e5dd32cf593fdeea), [`eb5a032`](https://github.com/TallyUI/tallyui/commit/eb5a0322fe11b55e9158fb3374be14a12ac6b78b), [`8cd7860`](https://github.com/TallyUI/tallyui/commit/8cd78603e7edd7dc237d55ec3bab7f7e950a3518), [`c26ead6`](https://github.com/TallyUI/tallyui/commit/c26ead66fd839d41d211f72f47079d408d7b975d), [`8cf3ea4`](https://github.com/TallyUI/tallyui/commit/8cf3ea4a442a67ff0b229a6498503fd8b65a2ae5), [`e15f389`](https://github.com/TallyUI/tallyui/commit/e15f389e077a535b06a65e00c3989e7a652d7990), [`ddd9e85`](https://github.com/TallyUI/tallyui/commit/ddd9e85008f43e780cc0ee3754463eb7aa819a2a)]:
  - @tallyui/core@3.0.0-next.1
  - @tallyui/pos@3.0.0-next.1
  - @tallyui/primitives@3.0.0-next.1
  - @tallyui/theme@3.0.0-next.1

## 3.0.0-next.0

### Minor Changes

- [#210](https://github.com/TallyUI/tallyui/pull/210) [`04905ef`](https://github.com/TallyUI/tallyui/commit/04905efd0c23a77159ce0682ed34df4567896bf0) Thanks [@kilbot](https://github.com/kilbot)! - `Catalogue` now applies the provider's reconciled stock overlay itself (tiles, search and the variant chooser agree), and `useStockOverlaid` and `useStockOverlayAsOf` are new.

- [#205](https://github.com/TallyUI/tallyui/pull/205) [`78d324e`](https://github.com/TallyUI/tallyui/commit/78d324edabe07b30953c7c0c4c1947455c544bb4) Thanks [@kilbot](https://github.com/kilbot)! - Add useSale.setCustomer and ReceiptData.header.customer, customerTraits, CustomerPicker, generic CustomerSelect/CustomerCard with traits overrides, CustomerForm.showAddress, and the receipt's customer line.

  CustomerSelect rows are now pressable, so choosing a result works on the web (it previously did nothing).

- [#245](https://github.com/TallyUI/tallyui/pull/245) [`130d28e`](https://github.com/TallyUI/tallyui/commit/130d28e31c135fd94f2c30fb32897a5b20a56ab0) Thanks [@kilbot](https://github.com/kilbot)! - A store that keeps answering 404 is no longer silent. After 3 consecutive 404 answers the order and register outboxes set `OutboxState.backendMissing: { since }` (when the first of them arrived), and `SyncStatus` tells the cashier in plain words that sales aren't reaching the online store and are saved on the till, with a detail line for the store owner, instead of showing `retrying (status_404)`; the stuck line shows the same words, with no raw code. `SyncStatus` takes an optional `pluginName` (default `'the POS plugin'`) for that detail. The outboxes keep retrying on their normal backoff, and orders stay pending, so a 404 during a deploy blip recovers on its own. The next answer that isn't a 404 clears it; an offline (`network`) retry changes nothing.
  Pass one `createBackendNotFound()` tracker as `backendNotFound` to both `createOrderOutbox` and `createRegisterOutbox` so their 404s count together and the notice shows once, whichever outbox meets it first; without it, each outbox keeps its own.

- [#212](https://github.com/TallyUI/tallyui/pull/212) [`9e1032f`](https://github.com/TallyUI/tallyui/commit/9e1032ff041a723ca320fb6bbcd9dabcd58d5e0b) Thanks [@kilbot](https://github.com/kilbot)! - One order the store keeps failing no longer stops every later sale. After 5 server-answered failures (offline never counts) the order outbox probes the pending queue one order per backoff interval, oldest first; once the store takes one, the orders whose probes failed are isolated and retried alone, and batching resumes. If no probe gets through, the store is down: nothing is isolated. Retries alternate between the batch (or the probe) and one due isolated order, one request per interval, so neither can starve the other, and isolated orders take turns. An order the store has kept failing for 15 minutes of answered time, on its own clock, is flagged as stuck and stays pending: `OutboxState.stuck`, with a per-order entry in `stuck.orders`, `useOrderOutbox`'s `stuckCommandIds`, `needsAttention`'s `stuckCommandIds` option, `OrdersList`'s `stuck` prop (each order with its own time and reason), and `SyncStatus`'s "Not syncing" line. An offline failure pauses every clock, and the store's next answer of any kind resumes them all; a flagged order stays flagged through an offline spell, since a paused clock keeps its answered time. The HTTP transport now reports a request that got no answer in time as `timeout`, which counts like a 503 and never pauses a clock, and keeps `network` for a store it could not reach.

- [#223](https://github.com/TallyUI/tallyui/pull/223) [`a9cdfc0`](https://github.com/TallyUI/tallyui/commit/a9cdfc03369dace3495838608d4ac7ceeae2ae07) Thanks [@kilbot](https://github.com/kilbot)! - Migrate pos_orders to version 4 with optional localWarnings and serverFailures. Record omitted customer details and dropped payment references on the stored order, and show these warnings in the orders list; serverFailures is declared for the next outbox update.

- [#191](https://github.com/TallyUI/tallyui/pull/191) [`c92e96e`](https://github.com/TallyUI/tallyui/commit/c92e96e82030175ca00fe0b5ad17750ae56f6102) Thanks [@kilbot](https://github.com/kilbot)! - ProductGrid renders a virtualized FlatList, with its props unchanged.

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

- [#289](https://github.com/TallyUI/tallyui/pull/289) [`a94b255`](https://github.com/TallyUI/tallyui/commit/a94b255f52b83c94639a6152ac8401b0edb02d98) Thanks [@kilbot](https://github.com/kilbot)! - `OutboxState` gains `rejected?: number`: the order outbox publishes the count of `pos_orders` the store refused (`syncStatus: 'rejected'`) wherever it publishes `pending`, so it rises when a batch result rejects an order and falls when `requeue()` sends one again. The register outbox leaves it unset. While `rejected` is above 0, `SyncStatus` never says "Sales are up to date.": its whole status line (label, polite live region and iOS announcement) is "1 sale needs attention · The online store refused it. Ask the store owner to look at the till's sync log." or "{n} sales need attention · The online store refused them. Ask the store owner to look at the till's sync log.", in place of the stuck and backend-missing sentences and the sending or retrying line. What else waits stays in the count: "1 sale needs attention, 5 waiting to sync · …" with other sales pending, "…, 2 till updates waiting to sync · …" with till updates, and "…, 5 sales and 2 till updates waiting to sync · …" with both. Below it, "Refused sales stay on this till under Needs attention, each with what to do next.", then the backend-missing detail when the store is missing. With `rejected` 0 or unset, nothing changes. When the store refused a whole batch (`refused` set, no sale carrying a code), the status line is the waiting count followed by " · The online store refused the last send. This till will try again with the next sale, or when the app is reopened." in place of the stuck or backend-missing sentence, and the sending or retrying line (which read "Retrying in 0 s.") is hidden; refused sales still outrank it. With only till updates waiting and the register outbox refused, it ends "…try again with the next till update." instead; with a sale waiting, the sales line wins.

- [#263](https://github.com/TallyUI/tallyui/pull/263) [`df80ead`](https://github.com/TallyUI/tallyui/commit/df80ead050072de985582e44c1a01c10d8ea9acd) Thanks [@kilbot](https://github.com/kilbot)! - `SyncStatus` takes an optional `registerState` (the register outbox's state): waiting till updates are counted ("1 till update waiting to sync", or named beside the sales), so it never says the sales are up to date while any wait, and with no sale waiting the backend-missing sentence says till updates aren't reaching the online store, or, once `registerState.stuck` is set, "Till updates haven't reached the online store since {time}. …". The backend-missing detail now reads "This till couldn't find {pluginName} on the online store. …". With nothing waiting, the line is only "Sales are up to date." (it replaces "All sales synced"), with no sending, retrying or problem text after it; if the store is missing, the detail reads "This till couldn't find {pluginName} on the online store the last time it checked. …". The status line's accessibility label is the whole visible line instead of "Sync status". The order and register outboxes let go of a shared `backendNotFound` tracker on `stop()` and take it up again on `start()` or `flush()`.

### Patch Changes

- [#273](https://github.com/TallyUI/tallyui/pull/273) [`ba63f04`](https://github.com/TallyUI/tallyui/commit/ba63f04ef725774ec762a34a619534abb3bf2339) Thanks [@kilbot](https://github.com/kilbot)! - `CommandWarning` gains `{ code: 'customer_ignored'; customerId: string }` (#266): a sale whose `customerId` doesn't resolve is kept as a guest sale. `knownWarnings` keeps it and `parseCommandResult` accepts it when `customerId` is 1 to 64 characters; the orders list renders it.

- [#281](https://github.com/TallyUI/tallyui/pull/281) [`24b74fd`](https://github.com/TallyUI/tallyui/commit/24b74fdfe39198c124cac707c31106affd7cc93b) Thanks [@kilbot](https://github.com/kilbot)! - `CommandWarning` gains `{ code: 'figures_mismatch'; fields: Array<{ field: 'subtotalMinor' | 'taxMinor' | 'discountMinor' | (string & {}); tillMinor: number; serverMinor: number }> }` (#257): one warning per sale listing each of the till's figures that differs from the server's own computation. `parseCommandResult` accepts it when `fields` is non-empty, each `field` is one of the three names with none repeated, and each entry's two values are different safe integers. `knownWarnings` applies the same rules but keeps a field name it doesn't know (any non-empty string), since a newer store may send one; the orders list renders it, an unknown field by its raw name.

- [#225](https://github.com/TallyUI/tallyui/pull/225) [`d6a5073`](https://github.com/TallyUI/tallyui/commit/d6a5073ad5792bce70238e2505c8cf766c8037bb) Thanks [@kilbot](https://github.com/kilbot)! - **The outbox freezes an order an older till stored before it first sends it** (`freezeSentForm`, which `finalizeOrder` uses too):

  - line names, discount labels and payment references are cut to 255 characters, but ids never are;
  - a customer email or id that `order.create` would refuse is left out;
  - the frozen form is written back, so the receipt and the store see the same bytes.

  So an order stored before the upgrade and still unsent is never refused as `invalid_payload`.

  **New type:** `SentOrder`, an `Order` whose customer id may be missing. The receipt stage, `buildReceiptData` and `Receipt` take it, and a plain `Order` still fits.

- [#207](https://github.com/TallyUI/tallyui/pull/207) [`27d736e`](https://github.com/TallyUI/tallyui/commit/27d736e4ad8cbba835de31fa8492af28d59deea1) Thanks [@kilbot](https://github.com/kilbot)! - `CommandWarning` gains `bridgeMinor` on `total_mismatch` and a new `tax_rate_mismatch` code, and the till now ignores warning codes it doesn't know (`knownWarnings`), instead of showing them as a store total.

- [#221](https://github.com/TallyUI/tallyui/pull/221) [`fd882bc`](https://github.com/TallyUI/tallyui/commit/fd882bc58d844063780e46ee454d6759afa3de4f) Thanks [@kilbot](https://github.com/kilbot)! - The stuck line says "no answer from the store" for a timeout.

- [#224](https://github.com/TallyUI/tallyui/pull/224) [`af623c9`](https://github.com/TallyUI/tallyui/commit/af623c91f4c4469e9da9740fcea470ec33f6bc5f) Thanks [@kilbot](https://github.com/kilbot)! - The order.create string lengths move from `payloadShapeErrors` to the new `payloadBoundErrors`, which `precheckCommand` calls after the replay lookup, so an applied order resent with a long title replays as `duplicate`; `payloadShapeErrors` keeps the types, the `customerId` and `sessionId` bounds and the NUL check. `useSale` applies a tender before logging a dropped reference, and `add()` refuses a product whose id or v3 tax code finalize would refuse; the tender's reference field caps at 255 characters. `finalizeOrder` now freezes the sent form (names and discount labels cut, an unsendable customer email or id left out) and `toOrderCreateEnvelope` sends the stored order unchanged, so every resend is byte-identical.

- [#222](https://github.com/TallyUI/tallyui/pull/222) [`ef2f64e`](https://github.com/TallyUI/tallyui/commit/ef2f64ec52c1f3048c603de92acab7685bed8fe8) Thanks [@kilbot](https://github.com/kilbot)! - The shared order.create shape check bounds string lengths and refuses NUL, and so does the v3 fiscal-figures check for its display and tax-code strings. The till cuts long names when it stores the order, refuses over-long pass-through references at finalize (and a payment reference as it's entered), refuses a searched or parked customer whose email or id the server would refuse, and validates the customer email at entry. Tills should ship this clamp before plugins adopt the new bounds, so no till sends a sale the server would now refuse.

- [#186](https://github.com/TallyUI/tallyui/pull/186) [`d225c58`](https://github.com/TallyUI/tallyui/commit/d225c5819954f7c3e91e0c9180cb634530304061) Thanks [@kilbot](https://github.com/kilbot)! - Internal `@tallyui/*` peer dependencies are published as a caret range (for example `^2.1.0`) instead of an exact version. The packages still release together at one version.

- [#318](https://github.com/TallyUI/tallyui/pull/318) [`6bbd1ba`](https://github.com/TallyUI/tallyui/commit/6bbd1ba88fe1f01fe20c52728fce81f55813b75f) Thanks [@kilbot](https://github.com/kilbot)! - Each sale records the tax rounding its figures were computed with (#287): `finalizeOrder` writes `taxRounding` on the stored order, the default (`per_order`, `half_away_from_zero`) included, and `custom` as `{ granularity: 'custom' }`. It is the till's own record and is never sent in `order.create`. The Z report splits each sale's tax by rate with the strategy that sale recorded, so its rows are the receipts' rows, and its `breakdowns.tax_rounding_mixed` is `true` when a session's sales used more than one strategy (a `custom` sale counts as the default it applied); `ClosureSheet` then says so, and `buildClosureDocument` carries the same line ready to print as `closure.tax_rounding_note` (`TAX_ROUNDING_MIXED_NOTE`), for the apps' closure templates. `PosOrder.taxRounding` is now required in the type.

  `pos_orders` moves to schema version 6: `taxRounding` is required, and the migration records the default on every older sale, the only rounding any earlier build used. Like version 5, this storage is one-way: an older build opens it but shows no orders, so never roll an app back across it (ADR-069). Before 3.0.0 ships, #242's OPFS upgrade proof is rerun against version 6.

- [#213](https://github.com/TallyUI/tallyui/pull/213) [`5c90aed`](https://github.com/TallyUI/tallyui/commit/5c90aed083d8245e12a645aafa9c9e6a3e7bbc61) Thanks [@kilbot](https://github.com/kilbot)! - `parseCommandResult` now accepts a `total_mismatch`'s `bridgeMinor` and the `tax_rate_mismatch` warning code, so a plugin replaying a stored v3 result no longer fails. `knownWarnings` is lenient about a bad optional `bridgeMinor` (dropping just that field, not the whole warning) and about a non-array `warnings` value. `OrdersList`'s rounding line now reads "Store calculated …; a rounding line of … brought it to …". `Catalogue` keeps its input array's identity when the stock overlay changes nothing, and takes the latest of `lastStockCheckAt`, the provider's `stockOverlayAsOf` and `lastSyncedAt` for its "stock as of" time.

- [#314](https://github.com/TallyUI/tallyui/pull/314) [`c00e1ea`](https://github.com/TallyUI/tallyui/commit/c00e1ea553060e70c1ebcc16ab63f7793adab034) Thanks [@kilbot](https://github.com/kilbot)! - `OrdersList` shows a rejected sale's refusal in the cashier's words, one sentence per error code (#269), in both Needs attention and Recent, and never the store's own message. An unknown code, or a rejected sale with no error, shows `platform_error`'s sentence: "The online store refused this sale. Ask the store owner to look at the till's sync log." An `idempotency_mismatch` shows its sentence ("… Don't send it again; ask the store owner to compare the two.") in place of the old "This sale needs checking against the store before it can be sent again." line, and still has no Retry. The order outbox logs every refusal once to the sync log as "Order refused by the store" with the order id, the code and the store's message: a warning, or an error for `unsupported_version` (whose log previously used the message itself as its text).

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

- [#271](https://github.com/TallyUI/tallyui/pull/271) [`d6079b4`](https://github.com/TallyUI/tallyui/commit/d6079b47eedfacd6b12324bd426cf29bcd789757) Thanks [@kilbot](https://github.com/kilbot)! - `SyncStatus` inserts the plugin name and times literally (a `$&`, `$1` or `$$` in them is kept as written), and with only till updates waiting shows the register outbox's sending and retrying text and countdown. It shows no raw reason code: a stuck order now shows the "Sales haven't reached the online store since {time}." sentence (for till updates alone, "Till updates haven't …"), store missing or not. Sending and retrying are a short line of their own below the status line: "Sending…" or "Retrying in {n} s.". The status line and each pull-notice line are polite live regions (`aria-live="polite"` on web, `accessibilityLiveRegion` on Android) and on iOS are announced when their text changes, both in one announcement when they change together. What is announced is only the substance (counts, the sentence, the notice): the sending or retrying line is outside any live region, so it is never announced. `OrdersList` shows no reason code either: a stuck order reads "Hasn't reached the online store since {time}." with the hour numeric, and a rejected order shows the store's message alone (nothing when it has none), never its error code.

- [#299](https://github.com/TallyUI/tallyui/pull/299) [`cbf26fd`](https://github.com/TallyUI/tallyui/commit/cbf26fd25ae98e4289548d1ef556fefe272a4124) Thanks [@kilbot](https://github.com/kilbot)! - The WooCommerce connector sends WCPOS's protocol signal, so a WCPOS 2.0 store does not refuse it (#296). Every request carries `X-WCPOS-Protocol: 2` and `X-WCPOS-Client: tallyui/<connector version>`. WCPOS's 2.0 gate refuses POS-marked `wcpos/v2` requests without protocol 2, and protocol 2 is a pure declaration the connector already conforms to. The headers are harmless on WCPOS 1.x.

  If a store still answers 426 (`wcpos_update_required`), the new `WooTillUpdateRequiredError` (`till_update_required`, fixed by the till) stops the product pull after one request. `SyncStatus` then tells the cashier: "Products aren't updating: this till needs updating."

- Updated dependencies [[`4de75c2`](https://github.com/TallyUI/tallyui/commit/4de75c2e844d53fdbccd40c4ad4d4004a0641f57), [`894b6ae`](https://github.com/TallyUI/tallyui/commit/894b6aec27fcc157e65e68fee1f8134ef201712f), [`04905ef`](https://github.com/TallyUI/tallyui/commit/04905efd0c23a77159ce0682ed34df4567896bf0), [`faa7cda`](https://github.com/TallyUI/tallyui/commit/faa7cda925c6ca52e47357bd09d920813051c62b), [`9f34416`](https://github.com/TallyUI/tallyui/commit/9f34416619db35733ef85d98b225be5c046d12d5), [`fb57e1d`](https://github.com/TallyUI/tallyui/commit/fb57e1d8d97c3e03603a3bcc49470ce73bdb3b6d), [`898e98b`](https://github.com/TallyUI/tallyui/commit/898e98ba31387bbece8b79c5c0cc50d27f8cd3af), [`75c5dce`](https://github.com/TallyUI/tallyui/commit/75c5dced41a1c99da03614304fc87adad4bc684c), [`ba63f04`](https://github.com/TallyUI/tallyui/commit/ba63f04ef725774ec762a34a619534abb3bf2339), [`0d04d13`](https://github.com/TallyUI/tallyui/commit/0d04d13eff8a3bf7aed7cf747464e145a74dea35), [`78d324e`](https://github.com/TallyUI/tallyui/commit/78d324edabe07b30953c7c0c4c1947455c544bb4), [`24b74fd`](https://github.com/TallyUI/tallyui/commit/24b74fdfe39198c124cac707c31106affd7cc93b), [`d6a5073`](https://github.com/TallyUI/tallyui/commit/d6a5073ad5792bce70238e2505c8cf766c8037bb), [`54ee98a`](https://github.com/TallyUI/tallyui/commit/54ee98a583d5543538fb0641aa322a87e5f8cfaf), [`27d736e`](https://github.com/TallyUI/tallyui/commit/27d736e4ad8cbba835de31fa8492af28d59deea1), [`e59ebec`](https://github.com/TallyUI/tallyui/commit/e59ebecfc580bc5bca706c8e37fc825281a88cef), [`2ecaa36`](https://github.com/TallyUI/tallyui/commit/2ecaa3661eae0ad8ec5d0ce3a344dc24262f387b), [`901fa66`](https://github.com/TallyUI/tallyui/commit/901fa666f4ab345bf07b2d6b38c6e5dc58596f39), [`bf2d805`](https://github.com/TallyUI/tallyui/commit/bf2d805334c83d4f20f408e185add336331de38e), [`130d28e`](https://github.com/TallyUI/tallyui/commit/130d28e31c135fd94f2c30fb32897a5b20a56ab0), [`9e1032f`](https://github.com/TallyUI/tallyui/commit/9e1032ff041a723ca320fb6bbcd9dabcd58d5e0b), [`ca0beac`](https://github.com/TallyUI/tallyui/commit/ca0beacdafb14f3b5cae7c7593de23ed82b0d2d5), [`af623c9`](https://github.com/TallyUI/tallyui/commit/af623c91f4c4469e9da9740fcea470ec33f6bc5f), [`ef2f64e`](https://github.com/TallyUI/tallyui/commit/ef2f64ec52c1f3048c603de92acab7685bed8fe8), [`d225c58`](https://github.com/TallyUI/tallyui/commit/d225c5819954f7c3e91e0c9180cb634530304061), [`d329193`](https://github.com/TallyUI/tallyui/commit/d3291935ba99dcdea00134157604404790bbecdb), [`a9cdfc0`](https://github.com/TallyUI/tallyui/commit/a9cdfc03369dace3495838608d4ac7ceeae2ae07), [`9ffa7c0`](https://github.com/TallyUI/tallyui/commit/9ffa7c0400664baba9667f0e4354631229cbc464), [`6bbd1ba`](https://github.com/TallyUI/tallyui/commit/6bbd1ba88fe1f01fe20c52728fce81f55813b75f), [`5c90aed`](https://github.com/TallyUI/tallyui/commit/5c90aed083d8245e12a645aafa9c9e6a3e7bbc61), [`668f71f`](https://github.com/TallyUI/tallyui/commit/668f71f6cf06af4a41fe686e98546f25e2e191ee), [`457162d`](https://github.com/TallyUI/tallyui/commit/457162d04dcd3c6f588cdb6ab90efea36081f4df), [`c00e1ea`](https://github.com/TallyUI/tallyui/commit/c00e1ea553060e70c1ebcc16ab63f7793adab034), [`222543b`](https://github.com/TallyUI/tallyui/commit/222543b8c9130d2c79a294603195940143bd611c), [`8141c1c`](https://github.com/TallyUI/tallyui/commit/8141c1cb1591a8b8299ffc00fe4f9a77a7cd8289), [`c9798a3`](https://github.com/TallyUI/tallyui/commit/c9798a334557a75495211f85edfdfaca68966667), [`581472f`](https://github.com/TallyUI/tallyui/commit/581472f659593568b98e50d91ad7c150478567b6), [`8ae3c53`](https://github.com/TallyUI/tallyui/commit/8ae3c53e0af89cf38ad8208362d75b08ae007093), [`ce4f796`](https://github.com/TallyUI/tallyui/commit/ce4f796aff7c739cb555b61f9a167cc803d8b5c2), [`6673faf`](https://github.com/TallyUI/tallyui/commit/6673fafcc682e825c94cfc66932da07cabd24e35), [`9885075`](https://github.com/TallyUI/tallyui/commit/98850759e9531a13b004a6be7be1115392f46a1d), [`1f4d0ab`](https://github.com/TallyUI/tallyui/commit/1f4d0ab8006f41586740195831aaa0c9adc17f15), [`a94b255`](https://github.com/TallyUI/tallyui/commit/a94b255f52b83c94639a6152ac8401b0edb02d98), [`df80ead`](https://github.com/TallyUI/tallyui/commit/df80ead050072de985582e44c1a01c10d8ea9acd), [`5ed6281`](https://github.com/TallyUI/tallyui/commit/5ed62816fe28a3ef3b001600b9d6a08de22d4a7e), [`5a204a9`](https://github.com/TallyUI/tallyui/commit/5a204a949e33f53d6087845d59e4bab1fe4a1474), [`7d1bc98`](https://github.com/TallyUI/tallyui/commit/7d1bc98b842258d67f6d5d380bc925e16e649ca2), [`37aad35`](https://github.com/TallyUI/tallyui/commit/37aad3527391b99b50515386bc76a569ee13460a), [`4122dc8`](https://github.com/TallyUI/tallyui/commit/4122dc8e1bbe97a62af35c93fed9d72a1067705f)]:
  - @tallyui/core@3.0.0-next.0
  - @tallyui/pos@3.0.0-next.0
  - @tallyui/primitives@3.0.0-next.0
  - @tallyui/theme@3.0.0-next.0

## 2.0.0

### Major Changes

- [#23](https://github.com/TallyUI/tallyui/pull/23) [`53af670`](https://github.com/TallyUI/tallyui/commit/53af670cfbc598d5fed275a7ecc5927752716a4b) Thanks [@kilbot](https://github.com/kilbot)! - **Breaking:** the cart and checkout components are presentational and take `Money`. `CartLine` takes `name`, `quantity`, `unitPrice` and `lineTotal`. `CartTotal` takes `subtotal`, `taxLines`, `discount` and `total`. `CashTendered` and `ChangeDisplay` take `Money` amounts. All of them format with `formatMoney`, so there is no `getPrice`, float arithmetic or hard-coded `'$'`. `CartPanel` is generic, and `CartLineItem` is removed. Totals come from `@tallyui/pos`; the components no longer compute tax. The cash input keeps the text as typed and emits integer minor units.

  `@tallyui/core` adds `moneyFromDecimalString`, which parses typed decimal text into `Money` using integer arithmetic.

### Minor Changes

- [#136](https://github.com/TallyUI/tallyui/pull/136) [`0b1237f`](https://github.com/TallyUI/tallyui/commit/0b1237fc6e84505bd8403f8d0ffe7c5a0e9600fc) Thanks [@kilbot](https://github.com/kilbot)! - `CartPanel`'s footer (totals, pay button) now stays pinned to the bottom of the panel at every height, on web and native, instead of being pushed off screen by a tall list of lines. `CartPanel` also gains an `afterItems` slot, rendered inside the scrolling region after the last line, for content like discount chips.

- [#148](https://github.com/TallyUI/tallyui/pull/148) [`a80e053`](https://github.com/TallyUI/tallyui/commit/a80e053f498c034296a5d0e721daace205aeb158) Thanks [@kilbot](https://github.com/kilbot)! - `Catalogue` takes an optional `minCodeLength` prop (a till's barcode-scanner setting). When set, Enter on a search query shorter than `minCodeLength` (after trimming) no longer does a barcode/SKU lookup — it leaves the typed text as a plain search instead of selecting an entry. Unset, behaviour is unchanged. A scanner's timing threshold stays the app's own concern, in its unfocused wedge listener.

- [#175](https://github.com/TallyUI/tallyui/pull/175) [`a9b77fe`](https://github.com/TallyUI/tallyui/commit/a9b77fe4b512cf7820ccbd07898408e1e8a59cc6) Thanks [@kilbot](https://github.com/kilbot)! - One close in flight per register. `useRegisterSession`'s `closeSession` joins a close already running for the same register, in any hook instance, and returns its closure (the joining call's `counted`, `approvedBy` and `approvedByName` are ignored), so a tap during a close no longer starts a second, overlapping one. The hook returns a new `closing` flag, true while that close is in flight. `RegisterColumn` keeps the count slot up while closing instead of flashing the Finish-closing card, whose button now has `nativeID="register-column-finish-close-button"`. `describeRegisterBarPill` takes `closing` and returns the new `'Close not finished'` pill for a closed session that isn't closing, right after 'Choose a register' and ahead of 'Offline'; `RegisterBar` passes `register.closing`.

- [#174](https://github.com/TallyUI/tallyui/pull/174) [`160252c`](https://github.com/TallyUI/tallyui/commit/160252c0b2415b60ac73fcb06ac5920db0df098e) Thanks [@kilbot](https://github.com/kilbot)! - `ClosureSheet` shows who approved the close (`Approved by {name}`, falling back to the approver id without a name) under the figures, blind or not — it's provenance, not a counted figure. `RegisterColumn` offers "Finish closing" when `useRegisterSession`'s session is closed but its closure row was never written (an interrupted close), resuming the close (the store keeps the count persisted on the session) instead of falling through to the cart, where `openSession` would otherwise refuse with `RegisterCloseIncompleteError`. `buildClosureDocument`'s return type now carries `closure.unsynced_count: number` and each movement's `id`/`reason` as `string`, without a cast; no runtime output changed.

- [#107](https://github.com/TallyUI/tallyui/pull/107) [`f132a68`](https://github.com/TallyUI/tallyui/commit/f132a68fa1cc4dd1c221706991c4059a0dc3c53c) Thanks [@kilbot](https://github.com/kilbot)! - `ConnectorStatus` gains `unsoldCount`, `unsoldStale` and `formatUnsold` props, showing how many products the sales channel doesn't sell (the calculated-price runner's `unreported`) below `lastSync`, using the `warning` token when current and `muted-foreground` when stale.

- [#149](https://github.com/TallyUI/tallyui/pull/149) [`1e2ee56`](https://github.com/TallyUI/tallyui/commit/1e2ee56248d1aee2287fa9af48845e35cafdacac) Thanks [@kilbot](https://github.com/kilbot)! - A failed save can now end in Continue once its order is confirmed stored. `useOrderOutbox` gains `isStored(order)`, and `record` now treats an order stored with the same `id` and money-bearing content (`sameSale`, new) as stored whatever its `commandId`, so a Retry after a requeue no longer fails forever; other content throws the new `OrderContentMismatchError`. `useSale` takes an optional `isStored` and exposes `canContinue` and `continueSale()`; `Tender` renders Continue when `canContinue` is true. `newSale()` is now refused while a failed or running save's order isn't confirmed stored; a refusal during a running save asks `isStored` again, so a hung save whose order is stored can still Continue. A confirmed order is never handed to `onSaleCompleted` again (#147's background re-hand is gone). `saleLogger` and `outboxLogger` are now exported.

- [#132](https://github.com/TallyUI/tallyui/pull/132) [`7c69fce`](https://github.com/TallyUI/tallyui/commit/7c69fce5ed409b4e6ee0b8693ef49382658574c5) Thanks [@kilbot](https://github.com/kilbot)! - `order.display` gains `lines` and `orderDiscountMinor` (ADR-063). Each line shows its amount before any discount, with its own discounts as sub-rows, all in the display mode. The order discounts appear as one row, not allocated to the lines. Every discount row is its own-mode amount converted on its own, so it's exact. `display.subtotalMinor` is now derived from the total and the discount rows, so `Σ lines === subtotalMinor` and `Σ sub-rows + orderDiscountMinor === discountMinor` hold exactly. Single-mode carts show the same figures as before; mixed-mode carts can shift by about a cent, carried by the last converted line's amount.

  `ReceiptLineItem` gains `displayAmountMinor` and `displayDiscounts`, and `ReceiptData` gains `orderDiscountMinor`. Print these above the subtotal. `lineTotalMinor` is unchanged: it's after every discount and is kept for existing readers.

  `CartTotal` now orders its rows Subtotal / Discount / Tax / Total, matching the receipt, and takes an optional `taxInclusive`, which labels the tax rows "incl." instead of adding them.

- [#65](https://github.com/TallyUI/tallyui/pull/65) [`a0b7981`](https://github.com/TallyUI/tallyui/commit/a0b7981ca645ea9f64ae17eccbdf13a9599f332e) Thanks [@kilbot](https://github.com/kilbot)! - `@tallyui/core` adds `resolvePriceRange(variants, currency?)`, the lowest and
  highest current price across a product's variants. `ProductPrice` uses it to
  show `from <lowest price>` when a product's variants are priced differently,
  instead of just the default variant's price. New `showFromPrice` (default
  `true`) and `fromLabel` (default `'from'`) props control and opt out of this.

- [#141](https://github.com/TallyUI/tallyui/pull/141) [`6a4e80d`](https://github.com/TallyUI/tallyui/commit/6a4e80d050ccb9b10278dacc0973921c18e6f441) Thanks [@kilbot](https://github.com/kilbot)! - Lifted medusapos's product catalogue, receipt, print-style hook and sync status into `@tallyui/components` (`Catalogue`, `Receipt`, `injectPrintStyle`, `SyncStatus`), so every platform POS gets the same screens (ADR-052, TV6b). `Catalogue` takes an optional `hour12?: boolean` (undefined keeps the locale default) instead of reading `expo-localization`. `Receipt` takes `store: { name: string; address?: string }` instead of a Medusa-shaped settings type, an optional `topInset?: number` (default 0) instead of an app-local strip-height context, an optional `formatDate?: (iso: string) => string` defaulting to an `Intl.DateTimeFormat` formatter, and an optional `taxLabel?: (ratePpm: number) => string` with the same default as `Cart`'s (TV6a), keeping the `incl. ` prefix rule. `searchProducts`, `catalogueEntries`, `findEntryByCode` and `variantPriceLabel` join `buildReceiptData` on the pure-function allow-list components may import from `@tallyui/pos` (ADR-064).

- [#142](https://github.com/TallyUI/tallyui/pull/142) [`60a2218`](https://github.com/TallyUI/tallyui/commit/60a2218b26953397eeb46abb4c38a3a37c9ae1b2) Thanks [@kilbot](https://github.com/kilbot)! - Lifted medusapos's neutral outbox core so every platform POS records and sends sales the same way (ADR-052, TV7). `@tallyui/pos` gains `getDeviceId(storage, key)`, which keeps a UUIDv7 device id in web storage under the given key and falls back to one id per process; `needsAttention(orders)`, which picks rejected and applied-with-warnings orders, newest first; and `useOrderOutbox({ storeKey, open, transport, deviceId, onBusy?, onOpenError? })`, which opens the order store for `storeKey`, runs its outbox and returns `{ orders, state, recent, record, flush, requeue }`. `@tallyui/components` gains `OrdersList`, the "Needs attention" and "Recent" orders with a Retry button, taking `orders`, `onRetry`, an optional `formatDate` (default `Intl.DateTimeFormat`) and an optional `footer`. `needsAttention` joins the pure-function allow-list components may import from `@tallyui/pos` (ADR-064).

- [#139](https://github.com/TallyUI/tallyui/pull/139) [`3dd11f6`](https://github.com/TallyUI/tallyui/commit/3dd11f6e0fc33c8261b59a04c25b8f94a20c54e0) Thanks [@kilbot](https://github.com/kilbot)! - Lifted medusapos's cart, phone cart bar, discount form and tender screen into `@tallyui/components` (`Cart`, `CartBar`, `Tender`, `DiscountForm`, `DiscountChips`, `parseDiscount`, `discountLabel`), so every platform POS gets the same sale-column UI (ADR-052, TV6a). `Cart` takes an optional `taxLabel?: (ratePpm: number) => string` (default `` `Tax ${ratePpm / 10000}%` ``), since VAT isn't universal. `@tallyui/components` gains a runtime dependency on `@tallyui/pos`, for types and the pure `buildReceiptData` only — components still render from props alone.

- [#69](https://github.com/TallyUI/tallyui/pull/69) [`0ef1c7e`](https://github.com/TallyUI/tallyui/commit/0ef1c7e166ddcc9dc7d67570cd0fcafbc5302b38) Thanks [@kilbot](https://github.com/kilbot)! - ADR-061: `startLiveTab` (`@tallyui/database`) coordinates exactly one live tab per store over a Web Lock and a `BroadcastChannel`. A new tab asks the live tab to hand over; the live tab may delay while busy, then parks and releases the lock; a tab that gets no acknowledgement is blocked and must be closed. `LiveTabScreen` (`@tallyui/components`) renders the parked and blocked screens, with translatable label props. On platforms without Web Locks (React Native, Node), a tab is simply live at once.

- [#11](https://github.com/TallyUI/tallyui/pull/11) [`2a05ecb`](https://github.com/TallyUI/tallyui/commit/2a05ecbe89ce4b1ba1d8537546fdc181e5f2d55a) Thanks [@kilbot](https://github.com/kilbot)! - Build the product components on the neutral traits. `ProductPrice` resolves the price list and formats it with Intl in the price's own currency (new `currency` and `locale` props; `currencySymbol` is now only the fallback for an unknown currency). `ProductStockBadge` reads `getStock`. `ProductImage` gains `showPlaceholder`, an initial tile for products without images. Core adds `formatMoney`, a `traitContext` prop on `ConnectorProvider` for store-level facts like the store currency, and `useTraitContext`. `@tallyui/pos` adds `searchProducts`, name/SKU/barcode search through traits that works the same on every backend.

- [#144](https://github.com/TallyUI/tallyui/pull/144) [`e692c40`](https://github.com/TallyUI/tallyui/commit/e692c40ec78afbf2cd2ede633568206366dab1bc) Thanks [@kilbot](https://github.com/kilbot)! - `pos_orders` goes to schema version 2 (ADR-032, ADR-065). It adds three optional fields: `lateSessionId`, and ADR-065's `display` and `taxByRate`, which nothing writes yet. Apps must adopt this release's `addPosOrderCollection`, which migrates `pos_orders` to version 2 from version 0 or 1 without dropping an order.

  A sale whose session refuses the stamp in `useSale().complete()` (the session closed or went missing) is no longer stopped, because the money has been taken. It goes on to `onSaleCompleted` and the receipt with `lateSessionId` set and no `sessionId`, so no closure counts it, and a `late-sale` register fact is recorded. `needsAttention` now also selects any order with `lateSessionId`, and `OrdersList` explains it: "Taken after the register closed. It is not in that register's closure."

- [#76](https://github.com/TallyUI/tallyui/pull/76) [`e225222`](https://github.com/TallyUI/tallyui/commit/e22522233a75845682525181d35ec3f0e2e72824) Thanks [@kilbot](https://github.com/kilbot)! - `ProductPrice` gains a `formatFrom` prop, `(price: string) => string`, for languages whose word order puts the "from" label after the price (`formatFrom={(p) => \`${p} ab\`}`renders`€10.00 ab`); `fromLabel`stays as a deprecated alias. Visible change: every price — the regular price, the "from" range and the sale price — now uses the theme's`text-price`(or`text-sale`) token instead of `text-foreground`. Apps with screenshot tests covering `ProductPrice` will need to re-shoot them.

- [#167](https://github.com/TallyUI/tallyui/pull/167) [`62eef0f`](https://github.com/TallyUI/tallyui/commit/62eef0f21a5213740dce8884f6cf00f60c7b8fd7) Thanks [@kilbot](https://github.com/kilbot)! - Register-selection screen nits (ADR-032 amendment 1, medusapos adopting `451a0ca`): `RegisterPicker`'s rows now size to their content, with a minimum height, instead of clipping the "Not opened" second line at a fixed `h-11`; `RegisterPicker` and `OpenRegisterCard` no longer hard-code `flex-1`, taking their existing `className` from the caller instead (TallyUI's own `RegisterColumn` still passes `flex-1` where it mounts them); `RegisterPanel`'s sales count now pluralises correctly ("1 sale this session", not "1 sales"); and `OpenRegisterCard`'s amount label names the currency, matching `MovementSheet`'s "Amount (€)" ("Cash in the drawer to start (€)").

  Two new optional props for apps that need to put register controls elsewhere on the screen: `RegisterBar` takes an `onPressPill?: () => void` that turns its status pill into a button (opening the gate/picker or the panel), and `Catalogue` takes a `statusAccessory?: ReactNode` rendered at the end of its status line, alongside the status text, so a register control can sit there at phone width.

- [#164](https://github.com/TallyUI/tallyui/pull/164) [`24b0563`](https://github.com/TallyUI/tallyui/commit/24b056353b5dbce1ecd21ac237a635195e66e588) Thanks [@kilbot](https://github.com/kilbot)! - Register screens (WCPOS `next` port, ADR-032), driven by `useRegisterSession`: `RegisterPicker`, `OpenRegisterCard`, `RegisterBar` (one status pill; "Register ›"), `MovementSheet` (labelled "Amount" and "Reason"; a reason for every movement; same-tick taps coalesced), `RegisterPanel` (expected in the drawer; Undo by reversal; blind mode hides amounts) and `RegisterColumn`. `@tallyui/core` adds `currencySymbol(currency, locale?)`.

- [#166](https://github.com/TallyUI/tallyui/pull/166) [`c65da52`](https://github.com/TallyUI/tallyui/commit/c65da52cf2207519cb19e0c1842751aeaf92b9fc) Thanks [@kilbot](https://github.com/kilbot)! - `RegisterCount` and `ClosureSheet` (WCPOS `next` port, ADR-032 amendment 1): denomination tiles counted in minor units (tap adds one, a 400ms hold adds ten), typing a cash amount clears the tiles, a live variance line hidden while blind, and Close gated by an optional `approve` prop above `varianceThreshold` (refused with an exact message without one). `ClosureSheet` shows the local closure number and, unless blind, the counted figures and variance per tender.

- [#55](https://github.com/TallyUI/tallyui/pull/55) [`350967d`](https://github.com/TallyUI/tallyui/commit/350967db9352b3e581522d63a62c5a7643fe7ac5) Thanks [@kilbot](https://github.com/kilbot)! - Stock reads use the reconciled overlay (ADR-060) and show how fresh it is. `@tallyui/core` now holds `withStockOverlay` and `getProductStock` (`@tallyui/pos` re-exports them), adds `STOCK_LEVELS_LAST_PASS`, `stockOverlay` and `stockOverlayAsOf` props on `ConnectorProvider`, and a `useProductStock(doc)` hook that returns overlay stock plus `asOf`, or `getStock(doc)` when no overlay is given. `@tallyui/database`: `startStockReconcile` also returns `state$` (`running`, `truncated`, `lastError`, `lastCompletedAt`), `reconcileStock()` resolves with `completedAt`, and each successful pass stores `{ completedAt }` in the `last-pass` local document of `stock_levels`, which `createTallyDatabase` now creates with local documents (apps that create the collection themselves use the new `stockLevelsCollection` config; without local documents a pass rejects with a clear error); a restarted runner seeds `lastCompletedAt` from it. `@tallyui/pos` adds `stockOverlayAsOf$`. `ProductStockBadge` reads stock through `useProductStock` and appends " · as of <time>" when an overlay is given (`showAsOf={false}` hides it).

- [#96](https://github.com/TallyUI/tallyui/pull/96) [`93658cd`](https://github.com/TallyUI/tallyui/commit/93658cd0c0d12bdb519d5ac76c0e2cfa20184dbb) Thanks [@kilbot](https://github.com/kilbot)! - `StoreSettingsChoiceScreen`: the picker the app shows when `storeSettings` rejects with `choice_required` (TV4), for a store with several regions, countries or sales channels — medusa-dev's one region with 7 countries always hits this. Renders a radio-row section per choice offered, pre-selects a single-option section or a matching `initial` value, and calls `onSubmit` with the picked fields once every shown section has a selection.

- [#12](https://github.com/TallyUI/tallyui/pull/12) [`fe65b33`](https://github.com/TallyUI/tallyui/commit/fe65b33cf20f357296a96ffb45622447cc37f412) Thanks [@kilbot](https://github.com/kilbot)! - Add createSvgIcon and SearchIcon, and replace the SearchInput text glyph with an SVG magnifier. react-native-svg >=15 is now a peer dependency.

- [#104](https://github.com/TallyUI/tallyui/pull/104) [`bc46d99`](https://github.com/TallyUI/tallyui/commit/bc46d9903af3641836ae32c906542789e510496d) Thanks [@kilbot](https://github.com/kilbot)! - `ProductGrid` hides products this channel doesn't sell (`traits.isSellable`
  false, for example a Medusa product outside the sales channel) unless
  `showUnsellable` is set, and `ProductCard` shows such a product in a muted
  "Not sold here" state instead of its price. `OrderBuilder.addProduct` now
  refuses an unsellable product before looking up its price, instead of
  throwing the unrelated "No price in …" error.

### Patch Changes

- [#168](https://github.com/TallyUI/tallyui/pull/168) [`670d3b8`](https://github.com/TallyUI/tallyui/commit/670d3b89c4f139276d3c902705e1eb04bdc959c6) Thanks [@kilbot](https://github.com/kilbot)! - The register approval gate is enforced in `useRegisterSession`'s `closeSession`, not only in `RegisterCount`: over `varianceThreshold`, a close without `approvedBy` throws the new `RegisterApprovalRequiredError` before any write, blind mode included. `closeSession` takes `approvedBy` and `approvedByName`, and they reach the Z (`breakdowns.approved_by`, `approved_by_name`); the store's `closeSession` takes `approvedBy`. `useRegisterSession`'s `register` option accepts `null` while its host opens. `closeNeedsApproval` is the shared "over threshold" rule. `RegisterCount` passes `approve()`'s `approvedBy` and `approvedByName` to `closeSession`, and shows the hook's refusal with the same copy.

- [#137](https://github.com/TallyUI/tallyui/pull/137) [`314d1fc`](https://github.com/TallyUI/tallyui/commit/314d1fc30a02091489b1ccec2909508d979b2969) Thanks [@kilbot](https://github.com/kilbot)! - `CartPanel` rows now default to keying by the item's `id` (string or number), falling back to index only for items without one, instead of always keying by index — so removing a line above another with an open inline form (e.g. a per-line discount editor) no longer remounts and loses that form's state. Pass `keyExtractor` to override.

- [#169](https://github.com/TallyUI/tallyui/pull/169) [`6c9a176`](https://github.com/TallyUI/tallyui/commit/6c9a176988cea949b3d213af48baba5aacc2e392) Thanks [@kilbot](https://github.com/kilbot)! - `Catalogue`'s status text now truncates to a single line (with an ellipsis) when `statusAccessory` is set, instead of wrapping to three lines at phone width and pushing the accessory (e.g. a register pill) out of place. Without `statusAccessory`, the status text still wraps as before.

- [#43](https://github.com/TallyUI/tallyui/pull/43) [`f1e2a02`](https://github.com/TallyUI/tallyui/commit/f1e2a0273d25e5492336394ffb9cc5505ebcfdfc) Thanks [@kilbot](https://github.com/kilbot)! - Status badges use foreground text on their tint (the dot carries the colour), since coloured text on a 15% tint of itself fails WCAG AA; the refunded order badge uses the destructive token instead of the undefined `danger`. Search, cart-note and customer inputs take their placeholder colour from the `muted-foreground` token.

- [#37](https://github.com/TallyUI/tallyui/pull/37) [`12b7723`](https://github.com/TallyUI/tallyui/commit/12b7723041f2297c86525e2ddbab3f39d8bdfa1f) Thanks [@kilbot](https://github.com/kilbot)! - Order cards, receipt preview, register summary, settings groups, connector status, variant picker, cash-tendered input, cart note and customer form used the undefined `bg-surface` class and rendered transparent; they now use `bg-card`.

- [#88](https://github.com/TallyUI/tallyui/pull/88) [`5053527`](https://github.com/TallyUI/tallyui/commit/5053527066d9f9f49efff37ccf18ce2910518b89) Thanks [@kilbot](https://github.com/kilbot)! - no longer publishes test files

- [#11](https://github.com/TallyUI/tallyui/pull/11) [`b1b6e30`](https://github.com/TallyUI/tallyui/commit/b1b6e300b3c10fbe45559da7f48c9719f1965f9d) Thanks [@kilbot](https://github.com/kilbot)! - Report product-level stock across all variants, showing the total quantity only when every variant has tracked, known stock.
  Draw the search magnifier with an attached, rounded handle and a larger ring.

- [#36](https://github.com/TallyUI/tallyui/pull/36) [`d1bc892`](https://github.com/TallyUI/tallyui/commit/d1bc8920968d6545bc14567fa2a8b47e6706514a) Thanks [@kilbot](https://github.com/kilbot)! - Light theme contrast: primary darkened to #5b5ef0 (white text 4.88:1), muted-foreground to #656c79 and input to #848a94 (control borders ≥ 3:1). Product cards and quick-tender buttons get borders, and components no longer use the undefined `bg-surface-alt` or `text-muted` text classes, so labels such as "Change Due" are legible.

- Updated dependencies [[`670d3b8`](https://github.com/TallyUI/tallyui/commit/670d3b89c4f139276d3c902705e1eb04bdc959c6), [`a9b77fe`](https://github.com/TallyUI/tallyui/commit/a9b77fe4b512cf7820ccbd07898408e1e8a59cc6), [`96bf8f7`](https://github.com/TallyUI/tallyui/commit/96bf8f79a47cd29b8b115ec46d070ce889750caa), [`160252c`](https://github.com/TallyUI/tallyui/commit/160252c0b2415b60ac73fcb06ac5920db0df098e), [`cbda7e0`](https://github.com/TallyUI/tallyui/commit/cbda7e00348b0d353fc53c13f1696455ad8d94eb), [`e103c71`](https://github.com/TallyUI/tallyui/commit/e103c71116a636c2cfd01903155b1e6da86a2d23), [`53af670`](https://github.com/TallyUI/tallyui/commit/53af670cfbc598d5fed275a7ecc5927752716a4b), [`50317c8`](https://github.com/TallyUI/tallyui/commit/50317c8520ebc04f2f6cdd47b9b9c6a0ed3efdd6), [`3e09957`](https://github.com/TallyUI/tallyui/commit/3e099573c771f130ffb6a5a3736527e908899257), [`1e2ee56`](https://github.com/TallyUI/tallyui/commit/1e2ee56248d1aee2287fa9af48845e35cafdacac), [`a219ae0`](https://github.com/TallyUI/tallyui/commit/a219ae03588234d6e1a685a9924b52e115dcb7d1), [`4df9be4`](https://github.com/TallyUI/tallyui/commit/4df9be400debddb67859482c17f9e68dadbf46d1), [`7c69fce`](https://github.com/TallyUI/tallyui/commit/7c69fce5ed409b4e6ee0b8693ef49382658574c5), [`2a0ca7f`](https://github.com/TallyUI/tallyui/commit/2a0ca7fe2d56d618d2a33b46704ffa2811a761bc), [`9649259`](https://github.com/TallyUI/tallyui/commit/96492599bdb93fa573f588ae84585dc027289da8), [`609ebd8`](https://github.com/TallyUI/tallyui/commit/609ebd82c27cabb9c6875f090736693e22331a09), [`f8b0dac`](https://github.com/TallyUI/tallyui/commit/f8b0dacda6140d9c1e1d8445fd6ebd01e7577005), [`a0b7981`](https://github.com/TallyUI/tallyui/commit/a0b7981ca645ea9f64ae17eccbdf13a9599f332e), [`714b4bd`](https://github.com/TallyUI/tallyui/commit/714b4bd3f478fc89c7bbf5c455a88d307c53ef2d), [`f4a4d74`](https://github.com/TallyUI/tallyui/commit/f4a4d74d153f28bd2fdf46bb70984885e0b24166), [`540044c`](https://github.com/TallyUI/tallyui/commit/540044c6768f54bd1c33cc6ff0d4ccc2094244a8), [`60a2218`](https://github.com/TallyUI/tallyui/commit/60a2218b26953397eeb46abb4c38a3a37c9ae1b2), [`f09dbbc`](https://github.com/TallyUI/tallyui/commit/f09dbbcbb111d93b30b3cf7bc49b558b521845cf), [`350dd72`](https://github.com/TallyUI/tallyui/commit/350dd72708cc652bf6200010995379ae5816e93f), [`c664d4b`](https://github.com/TallyUI/tallyui/commit/c664d4b9145dc3b84f46e1026d0235a1e36aea39), [`945bb83`](https://github.com/TallyUI/tallyui/commit/945bb83ab34c64ec28a88980b59539b2fc679a17), [`f90e59d`](https://github.com/TallyUI/tallyui/commit/f90e59d6ecf29dd23e16028c5e7f0d5ed1841f99), [`2a05ecb`](https://github.com/TallyUI/tallyui/commit/2a05ecbe89ce4b1ba1d8537546fdc181e5f2d55a), [`7e489e0`](https://github.com/TallyUI/tallyui/commit/7e489e0488b75cd6e926bda5adf99230f770b8e7), [`f67535d`](https://github.com/TallyUI/tallyui/commit/f67535d358e337456505a4655a0d8977fab034fc), [`d921415`](https://github.com/TallyUI/tallyui/commit/d921415ed99a9ed20fa26cd5b79d6116240a2539), [`e0062ce`](https://github.com/TallyUI/tallyui/commit/e0062cecd0510d3330218b555f556e19bc90e764), [`f1af98c`](https://github.com/TallyUI/tallyui/commit/f1af98ce0161ded267e873ead952e8d7deafe471), [`a7fdde8`](https://github.com/TallyUI/tallyui/commit/a7fdde8cf2d0c042365a50103084b6eeb3609ff6), [`5e5ba11`](https://github.com/TallyUI/tallyui/commit/5e5ba11b1c975b216d4c3ffc0eaceb7f26132ce1), [`5053527`](https://github.com/TallyUI/tallyui/commit/5053527066d9f9f49efff37ccf18ce2910518b89), [`47b9b4e`](https://github.com/TallyUI/tallyui/commit/47b9b4ed8da17be7f3494e82abcf00c590728769), [`64cb5e0`](https://github.com/TallyUI/tallyui/commit/64cb5e0f7a8ff263dffa4a685d326040826415c9), [`98ea990`](https://github.com/TallyUI/tallyui/commit/98ea99035693bd9a7b502ec79e64610c6ea7b765), [`55d52fa`](https://github.com/TallyUI/tallyui/commit/55d52fa73ce283a119d850a1d8858e066a7758ac), [`fbcaf59`](https://github.com/TallyUI/tallyui/commit/fbcaf59e067d7a66c81cdcbc900b6ef740063254), [`e692c40`](https://github.com/TallyUI/tallyui/commit/e692c40ec78afbf2cd2ede633568206366dab1bc), [`f2f386c`](https://github.com/TallyUI/tallyui/commit/f2f386cd14344536c0cef054ce93642f7bd43fe0), [`e7b2fa5`](https://github.com/TallyUI/tallyui/commit/e7b2fa5e08d4df3a7a8103d536771c1f4341dbb1), [`373e438`](https://github.com/TallyUI/tallyui/commit/373e438372d59d7a1664bb871fe0a4df21ef17be), [`6444868`](https://github.com/TallyUI/tallyui/commit/644486864f66d829877898afade7e6726b1889fe), [`7502d61`](https://github.com/TallyUI/tallyui/commit/7502d61cc05441972a70dc6e493b50a993aaa00c), [`6ef7eb5`](https://github.com/TallyUI/tallyui/commit/6ef7eb50cc7bd4c87a4440b06fe5ffb3073a7443), [`b1b6e30`](https://github.com/TallyUI/tallyui/commit/b1b6e300b3c10fbe45559da7f48c9719f1965f9d), [`516850f`](https://github.com/TallyUI/tallyui/commit/516850fc9674f6f8fdcee262a5fb3862b444e78a), [`125c85a`](https://github.com/TallyUI/tallyui/commit/125c85a2c517df2e31f86f041afdc990360c9766), [`0988fc3`](https://github.com/TallyUI/tallyui/commit/0988fc3c0ea9ffd6cff2f981110982db8004fe2d), [`1d13699`](https://github.com/TallyUI/tallyui/commit/1d13699cb42f7b77a74af73971a0dad602b26896), [`9441c26`](https://github.com/TallyUI/tallyui/commit/9441c26d079974451796a92ce3c4852dc17576a5), [`24b0563`](https://github.com/TallyUI/tallyui/commit/24b056353b5dbce1ecd21ac237a635195e66e588), [`45e0b12`](https://github.com/TallyUI/tallyui/commit/45e0b128ad2930d57bffc2bd8f432a334c760fab), [`a58fcca`](https://github.com/TallyUI/tallyui/commit/a58fccaecdbbeb84d44d9347b2cda9817450b1cb), [`6281345`](https://github.com/TallyUI/tallyui/commit/6281345c5393ede25781f98625c19a8ee70b2159), [`0121559`](https://github.com/TallyUI/tallyui/commit/01215594f7fd15414c91b1d9333b0b9c6ba53309), [`b32d1b4`](https://github.com/TallyUI/tallyui/commit/b32d1b476a1d9592d8441b097877c875a4ba1e7c), [`93ed2cc`](https://github.com/TallyUI/tallyui/commit/93ed2cc93704dbeb9d9842fade18c77a5e2ed820), [`bc0a224`](https://github.com/TallyUI/tallyui/commit/bc0a224dac666df2e62b0e1b38eaf0e15a7ad0f4), [`244bb46`](https://github.com/TallyUI/tallyui/commit/244bb46e51b4a85b0947049762bf8260893c4293), [`55ae68f`](https://github.com/TallyUI/tallyui/commit/55ae68fdc986aa655c09091eea93981904653ad9), [`402ec36`](https://github.com/TallyUI/tallyui/commit/402ec3608a1cbbdf75c3abd007105753cc54b2f9), [`a9a4525`](https://github.com/TallyUI/tallyui/commit/a9a452501b29ddaf86f270bbdda6949e35356506), [`350967d`](https://github.com/TallyUI/tallyui/commit/350967db9352b3e581522d63a62c5a7643fe7ac5), [`e3b8686`](https://github.com/TallyUI/tallyui/commit/e3b86868f5db11fbdba5302b40a6bbd9ce0f91f6), [`e7d3033`](https://github.com/TallyUI/tallyui/commit/e7d303348a24f9d7c042445f65b7f072dcd07f9d), [`ac2a24a`](https://github.com/TallyUI/tallyui/commit/ac2a24a147d1a759e7c5e28e73d0be90caa5e29b), [`787cada`](https://github.com/TallyUI/tallyui/commit/787cada220fa4f9d176a9052861a602dfaa61148), [`3e63452`](https://github.com/TallyUI/tallyui/commit/3e63452083b8c95212fe93555efe0d1f69e58f40), [`5bcabfb`](https://github.com/TallyUI/tallyui/commit/5bcabfbf55a823762a7ff58067437df412564bd8), [`d1bc892`](https://github.com/TallyUI/tallyui/commit/d1bc8920968d6545bc14567fa2a8b47e6706514a), [`12b7723`](https://github.com/TallyUI/tallyui/commit/12b7723041f2297c86525e2ddbab3f39d8bdfa1f), [`78cada7`](https://github.com/TallyUI/tallyui/commit/78cada7843c4a97bc5035e82d93ad91f8b90bd78), [`bc46d99`](https://github.com/TallyUI/tallyui/commit/bc46d9903af3641836ae32c906542789e510496d), [`fb6c2e3`](https://github.com/TallyUI/tallyui/commit/fb6c2e357448e24fad51020dccfca1b086ef47be), [`07e0198`](https://github.com/TallyUI/tallyui/commit/07e01985fec62060f984e9cfd58e78c6015141ce), [`8df0569`](https://github.com/TallyUI/tallyui/commit/8df0569d849f6099ec260eeb06e5c230172e12b5), [`38df38a`](https://github.com/TallyUI/tallyui/commit/38df38a0ac1325aa1089ae398d32362561aeeed8)]:
  - @tallyui/pos@2.0.0
  - @tallyui/core@2.0.0
  - @tallyui/primitives@2.0.0
  - @tallyui/theme@2.0.0

## 1.0.0

### Minor Changes

- [#4](https://github.com/TallyUI/tallyui/pull/4) [`4389cb4`](https://github.com/TallyUI/tallyui/commit/4389cb408d81c7857ede11f735b0666d69323c90) Thanks [@kilbot](https://github.com/kilbot)! - Initial npm release with build tooling

### Patch Changes

- Updated dependencies [[`4389cb4`](https://github.com/TallyUI/tallyui/commit/4389cb408d81c7857ede11f735b0666d69323c90)]:
  - @tallyui/core@0.2.0
  - @tallyui/theme@0.2.0
