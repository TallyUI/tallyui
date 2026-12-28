---
'@tallyui/core': patch
---

An order with an item the customer handed back in the same sale can now be refunded, never for more than what is left on the order. The handed-back item itself has nothing to refund. Before, the refund form crashed on such an order.
