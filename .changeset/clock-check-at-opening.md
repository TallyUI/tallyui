---
'@tallyui/core': minor
'@tallyui/pos': minor
'@tallyui/components': minor
'@tallyui/connector-medusa': minor
'@tallyui/connector-vendure': minor
'@tallyui/connector-woocommerce': minor
---

The till checks the device's clock when a register is opened, because a wrong clock puts the wrong time on every sale and report.

- A clock set before 2020, or more than 24 hours ahead of a Medusa or Vendure store, is refused: the cashier sets the date and time first. Those stores would refuse the opening and every sale.
- A clock 10 minutes or more away from the store's time is asked about, and so is one more than a day behind the last use of the register when the store can't be reached. The cashier can open the register anyway. Who did that, and which times were shown, is kept with the session. A record of the register that is dated in the future is asked about once, not at every opening.
- **For apps:** pass `readStoreClock` to `useRegisterSession`, from the connector's new `storeClock`. `OpenRegisterCard` shows the refusal and the question. An opening screen of your own must handle `RegisterClockRefusedError` and `RegisterClockQuestionError`, and answer the question with `acceptClock`.
- The Medusa and Vendure plugins must send `storeTime` in `GET /tally/v1/info`. With an older plugin the till only compares with the register's last use.
- The register sessions schema is now version 4. This is one-way: an app rolled back to an earlier version can't read the register sessions.
