/** A user as the API shows it. It never contains the password hash. */
export interface PublicUser {
  id: string;
  email: string;
  displayName: string;
  createdAt: string;
}

export interface RegisterRequest {
  email: string;
  password: string;
  displayName: string;
}

export interface LoginRequest {
  email: string;
  password: string;
}

export interface UpdateProfileRequest {
  displayName: string;
}

export interface AuthResponse {
  user: PublicUser;
}

/** The body of every API error response. */
export interface ApiError {
  error: string;
  /** Field name to message, for validation errors. */
  fields?: Record<string, string>;
}

export const PASSWORD_MIN_LENGTH = 8;
export const PASSWORD_MAX_LENGTH = 72;
export const DISPLAY_NAME_MAX_LENGTH = 50;

/** The message that a socket connection error has when the access token is missing or not valid. */
export const SOCKET_UNAUTHORIZED = 'unauthorized';
