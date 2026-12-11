---
'@tallyui/components': patch
---

The generic "Something went wrong" line is now read from the components catalogue (`common.something_went_wrong`), so an `I18nProvider` translates it. That is the line the register, refund, parked-sales and closure screens show for an error with no message. The barcode tester's "Lower minimum length" suggestion is now a plural pair (`barcode_scanning.lower_min_chars_one` and `_other`, with `{count}`), so a one-character code reads "1 character". A custom catalogue that supplied `barcode_scanning.lower_min_chars` needs the two plural keys instead.
