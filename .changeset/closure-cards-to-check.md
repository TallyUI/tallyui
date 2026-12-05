---
'@tallyui/pos': minor
'@tallyui/components': minor
---

A closure keeps its card payments to check, the count and amount of card legs the store may not have captured, in `breakdowns.cards_to_check`; `closureFigures` reads it as `cardsToCheck`, the Z document carries it as `cards_to_check` with the new `cards_to_check` label, and the closure sheet shows it when not blind (#1741 ruling 2).
