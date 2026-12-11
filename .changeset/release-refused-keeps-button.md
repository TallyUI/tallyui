---
'@tallyui/components': patch
---

A reopened card hold keeps its Release payment button when the till refuses the release for a reason that a second press can get past:
- the till couldn't save the release;
- the register is closing;
- the sale is still saving.

Before, the button disappeared while the message said "Press Release payment again". Every other refusal still hides the button and leaves Cancel payment, because another press could not succeed: an unconfirmed release, a closed session, or a locked leg.
