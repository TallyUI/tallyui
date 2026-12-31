---
"@tallyui/pos": minor
"@tallyui/components": minor
---

Resuming the leftover copy of a finished store order now says that it holds a payment the finished order lacks, and that a manager can discard it and give that payment back. Before, `resume()` answered with `PARKED_SALE_UNCHECKED`, which asks the cashier to try again. It still does while a payment is in progress. New exported sentence: `SALE_FINISHED_ELSEWHERE_STORE_ORDER`.
