---
'@tallyui/components': minor
---

`BarcodeScanningSettings` takes an optional `inputSources` prop and then draws WCPOS v2's Scanner section: saved scanners with their status and a Remove action, and a Direct connection sheet with the USB and Bluetooth-serial connect buttons. The app passes its scanner profiles, its `useDeviceScanControls()` value and `onRemove`. Without the prop nothing changes.
