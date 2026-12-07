import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { DeskCard, DeskDigest } from '../../../lib/contract/desk';
import { State } from '../../../lib/contract';
import { DeskError } from '../../../lib/desk/errors';
import { toDigest } from '../../../lib/desk/digest';
import { deskSuggestions, findSuggestion } from '../../../lib/desk/suggest';
import { ageLabel, clip, deskCard } from '../../../lib/desk/card';
import {
  parseClients, parseDeliverables, parseOverview, parseProject, parseProjects, parseRoot,
} from '../../../lib/desk/shape';

const fx = (name: string): unknown =>
  JSON.parse(readFileSync(new URL(`../../../../contract/fixtures/${name}`, import.meta.url), 'utf8'));
const desk = (name: string) => fx(`desk/${name}`);

const NOW = new Date('2026-12-07T02:30:00Z');
const TODAY = '2026-12-07';
const NONE: ReadonlySet<string> = new Set();

const okDigest = toDigest(desk('overview.json'), desk('deliverables.json'));
const lateDigest = toDigest(desk('overview.late.json'), desk('deliverables.json'));
const card = (over: Partial<Parameters<typeof deskCard>[0]> = {}) =>
  deskCard({
    connection: { status: 'ok', digest: okDigest, digestAt: NOW },
    promptDismissed: false,
    handledRefs: NONE,
    today: TODAY,
    now: NOW,
    ...over,
  });

describe('errors', () => {
  it('uses the fixed sentence for each code', () => {
    expect(new DeskError('bad_code').message).toBe('That is not a desk code.');
    expect(new DeskError('bad_address').message).toBe('That code points somewhere else. Not connected.');
    expect(new DeskError('desk_key_off').message).toBe('That key is switched off. Make a new one in the desk.');
    expect(new DeskError('desk_busy', 120).message).toBe('The desk is busy. Try again in a few minutes.');
    expect(new DeskError('desk_unreachable').message).toBe('The desk did not answer. Try again.');
    expect(new DeskError('desk_not_ready').message).toBe('The desk connection is not set up yet.');
    expect(new DeskError('desk_not_connected').message).toBe('The desk is not connected.');
    expect(new DeskError('not_found').message).toBe('Not on the desk.');
  });
  it('carries code and retryInS', () => {
    const e = new DeskError('desk_busy', 120);
    expect(e).toBeInstanceOf(Error);
    expect(e.code).toBe('desk_busy');
    expect(e.retryInS).toBe(120);
    expect(new DeskError('not_found').retryInS).toBeUndefined();
  });
});

describe('shape parsers', () => {
  it('accept every printed example', () => {
    expect(parseRoot(desk('root.json')).version).toBe(1);
    expect(parseOverview(desk('overview.json')).counts.projects).toBe(4);
    expect(parseOverview(desk('overview.late.json')).deadlines.late).toHaveLength(1);
    expect(parseDeliverables(desk('deliverables.json')).items).toHaveLength(1);
    expect(parseProjects(desk('projects.json')).items[0]?.code).toBe('STH-26-015');
    expect(parseProject(desk('project.STH-26-015.json')).client?.contacts?.[0]?.name).toBe('Priya Menon');
    expect(parseClients(desk('clients.json')).items[0]?.project_codes).toEqual(['STH-26-015']);
  });
  it('drop unknown keys instead of failing', () => {
    const o = parseOverview(desk('overview.json')) as Record<string, unknown>;
    expect(o['today']).toBe('2026-12-07');
    expect(parseClients(desk('clients.json')).items[0]).not.toHaveProperty('gstin');
    const c = parseClients(desk('clients.json')).items[0]?.contacts[0] as Record<string, unknown>;
    expect(c).not.toHaveProperty('email');
  });
  it('throw desk_unreachable on a mismatch', () => {
    for (const run of [
      () => parseRoot({ version: 2 }),
      () => parseOverview({ today: TODAY }),
      () => parseDeliverables(null),
      () => parseProjects({ items: [{ code: 1 }] }),
      () => parseProject('x'),
      () => parseClients({}),
    ]) {
      try {
        run();
        expect.unreachable();
      } catch (e) {
        expect(e).toBeInstanceOf(DeskError);
        expect((e as DeskError).code).toBe('desk_unreachable');
      }
    }
  });
});

describe('toDigest', () => {
  it('keeps counts, projects, deadlines and replies due', () => {
    expect(okDigest).toEqual({
      counts: { projects: 4, on_time: 3, late: 1, waiting_on_client: 2, changes_open: 3, invoices_to_chase: 1 },
      projects: [{ code: 'STH-26-015', name: 'The Banyan Residences', client_name: 'Banyan Developers', late: false, late_days: 0, delivery: '30 Dec 2026' }],
      deadlines: {
        late: [],
        week: [{ project_code: 'STH-26-015', project_name: 'The Banyan Residences', name: 'Still renders', due_on: '2026-12-11', words: 'In 4 days' }],
      },
      replies_due: [{ deliverable_id: 'd1', project_code: 'STH-26-015', kind: 'Still renders', reply_due_on: '2026-12-09' }],
    });
    expect(() => DeskDigest.parse(okDigest)).not.toThrow();
  });
  it('carries no money, contacts or tax ids', () => {
    for (const d of [okDigest, lateDigest]) {
      const s = JSON.stringify(d).toLowerCase();
      for (const word of ['gstin', 'phone', 'email', 'amount', '29abcde1234f1z5', 'priya']) expect(s).not.toContain(word);
    }
  });
  it('leaves out answered, unshared and undated deliverables', () => {
    const base = { id: 'x', project_code: 'P', kind: 'K', status: 'with_client', reply_due_on: '2026-12-01', client_replied_on: null };
    const items = [
      base,
      { ...base, id: 'a', client_replied_on: '2026-12-02' },
      { ...base, id: 'b', status: 'approved' },
      { ...base, id: 'c', reply_due_on: null },
    ];
    expect(toDigest(desk('overview.json'), { items }).replies_due.map((r) => r.deliverable_id)).toEqual(['x']);
  });
  it('caps lists at 50, 20, 20 and 20', () => {
    const o = desk('overview.json') as any;
    const p = o.projects[0];
    const dl = o.deadlines.week[0];
    const big = {
      ...o,
      projects: Array.from({ length: 60 }, () => p),
      deadlines: { late: Array.from({ length: 25 }, () => dl), week: Array.from({ length: 25 }, () => dl) },
    };
    const d0 = (desk('deliverables.json') as any).items[0];
    const out = toDigest(big, { items: Array.from({ length: 25 }, () => d0) });
    expect([out.projects.length, out.deadlines.late.length, out.deadlines.week.length, out.replies_due.length]).toEqual([50, 20, 20, 20]);
  });
  it('throws desk_unreachable on a bad answer', () => {
    expect(() => toDigest({}, desk('deliverables.json'))).toThrow(DeskError);
  });
});

describe('clip and ageLabel', () => {
  it('clips to n characters with an ellipsis', () => {
    expect(clip('abcd', 4)).toBe('abcd');
    expect(clip('abcde', 4)).toBe('abc…');
    expect(clip('', 4)).toBe('');
  });
  it('labels ages', () => {
    const cases: [number, string][] = [
      [0, 'just now'], [119_000, 'just now'], [120_000, '2 min ago'], [59 * 60_000, '59 min ago'],
      [60 * 60_000, '1 h ago'], [23 * 3_600_000, '23 h ago'], [24 * 3_600_000, '1 d ago'], [50 * 3_600_000, '2 d ago'],
      [-5000, 'just now'],
    ];
    for (const [ms, label] of cases) expect(ageLabel(ms)).toBe(label);
  });
});

describe('deskCard', () => {
  it('mode ok: both lines, four stats, one row, source', () => {
    const c = card()!;
    expect(c.label).toBe('Your desk');
    expect(c.connected).toBe(true);
    expect(c.status).toBe('ok');
    expect(c.line_accent).toBe('One project late.');
    expect(c.line_rest).toBe('Two wait on a client.');
    expect(c.stats).toEqual([
      { value: '4', label: 'Projects', accent: false },
      { value: '1', label: 'Late', accent: true },
      { value: '3', label: 'Changes open', accent: false },
      { value: '1', label: 'Invoices to chase', accent: true },
    ]);
    expect(c.rows).toEqual([{ label: 'The Banyan Residences', value: 'Still renders · In 4 days', accent: false }]);
    expect(c.more_label).toBeNull();
    expect(c.suggestions).toEqual([]);
    expect(c.source).toBe('Sthyra Desk · just now');
    expect(c.connect_label).toBeNull();
    expect(c.buttons).toEqual([]);
    expect(() => DeskCard.parse(c)).not.toThrow();
  });
  it('matches state.desk.json and leaves state.design.json alone', () => {
    const s = fx('state.desk.json') as any;
    expect(s.brief.desk).toEqual(card());
    expect(() => State.parse(s)).not.toThrow();
    const { desk: _desk, ...rest } = s.brief;
    expect(rest).toEqual((fx('state.design.json') as any).brief);
  });
  it('mode late: late row first, then the week row', () => {
    const c = card({ connection: { status: 'ok', digest: lateDigest, digestAt: NOW } })!;
    expect(c.rows).toEqual([
      { label: 'The Banyan Residences', value: 'Concept sign-off · 3 days late', accent: true },
      { label: 'The Banyan Residences', value: 'Still renders · In 4 days', accent: false },
    ]);
  });
  it('no connection, prompt not dismissed', () => {
    const c = card({ connection: null })!;
    expect(c).toEqual({
      connected: false, status: 'none', label: 'Your desk', line_accent: '',
      line_rest: "Scan the desk's code once. Late work and deadlines show here.",
      stats: [], rows: [], more_label: null, suggestions: [], source: null, connect_label: 'Connect',
      buttons: [{ id: 'desk:dismiss', label: 'Not now', style: 'outline', icon: null, action: { type: 'op', op: 'dismiss_desk_prompt', args: {} } }],
    });
    expect(() => DeskCard.parse(c)).not.toThrow();
  });
  it('no connection, prompt dismissed: no card', () => {
    expect(card({ connection: null, promptDismissed: true })).toBeNull();
  });
  it('key_off', () => {
    const c = card({ connection: { status: 'key_off', digest: okDigest, digestAt: NOW } })!;
    expect(c).toEqual({
      connected: true, status: 'key_off', label: 'Your desk', line_accent: 'The desk key is off.',
      line_rest: 'Make a new key and scan it.', stats: [], rows: [], more_label: null, suggestions: [],
      source: null, connect_label: 'Scan again', buttons: [],
    });
  });
  it('connected but no digest yet', () => {
    const c = card({ connection: { status: 'ok', digest: null, digestAt: null } })!;
    expect(c.status).toBe('ok');
    expect(c.line_accent).toBe('');
    expect(c.line_rest).toBe('The desk did not answer yet.');
    expect(c.stats).toEqual([]);
    expect(c.source).toBeNull();
    expect(c.connect_label).toBeNull();
  });
  it('line rules for late and waiting counts', () => {
    const withCounts = (k: Partial<DeskDigest['counts']>): DeskDigest => ({ ...okDigest, counts: { ...okDigest.counts, ...k } });
    const lines = (k: Partial<DeskDigest['counts']>) => {
      const c = card({ connection: { status: 'ok', digest: withCounts(k), digestAt: NOW } })!;
      return [c.line_accent, c.line_rest];
    };
    expect(lines({ late: 0, waiting_on_client: 0 })).toEqual(['', 'All on time.']);
    expect(lines({ late: 0, waiting_on_client: 0, projects: 0 })).toEqual(['', 'No projects yet.']);
    expect(lines({ late: 3, waiting_on_client: 0 })).toEqual(['Three projects late.', '']);
    expect(lines({ late: 0, waiting_on_client: 1 })).toEqual(['', 'One waits on a client.']);
    expect(lines({ late: 12, waiting_on_client: 11 })).toEqual(['12 projects late.', '11 wait on a client.']);
    const c = card({ connection: { status: 'ok', digest: withCounts({ late: 0, invoices_to_chase: 0 }), digestAt: NOW } })!;
    expect(c.stats[1]).toEqual({ value: '0', label: 'Late', accent: false });
    expect(c.stats[3]).toEqual({ value: '0', label: 'Invoices to chase', accent: false });
  });
  it('rows: first four, clipped, with "+n more"', () => {
    const dl = (i: number) => ({
      project_code: 'P', project_name: `Project name number ${i} that is long`, name: `Milestone name ${i} that is far too long`,
      due_on: '2026-12-10', words: 'In 3 days',
    });
    const digest: DeskDigest = { ...okDigest, deadlines: { late: [dl(1), dl(2)], week: [dl(3), dl(4), dl(5), dl(6)] } };
    const c = card({ connection: { status: 'ok', digest, digestAt: NOW } })!;
    expect(c.rows).toHaveLength(4);
    expect(c.rows.map((r) => r.accent)).toEqual([true, true, false, false]);
    expect(c.rows[0]).toEqual({ label: 'Project name number 1 t…', value: 'Milestone name 1 that is fa… · In 3 days', accent: true });
    expect(c.rows[0]!.label).toHaveLength(24);
    expect(c.more_label).toBe('+2 more');
  });
  it('source follows the digest age', () => {
    const at = new Date(NOW.getTime() - 4 * 60_000);
    expect(card({ connection: { status: 'ok', digest: okDigest, digestAt: at } })!.source).toBe('Sthyra Desk · 4 min ago');
    expect(card({ connection: { status: 'ok', digest: okDigest, digestAt: at.toISOString() } })!.source).toBe('Sthyra Desk · 4 min ago');
  });
  it('shows suggestions on the card', () => {
    const c = card({ today: '2026-12-09' })!;
    expect(c.suggestions.map((s) => s.ref)).toEqual(['reply:d1:2026-12-09']);
    expect(card({ today: '2026-12-09', handledRefs: new Set(['reply:d1:2026-12-09']) })!.suggestions).toEqual([]);
  });
});

describe('suggestions', () => {
  it('none on 2026-12-08', () => {
    expect(deskSuggestions(okDigest, '2026-12-08', NONE)).toEqual([]);
  });
  it('one on 2026-12-09, labelled Today', () => {
    const s = deskSuggestions(okDigest, '2026-12-09', NONE);
    expect(s).toEqual([
      {
        ref: 'reply:d1:2026-12-09', label: 'Chase', label_detail: 'Today', detail_accent: true,
        title: 'Banyan Developers · reply on still renders', sub: 'The Banyan Residences',
        buttons: [
          { id: 'desk:add:reply:d1:2026-12-09', label: 'Add', style: 'primary', icon: null, action: { type: 'op', op: 'desk_accept', args: { ref: 'reply:d1:2026-12-09' } } },
          { id: 'desk:skip:reply:d1:2026-12-09', label: 'Skip', style: 'outline', icon: null, action: { type: 'op', op: 'desk_skip', args: { ref: 'reply:d1:2026-12-09' } } },
        ],
      },
    ]);
  });
  it('"2 d late" on 2026-12-11', () => {
    expect(deskSuggestions(okDigest, '2026-12-11', NONE)[0]!.label_detail).toBe('2 d late');
  });
  it('none once the ref is handled', () => {
    expect(deskSuggestions(okDigest, '2026-12-11', new Set(['reply:d1:2026-12-09']))).toEqual([]);
  });
  it('late fixture gives the Decide suggestion', () => {
    const s = deskSuggestions(lateDigest, TODAY, NONE);
    expect(s).toHaveLength(1);
    expect(s[0]).toMatchObject({
      ref: 'late:STH-26-015:30 Dec 2026', label: 'Decide', label_detail: '3 d late', detail_accent: true,
      title: 'Move the delivery date for The Banyan Residences?', sub: 'Banyan Developers',
    });
    expect(s[0]!.buttons.map((b) => [b.label, b.style, (b.action as any).op])).toEqual([
      ['Add', 'primary', 'desk_accept'], ['Skip', 'outline', 'desk_skip'],
    ]);
  });
  it('orders replies by most overdue, then late projects by late_days, and caps at three', () => {
    const p = (code: string, late_days: number) => ({ code, name: `Name ${code}`, client_name: `Client ${code}`, late: true, late_days, delivery: '1 Jan 2027' });
    const digest: DeskDigest = {
      ...okDigest,
      projects: [p('A', 2), p('B', 9), p('C', 5)],
      replies_due: [
        { deliverable_id: 'r2', project_code: 'A', kind: 'Walkthrough', reply_due_on: '2026-12-05' },
        { deliverable_id: 'r1', project_code: 'B', kind: 'Still renders', reply_due_on: '2026-12-01' },
        { deliverable_id: 'r0', project_code: 'ZZ', kind: 'Unknown', reply_due_on: '2026-11-01' },
      ],
    };
    const s = deskSuggestions(digest, TODAY, NONE);
    expect(s.map((x) => x.ref)).toEqual(['reply:r1:2026-12-01', 'reply:r2:2026-12-05', 'late:B:1 Jan 2027']);
    expect(s[0]!.label_detail).toBe('6 d late');
    expect(deskSuggestions(digest, TODAY, new Set(['reply:r1:2026-12-01'])).map((x) => x.ref)).toEqual([
      'reply:r2:2026-12-05', 'late:B:1 Jan 2027', 'late:C:1 Jan 2027',
    ]);
  });
  it('clips a long project name in the Decide title', () => {
    const digest: DeskDigest = {
      ...okDigest,
      projects: [{ code: 'L', name: 'x'.repeat(100), client_name: 'C', late: true, late_days: 1, delivery: 'd' }],
    };
    expect(deskSuggestions(digest, TODAY, NONE)[0]!.title).toBe(`Move the delivery date for ${'x'.repeat(79)}…?`);
  });
});

describe('findSuggestion', () => {
  it('returns what desk_accept needs for a reply', () => {
    expect(findSuggestion(okDigest, '2026-12-09', 'reply:d1:2026-12-09')).toEqual({
      kind: 'reply', project_code: 'STH-26-015', deliverable_kind: 'Still renders', reply_due_on: '2026-12-09', client_name: 'Banyan Developers',
    });
  });
  it('returns the title for a late project', () => {
    expect(findSuggestion(lateDigest, TODAY, 'late:STH-26-015:30 Dec 2026')).toEqual({
      kind: 'late', title: 'Move the delivery date for The Banyan Residences?',
    });
  });
  it('returns null for a ref that is not current', () => {
    expect(findSuggestion(okDigest, '2026-12-08', 'reply:d1:2026-12-09')).toBeNull();
    expect(findSuggestion(okDigest, '2026-12-09', 'reply:nope:2026-12-09')).toBeNull();
    expect(findSuggestion(okDigest, '2026-12-09', '')).toBeNull();
  });
});
