# @tallyui/theme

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

## 6.55.0

## 6.54.0

## 6.53.0

## 6.52.0

## 6.51.0

## 6.50.0

## 6.49.1

## 6.49.0

## 6.48.0

## 6.47.0

## 6.46.0

### Patch Changes

- 968de52: The light accent token is WCPOS v2's pale blue hover and press wash (#eaf4ff). Inactive filter chips, movement-reason
  chips, open-register amount chips, the focused cart note row and pressed Toggle / non-attached ToggleGroup items rest
  on muted instead, so they look as before.

## 6.45.1

## 6.45.0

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

## 6.24.0

## 6.23.1

## 6.23.0

## 6.22.0

## 6.21.0

## 6.20.0

### Minor Changes

- dd5c1e3: New `selected` and `selected-foreground` colour tokens (WCPOS v2's segmented-control selection). `ToggleGroup attached` now draws v2's SegmentedControl: equal `flex-1` halves, the pressed item filled `bg-selected` with `text-selected-foreground`, the others `text-muted-foreground`; Add Discount's Quick discount / Coupon tabs use it (#1876). Apps with their own theme variants add `--color-selected` and `--color-selected-foreground` to each variant.

### Patch Changes

- dd5c1e3: `JsonTree`'s `copyOnHover` hides its copy buttons only on devices that can hover (a new `can-hover` variant in the theme's tokens), so touch-only web browsers always show them.

## 6.19.0

## 6.18.0

## 6.17.0

## 6.16.1

## 6.16.0

### Minor Changes

- df406cb: CategoryTile gains `tintKey` (one of six new `tile-tint` theme colours, picked from the key as WCPOS v2 does) and `filled` (a solid primary tile). CategoryBrowse tints each category by its id and fills All products; Catalogue's level-parent tile follows.

## 6.15.0

## 6.14.0

## 6.13.0

## 6.12.0

## 6.11.0

## 6.10.0

## 6.9.1

## 6.9.0

## 6.8.0

### Minor Changes

- 2dfbc8e: A `destructive-text` ink keeps destructive words at AA on muted surfaces; the Closures day heading uses it.

## 6.7.0

### Patch Changes

- 117c4b4: The dark theme takes WCPOS v2's surface step: popover now matches card, and muted, accent and secondary sit one step above it (#22272e), so menu focus, separators and filled keys show; dark input lifts to #6a727c to keep 3:1 on muted.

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

## 4.2.0

## 4.1.0

## 4.0.1

## 4.0.0

### Minor Changes

- 52b67b4: Shell: NavRail and NavDrawer sit on WCPOS v2's sidebar wash, and the active item lifts to a white square (a tint in dark) with the selected ink. New theme tokens: sidebar, sidebar-foreground, sidebar-border, rail-accent, rail-selected, rail-selected-foreground. Apps with their own theme variants add these six to each variant.
- 3cec48d: Chart colour tokens from WCPOS v2, light and dark: `c1`–`c5` and their aliases `chart-1`–`chart-5` (classes such as `bg-c1` and `fill-chart-3`). Each meets 3:1 on the card. No existing token changes.
- 622196b: Tone tokens from WCPOS v2, light and dark: `ok`, `ok-bg`, `warning-text`, `warning-bg`, `bad`, `bad-bg` (classes such as `bg-ok-bg` and `text-bad`). `ok` equals `success` and `bad` equals `destructive`; the `-bg` tokens are the washes behind a tone's glyph or band. No existing token changes.

## 3.20.1

## 3.20.0

### Minor Changes

- 0b34330: Dialog, AlertDialog and NavDrawer backdrops paint the new per-theme `scrim` token (light 28%, dark 50% of a near-black, as WCPOS v2) instead of `bg-black/80` and `bg-black/50` (#779).

## 3.19.0

### Patch Changes

- 9f8d06f: Lighter control borders and a card fill, matching WCPOS v2 (#756). In the light theme `--color-input` is now `#d1d5db` (was `#848a94`), so inputs, selects, toggles and outline buttons get a light grey border that still stands out more than `--color-border`; the dark theme's value is unchanged. The outline variant of `Button` and `IconButton`, and `SelectTrigger`, now fill with `bg-card` instead of `bg-background`, so they read as white controls on a white card in the light theme and as card-coloured controls in the dark theme. `Input`, `Textarea` and the `Combobox` trigger fill with `bg-card` too, so every bordered control matches.

## 3.18.0

## 3.17.0

## 3.16.0

## 3.15.0

## 3.14.0

## 3.13.0

### Minor Changes

- ff03391: Add font choices for the `ui.font` setting: the font-family tokens, face list and type sets (system, instrument, grotesk, fraunces, manrope) in `@tallyui/theme`, and a `FontProvider` in `@tallyui/components` that loads the chosen set through an app-supplied loader so `Text` draws its body or numbers face. No font files ship in the packages; each app bundles the OFL files and passes `loadFonts`.
- 6296a06: Add the UI scale: nine size tokens for each of the compact, regular and spacious steps with Auto picking by window size, pointer floors for controls and rows, an opt-in `@tallyui/theme/scale.css`, and a `ScaleProvider` that applies the stored `ui.scale` setting on native and mirrors it onto the web document root so portals scale too. `Text` now caps the OS text multiplier at `MAX_FONT_SCALE` (1.3) unless a caller overrides it.

### Patch Changes

- 09d7140: `tokens.css` no longer wraps its `@variant light` and `@variant dark` blocks in `:root`, so the dark theme applies on web with Uniwind 1.4, which turned the wrapped rule into `:root .dark` and never matched. Token values are unchanged, and both themes still apply on web and native with Uniwind 1.3.

## 3.12.0

## 3.11.0

### Patch Changes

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

## 3.0.0

## 3.0.0-next.2

## 3.0.0-next.1

## 3.0.0-next.0

## 2.0.0

### Patch Changes

- [#88](https://github.com/TallyUI/tallyui/pull/88) [`5053527`](https://github.com/TallyUI/tallyui/commit/5053527066d9f9f49efff37ccf18ce2910518b89) Thanks [@kilbot](https://github.com/kilbot)! - no longer publishes test files

- [#36](https://github.com/TallyUI/tallyui/pull/36) [`d1bc892`](https://github.com/TallyUI/tallyui/commit/d1bc8920968d6545bc14567fa2a8b47e6706514a) Thanks [@kilbot](https://github.com/kilbot)! - Light theme contrast: primary darkened to #5b5ef0 (white text 4.88:1), muted-foreground to #656c79 and input to #848a94 (control borders ≥ 3:1). Product cards and quick-tender buttons get borders, and components no longer use the undefined `bg-surface-alt` or `text-muted` text classes, so labels such as "Change Due" are legible.

- [#37](https://github.com/TallyUI/tallyui/pull/37) [`12b7723`](https://github.com/TallyUI/tallyui/commit/12b7723041f2297c86525e2ddbab3f39d8bdfa1f) Thanks [@kilbot](https://github.com/kilbot)! - Status colours pass WCAG AA with their foregrounds: light success #047857, warning #b45309, info #2563eb (and price #047857). Dark theme: input borders #636c76 (≥ 3:1), border #3d444d, and destructive text is dark (#0d1117) on the red. The contrast test now covers status colours and the dark theme.

- [#31](https://github.com/TallyUI/tallyui/pull/31) [`78cada7`](https://github.com/TallyUI/tallyui/commit/78cada7843c4a97bc5035e82d93ad91f8b90bd78) Thanks [@kilbot](https://github.com/kilbot)! - `tokens.css` now defines the light theme in a `@variant light` block, alongside `@variant dark`. Uniwind requires every theme to set the same variables, so apps using Uniwind no longer print 27 "Theme light is missing variable" errors per bundle. The file also declares the `light` custom variant, so it still compiles with plain Tailwind 4. Colour values are unchanged.

## 0.2.0

### Minor Changes

- [#4](https://github.com/TallyUI/tallyui/pull/4) [`4389cb4`](https://github.com/TallyUI/tallyui/commit/4389cb408d81c7857ede11f735b0666d69323c90) Thanks [@kilbot](https://github.com/kilbot)! - Initial npm release with build tooling
