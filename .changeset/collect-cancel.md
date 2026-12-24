---
"@tallyui/pos": minor
"@tallyui/components": patch
---

Cancel now works from the moment a card payment is sent. Until now, a Cancel pressed while the till was still saving the sale or checking its stored orders was lost: the reader was asked anyway, and the customer could pay after the cashier had cancelled. The reader is now not asked, and the payment is voided, or marked failed when the till can't void it.

An order that finished the same sale and arrives during that check now also stops the reader when the check itself fails or takes too long.

`TenderPane` does this by itself. Apps that call `collectTerminalLeg` with their own Cancel button should pass the new optional `cancelRequested`, a function that answers `true` once Cancel was pressed, and keep calling the driver's `cancel` as well.
