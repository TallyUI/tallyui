---
'@tallyui/pos': patch
---

A parked or stored sale with a payment taken while no register session was open now needs a manager's approval before it is discarded, as a sale with a payment from a session already does. `useParkedSales().discard` and `deleteParkedOrder` used to delete it with one press, and with it the only record of the money. An app without register sessions needs an approval step for such a sale too: `discardWithApproval` takes any id of its own, such as its register id, as `sessionId`. When the store's settings changed since the sale was parked, the refusal says that a manager can discard it.
