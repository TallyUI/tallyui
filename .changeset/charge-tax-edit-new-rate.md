---
"@tallyui/pos": patch
---

A fee or shipping charge whose tax is edited on a sale held on its saved rates is charged the new tax.

A sale that holds a payment made in the store keeps the tax rates it was saved with. When the cashier moved a fee to another tax class there, or set a fee or shipping from No tax to taxable, the charge kept its old rate, so the total was too low or too high. Now the edited charge takes today's rate for the tax it was given, as a custom line already does, and the rest of the sale keeps its saved rates. An edit that leaves the tax alone (name, amount) changes no rate. **The total of such a sale can differ from before.**
