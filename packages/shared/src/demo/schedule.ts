/** FAKE Phase 9 schedules for the demo projects (all dates, names and reasons invented). */

export interface DemoScheduleTask {
  kind: 'task' | 'milestone';
  name: string;
  block: string | null;
  plannedStart: string;
  plannedFinish: string;
  forecastFinish: string;
  actualStart: string | null;
  actualFinish: string | null;
  percentComplete: number;
  delayReason: string | null;
  delayNote: string | null;
  /** The day progress was last recorded (null: never). */
  lastProgressOn: string | null;
}

export interface DemoSchedule {
  projectCode: string;
  /** Baseline B1 set by the demo Director on this day, or none. */
  baselineOn: string | null;
  tasks: DemoScheduleTask[];
}

const t = (
  kind: DemoScheduleTask['kind'],
  name: string,
  block: string | null,
  planned: [string, string],
  progress: Partial<
    Omit<DemoScheduleTask, 'kind' | 'name' | 'block' | 'plannedStart' | 'plannedFinish'>
  > = {},
): DemoScheduleTask => ({
  kind,
  name,
  block,
  plannedStart: planned[0],
  plannedFinish: planned[1],
  forecastFinish: progress.actualFinish ?? progress.forecastFinish ?? planned[1],
  actualStart:
    kind === 'milestone' ? (progress.actualFinish ?? null) : (progress.actualStart ?? null),
  actualFinish: progress.actualFinish ?? null,
  percentComplete: progress.actualFinish ? 100 : (progress.percentComplete ?? 0),
  delayReason: progress.delayReason ?? null,
  delayNote: progress.delayNote ?? null,
  lastProgressOn: progress.lastProgressOn ?? progress.actualFinish ?? progress.actualStart ?? null,
});

export const DEMO_SCHEDULES: DemoSchedule[] = [
  {
    projectCode: 'PRJ-001',
    baselineOn: '2025-06-05',
    tasks: [
      t('task', 'Site mobilisation', null, ['2025-06-09', '2025-07-15'], {
        actualStart: '2025-06-09',
        actualFinish: '2025-07-20',
        delayReason: 'Material not delivered',
        delayNote: 'Site office cabins came late',
      }),
      t('task', 'Excavation and foundations', 'A1', ['2025-07-16', '2025-11-30'], {
        actualStart: '2025-07-21',
        actualFinish: '2025-12-10',
        delayReason: 'Rain or weather',
      }),
      t('milestone', 'Foundations complete', null, ['2025-12-15', '2025-12-15'], {
        actualFinish: '2025-12-12',
      }),
      t('task', 'Superstructure, block A1', 'A1', ['2025-12-16', '2026-10-31'], {
        actualStart: '2025-12-16',
        actualFinish: '2026-11-20',
        delayReason: 'Labour shortage',
      }),
      t('task', 'Superstructure, block A2', 'A2', ['2026-02-01', '2026-12-15'], {
        actualStart: '2026-02-03',
        percentComplete: 85,
        forecastFinish: '2027-01-10',
        delayReason: 'Labour shortage',
        delayNote: 'Shuttering gang moved to A1 for six weeks',
        lastProgressOn: '2026-11-28',
      }),
      t('task', 'Podium and parking', 'POD', ['2026-06-01', '2027-01-31'], {
        actualStart: '2026-06-05',
        percentComplete: 40,
        lastProgressOn: '2026-11-30',
      }),
      t('task', 'Services and finishes', null, ['2026-11-01', '2027-03-15']),
      t('milestone', 'Handover to client', null, ['2027-03-31', '2027-03-31'], {
        forecastFinish: '2027-04-10',
        delayReason: 'Client decision or change',
        delayNote: 'Facade change requested by the client',
      }),
    ],
  },
  {
    projectCode: 'PRJ-002',
    baselineOn: null,
    tasks: [
      t('task', 'Wing A foundations', 'W-A', ['2025-10-06', '2026-03-31'], {
        actualStart: '2025-10-06',
        actualFinish: '2026-03-25',
      }),
      t('task', 'Wing A structure', 'W-A', ['2026-04-01', '2027-02-28'], {
        actualStart: '2026-04-02',
        percentComplete: 55,
        lastProgressOn: '2026-12-01',
      }),
      t('milestone', 'Sample flat ready', 'W-A', ['2027-01-20', '2027-01-20']),
    ],
  },
];
