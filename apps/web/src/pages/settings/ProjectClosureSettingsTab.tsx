import { useEffect, useState } from 'react';
import { type ClosureTemplate } from '@erp/shared';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { LoadingState } from '@/components/states';
import { useAdminClosureTemplate, useSaveAdminClosureTemplate } from '@/data/closure';

export function ProjectClosureSettingsTab({ canEdit }: { canEdit: boolean }) {
  const q = useAdminClosureTemplate();
  const save = useSaveAdminClosureTemplate();
  const [checklist, setChecklist] = useState<ClosureTemplate['checklist']>([]);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- hydrate the editable template from the company setting
    if (q.data) setChecklist(q.data.checklist);
  }, [q.data]);
  if (q.isPending) return <LoadingState label="Loading closeout settings…" />;
  if (q.isError) return <p role="alert">Could not load the closeout template.</p>;
  const update = (index: number, title: string) =>
    setChecklist((xs) => xs.map((item, i) => (i === index ? { ...item, title } : item)));
  const add = () => setChecklist((xs) => [...xs, { key: `item-${Date.now()}`, title: '' }]);
  const remove = (index: number) => setChecklist((xs) => xs.filter((_, i) => i !== index));
  return (
    <Card>
      <CardHeader>
        <CardTitle>Project closeout checklist</CardTitle>
        <CardDescription>
          Set the default items copied into each new project closeout. Project teams can add
          project-specific items.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {checklist.map((item, i) => (
          <div className="flex gap-2" key={item.key}>
            <Input
              aria-label={`Closeout template item ${i + 1}`}
              value={item.title}
              maxLength={160}
              disabled={!canEdit}
              onChange={(e) => update(i, e.target.value)}
            />
            <Button
              type="button"
              variant="outline"
              disabled={!canEdit || checklist.length < 2}
              onClick={() => remove(i)}
            >
              Remove
            </Button>
          </div>
        ))}
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant="outline"
            disabled={!canEdit || checklist.length >= 80}
            onClick={add}
          >
            Add item
          </Button>
          <Button
            disabled={!canEdit || save.isPending || checklist.some((x) => !x.title.trim())}
            onClick={() => save.mutate({ checklist })}
          >
            Save template
          </Button>
          {save.isSuccess && <p role="status">Template saved.</p>}
          {save.isError && <p role="alert">Could not save template.</p>}
        </div>
      </CardContent>
    </Card>
  );
}
