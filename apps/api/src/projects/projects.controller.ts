import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
  Res,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  changeProjectStatusRequestSchema,
  type CostCodeView,
  costCodeQuerySchema,
  createBlockRequestSchema,
  createCostCodeRequestSchema,
  createProjectRequestSchema,
  formatDate,
  PROJECT_STATUS_LABELS,
  PROJECT_TYPE_LABELS,
  type PartyOption,
  type ProjectBlock,
  type ProjectDetail,
  stateName,
  toCsv,
  toIsoDateInIndia,
  updateBlockRequestSchema,
  updateCostCodeRequestSchema,
  updateProjectRequestSchema,
} from '@erp/shared';
import { type Response } from 'express';
import { type Authenticated } from '../auth/auth.service';
import { CurrentAuth } from '../auth/decorators';
import { RequirePermission } from '../auth/permissions';
import { parseBody } from '../common/api-error';
import { PartiesService } from '../parties/parties.service';
import { CostCodesService } from './cost-codes.service';
import { ProjectsService } from './projects.service';

/** Byte-order mark, so Excel opens the file as UTF-8. */
const BOM = String.fromCharCode(0xfeff);
const day = (iso: string | null) => (iso ? formatDate(iso) : '');

function sendCsv(res: Response, name: string, csv: string): void {
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader(
    'Content-Disposition',
    `attachment; filename="${name}-${toIsoDateInIndia(new Date())}.csv"`,
  );
  res.send(`${BOM}${csv}`);
}

/** Planning > Project master (the `projects` module). Assignment limits every answer. */
@ApiTags('projects')
@Controller('projects')
export class ProjectsController {
  constructor(
    private readonly projects: ProjectsService,
    private readonly parties: PartiesService,
  ) {}

  @Get()
  @RequirePermission('projects', 'view')
  @ApiOperation({ summary: 'Projects this user may see, with dates and status' })
  list(@CurrentAuth() auth: Authenticated): Promise<ProjectDetail[]> {
    return this.projects.list(auth);
  }

  @Get('export')
  @RequirePermission('projects', 'export')
  @ApiOperation({ summary: 'The projects this user may see, as CSV (Excel); recorded' })
  async export(@CurrentAuth() auth: Authenticated, @Res() res: Response): Promise<void> {
    const rows = await this.projects.list(auth);
    await this.projects.recordExport(rows.length);
    const csv = toCsv(
      [
        'Code',
        'Name',
        'Type',
        'Status',
        'City',
        'State',
        'Client',
        'Site address',
        'Estimated start',
        'Estimated completion',
        'Actual start',
        'Actual completion',
        'Blocks',
        'Own cost codes',
      ],
      rows.map((p) => [
        p.code,
        p.name,
        PROJECT_TYPE_LABELS[p.type],
        PROJECT_STATUS_LABELS[p.status],
        p.city,
        p.stateCode ? (stateName(p.stateCode) ?? p.stateCode) : '',
        p.clientPartyName ?? p.clientName,
        p.siteAddress,
        day(p.estimatedStart),
        day(p.estimatedCompletion),
        day(p.actualStart),
        day(p.actualCompletion),
        p.blockCount,
        p.costCodeCount,
      ]),
    );
    sendCsv(res, 'projects', csv);
  }

  @Get('client-options')
  @RequirePermission('projects', 'edit')
  @ApiOperation({ summary: 'Parties that can be a project client (active debtors), for the form' })
  clientOptions(): Promise<PartyOption[]> {
    return this.parties.options('debtor');
  }

  @Get(':id')
  @RequirePermission('projects', 'view')
  @ApiOperation({ summary: 'One project; 404 when not assigned (or not there)' })
  get(@CurrentAuth() auth: Authenticated, @Param('id') id: string): Promise<ProjectDetail> {
    return this.projects.get(auth, id);
  }

  @Post()
  @RequirePermission('projects', 'create')
  @ApiOperation({ summary: 'Create a project (planned); the creator is assigned to it' })
  create(@CurrentAuth() auth: Authenticated, @Body() body: unknown): Promise<ProjectDetail> {
    return this.projects.create(auth, parseBody(createProjectRequestSchema, body));
  }

  @Patch(':id')
  @RequirePermission('projects', 'edit')
  @ApiOperation({ summary: 'Change a project (409 if someone saved in between)' })
  update(
    @CurrentAuth() auth: Authenticated,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<ProjectDetail> {
    return this.projects.update(auth, id, parseBody(updateProjectRequestSchema, body));
  }

  @Post(':id/status')
  @RequirePermission('projects', 'approve')
  @ApiOperation({ summary: 'Start, hold, resume, complete or reopen a project' })
  changeStatus(
    @CurrentAuth() auth: Authenticated,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<ProjectDetail> {
    return this.projects.changeStatus(auth, id, parseBody(changeProjectStatusRequestSchema, body));
  }

  @Delete(':id')
  @HttpCode(204)
  @RequirePermission('projects', 'delete')
  @ApiOperation({ summary: 'Delete a planned project nothing points at' })
  remove(@CurrentAuth() auth: Authenticated, @Param('id') id: string): Promise<void> {
    return this.projects.remove(auth, id);
  }

  @Get(':id/blocks')
  @RequirePermission('projects', 'view')
  @ApiOperation({ summary: "A project's blocks (towers, wings, phases)" })
  blocks(@CurrentAuth() auth: Authenticated, @Param('id') id: string): Promise<ProjectBlock[]> {
    return this.projects.blocks(auth, id);
  }

  @Post(':id/blocks')
  @RequirePermission('projects', 'edit')
  @ApiOperation({ summary: 'Add a block to a project' })
  createBlock(
    @CurrentAuth() auth: Authenticated,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<ProjectBlock> {
    return this.projects.createBlock(auth, id, parseBody(createBlockRequestSchema, body));
  }

  @Patch(':id/blocks/:blockId')
  @RequirePermission('projects', 'edit')
  @ApiOperation({ summary: 'Change a block (name, kind, order, on/off)' })
  updateBlock(
    @CurrentAuth() auth: Authenticated,
    @Param('id') id: string,
    @Param('blockId') blockId: string,
    @Body() body: unknown,
  ): Promise<ProjectBlock> {
    return this.projects.updateBlock(auth, id, blockId, parseBody(updateBlockRequestSchema, body));
  }

  @Delete(':id/blocks/:blockId')
  @HttpCode(204)
  @RequirePermission('projects', 'edit')
  @ApiOperation({ summary: 'Delete a block nothing points at' })
  deleteBlock(
    @CurrentAuth() auth: Authenticated,
    @Param('id') id: string,
    @Param('blockId') blockId: string,
  ): Promise<void> {
    return this.projects.deleteBlock(auth, id, blockId);
  }
}

/** Planning > Cost codes (the `cost_codes` module): the standard list and project codes. */
@ApiTags('cost codes')
@Controller('cost-codes')
export class CostCodesController {
  constructor(private readonly costCodes: CostCodesService) {}

  @Get()
  @RequirePermission('cost_codes', 'view')
  @ApiOperation({ summary: 'The standard list, plus a project’s own codes with ?projectId=' })
  list(@CurrentAuth() auth: Authenticated, @Query() query: unknown): Promise<CostCodeView[]> {
    return this.costCodes.list(auth, parseBody(costCodeQuerySchema, query));
  }

  @Get('export')
  @RequirePermission('cost_codes', 'export')
  @ApiOperation({ summary: 'The same list as CSV (Excel); recorded' })
  async export(
    @CurrentAuth() auth: Authenticated,
    @Query() query: unknown,
    @Res() res: Response,
  ): Promise<void> {
    const q = parseBody(costCodeQuerySchema, query);
    const rows = await this.costCodes.list(auth, q);
    await this.costCodes.recordExport(rows.length, q.projectId);
    const csv = toCsv(
      ['Code', 'Name', 'Level', 'Unit', 'Description', 'Standard or project', 'Active', 'Bookable'],
      rows.map((c) => [
        c.code,
        c.name,
        c.level,
        c.unit,
        c.description,
        c.projectId ? 'Project' : 'Standard',
        c.active ? 'Yes' : 'No',
        c.usable ? 'Yes' : 'No',
      ]),
    );
    sendCsv(res, 'cost-codes', csv);
  }

  @Post()
  @RequirePermission('cost_codes', 'create')
  @ApiOperation({ summary: 'Add a standard code, or a project code with projectId' })
  create(@CurrentAuth() auth: Authenticated, @Body() body: unknown): Promise<CostCodeView> {
    return this.costCodes.create(auth, parseBody(createCostCodeRequestSchema, body));
  }

  @Patch(':id')
  @RequirePermission('cost_codes', 'edit')
  @ApiOperation({ summary: 'Change name, description, unit or switch a code off/on' })
  update(
    @CurrentAuth() auth: Authenticated,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<CostCodeView> {
    return this.costCodes.update(auth, id, parseBody(updateCostCodeRequestSchema, body));
  }

  @Delete(':id')
  @HttpCode(204)
  @RequirePermission('cost_codes', 'delete')
  @ApiOperation({ summary: 'Delete a code with nothing under it and nothing booked to it' })
  remove(@CurrentAuth() auth: Authenticated, @Param('id') id: string): Promise<void> {
    return this.costCodes.remove(auth, id);
  }
}
