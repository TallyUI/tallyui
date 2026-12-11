---
'@tallyui/components': minor
---

`OrderSyncNotices` now reads its settlement lines from the `components` catalogue, so a till in another language shows them in that language (ADR-102, #2014). These are the lines about the till's cancel, pay of the rest and give-back of an order the store kept (paid, removed, changed, not recorded, not finished, the legs to hand back or still paid there), plus the closed-session notice. Each key is one sentence, or a pair of sentences that always show together. A line made of several keys joins them with a space. With no `I18nProvider` the English is unchanged.
