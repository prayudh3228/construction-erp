import { Controller, Get, HttpStatus, Param, Query, Res } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  AUDIT_EXPORT_MAX_ROWS,
  type AuditEventView,
  type AuditPage,
  auditQuerySchema,
  toCsv,
  toIsoDateInIndia,
} from '@erp/shared';
import { type Response } from 'express';
import { RequirePermission } from '../auth/permissions';
import { apiError, parseBody } from '../common/api-error';
import { AuditService } from './audit.service';

/** Byte-order mark, so Excel opens the file as UTF-8. */
const BOM = String.fromCharCode(0xfeff);

const IST = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Kolkata',
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
});

/** "30-11-2026 21:07:45" in India time. */
function indiaDateTime(iso: string): string {
  const p = Object.fromEntries(IST.formatToParts(new Date(iso)).map((x) => [x.type, x.value]));
  return `${p.day}-${p.month}-${p.year} ${p.hour}:${p.minute}:${p.second}`;
}

function show(value: unknown): string {
  if (value === null || value === undefined || value === '') return '(empty)';
  return typeof value === 'string' ? value : JSON.stringify(value);
}

/** Admin > Audit log. Who viewed, created, changed, approved or exported what, and when. */
@ApiTags('admin: audit log')
@Controller('admin/audit')
export class AuditController {
  constructor(private readonly audit: AuditService) {}

  @Get()
  @RequirePermission('audit_log', 'view')
  @ApiOperation({ summary: 'Search the audit log, newest first (pages with `before`)' })
  search(@Query() query: unknown): Promise<AuditPage> {
    return this.audit.search(parseBody(auditQuerySchema, query));
  }

  @Get('export')
  @RequirePermission('audit_log', 'export')
  @ApiOperation({ summary: 'The matching events as CSV (Excel); the export itself is recorded' })
  async export(@Query() query: unknown, @Res() res: Response): Promise<void> {
    const filters = parseBody(auditQuerySchema, query);
    const { rows, truncated } = await this.audit.exportRows(filters, AUDIT_EXPORT_MAX_ROWS);
    if (truncated) {
      throw apiError(
        HttpStatus.BAD_REQUEST,
        'AUDIT_EXPORT_TOO_LARGE',
        `More than ${AUDIT_EXPORT_MAX_ROWS.toLocaleString('en-IN')} events match. Narrow the dates or filters and export again.`,
      );
    }
    const { before: _b, limit: _l, ...recordedFilters } = filters;
    await this.audit.record({
      event: 'audit.exported',
      area: 'audit_log',
      summary: `Exported ${rows.length} audit log events`,
      details: { filters: recordedFilters, rows: rows.length },
    });
    const csv = toCsv(
      [
        'When (IST)',
        'Who',
        'Username',
        'Role',
        'Action',
        'Event',
        'Area',
        'Item type',
        'Item',
        'Summary',
        'Changes',
        'Network address',
        'Device',
      ],
      rows.map((e: AuditEventView) => [
        indiaDateTime(e.occurredAt),
        e.actor.name,
        e.actor.username,
        e.actor.role,
        e.action,
        e.eventLabel,
        e.area,
        e.entityType,
        e.entityLabel,
        e.summary,
        e.changes.map((c) => `${c.field}: ${show(c.from)} -> ${show(c.to)}`).join('; '),
        e.ipAddress,
        e.userAgent,
      ]),
    );
    const today = toIsoDateInIndia(new Date());
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="audit-log-${today}.csv"`);
    // A byte-order mark so Excel reads ₹ and Indian names correctly.
    res.send(`${BOM}${csv}`);
  }

  @Get(':id')
  @RequirePermission('audit_log', 'view')
  @ApiOperation({ summary: 'One audit event' })
  async get(@Param('id') id: string): Promise<AuditEventView> {
    const found = await this.audit.get(id);
    if (!found)
      throw apiError(HttpStatus.NOT_FOUND, 'AUDIT_EVENT_NOT_FOUND', 'There is no such event.');
    return found;
  }
}
