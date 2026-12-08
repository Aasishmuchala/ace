// The Gmail search a model may ask for (4.20): words only, so it cannot write a Gmail operator. Pure.

export const WAITING_LIST =
  'in:inbox is:unread newer_than:14d -category:promotions -category:social -category:forums -category:updates';

/** Empty (or no usable word): the waiting list. Else `newer_than:90d` and up to 6 lower-case words of 2 to 30 characters. */
export function inboxQuery(query: string): string {
  const words = query
    .slice(0, 1000)
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => {
      const n = Array.from(w).length;
      return n >= 2 && n <= 30;
    })
    .slice(0, 6);
  return words.length === 0 ? WAITING_LIST : `newer_than:90d ${words.join(' ')}`;
}
