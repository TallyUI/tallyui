---
'@tallyui/components': patch
---

`SalesCardPanel` now reads its words from the components catalogue: titles, column heads, total labels, the "Unknown", "Cash", "Unpaid" and Yes/No cells, the loading lines, the print error, the counted status and the Close, Export CSV and Print report buttons. Most keys are new `card_panel.*` keys; the rest reuse `sales_cards.*` and `common.*` keys. Under a host's `I18nProvider`, the panel's table follows the cashier's language on screen, in the printout and in the exported CSV. Column keys, raw values (`yes`/`no`, numbers) and the CSV file name stay the same. `orders_checklist.left_out` and `orders_checklist.more` are now plural pairs. The English text is unchanged.
