/**
 * U3 (b): sale ids held by mounted useSale hooks in this tab (single instance), each with its holder count. `useSale` counts them;
 * its live-draft restore and `reopenRefusedOrder` read them. In its own module so reopen.ts need not import use-sale.ts.
 */
export const mountedSales = new Map<string, number>();

// Sale ids the register said a stored order already finished, for this run of the app.
export const finishedCopies = new Set<string>();

// Keep late answers for this run: a restore may already have read the draft, even in another hook.
export const lateTaken = new Set<string>();
export const lateTakenKey = (orderId: string, paymentId: string) => JSON.stringify([orderId, paymentId]);

/**
 * Stored payment id -> the id of the cart payment it was made from, so a copy of the sale can tell its own pre-filled payment from another
 * one of the same amount. `complete()` writes it for every sale except a store order. It lives as long as the app runs.
 */
export const paymentMadeFrom = new Map<string, string>();

// Sale ids put in the cart by resume() in this run of the app.
export const resumedSales = new Set<string>();

// Sales a stored order finished while a copy stayed open.
export const seenFinished = new Set<string>();
