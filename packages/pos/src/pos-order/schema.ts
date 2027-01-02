import { addRxPlugin, type MigrationStrategies, type RxJsonSchema } from 'rxdb';
import { RxDBMigrationSchemaPlugin } from 'rxdb/plugins/migration-schema';
import { DEFAULT_TAX_ROUNDING } from '../tax/exact';
import { contentVersion } from './command';
import { markOtherSession } from './other-session';
import type { PosOrder } from './types';

/**
 * Version 1 adds the optional `sessionId` (ADR-032); nothing else changed from version 0.
 * Version 2 adds three optional fields and changes nothing else: `lateSessionId` (ADR-032, late
 * sale), and ADR-065's `display` and `taxByRate`, declared ahead of the job that writes them so a
 * till migrates once. Create the collection with `posOrderCollection()`, never with this schema
 * alone: RxDB refuses a version above 0 without its migration strategies.
 * Version 3 adds an index on `sessionId` (with its `maxLength`), and the optional `sentVersion` and `downgradedFrom` (the outbox's version fallback), and changes nothing else.
 * Version 4 adds the optional `localWarnings` and `serverFailures` (the outbox's stuck clock start, latest reason and
 * isolation, restored when an outbox starts), and changes nothing else.
 * Version 5 lets `sentVersion` and `downgradedFrom` be 4 (order.create version 4, #286), and changes nothing else. Its
 * migration sets a row's missing `sentVersion` to its content version, the version any earlier attempt went out at.
 * Like version 4 (ADR-069), it is one-way: an older build shows no orders.
 * Version 6 adds `taxRounding`, the strategy the sale's figures were computed with (#287; never sent), and changes
 * nothing else. Its migration sets it on every older row. It is one-way like version 5.
 * Version 7 adds `saleId`, the sale order's id (ADR-072; never sent), and changes nothing else. Its migration is the
 * identity: older orders have no `saleId`. It is one-way like version 6.
 * Version 8 adds fees, shipping, custom lines (ADR-075) and the woocommerce tax rounding (ADR-076), and changes nothing else.
 * It also stores the WooCommerce 6dp net (`netMicros`) under the woocommerce rounding (ADR-076 amendment).
 * Its migration is the identity. It is one-way like version 7.
 * Version 9 adds the order's `coupons` and the receipt's `display.coupons` (ADR-077 d2), and a line's `attributes` (#495)
 * and `regularUnitPriceMinor` (ADR-077 d2), and `reopenedAt`: when a refused order was reopened as a parked sale (ADR-077 d4b), and lets `sentVersion` and `downgradedFrom` be 6 (order.create version 6, ADR-077 d4), and changes nothing else.
 * `finalizeOrder` writes a line's `attributes`; the order.create envelope sends them when its base payload is version 6 (wire versions 6 to 9).
 * Its migration is the identity. It is one-way like version 8.
 * Version 10 adds a line's `anyAttributes` (#495 c/d) and changes nothing else. Its migration is the identity. It is one-way like version 9.
 * Version 11 lets `sentVersion` and `downgradedFrom` be 7 (order.create version 7, ADR-083), and changes nothing else. Its migration is the identity. It is one-way like version 10.
 * Version 12 adds the order's `taxAddress` and the customer's `billing` and `shipping` (#722), and lets `sentVersion` and
 * `downgradedFrom` be 8 (order.create version 8), and changes nothing else. Its migration is the identity. It is one-way like version 11.
 * Version 13 adds a store-priced coupon's `lines` (#790) and lets `sentVersion` and `downgradedFrom` be 9 (order.create version 9), and changes nothing else. Its migration is the identity. It is one-way like version 12.
 * Version 14 adds a reopened sale's store ids (ADR-090 decision 5): the order's `storeOrderId` and `baseRevision`, a line's, fee's and shipping line's `storeLineId`, and a payment's `storePaymentId`, and changes nothing else. Its migration is the identity. It is one-way like version 13.
 * Version 15 lets `baseRevision` be 128 characters (a store revision is an opaque token; WooCommerce's is 71) and adds `refundDueMinor`, what the store owes back on a reopened sale paid beyond its new total (ADR-090), and changes nothing else. Its migration is the identity. It is one-way like version 14.
 * Version 16 adds a payment's optional methodId (ruling A, 2026-11-18) and lets sentVersion and downgradedFrom be 10 (order.create version 10), and changes nothing else. Its migration is the identity. It is one-way like version 15.
 * Version 17 lets sentVersion and downgradedFrom be 11 (order.create version 11, ADR-086 d2 amended 2026-11-19), and changes nothing else. Its migration is the identity. It is one-way like version 16.
 * Version 18 adds the customer's `taxIds`, the order's `meta`, a line's `catalogueSku` and `attentionHandledFor` (ADR-092), and lets sentVersion and downgradedFrom be 12 (order.create version 12), and changes nothing else. Its migration is the identity. It is one-way like version 17.
 * Version 19 adds a store-priced coupon's `carried` flag and its lines' `amountMinor` (a coupon the store refused at send, carried at the amount charged), and the order's `countedInClosureOf`, and changes nothing else. Its migration is the identity. It is one-way like version 18.
 * Version 20 adds a payment's optional `takenAt`, the instant the till recorded the leg; identity migration, one-way like version 19.
 * Version 21 adds the order's optional `cashRoundings` (ADR-094); identity migration, one-way like version 20.
 * Version 22 adds the order's optional `storeSettlement`, the till's settlement of a refused sale's store order (#1101);
 * identity migration, one-way like version 21.
 * Version 23 adds a fee's and shipping line's optional `entered`, the cashier's own-mode amount for a `chargeTaxMode` store (vendurepos 2.10b); identity migration, one-way like version 22.
 * `entered` is kept whenever the mode differs, and `sent` marks one sent to a `chargeTaxMode` store (#1391).
 * Version 24 adds the order's optional `taxExempt` and the taxed twin's `taxedRates` on lines and `taxedEntry` on fees and shipping for reopen; identity migration, one-way like version 23.
 * Version 25 adds the order's optional `taxExemptReason` (staff-only, order.create 13) and lets sentVersion and downgradedFrom be 13; identity migration, one-way like version 24.
 * Version 26 adds a custom line's virtual and downloadable (ADR-099); identity migration, one-way like version 25.
 * Version 27 adds a payment's optional captureMode and paymentIntentId (desk ruling A, server card legs); identity migration, one-way like version 26.
 * Version 28 adds the order's optional, indexed toCheckSessionId, the open session a late uncertain card answer was carried to (#1741 ruling 2, to-check part B; never sent); identity migration, one-way like version 27.
 * Version 29 adds a payment's optional paidBackMinor and paidBackKind, the till's pay-back on a reopened unknown_variant sale (uvp, desk ruling 5 Dec 2026; never sent); identity migration, one-way like version 28.
 * Version 30 adds a payment's optional holdCancelledMinor, the provider-confirmed hold cancellation on a reopened sale (never sent); identity migration, one-way like version 29.
 * Version 32 lets a line's quantity be a fraction on the 10^-6 grid (ADR-091; the > 0 and grid checks are core's shape check and the builder's) and lets sentVersion and downgradedFrom be 16 (order.create version 16); identity migration, one-way like version 31.
 * Version 33 lets sentVersion and downgradedFrom be 17 (payment sessions); identity migration, one-way like version 32.
 * Version 34 adds optional releasedPayments; identity migration, one-way like version 31.
 * Version 35 adds optional paymentOutcomes and the optional, indexed captureChangedAt; identity migration, one-way like version 31.
 * Version 36 adds the customer's optional taxIdSource; identity migration, one-way like version 31.
 * Version 37 adds a payment's optional noSessionRegisterId and the order's optional, indexed noSessionTakenAt; identity migration, one-way like version 31.
 * Version 38 adds a payment's optional sentWithoutSession and soldInSessionIds; identity migration, one-way like version 31.
 * Version 39 adds the order's optional sendAt; identity migration, one-way like version 31.
 * Version 40 adds the order's optional, indexed otherSessionTakenAt; its migration sets it on every order holding another session's payment and changes nothing else, one-way like version 31.
 */
/** A customer's address on an order (#722, OrderAddress): ten optional strings. */
const orderAddressSchema = { type: 'object', additionalProperties: false, properties: {
  firstName: { type: 'string' }, lastName: { type: 'string' }, company: { type: 'string' }, address1: { type: 'string' },
  address2: { type: 'string' }, city: { type: 'string' }, state: { type: 'string' }, postcode: { type: 'string' },
  country: { type: 'string' }, phone: { type: 'string' },
} } as const;

export const posOrderSchema: RxJsonSchema<PosOrder> = {
  version: 40, primaryKey: 'id', type: 'object', additionalProperties: false,
  properties: {
    id: { type: 'string', maxLength: 36 },
    saleId: { type: 'string', maxLength: 36 },
    storeOrderId: { type: 'string', minLength: 1, maxLength: 64 },
    baseRevision: { type: 'string', minLength: 1, maxLength: 128 },
    commandId: { type: 'string', maxLength: 36 },
    createdAt: { type: 'string', maxLength: 40 },
    sendAt: { type: 'string', maxLength: 40 },
    updatedAt: { type: 'string' },
    reopenedAt: { type: 'string', maxLength: 40 },
    attentionHandledFor: { type: 'string', maxLength: 36 },
    storeSettlement: { type: 'object', additionalProperties: false, properties: {
      kind: { type: 'string', enum: ['cancel', 'pay', 'reverse'] },
      state: { type: 'string', enum: ['sending', 'done', 'changed', 'refused', 'gone'] },
      attemptId: { type: 'string', maxLength: 36 }, at: { type: 'string', maxLength: 40 },
      storeStatus: { type: 'string' }, capturedMinor: { type: 'integer' }, code: { type: 'string' }, message: { type: 'string' },
      payments: { type: 'array', items: { type: 'object', additionalProperties: false, properties: {
        id: { type: 'string', maxLength: 36 }, method: { type: 'string' }, amountMinor: { type: 'integer' },
        tenderedMinor: { type: 'integer' }, done: { type: 'boolean' } }, required: ['id', 'method', 'amountMinor'] } },
      closeId: { type: 'string', maxLength: 36 },
      legs: { type: 'array', items: { type: 'object', additionalProperties: false, properties: {
        paymentId: { type: 'string', maxLength: 36 }, commandId: { type: 'string', maxLength: 36 }, done: { type: 'boolean' } },
      required: ['paymentId', 'commandId'] } },
    }, required: ['kind', 'state', 'attemptId', 'at'] },
    currency: { type: 'string' },
    pricesIncludeTax: { type: 'boolean' },
    subtotalMinor: { type: 'integer' }, discountMinor: { type: 'integer' },
    taxMinor: { type: 'integer' }, totalMinor: { type: 'integer' }, refundDueMinor: { type: 'integer', minimum: 0 },
    syncStatus: { type: 'string', enum: ['pending', 'applied', 'rejected'], maxLength: 10 },
    note: { type: 'string' }, meta: { type: 'array', items: { type: 'object', additionalProperties: false, properties: {
      key: { type: 'string' }, value: { type: 'string' } }, required: ['key', 'value'] } },
    registerId: { type: 'string' }, sessionId: { type: 'string', maxLength: 36 }, cashierRef: { type: 'string' },
    cashierCheckId: { type: 'string', minLength: 1, maxLength: 255 },
    countedInClosureOf: { type: 'string', maxLength: 36 },
    toCheckSessionId: { type: 'string', maxLength: 36 },
    coupons: { type: 'array', items: { type: 'object', additionalProperties: false, properties: {
      code: { type: 'string', minLength: 1, maxLength: 255 }, couponId: { type: 'string', minLength: 1, maxLength: 64 },
      discountMinor: { type: 'integer', minimum: 0 }, discountTaxMinor: { type: 'integer', minimum: 0 },
      carried: { type: 'boolean', enum: [true] },
      lines: { type: 'array', items: { type: 'object', additionalProperties: false, properties: {
        lineId: { type: 'string', minLength: 1, maxLength: 36 }, discountMinor: { type: 'integer', minimum: 0 },
        discountTaxMinor: { type: 'integer', minimum: 0 },
        amountMinor: { type: 'integer', minimum: 0 },
      }, required: ['lineId', 'discountMinor', 'discountTaxMinor'] } },
    }, required: ['code', 'couponId', 'discountMinor', 'discountTaxMinor'] } },
    lines: { type: 'array', items: {
      type: 'object', properties: {
        id: { type: 'string', maxLength: 36 }, productId: { type: 'string' }, variantId: { type: 'string' },
        storeLineId: { type: 'string', minLength: 1, maxLength: 64 },
        name: { type: 'string' }, sku: { type: 'string' }, catalogueSku: { type: 'string' }, quantity: { type: 'number' },
        taxStatus: { type: 'string', enum: ['taxable', 'none'] },
        custom: { type: 'object', additionalProperties: false, properties: {
          name: { type: 'string', minLength: 1, maxLength: 255 }, sku: { type: 'string', maxLength: 64 },
          taxClass: { type: 'string', maxLength: 64 }, taxStatus: { type: 'string', enum: ['taxable', 'none'] },
          virtual: { type: 'boolean', enum: [true] }, downloadable: { type: 'boolean', enum: [true] },
        }, required: ['name', 'taxStatus'] },
        unitPriceMinor: { type: 'integer' }, discountMinor: { type: 'integer' }, netMinor: { type: 'integer' },
        attributes: { type: 'object', additionalProperties: { type: 'string' } },
        anyAttributes: { type: 'array', items: { type: 'string', minLength: 1, maxLength: 255 } },
        regularUnitPriceMinor: { type: 'integer' },
        netMicros: { type: 'string', pattern: '^-?[0-9]{1,24}$', maxLength: 25 },
        taxLines: { type: 'array', items: {
          type: 'object', properties: { code: { type: 'string' }, ratePpm: { type: 'integer' }, taxMicros: { type: 'string' } },
          required: ['ratePpm', 'taxMicros'],
        } },
        taxedRates: { type: 'array', items: { type: 'object', additionalProperties: false, properties: {
          code: { type: 'string' }, ratePpm: { type: 'integer', minimum: 0 },
        }, required: ['ratePpm'] } },
      },
      required: ['id', 'productId', 'name', 'sku', 'quantity', 'unitPriceMinor', 'discountMinor', 'netMinor', 'taxLines'],
    } },
    fees: { type: 'array', items: { type: 'object', additionalProperties: false, properties: {
      taxedEntry: { type: 'object', additionalProperties: false, properties: {
        amountMinor: { type: 'integer', minimum: 0 }, amountIncludesTax: { type: 'boolean' },
      }, required: ['amountMinor', 'amountIncludesTax'] },
      entered: { type: 'object', additionalProperties: false, properties: {
        amountMinor: { type: 'integer', minimum: 0 }, amountIncludesTax: { type: 'boolean' },
        sent: { type: 'boolean', enum: [true] },
      }, required: ['amountMinor', 'amountIncludesTax'] },
      storeLineId: { type: 'string', minLength: 1, maxLength: 64 },
      id: { type: 'string', maxLength: 36 }, name: { type: 'string', minLength: 1, maxLength: 255 },
      amountMinor: { type: 'integer', minimum: 0 }, taxClass: { type: 'string', maxLength: 64 },
      taxStatus: { type: 'string', enum: ['taxable', 'none'] }, netMinor: { type: 'integer' }, taxMicros: { type: 'string' },
      netMicros: { type: 'string', pattern: '^-?[0-9]{1,24}$', maxLength: 25 }, totalMinor: { type: 'integer' },
      taxLines: { type: 'array', items: { type: 'object', additionalProperties: false, properties: {
        code: { type: 'string', maxLength: 255 }, ratePpm: { type: 'integer' }, taxMicros: { type: 'string' },
        rateId: { type: 'integer' }, compound: { type: 'boolean' },
      }, required: ['ratePpm', 'taxMicros'] } },
    }, required: ['id', 'name', 'amountMinor', 'taxStatus', 'taxLines', 'netMinor', 'taxMicros'] } },
    shipping: { type: 'array', items: { type: 'object', additionalProperties: false, properties: {
      taxedEntry: { type: 'object', additionalProperties: false, properties: {
        amountMinor: { type: 'integer', minimum: 0 }, amountIncludesTax: { type: 'boolean' },
      }, required: ['amountMinor', 'amountIncludesTax'] },
      entered: { type: 'object', additionalProperties: false, properties: {
        amountMinor: { type: 'integer', minimum: 0 }, amountIncludesTax: { type: 'boolean' },
        sent: { type: 'boolean', enum: [true] },
      }, required: ['amountMinor', 'amountIncludesTax'] },
      storeLineId: { type: 'string', minLength: 1, maxLength: 64 },
      id: { type: 'string', maxLength: 36 }, name: { type: 'string', minLength: 1, maxLength: 255 },
      methodId: { type: 'string', maxLength: 64 }, amountMinor: { type: 'integer', minimum: 0 }, taxClass: { type: 'string', maxLength: 64 },
      taxStatus: { type: 'string', enum: ['taxable', 'none'] }, netMinor: { type: 'integer' }, taxMicros: { type: 'string' },
      netMicros: { type: 'string', pattern: '^-?[0-9]{1,24}$', maxLength: 25 }, totalMinor: { type: 'integer' },
      taxLines: { type: 'array', items: { type: 'object', additionalProperties: false, properties: {
        code: { type: 'string', maxLength: 255 }, ratePpm: { type: 'integer' }, taxMicros: { type: 'string' },
        rateId: { type: 'integer' }, compound: { type: 'boolean' },
      }, required: ['ratePpm', 'taxMicros'] } },
    }, required: ['id', 'name', 'amountMinor', 'taxStatus', 'taxLines', 'netMinor', 'taxMicros'] } },
    payments: { type: 'array', items: {
      type: 'object', properties: {
        id: { type: 'string', maxLength: 36 }, method: { type: 'string', enum: ['cash', 'external'] },
        methodId: { type: 'string', minLength: 1, maxLength: 64 },
        storePaymentId: { type: 'string', minLength: 1, maxLength: 64 },
        amountMinor: { type: 'integer' }, tenderedMinor: { type: 'integer' }, changeMinor: { type: 'integer' }, reference: { type: 'string' },
        paidBackMinor: { type: 'integer', minimum: 1 }, paidBackKind: { type: 'string', enum: ['cash_returned', 'terminal_refund_owed'] },
        holdCancelledMinor: { type: 'integer', minimum: 1 },
        captureMode: { type: 'string', minLength: 1, maxLength: 32 }, paymentIntentId: { type: 'string', minLength: 1, maxLength: 255 },
        takenAt: { type: 'string', maxLength: 40 }, noSessionRegisterId: { type: 'string' }, sentWithoutSession: { type: 'boolean' }, soldInSessionIds: { type: 'array', items: { type: 'string' } },
      }, required: ['id', 'method', 'amountMinor'],
    } },
    taxExempt: { type: 'boolean', enum: [true] },
    taxExemptReason: { type: 'object', additionalProperties: false, properties: {
      text: { type: 'string' }, certificateId: { type: 'string' } }, required: ['text'] },
    cashRoundings: { type: 'array', items: { type: 'object', additionalProperties: false, properties: {
      paymentId: { type: 'string', maxLength: 36 }, minor: { type: 'integer' } }, required: ['paymentId', 'minor'] } },
    customer: { type: ['object', 'null'], properties: { id: { type: 'string' }, name: { type: 'string' }, email: { type: 'string' },
      billing: orderAddressSchema, shipping: orderAddressSchema, taxIds: { type: 'array', items: { type: 'object', additionalProperties: false, properties: {
        type: { type: 'string' }, value: { type: 'string' }, country: { type: 'string' }, label: { type: 'string' } }, required: ['type', 'value'] } }, taxIdSource: { type: 'string', enum: ['customer', 'sale'] } } },
    taxAddress: { type: 'string', enum: ['billing', 'shipping'] },
    serverRefs: { type: 'object', properties: {
      orderId: { type: 'string' }, displayId: { type: 'string' }, totalMinor: { type: 'integer' },
    }, required: ['orderId', 'totalMinor'] },
    warnings: { type: 'array', items: {
      type: 'object', properties: { code: { type: 'string', maxLength: 64 } },
      required: ['code'], additionalProperties: true,
    } },
    error: { type: 'object', properties: { code: { type: 'string' }, message: { type: 'string' } }, required: ['code', 'message'] },
    captureChangedAt: { type: 'string', maxLength: 24 }, noSessionTakenAt: { type: 'string', maxLength: 24 },
    otherSessionTakenAt: { type: 'string', maxLength: 24 },
    paymentOutcomes: { type: 'array', items: { type: 'object', additionalProperties: false, properties: {
      paymentId: { type: 'string', minLength: 1, maxLength: 64 }, state: { type: 'string', enum: ['captured', 'failed'] },
      holdReleased: { type: 'boolean' }, at: { type: 'string', maxLength: 24 },
    }, required: ['paymentId', 'state', 'at'], oneOf: [
      { properties: { state: { enum: ['captured'] }, holdReleased: { not: {} } } },
      { properties: { state: { enum: ['failed'] }, holdReleased: { type: 'boolean' } }, required: ['holdReleased'] },
    ] } },
    releasedPayments: { type: 'array', items: { type: 'object', additionalProperties: false, properties: {
      id: { type: 'string', maxLength: 36 }, amountMinor: { type: 'integer' }, reference: { type: 'string', maxLength: 255 },
      methodId: { type: 'string', maxLength: 64 }, status: { type: 'string', enum: ['pending', 'authorized'] },
      reason: { type: 'string', maxLength: 500 }, approvedBy: { type: 'string', maxLength: 255 },
      approvedByName: { type: 'string', maxLength: 255 }, releasedAt: { type: 'string', maxLength: 30 },
    }, required: ['id', 'amountMinor', 'status', 'reason', 'approvedBy', 'releasedAt'] } },
    localWarnings: { type: 'array', items: { type: 'object', additionalProperties: false, properties: {
      code: { type: 'string', maxLength: 64 }, field: { type: 'string', maxLength: 16 }, paymentId: { type: 'string', maxLength: 36 },
    }, required: ['code'] } },
    serverFailures: { type: 'object', additionalProperties: false, properties: {
      since: { type: 'integer', minimum: 0 }, reason: { type: 'string', maxLength: 64 }, isolated: { type: 'boolean' },
    }, required: ['since', 'reason', 'isolated'] },
    lateSessionId: { type: 'string' },
    taxRounding: { type: 'object', additionalProperties: false, properties: {
      granularity: { type: 'string', enum: ['per_order', 'per_line_items', 'per_rate_group_items', 'custom', 'woocommerce'] },
      roundAtSubtotal: { type: 'boolean' },
      mode: { type: 'string', enum: ['half_away_from_zero', 'half_up'] },
    }, required: ['granularity'] },
    sentVersion: { type: 'integer', minimum: 1, maximum: 17 },
    downgradedFrom: { type: 'integer', minimum: 1, maximum: 17 },
    // The nested objects are closed too: loosening a schema later is free, tightening one costs a migration.
    display: { type: 'object', additionalProperties: false, properties: {
      currency: { type: 'string' }, exponent: { type: 'integer' }, taxInclusive: { type: 'boolean' },
      subtotalMinor: { type: 'integer' }, discountMinor: { type: 'integer' }, taxMinor: { type: 'integer' },
      totalMinor: { type: 'integer' }, orderDiscountMinor: { type: 'integer' },
      coupons: { type: 'array', items: { type: 'object', additionalProperties: false, properties: {
        code: { type: 'string', minLength: 1, maxLength: 255 }, amountMinor: { type: 'integer' },
      }, required: ['code', 'amountMinor'] } },
      fees: { type: 'array', items: { type: 'object', additionalProperties: false, properties: {
        id: { type: 'string', maxLength: 36 }, name: { type: 'string', minLength: 1, maxLength: 255 }, amountMinor: { type: 'integer' },
      }, required: ['id', 'name', 'amountMinor'] } },
      shipping: { type: 'array', items: { type: 'object', additionalProperties: false, properties: {
        id: { type: 'string', maxLength: 36 }, name: { type: 'string', minLength: 1, maxLength: 255 }, amountMinor: { type: 'integer' },
      }, required: ['id', 'name', 'amountMinor'] } },
      lines: { type: 'array', items: {
        type: 'object', additionalProperties: false, properties: {
          lineId: { type: 'string' }, amountMinor: { type: 'integer' },
          discounts: { type: 'array', items: {
            type: 'object', additionalProperties: false,
            properties: { discountId: { type: 'string' }, label: { type: 'string' }, amountMinor: { type: 'integer' } },
            required: ['discountId', 'amountMinor'],
          } },
        }, required: ['lineId', 'amountMinor', 'discounts'],
      } },
    }, required: ['currency', 'exponent', 'taxInclusive', 'subtotalMinor', 'discountMinor', 'taxMinor', 'totalMinor', 'orderDiscountMinor', 'lines'] },
    taxByRate: { type: 'array', items: {
      type: 'object', additionalProperties: false, properties: {
        ratePpm: { type: 'integer' }, code: { type: 'string' }, label: { type: 'string' }, netMinor: { type: 'integer' },
        amountMinor: { type: 'integer' }, grossMinor: { type: 'integer' },
      }, required: ['ratePpm', 'netMinor', 'amountMinor', 'grossMinor'],
    } },
  },
  required: ['id', 'createdAt', 'currency', 'pricesIncludeTax', 'lines', 'subtotalMinor', 'discountMinor', 'taxMinor',
    'totalMinor', 'payments', 'customer', 'syncStatus', 'commandId', 'updatedAt', 'taxRounding'],
  indexes: ['createdAt', 'syncStatus', ['syncStatus', 'createdAt'], 'sessionId', 'toCheckSessionId', 'captureChangedAt', 'noSessionTakenAt', 'otherSessionTakenAt'],
};

/**
 * The `pos_orders` collection config, with its migration strategies. Open the collection with
 * `addPosOrderCollection(db)`, which uses this and settles the migration safely; adding this config
 * directly leaves RxDB's own open path. `pos_orders` holds sales not yet sent, so no step may drop a
 * document: versions 1 and 2 only add optional fields, so every order from version 0 or 1 passes
 * unchanged.
 *
 * Within one run, RxDB 16.21 keeps an order that fails the new schema's validation: with a
 * validating storage the migration stops with DM4 and the order stays in the older version's
 * storage; without one it is copied as is. **Across runs, RxDB's own open path can lose it**: a
 * failed run can leave its checkpoint past that order, and the next run then removes the older
 * version's storage without copying it. `addPosOrderCollection` resets that checkpoint, so use it
 * (`migration.test.ts`).
 */
export function posOrderCollection(): { schema: RxJsonSchema<PosOrder>; migrationStrategies: MigrationStrategies } {
  // addRxPlugin ignores a plugin it already has.
  addRxPlugin(RxDBMigrationSchemaPlugin);
  const identity = (doc: PosOrder) => doc;
  // Every row before version 5 was built without version 4, so its content version is what any earlier attempt
  // went out at (a downgraded row has its sentVersion already): each retry then resends those bytes (#286).
  const recordSent = (doc: PosOrder) => { doc.sentVersion ??= contentVersion(doc); return doc; };
  // Every row before version 6 was computed per_order + half_away_from_zero: no released build or app set another
  // strategy (#309's `rounding` reaches a sale only through TaxProvider's props, which no app passes yet). Recording
  // it means no older sale is ever re-rounded (#287).
  const recordRounding = (doc: PosOrder) => { doc.taxRounding ??= { ...DEFAULT_TAX_ROUNDING }; return doc; };
  return { schema: posOrderSchema,
    migrationStrategies: { 1: identity, 2: identity, 3: identity, 4: identity, 5: recordSent, 6: recordRounding, 7: identity, 8: identity, 9: identity, 10: identity, 11: identity, 12: identity, 13: identity, 14: identity, 15: identity, 16: identity, 17: identity, 18: identity, 19: identity, 20: identity, 21: identity, 22: identity, 23: identity, 24: identity, 25: identity, 26: identity, 27: identity, 28: identity, 29: identity, 30: identity, 31: identity, 32: identity, 33: identity, 34: identity, 35: identity, 36: identity, 37: identity, 38: identity, 39: identity, 40: markOtherSession } };
}
