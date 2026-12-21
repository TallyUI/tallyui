---
"@tallyui/components": minor
---

`RefundForm` and `RefundModal` ask for the last confirmation in an alert dialog over the form, as WCPOS v2 does (REFUND-CONFIRM-DIALOG). Before, only the footer changed, so quantities, amounts and the destination could still be edited behind the confirmation. Cancel or Escape returns to the form as it was; while the refund is being sent the dialog stays open. The dialog has `testID="refund-confirm-dialog"`; the ids of its text and buttons are unchanged. A host that renders `RefundForm` inline now needs a `PortalHost` from `@tallyui/primitives`, or the refund cannot be confirmed.
