import type { ReactNode } from 'react';
import { View } from 'react-native';

/**
 * v2's dialog PropertyRow puts the key in a 128 px column 12 px before the value, or above it on a phone.
 * Always draw the value View so crossing a breakpoint never remounts the fields. v2's value line uses gap-2 (8 px).
 */
export function KeyRow({ phone, testID, label, children }: { phone: boolean; testID: string; label: ReactNode; children: ReactNode }) {
  return <View testID={testID} className={phone ? 'gap-2' : 'flex-row items-center gap-3'}>
    <View className={phone ? undefined : 'w-32 shrink-0'}>{label}</View>
    <View className={phone ? 'flex-row items-center gap-2' : 'min-w-0 flex-1 flex-row items-center gap-2'}>{children}</View>
  </View>;
}
