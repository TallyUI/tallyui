---
'@tallyui/components': patch
---

`MovementSheet` heads the amount with WCPOS v2's question instead of "Amount (€)": "How much is going into the drawer?" for a paid-in and "How much is leaving the drawer?" for a paid-out. The field's currency adornment already shows the symbol. The question is also the field's accessible name, matching what `accessibilityLabelledBy` gave web screen readers. New catalogue keys: `register.amount_question_paid_in` and `register.amount_question_paid_out`.
