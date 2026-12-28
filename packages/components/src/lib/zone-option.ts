/** The `Intl` option for the store's zone. `{}`, the device's own zone, for none, `'device'` and a name the runtime refuses. */
export function zoneOption(timezone: string | undefined): { timeZone?: string } {
  if (timezone === undefined || timezone === 'device') return {};
  try {
    new Intl.DateTimeFormat('en', { timeZone: timezone });
    return { timeZone: timezone };
  } catch {
    return {};
  }
}
