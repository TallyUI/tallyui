---
'@tallyui/pos': minor
---

`useSale()` gains `warning`, as WCPOS v2's backorder notice: with the store's `preventOverselling` on, an add or quantity raise past stock on a product whose backorders are `notify` still goes through and sets `warning` to `{ kind: 'backorder', name, seq }`. `seq` grows on every warning, so a host shows each one once. Nothing renders it yet; place a warning toast in the host (a components toast follows).
