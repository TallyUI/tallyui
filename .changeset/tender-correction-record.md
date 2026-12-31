---
"@tallyui/core": minor
"@tallyui/connector-woocommerce": minor
"@tallyui/pos": minor
"@tallyui/components": minor
---

The till can record a payment of a finished sale under another method, for example 12.00 rung up as cash that was paid by card. The store is asked first, and nothing moves on the till until it says yes; then the amount counts under the new method in expected cash and takings. The sales total, running total, tax and balance never move. There is no button for it yet.

It works for payments recorded by hand, on the register and in the open session that took them, on a sale without a refund, at a WooCommerce store whose WCPOS lists `tender_correction`.

The closing report names the session's changed payment methods under "Payment methods changed", and those the store had not confirmed under "Payment changes not confirmed". The second list still counts under the old method. The closing sheet shows both; a printed report shows them when its template prints `tender_corrections` and `tender_corrections_unconfirmed`. A change confirmed after the close is on no report.

New: the `tenderCorrection` connector call and store capability; `correctTender`, `checkTenderCorrection` and the `tenderCorrection` option of `useOrderOutbox`; `tenderCorrectionBlock`; `closureFigures().tenderCorrections` and `.tenderCorrectionsUnconfirmed`; the `paymentMethods` prop of `ClosureSheet`.
