import { createClient } from '@supabase/supabase-js';
import { createLiveAssistant } from '../assistant/live';
import { deskEnv } from '../desk';
import { createDomain } from '../domain';
import { DEMO_NOW, seedDesign } from '../store/seed';
import { getStore } from '../store';
import { getSupabaseClient } from '../store/supabase';
import type { EvalDeps, MailEvalDeps } from './eval';
import { rekeyed } from './rekey';
import { sweepStaleUsers, type AdminUsers, type SelftestDeps } from './selftest';

/** The real dependencies of the self-test routes (Supabase mode only). */

// Children first: items point at people, and desk_handled points at items.
const TABLES = ['desk_handled', 'desk_connections', 'desk_gate', 'items', 'people', 'messages', 'calendar_blocks', 'devices', 'connector_tokens', 'settings'] as const;

function realAdmin(): AdminUsers {
  const db = getSupabaseClient();
  const admin: AdminUsers = {
    async createUser(email, password) {
      const { data, error } = await db.auth.admin.createUser({ email, password, email_confirm: true });
      if (error || !data?.user?.id) throw new Error(`admin createUser failed (${error?.status ?? 'no id'})`);
      return data.user.id;
    },
    async deleteUser(id) {
      const { error } = await db.auth.admin.deleteUser(id);
      if (error) throw new Error(`admin deleteUser failed (${error.status ?? 'unknown'})`);
    },
    async purgeRows(id) {
      for (const table of TABLES) {
        const { error } = await db.from(table).delete().eq('user_id', id);
        if (error) throw new Error(`delete from ${table} failed (${error.code ?? 'unknown'})`);
      }
    },
    async leftoverCount() {
      let count = 0;
      for (let page = 1; page <= 10; page++) {
        const { data, error } = await db.auth.admin.listUsers({ page, perPage: 1000 });
        if (error) throw new Error(`admin listUsers failed (${error.status ?? 'unknown'})`);
        const users = data?.users ?? [];
        count += users.filter((u) => (u.email ?? '').startsWith('selftest-')).length;
        if (users.length < 1000) break;
      }
      return count;
    },
    async sweepStale(now) {
      return sweepStaleUsers(
        {
          async listUsers(page, perPage) {
            const { data, error } = await db.auth.admin.listUsers({ page, perPage });
            if (error) throw new Error(`admin listUsers failed (${error.status ?? 'unknown'})`);
            return (data?.users ?? []).map((u) => ({ id: u.id, email: u.email ?? null, created_at: u.created_at ?? null }));
          },
          async deleteUser(id) {
            await admin.purgeRows(id);
            await admin.deleteUser(id);
          },
        },
        now,
      );
    },
  };
  return admin;
}

const publishableKey = () => process.env.SUPABASE_PUBLISHABLE_KEY ?? '';

async function restCall(table: string, query: string, bearer: string, init?: { method?: string; body?: unknown }) {
  const url = process.env.SUPABASE_URL;
  const key = publishableKey();
  if (!url) throw new Error('SUPABASE_URL is not set');
  if (!key) throw new Error('SUPABASE_PUBLISHABLE_KEY is not set');
  const res = await fetch(`${url}/rest/v1/${table}${query === '' ? '' : `?${query}`}`, {
    method: init?.method ?? 'GET',
    headers: {
      apikey: key,
      authorization: `Bearer ${bearer}`,
      accept: 'application/json',
      ...(init?.body !== undefined ? { 'content-type': 'application/json', prefer: 'return=minimal' } : {}),
    },
    body: init?.body === undefined ? undefined : JSON.stringify(init.body),
    signal: AbortSignal.timeout(10_000),
  });
  let body: unknown = null;
  try {
    body = await res.json();
  } catch {
    body = null;
  }
  return { status: res.status, body };
}

export function realSelftestDeps(origin: string): SelftestDeps {
  return {
    origin,
    http: (url, init) => fetch(url, { signal: AbortSignal.timeout(10_000), ...init }),
    admin: realAdmin(),
    store: getStore(),
    makeDomain: createDomain,
    async signIn(email, password) {
      const url = process.env.SUPABASE_URL;
      const key = publishableKey();
      if (!url) throw new Error('SUPABASE_URL is not set');
      if (!key) throw new Error('SUPABASE_PUBLISHABLE_KEY is not set');
      const client = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
      const { data, error } = await client.auth.signInWithPassword({ email, password });
      const token = data?.session?.access_token;
      if (error || !token) throw new Error(`sign-in failed (${error?.status ?? 'no session'})`);
      return token;
    },
    async rest(table, query, token, init) {
      return restCall(table, query, token, init);
    },
    async restAnon(table, query) {
      return restCall(table, query, publishableKey());
    },
    assistant: createLiveAssistant(),
    desk: () => deskEnv(),
    now: () => new Date(),
    secrets: () => [process.env.CRON_SECRET, process.env.SUPABASE_SECRET_KEY, process.env.SUPABASE_PUBLISHABLE_KEY, process.env.ANTHROPIC_API_KEY].filter((s): s is string => !!s),
  };
}

export function realEvalDeps(): EvalDeps {
  return {
    admin: realAdmin(),
    store: getStore(),
    assistant: createLiveAssistant(),
    deskAssistant: (store, desk) => createLiveAssistant({ store: () => store, desk: () => desk }),
    now: new Date(DEMO_NOW),
    seed: (store, userId) => seedDesign(rekeyed(store), userId),
  };
}

export function realMailEvalDeps(): MailEvalDeps {
  return {
    admin: realAdmin(),
    store: getStore(),
    // the fixed mailbox of the cases stands in for Gmail: no token of his is read and Gmail is never called
    mailAssistant: (store, mail) => createLiveAssistant({ store: () => store, mail }),
    now: new Date(DEMO_NOW),
    seed: (store, userId) => seedDesign(rekeyed(store), userId),
  };
}
