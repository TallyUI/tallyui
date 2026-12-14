---
'@tallyui/core': minor
'@tallyui/pos': minor
'@tallyui/connector-woocommerce': minor
'@tallyui/components': patch
---

A closure sends the cashier's count note to the store when the store's register contract is 5 (`contracts.register` includes 5), as closure.submit version 5 with `countNote`. The till sends the note as it keeps it, minus NUL, other control characters and broken characters, with line breaks kept, trimmed and cut to 1000 characters; a blank note is left out. Below 5 the till sends the same bytes as 6.29.0. The WooCommerce connector posts the note as WCPOS v2's `breakdowns.variance_note` and advertises register contract 5 when register sessions are on, so the store's closure, Z report and CSV now show the note. The count screen's Note field takes at most 1000 characters. Core exports `countNoteOf` and `COUNT_NOTE_MAX_CODE_POINTS`.
