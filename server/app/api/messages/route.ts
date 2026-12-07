import { MessagesQuery } from '../../../lib/contract';
import { requireUser } from '../../../lib/auth';
import { ApiError, handle, json, toMessage } from '../../../lib/http';
import { getStore } from '../../../lib/store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const GET = handle(async (req: Request) => {
  const { userId } = await requireUser(req);
  const url = new URL(req.url);
  const parsed = MessagesQuery.safeParse({
    before: url.searchParams.get('before') ?? undefined,
    limit: url.searchParams.get('limit') ?? undefined,
  });
  if (!parsed.success) throw new ApiError('bad_request', 'The query is not valid.');
  const { messages, has_more } = await getStore().listMessages(userId, { before: parsed.data.before, limit: parsed.data.limit });
  return json({ messages: messages.map(toMessage), has_more });
});
