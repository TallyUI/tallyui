---
'@tallyui/components': patch
---

ProductTable and OrderTable resize handles share the `common.resize_column` label key; `pos_products.resize_column` is gone. The English text is unchanged. Hosts that translated `pos_products.resize_column` through I18nProvider `resources` move that translation to `common.resize_column`.
