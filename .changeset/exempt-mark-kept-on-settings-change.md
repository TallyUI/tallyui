---
"@tallyui/pos": patch
---

A sale marked tax exempt before its first product keeps the mark and its reason when the store's tax settings or currency change. Before, the empty sale was made again without them and nothing was said, so the products added next were taxed. Where the new settings do not allow the mark or the reason (prices now include tax, or the store takes no exempt sales or no reason any more), it is removed and the cashier sees the same message as for a resumed parked sale. The message stays when the settings change once more.
