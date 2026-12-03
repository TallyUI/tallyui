---
'@tallyui/components': patch
'@tallyui/pos': patch
---

TenderPane: a card-reader driver that reports an unavailability reason this version does not know now shows "Update the app to use …" on its disabled tile, as v2 does, instead of a blank line. `PaymentDriver.availability()` is documented as called on every render of the tender pane: keep it cheap and never throw.
