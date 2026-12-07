import type { SaleAddresses, SaleAddressSource } from '../order';
import type { Payment } from '../order/types';
import { UNTAXED_ADDRESS_ORDER_CREATE_VERSION } from '../pos-order/command';
import type { TaxContext } from '../tax/types';
import { capturedMinor, isInMotion } from '../tender/payment-legs';

/** VP-5.2 D4: a hand-entered address the platform cannot place in a tax zone, at order.create 11 or above. */
export const ADDRESS_ZONE_UNKNOWN = 'The till cannot tell which tax applies at this address. Remove any payment entered, then clear the address to continue.';

/** VP-5.2 RULED 3: whether Clear works in the cart right now, with no leg in motion and no amount moving.
 * addressTenderRefusal and useSale's Clear path both use it, so they never disagree. */
export function addressClearAllowed(sale: { stage: { kind: string }; payments: readonly Payment[] },
  current: { taxContext: TaxContext }, cleared: { taxContext: TaxContext } | undefined): boolean {
  return sale.stage.kind === 'cart' && !sale.payments.some(isInMotion)
    && (capturedMinor(sale.payments) === 0 || cleared?.taxContext === current.taxContext);
}

/** VP-5.2 D4: refuse an entered, unknown-zone address at 11+ only where Clear works. Below 11 the address never
 * reaches the wire with tax. Where Clear would move tax on money taken, tender unchanged with no taxAddress. */
export function addressTenderRefusal(
  sale: { stage: { kind: string }; payments: readonly Payment[]; addresses: SaleAddresses; addressSource: SaleAddressSource | undefined },
  zone: { taxContext: TaxContext; unknown?: true }, cleared: { taxContext: TaxContext } | undefined, orderCreate: number | undefined): string | null {
  if ((orderCreate ?? 0) < UNTAXED_ADDRESS_ORDER_CREATE_VERSION) return null;
  return zone.unknown === true && sale.addressSource === 'entered' && (sale.addresses.billing || sale.addresses.shipping)
    && addressClearAllowed(sale, zone, cleared) ? ADDRESS_ZONE_UNKNOWN : null;
}
