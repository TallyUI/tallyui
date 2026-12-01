---
'@tallyui/components': minor
---

`RegisterCount` takes WCPOS v2's close-sheet header, label and footer:

- **Header.** A back button labelled "Back to selling", the register icon, and the title "Close {registerName}". The title falls back to "Count the drawer" without `registerName`. An optional muted `description` sits under it.
- **Label.** The cash label reads "Cash counted, float included".
- **Footer.** An optional `onCancel` shows Cancel beside Close in a right-aligned row.
