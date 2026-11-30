import {
  type AuthUser,
  type LoginResponse,
  getSystemRole,
  isSystemRoleKey,
  userAccessFor,
  type MeResponse,
  type MfaVerifyRequest,
  type SessionStage,
} from '@erp/shared';
import { type AuthClient } from '@/data/auth';
import { ApiError, NetworkError } from '@/lib/api';

/** FAKE accounts for tests only. The API's real rules are covered by its own integration tests. */
export const FAKE_PASSWORD = 'correct horse battery staple';
export const FAKE_CODE = '123456';
export const FAKE_RECOVERY = 'abcd-efgh-ijkl';

interface Account {
  user: AuthUser;
  password: string;
  /** Two-factor on: sign-in stops at the code step. */
  mfaOn?: boolean;
  /** Role requires two-factor but it is not set up yet. */
  mfaSetup?: boolean;
}

/** Role name and access as the API reports them for a built-in role's defaults. */
function roleBits(role: string): Pick<AuthUser, 'role' | 'roleName' | 'access'> {
  if (!isSystemRoleKey(role)) return { role, roleName: role, access: userAccessFor({}, false) };
  const r = getSystemRole(role);
  return { role, roleName: r.name, access: userAccessFor(r.grants, r.allProjects) };
}

const user = (username: string, displayName: string, extra: Partial<AuthUser> = {}): AuthUser => ({
  id: `00000000-0000-4000-8000-${String(username.length).padStart(12, '0')}`,
  username,
  displayName,
  email: null,
  ...roleBits(extra.role ?? 'site'),
  mustChangePassword: false,
  mfa: { enabled: false, required: false },
  ...extra,
});

export function fakeAccounts(): Record<string, Account> {
  return {
    'zz.site': { user: user('zz.site', 'Ravi Site'), password: FAKE_PASSWORD },
    'zz.new': {
      user: user('zz.new', 'Nina New', { mustChangePassword: true }),
      password: FAKE_PASSWORD,
    },
    'zz.mfa-on': {
      user: user('zz.mfa-on', 'Meera Finance', {
        role: 'finance',
        mfa: { enabled: true, required: true },
      }),
      password: FAKE_PASSWORD,
      mfaOn: true,
    },
    'zz.mfa-setup': {
      user: user('zz.mfa-setup', 'Dev Director', {
        role: 'director',
        mfa: { enabled: false, required: true },
      }),
      password: FAKE_PASSWORD,
      mfaSetup: true,
    },
  };
}

export function meFor(u: AuthUser, stage: SessionStage = 'full'): MeResponse {
  return {
    user: u,
    session: {
      stage,
      passwordConfirmNeeded: false,
      idleExpiresAt: '2026-12-07T10:00:00.000Z',
      absoluteExpiresAt: '2026-12-30T10:00:00.000Z',
      idleTimeoutSeconds: 7 * 24 * 3600,
    },
  };
}

const invalid = () =>
  new ApiError(
    401,
    'INVALID_CREDENTIALS',
    'Sign-in failed. Check your username and password. After several failed attempts the account is locked for a while.',
  );
const ended = () =>
  new ApiError(401, 'SESSION_EXPIRED', 'Your session has ended. Please sign in again.');

/**
 * An in-memory API: issues tokens, ends them on logout, password change and two-factor (a new one
 * each time, like the real server), and can be switched "offline" or made to end a session.
 */
export function createFakeAuth() {
  const accounts = fakeAccounts();
  const sessions = new Map<string, { username: string; stage: SessionStage }>();
  let counter = 0;
  const calls: string[] = [];
  const state = { offline: false };

  const issue = (username: string, stage: SessionStage): LoginResponse => {
    counter += 1;
    const token = `token-${counter}`;
    sessions.set(token, { username, stage });
    return { ...meFor(accounts[username]!.user, stage), token };
  };
  const lookup = (token: string) => {
    if (state.offline) throw new NetworkError();
    const s = sessions.get(token);
    if (!s) throw ended();
    return s;
  };

  const client: AuthClient = {
    async me(token) {
      calls.push('me');
      if (state.offline) throw new NetworkError();
      const s = sessions.get(token);
      return s ? meFor(accounts[s.username]!.user, s.stage) : null;
    },
    async login(username, password) {
      calls.push('login');
      if (state.offline) throw new NetworkError();
      const a = accounts[username];
      if (!a || a.password !== password) throw invalid();
      return issue(username, a.mfaOn ? 'mfa_verify' : a.mfaSetup ? 'mfa_setup' : 'full');
    },
    async mfaVerify(token, input: MfaVerifyRequest) {
      calls.push('mfaVerify');
      const s = lookup(token);
      const ok = 'code' in input ? input.code === FAKE_CODE : input.recoveryCode === FAKE_RECOVERY;
      if (!ok) {
        throw new ApiError(
          400,
          'INVALID_MFA_CODE',
          'That code is not right, or has already been used. Codes change every 30 seconds.',
        );
      }
      sessions.delete(token);
      return issue(s.username, 'full');
    },
    async changePassword(token, currentPassword, newPassword) {
      calls.push('changePassword');
      const s = lookup(token);
      const a = accounts[s.username]!;
      if (currentPassword !== a.password) {
        throw new ApiError(400, 'WRONG_CURRENT_PASSWORD', 'Your current password is not right.');
      }
      a.password = newPassword;
      a.user = { ...a.user, mustChangePassword: false };
      for (const [t, other] of sessions) if (other.username === s.username) sessions.delete(t);
      return issue(s.username, a.mfaSetup ? 'mfa_setup' : 'full');
    },
    async logout(token) {
      calls.push('logout');
      if (state.offline) throw new NetworkError();
      sessions.delete(token);
    },
  };

  return {
    client,
    calls,
    sessions,
    accounts,
    setOffline(offline: boolean) {
      state.offline = offline;
    },
    /** The server ends every session of a user (leaver deactivated, timeout). */
    endSessionsOf(username: string) {
      for (const [t, s] of sessions) if (s.username === username) sessions.delete(t);
    },
    /** Start with a session already issued, as if signed in on an earlier launch. */
    issue,
  };
}
