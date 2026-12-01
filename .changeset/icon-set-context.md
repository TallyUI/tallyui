---
'@tallyui/components': minor
---

Icon sets: built-in glyphs carry WCPOS v2's generic icon names (`ICON_NAMES`, `IconName`) and draw from an `IconSetProvider` set when one is given; a set may name only some icons, and the rest keep their own drawing; `createSvgIcon` takes the name as an optional third argument. Without a provider nothing changes.
