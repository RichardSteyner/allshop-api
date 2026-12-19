import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { hash } from 'argon2';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { UserRole } from '../src/generated/prisma/client.js';
import { configureApp } from '../src/app.setup.js';
import { PrismaService } from '../src/prisma/prisma.service.js';

const userId = '93e8c5ed-b860-4d05-bcd2-3c19222bb182';
const categoryId = '2a5c1e19-3c4f-4f4c-9a9d-bc783c3fd2b2';
const productId = 'f7d3b0f0-04e8-4136-9f35-5b63fe9f8c05';
const variantId = 'e8d1d49b-5caf-40a5-b44e-b7794a1dd135';
const password = 'correct-test-password';

describe('API (e2e)', () => {
  let app: INestApplication<App>;
  let passwordHash: string;
  let createdProduct: Record<string, unknown>;

  const prismaMock = {
    $queryRaw: vi.fn(),
    $transaction: vi.fn(),
    user: { findUnique: vi.fn(), update: vi.fn() },
    category: { findFirst: vi.fn(), findUnique: vi.fn(), findMany: vi.fn() },
    categoryAttributeDefinition: { findMany: vi.fn() },
    product: {
      findFirst: vi.fn(),
      findUnique: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn(),
      findMany: vi.fn(),
      count: vi.fn(),
    },
    productVariant: { updateMany: vi.fn() },
  };

  beforeAll(async () => {
    passwordHash = await hash(password);
  });

  beforeEach(async () => {
    vi.stubEnv('DATABASE_URL', 'postgresql://postgres:postgres@localhost:5432/allshop');
    vi.stubEnv('JWT_ACCESS_SECRET', 'test-access-secret-that-is-long-enough');
    vi.stubEnv('JWT_REFRESH_SECRET', 'test-refresh-secret-that-is-long-enough');
    vi.stubEnv('CORS_ORIGIN', 'http://localhost:3000');
    vi.stubEnv('MEDIA_PUBLIC_BASE_URL', 'http://localhost:3001/media');

    createdProduct = {
      id: productId,
      name: 'Producto de prueba',
      slug: 'producto-de-prueba',
      shortDescription: null,
      description: 'Descripción de prueba',
      categoryId,
      status: 'ACTIVE',
      isFeatured: false,
      sortOrder: 0,
      attributes: {},
      seoTitle: null,
      seoDescription: null,
      deletedAt: null,
      createdAt: new Date(),
      updatedAt: new Date(),
      brand: null,
      category: { id: categoryId, name: 'Accesorios', slug: 'accesorios' },
      variants: [
        {
          id: variantId,
          sku: 'TEST-001',
          name: 'Unidad',
          priceCents: 1500,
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
    };
    const user = {
      id: userId,
      email: 'admin@example.com',
      passwordHash,
      refreshTokenHash: null,
      name: 'Administrador',
      role: UserRole.ADMIN,
      isActive: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    prismaMock.$queryRaw.mockResolvedValue([{ '?column?': 1 }]);
    prismaMock.$transaction.mockImplementation(async (operations: unknown) => {
      const transaction = {
        product: prismaMock.product,
        productVariant: prismaMock.productVariant,
      };
      return Array.isArray(operations)
        ? Promise.all(operations)
        : (
            operations as (transaction: typeof transaction) => Promise<unknown>
          )(transaction);
    });
    prismaMock.user.findUnique.mockImplementation(async (args: unknown) => {
      const where = (args as { where: { id?: string; email?: string } }).where;
      return where.id === userId || where.email === user.email ? user : null;
    });
    prismaMock.user.update.mockImplementation(async (args: unknown) => ({
      ...user,
      ...(args as { data: Record<string, unknown> }).data,
    }));
    prismaMock.category.findFirst.mockResolvedValue({ id: categoryId });
    prismaMock.category.findUnique.mockResolvedValue({
      id: categoryId,
      parentId: null,
      deletedAt: null,
    });
    prismaMock.category.findMany.mockResolvedValue([{ id: categoryId, parentId: null }]);
    prismaMock.categoryAttributeDefinition.findMany.mockResolvedValue([]);
    prismaMock.product.findFirst.mockImplementation(async (args: unknown) => {
      const where = (args as { where: { slug?: string; status?: string } }).where;
      return where.slug === createdProduct.slug &&
        where.status === 'ACTIVE' &&
        !createdProduct.deletedAt
        ? createdProduct
        : null;
    });
    prismaMock.product.findUnique.mockImplementation(async () => createdProduct);
    prismaMock.product.create.mockResolvedValue(createdProduct);
    prismaMock.product.update.mockImplementation(async (args: unknown) => {
      Object.assign(
        createdProduct,
        (args as { data: Record<string, unknown> }).data,
      );
      return createdProduct;
    });
    prismaMock.product.updateMany.mockResolvedValue({ count: 1 });
    prismaMock.productVariant.updateMany.mockResolvedValue({ count: 1 });
    prismaMock.product.findMany.mockResolvedValue([]);

    const { AppModule } = await import('../src/app.module.js');

    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(PrismaService)
      .useValue(prismaMock)
      .compile();

    app = moduleFixture.createNestApplication();
    configureApp(app);
    await app.init();
  });

  it('serves the database health check outside the API prefix', () => {
    return request(app.getHttpServer())
      .get('/health')
      .expect(200)
      .expect({ status: 'ok' });
  });

  it('serves Swagger UI and the OpenAPI document', async () => {
    await request(app.getHttpServer()).get('/docs').expect(200);
    const response = await request(app.getHttpServer()).get('/docs-json').expect(200);
    expect(response.body.components.securitySchemes).toHaveProperty('bearer');
    expect(response.body.paths['/api/v1/admin/products/{id}/variants/reorder']).toHaveProperty(
      'patch',
    );
    for (const [route, methods] of Object.entries(response.body.paths)) {
      for (const [method, operation] of Object.entries(
        methods as Record<string, { summary?: string; description?: string }>,
      )) {
        expect(operation.summary, `${method.toUpperCase()} ${route} summary`).toBeTruthy();
        expect(operation.description, `${method.toUpperCase()} ${route} description`).toBeTruthy();
      }
    }
    const adminProductParameters = response.body.paths['/api/v1/admin/products'].get
      .parameters as Array<{ name: string; schema: { type: string } }>;
    expect(adminProductParameters.find(({ name }) => name === 'page')?.schema.type).toBe(
      'integer',
    );
    expect(adminProductParameters.find(({ name }) => name === 'pageSize')?.schema.type).toBe(
      'integer',
    );
    const publicProductParameters = response.body.paths['/api/v1/products'].get
      .parameters as Array<{ name: string; schema: { type: string } }>;
    expect(publicProductParameters.find(({ name }) => name === 'variant[color]')?.schema.type).toBe(
      'string',
    );
    expect(publicProductParameters.find(({ name }) => name === 'variant[talla]')?.schema.type).toBe(
      'string',
    );
    const mediaPath = Object.entries(response.body.paths).find(([path]) =>
      path.endsWith('/admin/media'),
    )?.[1] as {
      post?: {
        requestBody?: {
          content?: {
            'multipart/form-data'?: { schema?: { properties?: Record<string, unknown> } };
          };
        };
      };
    };
    expect(
      mediaPath?.post?.requestBody?.content?.['multipart/form-data']?.schema?.properties,
    ).toHaveProperty('files');
  });

  it('authenticates the admin and creates a product available in the public catalog', async () => {
    const login = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email: 'admin@example.com', password })
      .expect(200);
    expect(login.body.user).toEqual({
      sub: userId,
      email: 'admin@example.com',
      name: 'Administrador',
      role: 'ADMIN',
    });
    expect(login.body).not.toHaveProperty('user.passwordHash');

    await request(app.getHttpServer())
      .post('/api/v1/admin/products')
      .set('Authorization', `Bearer ${login.body.accessToken}`)
      .send({
        name: 'Producto de prueba',
        categoryId,
        status: 'ACTIVE',
        variants: [
          {
            sku: 'TEST-001',
            name: 'Unidad',
            priceCents: 1500,
            availability: 'IN_STOCK',
            optionValues: { color: 'Azul', talla: 'M' },
          },
        ],
      })
      .expect(201);

    const publicProduct = await request(app.getHttpServer())
      .get('/api/v1/products/producto-de-prueba')
      .expect(200);
    expect(publicProduct.body.variants).toHaveLength(1);
    expect(publicProduct.body.variants[0].priceCents).toBe(1500);

    await request(app.getHttpServer())
      .get('/api/v1/products?variant%5Bcolor%5D=Azul&variant%5Btalla%5D=M')
      .expect(200);
    expect(prismaMock.product.findMany).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          variants: {
            some: {
              deletedAt: null,
              AND: [
                { optionValues: { path: ['color'], equals: 'Azul' } },
                { optionValues: { path: ['talla'], equals: 'M' } },
              ],
            },
          },
        }),
      }),
    );

    await request(app.getHttpServer())
      .patch(`/api/v1/admin/products/${productId}`)
      .set('Authorization', `Bearer ${login.body.accessToken}`)
      .send({ name: 'Producto editado' })
      .expect(200);
    await request(app.getHttpServer())
      .get('/api/v1/products/producto-editado')
      .expect(200);

    await request(app.getHttpServer())
      .delete(`/api/v1/admin/products/${productId}`)
      .set('Authorization', `Bearer ${login.body.accessToken}`)
      .expect(200);
    await request(app.getHttpServer())
      .get('/api/v1/products/producto-editado')
      .expect(404);
  });

  afterEach(async () => {
    if (app) {
      await app.close();
    }
    vi.unstubAllEnvs();
  });
});
