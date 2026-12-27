---
'@tallyui/components': patch
---

`OrderEditForm` no longer takes a new store value under a changed draft without showing it. If the order was read again after a failed save and someone else had changed the note or an address meanwhile, the next Save wrote over that change unseen. The row now shows the store's value, and Save stays off until the cashier presses "Use the store's" or "Keep mine". A picked status or customer is reset to the store's value, with a message. Changing the customer together with the addresses drops an address typed for the previous customer. The message for a changed address now names every part that differs, such as the phone number. No host change is needed.
