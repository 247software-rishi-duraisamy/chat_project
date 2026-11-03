import mongoose from 'mongoose';
import {
  ATTACHMENT_MAX_BYTES,
  ATTACHMENT_TYPES,
  FILE_NAME_MAX_LENGTH,
  MESSAGE_MAX_ATTACHMENTS,
  VOICE_MAX_DURATION_MS,
  isAudioType,
  isImageType,
  isVideoType,
  type Attachment,
  type CreateUploadRequest,
  type CreateUploadResponse,
} from '@letschat/shared';
import { ConversationModel } from '../chat/models.js';
import { AttachmentModel, type AttachmentDoc } from './models.js';
import type { Storage } from './storage.js';

/** A refused upload or attachment. NOT_FOUND hides conversations and files of other users. */
export class AttachmentError extends Error {
  override name = 'AttachmentError';
  constructor(
    readonly code: 'NOT_FOUND' | 'INVALID',
    message: string,
  ) {
    super(message);
  }
}

/** The largest image side that the server accepts as width or height. */
const MAX_IMAGE_SIDE = 20_000;

const isObjectId = (id: string) => mongoose.isObjectIdOrHexString(id);

const isMember = (conversationId: string, userId: string) =>
  ConversationModel.exists({ _id: conversationId, 'members.userId': userId });

export function toAttachment(
  doc: Omit<AttachmentDoc, 'key' | 'uploaderId' | 'conversationId'>,
): Attachment {
  return {
    id: doc._id.toString(),
    fileName: doc.fileName,
    contentType: doc.contentType,
    size: doc.size,
    width: doc.width ?? null,
    height: doc.height ?? null,
    durationMs: doc.durationMs ?? null,
  };
}

/** Removes path parts and control characters, so that a file name is only a name. */
function cleanFileName(name: string): string {
  const base = name.split(/[/\\]/).at(-1) ?? '';
  const printable = [...base].filter((c) => c.charCodeAt(0) >= 0x20 && c.charCodeAt(0) !== 0x7f);
  return printable.join('').trim().slice(0, FILE_NAME_MAX_LENGTH);
}

const inRange = (value: number | undefined, max: number) =>
  Number.isInteger(value) && value! > 0 && value! <= max ? value! : null;

/**
 * Uploads, attachments and downloads. A file belongs to one conversation. A message can use
 * a file only when its sender uploaded the file to the same conversation.
 * @param deps.storage The S3 storage for the files.
 */
/** The most files that one cleanup run deletes. The next run deletes the rest. */
const ORPHAN_BATCH_SIZE = 500;

export function createMediaService(deps: { storage: Storage }) {
  const { storage } = deps;

  async function release(messageId: string): Promise<void> {
    await AttachmentModel.updateMany({ messageId }, { $set: { messageId: null } });
  }

  return {
    /** Records a new file and returns a signed upload link for it. */
    async createUpload(
      userId: string,
      request: CreateUploadRequest,
    ): Promise<CreateUploadResponse> {
      const { conversationId, contentType, size } = request;
      if (!isObjectId(conversationId) || !(await isMember(conversationId, userId))) {
        throw new AttachmentError('NOT_FOUND', 'Conversation not found');
      }
      if (!ATTACHMENT_TYPES.includes(contentType)) {
        throw new AttachmentError('INVALID', 'This file type is not allowed');
      }
      if (!Number.isInteger(size) || size <= 0 || size > ATTACHMENT_MAX_BYTES) {
        throw new AttachmentError(
          'INVALID',
          `A file can have at most ${ATTACHMENT_MAX_BYTES / 1024 / 1024} MB`,
        );
      }
      const fileName = cleanFileName(request.fileName);
      if (!fileName) throw new AttachmentError('INVALID', 'The file needs a name');

      const _id = new mongoose.Types.ObjectId();
      const image = isImageType(contentType);
      const doc = await AttachmentModel.create({
        _id,
        uploaderId: userId,
        conversationId,
        key: `attachments/${conversationId}/${_id.toString()}`,
        fileName,
        contentType,
        size,
        width: image ? inRange(request.width, MAX_IMAGE_SIDE) : null,
        height: image ? inRange(request.height, MAX_IMAGE_SIDE) : null,
        durationMs: isAudioType(contentType)
          ? inRange(request.durationMs, VOICE_MAX_DURATION_MS)
          : null,
      });
      return {
        attachment: toAttachment(doc.toObject()),
        uploadUrl: await storage.uploadUrl(doc.key, { contentType, size }),
        uploadHeaders: { 'Content-Type': contentType },
      };
    },

    /**
     * Links uploaded files to a message. All files must be uploaded by the user to the conversation,
     * must exist in the storage with the recorded size and type, and must not be in another message.
     * @returns The attachments in the order of the ids.
     */
    async claim(
      attachmentIds: string[],
      target: { userId: string; conversationId: string; messageId: string },
    ): Promise<Attachment[]> {
      const ids = [...new Set(attachmentIds)];
      if (ids.length === 0) return [];
      if (ids.length > MESSAGE_MAX_ATTACHMENTS || !ids.every(isObjectId)) {
        throw new AttachmentError('INVALID', 'Invalid attachments');
      }
      const filter = {
        _id: { $in: ids },
        uploaderId: target.userId,
        conversationId: target.conversationId,
        messageId: null,
      };
      const docs = await AttachmentModel.find(filter).lean<AttachmentDoc[]>();
      if (docs.length !== ids.length) {
        throw new AttachmentError('INVALID', 'An attachment is not available');
      }

      const stored = await Promise.all(docs.map((d) => storage.stat(d.key)));
      const complete = docs.every(
        (d, i) => stored[i]?.size === d.size && stored[i]?.contentType === d.contentType,
      );
      if (!complete)
        throw new AttachmentError('INVALID', 'An attachment is not uploaded completely');

      // The filter stops a parallel message from taking the same files.
      const result = await AttachmentModel.updateMany(filter, {
        $set: { messageId: target.messageId },
      });
      if (result.modifiedCount !== ids.length) {
        await release(target.messageId);
        throw new AttachmentError('INVALID', 'An attachment is not available');
      }
      const byId = new Map(docs.map((d) => [d._id.toString(), toAttachment(d)]));
      return ids.map((id) => byId.get(id)!);
    },

    /** Frees the files of a message that was not stored, so that another message can use them. */
    release,

    /**
     * Deletes the files of a deleted message. The records go first, so that no download link
     * is possible even when the storage fails.
     */
    async discard(messageId: string): Promise<void> {
      const docs = await AttachmentModel.find({ messageId }, { key: 1 }).lean<AttachmentDoc[]>();
      if (docs.length === 0) return;
      await AttachmentModel.deleteMany({ _id: { $in: docs.map((d) => d._id) } });
      await Promise.all(docs.map((d) => storage.remove(d.key)));
    },

    /**
     * Deletes files that no message uses and that were uploaded before the cutoff, for example
     * files that the user uploaded but never sent. A message can take a file until its record goes.
     * @returns The number of deleted files.
     */
    async removeOrphans(uploadedBefore: Date): Promise<number> {
      const docs = await AttachmentModel.find(
        { messageId: null, createdAt: { $lt: uploadedBefore } },
        { _id: 1 },
      )
        .limit(ORPHAN_BATCH_SIZE)
        .lean<AttachmentDoc[]>();
      let removed = 0;
      for (const { _id } of docs) {
        // The filter keeps a file that a message took after the search.
        const doc = await AttachmentModel.findOneAndDelete({
          _id,
          messageId: null,
        }).lean<AttachmentDoc>();
        if (!doc) continue;
        await storage.remove(doc.key);
        removed++;
      }
      return removed;
    },

    /**
     * A download link for a member of the conversation. A file that no message uses yet
     * is visible to its uploader only.
     * @returns Null when the file does not exist or the user may not see it.
     */
    async downloadUrl(attachmentId: string, userId: string): Promise<string | null> {
      if (!isObjectId(attachmentId)) return null;
      const doc = await AttachmentModel.findById(attachmentId).lean<AttachmentDoc>();
      if (!doc) return null;
      const allowed = doc.messageId
        ? await isMember(doc.conversationId.toString(), userId)
        : doc.uploaderId.toString() === userId;
      if (!allowed) return null;
      return storage.downloadUrl(doc.key, {
        contentType: doc.contentType,
        fileName: doc.fileName,
        // Images, videos and voice messages play in the browser. All other files download.
        inline: [isImageType, isVideoType, isAudioType].some((is) => is(doc.contentType)),
      });
    },
  };
}

export type MediaService = ReturnType<typeof createMediaService>;
