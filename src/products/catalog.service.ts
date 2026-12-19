import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  AttributeType,
  Prisma,
  ProductStatus,
  VariantAvailability,
} from '../generated/prisma/client.js';
import { CategoriesService } from '../categories/categories.service.js';
import { PrismaService } from '../prisma/prisma.service.js';

type PublicQuery = Record<string, unknown>;
type SortOrder = 'relevance' | 'price_asc' | 'price_desc' | 'newest' | 'name';

const publicProductSelect = {
  id: true,
  name: true,
  slug: true,
  shortDescription: true,
  description: true,
  attributes: true,
  seoTitle: true,
  seoDescription: true,
  categoryId: true,
  createdAt: true,
  brand: { select: { id: true, name: true, slug: true, logoUrl: true } },
  category: { select: { id: true, name: true, slug: true } },
  variants: {
    where: { deletedAt: null },
    orderBy: [{ sortOrder: 'asc' as const }, { createdAt: 'asc' as const }],
    select: {
      id: true,
      sku: true,
      name: true,
      priceCents: true,
      compareAtPriceCents: true,
      currency: true,
      availability: true,
      stockQty: true,
      optionValues: true,
      sortOrder: true,
      isDefault: true,
    },
  },
  images: {
    orderBy: [{ sortOrder: 'asc' as const }, { createdAt: 'asc' as const }],
    select: {
      id: true,
      variantId: true,
      storageKey: true,
      altText: true,
      sortOrder: true,
      isPrimary: true,
      width: true,
      height: true,
    },
  },
} satisfies Prisma.ProductSelect;

@Injectable()
export class CatalogService {
  private readonly mediaBaseUrl: string;

  constructor(
    private readonly prisma: PrismaService,
    private readonly categories: CategoriesService,
    config: ConfigService,
  ) {
    this.mediaBaseUrl = config.getOrThrow<string>('MEDIA_PUBLIC_BASE_URL').replace(/\/$/, '');
  }

  async list(rawQuery: PublicQuery) {
    const page = this.positiveInteger(rawQuery.page, 1, 'page');
    const pageSize = this.positiveInteger(rawQuery.pageSize, 20, 'pageSize');
    if (pageSize > 50) {
      throw new BadRequestException('pageSize no puede superar 50');
    }
    const sort = this.parseSort(rawQuery.sort);
    const q = this.stringValue(rawQuery.q);
    const categorySlug = this.stringValue(rawQuery.category);
    const categoryIds = categorySlug
      ? await this.categories.publicSubtreeIds(categorySlug)
      : undefined;
    const brandSlug = this.stringValue(rawQuery.brand);
    const minPrice = this.optionalInteger(rawQuery.minPrice, 'minPrice');
    const maxPrice = this.optionalInteger(rawQuery.maxPrice, 'maxPrice');
    if (minPrice !== undefined && maxPrice !== undefined && minPrice > maxPrice) {
      throw new BadRequestException('minPrice no puede superar maxPrice');
    }
    const featured = this.optionalBoolean(rawQuery.featured, 'featured');
    const availabilityInput = this.stringValue(rawQuery.availability);
    const availability = availabilityInput as VariantAvailability | undefined;
    if (
      availabilityInput &&
      !Object.values(VariantAvailability).includes(availabilityInput as VariantAvailability)
    ) {
      throw new BadRequestException('availability no es válido');
    }

    const attributeFilters = await this.attributeFilters(rawQuery, categoryIds);
    const and: Prisma.ProductWhereInput[] = [...attributeFilters];
    const variantOptionFilters = this.extractVariantOptionFilters(rawQuery);
    const priceFilter: Prisma.IntFilter = {
      ...(minPrice !== undefined ? { gte: minPrice } : {}),
      ...(maxPrice !== undefined ? { lte: maxPrice } : {}),
    };
    const variantConditions: Prisma.ProductVariantWhereInput[] = [
      ...(availability ? [{ availability }] : []),
      ...(minPrice !== undefined || maxPrice !== undefined
        ? [{ priceCents: priceFilter }]
        : []),
      ...variantOptionFilters.map(([key, value]) => ({
        optionValues: { path: [key], equals: value as Prisma.InputJsonValue },
      })),
    ];
    const where: Prisma.ProductWhereInput = {
      status: ProductStatus.ACTIVE,
      deletedAt: null,
      ...(categoryIds ? { categoryId: { in: categoryIds } } : {}),
      ...(brandSlug ? { brand: { slug: brandSlug, isActive: true, deletedAt: null } } : {}),
      ...(featured !== undefined ? { isFeatured: featured } : {}),
      variants: {
        some: {
          deletedAt: null,
          ...(variantConditions.length ? { AND: variantConditions } : {}),
        },
      },
      ...(and.length ? { AND: and } : {}),
    };

    let relevanceIds: string[] | undefined;
    if (q) {
      const matches = await this.prisma.$queryRaw<Array<{ id: string }>>`
        SELECT id FROM products
        WHERE search_vector @@ plainto_tsquery('spanish', ${q})
        ORDER BY ts_rank(search_vector, plainto_tsquery('spanish', ${q})) DESC
      `;
      relevanceIds = matches.map(({ id }) => id);
      if (!relevanceIds.length) {
        return { items: [], total: 0, page, pageSize };
      }
      where.id = { in: relevanceIds };
    }

    const products = await this.prisma.product.findMany({
      where,
      select: publicProductSelect,
      orderBy:
        sort === 'newest'
          ? [{ createdAt: 'desc' }, { name: 'asc' }]
          : sort === 'name'
            ? [{ name: 'asc' }]
            : [{ isFeatured: 'desc' }, { createdAt: 'desc' }],
    });
    const total = products.length;
    let ordered = products;
    if (sort === 'relevance' && relevanceIds) {
      const rank = new Map(relevanceIds.map((id, index) => [id, index]));
      ordered = [...products].sort((a, b) => (rank.get(a.id) ?? 0) - (rank.get(b.id) ?? 0));
    } else if (sort === 'price_asc' || sort === 'price_desc') {
      const sign = sort === 'price_asc' ? 1 : -1;
      ordered = [...products].sort((a, b) => sign * (this.minPrice(a) - this.minPrice(b)));
    }
    const items = ordered
      .slice((page - 1) * pageSize, page * pageSize)
      .map((product) => this.toPublicProduct(product, false));
    return { items, total, page, pageSize };
  }

  async findBySlug(slug: string) {
    const product = await this.prisma.product.findFirst({
      where: {
        slug,
        status: ProductStatus.ACTIVE,
        deletedAt: null,
        variants: { some: { deletedAt: null } },
      },
      select: publicProductSelect,
    });
    if (!product) {
      throw new NotFoundException('Producto no encontrado');
    }
    const definitions = await this.categories.getAttributeSchema(product.categoryId);
    const attributes = product.attributes as Record<string, unknown>;
    const related = await this.prisma.product.findMany({
      where: {
        categoryId: product.categoryId,
        id: { not: product.id },
        status: ProductStatus.ACTIVE,
        deletedAt: null,
        variants: { some: { deletedAt: null } },
      },
      select: publicProductSelect,
      take: 4,
      orderBy: [{ isFeatured: 'desc' }, { createdAt: 'desc' }],
    });
    return {
      ...this.toPublicProduct(product, true),
      attributes: definitions
        .filter(({ key }) => Object.hasOwn(attributes, key))
        .map(({ id, key, label, type, unit }) => ({
          id,
          key,
          label,
          type,
          unit,
          value: attributes[key],
        })),
      related: related.map((item) => this.toPublicProduct(item, false)),
    };
  }

  async filters(rawQuery: PublicQuery) {
    const categorySlug = this.stringValue(rawQuery.category);
    const categoryIds = categorySlug
      ? await this.categories.publicSubtreeIds(categorySlug)
      : undefined;
    const products = await this.prisma.product.findMany({
      where: {
        status: ProductStatus.ACTIVE,
        deletedAt: null,
        variants: { some: { deletedAt: null } },
        ...(categoryIds ? { categoryId: { in: categoryIds } } : {}),
      },
      select: {
        id: true,
        brand: { select: { id: true, name: true, slug: true } },
        categoryId: true,
        attributes: true,
        variants: {
          where: { deletedAt: null },
          select: { priceCents: true, optionValues: true },
        },
      },
    });
    const brands = new Map<string, { id: string; name: string; slug: string }>();
    const prices: number[] = [];
    const variantOptionCounts = new Map<string, Map<string, Set<string>>>();
    for (const product of products) {
      if (product.brand) {
        brands.set(product.brand.id, product.brand);
      }
      for (const variant of product.variants) {
        prices.push(variant.priceCents);
        const options = variant.optionValues as Record<string, unknown>;
        for (const [key, value] of Object.entries(options)) {
          if (typeof value !== 'string' && typeof value !== 'number' && typeof value !== 'boolean') {
            continue;
          }
          const label = String(value);
          const counts = variantOptionCounts.get(key) ?? new Map<string, Set<string>>();
          const productIds = counts.get(label) ?? new Set<string>();
          productIds.add(product.id);
          counts.set(label, productIds);
          variantOptionCounts.set(key, counts);
        }
      }
    }

    const definitions = categoryIds
      ? (await Promise.all(categoryIds.map((id) => this.categories.getAttributeSchema(id))))
          .flat()
          .filter(({ isFilterable }) => isFilterable)
      : await this.prisma.attributeDefinition.findMany({ where: { isFilterable: true } });
    const uniqueDefinitions = [...new Map(definitions.map((item) => [item.id, item])).values()];
    const attributes = uniqueDefinitions.map((definition) => {
      const counts = new Map<string, number>();
      for (const product of products) {
        const values = (product.attributes as Record<string, unknown>)[definition.key];
        const list = Array.isArray(values) ? values : values === undefined ? [] : [values];
        for (const value of list) {
          if (typeof value !== 'string' && typeof value !== 'number' && typeof value !== 'boolean') {
            continue;
          }
          const label = String(value);
          counts.set(label, (counts.get(label) ?? 0) + 1);
        }
      }
      return {
        key: definition.key,
        label: definition.label,
        type: definition.type,
        unit: definition.unit,
        values: [...counts].map(([value, count]) => ({ value, count })),
      };
    });

    return {
      brands: [...brands.values()],
      priceRange: prices.length ? { min: Math.min(...prices), max: Math.max(...prices) } : null,
      attributes,
      variantOptions: [...variantOptionCounts].map(([key, values]) => ({
        key,
        label: this.optionLabel(key),
        values: [...values].map(([value, productIds]) => ({ value, count: productIds.size })),
      })),
    };
  }

  private async attributeFilters(
    rawQuery: PublicQuery,
    categoryIds?: string[],
  ): Promise<Prisma.ProductWhereInput[]> {
    const requested = this.extractAttributeFilters(rawQuery);
    if (!requested.length) {
      return [];
    }
    const definitions = categoryIds
      ? (await Promise.all(categoryIds.map((id) => this.categories.getAttributeSchema(id)))).flat()
      : await this.prisma.attributeDefinition.findMany({ where: { isFilterable: true } });
    const uniqueDefinitions = new Map(definitions.map((definition) => [definition.key, definition]));
    return requested.map(([key, rawValue]) => {
      const definition = uniqueDefinitions.get(key);
      if (!definition?.isFilterable) {
        throw new BadRequestException(`El atributo ${key} no es filtrable en esta categoría`);
      }
      const value = this.coerceAttributeValue(definition.type, rawValue);
      if (
        (definition.type === AttributeType.SELECT ||
          definition.type === AttributeType.MULTISELECT) &&
        !this.allowedOptions(definition.options).includes(String(value))
      ) {
        throw new BadRequestException(`Valor no permitido para el atributo ${key}`);
      }
      const jsonFilter: Prisma.JsonFilter =
        definition.type === AttributeType.MULTISELECT
          ? { path: [key], array_contains: [value] as Prisma.InputJsonValue[] }
          : { path: [key], equals: value as Prisma.InputJsonValue };
      return { attributes: jsonFilter };
    });
  }

  private extractAttributeFilters(query: PublicQuery): Array<[string, string]> {
    const filters: Array<[string, string]> = [];
    const grouped = query.attr;
    if (grouped && typeof grouped === 'object' && !Array.isArray(grouped)) {
      for (const [key, value] of Object.entries(grouped)) {
        if (typeof value === 'string') {
          filters.push([key, value]);
        }
      }
    }
    for (const [key, value] of Object.entries(query)) {
      const match = /^attr\[([a-z][a-z0-9_]*)\]$/.exec(key);
      if (match && typeof value === 'string') {
        filters.push([match[1], value]);
      }
    }
    if (new Set(filters.map(([key]) => key)).size !== filters.length) {
      throw new BadRequestException('No repitas un filtro de atributo');
    }
    return filters;
  }

  private extractVariantOptionFilters(query: PublicQuery): Array<[string, string]> {
    const filters: Array<[string, string]> = [];
    const grouped = query.variant;
    if (grouped && typeof grouped === 'object' && !Array.isArray(grouped)) {
      for (const [key, value] of Object.entries(grouped)) {
        if (typeof value === 'string') {
          filters.push([key, value]);
        }
      }
    }
    for (const [key, value] of Object.entries(query)) {
      const match = /^variant\[([a-z][a-z0-9_]*)\]$/.exec(key);
      if (match && typeof value === 'string') {
        filters.push([match[1], value]);
      }
    }
    if (filters.some(([key]) => !/^[a-z][a-z0-9_]*$/.test(key))) {
      throw new BadRequestException('La clave de opción de variante no es válida');
    }
    if (new Set(filters.map(([key]) => key)).size !== filters.length) {
      throw new BadRequestException('No repitas un filtro de opción de variante');
    }
    return filters;
  }

  private optionLabel(key: string): string {
    const labels: Record<string, string> = { color: 'Color', talla: 'Talla' };
    return labels[key] ?? key.replaceAll('_', ' ');
  }

  private coerceAttributeValue(type: AttributeType, value: string): string | number | boolean {
    if (type === AttributeType.NUMBER) {
      const parsed = Number(value);
      if (!Number.isFinite(parsed)) {
        throw new BadRequestException('El filtro numérico no es válido');
      }
      return parsed;
    }
    if (type === AttributeType.BOOLEAN) {
      if (!['true', 'false'].includes(value)) {
        throw new BadRequestException('El filtro booleano debe ser true o false');
      }
      return value === 'true';
    }
    return value;
  }

  private allowedOptions(options: Prisma.JsonValue): string[] {
    return Array.isArray(options)
      ? options.filter((option): option is string => typeof option === 'string')
      : [];
  }

  private toPublicProduct(product: Prisma.ProductGetPayload<{ select: typeof publicProductSelect }>, includeDescription: boolean) {
    return {
      id: product.id,
      name: product.name,
      slug: product.slug,
      shortDescription: product.shortDescription,
      ...(includeDescription ? { description: product.description } : {}),
      attributes: product.attributes,
      seoTitle: product.seoTitle,
      seoDescription: product.seoDescription,
      brand: product.brand,
      category: product.category,
      variants: product.variants,
      images: product.images.map(({ storageKey, ...image }) => ({
        ...image,
        url: `${this.mediaBaseUrl}/${storageKey.split('/').map(encodeURIComponent).join('/')}`,
      })),
    };
  }

  private minPrice(product: Prisma.ProductGetPayload<{ select: typeof publicProductSelect }>): number {
    return product.variants.reduce(
      (minimum, variant) => Math.min(minimum, variant.priceCents),
      Number.POSITIVE_INFINITY,
    );
  }

  private positiveInteger(value: unknown, fallback: number, name: string): number {
    if (value === undefined) {
      return fallback;
    }
    const parsed = Number(value);
    if (!Number.isInteger(parsed) || parsed < 1) {
      throw new BadRequestException(`${name} debe ser un entero positivo`);
    }
    return parsed;
  }

  private optionalInteger(value: unknown, name: string): number | undefined {
    if (value === undefined) {
      return undefined;
    }
    const parsed = Number(value);
    if (!Number.isInteger(parsed) || parsed < 0) {
      throw new BadRequestException(`${name} debe ser un entero no negativo en céntimos`);
    }
    return parsed;
  }

  private optionalBoolean(value: unknown, name: string): boolean | undefined {
    if (value === undefined) {
      return undefined;
    }
    if (value === 'true' || value === true) {
      return true;
    }
    if (value === 'false' || value === false) {
      return false;
    }
    throw new BadRequestException(`${name} debe ser true o false`);
  }

  private stringValue(value: unknown): string | undefined {
    if (value === undefined) {
      return undefined;
    }
    if (typeof value !== 'string' || value.trim() === '') {
      throw new BadRequestException('El filtro debe ser una cadena no vacía');
    }
    return value.trim();
  }

  private parseSort(value: unknown): SortOrder {
    if (value === undefined) {
      return 'newest';
    }
    if (typeof value !== 'string' || !['relevance', 'price_asc', 'price_desc', 'newest', 'name'].includes(value)) {
      throw new BadRequestException('sort no es válido');
    }
    return value as SortOrder;
  }
}