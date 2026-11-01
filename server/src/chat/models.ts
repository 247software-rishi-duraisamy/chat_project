import mongoose, { Schema, type InferSchemaType } from 'mongoose';

const memberSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    role: { type: String, enum: ['owner', 'admin', 'member'], required: true },
    joinedAt: { type: Date, required: true, default: Date.now },
    /** The newest message that the member has read. Messages from others after it are unread. */
    lastReadId: { type: Schema.Types.ObjectId, ref: 'Message', default: null },
  },
  { _id: false },
);

/** A copy of the newest message, so that the conversation list needs no message query. */
const lastMessageSchema = new Schema(
  {
    messageId: { type: Schema.Types.ObjectId, required: true },
    senderId: { type: Schema.Types.ObjectId, required: true },
    type: { type: String, enum: ['text', 'system'], required: true },
    preview: { type: String, required: true },
    createdAt: { type: Date, required: true },
  },
  { _id: false },
);

const conversationSchema = new Schema(
  {
    type: { type: String, enum: ['direct', 'group'], required: true },
    name: { type: String, default: null },
    members: { type: [memberSchema], required: true },
    /** For a direct conversation: the two user ids, sorted. The unique index allows one conversation per pair. */
    directKey: { type: String },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    lastMessage: { type: lastMessageSchema, default: null },
    lastActivityAt: { type: Date, required: true, default: Date.now },
  },
  { timestamps: true },
);

conversationSchema.index(
  { directKey: 1 },
  { unique: true, partialFilterExpression: { directKey: { $type: 'string' } } },
);
conversationSchema.index({ 'members.userId': 1, lastActivityAt: -1 });

/** A copy of the attachment data, so that a message page needs no attachment query. */
const messageAttachmentSchema = new Schema(
  {
    attachmentId: { type: Schema.Types.ObjectId, ref: 'Attachment', required: true },
    fileName: { type: String, required: true },
    contentType: { type: String, required: true },
    size: { type: Number, required: true },
    width: { type: Number, default: null },
    height: { type: Number, default: null },
    durationMs: { type: Number, default: null },
  },
  { _id: false },
);

/** One reaction of one member. A message has each pair of user and emoji at most once. */
const reactionSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    emoji: { type: String, required: true },
  },
  { _id: false },
);

const messageSchema = new Schema(
  {
    conversationId: { type: Schema.Types.ObjectId, ref: 'Conversation', required: true },
    senderId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    type: { type: String, enum: ['text', 'system'], required: true, default: 'text' },
    // Empty for a message with attachments only. Mongoose treats '' as missing for "required".
    text: { type: String, default: '' },
    attachments: { type: [messageAttachmentSchema], default: [] },
    reactions: { type: [reactionSchema], default: [] },
    replyToId: { type: Schema.Types.ObjectId, ref: 'Message', default: null },
    clientId: { type: String, default: null },
    editedAt: { type: Date, default: null },
    deletedAt: { type: Date, default: null },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);

// ObjectIds grow over time, so _id gives the message order and the page cursor.
messageSchema.index({ conversationId: 1, _id: -1 });
messageSchema.index(
  { conversationId: 1, senderId: 1, clientId: 1 },
  { unique: true, partialFilterExpression: { clientId: { $type: 'string' } } },
);

export type ConversationDoc = InferSchemaType<typeof conversationSchema> & {
  _id: mongoose.Types.ObjectId;
};
export type MessageDoc = InferSchemaType<typeof messageSchema> & {
  _id: mongoose.Types.ObjectId;
  createdAt: Date;
};

export const ConversationModel = mongoose.model('Conversation', conversationSchema);
export const MessageModel = mongoose.model('Message', messageSchema);
