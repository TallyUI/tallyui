import { DEFAULT_SOFTWARE_NAME } from '../receipt/types';
import { formatClosureDate, type ClosureContext } from '../register/closure-document';

/**
 * `raw` and `totalRaw` supply each cell's wire `value` as `String(raw[i])`.
 * Money is a decimal major-unit amount (10 for £10.00, as in the server's
 * report-sales.json), never minor units. Hosts holding minor units convert them first.
 */
export type ReportTable = {
  head: string[];
  keys: string[];
  types: ('text' | 'number' | 'money')[];
  align: ('left' | 'right')[];
  rows: {
    key: string | number; cells: string[];
    /** Row wire values are String(raw[i]); money is in decimal major units. */
    raw: (string | number)[];
  }[];
  total: string[];
  /** Total wire values are String(totalRaw[i]); money is in decimal major units. */
  totalRaw: (string | number)[];
  groups?: {
    key: string; label: string; rows: ReportTable['rows']; total: string[];
    /** Subtotal wire values are String(totalRaw[i]); money is in decimal major units. */
    totalRaw: (string | number)[];
  }[];
};

export type ReportDocumentMeta = {
  key: string; title: string; label: string;
  storeId: string | number; registerId: string; registerName: string;
  from: string; to: string; generatedAt: string;
};

/**
 * The `report` document a table prints as; its columns are the table's own.
 * Receipt_Data_Schema owns the wire shape: even numeric cell values are strings.
 */
export function buildReportDocument(table: ReportTable, meta: ReportDocumentMeta, context: ClosureContext) {
  const columns = table.keys.map((key, index) => ({
    key, label: table.head[index], type: table.types[index], align: table.align[index],
  }));
  // A narrow template may omit the first cell when it repeats the row heading.
  // For a subtotal or total the server only flags that first column if it is text.
  const cells = (formatted: string[], raw: (string | number)[], summary = false) =>
    columns.map((column, index) => ({
      key: column.key, is_first: index === 0, is_label: index === 0 && (summary ? column.type === 'text' : true),
      label: column.label, value: String(raw[index]), formatted: formatted[index], align: column.align,
    }));
  const rows = (rows: ReportTable['rows']) => rows.map((row) => ({
    key: `row-${row.key}`, label: row.cells[0], cells: cells(row.cells, row.raw),
  }));
  const count = table.groups ? table.groups.reduce((sum, group) => sum + group.rows.length, 0) : table.rows.length;
  const from = formatClosureDate(meta.from, context);
  return {
    report: {
      key: meta.key, title: meta.title, subtitle: '',
      scope: {
        mode: 'range', label: meta.label, store_id: meta.storeId, register_id: meta.registerId,
        register_name: meta.registerName, business_day: from.date_ymd, from, to: formatClosureDate(meta.to, context),
      },
      group_by: null,
      columns: columns.map((column, index) => ({ ...column, is_first: index === 0 })),
      column_count: columns.length,
      rows: table.groups ? [] : rows(table.rows),
      groups: (table.groups ?? []).map((group) => ({
        key: `group-${group.key}`, label: group.label, rows: rows(group.rows),
        subtotal: { cells: cells(group.total, group.totalRaw, true) },
      })),
      totals: { cells: cells(table.total, table.totalRaw, true) },
      count, has_groups: !!table.groups, has_rows: count > 0,
      generated_at: formatClosureDate(meta.generatedAt, context), is_partial: false, partial_reason: '',
    },
    store: context.store,
    register: { id: meta.registerId, name: meta.registerName },
    software: { name: context.softwareName ?? DEFAULT_SOFTWARE_NAME, plugin_version: '' },
    fiscal: {
      immutable_id: '', hash: '', qr_payload: '', tax_agency_code: '', signature_excerpt: '', document_label: '',
      sequence: null, signed_at: null, extra_fields: [], document_type: 'report', receipt_number: '',
      is_report_document: true, is_sale_document: false, is_refund_document: false, is_closure_document: false,
      is_x_report: false, is_reprint: false, reprint_count: 0,
    },
    i18n: context.i18n,
  };
}

export type ReportDocument = ReturnType<typeof buildReportDocument>;
