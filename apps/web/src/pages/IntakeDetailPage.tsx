import { INTAKE_ERROR_CODES } from '@erp/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useParams } from '@tanstack/react-router';
import { ArrowLeft, FolderPlus, Info, SearchX, ShieldAlert, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { isApiError } from '@/api/client';
import { useSession } from '@/app/auth';
import { usePageTitle } from '@/app/page-title';
import { PageHeader } from '@/components/page-header';
import { EmptyState, ErrorState, LoadingState } from '@/components/states';
import { Button } from '@/components/ui/button';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { toast } from '@/components/ui/toaster';
import { documentKeys, intakesClient, invalidateIntakes } from '@/data/documents';
import { IntakePapers } from '@/pages/documents/IntakePapers';
import { DecisionPanel } from './intakes/DecisionPanel';
import { DetailsTab } from './intakes/DetailsTab';
import { MakeProjectDialog } from './intakes/MakeProjectDialog';
import { IntakeStatusBadge } from './intakes/common';
import { ConfirmDialog, TypeBadge } from './projects/common';

const BackLink = () => (
  <Link
    to="/intakes"
    className="inline-flex items-center gap-1 text-sm text-primary underline-offset-4 hover:underline [&_svg]:size-4"
  >
    <ArrowLeft aria-hidden />
    Project intake
  </Link>
);

/** One intake: details, the decision, the papers, and making it a project. */
export function IntakeDetailPage() {
  const { intakeId } = useParams({ strict: false }) as { intakeId?: string };
  const session = useSession();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [dialog, setDialog] = useState<'project' | 'delete' | null>(null);
  const canView = session?.can('documents', 'view') ?? false;
  const id = intakeId ?? '';

  const query = useQuery({
    queryKey: documentKeys.intake(id),
    queryFn: () => intakesClient().get(id),
    enabled: canView && id !== '',
    retry: (count, e) => !(isApiError(e) && e.status === 404) && count < 1,
  });
  const intake = query.data;
  usePageTitle(intake ? intake.number : 'Intake');
  const reload = useMutation({ mutationFn: () => query.refetch() });

  if (!session) return null;
  if (!canView) {
    return (
      <div className="space-y-6">
        <PageHeader title="Intake" />
        <EmptyState
          icon={<ShieldAlert aria-hidden />}
          title="You do not have access to Project intake"
          description="Ask an Admin if you need it."
        />
      </div>
    );
  }
  if (query.isPending) {
    return (
      <div className="space-y-6">
        <BackLink />
        <LoadingState label="Loading intake…" rows={4} />
      </div>
    );
  }
  if (query.isError && !query.data) {
    const notFound =
      isApiError(query.error) &&
      (query.error.status === 404 || query.error.code === INTAKE_ERROR_CODES.notFound);
    return (
      <div className="space-y-6">
        <BackLink />
        {notFound ? (
          <EmptyState
            icon={<SearchX aria-hidden />}
            title="Intake not found"
            description="There is no such intake."
            action={
              <Button asChild variant="outline">
                <Link to="/intakes">Back to Project intake</Link>
              </Button>
            }
          />
        ) : (
          <ErrorState
            title="Could not load the intake"
            description="Check your connection and try again."
            onRetry={() => void query.refetch()}
            retrying={query.isFetching}
          />
        )}
      </div>
    );
  }

  const i = query.data;
  const canEdit = session.can('documents', 'edit');
  const canDelete =
    session.can('documents', 'delete') && (i.status === 'open' || i.status === 'declined');
  const canMakeProject = i.status === 'approved' && canEdit && session.can('projects', 'create');
  const reloadNow = () => void reload.mutateAsync();

  return (
    <div className="space-y-6">
      <BackLink />
      <PageHeader
        title={i.title}
        eyebrow={
          <span className="flex flex-wrap items-center gap-2">
            <span className="tabular">{i.number}</span>
            <TypeBadge type={i.type} />
            <IntakeStatusBadge status={i.status} />
          </span>
        }
        actions={
          <div className="flex flex-wrap gap-2">
            {canMakeProject && (
              <Button onClick={() => setDialog('project')}>
                <FolderPlus aria-hidden />
                Make project
              </Button>
            )}
            {canDelete && (
              <Button variant="outline" onClick={() => setDialog('delete')}>
                <Trash2 aria-hidden />
                Delete intake
              </Button>
            )}
          </div>
        }
      />
      {i.status === 'converted' && i.projectId && (
        <div
          role="status"
          className="flex gap-2 rounded-md border border-info/20 bg-info-subtle p-3 text-sm text-info-foreground"
        >
          <Info className="mt-0.5 size-4 shrink-0" aria-hidden />
          <p>
            Made into project{' '}
            <Link
              to="/projects/$projectId"
              params={{ projectId: i.projectId }}
              className="font-medium underline underline-offset-4 hover:no-underline"
            >
              {i.projectCode}
            </Link>
            . This intake is read-only now.
          </p>
        </div>
      )}
      <DecisionPanel
        intake={i}
        canApprove={session.can('documents', 'approve')}
        onReload={reloadNow}
        reloading={reload.isPending}
      />
      <Tabs defaultValue="details">
        <TabsList aria-label="Intake sections">
          <TabsTrigger value="details">Details</TabsTrigger>
          <TabsTrigger value="papers">Papers</TabsTrigger>
        </TabsList>
        <TabsContent value="details">
          <DetailsTab
            intake={i}
            canEdit={canEdit}
            onReload={() => reload.mutateAsync()}
            reloading={reload.isPending}
          />
        </TabsContent>
        <TabsContent value="papers">
          <IntakePapers
            intakeId={i.id}
            canUpload={session.can('documents', 'create')}
            locked={i.status === 'converted'}
          />
        </TabsContent>
      </Tabs>
      {dialog === 'project' && (
        <MakeProjectDialog
          intake={i}
          onClose={() => setDialog(null)}
          onReload={() => {
            setDialog(null);
            reloadNow();
          }}
          reloading={reload.isPending}
        />
      )}
      {dialog === 'delete' && (
        <ConfirmDialog
          title={`Delete intake ${i.number}?`}
          description="The intake and its papers are removed. This cannot be undone."
          confirmLabel="Delete intake"
          danger
          onClose={() => setDialog(null)}
          run={async () => {
            await intakesClient().remove(i.id);
            toast.success(`Intake ${i.number} deleted.`);
            setDialog(null);
            await navigate({ to: '/intakes' });
            queryClient.removeQueries({ queryKey: documentKeys.intake(i.id) });
            await invalidateIntakes(queryClient);
          }}
        />
      )}
    </div>
  );
}
