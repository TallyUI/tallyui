import type { RxJsonSchema } from 'rxdb';

import type { ProductTraits } from './traits/product';
import type { CustomerTraits } from './traits/customer';
import type { ReplicationAdapter } from './replication';
import type { CatalogueReconcileAdapter, FingerprintReconcileAdapter, IdReconcileAdapter, StockReconcileAdapter } from './reconcile';
import type { StoreSettings, StoreSettingsChoice } from './store-settings';
import type { Customer, CustomerInput, CustomerPage, CustomerPatch, CustomerSort, CustomerSortField, StoreCashierPage } from './customers';
import type { ListOrdersQuery, ListRefundsQuery, OrderFilterField, OrderSort, StoreOrder, StoreOrderPage, StoreRefundPage } from './orders';
import type { PaymentMethodDescriptor } from './payment-methods';
import type { ShippingMethodOption } from './shipping-methods';
import type { ReceiptTemplate, ReceiptTemplateKind } from './receipt-templates';
import type { RegisterInfo } from './registers';
import type { ClosureReads } from './closures';
import type { ProductEdit } from './product-edit';
import type { OrderEdit } from './order-edit';
import type { OrderPay } from './order-pay';
import type { PaymentOutcome, PaymentOutcomeQuery } from '../payment-outcomes';
import type { Cashier } from './cashier';
import type { PaymentMethodKind } from './commands';
import type { FailureClass } from '../connectivity';
import type { DisplayAdvertisement, DisplaySignalling } from './display-signalling';
import { parseDisplayAdvertisement } from '../customer-display/advertisement';

/**
 * Authentication configuration for a connector.
 * Each API has wildly different auth — JWT, API keys, OAuth, etc.
 * The connector declares what it needs and how to use it.
 */
export interface ConnectorAuth {
  /** Human-readable auth type for UI display */
  type: string;
  /** Fields required from the user to authenticate */
  fields: AuthField[];
  /** Build request headers from stored credentials */
  getHeaders: (credentials: Record<string, string>) => Record<string, string>;
  /** Optional: validate that credentials work (e.g., test API call) */
  validate?: (credentials: Record<string, string>) => Promise<boolean>;
  /**
   * Exchanges a user's email and password for a credential (token) to store and pass back to getHeaders as `token`.
   * `init.credentials` holds the till's other stored credential fields (for example a channel token); a connector that reads anything after signing in builds those reads' headers from them with its own `getHeaders`.
   * Rejects with a `SignInError`: `invalid_credentials`, `unsupported` or `failed`.
   */
  signIn?: (baseUrl: string, login: { email: string; password: string }, init?: { signal?: AbortSignal; fetch?: typeof fetch; credentials?: Record<string, string> }) => Promise<SignInResult>;
}

export interface SignInResult {
  token: string;
  /** ISO 8601, when the backend says when the token expires */
  expiresAt?: string;
  /** The store's contract capabilities (ADR-062), when the read was conclusive. */
  capabilities?: ServerCapabilities;
}

/** The highest `order.create` contract version a store's server currently accepts (ADR-062). */
export interface ServerCapabilities {
  orderCreate: number;
  /** The highest `register` contract version; absent or 0 means no register sync. 3 adds the closure approval (ADR-082); 4 adds the closure's openingFloat; 5 adds the closure's countNote. 6 is 5 in the store's money units, sent only to a store advertising `moneyUnits: 'store'`. 7 adds the closure's refundIds and heldPayments. A store may claim 7 without `moneyUnits: 'store'`. 8 adds the closure's leftOut and latePayments. */
  register?: number;
  /** False when the store cannot let another till take over an open register (ADR-078). Absent: it can, from `register` 2. A connector sets it in code; it is not read from `/tally/v1/info`. */
  registerTakeOver?: false;
  /** The highest `order.refund` version; absent or 0 means the store takes no refunds and the app hides the action (ADR-080). */
  orderRefund?: number;
  /** The highest `order.reopen` version; absent or 0 means the store cannot reopen orders and the app hides the action (ADR-090). */
  orderReopen?: number;
  /** The highest `order.update` version; a store that lists `order.reopen` lists it (ADR-090). */
  orderUpdate?: number;
  /** The highest `payment.outcomes` version. When absent, the till cannot ask the store about payments. */
  paymentOutcomes?: number;
  /** How the store rounds tax (#287). Absent: an older server, per_order + half_away_from_zero. */
  taxRounding?: TaxRounding;
  /** Whether one order may carry several payments. Absent means it may: order.create's `payments` has always been a
   * list. A WooCommerce store says false when it is on a plugin before 2.0 that does not advertise the list
   * (`order_payments_list`), or when its price decimals are fewer than its currency's, so that it rounds each payment.
   * The app offers split tender only when this is not false. */
  multiplePayments?: boolean;
  /** The store can record a finished sale's payment under another method (`TallyConnector.tenderCorrection`). Present only when the store says it can. */
  tenderCorrection?: true;
  /** The store takes an order with a returned item in it: a line with a whole quantity of -1 or less, which takes money off. Absent means it does not, and the till makes no such line. */
  returnLines?: true;
  /**
   * What the store accepts for a fee's, a shipping charge's or a custom line's tax (order.create 5, ADR-075):
   * `none` is `taxStatus: 'none'`, `classes` is a `taxClass`. Absent means neither; the UI hides what is false.
   */
  lineTax?: { none: boolean; classes: boolean };
  /**
   * Whether the store accepts an order's coupons (ADR-077). Absent means it does not: the till refuses to apply a
   * coupon. WooCommerce: true only when the woocommerce-pos plugin reports 1.9.0 or later. Other platforms report it as
   * `/tally/v1/info`'s `coupons: true` (#709).
   */
  coupons?: boolean;
  /**
   * The store's register approval threshold (ADR-082 d3), from the top level of `/tally/v1/info`. With
   * `register >= 3`, a close whose absolute cash variance is over `thresholdMinor` needs the store's approval.
   * Absent means the store sets none, and the app's own threshold applies.
   */
  registerApproval?: { thresholdMinor: number };
  /**
   * A store whose plugin signals second-device customer displays (ADR-085), from `/tally/v1/info`'s top-level
   * `customerDisplay`. Absent means no second-device display.
   */
  customerDisplay?: DisplayAdvertisement;
  /** The receipt-email version a store's `/tally/v1/info` advertises as `receiptEmail: { v: n }` (vendurepos gap 12.1b).
   * Absent means the store does not email receipts. */
  receiptEmail?: number;
  /** The platform plugin's own contract version, from `/tally/v1/info`'s top-level `pluginContract` (#1114). Absent when not sent or malformed; each connector says what a version adds. */
  pluginContract?: number;
  /** True only when the store's connector carries order.create's `cashRoundings` (ADR-094). Absent: the till never rounds a cash leg, and finalize refuses an order with entries. */
  cashRounding?: boolean;
  /** True only when the store takes a fee's or shipping charge's own tax mode as order.create's `amountIncludesTax` (vendurepos 2.10b). Absent: finalize converts every charge to the order's mode and sends no `amountIncludesTax`. */
  chargeTaxMode?: boolean;
  /** True only when the store's connector honours order.create's `taxExempt` (tax exempt per sale): the store charges no tax on the order's lines, fees or shipping. Absent: the app offers no exemption, and finalize refuses an exempt order. */
  taxExempt?: boolean;
  /** True only when the store charges no tax on a coupon's discount on a tax-exempt order (order.create `taxExempt` with `coupons`). Absent: the till refuses a coupon on an exempt sale, and finalize refuses an exempt order that carries one. */
  taxExemptCoupons?: boolean;
  /** Absent means the till never asks for or sends a reason; 'optional' sends it at 13; 'required' means the store refuses an exempt order without one; this means something only beside `taxExempt: true`. */
  taxExemptReason?: 'optional' | 'required';
  /** ADR-099 d2: the custom-line facts this server records at order.create 14; absent means none. */
  customLineFacts?: { virtual?: true; downloadable?: true };
  /** ADR-091 d6: 1 when this server accepts a fractional line quantity and the store wants fractions. Absent: quantities stay whole numbers. Only WooCommerce sets it (the store's `decimal_qty` on stock WCPOS 2.0.7+); Medusa and Vendure never do. */
  decimalQuantity?: 1;
  /** 1 when this server can be told that a payment belongs to no register session although its order names one (order.create's `noSession`), and then leaves it out of that session's expected figures while its sales total and running total keep it. Absent: the till counts such a payment in the session that completes the sale, as the server does. Medusa and Vendure read it from `/info`'s top-level `paymentWithoutSession`; no WooCommerce version declares it: WCPOS 2.0.12 drops the payment from its sales total too (ADR-107). */
  paymentWithoutSession?: 1;
  /** 1 when a payment of an `order.create` below version 17 may name another register session than the sale's (the payment's `sessionId`), and the store counts it there. Absent: only version 17 names it. Read from `/info`'s top-level `paymentSession`. */
  paymentSession?: 1;
  /** Amendment 2 R9: `'store'` when the store's `/tally/v1` wire carries money in the store's own units, from `/info`'s top-level `moneyUnits`. Absent: the wire is in ISO minor units, as before. Each connector says what it does with it. */
  moneyUnits?: 'store';
  /** True when the store serves an order-pay page that takes one order's whole payment through a web gateway (WOO-ORDER-PAY). Absent: it serves none. */
  orderPay?: true;
  /** The store gives a new order its customer's own tax ids when order.create names the customer and has no `taxIds`. Absent: it does not. A connector sets it in code; it is not read from `/tally/v1/info`. */
  customerTaxIdsCopied?: true;
  /** True only when the store counts what is left to refund on a till order's lines, from `/tally/v1/info`'s top-level `refundItemsLeft: { v: n }` (vendurepos). Absent: the till adds up the order's refunds itself. */
  refundItemsLeft?: true;
}

/** #287, ADR-071. `custom`: the till computes as when absent; that server never emits `figures_mismatch` for subtotal or tax. */
export type TaxRounding =
  | { granularity: 'per_order' | 'per_line_items' | 'per_rate_group_items'; mode: 'half_away_from_zero' | 'half_up' }
  | { granularity: 'woocommerce'; roundAtSubtotal: boolean }
  | { granularity: 'custom' };

/**
 * Resolves the capabilities to act on: a definitive fresh read always wins,
 * even a downgrade to 1; an inconclusive fresh read (`undefined`) keeps the
 * last known value. The app persists `stored` with its session, the way it
 * persists the store-settings choice, and copies the result into
 * `SyncContext.capabilities`. `finalizeOrder` treats `undefined` as 1, which
 * only happens when the value has never been read (ADR-062).
 */
export function resolveCapabilities(
  fresh: ServerCapabilities | undefined,
  stored: ServerCapabilities | undefined,
): ServerCapabilities | undefined {
  return fresh ?? stored;
}

const GRANULARITIES = ['per_order', 'per_line_items', 'per_rate_group_items'];
const MODES = ['half_away_from_zero', 'half_up'];

/**
 * Reads the `taxRounding` of `GET /tally/v1/info` (#287): a valid value comes back without
 * extra keys, and `custom` drops any `mode`. Absent gives `undefined`, the default. Core has
 * no logger, so a malformed value gives `undefined` and one reason to `warn` for the caller to log.
 */
export function parseTaxRounding(value: unknown, warn?: (reason: string) => void): TaxRounding | undefined {
  if (value === undefined) return undefined;
  const { granularity, mode, roundAtSubtotal } = (value ?? {}) as { granularity?: unknown; mode?: unknown; roundAtSubtotal?: unknown };
  if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
    if (granularity === 'custom') return { granularity };
    if (granularity === 'woocommerce' && typeof roundAtSubtotal === 'boolean') return { granularity, roundAtSubtotal };
    if (GRANULARITIES.includes(granularity as string) && MODES.includes(mode as string)) {
      return { granularity, mode } as TaxRounding;
    }
  }
  warn?.(`ignoring a malformed taxRounding, so the default applies: ${JSON.stringify(value)}`);
  return undefined;
}

/** Reads an info response's lineTax capability: { none, classes } as two booleans, or undefined when absent or malformed (with warn only when malformed). */
export function parseLineTax(value: unknown, warn?: (reason: string) => void): { none: boolean; classes: boolean } | undefined {
  if (value === undefined) return undefined;
  if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
    const { none, classes } = value as { none?: unknown; classes?: unknown };
    if (typeof none === 'boolean' && typeof classes === 'boolean') return { none, classes };
  }
  warn?.('ignoring a malformed lineTax');
  return undefined;
}

function parseRegisterApproval(value: unknown, warn?: (reason: string) => void): { thresholdMinor: number } | undefined {
  if (value === undefined) return undefined;
  if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
    const { thresholdMinor } = value as { thresholdMinor?: unknown };
    if (typeof thresholdMinor === 'number' && Number.isSafeInteger(thresholdMinor) && thresholdMinor >= 0) return { thresholdMinor };
  }
  warn?.('ignoring a malformed registerApproval');
  return undefined;
}

function parseReceiptEmail(value: unknown, warn?: (reason: string) => void): number | undefined {
  if (value === undefined) return undefined;
  const v = typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as { v?: unknown }).v : undefined;
  if (typeof v === 'number' && Number.isSafeInteger(v) && v > 0) return v;
  warn?.('ignoring a malformed receiptEmail');
  return undefined;
}

/** ADR-099 d2: an object whose only keys are `virtual` and/or `downloadable`, each `true`; `{}` is none, anything else warns. */
function parseCustomLineFacts(value: unknown, warn?: (reason: string) => void): ServerCapabilities['customLineFacts'] {
  if (value === undefined) return undefined;
  const entries = typeof value === 'object' && value !== null && !Array.isArray(value) ? Object.entries(value) : undefined;
  if (entries?.every(([key, flag]) => (key === 'virtual' || key === 'downloadable') && flag === true)) {
    return entries.length ? Object.fromEntries(entries) : undefined;
  }
  warn?.('customLineFacts: expected an object of true flags');
  return undefined;
}

const maxVersion = (list: unknown): number | undefined => {
  const valid = Array.isArray(list) ? list.filter((v): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v > 0) : [];
  return valid.length > 0 ? Math.max(...valid) : undefined;
};

/**
 * Reads a 2xx body of `GET /tally/v1/info` (ADR-062): `orderCreate` is the max of
 * `contracts["order.create"]`, or 1 when it's missing or malformed; `register` is the max of
 * `contracts.register` when valid; `taxRounding` is the top-level sibling of `contracts` (#287); malformed `lineTax` is ignored.
 * A malformed `registerApproval` is ignored (ADR-082). `coupons` is true only when the body says `coupons: true` (#709).
 * `orderRefund` is the max of `contracts["order.refund"]` when valid, otherwise absent (ADR-080).
 * `orderReopen` is the max of `contracts["order.reopen"]` when valid, otherwise absent (ADR-090).
 * `orderUpdate` is the max of `contracts["order.update"]` when valid, otherwise absent (ADR-090).
 * `paymentOutcomes` is the max of `contracts["payment.outcomes"]` when valid, otherwise absent.
 * `customerDisplay` is present only when `parseDisplayAdvertisement` accepts it; a malformed one warns (ADR-085).
 * `receiptEmail` is `v` of `receiptEmail: { v }` when `v` is a safe integer above 0; a malformed one is left out and warns.
 * `moneyUnits` is kept when it is `'store'`; a malformed value is left out and warns.
 * `paymentWithoutSession` is kept when it is exactly `1`; any other value is left out and warns (ADR-107).
 * `paymentSession` is kept when it is exactly `1`; any other value is left out and warns.
 * `pluginContract` is the top-level `pluginContract` when it is a safe integer of 1 or more; a malformed one is left out and warns (#1114).
 * `customLineFacts` is kept when its only keys are `virtual` and/or `downloadable`, each `true`; `{}` is left out, and any other value is left out and warns (ADR-099).
 * Absent `taxRounding` uses the default; a present malformed value is unknown, so settings wait.
 * A non-object body is also unknown, not a statement of the store's defaults.
 */
export function parseInfoCapabilities(body: unknown, warn?: (reason: string) => void): ServerCapabilities | undefined {
  if (body === null || Array.isArray(body) || typeof body !== 'object') {
    warn?.('non-object info body: capabilities unknown');
    return undefined;
  }
  const { contracts, taxRounding, lineTax, registerApproval, coupons, customerDisplay, receiptEmail, pluginContract, customLineFacts, moneyUnits, paymentWithoutSession, paymentSession } = body as { contracts?: Record<string, unknown> | null; taxRounding?: unknown; lineTax?: unknown; registerApproval?: unknown; coupons?: unknown; customerDisplay?: unknown; receiptEmail?: unknown; pluginContract?: unknown; customLineFacts?: unknown; moneyUnits?: unknown; paymentWithoutSession?: unknown; paymentSession?: unknown };
  const register = maxVersion(contracts?.register);
  const orderRefund = maxVersion(contracts?.['order.refund']);
  const orderReopen = maxVersion(contracts?.['order.reopen']);
  const orderUpdate = maxVersion(contracts?.['order.update']);
  const paymentOutcomes = maxVersion(contracts?.['payment.outcomes']);
  const rounding = parseTaxRounding(taxRounding);
  if (taxRounding !== undefined && rounding === undefined) {
    warn?.(`malformed taxRounding: rounding is unknown, so settings wait: ${JSON.stringify(taxRounding)}`);
    return undefined;
  }
  const parsedLineTax = parseLineTax(lineTax, warn);
  const parsed = parseRegisterApproval(registerApproval, warn);
  const display = parseDisplayAdvertisement(customerDisplay, warn);
  const emailVersion = parseReceiptEmail(receiptEmail, warn);
  const contractOk = typeof pluginContract === 'number' && Number.isSafeInteger(pluginContract) && pluginContract >= 1;
  if (pluginContract !== undefined && !contractOk) warn?.(`malformed pluginContract: ${JSON.stringify(pluginContract)}`);
  const facts = parseCustomLineFacts(customLineFacts, warn);
  if (moneyUnits !== undefined && moneyUnits !== 'store') warn?.('ignoring a malformed moneyUnits');
  if (paymentWithoutSession !== undefined && paymentWithoutSession !== 1) warn?.('ignoring a malformed paymentWithoutSession');
  if (paymentSession !== undefined && paymentSession !== 1) warn?.('ignoring a malformed paymentSession');
  return { orderCreate: maxVersion(contracts?.['order.create']) ?? 1,
    ...(moneyUnits === 'store' ? { moneyUnits } : {}),
    ...(paymentWithoutSession === 1 ? { paymentWithoutSession } : {}),
    ...(paymentSession === 1 ? { paymentSession } : {}),
    ...(orderRefund !== undefined ? { orderRefund } : {}),
    ...(orderReopen !== undefined ? { orderReopen } : {}),
    ...(orderUpdate !== undefined ? { orderUpdate } : {}),
    ...(paymentOutcomes !== undefined ? { paymentOutcomes } : {}),
    ...(register !== undefined ? { register } : {}), ...(rounding ? { taxRounding: rounding } : {}),
    ...(parsedLineTax ? { lineTax: parsedLineTax } : {}),
    ...(parsed ? { registerApproval: parsed } : {}), ...(coupons === true ? { coupons: true } : {}),
    ...(display ? { customerDisplay: display } : {}), ...(emailVersion !== undefined ? { receiptEmail: emailVersion } : {}),
    ...(contractOk ? { pluginContract } : {}), ...(facts ? { customLineFacts: facts } : {}) };
}

export interface AuthField {
  key: string;
  label: string;
  type: 'text' | 'password' | 'url';
  placeholder?: string;
  required?: boolean;
}

/**
 * Sync configuration for a collection.
 * Defines how to fetch data from the remote API and push changes back.
 *
 * @deprecated Use ReplicationAdapter instead. This interface will be removed
 * once all connectors have migrated to the RxDB replication protocol.
 */
export interface CollectionSync<T = any> {
  /** Fetch all remote IDs (for diffing against local) */
  fetchAllIds: (context: SyncContext) => Promise<RemoteIdEntry[]>;
  /** Fetch documents by IDs */
  fetchByIds: (ids: string[], context: SyncContext) => Promise<T[]>;
  /** Fetch documents modified after a given date */
  fetchModifiedAfter?: (date: string, context: SyncContext) => Promise<T[]>;
  /** Push a local change to the remote */
  push?: (doc: T, context: SyncContext) => Promise<T>;
  /** Create a new document on the remote */
  create?: (doc: Partial<T>, context: SyncContext) => Promise<T>;
  /** Delete a document on the remote */
  delete?: (id: string, context: SyncContext) => Promise<void>;
}

export interface RemoteIdEntry {
  id: string;
  dateModified?: string;
}

export interface SyncContext {
  /** Unique connector identifier (used as replication namespace) */
  connectorId: string;
  /** Base URL for the API */
  baseUrl: string;
  /** Authenticated headers */
  headers: Record<string, string>;
  /** Optional abort signal */
  signal?: AbortSignal;
  /** From `storeSettings().pricingContext`; opaque to the app; the connector prices documents with it. Never logged. */
  pricingContext?: Record<string, string>;
  /** The store's contract capabilities (ADR-062), copied from the sign-in result. */
  capabilities?: ServerCapabilities;
  /** The fetch the connector sends its requests with; defaults to globalThis.fetch. A host passes a wrapper
   * here, for example @tallyui/database meteredFetch, to count requests. Resolved per request. */
  fetch?: typeof globalThis.fetch;
}

/**
 * Schema definitions for a connector.
 * Each connector provides its own RxDB schemas that mirror its API shape.
 *
 * Each describes a server-owned, pull-replicated collection (ADR-060), so its
 * versions never transform documents: a version bump drops and resyncs.
 * `createTallyDatabase` drops the old documents, and `startReplication` resets
 * the checkpoint, so the first sync after the bump downloads the collection again.
 */
export interface ConnectorSchemas {
  products: RxJsonSchema<any>;
  // Any other collection's schema, keyed by the collection's name.
  [key: string]: RxJsonSchema<any>;
}

/**
 * Trait implementations for a connector.
 * These are the accessor functions that components program against.
 */
export interface ConnectorTraits {
  product: ProductTraits;
  customer?: CustomerTraits;
}

/** The answer to one `settleRefusedOrder` call. */
export type SettleOutcome =
  /** The order is cancelled. */
  | { kind: 'done'; status: string }
  /** It is not a waiting unpaid order any more; nothing was cancelled. `capturedMinor` is what the store holds as captured. */
  | { kind: 'changed'; status: string; capturedMinor: number;
      /** Set only by `pay`, when the store's record shows the order paid in full by money that is not in the request. */
      paid?: true }
  /** The store or this check said no. */
  | { kind: 'refused'; code: string; message: string;
      /** Set only by `pay` when the store refused the login, not the order. */
      signIn?: true;
      /** Set only by `pay` when the store answered HTTP 403: says nothing about whether the login works. */
      forbidden?: true }
  /** The store no longer has it. */
  | { kind: 'gone' }
  /** No definite answer: try again later with the same `attemptId`. */
  | { kind: 'retry'; reason: string;
      /** As on `refused`. */
      forbidden?: true };

/** Which order to settle: the store's id, the till's own order uuid, and the id of this attempt. */
export interface SettleCancelRequest { storeOrderId: string; clientOrderId: string; attemptId: string }

/** One till leg to record on the store order (#1101 slice 3): a new payment id, the till leg's method, amount and cash tendered. */
export interface SettlePayment {
  id: string; method: PaymentMethodKind; amountMinor: number; tenderedMinor?: number;
  /** The till's own method id; recorded under it only when the store lists it, else as `pos_cash`/`pos_card`. */
  methodId?: string;
}
/** Record the till's unrecorded legs on the store order a refused sale left part paid. */
export interface SettlePayRequest extends SettleCancelRequest {
  currency: string; payments: readonly SettlePayment[];
  /** Set for an order that was on its pay page: while a gateway payment on it is under way, answer `retry` and record nothing. */
  waitForGateway?: true;
}
/** `recorded`: the ids in `payments` the store holds as captured when the call ends, in request order. */
export interface SettlePayResult { outcome: SettleOutcome; recorded: readonly string[] }

/** One till leg to take off the store order (#1101 slice 4): its store payment id and the void's command id, kept across repeats of an attempt.
 * `amountMinor` is the till leg's amount in minor units, which the connector checks against the store row. */
export interface SettleReverseLeg { paymentId: string; commandId: string; amountMinor: number }
/** Void the till's recorded legs on the store order a refused sale left part paid, then cancel it. */
export interface SettleReverseRequest extends SettleCancelRequest { legs: readonly SettleReverseLeg[] }
/** `voided`: the request's payment ids the store holds as voided when the call ends, in request order. */
export interface SettleReverseResult { outcome: SettleOutcome; voided: readonly string[] }

/** Settlement of an order the store created before it refused the sale. */
export interface RefusedOrderSettlement {
  cancel?: (context: SyncContext, request: SettleCancelRequest) => Promise<SettleOutcome>;
  /**
   * Records the till's unrecorded legs, money the customer already paid at the till, on a part-paid store order: no new
   * money is taken. `done` means every payment is recorded and the order reads `completed`; `changed` means nothing was
   * sent because the store's figures or status do not match; `gone` comes only from the uuid resolver's 404; `retry`
   * means no definite answer: send again with the same `attemptId` and payment ids.
   */
  pay?: (context: SyncContext, request: SettlePayRequest) => Promise<SettlePayResult>;
  /**
   * No money moves: the cashier hands it back. `voided` lists the legs the store holds as voided when the call ends.
   * `done`: every leg is voided and the order reads `cancelled`.
   * `changed`: the store shows money or a status the till does not hold, so nothing more was sent.
   * `refused`: the store refused this step, or answered in a way that is not a usable ledger answer (as for `cancel` and `pay`).
   * The order is not cancelled. A refused void always stops the run before any cancel is sent.
   * `gone`: only from the uuid resolver's 404.
   * `retry`: no definite answer. Send again with the same `attemptId` and command ids.
   */
  reverse?: (context: SyncContext, request: SettleReverseRequest) => Promise<SettleReverseResult>;
}

/** One payment of a finished sale to record under another method. */
export interface TenderCorrectionRequest {
  storeOrderId: string; clientOrderId: string;
  /** The store's id of the payment to change. */
  paymentId: string;
  /** Kept across repeats of one change. */
  commandId: string;
  /** The store's id of the method to record it under. */
  methodId: string;
  /** What the till holds for this payment; a store row that differs is never changed. */
  amountMinor: number; currency: string;
  /** Look only: never sends. */
  only?: 'read';
}
/** The answer to one `tenderCorrection` call. */
export type TenderCorrectionOutcome =
  /** The store's record shows the payment under `methodId`; `paymentId` is the payment that now stands. */
  | { kind: 'done'; paymentId: string; methodId: string }
  /** Only for `only: 'read'`: the store's record does not show the change. */
  | { kind: 'absent' }
  /** The store or this check said no; this call changed nothing. */
  | { kind: 'refused'; code: string; message: string; reason?: string;
      /** The store's payments could not be read, so this says nothing about an earlier request. */
      unread?: true }
  /** The store no longer has the order. */
  | { kind: 'gone' }
  /** No definite answer. `sent: false`: this call changed nothing. `sent: true`: the store may have made the change. */
  | { kind: 'retry'; reason: string; sent: boolean };

/** The store's own time, as `TallyConnector.storeClock` reads it. */
export interface StoreClock {
  /** ISO 8601 with a zone. */
  at: string;
  /** The store refuses a time more than 24 hours ahead of its own. */
  refusesAhead?: true;
}

/**
 * The main connector interface.
 * Each backend (WooCommerce, Medusa, Vendure, etc.) implements this.
 */
export interface TallyConnector {
  /** True when the store's live order-line totals shrink as units are returned while `quantity` stays the sold quantity (Medusa). The refund form then refuses a partial refund of a line without `soldTotalMinor`/`soldTaxMinor`. Absent: line totals are as sold. */
  lineTotalsShrinkOnReturn?: boolean;
  /** True when the store turns each discounted order line into its own taxed row and rounds each taxed row once (Vendure, ADR-048). The till's rounding tolerance then also counts the order's discounted lines. Absent: discounts are not separate taxed rows. */
  discountsAreTaxedRows?: boolean;
  /** Unique identifier for this connector */
  id: string;
  /** Human-readable name */
  name: string;
  /** Description of the backend this connects to */
  description: string;
  /** Icon or logo URL */
  icon?: string;

  /** Authentication configuration */
  auth: ConnectorAuth;

  /** RxDB schemas for each collection */
  schemas: ConnectorSchemas;

  /** Trait implementations — how to extract standard data from connector-specific docs */
  traits: ConnectorTraits;

  /**
   * @deprecated Use `replication` instead.
   * Sync configuration for each collection (legacy pull-based sync).
   */
  sync: {
    products: CollectionSync;
    [key: string]: CollectionSync;
  };

  /** Replication adapters for each collection (RxDB replication protocol) */
  replication?: {
    products?: ReplicationAdapter<any>;
    [key: string]: ReplicationAdapter<any> | undefined;
  };

  /** Periodic re-reads of state that replication misses (ADR-060) */
  reconcile?: {
    stock?: StockReconcileAdapter;
    ids?: IdReconcileAdapter;
    prices?: FingerprintReconcileAdapter;
    /** Prices the backend calculates for the sales context (price lists, sale dates), which change without a timestamp bump. */
    calculatedPrices?: FingerprintReconcileAdapter;
    /** The daily catalogue check (#248): refetches what differs, deletes only with proof. */
    catalogue?: CatalogueReconcileAdapter;
    /**
     * The coupons' only source (ADR-077 amendment 2): a catalogue reconcile over the coupon listing, whose
     * fingerprint carries the usage that never moves the modified time. Optional: a connector without it has no
     * coupons, and the coupons feature is gated on it.
     */
    coupons?: CatalogueReconcileAdapter;
  };

  /**
   * Reads the store's own settings (TV4): currency, tax inclusivity, tax
   * rates and a connector-specific pricing context. Read once after
   * sign-in; the app feeds all three consumers from the result. Read-only,
   * never writes to the store (ADR-048).
   */
  storeSettings?: (context: SyncContext, choice?: StoreSettingsChoice) => Promise<StoreSettings>;

  /**
   * Called by the app with the settings it adopts: the ones it shows and prices with, after it drops any stale read
   * (`useStoreSettings` calls it in the commit that returns those settings as `ready`, and not while the host holds older ones). A connector that keeps state built
   * from settings (Medusa's tax-override index) rebuilds it here, so a read the app dropped never changes how a
   * sale is taxed (#2380). Optional; a connector without such state leaves it out.
   */
  adoptStoreSettings?: (settings: StoreSettings) => void;

  /**
   * Re-reads the store's contract capabilities (ADR-062) for a session
   * restored without signing in again — otherwise a restored session would
   * block discounts until the cashier signed in again. `undefined` means
   * the read was inconclusive (offline or a server error), not version 1;
   * see `resolveCapabilities`.
   * It may throw when the store refuses the read. Medusa throws `SignInError` (`invalid_credentials`) for a 401; its
   * 403 gives `undefined`. Vendure throws `ConnectorUnauthorizedError` only once its sign-in probe settles the
   * cause: `status: 401` when the session is signed out, `status: 403` when a signed-in administrator has none of
   * the permissions the capability route accepts (`TallyPosSell` or `CreateOrder`); a probe that fails gives `undefined`. Branch on the error's `code` (only
   * `unauthorized` or `invalid_credentials` means sign in again), never on its class.
   */
  capabilities?: (context: SyncContext) => Promise<ServerCapabilities | undefined>;
  /**
   * The payment methods the till may offer, in the order it shows them (v2 parity A2). Read-only, never writes to
   * the store. `undefined` when the connector has none of its own: the till offers `defaultPaymentMethods()`.
   */
  paymentMethods?: (context: SyncContext) => Promise<PaymentMethodDescriptor[]>;
  /**
   * Shipping methods in the store's own order. Online only and read-only. Returns `[]` when the store has none.
   * Rejects when the store cannot be read so the app can keep the list it has. When the connector has no such
   * list, this is `undefined` and the till's shipping form shows no select.
   */
  shippingMethods?: (context: SyncContext) => Promise<ShippingMethodOption[]>;
  /**
   * The store's print templates of one kind (default `receipt`), in the store's own order: online only, read-only.
   * Only templates the till can render are returned; `[]` when the store has none. `undefined` when the connector
   * has no store templates (the till keeps its built-in layouts).
   */
  receiptTemplates?: (context: SyncContext, kind?: ReceiptTemplateKind) => Promise<ReceiptTemplate[]>;
  /**
   * Customer search: online only. An empty or whitespace query may list a first page of the store's customers
   * (recent ones, or in the store's own picker order); a connector that cannot list them returns `[]`.
   * `undefined` when the connector has no customer support.
   */
  searchCustomers?: (context: SyncContext, query: string, options?: { limit?: number; sort?: CustomerSort }) => Promise<Customer[]>;
  /**
   * A page of a customer search, with the store's count of all matches: online only. The query and `limit` mean what
   * they mean for `searchCustomers`; `page` is 1-based (default 1). `undefined` when the connector can't page or count.
   */
  searchCustomersPage?: (context: SyncContext, query: string, options?: { limit?: number; page?: number; sort?: CustomerSort }) => Promise<CustomerPage>;
  /**
   * A page of the people who may work a till at this store: online only. An empty or whitespace query lists the first
   * page; `page` is 1-based (default 1). `undefined` when the connector cannot list them, and an app then shows no
   * cashier search.
   */
  searchCashiers?: (context: SyncContext, query: string, options?: { limit?: number; page?: number }) => Promise<StoreCashierPage>;
  /**
   * The fields customer search sorts by, each in both directions, with and without a query. If absent or empty,
   * the connector ignores `sort` and an app shows no sort. Without `sort`, the store's own order stands as before.
   */
  customerSorts?: readonly CustomerSortField[];
  /** Customer creation: online only; `undefined` when the connector has no customer support. */
  createCustomer?: (context: SyncContext, input: CustomerInput) => Promise<Customer>;
  /**
   * Customer edit: online only; resolves the customer as the store now has it. Rejects with
   * `ConnectorUnauthorizedError` for credentials and `CustomerServiceError` (`invalid` for a refused patch or an id
   * the store does not have, `server` or `network` otherwise). `undefined` when the connector can't edit customers.
   * `CustomerTaxIdsChangedError` gives the tax IDs now stored when unseen or changed numbers prevent a save.
   */
  updateCustomer?: (context: SyncContext, id: string, patch: CustomerPatch) => Promise<Customer>;
  /** Customer lookup: online only; `undefined` when the connector has no customer support. */
  getCustomer?: (context: SyncContext, id: string) => Promise<Customer | null>;
  /**
   * Emails the receipt of an order the store already has: online only, and **not idempotent** (each call sends one
   * email, so an app never retries it on its own after a timeout). `orderId` is the store's id from the order-create
   * result (`serverRefs.orderId`). `options.saveToBilling` also stores the address on the order's billing email where
   * the platform supports it. Rejects with `ConnectorUnauthorizedError` for credentials and `CustomerServiceError`
   * (`invalid` for a refused order or address, `server` or `network` otherwise). `undefined` when the connector can't
   * email receipts.
   */
  emailReceipt?: (context: SyncContext, orderId: string, email: string, options?: { saveToBilling?: boolean }) => Promise<void>;
  /**
   * The store's orders, newest first unless a listed `sort` is given, one page per call (ADR-081): online only, read-only. Rejects as `emailReceipt`
   * does (`ConnectorUnauthorizedError` for credentials; a connector's own errors otherwise, e.g. `CustomerServiceError`).
   * It rejects with `UnsupportedOrderFilterError` for a filter field outside `orderFilters`, and with `UnsupportedOrderSortError`
   * for a `sort` outside `orderSorts`; passing `orderSorts` as `assertOrderFiltersSupported`'s third argument gives that.
   * `undefined` when the connector has no order history.
   */
  listOrders?: (context: SyncContext, query?: ListOrdersQuery) => Promise<StoreOrderPage>;
  /** The ListOrdersQuery filter fields listOrders honours. Absent or empty: none; listOrders refuses any filter field. */
  orderFilters?: readonly OrderFilterField[];
  /** The ListOrdersQuery sorts listOrders honours, each key with each direction it serves together with every filter and search listOrders accepts. Absent or empty: none; listOrders refuses any sort and a UI shows no sort control. */
  orderSorts?: readonly OrderSort[];
  /**
   * The given orders by store id (ADR-081), in the order asked. An id the store does not have is left out and never named.
   * With `onUnreadable`, an order the store sent but the connector cannot read is left out and its id is passed to
   * the callback. Without it the call rejects. An answer that is not an order answer at all (a maintenance page), or an
   * unreadable order that cannot be matched to a requested id, rejects either way. Online only, read-only. Otherwise rejects as `listOrders`.
   * `undefined` when the connector has no order history.
   */
  getOrders?: (context: SyncContext, ids: readonly string[], options?: { onUnreadable?: (id: string) => void }) => Promise<StoreOrder[]>;
  /**
   * Settles an order the store created before it refused the sale: online only, never through the outbox. `cancel`
   * cancels it only when the store's own current record shows nothing paid; `pay` records the till's unrecorded legs
   * only when the store's due is exactly their sum. `attemptId` identifies one attempt and is
   * sent again unchanged until a definite answer; `retry` means no definite answer. Rejects with
   * `ConnectorUnauthorizedError` for credentials. `undefined` when the connector can't settle refused orders.
   */
  settleRefusedOrder?: RefusedOrderSettlement;
  /**
   * Records a finished sale's payment under another method; no money moves. Online only, never through the outbox.
   * Rejects with `ConnectorUnauthorizedError` when the store refuses the login, and then this call changed nothing.
   * `undefined` when the connector can't.
   */
  tenderCorrection?: (context: SyncContext, request: TenderCorrectionRequest) => Promise<TenderCorrectionOutcome>;
  /**
   * The store's refunds, newest first, one page per call, dated by when each was made (ADR-081 decision 7): online only,
   * read-only. Rejects as `listOrders` does; a `dateRange` end that is not a UTC instant ending in Z is a TypeError
   * (`assertOrderDateRange`); a store that cannot serve dated refunds rejects with `StoreRefundsUnsupportedError`.
   * `undefined` when the connector has no dated refunds: the app keeps counting refunds on their order's day.
   */
  listRefunds?: (context: SyncContext, query?: ListRefundsQuery) => Promise<StoreRefundPage>;
  /**
   * The store's register directory (v2 parity A4): online only, read-only. Rejects with `ConnectorUnauthorizedError`
   * for credentials; a connector's own errors otherwise. `undefined` when the connector has no register directory.
   */
  listRegisters?: (context: SyncContext) => Promise<RegisterInfo[]>;
  /**
   * One register's counters with both running totals, for a register `listRegisters` gave without them: online only,
   * read-only, and it can take several requests. Resolves to `undefined` when the totals may not be taken, a failed read
   * included; rejects only with `ConnectorUnauthorizedError`. `undefined` when the connector has no such read.
   */
  registerTotals?: (context: SyncContext, registerId: string) => Promise<RegisterInfo['counters'] | undefined>;
  /**
   * The store's own time, for the clock check when a register is opened: online only. Resolves to `undefined` when the
   * store gives no time that can be used; never rejects. `undefined` when the connector has no such read.
   */
  storeClock?: (context: SyncContext) => Promise<StoreClock | undefined>;
  /** The store's Z closures (ADR-093): online only. `undefined` when the connector has none: the app hides its server-closure features. */
  closures?: ClosureReads;
  /**
   * Edits one product or variant in place, one field per call, refusing a conflict (ADR-095). Online only; never writes a replicated collection.
   * `undefined` when the connector cannot edit products: the products screen stays read-only.
   */
  productEdit?: ProductEdit;
  /**
   * Edits one stored order's fields, one per call, refusing a conflict (ADR-100). Online only; never queued and never forced.
   * `undefined`: the app shows no Edit tab.
   */
  orderEdit?: OrderEdit;
  /**
   * Reads whether the store's order-pay page can take one order's whole payment, with the page and its web gateways
   * (WOO-ORDER-PAY). Online only, read-only. `undefined`: the store has no such page.
   */
  orderPay?: OrderPay;
  /**
   * Reads outcomes for at most 50 payments, online only. Never starts a capture or releases a hold.
   * Rejects with `ConnectorUnauthorizedError` for refused credentials. `undefined` when the connector cannot ask.
   */
  paymentOutcomes?: (context: SyncContext, payments: readonly PaymentOutcomeQuery[]) => Promise<PaymentOutcome[]>;
  /**
   * The signed-in cashier and their neutral POS permissions (v2 parity A12), mapped from the platform's own roles or
   * capabilities. Read-only. `null` when the connector has no cashier to describe; `undefined` (no method) when the
   * connector has no permission model: the till then allows everything, as before (`can` in `@tallyui/pos`).
   * Permission names outside `CashierPermission` are dropped by `useCashier` (`cashierPermissions`).
   */
  cashier?: (context: SyncContext) => Promise<Cashier | null>;
  /**
   * Maps one of this connector's request failures (pull, push, reconcile, online calls) to a connectivity verdict or
   * its own update-required refusal (v2 parity A6). Synchronous and pure. `null` when the failure says nothing about
   * connectivity (a validation refusal). `undefined` (no method) uses `neutralFailureClass`, which a connector's own
   * method may also call for the failures it does not map.
   */
  classifyFailure?: (error: unknown) => FailureClass;
  /**
   * Signalling for a customer display on a second device (ADR-085 d2). Absent means no second-device display; the
   * same-device display still works.
   */
  displaySignalling?: DisplaySignalling;
}
