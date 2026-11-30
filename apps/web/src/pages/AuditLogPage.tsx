import {
  AUDIT_ACTIONS,
  AUDIT_ACTION_LABELS,
  AUDIT_AREAS,
  type AuditAction,
  type AuditArea,
  type AuditEventView,
  INDIA_TIME_ZONE,
  MODULES,
  auditQuerySchema,
} from '@erp/shared';
import { useInfiniteQuery } from '@tanstack/react-query';
import { Download, ScrollText, ShieldAlert } from 'lucide-react';
import { type FormEvent, useMemo, useState } from 'react';
import { useSession } from '@/app/auth';
import { usePageTitle } from '@/app/page-title';
import { PageHeader } from '@/components/page-header';
import { EmptyState, ErrorState, LoadingState } from '@/components/states';
import { Badge, type BadgeTone } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { FormField } from '@/components/ui/form-field';
import { Input, NativeSelect } from '@/components/ui/input';
import { auditClient, type AuditFilters } from '@/data/audit';
import { ErrorList } from './settings/shared';

const PAGE_SIZE = 50;

const AREA_LABELS: Record<string, string> = {
  auth: 'Sign-in',
  ...Object.fromEntries(MODULES.map((m) => [m.key, m.label])),
};
const areaLabel = (area: string) => AREA_LABELS[area] ?? area;

const ACTION_TONE: Record<AuditAction, BadgeTone> = {
  view: 'neutral',
  create: 'success',
  edit: 'info',
  approve: 'success',
  delete: 'danger',
  export: 'warning',
  sign_in: 'neutral',
  sign_in_failed: 'danger',
  sign_out: 'neutral',
  security: 'warning',
};

const whenFormat = new Intl.DateTimeFormat('en-GB', {
  timeZone: INDIA_TIME_ZONE,
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

/** "30-11-2026 14:05", India time, from an ISO instant. */
function formatWhen(iso: string): string {
  const parts = Object.fromEntries(
    whenFormat.formatToParts(new Date(iso)).map((p) => [p.type, p.value]),
  );
  return `${parts.day}-${parts.month}-${parts.year} ${parts.hour}:${parts.minute}`;
}

const who = (e: AuditEventView) => e.actor.name ?? e.actor.username ?? 'System';

interface Draft {
  from: string;
  to: string;
  action: string;
  area: string;
  q: string;
}
const EMPTY: Draft = { from: '', to: '', action: '', area: '', q: '' };

function toFilters(d: Draft): AuditFilters {
  return {
    ...(d.from ? { from: d.from } : {}),
    ...(d.to ? { to: d.to } : {}),
    ...(d.action ? { action: d.action as AuditAction } : {}),
    ...(d.area ? { area: d.area as AuditArea } : {}),
    ...(d.q.trim() ? { q: d.q.trim() } : {}),
  };
}

/** Audit log (audit_log:view): who did what and when. Newest first, older pages on request. */
export function AuditLogPage() {
  usePageTitle('Audit log');
  const session = useSession();
  const canView = session?.can('audit_log', 'view') ?? false;
  const canExport = session?.can('audit_log', 'export') ?? false;
  const [draft, setDraft] = useState<Draft>(EMPTY);
  const [applied, setApplied] = useState<AuditFilters>({});
  const [dateError, setDateError] = useState<string | undefined>();
  const [selected, setSelected] = useState<AuditEventView | null>(null);
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState<unknown>(null);

  const query = useInfiniteQuery({
    queryKey: ['admin', 'audit', applied],
    queryFn: ({ pageParam }) =>
      auditClient().list({
        ...applied,
        limit: PAGE_SIZE,
        ...(pageParam ? { before: pageParam } : {}),
      }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    enabled: canView,
    retry: false,
  });
  const events = useMemo(() => query.data?.pages.flatMap((p) => p.events) ?? [], [query.data]);

  if (!session) return null;
  if (!canView) {
    return (
      <div className="space-y-6">
        <PageHeader title="Audit log" />
        <EmptyState
          icon={<ShieldAlert aria-hidden />}
          title="You do not have access to the Audit log"
          description="Ask an Admin if you need it."
        />
      </div>
    );
  }

  const apply = (e: FormEvent) => {
    e.preventDefault();
    const filters = toFilters(draft);
    const check = auditQuerySchema.safeParse(filters);
    if (!check.success) {
      setDateError(check.error.issues[0]?.message);
      return;
    }
    setDateError(undefined);
    setApplied(filters);
  };

  const clear = () => {
    setDraft(EMPTY);
    setDateError(undefined);
    setApplied({});
  };

  const runExport = async () => {
    setExporting(true);
    setExportError(null);
    try {
      await auditClient().exportCsv(applied);
    } catch (e) {
      setExportError(e);
    } finally {
      setExporting(false);
    }
  };

  const set = (key: keyof Draft) => (e: { target: { value: string } }) =>
    setDraft((d) => ({ ...d, [key]: e.target.value }));

  return (
    <div className="space-y-6">
      <PageHeader
        title="Audit log"
        description="Who viewed, created, changed, approved or exported what, and when. Entries cannot be changed or deleted."
        actions={
          canExport && (
            <Button variant="outline" onClick={() => void runExport()} loading={exporting}>
              {!exporting && <Download aria-hidden />}
              Export CSV
            </Button>
          )
        }
      />
      {exportError ? <ErrorList error={exportError} /> : null}

      <form
        noValidate
        onSubmit={apply}
        aria-label="Filter the audit log"
        className="grid items-start gap-4 rounded-xl border border-border bg-surface p-4 sm:grid-cols-2 lg:grid-cols-6"
      >
        <FormField label="From">
          <Input type="date" value={draft.from} onChange={set('from')} />
        </FormField>
        <FormField label="To" error={dateError}>
          <Input type="date" value={draft.to} onChange={set('to')} />
        </FormField>
        <FormField label="Action">
          <NativeSelect value={draft.action} onChange={set('action')}>
            <option value="">All actions</option>
            {AUDIT_ACTIONS.map((a) => (
              <option key={a} value={a}>
                {AUDIT_ACTION_LABELS[a]}
              </option>
            ))}
          </NativeSelect>
        </FormField>
        <FormField label="Area">
          <NativeSelect value={draft.area} onChange={set('area')}>
            <option value="">All areas</option>
            {AUDIT_AREAS.map((a) => (
              <option key={a} value={a}>
                {areaLabel(a)}
              </option>
            ))}
          </NativeSelect>
        </FormField>
        <FormField label="Search">
          <Input
            type="search"
            value={draft.q}
            onChange={set('q')}
            placeholder="Person, item or words in the summary"
          />
        </FormField>
        <div className="flex gap-2 sm:pt-[1.625rem]">
          <Button type="submit">Apply filters</Button>
          <Button variant="ghost" onClick={clear}>
            Clear
          </Button>
        </div>
      </form>

      {query.isPending ? (
        <LoadingState label="Loading the audit log…" rows={6} />
      ) : query.isError && !query.data ? (
        <ErrorState
          title="Could not load the audit log"
          description="Check your connection and try again."
          onRetry={() => void query.refetch()}
          retrying={query.isFetching}
        />
      ) : events.length === 0 ? (
        <EmptyState
          icon={<ScrollText aria-hidden />}
          title="No entries found"
          description={
            Object.keys(applied).length > 0
              ? 'Nothing matches these filters. Try a wider date range or clear the filters.'
              : 'Activity is recorded here as people use the system.'
          }
        />
      ) : (
        <div className="space-y-4">
          <div className="overflow-x-auto rounded-xl border border-border">
            <table aria-label="Audit log" className="w-full text-left text-sm">
              <thead className="bg-surface-muted text-xs text-muted-foreground">
                <tr>
                  {['When (India time)', 'Who', 'Event', 'Item', 'Summary'].map((h) => (
                    <th key={h} scope="col" className="px-3 py-2 font-medium">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {events.map((e) => (
                  <tr
                    key={e.id}
                    onClick={() => setSelected(e)}
                    className="cursor-pointer border-t border-border align-top hover:bg-surface-muted"
                  >
                    <td className="tabular px-3 py-2 whitespace-nowrap">
                      <button
                        type="button"
                        className="rounded-sm underline-offset-4 hover:underline"
                        aria-label={`Details: ${e.eventLabel}, ${formatWhen(e.occurredAt)}`}
                        onClick={(ev) => {
                          ev.stopPropagation();
                          setSelected(e);
                        }}
                      >
                        {formatWhen(e.occurredAt)}
                      </button>
                    </td>
                    <td className="px-3 py-2">{who(e)}</td>
                    <td className="px-3 py-2">
                      <Badge tone={ACTION_TONE[e.action]} className="mr-2">
                        {AUDIT_ACTION_LABELS[e.action]}
                      </Badge>
                      {e.eventLabel}
                    </td>
                    <td className="px-3 py-2">{e.entityLabel ?? e.entityId ?? '—'}</td>
                    <td className="px-3 py-2 text-muted-foreground">{e.summary}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="flex items-center gap-3">
            {query.hasNextPage ? (
              <Button
                variant="outline"
                loading={query.isFetchingNextPage}
                onClick={() => void query.fetchNextPage()}
              >
                Load older
              </Button>
            ) : (
              <p className="text-sm text-muted-foreground">This is the oldest entry.</p>
            )}
            <p className="text-sm text-muted-foreground" aria-live="polite">
              Showing {events.length} {events.length === 1 ? 'entry' : 'entries'}.
            </p>
          </div>
          {query.isFetchNextPageError && <ErrorList error={query.error} />}
        </div>
      )}

      {selected && <EventSheet event={selected} onClose={() => setSelected(null)} />}
    </div>
  );
}

/** Readable text for a value from the audit trail (empty, text, list, or structured data). */
function ValueText({ value }: { value: unknown }) {
  if (value === null || value === undefined || value === '') {
    return <span className="text-muted-foreground italic">(empty)</span>;
  }
  if (typeof value === 'string') return <span className="break-words">{value}</span>;
  if (typeof value === 'number' || typeof value === 'boolean') return <span>{String(value)}</span>;
  if (Array.isArray(value) && value.every((v) => v === null || typeof v !== 'object')) {
    return value.length === 0 ? (
      <span className="text-muted-foreground italic">(empty list)</span>
    ) : (
      <span className="break-words">{value.map(String).join(', ')}</span>
    );
  }
  return (
    <pre className="max-w-full overflow-x-auto rounded-md bg-surface-muted p-2 text-xs whitespace-pre-wrap">
      {JSON.stringify(value, null, 2)}
    </pre>
  );
}

function EventSheet({ event: e, onClose }: { event: AuditEventView; onClose: () => void }) {
  const rows: [string, React.ReactNode][] = [
    ['When', `${formatWhen(e.occurredAt)} (India time)`],
    [
      'Who',
      [
        who(e),
        e.actor.username && e.actor.name ? `(${e.actor.username})` : '',
        e.actor.role ? `· ${e.actor.role}` : '',
      ]
        .filter(Boolean)
        .join(' '),
    ],
    ['Event', `${e.eventLabel} (${e.event})`],
    ['Action', AUDIT_ACTION_LABELS[e.action]],
    ['Area', areaLabel(e.area)],
    [
      'Item',
      e.entityType || e.entityLabel || e.entityId
        ? [e.entityType, e.entityLabel ?? e.entityId].filter(Boolean).join(': ')
        : '—',
    ],
    ['Summary', e.summary],
    ['Network address', e.ipAddress ?? '—'],
    ['Device', e.userAgent ?? '—'],
  ];
  const details = Object.entries(e.details);
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="top-0 right-0 left-auto h-full max-w-xl translate-x-0 translate-y-0 content-start overflow-y-auto rounded-none">
        <DialogTitle>{e.eventLabel}</DialogTitle>
        <DialogDescription>Audit entry. It cannot be changed.</DialogDescription>
        <dl className="grid gap-3 text-sm">
          {rows.map(([k, v]) => (
            <div key={k} className="grid gap-0.5">
              <dt className="text-xs font-medium text-muted-foreground">{k}</dt>
              <dd className="break-words">{v}</dd>
            </div>
          ))}
        </dl>
        <section aria-labelledby="audit-changes" className="space-y-2">
          <h3 id="audit-changes" className="text-sm font-semibold">
            Changes
          </h3>
          {e.changes.length === 0 ? (
            <p className="text-sm text-muted-foreground">No field changes recorded.</p>
          ) : (
            <ul className="space-y-2">
              {e.changes.map((c) => (
                <li key={c.field} className="rounded-md border border-border p-2 text-sm">
                  <p className="font-medium">{c.field}</p>
                  <p className="flex flex-wrap items-start gap-x-2 gap-y-1">
                    <ValueText value={c.from} />
                    <span aria-label="changed to">→</span>
                    <ValueText value={c.to} />
                  </p>
                </li>
              ))}
            </ul>
          )}
        </section>
        {details.length > 0 && (
          <section aria-labelledby="audit-details" className="space-y-2">
            <h3 id="audit-details" className="text-sm font-semibold">
              More details
            </h3>
            <dl className="grid gap-2 text-sm">
              {details.map(([k, v]) => (
                <div key={k} className="grid gap-0.5">
                  <dt className="text-xs font-medium text-muted-foreground">{k}</dt>
                  <dd>
                    <ValueText value={v} />
                  </dd>
                </div>
              ))}
            </dl>
          </section>
        )}
      </DialogContent>
    </Dialog>
  );
}
