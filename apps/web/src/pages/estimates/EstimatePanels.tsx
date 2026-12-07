import { type EstimateApprovalView, type EstimateDetail } from '@erp/shared';
import { CheckCircle2, TriangleAlert } from 'lucide-react';
import { Money } from '@/components/format';
import { showInstant } from '../documents/common';
import { paiseOf } from './common';

/** Totals by cost code (only codes that have lines). */
export function ByCostCodePanel({ rows }: { rows: EstimateDetail['byCostCode'] }) {
  if (rows.length === 0) return null;
  return (
    <section aria-labelledby="by-code-heading" className="space-y-2">
      <h3 id="by-code-heading" className="text-sm font-semibold">
        Totals by cost code
      </h3>
      <div
        className="overflow-x-auto rounded-lg border border-border"
        role="region"
        aria-label="Totals by cost code table"
        tabIndex={0}
      >
        <table className="w-full text-left text-sm">
          <caption className="sr-only">Estimate amount per cost code</caption>
          <thead className="bg-surface-muted text-muted-foreground">
            <tr>
              <th scope="col" className="px-3 py-2 font-medium">
                Cost code
              </th>
              <th scope="col" className="px-3 py-2 font-medium">
                Name
              </th>
              <th scope="col" className="px-3 py-2 text-right font-medium">
                Lines
              </th>
              <th scope="col" className="px-3 py-2 text-right font-medium">
                Amount
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {rows.map((r) => (
              <tr key={r.costCodeId ?? 'none'}>
                <td className="tabular px-3 py-2">{r.code}</td>
                <td className="px-3 py-2">{r.name}</td>
                <td className="tabular px-3 py-2 text-right">{r.lines}</td>
                <td className="px-3 py-2 text-right">
                  <Money value={paiseOf(r.amount)} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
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
      <h3 id="ready-heading" className="text-sm font-semibold">
        Ready to submit?
      </h3>
      {problems.length === 0 ? (
        <p className="flex items-center gap-2 text-sm text-success-foreground">
          <CheckCircle2 className="size-4" aria-hidden />
          Nothing is missing. You can submit this version.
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
export function ApprovalPanel({ approval }: { approval: EstimateApprovalView }) {
  return (
    <section
      aria-labelledby="approval-heading"
      className="space-y-3 rounded-lg border border-border p-4"
    >
      <h3 id="approval-heading" className="text-sm font-semibold">
        Approval
      </h3>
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
