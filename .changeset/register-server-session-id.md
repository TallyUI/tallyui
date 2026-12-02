---
'@tallyui/pos': patch
---

A resumed register session now records the store session's id (`session.id` of the resume answer) in `server_session_id`, as ADR-078 decision 2 says, instead of the till's own id from `resumed.fromSessionId`. An open, counting or conflict session that already holds its own id there is corrected the next time its register's results are adopted; a closed, superseded or abandoned session keeps the old value (nothing in TallyUI reads the field yet).
