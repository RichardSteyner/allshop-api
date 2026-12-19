import { PrismaService } from '../prisma/prisma.service.js';
import { CategoriesService } from './categories.service.js';

describe('CategoriesService', () => {
  const prisma = {
    category: { findUnique: vi.fn() },
    categoryAttributeDefinition: { findMany: vi.fn() },
  } as unknown as PrismaService;
  const service = new CategoriesService(prisma);

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('collects attribute definitions from the category and its active ancestors', async () => {
    const categories = new Map([
      ['child-id', { id: 'child-id', parentId: 'parent-id', deletedAt: null }],
      ['parent-id', { id: 'parent-id', parentId: 'root-id', deletedAt: null }],
      ['root-id', { id: 'root-id', parentId: null, deletedAt: null }],
    ]);
    vi.mocked(prisma.category.findUnique).mockImplementation(async ({ where }) =>
      categories.get(where.id) as never,
    );
    vi.mocked(prisma.categoryAttributeDefinition.findMany).mockResolvedValue([
      { attributeDefinition: { id: 'material-id', key: 'material' } },
      { attributeDefinition: { id: 'size-id', key: 'size' } },
      { attributeDefinition: { id: 'material-id', key: 'material' } },
    ] as never);

    const result = await service.getAttributeSchema('child-id');

    expect(vi.mocked(prisma.categoryAttributeDefinition.findMany)).toHaveBeenCalledWith(
      expect.objectContaining({ where: { categoryId: { in: ['child-id', 'parent-id', 'root-id'] } } }),
    );
    expect(result.map(({ id }) => id)).toEqual(['material-id', 'size-id']);
  });

  it('does not inherit attributes from deleted ancestors', async () => {
    const categories = new Map([
      ['child-id', { id: 'child-id', parentId: 'deleted-id', deletedAt: null }],
      ['deleted-id', { id: 'deleted-id', parentId: null, deletedAt: new Date() }],
    ]);
    vi.mocked(prisma.category.findUnique).mockImplementation(async ({ where }) =>
      categories.get(where.id) as never,
    );
    vi.mocked(prisma.categoryAttributeDefinition.findMany).mockResolvedValue([]);

    await service.getAttributeSchema('child-id');

    expect(vi.mocked(prisma.categoryAttributeDefinition.findMany)).toHaveBeenCalledWith(
      expect.objectContaining({ where: { categoryId: { in: ['child-id'] } } }),
    );
  });
});