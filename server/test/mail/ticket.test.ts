import { createHash, createHmac } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MailTicket } from '../../lib/contract';
import { ApiError } from '../../lib/http';
import { mailHealth, openTicket, requireMailWrite, requireSendOn, sendIsOn, signTicket, TICKET_MS } from '../../lib/mail/ticket';

// T63: the send ticket (4.21) and the two settings of 4.18. Pure; no network.

const USER = '00000000-0000-4000-8000-000000000001';
const OTHER = '00000000-0000-4000-8000-000000000002';
const DRAFT = 'r-1796700000000001';
const NOW = 1_796_704_200_000;

const failure = (fn: () => unknown): string => {
  try {
    fn();
    return 'ok';
  } catch (e) {
    return e instanceof ApiError ? `${e.code}: ${e.message}` : 'other';
  }
};
const BAD = 'bad_request: That send is not valid.';
const OLD = 'bad_request: That send ran out of time. Open the reply again.';

const env = { ...process.env };
beforeEach(() => {
  process.env.ACE_STORE = 'memory';
  delete process.env.ACE_TURN_SECRET;
  delete process.env.ACE_MAIL_SEND;
});
afterEach(() => {
  process.env = { ...env };
});

describe('signTicket', () => {
  it('has the contract form v1.{issued_ms}.{mac}', () => {
    const t = signTicket(USER, DRAFT, NOW);
    expect(MailTicket.safeParse(t).success).toBe(true);
    expect(t.startsWith(`v1.${NOW}.`)).toBe(true);
  });

  it('the mac is HMAC-SHA256 under the turn secret over mail-send, user, draft and time (the dev secret in memory mode)', () => {
    const dev = createHash('sha256').update('ace-dev-turn').digest();
    const mac = createHmac('sha256', dev).update(`mail-send\n${USER}\n${DRAFT}\n${NOW}`).digest('base64url');
    expect(signTicket(USER, DRAFT, NOW)).toBe(`v1.${NOW}.${mac}`);
  });

  it('ACE_TURN_SECRET is used when it is set', () => {
    const key = Buffer.alloc(32, 7);
    process.env.ACE_TURN_SECRET = key.toString('base64');
    const mac = createHmac('sha256', key).update(`mail-send\n${USER}\n${DRAFT}\n${NOW}`).digest('base64url');
    expect(signTicket(USER, DRAFT, NOW)).toBe(`v1.${NOW}.${mac}`);
  });

  it('defaults to the real clock', () => {
    const before = Date.now();
    const issued = Number(signTicket(USER, DRAFT).split('.')[1]);
    expect(issued).toBeGreaterThanOrEqual(before);
    expect(issued).toBeLessThanOrEqual(Date.now());
  });
});

describe('openTicket', () => {
  it('accepts its own ticket for the same user and draft, up to 10 minutes', () => {
    const t = signTicket(USER, DRAFT, NOW);
    expect(failure(() => openTicket(t, USER, DRAFT, NOW))).toBe('ok');
    expect(failure(() => openTicket(t, USER, DRAFT, NOW + TICKET_MS))).toBe('ok');
    expect(TICKET_MS).toBe(600_000);
  });

  it('refuses a ticket for another user', () => {
    expect(failure(() => openTicket(signTicket(OTHER, DRAFT, NOW), USER, DRAFT, NOW))).toBe(BAD);
  });

  it('refuses a ticket for another draft', () => {
    expect(failure(() => openTicket(signTicket(USER, 'r-2', NOW), USER, DRAFT, NOW))).toBe(BAD);
  });

  it('refuses every changed byte of the mac', () => {
    const t = signTicket(USER, DRAFT, NOW);
    const head = t.slice(0, t.lastIndexOf('.') + 1);
    const mac = t.slice(head.length);
    for (let i = 0; i < mac.length; i++) {
      const c = mac[i] === 'A' ? 'B' : 'A';
      expect(failure(() => openTicket(head + mac.slice(0, i) + c + mac.slice(i + 1), USER, DRAFT, NOW)), String(i)).toBe(BAD);
    }
  });

  it('refuses a changed time, also one made younger', () => {
    const t = signTicket(USER, DRAFT, NOW - 11 * 60_000);
    const mac = t.split('.')[2];
    expect(failure(() => openTicket(`v1.${NOW}.${mac}`, USER, DRAFT, NOW))).toBe(BAD);
    expect(failure(() => openTicket(`v1.0${NOW - 11 * 60_000}.${mac}`, USER, DRAFT, NOW))).toBe(BAD);
  });

  it('a ticket 11 minutes old ran out of time', () => {
    expect(failure(() => openTicket(signTicket(USER, DRAFT, NOW - 11 * 60_000), USER, DRAFT, NOW))).toBe(OLD);
    expect(failure(() => openTicket(signTicket(USER, DRAFT, NOW - TICKET_MS - 1), USER, DRAFT, NOW))).toBe(OLD);
  });

  it('a ticket from far ahead of the clock is not valid', () => {
    expect(failure(() => openTicket(signTicket(USER, DRAFT, NOW + 5 * 60_000), USER, DRAFT, NOW))).toBe(BAD);
    expect(failure(() => openTicket(signTicket(USER, DRAFT, NOW + 30_000), USER, DRAFT, NOW))).toBe('ok');
  });

  it('a ticket signed with another secret is not valid', () => {
    const t = signTicket(USER, DRAFT, NOW);
    process.env.ACE_TURN_SECRET = Buffer.alloc(32, 9).toString('base64');
    expect(failure(() => openTicket(t, USER, DRAFT, NOW))).toBe(BAD);
  });

  it('refuses anything not of the form', () => {
    const t = signTicket(USER, DRAFT, NOW);
    for (const bad of ['', 'v1', t.replace('v1.', 'v2.'), `${t}A`, t.slice(0, -1), `${t.split('.').slice(0, 2).join('.')}.${'A'.repeat(43)}`, ` ${t}`]) {
      expect(failure(() => openTicket(bad, USER, DRAFT, NOW)), bad).toBe(BAD);
    }
    expect(failure(() => openTicket(undefined as unknown as string, USER, DRAFT, NOW))).toBe(BAD);
  });

  it('refuses a mac spelled with other spare bits in its last character', () => {
    const t = signTicket(USER, DRAFT, NOW);
    const last = t.at(-1)!;
    const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
    const i = alphabet.indexOf(last);
    const twin = alphabet[(i & ~3) | ((i + 1) & 3)]!;
    expect(failure(() => openTicket(t.slice(0, -1) + twin, USER, DRAFT, NOW))).toBe(BAD);
  });
});

describe('the settings of 4.18', () => {
  it('Supabase with no usable turn secret: health off, sign and open answer not_ready', () => {
    process.env.ACE_STORE = 'supabase';
    expect(mailHealth()).toBe('off');
    expect(failure(() => signTicket(USER, DRAFT, NOW))).toBe('not_ready: This part is not set up yet.');
    expect(failure(() => openTicket('v1.1.' + 'A'.repeat(43), USER, DRAFT, NOW))).toBe('not_ready: This part is not set up yet.');
    expect(failure(requireMailWrite)).toBe('not_ready: This part is not set up yet.');
    process.env.ACE_TURN_SECRET = 'too-short';
    expect(mailHealth()).toBe('off');
    process.env.ACE_TURN_SECRET = Buffer.alloc(32, 1).toString('base64');
    expect(mailHealth()).toBe('ready');
    expect(failure(requireMailWrite)).toBe('ok');
  });

  it('memory mode: ready, or drafts when ACE_MAIL_SEND=off', () => {
    expect(mailHealth()).toBe('ready');
    process.env.ACE_MAIL_SEND = 'off';
    expect(mailHealth()).toBe('drafts');
    expect(sendIsOn()).toBe(false);
    expect(failure(requireSendOn)).toBe('mail_send_off: Sending from ACE is off. The draft is in Gmail.');
    process.env.ACE_MAIL_SEND = ' OFF ';
    expect(sendIsOn()).toBe(false);
    process.env.ACE_MAIL_SEND = 'on';
    expect(sendIsOn()).toBe(true);
    process.env.ACE_MAIL_SEND = 'no';
    expect(sendIsOn()).toBe(true);
  });

  it('off wins over drafts', () => {
    process.env.ACE_STORE = 'supabase';
    process.env.ACE_MAIL_SEND = 'off';
    expect(mailHealth()).toBe('off');
  });
});
