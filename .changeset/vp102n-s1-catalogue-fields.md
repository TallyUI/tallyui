---
'@tallyui/core': minor
---

`ProductEditSnapshot` and `ProductEditChange` gain the optional catalogue fields `name`, `sku`, `status`, `categories` and `meta`, with `readOnly` reasons for a catalogue field a target cannot edit, and `decideProductEdit` applies their rules (ADR-095 d9): change-only validation first, set comparison for category ids, locked and internal-prefixed meta keys refused, and the status and category options checked against the fresh read just before the write. The existing price and stock fields are unchanged.
