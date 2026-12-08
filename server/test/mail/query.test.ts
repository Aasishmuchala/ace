import { describe, expect, it } from 'vitest';
import { inboxQuery, WAITING_LIST } from '../../lib/mail';

describe('inboxQuery (4.20)', () => {
  const WAIT = 'in:inbox is:unread newer_than:14d -category:promotions -category:social -category:forums -category:updates';
  it('has the pinned waiting list', () => {
    expect(WAITING_LIST).toBe(WAIT);
  });
  it.each([
    ['', WAIT],
    ['!!', WAIT],
    ['   ', WAIT],
    ['a', WAIT],
    ['Arun quote', 'newer_than:90d arun quote'],
    ['from:boss in:spam OR x', 'newer_than:90d from boss in spam or'],
    ['render-farm 2026!!', 'newer_than:90d render farm 2026'],
    ['one two three four five six seven eight nine', 'newer_than:90d one two three four five six'],
    ['site photos', 'newer_than:90d site photos'],
  ])('%j', (q, out) => {
    expect(inboxQuery(q)).toBe(out);
  });
  it('drops a word of 31 characters and keeps one of 30', () => {
    expect(inboxQuery(`${'a'.repeat(31)} ${'b'.repeat(30)}`)).toBe(`newer_than:90d ${'b'.repeat(30)}`);
  });
  it('keeps letters of other scripts', () => {
    expect(inboxQuery('café हिन्दी')).toContain('café');
  });
  it('cannot carry an operator character', () => {
    const out = inboxQuery('label:inbox -from:x "a b" (c OR d) {e} after:2020/01/01').slice('newer_than:90d '.length);
    expect(out).toMatch(/^[\p{L}\p{N} ]+$/u);
  });
  it('lower-cases', () => {
    expect(inboxQuery('QUOTE')).toBe('newer_than:90d quote');
  });
});
