import { BadRequestException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../prisma/prisma.service.js';
import { CategoriesService } from '../categories/categories.service.js';
import { CatalogService } from './catalog.service.js';

describe('CatalogService', () => {
  const prisma = {
    product: { findMany: vi.fn() },
    category: { findMany: vi.fn() },
  } as unknown as PrismaService;
  const categories = {
    publicSubtreeIds: vi.fn(),
    getAttributeSchema: vi.fn().mockResolvedValue([]),
  } as unknown as CategoriesService;
  const config = {
    getOrThrow: vi.fn(() => 'https://api.example.test/media'),
  } as unknown as ConfigService;
  let catalog: CatalogService;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(prisma.category.findMany).mockResolvedValue([{ id: 'category-id' }] as never);
    vi.mocked(categories.getAttributeSchema).mockResolvedValue([]);
    catalog = new CatalogService(prisma, categories, config);
  });

  it('rejects inverted price ranges before querying the database', async () => {
    await expect(catalog.list({ minPrice: '500', maxPrice: '100' })).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(vi.mocked(prisma.product.findMany)).not.toHaveBeenCalled();
  });

  it('rejects page sizes above the API maximum', async () => {
    await expect(catalog.list({ pageSize: '51' })).rejects.toBeInstanceOf(BadRequestException);
  });

  it('filters only on declared filterable attribute options', async () => {
    vi.mocked(categories.getAttributeSchema).mockResolvedValue([
      {
        id: 'attribute-id',
        key: 'color',
        label: 'Color',
        type: 'SELECT',
        scope: 'PRODUCT',
        options: ['Rojo', 'Azul'],
        unit: null,
        isRequired: false,
        isFilterable: true,
        showInCard: true,
        sortOrder: 0,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    ] as never);
    vi.mocked(prisma.product.findMany).mockResolvedValue([]);

    await expect(catalog.list({ attr: { color: 'Verde' } })).rejects.toBeInstanceOf(
      BadRequestException,
    );
    await catalog.list({ attr: { color: 'Rojo' } });

    const query = vi.mocked(prisma.product.findMany).mock.calls[0]?.[0] as {
      where: { AND: Array<{ attributes: { path: string[]; equals: string } }> };
    };
    expect(query.where.AND[0].attributes).toEqual({ path: ['color'], equals: 'Rojo' });
  });

  it('converts numeric variant filters using the category definition type', async () => {
    vi.mocked(prisma.product.findMany).mockResolvedValue([]);
    vi.mocked(categories.getAttributeSchema).mockResolvedValue([
      {
        id: 'weight-id',
        key: 'peso_neto',
        label: 'Peso neto',
        type: 'NUMBER',
        scope: 'VARIANT',
        unit: 'kg',
        options: [],
        isFilterable: true,
      },
    ] as never);

    await catalog.list({ variant: { peso_neto: '0.5' } });

    const query = vi.mocked(prisma.product.findMany).mock.calls[0]?.[0] as {
      where: { variants: { some: { AND: Array<{ optionValues: { path: string[]; equals: number } }> } } };
    };
    expect(query.where.variants.some.AND).toContainEqual({
      optionValues: { path: ['peso_neto'], equals: 0.5 },
    });
  });

  it('rejects variant filters for PRODUCT-scoped definitions', async () => {
    vi.mocked(categories.getAttributeSchema).mockResolvedValue([
      {
        id: 'material-id',
        key: 'material',
        label: 'Material',
        type: 'TEXT',
        scope: 'PRODUCT',
        options: [],
        isFilterable: true,
      },
    ] as never);

    await expect(catalog.list({ variant: { material: 'algodón' } })).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it('rejects MULTISELECT definitions and malformed dynamic variant keys', async () => {
    vi.mocked(categories.getAttributeSchema).mockResolvedValue([
      {
        id: 'tags-id',
        key: 'tags',
        label: 'Tags',
        type: 'MULTISELECT',
        scope: 'VARIANT',
        options: ['A', 'B'],
        isFilterable: true,
      },
    ] as never);

    await expect(catalog.list({ variant: { tags: 'A' } })).rejects.toBeInstanceOf(
      BadRequestException,
    );
    await expect(catalog.list({ variant: { 'Color!': 'Negro' } })).rejects.toBeInstanceOf(
      BadRequestException,
    );
    // Express simple query parser: malformed bracket notation remains a flat key.
    await expect(catalog.list({ 'variant[Color!]': 'Negro' })).rejects.toBeInstanceOf(
      BadRequestException,
    );
    // Swagger/deepObject can also arrive with an accidentally nested variant object.
    await expect(
      catalog.list({ variant: { variant: { color: 'Negro' } } }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('filters color and size on the same active variant and returns only matching variants', async () => {
    vi.mocked(prisma.product.findMany).mockResolvedValue([]);
    vi.mocked(categories.getAttributeSchema).mockResolvedValue([
      {
        id: 'color-id', key: 'color', label: 'Color', type: 'SELECT',
        scope: 'VARIANT', options: ['Negro', 'Azul'], isFilterable: true,
      },
      {
        id: 'size-id', key: 'talla', label: 'Talla', type: 'SELECT',
        scope: 'VARIANT', options: ['M', 'L'], isFilterable: true,
      },
    ] as never);

    await catalog.list({
      variant: { color: 'Negro', talla: 'M' },
      availability: 'IN_STOCK',
      minPrice: '2000',
    });

    const query = vi.mocked(prisma.product.findMany).mock.calls[0]?.[0] as {
      where: {
        variants: {
          some: {
            AND: Array<Record<string, unknown>>;
          };
        };
      };
    };
    expect(query.where.variants.some.AND).toEqual([
      { availability: 'IN_STOCK' },
      { priceCents: { gte: 2000 } },
      { optionValues: { path: ['color'], equals: 'Negro' } },
      { optionValues: { path: ['talla'], equals: 'M' } },
    ]);
    const select = vi.mocked(prisma.product.findMany).mock.calls[0]?.[0] as {
      select: { variants: { where: { AND: Array<Record<string, unknown>> } } };
    };
    expect(select.select.variants.where.AND).toEqual(query.where.variants.some.AND);
  });

  it('returns variant option facets separately from product attributes', async () => {
    vi.mocked(prisma.product.findMany).mockResolvedValue([
      {
        id: 'product-id',
        brand: null,
        categoryId: 'category-id',
        attributes: { material: 'algodón' },
        variants: [
          { priceCents: 4599, optionValues: { color: 'Negro', talla: 'M' } },
          { priceCents: 4599, optionValues: { color: 'Negro', talla: 'L' } },
        ],
      },
    ] as never);
    vi.mocked(categories.getAttributeSchema).mockResolvedValue([
      {
        id: 'material-id',
        key: 'material',
        label: 'Material',
        type: 'TEXT',
        scope: 'PRODUCT',
        options: [],
        unit: null,
        isFilterable: true,
      },
      {
        id: 'color-id',
        key: 'color',
        label: 'Color',
        type: 'SELECT',
        scope: 'VARIANT',
        options: ['Negro', 'Azul'],
        unit: null,
        isFilterable: true,
      },
      {
        id: 'size-id',
        key: 'talla',
        label: 'Talla',
        type: 'SELECT',
        scope: 'VARIANT',
        options: ['M', 'L'],
        unit: null,
        isFilterable: true,
      },
    ] as never);

    const result = await catalog.filters({});

    expect(result.variantOptions).toEqual([
      {
        key: 'color',
        label: 'Color',
        type: 'SELECT',
        unit: null,
        options: ['Negro', 'Azul'],
        values: [{ value: 'Negro', count: 1 }],
      },
      {
        key: 'talla',
        label: 'Talla',
        type: 'SELECT',
        unit: null,
        options: ['M', 'L'],
        values: [
          { value: 'M', count: 1 },
          { value: 'L', count: 1 },
        ],
      },
    ]);
    expect(result.productAttributes[0]).toMatchObject({ key: 'material', label: 'Material' });
  });


  it('generates separate facets when a definition has different scopes across categories', async () => {
    vi.mocked(prisma.category.findMany).mockResolvedValue([
      { id: 'product-category' },
      { id: 'variant-category' },
    ] as never);
    vi.mocked(categories.getAttributeSchema).mockImplementation(async (categoryId) =>
      (categoryId === 'product-category'
        ? [{
            id: 'format-id',
            key: 'format',
            label: 'Format',
            type: 'SELECT',
            scope: 'PRODUCT',
            options: ['A4'],
            unit: null,
            isFilterable: true,
          }]
        : [{
            id: 'format-id',
            key: 'format',
            label: 'Format',
            type: 'SELECT',
            scope: 'VARIANT',
            options: ['A4'],
            unit: null,
            isFilterable: true,
          }]) as never,
    );
    vi.mocked(prisma.product.findMany).mockResolvedValue([
      {
        id: 'product-1',
        categoryId: 'product-category',
        brand: null,
        attributes: { format: 'A4' },
        variants: [{ priceCents: 1000, optionValues: {} }],
      },
      {
        id: 'product-2',
        categoryId: 'variant-category',
        brand: null,
        attributes: {},
        variants: [{ priceCents: 2000, optionValues: { format: 'A4' } }],
      },
    ] as never);

    const result = await catalog.filters({});

    expect(result.productAttributes).toEqual([
      expect.objectContaining({
        key: 'format',
        values: [{ value: 'A4', count: 1 }],
      }),
    ]);
    expect(result.variantOptions).toEqual([
      expect.objectContaining({
        key: 'format',
        values: [{ value: 'A4', count: 1 }],
      }),
    ]);
  });

  it('sorts matching products by their lowest active variant price', async () => {
    const makeProduct = (id: string, priceCents: number) => ({
      id,
      name: id,
      slug: id,
      shortDescription: null,
      description: null,
      attributes: {},
      seoTitle: null,
      seoDescription: null,
      categoryId: 'category-id',
      createdAt: new Date(),
      brand: null,
      category: { id: 'category-id', name: 'Category', slug: 'category' },
      variants: [
        {
          id: `${id}-variant`,
          sku: `${id}-sku`,
          name: 'Default',
          priceCents,
          compareAtPriceCents: null,
          currency: 'PEN',
          availability: 'IN_STOCK',
          stockQty: null,
          optionValues: {},
          sortOrder: 0,
          isDefault: true,
        },
      ],
      images: [],
    });
    vi.mocked(prisma.product.findMany).mockResolvedValue([
      makeProduct('expensive', 5000),
      makeProduct('cheap', 1500),
    ] as never);

    const result = await catalog.list({ sort: 'price_asc' });

    expect(result.items.map(({ slug }) => slug)).toEqual(['cheap', 'expensive']);
  });
});