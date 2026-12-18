---
'@tallyui/components': patch
---

RegisterPicker rows now match WCPOS v2: the register name is medium weight, the status line is body size in foreground ink, and a closed register's line gives the last closure's time as well as its date. The register bar's unbound pill reads "Choose register". A new `unreachable` state draws v2's gate card ("Can't reach this store's registers") with an optional "Try again" (`onRetry`) and "Register guide" link (`onOpenGuide`); `RegisterColumn` forwards them as `pickerUnreachable`, `onPickerRetry` and `onOpenRegisterGuide`. An empty register list now shows the same card with the cash-register glyph. `EmptyState` takes optional `children`, drawn as a centred row of extra controls.
