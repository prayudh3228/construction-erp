import { createStore, useStore } from '@/lib/store';
import * as SQLite from 'expo-sqlite';

/**
 * The project (site) the user is working on today. Site staff usually stay on one site, so the
 * phone keeps a single current site instead of the web's All/Company-wide views. In memory for
 * now; Phase 28 stores it on the phone with the offline data.
 */
export const currentSiteStore = createStore<string | null>(null);

let siteDb: Promise<SQLite.SQLiteDatabase> | null = null;
const getSiteDb = () =>
  (siteDb ??= (async () => {
    const db = await SQLite.openDatabaseAsync('site-work.db');
    await db.execAsync(
      'CREATE TABLE IF NOT EXISTS app_preferences(key TEXT PRIMARY KEY,value TEXT NOT NULL)',
    );
    return db;
  })());
export async function persistCurrentSite(id: string) {
  currentSiteStore.set(id);
  const db = await getSiteDb();
  await db.runAsync(
    'INSERT INTO app_preferences(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value',
    ['current_site_id', id],
  );
}
export async function restoreCurrentSite(allowedIds: string[]) {
  const db = await getSiteDb();
  const saved = await db.getFirstAsync<{ value: string }>(
    'SELECT value FROM app_preferences WHERE key=?',
    ['current_site_id'],
  );
  if (saved && allowedIds.includes(saved.value)) currentSiteStore.set(saved.value);
  else if (saved) await db.runAsync('DELETE FROM app_preferences WHERE key=?', ['current_site_id']);
}

export const useCurrentSiteId = () => useStore(currentSiteStore);
