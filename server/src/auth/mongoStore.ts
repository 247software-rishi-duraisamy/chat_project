import mongoose, { Schema, type InferSchemaType } from 'mongoose';
import { EmailTakenError, type AuthStore, type SessionRecord, type UserRecord } from './store.js';

const userSchema = new Schema(
  {
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    displayName: { type: String, required: true, trim: true },
    passwordHash: { type: String, required: true },
    /** The time when the last connection of the user closed. */
    lastSeenAt: { type: Date, default: null },
  },
  { timestamps: true },
);

const sessionSchema = new Schema({
  userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  tokenId: { type: String, required: true },
  // MongoDB deletes the session when expiresAt is in the past.
  expiresAt: { type: Date, required: true, index: { expires: 0 } },
});

type UserDoc = InferSchemaType<typeof userSchema> & { _id: mongoose.Types.ObjectId };
type SessionDoc = InferSchemaType<typeof sessionSchema> & { _id: mongoose.Types.ObjectId };

export const UserModel = mongoose.model('User', userSchema);
export const SessionModel = mongoose.model('Session', sessionSchema);

const DUPLICATE_KEY = 11000;

function toUser(doc: UserDoc): UserRecord {
  return {
    id: doc._id.toString(),
    email: doc.email,
    displayName: doc.displayName,
    passwordHash: doc.passwordHash,
    createdAt: doc.createdAt,
  };
}

function toSession(doc: SessionDoc): SessionRecord {
  return {
    id: doc._id.toString(),
    userId: doc.userId.toString(),
    tokenId: doc.tokenId,
    expiresAt: doc.expiresAt,
  };
}

const isObjectId = (id: string) => mongoose.isObjectIdOrHexString(id);

export function createMongoStore(): AuthStore {
  return {
    async createUser(input) {
      try {
        const doc = await UserModel.create(input);
        return toUser(doc.toObject() as UserDoc);
      } catch (err) {
        if ((err as { code?: number }).code === DUPLICATE_KEY) throw new EmailTakenError();
        throw err;
      }
    },
    async findUserByEmail(email) {
      const doc = await UserModel.findOne({ email: email.toLowerCase() }).lean<UserDoc>();
      return doc ? toUser(doc) : null;
    },
    async findUserById(id) {
      if (!isObjectId(id)) return null;
      const doc = await UserModel.findById(id).lean<UserDoc>();
      return doc ? toUser(doc) : null;
    },
    async updateDisplayName(id, displayName) {
      if (!isObjectId(id)) return null;
      const doc = await UserModel.findByIdAndUpdate(
        id,
        { displayName },
        { returnDocument: 'after', runValidators: true },
      ).lean<UserDoc>();
      return doc ? toUser(doc) : null;
    },
    async createSession(input) {
      const doc = await SessionModel.create(input);
      return toSession(doc.toObject() as SessionDoc);
    },
    async findSession(id) {
      if (!isObjectId(id)) return null;
      const doc = await SessionModel.findById(id).lean<SessionDoc>();
      return doc ? toSession(doc) : null;
    },
    async rotateSession(id, tokenId, expiresAt) {
      if (!isObjectId(id)) return;
      await SessionModel.updateOne({ _id: id }, { tokenId, expiresAt });
    },
    async deleteSession(id) {
      if (!isObjectId(id)) return;
      await SessionModel.deleteOne({ _id: id });
    },
  };
}
