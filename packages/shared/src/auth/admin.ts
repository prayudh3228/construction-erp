import { z } from 'zod';
import { PASSWORD_MAX_LENGTH } from './password-policy.js';
import { roleKeySchema } from '../access/roles-api.js';

/**
 * User administration (Phase 2c). Since Phase 3 it needs the `users` permission (view, create,
 * edit) rather than the Admin role. Every rule is enforced by the API.
 */

/** Lower-case letters, digits, dot, dash, underscore; 3 to 50 characters; starts with a letter or digit. */
export const USERNAME_PATTERN = /^[a-z0-9][a-z0-9._-]{2,49}$/;

export const usernameSchema = z
  .string()
  .trim()
  .toLowerCase()
  .regex(USERNAME_PATTERN, 'Use 3 to 50 lower-case letters, digits, dots, dashes or underscores.');

const emailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .max(200)
  .pipe(z.email('Enter a valid email address.'));

export const adminUserSchema = z.object({
  id: z.uuid(),
  username: z.string(),
  displayName: z.string(),
  email: z.string().nullable(),
  role: roleKeySchema,
  roleName: z.string(),
  status: z.enum(['active', 'deactivated']),
  mfaEnabled: z.boolean(),
  mustChangePassword: z.boolean(),
  /** Locked right now after too many wrong tries. */
  locked: z.boolean(),
  lastLoginAt: z.string().nullable(),
  createdAt: z.string(),
  deactivatedAt: z.string().nullable(),
});
export type AdminUser = z.infer<typeof adminUserSchema>;

/** The signed-in admin's own password, asked again for actions that grant access. */
const adminPasswordSchema = z
  .string()
  .min(1, 'Enter your password.')
  .max(PASSWORD_MAX_LENGTH * 4);

export const createUserRequestSchema = z.object({
  username: usernameSchema,
  displayName: z.string().trim().min(1, 'Enter a name.').max(120),
  email: emailSchema.optional(),
  role: roleKeySchema,
  /** Creating an account grants access: the admin confirms with their own password. */
  password: adminPasswordSchema,
});
export type CreateUserRequest = z.infer<typeof createUserRequestSchema>;

export const updateUserRequestSchema = z
  .object({
    displayName: z.string().trim().min(1, 'Enter a name.').max(120),
    /** null removes the email. */
    email: emailSchema.nullable(),
    role: roleKeySchema,
    /** Needed when the role changes (that changes what the person may do). */
    password: adminPasswordSchema,
  })
  .partial()
  .refine((v) => Object.keys(v).some((k) => k !== 'password'), 'Nothing to change.');
export type UpdateUserRequest = z.infer<typeof updateUserRequestSchema>;

/** Sensitive admin actions ask for the admin's own password again. */
export const adminConfirmRequestSchema = z.object({
  password: z
    .string()
    .min(1, 'Enter your password.')
    .max(PASSWORD_MAX_LENGTH * 4),
});

/** A new temporary password, shown to the admin ONCE. The user must change it at first sign-in. */
export const temporaryPasswordResponseSchema = z.object({
  user: adminUserSchema,
  temporaryPassword: z.string(),
});
export type TemporaryPasswordResponse = z.infer<typeof temporaryPasswordResponseSchema>;

export const ADMIN_ERROR_CODES = {
  forbidden: 'FORBIDDEN',
  usernameTaken: 'USERNAME_TAKEN',
  emailTaken: 'EMAIL_TAKEN',
  notOnYourself: 'NOT_ON_YOURSELF',
  lastAdmin: 'LAST_ADMIN',
  userNotFound: 'USER_NOT_FOUND',
} as const;
