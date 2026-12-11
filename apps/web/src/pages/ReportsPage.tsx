import { usePageTitle } from '@/app/page-title';
import { useProjectScope } from '@/app/shell/use-project-scope';
import { PageHeader } from '@/components/page-header';
import { ErrorState, LoadingState } from '@/components/states';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { useDashboardOverview } from '@/data/reports';
const labels = [
  ['projectCount', 'Projects'],
  ['activeProjects', 'Active projects'],
  ['overdueTasks', 'Overdue schedule tasks'],
  ['openCompliance', 'Open quality, safety and legal items'],
  ['pendingOrders', 'Purchase orders awaiting action'],
  ['pendingBills', 'Bills awaiting action'],
  ['closeoutsAwaitingReview', 'Closeouts awaiting review'],
] as const;
export function ReportsPage() {
  usePageTitle('Dashboards and reports');
  const { scope } = useProjectScope();
  const projectId = scope.kind === 'project' ? scope.projectId : undefined;
  const q = useDashboardOverview(projectId);
  return (
    <div className="space-y-6">
      <PageHeader
        title="Dashboards and reports"
        description="Live operational counts from projects you are assigned to. These are current workflow counts, not financial statements."
      />
      {q.isPending ? (
        <LoadingState label="Loading dashboard…" />
      ) : q.isError || !q.data ? (
        <ErrorState title="Could not load dashboard" description="Refresh and try again." />
      ) : (
        <>
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            {labels.map(([key, label]) => (
              <Card key={key}>
                <CardHeader>
                  <CardTitle className="text-sm font-medium">{label}</CardTitle>
                </CardHeader>
                <CardContent className="text-3xl font-semibold tabular-nums">
                  {q.data[key]}
                </CardContent>
              </Card>
            ))}
          </div>
          <Card>
            <CardHeader>
              <CardTitle>Project status and open work</CardTitle>
            </CardHeader>
            <CardContent className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b text-left">
                    <th className="p-2">Project</th>
                    <th className="p-2">Status</th>
                    <th className="p-2">Overdue tasks</th>
                    <th className="p-2">Open compliance</th>
                    <th className="p-2">POs</th>
                    <th className="p-2">Bills</th>
                    <th className="p-2">Closeout</th>
                  </tr>
                </thead>
                <tbody>
                  {q.data.projects.map((p) => (
                    <tr className="border-b" key={p.id}>
                      <td className="p-2">
                        {p.code} — {p.name}
                      </td>
                      <td className="p-2">{p.status.replace('_', ' ')}</td>
                      <td className="p-2">{p.overdueTasks}</td>
                      <td className="p-2">{p.openCompliance}</td>
                      <td className="p-2">{p.pendingOrders}</td>
                      <td className="p-2">{p.pendingBills}</td>
                      <td className="p-2">{p.closeoutReview ? 'Awaiting review' : '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}
