---
'@tallyui/components': minor
---

Cart and line-editing copy reads through the i18n catalogue (ADR-102 point 7, slice 3): CartBar, Cart, CartTotal, CartLineStrip, CartNoteInput, LinePopover and LineRecordEditor take their labels, buttons and accessibility labels from `components.json`, reusing WCPOS v2's keys where v2 has the string (`common.edit_2`, `common.remove_2`, `common.subtotal`, …). English is unchanged. `CartNoteInput`'s `label` prop no longer has a string default; with no label it renders the catalogue's `common.customer_note`.
