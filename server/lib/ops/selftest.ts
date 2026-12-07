import { randomBytes, randomUUID } from 'node:crypto';
import type { Assistant } from '../assistant';
import type { Domain } from '../domain';
import { mintConnectorToken } from '../auth/connector';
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
  'assistant turn',
  'cleanup',
] as const;

interface TempUser {
  label: string;
  email: string;
  password: string;
  id: string;
  token: string;
}

const tempUser = (label: string): TempUser => ({
  label,
  email: `selftest-${randomUUID()}@ace.invalid`,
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
      const left = await d.admin.leftoverCount();
      if (left !== 0) problems.push(`${left} selftest user(s) left`);
      if (problems.length > 0) throw new Error(problems.join('; '));
      return 'both users and all their rows deleted; no selftest user left';
    });
  }

  const secrets = [...users.flatMap((u) => [u.password, u.token]), ...keys, ...(d.secrets?.() ?? [])].filter((s) => s !== '');
  for (const c of checks) c.detail = redact(c.detail, secrets);
  return { pass: checks.every((c) => c.pass), checks };
}
