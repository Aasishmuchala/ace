import { beforeEach, describe, expect, it } from 'vitest';
import { POST as action } from '../../app/api/action/route';
import { PUT as calendar } from '../../app/api/calendar/route';
import { POST as reset } from '../../app/api/dev/reset/route';
import { POST as mcpPost } from '../../app/api/mcp/route';
import { mintConnectorToken } from '../../lib/auth/connector';
import { runTool } from '../../lib/assistant/live';
import { Day, Id, isRealDay, PersonName } from '../../lib/contract';
import { createDomain } from '../../lib/domain';
import { getStore } from '../../lib/store';
import { DEMO_USER_ID } from '../../lib/store/seed';

process.env.ACE_STORE = 'memory';
process.env.ACE_ASSISTANT = 'stub';
process.env.ACE_DEV_TOKEN = 'dev';

const NOW = '2026-12-07T02:30:00.000Z';
const req = (path: string, init: { method?: string; body?: unknown; auth?: string } = {}) =>
  new Request(`http://localhost${path}`, {
    method: init.method ?? 'GET',
    headers: {
      authorization: init.auth ?? 'Bearer dev',
      'x-ace-now': NOW,
      accept: 'application/json, text/event-stream',
      ...(init.body !== undefined ? { 'content-type': 'application/json' } : {}),
    },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
const ask = async (r: Response) => ({ status: r.status, body: await r.json() });
const op = async (name: string, args: unknown) => ask(await action(req('/api/action', { method: 'POST', body: { op: name, args } })));
const put = async (days: unknown) => ask(await calendar(req('/api/calendar', { method: 'PUT', body: { days } })));

const name = (n: number) => 'N'.repeat(n);
const id = (n: number) => 'i'.repeat(n);
const blocks = (n: number) => Array.from({ length: n }, (_, i) => ({ start_min: i, end_min: i + 1 }));
const days = (n: number) => Array.from({ length: n }, (_, i) => ({ day: `2026-12-${String(8 + i).padStart(2, '0')}`, blocks: [] }));

beforeEach(async () => {
  expect((await reset(req('/api/dev/reset', { method: 'POST', body: { seed: 'design' } }))).status).toBe(200);
});

describe('the limits in the contract shapes', () => {
  it('a name is at most 80 characters after trimming', () => {
    expect(PersonName.safeParse(name(80)).success).toBe(true);
    expect(PersonName.safeParse(`  ${name(80)}  `).success).toBe(true);
    expect(PersonName.safeParse(name(81)).success).toBe(false);
  });
  it('an id is at most 64 characters', () => {
    expect(Id.safeParse(id(64)).success).toBe(true);
    expect(Id.safeParse(id(65)).success).toBe(false);
  });
  it('a day must exist', () => {
    for (const d of ['2026-02-31', '2026-13-01', '2025-02-29', '2026-00-10', '2026-04-31', '2026-12-00', '2026-12-32']) {
      expect(isRealDay(d), d).toBe(false);
      expect(Day.safeParse(d).success, d).toBe(false);
    }
    for (const d of ['2028-02-29', '2000-02-29', '2026-12-31', '2026-02-28', '2026-04-30']) {
      expect(isRealDay(d), d).toBe(true);
      expect(Day.safeParse(d).success, d).toBe(true);
    }
    expect(isRealDay('2100-02-29')).toBe(false);
    expect(Day.safeParse('7 Dec').success).toBe(false);
  });
});

describe("the app's routes", () => {
  it('person name: 80 passes, 81 is bad_request with a plain sentence', async () => {
    expect((await op('add_item', { kind: 'decide', title: 'Ask', person_name: name(80) })).status).toBe(200);
    expect((await op('add_item', { kind: 'decide', title: 'Ask', person_name: ` ${name(79)}X ` })).status).toBe(200);
    const r = await op('add_item', { kind: 'decide', title: 'Ask', person_name: name(81) });
    expect(r.status).toBe(400);
    expect(r.body.error.code).toBe('bad_request');
    expect(r.body.error.message).toBe('A name is at most 80 characters.');
    expect((await op('set_person_phone', { person_name: name(81), phone: '9845000000' })).body.error.message).toBe('A name is at most 80 characters.');
  });

  it('id: 64 passes the check (and is simply not found), 65 is bad_request', async () => {
    expect((await op('complete', { item_id: id(64) })).body.error.code).toBe('not_found');
    const r = await op('complete', { item_id: id(65) });
    expect(r.status).toBe(400);
    expect(r.body.error).toMatchObject({ code: 'bad_request', message: 'An id is at most 64 characters.' });
    expect((await op('day_changed', { keep_item_id: id(65) })).body.error.message).toBe('An id is at most 64 characters.');
  });

  it('a date that does not exist is bad_request; 29 Feb of a leap year is accepted', async () => {
    for (const d of ['2026-02-31', '2026-13-01', '2025-02-29']) {
      const r = await op('add_item', { kind: 'chase', title: 'Quote', person_name: 'Ravi', due_date: d });
      expect(r.status, d).toBe(400);
      expect(r.body.error).toMatchObject({ code: 'bad_request', message: 'That date does not exist.' });
      const c = await put([{ day: d, blocks: [] }]);
      expect(c.status, d).toBe(400);
      expect(c.body.error).toMatchObject({ code: 'bad_request', message: 'That date does not exist.' });
    }
    expect((await op('add_item', { kind: 'chase', title: 'Quote', person_name: 'Ravi', due_date: '2028-02-29' })).status).toBe(200);
    expect((await put([{ day: '2028-02-29', blocks: [{ start_min: 600, end_min: 660 }] }])).status).toBe(200);
    expect(await getStore().getCalendarDay(DEMO_USER_ID, '2028-02-29')).toEqual([{ start_min: 600, end_min: 660 }]);
  });

  it('PUT /api/calendar: 14 days and 100 blocks pass; 15 days or 101 blocks are bad_request', async () => {
    expect((await put(days(14))).status).toBe(200);
    const d = await put(days(15));
    expect(d.status).toBe(400);
    expect(d.body.error).toMatchObject({ code: 'bad_request', message: 'At most 14 days at a time.' });
    expect((await put([{ day: '2026-12-08', blocks: blocks(100) }])).status).toBe(200);
    const b = await put([{ day: '2026-12-08', blocks: blocks(101) }]);
    expect(b.status).toBe(400);
    expect(b.body.error).toMatchObject({ code: 'bad_request', message: 'At most 100 blocks in a day.' });
    // a refused request changes nothing
    expect(await getStore().getCalendarDay(DEMO_USER_ID, '2026-12-08')).toHaveLength(100);
  });
});

describe("the connector's tools", () => {
  let token = '';
  beforeEach(async () => {
    token = (await mintConnectorToken(getStore(), DEMO_USER_ID, 'test', new Date(NOW))).token;
  });
  let n = 1;
  const tool = async (toolName: string, args: Record<string, unknown>) => {
    const r = await mcpPost(req('/api/mcp', {
      method: 'POST',
      auth: `Bearer ${token}`,
      body: { jsonrpc: '2.0', id: n++, method: 'tools/call', params: { name: toolName, arguments: args } },
    }));
    expect(r.status).toBe(200);
    const text = await r.text();
    const data = text.includes('data:') ? text.split('\n').filter((l) => l.startsWith('data:')).map((l) => l.slice(5)).pop()! : text;
    return JSON.parse(data);
  };
  const refused = (rpc: any) => rpc.error !== undefined || rpc.result?.isError === true;

  it('refuse a long name, a long id and a date that does not exist; accept the edges', async () => {
    const before = (await getStore().listItems(DEMO_USER_ID)).length;
    expect(refused(await tool('ace_add_item', { kind: 'decide', title: 'Ask', person_name: name(81) }))).toBe(true);
    expect(refused(await tool('ace_add_item', { kind: 'chase', title: 'Quote', person_name: 'Ravi', due_date: '2026-02-31' }))).toBe(true);
    expect(refused(await tool('ace_schedule_item', { item_id: id(65), day: 'today' }))).toBe(true);
    expect(refused(await tool('ace_hand_off', { item_id: id(10), person_name: name(81), due_date: '2026-12-09' }))).toBe(true);
    expect((await getStore().listItems(DEMO_USER_ID)).length).toBe(before);
    expect(refused(await tool('ace_add_item', { kind: 'decide', title: 'Ask', person_name: name(80) }))).toBe(false);
    expect(refused(await tool('ace_add_item', { kind: 'chase', title: 'Quote', person_name: 'Ravi', due_date: '2028-02-29' }))).toBe(false);
  });
});

describe("the assistant's tools", () => {
  const env = () => {
    const store = getStore();
    return { store, domain: createDomain(store), userId: DEMO_USER_ID, now: new Date(NOW) };
  };
  const BAD_INPUT = { ok: false, error: 'bad_request', message: 'The arguments do not match the tool.' };

  it('refuse in the handler with the bad-input answer; accept the edges', async () => {
    const before = (await getStore().listItems(DEMO_USER_ID)).length;
    const add = { kind: 'decide', title: 'Ask', short_title: 'Ask', person_name: name(81), due_date: '2026-12-09', est_minutes: 30, window_label: 'today', day: 'later' };
    expect(await runTool(env(), 'add_item', add)).toMatchObject(BAD_INPUT);
    expect(await runTool(env(), 'add_item', { ...add, person_name: 'Ravi', due_date: '2026-02-31' })).toMatchObject(BAD_INPUT);
    expect(await runTool(env(), 'schedule_item', { item_id: id(65), day: 'today' })).toMatchObject(BAD_INPUT);
    expect(await runTool(env(), 'close_item', { item_id: id(65), outcome: 'done' })).toMatchObject(BAD_INPUT);
    expect(await runTool(env(), 'hand_off', { item_id: id(10), person_name: 'Ravi', due_date: '2025-02-29' })).toMatchObject(BAD_INPUT);
    expect(await runTool(env(), 'set_person_phone', { person_name: name(81), phone: '9845000000' })).toMatchObject(BAD_INPUT);
    expect((await getStore().listItems(DEMO_USER_ID)).length).toBe(before);
    const ok = await runTool(env(), 'add_item', { ...add, person_name: name(80), due_date: '2028-02-29' });
    expect(ok.ok).toBe(true);
    expect((await runTool(env(), 'schedule_item', { item_id: id(64), day: 'today' })).ok).toBe(false);
    expect(await runTool(env(), 'schedule_item', { item_id: id(64), day: 'today' })).toMatchObject({ error: 'not_found' });
  });
});
