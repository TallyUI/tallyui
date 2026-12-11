---
'@tallyui/components': patch
---

`ShortcutHelpSheet` reads its default title and the labels of the eight built-in shortcuts from the components catalogue, under 9 new `shortcut_help.*` keys, so they follow the `I18nProvider` locale. The English text is unchanged. A `title` you pass, and the label of a consumer action (a namespaced id), show as given.
