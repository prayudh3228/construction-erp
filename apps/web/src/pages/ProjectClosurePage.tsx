import { useEffect, useState } from 'react';
import { type ClosureItem } from '@erp/shared';
import { useSession } from '@/app/auth';
import { usePageTitle } from '@/app/page-title';
import { useProjectScope } from '@/app/shell/use-project-scope';
import { PageHeader } from '@/components/page-header';
import { EmptyState, ErrorState, LoadingState } from '@/components/states';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input, NativeSelect } from '@/components/ui/input';
import { useProjects } from '@/data/projects';
import {
  useProjectClosure,
  useProjectClosureAction,
  useProjectClosureTemplate,
  useSaveProjectClosure,
} from '@/data/closure';
export function ProjectClosurePage() {
  usePageTitle('Project closure');
  const session = useSession();
  const { scope } = useProjectScope();
  const projects = useProjects();
  const [projectId, setProjectId] = useState(scope.kind === 'project' ? scope.projectId : '');
  const closure = useProjectClosure(projectId || undefined);
  const template = useProjectClosureTemplate(projectId || undefined);
  const save = useSaveProjectClosure(projectId);
  const submit = useProjectClosureAction(projectId, 'submit');
  const approve = useProjectClosureAction(projectId, 'approve');
  const returnAction = useProjectClosureAction(projectId, 'return');
  const [items, setItems] = useState<ClosureItem[]>([]);
  const [note, setNote] = useState('');
  useEffect(() => {
    if (closure.data) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- hydrate the editable closure form from the saved record
      setItems(closure.data.items);
      setNote(closure.data.note);
    } else if (!closure.isPending && template.data) {
      setItems(template.data.checklist.map((x) => ({ ...x, complete: false, note: '' })));
      setNote('');
    }
  }, [closure.data, closure.isPending, template.data]);
  const locked = closure.data && !['draft', 'returned'].includes(closure.data.status);
  const change = (i: number, patch: Partial<ClosureItem>) =>
    setItems((old) => old.map((x, n) => (n === i ? { ...x, ...patch } : x)));
  const saveChecklist = () =>
    save.mutate({ items, note, expectedUpdatedAt: closure.data?.updatedAt });
  const act = (m: typeof submit) => m.mutate({ expectedUpdatedAt: closure.data!.updatedAt, note });
  const mayEdit = session?.can('projects', 'edit');
  const mayApprove = session?.can('projects', 'approve');
  return (
    <div className="space-y-6">
      <PageHeader
        title="Project closure"
        description="Prepare and approve an editable closeout checklist. An approved checklist is required before project status can be set to Completed."
      />
      <Card>
        <CardContent className="pt-6">
          <NativeSelect
            aria-label="Project"
            value={projectId}
            onChange={(e) => setProjectId(e.target.value)}
          >
            <option value="">Choose project</option>
            {(projects.data ?? []).map((p) => (
              <option key={p.id} value={p.id}>
                {p.code} — {p.name}
              </option>
            ))}
          </NativeSelect>
        </CardContent>
      </Card>
      {!projectId ? (
        <EmptyState
          title="Choose a project"
          description="Select a project to view or prepare its closeout."
        />
      ) : closure.isPending ? (
        <LoadingState label="Loading closeout…" />
      ) : closure.isError || template.isError ? (
        <ErrorState title="Could not load closeout" description="Refresh and try again." />
      ) : template.isPending ? (
        <LoadingState label="Loading closeout template…" />
      ) : (
        <>
          <Card>
            <CardHeader>
              <CardTitle>Closeout checklist · {closure.data?.status ?? 'Draft'}</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              {items.map((item, i) => (
                <div key={item.key} className="flex items-center gap-3">
                  <input
                    type="checkbox"
                    aria-label={`Complete ${item.title}`}
                    checked={item.complete}
                    disabled={!!locked || !mayEdit}
                    onChange={(e) => change(i, { complete: e.target.checked })}
                  />
                  <Input
                    aria-label={`Checklist item ${i + 1}`}
                    value={item.title}
                    disabled={!!locked || !mayEdit}
                    onChange={(e) => change(i, { title: e.target.value })}
                  />
                  {item.key.startsWith('custom-') && (
                    <Button
                      type="button"
                      variant="outline"
                      disabled={!!locked || !mayEdit}
                      onClick={() => setItems((xs) => xs.filter((_, n) => n !== i))}
                    >
                      Remove
                    </Button>
                  )}
                </div>
              ))}
              {mayEdit && !locked && (
                <div className="flex gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    disabled={items.length >= 80}
                    onClick={() =>
                      setItems((xs) => [
                        ...xs,
                        { key: `custom-${Date.now()}`, title: '', complete: false, note: '' },
                      ])
                    }
                  >
                    Add item
                  </Button>
                  <Button
                    disabled={save.isPending || items.some((x) => !x.title.trim())}
                    onClick={saveChecklist}
                  >
                    Save checklist
                  </Button>
                </div>
              )}
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle>Closeout note</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              <Input
                aria-label="Closeout note"
                value={note}
                disabled={!!locked || !mayEdit}
                onChange={(e) => setNote(e.target.value)}
                placeholder="Handover summary or review note"
              />
              {closure.data?.requestedByName && (
                <p>
                  Submitted by {closure.data.requestedByName}
                  {closure.data.approvedByName
                    ? ` · Approved by ${closure.data.approvedByName}`
                    : ''}
                </p>
              )}
              <div className="flex flex-wrap gap-2">
                {mayEdit && closure.data && ['draft', 'returned'].includes(closure.data.status) && (
                  <Button disabled={submit.isPending} onClick={() => act(submit)}>
                    Submit for approval
                  </Button>
                )}
                {mayApprove && closure.data?.status === 'submitted' && (
                  <>
                    <Button disabled={approve.isPending} onClick={() => act(approve)}>
                      Approve closeout
                    </Button>
                    <Button
                      variant="outline"
                      disabled={returnAction.isPending || !note.trim()}
                      onClick={() => act(returnAction)}
                    >
                      Return for changes
                    </Button>
                  </>
                )}
              </div>
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}
