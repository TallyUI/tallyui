---
'@tallyui/components': patch
---

ReceiptSheet's Email Receipt opens WCPOS v2's email dialog over the sheet, with Cancel and Send in its footer, so the preview keeps its full height. Enter in the address field sends, in the dialog and in the inline ReceiptEmailForm. A send that resolves after the cashier reopened the dialog, or after the sheet closed and opened again, no longer closes the newer dialog or shows its line on the reopened sheet.
