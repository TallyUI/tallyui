import { useEffect, useRef, useState, type JSX } from 'react';
import { useWindowDimensions, View } from 'react-native';
import { ConnectorUnauthorizedError, useFormatMoney, wireMethodOf, type PaymentMethodDescriptor, type PaymentMethodKind } from '@tallyui/core';
import { tenderCorrectionBlock, type CorrectTenderInput, type PosOrder, type PosOrderPayment, type TillSession } from '@tallyui/pos';
import { useT } from '../i18n';
import { tenderText } from '../register/register-count';
import { Button } from '../ui/button';
import { Dialog, DialogBody, DialogClose, DialogContent, DialogTitle } from '../ui/dialog';
import { IconButton } from '../ui/icon-button';
import { XIcon } from '../ui/icon/x-icon';
import { RadioGroup, RadioGroupItem } from '../ui/radio-group';
import { Text } from '../ui/text';
import { changeText, checkText, multiplesText, type AnswerFacts, type ChangeAnswer, type CheckAnswer } from './sale-payments-text';

export interface SalePaymentsProps {
  order: PosOrder;
  /** The store's payment methods, in the order the choices are listed. */
  paymentMethods: readonly PaymentMethodDescriptor[];
  /** The store lists `tenderCorrection`. Without it there is no button. */
  offered?: boolean;
  /** Default true. Offline nothing can be changed or checked. */
  online?: boolean;
  /** This till's register and its session, for `tenderCorrectionBlock`. */
  till?: TillSession;
  /** The sale has a refund the store did not refuse. */
  refunded?: boolean;
  /** A later stored sale took this one's place. */
  replaced?: boolean;
  /** The register the sale was taken on, named when a change has to be made there. */
  registerName?: string;
  /** Who makes the change. Without it there is no button. */
  cashier?: { id: string; name?: string };
  /** `useOrderOutbox().correctTender`. Without it there is no button. */
  onChange?: (input: CorrectTenderInput) => Promise<ChangeAnswer>;
  /** `useOrderOutbox().checkTenderCorrection`. */
  onCheck?: (input: { orderId: string; paymentId: string }) => Promise<CheckAnswer>;
  /** The host's gate before a change is sent: the approver, or `null` to send nothing. */
  approve?: (payment: { orderId: string; paymentId: string }) => Promise<{ approvedBy: string; approvedByName?: string } | null>;
}
type Method = { method: PaymentMethodKind; methodId?: string };
/** `holds`: shown only while it is true of this payment as the order has it now. */
type Message = { text: string; about?: { paymentId: string; holds: (payment: PosOrderPayment) => boolean } };
const changesOf = (payment?: PosOrderPayment) => payment?.correctedFrom?.length ?? 0;

/** The payments of a finished sale. One recorded by hand can be recorded under another method; the record changes, no money moves. */
export function SalePayments(props: SalePaymentsProps): JSX.Element {
  // Another sale starts afresh: its sheet, sentence and running request are not this one's.
  return <Payments key={props.order.id} {...props} />;
}

function Payments({ order, paymentMethods, offered, online = true, till, refunded = false, replaced = false, registerName, cashier, onChange, onCheck, approve }: SalePaymentsProps): JSX.Element {
  const t = useT();
  const formatMoney = useFormatMoney();
  const { height: windowHeight } = useWindowDimensions();
  const [open, setOpen] = useState(false);
  // The payment as it was when the sheet opened: a yes changes the stored one before the answer arrives.
  const [picked, setPicked] = useState<PosOrderPayment>();
  const [choice, setChoice] = useState('');
  const [error, setError] = useState<string>();
  const [message, setMessage] = useState<Message>();
  const [busy, setBusy] = useState(false);
  const running = useRef(false); // Synchronous: two presses before a render ask once.
  const mounted = useRef(false);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const payments = useRef(order.payments);
  useEffect(() => { payments.current = order.payments; }, [order.payments]);
  const isShown = (paymentId: string) => mounted.current && payments.current.some(({ id }) => id === paymentId);

  const money = (amount: number) => formatMoney({ amount, currency: order.currency }) ?? '';
  // A method named like its kind is stored without an id (`tenderOf`).
  const descriptorOf = ({ method, methodId }: Method) => paymentMethods.find((descriptor) => (methodId === undefined
    ? descriptor.id === method && wireMethodOf(descriptor) === method : descriptor.id === methodId));
  const nameOf = (method: Method) => descriptorOf(method)?.title ?? tenderText(method.method, t);
  const choicesFor = (payment: PosOrderPayment) => paymentMethods.filter((descriptor) => descriptor.capture.mode === 'manual' && !descriptor.unavailable
    && descriptor.kind !== 'stored_value' && descriptor !== descriptorOf(payment)
    && !(payment.method === 'cash' && payment.methodId === undefined && wireMethodOf(descriptor) === 'cash'));
  const factsOf = (payment: PosOrderPayment, to: Method, step = descriptorOf(to)?.defaults.rounding?.incrementMinor): AnswerFacts => ({
    from: nameOf(payment), to: nameOf(to), amount: money(payment.amountMinor), ...(step && { increment: money(step) }), registerName,
  });

  /** One request at a time, `approve` included. */
  async function run(work: () => Promise<void>) {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setError(undefined);
    setMessage(undefined);
    try {
      await work();
    } finally {
      running.current = false;
      if (mounted.current) setBusy(false);
    }
  }

  const choices = picked ? choicesFor(picked) : [];
  const chosen = choices.find(({ id }) => id === choice);
  const step = chosen && wireMethodOf(chosen) === 'cash' ? chosen.defaults.rounding?.incrementMinor : undefined;
  const offStep = picked && chosen && step && picked.amountMinor % step !== 0
    ? multiplesText(t, money(picked.amountMinor), chosen.title, money(step)) : undefined;
  const canSend = !!picked && !!chosen && !offStep && !!onChange && !!cashier?.id && online && !!offered;
  const alert = offStep ?? error;

  const change = () => run(async () => {
    if (!canSend) return;
    const target = { orderId: order.id, paymentId: picked.id };
    const to = { method: wireMethodOf(chosen), methodId: chosen.id };
    const facts = factsOf(picked, to);
    const before = changesOf(order.payments.find(({ id }) => id === picked.id));
    let approval: Awaited<ReturnType<NonNullable<typeof approve>>> = null;
    if (approve) {
      try { approval = await approve(target); } catch { return; }
      if (!approval || !isShown(picked.id)) return;
    }
    let answer: ChangeAnswer;
    try {
      answer = await onChange({ ...target, to, by: cashier.id, ...(cashier.name !== undefined && { byName: cashier.name }),
        ...(approval && { approvedBy: approval.approvedBy, ...(approval.approvedByName !== undefined && { approvedByName: approval.approvedByName }) }) });
    } catch (failure) {
      if (!isShown(picked.id)) return;
      if (failure instanceof ConnectorUnauthorizedError) return setError(t('sale_payments.unauthorized'));
      setOpen(false);
      // The change may be on record: then the row says it is not confirmed, or changed, and this sentence is not shown.
      return setMessage({ text: t('sale_payments.unavailable'), about: { paymentId: picked.id, holds: (now) => !now.correction && changesOf(now) === before } });
    }
    if (!isShown(picked.id)) return;
    const sentence = changeText(t, answer, facts);
    if (sentence) return setError(sentence);
    setOpen(false);
    if (answer.kind === 'done') setMessage({ text: t('sale_payments.done', { method: nameOf({ ...to, methodId: answer.methodId }) }) });
  });

  const check = (payment: PosOrderPayment, correction: NonNullable<PosOrderPayment['correction']>) => run(async () => {
    if (!onCheck || !online) return;
    let said: ReturnType<typeof checkText>;
    try {
      said = checkText(t, await onCheck({ orderId: order.id, paymentId: payment.id }), factsOf(payment, correction));
    } catch (failure) {
      said = { text: failure instanceof ConnectorUnauthorizedError ? t('sale_payments.check_unauthorized') : t('sale_payments.check_retry'), holds: 'waiting' };
    }
    if (!said || !isShown(payment.id)) return;
    const { text, holds } = said;
    setMessage({ text, ...(holds && { about: { paymentId: payment.id, holds: (now) => (holds === 'waiting'
      ? now.correction?.commandId === correction.commandId : changesOf(now) === changesOf(payment)) } }) });
  });

  const choose = (id: string) => { if (!running.current) { setChoice(id); setError(undefined); } };
  // A sentence goes when the order says otherwise, whoever settled the change.
  const about = message?.about;
  const shownMessage = !about || order.payments.some((payment) => payment.id === about.paymentId && about.holds(payment)) ? message?.text : undefined;
  const maxHeight = Math.max(320, windowHeight - 64);
  return (
    <View testID="sale-payments" className="gap-1">
      {order.payments.map((payment) => {
        const { id, correction } = payment, before = payment.correctedFrom?.at(-1);
        const canChange = offered && online && onChange && cashier?.id && choicesFor(payment).length > 0
          && (descriptorOf(payment)?.capture.mode ?? 'manual') === 'manual'
          && !tenderCorrectionBlock(order, payment, { till, refunded, replaced });
        return (
          <View key={id} testID={`sale-payment-${id}`} className="gap-1 border-b border-border py-2">
            <View className="flex-row items-center justify-between gap-2">
              <Text className="flex-1 text-base text-foreground">{nameOf(payment)}</Text>
              <Text className="text-sm tabular-nums text-foreground">{money(payment.amountMinor)}</Text>
            </View>
            {before ? <Text testID={`sale-payment-changed-${id}`} className="text-sm text-muted-foreground">{t('sale_payments.changed_from', { method: nameOf(before) })}</Text> : null}
            {correction ? <>
              <Text testID={`sale-payment-waiting-${id}`} className="text-sm text-foreground">{t('sale_payments.waiting', { old: nameOf(payment), new: nameOf(correction) })}</Text>
              {online ? null : <Text className="text-sm text-muted-foreground">{t('sale_payments.offline')}</Text>}
              {onCheck ? <Button testID={`sale-payment-check-${id}`} variant="outline" className="self-start" disabled={busy || !online} onPress={() => check(payment, correction)}>
                <Text>{t('sale_payments.check_again')}</Text>
              </Button> : null}
            </> : null}
            {canChange ? <Button testID={`sale-payment-change-${id}`} variant="outline" className="self-start" disabled={busy}
              onPress={() => { if (running.current) return; setPicked(payment); setChoice(''); setError(undefined); setMessage(undefined); setOpen(true); }}>
              <Text>{t('sale_payments.change')}</Text>
            </Button> : null}
          </View>
        );
      })}
      <View accessibilityLiveRegion="polite">
        {shownMessage ? <Text testID="sale-payments-message" className="text-sm text-foreground">{shownMessage}</Text> : null}
      </View>
      {picked ? (
        <Dialog open={open && order.payments.some(({ id }) => id === picked.id)} onOpenChange={(next) => { if (!next && !running.current) setOpen(false); }}>
          <DialogContent testID="tender-change-sheet" className="flex-col overflow-hidden" style={{ maxHeight }}>
            <DialogTitle className="pr-6">{t('sale_payments.change')}</DialogTitle>
            <DialogClose asChild>
              <IconButton variant="ghost" size="sm" className="absolute right-1 top-3 h-11 w-11" testID="tender-change-dismiss" disabled={busy} accessibilityLabel={t('common.close')}>
                <XIcon size={18} />
              </IconButton>
            </DialogClose>
            <DialogBody>
              <Text className="text-base text-foreground">{t('sale_payments.subject', { method: nameOf(picked), amount: money(picked.amountMinor) })}</Text>
              <RadioGroup aria-label={t('sale_payments.change')} value={choice} disabled={busy} onValueChange={choose}>
                {choices.map(({ id, title }) => (
                  <View key={id} className="min-h-11 flex-row items-center gap-2">
                    <RadioGroupItem value={id} aria-label={title} />
                    <Text className="flex-1 text-base text-foreground" onPress={() => choose(id)}>{title}</Text>
                  </View>
                ))}
              </RadioGroup>
              <Text className="text-sm text-muted-foreground">{t('sale_payments.record_only')}</Text>
            </DialogBody>
            {alert ? <Text role="alert" className="text-sm text-destructive">{alert}</Text> : null}
            <Button testID="tender-change-confirm" disabled={busy || !canSend} onPress={change}>
              <Text>{chosen ? t('sale_payments.confirm', { method: chosen.title }) : t('sale_payments.change')}</Text>
            </Button>
          </DialogContent>
        </Dialog>
      ) : null}
    </View>
  );
}
