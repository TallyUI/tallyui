export { salesFigures, marginOf, medianMinor, comparisonRange, daysOf, inRange } from './sales-figures';
export { refundRowAmount } from './refund-rows';
export { presetRange, DATE_PRESETS, type DatePreset } from './presets';
export { buildReportDocument, type ReportTable, type ReportDocumentMeta, type ReportDocument } from './report-document';
export { salesSummaryTable, type SalesSummaryLabels } from './sales-summary';
export { reportOrderFromPosOrder, reportOrderFromStoreOrder, reportRefundFromPosRefund } from './adapters';
export type { StoreDay, DayRange, ReportCategory, ReportLine, ReportPayment, ReportTax, ReportOrder, ReportRefund, LineJoin } from './types';
export type { Margin, SalesTotals, PaymentRow, GroupRow, WhereSoldView, WhereSoldRow, CashierRow, TaxRow, DayPoint, HourPoint, SalesFiguresInput, SalesFigures } from './sales-figures';
