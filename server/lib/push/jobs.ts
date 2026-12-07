import { getState } from '../domain/state';
import { istDay } from '../rules';
import { pushBrief, pushClose } from '../rules/text';
import type { Store } from '../store/types';
import { apnsConfigFromEnv, sendAlert, type ApnsConfig, type Connect, type TokenCache } from './apns';

/*
 * The scheduled brief and close (T27). For every user with a settings row: rollover, the day's text,
 * one daily message (origin `brief` or `close`), and the push only when that message is new, or when
 * `force` is set (then no second message is stored). The day's state is read without the desk.
 */

export type JobKind = 'brief' | 'close';

export interface JobDeps {
  store: Store;
  rollover: (userId: string, now: Date) => Promise<void>;
  /** Null when the Apple settings are missing: the job still stores the message and sends nothing. */
  apns: ApnsConfig | null;
  connect?: Connect;
  cache?: TokenCache;
}

/** The push text of one user for the day, or null when there is nothing to say (close with nothing on today). */
export async function jobText(kind: JobKind, store: Store, userId: string, now: Date): Promise<string | null> {
  if (kind === 'brief') {
    const s = await getState(store, userId, now, { forApp: false });
    return pushBrief({
      count: s.brief.count,
      summary: s.brief.summary,
      day: s.brief.day,
      todayOpen: s.today_screen.items.filter((i) => !i.done).length,
    });
  }
  const today = istDay(now);
  const items = (await store.listItems(userId, { day: today })).filter((i) => i.status !== 'dropped').sort((a, b) => (a.slot ?? 0) - (b.slot ?? 0));
  return pushClose(items);
}

export async function runJob(kind: JobKind, now: Date, force: boolean, deps: JobDeps): Promise<{ ok: true; sent: number }> {
  const { store } = deps;
  const today = istDay(now);
  let sent = 0;
  let failedUsers = 0;
  for (const userId of await store.listUserIds()) {
    try {
      await deps.rollover(userId, now);
      const text = await jobText(kind, store, userId, now);
      if (text === null) continue;
      const fresh = await store.insertDailyMessage(userId, {
        role: 'assistant',
        origin: kind,
        blocks: [{ type: 'text', text }],
        day: today,
        created_at: now.toISOString(),
      });
      if (!fresh && !force) continue;
      if (!deps.apns) continue;
      const devices = await store.listDevices(userId);
      if (devices.length === 0) continue;
      const r = await sendAlert(deps.apns, devices, text, now, { connect: deps.connect, cache: deps.cache });
      sent += r.sent;
      for (const token of r.gone) await store.deleteDevice(userId, token);
    } catch {
      failedUsers += 1;
    }
  }
  if (failedUsers > 0) throw new Error(`push: ${failedUsers} user(s) failed`);
  return { ok: true, sent };
}

/* The transport the routes use: node:http2, unless a test put a fake in its place. */
const g = globalThis as unknown as { __acePushConnect?: Connect | null };

/** Test hook: replaces the HTTP/2 transport of the cron routes (null puts node:http2 back). */
export function setPushConnect(connect: Connect | null): void {
  g.__acePushConnect = connect;
}

export function routeJobDeps(store: Store, rollover: JobDeps['rollover']): JobDeps {
  return { store, rollover, apns: apnsConfigFromEnv(), connect: g.__acePushConnect ?? undefined };
}
