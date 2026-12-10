import {
  BUDGET_LINE_STATUS_LABELS,
  type BudgetLineStatus,
  PO_DELIVERY_STATE_LABELS,
  PO_ISSUE_METHOD_LABELS,
  type OverBudgetRule,
  type PoBudgetView,
  type PoDetail,
} from '@erp/shared';
import { CheckCircle2, TriangleAlert } from 'lucide-react';
import { IndianDate, Money } from '@/components/format';
import { Badge, type BadgeTone } from '@/components/ui/badge';
import { showInstant } from '../documents/common';
import { DeliveryBadge, paiseOf, poRuleHelp } from './common';

const BUDGET_TONE: Record<BudgetLineStatus, BadgeTone> = {
  within: 'success',
  over: 'danger',
  no_budget: 'warning',
};

const th = 'px-3 py-2 font-medium';

/**
 * The budget check per cost code: the order's taxable amounts (GST left out) against the budget,
 * less what other orders and open indents already commit.
 */
export function PoBudgetPanel({
  budget,
  rule,
  atSubmission,
}: {
  budget: PoBudgetView;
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
      <p className="text-xs text-muted-foreground">
        {atSubmission ? 'As it stood when the order was submitted. ' : ''}
        Amounts are before GST.
      </p>
      {budget.overBudget && (
        <div
          role="alert"
          className="flex gap-2 rounded-md border border-warning/30 bg-warning-subtle p-3 text-sm text-warning-foreground"
        >
          <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
          <p>
            <span className="font-medium">This purchase order is over budget.</span>{' '}
            {poRuleHelp(rule)}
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
              Budget amounts need access to estimates, so only this order&apos;s amount and the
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
              <caption className="sr-only">
                Budget check for each cost code on the purchase order
              </caption>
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
                        Already committed
                      </th>
                    </>
                  )}
                  <th scope="col" className={`${th} text-right`}>
                    This order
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
                      {r.thisOrder === null ? '—' : <Money value={paiseOf(r.thisOrder)} />}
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
export function PoReadyPanel({ problems }: { problems: string[] }) {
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
          Nothing is missing. You can submit this purchase order.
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

/** Where the order stands with the vendor: sent, accepted, due or overdue. */
export function DeliveryPanel({ po }: { po: PoDetail }) {
  const tracked = po.deliveryState !== 'none';
  return (
    <section
      aria-labelledby="delivery-heading"
      className="space-y-2 rounded-lg border border-border p-4 text-sm"
    >
      <h2 id="delivery-heading" className="text-sm font-semibold">
        Delivery and vendor
      </h2>
      <p className="flex flex-wrap items-center gap-2">
        Expected delivery <IndianDate value={po.expectedDelivery} />
        <DeliveryBadge state={po.deliveryState} />
      </p>
      {tracked && po.deliveryState === 'overdue' && (
        <p className="text-danger-foreground">
          {PO_DELIVERY_STATE_LABELS.overdue}: the expected date has passed.
        </p>
      )}
      {po.issuedOn ? (
        <p>
          Sent to the vendor on <IndianDate value={po.issuedOn} />
          {po.issuedMethod ? ` by ${PO_ISSUE_METHOD_LABELS[po.issuedMethod]}` : ''}.
          {po.issuedNote ? (
            <span className="block text-muted-foreground">{po.issuedNote}</span>
          ) : null}
        </p>
      ) : (
        <p className="text-muted-foreground">Not sent to the vendor yet.</p>
      )}
      {po.acknowledgedOn ? (
        <p>
          Vendor accepted on <IndianDate value={po.acknowledgedOn} />.
          {po.acknowledgedNote ? (
            <span className="block text-muted-foreground">{po.acknowledgedNote}</span>
          ) : null}
        </p>
      ) : (
        po.issuedOn && <p className="text-muted-foreground">The vendor has not accepted yet.</p>
      )}
    </section>
  );
}

/** Earlier revisions of an approved order, newest last. */
export function RevisionsPanel({ revisions }: { revisions: PoDetail['revisions'] }) {
  if (revisions.length === 0) return null;
  return (
    <section
      aria-labelledby="revisions-heading"
      className="space-y-2 rounded-lg border border-border p-4"
    >
      <h2 id="revisions-heading" className="text-sm font-semibold">
        Revisions
      </h2>
      <ul className="space-y-2 text-sm">
        {revisions.map((r) => (
          <li key={r.revision}>
            <span className="font-medium">Revision {r.revision}</span> was approved at{' '}
            {r.total === null ? 'Total hidden for Stores.' : <Money value={paiseOf(r.total)} />}. Changed by {r.createdByName ?? 'unknown'} on{' '}
            {showInstant(r.createdAt)}: {r.reason}
          </li>
        ))}
      </ul>
    </section>
  );
}

/** What happened to the order, oldest first. */
export function HistoryPanel({ history }: { history: PoDetail['history'] }) {
  return (
    <section
      aria-labelledby="history-heading"
      className="space-y-2 rounded-lg border border-border p-4"
    >
      <h2 id="history-heading" className="text-sm font-semibold">
        History
      </h2>
      {history.length === 0 ? (
        <p className="text-sm text-muted-foreground">Nothing has happened yet.</p>
      ) : (
        <ul className="space-y-1 text-sm">
          {history.map((h, i) => (
            <li key={`${h.at}-${i}`}>
              <span className="tabular text-muted-foreground">{showInstant(h.at)}</span>{' '}
              {h.userName ? <span className="font-medium">{h.userName}: </span> : null}
              {h.summary}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
