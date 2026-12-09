// Port of WCPOS v2 (monorepo main) components/src/format/address.tsx, FormatAddress's line logic; MIT, WCPOS.
import { formatAddress, type Address } from 'localized-address-format';
import type { CustomerAddress } from '@tallyui/core';

const FAMILY_NAME_FIRST = ['CN', 'JP', 'TW'];

/** An address as lines, shaped by its country when the library knows it, with the country code last; empty lines dropped. */
export function addressLines(address: CustomerAddress, { showName }: { showName: boolean }): string[] {
  const country = address.country?.trim() || undefined;
  const given = address.firstName || '';
  const family = address.lastName || '';
  const name = !showName ? '' : (FAMILY_NAME_FIRST.includes(country ?? '') ? `${family} ${given}` : `${given} ${family}`).trim();
  const localized: Address = {
    postalCountry: country, administrativeArea: address.state, locality: address.city, postalCode: address.postcode,
    organization: address.company, name, addressLines: [address.address1, address.address2].filter((line): line is string => Boolean(line?.trim())),
  };
  const lines = formatAddress(localized);
  // v2's test: a country whose lines equal the library's default format has no format of its own.
  const usable = country !== undefined && !sameLines(lines, formatAddress({ ...localized, postalCountry: undefined }));
  const out = usable ? lines : [name, address.company, address.address1, address.address2, address.city, address.state, address.postcode];
  const kept = out.filter((line): line is string => Boolean(line?.trim()));
  return country ? [...kept, country] : kept;
}

const sameLines = (left: string[], right: string[]) => left.length === right.length && left.every((line, index) => line === right[index]);
