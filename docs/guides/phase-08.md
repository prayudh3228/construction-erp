# Phase 8 user guide: estimates and budget

Phase 8 adds the company's own cost estimate for each project and turns the approved estimate into the project's **budget baseline**, broken down by cost code. Later phases check indents and site consumption against this budget.

The estimate is different from the BOQ. The BOQ holds the client's quantities at the rates the company quoted (tender pricing). The estimate holds what the work will cost the company.

## Who can do what (default roles)

| Role          | Estimates                                                           | Budget      |
| ------------- | ------------------------------------------------------------------- | ----------- |
| Planning      | Start versions, edit lines, submit, withdraw, delete drafts, export | See, export |
| Director      | See, approve, return to draft with a reason, export                 | See, export |
| Everyone else | No access                                                           | No access   |

People see estimates only for the projects assigned to them. An Admin can change these rights on the Roles screen. Estimate rates are cost figures, not tender pricing, so they are not hidden like BOQ rates.

## Estimates

Open a project and choose the **Estimates** tab.

1. **New version** starts the next version (V1, V2 and so on). It can start:
   - **Blank**, with no lines.
   - **From the approved BOQ**, which copies the quantities, units and cost codes of every BOQ item without the tender rates. You then enter cost rates.
   - **Copy of an earlier version**, with its lines and rates.
2. **Add line**: choose a cost code (only codes that can be booked to are listed), then enter the description, unit, quantity (up to three decimals) and the rate in rupees. The amount is the quantity times the rate, rounded to the paisa. The total adds the line amounts.
3. The **Ready to submit?** panel lists what is still missing: a line without a cost code, a line without a rate, or a zero total.
4. **Submit** sends the version for approval. From then on it cannot be edited. **Withdraw** takes it back to draft.
5. The **Director approves** it, or **returns it to draft** with a reason, which Planning sees on the draft. The approval limits for estimates (Company settings > Approval limits) decide who approves. Today that is the Director alone. The person who started or submitted an estimate cannot approve it.
6. Once approved, the version is the **current budget**. The previous approved version is marked superseded and kept.

Only one version can be in draft or waiting for approval at a time. A draft can be deleted; anything submitted or approved is kept for good. **Export CSV** gives the lines of any version. A completed project's budget cannot change.

## Budget

The project's **Budget** tab shows the current baseline by cost code. Headings show the total of every code below them. **Compare with** an earlier approved version adds the previous amount and the change for each code. **Export CSV** downloads the budget.

**Planning > Budgets: all projects** lists every project you can see, with its current baseline, the date it was approved, and any version in progress.

## Things to confirm with the company

- Who approves estimates and up to what amount; today it is the Director alone (Q6).
- The real cost-code list; the demo list is in use until it is verified (Q8).
- Whether budget changes during a project should be a separate transfer document instead of a new estimate version (A111).
