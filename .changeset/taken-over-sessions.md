---
'@tallyui/pos': minor
'@tallyui/components': minor
---

The orders list can say that the sales of a session another till took over are on no closing report. `takenOverSessions` gives one entry per such session with its count and total, `OrdersList` shows it under Needs attention with the new `takenOver` and `registerName` props, and `onTakenOverHandled` with `markTakenOverHandled` marks it as handled. An app that does not pass them shows nothing new.
