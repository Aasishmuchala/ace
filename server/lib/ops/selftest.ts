import { randomBytes, randomUUID } from 'node:crypto';
import type { Assistant } from '../assistant';
import type { Domain } from '../domain';
import { mintConnectorToken } from '../auth/connector';
import { connectDesk, DeskError, openKey, sealKey, type DeskEnv } from '../desk';
import { addDays, istDay } from '../rules';
import { runStoreContract } from '../store/contract';
import type { ItemRow, Store } from '../store/types';
import { redact } from './auth';

/*
 * The live self-test (T19). Everything it touches comes in as an argument so a test can pass fakes;
 * `deps.ts` builds the real ones. The report never holds a password, a session token or a key:
 * the passwords and tokens it made are redacted from every detail line, along with `deps.secrets()`.
 */

export interface AdminUsers {
  /** Makes a confirmed auth user and returns its id. */
  createUser(email: string, password: string): Promise<string>;
  deleteUser(id: string): Promise<void>;
  /** Deletes every row of the user in every table. */
  purgeRows(id: string): Promise<void>;
  /** How many auth users have a `selftest-` email. */
  leftoverCount(): Promise<number>;
  /**
   * Deletes the temporary users an earlier run left behind (a run the platform stopped): `sweepStaleUsers` over
   * the admin API. Returns how many went. Optional so a fake admin need not have it.
   */
  sweepStale?(now: Date): Promise<number>;
}

/** The email of a temporary user: the only shape `sweepStaleUsers` ever deletes. */
export const tempEmail = (): string => `selftest-${randomUUID()}@ace.invalid`;
/** Exactly what `tempEmail` makes, anchored at both ends: a lower-case version 4 uuid, domain `ace.invalid`. */
export const TEMP_EMAIL = /^selftest-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}@ace\.invalid$/;
/** A temporary user younger than this may belong to a run still going, and is left alone. */
export const STALE_AFTER_MS = 10 * 60_000;

/** The two calls of the auth admin API the sweep makes. */
export interface AdminUserApi {
  /** One page (from 1) of auth users. */
  listUsers(page: number, perPage: number): Promise<{ id: string; email?: string | null; created_at?: string | null }[]>;
  deleteUser(id: string): Promise<void>;
}

/**
 * Deletes every auth user whose email is exactly a temporary user's (`TEMP_EMAIL`) and who was made more than
 * 10 minutes before `now`. No other user, ever. Reads every page first, then deletes. Returns how many went.
 */
export async function sweepStaleUsers(api: AdminUserApi, now: Date, perPage = 1000, maxPages = 50): Promise<number> {
  const stale: string[] = [];
  for (let page = 1; page <= maxPages; page++) {
    const users = await api.listUsers(page, perPage);
    for (const u of users) {
      const made = typeof u.created_at === 'string' ? Date.parse(u.created_at) : NaN;
      if (typeof u.email === 'string' && TEMP_EMAIL.test(u.email) && Number.isFinite(made) && now.getTime() - made > STALE_AFTER_MS) stale.push(u.id);
    }
    if (users.length < perPage) break;
  }
  for (const id of stale) await api.deleteUser(id);
  return stale.length;
}

/** Runs the sweep if the admin has one; a failure is returned as a line for the run's cleanup check, never thrown. */
export async function sweepBeforeRun(admin: AdminUsers, now: () => Date): Promise<{ swept: number; problem: string | null }> {
  if (!admin.sweepStale) return { swept: 0, problem: null };
  try {
    return { swept: await admin.sweepStale(now()), problem: null };
  } catch {
    return { swept: 0, problem: 'the sweep of stale temporary users failed' };
  }
}

export interface SelftestDeps {
  admin: AdminUsers;
  store: Store;
  makeDomain(store: Store): Domain;
  /** Signs a user in with the public key and returns the session token. Throws when the key is not set. */
  signIn(email: string, password: string): Promise<string>;
  /** One call of the Supabase REST endpoint with the user's own token (a read unless `init` says otherwise). */
  rest(table: string, query: string, token: string, init?: { method?: string; body?: unknown }): Promise<{ status: number; body: unknown }>;
  /** One read with the publishable key alone, as a signed-out client sends it. */
  restAnon(table: string, query: string): Promise<{ status: number; body: unknown }>;
  /** The server's own address (from the incoming request) and a fetcher for it. */
  origin: string;
  http(url: string, init: RequestInit): Promise<Response>;
  assistant: Assistant;
  /**
   * The desk the desk checks use: the server's own settings (`deskEnv()`) in production. Its `client` is the only
   * way the self-test reaches the desk, so a test passes a client whose fetch is a fake and no socket is opened.
   */
  desk(): DeskEnv;
  now(): Date;
  /** Values that must never appear in the report. */
  secrets?(): string[];
}

export interface CheckResult {
  name: string;
  pass: boolean;
  ms: number;
  detail: string;
}
export interface SelftestReport {
  pass: boolean;
  checks: CheckResult[];
}

export const CHECK_NAMES = [
  'create user A',
  'store contract',
  'ten simultaneous schedule today',
  'ten simultaneous claims at the store',
  'create user B',
  'store isolation',
  'sign in both users',
  'REST items: each user reads only its own',
  "REST insert with another user's id refused",
  'REST connector_tokens refused',
  'REST devices refused',
  'REST with the publishable key alone returns nothing',
  'connector isolation',
  'desk: foreign address refused',
  'desk: real address with a random key answers key_off',
  'desk: seal and open round trip',
  'desk: REST desk_connections and desk_handled return no rows',
  'desk: sealing secret is ready',
  'assistant turn',
  'cleanup',
] as const;

/** A well-formed desk key that no desk has ever issued: `desk_` and 40 characters of the key alphabet. */
const randomDeskKey = () => `desk_${randomBytes(40).toString('base64url').slice(0, 40)}`;
const connectCode = (address: string, key: string) => JSON.stringify({ app: 'sthyra-desk', v: 1, address, key });

interface TempUser {
  label: string;
  email: string;
  password: string;
  id: string;
  token: string;
}

const tempUser = (label: string): TempUser => ({
  label,
  email: tempEmail(),
  password: randomBytes(24).toString('base64url'),
  id: '',
  token: '',
});

function newItem(title: string, createdAt: string, over: Partial<ItemRow> = {}): ItemRow {
  return {
    id: randomUUID(), kind: 'do', title, short_title: null, status: 'open', person_id: null, due_date: null,
    est_minutes: null, window_label: null, day: null, slot: null, slip_count: 0, needs_choice: false, decision: null,
    source: 'app', chase_count: 0, last_chased_at: null, created_at: createdAt, updated_at: createdAt, done_at: null, ...over,
  };
}

const msgOf = (e: unknown) => (e instanceof Error ? `${e.name}: ${e.message}` : 'threw a non-error');
const rowsOf = (body: unknown): Record<string, unknown>[] => (Array.isArray(body) ? (body as Record<string, unknown>[]) : []);

export async function runSelftest(d: SelftestDeps): Promise<SelftestReport> {
  const checks: CheckResult[] = [];
  // Users an earlier, stopped run left behind go first, so they never fail this run's cleanup.
  const sweep = await sweepBeforeRun(d.admin, d.now);
  const a = tempUser('A');
  const b = tempUser('B');
  const users = [a, b];
  const keys: string[] = [];

  const run = async (name: string, fn: () => Promise<string | void>) => {
    const t = Date.now();
    try {
      const detail = await fn();
      checks.push({ name, pass: true, ms: Date.now() - t, detail: detail ?? 'ok' });
    } catch (e) {
      checks.push({ name, pass: false, ms: Date.now() - t, detail: msgOf(e) });
    }
  };
  const need = (u: TempUser) => {
    if (u.id === '') throw new Error(`user ${u.label} was not created`);
    return u.id;
  };
  const needToken = (u: TempUser) => {
    if (u.token === '') throw new Error(`user ${u.label} has no session (sign-in did not succeed)`);
    return u.token;
  };
  const make = (u: TempUser) => async () => {
    u.id = await d.admin.createUser(u.email, u.password);
    return 'created, email confirmed';
  };

  try {
    await run('create user A', make(a));

    await run('store contract', async () => {
      const results = await runStoreContract(d.store, need(a));
      const failed = results.filter((r) => !r.pass);
      if (failed.length > 0) throw new Error(`${failed.length} of ${results.length} failed: ${failed.map((f) => `${f.name} (${f.detail})`).join('; ')}`);
      return `${results.length} of ${results.length} passed`;
    });

    await run('ten simultaneous schedule today', async () => {
      const id = need(a);
      const now = d.now();
      const today = istDay(now);
      const domain = d.makeDomain(d.store);
      const ctx = { now, actor: 'app' as const };
      const ids: string[] = [];
      for (let i = 0; i < 10; i++) {
        const out = await domain.runOp(id, 'add_item', { kind: 'do', title: `selftest item ${i + 1}` }, ctx);
        if (!out.ok) throw new Error(`add_item ${i + 1} refused: ${out.code}`);
        ids.push((out.result as { item: { id: string } }).item.id);
      }
      const outcomes = await Promise.all(ids.map((item_id) => domain.runOp(id, 'schedule', { item_id, day: 'today' }, ctx)));
      const stray = outcomes.filter((o) => !o.ok && o.code !== 'day_full');
      if (stray.length > 0) throw new Error(`unexpected refusal: ${stray.map((o) => (o.ok ? '' : o.code)).join(', ')}`);
      const placed = (await d.store.listItems(id, { day: today })).filter((i) => ids.includes(i.id) && i.slot !== null);
      const slots = placed.map((i) => i.slot).sort();
      if (placed.length !== 3) throw new Error(`${placed.length} placed, expected exactly 3`);
      if (slots.join(',') !== '1,2,3') throw new Error(`slots ${slots.join(',')}, expected 1,2,3`);
      return `3 placed in slots 1,2,3; ${outcomes.filter((o) => !o.ok).length} told the day is full`;
    });

    await run('ten simultaneous claims at the store', async () => {
      // The domain runs one operation at a time per user inside one process; this goes straight at the store.
      const id = need(a);
      const created = d.now().toISOString();
      const day = `2095-0${1 + Math.floor(Math.random() * 9)}-${String(1 + Math.floor(Math.random() * 28)).padStart(2, '0')}`;
      const rows: ItemRow[] = [];
      for (let i = 0; i < 10; i++) rows.push(await d.store.insertItem(id, newItem(`selftest claim ${i + 1}`, created)));
      const slots = await Promise.all(rows.map((r) => d.store.claimSlot(id, r.id, day)));
      const got = slots.filter((s): s is number => s !== null).sort();
      if (got.join(',') !== '1,2,3') throw new Error(`claims gave ${JSON.stringify(slots)}, expected exactly slots 1,2,3`);
      return '3 claimed in slots 1,2,3; 7 got null';
    });

    await run('create user B', make(b));

    await run('store isolation', async () => {
      const ida = need(a);
      const idb = need(b);
      const created = d.now().toISOString();
      const bItems: ItemRow[] = [];
      for (let i = 0; i < 2; i++) bItems.push(await d.store.insertItem(idb, newItem(`selftest B item ${i + 1}`, created)));
      const bPerson = await d.store.createPerson(idb, { name: `Selftest ${randomUUID().slice(0, 8)}`, created_at: created });
      const aSeen = await d.store.listItems(ida);
      const bSeen = await d.store.listItems(idb);
      const bIds = new Set(bItems.map((i) => i.id));
      if (aSeen.some((i) => bIds.has(i.id))) throw new Error('A sees B items');
      if (bSeen.length !== 2 || bSeen.some((i) => !bIds.has(i.id))) throw new Error(`B sees ${bSeen.length} items, expected only its own 2`);
      if (bSeen.some((i) => aSeen.some((x) => x.id === i.id))) throw new Error('the two users share an item id');
      if ((await d.store.getItem(ida, bItems[0]!.id)) !== null) throw new Error('A read a B item by id');
      if ((await d.store.patchItem(ida, bItems[0]!.id, { title: 'taken' })) !== null) throw new Error('A changed a B item');
      if ((await d.store.getItem(idb, bItems[0]!.id))?.title !== bItems[0]!.title) throw new Error('a B item changed');
      if ((await d.store.listPeople(ida)).some((p) => p.id === bPerson.id)) throw new Error('A sees B people');
      // Plant one device and one connector token each, so the REST refusals below have rows to refuse.
      for (const u of users) {
        await d.store.upsertDevice(u.id, { apns_token: randomBytes(32).toString('hex'), env: 'development', updated_at: created });
        await d.store.insertConnectorToken(u.id, {
          id: randomUUID(), token_hash: randomBytes(32).toString('hex'), label: 'selftest', created_at: created, last_used_at: null, revoked_at: null,
        });
      }
      for (const u of users) {
        await d.store.insertMessage(u.id, { role: 'user', origin: 'chat', blocks: [{ type: 'text', text: 'selftest' }], created_at: created });
        await d.store.replaceCalendarDay(u.id, '2094-01-01', [{ start_min: 600, end_min: 660 }], created);
      }
      return `A holds ${aSeen.length} items, B holds 2; no crossing by list, get or patch`;
    });

    await run('sign in both users', async () => {
      a.token = await d.signIn(a.email, a.password);
      b.token = await d.signIn(b.email, b.password);
      return 'both signed in with the public key';
    });

    await run('REST items: each user reads only its own', async () => {
      const lines: string[] = [];
      for (const u of users) {
        const res = await d.rest('items', 'select=id,user_id', needToken(u));
        if (res.status !== 200) throw new Error(`${u.label}: HTTP ${res.status}`);
        const rows = rowsOf(res.body);
        const own = new Set((await d.store.listItems(need(u))).map((i) => i.id));
        if (rows.length === 0) throw new Error(`${u.label}: read no rows at all`);
        const foreign = rows.filter((r) => r.user_id !== u.id || !own.has(String(r.id)));
        if (foreign.length > 0) throw new Error(`${u.label}: ${foreign.length} of ${rows.length} rows are not its own`);
        lines.push(`${u.label} HTTP 200, ${rows.length} rows, all its own`);
      }
      return lines.join('; ');
    });

    await run("REST insert with another user's id refused", async () => {
      const lines: string[] = [];
      const pairs: [TempUser, TempUser][] = [[a, b], [b, a]];
      for (const [from, to] of pairs) {
        const marker = randomBytes(6).toString('hex');
        const title = `selftest cross ${marker}`;
        const res = await d.rest('items', '', needToken(from), { method: 'POST', body: { user_id: need(to), kind: 'do', title } });
        if (res.status >= 200 && res.status < 300) throw new Error(`${from.label} inserted a row as ${to.label}: HTTP ${res.status}`);
        if ((await d.store.listItems(to.id)).some((i) => i.title === title)) throw new Error(`${to.label} holds the row ${from.label} tried to insert`);
        lines.push(`${from.label} as ${to.label} HTTP ${res.status}, nothing stored`);
      }
      return lines.join('; ');
    });

    for (const table of ['connector_tokens', 'devices']) {
      await run(`REST ${table} refused`, async () => {
        const lines: string[] = [];
        let bad = false;
        for (const u of users) {
          const res = await d.rest(table, 'select=id', needToken(u));
          const rows = rowsOf(res.body).length;
          if (res.status === 200 && rows > 0) bad = true;
          lines.push(`${u.label} HTTP ${res.status}${res.status === 200 ? `, ${rows} rows` : ''}`);
        }
        if (bad) throw new Error(`rows came back: ${lines.join('; ')}`);
        return lines.join('; ');
      });
    }

    await run('REST with the publishable key alone returns nothing', async () => {
      const lines: string[] = [];
      let bad = false;
      for (const table of ['settings', 'people', 'items', 'messages', 'calendar_blocks', 'devices', 'connector_tokens']) {
        const res = await d.restAnon(table, 'select=*&limit=5');
        const rows = rowsOf(res.body).length;
        if (res.status === 200 && rows > 0) bad = true;
        lines.push(`${table} ${res.status}`);
      }
      if (bad) throw new Error(`rows came back: ${lines.join(', ')}`);
      return lines.join(', ');
    });

    await run('connector isolation', async () => {
      const now = d.now();
      const today = istDay(now);
      const info = new Map<string, { marker: string; person: string; ids: string[]; key: string }>();
      for (const u of users) {
        const marker = randomBytes(6).toString('hex');
        const uid = need(u);
        const created = now.toISOString();
        const person = await d.store.createPerson(uid, { name: `Selftest ${marker}`, created_at: created });
        const doItem = await d.store.insertItem(uid, newItem(`selftest ${marker} do`, created));
        let slot = await d.store.claimSlot(uid, doItem.id, today);
        if (slot === null) {
          // today is full of this run's own items: free one slot
          const held = (await d.store.listItems(uid, { day: today })).find((i) => i.title.startsWith('selftest item'));
          if (held) await d.store.patchItem(uid, held.id, { status: 'dropped', day: null, slot: null });
          slot = await d.store.claimSlot(uid, doItem.id, today);
        }
        if (slot === null) throw new Error(`no slot free today for ${u.label}`);
        const chase = await d.store.insertItem(uid, newItem(`selftest ${marker} chase`, created, { kind: 'chase', person_id: person.id, due_date: addDays(today, 0) }));
        const { token } = await mintConnectorToken(d.store, uid, 'selftest', now);
        keys.push(token);
        info.set(u.label, { marker, person: person.name, ids: [doItem.id, chase.id], key: token });
      }
      const call = async (key: string, id: number, name: string, args: Record<string, unknown>) => {
        const res = await d.http(`${d.origin}/api/mcp`, {
          method: 'POST',
          headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json', accept: 'application/json' },
          body: JSON.stringify({ jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: args } }),
          signal: AbortSignal.timeout(10_000),
        });
        return { status: res.status, text: await res.text() };
      };
      const calls: [string, Record<string, unknown>][] = [
        ['ace_get_day', {}],
        ['ace_list_items', { bucket: 'all_open' }],
        ['ace_list_items', { bucket: 'chase' }],
        ['ace_list_people', {}],
      ];
      const lines: string[] = [];
      for (const [me, other] of [['A', 'B'], ['B', 'A']] as const) {
        const mine = info.get(me)!;
        const theirs = info.get(other)!;
        let seen = false;
        for (const [i, [name, args]] of calls.entries()) {
          const r = await call(mine.key, i + 1, name, args);
          if (r.status !== 200) throw new Error(`${me}'s key: ${name} answered HTTP ${r.status}`);
          if (r.text.includes(mine.marker)) seen = true;
          const leaked = [theirs.marker, theirs.person, ...theirs.ids].find((v) => r.text.includes(v));
          if (leaked !== undefined) throw new Error(`${me}'s key: ${name} showed ${other}'s data`);
        }
        if (!seen) throw new Error(`${me}'s key never showed ${me}'s own marker`);
        const st = await d.http(`${d.origin}/api/state`, { method: 'GET', headers: { authorization: `Bearer ${mine.key}` }, signal: AbortSignal.timeout(10_000) });
        if (st.status !== 401) throw new Error(`${me}'s key on /api/state answered HTTP ${st.status}, expected 401`);
        lines.push(`${me}: 4 calls HTTP 200, own marker seen, none of ${other}'s; /api/state 401`);
      }
      return lines.join('; ');
    });

    // The desk section. Each check builds what it needs inside its own run, so a throw in one never skips the rest or the cleanup.
    // Everything random below goes into `keys`, so no detail line can carry it.
    await run('desk: foreign address refused', async () => {
      const id = need(a);
      const key = randomDeskKey();
      keys.push(key);
      let code: string | null = null;
      try {
        await connectDesk(d.store, id, connectCode('https://evil.example/api/v1', key), d.now(), d.desk());
      } catch (e) {
        code = e instanceof DeskError ? e.code : msgOf(e);
      }
      if (await d.store.getDesk(id)) {
        await d.store.deleteDesk(id);
        throw new Error('a desk row was stored for a foreign address');
      }
      if (code !== 'bad_address') throw new Error(`answered ${code ?? 'no error'}, expected bad_address`);
      return 'https://evil.example/api/v1 answered bad_address; no desk row stored';
    });

    await run('desk: real address with a random key answers key_off', async () => {
      // ONE outbound desk call per run: never looped, never retried (the desk locks an address out after 30 refused keys in 10 minutes).
      const id = need(a);
      const env = d.desk();
      const host = env.allowedHosts[0];
      if (host === undefined) throw new Error('no allowed desk host is set');
      const key = randomDeskKey();
      keys.push(key);
      let code: string | null = null;
      try {
        await connectDesk(d.store, id, connectCode(`https://${host}/api/v1`, key), d.now(), env);
      } catch (e) {
        code = e instanceof DeskError ? e.code : msgOf(e);
      }
      if (await d.store.getDesk(id)) {
        await d.store.deleteDesk(id);
        throw new Error('a desk row was stored for a random key');
      }
      if (code !== 'desk_key_off') throw new Error(`answered ${code ?? 'no error'}, expected desk_key_off`);
      return `${host} answered desk_key_off to a random key (one call); no desk row stored`;
    });

    await run('desk: seal and open round trip', async () => {
      const id = need(a);
      const secret = d.desk().secret();
      const plain = randomDeskKey();
      keys.push(plain);
      const sealed = sealKey(plain, id, secret);
      keys.push(sealed);
      if (!/^v1\.[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{22}$/.test(sealed)) throw new Error('the sealed text has the wrong shape');
      if (openKey(sealed, id, secret) !== plain) throw new Error('opening gave back a different key');
      return 'sealed with the real secret, shape v1.iv.ciphertext.tag, opens to the same key';
    });

    await run('desk: REST desk_connections and desk_handled return no rows', async () => {
      const id = need(a);
      const token = needToken(a);
      // Plant one row in each table for A, so "no rows" is a refusal and not just an empty table.
      const now = d.now().toISOString();
      const plain = randomDeskKey();
      keys.push(plain);
      const sealed = sealKey(plain, id, d.desk().secret());
      keys.push(sealed);
      const lines: string[] = [];
      let bad = false;
      try {
        await d.store.putDesk(id, {
          address: 'https://sthyra-desk.invalid/api/v1', key_prefix: plain.slice(0, 10), desk_name: null, status: 'ok', connected_at: now,
          last_ok_at: null, retry_at: null, refresh_tried_at: null, digest: null, digest_at: null, key_cipher: sealed,
        });
        await d.store.putHandled(id, { ref: 'selftest', outcome: 'skipped', item_id: null, created_at: now });
        await d.store.putDeskGate(id, { refused_at: [now], busy_until: null });
        for (const table of ['desk_connections', 'desk_handled', 'desk_gate']) {
          const res = await d.rest(table, 'select=user_id', token);
          const rows = rowsOf(res.body).length;
          if (res.status === 200 && rows > 0) bad = true;
          lines.push(`${table} HTTP ${res.status}${res.status === 200 ? `, ${rows} rows` : ''}`);
        }
      } finally {
        await d.store.deleteDesk(id);
        await d.store.putDeskGate(id, { refused_at: [], busy_until: null });
      }
      if (bad) throw new Error(`rows came back: ${lines.join('; ')}`);
      return lines.join('; ');
    });

    await run('desk: sealing secret is ready', async () => {
      let secretOk = false;
      try {
        secretOk = d.desk().secret().length === 32;
      } catch {
        secretOk = false;
      }
      if (!secretOk) throw new Error('secret_ok is false: DESK_KEY_SECRET is missing or not 32 bytes');
      return 'secret_ok true';
    });

    await run('assistant turn', async () => {
      const id = need(a);
      const now = d.now();
      const t = Date.now();
      const { assistantMessage } = await d.assistant.reply(id, 'Arun sends the render farm quote by Thursday.', now);
      const ms = Date.now() - t;
      const stored = (await d.store.listMessages(id, { limit: 50 })).messages.find((m) => m.id === assistantMessage.id);
      const u = (stored?.usage ?? null) as { input?: number; output?: number; cache_read?: number; cache_write?: number; model?: string; calls?: number; error?: string } | null;
      if (u === null) throw new Error(`no usage stored after ${ms} ms`);
      if (u.error) throw new Error(`the turn failed (${u.error}) after ${ms} ms`);
      return `${ms} ms, ${u.calls ?? 0} calls, tokens input ${u.input ?? 0}, output ${u.output ?? 0}, cache read ${u.cache_read ?? 0}, cache write ${u.cache_write ?? 0}, model ${u.model ?? 'unknown'}`;
    });
  } catch (e) {
    checks.push({ name: 'self-test', pass: false, ms: 0, detail: msgOf(e) });
  } finally {
    await run('cleanup', async () => {
      const problems: string[] = [];
      for (const u of users) {
        if (u.id === '') continue;
        try {
          await d.admin.purgeRows(u.id);
        } catch (e) {
          problems.push(`rows of ${u.label}: ${msgOf(e)}`);
        }
        try {
          await d.admin.deleteUser(u.id);
        } catch (e) {
          problems.push(`user ${u.label}: ${msgOf(e)}`);
        }
      }
      if (sweep.problem !== null) problems.push(sweep.problem);
      const left = await d.admin.leftoverCount();
      if (left !== 0) problems.push(`${left} selftest user(s) left`);
      if (problems.length > 0) throw new Error(problems.join('; '));
      const swept = sweep.swept > 0 ? `; ${sweep.swept} stale temporary user(s) from an earlier run deleted first` : '';
      return `both users and all their rows deleted; no selftest user left${swept}`;
    });
  }

  const secrets = [...users.flatMap((u) => [u.password, u.token]), ...keys, ...(d.secrets?.() ?? [])].filter((s) => s !== '');
  for (const c of checks) c.detail = redact(c.detail, secrets);
  return { pass: checks.every((c) => c.pass), checks };
}
