# Phase 10 user guide: indents

An **indent** is a request for material for one project. The site engineer (or Stores or Purchase) lists what is needed, by when and for which cost code; the software checks it against the project's budget, gives it a number, and sends it to the right person for approval. Approved indents are what Purchase will ask quotations for (Phase 11).

## Who can do what (default roles)

| Role                                      | Indents                                                             |
| ----------------------------------------- | ------------------------------------------------------------------- |
| Site, Stores                              | See, raise their own indents, change and submit them while in draft |
| Purchase                                  | Everything above for anyone's indent, delete drafts, cancel, export |
| Planning, Senior planner, Project manager | See and approve (within the approval limits), return or reject      |
| Director                                  | See, approve any amount, return, reject, cancel, export             |
| Everyone else                             | No access                                                           |

People see indents only for the projects assigned to them. The demo approval limits are Planning up to ₹5,00,000, Senior planner up to ₹10,00,000, Project manager up to ₹25,00,000, and the Director for any amount; a higher level may also approve smaller amounts. An Admin can change these rights on the Roles screen and the approval amounts in Admin > Settings > Approval limits.

## Raising an indent

1. Open **Purchase > Indents** (or the **Indents** card on the Purchase page) and choose **New indent**.
2. Pick the project, optionally the block (tower, wing or phase), the date the material is **required by**, the priority (Normal or Urgent) and what it is for. Choose **Start indent**.
3. On the indent page choose **Add line** for each material: the material, cost code, unit, quantity (up to three decimals) and the **estimated rate** per unit. Start typing in **Material** to pick from the material list; picking one fills its unit. Something not on the list can still be typed in. The amount is quantity times rate, rounded to the paisa.
4. The **Ready to submit** box lists anything still missing (a cost code, a rate, a past required-by date).
5. Choose **Submit**. The indent gets its number, for example `IND/PRJ-001/2026-27/0004`, and goes for approval.

A draft that was never submitted can be deleted. Once an indent has a number it is never deleted; it is cancelled instead, so numbers have no gaps.

## The budget check

For every cost code on the indent the **Budget check** box shows:

- **Budget**: the amount in the project's approved estimate for that code.
- **Committed by other indents**: what other indents of the project, waiting for approval or approved, already ask for on that code.
- **This indent** and what **remains** after it.

A code goes **over budget** when the remainder is below zero, and shows **No budget** when the approved estimate has nothing for it (or the project has no approved estimate yet). People who cannot see estimates (Site and Purchase by default) see only this indent's amount and whether it is within budget.

When an indent is over budget, the person submitting it must say why. What happens next is set in **Admin > Settings > Purchase**:

- **Needs the top approver** (default): the indent goes to the last level of the approval limits, the Director by default, whatever its amount.
- **Warn only**: it follows the normal limits; approvers see the warning.
- **Cannot be submitted**: it waits until the budget allows it.

## Approving

Approvers open the indent from the list (the **Next approver** column shows who it waits for). They see the lines, the budget check now and as it was when submitted, the reason given if it is over budget, and the approval route. They can:

- **Approve** (with an optional note). With the demo limits Planning approves up to ₹5,00,000 and the Director any amount.
- **Return to draft** with a reason: the person who raised it fixes it and submits again; the number stays the same.
- **Reject** with a reason: final.

Nobody approves an indent they raised. Before anyone has approved it, the person who submitted it (or Purchase) can **Withdraw** it to make changes.

## Cancelling

Purchase, or an approver, can **Cancel** an approved indent that is no longer needed; a returned draft can be cancelled by whoever raised it. A reason is always required. Cancelled and rejected indents no longer count against the budget.

## Exporting

**Export CSV** on the Indents page gives one row per line of the indents in view (project and status filters apply). Every export is recorded in the audit log.

Phase 10 assumptions: A120 to A128. Questions for the company: Q12.
