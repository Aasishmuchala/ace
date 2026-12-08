import { describe, expect, it } from 'vitest';
import { mailWhen } from '../../lib/mail';

const now = Date.parse('2026-12-08T04:30:00Z');
const at = (iso: string) => Date.parse(iso);

describe('mailWhen (4.20)', () => {
  it.each([
    ['2026-12-08T03:12:00Z', 'Today · 08:42'],
    ['2026-12-07T18:31:00Z', 'Today · 00:01'],
    ['2026-12-07T18:29:00Z', 'Yesterday'],
    ['2026-12-07T11:00:00Z', 'Yesterday'],
    ['2026-12-04T05:00:00Z', 'Fri 4 Dec'],
    ['2026-12-06T09:00:00Z', 'Sun 6 Dec'],
    ['2026-12-05T06:00:00Z', 'Sat 5 Dec'],
    ['2026-12-05T18:30:00Z', 'Sun 6 Dec'],
  ])('%s', (iso, label) => {
    expect(mailWhen(at(iso), now)).toBe(label);
  });
  it('rolls over at midnight in India, not in UTC', () => {
    expect(mailWhen(at('2026-12-08T18:29:00Z'), at('2026-12-08T18:31:00Z'))).toBe('Yesterday');
    expect(mailWhen(at('2026-12-08T18:31:00Z'), at('2026-12-08T18:32:00Z'))).toBe('Today · 00:01');
  });
  it('crosses a year', () => {
    expect(mailWhen(at('2026-12-31T10:00:00Z'), at('2027-01-05T10:00:00Z'))).toBe('Thu 31 Dec');
  });
  it('shows a time in the future as a date', () => {
    expect(mailWhen(at('2026-12-10T10:00:00Z'), now)).toBe('Thu 10 Dec');
  });
  it('accepts Date objects', () => {
    expect(mailWhen(new Date('2026-12-08T03:12:00Z'), new Date(now))).toBe('Today · 08:42');
  });
  it('gives empty for a bad time', () => {
    expect(mailWhen(Number.NaN, now)).toBe('');
  });
});
