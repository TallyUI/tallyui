/** One part of the contract's client-time message (docs/contract/field-kinds.md), naming the sale's own time and nothing else. */
const SALE_TIME_RANGE = /^(?:payload\.)?createdAt must be a time from 2020-01-01T00:00:00Z to \d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/;

/** Whether the store refused a sale only because of its time: `invalid_payload` with nothing but the range sentence for the sale's `createdAt`. */
export function isTimeRefusal(error: { code: string; message?: string } | undefined): boolean {
  return error?.code === 'invalid_payload' && (error.message ?? '').split('; ').every((part) => SALE_TIME_RANGE.test(part));
}
