import { ScrollView, View } from 'react-native';

import { cn } from '@tallyui/theme';
import { useT } from '../i18n';
import { shortTime } from '../sale/since-text';
import { Button } from '../ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '../ui/card';
import { HStack } from '../ui/hstack';
import { ChevronRightIcon } from '../ui/icon/chevron-right-icon';
import { Text } from '../ui/text';
import { VStack } from '../ui/vstack';

export interface RegisterPickerRegister {
  id: string;
  name: string;
  /** The register's live state, from the store's registers list. Absent: the row reads "Not opened". */
  status?: 'open' | 'counting' | 'closed';
  /** Who holds that state: the cashier who opened the open session, or who is counting it. */
  actor?: string;
  /** When the open session started: an ISO 8601 string or epoch milliseconds. */
  openedAt?: string | number;
  /** The register's last closure, shown on a closed row. `closedAt` is ISO 8601 or epoch milliseconds. */
  lastClosure?: { number: number | string; closedAt?: string | number };
}

export interface RegisterPickerProps {
  /** The app's own list of registers for this store; there's no `useRegisterSession` yet to bind. */
  registers: RegisterPickerRegister[];
  onPick: (id: string) => void;
  className?: string;
}

/**
 * The register-choice screen: shown before a till is bound to any register. Port provenance
 * (ADR-032 amendment 1): WCPOS `next` `3b5331b5c` `register-picker.tsx`.
 *
 * Neutral change: the app supplies `registers` and binds on `onPick` itself — TallyUI has no
 * `useRegisterBinding` concept; binding is entirely the app's own (ADR-032 amendment 1).
 * Each row shows the register's live state when the app passes `status` (v2's picker badge: open
 * since, counting, closed with the last closure), and 'Not opened' when it does not.
 */
export function RegisterPicker({ registers, onPick, className }: RegisterPickerProps) {
  const t = useT();
  return (
    <Card testID="register-picker" className={className}>
      <CardHeader>
        <CardTitle>{t('register.choose_register')}</CardTitle>
      </CardHeader>
      <CardContent>
        <ScrollView>
          {registers.map((register) => {
            const { status, actor, openedAt, lastClosure } = register;
            let label: string;
            let detail: string | undefined;
            let tone: string | undefined;
            if (status === 'open') {
              label = openedAt === undefined ? t('register.status_open') : t('register.status_open_since', { time: shortTime(openedAt) });
              detail = actor;
              tone = 'bg-success';
            } else if (status === 'counting') {
              label = t('register.status_counting');
              detail = actor;
              tone = 'bg-warning';
            } else if (status === 'closed') {
              label = t('register.status_closed');
              tone = 'bg-muted-foreground';
              if (lastClosure) {
                const { number: n, closedAt } = lastClosure;
                detail = closedAt === undefined ? t('register.status_last_closure', { n }) : t('register.status_last_closure_on', {
                  n, date: new Date(closedAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short' }),
                });
              }
            } else {
              label = t('register.not_opened');
            }
            const statusText = (
              <Text testID={`register-picker-row-${register.id}-status`} className="text-muted-foreground text-sm">
                {detail ? `${label} · ${detail}` : label}
              </Text>
            );
            return (
              <Button
                key={register.id}
                testID={`register-picker-row-${register.id}`}
                variant="ghost"
                className="h-auto min-h-14 items-center justify-start py-2"
                onPress={() => onPick(register.id)}
              >
                <HStack className="w-full items-center">
                  <VStack space="none" className="flex-1">
                    <Text numberOfLines={1}>{register.name}</Text>
                    {status ? (
                      <HStack space="sm" className="items-center">
                        <View testID={`register-picker-row-${register.id}-dot`} className={cn('h-2 w-2 rounded-full', tone)} />
                        {statusText}
                      </HStack>
                    ) : statusText}
                  </VStack>
                  <View className="text-muted-foreground"><ChevronRightIcon size={16} className="text-muted-foreground" /></View>
                </HStack>
              </Button>
            );
          })}
          {registers.length === 0 && (
            <Text testID="register-picker-empty" className="text-muted-foreground p-4">
              {t('register.no_registers')}
            </Text>
          )}
        </ScrollView>
      </CardContent>
    </Card>
  );
}
