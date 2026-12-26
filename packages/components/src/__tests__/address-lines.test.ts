import { describe, expect, it } from 'vitest';
import { addressLines } from '../customer/address-lines';
import { addressLines as exported } from '../index';

// The ES, DE, US, AU and NL cases are v2's own lines, read off docs/v2-parity/screens/v2/customers.jpg; the other cases are made up to pin behaviour.
describe('addressLines', () => {
  it('A1: the package index exports the same function', () => {
    expect(exported).toBe(addressLines);
  });

  it('ES: company and both street lines, postcode before city and province', () => {
    expect(addressLines({ firstName: 'Robert', lastName: 'Abarca', company: 'Cobalt Works', address1: 'Calle Cervantes 40', address2: 'Unit 16',
      postcode: '50818', city: 'Barcelona', state: 'B', country: 'ES' }, { showName: true }))
      .toEqual(['Robert Abarca', 'Cobalt Works', 'Calle Cervantes 40', 'Unit 16', '50818 Barcelona B', 'ES']);
  });

  it('DE: postcode before city', () => {
    expect(addressLines({ firstName: 'Andy', lastName: 'Abatangelo', address1: 'Ahornstraße 120', postcode: '43914', city: 'Hamburg', country: 'DE' },
      { showName: true })).toEqual(['Andy Abatangelo', 'Ahornstraße 120', '43914 Hamburg', 'DE']);
  });

  it('US: city, state and ZIP on one line', () => {
    expect(addressLines({ firstName: 'Joel', lastName: 'Abbe', address1: '770 Spring Court', city: 'Santa Fe', state: 'NM', postcode: '87595', country: 'US' },
      { showName: true })).toEqual(['Joel Abbe', '770 Spring Court', 'Santa Fe, NM 87595', 'US']);
  });

  it('AU: suburb, state and postcode on one line', () => {
    expect(addressLines({ firstName: 'Bradley', lastName: 'Abdallah', address1: '42 Westwood Close', city: 'Adelaide', state: 'SA', postcode: '5183',
      country: 'AU' }, { showName: true })).toEqual(['Bradley Abdallah', '42 Westwood Close', 'Adelaide SA 5183', 'AU']);
  });

  it('NL: postcode before city', () => {
    expect(addressLines({ firstName: 'Julie', lastName: 'Abdo', address1: 'Lindenlaan 166', postcode: '9600 RH', city: 'Amsterdam', country: 'NL' },
      { showName: true })).toEqual(['Julie Abdo', 'Lindenlaan 166', '9600 RH Amsterdam', 'NL']);
  });

  it('JP: the family name comes first', () => {
    expect(addressLines({ firstName: 'Taro', lastName: 'Yamada', country: 'JP' }, { showName: true })[0]).toBe('Yamada Taro');
    expect(addressLines({ firstName: 'Taro', lastName: 'Yamada', country: 'US' }, { showName: true })[0]).toBe('Taro Yamada');
  });

  it('no country: v2 fallback lines, one field each, and no country line', () => {
    expect(addressLines({ firstName: 'Ada', lastName: 'Lovelace', company: 'Engines', address1: '1 Mill Lane', city: 'Leeds', state: 'WY', postcode: 'LS1' },
      { showName: true })).toEqual(['Ada Lovelace', 'Engines', '1 Mill Lane', 'Leeds', 'WY', 'LS1']);
  });

  it('GB with no postcode: its lines equal the default format, so v2 falls back to one field each, state included', () => {
    expect(addressLines({ firstName: 'Ann', lastName: 'Lee', address1: '1 Mill Lane', city: 'Leeds', state: 'West Yorkshire', country: 'GB' },
      { showName: true })).toEqual(['Ann Lee', '1 Mill Lane', 'Leeds', 'West Yorkshire', 'GB']);
  });

  it('showName false leaves the name out', () => {
    expect(addressLines({ firstName: 'Ada', lastName: 'Lovelace', address1: '1 Mill Lane', city: 'Leeds' }, { showName: false }))
      .toEqual(['1 Mill Lane', 'Leeds']);
  });

  it('an empty address gives no lines', () => {
    expect(addressLines({}, { showName: true })).toEqual([]);
  });
});
