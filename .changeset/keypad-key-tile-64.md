---
'@tallyui/components': minor
---

Keypad defaults to `fit="tile"`. Filled keys on a wide window use the scale's tile height (64 px at Regular, 56 px at Compact, 80 px at Spacious). On a phone they stay at 44 px. Cell and flush keys are unchanged.

The new `fit="shrink"` starts keys at 44 px and lets them grow into free height up to the tile height. TenderPane, OpenRegisterCard and MovementSheet use it. In MovementSheet's dialog there is no free height, so its keys stay at 44 px.

If you wrap the tender pane in a `ScrollView`, pass `contentContainerClassName="grow"` or `contentContainerStyle={{ flexGrow: 1 }}` to give it free height. Without it, the keys stay at 44 px.
