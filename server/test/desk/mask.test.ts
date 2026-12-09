import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { deskCard, digestForModel, mask, MODEL_LIST_MAX, overviewForModel, projectForModel, toDigest } from '../../lib/desk';
import { line } from '../../lib/desk/model';

const fx = (name: string): any => JSON.parse(readFileSync(new URL(`../../lib/desk/fixtures/${name}`, import.meta.url), 'utf8'));

describe('mask', () => {
  it('replaces email-, phone- and tax-id-shaped text', () => {
    const cases: [string, string][] = [
      ['priya@banyan.example', '[email]'],
      ['Mail Priya.Menon+desk@banyan-dev.co.in today', 'Mail [email] today'],
      ['+91 98450 00000', '[phone]'],
      ['9845000000', '[phone]'],
      ['call 98450-00000.', 'call [phone].'],
      ['+91 (98450) 00000', '[phone]'],
      ['(080) 4123 4567', '[phone]'],
      ['984.500.0000', '[phone]'],
      ['+44 20 7946 0958 office', '[phone] office'],
      ['123456789012345', '[phone]'],
      ['1234567890123456', '[phone]'],
      ['Bengaluru 560001 9845012345', 'Bengaluru [phone]'],
      ['9845012345 9845054321', '[phone]'],
      ['call 9845012345 or 9845054321', 'call [phone] or [phone]'],
      ['GSTIN 29ABCDE1234F1Z5 on file', 'GSTIN [tax id] on file'],
      ['PAN ABCDE1234F', 'PAN [tax id]'],
      ['pan abcde1234f', 'pan [tax id]'],
    ];
    for (const [input, out] of cases) expect(mask(input), input).toBe(out);
  });

  it('leaves dates, amounts, short numbers and project codes alone', () => {
    for (const s of [
      '2026-12-07', '07/12/2026', '12,50,000', '₹ 4500000', '1250000.50', 'TULA-0042', 'STH-26-015', 'Round 2 of 3',
      'Due 2026-12-07 10:30', 'Invoice 4 of 12, 360000', '12 views, 8 done', 'Pay ₹ 12,50,000 by 2026-12-31',
      '123456789', '2026-12-07 2026-12-14', 'ABCDE1234FG', 'XABCDE1234F', '29ABCDE1234F1Z5X', 'Tower 4, flat 1203',
    ]) {
      expect(mask(s), s).toBe(s);
    }
  });

  it('one string with an email, a phone and an amount', () => {
    expect(mask('Send ₹ 12,50,000 invoice to priya@banyan.example or call +91 98450 00000 before 2026-12-09'))
      .toBe('Send ₹ 12,50,000 invoice to [email] or call [phone] before 2026-12-09');
  });
});

/**
 * The quickest of up to five runs, in ms. A busy machine (other builds, a laptop that slept) only ever adds time
 * to a run, so the quickest is the nearest to what the code costs. Stops once a run is under `enough`, and after
 * three seconds in all, so a mask that has gone slow fails soon instead of being run five times.
 */
function quickest(run: () => void, enough = 0): number {
  const start = performance.now();
  let best = Infinity;
  for (let i = 0; i < 5 && best >= enough && performance.now() - start < 3000; i++) {
    const t = performance.now();
    run();
    best = Math.min(best, performance.now() - t);
  }
  return best;
}

/**
 * What a long note may take: 250 ms on a quiet machine. The patterns only ever see the first 2,000 characters, so
 * a note of that length is the most the mask can cost; on a machine too busy to do that in 8 ms the limit grows
 * with it (30 times that note). A mask that ran over the whole note would take 10,000 times as long for 100 times
 * the length (the email pattern rescans a run of letters from every start), far past either limit.
 */
function limit(): number {
  const cut = 'a'.repeat(2_000);
  return Math.max(250, 30 * quickest(() => line(cut)));
}

describe('line', () => {
  it('a 200,000-letter note with no @ comes back well under a second', () => {
    const note = 'a'.repeat(200_000);
    expect(line(note)).toBe(`${'a'.repeat(119)}…`);
    const most = limit();
    expect(quickest(() => line(note), most)).toBeLessThan(most);
  });
  it('a long run of digits and separators is just as quick', () => {
    const digits = '9 '.repeat(100_000);
    const dotted = `${'a.'.repeat(100_000)}@x`;
    expect(line(digits)).toBe('[phone]');
    expect(line(dotted).length).toBe(120);
    const most = limit();
    expect(quickest(() => { line(digits); line(dotted); }, most)).toBeLessThan(most);
  });
  it('masks before the clip: a contact across character 120 is masked, not cut', () => {
    const out = line(`${'x'.repeat(110)} priya@banyan.example and +91 98450 00000 ${'y'.repeat(3000)}`);
    expect(out).toBe(`${'x'.repeat(110)} [email] …`);
    expect(out).not.toContain('priya');
    expect(out).not.toContain('@');
  });
});

describe('what the model sees of the desk', () => {
  it('a project: free text is masked before it is cut to 120 characters', () => {
    const raw = fx('project.STH-26-015.json');
    raw.tasks = [{ title: 'Ask priya@banyan.example for the plans, ₹ 12,50,000 advance, +91 98450 00000', status: 'todo', due_on: '2026-12-10', note: `GSTIN 29ABCDE1234F1Z5 ${'x'.repeat(200)} 9845000000`, assignee_name: 'Kabir Sethi' }];
    raw.name = `${'n'.repeat(110)} a@b.example`;
    const p = projectForModel(raw);
    const text = JSON.stringify(p);
    expect(p.open_tasks[0]!.title).toBe('Ask [email] for the plans, ₹ 12,50,000 advance, [phone]');
    expect(p.open_tasks[0]!.note!.startsWith('GSTIN [tax id] ')).toBe(true);
    expect(p.open_tasks[0]!.note!.length).toBe(120);
    expect(p.name).toBe(`${'n'.repeat(110)} [email]`);
    for (const s of ['priya@banyan.example', '98450', '29ABCDE1234F1Z5', 'a@b.example']) expect(text).not.toContain(s);
    expect(p.code).toBe('STH-26-015');
    expect(p.open_tasks[0]!.due_on).toBe('2026-12-10');
  });

  it('every list the model sees holds at most 20 entries', () => {
    expect(MODEL_LIST_MAX).toBe(20);
    const raw = fx('project.STH-26-015.json');
    const many = <T>(x: T): T[] => Array.from({ length: 35 }, () => structuredClone(x));
    raw.tasks = Array.from({ length: 35 }, (_, i) => ({ title: `T${i}`, status: 'todo', due_on: '2026-12-10', note: null, assignee_name: null }));
    raw.invoices = many(raw.invoices[0]);
    raw.deliverables = many(raw.deliverables[0]);
    raw.milestones = many(raw.milestones[0]);
    raw.team = many({ user_name: 'Kabir Sethi', role: 'artist' });
    raw.client.contacts = many(raw.client.contacts[0]);
    const p = projectForModel(raw);
    for (const list of [p.open_tasks, p.invoices, p.deliverables, p.milestones, p.team, p.contacts]) expect(list).toHaveLength(20);

    const o = fx('overview.json');
    o.projects = many(o.projects[0]);
    o.deadlines.late = many(o.deadlines.week[0]);
    o.deadlines.week = many(o.deadlines.week[0]);
    o.deadlines.next = many(o.deadlines.week[0]);
    const v = overviewForModel(o);
    for (const list of [v.projects, v.late, v.this_week, v.next_week]) expect(list).toHaveLength(20);
  });

  it('the overview and the digest view are masked too; the desk card the app shows is not the model view and is unchanged', () => {
    const o = fx('overview.json');
    o.deadlines.week[0].name = 'Call +91 98450 00000';
    o.projects[0].waiting = 'priya@banyan.example';
    const v = overviewForModel(o);
    expect(v.this_week[0]!.name).toBe('Call [phone]');
    expect(v.projects[0]!.waiting).toBe('[email]');
    const digest = toDigest(o, fx('deliverables.json'));
    expect(digestForModel(digest, 'just now').this_week[0]!.name).toBe('Call [phone]');
    const card = deskCard({
      connection: { status: 'ok', digest, digestAt: '2026-12-07T02:30:00.000Z' },
      promptDismissed: false,
      handledRefs: new Set(),
      today: '2026-12-07',
      now: new Date('2026-12-07T02:30:00.000Z'),
    })!;
    expect(card.rows[0]!.value).toContain('Call +91 98450');
  });
});
