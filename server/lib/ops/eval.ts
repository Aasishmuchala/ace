import { randomBytes, randomUUID } from 'node:crypto';
import type { Assistant } from '../assistant';
import { EVAL_CASES, runEvals, type EvalResult, type SeededStore } from '../assistant/evals';
import type { Store } from '../store/types';
import type { AdminUsers } from './selftest';

/*
 * Eval mode (T19): the 11 assistant cases on the live model. Each case needs its own seeded user, so
 * temporary users are made two cases ahead, while the model answers the current one. Whatever the
 * route's time limit, the run stops starting cases after `budgetMs` and reports the rest as failed.
 */

export interface EvalDeps {
  admin: AdminUsers;
  store: Store;
  assistant: Assistant;
  /** The demo clock, passed explicitly as `now`. */
  now: Date;
  /** Loads the design seed for one user. */
  seed(store: Store, userId: string): Promise<void>;
  budgetMs?: number;
  clock?: () => number;
}

export interface EvalReport {
  pass: boolean;
  passed: number;
  total: number;
  results: EvalResult[];
  cleanup: { pass: boolean; detail: string };
}

export async function runEvalMode(d: EvalDeps): Promise<EvalReport> {
  const clock = d.clock ?? Date.now;
  const budget = d.budgetMs ?? 270_000;
  const started = clock();
  const made: string[] = [];
  const pending: Promise<SeededStore>[] = [];
  let begun = 0;

  const prepare = async (): Promise<SeededStore> => {
    const id = await d.admin.createUser(`selftest-${randomUUID()}@ace.invalid`, randomBytes(24).toString('base64url'));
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
  } catch (e) {
    failure = e instanceof Error ? e.message : 'threw a non-error';
  } finally {
    await Promise.allSettled(pending);
  }

  const problems: string[] = [];
  if (failure !== null) problems.push(failure);
  for (const id of made) {
    try {
      await d.admin.purgeRows(id);
    } catch {
      problems.push('rows of a temporary user were not deleted');
    }
    try {
      await d.admin.deleteUser(id);
    } catch {
      problems.push('a temporary user was not deleted');
    }
  }
  try {
    const left = await d.admin.leftoverCount();
    if (left !== 0) problems.push(`${left} selftest user(s) left`);
  } catch {
    problems.push('could not count leftover users');
  }

  const passed = results.filter((r) => r.pass).length;
  return {
    pass: problems.length === 0 && results.length === EVAL_CASES.length && passed === results.length,
    passed,
    total: EVAL_CASES.length,
    results,
    cleanup: { pass: problems.length === 0, detail: problems.length === 0 ? `${made.length} temporary users deleted` : problems.join('; ') },
  };
}
