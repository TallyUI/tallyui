import { useState, type JSX } from 'react';
import { Pressable, Text, View } from 'react-native';
import { useT } from '../i18n';
import { CopyIcon } from '../ui/icon/copy-icon';

export interface JsonTreeProps {
  /** The record to show. undefined shows `emptyText`. */
  value: unknown;
  /** Containers deeper than this start closed; the root is level 1 (v2's `collapsed={1}`). Default 1. */
  collapsed?: number;
  /** Shown when value is undefined. Default 'No data'. */
  emptyText?: string;
  /** Copies a node's JSON. Given, every node gets a copy button (v2's enableClipboard); the host supplies its own clipboard and any "copied" feedback. */
  copyText?: (text: string) => void;
  /** Hides each copy button on web until its line is hovered or the button is focused, on devices that can hover, as v2's enableClipboard. It is always visible on touch-only devices and native and has no effect without `copyText`. Default false. */
  copyOnHover?: boolean;
  className?: string;
  testID?: string;
}

const font = 'font-mono text-xs';
// Dark colours are uiw's darkTheme nudged to WCAG AA on #0d1117 (#1654 review); light stays v2's.
const keyClass = `${font} text-[#002b36] dark:text-[#0988a9]`;
const braceClass = `${font} text-[#236a7c] dark:text-[#1896b6]`;
const intColor = 'text-[#268bd2] dark:text-[#268bd2]';
const undefinedColor = 'text-[#586e75] dark:text-[#6e8187]';
// Web only, and only where the device can hover (the theme's can-hover variant, #2002); native and touch-only web keep the button visible. It stays mounted and focusable.
const hoverCopy = ' web:can-hover:opacity-0 web:transition-opacity web:group-hover:opacity-100 web:focus:opacity-100 web:hover:opacity-100';

interface NodeProps extends Pick<JsonTreeProps, 'copyText' | 'copyOnHover'> {
  value: unknown;
  label?: string;
  /** The raw key, unquoted; the root has none. */
  name?: string;
  path: string;
  ancestors: object[];
  collapsed: number;
  testID: string;
}

function JsonNode({ value, label, name, path, ancestors, collapsed, testID, copyText, copyOnHover }: NodeProps): JSX.Element {
  const t = useT();
  const [expanded, setExpanded] = useState(ancestors.length + 1 <= collapsed);
  const [fullString, setFullString] = useState(false);
  const group = copyOnHover ? ' group' : '';
  const prefix = label === undefined ? null : <Text className={keyClass}>{label}: </Text>;
  const copyButton = (read: () => string) => copyText && (
    <Pressable accessibilityRole="button" className={`px-2${copyOnHover ? hoverCopy : ''}`}
      accessibilityLabel={name === undefined ? t('json_tree.copy_all') : t('common.copy_value', { label: name })}
      testID={`${testID}-copy-${path}`} onPress={() => copyText(read())}>
      <View className="h-4 justify-center text-muted-foreground"><CopyIcon size={12} className="text-muted-foreground" /></View>
    </Pressable>);
  let text = 'undefined';
  let color = undefinedColor;

  if (value === null) {
    text = 'null';
    color = 'text-[#d33682] dark:text-[#d7468c]';
  } else if (value instanceof Date) {
    text = Number.isNaN(value.getTime()) ? 'Invalid Date' : value.toISOString();
    color = intColor;
  } else if (typeof value === 'object') {
    if (!ancestors.includes(value)) {
      const array = Array.isArray(value);
      const keys = Object.keys(value);
      const count = array ? value.length : keys.length;
      const [open, close] = array ? ['[', ']'] : ['{', '}'];
      const showChildren = expanded && count > 0;
      const toggle = () => setExpanded(current => !current);
      const countText = t('json_tree.items', { count });
      return (
        <View>
          <View className={`flex-row${group}`}>
            <Pressable className="flex-row flex-wrap shrink" onPress={toggle} accessibilityRole="button"
              accessibilityLabel={name ? t('json_tree.toggle_label', { name, items: countText }) : countText}
              accessibilityState={{ expanded }} aria-expanded={expanded} testID={`${testID}-toggle-${path}`}>
              <Text className={braceClass} accessibilityElementsHidden importantForAccessibility="no" aria-hidden>{showChildren ? '▾' : '▸'} </Text>
              {prefix}
              <Text className={braceClass}>{showChildren ? open : count ? `${open}…${close}` : open + close}</Text>
              <Text className={`${font} text-muted-foreground`}> {countText}</Text>
            </Pressable>
            {copyButton(() => {
              const parents: object[] = [];
              return JSON.stringify(value, function (this: object, _key, child: unknown) {
                if (typeof child === 'bigint') return `${child}n`;
                if (child !== null && typeof child === 'object') {
                  while (parents.length && parents[parents.length - 1] !== this) parents.pop();
                  if (parents.includes(child)) return '[Circular]';
                  parents.push(child);
                }
                return child;
              }, 2) ?? '';
            })}
          </View>
          {showChildren && <>
            <View style={{ paddingLeft: 15 }}>
              {keys.map(key => <JsonNode key={key} label={array ? key : JSON.stringify(key)} name={key}
                value={(value as Record<string, unknown>)[key]} path={`${path}.${key}`}
                ancestors={[...ancestors, value]} collapsed={collapsed} testID={testID} copyText={copyText}
                copyOnHover={copyOnHover} />)}
            </View>
            <Text className={braceClass} onPress={toggle}>{close}</Text>
          </>}
        </View>
      );
    }
    text = '[Circular]';
  } else if (typeof value === 'string') {
    text = `"${!fullString && value.length > 30 ? `${value.slice(0, 30)}...` : value}"`;
    color = 'text-[#cb4b16] dark:text-[#cf5929]';
  } else if (typeof value === 'number') {
    text = String(value);
    color = Number.isNaN(value) ? 'text-[#859900] dark:text-[#3e8896]'
      : Number.isInteger(value) || !Number.isFinite(value) ? intColor : 'text-[#859900] dark:text-[#859900]';
  } else if (typeof value === 'bigint') {
    text = `${value}n`;
    color = intColor;
  } else if (typeof value === 'boolean') {
    text = String(value);
    color = 'text-[#2aa198] dark:text-[#2aa198]';
  }

  const valueText = <Text selectable className={`${font} ${color} shrink`}>{text}</Text>;
  return (
    <View className={`flex-row flex-wrap${group}`}>
      {prefix}
      {typeof value === 'string' && value.length > 30 ? (
        <Pressable className="shrink" accessibilityRole="button" accessibilityState={{ expanded: fullString }} aria-expanded={fullString}
          testID={`${testID}-string-${path}`} onPress={() => setFullString(current => !current)}>{valueText}</Pressable>
      ) : valueText}
      {copyButton(() => typeof value === 'string' ? value : text)}
    </View>
  );
}

export function JsonTree({ value, collapsed = 1, emptyText, copyText, copyOnHover, className, testID = 'json-tree' }: JsonTreeProps): JSX.Element {
  const t = useT();
  return (
    <View className={className} testID={testID}>
      {value === undefined ? <Text className={keyClass}>{emptyText ?? t('json_tree.no_data')}</Text>
        : <JsonNode value={value} path="root" ancestors={[]} collapsed={collapsed} testID={testID} copyText={copyText}
          copyOnHover={copyOnHover} />}
    </View>
  );
}
