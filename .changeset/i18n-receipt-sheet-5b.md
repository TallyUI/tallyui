---
'@tallyui/components': minor
---

`ReceiptSheet` and `ReceiptEmailForm` now read their text through the catalogue (i18n slice 5b).
- **The sheet:** the title, the Template and Printer rows and their pickers (Auto, with or without the auto printer's name), Close, Email Receipt, Download PDF, Print receipt and Print again.
- **The email form:** the address field, the save-to-customer switch, the offline notice, Send and Send when online, and its own two errors.

`title`, `printerLabel` and `printLabel` now default to catalogue keys, and a value the caller passes still wins. Most of the strings use WCPOS v2's keys, so WCPOS translations carry over. The English text is unchanged. A refusal the app returns from `onSend` is still shown as given, and template and printer names are not translated.
