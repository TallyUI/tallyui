import { ScrollView, View } from 'react-native';

import { useT } from '../i18n';
import { shortTime } from '../sale/since-text';
import { ChevronRightIcon } from '../ui/icon/chevron-right-icon';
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
}

export interface RegisterPickerProps {
  /** The app's own list of registers for this store; there's no `useRegisterSession` yet to bind. */
  registers: RegisterPickerRegister[];
  onPick: (id: string) => void;
  /** Shows v2's footnote under the rows, "Change it later from your avatar · Switch register.". Set it only when the app offers that switch. Default `false`. */
  switchHint?: boolean;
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
 */
export function RegisterPicker({ registers, onPick, switchHint, className }: RegisterPickerProps) {
  const t = useT();
  return (
    <View testID="register-picker" className={className}>
        <ScrollView>
          {registers.length > 0 && (
            <Text testID="register-picker-prompt" className="text-muted-foreground text-sm px-3 pt-2 pb-1">
              {t('register.which_register')}
            </Text>
          )}
          {registers.map((register) => {
            const { status, actor, openedAt, lastClosure } = register;
            let label: string;
            let detail: string | undefined;
            let variant: 'ok' | 'warning' | 'muted' | undefined;
            if (status === 'open') {
              const when = validWhen(openedAt);
              label = when === undefined ? t('register.status_open') : t('register.status_open_since', { time: shortTime(when) });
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
                  n, date: new Date(when).toLocaleDateString(undefined, { day: 'numeric', month: 'short' }),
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
                onPress={() => onPick(register.id)}
                trailing={<ChevronRightIcon size={16} className="text-muted-foreground" />}
              >
                <Text numberOfLines={1}>{register.name}</Text>
                {variant ? (
                  <StatusBadge testID={`register-picker-row-${register.id}-status`} size="caption" variant={variant} label={line} />
                ) : (
                  <Text testID={`register-picker-row-${register.id}-status`} className="text-muted-foreground text-xs shrink">{line}</Text>
                )}
              </ListRow>
            );
          })}
          {registers.length === 0 && (
            <Text testID="register-picker-empty" className="text-muted-foreground p-4">
              {t('register.no_registers')}
            </Text>
          )}
          {switchHint && registers.length > 0 && (
            <Text testID="register-picker-switch-hint" className="text-muted-foreground text-xs px-3 py-2">
              {t('register.switch_hint')}
            </Text>
          )}
        </ScrollView>
    </View>
  );
}
