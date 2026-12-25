---
"@tallyui/pos": minor
---

One rule for what a sale counts as in an app's own reports: `saleFigures(order)`.

- It returns `counts` (the sale is in the number of sales, items, discounts and tax), `taken` (the payments that count as taken), `toCheckMinor` (card money the store has not confirmed) and `failedMinor` (card money it says was not captured).
- The Z report and the open drawer's sales count now ask the same function. No figure changes.
- An app's "Sales today" or report can call it instead of keeping a copy of the rule. A sale paid with cash and a failed card is not counted as a sale, and its cash is still taken.
