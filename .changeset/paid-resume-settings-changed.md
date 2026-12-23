---
'@tallyui/pos': patch
'@tallyui/components': patch
---

Resuming a parked sale that holds a coupon and a payment no longer throws when its figures do not add up under the store's settings of today, for example after the store switched between prices with and without tax. `resume` now answers with the new refusal `PARKED_SALE_SETTINGS_CHANGED`: the sale stays parked and unchanged, and the text says to change the setting back and resume it. `ParkedSales` shows the refusals of Park and Resume that have a catalogue text in the app's language; the others stay in English.
