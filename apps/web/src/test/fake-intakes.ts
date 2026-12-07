import {
  type ConvertIntakeRequest,
  type CreateIntakeRequest,
  type IntakeDecisionRequest,
  type IntakeDetail,
  type IntakeStatus,
  type UpdateIntakeRequest,
  INTAKE_DECISION_TO,
  INTAKE_ERROR_CODES,
  intakeDecisionProblem,
  intakeEditable,
  partyUsable,
  rupees,
} from '@erp/shared';
import { DEMO_INTAKES } from '@erp/shared/demo';
import { vi } from 'vitest';
import { ApiRequestError } from '@/api/client';
import { type IntakesClient, setIntakesClient } from '@/data/documents';
import { fakeParties, partyIdOf } from './fake-parties';

const err = (status: number, code: string, message: string) =>
  new ApiRequestError(status, code, message);

const at = '2026-11-01T09:00:00.000Z';
let tick = 0;
const nextStamp = () =>
  new Date(Date.parse('2026-11-02T10:00:00.000Z') + ++tick * 1000).toISOString();

/** Intake ids follow DEMO_INTAKES order, from 1. */
export const intakeIdOf = (title: string): string =>
  `00000007-0000-4000-8000-${String(1 + DEMO_INTAKES.findIndex((i) => i.title === title)).padStart(12, '0')}`;
export const UNKNOWN_INTAKE = '00000007-9999-4999-8999-999999999999';

export const INTAKE_OPEN = intakeIdOf('Demo Logistics Warehouse');
export const INTAKE_APPROVED = intakeIdOf('Example Public School, New Wing');
export const INTAKE_DECLINED = intakeIdOf('Sample Mall Renovation');
export const INTAKE_DEV = intakeIdOf('Hill Road Plotted Development');

const partyName = (id: string | null | undefined): string | null =>
  (id && fakeParties.parties.find((p) => p.id === id)?.tallyName) || null;

function seed(): IntakeDetail[] {
  return DEMO_INTAKES.map((d, i) => {
    const clientPartyId = d.clientParty ? partyIdOf(d.clientParty) : null;
    const decided = d.status !== 'open';
    return {
      id: `00000007-0000-4000-8000-${String(i + 1).padStart(12, '0')}`,
      number: `INT/2026-27/${String(i + 1).padStart(4, '0')}`,
      title: d.title,
      type: d.type,
      source: d.source,
      status: d.status,
      receivedOn: d.receivedOn,
      dueOn: d.dueOn,
      city: d.city,
      stateCode: d.stateCode,
      siteAddress: null,
      clientName: d.clientName,
      clientPartyId,
      clientPartyName: partyName(clientPartyId),
      contactPerson: null,
      contactPhone: null,
      estimatedValue:
        d.estimatedValueRupees === null ? null : rupees(String(d.estimatedValueRupees)).toString(),
      estimatedStart: null,
      estimatedCompletion: null,
      scope: d.scope,
      decisionNote: d.decisionNote,
      decidedAt: decided ? at : null,
      decidedByName: decided ? 'Demo Director' : null,
      projectId: null,
      projectCode: null,
      documentCount: 0,
      createdByName: 'Demo Planner',
      createdAt: at,
      updatedAt: at,
    };
  });
}

/** In-memory intakes with the real rules (decisions, stale checks, convert, delete). */
export class FakeIntakes implements IntakesClient {
  intakes: IntakeDetail[] = seed();

  private find(id: string): IntakeDetail {
    const row = this.intakes.find((i) => i.id === id);
    if (!row) throw err(404, INTAKE_ERROR_CODES.notFound, 'That intake was not found.');
    return row;
  }
  private fresh(row: IntakeDetail, expectedUpdatedAt: string): void {
    if (row.updatedAt !== expectedUpdatedAt)
      throw err(
        409,
        INTAKE_ERROR_CODES.stale,
        'This intake was changed by someone else after you opened it.',
      );
  }
  private save(row: IntakeDetail, patch: Partial<IntakeDetail>): IntakeDetail {
    const next = { ...row, ...patch, updatedAt: nextStamp() };
    this.intakes = this.intakes.map((i) => (i.id === row.id ? next : i));
    return next;
  }
  private checkClient(id: string | null | undefined): void {
    if (!id) return;
    const party = fakeParties.parties.find((p) => p.id === id);
    if (!party || !partyUsable(party) || !party.isDebtor)
      throw err(
        409,
        INTAKE_ERROR_CODES.clientNotUsable,
        'That client cannot be chosen: it is switched off or is not a debtor.',
      );
  }

  list = vi.fn(async (status?: IntakeStatus) =>
    this.intakes
      .filter((i) => !status || i.status === status)
      .sort((a, b) => b.number.localeCompare(a.number)),
  );

  get = vi.fn(async (id: string) => this.find(id));

  create = vi.fn(async (input: CreateIntakeRequest) => {
    this.checkClient(input.clientPartyId);
    const n = this.intakes.length + 1;
    const stamp = nextStamp();
    const row: IntakeDetail = {
      id: `00000007-0000-4000-8000-${String(n).padStart(12, '0')}`,
      number: `INT/2026-27/${String(n).padStart(4, '0')}`,
      title: input.title,
      type: input.type,
      source: input.source,
      status: 'open',
      receivedOn: input.receivedOn,
      dueOn: input.dueOn ?? null,
      city: input.city,
      stateCode: input.stateCode ?? null,
      siteAddress: input.siteAddress ?? null,
      clientName: input.clientName ?? null,
      clientPartyId: input.clientPartyId ?? null,
      clientPartyName: partyName(input.clientPartyId),
      contactPerson: input.contactPerson ?? null,
      contactPhone: input.contactPhone ?? null,
      estimatedValue: input.estimatedValue ?? null,
      estimatedStart: input.estimatedStart ?? null,
      estimatedCompletion: input.estimatedCompletion ?? null,
      scope: input.scope ?? null,
      decisionNote: null,
      decidedAt: null,
      decidedByName: null,
      projectId: null,
      projectCode: null,
      documentCount: 0,
      createdByName: 'Test User',
      createdAt: stamp,
      updatedAt: stamp,
    };
    this.intakes = [...this.intakes, row];
    return row;
  });

  update = vi.fn(async (id: string, input: UpdateIntakeRequest) => {
    const row = this.find(id);
    this.fresh(row, input.expectedUpdatedAt);
    if (!intakeEditable(row.status))
      throw err(409, INTAKE_ERROR_CODES.locked, 'Only an open intake can be edited.');
    if (input.clientPartyId !== undefined && input.clientPartyId !== row.clientPartyId)
      this.checkClient(input.clientPartyId);
    const { expectedUpdatedAt: _stamp, ...fields } = input;
    const patch: Partial<IntakeDetail> = {};
    for (const [k, v] of Object.entries(fields))
      if (v !== undefined) (patch as Record<string, unknown>)[k] = v;
    if ('clientPartyId' in patch) patch.clientPartyName = partyName(patch.clientPartyId);
    return this.save(row, patch);
  });

  decide = vi.fn(async (id: string, input: IntakeDecisionRequest) => {
    const row = this.find(id);
    this.fresh(row, input.expectedUpdatedAt);
    const problem = intakeDecisionProblem(row.status, input.decision, input.note);
    if (problem) throw err(409, INTAKE_ERROR_CODES.decisionRefused, problem);
    const to = INTAKE_DECISION_TO[input.decision];
    return this.save(row, {
      status: to,
      decisionNote: input.note ?? null,
      decidedAt: to === 'open' ? null : nextStamp(),
      decidedByName: to === 'open' ? null : 'Test User',
    });
  });

  convert = vi.fn(async (id: string, input: ConvertIntakeRequest) => {
    const row = this.find(id);
    this.fresh(row, input.expectedUpdatedAt);
    if (row.status !== 'approved')
      throw err(
        409,
        INTAKE_ERROR_CODES.convertRefused,
        'Only an approved intake can be made into a project.',
      );
    if (this.intakes.some((i) => i.projectCode === input.code))
      throw err(409, 'PROJECT_CODE_TAKEN', `The project code ${input.code} is already used.`);
    return this.save(row, {
      status: 'converted',
      projectId: `00000008-0000-4000-8000-${String(this.intakes.indexOf(row) + 1).padStart(12, '0')}`,
      projectCode: input.code,
    });
  });

  remove = vi.fn(async (id: string) => {
    const row = this.find(id);
    if (row.status !== 'open' && row.status !== 'declined')
      throw err(
        409,
        INTAKE_ERROR_CODES.deleteRefused,
        'Only an open or declined intake can be deleted.',
      );
    this.intakes = this.intakes.filter((i) => i.id !== id);
  });

  exportCsv = vi.fn(async (_status?: IntakeStatus) => {});

  clientOptions = vi.fn(async () => fakeParties.clientOptions());
}

export let fakeIntakes = new FakeIntakes();

export function resetFakeIntakes(): void {
  fakeIntakes = new FakeIntakes();
  setIntakesClient(fakeIntakes);
}
