---
'@tallyui/components': minor
---

TenderPane: once nothing is due and before the sale completes, a large headline shows under the caption. It reads the change (testID `tender-change`, now `text-4xl` and placed above `tender-paid`), or Paid in full (new testID `tender-paid-in-full`) when there is no change. No "Change 0.00" is shown. Paid in full is left out while a pay-back or Refund due line shows. While a balance remains, the change line keeps its old size and place (#1955).
