import { describe, expect, it } from 'vitest';
import { cleanBody } from '../../lib/mail';

describe('cleanBody vectors (4.23)', () => {
  const plain: [string, string][] = [
    [
      'Hello,\nPayment is scheduled.\nRegards,\nAccounts\n\nOn Sat, 5 Dec 2026 at 11:30, Dev Owner <owner@example.com> wrote:\n> Hello,\n> Invoice',
      'Hello,\nPayment is scheduled.\nRegards,\nAccounts',
    ],
    ['Thanks.\n-- \nArun Mehta\nRenderfarm', 'Thanks.'],
    ['Sure.\n\n-----Original Message-----\nFrom: x', 'Sure.'],
    ['Ok\n\n\n\nnext\n> quoted\nlast', 'Ok\n\nnext\nlast'],
  ];
  it.each(plain)('plain %j', (input, output) => {
    expect(cleanBody({ plain: input })).toBe(output);
  });
  it('html', () => {
    expect(cleanBody({ html: '<p>Hello,</p><p>Could we do Thursday at 4&nbsp;pm?</p><br><div>Meera &amp; team</div>' })).toBe(
      'Hello,\n\nCould we do Thursday at 4 pm?\n\nMeera & team',
    );
  });
});

describe('cleanBody edges', () => {
  it('prefers the plain part', () => {
    expect(cleanBody({ plain: 'plain', html: '<p>html</p>' })).toBe('plain');
  });
  it('uses html when plain is empty or blank', () => {
    expect(cleanBody({ plain: '  \n', html: '<p>html</p>' })).toBe('html');
    expect(cleanBody({ plain: null, html: '<p>x</p>' })).toBe('x');
  });
  it('gives empty with nothing', () => {
    expect(cleanBody({})).toBe('');
  });
  it('removes style, script and head with their content', () => {
    expect(cleanBody({ html: '<head><title>T</title></head><style>p{color:red}</style><script>alert(1)</script><p>Body</p>' })).toBe('Body');
  });
  it('does not take header for head', () => {
    expect(cleanBody({ html: '<header>Top</header><p>Body</p>' })).toBe('TopBody');
  });
  it('drops an unclosed style to the end', () => {
    expect(cleanBody({ html: '<p>A</p><style>p{' })).toBe('A');
  });
  it('turns tr, li and headings into blank lines', () => {
    expect(cleanBody({ html: '<h1>Title</h1><ul><li>one</li><li>two</li></ul>' })).toBe('Title\n\none\n\ntwo');
  });
  it('decodes numeric and named entities, and leaves unknown ones', () => {
    expect(cleanBody({ html: 'a &lt;b&gt; &quot;c&quot; &#8212; &#x41; &foo;' })).toBe('a <b> "c" — A &foo;');
  });
  it('does not decode twice', () => {
    expect(cleanBody({ html: '&amp;lt;' })).toBe('&lt;');
  });
  it('removes other tags but not text, and survives a stray <', () => {
    expect(cleanBody({ html: '<span class="x">a</span> 1 < 2 <b>b</b>' })).toBe('a 1 < 2 b');
  });
  it('stops at a wrapped attribution', () => {
    expect(cleanBody({ plain: 'Yes.\n\nOn Sat, 5 Dec 2026 at 11:30, A Person <a@b.example>\nwrote:\n> old' })).toBe('Yes.');
  });
  it('stops at From: directly followed by Sent:', () => {
    expect(cleanBody({ plain: 'Hi\nFrom: A\nSent: Monday\nTo: B' })).toBe('Hi');
  });
  it('keeps a From: line that is not followed by Sent:', () => {
    expect(cleanBody({ plain: 'From: the desk\nplease note' })).toBe('From: the desk\nplease note');
  });
  it('keeps a line that only starts with On', () => {
    expect(cleanBody({ plain: 'On Monday we meet.\nBring notes.' })).toBe('On Monday we meet.\nBring notes.');
  });
  it('treats CRLF like LF and trims line ends', () => {
    expect(cleanBody({ plain: 'a  \r\nb\t\r\n\r\n\r\n\r\nc' })).toBe('a\nb\n\nc');
  });
  it('does not take "--" without the space for a signature', () => {
    expect(cleanBody({ plain: 'a\n--\nb' })).toBe('a\n--\nb');
  });
  it('stops at the signature mark of an html body', () => {
    expect(cleanBody({ html: 'Thanks<br>-- <br>Arun' })).toBe('Thanks');
  });
  it('is fast on unclosed tags', () => {
    const t0 = performance.now();
    cleanBody({ html: '<style '.repeat(20000) });
    cleanBody({ html: '<a '.repeat(50000) });
    expect(performance.now() - t0).toBeLessThan(500);
  });
});
