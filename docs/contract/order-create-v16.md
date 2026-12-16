# order.create version 16: fractional line quantities

Status: built in `@tallyui/core` (server checks) and sent by `@tallyui/pos` for a sale with a part quantity.

## Why

Stores that sell by weight or length need to record part of a unit on a sale line (ADR-091).

## The version

- **order.create 16 is 15 plus a line `quantity` that may be a fraction.** A fraction must be above 0, have at most six decimal places and be below 2^33. Monetary figures stay in whole minor units.
- 16 includes 14's custom-line facts (`virtual`, `downloadable`). A connector with a 16 lane must take them (ADR-091, amended 2026-12-15).
- At any version, the shape check refuses a fraction outside those bounds with `invalid_payload`. Below 16, the version gate refuses a valid fraction with `invalid_payload` (`lines[i].quantity requires version 16`).
- A whole-number sale never needs 16. Whole-number quantities are checked as before: the planner refuses a whole quantity of 0 or less with `invalid_quantity` at every version, including 16.
- `lineGrossMinor` computes the line's gross as price × quantity in units of 10^-6, rounded once to whole minor units, half away from zero.
- Refunds stay whole-number in this version.

## The till

The till sends 16 only for a sale with a fractional line, and only when the store declares `decimalQuantity` and order.create 16. Finalize refuses a fractional sale otherwise. A fractional sale may carry coupons. A WooCommerce one goes at 16 with code-only coupons, because the WooCommerce transport posts the codes and the store recomputes them (order-create-v9.md, "WooCommerce mapping"); a `/tally/v1` server's `precheckCommand` still refuses a coupon without `lines` at 16. Whole-number sales are sent as before. If the store refuses a 16 sale as unsupported, the till does not downgrade it: the sale ends `unsupported_version`.

## Fingerprint

The fingerprint hashes the canonical `{ type, version, payload }` as UTF-8 JSON with each number in ECMAScript `JSON.stringify` form. A wire quantity never takes an exponent form: its bytes are its plain shortest decimal, such as `1.5` or `0.000001`. A server in another language must produce those same bytes.

## Stock warnings

A store may return `insufficient_stock` with a fractional quantity only on a result for a sale using version 16 or later. Readers drop or refuse it when the sale version is earlier or not supplied.
