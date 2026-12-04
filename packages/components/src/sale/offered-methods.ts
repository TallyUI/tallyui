import { defaultPaymentMethods, wireMethodOf, type PaymentMethodDescriptor, type PaymentMethodKind } from '@tallyui/core';
import { driverForMethod, type PaymentDriverRegistry } from '@tallyui/pos';

/**
 * The methods the tender pane offers, in the host's order: the host's (else today's two defaults) whose capture is
 * `manual`, plus each method whose registered driver takes its capture mode. A server method is offered only when
 * its provider's driver declares `server`. Without a matching driver, recording a non-manual leg here could mark an uncharged sale paid.
 */
export function offeredMethods(methods?: PaymentMethodDescriptor[], drivers?: PaymentDriverRegistry): PaymentMethodDescriptor[] {
  return (methods ?? defaultPaymentMethods()).filter((method) => method.capture.mode === 'manual'
    || (drivers !== undefined && driverForMethod(drivers, method) !== undefined));
}

/** The leg a descriptor records: its wire method (`wireMethodOf`), plus its own id as `methodId` when that differs. */
export function tenderOf(descriptor: PaymentMethodDescriptor): { method: PaymentMethodKind; methodId?: string } {
  const method = wireMethodOf(descriptor);
  return { method, ...(descriptor.id !== method ? { methodId: descriptor.id } : {}) };
}
