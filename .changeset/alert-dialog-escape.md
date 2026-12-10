---
'@tallyui/primitives': minor
'@tallyui/components': patch
---

On web, Escape now closes an open `AlertDialog`, and so every `ConfirmDialog`, by calling `onOpenChange(false)` as Cancel does (an `onPress` on `AlertDialog.Cancel` does not run). An open AlertDialog joins the shared layer stack, so one Escape closes only the top layer. Escape on a Select inside an AlertDialog still closes only the Select, and the next Escape now closes the AlertDialog. Escape on a ConfirmDialog opened over a Dialog closes the ConfirmDialog; before this change it closed the Dialog underneath. `AlertDialog.Content` takes `onEscapeKeyDown`, as `Dialog.Content` does: call `event.preventDefault()` to keep it open. A press outside still never dismisses an AlertDialog. Native is unchanged.
