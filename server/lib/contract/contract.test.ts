import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  Action,
  AssistantRequest,
  DeviceAction,
  ERROR_CODES,
  ERROR_STATUS,
  ErrorBody,
  HealthResponse,
  MAIL_MESSAGES,
  MailDraftRequest,
  MailDraftResponse,
  MailInboxToolArgs,
  MailReadToolArgs,
  MailReplyAction,
  MailReplyToolArgs,
  MailSendRequest,
  MailTicket,
  MailSendResponse,
  MailThreadRequest,
  MailThreadResponse,
  Message,
  OpCall,
  RelayContinueRequest,
  RelayStartRequest,
  RelayStep,
  SharedText,
  State,
} from './index';

const dir = join(__dirname, '..', '..', '..', 'contract', 'fixtures');
const load = (name: string): unknown => JSON.parse(readFileSync(join(dir, name), 'utf8'));

describe('contract fixtures', () => {
  it('state.design.json parses as State', () => {
    const s = State.parse(load('state.design.json'));
    expect(s.brief.count).toBe(3);
    expect(s.brief.desk).toBeUndefined();
  });
  it('state.empty.json parses as State', () => {
    expect(State.parse(load('state.empty.json')).people_screen.people).toEqual([]);
  });
  it('messages.design.json parses as Message[]', () => {
    const m = Message.array().parse(load('messages.design.json'));
    expect(m).toHaveLength(6);
  });
  it('error.day_full.json parses as ErrorBody', () => {
    expect(ErrorBody.parse(load('error.day_full.json')).error.code).toBe('day_full');
  });
  it('fixtures survive a parse without losing keys', () => {
    for (const [f, schema] of [
      ['state.design.json', State],
      ['state.empty.json', State],
      ['error.day_full.json', ErrorBody],
    ] as const) {
      const raw = load(f);
      expect(schema.parse(raw)).toEqual(raw);
    }
    const raw = load('messages.design.json');
    expect(Message.array().parse(raw)).toEqual(raw);
  });
});

describe('op schemas', () => {
  it('accepts valid calls and rejects bad ones', () => {
    expect(OpCall.safeParse({ op: 'schedule', args: { item_id: 'a', day: 'today' } }).success).toBe(true);
    expect(OpCall.safeParse({ op: 'dismiss_suggestion' }).success).toBe(true);
    expect(OpCall.safeParse({ op: 'schedule', args: { item_id: 'a', day: 'monday' } }).success).toBe(false);
    expect(OpCall.safeParse({ op: 'nope', args: {} }).success).toBe(false);
    expect(OpCall.safeParse({ op: 'add_item', args: { kind: 'do', title: '' } }).success).toBe(false);
  });
});

describe('device actions (4.15)', () => {
  const messages = () => Message.array().parse(load('messages.device.json'));

  it('messages.device.json parses as Message[]: eight pairs with the fixed ids, unchanged by the parse', () => {
    const raw = load('messages.device.json');
    const m = Message.array().parse(raw);
    expect(m).toEqual(raw);
    expect(m.map((x) => x.id)).toEqual([1, 2, 3, 4, 5, 6, 7, 8].flatMap((n) => [`dev-u${n}`, `dev-a${n}`]));
    expect(m.map((x) => x.role)).toEqual(Array(8).fill(['user', 'assistant']).flat());
  });

  it('each reply is one text block, the card rows, then one primary button', () => {
    const replies = messages().filter((x) => x.role === 'assistant');
    const buttons = replies.map((r) => {
      expect(r.blocks.map((b) => b.type)).toEqual(['text', 'rows', 'buttons']);
      const b = r.blocks[2];
      if (b?.type !== 'buttons') throw new Error('no buttons');
      expect(b.buttons).toHaveLength(1);
      return b.buttons[0]!;
    });
    expect(buttons.map((b) => b.id)).toEqual([
      'device:reminder:0',
      'device:calendar_block:0',
      'device:mail:0',
      'device:message:0',
      'device:whatsapp:0',
      'device:call:0',
      'device:map:0',
      'device:shortcut:0',
    ]);
    expect(buttons.map((b) => b.label)).toEqual([
      'Add reminder',
      'Add to calendar',
      'Open Mail',
      'Open Messages',
      'WhatsApp',
      'Call Ravi',
      'Open Maps',
      'Run shortcut',
    ]);
    expect(buttons.every((b) => b.style === 'primary')).toBe(true);
    expect(buttons.map((b) => b.icon)).toEqual([null, null, null, null, 'send', null, null, null]);
    expect(buttons[4]!.action).toMatchObject({ type: 'open_url', then: null });
    const first = replies[0]!.blocks[1];
    if (first?.type !== 'rows') throw new Error('no rows');
    expect(first.rows.map((r) => r.value)).toEqual(['Call the bank', 'Wed 9 Dec · 16:00']);
  });

  it('state.device.json is the design state', () => {
    expect(load('state.device.json')).toEqual(load('state.design.json'));
  });

  it('accepts every kind and refuses an unknown one', () => {
    const ok = [
      { kind: 'reminder', title: 'Call the bank', notes: null, date: null, time: null },
      { kind: 'calendar_block', title: 'Deck review', date: '2026-12-08', time: '10:30', minutes: 45 },
      { kind: 'mail', subject: 'Quote', body: '' },
      { kind: 'message', phone: null, body: 'Hi' },
      { kind: 'call', phone: '919812345678' },
      { kind: 'map', query: 'Whitefield' },
      { kind: 'shortcut', name: 'Focus', input: null },
    ];
    for (const a of ok) expect(DeviceAction.safeParse(a).success, JSON.stringify(a)).toBe(true);
    expect(DeviceAction.safeParse({ kind: 'pay', amount: 1 }).success).toBe(false);
    expect(DeviceAction.safeParse({ kind: 'whatsapp', body: 'Hi' }).success).toBe(false);
  });

  it('a reminder time needs a date; dates must exist; times are 24-hour', () => {
    const r = { kind: 'reminder', title: 'X', notes: null };
    expect(DeviceAction.safeParse({ ...r, date: null, time: '16:00' }).success).toBe(false);
    expect(DeviceAction.safeParse({ ...r, date: '2026-12-09', time: null }).success).toBe(true);
    expect(DeviceAction.safeParse({ ...r, date: '2026-02-30', time: null }).success).toBe(false);
    expect(DeviceAction.safeParse({ ...r, date: '2026-12-09', time: '24:00' }).success).toBe(false);
    expect(DeviceAction.safeParse({ ...r, date: '2026-12-09', time: '9:00' }).success).toBe(false);
  });

  it('limits: minutes 5 to 480, titles 1 to 120, text at most 1000, phone digits only', () => {
    const c = { kind: 'calendar_block', title: 'X', date: '2026-12-08', time: '10:30' };
    expect(DeviceAction.safeParse({ ...c, minutes: 4 }).success).toBe(false);
    expect(DeviceAction.safeParse({ ...c, minutes: 481 }).success).toBe(false);
    expect(DeviceAction.safeParse({ ...c, minutes: 480 }).success).toBe(true);
    expect(DeviceAction.safeParse({ kind: 'map', query: '' }).success).toBe(false);
    expect(DeviceAction.safeParse({ kind: 'map', query: 'x'.repeat(121) }).success).toBe(false);
    expect(DeviceAction.safeParse({ kind: 'mail', subject: 'S', body: 'x'.repeat(1001) }).success).toBe(false);
    expect(DeviceAction.safeParse({ kind: 'call', phone: '+919812345678' }).success).toBe(false);
    expect(DeviceAction.safeParse({ kind: 'call', phone: '1234567' }).success).toBe(false);
    expect(DeviceAction.safeParse({ kind: 'message', phone: null, body: '' }).success).toBe(false);
    expect(DeviceAction.safeParse({ kind: 'shortcut', name: 'x'.repeat(41), input: null }).success).toBe(false);
  });

  it('Action carries device with a then op or null', () => {
    const device = { kind: 'call', phone: '919812345678' };
    expect(Action.safeParse({ type: 'device', device, then: null }).success).toBe(true);
    expect(
      Action.safeParse({ type: 'device', device, then: { op: 'log_chase', args: { item_id: 'i' } } }).success,
    ).toBe(true);
    expect(Action.safeParse({ type: 'device', device }).success).toBe(false);
    expect(Action.safeParse({ type: 'device', device: { kind: 'call' }, then: null }).success).toBe(false);
  });
});

describe('requests and health (4.13, 4.14)', () => {
  it('assistant and relay requests take at most 12 shortcut names of 1 to 40 characters', () => {
    expect(AssistantRequest.safeParse({ text: 'hi' }).success).toBe(true);
    expect(AssistantRequest.safeParse({ text: 'hi', shortcuts: ['Focus'] }).success).toBe(true);
    expect(AssistantRequest.safeParse({ text: 'hi', shortcuts: Array(13).fill('a') }).success).toBe(false);
    expect(AssistantRequest.safeParse({ text: 'hi', shortcuts: [''] }).success).toBe(false);
    expect(RelayStartRequest.safeParse({ text: 'hi', shortcuts: ['x'.repeat(41)] }).success).toBe(false);
    expect(RelayStartRequest.safeParse({ text: '' }).success).toBe(false);
    expect(RelayStartRequest.safeParse({ text: 'x'.repeat(4001) }).success).toBe(false);
  });

  it('the relay model name follows its pattern', () => {
    expect(RelayStartRequest.safeParse({ text: 'hi', model: 'gpt-6.2-sol' }).success).toBe(true);
    expect(RelayStartRequest.safeParse({ text: 'hi', model: 'GPT-6' }).success).toBe(false);
    expect(RelayStartRequest.safeParse({ text: 'hi', model: '-x' }).success).toBe(false);
    expect(RelayStartRequest.safeParse({ text: 'hi', model: 'a'.repeat(65) }).success).toBe(false);
  });

  it('continue takes an event or a transport result, within the size limits', () => {
    const base = { turn: 't', request_body: '{}' };
    expect(RelayContinueRequest.safeParse({ ...base, result: { status: 'event', event: '{}' } }).success).toBe(true);
    expect(
      RelayContinueRequest.safeParse({ ...base, result: { status: 'transport', http_status: null, code: 'stream_cut' } })
        .success,
    ).toBe(true);
    expect(
      RelayContinueRequest.safeParse({ ...base, result: { status: 'transport', http_status: 401, code: null } }).success,
    ).toBe(true);
    expect(RelayContinueRequest.safeParse({ ...base, result: { status: 'event' } }).success).toBe(false);
    expect(RelayContinueRequest.safeParse({ ...base, result: { status: 'other' } }).success).toBe(false);
    expect(
      RelayContinueRequest.safeParse({ ...base, turn: 'x'.repeat(20001), result: { status: 'event', event: '' } }).success,
    ).toBe(false);
    expect(
      RelayContinueRequest.safeParse({
        ...base,
        request_body: 'x'.repeat(400001),
        result: { status: 'event', event: '' },
      }).success,
    ).toBe(false);
    expect(
      RelayContinueRequest.safeParse({ ...base, result: { status: 'event', event: 'x'.repeat(400001) } }).success,
    ).toBe(false);
  });

  it('RelayStep is a request to forward or a finished turn', () => {
    const m = Message.array().parse(load('messages.design.json'));
    const state = load('state.design.json');
    expect(RelayStep.safeParse({ done: false, turn: 't', request_body: '{"model":"x"}' }).success).toBe(true);
    const done = { done: true, user_message: m[0], assistant_message: m[1], state };
    expect(RelayStep.safeParse({ ...done, relay_error: null }).success).toBe(true);
    for (const e of ['usage_limit', 'not_eligible', 'auth', 'failed']) {
      expect(RelayStep.safeParse({ ...done, relay_error: e }).success).toBe(true);
    }
    expect(RelayStep.safeParse({ ...done, relay_error: 'other' }).success).toBe(false);
    expect(RelayStep.safeParse({ ...done }).success).toBe(false);
    expect(RelayStep.safeParse({ done: false, turn: 't' }).success).toBe(false);
  });

  it('not_ready is 503; health carries access and may say assistant none', () => {
    expect(ERROR_STATUS.not_ready).toBe(503);
    const h = { ok: true, store: 'supabase', assistant: 'none', access: 'session', version: '0.1.0' };
    expect(HealthResponse.safeParse(h).success).toBe(true);
    expect(HealthResponse.safeParse({ ...h, access: 'memory', assistant: 'stub' }).success).toBe(true);
    expect(HealthResponse.safeParse({ ...h, access: 'service' }).success).toBe(true);
    expect(HealthResponse.safeParse({ ...h, access: 'other' }).success).toBe(false);
    expect(HealthResponse.safeParse({ ...h, assistant: 'other' }).success).toBe(false);
  });
});

describe('mail contract (4.18 to 4.24)', () => {
  const ok = (schema: { safeParse: (v: unknown) => { success: boolean } }, v: unknown) =>
    schema.safeParse(v).success;
  const tid = '19b0c1d2e3f40001';
  const ticket = `v1.1796700000000.${'A'.repeat(43)}`;
  const action = {
    type: 'mail_reply',
    thread_id: tid,
    to_name: 'Arun Mehta',
    subject: 'Re: Render farm quote',
    body: 'Thanks.',
    others: 0,
    send: true,
  };

  it('state.mail.json is the design state', () => {
    expect(load('state.mail.json')).toEqual(load('state.design.json'));
  });

  it('messages.mail.json parses unchanged: three pairs with the fixed ids, no address', () => {
    const raw = load('messages.mail.json');
    const m = Message.array().parse(raw);
    expect(m).toEqual(raw);
    expect(m.map((x) => x.id)).toEqual([1, 2, 3].flatMap((n) => [`mail-u${n}`, `mail-a${n}`]));
    expect(JSON.stringify(raw)).not.toContain('@');
  });

  it('the fixture replies end with the Gmail source block and the third holds the card', () => {
    const replies = Message.array().parse(load('messages.mail.json')).filter((x) => x.role === 'assistant');
    for (const r of replies) expect(r.blocks.at(-1)).toEqual({ type: 'source', text: 'Gmail · just now' });
    expect(replies[0]!.blocks.map((b) => b.type)).toEqual(['text', 'text', 'text', 'source']);
    expect(replies[2]!.blocks.map((b) => b.type)).toEqual(['text', 'rows', 'buttons', 'source']);
    const b = replies[2]!.blocks[2];
    if (b?.type !== 'buttons') throw new Error('no buttons');
    expect(b.buttons[0]!.id).toBe('mail:reply:19b0c1d2e3f40001:c1a3d819');
    expect(b.buttons[0]!.action).toMatchObject({ type: 'mail_reply', others: 0, send: true });
  });

  it('has the ten mail codes with their HTTP numbers', () => {
    expect(ERROR_STATUS).toMatchObject({
      mail_not_connected: 409,
      mail_auth: 409,
      mail_scope: 409,
      mail_api_off: 409,
      mail_busy: 429,
      mail_unreachable: 502,
      mail_gone: 409,
      mail_moved: 409,
      mail_no_recipient: 409,
      mail_send_off: 409,
    });
    expect(ErrorBody.safeParse({ error: { code: 'mail_busy', message: MAIL_MESSAGES.mail_busy } }).success).toBe(true);
  });

  it('has the fixed sentences', () => {
    expect(MAIL_MESSAGES.mail_auth).toBe('Gmail is disconnected. Connect it again in Settings.');
    expect(MAIL_MESSAGES.not_found).toBe('That mail is no longer there.');
    expect(MAIL_MESSAGES.ticket_bad).toBe('That send is not valid.');
    expect(MAIL_MESSAGES.ticket_old).toBe('That send ran out of time. Open the reply again.');
    expect(Object.keys(MAIL_MESSAGES)).toHaveLength(15);
  });

  it('mail_blocked and mail_cannot_reply are error codes with status 409', () => {
    for (const c of ['mail_blocked', 'mail_cannot_reply'] as const) {
      expect(ERROR_CODES).toContain(c);
      expect(ERROR_STATUS[c]).toBe(409);
      expect(ok(ErrorBody, { error: { code: c, message: MAIL_MESSAGES[c] } })).toBe(true);
    }
  });

  it('the two new sentences, word for word', () => {
    expect(MAIL_MESSAGES.mail_blocked).toBe('Your Google Workspace admin has turned off Gmail for apps. Ask them to allow ACE.');
    expect(MAIL_MESSAGES.mail_cannot_reply).toBe('That mail cannot be answered from ACE. Open it in Gmail.');
  });

  it('every code of the 4.18 table has its sentence', () => {
    const table = [
      'mail_not_connected', 'mail_auth', 'mail_scope', 'mail_api_off', 'mail_blocked', 'mail_busy',
      'mail_unreachable', 'mail_gone', 'mail_moved', 'mail_no_recipient', 'mail_cannot_reply', 'mail_send_off',
    ] as const;
    for (const c of table) {
      expect(ERROR_CODES).toContain(c);
      expect(MAIL_MESSAGES[c].length).toBeGreaterThan(0);
    }
  });

  it('MailTicket accepts a 43-character mac and refuses 42 and 44', () => {
    expect(ok(MailTicket, `v1.1796704200000.${'A'.repeat(43)}`)).toBe(true);
    expect(ok(MailTicket, `v1.1796704200000.${'A'.repeat(42)}`)).toBe(false);
    expect(ok(MailTicket, `v1.1796704200000.${'A'.repeat(44)}`)).toBe(false);
  });

  it('health mail: accepts the three values and refuses another', () => {
    const base = { ok: true, store: 'memory', assistant: 'stub', version: '1' };
    for (const mail of ['ready', 'drafts', 'off']) expect(ok(HealthResponse, { ...base, mail })).toBe(true);
    expect(ok(HealthResponse, base)).toBe(true);
    expect(ok(HealthResponse, { ...base, mail: 'on' })).toBe(false);
  });

  it('MailReplyAction: accepts the card and each edge', () => {
    expect(ok(MailReplyAction, action)).toBe(true);
    expect(ok(Action, action)).toBe(true);
    expect(ok(MailReplyAction, { ...action, to_name: 'x'.repeat(40) })).toBe(true);
    expect(ok(MailReplyAction, { ...action, subject: 'x'.repeat(200) })).toBe(true);
    expect(ok(MailReplyAction, { ...action, body: 'x'.repeat(2000) })).toBe(true);
    expect(ok(MailReplyAction, { ...action, others: 50, send: false })).toBe(true);
  });

  it.each([
    ['empty to_name', { to_name: '' }],
    ['to_name 41', { to_name: 'x'.repeat(41) }],
    ['empty subject', { subject: '' }],
    ['subject 201', { subject: 'x'.repeat(201) }],
    ['empty body', { body: '' }],
    ['body 2001', { body: 'x'.repeat(2001) }],
    ['others -1', { others: -1 }],
    ['others 51', { others: 51 }],
    ['others 1.5', { others: 1.5 }],
    ['send not boolean', { send: 'yes' }],
    ['bad thread id', { thread_id: 'XYZ' }],
  ])('MailReplyAction refuses %s', (_n, patch) => {
    expect(ok(MailReplyAction, { ...action, ...patch })).toBe(false);
    expect(ok(Action, { ...action, ...patch })).toBe(false);
  });

  it('thread id: 8 to 32 lower-case hex', () => {
    for (const thread_id of ['abcdef01', 'a'.repeat(32), tid]) expect(ok(MailThreadRequest, { thread_id })).toBe(true);
    for (const thread_id of ['abcdef0', 'a'.repeat(33), 'ABCDEF01', 'abcdefg1', '']) {
      expect(ok(MailThreadRequest, { thread_id })).toBe(false);
    }
  });

  it('MailThreadResponse: others at most 50, each at most 320', () => {
    const r = { ok: true, basis: tid, to: 'Arun Mehta <arun@renderfarm.example>', others: [], subject: 'Re: x' };
    expect(ok(MailThreadResponse, r)).toBe(true);
    expect(ok(MailThreadResponse, { ...r, others: Array(50).fill('a@b.example') })).toBe(true);
    expect(ok(MailThreadResponse, { ...r, others: Array(51).fill('a@b.example') })).toBe(false);
    expect(ok(MailThreadResponse, { ...r, to: 'x'.repeat(320) })).toBe(true);
    expect(ok(MailThreadResponse, { ...r, to: 'x'.repeat(321) })).toBe(false);
    expect(ok(MailThreadResponse, { ...r, others: ['x'.repeat(321)] })).toBe(false);
  });

  it('MailDraftRequest: body 1 to 5000, all a boolean, basis an id', () => {
    const r = { thread_id: tid, basis: tid, body: 'Hi', all: false };
    expect(ok(MailDraftRequest, r)).toBe(true);
    expect(ok(MailDraftRequest, { ...r, body: 'x'.repeat(5000) })).toBe(true);
    expect(ok(MailDraftRequest, { ...r, body: '' })).toBe(false);
    expect(ok(MailDraftRequest, { ...r, body: 'x'.repeat(5001) })).toBe(false);
    expect(ok(MailDraftRequest, { ...r, all: 'no' })).toBe(false);
    expect(ok(MailDraftRequest, { ...r, basis: 'nope' })).toBe(false);
  });

  it('draft id: 1 to 64 of A-Za-z0-9_-', () => {
    const r = { draft_id: 'r-123_AbC', ticket };
    expect(ok(MailSendRequest, r)).toBe(true);
    expect(ok(MailSendRequest, { ...r, draft_id: 'a'.repeat(64) })).toBe(true);
    expect(ok(MailSendRequest, { ...r, draft_id: 'a'.repeat(65) })).toBe(false);
    expect(ok(MailSendRequest, { ...r, draft_id: '' })).toBe(false);
    expect(ok(MailSendRequest, { ...r, draft_id: 'a b' })).toBe(false);
    expect(ok(MailDraftResponse, { ok: true, ...r })).toBe(true);
    expect(ok(MailDraftResponse, { ok: true, draft_id: 'a/b', ticket })).toBe(false);
  });

  it('ticket: v1.{ms}.{mac}', () => {
    expect(ok(MailSendRequest, { draft_id: 'd1', ticket })).toBe(true);
    expect(ok(MailSendRequest, { draft_id: 'd1', ticket: 'v2.1.' + 'A'.repeat(43) })).toBe(false);
    expect(ok(MailSendRequest, { draft_id: 'd1', ticket: 'v1.12.short' })).toBe(false);
    expect(ok(MailSendRequest, { draft_id: 'd1', ticket: '' })).toBe(false);
  });

  it('MailSendResponse is ok:true only', () => {
    expect(ok(MailSendResponse, { ok: true })).toBe(true);
    expect(ok(MailSendResponse, { ok: false })).toBe(false);
  });

  it('SharedText: from, title 1 to 80, text 1 to 12000', () => {
    const r = { from: 'whatsapp', title: 'Site group', text: 'hello' };
    expect(ok(SharedText, r)).toBe(true);
    expect(ok(SharedText, { ...r, from: 'text' })).toBe(true);
    expect(ok(SharedText, { ...r, from: 'sms' })).toBe(false);
    expect(ok(SharedText, { ...r, title: 'x'.repeat(80) })).toBe(true);
    expect(ok(SharedText, { ...r, title: 'x'.repeat(81) })).toBe(false);
    expect(ok(SharedText, { ...r, title: '' })).toBe(false);
    expect(ok(SharedText, { ...r, text: 'x'.repeat(12000) })).toBe(true);
    expect(ok(SharedText, { ...r, text: 'x'.repeat(12001) })).toBe(false);
    expect(ok(SharedText, { ...r, text: '' })).toBe(false);
  });

  it('shared rides on the assistant and relay requests', () => {
    const shared = { from: 'whatsapp', title: 'Site group', text: 'hello' };
    expect(ok(AssistantRequest, { text: 'Read this', shared })).toBe(true);
    expect(ok(AssistantRequest, { text: 'Read this' })).toBe(true);
    expect(ok(AssistantRequest, { text: 'Read this', shared: { ...shared, text: '' } })).toBe(false);
    expect(ok(RelayStartRequest, { text: 'Read this', shared })).toBe(true);
    expect(ok(RelayStartRequest, { text: 'Read this', shared: { ...shared, from: 'x' } })).toBe(false);
  });

  it('mail_error is auth or null, on the answer and the finished step', () => {
    const state = State.parse(load('state.design.json'));
    const [u, a] = Message.array().parse(load('messages.mail.json'));
    const done = { done: true, user_message: u, assistant_message: a, state, relay_error: null };
    expect(ok(RelayStep, done)).toBe(true);
    expect(ok(RelayStep, { ...done, mail_error: 'auth' })).toBe(true);
    expect(ok(RelayStep, { ...done, mail_error: null })).toBe(true);
    expect(ok(RelayStep, { ...done, mail_error: 'other' })).toBe(false);
    expect(RelayStep.parse({ ...done, mail_error: 'auth' })).toMatchObject({ mail_error: 'auth' });
  });

  it('tool arguments: query at most 80, thread id, text 1 to 2000', () => {
    expect(ok(MailInboxToolArgs, { query: '' })).toBe(true);
    expect(ok(MailInboxToolArgs, { query: 'x'.repeat(80) })).toBe(true);
    expect(ok(MailInboxToolArgs, { query: 'x'.repeat(81) })).toBe(false);
    expect(ok(MailReadToolArgs, { thread_id: tid })).toBe(true);
    expect(ok(MailReadToolArgs, { thread_id: 'zz' })).toBe(false);
    expect(ok(MailReplyToolArgs, { thread_id: tid, text: 'x'.repeat(2000) })).toBe(true);
    expect(ok(MailReplyToolArgs, { thread_id: tid, text: 'x'.repeat(2001) })).toBe(false);
    expect(ok(MailReplyToolArgs, { thread_id: tid, text: '' })).toBe(false);
  });

  it('the existing actions still parse beside mail_reply', () => {
    expect(ok(Action, { type: 'reply', text: 'Hi' })).toBe(true);
    expect(ok(Action, { type: 'navigate', screen: 'today' })).toBe(true);
    expect(ok(Action, { type: 'mail_reply', thread_id: tid })).toBe(false);
  });

  it('the old error codes keep their numbers', () => {
    expect(ERROR_STATUS).toMatchObject({ not_found: 404, desk_busy: 429, desk_unreachable: 502, not_ready: 503 });
  });

  it('thread and draft routes refuse extra-short and missing fields', () => {
    expect(ok(MailThreadRequest, {})).toBe(false);
    expect(ok(MailDraftRequest, { thread_id: tid, basis: tid, body: 'Hi' })).toBe(false);
    expect(ok(MailSendRequest, { draft_id: 'd1' })).toBe(false);
  });
});
