import { type EstimateSummary, estimateVersionLabel } from '@erp/shared';
import { useQuery } from '@tanstack/react-query';
import { Plus, ShieldAlert } from 'lucide-react';
import { useState } from 'react';
import { useSession } from '@/app/auth';
import { Money } from '@/components/format';
import { EmptyState, ErrorState, LoadingState } from '@/components/states';
import { Button } from '@/components/ui/button';
import { estimateKeys, estimatesClient } from '@/data/estimates';
import { cn } from '@/lib/cn';
import { showInstant } from '../documents/common';
import { EstimateDetailView } from './EstimateDetailView';
import { NewVersionDialog } from './NewVersionDialog';
import { EstimateStatusBadge, paiseOf } from './common';

/** A project's cost estimate: its numbered versions, and the one chosen in full. */
export function EstimatesTab({ projectId }: { projectId: string }) {
  const session = useSession();
  const canView = session?.can('estimates', 'view') ?? false;
  const canCreate = session?.can('estimates', 'create') ?? false;
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  const list = useQuery({
    queryKey: estimateKeys.list(projectId),
    queryFn: () => estimatesClient().list(projectId),
    enabled: canView,
  });

  if (!canView) {
    return (
      <EmptyState
        icon={<ShieldAlert aria-hidden />}
        title="You do not have access to Estimates"
        description="Ask an Admin if you need it."
      />
    );
  }
  if (list.isPending) return <LoadingState label="Loading estimates…" rows={4} />;
  if (list.isError) {
    return (
      <ErrorState
        title="Could not load the estimates"
        description="Check your connection and try again."
        onRetry={() => void list.refetch()}
        retrying={list.isFetching}
      />
    );
  }

  const versions = list.data;
  const selected = versions.find((v) => v.id === selectedId) ?? versions[0] ?? null;
  const newButton = canCreate ? (
    <Button onClick={() => setCreating(true)}>
      <Plus aria-hidden />
      New version
    </Button>
  ) : undefined;
  const dialog = creating && (
    <NewVersionDialog
      projectId={projectId}
      versions={versions}
      onClose={() => setCreating(false)}
      onCreated={(made) => setSelectedId(made.id)}
    />
  );

  if (versions.length === 0) {
    return (
      <div className="space-y-4">
        <EmptyState
          title="No estimate yet"
          description={
            canCreate
              ? 'Start the first version blank or from the approved BOQ. Once approved, it becomes the project budget.'
              : 'No cost estimate has been prepared for this project.'
          }
          action={newButton}
        />
        {dialog}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {newButton && <div className="flex flex-wrap items-center gap-2">{newButton}</div>}
      <VersionsTable
        versions={versions}
        selectedId={selected?.id ?? null}
        onSelect={setSelectedId}
      />
      {selected && (
        <EstimateDetailView
          key={selected.id}
          estimateId={selected.id}
          onGone={() => setSelectedId(null)}
        />
      )}
      {dialog}
    </div>
  );
}

function VersionsTable({
  versions,
  selectedId,
  onSelect,
}: {
  versions: EstimateSummary[];
  selectedId: string | null;
  onSelect: (id: string) => void;
}) {
  const heads = ['Version', 'Title', 'Status', 'Total', 'Lines', 'Started from', 'Dates'];
  return (
    <div
      className="overflow-x-auto rounded-lg border border-border"
      role="region"
      aria-label="Estimate versions"
      tabIndex={0}
    >
      <table className="w-full text-left text-sm">
        <caption className="sr-only">Estimate versions, newest first</caption>
        <thead className="bg-surface-muted text-muted-foreground">
          <tr>
            {heads.map((h) => (
              <th
                key={h}
                scope="col"
                className={cn(
                  'px-3 py-2 font-medium',
                  (h === 'Total' || h === 'Lines') && 'text-right',
                )}
              >
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {versions.map((v) => {
            const label = estimateVersionLabel(v.version);
            const selected = v.id === selectedId;
            return (
              <tr key={v.id} className={cn('align-top', selected && 'bg-accent/40')}>
                <td className="px-3 py-2">
                  <button
                    type="button"
                    aria-label={`Show ${label}`}
                    aria-current={selected ? 'true' : undefined}
                    onClick={() => onSelect(v.id)}
                    className="font-semibold text-primary underline-offset-4 hover:underline"
                  >
                    {label}
                  </button>
                </td>
                <td className="px-3 py-2">{v.title}</td>
                <td className="px-3 py-2">
                  <EstimateStatusBadge status={v.status} />
                </td>
                <td className="px-3 py-2 text-right">
                  <Money value={paiseOf(v.total)} />
                </td>
                <td className="tabular px-3 py-2 text-right">{v.lineCount}</td>
                <td className="px-3 py-2">{v.sourceLabel}</td>
                <td className="px-3 py-2 text-xs text-muted-foreground">
                  <span className="block">Created {showInstant(v.createdAt)}</span>
                  {v.submittedAt && (
                    <span className="block">Submitted {showInstant(v.submittedAt)}</span>
                  )}
                  {v.approvedAt && (
                    <span className="block">Approved {showInstant(v.approvedAt)}</span>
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
