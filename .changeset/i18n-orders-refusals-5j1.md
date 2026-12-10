---
'@tallyui/components': minor
---

`OrderSyncNotices` now reads its refusal sentence (one per store error code, with the platform_error fallback), the reopen-again and card-unconfirmed sentences, the needs-admin lines and the "Hasn't reached the online store since …" line from the `components` catalogue, so a till in another language shows them in that language (ADR-102, #2014). With no `I18nProvider` the English is unchanged. `retryLabel` no longer defaults to `'Retry'`: leaving it out gives the catalogue's own sentence, which names Retry, and a string or `null` work as before. Passing the string `'Retry'` now goes through the `{label}` keys, but the English reads the same.
