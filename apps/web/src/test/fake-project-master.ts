import {
  type ChangeProjectStatusRequest,
  type CostCodeView,
  type CreateBlockRequest,
  type CreateCostCodeRequest,
  type CreateProjectRequest,
  type ProjectBlock,
  type ProjectDetail,
  type UpdateBlockRequest,
  type UpdateCostCodeRequest,
  type UpdateProjectRequest,
  costCodeParentCode,
  describeCostCodes,
  statusChangeProblem,
  toIsoDateInIndia,
} from '@erp/shared';
import { vi } from 'vitest';
import { ApiRequestError } from '@/api/client';
import { type ProjectMasterClient, setProjectMasterClient } from '@/data/project-master';
import { PARTY_CLIENT, fakeParties } from './fake-parties';

const err = (status: number, code: string, message: string) =>
  new ApiRequestError(status, code, message);

export const P_ACTIVE = '11111111-1111-4111-8111-111111111111';
export const P_PLANNED = '22222222-2222-4222-8222-222222222222';
export const P_NO_DATES = '33333333-3333-4333-8333-333333333333';
export const P_DONE = '44444444-4444-4444-8444-444444444444';
export const UNKNOWN_PROJECT = '99999999-9999-4999-8999-999999999999';

const at = '2026-11-01T09:00:00.000Z';

function project(over: Partial<ProjectDetail> & Pick<ProjectDetail, 'id' | 'code'>): ProjectDetail {
  return {
    name: over.code,
    type: 'contract',
    status: 'planned',
    city: 'Pune',
    stateCode: '27',
    siteAddress: null,
    clientName: null,
    clientPartyId: null,
    clientPartyName: null,
    description: null,
    estimatedStart: null,
    estimatedCompletion: null,
    actualStart: null,
    actualCompletion: null,
    statusNote: null,
    statusChangedAt: null,
    createdAt: at,
    updatedAt: at,
    blockCount: 0,
    costCodeCount: 0,
    ...over,
  };
}

const partyName = (id: string | null | undefined): string | null =>
  (id && fakeParties.parties.find((p) => p.id === id)?.tallyName) || null;

function seedProjects(): ProjectDetail[] {
  return [
    project({
      id: P_ACTIVE,
      code: 'PRJ-001',
      name: 'Riverside Towers',
      status: 'active',
      clientName: 'Demo Realty Limited',
      estimatedStart: '2026-01-15',
      estimatedCompletion: '2027-12-31',
      actualStart: '2026-01-20',
      statusChangedAt: at,
      blockCount: 1,
      costCodeCount: 1,
    }),
    project({
      id: P_PLANNED,
      code: 'PRJ-004',
      name: 'Lakeview Plots',
      type: 'development',
      city: 'Nashik',
      estimatedStart: '2027-02-01',
      estimatedCompletion: '2028-06-30',
      clientPartyId: PARTY_CLIENT,
      clientPartyName: 'Riverside Estates Pvt Ltd (demo client)',
    }),
    project({ id: P_NO_DATES, code: 'PRJ-005', name: 'Hilltop Villas', city: 'Pune' }),
    project({
      id: P_DONE,
      code: 'PRJ-009',
      name: 'Old Depot',
      status: 'completed',
      city: 'Mumbai',
      stateCode: '27',
      estimatedStart: '2024-01-01',
      estimatedCompletion: '2025-01-01',
      actualStart: '2024-01-05',
      actualCompletion: '2025-02-01',
    }),
  ];
}

type Raw = Omit<CostCodeView, 'level' | 'hasChildren' | 'usable' | 'parentId'>;
const std = (code: string, name: string, unit: string | null = null): Raw => ({
  id: `std-${code}`,
  projectId: null,
  code,
  name,
  description: null,
  unit,
  active: true,
});

function seedCostCodes(): Raw[] {
  return [
    std('01', 'Preliminaries'),
    std('01.01', 'Site setup'),
    std('02', 'Earthwork'),
    std('03', 'Concrete'),
    std('03.01', 'Foundation concrete', 'cum'),
    std('03.02', 'Slab concrete', 'cum'),
    { ...std('03.90', 'Client finish'), id: 'own-03.90', projectId: P_ACTIVE, unit: 'sqm' },
  ];
}

let tick = 0;
const nextStamp = () =>
  new Date(Date.parse('2026-11-02T10:00:00.000Z') + ++tick * 1000).toISOString();

export const FAKE_TODAY = toIsoDateInIndia(new Date());

/** In-memory project master that follows the API's rules closely enough for the screens. */
export class FakeProjectMaster implements ProjectMasterClient {
  projects: ProjectDetail[] = seedProjects();
  blocks: ProjectBlock[] = [
    {
      id: 'blk-1',
      projectId: P_ACTIVE,
      code: 'T1',
      name: 'Tower 1',
      kind: 'tower',
      sortOrder: 0,
      active: true,
    },
  ];
  rawCodes: Raw[] = seedCostCodes();
  failList = false;
  private seq = 100;

  private find(id: string): ProjectDetail {
    const p = this.projects.find((x) => x.id === id);
    if (!p) throw err(404, 'PROJECT_NOT_FOUND', 'That project was not found.');
    return p;
  }
  private save(next: ProjectDetail): ProjectDetail {
    this.projects = this.projects.map((p) => (p.id === next.id ? next : p));
    return next;
  }
  private recount(id: string) {
    const p = this.find(id);
    this.save({
      ...p,
      blockCount: this.blocks.filter((b) => b.projectId === id).length,
      costCodeCount: this.rawCodes.filter((c) => c.projectId === id).length,
    });
  }
  private checkFresh(p: ProjectDetail, expected: string) {
    if (p.updatedAt !== expected) {
      throw err(
        409,
        'PROJECT_CHANGED_SINCE_READ',
        'This project was changed by someone else after you opened it.',
      );
    }
  }

  /** Tests make a project look changed by someone else. */
  touch(id: string) {
    this.save({ ...this.find(id), updatedAt: nextStamp() });
  }

  list = vi.fn(async () => {
    if (this.failList) throw err(500, 'SERVER_ERROR', 'Something went wrong.');
    return this.projects.map((p) => ({ ...p }));
  });
  get = vi.fn(async (id: string) => ({ ...this.find(id) }));

  create = vi.fn(async (input: CreateProjectRequest) => {
    if (this.projects.some((p) => p.code === input.code)) {
      throw err(409, 'PROJECT_CODE_TAKEN', `The project code ${input.code} is already used.`);
    }
    const stamp = nextStamp();
    const p = project({
      id: `aaaaaaaa-aaaa-4aaa-8aaa-${String(++this.seq).padStart(12, '0')}`,
      code: input.code,
      name: input.name,
      type: input.type,
      city: input.city,
      stateCode: input.stateCode ?? null,
      siteAddress: input.siteAddress ?? null,
      clientName: input.clientName ?? null,
      clientPartyId: input.clientPartyId ?? null,
      clientPartyName: partyName(input.clientPartyId),
      description: input.description ?? null,
      estimatedStart: input.estimatedStart ?? null,
      estimatedCompletion: input.estimatedCompletion ?? null,
      createdAt: stamp,
      updatedAt: stamp,
    });
    this.projects = [...this.projects, p];
    return { ...p };
  });

  update = vi.fn(async (id: string, input: UpdateProjectRequest) => {
    const p = this.find(id);
    this.checkFresh(p, input.expectedUpdatedAt);
    if (input.type && input.type !== p.type && p.status !== 'planned') {
      throw err(
        409,
        'PROJECT_TYPE_LOCKED',
        'The type can only change while the project is planned.',
      );
    }
    const { expectedUpdatedAt: _e, ...fields } = input;
    void _e;
    const named =
      'clientPartyId' in fields ? { clientPartyName: partyName(fields.clientPartyId) } : {};
    return {
      ...this.save({ ...p, ...fields, ...named, updatedAt: nextStamp() } as ProjectDetail),
    };
  });

  changeStatus = vi.fn(async (id: string, input: ChangeProjectStatusRequest) => {
    const p = this.find(id);
    this.checkFresh(p, input.expectedUpdatedAt);
    const date = input.date ?? FAKE_TODAY;
    const problem = statusChangeProblem(
      p,
      { status: input.status, date, reason: input.reason },
      FAKE_TODAY,
    );
    if (problem) throw err(409, 'PROJECT_STATUS_CHANGE_REFUSED', problem);
    const next: ProjectDetail = {
      ...p,
      status: input.status,
      statusNote: input.reason ?? null,
      statusChangedAt: nextStamp(),
      updatedAt: nextStamp(),
    };
    if (input.status === 'active' && !p.actualStart) next.actualStart = date;
    if (input.status === 'completed') next.actualCompletion = date;
    if (input.status === 'active' && p.status === 'completed') next.actualCompletion = null;
    return { ...this.save(next) };
  });

  remove = vi.fn(async (id: string) => {
    const p = this.find(id);
    if (p.status !== 'planned') {
      throw err(409, 'PROJECT_DELETE_REFUSED', 'Only a planned project can be deleted.');
    }
    this.projects = this.projects.filter((x) => x.id !== id);
  });

  exportProjectsCsv = vi.fn(async () => {});

  listBlocks = vi.fn(async (projectId: string) => {
    this.find(projectId);
    return this.blocks.filter((b) => b.projectId === projectId).map((b) => ({ ...b }));
  });
  createBlock = vi.fn(async (projectId: string, input: CreateBlockRequest) => {
    this.find(projectId);
    if (this.blocks.some((b) => b.projectId === projectId && b.code === input.code)) {
      throw err(409, 'BLOCK_CODE_TAKEN', `This project already has a block ${input.code}.`);
    }
    const b: ProjectBlock = {
      id: `blk-${++this.seq}`,
      projectId,
      code: input.code,
      name: input.name,
      kind: input.kind,
      sortOrder: input.sortOrder ?? 0,
      active: true,
    };
    this.blocks = [...this.blocks, b];
    this.recount(projectId);
    return { ...b };
  });
  updateBlock = vi.fn(async (projectId: string, blockId: string, input: UpdateBlockRequest) => {
    const b = this.blocks.find((x) => x.id === blockId && x.projectId === projectId);
    if (!b) throw err(404, 'BLOCK_NOT_FOUND', 'That block was not found.');
    const next = { ...b, ...input };
    this.blocks = this.blocks.map((x) => (x.id === blockId ? next : x));
    return { ...next };
  });
  removeBlock = vi.fn(async (projectId: string, blockId: string) => {
    this.blocks = this.blocks.filter((x) => !(x.id === blockId && x.projectId === projectId));
    this.recount(projectId);
  });

  private view(projectId: string | undefined): CostCodeView[] {
    const rows = this.rawCodes.filter((c) => c.projectId === null || c.projectId === projectId);
    const idByCode = new Map(rows.map((r) => [r.code, r.id]));
    return describeCostCodes(
      rows.map((r) => {
        const parent = costCodeParentCode(r.code);
        return { ...r, parentId: parent ? (idByCode.get(parent) ?? null) : null };
      }),
    );
  }

  listCostCodes = vi.fn(async (projectId?: string) => this.view(projectId).map((c) => ({ ...c })));

  createCostCode = vi.fn(async (input: CreateCostCodeRequest) => {
    const projectId = input.projectId ?? null;
    const visible = this.rawCodes.filter((c) => c.projectId === null || c.projectId === projectId);
    if (visible.some((c) => c.code === input.code)) {
      throw err(409, 'COST_CODE_TAKEN', `The cost code ${input.code} already exists.`);
    }
    const parent = costCodeParentCode(input.code);
    if (parent && !visible.some((c) => c.code === parent)) {
      throw err(
        409,
        'COST_CODE_BAD_PARENT',
        `The heading ${parent} does not exist. Add it first, then add ${input.code}.`,
      );
    }
    const raw: Raw = {
      id: `cc-${++this.seq}`,
      projectId,
      code: input.code,
      name: input.name,
      description: input.description ?? null,
      unit: input.unit ?? null,
      active: true,
    };
    this.rawCodes = [...this.rawCodes, raw];
    if (projectId) this.recount(projectId);
    return this.view(projectId ?? undefined).find((c) => c.id === raw.id)!;
  });

  updateCostCode = vi.fn(async (id: string, input: UpdateCostCodeRequest) => {
    const raw = this.rawCodes.find((c) => c.id === id);
    if (!raw) throw err(404, 'COST_CODE_NOT_FOUND', 'That cost code was not found.');
    const next = { ...raw, ...input } as Raw;
    this.rawCodes = this.rawCodes.map((c) => (c.id === id ? next : c));
    return this.view(raw.projectId ?? undefined).find((c) => c.id === id)!;
  });

  removeCostCode = vi.fn(async (id: string) => {
    const raw = this.rawCodes.find((c) => c.id === id);
    if (!raw) throw err(404, 'COST_CODE_NOT_FOUND', 'That cost code was not found.');
    if (this.rawCodes.some((c) => costCodeParentCode(c.code) === raw.code)) {
      throw err(409, 'COST_CODE_HAS_CHILDREN', 'This code has codes under it. Delete those first.');
    }
    this.rawCodes = this.rawCodes.filter((c) => c.id !== id);
    if (raw.projectId) this.recount(raw.projectId);
  });

  exportCostCodesCsv = vi.fn(async () => {});
}

export let fakeProjectMaster = new FakeProjectMaster();

export function resetFakeProjectMaster(): void {
  fakeProjectMaster = new FakeProjectMaster();
  setProjectMasterClient(fakeProjectMaster);
}
