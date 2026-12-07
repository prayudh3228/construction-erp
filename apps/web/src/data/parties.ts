import {
  type BankAccount,
  type CreateBankAccountRequest,
  type CreatePartyGroupRequest,
  type CreatePartyRequest,
  type MergePartyRequest,
  type PartyCheckRequest,
  type PartyDetail,
  type PartyDuplicate,
  type PartyGroup,
  type PartyImportRequest,
  type PartyImportResult,
  type PartyOption,
  type TdsCategory,
  type UpdateBankAccountRequest,
  type UpdatePartyGroupRequest,
  type UpdatePartyRequest,
} from '@erp/shared';
import { type QueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import { apiFetch } from '@/api/client';
import { downloadCsv } from '@/api/download';
import { invalidateProjectData } from './project-master';

/** The party master calls the web app makes. Tests swap in a fake. */
export interface PartiesClient {
  list(): Promise<PartyDetail[]>;
  get(id: string): Promise<PartyDetail>;
  create(input: CreatePartyRequest): Promise<PartyDetail>;
  update(id: string, input: UpdatePartyRequest): Promise<PartyDetail>;
  remove(id: string): Promise<void>;
  /** Possible duplicates of what is typed (for the form, before saving). */
  check(input: PartyCheckRequest): Promise<PartyDuplicate[]>;
  /** Fold this party into another one. Returns the party that was merged away. */
  merge(id: string, input: MergePartyRequest): Promise<PartyDetail>;
  exportCsv(): Promise<void>;
  importParties(input: PartyImportRequest): Promise<PartyImportResult>;

  listGroups(): Promise<PartyGroup[]>;
  createGroup(input: CreatePartyGroupRequest): Promise<PartyGroup>;
  updateGroup(id: string, input: UpdatePartyGroupRequest): Promise<PartyGroup>;
  removeGroup(id: string): Promise<void>;

  listTdsCategories(): Promise<TdsCategory[]>;

  listBankAccounts(partyId: string): Promise<BankAccount[]>;
  createBankAccount(partyId: string, input: CreateBankAccountRequest): Promise<BankAccount>;
  updateBankAccount(
    partyId: string,
    accountId: string,
    input: UpdateBankAccountRequest,
  ): Promise<BankAccount>;
  /** The full account number. Every call is written to the audit log by the server. */
  revealBankAccount(partyId: string, accountId: string): Promise<{ accountNumber: string }>;

  /** Active debtor parties, for the project form's client picker (projects:edit). */
  clientOptions(): Promise<PartyOption[]>;
}

/** The shared package types the answers; the API already validated them. */
const as = <T>() => z.custom<T>((v) => typeof v === 'object' && v !== null);
const list = <T>() => z.custom<T[]>((v) => Array.isArray(v));

const partyPath = (id: string) => `/parties/${encodeURIComponent(id)}`;
const accountPath = (partyId: string, accountId: string) =>
  `${partyPath(partyId)}/bank-accounts/${encodeURIComponent(accountId)}`;
const groupPath = (id: string) => `/party-groups/${encodeURIComponent(id)}`;

export const httpPartiesClient: PartiesClient = {
  list: () => apiFetch('/parties', { schema: list<PartyDetail>() }),
  get: (id) => apiFetch(partyPath(id), { schema: as<PartyDetail>() }),
  create: (input) =>
    apiFetch('/parties', { method: 'POST', body: input, schema: as<PartyDetail>() }),
  update: (id, input) =>
    apiFetch(partyPath(id), { method: 'PATCH', body: input, schema: as<PartyDetail>() }),
  remove: (id) => apiFetch(partyPath(id), { method: 'DELETE' }),
  check: (input) =>
    apiFetch('/parties/check', { method: 'POST', body: input, schema: list<PartyDuplicate>() }),
  merge: (id, input) =>
    apiFetch(`${partyPath(id)}/merge`, {
      method: 'POST',
      body: input,
      schema: as<PartyDetail>(),
    }),
  exportCsv: () => downloadCsv('/parties/export', 'parties.csv'),
  importParties: (input) =>
    apiFetch('/parties/import', {
      method: 'POST',
      body: input,
      schema: as<PartyImportResult>(),
    }),

  listGroups: () => apiFetch('/party-groups', { schema: list<PartyGroup>() }),
  createGroup: (input) =>
    apiFetch('/party-groups', { method: 'POST', body: input, schema: as<PartyGroup>() }),
  updateGroup: (id, input) =>
    apiFetch(groupPath(id), { method: 'PATCH', body: input, schema: as<PartyGroup>() }),
  removeGroup: (id) => apiFetch(groupPath(id), { method: 'DELETE' }),

  listTdsCategories: () => apiFetch('/tds-categories', { schema: list<TdsCategory>() }),

  listBankAccounts: (partyId) =>
    apiFetch(`${partyPath(partyId)}/bank-accounts`, { schema: list<BankAccount>() }),
  createBankAccount: (partyId, input) =>
    apiFetch(`${partyPath(partyId)}/bank-accounts`, {
      method: 'POST',
      body: input,
      schema: as<BankAccount>(),
    }),
  updateBankAccount: (partyId, accountId, input) =>
    apiFetch(accountPath(partyId, accountId), {
      method: 'PATCH',
      body: input,
      schema: as<BankAccount>(),
    }),
  revealBankAccount: (partyId, accountId) =>
    apiFetch(`${accountPath(partyId, accountId)}/reveal`, {
      method: 'POST',
      schema: as<{ accountNumber: string }>(),
    }),

  clientOptions: () => apiFetch('/projects/client-options', { schema: list<PartyOption>() }),
};

let client: PartiesClient = httpPartiesClient;
export const partiesClient = (): PartiesClient => client;
export function setPartiesClient(next: PartiesClient): void {
  client = next;
}

export const partyKeys = {
  all: ['parties'] as const,
  list: ['parties', 'list'] as const,
  party: (id: string) => ['parties', 'party', id] as const,
  groups: ['parties', 'groups'] as const,
  tdsCategories: ['parties', 'tds-categories'] as const,
  bankAccounts: (partyId: string) => ['parties', 'bank-accounts', partyId] as const,
  clientOptions: ['parties', 'client-options'] as const,
};

/**
 * After any change: refresh the party screens. A merge or a client change also shows in the
 * project screens (client names), so those refresh too.
 */
export function invalidatePartyData(queryClient: QueryClient): Promise<unknown> {
  return Promise.all([
    queryClient.invalidateQueries({ queryKey: partyKeys.all }),
    invalidateProjectData(queryClient),
  ]);
}
