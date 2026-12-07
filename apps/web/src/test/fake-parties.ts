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
  type PartyNature,
  type TdsCategory,
  type UpdateBankAccountRequest,
  type UpdatePartyGroupRequest,
  type UpdatePartyRequest,
  HARD_DUPLICATE_REASONS,
  PARTY_ERROR_CODES,
  PRIMARY_PARTY_GROUPS,
  describeDuplicate,
  describePartyGroups,
  maskAccountNumber,
  nameKey,
  parseStateCode,
  partyMatchKey,
  partyUsable,
  phoneKey,
  withGstinDefaults,
} from '@erp/shared';
import { DEMO_PARTIES, DEMO_PARTY_GROUPS, demoGstin } from '@erp/shared/demo';
import { vi } from 'vitest';
import { ApiRequestError } from '@/api/client';
import { type PartiesClient, setPartiesClient } from '@/data/parties';

const err = (status: number, code: string, message: string, details: string[] = []) =>
  new ApiRequestError(status, code, message, details);

const uuid = (kind: number, n: number) =>
  `${String(kind).padStart(8, '0')}-0000-4000-8000-${String(n).padStart(12, '0')}`;

export const G_CREDITORS = uuid(1, 1);
export const G_DEBTORS = uuid(1, 2);
/** The demo group ids follow DEMO_PARTY_GROUPS order, from 3. */
export const groupIdOf = (name: string): string => {
  if (name === PRIMARY_PARTY_GROUPS.creditor) return G_CREDITORS;
  if (name === PRIMARY_PARTY_GROUPS.debtor) return G_DEBTORS;
  return uuid(1, 3 + DEMO_PARTY_GROUPS.findIndex((g) => g.name === name));
};
/** Party ids follow DEMO_PARTIES order, from 1. */
export const partyIdOf = (tallyName: string): string =>
  uuid(2, 1 + DEMO_PARTIES.findIndex((p) => p.tallyName === tallyName));
export const UNKNOWN_PARTY = uuid(9, 9);

export const PARTY_CEMENT = partyIdOf('Demo Cement Traders');
export const PARTY_STEEL = partyIdOf('Demo Steel Mart');
export const PARTY_SAND = partyIdOf('Example Sand and Aggregates');
export const PARTY_CLIENT = partyIdOf('Riverside Estates Pvt Ltd (demo client)');
export const PARTY_OLD = partyIdOf('Old Demo Transport Co');

const at = '2026-11-01T09:00:00.000Z';
let tick = 0;
const nextStamp = () =>
  new Date(Date.parse('2026-11-02T10:00:00.000Z') + ++tick * 1000).toISOString();

const TDS: TdsCategory[] = [
  { key: 'goods', name: 'Purchase of goods', description: null, active: true },
  { key: 'contractor', name: 'Contractor payments', description: null, active: true },
  { key: 'professional', name: 'Professional fees', description: null, active: true },
  { key: 'rent_machinery', name: 'Rent of machinery', description: null, active: true },
  { key: 'old_rate', name: 'Old category (switched off)', description: null, active: false },
];

interface RawAccount extends BankAccount {
  number: string;
}

function seedGroups(): Omit<PartyGroup, 'partyCount'>[] {
  const rows = [
    { id: G_CREDITORS, name: PRIMARY_PARTY_GROUPS.creditor, parentId: null, nature: 'creditor' },
    { id: G_DEBTORS, name: PRIMARY_PARTY_GROUPS.debtor, parentId: null, nature: 'debtor' },
    ...DEMO_PARTY_GROUPS.map((g) => ({
      id: groupIdOf(g.name),
      name: g.name,
      parentId: groupIdOf(g.under),
      nature: null,
    })),
  ] as { id: string; name: string; parentId: string | null; nature: PartyNature | null }[];
  return describePartyGroups(rows).map((g) => ({
    id: g.id,
    name: g.name,
    nature: g.nature,
    parentId: g.parentId,
    path: g.path,
    depth: g.depth,
    system: g.parentId === null,
    active: true,
  }));
}

/** In-memory party master that follows the API's rules closely enough for the screens. */
export class FakeParties implements PartiesClient {
  groups: Omit<PartyGroup, 'partyCount'>[] = seedGroups();
  parties: PartyDetail[] = [];
  accounts: RawAccount[] = [];
  tds: TdsCategory[] = TDS.map((t) => ({ ...t }));
  failList = false;
  private seq = 100;

  constructor() {
    const groupPath = (id: string) => this.groups.find((g) => g.id === id)?.path ?? '';
    this.parties = DEMO_PARTIES.map((d) => {
      const id = partyIdOf(d.tallyName);
      const gstin =
        d.pan && (d.gstRegistration === 'regular' || d.gstRegistration === 'composition')
          ? demoGstin(d.stateCode ?? '27', d.pan)
          : null;
      if (d.bank) {
        this.accounts.push({
          id: uuid(3, this.accounts.length + 1),
          partyId: id,
          accountName: d.legalName,
          accountNumberMasked: maskAccountNumber(
            d.bank.accountNumber.slice(-4),
            d.bank.accountNumber.length,
          ),
          number: d.bank.accountNumber,
          ifsc: d.bank.ifsc,
          bankName: d.bank.bankName,
          branch: d.bank.branch,
          primary: true,
          active: true,
          createdAt: at,
          updatedAt: at,
        });
      }
      const groupId = groupIdOf(d.group);
      return {
        id,
        tallyName: d.tallyName,
        legalName: d.legalName,
        groupId,
        groupPath: groupPath(groupId),
        isCreditor: d.isCreditor,
        isDebtor: d.isDebtor,
        constitution: d.constitution,
        gstRegistration: d.gstRegistration,
        gstin,
        pan: d.pan,
        stateCode: d.stateCode,
        address: null,
        city: d.city,
        pinCode: null,
        contactPerson: null,
        phone: d.phone,
        email: d.email,
        creditPeriodDays: d.creditPeriodDays,
        tdsCategory: d.tdsCategory,
        notes: null,
        active: d.active ?? true,
        inactiveReason: d.inactiveReason ?? null,
        mergedIntoId: null,
        mergedIntoName: null,
        mergedAt: null,
        projectCount: d.clientOf?.length ?? 0,
        bankAccountCount: d.bank ? 1 : 0,
        createdAt: at,
        updatedAt: at,
      };
    });
  }

  // -- helpers ---------------------------------------------------------------------------------

  private find(id: string): PartyDetail {
    const p = this.parties.find((x) => x.id === id);
    if (!p) throw err(404, PARTY_ERROR_CODES.notFound, 'That party was not found.');
    return p;
  }
  private save(next: PartyDetail): PartyDetail {
    this.parties = this.parties.map((p) => (p.id === next.id ? next : p));
    return next;
  }
  private recountAccounts(partyId: string) {
    const p = this.find(partyId);
    this.save({
      ...p,
      bankAccountCount: this.accounts.filter((a) => a.partyId === partyId).length,
    });
  }
  private groupOf(id: string) {
    const g = this.groups.find((x) => x.id === id);
    if (!g) throw err(404, PARTY_ERROR_CODES.groupNotFound, 'That group was not found.');
    return g;
  }
  private checkGroup(groupId: string, isCreditor: boolean, isDebtor: boolean) {
    const g = this.groupOf(groupId);
    if (!g.active) {
      throw err(409, PARTY_ERROR_CODES.badGroup, 'That group is switched off.');
    }
    const ok = g.nature === 'creditor' ? isCreditor : isDebtor;
    if (!ok) {
      throw err(
        409,
        PARTY_ERROR_CODES.badGroup,
        `The group ${g.name} is for ${g.nature}s, so tick ${g.nature}.`,
      );
    }
  }
  private checkFresh(p: PartyDetail, expected: string) {
    if (p.updatedAt !== expected) {
      throw err(
        409,
        PARTY_ERROR_CODES.stale,
        'This party was changed by someone else after you opened it.',
      );
    }
  }

  /** Tests make a party look changed by someone else. */
  touch(id: string) {
    this.save({ ...this.find(id), updatedAt: nextStamp() });
  }

  private duplicates(input: PartyCheckRequest): PartyDuplicate[] {
    const out: PartyDuplicate[] = [];
    const tally = input.tallyName ? nameKey(input.tallyName) : '';
    const keys = [input.tallyName, input.legalName]
      .map((n) => partyMatchKey(n ?? ''))
      .filter((k) => k !== '');
    const phone = phoneKey(input.phone);
    for (const p of this.parties) {
      if (p.id === input.id) continue;
      const reasons: PartyDuplicate['reasons'] = [];
      if (tally && nameKey(p.tallyName) === tally) reasons.push('tally_name');
      if (input.gstin && p.gstin === input.gstin.toUpperCase()) reasons.push('gstin');
      if (input.pan && p.pan === input.pan.toUpperCase()) reasons.push('pan');
      if (
        keys.some((k) => k === partyMatchKey(p.tallyName) || k === partyMatchKey(p.legalName)) &&
        !reasons.includes('tally_name')
      ) {
        reasons.push('name');
      }
      if (phone && phoneKey(p.phone) === phone) reasons.push('phone');
      if (input.email && p.email === input.email.toLowerCase()) reasons.push('email');
      if (reasons.length) {
        out.push({
          id: p.id,
          tallyName: p.tallyName,
          legalName: p.legalName,
          active: p.active,
          mergedIntoName: p.mergedIntoName,
          reasons,
          blocking: reasons.some((r) => HARD_DUPLICATE_REASONS.includes(r)),
        });
      }
    }
    return out;
  }

  private refuseDuplicates(found: PartyDuplicate[], accept: boolean | undefined) {
    const hard = found.find((d) => d.blocking);
    if (hard?.reasons.includes('tally_name')) {
      throw err(409, PARTY_ERROR_CODES.tallyNameTaken, 'That Tally ledger name is already used.', [
        describeDuplicate(hard),
      ]);
    }
    if (hard) {
      throw err(409, PARTY_ERROR_CODES.gstinTaken, 'That GSTIN already belongs to another party.', [
        describeDuplicate(hard),
      ]);
    }
    if (found.length && !accept) {
      throw err(
        409,
        PARTY_ERROR_CODES.possibleDuplicate,
        'This may be a party you already have.',
        found.map(describeDuplicate),
      );
    }
  }

  // -- parties ---------------------------------------------------------------------------------

  list = vi.fn(async () => {
    if (this.failList) throw err(500, 'SERVER_ERROR', 'Something went wrong.');
    return this.parties.map((p) => ({ ...p }));
  });
  get = vi.fn(async (id: string) => ({ ...this.find(id) }));

  check = vi.fn(async (input: PartyCheckRequest) => this.duplicates(input));

  create = vi.fn(async (input: CreatePartyRequest) => {
    const v = withGstinDefaults(input);
    this.checkGroup(v.groupId, v.isCreditor, v.isDebtor);
    this.refuseDuplicates(
      this.duplicates({
        tallyName: v.tallyName,
        legalName: v.legalName,
        gstin: v.gstin ?? null,
        pan: v.pan ?? null,
        phone: v.phone ?? null,
        email: v.email ?? null,
      }),
      v.acceptDuplicates,
    );
    const stamp = nextStamp();
    const p: PartyDetail = {
      id: uuid(2, ++this.seq),
      tallyName: v.tallyName,
      legalName: v.legalName,
      groupId: v.groupId,
      groupPath: this.groupOf(v.groupId).path,
      isCreditor: v.isCreditor,
      isDebtor: v.isDebtor,
      constitution: v.constitution,
      gstRegistration: v.gstRegistration,
      gstin: v.gstin ?? null,
      pan: v.pan ?? null,
      stateCode: v.stateCode ?? null,
      address: v.address ?? null,
      city: v.city ?? null,
      pinCode: v.pinCode ?? null,
      contactPerson: v.contactPerson ?? null,
      phone: v.phone ?? null,
      email: v.email ?? null,
      creditPeriodDays: v.creditPeriodDays ?? null,
      tdsCategory: v.tdsCategory ?? null,
      notes: v.notes ?? null,
      active: true,
      inactiveReason: null,
      mergedIntoId: null,
      mergedIntoName: null,
      mergedAt: null,
      projectCount: 0,
      bankAccountCount: 0,
      createdAt: stamp,
      updatedAt: stamp,
    };
    this.parties = [...this.parties, p];
    return { ...p };
  });

  update = vi.fn(async (id: string, input: UpdatePartyRequest) => {
    const p = this.find(id);
    if (p.mergedIntoId) {
      throw err(409, PARTY_ERROR_CODES.merged, 'A merged party cannot be changed.');
    }
    this.checkFresh(p, input.expectedUpdatedAt);
    const { expectedUpdatedAt: _e, acceptDuplicates, inactiveReason, active, ...fields } = input;
    void _e;
    const merged = { ...p, ...fields } as PartyDetail;
    if (fields.groupId || fields.isCreditor !== undefined || fields.isDebtor !== undefined) {
      this.checkGroup(merged.groupId, merged.isCreditor, merged.isDebtor);
    }
    this.refuseDuplicates(
      this.duplicates({
        id,
        tallyName: merged.tallyName,
        legalName: merged.legalName,
        gstin: merged.gstin,
        pan: merged.pan,
        phone: merged.phone,
        email: merged.email,
      }),
      acceptDuplicates,
    );
    const next: PartyDetail = {
      ...merged,
      groupPath: this.groupOf(merged.groupId).path,
      updatedAt: nextStamp(),
    };
    if (active !== undefined) {
      next.active = active;
      next.inactiveReason = active ? null : (inactiveReason ?? null);
    }
    return { ...this.save(next) };
  });

  remove = vi.fn(async (id: string) => {
    const p = this.find(id);
    if (p.projectCount > 0 || p.bankAccountCount > 0) {
      throw err(
        409,
        PARTY_ERROR_CODES.deleteRefused,
        'This party is used by a project or has bank accounts. Switch it off instead.',
      );
    }
    this.parties = this.parties.filter((x) => x.id !== id);
  });

  merge = vi.fn(async (id: string, input: MergePartyRequest) => {
    const from = this.find(id);
    this.checkFresh(from, input.expectedUpdatedAt);
    const into = this.find(input.intoId);
    if (id === into.id || !partyUsable(into)) {
      throw err(409, PARTY_ERROR_CODES.mergeRefused, 'Choose an active party to keep.');
    }
    this.save({
      ...into,
      projectCount: into.projectCount + from.projectCount,
      updatedAt: nextStamp(),
    });
    return {
      ...this.save({
        ...from,
        active: false,
        projectCount: 0,
        mergedIntoId: into.id,
        mergedIntoName: into.tallyName,
        mergedAt: nextStamp(),
        updatedAt: nextStamp(),
      }),
    };
  });

  exportCsv = vi.fn(async () => {});

  importParties = vi.fn(async (input: PartyImportRequest): Promise<PartyImportResult> => {
    const accept = new Set(input.acceptDuplicateLines ?? []);
    const rows = input.rows.map((r) => {
      const v = r.values;
      const errors: string[] = [];
      if (!v.tallyName) errors.push('Enter the Tally ledger name.');
      if (!v.legalName) errors.push('Enter the legal name.');
      const group = this.groups.find(
        (g) =>
          g.active &&
          (nameKey(g.name) === nameKey(v.group ?? '') ||
            nameKey(g.path) === nameKey(v.group ?? '')),
      );
      if (v.group && !group) errors.push(`The group "${v.group}" does not exist.`);
      if (!v.group) errors.push('Enter the group.');
      if (v.state && !parseStateCode(v.state)) errors.push(`The state "${v.state}" is not known.`);
      const dups = errors.length
        ? []
        : this.duplicates({
            tallyName: v.tallyName ?? '',
            legalName: v.legalName ?? '',
            gstin: v.gstin ?? null,
            pan: v.pan ?? null,
            phone: v.phone ?? null,
            email: v.email ?? null,
          });
      return { r, group, errors, dups };
    });
    const out: PartyImportResult['rows'] = [];
    for (const { r, group, errors, dups } of rows) {
      const tallyName = r.values.tallyName ?? '';
      if (errors.length) {
        out.push({
          line: r.line,
          tallyName,
          status: 'error',
          errors,
          duplicates: [],
          partyId: null,
        });
      } else if (dups.length) {
        const status = input.dryRun
          ? 'duplicate'
          : accept.has(r.line) && !dups.some((d) => d.blocking)
            ? 'created'
            : 'skipped';
        out.push({
          line: r.line,
          tallyName,
          status,
          errors: [],
          duplicates: dups.map(describeDuplicate),
          partyId: null,
        });
      } else {
        out.push({
          line: r.line,
          tallyName,
          status: input.dryRun ? 'ready' : 'created',
          errors: [],
          duplicates: [],
          partyId: null,
        });
      }
      const last = out[out.length - 1]!;
      if (!input.dryRun && last.status === 'created' && group) {
        const created = await this.create({
          tallyName,
          legalName: r.values.legalName ?? tallyName,
          groupId: group.id,
          isCreditor: group.nature === 'creditor',
          isDebtor: group.nature === 'debtor',
          constitution: 'other',
          gstRegistration: 'unregistered',
          acceptDuplicates: true,
        }).catch(() => null);
        if (created) last.partyId = created.id;
        else last.status = 'skipped';
      }
    }
    if (!input.dryRun && out.some((r) => r.status === 'error')) {
      throw err(409, PARTY_ERROR_CODES.importRefused, 'The file has errors. Nothing was imported.');
    }
    const count = (s: string) => out.filter((r) => r.status === s).length;
    return {
      dryRun: input.dryRun,
      rows: out,
      ready: count('ready'),
      errors: count('error'),
      duplicates: count('duplicate'),
      created: count('created'),
      skipped: count('skipped'),
    };
  });

  // -- groups ----------------------------------------------------------------------------------

  private withCounts(): PartyGroup[] {
    return this.groups.map((g) => ({
      ...g,
      partyCount: this.parties.filter((p) => p.groupId === g.id).length,
    }));
  }
  private rebuildPaths() {
    const described = describePartyGroups(
      this.groups.map((g) => ({
        id: g.id,
        name: g.name,
        parentId: g.parentId,
        nature: g.parentId === null ? g.nature : null,
      })),
    );
    this.groups = described.map((d) => ({
      ...this.groups.find((g) => g.id === d.id)!,
      path: d.path,
      depth: d.depth,
    }));
    this.parties = this.parties.map((p) => ({ ...p, groupPath: this.groupOf(p.groupId).path }));
  }

  listGroups = vi.fn(async () => this.withCounts());

  createGroup = vi.fn(async (input: CreatePartyGroupRequest) => {
    const parent = this.groupOf(input.parentId);
    if (this.groups.some((g) => nameKey(g.name) === nameKey(input.name))) {
      throw err(
        409,
        PARTY_ERROR_CODES.groupNameTaken,
        `There is already a group called ${input.name}.`,
      );
    }
    const g = {
      id: uuid(1, ++this.seq),
      name: input.name,
      nature: parent.nature,
      parentId: parent.id,
      path: `${parent.path} / ${input.name}`,
      depth: parent.depth + 1,
      system: false,
      active: true,
    };
    this.groups = [...this.groups, g];
    return { ...g, partyCount: 0 };
  });

  updateGroup = vi.fn(async (id: string, input: UpdatePartyGroupRequest) => {
    const g = this.groupOf(id);
    if (g.system) {
      throw err(409, PARTY_ERROR_CODES.groupLocked, 'The main groups cannot be changed.');
    }
    if (input.name !== undefined) {
      if (this.groups.some((x) => x.id !== id && nameKey(x.name) === nameKey(input.name!))) {
        throw err(
          409,
          PARTY_ERROR_CODES.groupNameTaken,
          `There is already a group called ${input.name}.`,
        );
      }
    }
    this.groups = this.groups.map((x) =>
      x.id === id
        ? {
            ...x,
            ...(input.name !== undefined ? { name: input.name } : {}),
            ...(input.active !== undefined ? { active: input.active } : {}),
          }
        : x,
    );
    this.rebuildPaths();
    return this.withCounts().find((x) => x.id === id)!;
  });

  removeGroup = vi.fn(async (id: string) => {
    const g = this.groupOf(id);
    if (g.system) {
      throw err(409, PARTY_ERROR_CODES.groupLocked, 'The main groups cannot be removed.');
    }
    if (this.parties.some((p) => p.groupId === id) || this.groups.some((x) => x.parentId === id)) {
      throw err(409, PARTY_ERROR_CODES.groupInUse, 'This group has parties or groups under it.');
    }
    this.groups = this.groups.filter((x) => x.id !== id);
  });

  listTdsCategories = vi.fn(async () => this.tds.map((t) => ({ ...t })));

  // -- bank accounts ---------------------------------------------------------------------------

  private view(a: RawAccount): BankAccount {
    const { number: _n, ...rest } = a;
    void _n;
    return { ...rest };
  }

  listBankAccounts = vi.fn(async (partyId: string) => {
    this.find(partyId);
    return this.accounts.filter((a) => a.partyId === partyId).map((a) => this.view(a));
  });

  createBankAccount = vi.fn(async (partyId: string, input: CreateBankAccountRequest) => {
    this.find(partyId);
    const others = this.accounts.filter(
      (a) => a.number === input.accountNumber && a.partyId !== partyId,
    );
    if (others.length && !input.acceptDuplicates) {
      throw err(
        409,
        PARTY_ERROR_CODES.possibleDuplicate,
        'Another party has this account number.',
        others.map((o) => `Same bank account number as ${this.find(o.partyId).tallyName}`),
      );
    }
    const stamp = nextStamp();
    const mine = this.accounts.filter((a) => a.partyId === partyId);
    const primary = input.primary === true || mine.length === 0;
    if (primary)
      this.accounts = this.accounts.map((a) =>
        a.partyId === partyId ? { ...a, primary: false } : a,
      );
    const acc: RawAccount = {
      id: uuid(3, ++this.seq),
      partyId,
      accountName: input.accountName,
      accountNumberMasked: maskAccountNumber(
        input.accountNumber.slice(-4),
        input.accountNumber.length,
      ),
      number: input.accountNumber,
      ifsc: input.ifsc,
      bankName: input.bankName,
      branch: input.branch ?? null,
      primary,
      active: true,
      createdAt: stamp,
      updatedAt: stamp,
    };
    this.accounts = [...this.accounts, acc];
    this.recountAccounts(partyId);
    return this.view(acc);
  });

  updateBankAccount = vi.fn(
    async (partyId: string, accountId: string, input: UpdateBankAccountRequest) => {
      const a = this.accounts.find((x) => x.id === accountId && x.partyId === partyId);
      if (!a)
        throw err(404, PARTY_ERROR_CODES.bankAccountNotFound, 'That bank account was not found.');
      if (input.primary) {
        this.accounts = this.accounts.map((x) =>
          x.partyId === partyId ? { ...x, primary: false } : x,
        );
      }
      const next = { ...a, ...input, branch: input.branch === undefined ? a.branch : input.branch };
      if (next.active === false) next.primary = false;
      this.accounts = this.accounts.map((x) => (x.id === accountId ? (next as RawAccount) : x));
      return this.view(next as RawAccount);
    },
  );

  revealBankAccount = vi.fn(async (partyId: string, accountId: string) => {
    const a = this.accounts.find((x) => x.id === accountId && x.partyId === partyId);
    if (!a)
      throw err(404, PARTY_ERROR_CODES.bankAccountNotFound, 'That bank account was not found.');
    return { accountNumber: a.number };
  });

  // -- project client picker -------------------------------------------------------------------

  clientOptions = vi.fn(async () =>
    this.parties
      .filter((p) => partyUsable(p) && p.isDebtor)
      .map((p) => ({
        id: p.id,
        tallyName: p.tallyName,
        legalName: p.legalName,
        city: p.city,
        gstin: p.gstin,
      })),
  );
}

export let fakeParties = new FakeParties();

export function resetFakeParties(): void {
  fakeParties = new FakeParties();
  setPartiesClient(fakeParties);
}
