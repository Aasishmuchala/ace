import type { MessageParam, Tool } from '@anthropic-ai/sdk/resources/messages';
import { SYSTEM_PROMPT } from './prompt';
import { REPLY_FORMAT } from './reply';
import { TOOLS } from './tools';

/**
 * The Responses API request of the ChatGPT plan path (4.14 rule 7), built to the shapes pinned in
 * `docs/CHATGPT.md`. Pure: no network, no SDK. The phone sends these bodies to OpenAI with its own token;
 * the server never does.
 */

export const OPENAI_DEFAULT_MODEL = 'gpt-6.2-sol';

/** Fields a plan-usage request must never carry ("Preview limitations", plus `previous_response_id` and `service_tier`). */
export const FORBIDDEN_FIELDS = [
  'background',
  'conversation',
  'max_output_tokens',
  'max_tool_calls',
  'metadata',
  'moderation',
  'multi_agent',
  'prompt',
  'prompt_cache_retention',
  'safety_identifier',
  'temperature',
  'top_logprobs',
  'top_p',
  'truncation',
  'user',
  'previous_response_id',
  'service_tier',
] as const;

/** The one namespace every ACE function tool sits in. */
export const TOOL_NAMESPACE = 'ace';
const NAMESPACE_DESCRIPTION = 'Tools that read and change his lists in ACE, and read Sthyra Desk.';

/** The `text.format` name of the reply schema. */
export const REPLY_FORMAT_NAME = 'ace_reply';

type JsonSchema = Record<string, unknown>;

/** `type` with `null` added once (a string becomes a pair, a list gains it). */
function withNullType(type: unknown): unknown {
  if (Array.isArray(type)) return type.includes('null') ? type : [...type, 'null'];
  if (typeof type === 'string') return type === 'null' ? type : [type, 'null'];
  return type;
}

/**
 * A tool's `input_schema` made strict for OpenAI: every property in `required`, in property order; a property that
 * was optional takes `null` (in its type, and in its `enum` when it has one); `additionalProperties: false`.
 * Descriptions and `format` are kept. The model then sends `null` for an optional argument it does not use.
 */
export function strictParameters(schema: Tool['input_schema']): JsonSchema {
  const props = (schema.properties ?? {}) as Record<string, JsonSchema>;
  const required = new Set(Array.isArray(schema.required) ? (schema.required as string[]) : []);
  const properties: Record<string, JsonSchema> = {};
  for (const [name, prop] of Object.entries(props)) {
    if (required.has(name)) {
      properties[name] = { ...prop };
      continue;
    }
    const p: JsonSchema = { ...prop, type: withNullType(prop.type) };
    if (Array.isArray(prop.enum) && !prop.enum.includes(null)) p.enum = [...prop.enum, null];
    properties[name] = p;
  }
  return { type: 'object', properties, required: Object.keys(properties), additionalProperties: false };
}

export interface ResponsesFunctionTool {
  type: 'function';
  name: string;
  description: string;
  strict: true;
  parameters: JsonSchema;
}

export interface ResponsesNamespace {
  type: 'namespace';
  name: string;
  description: string;
  tools: ResponsesFunctionTool[];
}

/** The tools of `tools.ts` as strict function tools, in their order, grouped in the one namespace `ace`. */
export function toolsForResponses(tools: Tool[] = TOOLS): ResponsesNamespace[] {
  return [
    {
      type: 'namespace',
      name: TOOL_NAMESPACE,
      description: NAMESPACE_DESCRIPTION,
      tools: tools.map((t) => ({
        type: 'function',
        name: t.name,
        description: t.description ?? '',
        strict: true,
        parameters: strictParameters(t.input_schema),
      })),
    },
  ];
}

/** The same object without the keys whose value is `null` (top level only). Anything but a plain object is returned as it is. */
export function dropNulls(args: unknown): unknown {
  if (args === null || typeof args !== 'object' || Array.isArray(args)) return args;
  return Object.fromEntries(Object.entries(args as Record<string, unknown>).filter(([, v]) => v !== null));
}

/** One input message item. History and the state turn are plain text, as on the Claude path. */
export interface InputMessage {
  type: 'message';
  role: 'user' | 'assistant';
  content: string;
}

/** The Claude path's turn messages (plain text only) as Responses input items, in order. Never a `system` item. */
export function inputFromMessages(messages: MessageParam[]): InputMessage[] {
  return messages.map((m) => ({
    type: 'message',
    role: m.role === 'assistant' ? 'assistant' : 'user',
    content: typeof m.content === 'string' ? m.content : m.content.map((b) => (b.type === 'text' ? b.text : '')).join(''),
  }));
}

/**
 * A copy of a JSON schema where every node with an all-string `enum` and no `type` gains `type: "string"`, at any
 * depth (OpenAI's strict mode refuses a node without `type`). The input is not changed.
 */
export function withEnumTypes(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(withEnumTypes);
  if (node === null || typeof node !== 'object') return node;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(node as Record<string, unknown>)) out[k] = k === 'enum' ? v : withEnumTypes(v);
  const e = out.enum;
  if (!('type' in out) && Array.isArray(e) && e.length > 0 && e.every((x) => typeof x === 'string')) return { type: 'string', ...out };
  return out;
}

/** The reply schema as OpenAI gets it: the same zod schema as the Claude path's `output_config.format`, enums typed. */
export const OPENAI_REPLY_SCHEMA = withEnumTypes(REPLY_FORMAT.schema) as Record<string, unknown>;

/** The reply schema as `text.format`. */
export const REPLY_TEXT_FORMAT = { type: 'json_schema', name: REPLY_FORMAT_NAME, schema: OPENAI_REPLY_SCHEMA, strict: true } as const;

/** The fallback line when OpenAI refuses `text.format`: the schema is stated in `instructions` instead. */
export const SCHEMA_IN_INSTRUCTIONS = `\n\nYour final answer is one JSON object matching this schema: ${JSON.stringify(OPENAI_REPLY_SCHEMA)}`;

export interface RequestOptions {
  /** Leave `text` out and state the schema in `instructions` (after `subscription_sharing_unsupported_capability`). */
  schemaInInstructions?: boolean;
}

/**
 * The request body of 4.14 rule 7: `model`, `instructions` (the Claude path's system prompt, word for word),
 * `input`, `tools`, the reply format, `store: false`, `stream: true`. Never a field of `FORBIDDEN_FIELDS`,
 * never `include`, never a `system` item.
 */
export function requestBodyFor(model: string, input: unknown[], opts: RequestOptions = {}): Record<string, unknown> {
  return {
    model,
    instructions: opts.schemaInInstructions ? SYSTEM_PROMPT + SCHEMA_IN_INSTRUCTIONS : SYSTEM_PROMPT,
    input,
    tools: toolsForResponses(),
    ...(opts.schemaInInstructions ? {} : { text: { format: REPLY_TEXT_FORMAT } }),
    store: false,
    stream: true,
  };
}

/** One function call of an answer. `invalid`: its `arguments` were not JSON (the tool result is then `bad_request`). */
export interface FunctionCall {
  call_id: string;
  name: string;
  args: unknown;
  invalid?: true;
}

export type ReadResponse =
  | { kind: 'tools'; calls: FunctionCall[]; echo: unknown[] }
  | { kind: 'final'; text: string }
  | { kind: 'refusal' }
  | { kind: 'bad' };

const isObject = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);

/**
 * Reads the `response` object of a `response.completed` event. Only a response whose `status` is `completed` is
 * read. A refusal wins over everything else in it (no tool of that answer runs). Function calls give `tools`, with
 * `echo` the whole `output` unchanged and in order (reasoning items with their `id` and `encrypted_content`), which
 * the next request sends back before the tool results. Otherwise the text of the assistant's message is `final`.
 * Anything else is `bad`.
 */
export function readResponse(response: unknown): ReadResponse {
  if (!isObject(response) || response.status !== 'completed' || !Array.isArray(response.output)) return { kind: 'bad' };
  const output = response.output as unknown[];
  if (!output.every(isObject)) return { kind: 'bad' };
  const items = output as Record<string, unknown>[];

  let text = '';
  let refused = false;
  const calls: FunctionCall[] = [];
  for (const it of items) {
    if (it.type === 'message') {
      if (!Array.isArray(it.content)) continue;
      for (const part of it.content as unknown[]) {
        if (!isObject(part)) continue;
        if (part.type === 'refusal') refused = true;
        else if (part.type === 'output_text' && typeof part.text === 'string') text += part.text;
      }
    } else if (it.type === 'function_call') {
      // match by name; a `namespace` field may or may not be there
      if (typeof it.call_id !== 'string' || it.call_id === '' || typeof it.name !== 'string' || it.name === '') return { kind: 'bad' };
      let args: unknown;
      try {
        args = JSON.parse(typeof it.arguments === 'string' ? it.arguments : '');
      } catch {
        calls.push({ call_id: it.call_id, name: it.name, args: null, invalid: true });
        continue;
      }
      calls.push({ call_id: it.call_id, name: it.name, args });
    }
  }
  if (refused) return { kind: 'refusal' };
  if (calls.length > 0) return { kind: 'tools', calls, echo: output };
  if (text.trim() !== '') return { kind: 'final', text };
  return { kind: 'bad' };
}

/** One tool result item of the next request's `input`. */
export const functionCallOutput = (callId: string, output: string) => ({ type: 'function_call_output', call_id: callId, output }) as const;
