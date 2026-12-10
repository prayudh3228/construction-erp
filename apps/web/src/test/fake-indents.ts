import {
  INDENT_ERROR_CODES,
  type AddIndentLinesRequest,
  DEFAULT_PURCHASE_SETTINGS,
  type CreateIndentRequest,
  type IndentBudgetView,
  type IndentDetail,
  type IndentLineChangeResult,
  type IndentLineInput,
  type IndentLineView,
  type IndentStatus,
  type IndentSummary,
  type OverBudgetRule,
  type Paise,
  type PurchaseSettings,
  type PurchaseSettingsView,
  type UpdateIndentLineRequest,
  type UpdateIndentRequest,
  ZERO,
  can,
  describeCostCodes,
  fromPaiseString,
  indentAmountsByCode,
  indentBudgetCheck,
  indentLineAmount,
  indentSubmitProblems,
  indentTotal,
  purchaseSettingsSchema,
  rupees,
  toIsoDateInIndia,
  toPaiseString,
} from '@erp/shared';
import { DEMO_ACCOUNTS, DEMO_INDENTS, DEMO_MATERIALS } from '@erp/shared/demo';
import { vi } from 'vitest';
import { ApiRequestError } from '@/api/client';
import { setProjectsSource } from '@/data/projects';
import { type IndentListFilter, type IndentsClient, setIndentsClient } from '@/data/indents';
import { fakeAuth } from './fake-auth';
import { P_ACTIVE, fakeProjectMaster } from './fake-project-master';

const err = (status: number, code: string, message: string, details: string[] = []) =>
  new ApiRequestError(status, code, message, details);

let tick = 0;
const nextStamp = () =>
  new Date(Date.parse('2026-12-08T10:00:00.000Z') + ++tick * 1000).toISOString();

/** Codes the demo indents use that the fake project master does not list. */
const EXTRA_CODES: [string, string][] = [
  ['02.01', 'Excavation'],
  ['03.03', 'Column concrete'],
  ['03.04', 'Formwork'],
  ['04.01', 'Block masonry'],
  ['05.01', 'Waterproofing'],
];

/** The fake approved estimate of the active project, in rupees per cost code. */
export const BUDGET_RUPEES: Record<string, string> = {
  '01.01': '50000',
  '02.01': '200000',
  '03.02': '1000000',
  '03.03': '600000',
  '03.04': '100000',
  '04.01': '800000',
};
export const BASELINE_PROJECT = P_ACTIVE;

interface LineRow {
  id: string;
  description: string;
  unit: string;
  quantity: string;
  rate: Paise | null;
  costCodeId: string | null;
  remarks: string | null;
}

interface Given {
  step: number;
  userName: string;
  roleName: string;
  note: string | null;
  at: string;
}

type Snapshot = ReturnType<typeof indentBudgetCheck>;

interface Row {
  summary: IndentSummary;
  lines: LineRow[];
  given: Given[];
  overBudgetReason: string | null;
  snapshot: Snapshot | null;
  /** Over budget at submission under the top-approver rule. */
  top: boolean;
}

const quantity3 = (q: string): string => {
  const [whole = '0', dec = ''] = q.trim().split('.');
  return `${whole}.${dec.padEnd(3, '0')}`;
};

const account = (username: string) => {
  const a = DEMO_ACCOUNTS.find((x) => x.username === username);
  return { id: `user-${username}`, name: a?.displayName ?? username };
};

const financialYear = (iso: string): string => {
  const year = Number(iso.slice(0, 4));
  const start = Number(iso.slice(5, 7)) >= 4 ? year : year - 1;
  return `${start}-${String((start + 1) % 100).padStart(2, '0')}`;
};

/** In-memory indents that follow the API's rules closely enough for the screens. */
export class FakeIndents implements IndentsClient {
  rows: Row[] = [];
  settings: PurchaseSettings = { ...DEFAULT_PURCHASE_SETTINGS };
  /** Phase 12: how much of an indent line live purchase orders have ordered (set by the PO fake). */
  orderedOf: (lineId: string) => string = () => '0.000';
  settingsChanged: { at: string; by: string } | null = null;
  exported = vi.fn(async (_filter?: IndentListFilter) => {});
  private seq = 0;
  private numbers = new Map<string, number>();

  constructor() {
    this.seed();
  }

  private id(prefix: string) {
    return `${prefix}-${++this.seq}`;
  }

  private seed() {
    const project = fakeProjectMaster.projects.find((p) => p.id === P_ACTIVE)!;
    const order = DEMO_INDENTS.map((d, i) => ({ d, i }))
      .filter(({ d }) => d.submittedOn !== undefined)
      .sort((a, b) => a.d.submittedOn!.localeCompare(b.d.submittedOn!) || a.i - b.i);
    DEMO_INDENTS.forEach((d, index) => {
      const maker = account(d.raisedBy);
      const lines: LineRow[] = d.lines.map((l) => ({
        id: this.id('iline'),
        description: l.description,
        unit: l.unit,
        quantity: quantity3(l.quantity),
        rate: l.rate === '' ? null : rupees(l.rate),
        costCodeId: `std-${l.costCode}`,
        remarks: l.remarks ?? null,
      }));
      const submitted = d.submittedOn !== undefined;
      const seqNo = submitted ? order.findIndex((o) => o.i === index) + 1 : 0;
      const number = submitted
        ? `IND/${project.code}/${financialYear(d.submittedOn!)}/${String(seqNo).padStart(4, '0')}`
        : null;
      const decider = d.decidedBy ? account(d.decidedBy) : null;
      const status: IndentStatus =
        d.state === 'returned' || d.state === 'draft' ? 'draft' : (d.state as IndentStatus);
      const decidedAt = d.decidedOn ? `${d.decidedOn}T11:00:00.000Z` : null;
      const stamp =
        decidedAt ?? (submitted ? `${d.submittedOn}T09:00:00.000Z` : '2026-12-06T09:00:00.000Z');
      const row: Row = {
        summary: {
          id: this.id('ind'),
          projectId: project.id,
          projectCode: project.code,
          projectName: project.name,
          number,
          status,
          priority: d.priority,
          requiredBy: d.requiredBy,
          purpose: d.purpose,
          blockId: d.block ? `blk-${d.block}` : null,
          blockName: d.block,
          total: '0',
          lineCount: 0,
          overBudget: null,
          indentDate: submitted ? d.submittedOn! : null,
          createdById: maker.id,
          createdByName: maker.name,
          createdAt: '2026-12-01T09:00:00.000Z',
          submittedByName: d.state === 'draft' || d.state === 'returned' ? null : maker.name,
          submittedAt:
            d.state === 'draft' || d.state === 'returned' ? null : `${d.submittedOn}T09:00:00.000Z`,
          approvedAt: d.state === 'approved' ? decidedAt : null,
          closedByName: d.state === 'rejected' ? (decider?.name ?? null) : null,
          closedAt: d.state === 'rejected' ? decidedAt : null,
          reason: d.reason ?? null,
          nextRoleNames: status === 'submitted' ? ['Planning', 'Director'] : [],
          updatedAt: stamp,
        },
        lines,
        given:
          d.state === 'approved' && decider
            ? [
                {
                  step: 1,
                  userName: decider.name,
                  roleName: 'Planning',
                  note: null,
                  at: decidedAt!,
                },
              ]
            : [],
        overBudgetReason: d.overBudgetReason ?? null,
        snapshot: null,
        top: false,
      };
      this.recount(row);
      this.rows.push(row);
    });
    this.numbers.set(`${project.code}/2026-27`, DEMO_INDENTS.filter((d) => d.submittedOn).length);
    // The checks as they stood, now that every row exists.
    for (const row of this.rows) {
      if (row.summary.number === null) continue;
      row.snapshot = this.check(row);
      row.top = row.snapshot.overBudget && this.settings.indentOverBudget === 'top_approver';
      if (row.summary.status !== 'draft') row.summary.overBudget = row.snapshot.overBudget;
      if (row.summary.status === 'submitted' && row.snapshot.overBudget) {
        row.summary.nextRoleNames = ['Director'];
      }
    }
  }

  // ---- helpers -------------------------------------------------------------------------

  private amount = (l: LineRow): Paise | null =>
    l.rate === null ? null : indentLineAmount(l.quantity, l.rate);

  private recount(row: Row) {
    row.summary.total = toPaiseString(
      indentTotal(row.lines.map((l) => ({ amount: this.amount(l) }))),
    );
    row.summary.lineCount = row.lines.length;
  }
  private touchRow(row: Row) {
    row.summary.updatedAt = nextStamp();
    this.recount(row);
  }

  /** Tests make an indent look changed by someone else. */
  touch(id: string) {
    this.touchRow(this.find(id));
  }

  private find(id: string): Row {
    const row = this.rows.find((r) => r.summary.id === id);
    if (!row) throw err(404, INDENT_ERROR_CODES.notFound, 'That indent was not found.');
    return row;
  }
  private needStatus(row: Row, status: IndentStatus, message: string) {
    if (row.summary.status !== status) throw err(409, INDENT_ERROR_CODES.locked, message);
  }
  private needDraft(row: Row) {
    this.needStatus(row, 'draft', 'Only a draft can be changed. Withdraw it first.');
  }
  private fresh(row: Row, expected: string) {
    if (row.summary.updatedAt !== expected) {
      throw err(
        409,
        INDENT_ERROR_CODES.stale,
        'This indent was changed by someone else after you opened it.',
      );
    }
  }
  private me() {
    return fakeAuth.current?.user;
  }
  private mine(row: Row) {
    return row.summary.createdById === this.me()?.id;
  }
  /** Own indents need only `create`; other people's need `edit`. */
  private mayChange(row: Row) {
    const access = this.me()?.access;
    if (!access) return false;
    return this.mine(row) ? can(access, 'indents', 'create') : can(access, 'indents', 'edit');
  }

  /** The cost codes of a project (the master's plus the codes the demo indents use). */
  async codes(projectId: string) {
    const master = await fakeProjectMaster.listCostCodes(projectId);
    const rows = master.map((c) => ({
      id: c.id,
      code: c.code,
      name: c.name,
      parentId: c.parentId,
      active: c.active,
    }));
    for (const [code, name] of EXTRA_CODES) {
      if (rows.some((r) => r.code === code)) continue;
      rows.push({ id: `std-${code}`, code, name, parentId: null, active: true });
    }
    return describeCostCodes(rows);
  }

  private checkCode(codes: { id: string }[], costCodeId: string | null | undefined) {
    if (costCodeId && !codes.some((c) => c.id === costCodeId)) {
      throw err(400, 'VALIDATION', 'That cost code is not in this project.');
    }
  }

  private lineFromInput(input: IndentLineInput): LineRow {
    return {
      id: this.id('iline'),
      description: input.description,
      unit: input.unit,
      quantity: quantity3(input.quantity),
      rate: input.rate === null ? null : fromPaiseString(input.rate),
      costCodeId: input.costCodeId,
      remarks: input.remarks ?? null,
    };
  }

  private async lineViews(row: Row): Promise<IndentLineView[]> {
    const codes = new Map((await this.codes(row.summary.projectId)).map((c) => [c.id, c]));
    return row.lines.map((l, i) => {
      const c = l.costCodeId ? codes.get(l.costCodeId) : undefined;
      const amount = this.amount(l);
      return {
        id: l.id,
        position: i + 1,
        description: l.description,
        unit: l.unit,
        quantity: l.quantity,
        rate: l.rate === null ? null : toPaiseString(l.rate),
        amount: amount === null ? null : toPaiseString(amount),
        costCodeId: l.costCodeId,
        costCode: c?.code ?? null,
        costCodeName: c?.name ?? null,
        remarks: l.remarks,
        ordered: this.orderedOf(l.id),
      };
    });
  }

  private changeResult = async (row: Row): Promise<IndentLineChangeResult> => ({
    lines: await this.lineViews(row),
    indentUpdatedAt: row.summary.updatedAt,
    total: row.summary.total,
  });

  // ---- budget --------------------------------------------------------------------------

  private budgetOf(row: Row): Map<string, Paise> {
    const out = new Map<string, Paise>();
    if (row.summary.projectId !== BASELINE_PROJECT) return out;
    for (const [code, r] of Object.entries(BUDGET_RUPEES)) out.set(`std-${code}`, rupees(r));
    return out;
  }
  private check(row: Row): Snapshot {
    const committed = new Map<string, Paise>();
    for (const other of this.rows) {
      if (other === row || other.summary.projectId !== row.summary.projectId) continue;
      if (other.summary.status !== 'submitted' && other.summary.status !== 'approved') continue;
      for (const [k, v] of indentAmountsByCode(
        other.lines.map((l) => ({ costCodeId: l.costCodeId, amount: this.amount(l) })),
      )) {
        committed.set(k, ((committed.get(k) ?? ZERO) + v) as Paise);
      }
    }
    return indentBudgetCheck(
      indentAmountsByCode(
        row.lines.map((l) => ({ costCodeId: l.costCodeId, amount: this.amount(l) })),
      ),
      this.budgetOf(row),
      committed,
      row.summary.projectId === BASELINE_PROJECT,
    );
  }

  private async budgetView(row: Row, check: Snapshot): Promise<IndentBudgetView> {
    const access = this.me()?.access;
    const visible = access !== undefined && can(access, 'estimates', 'view');
    const codes = new Map((await this.codes(row.summary.projectId)).map((c) => [c.id, c]));
    const str = (v: Paise) => (visible ? toPaiseString(v) : null);
    return {
      hasBaseline: check.hasBaseline,
      overBudget: check.overBudget,
      amountsVisible: visible,
      rows: check.rows.map((r) => ({
        costCodeId: r.costCodeId,
        code: codes.get(r.costCodeId)?.code ?? null,
        name: codes.get(r.costCodeId)?.name ?? null,
        budget: str(r.budget),
        committed: str(r.committed),
        thisIndent: toPaiseString(r.thisIndent),
        remaining: str(r.remaining),
        status: r.status,
      })),
    };
  }

  // ---- indents -------------------------------------------------------------------------

  list = vi.fn(async (filter: IndentListFilter = {}): Promise<IndentSummary[]> => {
    const wanted = filter.projectId;
    return this.rows
      .map((r, i) => ({ r, i }))
      .filter(
        ({ r }) =>
          (!wanted || r.summary.projectId === wanted || r.summary.projectCode === wanted) &&
          (!filter.status || r.summary.status === filter.status),
      )
      .sort((a, b) => b.r.summary.createdAt.localeCompare(a.r.summary.createdAt) || b.i - a.i)
      .map(({ r }) => ({ ...r.summary, nextRoleNames: [...r.summary.nextRoleNames] }));
  });

  get = vi.fn(async (id: string): Promise<IndentDetail> => {
    const row = this.find(id);
    const s = row.summary;
    const access = this.me()?.access;
    const live = s.status === 'draft' || s.status === 'submitted' || !row.snapshot;
    const check = live ? this.check(row) : row.snapshot!;
    const budget = await this.budgetView(row, check);
    const codes = await this.codes(s.projectId);
    const state = (costCodeId: string) => {
      const c = codes.find((x) => x.id === costCodeId);
      return c === undefined ? undefined : c.usable ? ('usable' as const) : ('not_usable' as const);
    };
    const submitProblems =
      s.status === 'draft'
        ? indentSubmitProblems(
            {
              lines: row.lines.map((l, i) => ({
                position: i + 1,
                description: l.description,
                costCodeId: l.costCodeId,
                quantity: l.quantity,
                rate: l.rate,
              })),
              requiredBy: s.requiredBy as never,
              today: toIsoDateInIndia(new Date()),
            },
            state,
          )
        : [];
    const top = row.top;
    const mayApprove =
      s.status === 'submitted' &&
      access !== undefined &&
      can(access, 'indents', 'approve') &&
      (!top || access.allProjects);
    const approval =
      s.status === 'draft' || s.status === 'cancelled' || s.indentDate === null
        ? null
        : {
            amount: s.total,
            routeAmount: top ? '100000000000' : s.total,
            topApproverForBudget: top,
            date: s.indentDate,
            mode: 'single' as const,
            steps: [{ roleNames: top ? ['Director'] : ['Planning', 'Director'] }],
            given: row.given.map((g) => ({ ...g })),
            nextRoleNames:
              s.status === 'submitted' ? (top ? ['Director'] : ['Planning', 'Director']) : [],
            mayApprove,
            mayDecide: mayApprove,
            refusal:
              s.status === 'submitted' && !mayApprove
                ? top
                  ? 'This indent is over budget, so only the top approver (Director) may approve it.'
                  : 'You do not have the right to approve indents.'
                : null,
          };
    const change = this.mayChange(row);
    const numbered = s.number !== null;
    return {
      ...s,
      nextRoleNames: [...s.nextRoleNames],
      lines: await this.lineViews(row),
      budget,
      budgetAtSubmit: row.snapshot ? await this.budgetView(row, row.snapshot) : null,
      overBudgetReason: row.overBudgetReason,
      overBudgetRule: this.settings.indentOverBudget,
      submitProblems,
      approval,
      can: {
        edit: s.status === 'draft' && change,
        submit: s.status === 'draft' && change,
        withdraw: s.status === 'submitted' && change,
        delete:
          s.status === 'draft' &&
          !numbered &&
          (this.mine(row)
            ? !!access && can(access, 'indents', 'create')
            : !!access && can(access, 'indents', 'delete')),
        cancel: ((s.status === 'draft' && numbered) || s.status === 'approved') && change,
        export: !!access && can(access, 'indents', 'export'),
      },
    };
  });

  create = vi.fn(async (input: CreateIndentRequest): Promise<IndentSummary> => {
    const project = fakeProjectMaster.projects.find((p) => p.id === input.projectId);
    if (!project) throw err(404, 'PROJECT_NOT_FOUND', 'That project was not found.');
    if (project.status === 'completed') {
      throw err(409, INDENT_ERROR_CODES.createRefused, 'The project is completed.');
    }
    const me = this.me();
    const blocks = input.blockId ? await fakeProjectMaster.listBlocks(project.id) : [];
    const block = blocks.find((b) => b.id === input.blockId);
    if (input.blockId && !block) throw err(400, 'VALIDATION', 'That block is not in this project.');
    const stamp = nextStamp();
    const row: Row = {
      summary: {
        id: this.id('ind'),
        projectId: project.id,
        projectCode: project.code,
        projectName: project.name,
        number: null,
        status: 'draft',
        priority: input.priority,
        requiredBy: input.requiredBy,
        purpose: input.purpose ?? null,
        blockId: block?.id ?? null,
        blockName: block?.name ?? null,
        total: '0',
        lineCount: 0,
        overBudget: null,
        indentDate: null,
        createdById: me?.id ?? null,
        createdByName: me?.displayName ?? 'Test User',
        createdAt: stamp,
        submittedByName: null,
        submittedAt: null,
        approvedAt: null,
        closedByName: null,
        closedAt: null,
        reason: null,
        nextRoleNames: [],
        updatedAt: stamp,
      },
      lines: (input.lines ?? []).map((l) => this.lineFromInput(l)),
      given: [],
      overBudgetReason: null,
      snapshot: null,
      top: false,
    };
    this.recount(row);
    this.rows.push(row);
    return { ...row.summary };
  });

  update = vi.fn(async (id: string, input: UpdateIndentRequest): Promise<IndentSummary> => {
    const row = this.find(id);
    this.needDraft(row);
    this.fresh(row, input.expectedUpdatedAt);
    if (input.blockId !== undefined) {
      const block =
        input.blockId === null
          ? undefined
          : (await fakeProjectMaster.listBlocks(row.summary.projectId)).find(
              (b) => b.id === input.blockId,
            );
      if (input.blockId !== null && !block) {
        throw err(400, 'VALIDATION', 'That block is not in this project.');
      }
      row.summary.blockId = block?.id ?? null;
      row.summary.blockName = block?.name ?? null;
    }
    if (input.requiredBy !== undefined) row.summary.requiredBy = input.requiredBy;
    if (input.priority !== undefined) row.summary.priority = input.priority;
    if (input.purpose !== undefined) row.summary.purpose = input.purpose;
    this.touchRow(row);
    return { ...row.summary };
  });

  addLines = vi.fn(async (id: string, input: AddIndentLinesRequest) => {
    const row = this.find(id);
    this.needDraft(row);
    this.fresh(row, input.expectedUpdatedAt);
    const codes = await this.codes(row.summary.projectId);
    for (const l of input.lines) this.checkCode(codes, l.costCodeId);
    row.lines.push(...input.lines.map((l) => this.lineFromInput(l)));
    this.touchRow(row);
    return this.changeResult(row);
  });

  updateLine = vi.fn(async (id: string, lineId: string, input: UpdateIndentLineRequest) => {
    const row = this.find(id);
    this.needDraft(row);
    this.fresh(row, input.expectedUpdatedAt);
    const line = row.lines.find((l) => l.id === lineId);
    if (!line) throw err(404, INDENT_ERROR_CODES.lineNotFound, 'That line was not found.');
    this.checkCode(await this.codes(row.summary.projectId), input.costCodeId);
    if (input.costCodeId !== undefined) line.costCodeId = input.costCodeId;
    if (input.description !== undefined) line.description = input.description;
    if (input.unit !== undefined) line.unit = input.unit;
    if (input.quantity !== undefined) line.quantity = quantity3(input.quantity);
    if (input.rate !== undefined)
      line.rate = input.rate === null ? null : fromPaiseString(input.rate);
    if (input.remarks !== undefined) line.remarks = input.remarks;
    this.touchRow(row);
    return this.changeResult(row);
  });

  removeLine = vi.fn(async (id: string, lineId: string, expectedUpdatedAt: string) => {
    const row = this.find(id);
    this.needDraft(row);
    this.fresh(row, expectedUpdatedAt);
    if (!row.lines.some((l) => l.id === lineId)) {
      throw err(404, INDENT_ERROR_CODES.lineNotFound, 'That line was not found.');
    }
    row.lines = row.lines.filter((l) => l.id !== lineId);
    this.touchRow(row);
    return this.changeResult(row);
  });

  submit = vi.fn(
    async (
      id: string,
      expectedUpdatedAt: string,
      overBudgetReason?: string,
    ): Promise<IndentSummary> => {
      const row = this.find(id);
      this.needDraft(row);
      this.fresh(row, expectedUpdatedAt);
      const detail = await this.get(id);
      if (detail.submitProblems.length > 0) {
        throw err(
          409,
          INDENT_ERROR_CODES.submitRefused,
          'The indent cannot be submitted yet.',
          detail.submitProblems,
        );
      }
      const check = this.check(row);
      const rule: OverBudgetRule = this.settings.indentOverBudget;
      if (check.overBudget && rule === 'block') {
        throw err(
          409,
          INDENT_ERROR_CODES.submitRefused,
          'This indent is over budget and cannot be submitted until the budget allows it.',
        );
      }
      if (check.overBudget && !overBudgetReason?.trim()) {
        throw err(400, 'VALIDATION', 'Give the reason this indent is over budget.');
      }
      const stamp = nextStamp();
      const today = toIsoDateInIndia(new Date());
      if (row.summary.number === null) {
        const key = `${row.summary.projectCode}/${financialYear(today)}`;
        const n = (this.numbers.get(key) ?? 0) + 1;
        this.numbers.set(key, n);
        row.summary.number = `IND/${row.summary.projectCode}/${financialYear(today)}/${String(n).padStart(4, '0')}`;
      }
      row.summary.status = 'submitted';
      row.summary.indentDate = today;
      row.summary.submittedByName = this.me()?.displayName ?? 'Test User';
      row.summary.submittedAt = stamp;
      row.summary.overBudget = check.overBudget;
      row.summary.reason = null;
      row.summary.nextRoleNames =
        check.overBudget && rule === 'top_approver' ? ['Director'] : ['Planning', 'Director'];
      row.overBudgetReason = check.overBudget ? overBudgetReason!.trim() : null;
      row.snapshot = check;
      row.top = check.overBudget && rule === 'top_approver';
      this.touchRow(row);
      return { ...row.summary };
    },
  );

  private backToDraft(row: Row) {
    row.summary.status = 'draft';
    row.summary.submittedByName = null;
    row.summary.submittedAt = null;
    row.summary.overBudget = null;
    row.summary.nextRoleNames = [];
    row.given = [];
  }

  withdraw = vi.fn(async (id: string, expectedUpdatedAt: string): Promise<IndentSummary> => {
    const row = this.find(id);
    this.needStatus(row, 'submitted', 'This indent is not waiting for approval.');
    this.fresh(row, expectedUpdatedAt);
    this.backToDraft(row);
    this.touchRow(row);
    return { ...row.summary };
  });

  private needApprover(row: Row, verb: string) {
    const access = this.me()?.access;
    if (!access || !can(access, 'indents', 'approve') || (row.top && !access.allProjects)) {
      throw err(403, INDENT_ERROR_CODES.approveRefused, `You may not ${verb} this indent.`);
    }
  }

  approve = vi.fn(
    async (id: string, expectedUpdatedAt: string, note?: string): Promise<IndentSummary> => {
      const row = this.find(id);
      this.needStatus(row, 'submitted', 'This indent is not waiting for approval.');
      this.fresh(row, expectedUpdatedAt);
      this.needApprover(row, 'approve');
      const stamp = nextStamp();
      row.given.push({
        step: 1,
        userName: this.me()?.displayName ?? 'Test User',
        roleName: row.top ? 'Director' : 'Planning',
        note: note?.trim() || null,
        at: stamp,
      });
      row.summary.status = 'approved';
      row.summary.approvedAt = stamp;
      row.summary.nextRoleNames = [];
      this.touchRow(row);
      return { ...row.summary };
    },
  );

  private needReason(reason: string) {
    if (!reason.trim()) throw err(400, 'VALIDATION', 'Give the reason.');
    return reason.trim();
  }

  returnToDraft = vi.fn(
    async (id: string, expectedUpdatedAt: string, reason: string): Promise<IndentSummary> => {
      const row = this.find(id);
      this.needStatus(row, 'submitted', 'This indent is not waiting for approval.');
      this.fresh(row, expectedUpdatedAt);
      this.needApprover(row, 'return');
      const text = this.needReason(reason);
      this.backToDraft(row);
      row.summary.reason = text;
      this.touchRow(row);
      return { ...row.summary };
    },
  );

  reject = vi.fn(
    async (id: string, expectedUpdatedAt: string, reason: string): Promise<IndentSummary> => {
      const row = this.find(id);
      this.needStatus(row, 'submitted', 'This indent is not waiting for approval.');
      this.fresh(row, expectedUpdatedAt);
      this.needApprover(row, 'reject');
      const text = this.needReason(reason);
      row.summary.status = 'rejected';
      row.summary.reason = text;
      row.summary.closedByName = this.me()?.displayName ?? 'Test User';
      row.summary.closedAt = nextStamp();
      row.summary.nextRoleNames = [];
      this.touchRow(row);
      return { ...row.summary };
    },
  );

  cancel = vi.fn(
    async (id: string, expectedUpdatedAt: string, reason: string): Promise<IndentSummary> => {
      const row = this.find(id);
      const s = row.summary;
      if (!((s.status === 'draft' && s.number !== null) || s.status === 'approved')) {
        throw err(409, INDENT_ERROR_CODES.locked, 'This indent cannot be cancelled.');
      }
      this.fresh(row, expectedUpdatedAt);
      const text = this.needReason(reason);
      s.status = 'cancelled';
      s.reason = text;
      s.closedByName = this.me()?.displayName ?? 'Test User';
      s.closedAt = nextStamp();
      this.touchRow(row);
      return { ...s };
    },
  );

  remove = vi.fn(async (id: string) => {
    const row = this.find(id);
    this.needDraft(row);
    if (row.summary.number !== null) {
      throw err(409, INDENT_ERROR_CODES.locked, 'A numbered indent cannot be deleted; cancel it.');
    }
    this.rows = this.rows.filter((r) => r !== row);
  });

  exportCsv = vi.fn(async (filter?: IndentListFilter) => {
    await this.exported(filter);
  });

  // ---- settings ------------------------------------------------------------------------

  private settingsView(): PurchaseSettingsView {
    return {
      ...this.settings,
      updatedAt: this.settingsChanged?.at ?? null,
      updatedByName: this.settingsChanged?.by ?? null,
    };
  }
  getSettings = vi.fn(async () => this.settingsView());
  saveSettings = vi.fn(async (input: Partial<PurchaseSettings>) => {
    const access = this.me()?.access;
    if (!access || !can(access, 'settings', 'edit')) {
      throw err(403, 'FORBIDDEN', 'You do not have permission to do that.');
    }
    const parsed = purchaseSettingsSchema.safeParse({ ...this.settings, ...input });
    if (!parsed.success) throw err(400, 'VALIDATION', 'Check the settings.');
    this.settings = parsed.data;
    this.settingsChanged = { at: nextStamp(), by: this.me()?.displayName ?? 'Test User' };
    return this.settingsView();
  });

  listMaterials = vi.fn(async () => {
    const access = this.me()?.access;
    if (!access || !can(access, 'indents', 'view')) {
      throw err(403, 'FORBIDDEN', 'You do not have permission to do that.');
    }
    return DEMO_MATERIALS.map((m, i) => ({ id: `material-${i + 1}`, ...m }));
  });
}

export let fakeIndents = new FakeIndents();

export function resetFakeIndents(): void {
  fakeIndents = new FakeIndents();
  setIndentsClient(fakeIndents);
}

/**
 * Tests: the project switcher and pickers list the fake project master's projects, so their ids
 * match the blocks and cost codes the dialogs fetch (the plain demo list uses codes as ids).
 */
export function showMasterProjects(): void {
  setProjectsSource({
    list: async () =>
      fakeProjectMaster.projects.map((p) => ({
        id: p.id,
        code: p.code,
        name: p.name,
        type: p.type,
        status: p.status,
        city: p.city,
      })),
  });
}
