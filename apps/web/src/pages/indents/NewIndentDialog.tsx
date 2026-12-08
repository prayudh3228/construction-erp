import {
  INDENT_PRIORITIES,
  INDENT_PRIORITY_LABELS,
  INDENT_PURPOSE_MAX,
  type IndentPriority,
  type ProjectSummary,
  toIsoDateInIndia,
} from '@erp/shared';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
} from '@/components/ui/dialog';
import { FormField } from '@/components/ui/form-field';
import { Input, NativeSelect } from '@/components/ui/input';
import { toast } from '@/components/ui/toaster';
import { useCreateIndent } from '@/data/indents';
import { projectMasterClient, projectMasterKeys } from '@/data/project-master';
import { Textarea } from '../projects/common';
import { ErrorList } from '../settings/shared';

/**
 * Start an indent: project (limited to the one chosen in the project switcher, if any), an
 * optional block, the date it is needed by, priority and purpose. Lines are added on the next
 * page.
 */
export function NewIndentDialog({
  projects: allowed,
  onClose,
}: {
  /** The projects the person may raise an indent for. */
  projects: readonly ProjectSummary[];
  onClose: () => void;
}) {
  const navigate = useNavigate();
  const [projectId, setProjectId] = useState(allowed.length === 1 ? (allowed[0]?.id ?? '') : '');
  const [blockId, setBlockId] = useState('');
  const [requiredBy, setRequiredBy] = useState(toIsoDateInIndia(new Date()));
  const [priority, setPriority] = useState<IndentPriority>('normal');
  const [purpose, setPurpose] = useState('');
  const [tried, setTried] = useState(false);
  const create = useCreateIndent();

  const blocks = useQuery({
    queryKey: projectMasterKeys.blocks(projectId),
    queryFn: () => projectMasterClient().listBlocks(projectId),
    enabled: projectId !== '',
  });
  const activeBlocks = (blocks.data ?? []).filter((b) => b.active);

  const problems = {
    project: projectId === '' ? 'Choose a project.' : undefined,
    requiredBy: requiredBy === '' ? 'Choose the date it is needed by.' : undefined,
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto">
        <DialogTitle>New indent</DialogTitle>
        <DialogDescription>
          Say which project needs the material and by when. You add the materials on the next page.
        </DialogDescription>
        <form
          noValidate
          aria-label="New indent"
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            setTried(true);
            if (problems.project || problems.requiredBy) return;
            create.mutate(
              {
                projectId,
                blockId: blockId === '' ? null : blockId,
                requiredBy,
                priority,
                purpose: purpose.trim() === '' ? null : purpose.trim(),
              },
              {
                onSuccess: (indent) => {
                  toast.success('Indent started. Add the materials now.');
                  onClose();
                  void navigate({ to: '/indents/$indentId', params: { indentId: indent.id } });
                },
              },
            );
          }}
        >
          <FormField label="Project" required error={tried ? problems.project : undefined}>
            <NativeSelect
              value={projectId}
              onChange={(e) => {
                setProjectId(e.target.value);
                setBlockId('');
              }}
            >
              <option value="">Choose a project</option>
              {allowed.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.code} {p.name}
                </option>
              ))}
            </NativeSelect>
          </FormField>
          <FormField label="Block" hint="Optional.">
            <NativeSelect
              value={blockId}
              disabled={projectId === ''}
              onChange={(e) => setBlockId(e.target.value)}
            >
              <option value="">No block</option>
              {activeBlocks.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.code} {b.name}
                </option>
              ))}
            </NativeSelect>
          </FormField>
          <div className="grid gap-4 sm:grid-cols-2">
            <FormField label="Required by" required error={tried ? problems.requiredBy : undefined}>
              <Input
                type="date"
                value={requiredBy}
                onChange={(e) => setRequiredBy(e.target.value)}
              />
            </FormField>
            <FormField label="Priority">
              <NativeSelect
                value={priority}
                onChange={(e) => setPriority(e.target.value as IndentPriority)}
              >
                {INDENT_PRIORITIES.map((p) => (
                  <option key={p} value={p}>
                    {INDENT_PRIORITY_LABELS[p]}
                  </option>
                ))}
              </NativeSelect>
            </FormField>
          </div>
          <FormField label="Purpose" hint="What the material is for.">
            <Textarea
              value={purpose}
              maxLength={INDENT_PURPOSE_MAX}
              onChange={(e) => setPurpose(e.target.value)}
            />
          </FormField>
          <ErrorList error={create.error} />
          <DialogFooter>
            <Button variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" loading={create.isPending}>
              Start indent
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
