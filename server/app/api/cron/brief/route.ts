import { cronHandler } from '../../../../lib/push/cron';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const GET = cronHandler('brief');
