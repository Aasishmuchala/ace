// Device cards of 4.15: the rows and the one button the server draws for a `device_action`. Pure.
import type { Block, Button, OpCall } from '../contract';
import { durationLabel, waLink } from './text';
import { weekdayDayMonth } from './time';

/** The kinds the tool takes (4.15). `whatsapp` is drawn as an `open_url` button; the rest as `device` actions. */
export const DEVICE_TOOL_KINDS = ['reminder', 'calendar_block', 'mail', 'message', 'whatsapp', 'call', 'map', 'shortcut'] as const;
export type DeviceToolKind = (typeof DEVICE_TOOL_KINDS)[number];

/** Kinds that reach a person, and so may carry a chase (`then: log_chase`). */
export const PERSON_KINDS: readonly DeviceToolKind[] = ['message', 'whatsapp', 'call'];

/**
 * A validated tool call, already resolved by the server: the person (with the number from his people, never from the
 * model), the Shortcut's stored spelling as `title`, and the open chase item, or null. Absent fields are null.
 */
export interface DeviceInput {
  kind: DeviceToolKind;
  /** Reminder or event title, mail subject, place, or the Shortcut's stored name; a topic for message, whatsapp, call. */
  title: string;
  /** Mail or message body, reminder notes, Shortcut input. */
  text: string | null;
  date: string | null;
  time: string | null;
  /** calendar_block only; 30 when the call gave none. */
  minutes: number | null;
  person: { name: string; phone: string | null } | null;
  /** An open chase of his, for message, whatsapp and call only. */
  chaseItemId: string | null;
}

export interface DeviceCard {
  /** One rows block, then one buttons block. */
  blocks: Block[];
  /** The rows as "Label: value" joined by "; " (the tool result). Never holds a phone number. */
  shown: string;
}

/** `clip(s, n)` of 4.12: `s` when it has `n` characters or fewer, else its first `n − 1` characters plus "…". */
function clip(s: string, n: number): string {
  return s.length <= n ? s : `${s.slice(0, n - 1)}…`;
}

/** "Wed 9 Dec", or "Wed 9 Dec · 16:00" with a time. */
export function whenLabel(date: string, time: string | null): string {
  return time === null ? weekdayDayMonth(date) : `${weekdayDayMonth(date)} · ${time}`;
}

/** A body as one card row: whitespace runs become one space, then cut to 60 characters. */
export function says(text: string): string {
  return clip(text.replace(/\s+/g, ' ').trim(), 60);
}

/** "Call Ravi": "Call" and the first word of the name, cut to 18 characters (the button limit). */
export function callLabel(name: string): string {
  const first = name.trim().split(/\s+/)[0] ?? '';
  return `Call ${first}`.slice(0, 18);
}

/**
 * A Shortcut name as the model sees it on the state line: line breaks, other control and format characters and
 * angle brackets become spaces, runs of whitespace one space. A name can then neither start a line of its own nor
 * close the state block.
 */
export function shortcutShown(name: string): string {
  return name
    .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}<>]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** The state line (4.15): `shortcuts: <names joined by ", ">`, or `shortcuts: none`. */
export function shortcutsLine(names: readonly string[]): string {
  const shown = names.map(shortcutShown).filter((n) => n !== '');
  return `shortcuts: ${shown.length === 0 ? 'none' : shown.join(', ')}`;
}

/**
 * The stored spelling of the Shortcut `title` names, or null when it is not in the list sent with this turn.
 * Compared trimmed and without case, in the form the state line shows (so the name the model read matches).
 */
export function matchShortcut(title: string, names: readonly string[]): string | null {
  const want = shortcutShown(title).toLowerCase();
  if (want === '') return null;
  const hit = names.find((n) => shortcutShown(n).toLowerCase() === want);
  return hit === undefined ? null : hit.trim();
}

const row = (label: string, value: string) => ({ label, value, accent: false });

/** The card of 4.15 for one resolved input. `ctx.n` counts the cards of the turn from 0 (the button id). */
export function deviceCard(input: DeviceInput, ctx: { n: number }): DeviceCard {
  const text = input.text !== null && input.text.trim() !== '' ? input.text : null;
  const who = input.person?.name ?? 'Pick the person';
  const then: OpCall | null =
    input.chaseItemId !== null && PERSON_KINDS.includes(input.kind) ? { op: 'log_chase', args: { item_id: input.chaseItemId } } : null;
  const base = { id: `device:${input.kind}:${ctx.n}`, style: 'primary' as const, icon: null };

  let rows: { label: string; value: string; accent: boolean }[];
  let button: Button;
  switch (input.kind) {
    case 'reminder':
      rows = [row('Reminder', input.title)];
      if (input.date !== null) rows.push(row('When', whenLabel(input.date, input.time)));
      if (text !== null) rows.push(row('Notes', says(text)));
      button = {
        ...base,
        label: 'Add reminder',
        action: { type: 'device', device: { kind: 'reminder', title: input.title, notes: text, date: input.date, time: input.date === null ? null : input.time }, then: null },
      };
      break;
    case 'calendar_block': {
      const minutes = input.minutes ?? 30;
      const date = input.date as string;
      const time = input.time as string;
      rows = [row('Calendar', input.title), row('When', whenLabel(date, time)), row('Length', durationLabel(minutes))];
      button = { ...base, label: 'Add to calendar', action: { type: 'device', device: { kind: 'calendar_block', title: input.title, date, time, minutes }, then: null } };
      break;
    }
    case 'mail':
      rows = [row('Mail', input.title)];
      if (text !== null) rows.push(row('Says', says(text)));
      button = { ...base, label: 'Open Mail', action: { type: 'device', device: { kind: 'mail', subject: input.title, body: text ?? '' }, then: null } };
      break;
    case 'message':
      rows = [row('Message', who), row('Says', says(text ?? ''))];
      button = {
        ...base,
        label: 'Open Messages',
        action: { type: 'device', device: { kind: 'message', phone: input.person?.phone ?? null, body: text ?? '' }, then },
      };
      break;
    case 'whatsapp':
      rows = [row('WhatsApp', who), row('Says', says(text ?? ''))];
      button = { ...base, label: 'WhatsApp', icon: 'send', action: { type: 'open_url', url: waLink(input.person?.phone ?? null, text ?? ''), then } };
      break;
    case 'call':
      rows = [row('Call', who)];
      button = { ...base, label: callLabel(who), action: { type: 'device', device: { kind: 'call', phone: input.person?.phone ?? '' }, then } };
      break;
    case 'map':
      rows = [row('Map', input.title)];
      button = { ...base, label: 'Open Maps', action: { type: 'device', device: { kind: 'map', query: input.title }, then: null } };
      break;
    case 'shortcut':
      rows = [row('Shortcut', input.title)];
      if (text !== null) rows.push(row('Input', says(text)));
      button = { ...base, label: 'Run shortcut', action: { type: 'device', device: { kind: 'shortcut', name: input.title, input: text }, then: null } };
      break;
  }
  return {
    blocks: [
      { type: 'rows', rows },
      { type: 'buttons', buttons: [button] },
    ],
    shown: rows.map((r) => `${r.label}: ${r.value}`).join('; '),
  };
}
