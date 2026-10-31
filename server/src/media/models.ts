import mongoose, { Schema, type InferSchemaType } from 'mongoose';

/** An uploaded file. messageId is null until a message uses the file. */
const attachmentSchema = new Schema(
  {
    uploaderId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    conversationId: { type: Schema.Types.ObjectId, ref: 'Conversation', required: true },
    /** The object key in the storage bucket. */
    key: { type: String, required: true },
    fileName: { type: String, required: true },
    contentType: { type: String, required: true },
    size: { type: Number, required: true },
    width: { type: Number, default: null },
    height: { type: Number, default: null },
    durationMs: { type: Number, default: null },
    messageId: { type: Schema.Types.ObjectId, ref: 'Message', default: null },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);

// A failed send frees the files of its message.
attachmentSchema.index(
  { messageId: 1 },
  { partialFilterExpression: { messageId: { $type: 'objectId' } } },
);

export type AttachmentDoc = InferSchemaType<typeof attachmentSchema> & {
  _id: mongoose.Types.ObjectId;
};

export const AttachmentModel = mongoose.model('Attachment', attachmentSchema);
