import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import sharp from 'sharp';
import { randomUUID } from 'node:crypto';
import { PrismaService } from '../prisma/prisma.service.js';
import { StorageService } from './storage.service.js';
import { AssociateImageDto, AssociateImagesDto, ReorderImagesDto } from './dto/associate-images.dto.js';

const imageWidths = [400, 800, 1600] as const;
const allowedFormats = new Set(['jpeg', 'png', 'webp']);

@Injectable()
export class MediaService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
  ) {}

  async upload(productId: string, files: Express.Multer.File[]) {
    const product = await this.prisma.product.findFirst({
      where: { id: productId, deletedAt: null },
      select: { id: true },
    });
    if (!product) {
      throw new NotFoundException('Producto no encontrado');
    }
    if (!files.length) {
      throw new BadRequestException('Selecciona al menos una imagen');
    }

    const createdKeys: string[] = [];
    try {
      const uploaded = [];
      for (const file of files) {
        const metadata = await sharp(file.buffer, { limitInputPixels: 40_000_000 }).metadata();
        if (!metadata.format || !allowedFormats.has(metadata.format)) {
          throw new BadRequestException('Solo se aceptan imágenes JPG, PNG o WebP');
        }
        const imageId = randomUUID();
        const variants = [];
        for (const width of imageWidths) {
          const output = await sharp(file.buffer, { limitInputPixels: 40_000_000 })
            .rotate()
            .resize({ width, withoutEnlargement: true })
            .webp({ quality: 82 })
            .toBuffer({ resolveWithObject: true });
          const key = `products/${productId}/${imageId}/${width}.webp`;
          await this.storage.put(key, output.data, 'image/webp');
          createdKeys.push(key);
          variants.push({
            width: output.info.width,
            height: output.info.height,
            storageKey: key,
            url: this.storage.url(key),
          });
        }
        const medium = variants[1];
        uploaded.push({
          imageId,
          storageKey: medium.storageKey,
          width: medium.width,
          height: medium.height,
          variants,
        });
      }
      return uploaded;
    } catch (error) {
      await Promise.all(createdKeys.map((key) => this.storage.delete(key)));
      throw error;
    }
  }

  async associate(productId: string, dto: AssociateImagesDto) {
    await this.assertProduct(productId);
    for (const image of dto.images) {
      this.assertProductStorageKey(productId, image.storageKey);
      const variantIds = image.variantIds ?? [];
      const primaryIds = image.primaryForVariantIds ?? [];
      await this.assertProductVariants(productId, variantIds);
      if (primaryIds.some((id) => !variantIds.includes(id))) {
        throw new BadRequestException('primaryForVariantIds debe ser un subconjunto de variantIds');
      }
      if (image.isPrimary && variantIds.length) {
        throw new BadRequestException('isPrimary solo aplica a imágenes generales del producto');
      }
    }

    return this.prisma.$transaction(async (transaction) => {
      const result = [];
      for (const image of dto.images) {
        const variantIds = image.variantIds ?? [];
        const primaryIds = image.primaryForVariantIds ?? [];
        if (image.isPrimary) {
          await transaction.productImage.updateMany({
            where: { productId, isPrimary: true },
            data: { isPrimary: false },
          });
        }
        if (primaryIds.length) {
          await transaction.productImageVariant.updateMany({
            where: { productId, variantId: { in: primaryIds }, isPrimary: true },
            data: { isPrimary: false },
          });
        }
        const { variantIds: _variantIds, primaryForVariantIds: _primaryIds, ...imageFields } = image;
        const created = await transaction.productImage.create({
          data: this.imageData(productId, imageFields),
          select: { id: true },
        });
        if (variantIds.length) {
          await transaction.productImageVariant.createMany({
            data: variantIds.map((variantId) => ({
              imageId: created.id,
              productId,
              variantId,
              isPrimary: primaryIds.includes(variantId),
            })),
          });
        }
        result.push(
          await transaction.productImage.findUniqueOrThrow({
            where: { id: created.id },
            select: this.imageSelect,
          }),
        );
      }

      // Keep one general primary image when the product has general images.
      const generalPrimary = await transaction.productImage.findFirst({
        where: { productId, isPrimary: true, imageLinks: { none: {} } },
        select: { id: true },
      });
      if (!generalPrimary) {
        const firstGeneral = await transaction.productImage.findFirst({
          where: { productId, imageLinks: { none: {} } },
          orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
          select: { id: true },
        });
        if (firstGeneral) {
          await transaction.productImage.update({
            where: { id: firstGeneral.id },
            data: { isPrimary: true },
          });
        }
      }

      // If a variant has no explicit primary image yet, use the first linked image.
      const affectedVariantIds = [...new Set(dto.images.flatMap((image) => image.variantIds ?? []))];
      for (const variantId of affectedVariantIds) {
        const currentPrimary = await transaction.productImageVariant.findFirst({
          where: { productId, variantId, isPrimary: true },
          select: { imageId: true },
        });
        if (!currentPrimary) {
          const firstLink = await transaction.productImageVariant.findFirst({
            where: { productId, variantId },
            orderBy: [{ image: { sortOrder: 'asc' } }, { createdAt: 'asc' }],
            select: { imageId: true },
          });
          if (firstLink) {
            await transaction.productImageVariant.update({
              where: { imageId_variantId: { imageId: firstLink.imageId, variantId } },
              data: { isPrimary: true },
            });
          }
        }
      }

      const persistedImages = await transaction.productImage.findMany({
        where: { id: { in: result.map((image) => image.id) } },
        select: this.imageSelect,
      });
      const byId = new Map(persistedImages.map((image) => [image.id, image]));
      return result.map((image) => byId.get(image.id)!);
    });
  }

  async updateImage(productId: string, imageId: string, dto: Partial<AssociateImageDto>) {
    const current = await this.findImage(productId, imageId);
    const variantIds = dto.variantIds ?? current.imageLinks.map(({ variantId }) => variantId);
    const primaryIds =
      dto.primaryForVariantIds ??
      current.imageLinks
        .filter(({ isPrimary, variantId }) => isPrimary && variantIds.includes(variantId))
        .map(({ variantId }) => variantId);
    await this.assertProductVariants(productId, variantIds);
    if (primaryIds.some((id) => !variantIds.includes(id))) {
      throw new BadRequestException('primaryForVariantIds debe ser un subconjunto de variantIds');
    }
    if (dto.isPrimary && variantIds.length) {
      throw new BadRequestException('isPrimary solo aplica a imágenes generales del producto');
    }

    const { variantIds: _variantIds, primaryForVariantIds: _primaryIds, ...fields } = dto;
    return this.prisma.$transaction(async (transaction) => {
      if (dto.isPrimary) {
        await transaction.productImage.updateMany({
          where: { productId, isPrimary: true },
          data: { isPrimary: false },
        });
      }
      await transaction.productImage.update({
        where: { id: imageId },
        data: {
          ...(fields.altText !== undefined ? { altText: fields.altText } : {}),
          ...(fields.sortOrder !== undefined ? { sortOrder: fields.sortOrder } : {}),
          ...(variantIds.length ? { isPrimary: false } : {}),
          ...(fields.isPrimary !== undefined ? { isPrimary: fields.isPrimary } : {}),
          ...(fields.width !== undefined ? { width: fields.width } : {}),
          ...(fields.height !== undefined ? { height: fields.height } : {}),
        },
      });

      if (dto.variantIds !== undefined || dto.primaryForVariantIds !== undefined) {
        await transaction.productImageVariant.deleteMany({ where: { imageId, productId } });
        if (primaryIds.length) {
          await transaction.productImageVariant.updateMany({
            where: { productId, variantId: { in: primaryIds }, isPrimary: true },
            data: { isPrimary: false },
          });
        }
        if (variantIds.length) {
          await transaction.productImageVariant.createMany({
            data: variantIds.map((variantId) => ({
              imageId,
              productId,
              variantId,
              isPrimary: primaryIds.includes(variantId),
            })),
          });
        }
        const affectedVariantIds = [...new Set([
          ...current.imageLinks.map(({ variantId }) => variantId),
          ...variantIds,
        ])];
        for (const variantId of affectedVariantIds) {
          const primary = await transaction.productImageVariant.findFirst({
            where: { productId, variantId, isPrimary: true },
            select: { imageId: true },
          });
          if (!primary) {
            const first = await transaction.productImageVariant.findFirst({
              where: { productId, variantId },
              orderBy: [{ image: { sortOrder: 'asc' } }, { createdAt: 'asc' }],
              select: { imageId: true },
            });
            if (first) {
              await transaction.productImageVariant.update({
                where: { imageId_variantId: { imageId: first.imageId, variantId } },
                data: { isPrimary: true },
              });
            }
          }
        }
      }

      if (!variantIds.length && dto.isPrimary !== true) {
        const currentPrimary = await transaction.productImage.findFirst({
          where: { productId, isPrimary: true, imageLinks: { none: {} } },
          select: { id: true },
        });
        if (!currentPrimary) {
          await transaction.productImage.update({
            where: { id: imageId },
            data: { isPrimary: true },
          });
        }
      }

      return transaction.productImage.findUniqueOrThrow({
        where: { id: imageId },
        select: this.imageSelect,
      });
    });
  }

  async reorder(productId: string, dto: ReorderImagesDto) {
    const images = await this.prisma.productImage.findMany({
      where: { productId },
      select: { id: true },
    });
    if (
      images.length !== dto.imageIds.length ||
      images.some(({ id }) => !dto.imageIds.includes(id))
    ) {
      throw new BadRequestException('Debe enviar exactamente las imágenes del producto');
    }
    await this.prisma.$transaction(
      dto.imageIds.map((id, sortOrder) =>
        this.prisma.productImage.update({ where: { id }, data: { sortOrder } }),
      ),
    );
    return this.prisma.productImage.findMany({
      where: { productId },
      select: this.imageSelect,
      orderBy: { sortOrder: 'asc' },
    });
  }

  async remove(productId: string, imageId: string) {
    const image = await this.findImage(productId, imageId);
    await this.prisma.productImage.delete({ where: { id: imageId } });
    const remaining = await this.prisma.productImage.count({
      where: { storageKey: image.storageKey },
    });
    if (!remaining) {
      const base = image.storageKey.replace(/\/(400|800|1600)\.webp$/, '');
      await Promise.all(imageWidths.map((width) => this.storage.delete(`${base}/${width}.webp`)));
    }
    return { success: true };
  }

  private readonly imageSelect = {
    id: true,
    productId: true,
    storageKey: true,
    altText: true,
    sortOrder: true,
    isPrimary: true,
    width: true,
    height: true,
    imageLinks: { select: { variantId: true, isPrimary: true } },
  } as const;

  private imageData(
    productId: string,
    image: Omit<AssociateImageDto, 'variantIds' | 'primaryForVariantIds'>,
  ) {
    return {
      productId,
      storageKey: image.storageKey,
      altText: image.altText,
      sortOrder: image.sortOrder ?? 0,
      isPrimary: image.isPrimary ?? false,
      width: image.width,
      height: image.height,
    };
  }

  private async assertProductVariants(productId: string, variantIds: string[]): Promise<void> {
    if (!variantIds.length) {
      return;
    }
    const variants = await this.prisma.productVariant.findMany({
      where: { id: { in: variantIds }, productId, deletedAt: null },
      select: { id: true },
    });
    if (variants.length !== variantIds.length) {
      throw new BadRequestException('Una o más variantes no pertenecen al producto o están inactivas');
    }
  }

  private async findImage(productId: string, imageId: string) {
    const image = await this.prisma.productImage.findFirst({
      where: { id: imageId, productId },
      select: this.imageSelect,
    });
    if (!image) {
      throw new NotFoundException('Imagen no encontrada');
    }
    return image;
  }

  private async assertProduct(productId: string): Promise<void> {
    const product = await this.prisma.product.findFirst({
      where: { id: productId, deletedAt: null },
      select: { id: true },
    });
    if (!product) {
      throw new NotFoundException('Producto no encontrado');
    }
  }

  private assertProductStorageKey(productId: string, key: string): void {
    if (!key.startsWith(`products/${productId}/`) || key.includes('..') || key.includes('\\')) {
      throw new BadRequestException('La storage key no pertenece al producto');
    }
  }
}