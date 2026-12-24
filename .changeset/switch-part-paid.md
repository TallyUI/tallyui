---
"@tallyui/pos": minor
---

`switchSale` parks a partly paid sale with its payments, from the cart and from the tender stage, instead of refusing it. Opened again, the sale is in the cart, still paid, and Pay asks for the rest. It still refuses while a card reader collects, with a payment in motion or an unresolved partial charge, and in the tender stage with nothing taken or nothing left to pay. A copy that another order finished is parked when that order holds its payments. Apps should show the refusal `switchSale` resolves to.
