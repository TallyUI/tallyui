/** Local sale state; the order.create wire does not carry payment status yet. */
import { paymentMethodOf, type PaymentMethodDescriptor } from '@tallyui/core';

export type PaymentLegStatus = 'pending' | 'authorized' | 'captured' | 'failed' | 'voided';
type Leg = { amountMinor: number; status?: PaymentLegStatus };

const moves: Record<PaymentLegStatus, readonly PaymentLegStatus[]> = {
  pending: ['authorized', 'captured', 'failed', 'voided'],
  authorized: ['captured', 'failed', 'voided'],
  captured: ['voided'],
  failed: [],
  voided: [],
};

/** A leg's capture mode as the till keeps it: absent when undefined or null (a legacy leg, manual); a string of 1 to 32 characters as given; any other value as 'unknown', which is non-manual, so the till fails closed. */
export function legCaptureMode(value: unknown): string | undefined {
  if (value === undefined || value === null) return undefined;
  return typeof value === 'string' && value.length > 0 && value.length <= 32 ? value : 'unknown';
}

/** Defaults legacy legs to captured using v2 payments/types.ts PaymentStatus. */
export function legStatus(leg: { status?: PaymentLegStatus }): PaymentLegStatus {
  return leg.status ?? 'captured';
}

/** Only captured money is paid: v2 payments/derive.ts countsTowardPaid (ADR 0040 D6). */
export function countsTowardPaid(leg: { status?: PaymentLegStatus }): boolean {
  return legStatus(leg) === 'captured';
}

/** Pending and authorized are in motion: v2 payments/ledger.ts isInMotionPaymentStatus. */
export function isInMotion(leg: { status?: PaymentLegStatus }): boolean {
  return legStatus(leg) === 'pending' || legStatus(leg) === 'authorized';
}

/** Sums integer minor units using v2 payments/derive.ts countsTowardPaid. */
export function capturedMinor(legs: readonly Leg[]): number {
  return legs.reduce((sum, leg) => sum + (countsTowardPaid(leg) ? leg.amountMinor : 0), 0);
}

/** Sums holds in integer minor units using v2 payments/ledger.ts isInMotionPaymentStatus. */
export function inMotionMinor(legs: readonly Leg[]): number {
  return legs.reduce((sum, leg) => sum + (isInMotion(leg) ? leg.amountMinor : 0), 0);
}

/** Local transitions for v2 payments/ledger.ts isInMotionPaymentStatus and isFinalPaymentStatus. */
export function canMoveLeg(from: PaymentLegStatus, to: PaymentLegStatus): boolean {
  return moves[from].includes(to);
}

/** Voids live legs, captured only manually: v2 payments/ledger.ts partitionVoidableRows. */
export function canVoidLeg(leg: { status?: PaymentLegStatus }, method: PaymentMethodDescriptor): boolean {
  return method.capabilities.void && (isInMotion(leg) || (legStatus(leg) === 'captured' && method.capture.mode === 'manual'));
}

/** voidTender only writes the sale: it never asks the reader. A non-manual leg is voidable here only while pending, and a pending leg may still be mid-collect or unrecorded on the reader: the caller owns the reader side.
 * Release a hold or charge on the reader (resolvePartialLeg for partials; full legs are a separate reader-side release). */
export function tillCanVoidLeg(leg: { method: string; status?: PaymentLegStatus; captureMode?: string }): boolean {
  if ((leg.captureMode ?? 'manual') === 'manual') {
    if (leg.method !== 'cash' && leg.method !== 'external') return false;
    return canVoidLeg(leg, paymentMethodOf(leg.method));
  }
  return legStatus(leg) === 'pending';
}

/** Money was taken (captured, or voided after capture): the leg is never removed (ADR-072 d3, amended 2026-11-22). */
export function takenLeg(leg: { status?: PaymentLegStatus; takenAt?: string }): boolean {
  return (legStatus(leg) === 'captured' || legStatus(leg) === 'voided') && leg.takenAt !== undefined;
}
