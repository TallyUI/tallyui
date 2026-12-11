---
'@tallyui/components': minor
---

`SettingsGroup` gains `variant="flat"`, which draws the title, description and rows with no card and no side padding, for a host that frames its sections itself (as WCPOS v2's settings page does with one page card and dividers). The default `card` look is unchanged. `SettingsRow` gains `labelClassName` and `descriptionClassName`, merged after the default text classes. Neither component now renders an empty description, and `SettingsRow` no longer renders a falsy `action` such as `0`.
