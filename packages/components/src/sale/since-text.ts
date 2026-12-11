// The device's own 12/24-hour format, with no forced leading zero on the hour.
export function shortTime(t: number | string): string {
  return new Date(t).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
}
