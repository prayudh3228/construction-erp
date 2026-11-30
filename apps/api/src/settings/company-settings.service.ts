import { HttpStatus, Injectable } from '@nestjs/common';
import {
  type BrandingSettings,
  type Branding,
  type CompanyProfile,
  type CompanyProfileFields,
  LOGO_TYPES,
  type LogoType,
  SETTINGS_ERROR_CODES,
  type SecuritySettings,
  type SessionTimeouts,
  type UpdateBrandingRequest,
  defaultBranding,
  logoProblem,
} from '@erp/shared';
import { AuditService, diffFields } from '../audit/audit.service';
import { type Authenticated, AuthService } from '../auth/auth.service';
import { SessionPolicy } from '../auth/session-policy';
import { apiError } from '../common/api-error';
import { type CompanyProfile as ProfileRow, Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';

const PROFILE_FIELDS = [
  'legalName',
  'tradeName',
  'addressLine1',
  'addressLine2',
  'city',
  'stateCode',
  'pinCode',
  'gstin',
  'pan',
  'tan',
  'cin',
  'phone',
  'email',
  'website',
] as const satisfies readonly (keyof CompanyProfileFields)[];

function presentProfile(row: ProfileRow): CompanyProfile {
  return {
    ...(Object.fromEntries(PROFILE_FIELDS.map((f) => [f, row[f]])) as CompanyProfileFields),
    updatedAt: row.updatedAt.toISOString(),
    updatedBy: row.updatedByName,
  };
}

function by(actor: Authenticated) {
  return { updatedById: actor.user.id, updatedByName: actor.user.displayName };
}

/** Company profile, branding and sign-in timeouts (Admin > Company settings). */
@Injectable()
export class CompanySettingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly auth: AuthService,
    private readonly policy: SessionPolicy,
  ) {}

  // ---- Company profile ----

  async profile(): Promise<CompanyProfile | null> {
    const row = await this.prisma.companyProfile.findUnique({ where: { id: 1 } });
    return row ? presentProfile(row) : null;
  }

  async updateProfile(actor: Authenticated, input: CompanyProfileFields): Promise<CompanyProfile> {
    const row = await firstSaveRetry(() =>
      this.prisma.$transaction(async (tx) => {
        // Lock the row (when there is one) so two admins saving at once are recorded in order.
        await tx.$queryRaw`SELECT id FROM company_profile WHERE id = 1 FOR UPDATE`;
        const before = await tx.companyProfile.findUnique({ where: { id: 1 } });
        const saved = await tx.companyProfile.upsert({
          where: { id: 1 },
          create: { id: 1, ...input, ...by(actor) },
          update: { ...input, ...by(actor) },
        });
        const changes = before
          ? diffFields(before, saved, PROFILE_FIELDS)
          : diffFields({} as ProfileRow, saved, PROFILE_FIELDS);
        if (changes.length) {
          await this.audit.record(
            {
              event: 'settings.company_updated',
              area: 'settings',
              entityType: 'company_profile',
              entityId: '1',
              entityLabel: saved.legalName,
              summary: before
                ? `Changed the company profile: ${changes.map((c) => c.field).join(', ')}`
                : 'Saved the company profile for the first time',
              changes,
            },
            tx,
          );
        }
        return saved;
      }),
    );
    return presentProfile(row);
  }

  // ---- Branding ----

  /** What every screen shows (public: the sign-in page needs it before anyone signs in). */
  async branding(): Promise<Branding> {
    const row = await this.prisma.branding.findUnique({
      where: { id: 1 },
      select: { companyName: true, productName: true, logoType: true, logoUpdatedAt: true },
    });
    if (!row) return defaultBranding;
    return {
      companyName: row.companyName,
      productName: row.productName,
      logoUrl:
        row.logoType && row.logoUpdatedAt
          ? `/api/branding/logo?v=${row.logoUpdatedAt.getTime()}`
          : defaultBranding.logoUrl,
    };
  }

  async brandingSettings(): Promise<BrandingSettings> {
    const [public_, row] = await Promise.all([
      this.branding(),
      this.prisma.branding.findUnique({
        where: { id: 1 },
        select: { updatedAt: true, updatedByName: true, logoType: true },
      }),
    ]);
    return {
      ...public_,
      placeholderLogo: !row?.logoType,
      updatedAt: row?.updatedAt.toISOString() ?? new Date(0).toISOString(),
      updatedBy: row?.updatedByName ?? null,
    };
  }

  async logo(): Promise<{ bytes: Uint8Array; type: LogoType } | null> {
    const row = await this.prisma.branding.findUnique({
      where: { id: 1 },
      select: { logo: true, logoType: true },
    });
    if (!row?.logo || !row.logoType) return null;
    return { bytes: row.logo, type: row.logoType as LogoType };
  }

  async updateBranding(
    actor: Authenticated,
    input: UpdateBrandingRequest,
  ): Promise<BrandingSettings> {
    let logo: { bytes: Uint8Array<ArrayBuffer>; type: LogoType } | null | undefined;
    if (input.logo === null) logo = null;
    else if (input.logo !== undefined) {
      const match = /^data:(image\/[a-z+]+);base64,(.*)$/.exec(input.logo);
      const type = match?.[1] as LogoType | undefined;
      if (!match || !type || !(LOGO_TYPES as readonly string[]).includes(type)) {
        throw invalidLogo('Choose a PNG, JPEG, WebP or SVG file.');
      }
      const bytes = new Uint8Array(Buffer.from(match[2] ?? '', 'base64'));
      const problem = logoProblem(type, bytes);
      if (problem) throw invalidLogo(problem);
      logo = { bytes, type };
    }
    await firstSaveRetry(() =>
      this.prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM branding WHERE id = 1 FOR UPDATE`;
        const before = await tx.branding.findUnique({
          where: { id: 1 },
          select: { companyName: true, productName: true, logoType: true },
        });
        const now = new Date();
        const logoData =
          logo === undefined
            ? {}
            : logo === null
              ? { logo: null, logoType: null, logoUpdatedAt: null }
              : { logo: logo.bytes, logoType: logo.type, logoUpdatedAt: now };
        await tx.branding.upsert({
          where: { id: 1 },
          create: {
            id: 1,
            companyName: input.companyName,
            productName: input.productName,
            ...logoData,
            ...by(actor),
          },
          update: {
            companyName: input.companyName,
            productName: input.productName,
            ...logoData,
            ...by(actor),
          },
        });
        const was = before ?? { ...defaultBranding, logoType: null };
        const changes = diffFields(
          { companyName: was.companyName, productName: was.productName },
          { companyName: input.companyName, productName: input.productName },
          ['companyName', 'productName'],
        );
        if (logo !== undefined) {
          changes.push({
            field: 'logo',
            from: was.logoType ? `uploaded (${was.logoType})` : 'placeholder',
            to: logo ? `uploaded (${logo.type}, ${logo.bytes.length} bytes)` : 'placeholder',
          });
        }
        if (changes.length) {
          await this.audit.record(
            {
              event: 'settings.branding_updated',
              area: 'settings',
              entityType: 'branding',
              entityId: '1',
              entityLabel: input.companyName,
              summary: `Changed the branding: ${changes.map((c) => c.field).join(', ')}`,
              changes,
            },
            tx,
          );
        }
      }),
    );
    return this.brandingSettings();
  }

  // ---- Sign-in timeouts ----

  async security(): Promise<SecuritySettings> {
    const row = await this.prisma.securitySettings.findUnique({ where: { id: 1 } });
    const saved: SessionTimeouts = {
      webIdleMinutes: row?.webIdleMinutes ?? null,
      webAbsoluteHours: row?.webAbsoluteHours ?? null,
      mobileIdleHours: row?.mobileIdleHours ?? null,
      mobileAbsoluteDays: row?.mobileAbsoluteDays ?? null,
    };
    return {
      saved,
      effective: this.policy.combine(saved),
      defaults: this.policy.defaults(),
      updatedAt: row?.updatedAt.toISOString() ?? new Date(0).toISOString(),
      updatedBy: row?.updatedByName ?? null,
    };
  }

  /** Changes how long sessions last for everyone, so it needs the actor's password. */
  async updateSecurity(
    actor: Authenticated,
    input: SessionTimeouts,
    password: string,
  ): Promise<SecuritySettings> {
    await this.auth.confirmPassword(actor, password);
    await firstSaveRetry(() =>
      this.prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM security_settings WHERE id = 1 FOR UPDATE`;
        const before = await tx.securitySettings.findUnique({ where: { id: 1 } });
        await tx.securitySettings.upsert({
          where: { id: 1 },
          create: { id: 1, ...input, ...by(actor) },
          update: { ...input, ...by(actor) },
        });
        const fields = [
          'webIdleMinutes',
          'webAbsoluteHours',
          'mobileIdleHours',
          'mobileAbsoluteDays',
        ] as const;
        const empty = {
          webIdleMinutes: null,
          webAbsoluteHours: null,
          mobileIdleHours: null,
          mobileAbsoluteDays: null,
        };
        const changes = diffFields<SessionTimeouts>(before ?? empty, input, fields);
        if (changes.length) {
          await this.audit.record(
            {
              event: 'settings.security_updated',
              area: 'settings',
              entityType: 'security_settings',
              entityId: '1',
              entityLabel: 'Session timeouts',
              summary: `Changed session timeouts: ${changes.map((c) => c.field).join(', ')}`,
              changes,
              details: { emptyMeansServerDefault: true },
            },
            tx,
          );
        }
      }),
    );
    await this.policy.ensureFresh(true);
    return this.security();
  }
}

/**
 * The settings rows are created by the first save. Two admins saving for the very first time at
 * the same moment: the second insert hits the primary key; trying once more turns it into an
 * ordinary update of the row the first one created.
 */
async function firstSaveRetry<T>(save: () => Promise<T>): Promise<T> {
  try {
    return await save();
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') return save();
    throw e;
  }
}

function invalidLogo(message: string) {
  return apiError(HttpStatus.BAD_REQUEST, SETTINGS_ERROR_CODES.invalidLogo, message);
}
