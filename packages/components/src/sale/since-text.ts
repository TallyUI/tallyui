import { zoneOption } from '../lib/zone-option';

// Use the app's language (from useIntlLocale) and its own 12/24-hour format, with no forced leading zero on the hour. `timezone` is the store's zone; without it, the device's.
export function shortTime(t: number | string, locale: string, timezone?: string): string {
  return new Date(t).toLocaleTimeString(locale, { hour: 'numeric', minute: '2-digit', ...zoneOption(timezone) });
}
