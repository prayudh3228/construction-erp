# Phase 9 user guide: schedule and completion tracking

Phase 9 adds a simple schedule to each project: a list of **tasks** (with a planned start and finish) and **milestones** (one key date). For every task the software keeps the plan, today's forecast and what actually happened, and it shows the project's **planned and forecast completion**, why work is late, and **alerts** for anything that needs attention.

## Who can do what (default roles)

| Role                            | Schedule                                                             |
| ------------------------------- | -------------------------------------------------------------------- |
| Planning                        | Add and change tasks and milestones, record progress, delete, export |
| Senior planner, Project manager | Everything Planning does, plus propose a baseline                    |
| Director                        | See, approve or send back a proposed baseline, export                |
| Site                            | See                                                                  |
| Everyone else                   | No access                                                            |

People see schedules only for the projects assigned to them. An Admin can change these rights on the Roles screen.

## The Schedule tab

Open a project and choose the **Schedule** tab. At the top:

- **Planned completion** is the project's estimated completion date from the project master.
- **Forecast completion** is the latest finish of all tasks (actual finish, or forecast for unfinished ones).
- **Against plan** shows how many days late or early that is.
- **Progress** is the average percent complete, weighted by how long each task is planned to take. It shows 100% only when everything is done.
- **Baseline** shows the baseline in force (B1, B2, ...) and who approved it and who proposed it.

Below are the alerts, the task list and a timeline (planned bar in grey, actual or forecast bar in dark blue, today as a red line, milestones as diamonds).

## Adding tasks and milestones

Use **Add task** (name, optional block, planned start and finish) or **Add milestone** (name and one planned date). Tasks keep the order they were added in; use the arrows to move one up or down. Until a baseline is approved, planned dates can be changed freely.

## Recording progress

Click **Record progress** on a task (or **Record milestone** for a milestone):

- Enter the percent complete and the **actual start** (progress can be recorded only after the Director has started the project, and dates cannot be in the future).
- When the task is finished, enter the **actual finish**; it becomes 100%.
- Change the **forecast finish** when the expected finish moves. If the task will finish after its planned finish, choose a **delay reason** from the company's list and add a note if useful. The reason is asked again each time the late date moves.
- If a task's forecast date has passed and it is not finished, enter a new forecast with the next update.
- Reopening a finished task needs a remark.

Every update is kept in the task's **History**, with who recorded it and when.

## Baselines (proposed by a senior planner or project manager, approved by the Director)

A senior planner or project manager chooses **Propose baseline**. A banner then shows the proposal, and the Director chooses **Approve** or **Send back** (with a reason, which the proposer sees). Until it is decided, the proposer can **Withdraw** it. Only one proposal can wait at a time, and nobody can approve their own proposal.

An approved baseline fixes the planned dates of all tasks, so slips show up against a fixed plan. After that, planned dates cannot be edited; Planning records forecasts and delay reasons instead. Tasks added later can be edited until the next baseline.

When the plan genuinely changes (for example revised drawings or a client change), a senior planner or project manager can **Propose re-baseline** with a reason, and the Director approves it as above. The baseline is taken from the schedule as it stands when the Director approves. The planned dates of unfinished tasks move to their forecasts (a task not yet started keeps its length). Finished tasks keep their dates, so their delays stay on record. Earlier baselines are kept.

Tasks that are in a baseline, or that have progress recorded, cannot be deleted. When a project is completed its schedule is frozen.

## Alerts

| Alert           | When                                                              |
| --------------- | ----------------------------------------------------------------- |
| Overdue         | The forecast finish has passed and the task is not done           |
| Not started     | The planned start has passed and the task has not started         |
| Running late    | The forecast finish is after the planned finish                   |
| Due soon        | A milestone is due within the "due soon" days (7 by default)      |
| No update       | A task in progress has had no progress recorded for over 14 days  |
| Completion late | The forecast completion is after the project's planned completion |
| No baseline     | The project has started but its schedule has no baseline          |

Alerts are shown on screen; there are no e-mails or phone notifications yet.

## All projects

**Planning > Schedules** lists every project you can see with its planned and forecast completion, days late or early, progress and alert counts, followed by all open alerts. Click a project code to open its schedule.

## Settings (Admin)

**Admin > Settings > Schedule** holds the delay reasons and the two alert windows. These are starting values; verify them with the company before go-live. Removing a reason does not change reasons already recorded.

## Export

**Export CSV** downloads the schedule with all dates, progress, days late and delay reasons (Planning and Director). Exports are recorded in the audit log.
