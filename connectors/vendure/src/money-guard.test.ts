import type { ClosureReads, RegisterInfo, ServerCapabilities, SettleOutcome, SettlePayRequest, SettleReverseRequest, StoreClosure, StoreRefund,
  AnyCommandEnvelope, CommandErrorDataMap, RegisterClosureSubmitPayload, RegisterCommandResult, RegisterCommandType,
  RegisterErrorDataMap, RegisterMovementRecordPayload, RegisterMovementVoidPayload, RegisterSessionOpenPayload, RegisterSessionTransitionPayload } from '@tallyui/core';
import { expect, it, vi } from 'vitest';
import { createVendureRegisterTransport, vendureRegisterInfoToIso, vendureStoreClosureToIso, vendureStoreRefundToIso, vendureSettleOutcomeToIso,
  vendureCapabilitiesToIso, vendureRecountCountedToStore, vendureSettlePayToStore, vendureSettleReverseToStore } from './index';

// Limit: unsuffixed scalar money must be named in ScalarMoney; money records must be string-indexed, not keyed by a literal union.
type ScalarMoney = 'counted' | 'expected' | 'cash_delta' | 'sales_delta' | 'refunds_delta';
type MoneyPaths<T, P extends string = ''> = T extends object ? {
  [Key in keyof T & string]-?: Key extends `${string}Minor` | 'minor' ? `${P}${Key}`
    : NonNullable<T[Key]> extends number ? Key extends ScalarMoney ? `${P}${Key}` : never
    : string extends keyof NonNullable<T[Key]> ? NonNullable<NonNullable<T[Key]>[string]> extends number ? `${P}${Key}{}` : MoneyPaths<NonNullable<T[Key]>, `${P}${Key}.`>
    : NonNullable<T[Key]> extends readonly (infer Item)[] ? MoneyPaths<Item, `${P}${Key}[].`>
    : MoneyPaths<NonNullable<T[Key]>, `${P}${Key}.`>
}[keyof T & string] : never;
type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2) ? true : false;
type AssertNever<T extends never> = T;
type Rule = 'scale' | 'half-away' | 'floor-bound';
interface RegisterPayloads {
  'register.session.open': RegisterSessionOpenPayload; 'register.session.transition': RegisterSessionTransitionPayload;
  'register.movement.record': RegisterMovementRecordPayload; 'register.movement.void': RegisterMovementVoidPayload;
  'register.closure.submit': RegisterClosureSubmitPayload;
}
const _payloadTypes: Equal<keyof RegisterPayloads, RegisterCommandType> = true;
const REGISTER_PAYLOAD = {
  'register.session.open': [{ path: 'countedFloatMinor', rule: 'scale' }, { path: 'expectedFloatMinor', rule: 'scale' }, { path: 'openingVarianceMinor', rule: 'scale' }],
  'register.session.transition': [{ path: 'counted{}', rule: 'scale' }],
  'register.movement.record': [{ path: 'amountMinor', rule: 'scale' }], 'register.movement.void': [],
  'register.closure.submit': [{ path: 'tillExpected{}', rule: 'scale' }, { path: 'counted{}', rule: 'scale' },
    { path: 'periodSalesTotalMinor', rule: 'scale' }, { path: 'periodRefundsTotalMinor', rule: 'scale' },
    { path: 'perpetualSalesTotalMinor', rule: 'scale' }, { path: 'perpetualRefundsTotalMinor', rule: 'scale' }, { path: 'unsyncedTotalMinor', rule: 'scale' },
    { path: 'openingFloat.countedMinor', rule: 'scale' }, { path: 'openingFloat.expectedMinor', rule: 'scale' }, { path: 'openingFloat.varianceMinor', rule: 'scale' },
    { path: 'heldPayments[].amountMinor', rule: 'scale' }, { path: 'latePayments[].amountMinor', rule: 'scale' },
    { path: 'latePayments[].taxRates[].netMinor', rule: 'scale' }, { path: 'latePayments[].taxRates[].taxMinor', rule: 'scale' }],
} as const satisfies { readonly [K in RegisterCommandType]: readonly { path: MoneyPaths<RegisterPayloads[K]>; rule: Rule }[] };
type _PayloadMismatches = AssertNever<{
  [K in RegisterCommandType]: Equal<MoneyPaths<RegisterPayloads[K]>, (typeof REGISTER_PAYLOAD)[K][number]['path']> extends true ? never : K
}[RegisterCommandType]>;

const counterPaths = [{ path: 'counters.perpetualSalesTotalMinor', rule: 'half-away' }, { path: 'counters.perpetualRefundsTotalMinor', rule: 'half-away' }] as const;
const REGISTER_RESULT = [{ path: 'session.expected{}', rule: 'half-away' }, { path: 'session.openingFloatMinor', rule: 'half-away' }, ...counterPaths,
  { path: 'closure.expected{}', rule: 'half-away' }, { path: 'closure.variance{}', rule: 'half-away' },
] as const satisfies readonly { path: MoneyPaths<RegisterCommandResult>; rule: Rule }[];
const _resultPaths: Equal<MoneyPaths<RegisterCommandResult>, (typeof REGISTER_RESULT)[number]['path']> = true;
const registerErrors = {
  register_session_already_open: [], register_session_superseded: [], register_approval_invalid: [], register_closure_number_invalid: counterPaths,
  register_approval_required: [{ path: 'thresholdMinor', rule: 'floor-bound' }, { path: 'variance{}', rule: 'half-away' }],
} as const satisfies { readonly [C in keyof RegisterErrorDataMap]: readonly { path: MoneyPaths<RegisterErrorDataMap[C]>; rule: Rule }[] };
const totalMismatch = [{ path: 'fields[].tillMinor', rule: 'half-away' }, { path: 'fields[].serverMinor', rule: 'half-away' }] as const;
const ERROR_DATA = {
  'order.create': { coupon_invalid: [], total_mismatch: totalMismatch },
  'order.update': { coupon_invalid: [], total_mismatch: totalMismatch, payment_in_motion: [], reopen_required: [] },
  'order.refund': { quantity_exceeds: [], amount_mismatch: [{ path: 'expectedMinor', rule: 'half-away' }, { path: 'serverMinor', rule: 'half-away' }],
    order_state: [], no_open_session: [] },
  'order.reopen': { payment_in_motion: [], order_state: [] },
  'register.session.open': registerErrors, 'register.session.transition': registerErrors, 'register.movement.record': registerErrors,
  'register.movement.void': registerErrors, 'register.closure.submit': registerErrors,
} as const satisfies { readonly [K in keyof CommandErrorDataMap]: { readonly [C in keyof CommandErrorDataMap[K]]: readonly { path: MoneyPaths<CommandErrorDataMap[K][C]>; rule: Rule }[] } };
type ListedPath<Entries> = Entries extends readonly (infer Entry)[] ? Entry extends { path: infer Path } ? Path : never : never;
interface ReadTypes { closure: StoreClosure; register: RegisterInfo; refund: StoreRefund; outcome: SettleOutcome; capabilities: ServerCapabilities }
interface WriteTypes { recount: Parameters<ClosureReads['recount']>[2]; pay: SettlePayRequest; reverse: SettleReverseRequest }
const READS = {
  closure: [{ path: 'expected{}', rule: 'half-away' }, { path: 'tillExpected{}', rule: 'half-away' }, { path: 'counted{}', rule: 'half-away' },
    { path: 'variance{}', rule: 'half-away' }, { path: 'openingFloat.counted', rule: 'half-away' }, { path: 'openingFloat.expected', rule: 'half-away' },
    { path: 'periodSalesTotalMinor', rule: 'half-away' }, { path: 'periodRefundsTotalMinor', rule: 'half-away' }, { path: 'perpetualSalesTotalMinor', rule: 'half-away' },
    { path: 'perpetualRefundsTotalMinor', rule: 'half-away' }, { path: 'unsyncedTotalMinor', rule: 'half-away' },
    { path: 'corrections[].figures.expected_delta{}', rule: 'half-away' }, { path: 'corrections[].figures.cash_delta', rule: 'half-away' },
    { path: 'corrections[].figures.sales_delta', rule: 'half-away' }, { path: 'corrections[].figures.refunds_delta', rule: 'half-away' },
    { path: 'corrections[].figures.counted{}', rule: 'half-away' }, { path: 'corrections[].figures.variance{}', rule: 'half-away' }],
  register: [{ path: 'defaultFloatMinor', rule: 'half-away' }, ...counterPaths], refund: [{ path: 'amountMinor', rule: 'half-away' }],
  outcome: [{ path: 'capturedMinor', rule: 'half-away' }], capabilities: [{ path: 'registerApproval.thresholdMinor', rule: 'floor-bound' }],
} as const satisfies { [K in keyof ReadTypes]: readonly { path: MoneyPaths<ReadTypes[K]>; rule: Rule }[] };
const WRITES = {
  recount: [{ path: 'counted{}', rule: 'scale' }], pay: [{ path: 'payments[].amountMinor', rule: 'scale' }, { path: 'payments[].tenderedMinor', rule: 'scale' }],
  reverse: [{ path: 'legs[].amountMinor', rule: 'scale' }],
} as const satisfies { [K in keyof WriteTypes]: readonly { path: MoneyPaths<WriteTypes[K]>; rule: Rule }[] };
type _ReadMismatches = AssertNever<{ [K in keyof ReadTypes]: Equal<MoneyPaths<ReadTypes[K]>, ListedPath<typeof READS[K]>> extends true ? never : K }[keyof ReadTypes]>;
type _WriteMismatches = AssertNever<{ [K in keyof WriteTypes]: Equal<MoneyPaths<WriteTypes[K]>, ListedPath<typeof WRITES[K]>> extends true ? never : K }[keyof WriteTypes]>;
type ErrorTable = typeof ERROR_DATA;
type _ErrorMismatches = AssertNever<{
  [K in keyof CommandErrorDataMap]: { [C in keyof CommandErrorDataMap[K]]: Equal<MoneyPaths<CommandErrorDataMap[K][C]>,
    ListedPath<ErrorTable[K][C & keyof ErrorTable[K]]>> extends true ? never : `${K}:${C & string}` }[keyof CommandErrorDataMap[K]]
}[keyof CommandErrorDataMap]>;
const _errorTypes: Equal<keyof CommandErrorDataMap, AnyCommandEnvelope['type']> = true;
// Order and refund money paths are guarded in order-wire.test.ts and refund-wire.test.ts.
const COMMAND_WIRE = {
  'order.create': 'order-wire', 'order.update': 'order-wire', 'order.refund': 'refund-wire', 'order.reopen': 'none',
  'register.session.open': 'register-wire', 'register.session.transition': 'register-wire', 'register.movement.record': 'register-wire',
  'register.movement.void': 'register-wire', 'register.closure.submit': 'register-wire',
} as const satisfies Record<AnyCommandEnvelope['type'], 'order-wire' | 'refund-wire' | 'register-wire' | 'none'>;
const _wireTypes: Equal<keyof typeof COMMAND_WIRE, AnyCommandEnvelope['type']> = true;

function valuesAt(row: unknown, path: string): unknown[] {
  let values: unknown[] = [row];
  for (const segment of path.split('.')) {
    const record = segment.endsWith('{}'), array = segment.endsWith('[]');
    values = values.flatMap(item => {
      const value = (item as Record<string, unknown> | undefined)?.[record || array ? segment.slice(0, -2) : segment];
      if (array) return Array.isArray(value) ? value : [];
      if (record) return value && typeof value === 'object' ? Object.values(value) : [];
      return value === undefined ? [] : [value];
    });
  }
  return values;
}
function checkPath(row: unknown, path: string, expected: number) {
  const values = valuesAt(row, path);
  expect(values.length, path).toBeGreaterThan(0);
  for (const value of values) expect(value, path).toBe(expected);
}
const options = { currency: 'JPY', precision: 2, capabilities: () => ({ register: 6, moneyUnits: 'store' } as const) };
const totals = { cash: 70, card: 70 };
const payloads = {
  'register.session.open': { countedFloatMinor: 70, expectedFloatMinor: 70, openingVarianceMinor: 70 },
  'register.session.transition': { counted: totals }, 'register.movement.record': { amountMinor: 70 }, 'register.movement.void': {},
  'register.closure.submit': { tillExpected: totals, counted: totals, periodSalesTotalMinor: 70, periodRefundsTotalMinor: 70, perpetualSalesTotalMinor: 70,
    perpetualRefundsTotalMinor: 70, unsyncedTotalMinor: 70, openingFloat: { countedMinor: 70, expectedMinor: 70, varianceMinor: 70 },
    latePayments: [{ amountMinor: 70, taxRates: [{ netMinor: 70, taxMinor: 70 }] }],
    heldPayments: [{ clientPaymentId: 'p1', method: 'cash', amountMinor: 70 }, { clientPaymentId: 'p2', method: 'card', amountMinor: 70 }], number: 4, unsyncedCount: 4 },
} satisfies Record<RegisterCommandType, object>;
const closure = { type: 'register.closure.submit', id: 'closure', version: 1, payload: payloads['register.closure.submit'] };
const registerTypes = Object.keys(REGISTER_PAYLOAD) as RegisterCommandType[];
it.each(registerTypes)('scales the listed %s payload paths', async type => {
  expect(COMMAND_WIRE[type], type).toBe('register-wire');
  const send = vi.fn(async (_batch: { type: RegisterCommandType; payload: object }[]) => ({ kind: 'results', results: [] }));
  await createVendureRegisterTransport({ send }, options).send([{ ...closure, type, payload: payloads[type] }]);
  const [[sent]] = send.mock.calls[0];
  expect(sent.type, type).toBe(type);
  for (const { path } of REGISTER_PAYLOAD[type]) checkPath(sent.payload, path, 7000);
  if (type === 'register.closure.submit') for (const path of ['number', 'unsyncedCount']) checkPath(sent.payload, path, 4);
});
const counters = { lastClosureNumber: 250, perpetualSalesTotalMinor: 250, perpetualRefundsTotalMinor: 250 };
const storeTotals = { cash: 250, card: 250 };
const units = { ...options, capabilities: options.capabilities() };
it('rounds every listed read path by its rule', () => {
  const amounts = storeTotals, counters = { number: 12, printCount: 2, unsyncedCount: 4, correctionsCount: 1 };
  const correction = { id: 8, type: 'recount', created_at: 'date', actor: { id: 'a', name: 'actor' }, approver: null, reason: 'reason',
    figures: { expected_delta: amounts, counted: amounts, variance: amounts, cash_delta: 250, sales_delta: 250, refunds_delta: 250 } } as const;
  const converted = {
    closure: vendureStoreClosureToIso({ id: 'c', registerId: 'r', sessionId: 's', openedAt: 'open', closedAt: 'close', reason: 'reason', ...counters,
      expected: amounts, tillExpected: amounts, counted: amounts, variance: amounts, openingFloat: { counted: 250, expected: 250 }, corrections: [correction],
      periodSalesTotalMinor: 250, periodRefundsTotalMinor: 250, perpetualSalesTotalMinor: 250, perpetualRefundsTotalMinor: 250, unsyncedTotalMinor: 250 }, units),
    register: vendureRegisterInfoToIso({ id: 'r', name: 'Till', defaultFloatMinor: 250,
      counters: { lastClosureNumber: 250, perpetualSalesTotalMinor: 250, perpetualRefundsTotalMinor: 250 } }, units),
    refund: vendureStoreRefundToIso({ id: 'f', orderId: 'o', refundedAt: 'date', currency: 'JPY', amountMinor: 250 }, units),
    outcome: vendureSettleOutcomeToIso({ kind: 'changed', status: 'paid', capturedMinor: 250 }, units),
    capabilities: vendureCapabilitiesToIso({ ...units.capabilities, registerApproval: { thresholdMinor: 250 } }, units),
  };
  for (const key of Object.keys(READS) as (keyof ReadTypes)[]) for (const { path, rule } of READS[key]) checkPath(converted[key], path, rule === 'floor-bound' ? 2 : 3);
  expect(converted.closure).toMatchObject({ ...counters, corrections: [{ id: 8 }] });
});
it('scales every listed write path', () => {
  const request = { storeOrderId: 'o', clientOrderId: 'c', attemptId: 'a' };
  const converted = { recount: { counted: vendureRecountCountedToStore(totals, units) },
    pay: vendureSettlePayToStore({ ...request, currency: 'JPY', payments: [{ id: 'p', method: 'cash', amountMinor: 70, tenderedMinor: 70 }] }, units),
    reverse: vendureSettleReverseToStore({ ...request, legs: [{ paymentId: 'p', commandId: 'v', amountMinor: 70 }] }, units) };
  for (const key of Object.keys(WRITES) as (keyof WriteTypes)[]) for (const { path } of WRITES[key]) checkPath(converted[key], path, 7000);
});
it.each(registerTypes)('rounds each %s result money path half away from zero', async type => {
  const register = { session: { expected: storeTotals, openingFloatMinor: 250 }, counters, closure: { expected: storeTotals, variance: storeTotals } };
  const send = async ([{ id }]: { id: string }[]) => ({ kind: 'results', results: [{ id, status: 'applied', register }] });
  const envelope = { ...closure, type, payload: payloads[type] };
  const { results: [answer] } = await createVendureRegisterTransport({ send }, options).send([envelope]);
  for (const { path } of REGISTER_RESULT) checkPath(answer.register, path, 3);
  checkPath(answer.register, 'counters.lastClosureNumber', 250);
});
const errorCases = [{ options, raw: 250, halfAway: 3, floorBound: 2 },
  { options: { ...options, currency: 'KWD', precision: 2 }, raw: 25, halfAway: 250, floorBound: 250 },
];
it.each(registerTypes.flatMap(type => ['rejected', 'duplicate'].map(status => ({ type, status }))))('converts each $type $status error path by its rule', async ({ type, status }) => {
  for (const { options: store, raw, halfAway, floorBound } of errorCases) for (const [code, paths] of Object.entries(ERROR_DATA[type])) {
    if (!paths.length) continue;
    const data = code === 'register_closure_number_invalid' ? { counters: { lastClosureNumber: raw, perpetualSalesTotalMinor: raw, perpetualRefundsTotalMinor: raw } }
      : { sessionId: 'session', thresholdMinor: raw, variance: { cash: raw, card: raw } };
    const send = async ([{ id }]: { id: string }[]) => ({ kind: 'results', results: [{ id, status, error: { code, data } }] });
    const envelope = { ...closure, type, payload: payloads[type] };
    const { results: [answer] } = await createVendureRegisterTransport({ send }, store).send([envelope]);
    for (const { path, rule } of paths) checkPath(answer.error.data, path, rule === 'floor-bound' ? floorBound : halfAway);
    if (code === 'register_closure_number_invalid') checkPath(answer.error.data, 'counters.lastClosureNumber', raw);
  }
});
