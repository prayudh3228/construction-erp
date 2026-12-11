import { syncStore } from '../state/sync';

type Row = Record<string, string | number | null>;

function createDatabase() {
  const attendance: Row[] = [];
  const queue: Row[] = [];
  const captures: Row[] = [];
  let hasStoredRows = false;
  return {
    reset() {
      attendance.length = 0;
      queue.length = 0;
      captures.length = 0;
      hasStoredRows = false;
    },
    async execAsync() {},
    async runAsync(sql: string, params: (string | number | null)[] = []) {
      const statement = sql.trim().toLowerCase();
      if (statement.startsWith('insert into mobile_queue')) {
        hasStoredRows = true;
        queue.push({
          id: params[0],
          owner_id: params[1],
          project_id: params[2],
          local_date: params[3],
          action: params[4],
          happened_at: params[5],
          state: params[6],
          created_at: params[7],
        });
      } else if (statement.startsWith('insert into capture_queue')) {
        hasStoredRows = true;
        captures.push({
          id: params[0],
          owner_id: params[1],
          project_id: params[2],
          kind: params[3],
          caption: params[4],
          file_uri: params[5],
          state: params[6],
          created_at: params[7],
        });
      } else if (statement.startsWith('update mobile_queue set state=')) {
        const row = queue.find((item) => item.id === params[0]);
        if (row) row.state = 'done';
      } else if (statement.startsWith('update capture_queue set state=')) {
        const row = captures.find((item) => item.id === params[0]);
        if (row) row.state = 'done';
      } else if (statement.startsWith('insert into attendance_days')) {
        const [owner, project, date, status, checkIn, checkOut] = params;
        const row = attendance.find(
          (item) =>
            item.owner_id === owner && item.project_id === project && item.local_date === date,
        );
        if (row) Object.assign(row, { status, check_in: checkIn, check_out: checkOut });
        else
          attendance.push({
            owner_id: owner,
            project_id: project,
            local_date: date,
            status,
            check_in: checkIn,
            check_out: checkOut,
          });
      } else if (statement.startsWith('delete from attendance_days')) {
        const [owner, project, date] = params;
        const index = attendance.findIndex(
          (item) =>
            item.owner_id === owner && item.project_id === project && item.local_date === date,
        );
        if (index >= 0) attendance.splice(index, 1);
      }
      return { changes: 1, lastInsertRowId: 1 };
    },
    async getAllAsync<T extends Row>(sql: string, _params: (string | number | null)[] = []) {
      const statement = sql.toLowerCase();
      let rows: Row[] = [];
      if (statement.includes('pragma table_info')) rows = [{ name: 'local_date' }];
      else if (statement.includes('count(*) from mobile_queue')) {
        rows = [
          {
            count: hasStoredRows
              ? queue.filter((row) => row.state === 'pending').length +
                captures.filter((row) => row.state === 'pending').length
              : syncStore.get().pending,
          },
        ];
      } else if (statement.includes('from mobile_queue')) {
        rows = queue.filter((row) => row.state === 'pending');
      } else if (statement.includes('from capture_queue')) {
        rows = captures.filter((row) => row.state === 'pending');
      }
      return rows as T[];
    },
    async getFirstAsync<T extends Row>(sql: string, params: (string | number | null)[] = []) {
      if (!sql.toLowerCase().includes('from attendance_days')) return null;
      const [owner, project, date] = params;
      return (
        (attendance.find(
          (row) => row.owner_id === owner && row.project_id === project && row.local_date === date,
        ) as T | undefined) ?? null
      );
    },
  };
}

const database = createDatabase();
export const openDatabaseAsync = async () => database;
export function resetSQLiteMock() {
  database.reset();
}
