---
'@tallyui/components': minor
---

`SettingsGroup` gains `variant="flat"`, which draws no card: the header and the `SettingsRow`s inside drop their side padding, so title and rows line up as on WCPOS v2's settings page. The host draws the page card and the dividers between sections. The default `card` look is unchanged. `SettingsGroup` also gains `titleClassName` and `descriptionClassName`. `SettingsRow` gains `labelClassName` and `descriptionClassName`, merged after the default text classes. Neither component now renders an empty description, and `SettingsRow` no longer renders a falsy `action` such as `0`.
