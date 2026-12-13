---
'@tallyui/pos': minor
'@tallyui/components': patch
---

A product the channel does not sell, or a variant with no price in the sale currency, is now refused at the cart with one notice, "Not for sale at this till" (`NOT_FOR_SALE`, a `CartError` from `addEntryToCart`). This holds whether the product was scanned, tapped or found by search. It replaces the "No EUR price for …" message. It also comes before the stock refusal, so an out-of-stock draft gets this notice too. Lines already in the cart are left as they are.

Catalogue's code lookup now hands a recognised code of an unsellable product to `onSelect`, so the cashier gets that notice instead of a "not found" miss. It goes there directly, without opening the options picker first. A sellable product sharing the code still wins, and `onCodeMiss` now fires only for a code that matches no product at all.
