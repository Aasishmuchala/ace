import { DeviceRequest } from '../../../lib/contract';
import { requireUser } from '../../../lib/auth';
import { ApiError, handle, json, nowFor, readBody } from '../../../lib/http';
import { getStore, requireServiceAccess } from '../../../lib/store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Devices are a server-only table: without the secret key (session access) both methods answer 503 `not_ready`.

// An APNs device token is hex (64 characters today; Apple may make it longer). It goes into a request path.
const TOKEN = /^[0-9a-f]{64,400}$/;

async function readDevice(req: Request) {
  const body = await readBody(req, DeviceRequest);
  const apns_token = body.apns_token.trim().toLowerCase();
  if (!TOKEN.test(apns_token)) throw new ApiError('bad_request', 'The device token is not valid.');
  return { apns_token, env: body.env };
}

/** Registers the device, or updates its env when the token is already known. */
export const POST = handle(async (req: Request) => {
  const { userId } = await requireUser(req);
  requireServiceAccess();
  const d = await readDevice(req);
  await getStore().upsertDevice(userId, { ...d, updated_at: nowFor(req).toISOString() });
  return json({ ok: true });
});

/** Removes the device; removing an unknown one is fine. */
export const DELETE = handle(async (req: Request) => {
  const { userId } = await requireUser(req);
  requireServiceAccess();
  const d = await readDevice(req);
  await getStore().deleteDevice(userId, d.apns_token);
  return json({ ok: true });
});
