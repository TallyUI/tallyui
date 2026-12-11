---
'@tallyui/components': minor
---

The orders list now reads more of its sync notices from the `components` catalogue (ADR-102, #2014): the left-on-store lines, the late and counted-in-closure lines, the local warnings, and the note, tax-id, custom-field, SKU, virtual and downloadable "couldn't be sent" lines. The receipt's note-not-sent line shares `common.note_not_sent` with the orders list. A till in another language shows these lines in that language. Line names are joined in code and passed as `{names}`; each key is one whole sentence. The internal `NOTE_NOT_SENT`, `TAX_IDS_NOT_SENT`, `META_NOT_SENT`, `virtualNotSent` and `downloadableNotSent` helpers are gone. With no `I18nProvider`, the English is unchanged.
