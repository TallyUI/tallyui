---
"@tallyui/components": minor
---

`RegisterBar` and `describeRegisterBarPill` take an optional `registerList` (`'unreachable' | 'empty'`), as WCPOS v2's register bar: when the store's register list failed to load, the pill reads "Offline" (or "Offline · N sales to send"), and for a store with no registers an unbound till's pill reads "No register" (new pill value and catalogue key `register_bar.no_register`). Omitted, an unbound till still reads "Choose register".
