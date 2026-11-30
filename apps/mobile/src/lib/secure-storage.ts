import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';

/**
 * Where the phone keeps its sign-in between launches: the session token and the last profile the
 * server sent (so the app can open on a site with no signal). iOS Keychain / Android Keystore via
 * expo-secure-store, readable only while the phone is unlocked and never copied to another phone
 * by a backup (WHEN_UNLOCKED_THIS_DEVICE_ONLY).
 *
 * The browser export (a review aid, A30) has no secure store, so there the values live in memory
 * only and a reload signs out. Tests swap in a memory store with setSecureStorage().
 */
export interface SecureStorage {
  get(key: StorageKey): Promise<string | null>;
  set(key: StorageKey, value: string): Promise<void>;
  remove(key: StorageKey): Promise<void>;
}

/** Keys may only use letters, digits, ".", "-" and "_" (expo-secure-store rule). */
export const STORAGE_KEYS = {
  token: 'erp.session.token',
  profile: 'erp.session.profile',
} as const;
export type StorageKey = (typeof STORAGE_KEYS)[keyof typeof STORAGE_KEYS];

const OPTIONS: SecureStore.SecureStoreOptions = {
  keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
};

const deviceStorage: SecureStorage = {
  get: (key) => SecureStore.getItemAsync(key, OPTIONS),
  set: (key, value) => SecureStore.setItemAsync(key, value, OPTIONS),
  remove: (key) => SecureStore.deleteItemAsync(key, OPTIONS),
};

export function createMemoryStorage(): SecureStorage & { values: Map<string, string> } {
  const values = new Map<string, string>();
  return {
    values,
    get: async (key) => values.get(key) ?? null,
    set: async (key, value) => {
      values.set(key, value);
    },
    remove: async (key) => {
      values.delete(key);
    },
  };
}

let storage: SecureStorage = Platform.OS === 'web' ? createMemoryStorage() : deviceStorage;

export const secureStorage = (): SecureStorage => storage;

/** Tests only. */
export function setSecureStorage(next: SecureStorage): void {
  storage = next;
}
