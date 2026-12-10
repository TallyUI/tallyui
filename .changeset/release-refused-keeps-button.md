---
'@tallyui/components': patch
---

A reopened card hold whose release the till refuses keeps its Release payment button. Two refusals do this: the till couldn't save the release, or the register is closing. Before, the button disappeared while the message said "Press Release payment again". An unconfirmed release still hides the button, because its message sends the cashier back to Cancel payment.
