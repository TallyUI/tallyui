---
'@tallyui/pos': minor
---

Standard receipt paper fixes: the Order row prints the store's order code (new optional `ReceiptConfig.orderNumber`, else the stored order's `serverRefs.displayId`) instead of the full local id (G1); a payment leg other than cash or external prints its method's title (new optional `ReceiptData.payments[].methodTitle`, from `ReceiptConfig.paymentMethods`), or, for an id-shaped method such as `tally-pos`, a humanised name ("Tally pos"), never a raw id; any other method name prints as given (G2); a tax total row prints above the rate rows whenever the charged (non-zero) rate rows alone do not show the tax total (new optional `ReceiptTemplateData.taxTotal`) (G3); and the system print transport adds `<!DOCTYPE html>` to a fragment so the receipt prints in standards mode, with tables at the template's 14px (G4).
