---
'@tallyui/components': patch
---

The register's shared words now come from the components catalogue:
- the tender names Cash and Card, through `common.cash` and the new `register_count.tender_card`;
- the variance words exact, short and over, through `register_count.exact` and the new `register_count.variance_short` and `register_count.variance_over`;
- the manager-approval refusal, through the new `register_count.approval_required`.

Under a host's `I18nProvider` these words follow the cashier's language in `RegisterCount`, `RegisterPanel`, the side sheet's other-tenders lines, `RecountSheet`, `ClosureSheet`, `HandoverSlip`, `ClosurePanel` and `ClosureList`. Tender methods other than cash and card still show their key, title-cased.

The exported `tenderLabel` and `APPROVAL_REQUIRED_TEXT` are unchanged and stay English for hosts. The English text is unchanged.
