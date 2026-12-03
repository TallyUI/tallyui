import { defaultPaymentMethods, wireMethodOf, type PaymentMethodDescriptor, type PaymentMethodKind } from '@tallyui/core';
import type { PaymentDriverRegistry } from '@tallyui/pos';

/**
 * The methods the tender pane offers, in the host's order: the host's (else today's two defaults) whose capture is
 * `manual`, plus each `device` method whose provider has a driver in `drivers`. Manual capture records a leg here, the
 * cashier saying the money is taken; a device method's leg is recorded by collectTerminalLeg as the reader collects.
 * A gateway, webview, server or stored-value method, or a device with no driver, takes its money elsewhere, so recording
 * its leg here would mark a sale paid that nobody has charged.
 */
export function offeredMethods(methods?: PaymentMethodDescriptor[], drivers?: PaymentDriverRegistry): PaymentMethodDescriptor[] {
  return (methods ?? defaultPaymentMethods()).filter((method) => method.capture.mode === 'manual'
    || (method.capture.mode === 'device' && drivers?.has(method.capture.provider) === true));
}

/** The leg a descriptor records: its wire method (`wireMethodOf`), plus its own id as `methodId` when that differs. */
export function tenderOf(descriptor: PaymentMethodDescriptor): { method: PaymentMethodKind; methodId?: string } {
  const method = wireMethodOf(descriptor);
  return { method, ...(descriptor.id !== method ? { methodId: descriptor.id } : {}) };
}
