---
'@tallyui/components': minor
---

The orders list's store-side actions now read their text through the catalogue. This covers:
- Cancel order on store, Pay the rest on store and Give back and cancel, in their busy and finish states;
- their could-not-reach and not-finished lines;
- the three confirm dialogs: titles, descriptions, each taken payment's line and the buttons.

English text is unchanged, except that a payment whose currency cannot be formatted no longer shows the word "undefined" in the pay-the-rest dialog. The sync notices and the sentences the dialogs share with them (giving money back, a closed session) still show English and move over in later slices.
