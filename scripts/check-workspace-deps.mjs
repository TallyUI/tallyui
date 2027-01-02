#!/usr/bin/env node
// Fails when a package imports a `@tallyui/*` workspace package it hasn't
// declared: undeclared imports resolve only via the monorepo's vitest
// aliases / TS paths, so a filtered `pnpm --filter` install would fail.
//
// Narrow false-positive handling: a static import/export only counts when
// the trimmed line starts with `import`, `export` or `}` (a multi-line
// import's closing brace). That excludes a JSDoc usage example
// (`* import … from '@tallyui/x';`) and an error string quoting one.
import { readFileSync, readdirSync } from 'node:fs';
import { join, relative, resolve, dirname, basename, sep } from 'node:path';
const ROOT = process.cwd();
const GROUPS = ['packages', 'connectors', 'apps'];
const SKIP_DIRS = new Set(['node_modules', 'dist', '.turbo', '.expo', '.next', 'out']);
const CODE_RE = /\.(ts|tsx)$/;
const TEST_RE = /\.test(-d)?\.[jt]sx?$/;
const STATIC_START = /^(import|export|\})\b/;
const FROM_RE = /from\s*['"](@tallyui\/[a-zA-Z0-9_-]+)/;
const DYNAMIC_RE = /import\s*\(\s*['"](@tallyui\/[a-zA-Z0-9_-]+)/;

// Layering (Front desk, 2026-09-25): components may import @tallyui/pos only as `import
// type`/`export type`, or a pure function on this allow-list — never a hook, store, the
// order builder, a namespace/default import, a value re-export, or a dynamic import().
const COMPONENTS_POS_ALLOWLIST = new Set([
  // Pure pairing of a method with its registered driver (#1741).
  'driverForMethod',
  // a scan into an open keypad (#3375): the wedge detector, its settle time and the reader of the running rule, never the hook.
  'createWedgeDetector', 'wedgeKeyTime', 'wedgeRule', 'WEDGE_END_OF_SCAN_MS',
  // the scanner UUID field (#1619): v2's pure UUID check and device key BarcodeInputSources builds a stub profile with, never a hook or the store.
  'normalizeUuid', 'isCanonicalUuid', 'scannerDeviceKey',
  'buildReceiptData', 'changeLeftMinor', 'searchProducts', 'catalogueEntries', 'findEntryByCode', 'variantPriceLabel', 'needsAttention', 'storeOrderLeft',
  // the cart line Total before and after discounts (ADR-063 amendment, 2026-12-11)
  'displayLineOriginalMinor', 'displayLineTotalMinor',
  // register screens (ADR-032 amendment 1, register-screens-a): the pure movement/amount grammar
  // the register screens validate against before a money action, never a hook or the store.
  'parseMinor', 'validAmount', 'movementFieldError', 'normalizeAmount', 'isCashReturnId',
  // register screens, job B (register-screens-b): the count/closure maths and one pure data
  // table (denomination faces by currency, not a hook or the store) RegisterCount/ClosureSheet
  // read, never write, from.
  'countVariance', 'denominationTotal', 'denominations', 'varianceText', 'minorToDecimal',
  // the approval gate (approved-by): the one "over threshold" definition RegisterCount and
  // useRegisterSession's closeSession share.
  'closeNeedsApproval',
  // the Z report's approved mixed-rounding line (#287): one pure string constant ClosureSheet
  // shares with buildClosureDocument, never a hook or the store.
  'TAX_ROUNDING_MIXED_NOTE',
  // the Z report's store-paid tax line (ADR-090 ruling 38): one pure string constant ClosureSheet
  // shares with buildClosureDocument, never a hook or the store.
  'TAX_STORE_PAID_NOTE',
  // the Z report's refund tax line (ADR-097): one pure string constant ClosureSheet shares with buildClosureDocument, never a hook or the store.
  'REFUND_TAX_NOTE',
  // the Z report's late refund line (#1537, ADR-080 amendment 5): one pure string constant ClosureSheet shares with buildClosureDocument, never a hook or the store.
  'LATE_REFUND_NOTE',
  'notedLateRefundNote',
  // the Z report's card payments to check (#1741 ruling 2): the pure reader of a closure's stored breakdowns ClosureSheet shares with buildClosureDocument, never a hook or the store.
  'closureFigures',
  // The orders list (#1810): the pure reader of the latest capture state per payment, never a hook or the store.
  'captureStates',
  // the closure side sheet's Drawer ledger (item 31, v2 eod-3): the pure reader of a closure's cash terms ClosureSheet draws, never a hook or the store.
  'closureDrawerLedger',
  // the catalogue (Catalogue 3.5.0 slice a, placement ruling 2026-10-06): the pure product
  // sort ProductTable orders rows with, never a hook or the store.
  'sortProducts', 'productSortValue', 'PRODUCT_SORT_FIELDS',
  // the searchable lists (#2945): the pure word match the coupon list, filter chips and address pickers filter with, never a hook or the store.
  'searchMatcher',
  // the catalogue (slice b): the pure view-state reducer and column maths Catalogue uses, never a hook or the store.
  'catalogueViewReducer', 'normalizeCatalogueViewState', 'resolveGridColumns', 'DEFAULT_CATALOGUE_VIEW_STATE', 'DEFAULT_TILE_FIELDS',
  // the catalogue (slice c): the pure category list and membership test Catalogue filters with, and the pure
  // per-product category list its browse tiles count with (G-CATEGORY), never a hook or the store.
  'listCategories', 'inCategory', 'productCategories',
  // the catalogue's table columns (desk job, #1928): the pure column ids, under-name lines and default CatalogueSettingsForm draws its Columns section from, never a hook or the store.
  'TABLE_COLUMN_CHOICES', 'UNDER_NAME_LINES', 'DEFAULT_CATALOGUE_TABLE_COLUMNS',
  // Needs attention for reopened sales (ADR-090 W4c): the pure row-aware Retry predicate and unsendable-update message, never a hook or the store.
  'isRequeueableOrder', 'UPDATE_UNSENDABLE', 'UPDATE_UNSENDABLE_MESSAGE',
  // Cancel order on store and give back and cancel (#1101): the pure store-order predicates and payment leg selectors, never a hook or the store.
  'canCancelOnStore', 'settledOnStore', 'canPayRestOnStore', 'unrecordedLegs', 'canReverseOnStore', 'adminRejected', 'recordedLegs', 'tillPayments', 'payBackSessionOf',
  'TILL_SESSION_CLOSED',
  // the largest price a line's keypad or form writes (KEYPAD-DIGIT-LIMIT): one pure number constant, never a hook or the store.
  'MAX_TENDER_MINOR',
  // the refund form (plan unit 20, ADR-080 amendment 2): the pure refundable-quantity, refund pricing and refund tax (ADR-097) the form shows and sends, never a hook or the store.
  'refundableLines', 'priceRefund', 'refundTaxOf', 'refundSelectionKey',
  // the parked needs_admin outcome (#1280): the pure refund lead line and retry-reason parse, never a hook or the store.
  'refundNeedsAdminLine', 'refundPartsOf', 'needsAdminReasonOf',
  // the payments of a finished sale: the pure test of why a payment's method cannot be changed now, never a hook or the store.
  'tenderCorrectionBlock',
  // the sale note (ADR-083 condition 2): the one pure test of whether a till order's note reached the store, never a hook or the store.
  'noteDelivery',
  // the sale's extras (ADR-092 condition 1): the one pure test of which tax ids, meta and edited SKUs a downgrade did not send, never a hook or the store.
  'extrasNotSent',
  // a sale refused for its time (#3593): the one pure test of the refusal the orders list words, never a hook or the store.
  'isTimeRefusal',
  // ADR-094 item 6 (desk ruling (i), #1292): the one pure refusal string the sale's error is translated from, never a hook or the store.
  'cashToReturnMinor', 'EARLIER_CASH_NEEDS_RECORD', 'EARLIER_CASH_NOT_SET_UP', 'EARLIER_CASH_STILL_OPEN', 'EARLIER_CASH_OTHER_REGISTER', 'EARLIER_CASH_UNKNOWN_SESSION', 'EARLIER_CASH_NO_SESSION', 'EARLIER_CASH_NOT_RECORDED', 'EARLIER_CASH_ALREADY_RETURNED',
  'EARLIER_CASH_CLOSING', 'EARLIER_CASH_UNPROVEN', 'EARLIER_CASH_SALE_FINISHED', 'EARLIER_CASH_SETTLE_ONLY',
  'VOID_LATER_CASH_FIRST', 'CASH_NOT_PAYABLE', 'CASH_WAITS_FOR_PAYMENT', 'CASH_PICK_LIMIT', 'CASH_SETTLE_LIMIT', 'CASH_PICK_ENTRIES_MAX', 'nearestPayableCash', 'roundedPickTarget', 'remainderEntriesMinor', 'writeOffLeg',
  // ADR-090 W4e and gates 36/36c: the pure refund-due figures and refused till legs the orders list and the tender pane show.
  'refundDueOf', 'lockedRefundDueMinor', 'tillLegsTheStoreRefuses',
  // #1816 (desk, 5 Dec 2026): the one pure refusal string the gone-line hint and the sale error are translated from, never a hook or the store. #1843: and the way out the hint names.
  'REOPEN_LINE_UNAVAILABLE', 'goneLineWayOut', 'REOPEN_LINE_UNAVAILABLE_DISCARD', 'REOPEN_LINE_UNAVAILABLE_CANCEL',
  // uvp: checkout plans the pay-back and names its method; Orders shows only the amount still owed.
  'terminalRefundOwedMinor', 'planPayBack', 'payBackDescriptor', 'payBackCuts', 'payBackPlan', 'newPaymentFirst', 'payBackOwedMinor',
  // Settings › Display (plan unit 22): the two pure lists of choices the app settings parse against, never a hook or the store.
  'UI_SCALES', 'UI_THEMES',
  // the tender pane (plan unit 16): the pure tender reducer, plan, rounding, quick-cash and leg-status maths the pane shows, never a hook or the store.
  // initialTenderState is a pure constant that useTender resets to.
  // percentOfMinor is pure: the tender pane's Percent split converts a whole percent of the rest to money once.
  'tenderReducer', 'initTenderState', 'initialTenderState', 'activePlan', 'planLegs', 'evenSplitShareMinor', 'percentOfMinor', 'changeMinor', 'quickTenderedAmounts', 'tenderRounding',
  // inMotionMinor is pure, and the tender pane's pick target needs it.
  // cashVoidRefusal (ADR-094 item 6, #1292): pure; the ledger and the cancel view check it before beforeVoid.
  'legStatus', 'countsTowardPaid', 'isInMotion', 'inMotionMinor', 'capturedMinor', 'canVoidLeg', 'cashVoidRefusal',
  // the tender picker (#1133 11c): the pure charged line figures used to price a unit pick.
  'splitUnitLines',
  // the tender picker (#1133 11c): the pure count of units captured or held by an in-motion leg.
  'heldUnitsByLine',
  // the tender picker (#1133 11c): the pure money calculation for the selected units.
  'pickedUnitsMinor',
  // the tender picker (#1133 11c): the pure count of units still available to pick.
  'unpaidUnitsByLine',
  // the Sales room (plan unit 25): the pure store-day date presets its filters bar offers, never a hook or the store.
  'presetRange', 'DATE_PRESETS',
  // the catalogue tiles (unit ucat): the pure per-product cart quantity the in-cart badge shows, never a hook or the store.
  'cartQuantities',
  // the variations popover (#719): the pure attribute-to-variant match and unavailable-option test the picker shows, never a hook or the store.
  'matchVariant', 'disabledOptions',
  // the camera scanner (#720): the getUserMedia constraints, error-to-status map, BarcodeDetector lookup and decode loop the web viewfinder runs, never a hook or the store.
  'CAMERA_CONSTRAINTS', 'cameraErrorStatus', 'nativeBarcodeDetector', 'startDecodeLoop',
  // the Reports hero (#715): the pure store-day list a custom range's comparison is sized by, never a hook or the store.
  'daysOf',
  // the cart tabs (v2 cart/tab-chip.tsx): the one pure test of a partly paid sale the tab chip shows, never a hook or the store.
  'isPartlyPaid',
  // the orders list's "not paid" label (#1741): the pure test of a sale whose card capture failed or is uncertain, never a hook or the store.
  'captureNotPaid',
  // the Sales room panels (v2 panels/export-csv.ts): the pure CSV the Export CSV button hands over, never a hook or the store.
  'csvFromCells',
  'refundRowAmount',
  // the catalogue term pills (vendurepos gap 1.6): the pure term-group list and membership test Catalogue filters with, never a hook or the store.
  'listTermGroups', 'hasTerm',
  // Settings › Printing's Auto label (9.5b): the pure printer pick a template's Auto choice names, never a hook or the store.
  'resolvePrinter',
  // RecountSheet (PLAN unit 32, ADR-093): the pure tender list, amount and reason checks, approval mode and reason limit the sheet validates with, never a hook or the store.
  'recountTenders', 'recountCounted', 'recountReason', 'recountApproval', 'RECOUNT_REASON_LIMIT',
  // customer editor (10.1d): pure form-values-to-store-call functions (10.1c), never a hook or the store.
  'toCustomerInput', 'toCustomerPatch', 'shipsToBilling',
  // carried coupon rows (ADR-077, Front desk 2026-11-21): the pure test of a carried coupon's receipt label, never a hook or the store.
  'isCarriedCouponLabel',
  // Needs attention's Reopen (desk 2026-11-21): the pure list of refusal codes a till may reopen, never a hook or the store.
  'REOPENABLE_CODES',
  // the tax-exempt reason field (reason PR 3): the reason setter's four refusal strings the sheet shows, never a hook or the store.
  'TAX_EXEMPT_REASON_LOCKED', 'TAX_EXEMPT_REASON_NEEDS_TEXT',
  'TAX_EXEMPT_REASON_NOT_EXEMPT', 'TAX_EXEMPT_REASON_UNAVAILABLE',
  // the order custom fields (#1554): setMeta's two refusal strings the sheet shows, never a hook or the store.
  'META_INVALID', 'META_CHANGE_REFUSED',
  // the closure panel (ADR-093, R5): the pure recorded-plus-corrections fold the panel reads, never a hook or the store.
  'settledOf',
  // ADR-102 slice 2a (#1941): the use-sale refusal strings sale-error-text maps to catalogue keys; pure string constants, never a hook or the store.
  'ADDRESS_CHANGE_REFUSED', 'CARD_PAYMENT_ON_READER', 'COUPONS_REPRICING', 'COUPON_CARRIED', 'COUPON_CARRY_STALE',
  'CUSTOMER_RETAX_REFUSED', 'CUSTOM_FACT_REFUSED', 'DISCARD_PAY_BACK_DONE', 'DISCARD_PAY_BACK_FAILED', 'DISCARD_SERVER_LEG',
  'DISCOUNTS_UNSUPPORTED', 'HOLD_CANCEL_NOT_SAVED', 'HOLD_CANCEL_UNFINISHED', 'HOLD_RELEASE_UNCONFIRMED', 'HOLD_RELEASE_NOT_SAVED',
  'INVALID_QUANTITY', 'SALE_BELOW_ZERO', 'RETURN_WITH_COUPON', 'COUPON_WITH_RETURN', 'RETURN_LINES_UNAVAILABLE', 'LINE_EDIT_REFUSED',
  'NOTHING_DUE', 'NOTHING_TO_ROUND_AGAINST', 'PARTIAL_UNRESOLVED', 'PAYMENT_IN_MOTION', 'PAYMENT_TAKEN', 'REGISTER_CLOSING',
  'REOPEN_COUPON_LINES', 'REOPEN_DISCARD_PAY_BACK', 'REOPEN_DISCARD_PAY_BACK_UNAVAILABLE', 'REOPEN_LAST_LINE',
  'REOPEN_LEG_NOT_REFUNDABLE', 'REOPEN_LINE_STILL_SOLD', 'REOPEN_ROUNDING_CHANGED', 'REOPEN_SERVER_LEG',
  'REOPEN_SESSION_CLOSED', 'REOPEN_PAYMENT_NO_SESSION', 'RESTORE_STALE', 'SALE_CARD_IN_PROGRESS', 'SALE_FINISHED', 'SALE_FINISHED_ELSEWHERE', 'SALE_FINISHED_ELSEWHERE_PAID', 'SALE_FINISHED_ELSEWHERE_READER', 'SALE_FINISHED_ELSEWHERE_IN_MOTION', 'SALE_FINISHED_ELSEWHERE_OPEN', 'SALE_FINISHED_ELSEWHERE_NOT_TAKEN', 'SALE_HAS_PAYMENT', 'REOPENED_SALE_HAS_PAYMENT', 'SALE_IN_TENDER',
  'SALE_PARTLY_PAID', 'SALE_SAVING', 'SERVER_LEG_BEFORE_UPDATE', 'SERVER_LEG_UNKNOWN', 'TAX_EXEMPT_CONVERTED_LINE',
  'TAX_EXEMPT_COUPONS', 'TAX_EXEMPT_LOCKED', 'TAX_EXEMPT_PAYMENT_TAKEN', 'TAX_EXEMPT_REASON_NOT_SENDABLE',
  'TAX_EXEMPT_REASON_REMOVED', 'TAX_EXEMPT_REASON_REQUIRED', 'TAX_EXEMPT_REMOVED', 'TAX_EXEMPT_UNAVAILABLE',
  'TAX_IDS_CHANGE_REFUSED', 'TENDER_GATE_FAILED', 'TENDER_GATE_NOT_ASKED', 'TENDER_SALE_CHANGED',
  // ADR-102 slice 2b1: the other pos files' refusal strings sale-error-text maps to catalogue keys; pure string constants, never a hook or the store.
  'ACTIVE_SALE_HAS_PAYMENT', 'ADDRESS_ZONE_UNKNOWN', 'AFTER_CLOSE_PAYMENTS_CHANGED', 'COUPONS_NEED_CONNECTION', 'COUPONS_UNSUPPORTED',
  'PARKED_SALE_UNCHECKED', 'SALE_FINISHED_ELSEWHERE_STORE_ORDER', 'SALE_UNCHECKED', 'PARKED_SALE_GONE', 'PARKED_CASH_PARTLY', 'PARKED_CASH_ALREADY_RECORDED',
  'PARKED_CASH_ANSWER_NEEDED', 'PARKED_CASH_CHANGED', 'PARKED_CASH_UNKNOWN_SESSION', 'PARKED_CASH_CLOSING', 'PARKED_CASH_NOT_RECORDED',
  'PARKED_DISCARD_NEEDS_APPROVAL', 'PARKED_SALE_DISCARDED', 'PARKED_SALE_SETTINGS_CHANGED', 'PARKED_SALE_SETTINGS_CHANGED_DISCARD', 'PARKED_PENDING_SETTINGS_CHANGED', 'SALE_SETTLE_ONLY', 'SALE_SETTLE_ONLY_PARK', 'settleOnlySentence',
  'PARKED_PAYMENT_IN_MOTION', 'REOPENED_NOT_LOADED', 'REOPEN_TAX_IDS_DROPPED', 'SPLIT_FIXED_DISCOUNT', 'SPLIT_PART_QUANTITY', 'STORE_ORDER_OPEN_HERE',
  'TAX_EXEMPT_REOPEN_REFUSED', 'TAX_IDS_INVALID',
  // ADR-102 slice 2b2: coupon refusal constants; pure strings.
  'COUPON_CODE_EMPTY', 'COUPON_SALE_CHANGED',
  // #1982 fix1: the discard pay-back's leg refusal, a pure string builder (no hook, no store) sale-error-text maps to its keys.
  'discardLegNotRefundable',
  'overpaidOnReader',
  'overpaidNotRefundable',
  'overpaidSessionClosed',
  'overpaidLateSale',
  'overpaidCaptured',
  'overpaidNewPayment',
  // #3203: the parked sale's moved total, a pure string builder (no hook, no store) sale-error-text maps to its key.
  'parkedTotalChanged',
  // #3249: the entered payment refusal and its two pure sentence builders for sale-error-text.
  'PARKED_PAYMENT_ENTERED', 'PARKED_SALE_SAVING', 'PARKED_SALE_SAVING_CASH', 'enteredNotCompleted', 'enteredMoreThanDue',
  // U3 (c) (#1357): the restart-leg refusal strings sale-error-text maps to catalogue keys; pure string constants, never a hook or the store.
  // #2466 d2a: the restart lookup refusal strings; pure string constants.
  'PAYMENT_NOT_RELEASABLE', 'RELEASE_NEEDS_REASON', 'PAYMENT_RELEASE_NOT_RECORDED',
  'RESTART_PAYMENT_UNCHECKED', 'RESTART_LEG_UNCHECKED', 'RESTART_RELEASE_NOT_RECORDED', 'RESTART_REVERSAL_NOT_RECORDED', 'RESTART_LOOKUP_FIRST', 'SERVER_AMOUNT_OVER', 'RESTART_AMOUNT_NOT_RECORDED', 'RESTART_CHECK_PAYMENT',
  // D1-PR3b (ADR-091): the fractional-sale coupon refusal sale-error-text maps to its key; a pure string.
  'PART_QUANTITY_COUPONS',
]);
const POS_MSG = 'components may import only types and allow-listed pure functions from pos';
const POS_NAMED_RE = /(?:import|export)\s+(type\s+)?\{([^}]*)\}\s*from\s*['"]@tallyui\/pos['"]/g;
const POS_DEFAULT_RE = /import\s+(type\s+)?(\*\s+as\s+[\w$]+|[A-Za-z_$][\w$]*)\s*(?:,\s*\{([^}]*)\})?\s*from\s*['"]@tallyui\/pos['"]/g;
const POS_STAR_EXPORT_RE = /export\s+(type\s+)?\*(?:\s+as\s+[\w$]+)?\s*from\s*['"]@tallyui\/pos['"]/g;
const POS_DYNAMIC_RE = /import\s*\(\s*['"]@tallyui\/pos['"]/g;
function lineOf(content, index) {
  return content.slice(0, index).split('\n').length;
}
function reportNamed(list, relFile, line) {
  let n = 0;
  for (const raw of list.split(',')) {
    const spec = raw.trim();
    if (!spec || spec.startsWith('type ')) continue;
    const name = spec.split(/\s+as\s+/)[0].trim();
    if (!COMPONENTS_POS_ALLOWLIST.has(name)) {
      console.error(`${relFile}:${line} imports ${name} from @tallyui/pos (${POS_MSG})`);
      n++;
    }
  }
  return n;
}
function layeringViolations(files) {
  let n = 0;
  for (const file of files) {
    const relFile = relative(ROOT, file);
    if (isTestFile(relFile)) continue;
    const content = readFileSync(file, 'utf8');
    POS_NAMED_RE.lastIndex = 0;
    for (let m; (m = POS_NAMED_RE.exec(content));) {
      if (!m[1]) n += reportNamed(m[2], relFile, lineOf(content, m.index));
    }
    POS_DEFAULT_RE.lastIndex = 0;
    for (let m; (m = POS_DEFAULT_RE.exec(content));) {
      if (m[1]) continue;
      const line = lineOf(content, m.index);
      console.error(`${relFile}:${line} imports ${m[2]} from @tallyui/pos (${POS_MSG})`);
      n++;
      if (m[3]) n += reportNamed(m[3], relFile, line);
    }
    POS_STAR_EXPORT_RE.lastIndex = 0;
    for (let m; (m = POS_STAR_EXPORT_RE.exec(content));) {
      if (!m[1]) { console.error(`${relFile}:${lineOf(content, m.index)} imports * from @tallyui/pos (${POS_MSG})`); n++; }
    }
    POS_DYNAMIC_RE.lastIndex = 0;
    for (let m; (m = POS_DYNAMIC_RE.exec(content));) {
      console.error(`${relFile}:${lineOf(content, m.index)} imports @tallyui/pos dynamically (${POS_MSG})`);
      n++;
    }
  }
  return n;
}
// Runtime imports some source must never make (Front desk, 2026-09-27). Only a statement-level
// `import type`/`export type` is allowed; a value, side-effect or dynamic import is not.
// - pos must not load @tallyui/database: its entry registers RxDB plugins as a module-level side
//   effect (create-db.ts, dev mode outside production).
// - core's main entry stays RxDB-free; rxdb and rxjs are optional peers, used only by the
//   `@tallyui/core/rxdb` subpath (packages/core/src/rxdb/).
const FORBIDDEN_RUNTIME_IMPORTS = [
  { pkg: '@tallyui/pos', dir: 'packages/pos/src/', spec: String.raw`@tallyui\/database`, why: 'pos may use only `import type` from @tallyui/database' },
  { pkg: '@tallyui/core', dir: 'packages/core/src/', except: 'packages/core/src/rxdb/', spec: String.raw`(?:rxdb|rxjs)(?:\/[^'"]*)?`, why: "core's main entry stays RxDB-free; use the @tallyui/core/rxdb subpath" },
];
function forbiddenImportViolations(pkgName, files) {
  let n = 0;
  for (const { pkg, dir, except, spec, why } of FORBIDDEN_RUNTIME_IMPORTS) {
    if (pkg !== pkgName) continue;
    const staticRe = new RegExp(String.raw`^[ \t]*(import|export)\s+(type\s+)?(?:[^'";]*?\s+from\s*)?['"](${spec})['"]`, 'gm');
    const dynamicRe = new RegExp(String.raw`import\s*\(\s*['"](${spec})['"]`, 'g');
    for (const file of files) {
      const relFile = relative(ROOT, file).split(sep).join('/');
      if (isTestFile(relFile) || !relFile.startsWith(dir) || (except && relFile.startsWith(except))) continue;
      const content = readFileSync(file, 'utf8');
      const hits = [...content.matchAll(staticRe)].filter((m) => !m[2]).concat([...content.matchAll(dynamicRe)]);
      for (const m of hits) {
        console.error(`${relFile}:${lineOf(content, m.index)} imports ${m.at(-1)} at runtime (${why})`);
        n++;
      }
    }
  }
  return n;
}
// A relative import/export resolving into rxdb/ pulls it in just as surely (the #157 review).
const RELATIVE_SPEC_RE = /^[ \t]*(import|export)\s+(type\s+)?(?:[^'";]*?\s+from\s*)?['"](\.[^'"]*)['"]/gm;
function coreRxdbReexportViolations(pkgName, files) {
  if (pkgName !== '@tallyui/core') return 0;
  const rxdbAbs = join(ROOT, 'packages/core/src/rxdb'); let n = 0;
  for (const file of files) {
    const relFile = relative(ROOT, file).split(sep).join('/');
    if (isTestFile(relFile) || !relFile.startsWith('packages/core/src/') || relFile.startsWith('packages/core/src/rxdb/')) continue;
    const content = readFileSync(file, 'utf8');
    for (const m of content.matchAll(RELATIVE_SPEC_RE)) {
      if (m[2]) continue;
      const r = resolve(dirname(file), m[3]);
      if (r !== rxdbAbs && !r.startsWith(rxdbAbs + sep)) continue;
      console.error(`${relFile}:${lineOf(content, m.index)} pulls in the rxdb subpath at runtime (core's main entry stays RxDB-free; import @tallyui/core/rxdb instead)`); n++;
    }
  }
  return n;
}
function walk(dir, out) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (SKIP_DIRS.has(entry.name)) continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else if (CODE_RE.test(entry.name)) out.push(full);
  }
}
function isTestFile(relFile) {
  if (TEST_RE.test(basename(relFile))) return true;
  const parts = relFile.split(sep);
  return parts.includes('__tests__') || parts.includes('e2e');
}
function importsIn(file) {
  const found = [];
  readFileSync(file, 'utf8').split('\n').forEach((raw, i) => {
    const line = raw.trim();
    const m = STATIC_START.test(line) ? FROM_RE.exec(line) : DYNAMIC_RE.exec(line);
    if (m) found.push({ dep: m[1], line: i + 1 });
  });
  return found;
}
let violations = 0;
const checked = [];
for (const group of GROUPS) {
  const groupDir = join(ROOT, group);
  let entries;
  try { entries = readdirSync(groupDir, { withFileTypes: true }); } catch { continue; }
  for (const entry of entries) {
    const pkgDir = join(groupDir, entry.name);
    let pkg;
    try { pkg = JSON.parse(readFileSync(join(pkgDir, 'package.json'), 'utf8')); } catch { continue; }
    checked.push(pkg.name);
    const declaredRuntime = new Set([...Object.keys(pkg.dependencies || {}), ...Object.keys(pkg.peerDependencies || {})]);
    const declaredAny = new Set([...declaredRuntime, ...Object.keys(pkg.devDependencies || {})]);
    const files = [];
    walk(pkgDir, files);
    for (const file of files) {
      const relFile = relative(ROOT, file);
      const test = isTestFile(relFile);
      for (const { dep, line } of importsIn(file)) {
        if (dep === pkg.name) continue;
        const declared = test ? declaredAny.has(dep) : declaredRuntime.has(dep);
        if (!declared) {
          const section = test ? 'devDependencies' : 'dependencies';
          console.error(`${pkg.name}: ${relFile}:${line} imports ${dep} (declare it in ${section})`);
          violations++;
        }
      }
    }
    if (pkg.name === '@tallyui/components') violations += layeringViolations(files);
    violations += forbiddenImportViolations(pkg.name, files);
    violations += coreRxdbReexportViolations(pkg.name, files);
  }
}
if (violations === 0) {
  console.log(`check:deps: checked ${checked.length} packages, no undeclared @tallyui/* imports (${checked.join(', ')})`);
  process.exit(0);
} else {
  console.error(`check:deps: ${violations} violation(s)`);
  process.exit(1);
}
