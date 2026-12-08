import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  Action,
  AssistantRequest,
  DeviceAction,
  ERROR_STATUS,
  ErrorBody,
  HealthResponse,
  Message,
  OpCall,
  RelayContinueRequest,
  RelayStartRequest,
  RelayStep,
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
