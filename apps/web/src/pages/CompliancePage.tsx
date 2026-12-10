import { useState, type FormEvent } from 'react';
import { type ComplianceArea, type ComplianceStatus } from '@erp/shared';
import { usePageTitle } from '@/app/page-title';
import { useSession } from '@/app/auth';
import { PageHeader } from '@/components/page-header';
import { ErrorState, LoadingState, EmptyState } from '@/components/states';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input, NativeSelect } from '@/components/ui/input';
import { useProjectScope } from '@/app/shell/use-project-scope';
import { useProjects } from '@/data/projects';
import {
  useComplianceRecords,
  useCreateComplianceRecord,
  useUpdateComplianceStatus,
} from '@/data/compliance';

const titles: Record<ComplianceArea, string> = {
  quality: 'Quality register',
  safety: 'Safety register',
  legal: 'Legal and compliance register',
};
export function CompliancePage({ area }: { area: ComplianceArea }) {
  usePageTitle(titles[area]);
  const session = useSession();
  const { scope } = useProjectScope();
  const projects = useProjects();
  const projectId = scope.kind === 'project' ? scope.projectId : undefined;
  const records = useComplianceRecords(area, projectId);
  const create = useCreateComplianceRecord();
  const update = useUpdateComplianceStatus();
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState('');
  const [description, setDescription] = useState('');
  const [dueDate, setDueDate] = useState('');
  const [selectedProject, setSelectedProject] = useState(projectId ?? '');
  const canCreate = session?.can(area, 'create');
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!selectedProject) return;
    create.mutate(
      {
        projectId: selectedProject,
        area,
        title,
        category,
        description,
        dueDate: dueDate || null,
        status: 'open',
      },
      {
        onSuccess: () => {
          setTitle('');
          setCategory('');
          setDescription('');
          setDueDate('');
        },
      },
    );
  };
  return (
    <div className="space-y-6">
      <PageHeader
        title={titles[area]}
        description="Track project inspections, incidents, permits, licences and follow-up dates. Categories and records use editable demo values."
      />
      {canCreate && (
        <Card>
          <CardHeader>
            <CardTitle>New register entry</CardTitle>
          </CardHeader>
          <CardContent>
            <form className="grid gap-3 md:grid-cols-2" onSubmit={submit}>
              {!projectId && (
                <NativeSelect
                  aria-label="Project"
                  value={selectedProject}
                  onChange={(e) => setSelectedProject(e.target.value)}
                >
                  <option value="">Choose project</option>
                  {(projects.data ?? []).map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.code} — {p.name}
                    </option>
                  ))}
                </NativeSelect>
              )}
              <Input
                aria-label="Title"
                placeholder="Entry title"
                required
                maxLength={160}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
              />
              <Input
                aria-label="Category"
                placeholder="Category (editable)"
                required
                maxLength={80}
                value={category}
                onChange={(e) => setCategory(e.target.value)}
              />
              <Input
                aria-label="Due date"
                type="date"
                value={dueDate}
                onChange={(e) => setDueDate(e.target.value)}
              />
              <Input
                aria-label="Description"
                placeholder="Description or action required"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
              />
              <Button disabled={create.isPending || !selectedProject}>Add entry</Button>
              {create.isError && <p role="alert">Could not save entry.</p>}
            </form>
          </CardContent>
        </Card>
      )}
      {records.isPending ? (
        <LoadingState label="Loading register…" />
      ) : records.isError ? (
        <ErrorState title="Could not load register" description="Refresh and try again." />
      ) : !records.data?.length ? (
        <EmptyState
          title="No register entries"
          description="Add the first project entry when you are ready."
        />
      ) : (
        <div className="space-y-3">
          {records.data.map((r) => (
            <Card key={r.id}>
              <CardContent className="flex flex-wrap items-center justify-between gap-4 pt-6">
                <div>
                  <h2 className="font-semibold">{r.title}</h2>
                  <p className="text-sm text-muted-foreground">
                    {r.projectCode} · {r.category}
                    {r.dueDate ? ` · Due ${r.dueDate}` : ''}
                  </p>
                  {r.description && <p className="mt-1 text-sm">{r.description}</p>}
                </div>
                {session?.can(area, 'edit') ? (
                  <NativeSelect
                    aria-label={`Status for ${r.title}`}
                    value={r.status}
                    onChange={(e) =>
                      update.mutate({
                        id: r.id,
                        area,
                        status: e.target.value as ComplianceStatus,
                        expectedUpdatedAt: r.updatedAt,
                      })
                    }
                  >
                    <option value="open">Open</option>
                    <option value="in_progress">In progress</option>
                    <option value="closed">Closed</option>
                  </NativeSelect>
                ) : (
                  <span>{r.status.replace('_', ' ')}</span>
                )}
              </CardContent>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
