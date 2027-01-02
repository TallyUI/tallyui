# @tallyui/primitives

## 6.65.0

## 6.64.0

## 6.63.0

## 6.62.0

## 6.61.0

## 6.60.0

## 6.59.0

## 6.58.0

## 6.57.0

## 6.56.0

### Patch Changes

- c10edf5: A press on a `Select` row in the moment after the rows appear is no longer lost. Until now such a press could call the `onValueChange` of the render before the rows were there. In `CustomerPicker` and `CustomerSelect` that handler did not know the customer yet, so nothing was chosen and no error showed. The press now calls the latest `onValueChange`. The other primitives that take a value and a change handler, such as `Combobox`, `Dialog` and `Switch`, get the same fix.

## 6.55.0

## 6.54.0

### Minor Changes

- 392ae46: On a phone, menus and pick lists now slide up from the bottom of the screen, as wide as the screen, with everything behind them dimmed. They are easier to reach and to read, and a tap outside closes only the menu. Tablets and computers look the same as before. A menu inside a menu is laid out flat, under its own small heading.

  For app developers: wrap a native app's root in the new `SheetInsetProvider` so the last row stays above the phone's home indicator. The `Select` primitive's `Content` takes `presentation="sheet"`.

## 6.53.0

### Minor Changes

- 83cb902: Clearing a Combobox or Select, including a product or order filter, now leaves no row marked as selected. Select shows its placeholder again when cleared.

  If you pass `value={undefined}` without a `defaultValue` and do not store the pick, the control now stays empty, so leave out `value` to let it keep its own selection.

### Patch Changes

- e78a3ad: Dropdown menus now use the trigger's accessible name unless you provide a label or label reference on `DropdownMenu.Content`.
- 66c2fff: A sub menu in a dropdown or context menu takes its accessible name from the row that opens it.

## 6.52.0

## 6.51.0

### Patch Changes

- 4168407: Android: one hardware back press closes only the top open Dialog, AlertDialog, Popover, Select, Combobox, DropdownMenu or ContextMenu (and their sub menus), as WCPOS v2's overlays do. A layer whose `onEscapeKeyDown` calls `preventDefault()` refuses back as well, and with nothing open the press is left to the app. iOS is unchanged.

  A `Select.Content` with both `forceMount` and `disablePositioningStyle` (an inline list that never closes on screen, such as the customer picker's list) is no longer a dismiss layer, on web or Android: the first Escape or back press inside a dialog now closes the dialog instead of being swallowed by the list.

- 0e9f08b: Escape closes the top Dialog on web while a text field inside it has focus; before, the field swallowed the key.
- 3b44106: Web: Tab and Shift+Tab stay inside the top open Dialog or AlertDialog, wrapping at its edges, as WCPOS v2's Radix dialog does. A Select, menu, Combobox or Popover opened inside the dialog keeps its own keys while it is on top. Closing the dialog returns focus to the element that opened it, unless focus has already moved elsewhere. Native platforms are unchanged.
- 557ad9e: The phone `NavDrawer` is now a layer in the primitives layer stack, as WCPOS v2's drawer closes on back: Android's hardware back closes the open drawer and is consumed, and with the drawer closed it is left to the app. While a dialog or popover is open above the drawer, Escape and back close only that overlay, and Tab stays inside it instead of being pulled back to the drawer.

  `@tallyui/primitives` now exports `useEscapeDismiss` and `useFocusTrap`, the hooks its own Dialog and Popover use, so components outside the package can join the same layer stack.

- 0fe8ee9: On web, Escape typed in a field inside a Popover now closes the Popover (it listens in the capture phase, as Dialog does), and Tooltip and HoverCard close on Escape before a Dialog beneath them.
- 4028fa5: An open Tooltip, HoverCard, DropdownMenu, ContextMenu, Popover, Select or Combobox now re-measures its trigger when the window size changes (a web resize, a native rotation), so it stays against the trigger instead of where the trigger was when it opened. It listens only while open.

## 6.50.0

## 6.49.1

## 6.49.0

### Patch Changes

- d21d465: Select's open list is a listbox on web and each option reports aria-selected, as WAI-ARIA and v2's Radix Select do; the chosen option still takes focus when the list opens.

## 6.48.0

## 6.47.0

## 6.46.0

## 6.45.1

## 6.45.0

### Patch Changes

- eac41ff: Filter-pill pickers draw v2's 44 px rows with 12 px side padding, and a press anywhere on the picker's search field focuses its input. The combobox Input now runs its own open-on-focus handler before a caller's `onFocus` instead of being replaced by it.

## 6.44.0

## 6.43.0

## 6.42.0

## 6.41.0

## 6.40.0

## 6.39.0

## 6.38.0

## 6.37.0

## 6.36.0

## 6.35.0

## 6.34.1

## 6.34.0

## 6.33.0

## 6.32.0

## 6.31.0

## 6.30.0

## 6.29.0

## 6.28.0

## 6.27.0

## 6.26.0

## 6.25.0

### Patch Changes

- 0857513: `aria-modal` now sits on Dialog and AlertDialog Content instead of their Overlay. The scrim `DialogContent` draws is no longer a Tab stop on the web, and the scrims `DialogContent` and `AlertDialogContent` draw are hidden from screen readers. Clicking the scrim still closes a Dialog.
- d70cad4: Positioned overlays (Select, Combobox, Popover, DropdownMenu, ContextMenu, HoverCard and Tooltip) now open on the other side of their trigger when the asked-for side does not fit in the window and the other side does. Before, a Select or Combobox near the window bottom was clamped up over its own trigger. When neither side fits, the content keeps its side and is clamped as before. With `avoidCollisions={false}` nothing changes.

## 6.24.0

### Minor Changes

- 09523dc: On web, Escape now closes an open `AlertDialog`, and so every `ConfirmDialog`, by calling `onOpenChange(false)` as Cancel does (an `onPress` on `AlertDialog.Cancel` does not run). An open AlertDialog joins the shared layer stack, so one Escape closes only the top layer. Escape on a Select inside an AlertDialog still closes only the Select, and the next Escape now closes the AlertDialog. Escape on a ConfirmDialog opened over a Dialog closes the ConfirmDialog; before this change it closed the Dialog underneath. `AlertDialog.Content` takes `onEscapeKeyDown`, as `Dialog.Content` does: call `event.preventDefault()` to keep it open. A press outside still never dismisses an AlertDialog. Native is unchanged.

### Patch Changes

- 3e540ec: Two menu fixes (#2081).

  - **One Escape, one sub menu.** In `ContextMenu` and `DropdownMenu`, a sub menu that is already open when the menu opens (`Sub` with `defaultOpen` or controlled `open`) now closes first on Escape, as one opened through its trigger always did. Layers on the web dismiss stack are ordered by the React tree, so a parent pushed after its child goes under it.
  - **A touch long press keeps the ContextMenu open.** On the web, the click that ends the long press that opened a `ContextMenu` is swallowed, so it no longer closes the menu through its overlay or picks an item under the finger. A new press works as before.

- 4f8d6af: `SelectContent` and `ContextMenuContent` now close on a press outside the list, as `DropdownMenuContent` does and as anchored menus do in WCPOS v2.

  - **Overlay:** each one renders a transparent overlay under the list by default. The first press outside only closes the list; it does not reach the control underneath. A Select or ContextMenu inside a Dialog closes and leaves the Dialog open.
  - **New props:** pass `overlay={false}` to let presses through, and `overlayTestID` to name the overlay.
  - **Escape:** the `ContextMenu` primitive's `Content` and `SubContent` now close on Escape, one layer at a time. `Content` honours `onEscapeKeyDown`, so calling `preventDefault()` keeps it open.

## 6.23.1

### Patch Changes

- f190690: On web, Space now presses more focused controls (#2073, #2070):

  - **Primitives:** the Select trigger opens, and the DropdownMenu and ContextMenu sub-menu triggers open their sub menu.
  - **Components:** the PosLayout tabs, the ViewToggle segments, the CategoryNav chips, the CartFoot ⋮ menu items, the CustomerPicker Guest row, the OpenSaleTabs tabs and New order tab, the ChargeForm switches, the StoreSettingsChoiceScreen options, and the SalesHero and SalesFiltersBar options.

  A consumer's own `onKeyDown` on a primitive now runs before the built-in Space handler, and stops it by calling `preventDefault()`. Before this, the consumer's handler replaced the built-in one. A Space keypress that something else already default-prevented no longer presses.

- 66d0dc4: On web, Space now presses a focused Checkbox, Switch, RadioGroup item, Tabs trigger, Select item and Combobox item, and the Item, CheckboxItem and RadioItem of DropdownMenu and ContextMenu (#2073). react-native-web treats Space as a press only for a button. Before this change, Space did nothing on these controls and scrolled the page instead. Enter is unchanged.
- 3eb2d9e: On touch web, a scroll that starts outside an open Popover or Combobox no longer closes it (#2046). A touch outside now closes the layer on the click that follows, as WCPOS v2 (Radix DismissableLayer) does, so a swipe, which sends `pointercancel` and no click, leaves it open. Mouse and pen still close at pointerdown. For touch, `PopoverContent`'s `onPointerDownOutside` and `onInteractOutside` now fire at that click, not at the pointerdown. Their `preventDefault()` still keeps the popover open, but it no longer cancels the touch's own pointerdown.

## 6.23.0

## 6.22.0

## 6.21.0

### Patch Changes

- 539014e: Combobox: a pointerdown outside the open list closes it on web, as v2's popover does (the press still lands). DiscountForm's Coupon tab: Enter in the search applies the typed code.

## 6.20.0

## 6.19.0

## 6.18.0

## 6.17.0

## 6.16.1

## 6.16.0

## 6.15.0

## 6.14.0

## 6.13.0

## 6.12.0

## 6.11.0

## 6.10.0

### Minor Changes

- 1bee2e1: Tooltip hover now waits 700 ms by default, as WCPOS v2 does on web (Radix's default), and a re-hover within 300 ms of the same tooltip closing opens at once. Pass `delayDuration={0}` to open at once as before.

### Patch Changes

- 9abe2bb: The tooltip closes when the pointer goes down on its trigger, as WCPOS v2's tooltip does, not on the click that follows.

## 6.9.1

## 6.9.0

## 6.8.0

## 6.7.0

## 6.6.0

## 6.5.0

## 6.4.0

## 6.3.0

## 6.2.0

## 6.1.0

## 6.0.0

## 5.13.0

## 5.12.0

## 5.11.0

## 5.10.0

## 5.9.1

## 5.9.0

## 5.8.0

## 5.7.0

## 5.6.1

## 5.6.0

## 5.5.0

## 5.4.0

## 5.3.0

## 5.2.0

## 5.1.0

## 5.0.0

### Patch Changes

- 322fc9a: The packed types now load the `className` augmentation for react-native (`ViewProps`, `TextProps` and others), so an app that installs from npm no longer gets TS2322 on `<HStack className>`.
  An app that declares its own `className?: string` is unaffected. An app that declares `ViewProps.dataSet`, or one of the same props with a different type, must match ours.

## 4.2.0

## 4.1.0

### Patch Changes

- 26573b4: `PortalHost` keys each portal by name, so a closing dialog no longer remounts a dialog opened while it animates out.

## 4.0.1

## 4.0.0

### Minor Changes

- 6929703: On web, Escape now closes an open Select, DropdownMenu (an open sub menu first) and Combobox list through the same layer stack as Popover and Dialog, so one Escape closes only the topmost layer. Select and DropdownMenu `Content` now honour their `onEscapeKeyDown` prop, and Combobox `Content` gains it; call `event.preventDefault()` there to keep the list open. Native is unchanged.
- 3dea768: On web, an open `Popover.Content` closes on Escape and on a pointerdown outside its content and trigger, and calls `onEscapeKeyDown` and `onPointerDownOutside` first (`preventDefault()` keeps it open). Only the topmost open popover or dialog reacts. With a `Popover.Overlay` mounted, an outside press is still the Overlay's to handle.

### Patch Changes

- 0b3edbb: Combobox's list opens under its input (or trigger), at least its width, inside a centred Dialog too.
- 1455e76: A click on a Combobox input inside its trigger opens the list and leaves it open.
- e19664f: Keep force-mounted popovers at their last position while closed and stop their dismissal listeners.
  Fade the cart line keypad in and out over 200 ms, stopping keyboard input as soon as it closes.
- 2b00532: Floating content: each popover, select or menu gets its own position style, so opening one no longer moves another.
- ce450d7: Select, DropdownMenu, HoverCard, Tooltip and ContextMenu inside a centred Dialog open against their trigger on web.
- 290cf51: On web, a Popover opened from inside a centred Dialog is placed against its trigger.
- f1748d1: On web, floating content (Popover, Select, DropdownMenu, Tooltip, HoverCard, ContextMenu) is positioned beside its trigger inside the window instead of rendering in the page flow.
- 968782d: Select: the open list is now at least as wide as its trigger, as in WCPOS v2.

## 3.20.1

## 3.20.0

## 3.19.0

### Minor Changes

- e857cf2: `Tooltip.Trigger` now opens the way the docs describe (#749): hovering opens it after `Tooltip.Root`'s `delayDuration` (default `0`, now read), leaving closes it, keyboard focus opens it and blur closes it; the focus a mouse press causes does not open it. A press no longer opens a tooltip, so a tooltip-wrapped button such as `CameraScanButton` stops showing its tooltip on press; a press still closes an open tooltip and then calls the trigger's `onPress`. The new `openOnPress` prop (default `false`) brings back press-to-toggle for a trigger that does nothing else; on touch, where there is no hover, the tooltip opens only with `openOnPress`. The trigger's own `onHoverIn`, `onHoverOut`, `onFocus` and `onBlur` are still called and `onLongPress` passes through untouched, a pending hover delay is cancelled by leaving, by a press and by unmounting, and a disabled trigger opens on none of these.

## 3.18.0

## 3.17.0

## 3.16.0

## 3.15.0

## 3.14.0

## 3.13.0

## 3.12.0

## 3.11.0

### Patch Changes

- 1cebe19: Drop dead re-exports from internal modules. The package entry points export the same names as before.
- 9f84f24: Drop unused devDependencies (`@testing-library/jest-dom`, `tailwindcss`). No runtime change.

## 3.10.0

> **Storage, one way: `pos_orders` moves from schema version 8 to 9.** Every stored order is kept byte for byte, but a till that goes back to a build on version 8 shows no orders and sends none of its pending ones until it is upgraded again. Nothing is deleted.

## 3.9.2

## 3.9.1

## 3.9.0

### Patch Changes

- c1bf800: Every exports entry gains a `default` condition so CommonJS and `require`-condition resolvers (Node `require`, webpack, Snack's bundler) resolve the packages; `smoke:pack` checks `require.resolve` for every entry.

## 3.8.0

## 3.7.1

### Patch Changes

- 9b084a1: The Slider now moves. Pressing or dragging on it sets the value from the pointer, snapped to `step` and clamped to `min`..`max`. With the thumb focused, Arrow keys move one step, Page Up/Down move ten steps, and Home/End go to `min`/`max`. The Range's width and the Thumb's position follow the value: the primitive gives `Range` a default `width` and `Thumb` a default `position: absolute; left`, and a caller's own style still wins. The slider context gains `percent`. `disabled` ignores the pointer and the keys, and the styled `Slider` dims when disabled. (#491)

## 3.7.0

## 3.6.0

## 3.5.3

## 3.5.2

## 3.5.1

## 3.5.0

## 3.4.0

## 3.3.0

## 3.2.1

## 3.2.0

## 3.1.1

## 3.1.0

## 3.0.4

## 3.0.3

## 3.0.2

## 3.0.1

### Patch Changes

- 2416b21: A Dialog now closes on an overlay press and, on web, on Escape (the topmost dialog only; `closeOnPress={false}` or `onEscapeKeyDown` + `preventDefault()` keep it open), and RegisterPanel has a close button, so the register panel can be dismissed on web.

## 3.0.0

## 3.0.0-next.2

## 3.0.0-next.1

## 3.0.0-next.0

## 2.0.0

### Minor Changes

- [#25](https://github.com/TallyUI/tallyui/pull/25) [`6ef7eb5`](https://github.com/TallyUI/tallyui/commit/6ef7eb50cc7bd4c87a4440b06fe5ffb3073a7443) Thanks [@kilbot](https://github.com/kilbot)! - The @tallyui/primitives package is now published.

### Patch Changes

- [#88](https://github.com/TallyUI/tallyui/pull/88) [`5053527`](https://github.com/TallyUI/tallyui/commit/5053527066d9f9f49efff37ccf18ce2910518b89) Thanks [@kilbot](https://github.com/kilbot)! - no longer publishes test files
