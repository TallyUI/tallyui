import type { CustomerAddress } from '@tallyui/core';

export const ADDR = 'fullName company streetLine1 streetLine2 city province postalCode countryCode phoneNumber';

export type RawAddress = {
  fullName?: string | null; company?: string | null; streetLine1?: string | null;
  streetLine2?: string | null; city?: string | null; province?: string | null;
  postalCode?: string | null; countryCode?: string | null; phoneNumber?: string | null;
} | null;

export function toOrderAddress(raw: RawAddress | undefined): CustomerAddress {
  return Object.fromEntries([
    ['firstName', raw?.fullName], ['company', raw?.company], ['address1', raw?.streetLine1],
    ['address2', raw?.streetLine2], ['city', raw?.city], ['state', raw?.province],
    ['postcode', raw?.postalCode], ['country', raw?.countryCode], ['phone', raw?.phoneNumber],
  ].filter(([, part]) => typeof part === 'string' && part.length > 0));
}
