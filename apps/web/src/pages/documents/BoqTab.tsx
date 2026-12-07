import {
  BOQ_STATUS_LABELS,
  type BoqItemView,
  type BoqStatus,
  type BoqSummary,
  boqRevisionLabel,
} from '@erp/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, Copy, Download, FileSpreadsheet, ShieldAlert, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { useSession } from '@/app/auth';
import { EmptyState, ErrorState, LoadingState } from '@/components/states';
import { Badge, type BadgeTone } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { toast } from '@/components/ui/toaster';
import { boqClient, documentKeys, invalidateBoqs } from '@/data/documents';
import { ConfirmDialog } from '../projects/common';
import { showInstant } from './common';
import { ErrorList } from '../settings/shared';
import { BoqImportDialog } from './BoqImportDialog';
import { BoqLineDialog } from './BoqLineDialog';
import { BoqLinesTable } from './BoqLinesTable';
import { cn } from '@/lib/cn';

const STATUS_TONE: Record<BoqStatus, BadgeTone> = {
  draft: 'warning',
  approved: 'success',
  superseded: 'neutral',
};

type Confirm = 'approve' | 'revise' | 'delete';

/**
 * A project's BOQ: its revisions, and the lines of the one chosen. Rates and amounts are tender
 * pricing: only people who may see it get the Show rates switch, and the server records each look.
 */
export function BoqTab({ projectId }: { projectId: string }) {
  const session = useSession();
  const queryClient = useQueryClient();
  const doc = (a: 'create' | 'edit' | 'approve' | 'delete' | 'export') =>
    session?.can('documents', a) ?? false;
  const price = (a: 'view' | 'create' | 'edit' | 'export') =>
    session?.can('tender_pricing', a) ?? false;
  const canViewRates = price('view');

  const [selectedId, setSelectedId] = useState<string | null>(null);
  // Rates are shown for one revision at a time: choosing another one starts without them.
  const [ratesFor, setRatesFor] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);
  const [editing, setEditing] = useState<BoqItemView | null>(null);
  const [confirm, setConfirm] = useState<Confirm | null>(null);
  const [actionError, setActionError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  const list = useQuery({
    queryKey: documentKeys.boqs(projectId),
    queryFn: () => boqClient().list(projectId),
    enabled: session?.can('documents', 'view') ?? false,
  });
  const boqs = list.data ?? [];
  const selected = boqs.find((b) => b.id === selectedId) ?? boqs[0] ?? null;
  const showRates = selected !== null && ratesFor === selected.id;
  const rates = canViewRates && showRates;

  const detail = useQuery({
    queryKey: documentKeys.boq(selected?.id ?? '', rates),
    queryFn: () => boqClient().get(selected!.id, rates),
    enabled: selected !== null,
  });

  if (!session?.can('documents', 'view')) {
    return (
      <EmptyState
        icon={<ShieldAlert aria-hidden />}
        title="You do not have access to Documents"
        description="Ask an Admin if you need it."
      />
    );
  }
  if (list.isPending) return <LoadingState label="Loading BOQ…" rows={4} />;
  if (list.isError) {
    return (
      <ErrorState
        title="Could not load the BOQ"
        description="Check your connection and try again."
        onRetry={() => void list.refetch()}
        retrying={list.isFetching}
      />
    );
  }

  const hasDraft = boqs.some((b) => b.status === 'draft');
  const isDraft = selected?.status === 'draft';
  const label = selected ? boqRevisionLabel(selected.revision) : '';
  const nextLabel = boqRevisionLabel(Math.max(-1, ...boqs.map((b) => b.revision)) + 1);

  const exportCsv = async (withRates: boolean) => {
    if (!selected) return;
    setActionError(null);
    setBusy(true);
    try {
      await boqClient().exportCsv(selected.id, withRates);
    } catch (e) {
      setActionError(e);
    } finally {
      setBusy(false);
    }
  };

  const importButton = doc('create') ? (
    <Button onClick={() => setImporting(true)}>
      <FileSpreadsheet aria-hidden />
      Import from Excel
    </Button>
  ) : undefined;

  if (boqs.length === 0) {
    return (
      <div className="space-y-4">
        <EmptyState
          title="No BOQ yet"
          description={
            doc('create')
              ? 'Import the bill of quantities from Excel to start the first revision.'
              : 'No bill of quantities has been added to this project.'
          }
          action={importButton}
        />
        {importing && (
          <BoqImportDialog
            projectId={projectId}
            boqs={boqs}
            canImportRates={price('create')}
            onClose={() => setImporting(false)}
            onImported={(b) => setSelectedId(b.id)}
          />
        )}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        {importButton}
        {selected && isDraft && doc('approve') && (
          <Button variant="outline" onClick={() => setConfirm('approve')}>
            <Check aria-hidden />
            Approve {label}
          </Button>
        )}
        {selected && !isDraft && !hasDraft && doc('create') && (
          <Button variant="outline" onClick={() => setConfirm('revise')}>
            <Copy aria-hidden />
            New revision from {label}
          </Button>
        )}
        {selected && isDraft && doc('delete') && (
          <Button variant="outline" onClick={() => setConfirm('delete')}>
            <Trash2 aria-hidden />
            Delete draft {label}
          </Button>
        )}
        {selected && doc('export') && (
          <Button variant="outline" loading={busy} onClick={() => void exportCsv(false)}>
            <Download aria-hidden />
            Export CSV
          </Button>
        )}
        {selected && doc('export') && price('export') && (
          <Button variant="outline" loading={busy} onClick={() => void exportCsv(true)}>
            <Download aria-hidden />
            Export with rates
          </Button>
        )}
      </div>
      {actionError ? <ErrorList error={actionError} /> : null}

      <RevisionsTable boqs={boqs} selectedId={selected?.id ?? null} onSelect={setSelectedId} />

      {selected && (
        <section aria-label={`Lines of ${label}`} className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-base font-semibold">
              {label} · {selected.title}
            </h2>
            {canViewRates && (
              <div className="flex items-center gap-2">
                <Checkbox
                  id="boq-show-rates"
                  checked={showRates}
                  onCheckedChange={(c) => setRatesFor(c === true ? (selected?.id ?? null) : null)}
                />
                <label htmlFor="boq-show-rates" className="text-sm font-medium">
                  Show rates
                </label>
              </div>
            )}
          </div>
          {canViewRates && (
            <p className="text-xs text-muted-foreground">
              Rates and amounts are tender pricing. Each time you show them, it is recorded in the
              audit log.
            </p>
          )}
          {detail.isPending ? (
            <LoadingState label="Loading lines…" rows={4} />
          ) : detail.isError ? (
            <ErrorState
              title="Could not load the lines"
              description="Check your connection and try again."
              onRetry={() => void detail.refetch()}
              retrying={detail.isFetching}
            />
          ) : detail.data.items.length === 0 ? (
            <EmptyState title="This revision has no lines" />
          ) : (
            <BoqLinesTable
              items={detail.data.items}
              showRates={detail.data.ratesShown}
              {...(isDraft && doc('edit') ? { onEdit: setEditing } : {})}
            />
          )}
        </section>
      )}

      {importing && (
        <BoqImportDialog
          projectId={projectId}
          boqs={boqs}
          canImportRates={price('create')}
          onClose={() => setImporting(false)}
          onImported={(b) => setSelectedId(b.id)}
        />
      )}
      {editing && detail.data && (
        <BoqLineDialog
          boq={detail.data}
          projectId={projectId}
          item={editing}
          canEditRate={price('edit')}
          onClose={() => setEditing(null)}
        />
      )}
      {confirm === 'approve' && selected && (
        <ConfirmDialog
          title={`Approve ${label}?`}
          description={`${label} becomes the current BOQ and can no longer be changed. The approved revision it replaces is marked superseded.`}
          confirmLabel={`Approve ${label}`}
          onClose={() => setConfirm(null)}
          run={async () => {
            await boqClient().approve(selected.id, selected.updatedAt);
            await invalidateBoqs(queryClient);
            toast.success(`${label} approved. It is now the current BOQ.`);
            setConfirm(null);
          }}
        />
      )}
      {confirm === 'revise' && selected && (
        <ConfirmDialog
          title={`Start ${nextLabel} from ${label}?`}
          description={`A new draft, ${nextLabel}, is made as a copy of ${label}. You can then edit its lines or replace them from Excel, and approve it when it is ready.`}
          confirmLabel={`Start ${nextLabel}`}
          onClose={() => setConfirm(null)}
          run={async () => {
            const made = await boqClient().revise(selected.id);
            await invalidateBoqs(queryClient);
            setSelectedId(made.id);
            toast.success(`${boqRevisionLabel(made.revision)} started as a draft.`);
            setConfirm(null);
          }}
        />
      )}
      {confirm === 'delete' && selected && (
        <ConfirmDialog
          title={`Delete draft ${label}?`}
          description="The draft and its lines are removed. Approved revisions are not affected."
          confirmLabel="Delete draft"
          danger
          onClose={() => setConfirm(null)}
          run={async () => {
            await boqClient().remove(selected.id);
            setSelectedId(null);
            await invalidateBoqs(queryClient);
            toast.success(`Draft ${label} deleted.`);
            setConfirm(null);
          }}
        />
      )}
    </div>
  );
}

function RevisionsTable({
  boqs,
  selectedId,
  onSelect,
}: {
  boqs: BoqSummary[];
  selectedId: string | null;
  onSelect: (id: string) => void;
}) {
  return (
    <div
      className="overflow-x-auto rounded-lg border border-border"
      role="region"
      aria-label="BOQ revisions"
      tabIndex={0}
    >
      <table className="w-full text-left text-sm">
        <caption className="sr-only">BOQ revisions, newest first</caption>
        <thead className="bg-surface-muted text-muted-foreground">
          <tr>
            {['Revision', 'Title', 'Status', 'Items', 'Headings', 'Created by', 'Approved by'].map(
              (h) => (
                <th key={h} scope="col" className="px-3 py-2 font-medium">
                  {h}
                </th>
              ),
            )}
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {boqs.map((b) => {
            const label = boqRevisionLabel(b.revision);
            const selected = b.id === selectedId;
            return (
              <tr key={b.id} className={cn('align-top', selected && 'bg-accent/40')}>
                <td className="px-3 py-2">
                  <button
                    type="button"
                    aria-label={`Show ${label}`}
                    aria-current={selected ? 'true' : undefined}
                    onClick={() => onSelect(b.id)}
                    className="font-semibold text-primary underline-offset-4 hover:underline"
                  >
                    {label}
                  </button>
                </td>
                <td className="px-3 py-2">{b.title}</td>
                <td className="px-3 py-2">
                  <Badge tone={STATUS_TONE[b.status]}>{BOQ_STATUS_LABELS[b.status]}</Badge>
                </td>
                <td className="tabular px-3 py-2">{b.itemCount}</td>
                <td className="tabular px-3 py-2">{b.headingCount}</td>
                <td className="px-3 py-2">
                  {b.createdByName ?? '—'}
                  <span className="block text-xs text-muted-foreground">
                    {showInstant(b.createdAt)}
                  </span>
                </td>
                <td className="px-3 py-2">
                  {b.approvedByName ?? '—'}
                  {b.approvedAt && (
                    <span className="block text-xs text-muted-foreground">
                      {showInstant(b.approvedAt)}
                    </span>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
