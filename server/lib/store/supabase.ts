import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { DeskDigest } from '../contract/desk';
import { ApiError, NotReadyError, sessionClient } from '../http';
import { DEFAULT_SETTINGS } from './memory';
import {
  ConstraintError,
  StoreError,
  type CalendarBlock,
  type ConnectorToken,
  type DeskConnection,
  type DeskGate,
  type DeskHandled,
  type DeskPatch,
  type Device,
  type ItemFilter,
  type ItemPatch,
  type ItemRow,
  type NewDeskConnection,
  type NewMessage,
  type Person,
  type Settings,
  type Store,
  type StoredMessage,
} from './types';

/*
 * The Supabase store: the `Store` interface over the tables of 4.2 (supabase/migrations). Runs on the server
 * only, in one of two accesses (Decision 27):
 *
 * - service: the secret key is set. One client per process with that key, which bypasses row-level security.
 *   That is why every query below filters on `user_id` itself (the one exception is findConnectorTokenByHash).
 * - session: no secret key. Each request reaches the database as the signed-in user: a client made from the
 *   publishable key that carries his own access token, made once per request (`sessionClient` in http.ts).
 *   Row-level security is then the lock; the explicit `user_id` filters stay. The server-only tables and the
 *   read across users have no session: they throw `NotReadyError`, except the two desk reads the state builder
 *   makes, which answer "no connection" and an empty list.
 */

type Db = SupabaseClient;
type Row = Record<string, unknown>;
interface DbError {
  code?: string;
  message?: string;
}

/** `service` when `SUPABASE_SECRET_KEY` is set and not empty, else `session` (Decision 27). */
export function accessMode(): 'service' | 'session' {
  return (process.env.SUPABASE_SECRET_KEY ?? '').trim() !== '' ? 'service' : 'session';
}

const g = globalThis as unknown as { __aceSupabaseClient?: Db; __acePublishableClient?: Db };

/** One client per process, made on first use so importing this module never needs the environment. */
export function getSupabaseClient(): Db {
  if (g.__aceSupabaseClient) return g.__aceSupabaseClient;
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SECRET_KEY;
  if (!url || !key) throw new Error('supabase client: the server is not configured');
  g.__aceSupabaseClient = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  return g.__aceSupabaseClient;
}

/** URL and publishable key for session access; either missing means this server is not set up. */
function publicConfig(): { url: string; key: string } {
  const url = process.env.SUPABASE_URL ?? '';
  const key = process.env.SUPABASE_PUBLISHABLE_KEY ?? '';
  if (url === '' || key === '') throw new NotReadyError();
  return { url, key };
}

const NO_SESSION_STORAGE = { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } as const;

/** Session access: one client per process with the publishable key alone, for `auth.getUser` (it holds no session). */
export function getPublishableClient(): Db {
  if (g.__acePublishableClient) return g.__acePublishableClient;
  const { url, key } = publicConfig();
  g.__acePublishableClient = createClient(url, key, { auth: NO_SESSION_STORAGE });
  return g.__acePublishableClient;
}

/** Session access: a client that reaches the database as the owner of `token` (role `authenticated`), nothing stronger. */
export function makeSessionClient(token: string): Db {
  const { url, key } = publicConfig();
  return createClient(url, key, { auth: NO_SESSION_STORAGE, global: { headers: { Authorization: `Bearer ${token}` } } });
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isUuid = (v: unknown): v is string => typeof v === 'string' && UUID.test(v);

/** A method without a user id never runs. */
function uid(userId: string, method: string): string {
  if (typeof userId !== 'string' || userId.trim() === '') throw new StoreError(`store.${method}: no user id`, method);
  return userId;
}

/**
 * Turns a database error into the store's errors. By SQLSTATE: 23505 (unique), 23514 (check),
 * 23503 (foreign key) and 22P02 (text that is not a uuid) are an illegal write: `ConstraintError`.
 * Anything else is a `StoreError` naming the method and the code. The message never carries row data
 * (Postgres puts that in `details`, which is ignored), the key or the URL.
 */
export function dbError(method: string, error: DbError): StoreError {
  const code = /^[A-Za-z0-9]{1,10}$/.test(error.code ?? '') ? (error.code as string) : 'unknown';
  const name = /"([a-z0-9_]+)"/.exec(error.message ?? '')?.[1];
  if (code === '23505' || code === '23514' || code === '23503' || code === '22P02') {
    return new ConstraintError(`store.${method}: ${code}${name ? ` ${name}` : ''}`, method, code);
  }
  return new StoreError(`store.${method}: database error ${code}`, method, code);
}

/** PostgREST's codes for a token it does not take: invalid or expired (301), claims not valid (303). */
const REFUSED_TOKEN = new Set(['PGRST301', 'PGRST303']);

/**
 * The error a failed database answer becomes. Service access: exactly `dbError`. Session access: an answer that
 * says the token is expired or invalid (`PGRST301`, `PGRST303`, HTTP 401) is `unauthorized`, so the app signs
 * in again; never the database's message.
 */
export function storeFailure(method: string, res: { error: DbError | null; status?: number }, access = accessMode()): Error {
  const error = res.error ?? {};
  if (access === 'session' && (res.status === 401 || REFUSED_TOKEN.has(error.code ?? ''))) {
    return new ApiError('unauthorized', 'Sign in again.');
  }
  return dbError(method, error);
}

/** The constraint name a 23505 names, or null for any other error. */
function uniqueName(error: DbError): string | null {
  if (error.code !== '23505') return null;
  return /"([a-z0-9_]+)"/.exec(error.message ?? '')?.[1] ?? null;
}

/** Postgres returns timestamptz as `2026-12-07T10:00:00+00:00`; the store speaks `...Z` like the memory store. */
const ts = (v: unknown): string | null => (v === null || v === undefined ? null : new Date(v as string).toISOString());
const tsReq = (v: unknown): string => ts(v) as string;

const ITEM_COLUMNS = [
  'kind', 'title', 'short_title', 'status', 'person_id', 'due_date', 'est_minutes', 'window_label', 'day', 'slot',
  'slip_count', 'needs_choice', 'decision', 'source', 'chase_count', 'last_chased_at', 'created_at', 'updated_at', 'done_at',
] as const;
const PATCHABLE_ITEM_COLUMNS = ITEM_COLUMNS.filter((c) => c !== 'created_at');

function toItem(r: Row): ItemRow {
  return {
    id: r.id as string,
    kind: r.kind as ItemRow['kind'],
    title: r.title as string,
    short_title: (r.short_title as string | null) ?? null,
    status: r.status as ItemRow['status'],
    person_id: (r.person_id as string | null) ?? null,
    due_date: (r.due_date as string | null) ?? null,
    est_minutes: (r.est_minutes as number | null) ?? null,
    window_label: (r.window_label as string | null) ?? null,
    day: (r.day as string | null) ?? null,
    slot: (r.slot as number | null) ?? null,
    slip_count: r.slip_count as number,
    needs_choice: r.needs_choice as boolean,
    decision: (r.decision as ItemRow['decision']) ?? null,
    source: r.source as ItemRow['source'],
    chase_count: r.chase_count as number,
    last_chased_at: ts(r.last_chased_at),
    created_at: tsReq(r.created_at),
    updated_at: tsReq(r.updated_at),
    done_at: ts(r.done_at),
  };
}

function toPerson(r: Row): Person {
  return {
    id: r.id as string,
    name: r.name as string,
    phone_e164: (r.phone_e164 as string | null) ?? null,
    created_at: tsReq(r.created_at),
  };
}

function toMessage(r: Row): StoredMessage {
  return {
    id: r.id as string,
    role: r.role as StoredMessage['role'],
    origin: r.origin as StoredMessage['origin'],
    blocks: r.blocks as StoredMessage['blocks'],
    day: (r.day as string | null) ?? null,
    usage: r.usage ?? null,
    created_at: tsReq(r.created_at),
  };
}

function toToken(r: Row): ConnectorToken {
  return {
    id: r.id as string,
    token_hash: r.token_hash as string,
    label: r.label as string,
    created_at: tsReq(r.created_at),
    last_used_at: ts(r.last_used_at),
    revoked_at: ts(r.revoked_at),
  };
}

function toSettings(r: Row | null): Settings {
  if (!r) return { ...DEFAULT_SETTINGS };
  return {
    display_name: (r.display_name as string) ?? DEFAULT_SETTINGS.display_name,
    day_start_min: (r.day_start_min as number) ?? DEFAULT_SETTINGS.day_start_min,
    day_end_min: (r.day_end_min as number) ?? DEFAULT_SETTINGS.day_end_min,
    suggestion_dismissed_on: (r.suggestion_dismissed_on as string | null) ?? null,
    last_rollover_on: (r.last_rollover_on as string | null) ?? null,
    desk_prompt_dismissed: (r.desk_prompt_dismissed as boolean) ?? false,
  };
}

/** Every desk_connections column except key_cipher, which only getDeskSecret selects. */
const DESK_COLUMNS = 'address,key_prefix,desk_name,status,connected_at,last_ok_at,retry_at,refresh_tried_at,digest,digest_at';
const DESK_PATCH_KEYS = ['desk_name', 'status', 'last_ok_at', 'retry_at', 'refresh_tried_at', 'digest', 'digest_at'] as const;

function toDesk(r: Row): DeskConnection {
  // a stored digest that no longer matches the shape reads as none (the next refresh rebuilds it)
  const digest = r.digest === null || r.digest === undefined ? null : DeskDigest.safeParse(r.digest);
  return {
    address: r.address as string,
    key_prefix: r.key_prefix as string,
    desk_name: (r.desk_name as string | null) ?? null,
    status: r.status as DeskConnection['status'],
    connected_at: tsReq(r.connected_at),
    last_ok_at: ts(r.last_ok_at),
    retry_at: ts(r.retry_at),
    refresh_tried_at: ts(r.refresh_tried_at),
    digest: digest && digest.success ? digest.data : null,
    digest_at: ts(r.digest_at),
  };
}

function toHandled(r: Row): DeskHandled {
  return {
    ref: r.ref as string,
    outcome: r.outcome as DeskHandled['outcome'],
    item_id: (r.item_id as string | null) ?? null,
    created_at: tsReq(r.created_at),
  };
}

const SETTINGS_KEYS = [
  'display_name', 'day_start_min', 'day_end_min', 'suggestion_dismissed_on', 'last_rollover_on', 'desk_prompt_dismissed',
] as const;

/** `%`, `_` and `\` are wildcards in ilike; the name is matched literally. */
const escapeLike = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`);

/** What a test may replace: how a session client is made from a token (default `makeSessionClient`). */
export interface SupabaseStoreOptions {
  sessionClient?: (token: string) => Db;
}

export function createSupabaseStore(opts: SupabaseStoreOptions = {}): Store {
  const makeSession = opts.sessionClient ?? makeSessionClient;
  /** Service: the process's client. Session: this request's client; no verified token in the request is `NotReadyError`. */
  const db = (): Db => {
    if (accessMode() === 'service') return getSupabaseClient();
    const client = sessionClient(makeSession);
    if (client === null) throw new NotReadyError();
    return client;
  };
  /** A server-only table, or a read across users: there is no session for it. */
  const serviceOnly = (): void => {
    if (accessMode() === 'session') throw new NotReadyError();
  };

  /** Throws the mapped error, or returns the data. */
  function ok<T>(method: string, res: { data: T; error: DbError | null; status?: number }): T {
    if (res.error) throw storeFailure(method, res);
    return res.data;
  }

  const store: Store = {
    // ---- settings ----
    async getSettings(userId) {
      uid(userId, 'getSettings');
      const res = await db().from('settings').select('*').eq('user_id', userId).maybeSingle();
      return toSettings(ok('getSettings', res) as Row | null);
    },
    async patchSettings(userId, patch) {
      uid(userId, 'patchSettings');
      const values: Row = { user_id: userId };
      for (const k of SETTINGS_KEYS) if (patch[k] !== undefined) values[k] = patch[k];
      // an upsert: a user whose settings row is missing gets it; only the given columns change
      const res = await db().from('settings').upsert(values, { onConflict: 'user_id' }).select('*').single();
      return toSettings(ok('patchSettings', res) as Row);
    },
    async listUserIds() {
      serviceOnly();
      const res = await db().from('settings').select('user_id').order('user_id', { ascending: true });
      return (ok('listUserIds', res) as Row[]).map((r) => r.user_id as string);
    },

    // ---- people ----
    async findPersonByName(userId, name) {
      uid(userId, 'findPersonByName');
      const key = name.trim().toLowerCase();
      if (!key) return null;
      const res = await db().from('people').select('*').eq('user_id', userId).ilike('name', escapeLike(key)).limit(10);
      const rows = ok('findPersonByName', res) as Row[];
      const hit = rows.find((r) => (r.name as string).toLowerCase() === key);
      return hit ? toPerson(hit) : null;
    },
    async createPerson(userId, input) {
      uid(userId, 'createPerson');
      const name = input.name.trim();
      if (!name) throw new ConstraintError('store.createPerson: person name is empty');
      const values: Row = { user_id: userId, name, phone_e164: input.phone_e164 ?? null, created_at: input.created_at };
      if (input.id !== undefined) values.id = input.id;
      const res = await db().from('people').insert(values).select('*').single();
      return toPerson(ok('createPerson', res) as Row);
    },
    async listPeople(userId) {
      uid(userId, 'listPeople');
      const res = await db().from('people').select('*').eq('user_id', userId).order('created_at', { ascending: true }).order('id', { ascending: true });
      return (ok('listPeople', res) as Row[]).map(toPerson);
    },
    async setPersonPhone(userId, personId, phone) {
      uid(userId, 'setPersonPhone');
      if (!isUuid(personId)) return null;
      const res = await db().from('people').update({ phone_e164: phone }).eq('user_id', userId).eq('id', personId).select('*').maybeSingle();
      const row = ok('setPersonPhone', res) as Row | null;
      return row ? toPerson(row) : null;
    },

    // ---- items ----
    async getItem(userId, id) {
      uid(userId, 'getItem');
      if (!isUuid(id)) return null;
      const res = await db().from('items').select('*').eq('user_id', userId).eq('id', id).maybeSingle();
      const row = ok('getItem', res) as Row | null;
      return row ? toItem(row) : null;
    },
    async listItems(userId, filter: ItemFilter = {}) {
      uid(userId, 'listItems');
      let q = db().from('items').select('*').eq('user_id', userId);
      if (filter.status !== undefined) q = q.eq('status', filter.status);
      if (filter.kind !== undefined) q = q.eq('kind', filter.kind);
      if (filter.day !== undefined) q = filter.day === null ? q.is('day', null) : q.eq('day', filter.day);
      if (filter.person_id !== undefined) {
        if (!isUuid(filter.person_id)) return [];
        q = q.eq('person_id', filter.person_id);
      }
      const res = await q.order('created_at', { ascending: true }).order('id', { ascending: true });
      return (ok('listItems', res) as Row[]).map(toItem);
    },
    async insertItem(userId, item) {
      uid(userId, 'insertItem');
      const values: Row = { user_id: userId, id: item.id };
      for (const c of ITEM_COLUMNS) values[c] = item[c];
      const res = await db().from('items').insert(values).select('*').single();
      return toItem(ok('insertItem', res) as Row);
    },
    async patchItem(userId, id, patch: ItemPatch) {
      uid(userId, 'patchItem');
      if (!isUuid(id)) return null;
      const values: Row = {};
      for (const c of PATCHABLE_ITEM_COLUMNS) if (patch[c] !== undefined) values[c] = patch[c];
      if (Object.keys(values).length === 0) return store.getItem(userId, id);
      // the database clock overwrites updated_at on every update (trigger), whatever the patch says
      const res = await db().from('items').update(values).eq('user_id', userId).eq('id', id).select('*').maybeSingle();
      const row = ok('patchItem', res) as Row | null;
      return row ? toItem(row) : null;
    },
    async claimSlot(userId, itemId, day) {
      uid(userId, 'claimSlot');
      const cur = await store.getItem(userId, itemId);
      if (!cur) return null;
      if (cur.kind !== 'do') throw new ConstraintError('store.claimSlot: only a do item may hold a slot');
      if (cur.day === day && cur.slot !== null) return cur.slot;
      for (let slot = 1; slot <= 3; slot++) {
        // The update is guarded by the day the item was read with (null for an item in Later), so two
        // callers cannot both move the same item; the unique index decides who gets a slot.
        let q = db().from('items').update({ day, slot }).eq('user_id', userId).eq('id', itemId);
        q = cur.day === null ? q.is('day', null) : q.eq('day', cur.day);
        const res = await q.select('id');
        if (res.error) {
          if (uniqueName(res.error) === 'items_user_day_slot_key') continue; // taken, try the next
          throw storeFailure('claimSlot', res);
        }
        if ((res.data as Row[]).length === 1) return slot;
        // no row matched the guard: the item changed under us
        const now = await store.getItem(userId, itemId);
        if (now && now.day === day && now.slot !== null) return now.slot;
        throw new ConstraintError('store.claimSlot: the item changed during the claim');
      }
      return null;
    },

    // ---- messages ----
    async insertMessage(userId, msg: NewMessage) {
      uid(userId, 'insertMessage');
      const res = await db().from('messages').insert(messageValues(userId, msg)).select('*').single();
      return toMessage(ok('insertMessage', res) as Row);
    },
    async listMessages(userId, opts) {
      uid(userId, 'listMessages');
      let q = db().from('messages').select('*').eq('user_id', userId);
      if (opts.before !== undefined) q = q.lt('created_at', opts.before);
      const res = await q.order('created_at', { ascending: false }).order('id', { ascending: false }).limit(opts.limit + 1);
      const rows = ok('listMessages', res) as Row[];
      const has_more = rows.length > opts.limit;
      return { messages: rows.slice(0, opts.limit).reverse().map(toMessage), has_more };
    },
    async insertDailyMessage(userId, msg) {
      uid(userId, 'insertDailyMessage');
      const res = await db().from('messages').insert(messageValues(userId, msg));
      if (res.error) {
        if (uniqueName(res.error) === 'messages_user_origin_day_key') return false;
        throw storeFailure('insertDailyMessage', res);
      }
      return true;
    },

    async countMessages(userId, opts) {
      uid(userId, 'countMessages');
      const res = await db().from('messages').select('id', { count: 'exact', head: true }).eq('user_id', userId)
        .eq('role', opts.role).eq('origin', opts.origin).gte('created_at', opts.from).lt('created_at', opts.to);
      if (res.error) throw storeFailure('countMessages', res);
      return res.count ?? 0;
    },

    // ---- calendar ----
    async replaceCalendarDay(userId, day, blocks: CalendarBlock[], syncedAt) {
      uid(userId, 'replaceCalendarDay');
      // the primary key is (user_id, day, start_min, end_min): duplicate blocks must go before the insert
      const seen = new Set<string>();
      const rows: Row[] = [];
      for (const b of blocks) {
        const k = `${b.start_min}:${b.end_min}`;
        if (seen.has(k)) continue;
        seen.add(k);
        rows.push({ user_id: userId, day, start_min: b.start_min, end_min: b.end_min, synced_at: syncedAt });
      }
      const del = await db().from('calendar_blocks').delete().eq('user_id', userId).eq('day', day);
      if (del.error) throw storeFailure('replaceCalendarDay', del);
      if (rows.length === 0) return;
      const ins = await db().from('calendar_blocks').insert(rows);
      if (ins.error) throw storeFailure('replaceCalendarDay', ins);
    },
    async getCalendarDay(userId, day) {
      uid(userId, 'getCalendarDay');
      const res = await db().from('calendar_blocks').select('start_min,end_min').eq('user_id', userId).eq('day', day)
        .order('start_min', { ascending: true }).order('end_min', { ascending: true });
      return (ok('getCalendarDay', res) as Row[]).map((r) => ({ start_min: r.start_min as number, end_min: r.end_min as number }));
    },

    // ---- devices ----
    async upsertDevice(userId, device: Device) {
      uid(userId, 'upsertDevice');
      serviceOnly();
      // apns_token is unique across all users, so a token that moves to a new owner changes owner here
      const res = await db().from('devices')
        .upsert({ user_id: userId, apns_token: device.apns_token, env: device.env, updated_at: device.updated_at }, { onConflict: 'apns_token' });
      if (res.error) throw storeFailure('upsertDevice', res);
    },
    async deleteDevice(userId, apnsToken) {
      uid(userId, 'deleteDevice');
      serviceOnly();
      const res = await db().from('devices').delete().eq('user_id', userId).eq('apns_token', apnsToken);
      if (res.error) throw storeFailure('deleteDevice', res);
    },
    async listDevices(userId) {
      uid(userId, 'listDevices');
      serviceOnly();
      const res = await db().from('devices').select('apns_token,env,updated_at').eq('user_id', userId).order('updated_at', { ascending: true });
      return (ok('listDevices', res) as Row[]).map((r) => ({
        apns_token: r.apns_token as string,
        env: r.env as Device['env'],
        updated_at: tsReq(r.updated_at),
      }));
    },

    // ---- connector tokens ----
    async insertConnectorToken(userId, token) {
      uid(userId, 'insertConnectorToken');
      serviceOnly();
      const res = await db().from('connector_tokens').insert({
        id: token.id,
        user_id: userId,
        token_hash: token.token_hash,
        label: token.label,
        created_at: token.created_at,
        last_used_at: token.last_used_at,
        revoked_at: token.revoked_at,
      }).select('*').single();
      return toToken(ok('insertConnectorToken', res) as Row);
    },
    /** The one lookup without a user id: it is how a connector token finds its user. */
    async findConnectorTokenByHash(tokenHash) {
      serviceOnly();
      if (typeof tokenHash !== 'string' || !/^[0-9a-f]{64}$/.test(tokenHash)) return null;
      const res = await db().from('connector_tokens').select('*').eq('token_hash', tokenHash).maybeSingle();
      const row = ok('findConnectorTokenByHash', res) as Row | null;
      return row ? { userId: row.user_id as string, token: toToken(row) } : null;
    },
    async listConnectorTokens(userId) {
      uid(userId, 'listConnectorTokens');
      serviceOnly();
      const res = await db().from('connector_tokens').select('*').eq('user_id', userId).order('created_at', { ascending: true }).order('id', { ascending: true });
      return (ok('listConnectorTokens', res) as Row[]).map(toToken);
    },
    async revokeConnectorToken(userId, id, at) {
      uid(userId, 'revokeConnectorToken');
      serviceOnly();
      if (!isUuid(id)) return false;
      // only a live token is stamped (a second revoke keeps the first time); true when the token exists at all
      const res = await db().from('connector_tokens').update({ revoked_at: at }).eq('user_id', userId).eq('id', id).is('revoked_at', null).select('id');
      if ((ok('revokeConnectorToken', res) as Row[]).length > 0) return true;
      const found = await db().from('connector_tokens').select('id').eq('user_id', userId).eq('id', id).maybeSingle();
      return ok('revokeConnectorToken', found) !== null;
    },
    async touchConnectorToken(userId, id, at) {
      uid(userId, 'touchConnectorToken');
      serviceOnly();
      if (!isUuid(id)) return;
      const res = await db().from('connector_tokens').update({ last_used_at: at }).eq('user_id', userId).eq('id', id);
      if (res.error) throw storeFailure('touchConnectorToken', res);
    },

    // ---- desk ----
    async getDesk(userId) {
      uid(userId, 'getDesk');
      // session access: the state builder and the assistant's desk tools read "no connection"
      if (accessMode() === 'session') return null;
      const res = await db().from('desk_connections').select(DESK_COLUMNS).eq('user_id', userId).maybeSingle();
      const row = ok('getDesk', res) as Row | null;
      return row ? toDesk(row) : null;
    },
    /** The only read of key_cipher. */
    async getDeskSecret(userId) {
      uid(userId, 'getDeskSecret');
      serviceOnly();
      const res = await db().from('desk_connections').select('key_cipher').eq('user_id', userId).maybeSingle();
      const row = ok('getDeskSecret', res) as Row | null;
      return row && typeof row.key_cipher === 'string' ? row.key_cipher : null;
    },
    async putDesk(userId, row: NewDeskConnection) {
      uid(userId, 'putDesk');
      serviceOnly();
      const values: Row = {
        user_id: userId,
        address: row.address,
        key_cipher: row.key_cipher,
        key_prefix: row.key_prefix,
        desk_name: row.desk_name,
        status: row.status,
        connected_at: row.connected_at,
        last_ok_at: row.last_ok_at,
        retry_at: row.retry_at,
        refresh_tried_at: row.refresh_tried_at,
        digest: row.digest,
        digest_at: row.digest_at,
      };
      const res = await db().from('desk_connections').upsert(values, { onConflict: 'user_id' }).select(DESK_COLUMNS).single();
      return toDesk(ok('putDesk', res) as Row);
    },
    async patchDesk(userId, patch: DeskPatch) {
      uid(userId, 'patchDesk');
      serviceOnly();
      const values: Row = {};
      for (const k of DESK_PATCH_KEYS) if (patch[k] !== undefined) values[k] = patch[k];
      if (Object.keys(values).length === 0) return store.getDesk(userId);
      const res = await db().from('desk_connections').update(values).eq('user_id', userId).select(DESK_COLUMNS).maybeSingle();
      const row = ok('patchDesk', res) as Row | null;
      return row ? toDesk(row) : null;
    },
    async deleteDesk(userId) {
      uid(userId, 'deleteDesk');
      serviceOnly();
      const res = await db().from('desk_connections').delete().eq('user_id', userId).select('user_id');
      return (ok('deleteDesk', res) as Row[]).length > 0;
    },
    async listHandled(userId) {
      uid(userId, 'listHandled');
      if (accessMode() === 'session') return [];
      const res = await db().from('desk_handled').select('ref,outcome,item_id,created_at').eq('user_id', userId).order('created_at', { ascending: true });
      return (ok('listHandled', res) as Row[]).map(toHandled);
    },
    async putHandled(userId, row: DeskHandled) {
      uid(userId, 'putHandled');
      serviceOnly();
      const res = await db().from('desk_handled').insert({
        user_id: userId,
        ref: row.ref,
        outcome: row.outcome,
        item_id: row.item_id,
        created_at: row.created_at,
      });
      if (res.error) {
        if (res.error.code === '23505') return false; // the primary key (user_id, ref): already handled
        throw storeFailure('putHandled', res);
      }
      return true;
    },
    async getDeskGate(userId) {
      uid(userId, 'getDeskGate');
      serviceOnly();
      const res = await db().from('desk_gate').select('refused_at,busy_until').eq('user_id', userId).maybeSingle();
      const row = ok('getDeskGate', res) as Row | null;
      if (!row) return { refused_at: [], busy_until: null };
      const refused = Array.isArray(row.refused_at) ? (row.refused_at as unknown[]) : [];
      return { refused_at: refused.map((t) => tsReq(t)), busy_until: ts(row.busy_until) };
    },
    async putDeskGate(userId, gate: DeskGate) {
      uid(userId, 'putDeskGate');
      serviceOnly();
      const res = await db().from('desk_gate')
        .upsert({ user_id: userId, refused_at: gate.refused_at, busy_until: gate.busy_until }, { onConflict: 'user_id' });
      if (res.error) throw storeFailure('putDeskGate', res);
    },
  };
  return store;
}

function messageValues(userId: string, msg: NewMessage): Row {
  const values: Row = {
    user_id: userId,
    role: msg.role,
    origin: msg.origin ?? 'chat',
    blocks: msg.blocks,
    day: msg.day ?? null,
    usage: msg.usage ?? null,
    created_at: msg.created_at,
  };
  if (msg.id !== undefined) values.id = msg.id;
  return values;
}
