---
'@tallyui/pos': patch
---

A resumed register session now records the store session's id (`session.id` of the resume answer) in `server_session_id`, as ADR-078 decision 2 says, instead of the till's own id from `resumed.fromSessionId`. A row that already holds its own id there is corrected the next time the open's answer is adopted.
