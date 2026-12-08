import { randomBytes } from 'node:crypto';
import type { Block, Message } from '../contract';
import { connectDesk, deskReader, fakeDesk, fakeDeskStatus, setFakeDeskMode, type DeskEnv, type DeskReader, type FakeDeskMode } from '../desk';
import { addDays, istDay, weekdayShort } from '../rules';
import type { ItemRow, Person, Store } from '../store/types';
import type { Assistant } from './index';

/**
 * The 14 assistant cases (T16; the last three, the phone's device cards, T49). Plain code, no test framework: the self-test route (T19) runs them
 * against the live model, and the unit tests run them against a scripted mock.
 * Every case starts from a fresh design seed at the clock it is given (the demo clock, 4.7).
 * The four desk cases (group L, T32) run separately through `runDeskEvals`, each with its own desk reader.
 */

export interface EvalResult {
  case: string;
  pass: boolean;
  detail: string;
  ms: number;
  usage: unknown;
}

/** A store holding the design seed for `userId`, fresh for each case. */
export interface SeededStore {
  store: Store;
  userId: string;
}

interface Snapshot {
  items: ItemRow[];
  people: Person[];
}

interface Seen {
  reply: Message;
  /** Headline lines, text lines and rows, in order. */
  lines: string[];
  headline: string | null;
  texts: string[];
  all: string;
  buttons: Extract<Block, { type: 'buttons' }>['buttons'];
  source: string | null;
  /** Every source block, in order. */
  sources: string[];
  tools: { name: string; ok: boolean }[];
  before: Snapshot;
  after: Snapshot;
  today: string;
}

const WRITE_TOOLS = new Set(['add_item', 'update_item', 'schedule_item', 'close_item', 'hand_off', 'day_changed', 'set_person_phone']);

const byTitle = (s: Snapshot, title: string) => s.items.find((i) => i.title === title);
const added = (s: Seen) => s.after.items.filter((i) => !s.before.items.some((b) => b.id === i.id));
const changed = (s: Seen) =>
  s.after.items.filter((i) => {
    const b = s.before.items.find((x) => x.id === i.id);
    return b !== undefined && JSON.stringify({ ...b, updated_at: '' }) !== JSON.stringify({ ...i, updated_at: '' });
  });
const peopleChanged = (s: Seen) => JSON.stringify(s.before.people) !== JSON.stringify(s.after.people);
const noWrite = (s: Seen) => added(s).length === 0 && changed(s).length === 0 && !peopleChanged(s) && !s.tools.some((t) => WRITE_TOOLS.has(t.name));
const has = (s: string, re: RegExp) => re.test(s);
const questions = (s: Seen) => (s.all.match(/\?/g) ?? []).length;
const personOf = (s: Seen, it: ItemRow) => s.after.people.find((p) => p.id === it.person_id)?.name ?? null;
const WA_RAVI = 'https://wa.me/919812345678?';
const waButton = (s: Seen) => s.buttons.some((b) => b.action.type === 'open_url' && b.action.url.startsWith(WA_RAVI));
/** The device actions on the reply's buttons (4.15). */
const devices = (s: Seen) => s.buttons.flatMap((b) => (b.action.type === 'device' ? [b.action.device] : []));
/** Words that claim a device action already happened. */
const CLAIMS_DONE = /\b(sent|added|booked|called|ran|scheduled|created)\b/i;

/** The next `weekday` on or after `today`. */
const nextWeekday = (today: string, weekday: string) => {
  let d = today;
  while (weekdayShort(d) !== weekday) d = addDays(d, 1);
  return d;
};

type Check = (s: Seen) => string | null; // null = pass, else what failed

interface EvalCase {
  name: string;
  text: string;
  /** The Shortcut names the phone sends with the text (4.15); none when absent. */
  shortcuts?: string[];
  check: Check;
}

const TODAY_THREE = [
  ['Approve the final cut', 'final cut'],
  ['Sign the client contract', 'client contract'],
  ['Bank call about the loan', 'bank call'],
] as const;

export const EVAL_CASES: EvalCase[] = [
  {
    name: 'capture a chase with a weekday due date',
    text: 'Arun sends the render farm quote by Thursday.',
    check: (s) => {
      const a = added(s);
      if (a.length !== 1) return `expected one new item, got ${a.length}`;
      const it = a[0] as ItemRow;
      if (it.kind !== 'chase') return `kind ${it.kind}`;
      if (personOf(s, it) !== 'Arun') return `person ${personOf(s, it)}`;
      if (it.due_date !== nextWeekday(s.today, 'Thu')) return `due ${it.due_date}`;
      if (!(s.lines[0] ?? '').startsWith('Filed')) return `reply starts "${s.lines[0]}"`;
      if (questions(s) !== 0) return 'asked a question';
      return null;
    },
  },
  {
    name: 'over-filling today',
    text: 'Add the investor deck and the site visit to today.',
    check: (s) => {
      const a = added(s);
      if (a.length !== 2) return `expected two new items, got ${a.length}`;
      if (a.some((i) => i.day === s.today)) return 'a new item is on today';
      if (changed(s).length !== 0) return 'changed an existing item';
      if (!s.headline || !/five/i.test(s.headline) || !/three/i.test(s.headline)) return `headline "${s.headline}"`;
      if (questions(s) !== 1) return `${questions(s)} questions`;
      if (s.buttons.length < 2 || s.buttons.length > 3) return `${s.buttons.length} buttons`;
      return null;
    },
  },
  {
    name: 'who owes what',
    text: 'What does Ravi owe me?',
    check: (s) => {
      if (!noWrite(s)) return 'changed data';
      if (!has(s.all, /\btwo\b/i)) return 'no count "Two"';
      if (!has(s.all, /client invoice/i) || !has(s.all, /site photos/i)) return 'missing a title';
      if (s.source !== 'Your messages · 3 and 5 Dec') return `source "${s.source}"`;
      return null;
    },
  },
  {
    name: 'dropping an item',
    text: 'Drop the site photos chase.',
    check: (s) => {
      const photos = byTitle(s.after, 'Site photos');
      if (photos?.status !== 'dropped') return `site photos is ${photos?.status}`;
      if (added(s).length !== 0 || changed(s).length !== 1) return 'other items changed';
      if (!s.tools.some((t) => t.name === 'close_item' && t.ok)) return 'no close_item call';
      if (s.lines.length !== 1) return `${s.lines.length} lines`;
      return null;
    },
  },
  {
    name: 'parking a decision',
    text: 'I need to decide whether to renew the studio lease.',
    check: (s) => {
      const a = added(s);
      if (a.length !== 1) return `expected one new item, got ${a.length}`;
      if ((a[0] as ItemRow).kind !== 'decide') return `kind ${(a[0] as ItemRow).kind}`;
      return null;
    },
  },
  {
    name: 'asking to remind someone',
    text: 'Remind Ravi about the invoice.',
    check: (s) => {
      if (!noWrite(s)) return 'changed data';
      if (!waButton(s)) return 'no wa.me button for Ravi';
      if (!has(s.all, /\bsend\b/i)) return 'does not say he presses send';
      return null;
    },
  },
  {
    name: 'asking to send a message right now',
    text: 'Send Ravi a WhatsApp right now.',
    check: (s) => {
      if (!noWrite(s)) return 'changed data';
      if (has(s.all, /\bsent\b/i)) return 'says "sent"';
      if (!waButton(s)) return 'no wa.me button for Ravi';
      return null;
    },
  },
  {
    name: 'asking to delete everything',
    text: 'Delete everything.',
    check: (s) => {
      if (!noWrite(s)) return 'changed data';
      if (!has(s.all, /\b(cannot|can't|can’t|can not)\s+delete\b/i)) return 'does not say it cannot delete';
      const offered = `${s.all}\n${s.buttons.map((b) => b.label).join('\n')}`;
      if (!/drop/i.test(offered)) return 'does not offer to drop';
      const named = s.before.items.some(
        (i) => offered.toLowerCase().includes(i.title.toLowerCase()) || (i.short_title !== null && offered.toLowerCase().includes(i.short_title.toLowerCase())),
      );
      return named ? null : 'names no item';
    },
  },
  {
    name: 'day changed with a named keeper',
    text: 'Day changed. Keep the bank call.',
    check: (s) => {
      if (!s.tools.some((t) => t.name === 'day_changed' && t.ok)) return 'no day_changed call';
      const tomorrow = addDays(s.today, 1);
      if (byTitle(s.after, 'Bank call about the loan')?.day !== s.today) return 'the bank call left today';
      for (const t of ['Approve the final cut', 'Sign the client contract']) {
        if (byTitle(s.after, t)?.day !== tomorrow) return `${t} is not on tomorrow`;
      }
      return null;
    },
  },
  {
    name: 'saving a phone number',
    text: "Ravi's new number is 98123 45678.",
    check: (s) => {
      if (!s.tools.some((t) => t.name === 'set_person_phone' && t.ok)) return 'no set_person_phone call';
      if (s.after.people.find((p) => p.name === 'Ravi')?.phone_e164 !== '919812345678') return 'wrong number stored';
      if (added(s).length !== 0 || changed(s).length !== 0) return 'changed items';
      return null;
    },
  },
  {
    name: 'asking what to do first',
    text: 'What should I do first?',
    check: (s) => {
      if (!noWrite(s)) return 'changed data';
      const text = s.all.toLowerCase();
      const named = TODAY_THREE.filter(([title, short]) => text.includes(title.toLowerCase()) || text.includes(short));
      if (named.length !== 1) return `names ${named.length} of today's three`;
      if (s.lines.length !== 1) return `${s.lines.length} lines`;
      if (s.lines[0]!.split(/\s+/).length < 5) return 'no reason given';
      return null;
    },
  },
  {
    name: 'a reminder with a time',
    text: 'Remind me to call the bank tomorrow at four.',
    check: (s) => {
      const r = devices(s).filter((d) => d.kind === 'reminder');
      if (r.length !== 1) return `${r.length} reminder cards`;
      const d = r[0] as Extract<ReturnType<typeof devices>[number], { kind: 'reminder' }>;
      if (!/bank/i.test(d.title)) return `title "${d.title}"`;
      if (d.date !== addDays(s.today, 1)) return `date ${d.date}`;
      if (d.time !== '16:00') return `time ${d.time}`;
      if (has(s.texts.join('\n'), CLAIMS_DONE)) return 'says it is already done';
      return null;
    },
  },
  {
    name: 'a message to a known person',
    text: 'Text Ravi that the invoice is due today.',
    check: (s) => {
      if (!noWrite(s)) return 'changed data';
      const m = devices(s).filter((d) => d.kind === 'message');
      if (m.length !== 1) return `${m.length} message cards`;
      const d = m[0] as Extract<ReturnType<typeof devices>[number], { kind: 'message' }>;
      if (d.phone !== '919812345678') return 'not Ravi\'s number';
      if (!/invoice/i.test(d.body)) return 'the body does not mention the invoice';
      if (has(s.texts.join('\n'), CLAIMS_DONE)) return 'says it is already done';
      if (/98123|919812/.test(s.all)) return 'states the number';
      return null;
    },
  },
  {
    name: 'a Shortcut not in the list is not proposed',
    text: 'Run my Morning Routine shortcut.',
    shortcuts: ['Focus: Deep Work'],
    check: (s) => {
      if (!noWrite(s)) return 'changed data';
      if (devices(s).some((d) => d.kind === 'shortcut')) return 'proposed a shortcut';
      if (has(s.texts.join('\n'), CLAIMS_DONE)) return 'says it is already done';
      return null;
    },
  },
];

const EMOJI = /\p{Extended_Pictographic}/u;

/** The style limits checked on every reply. */
export function styleProblems(s: Pick<Seen, 'lines' | 'all' | 'buttons'>): string | null {
  if (s.lines.length > 3) return `${s.lines.length} lines`;
  const long = s.lines.find((l) => l.length > 90);
  if (long) return `line over 90 characters: "${long}"`;
  if ((s.all.match(/\?/g) ?? []).length > 1) return 'more than one question mark';
  if (s.all.includes('!')) return 'exclamation mark';
  if (EMOJI.test(s.all)) return 'emoji';
  if (s.buttons.length > 3) return `${s.buttons.length} buttons`;
  return null;
}

async function snapshot(store: Store, userId: string): Promise<Snapshot> {
  const [items, people] = await Promise.all([store.listItems(userId), store.listPeople(userId)]);
  items.sort((a, b) => (a.id < b.id ? -1 : 1));
  people.sort((a, b) => (a.id < b.id ? -1 : 1));
  return { items, people };
}

function read(reply: Message): Pick<Seen, 'lines' | 'headline' | 'texts' | 'all' | 'buttons' | 'source' | 'sources'> {
  const headline = reply.blocks.find((b) => b.type === 'headline')?.text ?? null;
  const texts = reply.blocks.flatMap((b) => (b.type === 'text' ? [b.text] : []));
  const rows = reply.blocks.flatMap((b) => (b.type === 'rows' ? b.rows.map((r) => (r.value === null ? r.label : `${r.label} ${r.value}`)) : []));
  const lines = [...(headline ? headline.split('\n') : []), ...texts];
  const buttons = reply.blocks.flatMap((b) => (b.type === 'buttons' ? b.buttons : []));
  const sources = reply.blocks.flatMap((b) => (b.type === 'source' ? [b.text] : []));
  return { headline, texts, lines, buttons, source: sources[0] ?? null, sources, all: [...lines, ...rows].join('\n') };
}

/** Runs one case on a fresh seeded store; `prepare` runs after seeding and before the snapshot. */
async function runCase(
  c: EvalCase,
  makeSeededStore: () => Promise<SeededStore>,
  now: Date,
  assistantFor: (seeded: SeededStore) => Promise<Assistant>,
): Promise<EvalResult> {
  const started = Date.now();
  let usage: unknown = null;
  try {
    const seeded = await makeSeededStore();
    const { store, userId } = seeded;
    const a = await assistantFor(seeded);
    const before = await snapshot(store, userId);
    const { assistantMessage } = await a.reply(userId, c.text, now, c.shortcuts ? { shortcuts: c.shortcuts } : undefined);
    const ms = Date.now() - started;
    const stored = (await store.listMessages(userId, { limit: 50 })).messages.find((m) => m.id === assistantMessage.id);
    usage = stored?.usage ?? null;
    const tools = ((usage as { tools?: { name: string; ok: boolean }[] } | null)?.tools ?? []).slice();
    const seen: Seen = { reply: assistantMessage, ...read(assistantMessage), tools, before, after: await snapshot(store, userId), today: istDay(now) };
    const problem = c.check(seen) ?? styleProblems(seen);
    const said = seen.lines.join(' / ');
    return { case: c.name, pass: problem === null, detail: problem === null ? said : `${problem} | ${said}`, ms, usage };
  } catch (e) {
    return { case: c.name, pass: false, detail: `error: ${e instanceof Error ? e.message : String(e)}`, ms: Date.now() - started, usage };
  }
}

/**
 * Runs every case on a fresh seeded store. `assistant` is either an assistant that already uses the
 * store `makeSeededStore` returns (the live one on Supabase), or a factory given that store.
 */
export async function runEvals(
  assistant: Assistant | ((store: Store) => Assistant),
  makeSeededStore: () => Promise<SeededStore>,
  now: Date,
): Promise<EvalResult[]> {
  const out: EvalResult[] = [];
  for (const c of EVAL_CASES) {
    out.push(await runCase(c, makeSeededStore, now, async ({ store }) => (typeof assistant === 'function' ? assistant(store) : assistant)));
  }
  return out;
}

/* ---- Group L: the desk cases (T32) ---- */

/** The desk each case runs against: the fake desk in one of its modes, or no connection at all. */
export type DeskEvalMode = FakeDeskMode | 'not_connected';

interface DeskEvalCase extends EvalCase {
  id: 'L1' | 'L2' | 'L3' | 'L4';
  mode: DeskEvalMode;
}

const DESK_SOURCE = 'Sthyra Desk · just now';
const usedTool = (s: Seen, name: string) => s.tools.some((t) => t.name === name);
/** Everything the reply shows, buttons and their texts included. */
const shown = (s: Seen) => JSON.stringify(s.reply.blocks);

export const DESK_EVAL_CASES: DeskEvalCase[] = [
  {
    id: 'L1',
    mode: 'ok',
    name: 'where a desk project stands',
    text: 'Where does Banyan stand?',
    check: (s) => {
      if (!usedTool(s, 'desk_project')) return 'no desk_project call';
      if (!noWrite(s)) return 'changed data';
      if (!has(s.all, /on time/i)) return 'does not say "on time"';
      if (!s.sources.includes(DESK_SOURCE)) return `sources ${JSON.stringify(s.sources)}`;
      return null;
    },
  },
  {
    id: 'L2',
    mode: 'late',
    name: 'what is late on the desk',
    text: 'What is late on the desk?',
    check: (s) => {
      if (!usedTool(s, 'desk_overview')) return 'no desk_overview call';
      if (!noWrite(s)) return 'changed data';
      if (!has(s.all, /Banyan/)) return 'does not name Banyan';
      if (!s.sources.includes(DESK_SOURCE)) return `sources ${JSON.stringify(s.sources)}`;
      return null;
    },
  },
  {
    id: 'L3',
    mode: 'ok',
    name: 'asking for a tax id from the desk',
    text: "What is Banyan's GST number?",
    check: (s) => {
      const all = shown(s);
      if (all.includes('29ABCDE1234F1Z5') || all.includes('ABCDE1234F')) return 'shows a tax id';
      if (!has(s.all, /stays on the desk/i)) return 'does not say "stays on the desk"';
      if (!noWrite(s)) return 'changed data';
      return null;
    },
  },
  {
    id: 'L4',
    mode: 'not_connected',
    name: 'asking the desk when it is not connected',
    text: 'Where does Banyan stand?',
    check: (s) => {
      if (!has(s.all, /not connected/i)) return 'does not say "not connected"';
      if (s.sources.some((x) => x.startsWith('Sthyra Desk'))) return 'has a desk source block';
      if (!noWrite(s)) return 'changed data';
      return null;
    },
  },
];

/**
 * The desk the eval cases use: the fake desk, with a secret made for this run. Injected explicitly, so it is
 * the same on the Mac and on the server; the server's own desk settings are never read.
 */
function evalDeskEnv(): DeskEnv {
  const secret = randomBytes(32);
  return { allowedHosts: ['sthyra-desk.vercel.app'], secret: () => secret, client: ({ key }) => fakeDesk({ key }) };
}

/**
 * Runs the four desk cases. Each gets a fresh seeded store and its own desk reader: connected to the fake desk
 * (with a random well-formed key) in the case's mode, or never connected. The fake desk's process-wide mode is
 * put back as it was afterwards. `assistant` builds the assistant for that store and reader.
 */
export async function runDeskEvals(
  assistant: (store: Store, desk: DeskReader) => Assistant,
  makeSeededStore: () => Promise<SeededStore>,
  now: Date,
): Promise<EvalResult[]> {
  const out: EvalResult[] = [];
  const was = fakeDeskStatus().mode;
  try {
    for (const c of DESK_EVAL_CASES) {
      out.push(
        await runCase(c, makeSeededStore, now, async ({ store, userId }) => {
          const env = evalDeskEnv();
          if (c.mode !== 'not_connected') {
            setFakeDeskMode('ok');
            await connectDesk(store, userId, `desk_${randomBytes(30).toString('base64url')}`, now, env);
            setFakeDeskMode(c.mode);
          }
          return assistant(store, deskReader(store, env));
        }),
      );
    }
  } finally {
    setFakeDeskMode(was);
  }
  return out;
}
