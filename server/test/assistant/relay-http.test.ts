import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { POST as reset } from '../../app/api/dev/reset/route';
import { POST as start } from '../../app/api/assistant/turn/route';
import { POST as next } from '../../app/api/assistant/turn/continue/route';
import { RelayStep } from '../../lib/contract';
import { getStore } from '../../lib/store';
import { DEMO_NOW, DEMO_USER_ID } from '../../lib/store/seed';

process.env.ACE_STORE = 'memory';
process.env.ACE_ASSISTANT = 'stub';
process.env.ACE_DEV_TOKEN = 'dev';

const NOW = DEMO_NOW;
const post = (path: string, body: unknown, auth: string | null = 'Bearer dev') =>
  new Request(`http://localhost${path}`, {
    method: 'POST',
    headers: { ...(auth ? { authorization: auth } : {}), 'content-type': 'application/json', 'x-ace-now': NOW },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });

const reply = (lines: string[]) => JSON.stringify({ headline: null, lines, rows: [], buttons: [], cite_item_ids: [] });
const completed = (output: unknown[]) =>
  JSON.stringify({ type: 'response.completed', response: { id: 'resp_1', object: 'response', status: 'completed', model: 'gpt-6.2-sol', output, usage: { input_tokens: 10, output_tokens: 2 } } });
const reasoning = { id: 'rs_1', type: 'reasoning', summary: [], encrypted_content: 'enc-1' };
const call = { id: 'fc_1', type: 'function_call', status: 'completed', call_id: 'call_1', namespace: 'ace', name: 'add_item', arguments: '{"kind":"do","title":"Call the bank","short_title":null,"person_name":null,"due_date":null,"est_minutes":null,"window_label":null,"day":null}' };
const final = { id: 'msg_1', type: 'message', role: 'assistant', status: 'completed', content: [{ type: 'output_text', text: reply(['Filed.']) }] };

const count = async () => (await getStore().listMessages(DEMO_USER_ID, { limit: 100 })).messages.length;

beforeEach(async () => {
  expect((await reset(post('/api/dev/reset', { seed: 'design' }))).status).toBe(200);
});

describe('POST /api/assistant/turn and /continue', () => {
  it('plays a full turn through the routes: two requests, then the stored reply with state', async () => {
    const laterBefore = (await getStore().listItems(DEMO_USER_ID, { status: 'open' })).filter((i) => i.kind === 'do' && i.day === null).length;
    const r1 = await start(post('/api/assistant/turn', { text: 'Call the bank' }));
    expect(r1.status).toBe(200);
    expect(r1.headers.get('cache-control')).toBe('no-store');
    const s1 = await r1.json();
    expect(RelayStep.safeParse(s1).success).toBe(true);
    expect(s1.done).toBe(false);
    expect(Object.keys(s1).sort()).toEqual(['done', 'request_body', 'turn']);

    const r2 = await next(post('/api/assistant/turn/continue', { turn: s1.turn, request_body: s1.request_body, result: { status: 'event', event: completed([reasoning, call]) } }));
    expect(r2.status).toBe(200);
    const s2 = await r2.json();
    expect(s2.done).toBe(false);
    expect(await count()).toBe(6); // nothing stored before the end

    const r3 = await next(post('/api/assistant/turn/continue', { turn: s2.turn, request_body: s2.request_body, result: { status: 'event', event: completed([final]) } }));
    expect(r3.status).toBe(200);
    const s3 = await r3.json();
    expect(RelayStep.safeParse(s3).success).toBe(true);
    expect(s3.done).toBe(true);
    expect(s3.relay_error).toBeNull();
    expect(s3.assistant_message.blocks).toEqual([{ type: 'text', text: 'Filed.' }]);
    expect(s3.user_message.created_at).toBe(NOW); // the turn's clock (x-ace-now in memory mode)
    expect(s3.state.later_count).toBe(laterBefore + 1); // the state is read after the tool filed it
    expect((await getStore().listItems(DEMO_USER_ID)).some((i) => i.title === 'Call the bank' && i.source === 'assistant')).toBe(true);
    expect(await count()).toBe(8);
  });

  it('needs the app session: no header or a wrong token is 401', async () => {
    expect((await start(post('/api/assistant/turn', { text: 'Hi' }, null))).status).toBe(401);
    expect((await start(post('/api/assistant/turn', { text: 'Hi' }, `Bearer ace_${'a'.repeat(43)}`))).status).toBe(401);
    expect((await next(post('/api/assistant/turn/continue', { turn: 'v1.a.b', request_body: '{}', result: { status: 'transport', http_status: null, code: 'stream_cut' } }, null))).status).toBe(401);
  });

  it('checks the bodies with the contract schemas', async () => {
    for (const b of [{}, { text: '' }, { text: 'x'.repeat(4001) }, { text: 'Hi', model: 'GPT 6' }, { text: 'Hi', shortcuts: Array(13).fill('a') }]) {
      const r = await start(post('/api/assistant/turn', b));
      expect(r.status, JSON.stringify(b).slice(0, 40)).toBe(400);
      expect((await r.json()).error.code).toBe('bad_request');
    }
    expect((await start(post('/api/assistant/turn', 'not json'))).status).toBe(400);
    for (const b of [{ turn: 'x', request_body: '{}' }, { turn: 'x', request_body: '{}', result: { status: 'other' } }, { turn: 'x'.repeat(20001), request_body: '{}', result: { status: 'transport', http_status: null, code: null } }]) {
      expect((await next(post('/api/assistant/turn/continue', b))).status).toBe(400);
    }
  });

  it('an invalid turn is 400 "That turn is not valid." and stores nothing', async () => {
    const s1 = await (await start(post('/api/assistant/turn', { text: 'Hi' }))).json();
    const r = await next(post('/api/assistant/turn/continue', { turn: s1.turn, request_body: `${s1.request_body} `, result: { status: 'event', event: completed([final]) } }));
    expect(r.status).toBe(400);
    expect((await r.json()).error).toEqual({ code: 'bad_request', message: 'That turn is not valid.', details: {} });
    expect(await count()).toBe(6);
  });

  it('a failure the phone reports ends the turn with HTTP 200 and the sentence', async () => {
    const s1 = await (await start(post('/api/assistant/turn', { text: 'Hi' }))).json();
    const r = await next(post('/api/assistant/turn/continue', { turn: s1.turn, request_body: s1.request_body, result: { status: 'transport', http_status: 429, code: 'subscription_sharing_usage_limit_exceeded' } }));
    expect(r.status).toBe(200);
    const s = await r.json();
    expect(s.relay_error).toBe('usage_limit');
    expect(s.assistant_message.blocks).toEqual([{ type: 'text', text: 'Usage limit reached.' }]);
  });
});

/* ---- What the code may not do (done-when of T43, as tests) ---- */

const ROOT = join(__dirname, '../..');
function files(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? files(p) : /\.(ts|tsx)$/.test(f) ? [p] : [];
  });
}

describe('the relay makes no outbound call and holds no token', () => {
  const relayFiles = ['lib/assistant/openai.ts', 'lib/assistant/relay.ts', 'app/api/assistant/turn/route.ts', 'app/api/assistant/turn/continue/route.ts'].map((f) => join(ROOT, f));

  it('no fetch, no SDK client, and no logging in the two modules and the routes', () => {
    for (const f of relayFiles) {
      const src = readFileSync(f, 'utf8');
      expect(src, f).not.toMatch(/fetch\(|new Anthropic|console\.|https?:\/\//);
    }
  });

  it('no OpenAI host name anywhere in server/lib or server/app', () => {
    for (const f of [...files(join(ROOT, 'lib')), ...files(join(ROOT, 'app'))]) {
      expect(readFileSync(f, 'utf8'), f).not.toMatch(/api\.openai\.com|auth\.openai\.com|chatgpt\.com/);
    }
  });

  it('no OAuth token field names in the assistant code or routes', () => {
    for (const f of [...files(join(ROOT, 'lib/assistant')), ...files(join(ROOT, 'app/api/assistant'))]) {
      expect(readFileSync(f, 'utf8'), f).not.toMatch(/refresh_token|id_token|access_token/);
    }
  });
});
