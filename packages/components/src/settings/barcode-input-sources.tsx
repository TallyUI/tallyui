import { useState } from 'react';
import { View } from 'react-native';
import { Circle } from 'react-native-svg';
import { isCanonicalUuid, normalizeUuid, scannerDeviceKey, type ScannerConnectionType } from '@tallyui/pos';
import { useT } from '../i18n';
import en from '../i18n/locales/en/components.json';
import { usePointer } from '../scale/use-pointer';
import { Button } from '../ui/button';
import { Dialog, DialogBody, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogTitle, DialogTrigger } from '../ui/dialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '../ui/dropdown-menu';
import { ExternalLinkIcon } from '../ui/icon/external-link-icon';
import { createSvgIcon } from '../ui/icon/svg-icon';
import { IconButton } from '../ui/icon-button';
import { Input } from '../ui/input';
import { Text } from '../ui/text';
import { BARCODE_LABEL_COLUMN, BARCODE_LABEL, BARCODE_SECTION_DIVIDER } from './barcode-row-classes';
import type { BarcodeScanningSettingsProps } from './barcode-scanning-settings';
import { SettingsGroup } from './settings-group';
import { SettingsRow } from './settings-row';

const MoreIcon = createSvgIcon('MoreIcon', () => (
  <>
    <Circle cx="12" cy="12" r="1" />
    <Circle cx="19" cy="12" r="1" />
    <Circle cx="5" cy="12" r="1" />
  </>
), 'more');

const TYPE_LABEL = {
  keyboard: 'barcode_sources.type_keyboard', 'usb-serial': 'barcode_sources.type_usb', 'bluetooth-spp': 'barcode_sources.type_bluetooth_serial',
  'bluetooth-le': 'barcode_sources.type_bluetooth', 'hid-pos': 'barcode_sources.type_hid',
};

export function scannerStatusLabel(connectionType: ScannerConnectionType, live: boolean, t = (key: keyof typeof en) => en[key]) {
  if (connectionType === 'keyboard') return t('barcode_sources.status_registered');
  if (live) return t('barcode_sources.status_connected');
  switch (connectionType) {
    case 'usb-serial': return t('barcode_sources.status_unplugged');
    case 'bluetooth-spp':
    case 'bluetooth-le': return t('barcode_sources.status_out_of_range');
    case 'hid-pos': return t('barcode_sources.status_disconnected');
  }
}

export function BarcodeInputSources({ profiles, controls: { hid, serial }, onRemove, onOpenGuide, onAddProfile }:
  NonNullable<BarcodeScanningSettingsProps['inputSources']>) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState('');
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  const coarse = usePointer() === 'coarse';
  if (!hid.available && !serial.available) return null;
  const empty = profiles.length === 0;
  const trigger = t(empty ? 'barcode_sources.trigger_first' : 'barcode_sources.trigger_add');
  async function handleAddServiceUuid() {
    if (!onAddProfile) return;
    const serviceUuid = normalizeUuid(draft);
    setError('');
    setStatus('');
    if (!isCanonicalUuid(serviceUuid)) {
      setError('barcode_sources.invalid_uuid');
      return;
    }
    const deviceKey = scannerDeviceKey({ connectionType: 'bluetooth-spp', serviceUuid });
    if (profiles.some((profile) => profile.deviceKey === deviceKey)) {
      setStatus('barcode_sources.uuid_duplicate');
      return;
    }
    try {
      await onAddProfile({ deviceKey, name: '', connectionType: 'bluetooth-spp', deviceName: '', serviceUuid, createdAt: new Date().toISOString() });
      setDraft('');
      setStatus('barcode_sources.uuid_added');
    } catch {
      setError('barcode_sources.save_error');
      setStatus('');
    }
  }
  return (
    <SettingsGroup title={t('barcode_sources.title')} variant="flat" className={BARCODE_SECTION_DIVIDER}
      testID="barcode-input-sources" description={empty
      ? t('barcode_sources.empty_description')
      : undefined}>
      {/* v2's input sources stack is a VStack with gap-2 and pt-1. */}
      <View className="gap-2 pt-1">
        {empty && <Text testID="scanner-no-setup-needed" className="text-base font-medium text-foreground">{t('barcode_sources.no_setup_hint')}</Text>}
        {/* Like v2's DeviceList, this always renders so its empty box and two gaps leave 16 px between the no-setup line and the guide link. */}
        <View testID="scanner-device-list">
      {profiles.map((profile) => {
        const { connectionType, deviceKey, vendorId, productId, serviceUuid } = profile;
        const id = `scanner-profile-${deviceKey}`;
        const typeLabel = t(TYPE_LABEL[connectionType]);
        const identity = vendorId !== undefined && productId !== undefined ? `${vendorId}:${productId}` : serviceUuid;
        // Use the connection state, not the translated label, for the status colour.
        const connected = connectionType !== 'keyboard' && (deviceKey === hid.connectedDeviceKey || deviceKey === serial.connectedDeviceKey);
        const status = scannerStatusLabel(connectionType, connected, t);
        return (
          <View key={deviceKey} testID={id} className="gap-3 py-3 sm:flex-row sm:items-center">
            <View className="flex-1 gap-0.5">
              <Text className="text-sm font-medium text-foreground">{profile.name || profile.deviceName || typeLabel}</Text>
              <Text testID={`${id}-detail`} className="text-xs text-muted-foreground">
                {identity === undefined ? typeLabel : `${typeLabel}${t('common.detail_separator')}${identity}`}
              </Text>
            </View>
            <View className="flex-row items-center gap-2">
              <Text testID={`${id}-status`} className={connected ? 'text-sm text-success' : 'text-sm text-muted-foreground'}>{status}</Text>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <IconButton testID={`${id}-menu`} size="sm" accessibilityLabel={t('barcode_sources.actions')}>
                    <View className="text-foreground"><MoreIcon className="text-foreground" /></View>
                  </IconButton>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem testID={`${id}-remove`} onPress={() => onRemove(profile)}>
                    <Text className="text-destructive">{t('barcode_sources.remove')}</Text>
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </View>
          </View>
        );
      })}
        </View>
        {!empty && <Text testID="scanner-registered-hint" className="text-xs text-muted-foreground">
          {t('barcode_sources.registered_description')}
        </Text>}
        {onOpenGuide && (
          // A coarse pointer keeps a 44 px tap target (tap-targets ruling 2026-11-16) and a fine pointer keeps v2's DocsLink spacing.
          <Button testID="scanner-setup-guide-link" variant="link" size="sm" role="link"
            className={coarse ? 'h-11 self-start gap-1 px-0' : 'h-auto self-start gap-1 px-0 py-0'} onPress={onOpenGuide}>
            <Text>{t('barcode_sources.guide')}</Text>
            <View aria-hidden className="text-primary"><ExternalLinkIcon size={12} className="text-primary" /></View>
          </Button>
        )}
      <Dialog open={open} onOpenChange={(nextOpen) => {
        setDraft('');
        setError('');
        setStatus('');
        setOpen(nextOpen);
      }}>
        <SettingsRow label={t('barcode_sources.direct_connection')} className="flex-col items-start gap-1 sm:flex-row sm:items-center sm:gap-3"
          labelColumnClassName={`flex-none sm:flex-1 ${BARCODE_LABEL_COLUMN}`}
          labelClassName={BARCODE_LABEL} actionClassName="lg:flex-1" action={(
          <View className="flex-row flex-wrap items-center gap-3">
            {empty && <View testID="scanner-direct-none">
              <Text className="text-sm text-muted-foreground">{t('barcode_sources.direct_none')}</Text>
            </View>}
            <DialogTrigger asChild>
              <Button testID="scanner-advanced-trigger" variant="link" size="sm" className="h-11 px-0 sm:ml-auto sm:px-3"><Text>{trigger}</Text></Button>
            </DialogTrigger>
          </View>
        )} />
        <DialogContent side="right" showClose closeLabel={t('common.close')} testID="scanner-advanced-content">
          <DialogTitle>{trigger}</DialogTitle>
          <DialogDescription>{t('barcode_sources.direct_description')}</DialogDescription>
          <DialogBody keyboardShouldPersistTaps="handled">
            <View className="flex-row flex-wrap gap-2">
              {hid.available && <Button testID="hid-connect-button" variant="outline" size="sm"
                onPress={() => { void (hid.connected ? hid.disconnect() : hid.connect()); }}>
                <Text>{t(hid.connected ? 'barcode_sources.disconnect_usb' : 'barcode_sources.connect_usb')}</Text>
              </Button>}
              {serial.available && <Button testID="serial-connect-button" variant="outline" size="sm"
                onPress={() => { void (serial.connected ? serial.disconnect() : serial.connect()); }}>
                <Text>{t(serial.connected ? 'barcode_sources.disconnect_serial' : 'barcode_sources.connect_serial')}</Text>
              </Button>}
            </View>
            <Text testID="scanner-keyboard-wall-note" className="text-sm text-muted-foreground">
              {t('barcode_sources.keyboard_restriction')}
            </Text>
            {onAddProfile && serial.available && (
              <View testID="bluetooth-service-class-id-control" className="gap-2">
                <Text className="text-base font-medium text-foreground">{t('barcode_sources.unlisted_scanner')}</Text>
                <View className="flex-row gap-2">
                  <Input className="flex-1">
                    <Input.Field testID="bluetooth-service-class-id-input" accessibilityLabel={t('barcode_sources.uuid_label')}
                      placeholder={t('barcode_sources.uuid_label')} autoCapitalize="none" className="font-mono" value={draft}
                      onChangeText={(value) => { setDraft(value); setError(''); setStatus(''); }} />
                  </Input>
                  <Button testID="bluetooth-service-class-id-add" variant="outline" size="sm" onPress={handleAddServiceUuid}><Text>{t('barcode_sources.add_uuid')}</Text></Button>
                </View>
                {error !== '' && <Text testID="bluetooth-service-class-id-error" className="text-sm text-destructive">{t(error)}</Text>}
                {status !== '' && <Text testID="bluetooth-service-class-id-status" className="text-sm text-muted-foreground">{t(status)}</Text>}
                {onOpenGuide && (
                  <Button testID="bluetooth-service-class-id-docs-link" variant="link" size="sm" role="link" className="self-start gap-1 px-0" onPress={onOpenGuide}>
                    <Text>{t('barcode_sources.uuid_guide')}</Text>
                    <View aria-hidden className="text-primary"><ExternalLinkIcon size={12} className="text-primary" /></View>
                  </Button>
                )}
              </View>
            )}
          </DialogBody>
          <DialogFooter bordered className="-mx-6 mt-auto px-6">
            <DialogClose asChild>
              <Button testID="scanner-advanced-content-footer-close" variant="outline" className="h-11">
                <Text>{t('common.close')}</Text>
              </Button>
            </DialogClose>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      </View>
    </SettingsGroup>
  );
}
