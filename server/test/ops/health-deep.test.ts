import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { GET as health } from '../../app/api/health/route';
import { HealthResponse } from '../../lib/contract';

// 4.4: `GET /api/health?deep=1` "adds `db_ms` from one real database round trip".

const SECRET = 'x'.repeat(40);
const env = { ...process.env };

beforeEach(() => {
  process.env.ACE_STORE = 'memory';
  process.env.CRON_SECRET = SECRET;
});
afterEach(() => {
  process.env = { ...env };
});

describe('deep health', () => {
  it('reports the round trip as db_ms', async () => {
    const r = await (health as (r: Request) => Promise<Response>)(
      new Request('http://localhost/api/health?deep=1', { headers: { authorization: `Bearer ${SECRET}` } }),
    );
    expect(r.status).toBe(200);
    const body = await r.json();
    expect(HealthResponse.safeParse(body).success).toBe(true);
    expect(typeof body.db_ms).toBe('number');
    expect(body.db_ms).toBeGreaterThanOrEqual(0);
    // the name the deploy notes and the burst script's readers already know stays
    expect(body.read_ms).toBe(body.db_ms);
  });

  it('plain health has neither', async () => {
    const body = await (await (health as (r: Request) => Promise<Response>)(new Request('http://localhost/api/health'))).json();
    expect(body).not.toHaveProperty('db_ms');
    expect(body).not.toHaveProperty('read_ms');
  });
});
