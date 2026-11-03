import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import type { ApiError, CreateUploadResponse } from '@letschat/shared';
import { requireAuth } from '../auth/middleware.js';
import type { TokenService } from '../auth/tokens.js';
import { fieldErrors } from '../auth/validation.js';
import { createRateLimiter, rateLimit, RATE_LIMITS } from '../rateLimit.js';
import { AttachmentError, type MediaService } from './service.js';

export interface MediaDeps {
  media: MediaService;
  tokens: TokenService;
}

const createUploadSchema = z.object({
  conversationId: z.string().regex(/^[a-f0-9]{24}$/i, 'Invalid id'),
  fileName: z.string().min(1).max(500),
  contentType: z.string().min(1).max(200),
  size: z.number().int().positive(),
  width: z.number().int().positive().optional(),
  height: z.number().int().positive().optional(),
  durationMs: z.number().int().positive().optional(),
});

/** The browser can use the redirect again for this time, so that an image does not load twice. */
const REDIRECT_CACHE_SECONDS = 10 * 60;

const userId = (res: Response) => res.locals.userId as string;

/** POST /api/uploads: a signed upload link for a new attachment. */
export function createUploadRouter({ media, tokens }: MediaDeps): Router {
  const router = Router();
  router.use(requireAuth(tokens));
  const limiter = createRateLimiter(RATE_LIMITS.upload);

  router.post(
    '/',
    rateLimit(limiter, (_req, res) => userId(res)),
    async (req: Request, res: Response) => {
      const parsed = createUploadSchema.safeParse(req.body);
      if (!parsed.success) {
        res
          .status(400)
          .json({ error: 'Invalid input', fields: fieldErrors(parsed.error) } satisfies ApiError);
        return;
      }
      try {
        const body: CreateUploadResponse = await media.createUpload(userId(res), parsed.data);
        res.status(201).json(body);
      } catch (err) {
        if (!(err instanceof AttachmentError)) throw err;
        res
          .status(err.code === 'NOT_FOUND' ? 404 : 400)
          .json({ error: err.message } satisfies ApiError);
      }
    },
  );

  return router;
}

/** GET /api/attachments/:id: a redirect to a short-lived download link, for members only. */
export function createAttachmentRouter({ media, tokens }: MediaDeps): Router {
  const router = Router();
  router.use(requireAuth(tokens));

  router.get('/:id', async (req: Request<{ id: string }>, res: Response) => {
    const url = await media.downloadUrl(req.params.id, userId(res));
    if (!url) {
      res.status(404).json({ error: 'Attachment not found' } satisfies ApiError);
      return;
    }
    res.set('Cache-Control', `private, max-age=${REDIRECT_CACHE_SECONDS}`).redirect(302, url);
  });

  return router;
}
