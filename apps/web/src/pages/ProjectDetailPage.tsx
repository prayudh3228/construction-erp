import { PROJECT_ERROR_CODES } from '@erp/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useParams, useSearch } from '@tanstack/react-router';
import { ArrowLeft, SearchX, ShieldAlert, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { isApiError } from '@/api/client';
import { useSession } from '@/app/auth';
import { usePageTitle } from '@/app/page-title';
import { PageHeader } from '@/components/page-header';
import { EmptyState, ErrorState, LoadingState } from '@/components/states';
import { Button } from '@/components/ui/button';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { toast } from '@/components/ui/toaster';
import {
  invalidateProjectData,
  projectMasterClient,
  projectMasterKeys,
} from '@/data/project-master';
import { BoqTab } from './documents/BoqTab';
import { BudgetTab } from './estimates/BudgetTab';
import { EstimatesTab } from './estimates/EstimatesTab';
import { DocumentsTab } from './documents/DocumentsTab';
import { ScheduleTab } from './schedule/ScheduleTab';
import { BlocksTab } from './projects/BlocksTab';
import { CostCodesPanel } from './projects/CostCodesPanel';
import { DetailsTab } from './projects/DetailsTab';
import { StatusTab } from './projects/StatusTab';
import { ConfirmDialog, StatusBadge, TypeBadge } from './projects/common';

const BackLink = () => (
  <Link
    to="/projects"
    className="inline-flex items-center gap-1 text-sm text-primary underline-offset-4 hover:underline [&_svg]:size-4"
  >
    <ArrowLeft aria-hidden />
    Project master
  </Link>
);

/** One project: details, status, blocks and cost codes. 404 from the API shows a not-found state. */
export function ProjectDetailPage() {
  const { projectId } = useParams({ strict: false }) as { projectId?: string };
  const session = useSession();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [deleting, setDeleting] = useState(false);
  const canView = session?.can('projects', 'view') ?? false;
  const id = projectId ?? '';
  // `?tab=budget` opens a tab straight from a link; the estimate tabs need estimates:view.
  const { tab: tabParam } = useSearch({ strict: false }) as { tab?: string };

  const query = useQuery({
    queryKey: projectMasterKeys.project(id),
    queryFn: () => projectMasterClient().get(id),
    enabled: canView && id !== '',
    // A missing project will not appear by retrying.
    retry: (count, e) => !(isApiError(e) && e.status === 404) && count < 1,
  });
  const project = query.data;
  usePageTitle(project ? `${project.code} · ${project.name}` : 'Project');

  const reload = useMutation({
    mutationFn: () => query.refetch(),
  });

  if (!session) return null;
  if (!canView) {
    return (
      <div className="space-y-6">
        <PageHeader title="Project" />
        <EmptyState
          icon={<ShieldAlert aria-hidden />}
          title="You do not have access to the Project master"
          description="Ask an Admin if you need it."
        />
      </div>
    );
  }

  if (query.isPending) {
    return (
      <div className="space-y-6">
        <BackLink />
        <LoadingState label="Loading project…" rows={4} />
      </div>
    );
  }
  if (query.isError && !query.data) {
    const notFound =
      isApiError(query.error) &&
      (query.error.status === 404 || query.error.code === PROJECT_ERROR_CODES.notFound);
    return (
      <div className="space-y-6">
        <BackLink />
        {notFound ? (
          <EmptyState
            icon={<SearchX aria-hidden />}
            title="Project not found"
            description="There is no such project, or it is not assigned to you."
            action={
              <Button asChild variant="outline">
                <Link to="/projects">Back to the Project master</Link>
              </Button>
            }
          />
        ) : (
          <ErrorState
            title="Could not load the project"
            description="Check your connection and try again."
            onRetry={() => void query.refetch()}
            retrying={query.isFetching}
          />
        )}
      </div>
    );
  }

  const canDelete = session.can('projects', 'delete') && query.data.status === 'planned';
  const p = query.data;
  const onReload = () => reload.mutateAsync();
  const canEstimates = session.can('estimates', 'view');
  const canSchedule = session.can('schedule', 'view');
  const tabs = [
    'details',
    'status',
    'blocks',
    'cost-codes',
    'documents',
    'boq',
    ...(canEstimates ? ['estimates', 'budget'] : []),
    ...(canSchedule ? ['schedule'] : []),
  ];
  const tab = tabParam !== undefined && tabs.includes(tabParam) ? tabParam : 'details';

  return (
    <div className="space-y-6">
      <BackLink />
      <PageHeader
        title={p.name}
        eyebrow={
          <span className="flex flex-wrap items-center gap-2">
            <span className="tabular">{p.code}</span>
            <TypeBadge type={p.type} />
            <StatusBadge status={p.status} />
          </span>
        }
        actions={
          canDelete && (
            <Button variant="outline" onClick={() => setDeleting(true)}>
              <Trash2 aria-hidden />
              Delete project
            </Button>
          )
        }
      />
      <Tabs
        value={tab}
        onValueChange={(next) =>
          void navigate({
            to: '.',
            search: (prev: Record<string, unknown>) => ({ ...prev, tab: next }),
            replace: true,
          })
        }
      >
        <TabsList aria-label="Project sections">
          <TabsTrigger value="details">Details</TabsTrigger>
          <TabsTrigger value="status">Status</TabsTrigger>
          <TabsTrigger value="blocks">Blocks</TabsTrigger>
          <TabsTrigger value="cost-codes">Cost codes</TabsTrigger>
          <TabsTrigger value="documents">Documents</TabsTrigger>
          <TabsTrigger value="boq">BOQ</TabsTrigger>
          {canEstimates && <TabsTrigger value="estimates">Estimates</TabsTrigger>}
          {canEstimates && <TabsTrigger value="budget">Budget</TabsTrigger>}
          {canSchedule && <TabsTrigger value="schedule">Schedule</TabsTrigger>}
        </TabsList>
        <TabsContent value="details">
          <DetailsTab
            project={p}
            canEdit={session.can('projects', 'edit')}
            onReload={onReload}
            reloading={reload.isPending}
          />
        </TabsContent>
        <TabsContent value="status">
          <StatusTab
            project={p}
            canChange={session.can('projects', 'approve')}
            onReload={onReload}
            reloading={reload.isPending}
          />
        </TabsContent>
        <TabsContent value="blocks">
          <BlocksTab projectId={p.id} canEdit={session.can('projects', 'edit')} />
        </TabsContent>
        <TabsContent value="cost-codes">
          {session.can('cost_codes', 'view') ? (
            <CostCodesPanel projectId={p.id} />
          ) : (
            <EmptyState
              icon={<ShieldAlert aria-hidden />}
              title="You do not have access to Cost codes"
              description="Ask an Admin if you need it."
            />
          )}
        </TabsContent>
        <TabsContent value="documents">
          <DocumentsTab projectId={p.id} />
        </TabsContent>
        <TabsContent value="boq">
          <BoqTab projectId={p.id} />
        </TabsContent>
        {canEstimates && (
          <TabsContent value="estimates">
            <EstimatesTab projectId={p.id} />
          </TabsContent>
        )}
        {canEstimates && (
          <TabsContent value="budget">
            <BudgetTab projectId={p.id} />
          </TabsContent>
        )}
        {canSchedule && (
          <TabsContent value="schedule">
            <ScheduleTab projectId={p.id} />
          </TabsContent>
        )}
      </Tabs>
      {deleting && (
        <ConfirmDialog
          title={`Delete project ${p.code}?`}
          description="Only a planned project can be deleted. Its blocks and project cost codes go with it. This cannot be undone."
          confirmLabel="Delete project"
          danger
          onClose={() => setDeleting(false)}
          run={async () => {
            await projectMasterClient().remove(p.id);
            toast.success(`Project ${p.code} deleted.`);
            setDeleting(false);
            // Leave the page first, so it does not refetch the deleted project and flash "not found".
            await navigate({ to: '/projects' });
            queryClient.removeQueries({ queryKey: projectMasterKeys.project(p.id) });
            await invalidateProjectData(queryClient);
          }}
        />
      )}
    </div>
  );
}
