---
'@tallyui/components': minor
---

`ShellNavItem` gains `badgeTone` (`'destructive'` by default, or `'warning'` for an amber status badge) and a dot form, `badge: true`, which draws a small dot with no text in that tone (`badge` now takes a boolean; `false` draws nothing). `badgeLabel` gives the badge's meaning in words: while the badge is shown it joins the item's accessible name and the rail's hint. `NavRail` and `NavDrawer` draw all of it. Count badges look as they did before.
