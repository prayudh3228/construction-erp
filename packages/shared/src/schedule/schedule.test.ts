import { describe, expect, it } from 'vitest';
import {
  applyProgress,
  compareAlerts,
  countAlerts,
  createScheduleTaskRequestSchema,
  DEFAULT_SCHEDULE_SETTINGS,
  forecastAfterPlannedChange,
  plannedDateProblems,
  plannedDurationDays,
  type ProgressContext,
  projectScheduleAlerts,
  rebaselinedDates,
  type RecordProgressRequest,
  scheduleCompletion,
  scheduleSettingsSchema,
  type TaskDates,
  taskAlerts,
  taskDelayDays,
  taskState,
} from './schedule.js';

const task = (over: Partial<TaskDates> = {}): TaskDates => ({
  kind: 'task',
  plannedStart: '2026-12-01',
  plannedFinish: '2026-12-10',
  forecastFinish: '2026-12-10',
  actualStart: null,
  actualFinish: null,
  percentComplete: 0,
  ...over,
});
const milestone = (date: string, over: Partial<TaskDates> = {}): TaskDates => ({
  kind: 'milestone',
  plannedStart: date,
  plannedFinish: date,
  forecastFinish: date,
  actualStart: null,
  actualFinish: null,
  percentComplete: 0,
  ...over,
});
const settings = { dueSoonDays: 7, staleDays: 14 };

describe('task state and delay', () => {
  it('is not started, in progress or done', () => {
    expect(taskState(task())).toBe('not_started');
    expect(taskState(task({ actualStart: '2026-12-02', percentComplete: 0 }))).toBe('in_progress');
    expect(taskState(task({ actualStart: '2026-12-02', percentComplete: 40 }))).toBe('in_progress');
    expect(
      taskState(
        task({ actualStart: '2026-12-02', actualFinish: '2026-12-09', percentComplete: 100 }),
      ),
    ).toBe('done');
  });

  it('counts days late against the planned finish, using the actual finish once done', () => {
    expect(taskDelayDays(task({ forecastFinish: '2026-12-15' }))).toBe(5);
    expect(taskDelayDays(task({ forecastFinish: '2026-12-08' }))).toBe(-2);
    // Done on the 12th: 2 days late, whatever the old forecast said.
    expect(taskDelayDays(task({ forecastFinish: '2026-12-20', actualFinish: '2026-12-12' }))).toBe(
      2,
    );
  });

  it('measures planned length counting both ends; a milestone has none', () => {
    expect(plannedDurationDays(task())).toBe(10); // 1st to 10th
    expect(plannedDurationDays(task({ plannedStart: '2026-12-10' }))).toBe(1);
    expect(plannedDurationDays(milestone('2026-12-31'))).toBe(0);
  });
});

describe('project completion', () => {
  it('takes the latest finish as the forecast completion and compares it with the plan', () => {
    const c = scheduleCompletion(
      [
        task({ plannedFinish: '2026-12-10', forecastFinish: '2026-12-14' }),
        task({
          plannedStart: '2026-12-05',
          plannedFinish: '2026-12-20',
          forecastFinish: '2026-12-20',
        }),
        milestone('2026-12-31', { forecastFinish: '2027-01-05' }),
      ],
      '2026-12-31',
    );
    expect(c.scheduleFinish).toBe('2026-12-31');
    expect(c.forecastCompletion).toBe('2027-01-05');
    expect(c.delayDays).toBe(5); // 31-12 -> 05-01
  });

  it('falls back to the schedule planned finish when the project has no planned completion', () => {
    const c = scheduleCompletion([task({ forecastFinish: '2026-12-13' })], null);
    expect(c.delayDays).toBe(3);
  });

  it('weights progress by planned length and rounds down', () => {
    // A: 10 days at 50% = 500; B: 20 days (05-12 to 24-12) at 25% = 500; total 1000 / 30 = 33.3 -> 33
    const c = scheduleCompletion(
      [
        task({ actualStart: '2026-12-01', percentComplete: 50 }),
        task({
          plannedStart: '2026-12-05',
          plannedFinish: '2026-12-24',
          forecastFinish: '2026-12-24',
          actualStart: '2026-12-05',
          percentComplete: 25,
        }),
        milestone('2026-12-31'),
      ],
      null,
    );
    expect(c.progressPercent).toBe(33);
    expect(c.taskCount).toBe(3);
    expect(c.doneCount).toBe(0);
  });

  it('never shows 100% while a milestone is still open', () => {
    const done = task({
      actualStart: '2026-12-01',
      actualFinish: '2026-12-10',
      percentComplete: 100,
    });
    expect(scheduleCompletion([done, milestone('2026-12-31')], null).progressPercent).toBe(99);
    expect(scheduleCompletion([done], null).progressPercent).toBe(100);
  });

  it('uses the share of milestones reached when there are only milestones', () => {
    const reached = milestone('2026-12-01', {
      actualStart: '2026-12-01',
      actualFinish: '2026-12-01',
      percentComplete: 100,
    });
    // 1 of 3 = 33.3 -> 33
    expect(
      scheduleCompletion([reached, milestone('2026-12-10'), milestone('2026-12-20')], null)
        .progressPercent,
    ).toBe(33);
  });

  it('is empty for an empty schedule', () => {
    expect(scheduleCompletion([], '2026-12-31')).toEqual({
      scheduleFinish: null,
      forecastCompletion: null,
      delayDays: null,
      progressPercent: 0,
      taskCount: 0,
      doneCount: 0,
    });
  });
});

describe('alerts', () => {
  const t = (
    over: Partial<TaskDates> & { delayReason?: string | null; lastProgressOn?: string | null } = {},
  ) => ({
    id: 't1',
    ...task(over),
    delayReason: over.delayReason ?? null,
    lastProgressOn: over.lastProgressOn ?? null,
  });

  it('flags an unfinished task whose forecast has passed as overdue (and nothing else)', () => {
    const a = taskAlerts(t({ forecastFinish: '2026-12-10' }), '2026-12-13', settings);
    expect(a.map((x) => x.kind)).toEqual(['overdue']);
    expect(a[0]?.message).toContain('10-12-2026 (3 days ago)');
    expect(a[0]?.severity).toBe('danger');
  });

  it('is not overdue on the due day itself', () => {
    expect(
      taskAlerts(t({ actualStart: '2026-12-01', percentComplete: 10 }), '2026-12-10', settings),
    ).toEqual([]);
  });

  it('flags a late start and a slipped forecast with its reason', () => {
    const a = taskAlerts(
      t({ forecastFinish: '2026-12-15', delayReason: 'Rain or weather' }),
      '2026-12-03',
      settings,
    );
    expect(a.map((x) => x.kind)).toEqual(['late_start', 'slipped']);
    expect(a[1]?.message).toBe('Forecast 5 days after the planned finish (Rain or weather).');
  });

  it('warns about a milestone due within the setting, inclusive', () => {
    const m = { id: 'm', ...milestone('2026-12-17'), delayReason: null, lastProgressOn: null };
    expect(taskAlerts(m, '2026-12-10', settings).map((x) => x.message)).toEqual([
      'Due in 7 days, on 17-12-2026.',
    ]);
    expect(taskAlerts(m, '2026-12-09', settings)).toEqual([]);
    expect(taskAlerts(m, '2026-12-17', settings)[0]?.message).toBe('Due today.');
  });

  it('flags a task in progress with no update for more than the setting', () => {
    const quiet = t({
      actualStart: '2026-11-01',
      percentComplete: 20,
      plannedFinish: '2027-01-31',
      forecastFinish: '2027-01-31',
      lastProgressOn: '2026-11-20',
    });
    // 20-11 to 04-12 is 14 days: not more than the setting yet; 05-12 is 15 days.
    expect(taskAlerts(quiet, '2026-12-04', settings)).toEqual([]);
    expect(taskAlerts(quiet, '2026-12-05', settings).map((x) => x.message)).toEqual([
      'No progress recorded for 15 days.',
    ]);
  });

  it('raises nothing for a finished task', () => {
    expect(
      taskAlerts(
        t({
          actualStart: '2026-12-01',
          actualFinish: '2026-12-20',
          percentComplete: 100,
          forecastFinish: '2026-12-20',
        }),
        '2027-02-01',
        settings,
      ),
    ).toEqual([]);
  });

  it('flags a late project completion and a started project without a baseline', () => {
    const completion = scheduleCompletion([task({ forecastFinish: '2027-01-10' })], '2026-12-31');
    const a = projectScheduleAlerts({
      completion,
      plannedCompletion: '2026-12-31',
      projectStarted: true,
      projectCompleted: false,
      hasBaseline: false,
    });
    expect(a.map((x) => x.kind)).toEqual(['completion_late', 'no_baseline']);
    expect(a[0]?.message).toBe(
      'Forecast completion 10-01-2027 is 10 days after the planned completion 31-12-2026.',
    );
    expect(
      projectScheduleAlerts({
        completion,
        plannedCompletion: '2026-12-31',
        projectStarted: true,
        projectCompleted: true,
        hasBaseline: false,
      }),
    ).toEqual([]);
  });

  it('sorts by severity and counts', () => {
    const list = [
      { kind: 'due_soon', severity: 'info', taskId: null, message: '' },
      { kind: 'overdue', severity: 'danger', taskId: null, message: '' },
      { kind: 'slipped', severity: 'warning', taskId: null, message: '' },
    ] as const;
    expect([...list].sort(compareAlerts).map((a) => a.severity)).toEqual([
      'danger',
      'warning',
      'info',
    ]);
    expect(countAlerts(list)).toEqual({ danger: 1, warning: 1, info: 1 });
  });
});

describe('planned dates and baselines', () => {
  it('checks planned dates', () => {
    expect(plannedDateProblems('task', '2026-12-01', '2026-12-01')).toEqual([]);
    expect(plannedDateProblems('task', '2026-12-02', '2026-12-01')).toHaveLength(1);
    expect(plannedDateProblems('milestone', '2026-12-01', '2026-12-02')).toEqual([
      'A milestone has one date.',
    ]);
  });

  it('moves an on-time forecast with the planned finish, keeps a late one', () => {
    expect(forecastAfterPlannedChange(task(), '2026-12-20')).toEqual({
      forecastFinish: '2026-12-20',
      late: false,
    });
    expect(
      forecastAfterPlannedChange(task({ forecastFinish: '2026-12-15' }), '2026-12-12'),
    ).toEqual({ forecastFinish: '2026-12-15', late: true });
    expect(
      forecastAfterPlannedChange(task({ forecastFinish: '2026-12-15' }), '2026-12-20'),
    ).toEqual({ forecastFinish: '2026-12-15', late: false });
  });

  it('re-baselines an unfinished task to its forecast, shifting a task not yet started', () => {
    // Forecast 5 days late, not started: start and finish both move 5 days.
    expect(rebaselinedDates(task({ forecastFinish: '2026-12-15' }))).toEqual({
      plannedStart: '2026-12-06',
      plannedFinish: '2026-12-15',
    });
    // Started: the planned start stays.
    expect(
      rebaselinedDates(
        task({ forecastFinish: '2026-12-15', actualStart: '2026-12-03', percentComplete: 10 }),
      ),
    ).toEqual({ plannedStart: '2026-12-01', plannedFinish: '2026-12-15' });
    // Forecast earlier than the planned start can be: start never passes the finish.
    expect(
      rebaselinedDates(task({ plannedStart: '2026-12-09', forecastFinish: '2026-12-05' })),
    ).toEqual({ plannedStart: '2026-12-04', plannedFinish: '2026-12-05' });
    expect(rebaselinedDates(milestone('2026-12-31', { forecastFinish: '2027-01-07' }))).toEqual({
      plannedStart: '2027-01-07',
      plannedFinish: '2027-01-07',
    });
    // Finished tasks keep their dates (their delay stays on record).
    const done = task({
      actualStart: '2026-12-01',
      actualFinish: '2026-12-12',
      forecastFinish: '2026-12-12',
      percentComplete: 100,
    });
    expect(rebaselinedDates(done)).toEqual({
      plannedStart: '2026-12-01',
      plannedFinish: '2026-12-10',
    });
  });
});

describe('recording progress', () => {
  const ctx = {
    today: '2026-12-08',
    projectActualStart: '2026-11-15',
    delayReasons: DEFAULT_SCHEDULE_SETTINGS.delayReasons,
  };
  const base = { ...task(), delayReason: null as string | null, delayNote: null as string | null };
  const run = (
    change: RecordProgressRequest,
    over: Partial<typeof base> = {},
    c: ProgressContext = ctx,
  ) => applyProgress({ ...base, ...over }, change, c);

  it('starts a task with a percent and an actual start', () => {
    const r = run({ percentComplete: 30, actualStart: '2026-12-02' });
    expect(r.problems).toEqual([]);
    expect(r.next).toMatchObject({
      percentComplete: 30,
      actualStart: '2026-12-02',
      actualFinish: null,
      forecastFinish: '2026-12-10',
    });
  });

  it('needs an actual start for any progress', () => {
    expect(run({ percentComplete: 10 }).problems).toEqual([
      'actualStart: Enter the actual start date.',
    ]);
  });

  it('marks a task done with its actual finish (100%, forecast = actual)', () => {
    const r = run({ actualStart: '2026-12-01', actualFinish: '2026-12-07' });
    expect(r.problems).toEqual([]);
    expect(r.next).toMatchObject({
      percentComplete: 100,
      forecastFinish: '2026-12-07',
      delayReason: null,
    });
  });

  it('refuses 100% without an actual finish, and a finish below 100%', () => {
    expect(run({ percentComplete: 100, actualStart: '2026-12-01' }).problems).toEqual([
      'actualFinish: Enter the actual finish date to mark it 100% done.',
    ]);
    expect(
      run({ percentComplete: 90, actualStart: '2026-12-01', actualFinish: '2026-12-07' }).problems,
    ).toEqual(['A finished task is 100% done; clear the actual finish to reopen it.']);
  });

  it('refuses future dates, a finish before the start and a start before the project', () => {
    expect(run({ percentComplete: 10, actualStart: '2026-12-09' }).problems).toEqual([
      'actualStart: The actual start cannot be in the future.',
    ]);
    expect(run({ actualStart: '2026-12-05', actualFinish: '2026-12-04' }).problems).toEqual([
      'actualFinish: The actual finish cannot be before the actual start.',
    ]);
    expect(run({ percentComplete: 5, actualStart: '2026-11-10' }).problems).toEqual([
      'actualStart: The project started on 15-11-2026; the task cannot start before it.',
    ]);
  });

  it('refuses actual progress before the project has started, but allows a new forecast', () => {
    const notStarted = { ...ctx, projectActualStart: null };
    expect(run({ percentComplete: 5, actualStart: '2026-12-01' }, {}, notStarted).problems).toEqual(
      ['Record progress once the Director has started the project.'],
    );
    expect(run({ forecastFinish: '2026-12-09' }, {}, notStarted).problems).toEqual([]);
  });

  it('needs a delay reason from the list when the forecast moves past the planned finish', () => {
    expect(run({ forecastFinish: '2026-12-14' }).problems).toEqual([
      'delayReason: The task will finish after its planned finish; choose the delay reason.',
    ]);
    expect(run({ forecastFinish: '2026-12-14', delayReason: 'Aliens' }).problems).toEqual([
      'delayReason: Choose a delay reason from the list.',
    ]);
    const ok = run({
      forecastFinish: '2026-12-14',
      delayReason: 'Rain or weather',
      delayNote: 'Two days of heavy rain',
    });
    expect(ok.problems).toEqual([]);
    expect(ok.next).toMatchObject({
      delayReason: 'Rain or weather',
      delayNote: 'Two days of heavy rain',
    });
  });

  it('keeps the recorded reason while the late finish does not move, and asks again when it does', () => {
    const late = { forecastFinish: '2026-12-14', delayReason: 'Rain or weather', delayNote: null };
    expect(run({ percentComplete: 40, actualStart: '2026-12-02' }, late).problems).toEqual([]);
    expect(run({ forecastFinish: '2026-12-18' }, late).problems).toHaveLength(1);
    // A reason no longer in the list still stands if it is the one already recorded.
    expect(
      run(
        { forecastFinish: '2026-12-18', delayReason: 'Monsoon' },
        { ...late, delayReason: 'Monsoon' },
      ).problems,
    ).toEqual([]);
  });

  it('clears the reason when the task is back on time', () => {
    const r = run(
      { forecastFinish: '2026-12-10' },
      { forecastFinish: '2026-12-14', delayReason: 'Rain or weather', delayNote: 'x' },
    );
    expect(r.problems).toEqual([]);
    expect(r.next).toMatchObject({ delayReason: null, delayNote: null });
  });

  it('asks for a new forecast once the old one has passed', () => {
    const old = {
      forecastFinish: '2026-12-05',
      plannedFinish: '2026-12-05',
      actualStart: '2026-12-01',
      percentComplete: 50,
    };
    expect(run({ percentComplete: 60 }, old).problems).toEqual([
      'forecastFinish: The forecast finish has passed; enter a new forecast.',
    ]);
    expect(
      run(
        { percentComplete: 60, forecastFinish: '2026-12-12', delayReason: 'Labour shortage' },
        old,
      ).problems,
    ).toEqual([]);
  });

  it('needs a remark to reopen a finished task', () => {
    const done = {
      actualStart: '2026-12-01',
      actualFinish: '2026-12-07',
      forecastFinish: '2026-12-07',
      percentComplete: 100,
    };
    expect(
      run({ actualFinish: null, percentComplete: 90, forecastFinish: '2026-12-09' }, done).problems,
    ).toEqual(['note: Say why the finished task is reopened.']);
    expect(
      run(
        {
          actualFinish: null,
          percentComplete: 90,
          forecastFinish: '2026-12-09',
          note: 'Snag found',
        },
        done,
      ).problems,
    ).toEqual([]);
  });

  it('asks for a percent below 100 to reopen a finished task', () => {
    const done = {
      actualStart: '2026-12-01',
      actualFinish: '2026-12-07',
      forecastFinish: '2026-12-07',
      percentComplete: 100,
    };
    expect(
      run({ actualFinish: null, forecastFinish: '2026-12-09', note: 'Snag' }, done).problems,
    ).toEqual(['percentComplete: Enter the percent complete (below 100) to reopen the task.']);
  });

  it('lets a milestone be reached before the project starts', () => {
    const m = { ...milestone('2026-12-10'), delayReason: null, delayNote: null };
    const r = applyProgress(
      m,
      { actualFinish: '2026-12-01' },
      { ...ctx, projectActualStart: null },
    );
    expect(r.problems).toEqual([]);
  });

  it('treats a milestone as reached or not, on one date', () => {
    const m = { ...milestone('2026-12-10'), delayReason: null, delayNote: null };
    const r = applyProgress(m, { actualFinish: '2026-12-08' }, ctx);
    expect(r.problems).toEqual([]);
    expect(r.next).toMatchObject({
      actualStart: '2026-12-08',
      actualFinish: '2026-12-08',
      percentComplete: 100,
    });
    expect(applyProgress(m, { percentComplete: 50 }, ctx).problems).toEqual([
      'A milestone is reached or not: enter the date it was reached.',
    ]);
  });

  it('refuses an update that changes nothing (unless it carries a remark)', () => {
    expect(run({}).problems).toEqual(['Nothing changed.']);
    expect(run({ note: 'Checked on site' }).problems).toEqual([]);
  });
});

describe('requests and settings', () => {
  it('needs a planned start for a task, not for a milestone', () => {
    const id = '0d6f4c02-4c5b-4d0e-9a39-2b7c1a7a3c11';
    expect(
      createScheduleTaskRequestSchema.safeParse({
        projectId: id,
        kind: 'task',
        name: 'Footings',
        plannedFinish: '2026-12-10',
      }).success,
    ).toBe(false);
    expect(
      createScheduleTaskRequestSchema.safeParse({
        projectId: id,
        kind: 'milestone',
        name: 'Slab cast',
        plannedFinish: '2026-12-10',
      }).success,
    ).toBe(true);
    expect(
      createScheduleTaskRequestSchema.safeParse({
        projectId: id,
        kind: 'task',
        name: 'Footings',
        plannedStart: '2026-12-11',
        plannedFinish: '2026-12-10',
      }).success,
    ).toBe(false);
  });

  it('checks the settings', () => {
    expect(scheduleSettingsSchema.safeParse(DEFAULT_SCHEDULE_SETTINGS).success).toBe(true);
    expect(
      scheduleSettingsSchema.safeParse({ ...DEFAULT_SCHEDULE_SETTINGS, delayReasons: [] }).success,
    ).toBe(false);
    expect(
      scheduleSettingsSchema.safeParse({
        ...DEFAULT_SCHEDULE_SETTINGS,
        delayReasons: ['Rain', 'rain'],
      }).success,
    ).toBe(false);
    expect(
      scheduleSettingsSchema.safeParse({ ...DEFAULT_SCHEDULE_SETTINGS, dueSoonDays: 0 }).success,
    ).toBe(false);
    expect(
      scheduleSettingsSchema.safeParse({ ...DEFAULT_SCHEDULE_SETTINGS, staleDays: 91 }).success,
    ).toBe(false);
  });
});
