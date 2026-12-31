---
"@tallyui/pos": patch
---

A sale marked tax exempt before its first product keeps the mark and its reason when the store's tax settings or currency change. Before, the empty sale was made again without them and nothing was said, so the products added next were taxed. Where the new settings do not allow the mark or the reason (prices now include tax, the store takes no exempt sales or no reason any more, or it needs a reason this till cannot send), it is removed and the cashier sees the same message as for a resumed parked sale. The message about the mark goes when the sale is marked exempt again. The message about the reason goes when a reason is entered or cleared, or the mark is taken off.
