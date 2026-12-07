import { describe, expect, it } from 'vitest';
import { DeskError, deskAllowedHosts, parseConnectCode } from '../../lib/desk';

const K = 'desk_0123456789abcdefghijABCDEFGHIJ-_01234567';
const HOST = 'sthyra-desk.vercel.app';
const HOSTS = [HOST];
const ADDRESS = `https://${HOST}/api/v1`;
const code = (over: Record<string, unknown> = {}, drop: string[] = []) => {
  const o: Record<string, unknown> = { app: 'sthyra-desk', v: 1, address: ADDRESS, key: K, ...over };
  for (const k of drop) delete o[k];
  return JSON.stringify(o);
};
const C = code();

const refused = (text: string, hosts: string[] = HOSTS): string => {
  try {
    parseConnectCode(text, hosts);
  } catch (e) {
    expect(e).toBeInstanceOf(DeskError);
    // the error never carries the input, the key or the address
    expect((e as DeskError).message).not.toContain('abcdefghij');
    expect((e as DeskError).message).not.toContain('evil');
    return (e as DeskError).code;
  }
  return 'accepted';
};

describe('parseConnectCode: accepted', () => {
  const accepted: [string, string, string[]?][] = [
    ['the code the desk shows', C],
    ['one trailing slash on the address', code({ address: `${ADDRESS}/` })],
    ['a pasted key', K],
    ['a pasted key with spaces and a newline around it', `  ${K}\n`],
    ['the code with spaces around it', `\n ${C} \t`],
    ['unknown extra fields', code({ extra: 'x', note: { a: 1 } })],
    ['fields in another order', JSON.stringify({ key: K, address: ADDRESS, v: 1, app: 'sthyra-desk' })],
    ['the second allowed host', code({ address: 'https://desk.example.com/api/v1' }), [HOST, 'desk.example.com']],
    ['v written as 1.0', C.replace('"v":1', '"v":1.0')],
  ];
  for (const [what, text, hosts] of accepted) {
    it(what, () => {
      const r = parseConnectCode(text, hosts ?? HOSTS);
      expect(r.key).toBe(K);
      expect(r.address).toMatch(/^https:\/\/[a-z0-9.-]+\/api\/v1$/);
    });
  }
  it('gives the address in its exact form', () => {
    expect(parseConnectCode(code({ address: `${ADDRESS}/` }), HOSTS)).toEqual({ address: ADDRESS, key: K });
    expect(parseConnectCode(K, HOSTS)).toEqual({ address: ADDRESS, key: K });
    expect(parseConnectCode(K, ['desk.example.com', HOST])).toEqual({ address: 'https://desk.example.com/api/v1', key: K });
  });
});

describe('parseConnectCode: bad_code', () => {
  const vectors: [string, string][] = [
    ['empty text', ''],
    ['only spaces', '   '],
    ['plain words', 'hello'],
    ['over 600 characters', `${C}${' '.repeat(10)}${'x'.repeat(600)}`],
    ['a code padded past 600 characters inside', code({ pad: 'x'.repeat(600) })],
    ['broken JSON', '{"app":"sthyra-desk"'],
    ['a JSON array', `[${C}]`],
    ['JSON null', 'null'],
    ['a JSON number', '1'],
    ['a JSON string', JSON.stringify(C)],
    ['app missing', code({}, ['app'])],
    ['app spelled differently', code({ app: 'sthyra-desks' })],
    ['app in another case', code({ app: 'Sthyra-Desk' })],
    ['v as the string "1"', code({ v: '1' })],
    ['v as true', code({ v: true })],
    ['v 2', code({ v: 2 })],
    ['v missing', code({}, ['v'])],
    ['key missing', code({}, ['key'])],
    ['key too short', code({ key: K.slice(0, -1) })],
    ['key too long', code({ key: `${K}x` })],
    ['key with a plus sign', code({ key: K.replace('-', '+') })],
    ['key without the prefix', code({ key: K.slice(5) })],
    ['key as a number', code({ key: 12345 })],
    ['address missing', code({}, ['address'])],
    ['address as a number', code({ address: 1 })],
    ['a pasted key with a space inside', K.replace('abc', 'a bc')],
  ];
  for (const [what, text] of vectors) it(what, () => expect(refused(text)).toBe('bad_code'));
});

describe('parseConnectCode: bad_address', () => {
  const vectors: [string, string, string[]?][] = [
    ['http instead of https', `http://${HOST}/api/v1`],
    ['another host', 'https://evil.example/api/v1'],
    ['the desk host as a subdomain of another', `https://${HOST}.evil.example/api/v1`],
    ['the desk host as user info', `https://${HOST}@evil.example/api/v1`],
    ['a port', `https://${HOST}:443/api/v1`],
    ['another version', `https://${HOST}/api/v2`],
    ['a query string', `${ADDRESS}?x=1`],
    ['a fragment', `${ADDRESS}#a`],
    ['an upper-case host', `https://STHYRA-DESK.vercel.app/api/v1`],
    ['an upper-case scheme', `HTTPS://${HOST}/api/v1`],
    ['localhost', 'https://localhost/api/v1'],
    ['127.0.0.1', 'https://127.0.0.1/api/v1'],
    ['http localhost', 'http://localhost:3000/api/v1'],
    ['two trailing slashes', `${ADDRESS}//`],
    ['a longer path', `${ADDRESS}/projects`],
    ['no path', `https://${HOST}`],
    ['a space at the end', `${ADDRESS} `],
    ['a backslash', `https://${HOST}\\@evil.example/api/v1`],
    ['an empty address', ''],
    ['a host that is not on the list', ADDRESS, ['other.example']],
  ];
  for (const [what, address, hosts] of vectors) {
    it(what, () => expect(refused(code({ address }), hosts ?? HOSTS)).toBe('bad_address'));
  }
  it('a pasted key with no usable host', () => {
    expect(refused(K, [])).toBe('bad_address');
    expect(refused(K, ['Bad Host'])).toBe('bad_address');
  });
  it('an allowed-host entry that breaks the host rule is ignored', () => {
    expect(refused(code({ address: 'https://EVIL/api/v1' }), ['EVIL'])).toBe('bad_address');
  });
});

describe('DESK_ALLOWED_HOSTS', () => {
  it('defaults to the desk when unset or empty', () => {
    expect(deskAllowedHosts(undefined)).toEqual([HOST]);
    expect(deskAllowedHosts('  ')).toEqual([HOST]);
  });
  it('splits on commas and drops entries that break the host rule', () => {
    expect(deskAllowedHosts(' a.example , B.example,c-d.example,evil.example/x ')).toEqual(['a.example', 'c-d.example']);
  });
});
