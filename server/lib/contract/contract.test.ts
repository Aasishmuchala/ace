import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ErrorBody, Message, OpCall, State } from './index';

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
