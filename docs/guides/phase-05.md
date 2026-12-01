# Phase 5 user guide: project master and cost codes

Every record the software keeps (purchase orders, bills, stock, attendance) will belong to a project and a cost code. This phase adds the place where both are set up. Open them from the **Planning** page, or from **Project details** on any project.

## Project master

- **Project master** lists the projects you can see: everyone in Admin and Director sees all, others see the projects assigned to them. Search, filter by type and status, and export to Excel (CSV) if your role allows; exports are recorded in the audit log.
- **New project** (Planning by default): code, name, contract or development, city, state, client, site address, estimated start and completion dates, description. New projects start as **Planned**, and the person who created it is assigned to it.
- The **code** (2 to 12 capital letters, digits or hyphens, like `PRJ-007`) cannot be changed later, because document numbers carry it. Choose it carefully.
- **Contract or development** can be changed only while the project is planned.
- If someone else saved the project while you were editing, you are asked to reload instead of overwriting their change.

## Starting, holding and completing a project

Only roles with the projects **approve** permission (the Director by default) can change the status:

| From      | To                   | Notes                                          |
| --------- | -------------------- | ---------------------------------------------- |
| Planned   | Active (start)       | Needs the estimated start and completion dates |
| Planned   | On hold              | Needs a reason                                 |
| Active    | On hold or Completed | On hold needs a reason                         |
| On hold   | Active or Completed  | Completing needs the project to have started   |
| Completed | Active (reopen)      | Needs a reason                                 |

You choose the date it happened (today by default, never in the future). Starting records the actual start date, completing records the actual completion date, and reopening clears it. Every change is in the audit log.

A planned project with nothing recorded against it can be deleted by a role given the delete permission (no built-in role has it). Otherwise put it on hold.

## Blocks

A project can be split into **blocks**: towers, wings or phases (optional). Each has a short code (like `A1` or `W-B`), a name and an order. A block can be switched off; once records use it, it cannot be deleted.

## Cost codes

- **Cost codes** (Planning > Cost codes) is the company's standard list. Codes are dotted: `03` Concrete works is a heading, `03.02` RCC sits under it, and so on, up to four levels. Add the heading first.
- On a project's **Cost codes** tab you see the standard list plus the codes added for that project only (for example `05.04` Glass facade). A project code cannot repeat a standard code.
- A code with codes under it is a heading. Later phases book records only to codes with nothing under them, that are switched on and whose headings are switched on.
- The code itself never changes. Rename it, change its unit, or switch it off; delete it only while nothing uses it and nothing sits under it.
- The demo list is generic. The company's own list will be loaded before go-live.
