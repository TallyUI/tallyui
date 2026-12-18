import { useState, type JSX, type ReactNode } from 'react';
import { ScrollView, View } from 'react-native';
import { cn } from '@tallyui/theme';
import { useT } from '../i18n';
import { draws } from '../lib/draws';
import { MinTargetBand, useMinTarget } from '../scale/min-target';
import { usePointer } from '../scale/use-pointer';
import { IconButton } from '../ui/icon-button';
import { XIcon } from '../ui/icon/x-icon';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '../ui/tabs';
import { Text } from '../ui/text';
import { JsonTree, type JsonTreeProps } from './json-tree';

export interface RecordTab {
  value: string;
  label: string;
  content: ReactNode;
}

export interface RecordTabsProps {
  /** The record's own tabs, View first; JSON always follows (v2 RecordDialog). */
  tabs: RecordTab[];
  /** What the JSON tab shows: the record as the host holds it. Undefined still draws the tab, with JsonTree's "No data". */
  json: unknown;
  /** Passed to the JSON tab's JsonTree */
  copyText?: JsonTreeProps['copyText'];
  /** Passed to the JSON tab's JsonTree: on web, on a device that can hover, each copy button shows only while its line is hovered or the button is focused, as v2's JSON tab; touch-only devices and native always show them. Default true; no effect without `copyText`. */
  copyOnHover?: boolean;
  /** The tab to open on; an unknown value falls back to the first tab. `'json'` opens the JSON tab. */
  initialTab?: string;
  /** Drawn under the panels on every tab, as v2's RecordDialog footer, e.g. `<OrderDetailActions />`. Nothing is drawn when it is absent, `null`, a boolean, `0`, `NaN` or `''`. */
  footer?: ReactNode;
  /** v2's RecordDialog title, e.g. "Order #35895", drawn in a row above the tabs so every tab, JSON too, is titled.
   * Absent or '': no title row is drawn (unless onClose is passed). */
  title?: string;
  /** Draws v2's ✕ at the right of the title row and calls this on press; the row is drawn for it even without a title.
   * Under a coarse pointer the close slot holds the full touch band inside the header (v2's 48 px at Regular) so the tabs start below it. */
  onClose?: () => void;
  /** Default true: the tab row and the JSON tab keep a 16 px side gutter, for hosts whose panels pad themselves
   * (OrderDetail, ProductEditSheet's rows). Pass false when the host already pads the body, as OrderNoteSheet inside
   * DialogContent, so the tab row runs the full width of the fields as v2's note.jpg. */
  inset?: boolean;
  /** Default 'record-tabs'. */
  testID?: string;
  className?: string;
}

const JSON_TAB = 'json';
// Draw v2's RecordDialog tabs (underlined text, docs/v2-parity/screens/v2/note.jpg) over the shared segmented TabsList.
const TAB_LIST = 'h-auto flex-row rounded-none border-b border-border bg-transparent p-0';
const TAB_TRIGGER = 'flex-1 -mb-px rounded-none border-b-2 bg-transparent py-2.5 shadow-none';

/** v2's RecordDialog body without its dialog chrome: the record's tabs, then JSON. */
export function RecordTabs({ tabs, json, copyText, copyOnHover = true, initialTab, footer, title, onClose, inset = true, testID = 'record-tabs', className }: RecordTabsProps): JSX.Element {
  const t = useT();
  const coarse = usePointer() === 'coarse';
  const minTarget = useMinTarget();
  const [value, setValue] = useState(() =>
    initialTab === JSON_TAB || tabs.some(tab => tab.value === initialTab) ? (initialTab as string) : tabs[0]?.value ?? JSON_TAB);
  // A selected tab the host has since removed falls back to the first tab, as initialTab does (#1669 review S1).
  const active = value === JSON_TAB || tabs.some(tab => tab.value === value) ? value : tabs[0]?.value ?? JSON_TAB;
  // One tree whatever the tabs or json (#1640, #1641): every panel stays mounted and an inactive one is only hidden, so
  // switching tabs, a late json or an Edit tab coming and going never remounts the View tab's slots.
  const panel = (tabValue: string) => cn('min-h-0', active === tabValue ? 'flex-1' : 'hidden');

  return (
    <Tabs value={active} onValueChange={setValue}>
      <View testID={testID} className={cn('min-h-0 flex-1', className)}>
        {title || onClose ? (
          // Under a coarse pointer the close slot is the band's height, keeping it inside the header (v2's 48 px at Regular).
          // The tabs start below it. z-10 keeps the tab row drawn later from covering the close's band.
          <View testID={`${testID}-header`} className={cn('z-10 flex-row items-center gap-2', coarse && onClose ? 'pt-1' : 'pt-3', inset && 'mx-4')}>
            {title ? <Text testID={`${testID}-title`} role="heading" numberOfLines={1} className="min-w-0 flex-1 text-lg font-semibold text-foreground">{title}</Text> : <View className="flex-1" />}
            {onClose ? (
              <View testID={`${testID}-close-slot`} className="justify-center" style={coarse ? { minHeight: minTarget } : undefined}>
                <IconButton variant="ghost" size="sm" testID={`${testID}-close`} accessibilityLabel={t('common.close')} onPress={onClose}>
                  <XIcon size={18} />
                  <MinTargetBand square />
                </IconButton>
              </View>
            ) : null}
          </View>
        ) : null}
        <TabsList className={cn(TAB_LIST, inset && 'mx-4')}>
          {tabs.map(tab => (
            <TabsTrigger key={tab.value} value={tab.value} className={cn(TAB_TRIGGER, active === tab.value ? 'border-primary' : 'border-transparent')} testID={`${testID}-tab-${tab.value}`}>
              <Text>{tab.label}</Text>
            </TabsTrigger>
          ))}
          <TabsTrigger value={JSON_TAB} className={cn(TAB_TRIGGER, active === JSON_TAB ? 'border-primary' : 'border-transparent')} testID={`${testID}-tab-${JSON_TAB}`}>
            <Text>{t('common.json')}</Text>
          </TabsTrigger>
        </TabsList>
        {tabs.map(tab => (
          <TabsContent key={tab.value} value={tab.value} forceMount className={panel(tab.value)} testID={`${testID}-panel-${tab.value}`}>
            {tab.content}
          </TabsContent>
        ))}
        <TabsContent value={JSON_TAB} forceMount className={panel(JSON_TAB)} testID={`${testID}-panel-${JSON_TAB}`}>
          <ScrollView className="flex-1" contentContainerClassName={inset ? 'p-4' : 'py-4'}>
            <JsonTree value={json} copyText={copyText} copyOnHover={copyOnHover} testID={`${testID}-json`} />
          </ScrollView>
        </TabsContent>
        {draws(footer) ? <View testID={`${testID}-footer`}>{footer}</View> : null}
      </View>
    </Tabs>
  );
}
