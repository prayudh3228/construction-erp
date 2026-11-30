import { type AuditEventView, type AuditPage, auditEventLabel } from '@erp/shared';
import { vi } from 'vitest';
import { type AuditClient, type AuditListQuery, setAuditClient } from '@/data/audit';

/** Builds an audit event with sensible defaults; override what the test is about. */
export function auditEvent(n: number, over: Partial<AuditEventView> = {}): AuditEventView {
  const event = over.event ?? 'user.updated';
  return {
    id: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
    // Newest first when n counts down; 08:30 UTC is 14:00 in India.
    occurredAt: `2026-11-${String(Math.max(1, 30 - n)).padStart(2, '0')}T08:30:00.000Z`,
    event,
    eventLabel: auditEventLabel(event),
    action: 'edit',
    area: 'users',
    actor: { id: 'a1', username: 'demo.admin', name: 'Demo Admin', role: 'admin' },
    entityType: 'user',
    entityId: `user-${n}`,
    entityLabel: `Asha Rao ${n}`,
    summary: `Changed Asha Rao ${n}`,
    changes: [],
    details: {},
    projectId: null,
    ipAddress: '203.0.113.7',
    userAgent: 'Mozilla/5.0 (test)',
    ...over,
  };
}

/** In-memory audit log with the API's paging: newest first, `before` is the cursor. */
export class FakeAudit implements AuditClient {
  events: AuditEventView[] = [];

  list = vi.fn(async (query: AuditListQuery): Promise<AuditPage> => {
    const limit = query.limit ?? 50;
    const matches = this.events.filter(
      (e) =>
        (!query.action || e.action === query.action) &&
        (!query.area || e.area === query.area) &&
        (!query.q ||
          `${e.summary} ${e.entityLabel ?? ''}`.toLowerCase().includes(query.q.toLowerCase())),
    );
    const start = query.before ? matches.findIndex((e) => e.id === query.before) + 1 : 0;
    const events = matches.slice(start, start + limit);
    const more = start + limit < matches.length;
    return { events, nextCursor: more ? (events[events.length - 1]?.id ?? null) : null };
  });

  exportCsv = vi.fn(async () => {});
}

export let fakeAudit = new FakeAudit();

export function resetFakeAudit(): void {
  fakeAudit = new FakeAudit();
  setAuditClient(fakeAudit);
}
