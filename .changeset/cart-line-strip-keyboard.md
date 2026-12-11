---
'@tallyui/components': patch
---

CartLineStrip works from the keyboard as in WCPOS v2: on the web, Enter on a closed Total opens the strip with focus on Edit (Remove when there is no Edit), and Close, or Escape from one of the strip's buttons, puts focus back on the Total. A closed strip's buttons are no longer reachable with Tab (`tabIndex={-1}`, and `focusable={false}` for Android). Pointer, touch and drag behaviour is unchanged.
