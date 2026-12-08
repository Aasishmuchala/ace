import { beforeEach, describe, expect, it } from 'vitest';
import designState from '../../../contract/fixtures/state.design.json';
import emptyState from '../../../contract/fixtures/state.empty.json';
import dayFull from '../../../contract/fixtures/error.day_full.json';
import { GET as health } from '../../app/api/health/route';
import { GET as getState } from '../../app/api/state/route';
import { POST as action } from '../../app/api/action/route';
import { POST as assistant } from '../../app/api/assistant/route';
import { GET as messages } from '../../app/api/messages/route';
import { PUT as calendar } from '../../app/api/calendar/route';
import { POST as reset } from '../../app/api/dev/reset/route';
import { POST as mailThread } from '../../app/api/mail/thread/route';
import { POST as mailDraft } from '../../app/api/mail/draft/route';
import { POST as mailSend } from '../../app/api/mail/send/route';
import { State } from '../../lib/contract';

process.env.ACE_STORE = 'memory';
process.env.ACE_ASSISTANT = 'stub';
process.env.ACE_DEV_TOKEN = 'dev';

const NOW = '2026-12-07T02:30:00Z';
const call = (path: string, init: { method?: string; body?: unknown; headers?: Record<string, string>; auth?: boolean; now?: string | null } = {}) => {
  const headers: Record<string, string> = { ...(init.headers ?? {}) };
  if (init.auth !== false) headers.authorization = 'Bearer dev';
  if (init.now !== null) headers['x-ace-now'] = init.now ?? NOW;
  if (init.body !== undefined) headers['content-type'] = 'application/json';
  return new Request(`http://localhost${path}`, { method: init.method ?? 'GET', headers, body: init.body === undefined ? undefined : JSON.stringify(init.body) });
};
const resetTo = async (seed: 'design' | 'empty') => {
  const r = await reset(call('/api/dev/reset', { method: 'POST', body: { seed } }));
  expect(r.status).toBe(200);
};
const sansNow = (s: any) => ({ ...s, now: undefined });

describe('http routes', () => {
  beforeEach(() => resetTo('design'));

  it('health needs no auth', async () => {
    const r = await health();
    expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({ ok: true, store: 'memory', assistant: 'stub', mail: 'ready' });
  });

  it('the mail routes need his session, then the lent token (4.21)', async () => {
    const routes = [
      [mailThread, { thread_id: '19b0c1d2e3f40001' }],
      [mailDraft, { thread_id: '19b0c1d2e3f40001', basis: '19b0c1d2e3f40001', body: 'x', all: false }],
      [mailSend, { draft_id: 'r-1', ticket: `v1.1.${'A'.repeat(43)}` }],
    ] as const;
    for (const [fn, body] of routes) {
      expect((await fn(call('/api/mail/x', { method: 'POST', auth: false, body }))).status).toBe(401);
      expect((await fn(call('/api/mail/x', { method: 'POST', auth: false, body, headers: { authorization: 'Bearer nope' } }))).status).toBe(401);
      const r = await fn(call('/api/mail/x', { method: 'POST', body }));
      expect(r.status).toBe(409);
      expect((await r.json()).error.code).toBe('mail_not_connected');
    }
  });

  it('state equals the design fixture except now', async () => {
    const r = await getState(call('/api/state'));
    expect(r.status).toBe(200);
    const body = await r.json();
    expect(State.safeParse(body).success).toBe(true);
    expect(sansNow(body)).toEqual(sansNow(designState));
    expect(body.now).toBe('2026-12-07T02:30:00.000Z');
  });

  it('state of the empty seed equals the empty fixture', async () => {
    await resetTo('empty');
    const body = await (await getState(call('/api/state'))).json();
    expect(sansNow(body)).toEqual(sansNow(emptyState));
  });

  it('state without x-ace-now still answers 200', async () => {
    const r = await getState(call('/api/state', { now: null }));
    expect(r.status).toBe(200);
  });

  it('a bad x-ace-now is bad_request', async () => {
    const r = await getState(call('/api/state', { now: 'yesterday' }));
    expect(r.status).toBe(400);
    expect((await r.json()).error.code).toBe('bad_request');
  });

  it('401 without a bearer or with a wrong one', async () => {
    const a = await getState(call('/api/state', { auth: false }));
    expect(a.status).toBe(401);
    expect((await a.json()).error.code).toBe('unauthorized');
    const b = await getState(call('/api/state', { auth: false, headers: { authorization: 'Bearer nope' } }));
    expect(b.status).toBe(401);
    const c = await action(call('/api/action', { method: 'POST', auth: false, body: { op: 'complete', args: {} } }));
    expect(c.status).toBe(401);
  });

  it('action completes an item and returns the new state', async () => {
    const r = await action(call('/api/action', { method: 'POST', body: { op: 'complete', args: { item_id: 'item-final-cut' } } }));
    expect(r.status).toBe(200);
    const body = await r.json();
    expect(body.ok).toBe(true);
    expect(body.result.item.status).toBe('done');
    expect(body.state.today_screen.progress_label).toBe('1 of 3 done');
  });

  it('action errors use the body of 4.3', async () => {
    const full = await action(call('/api/action', { method: 'POST', body: { op: 'schedule', args: { item_id: 'item-reel-feedback', day: 'today' } } }));
    expect(full.status).toBe(409);
    const b = await full.json();
    expect(b.error.code).toBe('day_full');
    expect(b.error.details.day_items).toEqual(dayFull.error.details.day_items);
    const nf = await action(call('/api/action', { method: 'POST', body: { op: 'complete', args: { item_id: 'nope' } } }));
    expect(nf.status).toBe(404);
    const missing = await action(call('/api/action', { method: 'POST', body: { op: 'complete', args: {} } }));
    expect(missing.status).toBe(400);
    expect((await missing.json()).error.code).toBe('missing_field');
    const unknown = await action(call('/api/action', { method: 'POST', body: { op: 'explode', args: {} } }));
    expect(unknown.status).toBe(400);
    const bad = await action(call('/api/action', { method: 'POST', headers: {}, body: 'x' as any }));
    expect(bad.status).toBe(400);
  });

  it('assistant stub files a task, or answers a question', async () => {
    const r = await assistant(call('/api/assistant', { method: 'POST', body: { text: 'Call the bank' } }));
    expect(r.status).toBe(200);
    const b = await r.json();
    expect(b.user_message.blocks).toEqual([{ type: 'text', text: 'Call the bank' }]);
    expect(b.assistant_message.blocks).toEqual([{ type: 'text', text: 'Filed.' }]);
    expect(b.state.later_count).toBe(4);

    const q = await assistant(call('/api/assistant', { method: 'POST', body: { text: 'What is next?' } }));
    const qb = await q.json();
    expect(qb.assistant_message.blocks).toEqual([{ type: 'text', text: 'Stub mode. No answer yet.' }]);
    expect(qb.state.later_count).toBe(4);

    const empty = await assistant(call('/api/assistant', { method: 'POST', body: { text: '   ' } }));
    expect(empty.status).toBe(400);
  });

  it('messages page oldest first', async () => {
    const r = await messages(call('/api/messages?limit=4'));
    const b = await r.json();
    expect(b.messages.map((m: any) => m.id)).toEqual(['msg-thread-03', 'msg-thread-04', 'msg-thread-05', 'msg-thread-06']);
    expect(b.has_more).toBe(true);
    const older = await (await messages(call(`/api/messages?limit=4&before=${encodeURIComponent(b.messages[0].created_at)}`))).json();
    expect(older.messages.map((m: any) => m.id)).toEqual(['msg-thread-01', 'msg-thread-02']);
    expect(older.has_more).toBe(false);
    expect((await messages(call('/api/messages?limit=0'))).status).toBe(400);
  });

  it('calendar replaces a day and returns the state', async () => {
    await resetTo('empty');
    const r = await calendar(call('/api/calendar', { method: 'PUT', body: { days: [{ day: '2026-12-07', blocks: [{ start_min: 600, end_min: 660 }] }] } }));
    expect(r.status).toBe(200);
    const b = await r.json();
    expect(b.ok).toBe(true);
    expect(b.state.brief.day.calendar_known).toBe(true);
    expect(b.state.brief.day.free_minutes).toBe(660);
  });

  it('dev reset is 404 outside memory mode and needs auth in it', async () => {
    expect((await reset(call('/api/dev/reset', { method: 'POST', auth: false, body: { seed: 'empty' } }))).status).toBe(401);
    expect((await reset(call('/api/dev/reset', { method: 'POST', body: { seed: 'nope' } }))).status).toBe(400);
    process.env.ACE_STORE = 'supabase';
    try {
      expect((await reset(call('/api/dev/reset', { method: 'POST', body: { seed: 'empty' } }))).status).toBe(404);
      // x-ace-now is ignored and the unfinished session check answers 401, never 500
      const s = await getState(call('/api/state'));
      expect(s.status).toBe(401);
    } finally {
      process.env.ACE_STORE = 'memory';
    }
  });
});
