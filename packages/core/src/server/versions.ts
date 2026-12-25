/**
 * The core order.create contract: the till builds through 14. It is not what a server
 * supports (#297). A server passes its own lists to `precheckCommand`, and its /info advertises them, gated by its
 * own check (Front desk, 2026-09-30): 4 (#286) is 3 with every discountMinor tax-exclusive, and a plugin
 * advertises it only once it handles it.
 * 5 (ADR-075) adds fees, shipping and custom lines; 6 (ADR-077) adds coupons, regular prices, line
 * attributes and Any picks (#495); a plugin advertises each only once it handles it.
 * 7 (ADR-083) adds the sale note; 8 (#722) adds `taxAddress` and the customer's addresses; 9 (#790) adds each coupon's per-line amounts.
 * 10 adds each payment's methodId (ruling A, 2026-11-18).
 * 11 is 10 plus the customer's billing and shipping on a sale not taxed by address (ADR-086 d2 as amended 2026-11-19).
 * 12 is 11 plus the customer's tax ids, a catalogue line's edited SKU and order meta, as informational fields (ADR-092).
 * 13 is 12 plus taxExemptReason, a staff-only reason on a tax-exempt sale.
 * 14 is 13 plus a custom line's `virtual` and `downloadable`, informational (ADR-099).
 * 15 is 14 plus the optional cashierCheckId.
 * 16 is 15 plus a fractional line quantity on the 10^-6 grid (ADR-091).
 * 17 adds each payment's optional sessionId.
 */
export const SUPPORTED_ORDER_CREATE_VERSIONS: readonly number[] = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17]
/**
 * The till's capability for the contract versions shared by all five register commands; a server passes its own.
 * The till builds 1 (every command), 2 (session.open, contract ≥ 2) and 3 (session.open and closure.submit,
 * contract ≥ 3; ADR-082).
 * 4 (closure.submit, contract ≥ 4) is 3 plus the optional openingFloat (desk ruling, 2026-12-04).
 * 5 (closure.submit, contract ≥ 5) is 4 plus the optional countNote (#1218).
 * 7 (closure.submit, contract ≥ 7) adds refundIds and heldPayments. Version 6 is reserved for transport in store units.
 * 8 (closure.submit, contract ≥ 8) adds leftOut and latePayments.
 */
export const SUPPORTED_REGISTER_VERSIONS: readonly number[] = [1, 2, 3, 4, 5, 7, 8]
/** Core order.refund versions (ADR-080); a server passes its own. 2 (ADR-080 amendment 4) is 1 plus the optional cashRoundingMinor; 3 adds the optional cashierCheckId. */
export const SUPPORTED_ORDER_REFUND_VERSIONS: readonly number[] = [1, 2, 3]
/** The till's capability for order.reopen versions (ADR-090); a server passes its own. */
export const SUPPORTED_ORDER_REOPEN_VERSIONS: readonly number[] = [1]
/** The till's capability for order.update versions (ADR-090); a server passes its own. */
export const SUPPORTED_ORDER_UPDATE_VERSIONS: readonly number[] = [1]
