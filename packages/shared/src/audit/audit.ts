import { z } from 'zod';
import { MODULE_KEYS } from '../access/modules.js';
import { isValidIsoDate } from '../dates/dates.js';

/**
 * Audit log: who viewed, created, changed, approved or exported what, and when (brief section 2).
 * Rows are append-only: the database refuses to change or delete them.
 */

/** The kind of action, for filtering. */
export const AUDIT_ACTIONS = [
  'view',
  'create',
  'edit',
  'approve',
  'delete',
  'export',
  'sign_in',
  'sign_in_failed',
  'sign_out',
  'security',
] as const;
export type AuditAction = (typeof AUDIT_ACTIONS)[number];

export const AUDIT_ACTION_LABELS: Record<AuditAction, string> = {
  view: 'Viewed',
  create: 'Created',
  edit: 'Changed',
  approve: 'Approved',
  delete: 'Deleted',
  export: 'Exported',
  sign_in: 'Signed in',
  sign_in_failed: 'Sign-in failed',
  sign_out: 'Signed out',
  security: 'Security',
};

/** Where an event belongs: a permission module, or sign-in itself. */
export const AUDIT_AREAS = ['auth', ...MODULE_KEYS] as const;
export type AuditArea = (typeof AUDIT_AREAS)[number];

/**
 * Every specific event, with its action and plain-language label. Later phases add theirs.
 * The key is stored on each row, so keys never change once used.
 */
export const AUDIT_EVENTS = {
  // Sign-in and the user's own security
  'auth.signed_in': { action: 'sign_in', label: 'Signed in' },
  'auth.two_factor_passed': { action: 'sign_in', label: 'Finished two-factor sign-in' },
  'auth.sign_in_failed': { action: 'sign_in_failed', label: 'Sign-in failed' },
  'auth.two_factor_failed': { action: 'sign_in_failed', label: 'Wrong two-factor code' },
  'auth.account_locked': { action: 'security', label: 'Account locked after failed tries' },
  'auth.signed_out': { action: 'sign_out', label: 'Signed out' },
  'auth.password_changed': { action: 'security', label: 'Changed own password' },
  'auth.two_factor_enabled': { action: 'security', label: 'Turned on two-factor sign-in' },
  'auth.two_factor_disabled': { action: 'security', label: 'Turned off two-factor sign-in' },
  'auth.recovery_codes_renewed': { action: 'security', label: 'Made new recovery codes' },
  'auth.recovery_code_used': { action: 'security', label: 'Signed in with a recovery code' },
  // Users
  'user.created': { action: 'create', label: 'Created a user' },
  'user.updated': { action: 'edit', label: 'Changed a user' },
  'user.deactivated': { action: 'edit', label: 'Deactivated a user (leaver)' },
  'user.reactivated': { action: 'edit', label: 'Reactivated a user' },
  'user.password_reset': { action: 'security', label: "Reset a user's password" },
  'user.two_factor_reset': { action: 'security', label: "Reset a user's two-factor" },
  'user.unlocked': { action: 'security', label: 'Unlocked a user' },
  'user.projects_changed': { action: 'edit', label: "Changed a user's projects" },
  // Roles
  'role.created': { action: 'create', label: 'Created a role' },
  'role.updated': { action: 'edit', label: 'Changed a role' },
  'role.deleted': { action: 'delete', label: 'Deleted a role' },
  // Settings
  'settings.company_updated': { action: 'edit', label: 'Changed the company profile' },
  'settings.branding_updated': { action: 'edit', label: 'Changed the branding' },
  'settings.security_updated': { action: 'edit', label: 'Changed session timeouts' },
  'settings.numbering_updated': { action: 'edit', label: 'Changed a numbering series' },
  'settings.approval_version_created': { action: 'create', label: 'Added approval limits' },
  'settings.approval_version_updated': { action: 'edit', label: 'Changed approval limits' },
  'settings.approval_version_deleted': { action: 'delete', label: 'Deleted approval limits' },
  'settings.documents_updated': { action: 'edit', label: 'Changed the document settings' },
  'settings.schedule_updated': { action: 'edit', label: 'Changed the schedule settings' },
  'settings.purchase_updated': { action: 'edit', label: 'Changed the purchase settings' },
  'settings.gstrates_added': { action: 'edit', label: 'Added a list of GST rates' },
  'settings.gstrates_deleted': { action: 'delete', label: 'Deleted a future list of GST rates' },
  // Project master and cost codes (Phase 5)
  'project.created': { action: 'create', label: 'Created a project' },
  'project.updated': { action: 'edit', label: 'Changed a project' },
  'project.status_changed': { action: 'approve', label: "Changed a project's status" },
  'project.deleted': { action: 'delete', label: 'Deleted a project' },
  'project.exported': { action: 'export', label: 'Exported the project list' },
  'project.block_created': { action: 'create', label: 'Added a block to a project' },
  'project.block_updated': { action: 'edit', label: "Changed a project's block" },
  'project.block_deleted': { action: 'delete', label: "Deleted a project's block" },
  'costcode.created': { action: 'create', label: 'Added a cost code' },
  'costcode.updated': { action: 'edit', label: 'Changed a cost code' },
  'costcode.deleted': { action: 'delete', label: 'Deleted a cost code' },
  'costcode.exported': { action: 'export', label: 'Exported cost codes' },
  // Party master (Phase 6)
  'party.created': { action: 'create', label: 'Added a party' },
  'party.updated': { action: 'edit', label: 'Changed a party' },
  'party.deleted': { action: 'delete', label: 'Deleted a party' },
  'party.merged': { action: 'delete', label: 'Merged a party into another' },
  'party.imported': { action: 'create', label: 'Imported parties' },
  'party.exported': { action: 'export', label: 'Exported the party list' },
  'partygroup.created': { action: 'create', label: 'Added a party group' },
  'partygroup.updated': { action: 'edit', label: 'Changed a party group' },
  'partygroup.deleted': { action: 'delete', label: 'Deleted a party group' },
  'partybank.created': { action: 'create', label: "Added a party's bank account" },
  'partybank.updated': { action: 'edit', label: "Changed a party's bank account" },
  'partybank.viewed': { action: 'view', label: 'Viewed a full bank account number' },
  // Project intake, documents and BOQ (Phase 7)
  'intake.created': { action: 'create', label: 'Recorded a project intake' },
  'intake.updated': { action: 'edit', label: 'Changed a project intake' },
  'intake.decided': { action: 'approve', label: 'Decided on a project intake' },
  'intake.converted': { action: 'create', label: 'Made a project from an intake' },
  'intake.deleted': { action: 'delete', label: 'Deleted a project intake' },
  'intake.exported': { action: 'export', label: 'Exported the intake list' },
  'document.uploaded': { action: 'create', label: 'Uploaded a document' },
  'document.version_added': { action: 'edit', label: 'Added a new version of a document' },
  'document.updated': { action: 'edit', label: 'Renamed or moved a document' },
  'document.deleted': { action: 'delete', label: 'Deleted a document' },
  'document.restored': { action: 'edit', label: 'Restored a deleted document' },
  'documentfolder.created': { action: 'create', label: 'Added a document folder' },
  'documentfolder.updated': { action: 'edit', label: 'Renamed or moved a document folder' },
  'documentfolder.deleted': { action: 'delete', label: 'Deleted a document folder' },
  'boq.imported': { action: 'create', label: 'Imported a BOQ' },
  'boq.revised': { action: 'create', label: 'Started a new BOQ revision' },
  'boq.updated': { action: 'edit', label: 'Changed a draft BOQ' },
  'boq.approved': { action: 'approve', label: 'Approved a BOQ revision' },
  'boq.deleted': { action: 'delete', label: 'Deleted a draft BOQ' },
  'boq.exported': { action: 'export', label: 'Exported a BOQ' },
  'boq.ratesviewed': { action: 'view', label: 'Viewed BOQ rates (tender pricing)' },
  // Estimates and budget (Phase 8)
  'estimate.created': { action: 'create', label: 'Started an estimate version' },
  'estimate.updated': { action: 'edit', label: 'Changed a draft estimate' },
  'estimate.submitted': { action: 'edit', label: 'Submitted an estimate for approval' },
  'estimate.withdrawn': { action: 'edit', label: 'Withdrew an estimate from approval' },
  'estimate.returned': { action: 'approve', label: 'Returned an estimate to draft' },
  'estimate.approvalgiven': { action: 'approve', label: 'Gave one approval of an estimate' },
  'estimate.approved': { action: 'approve', label: 'Approved an estimate (new budget baseline)' },
  'estimate.deleted': { action: 'delete', label: 'Deleted a draft estimate' },
  'estimate.exported': { action: 'export', label: 'Exported an estimate' },
  'budget.exported': { action: 'export', label: 'Exported a project budget' },
  // Schedule and completion tracking (Phase 9)
  'schedule.taskcreated': { action: 'create', label: 'Added a schedule task or milestone' },
  'schedule.taskupdated': { action: 'edit', label: 'Changed a schedule task' },
  'schedule.taskmoved': { action: 'edit', label: 'Moved a schedule task' },
  'schedule.taskdeleted': { action: 'delete', label: 'Deleted a schedule task' },
  'schedule.progress': { action: 'edit', label: 'Recorded schedule progress' },
  'schedule.baselineset': { action: 'approve', label: 'Set a schedule baseline' },
  'schedule.baselineproposed': { action: 'create', label: 'Proposed a schedule baseline' },
  'schedule.baselinerejected': {
    action: 'approve',
    label: 'Sent back a proposed schedule baseline',
  },
  'schedule.baselinewithdrawn': { action: 'edit', label: 'Withdrew a proposed schedule baseline' },
  'schedule.exported': { action: 'export', label: 'Exported a schedule' },
  // Indents (Phase 10)
  'indent.created': { action: 'create', label: 'Started an indent' },
  'indent.updated': { action: 'edit', label: 'Changed a draft indent' },
  'indent.deleted': { action: 'delete', label: 'Deleted a draft indent' },
  'indent.submitted': { action: 'edit', label: 'Submitted an indent for approval' },
  'indent.withdrawn': { action: 'edit', label: 'Withdrew an indent from approval' },
  'indent.returned': { action: 'approve', label: 'Returned an indent to draft' },
  'indent.rejected': { action: 'approve', label: 'Rejected an indent' },
  'indent.approvalgiven': { action: 'approve', label: 'Gave one approval of an indent' },
  'indent.approved': { action: 'approve', label: 'Approved an indent' },
  'indent.cancelled': { action: 'edit', label: 'Cancelled an indent' },
  'indent.exported': { action: 'export', label: 'Exported indents' },
  // RFQs and quotes (Phase 11)
  'rfq.created': { action: 'create', label: 'Started an RFQ' },
  'rfq.updated': { action: 'edit', label: 'Changed an RFQ' },
  'rfq.deleted': { action: 'delete', label: 'Deleted a draft RFQ' },
  'rfq.sent': { action: 'edit', label: 'Sent an RFQ for quotes' },
  'rfq.cancelled': { action: 'edit', label: 'Cancelled an RFQ' },
  'rfq.awarded': { action: 'approve', label: 'Awarded an RFQ' },
  'rfq.awardrevoked': { action: 'approve', label: 'Revoked an RFQ award' },
  'rfq.exported': { action: 'export', label: 'Exported RFQs or a comparative statement' },
  'quotation.entered': { action: 'create', label: 'Entered a quotation' },
  'quotation.changed': { action: 'edit', label: 'Changed a quotation' },
  'quotation.deleted': { action: 'delete', label: 'Deleted a quotation' },
  'po.created': { action: 'create', label: 'Started a purchase order' },
  'po.updated': { action: 'edit', label: 'Changed a draft purchase order' },
  'po.deleted': { action: 'delete', label: 'Deleted a draft purchase order' },
  'po.submitted': { action: 'edit', label: 'Submitted a purchase order for approval' },
  'po.withdrawn': { action: 'edit', label: 'Withdrew a purchase order from approval' },
  'po.returned': { action: 'approve', label: 'Returned a purchase order to draft' },
  'po.rejected': { action: 'approve', label: 'Rejected a purchase order' },
  'po.approvalgiven': { action: 'approve', label: 'Gave one approval of a purchase order' },
  'po.approved': { action: 'approve', label: 'Approved a purchase order' },
  'po.issued': { action: 'edit', label: 'Sent a purchase order to the vendor' },
  'po.acknowledged': { action: 'edit', label: 'Recorded the vendor accepting a purchase order' },
  'po.rescheduled': { action: 'edit', label: 'Changed the expected delivery of a purchase order' },
  'po.revised': { action: 'edit', label: 'Opened a revision of a purchase order' },
  'po.closed': { action: 'edit', label: 'Closed a purchase order' },
  'po.cancelled': { action: 'edit', label: 'Cancelled a purchase order' },
  'po.exported': { action: 'export', label: 'Exported purchase orders' },
  // Audit log
  'audit.exported': { action: 'export', label: 'Exported the audit log' },
} as const satisfies Record<string, { action: AuditAction; label: string }>;

export type AuditEventType = keyof typeof AUDIT_EVENTS;
export const AUDIT_EVENT_TYPES = Object.keys(AUDIT_EVENTS) as AuditEventType[];

export function auditEventLabel(event: string): string {
  return (AUDIT_EVENTS as Record<string, { label: string }>)[event]?.label ?? event;
}

/** One changed field: before and after, as plain values for display. */
export interface AuditChange {
  field: string;
  from: unknown;
  to: unknown;
}

/** An audit event as the API sends it. */
export interface AuditEventView {
  id: string;
  occurredAt: string;
  event: string;
  eventLabel: string;
  action: AuditAction;
  area: string;
  actor: { id: string | null; username: string | null; name: string | null; role: string | null };
  entityType: string | null;
  entityId: string | null;
  entityLabel: string | null;
  summary: string;
  changes: AuditChange[];
  details: Record<string, unknown>;
  projectId: string | null;
  ipAddress: string | null;
  userAgent: string | null;
}

export interface AuditPage {
  events: AuditEventView[];
  /** Pass as `before` for the next (older) page; null on the last page. */
  nextCursor: string | null;
}

const isoDate = z.string().refine(isValidIsoDate, 'Use a valid date (YYYY-MM-DD).');
const uuid = z.uuid({ error: 'Not a valid id.' });

/** Filters for GET /api/admin/audit and /api/admin/audit/export (query string). */
export const auditQuerySchema = z
  .object({
    /** India dates, inclusive. */
    from: isoDate.optional(),
    to: isoDate.optional(),
    actorId: uuid.optional(),
    action: z.enum(AUDIT_ACTIONS).optional(),
    area: z.enum(AUDIT_AREAS).optional(),
    event: z.string().max(80).optional(),
    entityType: z.string().max(40).optional(),
    entityId: z.string().max(80).optional(),
    /** Words in the summary, the item or the person's name. */
    q: z.string().trim().max(100).optional(),
    before: z
      .string()
      .regex(/^\d{1,19}$/, 'Not a valid page.')
      .optional(),
    limit: z.coerce.number().int().min(1).max(200).default(50),
  })
  .refine((v) => !v.from || !v.to || v.from <= v.to, {
    path: ['to'],
    message: 'The end date is before the start date.',
  });
export type AuditQuery = z.output<typeof auditQuerySchema>;

/** Most rows one export may hold; narrow the filters for more. */
export const AUDIT_EXPORT_MAX_ROWS = 50_000;
