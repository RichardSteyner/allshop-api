import { BadRequestException } from '@nestjs/common';
import { CategoriesService } from '../categories/categories.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { ProductsService } from './products.service.js';
import { ProductAttributesValidator } from './product-attributes.validator.js';

describe('ProductsService variant options', () => {
  const prisma = {
    category: { findFirst: vi.fn() },
    product: { findFirst: vi.fn(), create: vi.fn() },
  } as unknown as PrismaService;
  const categories = { getAttributeSchema: vi.fn() } as unknown as CategoriesService;
  let service: ProductsService;

  beforeEach(() => {
    vi.clearAllMocks();
    service = new ProductsService(prisma, categories, new ProductAttributesValidator());
    vi.mocked(prisma.category.findFirst).mockResolvedValue({ id: 'category-id' } as never);
    vi.mocked(categories.getAttributeSchema).mockResolvedValue([]);
    vi.mocked(prisma.product.findFirst).mockResolvedValue(null);
  });

  it('creates variants with normalized color and size option values', async () => {
    vi.mocked(prisma.product.create).mockResolvedValue({
      id: 'product-id',
      slug: 'polo-dragon-ball-z',
    } as never);

    await service.create({
      name: 'Polo Dragon Ball Z',
      categoryId: 'category-id',
      variants: [
        {
          sku: 'DBZ-NEG-M',
          name: 'Negro / M',
          priceCents: 4599,
          optionValues: { color: ' Negro ', talla: 'M' },
        },
        {
          sku: 'DBZ-NEG-L',
          name: 'Negro / L',
          priceCents: 4599,
          optionValues: { color: 'Negro', talla: 'L' },
          isDefault: false,
        },
      ],
    });

    const createArgs = vi.mocked(prisma.product.create).mock.calls[0]?.[0] as {
      data: { variants: { create: Array<{ optionValues: Record<string, unknown> }> } };
    };
    expect(createArgs.data.variants.create.map(({ optionValues }) => optionValues)).toEqual([
      { color: 'Negro', talla: 'M' },
      { color: 'Negro', talla: 'L' },
    ]);
  });

  it('rejects duplicate option combinations even when SKUs differ', async () => {
    await expect(
      service.create({
        name: 'Polo Dragon Ball Z',
        categoryId: 'category-id',
        variants: [
          {
            sku: 'DBZ-NEG-M-1',
            name: 'Negro / M',
            priceCents: 4599,
            optionValues: { color: 'Negro', talla: 'M' },
          },
          {
            sku: 'DBZ-NEG-M-2',
            name: 'Negro / M duplicada',
            priceCents: 4599,
            optionValues: { talla: 'M', color: 'Negro' },
          },
        ],
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(vi.mocked(prisma.product.create)).not.toHaveBeenCalled();
  });

  it('rejects nested values that cannot be used as searchable variant options', async () => {
    await expect(
      service.create({
        name: 'Polo Dragon Ball Z',
        categoryId: 'category-id',
        variants: [
          {
            sku: 'DBZ-NEG-M',
            name: 'Negro / M',
            priceCents: 4599,
            optionValues: { color: { name: 'Negro' } } as never,
          },
        ],
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});