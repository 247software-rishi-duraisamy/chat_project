import type { Request, Response, Router } from 'express';
import { z } from 'zod';
import {
  GROUP_MAX_MEMBERS,
  GROUP_NAME_MAX_LENGTH,
  type ApiError,
  type ConversationResponse,
} from '@letschat/shared';
import { fieldErrors } from '../auth/validation.js';
import { GroupError, type GroupChange, type GroupErrorCode, type GroupService } from './groups.js';
import type { ChatNotifier } from './notifier.js';

export interface GroupRouteDeps {
  groups: GroupService;
  notifier: ChatNotifier;
}

const objectId = z.string().regex(/^[a-f0-9]{24}$/i, 'Invalid id');
const name = z
  .string()
  .trim()
  .min(1, 'Enter a group name')
  .max(GROUP_NAME_MAX_LENGTH, `Use at most ${GROUP_NAME_MAX_LENGTH} characters`);
const userIds = z.array(objectId).max(GROUP_MAX_MEMBERS, 'Too many people');

const createSchema = z.object({
  name,
  memberIds: userIds.min(1, 'Add at least one other person'),
});
const renameSchema = z.object({ name });
const addMembersSchema = z.object({ userIds: userIds.min(1, 'Add at least one person') });
const roleSchema = z.object({ role: z.enum(['admin', 'member']) });

const STATUS: Record<GroupErrorCode, number> = {
  NOT_FOUND: 404,
  NOT_A_GROUP: 400,
  FORBIDDEN: 403,
  INVALID: 400,
  FULL: 400,
};

const actorId = (res: Response) => res.locals.userId as string;

/**
 * Adds the group routes to the conversation router. The router must check the login first.
 * @param router The router that is mounted at /api/conversations.
 */
export function addGroupRoutes(router: Router, { groups, notifier }: GroupRouteDeps): void {
  /** Runs a group change, sends the live updates, and answers with the group or the refusal. */
  async function change(
    res: Response,
    conversationId: string | null,
    run: () => Promise<GroupChange>,
    status = 200,
  ): Promise<void> {
    let result: GroupChange;
    try {
      result = await run();
    } catch (err) {
      if (!(err instanceof GroupError)) throw err;
      res.status(STATUS[err.code]).json({ error: err.message } satisfies ApiError);
      return;
    }

    const id = conversationId ?? result.message.conversationId;
    notifier.messageCreated(result.message, result.memberIds);
    notifier.conversationChanged(id, result.memberIds);
    if (result.removedIds.length > 0) notifier.conversationRemoved(id, result.removedIds);

    if (!result.conversation) {
      // The actor left the group.
      res.status(204).end();
      return;
    }
    res.status(status).json({ conversation: result.conversation } satisfies ConversationResponse);
  }

  function badRequest(res: Response, error: z.ZodError): void {
    res.status(400).json({ error: 'Invalid input', fields: fieldErrors(error) } satisfies ApiError);
  }

  router.post('/group', async (req: Request, res: Response) => {
    const parsed = createSchema.safeParse(req.body);
    if (!parsed.success) return badRequest(res, parsed.error);
    await change(res, null, () => groups.createGroup(actorId(res), parsed.data), 201);
  });

  router.patch('/:id', async (req: Request<{ id: string }>, res: Response) => {
    const parsed = renameSchema.safeParse(req.body);
    if (!parsed.success) return badRequest(res, parsed.error);
    const { id } = req.params;
    await change(res, id, () => groups.rename(id, actorId(res), parsed.data.name));
  });

  router.post('/:id/members', async (req: Request<{ id: string }>, res: Response) => {
    const parsed = addMembersSchema.safeParse(req.body);
    if (!parsed.success) return badRequest(res, parsed.error);
    const { id } = req.params;
    await change(res, id, () => groups.addMembers(id, actorId(res), parsed.data.userIds));
  });

  router.delete(
    '/:id/members/:userId',
    async (req: Request<{ id: string; userId: string }>, res: Response) => {
      const { id, userId } = req.params;
      await change(res, id, () => groups.removeMember(id, actorId(res), userId));
    },
  );

  router.patch(
    '/:id/members/:userId',
    async (req: Request<{ id: string; userId: string }>, res: Response) => {
      const parsed = roleSchema.safeParse(req.body);
      if (!parsed.success) return badRequest(res, parsed.error);
      const { id, userId } = req.params;
      await change(res, id, () => groups.setRole(id, actorId(res), userId, parsed.data.role));
    },
  );
}
