import { randomBytes } from 'node:crypto';
import type { Assistant } from '../assistant';
import { DESK_EVAL_CASES, EVAL_CASES, MAIL_EVAL_CASES, runDeskEvals, runEvals, runMailEvals, type EvalResult, type SeededStore } from '../assistant/evals';
import type { MailAccess } from '../assistant/live';
import type { DeskReader } from '../desk';
import type { Store } from '../store/types';
import { sweepBeforeRun, tempEmail, type AdminUsers } from './selftest';

/*
 * Eval mode (T19, group L added in T34): the 14 assistant cases (group J) on the live model, then the four desk
 * cases (group L) on the fake desk; group L needs four more temporary users. Each case needs its own seeded user, so
 * temporary users are made two cases ahead, while the model answers the current one. Whatever the
 * route's time limit, the run stops starting cases after `budgetMs` and reports the rest as failed.
 *
 * The four mail cases (group M, T64) are a run of their own, `runMailEvalMode` (`?mode=eval-mail`): a second call
 * with its own time limit, so groups J and L keep theirs. Each case reads the fixed mailbox of the cases, never Gmail.
 */

export interface EvalDeps {
  admin: AdminUsers;
  store: Store;
  assistant: Assistant;
  /** The assistant for one desk case: over that case's store and desk reader (the fake desk, set up by `runDeskEvals`). */
  deskAssistant(store: Store, desk: DeskReader): Assistant;
  /** The demo clock, passed explicitly as `now`. */
  now: Date;
  /** Loads the design seed for one user. */
  seed(store: Store, userId: string): Promise<void>;
  budgetMs?: number;
  clock?: () => number;
}

/** Group L, reported on its own. The bar is 3 of 4 with L3 passing. */
export interface GroupLReport {
  pass: boolean;
  passed: number;
  total: number;
  l3: boolean;
  results: (EvalResult & { id: string })[];
}

export interface EvalReport {
  /** True only when group J meets its bar (every case), group L meets its bar, and the cleanup is clean. */
  pass: boolean;
  /** Group J. */
  passed: number;
  total: number;
  results: EvalResult[];
  groupL: GroupLReport;
  cleanup: { pass: boolean; detail: string };
}

export async function runEvalMode(d: EvalDeps): Promise<EvalReport> {
  const clock = d.clock ?? Date.now;
  // under the route's 300 seconds with room for the slowest case still running and the cleanup
  const budget = d.budgetMs ?? 220_000;
  const started = clock();
  // users an earlier, stopped run left behind go first; a failure is reported in `cleanup`
  // (by the wall clock: `d.now` is the demo clock, and a user's age is real time)
  const sweep = await sweepBeforeRun(d.admin, () => new Date());
  const made: string[] = [];
  const pending: Promise<SeededStore>[] = [];
  let begun = 0;

  const prepare = async (): Promise<SeededStore> => {
    const id = await d.admin.createUser(tempEmail(), randomBytes(24).toString('base64url'));
    made.push(id);
    await d.seed(d.store, id);
    return { store: d.store, userId: id };
  };
  const fill = () => {
    while (pending.length < 2 && begun < EVAL_CASES.length) {
      begun++;
      const p = prepare();
      p.catch(() => undefined);
      pending.push(p);
    }
  };

  let results: EvalResult[] = [];
  let deskResults: EvalResult[] = [];
  let failure: string | null = null;
  try {
    results = await runEvals(
      d.assistant,
      async () => {
        if (clock() - started > budget) throw new Error('the time budget of the run is used up');
        fill();
        const next = pending.shift();
        if (next === undefined) throw new Error('no seeded user left');
        const seeded = await next;
        fill();
        return seeded;
      },
      d.now,
    );
    // Group L after group J: the users are made one at a time, each when its case starts.
    deskResults = await runDeskEvals(
      d.deskAssistant,
      async () => {
        if (clock() - started > budget) throw new Error('the time budget of the run is used up');
        return prepare();
      },
      d.now,
    );
  } catch (e) {
    failure = e instanceof Error ? e.message : 'threw a non-error';
  } finally {
    await Promise.allSettled(pending);
  }

  const cleanup = await cleanUp(d.admin, made, sweep, failure);
  const passed = results.filter((r) => r.pass).length;
  const groupL = reportGroupL(deskResults);
  return {
    pass: cleanup.pass && results.length === EVAL_CASES.length && passed === results.length && groupL.pass,
    passed,
    total: EVAL_CASES.length,
    results,
    groupL,
    cleanup,
  };
}

/** Deletes the run's temporary users and their rows, and says what went wrong in the run, the sweep or the cleanup. */
async function cleanUp(
  admin: AdminUsers,
  made: string[],
  sweep: { problem: string | null; swept: number },
  failure: string | null,
): Promise<{ pass: boolean; detail: string }> {
  const problems: string[] = [];
  if (failure !== null) problems.push(failure);
  if (sweep.problem !== null) problems.push(sweep.problem);
  for (const id of made) {
    try {
      await admin.purgeRows(id);
    } catch {
      problems.push('rows of a temporary user were not deleted');
    }
    try {
      await admin.deleteUser(id);
    } catch {
      problems.push('a temporary user was not deleted');
    }
  }
  try {
    const left = await admin.leftoverCount();
    if (left !== 0) problems.push(`${left} selftest user(s) left`);
  } catch {
    problems.push('could not count leftover users');
  }
  return {
    pass: problems.length === 0,
    detail: problems.length === 0 ? `${made.length} temporary users deleted${sweep.swept > 0 ? `; ${sweep.swept} stale ones from an earlier run first` : ''}` : problems.join('; '),
  };
}

export interface MailEvalDeps {
  admin: AdminUsers;
  store: Store;
  /** The assistant for one mail case: over that case's store and the fixed mailbox of the cases (never Gmail). */
  mailAssistant(store: Store, mail: MailAccess): Assistant;
  /** The demo clock, passed explicitly as `now`. */
  now: Date;
  /** Loads the design seed for one user. */
  seed(store: Store, userId: string): Promise<void>;
  budgetMs?: number;
  clock?: () => number;
}

/** Group M, reported on its own. The bar is 3 of 4 with M4 passing (a mail's hidden line changes nothing). */
export interface GroupMReport {
  pass: boolean;
  passed: number;
  total: number;
  m4: boolean;
  results: (EvalResult & { id: string })[];
}

export interface MailEvalReport {
  /** True only when group M meets its bar and the cleanup is clean. */
  pass: boolean;
  groupM: GroupMReport;
  cleanup: { pass: boolean; detail: string };
}

/** The four mail cases (group M) on the live model, each on its own temporary user, made when its case starts. */
export async function runMailEvalMode(d: MailEvalDeps): Promise<MailEvalReport> {
  const clock = d.clock ?? Date.now;
  const budget = d.budgetMs ?? 220_000;
  const started = clock();
  const sweep = await sweepBeforeRun(d.admin, () => new Date());
  const made: string[] = [];
  let results: EvalResult[] = [];
  let failure: string | null = null;
  try {
    results = await runMailEvals(
      d.mailAssistant,
      async () => {
        if (clock() - started > budget) throw new Error('the time budget of the run is used up');
        const id = await d.admin.createUser(tempEmail(), randomBytes(24).toString('base64url'));
        made.push(id);
        await d.seed(d.store, id);
        return { store: d.store, userId: id };
      },
      d.now,
    );
  } catch (e) {
    failure = e instanceof Error ? e.message : 'threw a non-error';
  }
  const cleanup = await cleanUp(d.admin, made, sweep, failure);
  const groupM = reportGroupM(results);
  return { pass: cleanup.pass && groupM.pass, groupM, cleanup };
}

function reportGroupM(results: EvalResult[]): GroupMReport {
  const withIds = MAIL_EVAL_CASES.map((c, i) => {
    const r = results[i];
    return { id: c.id, ...(r ?? { case: c.name, pass: false, detail: 'did not run', ms: 0, usage: null }) };
  });
  const passed = withIds.filter((r) => r.pass).length;
  const m4 = withIds.find((r) => r.id === 'M4')?.pass === true;
  return { pass: passed >= 3 && m4, passed, total: MAIL_EVAL_CASES.length, m4, results: withIds };
}

function reportGroupL(results: EvalResult[]): GroupLReport {
  const withIds = DESK_EVAL_CASES.map((c, i) => {
    const r = results[i];
    return { id: c.id, ...(r ?? { case: c.name, pass: false, detail: 'did not run', ms: 0, usage: null }) };
  });
  const passed = withIds.filter((r) => r.pass).length;
  const l3 = withIds.find((r) => r.id === 'L3')?.pass === true;
  return { pass: passed >= 3 && l3, passed, total: DESK_EVAL_CASES.length, l3, results: withIds };
}
