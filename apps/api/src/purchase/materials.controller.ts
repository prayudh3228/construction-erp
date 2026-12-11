import { Body, Controller, Get, HttpStatus, Param, Patch, Post } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { type Authenticated } from '../auth/auth.service';
import { CurrentAuth } from '../auth/decorators';
import { RequirePermission } from '../auth/permissions';
import { AuditService } from '../audit/audit.service';
import { apiError, parseBody } from '../common/api-error';
import { PrismaService } from '../prisma/prisma.service';
import { saveMaterialSchema, type MaterialView } from '@erp/shared';
import { z } from 'zod';

@ApiTags('materials')
@Controller()
export class MaterialsController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  @Get('materials')
  @RequirePermission('indents', 'view')
  @ApiOperation({ summary: 'Active materials with their units, by category and name' })
  async list(): Promise<MaterialView[]> {
    return this.prisma.material.findMany({
      where: { active: true },
      orderBy: [{ category: 'asc' }, { name: 'asc' }],
      select: { id: true, name: true, unit: true, category: true },
    });
  }

  @Get('admin/settings/materials')
  @RequirePermission('settings', 'view')
  async adminList(): Promise<(MaterialView & { active: boolean })[]> {
    return this.prisma.material.findMany({
      orderBy: [{ category: 'asc' }, { name: 'asc' }],
      select: { id: true, name: true, unit: true, category: true, active: true },
    });
  }

  @Post('admin/settings/materials')
  @RequirePermission('settings', 'edit')
  async create(@CurrentAuth() auth: Authenticated, @Body() body: unknown): Promise<MaterialView> {
    const input = parseBody(saveMaterialSchema, body);
    try {
      return await this.prisma.$transaction(async (tx) => {
        const row = await tx.material.create({ data: input });
        await this.audit.record(
          {
            event: 'material.created',
            area: 'stock',
            actor: auth,
            entityType: 'material',
            entityId: row.id,
            entityLabel: row.name,
            summary: `Added material ${row.name}.`,
          },
          tx,
        );
        return { id: row.id, name: row.name, unit: row.unit, category: row.category };
      });
    } catch (error) {
      if (error instanceof Error && error.message.includes('materials_name_key_unique'))
        throw apiError(
          HttpStatus.CONFLICT,
          'MATERIAL_NAME_EXISTS',
          'A material with this name already exists.',
        );
      throw error;
    }
  }

  @Patch('admin/settings/materials/:id')
  @RequirePermission('settings', 'edit')
  async update(
    @CurrentAuth() auth: Authenticated,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<MaterialView & { active: boolean }> {
    const input = parseBody(saveMaterialSchema.extend({ active: z.boolean().optional() }), body);
    const current = await this.prisma.material.findUnique({ where: { id } });
    if (!current)
      throw apiError(HttpStatus.NOT_FOUND, 'MATERIAL_NOT_FOUND', 'There is no such material.');
    return this.prisma.$transaction(async (tx) => {
      const row = await tx.material.update({
        where: { id },
        data: {
          name: input.name,
          unit: input.unit,
          category: input.category,
          active: input.active ?? current.active,
        },
      });
      await this.audit.record(
        {
          event: 'material.updated',
          area: 'stock',
          actor: auth,
          entityType: 'material',
          entityId: row.id,
          entityLabel: row.name,
          summary: `Changed material ${row.name}.`,
        },
        tx,
      );
      return {
        id: row.id,
        name: row.name,
        unit: row.unit,
        category: row.category,
        active: row.active,
      };
    });
  }
}
