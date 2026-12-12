---
'@tallyui/components': patch
---

`Receipt`'s payment reference and `TerminalLegView`'s reader line read their wording from the catalogue (`receipt.amount_reference`, `pos_checkout.reader_method_line`), so a locale can change their order and separator.
