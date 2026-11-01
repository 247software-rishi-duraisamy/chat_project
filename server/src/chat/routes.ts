import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import {
  MESSAGE_PAGE_SIZE,
  MESSAGE_SEARCH_MIN_LENGTH,
  MESSAGE_SEARCH_PAGE_SIZE,
  USER_SEARCH_MIN_LENGTH,
  type ApiError,
  type ConversationListResponse,
  type ConversationResponse,
  type MessagePage,
  type MessageSearchResponse,
  type UserSearchResponse,
} from '@letschat/shared';
import { requireAuth } from '../auth/middleware.js';
import type { TokenService } from '../auth/tokens.js';
import { fieldErrors } from '../auth/validation.js';
import { addGroupRoutes } from './groupRoutes.js';
import type { GroupService } from './groups.js';
import type { ChatNotifier } from './notifier.js';
import type { ChatStore } from './store.js';

export interface ChatDeps {
  chat: ChatStore;
  tokens: TokenService;
}

export interface ConversationDeps extends ChatDeps {
  groups: GroupService;
  notifier: ChatNotifier;
}

const objectId = z.string().regex(/^[a-f0-9]{24}$/i, 'Invalid id');

const searchSchema = z.object({
  q: z
    .string()
    .trim()
    .min(USER_SEARCH_MIN_LENGTH, `Enter at least ${USER_SEARCH_MIN_LENGTH} characters`)
    .max(100),
});
const openDirectSchema = z.object({ userId: objectId });
const messagePageSchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(MESSAGE_PAGE_SIZE),
  before: objectId.optional(),
});

const messageSearchSchema = z.object({
  q: z
    .string()
    .trim()
    .min(MESSAGE_SEARCH_MIN_LENGTH, `Enter at least ${MESSAGE_SEARCH_MIN_LENGTH} characters`)
    .max(100),
  limit: z.coerce.number().int().min(1).max(50).default(MESSAGE_SEARCH_PAGE_SIZE),
  before: objectId.optional(),
});

const NOT_FOUND: ApiError = { error: 'Conversation not found' };

function badRequest(res: Response, error: z.ZodError): void {
  res.status(400).json({ error: 'Invalid input', fields: fieldErrors(error) } satisfies ApiError);
}

const userId = (res: Response) => res.locals.userId as string;

export function createUserRouter({ chat, tokens }: ChatDeps): Router {
  const router = Router();
  router.use(requireAuth(tokens));

  router.get('/search', async (req: Request, res: Response) => {
    const parsed = searchSchema.safeParse(req.query);
    if (!parsed.success) return badRequest(res, parsed.error);

    const body: UserSearchResponse = { users: await chat.searchUsers(parsed.data.q, userId(res)) };
    res.json(body);
  });

  return router;
}

/** Search in the messages of all conversations of the user. */
export function createMessageRouter({ chat, tokens }: ChatDeps): Router {
  const router = Router();
  router.use(requireAuth(tokens));

  router.get('/search', async (req: Request, res: Response) => {
    const parsed = messageSearchSchema.safeParse(req.query);
    if (!parsed.success) return badRequest(res, parsed.error);

    const { q, ...page } = parsed.data;
    const body: MessageSearchResponse = await chat.searchMessages(userId(res), q, page);
    res.json(body);
  });

  return router;
}

export function createConversationRouter({
  chat,
  tokens,
  groups,
  notifier,
}: ConversationDeps): Router {
  const router = Router();
  router.use(requireAuth(tokens));
  addGroupRoutes(router, { groups, notifier });

  router.get('/', async (_req: Request, res: Response) => {
    const body: ConversationListResponse = {
      conversations: await chat.listConversations(userId(res)),
    };
    res.json(body);
  });

  router.post('/direct', async (req: Request, res: Response) => {
    const parsed = openDirectSchema.safeParse(req.body);
    if (!parsed.success) return badRequest(res, parsed.error);
    if (parsed.data.userId === userId(res)) {
      res
        .status(400)
        .json({ error: 'You cannot start a conversation with yourself' } satisfies ApiError);
      return;
    }

    const result = await chat.openDirect(userId(res), parsed.data.userId);
    if (!result) {
      res.status(404).json({ error: 'User not found' } satisfies ApiError);
      return;
    }
    const body: ConversationResponse = { conversation: result.conversation };
    res.status(result.created ? 201 : 200).json(body);
  });

  // A conversation of other users gets 404, not 403, so that nobody can find out which conversations exist.
  router.get('/:id', async (req: Request<{ id: string }>, res: Response) => {
    const conversation = await chat.getConversation(req.params.id, userId(res));
    if (!conversation) {
      res.status(404).json(NOT_FOUND);
      return;
    }
    const body: ConversationResponse = { conversation };
    res.json(body);
  });

  router.get('/:id/messages', async (req: Request<{ id: string }>, res: Response) => {
    const parsed = messagePageSchema.safeParse(req.query);
    if (!parsed.success) return badRequest(res, parsed.error);

    const page = await chat.listMessages(req.params.id, userId(res), parsed.data);
    if (!page) {
      res.status(404).json(NOT_FOUND);
      return;
    }
    const body: MessagePage = page;
    res.json(body);
  });

  return router;
}
