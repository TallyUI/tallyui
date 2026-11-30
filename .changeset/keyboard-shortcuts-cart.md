---
'@tallyui/components': minor
---

CartFoot, Cart and OpenSaleTabs register the checkout, discount and cart chords inside a `ShortcutProvider`. Use `CartFootAction.shortcut` to bind an app-provided foot action such as Void.

`useShortcutBlock` silences every chord while a dialog, keypad popover or the tender pane is open, so Alt+P cannot check out behind a refund or payment form.
