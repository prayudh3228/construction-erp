import { cleanup } from '@testing-library/react-native';
import { httpAuthClient, setAuthClient } from '@/data/auth';
import { placeholderBrandingSource, setBrandingSource } from '@/data/branding';
import { demoProjectsSource, setProjectsSource } from '@/data/projects';
import { createMemoryStorage, setSecureStorage } from '@/lib/secure-storage';
import { resetSessionForTests } from '@/state/session';
import { currentSiteStore } from '@/state/site';
import { syncStore } from '@/state/sync';
import { resetNetwork } from '@/test/netinfo-mock';

jest.mock('@react-native-community/netinfo', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const mock = require('./src/test/netinfo-mock');
  return { __esModule: true, ...mock };
});

// Expo SQLite's native binding is unavailable in Jest. Keep the offline queue in a small,
// per-test in-memory database instead of constructing its native NativeDatabase class.
jest.mock('expo-sqlite', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const mock = require('./src/test/sqlite-mock');
  return { __esModule: true, ...mock };
});

// No Keychain/Keystore in Jest: each test gets an empty in-memory secure store.
beforeEach(() => {
  setSecureStorage(createMemoryStorage());
  // Tests never reach a real API for projects unless they set a source themselves.
  setProjectsSource(demoProjectsSource);
  setBrandingSource(placeholderBrandingSource);
});

afterEach(() => {
  // Unmount first, so resetting the shared stores below cannot update a mounted screen outside act().
  cleanup();
  resetSessionForTests();
  setAuthClient(httpAuthClient);
  currentSiteStore.set(null);
  syncStore.set({ pending: 0, state: 'idle', lastSyncedAt: null });
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  require('./src/test/sqlite-mock').resetSQLiteMock();
  setProjectsSource(demoProjectsSource);
  resetNetwork();
  delete process.env.EXPO_PUBLIC_DEMO_MODE;
});
