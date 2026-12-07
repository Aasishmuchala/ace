import { getDomain } from '../domain/instance';
import { handle, json, nowFor } from '../http';
import { requireOpsSecret } from '../ops/auth';
import { getStore } from '../store';
import { routeJobDeps, runJob, type JobKind } from './jobs';

/** The GET handler of `/api/cron/{kind}`: `Bearer ${CRON_SECRET}`, the clock of 4.1, `?force=1`. */
export function cronHandler(kind: JobKind): (req: Request) => Promise<Response> {
  return handle(async (req: Request) => {
    requireOpsSecret(req);
    const now = nowFor(req);
    const force = new URL(req.url).searchParams.get('force') === '1';
    const domain = getDomain();
    return json(await runJob(kind, now, force, routeJobDeps(getStore(), (userId, at) => domain.ensureRollover(userId, at))));
  });
}
