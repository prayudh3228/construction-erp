import {
  type LoginResponse,
  type MeResponse,
  type MfaVerifyRequest,
  loginResponseSchema,
  meResponseSchema,
} from '@erp/shared';
import { apiFetch, isApiError } from '@/lib/api';

/**
 * The sign-in calls the phone makes. Every answer that opens a session carries a NEW token
 * (sign-in, two-factor, password change): the caller must store it and forget the old one.
 * Tests swap in a fake with setAuthClient().
 */
export interface AuthClient {
  /** The session behind this token, or null when the server says it has ended. */
  me(token: string): Promise<MeResponse | null>;
  login(username: string, password: string): Promise<LoginResponse>;
  mfaVerify(token: string, input: MfaVerifyRequest): Promise<LoginResponse>;
  changePassword(
    token: string,
    currentPassword: string,
    newPassword: string,
  ): Promise<LoginResponse>;
  logout(token: string): Promise<void>;
}

export const httpAuthClient: AuthClient = {
  async me(token) {
    try {
      return await apiFetch('/auth/me', { token, schema: meResponseSchema });
    } catch (e) {
      if (isApiError(e) && e.status === 401) return null;
      throw e;
    }
  },
  login: (username, password) =>
    apiFetch('/auth/login', {
      method: 'POST',
      body: { username, password },
      schema: loginResponseSchema,
    }),
  mfaVerify: (token, input) =>
    apiFetch('/auth/mfa/verify', {
      method: 'POST',
      token,
      body: input,
      schema: loginResponseSchema,
    }),
  changePassword: (token, currentPassword, newPassword) =>
    apiFetch('/auth/change-password', {
      method: 'POST',
      token,
      body: { currentPassword, newPassword },
      schema: loginResponseSchema,
    }),
  logout: (token) => apiFetch('/auth/logout', { method: 'POST', token, timeoutMs: 5_000 }),
};

let client: AuthClient = httpAuthClient;
export const authClient = (): AuthClient => client;

/** Tests only. */
export function setAuthClient(next: AuthClient): void {
  client = next;
}
