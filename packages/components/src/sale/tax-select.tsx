import { Text } from 'react-native';
import { useT } from '../i18n';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../ui/select';

/** v2 tax-select.tsx: the Tax select's values live in two namespaces, `status:none` and `class:<id>` (`class:` is No class). */
const NOT_TAXABLE = 'status:none';
const classValue = (id: string) => `class:${id}`;

/** v2's one Tax select, in Add charge's dialog and a custom line's Edit. `testID` is the trigger's, and the prefix of each option's. */
export function TaxSelect({ testID, labelId, noTax, taxClass, showNoTax, taxClasses = [], disabled, onChange }: {
  testID: string; labelId: string; showNoTax?: boolean; taxClasses?: ReadonlyArray<{ id: string; label: string }>; disabled: boolean;
  /** `taxClass` is a class id, or `''` for No class; an id the list does not name shows as it is. Picking No tax keeps the class. */
  noTax: boolean; taxClass: string; onChange: (noTax: boolean, taxClass: string) => void;
}) {
  const t = useT();
  const options = [...(showNoTax ? [{ key: 'not-taxable', value: NOT_TAXABLE, label: t('pos_cart.no_tax') }] : []),
    { key: 'no-class', value: classValue(''), label: t('pos_cart.no_class') },
    ...taxClasses.map(({ id, label }) => ({ key: `class-${id}`, value: classValue(id), label }))];
  const value = showNoTax && noTax ? NOT_TAXABLE : classValue(taxClass);
  return <Select value={{ value, label: options.find((option) => option.value === value)?.label ?? taxClass }} disabled={disabled}
    onValueChange={(option) => { if (option) onChange(option.value === NOT_TAXABLE, option.value === NOT_TAXABLE ? taxClass : option.value.slice('class:'.length)); }}>
    <SelectTrigger testID={testID} className={disabled ? 'opacity-50' : undefined} accessibilityLabelledBy={labelId} accessibilityLabel={t('common.tax')}>
      <SelectValue placeholder={t('pos_cart.tax_class')} className="text-sm text-foreground" />
    </SelectTrigger>
    <SelectContent>
      {options.map((option) => <SelectItem key={option.key} testID={`${testID}-${option.key}`} value={option.value} label={option.label}>
        <Text className="text-sm text-popover-foreground">{option.label}</Text></SelectItem>)}
    </SelectContent>
  </Select>;
}
