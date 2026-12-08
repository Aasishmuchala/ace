import { describe, expect, it } from 'vitest';
import { maskText } from '../../lib/mail';

const x = (n: number) => 'x'.repeat(n);

describe('maskText vectors (4.23)', () => {
  const same = (s: string): [string, string] => [s, s];
  const cases: [string, string][] = [
    ['Call me on 98123 45678 or +91-98123-45678.', 'Call me on [number] or [number].'],
    ['Ravi <ravi.k@studio.example.co.in> wrote', 'Ravi <[email]> wrote'],
    ['GSTIN 29ABCDE1234F1Z5, PAN ABCDE1234F', 'GSTIN [tax id], PAN [tax id]'],
    ['pan abcde1234f ok', 'pan [tax id] ok'],
    same('Due 2026-12-10, paid 12500000 on 08.12.2026'),
    same('Amount 12500000.50 or 1,25,00,000'),
    ['See https://x.example/a?b=c&u=me@x.example now', 'See [link] now'],
    ['Pay at www.pay.example/x?id=9812345678 today', 'Pay at [link] today'],
    ['Landline (080) 2345 6789, short 2345 6789', 'Landline [number], short [number]'],
    ['Ph: 080-23456789 / 9812345678', 'Ph: [number] / [number]'],
    ['INV-2026-0042 at 10:30-11:30', 'INV-[number] at 10:30-11:30'],
    ['Aadhaar 1234 5678 9012; acct 123456789012345678', 'Aadhaar [number]; acct [number]'],
    ['9812345678', '[number]'],
    ['+919812345678.', '[number].'],
    ['mailto:a@b.example', 'mailto:[email]'],
    same('On 08/12/2026 at 1030'),
    same('Room 12, 3 pm, 45 min'),
    same('Ref 2026-12-08T10:30:00Z and 1,25,000.50'),
    same('Flight 6E 2345 on 10 Dec, PNR ABC123, seat 12A'),
    ['8 Dec 09:22 +91 98123 45678: Invoice 0042 is still open', '8 Dec 09:22 [number]: Invoice 0042 is still open'],
    [`a ${x(101)} b`, 'a [long] b'],
    same(`a ${x(100)} b`),
    ['OTP 482913 valid 10 min', 'OTP [code] valid 10 min'],
    ['Your PIN is 4821.', 'Your PIN is [code].'],
    ['Code 4821 expires at 10:30', 'Code [code] expires at 10:30'],
    same('Password reset requested on 2026-12-08'),
    same('Invoice 0042 overdue'),
  ];
  it.each(cases)('%j', (input, output) => {
    expect(maskText(input)).toBe(output);
  });
});

describe('maskText edges', () => {
  it('cuts to the first 8000 characters', () => {
    const out = maskText(`${'ab '.repeat(3000)}END`);
    expect(out.length).toBeLessThanOrEqual(8000);
    expect(out).not.toContain('END');
  });
  it('masks a link before an email inside it', () => {
    expect(maskText('http://a.example/?e=b@c.example')).toBe('[link]');
  });
  it('stops a link at a bracket, quote or angle bracket', () => {
    expect(maskText('(see https://a.example/x) and "www.b.example/y" <https://c.example/z>')).toBe('(see [link]) and "[link]" <[link]>');
  });
  it('is case-blind for links', () => {
    expect(maskText('HTTPS://A.EXAMPLE/X')).toBe('[link]');
  });
  it('masks a code only on a line with a code word', () => {
    expect(maskText('Your code is 4821\nOrder 4821')).toBe('Your code is [code]\nOrder 4821');
  });
  it('masks the one-time spellings', () => {
    expect(maskText('one-time 123456')).toBe('one-time [code]');
    expect(maskText('One Time 123456')).toBe('One Time [code]');
    expect(maskText('passcode: 1234567')).toBe('passcode: [code]');
  });
  it('does not take a part of a word for a code word', () => {
    expect(maskText('Opinion 4821 encoded 1234')).toBe('Opinion 4821 encoded 1234');
  });
  it('masks 8 plain digits with a code word as a code', () => {
    expect(maskText('OTP 12345678')).toBe('OTP [code]');
  });
  it('leaves 9 plain digits alone and masks 9 with a plus', () => {
    expect(maskText('ref 123456789')).toBe('ref 123456789');
    expect(maskText('+123456789')).toBe('[number]');
  });
  it('masks 8 digits with a separator and leaves a short dated run', () => {
    expect(maskText('1234-5678')).toBe('[number]');
    expect(maskText('12-34-56')).toBe('12-34-56');
  });
  it('leaves a D-M-Y date and a decimal', () => {
    expect(maskText('on 8-12-2026 and 8.12.2026')).toBe('on 8-12-2026 and 8.12.2026');
    expect(maskText('98123456.5')).toBe('98123456.5');
  });
  it('leaves a number touching a letter, a slash or a comma-digit', () => {
    expect(maskText('A9812345678')).toBe('A9812345678');
    expect(maskText('9812345678/12')).toBe('9812345678/12');
    expect(maskText('12,9812345678')).toBe('12,9812345678');
  });
  it('masks every phone shape on one line', () => {
    expect(maskText('a 98450 00000, b +91 (98450) 00000, c 080 4123 4567')).toBe('a [number], b [number], c [number]');
  });
  it('masks several emails and keeps text between', () => {
    expect(maskText('a@b.example, c.d@e.example')).toBe('[email], [email]');
  });
  it('is stable on empty text', () => {
    expect(maskText('')).toBe('');
  });
  it('does not mask a long token twice', () => {
    expect(maskText(x(500))).toBe('[long]');
  });
  it('masks a long token that holds an address', () => {
    expect(maskText(`${x(60)}@${x(60)}.example`)).toBe('[long]');
  });
  it('is idempotent on its own output', () => {
    const s = 'Call 9812345678 or a@b.example at https://x.example OTP 482913';
    expect(maskText(maskText(s))).toBe(maskText(s));
  });
});

describe('maskText speed', () => {
  it('masks 8000 letters and 80 dotted words in under 200 ms together', () => {
    const words = Array.from({ length: 80 }, (_, i) => `word${i}`).join('.');
    const t0 = performance.now();
    const a = maskText('a'.repeat(8000));
    const b = maskText(words);
    const ms = performance.now() - t0;
    console.log(`mail mask speed: ${ms.toFixed(1)} ms`);
    expect(a).toBe('[long]');
    expect(b).toBe('[long]');
    expect(ms).toBeLessThan(200);
  });
  it('stays fast on hostile shapes', () => {
    const shapes = [
      '1 '.repeat(4000),
      'a.'.repeat(4000),
      'a@'.repeat(4000),
      'http://'.repeat(1100),
      '(1) '.repeat(2000),
      '9'.repeat(8000),
      'otp 1234 '.repeat(900),
      'a-'.repeat(50) + ' ',
    ];
    const t0 = performance.now();
    for (const s of shapes) maskText(s);
    expect(performance.now() - t0).toBeLessThan(400);
  });
});
