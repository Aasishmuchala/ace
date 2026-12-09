import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

// T72: who may reach Gmail's send, as tests of the source. The reply walk (routes.test.ts) shows what the three
// mail routes do; this shows that nothing else in the server can do it: no tool, op, relay step, connector call or
// cron names the send, a draft or a ticket. A new caller has to change this file, which is the point.

const ROOT = join(__dirname, '../..');
function files(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? files(p) : /\.(ts|tsx)$/.test(f) && !/\.test\.ts$/.test(f) ? [p] : [];
  });
}
const rel = (f: string): string => relative(ROOT, f).split('\\').join('/');
const sources = [...files(join(ROOT, 'lib')), ...files(join(ROOT, 'app'))];
const text = (f: string): string => readFileSync(f, 'utf8');
/** The source files that hold a match, as paths from `server/`. */
const holding = (re: RegExp): string[] => sources.filter((f) => re.test(text(f))).map(rel).sort();

describe('who may send a mail', () => {
  it('the send is named in two files: where it is written, and the route of his tap', () => {
    expect(holding(/\bsendDraft\b/)).toEqual(['app/api/mail/send/route.ts', 'lib/mail/gmail.ts']);
    expect(holding(/drafts\/send/)).toEqual(['lib/mail/gmail.ts']);
  });

  it('a draft is made in one place and asked for by one route', () => {
    expect(holding(/\bcreateDraft\b/)).toEqual(['lib/mail/gmail.ts', 'lib/mail/reply.ts']);
    expect(holding(/import \{[^}]*\bdraft\b[^}]*\} from '[^']*\/mail(\/reply)?'/)).toEqual(['app/api/mail/draft/route.ts']);
  });

  it('a ticket is signed by the draft route and opened by the send route, nowhere else', () => {
    expect(holding(/\bsignTicket\b/)).toEqual(['app/api/mail/draft/route.ts', 'lib/mail/ticket.ts']);
    expect(holding(/\bopenTicket\b/)).toEqual(['app/api/mail/send/route.ts', 'lib/mail/ticket.ts']);
  });

  it('the assistant, the connector, the ops, the cron and every other route never name the send, a draft or a ticket', () => {
    const closed = sources.filter((f) => !/^(lib\/mail\/|lib\/contract\/|app\/api\/mail\/)/.test(rel(f)));
    expect(closed.length).toBeGreaterThan(60);
    for (const f of closed) {
      expect(text(f), rel(f)).not.toMatch(/sendDraft|createDraft|drafts\/send|signTicket|openTicket|api\/mail\/(send|draft)/);
    }
  });

  it("the assistant's way into Gmail has four members, none of which writes", () => {
    const src = text(join(ROOT, 'lib/assistant/live.ts'));
    const body = /export interface MailAccess \{([\s\S]*?)\n\}/.exec(src)?.[1] ?? '';
    const methods = [...body.matchAll(/^\s{2}(\w+)[:(]/gm)].map((m) => m[1]);
    expect(methods.sort()).toEqual(['health', 'inbox', 'read', 'resolve']);
  });
});

describe('what the server can ask of Gmail', () => {
  const gmail = text(join(ROOT, 'lib/mail/gmail.ts'));

  it('one fetch in the mail code, and one address', () => {
    const fetches = sources
      .filter((f) => rel(f).startsWith('lib/mail/') || rel(f).startsWith('app/api/mail/'))
      .flatMap((f) => (text(f).match(/\bfetch\(/g) ?? []).map(() => rel(f)));
    expect(fetches).toEqual(['lib/mail/gmail.ts']);
    expect(holding(/googleapis\.com/)).toEqual(['lib/mail/gmail.ts']);
    expect(gmail).toMatch(/fetch\(`\$\{gmailBase\(\)\}\/gmail\/v1\/users\/me\/\$\{path\}`/);
    expect(gmail).toMatch(/redirect: 'manual'/);
  });

  it('exactly the six calls of 4.19', () => {
    const calls = [...gmail.matchAll(/\bcall\(token, '(read|draft|send)', '(GET|POST)', ['`]([^'`?$]*)/g)].map((m) => `${m[1]} ${m[2]} ${m[3]}`);
    expect(calls).toEqual(['read GET profile', 'read GET threads', 'read GET threads/', 'read GET messages/', 'draft POST drafts', 'send POST drafts/send']);
    // the six uses and the function itself: no call written another way
    expect((gmail.match(/\bcall\(/g) ?? []).length).toBe(7);
  });
});
