---
'@tallyui/components': patch
---

`RegisterBar` shows its status pill through the components catalogue, so an `I18nProvider` translates it. This covers Choose a register, Close not finished, Offline, the offline and awaiting-store counts (with plurals), Approval needed, Counting, Overdue and Register closed. `describeRegisterBarPill` and the `RegisterBarPill` type still return the English values, unchanged. English on screen is unchanged.
