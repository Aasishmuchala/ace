import { DeskDigest, type DeskCard } from '../contract';
import type { AddItemArgs } from '../contract/ops';
import type { z } from 'zod';
import { storeMode } from '../http';
import { istDay, normalizePhone } from '../rules';
import type { DeskConnection, DeskGate, Store } from '../store/types';
import { ageLabel, deskCard } from './card';
import { liveDesk, isDeskPath, DESK_STATE_TIMEOUT_MS, type DeskClient } from './client';
import { deskAllowedHosts, parseConnectCode } from './connect';
import { loadDeskSecret, openKey, sealKey } from './crypto';
import { toDigest } from './digest';
import { DeskError, type DeskErrorCode } from './errors';
import { fakeDesk } from './fake';
import { digestForModel, line, MODEL_LIST_MAX, overviewForModel, projectForModel, type OverviewForModel, type ProjectForModel } from './model';
import { parseClients, parseOverview, parseProjects, parseRoot, type DeskProjects } from './shape';
import { clip, findSuggestion } from './suggest';

/** Refused connects one user may make inside the window before connect stops calling the desk. */
export const CONNECT_REFUSALS = 5;
export const CONNECT_WINDOW_MS = 10 * 60_000;
/** The wait kept after a 429 during connect that carried no wait of its own. */
const CONNECT_BUSY_DEFAULT_S = 600;

/*
 * The desk service (4.12): connect, refresh, the state-read refresh, disconnect, status, the two suggestion
 * ops, and the reader the assistant uses. Every desk call goes through `call` below, which is the one place
 * that handles a refused key (no call ever again on that connection), a busy desk (no call until `retry_at`)
 * and a desk that does not answer (`retry_at` one minute on). The key is opened right before a call and
 * kept in no object that outlives it; it is never returned, logged or put in an error.
 */

/** What the service needs from the outside world. `deskEnv()` builds it from the server's settings. */
export interface DeskEnv {
  allowedHosts: string[];
  /** The sealing secret; throws `DeskError('desk_not_ready')` when it is not set up. */
  secret(): Buffer;
  /** A client for one address and key: the fake in memory mode, the live desk on Supabase, never the other way round. */
  client(a: { address: string; key: string; timeoutMs?: number }): DeskClient;
}

export function deskEnv(): DeskEnv {
  const mode = storeMode();
  const allowedHosts = deskAllowedHosts();
  return {
    allowedHosts,
    secret: () => loadDeskSecret(mode),
    client: ({ address, key, timeoutMs }) =>
      mode === 'supabase' ? liveDesk({ address, key, allowedHosts, timeoutMs }) : fakeDesk({ key }),
  };
}

const UNREACHABLE_WAIT_S = 60;
const REFRESH_GUARD_MS = 30_000;
const STALE_MS = 10 * 60_000;

const ms = (iso: string | null): number | null => (iso === null ? null : Date.parse(iso));
const secondsAfter = (t: Date, s: number): string => new Date(t.getTime() + s * 1000).toISOString();

/** Seconds left of a wait in force, or 0. */
function waitLeft(conn: DeskConnection, now: Date): number {
  const r = ms(conn.retry_at);
  return r !== null && r > now.getTime() ? Math.ceil((r - now.getTime()) / 1000) : 0;
}

async function patch(store: Store, userId: string, conn: DeskConnection, p: Partial<DeskConnection>): Promise<void> {
  Object.assign(conn, p);
  await store.patchDesk(userId, p);
}

/**
 * One desk call on a stored connection, with the outcome table of 4.12 applied to the row.
 * `parse` runs inside, so an answer missing an expected field counts as the desk not answering.
 */
async function call<T>(
  store: Store,
  env: DeskEnv,
  userId: string,
  conn: DeskConnection,
  path: string,
  now: Date,
  parse: (raw: unknown) => T,
  timeoutMs?: number,
): Promise<T> {
  if (!isDeskPath(path)) throw new DeskError('bad_request');
  if (conn.status === 'key_off') throw new DeskError('desk_key_off');
  const left = waitLeft(conn, now);
  if (left > 0) throw new DeskError('desk_busy', left);

  const secret = env.secret();
  const sealed = await store.getDeskSecret(userId);
  let client: DeskClient;
  try {
    client = env.client({ address: conn.address, key: openKey(sealed ?? '', userId, secret), timeoutMs });
  } catch {
    // a stored key that cannot be opened is a key that is off
    await patch(store, userId, conn, { status: 'key_off', retry_at: null });
    throw new DeskError('desk_key_off');
  }

  try {
    const out = parse(await client.get(path));
    await patch(store, userId, conn, { last_ok_at: now.toISOString(), retry_at: null });
    return out;
  } catch (e) {
    const code: DeskErrorCode = e instanceof DeskError ? e.code : 'desk_unreachable';
    if (code === 'desk_key_off') {
      await patch(store, userId, conn, { status: 'key_off', retry_at: null });
      throw new DeskError('desk_key_off');
    }
    if (code === 'desk_busy') {
      const s = (e as DeskError).retryInS ?? 300;
      await patch(store, userId, conn, { retry_at: secondsAfter(now, s) });
      throw new DeskError('desk_busy', s);
    }
    // 404 means "no such project" only on a project path; on a fixed path the desk itself is missing (falls through)
    if (code === 'not_found' && path.startsWith('/projects/')) {
      await patch(store, userId, conn, { last_ok_at: now.toISOString() });
      throw new DeskError('not_found');
    }
    if (code === 'bad_request') throw new DeskError('bad_request');
    await patch(store, userId, conn, { retry_at: secondsAfter(now, UNREACHABLE_WAIT_S) });
    throw new DeskError('desk_unreachable');
  }
}

/** Rebuilds the digest: `/overview` first, `/deliverables` only when that answered. */
async function refreshDigest(store: Store, env: DeskEnv, userId: string, conn: DeskConnection, now: Date, timeoutMs?: number): Promise<void> {
  const overview = await call(store, env, userId, conn, '/overview', now, (raw) => (parseOverview(raw), raw), timeoutMs);
  // The digest is built and checked inside the call, so answers that do not make a digest (a date that is not a
  // day) count as the desk not answering: nothing is stored, and the one-minute wait stops a refresh on every read.
  const digest = await call(store, env, userId, conn, '/deliverables', now, (raw) => checkedDigest(overview, raw), timeoutMs);
  await patch(store, userId, conn, { digest, digest_at: now.toISOString() });
}

function checkedDigest(overview: unknown, deliverables: unknown): DeskDigest {
  const digest = DeskDigest.safeParse(toDigest(overview, deliverables));
  if (!digest.success) throw new DeskError('desk_unreachable');
  return digest.data;
}

/**
 * `POST /api/desk/connect`: checks the code, makes one call to the desk's root with the key (the answer must
 * hold `version: 1`), then seals and stores the key (replacing any earlier connection) and refreshes the
 * digest. A failed connect changes nothing.
 */
export async function connectDesk(store: Store, userId: string, code: string, now: Date, env: DeskEnv = deskEnv()): Promise<void> {
  const { address, key } = parseConnectCode(code, env.allowedHosts);
  const secret = env.secret();

  // The gate: the desk locks an address out after 30 refused keys in 10 minutes, so ACE stops long before.
  const gate = recentGate(await store.getDeskGate(userId), now);
  const shut = gateWait(gate, now);
  if (shut > 0) throw new DeskError('desk_busy', shut);

  let root: unknown;
  try {
    root = await env.client({ address, key }).get('');
  } catch (e) {
    if (e instanceof DeskError && e.code === 'desk_key_off') {
      await store.putDeskGate(userId, { ...gate, refused_at: [...gate.refused_at, now.toISOString()] });
      throw new DeskError('desk_key_off');
    }
    if (e instanceof DeskError && e.code === 'desk_busy') {
      const s = e.retryInS ?? CONNECT_BUSY_DEFAULT_S;
      await store.putDeskGate(userId, { ...gate, busy_until: secondsAfter(now, s) });
      throw new DeskError('desk_busy', s);
    }
    throw new DeskError('desk_unreachable');
  }
  parseRoot(root); // version 1, or desk_unreachable
  const name = (root as { desk?: unknown }).desk;

  const conn = await store.putDesk(userId, {
    address,
    key_cipher: sealKey(key, userId, secret),
    key_prefix: key.slice(0, 10),
    desk_name: typeof name === 'string' && name.trim() !== '' ? line(name) : null,
    status: 'ok',
    connected_at: now.toISOString(),
    last_ok_at: now.toISOString(),
    retry_at: null,
    refresh_tried_at: null,
    digest: null,
    digest_at: null,
  });
  // a key the desk took clears the user's refusals and any wait
  if (gate.refused_at.length > 0 || gate.busy_until !== null) await store.putDeskGate(userId, { refused_at: [], busy_until: null });
  try {
    await refreshDigest(store, env, userId, conn, now);
  } catch {
    // connected; the card says the desk did not answer yet, and the next state read tries again
  }
}

/** The gate with only the refusals inside the window (either direction of `now`) and a wait still in force. */
function recentGate(gate: DeskGate, now: Date): DeskGate {
  const t = now.getTime();
  const refused_at = gate.refused_at.filter((at) => Math.abs(t - Date.parse(at)) < CONNECT_WINDOW_MS).sort().slice(-CONNECT_REFUSALS * 2);
  const until = ms(gate.busy_until);
  return { refused_at, busy_until: until !== null && until > t ? gate.busy_until : null };
}

/** Seconds until a connect may call the desk again, or 0: a 429's wait, or until fewer than 5 refusals stay inside the window. */
function gateWait(gate: DeskGate, now: Date): number {
  const t = now.getTime();
  let until = ms(gate.busy_until) ?? 0;
  if (gate.refused_at.length >= CONNECT_REFUSALS) {
    // the refusal whose leaving the window brings the count under the limit
    const key = gate.refused_at[gate.refused_at.length - CONNECT_REFUSALS] as string;
    until = Math.max(until, Date.parse(key) + CONNECT_WINDOW_MS);
  }
  return until > t ? Math.ceil((until - t) / 1000) : 0;
}

/**
 * `POST /api/desk/refresh`: at most one desk call in 30 seconds (a second tap is answered from what is stored),
 * none while the key is off (`desk_key_off`) or a wait is in force (`desk_busy`).
 */
export async function refreshDesk(store: Store, userId: string, now: Date, env: DeskEnv = deskEnv()): Promise<void> {
  const conn = await store.getDesk(userId);
  if (!conn) throw new DeskError('desk_not_connected');
  if (conn.status === 'key_off') throw new DeskError('desk_key_off');
  const tried = ms(conn.refresh_tried_at);
  if (tried !== null && Math.abs(now.getTime() - tried) < REFRESH_GUARD_MS) return;
  const left = waitLeft(conn, now);
  if (left > 0) throw new DeskError('desk_busy', left);
  await patch(store, userId, conn, { refresh_tried_at: now.toISOString() });
  await refreshDigest(store, env, userId, conn, now);
}

/**
 * Before a state read: refreshes the digest when the key is on, no wait is in force, and the digest is missing
 * or 10 minutes or more away from `now` in either direction. Never throws.
 */
export async function ensureDesk(store: Store, userId: string, now: Date, env?: DeskEnv): Promise<void> {
  try {
    const conn = await store.getDesk(userId);
    if (!conn || conn.status !== 'ok') return;
    if (waitLeft(conn, now) > 0) return;
    const at = ms(conn.digest_at);
    if (conn.digest !== null && at !== null && Math.abs(now.getTime() - at) < STALE_MS) return;
    await refreshDigest(store, env ?? deskEnv(), userId, conn, now, DESK_STATE_TIMEOUT_MS);
  } catch {
    // a desk problem never fails a state read
  }
}

/** The Brief's desk card, after `ensureDesk`; null when the key is to be left out. Never throws. */
export async function deskCardFor(
  store: Store,
  userId: string,
  now: Date,
  promptDismissed: boolean,
  env?: DeskEnv,
): Promise<DeskCard | null> {
  try {
    await ensureDesk(store, userId, now, env);
    const [conn, handled] = await Promise.all([store.getDesk(userId), store.listHandled(userId)]);
    return deskCard({
      connection: conn ? { status: conn.status, digest: conn.digest, digestAt: conn.digest_at } : null,
      promptDismissed,
      handledRefs: new Set(handled.map((h) => h.ref)),
      today: istDay(now),
      now,
    });
  } catch {
    return null;
  }
}

/** `DELETE /api/desk`: forgets the key and the digest, and stops offering the connect card. */
export async function disconnectDesk(store: Store, userId: string): Promise<void> {
  await store.deleteDesk(userId);
  await store.patchSettings(userId, { desk_prompt_dismissed: true });
}

export interface DeskInfo {
  connected: boolean;
  status: 'ok' | 'key_off' | null;
  desk_name: string | null;
  host: string | null;
  key_prefix: string | null;
  connected_at: string | null;
  last_ok_at: string | null;
}

/** `GET /api/desk`. Never the key or the sealed key. */
export async function deskStatus(store: Store, userId: string): Promise<DeskInfo> {
  const conn = await store.getDesk(userId);
  if (!conn) {
    return { connected: false, status: null, desk_name: null, host: null, key_prefix: null, connected_at: null, last_ok_at: null };
  }
  const host = /^https:\/\/([a-z0-9.-]+)\/api\/v1$/.exec(conn.address)?.[1] ?? null;
  return {
    connected: true,
    status: conn.status,
    desk_name: conn.desk_name,
    host,
    key_prefix: conn.key_prefix,
    connected_at: conn.connected_at,
    last_ok_at: conn.last_ok_at,
  };
}

/** How the ops layer files an item for `desk_accept`: runs `add_item` and returns the new item's id. */
export type AddItemFn = (args: z.infer<typeof AddItemArgs>) => Promise<string>;

/**
 * `desk_accept`: turns one current suggestion into an item (4.12). A repeat returns the same item.
 * The only way a desk fact becomes an item.
 */
export async function acceptSuggestion(
  store: Store,
  userId: string,
  ref: string,
  now: Date,
  addItem: AddItemFn,
  env: DeskEnv = deskEnv(),
): Promise<{ item_id: string }> {
  const done = (await store.listHandled(userId)).find((h) => h.ref === ref);
  if (done) {
    if (done.outcome === 'added' && done.item_id !== null) return { item_id: done.item_id };
    throw new DeskError('not_found');
  }
  const conn = await store.getDesk(userId);
  if (!conn) throw new DeskError('desk_not_connected');
  if (conn.status === 'key_off') throw new DeskError('desk_key_off');
  const target = conn.digest ? findSuggestion(conn.digest, istDay(now), ref) : null;
  if (!target) throw new DeskError('not_found');

  let itemId: string;
  if (target.kind === 'late') {
    itemId = await addItem({ kind: 'decide', title: clip(target.title, 140) });
  } else {
    let contact: { name: string; phone?: string | null } | null = null;
    try {
      const clients = await call(store, env, userId, conn, '/clients', now, parseClients);
      const client = clients.items.find((c) => c.project_codes.includes(target.project_code));
      contact = client ? (client.contacts.find((k) => k.access === 'approver') ?? client.contacts[0] ?? null) : null;
    } catch {
      contact = null; // the item is still made, with the client's name and no phone
    }
    const contactName = contact?.name.replace(/\s+/g, ' ').trim() ?? '';
    // a person's name is at most 80 characters (4.3), whatever the desk holds
    const person = clip(contactName !== '' ? contactName : target.client_name, 80);
    itemId = await addItem({
      kind: 'chase',
      title: clip(`${target.deliverable_kind} reply`, 140),
      person_name: person,
      due_date: target.reply_due_on,
    });
    if (contactName !== '' && typeof contact?.phone === 'string') {
      try {
        const phone = normalizePhone(contact.phone);
        const p = await store.findPersonByName(userId, person);
        if (p && p.phone_e164 === null) await store.setPersonPhone(userId, p.id, phone); // an existing phone is never overwritten
      } catch {
        // a phone that does not pass the rule is not saved
      }
    }
  }

  const first = await store.putHandled(userId, { ref, outcome: 'added', item_id: itemId, created_at: now.toISOString() });
  if (!first) {
    // another request handled this ref at the same moment: keep its outcome, and drop the duplicate just made
    const other = (await store.listHandled(userId)).find((h) => h.ref === ref);
    await store.patchItem(userId, itemId, { status: 'dropped', day: null, slot: null, updated_at: now.toISOString() });
    if (other?.outcome === 'added' && other.item_id !== null) return { item_id: other.item_id };
    throw new DeskError('not_found');
  }
  return { item_id: itemId };
}

/** `desk_skip`: records a current suggestion as skipped; it does not come back. */
export async function skipSuggestion(store: Store, userId: string, ref: string, now: Date): Promise<{ ref: string; outcome: 'added' | 'skipped' }> {
  const done = (await store.listHandled(userId)).find((h) => h.ref === ref);
  if (done) return { ref, outcome: done.outcome };
  const conn = await store.getDesk(userId);
  if (!conn) throw new DeskError('desk_not_connected');
  const target = conn.digest ? findSuggestion(conn.digest, istDay(now), ref) : null;
  if (!target) throw new DeskError('not_found');
  await store.putHandled(userId, { ref, outcome: 'skipped', item_id: null, created_at: now.toISOString() });
  return { ref, outcome: 'skipped' };
}

/* ---- The reader: the only way the assistant reaches the desk (4.8) ---- */

export type DeskToolErrorCode = 'desk_not_connected' | 'desk_key_off' | 'desk_busy' | 'desk_unreachable';
export interface DeskToolError {
  error: DeskToolErrorCode;
}
/** A live overview, or (desk busy or not answering) the stored digest with `as_of` set to its age label. */
export type DeskOverviewResult = OverviewForModel | ReturnType<typeof digestForModel> | DeskToolError;
export type DeskProjectResult =
  | ProjectForModel
  | { error: 'not_found'; projects: { code: string; name: string }[] }
  | { error: 'ambiguous'; matches: { code: string; name: string; client_name: string }[] }
  | DeskToolError;

export interface DeskReader {
  overview(userId: string, now: Date): Promise<DeskOverviewResult>;
  project(userId: string, query: string, now: Date): Promise<DeskProjectResult>;
}

const toolError = (e: unknown): DeskToolError => {
  const code = e instanceof DeskError ? e.code : 'desk_unreachable';
  if (code === 'desk_key_off' || code === 'desk_busy' || code === 'desk_not_connected') return { error: code };
  return { error: 'desk_unreachable' };
};

export function deskReader(store: Store, env?: DeskEnv): DeskReader {
  const envOf = () => env ?? deskEnv();
  return {
    async overview(userId, now) {
      let conn: DeskConnection | null;
      try {
        conn = await store.getDesk(userId);
      } catch {
        return { error: 'desk_unreachable' };
      }
      if (!conn) return { error: 'desk_not_connected' };
      try {
        return await call(store, envOf(), userId, conn, '/overview', now, overviewForModel);
      } catch (e) {
        const err = toolError(e);
        if (err.error === 'desk_key_off') return err;
        if (conn.digest !== null) {
          const at = ms(conn.digest_at) ?? now.getTime();
          return digestForModel(conn.digest, ageLabel(now.getTime() - at));
        }
        return err;
      }
    },

    async project(userId, query, now) {
      let conn: DeskConnection | null;
      try {
        conn = await store.getDesk(userId);
      } catch {
        return { error: 'desk_unreachable' };
      }
      if (!conn) return { error: 'desk_not_connected' };
      const e = envOf();
      let list: DeskProjects['items'];
      try {
        list = (await call(store, e, userId, conn, '/projects', now, parseProjects)).items;
      } catch (err) {
        return toolError(err);
      }
      const notFound = () => ({
        error: 'not_found' as const,
        projects: list.slice(0, MODEL_LIST_MAX).map((p) => ({ code: line(p.code), name: line(p.name) })),
      });

      const q = typeof query === 'string' ? query.replace(/\s+/g, ' ').trim().toLowerCase() : '';
      if (q.length < 2 || q.length > 60) return notFound();
      const exact = list.find((p) => p.code.toLowerCase() === q);
      const matches = exact ? [exact] : list.filter((p) => p.name.toLowerCase().includes(q) || p.client_name.toLowerCase().includes(q));
      if (matches.length === 0) return notFound();
      if (matches.length > 1) {
        return {
          error: 'ambiguous',
          matches: matches.slice(0, MODEL_LIST_MAX).map((p) => ({ code: line(p.code), name: line(p.name), client_name: line(p.client_name) })),
        };
      }
      const path = `/projects/${(matches[0] as { code: string }).code}`;
      if (!isDeskPath(path)) return notFound();
      try {
        return await call(store, e, userId, conn, path, now, projectForModel);
      } catch (err) {
        if (err instanceof DeskError && (err.code === 'not_found' || err.code === 'bad_request')) return notFound();
        return toolError(err);
      }
    },
  };
}
