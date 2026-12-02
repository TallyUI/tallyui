import { useState } from 'react';
import { View } from 'react-native';
import { Circle } from 'react-native-svg';
import { isCanonicalUuid, normalizeUuid, scannerDeviceKey, type ScannerConnectionType } from '@tallyui/pos';
import { useT } from '../i18n';
import { Button } from '../ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from '../ui/dialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '../ui/dropdown-menu';
import { createSvgIcon } from '../ui/icon/svg-icon';
import { IconButton } from '../ui/icon-button';
import { Input } from '../ui/input';
import { Text } from '../ui/text';
import type { BarcodeScanningSettingsProps } from './barcode-scanning-settings';
import { SettingsGroup } from './settings-group';
import { SettingsRow } from './settings-row';

const MoreIcon = createSvgIcon('MoreIcon', () => (
  <>
    <Circle cx="12" cy="12" r="1" />
    <Circle cx="19" cy="12" r="1" />
    <Circle cx="5" cy="12" r="1" />
  </>
));

const TYPE_LABEL = {
  keyboard: 'Keyboard mode', 'usb-serial': 'USB', 'bluetooth-spp': 'Bluetooth serial',
  'bluetooth-le': 'Bluetooth', 'hid-pos': 'HID POS',
};

export function scannerStatusLabel(connectionType: ScannerConnectionType, live: boolean) {
  if (connectionType === 'keyboard') return 'Registered';
  if (live) return 'Connected';
  switch (connectionType) {
    case 'usb-serial': return 'Not plugged in';
    case 'bluetooth-spp':
    case 'bluetooth-le': return 'Not in range';
    case 'hid-pos': return 'Not connected';
  }
}

export function BarcodeInputSources({ profiles, controls: { hid, serial }, onRemove, onOpenGuide, onAddProfile }:
  NonNullable<BarcodeScanningSettingsProps['inputSources']>) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState('');
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  if (!hid.available && !serial.available) return null;
  const empty = profiles.length === 0;
  const trigger = empty ? 'Connect a scanner directly (advanced)' : 'Connect another scanner (advanced)';
  async function handleAddServiceUuid() {
    if (!onAddProfile) return;
    const serviceUuid = normalizeUuid(draft);
    setError('');
    setStatus('');
    if (!isCanonicalUuid(serviceUuid)) {
      setError('Enter a full 128-bit UUID in 8-4-4-4-12 format.');
      return;
    }
    const deviceKey = scannerDeviceKey({ connectionType: 'bluetooth-spp', serviceUuid });
    if (profiles.some((profile) => profile.deviceKey === deviceKey)) {
      setStatus('That Bluetooth service-class UUID is already registered.');
      return;
    }
    try {
      await onAddProfile({ deviceKey, name: '', connectionType: 'bluetooth-spp', deviceName: '', serviceUuid, createdAt: new Date().toISOString() });
      setDraft('');
      setStatus('Bluetooth scanner UUID added');
    } catch {
      setError('Scanner setting could not be saved.');
      setStatus('');
    }
  }
  return (
    <SettingsGroup title="Scanner" testID="barcode-input-sources" description={empty
      ? 'Almost all barcode scanners pair as a Bluetooth or USB keyboard. Pair it in your device’s settings, then scan into the POS — the POS recognises the scan automatically.'
      : undefined}>
      {empty && <Text testID="scanner-no-setup-needed" className="px-4 py-3 text-sm text-muted-foreground">No setup needed for most scanners.</Text>}
      {profiles.map((profile) => {
        const { connectionType, deviceKey, vendorId, productId, serviceUuid } = profile;
        const id = `scanner-profile-${deviceKey}`;
        const typeLabel = TYPE_LABEL[connectionType];
        const identity = vendorId !== undefined && productId !== undefined ? `${vendorId}:${productId}` : serviceUuid;
        const status = scannerStatusLabel(connectionType, deviceKey === hid.connectedDeviceKey || deviceKey === serial.connectedDeviceKey);
        return (
          <View key={deviceKey} testID={id} className="gap-3 px-4 py-3 sm:flex-row sm:items-center">
            <View className="flex-1 gap-0.5">
              <Text className="text-sm font-medium text-foreground">{profile.name || profile.deviceName || typeLabel}</Text>
              <Text testID={`${id}-detail`} className="text-xs text-muted-foreground">
                {identity === undefined ? typeLabel : `${typeLabel} · ${identity}`}
              </Text>
            </View>
            <View className="flex-row items-center gap-2">
              <Text testID={`${id}-status`} className={status === 'Connected' ? 'text-sm text-success' : 'text-sm text-muted-foreground'}>{status}</Text>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <IconButton testID={`${id}-menu`} size="sm" accessibilityLabel="Actions">
                    <View className="text-foreground"><MoreIcon /></View>
                  </IconButton>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem testID={`${id}-remove`} onPress={() => onRemove(profile)}>
                    <Text className="text-destructive">Remove</Text>
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </View>
          </View>
        );
      })}
      {!empty && <Text testID="scanner-registered-hint" className="px-4 py-3 text-xs text-muted-foreground">
        Scans from these devices are captured directly, with no typing-speed guesswork. Keyboard-mode scanners still work alongside them — those need no setup.
      </Text>}
      {onOpenGuide && (
        <View className="px-4 pb-4">
          <Button testID="scanner-setup-guide-link" variant="link" size="sm" role="link" className="h-11 self-start px-0" onPress={onOpenGuide}>
            <Text className="text-xs">Scanner setup guide</Text>
          </Button>
        </View>
      )}
      <Dialog open={open} onOpenChange={(nextOpen) => {
        setDraft('');
        setError('');
        setStatus('');
        setOpen(nextOpen);
      }}>
        <SettingsRow label="Direct connection" action={(
          <DialogTrigger asChild>
            <Button testID="scanner-advanced-trigger" variant="outline" size="sm"><Text>{trigger}</Text></Button>
          </DialogTrigger>
        )} />
        <DialogContent side="right" showClose closeLabel={t('common.close')} testID="scanner-advanced-content">
          <DialogTitle>{trigger}</DialogTitle>
          <DialogDescription>A direct connection identifies scans by the device itself instead of by typing speed. The scanner must first be switched out of keyboard mode using a barcode from its manual.</DialogDescription>
          <View className="flex-row flex-wrap gap-2">
          {hid.available && <Button testID="hid-connect-button" variant="outline" size="sm"
            onPress={() => { void (hid.connected ? hid.disconnect() : hid.connect()); }}>
            <Text>{hid.connected ? 'Disconnect USB scanner' : 'Connect over USB'}</Text>
          </Button>}
          {serial.available && <Button testID="serial-connect-button" variant="outline" size="sm"
            onPress={() => { void (serial.connected ? serial.disconnect() : serial.connect()); }}>
            <Text>{serial.connected ? 'Disconnect Bluetooth serial scanner' : 'Connect over Bluetooth serial'}</Text>
          </Button>}
          </View>
          <Text testID="scanner-keyboard-wall-note" className="text-sm text-muted-foreground">
            Scanners in keyboard mode can’t be connected to directly — that’s an operating-system restriction, not a POS one. They still scan into the POS normally.
          </Text>
          {onAddProfile && serial.available && (
            <View testID="bluetooth-service-class-id-control" className="gap-2">
              <Text className="text-sm font-medium">My scanner isn’t in the list</Text>
              <View className="flex-row gap-2">
                <Input className="flex-1">
                  <Input.Field testID="bluetooth-service-class-id-input" accessibilityLabel="Bluetooth service-class UUID"
                    placeholder="Bluetooth service-class UUID" autoCapitalize="none" className="font-mono" value={draft}
                    onChangeText={(value) => { setDraft(value); setError(''); setStatus(''); }} />
                </Input>
                <Button testID="bluetooth-service-class-id-add" variant="outline" size="sm" onPress={handleAddServiceUuid}><Text>Add</Text></Button>
              </View>
              {error !== '' && <Text testID="bluetooth-service-class-id-error" className="text-sm text-destructive">{error}</Text>}
              {status !== '' && <Text testID="bluetooth-service-class-id-status" className="text-sm text-muted-foreground">{status}</Text>}
              {onOpenGuide && (
                <Button testID="bluetooth-service-class-id-docs-link" variant="link" size="sm" role="link" className="self-start px-0" onPress={onOpenGuide}>
                  <Text className="text-xs">Find your scanner’s service UUID</Text>
                </Button>
              )}
            </View>
          )}
        </DialogContent>
      </Dialog>
    </SettingsGroup>
  );
}
