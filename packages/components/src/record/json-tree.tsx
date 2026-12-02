import { useState, type JSX } from 'react';
import { Pressable, Text, View } from 'react-native';

export interface JsonTreeProps {
  /** The record to show. undefined shows `emptyText`. */
  value: unknown;
  /** Containers deeper than this start closed; the root is level 1 (v2's `collapsed={1}`). Default 1. */
  collapsed?: number;
  /** Shown when value is undefined. Default 'No data'. */
  emptyText?: string;
  className?: string;
  testID?: string;
}

const font = 'font-mono text-xs';
const keyClass = `${font} text-[#002b36] dark:text-[#0184a6]`;
const braceClass = `${font} text-[#236a7c] dark:text-[#1896b6]`;
const intColor = 'text-[#268bd2] dark:text-[#268bd2]';
const undefinedColor = 'text-[#586e75] dark:text-[#586e75]';

interface NodeProps {
  value: unknown;
  label?: string;
  path: string;
  ancestors: object[];
  collapsed: number;
  testID: string;
}

function JsonNode({ value, label, path, ancestors, collapsed, testID }: NodeProps): JSX.Element {
  const [expanded, setExpanded] = useState(ancestors.length + 1 <= collapsed);
  const [fullString, setFullString] = useState(false);
  const prefix = label === undefined ? null : <Text className={keyClass}>{label}: </Text>;
  let text = 'undefined';
  let color = undefinedColor;

  if (value === null) {
    text = 'null';
    color = 'text-[#d33682] dark:text-[#d33682]';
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
      return (
        <View>
          <Pressable className="flex-row flex-wrap" onPress={toggle} accessibilityRole="button"
            accessibilityState={{ expanded }} aria-expanded={expanded} testID={`${testID}-toggle-${path}`}>
            {prefix}
            <Text className={braceClass}>{showChildren ? open : count ? `${open}…${close}` : open + close}</Text>
            <Text className={`${font} text-muted-foreground`}> {count} {count === 1 ? 'item' : 'items'}</Text>
          </Pressable>
          {showChildren && <>
            <View style={{ paddingLeft: 15 }}>
              {keys.map(key => <JsonNode key={key} label={array ? key : JSON.stringify(key)}
                value={(value as Record<string, unknown>)[key]} path={`${path}.${key}`}
                ancestors={[...ancestors, value]} collapsed={collapsed} testID={testID} />)}
            </View>
            <Text className={braceClass} onPress={toggle}>{close}</Text>
          </>}
        </View>
      );
    }
    text = '[Circular]';
  } else if (typeof value === 'string') {
    text = `"${!fullString && value.length > 30 ? `${value.slice(0, 30)}...` : value}"`;
    color = 'text-[#cb4b16] dark:text-[#cb4b16]';
  } else if (typeof value === 'number') {
    text = String(value);
    color = Number.isNaN(value) ? 'text-[#859900] dark:text-[#076678]'
      : Number.isInteger(value) || !Number.isFinite(value) ? intColor : 'text-[#859900] dark:text-[#859900]';
  } else if (typeof value === 'bigint') {
    text = `${value}n`;
    color = intColor;
  } else if (typeof value === 'boolean') {
    text = String(value);
    color = 'text-[#2aa198] dark:text-[#2aa198]';
  }

  return (
    <View className="flex-row flex-wrap">
      {prefix}
      <Text selectable className={`${font} ${color} shrink`}
        onPress={typeof value === 'string' && value.length > 30 ? () => setFullString(current => !current) : undefined}>
        {text}
      </Text>
    </View>
  );
}

export function JsonTree({ value, collapsed = 1, emptyText = 'No data', className, testID = 'json-tree' }: JsonTreeProps): JSX.Element {
  return (
    <View className={className} testID={testID}>
      {value === undefined ? <Text className={keyClass}>{emptyText}</Text>
        : <JsonNode value={value} path="root" ancestors={[]} collapsed={collapsed} testID={testID} />}
    </View>
  );
}
