// Port of WCPOS v2 (monorepo next) packages/core/src/components/product/tax-based-on/ (index.tsx and
// display-current-tax-rates.tsx) and packages/components/src/derivation/; MIT, WCPOS. The copy is v2's core.json English.
import { useState, type ReactNode } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import type { TFunction } from 'i18next';
import type { woocommerceTax } from '@tallyui/core';
import type { TaxDerivation, TaxRateWhy } from '@tallyui/pos';
import { Popover } from '@tallyui/primitives';
import { cn } from '@tallyui/theme';
import { useT } from '../i18n';
import { useShortcutBlock } from '../shell/shortcuts';
import { Button } from '../ui/button';
import { ChevronDownIcon } from '../ui/icon/chevron-down-icon';
import { XIcon } from '../ui/icon/x-icon';
import { Text } from '../ui/text';

type TaxBasedOn = woocommerceTax.TaxBasedOn;
type StepState = 'fact' | 'result' | 'failed' | 'quiet';

export interface TaxBasedOnProps {
  derivation: TaxDerivation;
  /** "Change in Settings › Tax"; the link shows only when given. */
  onChangeSetting?: () => void;
  /** "View all tax rates"; the footer shows only when given. */
  onViewAllRates?: () => void;
  /** Country code to display name; defaults to Intl.DisplayNames('en', region) as "{Name} ({CODE})", the code alone if Intl lacks it. */
  countryName?: (code: string) => string;
  className?: string;
}

const SETTING_KEY: Record<TaxBasedOn, string> = {
  shipping: 'tax_settings.option_shipping', billing: 'tax_settings.option_billing', base: 'tax_settings.option_base',
};
const VALUE_KEY: Record<TaxBasedOn, string> = { ...SETTING_KEY, base: 'tax_based_on.value_base' };
const FALLBACK_KEY: Record<NonNullable<TaxDerivation['fallback']>, string> = {
  'shipping-to-billing': 'tax_based_on.fallback_shipping_to_billing',
  'shipping-to-shop': 'tax_based_on.fallback_shipping_to_shop',
  'billing-to-shop': 'tax_based_on.fallback_billing_to_shop',
};
const BEAD: Record<StepState, string> = {
  fact: 'bg-muted-foreground', result: 'bg-foreground', failed: 'bg-destructive', quiet: 'border-2 border-border',
};
/** v2's TABLE_HEAD_TEXT, as cart-columns' heads draw it. */
const CAPTION = 'text-xs font-medium uppercase tracking-wide text-muted-foreground';
const FIELDS = [['country', 'common.country'], ['state', 'common.state'], ['city', 'common.city'], ['postcode', 'common.postcode']] as const;
// zIndex 50 matches the Content's z-50 and a Dialog's fixed z-50 layer, as the menus' overlay (dropdown-menu): without it the
// overlay stacks under an open Dialog, which then takes the press.
const overlayStyle = [StyleSheet.absoluteFill, { zIndex: 50 }];

function intlCountryName(code: string): string {
  try {
    const name = new Intl.DisplayNames(['en'], { type: 'region' }).of(code.toUpperCase());
    return name && name !== code.toUpperCase() ? `${name} (${code.toUpperCase()})` : code;
  } catch {
    return code;
  }
}

function whyText(why: TaxRateWhy, countryName: (code: string) => string, t: TFunction): string {
  switch (why.field) {
    case 'postcode': return t('tax_based_on.why_postcode', { pattern: why.pattern });
    case 'country': return t('tax_based_on.why_country', { country: countryName(why.country) });
    case 'anywhere': return t('tax_based_on.why_anywhere');
    default: return why.field;
  }
}

function postalLine(location: woocommerceTax.TaxAddress, countryName: (code: string) => string): string {
  const local = [location.city, location.state, location.postcode].filter(Boolean).join(' ');
  return [local, location.country ? countryName(location.country) : ''].filter(Boolean).join(', ') || '—';
}

function Step({ n, state, label, title, detail, last, children }: { n: number; state: StepState; label: string;
  title?: string; detail?: string; last?: boolean; children?: ReactNode }) {
  return (
    <View testID={`tax-based-on-step-${n}`} dataSet={{ state }} className="flex-row gap-3">
      <View className="items-center pt-0.5">
        <View className={cn('size-4 items-center justify-center rounded-full', BEAD[state])}>
          {state === 'failed' ? <View className="text-destructive-foreground"><XIcon size={10} strokeWidth={3} className="text-destructive-foreground" /></View> : null}
        </View>
        {last ? null : <View className={cn('mt-1 w-0.5 flex-1 bg-border', (state === 'failed' || state === 'quiet') && 'opacity-50')} />}
      </View>
      <View className={cn('min-w-0 flex-1 gap-0.5', !last && 'pb-4')}>
        <Text className={CAPTION}>{label}</Text>
        {title ? <Text className="text-base font-semibold text-foreground">{title}</Text> : null}
        {detail ? <Text className="text-sm text-muted-foreground">{detail}</Text> : null}
        {children}
      </View>
    </View>
  );
}

function RateLine({ testID, name, why, percent, strong }: { testID: string; name: string; why?: string; percent: string; strong?: boolean }) {
  const t = useT();
  return (
    <View testID={testID} className={cn('flex-row items-baseline gap-3', strong ? 'min-h-8' : 'min-h-6')}>
      <Text className={cn('min-w-0 flex-1 text-base', strong ? 'font-semibold text-foreground' : 'pl-3 text-muted-foreground')}>
        {name}{why ? <Text className="text-muted-foreground">{`${t('common.detail_separator')}${why}`}</Text> : null}
      </Text>
      <Text className={cn('w-16 text-right text-base tabular-nums', strong ? 'font-semibold text-foreground' : 'text-muted-foreground')}>{percent}</Text>
    </View>
  );
}

/**
 * v2's "Tax based on" trigger under the product table, and its popover: how the cart's tax rates were derived, from the
 * setting, through the address used, to the rates that match it. A popover, not a hover card: a touch screen has no hover.
 * Rate names show as the store gives them (this package has no HTML-entity decoder yet).
 */
export function TaxBasedOn({ derivation, onChangeSetting, onViewAllRates, countryName = intlCountryName, className }: TaxBasedOnProps) {
  const [open, setOpen] = useState(false);
  const t = useT();
  // #1545 ruling (a): a picker silences chords while open
  useShortcutBlock(open);
  const { taxBasedOn, failure, classes, location } = derivation;
  const setting = t(SETTING_KEY[taxBasedOn]);
  const none = classes.length === 0;
  const country = () => countryName(location.country);
  const ratesTitle = derivation.noRateCause === 'not-covered' ? t('tax_based_on.rates_not_covered', { country: country() })
    : derivation.noRateCause === 'no-rate-for-country' ? t('tax_based_on.no_rate_for_country', { country: country() })
    : t('tax_based_on.no_rate');

  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger testID="tax-based-on-trigger" dataSet={{ tone: none ? 'bad' : 'normal' }} accessibilityLabel={t('tax_based_on.trigger_label', { setting })}
        className={cn('min-h-11 min-w-0 shrink flex-row items-center gap-1 rounded-md px-1', className)}>
        {none
          ? <Text testID="tax-based-on-warning" className="text-sm font-bold text-destructive">!</Text>
          : <Text testID="tax-based-on-percent" className="text-sm text-muted-foreground">%</Text>}
        <Text testID="tax-based-on-value" numberOfLines={1} className={cn('shrink text-sm', none ? 'text-destructive' : 'text-foreground')}>
          {t(VALUE_KEY[taxBasedOn])}
        </Text>
        <ChevronDownIcon size={16} className="text-muted-foreground" />
      </Popover.Trigger>
      <Popover.Portal>
        {/* Hidden from keyboard and screen readers as the menu overlays (#2178): RN-web drops accessibilityElementsHidden, so aria-hidden; focusable={false} for Android. */}
        <Popover.Overlay testID="tax-based-on-overlay" style={overlayStyle}
          tabIndex={-1} focusable={false} accessible={false} importantForAccessibility="no" aria-hidden accessibilityElementsHidden />
        <Popover.Content testID="tax-based-on-content" side="top" align="start" sideOffset={4}
          aria-label={t('tax_based_on.title')} aria-labelledby={undefined} aria-describedby={undefined}
          className="z-50 max-h-full w-96 max-w-full rounded-lg border border-border bg-popover p-2">
          <ScrollView className="min-h-0 shrink" contentContainerClassName="p-2">
            <Step n={1} state="fact" label={t('tax_based_on.calculated_from')} title={setting}>
              {onChangeSetting ? (
                <Button variant="link" size="sm" role="link" testID="tax-based-on-change-setting" onPress={onChangeSetting}
                  className="h-11 self-start px-0">
                  <Text>{t('tax_based_on.change_setting')}</Text>
                </Button>
              ) : null}
            </Step>
            {failure === 'address' ? (
              <Step n={2} state="failed" label={t('tax_based_on.no_address')}
                title={t(taxBasedOn === 'billing' ? 'tax_based_on.no_billing_address' : 'tax_based_on.no_shipping_address')}
                detail={t('tax_based_on.add_address_hint')}>
                <AddressFields location={location} />
              </Step>
            ) : (
              <Step n={2} state="fact" label={t(derivation.fromOrder ? 'tax_based_on.order_address' : 'tax_based_on.shop_address')}
                title={postalLine(location, countryName)} detail={derivation.fallback ? t(FALLBACK_KEY[derivation.fallback]) : undefined}>
                <AddressFields location={location} />
              </Step>
            )}
            {failure === 'address' ? <Step n={3} last state="quiet" label={t('tax_based_on.matching_rates')} detail={t('tax_based_on.none')} />
              : failure === 'rates' ? <Step n={3} last state="failed" label={t('tax_based_on.no_matching_rate')} title={ratesTitle}
                detail={t('tax_based_on.add_rate_hint')} />
              : (
                <Step n={3} last state="result" label={t('tax_based_on.matching_rates')}>
                  <View className="mt-2">
                    {classes.map((group, index) => (
                      <View key={group.slug} className={index > 0 ? 'mt-1' : undefined}>
                        <RateLine strong testID={`tax-based-on-class-${group.slug}`} name={group.name} percent={group.percent} />
                        {group.rates.map((rate) => (
                          <RateLine key={rate.id} testID={`tax-based-on-rate-${rate.id}`} name={rate.name}
                            why={whyText(rate.why, countryName, t)} percent={rate.percent} />
                        ))}
                      </View>
                    ))}
                  </View>
                </Step>
              )}
          </ScrollView>
          {onViewAllRates ? (
            <View className="mt-1 border-t border-border pt-1">
              <Button variant="ghost" testID="tax-based-on-view-all" className="h-11 w-full justify-between px-2"
                onPress={() => { setOpen(false); onViewAllRates(); }}>
                <Text>{t('tax_based_on.view_all_rates')}</Text>
                <Text className="text-muted-foreground">›</Text>
              </Button>
            </View>
          ) : null}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

function AddressFields({ location }: { location: woocommerceTax.TaxAddress }) {
  const t = useT();
  return (
    <View className="mt-2 flex-row gap-3">
      {FIELDS.map(([field, key]) => (
        <View key={field} className="min-w-0 flex-1">
          <Text className={CAPTION} numberOfLines={1}>{t(key)}</Text>
          <Text testID={`tax-based-on-field-${field}`} numberOfLines={1}
            className={cn('text-base', location[field] ? 'text-foreground' : 'text-muted-foreground')}>{location[field] || '—'}</Text>
        </View>
      ))}
    </View>
  );
}
