import { Controller, Get } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { type MaterialView } from '@erp/shared';
import { RequirePermission } from '../auth/permissions';
import { PrismaService } from '../prisma/prisma.service';

/**
 * The material list (Q12) that indent lines are picked from. Read-only for now: the Stores phase
 * adds codes, stock and screens to change it. Anyone who can see indents may read it.
 */
@ApiTags('materials')
@Controller('materials')
export class MaterialsController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  @RequirePermission('indents', 'view')
  @ApiOperation({ summary: 'Active materials with their units, by category and name' })
  async list(): Promise<MaterialView[]> {
    const rows = await this.prisma.material.findMany({
      where: { active: true },
      orderBy: [{ category: 'asc' }, { name: 'asc' }],
      select: { id: true, name: true, unit: true, category: true },
    });
    return rows;
  }
}
