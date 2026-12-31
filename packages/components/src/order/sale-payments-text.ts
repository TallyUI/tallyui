import type { TenderCorrectionOutcome } from '@tallyui/core';
import type { TenderCorrectionBlock } from '@tallyui/pos';
import type { useT } from '../i18n';

/** What `useOrderOutbox().correctTender` answers. */
export type ChangeAnswer = TenderCorrectionOutcome | { kind: 'blocked'; reason: TenderCorrectionBlock } | { kind: 'not_offered' };
/** What `useOrderOutbox().checkTenderCorrection` answers. */
export type CheckAnswer = TenderCorrectionOutcome | { kind: 'none' } | { kind: 'not_offered' };

export interface AnswerFacts {
  /** The method the payment had when the store was asked, and the one asked for. */
  from: string; to: string; amount: string;
  /** The rounding step of the method asked for, formatted. */
  increment?: string; registerName?: string;
}
type T = ReturnType<typeof useT>;
export const multiplesText = (t: T, amount: string, method: string, increment: string) => t('sale_payments.multiples', { amount, method, increment });

function blockText(t: T, reason: TenderCorrectionBlock, registerName?: string): string | undefined {
  switch (reason) {
    case 'other_register': return registerName ? t('sale_payments.other_register_named', { register: registerName }) : t('sale_payments.other_register');
    case 'counting': return t('sale_payments.counting');
    case 'session_closed': return t('sale_payments.session_closed');
    case 'refunded': return t('sale_payments.refunded');
    case 'not_by_hand': return t('sale_payments.not_by_hand');
    case 'waiting': return undefined; // The row says it.
    default: return t('sale_payments.unavailable');
  }
}

function refusedText(t: T, { reason, message }: { reason?: string; message: string }, { to, amount, increment }: AnswerFacts): string {
  if (reason === 'refunded') return t('sale_payments.refunded');
  if (reason === 'already_corrected') return t('sale_payments.already_corrected');
  if (reason === 'method_invalid') return t('sale_payments.method_invalid', { method: to });
  if (reason === 'off_rounding_increment' && increment) return multiplesText(t, amount, to, increment);
  return t('sale_payments.refused', { message });
}

/** The sentence that keeps the sheet open, or undefined when the sheet closes and the row says the rest. Never for `done`. */
export function changeText(t: T, answer: ChangeAnswer, facts: AnswerFacts): string | undefined {
  switch (answer.kind) {
    case 'blocked': return blockText(t, answer.reason, facts.registerName);
    case 'not_offered': return t('sale_payments.unavailable');
    case 'refused': return refusedText(t, answer, facts);
    case 'gone': return t('sale_payments.gone');
    case 'retry': return answer.sent ? undefined : t('sale_payments.not_sent');
    default: return undefined;
  }
}

/** The sentence after a check. `holds`: only while the change still waits, or only while no change was recorded since. */
export function checkText(t: T, answer: CheckAnswer, facts: AnswerFacts): { text: string; holds?: 'waiting' | 'unchanged' } | undefined {
  switch (answer.kind) {
    case 'done': return { text: t('sale_payments.done', { method: facts.to }) };
    case 'absent': return { text: t('sale_payments.absent', { method: facts.from }), holds: 'unchanged' };
    case 'gone': return { text: t('sale_payments.check_gone', { method: facts.from }) };
    case 'not_offered': return { text: t('sale_payments.unavailable') };
    case 'refused': return answer.unread ? { text: t('sale_payments.check_unread'), holds: 'waiting' } : { text: refusedText(t, answer, facts) };
    case 'retry': return { text: t('sale_payments.check_retry'), holds: 'waiting' };
    default: return undefined;
  }
}
