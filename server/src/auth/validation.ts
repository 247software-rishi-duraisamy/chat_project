import {
  DISPLAY_NAME_MAX_LENGTH,
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
} from '@letschat/shared';
import { z } from 'zod';

const email = z.string().trim().toLowerCase().pipe(z.email('Enter a valid email address'));

// bcrypt uses only the first 72 bytes, so the limit is in bytes, not characters.
const password = z
  .string()
  .min(PASSWORD_MIN_LENGTH, `Password must be at least ${PASSWORD_MIN_LENGTH} characters`)
  .refine((p) => Buffer.byteLength(p, 'utf8') <= PASSWORD_MAX_LENGTH, 'Password is too long');

const displayName = z
  .string()
  .trim()
  .min(1, 'Enter a display name')
  .max(
    DISPLAY_NAME_MAX_LENGTH,
    `Display name must be at most ${DISPLAY_NAME_MAX_LENGTH} characters`,
  );

export const registerSchema = z.object({
  email,
  password,
  displayName,
});

export const profileSchema = z.object({ displayName });

export const loginSchema = z.object({
  email,
  password: z.string().min(1, 'Enter your password'),
});

/** Field name to the first message for that field. */
export function fieldErrors(error: z.ZodError): Record<string, string> {
  const fields: Record<string, string> = {};
  for (const issue of error.issues) {
    const key = String(issue.path[0] ?? 'form');
    fields[key] ??= issue.message;
  }
  return fields;
}
