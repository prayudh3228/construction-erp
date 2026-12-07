import { type DocumentSummary, formatFileSize } from '@erp/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Download, Trash2, Upload } from 'lucide-react';
import { useState } from 'react';
import { useSession } from '@/app/auth';
import { EmptyState, ErrorState, LoadingState } from '@/components/states';
import { Button } from '@/components/ui/button';
import { toast } from '@/components/ui/toaster';
import { documentKeys, documentsClient, invalidateDocuments } from '@/data/documents';
import { ConfirmDialog } from '../projects/common';
import { showInstant } from './common';
import { ErrorList } from '../settings/shared';
import { UploadDialog } from './UploadDialog';

/**
 * The papers attached to an intake: a short list with Upload (while the intake is open),
 * Download and Delete. Once the intake has become a project the papers live in the project's
 * "Tender and intake" folder, and this list is read-only.
 */
export function IntakePapers({
  intakeId,
  canUpload,
  locked,
}: {
  intakeId: string;
  canUpload: boolean;
  locked: boolean;
}) {
  const session = useSession();
  const queryClient = useQueryClient();
  const [uploading, setUploading] = useState(false);
  const [deleting, setDeleting] = useState<DocumentSummary | null>(null);
  const [actionError, setActionError] = useState<unknown>(null);

  const canView = session?.can('documents', 'view') ?? false;
  const canDelete = (session?.can('documents', 'delete') ?? false) && !locked;
  const params = { intakeId };
  const query = useQuery({
    queryKey: documentKeys.files(params),
    queryFn: () => documentsClient().list(params),
    enabled: canView,
  });

  const download = async (d: DocumentSummary) => {
    setActionError(null);
    try {
      await documentsClient().download(d.id, d.current.fileName);
    } catch (e) {
      setActionError(e);
    }
  };

  const papers = query.data ?? [];
  return (
    <section aria-label="Papers" className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base font-semibold">Papers</h2>
        {canUpload && !locked && (
          <Button variant="outline" size="sm" onClick={() => setUploading(true)}>
            <Upload aria-hidden />
            Upload paper
          </Button>
        )}
      </div>
      {locked && (
        <p className="text-sm text-muted-foreground">
          This intake has become a project, so its papers moved to the project&rsquo;s &ldquo;Tender
          and intake&rdquo; folder (project page, Documents tab).
        </p>
      )}
      {actionError ? <ErrorList error={actionError} /> : null}
      {!canView ? (
        <p className="text-sm text-muted-foreground">You do not have access to Documents.</p>
      ) : query.isPending ? (
        <LoadingState label="Loading papers…" rows={2} />
      ) : query.isError ? (
        <ErrorState
          title="Could not load the papers"
          description="Check your connection and try again."
          onRetry={() => void query.refetch()}
          retrying={query.isFetching}
        />
      ) : papers.length === 0 ? (
        !locked && (
          <EmptyState
            title="No papers yet"
            description={canUpload ? 'Upload the tender notice, drawings or letters.' : undefined}
          />
        )
      ) : (
        <ul className="divide-y divide-border rounded-lg border border-border">
          {papers.map((d) => (
            <li key={d.id} className="flex flex-wrap items-center gap-3 px-3 py-2 text-sm">
              <div className="min-w-0 flex-1">
                <p className="font-medium">{d.title}</p>
                <p className="text-muted-foreground">
                  <span className="break-all">{d.current.fileName}</span> ·{' '}
                  {formatFileSize(d.current.sizeBytes)} · {showInstant(d.current.uploadedAt)}
                </p>
              </div>
              <Button
                variant="ghost"
                size="sm"
                aria-label={`Download ${d.title}`}
                onClick={() => void download(d)}
              >
                <Download aria-hidden />
                Download
              </Button>
              {canDelete && (
                <Button
                  variant="ghost"
                  size="sm"
                  aria-label={`Delete ${d.title}`}
                  onClick={() => setDeleting(d)}
                >
                  <Trash2 aria-hidden />
                  Delete
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      {uploading && (
        <UploadDialog mode={{ kind: 'intake', intakeId }} onClose={() => setUploading(false)} />
      )}
      {deleting && (
        <ConfirmDialog
          title={`Delete ${deleting.title}?`}
          description="The paper is taken off this intake's list."
          confirmLabel="Delete paper"
          danger
          onClose={() => setDeleting(null)}
          run={async () => {
            await documentsClient().remove(deleting.id);
            await invalidateDocuments(queryClient);
            toast.success(`"${deleting.title}" deleted.`);
            setDeleting(null);
          }}
        />
      )}
    </section>
  );
}
