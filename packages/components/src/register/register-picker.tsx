import { ScrollView, View } from 'react-native';
import { cn } from '@tallyui/theme';

import { useIntlLocale, useT } from '../i18n';
import { zoneOption } from '../lib/zone-option';
import { shortTime } from '../sale/since-text';
import { useRowChevronSize } from '../scale/sort-icon-size';
import { usePointer } from '../scale/use-pointer';
import { Button } from '../ui/button';
import { EmptyState } from '../ui/empty-state';
import { CashRegisterIcon } from '../ui/icon/cash-register-icon';
import { ChevronRightIcon } from '../ui/icon/chevron-right-icon';
import { ExternalLinkIcon } from '../ui/icon/external-link-icon';
import { ListRow } from '../ui/list-row';
import { StatusBadge } from '../ui/status-badge';
import { Text } from '../ui/text';

export interface RegisterPickerRegister {
  id: string;
  name: string;
  /** The register's live state, from the store's registers list. Absent: the row reads "Not opened". */
  status?: 'open' | 'counting' | 'closed';
  /** Who holds that state: the cashier who opened the open session, or who is counting it. */
  actor?: string;
  /** When the open session started: an ISO 8601 string with an offset (`Z` or `±hh:mm`; one without is read as device-local time) or epoch milliseconds. Empty or unparseable reads as absent. */
  openedAt?: string | number;
  /** The register's last closure, shown on a closed row; `closedAt` takes the same forms as `openedAt`. No `number`: the row reads just "Closed". */
  lastClosure?: { number: number | string; closedAt?: string | number };
  /** `RegisterInfo.currencyMismatch`. `other`: the row says so in place of its state and cannot be chosen (`bindRegister` refuses it). `unknown` changes nothing. */
  currencyMismatch?: 'other' | 'unknown';
}

export interface RegisterPickerProps {
  /** The app's own list of registers for this store; there's no `useRegisterSession` yet to bind. */
  registers: RegisterPickerRegister[];
  onPick: (id: string) => void;
  /** The store's IANA zone, for the dates and times under each register. Default: the device's. */
  timezone?: string;
  /** Shows v2's footnote under the rows, "Change it later from your avatar · Switch register.". Set it only when the app offers that switch. Default `false`. */
  switchHint?: boolean;
  /** The store's registers could not be loaded: the picker draws v2's gate card instead of the rows, prompt and footnote. Default `false`. */
  unreachable?: boolean;
  /** Shown on the unreachable card as "Try again"; omit it and the card has no retry. */
  onRetry?: () => void;
  /** Shown on the unreachable card as "Register guide" with an external-link glyph; omit it and the card has no guide link. The app opens its own guide. */
  onOpenGuide?: () => void;
  className?: string;
}

/** An ISO string or epoch ms that names a real moment; '', 0, negatives and unparseable strings are absent. */
function validWhen(value: string | number | undefined | null): string | number | undefined {
  if (typeof value === 'number') return Number.isFinite(value) && value > 0 ? value : undefined;
  if (typeof value === 'string' && value.trim() !== '' && !Number.isNaN(new Date(value).getTime())) return value;
  return undefined;
}

/** A closure number worth printing: any finite number (0 included) or a non-empty string. */
function validNumber(value: number | string | undefined | null): number | string | undefined {
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined;
  if (typeof value === 'string' && value.trim() !== '') return value;
  return undefined;
}

/**
 * The register-choice screen: shown before a till is bound to any register. Port provenance
 * (ADR-032 amendment 1): WCPOS `next` `3b5331b5c` `register-picker.tsx`.
 *
 * Neutral change: the app supplies `registers` and binds on `onPick` itself — TallyUI has no
 * `useRegisterBinding` concept; binding is entirely the app's own (ADR-032 amendment 1).
 * The picker uses v2's flush list without a card, with a prompt above the rows and an optional footnote below.
 * Each register is a `ListRow`: v2's flush 56 pt row with a hairline.
 * Each row shows the register's live state when the app passes `status` (v2's picker badge: open
 * since, counting, closed with the last closure), and 'Not opened' when it does not.
 * When the store's registers are unreachable, v2's gate card replaces the list with optional retry and guide controls.
 */
export function RegisterPicker({ registers, onPick, timezone, switchHint, unreachable, onRetry, onOpenGuide, className }: RegisterPickerProps) {
  const t = useT();
  // v2's gate row is 36 px: Try again at Button sm height and Register guide at text height. A coarse pointer keeps both at 44 px.
  const coarse = usePointer() === 'coarse';
  const locale = useIntlLocale();
  const rowChevronSize = useRowChevronSize();
  const showRows = !unreachable && registers.length > 0;
  const centreContent = !showRows;
  return (
    <View testID="register-picker" className={className}>
        {/* flex-1's zero flex-basis can collapse the native list when the host gives the picker no height.
            Keep the content container flex-grow too. flex-1 clips the centred card's top on short screens. */}
        <ScrollView
          className="flex-grow"
          contentContainerClassName={centreContent ? 'flex-grow justify-center' : undefined}
        >
          {unreachable ? (
            <EmptyState
              testID="register-picker-unreachable"
              icon={CashRegisterIcon}
              title={t('register.unreachable_title')}
              description={t('register.unreachable_description')}
            >
              {(onRetry || onOpenGuide) && (
                <>
                  {onRetry && (
                    <Button testID="register-picker-unreachable-retry" variant="ghost" size="sm"
                      className={coarse ? 'min-h-11' : undefined} onPress={onRetry}>
                      <Text>{t('register.try_again')}</Text>
                    </Button>
                  )}
                  {onOpenGuide && (
                    <Button testID="register-picker-unreachable-guide" variant="link" size="sm" role="link"
                      className={cn('gap-1 px-0', coarse ? 'h-11' : 'h-auto py-0')} onPress={onOpenGuide}>
                      <Text>{t('register.guide')}</Text>
                      <View aria-hidden className="text-primary"><ExternalLinkIcon size={12} className="text-primary" /></View>
                    </Button>
                  )}
                </>
              )}
            </EmptyState>
          ) : registers.length === 0 ? (
            <EmptyState testID="register-picker-empty" icon={CashRegisterIcon} title={t('register.no_registers')} />
          ) : (
            <Text testID="register-picker-prompt" className="text-muted-foreground px-3 pt-3 pb-1">
              {t('register.which_register')}
            </Text>
          )}
          {showRows && registers.map((register) => {
            const { status, actor, openedAt, lastClosure } = register;
            let label: string;
            let detail: string | undefined;
            let variant: 'ok' | 'warning' | 'muted' | undefined;
            const refused = register.currencyMismatch === 'other';
            if (refused) {
              label = t('common.other_currency');
            } else if (status === 'open') {
              const when = validWhen(openedAt);
              label = when === undefined ? t('register.status_open') : t('register.status_open_since', { time: shortTime(when, locale, timezone) });
              detail = actor;
              variant = 'ok';
            } else if (status === 'counting') {
              label = t('register.status_counting');
              detail = actor;
              variant = 'warning';
            } else if (status === 'closed') {
              label = t('register.status_closed');
              variant = 'muted';
              const n = validNumber(lastClosure?.number);
              const when = validWhen(lastClosure?.closedAt);
              if (n !== undefined) {
                detail = when === undefined ? t('register.status_last_closure', { n }) : t('register.status_last_closure_on', {
                  n, date: new Date(when).toLocaleDateString(locale, { day: 'numeric', month: 'short', ...zoneOption(timezone) }),
                  time: shortTime(when, locale, timezone),
                });
              }
            } else {
              label = t('register.not_opened');
            }
            const line = detail ? t('register.status_line', { status: label, detail }) : label;
            return (
              <ListRow
                key={register.id}
                testID={`register-picker-row-${register.id}`}
                disabled={refused}
                onPress={() => onPick(register.id)}
                trailing={!refused && <ChevronRightIcon size={rowChevronSize} className="text-muted-foreground" />}
              >
                <Text numberOfLines={1} className="font-medium">{register.name}</Text>
                {variant ? (
                  <StatusBadge testID={`register-picker-row-${register.id}-status`} variant={variant} label={line} />
                ) : (
                  <Text testID={`register-picker-row-${register.id}-status`} className="text-sm text-foreground shrink">{line}</Text>
                )}
              </ListRow>
            );
          })}
          {switchHint && showRows && (
            <Text testID="register-picker-switch-hint" className="text-muted-foreground text-xs px-3 py-2">
              {t('register.switch_hint')}
            </Text>
          )}
        </ScrollView>
    </View>
  );
}
