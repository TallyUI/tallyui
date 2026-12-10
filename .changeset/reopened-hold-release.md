---
'@tallyui/pos': minor
'@tallyui/components': minor
---

A reopened sale's held card payment can now be released when the card provider answers its cancel with `unknown_payment` (#1980). Before, the sale was stuck with the raw reason and no way out. `useSale` gains `releaseReopenedHold({ legId })`, which records the hold as cancelled on the refused original without calling the provider. It works only when this sale's own last `cancelReopenedHold` for the leg answered `unknown_payment` for the same payment intent; otherwise it refuses with the new `HOLD_RELEASE_UNCONFIRMED`. A release the till cannot save refuses with the new `HOLD_RELEASE_NOT_SAVED`, which says nothing was cancelled with the provider, and stays armed. Parking or resetting the sale disarms it. The tender ledger offers Release payment for such a leg behind the same confirm that names the intent. A `declined` cancel now reads as a sentence and offers no Release. An in-sale held leg answered `unknown_payment` shows its warning once instead of twice.
