import { screen, waitFor, within, fireEvent } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { ApiRequestError } from '@/api/client';
import { axeViolations } from '@/test/axe';
import { roleAccess, signIn } from '@/test/fake-auth';
import { fakeSchedule } from '@/test/fake-schedule';
import { P_ACTIVE, P_DONE, P_PLANNED } from '@/test/fake-project-master';
import { renderApp } from '@/test/render-app';

type Access = Parameters<typeof signIn>[0];

async function open(access: Access = roleAccess('planning'), projectId = P_ACTIVE) {
  signIn(access, 'Test User');
  const app = renderApp(`/projects/${projectId}?tab=schedule`);
  await screen.findByRole('region', { name: 'Schedule' });
  return app;
}
/** Waits for the task table too (a project with tasks). */
async function openWithTasks(access: Access = roleAccess('planning'), projectId = P_ACTIVE) {
  const app = await open(access, projectId);
  await screen.findByRole('region', { name: 'Schedule tasks' });
  return app;
}

const table = () => within(screen.getByRole('region', { name: 'Schedule tasks' }));
const row = (name: string) => table().getByRole('row', { name });
const setDate = (el: HTMLElement, value: string) => fireEvent.change(el, { target: { value } });

describe('Project page: Schedule tab', () => {
  it('shows the tab with schedule:view and hides it without', async () => {
    signIn(roleAccess('finance'), 'Finance');
    const { unmount } = renderApp(`/projects/${P_ACTIVE}`);
    await screen.findByRole('tab', { name: 'BOQ' });
    expect(screen.queryByRole('tab', { name: 'Schedule' })).not.toBeInTheDocument();
    unmount();
    signIn(roleAccess('planning'));
    renderApp(`/projects/${P_ACTIVE}?tab=schedule`);
    expect(
      await screen.findByRole('tab', { name: 'Schedule', selected: true }),
    ).toBeInTheDocument();
  });

  it('shows completion, baseline and alerts for the demo project', async () => {
    await openWithTasks();
    const summary = screen.getByLabelText('Schedule summary');
    expect(within(summary).getByText('31-12-2027')).toBeInTheDocument();
    expect(within(summary).getByText('10-04-2027')).toBeInTheDocument();
    expect(within(summary).getByText('265 days early')).toBeInTheDocument();
    expect(within(summary).getByText('4 of 8')).toBeInTheDocument();
    expect(within(summary).getByText('B1 set 05-06-2025 by Demo Director')).toBeInTheDocument();
    expect(within(summary).getByRole('progressbar', { name: 'Overall progress' })).toHaveAttribute(
      'aria-valuenow',
    );

    const alerts = screen.getByRole('region', { name: 'Schedule' });
    const panel = within(alerts).getByRole('heading', { name: 'Alerts' }).parentElement!;
    expect(within(panel).getByText(/Services and finishes:/)).toBeInTheDocument();
    expect(within(panel).getAllByText('Running late').length).toBe(2);
    expect(within(panel).getByText('Not started')).toBeInTheDocument();
  });

  it('lists the tasks in order with delay, reason and milestone marks', async () => {
    await openWithTasks();
    const mob = row('Site mobilisation');
    expect(within(mob).getAllByText('09-06-2025').length).toBe(2);
    expect(within(mob).getByText('5 days late')).toBeInTheDocument();
    expect(within(mob).getByText('Material not delivered')).toBeInTheDocument();
    expect(within(mob).getByText('Done')).toBeInTheDocument();
    expect(within(row('Excavation and foundations')).getByText('Block A1')).toBeInTheDocument();
    const miles = row('Foundations complete');
    expect(within(miles).getByRole('img', { name: 'Milestone' })).toBeInTheDocument();
    expect(within(miles).getByText('3 days early')).toBeInTheDocument();
    const handover = row('Handover to client');
    expect(within(handover).getByText('10 days late')).toBeInTheDocument();
    expect(within(handover).getByText('Client decision or change')).toBeInTheDocument();
    // The state badge and the late-start alert both say "Not started".
    expect(within(row('Services and finishes')).getAllByText('Not started')).toHaveLength(2);
  });

  it('draws a timeline with a label for each task', async () => {
    await openWithTasks();
    const bar = screen.getByRole('img', { name: /^Site mobilisation: planned/ });
    expect(bar).toHaveAccessibleName(
      'Site mobilisation: planned 09-06-2025 to 15-07-2025; finished 20-07-2025',
    );
    expect(
      screen.getByRole('img', {
        name: /^Handover to client: milestone planned 31-03-2027, forecast 10-04-2027/,
      }),
    ).toBeInTheDocument();
    expect(screen.getByText(/Today \(08-12-2026\)/)).toBeInTheDocument();
  });

  it('lets Planning add a task and a milestone', async () => {
    const { user } = await openWithTasks();
    await user.click(screen.getByRole('button', { name: 'Add task' }));
    let dialog = await screen.findByRole('dialog', { name: 'Add task' });
    await user.click(within(dialog).getByRole('button', { name: 'Add task' }));
    expect(await within(dialog).findByText('Enter the name.')).toBeInTheDocument();
    expect(within(dialog).getByText('Enter the planned start.')).toBeInTheDocument();
    await user.type(within(dialog).getByLabelText(/^Name/), 'Landscaping');
    await user.selectOptions(within(dialog).getByLabelText('Block'), 'blk-1');
    setDate(within(dialog).getByLabelText(/^Planned start/), '2027-02-10');
    setDate(within(dialog).getByLabelText(/^Planned finish/), '2027-02-01');
    await user.click(within(dialog).getByRole('button', { name: 'Add task' }));
    expect(
      await within(dialog).findByText('The planned finish cannot be before the planned start.'),
    ).toBeInTheDocument();
    setDate(within(dialog).getByLabelText(/^Planned finish/), '2027-02-20');
    await user.click(within(dialog).getByRole('button', { name: 'Add task' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    const added = await screen.findByRole('row', { name: 'Landscaping' });
    expect(within(added).getByText('Block T1')).toBeInTheDocument();
    expect(within(added).getAllByText('10-02-2027').length).toBeGreaterThan(0);
    expect(within(added).getByText('Not started', { selector: 'span' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Add milestone' }));
    dialog = await screen.findByRole('dialog', { name: 'Add milestone' });
    expect(within(dialog).queryByLabelText(/^Planned start/)).not.toBeInTheDocument();
    await user.type(within(dialog).getByLabelText(/^Name/), 'Occupancy certificate');
    setDate(within(dialog).getByLabelText(/^Planned date/), '2027-03-15');
    await user.click(within(dialog).getByRole('button', { name: 'Add milestone' }));
    const milestone = await screen.findByRole('row', { name: 'Occupancy certificate' });
    expect(within(milestone).getByRole('img', { name: 'Milestone' })).toBeInTheDocument();
    expect(within(milestone).getAllByText('15-03-2027').length).toBeGreaterThan(0);
  });

  it('records progress; the delay reason appears only when the task will be late', async () => {
    fakeSchedule.seed(P_ACTIVE, {
      name: 'Fresh task',
      plannedStart: '2026-12-01',
      plannedFinish: '2026-12-20',
    });
    const { user } = await openWithTasks();
    await user.click(screen.getByRole('button', { name: 'Record progress for Fresh task' }));
    const dialog = await screen.findByRole('dialog', { name: 'Record progress' });
    const save = within(dialog).getByRole('button', { name: 'Save progress' });
    expect(save).toBeDisabled();
    expect(within(dialog).queryByLabelText(/^Delay reason/)).not.toBeInTheDocument();

    // 30% with no start date is a problem shown straight away.
    await user.clear(within(dialog).getByLabelText('Percent complete'));
    await user.type(within(dialog).getByLabelText('Percent complete'), '30');
    expect(await within(dialog).findByText('Enter the actual start date.')).toBeInTheDocument();
    expect(save).toBeDisabled();
    setDate(within(dialog).getByLabelText('Actual start'), '2026-12-02');
    await waitFor(() => expect(save).toBeEnabled());

    // A forecast after the plan needs a reason.
    setDate(within(dialog).getByLabelText('Forecast finish'), '2026-12-30');
    const reason = await within(dialog).findByLabelText(/^Delay reason/);
    expect(
      within(dialog).getByText(
        'The task will finish after its planned finish; choose the delay reason.',
      ),
    ).toBeInTheDocument();
    expect(save).toBeDisabled();
    await user.selectOptions(reason, 'Rain or weather');
    await waitFor(() => expect(save).toBeEnabled());
    await user.type(within(dialog).getByLabelText('Remark'), 'Monsoon');
    await user.click(save);
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    const r = await screen.findByRole('row', { name: 'Fresh task' });
    expect(within(r).getByText('10 days late')).toBeInTheDocument();
    expect(within(r).getByText('Rain or weather')).toBeInTheDocument();
    expect(within(r).getByText('30% done')).toBeInTheDocument();
    expect(within(r).getByText('In progress')).toBeInTheDocument();
  });

  it('records a milestone with its reached date and stops a future date', async () => {
    const { user } = await openWithTasks();
    await user.click(
      screen.getByRole('button', { name: 'Record progress for Handover to client' }),
    );
    const dialog = await screen.findByRole('dialog', { name: 'Record milestone' });
    expect(within(dialog).queryByLabelText('Percent complete')).not.toBeInTheDocument();
    setDate(within(dialog).getByLabelText('Reached on'), '2027-01-01');
    expect(
      await within(dialog).findByText('The actual finish cannot be in the future.'),
    ).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Save progress' })).toBeDisabled();
    setDate(within(dialog).getByLabelText('Reached on'), '2026-12-07');
    await waitFor(() =>
      expect(within(dialog).getByRole('button', { name: 'Save progress' })).toBeEnabled(),
    );
  });

  it('shows what the server says when it refuses a progress update', async () => {
    fakeSchedule.seed(P_ACTIVE, {
      name: 'Fresh task',
      plannedStart: '2026-12-01',
      plannedFinish: '2026-12-20',
    });
    fakeSchedule.recordProgress.mockRejectedValueOnce(
      new ApiRequestError(400, 'SCHEDULE_PROGRESS_REFUSED', 'The progress update was refused.', [
        'Record progress once the Director has started the project.',
      ]),
    );
    const { user } = await openWithTasks();
    await user.click(screen.getByRole('button', { name: 'Record progress for Fresh task' }));
    const dialog = await screen.findByRole('dialog', { name: 'Record progress' });
    await user.type(within(dialog).getByLabelText('Remark'), 'Site visit');
    await user.click(within(dialog).getByRole('button', { name: 'Save progress' }));
    expect(
      await within(dialog).findByText('Record progress once the Director has started the project.'),
    ).toBeInTheDocument();
  });

  it('tells the person when someone else changed the task', async () => {
    const t = fakeSchedule.seed(P_ACTIVE, {
      name: 'Fresh task',
      plannedStart: '2026-12-01',
      plannedFinish: '2026-12-20',
    });
    const { user } = await openWithTasks();
    await user.click(screen.getByRole('button', { name: 'Edit Fresh task' }));
    const dialog = await screen.findByRole('dialog', { name: 'Edit task' });
    fakeSchedule.touch(t.id);
    await user.type(within(dialog).getByLabelText(/^Name/), ' two');
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    expect(await within(dialog).findByText(/Someone else changed this task/)).toBeInTheDocument();
  });

  it('fixes planned dates once a task is in a baseline, and explains why', async () => {
    fakeSchedule.seed(P_ACTIVE, {
      name: 'Fresh task',
      plannedStart: '2026-12-01',
      plannedFinish: '2026-12-20',
    });
    const { user } = await openWithTasks();
    await user.click(screen.getByRole('button', { name: 'Edit Podium and parking' }));
    let dialog = await screen.findByRole('dialog', { name: 'Edit task' });
    expect(within(dialog).getByLabelText(/^Planned start/)).toBeDisabled();
    expect(within(dialog).getByLabelText(/^Planned finish/)).toBeDisabled();
    expect(within(dialog).getByText(/fixed by baseline B1/)).toBeInTheDocument();
    await user.clear(within(dialog).getByLabelText(/^Name/));
    await user.type(within(dialog).getByLabelText(/^Name/), 'Podium and car park');
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    expect(await screen.findByRole('row', { name: 'Podium and car park' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Edit Fresh task' }));
    dialog = await screen.findByRole('dialog', { name: 'Edit task' });
    expect(within(dialog).getByLabelText(/^Planned start/)).toBeEnabled();
    expect(within(dialog).queryByText(/fixed by baseline/)).not.toBeInTheDocument();
  });

  it('moves a task up and down', async () => {
    const { user } = await openWithTasks();
    await user.click(screen.getByRole('button', { name: 'Move Podium and parking up' }));
    await waitFor(() => {
      const names = table()
        .getAllByRole('row')
        .map((r) => r.getAttribute('aria-label'));
      expect(names.indexOf('Podium and parking')).toBeLessThan(
        names.indexOf('Superstructure, block A2'),
      );
    });
    expect(screen.getByRole('button', { name: 'Move Site mobilisation up' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Move Handover to client down' })).toBeDisabled();
  });

  it('lists the updates of a task in its history', async () => {
    const { user } = await openWithTasks();
    await user.click(screen.getByRole('button', { name: 'History of Superstructure, block A2' }));
    const dialog = await screen.findByRole('dialog', { name: 'History' });
    const hist = await within(dialog).findByRole('table', { name: 'Task history' });
    const r = within(hist).getAllByRole('row')[1]!;
    expect(within(r).getByText('28-11-2026')).toBeInTheDocument();
    expect(within(r).getByText('Site User')).toBeInTheDocument();
    expect(within(r).getByText('Progress 0% → 85%')).toBeInTheDocument();
    expect(within(r).getByText('Forecast finish 15-12-2026 → 10-01-2027')).toBeInTheDocument();
    expect(within(r).getByText('Labour shortage')).toBeInTheDocument();
    expect(within(r).getByText('Shuttering gang moved to A1 for six weeks')).toBeInTheDocument();
  });

  it('offers delete only for a fresh task, and deletes it', async () => {
    fakeSchedule.seed(P_ACTIVE, {
      name: 'Fresh task',
      plannedStart: '2026-12-01',
      plannedFinish: '2026-12-20',
    });
    const { user } = await openWithTasks();
    expect(
      screen.queryByRole('button', { name: 'Delete Site mobilisation' }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Delete Services and finishes' }),
    ).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Delete Fresh task' }));
    const dialog = await screen.findByRole('dialog', { name: 'Delete Fresh task?' });
    await user.click(within(dialog).getByRole('button', { name: 'Delete task' }));
    await waitFor(() =>
      expect(screen.queryByRole('row', { name: 'Fresh task' })).not.toBeInTheDocument(),
    );
  });

  it('exports the schedule as CSV', async () => {
    const { user } = await openWithTasks();
    await user.click(screen.getByRole('button', { name: 'Export CSV' }));
    await waitFor(() => expect(fakeSchedule.exportCsv).toHaveBeenCalledWith(P_ACTIVE));
  });

  it('gives Planning no propose button', async () => {
    await openWithTasks();
    expect(screen.queryByRole('button', { name: 'Propose re-baseline' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Propose baseline' })).not.toBeInTheDocument();
  });

  it('lets a senior planner propose a re-baseline, asking for a reason', async () => {
    const { user } = await openWithTasks(roleAccess('senior_planner'));
    await user.click(screen.getByRole('button', { name: 'Propose re-baseline' }));
    const dialog = await screen.findByRole('dialog', { name: 'Propose re-baseline' });
    await user.click(within(dialog).getByRole('button', { name: 'Propose re-baseline' }));
    expect(
      await within(dialog).findByText('Say why the schedule is re-baselined.'),
    ).toBeInTheDocument();
    expect(fakeSchedule.proposeBaseline).not.toHaveBeenCalled();
    await user.type(within(dialog).getByLabelText(/^Reason/), 'Client changed the facade');
    await user.click(within(dialog).getByRole('button', { name: 'Propose re-baseline' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(fakeSchedule.proposeBaseline).toHaveBeenCalledWith({
      projectId: P_ACTIVE,
      reason: 'Client changed the facade',
      expectedBaselineVersion: 1,
    });
    const note = await screen.findByRole('note', { name: 'Baseline proposal' });
    expect(within(note).getByText(/Baseline B2 proposed by Test User on /)).toBeInTheDocument();
    expect(within(note).getByText('Reason: Client changed the facade')).toBeInTheDocument();
    expect(within(note).getByText('Waiting for the Director’s approval.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Propose re-baseline' })).not.toBeInTheDocument();
    expect(within(note).queryByRole('button', { name: 'Approve' })).not.toBeInTheDocument();
    expect(within(note).getByRole('button', { name: 'Withdraw' })).toBeInTheDocument();
  });

  it('lets a senior planner propose a first baseline without a reason', async () => {
    fakeSchedule.seed(P_PLANNED, {
      name: 'Survey',
      plannedStart: '2027-02-01',
      plannedFinish: '2027-02-28',
    });
    const { user } = await openWithTasks(roleAccess('senior_planner'), P_PLANNED);
    await user.click(screen.getByRole('button', { name: 'Propose baseline' }));
    const dialog = await screen.findByRole('dialog', { name: 'Propose baseline' });
    expect(within(dialog).queryByLabelText(/^Reason/)).not.toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Propose baseline' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    const note = await screen.findByRole('note', { name: 'Baseline proposal' });
    expect(within(note).getByText(/Baseline B1 proposed by/)).toBeInTheDocument();
  });

  it('lets the proposer withdraw, then propose again', async () => {
    fakeSchedule.seed(P_PLANNED, {
      name: 'Survey',
      plannedStart: '2027-02-01',
      plannedFinish: '2027-02-28',
    });
    const { user } = await openWithTasks(roleAccess('project_manager'), P_PLANNED);
    await user.click(screen.getByRole('button', { name: 'Propose baseline' }));
    const dialog = await screen.findByRole('dialog', { name: 'Propose baseline' });
    await user.click(within(dialog).getByRole('button', { name: 'Propose baseline' }));
    await user.click(await screen.findByRole('button', { name: 'Withdraw' }));
    await waitFor(() => expect(fakeSchedule.withdrawBaseline).toHaveBeenCalled());
    expect(await screen.findByRole('button', { name: 'Propose baseline' })).toBeInTheDocument();
    expect(screen.queryByRole('note', { name: 'Baseline proposal' })).not.toBeInTheDocument();
  });

  it('lets the Director approve a proposal from someone else', async () => {
    signIn(roleAccess('senior_planner'), 'Sena Planner', { id: 'user-sena' });
    await fakeSchedule.proposeBaseline({
      projectId: P_ACTIVE,
      reason: 'Client changed the facade',
      expectedBaselineVersion: 1,
    });
    const { user } = await openWithTasks(roleAccess('director'));
    expect(screen.queryByRole('button', { name: 'Add task' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Propose re-baseline' })).not.toBeInTheDocument();
    const note = await screen.findByRole('note', { name: 'Baseline proposal' });
    expect(within(note).getByText(/Baseline B2 proposed by Sena Planner on /)).toBeInTheDocument();
    await user.click(within(note).getByRole('button', { name: 'Approve' }));
    await waitFor(() => expect(fakeSchedule.approveBaseline).toHaveBeenCalled());
    const summary = screen.getByLabelText('Schedule summary');
    expect(await within(summary).findByText(/^B2 set .* by Test User$/)).toBeInTheDocument();
    expect(screen.queryByRole('note', { name: 'Baseline proposal' })).not.toBeInTheDocument();
    // The slipped handover now has its forecast as its plan.
    await waitFor(() =>
      expect(within(row('Handover to client')).getByText('On time')).toBeInTheDocument(),
    );
  });

  it('needs a reason to send a proposal back, and then shows the note', async () => {
    signIn(roleAccess('senior_planner'), 'Sena Planner', { id: 'user-sena' });
    await fakeSchedule.proposeBaseline({
      projectId: P_ACTIVE,
      reason: 'Client changed the facade',
      expectedBaselineVersion: 1,
    });
    const { user } = await openWithTasks(roleAccess('director'));
    await user.click(await screen.findByRole('button', { name: 'Send back' }));
    const dialog = await screen.findByRole('dialog', { name: 'Send back baseline' });
    await user.click(within(dialog).getByRole('button', { name: 'Send back' }));
    expect(await within(dialog).findByText('Say why it is sent back.')).toBeInTheDocument();
    expect(fakeSchedule.rejectBaseline).not.toHaveBeenCalled();
    await user.type(within(dialog).getByLabelText(/^Reason/), 'Dates too tight');
    await user.click(within(dialog).getByRole('button', { name: 'Send back' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(fakeSchedule.rejectBaseline).toHaveBeenCalledWith(expect.any(String), {
      reason: 'Dates too tight',
    });
    expect(
      await screen.findByText('Last proposal sent back by Test User: Dates too tight'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('note', { name: 'Baseline proposal' })).not.toBeInTheDocument();
  });

  it('gives the proposer no approve button, even with approve rights', async () => {
    const { user } = await openWithTasks({ all: true });
    await user.click(screen.getByRole('button', { name: 'Propose re-baseline' }));
    const dialog = await screen.findByRole('dialog', { name: 'Propose re-baseline' });
    await user.type(within(dialog).getByLabelText(/^Reason/), 'Own change');
    await user.click(within(dialog).getByRole('button', { name: 'Propose re-baseline' }));
    const note = await screen.findByRole('note', { name: 'Baseline proposal' });
    expect(within(note).queryByRole('button', { name: 'Approve' })).not.toBeInTheDocument();
    expect(within(note).queryByRole('button', { name: 'Send back' })).not.toBeInTheDocument();
    expect(
      within(note).getByText('You proposed this baseline, so someone else must approve it.'),
    ).toBeInTheDocument();
    expect(within(note).getByRole('button', { name: 'Withdraw' })).toBeInTheDocument();
  });

  it('is read-only for Site, who can still open the history', async () => {
    await openWithTasks(roleAccess('site'));
    expect(screen.queryByRole('button', { name: 'Add task' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add milestone' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Export CSV' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Record progress for/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Edit / })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Move / })).not.toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'History of Site mobilisation' }),
    ).toBeInTheDocument();
  });

  it('freezes the schedule of a completed project', async () => {
    fakeSchedule.seed(P_DONE, {
      name: 'Final handover',
      kind: 'milestone',
      plannedStart: '2025-01-01',
      plannedFinish: '2025-01-01',
      forecastFinish: '2025-02-01',
      actualStart: '2025-02-01',
      actualFinish: '2025-02-01',
      percentComplete: 100,
    });
    await openWithTasks(roleAccess('planning'), P_DONE);
    expect(
      screen.getByText('This project is completed; its schedule is frozen.'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add task' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Edit / })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Record progress for/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Delete / })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'History of Final handover' })).toBeInTheDocument();
  });

  it('shows an empty state with the add buttons when there are no tasks', async () => {
    await open(roleAccess('planning'), P_PLANNED);
    expect(await screen.findByText('No tasks yet')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Add task' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Add milestone' })).toBeInTheDocument();
    expect(screen.getByText('No alerts')).toBeInTheDocument();
  });

  it('shows an error state when the schedule cannot load', async () => {
    fakeSchedule.view.mockRejectedValue(new Error('down'));
    await open().catch(() => {});
    expect(await screen.findByRole('button', { name: 'Try again' })).toBeInTheDocument();
  });

  it('has no axe violations', async () => {
    const { container } = await openWithTasks();
    expect(await axeViolations(container)).toEqual([]);
  });
});
