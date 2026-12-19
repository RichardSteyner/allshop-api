import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { CreateAttributeDefinitionDto } from './dto/create-attribute-definition.dto.js';
import { UpdateAttributeDefinitionDto } from './dto/update-attribute-definition.dto.js';

const attributeSelect = {
  id: true,
  key: true,
  label: true,
  type: true,
  options: true,
  unit: true,
  isRequired: true,
  isFilterable: true,
  showInCard: true,
  sortOrder: true,
  createdAt: true,
  updatedAt: true,
} as const;

@Injectable()
export class AttributesService {
  constructor(private readonly prisma: PrismaService) {}

  list() {
    return this.prisma.attributeDefinition.findMany({
      select: attributeSelect,
      orderBy: [{ sortOrder: 'asc' }, { label: 'asc' }],
    });
  }

  async findOne(id: string) {
    const definition = await this.prisma.attributeDefinition.findUnique({
      where: { id },
      select: attributeSelect,
    });
    if (!definition) {
      throw new NotFoundException('Definición de atributo no encontrada');
    }
    return definition;
  }

  async create(dto: CreateAttributeDefinitionDto) {
    const key = dto.key.trim().toLowerCase();
    this.validateOptions(dto.type, dto.options ?? []);
    if (await this.prisma.attributeDefinition.findUnique({ where: { key } })) {
      throw new ConflictException('Ya existe una definición con esa clave');
    }
    return this.prisma.attributeDefinition.create({
      data: {
        ...dto,
        key,
        options: (dto.options ?? []) as Prisma.InputJsonValue,
      },
      select: attributeSelect,
    });
  }

  async update(id: string, dto: UpdateAttributeDefinitionDto) {
    const current = await this.findOne(id);
    const key = dto.key?.trim().toLowerCase();
    const { options, ...fields } = dto;
    this.validateOptions(
      dto.type ?? current.type,
      options ?? (Array.isArray(current.options) ? current.options : []),
    );
    if (key && key !== current.key) {
      if (await this.prisma.attributeDefinition.findUnique({ where: { key } })) {
        throw new ConflictException('Ya existe una definición con esa clave');
      }
      if (await this.catalogUsesKey(current.key)) {
        throw new ConflictException('No se puede cambiar la clave mientras esté usada por productos o variantes');
      }
    }
    return this.prisma.attributeDefinition.update({
      where: { id },
      data: {
        ...fields,
        ...(key ? { key } : {}),
        ...(options !== undefined ? { options: options as Prisma.InputJsonValue } : {}),
      },
      select: attributeSelect,
    });
  }

  async remove(id: string) {
    const definition = await this.findOne(id);
    const assignments = await this.prisma.categoryAttributeDefinition.count({
      where: { attributeDefinitionId: id },
    });
    if (assignments || (await this.catalogUsesKey(definition.key))) {
      throw new ConflictException('Desasigna el atributo y elimina su uso en productos o variantes antes de borrarlo');
    }
    await this.prisma.attributeDefinition.delete({ where: { id } });
    return { success: true };
  }

  private async catalogUsesKey(key: string): Promise<boolean> {
    const result = await this.prisma.$queryRaw<Array<{ used: boolean }>>`
      SELECT
        EXISTS (SELECT 1 FROM products WHERE attributes ? ${key} AND deleted_at IS NULL)
        OR EXISTS (
          SELECT 1 FROM product_variants
          WHERE option_values ? ${key} AND deleted_at IS NULL
        ) AS used
    `;
    if (!result[0]) {
      throw new BadRequestException('No se pudo comprobar el uso del atributo');
    }
    return result[0].used;
  }

  private validateOptions(type: string, options: unknown[]): void {
    const optionTypes = ['SELECT', 'MULTISELECT'];
    if (optionTypes.includes(type) && !options.length) {
      throw new BadRequestException(`${type} requiere al menos una opción`);
    }
    if (options.some((option) => typeof option !== 'string' || !option.trim())) {
      throw new BadRequestException('Las opciones deben ser cadenas no vacías');
    }
    if (new Set(options).size !== options.length) {
      throw new BadRequestException('Las opciones no deben repetirse');
    }
    if (!optionTypes.includes(type) && options.length) {
      throw new BadRequestException('Solo SELECT y MULTISELECT admiten opciones');
    }
  }
}