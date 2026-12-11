import { useState } from 'react';
import { useSession } from '@/app/auth';
import { usePageTitle } from '@/app/page-title';
import { PageHeader } from '@/components/page-header';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useProjects } from '@/data/projects';
import { useCreateSiteReport, useSiteReportAction, useSiteReports } from '@/data/site-reports';
export function SitePage() {
  usePageTitle('Site reports');
  const session = useSession();
  const projects = useProjects();
  const [projectId, setProject] = useState('');
  const reports = useSiteReports(projectId || undefined);
  const create = useCreateSiteReport();
  const action = useSiteReportAction();
  const [reportDate, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [weather, setWeather] = useState('');
  const [people, setPeople] = useState('0');
  const [work, setWork] = useState('');
  const [delays, setDelays] = useState('');
  const [safety, setSafety] = useState('');
  const [tomorrow, setTomorrow] = useState('');
  const [measurement, setMeasurement] = useState('');
  if (!session?.can('site_reports', 'view'))
    return <p className="p-6">You do not have access to site reports.</p>;
  return (
    <main className="space-y-6 p-6">
      <PageHeader
        title="Site reports"
        description="Daily site progress, workforce, measurements, delays and safety notes."
      />
      <section className="space-y-3 rounded border p-4">
        <label className="block text-sm">
          Project
          <select
            aria-label="Project"
            className="ml-3 rounded border p-2"
            value={projectId}
            onChange={(e) => setProject(e.target.value)}
          >
            <option value="">All projects</option>
            {projects.data?.map((p) => (
              <option value={p.id} key={p.id}>
                {p.code} · {p.name}
              </option>
            ))}
          </select>
        </label>
        {session.can('site_reports', 'create') && (
          <>
            <div className="grid gap-3 sm:grid-cols-2">
              <Input
                aria-label="Report date"
                type="date"
                value={reportDate}
                onChange={(e) => setDate(e.target.value)}
              />
              <Input
                aria-label="Weather"
                value={weather}
                onChange={(e) => setWeather(e.target.value)}
                placeholder="Weather"
              />
              <Input
                aria-label="Workforce count"
                inputMode="numeric"
                value={people}
                onChange={(e) => setPeople(e.target.value)}
                placeholder="People on site"
              />
              <Input
                aria-label="Measurements"
                value={measurement}
                onChange={(e) => setMeasurement(e.target.value)}
                placeholder="Measurement: item,quantity,unit"
              />
              <textarea
                aria-label="Work completed"
                className="rounded border p-2"
                value={work}
                onChange={(e) => setWork(e.target.value)}
                placeholder="Work completed"
              />
              <textarea
                aria-label="Delays"
                className="rounded border p-2"
                value={delays}
                onChange={(e) => setDelays(e.target.value)}
                placeholder="Delay notes, one per line"
              />
              <textarea
                aria-label="Safety issues"
                className="rounded border p-2"
                value={safety}
                onChange={(e) => setSafety(e.target.value)}
                placeholder="Safety issues, one per line"
              />
              <textarea
                aria-label="Tomorrow plan"
                className="rounded border p-2"
                value={tomorrow}
                onChange={(e) => setTomorrow(e.target.value)}
                placeholder="Plan for tomorrow"
              />
            </div>
            <Button
              disabled={!projectId || !work || create.isPending}
              onClick={() => {
                const parts = measurement.split(',').map((x) => x.trim());
                const measurements =
                  measurement && parts.length === 3
                    ? [{ item: parts[0], quantity: parts[1], unit: parts[2] }]
                    : [];
                create.mutate({
                  projectId,
                  reportDate,
                  weather: weather || undefined,
                  workforceCount: Number(people),
                  workCompleted: work,
                  delays: delays.split('\n').filter(Boolean),
                  safetyIssues: safety.split('\n').filter(Boolean),
                  tomorrowPlan: tomorrow || undefined,
                  measurements,
                });
              }}
            >
              Save daily report
            </Button>
          </>
        )}
      </section>
      {reports.data?.map((r) => (
        <section key={String(r.id)} className="space-y-2 rounded border p-4">
          <h2 className="font-semibold">
            {String((r.project as Record<string, unknown>).code)} ·{' '}
            {String(r.reportDate).slice(0, 10)} · {String(r.status)}
          </h2>
          <p>{String(r.workCompleted)}</p>
          <p>
            Workforce: {String(r.workforceCount)} · Weather: {String(r.weather ?? 'Not recorded')}
          </p>
          <p>
            Delays: {JSON.stringify(r.delays)} · Safety: {JSON.stringify(r.safetyIssues)}
          </p>
          {r.status === 'DRAFT' && session.can('site_reports', 'edit') && (
            <Button
              onClick={() =>
                action.mutate({
                  id: String(r.id),
                  action: 'submit',
                  expectedUpdatedAt: String(r.updatedAt),
                })
              }
            >
              Submit
            </Button>
          )}
          {r.status === 'SUBMITTED' && session.can('site_reports', 'approve') && (
            <Button
              onClick={() =>
                action.mutate({
                  id: String(r.id),
                  action: 'approve',
                  expectedUpdatedAt: String(r.updatedAt),
                })
              }
            >
              Approve
            </Button>
          )}
        </section>
      ))}
    </main>
  );
}
