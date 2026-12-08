import { DEMO_SCHEDULES } from '@erp/shared/demo';
import { type Seed } from './seeds';

const day = (iso: string | null) => (iso ? new Date(`${iso}T00:00:00.000Z`) : null);
/** 18:00 in India on a day. */
const evening = (iso: string) => new Date(`${iso}T12:30:00.000Z`);

/**
 * FAKE Phase 9 data: PRJ-001 has a schedule baselined by the Director (some tasks late with
 * reasons, the handover forecast after the planned completion); PRJ-002 has a short schedule
 * with no baseline yet.
 */
export function demoScheduleSeed(): Seed {
  return {
    name: '0010-demo-schedule',
    description: 'Demo schedules with progress, delays and a baseline (all fake).',
    async run(tx) {
      const users = new Map(
        (
          await tx.user.findMany({
            where: { username: { in: ['demo.planning', 'demo.director'] } },
            select: { id: true, username: true, displayName: true },
          })
        ).map((u) => [u.username, u]),
      );
      const planner = users.get('demo.planning');
      const director = users.get('demo.director');
      for (const s of DEMO_SCHEDULES) {
        const project = await tx.project.findUnique({ where: { code: s.projectCode } });
        if (!project) continue;
        const blocks = new Map(
          (await tx.projectBlock.findMany({ where: { projectId: project.id } })).map((b) => [
            b.code,
            b.id,
          ]),
        );
        const version = s.baselineOn ? 1 : null;
        let position = 0;
        let finish: string | null = null;
        for (const d of s.tasks) {
          position += 1;
          if (finish === null || d.plannedFinish > finish) finish = d.plannedFinish;
          const task = await tx.scheduleTask.create({
            data: {
              projectId: project.id,
              blockId: d.block ? (blocks.get(d.block) ?? null) : null,
              position,
              kind: d.kind === 'task' ? 'TASK' : 'MILESTONE',
              name: d.name,
              plannedStart: day(d.plannedStart)!,
              plannedFinish: day(d.plannedFinish)!,
              forecastFinish: day(d.forecastFinish)!,
              actualStart: day(d.actualStart),
              actualFinish: day(d.actualFinish),
              percentComplete: d.percentComplete,
              delayReason: d.delayReason,
              delayNote: d.delayNote,
              baselineVersion: version,
              lastProgressAt: d.lastProgressOn ? evening(d.lastProgressOn) : null,
              createdById: planner?.id ?? null,
              createdByName: planner?.displayName ?? 'Demo Planning',
            },
          });
          if (d.lastProgressOn) {
            await tx.scheduleUpdate.create({
              data: {
                taskId: task.id,
                kind: 'progress',
                percentBefore: 0,
                percentAfter: d.percentComplete,
                forecastBefore: day(d.plannedFinish)!,
                forecastAfter: day(d.forecastFinish)!,
                plannedFinishBefore: day(d.plannedFinish)!,
                plannedFinishAfter: day(d.plannedFinish)!,
                actualStart: day(d.actualStart),
                actualFinish: day(d.actualFinish),
                delayReason: d.delayReason,
                delayNote: d.delayNote,
                note: 'Demo progress',
                byId: planner?.id ?? null,
                byName: planner?.displayName ?? 'Demo Planning',
                createdAt: evening(d.lastProgressOn),
              },
            });
          }
        }
        if (s.baselineOn) {
          await tx.scheduleBaseline.create({
            data: {
              projectId: project.id,
              version: 1,
              taskCount: s.tasks.length,
              scheduleFinish: day(finish),
              setById: director?.id ?? null,
              setByName: director?.displayName ?? 'Demo Director',
              createdAt: evening(s.baselineOn),
            },
          });
        }
      }
    },
  };
}
