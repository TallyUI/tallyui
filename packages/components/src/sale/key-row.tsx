import type { ReactNode } from 'react';
import { View } from 'react-native';

/** v2's PropertyRow in a dialog: the key in a 128 px column 12 px before its value; on a phone the key stacks above the value line. */
export function KeyRow({ phone, testID, label, children }: { phone: boolean; testID: string; label: ReactNode; children: ReactNode }) {
  return <View testID={testID} className={phone ? 'gap-2' : 'flex-row items-center gap-3'}>
    <View className={phone ? undefined : 'w-32 shrink-0'}>{label}</View>
    {phone ? <View className="flex-row items-center gap-3">{children}</View> : children}
  </View>;
}
