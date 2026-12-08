import {
  BUDGET_LINE_STATUS_LABELS,
  type BudgetLineStatus,
  type IndentApprovalView,
  type IndentBudgetView,
  OVER_BUDGET_RULE_HELP,
  type OverBudgetRule,
} from '@erp/shared';
import { CheckCircle2, TriangleAlert } from 'lucide-react';
import { Money } from '@/components/format';
import { Badge, type BadgeTone } from '@/components/ui/badge';
import { showInstant } from '../documents/common';
import { paiseOf } from './common';

const BUDGET_TONE: Record<BudgetLineStatus, BadgeTone> = {
  within: 'success',
  over: 'danger',
  no_budget: 'warning',
};

const th = 'px-3 py-2 font-medium';

/** The budget check per cost code, with the over-budget warning and the rule in force. */
export function BudgetPanel({
  budget,
  rule,
  atSubmission,
}: {
  budget: IndentBudgetView;
  rule: OverBudgetRule;
  /** True when the check shown is the one made at submission, not a live one. */
  atSubmission: boolean;
}) {
  return (
    <section
      aria-labelledby="budget-check-heading"
      className="space-y-3 rounded-lg border border-border p-4"
    >
      <h2 id="budget-check-heading" className="text-sm font-semibold">
        Budget check
      </h2>
      {atSubmission && (
        <p className="text-xs text-muted-foreground">As it stood when the indent was submitted.</p>
      )}
      {budget.overBudget && (
        <div
          role="alert"
          className="flex gap-2 rounded-md border border-warning/30 bg-warning-subtle p-3 text-sm text-warning-foreground"
        >
          <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
          <p>
            <span className="font-medium">This indent is over budget.</span>{' '}
            {OVER_BUDGET_RULE_HELP[rule]}
          </p>
        </div>
      )}
      {!budget.hasBaseline && (
        <p className="text-sm text-muted-foreground">
          This project has no approved estimate yet, so no cost code has a budget.
        </p>
      )}
      {budget.rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          Lines with a cost code and a rate are checked against the budget here.
        </p>
      ) : (
        <>
          {!budget.amountsVisible && (
            <p className="text-sm text-muted-foreground">
              Budget amounts need access to estimates, so only this indent&apos;s amount and the
              result are shown.
            </p>
          )}
          <div
            className="overflow-x-auto rounded-lg border border-border"
            role="region"
            aria-label="Budget check table"
            tabIndex={0}
          >
            <table className="w-full text-left text-sm">
              <caption className="sr-only">Budget check for each cost code on the indent</caption>
              <thead className="bg-surface-muted text-muted-foreground">
                <tr>
                  <th scope="col" className={th}>
                    Cost code
                  </th>
                  {budget.amountsVisible && (
                    <>
                      <th scope="col" className={`${th} text-right`}>
                        Budget
                      </th>
                      <th scope="col" className={`${th} text-right`}>
                        Committed by other indents
                      </th>
                    </>
                  )}
                  <th scope="col" className={`${th} text-right`}>
                    This indent
                  </th>
                  {budget.amountsVisible && (
                    <th scope="col" className={`${th} text-right`}>
                      Remaining
                    </th>
                  )}
                  <th scope="col" className={th}>
                    Status
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {budget.rows.map((r) => (
                  <tr key={r.costCodeId} className="align-top">
                    <td className="px-3 py-2">
                      <span className="tabular">{r.code}</span>
                      <span className="block text-xs text-muted-foreground">{r.name}</span>
                    </td>
                    {budget.amountsVisible && (
                      <>
                        <td className="px-3 py-2 text-right">
                          {r.budget !== null && <Money value={paiseOf(r.budget)} />}
                        </td>
                        <td className="px-3 py-2 text-right">
                          {r.committed !== null && <Money value={paiseOf(r.committed)} />}
                        </td>
                      </>
                    )}
                    <td className="px-3 py-2 text-right">
                      <Money value={paiseOf(r.thisIndent)} />
                    </td>
                    {budget.amountsVisible && (
                      <td className="px-3 py-2 text-right">
                        {r.remaining !== null && (
                          <Money value={paiseOf(r.remaining)} colorNegative />
                        )}
                      </td>
                    )}
                    <td className="px-3 py-2">
                      <Badge tone={BUDGET_TONE[r.status]}>
                        {BUDGET_LINE_STATUS_LABELS[r.status]}
                      </Badge>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </section>
  );
}

/** For a draft: what still stops it from being submitted, or a note that it is ready. */
export function ReadyPanel({ problems }: { problems: string[] }) {
  return (
    <section
      aria-labelledby="ready-heading"
      className="space-y-2 rounded-lg border border-border p-4"
    >
      <h2 id="ready-heading" className="text-sm font-semibold">
        Ready to submit?
      </h2>
      {problems.length === 0 ? (
        <p className="flex items-center gap-2 text-sm text-success-foreground">
          <CheckCircle2 className="size-4" aria-hidden />
          Nothing is missing. You can submit this indent.
        </p>
      ) : (
        <>
          <p className="flex items-center gap-2 text-sm text-warning-foreground">
            <TriangleAlert className="size-4" aria-hidden />
            Fix these before submitting:
          </p>
          <ul className="list-disc space-y-0.5 pl-5 text-sm">
            {problems.map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

/** The approval route, the approvals given so far and who approves next. */
export function ApprovalPanel({ approval }: { approval: IndentApprovalView }) {
  return (
    <section
      aria-labelledby="approval-heading"
      className="space-y-3 rounded-lg border border-border p-4"
    >
      <h2 id="approval-heading" className="text-sm font-semibold">
        Approval
      </h2>
      {approval.topApproverForBudget && (
        <p className="flex items-start gap-2 text-sm text-warning-foreground">
          <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
          Goes to the top approver because it is over budget.
        </p>
      )}
      <ol className="list-decimal space-y-0.5 pl-5 text-sm">
        {approval.steps.map((s, i) => (
          <li key={i}>
            Step {i + 1}: {s.roleNames.join(' or ')}
          </li>
        ))}
      </ol>
      {approval.given.length > 0 ? (
        <ul className="space-y-1 text-sm">
          {approval.given.map((g) => (
            <li key={`${g.step}-${g.at}`}>
              <span className="font-medium">{g.userName}</span> ({g.roleName}) approved on{' '}
              {showInstant(g.at)}
              {g.note ? <span className="block text-muted-foreground">Note: {g.note}</span> : null}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted-foreground">No approvals given yet.</p>
      )}
      <p className="text-sm">
        {approval.nextRoleNames.length > 0
          ? `Next approval: ${approval.nextRoleNames.join(' or ')}.`
          : 'No further approval is needed.'}
      </p>
      {!approval.mayApprove && approval.refusal && (
        <p className="text-sm text-muted-foreground">{approval.refusal}</p>
      )}
    </section>
  );
}
