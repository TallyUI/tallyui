---
"@tallyui/pos": patch
---

A sale that holds a payment keeps its stored copy when the app closes the database and opens it again under the till while the register session is missing. Before, the next change of the sale removed that copy, and the sale was not stored again until a session returned.
