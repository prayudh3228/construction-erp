import { act, fireEvent, renderRouter, screen, waitFor } from 'expo-router/testing-library';
import CaptureScreen from '@/app/(tabs)/capture';
import TabsLayout from '@/app/(tabs)/_layout';
import TodayScreen from '@/app/(tabs)/index';
import MoreScreen from '@/app/(tabs)/more';
import SyncScreen from '@/app/(tabs)/sync';
import RootLayout from '@/app/_layout';
import ChangePasswordScreen from '@/app/change-password';
import LoginScreen from '@/app/login';
import TwoFactorScreen from '@/app/two-factor';
import TwoFactorSetupScreen from '@/app/two-factor-setup';
import { setAuthClient } from '@/data/auth';
import { sessionProjectsSource, setProjectsSource } from '@/data/projects';
import { STORAGE_KEYS, createMemoryStorage, setSecureStorage } from '@/lib/secure-storage';
import { sessionStore, sessionToken, setRecheckIntervalForTests } from '@/state/session';
import { FAKE_CODE, FAKE_PASSWORD, FAKE_RECOVERY, createFakeAuth, meFor } from '@/test/fake-auth';
import { setNetwork } from '@/test/netinfo-mock';

const ROUTES = {
  _layout: RootLayout,
  login: LoginScreen,
  'two-factor': TwoFactorScreen,
  'two-factor-setup': TwoFactorSetupScreen,
  'change-password': ChangePasswordScreen,
  '(tabs)/_layout': TabsLayout,
  '(tabs)/index': TodayScreen,
  '(tabs)/capture': CaptureScreen,
  '(tabs)/sync': SyncScreen,
  '(tabs)/more': MoreScreen,
};

let api: ReturnType<typeof createFakeAuth>;
let storage: ReturnType<typeof createMemoryStorage>;

beforeEach(() => {
  api = createFakeAuth();
  setAuthClient(api.client);
  storage = createMemoryStorage();
  setSecureStorage(storage);
  process.env.EXPO_PUBLIC_DEMO_MODE = 'false';
});

const renderApp = (initialUrl = '/') => renderRouter(ROUTES, { initialUrl });

async function signIn(username: string, password = FAKE_PASSWORD) {
  await fireEvent.changeText(await screen.findByLabelText('Username or email, required'), username);
  await fireEvent.changeText(screen.getByLabelText('Password, required'), password);
  await fireEvent.press(screen.getByRole('button', { name: 'Sign in' }));
}

/** As if signed in on an earlier launch: a token and the profile saved on the phone. */
function savedSignIn(username: string) {
  const issued = api.issue(username, 'full');
  storage.values.set(STORAGE_KEYS.token, issued.token!);
  storage.values.set(
    STORAGE_KEYS.profile,
    JSON.stringify(meFor(api.accounts[username]!.user, 'full')),
  );
  return issued.token!;
}

describe('password sign-in', () => {
  it('opens Today and keeps the token and profile in secure storage', async () => {
    await renderApp('/login');
    await signIn('zz.site');
    expect(await screen.findByText('Hello, Ravi')).toBeOnTheScreen();
    expect(screen).toHavePathname('/');
    const token = storage.values.get(STORAGE_KEYS.token);
    expect(token).toBeTruthy();
    expect(api.sessions.has(token!)).toBe(true);
    expect(JSON.parse(storage.values.get(STORAGE_KEYS.profile)!).user.username).toBe('zz.site');
  });

  it('without signal says the server cannot be reached and stays on sign-in', async () => {
    api.setOffline(true);
    await renderApp('/login');
    await signIn('zz.site');
    expect(await screen.findByText(/Cannot reach the server/)).toBeOnTheScreen();
    expect(sessionStore.get()).toBeNull();
    expect(storage.values.size).toBe(0);
  });

  it('returns to a deep link after sign-in', async () => {
    await renderApp('/sync');
    await signIn('zz.site');
    await waitFor(() => expect(screen).toHavePathname('/sync'));
  });
});

describe('opening the app again', () => {
  it('stays signed in when the server says the session is alive', async () => {
    savedSignIn('zz.site');
    await renderApp('/');
    expect(await screen.findByText('Hello, Ravi')).toBeOnTheScreen();
    expect(api.calls).toContain('me');
    expect(api.calls).not.toContain('login');
  });

  it('a session the server has ended (leaver) is wiped and the sign-in screen says why', async () => {
    savedSignIn('zz.site');
    api.endSessionsOf('zz.site');
    await renderApp('/');
    expect(
      await screen.findByText('Your session has ended. Please sign in again.'),
    ).toBeOnTheScreen();
    expect(screen).toHavePathname('/login');
    expect(storage.values.size).toBe(0);
  });

  it('without signal opens with the saved profile, then signs a leaver out once back online', async () => {
    savedSignIn('zz.site');
    api.setOffline(true);
    setNetwork({ isConnected: false });
    await renderApp('/more');
    expect(await screen.findByText('Ravi Site')).toBeOnTheScreen();
    expect(screen.getByText(/Opened without signal/)).toBeOnTheScreen();

    // Deactivated while the phone was out of signal.
    api.endSessionsOf('zz.site');
    api.setOffline(false);
    await act(async () => setNetwork({ isConnected: true, isInternetReachable: true }));
    expect(
      await screen.findByText('Your session has ended. Please sign in again.'),
    ).toBeOnTheScreen();
    expect(sessionStore.get()).toBeNull();
    expect(storage.values.size).toBe(0);
  });

  it('without signal does not open a saved sign-in past its absolute end', async () => {
    savedSignIn('zz.site');
    const profile = JSON.parse(storage.values.get(STORAGE_KEYS.profile)!);
    profile.session.absoluteExpiresAt = new Date(Date.now() - 60_000).toISOString();
    storage.values.set(STORAGE_KEYS.profile, JSON.stringify(profile));
    api.setOffline(true);
    setNetwork({ isConnected: false });
    await renderApp('/');
    expect(
      await screen.findByText('Your session has ended. Please sign in again.'),
    ).toBeOnTheScreen();
    expect(sessionStore.get()).toBeNull();
    expect(storage.values.size).toBe(0);
  });

  it('online but the server down at launch: keeps checking every minute and signs a leaver out', async () => {
    savedSignIn('zz.site');
    api.setOffline(true); // The server cannot be reached, though the phone has signal.
    setNetwork({ isConnected: true, isInternetReachable: true });
    setRecheckIntervalForTests(50);
    await renderApp('/more');
    expect(await screen.findByText(/Opened without signal/)).toBeOnTheScreen();
    // The server comes back without any change of connection; the leaver is still signed out.
    api.endSessionsOf('zz.site');
    api.setOffline(false);
    expect(
      await screen.findByText('Your session has ended. Please sign in again.'),
    ).toBeOnTheScreen();
    expect(storage.values.size).toBe(0);
  });

  it('without signal, then back online with the session alive: the offline note goes away', async () => {
    savedSignIn('zz.site');
    api.setOffline(true);
    setNetwork({ isConnected: false });
    await renderApp('/more');
    expect(await screen.findByText(/Opened without signal/)).toBeOnTheScreen();
    api.setOffline(false);
    await act(async () => setNetwork({ isConnected: true, isInternetReachable: true }));
    await waitFor(() => expect(screen.queryByText(/Opened without signal/)).not.toBeOnTheScreen());
    expect(sessionStore.get()?.unverified).toBeUndefined();
  });
});

describe('two-factor code on the phone', () => {
  it('asks for the code; a wrong one is refused, the right one opens Today with a new token', async () => {
    await renderApp('/login');
    await signIn('zz.mfa-on');
    expect(await screen.findByRole('header', { name: 'Enter your code' })).toBeOnTheScreen();
    const halfToken = sessionToken();

    await fireEvent.changeText(screen.getByLabelText('6-digit code, required'), '000000');
    await fireEvent.press(screen.getByRole('button', { name: 'Continue' }));
    expect(await screen.findByText(/That code is not right/)).toBeOnTheScreen();

    await fireEvent.changeText(screen.getByLabelText('6-digit code, required'), FAKE_CODE);
    await fireEvent.press(screen.getByRole('button', { name: 'Continue' }));
    expect(await screen.findByText('Hello, Meera')).toBeOnTheScreen();
    const fullToken = storage.values.get(STORAGE_KEYS.token);
    expect(fullToken).not.toBe(halfToken);
    expect(api.sessions.has(halfToken!)).toBe(false);
  });

  it('accepts a recovery code instead', async () => {
    await renderApp('/login');
    await signIn('zz.mfa-on');
    await fireEvent.press(
      await screen.findByRole('button', { name: 'Use a recovery code instead' }),
    );
    await fireEvent.changeText(screen.getByLabelText('Recovery code, required'), FAKE_RECOVERY);
    await fireEvent.press(screen.getByRole('button', { name: 'Continue' }));
    expect(await screen.findByText('Hello, Meera')).toBeOnTheScreen();
  });

  it('the tabs cannot be reached before the code is entered', async () => {
    await renderApp('/login');
    await signIn('zz.mfa-on');
    await screen.findByRole('header', { name: 'Enter your code' });
    await renderApp('/more');
    await waitFor(() => expect(screen).toHavePathname('/two-factor'));
  });

  it('when the server has ended the half-signed-in session, the phone signs out and says why', async () => {
    await renderApp('/login');
    await signIn('zz.mfa-on');
    await screen.findByRole('header', { name: 'Enter your code' });
    api.endSessionsOf('zz.mfa-on');
    await fireEvent.changeText(screen.getByLabelText('6-digit code, required'), FAKE_CODE);
    await fireEvent.press(screen.getByRole('button', { name: 'Continue' }));
    expect(
      await screen.findByText('Your session has ended. Please sign in again.'),
    ).toBeOnTheScreen();
    expect(screen).toHavePathname('/login');
    expect(storage.values.size).toBe(0);
  });

  it('a role that must set up two-factor is sent to the web, and can only sign out', async () => {
    await renderApp('/login');
    await signIn('zz.mfa-setup');
    expect(
      await screen.findByRole('header', { name: 'Set up two-factor sign-in first' }),
    ).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole('button', { name: 'Sign out' }));
    expect(await screen.findByRole('header', { name: 'Sign in' })).toBeOnTheScreen();
    expect(storage.values.size).toBe(0);
    expect(api.calls).toContain('logout');
  });
});

describe('temporary password', () => {
  it('a new starter chooses a password before anything else', async () => {
    await renderApp('/login');
    await signIn('zz.new');
    expect(await screen.findByRole('header', { name: 'Choose your password' })).toBeOnTheScreen();
    const oldToken = sessionToken();

    await fireEvent.changeText(screen.getByLabelText('Current password, required'), FAKE_PASSWORD);
    await fireEvent.changeText(screen.getByLabelText('New password, required'), 'short');
    expect(screen.getByLabelText(/^Not yet: Use at least 12 characters/)).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole('button', { name: 'Save password' }));
    expect(await screen.findAllByText(/Use at least 12 characters/)).not.toHaveLength(0);
    expect(api.calls).not.toContain('changePassword');

    const fresh = 'mango monsoon ladder 42';
    await fireEvent.changeText(screen.getByLabelText('New password, required'), fresh);
    expect(screen.getByLabelText(/^Done: Use at least 12 characters/)).toBeOnTheScreen();
    await fireEvent.changeText(screen.getByLabelText('New password again, required'), 'different');
    await fireEvent.press(screen.getByRole('button', { name: 'Save password' }));
    expect(await screen.findByText('The two new passwords do not match.')).toBeOnTheScreen();

    await fireEvent.changeText(screen.getByLabelText('New password again, required'), fresh);
    await fireEvent.press(screen.getByRole('button', { name: 'Save password' }));
    expect(await screen.findByText('Hello, Nina')).toBeOnTheScreen();
    expect(storage.values.get(STORAGE_KEYS.token)).not.toBe(oldToken);
    expect(api.sessions.has(oldToken!)).toBe(false);
  });

  it('a wrong current password shows the server message', async () => {
    await renderApp('/login');
    await signIn('zz.new');
    await screen.findByRole('header', { name: 'Choose your password' });
    const fresh = 'mango monsoon ladder 42';
    await fireEvent.changeText(
      screen.getByLabelText('Current password, required'),
      'not it at all',
    );
    await fireEvent.changeText(screen.getByLabelText('New password, required'), fresh);
    await fireEvent.changeText(screen.getByLabelText('New password again, required'), fresh);
    await fireEvent.press(screen.getByRole('button', { name: 'Save password' }));
    expect(await screen.findByText('Your current password is not right.')).toBeOnTheScreen();
  });
});

describe('signing out', () => {
  it('ends the session on the server and wipes the phone', async () => {
    const token = savedSignIn('zz.site');
    await renderApp('/more');
    await fireEvent.press(await screen.findByRole('button', { name: 'Sign out' }));
    expect(await screen.findByRole('header', { name: 'Sign in' })).toBeOnTheScreen();
    await waitFor(() => expect(api.sessions.has(token)).toBe(false));
    expect(storage.values.size).toBe(0);
    expect(sessionToken()).toBeNull();
  });

  it('without signal still wipes the phone (the server ends the session by timeout)', async () => {
    savedSignIn('zz.site');
    await renderApp('/more');
    await screen.findByRole('button', { name: 'Sign out' });
    api.setOffline(true);
    await fireEvent.press(screen.getByRole('button', { name: 'Sign out' }));
    expect(await screen.findByRole('header', { name: 'Sign in' })).toBeOnTheScreen();
    await waitFor(() => expect(storage.values.size).toBe(0));
  });
});

describe('step screens', () => {
  it('signed out, a step screen goes to sign-in', async () => {
    await renderApp('/change-password');
    await waitFor(() => expect(screen).toHavePathname('/login'));
  });

  it('fully signed in, a step screen goes to Today', async () => {
    savedSignIn('zz.site');
    await renderApp('/two-factor');
    await waitFor(() => expect(screen).toHavePathname('/'));
  });
});

describe('what the role may see (Phase 3)', () => {
  it('More lists only the departments of the role, offline too (from the saved profile)', async () => {
    await renderApp('/more');
    await signIn('zz.site');
    expect(await screen.findByText('Execution (site)')).toBeOnTheScreen();
    expect(screen.getByText('Site')).toBeOnTheScreen(); // role name from the server
    expect(screen.getByText('Accounts and finance')).toBeOnTheScreen(); // site vouchers
    expect(screen.queryByText('Sales')).not.toBeOnTheScreen();
    expect(screen.queryByText('Admin')).not.toBeOnTheScreen();
    expect(screen.queryByText('Management dashboard')).not.toBeOnTheScreen();
  });

  it('a real sign-in asks the API for the user’s own sites, with its token', async () => {
    const calls: { url: string; auth: string | undefined }[] = [];
    const fetchMock = jest.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, auth: (init?.headers as Record<string, string>)?.Authorization });
      return new Response(
        JSON.stringify([
          {
            id: 'p-1',
            code: 'PRJ-001',
            name: 'Assigned Site',
            type: 'contract',
            status: 'active',
            city: 'Pune',
          },
        ]),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    });
    const realFetch = globalThis.fetch;
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    try {
      setProjectsSource(sessionProjectsSource);
      await renderApp('/');
      await signIn('zz.site');
      await fireEvent.press(await screen.findByRole('button', { name: 'Choose site' }));
      expect(await screen.findByText(/Assigned Site/)).toBeOnTheScreen();
      expect(calls.at(-1)?.url).toMatch(/\/access\/projects$/);
      expect(calls.at(-1)?.auth).toBe(`Bearer ${sessionToken()}`);
    } finally {
      globalThis.fetch = realFetch;
    }
  });
});
