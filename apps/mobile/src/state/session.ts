import {
  type DepartmentAccess,
  type LoginResponse,
  type MeResponse,
  type MfaVerifyRequest,
  departmentAccessFor,
  meResponseSchema,
} from '@erp/shared';
import { DEMO_USER } from '@erp/shared/demo';
import { authClient } from '@/data/auth';
import { isApiError } from '@/lib/api';
import { STORAGE_KEYS, secureStorage } from '@/lib/secure-storage';
import { createStore, useStore } from '@/lib/store';
import { currentSiteStore } from './site';
import { resetSyncStatus } from './sync';

/**
 * Who is signed in on this phone. A real session comes from the API (token in secure storage);
 * the demo session is local, held in memory only, and needs no server. What screens SHOW is
 * decided here; the API enforces access (A20).
 */
export interface Session {
  user: { name: string; roleLabel: string };
  access: DepartmentAccess;
  demo: boolean;
  /** Real sign-in only: what the server last said about this user and session. */
  me?: MeResponse;
  /**
   * Opened from the saved profile because the server could not be reached (no signal on site).
   * Checked again as soon as the phone is back online; a leaver is signed out then.
   */
  unverified?: boolean;
}

/** 'checking' while the app reads the saved sign-in at launch; screens wait for 'ready'. */
export type SessionStatus = 'checking' | 'ready';

export const sessionStore = createStore<Session | null>(null);
export const sessionStatusStore = createStore<SessionStatus>('checking');
/** A one-off message for the sign-in screen, e.g. why the phone was signed out. */
export const signInNoticeStore = createStore<string | null>(null);

/** The session token, kept in memory as well so requests need not read secure storage. */
let token: string | null = null;
export const sessionToken = (): string | null => token;

export const SESSION_ENDED_NOTICE = 'Your session has ended. Please sign in again.';

export function startDemoSession(): Session {
  const session: Session = { user: { ...DEMO_USER }, access: { all: true }, demo: true };
  sessionStore.set(session);
  return session;
}

/**
 * Departments come from the role's permissions the server reported (also in the saved profile,
 * so they show offline). Only what screens SHOW: the API checks every request itself.
 */
function toSession(me: MeResponse, unverified = false): Session {
  return {
    user: { name: me.user.displayName, roleLabel: me.user.roleName },
    access: departmentAccessFor(me.user.access),
    demo: false,
    me,
    ...(unverified ? { unverified: true } : {}),
  };
}

function parseProfile(raw: string | null): MeResponse | null {
  if (!raw) return null;
  try {
    const parsed = meResponseSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

async function forgetStoredSignIn(): Promise<void> {
  const storage = secureStorage();
  await Promise.all([
    storage.remove(STORAGE_KEYS.token).catch(() => undefined),
    storage.remove(STORAGE_KEYS.profile).catch(() => undefined),
  ]);
}

let restoring: Promise<void> | null = null;

/**
 * At launch: read the saved token and ask the server whether its session is still alive.
 * - Alive: signed in, with the fresh profile saved for next time.
 * - Ended (leaver, timeout, signed out elsewhere): everything saved is wiped.
 * - Server unreachable: open with the saved profile, marked unverified, and check again later.
 */
export function restoreSession(): Promise<void> {
  restoring ??= (async () => {
    try {
      const storage = secureStorage();
      const saved = await storage.get(STORAGE_KEYS.token).catch(() => null);
      if (!saved) return;
      let me: MeResponse | null;
      try {
        me = await authClient().me(saved);
      } catch {
        const profile = parseProfile(await storage.get(STORAGE_KEYS.profile).catch(() => null));
        if (!profile) {
          // Nothing to open with; keep the token so the next launch can try again.
          return;
        }
        // Past the session's absolute end the server has ended it anyway: do not open offline.
        if (Date.parse(profile.session.absoluteExpiresAt) <= Date.now()) {
          await forgetStoredSignIn();
          signInNoticeStore.set(SESSION_ENDED_NOTICE);
          return;
        }
        if (sessionStore.get()) return;
        token = saved;
        sessionStore.set(toSession(profile, true));
        return;
      }
      if (!me) {
        await forgetStoredSignIn();
        signInNoticeStore.set(SESSION_ENDED_NOTICE);
        return;
      }
      // Someone signed in by hand (or as the demo user) while we were checking: theirs wins.
      if (sessionStore.get()) return;
      token = saved;
      await storage.set(STORAGE_KEYS.profile, JSON.stringify(me)).catch(() => undefined);
      sessionStore.set(toSession(me));
    } finally {
      restoring = null;
      sessionStatusStore.set('ready');
    }
  })();
  return restoring;
}

/** How often an unverified phone that has signal asks the server again (tests shorten it). */
const RECHECK_EVERY_MS = 60_000;
let recheckEveryMs = RECHECK_EVERY_MS;
export const recheckInterval = (): number => recheckEveryMs;
export function setRecheckIntervalForTests(ms: number): void {
  recheckEveryMs = ms;
}

let rechecking: Promise<void> | null = null;

/** Back online after opening unverified: ask the server again. Leavers are signed out here. */
export function recheckSession(): Promise<void> {
  rechecking ??= (async () => {
    try {
      const current = sessionStore.get();
      const saved = token;
      if (!current?.unverified || !saved) return;
      let me: MeResponse | null;
      try {
        me = await authClient().me(saved);
      } catch {
        return; // Still unreachable; try again on the next change of connection.
      }
      if (token !== saved) return; // Signed out or in again meanwhile.
      if (!me) {
        await signOut();
        signInNoticeStore.set(SESSION_ENDED_NOTICE);
        return;
      }
      await secureStorage()
        .set(STORAGE_KEYS.profile, JSON.stringify(me))
        .catch(() => undefined);
      sessionStore.set(toSession(me));
    } finally {
      rechecking = null;
    }
  })();
  return rechecking;
}

/** Store the NEW token the server just issued (the old one no longer works) and sign in. */
async function applySignIn(response: LoginResponse): Promise<Session> {
  if (!response.token) throw new Error('The server did not return a session token.');
  const me: MeResponse = { user: response.user, session: response.session };
  const storage = secureStorage();
  await storage.set(STORAGE_KEYS.token, response.token);
  await storage.set(STORAGE_KEYS.profile, JSON.stringify(me)).catch(() => undefined);
  token = response.token;
  signInNoticeStore.set(null);
  const session = toSession(me);
  sessionStore.set(session);
  return session;
}

export async function signInWithPassword(username: string, password: string): Promise<Session> {
  return applySignIn(await authClient().login(username, password));
}

function requireToken(): string {
  if (!token) throw new Error('Not signed in.');
  return token;
}

/**
 * A step call on the current session. A 401 means the server has ended it (the 10-minute limit
 * on a half-signed-in session, or too many wrong tries): sign out here too and say why.
 */
async function onCurrentSession(call: (token: string) => Promise<LoginResponse>) {
  try {
    return await applySignIn(await call(requireToken()));
  } catch (e) {
    if (isApiError(e) && e.status === 401) {
      await signOut();
      signInNoticeStore.set(SESSION_ENDED_NOTICE);
    }
    throw e;
  }
}

export function verifyTwoFactor(input: MfaVerifyRequest): Promise<Session> {
  return onCurrentSession((t) => authClient().mfaVerify(t, input));
}

export function changePassword(currentPassword: string, newPassword: string): Promise<Session> {
  return onCurrentSession((t) => authClient().changePassword(t, currentPassword, newPassword));
}

/**
 * Sign out and forget everything that belonged to this user, so the next person on the same
 * phone starts clean: the screens clear at once, the saved token and profile are wiped, and the
 * server is told to end the session (best effort: without signal it ends by timeout).
 * Navigation follows by itself: the tabs layout redirects to login.
 */
export async function signOut(): Promise<void> {
  const old = token;
  token = null;
  currentSiteStore.set(null);
  resetSyncStatus();
  sessionStore.set(null);
  await forgetStoredSignIn();
  if (old)
    await authClient()
      .logout(old)
      .catch(() => undefined);
}

export type SignInStep = '/two-factor' | '/change-password' | '/two-factor-setup';

/**
 * What a signed-in phone must do before it may use the app, in the web's order: the two-factor
 * code, then a temporary password change, then two-factor setup (on the web, A54). Null: go ahead.
 */
export function pendingStep(session: Session | null): SignInStep | null {
  const me = session?.me;
  if (!me) return null;
  if (me.session.stage === 'mfa_verify') return '/two-factor';
  if (me.user.mustChangePassword) return '/change-password';
  if (me.session.stage === 'mfa_setup') return '/two-factor-setup';
  return null;
}

/** Tests only: back to a freshly launched app. */
export function resetSessionForTests(): void {
  token = null;
  recheckEveryMs = RECHECK_EVERY_MS;
  restoring = null;
  rechecking = null;
  sessionStore.set(null);
  sessionStatusStore.set('checking');
  signInNoticeStore.set(null);
}

export const useSession = () => useStore(sessionStore);
export const useSessionStatus = () => useStore(sessionStatusStore);
export const useSignInNotice = () => useStore(signInNoticeStore);
