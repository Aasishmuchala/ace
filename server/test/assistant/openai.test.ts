import { describe, expect, it } from 'vitest';
import {
  dropNulls,
  FORBIDDEN_FIELDS,
  inputFromMessages,
  OPENAI_DEFAULT_MODEL,
  OPENAI_REPLY_SCHEMA,
  readResponse,
  REPLY_FORMAT_NAME,
  requestBodyFor,
  strictParameters,
  toolsForResponses,
} from '../../lib/assistant/openai';
import { SYSTEM_PROMPT } from '../../lib/assistant/prompt';
import { REPLY_FORMAT } from '../../lib/assistant/reply';
import { TOOLS } from '../../lib/assistant/tools';

type Schema = { type?: unknown; properties?: Record<string, Schema>; required?: string[]; additionalProperties?: unknown; enum?: unknown[]; format?: string; description?: string };

const tool = (name: string) => TOOLS.find((t) => t.name === name)!;
const input = [{ type: 'message', role: 'user', content: '<state>\n</state>\n\nHi.' }];

describe('the request body', () => {
  it('the omit list is section 3 plus service_tier and previous_response_id: 17 names', () => {
    expect(FORBIDDEN_FIELDS.length).toBe(17);
    expect(FORBIDDEN_FIELDS).toContain('service_tier');
    expect(FORBIDDEN_FIELDS).toContain('previous_response_id');
    for (const f of ['background', 'conversation', 'max_output_tokens', 'max_tool_calls', 'metadata', 'moderation', 'multi_agent', 'prompt', 'prompt_cache_retention', 'safety_identifier', 'temperature', 'top_logprobs', 'top_p', 'truncation', 'user']) {
      expect(FORBIDDEN_FIELDS).toContain(f);
    }
  });

  it('carries exactly model, instructions, input, tools, text, store false and stream true', () => {
    const b = requestBodyFor(OPENAI_DEFAULT_MODEL, input);
    expect(Object.keys(b)).toEqual(['model', 'instructions', 'input', 'tools', 'text', 'store', 'stream']);
    expect(b.model).toBe('gpt-6.2-sol');
    expect(b.store).toBe(false);
    expect(b.stream).toBe(true);
    expect(b.input).toBe(input);
  });

  it('never carries a forbidden field, include, or a system item, in either form', () => {
    for (const b of [requestBodyFor('gpt-6.1-sol', input), requestBodyFor('gpt-6.1-sol', input, { schemaInInstructions: true })]) {
      for (const f of FORBIDDEN_FIELDS) expect(b).not.toHaveProperty(f);
      expect(b).not.toHaveProperty('include');
      expect(b).not.toHaveProperty('reasoning');
      expect(JSON.stringify(b.input)).not.toContain('"system"');
    }
  });

  it('instructions are the Claude path system prompt, word for word', () => {
    expect(requestBodyFor('gpt-6.2-sol', input).instructions).toBe(SYSTEM_PROMPT);
  });

  it('the reply format is a strict json_schema from the same zod schema as the Claude path', () => {
    const b = requestBodyFor('gpt-6.2-sol', input) as { text: { format: Record<string, unknown> } };
    expect(b.text.format).toEqual({ type: 'json_schema', name: REPLY_FORMAT_NAME, schema: OPENAI_REPLY_SCHEMA, strict: true });
  });

  it('every reply-schema node with an enum has a type, and the schema is otherwise the Claude one', () => {
    const b = requestBodyFor('gpt-6.2-sol', input) as { text: { format: { schema: unknown } } };
    const nodes: Record<string, unknown>[] = [];
    const walk = (n: unknown) => {
      if (Array.isArray(n)) return n.forEach(walk);
      if (n === null || typeof n !== 'object') return;
      nodes.push(n as Record<string, unknown>);
      Object.values(n).forEach(walk);
    };
    walk(b.text.format.schema);
    const withEnum = nodes.filter((n) => 'enum' in n);
    expect(withEnum.length).toBe(4); // style, kind, and the anyOf branches of op and screen
    for (const n of withEnum) expect(n.type).toBe('string');
    // removing exactly the added types gives back the Claude schema
    const strip = (n: unknown, orig: unknown): unknown => {
      if (Array.isArray(n)) return n.map((x, i) => strip(x, (orig as unknown[])[i]));
      if (n === null || typeof n !== 'object') return n;
      const o = orig as Record<string, unknown>;
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(n)) if (!(k === 'type' && !('type' in o))) out[k] = strip(v, o[k]);
      return out;
    };
    expect(strip(b.text.format.schema, REPLY_FORMAT.schema)).toEqual(REPLY_FORMAT.schema);
  });

  it('building requests leaves REPLY_FORMAT.schema (the Claude path) unchanged', () => {
    const before = JSON.stringify(REPLY_FORMAT);
    requestBodyFor('gpt-6.2-sol', input);
    requestBodyFor('gpt-6.2-sol', input, { schemaInInstructions: true });
    expect(JSON.stringify(REPLY_FORMAT)).toBe(before);
    expect(before).not.toContain('"type":"string","enum"');
  });

  it('the fallback leaves text out and states the schema in instructions after the prompt', () => {
    const b = requestBodyFor('gpt-6.2-sol', input, { schemaInInstructions: true });
    expect(b).not.toHaveProperty('text');
    const ins = b.instructions as string;
    expect(ins.startsWith(SYSTEM_PROMPT)).toBe(true);
    expect(ins.slice(SYSTEM_PROMPT.length)).toBe(`\n\nYour final answer is one JSON object matching this schema: ${JSON.stringify(OPENAI_REPLY_SCHEMA)}`);
  });

  it('is the same bytes for the same input (only input changes between steps)', () => {
    const a = requestBodyFor('gpt-6.2-sol', input);
    const b = requestBodyFor('gpt-6.2-sol', [...input, { type: 'function_call_output', call_id: 'c', output: '{}' }]);
    expect(JSON.stringify({ ...a, input: null })).toBe(JSON.stringify({ ...b, input: null }));
  });
});

describe('tools', () => {
  it('are one namespace "ace" holding every tool of tools.ts in order, all strict function tools', () => {
    const ns = toolsForResponses();
    expect(ns.length).toBe(1);
    expect(ns[0]!.type).toBe('namespace');
    expect(ns[0]!.name).toBe('ace');
    expect(typeof ns[0]!.description).toBe('string');
    expect(ns[0]!.tools.map((t) => t.name)).toEqual(TOOLS.map((t) => t.name));
    for (const t of ns[0]!.tools) {
      expect(t.type).toBe('function');
      expect(t.strict).toBe(true);
      expect(t.name).toMatch(/^[a-zA-Z0-9_-]{1,128}$/);
      expect(t.description).toBe(tool(t.name).description);
    }
  });

  it('every parameter object lists every property in required, in property order, with additionalProperties false', () => {
    for (const t of toolsForResponses()[0]!.tools) {
      const p = t.parameters as Schema;
      expect(p.type).toBe('object');
      expect(p.additionalProperties).toBe(false);
      expect(p.required).toEqual(Object.keys(p.properties ?? {}));
    }
  });

  it('add_item: optional fields take null, enums gain null, format and descriptions are kept', () => {
    const p = strictParameters(tool('add_item').input_schema) as Schema;
    const props = p.properties!;
    expect(p.required).toEqual(['kind', 'title', 'short_title', 'person_name', 'due_date', 'est_minutes', 'window_label', 'day']);
    expect(props.kind).toEqual({ type: 'string', enum: ['do', 'decide', 'chase'] });
    expect(props.title!.type).toBe('string');
    expect(props.short_title!.type).toEqual(['string', 'null']);
    expect(props.est_minutes!.type).toEqual(['integer', 'null']);
    expect(props.day).toEqual({ type: ['string', 'null'], enum: ['today', 'tomorrow', 'later', null] });
    expect(props.due_date!.format).toBe('date');
    expect(props.due_date!.description).toContain('YYYY-MM-DD');
  });

  it('required fields stay as they were: find_items include_closed stays a plain boolean', () => {
    const p = strictParameters(tool('find_items').input_schema) as Schema;
    expect(p.properties!.include_closed).toEqual({ type: 'boolean' });
    expect(p.properties!.query!.type).toBe('string');
  });

  it('a tool with no arguments stays empty, and the input schema of tools.ts is not changed', () => {
    const before = JSON.stringify(TOOLS);
    expect(strictParameters(tool('desk_overview').input_schema)).toEqual({ type: 'object', properties: {}, required: [], additionalProperties: false });
    toolsForResponses();
    expect(JSON.stringify(TOOLS)).toBe(before);
  });

  it('update_item: only item_id stays without null', () => {
    const props = (strictParameters(tool('update_item').input_schema) as Schema).properties!;
    for (const [k, v] of Object.entries(props)) expect(Array.isArray(v.type), k).toBe(k !== 'item_id');
  });
});

describe('dropNulls', () => {
  it('removes null keys and keeps every other value', () => {
    expect(dropNulls({ kind: 'do', title: 'X', day: null, est_minutes: null, include_closed: false, n: 0, s: '' })).toEqual({ kind: 'do', title: 'X', include_closed: false, n: 0, s: '' });
  });
  it('returns anything that is not a plain object as it is', () => {
    expect(dropNulls(null)).toBe(null);
    expect(dropNulls('x')).toBe('x');
    expect(dropNulls([1, null])).toEqual([1, null]);
  });
});

describe('input items', () => {
  it('turn messages become message items with plain text, never a system item', () => {
    const items = inputFromMessages([
      { role: 'user', content: 'Hi.' },
      { role: 'assistant', content: 'Filed.' },
      { role: 'user', content: [{ type: 'text', text: '<state>' }] },
    ]);
    expect(items).toEqual([
      { type: 'message', role: 'user', content: 'Hi.' },
      { type: 'message', role: 'assistant', content: 'Filed.' },
      { type: 'message', role: 'user', content: '<state>' },
    ]);
  });
});

const reasoning = { id: 'rs_1', type: 'reasoning', summary: [], encrypted_content: 'enc-abc' };
const call = (name: string, args: string, extra: Record<string, unknown> = {}) => ({ id: 'fc_1', type: 'function_call', status: 'completed', call_id: `call_${name}`, name, arguments: args, ...extra });
const message = (parts: unknown[]) => ({ id: 'msg_1', type: 'message', role: 'assistant', status: 'completed', content: parts });
const completed = (output: unknown[]) => ({ id: 'resp_1', object: 'response', status: 'completed', output });

describe('readResponse', () => {
  it('reads the final text of the assistant message', () => {
    expect(readResponse(completed([reasoning, message([{ type: 'output_text', text: '{"a":', annotations: [] }, { type: 'output_text', text: '1}' }])]))).toEqual({ kind: 'final', text: '{"a":1}' });
  });

  it('reads function calls, with echo the whole output unchanged and in order', () => {
    const output = [reasoning, call('add_item', '{"kind":"do","title":"X","day":null}', { namespace: 'ace' }), call('find_items', '{"query":"x","include_closed":false}')];
    const r = readResponse(completed(output));
    expect(r.kind).toBe('tools');
    if (r.kind !== 'tools') return;
    expect(r.calls).toEqual([
      { call_id: 'call_add_item', name: 'add_item', args: { kind: 'do', title: 'X', day: null } },
      { call_id: 'call_find_items', name: 'find_items', args: { query: 'x', include_closed: false } },
    ]);
    expect(r.echo).toEqual(output);
    expect((r.echo[0] as typeof reasoning).encrypted_content).toBe('enc-abc');
  });

  it('a call is matched by name, with or without a namespace', () => {
    const a = readResponse(completed([call('add_item', '{}', { namespace: 'other' })]));
    const b = readResponse(completed([call('add_item', '{}')]));
    expect(a.kind === 'tools' && a.calls[0]!.name).toBe('add_item');
    expect(b.kind === 'tools' && b.calls[0]!.name).toBe('add_item');
  });

  it('arguments that are not JSON make an invalid call, not a failed answer', () => {
    const r = readResponse(completed([call('add_item', '{"kind":')]));
    expect(r).toEqual({ kind: 'tools', calls: [{ call_id: 'call_add_item', name: 'add_item', args: null, invalid: true }], echo: [call('add_item', '{"kind":')] });
  });

  it('a refusal wins over function calls and text', () => {
    expect(readResponse(completed([call('close_item', '{}'), message([{ type: 'refusal', refusal: 'No.' }])]))).toEqual({ kind: 'refusal' });
  });

  for (const [name, response] of [
    ['not an object', 'x'],
    ['status incomplete', { status: 'incomplete', output: [message([{ type: 'output_text', text: '{}' }])] }],
    ['status failed', { status: 'failed', output: [] }],
    ['no output', { status: 'completed' }],
    ['empty output', completed([])],
    ['only reasoning', completed([reasoning])],
    ['blank text', completed([message([{ type: 'output_text', text: '  ' }])])],
    ['a call without call_id', completed([{ type: 'function_call', name: 'add_item', arguments: '{}' }])],
    ['an item that is not an object', completed([reasoning, 'oops'])],
  ] as const) {
    it(`is bad for ${name}`, () => {
      expect(readResponse(response)).toEqual({ kind: 'bad' });
    });
  }
});
