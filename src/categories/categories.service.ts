import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import { slugify } from '../common/slug.js';
import { CreateCategoryDto } from './dto/create-category.dto.js';
import { UpdateCategoryDto } from './dto/update-category.dto.js';

type CategoryRecord = {
  id: string;
  parentId: string | null;
  name: string;
  slug: string;
  description: string | null;
  imageUrl: string | null;
  sortOrder: number;
  isActive: boolean;
  deletedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
};

@Injectable()
export class CategoriesService {
  constructor(private readonly prisma: PrismaService) {}

  async listAdmin(): Promise<CategoryRecord[]> {
    return this.prisma.category.findMany({ orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }] });
  }

  async listPublic() {
    const categories = await this.prisma.category.findMany({
      where: { isActive: true, deletedAt: null },
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
    });
    const byParent = new Map<string | null, typeof categories>();
    for (const category of categories) {
      const siblings = byParent.get(category.parentId) ?? [];
      siblings.push(category);
      byParent.set(category.parentId, siblings);
    }
    const buildTree = (parentId: string | null): Array<(typeof categories)[number] & { children: unknown[] }> =>
      (byParent.get(parentId) ?? []).map((category) => ({
        ...category,
        children: buildTree(category.id),
      }));
    return buildTree(null);
  }

  async findOne(id: string): Promise<CategoryRecord> {
    const category = await this.prisma.category.findUnique({ where: { id } });
    if (!category) {
      throw new NotFoundException('Categoría no encontrada');
    }
    return category;
  }

  async publicSubtreeIds(slug: string): Promise<string[]> {
    const root = await this.prisma.category.findFirst({
      where: { slug, isActive: true, deletedAt: null },
      select: { id: true },
    });
    if (!root) {
      throw new NotFoundException('Categoría no encontrada');
    }
    const categories = await this.prisma.category.findMany({
      where: { isActive: true, deletedAt: null },
      select: { id: true, parentId: true },
    });
    const ids = [root.id];
    for (let index = 0; index < ids.length; index += 1) {
      for (const category of categories) {
        if (category.parentId === ids[index] && !ids.includes(category.id)) {
          ids.push(category.id);
        }
      }
    }
    return ids;
  }

  async create(dto: CreateCategoryDto): Promise<CategoryRecord> {
    if (dto.parentId) {
      const parent = await this.prisma.category.findFirst({
        where: { id: dto.parentId, deletedAt: null },
      });
      if (!parent) {
        throw new BadRequestException('La categoría padre no existe o está eliminada');
      }
    }
    const slug = slugify(dto.slug ?? dto.name);
    if (!slug) {
      throw new BadRequestException('No se pudo generar un slug válido');
    }
    return this.prisma.category.create({
      data: { ...dto, slug },
    });
  }

  async update(id: string, dto: UpdateCategoryDto): Promise<CategoryRecord> {
    await this.findOne(id);
    if (dto.parentId === id) {
      throw new BadRequestException('Una categoría no puede ser su propia padre');
    }
    if (dto.parentId) {
      await this.findOne(dto.parentId);
      const descendants = await this.descendantIds(id);
      if (descendants.includes(dto.parentId)) {
        throw new BadRequestException('La categoría no puede moverse debajo de una descendiente');
      }
    }
    const data = { ...dto };
    if (dto.name && dto.slug === undefined) {
      data.slug = slugify(dto.name);
    } else if (dto.slug) {
      data.slug = slugify(dto.slug);
    }
    return this.prisma.category.update({ where: { id }, data });
  }

  async setAttributes(
    id: string,
    assignments: Array<{ attributeDefinitionId: string; scope: 'PRODUCT' | 'VARIANT' }>,
  ) {
    await this.findOne(id);
    const definitionIds = assignments.map(({ attributeDefinitionId }) => attributeDefinitionId);
    if (new Set(definitionIds).size !== definitionIds.length) {
      throw new BadRequestException('No repitas una definición de atributo');
    }
    const existing = await this.prisma.attributeDefinition.findMany({
      where: { id: { in: definitionIds } },
      select: { id: true, type: true },
    });
    if (existing.length !== definitionIds.length) {
      throw new BadRequestException('Una o más definiciones de atributo no existen');
    }
    const definitionsById = new Map(existing.map((definition) => [definition.id, definition]));
    if (
      assignments.some(
        ({ attributeDefinitionId, scope }) =>
          scope === 'VARIANT' && definitionsById.get(attributeDefinitionId)?.type === 'MULTISELECT',
      )
    ) {
      throw new BadRequestException('Las definiciones VARIANT deben tener un único valor por variante; MULTISELECT no está permitido');
    }
    await this.prisma.$transaction(async (transaction) => {
      await transaction.categoryAttributeDefinition.deleteMany({ where: { categoryId: id } });
      if (assignments.length) {
        await transaction.categoryAttributeDefinition.createMany({
          data: assignments.map(({ attributeDefinitionId, scope }) => ({
            categoryId: id,
            attributeDefinitionId,
            scope,
          })),
        });
      }
    });
    return this.getAttributeSchema(id);
  }

  async getAttributeSchema(id: string) {
    const category = await this.findOne(id);
    const categoryIds = [category.id];
    let parentId = category.parentId;
    while (parentId) {
      if (categoryIds.includes(parentId)) {
        throw new ConflictException('Se detectó un ciclo en el árbol de categorías');
      }
      const parent = await this.prisma.category.findUnique({ where: { id: parentId } });
      if (!parent || parent.deletedAt) {
        break;
      }
      categoryIds.push(parent.id);
      parentId = parent.parentId;
    }
    const assignments = await this.prisma.categoryAttributeDefinition.findMany({
      where: { categoryId: { in: categoryIds } },
      include: { attributeDefinition: true },
      orderBy: { attributeDefinition: { sortOrder: 'asc' } },
    });
    // Category IDs are ordered from the requested category to its ancestors.
    // The nearest assignment wins when a child intentionally overrides its parent's scope.
    const categoryDepth = new Map(categoryIds.map((categoryId, index) => [categoryId, index]));
    const ordered = [...assignments].sort(
      (left, right) =>
        (categoryDepth.get(left.categoryId) ?? Number.MAX_SAFE_INTEGER) -
        (categoryDepth.get(right.categoryId) ?? Number.MAX_SAFE_INTEGER),
    );
    const unique = new Map<string, (typeof assignments)[number]['attributeDefinition'] & { scope: 'PRODUCT' | 'VARIANT' }>();
    for (const assignment of ordered) {
      if (!unique.has(assignment.attributeDefinitionId)) {
        unique.set(assignment.attributeDefinitionId, {
          ...assignment.attributeDefinition,
          scope: assignment.scope,
        });
      }
    }
    return [...unique.values()];
  }

  async remove(id: string): Promise<{ success: true }> {
    const ids = [id, ...(await this.descendantIds(id))];
    const productCount = await this.prisma.product.count({
      where: { categoryId: { in: ids }, status: 'ACTIVE', deletedAt: null },
    });
    if (productCount) {
      throw new ConflictException('No se puede eliminar una categoría con productos activos');
    }
    await this.prisma.category.updateMany({
      where: { id: { in: ids }, deletedAt: null },
      data: { isActive: false, deletedAt: new Date() },
    });
    return { success: true };
  }

  private async descendantIds(id: string): Promise<string[]> {
    const categories = await this.prisma.category.findMany({
      where: { deletedAt: null },
      select: { id: true, parentId: true },
    });
    const descendants: string[] = [];
    const pending = [id];
    while (pending.length) {
      const parentId = pending.pop()!;
      const children = categories.filter((category) => category.parentId === parentId);
      for (const child of children) {
        if (descendants.includes(child.id)) {
          continue;
        }
        descendants.push(child.id);
        pending.push(child.id);
      }
    }
    return descendants;
  }
}