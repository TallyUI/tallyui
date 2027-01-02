---
'@tallyui/pos': patch
---

The CSV export of closing reports (`exportCsv`) leaves the count and the difference empty for a payment method nobody counted. It wrote a count of 0.00 and the whole expected amount as a shortage. Cash, and a zero that was entered, are written as before.
