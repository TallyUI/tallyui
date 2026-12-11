---
'@tallyui/components': minor
---

`RegisterPicker` can show each register's live state, as WCPOS v2's picker does. `RegisterPickerRegister` takes optional `status` (`'open' | 'counting' | 'closed'`), `actor`, `openedAt` and `lastClosure`. A row reads "Open since 9:02 AM · Amy Okafor", "Counting · Sam Lee" or "Closed · last closure #41, Dec 10", with a green, amber or grey dot. A register without `status` still reads "Not opened". Every row now ends in a chevron and is at least 56 px tall, and the picker's copy goes through the components catalogue.
