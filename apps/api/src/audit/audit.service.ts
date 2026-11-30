import { Inject, Injectable } from '@nestjs/common';
import {
  AUDIT_EVENTS,
  type AuditArea,
  type AuditChange,
  type AuditEventType,
  type AuditEventView,
  type AuditPage,
  type AuditQuery,
  auditEventLabel,
  type AuditAction,
} from '@erp/shared';
import { type Authenticated } from '../auth/auth.service';
import { CLOCK, type Clock } from '../auth/clock';
import { requestContext } from '../common/request-context';
import { type AuditEvent, Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';

/** Who did it, when there is no signed-in session (a failed sign-in for a known account). */
export interface AuditActor {
  id: string;
  username: string;
  displayName: string;
  roleKey: string;
}

export interface AuditRecord {
  event: AuditEventType;
  area: AuditArea;
  summary: string;
  /** Defaults to the signed-in user of the current request. Null: nobody known. */
  actor?: Authenticated | AuditActor | null;
  entityType?: string;
  entityId?: string;
  entityLabel?: string;
  changes?: AuditChange[];
  details?: Record<string, unknown>;
  projectId?: string;
}

type Db = Prisma.TransactionClient | PrismaService;

/** Values the audit log must never hold, whatever a caller passes (defence in depth). */
const SECRET_FIELD = /password|secret|token|hash|recovery.?code/i;

function scrub(value: unknown, depth = 0): unknown {
  if (depth > 6) return '[…]';
  if (typeof value === 'bigint') return value.toString();
  if (Array.isArray(value)) return value.map((v) => scrub(v, depth + 1));
  if (value && typeof value === 'object' && !(value instanceof Date)) {
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [
        k,
        SECRET_FIELD.test(k) ? '[hidden]' : scrub(v, depth + 1),
      ]),
    );
  }
  if (typeof value === 'string' && value.length > 2000) return `${value.slice(0, 2000)}…`;
  return value;
}

/** Field-by-field differences between two plain records, for the fields named. */
export function diffFields<T extends object>(
  before: T,
  after: T,
  fields: readonly (keyof T & string)[],
): AuditChange[] {
  const changes: AuditChange[] = [];
  for (const field of fields) {
    const from = before[field] ?? null;
    const to = after[field] ?? null;
    if (JSON.stringify(scrub(from)) !== JSON.stringify(scrub(to)))
      changes.push({ field, from, to });
  }
  return changes;
}

function isAuthenticated(actor: Authenticated | AuditActor): actor is Authenticated {
  return 'session' in actor;
}

/** Cursor: the last row's sequence number, so pages never skip or repeat rows. */
function encodeCursor(row: AuditEvent): string {
  return row.seq.toString();
}

function decodeCursor(cursor: string): bigint | null {
  return /^\d{1,19}$/.test(cursor) ? BigInt(cursor) : null;
}

/** India midnight of a date, as an instant (IST is UTC+05:30, no daylight saving). */
function indiaStartOfDay(date: string): Date {
  return new Date(`${date}T00:00:00.000+05:30`);
}

/**
 * The audit log. Changes are recorded in the SAME transaction as the change itself (pass the
 * transaction client), so a change is never saved without its record, and a record never
 * describes a change that was rolled back.
 */
@Injectable()
export class AuditService {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  async record(entry: AuditRecord, db: Db = this.prisma): Promise<void> {
    const ctx = requestContext();
    const actor = entry.actor === undefined ? ctx?.auth : entry.actor;
    const info = AUDIT_EVENTS[entry.event];
    const person = actor ? (isAuthenticated(actor) ? actor.user : actor) : null;
    await db.auditEvent.create({
      data: {
        occurredAt: this.clock.now(),
        event: entry.event,
        action: info.action,
        area: entry.area,
        actorId: person?.id ?? null,
        actorUsername: person?.username ?? null,
        actorName: person?.displayName ?? null,
        actorRole: actor ? (isAuthenticated(actor) ? actor.role.key : actor.roleKey) : null,
        sessionId: actor && isAuthenticated(actor) ? actor.session.id : null,
        entityType: entry.entityType ?? null,
        entityId: entry.entityId ?? null,
        entityLabel: entry.entityLabel?.slice(0, 200) ?? null,
        summary: entry.summary.slice(0, 1000),
        changes: scrub(entry.changes ?? []) as Prisma.InputJsonValue,
        details: scrub(entry.details ?? {}) as Prisma.InputJsonValue,
        projectId: entry.projectId ?? null,
        ipAddress: ctx?.ipAddress ?? null,
        userAgent: ctx?.userAgent ?? null,
      },
    });
  }

  private where(query: AuditQuery): Prisma.AuditEventWhereInput {
    const and: Prisma.AuditEventWhereInput[] = [];
    if (query.from) and.push({ occurredAt: { gte: indiaStartOfDay(query.from) } });
    if (query.to) {
      const next = new Date(indiaStartOfDay(query.to).getTime() + 24 * 60 * 60_000);
      and.push({ occurredAt: { lt: next } });
    }
    if (query.actorId) and.push({ actorId: query.actorId });
    if (query.action) and.push({ action: query.action });
    if (query.area) and.push({ area: query.area });
    if (query.event) and.push({ event: query.event });
    if (query.entityType) and.push({ entityType: query.entityType });
    if (query.entityId) and.push({ entityId: query.entityId });
    if (query.q) {
      const contains = { contains: query.q, mode: 'insensitive' as const };
      and.push({
        OR: [
          { summary: contains },
          { entityLabel: contains },
          { actorName: contains },
          { actorUsername: contains },
        ],
      });
    }
    return { AND: and };
  }

  async search(query: AuditQuery): Promise<AuditPage> {
    const where = this.where(query);
    const cursor = query.before ? decodeCursor(query.before) : null;
    if (query.before && cursor === null) return { events: [], nextCursor: null };
    const rows = await this.prisma.auditEvent.findMany({
      where: cursor === null ? where : { AND: [where, { seq: { lt: cursor } }] },
      // Insertion order (newest first): the true order, even for events in the same millisecond.
      orderBy: { seq: 'desc' },
      take: query.limit + 1,
    });
    const page = rows.slice(0, query.limit);
    return {
      events: page.map(present),
      nextCursor: rows.length > query.limit ? encodeCursor(page[page.length - 1]!) : null,
    };
  }

  async get(id: string): Promise<AuditEventView | null> {
    if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
    const row = await this.prisma.auditEvent.findUnique({ where: { id } });
    return row ? present(row) : null;
  }

  /** Every matching row up to `max`, newest first, for the CSV export. */
  async exportRows(
    query: AuditQuery,
    max: number,
  ): Promise<{ rows: AuditEventView[]; truncated: boolean }> {
    const rows = await this.prisma.auditEvent.findMany({
      where: this.where(query),
      orderBy: { seq: 'desc' },
      take: max + 1,
    });
    return { rows: rows.slice(0, max).map(present), truncated: rows.length > max };
  }
}

export function present(row: AuditEvent): AuditEventView {
  return {
    id: row.id,
    occurredAt: row.occurredAt.toISOString(),
    event: row.event,
    eventLabel: auditEventLabel(row.event),
    action: row.action as AuditAction,
    area: row.area,
    actor: {
      id: row.actorId,
      username: row.actorUsername,
      name: row.actorName,
      role: row.actorRole,
    },
    entityType: row.entityType,
    entityId: row.entityId,
    entityLabel: row.entityLabel,
    summary: row.summary,
    changes: Array.isArray(row.changes) ? (row.changes as unknown as AuditChange[]) : [],
    details:
      row.details && typeof row.details === 'object' && !Array.isArray(row.details)
        ? (row.details as Record<string, unknown>)
        : {},
    projectId: row.projectId,
    ipAddress: row.ipAddress,
    userAgent: row.userAgent,
  };
}
