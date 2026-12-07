import { describe, expect, it } from 'vitest';
import {
  addDays, ageLabel, briefSummary, chaseText, dateLabel, dayCard, daysBetween, dueLabel, durationLabel,
  freeLabel, greeting, istDay, istMinutes, lowerFirst, normalizePhone, numberWord, pushBrief, pushClose,
  short, sourceLabel, timeLabel, waLink,
} from '../../lib/rules';

const NOW = new Date('2026-12-07T02:30:00Z'); // Mon 08:00 IST
const TODAY = '2026-12-07';
const WINDOW = { start_min: 480, end_min: 1200 };
const BLOCKS = [
  { start_min: 480, end_min: 540 }, { start_min: 580, end_min: 780 },
  { start_min: 810, end_min: 1020 }, { start_min: 1050, end_min: 1200 },
];
const ITEMS = [
  { id: 'item-final-cut', title: 'Approve the final cut', short_title: 'Final cut', est_minutes: 60, slot: 1, status: 'open' },
  { id: 'item-client-contract', title: 'Sign the client contract', short_title: 'Client contract', est_minutes: 30, slot: 2, status: 'open' },
  { id: 'item-bank-call', title: 'Bank call about the loan', short_title: 'Bank call', est_minutes: 90, slot: 3, status: 'open' },
];

describe('time', () => {
  it('istDay and istMinutes cross midnight correctly', () => {
    expect(istDay(NOW)).toBe(TODAY);
    expect(istMinutes(NOW)).toBe(480);
    expect(istDay(new Date('2026-12-06T18:30:00Z'))).toBe('2026-12-07');
    expect(istDay(new Date('2026-12-06T18:29:00Z'))).toBe('2026-12-06');
    expect(istMinutes(new Date('2026-12-06T18:29:00Z'))).toBe(1439);
  });
  it('addDays and daysBetween', () => {
    expect(addDays(TODAY, 1)).toBe('2026-12-08');
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays(TODAY, -7)).toBe('2026-11-30');
    expect(daysBetween('2026-12-04', TODAY)).toBe(3);
    expect(daysBetween(TODAY, '2026-12-04')).toBe(-3);
    expect(daysBetween('2026-11-28', '2026-12-03')).toBe(5);
  });
  it('labels', () => {
    expect(dateLabel(TODAY)).toBe('Mon · 7 Dec');
    expect(timeLabel(NOW)).toBe('Mon · 08:00');
    expect(timeLabel(new Date('2026-12-07T05:12:00Z'))).toBe('Mon · 10:42');
  });
  it('greeting bands', () => {
    const at = (iso: string) => greeting(new Date(iso), 'Aasish');
    expect(greeting(NOW, 'Aasish')).toBe('Good morning, Aasish');
    expect(at('2026-12-06T22:30:00Z')).toBe('Good morning, Aasish'); // 04:00
    expect(at('2026-12-06T22:29:00Z')).toBe('Good evening, Aasish'); // 03:59
    expect(at('2026-12-07T06:29:00Z')).toBe('Good morning, Aasish'); // 11:59
    expect(at('2026-12-07T06:30:00Z')).toBe('Good afternoon, Aasish'); // 12:00
    expect(at('2026-12-07T11:29:00Z')).toBe('Good afternoon, Aasish'); // 16:59
    expect(at('2026-12-07T11:30:00Z')).toBe('Good evening, Aasish'); // 17:00
    expect(greeting(NOW, '')).toBe('Good morning');
  });
});

describe('labels and words', () => {
  it('numberWord', () => {
    expect(numberWord(1)).toBe('One');
    expect(numberWord(3)).toBe('Three');
    expect(numberWord(10)).toBe('Ten');
    expect(numberWord(11)).toBe('11');
    expect(numberWord(0)).toBe('0');
  });
  it('durationLabel and freeLabel', () => {
    expect(durationLabel(30)).toBe('30 min');
    expect(durationLabel(180)).toBe('3 h');
    expect(durationLabel(90)).toBe('1 h 30 min');
    expect(freeLabel(40)).toBe('40 m');
    expect(freeLabel(120)).toBe('2 h');
    expect(freeLabel(100)).toBe('1 h 40 m');
  });
  it('lowerFirst', () => {
    expect(lowerFirst('Client invoice')).toBe('client invoice');
    expect(lowerFirst('PDF report')).toBe('PDF report');
    expect(lowerFirst('Bank call')).toBe('bank call');
    expect(lowerFirst('A')).toBe('a');
  });
  it('short', () => {
    expect(short({ title: 'Bank call about the loan', short_title: 'Bank call' })).toBe('Bank call');
    expect(short({ title: 'Bank call about the loan', short_title: null })).toBe('Bank call about the loan');
    expect(short({ title: 'A very long title that goes on and on' })).toBe('A very long title that …');
    expect(short({ title: 'A very long title that goes on and on' }).length).toBe(24);
  });
  it('dueLabel', () => {
    expect(dueLabel('2026-12-04', TODAY)).toEqual({ text: '3 d late', accent: true });
    expect(dueLabel(TODAY, TODAY)).toEqual({ text: 'Today', accent: true });
    expect(dueLabel('2026-12-10', TODAY)).toEqual({ text: 'Thu', accent: false });
    expect(dueLabel('2026-12-13', TODAY)).toEqual({ text: 'Sun', accent: false });
    expect(dueLabel('2026-12-14', TODAY)).toEqual({ text: '14 Dec', accent: false });
    expect(dueLabel('2026-12-12', TODAY)).toEqual({ text: 'Sat', accent: false });
  });
  it('ageLabel by IST day', () => {
    expect(ageLabel(new Date('2026-12-04T10:00:00Z'), TODAY)).toEqual({ text: '3 days', accent: true });
    expect(ageLabel(new Date('2026-12-06T10:00:00Z'), TODAY)).toEqual({ text: '1 day', accent: false });
    expect(ageLabel(new Date('2026-12-06T19:00:00Z'), TODAY)).toEqual({ text: 'Today', accent: false });
    expect(ageLabel(new Date('2026-12-05T10:00:00Z'), TODAY)).toEqual({ text: '2 days', accent: true });
  });
});

describe('brief summary', () => {
  it('design seed', () => {
    const r = briefSummary({ decides: 2, chases: 1, choices: 0 });
    expect(r.count).toBe(3);
    expect(r.caption).toBe('need you\ntoday');
    expect(r.summary).toBe('Two wait on your yes. One to chase.');
  });
  it('singular, choices and empty', () => {
    expect(briefSummary({ decides: 1, chases: 0, choices: 0 })).toEqual({ count: 1, caption: 'needs you\ntoday', summary: 'One waits on your yes.' });
    expect(briefSummary({ decides: 0, chases: 3, choices: 1 }).summary).toBe('Three to chase. One slipped three times.');
    expect(briefSummary({ decides: 0, chases: 0, choices: 2 }).summary).toBe('Two slipped three times.');
    expect(briefSummary({ decides: 0, chases: 0, choices: 0 })).toEqual({ count: 0, caption: 'need you\ntoday', summary: 'Nothing waits on you.' });
  });
});

describe('phone, chase text, links', () => {
  it('normalizePhone', () => {
    expect(normalizePhone('98123 45678')).toBe('919812345678');
    expect(normalizePhone('09812345678')).toBe('919812345678');
    expect(normalizePhone('+44 20 7946 0958')).toBe('442079460958');
    expect(normalizePhone('+9876543210')).toBe('9876543210');
    expect(normalizePhone('919812345678')).toBe('919812345678');
    expect(normalizePhone('12345678')).toBe('12345678');
  });
  it('normalizePhone rejects with code bad_phone', () => {
    for (const bad of ['', 'abc', '1234567', '1234567890123456', '+12']) {
      let err: any;
      try { normalizePhone(bad); } catch (e) { err = e; }
      expect(err?.code, bad).toBe('bad_phone');
    }
  });
  it('chaseText', () => {
    expect(chaseText({ personName: 'Ravi', title: 'Client invoice', due: TODAY, today: TODAY })).toBe(
      'Hi Ravi, a quick reminder on the client invoice. It is due today. Can you send it across?');
    expect(chaseText({ personName: 'Ravi Kumar', title: 'Client invoice', due: '2026-12-03', today: TODAY })).toBe(
      'Hi Ravi, the client invoice was due on Thu 3 Dec. Can you send it today?');
    expect(chaseText({ personName: 'Ravi', title: 'Site photos', due: '2026-12-10', today: TODAY })).toBe(
      'Hi Ravi, checking in on the site photos, due Thu 10 Dec. Is it on track?');
  });
  it('waLink', () => {
    const t = 'Hi Ravi, a quick reminder on the client invoice. It is due today. Can you send it across?';
    expect(waLink('919812345678', t)).toBe(
      'https://wa.me/919812345678?text=Hi%20Ravi%2C%20a%20quick%20reminder%20on%20the%20client%20invoice.%20It%20is%20due%20today.%20Can%20you%20send%20it%20across%3F');
    expect(waLink(null, 'Hi there')).toBe('https://wa.me/?text=Hi%20there');
  });
});

describe('sourceLabel', () => {
  const d = (s: string) => new Date(`${s}T06:00:00Z`);
  it('joins dates', () => {
    expect(sourceLabel([d('2026-12-03')], false)).toBe('Your messages · 3 Dec');
    expect(sourceLabel([d('2026-12-05'), d('2026-12-03')], false)).toBe('Your messages · 3 and 5 Dec');
    expect(sourceLabel([d('2026-12-06'), d('2026-12-03'), d('2026-12-05'), d('2026-12-05')], false)).toBe('Your messages · 3, 5 and 6 Dec');
    expect(sourceLabel([d('2026-12-03'), d('2026-11-28')], true)).toBe('Connector · 28 Nov and 3 Dec');
  });
  it('uses IST dates', () => {
    expect(sourceLabel([new Date('2026-12-02T19:00:00Z')], false)).toBe('Your messages · 3 Dec');
  });
});

describe('dayCard', () => {
  const base = { now: NOW, window: WINDOW, blocks: BLOCKS, todayItems: ITEMS, dismissed: false };
  it('matches the design seed', () => {
    const c = dayCard(base);
    expect(c.calendar_known).toBe(true);
    expect(c.free_minutes).toBe(100);
    expect(c.free_label).toBe('1 h 40 m');
    expect(c.segments).toEqual([
      { minutes: 60, free: false }, { minutes: 40, free: true }, { minutes: 200, free: false },
      { minutes: 30, free: true }, { minutes: 210, free: false }, { minutes: 30, free: true }, { minutes: 150, free: false },
    ]);
    expect(c.segments.reduce((n, s) => n + s.minutes, 0)).toBe(720);
    expect(c.tick_labels).toEqual(['8', '12', '4', '8']);
    expect(c.needed_minutes).toBe(180);
    expect(c.line_accent).toBe('Three need 3 h.');
    expect(c.line_rest).toBe('Move the bank call?');
    expect(c.buttons.map((b) => b.id)).toEqual(['day:move:item-bank-call', 'day:keep']);
    expect(c.buttons[0]).toMatchObject({ label: 'Move it', style: 'primary', icon: null,
      action: { type: 'op', op: 'schedule', args: { item_id: 'item-bank-call', day: 'tomorrow' } } });
    expect(c.buttons[1]).toMatchObject({ label: 'Keep', style: 'outline',
      action: { type: 'op', op: 'dismiss_suggestion', args: {} } });
  });
  it('free minutes count from now', () => {
    const c = dayCard({ ...base, now: new Date('2026-12-07T05:00:00Z') }); // 10:30, busy until 13:00
    expect(c.free_minutes).toBe(60);
    const late = dayCard({ ...base, now: new Date('2026-12-07T16:00:00Z') }); // 21:30
    expect(late.free_minutes).toBe(0);
    expect(late.free_label).toBe('0 m');
  });
  it('merges overlapping blocks and clips to the window', () => {
    const c = dayCard({ ...base, blocks: [{ start_min: 400, end_min: 600 }, { start_min: 550, end_min: 700 }, { start_min: 1100, end_min: 1300 }] });
    expect(c.segments).toEqual([{ minutes: 220, free: false }, { minutes: 400, free: true }, { minutes: 100, free: false }]);
    expect(c.free_minutes).toBe(400);
  });
  it('fits, dismissed, single item, none, unknown calendar', () => {
    const two = dayCard({ ...base, todayItems: [ITEMS[0]!, ITEMS[1]!] });
    expect(two.line_rest).toBe('It fits.');
    expect(two.line_accent).toBe('Two need 1 h 30 min.');
    expect(two.buttons).toEqual([]);
    const dis = dayCard({ ...base, dismissed: true });
    expect(dis.line_rest).toBe('Tight, your call.');
    expect(dis.buttons).toEqual([]);
    expect(dayCard({ ...base, todayItems: [ITEMS[0]!] }).line_accent).toBe('One needs 1 h.');
    const none = dayCard({ ...base, todayItems: [] });
    expect(none.line_accent).toBe('');
    expect(none.line_rest).toBe('Nothing set for today.');
    const unk = dayCard({ ...base, blocks: null });
    expect(unk.calendar_known).toBe(false);
    expect(unk.line_rest).toBe('Connect your calendar to check the fit.');
    expect(unk.segments).toEqual([{ minutes: 720, free: true }]);
    expect(unk.buttons).toEqual([]);
    expect(dayCard({ ...base, blocks: [] }).calendar_known).toBe(false);
    expect(dayCard({ ...base, blocks: null, todayItems: [] }).line_rest).toBe('Nothing set for today.');
  });
  it('ignores done items and breaks ties by highest slot', () => {
    const items = [
      { id: 'a', title: 'Alpha task', est_minutes: 120, slot: 1, status: 'open' },
      { id: 'b', title: 'Beta task', est_minutes: 120, slot: 2, status: 'open' },
      { id: 'c', title: 'Gamma task', est_minutes: 300, slot: 3, status: 'done' },
    ];
    const c = dayCard({ ...base, todayItems: items });
    expect(c.needed_minutes).toBe(240);
    expect(c.line_rest).toBe('Move the beta task?');
  });
  it('uses the truncated title when no short title', () => {
    const c = dayCard({ ...base, todayItems: [{ id: 'x', title: 'Review the whole quarterly plan again', est_minutes: 480, slot: 1, status: 'open' }] });
    expect(c.line_rest).toBe('Move the review the whole quarte…?');
  });
});

describe('push text', () => {
  const card = dayCard({ now: NOW, window: WINDOW, blocks: BLOCKS, todayItems: ITEMS, dismissed: false });
  it('pushBrief', () => {
    const s = briefSummary({ decides: 2, chases: 1, choices: 0 });
    expect(pushBrief({ count: s.count, summary: s.summary, day: card, todayOpen: 3 })).toBe(
      '3 need you today. Two wait on your yes. One to chase. Three need 3 h. Move the bank call?');
    const one = briefSummary({ decides: 1, chases: 0, choices: 0 });
    expect(pushBrief({ count: 1, summary: one.summary, day: { ...card, buttons: [] }, todayOpen: 3 })).toBe('1 needs you today. One waits on your yes.');
    const empty = dayCard({ now: NOW, window: WINDOW, blocks: BLOCKS, todayItems: [], dismissed: false });
    expect(pushBrief({ count: 0, summary: 'Nothing waits on you.', day: empty, todayOpen: 0 })).toBe('Nothing waits on you. Pick your three.');
  });
  it('pushClose', () => {
    expect(pushClose([])).toBeNull();
    expect(pushClose(ITEMS.map((i) => ({ ...i, status: 'done' })))).toBe('All three done. The day is closed.');
    const mixed = [{ ...ITEMS[0]!, status: 'done' }, ITEMS[1]!, ITEMS[2]!];
    expect(pushClose(mixed)).toBe('2 of 3 left: Client contract, Bank call. Move or drop?');
  });
});
