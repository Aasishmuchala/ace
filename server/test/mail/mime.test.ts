import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { buildReply, encodeSubject, replySubject } from '../../lib/mail';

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
    const line = buildReply({ ...t1, references: refs }).mime.split('\r\n').find((l) => l.startsWith('References:'))!;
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
  it('leaves plain ASCII unchanged', () => {
    expect(encodeSubject('Render farm quote')).toBe('Render farm quote');
    expect(encodeSubject('')).toBe('');
  });
  it('splits a long subject into words of at most 75 characters on character boundaries', () => {
    const s = '₹'.repeat(100) + ' 😀'.repeat(20);
    const out = encodeSubject(s);
    const words = out.split(' ');
    expect(words.length).toBeGreaterThan(2);
    let back = '';
    for (const w of words) {
      expect(w.length).toBeLessThanOrEqual(75);
      expect(w).toMatch(/^=\?UTF-8\?B\?[A-Za-z0-9+/]+={0,2}\?=$/);
      back += Buffer.from(w.slice(10, -2), 'base64').toString('utf8');
    }
    expect(back).toBe(s);
    expect(back).not.toContain('�');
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
