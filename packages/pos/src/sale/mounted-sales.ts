/**
 * U3 (b): sale ids held by mounted useSale hooks in this tab (single instance), each with its holder count. `useSale` counts them;
 * its live-draft restore and `reopenRefusedOrder` read them. In its own module so reopen.ts need not import use-sale.ts.
 */
export const mountedSales = new Map<string, number>();
