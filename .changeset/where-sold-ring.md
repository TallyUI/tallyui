---
'@tallyui/components': patch
'@tallyui/core': patch
---

SalesCards: the Where sold card draws its channels as WCPOS v2's donut ring, one arc per channel over the period's gross, with the gross in whole units and "N channels" in its centre and the legend beside or under the ring. The card head and legend amounts are unchanged. `@tallyui/core` adds `useFormatWholeMoney()`, which formats money with no decimal places in the nearest MoneyFormatProvider's locale and store format.
