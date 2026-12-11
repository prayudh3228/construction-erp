import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  addVersionQuerySchema,
  approveBoqRequestSchema,
  boqDetailQuerySchema,
  boqImportRequestSchema,
  boqQuerySchema,
  type BoqDetail,
  type BoqImportResult,
  type BoqItemView,
  type BoqSummary,
  convertIntakeRequestSchema,
  createFolderRequestSchema,
  sitePhotoQuerySchema,
  createIntakeRequestSchema,
  documentQuerySchema,
  documentSettingsSchema,
  type DocumentDetail,
  type DocumentFolder,
  type DocumentLimits,
  type DocumentSettingsView,
  type DocumentSummary,
  downloadQuerySchema,
  folderQuerySchema,
  formatDate,
  formatINR,
  fromPaiseString,
  INTAKE_SOURCE_LABELS,
  INTAKE_STATUS_LABELS,
  intakeClientLabel,
  intakeDecisionRequestSchema,
  type IntakeDetail,
  intakeQuerySchema,
  type PartyOption,
  PROJECT_TYPE_LABELS,
  reviseBoqRequestSchema,
  stateName,
  toCsv,
  toIsoDateInIndia,
  updateBoqItemRequestSchema,
  updateBoqRequestSchema,
  updateDocumentRequestSchema,
  updateFolderRequestSchema,
  updateIntakeRequestSchema,
  uploadDocumentQuerySchema,
} from '@erp/shared';
import { type Request, type Response } from 'express';
import { type Authenticated } from '../auth/auth.service';
import { CurrentAuth } from '../auth/decorators';
import { RequirePermission } from '../auth/permissions';
import { parseBody } from '../common/api-error';
import { PartiesService } from '../parties/parties.service';
import { BoqService } from './boq.service';
import { readUpload } from './upload-body';
import { DocumentSettingsService } from './document-settings.service';
import { DocumentsService } from './documents.service';
import { FoldersService } from './folders.service';
import { IntakesService } from './intakes.service';

/** Byte-order mark, so Excel opens the file as UTF-8. */
const BOM = String.fromCharCode(0xfeff);

function sendCsv(res: Response, name: string, csv: string): void {
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader(
    'Content-Disposition',
    `attachment; filename="${name.replace(/[^A-Za-z0-9._-]/g, '-')}-${toIsoDateInIndia(new Date())}.csv"`,
  );
  res.send(`${BOM}${csv}`);
}

/** The raw upload body (application/octet-stream), or 400. */
/** RFC 6266 file name: a plain ASCII fallback plus the UTF-8 name. */
function contentDisposition(fileName: string): string {
  const ascii = fileName.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(fileName).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)}`;
}

/** Planning > project documents: folders and files (the `documents` module). */
@ApiTags('documents')
@Controller()
export class DocumentsController {
  constructor(
    private readonly folders: FoldersService,
    private readonly documents: DocumentsService,
    private readonly settings: DocumentSettingsService,
  ) {}

  @Get('document-folders')
  @RequirePermission('documents', 'view')
  @ApiOperation({ summary: "A project's folders (flat list with parent ids and file counts)" })
  listFolders(
    @CurrentAuth() auth: Authenticated,
    @Query() query: unknown,
  ): Promise<DocumentFolder[]> {
    return this.folders.list(auth, parseBody(folderQuerySchema, query).projectId);
  }

  @Post('document-folders')
  @RequirePermission('documents', 'create')
  @ApiOperation({ summary: 'Add a folder (at most three levels deep)' })
  createFolder(@CurrentAuth() auth: Authenticated, @Body() body: unknown): Promise<DocumentFolder> {
    return this.folders.create(auth, parseBody(createFolderRequestSchema, body));
  }

  @Patch('document-folders/:id')
  @RequirePermission('documents', 'edit')
  @ApiOperation({ summary: 'Rename a folder or move it under another folder' })
  updateFolder(
    @CurrentAuth() auth: Authenticated,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<DocumentFolder> {
    return this.folders.update(auth, id, parseBody(updateFolderRequestSchema, body));
  }

  @Delete('document-folders/:id')
  @HttpCode(204)
  @RequirePermission('documents', 'delete')
  @ApiOperation({ summary: 'Delete an empty folder' })
  deleteFolder(@CurrentAuth() auth: Authenticated, @Param('id') id: string): Promise<void> {
    return this.folders.remove(auth, id);
  }

  @Get('documents/limits')
  @RequirePermission('documents', 'view')
  @ApiOperation({ summary: 'Largest file and the file types accepted' })
  limits(): Promise<DocumentLimits> {
    return this.settings.limits();
  }

  @Get('documents')
  @RequirePermission('documents', 'view')
  @ApiOperation({
    summary: 'Files in a project (or one folder, or matching words), or of an intake',
  })
  list(@CurrentAuth() auth: Authenticated, @Query() query: unknown): Promise<DocumentSummary[]> {
    return this.documents.list(auth, parseBody(documentQuerySchema, query));
  }

  @Post('documents')
  @RequirePermission('documents', 'create')
  @ApiOperation({
    summary:
      'Upload a file: the bytes as application/octet-stream, where it goes as query parameters',
  })
  async upload(
    @CurrentAuth() auth: Authenticated,
    @Query() query: unknown,
    @Req() req: Request,
  ): Promise<DocumentSummary> {
    const q = parseBody(uploadDocumentQuerySchema, query);
    const max = await this.documents.maxFileBytes();
    return this.documents.upload(auth, q, () => readUpload(req, max));
  }

  @Post('site-photos')
  @RequirePermission('site_photos', 'create')
  @ApiOperation({
    summary:
      "Phone capture: upload a photo (application/octet-stream) into the project's photo folder",
  })
  async uploadSitePhoto(
    @CurrentAuth() auth: Authenticated,
    @Query() query: unknown,
    @Req() req: Request,
  ): Promise<DocumentSummary> {
    const q = parseBody(sitePhotoQuerySchema, query);
    const folderId = await this.folders.sitePhotoFolder(auth, q.projectId);
    const max = await this.documents.maxFileBytes();
    return this.documents.upload(auth, { ...q, folderId }, () => readUpload(req, max));
  }

  @Get('documents/:id')
  @RequirePermission('documents', 'view')
  @ApiOperation({ summary: 'One file with all its versions' })
  get(@CurrentAuth() auth: Authenticated, @Param('id') id: string): Promise<DocumentDetail> {
    return this.documents.get(auth, id);
  }

  @Get('documents/:id/download')
  @RequirePermission('documents', 'view')
  @ApiOperation({ summary: 'Download the newest version, or ?version=n' })
  async download(
    @CurrentAuth() auth: Authenticated,
    @Param('id') id: string,
    @Query() query: unknown,
    @Res() res: Response,
  ): Promise<void> {
    const { version } = parseBody(downloadQuerySchema, query);
    const file = await this.documents.download(auth, id, version);
    res.setHeader('Content-Type', file.contentType);
    res.setHeader('Content-Length', String(file.data.length));
    res.setHeader('Content-Disposition', contentDisposition(file.fileName));
    // Never run anything from a stored file, even if a browser is told to show it.
    res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
    res.send(file.data);
  }

  @Post('documents/:id/versions')
  @RequirePermission('documents', 'edit')
  @ApiOperation({ summary: 'Upload a new version (bytes as application/octet-stream)' })
  async addVersion(
    @CurrentAuth() auth: Authenticated,
    @Param('id') id: string,
    @Query() query: unknown,
    @Req() req: Request,
  ): Promise<DocumentSummary> {
    const q = parseBody(addVersionQuerySchema, query);
    const max = await this.documents.maxFileBytes();
    return this.documents.addVersion(auth, id, q, () => readUpload(req, max));
  }

  @Patch('documents/:id')
  @RequirePermission('documents', 'edit')
  @ApiOperation({ summary: 'Rename a file or move it to another folder of its project' })
  update(
    @CurrentAuth() auth: Authenticated,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<DocumentSummary> {
    return this.documents.update(auth, id, parseBody(updateDocumentRequestSchema, body));
  }

  @Delete('documents/:id')
  @HttpCode(204)
  @RequirePermission('documents', 'delete')
  @ApiOperation({ summary: 'Delete a file (it goes to the deleted list and can be restored)' })
  remove(@CurrentAuth() auth: Authenticated, @Param('id') id: string): Promise<void> {
    return this.documents.remove(auth, id);
  }

  @Post('documents/:id/restore')
  @RequirePermission('documents', 'delete')
  @ApiOperation({ summary: 'Bring a deleted file back' })
  restore(@CurrentAuth() auth: Authenticated, @Param('id') id: string): Promise<DocumentSummary> {
    return this.documents.restore(auth, id);
  }

  @Get('admin/settings/documents')
  @RequirePermission('settings', 'view')
  @ApiOperation({ summary: 'Default folders for new projects and the upload limit' })
  getSettings(): Promise<DocumentSettingsView> {
    return this.settings.view();
  }

  @Put('admin/settings/documents')
  @RequirePermission('settings', 'edit')
  @ApiOperation({ summary: 'Save the default folders and the upload limit' })
  putSettings(
    @CurrentAuth() auth: Authenticated,
    @Body() body: unknown,
  ): Promise<DocumentSettingsView> {
    return this.settings.update(auth, parseBody(documentSettingsSchema, body));
  }
}

/** Planning > Project intake (the `documents` module). */
@ApiTags('intakes')
@Controller('intakes')
export class IntakesController {
  constructor(
    private readonly intakes: IntakesService,
    private readonly parties: PartiesService,
  ) {}

  @Get()
  @RequirePermission('documents', 'view')
  @ApiOperation({ summary: 'Project intakes, newest first (?status=)' })
  list(@Query() query: unknown): Promise<IntakeDetail[]> {
    return this.intakes.list(parseBody(intakeQuerySchema, query).status);
  }

  @Get('export')
  @RequirePermission('documents', 'export')
  @ApiOperation({ summary: 'The intake list as CSV (Excel); recorded' })
  async export(@Query() query: unknown, @Res() res: Response): Promise<void> {
    const rows = await this.intakes.list(parseBody(intakeQuerySchema, query).status);
    await this.intakes.recordExport(rows.length);
    const day = (iso: string | null) => (iso ? formatDate(iso) : '');
    const csv = toCsv(
      [
        'Number',
        'Title',
        'Type',
        'Source',
        'Status',
        'Received',
        'Due',
        'Client',
        'City',
        'State',
        'Estimated value',
        'Estimated start',
        'Estimated completion',
        'Decided by',
        'Decision note',
        'Project',
      ],
      rows.map((i) => [
        i.number,
        i.title,
        PROJECT_TYPE_LABELS[i.type],
        INTAKE_SOURCE_LABELS[i.source],
        INTAKE_STATUS_LABELS[i.status],
        day(i.receivedOn),
        day(i.dueOn),
        intakeClientLabel(i),
        i.city,
        i.stateCode ? (stateName(i.stateCode) ?? i.stateCode) : '',
        i.estimatedValue ? formatINR(fromPaiseString(i.estimatedValue), { symbol: false }) : '',
        day(i.estimatedStart),
        day(i.estimatedCompletion),
        i.decidedByName,
        i.decisionNote,
        i.projectCode,
      ]),
    );
    sendCsv(res, 'intakes', csv);
  }

  @Get('client-options')
  @RequirePermission('documents', 'create')
  @ApiOperation({ summary: 'Parties that can be a client (active debtors), for the intake form' })
  clientOptions(): Promise<PartyOption[]> {
    return this.parties.options('debtor');
  }

  @Get(':id')
  @RequirePermission('documents', 'view')
  @ApiOperation({ summary: 'One intake' })
  get(@Param('id') id: string): Promise<IntakeDetail> {
    return this.intakes.get(id);
  }

  @Post()
  @RequirePermission('documents', 'create')
  @ApiOperation({ summary: 'Record a new intake (numbered from the intake series)' })
  create(@CurrentAuth() auth: Authenticated, @Body() body: unknown): Promise<IntakeDetail> {
    return this.intakes.create(auth, parseBody(createIntakeRequestSchema, body));
  }

  @Patch(':id')
  @RequirePermission('documents', 'edit')
  @ApiOperation({ summary: 'Change an open intake (409 if someone saved in between)' })
  update(
    @CurrentAuth() auth: Authenticated,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<IntakeDetail> {
    return this.intakes.update(auth, id, parseBody(updateIntakeRequestSchema, body));
  }

  @Post(':id/decision')
  @RequirePermission('documents', 'approve')
  @ApiOperation({ summary: 'Approve, decline or reopen an intake' })
  decide(
    @CurrentAuth() auth: Authenticated,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<IntakeDetail> {
    return this.intakes.decide(auth, id, parseBody(intakeDecisionRequestSchema, body));
  }

  @Post(':id/convert')
  @RequirePermission('documents', 'edit')
  @ApiOperation({
    summary: 'Make a planned project from an approved intake (also needs projects create)',
  })
  convert(
    @CurrentAuth() auth: Authenticated,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<IntakeDetail> {
    return this.intakes.convert(auth, id, parseBody(convertIntakeRequestSchema, body));
  }

  @Delete(':id')
  @HttpCode(204)
  @RequirePermission('documents', 'delete')
  @ApiOperation({ summary: 'Delete an open or declined intake without papers' })
  remove(@CurrentAuth() auth: Authenticated, @Param('id') id: string): Promise<void> {
    return this.intakes.remove(auth, id);
  }
}

/** Planning > BOQ: revisions per project (the `documents` module; rates are `tender_pricing`). */
@ApiTags('boq')
@Controller('boqs')
export class BoqController {
  constructor(private readonly boqs: BoqService) {}

  @Get()
  @RequirePermission('documents', 'view')
  @ApiOperation({ summary: "A project's BOQ revisions, newest first" })
  list(@CurrentAuth() auth: Authenticated, @Query() query: unknown): Promise<BoqSummary[]> {
    return this.boqs.list(auth, parseBody(boqQuerySchema, query).projectId);
  }

  @Post('import')
  @RequirePermission('documents', 'create')
  @ApiOperation({
    summary: 'Check (dryRun) or import sheet rows into a new draft, or into the draft named',
  })
  import(@CurrentAuth() auth: Authenticated, @Body() body: unknown): Promise<BoqImportResult> {
    return this.boqs.import(auth, parseBody(boqImportRequestSchema, body));
  }

  @Get(':id')
  @RequirePermission('documents', 'view')
  @ApiOperation({
    summary: 'One revision with its lines; ?rates=true adds rates (tender pricing, recorded)',
  })
  get(
    @CurrentAuth() auth: Authenticated,
    @Param('id') id: string,
    @Query() query: unknown,
  ): Promise<BoqDetail> {
    return this.boqs.get(auth, id, parseBody(boqDetailQuerySchema, query).rates === 'true');
  }

  @Get(':id/export')
  @RequirePermission('documents', 'export')
  @ApiOperation({ summary: 'The revision as CSV; ?rates=true needs tender pricing export' })
  async export(
    @CurrentAuth() auth: Authenticated,
    @Param('id') id: string,
    @Query() query: unknown,
    @Res() res: Response,
  ): Promise<void> {
    const rates = parseBody(boqDetailQuerySchema, query).rates === 'true';
    const out = await this.boqs.exportRows(auth, id, rates);
    sendCsv(res, out.name, toCsv(out.header, out.rows));
  }

  @Post(':id/revise')
  @RequirePermission('documents', 'create')
  @ApiOperation({ summary: 'Start a new draft revision copied from this one' })
  revise(
    @CurrentAuth() auth: Authenticated,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<BoqSummary> {
    return this.boqs.revise(auth, id, parseBody(reviseBoqRequestSchema, body).title);
  }

  @Patch(':id')
  @RequirePermission('documents', 'edit')
  @ApiOperation({ summary: "Change a draft's title or note" })
  update(
    @CurrentAuth() auth: Authenticated,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<BoqSummary> {
    return this.boqs.update(auth, id, parseBody(updateBoqRequestSchema, body));
  }

  @Patch(':id/items/:itemId')
  @RequirePermission('documents', 'edit')
  @ApiOperation({ summary: 'Change one line of a draft (rates need tender pricing edit)' })
  updateItem(
    @CurrentAuth() auth: Authenticated,
    @Param('id') id: string,
    @Param('itemId') itemId: string,
    @Body() body: unknown,
  ): Promise<{ item: BoqItemView; boqUpdatedAt: string }> {
    return this.boqs.updateItem(auth, id, itemId, parseBody(updateBoqItemRequestSchema, body));
  }

  @Post(':id/approve')
  @RequirePermission('documents', 'approve')
  @ApiOperation({ summary: 'Approve a draft: it becomes the current BOQ' })
  approve(
    @CurrentAuth() auth: Authenticated,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<BoqSummary> {
    return this.boqs.approve(auth, id, parseBody(approveBoqRequestSchema, body).expectedUpdatedAt);
  }

  @Delete(':id')
  @HttpCode(204)
  @RequirePermission('documents', 'delete')
  @ApiOperation({ summary: 'Delete a draft revision' })
  remove(@CurrentAuth() auth: Authenticated, @Param('id') id: string): Promise<void> {
    return this.boqs.remove(auth, id);
  }
}
