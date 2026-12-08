import { describe, expect, it } from 'vitest';
import { decodeHeader, displayName, isSafeAddress, parseMailboxes } from '../../lib/mail';

describe('displayName vectors (4.20)', () => {
  const cases: [string, string][] = [
    ['"Arun Mehta" <arun@renderfarm.example>', 'Arun Mehta'],
    ['accounts@banyan.example', 'No name'],
    ['=?UTF-8?B?TWVlcmEgUmFv?= <meera@press.example>', 'Meera Rao'],
    ['=?UTF-8?Q?Meera_Rao?= <meera@press.example>', 'Meera Rao'],
    ['"98123 45678" <x@y.example>', '[number]'],
    ['"arun@renderfarm.example" <arun@renderfarm.example>', 'No name'],
    ['"Menon, Priya" <priya@banyan.example>, finance@banyan.example', 'Menon, Priya'],
    ['', 'No name'],
    ['not an address', 'No name'],
    ['<a@b.example>', 'No name'],
    ['Ravi <ravi@vendor.example>', 'Ravi'],
  ];
  it.each(cases)('%j', (header, name) => {
    expect(displayName(header)).toBe(name);
  });
  it('cuts to 40 characters', () => {
    expect(displayName(`"${'N'.repeat(60)}" <a@b.example>`)).toBe('N'.repeat(40));
  });
  it('masks a tax id and a link in a name', () => {
    expect(displayName('"ABCDE1234F Ltd" <a@b.example>')).toBe('[tax id] Ltd');
  });
  it('never returns an address', () => {
    expect(displayName('"Priya <priya@banyan.example>" <p@banyan.example>')).not.toContain('@');
  });
});

describe('parseMailboxes', () => {
  it('splits two mailboxes with a quoted comma', () => {
    expect(parseMailboxes('"Menon, Priya" <priya@banyan.example>, finance@banyan.example')).toEqual([
      { name: 'Menon, Priya', address: 'priya@banyan.example' },
      { name: '', address: 'finance@banyan.example' },
    ]);
  });
  it('reads a name and an address', () => {
    expect(parseMailboxes('"Arun Mehta" <arun@renderfarm.example>')).toEqual([{ name: 'Arun Mehta', address: 'arun@renderfarm.example' }]);
  });
  it('decodes encoded words in names', () => {
    expect(parseMailboxes('=?UTF-8?B?TWVlcmEgUmFv?= <meera@press.example>')[0]!.name).toBe('Meera Rao');
  });
  it('handles an escaped quote in a name', () => {
    expect(parseMailboxes('"A \\"B\\" C" <a@b.example>')[0]!.name).toBe('A "B" C');
  });
  it('drops an entry with no @', () => {
    expect(parseMailboxes('undisclosed-recipients:;')).toEqual([]);
    expect(parseMailboxes('Bob <bob>')).toEqual([]);
  });
  it('drops an address with a control character', () => {
    expect(parseMailboxes('A <a\u0001@b.example>, ok@b.example')).toEqual([{ name: '', address: 'ok@b.example' }]);
    expect(parseMailboxes('a\u0000@b.example')).toEqual([]);
  });
  it('unfolds a folded header', () => {
    expect(parseMailboxes('A <a@b.example>,\r\n c@d.example')).toHaveLength(2);
  });
  it('strips a comment after a bare address', () => {
    expect(parseMailboxes('a@b.example (Arun)')).toEqual([{ name: '', address: 'a@b.example' }]);
  });
  it('keeps a comma inside an angle address out of the split', () => {
    expect(parseMailboxes('X <a@b.example>, Y <c@d.example>')).toHaveLength(2);
  });
  it('is empty for an empty header', () => {
    expect(parseMailboxes('')).toEqual([]);
  });
});

describe('decodeHeader', () => {
  it('decodes B and Q', () => {
    expect(decodeHeader('=?UTF-8?B?SW50ZXJ2aWV3IOKAlCBUaHVyc2RheT8=?=')).toBe('Interview — Thursday?');
    expect(decodeHeader('=?utf-8?q?Caf=C3=A9_menu?=')).toBe('Café menu');
  });
  it('joins adjacent words without the space between them', () => {
    expect(decodeHeader('=?UTF-8?Q?a?= =?UTF-8?Q?b?=')).toBe('ab');
  });
  it('keeps plain text around a word', () => {
    expect(decodeHeader('Re: =?UTF-8?Q?x?= y')).toBe('Re: x y');
  });
  it('joins a character split across two words', () => {
    expect(decodeHeader('=?UTF-8?Q?=E2=80?= =?UTF-8?Q?=94?=')).toBe('—');
  });
  it('decodes another charset', () => {
    expect(decodeHeader('=?ISO-8859-1?Q?Caf=E9?=')).toBe('Café');
  });
  it('leaves a word with an unknown charset', () => {
    expect(decodeHeader('=?nope-9?Q?x?=')).toBe('=?nope-9?Q?x?=');
  });
  it('turns control characters into spaces', () => {
    expect(decodeHeader('=?UTF-8?Q?a=0D=0Ab?=')).toBe('a  b');
  });
  it('passes plain text through', () => {
    expect(decodeHeader('Render farm quote')).toBe('Render farm quote');
  });
});

describe('isSafeAddress', () => {
  it.each(['arun@renderfarm.example', 'a.b+c@x.co.in', "o'neil@x.example"])('accepts %s', (a) => {
    expect(isSafeAddress(a)).toBe(true);
  });
  it.each(['a@b', 'a b@x.example', 'a@x.example\r\nBcc: e@x.example', 'a@x.example,b@y.example', '<a@x.example>', '', '@x.example', 'a@@x.example', 'a\u0000@x.example'])(
    'refuses %j',
    (a) => {
      expect(isSafeAddress(a)).toBe(false);
    },
  );
});
