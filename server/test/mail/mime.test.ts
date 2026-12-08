import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { buildReply, decodeHeader, encodeSubject, replySubject } from '../../lib/mail';

const BODY = 'Thanks Arun. Confirmed for 40 nodes.\nWill sign today.';
const BODY_B64 = 'VGhhbmtzIEFydW4uIENvbmZpcm1lZCBmb3IgNDAgbm9kZXMuDQpXaWxsIHNpZ24gdG9kYXku';
const RAW =
  'VG86IGFydW5AcmVuZGVyZmFybS5leGFtcGxlDQpTdWJqZWN0OiBSZTogUmVuZGVyIGZhcm0gcXVvdGUNCkluLVJlcGx5LVRvOiA8dDEtbTFAcmVuZGVyZmFybS5leGFtcGxlPg0KUmVmZXJlbmNlczogPHQxLW0xQHJlbmRlcmZhcm0uZXhhbXBsZT4NCk1JTUUtVmVyc2lvbjogMS4wDQpDb250ZW50LVR5cGU6IHRleHQvcGxhaW47IGNoYXJzZXQ9IlVURi04Ig0KQ29udGVudC1UcmFuc2Zlci1FbmNvZGluZzogYmFzZTY0DQoNClZHaGhibXR6SUVGeWRXNHVJRU52Ym1acGNtMWxaQ0JtYjNJZ05EQWdibTlrWlhNdURRcFhhV3hzSUhOcFoyNGdkRzlrWVhrdQ0K';

const t1 = {
  to: ['arun@renderfarm.example'],
  cc: [],
  subject: 'Re: Render farm quote',
  inReplyTo: '<t1-m1@renderfarm.example>',
  references: ['<t1-m1@renderfarm.example>'],
  body: BODY,
};

describe('buildReply pinned values (4.21)', () => {
  it('raw is the pinned base64url', () => {
    expect(buildReply(t1).raw).toBe(RAW);
  });
  it('the body base64 is the pinned one', () => {
    const mime = buildReply(t1).mime;
    expect(mime.split('\r\n\r\n')[1]).toBe(`${BODY_B64}\r\n`);
  });
  it('the CRLF body hashes to the pinned value', () => {
    const body = Buffer.from(BODY_B64, 'base64');
    expect(createHash('sha256').update(body).digest('hex')).toBe('7fcd90dbb8babcfb7aa785f70c94de362e8240c1a941e39644179bb91d180aa7');
    expect(body.toString()).toBe('Thanks Arun. Confirmed for 40 nodes.\r\nWill sign today.');
  });
  it('the mail is exactly the headers in order, an empty line, the body', () => {
    expect(buildReply(t1).mime).toBe(
      [
        'To: arun@renderfarm.example',
        'Subject: Re: Render farm quote',
        'In-Reply-To: <t1-m1@renderfarm.example>',
        'References: <t1-m1@renderfarm.example>',
        'MIME-Version: 1.0',
        'Content-Type: text/plain; charset="UTF-8"',
        'Content-Transfer-Encoding: base64',
        '',
        `${BODY_B64}\r\n`,
      ].join('\r\n'),
    );
  });
  it('the t3 reply subject is the pinned encoded word', () => {
    expect(encodeSubject(replySubject('Interview — Thursday?'))).toBe('=?UTF-8?B?UmU6IEludGVydmlldyDigJQgVGh1cnNkYXk/?=');
  });
});

describe('buildReply shape', () => {
  it('adds Cc after To when there is one, comma separated', () => {
    const { mime } = buildReply({
      ...t1,
      to: ['accounts@banyan.example'],
      cc: ['priya@banyan.example', 'finance@banyan.example'],
      references: ['<t2-m1@example.com>', '<t2-m2@banyan.example>'],
    });
    const head = mime.split('\r\n\r\n')[0]!.split('\r\n');
    expect(head[0]).toBe('To: accounts@banyan.example');
    expect(head[1]).toBe('Cc: priya@banyan.example, finance@banyan.example');
    expect(head[2]).toMatch(/^Subject: /);
    expect(head).toContain('References: <t2-m1@example.com> <t2-m2@banyan.example>');
  });
  it('joins several To addresses with a comma', () => {
    expect(buildReply({ ...t1, to: ['a@x.example', 'b@x.example'] }).mime.split('\r\n')[0]).toBe('To: a@x.example, b@x.example');
  });
  it('has no From and no Date', () => {
    expect(buildReply(t1).mime).not.toMatch(/^(From|Date):/m);
  });
  it('keeps the last 10 references', () => {
    const refs = Array.from({ length: 13 }, (_, i) => `<m${i}@x.example>`);
    const head = buildReply({ ...t1, references: refs }).mime.split('\r\n\r\n')[0]!;
    const line = head.slice(head.indexOf('References:')).split('\r\nMIME')[0]!.replace(/\r\n /g, ' ');
    expect(line.split(' ').slice(1)).toEqual(refs.slice(3));
  });
  it('makes every line end CRLF in the body', () => {
    const body = Buffer.from(buildReply({ ...t1, body: 'a\nb\r\nc\rd' }).mime.split('\r\n\r\n')[1]!, 'base64').toString();
    expect(body).toBe('a\r\nb\r\nc\r\nd');
  });
  it('adds nothing to the body', () => {
    const body = Buffer.from(buildReply({ ...t1, body: 'one line' }).mime.split('\r\n\r\n')[1]!, 'base64').toString();
    expect(body).toBe('one line');
  });
  it('wraps the body base64 at 76', () => {
    const lines = buildReply({ ...t1, body: 'word '.repeat(200) }).mime.split('\r\n\r\n')[1]!.split('\r\n').filter(Boolean);
    expect(lines.length).toBeGreaterThan(1);
    for (const l of lines.slice(0, -1)) expect(l).toHaveLength(76);
    expect(lines.at(-1)!.length).toBeLessThanOrEqual(76);
  });
  it('carries a non-ASCII body and subject', () => {
    const r = buildReply({ ...t1, subject: 'Re: café', body: '₹5,000 — ok' });
    expect(r.mime).toContain('Subject: =?UTF-8?B?');
    expect(Buffer.from(r.mime.split('\r\n\r\n')[1]!, 'base64').toString()).toBe('₹5,000 — ok');
  });
  it('raw decodes back to the mime, with no padding', () => {
    const r = buildReply(t1);
    expect(Buffer.from(r.raw, 'base64url').toString('utf8')).toBe(r.mime);
    expect(r.raw).not.toMatch(/[=+/]/);
  });
  it('leaves out In-Reply-To and References when empty', () => {
    expect(buildReply({ ...t1, inReplyTo: '', references: [] }).mime).not.toMatch(/In-Reply-To|References/);
  });
});

describe('buildReply refuses injection', () => {
  const bad = ['x\r\nBcc: e@x.example', 'x\nBcc: e@x.example', 'x\rBcc: e@x.example'];
  it.each(bad)('subject %j', (s) => {
    expect(() => buildReply({ ...t1, subject: s })).toThrow();
  });
  it.each(bad)('in-reply-to %j', (s) => {
    expect(() => buildReply({ ...t1, inReplyTo: s })).toThrow();
  });
  it.each(bad)('references %j', (s) => {
    expect(() => buildReply({ ...t1, references: [s] })).toThrow();
  });
  it.each(bad)('to %j', (s) => {
    expect(() => buildReply({ ...t1, to: [`a@x.example${s}`] })).toThrow();
  });
  it.each(bad)('cc %j', (s) => {
    expect(() => buildReply({ ...t1, cc: [`a@x.example${s}`] })).toThrow();
  });
  it('refuses a non-ASCII subject that holds a line break', () => {
    expect(() => buildReply({ ...t1, subject: 'café\r\nBcc: e@x.example' })).toThrow();
  });
  it('refuses an address that is not strict, and no recipient', () => {
    expect(() => buildReply({ ...t1, to: ['a@x.example, b@y.example'] })).toThrow();
    expect(() => buildReply({ ...t1, to: [] })).toThrow();
  });
  it('lets a line break through in the body (it is encoded)', () => {
    expect(() => buildReply({ ...t1, body: 'a\r\nBcc: e@x.example' })).not.toThrow();
  });
});

describe('encodeSubject', () => {
  it('leaves plain ASCII unchanged, whatever its length', () => {
    expect(encodeSubject('Render farm quote')).toBe('Render farm quote');
    expect(encodeSubject('')).toBe('');
    const long = 'word '.repeat(400);
    expect(encodeSubject(long)).toBe(long);
  });
  it('folds a Hindi subject (vector)', () => {
    expect(encodeSubject('Re: साइट की तस्वीरें और चालान — गुरुवार तक भेजें')).toBe(
      '=?UTF-8?B?UmU6IOCkuOCkvuCkh+CknyDgpJXgpYAg4KSk4KS44KWN4KS14KWA?=\r\n =?UTF-8?B?4KSw4KWH4KSCIOCklOCksCDgpJrgpL7gpLLgpL7gpKgg4oCUIA==?=\r\n =?UTF-8?B?4KSX4KWB4KSw4KWB4KS14KS+4KSwIOCkpOCklSDgpK3gpYfgpJw=?=\r\n =?UTF-8?B?4KWH4KSC?=',
    );
  });
  it('folds twelve emoji (vector)', () => {
    expect(encodeSubject(`Re: ${'🙂'.repeat(12)}`)).toBe(
      '=?UTF-8?B?UmU6IPCfmYLwn5mC8J+ZgvCfmYLwn5mC8J+ZgvCfmYLwn5mC?=\r\n =?UTF-8?B?8J+ZgvCfmYLwn5mC8J+Zgg==?=',
    );
  });
  it.each([
    ['hindi', 'हिन्दी '.repeat(40)],
    ['emoji', '🙂'.repeat(200)],
    ['latin accents', 'café crème '.repeat(20)],
    ['cjk', '日本語'.repeat(70)],
  ])('a 200 character %s subject gives no line over 76, whole characters, and reads back', (_n, s) => {
    const subject = Array.from(s).slice(0, 200).join('');
    const out = encodeSubject(subject);
    const lines = out.split('\r\n ');
    expect(lines.length).toBeGreaterThan(1);
    for (const l of lines) {
      expect(l.length).toBeLessThanOrEqual(64);
      expect(l).toMatch(/^=\?UTF-8\?B\?[A-Za-z0-9+/]+={0,2}\?=$/);
      const bytes = Buffer.from(l.slice(10, -2), 'base64');
      expect(bytes.length).toBeLessThanOrEqual(39);
      expect(new TextDecoder('utf-8', { fatal: true }).decode(bytes)).not.toBe('');
    }
    expect(`Subject: ${lines[0]}`.length).toBeLessThanOrEqual(76);
    expect(decodeHeader(out.replace(/\r\n /g, ' '))).toBe(subject);
  });
});

describe('header folding', () => {
  const long = {
    ...t1,
    to: ['first.person@a-long-company-name.example', 'second.person@another-long-name.example', 'third@c.example'],
    cc: ['x@y.example'],
    subject: 'Re: ok',
    inReplyTo: '<m3@h.example>',
    references: ['<m1-abcdef0123456789@mail.host1.example>', '<m2-abcdef0123456789@mail.host2.example>', '<m3@h.example>'],
    body: 'ok',
  };
  it('folds a long To and References (vector)', () => {
    expect(buildReply(long).mime).toBe(
      'To: first.person@a-long-company-name.example,\r\n second.person@another-long-name.example,\r\n third@c.example\r\nCc: x@y.example\r\nSubject: Re: ok\r\nIn-Reply-To: <m3@h.example>\r\nReferences: <m1-abcdef0123456789@mail.host1.example>\r\n <m2-abcdef0123456789@mail.host2.example>\r\n <m3@h.example>\r\nMIME-Version: 1.0\r\nContent-Type: text/plain; charset="UTF-8"\r\nContent-Transfer-Encoding: base64\r\n\r\nb2s=\r\n',
    );
  });
  it('keeps short lists on one line', () => {
    const { mime } = buildReply({ ...t1, to: ['a@b.example', 'c@d.example'], references: ['<w@y.example>', '<x@y.example>'] });
    expect(mime).toContain('To: a@b.example, c@d.example\r\n');
    expect(mime).toContain('References: <w@y.example> <x@y.example>\r\n');
  });
  it('folds exactly when the whole line passes 78', () => {
    const a = (n: number) => `${'a'.repeat(n)}@x.example`;
    // "To: " is 4 and ", " is 2: two addresses of 36 + 36 characters make a line of exactly 78
    const edge = buildReply({ ...t1, to: [a(26), a(26)] }).mime.split('\r\n')[0]!;
    expect(edge.length).toBe(4 + 36 + 2 + 36);
    expect(edge).toContain(', ');
    const over = buildReply({ ...t1, to: [a(26), a(27)] }).mime.split('\r\n\r\n')[0]!;
    expect(over).toContain(',\r\n ');
  });
  it('folds a long Cc', () => {
    const cc = Array.from({ length: 4 }, (_, i) => `person${i}@a-long-company-name.example`);
    expect(buildReply({ ...t1, cc }).mime).toContain('Cc: person0@a-long-company-name.example,\r\n person1@');
  });
  it('gives no line over 998 for 50 Cc addresses and 10 long ids, and 78 where an item fits', () => {
    const cc = Array.from({ length: 50 }, (_, i) => `person${i}@a-long-company-name.example`);
    const references = Array.from({ length: 10 }, (_, i) => `<${'m'.repeat(60)}${i}@mail.host.example>`);
    const head = buildReply({ ...t1, cc, references, subject: 'Re: हिन्दी '.repeat(30) }).mime.split('\r\n\r\n')[0]!;
    for (const l of head.split('\r\n')) {
      expect(l.length).toBeLessThanOrEqual(998);
      if (!l.includes('mail.host.example')) expect(l.length).toBeLessThanOrEqual(78);
    }
    expect(head.split('\r\n').filter((l) => l.startsWith(' ')).length).toBeGreaterThan(50);
  });
  it('still refuses a line break in a value', () => {
    expect(() => buildReply({ ...t1, subject: 'a\r\n b' })).toThrow();
    expect(() => buildReply({ ...t1, references: ['<a@x.example>\r\n <b@x.example>'] })).toThrow();
  });
  it('keeps the t1 pinned raw', () => {
    expect(buildReply(t1).raw).toBe(RAW);
  });
});

describe('replySubject', () => {
  it.each([
    ['Render farm quote', 'Re: Render farm quote'],
    ['Re: Render farm quote', 'Re: Render farm quote'],
    ['RE: x', 'RE: x'],
    ['re:x', 're:x'],
    ['Reply on Monday', 'Re: Reply on Monday'],
    ['', 'Re:'],
  ])('%j', (a, b) => {
    expect(replySubject(a)).toBe(b);
  });
});
