import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { CategoriesService } from '../categories/categories.service.js';
import { slugify } from '../common/slug.js';
import { CreateProductDto } from './dto/create-product.dto.js';
import { CreateVariantDto } from './dto/create-variant.dto.js';
import { AdminProductsQueryDto } from './dto/admin-products-query.dto.js';
import { ReorderVariantsDto } from './dto/reorder-variants.dto.js';
import { UpdateProductDto } from './dto/update-product.dto.js';
import { UpdateVariantDto } from './dto/update-variant.dto.js';
import { ProductAttributesValidator } from './product-attributes.validator.js';

const productSelect = {
  id: true,
  name: true,
  slug: true,
  shortDescription: true,
  description: true,
  brandId: true,
  categoryId: true,
  status: true,
  isFeatured: true,
  sortOrder: true,
  attributes: true,
  seoTitle: true,
  seoDescription: true,
  deletedAt: true,
  createdAt: true,
  updatedAt: true,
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
export class ProductsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly categories: CategoriesService,
    private readonly attributesValidator: ProductAttributesValidator,
  ) {}

  async listAdmin(query: AdminProductsQueryDto) {
    const where: Prisma.ProductWhereInput = {
      ...(query.status ? { status: query.status } : {}),
      ...(query.categoryId ? { categoryId: query.categoryId } : {}),
      ...(query.brandId ? { brandId: query.brandId } : {}),
      ...(query.q
        ? {
            OR: [
              { name: { contains: query.q, mode: 'insensitive' } },
              { slug: { contains: query.q, mode: 'insensitive' } },
            ],
          }
        : {}),
    };
    const [items, total] = await this.prisma.$transaction([
      this.prisma.product.findMany({
        where,
        select: productSelect,
        orderBy: [{ updatedAt: 'desc' }, { name: 'asc' }],
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
      this.prisma.product.count({ where }),
    ]);
    return { items, total, page: query.page, pageSize: query.pageSize };
  }

  async findAdmin(id: string) {
    const product = await this.prisma.product.findUnique({
      where: { id },
      select: productSelect,
    });
    if (!product) {
      throw new NotFoundException('Producto no encontrado');
    }
    return product;
  }

  async create(dto: CreateProductDto) {
    await this.assertCategory(dto.categoryId);
    if (dto.brandId) {
      await this.assertBrand(dto.brandId);
    }
    const {
      variants: variantDtos,
      brandId,
      categoryId,
      attributes: inputAttributes,
      ...fields
    } = dto;
    const attributes = inputAttributes ?? {};
    const schema = await this.categories.getAttributeSchema(dto.categoryId);
    this.attributesValidator.validate(
      schema.filter(({ scope }) => scope === 'PRODUCT'),
      attributes,
      'atributo de producto',
    );
    const variants = this.prepareVariants(variantDtos);
    this.validateVariantOptions(
      schema.filter(({ scope }) => scope === 'VARIANT'),
      variants,
    );
    const slug = await this.uniqueSlug(dto.slug ?? dto.name);
    const product = await this.prisma.product.create({
      data: {
        ...fields,
        slug,
        attributes: attributes as Prisma.InputJsonValue,
        category: { connect: { id: categoryId } },
        ...(brandId ? { brand: { connect: { id: brandId } } } : {}),
        variants: { create: variants.map((variant) => this.variantData(variant)) },
      },
      select: productSelect,
    });
    return product;
  }

  async update(id: string, dto: UpdateProductDto) {
    const current = await this.findAdmin(id);
    const {
      categoryId: newCategoryId,
      brandId: newBrandId,
      attributes: newAttributes,
      ...fields
    } = dto;
    const categoryId = newCategoryId ?? current.categoryId;
    const attributes = newAttributes ?? (current.attributes as Record<string, unknown>);
    await this.assertCategory(categoryId);
    if (newBrandId) {
      await this.assertBrand(newBrandId);
    }
    const schema = await this.categories.getAttributeSchema(categoryId);
    this.attributesValidator.validate(
      schema.filter(({ scope }) => scope === 'PRODUCT'),
      attributes,
      'atributo de producto',
    );
    this.validateVariantOptions(
      schema.filter(({ scope }) => scope === 'VARIANT'),
      current.variants,
    );

    const slugInput = dto.slug ?? (dto.name ? dto.name : undefined);
    const slug = slugInput ? await this.uniqueSlug(slugInput, id) : undefined;
    return this.prisma.product.update({
      where: { id },
      data: {
        ...fields,
        ...(slug ? { slug } : {}),
        ...(newCategoryId ? { category: { connect: { id: newCategoryId } } } : {}),
        ...(newBrandId !== undefined
          ? newBrandId
            ? { brand: { connect: { id: newBrandId } } }
            : { brand: { disconnect: true } }
          : {}),
        ...(newAttributes !== undefined
          ? { attributes: newAttributes as Prisma.InputJsonValue }
          : {}),
      },
      select: productSelect,
    });
  }

  async duplicate(id: string) {
    const source = await this.prisma.product.findUnique({
      where: { id },
      include: {
        variants: { where: { deletedAt: null }, orderBy: { sortOrder: 'asc' } },
        images: { include: { imageLinks: true }, orderBy: { sortOrder: 'asc' } },
      },
    });
    if (!source) {
      throw new NotFoundException('Producto no encontrado');
    }
    const uniqueSuffix = randomUUID().slice(0, 8);
    return this.prisma.$transaction(async (transaction) => {
      const duplicated = await transaction.product.create({
        data: {
          name: `${source.name} (copia)`,
          slug: `${source.slug}-copia-${uniqueSuffix}`,
          shortDescription: source.shortDescription,
          description: source.description,
          brandId: source.brandId,
          categoryId: source.categoryId,
          status: 'DRAFT',
          isFeatured: false,
          sortOrder: source.sortOrder,
          attributes: source.attributes as Prisma.InputJsonValue,
          seoTitle: source.seoTitle,
          seoDescription: source.seoDescription,
        },
        select: { id: true },
      });
      const variantIds = new Map<string, string>();
      for (const [index, variant] of source.variants.entries()) {
        const copy = await transaction.productVariant.create({
          data: {
            productId: duplicated.id,
            sku: `${variant.sku}-COPY-${uniqueSuffix}-${index + 1}`,
            name: variant.name,
            priceCents: variant.priceCents,
            compareAtPriceCents: variant.compareAtPriceCents,
            currency: variant.currency,
            availability: variant.availability,
            stockQty: variant.stockQty,
            optionValues: variant.optionValues as Prisma.InputJsonValue,
            sortOrder: variant.sortOrder,
            isDefault: variant.isDefault,
          },
          select: { id: true },
        });
        variantIds.set(variant.id, copy.id);
      }
      for (const image of source.images) {
        const duplicatedImage = await transaction.productImage.create({
          data: {
            productId: duplicated.id,
            storageKey: image.storageKey,
            altText: image.altText,
            sortOrder: image.sortOrder,
            isPrimary: image.isPrimary,
            width: image.width,
            height: image.height,
          },
          select: { id: true },
        });
        const imageLinks = image.imageLinks
          .map((link) => ({
            imageId: duplicatedImage.id,
            productId: duplicated.id,
            variantId: variantIds.get(link.variantId),
            isPrimary: link.isPrimary,
          }))
          .filter((link): link is {
            imageId: string;
            productId: string;
            variantId: string;
            isPrimary: boolean;
          } => Boolean(link.variantId));
        if (imageLinks.length) {
          await transaction.productImageVariant.createMany({ data: imageLinks });
        }
      }
      return transaction.product.findUniqueOrThrow({
        where: { id: duplicated.id },
        select: productSelect,
      });
    });
  }

  async remove(id: string) {
    await this.findAdmin(id);
    const now = new Date();
    await this.prisma.$transaction([
      this.prisma.productVariant.updateMany({
        where: { productId: id, deletedAt: null },
        data: { deletedAt: now },
      }),
      this.prisma.product.update({
        where: { id },
        data: { deletedAt: now, status: 'ARCHIVED', isFeatured: false },
      }),
    ]);
    return { success: true };
  }

  async addVariant(productId: string, dto: CreateVariantDto) {
    const product = await this.findAdmin(productId);
    if (product.deletedAt) {
      throw new NotFoundException('Producto no encontrado');
    }
    const optionValues = this.normalizeVariantOptions(dto.optionValues);
    const schema = await this.categories.getAttributeSchema(product.categoryId);
    this.validateVariantOptions(
      schema.filter(({ scope }) => scope === 'VARIANT'),
      [...product.variants, { optionValues }],
    );
    await this.assertUniqueVariantOptions(productId, optionValues);
    const variant = await this.prisma.$transaction(async (transaction) => {
      if (dto.isDefault) {
        await transaction.productVariant.updateMany({
          where: { productId, deletedAt: null },
          data: { isDefault: false },
        });
      }
      return transaction.productVariant.create({
        data: {
          ...this.variantData(dto),
          optionValues,
          product: { connect: { id: productId } },
          isDefault: dto.isDefault ?? false,
        },
        select: { id: true, sku: true, name: true, priceCents: true, availability: true },
      });
    });
    return variant;
  }

  async updateVariant(productId: string, variantId: string, dto: UpdateVariantDto) {
    const product = await this.findAdmin(productId);
    const currentVariant = product.variants.find((variant) => variant.id === variantId);
    if (!currentVariant) {
      throw new NotFoundException('Variante no encontrada');
    }
    const { optionValues, ...fields } = dto;
    const normalizedOptions =
      optionValues !== undefined ? this.normalizeVariantOptions(optionValues) : undefined;
    const schema = await this.categories.getAttributeSchema(product.categoryId);
    const resultingVariants = product.variants.map((variant) => ({
      optionValues:
        variant.id === variantId
          ? (normalizedOptions ?? (variant.optionValues as Record<string, unknown>))
          : (variant.optionValues as Record<string, unknown>),
    }));
    this.validateVariantOptions(
      schema.filter(({ scope }) => scope === 'VARIANT'),
      resultingVariants,
    );
    if (normalizedOptions) {
      await this.assertUniqueVariantOptions(productId, normalizedOptions, variantId);
    }
    if (dto.isDefault === false && currentVariant.isDefault) {
      throw new BadRequestException('La variante predeterminada debe reemplazarse, no desmarcarse directamente');
    }
    return this.prisma.$transaction(async (transaction) => {
      if (dto.isDefault) {
        await transaction.productVariant.updateMany({
          where: { productId, deletedAt: null, NOT: { id: variantId } },
          data: { isDefault: false },
        });
      }
      return transaction.productVariant.update({
        where: { id: variantId },
        data: {
          ...fields,
          ...(normalizedOptions !== undefined
            ? { optionValues: normalizedOptions as Prisma.InputJsonValue }
            : {}),
        },
        select: { id: true, sku: true, name: true, priceCents: true, availability: true },
      });
    });
  }

  async removeVariant(productId: string, variantId: string) {
    await this.assertVariant(productId, variantId);
    const active = await this.prisma.productVariant.findMany({
      where: { productId, deletedAt: null },
      select: { id: true, isDefault: true },
    });
    if (active.length <= 1) {
      throw new ConflictException('Todo producto debe conservar al menos una variante');
    }
    const target = active.find((variant) => variant.id === variantId);
    await this.prisma.$transaction(async (transaction) => {
      await transaction.productImageVariant.deleteMany({ where: { variantId } });
      await transaction.productVariant.update({
        where: { id: variantId },
        data: { deletedAt: new Date(), isDefault: false },
      });
      if (target?.isDefault) {
        await transaction.productVariant.update({
          where: { id: active.find((variant) => variant.id !== variantId)!.id },
          data: { isDefault: true },
        });
      }
    });
    return { success: true };
  }

  async reorderVariants(productId: string, dto: ReorderVariantsDto) {
    const variants = await this.prisma.productVariant.findMany({
      where: { productId, deletedAt: null },
      select: { id: true },
    });
    if (
      variants.length !== dto.variantIds.length ||
      variants.some(({ id }) => !dto.variantIds.includes(id))
    ) {
      throw new BadRequestException('Debe enviar exactamente las variantes activas del producto');
    }
    await this.prisma.$transaction(
      dto.variantIds.map((id, sortOrder) =>
        this.prisma.productVariant.update({ where: { id }, data: { sortOrder } }),
      ),
    );
    return this.findAdmin(productId);
  }

  private validateVariantOptions(
    rules: import('./product-attributes.validator.js').AttributeRule[],
    variants: Array<{ optionValues?: unknown }>,
  ): void {
    const normalized = variants.map(({ optionValues }) =>
      this.normalizeVariantOptions(optionValues as Record<string, unknown> | null | undefined),
    );
    // Variant dimensions are optional per product, but once a product chooses
    // a dimension every active variant must provide it consistently.
    const optionalRules = rules.map((rule) => ({ ...rule, isRequired: false }));
    for (const options of normalized) {
      this.attributesValidator.validate(optionalRules, options, 'opción de variante');
    }
    const signatures = normalized.map((options) =>
      JSON.stringify(Object.keys(options).sort()),
    );
    if (new Set(signatures).size > 1) {
      throw new BadRequestException(
        'Todas las variantes de un producto deben utilizar las mismas dimensiones de opción',
      );
    }
  }

  private prepareVariants(variants: CreateVariantDto[]): CreateVariantDto[] {
    if (!variants.length) {
      throw new BadRequestException('Todo producto debe tener al menos una variante');
    }
    const skus = variants.map(({ sku }) => sku.trim().toLowerCase());
    if (new Set(skus).size !== skus.length) {
      throw new BadRequestException('Las variantes del producto deben tener SKU únicos');
    }
    const normalizedVariants = variants.map((variant) => ({
      ...variant,
      sku: variant.sku.trim(),
      optionValues: this.normalizeVariantOptions(variant.optionValues),
    }));
    const optionSignatures = normalizedVariants.map(({ optionValues }) =>
      this.optionSignature(optionValues ?? {}),
    );
    if (new Set(optionSignatures).size !== optionSignatures.length) {
      throw new BadRequestException('Las combinaciones de opciones de variante deben ser únicas');
    }
    const defaultCount = normalizedVariants.filter(({ isDefault }) => isDefault).length;
    if (defaultCount > 1) {
      throw new BadRequestException('Solo una variante puede ser la predeterminada');
    }
    return normalizedVariants.map((variant, index) => ({
      ...variant,
      isDefault: defaultCount ? Boolean(variant.isDefault) : index === 0,
    }));
  }

  private variantData(variant: CreateVariantDto): Prisma.ProductVariantCreateWithoutProductInput {
    const { optionValues, ...fields } = variant;
    return {
      ...fields,
      optionValues: this.normalizeVariantOptions(optionValues) as Prisma.InputJsonValue,
    };
  }

  private normalizeVariantOptions(
    optionValues: Record<string, unknown> | null | undefined,
  ): Record<string, string | number | boolean> {
    if (optionValues === null) {
      throw new BadRequestException('optionValues debe ser un objeto');
    }
    const normalized: Record<string, string | number | boolean> = {};
    for (const [key, value] of Object.entries(optionValues ?? {})) {
      if (!/^[a-z][a-z0-9_]*$/.test(key)) {
        throw new BadRequestException(`Clave de opción no válida: ${key}`);
      }
      if (
        typeof value === 'string' && value.trim() !== ''
      ) {
        normalized[key] = value.trim();
      } else if (typeof value === 'number' && Number.isFinite(value)) {
        normalized[key] = value;
      } else if (typeof value === 'boolean') {
        normalized[key] = value;
      } else {
        throw new BadRequestException(`Valor no válido para la opción ${key}`);
      }
    }
    return normalized;
  }

  private optionSignature(optionValues: Record<string, unknown>): string {
    return JSON.stringify(
      Object.fromEntries(Object.entries(optionValues).sort(([left], [right]) => left.localeCompare(right))),
    );
  }

  private async assertUniqueVariantOptions(
    productId: string,
    optionValues: Record<string, string | number | boolean>,
    exceptId?: string,
  ): Promise<void> {
    const existing = await this.prisma.productVariant.findMany({
      where: {
        productId,
        deletedAt: null,
        ...(exceptId ? { NOT: { id: exceptId } } : {}),
      },
      select: { optionValues: true },
    });
    const signature = this.optionSignature(optionValues);
    if (
      existing.some(({ optionValues: current }) =>
        this.optionSignature(current as Record<string, unknown>) === signature,
      )
    ) {
      throw new ConflictException('Ya existe una variante con esa combinación de opciones');
    }
  }

  private async assertCategory(id: string): Promise<void> {
    const category = await this.prisma.category.findFirst({
      where: { id, deletedAt: null },
      select: { id: true },
    });
    if (!category) {
      throw new BadRequestException('La categoría no existe o está eliminada');
    }
  }

  private async assertBrand(id: string): Promise<void> {
    const brand = await this.prisma.brand.findFirst({
      where: { id, deletedAt: null },
      select: { id: true },
    });
    if (!brand) {
      throw new BadRequestException('La marca no existe o está eliminada');
    }
  }

  private async assertVariant(productId: string, variantId: string): Promise<void> {
    const variant = await this.prisma.productVariant.findFirst({
      where: { id: variantId, productId, deletedAt: null },
      select: { id: true },
    });
    if (!variant) {
      throw new NotFoundException('Variante no encontrada');
    }
  }

  private async uniqueSlug(value: string, exceptId?: string): Promise<string> {
    const slug = slugify(value);
    if (!slug) {
      throw new BadRequestException('No se pudo generar un slug válido');
    }
    const existing = await this.prisma.product.findFirst({
      where: { slug, ...(exceptId ? { NOT: { id: exceptId } } : {}) },
      select: { id: true },
    });
    if (existing) {
      throw new ConflictException('Ya existe un producto con ese slug');
    }
    return slug;
  }
}