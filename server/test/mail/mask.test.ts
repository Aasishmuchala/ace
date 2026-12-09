import { describe, expect, it } from 'vitest';
import { displayName, maskText } from '../../lib/mail';
import { sharedBlock } from '../../lib/mail/shared';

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
  it.each(cases)('twice changes nothing more: %j', (input) => {
    expect(maskText(maskText(input))).toBe(maskText(input));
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
  it('leaves an 8 or 9 digit run touching a letter, a slash or a comma-digit', () => {
    expect(maskText('A12345678')).toBe('A12345678');
    expect(maskText('1234 5678/12')).toBe('1234 5678/12');
    expect(maskText('12,1234 5678')).toBe('12,1234 5678');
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

const rev3: [string, string][] = [
  ['Ph: 9812345678/9812345679', 'Ph: [number]/[number]'],
  ['Call 9812345678,9812345679 today', 'Call [number],[number] today'],
  ['+91 98123 45678,+91 98123 45679', '[number],[number]'],
  ['WhatsApp9812345678 or 9812345678x', 'WhatsApp[number] or [number]x'],
  ['At 10:30 9812345678 called', 'At 10:30 [number] called'],
  ['9812345678 10:30', '[number] 10:30'],
  ['12:9812345678', '12:[number]'],
  ['On 08/12/2026 9812345678', 'On 08/12/2026 [number]'],
  ['[08/12/26, 09:22:15] 98123 45678', '[08/12/26, 09:22:15] [number]'],
  ['Total 1,25,00,000 9812345678', 'Total 1,25,00,000 [number]'],
  ['Paid 12500000.50 on 2026-12-08 10:30', 'Paid 12500000.50 on 2026-12-08 10:30'],
  ['Order AB1234567890', 'Order AB[number]'],
  ['Desk 2345 6789/2 and seat 1234 5678A', 'Desk 2345 6789/2 and seat 1234 5678A'],
  ['code:482913', 'code:[code]'],
  ['G-482913 is your verification code', 'G-[code] is your verification code'],
  ['WhatsApp code 482-913', 'WhatsApp code [code]'],
  ['Your OTP is 482 913.', 'Your OTP is [code].'],
  ['PIN 4821 sent at 10:30 on 08-12-2026, Rs 1,250.50', 'PIN [code] sent at 10:30 on 08-12-2026, Rs 1,250.50'],
  ['Use code SAVE2026 by 2026-12-31', 'Use code SAVE2026 by 2026-12-31'],
  ['(M)9812345678', '(M)[number]'],
  ['please(8040466600', 'please[number]'],
  ['Thursday6880840860', 'Thursday[number]'],
  ['9812345678:9812345679', '[number]:[number]'],
  ['2026-12-08 10:30 9812345678', '2026-12-08 10:30 [number]'],
  ['98123.45678', '[number]'],
  ['otp 2026-27', 'otp [code]-27'],
  ['pin 482913.5', 'pin 482913.5'],
  ['one time password: 4821', 'one time password: [code]'],
  ['2026-12-08T10:30:00Z 9812345678', '2026-12-08T10:30:00Z [number]'],
  ['4,80,000.50 9812345678', '4,80,000.50 [number]'],
  ['8/12/26 1234 5678', '8/12/26 [number]'],
];
describe('maskText rule revision 3', () => {
  it.each(rev3)('%j', (input, output) => {
    expect(maskText(input)).toBe(output);
  });
  it.each(rev3)('twice changes nothing more: %j', (input) => {
    expect(maskText(maskText(input))).toBe(maskText(input));
  });
});

// Spaces and dashes that are not the keyboard's own. WhatsApp writes a contact he has not saved as
// U+202A, the number with no-break spaces, U+202C; mail and web pages hold no-break and thin spaces and dashes.
const wide: [string, string][] = [
  ['8 Dec 09:22 \u202a+91\u00a098123\u00a045678\u202c: Invoice 0042 is still open', '8 Dec 09:22 [number]: Invoice 0042 is still open'],
  ['Call me on 98123\u00a045678 or +91\u201198123\u201145678.', 'Call me on [number] or [number].'],
  ['+91\u202f98123\u202f45678', '[number]'],
  ['+44\u20097700\u2009900123', '[number]'],
  ['+91\u200798123\u200745678', '[number]'],
  ['98123\t45678', '[number]'],
  ['98123\u201345678 and 98123\u221245678', '[number] and [number]'],
  ['Landline (080)\u00a02345\u00a06789, short 2345\u00a06789', 'Landline [number], short [number]'],
  ['Landline (080)\u200e 2345 6789', 'Landline [number]'],
  ['98123\u200b45678', '[number]'],
  ['98\u200d123\u200d45678', '[number]'],
  ['98123\u00ad45678', '[number]'],
  ['@\u2068+91 98123 45678\u2069 please call', '@[number] please call'],
  ['Your OTP is 482\u00a0913.', 'Your OTP is [code].'],
  ['WhatsApp code 482\u2011913', 'WhatsApp code [code]'],
  ['one\u00a0time password: 4821', 'one time password: [code]'],
  ['one\u2011time 123456', 'one\u2011time 123456'],
  ['mail\u00a0ravi.k@studio.example', 'mail [email]'],
  ['Due\u00a02026-12-10, paid\u00a012500000 on 08.12.2026', 'Due 2026-12-10, paid 12500000 on 08.12.2026'],
  ['Room\u00a012, 3\u202fpm, 45\u00a0min', 'Room 12, 3 pm, 45 min'],
  ['Mon\u2013Fri, 10:30\u201311:30', 'Mon\u2013Fri, 10:30-11:30'],
  ['Interview \u2014 Thursday? Phase 2 \u2014 2026', 'Interview \u2014 Thursday? Phase 2 \u2014 2026'],
  ['98123 \u201345678 and (080)\u20132345 6789', '[number] and [number]'],
  ['\u0915\u094d\u200d\u0937 and \u{1f468}\u200d\u{1f469}', '\u0915\u094d\u200d\u0937 and \u{1f468}\u200d\u{1f469}'],
];
describe('maskText reads every space as a space and every dash as a hyphen (T72)', () => {
  it.each(wide)('%j', (input, output) => {
    expect(maskText(input)).toBe(output);
  });
  it.each(wide)('twice changes nothing more: %j', (input) => {
    expect(maskText(maskText(input))).toBe(maskText(input));
  });
  it('keeps line breaks, so a code word still counts for its own line only', () => {
    expect(maskText('Your code is\u00a04821\nOrder\u00a04821\r\nx')).toBe('Your code is [code]\nOrder 4821\r\nx');
  });
  it('a shared chat whose sender is an unsaved number, and a sender name that is one, reach a model masked', () => {
    const who = '\u202a+91\u00a098123\u00a045678\u202c';
    const { block, note } = sharedBlock({ from: 'whatsapp', title: who, text: `8 Dec 09:22 ${who}: call me\n8 Dec 09:23 Ravi: ok` });
    expect(block).toBe('<shared from="whatsapp" title="[number]">\n8 Dec 09:22 [number]: call me\n8 Dec 09:23 Ravi: ok\n</shared>');
    expect(note).toBe('[Shared: [number], 2 lines]');
    expect(displayName(`"${who}" <x@y.example>`)).toBe('[number]');
  });
  it('no digit of such a number is left, whatever stands between its groups', () => {
    const between = ['\u00a0', '\u1680', '\u2000', '\u2001', '\u2002', '\u2003', '\u2004', '\u2005', '\u2006', '\u2007', '\u2008',
      '\u2009', '\u200a', '\u202f', '\u205f', '\u3000', '\t', '\u2010', '\u2011', '\u2012', '\u2013', '\u2014', '\u2015', '\u2212',
      '\ufe58', '\ufe63', '\uff0d', '\u00ad', '\u200b', '\u200c', '\u200d', '\u200e', '\u200f', '\u202a', '\u202c', '\u2060', '\u2066',
      '\u2069', '\ufeff', '\u00a0\u200e', '\u200e\u00a0', '\u2013\u00a0', '\u00a0\u2013', '\u200e\u2013\u200e'];
    for (const b of between) {
      const out = maskText(`Ph +91${b}98123${b}45678 now`);
      expect(out, JSON.stringify(b)).toContain('[number]');
      expect(out, JSON.stringify(b)).not.toMatch(/\d/);
    }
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
      '1'.repeat(8000),
      '1,'.repeat(4000),
      '1:'.repeat(4000),
      '12:30 '.repeat(1300),
      '1.2.'.repeat(2000),
      '\u200b'.repeat(8000),
      '9\u200b'.repeat(4000),
      '1\u00a0'.repeat(4000),
      '\u2013\u200e'.repeat(4000),
    ];
    const t0 = performance.now();
    for (const s of shapes) maskText(s);
    expect(performance.now() - t0).toBeLessThan(400);
  });
});
