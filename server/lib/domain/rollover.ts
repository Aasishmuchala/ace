import type { ItemRow, Store } from '../store/types';

/* Private date helpers: Asia/Kolkata is a fixed UTC+05:30 (4.1). */
const IST_OFFSET_MS = 330 * 60_000;
const DAY_MS = 86_400_000;

/** IST calendar date of an instant, `YYYY-MM-DD`. */
export function istDay(d: Date): string {
  return new Date(d.getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);
}

/** `day` plus `n` days (n may be negative). */
export function addDays(day: string, n: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
}

/** The patch for an open item leaving a slot without being completed: slip +1, flag at 3. */
export function slipPatch(item: ItemRow, now: Date): Partial<ItemRow> {
  const slip_count = item.slip_count + 1;
  return {
    slip_count,
    needs_choice: item.needs_choice || slip_count >= 3,
    updated_at: now.toISOString(),
  };
}

/**
 * Once per IST day (guarded by `settings.last_rollover_on`): every open item with `day < today`
 * loses its slot and slips once. Done items are untouched.
 */
export async function ensureRollover(store: Store, userId: string, now: Date): Promise<void> {
  const today = istDay(now);
  const settings = await store.getSettings(userId);
  if (settings.last_rollover_on === today) return;
  const open = await store.listItems(userId, { status: 'open' });
  for (const it of open) {
    if (it.day !== null && it.day < today) {
      await store.patchItem(userId, it.id, { day: null, slot: null, ...slipPatch(it, now) });
    }
  }
  await store.patchSettings(userId, { last_rollover_on: today });
}
