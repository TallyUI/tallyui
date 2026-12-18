import type { AddressEditorValue } from './address-editor';

export function addressName(address: AddressEditorValue['billing']): string {
  return [address?.firstName?.trim(), address?.lastName?.trim()].filter(Boolean).join(' ');
}
