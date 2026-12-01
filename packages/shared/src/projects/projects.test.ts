import { describe, expect, it } from 'vitest';
import {
  changeProjectStatusRequestSchema,
  compareCostCodes,
  costCodeLevel,
  costCodeParentCode,
  costCodeSchema,
  createBlockRequestSchema,
  createCostCodeRequestSchema,
  createProjectRequestSchema,
  describeCostCodes,
  PROJECT_STATUS_TRANSITIONS,
  projectCodeSchema,
  statusActionLabel,
  statusChangeNeedsReason,
  statusChangeProblem,
  updateProjectRequestSchema,
} from '../index.js';

const base = {
  code: 'prj-101',
  name: '  Test Towers ',
  type: 'contract' as const,
  city: 'Pune',
};

describe('project code', () => {
  it('is upper-cased and trimmed', () => {
    expect(projectCodeSchema.parse('  prj-101 ')).toBe('PRJ-101');
  });

  it.each([
    ['A', 'too short'],
    ['ABCDEFGHIJKLM', '13 characters'],
    ['-AB', 'starts with a hyphen'],
    ['AB_1', 'underscore'],
    ['AB 1', 'space'],
    ['AB/1', 'slash'],
    ['ALL', 'reserved'],
    ['company', 'reserved, any case'],
  ])('refuses %s (%s)', (code) => {
    expect(projectCodeSchema.safeParse(code).success).toBe(false);
  });

  it.each(['AB', 'PRJ-001', 'ABCDEFGHIJKL', '2026-T1'])('accepts %s', (code) => {
    expect(projectCodeSchema.safeParse(code).success).toBe(true);
  });
});

describe('create project request', () => {
  it('trims fields and turns empty optional text into null', () => {
    const v = createProjectRequestSchema.parse({
      ...base,
      clientName: '  ',
      siteAddress: ' Plot 4 ',
    });
    expect(v).toMatchObject({
      code: 'PRJ-101',
      name: 'Test Towers',
      clientName: null,
      siteAddress: 'Plot 4',
    });
  });

  it('needs a name and a city', () => {
    const r = createProjectRequestSchema.safeParse({ ...base, name: ' ', city: '' });
    expect(r.success).toBe(false);
    expect(r.error!.issues.map((i) => i.path[0]).sort()).toEqual(['city', 'name']);
  });

  it('refuses a completion date before the start date, accepts the same day', () => {
    const bad = createProjectRequestSchema.safeParse({
      ...base,
      estimatedStart: '2027-04-01',
      estimatedCompletion: '2027-03-31',
    });
    expect(bad.success).toBe(false);
    expect(bad.error!.issues[0]!.path).toEqual(['estimatedCompletion']);
    expect(
      createProjectRequestSchema.safeParse({
        ...base,
        estimatedStart: '2027-04-01',
        estimatedCompletion: '2027-04-01',
      }).success,
    ).toBe(true);
  });

  it('refuses impossible dates and unknown states', () => {
    expect(
      createProjectRequestSchema.safeParse({ ...base, estimatedStart: '2027-02-30' }).success,
    ).toBe(false);
    expect(createProjectRequestSchema.safeParse({ ...base, stateCode: '99' }).success).toBe(false);
    expect(createProjectRequestSchema.safeParse({ ...base, stateCode: '27' }).success).toBe(true);
  });

  it('refuses an unknown type', () => {
    expect(createProjectRequestSchema.safeParse({ ...base, type: 'both' }).success).toBe(false);
  });
});

describe('update project request', () => {
  const at = '2026-12-01T05:00:00.000Z';
  it('needs the version the editor saw', () => {
    expect(updateProjectRequestSchema.safeParse({ name: 'X' }).success).toBe(false);
    expect(updateProjectRequestSchema.safeParse({ name: 'X', expectedUpdatedAt: at }).success).toBe(
      true,
    );
  });
  it('has no code field: a code sent along is dropped', () => {
    const v = updateProjectRequestSchema.parse({ code: 'NEW', expectedUpdatedAt: at });
    expect(v).not.toHaveProperty('code');
  });
  it('checks the date order when both dates are sent', () => {
    expect(
      updateProjectRequestSchema.safeParse({
        estimatedStart: '2027-01-02',
        estimatedCompletion: '2027-01-01',
        expectedUpdatedAt: at,
      }).success,
    ).toBe(false);
  });
});

describe('status changes', () => {
  const planned = {
    status: 'planned' as const,
    estimatedStart: '2027-01-01',
    estimatedCompletion: '2028-06-30',
    actualStart: null,
  };
  const today = '2026-12-01';

  it('follows the transition table', () => {
    expect(PROJECT_STATUS_TRANSITIONS.planned).toEqual(['active', 'on_hold']);
    expect(PROJECT_STATUS_TRANSITIONS.completed).toEqual(['active']);
    // Nothing goes back to planned.
    for (const targets of Object.values(PROJECT_STATUS_TRANSITIONS)) {
      expect(targets).not.toContain('planned');
    }
  });

  it('allows starting a planned project with its estimated dates', () => {
    expect(statusChangeProblem(planned, { status: 'active', date: today }, today)).toBeNull();
  });

  it('refuses to start without the estimated dates', () => {
    expect(
      statusChangeProblem(
        { ...planned, estimatedCompletion: null },
        { status: 'active', date: today },
        today,
      ),
    ).toMatch(/estimated start and completion/);
  });

  it('refuses a move that is not in the table, and a move to the same status', () => {
    expect(statusChangeProblem(planned, { status: 'completed', date: today }, today)).toMatch(
      /cannot be changed/,
    );
    expect(statusChangeProblem(planned, { status: 'planned', date: today }, today)).toMatch(
      /already planned/,
    );
  });

  it('refuses a date in the future (tomorrow), allows today', () => {
    expect(statusChangeProblem(planned, { status: 'active', date: '2026-12-02' }, today)).toMatch(
      /future/,
    );
  });

  it('needs a reason to put on hold or reopen, not to start or complete', () => {
    expect(statusChangeNeedsReason('active', 'on_hold')).toBe(true);
    expect(statusChangeNeedsReason('completed', 'active')).toBe(true);
    expect(statusChangeNeedsReason('on_hold', 'active')).toBe(false);
    expect(statusChangeNeedsReason('active', 'completed')).toBe(false);
    const active = { ...planned, status: 'active' as const, actualStart: '2026-11-01' };
    expect(
      statusChangeProblem(active, { status: 'on_hold', date: today, reason: '  ' }, today),
    ).toMatch(/reason/);
    expect(
      statusChangeProblem(
        active,
        { status: 'on_hold', date: today, reason: 'Client stop notice' },
        today,
      ),
    ).toBeNull();
  });

  it('refuses a completion date before the actual start', () => {
    const active = { ...planned, status: 'active' as const, actualStart: '2026-11-01' };
    expect(statusChangeProblem(active, { status: 'completed', date: '2026-10-31' }, today)).toMatch(
      /before the day/,
    );
    expect(
      statusChangeProblem(active, { status: 'completed', date: '2026-11-01' }, today),
    ).toBeNull();
  });

  it('refuses to complete a project that never started (planned, then on hold)', () => {
    const held = { ...planned, status: 'on_hold' as const };
    expect(statusChangeProblem(held, { status: 'completed', date: today }, today)).toMatch(
      /never started/,
    );
  });

  it('labels each move in plain words', () => {
    expect(statusActionLabel('planned', 'active')).toBe('Start project');
    expect(statusActionLabel('on_hold', 'active')).toBe('Resume work');
    expect(statusActionLabel('completed', 'active')).toBe('Reopen project');
    expect(statusActionLabel('active', 'on_hold')).toBe('Put on hold');
    expect(statusActionLabel('active', 'completed')).toBe('Mark completed');
  });

  it('request needs the version and a known status', () => {
    expect(
      changeProjectStatusRequestSchema.safeParse({
        status: 'active',
        expectedUpdatedAt: '2026-12-01T05:00:00.000Z',
      }).success,
    ).toBe(true);
    expect(
      changeProjectStatusRequestSchema.safeParse({
        status: 'closed',
        expectedUpdatedAt: '2026-12-01T05:00:00.000Z',
      }).success,
    ).toBe(false);
  });
});

describe('blocks', () => {
  it('upper-cases codes and limits them to 8 characters', () => {
    expect(
      createBlockRequestSchema.parse({ code: 't-a', name: 'Tower A', kind: 'tower' }).code,
    ).toBe('T-A');
    expect(
      createBlockRequestSchema.safeParse({ code: 'TOWERNINE', name: 'X', kind: 'tower' }).success,
    ).toBe(false);
    expect(
      createBlockRequestSchema.safeParse({ code: 'A', name: 'X', kind: 'block' }).success,
    ).toBe(false);
  });
});

describe('cost codes', () => {
  it.each(['01', '01.02', '01.02.03', 'CIV.EXC.01.A', 'ABCDEF'])('accepts %s', (c) => {
    expect(costCodeSchema.safeParse(c).success).toBe(true);
  });
  it.each(['', '01.', '.01', '01..02', '1.2.3.4.5', 'ABCDEFG', '01-02', '01 02'])(
    'refuses "%s"',
    (c) => {
      expect(costCodeSchema.safeParse(c).success).toBe(false);
    },
  );
  it('upper-cases', () => {
    expect(costCodeSchema.parse(' civ.a ')).toBe('CIV.A');
  });

  it('knows the level and the heading code', () => {
    expect(costCodeLevel('03')).toBe(1);
    expect(costCodeLevel('03.02.01')).toBe(3);
    expect(costCodeParentCode('03')).toBeNull();
    expect(costCodeParentCode('03.02.01')).toBe('03.02');
  });

  it('sorts in natural order, each code straight after its heading', () => {
    const codes = ['10', '2', '02.10', '02.9', '02', 'A', '1', '02.9.1'];
    // "02" and "2" are equal as numbers; text order then puts "02" (and its codes) first.
    expect([...codes].sort(compareCostCodes)).toEqual([
      '1',
      '02',
      '02.9',
      '02.9.1',
      '02.10',
      '2',
      '10',
      'A',
    ]);
  });

  it('a project code may be standard (null) or a project id', () => {
    expect(createCostCodeRequestSchema.safeParse({ code: '01', name: 'Civil' }).success).toBe(true);
    expect(
      createCostCodeRequestSchema.safeParse({ code: '01', name: 'Civil', projectId: 'PRJ-1' })
        .success,
    ).toBe(false);
  });

  it('works out headings and which codes later phases may book to', () => {
    const rows = [
      { id: 'a', code: '01', parentId: null, active: true },
      { id: 'b', code: '01.01', parentId: 'a', active: true },
      { id: 'c', code: '01.02', parentId: 'a', active: false },
      { id: 'd', code: '02', parentId: null, active: false },
      { id: 'e', code: '02.01', parentId: 'd', active: true },
      { id: 'f', code: '03', parentId: null, active: true },
    ];
    const out = Object.fromEntries(describeCostCodes(rows).map((r) => [r.code, r]));
    expect(out['01']).toMatchObject({ hasChildren: true, usable: false, level: 1 });
    expect(out['01.01']).toMatchObject({ hasChildren: false, usable: true, level: 2 });
    expect(out['01.02']!.usable).toBe(false); // inactive itself
    expect(out['02.01']!.usable).toBe(false); // its heading is inactive
    expect(out['03']!.usable).toBe(true); // a top-level code with nothing under it
    expect(describeCostCodes(rows).map((r) => r.code)).toEqual([
      '01',
      '01.01',
      '01.02',
      '02',
      '02.01',
      '03',
    ]);
  });
});
