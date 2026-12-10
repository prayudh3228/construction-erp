import {
  addDays,
  formatDate,
  type ProjectSummary,
  RFQ_TITLE_MAX,
  RFQ_TERMS_MAX,
  toIsoDateInIndia,
} from '@erp/shared';
import { useNavigate } from '@tanstack/react-router';
import { useState } from 'react';
import { Money } from '@/components/format';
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
import { useAvailableRfqLines, useCreateRfq, useRfqVendorOptions } from '@/data/rfqs';
import { quantityShown } from '../documents/common';
import { paiseOf } from '../indents/common';
import { Textarea } from '../projects/common';
import { ErrorList } from '../settings/shared';
import { CheckRow, toggle } from './common';

/**
 * Start an RFQ: project, title, quote due date and terms, then the approved indent lines to ask
 * prices for and the vendors to invite (both can also be changed on the RFQ while it is a draft).
 */
export function NewRfqDialog({
  projects: allowed,
  onClose,
}: {
  projects: readonly ProjectSummary[];
  onClose: () => void;
}) {
  const navigate = useNavigate();
  const [projectId, setProjectId] = useState(allowed.length === 1 ? (allowed[0]?.id ?? '') : '');
  const [title, setTitle] = useState('');
  const [dueDate, setDueDate] = useState(addDays(toIsoDateInIndia(new Date()), 5));
  const [terms, setTerms] = useState('');
  const [lineIds, setLineIds] = useState<string[]>([]);
  const [partyIds, setPartyIds] = useState<string[]>([]);
  const [tried, setTried] = useState(false);
  const lines = useAvailableRfqLines(projectId);
  const vendors = useRfqVendorOptions();
  const create = useCreateRfq();

  const problems = {
    project: projectId === '' ? 'Choose a project.' : undefined,
    title: title.trim() === '' ? 'Give the RFQ a title.' : undefined,
    dueDate: dueDate === '' ? 'Choose the date quotes are due.' : undefined,
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogTitle>New RFQ</DialogTitle>
        <DialogDescription>
          Ask vendors to quote for approved indent lines of one project. It stays a draft until you
          send it.
        </DialogDescription>
        <form
          noValidate
          aria-label="New RFQ"
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            setTried(true);
            if (problems.project || problems.title || problems.dueDate) return;
            create.mutate(
              {
                projectId,
                title: title.trim(),
                dueDate,
                terms: terms.trim() === '' ? null : terms.trim(),
                indentLineIds: lineIds,
                partyIds,
              },
              {
                onSuccess: (rfq) => {
                  toast.success('RFQ started.');
                  onClose();
                  void navigate({ to: '/rfqs/$rfqId', params: { rfqId: rfq.id } });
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
                setLineIds([]);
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
          <div className="grid gap-4 sm:grid-cols-[2fr_1fr]">
            <FormField label="Title" required error={tried ? problems.title : undefined}>
              <Input
                value={title}
                maxLength={RFQ_TITLE_MAX}
                onChange={(e) => setTitle(e.target.value)}
              />
            </FormField>
            <FormField label="Quotes due by" required error={tried ? problems.dueDate : undefined}>
              <Input type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
            </FormField>
          </div>
          <FormField
            label="Terms for vendors"
            hint="Delivery place, what prices include, and so on."
          >
            <Textarea
              value={terms}
              maxLength={RFQ_TERMS_MAX}
              onChange={(e) => setTerms(e.target.value)}
            />
          </FormField>
          {projectId !== '' && (
            <fieldset className="space-y-2">
              <legend className="text-sm font-medium">Indent lines</legend>
              {lines.isPending ? (
                <p className="text-sm text-muted-foreground">Loading approved indent lines…</p>
              ) : (lines.data ?? []).length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  No approved indent lines are waiting for an RFQ on this project.
                </p>
              ) : (
                (lines.data ?? []).map((l) => (
                  <CheckRow
                    key={l.indentLineId}
                    checked={lineIds.includes(l.indentLineId)}
                    onChange={(on) => setLineIds(toggle(lineIds, l.indentLineId, on))}
                    label={l.description}
                    detail={
                      <>
                        {quantityShown(l.quantity)} {l.unit} · {l.indentNumber ?? 'Indent'} line{' '}
                        {l.position} · needed by {formatDate(l.requiredBy)}
                        {l.estimatedRate && (
                          <>
                            {' '}
                            · estimated <Money value={paiseOf(l.estimatedRate)} />
                          </>
                        )}
                      </>
                    }
                  />
                ))
              )}
            </fieldset>
          )}
          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">Vendors to invite</legend>
            {vendors.isPending ? (
              <p className="text-sm text-muted-foreground">Loading vendors…</p>
            ) : (
              <div className="grid gap-2 sm:grid-cols-2">
                {(vendors.data ?? []).map((v) => (
                  <CheckRow
                    key={v.id}
                    checked={partyIds.includes(v.id)}
                    onChange={(on) => setPartyIds(toggle(partyIds, v.id, on))}
                    label={v.tallyName}
                    detail={v.city ?? undefined}
                  />
                ))}
              </div>
            )}
          </fieldset>
          <ErrorList error={create.error} />
          <DialogFooter>
            <Button variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" loading={create.isPending}>
              Start RFQ
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
