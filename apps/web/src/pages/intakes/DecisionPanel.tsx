import {
  INTAKE_DECISIONS,
  INTAKE_DECISION_FROM,
  INTAKE_DECISION_LABELS,
  INTAKE_STATUS_LABELS,
  type IntakeDecision,
  type IntakeDetail,
  intakeDecisionNeedsNote,
  intakeDecisionProblem,
} from '@erp/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
} from '@/components/ui/dialog';
import { FormField } from '@/components/ui/form-field';
import { toast } from '@/components/ui/toaster';
import { documentKeys, intakesClient, invalidateIntakes } from '@/data/documents';
import { StaleNotice, Textarea } from '../projects/common';
import { ErrorList } from '../settings/shared';
import { isStaleIntake, showInstant } from './common';

const DONE: Record<IntakeDecision, string> = {
  approve: 'approved',
  decline: 'declined',
  reopen: 'reopened',
};

/** The decision so far, and the buttons for those who may decide (documents:approve). */
export function DecisionPanel({
  intake,
  canApprove,
  onReload,
  reloading,
}: {
  intake: IntakeDetail;
  canApprove: boolean;
  onReload: () => void;
  reloading: boolean;
}) {
  const [decision, setDecision] = useState<IntakeDecision | null>(null);
  const moves = INTAKE_DECISIONS.filter((d) => INTAKE_DECISION_FROM[d].includes(intake.status));
  const decided = intake.decidedAt !== null;
  return (
    <section aria-labelledby="decision-heading" className="space-y-3">
      <h2 id="decision-heading" className="text-lg font-semibold">
        Decision
      </h2>
      <p className="text-sm">
        {decided
          ? `${intake.status === 'converted' ? 'Approved' : INTAKE_STATUS_LABELS[intake.status]} by ${intake.decidedByName ?? 'someone'} on ${showInstant(intake.decidedAt!)}.`
          : 'No decision yet.'}
      </p>
      {intake.decisionNote && (
        <p className="max-w-2xl text-sm">
          <span className="text-muted-foreground">Note: </span>
          {intake.decisionNote}
        </p>
      )}
      {canApprove && moves.length > 0 && (
        <div className="flex flex-wrap gap-2" role="group" aria-label="Decide">
          {moves.map((d) => (
            <Button
              key={d}
              variant={d === 'approve' ? 'primary' : 'outline'}
              onClick={() => setDecision(d)}
            >
              {INTAKE_DECISION_LABELS[d]}
            </Button>
          ))}
        </div>
      )}
      {!canApprove && intake.status === 'open' && (
        <p className="text-sm text-muted-foreground">
          Only a Director (or someone with approval rights on documents) can decide.
        </p>
      )}
      {decision && (
        <DecisionDialog
          intake={intake}
          decision={decision}
          onClose={() => setDecision(null)}
          onReload={() => {
            setDecision(null);
            onReload();
          }}
          reloading={reloading}
        />
      )}
    </section>
  );
}

function DecisionDialog({
  intake,
  decision,
  onClose,
  onReload,
  reloading,
}: {
  intake: IntakeDetail;
  decision: IntakeDecision;
  onClose: () => void;
  onReload: () => void;
  reloading: boolean;
}) {
  const queryClient = useQueryClient();
  const [note, setNote] = useState('');
  const [submitted, setSubmitted] = useState(false);
  const needsNote = intakeDecisionNeedsNote(decision);
  const label = INTAKE_DECISION_LABELS[decision];

  const save = useMutation({
    mutationFn: () =>
      intakesClient().decide(intake.id, {
        decision,
        ...(note.trim() === '' ? {} : { note: note.trim() }),
        expectedUpdatedAt: intake.updatedAt,
      }),
    onSuccess: async (saved) => {
      queryClient.setQueryData(documentKeys.intake(intake.id), saved);
      await invalidateIntakes(queryClient);
      toast.success(`Intake ${intake.number} ${DONE[decision]}.`);
      onClose();
    },
  });

  const problem = intakeDecisionProblem(intake.status, decision, note);
  const stale = isStaleIntake(save.error);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setSubmitted(true);
    if (problem) return;
    save.mutate();
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogTitle>{`${label} intake ${intake.number}`}</DialogTitle>
        <DialogDescription>
          {intake.title}: {INTAKE_STATUS_LABELS[intake.status]}.
        </DialogDescription>
        <form noValidate onSubmit={submit} className="space-y-4" aria-label={`${label} intake`}>
          <FormField
            label="Reason"
            required={needsNote}
            error={submitted && problem ? problem : undefined}
            hint={needsNote ? 'Goes onto the intake and into the audit log.' : 'Optional note.'}
          >
            <Textarea
              value={note}
              onChange={(e) => {
                save.reset();
                setNote(e.target.value);
              }}
            />
          </FormField>
          {stale ? (
            <StaleNotice what="intake" onReload={onReload} busy={reloading} />
          ) : (
            <ErrorList error={save.error} />
          )}
          <DialogFooter>
            <Button variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" loading={save.isPending}>
              {label}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
