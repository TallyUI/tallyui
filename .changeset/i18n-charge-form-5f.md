---
'@tallyui/components': minor
---

`ChargeForm` now reads its text through the catalogue (i18n slice 5f): its titles, the Fee, Shipping and Custom item toggles, the Amount unit group, No tax, the shipping-tax note, the Tax class group with No class, Cancel, and the two fee refusals. The strings WCPOS v2 has use v2's keys, so WCPOS translations carry over. The English text is unchanged.

A blank name is now sent to `onApply` translated into the cashier's language when the charge is applied: Fee, Shipping or Product in English, as before. A typed name, or the name of a charge being edited, is sent as it is, and a stored name is never translated again (ADR-102 point 8). Store tax class labels are not translated.
