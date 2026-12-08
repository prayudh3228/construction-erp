import {
  ESTIMATE_ERROR_CODES,
  type AddEstimateLinesRequest,
  type BudgetRow,
  type BudgetSummaryRow,
  type BudgetView,
  type CreateEstimateRequest,
  type EstimateDetail,
  type EstimateLineChangeResult,
  type EstimateLineInput,
  type EstimateLineView,
  type EstimateSummary,
  type Paise,
  type UpdateEstimateLineRequest,
  type UpdateEstimateRequest,
  amountsByCostCode,
  budgetTree,
  can,
  describeCostCodes,
  costCodeParentCode,
  estimateLineAmount,
  estimateSubmitProblems,
  estimateTotal,
  estimateVersionLabel,
  fromPaiseString,
  toIsoDateInIndia,
  toPaiseString,
  ZERO,
} from '@erp/shared';
import { vi } from 'vitest';
import { ApiRequestError } from '@/api/client';
import {
  type BudgetsClient,
  type EstimatesClient,
  setBudgetsClient,
  setEstimatesClient,
} from '@/data/estimates';
import { fakeAuth } from './fake-auth';
import { fakeBoq } from './fake-documents';
import { P_ACTIVE, fakeProjectMaster } from './fake-project-master';

const err = (status: number, code: string, message: string, details: string[] = []) =>
  new ApiRequestError(status, code, message, details);

let tick = 0;
const nextStamp = () =>
  new Date(Date.parse('2026-11-10T10:00:00.000Z') + ++tick * 1000).toISOString();

/** Codes the demo estimate uses that the fake project master does not list. */
const EXTRA_CODES = [
  ['02.01', 'Excavation'],
  ['02.02', 'Backfilling'],
  ['03.03', 'Column concrete'],
  ['05', 'Masonry'],
  ['05.04', 'Brick masonry'],
] as const;

interface CodeRow {
  id: string;
  code: string;
  name: string;
  parentId: string | null;
  active: boolean;
}

interface LineRow {
  id: string;
  itemRef: string | null;
  description: string;
  unit: string;
  quantity: string;
  rate: Paise | null;
  costCodeId: string | null;
}

interface Given {
  step: number;
  userName: string;
  roleName: string;
  note: string | null;
  at: string;
}

interface Row {
  summary: EstimateSummary;
  lines: LineRow[];
  given: Given[];
}

const quantity3 = (q: string): string => {
  const [whole = '0', dec = ''] = q.trim().split('.');
  return `${whole}.${dec.padEnd(3, '0')}`;
};

const DEMO_LINES: [string, string, string, string, string, string][] = [
  ['02.01', '2.1', 'Excavation in all soils up to 3 m depth', 'cum', '4200', '310'],
  ['02.02', '2.2', 'Backfilling with approved material', 'cum', '1850.5', '165'],
  ['03.01', '3.1', 'Foundation concrete M25', 'cum', '640', '6200'],
  ['03.02', '3.2', 'Slab concrete M25', 'cum', '410.25', '6450'],
  ['03.03', '3.3', 'Column concrete M30', 'cum', '96', '7100'],
  ['05.04', '5.4', 'Brick masonry in cement mortar', 'cum', '520', '5450'],
];

/** In-memory estimates and budget that follow the API's rules closely enough for the screens. */
export class FakeEstimates implements EstimatesClient {
  rows: Row[] = [];
  budgetExport = vi.fn(async (_projectId: string) => {});
  /** The budget calls, as the client the screens use. */
  readonly budgets: BudgetsClient = {
    view: (projectId, compareTo) => this.view(projectId, compareTo),
    summary: () => this.summary(),
    exportCsv: (projectId) => this.budgetExport(projectId),
  };
  private seq = 0;

  constructor() {
    for (const projectId of [P_ACTIVE, 'PRJ-001']) {
      const lines: LineRow[] = DEMO_LINES.map(([code, itemRef, description, unit, q, rate]) => ({
        id: this.id('line'),
        itemRef,
        description,
        unit,
        quantity: quantity3(q),
        rate: BigInt(rate) * 100n,
        costCodeId: `std-${code}`,
      })) as LineRow[];
      const summary: EstimateSummary = {
        id: this.id('est'),
        projectId,
        version: 1,
        title: 'Estimate V1 (demo)',
        status: 'approved',
        note: null,
        total: '0',
        lineCount: 0,
        sourceLabel: 'Blank',
        estimateDate: '2026-10-10',
        createdByName: 'Planning User',
        createdAt: '2026-10-08T09:00:00.000Z',
        submittedByName: 'Planning User',
        submittedAt: '2026-10-10T09:00:00.000Z',
        approvedAt: '2026-10-12T09:00:00.000Z',
        returnReason: null,
        updatedAt: '2026-10-12T09:00:00.000Z',
      };
      const row: Row = {
        summary,
        lines,
        given: [
          {
            step: 1,
            userName: 'Demo Director',
            roleName: 'Director',
            note: null,
            at: '2026-10-12T09:00:00.000Z',
          },
        ],
      };
      this.recount(row);
      this.rows.push(row);
    }
  }

  private id(prefix: string) {
    return `${prefix}-${++this.seq}`;
  }

  // ---- helpers -------------------------------------------------------------------------

  private recount(row: Row) {
    const amounts = row.lines.map((l) => ({ amount: this.amount(l) }));
    row.summary.total = toPaiseString(estimateTotal(amounts));
    row.summary.lineCount = row.lines.length;
  }
  private amount = (l: LineRow): Paise | null =>
    l.rate === null ? null : estimateLineAmount(l.quantity, l.rate);

  private find(id: string): Row {
    const row = this.rows.find((r) => r.summary.id === id);
    if (!row) throw err(404, ESTIMATE_ERROR_CODES.notFound, 'That estimate was not found.');
    return row;
  }
  private openOf(projectId: string): Row | undefined {
    return this.rows.find(
      (r) =>
        r.summary.projectId === projectId &&
        (r.summary.status === 'draft' || r.summary.status === 'submitted'),
    );
  }
  private baselineOf(projectId: string): Row | undefined {
    return this.rows.find(
      (r) => r.summary.projectId === projectId && r.summary.status === 'approved',
    );
  }
  private needDraft(row: Row) {
    if (row.summary.status !== 'draft') {
      throw err(
        409,
        ESTIMATE_ERROR_CODES.locked,
        'Only a draft can be changed. Withdraw it or start a new version first.',
      );
    }
  }
  private fresh(row: Row, expected: string) {
    if (row.summary.updatedAt !== expected) {
      throw err(
        409,
        ESTIMATE_ERROR_CODES.stale,
        'This estimate was changed by someone else after you opened it.',
      );
    }
  }
  private touchRow(row: Row) {
    row.summary.updatedAt = nextStamp();
    this.recount(row);
  }

  /** Tests make an estimate look changed by someone else. */
  touch(id: string) {
    this.touchRow(this.find(id));
  }

  private async codes(projectId: string) {
    const master = await fakeProjectMaster.listCostCodes(projectId);
    const rows: CodeRow[] = master.map((c) => ({
      id: c.id,
      code: c.code,
      name: c.name,
      parentId: c.parentId,
      active: c.active,
    }));
    const byCode = new Map(rows.map((r) => [r.code, r]));
    for (const [code, name] of EXTRA_CODES) {
      if (byCode.has(code)) continue;
      const parent = costCodeParentCode(code);
      const row: CodeRow = {
        id: `std-${code}`,
        code,
        name,
        parentId: (parent && byCode.get(parent)?.id) || null,
        active: true,
      };
      rows.push(row);
      byCode.set(code, row);
    }
    return rows;
  }

  private async lineViews(row: Row): Promise<EstimateLineView[]> {
    const codes = new Map((await this.codes(row.summary.projectId)).map((c) => [c.id, c]));
    return row.lines.map((l, i) => {
      const c = l.costCodeId ? codes.get(l.costCodeId) : undefined;
      const amount = this.amount(l);
      return {
        id: l.id,
        position: i + 1,
        itemRef: l.itemRef,
        description: l.description,
        unit: l.unit,
        quantity: l.quantity,
        rate: l.rate === null ? null : toPaiseString(l.rate),
        amount: amount === null ? null : toPaiseString(amount),
        costCodeId: l.costCodeId,
        costCode: c?.code ?? null,
        costCodeName: c?.name ?? null,
      };
    });
  }

  private checkCode(codes: CodeRow[], costCodeId: string | null | undefined) {
    if (!costCodeId) return;
    if (!codes.some((c) => c.id === costCodeId)) {
      throw err(400, 'VALIDATION', 'That cost code is not in this project.');
    }
  }

  private lineFromInput(input: EstimateLineInput): LineRow {
    return {
      id: this.id('line'),
      itemRef: input.itemRef ?? null,
      description: input.description,
      unit: input.unit,
      quantity: quantity3(input.quantity),
      rate: input.rate === null ? null : fromPaiseString(input.rate),
      costCodeId: input.costCodeId,
    };
  }

  private changeResult = async (row: Row): Promise<EstimateLineChangeResult> => ({
    lines: await this.lineViews(row),
    estimateUpdatedAt: row.summary.updatedAt,
    total: row.summary.total,
  });

  // ---- estimates -----------------------------------------------------------------------

  list = vi.fn(async (projectId: string): Promise<EstimateSummary[]> =>
    this.rows
      .filter((r) => r.summary.projectId === projectId)
      .map((r) => ({ ...r.summary }))
      .sort((a, b) => b.version - a.version),
  );

  get = vi.fn(async (id: string): Promise<EstimateDetail> => {
    const row = this.find(id);
    const s = row.summary;
    const codes = await this.codes(s.projectId);
    const described = describeCostCodes(codes);
    const state = (costCodeId: string) => {
      const c = described.find((x) => x.id === costCodeId);
      return c === undefined ? undefined : c.usable ? ('usable' as const) : ('not_usable' as const);
    };
    const lines = await this.lineViews(row);
    const submitProblems =
      s.status === 'draft'
        ? estimateSubmitProblems(
            row.lines.map((l, i) => ({
              position: i + 1,
              itemRef: l.itemRef,
              description: l.description,
              costCodeId: l.costCodeId,
              rate: l.rate,
              amount: this.amount(l),
            })),
            state,
          )
        : [];
    const totals = new Map<string, { amount: Paise; lines: number }>();
    for (const l of row.lines) {
      if (!l.costCodeId) continue;
      const cur = totals.get(l.costCodeId) ?? { amount: ZERO, lines: 0 };
      totals.set(l.costCodeId, {
        amount: (cur.amount + (this.amount(l) ?? ZERO)) as Paise,
        lines: cur.lines + 1,
      });
    }
    const byCostCode = described
      .filter((c) => totals.has(c.id))
      .map((c) => ({
        costCodeId: c.id,
        code: c.code,
        name: c.name,
        amount: toPaiseString(totals.get(c.id)!.amount),
        lines: totals.get(c.id)!.lines,
      }));
    const access = fakeAuth.current?.user.access;
    const mayApprove =
      s.status === 'submitted' && access !== undefined && can(access, 'estimates', 'approve');
    const approval =
      s.status === 'draft'
        ? null
        : {
            amount: s.total,
            date: s.estimateDate ?? toIsoDateInIndia(new Date()),
            mode: 'single' as const,
            steps: [{ roleNames: ['Director'] }],
            given: row.given.map((g) => ({ ...g })),
            nextRoleNames: s.status === 'submitted' ? ['Director'] : [],
            mayApprove,
            mayReturn: mayApprove,
            refusal:
              s.status === 'submitted' && !mayApprove
                ? 'Only a Director may approve this estimate.'
                : null,
          };
    return { ...s, lines, byCostCode, submitProblems, approval };
  });

  create = vi.fn(async (input: CreateEstimateRequest): Promise<EstimateSummary> => {
    const refuse = (message: string) => {
      throw err(409, ESTIMATE_ERROR_CODES.createRefused, message);
    };
    if (this.openOf(input.projectId)) {
      refuse('This project already has a draft or submitted version. Finish or delete it first.');
    }
    const project = fakeProjectMaster.projects.find((p) => p.id === input.projectId);
    if (project?.status === 'completed') refuse('The project is completed.');
    const version =
      Math.max(
        0,
        ...this.rows
          .filter((r) => r.summary.projectId === input.projectId)
          .map((r) => r.summary.version),
      ) + 1;
    let lines: LineRow[] = [];
    let sourceLabel = 'Blank';
    if (input.source === 'boq') {
      const boq = fakeBoq.boqs.find(
        (b) => b.summary.projectId === input.projectId && b.summary.status === 'approved',
      );
      if (!boq) return refuse('There is no approved BOQ to start from.');
      sourceLabel = `BOQ R${boq.summary.revision}`;
      lines = boq.items
        .filter((i) => i.kind === 'item')
        .map((i) => ({
          id: this.id('line'),
          itemRef: i.itemRef,
          description: i.description,
          unit: i.unit ?? '',
          quantity: quantity3(i.quantity ?? '0'),
          rate: null,
          costCodeId: i.costCodeId,
        }));
    } else if (input.source === 'estimate') {
      const src = this.find(input.sourceEstimateId ?? '');
      if (src.summary.projectId !== input.projectId)
        return refuse('Choose a version of this project.');
      sourceLabel = `Copy of ${estimateVersionLabel(src.summary.version)}`;
      lines = src.lines.map((l) => ({ ...l, id: this.id('line') }));
    }
    const stamp = nextStamp();
    const row: Row = {
      summary: {
        id: this.id('est'),
        projectId: input.projectId,
        version,
        title: input.title?.trim() || `Estimate ${estimateVersionLabel(version)}`,
        status: 'draft',
        note: null,
        total: '0',
        lineCount: 0,
        sourceLabel,
        estimateDate: null,
        createdByName: fakeAuth.current?.user.displayName ?? 'Test User',
        createdAt: stamp,
        submittedByName: null,
        submittedAt: null,
        approvedAt: null,
        returnReason: null,
        updatedAt: stamp,
      },
      lines,
      given: [],
    };
    this.recount(row);
    this.rows.push(row);
    return { ...row.summary };
  });

  update = vi.fn(async (id: string, input: UpdateEstimateRequest): Promise<EstimateSummary> => {
    const row = this.find(id);
    this.needDraft(row);
    this.fresh(row, input.expectedUpdatedAt);
    if (input.title) row.summary.title = input.title;
    if (input.note !== undefined) row.summary.note = input.note;
    this.touchRow(row);
    return { ...row.summary };
  });

  addLines = vi.fn(async (id: string, input: AddEstimateLinesRequest) => {
    const row = this.find(id);
    this.needDraft(row);
    this.fresh(row, input.expectedUpdatedAt);
    const codes = await this.codes(row.summary.projectId);
    for (const l of input.lines) this.checkCode(codes, l.costCodeId);
    row.lines.push(...input.lines.map((l) => this.lineFromInput(l)));
    this.touchRow(row);
    return this.changeResult(row);
  });

  updateLine = vi.fn(async (id: string, lineId: string, input: UpdateEstimateLineRequest) => {
    const row = this.find(id);
    this.needDraft(row);
    this.fresh(row, input.expectedUpdatedAt);
    const line = row.lines.find((l) => l.id === lineId);
    if (!line) throw err(404, ESTIMATE_ERROR_CODES.lineNotFound, 'That line was not found.');
    this.checkCode(await this.codes(row.summary.projectId), input.costCodeId);
    if (input.costCodeId !== undefined) line.costCodeId = input.costCodeId;
    if (input.itemRef !== undefined) line.itemRef = input.itemRef;
    if (input.description !== undefined) line.description = input.description;
    if (input.unit !== undefined) line.unit = input.unit;
    if (input.quantity !== undefined) line.quantity = quantity3(input.quantity);
    if (input.rate !== undefined)
      line.rate = input.rate === null ? null : fromPaiseString(input.rate);
    this.touchRow(row);
    return this.changeResult(row);
  });

  removeLine = vi.fn(async (id: string, lineId: string, expectedUpdatedAt: string) => {
    const row = this.find(id);
    this.needDraft(row);
    this.fresh(row, expectedUpdatedAt);
    if (!row.lines.some((l) => l.id === lineId)) {
      throw err(404, ESTIMATE_ERROR_CODES.lineNotFound, 'That line was not found.');
    }
    row.lines = row.lines.filter((l) => l.id !== lineId);
    this.touchRow(row);
    return { ...(await this.changeResult(row)), lines: [] };
  });

  submit = vi.fn(async (id: string, expectedUpdatedAt: string): Promise<EstimateSummary> => {
    const row = this.find(id);
    this.needDraft(row);
    this.fresh(row, expectedUpdatedAt);
    const detail = await this.get(id);
    if (detail.submitProblems.length > 0) {
      throw err(
        409,
        ESTIMATE_ERROR_CODES.submitRefused,
        'The estimate cannot be submitted yet.',
        detail.submitProblems,
      );
    }
    const stamp = nextStamp();
    row.summary.status = 'submitted';
    row.summary.estimateDate = toIsoDateInIndia(new Date());
    row.summary.submittedByName = fakeAuth.current?.user.displayName ?? 'Test User';
    row.summary.submittedAt = stamp;
    this.touchRow(row);
    return { ...row.summary };
  });

  private needSubmitted(row: Row) {
    if (row.summary.status !== 'submitted') {
      throw err(409, ESTIMATE_ERROR_CODES.locked, 'This estimate is not waiting for approval.');
    }
  }

  private backToDraft(row: Row) {
    row.summary.status = 'draft';
    row.summary.estimateDate = null;
    row.summary.submittedByName = null;
    row.summary.submittedAt = null;
    row.given = [];
  }

  withdraw = vi.fn(async (id: string, expectedUpdatedAt: string): Promise<EstimateSummary> => {
    const row = this.find(id);
    this.needSubmitted(row);
    this.fresh(row, expectedUpdatedAt);
    this.backToDraft(row);
    this.touchRow(row);
    return { ...row.summary };
  });

  approve = vi.fn(
    async (id: string, expectedUpdatedAt: string, note?: string): Promise<EstimateSummary> => {
      const row = this.find(id);
      this.needSubmitted(row);
      this.fresh(row, expectedUpdatedAt);
      const me = fakeAuth.current?.user;
      if (!me || !can(me.access, 'estimates', 'approve')) {
        throw err(403, 'APPROVAL_REFUSED', 'Only a Director may approve this estimate.');
      }
      for (const other of this.rows) {
        if (
          other.summary.projectId === row.summary.projectId &&
          other.summary.status === 'approved'
        ) {
          other.summary.status = 'superseded';
          other.summary.updatedAt = nextStamp();
        }
      }
      const stamp = nextStamp();
      row.given.push({
        step: 1,
        userName: me.displayName,
        roleName: 'Director',
        note: note?.trim() || null,
        at: stamp,
      });
      row.summary.status = 'approved';
      row.summary.approvedAt = stamp;
      row.summary.returnReason = null;
      this.touchRow(row);
      return { ...row.summary };
    },
  );

  returnToDraft = vi.fn(
    async (id: string, expectedUpdatedAt: string, reason: string): Promise<EstimateSummary> => {
      const row = this.find(id);
      this.needSubmitted(row);
      this.fresh(row, expectedUpdatedAt);
      const me = fakeAuth.current?.user;
      if (!me || !can(me.access, 'estimates', 'approve')) {
        throw err(403, 'APPROVAL_REFUSED', 'Only a Director may return this estimate.');
      }
      if (!reason.trim()) throw err(400, 'VALIDATION', 'Say why it goes back.');
      this.backToDraft(row);
      row.summary.returnReason = reason.trim();
      this.touchRow(row);
      return { ...row.summary };
    },
  );

  remove = vi.fn(async (id: string) => {
    const row = this.find(id);
    this.needDraft(row);
    this.rows = this.rows.filter((r) => r !== row);
  });

  exportCsv = vi.fn(async (_id: string) => {});

  // ---- budget --------------------------------------------------------------------------

  view = vi.fn(async (projectId: string, compareTo?: string): Promise<BudgetView> => {
    const base = this.baselineOf(projectId);
    const history = this.rows
      .filter(
        (r) =>
          r.summary.projectId === projectId &&
          (r.summary.status === 'approved' || r.summary.status === 'superseded'),
      )
      .sort((a, b) => b.summary.version - a.summary.version)
      .map((r) => ({ ...r.summary }));
    const pendingRow = this.openOf(projectId);
    const pending = pendingRow ? { ...pendingRow.summary } : null;
    if (!base) {
      return {
        projectId,
        baseline: null,
        compareTo: null,
        total: '0',
        compareTotal: null,
        rows: [],
        history,
        pending,
      };
    }
    const other = compareTo ? this.rows.find((r) => r.summary.id === compareTo) : undefined;
    const toAmounts = (r: Row) =>
      amountsByCostCode(r.lines.map((l) => ({ costCodeId: l.costCodeId, amount: this.amount(l) })));
    const tree = budgetTree(
      await this.codes(projectId),
      toAmounts(base),
      other ? toAmounts(other) : undefined,
    );
    const str = (v: Paise | null) => (v === null ? null : toPaiseString(v));
    const rows: BudgetRow[] = tree.map((n) => ({
      costCodeId: n.costCodeId,
      code: n.code,
      name: n.name,
      level: n.level,
      heading: n.heading,
      own: toPaiseString(n.own),
      amount: toPaiseString(n.amount),
      compareAmount: str(n.compareAmount),
      change: str(n.change),
    }));
    return {
      projectId,
      baseline: { ...base.summary },
      compareTo: other ? { ...other.summary } : null,
      total: base.summary.total,
      compareTotal: other ? other.summary.total : null,
      rows,
      history,
      pending,
    };
  });

  summary = vi.fn(async (): Promise<BudgetSummaryRow[]> =>
    fakeProjectMaster.projects.map((p) => {
      const base = this.baselineOf(p.id);
      const open = this.openOf(p.id);
      return {
        projectId: p.id,
        code: p.code,
        name: p.name,
        type: p.type,
        status: p.status,
        baselineVersion: base?.summary.version ?? null,
        baselineTotal: base?.summary.total ?? null,
        approvedAt: base?.summary.approvedAt ?? null,
        pendingVersion: open?.summary.version ?? null,
        pendingStatus: open ? (open.summary.status as 'draft' | 'submitted') : null,
        pendingTotal: open?.summary.total ?? null,
      };
    }),
  );
}

export let fakeEstimates = new FakeEstimates();

export function resetFakeEstimates(): void {
  fakeEstimates = new FakeEstimates();
  setEstimatesClient(fakeEstimates);
  setBudgetsClient(fakeEstimates.budgets);
}
