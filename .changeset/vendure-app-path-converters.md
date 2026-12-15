---
'@tallyui/connector-vendure': minor
---

Use `vendureRegisterApprovalToStore` before posting an approval and `vendureRegisterReadToIso`, `vendureClosureReadToIso`, and `vendureSalesReportToIso` when reading store figures. Convert each tender with `vendurePaymentMethodToIso` so an unpayable rounding increment affects only that method. Refund rejections now convert `expectedRoundingMinor` exactly or replace it with `expectedRoundingOffGrid: true` when it cannot be paid (closes #2426).
