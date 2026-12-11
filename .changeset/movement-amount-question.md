---
'@tallyui/components': patch
---

`MovementSheet` heads the amount with a question instead of "Amount (€)": "How much is leaving the drawer?" for a paid-out, WCPOS v2's wording, and its mirror "How much is going into the drawer?" for a paid-in. The field's currency adornment already shows the symbol. The question is also the field's accessible name, matching what `accessibilityLabelledBy` gave web screen readers. New catalogue keys: `register.amount_question_paid_in` and `register.amount_question_paid_out`.
