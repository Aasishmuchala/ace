import { describe, expect, it } from 'vitest';
import { ASSISTANT_TOOLS } from '../../lib/contract';
import { REPLY_FORMAT } from '../../lib/assistant/reply';
import { TOOLS } from '../../lib/assistant/tools';

const CORE = ['add_item', 'update_item', 'schedule_item', 'close_item', 'hand_off', 'day_changed', 'set_person_phone', 'find_items'];

type Schema = Record<string, unknown>;

/** Walks a JSON schema, calling `fn` on every object node. */
function walk(s: unknown, fn: (node: Schema) => void): void {
  if (Array.isArray(s)) return s.forEach((x) => walk(x, fn));
  if (s === null || typeof s !== 'object') return;
  fn(s as Schema);
  for (const v of Object.values(s)) walk(v, fn);
}

function budget(schema: unknown) {
  let optional = 0;
  let unions = 0;
  walk(schema, (node) => {
    if (node.type === 'object' && node.properties && typeof node.properties === 'object') {
      const req = new Set((node.required as string[] | undefined) ?? []);
      for (const [k, p] of Object.entries(node.properties as Record<string, Schema>)) {
        if (!req.has(k)) optional += 1;
        if (Array.isArray(p.type) || Array.isArray(p.anyOf)) unions += 1;
      }
    }
  });
  return { optional, unions };
}

describe('tool declarations', () => {
  it('declares the fourteen tools of 4.8, 4.15, 4.20 and 4.21 (eight item tools, the two desk tools, device_action, the three mail tools), all strict, and only names the contract knows', () => {
    const names = TOOLS.map((t) => t.name);
    expect(names).toEqual([...CORE, 'desk_overview', 'desk_project', 'device_action', 'mail_inbox', 'mail_read', 'mail_reply']);
    expect(new Set(names).size).toBe(names.length);
    for (const n of names) expect(ASSISTANT_TOOLS as readonly string[]).toContain(n);
    for (const t of TOOLS) expect(t.strict).toBe(true);
  });

  it('has no tool that sends, deletes or pays', () => {
    for (const t of TOOLS) expect(t.name).not.toMatch(/send|delete|remove|pay|message|whatsapp/i);
  });

  it('closes every object schema (additionalProperties false) and lists only known required keys', () => {
    for (const t of [...TOOLS.map((x) => x.input_schema), REPLY_FORMAT.schema]) {
      walk(t, (node) => {
        if (node.type !== 'object') return;
        expect(node.additionalProperties).toBe(false);
        for (const r of (node.required as string[]) ?? []) expect(Object.keys(node.properties as object)).toContain(r);
      });
    }
  });

  it('stays inside the strict-schema limits (20 tools, 24 optional, 16 union parameters)', () => {
    const all = [...TOOLS.map((x) => x.input_schema), REPLY_FORMAT.schema].map(budget);
    const optional = all.reduce((a, b) => a + b.optional, 0);
    const unions = all.reduce((a, b) => a + b.unions, 0);
    expect(TOOLS.length).toBeLessThanOrEqual(20);
    expect(optional).toBeLessThanOrEqual(24);
    expect(unions).toBeLessThanOrEqual(16);
    expect(budget(REPLY_FORMAT.schema).optional).toBe(0);
  });

  it('uses no keyword that strict schemas refuse', () => {
    const banned = ['minimum', 'maximum', 'minLength', 'maxLength', 'multipleOf', 'exclusiveMinimum', 'exclusiveMaximum'];
    for (const s of [...TOOLS.map((x) => x.input_schema), REPLY_FORMAT.schema]) {
      walk(s, (node) => {
        for (const k of banned) expect(node).not.toHaveProperty(k);
      });
    }
  });
});
