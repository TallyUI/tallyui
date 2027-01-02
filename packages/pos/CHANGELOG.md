# @tallyui/pos

## 6.65.0

### Minor Changes

- 09965e5: A store can be told which register session took a payment when its sale was finished in another one.

  New: the `paymentSession` store capability, and `createPaymentSessions`. Make one per store and pass it as `paymentSessions` to both the order outbox and the register outbox. A payment then names its session while the store does not have that session's closing report yet, and that report waits for the sale under the time limit it already has. Without the option, or at a store that does not declare the capability, everything is sent as before.

  On WooCommerce the connector sends the payment's own session. When the store already holds the payment under another session, because an answer was lost, the connector sends it once more as the store holds it. It does the same with the order itself when the store holds it with, or without, its session named.

  **When the first session's report has already gone:** the store counts the whole payment in the session that finished the sale, and the till counts it in the session that took it. The two reports add up to the same money. When the sale was finished with no session, that payment is in none of the store's reports.

- 1e1b5f2: A payment stays in the session that took it when its sale is finished somewhere else.

  A cashier takes 1.00 of a 4.00 sale in one session and parks the sale. It is finished on another register, or with register sessions switched off. Until now the 1.00 was in the first drawer but in no report: that report was 1.00 over, and the sales totals of the sessions were 1.00 short. Now the open-session panel and the closing report of the first session count the 1.00 in expected cash, takings by method and sales total. The session that finished the sale has the other 3.00, the number of sales, the tax and the discounts. A cash rounding goes with the payment it was made on.

  **Figures a merchant sees change:** the sales total of a session can now be above zero with no sale counted in it, when the sale was finished elsewhere. Reports already stored are not changed.

  **No way back:** the order store moves to schema version 40. An app that has opened it cannot go back to an older version on that device.

  An app that calls `writeClosure` itself and passes its own orders can hand over the sales finished elsewhere as `otherSessionOrders`; without it the function reads only what it read before. An app that calls `takingsByMethod` has to pass those orders too, or the payment is missing from its figure.

- 95f99e6: One order that cannot be read no longer stops a whole refunds read. `getOrders` takes an optional `onUnreadable(id)`: an order the store sent but the connector cannot read is left out and its ID is given to the callback. Without it the call rejects, as before. `useStoreRefundsInRange` uses it: in a report with a scope the refund of such an order is in `unscoped`, and its order is named in the new `unreadableOrders`. Show both, because such a refund is not in the report's refund figure.
- 9c9a4bf: A report's refund figure says what it left out. `salesFigures` takes `unscopedRefunds` (the number of `unscoped` refunds from `useStoreRefundsInRange`) and `unreadableRefundOrders` (the number of its `unreadableOrders`). The Refunds card and its panel then say "2 refunds could not be matched to this report and are not counted" and "1 order with a refund could not be read", and the card no longer says that there are no refunds while either count is above zero. `salesSummaryTable` adds the unmatched refunds to its row Refunds not counted. No amount changes. An app that reads refunds with `useStoreRefundsInRange` must pass both counts: without them the card, the panel and the summary say nothing about these refunds.

### Patch Changes

- 326e6ae: A fee or shipping charge whose tax is edited on a sale held on its saved rates is charged the new tax.

  A sale that holds a payment made in the store keeps the tax rates it was saved with. When the cashier moved a fee to another tax class there, or set a fee or shipping from No tax to taxable, the charge kept its old rate, so the total was too low or too high. Now the edited charge takes today's rate for the tax it was given, as a custom line already does, and the rest of the sale keeps its saved rates. An edit that leaves the tax alone (name, amount) changes no rate. **The total of such a sale can differ from before.**

- a201162: The CSV export of closing reports (`exportCsv`) leaves the count and the difference empty for a payment method nobody counted. It wrote a count of 0.00 and the whole expected amount as a shortage. Cash, and a zero that was entered, are written as before.
- 1d0517d: A product on a parked sale takes today's tax rate once the sale's payment is voided.

  A parked sale keeps its saved tax rates while a payment from it stands. When the last one was voided or declined, fees and shipping moved to today's rates, but outside WooCommerce a product kept its saved rate for good, so one sale was taxed at two rates. Now the product takes today's rate too. Its price stays as it was saved, and a tax rate your app gave for the line stays. **The total of such a sale can differ from before**, and the cashier is told the old and the new total. Where prices include tax, only the tax changes, and the cashier is not told.

- 76f5fb0: The order store's upgrade to schema 40 no longer fails on a stored order whose `payments` is not a list. One such order would have kept the till from opening. The order is kept as it is and is not counted for another session.
- 9f73038: A refunds report without a scope no longer stops or waits for good when the order numbers cannot be looked up.

  `useStoreRefundsInRange` reads the refunded orders of such a report only to show their numbers. When the connector's `getOrders` threw at once or answered something other than a list, the read stopped with an error; when it never answered, the report kept its refund figure back for good. Now every refund is counted and only the order numbers are missing. The read waits up to 15 seconds for them, once: after that its later pages do not ask. A report with a scope (store, cashier, register or where the sale was made) needs the orders to know which refunds are its own, so it still waits for them and stops when they cannot be read.

- c954b56: The till's sales report shows a sale that was sent again after a wrong clock on the day the store has it.

  When a store refuses a sale because its time is wrong, Retry sends it with the time of the Retry. The store's reports showed it on that day, but `reportOrderFromPosOrder` still dated it by the wrong first time, so the two reports disagreed. The report row now takes the time that was sent. The receipt, the register close and the order of the list keep the first time, and every other sale is dated as before. **If your app picks orders by `createdAt` before it maps them, also pick those whose `sendAt` is in the period**, or such a sale is on no day of the report.

- 61e10ac: A register's closing report waits for a sale that is on its way and names that register session, also when the store stops declaring `paymentSession` during that one request. Before, the report could reach the store first, and the payment was then in none of the store's reports.
- Updated dependencies [09965e5]
- Updated dependencies [95f99e6]
  - @tallyui/core@6.65.0

## 6.64.0

### Minor Changes

- 90c201a: Resuming the leftover copy of a finished store order now says that it holds a payment the finished order lacks, and that a manager can discard it and give that payment back. Before, `resume()` answered with `PARKED_SALE_UNCHECKED`, which asks the cashier to try again. It still does while a payment is in progress. New exported sentence: `SALE_FINISHED_ELSEWHERE_STORE_ORDER`.
- e0bfaf3: A payment screen that was opened without asking the app's `tenderGate` takes no new money until the gate has been asked.

  `startTender` opens the payment screen without asking the gate when new payments are stopped and a card payment is still in progress, so that the payment can be checked or cancelled. If the reason went away on that screen (a line removed, or the store taking returned items again), new money could be taken without the gate. Now `addTender` and `setTender` refuse there with the new `TENDER_GATE_NOT_ASKED`: "Go back to the sale and start the payment again before you take more money." While that sentence is shown and the sale cannot complete, Back in `TenderPane` returns to the cart at once and keeps every payment on the sale. Apps without a `tenderGate` see no change.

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

- ef1d3d4: Four cases around a returned item in a sale.

  - A parked sale that holds a returned item and a card payment still in progress can be opened after the store stopped taking returned items, if it still adds up to the figures it was parked with. It opens at those figures, only to check or cancel that payment. Before, it could be neither opened nor discarded.
  - A stored sale that holds both a returned item and a coupon takes no payment and is not completed; the till says which of the two to remove. No screen makes such a sale, so this is for damaged data.
  - Reopening a refused order that holds a returned item is refused with the new `ReopenRefusal` reason `returned_line`. Before, it failed with an unnamed error. An app that lists the reasons itself adds this one.
  - When new payments are stopped (a coupon beside a returned item, a total below zero with or without one, or a store that no longer takes returns) and a card payment is still in progress, `startTender` opens the payment screen to check or cancel that payment. It shows the refusal and adds no payment, and a tender gate is not asked. Before, it stayed in the cart.

- e0262ce: A sale can hold a returned item next to the items sold: a line with a quantity of -1 or less at its normal price, which takes its price and tax off the total. This part is the sale, the storing and the sending of it (`setQuantity(lineId, -1)`).

  **The return is not tied to the sale the item came from.** The old order does not change, so the same item can still be refunded there, and the customer would get the money twice.

  It works only when the app asks for it (`useSale`'s `returnLines` option, off by default) and the store declares the new `returnLines` capability: WooCommerce from WCPOS 2.0.11. Otherwise no returned item can be made. A returned item and a coupon cannot be in one sale. A sale that totals less than zero takes no payment and cannot be completed, on every store and for any reason, an item with a negative price included: the till now says so before the payment, and the WooCommerce connector no longer sends such an order to be paid; one of exactly zero completes without a payment. A returned line has no discount, cannot be split by items, and an order that holds one cannot be opened again for editing.

  If the store stops taking returned items while such a sale holds a captured card payment, the sale can only be parked. That lasts until the store takes returned items again, and nothing is lost. While a card payment is still in motion, the parked copy opens only to settle that payment.

  Going back to an earlier version: a parked sale with a returned item is read there with that item at 0, so the till asks too much. Finish or empty such sales first.

- df4621b: A new sale that takes a payment while no register session is open is now kept. Before, it was stored nowhere: when saving the finished sale failed and the page was loaded again, the cash was in the drawer and the till had no record of it. The sale is now on the parked list with its payment, under the cashier's name, and `demoted` names it, so `Cart` shows its notice. The next closing report names the payment as taken without a register session; it is in no takings and not in the expected cash.

  This needs both `drafts` and `orders` on `useSale`. An app that shows its own parked list must not leave out copies with an `open` mark, and an app that lists only the cashier's own sales should show other cashiers' sales somewhere too, or the notice points at a sale the cashier cannot find. Such copies stay on the device after going back to an older version, which lists them as parked sales.

### Patch Changes

- 33fc931: A parked sale remembers that new store settings took its discount or coupon off.

  The notice "The store's settings changed, so the discount on this sale was removed. Check the sale before taking payment." was lost when the sale was parked and resumed, or when the till was opened again, so another cashier could take payment without the word. Now the stored copy of the sale carries it, and it shows until it is dismissed or the sale ends. No total changes, and no stored schema.

- 574e6b9: A sale whose carried coupon no longer applies takes no payment, and a card payment already in progress on it can be reached.

  A sale reopened after the store refused its coupon carries the coupon's amount. When its lines or customer change, that amount no longer applies. `startTender` already refused such a sale, but a change made on the payment screen still let a payment in, on a sale that then could not complete. Now `addTender` and `setTender` refuse it with the same sentence, and the payment screen shows that sentence as soon as the change is made. Undoing the change (a quantity, a price, a customer with the same tax rates) lets the payment in again. A sale parked or reloaded while stale stays stale.

  A card reader that has not been asked yet when such a change is made is not asked: `collectTerminalLeg` answers `failed` with the reason `coupon_carry_stale`, shown as the same sentence. A filled-in payment is no longer recorded as taken when Complete cannot read the stored orders of such a sale.

  `startTender` also refused when such a sale held a card payment in progress, so the payment could not be checked or cancelled. Now the payment screen opens on it and takes no new money.

  When the till knows that another order finished the sale, Pay and Complete answer with the sentence for a finished sale instead of the advice to reopen it without the coupon, which could have the customer pay twice.

  Without a card reader, a card charged on a separate terminal after the sentence is shown is refused when it is recorded. Undo the change, then record it; where the change cannot be undone, reverse the charge on the terminal.

- 1fda2e8: The advice to reopen a sale without its coupon goes away when another order turns out to have finished that sale.

  The sentence "The sale changed after the store refused its coupon ... Reopen the sale without the coupon to take payment" could stay on the till when the other order was found after Pay, Complete or a card reader had already shown it. Now `useSale`'s `error` gives the finished sale's own sentence as soon as that order is found, and a reader that was not asked says the sale was finished as another order. Nothing that was refused is allowed now, and every other message stays as it was.

- Updated dependencies [e0262ce]
  - @tallyui/core@6.64.0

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
- fff3b14: The till can leave a payment that was taken while it knew no open register session out of the expected cash and the takings of the session that completes its sale. It does so only at a store that declares `paymentWithoutSession`, and no connector declares it yet, so expected cash and takings stay as they were. At such a store the sale stays in the sales total, and the closing report names the payment with "Not counted in this session; In the sales total", so takings plus those lines equal the sales total.

  WooCommerce does not declare it, because WCPOS 2.0.12 would then leave the payment out of its sales total and its running total too. Its expected cash stays too high by such a payment, and the closing report goes on naming it (#3554).

  New: the `paymentWithoutSession` store capability, `noSession` on an `order.create` payment, `in_sales` on a closure's `taken_outside_session` rows, `payBackSessionOf`, which names the session that must be open to hand a payment back, and `REOPEN_PAYMENT_NO_SESSION`, the sentence shown when a reopened sale with such a payment can't be paid back.

  The order database moves to schema version 38 and does not go back: an older build does not show orders stored by this one.

- dff2f79: `useStoreRefundsInRange` can count only the refunds of orders made in one place: its `scope` takes `createdVia`, next to `storeId`, `cashierId` and `registerId`. With `createdVia: 'woocommerce-pos'`, a report of a WooCommerce shop's till sales leaves out refunds of online orders. A refund whose order does not say where it was made is in `unscoped`. Without `createdVia` in the `scope`, nothing changes.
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

- dcafe0b: A price the cashier typed on a catalogue line now stays when the sale is parked or switched away from and comes back; before, it went back to the catalogue's price. Lines nobody typed a price on still move to today's price, and the message counts only those. Sales parked before this update behave as before.
- c803b5b: A price the cashier typed now also stays on a sale the store refused and the till reopened. Before, it went back to the catalogue's price once the sale was switched away from and back. Sales completed before this update still go back to it. `useSale().setUnitPrice` takes a new option, `{ typed: false }`, for an app that sets a price nobody typed: that price moves to today's price when the sale comes back, unless the cashier typed one on that line before.
- 532778d: Refunding a WooCommerce order now tells the cashier, before confirming, about money the refund does not explain. If the merchant already gave back an amount in the store without saying for what, the till names that amount. If every item comes back while an amount was taken off the order, such as a deposit, the till says how much of it is not settled; when the order has no shipping or fee, it says nothing. The cashier then chooses "Refund anyway" or "Cancel"; the refund amount does not change. `wooRefundQuote` returns the figures as `unnamedRefundedMinor` and `unsettledDeductionMinor`, and `RefundForm` shows them when the app passes them on in its `quote`.

### Patch Changes

- 466b5c3: A sale marked tax exempt before its first product keeps the mark and its reason when the store's tax settings or currency change. Before, the empty sale was made again without them and nothing was said, so the products added next were taxed. Where the new settings do not allow the mark or the reason (prices now include tax, the store takes no exempt sales or no reason any more, or it needs a reason this till cannot send), it is removed and the cashier sees the same message as for a resumed parked sale. The message about the mark goes when the sale is marked exempt again. The message about the reason goes when a reason is entered or cleared, or the mark is taken off.
- 1b54ae5: The stored copy of a finished sale no longer comes back on the parked list for good after a restart, when the app passes `orders` with `drafts`. A till that starts now looks for parked copies that were open in a till when the app stopped, and removes those whose sale a stored order has finished. It does this with and without a register session, and not with `autosave: false`. A copy that holds a payment the finished order does not hold stays, and so does the record of a discard a manager approved.

  - `resume()` now also looks for the finished order of a reopened store order whose copy was open when the app stopped. Before, it opened and could be paid again. When that copy holds a payment the finished order does not hold, `resume()` refuses it with `PARKED_SALE_UNCHECKED`, and so it does while `orders` is `null`.
  - When the app passes another `drafts` collection, or none, while a sale is open, finishing the sale or pressing New sale now removes the copy from the collection it was stored in. Before, that copy stayed. If that one removal fails, the copy is removed by the next till that starts with that collection and `orders`, without `autosave: false`; a copy stored under a session needs a till with a session.

- 6ac4c7a: A parked sale that holds a payment, or an amount entered but not completed, no longer loses its stored copy when `resume()` opens it while there is no register session. Before, the copy was removed and the next reload lost the sale with its payment. The copy now stays until the sale is finished, parked again or a session opens, and every change reaches it, also when its last payment is cancelled and another one is taken. `parkedOrderSummaries$`, `useParkedSales()` and `OrderManager` leave it out while a till holds the sale open, and it is back on the parked list after a reload. An app that reads the drafts collection with its own list must do the same: the `data` of such a draft has an `open` mark, which also stays after a reload, so leave the draft out only while the sale is open in a till.

  When the stored copy of a finished sale cannot be removed (the device's storage refuses the write), the till now remembers that sale as finished until the page is reloaded (not when its last write fails after finishing):

  - The till tries the removal again once the receipt is left, as long as the till screen stays open. A till screen closed from the receipt does not try again. If the leftover copy is the live draft of a register session, closing the till screen and opening it again in the same page, with a session and `orders`, removes it too. Before, the finished sale was put back in the cart. A card payment in progress that the leftover copy still names, because its cancelling was never saved, is then no longer shown.
  - Without a session, and for a parked copy that was opened without one, the leftover copy then stays stored and is left out of the parked list in that page, until a till that starts with `orders`, and without `autosave: false`, removes it. An app that passes no `orders` has no such check: after a reload the finished sale is on the parked list again, opens, and could be paid again.

- 5eeaebe: A cashier no longer sees "Sale brought back", which says payments were already taken, on a sale whose only payments were cancelled or failed. The notice also goes away when the last payment on the sale is cancelled, and a new payment does not bring it back.
- d5abd0b: A sale that holds a payment no longer loses its stored copy when `resume()` opens it while there is no register session, for example after register sessions were switched off. Before, resuming such a live draft removed it, and the next reload lost the sale with its payment. The copy now stays under the session and register it was saved with, and every later change reaches it. With a session open nothing changes. Apps need no change.
- 2a11e46: A sale the store refused twice, and that was completed on another register in between, was counted twice in the first session's closing report and register panel. It is now counted once. A refused sale also keeps its cash in the report of the session that took it when its later order, completed on another register, is only passed to that session for a card check. Before, that cash was in no report.
- Updated dependencies [eaccdf2]
- Updated dependencies [17f5162]
- Updated dependencies [fff3b14]
- Updated dependencies [c641214]
- Updated dependencies [d8ad043]
  - @tallyui/core@6.63.0

## 6.62.0

### Minor Changes

- 1744d67: A sale that could not be completed because the till could not read its stored orders keeps the payment the cashier confirmed. It used to be dropped without a word when another method, Close or New sale was pressed.
- 41ba9da: A sale that was already finished as another order no longer takes cash or a card payment recorded by hand. The till says the payment was not taken, to hand back any cash, and to reverse a card charged on a separate terminal on that terminal. A payment that was already taken before a restart can still be recorded and given back.
- f4f8c21: `newSale()` now returns `null` when it started an empty sale and the refusal sentence when it did not. A sale left with `newSale()` is not restored or listed by a till that starts later in the same page, also when the removal of its live draft fails, and the till tries that removal again until it succeeds.
- 69661d0: A sale could be stored twice if the till was opened again while its save was still running. The till now waits for that save. A parked sale that is still being saved can no longer be resumed or discarded, and the refusal says what to do if its cash was already given back.
- ec4ae4b: The closing report now names payments taken while the till knew no open register session: the sale, the method, the amount, the time, and whether the payment is counted in the session being closed. The register that took a payment names it once, and a register that counts it names it too. A payment of a completed sale that was taken before the register first opened on this till is not named by that register. No figure changes. `registerView()` of a sale has a new `outsideSessionLegs`; an app that builds the live sale object itself can leave it out. An app without register sessions stores the mark on its orders too, and shows nothing new. Stored orders move to schema version 37, so a till cannot go back to an earlier release's database.
- 6ee8bfd: A refund that waits for the store's answer can now say why none comes. When the plugin that owns the WooCommerce refund route is off or gone, reading the refund gives the reason `refund_route_missing` instead of `refunds_read`. The new `refundRouteMissing(outcome)` recognises that case, and the new `storeCannotAnswer` prop of `RefundNeedsAdminNotice` adds a line with the cause and what to do. The refund stays held as before.
- 5b6ef32: The refund form says why an item gives back less than it cost, when the store's quote gives the reason.
- 772c9da: On stores without dated refunds, the Refunds card and its panel now show what was refunded on the period's sales and say “Refunded on this period's sales, on any day”. Previously they read “None in this period”. `salesFigures` now provides the refund rows, refund count and number of refunded orders in `refunds.embedded` for these stores.
- 9043f14: On stores without dated refunds, the printed sales summary now says "Refunded on these sales" with the number of refunds (new optional label `refundedOnSales`), and the print and CSV of the Refunds panel say that the refunds are those on this period's sales, on any day.
- 7c8a0a2: The register panel, the closure sheet and the opening card show dates in the store's time zone. RegisterPicker takes the zone as a prop. A register opened at midnight gets the day of its own opening time.
- f321c48: The tender pane keeps every digit of an amount typed quickly while `useBarcodeScanner` is listening. When it reads a scan, it puts back the entry from before the scan and tells the cashier, also for codes with capital letters. The number keypad now reads those codes as scans too.
- e4289f3: The WooCommerce connector can say what a refund would be when an item or the order has less money left than the items cost, and builds a refund for exactly that amount. The amounts per item now always add up to the refund's amount, which WooCommerce 11.3 and later asks for.

### Patch Changes

- 1758647: Counting and closing the register now wait for a sale that is still being saved after its screen was left, for at most as long as the till itself waits for the save and never longer than a minute. The order used to land after the closure and was missing from that report's sales total. The message says what to do when the sale is no longer on the screen, and the overdue banner in `RegisterColumn` now shows it when "Close register" is refused.
- 6289a82: A parked or stored sale with a payment taken while no register session was open now needs a manager's approval before it is discarded, as a sale with a payment from a session already does. `useParkedSales().discard` and `deleteParkedOrder` used to delete it with one press, and with it the only record of the money. An app without register sessions needs an approval step for such a sale too: `discardWithApproval` takes any id of its own, such as its register id, as `sessionId`. When the store's settings changed since the sale was parked, the refusal says that a manager can discard it.
- b6fa9b5: A sale with a total of 0 that is started with card no longer keeps a card payment of 0.00 on the till's order. It completes with no payment, as a free sale started with cash does.
- 38b2193: The orders date filter no longer starts a day an hour early in places where the clocks go forward at midnight, such as Santiago and Havana.
- 9cfd15e: A sale that holds a payment keeps its stored copy when the app closes the database and opens it again under the till while the register session is missing. Before, the next change of the sale removed that copy, and the sale was not stored again until a session returned.
- f895f70: Sales reports count a Medusa sale with returned goods as it was sold when the sold amounts are known and match the payments, so the refund is taken off once. Before, a fully returned and refunded sale made the total after refunds negative.
- c3eb634: Resuming a sale now turns its stored copy into a live draft in one write when autosave applies. The till retries failed writes while the sale is open, and tries once more when it unmounts with a failed write outstanding. A sale with a payment of its own goes on being stored in the live copy it already has while the session is missing. A till that starts waits for the last till's writes. A sale that is open in one till is no longer parked, discarded or resumed by another till on the page.
- b18f334: A returned Medusa order reads as it was sold in the order sheet and on a reprinted receipt, instead of 0.00.
- 6540968: The message shown when the register waits for a sale that is not saved yet now names the Continue button.
- 752a43f: A barcode scan during which a busy page mounts the tender pane again in most cases leaves the amount as it was before the scan, as long as `useBarcodeScanner` stays mounted; the tender pane page in the docs names when digits can stay in it. On an untouched balance the message about the scan also stays when the pane is mounted again. The tender pane's message about a scan now asks the cashier to check the number, under the new text key `pos_checkout.read_as_scan`. For an app with its own tender reducer or `init`: `TenderState` has a new optional field `preTypedLegs`, `tender-recorded` carries an optional `legsKey`, there is a new action `run-end` with an optional time `at` and `open`, and `run-start` takes an optional `at` and `midScan`. A reducer that forgets the earlier amount on every `run-start` loses it when the pane is mounted again during a scan. A `run-end` without a time means that a pane saw no key for 150 ms: keep the time of the last key, drop `open`, and with no such time change nothing. An `init` that drops `preTypedLegs` loses the message when the pane is mounted again.
- 1e11988: A sale paid with several payments is accepted by a WCPOS 2.0 store. The connector refused it after the money was taken, and `multiplePayments` was false there; it is now true, so an app that hides split payment by it will show it. A store whose price decimals are fewer than its currency's (US dollars at 0, for example) rounds each payment, so `multiplePayments` stays false there and a split it cannot keep is refused before an order is made.
- Updated dependencies [c5b0298]
- Updated dependencies [1e11988]
- Updated dependencies [bfc957c]
  - @tallyui/core@6.62.0

## 6.61.0

### Minor Changes

- b78efb5: On WooCommerce, a refund that waits to be sent again is no longer sent when the order has had another refund in the meantime. It is marked as not sent, and the order is free for a new refund. A refund that is parked for a manager stays parked. `submitOrderRefund` has a new outcome for this, `refunded_since`, which an app must show: the refund may still be owed. The new `RefundNotSentNotice` shows it, and also tells the cashier when nothing was sent because the order could not be read.

### Patch Changes

- Updated dependencies [a4fc6c2]
- Updated dependencies [d49864e]
- Updated dependencies [b78efb5]
  - @tallyui/core@6.61.0

## 6.60.0

### Minor Changes

- 298c8f6: Adding a product that is already on several matching lines, for example after a split, now starts a new line. Before, it raised the first of them, which could be a unit with its own price or discount. `useSale().add` takes `{ separate: true }` to start a new line every time.
- 48ab20a: Changing the customer of a stored WooCommerce order now also puts the new customer's tax IDs on it. Before, the order and its receipt kept the previous customer's. Give the picked customer its `taxIds` in the order edit form's `renderPicker`, next to the addresses, and they go to the store in the same change. The customer row shows the tax IDs the order holds, and says so when some of them are not the new customer's, for example one that another plugin wrote. An empty `taxIds` list, or a change to no customer, removes the previous customer's tax IDs; a picked customer without `taxIds` leaves them and the row says so. The WooCommerce connector leaves `taxIds` out of a customer who has none, so pass `customer.taxIds ?? []`. New in core: `OrderEditSnapshot.taxIds`, `taxIds` on a customer change, and `sameOrderEditTaxIds`.
- 8fd276d: Products can be sorted by sales, creation date, last change and menu order. A catalogue's `sort.field` may now be `sales`, `created`, `modified` or `menuOrder`. They read four new optional product traits: `getSalesCount`, `getCreatedAt`, `getModifiedAt` and `getMenuOrder`. The WooCommerce connector has all four; with traits that lack one, the products keep the order they came in. `PRODUCT_SORT_FIELDS` still lists the six default columns only.
- efc0875: New `useWedgeRule` hook for an app with its own barcode key listener. Call it with the settings that listener uses, such as `useWedgeRule({ minChars: 4 })`, and the cart's keypads know its short scans: a scan of `4711` into an open quantity keypad closes it instead of setting the quantity to 4711. The hook listens to no keys itself.
- a7fdd40: The refund sums (`refundableLines`, `priceRefund`, `refundTaxOf`) and the WooCommerce refund body (`wooRefundToStore`) can take a part quantity, such as 0.5 of a line of 2.5, when the app asks for it with `partQuantities: true`. Nothing changes for an app that does not. Do not pass it for WooCommerce yet: until the till limits each line by money (#3422), one line can be refunded for more than it cost.

### Patch Changes

- 107a0c4: Reopening a refused order keeps every line apart. Before, two equal lines of an order without coupons came back as one: the tax rounded per line could change by a cent or more against the money already taken, and a line discount or an edited SKU of one line reached the units of the other.
- cd633ad: With the store's `preventOverselling` on and `stockFor` given, `useSale().restore()` (Undo of a removed line) checks the stock as `setQuantity` does: a line the stock no longer covers is refused with the stock message, and a line that goes on backorder warns.
- Updated dependencies [48ab20a]
- Updated dependencies [7f2de85]
- Updated dependencies [359477d]
- Updated dependencies [8fd276d]
- Updated dependencies [a7fdd40]
- Updated dependencies [20844ad]
  - @tallyui/core@6.60.0

## 6.59.0

### Minor Changes

- e52cea7: A closing report can wait for its sales. Give `closureWaitsForSales: { orders, backendNotFound }` to `createRegisterOutbox` or `useRegisterOutbox` when the store works out the closing report from the orders it holds, as WCPOS does: a report that arrives before its sales is short there. The report then waits until the session's pending sales are answered, for 30 minutes at most. Time without a connection or while the store asks for a sign-in is counted apart, for 24 hours at most; from a day after the close, 30 minutes with the app open in one go are enough, also after a restart. The register's next opening stays behind the report, and the cashier can go on selling. Pass the same `createBackendNotFound()` tracker to the order outbox and the register outbox. `OutboxState.closureWaitsForSales` counts the sales waited for, and `SyncStatus` shows it. Without the option the closing report goes as before.

  `BackendNotFound` has three new methods, `networkFailedAt()`, `signInNeeded()` and `recordReach()`; a tracker you wrote yourself needs all three. `requeue()` on the register outbox now returns its count when reading the state fails after the till updates were put back.

- 1ab613f: The WooCommerce connector reads a customer's tax ids, so the sale and the till's receipt show them. The store still puts the customer's own tax ids on the order, with their label and verification, unless the cashier changes them on the sale; ids removed on a sale now stay off the order. A store that copies them says so with the new capability `customerTaxIdsCopied`. **This stores orders at schema version 36: after going back to an older version of the app, orders stored by this one are not shown until you upgrade again.** The orders list now also says it when a sale with a part quantity and a coupon known only by its code went without its tax ids, custom fields, edited SKUs or virtual and downloadable marks; orders from before this version can show that notice too, and it is true for them. An app that shows its own notice for `extrasNotSent` should also show the new `taxIdsRemoval`. An app that parks carts itself must keep the customer's `taxIds` and `taxIdSource`, or ids the cashier removed come back on the order. `setCustomer` needs the customer's `taxIds` as read; without them the sale shows none and the cashier cannot remove them.
- c889876: Changing the customer of a stored order can take the customer's addresses with it. Give the customer your picker hands to `onSelect` its `billingAddress` and `shippingAddress`, and `useOrderEdit` sends them in the same change, when the connector lists the address and the order lets it be written. Without them the order keeps the previous customer's address, as before. An empty address clears the order's. With another address the store may work out other taxes, so the order's total can change; WCPOS 2.0.6 and later refuses the change when taxes are on, the order has a refund and its tax location would move; before 2.0.6 such an order may be recalculated. The order keeps the previous customer's tax ids.
- 37d55e1: `useProductEdit` takes an optional `onSettled(target, outcome)`. It is called once for each product change that was sent and ended as saved, already there, changed in the store or unconfirmed, so an app can pull the product again and show the store's new value. Without it nothing changes.
- 9f3ed2f: A till that picks a register now continues the store's closure numbers and running totals instead of starting at 1. Registers from `listRegisters` can carry `counters`, and the WooCommerce connector fills them in. Pass the whole register to `bindRegister`: with only the id and name, nothing changes. For a register that is already picked, call the newly exported `adoptStoreCounters` at start-up and on reconnect. On WooCommerce, the till also takes the store's counters when a closing report comes back with another number or is refused for its number, so the next report has the right number. The first closing report after the update can therefore jump to a higher number, with higher running totals. A closing report without breakdowns no longer stops the renumbering of the others.
- d2c2822: A connector can say that its store cannot let another till take over an open register: `registerTakeOver: false` in its capabilities. The WooCommerce connector says so, because WCPOS refuses such an opening again. `useRegisterSession` then gives `conflict.canTakeOver` as false, `actions.takeOver()` refuses without writing anything, and the message for a register that is open elsewhere only offers another register. Hide your Take over button when `conflict.canTakeOver` is false. `RegisterSessionConflictError` takes an optional `canTakeOver` argument, true when left out.
- 3dd578a: On a WooCommerce site with WCPOS Pro stores, each register and closing report is now read against its own store, not the first one. Money in another currency is left out and never converted: the register or report says why in `currencyMismatch`, the closures screens show the reason and how many reports their sums leave out, and such a report cannot be recounted. A register whose store has another currency cannot be picked, and a till already bound to one is stopped at its next opening. When the currency cannot be told, the till opens and sells but does not use the store's totals. At a site with Pro stores the running totals no longer come with `listRegisters`. The new optional connector method `registerTotals` reads them and gives them only when all of the register's reports are in the till's currency. Pass the bound register's row to `useRegisterSession` as `storeRegister` and `registerTotals` as `readStoreTotals`, each row's `currencyMismatch` to `RegisterPicker`, and `onChooseRegister` to `OpenRegisterCard`. The two running totals in `RegisterInfo.counters` are now optional. A closing report whose running totals add up another currency too comes without them, and `StoreClosure.runningTotalsMismatch` says why: `other`, `unknown`, `missing_report` when a report number is not in the store's list, or `too_many` for a register with more than 1,000 reports. A site without Pro stores works as before, but for one more read before a recount is sent.
- 8fe2d51: A barcode scanned with a keyboard scanner while a price, quantity or stock keypad, or the quantity keypad of a refund row, is open closes the keypad and writes nothing. Before, its digits could become the price, the quantity or the stock count. What counts as a scan follows the running `useBarcodeScanner`'s threshold and shortest barcode, or 24 ms and 8 characters without one, so a shop with shorter codes sets the shortest barcode length. New in `@tallyui/pos`: `wedgeRule`, which reads that rule. No host change is needed. Limits: this was tested with simulated key presses, not with a real scanner, and the keypad of a refund row was tested only in jsdom, not in a browser.
- 35acd87: A barcode scan is told from typing by when its keys were made, not by when the page got to them. On a slow device a keyboard scanner's keys were handled late, so `useBarcodeScanner` could report a code without its first digits, and an open keypad could take the scan as typing. New in `@tallyui/pos`: `wedgeKeyTime`, which gives a key event's time for `createWedgeDetector`'s `handleKey`. No host change is needed.
- 11bda02: The orders list can say that the sales of a session another till took over are on no closing report. `takenOverSessions` gives one entry per such session with its count and total, `OrdersList` shows it under Needs attention with the new `takenOver` and `registerName` props, and `onTakenOverHandled` with `markTakenOverHandled` marks it as handled. An app that does not pass them shows nothing new.

### Patch Changes

- 4aecf95: Two cashiers with a database each on one device can now close the same store register without getting each other's report. A close, an opening or cash work in one database no longer holds back, or answers for, the other's. Within one database a second close still joins the first.
- e99e860: A closing report that waits for its sales keeps being checked each minute after a failed read of the till's own updates, also while the store asks for a sign-in; before, it could stop counting until the next flush. On a till that slept, was stopped or was switched off for 30 minutes or more, the short wait of an old report starts again, so the report does not leave the moment the till wakes, before its sales.
- d6ab0aa: When a read of payment outcomes fails and the only open card payments are on sales over 7 days old, the till asks again 15 minutes later instead of waiting for a restart or a reconnect.
- f73adf8: The Edit tab of a stored order tells the cashier the truth when the store does not answer. A failed WooCommerce `/site` read now fails the order edit read, where it used to show every field as read-only with "Needs WooCommerce POS 2.0.4 or later". After a save the store refused because the order is gone, `useOrderEdit` gives `not_found` instead of leaving a form open that can never be saved. When a save fails and the read after it fails too, the form stays open with what the cashier typed. No host change is needed.
- Updated dependencies [1ab613f]
- Updated dependencies [9f3ed2f]
- Updated dependencies [d2c2822]
- Updated dependencies [3dd578a]
- Updated dependencies [6edbc7c]
- Updated dependencies [ad3b1d4]
  - @tallyui/core@6.59.0

## 6.58.0

### Minor Changes

- 37c28ab: `createBrowserReceiptDrawer` lets web tills supply `drawReceipt` to `createEscPosTransport` so receipts can use the browser's fonts when printed as images.
- cc5ae99: The till can now learn what became of a card payment the store had not confirmed (#1810). It asks a store that advertises `payment.outcomes`, when `useOrderOutbox` is given `paymentOutcomes`; call `askPaymentOutcomes()` when the till comes back online. A payment that is decided after its session closed is listed on the register's next Z, under "Card payments decided after their session closed", with its own totals. The closed Z does not change, and the new Z's own sales, takings and tax do not include it. The orders list and the closure sheet show the latest answer, and a card payment to check that came from an earlier session now names that session.

  Register contract 8 sends the store which sales and card payments a closure left out (`leftOut`) and which earlier ones were decided since (`latePayments`). Orders move to schema version 35. That step is one-way: an older version of the app does not see orders stored by this one.

  A Z template of your own has to print `late_card_payments` to show the list on paper.

- 25f3090: A refund made in a register session that another till took over, or that was abandoned, is no longer lost: the next opening of that register on this till asks whether it was paid out, and that session's Z lists it. Type change for apps: `closureNumber` and `closedAt` of an `UnlistedRefund` are now optional, because such a session has no closure on this till. An app with its own opening screen must not print them unchecked. For the same reason `closure_number` can be missing in a row of the Z's `noted_late_refunds`: check your print templates. Also fixed: a refund that was answered while another register was open on the same till is on that register's Z, and the opening no longer asks about it, where "Not yet" counted it a second time.
- 439b27f: The new Print receipts as an image switch lets shops turn on image printing for individual printers. Pass the `receiptAsImage` prop to `PrinterForm` when the transport has `drawReceipt`. The `printer_profiles` collection moves to schema version 1 and keeps existing profiles unchanged. Open it with `addPrinterProfileCollection(db)`, which now refuses a `multiInstance` database, so create the database with `multiInstance: false`. An app that adds only `{ schema: printerProfileSchema }` now fails with RxDB error `DM4` on a till that already has printers saved, while a new till opens normally. After the upgrade, an older version of the app no longer sees the saved printers. Image printing is not yet proven on a real printer.
- 37c28ab: `createEscPosTransport` can print a receipt as one picture when the app gives it a `drawReceipt` function and the profile says `receiptAsImage`; `encodeReceiptImage` turns drawn pixels into printer bytes.
- 68ef256: A dated refund row with a negative amount and no kind is no longer counted, so apps that pass these rows directly must use their connector's mapper or send positive amounts. A row with `kind: 'correction'` and a zero or negative amount takes back a failed refund on the day the store records the correction. The correction needs an id of its own, and a store must send it only to apps on this version or later, because an older one counts it as a second refund.
- 6d92ae1: The Refunds card can now say that a refund could not be read instead of "None in this period". Pass the hook's `unreadable` to `salesFigures` as the new `unreadableRefunds`: the card, its panel and the printed summary then count the rows the connector could not read, and bad rows that could not be placed. Without it only bad rows of the report itself with a readable date are named. `useStoreRefundsInRange` now leaves a row of the report whose amount cannot be counted in `refunds` (when its date can be read), so take sums from `salesFigures`, not from that list. `useStoreRefundsInRange` and `useStoreOrdersInRange` also count unreadable rows on a last page that brings no new row, which they dropped before; next to repeated rows, only the number above what the pages before it reported. `SalesSummaryLabels` has a new field `refundsNotCounted`: add it where an app builds the whole object, and translate it, since the printed row is in English otherwise.
- d240f52: A parked sale whose store settings changed names only a way out that is there. Once its payment is cancelled or found taken, the cart and the payment screen say to park the sale, and no longer to check or cancel the payment. A refused sale that can be discarded without a manager is no longer said to need one.

  New in `@tallyui/pos`: `SALE_SETTLE_ONLY_PARK`, `settleOnlySentence(order)` and `PARKED_SALE_SETTINGS_CHANGED_DISCARD`. An app that compares a refusal with `SALE_SETTLE_ONLY` or `PARKED_SALE_SETTINGS_CHANGED` should also expect the new sentences.

### Patch Changes

- c5da8fa: After the store refuses a closure for its number, other closing reports on the till that name a renumbered closure now show its new number, and the note about refunds paid out before the session opened says the cash can show as a shortage.
- cc3340c: A thermal receipt printed through the browser's print dialog fits the paper, so its amounts are no longer cut off at the right. A control character in a product or customer name, such as a pasted vertical tab, no longer stops a thermal receipt from printing.
- Updated dependencies [cc5ae99]
- Updated dependencies [68ef256]
- Updated dependencies [27b0e88]
  - @tallyui/core@6.58.0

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

- 2978d11: One rule for what a sale counts as in an app's own reports: `saleFigures(order)`.

  - It returns `counts` (the sale is in the number of sales, items, discounts and tax), `taken` (the payments that count as taken), `toCheckMinor` (card money the store has not confirmed) and `failedMinor` (card money it says was not captured).
  - The Z report and the open drawer's sales count now ask the same function. No figure changes.
  - An app's "Sales today" or report can call it instead of keeping a copy of the rule. A sale paid with cash and a failed card is not counted as a sale, and its cash is still taken.

### Patch Changes

- a70780d: A payment entered on a leftover copy of a finished sale is no longer taken for the order's own payment because it has the same method and amount.

  - This is about a payment set with the "Card terminal" button, `startTender` or `setTender` on a copy of a sale that another order already finished. The till cleared the copy and said that the order holds the payment. If the customer had been charged for it, nothing at the till showed that they had paid twice.
  - Now the copy stays open and the till says to give the payment back, unless the order's payment was made from this one. Voiding it and completing again clears the copy.
  - This holds after an app restart too. Only a payment saved by 6.56.0 or older is still compared by method and amount.

- Updated dependencies [2574a6b]
- Updated dependencies [eec024a]
  - @tallyui/core@6.57.0

## 6.56.0

### Minor Changes

- 10a1d83: Cancel now works from the moment a card payment is sent. Until now, a Cancel pressed while the till was still saving the sale or checking its stored orders was lost: the reader was asked anyway, and the customer could pay after the cashier had cancelled. The reader is now not asked, and the payment is voided, or marked failed when the till can't void it.

  An order that finished the same sale and arrives during that check now also stops the reader when the check itself fails or takes too long.

  `TenderPane` does this by itself. Apps that call `collectTerminalLeg` with their own Cancel button should pass the new optional `cancelRequested`, a function that answers `true` once Cancel was pressed, and keep calling the driver's `cancel` as well.

- 684a231: The card reader is no longer asked for a payment on a reopened sale that was already finished as another order. Until now the pane said "take no payment here" and still sent the payment to the reader, so the customer could be charged twice.

  `useSale`'s `collectTerminalLeg` now answers `refused` with the `finishedElsewhere` sentence as the error, and records no payment. When the other order arrives after the press but before the reader is asked, the payment is marked failed with the new reason `finished_elsewhere`, and `TerminalLegView` says why. A payment voided in that moment is not sent to the reader either.

  The reader is still asked when the till can't read its stored orders within 1.5 seconds, and an order that arrives while the reader collects does not stop it. Cash and a card payment recorded by hand are still taken with the warning, as before. Hosts that call `collectTerminalLeg` from `@tallyui/pos` with their own sale object can pass the new optional `collectRefusal`.

- 98f33c3: A parked sale with a payment still in progress can be opened again after the store's settings changed. Before, it could be neither resumed nor discarded when its total or tax would come out differently. It now opens at the figures it was parked with, only to check, cancel or void its payments and park it. Everything else on it is refused with the new `SALE_SETTLE_ONLY`, and `useSale` returns `settleOnly`. A sale that holds only taken money is still not opened; that message now also says a manager can discard it. When the parked figures of a sale with a payment in progress cannot be rebuilt, `resume` answers the new `PARKED_PENDING_SETTINGS_CHANGED`, and `OrderManager.resumeOrder` rejects with it too.
- 7a3af8b: `switchSale` parks a partly paid sale with its payments, from the cart and from the tender stage, instead of refusing it. Opened again, the sale is in the cart, still paid, and Pay asks for the rest. It still refuses while a card reader collects, with a payment in motion or an unresolved partial charge, and in the tender stage with nothing taken or nothing left to pay. A copy that another order finished is parked when that order holds its payments. Apps should show the refusal `switchSale` resolves to.

### Patch Changes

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
  - @tallyui/core@6.56.0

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
  - @tallyui/core@6.55.0

## 6.54.0

### Minor Changes

- 61adeaa: A parked sale that holds a payment taken at the till now opens with the total and tax it was parked with, or not at all. Before this, a change of the store's settings after the sale was parked could open it at another total: a customer who had paid 23.80 for a sale with a fee could be shown a sale of 21.90, or owe money again.

  - `useSale().resume` answers `PARKED_SALE_SETTINGS_CHANGED` when the sale holds a till payment, captured or in motion, and its total or tax would not be the parked one. This matters when prices with or without tax, tax rounding or the tax exemption changed after the sale was parked. The sale stays parked and unchanged. Before, only a sale with a coupon whose figures did not add up was refused.
  - A sale with a carried coupon (a refused order that was reopened) is refused at `resume` too. Before, it opened and was refused at the payment.
  - A sale whose card payment is still in motion now keeps its parked prices and tax rates, as a paid sale does.
  - `OrderManager.resumeOrder` rejects with the same text, and it now keeps the coupons of a sale that holds a payment.
  - `PARKED_SALE_SETTINGS_CHANGED` has a new text: "The figures of this parked sale are not the same under the store's settings today, so it was not opened. It is still parked. It can be resumed once the settings are as they were when it was parked."
  - A reopened store order whose payments were all taken by the store still opens at the figures of today, and is then finished with a refund due or the rest to pay. When its total moved, `useSale().error` now says so, for example "The total of this sale was €23.80 when it was parked. It is now €21.90." The new export `parkedTotalChanged(from, to)` builds that sentence, and components have the key `pos_sale.parked_total_changed` for it.

  A parked sale without a payment resumes as before, at the figures of today.

- 22d6ea1: Pass the till's refund records as `refunds` to `OrdersList` and the receipt reprint builders to show amounts still owed and amounts the payment provider has yet to confirm. Pass `paymentMethods` to name each owed method on the receipt. For `OrderDetail`, format the result of `refundPartsOf(refunds, orderId)` and pass the rows as `refundParts`. These rows are for information only. Hosts that omit the new options see no change.

  `OrdersList` shows these amounts on history rows without expanding. Pass `refunds` to `useStoreOrderColumns`, `useStoreOrderListRow` and `SalesCardPanel` to show them on the store orders list and below the Refunds table. The panel counts each order with a refund row in the period once, with everything still owed on it, whatever the refund's date. Its printed report and CSV leave these lines out. Report figures stay the same.

- ac0a533: A refused sale that is open in the cart can no longer be reopened a second time. Before, when an app did not tell `OrdersList` which sale was in the cart, or called `reopenRefusedOrder` itself, the till wrote a second copy of a sale that was still open. Both copies could be finished, which made two orders for one paid sale.

  Now `reopenRefusedOrder` refuses a sale that a mounted `useSale` holds, with the new reason `open_in_cart`, and `OrdersList` says "This sale is already open in the cart. Finish it there." Nothing is written. Once the sale has left the cart, `reopenRefusedOrder` works as before. The Reopen button stays beside the sentence, so it can be pressed again then.

  This is a backstop, not a replacement for `heldSaleIds`: a sale screen hidden with React's `Activity` is not counted while it is hidden.

  If your app has its own complete map over `ReopenRefusal`, add a text for `open_in_cart`.

- 06c2827: A refused sale that was reopened twice can no longer be finished twice. A till could hold two copies of one reopened sale, for example when its sale screen was hidden while the sale was reopened from another screen. Finishing both made two orders for one payment.

  With `orders`, `useSale` now looks for an order that already finished the sale. `complete()` then makes no second order: it clears the copy and says "This sale was already finished as another order, which holds its payment. This copy was cleared." `resume` does the same for a parked copy. If a payment was also taken on the copy, `complete()` changes nothing and says to give that payment back first; `resume` opens the sale and says the same. When the till cannot give it back, as with a payment the card reader already took, it says to park the sale and ask a manager.

  A payment taken on such a copy is no longer lost. After a restart, the till keeps a copy whose payment the finished order does not hold, and the register's expected amounts and the Z count that payment. Before, the copy was removed and its payment was in no figure. A payment pre-filled with `setTender` has no time until its order is made: it does not keep a copy after a restart, and no figure counts it.

  `cancelReopenedHold` and `releaseReopenedHold` also look for that order first. If there is one, nothing is sent to the card reader.

  Pass `orders` to `useSale`: without it the check cannot run. The messages are exported as `SALE_FINISHED_ELSEWHERE`, `SALE_FINISHED_ELSEWHERE_PAID` and `SALE_FINISHED_ELSEWHERE_READER`, with catalogue keys `pos_sale.finished_elsewhere`, `pos_sale.finished_elsewhere_paid` and `pos_sale.finished_elsewhere_reader`.

### Patch Changes

- badc474: A part-paid or paid sale that the store refused, reopened with its coupon amounts carried, can now be parked, resumed and finished when a product or a custom item has a named tax class, as long as the store's tax settings are still the ones it was parked under. Before, the till said the sale had changed and refused the rest of the payment.

  A custom item with a tax class now keeps that class when its sale is parked and resumed, so the store is sent the same class as the first time.

  When such a sale already holds money and its total or its tax would be different after a resume, for example because the store switched to prices with tax, it is not opened and stays parked. It can be resumed once the settings are as they were when it was parked.

- 52aef3c: A parked sale that opened with a payment keeps its parked tax rates only while that payment stands. When the payment was then voided or declined, the total could move to the store's rates of today without a word. Now `useSale().error` names both totals, for example "The total of this sale was €23.80 when it was parked. It is now €23.90."

  It is said for every way such a payment ends, once the last one has ended, and only when the total moved. A message of the action itself comes first. With a coupon that cannot be priced again yet, the total on screen is named first, and the final one when the coupon is priced. The sentence goes when the sale has another total, a product is added from the catalogue or a payment is started. No total changes.

- Known limits of this version, each with its fix planned:

  - The refund confirm step can change its amount while it is open: when another refund takes the shipping, 13.00 becomes 8.00 with no message. Check the amount before you confirm (#3214).
  - Cash taken while the store is still pricing a kept coupon is taken at the total before the coupon. For example, 23.90 is taken, the total then becomes 22.71, and the till shows 1.19 change. The sale can't be completed until the price is in (#3222).
  - A refused sale can be reopened twice and finished once. If a card payment is running on the other copy, that copy says "Finish or void the payment in progress": void that payment, do not finish it. Finishing charges the customer twice, until a person refunds it at the payment provider (#3221).

  For hosts:

  - `RefundForm` and the keypads need a `PortalHost` from `@tallyui/primitives`. No host should wire order pay or WooCommerce refunds yet (#3148, #3172).

- 06dd6fc: A sale or register command requeued while the outbox is sending now goes out without another flush. Stopping and starting an outbox while it is sending no longer leaves a command waiting. A flush made while another one is starting joins it, so nothing is sent twice.
- 073d8b6: Resuming a parked sale that holds a coupon and a payment no longer throws when its figures do not add up under the store's settings of today, for example after the store switched between prices with and without tax. `resume` now answers with the new refusal `PARKED_SALE_SETTINGS_CHANGED`: the sale stays parked and unchanged, and the text says that it can be resumed once the settings are as they were. `ParkedSales` shows the refusals of Park and Resume that have a catalogue text in the app's language; the others stay in English.
- b44df76: In percent entry, the first digit after a 10, 20, 25 or 50 % chip now starts a new number, so 25 % then 1, 5 is 15 %. Before, the digit was added to the chip's number: most were ignored, and 0 after 10 % gave 100 %. An app that dispatches `set-entry` itself in percent entry gets the same rule: every accepted `set-entry` is read as a chip, so the next digit `key` starts a new number instead of adding to it.
- 847f2ab: In percent entry, a digit that would take the percent past 100 is now ignored, so typing 1, 2, 5 leaves 12 % instead of offering the whole rest. A percent over 100 that a host sets another way is refused, and is never read as the whole amount.
- 551f335: When you edit two fields on the same product in quick succession, the till now sends the second change after the first save finishes, even if your sign-in renews during the save, and drops it if your editing session changes. If the first save is unconfirmed, or the screen is hidden, the till stops without sending the second change. If the store refuses both changes, each field shows its own notice.

  In the product table, a value typed before the product's current values have loaded is no longer sent half-typed: going back to a field turns its waiting change into a draft again, and hiding the table drops it.

  An open product edit sheet reads again when the store, cashier or pricing changes.

- f8a68e9: The product edit sheet shows every notice: one for the barcode under its row, one for a field without a row at the top with Dismiss. Reading a product again clears the message of the read that failed before it.
- e48d1ba: Beside a waiting payment, the tender pane's quick chips now start from what is left to pay, so tapping Exact or Full balance no longer stores change nobody gave. A cash method that gives no change never stores change, and an amount set by the Full balance chip stays an amount to pay after a switch to cash.
- ab77b15: A barcode scanned after digits already typed no longer leaves part of itself behind as a price or a payment. On the tender pad, a digit that takes the amount past 999,999,999 minor units, or a percent past 100, now refuses the whole entry: it goes to 0, Take is disabled, and the pane shows "That number is too large. Clear it to type an amount." until the entry is cleared or set another way. The Enter that ends such a scan does nothing, so it does not press the payment method that has the focus. `TenderState` carries this as the optional `entryRefused`. On the cart line's price keypad, a price with more decimals than the currency has is refused with "Use at most 2 decimal places." instead of losing the extra digits. A shorter code that fits is still taken as a number.
- 58102ae: A cash amount the cashier did not type is now how much to pay, so it never shows or stores change: beside a waiting card payment it is what is left to pay, and a planned share that settles a rounded cash rest is the rounded amount due. An amount typed on the keypad or set with a quick-cash chip still counts as cash handed over and gives change as before.
  - @tallyui/core@6.54.0

## 6.53.0

### Minor Changes

- 08d80a3: Discounted cart lines now show the original total struck through above the amount due. Turn off On Sale under Total to hide it. You can now import `CartChargeLine` to show fees and shipping on a read-only bill.
- 5de43fa: `useRegisterSession` now returns `lastCountHeldCashMinor`, the cash still held from sales left out of the last closure. When no opening float is configured, `OpenRegisterCard` deducts that cash from the last count so it no longer shows or stores a false opening variance.

  `openSession` takes an optional `lastCountHeldCashMinor`: the amount the expected float was worked out with. If it no longer matches the till's records, `openSession` stores nothing and throws `RegisterHeldCashChangedError`, and the card asks for a recount. Callers that leave it out are not checked.

- 5b305b0: The order outbox flags a pushed sale as stuck after 15 minutes of waiting for payment settlement, excluding offline gaps. Its entry includes the latest reason and the store order number when known.
- be0b383: A cash payment on a receipt now prints the amount paid, then Tendered and Change under it, on the first print and on reprints; change prints once. This covers the `Receipt` component, the built-in thermal and HTML templates and plain ESC/POS receipts.

  `ReceiptData.payments[]` gains an optional `tender` (`paidMinor`, `tenderedMinor`, `changeMinor`), and the template data gains `tender` on each payment and `changeInLegs`. Existing fields keep their values, so a host's own template prints as before. New export: `changeLeftMinor`.

- 60b7462: Built-in receipts now show the regular unit price and line savings on sale items, plus Total saved when known and positive, on first prints and reprints.

  The new optional fields are `ReceiptLineItem.savings` (`regularUnitPriceMinor`, `savedMinor`), `ReceiptData.totals.totalSavedMinor`, `ReceiptTemplateLine.savings` (`regularPrice`, `saved`) and `ReceiptTemplateData.totalSaved`. A host's own template prints as before.

  A WCPOS-style receipt no longer fails when a line sold in a decimal quantity comes to a fraction of a cent.

- a24e9a8: Built-in thermal templates and plain ESC/POS receipts now print each item's SKU when present. Host templates can use `{{sku}}` inside `{{#lines}}`.
- ba71f65: The till can record a refund that went back only in part. Only the amount returned lowers the expected drawer balance. The rest appears as "Refunds owed" on the Z and in the live drawer view. No connector sends `owed` yet.

  With a transport that provides `readRefund`, a refund now stays pending when the returned and owed amounts in a send's answer add up to a different total than the till asked for.

- 2d0f44e: A connector must send `pageMethods` for every payment it refunds from the store's own payment page. For each refund key other than `cash` that the till cannot match exactly to a local page payment, it uses this field to put card refunds on the gateway's own Z line and cash refunds against drawer cash. Without the field, the till matches payments as before.

  The Z report also corrects the tax of a refund that is part page payment and part the store's own payment, whether or not the store sends the field: it counts only the tax on the part the till counts, where it counted the whole refund's tax.

- 8168f22: WCPOS-style receipt templates now get the cash applied to the sale in `amount` and the sum of applied payments in `paid_total`. Cash payments now include `tendered` and `change` on the first print too.
- 33c57d5: The X report and the hand-over slip can print the same line per payment method as the Z would if the session closed at that moment, including money paid on the store's payment page. `useRegisterSession` returns `paymentMethods` in minor units. Pass it to `createClosureContext` for an X report and to `handoverSlip`. A blind hand-over slip carries no payment lines. Leave `paymentMethods` out of an X report printed for a blind cashier. A page payment by card that is not yet booked to the open session is on the Z, which books it first, but not on these lines.

### Patch Changes

- 42fa05f: Reprinted receipts now show your store’s name for cash on delivery while the till still counts the payment as cash.
- 645caa1: Fix a freeze when printing receipts on ESC/POS printers set to one or two characters per line.
- bf60e1a: If the store repeatedly asks for sign-in while recording payments on an order it already has, the till now prompts the cashier to sign in again. The sale stays pending and the till keeps trying to record the payments. A refused `pay` outcome can carry `signIn: true` when the store refused the login and not the order.

  A 403 on such a payment never counts as proof that the login works, whatever its code, so it never takes the sign-in prompt down. `pay` outcomes carry `forbidden: true` for it.

- e8971fc: If the cashier's access token takes longer than 15 seconds to load, the till reports that it is offline and lets the cashier try opening the pay link again.
- 882fa6d: An outbox flush or restart now takes effect even while the previous send is finishing. A stopped outbox no longer raises the sign-in prompt. The prompt clears when the store records the last waiting sale.
- f2d1f8d: The Z report now adds together late refund amounts that share a payment method. Zero amounts refunded through the store's payment page no longer create empty lines on the Z report or in the live drawer.
- c62eb37: A percent share that settles a rounded cash rest is taken as the rounded amount due: the tender pane, the stored payment and the receipt no longer show cash handed over and change that never changed hands. `tenderRounding` accepts `share: true` for an entry that is a share of the rest.
- 7fe1502: `PrinterForm` now requires a `PortalHost` in the app for its Printer Language, Receipt Language, Paper Width and Drawer Connector selects. Paper Width offers 32, 42, 48 or 64 characters per line and a Custom option. A 64-column printer now matches 80 mm thermal templates.
- 2e0ce36: WCPOS-style receipts show the unit price on returns and exclude returned lines from sale savings. Savings now account for custom items, stored discounts and tax rounding.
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

- dd590f8: A till can close over the variance threshold while the store is unreachable, for an ordinary close and for one that leaves a held page sale out. When the close's own approval request fails because the store cannot be reached, the host's `approve` returns the approver with that error as `storeUnreachable`. `RegisterCount` passes it to `closeSession`, which then closes without the store's proof, but only when core's `neutralFailureClass` calls the error offline. The store refuses the closure later, and the existing reapproval (ADR-082 decision 7) asks again once the till is live. Nothing new is stored.
- eab0355: Record what the store's order-pay page took on its sale (WOO-ORDER-PAY). `applyOrderPayRecord` adds one payment per store payment, once per attempt, and never to an order that already holds a payment. The page's payments carry no session: they count in their order's, so the caller stamps the order with `stampSession` first, and a session that is not the open one is refused. With no session open, the sale waits for the next session at its register, whichever method paid it. The page's card and gateway payments stay out of expected cash; `takingsByMethod` counts them when the sale has a session. When the store's total differs from the sale's, nothing is recorded, and `orderPayBlocksCompletion` stays true until a store read clears the mark and the sale's total equals the store's.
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

### Patch Changes

- Updated dependencies [e6c1941]
  - @tallyui/core@6.52.0

## 6.51.0

### Minor Changes

- 97b7ee7: `createOrderPayPush` gains `checkTender`: it reads a pushed sale's store order just before the till takes money, and answers `clear` only when that order is still waiting for the same total. A store that cannot be read refuses the tender.
- ee552ea: Order pay: `createOrderPayPush` puts a sale on the store as a pending order, takes it back when the cashier returns to the cart, and cancels it after a void. `orderPayCartLocked` and `orderPayTenderRefusal` tell a till when to lock the cart and when to refuse a tender. The outbox refuses an unpaid push form. The WooCommerce settle cancel now also cancels an unpaid order in status `failed`, such as one whose card was declined on the payment page. No till uses the module yet.
- 6046c15: Settle a sale the till already pushed onto its own store order. `createPushedSettler` gives the order outbox an `orderPay` route: a pushed sale is never sent as a new order, and its payments go onto the order the store already holds. While the till cannot read its order-pay links, the outbox holds every send and shows a sync problem. `createOrderPayPush` now requires that route as `outboxRoute`, and refuses to push until an outbox carries it. `createOrderPayStore` takes a function that opens the collection, and opens it again after a failure. A settle answered `changed` may carry `paid: true` when the store order was paid with other money.
- 0ac2d0a: A refused product edit now says why. `ProductEditResult`'s `refused` result takes an optional `reason`, and `ProductEditNotice` carries the result's `message` and `reason`. The products screen shows "The sale price must be lower than the regular price. Nothing was saved." when the reason is `sale_not_below_regular`, which the WooCommerce connector now sends, and shows the connector's own message for any other `invalid` refusal. A refusal with no message reads as before. Medusa and Vendure no longer pass on the server's HTTP 400 text, so those refusals show the generic sentence, Vendure limits its plugin's refusal message to 200 characters, and the screen treats a blank message as missing.
- eac5393: On the receipt, a Cart with `checkoutTitle` and `tenderLedger` stays stilled as at checkout, as WCPOS v2's StilledCart: the checkout title, read-only lines and totals, and the paid ledger (Total, Paid, Paid in full) in place of the foot, with no Cancel payment or other leg action and no Order details. `OpenSale` gains an optional `atReceipt` flag; OpenSaleTabs and OpenSalesList read it as v2's "Paid · receipt", on a success chip when the tab is not current. A host that passes none of these props sees no change.
- 303ea6d: A refund whose answer never arrived can be read from the store before it is sent again. `submitOrderRefund` takes an `OrderRefundTransport`, a `CommandTransport` with an optional `readRefund`. When a connector gives it, a pending refund is sent again only after the store says it has no such refund, and another refund of the same order is refused with `RefundAnswerPendingError` until the first one is settled. A pending refund that reads `absent` is sent again only when every other pending refund of the order also reads `absent`. A refund that the read finds with another total than the till asked for stays pending. A transport without `readRefund` works as before. Core gains the `OrderRefundReading` type for the read's answer.
- 57d26af: The order-pay leg now takes `sessionsOn` (useRegisterSession's `enabled`) in place of a caller-built drawer set: it gates the page and tags the drawer from the store reading's `drawerMethodIds`, needs an open register only when sessions are on and that set is non-empty, and tags no drawer on a host without sessions. A store read that hangs 15 s counts as offline, and a not-paid attempt the store later shows paid or in motion settles under that attempt.
- 297beda: New `orderPayLocksTill(entry)`: the till takes no tender while the sale's order-pay attempt is open, checking, paid or not paid. The order-pay leg gains `releaseTill(saleId)`, which reads the store for a not-paid attempt and frees the till (journal state `released`) only when the read shows the order still unpaid; offline, unreadable or a failed write keeps the lock.
- 4f90364: WOO-ORDER-PAY 3d1: the order-pay journal moves into its own local collection, `order_pay_journal` (`addOrderPayJournalCollection`, `createOrderPayStore`). The collection also holds a pushed sale's link: its record uuid and store order. There is a read-only link reader for the outbox and till, including `links.all()`, and a writer that only the order-pay leg uses. The writer refuses, with `OrderPayLinkConflictError`, to create a link in any state but `pushing` or to replace a link that holds another record uuid. Every store over one collection shares one per-sale call order. `finalizeOrder` takes a pushed sale's `recordId` and builds the zero-payment push form with `forPush`. Nothing pushes yet, and a sale that is never pushed is unchanged. `pos_orders` is not touched.
- 9392354: Adds the order-pay leg (WOO-ORDER-PAY 2 of 4): a gate, the store read after the page, and a state machine with its poll and journal for paying a whole sale on the store's order-pay page. Nothing uses it yet.
  `reconcile` takes the sale id and its till payments, reads the attempt from the journal, never reads the store over a till payment, and does nothing while an attempt runs, a journal write is pending, or the stored attempt is not the leg's own. After `dispose()` a leg starts no further work (no store read, no state change, no new journal write, no page shown) and closes a page it has open; a settle write it already started still lands. The journal applies one sale's calls in order, and a read sees every write called before it.

### Patch Changes

- 774aa84: Barcode is a product edit field. `ProductEditSnapshot` gains an optional `barcode: { value: string | null }` (the platform's own barcode field, never a fallback to EAN or UPC) and `ProductEditChange` gains `{ field: 'barcode', from, to }`; core refuses an empty or untrimmed value, and `null` clears the barcode.

  Medusa reads and writes a variant's raw `barcode` (`POST /admin/products/:id/variants/:variant_id`). A 400, such as the store's duplicate barcode refusal, comes back as refused with the store's message; a 403 is forbidden. The snapshot offers the barcode whenever the variant response carries the field, even when no price binds.

  The Products screen columns take an opt-in `barcode` option that adds a Barcode column after the name. A single-variant row edits its barcode inline: it saves on blur or Enter, trims the value, saves an emptied box as no barcode, and on a refusal puts the old barcode back and shows the store's message. A row with more than one variant, or a host that passes `readOnly`, shows the barcode as plain text.

  `useProductEdit` reads a barcode change's current value like a SKU's, and Vendure never offers a barcode edit.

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

### Minor Changes

- 58b0272: As in v2, a cart with no payment now survives a reload when you pass `drafts`, `orders` and a session. A cart left when its session closes comes back as an Unfinished parked sale. Set `autosave: false` to turn this off.

### Patch Changes

- 4a69d90: As in v2, a sale’s `createdAt` now records when the first line, fee or shipping charge went into an empty, unpaid cart instead of when the till first showed the blank cart.
- 5bc6c8d: Tests: pin that a fee or shipping charge added to an empty cart keeps the sale's start time when the first line follows 20 minutes later (CART-RESTART-FEE-FIRST-PIN).
  - @tallyui/core@6.50.0

## 6.49.1

### Patch Changes

- @tallyui/core@6.49.1

## 6.49.0

### Minor Changes

- 8f14ddc: `OpenSale` and `ParkedOrderSummary` carry `openedAt` (the order's `createdAt`, so an open sale ages from when it was opened, as WCPOS v2's open-orders list does, not from its last park) and `lines` (each line item's name and quantity, `[]` for a sale of fees or shipping only). Both are absent only on a parked draft whose data cannot be read. `OpenSaleTabs` renders as before.

### Patch Changes

- Updated dependencies [60a91f7]
  - @tallyui/core@6.49.0

## 6.48.0

### Patch Changes

- 50ce50b: The catalogue's automatic column count is back to its steps from before the 12 px gutter (4 columns from a 680 px pane, 5 from 848 px, 6 from 1016 px), so the wider padding no longer costs a column.
  - @tallyui/core@6.48.0

## 6.47.0

### Minor Changes

- 5202412: RefundForm and RefundModal can take the store's refund quote (#2736). `onSelectionChange` reports the cashier's selection with a `selectionKey` from the new `refundSelectionKey` in `@tallyui/pos`. The caller prices it through the store and passes the result back as `quote`. A matching ready quote supplies the shown and submitted total, the line figures and the tax by rate. A loading, stale, refused or failed quote shows the local figure marked Estimate, and Confirm stays off. A failed quote offers Retry through `onRetry`. A ready quote whose lines are all stock-only confirms at 0. Without these props both components behave as before. `@tallyui/pos` gains the `RefundSelection`, `RefundQuote` and `RefundQuoteLine` types and `refundSelectionKey`.

### Patch Changes

- 94b0ae5: The catalogue's search row, filter pills, breadcrumb, product grid and category grid share one 12 px gutter, as v2 does, and the auto column count allows for the grid's wider padding. The search field text, filter pill labels and pill picker rows are 14 px (`text-base`), as v2's.
- Updated dependencies [8129bd0]
  - @tallyui/core@6.47.0

## 6.46.0

### Patch Changes

- Updated dependencies [7ab7451]
  - @tallyui/core@6.46.0

## 6.45.1

### Patch Changes

- 82df773: The receipt names the sale's billing person, as WCPOS v2 does: the billing first and last name, else the shipping name, else the customer's name, else their email. This covers the first print, both reprints and the WCPOS receipt data, so a guest with a billing name is named on the receipt and a customer's sale prints the billing person.
- d6b322c: Tests: pin refundTaxOf's capped-tax reapportion to Sainte-Laguë with a three-row case where largest remainders splits differently (RT23).
- Updated dependencies [ece5864]
  - @tallyui/core@6.45.1

## 6.45.0

### Minor Changes

- 0d92bbd: The closure freezes items sold and discounts (TallyUI#2458), and the side closure sheet shows them.
- d75ce93: useSale returns the live drafts its mount scan moved to Unfinished (`demoted`, each with a reason) and `dismissDemoted()`; Cart shows a one-line notice with Open Parked (`onOpenParked`) and Dismiss.
- 232bf1f: RefundForm takes an optional `unroundedBasis` and passes it to `priceRefund` and `refundTaxOf`, whose new optional `unrounded` argument keeps its per-rate rows on the capped line figures. `priceRefund` refuses a basis line whose unrounded gross is more than one minor unit per unit away from the line's paid figure (a wrong currency or a 100x figure), and the form shows a message instead of refunding. Without the basis nothing changes (#2668).
  In own-payment-only mode, RefundForm refuses `unroundedBasis` together with a non-zero `remainderShareMinor` on the refund that empties the order.
- b8f34ce: `priceRefund` takes an optional fourth argument, `UnroundedRefundBasis`: each line's unrounded gross as the store holds it, the currency, and optionally what earlier refunds already took. With it, the cumulative amount refunded on the order's lines stays at or under the floor of the unrounded value of the units returned so far, and the refund that returns the last unit takes exactly what is left of what was paid. Without it, results are unchanged (TallyUI#2495).
- aff09c2: Register: a host can now drop register commands that the store refused and will not take, so they stop holding back the ones behind them (#2510). The host records the drop at the store first, then calls `dropRegisterCommands` with the store's record ids. Each dropped row stays rejected with the new final code `REGISTER_COMMAND_DROPPED` and keeps its earlier error as evidence. The outbox never resends it, stops blocking on it, and wakes to send what it held back. Commands that are pending, applied, already final, or the open of a session in conflict are refused, each with its reason. `previewRegisterDrop` is read-only: it lists what a drop would affect (an unknown session, expected cash, session state, closure order) and the unsent commands behind each, for the host to show before asking for approval.

### Patch Changes

- 248ba3b: A guest sale with a billing name is now named by it, as WCPOS v2 does. Its open-sale tab reads the billing first and last name instead of `Guest · …`, and so does its row in ParkedSales. CheckoutTitle names it by the billing name, then the shipping name, then the billing email, then Guest. `openSales` and `parkedOrderSummaries$` carry the new optional `billingName`, read from the sale's addresses. A sale with a customer still shows the customer's name.
- 03fe48c: The Sales summary report table is now available through the POS helper `salesSummaryTable`.
- 140ece3: `formatStockSyncTime` (the catalogue's stock "as of" time and the parked-sales time) now formats a date and time from another day together with one `Intl.DateTimeFormat`, so the locale supplies its own joiner (Japanese `9月23日 16:05`) instead of a fixed `", "`. English and French output is unchanged. `createEscPosTransport`'s `format` option now also takes `locale`, which sets the default receipt date's language, as it already does for `encodeEscPos`.
- c5be366: Choose another register is no longer undone by Take over (#2494). If the till stopped part-way through an abandon, Take over now finishes the abandon and refuses with `RegisterSessionRequiredError`, so the commands the abandon rejected can't be stranded behind a session the store reopened. The start-up adoption pass also leaves a take-over that is still waiting for the store, or that the store applied, as it is.
- e399660: CheckoutTitle (and so Cart's checkout title), the ParkedSales row time and the Catalogue variant chooser's "stock as of" time now follow the I18nProvider language instead of the device locale; an explicit CheckoutTitle `locale` still wins. `receiptTemplateData` (and `renderReceiptHtml`, `encodeEscPos`) take a `locale` option (`en_US` or `en-US`) for the default receipt date; an invalid one falls back to the device default, and a `formatDate` you pass still wins. `renderStoreReceiptTemplate` passes `context.store.locale` on the tallyui data model.
- Updated dependencies [232bf1f]
- Updated dependencies [b8f34ce]
  - @tallyui/core@6.45.0

## 6.44.0

### Minor Changes

- 1841df3: Restored card payments are checked with the store (#2466, second part, pos).

  - **Lookup.** The new `useSale` option `restartLookup: { drivers, methods }` works with a driver that declares `capabilities.lookup`. The server terminal driver declares it when its client has `find`.
    - A restored pending card leg with no payment intent is looked up once when `resume()` ends, and again on each Check payment.
    - The answer is recorded intent first, then the store's amount, then the status.
    - The Release for "no charge found" opens only after the store cannot find the payment. Until then `voidRefusal` returns `restart_lookup_first`.
  - **Amount.** A recheck that returns a different amount writes the new register fact `restart-leg-amount-changed` first, then sets the leg to the store's amount.
  - **Over-capture.** When the store took more than the cash tendered can give back as change, `complete()` refuses with `SERVER_AMOUNT_OVER`. `releaseUncheckedLeg(id, { serverAmountDiffers: true })` then records a captured release and voids the leg locally. Ordinary cash change is unchanged.
  - **Captured legs with no intent.** A captured UUID leg with no intent now needs a recheck. If the store cannot find it, it is released with `{ storeCannotFind: true }`.
  - **New API.**
    - `restartRelease(id)` tells the UI which Release a leg takes.
    - New exports: `RESTART_LOOKUP_FIRST`, `SERVER_AMOUNT_OVER` and `RESTART_AMOUNT_NOT_RECORDED`.
  - **Collect fix.** `collectTerminalLeg` now records a server intent before refusing an invalid amount.
  - **Hosts that do not pass `restartLookup`** keep today's Release.

- d14c50e: After a restart, the payment screen offers Check payment or Release according to what the store confirmed.
  The new `restartAmountChange(id)` getter lets the cart and payment screen show the till and store amounts together.
- 16798e5: Server terminal lookup by clientPaymentId (#2466, first part). `ServerTerminalClient` gains an optional `find(clientPaymentId)`, and an ok `ServerTerminalAnswer` may carry the server's `amountMinor`. When a held server card leg has no payment intent (the till went down between sending collect and the first answer) and the app's client has `find`, the server terminal driver's `settle` reads the payment through it once; without `find` nothing changes. A `find` answer of `unknown_payment` sets `notFound` on `PaymentStateUnknownError` only when the leg id's UUIDv7 time is at least 60 s old when the answer arrives, so a collect the server is still processing is never read as no payment. A captured result reports the server's amount when the answer carries one; `settleTerminalLeg` records an intent learned this way before it bars capture. The restore lookup, the Release gating and the amount fact follow in the next part.

### Patch Changes

- b64fecb: A change to the tax settings, currency or default customer no longer resets the sale while a parked sale is being resumed, parked or switched. If the cart is still idle once the move finishes, the new sale starts then (#2509).
- 328a42c: `resume()` no longer loses a parked sale when the sale screen closes mid-resume (#2496).

  - **Hold, then remove.** The hook now holds the restored sale first and removes the parked draft after that.
  - **Screen closed before the remove.** Nothing is removed, and `resume()` resolves to "The sale screen closed while the sale was being resumed; resume it again".
  - **Screen closed during the remove.** The draft is put back exactly as read, and `resume()` resolves to the same refusal.
  - **The remove fails.** The hook lets go of the held sale and rethrows the remove error, so the draft can be resumed again.
  - **A second safeguard.** Since every sale action now refuses during the move (below), the held sale can't change while its draft is removed. If it did change anyway, the hook would write the change to the draft before letting the sale go. If that write also failed, the hook would keep the sale in memory.
  - **The current sale changed before the draft was held.** The draft is now left untouched. Before, it was removed and written again.
  - **Every sale action refuses while a draft moves (#2507).** While `park()`, `resume()` or `switchSale()` is in flight, every action that changes the sale changes nothing and reports `SALE_SAVING`. This covers line and total edits, tenders, voids and releases, `complete()`, `newSale()`, `continueSale()`, `openStoreOrder()`, and a second `park`, `resume` or `switch`. Autosave and the restore lookup carry on as before.
  - **A switch runs the restore lookup.** `switchSale()` into a draft with an unchecked card leg now runs the automatic restart lookup, as `resume()` does. Before, the lookup was refused because the switch still held its move.
  - **No parking during a reader collect.** While the sale's own `collectTerminalLeg` is waiting on the reader, `park()` resolves to "Finish or cancel the payment before parking the sale" and writes no draft, even if the host has left the tender. Before, the sale could be parked with the card leg pending; a capture then came back `unrecorded`, and the resumed leg could not be checked.

- Updated dependencies [16798e5]
  - @tallyui/core@6.44.0

## 6.43.0

### Minor Changes

- c595a8b: A sale holding a server card payment now survives a till restart (#1357, U3 c). A same-session live draft whose server card legs are whole, with no partial, is resumed like a till-only draft. A partial server leg or a device leg still demotes the draft to an unfinished parked sale.

  - **A restored captured leg with a payment intent** stays captured and counted, and is listed in `sale.restartLegs.recheck`. `complete()` refuses with `RESTART_PAYMENT_UNCHECKED` until a `settleTerminalLeg` re-read settles it: an authorized or captured answer clears the mark, and a declined or cancelled one voids the leg. If that session's Z was already closed with the leg counted, a `restart-leg-reversed-after-close` register fact is written first. A failed write refuses with `RESTART_REVERSAL_NOT_RECORDED`.
  - **A restored pending leg with no payment intent** counts nothing and is listed in `sale.restartLegs.unknown`. `voidRefusal` gives `'restart_unchecked'` for it. Its exit is `sale.releaseUncheckedLeg(paymentId, { noChargeFound: true })`, which writes a `restart-leg-released` fact before voiding. A failed write refuses with `RESTART_RELEASE_NOT_RECORDED`.
  - **The marks** travel with a parked sale.

  `useSale` writes the live draft ahead of the first card collect, and again when the driver reports a payment intent: The driver's `CollectInput` gains `onIntent`, and the sale port that `collectTerminalLeg` takes gains `beforeCollect`, awaited with a time cap. A failed write never blocks the payment.

  `Cart` shows a notice that can't be dismissed and lists each restored card payment. `TenderLedger` offers Check payment on a leg to re-read. On an unchecked leg it offers Release payment, behind a confirm that shows the leg's amount and recorded time, with a tick box the cashier must set before Release is enabled.

### Patch Changes

- @tallyui/core@6.43.0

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

- @tallyui/core@6.42.0

## 6.41.0

### Minor Changes

- a50f246: The Z names each discarded parked sale whose money it holds, and each one discarded in that session: `breakdowns.discarded_parked_sales` (read by `closureFigures().discardedParkedSales`, printed by the closure document as "Discarded parked sale <id>"). The amounts are already in the tenders; the line explains them.

  Host contract for `discardWithApproval`: TallyUI records `approvedBy` (and `approvedByName`) as the host's claim and checks nothing. The host decides who may approve a discard and verifies that person before it calls `discardWithApproval`, as it does for a close variance.

  Pruning: a discarded parked draft is kept so its money stays on the register report. A host may remove it only after every Z that names it is frozen and stored, never when close is pressed.

- 4c077b1: Discarding a parked sale that holds a taken payment, or whose saved data can't be read, now needs an approval and leaves a record. Plain `discard` and `deleteParkedOrder` refuse such a draft with `PARKED_DISCARD_NEEDS_APPROVAL`. `useParkedSales().discardWithApproval(id, { sessionId, approvedBy, approvedByName?, reason? })` marks it discarded in place instead of deleting it, so its payments stay on the session's expected figures and its Z. A discarded draft no longer lists, resumes or reopens (`PARKED_SALE_DISCARDED`, reopen refusal `discarded_draft`). A draft with no money discards as before (ADR-103).

### Patch Changes

- 224e1f4: A discarded parked sale named on the Z of the session that discarded it, whose money was all counted on another session's Z, now prints no amount on this Z (closure document and closure sheet) instead of 0.00. Its name and approver still show.
  - @tallyui/core@6.41.0

## 6.40.0

### Minor Changes

- 44c5451: `createClosureContext` takes `tenderLabels` (method id → display name); closure and X-report documents then use it for each tender's `label` and each payment-method row's `name`, as WCPOS does. Every payment-method row now carries `method` (the id), which is what an app should match a tender on, since `name` is a display name.
- ee18eac: The host can pass `currency` to `useRegisterSession` to keep parked sales in another currency off the session's tender sums. The Z lists their payments taken in this session by currency and method in `breakdowns.other_currency_parked`.

### Patch Changes

- bb38bfe: A sale counts once on a session's expected figures and its Z when its stored order, the live sale or its parked draft are present together: the stored order first, then the live sale, then the draft. `sale.registerView()` now returns `saleId`, and `useRegisterSession`'s `liveSale` getter accepts it.
- ca033f4: A store's `stripe_refused` with no payment intent now declines the card payment as not started instead of leaving it unknown.

  Host contract: your server terminal client must throw on a transport failure or a timeout, and must never turn one into a refusal code such as `stripe_refused` or `reader_offline`. The till declines a refusal with no payment intent as "no card held", and it only trusts that because a thrown call keeps the payment unknown. A payment leg whose call ever threw is never collected again under the same leg id, in the same app run or after a park and resume (#2476).

- Updated dependencies [ca033f4]
  - @tallyui/core@6.40.0

## 6.39.0

### Minor Changes

- 650261a: A sale with a part quantity can take coupons: `finalizeOrder` no longer refuses it (`PART_QUANTITY_COUPONS` is kept but deprecated), the till sends it at order.create 16 with its coupons, and the WooCommerce transport sends each line's price as the unit price less its per-unit cut, rounded to six places, halves away from zero. A sold line's price never goes below 0, a return line's price is not floored at 0, and an exclusive sold line discounted past its gross is refused as `invalid_payload`.

### Patch Changes

- 62bf57e: An admin-rejected sale no longer offers cancel, pay the rest or reverse on the store, no longer shows the 'left on the store' line, and can be marked handled (#2447). `adminRejected` is exported from `@tallyui/pos`.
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

### Minor Changes

- d0d467c: The closure CSV export ends with a Note column: the cashier's count note (register contract 5). Hosts add a translation for the `reports.csv_note` key.

### Patch Changes

- Updated dependencies [b00411d]
  - @tallyui/core@6.35.0

## 6.34.1

### Patch Changes

- @tallyui/core@6.34.1

## 6.34.0

### Minor Changes

- 3f0afec: The till sends order.create 16 for a sale with a part quantity, as stored and never rounded, and stores it in pos_orders schema 32 (identity migration).
  finalize refuses a part-quantity sale unless the store declares `decimalQuantity` and order.create 16, and refuses it with any coupon.
  Whole-number sales send the same bytes as before.
  Core exports `isWireQuantity`, and a NaN quantity is reported as not a finite number.

### Patch Changes

- 0e8da41: order.create 16 carries a fractional line quantity on the 10^-6 grid, checked by the server shape and version gate. The quantity helpers (`QUANTITY_PLACES`, `isValidQuantity`, `lineGrossMinor`, `addQuantities`) now live in core; `@tallyui/pos` re-exports them unchanged.
  `parseCommandResult` and `knownWarnings` take an optional `orderCreateVersion`: a fractional `insufficient_stock` quantity is kept only when it is 16 or more, so a host replaying a v16 result passes the version it sent.
  `isValidQuantity` no longer accepts a quantity that rounds to zero units.
- Updated dependencies [0e8da41]
- Updated dependencies [3f0afec]
  - @tallyui/core@6.34.0

## 6.33.0

### Minor Changes

- 3ddbfbc: Thermal receipts can print Greek (`cp737`) and Cyrillic (`cp866`). The Printer form offers both under Receipt Language. Greek uses ESC/POS table 14, as Epson- and Sunmi-compatible printers number it.
- 31888e4: `useSale` and `finalizeOrder` take an optional `cashierCheckId`; `pos_orders` goes to schema version 31 (identity migration) and stores it, and the till sends it at order.create 15 (`ORDER_CREATE_MAX_VERSION` is 15) when the store takes 15. Below 15 the id is dropped.

### Patch Changes

- f0f423b: Add the optional `cashierCheckId` to order.create 15 and order.refund 3. Stores can report `cashier_check_refused` without refusing the command or flagging it for cashier attention.
- Updated dependencies [f0f423b]
- Updated dependencies [8e95777]
- Updated dependencies [e4267f8]
  - @tallyui/core@6.33.0

## 6.32.0

### Minor Changes

- 15b2acf: The customer display names the tender: one quiet line under the payment amount with the connector's own label (the payment method descriptor's title, matched by the leg's `methodId`, else its method), one line per leg with its amount on a completed split payment, and nothing for a leg with no label. **The default label changed.** A host that passes no `methodTitle` to `createSaleDisplayPublisher` used to send the raw method id (for example `external`); it now sends the descriptor title from `receipt.paymentMethods` (default: the core Cash and Card terminal methods), or an empty label, which the display does not show, when none matches. Pass `methodTitle` to keep your own labels. `DisplayPayment` gains an optional `legs` list.
- 47d1824: `useStoreSettings` exposes `heldBack: true` on its held `ready` state when a newer accepted result differs from the one shown.

### Patch Changes

- @tallyui/core@6.32.0

## 6.31.0

### Minor Changes

- 784d2b4: useStoreSettings adopts settings in the commit that returns them, so the tax index never runs ahead of the till's settings (#2386). The new optional `hold` keeps a sale's settings and the connector's index through context changes until `hold` is false or the connector instance changes.

### Patch Changes

- 51480ee: The closure history shows the cashier's count note (#1218).

  - `StoreClosure` gains an optional `countNote`, cleaned by `countNoteOf`.
  - The WooCommerce connector reads it from the store's `breakdowns.variance_note`. A blind user's row has none.
  - `storeClosureOf` carries a local closure's note, so a closure this till has not synced yet shows it too.
  - `ClosurePanel` shows `Note · <note>` under the figures, as WCPOS v2 does. The line shows even when the store withholds the figures.

- Updated dependencies [51480ee]
- Updated dependencies [784d2b4]
  - @tallyui/core@6.31.0

## 6.30.0

### Minor Changes

- 8589646: A closure sends the cashier's count note to the store when the store's register contract is 5 (`contracts.register` includes 5), as closure.submit version 5 with `countNote`. The till sends the note as it keeps it, minus NUL, other control characters and broken characters, with line breaks kept, trimmed and cut to 1000 characters; a blank note is left out. Below 5 the till sends the same bytes as 6.29.0. The WooCommerce connector posts the note as WCPOS v2's `breakdowns.variance_note` and advertises register contract 5 when register sessions are on, so the store's closure, Z report and CSV now show the note. The count screen's Note field takes at most 1000 characters. Core exports `countNoteOf` and `COUNT_NOTE_MAX_CODE_POINTS`.

### Patch Changes

- 439cbca: Fixes a Medusa tax bug in 6.29.0 (#2380): when two store-settings reads overlapped, a read the till dropped could still rebuild the connector's tax-override index, so a product with a tax override could be taxed at the wrong rate. Reads overlap whenever `useStoreSettings`' context changes mid-read. That happens on a cold start from cached settings, when capabilities arrive after mount, and on a region change, retry or reconnect.

  - `TallyConnector` gains an optional `adoptStoreSettings(settings)`. `useStoreSettings` calls it with each result it accepts, before `ready`, and never with one it drops.
  - Once a Medusa connector has been given settings by `adoptStoreSettings` or `hydrateMedusaTaxOverrides`, only those two calls rebuild its index; its own `storeSettings` reads no longer do. A host that restores cached settings with `hydrateMedusaTaxOverrides` and sells while `useStoreSettings` loads therefore keeps the cached rates until the new settings are accepted.
  - A host that calls `storeSettings` directly and never adopts or hydrates keeps the 6.29.0 behaviour: the latest read builds the index.

- Updated dependencies [8589646]
- Updated dependencies [439cbca]
  - @tallyui/core@6.30.0

## 6.29.0

### Minor Changes

- 9d1435f: A product the channel does not sell, or a variant with no price in the sale currency, is now refused at the cart with one notice, "Not for sale at this till" (`NOT_FOR_SALE`, a `CartError` from `addEntryToCart`). This holds whether the product was scanned, tapped or found by search. It replaces the "No EUR price for …" message. It also comes before the stock refusal, so an out-of-stock draft gets this notice too. Lines already in the cart are left as they are.

  Catalogue's code lookup now hands a recognised code of an unsellable product to `onSelect`, so the cashier gets that notice instead of a "not found" miss. It goes there directly, without opening the options picker first. A sellable product sharing the code still wins, and `onCodeMiss` now fires only for a code that matches no product at all.

- f8dd4c7: Vendure refunds work when the store keeps money more precisely or less precisely than the currency (JPY or KWD at the default precision 2, #2331).

  - `vendureRefundToStore` builds the store-unit refund payload once, when the refund is built. It reprices lines from a fresh order read with the store's own rule, scales other amounts exactly or refuses them, and refuses a till total outside a derived rounding bound. `vendureRefundResultToIso` converts the store's answer back to ISO minor units; `VendureRefundPrecisionError` names the refused field.
  - `submitOrderRefund` takes an optional `wire` (core type `OrderRefundWire`). It is stored once with the command and sent as the payload on every send of that command id, resends included. The stored envelope stays in ISO minor units for every reader. With no `wire` nothing changes.
  - `RefundForm` caps the refund that empties the order at the remaining total when rounded line figures exceed it by at most one minor unit per line.

### Patch Changes

- 8689780: Medusa store orders now list their promotion codes. `toMedusaStoreOrder` fills `coupons` from the item and shipping-method promotion adjustments (`ORDER_FIELDS` now selects `*items.adjustments` and `*shipping_methods.adjustments`), with one entry per code. Each line's discount and discount tax are shared between its codes in proportion to their amounts. An adjustment that is not tax-inclusive carries a net amount, so it is first scaled to gross by the line's own discount. The codes sum exactly to the order's `discountMinor` and `discountTaxMinor`, so a reprint lists each code with its own amount. An adjustment without a code still takes its share of the rounding but is not listed.

  Reopening an order with a coupon is still refused. The refusal now tells the cashier why: the till cannot apply a coupon again when it reopens an order, so the change has to be made in the store.

- c3c7a27: The Standard receipt templates (58 mm, 80 mm and HTML) print the Order row only when `order.number` is non-empty. A host can print an unpaid bill through the Standard template with a blank order number, the bill's title in `document.title` and no payments, and it prints no empty Order row. Receipts with an order number print as before (#2082).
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

### Minor Changes

- b3194dc: The cart line Total now shows what the line costs after its own discounts, its share of the order discounts and its coupons, as WCPOS v2 does. The Subtotal column still shows the figure before discounts. pos adds `displayLineTotalMinor(order, lineId)`, a pure function that gives that figure in the store's display mode. On WooCommerce it returns Woo's own line figure, so the display's rounding cent stays in Subtotal. It is not stored, and order.create is unchanged.

  A column missing from a saved cart column order now goes just before its default neighbour, or at the end if that neighbour is also missing. So a store whose order was saved before the Subtotal column existed sees Subtotal before Total.

- 4605f11: The cart gains WCPOS v2's Subtotal column (Cart Settings › Columns), off by default and placed between Regular Price and Total. It shows quantity × unit price before discounts and coupons: CartLine takes it as `lineSubtotal`, and the Cart passes each line's display amount. Fee and shipping rows leave the cell empty. pos's `cart.columns` setting and `CART_COLUMN_IDS` gain `subtotal`. v2's Tax switch on Subtotal and Total is not included.
- 3cb83cd: `closureDrawerLedger(closure)` reads a written closure's cash terms (float, cash sales and refunds, late cash refunds, paid in, paid out, expected, counted) for WCPOS v2's eod-3 drawer ledger. It gives null when a term is unreadable or the terms do not add up to the expected cash.

  `ClosureSheet presentation="side"` lists WCPOS v2's Drawer ledger under the cash hero (Float, Cash sales, Cash refunds, Paid in, Paid out, Expected, Counted, from `closureDrawerLedger`) and heads the non-cash tenders "Other tenders". The dialog presentation is unchanged.

- e4deb42: `DrawerTerms` gains an optional `voids` count, set by `deriveDrawerTerms`. It counts the session's standing voids: its `void` register movements that are not themselves voided. This is the figure for WCPOS v2's till strip "N voids". A void that another void reverses does not count, and nor does a void from another session. No total or `expected` figure changes.
- 5e91d68: `OpenSaleTabs` shows a sale that waits for the store to confirm it, as WCPOS v2 does. `OpenSale` gains an optional `awaitingStore` that the app sets from its upload queue; `openSales` leaves it unset. Such a tab reads "Paid · awaiting store", or "Awaiting store · {due} due" while a balance remains. It shows this ahead of Partly paid, with no total or age, on a warning chip when the tab is inactive and as muted text on the open tab. New catalogue keys: `pos_checkout.chip_paid_awaiting_store` and `pos_checkout.chip_awaiting_store_due`.
- c1180cc: When a reopened sale's card hold ends, the payment now records whether the provider cancelled it or the till released it. Use `readHoldEndReason` to read the distinction; older ended holds read as `cancelled`.
- 47732f2: Star printers can take a standalone cash-drawer kick. `canOpenDrawer` now accepts a profile whose `language` is `'star-prnt'` or `'star-line'`; until now it refused it. For those profiles `openDrawerJob` sends the Star pulse (`ESC BEL`, pin 2 or pin 5), as WCPOS v2 does. An ESC/POS profile still gets the same bytes as before. The system dialog still cannot open a drawer.

### Patch Changes

- d6aada0: `useRegisterSession`'s `overdue` follows WCPOS v2: a register opened after `expectedCloseTime` is due at that time the next day instead of reading Overdue at once, and one left open overnight stays overdue until it is closed.
- 40dee33: Reopening a store order into the till now keeps the customer's tax IDs (`StoreOrder.customer.taxIds`) on the cart customer, so the re-sent order and the new receipt carry them. The list is cleaned the same way `setCustomer` cleans a picked customer's list.

  If the cleaning refuses the list, the order still reopens: the cart keeps the customer without tax IDs. `reopenStoreOrder`'s `reopened` outcome then carries `taxIdsDropped` (`REOPEN_TAX_IDS_DROPPED`, newly exported) for the app to show the cashier.

- 86ac3d5: `StoreOrder.customer` gains optional `phone` and `taxIds` (`CustomerTaxId[]`), so a connector can carry the customer's phone and tax IDs as the store records them on the order. Each is absent when the store records none or the connector does not read it; `taxIds` is never an empty array. A store-order reprint already printed `taxIds` on the plain receipt; the WCPOS receipt source for a store order (`wcposSourceFromStoreOrder`) now carries them too, as the till's own sources do. The phone is not printed.
- Updated dependencies [86ac3d5]
  - @tallyui/core@6.26.0

## 6.25.0

### Minor Changes

- 1820788: A receipt can now be marked as still waiting for the store to confirm it.

  - `ReceiptConfig.awaitingStore` (`@tallyui/pos`) puts `awaitingStore: true` on the receipt. Every print path then starts with "Awaiting store · not yet confirmed": the HTML templates, store templates and ESC/POS. `encodeThermalTemplate` and `renderEscpos` take an `awaitingStore` option for printing a template straight to bytes.
  - `Receipt` (`@tallyui/components`) takes the same flag as an `awaitingStore` prop.

- e4c2205: The Refunds panel shows a refund's order by its store number even when the order was placed outside the report period, where it used to show the internal order id (#2102). `ReportRefund` gains an optional `orderReference`. `useStoreRefundsInRange` now fetches each page's parent orders whenever the connector has `getOrders`, with or without a scope, and sets `orderReference` from the order's `reference`. Without a scope, a failed lookup only leaves the number out and the read carries on. With a scope, a failed lookup still stops the read, as before.

  `SalesCardPanel` gains `refundsLoading` (#2103). While it is true, the Refunds panel reads "Still loading refunds for this range", hides Export CSV and disables Print report, as WCPOS v2 does. A host reading refunds with `useStoreRefundsInRange` passes `refundsLoading={progress !== null}`, which is true only while the read runs (`complete` stays false after a failed read).

- 722b1cb: A reopened sale's held card payment can now be released when the card provider answers its cancel with `unknown_payment` (#1980). Before, the sale was stuck with the raw reason and no way out. `useSale` gains `releaseReopenedHold({ legId })`, which records the hold as cancelled on the refused original without calling the provider. It works only when this sale's own last `cancelReopenedHold` for the leg answered `unknown_payment` for the same payment intent; otherwise it refuses with the new `HOLD_RELEASE_UNCONFIRMED`. A release the till cannot save refuses with the new `HOLD_RELEASE_NOT_SAVED`, which says nothing was cancelled with the provider, and stays armed. Parking or resetting the sale disarms it. The tender ledger offers Release payment for such a leg behind the same confirm that names the intent. A `declined` cancel now reads as a sentence and offers no Release. An in-sale held leg answered `unknown_payment` shows its warning once instead of twice.

### Patch Changes

- @tallyui/core@6.25.0

## 6.24.0

### Minor Changes

- efaf122: A paired customer display now reads the store's display advertisement (ADR-085 d7) with its token, so it uses the store's ICE (TURN) servers and snapshot setting instead of only what it was built with.

  - `DisplaySignalling` gains an optional `readAdvertisement(dctx, token)`. Its refusals are the same as `readSnapshot`'s. A connector parses the server's `customerDisplay` with `parseDisplayAdvertisement` and throws `DisplaySignallingError('server')` when that gives `undefined`.
  - `createMemoryDisplaySignalling` implements it, behind the same token check as `readSnapshot`. A new `advertisement` option sets what it returns; the default is `DEFAULT_ICE_SERVERS` with snapshots on.
  - `createDisplayClient` reads it once per paired session, before it starts polling. On a network or server error it keeps `options.advertisement`, which is now the fallback. It waits up to 10 s for the read; after that the polls start with the fallback, and a late answer only gives links opened afterwards the store's ICE servers. A refused token forgets the display, as every other paired call does. A signalling without `readAdvertisement` behaves exactly as before.

- 9bead19: Each sale `useSale` parks now records the cashier who parked it. The parked draft's saved order JSON gains a `parkedBy` key, set to the hook's `cashierRef`; the drafts schema is unchanged. `ParkedOrderSummary` and `OpenSale` gain an optional `parkedBy`. `writeOrderDraft` takes a new optional fourth argument, `{ parkedBy }`. Two new functions use the stamp for a hand-over between cashiers:

  - `parkedFor(parked, cashierRef)` returns the sales that cashier parked, plus every sale parked without a stamp. This covers sales parked before this release, so none is hidden.
  - `openCartCounts(parked)` returns each cashier's count, for `CashierSheet`'s `openCarts`.

  Register figures still count every parked sale.

- a0567b9: The Sales room's Refunds card now opens a panel, as the other cards do. `SalesCardPanel` takes `card="refunds"` and lists the period's refunds under Order, Time, Reason and Amount, with a Refunded total row. Export CSV names the file `sales-refunds-<from>-<to>.csv`. A new `refundTime` prop words each refund's time in the store's zone; without it the time reads Unknown.

  To feed it, `salesFigures` now sets `figures.refunds.rows`, the period's dated refunds in the order given. `ReportRefund` gains an optional `reason`, and `useStoreRefundsInRange` carries a store refund's reason through when it is not blank. Figures a host builds itself without `rows` show no refund rows, but the Refunded total still reads `amountMinor`. Refunds made at the till now carry their reason too: `reportRefundFromPosRefund` copies the refund's reason when it is not blank.

  Hosts choose which cards open a panel: add `'refunds'` to that list to show it. `SalesPanelId` now includes `'refunds'`, so a host with a `Record<SalesPanelId, …>` map (of panel titles, for example) needs a `refunds` entry to compile.

- 0e372f7: Star printers now print receipts in their own language. A profile can set `language` to `'star-prnt'` or `'star-line'`. `createEscPosTransport` then encodes the receipt in that language; until now it refused the job. `encodeEscPos`, `renderEscpos` and `encodeThermalTemplate` take the same `language` option. A job that carries its own `bytes` is written exactly as given, so the app has to encode it in the profile's language. The new `starPrnt` and `starLine` builders and `printerCommands(language, page)` sit next to `escpos`, and the `PrinterLanguage` type names the three languages. `canOpenDrawer` still refuses a Star profile.
- 9bbf49a: Thermal templates now print `<image>` (a store logo, say) on ESC/POS, StarPRNT and Star Line printers. Images are prepared before the encode: `thermalTemplateImages(template, data, { load })` calls your `load(src)` once per distinct image source and width, which fetches and decodes it to RGBA pixels (`RgbaPixels`; a canvas `ImageData` fits). It returns the bitmaps, which you pass to `encodeThermalTemplate` or `renderEscpos` as `images`.

  - The `width` attribute is in printer dots (200 when absent). It is capped at 384 dots for 32 columns or fewer and 576 otherwise, and rounded down to a multiple of 8. Pass the same `columns` to `thermalTemplateImages` and to the encode, or leave both to the template's paper width.
  - Transparent pixels print white, and the image is Atkinson-dithered.
  - An image that fails, decodes to nothing (or to fewer bytes than width × height × 4) or takes longer than 10 seconds is skipped, and the receipt still prints. Without `images`, an `<image>` prints nothing, as before.

  Also new: `prepareThermalImages` for a parsed template, `rasterizeImage`, `maxImageDots`, `thermalImageKey`, `THERMAL_IMAGE_DOTS`, the `ThermalBitmap` and `PrepareThermalImagesOptions` types, and an `image()` command on every printer command builder, which throws a RangeError for a bitmap whose width is not a positive multiple of 8 or whose data is short.

- 52b19b4: `useSale()` returns `switching`, which is true while `park()`, `resume()` or `switchSale()` is in flight, including `ParkedSales`' default resume (#2036). Unlike `registerView().saving`, it re-renders the screen when it changes. Lock anything that unmounts the sale, such as Sign out or Hand over, on `saving || switching`: a sale unmounted mid-resume has already removed its draft, along with any payment the draft held. `saving` is unchanged.

### Patch Changes

- c5a102e: The tender reducer now clears an even or fixed split plan once it has no legs left: its last leg is taken (even while a balance is still due), or the balance reaches 0 first. Reopening Split then offers Pick items again instead of a plan with nothing left to pay (#2050). An items plan is kept as before. A void or declined leg after that no longer brings the plan back: the entry pre-types the balance, which equals the plan's last share when one leg is voided.
- c74847a: A sale the store refused with `tender_mismatch`, `overpaid`, `underpaid` or `invalid_quantity` is no longer requeueable (#1925). The payload alone decides each of these on every server that sends one, so a resend would only be refused again, and the orders list no longer draws Retry for them. `isRequeueable` and `isRequeueableOrder` return false for these codes.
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

### Minor Changes

- 03731a7: A till (API-key) session's receipt now labels its cashier row `Till` instead of `Cashier` (#2055). Pass `cashierKind: 'till'` in `ReceiptConfig` when `cashier` holds the till's name; `buildReceiptData` and both reprint builders copy it to `header.cashierKind`, and `receiptTemplateData` gives templates a new `cashierLabel` field (`'Till'` or `'Cashier'`) that the default HTML and thermal templates and `encodeEscPos` print. Without `cashierKind`, or with `'staff'`, receipts print exactly as before. A TallyUI-model store template that prints the literal word `Cashier` can switch to `{{cashierLabel}}`; WCPOS-model templates do not have it yet (#2063).

### Patch Changes

- @tallyui/core@6.22.0

## 6.21.0

### Minor Changes

- aae1897: Standard receipt paper fixes: the Order row prints the store's order code (new optional `ReceiptConfig.orderNumber`, else the stored order's `serverRefs.displayId`) instead of the full local id (G1); a payment leg other than cash or external prints its method's title (new optional `ReceiptData.payments[].methodTitle`, from `ReceiptConfig.paymentMethods`), or, for an id-shaped method such as `tally-pos`, a humanised name ("Tally pos"), never a raw id; any other method name prints as given (G2); a tax total row prints above the rate rows whenever the charged (non-zero) rate rows alone do not show the tax total (new optional `ReceiptTemplateData.taxTotal`) (G3); and the system print transport adds `<!DOCTYPE html>` to a fragment so the receipt prints in standards mode, with tables at the template's 14px (G4).

### Patch Changes

- @tallyui/core@6.21.0

## 6.20.0

### Minor Changes

- dd5c1e3: Coupon refusals now carry a code: `sale.applyCouponDetailed(code)` resolves to `{ refusal, code?, params? }` (the same English `applyCoupon` gives), and DiscountForm's `onApplyCoupon` may resolve that object, so the Coupon tab shows a coded refusal in the locale's words (ADR-102). The English Coupon-tab wording for coded refusals now follows WCPOS v2's.
- dd5c1e3: The till product columns show stock as the stock status badge, both under the name and in the Stock column, so Out of Stock and On Backorder show and untracked stock reads In Stock. A Categories column, off by default, joins the category names and sorts by them; `TABLE_COLUMN_CHOICES` gains `category` (a stored value without it reads `category: false`), and `CatalogueSettingsForm` gets its switch.
- dd5c1e3: `useProductEdit` commits the catalogue fields name, sku, status, categories and meta, and notices from a meta commit carry its `key`.

### Patch Changes

- dd5c1e3: A server-terminal `unknown_payment` answer, and a `declined` answer to a cancel, no longer release a held leg (#1944). The leg stays held: the void reports `ok: false`, Check payment and collect report the payment state as unknown and keep the payment intent. After checking with the card provider, the cashier releases the leg by hand with Release payment, which asks for confirmation and names the payment intent.
  - @tallyui/core@6.20.0

## 6.19.0

### Minor Changes

- 95b781e: `@tallyui/pos` adds the per-device app setting `catalogue.tableColumns` (`DEFAULT_CATALOGUE_TABLE_COLUMNS`, v2's table columns and lines under the name), which passes straight to `usePosProductColumns`.
  `CatalogueSettingsForm` gains a Columns section, drawn with `onTableColumnsChange`: switches for the SKU, Barcode, Type and Stock columns and for the Stock, SKU, Barcode and Categories lines under the product name; Restore Default Settings also restores them.
- eefc627: Receipts print the customer's Tax IDs under the customer. `ReceiptData.header.customerTaxIds` carries them with a resolved label (the ID's own label, else the built-in label for its type, else "Tax ID"), present only when the sale's customer has at least one; the Standard receipt, the thermal and HTML templates, ESC/POS and the WCPOS receipt data print them. A reprint of the till's stored order prints the same IDs, including when they were never sent to the store. The customer display is not sent the tax IDs.
- e65402e: Export `DEFAULT_RECEIPT_HTML_TEMPLATE`, the built-in Standard receipt: a logicless HTML body over `receiptTemplateData` for a print dialog (a `ReceiptTemplate` with `engine: 'html'` and `dataModel: 'tallyui'`). It prints the same rows and labels as the thermal `DEFAULT_RECEIPT_TEMPLATES` bodies, without the QR code.

### Patch Changes

- 3eca945: `CustomerDropdown` and `AddressEditor` take `disabledReason`: it blocks adding and editing an address, with the reason as tooltip and accessibility hint, while Remove stays reachable so the address can always be cleared. `ShippingAddressFields` takes `disabled`. The `ADDRESS_ZONE_UNKNOWN` copy now tells the cashier to remove any payment entered before clearing the address, since Clear is refused while a payment is entered.
- Updated dependencies [1e9ae2f]
  - @tallyui/core@6.19.0

## 6.18.0

### Minor Changes

- 5a69072: `useSale` accepts an optional `variantGone` catalogue lookup to clear unavailable marks on a reopened `unknown_variant` sale when the items are sold again. It never adds marks; pass `undefined` until the catalogue is loaded.
- b2fe9ed: Cashiers can cancel a card hold on a reopened refused sale. A provider-confirmed cancellation removes the leg from the refused sale’s Z and drawer figures and marks the draft payment as cancelled.
- 8e1ae41: Thermal templates: a `<col fit="content">` is as wide as its text plus one space and is never wrapped, so the default 58 and 80 mm templates no longer split a wide amount ("EUR 12,345.6" then "7") and give the label every column but the amount and one space, as `encodeEscPos` does; an amount too wide for the paper prints on its own line under the label. `receiptTemplateData` gains `escposCodePage`: set it to the code page you print on and an amount whose currency symbol that page lacks prints with its ISO code ("43,54 PLN", not "43,54 z?"). No amount changes. Hosts that print with `encodeThermalTemplate` should pass `escposCodePage`.
- 1d801ac: `useSale` keeps the sale's own addresses (VP-5.2). **`setAddresses` now returns `true` for a guest sale** (it returned `false`): a guest's billing and shipping addresses re-tax the sale as a customer's would, park and resume with it, are stored on the finalized order as `customer: { billing, shipping }` with no id, and are sent by order.create 8 (with `taxAddress`) or 11 under the existing rules. `setAddresses` no longer changes `order.customer`: the sale's addresses are `useSale().addresses` and `useSale().addressSource` (`'customer'` when prefilled from the picked customer, `'entered'` after a hand edit), and `Order` gains optional `addresses` and `addressSource`. Picking a customer prefills the addresses; Guest or clearing the customer removes them. Once money is live, a customer pick that would change the sale's addresses is refused (`CUSTOMER_RETAX_REFUSED` when the rates would move, `ADDRESS_CHANGE_REFUSED` otherwise). `taxContextFor` now takes `SaleTaxInput` (`{ billing?, shipping? } | null`); a `CustomerSummary` still fits, but a callback typed to read `customer.id` must narrow first. Without `taxContextFor` an address never changes a total. A refused guest order reopens with its addresses. `reopenRefusedOrder` takes an optional `taxContextFor` (as `reopenStoreOrder` does); pass the same function as `useSale`'s so a refused order taxed on an address reopens on that address's rates instead of the store base. New types `SaleAddresses`, `SaleAddressSource` and `SaleTaxInput`.
- dd4358d: `SaleTaxContext` gains `unknown?: true`, for a platform `taxContextFor` that cannot place an address in a tax zone (`saleTaxContexts` never sets it). At order.create 11 or above, `useSale` refuses a hand-entered address in an unknown zone with `ADDRESS_ZONE_UNKNOWN`, and `startTender` refuses a sale still holding one wherever Clear works right now; Clear is then the way out. New pure exports `addressClearAllowed(sale, current, cleared)` and `addressTenderRefusal(sale, zone, cleared, orderCreate)`, which use the same rule, so a host's disabled reason and the hook never disagree. An address the platform cannot place in a tax zone, on a sale that has already taken money where clearing the address would change the tax, is sent as information and does not block the sale: its amounts stay as they are and no `taxAddress` is sent. A customer's prefilled address stays allowed. A sale in an unknown zone is finalized with no `taxAddress`.

### Patch Changes

- a70de2e: `complete()` refuses with the new `HOLD_CANCEL_UNFINISHED` while a capture-barred card leg still counts as taken, so a reopened sale whose hold cancel did not finish (the void threw, or the original's write failed) can no longer carry that hold onto its successor as money. Cancel payment again, then complete. (#1905) When the provider answers `already_captured` or `payment_recorded`, the hold is taken money: Cancel payment lifts the bar and the sale completes with it.
- 95d3ce8: At order.create 11+, `addTender`, `setTender` and `complete()` now refuse with `ADDRESS_ZONE_UNKNOWN` a sale whose entered address the platform cannot place in a tax zone once no money that survives Back is captured and no payment is in motion: after a void or a failed card payment at tender, or with only a pre-filled tender amount, at tender or in the cart. Go back (or remove the pre-filled payment), Clear the address, then tender. Nothing changes while money is captured. (#1911)
- 18647be: The Z report (closure) leaves a refund paid only to the store's own payment off entirely, and counts only the till's share of a mixed refund's tax, so its tax table still balances against the till's sales and refunds. (#1916)
- Updated dependencies [955a25a]
  - @tallyui/core@6.18.0

## 6.17.0

### Minor Changes

- 6c5229f: For a paid reopened sale whose unavailable items require discarding it, `closeSale()` now refuses and asks for a pay-back. Use `discardPayBack()` to preview the full pay-back and `discardAndPayBack()` to record it on the refused original through the new `orders` option before clearing the sale. The discarded original leaves the Z and drawer expectation, while its owed card refunds stay listed (#1895).

  Cart and Tender offer a “Discard and pay back” button with a confirmation listing each amount to return, and the host-placed `PaidBackToast` keeps terminal refund instructions visible until dismissed.

### Patch Changes

- @tallyui/core@6.17.0

## 6.16.1

### Patch Changes

- 7cc8ccd: The server-terminal driver's `void()` now answers `{ ok: true }` when the cancel answer proves no hold is on the card: ok `cancelled` or `declined`, or the refusals `payment_cancelled` and `unknown_payment` (the same answers ruling B's one mapping settles as cancelled or declined). A held leg whose payment is already gone is no longer reported as "couldn't void it" (#1889 follow-up).
  - @tallyui/core@6.16.1

## 6.16.0

### Minor Changes

- b623fdd: The customer display shows a reopened sale's pay-back lines instead of change (#1825).
- 946c956: Add `goneLineWayOut` and the `REOPEN_LINE_UNAVAILABLE_DISCARD` refusal. The Cart and Tender hints and `complete()`'s refusal now say “discard this sale and refund the customer” when the gone line can't be removed because it is the last line or the sale carries a coupon.
  When a new payment prevents removal, the hints and `REOPEN_LINE_UNAVAILABLE_CANCEL` say to cancel the new payment first, then remove the item.
- e12bb2b: Thermal templates print a currency symbol the code page lacks as its ISO code: `€9.52` prints as `EUR 9.52` on cp437 instead of `?9.52`, and stays `€` on cp858. `foldText` does this for every ESC/POS text, so the template path and `encodeEscPos` agree; the code and its amount wrap as one word, and a fixed-width `<col>` whose longest word does not fit widens into the row's `*` columns, so a large total stays on one right-aligned line. `renderEscpos` and `encodeThermalTemplate` take `cut: false` to skip `<cut>` nodes; pass a printer profile's `autoCut ?? true`.

### Patch Changes

- 325df20: The gone-line hint now says to ask a manager if the item can't be removed, matching the refusal the cashier sees next (#1848).
- 3ba08aa: A server leg's payment intent containing a NUL is refused where it is recorded, restored or finalized, so the leg goes on without an intent instead of the order being refused at sync (#1823).
- d22673f: A cart line no longer repeats the product name when the variant's title already starts with it (Vendure: "Tally T-Shirt · M White", not "Tally T-Shirt · Tally T-Shirt M White") (#1212).
- a2049c8: On a reopened sale that paid cash back, the receipt, HTML and thermal receipts, and reprints show the cash handed over for each payment, including a cash payment cut to zero, just as the WCPOS store template does. The Change and Cash returned rows stay the same, so the payments less Change and Cash returned equal the total.
  - @tallyui/core@6.16.0

## 6.15.0

### Minor Changes

- 53c6312: `reopenRefusedOrder` takes an optional `variantGone` catalogue lookup: on an `unknown_variant` reopen, a line whose variant is gone comes back marked `unavailable`, and `complete()` refuses with `REOPEN_LINE_UNAVAILABLE` until it is removed.
- 53c6312: On a reopened `unknown_variant` sale that pays back, while a line is marked `unavailable` only a marked line can be removed; any other line refuses with `REOPEN_LINE_STILL_SOLD`. With no marked line, removal is unchanged.
- 40ee264: A sale refused with `unknown_variant` can now be reopened (`REOPENABLE_CODES`). As with `coupon_invalid` and `total_mismatch`, neither `requeue()` nor Retry resends it. The Needs attention message tells the cashier to reopen the sale, take the missing item off and sell it again.
- 40ee264: A reopened `unknown_variant` sale that is overpaid pays the difference back leg by leg at finalize: cash first, then external legs whose method allows a partial refund, each last leg first, and never a server-capture leg. Each cut leg records `paidBackMinor` and `paidBackKind` (pos_orders v29, identity migration) and the order records `refundDueMinor`. order.create sends each leg net and leaves out a leg paid back to 0. Every other sale is unchanged.
- 40ee264: A till sale the store refused with unknown_variant can lose a whole line after it is reopened: useSale.remove refuses REOPEN_LAST_LINE, REOPEN_COUPON_LINES, REOPEN_SERVER_LEG or REOPEN_LEG_NOT_REFUNDABLE when the desk's rules forbid it, re-derives the cash rounding, and scales a fixed cart discount pro rata; complete() refuses REOPEN_SESSION_CLOSED unless every leg is in the open session. useSale takes an optional paymentMethods. A successor that paid money back cannot be reopened again (paid_back).
  The cash rounding is re-worked whenever what was paid exceeds the new total, and a rounding that would ask for more than was paid is capped at what was paid, so nothing is paid back.
  A reopened sale whose till's cash rounding changed after it was paid refuses with REOPEN_ROUNDING_CHANGED instead of failing at finalize.
- 40ee264: A reopened unknown_variant sale that paid money back says so: the tender pane shows "Return X in cash" / "Refund X to <method>" in place of change, the receipt and reprint list each leg's "Cash returned" or "Refund owed to <method>" (ReceiptData.paidBack; refundDueMinor is now only the amount still owed back to a payment method), Orders shows "Refund owed", and the closure sheet, session panel and side sheet show the register's "Refunds owed" figure. Information only: nothing prompts a payout. buildReceiptData takes the stored order as an optional third argument; terminalRefundOwedMinor is new. New optional fields name the method a refund is owed to: ReceiptConfig.paymentMethods, Receipt's paymentMethods prop and ReceiptData.paidBack[].methodTitle. Every other sale renders as before. useSale returns paymentMethods, the list its line removal and completion plan a pay-back with, and the tender pane plans from it.
- 40ee264: The register keeps a "Refunds owed" figure, the count and amount of legs a reopened unknown_variant sale paid back as terminal_refund_owed: live in deriveDrawerTerms (terminalRefundsOwed), frozen in the closure as terminal_refunds_owed, read by closureFigures and shown on the Z, apart from card payments to check. A leg paid back to 0 is left out of the drawer ledger. Sessions without a pay-back are unchanged.
  Takings by method and the sales report leave it out too.

### Patch Changes

- 939524c: Printed, thermal and store-template receipts show what a reopened sale paid back (Cash returned, Refund owed), and a store template's first print can take the stored sale.

  On the WCPOS receipt, a cash leg that paid back prints what was handed over (a leg cut to 0 included), so paid less change equals the total. `refundDue` stays in the template data for older templates. Each WCPOS cash payment row's change includes the cash returned from it.

  - @tallyui/core@6.15.0

## 6.14.0

### Patch Changes

- 24fce9b: A server-capture card leg's PaymentIntent now reaches the store: order.create and order.update send the leg's `paymentIntentId` as the payment's `reference`, where the store verifies it. A stored reference on such a leg stays local. Other legs are unchanged, and there is no wire, version or schema change.
- 7c9497f: pos_orders version 28 adds and indexes the optional local `toCheckSessionId` (identity migration).
  A `payment_capture_uncertain` answer that lands after the leg's session closed is carried to the till's open session: its cards to check count the leg, live and on its Z (`useOrderOutbox`'s `openSessionId`, already used for cancel and reverse, now also feeds this).
- Updated dependencies [2e79454]
  - @tallyui/core@6.14.0

## 6.13.0

### Minor Changes

- 5d21d52: A closure keeps its card payments to check, the count and amount of card legs the store may not have captured, in `breakdowns.cards_to_check`; `closureFigures` reads it as `cardsToCheck`, the Z document carries it as `cards_to_check` with the new `cards_to_check` label, and the closure sheet shows it when not blind (#1741 ruling 2).
- 60d941d: Add `receiptHold` so hosts can wait for the store's answer before printing a receipt for a server-captured payment.
  On a sale with a server-captured leg, `receiptHold` answers `not_paid` when the stored warnings are malformed or carry a capture code in any case; a capture warning holds a receipt whatever the legs.
- 5c3bccf: A server card leg whose outcome the driver cannot know (`PaymentStateUnknownError`) is held: `collectTerminalLeg` answers `held` and leaves the leg pending, with its payment intent recorded. `settleTerminalLeg` (Check payment) reads it once through `driver.settle` and records the settled answer. A leg that never settles is voided with `voidTender` after the cashier checks with the card provider (`SERVER_LEG_UNKNOWN`). `createServerTerminalDriver` follows ruling B: Cancel only sets a flag, each leg gets at most one cancel, and an unknown outcome rejects with `PaymentStateUnknownError` instead of resolving declined.

  A server leg whose cancel threw or answered cancelled is capture-barred and is never recorded captured; Check payment can only settle it to voided or failed. `settleTerminalLeg` takes the held `leg` instead of `legId` and `paymentIntentId`, and refuses a leg that is not held.

  `useSale` exposes `settleTerminalLeg({ driver, method, legId, transport })`, Check payment on the leg as it is now in the sale.

- 5c3bccf: `ServerTerminalClient` (core) describes a store server's card-terminal endpoints, and `createServerTerminalDriver({ provider, client })` (pos) turns one into a payment driver that takes `server` capture methods, retries with the leg's known payment intent, and acts on each refusal code (#1741).

### Patch Changes

- dd29ac3: A sale an admin rejected on the store (`TALLY_ADMIN_REJECTED`) leaves the register's expected cash, takings, cards to check, tax and transaction count, live and on the Z, like a sale settled away on the store.
  Its till refunds, matched by clientOrderId or orderId, leave the expected cash, refund totals and late refunds with it; a pending one is still listed.
- 7a2c7c8: `useParkedSales().discard` and `OrderManager.deleteParkedOrder` now refuse a parked sale that holds a payment in motion (a held or authorized card leg), rejecting with `PARKED_PAYMENT_IN_MOTION` and keeping the draft (desk ruling A3).
  `OrderManager.newOrder` and `OrderManager.resumeOrder` now refuse to replace the active sale with `ACTIVE_SALE_HAS_PAYMENT` if it holds unlocked captured money or a pending or authorized payment, leaving both the active sale and any parked draft unchanged.
- da9fffe: A sale with a card leg the store could not capture, or may not have captured, leaves the Z's tax by rate and transaction count and the live sales count, as its leg already left the takings (#1741 ruling 2). A sale settled away on the store leaves the live sales count too, as it already left the Z's.
- Updated dependencies [5c3bccf]
  - @tallyui/core@6.13.0

## 6.12.0

### Minor Changes

- 5405db3: A sale a store admin rejected (`platform_error` with `data.platformCode: 'TALLY_ADMIN_REJECTED'`) is terminal: `isRequeueableOrder` answers false, `requeue()` skips it, and OrdersList offers no Retry. The cashier settles it with the host's Mark handled (`useOrderOutbox().markAttentionHandled`) and rings a new sale if the customer still wants the goods.
- de0aaa0: The order outbox's `state.rejected` (and so outbox health's `attention`) leaves out a refusal a cashier marked handled, by the same rule as `needsAttention` (`attentionHandled`). `useOrderOutbox()` gains `markAttentionHandled(orderId)`, which refreshes the count before it resolves. The standalone `markAttentionHandled(collection, id)` does not refresh it (the count drops at the outbox's next state update), so hosts should call the hook's method.
- a45ed96: A server-capture card leg gets a UUIDv7 id when it is added and records its payment intent (`Payment.paymentIntentId`, `OrderBuilder.setPaymentIntent`, `useSale().setTenderIntent`); a draft restore keeps it. Other legs are unchanged.
- a45ed96: A server-capture card leg taken before 6.11 (its id is not a UUID) can't be sent, because the store verifies the collect's id. `complete()` now refuses it with `SERVER_LEG_BEFORE_UPDATE`, and `voidTender` voids it, so the cashier refunds it with the card provider, voids it, and takes the card again.
- a45ed96: A server-capture card leg keeps its till id when the sale is finalized, so order.create sends the `clientPaymentId` its reader collect used. The stored payment keeps its `captureMode` and `paymentIntentId` (pos_orders v27, identity migration), and reopening a refused sale brings them back. Other legs are unchanged, and the wire is unchanged.

### Patch Changes

- a0ff3b6: `isValidQuantity(q, true)` accepts every six-place quantity below 2^33; it refused about half of them from 16384 upward (e.g. 16384.000015). A decimal quantity of 2^33 (8589934592) or more is refused, since from there one number can stand for two six-place decimals; whole quantities are unchanged.
  `lineGrossMinor` and `addQuantities` take a quantity's micro-units from its shortest decimal, so they are exact for every decimal quantity they accept.
  - @tallyui/core@6.12.0

## 6.11.0

### Minor Changes

- 3e7d694: lineGrossMinor and addQuantities (ADR-091 decision 3): a line's gross is computed on BigInt units of 10^-6 and rounded once, half away from zero. The order builder takes `allowDecimalQuantity` (off by default) so a part quantity can enter a line; whole-number quantities give the same figures as before.
- 9336c36: A payment driver may declare `captureModes` (default `['device']`); the till pairs a method with a driver only when the method's capture mode is one of them, so a server-terminal driver takes `server` methods.
- 3f4c5f2: A card payment the store answered `payment_capture_failed` or `payment_capture_uncertain` for is no longer counted as taken: it leaves the drawer's expected figures, the takings, the closure totals and the sales report. An uncertain one shows in the register panel as "Card payments to check", with its count and amount (`toCheckLedgerRows`, `DrawerTerms.cardsToCheck`) (#1741).

### Patch Changes

- 7b6c54f: A closure sends `openingFloat` only when the store's register contract is 4 (`contracts.register` includes 4), as closure.submit version 4. Below 4 it sends the 6.9.0 bytes again: 6.10.0 sent the float to every store, and a store that checks payloads strictly refused the closure. The WooCommerce connector advertises register contract 4 when register sessions are on, so its closures keep the float.
- b9a8f65: `reopenRefusedOrder` takes an optional `stockPoolOf` catalogue lookup and carries each reopened line's stock pool, so the till's stock guard counts it with its pool.
- c8187bf: A sale the store refused with `store_configuration`, `unsupported_currency` or `unsupported_tax_mode` is resent under its own command id and payload version once the store is fixed, and a retry clears its handled mark so a second refusal shows again (ADR-038, #1741).
- Updated dependencies [7b6c54f]
  - @tallyui/core@6.11.0

## 6.10.0

### Minor Changes

- f26fbf3: A sale whose card payment the store could not capture, or may not have captured, now reads "Synced, not paid" in the orders list, and `captureNotPaid(order)` from `@tallyui/pos` tells a host not to print a paid receipt for it. A `payment_unverified` refusal names the card payment the store could not confirm.
- 2d55198: The closure command carries the opening float when the till recorded one. The WooCommerce close posts it as `breakdowns.opening_float`, as WCPOS v2 does.
- ba4a354: Export `DEFAULT_REPORT_TEMPLATE`, v2's fallback report template with logicless HTML for a `buildReportDocument` envelope.
  Add `printLabel` to `ReceiptSheet`, defaulting to 'Print receipt'.
- 776aa1e: `StockLevel` gains an optional `poolId` for stock shared by several variants (absent: the variant's own stock). With `preventOverselling`, `useSale` counts every cart line in the same pool against its quantity, so variants sharing one stock cannot oversell it. Pools are read through `stockFor`.
- 3874b10: Export `useClosureRows`, the Closures room's data hook: it pages `connector.closures.list` 50 at a time, merges the store's closures with this device's (a pending local closure wins), fills pages for a cashier filter, reads corrections for corrected closures three at a time, and reports `loading | ready | unavailable | denied | error`. Without `connector.closures` it lists today's local closures for the bound register. Also export the pure `mergeClosureRows` and `storeClosureOf`, and the `ClosureListRow` type.

  Pass the optional `storeId` to exclude store closures that name a different store.

### Patch Changes

- c775c17: A payment whose stored `captureMode` is not a string (a number, boolean or object, for example in a corrupted parked sale) is now kept as `'unknown'` and judged as a card-reader leg, so the till no longer voids it once authorized or captured. Only a missing or `null` mode still means manual.
- 18f8155: Each cart line keeps the stock pool it was added with. When `stockFor` has no record of a line's variant, the stock guard still counts the line in its pool, regardless of add order. Parked drafts keep the pool, but it is never sent with the order.
- d7aa556: TenderPane: a card-reader driver that reports an unavailability reason this version does not know now shows "Update the app to use …" on its disabled tile, as v2 does, instead of a blank line. `PaymentDriver.availability()` is documented as called on every render of the tender pane: keep it cheap and never throw.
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

### Minor Changes

- 45622b7: A terminal leg can carry a per-item split pick: `collectTerminalLeg` takes `units`, and the tender pane's Send is no longer blocked by a pick. It sends the pick's amount and units, and a decline or cancel puts the pick back (#1702).

### Patch Changes

- @tallyui/core@6.9.0

## 6.8.0

### Minor Changes

- 429e100: `useSale()` gains `warning`, as WCPOS v2's backorder notice: with the store's `preventOverselling` on, an add or quantity raise past stock on a product whose backorders are `notify` still goes through and sets `warning` to `{ kind: 'backorder', name, seq }`. `seq` grows on every warning, so a host shows each one once. Nothing renders it yet; place a warning toast in the host (a components toast follows).
- 78b75dd: `Catalogue` can debounce its search as WCPOS v2 does (`searchDebounceMs`, v2 uses 250) and find products by extra app-given text (`searchText`, e.g. a store's added search fields); `searchProducts` takes the same accessor as an optional fourth argument. Both are opt-in; without them nothing changes.
- 033bf22: Add `collectTerminalLeg` to record a pending terminal payment and apply the reader's outcome to the sale.
- 39168da: `@tallyui/core`: order.create version 14 is 13 plus a custom line's `custom.virtual?: true` and `custom.downloadable?: true`, informational facts that set the store product's flags (ADR-099, `docs/contract/order-create-v14.md`). `ServerCapabilities.customLineFacts` (`{ virtual?: true; downloadable?: true }`) lists the facts a server records, and `parseInfoCapabilities` reads it. `precheckCommand` refuses either fact below 14, and `payloadShapeErrors` accepts only the literal `true` on a custom line.

  `@tallyui/pos`: `pos_orders` goes to schema version 26 (identity migration) and stores the facts; `ORDER_CREATE_MAX_VERSION` is 14. The till sends 14 only when the cap allows it and the store's `customLineFacts` lists every fact on the sale (pass `getCustomLineFacts` to `useOrderOutbox`; without it the till never sends 14, even when the cart offers the facts); otherwise it sends 13 or lower without the facts, keeps them stored, and the order view marks them not sent. `useSale().addCustomLine` takes `virtual` and `downloadable` and refuses one the store does not list with `CUSTOM_FACT_REFUSED`. A store on an older cap, such as a WooCommerce store below order.create 14, never offers the facts.

- e6d40a2: `@tallyui/core`: add the optional `orderEdit` connector surface (ADR-100): one stored-order field per call, compare-and-set, never queued or forced; with `decideOrderEdit` and the status guard.

  `@tallyui/pos`: add `orderEditLock`: why a stored order's Edit tab is locked (offline, storage, `held` while this till's live or parked sale holds the reopened order, or `reopen` while a reopened sale is still unsent).

  `@tallyui/core`: `decideOrderEdit` takes the connector's `fields` as an optional third argument and refuses a change to an unlisted field, or an unlisted compound address part, as `invalid`.

  `@tallyui/pos`: `useSale().holdsStoreOrder(orderId, { ignoreReceipt: true })` leaves out the live sale while its receipt shows, for the order-edit lock; without the option it is unchanged.

- 5680534: `useOrderEdit` wires a connector's `orderEdit` (ADR-100) to `OrderEditForm`: rows from the edit snapshot, one `update` per save, the `orderEditLock` lock, and a re-read of the order with `getOrders` after a save on the customer, an address or the status, so the View tab shows the store's recalculated totals.
- a9f7d80: isValidQuantity and QUANTITY_PLACES (ADR-091). updateQuantity and setQuantity now refuse a part or non-finite quantity, as addLine does, and splitLine refuses a part-quantity line with SPLIT_PART_QUANTITY.
- 6cc460b: resolvePartialLeg resolves an under-charged terminal leg on a cashier's press: void on the reader (new optional PaymentDriver.void) or a cashier-confirmed refund. The partial keeps who resolved it and when; a leg that had a partial is never removed, and the sale cannot be closed while one is unresolved.
- b032c99: `TenderPane` and `Tender` take `drivers` (a `PaymentDriverRegistry`) and `onOpenReaderSettings`. A device-capture method whose provider has a driver gets a tile with a reader status dot; selecting it shows the reader line above the keypad and turns Take into Send, which records one pending leg through the new `sale.collectTerminalLeg` and shows the terminal leg view until the reader settles. The leg counts as paid only once captured, and Complete sale stays the cashier's press. Without `drivers`, the pane is unchanged.
- 4862d4e: Terminal over-charges stay pending until the cashier voids the full amount taken or confirms its refund on the reader.
- bd4da78: An under-charged terminal leg (the reader took less than the leg) is kept as a pending partial, never recorded paid; a new external leg, a status change, removal and void are refused until it is resolved. It survives park and resume.

### Patch Changes

- 6ecb9a9: The till no longer voids an authorized or captured card-reader leg, and `removeTender` refuses to remove one that is pending or authorized. A reopened leg is never voided or removed at the till. The new optional `Payment.captureMode` records how the payment was taken and survives parking and resuming the sale. `collectTerminalLeg` sets it; a host that records a reader payment itself must pass the method's `capture.mode` as `addTender`'s `captureMode`, or the payment is judged as manual. Voiding a pending card-reader leg still does not cancel the reader.
- 6a1fcaa: A resumed register session now records the store session's id (`session.id` of the resume answer) in `server_session_id`, as ADR-078 decision 2 says, instead of the till's own id from `resumed.fromSessionId`. An open, counting or conflict session that already holds its own id there is corrected the next time its register's results are adopted; a closed, superseded or abandoned session keeps the old value (nothing in TallyUI reads the field yet).
- 93b6ff3: `sortProducts` treats a non-finite number (`NaN`, `Infinity`, `-Infinity`) as a missing value: it sorts last in either direction and keeps its input order. Before, a `NaN` key, such as `Date.parse` of a malformed date, broke the comparator and left the order unstable.
- Updated dependencies [39168da]
- Updated dependencies [e6d40a2]
- Updated dependencies [96af8f8]
- Updated dependencies [412f0c1]
  - @tallyui/core@6.8.0

## 6.7.0

### Minor Changes

- 3dfd721: Exports the `EscPosCodePageName` type, the names `resolveCodePage` knows.
- 80dbbdb: Add the `ICON_SETS` registry, `resolveIconSet`, and an Icons section with family previews in `DisplaySettings`.
  Add the device-local `ui.icons` setting, which defaults to `'auto'`.
- 06e189c: `buildReportDocument(table, meta, context)` turns a report panel's table into the `report` receipt document (WCPOS v2's envelope), for printing through the `report` receipt template.
- 0fc3a48: `ReportOrder` gains an optional `reference`, the number the store shows, set by `reportOrderFromStoreOrder` and `reportOrderFromPosOrder` when the store has given one.
- d905f20: Documents no longer claim to be WCPOS. Receipts, reprints, wcpos-template receipts, closure documents and report documents carry `software.name` 'TallyUI' unless the host names its software. Pass `ReceiptConfig.software.name`, `WcposReceiptOptions.softwareName` or `createClosureContext({ softwareName })`; a WooCommerce host passes 'WCPOS'.

### Patch Changes

- 89ef8ef: Receipts and reprints print the order id when the store's display id is empty, as the order reference already does.
- Updated dependencies [eb656a2]
  - @tallyui/core@6.7.0

## 6.6.0

### Minor Changes

- 0106357: Reports: `SalesFigures.brands` groups lines by their first brand like `categories`, from a new optional `brand` on the `LineJoin` answer and `ReportLine`. Lines without a brand are left out.
- 79c38fa: Reports: `SalesFigures.cashiers` groups gross by the cashier each order records (WCPOS v2 "Cashiers"); orders with none share the `''` row. `ReportOrder.cashierId` carries a till order's `cashierRef` or a store order's `cashierId`.
- 86a603a: Recount a store Z closure (ADR-093), as v2 does: `recountTenders` (cash, then every settled expected or counted tender, correction-only ones included), `recountCounted` (every tender typed, minor units at the currency's digits), `recountReason` (required, trimmed, at most 500 code points), `recountApproval` (approval fields hidden only for a real cashier with `manageClosures`), `settledOf` (settled drawer figures over the corrections), `useClosureRecount` (replay-safe correction id; credentials never kept) and `useStoreClosure` (one closure with its corrections, by id or the register's last).
- 59a8174: Reports: `SalesFigures.whereSold.channel` splits gross into in-store and online rows (WCPOS v2 "Where sold"). `ReportOrder.inStore` marks an order rung in store; `reportOrderFromStoreOrder` takes an `inStore` option and defaults to WooCommerce's `createdVia` of `woocommerce-pos`.
- 49d8d7e: Stock guard (PARITY 5-1), as in WCPOS v2. When the store's `preventOverselling` is on, `useSale().add` and `useSale().setQuantity` refuse a change that would sell more of a variant than its stock allows. The count covers every line of the variant, split lines included. Backorders `yes`/`notify` and the `backorder` status still sell, and a missing stock record refuses as "hasn't loaded on this device yet". The new option `stockFor(variantId)` gives the live stock; `add` falls back to the entry's own. `setQuantity` now returns its refusal (`string | null`) instead of `void`. Lowering or removing a line is never refused.

### Patch Changes

- Updated dependencies [2563bae]
- Updated dependencies [2b323bb]
  - @tallyui/core@6.6.0

## 6.5.0

### Minor Changes

- 80f9f17: A late refund counts on the session that pays it out (#1537, ADR-080 amendment 5). When a refund's applied answer lands after its own session closed, while another session is open, that session's drawer hands the money over and now counts it.

  - `pos_refunds` gains an optional `appliedSessionId`. Its schema goes from version 1 to 2 with an identity migration; `sessionId` is never rewritten.
  - `submitOrderRefund` takes an optional `openSessionId`, the register session open now. Apps must pass it: it stamps `appliedSessionId` on an applied answer that lands while a different session is open. Without it a late refund counts on no session, as before.
  - `deriveExpected`, the live expected, the close's approval gate and `till_expected` count an applied refund on `appliedSessionId ?? sessionId` (`refundCountingSession`).
  - `DrawerTerms` gains a required field, `lateCashRefunds`, and the register side sheet shows it as "Late refunds".
  - `writeClosure` lists each late refund in `breakdowns.late_refunds`, with its money by method, tax by rate and rounding, and keeps it out of the session's own tax rates, rounding and refund totals.
  - The Z document adds `has_late_refunds`, `late_refunds` (with display fields and the new `late_refund` label) and `late_refund_note`, from the new exported `LATE_REFUND_NOTE`, which the closure sheet also shows.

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

- 62849ce: The Z report subtracts cash rounding handed back by an applied `order.refund` v2 from `breakdowns.cash_rounding_minor` in the session that counted the refund. The refund total remains the cash handed back; v1 refunds are unchanged.
- Updated dependencies [2e92422]
  - @tallyui/core@6.2.0

## 6.1.0

### Minor Changes

- 788868e: `StoreOrder` gains an optional signed `cashRoundingMinor` (ADR-094), already counted in `totalMinor`. A store-sourced reprint shows it as the Rounding row, the WCPOS template prints it as a tax-free Rounding fee, and `reportOrderFromStoreOrder` carries it as `roundingMinor`, so a rounded cash sale read back from the store adds up. Connectors set it when the store records the till's rounding.

### Patch Changes

- Updated dependencies [788868e]
  - @tallyui/core@6.1.0

## 6.0.0

### Major Changes

- **Breaking:** `posRefundCollection()` is removed as a way to open `pos_refunds`. It now throws at start with an error that names `addPosRefundCollection` (ADR-097).

  **Migration (one line):** replace the `posRefundCollection()` entry in your `addCollections` call with `const refunds = await addPosRefundCollection(db);`, and pass `refunds` wherever the collection was used, for example `useRegisterSession`'s refunds option.

  **One-way storage:** `addPosRefundCollection` migrates `pos_refunds` from schema version 0 to version 1 safely. Once a till has opened this version, its data is at version 1. Never roll an app back to 5.x after that.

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

- ac645e8: `sale.voidRefusal(paymentId)` returns why `voidTender` would refuse a payment now, read from the live sale; `voidTender` runs the same check. The tender ledger checks it at the press and the cancel-payment view before each leg's `beforeVoid`, so the host's `beforeVoid` never journals a void the core refuses, even when the sale changed after the render. In development, passing `beforeVoid` without `afterVoid` warns once.

### Patch Changes

- 89febf1: `useProductEdit` stops waiting for the store after 15 seconds. A read ends with `read_failed`, a save ends with `unconfirmed`, and an answer that arrives later is ignored.
- 48ca15e: `useSale` refuses `startTender`, `setTender` and `addTender` with `TAX_EXEMPT_UNAVAILABLE` on a tax-exempt sale once the store's capabilities no longer offer exemption, so no payment is taken on a sale `finalizeOrder` would refuse. Turning exemption off stays allowed, and the sale pays again when the capability returns.
- Updated dependencies [a2b7192]
  - @tallyui/core@6.0.0

## 5.13.0

### Patch Changes

- @tallyui/core@5.13.0

## 5.12.0

### Minor Changes

- dcc71a5: Components: opt in to inline regular price, sale price and stock editing in the Products table by passing `edit` to `productsScreenColumns`. The editor surface is opt-in: without `edit`, the table and its columns are unchanged.

  POS: use `useProductEdit` to read a store snapshot on focus and commit a cashier’s change against it.

### Patch Changes

- 127b50d: Cart with `tenderLedger` and `noteSheet` draws an "Order details" button under the ledger in tender, so the exemption switch and reason can be reached there. `TAX_EXEMPT_REASON_REQUIRED` no longer ends with "Add it in the cart."
  - @tallyui/core@5.12.0

## 5.11.0

### Minor Changes

- ae9cd03: The customer display client renews its token when the connector's signalling has `renew` (ADR-096 item 7). It renews right after it collects a token, and 10 minutes after start when it holds a stored one. After that it renews at half the time left to the token's expiry, between 10 minutes and 24 hours. A renew with no answer is retried after 40 seconds, and only the latest answer is used. It saves the new token before using it, and keeps using it from memory while retrying a save that failed. A `token_refused` for a token the client no longer holds is ignored. A connector without `renew` behaves as before. A save that has not settled after 30 seconds counts as failed, and an uncoded renew error is retried like a lost answer.
- 55a2ca0: `salesFigures` takes `bucket: 'hour'`. On a one-day range it adds `hourly`, 24 points by the store's wall-clock hour, with `comparison.hourly` for a one-day comparison. `SalesHero` draws the hourly bars when `hourly` is present. The daily series stays the default (#1232).

### Patch Changes

- @tallyui/core@5.11.0

## 5.10.0

### Minor Changes

- 0ec7a55: A void now re-runs the cash rounding that depended on the voided leg, so a sale closes with one rounding entry in range instead of stacking a stale write-off with a new settle. `cashVoidRefusal` takes the sale's `cashRoundingParts()` as an optional third argument and then also refuses the void that a later cash leg's pick still depends on; anything that holds a sale should pass it (ADR-094 item 8, #1477). The `OrderBuilder` interface gains a required `getCashRoundingParts()`: an app's own hand-typed `OrderBuilder` fake or mock must add it (builders from `createOrderBuilder`, `createOrderManager` and `restoreOrderDraft` already have it).

  TenderLedger and Cancel payment pass the sale's rounding parts to the void refusal (#1477).

### Patch Changes

- 4f059e5: Setting a tender plan in the select or cancel view now clears a percent entry instead of treating it as money.
- 4a89dcd: The order builder keeps each cash-rounding entry's parts and re-runs those that depended on a leg when it is voided (ADR-094 item 8).
  - @tallyui/core@5.10.0

## 5.9.1

### Patch Changes

- @tallyui/core@5.9.1

## 5.9.0

### Minor Changes

- 920a48a: The till freezes staff-only tax-exempt reasons at checkout, enforces the store's reason requirement, and sends stored reasons only at order.create 13.
- d7eba93: The till can store a staff-only tax-exempt reason in `pos_orders` version 25 without changing existing sales.
- 694aff8: Cashiers can record a staff-only tax exemption reason that stays with a parked or reopened exempt sale without appearing on receipts or the customer display.

### Patch Changes

- a300a0c: `setTaxExemptReason` now accepts a reason in tender until a payment is captured or in motion, so a sale switched to tax exempt after Pay can still be completed.
- Updated dependencies [089be5c]
  - @tallyui/core@5.9.0

## 5.8.0

### Patch Changes

- Updated dependencies [b9381a5]
  - @tallyui/core@5.8.0

## 5.7.0

### Minor Changes

- 6815b01: `can` denies `editProducts` to a null or absent cashier (ADR-095).

### Patch Changes

- Updated dependencies [498c8f7]
  - @tallyui/core@5.7.0

## 5.6.1

### Patch Changes

- @tallyui/core@5.6.1

## 5.6.0

### Minor Changes

- 77b1bf9: Receipts, reprints and receipt templates now show one “Tax exempt” row in place of the tax rows on exempt sales with zero tax.

### Patch Changes

- @tallyui/core@5.6.0

## 5.5.0

### Minor Changes

- a26b6d0: Adds the plumbing for a tax-exempt sale: `ServerCapabilities.taxExempt` and order.create's optional `taxExempt: true`, sent at the order's content version only to a store whose connector declares it. `precheckCommand` refuses it from a server without the capability and on order.update, and an exempt payload must carry no tax. No connector declares it yet, and the WooCommerce transport refuses an exempt sale. Nothing changes for any other sale.

  pos_orders moves to schema version 24 (identity migration).

- fcb0216: Refuse to reopen store orders recorded as tax exempt (`TAX_EXEMPT_REOPEN_REFUSED`), preserve rate codes when resending an exempt sale, and require `taxExemptCoupons` to take a coupon on an exempt sale (`TAX_EXEMPT_COUPONS`).
- baec438: Tax exempt math and sale state, behind the store's `taxExempt` capability. `useSale` gains `taxExempt`, `taxExemptAvailable` and `setTaxExempt(on)`. Exemption is order-level: every line, fee and shipping row keeps its net and carries zero tax, inclusive-priced items included, and the order total is the sum of those nets. It can be turned on only before a payment is captured, and turned off with payments taken (the amount due rises). It is refused while saving, with a payment in motion, on the receipt, on an after-close sale and with a carried coupon (TAX_EXEMPT_UNAVAILABLE, TAX_EXEMPT_PAYMENT_TAKEN, TAX_EXEMPT_LOCKED), and on a sale with a line priced in the other tax mode, where adding such a line to an exempt sale is refused too (TAX_EXEMPT_CONVERTED_LINE). Coupons are priced against the taxed sale. Parking keeps the exemption. A resume on a store that no longer accepts exemption restores the taxed sale and shows TAX_EXEMPT_REMOVED. Reopening a refused exempt sale keeps the exemption and its quoted figures: each line keeps its rate and each fee and shipping row its net, whatever the store's rates are now, and switching exemption off restores each charge's entered gross. On a store that now includes tax in prices, reopening drops the exemption and resume shows TAX_EXEMPT_REMOVED. Finalize refuses an exempt sale on a prices-include-tax store. Nothing changes for a sale that is not exempt.

### Patch Changes

- 93b4b9c: Tell the cashier to finish the order in the store when it is tax exempt on the read after reopening.
- Updated dependencies [488a2d9]
- Updated dependencies [a26b6d0]
- Updated dependencies [fcb0216]
- Updated dependencies [251ab2d]
  - @tallyui/core@5.5.0

## 5.4.0

### Minor Changes

- ce68841: `useRegisterSession` returns `loading` while a bound register waits for its first session snapshot. `RegisterColumn` shows row skeletons instead of the open card while `loading` is true.

### Patch Changes

- 246c3eb: `useRegisterSession`'s `loading` ends when the session snapshot fails (logged) or `registerId` is empty.
  - @tallyui/core@5.4.0

## 5.3.0

### Minor Changes

- 9943567: ADR-048's rounding tolerance counts discounted lines on a store that taxes each discount as its own row. `TallyConnector` gains an optional `discountsAreTaxedRows`, and `needsAttention` takes a matching option, which `OrdersList` reads from the connector. When it is set, a `total_mismatch` bridge is a notice only up to ⌈(lines + fees + shipping + discounted lines) / 2⌉ minor units, where a discounted line is one the `order.create` payload sends with `discountMinor` above 0. Without it, nothing changes. `@tallyui/connector-vendure` sets `discountsAreTaxedRows: true`; an app that builds its own connector object must set it too. The vendurepos plugin must count its per-rate tolerance T from the same rows of the payload (vendurepos/app#532). The bound was probed on tax-exclusive lines of quantity 1; inclusive channels, quantity above 1, fees and shipping were not probed.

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

- fd25afd: **Behaviour change.** Cancel order on store and Give back and cancel are offered only while the register session that took every till payment is still open, and the outbox checks again when the store answers. An app that wires `onCancelOnStore` (5.1.0) loses the button until it passes `OrdersList`'s `openSessionId` and `useOrderOutbox`'s `openSessionId`. An app with no register sessions loses it. Once that session has closed, a manager must settle the sale in the store's admin.

  A refused sale left part paid on the store can now offer “Give back and cancel” through `OrdersList`'s `onReverseOnStore`. The WooCommerce connector implements the optional `RefusedOrderSettlement.reverse`: it voids only the till's recorded manual payments, then reads the order again before cancelling. The outbox's `reverseOnStore` keeps the attempt, command ids and confirmed voids across retries. The till names each payment to give back by hand and leaves that money out of its expected figures; if a step fails, the row stays in Needs attention with the confirmed progress.

  The cancel notice of 5.1.0 was wrong. It asked for cash given back after Cancel order on store to be recorded as a pay-out, which counted that cash twice against the store's figures. It now lists what to give back, and the till's expected cash, drawer terms and closure leave out the payments of an order cancelled on the store and each payment the store confirmed voided.

### Patch Changes

- 474f0bd: A fee or shipping charge entered in the other tax mode now keeps the cashier's entry on the stored order whatever the store declares (except under WooCommerce rounding). The Z, reopen, the first print, the reprint and reports tax it as entered, so they match the order's tax again. Before this, a 100 inclusive fee at 19% beside a 50 item at 7% gave a Z tax of 20 against 19, and reopen re-totalled 154 to 155. Only a `chargeTaxMode` store receives the entry on the wire; every other store gets the same order.create bytes as before. Apps and store plugins have nothing to do. Orders already stored by 5.1.0 never kept the entry, so they keep their one-unit drift; they are not rewritten.
- 809d968: `needsAttention` no longer lists a sale for a `total_mismatch` whose rounding bridge is within ADR-048's tolerance: |`bridgeMinor`| at most ⌈(lines + fees + shipping) / 2⌉ minor units, counted once for the whole order. The row still shows the rounding notice in Recent. A larger bridge, a `total_mismatch` without a bridge, and every other warning still list the sale.
- Updated dependencies [429e1ae]
- Updated dependencies [fd25afd]
- Updated dependencies [7cff720]
  - @tallyui/core@5.2.0

## 5.1.0

### Minor Changes

- 977dd67: A refused sale whose order the store created with nothing paid can now be cancelled on the store from the till. `@tallyui/pos` adds `canCancelOnStore`, `settledOnStore` and the outbox's `cancelOnStore`, and `useOrderOutbox` takes a `storeSettlement` option (the connector's `cancel` for the open store) and returns `cancelOnStore(orderId)`. The till stores where the cancel stands on the order as `storeSettlement`: `pos_orders` goes to schema version 22, an identity migration that is one-way, like version 21 (an older build opens a version-22 store but shows none of its orders; the sales it rings meanwhile are migrated in when the till opens at 22 again). A settled row (cancelled or gone on the store) leaves `needsAttention` and the outbox's `rejected` count, and `requeue()` never resends a row with a settlement. `discard()` now keeps a refused sale whose order the store created and resolves to false: the till settles that order instead. `OrdersList` takes `onCancelOnStore`, which adds "Cancel order on store" behind a confirm dialog; with it, such a row has no Retry, except a stock refusal, whose Retry reads "Try the payment again". `OrderSyncNotices` says where the cancel stands, never with the store's code or message.
- aba5fd7: A refused sale whose order the store created part paid can now have the rest recorded on the store from the till, with no new money taken. `@tallyui/core` adds `SettlePayment`, `SettlePayRequest` and `SettlePayResult`, and `RefusedOrderSettlement` gains an optional `pay`. The WooCommerce connector's `pay` reads the order, records the till's unrecorded payments under new ids only when the store's amount due is exactly their sum and the order is still open, then reads it again: only a completed order is `done`. `@tallyui/pos` adds `canPayRestOnStore`, `unrecordedLegs` and the outbox's `payRestOnStore`; `useOrderOutbox`'s `storeSettlement` option takes the connector's `pay` too and the hook returns `payRestOnStore(orderId)`. The attempt and its payment ids are stored as `storeSettlement` (kind `pay`) before the call, so a repeat sends the same ids; no schema change. `settledOnStore` now counts a `gone` settlement as settled only when the store had recorded nothing. `OrdersList` takes `onPayRestOnStore`, which adds "Pay the rest on store" behind a confirm dialog naming each payment to record; with it, a row with money recorded on the store has no Retry. `OrderSyncNotices` says where the pay stands, never with the store's code or message, and a cancelled sale with cash legs now asks the cashier to record any cash they gave back as a pay-out.
- 27a3830: A WooCommerce POS 2.0 sale the store refused after it had created the order now says so. The transport adds the order's `displayId` next to `orderId` in the refusal's `error.data`. The new `storeOrderLeft` in `@tallyui/pos` reads that order's reference and how much was recorded on it at the refusal. `OrderSyncNotices` shows it under the refusal sentence ("Order #1001 was left pending on the online store. Nothing was paid there.", or "left part paid" with the amount and the total), and uses the general refusal sentence in place of `invalid_payload`'s for such a sale. `needsAttention` keeps such a sale even when it was marked handled.

### Patch Changes

- 1584891: Cash rounding (ADR-094): a closed cash sale's rounding now stays under one increment. A cash part pick rounds against the sale's earlier rounding, so two cash picks of 3.33 at a 0.05 increment take 3.35 and then 3.30, closing at 6.65 rather than 6.70; a pick that reaches the rounded due settles the sale. The zero-remainder write-off goes on the last cash leg, falling back to the last leg only when no cash leg counts.

  `roundedPickTarget` takes the sale's live entries as a new optional third argument; a call without it rounds the pick on its own, as in 5.0.0.

- 79ccd4d: `@tallyui/pos` adds the pure `writeOffLeg` helper, which `addTender` and the tender pane's 16-entry check both use for the leg a zero-remainder cash write-off goes on (the rule is in the cash-rounding entry above), so the two always agree (#1365). Cycles of voiding an earlier card and taking cash at zero after a pick can no longer write off one remainder after another and undercharge the sale.
- f34ab3c: On a WooCommerce store, a sale with a fee or shipping could be refused by the server because a charge's receipt row was one cent off the amount sent for it. The till now sends each fee and shipping charge at its receipt row on WooCommerce-rounded sales, and the WooCommerce order's body is unchanged, as it is priced from the stored charge; the stored sale and its totals are unchanged.
- f20e9ed: On a tax-inclusive WooCommerce store, a sale with a till discount and a coupon could reach WooCommerce without the till discount when the coupon took off more tax than the discount, so the order total in WooCommerce was higher than the sale. The till now sends each line's discount net of its tax before the coupon, and the WooCommerce order always carries the line discount.
- Updated dependencies [2ef5a3d]
- Updated dependencies [b1962cf]
- Updated dependencies [aba5fd7]
- Updated dependencies [93fb2b9]
  - @tallyui/core@5.1.0

## 5.0.0

### Major Changes

- fe90c94: The sale rounds once in cash: a cash leg that settles after a void, or after a reopen with new lines, rounds the sale's unrounded remainder.
  So the customer pays the one rounded total.

  **Breaking signature change for outside callers:** `roundedDue` and `tenderRounding` take the sale's live rounding entries as a new last parameter; a caller that leaves it out rounds a sale that already has live entries a second time. `voidTender` now refuses to void a payment carrying a rounding entry while a later live cash payment carries one (`VOID_LATER_CASH_FIRST`; the pure rule is the new `cashVoidRefusal`).

  In the components, Cancel and void now voids the taken payments latest first, and a void the core would refuse never reaches `beforeVoid`.

- 6e28dd6: A payment leg is stamped with the session that took it, and counts only on that session's Z: a part-paid sale parked across a close, or a taken leg left in the cart by `cancelTender`, counts its cash in the session that took it. A pending or authorized leg is stamped when it is captured.

  **Breaking:** `useRegisterSession` now requires two options:

  - `drafts`: the app's `order_drafts` collection, or `null` if it never parks a sale.
  - `liveSale`: a getter returning `sale.registerView()` (`{ takenLegs, saving }`), or `null` if it has no live sale. The register is created before the sale, so read the sale through a ref:

  ```ts
  const saleRef = useRef<ReturnType<typeof useSale> | null>(null)
  const register = useRegisterSession({ …, liveSale: () => saleRef.current?.registerView() ?? { takenLegs: [], saving: false } })
  const sale = useSale(…)
  saleRef.current = sale
  ```

  Why: without them, cash taken in a session but not yet on an order (a parked sale's, or one still in the cart) is missing from that session's Z.

  `useSale` gains `registerView()`, `writeClosure` gains an optional `liveLegs` (callers other than `useRegisterSession` must pass both `drafts` and `liveLegs`), and `takingsByMethod` gains an optional third argument, `extra`, for taken legs no order holds yet.

  `startCounting` and `closeSession` throw `RegisterSaleSavingError` while the getter says `saving`: a completion is in flight or its failed save has not been cleared. Live figures omit its legs while saving, since the stored order may already count them.

  `useSale`'s `onSaleCompleted` is now bounded by `SAVE_TIMEOUT_MS` (60 s). After that the sale shows a failed save with Retry. `onSaleCompleted` must therefore be safe to call again with the same `posOrder` (same `posOrder.id`) while an earlier call is still running.

### Minor Changes

- e9b7baf: A taken tender leg is kept until voided: `setTender`, `startTender` and Back keep it, `removeTender` refuses it with `PAYMENT_TAKEN`, and `newSale` refuses an unfinished sale holding a captured one. The tender pane voids a till leg the store refuses instead of removing it.
- a502b9d: A cash payment taken through `addTender` records its own change, so `Order.paidMinor` and `changeDueMinor` no longer include change after a cash overpay; a cash payment with nothing due is refused.
- 501e189: A cash payment that settles a sale under its method's rounding records the difference in `Order.cashRoundings`, counted in the total and stored in `pos_orders` 21 (identity migration). A rounded sale needs a store whose connector declares the `cashRounding` capability on `ServerCapabilities`; without it the till does not round, finalize refuses an order with entries, and `precheckCommand` refuses `cashRoundings` as `invalid_payload`.
- 9cd0f2f: closureFigures reads a closure's figures with one rule (a missing value is unknown, never 0), and medianMinor is exported.
- d4c0002: A resumed paid draft keeps its parked tax rates for WooCommerce lines, fees and shipping until no parked leg is still captured or in motion (`OrderBuilderOptions.heldRates`).
- d104073: Add the parked needs_admin command outcome while preserving transport retries.
  Keep a marker on pending refunds and expose RefundNeedsAdminNotice with Check again.
  Tell cashiers when stuck sales need a manager in the store admin.
- e3884f0: A parked or live sale's cash rounding now counts on the Z of the session that took its leg, and `registerView()` returns `cashRoundings`.
- f6f5323: A sale's `complete`, `park`, `resume` and `switchSale` refuse with the new `REGISTER_CLOSING` while its register's close is in flight, and `registerView().saving` is also true while a park or resume is in flight, so a close refuses then (#1275).
- 97d9671: `useStoreRefundsInRange` reads a store's refunds by the day they were made, sorted into counted, unscoped, other-currency and orphan refunds. `SalesTotals` gains `refundBasis` and `grossAfterRefundsMinor`, so a report subtracts one named refund figure.
- 585bb79: The sales report and the Z carry a sale's cash rounding (ADR-094) as its own figure, so net, tax and rounding add up to gross. `SalesTotals` gains a required `roundingMinor`, and `netMinor` is now gross less tax less rounding, the pre-tax amount the product rows add up to; `ReportOrder` gains an optional `roundingMinor`, set by `reportOrderFromPosOrder`. `writeClosure` records a session's rounding as `breakdowns.cash_rounding_minor` (only when non-zero; `closures` stays at schema version 0), and `buildClosureDocument` shows it as `closure.cash_rounding` (`name`, `amount`, `amount_display`) with `has_cash_rounding`, labelled by the new `cash_rounding` label key ("Rounding"). The Taxes card and the taxes panel show a Rounding line when the period has one.
- b865f35: `useSale` returns `tenderHeld(paymentId)`, true when `setTender` keeps that payment. The tender pane offers the in-place terminal reference only for a payment `setTender` would replace, so a captured card payment a resumed draft kept with no `takenAt` no longer gets the input, and typing in it no longer records the card payment a second time.
- 3cd4444: useSale: a removal taken for Undo is now voided by any customer change (setCustomer, setAddresses, setTaxIds) or a re-tax, instead of re-taxing the restored item; restore() returns RESTORE_STALE for it. Park, resume, a new sale and the receipt still void it.
- 8e15960: A store sale now counts on its paid day. `ListOrdersQuery` gains an optional `modifiedAfter` filter (WooCommerce `modified_after`), and the WooCommerce connector lists it. The new `salesRangeQuery` builds a sales report's read: with `modifiedAfter` it fetches orders changed since the range start and created before its end. `reportOrderFromStoreOrder` places a store order on `paidAt`, or on `placedAt` when the order has none. So a WooCommerce order created in a report's range but paid after it now counts on its paid day, as in WCPOS v2.

  Upgrading: build a report's read with `salesRangeQuery`. A report that still reads a WooCommerce store with `dateRange: { after, before }` now loses every order paid on a later day than it was created, because the created-day read fetches it and `salesFigures` drops it from that day.

### Patch Changes

- 3132605: Back and a repeat startTender keep a pending or authorized payment leg, so a later capture is recorded.
- f0fac39: Back opens a v2-style cancel-payment view when money was taken. It lists the cash to return (each cash payment's own amount after its change), what is voided and what is refunded. A payment on a store-covered reopened sale that cannot be voided shows a refund line, and the sale can only be parked.

  A correction to #1214's note: only a cash `addTender` by amount with nothing due is refused with `NOTHING_DUE`. A `setTender` or old-draft cash payment still records the amount handed over until finalize nets it.

- 469e97a: On a store with cash rounding, a cash payment for picked items now rounds its own amount to the cash step and records its own rounding entry, so the change given matches the cash actually taken (for example, items of 3.33 paid with 5.00 take 3.35 and give 1.65 change).
  A later cash payment for the rest rounds only the rest. A card payment for picked items is never rounded, and picked items that round to nothing in cash are refused, with a message.

  While another payment is in progress, a cash payment for picked items must be a whole number of cash steps (`CASH_WAITS_FOR_PAYMENT`). A sale takes at most 15 rounded cash payments for picked items, so that the order the store receives stays within its 16 rounding entries (`CASH_PICK_LIMIT`, `CASH_PICK_ENTRIES_MAX`). Once the sale has 16 entries, a cash payment that would add another is refused, and the rest is taken by another method (`CASH_SETTLE_LIMIT`).

  New pure helpers: `roundedPickTarget` and `remainderEntriesMinor`.

- 75678a0: With a payment in progress, a cash leg that is not a whole number of cash steps is refused with `CASH_WAITS_FOR_PAYMENT` (ADR-094), instead of recording an amount no coins can make; the tender pane disables Take with the same message.
- c67f2b0: A paid draft with kept coupons stays priced when a WooCommerce tax rate changes between park and resume.
- cda1585: newSale refuses while a card payment is still in progress, with SALE_CARD_IN_PROGRESS, instead of dropping the leg.
- fd62b68: Only a cash method rounds its due (roundedDue, tenderRounding, tenderFigures); a non-cash method with a rounding increment keeps the exact due, as the leg it takes does.
- c283168: `useOrderOutbox`'s `record()` now resolves only once the outbox's pending count includes the order, so a screen that renders on resolve no longer shows one frame without its pending sale.
- db82f0d: `@tallyui/components`, `@tallyui/pos` and `@tallyui/storage-sqlite` no longer ship their `*.test-d.ts` type-test files, matching `@tallyui/core` and `@tallyui/primitives`.
- 2ebf613: A till now lowers its perpetual refunds to the store's figure after its newest applied closure, once nothing of its own is unsent, and raises them only from the store's figures at its newest closure number.
- 422a96b: A refund whose earlier answer was unknown stays pending when a resend is refused or unauthorized. This prevents a new attempt from sending a second refund for it, while resending the same refund still works.
- 1483634: Two sends of the same refund attempt at once (for example a double tap on Check again) now run one after the other. A lost answer can no longer let a new attempt send that refund a second time.
- 1c41466: A WooCommerce coupon replayed over a held paid draft's line re-prices at that line's parked tax rates, so the total and the coupon's discount tax do not move under taken money.
- aa37c6c: A reprinted cash-rounded sale shows its Rounding row.
- 01626c6: A resumed paid draft keeps its taken legs on Pay and Back instead of dropping them.
- dbbbc16: openStoreOrder, resume, switchSale and the idle settings reset refuse with SALE_PARTLY_PAID while the live sale holds a captured taken payment, as newSale does.
- 3b441fd: A resumed draft's captured payment with no takenAt (parked before 4.2) counts as taken: Back, removeTender and newSale keep it, and complete() stores it without inventing a takenAt.
- 837bb5f: `@tallyui/core/server` now installs in a store without react: `react` becomes an optional peer, and the built server entry imports no react, rxdb or rxjs. Core now exports the till's BigInt refund share, `refundableLines`, `priceRefund` and their types `RefundableOrderLine`, `EarlierRefund`, `RefundableLine`, `PricedRefundLine` and `PricedRefund`, with `roundRatio` and `RoundingMode`, from both its root and `./server`. `@tallyui/pos` re-exports the same functions under the same names. `SUPPORTED_REGISTER_VERSIONS` now lists 1, 2 and 3, the register versions the till builds.

  This is not a major change. No export is removed or renamed, and the `react` peer only loosens. `SUPPORTED_REGISTER_VERSIONS` is documented as the till's capability, and a server passes its own list to `precheckCommand`. A server that passed core's constant as its own list will now accept register versions 2 and 3.

- e5c8503: `StoreOrder.needsPayment` (optional) says the store reports the order still owes money; WooCommerce reads it from `needs_payment`. Reports label a store order's unpaid remainder `unpaid` when it is true, so Taken no longer counts it; when the flag is false or absent the remainder stays `unknown` and counts toward Taken, as before.
- 6fd93ca: Take is disabled while legs in motion cover the balance, and a stale NOTHING_DUE clears when a leg's status changes.
- 1fc5e66: A cash part payment that no cash can make is refused. The till offers the nearest payable amounts.
- 9d7ef3a: The WCPOS receipt template shows a cash-rounded sale's Rounding as a tax-free fee row.
- 5ac22b5: Keep distinct tax identities at the same rate separate in the Z tax table.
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

### Minor Changes

- 3ea4653: `createWebBluetoothSink({ device })` writes ESC/POS bytes to a BLE receipt printer over Web Bluetooth, through `createEscPosTransport`. The app supplies the `BluetoothDevice` from `navigator.bluetooth.requestDevice`, listing `BLUETOOTH_PRINT_SERVICES` in `optionalServices`, and decides when to disconnect; the sink connects if needed, finds the first known print service whose characteristic takes writes, and writes 20-byte chunks 20 ms apart, the last with response, then gives the printer 300 ms before resolving. No dependency is added.
- 2715c1a: `createWebUsbSink({ device })` writes ESC/POS bytes to a USB receipt printer over WebUSB, through `createEscPosTransport`. The app supplies the `USBDevice` from `navigator.usb.requestDevice` (which needs a user gesture) and keeps it between jobs; the sink opens it, selects configuration 1 if none is set, claims the first printer-class interface with a bulk OUT endpoint, or else the first interface with one, and writes in 4096-byte transfers; a stalled transfer tries to clear the endpoint's halt so the next job can print. No dependency is added.
- e546a27: `@tallyui/pos` exports `taxedLinesFor`, which gives each line and charge the tax mode its tax was rounded in before `taxLinesByRate` splits tax by rate.
- f3f85f7: A payment leg records `takenAt`, the instant the leg was captured, and keeps it through park, resume, reopen and the stored order. A leg added captured gets it at once; a pending or authorized leg gets it on capture; the pre-filled tender gets it at `complete()`. A value that is not an ISO instant is dropped, never the payment. `OrderBuilder.setPaymentStatus` takes an optional `takenAt`, set only on a move to captured. `pos_orders` moves to version 20 (identity migration, opened through `addPosOrderCollection`); like every pos_orders bump it is one-way.
- 61dbe03: `useStoreOrdersInRange` reads every store order in a range page by page, with WCPOS v2's download progress; nothing is stored.

### Patch Changes

- ca99ab3: `createEscPosTransport` passes a sink's `PrintError` on unchanged, so a printer the WebUSB or Web Bluetooth sink cannot print to fails its job with code `unsupported` instead of `failed`.
- 99d6063: `useStoreOrdersInRange` ends a read with an error when a page says there is more but adds no new order and no unreadable one, so a store that keeps repeating a page stops, unless that page reports unreadable orders.
- faa5656: `useStoreOrdersInRange` stops a read whose `hasMore` page adds no new order even when that page reports unreadable orders, and counts unreadable orders only from the first page and from later pages that add a new order, so a store repeating such a page no longer pages forever.
  - @tallyui/core@4.2.0

## 4.1.0

### Patch Changes

- @tallyui/core@4.1.0

## 4.0.1

### Patch Changes

- af47cbc: A reopened refused sale keeps the payments it already took when the cashier tenders the rest.
  - @tallyui/core@4.0.1

## 4.0.0

### Major Changes

- c83dcda: **4.0.0: the till's customer-display API takes a device key.** This is a breaking change for apps that implement `DisplaySignalling` or call `createTillPairing` or `createTillDisplayService`.

  Migration:

  - `DisplaySignalling`'s nine till methods take `TillDevice { deviceId, deviceKey }` in place of `deviceId`. Implement the new `registerDevice`, and handle the `device_refused` refusal.
  - `createTillPairing` and `createTillDisplayService` take `device` (from `createTillDevice`) in place of `deviceId`.
  - Store the device key next to the device id, and never replicate it. An existing till registers on first use and keeps its paired displays.

### Minor Changes

- 4843172: `analyzeScanTrace` (v2's barcode Test panel verdict): a scan or not, the code, the gaps, and one-tap fixes as `threshold`/`minChars`/`prefix` patches; `replayWedgeDetector` also reports `minAvgGapMs`.
- c91ae8c: `app_settings` keeps `cart.columns` (the Cart's columns, shows, display options and order; unknown columns, fields and ids are dropped) and `cart.openOrdersPosition` (`top` or `bottom`, default `bottom`), per device.
- 16e40a3: Show tendered cash and change for picked units on the customer display, count only the applied money as paid, and refuse picks above the balance less payments in motion.
- f6bf0ac: `addTender` takes `tenderedMinor` for a cash leg with picked units: the leg records the pick's money and keeps the amount handed over and the change.
- 5c4c408: A fee can be a percentage of the cart (`percent` on `addFee` and `updateFee`). The builder recomputes it from the lines after coupons on every change; a finalized order stores and sends its fixed amount.
- bd5b295: A fee or shipping charge takes an optional `amountIncludesTax`, so its amount can include tax, or exclude it, whatever the store's mode is; the order and its payload stay in the order's mode.
- fd522b2: `toCustomerInput` and `toCustomerPatch` turn customer form values into what `createCustomer` and `updateCustomer` take, with WCPOS v2's rules: billing's name and email follow the customer's, a linked shipping is billing's copy, and an address is sent whole.
- b6e936c: **Breaking for DisplaySignalling implementers**

  - The nine till methods take `TillDevice { deviceId, deviceKey }` in place of `deviceId`, and `registerDevice` and the `device_refused` refusal are new.
  - `createTillPairing` and `createTillDisplayService` take `device` (from `createTillDevice`) in place of `deviceId`.
  - Migration: a plugin adds the register route and checks the key on every till route; an app stores the key next to the device id (never replicated); an existing till registers on first use and keeps its paired displays.

  A till now proves itself to the store with a key the store issued, so knowing a till's device id is no longer enough to act as that till on its customer displays.

- ad3f7f6: The customer-display settings say when the store no longer recognises this till, instead of asking the cashier to sign in again.
- d4cd713: A parked or re-taxed sale keeps its split lines: `restoreOrderDraft` no longer merges equal lines. `AddLineInput.separate` adds a line that is never merged.
- d0c69d6: `openDrawerJob(profile, id)` builds a cash-drawer kick job (kind `'drawer'`) for an ESC/POS printer, and `canOpenDrawer(profile)` says whether a printer can take one.
- 1d13ca2: `escpos()` gains `underline`, `invert`, `barcode` (CODE128 and EAN13) and `qrcode`, with the new `EscPosBarcodeOptions` and `EscPosQrOptions` types. `barcode` and `qrcode` throw a `RangeError` before writing anything when a value cannot be encoded. Existing commands and `encodeEscPos` output are unchanged.
- e4d9851: `renderEscpos` and `encodeThermalTemplate` print a thermal receipt template as ESC/POS bytes: styles, wrapped text and rows, rules, CODE128, EAN-13 and QR codes with a text fallback, feeds, cut and drawer, following WCPOS v2's renderer. Nothing uses them yet.
- 036b664: The order view says which of a sale's tax IDs, custom fields and edited SKUs a downgrade did not send to the store (`extrasNotSent`, ADR-092 condition 1).
- 64e8323: `@tallyui/pos` now exports `tillLegsTheStoreRefuses`, the ids of the till legs a reopened sale may not keep once the store's own locked legs cover its total, the same rule `finalizeOrder` refuses at completion (ADR-090 gate 36c).

  The tender pane disables Complete on a reopened sale whose store payments already cover it while till money sits on the sale, says "The store already holds this sale's payment. Remove the {amount} taken here to finish.", and offers a Remove payment control on each such leg. Its refund-due line now reads from its own `pos_checkout.refund_due` key.

- d034d9f: A store can report the lines whose figures it computed differently with the new `line_figures_mismatch` warning, which `parseCommandResult` and `knownWarnings` accept. `moneyDivergence(order)` gives a sale's differing order figures and line ids, and the orders list counts the differing lines.
- 250fd29: `networkSinkFor(profile)` prints to a network Epson printer over ePOS-Print or a Star printer over WebPRNT from the browser, through `createEscPosTransport`. `createEpsonEposSink` and `createStarWebPrntSink` build the sinks directly.
- b084d5a: `OpenSaleTabs` shows how long a parked sale has waited, in hours and in the warning colour, once it has waited an hour; `OpenSale` gains `parkedAt`.
- 1821a2c: The till sends a sale's untaxed customer addresses at order.create 11 (`UNTAXED_ADDRESS_ORDER_CREATE_VERSION`, now `ORDER_CREATE_MAX_VERSION`) when the store's cap is 11 or more and the sale meets 10's requirements; every other sale's version and bytes are unchanged, and below 11 the addresses are dropped, never an error. `finalizeOrder` stores the customer's non-empty addresses on every order. `pos_orders` goes to schema 17 (identity migration, one-way like 16): `sentVersion` and `downgradedFrom` may be 11.
- 74191f9: `@tallyui/core`: order.create version 12 is 11 plus `customer.taxIds`, a catalogue line's `sku` and order `meta`, as informational fields, with their shape and bound checks in `precheckCommand` and the `ORDER_TAX_IDS_MAX`, `ORDER_TAX_ID_TYPE_MAX`, `ORDER_TAX_ID_VALUE_MAX`, `ORDER_META_MAX`, `ORDER_META_KEY_MAX` and `ORDER_LINE_SKU_MAX` constants (ADR-092).

  `@tallyui/pos`: the till sends a sale's tax ids, meta and edited catalogue SKU at order.create 12 (`INFORMATIONAL_EXTRAS_ORDER_CREATE_VERSION`, now `ORDER_CREATE_MAX_VERSION`) only when the store's cap allows it, and `pos_orders` goes to schema 18 (identity migration, one-way like 17) to store them and `attentionHandledFor`. `markAttentionHandled(orders, orderId)` marks a refused or warned order handled, and `needsAttention` leaves it out until a requeue gives it a new command id.

- d5f08c7: order.create version 9 (#790, ADR-088): the order builder splits each store-priced coupon over its lines, `finalizeOrder` stores the split (`PosOrderCoupon.lines`, `PosOrderCouponLine`), and the till sends it as `coupons[].lines` when the server advertises 9. Below 9 every payload is byte for byte as before. `pos_orders` goes to schema version 13 (identity migration, one-way) and `ORDER_CREATE_MAX_VERSION` is 9.
- 1f3eae7: The order outbox sends a reopened sale (a `pos_orders` row with `storeOrderId`) as `order.update` v1, never
  `order.create` (ADR-090 decision 4). New `toOrderUpdateEnvelope`; `toOrderCreateEnvelope` throws for such a row.
  `OrderOutboxOptions.transport` and `useOrderOutbox`'s `transport` take `OrderCreateEnvelope | OrderUpdateEnvelope`.
  Nothing writes `storeOrderId` yet.
- b153da4: `OrderOutbox.discard(orderId)` and `useOrderOutbox().discard` remove one rejected sale.
- 383f99c: `createClosureContext({ currency, store, … })` builds the `ClosureContext` for `buildClosureDocument` and `buildXReportDocument`. It has one money formatter (`formatDecimalMoney`, at the currency's minor-unit digits) and English defaults for every closure label (`ENGLISH_CLOSURE_LABELS`), so apps no longer assemble it by hand.
- e5a6a60: `reopenRefusedOrder` takes `closures`; a carried sale whose closed session's closure counted it reopens after close and is re-sent with its original time and register, no session and `countedInClosureOf`. `finalizeOrder` refuses `AFTER_CLOSE_PAYMENTS_CHANGED` when such a sale's payment legs, fees, shipping or tax changed, or its total is not the legs' sum; `useSale` holds those legs. `stampSession` returns an order with `countedInClosureOf` unchanged, in no session.
- 0f04e08: A store-priced coupon can be carried (refused at send, charged at its price) and is sent as line discounts, never as a coupon. pos_orders goes to schema 19.
  A carried sale parks and resumes with its figures, refuses coupon changes with COUPON_CARRIED, and refuses tender once edited with COUPON_CARRY_STALE.
  `reopenRefusedOrder` carries a refused sale's coupons at the amounts charged, refuses with `coupon_carry_inexact` and `toCollectMinor` when it cannot, and takes `{ withoutCoupons: true }` as the explicit drop.
  Receipts show a carried coupon as a row on each line it priced, labelled `coupon <code> not accepted at send`.
  `isCarriedCouponLabel` tells whether a receipt row is a carried coupon's label.
  A refused coupon sale in a store whose prices include tax carries the exact amount each line was charged when one coupon priced the line, and a carried coupon's receipt rows add up when its lines are in both tax modes. `{ withoutCoupons: true }` refuses `carried_draft_exists` when a carried draft is already parked.
  A plain `reopenRefusedOrder` no longer drops a coupon sale's coupons: pass `capabilities` (order.create 4 or later) for the carry, and `{ withoutCoupons: true }` for the old drop.
- 048fbcf: `pos_orders` goes to schema version 14 (identity migration, one-way, ADR-090 decision 5): a reopened sale's `storeOrderId` and `baseRevision`, a line's, fee's and shipping line's `storeLineId`, and a payment's `storePaymentId`. Nothing writes them yet, and `order.create` never sends them.
- bc9a686: `pos_orders` goes to schema version 15 (identity migration, one-way, ADR-090): `baseRevision` may be 128 characters, and a sale may store `refundDueMinor`. Nothing writes `refundDueMinor` yet. The store-order rebuild accepts a revision of up to 128 characters, down from 255.
- fed2ec4: `pos_orders` goes to schema 16 (identity migration, one-way): a payment may store `methodId`. `addTender`/`setTender` take an optional `methodId`, kept through finalize, parking and reopen. The outbox sends it only to a store whose order.create cap is 10 or more (then as version 10); below that every payload is unchanged. New `takingsByMethod`; `reportOrderFromPosOrder` keys a leg with a methodId by its kind and id (`legMethodId`; optional `methodTitle` labels it by its own id). Register rows and payloads are unchanged.
- 602a062: The order outbox no longer sends a reopened sale whose `order.update` it cannot build. It keeps the row pending, holds that store order's later rows behind it, and shows it in Needs attention (`UPDATE_UNSENDABLE`). New `isRequeueableOrder(order)`: `requeue()` no longer resends a reopened sale refused with `reopen_required` or `revision_conflict`.
- d7435c8: Receipts and the orders list show what the store owes back on a reopened sale as Refund due (`ReceiptData.refundDueMinor`, `refundDueOf`); the receipt's change no longer includes it.
- dff26e6: New `reopenStoreOrder` reopens a store order from the detail read the cashier opened. It refuses the order before anything is sent when:

  - its status is cancelled, failed or trash;
  - a product is gone from the till's catalogue;
  - it has been paid more than its total;
  - any W2 rebuild check fails.

  It also refuses an order this till already holds: pass `useSale().holdsStoreOrder` as `openHere`.

  Otherwise it sends `order.reopen` with that read's revision, reads the order again and builds the cart from the new read. The pre-check uses the sale's per-customer tax context (`taxContextFor`). When the answer is unknown, the result carries the envelope; pass it back as `resend` to retry with the same command id.

  New `useSale().openStoreOrder` loads the result into an empty sale. Locked store payments no longer stop `closeSale` or `switchSale`.

  `isReopenOffered` now also needs `orderCreate` 5 or more. A parked reopened order keeps the store's prices when it is resumed.

- 4e9fd98: finalizeOrder completes a reopened store order (ADR-090): it writes the store ids, the base revision and the refund due, and the row is sent as order.update.
- 58602f6: A sale's `Order` can carry the store order it reopens (`storeOrder`), the store's ids for the lines, fees and shipping it keeps (`storeLineId`), and the payments the store already holds (`storePaymentId`, `locked`). These ids survive resume, re-tax, charge edits and line splits. A locked payment is never removed, voided or replaced by a tender. With no store ids set, nothing changes.
- e3afcfa: `useBarcodeScanner` takes an optional `fieldPolicy`. The default, `'reset'`, keeps today's rule (keys typed into an input or textarea are never scanned); `'ignore-editable'` also leaves keys typed into a select or a contentEditable element alone.
- 98a0b9a: The wedge detector and `useBarcodeScanner` take an optional `gapRule`. The default, `'folded'`, keeps v2's folded average; `'every'` requires every gap in a burst to be under the threshold, so a slower key drops the burst and starts a new one.
- bbe2e73: `useBarcodeScanner` takes `fieldPolicy: 'hold-money'`: as `'ignore-editable'`, except that a money field (an input with `inputmode="decimal"`) holds its keys until the run is known, so a scan never types into an amount and other runs go in at the caret as typing.
- e826ec0: `sendOrderReopen` sends an online `order.reopen` v1 command, at most one per order in flight, and
  `isReopenOffered` says when Re-open is offered (ADR-090).
- 17a248e: The tender reducer takes WCPOS v2 split V1 additively: `thenWays` on the fixed plan, `entryMode` with `set-entry-mode`, `percentOfMinor`, and pure `tenderFigures`. `SplitTab` is deprecated.
- 8d6fa8b: `useSale` takes an optional `tenderGate`, awaited before a tender starts; a refusal stays on the cart and shows its message. Without it `startTender` is unchanged.
- 5b1ac68: `toOrderUpdateEnvelope` builds at order.create version 5 or more, so a reopened sale never drops the store's fees and shipping; a store capped below 5 gets `UnsupportedOrderVersionError(5, cap)`. It refuses a row without `baseRevision` or without figures, and it pairs kept items' store ids by client id rather than by position (ADR-090). `toOrderCreateEnvelope` is unchanged.
- 9169717: `app_settings` gains `print.autoPrintReceipt` (default false) and `print.templatePrinters` (template id to printer profile id, default `{}`). They are device-local, with no schema change.
- 7a6075b: `@tallyui/core` adds the `ProductTerm` type and an optional `getTerms` product trait, so a connector can report a product's terms (facet values, tags, brands) each in its group; without it a product has no terms.
  `@tallyui/pos` adds `productTerms`, `listTermGroups` (each group and term once, sorted by name like `listCategories`) and `hasTerm`.
- 30c0cbf: The refund due on a reopened sale now reaches the receipt templates, ESC/POS, the WCPOS template data and the customer display, never as change (ADR-090 gate 36).
- 6247788: `register_sessions` moves to schema version 2. Rows gain `count_note`, the cashier's note on the close count, which the migration sets to `null` on every older row; new sessions start with `count_note: null`. `closeSession` takes `note`, and the closure freezes a non-blank note as `breakdowns.variance_note`.

  **Upgrade notes**

  - Apps already open the collection with `await addRegisterSessionCollection(db)`, which migrates a version-0 or version-1 collection and keeps the register document.
  - **Storage is one-way.** Once a till has opened this version, `register_sessions` is at schema version 2, and an older build shows no sessions until it is upgraded again. Never roll an app back across this version, and never open a second session while it hides the first.

- 54c7d97: Reports: the period sales report counts a reopened sale's till money only, leaving out what the store already held, as takings do, and the Z report's breakdowns flag `tax_includes_store_paid` when its tax rates include tax on amounts paid earlier in the store (`TAX_STORE_PAID_NOTE`).
  The closure sheet shows that note when the flag is set.
- ccb6a1e: New `resolvePrinter`, which picks the printer profile for a receipt template: the cashier's pick for this print, else the device's per-template override, else the first printer that fits the template by paper (the default printer first). Ported from WCPOS v2. Also `templateColumns`, the column counts a thermal template's paper fits.
- 3b8de1b: A restored draft (resume, re-tax, a reopened store order) keeps every line, discount, fee, shipping and payment id and its `createdAt`, so a re-tax no longer renews ids and a store-priced coupon survives it. The builder's add and apply inputs, and `OrderBuilderOptions`, take an optional `id` / `createdAt`; a taken id throws.
- b11a976: A parked draft with a captured or in-motion payment resumes with its parked coupon amounts; they re-price only once the payment is voided. `restoreOrderDraft` takes `keepCoupons`.
- 25c2133: A resumed or re-taxed sale re-derives each class-taxed line's tax rates from the current tax context (`LineItem.taxFromClass`); lines added with given rates, drafts parked before this change and paid drafts keep theirs (`restoreOrderDraft` option `keepTaxRates`).
- f1c118f: useSale refuses line and total changes while a till payment on the sale is captured, pending or authorized (SALE_HAS_PAYMENT); void the payment to change the sale.
- 43b5e78: useSale takes a `removal()` before a remove and `restore()`s it, for an Undo on the removed-from-cart toast.
- a4568f8: `useSale().setMeta(key, value)` sets one custom field on the sale in the cart (null removes it; a key starting with `_` is refused). Fields park and resume with the draft, are stored on the order, and go to the store at order.create 12 when the server lists it.
- 90d4b5f: On the receipt stage, `useSale`'s `add()` now starts the next sale (as `newSale()` does, on the default customer) and adds the entry to it, so a tap or scan after payment begins the next sale as in WCPOS v2; if the new sale is refused, `add()` returns that refusal and adds nothing. Every line and total change on the receipt (`setQuantity`, `addFee` and the rest of the line-lock set) is now refused with the new exported `SALE_FINISHED` ("This sale is finished. Start a new sale to change it.") instead of `SALE_HAS_PAYMENT`. `startTender()` (with or without a `tenderGate`, including a gate that answers after the sale completed) and `cancelTender()` now refuse on the receipt with `SALE_FINISHED`, so a finished sale can no longer be moved back to tender and completed a second time.
- fa7ba60: `useSale().setAddresses(billing, shipping)` changes the picked customer's addresses on the open sale, re-taxing it like `setCustomer`, in the cart only (`ADDRESS_CHANGE_REFUSED` otherwise). A reopened refused order keeps the addresses it was stored with.
- 28351ff: `useSale().setTaxIds(taxIds)` sets the sale's tax ids in the cart (a guest sale and a sale past the cart refuse them); they park and resume with the draft, are stored on the order, and go to the store at order.create 12 when the server lists it. A tax id list the store could not take is refused when it is set (by `setTaxIds` or `setCustomer`) and before any tender, the country is upper-cased, and a reopened order keeps its tax ids.
- b06d09c: `useSale().updateLine(lineId, { name, sku, regularUnitPriceMinor })` edits a cart line; a line whose name or SKU differs no longer merges with a new scan of the same product, and an edited catalogue SKU goes to the store at order.create 12 when the server lists it.
- 21ecf2b: `salesFigures` totals carry `medianMinor` and `largestMinor` (v2's Orders card figures).
- c4075a9: `splitUnitLines(order)`: each line's charged money for a unit split.
- 3a9d3ec: Split a payment by units of a line: `set-split-units` picks units, `tender-started` with `paymentId` freezes them to that payment, and `paidUnitsByLine` / `unpaidUnitsByLine` / `pickedUnitsMinor` price the picks exactly. `TenderState` gains `pickedUnits` and `unitAllocations`.
- 2bdae98: Adds an optional, online `closures` connector surface (ADR-093): read the store's Z closures, append a recount and record a reprint. `Correction` and `ApproverCredentials` move to core (pos and the Woo connector re-export them); `Correction` gains `late_refund`, which `deriveSettled` counts on the refund side. The Woo connector implements it for WCPOS 2.0.
- 6b68595: `addTender` counts the units of a pending or authorized leg as taken, and the new `heldUnitsByLine` gives each line's units held by captured and in-motion legs (#1133).
- 0a10a50: A tender plan records the payment ids on the order when it was set (`TenderPlan.before`, optional), and its legs are the captured legs not in that list. Voiding a payment taken before a split, or a pending one capturing later, no longer shifts the split's count or its shares. `TenderPlan.from` is deprecated and read only for a plan without `before` (#1133).
- 17ef951: The tender pane shows a reopened order's refund due (its locked legs beyond the new total) as "Refund due", never as till change, and `@tallyui/pos` now exports `lockedRefundDueMinor` (ADR-090 gate 36).
- a258b43: `useSale`: a tender start is seen by a `setCustomer` or `setAddresses` in the same tick, which now refuse as they do in tender. A re-tax while the tender gate runs now shows the new `TENDER_SALE_CHANGED` instead of dropping the Pay tap silently.
- bba11e1: A payment leg records the units it paid for (`Payment.units`), and the tender pane rebuilds its unit allocations from the order's legs when it mounts again (#1133). `addTender` refuses units on a line that is not on the order, or more units than the line has unpaid.
- c900357: Add `TileFields`, `TILE_FIELDS`, `DEFAULT_TILE_FIELDS` and `normalizeTileFields`, and a device-local `catalogue.tileFields` app setting that says which words a catalogue grid tile shows. The default is today's tile (name, price with its on-sale strike, stock status); no component reads it yet.

### Patch Changes

- 7b30c77: closeSession stores the count note trimmed.
- fae1b1a: `@tallyui/core` adds `MoneyFormatProvider`, `useFormatMoney` and `useCurrencySymbol`. `@tallyui/pos`'s `CurrencyProvider` renders the provider, and every `@tallyui/components` money amount and money-input symbol now reads the store's money format when one is provided. Without a provider, nothing changes. `discountLabel` takes an optional formatter as its third argument.
- bfb1ad0: Show the unsendable-update message and Retry for pending reopened sales. Tell cashiers to reopen again after a reopen-required or revision-conflict rejection, and offer Retry only when the outbox can requeue the order.
  The unsendable-update message now tells the cashier what to do.
- 81198d2: `formatMoney(money, locale, format)` takes an optional store money format (`MoneyFormat`: currency position, thousand and decimal separators, decimals, symbol), as WooCommerce stores set them; without one it reads exactly as before, through Intl. `@tallyui/pos`'s `CurrencyProvider` now formats through it, and its `CurrencyFormat` type is `MoneyFormat`.
- ac46fa5: The `DisplaySignalling` docs now say the till's `deviceId` is a bearer secret on some backends (ADR-085, #753): an implementation never logs it, puts it in an error, a response or a display's view, or returns it to another device. The pairing and display service options say the same.
- 65030d5: The customer display counts only captured payments as paid; failed, voided, pending and authorized legs no longer show in Paid so far.
- 2efd121: On the receipt, the finished sale also refuses tender, note and customer changes with `SALE_FINISHED`.
- 2558765: `selectClosureRows` now counts a closure with no `store_key` as the scope's store, as renumbering already does (#665), so a keyless closure that was renumbered shows in this store's Z-report list. `openSession` without `storeKey` is deprecated: it warns once (not in production), and `storeKey` becomes required at the next major.
- e48cac6: `minorToMajor` is exported from the `@tallyui/core` root and `minorUnitDigits` from `@tallyui/core/server`, so each money converter has one name everywhere. `currencyDecimals`, `moneyToMajor` and `@tallyui/pos`'s `minorToDecimal` are deprecated in their favour; nothing is removed.
- 61846d3: The tender pane offers every manual-capture payment method the host passes, records each as its wire method plus its own `methodId`, and labels ledger, takings and report rows with the method's title; takings and report rows key by kind and id (`legMethodId`), so two methods never merge. `takingsByMethod` returns an object with no prototype; read it with `Object.hasOwn`, not `hasOwnProperty`.
- 86533d4: Deprecate the 16 customer-display tuning constants and keyboard-wedge helpers as internal; they leave the public entry at the next major.
- 1f40158: `ratePpmFromPercent` now comes from `@tallyui/core`; the export and its behaviour are unchanged.
- d641cdf: - `reopenRefusedOrder` refuses a row carrying a store order (`store_order`).
  - Locked store payments (`storePaymentId`) no longer count in register takings, drawer, method totals or the unsynced total.
- e020d0e: A scanner prefix or suffix longer than one character (such as an AIM symbology id) is now stripped from the edges of a scanned code; before, only a single-character prefix or suffix was ever stripped.
- 23af8bf: Reprints and Reports recompute the per-rate tax split of a WooCommerce sale with a converted line instead of
  trusting the stored one, which was wrong for sales finalized before the previous fix (ADR-065). Stored orders
  are not rewritten.
- 47b5f78: At register contract 3 a register open, take-overs included, goes as version 3, which a store requiring manager approval needs (#1105).
- 1f298cf: Register figures and closures keep a payment method id named like an Object.prototype member (`__proto__`, `constructor`) as an ordinary key, instead of dropping it or writing to Object.prototype.
- 28fbf39: Register: a closure stored with no `store_key` counts as this store's when a refused closure number is renumbered (#665).
- 49af156: `useSale` no longer moves a sale's total through its store-priced coupons while a till payment is captured or in motion: stale coupon prices are not priced again automatically then, and `repriceCoupons()` refuses with the same refusal as the other line and total changes (`SALE_HAS_PAYMENT`, `SALE_FINISHED` on the receipt, or `SALE_SAVING`). The coupons stay stale, so `startTender()` and `complete()` keep refusing with `COUPONS_REPRICING` until the payment is cancelled; then they are priced again. On the receipt, `voidTender()` and `removeTender()` now refuse with `SALE_FINISHED` and leave the finished sale's payments as they are. `SALE_HAS_PAYMENT` now reads "A payment was taken on this sale. Cancel the payment before changing the sale.", after the Cancel payment button, and `setTenderStatus(id, 'failed')` clears it once no payment is live.
- 499bd46: An unedited catalogue SKU longer than 100 characters no longer reads as edited, so it no longer lifts a sale to order.create version 12.
- 594a53b: Recording a tender keeps the split view open while units are picked, so the Split control matches the picks.
- cc7dbb2: set-split-units refuses a pick above 0 while a plan is set; close-split, set-plan, clear-plan, arm-custom and request-cancel clear the picked units; tender-started takes an optional units (the recorded leg's own) and freezes those, not the raw picks; TenderPane's Take attaches only the picks that stand on the order and passes them to tender-started. A host that owns tenderReducer can no longer record stale picks on a leg or in unitAllocations.
- 73a01d3: A voided leg in a split-by-items plan frees its lines again.
- 1a544e7: Internal tidy: `allocateOrderDiscount` uses the shared largest-remainder routine, and the order builder applies line and order discounts through one helper. Behaviour and exports unchanged.
- 9e8f104: Internal tidy: the customer-display modules share one system clock, one set of sale actions and one way to make a display call. Behaviour and exports unchanged.
- 3ff125d: Internal tidy: the order and register outboxes share one retry-delay function and backoff defaults, and the order outbox validates an advertised order.create max in one place. Behaviour and exports unchanged.
- c83bb01: Internal tidy: the register hook and `writeClosure` build payment ledger rows with one function, and the conflict take-over and abandon actions share one fresh read. Behaviour and exports unchanged.
- 6a7f41b: Internal tidy: the WooCommerce coupon source and discount codes share one customer-id check. Behaviour and exports unchanged.
- a1363ea: Internal tidy: the Vendure price fingerprint builds each variant's entry in one place, order history reuses its one tally-fields option, `REQUIRED_MULTI_INSTANCE_BY_ENGINE` keys on `WEB_STORAGE_ENGINE`, and stale planning and version comments are corrected. Behaviour unchanged.
- a9111fc: order.create 12 drops a tax id or meta entry the store's shape check would refuse (an empty type, value or key, a `_` key, a duplicate key, a country that is not two letters, or entries past the maximum) instead of sending it, so one bad extra never holds the sale.
- a171cf5: `precheckCommand` refuses an order.create 9 payload that carries a customer address without `taxAddress` (#790).

  The order outbox treats an `unsupported_version` downgrade that would not go strictly lower, or would stay above the store's cap, as a terminal rejection instead of resending (#790).

- 5c4711c: Fix: a WooCommerce-rounded sale with a line priced in the other tax mode recorded a per-rate tax split
  (`taxByRate`, sent to the store, and the Z report's per-rate figures) that differed from its printed receipt. The
  receipt, the recorded split, Reports and the Z report now share one rule.
- 1d0e548: In WooCommerce mode, a fee line's tax rounds each rate, then sums, as the store totals it (#1131).
- 099c8bc: In WooCommerce mode a shipping line marked `none` is untaxed, as the store saves it.
- 70ead22: In WooCommerce mode, a shipping line's tax rounds each rate, then sums, as the store totals it (#1120).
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

### Minor Changes

- 2879bfd: `useStoreSettings`'s `ready` state gains `refresh()`, which re-reads the store's settings in place for v2's tax sync button, with `refreshing` and `refreshError` (#771).

### Patch Changes

- 6b16ac6: order.create v4+ sends the right tax-exclusive line discount for a tax-inclusive line that has a till discount and a store-priced coupon; 3.19.0 took the tax after the coupon (#786).
- Updated dependencies [749894f]
- Updated dependencies [5f3475b]
  - @tallyui/core@3.20.0

## 3.19.0

### Minor Changes

- d6c93e9: A camera barcode scanner (#720, v2's scan button and inline camera panel). `Catalogue` takes `cameraScan` (default false) and `cameraScanner`; with both it puts a `CameraScanButton` beside the search box that opens a `CameraScannerPanel`. The panel calls no pos hook: the app owns `useCameraScan` (inside its `ScanHubProvider`) and passes `{ onDetected: camera.offer, onOpen: camera.reset, scanCount: camera.scanCount }`, so accepted decodes go to the scan hub as `{ source: { kind: 'camera' } }` and the app's `useBarcodeScanner` receives them like device scans. The panel shows v2's status copy, a permission card for native apps, a flash on each `scanCount` change, and a resize handle with increment and decrement actions and a web pointer drag, reporting the height through `onHeightChange`. On the web, `ScannerViewfinder` streams `getUserMedia` into a `<video>` and decodes with the `BarcodeDetector` global when present, or with an injected `decoder` of the same `detect` shape; native apps pass their own `viewfinder`. `@tallyui/pos` adds `useCameraScan` (returning `CameraScan`: `offer`, `reset`, `scanCount`), the pure `startDecodeLoop`, `nativeBarcodeDetector`, `cameraErrorStatus`, `detectorFormatToSymbology` and their constants, and `createScanSession` takes `continuous`, under which a refused repeat restarts its cooldown, so an item resting in view is scanned once.
- 44e9e5f: `Cart` takes `columns`, v2's Cart Settings › Columns (#695): each of Qty, Image, Item, SKU, Price and Total has a `show` switch, `quantity.split` adds a Split link under a quantity above 1, and `name.sku` puts the SKU under the name. The defaults keep today's cart (Qty, Item, Price folding as before, Total). `CartColumnHeads` and `CartLine` take the same `columns`, and `CartLine` takes `sku`, `imageUrl` and `onSplit`; `cartColumnIds` gives the visible columns. `OrderBuilder.splitLine` and `useSale().splitLine` turn a line of quantity N into N lines of 1, refusing a line with a fixed discount (`SPLIT_FIXED_DISCOUNT`). `cartColumnIds` and `CartColumnSettings` are exported from the `@tallyui/components` root.
- fab0922: The second-device customer display's client (ADR-085 U5a, #684, #705), exported from the package root. `createDisplayClient` claims a pairing code, shows the check code while the till's cashier confirms, then collects and keeps the display's token through an injected `DisplayTokenStore`. Once paired it drains its signalling inbox, answers each offer from its till with a `createDisplayPeerLink`, says `display.hello` until the matching `display.config` arrives, and shows what the till sends. While no link is open it reads the snapshot fallback when the advertisement turns it on, applying a body only when its `seq` is not lower than the last one applied. A refused token clears the stored token and the screen and goes back to `enter-code` with `forgotten`; a `network` or `server` failure only marks the display offline. `useDisplayClient` gives its `phase` and `state` to React.
- b05db01: The second-device customer display's WebRTC transport (ADR-085 U3, #684), exported from the package root. `createTillPeerLink` (the offerer) and `createDisplayPeerLink` (the answerer) give a `PeerLink`: a `DisplayTransport` over one ordered data channel labelled `DISPLAY_CHANNEL`, carrying the display envelopes unchanged, with a `state` of `connecting`, `open` or `closed` and `onStateChange`. Signalling goes through an injected `SignalPort`, and the connection comes from an injected `PeerFactory` (the browser's `RTCPeerConnection` by default). ICE candidates that arrive before the remote description are queued and applied after it, in order; a malformed or unexpected signal is ignored; a failed step, a failed connection or a closed channel closes the link for good.
- 6a4529b: `createHidScanner` reads barcodes from a scanner in USB HID Point-of-Sale mode (usage page `0x8C`) through WebHID as a framework-agnostic controller, saving a scanner profile on connect and silently reopening the first granted device that matches a saved profile (#682).
- 434c143: order.create version 8 taxes a sale on the customer's address (#722, step 2). Version 8 is version 7 plus `payload.taxAddress` (`'billing'` or `'shipping'`, the address the till matched the rates against) and the customer's `billing` and `shipping` addresses. A till sends 8 only when a sale was taxed on one of the customer's addresses, and never downgrades such a sale: capped below 8, `toOrderCreateEnvelope` throws `UnsupportedOrderVersionError(8, cap)` and the outbox sends it at 8, never at a version whose server would tax it on the base. A sale taxed on the base sends the same bytes as before. The server precheck refuses `taxAddress` or customer addresses below 8, and 8 without `taxAddress`.

  `@tallyui/pos`: `saleTaxContexts(settings, { orderCreateVersion })` re-matches rates by the customer's address only from order.create 8 (`TAX_ADDRESS_ORDER_CREATE_VERSION`); without the option, or below 8, every customer gets the store's context. `finalizeOrder` takes `taxLocation` and stores the tax address with the customer's addresses. `useSale` refuses a customer whose rates differ from the sale's once tender has begun (`CUSTOMER_RETAX_REFUSED`), telling the cashier to cancel the payment and change the customer in the cart, or start a new order. This is an interim: #759 re-taxes the sale on a customer change, as WCPOS v2 does. `pos_orders` moves to schema 12; its migration is the identity, and a schema-11 till opening a schema-12 store finds no orders.

  `@tallyui/connector-woocommerce`: `wooStoreSettings` fills `taxRateTable` whenever the store has a base address and advertises order.create 8 where it advertised 7. `toWooOrderPayload` sends a version-8 sale's tax address as WCPOS's `_woocommerce_pos_tax_based_on` meta, with the customer's billing and shipping addresses.

- 61c02b9: Add `OrderFilterBar`, WCPOS v2's row of order filter pills (Status, Payment Method, Customer, Cashier, Store / Created via, Register, Date range) with Clear all. It is presentational: the app passes the value, the connector's `orderFilters` and every option list, and a pill shows only when its field is supported. pos adds `OrderFilterValue` and `orderFiltersQuery(value, timezone)`, which turns the bar's value into `ListOrdersQuery` filter fields, with the store-day range as UTC instants (`before` exclusive).
- 94040f9: `methodForProvider` and `methodDrivers` pair the store's payment methods with registered payment drivers, as WCPOS v2's app does.
- e2be8d1: `RegisterPanel` takes `presentation="side"`, WCPOS v2's right-hand register sheet (#716): a header with the store, "open since", the session's age and the opener; the cash expected in large type "in the drawer"; Session sales with the sales count; the Paid in, Paid out and No sale tiles; the drawer ledger (Float, Cash sales, Cash refunds, Paid in, Paid out and No sale, each with its count, then Expected in the drawer); Other tenders; and a footer with Print X-report and Close register. Blind counting hides every figure. The new `storeName`, `onPrintXReport` and `now` props serve the side sheet; the default `presentation="dialog"` is unchanged. `DialogContent` takes `side="right"`. `deriveDrawerTerms` gives `deriveExpected`'s figures term by term with row counts and session sales, and `useRegisterSession` returns them as `terms`.
- edeadc3: `createSaleDisplayPublisher` and `useSaleDisplay` send the live sale to a customer-display `DisplayLink`, with `derivePaymentEvent` ported from WCPOS v2.
- 8352f75: The sale taxes by the customer's address (#722). `saleTaxContexts(settings)` returns `useSale`'s new `taxContextFor` option: the tax context for a customer's address as WooCommerce's "Calculate tax based on" picks it, from `taxRateTable`, cached so that customers matching the same rates share one context (the store's own context for everyone without `taxRateTable` and `baseTaxAddress`). With it, each new sale and each resumed sale is taxed for its customer, and `setCustomer` re-taxes a cart whose new customer moves the rates, keeping its order id, lines, discounts, fees, shipping, note and coupons; a sale in tender, on its receipt or holding captured or moving money keeps its rates, as in WCPOS v2, and a customer set during tender is taxed for when `cancelTender()` brings the cart back. `sale.taxLocation` reports the address used, with `hasCustomer`. `CustomerSummary` gains optional `billing` and `shipping` addresses, kept on the open sale and its draft and never sent. `createTaxContext(props)` builds `TaxProvider`'s context outside React.
- 5afa4d2: `ScanHubProvider` keeps the Web Serial and WebHID scanner connections alive across screens and exposes them through `useScanHub` and `useDeviceScanControls`, and `useBarcodeScanner` now merges those device scans with keyboard-wedge scans, dropping cross-source duplicates with `scanTimeOf` and reporting each through the new `onScanEvent` option (#682).
- d3495c4: The scanner adds a scan hub that merges input sources (`createScanHub`, `createScanBus`, `inertScanHub`), a `dedupeScans` operator that drops one physical scan reaching the POS through two source kinds within `SCAN_DEDUP_WINDOW_MS`, and a second `onScan` argument on the wedge detector, `WedgeScanMeta` (`terminated`, `startedAtMs`).
- 5cd2720: Add scanner device identity keys, a serial line decoder, a HID POS report decoder, Web Serial and WebHID feature detection, and a device-chooser cancel check, ported from WCPOS v2.
- 1ce3343: A device-local `scanner_profiles` collection keyed on `scannerDeviceKey()`, with helpers to read, observe, save (upsert) and remove scanner profiles (#682).
- fa69171: `createSerialScanner` reads barcodes from a USB-serial or Bluetooth SPP scanner through Web Serial as a framework-agnostic controller, saving a scanner profile on connect and silently reopening the one granted port that matches a saved profile (#682).
- 2e691f2: `OrderBuilder.setCoupons` takes a store-priced coupon context (`StorePricedCouponContext`): the store's per-line amounts come off the lines in any rounding mode, `Order.coupons` and `display.coupons` carry each code's share of the settlement totals, and `couponPricesStale` flags an order changed since the store priced it, which `finalizeOrder` refuses; `couponPricingBasis` gives what the prices depend on. `parseInfoCapabilities` reads `coupons: true` from `/tally/v1/info` (#709).
- 73caa25: `createStorePricedDiscountCodes({ supports?, price })` gives `useSale` discount codes for a store that prices its own codes, Medusa promotions first. When the order's store-priced coupon prices go stale, `useSale` prices its accepted codes again (`couponsRepricing`, `repriceCoupons()` for Retry), and `startTender` and `complete()` refuse with `COUPONS_REPRICING` until it has. `find` may now return a `transient` refusal, such as `COUPONS_NEED_CONNECTION`.
- 23ee429: The sale shows how its tax was worked out. `@tallyui/pos` adds `taxDerivation(settings, location)`, a pure function that explains the sale's tax rates: the "tax based on" setting, the address it used (and any fallback, such as shipping to billing), and each tax class with its effective rate (compound rates included) and the rates that matched, with the reason for each match (postcode, city, state, country or anywhere). When nothing matches, it says why: the order has no address, or the store has no rate for this country or address. `SaleTaxLocation` types the sale's `taxLocation`.

  `@tallyui/components` adds `TaxBasedOn`, the "Tax based on" trigger and popover that shows that derivation in three steps (setting, address, rates), with optional "Change in Settings › Tax" and "View all tax rates" links. It also adds `TaxCalculationSettings`, the Settings › Tax "Calculation" group with a "Calculate tax based on" select and read-only rows for prices entered with tax, the shipping tax class and rounding at subtotal, which are set in WooCommerce.

- 41aa864: WooCommerce's tax location, the pure pieces (#722). `woocommerceTax.orderTaxLocation(base, taxBasedOn, order?)` resolves the address an order is taxed by, as `WC_Abstract_Order::get_tax_location()` does: `shipping` falls back to billing and then to the shop base, `billing` to the shop base, and the order's `_woocommerce_pos_tax_based_on` (`TAX_BASED_ON_META_KEY`) overrides the store's basis when valid; `normalizeTaxBasedOn` turns anything else into `base`. `StoreSettings` gains three optional fields a connector fills: `taxBasedOn`, `baseTaxAddress` and `taxRateTable` (the unfiltered WooCommerce rate table). `taxSettingsForLocation(settings, location)` in `@tallyui/pos` re-derives `taxRates` and `taxRatesPpm` for an address from `taxRateTable` (a class's ppm includes compound rates; a class with no matching rate is 0), and returns the settings unchanged when there is no table. Nothing uses them yet.
- b3924e8: The till's second-device display service (ADR-085 U4, #684), exported from the package root. `createTillDisplayService` takes a connector's `DisplaySignalling`, the cashier session, the till's device id, the store's `DisplayAdvertisement` and a `configFor` per display. It lists the displays this till owns every `LIST_POLL_MS` and on `refresh()`, keeps one WebRTC link and one display link per display, and fans each `showCart` and `showPayment` out to all of them (d9), replaying the current sale into a link made later. A link that drops, or stays connecting past `CONNECT_TIMEOUT_MS`, is replaced at the next successful list. While a display's channel is not open, `createSnapshotSender` posts its snapshot fallback (d8): at most one POST a second on the trailing edge, the same body again every 20 s, no re-send of a refused body, the 200 KiB cap with the note cut first, no POST for a display the registry reports offline, and an idle snapshot that clears a recent cart from the server. When the server is lost the service goes `offline` (d11): open links carry on, and no link is made and no snapshot posted until a list succeeds. `forbidden`, or no cashier session, pauses every server call; `not_found` drops that display. The service is a `DisplayLink`, so `createSaleDisplayPublisher` drives it.
- b0901ea: The till's pairing flow for a second-device display (ADR-085 U5, d4, d5, #684), exported from the package root. `createTillPairing` takes a connector's `DisplaySignalling`, the cashier session, the till's device id and, optionally, the till display service. `start()` mints a code and shows it with its expiry; while it shows, the claims on it are listed every `PENDING_POLL_MS`, each with its display's check code (#705), and at its expiry the pairing goes idle with `expired`. `confirm` pairs a claim and refreshes the display service; `decline` drops it; `forget` removes a paired display and refreshes the service, and a refused forget shows in `forgetError`. Every refusal is named (`forbidden`, `limit`, `expired`, `not_found`, `network`, `server`), and with no cashier session nothing is called. `useTillPairing` and `useTillDisplays` render a pairing and a display service in React.
- 4fef712: `Catalogue` takes `variationsStyle`, v2's Product settings › Variations (#719). The default `'list'` keeps the variant list chooser; `'popover'` opens a grid tile's popover for a product with option groups, where the cashier picks one value per group (values no variant allows are dimmed), sees the matched variant's stock, and presses "Add to Cart: {price}". A full match never adds on its own, and the popover closes after Add. A product without option groups, and the table view, keep the list chooser. Adds `VariationPicker` to `@tallyui/components`, and `variantFits`, `matchVariant`, `disabledOptions` and `OptionPicks` to `@tallyui/pos`.
- 375a8ce: Print a store's own receipt template from a sale. `wcposSourceFromSentOrder`, `wcposSourceFromPosOrder` and `wcposSourceFromStoreOrder` turn the order as sent, the till's stored order and an order read from the store into a WCPOS receipt source, `wcposReceiptContext(config, { pricesIncludeTax })` fills WCPOS's store settings and app context from `ReceiptConfig`, and `renderStoreReceiptTemplate(template, sale, context)` renders a fetched `wcpos` or `tallyui` receipt template, html or thermal.
- 152277c: Add WCPOS v2's receipt-data vocabulary. `wcposReceiptData(source, store, options)` turns a sale in minor units into WCPOS's canonical receipt data (money in major units, the `_incl`/`_excl` twins, savings, the tax summary, fiscal and register blocks), and `formatWcposReceiptData(data)` adds the `*_display` strings, tax-ID labels and the merged `i18n` that WCPOS templates print. `formatWcposMoney`, `WCPOS_DEFAULT_I18N` and `WCPOS_TAX_ID_LABELS` are exported too.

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

### Minor Changes

- 6067d23: `CurrencyProvider` takes an optional `format` (symbol position, thousand separator, decimal separator, decimals), so `useCurrencyFormatter` can show money the way a store has set it, as WCPOS v2 does. Without `format`, money reads exactly as before (#667).
- 4e0fbb3: `useSale` takes an optional `defaultCustomer`, put on every new sale it starts (the first, and each one after complete, discard, park or `newSale()`), never on a resumed sale, as WCPOS v2 pre-selects its default customer on every new cart. The app decides which customer; without the option nothing changes (#668).

### Patch Changes

- Updated dependencies [455c39f]
  - @tallyui/core@3.18.0

## 3.17.0

### Minor Changes

- 4a867a9: Log entries can now say who did something (`actor`) and how one record's sync went (`syncRecord`). Register events carry the cashier, and the order outbox logs each order the store accepts, refuses or keeps failing. New `presetFilters`, `hasActor` and `deriveStuckRecords` helpers let a Logs screen show a person's actions and the orders that are still stuck (#656).
- 1297f1c: `useSale().add()` now says whether the entry went into the cart: it returns `{ lineId }` for the line it went into, or the refusal message that `error` shows (the sale is being saved, no price in the sale's currency, or an id or tax code the order can't send). Callers that ignore the result don't change (#662).

### Patch Changes

- 4677f1f: A closure the store refuses because its number is not the next one is now renumbered once from the store's counters and sent again, so the register is no longer stuck. Closures still waiting to send behind it are renumbered with it, and the next closure follows them. If the store refuses the renumbered closure too, it stays refused and shows as a till update that needs attention.
  - @tallyui/core@3.17.0

## 3.16.0

### Patch Changes

- 325a540: A till with fresh storage now numbers its next closure after the store's, instead of starting again at 1. The register's closure number and perpetual totals rise to the store's counters, each one on its own, and never go down.
- 89973e5: Adding, voiding or removing a tender now clears a stale sale error, such as an underpaid refusal, once the payment is corrected. A refused call leaves the error as it was, and a dropped terminal reference still shows its own message.
  - @tallyui/core@3.16.0

## 3.15.0

### Patch Changes

- Updated dependencies [c2319ab]
  - @tallyui/core@3.15.0

## 3.14.0

### Minor Changes

- d544736: Add a customer display that runs in a second window on the same device: a BroadcastChannel transport, a till-side display link that answers the display's hello and returns it to idle after a payment, a `useCustomerDisplay` hook, and the `CustomerDisplayScreen` component.
- 5f535c8: Adds ESC/POS printing for thermal printers: `encodeEscPos` lays a receipt out in the printer's columns and code page, `escpos` is the command builder it uses, and `createEscPosTransport` sends the bytes to a sink the app supplies (USB, serial, network or Bluetooth) through the print queue.
- 90463af: Adds what an app needs to confirm a cashier switch, a register switch or a sign-out: `switchWarnings()` lists what the switch leaves behind (unsent sales and till updates, parked sales, a partly paid sale, an open register), and `handoverSlip()` builds the hand-over slip with a printable X-report envelope. In `@tallyui/components`, `SwitchConfirm` asks with WCPOS v2's wording and names each warning, and `HandoverSlip` shows the slip.
- 1a5af04: The cart line's Price form can show WCPOS v2's quick-discount keys (`quickDiscounts` on `PriceForm` and `Cart`): a key takes its percentage off the line's current price and Apply writes it. The pos app settings gain `cart.quickDiscounts`, defaulting to v2's `[5, 10, 15]` and keeping only percentages above 0 and up to 100.
- d96bfc2: Add WCPOS v2's catalogue tile details: `InCartBadge` shows how many of a product the cart holds (summed by the new `cartQuantities` from `@tallyui/pos`), `CategoryTile` shows a category's photo full-bleed with an initial fallback, and `ProductFilterBar` brings v2's filter chips with In Stock on by default. `Catalogue` takes `cartLines` and `showFilterBar` to use them.

### Patch Changes

- 5a33bd9: `comparisonRange` now compares period to date, as WCPOS v2 does: this week so far against the same weekdays of the week before, and this month so far against the same days of the month before (1–10 Nov against 1–10 Oct). Pass the selected preset as the new optional third argument so a short running month is still treated as a month.
- dddbf6a: Ship `@types/mustache` as a dependency, so apps that typecheck `@tallyui/pos` from source no longer fail with TS7016.
- Updated dependencies [c2319ab]
  - @tallyui/core@3.14.0

## 3.13.0

### Minor Changes

- 41fa7bf: Adds cash rounding to the tender: `roundedDue` rounds a balance to a hand-counted method's rounding increment, with halves rounding up, and `tenderRounding` gives the tender pane the rounded amount due and the signed rounding difference. These are figures only: nothing is added to the sale yet.
- 73387ab: Adds cashier permissions: a connector may describe the signed-in cashier with an optional `cashier()` that returns neutral permissions (`viewReports`, `manageClosures`, `approveVariance`, `refund`, `discount`). In `@tallyui/pos`, `can()` and the `useCashier` hook read them and give the blind-count flag and a Reports gate; a connector without `cashier()` still allows everything, as before.
- 31a244c: App settings gain a device-local `ui.theme` (`system`, `light` or `dark`, default `system`). The new `DisplaySettings` component lets the user choose the theme, the UI scale and the font set, and saves each choice through `useAppSettings`.
- 9beba13: Adds open sales as cart tabs: `useSale` gains `switchSale` (it parks the current sale and opens a parked one, or a new one) and `closeSale`, and `openSales` lists the open sales for `OpenSaleTabs`, which shows each sale's customer or contents, its total and a Partly paid chip. A partly paid sale cannot be switched away from or closed until it is paid or its paid legs are voided.
- e2d3a2b: The register outbox now counts the till updates the store rejected that hold up their register (`state.rejected`), and `requeue()` sends a rejected till update again under its own command id, except for the refusals the store records or that have their own exits (#366). The new `summarizeOutboxHealth`, `watchOutboxHealth` and `useOutboxHealth` give one summary of sales and till updates waiting, rejected or stuck, and whether either outbox needs the cashier to sign in again, with one `flush()` for both (#373).
- 13f8a3b: Each payment on a sale now has a status (pending, authorized, captured, failed or voided). Only captured payments count toward the balance. A payment can be voided and stays on the sale, counting nothing, and a sale with a payment still in progress cannot complete.
- c9ca7a2: Add a device-local app settings store: an `app_settings` collection that is never replicated, a typed `AppSettings` map with defaults (`ui.scale`, `ui.font`), `readAppSettings`/`writeAppSetting`, and a `useAppSettings` hook. Unknown or invalid stored values fall back to their defaults.
- 3b32e4c: Add keyboard-wedge barcode scanning: `useBarcodeScanner` tells a scanner's fast burst of keys from a person typing and calls `onScan` with the code, along with retail barcode helpers ported from WCPOS v2 (UPC-A/EAN-13 leading-zero handling, check digits and a repeat-scan cooldown).
- 6995e84: Add a shared CSV writer (`toCsv`, `csvFromCells`, `csvCell`) that quotes every cell and guards formula-leading text, as WCPOS v2's reports export does. The register's closures export now uses it, with unchanged output.
- d4ae385: Add the customer display protocol: a versioned message envelope with `encodeDisplayMessage` and a `decodeDisplayMessage` that refuses anything it cannot trust, the five display actions, a cart snapshot over `ReceiptData` kept under 200 KiB, and a `displayReducer` for the idle, cart and payment screens.
- 9e0a750: POS now describes a card reader or payment terminal through a backend-neutral `PaymentDriver` interface, with a registry that finds a payment method's driver by its `capture.provider`. A deterministic simulated driver, with injectable timers, approves, declines, cancels and times out on cue for tests and demos.
- 53c6dc8: POS now prints through a `PrintTransport` interface, with `createPrintQueue` running each printer's jobs one at a time so a failed or stalled printer never holds up another. A device-local `printer_profiles` collection stores the printers set up on a till, and `createSystemPrintTransport` prints receipt HTML through the browser's print dialog, or through a `printHtml` function the app passes in on native (such as expo-print).
- 5fedc5d: New receipt templates: `renderReceiptHtml` turns a `ReceiptData` into sanitised HTML with a default 80 mm or 58 mm template, and `receiptTemplateData`, `renderThermalPreview` and `sanitizeHtml` let an app render its own thermal-XML Mustache templates, sanitised with DOMPurify in a browser and parsed with xmldom on React Native. QR codes and barcodes render as placeholders for now.
- d0dc455: Add sales figures for the Reports screen: totals, payments by method, top products and categories, taxes by rate, refunds on the day they were made and a per-day series with a comparison range, all by store day. Adapters read the till's own orders and refunds and the store's orders.
- 9b6d07c: `refundableLines` shows what is still refundable on each order line after earlier refunds, as a quantity plus net and tax amounts. `priceRefund` prices a chosen refund by each line's cumulative share (ADR-080 amendment 2), caps each quantity at what remains, and returns the `order.refund` v1 payload lines.
- 5cb82ce: `useRegisterSession` now returns `liveAtStore`, `approvalNeeded` and `closureApprovalStatus`, and `actions.reapproveClosure` sends a closure the store refused for its approval again with a new proof; at register contract 3 a close over the threshold on a session live at the store needs the store's proof, not `approvedBy` alone. The closure sheet shows "Approval not yet verified by the store" beside the approver until the store applies the closure with its proof.
- d1c587e: At register contract 3 (ADR-082), the closure command is sent as version 3 and carries the store's opaque `approval` proof, which `closeSession` keeps on the session and never puts on the Z, a fact or a log. The store's approval threshold now wins over the app's `varianceThreshold`, and the new `closureVariance` helper and hook action give the variance an approval is bound to; a close whose `approvedVariance` no longer matches is refused.
- 9f04b1b: Connectors can now offer the store's register directory through an optional `listRegisters`, which returns each register's id, name, default float and expected close time. `@tallyui/pos` adds `suggestFloat`, which suggests a register's opening float: its default float, else the cash counted at the last close.
- 4a9f14c: The register outbox no longer lets a closure the store refused for its approval (`register_approval_required` or `register_approval_invalid`) block the register's other commands, but it holds the register's next closure until the refused one is approved again (ADR-082 decision 6). Requeue never resends either refusal, and neither counts in `rejected` or keeps a stuck clock on the held closure.
- f52d025: Adds the Reports Sales room (`SalesRoom`, with its hero chart, figure cards and filters bar) to components, and the store-time date presets it uses (`presetRange`, `DATE_PRESETS`) to pos.
- e4299f5: A reopened refused sale now keeps only the cashier's own note, so the "Refused by the store" text never goes out with `order.create` 7; a sale parked by 3.12.0 that still carries that first line has it dropped when the command is built. New `noteDelivery(order)` tells whether a stored sale's note was sent, and `Receipt` and `OrdersList` show the note and say when it couldn't be sent to the store.
- 80c7a6b: A cashier can now add a note to a sale with `useSale().setNote()`; it is kept when the sale is parked and resumed, and cleared by a new sale. The note is sent to the store as `order.create` version 7, only to servers that advertise version 7 (ADR-083).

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

### Minor Changes

- b1397a3: **Storage, one way: `pos_orders` moves from schema version 9 to 10.** It adds a line's `anyAttributes`, and the migration keeps every order byte for byte. `CatalogueEntry` takes `picks` for a variant's local "Any" option groups. `addEntryToCart` validates them, stores them on the line, and keeps lines with different picks apart. A sale with picks goes at order.create version 6, and every other sale's envelope is unchanged (#495).
- e32dda1: Order history and reprint (G7, ADR-081). `TallyConnector` gains optional `listOrders` and `getOrders`, which read the store's orders online as `StoreOrder`s, with the store's line ids and prior refunds; a connector without them is unchanged. The WooCommerce connector implements both over WCPOS `wcpos/v2/orders`. `@tallyui/pos` adds `buildReceiptDataFromPosOrder` and `buildReceiptDataFromStoreOrder`, which build a receipt marked as a reprint (`fiscal.is_reprint`, `reprint_count`) from a stored order, and `Receipt` takes a prebuilt `receipt` and a `doneLabel`.

### Patch Changes

- 5df00c0: An invalid Any pick is reported as a cart error instead of being thrown. The Any picker closes when its product leaves the catalogue (#495).
- Updated dependencies [b1397a3]
- Updated dependencies [e32dda1]
  - @tallyui/core@3.12.0

## 3.11.0

### Minor Changes

- fc6e0d8: Cart lines keep a variant's chosen options as `attributes` (from `VariantSummary.options`) through park, resume and reopen. `finalizeOrder` stores them on `PosOrderLine.attributes`, and receipt data carries them. The order-create envelope is unchanged: attributes still go only at version 6 (#495).

### Patch Changes

- 6e058ac: Export the `PosOrderCoupon` type from the package index, as the 3.x changelog already said.
- 1cebe19: Drop dead re-exports from internal modules. The package entry points export the same names as before.
- Updated dependencies [916055f]
- Updated dependencies [1cebe19]
  - @tallyui/core@3.11.0

## 3.10.0

> **Storage, one way: `pos_orders` moves from schema version 8 to 9.** Every stored order is kept byte for byte, but a till that goes back to a build on version 8 shows no orders and sends none of its pending ones until it is upgraded again. Nothing is deleted.

### Minor Changes

- 8c35723: `pos_orders` is now schema version 9 (#501, ADR-077 step d2). Version 9 declares four optional fields, and nothing writes them yet:

  - the order's `coupons` (`{ code, couponId, discountMinor, discountTaxMinor }`, exported as `PosOrderCoupon`);
  - the receipt's `display.coupons`;
  - a line's `attributes` (#495);
  - a line's `regularUnitPriceMinor`.

  It also lets an order's `sentVersion` and `downgradedFrom` be 6, ready for order.create version 6 (ADR-077 d4).

  It also declares an order's optional `reopenedAt`, for a refused sale the till reopens as a parked sale (ADR-077 d4b).

  The migration from version 8 is the identity, so every stored order is kept byte for byte. This is a one-way storage change (ADR-069). A till that goes back to a build on version 8 shows no orders and sends none of its pending ones until it is upgraded again. Nothing is deleted.

- 74a58a4: The order layer carries coupon ids and regular prices (#501, ADR-077 step d3b). Nothing applies a coupon yet.
  - **Breaking** change for code that builds an `OrderCouponContext` or reads `Order.coupons` as shipped in 3.9.0: `couponIds` is now required and each `Order.coupons` row has a required `couponId`. `setCoupons` refuses a code whose id is missing or empty, and takes an optional new context, which replaces the builder's once every code passes its checks. No consumer outside `@tallyui/pos` builds the context. This remains a minor release because TallyUI is pre-beta.
  - A catalogue line keeps its regular unit price as `regularUnitPriceMinor`. The order builder picks the regular price from `resolvePrice`'s result. A price edit or a restored draft keeps it, lines with different regular prices do not merge, and custom lines have none.
  - Parked-sale drafts keep the order's coupons; restoring a draft does not apply them.
  - `finalizeOrder` stores the order's coupons and each line's regular price in `pos_orders` version 9. An order without them is stored as before.
  - Coupons that exclude sale items are still refused.
- c2efd7d: The sale applies coupons (#501, ADR-077 step d3c). No app passes a coupon source yet, so nothing changes for a cashier.
  - `useSale` returns `applyCoupon(code)` and `removeCoupon(code)`. `applyCoupon` refuses with `COUPONS_UNSUPPORTED` ("This store's plugin does not support coupons yet") unless the store's capabilities say `coupons: true`, the app passes discount codes (`discountCodes`, see the d6 entry), and they support the store; WooCommerce's need its tax context.
  - Each code is validated with `woocommerceCoupons.validateCoupon` before it is applied, and every refusal has its own cashier-facing sentence (`woocommerceDiscountCodes.couponRefusal`).
  - Resuming a parked sale looks its coupons up and validates them again; any that no longer pass are removed, and the message says why.
  - `useSale`'s settings may carry `calcDiscountsSequentially`. New export: `COUPONS_UNSUPPORTED`.
- 38d3032: A coupon sale is sent as `order.create` version 6 (#501, ADR-077 step d4a). No app passes a coupon source yet, so nothing changes for a cashier.
  - Version 6 is version 5 plus the order's `coupons` (`code`, `couponId`, `discountMinor`, `discountTaxMinor`), each line's `regularUnitPriceMinor` and `attributes` when stored, and the receipt's `display.coupons`. `precheckCommand` accepts it, refuses those fields below version 6, and checks that each receipt coupon row names a coupon in the payload, once.
  - In version 6, `subtotalMinor` and `taxMinor` are net of the coupons, and the top-level `discountMinor` still sums only the lines' discounts.
  - `CommandRejectionCode` gains `coupon_invalid` (with `OrderCreateCouponInvalidData`: `storeCode`, `couponCode`) and `total_mismatch` (with `OrderCreateTotalMismatchData`).
  - Only a coupon sale goes as 6. A sale without coupons is sent as before, byte for byte, whatever the store advertises.
  - A coupon sale never goes below 6: `useSale` offers coupons only when the store also accepts version 6, `finalizeOrder` refuses a coupon sale to a store below 6, and the outbox keeps a coupon sale at 6 after an `unsupported_version` answer, so an older store refuses it instead of receiving it without its coupons.
  - The till's highest `order.create` version (`ORDER_CREATE_MAX_VERSION` in `@tallyui/pos`'s command module, not exported from the package) is 6, and a test pins it to `pos_orders`' `sentVersion` and `downgradedFrom` maxima.
- 3fd1ed4: A sale the store refused over its coupons can be reopened as a parked sale (#501, ADR-077 step d4b). No app shows the action yet, so nothing changes for a cashier.
  - `reopenRefusedOrder(orderId, deps)` rebuilds a `coupon_invalid` or `total_mismatch` refusal as a parked sale without its coupons. The parked sale carries the order's payments, and its note gives the store's reason. A second call returns the parked sale already written. The refused order is marked with `reopenedAt` and stays as the record. The function refuses with `ReopenRefusedOrderError` when the order is missing, not rejected, refused for another reason, already replaced by a finalized sale, or in a register session that is not open.
  - A refused order counts nowhere once its finalized successor (`saleId`) exists (`replacedOrderIds`): it is left out of Needs attention, the outbox's rejected count, the Z report and the register's live expected figures. Until then it counts like any rejected order. `isReopened` only tells that a reopen was started.
  - `requeue` no longer resends a `coupon_invalid` or `total_mismatch` refusal.
  - `isRequeueable(code)` reports whether the outbox resends a refusal with that code.
- f50fca2: Coupons on one register (ADR-077 d5). `woocommerceDiscountCodes.createSaleCouponSource` gives `useSale` its coupons from the local `coupons` collection. It adds this register's own uses to `usage_count` and `used_by`: a pending order always counts, and an applied order counts until a later pull rewrites the coupon or for at most 10 minutes. `woocommerceDiscountCodes.startCouponUsageRefetch` asks the coupon feed to fetch a coupon again by id once an order using it applies. Neither writes to any collection. The overlay records the customer's WooCommerce id, else the lower-cased email.
- 10a3813: The sale takes the platform's discount codes (ADR-077 amendment 3). Each platform keeps its own discount model, so `useSale`'s `discountCodes` option takes a `SaleDiscountCodes` contract. The contract has five parts: `supports`, `find`, `check`, `apply`, and an optional `beforeResume`. Each part is given a `SaleDiscountState`: the order, a copy of the codes already accepted, the categories and the settings. Both `SaleDiscountCodes` and `SaleDiscountState` are exported as types. A refusal is shown to the cashier in the platform's own words. WooCommerce coupons are one implementation: `woocommerceDiscountCodes.createDiscountCodes(source)`. `createSaleCouponSource`, `startCouponUsageRefetch`, `couponRefusal` and the `SaleCoupon` and `SaleCouponSource` types are exported under `woocommerceDiscountCodes`, not at the top level. A cashier sees no change.

### Patch Changes

- Updated dependencies [f50fca2]
- Updated dependencies [38d3032]
  - @tallyui/core@3.10.0

## 3.9.2

### Patch Changes

- fc37285: `@tallyui/pos` no longer imports from `@tallyui/core/server`, whose barrel reaches `node:crypto`. Browser bundlers such as Expo Snack could not build `@tallyui/pos`, and so `@tallyui/components`, because of it. `parseCommandResult` and `CommandResultError` are now exported from `@tallyui/core` as well as from `@tallyui/core/server`, and pos imports them from there. CI now checks that no browser-facing package's dist reaches `@tallyui/core/server` or a Node built-in.
- Updated dependencies [fc37285]
  - @tallyui/core@3.9.2

## 3.9.1

### Patch Changes

- @tallyui/core@3.9.1

## 3.9.0

### Minor Changes

- 3e2245a: `order.refund` version 1 (ADR-080), an online refund command on the command channel. `@tallyui/core` adds the envelope and payload types, `refundPayloadErrors` (the strict shape check), the `order.refund` type in `validateBatch`, an optional `orderRefund` list in `precheckCommand`, the `refund` result in `parseCommandResult`, the refusal codes (`nothing_to_refund`, `quantity_exceeds`, `amount_mismatch`, `order_state`, `not_till_order`, `forbidden`, `no_open_session`), the `orderRefund` capability from `/tally/v1/info`, and refunds in `deriveSessionFigures`: a session's expected figures fall by the refunds it made, and it returns `refundsTotalMinor` when refunds are passed (callers that pass none get the same result as before). `@tallyui/pos` adds `sendOrderRefund(transport, envelope)`, which sends one refund and never queues it. `@tallyui/connector-vendure`'s `getVendureOrder` also reads each line's placed quantity and prorated prices and each refund's amounts and metadata, and `vendureRefundable(order)` computes what is left to refund.
- a3dc028: The order builder can apply WooCommerce coupons (#501, ADR-077 step d1). `createOrderBuilder` takes an optional `couponContext` (the coupon configs, product categories and the store's sequential-discount setting), and `setCoupons(codes)` replays the codes through the ported engine on a WooCommerce tax context. The order then carries `coupons` (`{ code, discountMinor, discountTaxMinor }`), its lines and totals are the post-coupon figures, and `display.coupons` shows one row per coupon while the display lines keep their pre-coupon amounts. Codes are trimmed, lower-cased and deduplicated. An unknown code, or one that excludes sale items, throws a `RangeError`. Other tax contexts ignore the codes. Drafts do not save coupons yet (step d2), and `useSale` does not expose them yet (step d3). `@tallyui/core` also exports `woocommerceCoupons.calculateOrderTotals` and `StoreSettings.calcDiscountsSequentially`, which the WooCommerce connector now reads from the store's settings.
- 2a79339: The till keeps a record of its refunds (ADR-080 amendment 1). `posRefundSchema` and `posRefundCollection()` define `pos_refunds`, a new local-only collection that the app adds as it adds `cash_movements`. `submitOrderRefund({ refunds, transport, envelope })` records each refund before it is sent and then stores the store's answer: `applied`, `rejected`, `unsent` (the store did not take the batch) or still `pending` (the answer is unknown, so resend the same envelope). The session's applied refunds now lower its expected figures. `deriveExpected` and `writeClosure` take optional `refunds`. The closure then fills `period_refunds_total_minor`, each method's `refunds_minor` and `refund_count`, and lists `refund_ids` and `pending_refund_ids`. `useRegisterSession` takes an optional `refunds` collection. Callers that pass no refunds get the same figures and closures as before.

### Patch Changes

- c1bf800: Every exports entry gains a `default` condition so CommonJS and `require`-condition resolvers (Node `require`, webpack, Snack's bundler) resolve the packages; `smoke:pack` checks `require.resolve` for every entry.
- a51d0bb: `takeOverSession` now checks register contract 2 itself (#498). It takes an optional `registerContract` (the store's `capabilities.register`). Below 2, or when the contract is missing, it refuses with `RegisterTakeOverError` (`REGISTER_TAKEOVER_UNSUPPORTED`) before it reads or writes anything. A direct caller therefore can no longer queue a version 2 open for a register v1 store. `useRegisterSession` passes its contract through, so the hook behaves as before. Direct callers of `takeOverSession` must now pass `registerContract`.
- Updated dependencies [39a4583]
- Updated dependencies [c1bf800]
- Updated dependencies [3e2245a]
- Updated dependencies [a3dc028]
- Updated dependencies [006cfb2]
- Updated dependencies [19093c2]
  - @tallyui/core@3.9.0

## 3.8.0

### Minor Changes

- c69c6e2: Register v2, the till's half (ADR-078 step 3b, #371). These are additive APIs; the sheets come in a later release.

  - **v2 open.** When the store advertises register contract 2 (`capabilities.register >= 2` on `useRegisterSession`), the till sends `register.session.open` as version 2, carrying the till's `deviceName` (trimmed, 1 to 64 characters). `reconcileRegisterCommands` takes `registerContract` and `deviceName`.
  - **Conflict.** A session whose open the store refused with `register_session_already_open` becomes `conflict`. It stays current for its register, so the sheet can show, but it takes no sale. Opening on that register is refused with `RegisterSessionConflictError`.
  - **Take over and Choose another register.**
    - `useRegisterSession` exposes `conflict` (the refusal's `sessionId`, `openedAt`, `openedBy` and `deviceName`, or `takingOver: true` while the take-over is in flight), plus `actions.takeOver()` and `actions.chooseAnotherRegister()`.
    - The standalone functions are `takeOverSession` and `abandonSession`.
    - Take over on a register v1 store is refused with `RegisterTakeOverError` (`REGISTER_TAKEOVER_UNSUPPORTED`). Choose another register while a take-over is in flight is refused with `REGISTER_TAKEOVER_PENDING`.
  - **`abandoned`.** Choose another register moves the session to `abandoned`, a terminal local state: it is never current or sellable, never sent, and it does not block opening. Its unsent commands are rejected locally with `register_session_abandoned`.
  - **Answers are derived from stored rows.** `adoptRegisterResults` derives resume, conflict, superseded and the way out of conflict from the stored command rows. It runs at start and on every change to the register's command rows, and `useRegisterSession` runs it for you.
  - **Outbox.** `createRegisterOutbox` and `useRegisterOutbox` take an optional `sessions` (the till's `register_sessions`). With it, an open refused as already open stops blocking its register's ledger once its session is abandoned. Without it, that refusal always blocks, so **apps should pass `sessions`**: otherwise a till that chose another register and then reopens the same one never sends again.

  **One-way storage note.** A till that rolls back past this release reads a stored `abandoned` session as "needs upgrade" (`RegisterNeedsUpgradeError`) on that register. That is accepted (ADR-078 decision 9).

### Patch Changes

- Updated dependencies [6158b2a]
  - @tallyui/core@3.8.0

## 3.7.1

### Patch Changes

- @tallyui/core@3.7.1

## 3.7.0

### Minor Changes

- f18cc1e: A register session whose stored status this build does not know (written by a later build, then the app rolled back) now makes the register "needs upgrade" instead of counting as open. `useRegisterSession` reports `needsUpgrade: true` and no current or sellable session. Opening, counting, closing, stamping a sale and recording cash on it refuse with `RegisterNeedsUpgradeError` (code `REGISTER_NEEDS_UPGRADE`), whose message can be shown to the cashier. Reconcile never sends such a status. `isKnownSessionStatus` is exported for apps that read session rows themselves.
- 0a90e64: `register_sessions` moves to schema version 1 (ADR-078, #371). The stored `status` is an open string, so later local states need no migration; today's states add `conflict` and `superseded`. Rows gain `server_session_id`, the store session a local id was resumed as, which the migration sets to `null` on every older row.

  **Upgrade notes**

  - **Apps must switch.** Open the collection with `await addRegisterSessionCollection(db)`, which migrates a version-0 collection safely and keeps the register document. `registerSessionCollection()` now throws at start with an error naming `addRegisterSessionCollection`, because adding the collection with `addCollections` would run RxDB's own migration, which can lose sessions.
  - **Storage is one-way.** Once a till has opened this version, `register_sessions` is at schema version 1. An older build opens it without an error but shows no sessions, so the till looks closed until it is upgraded again. Nothing is deleted: the next upgrade recovers every session. Never roll an app back across this version, and never open a second session while it hides the first. See ADR-069 and ADR-078 in `docs/DECISIONS.md`.

### Patch Changes

- @tallyui/core@3.7.0

## 3.6.0

### Minor Changes

- 3033b49: `buildReceiptData` returns the WCPOS receipt schema 1.4 version (`RECEIPT_SCHEMA_VERSION`) and its `software`, `register` and `fiscal` blocks with 1.4 defaults; `ReceiptConfig` takes `registerName`, `software` and `fiscal`. `Receipt` takes `registerName` and prints `Register: <name>` when given (#474).
- 843a08c: A register command refused with `register_session_superseded` (or abandoned locally) no longer holds up the commands behind it, and a session open now ends its batch (ADR-078).
- 2faa6c1: Export `TenderVoid`, `tenderVoidSchema` and `tenderVoidCollection()`: the shape of a voided tender leg for an app's local write-once journal (#479).

### Patch Changes

- d9a6080: An order the store applied with `register_session_unknown` is neither listed under Needs attention nor given a warning line, because the store counts it once its session arrives.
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

- f93720a: `Catalogue` gains an opt-in category nav (`showCategoryNav`, optional `categories`). "All products" comes first, then the categories of the listed products. The choice is kept in the view state as `categoryId` (new in `CatalogueViewState`, with the `setCategory` action). Visual change: `CategoryNav` chips are now rectangular (`rounded-md`) instead of pill-shaped (`rounded-full`), in every app that renders it.
  `CategoryNav` chips are also exposed as radios (`role="radio"`, `aria-checked`) in a radiogroup labelled "Categories".
- 4579599: `Catalogue` can switch between grid and table (`showViewToggle`), take a grid column count, and keep a view state the app controls or persists (`viewState`, `defaultViewState`, `loadViewState`, `saveViewState`, `onStateChange`, `items`, `onQueryChange`); new `ViewToggle` primitive and pure `catalogueViewReducer` / `normalizeCatalogueViewState` / `resolveGridColumns`. Without the new props the Catalogue is unchanged.
- a5b432e: Products report flat categories with string ids through the new optional `getCategories` trait (WooCommerce and Medusa categories, Vendure collections, Shopify product type). `@tallyui/pos` adds `productCategories`, `listCategories` and `inCategory`, which fall back to `getCategoryNames` for connectors without the trait.
- 6b2277c: Add `ProductTable` (a virtualised product table with default trait columns and header sort) and the pure `sortProducts` / `productSortValue` helpers.

### Patch Changes

- Updated dependencies [a5b432e]
  - @tallyui/core@3.5.0

## 3.4.0

### Minor Changes

- c3acce9: Include fees and shipping in Z report tax rates, expose store capabilities from useSale, and tax WooCommerce shipping using the store's shipping tax class as the cart changes.

### Patch Changes

- @tallyui/core@3.4.0

## 3.3.0

### Minor Changes

- f604f87: Orders with fees, shipping or custom lines can be completed and sent as `order.create` version 5 to a store that
  accepts it (others refuse at completion, naming the plugin upgrade). `pos_orders` moves to version 8, which also
  records the woocommerce tax rounding (ADR-075, ADR-076). **Version 8 is one-way: a till that opens this release
  can't go back.**
- 71be352: A `woocommerce` tax strategy (ADR-076): several rates per class with priority and compound tax, and WooCommerce's per-rate per-line rounding (or at subtotal), through `StoreSettings.taxRates` and `TaxContext.getTaxRates`; other strategies are unchanged.

### Patch Changes

- db9d97a: `buildClosureDocument`'s `has_sales` is true only when the period had a sale or refund (it was true for every closure, because the period totals are always strings such as "0.00").
- cec1088: The WooCommerce transport pushes tax-inclusive lines with the till's 6dp ex-tax net, as WooCommerce rebuilds a line's tax from it (ADR-076); a discounted tax-inclusive line is still refused. `CommandTransport.send` takes an optional, local-only `OrderTransportContext`.
- c7aa412: Woo products carry `tax_class` and `tax_status` (schema version 2: a till resyncs its products once) through the `getTaxClass`/`getTaxStatus` traits. Core adds the optional `getTaxStatus` trait, which the cart and `addProduct` pass to the line.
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

- a187b61: Fees, shipping and custom lines on the order (ADR-075 phase a):
  `useSale` `addFee`, `addShipping`, `addCustomLine` and their update/remove, with tax, totals, display and receipt
  rows. Orders carrying them can't be completed until a later release sends `order.create` version 5.
  - @tallyui/core@3.2.1

## 3.2.0

### Minor Changes

- 2a3a3f0: `useSale` takes an optional `currentPrice(variantId)` and `resume()` then re-prices a parked sale's lines to today's prices (with a non-blocking 'Prices changed' message; `resume(id, { keepParkedPrices: true })` keeps them); `ParkedSales` takes optional `onPark`/`onResume`, so an app can drive it from its own parked store.

### Patch Changes

- @tallyui/core@3.2.0

## 3.1.1

### Patch Changes

- Updated dependencies [63a7431]
  - @tallyui/core@3.1.1

## 3.1.0

### Minor Changes

- 8471546: The stored order keeps the sale's id as `saleId` (`pos_orders` version 7, ADR-072; never sent). Version 7 is one-way: a till that opens 3.1.0 can't go back to 3.0.x.
- 423bf42: Split tender: `useSale().addTender()` and `removeTender()` take several payments for one sale. Change comes only from cash, and a card tender is capped at the balance due (ADR-072). `setTender` now replaces every payment with the one given.

### Patch Changes

- ae38ef8: New `ParkedSales` sheet (components) and `useParkedSales(drafts)` hook (pos): park the current cart, and resume or discard (with confirmation) parked carts, newest first.
- 56b24d2: `useSale().removeTender()` with an id not among the payments changes nothing (it no longer emits a new snapshot).
  - @tallyui/core@3.1.0

## 3.0.4

### Patch Changes

- @tallyui/core@3.0.4

## 3.0.3

### Patch Changes

- e7b980a: OrderBuilder.setUnitPrice and useSale.setUnitPrice edit a line's unit price at the till (discounts and tax recomputed; integer, >= 0); no stored-order change.
- c05e216: useSale parks and resumes carts through a drafts collection (new `drafts` option, `park()` and `resume(id)`), using OrderManager's draft format; new exports `orderDraftSchema`, `writeOrderDraft`, `restoreOrderDraft` and `parkedOrderSummaries$`.
- 1d8cbc0: catalogueEntries accepts a trait context and no longer requires getVariants (a product without it sells as one variant from its own traits); Catalogue passes its currency; connector-woocommerce adds getVariants for non-variable products (variable products need their variations synced, a later release).
  - @tallyui/core@3.0.3

## 3.0.2

### Patch Changes

- @tallyui/core@3.0.2

## 3.0.1

### Patch Changes

- @tallyui/core@3.0.1

## 3.0.0

### Major Changes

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

### Minor Changes

- 78d324e: Add useSale.setCustomer and ReceiptData.header.customer, customerTraits, CustomerPicker, generic CustomerSelect/CustomerCard with traits overrides, CustomerForm.showAddress, and the receipt's customer line.

  CustomerSelect rows are now pressable, so choosing a result works on the web (it previously did nothing).

- 901fa66: Add `order.create` envelope version 3, its display and tax-rate wire types, and the payload's `sessionId` and customer reference.

  At capability 3, `finalizeOrder` copies the receipt's `display` and `taxByRate` into the sale. Version 3 sends those figures and the sale's session (stamped or late) as `sessionId`. Older orders keep their existing envelope version.

  Move `pos_orders` to schema version 3 with a `sessionId` index and the optional `sentVersion` and `downgradedFrom` fields (declared for the outbox's version fallback, not yet written). Apps must open `pos_orders` with `addPosOrderCollection`, which migrates it.

- bf2d805: `order.create` version 4 (#286): every `discountMinor`, the order's and each line's, is tax-exclusive, so their sum still holds. Core accepts version 4 with version 3's fields. The till's envelope builder (`toOrderCreateEnvelope`) produces version 4 when capped at 4 or more and the order's `sentVersion` doesn't hold it lower. The till doesn't send version 4 yet: the outbox doesn't pass the server's max, so it still sends version 3 or lower with the same figures, byte-identical.
- 130d28e: A store that keeps answering 404 is no longer silent. After 3 consecutive 404 answers the order and register outboxes set `OutboxState.backendMissing: { since }` (when the first of them arrived), and `SyncStatus` tells the cashier in plain words that sales aren't reaching the online store and are saved on the till, with a detail line for the store owner, instead of showing `retrying (status_404)`; the stuck line shows the same words, with no raw code. `SyncStatus` takes an optional `pluginName` (default `'the POS plugin'`) for that detail. The outboxes keep retrying on their normal backoff, and orders stay pending, so a 404 during a deploy blip recovers on its own. The next answer that isn't a 404 clears it; an offline (`network`) retry changes nothing.
  Pass one `createBackendNotFound()` tracker as `backendNotFound` to both `createOrderOutbox` and `createRegisterOutbox` so their 404s count together and the notice shows once, whichever outbox meets it first; without it, each outbox keeps its own.
- 9e1032f: One order the store keeps failing no longer stops every later sale. After 5 server-answered failures (offline never counts) the order outbox probes the pending queue one order per backoff interval, oldest first; once the store takes one, the orders whose probes failed are isolated and retried alone, and batching resumes. If no probe gets through, the store is down: nothing is isolated. Retries alternate between the batch (or the probe) and one due isolated order, one request per interval, so neither can starve the other, and isolated orders take turns. An order the store has kept failing for 15 minutes of answered time, on its own clock, is flagged as stuck and stays pending: `OutboxState.stuck`, with a per-order entry in `stuck.orders`, `useOrderOutbox`'s `stuckCommandIds`, `needsAttention`'s `stuckCommandIds` option, `OrdersList`'s `stuck` prop (each order with its own time and reason), and `SyncStatus`'s "Not syncing" line. An offline failure pauses every clock, and the store's next answer of any kind resumes them all; a flagged order stays flagged through an offline spell, since a paused clock keeps its answered time. The HTTP transport now reports a request that got no answer in time as `timeout`, which counts like a 503 and never pauses a clock, and keeps `network` for a store it could not reach.
- ca0beac: Fall back to the server's supported order.create version while preserving stored fiscal figures and command IDs. Record the sent version and downgrade in the order audit, and expose command error details.
- a9cdfc0: Migrate pos_orders to version 4 with optional localWarnings and serverFailures. Record omitted customer details and dropped payment references on the stored order, and show these warnings in the orders list; serverFailures is declared for the next outbox update.
- 9ffa7c0: The till sends `order.create` version 4 (#286) to a server that advertises 4. Each order is resent at the version it first went out at: the outbox records `sentVersion` before an order's first send, so a retry after the store upgrades is byte-identical. With the server's max unknown, the till sends at most 3 and records that. `requeue()` clears `sentVersion` and `downgradedFrom`, since the new `commandId` chooses afresh.

  `pos_orders` moves to schema version 5: `sentVersion` and `downgradedFrom` accept 1 to 4, and the migration records each order without a `sentVersion` at its content version (3 with `display` and `taxByRate`, else 2 when discounted, else 1). Like version 4, this storage is one-way: an older build opens it but shows no orders (ADR-069).

- 6bbd1ba: Each sale records the tax rounding its figures were computed with (#287): `finalizeOrder` writes `taxRounding` on the stored order, the default (`per_order`, `half_away_from_zero`) included, and `custom` as `{ granularity: 'custom' }`. It is the till's own record and is never sent in `order.create`. The Z report splits each sale's tax by rate with the strategy that sale recorded, so its rows are the receipts' rows, and its `breakdowns.tax_rounding_mixed` is `true` when a session's sales used more than one strategy (a `custom` sale counts as the default it applied); `ClosureSheet` then says so, and `buildClosureDocument` carries the same line ready to print as `closure.tax_rounding_note` (`TAX_ROUNDING_MIXED_NOTE`), for the apps' closure templates. `PosOrder.taxRounding` is now required in the type.

  `pos_orders` moves to schema version 6: `taxRounding` is required, and the migration records the default on every older sale, the only rounding any earlier build used. Like version 5, this storage is one-way: an older build opens it but shows no orders, so never roll an app back across it (ADR-069). Before 3.0.0 ships, #242's OPFS upgrade proof is rerun against version 6.

- 222543b: Add `RegisterCommandType`, `RegisterCommandEnvelope` and `AnyCommandEnvelope`, register payloads and results, and the register server capability. `CommandType` and `CommandEnvelope` are unchanged.

  Record the local `register_commands` ledger through `reconcileRegisterCommands`, gated in `useRegisterSession` by its new `commands` and `capabilities` options. Commands are recorded but not sent. Medusa reads the `register` contract.

- 8141c1c: Guard register commands, movement reasons and register ids, exporting RegisterMovementReasonError and RegisterIdInvalidError. Harden register outbox result handling and batch limits.

  Make CommandBatchRequest generic while preserving its existing default envelope type.

- c9798a3: The register outbox now sets `OutboxState.stuck` when the store has kept failing a sent register command for 15 minutes of answered time (`STUCK_AFTER_MS`, shared with the order outbox; offline gaps pause the clock), so the app can say since when till updates haven't reached the online store. The clock clears when the command is applied or rejected. It is kept in memory only: a restart starts it afresh.
- 581472f: Add createRegisterOutbox to send stored register commands serially per register. The app starts it only for a store with the register capability.
- c26ead6: A till no longer sells on a guessed tax rounding. When the store's capabilities read fails (it throws, or answers "unknown", as Vendure's does for a network error or a 5xx), `useStoreSettings` keeps the settings unresolved instead of falling back to the default rounding. It retries by itself after 5 seconds, then 10, doubling to at most 5 minutes. While it waits, the state is `error` with a `nextRetryAt`, and an app shows "Can't reach the store's settings yet. Retrying…". Only a store that reports no rounding, or a connector without `capabilities`, gets the default. Before this, a failed read on a Vendure store set to `per_rate_group_items` meant every sale raised `figures_mismatch`.
- 0e4c9cc: The "since" a cashier reads is a real time (#253). `OutboxState.stuck` (both outboxes) gains `firstFailedAt`: the wall-clock time the first failure of the current stuck run was answered, so an offline gap no longer moves it. `since` keeps its meaning, the clock's virtual start, and still drives the 15-minute threshold. `firstFailedAt` is kept in memory only. After a restart it is absent, and `SyncStatus` and `OrdersList` show the stored time instead, worded "since about 2:49 AM".
- a94b255: `OutboxState` gains `rejected?: number`: the order outbox publishes the count of `pos_orders` the store refused (`syncStatus: 'rejected'`) wherever it publishes `pending`, so it rises when a batch result rejects an order and falls when `requeue()` sends one again. The register outbox leaves it unset. While `rejected` is above 0, `SyncStatus` never says "Sales are up to date.": its whole status line (label, polite live region and iOS announcement) is "1 sale needs attention · The online store refused it. Ask the store owner to look at the till's sync log." or "{n} sales need attention · The online store refused them. Ask the store owner to look at the till's sync log.", in place of the stuck and backend-missing sentences and the sending or retrying line. What else waits stays in the count: "1 sale needs attention, 5 waiting to sync · …" with other sales pending, "…, 2 till updates waiting to sync · …" with till updates, and "…, 5 sales and 2 till updates waiting to sync · …" with both. Below it, "Refused sales stay on this till under Needs attention, each with what to do next.", then the backend-missing detail when the store is missing. With `rejected` 0 or unset, nothing changes. When the store refused a whole batch (`refused` set, no sale carrying a code), the status line is the waiting count followed by " · The online store refused the last send. This till will try again with the next sale, or when the app is reopened." in place of the stuck or backend-missing sentence, and the sending or retrying line (which read "Retrying in 0 s.") is hidden; refused sales still outrank it. With only till updates waiting and the register outbox refused, it ends "…try again with the next till update." instead; with a sale waiting, the sales line wins.
- 5ed6281: The till computes tax with the store's rounding strategy (#287, ADR-071). `ServerCapabilities` gains `taxRounding` (core exports `TaxRounding`): `per_order`, `per_line_items` or `per_rate_group_items`, each with `half_away_from_zero` or `half_up`, or `custom`. Absent, and `custom`, mean today's `per_order` with half away from zero. `TaxProvider` takes `rounding` and `rateCodes` (tax class → the backend's rate name, for `per_rate_group_items`); the order records the strategy as `taxRounding`, and `taxLinesByRate` takes it as a fourth argument. The algorithms are in `docs/contract/field-kinds.md`.
- 5a204a9: `StoreSettings` gains a derived `taxRounding`. `useStoreSettings` fills it from the context's capabilities, or else from one read of the connector's `capabilities()` made before the settings are ready, so each sign-in emits the settings once with the rounding known and no later change holds a sale; a failed read or a connector without `capabilities` gives the default rounding. `taxProviderProps` passes it to `TaxProvider` as `rounding`, so the till rounds tax like the store with no app code (#324). `custom` passes no rounding, and an explicit `rounding` prop still wins.
- 6278d8d: The register outbox can start when its store opens, as the order outbox does (#290). The new `useRegisterOutbox({ commands, transport, deviceId, isEnabled?, onResult?, backendNotFound? })` runs `createRegisterOutbox` over an already-open `register_commands` collection, and calls `start()` so that till updates left pending (after a refused batch, for instance) go out when the app reopens. It returns `{ state, flush }`. A new collection or device id restarts the outbox, and `commands: null` leaves it idle. Apps that create the register outbox themselves should switch to this hook. `SyncStatus`'s till-updates refusal line now ends "…with the next till update, or when the app is reopened.", matching the sales line.
- e15f389: The Vendure connector supplies its tax rate names, so a `per_rate_group_items` store groups a sale's tax the way Vendure does (#324). Apps no longer fetch the names themselves.

  - **`StoreSettings.taxRateCodes`** (core, optional): the backend's tax rate name per tax class, keyed like `taxRatesPpm`, including `default`.
  - **`vendureStoreSettings`** reads each rate's `name` in the tax-rate query it already runs, so no extra request is made. Only the rates `taxRatesPpm` uses count, and `default` follows the same default-category rule. `taxRateCodes` is left out when no names come back.
  - **`taxProviderProps(settings)`** passes `taxRateCodes` to `<TaxProvider>` as `rateCodes`.

### Patch Changes

- d6a5073: **The outbox freezes an order an older till stored before it first sends it** (`freezeSentForm`, which `finalizeOrder` uses too):

  - line names, discount labels and payment references are cut to 255 characters, but ids never are;
  - a customer email or id that `order.create` would refuse is left out;
  - the frozen form is written back, so the receipt and the store see the same bytes.

  So an order stored before the upgrade and still unsent is never refused as `invalid_payload`.

  **New type:** `SentOrder`, an `Order` whose customer id may be missing. The receipt stage, `buildReceiptData` and `Receipt` take it, and a plain `Order` still fits.

- 27d736e: `CommandWarning` gains `bridgeMinor` on `total_mismatch` and a new `tax_rate_mismatch` code, and the till now ignores warning codes it doesn't know (`knownWarnings`), instead of showing them as a store total.
- e59ebec: Each line is taxed at its product's tax class, not the store's default (#288). `ProductTraits` gains an optional `getTaxClass(doc, variantId?)`, the backend's tax class id, a key of `StoreSettings.taxRatesPpm`. `addProduct` and `addEntryToCart` pass it to `addLine` through the new `AddLineInput.taxClass`, which the tax context resolves; a connector without the accessor is unchanged (the default rate). `TaxProvider` taxes a class with no rate at the default rate and warns once per class through the new `taxLogger`. connector-vendure replicates each variant's `taxCategory { id }` and implements the accessor, and its store settings give every tax category with no enabled rate in the default zone an explicit 0 rate, as Vendure charges; its product schema goes to version 2, so the products collection is dropped and downloaded again on the first sync after the upgrade.
- eb203b4: Review follow-ups with no behaviour change (#356, #358):
  - `SyncStatus` and `OrdersList` build their "since {time}" and "since about {time}" text with one shared helper.
  - `useRegisterOutbox`'s docs now say when `transport()` is called, and that the latest `isEnabled` and `onResult` are used without restarting the outbox.
- 8cd7860: A sale the store refuses on its first send is sent once, not twice (found by the Medusa POS app's 3.0.0-next.0 adoption). Before it sends, the outbox stores the order's sent form and version (#300). That write had re-armed the flush, so a refused batch went out again. A write that only records the sent form, for a new sale or for an older one carried over by the pos_orders migrations, is no longer counted as new work. Any other change to a pending sale still sends it.
- af623c9: The order.create string lengths move from `payloadShapeErrors` to the new `payloadBoundErrors`, which `precheckCommand` calls after the replay lookup, so an applied order resent with a long title replays as `duplicate`; `payloadShapeErrors` keeps the types, the `customerId` and `sessionId` bounds and the NUL check. `useSale` applies a tender before logging a dropped reference, and `add()` refuses a product whose id or v3 tax code finalize would refuse; the tender's reference field caps at 255 characters. `finalizeOrder` now freezes the sent form (names and discount labels cut, an unsendable customer email or id left out) and `toOrderCreateEnvelope` sends the stored order unchanged, so every resend is byte-identical.
- ef2f64e: The shared order.create shape check bounds string lengths and refuses NUL, and so does the v3 fiscal-figures check for its display and tax-code strings. The till cuts long names when it stores the order, refuses over-long pass-through references at finalize (and a payment reference as it's entered), refuses a searched or parked customer whose email or id the server would refuse, and validates the customer email at entry. Tills should ship this clamp before plugins adopt the new bounds, so no till sends a sale the server would now refuse.
- d225c58: Internal `@tallyui/*` peer dependencies are published as a caret range (for example `^2.1.0`) instead of an exact version. The packages still release together at one version.
- d329193: The order outbox stores each pending order's stuck clock and isolation in `serverFailures` and restores them when it starts, so after a restart an order the store keeps refusing no longer holds up the other sales, and its stuck flag keeps its start time.
- c00e1ea: `OrdersList` shows a rejected sale's refusal in the cashier's words, one sentence per error code (#269), in both Needs attention and Recent, and never the store's own message. An unknown code, or a rejected sale with no error, shows `platform_error`'s sentence: "The online store refused this sale. Ask the store owner to look at the till's sync log." An `idempotency_mismatch` shows its sentence ("… Don't send it again; ask the store owner to compare the two.") in place of the old "This sale needs checking against the store before it can be sent again." line, and still has no Retry. The order outbox logs every refusal once to the sync log as "Order refused by the store" with the order id, the code and the store's message: a warning, or an error for `unsupported_version` (whose log previously used the message itself as its text).
- 8ae3c53: A register session transition's ledger key now includes its status (`session.transition:<sessionId>:<status>:<at>`), so a close in the same millisecond as the count before it is queued with its `counted`, `closedBy` and `approvedBy` instead of being skipped (#258).
- 9885075: Match variant barcodes and SKUs in product search, and skip disabled Vendure variants when reading the product barcode.
- c48e1dd: Store settings follow-ups to #339 and #341 (#340):

  - **A signed-out till is asked to sign in**, not shown "Retrying…". When the capabilities read fails with an error only the till can fix, `useStoreSettings` gives `error` without `nextRetryAt` and doesn't retry by itself, so the app prompts. That covers a till-class error (a 401, or a till that needs updating) and a `SignInError` with `code: 'invalid_credentials'`; any other sign-in error still waits and retries. Every other failure still waits and retries.
  - **A `/tally/v1/info` JSON body that isn't an object** (`null`, an array or a scalar) is unknown, not the default rounding.

- df80ead: `SyncStatus` takes an optional `registerState` (the register outbox's state): waiting till updates are counted ("1 till update waiting to sync", or named beside the sales), so it never says the sales are up to date while any wait, and with no sale waiting the backend-missing sentence says till updates aren't reaching the online store, or, once `registerState.stuck` is set, "Till updates haven't reached the online store since {time}. …". The backend-missing detail now reads "This till couldn't find {pluginName} on the online store. …". With nothing waiting, the line is only "Sales are up to date." (it replaces "All sales synced"), with no sending, retrying or problem text after it; if the store is missing, the detail reads "This till couldn't find {pluginName} on the online store the last time it checked. …". The status line's accessibility label is the whole visible line instead of "Sync status". The order and register outboxes let go of a shared `backendNotFound` tracker on `stop()` and take it up again on `start()` or `flush()`.
- 37aad35: `useSale` never drops a line tapped while new store settings land (#301). The new sale that new tax settings or currency start on an idle cart now begins in a layout effect, inside the commit that brings those settings, and only when the sale is idle at that moment (no line, cart stage, no save in flight or pending), not as of the last render. Every sale change reads the current order builder, so a call from an older render never reaches a builder that `newSale()` has replaced. A line tapped once the new settings have committed lands on the new sale, priced with the new settings; a line that reaches the sale before its new sale starts keeps that sale, on its old settings.
- 4122dc8: order.create v3 omits a malformed session ID (empty or longer than 36 characters) instead of sending it, so the plugin never refuses the sale for it. At capability 3, `finalizeOrder` refuses a sale whose display lines don't join the order's lines by id and count, or whose display tax mode differs from the order's.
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

### Minor Changes

- [#355](https://github.com/TallyUI/tallyui/pull/355) [`0e4c9cc`](https://github.com/TallyUI/tallyui/commit/0e4c9cc3f9cd329666bf3b565dd24614bafbb590) Thanks [@kilbot](https://github.com/kilbot)! - The "since" a cashier reads is a real time (#253). `OutboxState.stuck` (both outboxes) gains `firstFailedAt`: the wall-clock time the first failure of the current stuck run was answered, so an offline gap no longer moves it. `since` keeps its meaning, the clock's virtual start, and still drives the 15-minute threshold. `firstFailedAt` is kept in memory only. After a restart it is absent, and `SyncStatus` and `OrdersList` show the stored time instead, worded "since about 2:49 AM".

- [#357](https://github.com/TallyUI/tallyui/pull/357) [`6278d8d`](https://github.com/TallyUI/tallyui/commit/6278d8d44f36d4c7f8601f1222807e510662a576) Thanks [@kilbot](https://github.com/kilbot)! - The register outbox can start when its store opens, as the order outbox does (#290). The new `useRegisterOutbox({ commands, transport, deviceId, isEnabled?, onResult?, backendNotFound? })` runs `createRegisterOutbox` over an already-open `register_commands` collection, and calls `start()` so that till updates left pending (after a refused batch, for instance) go out when the app reopens. It returns `{ state, flush }`. A new collection or device id restarts the outbox, and `commands: null` leaves it idle. Apps that create the register outbox themselves should switch to this hook. `SyncStatus`'s till-updates refusal line now ends "…with the next till update, or when the app is reopened.", matching the sales line.

### Patch Changes

- [#359](https://github.com/TallyUI/tallyui/pull/359) [`eb203b4`](https://github.com/TallyUI/tallyui/commit/eb203b4489c58111f10011e825edeff671627ec3) Thanks [@kilbot](https://github.com/kilbot)! - Review follow-ups with no behaviour change (#356, #358):

  - `SyncStatus` and `OrdersList` build their "since {time}" and "since about {time}" text with one shared helper.
  - `useRegisterOutbox`'s docs now say when `transport()` is called, and that the latest `isEnabled` and `onResult` are used without restarting the outbox.

- [#351](https://github.com/TallyUI/tallyui/pull/351) [`c48e1dd`](https://github.com/TallyUI/tallyui/commit/c48e1dd808622191fb97104ecd58cc8cde7dde0d) Thanks [@kilbot](https://github.com/kilbot)! - Store settings follow-ups to #339 and #341 (#340):

  - **A signed-out till is asked to sign in**, not shown "Retrying…". When the capabilities read fails with an error only the till can fix, `useStoreSettings` gives `error` without `nextRetryAt` and doesn't retry by itself, so the app prompts. That covers a till-class error (a 401, or a till that needs updating) and a `SignInError` with `code: 'invalid_credentials'`; any other sign-in error still waits and retries. Every other failure still waits and retries.
  - **A `/tally/v1/info` JSON body that isn't an object** (`null`, an array or a scalar) is unknown, not the default rounding.

- Updated dependencies [[`c48e1dd`](https://github.com/TallyUI/tallyui/commit/c48e1dd808622191fb97104ecd58cc8cde7dde0d), [`3cf5452`](https://github.com/TallyUI/tallyui/commit/3cf5452ba0f6a2f25e88c230201d0e0e68e2e5b5)]:
  - @tallyui/core@3.0.0-next.2

## 3.0.0-next.1

### Minor Changes

- [#339](https://github.com/TallyUI/tallyui/pull/339) [`c26ead6`](https://github.com/TallyUI/tallyui/commit/c26ead66fd839d41d211f72f47079d408d7b975d) Thanks [@kilbot](https://github.com/kilbot)! - A till no longer sells on a guessed tax rounding. When the store's capabilities read fails (it throws, or answers "unknown", as Vendure's does for a network error or a 5xx), `useStoreSettings` keeps the settings unresolved instead of falling back to the default rounding. It retries by itself after 5 seconds, then 10, doubling to at most 5 minutes. While it waits, the state is `error` with a `nextRetryAt`, and an app shows "Can't reach the store's settings yet. Retrying…". Only a store that reports no rounding, or a connector without `capabilities`, gets the default. Before this, a failed read on a Vendure store set to `per_rate_group_items` meant every sale raised `figures_mismatch`.

- [#334](https://github.com/TallyUI/tallyui/pull/334) [`e15f389`](https://github.com/TallyUI/tallyui/commit/e15f389e077a535b06a65e00c3989e7a652d7990) Thanks [@kilbot](https://github.com/kilbot)! - The Vendure connector supplies its tax rate names, so a `per_rate_group_items` store groups a sale's tax the way Vendure does (#324). Apps no longer fetch the names themselves.

  - **`StoreSettings.taxRateCodes`** (core, optional): the backend's tax rate name per tax class, keyed like `taxRatesPpm`, including `default`.
  - **`vendureStoreSettings`** reads each rate's `name` in the tax-rate query it already runs, so no extra request is made. Only the rates `taxRatesPpm` uses count, and `default` follows the same default-category rule. `taxRateCodes` is left out when no names come back.
  - **`taxProviderProps(settings)`** passes `taxRateCodes` to `<TaxProvider>` as `rateCodes`.

### Patch Changes

- [#335](https://github.com/TallyUI/tallyui/pull/335) [`8cd7860`](https://github.com/TallyUI/tallyui/commit/8cd78603e7edd7dc237d55ec3bab7f7e950a3518) Thanks [@kilbot](https://github.com/kilbot)! - A sale the store refuses on its first send is sent once, not twice (found by the Medusa POS app's 3.0.0-next.0 adoption). Before it sends, the outbox stores the order's sent form and version (#300). That write had re-armed the flush, so a refused batch went out again. A write that only records the sent form, for a new sale or for an older one carried over by the pos_orders migrations, is no longer counted as new work. Any other change to a pending sale still sends it.

- Updated dependencies [[`7fee0c1`](https://github.com/TallyUI/tallyui/commit/7fee0c19d57eb45130549101e5dd32cf593fdeea), [`eb5a032`](https://github.com/TallyUI/tallyui/commit/eb5a0322fe11b55e9158fb3374be14a12ac6b78b), [`8cf3ea4`](https://github.com/TallyUI/tallyui/commit/8cf3ea4a442a67ff0b229a6498503fd8b65a2ae5), [`e15f389`](https://github.com/TallyUI/tallyui/commit/e15f389e077a535b06a65e00c3989e7a652d7990), [`ddd9e85`](https://github.com/TallyUI/tallyui/commit/ddd9e85008f43e780cc0ee3754463eb7aa819a2a)]:
  - @tallyui/core@3.0.0-next.1

## 3.0.0-next.0

### Major Changes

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

### Minor Changes

- [#205](https://github.com/TallyUI/tallyui/pull/205) [`78d324e`](https://github.com/TallyUI/tallyui/commit/78d324edabe07b30953c7c0c4c1947455c544bb4) Thanks [@kilbot](https://github.com/kilbot)! - Add useSale.setCustomer and ReceiptData.header.customer, customerTraits, CustomerPicker, generic CustomerSelect/CustomerCard with traits overrides, CustomerForm.showAddress, and the receipt's customer line.

  CustomerSelect rows are now pressable, so choosing a result works on the web (it previously did nothing).

- [#179](https://github.com/TallyUI/tallyui/pull/179) [`901fa66`](https://github.com/TallyUI/tallyui/commit/901fa666f4ab345bf07b2d6b38c6e5dc58596f39) Thanks [@kilbot](https://github.com/kilbot)! - Add `order.create` envelope version 3, its display and tax-rate wire types, and the payload's `sessionId` and customer reference.

  At capability 3, `finalizeOrder` copies the receipt's `display` and `taxByRate` into the sale. Version 3 sends those figures and the sale's session (stamped or late) as `sessionId`. Older orders keep their existing envelope version.

  Move `pos_orders` to schema version 3 with a `sessionId` index and the optional `sentVersion` and `downgradedFrom` fields (declared for the outbox's version fallback, not yet written). Apps must open `pos_orders` with `addPosOrderCollection`, which migrates it.

- [#291](https://github.com/TallyUI/tallyui/pull/291) [`bf2d805`](https://github.com/TallyUI/tallyui/commit/bf2d805334c83d4f20f408e185add336331de38e) Thanks [@kilbot](https://github.com/kilbot)! - `order.create` version 4 (#286): every `discountMinor`, the order's and each line's, is tax-exclusive, so their sum still holds. Core accepts version 4 with version 3's fields. The till's envelope builder (`toOrderCreateEnvelope`) produces version 4 when capped at 4 or more and the order's `sentVersion` doesn't hold it lower. The till doesn't send version 4 yet: the outbox doesn't pass the server's max, so it still sends version 3 or lower with the same figures, byte-identical.

- [#245](https://github.com/TallyUI/tallyui/pull/245) [`130d28e`](https://github.com/TallyUI/tallyui/commit/130d28e31c135fd94f2c30fb32897a5b20a56ab0) Thanks [@kilbot](https://github.com/kilbot)! - A store that keeps answering 404 is no longer silent. After 3 consecutive 404 answers the order and register outboxes set `OutboxState.backendMissing: { since }` (when the first of them arrived), and `SyncStatus` tells the cashier in plain words that sales aren't reaching the online store and are saved on the till, with a detail line for the store owner, instead of showing `retrying (status_404)`; the stuck line shows the same words, with no raw code. `SyncStatus` takes an optional `pluginName` (default `'the POS plugin'`) for that detail. The outboxes keep retrying on their normal backoff, and orders stay pending, so a 404 during a deploy blip recovers on its own. The next answer that isn't a 404 clears it; an offline (`network`) retry changes nothing.
  Pass one `createBackendNotFound()` tracker as `backendNotFound` to both `createOrderOutbox` and `createRegisterOutbox` so their 404s count together and the notice shows once, whichever outbox meets it first; without it, each outbox keeps its own.

- [#212](https://github.com/TallyUI/tallyui/pull/212) [`9e1032f`](https://github.com/TallyUI/tallyui/commit/9e1032ff041a723ca320fb6bbcd9dabcd58d5e0b) Thanks [@kilbot](https://github.com/kilbot)! - One order the store keeps failing no longer stops every later sale. After 5 server-answered failures (offline never counts) the order outbox probes the pending queue one order per backoff interval, oldest first; once the store takes one, the orders whose probes failed are isolated and retried alone, and batching resumes. If no probe gets through, the store is down: nothing is isolated. Retries alternate between the batch (or the probe) and one due isolated order, one request per interval, so neither can starve the other, and isolated orders take turns. An order the store has kept failing for 15 minutes of answered time, on its own clock, is flagged as stuck and stays pending: `OutboxState.stuck`, with a per-order entry in `stuck.orders`, `useOrderOutbox`'s `stuckCommandIds`, `needsAttention`'s `stuckCommandIds` option, `OrdersList`'s `stuck` prop (each order with its own time and reason), and `SyncStatus`'s "Not syncing" line. An offline failure pauses every clock, and the store's next answer of any kind resumes them all; a flagged order stays flagged through an offline spell, since a paused clock keeps its answered time. The HTTP transport now reports a request that got no answer in time as `timeout`, which counts like a 503 and never pauses a clock, and keeps `network` for a store it could not reach.

- [#182](https://github.com/TallyUI/tallyui/pull/182) [`ca0beac`](https://github.com/TallyUI/tallyui/commit/ca0beacdafb14f3b5cae7c7593de23ed82b0d2d5) Thanks [@kilbot](https://github.com/kilbot)! - Fall back to the server's supported order.create version while preserving stored fiscal figures and command IDs. Record the sent version and downgrade in the order audit, and expose command error details.

- [#223](https://github.com/TallyUI/tallyui/pull/223) [`a9cdfc0`](https://github.com/TallyUI/tallyui/commit/a9cdfc03369dace3495838608d4ac7ceeae2ae07) Thanks [@kilbot](https://github.com/kilbot)! - Migrate pos_orders to version 4 with optional localWarnings and serverFailures. Record omitted customer details and dropped payment references on the stored order, and show these warnings in the orders list; serverFailures is declared for the next outbox update.

- [#300](https://github.com/TallyUI/tallyui/pull/300) [`9ffa7c0`](https://github.com/TallyUI/tallyui/commit/9ffa7c0400664baba9667f0e4354631229cbc464) Thanks [@kilbot](https://github.com/kilbot)! - The till sends `order.create` version 4 (#286) to a server that advertises 4. Each order is resent at the version it first went out at: the outbox records `sentVersion` before an order's first send, so a retry after the store upgrades is byte-identical. With the server's max unknown, the till sends at most 3 and records that. `requeue()` clears `sentVersion` and `downgradedFrom`, since the new `commandId` chooses afresh.

  `pos_orders` moves to schema version 5: `sentVersion` and `downgradedFrom` accept 1 to 4, and the migration records each order without a `sentVersion` at its content version (3 with `display` and `taxByRate`, else 2 when discounted, else 1). Like version 4, this storage is one-way: an older build opens it but shows no orders (ADR-069).

- [#318](https://github.com/TallyUI/tallyui/pull/318) [`6bbd1ba`](https://github.com/TallyUI/tallyui/commit/6bbd1ba88fe1f01fe20c52728fce81f55813b75f) Thanks [@kilbot](https://github.com/kilbot)! - Each sale records the tax rounding its figures were computed with (#287): `finalizeOrder` writes `taxRounding` on the stored order, the default (`per_order`, `half_away_from_zero`) included, and `custom` as `{ granularity: 'custom' }`. It is the till's own record and is never sent in `order.create`. The Z report splits each sale's tax by rate with the strategy that sale recorded, so its rows are the receipts' rows, and its `breakdowns.tax_rounding_mixed` is `true` when a session's sales used more than one strategy (a `custom` sale counts as the default it applied); `ClosureSheet` then says so, and `buildClosureDocument` carries the same line ready to print as `closure.tax_rounding_note` (`TAX_ROUNDING_MIXED_NOTE`), for the apps' closure templates. `PosOrder.taxRounding` is now required in the type.

  `pos_orders` moves to schema version 6: `taxRounding` is required, and the migration records the default on every older sale, the only rounding any earlier build used. Like version 5, this storage is one-way: an older build opens it but shows no orders, so never roll an app back across it (ADR-069). Before 3.0.0 ships, #242's OPFS upgrade proof is rerun against version 6.

- [#188](https://github.com/TallyUI/tallyui/pull/188) [`222543b`](https://github.com/TallyUI/tallyui/commit/222543b8c9130d2c79a294603195940143bd611c) Thanks [@kilbot](https://github.com/kilbot)! - Add `RegisterCommandType`, `RegisterCommandEnvelope` and `AnyCommandEnvelope`, register payloads and results, and the register server capability. `CommandType` and `CommandEnvelope` are unchanged.

  Record the local `register_commands` ledger through `reconcileRegisterCommands`, gated in `useRegisterSession` by its new `commands` and `capabilities` options. Commands are recorded but not sent. Medusa reads the `register` contract.

- [#202](https://github.com/TallyUI/tallyui/pull/202) [`8141c1c`](https://github.com/TallyUI/tallyui/commit/8141c1cb1591a8b8299ffc00fe4f9a77a7cd8289) Thanks [@kilbot](https://github.com/kilbot)! - Guard register commands, movement reasons and register ids, exporting RegisterMovementReasonError and RegisterIdInvalidError. Harden register outbox result handling and batch limits.

  Make CommandBatchRequest generic while preserving its existing default envelope type.

- [#272](https://github.com/TallyUI/tallyui/pull/272) [`c9798a3`](https://github.com/TallyUI/tallyui/commit/c9798a334557a75495211f85edfdfaca68966667) Thanks [@kilbot](https://github.com/kilbot)! - The register outbox now sets `OutboxState.stuck` when the store has kept failing a sent register command for 15 minutes of answered time (`STUCK_AFTER_MS`, shared with the order outbox; offline gaps pause the clock), so the app can say since when till updates haven't reached the online store. The clock clears when the command is applied or rejected. It is kept in memory only: a restart starts it afresh.

- [#201](https://github.com/TallyUI/tallyui/pull/201) [`581472f`](https://github.com/TallyUI/tallyui/commit/581472f659593568b98e50d91ad7c150478567b6) Thanks [@kilbot](https://github.com/kilbot)! - Add createRegisterOutbox to send stored register commands serially per register. The app starts it only for a store with the register capability.

- [#289](https://github.com/TallyUI/tallyui/pull/289) [`a94b255`](https://github.com/TallyUI/tallyui/commit/a94b255f52b83c94639a6152ac8401b0edb02d98) Thanks [@kilbot](https://github.com/kilbot)! - `OutboxState` gains `rejected?: number`: the order outbox publishes the count of `pos_orders` the store refused (`syncStatus: 'rejected'`) wherever it publishes `pending`, so it rises when a batch result rejects an order and falls when `requeue()` sends one again. The register outbox leaves it unset. While `rejected` is above 0, `SyncStatus` never says "Sales are up to date.": its whole status line (label, polite live region and iOS announcement) is "1 sale needs attention · The online store refused it. Ask the store owner to look at the till's sync log." or "{n} sales need attention · The online store refused them. Ask the store owner to look at the till's sync log.", in place of the stuck and backend-missing sentences and the sending or retrying line. What else waits stays in the count: "1 sale needs attention, 5 waiting to sync · …" with other sales pending, "…, 2 till updates waiting to sync · …" with till updates, and "…, 5 sales and 2 till updates waiting to sync · …" with both. Below it, "Refused sales stay on this till under Needs attention, each with what to do next.", then the backend-missing detail when the store is missing. With `rejected` 0 or unset, nothing changes. When the store refused a whole batch (`refused` set, no sale carrying a code), the status line is the waiting count followed by " · The online store refused the last send. This till will try again with the next sale, or when the app is reopened." in place of the stuck or backend-missing sentence, and the sending or retrying line (which read "Retrying in 0 s.") is hidden; refused sales still outrank it. With only till updates waiting and the register outbox refused, it ends "…try again with the next till update." instead; with a sale waiting, the sales line wins.

- [#309](https://github.com/TallyUI/tallyui/pull/309) [`5ed6281`](https://github.com/TallyUI/tallyui/commit/5ed62816fe28a3ef3b001600b9d6a08de22d4a7e) Thanks [@kilbot](https://github.com/kilbot)! - The till computes tax with the store's rounding strategy (#287, ADR-071). `ServerCapabilities` gains `taxRounding` (core exports `TaxRounding`): `per_order`, `per_line_items` or `per_rate_group_items`, each with `half_away_from_zero` or `half_up`, or `custom`. Absent, and `custom`, mean today's `per_order` with half away from zero. `TaxProvider` takes `rounding` and `rateCodes` (tax class → the backend's rate name, for `per_rate_group_items`); the order records the strategy as `taxRounding`, and `taxLinesByRate` takes it as a fourth argument. The algorithms are in `docs/contract/field-kinds.md`.

- [#326](https://github.com/TallyUI/tallyui/pull/326) [`5a204a9`](https://github.com/TallyUI/tallyui/commit/5a204a949e33f53d6087845d59e4bab1fe4a1474) Thanks [@kilbot](https://github.com/kilbot)! - `StoreSettings` gains a derived `taxRounding`. `useStoreSettings` fills it from the context's capabilities, or else from one read of the connector's `capabilities()` made before the settings are ready, so each sign-in emits the settings once with the rounding known and no later change holds a sale; a failed read or a connector without `capabilities` gives the default rounding. `taxProviderProps` passes it to `TaxProvider` as `rounding`, so the till rounds tax like the store with no app code (#324). `custom` passes no rounding, and an explicit `rounding` prop still wins.

### Patch Changes

- [#225](https://github.com/TallyUI/tallyui/pull/225) [`d6a5073`](https://github.com/TallyUI/tallyui/commit/d6a5073ad5792bce70238e2505c8cf766c8037bb) Thanks [@kilbot](https://github.com/kilbot)! - **The outbox freezes an order an older till stored before it first sends it** (`freezeSentForm`, which `finalizeOrder` uses too):

  - line names, discount labels and payment references are cut to 255 characters, but ids never are;
  - a customer email or id that `order.create` would refuse is left out;
  - the frozen form is written back, so the receipt and the store see the same bytes.

  So an order stored before the upgrade and still unsent is never refused as `invalid_payload`.

  **New type:** `SentOrder`, an `Order` whose customer id may be missing. The receipt stage, `buildReceiptData` and `Receipt` take it, and a plain `Order` still fits.

- [#207](https://github.com/TallyUI/tallyui/pull/207) [`27d736e`](https://github.com/TallyUI/tallyui/commit/27d736e4ad8cbba835de31fa8492af28d59deea1) Thanks [@kilbot](https://github.com/kilbot)! - `CommandWarning` gains `bridgeMinor` on `total_mismatch` and a new `tax_rate_mismatch` code, and the till now ignores warning codes it doesn't know (`knownWarnings`), instead of showing them as a store total.

- [#292](https://github.com/TallyUI/tallyui/pull/292) [`e59ebec`](https://github.com/TallyUI/tallyui/commit/e59ebecfc580bc5bca706c8e37fc825281a88cef) Thanks [@kilbot](https://github.com/kilbot)! - Each line is taxed at its product's tax class, not the store's default (#288). `ProductTraits` gains an optional `getTaxClass(doc, variantId?)`, the backend's tax class id, a key of `StoreSettings.taxRatesPpm`. `addProduct` and `addEntryToCart` pass it to `addLine` through the new `AddLineInput.taxClass`, which the tax context resolves; a connector without the accessor is unchanged (the default rate). `TaxProvider` taxes a class with no rate at the default rate and warns once per class through the new `taxLogger`. connector-vendure replicates each variant's `taxCategory { id }` and implements the accessor, and its store settings give every tax category with no enabled rate in the default zone an explicit 0 rate, as Vendure charges; its product schema goes to version 2, so the products collection is dropped and downloaded again on the first sync after the upgrade.

- [#224](https://github.com/TallyUI/tallyui/pull/224) [`af623c9`](https://github.com/TallyUI/tallyui/commit/af623c91f4c4469e9da9740fcea470ec33f6bc5f) Thanks [@kilbot](https://github.com/kilbot)! - The order.create string lengths move from `payloadShapeErrors` to the new `payloadBoundErrors`, which `precheckCommand` calls after the replay lookup, so an applied order resent with a long title replays as `duplicate`; `payloadShapeErrors` keeps the types, the `customerId` and `sessionId` bounds and the NUL check. `useSale` applies a tender before logging a dropped reference, and `add()` refuses a product whose id or v3 tax code finalize would refuse; the tender's reference field caps at 255 characters. `finalizeOrder` now freezes the sent form (names and discount labels cut, an unsendable customer email or id left out) and `toOrderCreateEnvelope` sends the stored order unchanged, so every resend is byte-identical.

- [#222](https://github.com/TallyUI/tallyui/pull/222) [`ef2f64e`](https://github.com/TallyUI/tallyui/commit/ef2f64ec52c1f3048c603de92acab7685bed8fe8) Thanks [@kilbot](https://github.com/kilbot)! - The shared order.create shape check bounds string lengths and refuses NUL, and so does the v3 fiscal-figures check for its display and tax-code strings. The till cuts long names when it stores the order, refuses over-long pass-through references at finalize (and a payment reference as it's entered), refuses a searched or parked customer whose email or id the server would refuse, and validates the customer email at entry. Tills should ship this clamp before plugins adopt the new bounds, so no till sends a sale the server would now refuse.

- [#186](https://github.com/TallyUI/tallyui/pull/186) [`d225c58`](https://github.com/TallyUI/tallyui/commit/d225c5819954f7c3e91e0c9180cb634530304061) Thanks [@kilbot](https://github.com/kilbot)! - Internal `@tallyui/*` peer dependencies are published as a caret range (for example `^2.1.0`) instead of an exact version. The packages still release together at one version.

- [#223](https://github.com/TallyUI/tallyui/pull/223) [`d329193`](https://github.com/TallyUI/tallyui/commit/d3291935ba99dcdea00134157604404790bbecdb) Thanks [@kilbot](https://github.com/kilbot)! - The order outbox stores each pending order's stuck clock and isolation in `serverFailures` and restores them when it starts, so after a restart an order the store keeps refusing no longer holds up the other sales, and its stuck flag keeps its start time.

- [#314](https://github.com/TallyUI/tallyui/pull/314) [`c00e1ea`](https://github.com/TallyUI/tallyui/commit/c00e1ea553060e70c1ebcc16ab63f7793adab034) Thanks [@kilbot](https://github.com/kilbot)! - `OrdersList` shows a rejected sale's refusal in the cashier's words, one sentence per error code (#269), in both Needs attention and Recent, and never the store's own message. An unknown code, or a rejected sale with no error, shows `platform_error`'s sentence: "The online store refused this sale. Ask the store owner to look at the till's sync log." An `idempotency_mismatch` shows its sentence ("… Don't send it again; ask the store owner to compare the two.") in place of the old "This sale needs checking against the store before it can be sent again." line, and still has no Retry. The order outbox logs every refusal once to the sync log as "Order refused by the store" with the order id, the code and the store's message: a warning, or an error for `unsupported_version` (whose log previously used the message itself as its text).

- [#277](https://github.com/TallyUI/tallyui/pull/277) [`8ae3c53`](https://github.com/TallyUI/tallyui/commit/8ae3c53e0af89cf38ad8208362d75b08ae007093) Thanks [@kilbot](https://github.com/kilbot)! - A register session transition's ledger key now includes its status (`session.transition:<sessionId>:<status>:<at>`), so a close in the same millisecond as the count before it is queued with its `counted`, `closedBy` and `approvedBy` instead of being skipped (#258).

- [#203](https://github.com/TallyUI/tallyui/pull/203) [`9885075`](https://github.com/TallyUI/tallyui/commit/98850759e9531a13b004a6be7be1115392f46a1d) Thanks [@kilbot](https://github.com/kilbot)! - Match variant barcodes and SKUs in product search, and skip disabled Vendure variants when reading the product barcode.

- [#263](https://github.com/TallyUI/tallyui/pull/263) [`df80ead`](https://github.com/TallyUI/tallyui/commit/df80ead050072de985582e44c1a01c10d8ea9acd) Thanks [@kilbot](https://github.com/kilbot)! - `SyncStatus` takes an optional `registerState` (the register outbox's state): waiting till updates are counted ("1 till update waiting to sync", or named beside the sales), so it never says the sales are up to date while any wait, and with no sale waiting the backend-missing sentence says till updates aren't reaching the online store, or, once `registerState.stuck` is set, "Till updates haven't reached the online store since {time}. …". The backend-missing detail now reads "This till couldn't find {pluginName} on the online store. …". With nothing waiting, the line is only "Sales are up to date." (it replaces "All sales synced"), with no sending, retrying or problem text after it; if the store is missing, the detail reads "This till couldn't find {pluginName} on the online store the last time it checked. …". The status line's accessibility label is the whole visible line instead of "Sync status". The order and register outboxes let go of a shared `backendNotFound` tracker on `stop()` and take it up again on `start()` or `flush()`.

- [#303](https://github.com/TallyUI/tallyui/pull/303) [`37aad35`](https://github.com/TallyUI/tallyui/commit/37aad3527391b99b50515386bc76a569ee13460a) Thanks [@kilbot](https://github.com/kilbot)! - `useSale` never drops a line tapped while new store settings land (#301). The new sale that new tax settings or currency start on an idle cart now begins in a layout effect, inside the commit that brings those settings, and only when the sale is idle at that moment (no line, cart stage, no save in flight or pending), not as of the last render. Every sale change reads the current order builder, so a call from an older render never reaches a builder that `newSale()` has replaced. A line tapped once the new settings have committed lands on the new sale, priced with the new settings; a line that reaches the sale before its new sale starts keeps that sale, on its old settings.

- [#185](https://github.com/TallyUI/tallyui/pull/185) [`4122dc8`](https://github.com/TallyUI/tallyui/commit/4122dc8e1bbe97a62af35c93fed9d72a1067705f) Thanks [@kilbot](https://github.com/kilbot)! - order.create v3 omits a malformed session ID (empty or longer than 36 characters) instead of sending it, so the plugin never refuses the sale for it. At capability 3, `finalizeOrder` refuses a sale whose display lines don't join the order's lines by id and count, or whose display tax mode differs from the order's.

- Updated dependencies [[`4de75c2`](https://github.com/TallyUI/tallyui/commit/4de75c2e844d53fdbccd40c4ad4d4004a0641f57), [`894b6ae`](https://github.com/TallyUI/tallyui/commit/894b6aec27fcc157e65e68fee1f8134ef201712f), [`04905ef`](https://github.com/TallyUI/tallyui/commit/04905efd0c23a77159ce0682ed34df4567896bf0), [`faa7cda`](https://github.com/TallyUI/tallyui/commit/faa7cda925c6ca52e47357bd09d920813051c62b), [`9f34416`](https://github.com/TallyUI/tallyui/commit/9f34416619db35733ef85d98b225be5c046d12d5), [`fb57e1d`](https://github.com/TallyUI/tallyui/commit/fb57e1d8d97c3e03603a3bcc49470ce73bdb3b6d), [`898e98b`](https://github.com/TallyUI/tallyui/commit/898e98ba31387bbece8b79c5c0cc50d27f8cd3af), [`75c5dce`](https://github.com/TallyUI/tallyui/commit/75c5dced41a1c99da03614304fc87adad4bc684c), [`ba63f04`](https://github.com/TallyUI/tallyui/commit/ba63f04ef725774ec762a34a619534abb3bf2339), [`0d04d13`](https://github.com/TallyUI/tallyui/commit/0d04d13eff8a3bf7aed7cf747464e145a74dea35), [`78d324e`](https://github.com/TallyUI/tallyui/commit/78d324edabe07b30953c7c0c4c1947455c544bb4), [`24b74fd`](https://github.com/TallyUI/tallyui/commit/24b74fdfe39198c124cac707c31106affd7cc93b), [`54ee98a`](https://github.com/TallyUI/tallyui/commit/54ee98a583d5543538fb0641aa322a87e5f8cfaf), [`27d736e`](https://github.com/TallyUI/tallyui/commit/27d736e4ad8cbba835de31fa8492af28d59deea1), [`e59ebec`](https://github.com/TallyUI/tallyui/commit/e59ebecfc580bc5bca706c8e37fc825281a88cef), [`2ecaa36`](https://github.com/TallyUI/tallyui/commit/2ecaa3661eae0ad8ec5d0ce3a344dc24262f387b), [`901fa66`](https://github.com/TallyUI/tallyui/commit/901fa666f4ab345bf07b2d6b38c6e5dc58596f39), [`bf2d805`](https://github.com/TallyUI/tallyui/commit/bf2d805334c83d4f20f408e185add336331de38e), [`ca0beac`](https://github.com/TallyUI/tallyui/commit/ca0beacdafb14f3b5cae7c7593de23ed82b0d2d5), [`af623c9`](https://github.com/TallyUI/tallyui/commit/af623c91f4c4469e9da9740fcea470ec33f6bc5f), [`ef2f64e`](https://github.com/TallyUI/tallyui/commit/ef2f64ec52c1f3048c603de92acab7685bed8fe8), [`5c90aed`](https://github.com/TallyUI/tallyui/commit/5c90aed083d8245e12a645aafa9c9e6a3e7bbc61), [`668f71f`](https://github.com/TallyUI/tallyui/commit/668f71f6cf06af4a41fe686e98546f25e2e191ee), [`457162d`](https://github.com/TallyUI/tallyui/commit/457162d04dcd3c6f588cdb6ab90efea36081f4df), [`222543b`](https://github.com/TallyUI/tallyui/commit/222543b8c9130d2c79a294603195940143bd611c), [`8141c1c`](https://github.com/TallyUI/tallyui/commit/8141c1cb1591a8b8299ffc00fe4f9a77a7cd8289), [`ce4f796`](https://github.com/TallyUI/tallyui/commit/ce4f796aff7c739cb555b61f9a167cc803d8b5c2), [`6673faf`](https://github.com/TallyUI/tallyui/commit/6673fafcc682e825c94cfc66932da07cabd24e35), [`1f4d0ab`](https://github.com/TallyUI/tallyui/commit/1f4d0ab8006f41586740195831aaa0c9adc17f15), [`5ed6281`](https://github.com/TallyUI/tallyui/commit/5ed62816fe28a3ef3b001600b9d6a08de22d4a7e), [`5a204a9`](https://github.com/TallyUI/tallyui/commit/5a204a949e33f53d6087845d59e4bab1fe4a1474), [`7d1bc98`](https://github.com/TallyUI/tallyui/commit/7d1bc98b842258d67f6d5d380bc925e16e649ca2)]:
  - @tallyui/core@3.0.0-next.0

## 2.0.0

### Major Changes

- [#24](https://github.com/TallyUI/tallyui/pull/24) [`e7b2fa5`](https://github.com/TallyUI/tallyui/commit/e7b2fa5e08d4df3a7a8103d536771c1f4341dbb1) Thanks [@kilbot](https://github.com/kilbot)! - **Breaking:** removes the floating-point money and rate paths.
  - `calculateTax`, `extractTax`, `addTax`, `TaxResult` and `formatCurrency` are deleted. Use the exact tax API (`computeOrderTax`, `taxMicros`) and `formatMoney`.
  - `TaxContext.getTaxRate()`, which returned a fraction, is replaced by `getTaxRatePpm()`, which returns integer parts per million.
  - `TaxProvider` takes `ratesPpm` and validates it.
  - `useCurrencyFormatter()` now formats `Money`, and `useCurrencyCode()` is added.

### Minor Changes

- [#168](https://github.com/TallyUI/tallyui/pull/168) [`670d3b8`](https://github.com/TallyUI/tallyui/commit/670d3b89c4f139276d3c902705e1eb04bdc959c6) Thanks [@kilbot](https://github.com/kilbot)! - The register approval gate is enforced in `useRegisterSession`'s `closeSession`, not only in `RegisterCount`: over `varianceThreshold`, a close without `approvedBy` throws the new `RegisterApprovalRequiredError` before any write, blind mode included. `closeSession` takes `approvedBy` and `approvedByName`, and they reach the Z (`breakdowns.approved_by`, `approved_by_name`); the store's `closeSession` takes `approvedBy`. `useRegisterSession`'s `register` option accepts `null` while its host opens. `closeNeedsApproval` is the shared "over threshold" rule. `RegisterCount` passes `approve()`'s `approvedBy` and `approvedByName` to `closeSession`, and shows the hook's refusal with the same copy.

- [#175](https://github.com/TallyUI/tallyui/pull/175) [`a9b77fe`](https://github.com/TallyUI/tallyui/commit/a9b77fe4b512cf7820ccbd07898408e1e8a59cc6) Thanks [@kilbot](https://github.com/kilbot)! - One close in flight per register. `useRegisterSession`'s `closeSession` joins a close already running for the same register, in any hook instance, and returns its closure (the joining call's `counted`, `approvedBy` and `approvedByName` are ignored), so a tap during a close no longer starts a second, overlapping one. The hook returns a new `closing` flag, true while that close is in flight. `RegisterColumn` keeps the count slot up while closing instead of flashing the Finish-closing card, whose button now has `nativeID="register-column-finish-close-button"`. `describeRegisterBarPill` takes `closing` and returns the new `'Close not finished'` pill for a closed session that isn't closing, right after 'Choose a register' and ahead of 'Offline'; `RegisterBar` passes `register.closing`.

- [#149](https://github.com/TallyUI/tallyui/pull/149) [`1e2ee56`](https://github.com/TallyUI/tallyui/commit/1e2ee56248d1aee2287fa9af48845e35cafdacac) Thanks [@kilbot](https://github.com/kilbot)! - A failed save can now end in Continue once its order is confirmed stored. `useOrderOutbox` gains `isStored(order)`, and `record` now treats an order stored with the same `id` and money-bearing content (`sameSale`, new) as stored whatever its `commandId`, so a Retry after a requeue no longer fails forever; other content throws the new `OrderContentMismatchError`. `useSale` takes an optional `isStored` and exposes `canContinue` and `continueSale()`; `Tender` renders Continue when `canContinue` is true. `newSale()` is now refused while a failed or running save's order isn't confirmed stored; a refusal during a running save asks `isStored` again, so a hung save whose order is stored can still Continue. A confirmed order is never handed to `onSaleCompleted` again (#147's background re-hand is gone). `saleLogger` and `outboxLogger` are now exported.

- [#115](https://github.com/TallyUI/tallyui/pull/115) [`4df9be4`](https://github.com/TallyUI/tallyui/commit/4df9be400debddb67859482c17f9e68dadbf46d1) Thanks [@kilbot](https://github.com/kilbot)! - Discounts are pre-tax (ADR-062). An order discount is allocated across the lines in proportion to their own-mode amounts (the new `allocateOrderDiscount`, largest-remainder rounding), each line carries its share in `orderDiscountMinor` and is taxed after it, so an order discount now lowers the tax instead of coming off the total after tax. A discounted `order.create` is version 2, with `discountMinor` on each discounted line and on the payload; a discount-free payload stays version 1, byte-identical. `finalize` still rejects discounts until the plugins honour version 2. Receipt lines show their `discountMinor`. Stacked percentage order discounts are additive, each computed on the pre-order-discount base rather than compounding on what an earlier discount leaves, and every discount (line or order, percentage or fixed) is clamped to 0 so a negative value can never raise a price.

- [#132](https://github.com/TallyUI/tallyui/pull/132) [`7c69fce`](https://github.com/TallyUI/tallyui/commit/7c69fce5ed409b4e6ee0b8693ef49382658574c5) Thanks [@kilbot](https://github.com/kilbot)! - `order.display` gains `lines` and `orderDiscountMinor` (ADR-063). Each line shows its amount before any discount, with its own discounts as sub-rows, all in the display mode. The order discounts appear as one row, not allocated to the lines. Every discount row is its own-mode amount converted on its own, so it's exact. `display.subtotalMinor` is now derived from the total and the discount rows, so `Σ lines === subtotalMinor` and `Σ sub-rows + orderDiscountMinor === discountMinor` hold exactly. Single-mode carts show the same figures as before; mixed-mode carts can shift by about a cent, carried by the last converted line's amount.

  `ReceiptLineItem` gains `displayAmountMinor` and `displayDiscounts`, and `ReceiptData` gains `orderDiscountMinor`. Print these above the subtotal. `lineTotalMinor` is unchanged: it's after every discount and is kept for existing readers.

  `CartTotal` now orders its rows Subtotal / Discount / Tax / Total, matching the receipt, and takes an optional `taxInclusive`, which labels the tax rows "incl." instead of adding them.

- [#127](https://github.com/TallyUI/tallyui/pull/127) [`2a0ca7f`](https://github.com/TallyUI/tallyui/commit/2a0ca7fe2d56d618d2a33b46704ffa2811a761bc) Thanks [@kilbot](https://github.com/kilbot)! - `Order` gains `display: DisplayTotals` (ADR-063): the cart's subtotal before discounts, the discount, the tax and the total in the store's display mode, which add up on screen even in a mixed-mode cart. The settlement figures (`subtotalMinor`, `discountMinor`, `taxMinor`, `totalMinor`) and the `order.create` payload are unchanged; `display` is never sent to the server; a parked draft may carry it, but it is recomputed on resume.

- [#163](https://github.com/TallyUI/tallyui/pull/163) [`714b4bd`](https://github.com/TallyUI/tallyui/commit/714b4bd3f478fc89c7bbf5c455a88d307c53ef2d) Thanks [@kilbot](https://github.com/kilbot)! - `useSale`'s hung-save check guard is now scoped per completion instead of a shared boolean: a sale whose `isStored` never settles can no longer block a later sale's own hung-save poll from ever confirming and offering Continue (medusapos's #85 review).

  `useOrderOutbox`'s `isStored` now logs "A stored order has this id with different content" at most once per order id for the hook's lifetime, instead of on every 5 s poll of a hung save.

  `useOrderOutbox` also exposes `savesInFlight: number`, the count of `record()` calls not yet settled, so an app can hold sign-out while a save is in flight.

- [#161](https://github.com/TallyUI/tallyui/pull/161) [`f4a4d74`](https://github.com/TallyUI/tallyui/commit/f4a4d74d153f28bd2fdf46bb70984885e0b24166) Thanks [@kilbot](https://github.com/kilbot)! - A hung save — one whose order is built and whose save neither resolves nor throws — now re-asks `isStored` by itself every 5 s while it stays unconfirmed, so `useSale` sets `canContinue` and `Tender` can offer Continue with no user action. This covers an app whose tender has no New sale control while saving (medusapos), which never triggered the existing refused-`newSale()` check. The poll clears when the save settles, on confirmation, on `newSale()`/`continueSale()` and on unmount; at most one runs at a time. `SALE_SAVING` is now exported from `@tallyui/pos`.

- [#142](https://github.com/TallyUI/tallyui/pull/142) [`60a2218`](https://github.com/TallyUI/tallyui/commit/60a2218b26953397eeb46abb4c38a3a37c9ae1b2) Thanks [@kilbot](https://github.com/kilbot)! - Lifted medusapos's neutral outbox core so every platform POS records and sends sales the same way (ADR-052, TV7). `@tallyui/pos` gains `getDeviceId(storage, key)`, which keeps a UUIDv7 device id in web storage under the given key and falls back to one id per process; `needsAttention(orders)`, which picks rejected and applied-with-warnings orders, newest first; and `useOrderOutbox({ storeKey, open, transport, deviceId, onBusy?, onOpenError? })`, which opens the order store for `storeKey`, runs its outbox and returns `{ orders, state, recent, record, flush, requeue }`. `@tallyui/components` gains `OrdersList`, the "Needs attention" and "Recent" orders with a Retry button, taking `orders`, `onRetry`, an optional `formatDate` (default `Intl.DateTimeFormat`) and an optional `footer`. `needsAttention` joins the pure-function allow-list components may import from `@tallyui/pos` (ADR-064).

- [#138](https://github.com/TallyUI/tallyui/pull/138) [`f09dbbc`](https://github.com/TallyUI/tallyui/commit/f09dbbcbb111d93b30b3cf7bc49b558b521845cf) Thanks [@kilbot](https://github.com/kilbot)! - `@tallyui/pos` gains `useSale`, `addEntryToCart`/`CartError` and `catalogueEntries`/`findEntryByCode`/`variantPriceLabel` (ADR-052, TV5), lifted from medusapos/app `a1b981d`'s `use-sale`, `lib/cart` and `lib/catalogue` with the same behaviour. `useSale` takes an optional `session`, and stamps a completed sale with `stampSession` before `onSaleCompleted`; without it, behaviour is unchanged.

- [#151](https://github.com/TallyUI/tallyui/pull/151) [`c664d4b`](https://github.com/TallyUI/tallyui/commit/c664d4b9145dc3b84f46e1026d0235a1e36aea39) Thanks [@kilbot](https://github.com/kilbot)! - New export `watchFresh(collection, query)`: a live list on `readFresh` instead of a cached
  `find().$`, so a write during a query's storage read (RxDB 16.21.1 bug 4) still shows up once its
  change event arrives. `useRegisterSession` and `useOrderOutbox`'s recent list now use it.

- [#11](https://github.com/TallyUI/tallyui/pull/11) [`2a05ecb`](https://github.com/TallyUI/tallyui/commit/2a05ecbe89ce4b1ba1d8537546fdc181e5f2d55a) Thanks [@kilbot](https://github.com/kilbot)! - Build the product components on the neutral traits. `ProductPrice` resolves the price list and formats it with Intl in the price's own currency (new `currency` and `locale` props; `currencySymbol` is now only the fallback for an unknown currency). `ProductStockBadge` reads `getStock`. `ProductImage` gains `showPlaceholder`, an initial tile for products without images. Core adds `formatMoney`, a `traitContext` prop on `ConnectorProvider` for store-level facts like the store currency, and `useTraitContext`. `@tallyui/pos` adds `searchProducts`, name/SKU/barcode search through traits that works the same on every backend.

- [#120](https://github.com/TallyUI/tallyui/pull/120) [`e0062ce`](https://github.com/TallyUI/tallyui/commit/e0062cecd0510d3330218b555f556e19bc90e764) Thanks [@kilbot](https://github.com/kilbot)! - A per-store `order.create` capability check replaces the global discount guard (ADR-062). `@tallyui/core` gains `ServerCapabilities`, `SignInResult.capabilities`, `SyncContext.capabilities`, `TallyConnector.capabilities?()` and `resolveCapabilities(fresh, stored)`. `@tallyui/connector-medusa` reads the store's supported `order.create` versions from `GET /tally/v1/info`: a 404 or a malformed response means an old plugin (version 1), a network failure or a 5xx is unknown and keeps the last known value, and a 401 throws. `medusaSignIn` returns the read capabilities, and both Medusa connectors expose `capabilities(context)` for a restored session. `finalizeOrder` in `@tallyui/pos` now rejects a discount only when the store's capability is below 2, so a store whose plugin has caught up finalizes a discounted order as `order.create` version 2.

- [#17](https://github.com/TallyUI/tallyui/pull/17) [`47b9b4e`](https://github.com/TallyUI/tallyui/commit/47b9b4ed8da17be7f3494e82abcf00c590728769) Thanks [@kilbot](https://github.com/kilbot)! - Adds an exact, integer-only tax API: `ratePpmFromPercent`, `taxMicros`, `roundMicrosToMinor` and `computeOrderTax`. Line tax is kept exactly in micro-minor-units (as a `bigint`) and rounded once, half away from zero, at the order total. This matches Medusa, which keeps line tax unrounded and rounds only at payment. The existing float tax functions are unchanged for now.

- [#21](https://github.com/TallyUI/tallyui/pull/21) [`64cb5e0`](https://github.com/TallyUI/tallyui/commit/64cb5e0f7a8ff263dffa4a685d326040826415c9) Thanks [@kilbot](https://github.com/kilbot)! - Adds the `PosOrder` document, the neutral record of a completed sale. `finalizeOrder` turns a fully paid builder `Order` into a pending `PosOrder`: UUIDv7 ids, cash change allocated so that payments reconcile to the total exactly, and a refusal of discounted orders until the command contract supports discounts. `toOrderCreateEnvelope` maps it to the TallyUI Sync Protocol `order.create` command, `posOrderSchema` stores it in a `pos_orders` RxDB collection, and `uuidv7` generates RFC 9562 ids.

- [#20](https://github.com/TallyUI/tallyui/pull/20) [`98ea990`](https://github.com/TallyUI/tallyui/commit/98ea99035693bd9a7b502ec79e64610c6ea7b765) Thanks [@kilbot](https://github.com/kilbot)! - **Breaking (pre-1.0):** the order model now uses integer minor units throughout. `Order`, `LineItem`, `Payment`, discounts and `ReceiptData` money fields carry a `Minor` suffix (`totalMinor`, `unitPriceMinor`, `amountMinor`, ...). Tax is exact and rounded once per order (the `tax/exact` API). Lines carry stacked `taxLines`. The receipt's per-rate tax lines always sum to the charged tax (largest remainder). `addProduct` prices from `getPrices` and `resolvePrice` rather than the deprecated `getPrice`. The new `addLine` adds a specific variant at a given price with optional tax rates. Parked orders resume through `addLine`, with no synthetic traits.

- [#22](https://github.com/TallyUI/tallyui/pull/22) [`55d52fa`](https://github.com/TallyUI/tallyui/commit/55d52fa73ce283a119d850a1d8858e066a7758ac) Thanks [@kilbot](https://github.com/kilbot)! - Adds the order outbox. `createOrderOutbox` sends pending `PosOrder` documents from the `pos_orders` collection through the TallyUI Sync Protocol, in batches of up to 10. It applies each result (`applied`, `duplicate` or `rejected`) with guarded patches and never drops a sale: transport failures and responses that make no progress retry forever, with jittered exponential backoff. `createHttpCommandTransport` posts to `/tally/v1/commands` with the protocol header, and classifies every non-200 or malformed reply as retryable.

- [#131](https://github.com/TallyUI/tallyui/pull/131) [`fbcaf59`](https://github.com/TallyUI/tallyui/commit/fbcaf59e067d7a66c81cdcbc900b6ef740063254) Thanks [@kilbot](https://github.com/kilbot)! - `addPosOrderCollection(db)` is now the way to open `pos_orders`. It resolves only once every version-0 order has migrated, and on DM4 it rejects after the migration has stopped, keeping every order. RxDB's own open path could report the collection ready before orders written after a rollback had moved, and after a DM4 it rejected at once while the migration carried on, so on SQLite a close could interrupt it on every open.

- [#144](https://github.com/TallyUI/tallyui/pull/144) [`e692c40`](https://github.com/TallyUI/tallyui/commit/e692c40ec78afbf2cd2ede633568206366dab1bc) Thanks [@kilbot](https://github.com/kilbot)! - `pos_orders` goes to schema version 2 (ADR-032, ADR-065). It adds three optional fields: `lateSessionId`, and ADR-065's `display` and `taxByRate`, which nothing writes yet. Apps must adopt this release's `addPosOrderCollection`, which migrates `pos_orders` to version 2 from version 0 or 1 without dropping an order.

  A sale whose session refuses the stamp in `useSale().complete()` (the session closed or went missing) is no longer stopped, because the money has been taken. It goes on to `onSaleCompleted` and the receipt with `lateSessionId` set and no `sessionId`, so no closure counts it, and a `late-sale` register fact is recorded. `needsAttention` now also selects any order with `lateSessionId`, and `OrdersList` explains it: "Taken after the register closed. It is not in that register's closure."

- [#39](https://github.com/TallyUI/tallyui/pull/39) [`f2f386c`](https://github.com/TallyUI/tallyui/commit/f2f386cd14344536c0cef054ce93642f7bd43fe0) Thanks [@kilbot](https://github.com/kilbot)! - The command outbox no longer retries every HTTP error forever. After 3 consecutive 401s it pauses and sets `authRequired` in its state so the app can ask the cashier to sign in, then resumes on the next `flush()`. A permanent refusal of a whole batch (400, 403, 413, 415, 422) changes no order: sending pauses with `refused: { status, reason }` in the state until the next `flush()`. `requeue(orderIds?)` moves rejected orders back to pending with a new commandId, except those rejected with `idempotency_mismatch`, which are left for reconciliation. `TransportOutcome` gains `unauthorized` and `refused` kinds.

- [#94](https://github.com/TallyUI/tallyui/pull/94) [`373e438`](https://github.com/TallyUI/tallyui/commit/373e438372d59d7a1664bb871fe0a4df21ef17be) Thanks [@kilbot](https://github.com/kilbot)! - `resolvePrice` keeps a price's `taxInclusive` flag on `current` and `was`. Each order-builder line keeps its price's own tax mode (`LineItem.taxInclusive`, plus `priceTaxModeConverted` when it differs from the store's `pricesIncludeTax`), so a customer pays exactly the shelf price and an inclusive price in an exclusive store is no longer taxed twice. Orders whose prices carry no flag, or one that agrees with the store, total exactly as before. The receipt shows a converted line in the order's mode, by its share of the order's once-rounded tax, so the lines still add up.

  In priced mode, the Medusa traits' deprecated `getPrice` and `getRegularPrice` return the resolved calculated price instead of the admin prices, and `isSellable` is false when no variant yields a price (for example a `calculated_price` with null amounts).

- [#130](https://github.com/TallyUI/tallyui/pull/130) [`516850f`](https://github.com/TallyUI/tallyui/commit/516850fc9674f6f8fdcee262a5fb3862b444e78a) Thanks [@kilbot](https://github.com/kilbot)! - `ReceiptData.totals` now comes from `order.display` (ADR-063), not the settlement fields: `subtotalMinor` is before discounts and `discountMinor` is every discount, both in the store's display mode, and a new `taxInclusive` flag says whether the tax is added or already included. `taxMinor` and `totalMinor` are unchanged in value. This is a behaviour change for anything that reads `ReceiptData.totals`: the receipt's invariant is now `Σ lineTotalMinor === totals.subtotalMinor − totals.discountMinor`, plus `+ totals.taxMinor === totals.totalMinor` when exclusive, or `=== totals.totalMinor` when inclusive. Receipt lines and each line's own discount row are unchanged, still in the line's own mode.

- [#125](https://github.com/TallyUI/tallyui/pull/125) [`0988fc3`](https://github.com/TallyUI/tallyui/commit/0988fc3c0ea9ffd6cff2f981110982db8004fe2d) Thanks [@kilbot](https://github.com/kilbot)! - Adds the register closure's pure report maths (ADR-032, registers job b1), ported from WCPOS `next` at `3b5331b5c`: settled figures after corrections (`deriveSettled`, `Correction`, `RecordedFigures`), a CSV export of the shown closures (`exportCsv`), the offline document label keys (`labelKeys`), and the closures list's scope clamp and row selector (`clampClosureScope`, `selectClosureRows`, `ClosureScope`). Money is a2's integer minor units throughout, and `clampClosureScope`'s history window is a `historyDays` parameter (default 92, WCPOS's `HISTORY_DAYS`) instead of a `@wcpos/sync-core` import.

- [#134](https://github.com/TallyUI/tallyui/pull/134) [`1d13699`](https://github.com/TallyUI/tallyui/commit/1d13699cb42f7b77a74af73971a0dad602b26896) Thanks [@kilbot](https://github.com/kilbot)! - Add the register's closure and X-report documents (`buildClosureDocument`, `buildXReportDocument`, `formatClosureDate`, `ClosureContext`) and register facts (`RegisterFact`, `recordRegisterFact`), ported from WCPOS `next` (ADR-032). The documents use WCPOS's own receipt-template envelope shape, so its shipped templates and renderer can be copied in later; a pinned key-tree snapshot against WCPOS's closure fixture guards that shape until then. Facts log through TallyUI's own logger (`@tallyui/pos`'s `logging` module) instead of `@wcpos/utils/logger`. `minorToDecimal` moves out of `exportCsv` into a shared `register` helper so both reuse it.

- [#121](https://github.com/TallyUI/tallyui/pull/121) [`9441c26`](https://github.com/TallyUI/tallyui/commit/9441c26d079974451796a92ce3c4852dc17576a5) Thanks [@kilbot](https://github.com/kilbot)! - Adds `@tallyui/pos`'s register maths (`packages/pos/src/register`), ported from WCPOS `next` at `3b5331b5c` (ADR-032, registers job a1): typed-movement validation against the server's paid-in/paid-out/no-sale grammar (`movementFieldError`, `normalizeAmount`, `isServerDecimal`), the register count's variance, threshold, denomination and amount maths (`countVariance`, `overThreshold`, `denominationTotal`, `varianceText`, `validAmount`, `parseMinor`, `denominations`), and `deriveExpected` for the float, captured session payments and non-voided paid-in/paid-out cash movements. Refund attribution is deferred until TallyUI has a refund model, so `deriveExpected` does not yet net refunds against the drawer. All money is TallyUI's integer-minor-units convention, with a required `exponent` parameter wherever a cashier's typed text becomes minor units (0 for JPY, 2 for GBP, 3 for KWD).

- [#126](https://github.com/TallyUI/tallyui/pull/126) [`45e0b12`](https://github.com/TallyUI/tallyui/commit/45e0b128ad2930d57bffc2bd8f432a334c760fab) Thanks [@kilbot](https://github.com/kilbot)! - `stampSession(order, sessionId, sessions)` is the only way to set a `PosOrder`'s `sessionId`: it verifies the session is still `open` or `counting` before stamping, so a caller that skips `requireOpenSession` can no longer leave a sale off every Z with an unchecked, closed session id. **`finalizeOrder` no longer takes a `sessionId` option;** stamp its result with `stampSession` instead.

  **`recordMovement` now takes the closures collection: `recordMovement(sessions, movements, closures, input)`.** After inserting a movement, it re-reads the session. If the session closed in the gap, the movement is removed and `RegisterSessionClosedError` is thrown only when the session's closure row is already frozen without it. If that closure row lists it, the movement is returned as counted. With no closure row yet, the movement is kept and the new, exported `RegisterMovementStrandedError` is thrown: it carries the movement's `id` and `session_id`, and its message can be shown to the cashier as it is. The caller must not record that movement again; registers job c's server resolves stranded movements. A failed `remove()` throws `RegisterMovementStrandedError` too, and a failed re-read returns the movement as recorded.

- [#123](https://github.com/TallyUI/tallyui/pull/123) [`a58fcca`](https://github.com/TallyUI/tallyui/commit/a58fccaecdbbeb84d44d9347b2cda9817450b1cb) Thanks [@kilbot](https://github.com/kilbot)! - Adds register sessions (ADR-032, registers job a2), ported from WCPOS `next` at `3b5331b5c`: three local-only collections (`registerSessionSchema` with `registerSessionCollection`, `cashMovementSchema`, `closureSchema`), the session write path (`openSession`, `startCounting`, `backToSelling`, `closeSession`, `recordMovement`, `voidMovement`, `requireOpenSession`, `writeClosure`), and the register document for the till's identity, store binding and counters (`ensureRegister`, `bindRegister`, `nextSaleCounter`, `mintClosureNumber`, `advancePerpetual`). A `PosOrder` carries an optional `sessionId`, set by `stampSession` and never sent. **`posOrderSchema` is now version 1** (the optional `sessionId`): create `pos_orders` with the new `posOrderCollection()`, which carries its identity migration; with `posOrderSchema` alone, RxDB refuses the collection.

  A closed session is final: nothing moves it out of `closed` (`RegisterSessionClosedError`), a repeat `closeSession` is a no-op, `recordMovement` and `voidMovement` take the sessions collection first and refuse a missing or closed session, and `writeClosure` refuses a session that is not closed.

- [#105](https://github.com/TallyUI/tallyui/pull/105) [`6281345`](https://github.com/TallyUI/tallyui/commit/6281345c5393ede25781f98625c19a8ee70b2159) Thanks [@kilbot](https://github.com/kilbot)! - Orders with a line in its own tax mode now finalize; the server charges each line in its own mode (ADR-038 amendment 2).

- [#74](https://github.com/TallyUI/tallyui/pull/74) [`0121559`](https://github.com/TallyUI/tallyui/commit/01215594f7fd15414c91b1d9333b0b9c6ba53309) Thanks [@kilbot](https://github.com/kilbot)! - Removes the unreleased multi-tab database machinery in favour of one live tab per store (ADR-061): `CreateDatabaseOptions.multiInstance` (`createTallyDatabase` always passes `multiInstance: false`), the `tally-outbox-flush` and `tally-outbox-state` local documents, and follower forwarding between tabs are all gone. The outbox's public API (`flush`, `requeue`, `start`, `stop`, `state$`) and its single-instance behaviour are unchanged. Apps enforce one live tab with `startLiveTab`.

  `@tallyui/storage-sqlite`'s worker now swallows the `ready` promise's rejection so a pool install failure before any `createStorageInstance` call doesn't surface as an unhandled rejection, and its `files` list no longer publishes test files, matching `@tallyui/database` and `@tallyui/pos`.

- [#55](https://github.com/TallyUI/tallyui/pull/55) [`350967d`](https://github.com/TallyUI/tallyui/commit/350967db9352b3e581522d63a62c5a7643fe7ac5) Thanks [@kilbot](https://github.com/kilbot)! - Stock reads use the reconciled overlay (ADR-060) and show how fresh it is. `@tallyui/core` now holds `withStockOverlay` and `getProductStock` (`@tallyui/pos` re-exports them), adds `STOCK_LEVELS_LAST_PASS`, `stockOverlay` and `stockOverlayAsOf` props on `ConnectorProvider`, and a `useProductStock(doc)` hook that returns overlay stock plus `asOf`, or `getStock(doc)` when no overlay is given. `@tallyui/database`: `startStockReconcile` also returns `state$` (`running`, `truncated`, `lastError`, `lastCompletedAt`), `reconcileStock()` resolves with `completedAt`, and each successful pass stores `{ completedAt }` in the `last-pass` local document of `stock_levels`, which `createTallyDatabase` now creates with local documents (apps that create the collection themselves use the new `stockLevelsCollection` config; without local documents a pass rejects with a clear error); a restarted runner seeds `lastCompletedAt` from it. `@tallyui/pos` adds `stockOverlayAsOf$`. `ProductStockBadge` reads stock through `useProductStock` and appends " · as of <time>" when an overlay is given (`showAsOf={false}` hides it).

- [#53](https://github.com/TallyUI/tallyui/pull/53) [`e3b8686`](https://github.com/TallyUI/tallyui/commit/e3b86868f5db11fbdba5302b40a6bbd9ce0f91f6) Thanks [@kilbot](https://github.com/kilbot)! - Add a stock reconcile pass (ADR-060). `@tallyui/core` adds the `StockReconcileAdapter` contract (`fetchPages` and a pure `overlay`) and an optional `reconcile.stock` on `TallyConnector`. `@tallyui/database` adds the local-only `stock_levels` collection (`STOCK_LEVELS_COLLECTION`, `stockLevelsSchema`), which `createTallyDatabase` creates for connectors with `reconcile.stock`, and `startStockReconcile`, which re-reads stock every 5 minutes (and on demand through `reconcileStock()`) into that collection: it writes only changed rows, removes keys the backend no longer returns, writes nothing after a failed, truncated or stopped read, and never writes the replicated products. `@tallyui/pos` adds `stockOverlay$`, `withStockOverlay` and `getProductStock`, which read stock from the overlay where it has an entry and from the replicated product otherwise. The Vendure connector reconciles variant `stockLevels`, and the Medusa connector reconciles inventory item location levels, so stock changes that bump no product timestamp reach the POS.

- [#106](https://github.com/TallyUI/tallyui/pull/106) [`e7d3033`](https://github.com/TallyUI/tallyui/commit/e7d303348a24f9d7c042445f65b7f072dcd07f9d) Thanks [@kilbot](https://github.com/kilbot)! - `@tallyui/pos` adds the neutral store-settings bootstrap every platform POS shares. `resolveStoreSettings` reads the app's stored choice, calls `connector.storeSettings`, returns `choose` with the choices on `choice_required` (the tried choice as `initial`), and saves a new pick only once it resolves. `useStoreSettings` wraps it as a hook that re-resolves on a store switch and discards stale results, with `choose(choice)` and `retry()`. `withPricingContext` and `taxProviderProps` map the settings into the replication's `SyncContext` and `<TaxProvider>`. The app keeps persistence through `loadChoice` and `saveChoice`.

- [#118](https://github.com/TallyUI/tallyui/pull/118) [`5bcabfb`](https://github.com/TallyUI/tallyui/commit/5bcabfbf55a823762a7ff58067437df412564bd8) Thanks [@kilbot](https://github.com/kilbot)! - Add the tender reducer, ported from WCPOS `next` at test parity: an integer-minor-unit keypad, cash change, quick tender amounts, and even/fixed/percentage/item split plans. `tenderReducer`, `initTenderState`, `initialTenderState`, `appliedMinor`, `changeMinor`, `quickTenderedAmounts`, `evenSplitShareMinor`, `activePlan`, `planLegs` and `MAX_TENDER_MINOR` are exported from `@tallyui/pos`, along with their state and action types. WCPOS's WooCommerce-only legacy tab (`TenderTab`, the `tab` field, `set-tab`) is dropped as platform-specific; `PaymentTransport` is redefined locally as the same hardware transport union. No screens: those come with the TV6 components lift and the app.

- [#104](https://github.com/TallyUI/tallyui/pull/104) [`bc46d99`](https://github.com/TallyUI/tallyui/commit/bc46d9903af3641836ae32c906542789e510496d) Thanks [@kilbot](https://github.com/kilbot)! - `ProductGrid` hides products this channel doesn't sell (`traits.isSellable`
  false, for example a Medusa product outside the sales channel) unless
  `showUnsellable` is set, and `ProductCard` shows such a product in a muted
  "Not sold here" state instead of its price. `OrderBuilder.addProduct` now
  refuses an unsellable product before looking up its price, instead of
  throwing the unrelated "No price in …" error.

- [#143](https://github.com/TallyUI/tallyui/pull/143) [`fb6c2e3`](https://github.com/TallyUI/tallyui/commit/fb6c2e357448e24fad51020dccfca1b086ef47be) Thanks [@kilbot](https://github.com/kilbot)! - Add `useRegisterSession`, the till's register session as React state with its actions (open, count, back to selling, close, cash movements, voids). The app supplies every input. Expected cash and the sales count are derived locally from `pos_orders`, and nothing is sent to a server. `requireOpen()` gates tender. `RegisterTenderInProgressError` stops counting or closing during a sale at tender, `RegisterSessionAlreadyOpenError` stops a second open, and `RegisterCloseIncompleteError` stops an open until an interrupted close is finished. A resumed close uses the count saved on the session.

### Patch Changes

- [#155](https://github.com/TallyUI/tallyui/pull/155) [`96bf8f7`](https://github.com/TallyUI/tallyui/commit/96bf8f79a47cd29b8b115ec46d070ce889750caa) Thanks [@kilbot](https://github.com/kilbot)! - `addPosOrderCollection(db)`: when a close stops waiting (after `POS_ORDER_MIGRATION_CLOSE_WAIT_MS`) while the migration still runs, the migration no longer writes into the stores the close closes. On SQLite it used to fail with a raw `SQLite.bulkWrite() already closed` and an unhandled rejection, and left the SQLite handle unable to write until restart. The open now rejects with `PosOrderOpenClosedError` (`code: 'POS_ORDER_OPEN_CLOSED'`), and the next open on the same database migrates every order.

  The status writes such an open drops are logged at warn through the new exported `posOrdersLogger` (scope `pos-orders`), and a close that gives up once the migration is done, while the open reads its status, also rejects with `PosOrderOpenClosedError`.

- [#174](https://github.com/TallyUI/tallyui/pull/174) [`160252c`](https://github.com/TallyUI/tallyui/commit/160252c0b2415b60ac73fcb06ac5920db0df098e) Thanks [@kilbot](https://github.com/kilbot)! - `ClosureSheet` shows who approved the close (`Approved by {name}`, falling back to the approver id without a name) under the figures, blind or not — it's provenance, not a counted figure. `RegisterColumn` offers "Finish closing" when `useRegisterSession`'s session is closed but its closure row was never written (an interrupted close), resuming the close (the store keeps the count persisted on the session) instead of falling through to the cart, where `openSession` would otherwise refuse with `RegisterCloseIncompleteError`. `buildClosureDocument`'s return type now carries `closure.unsynced_count: number` and each movement's `id`/`reason` as `string`, without a cast; no runtime output changed.

- [#147](https://github.com/TallyUI/tallyui/pull/147) [`cbda7e0`](https://github.com/TallyUI/tallyui/commit/cbda7e00348b0d353fc53c13f1696455ad8d94eb) Thanks [@kilbot](https://github.com/kilbot)! - `useSale()` follow-ups to #145's idempotent `complete()`: the sale now locks from `complete()`'s entry (`saving` true, every change refused with SALE_SAVING), not only once the order is built and stamped — so Back, an edit or `cancelTender()` during the session stamp is refused, and a `finalizeOrder` refusal before any order is built still unlocks the sale with the refusal's error, as before. `newSale()` now also clears the in-flight save's tracking and stamps a new generation: a hung save's late outcome can no longer make the next sale's `complete()` quietly share its promise, and an attempt still building or stamping when `newSale()` lands can no longer install its order as the new sale's pending completion — that order still reaches `onSaleCompleted` once it's built, since the money is already taken; only a throw from that background call is new, logged at `error` rather than shown to the new sale. The order outbox's `run()` now checks the stored order's `commandId` before marking it sent or rejected (not only its `syncStatus`), and reads it with a primary-key lookup straight on the storage instance instead of a full index scan, so an order requeued under a new `commandId` while its old command was in flight can't take the old result.

- [#145](https://github.com/TallyUI/tallyui/pull/145) [`e103c71`](https://github.com/TallyUI/tallyui/commit/e103c71116a636c2cfd01903155b1e6da86a2d23) Thanks [@kilbot](https://github.com/kilbot)! - `useSale().complete()` is idempotent for one tender. It builds the order once per tender attempt and keeps it as the pending completion. A retry after `onSaleCompleted` throws hands over the same order (the same `id`, `commandId` and `createdAt`, with no second session stamp or late-sale fact), so a save that failed after storing the order no longer queues a duplicate sale. A second `complete()` while one is in flight (a double tap) returns the first call's promise instead of building a second order, and `complete()` on the receipt does nothing. While a completion is pending, the new `saving` flag is true and the sale is locked: `add`, `setQuantity`, `remove`, `applyDiscount`, `removeDiscount`, `setTender`, `startTender` and `cancelTender` change nothing and set the error "This sale is being saved. Retry to finish it." `newSale()` abandons it, and leaves any order already stored in `pos_orders` untouched. `useOrderOutbox().record` treats an order already stored under the same `commandId` as stored, and still flushes; the same `id` under another `commandId` still rejects.

- [#129](https://github.com/TallyUI/tallyui/pull/129) [`350dd72`](https://github.com/TallyUI/tallyui/commit/350dd72708cc652bf6200010995379ae5816e93f) Thanks [@kilbot](https://github.com/kilbot)! - Stacked line discounts now record what each one actually removed, capped at what the earlier discounts on the same line left, instead of the discount's raw computed amount. A line's `discountMinor` is unchanged; only the per-discount `amountMinor` breakdown the receipt will print is corrected (#63).

- [#152](https://github.com/TallyUI/tallyui/pull/152) [`7e489e0`](https://github.com/TallyUI/tallyui/commit/7e489e0488b75cd6e926bda5adf99230f770b8e7) Thanks [@kilbot](https://github.com/kilbot)! - `addPosOrderCollection(db)`: a close now waits for the whole open (up to `POS_ORDER_MIGRATION_CLOSE_WAIT_MS`), not only its migration. A close that landed while the open added the collection or reset the migration checkpoint used to close storage under it; on SQLite the open then failed with rxdb-premium's raw `ReferenceError: context is not defined`. An open called on a database whose close has begun, or one the close stopped waiting for, now stops before any further write and rejects with the new exported `PosOrderOpenClosedError` (`code: 'POS_ORDER_OPEN_CLOSED'`): reopen and call it again.

- [#133](https://github.com/TallyUI/tallyui/pull/133) [`f67535d`](https://github.com/TallyUI/tallyui/commit/f67535d358e337456505a4655a0d8977fab034fc) Thanks [@kilbot](https://github.com/kilbot)! - `addPosOrderCollection(db)` follow-ups from the #131 review: a close no longer waits forever on a
  stuck migration (it gives up after `POS_ORDER_MIGRATION_CLOSE_WAIT_MS`, 10s, leaving the worst
  case an `ERROR` status the next open safely resets and retries); it refuses a `multiInstance`
  database up front, before any reset, since the reset can race a second tab's migration
  (TallyUI is single-instance, ADR-061); and repeated DM4 retries on the same database no longer
  add another `db.onClose` handler each time, only ever one.

- [#135](https://github.com/TallyUI/tallyui/pull/135) [`d921415`](https://github.com/TallyUI/tallyui/commit/d921415ed99a9ed20fa26cd5b79d6116240a2539) Thanks [@kilbot](https://github.com/kilbot)! - `addPosOrderCollection` no longer lets a failed migration run's replication outlive the run (RxDB's `cancel()` never stops it), so rapid DM4 retries on the same database raise no unhandled `removed already` rejection. A version-0 order whose version-1 copy is stale (for example, sent by a rolled-back build after a failed run copied it as pending) now migrates with its newer version-0 state instead of losing to the stale copy or looping in RxDB's conflict handling.

- [#95](https://github.com/TallyUI/tallyui/pull/95) [`f1af98c`](https://github.com/TallyUI/tallyui/commit/f1af98ce0161ded267e873ead952e8d7deafe471) Thanks [@kilbot](https://github.com/kilbot)! - `OrderCreateLine` gains an optional `taxInclusive` (ADR-038 amendment 2). It is the line's own tax mode, sent only when that mode differs from the order's `pricesIncludeTax`. Single-mode orders produce byte-identical payloads. `finalize` still rejects converted lines until the Medusa plugin honours the field.

- [#158](https://github.com/TallyUI/tallyui/pull/158) [`a7fdde8`](https://github.com/TallyUI/tallyui/commit/a7fdde8cf2d0c042365a50103084b6eeb3609ff6) Thanks [@kilbot](https://github.com/kilbot)! - A sale stamped with a register session that then closed, and stored after that session's closure was frozen without it, no longer sits on no Z. The new `sweepOrphanStamps` turns each such order into a late sale: it removes `sessionId`, sets `lateSessionId` and logs one `late-sale` fact. It never changes the closure, an order the closure lists, an order whose session has no closure yet, a late order or another register's orders. `useRegisterSession` runs it on start, after each close's closure, and whenever a new closure appears. `voidMovement` takes an optional `closures` collection and re-reads the session after its writes. If the session closed meanwhile and no closure lists the reversal, it throws `RegisterMovementStrandedError`, and it always does so when `closures` isn't passed. The reversal is kept either way.

- [#146](https://github.com/TallyUI/tallyui/pull/146) [`5e5ba11`](https://github.com/TallyUI/tallyui/commit/5e5ba11b1c975b216d4c3ffc0eaceb7f26132ce1) Thanks [@kilbot](https://github.com/kilbot)! - The order outbox reads its pending batch, its pending count and the rejected orders to requeue straight from the storage, past RxDB's query cache. In RxDB 16.21.1 a sale inserted while a cached query's storage read was in flight never reached that query, so the outbox left it unsent until the app restarted. Before patching a sent order, the outbox now checks the order's stored state the same way, because a `findOne(id)` can go stale too. New exports `readFresh(collection, query)` and `countFresh(collection, selector)` do these reads.

- [#38](https://github.com/TallyUI/tallyui/pull/38) [`6444868`](https://github.com/TallyUI/tallyui/commit/644486864f66d829877898afade7e6726b1889fe) Thanks [@kilbot](https://github.com/kilbot)! - `uuidv7()` with no arguments is now monotonic: ids made in the same millisecond, or after the clock steps back, still sort strictly after the previous one (RFC 9562 monotonic random counter). Calls with an explicit timestamp or random source are unchanged.

- [#51](https://github.com/TallyUI/tallyui/pull/51) [`7502d61`](https://github.com/TallyUI/tallyui/commit/7502d61cc05441972a70dc6e493b50a993aaa00c) Thanks [@kilbot](https://github.com/kilbot)! - addProduct charges the chosen variant's price (and SKU) instead of the first variant's; an unknown variant id throws. requeue() re-checks each order's status inside the write, so it never re-pends an order that is no longer rejected.

- [#157](https://github.com/TallyUI/tallyui/pull/157) [`125c85a`](https://github.com/TallyUI/tallyui/commit/125c85a2c517df2e31f86f041afdc990360c9766) Thanks [@kilbot](https://github.com/kilbot)! - `readFresh`, `countFresh` and `watchFresh` move to a new, side-effect-free subpath, `@tallyui/core/rxdb`. Core now lists `rxdb` (`>=16`) and `rxjs` (`>=7`) as optional peer dependencies, needed only by that subpath; core's main entry stays free of both. `@tallyui/pos` re-exports the helpers unchanged. The id and fingerprint reconciles in `@tallyui/database` read the local products with `readFresh` instead of a cached `find()`, so a product the pull inserts or deletes while a pass reads them no longer leaves every later pass reading a stale list (RxDB 16.21.1 bug 4): an inserted product is now checked, and tombstoned or re-fetched, on the next pass, and a deleted one is no longer re-enqueued or counted towards the mass-delete brake.

- [#128](https://github.com/TallyUI/tallyui/pull/128) [`b32d1b4`](https://github.com/TallyUI/tallyui/commit/b32d1b476a1d9592d8441b097877c875a4ba1e7c) Thanks [@kilbot](https://github.com/kilbot)! - Resuming a parked order now keeps each line's own tax mode (`taxInclusive`) instead of falling back to the store's mode. Previously a parked mixed cart came back with every line priced in the store's mode, changing both the settlement figures (`subtotalMinor`, `discountMinor`, `taxMinor`, `totalMinor`) and the display figures from the ones the cashier parked.

- [#170](https://github.com/TallyUI/tallyui/pull/170) [`93ed2cc`](https://github.com/TallyUI/tallyui/commit/93ed2cc93704dbeb9d9842fade18c77a5e2ed820) Thanks [@kilbot](https://github.com/kilbot)! - `useSale` now stamps the session in force when the tender started (`startTender`), pinned for that tender, instead of reading its `session` option at `complete()` time. A session closed between `startTender` and `complete()` (so the app's `saleSession` went undefined) previously skipped the stamp entirely: the order got neither `sessionId` nor `lateSessionId` and no `late-sale` fact. It now becomes a late sale on the pinned session. A tender started with no session stays unstamped, even if a session appears before `complete()`. The pin is dropped by `cancelTender()` and `newSale()`.

- [#156](https://github.com/TallyUI/tallyui/pull/156) [`244bb46`](https://github.com/TallyUI/tallyui/commit/244bb46e51b4a85b0947049762bf8260893c4293) Thanks [@kilbot](https://github.com/kilbot)! - `stampSession`, `recordMovement` and `voidMovement` check that the session is live with a primary-key storage read instead of a cached `findOne`, and so does `recordMovement`'s re-read after its insert. A session closed by a write that skips that cached query, as a server sync would, is no longer taken as open until the app restarts.

- [#150](https://github.com/TallyUI/tallyui/pull/150) [`a9a4525`](https://github.com/TallyUI/tallyui/commit/a9a452501b29ddaf86f270bbdda6949e35356506) Thanks [@kilbot](https://github.com/kilbot)! - `useSale().newSale()` now refuses (with the saving error, changing nothing) while a `complete()` attempt is still building or stamping its order — not only once a pending completion exists. Previously that window let `newSale()` abandon the attempt and start a new sale at once, handing the built order to `onSaleCompleted` in the background once it finished; a failure there was money taken with only an error log. Now the cashier waits for the short stamp, then gets Retry or Continue as usual, and abandoning a save is possible only once its order is confirmed stored (`continueSale()`) or from the receipt. The generation-mismatch hand-over this replaces, and `handOverAbandoned`, are removed. Also fixes three gaps the #149 review found no test caught: `complete()` now clears a stale `canContinue` at every new attempt's entry (including a Retry after Continue was offered), and a confirmation from `isStored` that arrives after the completion is no longer pending, or after a newer attempt has started, no longer sets `canContinue`.

- [#160](https://github.com/TallyUI/tallyui/pull/160) [`787cada`](https://github.com/TallyUI/tallyui/commit/787cada220fa4f9d176a9052861a602dfaa61148) Thanks [@kilbot](https://github.com/kilbot)! - The orphan-stamp sweep (`sweepOrphanStamps`, ADR-032) is now bounded by a `swept_closure_ids` set on the register document: a closure it has already checked costs no `pos_orders` query, and the set needs no schema bump. It now takes `register` and `storeKey`, as `writeClosure` does. A closure joins the set only once it is older than the new `SWEEP_GRACE_MS`, so an insert racing a close still gets caught; `useRegisterSession` runs a `full` sweep (ignoring the set) once on start to repair anything a save that outlasts the grace missed. `closeSession` already awaited its own sweep before returning; that is now covered by a test. `voidMovement`'s closure lookup is now a primary-key storage read, for consistency with `readSession`.

- [#172](https://github.com/TallyUI/tallyui/pull/172) [`3e63452`](https://github.com/TallyUI/tallyui/commit/3e63452083b8c95212fe93555efe0d1f69e58f40) Thanks [@kilbot](https://github.com/kilbot)! - `useSale`'s `startTender` takes the confirmed session (`startTender(method, { session })`) and pins it instead of the rendered `session` option, which can lag a session opened just before the tender. `useRegisterSession` adds `requireSaleSession()`: `requireOpen()`, returning `{ id, sessions }` to pass to `startTender`. A tender that pinned no session, with a session rendered by `complete()`, now stamps that current session and logs a warning, instead of leaving the order unstamped.

- [#166](https://github.com/TallyUI/tallyui/pull/166) [`07e0198`](https://github.com/TallyUI/tallyui/commit/07e01985fec62060f984e9cfd58e78c6015141ce) Thanks [@kilbot](https://github.com/kilbot)! - `varianceText` puts the direction in the word only: "€100.00 short", "€5.00 over", "Exact", without a leading sign (a signed "−€100.00 short" read as a double negative).

- [#153](https://github.com/TallyUI/tallyui/pull/153) [`38df38a`](https://github.com/TallyUI/tallyui/commit/38df38a0ac1325aa1089ae398d32362561aeeed8) Thanks [@kilbot](https://github.com/kilbot)! - `watchFresh` re-reads once per bulk write instead of once per document: it listens to `collection.eventBulks$` rather than the per-document `collection.$`, so a `bulkInsert` of 100 documents costs one storage read, not 100. (RxDB Premium's SQLite storage splits a write into batches of 199 documents and emits one event per batch, so a larger write costs one read per batch.)

- Updated dependencies [[`53af670`](https://github.com/TallyUI/tallyui/commit/53af670cfbc598d5fed275a7ecc5927752716a4b), [`50317c8`](https://github.com/TallyUI/tallyui/commit/50317c8520ebc04f2f6cdd47b9b9c6a0ed3efdd6), [`3e09957`](https://github.com/TallyUI/tallyui/commit/3e099573c771f130ffb6a5a3736527e908899257), [`a219ae0`](https://github.com/TallyUI/tallyui/commit/a219ae03588234d6e1a685a9924b52e115dcb7d1), [`4df9be4`](https://github.com/TallyUI/tallyui/commit/4df9be400debddb67859482c17f9e68dadbf46d1), [`9649259`](https://github.com/TallyUI/tallyui/commit/96492599bdb93fa573f588ae84585dc027289da8), [`609ebd8`](https://github.com/TallyUI/tallyui/commit/609ebd82c27cabb9c6875f090736693e22331a09), [`f8b0dac`](https://github.com/TallyUI/tallyui/commit/f8b0dacda6140d9c1e1d8445fd6ebd01e7577005), [`a0b7981`](https://github.com/TallyUI/tallyui/commit/a0b7981ca645ea9f64ae17eccbdf13a9599f332e), [`540044c`](https://github.com/TallyUI/tallyui/commit/540044c6768f54bd1c33cc6ff0d4ccc2094244a8), [`945bb83`](https://github.com/TallyUI/tallyui/commit/945bb83ab34c64ec28a88980b59539b2fc679a17), [`f90e59d`](https://github.com/TallyUI/tallyui/commit/f90e59d6ecf29dd23e16028c5e7f0d5ed1841f99), [`2a05ecb`](https://github.com/TallyUI/tallyui/commit/2a05ecbe89ce4b1ba1d8537546fdc181e5f2d55a), [`e0062ce`](https://github.com/TallyUI/tallyui/commit/e0062cecd0510d3330218b555f556e19bc90e764), [`f1af98c`](https://github.com/TallyUI/tallyui/commit/f1af98ce0161ded267e873ead952e8d7deafe471), [`373e438`](https://github.com/TallyUI/tallyui/commit/373e438372d59d7a1664bb871fe0a4df21ef17be), [`b1b6e30`](https://github.com/TallyUI/tallyui/commit/b1b6e300b3c10fbe45559da7f48c9719f1965f9d), [`125c85a`](https://github.com/TallyUI/tallyui/commit/125c85a2c517df2e31f86f041afdc990360c9766), [`24b0563`](https://github.com/TallyUI/tallyui/commit/24b056353b5dbce1ecd21ac237a635195e66e588), [`bc0a224`](https://github.com/TallyUI/tallyui/commit/bc0a224dac666df2e62b0e1b38eaf0e15a7ad0f4), [`55ae68f`](https://github.com/TallyUI/tallyui/commit/55ae68fdc986aa655c09091eea93981904653ad9), [`402ec36`](https://github.com/TallyUI/tallyui/commit/402ec3608a1cbbdf75c3abd007105753cc54b2f9), [`350967d`](https://github.com/TallyUI/tallyui/commit/350967db9352b3e581522d63a62c5a7643fe7ac5), [`e3b8686`](https://github.com/TallyUI/tallyui/commit/e3b86868f5db11fbdba5302b40a6bbd9ce0f91f6), [`ac2a24a`](https://github.com/TallyUI/tallyui/commit/ac2a24a147d1a759e7c5e28e73d0be90caa5e29b), [`8df0569`](https://github.com/TallyUI/tallyui/commit/8df0569d849f6099ec260eeb06e5c230172e12b5)]:
  - @tallyui/core@2.0.0
