import { View } from 'react-native';
import { IconButton, MinTargetBand, RefreshIcon, Text, Tooltip, TooltipContent, TooltipTrigger, useT } from '@tallyui/components';

// v2's data-table footer SyncButton, drawn as CustomersList's caption sync button.
export function CaptionSyncButton({ testID, onPress }: { testID: string; onPress: () => void }) {
  const t = useT();
  return <Tooltip>
    <TooltipTrigger asChild>
      <IconButton variant="ghost" className="h-6 w-6" testID={testID} accessibilityLabel={t('common.sync')} onPress={onPress}>
        <View className="text-muted-foreground"><RefreshIcon size={16} className="text-muted-foreground" /></View>
        <MinTargetBand square />
      </IconButton>
    </TooltipTrigger>
    <TooltipContent><Text>{t('common.sync')}</Text></TooltipContent>
  </Tooltip>;
}
