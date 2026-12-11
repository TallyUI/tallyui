---
'@tallyui/components': patch
---

`ConfirmDialog` with no `cancelLabel` now shows the catalogue's `common.cancel` instead of a hard-coded English `Cancel`. Under a host's `I18nProvider`, the Cancel button of the tender ledger's void, release and partial-refund dialogs, the order detail delete dialog and the discard pay-back dialog now follows the cashier's language. English is unchanged, and an explicit `cancelLabel` still wins.
