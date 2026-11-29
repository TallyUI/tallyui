---
'@tallyui/pos': minor
---

The customer display client renews its token when the connector's signalling has `renew` (ADR-096 item 7). It renews right after it collects a token, and 10 minutes after start when it holds a stored one. After that it renews at half the time left to the token's expiry, between 10 minutes and 24 hours. A renew with no answer is retried after 40 seconds, and only the latest answer is used. It saves the new token before using it, and keeps using it from memory while retrying a save that failed. A `token_refused` for a token the client no longer holds is ignored. A connector without `renew` behaves as before. A save that has not settled after 30 seconds counts as failed, and an uncoded renew error is retried like a lost answer.
