import { describe, expect, it } from 'vitest';
import { paymentMethodOf } from '@tallyui/core';
import { legCaptureMode, legStatus, countsTowardPaid, isInMotion, capturedMinor, inMotionMinor, canMoveLeg, canVoidLeg, tillCanVoidLeg, type PaymentLegStatus } from './payment-legs';

const statuses: PaymentLegStatus[] = ['pending', 'authorized', 'captured', 'failed', 'voided'];

describe('payment legs', () => {
  it.each([
    [undefined, undefined], [12, 'unknown'], ['device', 'device'], ['manual', 'manual'],
    [null, undefined], [{}, 'unknown'], [true, 'unknown'], [false, 'unknown'],
    ['x'.repeat(32), 'x'.repeat(32)], ['', 'unknown'], ['x'.repeat(33), 'unknown'],
  ])('T-mode-helper: %s', (value, expected) => {
    expect(legCaptureMode(value)).toBe(expected);
  });

  it('T-unit: unknown / authorized', () => {
    expect(tillCanVoidLeg({ method: 'external', status: 'authorized', captureMode: 'unknown' })).toBe(false);
  });

  it.each([undefined, 'manual', 'device', 'gateway'].flatMap(captureMode => [undefined, ...statuses].map(status => ({ captureMode, status }))))(
    'T-unit: $captureMode / $status', ({ captureMode, status }) => {
      const leg = { method: 'external' as const, ...(status ? { status } : {}), ...(captureMode ? { captureMode } : {}) };
      expect(tillCanVoidLeg(leg)).toBe(!captureMode || captureMode === 'manual' ? canVoidLeg(leg, paymentMethodOf(leg.method)) : status === 'pending');
    });

  it('T-unit: unknown manual method', () => {
    expect(tillCanVoidLeg({ method: 'gift', status: 'captured' })).toBe(false);
  });

  it('defaults an absent status to captured', () => {
    expect(legStatus({})).toBe('captured');
    expect(legStatus({ status: 'pending' })).toBe('pending');
  });

  it.each([undefined, ...statuses])('counts only captured legs toward paid: %s', (status) => {
    expect(countsTowardPaid(status === undefined ? {} : { status })).toBe(status === undefined || status === 'captured');
  });

  it.each([undefined, ...statuses])('identifies legs in motion: %s', (status) => {
    expect(isInMotion(status === undefined ? {} : { status })).toBe(status === 'pending' || status === 'authorized');
  });

  it('sums captured money and holds separately in minor units', () => {
    const legs = [
      { amountMinor: 1000, status: 'captured' as const },
      { amountMinor: 200, status: 'pending' as const },
      { amountMinor: 300, status: 'authorized' as const },
      { amountMinor: 400, status: 'failed' as const },
      { amountMinor: 500, status: 'voided' as const },
      { amountMinor: 600 },
    ];
    expect(capturedMinor(legs)).toBe(1600);
    expect(inMotionMinor(legs)).toBe(500);
  });

  it.each(statuses.flatMap((from) => statuses.map((to) => ({ from, to }))))('allows only the specified move $from → $to', ({ from, to }) => {
    const allowed = [
      'pending:authorized', 'pending:captured', 'pending:failed', 'pending:voided',
      'authorized:captured', 'authorized:failed', 'authorized:voided', 'captured:voided',
    ];
    expect(canMoveLeg(from, to)).toBe(allowed.includes(`${from}:${to}`));
  });

  it.each([undefined, ...statuses])('voids live manual cash legs: %s', (status) => {
    expect(canVoidLeg(status === undefined ? {} : { status }, paymentMethodOf('cash')))
      .toBe(status === undefined || status === 'pending' || status === 'authorized' || status === 'captured');
  });

  it('requires the void capability', () => {
    const method = paymentMethodOf('external');
    expect(canVoidLeg({ status: 'pending' }, { ...method, capabilities: { ...method.capabilities, void: false } })).toBe(false);
  });

  it('allows device authorizations to be voided but refuses captured device legs', () => {
    const method = { ...paymentMethodOf('external'), capture: { mode: 'device' as const, provider: null, hardware: null } };
    expect(canVoidLeg({ status: 'captured' }, method)).toBe(false);
    expect(canVoidLeg({ status: 'authorized' }, method)).toBe(true);
  });
});
