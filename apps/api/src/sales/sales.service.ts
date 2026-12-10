import { HttpStatus, Injectable } from '@nestjs/common';
import {
  salesSettingsSchema,
  type SalesBookingInput,
  type SalesCollectionInput,
  type SalesInvoiceInput,
  type SalesLeadInput,
  type SalesSettings,
  type SalesUnitInput,
  type IsoDate,
  gstRatesOn,
  isValidGstin,
  INDIAN_STATES,
  toIsoDateInIndia,
} from '@erp/shared';
import { type Authenticated } from '../auth/auth.service';
import { AuditService } from '../audit/audit.service';
import { ProjectAccessService } from '../access/project-access.service';
import { apiError } from '../common/api-error';
import { Prisma, type SalesLeadStatus, type SalesUnitStatus } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { NumberingService } from '../settings/numbering.service';

const date = (value: string) => new Date(`${value}T00:00:00.000Z`);
const lower = <T extends string>(value: T) => value.toLowerCase() as Lowercase<T>;
const jsonArray = (value: unknown): string[] =>
  Array.isArray(value) && value.every((x) => typeof x === 'string') ? value : [];
const projectWhere = (auth: Authenticated, projectId?: string): Prisma.ProjectWhereInput => ({
  type: 'DEVELOPMENT',
  ...(projectId ? { id: projectId } : {}),
  ...(auth.role.allProjects ? {} : { assignments: { some: { userId: auth.user.id } } }),
});
const rowWhere = (auth: Authenticated, id: string): Prisma.SalesLeadWhereInput => ({
  id,
  project: projectWhere(auth),
});
const unitWhere = (auth: Authenticated, id: string): Prisma.SalesUnitWhereInput => ({
  id,
  project: projectWhere(auth),
});
const bookingWhere = (auth: Authenticated, id: string): Prisma.SalesBookingWhereInput => ({
  id,
  project: projectWhere(auth),
});
const bookingInclude: Prisma.SalesBookingInclude = {
  project: { select: { code: true } },
  unit: { select: { code: true } },
  collections: { orderBy: [{ receivedOn: 'asc' }, { createdAt: 'asc' }] },
  invoice: true,
};

@Injectable()
export class SalesService {
  constructor(
    private readonly db: PrismaService,
    private readonly projects: ProjectAccessService,
    private readonly audit: AuditService,
    private readonly numbering: NumberingService,
  ) {}

  private async assertDevelopment(auth: Authenticated, projectId: string) {
    const project = await this.projects.assertVisible(auth, projectId);
    if (project.type !== 'development')
      throw apiError(
        HttpStatus.BAD_REQUEST,
        'SALES_DEVELOPMENT_ONLY',
        'Sales records can only be created on development projects.',
      );
    return project;
  }

  async settings() {
    const row = await this.db.salesSettings.findUnique({ where: { id: 1 } });
    if (!row)
      throw apiError(
        HttpStatus.INTERNAL_SERVER_ERROR,
        'SALES_SETTINGS_MISSING',
        'Sales defaults are not configured.',
      );
    return {
      ...salesSettingsSchema.parse({
        leadSources: row.leadSources,
        unitTypes: row.unitTypes,
        collectionMethods: row.collectionMethods,
      }),
      updatedAt: row.updatedAt.toISOString(),
      updatedByName: row.updatedByName,
    };
  }

  async invoiceRates(issueDate: string) {
    const selectedDate = date(issueDate);
    const versions = await this.db.gstRateVersion.findMany({
      where: { effectiveFrom: { lte: selectedDate } },
      orderBy: { effectiveFrom: 'asc' },
    });
    const rates = gstRatesOn(
      versions.map((v) => ({
        effectiveFrom: toIsoDateInIndia(v.effectiveFrom),
        ratesBp: v.ratesBp,
      })),
      issueDate as IsoDate,
    );
    return {
      issueDate,
      ratesBp: rates ? [...rates] : [],
      source: 'Admin > Settings > Purchase > dated GST rates',
    };
  }

  async updateSettings(auth: Authenticated, value: SalesSettings) {
    const parsed = salesSettingsSchema.parse(value);
    const row = await this.db.$transaction(async (tx) => {
      const saved = await tx.salesSettings.upsert({
        where: { id: 1 },
        create: {
          id: 1,
          ...parsed,
          updatedById: auth.user.id,
          updatedByName: auth.user.displayName,
        },
        update: {
          ...parsed,
          updatedById: auth.user.id,
          updatedByName: auth.user.displayName,
          updatedAt: new Date(),
        },
      });
      await this.audit.record(
        {
          event: 'settings.sales_updated',
          area: 'settings',
          actor: auth,
          entityType: 'sales_settings',
          entityId: '1',
          summary: 'Changed sales defaults',
        },
        tx,
      );
      return saved;
    });
    return { ...parsed, updatedAt: row.updatedAt.toISOString(), updatedByName: row.updatedByName };
  }

  async listLeads(auth: Authenticated, projectId?: string) {
    return (
      await this.db.salesLead.findMany({
        where: { project: projectWhere(auth, projectId) },
        include: { project: { select: { code: true, name: true } } },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: 1000,
      })
    ).map((r) => ({
      id: r.id,
      projectId: r.projectId,
      projectCode: r.project.code,
      projectName: r.project.name,
      name: r.name,
      phone: r.phone,
      email: r.email,
      source: r.source,
      status: lower(r.status) as 'new' | 'contacted' | 'qualified' | 'lost',
      expectedBudgetPaise: r.expectedBudgetPaise?.toString() ?? null,
      note: r.note,
      createdAt: r.createdAt.toISOString(),
      updatedAt: r.updatedAt.toISOString(),
    }));
  }

  async createLead(auth: Authenticated, value: SalesLeadInput) {
    const project = await this.assertDevelopment(auth, value.projectId);
    const settings = await this.settings();
    if (!settings.leadSources.includes(value.source))
      throw apiError(
        HttpStatus.BAD_REQUEST,
        'SALES_SOURCE_INVALID',
        'Choose a lead source from Admin sales settings.',
      );
    const row = await this.db.$transaction(async (tx) => {
      const r = await tx.salesLead.create({
        data: {
          projectId: value.projectId,
          name: value.name,
          phone: value.phone || null,
          email: value.email || null,
          source: value.source,
          expectedBudgetPaise:
            value.expectedBudgetPaise === undefined ? null : BigInt(value.expectedBudgetPaise),
          note: value.note || null,
          createdById: auth.user.id,
          createdByName: auth.user.displayName,
        },
      });
      await this.audit.record(
        {
          event: 'sales.lead_created',
          area: 'sales',
          actor: auth,
          entityType: 'sales_lead',
          entityId: r.id,
          entityLabel: r.name,
          summary: `Created a lead for ${project.code}`,
        },
        tx,
      );
      return { id: r.id };
    });
    return (await this.listLeads(auth, value.projectId)).find((lead) => lead.id === row.id)!;
  }

  async updateLead(
    auth: Authenticated,
    id: string,
    expectedUpdatedAt: string,
    value: Omit<SalesLeadInput, 'projectId'> & {
      status: 'new' | 'contacted' | 'qualified' | 'lost';
    },
  ) {
    const row = await this.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM sales_leads WHERE id=${id}::uuid FOR UPDATE`;
      const old = await tx.salesLead.findFirst({ where: rowWhere(auth, id) });
      if (!old) throw apiError(HttpStatus.NOT_FOUND, 'SALES_LEAD_NOT_FOUND', 'Lead not found.');
      if (old.updatedAt.getTime() !== new Date(expectedUpdatedAt).getTime())
        throw apiError(HttpStatus.CONFLICT, 'STALE', 'Lead changed; refresh and try again.');
      const settings = await tx.salesSettings.findUnique({ where: { id: 1 } });
      if (value.source !== old.source && !jsonArray(settings?.leadSources).includes(value.source))
        throw apiError(
          HttpStatus.BAD_REQUEST,
          'SALES_SOURCE_INVALID',
          'Choose a lead source from Admin sales settings.',
        );
      const now = new Date();
      const r = await tx.salesLead.update({
        where: { id },
        data: {
          name: value.name,
          phone: value.phone || null,
          email: value.email || null,
          source: value.source,
          status: value.status.toUpperCase() as SalesLeadStatus,
          expectedBudgetPaise:
            value.expectedBudgetPaise === undefined ? null : BigInt(value.expectedBudgetPaise),
          note: value.note || null,
          updatedAt: new Date(Math.max(now.getTime(), old.updatedAt.getTime() + 1)),
        },
      });
      await this.audit.record(
        {
          event: 'sales.lead_updated',
          area: 'sales',
          actor: auth,
          entityType: 'sales_lead',
          entityId: id,
          entityLabel: r.name,
          summary: 'Changed a sales lead',
        },
        tx,
      );
      return { id: r.id, projectId: r.projectId };
    });
    return (await this.listLeads(auth, row.projectId)).find((lead) => lead.id === row.id)!;
  }

  async listUnits(auth: Authenticated, projectId?: string) {
    return (
      await this.db.salesUnit.findMany({
        where: { project: projectWhere(auth, projectId) },
        include: {
          project: { select: { code: true, name: true } },
          block: { select: { name: true } },
        },
        orderBy: [{ project: { code: 'asc' } }, { code: 'asc' }],
        take: 2000,
      })
    ).map((r) => ({
      id: r.id,
      projectId: r.projectId,
      projectCode: r.project.code,
      projectName: r.project.name,
      blockId: r.blockId,
      blockName: r.block?.name ?? null,
      code: r.code,
      unitType: r.unitType,
      area: r.area,
      pricePaise: r.pricePaise.toString(),
      status: lower(r.status) as 'available' | 'reserved' | 'sold' | 'inactive',
      note: r.note,
      updatedAt: r.updatedAt.toISOString(),
    }));
  }

  async createUnit(auth: Authenticated, value: SalesUnitInput) {
    const project = await this.assertDevelopment(auth, value.projectId);
    const settings = await this.settings();
    if (!settings.unitTypes.includes(value.unitType))
      throw apiError(
        HttpStatus.BAD_REQUEST,
        'SALES_UNIT_TYPE_INVALID',
        'Choose a unit type from Admin sales settings.',
      );
    if (
      value.blockId &&
      !(await this.db.projectBlock.findFirst({
        where: { id: value.blockId, projectId: value.projectId, active: true },
      }))
    )
      throw apiError(
        HttpStatus.BAD_REQUEST,
        'SALES_BLOCK_INVALID',
        'Choose an active block in this project.',
      );
    const row = await this.db.$transaction(async (tx) => {
      const r = await tx.salesUnit.create({
        data: {
          projectId: value.projectId,
          blockId: value.blockId ?? null,
          code: value.code.trim().toUpperCase(),
          unitType: value.unitType,
          area: value.area || null,
          pricePaise: BigInt(value.pricePaise),
          note: value.note || null,
          createdById: auth.user.id,
          createdByName: auth.user.displayName,
        },
      });
      await this.audit.record(
        {
          event: 'sales.unit_created',
          area: 'sales',
          actor: auth,
          entityType: 'sales_unit',
          entityId: r.id,
          entityLabel: r.code,
          summary: `Added a saleable unit to ${project.code}`,
        },
        tx,
      );
      return { id: r.id };
    });
    return (await this.listUnits(auth, value.projectId)).find((unit) => unit.id === row.id)!;
  }

  async updateUnit(
    auth: Authenticated,
    id: string,
    expectedUpdatedAt: string,
    value: Omit<SalesUnitInput, 'projectId'> & {
      status: 'available' | 'reserved' | 'sold' | 'inactive';
    },
  ) {
    const row = await this.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM sales_units WHERE id=${id}::uuid FOR UPDATE`;
      const old = await tx.salesUnit.findFirst({ where: unitWhere(auth, id) });
      if (!old) throw apiError(HttpStatus.NOT_FOUND, 'SALES_UNIT_NOT_FOUND', 'Unit not found.');
      if (old.updatedAt.getTime() !== new Date(expectedUpdatedAt).getTime())
        throw apiError(HttpStatus.CONFLICT, 'STALE', 'Unit changed; refresh and try again.');
      const liveBooking = await tx.salesBooking.findFirst({
        where: { unitId: id, status: { in: ['DRAFT', 'CONFIRMED'] } },
      });
      const desired = value.status.toUpperCase() as SalesUnitStatus;
      if (
        liveBooking ||
        ['SOLD', 'RESERVED'].includes(old.status) ||
        ['SOLD', 'RESERVED'].includes(desired)
      )
        throw apiError(
          HttpStatus.CONFLICT,
          'SALES_UNIT_BOOKED',
          'Reserved or sold status is controlled by the booking workflow.',
        );
      const settings = await tx.salesSettings.findUnique({ where: { id: 1 } });
      if (
        value.unitType !== old.unitType &&
        !jsonArray(settings?.unitTypes).includes(value.unitType)
      )
        throw apiError(
          HttpStatus.BAD_REQUEST,
          'SALES_UNIT_TYPE_INVALID',
          'Choose a unit type from Admin sales settings.',
        );
      if (
        value.blockId &&
        !(await tx.projectBlock.findFirst({
          where: { id: value.blockId, projectId: old.projectId, active: true },
        }))
      )
        throw apiError(
          HttpStatus.BAD_REQUEST,
          'SALES_BLOCK_INVALID',
          'Choose an active block in this project.',
        );
      const r = await tx.salesUnit.update({
        where: { id },
        data: {
          blockId: value.blockId ?? null,
          code: value.code.trim().toUpperCase(),
          unitType: value.unitType,
          area: value.area || null,
          pricePaise: BigInt(value.pricePaise),
          note: value.note || null,
          status: desired,
          updatedAt: new Date(Math.max(Date.now(), old.updatedAt.getTime() + 1)),
        },
      });
      await this.audit.record(
        {
          event: 'sales.unit_updated',
          area: 'sales',
          actor: auth,
          entityType: 'sales_unit',
          entityId: id,
          entityLabel: r.code,
          summary: 'Changed a saleable unit',
        },
        tx,
      );
      return { id: r.id, projectId: r.projectId };
    });
    return (await this.listUnits(auth, row.projectId)).find((unit) => unit.id === row.id)!;
  }

  private async bookingView(id: string, auth: Authenticated) {
    const r = await this.db.salesBooking.findFirst({
      where: bookingWhere(auth, id),
      include: bookingInclude,
    });
    if (!r) throw apiError(HttpStatus.NOT_FOUND, 'SALES_BOOKING_NOT_FOUND', 'Booking not found.');
    return this.presentBooking(r);
  }

  private presentBooking(
    r: Prisma.SalesBookingGetPayload<{ include: Prisma.SalesBookingInclude }>,
  ) {
    const collected = r.collections.reduce((sum, item) => sum + item.amountPaise, 0n);
    const balanceBase = r.invoice?.totalPaise ?? r.salePricePaise;
    return {
      id: r.id,
      number: r.number,
      projectId: r.projectId,
      projectCode: r.project.code,
      unitId: r.unitId,
      unitCode: r.unit.code,
      leadId: r.leadId,
      buyerName: r.buyerName,
      phone: r.phone,
      email: r.email,
      bookedOn: toIsoDateInIndia(r.bookedOn),
      salePricePaise: r.salePricePaise.toString(),
      collectedPaise: collected.toString(),
      balancePaise: (balanceBase - collected).toString(),
      status: lower(r.status) as 'draft' | 'confirmed' | 'cancelled',
      note: r.note,
      createdByName: r.createdByName,
      confirmedByName: r.confirmedByName,
      updatedAt: r.updatedAt.toISOString(),
      invoice: r.invoice
        ? {
            id: r.invoice.id,
            number: r.invoice.number,
            issueDate: toIsoDateInIndia(r.invoice.issueDate),
            description: r.invoice.description,
            buyerName: r.invoice.buyerName,
            buyerStateCode: r.invoice.buyerStateCode,
            buyerGstin: r.invoice.buyerGstin,
            taxablePaise: r.invoice.taxablePaise.toString(),
            gstRateBp: r.invoice.gstRateBp,
            cgstPaise: r.invoice.cgstPaise.toString(),
            sgstPaise: r.invoice.sgstPaise.toString(),
            igstPaise: r.invoice.igstPaise.toString(),
            totalPaise: r.invoice.totalPaise.toString(),
            createdByName: r.invoice.createdByName,
            createdAt: r.invoice.createdAt.toISOString(),
          }
        : null,
      collections: r.collections.map((c) => ({
        id: c.id,
        receivedOn: toIsoDateInIndia(c.receivedOn),
        amountPaise: c.amountPaise.toString(),
        method: c.method,
        reference: c.reference,
        note: c.note,
        recordedByName: c.recordedByName,
        createdAt: c.createdAt.toISOString(),
      })),
    };
  }

  async listBookings(auth: Authenticated, projectId?: string) {
    const rows = await this.db.salesBooking.findMany({
      where: { project: projectWhere(auth, projectId) },
      include: bookingInclude,
      orderBy: [{ bookedOn: 'desc' }, { createdAt: 'desc' }],
      take: 1000,
    });
    return rows.map((row) => this.presentBooking(row));
  }

  async createBooking(auth: Authenticated, value: SalesBookingInput) {
    await this.assertDevelopment(auth, value.projectId);
    return this.db
      .$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM sales_units WHERE id=${value.unitId}::uuid FOR UPDATE`;
        const unit = await tx.salesUnit.findFirst({
          where: {
            id: value.unitId,
            projectId: value.projectId,
            project: projectWhere(auth, value.projectId),
          },
        });
        if (!unit || unit.status !== 'AVAILABLE')
          throw apiError(
            HttpStatus.CONFLICT,
            'SALES_UNIT_UNAVAILABLE',
            'Choose an available unit in this project.',
          );
        if (
          await tx.salesBooking.findFirst({
            where: { unitId: unit.id, status: { in: ['DRAFT', 'CONFIRMED'] } },
          })
        )
          throw apiError(
            HttpStatus.CONFLICT,
            'SALES_UNIT_UNAVAILABLE',
            'There is already a live booking for this unit.',
          );
        if (
          value.leadId &&
          !(await tx.salesLead.findFirst({
            where: { id: value.leadId, projectId: value.projectId, project: projectWhere(auth) },
          }))
        )
          throw apiError(
            HttpStatus.BAD_REQUEST,
            'SALES_LEAD_INVALID',
            'Choose a lead in this project.',
          );
        const docNo = await this.numbering.next(tx, 'booking', {
          date: value.bookedOn as IsoDate,
          projectId: value.projectId,
        });
        const r = await tx.salesBooking.create({
          data: {
            number: docNo,
            projectId: value.projectId,
            unitId: value.unitId,
            leadId: value.leadId ?? null,
            buyerName: value.buyerName,
            phone: value.phone || null,
            email: value.email || null,
            bookedOn: date(value.bookedOn),
            salePricePaise: BigInt(value.salePricePaise),
            note: value.note || null,
            createdById: auth.user.id,
            createdByName: auth.user.displayName,
          },
        });
        await this.audit.record(
          {
            event: 'sales.booking_created',
            area: 'sales',
            actor: auth,
            entityType: 'sales_booking',
            entityId: r.id,
            entityLabel: r.number,
            summary: `Created a draft booking for ${unit.code}`,
          },
          tx,
        );
        return r;
      })
      .then((r) => this.bookingView(r.id, auth));
  }

  async bookingAction(
    auth: Authenticated,
    id: string,
    expectedUpdatedAt: string,
    action: 'confirm' | 'cancel',
    note?: string,
  ) {
    await this.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM sales_bookings WHERE id=${id}::uuid FOR UPDATE`;
      const old = await tx.salesBooking.findFirst({
        where: bookingWhere(auth, id),
        include: { unit: true, collections: true },
      });
      if (!old)
        throw apiError(HttpStatus.NOT_FOUND, 'SALES_BOOKING_NOT_FOUND', 'Booking not found.');
      if (old.updatedAt.getTime() !== new Date(expectedUpdatedAt).getTime())
        throw apiError(HttpStatus.CONFLICT, 'STALE', 'Booking changed; refresh and try again.');
      if (action === 'confirm') {
        if (old.status !== 'DRAFT' || old.unit.status !== 'AVAILABLE')
          throw apiError(
            HttpStatus.CONFLICT,
            'SALES_BOOKING_STATE',
            'This booking cannot be confirmed.',
          );
        const stamp = new Date(Math.max(Date.now(), old.updatedAt.getTime() + 1));
        await tx.salesBooking.update({
          where: { id },
          data: {
            status: 'CONFIRMED',
            confirmedById: auth.user.id,
            confirmedByName: auth.user.displayName,
            confirmedAt: stamp,
            updatedAt: stamp,
          },
        });
        await tx.salesUnit.update({
          where: { id: old.unitId },
          data: { status: 'RESERVED', updatedAt: stamp },
        });
        await this.audit.record(
          {
            event: 'sales.booking_confirmed',
            area: 'sales',
            actor: auth,
            entityType: 'sales_booking',
            entityId: id,
            entityLabel: old.number,
            summary: `Confirmed booking ${old.number}`,
            details: { note },
          },
          tx,
        );
      } else {
        if (old.status === 'CANCELLED' || old.collections.length)
          throw apiError(
            HttpStatus.CONFLICT,
            'SALES_BOOKING_STATE',
            'A cancelled booking or a booking with collections cannot be cancelled.',
          );
        const stamp = new Date(Math.max(Date.now(), old.updatedAt.getTime() + 1));
        await tx.salesBooking.update({
          where: { id },
          data: {
            status: 'CANCELLED',
            cancelledById: auth.user.id,
            cancelledByName: auth.user.displayName,
            cancelledAt: stamp,
            updatedAt: stamp,
            note: note ?? old.note,
          },
        });
        if (old.unit.status === 'RESERVED')
          await tx.salesUnit.update({
            where: { id: old.unitId },
            data: { status: 'AVAILABLE', updatedAt: stamp },
          });
        await this.audit.record(
          {
            event: 'sales.booking_cancelled',
            area: 'sales',
            actor: auth,
            entityType: 'sales_booking',
            entityId: id,
            entityLabel: old.number,
            summary: `Cancelled booking ${old.number}`,
            details: { note },
          },
          tx,
        );
      }
    });
    return this.bookingView(id, auth);
  }

  async recordCollection(auth: Authenticated, bookingId: string, value: SalesCollectionInput) {
    const settings = await this.settings();
    if (!settings.collectionMethods.includes(value.method))
      throw apiError(
        HttpStatus.BAD_REQUEST,
        'SALES_COLLECTION_METHOD_INVALID',
        'Choose a collection method from Admin sales settings.',
      );
    await this.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM sales_bookings WHERE id=${bookingId}::uuid FOR UPDATE`;
      const booking = await tx.salesBooking.findFirst({
        where: bookingWhere(auth, bookingId),
        include: { unit: true, collections: true, invoice: true },
      });
      if (!booking)
        throw apiError(HttpStatus.NOT_FOUND, 'SALES_BOOKING_NOT_FOUND', 'Booking not found.');
      if (booking.status !== 'CONFIRMED')
        throw apiError(
          HttpStatus.CONFLICT,
          'SALES_BOOKING_STATE',
          'Collections need a confirmed booking.',
        );
      const collected = booking.collections.reduce((sum, item) => sum + item.amountPaise, 0n);
      const amount = BigInt(value.amountPaise);
      const balanceBase = booking.invoice?.totalPaise ?? booking.salePricePaise;
      if (amount <= 0n || collected + amount > balanceBase)
        throw apiError(
          HttpStatus.BAD_REQUEST,
          'SALES_COLLECTION_EXCEEDS_BALANCE',
          'The collection must be positive and no greater than the booking balance.',
        );
      const r = await tx.salesCollection.create({
        data: {
          bookingId,
          receivedOn: date(value.receivedOn),
          amountPaise: amount,
          method: value.method,
          reference: value.reference || null,
          note: value.note || null,
          recordedById: auth.user.id,
          recordedByName: auth.user.displayName,
        },
      });
      if (collected + amount === balanceBase)
        await tx.salesUnit.update({
          where: { id: booking.unitId },
          data: {
            status: 'SOLD',
            updatedAt: new Date(Math.max(Date.now(), booking.unit.updatedAt.getTime() + 1)),
          },
        });
      await this.audit.record(
        {
          event: 'sales.collection_recorded',
          area: 'sales',
          actor: auth,
          entityType: 'sales_collection',
          entityId: r.id,
          entityLabel: booking.number,
          summary: `Recorded a collection for ${booking.number}`,
          details: { amountPaise: amount.toString(), method: value.method },
        },
        tx,
      );
    });
    return this.bookingView(bookingId, auth);
  }

  async issueInvoice(auth: Authenticated, bookingId: string, value: SalesInvoiceInput) {
    await this.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM sales_bookings WHERE id=${bookingId}::uuid FOR UPDATE`;
      const booking = await tx.salesBooking.findFirst({
        where: bookingWhere(auth, bookingId),
        include: { project: true, unit: true, invoice: true, collections: true },
      });
      if (!booking)
        throw apiError(HttpStatus.NOT_FOUND, 'SALES_BOOKING_NOT_FOUND', 'Booking not found.');
      if (booking.status !== 'CONFIRMED' || booking.invoice)
        throw apiError(
          HttpStatus.CONFLICT,
          'SALES_INVOICE_STATE',
          'Only a confirmed booking without an invoice can be invoiced.',
        );
      const booked = toIsoDateInIndia(booking.bookedOn);
      if (value.issueDate < booked)
        throw apiError(
          HttpStatus.BAD_REQUEST,
          'SALES_INVOICE_DATE',
          'Invoice date cannot be before the booking date.',
        );
      const projectState = booking.project.stateCode;
      if (!projectState || !INDIAN_STATES.some((s) => s.code === projectState))
        throw apiError(
          HttpStatus.CONFLICT,
          'SALES_PROJECT_STATE_REQUIRED',
          "Set the development project's GST state before issuing an invoice.",
        );
      if (
        value.buyerGstin &&
        (!isValidGstin(value.buyerGstin) || value.buyerGstin.slice(0, 2) !== value.buyerStateCode)
      )
        throw apiError(
          HttpStatus.BAD_REQUEST,
          'SALES_BUYER_GSTIN_INVALID',
          'The buyer GSTIN must be valid and match the selected state.',
        );
      const issueDate = date(value.issueDate);
      const gst = await tx.gstRateVersion.findFirst({
        where: { effectiveFrom: { lte: issueDate } },
        orderBy: { effectiveFrom: 'desc' },
      });
      if (
        !gst ||
        !gstRatesOn(
          [{ effectiveFrom: toIsoDateInIndia(gst.effectiveFrom), ratesBp: gst.ratesBp }],
          value.issueDate as IsoDate,
        )?.includes(value.gstRateBp)
      )
        throw apiError(
          HttpStatus.BAD_REQUEST,
          'SALES_GST_RATE_INVALID',
          'Choose a GST rate in force on the invoice date from Admin settings.',
        );
      const taxable = booking.salePricePaise;
      const totalTax = (taxable * BigInt(value.gstRateBp) + 5000n) / 10000n;
      const interstate = projectState !== value.buyerStateCode;
      const igst = interstate ? totalTax : 0n;
      const cgst = interstate ? 0n : totalTax / 2n;
      const sgst = interstate ? 0n : totalTax - cgst;
      const priorCollections = booking.collections.reduce((sum, row) => sum + row.amountPaise, 0n);
      const total = taxable + totalTax;
      if (priorCollections > total)
        throw apiError(
          HttpStatus.CONFLICT,
          'SALES_INVOICE_COLLECTIONS',
          'Existing collections exceed the calculated invoice total.',
        );
      const number = await this.numbering.next(tx, 'sales_invoice', {
        date: value.issueDate as IsoDate,
        projectId: booking.projectId,
      });
      const row = await tx.salesInvoice.create({
        data: {
          number,
          bookingId,
          projectId: booking.projectId,
          issueDate,
          description: value.description,
          buyerName: booking.buyerName,
          buyerStateCode: value.buyerStateCode,
          buyerGstin: value.buyerGstin || null,
          taxablePaise: taxable,
          gstRateBp: value.gstRateBp,
          cgstPaise: cgst,
          sgstPaise: sgst,
          igstPaise: igst,
          totalPaise: total,
          createdById: auth.user.id,
          createdByName: auth.user.displayName,
        },
      });
      await this.audit.record(
        {
          event: 'sales.invoice_issued',
          area: 'sales',
          actor: auth,
          entityType: 'sales_invoice',
          entityId: row.id,
          entityLabel: number,
          summary: `Issued a sales tax invoice for ${booking.number}`,
          details: { gstRateBp: value.gstRateBp, totalPaise: total.toString(), interstate },
        },
        tx,
      );
      return row;
    });
    const booking = await this.bookingView(bookingId, auth);
    if (!booking.invoice)
      throw apiError(
        HttpStatus.INTERNAL_SERVER_ERROR,
        'SALES_INVOICE_NOT_FOUND',
        'The issued invoice could not be loaded.',
      );
    return booking.invoice;
  }
}
