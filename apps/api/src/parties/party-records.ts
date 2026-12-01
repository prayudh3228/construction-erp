import {
  type Constitution,
  describePartyGroups,
  type DuplicateReason,
  type GstRegistration,
  HARD_DUPLICATE_REASONS,
  nameKey,
  type PartyDetail,
  type PartyDuplicate,
  type PartyGroup,
  partyMatchKey,
  type PartyNature,
  phoneKey,
} from '@erp/shared';
import { type Party, type PartyGroup as GroupRow, type Prisma } from '../generated/prisma/client';
import { type PrismaService } from '../prisma/prisma.service';

type Db = Prisma.TransactionClient | PrismaService;

/** What a party row is read with for the detail view. */
export const PARTY_INCLUDE = {
  mergedInto: { select: { tallyName: true } },
  _count: { select: { clientProjects: true, bankAccounts: true } },
} as const;

export type PartyRow = Party & {
  mergedInto?: { tallyName: string } | null;
  _count?: { clientProjects: number; bankAccounts: number };
};

export type DescribedGroup = PartyGroup;

/** Every group with its nature, path and depth (a short list; read whole). */
export async function loadGroups(db: Db): Promise<DescribedGroup[]> {
  const rows = await db.partyGroup.findMany({ include: { _count: { select: { parties: true } } } });
  return describePartyGroups(
    rows.map((g: GroupRow & { _count: { parties: number } }) => ({
      ...g,
      nature: g.nature as PartyNature | null,
    })),
  ).map((g) => ({
    id: g.id,
    name: g.name,
    nature: g.nature,
    parentId: g.parentId,
    path: g.path,
    depth: g.depth,
    system: g.system,
    active: g.active,
    partyCount: g._count.parties,
  }));
}

export function toPartyDetail(p: PartyRow, groups: readonly DescribedGroup[]): PartyDetail {
  return {
    id: p.id,
    tallyName: p.tallyName,
    legalName: p.legalName,
    groupId: p.groupId,
    groupPath: groups.find((g) => g.id === p.groupId)?.path ?? '',
    isCreditor: p.isCreditor,
    isDebtor: p.isDebtor,
    constitution: p.constitution as Constitution,
    gstRegistration: p.gstRegistration as GstRegistration,
    gstin: p.gstin,
    pan: p.pan,
    stateCode: p.stateCode,
    address: p.address,
    city: p.city,
    pinCode: p.pinCode,
    contactPerson: p.contactPerson,
    phone: p.phone,
    email: p.email,
    creditPeriodDays: p.creditPeriodDays,
    tdsCategory: p.tdsCategoryKey,
    notes: p.notes,
    active: p.active,
    inactiveReason: p.inactiveReason,
    mergedIntoId: p.mergedIntoId,
    mergedIntoName: p.mergedInto?.tallyName ?? null,
    mergedAt: p.mergedAt?.toISOString() ?? null,
    projectCount: p._count?.clientProjects ?? 0,
    bankAccountCount: p._count?.bankAccounts ?? 0,
    createdAt: p.createdAt.toISOString(),
    updatedAt: p.updatedAt.toISOString(),
  };
}

/** The "very similar name" keys stored on a party (both names; empty keys left out). */
export function matchKeysOf(tallyName: string, legalName: string): string[] {
  return [...new Set([partyMatchKey(tallyName), partyMatchKey(legalName)])].filter(Boolean);
}

/** The identity fields duplicate checks compare. */
export interface PartyIdentity {
  tallyName?: string | null | undefined;
  legalName?: string | null | undefined;
  gstin?: string | null | undefined;
  pan?: string | null | undefined;
  phone?: string | null | undefined;
  email?: string | null | undefined;
}

/** The comparable form of one identity (also used for rows inside an import file). */
export function identityKeys(p: PartyIdentity) {
  return {
    tallyName: p.tallyName ? nameKey(p.tallyName) : null,
    matchKeys: matchKeysOf(p.tallyName ?? '', p.legalName ?? ''),
    gstin: p.gstin?.trim().toUpperCase() || null,
    pan: p.pan?.trim().toUpperCase() || null,
    phone: phoneKey(p.phone),
    email: p.email?.trim().toLowerCase() || null,
  };
}

type IdentityRow = Pick<
  Party,
  | 'id'
  | 'tallyName'
  | 'legalName'
  | 'matchKeys'
  | 'gstin'
  | 'pan'
  | 'phoneKey'
  | 'email'
  | 'active'
  | 'mergedIntoId'
> & { mergedInto?: { tallyName: string } | null };

/** Why `row` looks like the candidate, or [] when it does not. */
export function duplicateReasons(
  keys: ReturnType<typeof identityKeys>,
  row: IdentityRow,
): DuplicateReason[] {
  const reasons: DuplicateReason[] = [];
  if (keys.tallyName && nameKey(row.tallyName) === keys.tallyName) reasons.push('tally_name');
  if (keys.gstin && row.gstin === keys.gstin) reasons.push('gstin');
  if (keys.pan && row.pan === keys.pan) reasons.push('pan');
  if (keys.matchKeys.some((k) => row.matchKeys.includes(k)) && !reasons.includes('tally_name')) {
    reasons.push('name');
  }
  if (keys.phone && row.phoneKey === keys.phone) reasons.push('phone');
  if (keys.email && row.email === keys.email) reasons.push('email');
  return reasons;
}

export function toDuplicate(row: IdentityRow, reasons: DuplicateReason[]): PartyDuplicate {
  // A merged-away party keeps its GSTIN for history; only a live one blocks it.
  const blocking = reasons.some(
    (r) => HARD_DUPLICATE_REASONS.includes(r) && (r !== 'gstin' || row.mergedIntoId === null),
  );
  return {
    id: row.id,
    tallyName: row.tallyName,
    legalName: row.legalName,
    active: row.active,
    mergedIntoName: row.mergedInto?.tallyName ?? null,
    reasons,
    blocking,
  };
}

/** Parties in the database that look like this one (excluding `excludeId`). */
export async function findDuplicates(
  db: Db,
  identity: PartyIdentity,
  excludeId?: string,
): Promise<PartyDuplicate[]> {
  const keys = identityKeys(identity);
  const or: Prisma.PartyWhereInput[] = [];
  if (keys.tallyName) or.push({ tallyName: { equals: keys.tallyName, mode: 'insensitive' } });
  if (keys.gstin) or.push({ gstin: keys.gstin });
  if (keys.pan) or.push({ pan: keys.pan });
  if (keys.matchKeys.length) or.push({ matchKeys: { hasSome: keys.matchKeys } });
  if (keys.phone) or.push({ phoneKey: keys.phone });
  if (keys.email) or.push({ email: keys.email });
  if (!or.length) return [];
  const rows = await db.party.findMany({
    where: { OR: or, ...(excludeId ? { id: { not: excludeId } } : {}) },
    include: { mergedInto: { select: { tallyName: true } } },
    orderBy: { tallyName: 'asc' },
    take: 20,
  });
  return rows
    .map((r) => toDuplicate(r, duplicateReasons(keys, r)))
    .filter((d) => d.reasons.length > 0);
}
