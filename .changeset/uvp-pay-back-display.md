---
'@tallyui/pos': minor
'@tallyui/components': minor
---

A reopened unknown_variant sale that paid money back says so: the tender pane shows "Return X in cash" / "Refund X to <method>" in place of change, the receipt and reprint list each leg's "Cash returned" or "Refund owed to <method>" (ReceiptData.paidBack; refundDueMinor is now only the amount still owed back to a payment method), Orders shows "Refund owed", and the closure sheet, session panel and side sheet show the register's "Refunds owed" figure. Information only: nothing prompts a payout. buildReceiptData takes the stored order as an optional third argument; terminalRefundOwedMinor is new. New optional fields name the method a refund is owed to: ReceiptConfig.paymentMethods, Receipt's paymentMethods prop and ReceiptData.paidBack[].methodTitle. Every other sale renders as before. useSale returns paymentMethods, the list its line removal and completion plan a pay-back with, and the tender pane plans from it.
