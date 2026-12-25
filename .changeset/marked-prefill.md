---
"@tallyui/pos": patch
---

A payment entered on a leftover copy of a finished sale is no longer taken for the order's own payment because it has the same method and amount.

- This is about a payment set with the "Card terminal" button, `startTender` or `setTender` on a copy of a sale that another order already finished. The till cleared the copy and said that the order holds the payment. If the customer had been charged for it, nothing at the till showed that they had paid twice.
- Now the copy stays open and the till says to give the payment back, unless the order's payment was made from this one. Voiding it and completing again clears the copy.
- This holds after an app restart too. Only a payment saved by 6.56.0 or older is still compared by method and amount.
