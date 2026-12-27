---
'@tallyui/pos': patch
---

A closing report that waits for its sales keeps being checked each minute after a failed read of the till's own updates, also while the store asks for a sign-in; before, it could stop counting until the next flush. On a till that slept, was stopped or was switched off for 30 minutes or more, the short wait of an old report starts again, so the report does not leave the moment the till wakes, before its sales.
