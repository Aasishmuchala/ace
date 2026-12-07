import { beforeEach, describe, expect, it } from 'vitest';
import { POST as connect } from '../../app/api/desk/connect/route';
import { POST as reset } from '../../app/api/dev/reset/route';
import { fakeDeskStatus } from '../../lib/desk';
import { getState } from '../../lib/domain/state';
import { readDay } from '../../lib/mcp/items';
import { getStore } from '../../lib/store';
import { DEMO_USER_ID } from '../../lib/store/seed';

process.env.ACE_STORE = 'memory';
process.env.ACE_ASSISTANT = 'stub';
process.env.ACE_DEV_TOKEN = 'dev';

// A request that does not come from one of the app's own screens (the connector, the assistant's state
// block) must never make the server call the desk, however old the stored digest is.

const K = 'desk_0123456789abcdefghijABCDEFGHIJ-_01234567';
const C = JSON.stringify({ app: 'sthyra-desk', v: 1, address: 'https://sthyra-desk.vercel.app/api/v1', key: K });
const T0 = '2026-12-07T02:30:00.000Z';
const LATER = new Date(Date.parse(T0) + 11 * 60_000); // past the 10-minute rule

const post = (path: string, body: unknown) =>
  new Request(`http://localhost${path}`, {
    method: 'POST',
    headers: { authorization: 'Bearer dev', 'x-ace-now': T0, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });

describe('callers that are not the app leave the desk alone', () => {
  beforeEach(async () => {
    expect((await reset(post('/api/dev/reset', { seed: 'design' }))).status).toBe(200);
    expect((await connect(post('/api/desk/connect', { code: C }))).status).toBe(200);
  });

  it('getState with forApp false makes no desk call and builds no desk card', async () => {
    const before = fakeDeskStatus().calls;
    const state = await getState(getStore(), DEMO_USER_ID, LATER, { forApp: false });
    expect(fakeDeskStatus().calls).toBe(before);
    expect('desk' in state.brief).toBe(false);
  });

  it('the connector day read makes no desk call', async () => {
    const before = fakeDeskStatus().calls;
    await readDay(getStore(), DEMO_USER_ID, LATER);
    expect(fakeDeskStatus().calls).toBe(before);
  });

  it('the app state read does refresh an old digest (so the two checks above can fail)', async () => {
    const before = fakeDeskStatus().calls;
    const state = await getState(getStore(), DEMO_USER_ID, LATER);
    expect(fakeDeskStatus().calls).toBeGreaterThan(before);
    expect(state.brief.desk?.connected).toBe(true);
  });
});
