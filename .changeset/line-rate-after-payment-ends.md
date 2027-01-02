---
"@tallyui/pos": patch
---

A product on a parked sale takes today's tax rate once the sale's payment is voided.

A parked sale keeps its saved tax rates while a payment from it stands. When the last one was voided or declined, fees and shipping moved to today's rates, but outside WooCommerce a product kept its saved rate for good, so one sale was taxed at two rates. Now the product takes today's rate too. Its price stays as it was saved, and a tax rate your app gave for the line stays. **The total of such a sale can differ from before**, and the cashier is told the old and the new total. Where prices include tax, only the tax changes, and the cashier is not told.
