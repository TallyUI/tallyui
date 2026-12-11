---
"@tallyui/components": patch
---

`SalesCards` reads its words from the catalogue as `sales_cards.*` keys:
- the nine card names, which are also each card's open-button name;
- the empty lines and the Orders, Taxes and Refunds stat labels;
- the cost-missing line;
- the "N order(s)" and "N sold" notes, as plural pairs;
- the tax "on …" note and the "Other" legend row;
- the Unpaid, Unknown, Uncategorised, In store, Online and Tax fallbacks.

`SalesCardPanel` passes its translator to the shared row labels, so the panel's rows show the same translated fallbacks; the panel's own headings are a later change. The English is unchanged.
