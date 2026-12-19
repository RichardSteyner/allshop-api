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
type CategorySchemaEntry = {
  categoryId: string;
  definitions: Awaited<ReturnType<CategoriesService['getAttributeSchema']>>;
};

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
      storageKey: true,
      imageLinks: { select: { variantId: true, isPrimary: true } },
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

    const [attributeFilterResult, variantFilterResult] = await Promise.all([
      this.attributeFilters(rawQuery, categoryIds),
      this.resolveVariantOptionFilters(rawQuery, categoryIds),
    ]);
    let effectiveCategoryIds = categoryIds;
    for (const scopedCategoryIds of [
      attributeFilterResult.categoryIds,
      variantFilterResult.categoryIds,
    ]) {
      if (scopedCategoryIds) {
        effectiveCategoryIds = effectiveCategoryIds
          ? effectiveCategoryIds.filter((id) => scopedCategoryIds.includes(id))
          : scopedCategoryIds;
      }
    }
    if (
      (attributeFilterResult.categoryIds || variantFilterResult.categoryIds) &&
      effectiveCategoryIds?.length === 0
    ) {
      return { items: [], total: 0, page, pageSize };
    }
    const and: Prisma.ProductWhereInput[] = [...attributeFilterResult.filters];
    const variantOptionFilters = variantFilterResult.filters;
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
      category: { isActive: true, deletedAt: null },
      ...(effectiveCategoryIds ? { categoryId: { in: effectiveCategoryIds } } : {}),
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

    const listSelect = {
      ...publicProductSelect,
      variants: {
        ...publicProductSelect.variants,
        where: {
          deletedAt: null,
          ...(variantConditions.length ? { AND: variantConditions } : {}),
        },
      },
    } satisfies Prisma.ProductSelect;
    const products = await this.prisma.product.findMany({
      where,
      select: listSelect,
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
        category: { isActive: true, deletedAt: null },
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
        category: { isActive: true, deletedAt: null },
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
        .filter(({ key, scope }) => scope === 'PRODUCT' && Object.hasOwn(attributes, key))
        .map(({ id, key, label, type, unit, showInCard }) => ({
          id,
          key,
          label,
          type,
          unit,
          showInCard,
          value: attributes[key],
        })),
      variantOptionDefinitions: definitions
        .filter(({ scope }) => scope === 'VARIANT')
        .map(({ id, key, label, type, options, unit, isFilterable }) => ({
          id,
          key,
          label,
          type,
          options,
          unit,
          isFilterable,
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
        category: { isActive: true, deletedAt: null },
        variants: { some: { deletedAt: null } },
        ...(categoryIds ? { categoryId: { in: categoryIds } } : {}),
      },
      select: {
        id: true,
        categoryId: true,
        brand: { select: { id: true, name: true, slug: true } },
        attributes: true,
        variants: {
          where: { deletedAt: null },
          select: { priceCents: true, optionValues: true },
        },
      },
    });
    const schemas = await this.categorySchemas(categoryIds);
    const definitionGroups = new Map<string, {
      definition: CategorySchemaEntry['definitions'][number];
      categoryIds: Set<string>;
    }>();
    for (const schema of schemas) {
      for (const definition of schema.definitions) {
        if (!definition.isFilterable) {
          continue;
        }
        const groupKey = `${definition.scope}:${definition.key}`;
        const group = definitionGroups.get(groupKey) ?? {
          definition,
          categoryIds: new Set<string>(),
        };
        group.categoryIds.add(schema.categoryId);
        definitionGroups.set(groupKey, group);
      }
    }
    const productDefinitions = [...definitionGroups.entries()]
      .filter(([key]) => key.startsWith('PRODUCT:'))
      .map(([, group]) => group);
    const variantDefinitions = [...definitionGroups.entries()]
      .filter(([key]) => key.startsWith('VARIANT:'))
      .map(([, group]) => group);

    const brands = new Map<string, { id: string; name: string; slug: string }>();
    const prices: number[] = [];
    for (const product of products) {
      if (product.brand) {
        brands.set(product.brand.id, product.brand);
      }
      for (const variant of product.variants) {
        prices.push(variant.priceCents);
      }
    }

    const productAttributes = productDefinitions.map(({ definition, categoryIds: scopedIds }) => {
      const counts = new Map<string, number>();
      for (const product of products) {
        if (!scopedIds.has(product.categoryId)) {
          continue;
        }
        const raw = (product.attributes as Record<string, unknown>)[definition.key];
        const values = Array.isArray(raw) ? [...new Set(raw)] : raw === undefined ? [] : [raw];
        for (const value of values) {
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
        options: definition.options,
        values: [...counts].map(([value, count]) => ({ value, count })),
      };
    });

    const variantOptions = variantDefinitions.map(({ definition, categoryIds: scopedIds }) => {
      const counts = new Map<string, Set<string>>();
      for (const product of products) {
        if (!scopedIds.has(product.categoryId)) {
          continue;
        }
        for (const variant of product.variants) {
          const value = (variant.optionValues as Record<string, unknown>)[definition.key];
          if (typeof value !== 'string' && typeof value !== 'number' && typeof value !== 'boolean') {
            continue;
          }
          const label = String(value);
          const productIds = counts.get(label) ?? new Set<string>();
          productIds.add(product.id);
          counts.set(label, productIds);
        }
      }
      return {
        key: definition.key,
        label: definition.label,
        type: definition.type,
        unit: definition.unit,
        options: definition.options,
        values: [...counts].map(([value, productIds]) => ({ value, count: productIds.size })),
      };
    });

    return {
      brands: [...brands.values()],
      priceRange: prices.length ? { min: Math.min(...prices), max: Math.max(...prices) } : null,
      productAttributes,
      variantOptions,
    };
  }

  private async categorySchemas(categoryIds?: string[]): Promise<CategorySchemaEntry[]> {
    const ids = categoryIds ??
      (
        await this.prisma.category.findMany({
          where: { isActive: true, deletedAt: null },
          select: { id: true },
        })
      ).map(({ id }) => id);
    return Promise.all(
      ids.map(async (categoryId) => ({
        categoryId,
        definitions: await this.categories.getAttributeSchema(categoryId),
      })),
    );
  }

  private async attributeFilters(
    rawQuery: PublicQuery,
    categoryIds?: string[],
  ): Promise<{ filters: Prisma.ProductWhereInput[]; categoryIds?: string[] }> {
    const requested = this.extractAttributeFilters(rawQuery);
    if (!requested.length) {
      return { filters: [] };
    }
    const schemas = await this.categorySchemas(categoryIds);
    const definitionsByKey = new Map(
      schemas.flatMap(({ definitions }) =>
        definitions
          .filter(({ isFilterable, scope }) => isFilterable && scope === 'PRODUCT')
          .map((definition) => [definition.key, definition] as const),
      ),
    );
    const filters = requested.map(([key, rawValue]) => {
      const definition = definitionsByKey.get(key);
      if (!definition) {
        throw new BadRequestException(`El atributo ${key} no está definido como filtrable en PRODUCT`);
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
    const supportedCategoryIds = schemas
      .filter(({ definitions }) =>
        requested.every(([key]) =>
          definitions.some(
            (definition) =>
              definition.key === key &&
              definition.scope === 'PRODUCT' &&
              definition.isFilterable,
          ),
        ),
      )
      .map(({ categoryId: id }) => id);
    return { filters, categoryIds: supportedCategoryIds };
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

    // Express puede entregar deepObject como { variant: { color: 'Negro' } }.
    // Validamos todas las keys para no ignorar silenciosamente parámetros malformados.
    if (grouped !== undefined) {
      if (!grouped || typeof grouped !== 'object' || Array.isArray(grouped)) {
        throw new BadRequestException('Los filtros de opción de variante deben ser un objeto');
      }

      for (const [key, value] of Object.entries(grouped)) {
        if (!/^[a-z][a-z0-9_]*$/.test(key)) {
          throw new BadRequestException('La clave de opción de variante no es válida');
        }
        if (typeof value !== 'string') {
          throw new BadRequestException('El filtro de opción de variante ' + key + ' debe ser una cadena');
        }
        filters.push([key, value]);
      }
    }

    // Con el query parser simple, Express conserva variant[color] como key plana.
    // Detectamos también cualquier variante malformada de esa sintaxis.
    for (const [key, value] of Object.entries(query)) {
      if (!key.startsWith('variant[')) {
        continue;
      }

      const match = /^variant\[([a-z][a-z0-9_]*)\]$/.exec(key);
      if (!match) {
        throw new BadRequestException('La clave de opción de variante no es válida');
      }
      if (typeof value !== 'string') {
        throw new BadRequestException('El filtro de opción de variante ' + match[1] + ' debe ser una cadena');
      }
      filters.push([match[1], value]);
    }

    if (new Set(filters.map(([key]) => key)).size !== filters.length) {
      throw new BadRequestException('No repitas un filtro de opción de variante');
    }
    return filters;
  }
  private async resolveVariantOptionFilters(
    query: PublicQuery,
    categoryIds?: string[],
  ): Promise<{
    filters: Array<[string, string | number | boolean]>;
    categoryIds?: string[];
  }> {
    const requested = this.extractVariantOptionFilters(query);
    if (!requested.length) {
      return { filters: [] };
    }
    const schemas = await this.categorySchemas(categoryIds);
    const definitionsByKey = new Map(
      schemas.flatMap(({ definitions }) =>
        definitions
          .filter(({ isFilterable, scope }) => isFilterable && scope === 'VARIANT')
          .map((definition) => [definition.key, definition] as const),
      ),
    );
    const filters = requested.map(([key, rawValue]) => {
      const definition = definitionsByKey.get(key);
      if (!definition) {
        throw new BadRequestException(`La opción de variante ${key} no está definida como filtrable en VARIANT`);
      }
      const value = this.coerceAttributeValue(definition.type, rawValue);
      if (definition.type === AttributeType.MULTISELECT) {
        throw new BadRequestException(
          `MULTISELECT no está permitido para la opción de variante ${key}`,
        );
      }
      if (
        definition.type === AttributeType.SELECT &&
        !this.allowedOptions(definition.options).includes(String(value))
      ) {
        throw new BadRequestException(`Valor no permitido para la opción de variante ${key}`);
      }
      return [key, value] as [string, string | number | boolean];
    });
    const supportedCategoryIds = schemas
      .filter(({ definitions }) =>
        requested.every(([key]) =>
          definitions.some(
            (definition) =>
              definition.key === key &&
              definition.scope === 'VARIANT' &&
              definition.isFilterable,
          ),
        ),
      )
      .map(({ categoryId: id }) => id);
    return { filters, categoryIds: supportedCategoryIds };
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
      images: product.images.map(({ storageKey, imageLinks, ...image }) => ({
        ...image,
        variantIds: imageLinks.map(({ variantId }) => variantId),
        primaryForVariantIds: imageLinks
          .filter(({ isPrimary }) => isPrimary)
          .map(({ variantId }) => variantId),
        url: `${this.mediaBaseUrl}/${storageKey.split('/').map(encodeURIComponent).join('/')}`,
        urls: {
          small: `${this.mediaBaseUrl}/${storageKey.replace(/\/800\.webp$/, '/400.webp').split('/').map(encodeURIComponent).join('/')}`,
          medium: `${this.mediaBaseUrl}/${storageKey.split('/').map(encodeURIComponent).join('/')}`,
          large: `${this.mediaBaseUrl}/${storageKey.replace(/\/800\.webp$/, '/1600.webp').split('/').map(encodeURIComponent).join('/')}`,
        },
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