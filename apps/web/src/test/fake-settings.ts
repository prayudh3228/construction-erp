import {
  APPROVAL_SUBJECTS,
  type ApprovalCheckRequest,
  type ApprovalSubjectView,
  type ApprovalVersionView,
  type BrandingSettings,
  type CompanyProfile,
  type CompanyProfileFields,
  type CreateApprovalVersionRequest,
  DEFAULT_APPROVAL_EFFECTIVE_FROM,
  DEFAULT_APPROVAL_NOTE,
  DEFAULT_APPROVAL_POLICIES,
  DOCUMENT_TYPES,
  type NumberingSeries,
  SYSTEM_ROLES,
  type SecuritySettings,
  type UpdateApprovalVersionRequest,
  type UpdateBrandingRequest,
  type UpdateNumberingRequest,
  type UpdateSecuritySettingsRequest,
  approvalPolicyProblems,
  approvalRoute,
  defaultBranding,
  formatDocumentNumber,
  fromPaiseString,
  numberingProblems,
  toIsoDateInIndia,
  toPaiseString,
  updateCompanyProfileRequestSchema,
  updateSecuritySettingsRequestSchema,
  versionOn,
} from '@erp/shared';
import { vi } from 'vitest';
import { ApiRequestError } from '@/api/client';
import { type SettingsClient, setSettingsClient } from '@/data/settings';
import { FAKE_PASSWORD } from './fake-auth';
import { fakeBranding } from './fake-branding';

const at = '2026-11-01T09:00:00.000Z';
const err = (status: number, code: string, message: string, details?: string[]) =>
  new ApiRequestError(status, code, message, details);

const checkPassword = (password: string | undefined) => {
  if (password !== FAKE_PASSWORD) {
    throw err(400, 'WRONG_CURRENT_PASSWORD', 'Your password is not right.');
  }
};

export const FAKE_TODAY = toIsoDateInIndia(new Date());
/** A date after today, for a version that has not started. */
export const FAKE_FUTURE = '2099-04-01';

export const fakeCompanyProfile = (over: Partial<CompanyProfile> = {}): CompanyProfile => ({
  legalName: 'Demo Builders Private Limited',
  tradeName: null,
  addressLine1: '12 Example Road',
  addressLine2: null,
  city: 'Pune',
  stateCode: '27',
  pinCode: '411001',
  gstin: null,
  pan: null,
  tan: null,
  cin: null,
  phone: null,
  email: null,
  website: null,
  updatedAt: at,
  updatedBy: 'Demo Admin',
  ...over,
});

function seedApprovals(): ApprovalSubjectView[] {
  const roleName = (key: string) => SYSTEM_ROLES.find((r) => r.key === key)?.name ?? key;
  return APPROVAL_SUBJECTS.map((s) => {
    const policy = DEFAULT_APPROVAL_POLICIES[s.key]!;
    const version: ApprovalVersionView = {
      id: `ver-${s.key}-1`,
      subject: s.key,
      effectiveFrom: DEFAULT_APPROVAL_EFFECTIVE_FROM,
      mode: policy.mode,
      selfApproval: policy.selfApproval,
      levels: policy.levels.map((l) => ({
        roleKey: l.roleKey,
        roleName: roleName(l.roleKey),
        upTo: l.upTo === null ? null : toPaiseString(l.upTo),
      })),
      note: DEFAULT_APPROVAL_NOTE,
      editable: false,
      current: true,
      updatedAt: at,
      updatedBy: null,
    };
    return {
      key: s.key,
      label: s.label,
      module: s.module,
      phase: s.phase,
      approverRoles: SYSTEM_ROLES.filter((r) => r.grants[s.module]?.includes('approve')).map(
        (r) => ({ key: r.key, name: r.name }),
      ),
      versions: [version],
    };
  });
}

/** In-memory settings that mirror the API's rules (validation, password, dated versions). */
export class FakeSettings implements SettingsClient {
  profile: CompanyProfile | null = null;
  branding: BrandingSettings = {
    ...defaultBranding,
    placeholderLogo: true,
    updatedAt: at,
    updatedBy: null,
  };
  security: SecuritySettings = {
    saved: {
      webIdleMinutes: null,
      webAbsoluteHours: null,
      mobileIdleHours: null,
      mobileAbsoluteDays: null,
    },
    effective: {
      webIdleMinutes: 30,
      webAbsoluteHours: 12,
      mobileIdleHours: 168,
      mobileAbsoluteDays: 30,
    },
    defaults: {
      webIdleMinutes: 30,
      webAbsoluteHours: 12,
      mobileIdleHours: 168,
      mobileAbsoluteDays: 30,
    },
    updatedAt: at,
    updatedBy: null,
  };
  numbering: NumberingSeries[] = DOCUMENT_TYPES.map((d) => ({
    key: d.key,
    label: d.label,
    gstDocument: d.gstDocument === true,
    phase: d.phase,
    pattern: d.defaultPattern,
    reset: d.defaultReset,
    scope: d.defaultScope,
    startAt: 1,
    issuedCount: d.key === 'sales_invoice' ? 3 : 0,
    nextPreview: formatDocumentNumber(d.defaultPattern, {
      date: FAKE_TODAY,
      sequence: 1,
      projectCode: 'PROJ-01',
    }),
    updatedAt: at,
  }));
  approvals = seedApprovals();

  getCompany = vi.fn(async () => ({ profile: this.profile }));

  saveCompany = vi.fn(async (input: CompanyProfileFields) => {
    const check = updateCompanyProfileRequestSchema.safeParse(input);
    if (!check.success) {
      throw err(
        400,
        'VALIDATION_FAILED',
        'Some details need fixing.',
        check.error.issues.map((i) => i.message),
      );
    }
    this.profile = { ...input, updatedAt: at, updatedBy: 'Test Admin' };
    return this.profile;
  });

  getBranding = vi.fn(async () => this.branding);

  saveBranding = vi.fn(async (input: UpdateBrandingRequest) => {
    const next: BrandingSettings = {
      ...this.branding,
      companyName: input.companyName,
      productName: input.productName,
    };
    if (input.logo === null) {
      next.logoUrl = defaultBranding.logoUrl;
      next.placeholderLogo = true;
    } else if (input.logo !== undefined) {
      next.logoUrl = input.logo;
      next.placeholderLogo = false;
    }
    this.branding = next;
    // The public branding the rest of the app reads.
    fakeBranding.branding = {
      companyName: next.companyName,
      productName: next.productName,
      logoUrl: next.logoUrl,
    };
    return next;
  });

  getSecurity = vi.fn(async () => this.security);

  saveSecurity = vi.fn(async (input: UpdateSecuritySettingsRequest) => {
    checkPassword(input.password);
    const check = updateSecuritySettingsRequestSchema.safeParse(input);
    if (!check.success)
      throw err(
        400,
        'VALIDATION_FAILED',
        'Check the values.',
        check.error.issues.map((i) => i.message),
      );
    const { password: _password, ...saved } = input;
    this.security = {
      ...this.security,
      saved,
      effective: {
        webIdleMinutes: saved.webIdleMinutes ?? this.security.defaults.webIdleMinutes,
        webAbsoluteHours: saved.webAbsoluteHours ?? this.security.defaults.webAbsoluteHours,
        mobileIdleHours: saved.mobileIdleHours ?? this.security.defaults.mobileIdleHours,
        mobileAbsoluteDays: saved.mobileAbsoluteDays ?? this.security.defaults.mobileAbsoluteDays,
      },
    };
    return this.security;
  });

  listNumbering = vi.fn(async () => this.numbering);

  saveNumbering = vi.fn(async (key: string, input: UpdateNumberingRequest) => {
    const current = this.numbering.find((s) => s.key === key);
    if (!current) throw err(404, 'NUMBERING_SERIES_NOT_FOUND', 'That series was not found.');
    const problems = numberingProblems(input, current.gstDocument);
    if (problems.length)
      throw err(400, 'NUMBERING_SERIES_INVALID', 'This series breaks a rule.', problems);
    const next: NumberingSeries = {
      ...current,
      ...input,
      nextPreview: formatDocumentNumber(input.pattern, {
        date: FAKE_TODAY,
        sequence: input.startAt,
        projectCode: 'PROJ-01',
      }),
    };
    this.numbering = this.numbering.map((s) => (s.key === key ? next : s));
    return next;
  });

  listApprovals = vi.fn(async () => this.approvals);

  checkApproval = vi.fn(async (input: ApprovalCheckRequest) => {
    const subject = this.approvals.find((s) => s.key === input.subject);
    const version = subject && versionOn(subject.versions, input.date);
    if (!subject || !version)
      throw err(404, 'APPROVAL_NO_VERSION', 'No limits apply on that date.');
    const steps = approvalRoute(
      {
        mode: version.mode,
        selfApproval: version.selfApproval,
        levels: version.levels.map((l) => ({
          roleKey: l.roleKey,
          upTo: l.upTo === null ? null : fromPaiseString(l.upTo),
        })),
      },
      fromPaiseString(input.amount),
    );
    const name = (k: string) => version.levels.find((l) => l.roleKey === k)?.roleName ?? k;
    return {
      subject: input.subject,
      amount: input.amount,
      versionId: version.id,
      effectiveFrom: version.effectiveFrom,
      mode: version.mode,
      steps: steps.map((s) => ({ roleKeys: s.roleKeys, roleNames: s.roleKeys.map(name) })),
    };
  });

  private validatePolicy(body: UpdateApprovalVersionRequest) {
    checkPassword(body.password);
    const problems = approvalPolicyProblems({
      mode: body.mode,
      selfApproval: body.selfApproval ?? false,
      levels: body.levels.map((l) => ({
        roleKey: l.roleKey,
        upTo: l.upTo === null ? null : fromPaiseString(l.upTo),
      })),
    });
    if (problems.length)
      throw err(400, 'APPROVAL_POLICY_INVALID', 'These limits break a rule.', problems);
  }

  private toVersion(
    subject: string,
    id: string,
    body: UpdateApprovalVersionRequest,
  ): ApprovalVersionView {
    const roleName = (key: string) => SYSTEM_ROLES.find((r) => r.key === key)?.name ?? key;
    return {
      id,
      subject,
      effectiveFrom: body.effectiveFrom,
      mode: body.mode,
      selfApproval: body.selfApproval ?? false,
      levels: body.levels.map((l) => ({
        roleKey: l.roleKey,
        roleName: roleName(l.roleKey),
        upTo: l.upTo,
      })),
      note: body.note ?? '',
      editable: body.effectiveFrom >= FAKE_TODAY,
      current: false,
      updatedAt: at,
      updatedBy: 'Test Admin',
    };
  }

  private setVersions(
    subject: string,
    change: (v: ApprovalVersionView[]) => ApprovalVersionView[],
  ) {
    this.approvals = this.approvals.map((s) => {
      if (s.key !== subject) return s;
      const versions = change(s.versions).sort((a, b) =>
        b.effectiveFrom.localeCompare(a.effectiveFrom),
      );
      const current = versionOn(versions, FAKE_TODAY);
      return { ...s, versions: versions.map((v) => ({ ...v, current: v.id === current?.id })) };
    });
  }

  createApproval = vi.fn(async (input: CreateApprovalVersionRequest) => {
    this.validatePolicy(input);
    const subject = this.approvals.find((s) => s.key === input.subject);
    if (!subject)
      throw err(404, 'APPROVAL_SUBJECT_NOT_FOUND', 'That kind of document was not found.');
    if (subject.versions.some((v) => v.effectiveFrom === input.effectiveFrom)) {
      throw err(409, 'APPROVAL_VERSION_DATE_TAKEN', 'Limits already start on that date.');
    }
    const version = this.toVersion(
      input.subject,
      `ver-${input.subject}-${subject.versions.length + 1}`,
      input,
    );
    this.setVersions(input.subject, (vs) => [...vs, version]);
    return version;
  });

  updateApproval = vi.fn(async (id: string, input: UpdateApprovalVersionRequest) => {
    this.validatePolicy(input);
    const subject = this.approvals.find((s) => s.versions.some((v) => v.id === id));
    const old = subject?.versions.find((v) => v.id === id);
    if (!subject || !old)
      throw err(404, 'APPROVAL_VERSION_NOT_FOUND', 'Those limits were not found.');
    if (!old.editable)
      throw err(409, 'APPROVAL_VERSION_LOCKED', 'These limits have started and cannot change.');
    const version = this.toVersion(subject.key, id, input);
    this.setVersions(subject.key, (vs) => vs.map((v) => (v.id === id ? version : v)));
    return version;
  });

  deleteApproval = vi.fn(async (id: string, password: string) => {
    checkPassword(password);
    const subject = this.approvals.find((s) => s.versions.some((v) => v.id === id));
    if (!subject) throw err(404, 'APPROVAL_VERSION_NOT_FOUND', 'Those limits were not found.');
    this.setVersions(subject.key, (vs) => vs.filter((v) => v.id !== id));
  });

  /** Add a version that has not started yet (editable), for tests of Edit and Delete. */
  addFutureVersion(subject: string, effectiveFrom = FAKE_FUTURE): ApprovalVersionView {
    const s = this.approvals.find((x) => x.key === subject)!;
    const base = s.versions[0]!;
    const version: ApprovalVersionView = {
      ...base,
      id: `ver-${subject}-future`,
      effectiveFrom,
      editable: true,
      current: false,
      note: 'Planned change',
    };
    this.setVersions(subject, (vs) => [...vs, version]);
    return version;
  }
}

export let fakeSettings = new FakeSettings();

export function resetFakeSettings(): void {
  fakeSettings = new FakeSettings();
  setSettingsClient(fakeSettings);
}
