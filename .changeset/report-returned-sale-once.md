---
'@tallyui/pos': patch
---

Sales reports count a Medusa sale with returned goods as it was sold, so the refund is taken off once. Before, a fully returned and refunded sale made the total after refunds negative.
