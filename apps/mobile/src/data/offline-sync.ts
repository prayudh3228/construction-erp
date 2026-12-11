import * as SQLite from 'expo-sqlite';
import {
  CLIENT_HEADER,
  createFolderRequestSchema,
  documentFolderSchema,
  documentSummarySchema,
  flattenFolders,
  folderTree,
  mobileAttendanceResultSchema,
  toIsoDateInIndia,
} from '@erp/shared';
import * as FileSystem from 'expo-file-system/legacy';
import { apiFetch } from '@/lib/api';
import { sessionStore, sessionToken } from '@/state/session';
import { syncStore } from '@/state/sync';
import { apiBaseUrl } from '@/lib/api';

type QueueRow = {
  id: string;
  owner_id: string;
  project_id: string;
  local_date: string;
  action: 'check_in' | 'check_out';
  happened_at: string;
  state: 'pending' | 'done';
};
type AttendanceSnapshot = { status: string; checkIn: string | null; checkOut: string | null };
export type CaptureKind = 'progress' | 'delivery' | 'voucher';
type CaptureRow = {
  id: string;
  owner_id: string;
  project_id: string;
  kind: CaptureKind;
  caption: string;
  file_uri: string;
  created_at: string;
  state: 'pending' | 'done';
};
let opening: Promise<SQLite.SQLiteDatabase> | null = null;
const open = () =>
  (opening ??= (async () => {
    const db = await SQLite.openDatabaseAsync('site-work.db');
    await db.execAsync(`PRAGMA journal_mode=WAL;
    CREATE TABLE IF NOT EXISTS mobile_queue(id TEXT PRIMARY KEY, owner_id TEXT NOT NULL, project_id TEXT NOT NULL, local_date TEXT NOT NULL, action TEXT NOT NULL CHECK(action IN ('check_in','check_out')), happened_at TEXT NOT NULL, state TEXT NOT NULL DEFAULT 'pending', created_at TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS mobile_queue_pending ON mobile_queue(state,created_at);
    CREATE TABLE IF NOT EXISTS capture_queue(id TEXT PRIMARY KEY, owner_id TEXT NOT NULL, project_id TEXT NOT NULL, kind TEXT NOT NULL, caption TEXT NOT NULL, file_uri TEXT NOT NULL, state TEXT NOT NULL DEFAULT 'pending', created_at TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS capture_queue_pending ON capture_queue(state,created_at);
    CREATE TABLE IF NOT EXISTS attendance_days(owner_id TEXT NOT NULL, project_id TEXT NOT NULL, local_date TEXT NOT NULL, status TEXT NOT NULL, check_in TEXT, check_out TEXT, PRIMARY KEY(owner_id,project_id,local_date));`);
    const columns = await db.getAllAsync<{ name: string }>('PRAGMA table_info(mobile_queue)');
    if (!columns.some((c) => c.name === 'local_date')) {
      await db.execAsync("ALTER TABLE mobile_queue ADD COLUMN local_date TEXT NOT NULL DEFAULT ''");
      const oldRows = await db.getAllAsync<{ id: string; happened_at: string }>(
        'SELECT id,happened_at FROM mobile_queue',
      );
      for (const row of oldRows)
        await db.runAsync('UPDATE mobile_queue SET local_date=? WHERE id=?', [
          toIsoDateInIndia(new Date(row.happened_at)),
          row.id,
        ]);
    }
    await db.execAsync(
      'CREATE UNIQUE INDEX IF NOT EXISTS mobile_queue_one_action_per_day ON mobile_queue(owner_id,project_id,local_date,action)',
    );
    return db;
  })());
const uuid = () =>
  'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
  });
const indiaTime = (value: string) =>
  new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kolkata',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(new Date(value));

const countPending = async (db: SQLite.SQLiteDatabase) => {
  const rows = await db.getAllAsync<{ count: number }>(
    "SELECT (SELECT COUNT(*) FROM mobile_queue WHERE state='pending') + (SELECT COUNT(*) FROM capture_queue WHERE state='pending') AS count",
  );
  syncStore.set({ ...syncStore.get(), pending: rows[0]?.count ?? 0 });
};
export async function initializeOfflineSync() {
  await countPending(await open());
}

export async function getLocalAttendance(
  date: string,
  projectId: string,
): Promise<AttendanceSnapshot | null> {
  const owner = sessionStore.get()?.me?.user.id;
  if (!owner) return null;
  return (await open()).getFirstAsync(
    'SELECT status,check_in AS checkIn,check_out AS checkOut FROM attendance_days WHERE owner_id=? AND project_id=? AND local_date=?',
    [owner, projectId, date],
  );
}
export async function saveSelfAttendance(
  date: string,
  projectId: string,
  value: AttendanceSnapshot | null,
) {
  const owner = sessionStore.get()?.me?.user.id;
  if (!owner) return;
  const db = await open();
  if (!value) {
    await db.runAsync(
      'DELETE FROM attendance_days WHERE owner_id=? AND project_id=? AND local_date=?',
      [owner, projectId, date],
    );
    return;
  }
  await db.runAsync(
    `INSERT INTO attendance_days(owner_id,project_id,local_date,status,check_in,check_out) VALUES(?,?,?,?,?,?)
    ON CONFLICT(owner_id,project_id,local_date) DO UPDATE SET status=excluded.status,check_in=excluded.check_in,check_out=excluded.check_out`,
    [owner, projectId, date, value.status, value.checkIn, value.checkOut],
  );
}

export async function enqueueAttendance(
  projectId: string,
  action: 'check_in' | 'check_out',
  happenedAt: string,
) {
  const session = sessionStore.get();
  if (!session?.me)
    throw new Error('Sign in with a connected employee account to record attendance.');
  const db = await open();
  const id = uuid();
  const owner = session.me.user.id;
  const date = toIsoDateInIndia(new Date(happenedAt));
  const time = indiaTime(happenedAt);
  await db.runAsync(
    'INSERT INTO mobile_queue(id,owner_id,project_id,local_date,action,happened_at,state,created_at) VALUES(?,?,?,?,?,?,?,?)',
    [id, owner, projectId, date, action, happenedAt, 'pending', new Date().toISOString()],
  );
  await db.runAsync(
    `INSERT INTO attendance_days(owner_id,project_id,local_date,status,check_in,check_out) VALUES(?,?,?,?,?,?)
    ON CONFLICT(owner_id,project_id,local_date) DO UPDATE SET ${action === 'check_in' ? 'check_in=excluded.check_in' : 'check_out=excluded.check_out'},status='present'`,
    [
      owner,
      projectId,
      date,
      'present',
      action === 'check_in' ? time : null,
      action === 'check_out' ? time : null,
    ],
  );
  await countPending(db);
  return id;
}

export async function enqueueCapture(
  projectId: string,
  kind: CaptureKind,
  caption: string,
  sourceUri: string,
) {
  const session = sessionStore.get();
  if (!session) throw new Error('Sign in before saving a site photo.');
  const directory = FileSystem.documentDirectory;
  if (!directory) throw new Error('Phone storage is unavailable. Try again.');
  const id = uuid();
  const fileUri = `${directory}site-photo-${id}.jpg`;
  await FileSystem.copyAsync({ from: sourceUri, to: fileUri });
  const db = await open();
  await db.runAsync(
    'INSERT INTO capture_queue(id,owner_id,project_id,kind,caption,file_uri,state,created_at) VALUES(?,?,?,?,?,?,?,?)',
    [
      id,
      session.me?.user.id ?? `demo:${session.user.name}`,
      projectId,
      kind,
      caption.trim(),
      fileUri,
      'pending',
      new Date().toISOString(),
    ],
  );
  await countPending(db);
  return id;
}

export async function listRecentCaptures(projectId?: string): Promise<CaptureRow[]> {
  const current = sessionStore.get();
  const owner = current?.me?.user.id ?? (current?.demo ? `demo:${current.user.name}` : undefined);
  if (!owner) return [];
  const db = await open();
  if (projectId)
    return db.getAllAsync<CaptureRow>(
      'SELECT id,owner_id,project_id,kind,caption,file_uri,state,created_at FROM capture_queue WHERE owner_id=? AND project_id=? ORDER BY created_at DESC LIMIT 20',
      [owner, projectId],
    );
  return db.getAllAsync<CaptureRow>(
    'SELECT id,owner_id,project_id,kind,caption,file_uri,state,created_at FROM capture_queue WHERE owner_id=? ORDER BY created_at DESC LIMIT 20',
    [owner],
  );
}

let syncing: Promise<void> | null = null;
export function syncPendingAttendance(): Promise<void> {
  syncing ??= (async () => {
    const session = sessionStore.get();
    const token = sessionToken();
    if (!session?.me || !token) {
      syncStore.set({ ...syncStore.get(), state: 'idle' });
      return;
    }
    const db = await open();
    const rows = await db.getAllAsync<QueueRow>(
      "SELECT id,owner_id,project_id,local_date,action,happened_at,state FROM mobile_queue WHERE state='pending' ORDER BY created_at,id",
    );
    const captures = await db.getAllAsync<CaptureRow>(
      "SELECT id,owner_id,project_id,kind,caption,file_uri,state,created_at FROM capture_queue WHERE state='pending' ORDER BY created_at,id",
    );
    if (!rows.length && !captures.length) {
      syncStore.set({ pending: 0, state: 'idle', lastSyncedAt: syncStore.get().lastSyncedAt });
      return;
    }
    syncStore.set({ ...syncStore.get(), pending: rows.length + captures.length, state: 'syncing' });
    try {
      for (const row of rows) {
        if (row.owner_id !== session.me.user.id) continue;
        const result = await apiFetch('/employees/attendance/mobile', {
          method: 'POST',
          token,
          body: {
            clientMutationId: row.id,
            projectId: row.project_id,
            action: row.action,
            happenedAt: row.happened_at,
          },
          schema: mobileAttendanceResultSchema,
        });
        if (!result) throw new Error('Attendance sync returned no saved record.');
        await db.runAsync("UPDATE mobile_queue SET state='done' WHERE id=?", [row.id]);
        await db.runAsync(
          `INSERT INTO attendance_days(owner_id,project_id,local_date,status,check_in,check_out) VALUES(?,?,?,?,?,?)
          ON CONFLICT(owner_id,project_id,local_date) DO UPDATE SET status=excluded.status,check_in=COALESCE(excluded.check_in,attendance_days.check_in),check_out=COALESCE(excluded.check_out,attendance_days.check_out)`,
          [
            row.owner_id,
            row.project_id,
            result.date,
            result.status,
            result.checkIn ?? null,
            result.checkOut ?? null,
          ],
        );
      }
      for (const row of captures) {
        if (row.owner_id !== session.me.user.id) continue;
        const folders = await apiFetch(
          '/document-folders?projectId=' + encodeURIComponent(row.project_id),
          {
            token,
            schema: {
              parse: (value: unknown) =>
                Array.isArray(value)
                  ? value.map((item) => documentFolderSchema.parse(item))
                  : (() => {
                      throw new Error('Invalid folder list');
                    })(),
            },
          },
        );
        let folderId =
          flattenFolders(folderTree(folders)).find((item) =>
            /photo|image|site record/i.test(item.path),
          )?.id ?? folders[0]?.id;
        if (!folderId) {
          const created = await apiFetch('/document-folders', {
            method: 'POST',
            token,
            body: createFolderRequestSchema.parse({
              projectId: row.project_id,
              name: 'Site Photos',
            }),
            schema: documentFolderSchema,
          });
          folderId = created.id;
        }
        if (!folderId) throw new Error('No project folder is available for site photos.');
        const title = `${row.kind === 'progress' ? 'Progress photo' : row.kind === 'delivery' ? 'Delivery challan' : 'Site voucher'}${row.caption ? ` · ${row.caption}` : ''}`;
        const query = new URLSearchParams({
          projectId: row.project_id,
          folderId,
          fileName: `site-${row.kind}-${row.id}.jpg`,
          title,
          note: row.caption,
        });
        const response = await FileSystem.uploadAsync(
          `${apiBaseUrl()}/documents?${query.toString()}`,
          row.file_uri,
          {
            httpMethod: 'POST',
            uploadType: FileSystem.FileSystemUploadType.BINARY_CONTENT,
            headers: {
              [CLIENT_HEADER]: 'mobile',
              Authorization: `Bearer ${token}`,
              'Content-Type': 'application/octet-stream',
              Accept: 'application/json',
            },
          },
        );
        if (response.status < 200 || response.status >= 300)
          throw new Error('Photo upload failed. It will be retried.');
        documentSummarySchema.parse(JSON.parse(response.body));
        await FileSystem.deleteAsync(row.file_uri, { idempotent: true });
        await db.runAsync("UPDATE capture_queue SET state='done' WHERE id=?", [row.id]);
      }
      await countPending(db);
      syncStore.set({
        pending: syncStore.get().pending,
        state: 'idle',
        lastSyncedAt: new Date().toISOString(),
      });
    } catch {
      await countPending(db);
      syncStore.set({ ...syncStore.get(), state: 'error' });
    }
  })().finally(() => {
    syncing = null;
  });
  return syncing;
}
