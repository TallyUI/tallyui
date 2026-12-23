export type ReceiptPaper = '58mm' | '80mm';
/** Characters per line (v2 encode-receipt.ts:18). */
export const PAPER_COLUMNS: Record<ReceiptPaper, number> = { '58mm': 32, '80mm': 48 };
export const DEFAULT_RECEIPT_TEMPLATES: Record<ReceiptPaper, string> = {
  '58mm': receiptTemplate(32, 10, 12),
  '80mm': receiptTemplate(48, 12, 14),
};

function receiptTemplate(columns: number, labelWidth: number, amountWidth: number): string {
  return `<receipt paper-width="${columns}">
  <align mode="center">
    <bold><text>{{store.name}}</text></bold>
    {{#store.addressLines}}
    <text>{{line}}</text>
    {{/store.addressLines}}
  </align>
  <line />
  <align mode="center"><bold><text>{{document.title}}</text></bold></align>
  {{#document.isReprint}}
  <align mode="center"><text>Copy {{document.reprintCount}}</text></align>
  {{/document.isReprint}}
  {{#order.number}}
  <row><col width="${labelWidth}">Order</col><col width="*" align="right">{{order.number}}</col></row>
  {{/order.number}}
  <row><col width="${labelWidth}">Date</col><col width="*" align="right">{{order.date}}</col></row>
  {{#cashier}}
  <row><col width="${labelWidth}">{{cashierLabel}}</col><col width="*" align="right">{{cashier}}</col></row>
  {{/cashier}}
  {{#register}}
  <row><col width="${labelWidth}">Register</col><col width="*" align="right">{{register}}</col></row>
  {{/register}}
  {{#customer}}
  <row><col width="${labelWidth}">Customer</col><col width="*" align="right">{{customer}}</col></row>
  {{/customer}}
  {{#customerTaxIds}}
  <row><col width="*">{{label}}</col><col width="*" align="right">{{value}}</col></row>
  {{/customerTaxIds}}
  <line style="dashed" />
  {{#lines}}
  <text>{{name}}</text>
  {{#options}}
  <text>  {{text}}</text>
  {{/options}}
  {{#sku}}
  <text>  SKU: {{sku}}</text>
  {{/sku}}
  <row><col width="*">  {{detail}}</col><col width="${amountWidth}" fit="content" align="right">{{amount}}</col></row>
  {{#savings}}
  <text>  Regular price: {{regularPrice}}</text>
  <text>  Savings: {{saved}}</text>
  {{/savings}}
  {{#discounts}}
  <row><col width="*">  {{label}}</col><col width="${amountWidth}" fit="content" align="right">{{amount}}</col></row>
  {{/discounts}}
  {{/lines}}
  <line style="dashed" />
  <row><col width="*">Subtotal</col><col width="${amountWidth}" fit="content" align="right">{{subtotal}}</col></row>
  {{#lineDiscount}}
  <row><col width="*">Line discounts</col><col width="${amountWidth}" fit="content" align="right">{{lineDiscount}}</col></row>
  {{/lineDiscount}}
  {{#orderDiscount}}
  <row><col width="*">Order discount</col><col width="${amountWidth}" fit="content" align="right">{{orderDiscount}}</col></row>
  {{/orderDiscount}}
  {{#charges}}
  <row><col width="*">{{label}}</col><col width="${amountWidth}" fit="content" align="right">{{amount}}</col></row>
  {{/charges}}
  {{#taxes}}
  <row><col width="*">{{label}}</col><col width="${amountWidth}" fit="content" align="right">{{amount}}</col></row>
  {{/taxes}}
  <bold><row><col width="*">Total</col><col width="${amountWidth}" fit="content" align="right">{{total}}</col></row></bold>
  {{#totalSaved}}
  <row><col width="*">Total saved</col><col width="${amountWidth}" fit="content" align="right">{{totalSaved}}</col></row>
  {{/totalSaved}}
  <line />
  {{#payments}}
  <row><col width="*">{{method}}{{#reference}} {{reference}}{{/reference}}</col><col width="${amountWidth}" fit="content" align="right">{{#tender}}{{paid}}{{/tender}}{{^tender}}{{amount}}{{/tender}}</col></row>
  {{#tender}}
  <row><col width="*">  Tendered</col><col width="${amountWidth}" fit="content" align="right">{{tendered}}</col></row>
  {{#change}}
  <row><col width="*">  Change</col><col width="${amountWidth}" fit="content" align="right">{{change}}</col></row>
  {{/change}}
  {{/tender}}
  {{/payments}}
  {{^changeInLegs}}
  {{#change}}
  <row><col width="*">Change</col><col width="${amountWidth}" fit="content" align="right">{{change}}</col></row>
  {{/change}}
  {{/changeInLegs}}
  {{#changeInLegs}}{{#left}}
  <row><col width="*">Change</col><col width="${amountWidth}" fit="content" align="right">{{left}}</col></row>
  {{/left}}{{/changeInLegs}}
  {{#paidBack}}
  <row><col width="*">{{label}}</col><col width="${amountWidth}" fit="content" align="right">{{amount}}</col></row>
  {{/paidBack}}
  {{^paidBack}}
  {{#refundDue}}
  <row><col width="*">Refund due</col><col width="${amountWidth}" fit="content" align="right">{{refundDue}}</col></row>
  {{/refundDue}}
  {{/paidBack}}
  {{#refundParts}}
  <row><col width="*">{{label}}</col><col width="${amountWidth}" fit="content" align="right">{{amount}}</col></row>
  {{/refundParts}}
  {{#note}}
  <feed lines="1" />
  <text>{{note}}</text>
  {{/note}}
  <feed lines="1" />
  <align mode="center"><text>Thank you</text></align>
  {{#qrPayload}}
  <align mode="center"><qrcode size="4">{{qrPayload}}</qrcode></align>
  {{/qrPayload}}
  <feed lines="3" />
  <cut />
</receipt>`;
}

/** The built-in Standard receipt: logicless HTML over `receiptTemplateData` (a ReceiptTemplate with engine 'html',
 * dataModel 'tallyui'), for a print dialog. It leaves out the SKU, as v2's standard receipt does.
 * No QR, since renderLogiclessTemplate resolves no <qrcode> (as the Standard Receipt component prints none).
 * Paper, not UI: named colours; black rules print as rules. */
export const DEFAULT_RECEIPT_HTML_TEMPLATE: string = `<article style="font-family: sans-serif; font-size: 14px; color: black; background: white; max-width: 28rem; margin: 0 auto; padding: 16px; print-color-adjust: exact; -webkit-print-color-adjust: exact;">
  <header style="text-align: center;">
    <h1 style="font-size: 18px; margin: 0;">{{store.name}}</h1>
    {{#store.addressLines}}<div>{{line}}</div>{{/store.addressLines}}
  </header>
  <hr style="border: 0; border-top: 1px solid black;" />
  <h2 style="font-size: 16px; text-align: center; margin: 8px 0 0;">{{document.title}}</h2>
  {{#document.isReprint}}<p style="text-align: center; margin: 0;">Copy {{document.reprintCount}}</p>{{/document.isReprint}}
  <table style="width: 100%; border-collapse: collapse;">
    <tbody>
      {{#order.number}}<tr><td>Order</td><td style="text-align: right; white-space: nowrap;">{{order.number}}</td></tr>{{/order.number}}
      <tr><td>Date</td><td style="text-align: right; white-space: nowrap;">{{order.date}}</td></tr>
      {{#cashier}}<tr><td>{{cashierLabel}}</td><td style="text-align: right; white-space: nowrap;">{{cashier}}</td></tr>{{/cashier}}
      {{#register}}<tr><td>Register</td><td style="text-align: right; white-space: nowrap;">{{register}}</td></tr>{{/register}}
      {{#customer}}<tr><td>Customer</td><td style="text-align: right; white-space: nowrap;">{{customer}}</td></tr>{{/customer}}
      {{#customerTaxIds}}<tr><td>{{label}}</td><td style="text-align: right; white-space: nowrap;">{{value}}</td></tr>{{/customerTaxIds}}
    </tbody>
  </table>
  <hr style="border: 0; border-top: 1px dashed black;" />
  <table style="width: 100%; border-collapse: collapse;">
    <tbody>
      {{#lines}}
      <tr><td colspan="2">{{name}}</td></tr>
      {{#options}}<tr><td colspan="2" style="padding-left: 12px; color: dimgray;">{{text}}</td></tr>{{/options}}
      <tr><td style="padding-left: 12px;">{{detail}}</td><td style="text-align: right; white-space: nowrap;">{{amount}}</td></tr>
      {{#savings}}
      <tr><td colspan="2" style="padding-left: 12px; color: dimgray;">Regular price: {{regularPrice}}</td></tr>
      <tr><td colspan="2" style="padding-left: 12px; color: dimgray;">Savings: {{saved}}</td></tr>
      {{/savings}}
      {{#discounts}}<tr><td style="padding-left: 24px;">{{label}}</td><td style="text-align: right; white-space: nowrap;">{{amount}}</td></tr>{{/discounts}}
      {{/lines}}
    </tbody>
  </table>
  <hr style="border: 0; border-top: 1px dashed black;" />
  <table style="width: 100%; border-collapse: collapse;">
    <tbody>
      <tr><td>Subtotal</td><td style="text-align: right; white-space: nowrap;">{{subtotal}}</td></tr>
      {{#lineDiscount}}<tr><td>Line discounts</td><td style="text-align: right; white-space: nowrap;">{{lineDiscount}}</td></tr>{{/lineDiscount}}
      {{#orderDiscount}}<tr><td>Order discount</td><td style="text-align: right; white-space: nowrap;">{{orderDiscount}}</td></tr>{{/orderDiscount}}
      {{#charges}}<tr><td>{{label}}</td><td style="text-align: right; white-space: nowrap;">{{amount}}</td></tr>{{/charges}}
      {{#taxTotal}}<tr><td>{{label}}</td><td style="text-align: right; white-space: nowrap;">{{amount}}</td></tr>{{#taxes}}<tr><td style="padding-left: 12px;">{{label}}</td><td style="text-align: right; white-space: nowrap;">{{amount}}</td></tr>{{/taxes}}{{/taxTotal}}{{^taxTotal}}{{#taxes}}<tr><td>{{label}}</td><td style="text-align: right; white-space: nowrap;">{{amount}}</td></tr>{{/taxes}}{{/taxTotal}}
      <tr style="font-weight: bold;"><td>Total</td><td style="text-align: right; white-space: nowrap;">{{total}}</td></tr>
      {{#totalSaved}}<tr><td>Total saved</td><td style="text-align: right; white-space: nowrap;">{{totalSaved}}</td></tr>{{/totalSaved}}
    </tbody>
  </table>
  <hr style="border: 0; border-top: 1px solid black;" />
  <table style="width: 100%; border-collapse: collapse;">
    <tbody>
      {{#payments}}<tr><td>{{method}}{{#reference}} {{reference}}{{/reference}}</td><td style="text-align: right; white-space: nowrap;">{{#tender}}{{paid}}{{/tender}}{{^tender}}{{amount}}{{/tender}}</td></tr>
      {{#tender}}
      <tr><td style="padding-left: 24px;">Tendered</td><td style="text-align: right; white-space: nowrap;">{{tendered}}</td></tr>
      {{#change}}<tr><td style="padding-left: 24px;">Change</td><td style="text-align: right; white-space: nowrap;">{{change}}</td></tr>{{/change}}
      {{/tender}}{{/payments}}
      {{^changeInLegs}}{{#change}}<tr><td>Change</td><td style="text-align: right; white-space: nowrap;">{{change}}</td></tr>{{/change}}{{/changeInLegs}}
      {{#changeInLegs}}{{#left}}<tr><td>Change</td><td style="text-align: right; white-space: nowrap;">{{left}}</td></tr>{{/left}}{{/changeInLegs}}
      {{#paidBack}}<tr><td>{{label}}</td><td style="text-align: right; white-space: nowrap;">{{amount}}</td></tr>{{/paidBack}}
      {{^paidBack}}{{#refundDue}}<tr><td>Refund due</td><td style="text-align: right; white-space: nowrap;">{{refundDue}}</td></tr>{{/refundDue}}{{/paidBack}}
      {{#refundParts}}
      <tr><td>{{label}}</td><td style="text-align: right; white-space: nowrap;">{{amount}}</td></tr>
      {{/refundParts}}
    </tbody>
  </table>
  {{#note}}<p style="white-space: pre-line;">{{note}}</p>{{/note}}
  <p style="text-align: center;">Thank you</p>
</article>`;

/** Logicless HTML for a `buildReportDocument` envelope when the store has no report template;
 * v2's FALLBACK_REPORT_TEMPLATE (use-template-renderer.ts:35-58), which mirrors the plugin's report-default.html.
 * Paper, not UI: named colours; black rules print as rules. */
export const DEFAULT_REPORT_TEMPLATE: string = `<article style="font-family: sans-serif; padding: 24px; print-color-adjust: exact; -webkit-print-color-adjust: exact;">
{{#fiscal.is_report_document}}
  <h1>{{report.title}}</h1>
  {{#report.subtitle}}<h2>{{report.subtitle}}</h2>{{/report.subtitle}}
  <p>{{store.name}} · {{report.scope.label}}</p>
  {{#report.is_partial}}<p role="alert"><strong>{{report.partial_reason}}</strong></p>{{/report.is_partial}}
  <table style="width: 100%; border-collapse: collapse;">
    <thead><tr>{{#report.columns}}<th style="text-align: {{align}}; border-bottom: 1px solid black; padding: 8px;">{{label}}</th>{{/report.columns}}</tr></thead>
    <tbody>
      {{#report.has_groups}}{{#report.groups}}
      <tr><th colspan="{{report.column_count}}" style="text-align: left; padding: 8px;">{{label}}</th></tr>
      {{#rows}}<tr>{{#cells}}<td style="padding: 8px; text-align: {{align}};">{{formatted}}</td>{{/cells}}</tr>{{/rows}}
      <tr>{{#subtotal.cells}}<td style="padding: 8px; border-top: 1px solid gainsboro; text-align: {{align}};"><strong>{{formatted}}</strong></td>{{/subtotal.cells}}</tr>
      {{/report.groups}}{{/report.has_groups}}
      {{^report.has_groups}}{{#report.rows}}<tr>{{#cells}}<td style="padding: 8px; text-align: {{align}};">{{formatted}}</td>{{/cells}}</tr>{{/report.rows}}{{/report.has_groups}}
    </tbody>
    <tfoot><tr>{{#report.totals.cells}}<td style="padding: 8px; border-top: 2px solid black; text-align: {{align}};"><strong>{{formatted}}</strong></td>{{/report.totals.cells}}</tr></tfoot>
  </table>
  <p>{{report.generated_at.datetime}}</p>
  <footer>{{software.name}} {{software.plugin_version}}</footer>
{{/fiscal.is_report_document}}
</article>`;
