export interface UserRecord {
  id: string;
  email: string;
  displayName: string;
  passwordHash: string;
  createdAt: Date;
}

/** One logged-in device. The refresh token is valid only while its tokenId matches. */
export interface SessionRecord {
  id: string;
  userId: string;
  tokenId: string;
  expiresAt: Date;
}

export class EmailTakenError extends Error {
  constructor() {
    super('Email is already registered');
  }
}

/** The data access that auth needs. MongoDB implements it in production. */
export interface AuthStore {
  /** Throws EmailTakenError when the email is already registered. */
  createUser(input: Omit<UserRecord, 'id' | 'createdAt'>): Promise<UserRecord>;
  findUserByEmail(email: string): Promise<UserRecord | null>;
  findUserById(id: string): Promise<UserRecord | null>;
  /** Returns the changed user, or null when the user does not exist. */
  updateDisplayName(id: string, displayName: string): Promise<UserRecord | null>;
  createSession(input: Omit<SessionRecord, 'id'>): Promise<SessionRecord>;
  findSession(id: string): Promise<SessionRecord | null>;
  rotateSession(id: string, tokenId: string, expiresAt: Date): Promise<void>;
  deleteSession(id: string): Promise<void>;
}
