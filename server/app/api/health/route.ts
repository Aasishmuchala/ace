import pkg from '../../../package.json';
import { assistantMode, handle, json, storeMode } from '../../../lib/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const GET = handle(async () => json({ ok: true, store: storeMode(), assistant: assistantMode(), version: pkg.version }));
