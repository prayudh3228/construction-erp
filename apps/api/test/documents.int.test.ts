import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { AuthService } from '../src/auth/auth.service';
import { hashPassword } from '../src/auth/password-hasher';
import { PrismaService } from '../src/prisma/prisma.service';
import { FakeClock, createTestApp } from './app';

/**
 * Phase 7: project intake (record, decide, make a project), project documents (folders, upload,
 * versions, rename and move, delete and restore, download), the BOQ (import, rates as tender
 * pricing, editing a draft, approval, revisions, export), and the database guards behind them.
 */

const PREFIX = 'zz.docs.';
const CODE = 'ZZD-';
const ROLE = 'zz_docs_only';
const TITLE = 'ZZ intake ';
// 07-12-2026, 10:00 in India.
const clock = new FakeClock(new Date('2026-12-07T04:30:00.000Z'));

let app: INestApplication;
let prisma: PrismaService;
let storageDir: string;
let seq = 0;
const http = () => request(app.getHttpServer());

interface Actor {
  id: string;
  token: string;
}

async function makeUser(role: string): Promise<Actor> {
  seq += 1;
  const user = await prisma.user.create({
    data: {
      username: `${PREFIX}${Date.now()}.${seq}`,
      displayName: `Docs Tester ${seq}`,
      passwordHash: await hashPassword('river stone lantern 47', 12),
      roleKey: role,
      totpEnabledAt: new Date(),
    },
  });
  const { token } = await app.get(AuthService).openSession(user, 'mobile', {});
  return { id: user.id, token };
}

function as(actor: Actor) {
  const auth = (r: request.Test) =>
    r.set('Authorization', `Bearer ${actor.token}`).set('x-erp-client', 'mobile');
  return {
    get: (path: string) => auth(http().get(`/api${path}`)),
    post: (path: string, body: object) => auth(http().post(`/api${path}`)).send(body),
    patch: (path: string, body: object) => auth(http().patch(`/api${path}`)).send(body),
    put: (path: string, body: object) => auth(http().put(`/api${path}`)).send(body),
    delete: (path: string) => auth(http().delete(`/api${path}`)),
    upload: (path: string, data: Buffer) =>
      auth(http().post(`/api${path}`))
        .set('Content-Type', 'application/octet-stream')
        .send(data),
  };
}

let n = 0;
function newCode(): string {
  n += 1;
  return `${CODE}${String(Date.now() % 10000)}${n}`.slice(0, 12);
}

const PDF = Buffer.from('%PDF-1.7\n1 0 obj << >> endobj\n%%EOF\n');
const PDF2 = Buffer.from('%PDF-1.7\n2 0 obj << /Second true >> endobj\n%%EOF\n');
const EXE = Buffer.from([0x4d, 0x5a, 0x90, 0x00, 0x03, 0x00]);

const INTAKE = {
  type: 'contract',
  source: 'tender',
  receivedOn: '2026-12-02',
  dueOn: '2026-12-20',
  city: 'Pune',
  stateCode: '27',
  clientName: 'Demo Client (test)',
  estimatedValue: '12500000000',
  estimatedStart: '2027-01-15',
  estimatedCompletion: '2028-03-31',
  scope: 'Test warehouse.',
};

async function cleanup() {
  const projects = await prisma.project.findMany({
    where: { code: { startsWith: CODE } },
    select: { id: true },
  });
  const ids = projects.map((p) => p.id);
  const intakes = await prisma.projectIntake.findMany({
    where: { title: { startsWith: TITLE } },
    select: { id: true },
  });
  const intakeIds = intakes.map((i) => i.id);
  // Versions, approved BOQs and converted intakes are guarded by triggers; tests switch them off
  // for their own rows only (replica mode needs the database owner, as tests run).
  await prisma.$transaction(async (tx) => {
    await tx.$executeRawUnsafe('SET LOCAL session_replication_role = replica');
    await tx.documentVersion.deleteMany({
      where: {
        document: { OR: [{ projectId: { in: ids } }, { intakeId: { in: intakeIds } }] },
      },
    });
    await tx.document.deleteMany({
      where: { OR: [{ projectId: { in: ids } }, { intakeId: { in: intakeIds } }] },
    });
    await tx.boqItem.deleteMany({ where: { boq: { projectId: { in: ids } } } });
    await tx.boq.deleteMany({ where: { projectId: { in: ids } } });
    await tx.projectIntake.deleteMany({ where: { id: { in: intakeIds } } });
    await tx.documentFolder.deleteMany({ where: { projectId: { in: ids } } });
    await tx.costCode.deleteMany({ where: { projectId: { in: ids } } });
    await tx.numberCounter.deleteMany({ where: { scopeKey: { in: ids } } });
    await tx.project.deleteMany({ where: { id: { in: ids } } });
  });
  await prisma.user.deleteMany({ where: { username: { startsWith: PREFIX } } });
}

beforeAll(async () => {
  storageDir = mkdtempSync(join(tmpdir(), 'erp-docs-'));
  app = await createTestApp({ DOCUMENT_STORAGE_DIR: storageDir }, { clock });
  prisma = app.get(PrismaService);
  await cleanup();
  await prisma.role.deleteMany({ where: { key: ROLE } });
  // Documents without tender pricing: may import and edit BOQs, never see or set rates.
  await prisma.role.create({
    data: {
      key: ROLE,
      name: 'ZZ documents only',
      requiresMfa: false,
      permissions: {
        create: [
          ...['view', 'create', 'edit', 'export'].map((action) => ({
            module: 'documents',
            action,
          })),
          // Also deletes planned projects (no built-in role does by default).
          ...['view', 'delete'].map((action) => ({ module: 'projects', action })),
        ],
      },
    },
  });
});

afterEach(cleanup);

afterAll(async () => {
  await cleanup();
  await prisma.role.deleteMany({ where: { key: ROLE } });
  await prisma.documentSettings.update({
    where: { id: 1 },
    data: {
      maxFileMb: 25,
      defaultFolders: [
        'Tender and intake',
        'Contract and agreements',
        'Drawings',
        'BOQ and estimates',
        'Approvals and permits',
        'Correspondence',
        'Site photos',
      ],
    },
  });
  await app.close();
  rmSync(storageDir, { recursive: true, force: true });
});

async function lastAudit(event: string) {
  return prisma.auditEvent.findFirst({ where: { event }, orderBy: { seq: 'desc' } });
}

/** A project made by Planning through the API (so it has the default folders). */
async function newProject(planning: Actor) {
  const res = await as(planning)
    .post('/projects', { code: newCode(), name: 'Docs test', type: 'contract', city: 'Pune' })
    .expect(201);
  const folders = await as(planning).get(`/document-folders?projectId=${res.body.id}`).expect(200);
  return {
    id: res.body.id as string,
    code: res.body.code as string,
    folder: (name: string) =>
      (folders.body as { id: string; name: string }[]).find((f) => f.name === name)!.id,
  };
}

describe('project intake', () => {
  it('is recorded, approved by the Director and made into a project with its papers', async () => {
    const planning = await makeUser('planning');
    const director = await makeUser('director');
    const created = await as(planning)
      .post('/intakes', { ...INTAKE, title: `${TITLE}warehouse` })
      .expect(201);
    expect(created.body).toMatchObject({
      status: 'open',
      estimatedValue: '12500000000',
      receivedOn: '2026-12-02',
      documentCount: 0,
    });
    expect(created.body.number).toMatch(/^INT\/2026-27\/\d{4}$/);
    expect(await lastAudit('intake.created')).toMatchObject({ entityId: created.body.id });
    const id = created.body.id as string;

    // Papers on the intake.
    const paper = await as(planning)
      .upload(`/documents?intakeId=${id}&fileName=Tender%20notice.pdf`, PDF)
      .expect(201);
    expect(paper.body).toMatchObject({ intakeId: id, projectId: null, title: 'Tender notice' });

    // Edit while open; a stale edit is refused.
    const edited = await as(planning)
      .patch(`/intakes/${id}`, { city: 'Nashik', expectedUpdatedAt: created.body.updatedAt })
      .expect(200);
    expect(edited.body.city).toBe('Nashik');
    await as(planning)
      .patch(`/intakes/${id}`, { city: 'Pune', expectedUpdatedAt: created.body.updatedAt })
      .expect(409);

    // Planning cannot decide; the Director can.
    await as(planning)
      .post(`/intakes/${id}/decision`, {
        decision: 'approve',
        expectedUpdatedAt: edited.body.updatedAt,
      })
      .expect(403);
    const approved = await as(director)
      .post(`/intakes/${id}/decision`, {
        decision: 'approve',
        expectedUpdatedAt: edited.body.updatedAt,
      })
      .expect(201);
    expect(approved.body).toMatchObject({ status: 'approved', decidedByName: expect.any(String) });

    // Approved intakes are not edited; the Director cannot make projects (no documents edit).
    await as(planning)
      .patch(`/intakes/${id}`, { city: 'Pune', expectedUpdatedAt: approved.body.updatedAt })
      .expect(409);
    await as(director)
      .post(`/intakes/${id}/convert`, {
        code: newCode(),
        expectedUpdatedAt: approved.body.updatedAt,
      })
      .expect(403);

    const code = newCode();
    const converted = await as(planning)
      .post(`/intakes/${id}/convert`, {
        code: code.toLowerCase(),
        expectedUpdatedAt: approved.body.updatedAt,
      })
      .expect(201);
    expect(converted.body).toMatchObject({ status: 'converted', projectCode: code });
    const projectId = converted.body.projectId as string;
    const project = await as(planning).get(`/projects/${projectId}`).expect(200);
    expect(project.body).toMatchObject({
      status: 'planned',
      name: `${TITLE}warehouse`,
      city: 'Nashik',
      clientName: 'Demo Client (test)',
      estimatedStart: '2027-01-15',
    });
    // The paper moved to the project's intake folder.
    const folders = await as(planning).get(`/document-folders?projectId=${projectId}`).expect(200);
    const intakeFolder = folders.body.find((f: { name: string }) => f.name === 'Tender and intake');
    expect(intakeFolder.documentCount).toBe(1);
    const moved = await as(planning).get(`/documents/${paper.body.id}`).expect(200);
    expect(moved.body).toMatchObject({
      projectId,
      intakeId: null,
      folderId: intakeFolder.id,
    });
    expect(await lastAudit('intake.converted')).toMatchObject({ projectId });

    // Final: no second project, no new papers, no decisions, no delete.
    await as(planning)
      .post(`/intakes/${id}/convert`, {
        code: newCode(),
        expectedUpdatedAt: converted.body.updatedAt,
      })
      .expect(409);
    await as(planning).upload(`/documents?intakeId=${id}&fileName=late.pdf`, PDF).expect(409);
    await as(director)
      .post(`/intakes/${id}/decision`, {
        decision: 'reopen',
        note: 'x',
        expectedUpdatedAt: converted.body.updatedAt,
      })
      .expect(409);
    await as(planning).delete(`/intakes/${id}`).expect(409);
    // A project made from an intake is kept (the intake points at it).
    const deleter = await makeUser(ROLE);
    await prisma.projectAssignment.create({ data: { userId: deleter.id, projectId } });
    await as(deleter).delete(`/projects/${projectId}`).expect(409);
    await expect(
      prisma.projectIntake.update({ where: { id }, data: { status: 'OPEN', projectId: null } }),
    ).rejects.toThrow();
  });

  it('needs a reason to decline or reopen, and deletes only open intakes without papers', async () => {
    const planning = await makeUser('planning');
    const director = await makeUser('director');
    const site = await makeUser('site');
    const a = await as(planning)
      .post('/intakes', { ...INTAKE, title: `${TITLE}mall` })
      .expect(201);
    await as(director)
      .post(`/intakes/${a.body.id}/decision`, {
        decision: 'decline',
        expectedUpdatedAt: a.body.updatedAt,
      })
      .expect(409);
    const declined = await as(director)
      .post(`/intakes/${a.body.id}/decision`, {
        decision: 'decline',
        note: 'Too far away',
        expectedUpdatedAt: a.body.updatedAt,
      })
      .expect(201);
    expect(declined.body).toMatchObject({ status: 'declined', decisionNote: 'Too far away' });
    // Making a project from a declined intake is refused.
    await as(planning)
      .post(`/intakes/${a.body.id}/convert`, {
        code: newCode(),
        expectedUpdatedAt: declined.body.updatedAt,
      })
      .expect(409);
    const reopened = await as(director)
      .post(`/intakes/${a.body.id}/decision`, {
        decision: 'reopen',
        note: 'Client came back',
        expectedUpdatedAt: declined.body.updatedAt,
      })
      .expect(201);
    expect(reopened.body).toMatchObject({ status: 'open', decidedByName: null });

    // Site may look, not record.
    await as(site).get('/intakes').expect(200);
    await as(site)
      .post('/intakes', { ...INTAKE, title: `${TITLE}nope` })
      .expect(403);
    // Future dates and bad amounts are refused.
    await as(planning)
      .post('/intakes', { ...INTAKE, title: `${TITLE}future`, receivedOn: '2026-12-09' })
      .expect(400);

    await as(planning).upload(`/documents?intakeId=${a.body.id}&fileName=a.pdf`, PDF).expect(201);
    await as(planning).delete(`/intakes/${a.body.id}`).expect(409);
    const b = await as(planning)
      .post('/intakes', { ...INTAKE, title: `${TITLE}empty` })
      .expect(201);
    await as(planning).delete(`/intakes/${b.body.id}`).expect(204);
    expect(await lastAudit('intake.deleted')).toMatchObject({ entityId: b.body.id });

    const csv = await as(planning).get('/intakes/export').expect(200);
    expect(csv.text).toContain(`${TITLE}mall`);
  });
});

describe('project documents', () => {
  it('uploads, versions, renames, moves, deletes, restores and downloads files', async () => {
    const planning = await makeUser('planning');
    const p = await newProject(planning);
    const drawings = p.folder('Drawings');
    const up = await as(planning)
      .upload(
        `/documents?projectId=${p.id}&folderId=${drawings}&fileName=${encodeURIComponent('C:\\x\\Site plan.pdf')}&note=First`,
        PDF,
      )
      .expect(201);
    expect(up.body).toMatchObject({
      title: 'Site plan',
      versionCount: 1,
      current: { versionNo: 1, fileName: 'Site plan.pdf', contentType: 'application/pdf' },
      sameContentAs: [],
    });
    const id = up.body.id as string;
    expect(await lastAudit('document.uploaded')).toMatchObject({ entityId: id, projectId: p.id });

    // Same bytes again: saved, with a note about the twin.
    const twin = await as(planning)
      .upload(`/documents?projectId=${p.id}&folderId=${drawings}&fileName=copy.pdf`, PDF)
      .expect(201);
    expect(twin.body.sameContentAs).toEqual([{ id, title: 'Site plan' }]);

    // Refused files.
    const exe = await as(planning)
      .upload(`/documents?projectId=${p.id}&folderId=${drawings}&fileName=setup.exe`, EXE)
      .expect(400);
    expect(exe.body.code).toBe('FILE_REFUSED');
    await as(planning)
      .upload(`/documents?projectId=${p.id}&folderId=${drawings}&fileName=fake.pdf`, EXE)
      .expect(400);

    // New version: stale refused, then version 2.
    await as(planning)
      .upload(
        `/documents/${id}/versions?fileName=Site%20plan%20r2.pdf&expectedUpdatedAt=2020-01-01T00:00:00.000Z`,
        PDF2,
      )
      .expect(409);
    const v2 = await as(planning)
      .upload(
        `/documents/${id}/versions?fileName=Site%20plan%20r2.pdf&expectedUpdatedAt=${up.body.updatedAt}`,
        PDF2,
      )
      .expect(201);
    expect(v2.body).toMatchObject({ versionCount: 2, current: { versionNo: 2 } });
    const detail = await as(planning).get(`/documents/${id}`).expect(200);
    expect(detail.body.versions.map((v: { versionNo: number }) => v.versionNo)).toEqual([2, 1]);

    const d2 = await as(planning)
      .get(`/documents/${id}/download`)
      .buffer(true)
      .parse((res, cb) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      })
      .expect(200);
    expect(Buffer.compare(d2.body as Buffer, PDF2)).toBe(0);
    expect(d2.headers['content-disposition']).toContain('Site plan r2.pdf');
    expect(d2.headers['content-security-policy']).toContain('sandbox');
    const d1 = await as(planning)
      .get(`/documents/${id}/download?version=1`)
      .buffer(true)
      .parse((res, cb) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      })
      .expect(200);
    expect(Buffer.compare(d1.body as Buffer, PDF)).toBe(0);

    // Rename and move.
    const moved = await as(planning)
      .patch(`/documents/${id}`, {
        title: 'Site plan (approved)',
        folderId: p.folder('Approvals and permits'),
        expectedUpdatedAt: v2.body.updatedAt,
      })
      .expect(200);
    expect(moved.body).toMatchObject({
      title: 'Site plan (approved)',
      folderId: p.folder('Approvals and permits'),
    });

    // Search across the project.
    const found = await as(planning).get(`/documents?projectId=${p.id}&q=approved`).expect(200);
    expect(found.body.map((d: { id: string }) => d.id)).toEqual([id]);

    // Delete, look in the deleted list, restore.
    await as(planning).delete(`/documents/${id}`).expect(204);
    const live = await as(planning).get(`/documents?projectId=${p.id}`).expect(200);
    expect(live.body.map((d: { id: string }) => d.id)).not.toContain(id);
    const bin = await as(planning).get(`/documents?projectId=${p.id}&deleted=true`).expect(200);
    expect(bin.body.map((d: { id: string }) => d.id)).toEqual([id]);
    await as(planning).get(`/documents/${id}/download`).expect(409);
    // A folder holding a deleted file stays.
    await as(planning)
      .delete(`/document-folders/${p.folder('Approvals and permits')}`)
      .expect(409);
    await as(planning).post(`/documents/${id}/restore`, {}).expect(201);
    await as(planning).get(`/documents/${id}/download`).expect(200);

    // Versions are a permanent record.
    await expect(
      prisma.documentVersion.deleteMany({ where: { documentId: id } }),
    ).rejects.toThrow();
  });

  it('keeps files of unassigned projects hidden and follows permissions', async () => {
    const planning = await makeUser('planning');
    const other = await makeUser('planning');
    const site = await makeUser('site');
    const p = await newProject(planning);
    const up = await as(planning)
      .upload(`/documents?projectId=${p.id}&folderId=${p.folder('Drawings')}&fileName=a.pdf`, PDF)
      .expect(201);
    await as(other).get(`/documents/${up.body.id}`).expect(404);
    await as(other).get(`/documents/${up.body.id}/download`).expect(404);
    await as(other).get(`/document-folders?projectId=${p.id}`).expect(404);
    await as(other)
      .upload(`/documents?projectId=${p.id}&folderId=${p.folder('Drawings')}&fileName=b.pdf`, PDF)
      .expect(404);
    // Site (documents view only) on an assigned project: may look and download, not upload.
    await prisma.projectAssignment.create({ data: { userId: site.id, projectId: p.id } });
    await as(site).get(`/documents/${up.body.id}/download`).expect(200);
    await as(site)
      .upload(`/documents?projectId=${p.id}&folderId=${p.folder('Drawings')}&fileName=b.pdf`, PDF)
      .expect(403);
    await as(site).delete(`/documents/${up.body.id}`).expect(403);
    // Q15: Site sends phone photos through /site-photos only; they land in the photo folder.
    const photo = await as(site)
      .upload(`/site-photos?projectId=${p.id}&fileName=site-progress-1.pdf&title=Progress`, PDF)
      .expect(201);
    expect(photo.body.folderId).toBe(p.folder('Site photos'));
    await as(other).upload(`/site-photos?projectId=${p.id}&fileName=x.pdf`, PDF).expect(403);
    await as(site).get(`/documents?projectId=${p.id}&deleted=true`).expect(403);
    // Without a session the upload body is never read.
    await http()
      .post(`/api/documents?projectId=${p.id}&folderId=${p.folder('Drawings')}&fileName=b.pdf`)
      .set('x-erp-client', 'web')
      .set('Content-Type', 'application/octet-stream')
      .send(PDF)
      .expect(401);
  });

  it('keeps folders tidy: unique names, three levels, no cycles, empty-only delete', async () => {
    const planning = await makeUser('planning');
    const p = await newProject(planning);
    const mk = (name: string, parentId?: string) =>
      as(planning).post('/document-folders', { projectId: p.id, name, parentId });
    await mk('drawings').expect(409);
    const a = await mk('Structural', p.folder('Drawings')).expect(201);
    const b = await mk('Level 3', a.body.id).expect(201);
    expect((await mk('Too deep', b.body.id).expect(409)).body.code).toBe('FOLDER_TOO_DEEP');
    // Moving Drawings under its own child is refused; moving a 2-level branch under level 2 too.
    await as(planning)
      .patch(`/document-folders/${p.folder('Drawings')}`, { parentId: a.body.id })
      .expect(409);
    await as(planning)
      .patch(`/document-folders/${p.folder('Drawings')}`, { parentId: p.folder('Correspondence') })
      .expect(409);
    const renamed = await as(planning)
      .patch(`/document-folders/${b.body.id}`, { name: 'Level 3 slabs' })
      .expect(200);
    expect(renamed.body.name).toBe('Level 3 slabs');
    await as(planning).delete(`/document-folders/${a.body.id}`).expect(409);
    await as(planning).delete(`/document-folders/${b.body.id}`).expect(204);
    expect(await lastAudit('documentfolder.deleted')).toMatchObject({ entityId: b.body.id });
  });

  it('applies the document settings: upload limit and default folders', async () => {
    const admin = await makeUser('admin');
    const planning = await makeUser('planning');
    await as(admin)
      .put('/admin/settings/documents', { defaultFolders: ['Drawings', 'Letters'], maxFileMb: 101 })
      .expect(400);
    const saved = await as(admin)
      .put('/admin/settings/documents', { defaultFolders: ['Drawings', 'Letters'], maxFileMb: 1 })
      .expect(200);
    expect(saved.body).toMatchObject({ maxFileMb: 1, serverMaxFileMb: 100 });
    expect(await lastAudit('settings.documents_updated')).not.toBeNull();
    await as(planning)
      .put('/admin/settings/documents', { defaultFolders: [], maxFileMb: 5 })
      .expect(403);
    const p = await newProject(planning);
    const folders = await as(planning).get(`/document-folders?projectId=${p.id}`).expect(200);
    expect(folders.body.map((f: { name: string }) => f.name).sort()).toEqual([
      'Drawings',
      'Letters',
    ]);
    const big = Buffer.concat([PDF, Buffer.alloc(1024 * 1024 + 10)]);
    const res = await as(planning)
      .upload(`/documents?projectId=${p.id}&folderId=${p.folder('Drawings')}&fileName=big.pdf`, big)
      .expect(413);
    expect(res.body.code).toBe('FILE_TOO_BIG');
    expect((await as(planning).get('/documents/limits').expect(200)).body.maxFileBytes).toBe(
      1024 * 1024,
    );
  });

  it('deletes a planned project with only empty folders, keeps one with files', async () => {
    const planning = await makeUser('planning');
    const deleter = await makeUser(ROLE);
    const empty = await newProject(planning);
    await prisma.projectAssignment.create({ data: { userId: deleter.id, projectId: empty.id } });
    await as(deleter).delete(`/projects/${empty.id}`).expect(204);
    const full = await newProject(planning);
    await as(planning)
      .upload(
        `/documents?projectId=${full.id}&folderId=${full.folder('Drawings')}&fileName=a.pdf`,
        PDF,
      )
      .expect(201);
    await prisma.projectAssignment.create({ data: { userId: deleter.id, projectId: full.id } });
    await as(deleter).delete(`/projects/${full.id}`).expect(409);
  });
});

describe('BOQ', () => {
  const ROWS = [
    { line: 3, values: { itemRef: '1', description: 'Earthwork' } },
    {
      line: 4,
      values: {
        itemRef: '1.1',
        description: 'Excavation',
        unit: 'Cu.M',
        quantity: '250',
        rate: '320',
        amount: '80000',
      },
    },
    {
      line: 5,
      values: {
        itemRef: '1.2',
        description: 'Backfill',
        unit: 'cum',
        quantity: '120.5',
        rate: '145',
      },
    },
    { line: 6, values: { description: 'Total', amount: '97472.50' } },
  ];

  it('imports with rates, hides them unless asked, edits a draft, approves and revises', async () => {
    const planning = await makeUser('planning');
    const director = await makeUser('director');
    const site = await makeUser('site');
    const p = await newProject(planning);
    await prisma.projectAssignment.create({ data: { userId: site.id, projectId: p.id } });

    const dry = await as(planning)
      .post('/boqs/import', {
        projectId: p.id,
        rows: ROWS,
        dryRun: true,
        sourceFileName: 'boq.xlsx',
      })
      .expect(201);
    // 250 x 320 = 80,000.00; 120.5 x 145 = 17,472.50; total 97,472.50
    expect(dry.body).toMatchObject({
      items: 2,
      headings: 1,
      skipped: 1,
      errors: 0,
      total: '9747250',
      boq: null,
    });
    expect(await prisma.boq.count({ where: { projectId: p.id } })).toBe(0);

    const saved = await as(planning)
      .post('/boqs/import', {
        projectId: p.id,
        rows: ROWS,
        dryRun: false,
        sourceFileName: 'boq.xlsx',
      })
      .expect(201);
    expect(saved.body.boq).toMatchObject({
      revision: 0,
      status: 'draft',
      itemCount: 2,
      headingCount: 1,
    });
    const boqId = saved.body.boq.id as string;
    const audit = await lastAudit('boq.imported');
    expect(audit).toMatchObject({ entityId: boqId });
    expect(JSON.stringify(audit!.details)).not.toContain('9747250');

    // A second new draft is refused while one exists.
    await as(planning)
      .post('/boqs/import', { projectId: p.id, rows: ROWS, dryRun: false })
      .expect(409);

    const plain = await as(site).get(`/boqs/${boqId}`).expect(200);
    expect(plain.body).toMatchObject({ ratesShown: false, total: null });
    expect(plain.body.items[1]).toMatchObject({
      quantity: '250.000',
      unit: 'cum',
      rate: null,
      amount: null,
    });
    await as(site).get(`/boqs/${boqId}?rates=true`).expect(403);
    const priced = await as(planning).get(`/boqs/${boqId}?rates=true`).expect(200);
    expect(priced.body).toMatchObject({ ratesShown: true, total: '9747250' });
    expect(priced.body.items[2]).toMatchObject({ rate: '14500', amount: '1747250' });
    expect(await lastAudit('boq.ratesviewed')).toMatchObject({
      entityId: boqId,
      area: 'tender_pricing',
    });

    // Edit a line: quantity 120.5 -> 100 recomputes 100 x 145 = 14,500.00.
    const item = priced.body.items[2];
    const edit = await as(planning)
      .patch(`/boqs/${boqId}/items/${item.id}`, {
        quantity: '100',
        expectedUpdatedAt: priced.body.updatedAt,
      })
      .expect(200);
    // The answer leaves rates out (seeing them goes through the audited GET).
    expect(edit.body.item).toMatchObject({ quantity: '100.000', rate: null, amount: null });
    expect((await prisma.boqItem.findUniqueOrThrow({ where: { id: item.id } })).amountPaise).toBe(
      1450000n,
    );
    // Stale edit refused.
    await as(planning)
      .patch(`/boqs/${boqId}/items/${item.id}`, {
        quantity: '90',
        expectedUpdatedAt: priced.body.updatedAt,
      })
      .expect(409);
    // Quantity times rate must fit one line's amount.
    await as(planning)
      .patch(`/boqs/${boqId}/items/${item.id}`, {
        rate: '1000000000000000',
        quantity: '2',
        expectedUpdatedAt: edit.body.boqUpdatedAt,
      })
      .expect(400);
    // Headings take no quantity.
    await as(planning)
      .patch(`/boqs/${boqId}/items/${priced.body.items[0].id}`, {
        quantity: '1',
        expectedUpdatedAt: edit.body.boqUpdatedAt,
      })
      .expect(400);

    // Planning cannot approve; the Director can. Approved lines are locked, also in the database.
    await as(planning)
      .post(`/boqs/${boqId}/approve`, { expectedUpdatedAt: edit.body.boqUpdatedAt })
      .expect(403);
    const approved = await as(director)
      .post(`/boqs/${boqId}/approve`, { expectedUpdatedAt: edit.body.boqUpdatedAt })
      .expect(201);
    expect(approved.body).toMatchObject({ status: 'approved' });
    await as(planning)
      .patch(`/boqs/${boqId}/items/${item.id}`, {
        quantity: '90',
        expectedUpdatedAt: approved.body.updatedAt,
      })
      .expect(409);
    await expect(
      prisma.boqItem.update({ where: { id: item.id }, data: { description: 'x' } }),
    ).rejects.toThrow();
    await as(planning).delete(`/boqs/${boqId}`).expect(409);

    // New revision copies the lines; approving it supersedes R0.
    const r1 = await as(planning).post(`/boqs/${boqId}/revise`, {}).expect(201);
    expect(r1.body).toMatchObject({ revision: 1, status: 'draft', itemCount: 2 });
    const r1Priced = await as(planning).get(`/boqs/${r1.body.id}?rates=true`).expect(200);
    expect(r1Priced.body.total).toBe('9450000'); // 80,000 + 14,500
    await as(director)
      .post(`/boqs/${r1.body.id}/approve`, { expectedUpdatedAt: r1.body.updatedAt })
      .expect(201);
    const list = await as(planning).get(`/boqs?projectId=${p.id}`).expect(200);
    expect(
      list.body.map((b: { revision: number; status: string }) => [b.revision, b.status]),
    ).toEqual([
      [1, 'approved'],
      [0, 'superseded'],
    ]);

    // Export: plain for anyone with documents export, rates only with tender pricing export.
    const csv = await as(planning).get(`/boqs/${r1.body.id}/export?rates=true`).expect(200);
    expect(csv.text).toContain('Amount');
    expect(csv.text).toContain('80000.00');
    expect(await lastAudit('boq.exported')).toMatchObject({ area: 'tender_pricing' });
  });

  it('refuses rates to users without tender pricing, and checks cost codes and errors', async () => {
    const planning = await makeUser('planning');
    const docsOnly = await makeUser(ROLE);
    const p = await newProject(planning);
    await prisma.projectAssignment.create({ data: { userId: docsOnly.id, projectId: p.id } });

    const refused = await as(docsOnly)
      .post('/boqs/import', { projectId: p.id, rows: ROWS, dryRun: false })
      .expect(201);
    expect(refused.body.errors).toBe(2);
    expect(refused.body.boq).toBeNull();
    expect(refused.body.rows[1].errors[0]).toMatch(/tender pricing/);

    const noRates = ROWS.map((r) => ({
      line: r.line,
      values: { ...r.values, rate: undefined, amount: undefined },
    }));
    const ok = await as(docsOnly)
      .post('/boqs/import', {
        projectId: p.id,
        rows: [
          ...noRates,
          {
            line: 7,
            values: { description: 'Unknown code', unit: 'nos', quantity: '1', costCode: 'ZZ.99' },
          },
        ],
        dryRun: false,
      })
      .expect(201);
    expect(ok.body.errors).toBe(1);
    expect(ok.body.rows.at(-1).errors[0]).toMatch(/no cost code ZZ\.99/);

    const good = await as(docsOnly)
      .post('/boqs/import', { projectId: p.id, rows: noRates, dryRun: false })
      .expect(201);
    const boqId = good.body.boq.id as string;
    await as(docsOnly).get(`/boqs/${boqId}?rates=true`).expect(403);
    await as(docsOnly).get(`/boqs/${boqId}/export?rates=true`).expect(403);
    await as(docsOnly).get(`/boqs/${boqId}/export`).expect(200);
    const detail = await as(docsOnly).get(`/boqs/${boqId}`).expect(200);
    await as(docsOnly)
      .patch(`/boqs/${boqId}/items/${detail.body.items[1].id}`, {
        rate: '1000',
        expectedUpdatedAt: detail.body.updatedAt,
      })
      .expect(403);

    // Replace the draft's lines (needs its updatedAt).
    await as(planning)
      .post('/boqs/import', { projectId: p.id, boqId, rows: ROWS, dryRun: false })
      .expect(409);
    const replaced = await as(planning)
      .post('/boqs/import', {
        projectId: p.id,
        boqId,
        rows: ROWS,
        dryRun: false,
        expectedUpdatedAt: detail.body.updatedAt,
      })
      .expect(201);
    expect(replaced.body.boq).toMatchObject({ id: boqId, revision: 0, itemCount: 2 });
    // Someone without tender pricing may not wipe the rates of a priced draft.
    await as(docsOnly)
      .post('/boqs/import', {
        projectId: p.id,
        boqId,
        rows: noRates,
        dryRun: false,
        expectedUpdatedAt: replaced.body.boq.updatedAt,
      })
      .expect(403);

    // Another user's unassigned project is invisible.
    const other = await makeUser('planning');
    await as(other).get(`/boqs/${boqId}`).expect(404);
    await as(other).post('/boqs/import', { projectId: p.id, rows: ROWS, dryRun: true }).expect(404);

    await as(planning).delete(`/boqs/${boqId}`).expect(204);
    expect(await lastAudit('boq.deleted')).toMatchObject({ entityId: boqId });
  });
});
