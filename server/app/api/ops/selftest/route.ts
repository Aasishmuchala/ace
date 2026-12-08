import { ApiError, handle, json, storeMode } from '../../../../lib/http';
import { requireOpsSecret } from '../../../../lib/ops/auth';
import { requireServiceAccess } from '../../../../lib/store';
import { realEvalDeps, realMailEvalDeps, realSelftestDeps } from '../../../../lib/ops/deps';
import { runEvalMode, runMailEvalMode } from '../../../../lib/ops/eval';
import { runSelftest } from '../../../../lib/ops/selftest';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
// Live model turns take a while; vercel.json holds the same 300 for this file.
export const maxDuration = 300;

export const POST = handle(async (req: Request) => {
  requireOpsSecret(req);
  if (storeMode() !== 'supabase') throw new ApiError('not_found', 'Not found.');
  // the self-test makes and removes users with the secret key: without it, 503 `not_ready`
  requireServiceAccess();
  const mode = new URL(req.url).searchParams.get('mode');
  if (mode === 'eval') return json(await runEvalMode(realEvalDeps()));
  if (mode === 'eval-mail') return json(await runMailEvalMode(realMailEvalDeps()));
  if (mode !== null && mode !== '') throw new ApiError('bad_request', 'Unknown mode.');
  return json(await runSelftest(realSelftestDeps(new URL(req.url).origin)));
});
