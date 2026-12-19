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
      if (image.variantId) {
        const variant = await this.prisma.productVariant.findFirst({
          where: { id: image.variantId, productId, deletedAt: null },
          select: { id: true },
        });
        if (!variant) {
          throw new BadRequestException('La variante indicada no pertenece al producto');
        }
      }
    }

    return this.prisma.$transaction(async (transaction) => {
      const result = [];
      for (const image of dto.images) {
        if (image.isPrimary) {
          await transaction.productImage.updateMany({
            where: { productId },
            data: { isPrimary: false },
          });
        }
        result.push(
          await transaction.productImage.create({
            data: this.imageData(productId, image),
            select: this.imageSelect,
          }),
        );
      }
      if (!(await transaction.productImage.count({ where: { productId, isPrimary: true } }))) {
        await transaction.productImage.update({
          where: { id: result[0].id },
          data: { isPrimary: true },
        });
        result[0].isPrimary = true;
      }
      return result;
    });
  }

  async updateImage(productId: string, imageId: string, dto: Partial<AssociateImageDto>) {
    await this.findImage(productId, imageId);
    if (dto.variantId) {
      const variant = await this.prisma.productVariant.findFirst({
        where: { id: dto.variantId, productId, deletedAt: null },
        select: { id: true },
      });
      if (!variant) {
        throw new BadRequestException('La variante indicada no pertenece al producto');
      }
    }
    return this.prisma.$transaction(async (transaction) => {
      if (dto.isPrimary) {
        await transaction.productImage.updateMany({ where: { productId }, data: { isPrimary: false } });
      }
      return transaction.productImage.update({
        where: { id: imageId },
        data: {
          ...(dto.variantId !== undefined ? { variantId: dto.variantId } : {}),
          ...(dto.altText !== undefined ? { altText: dto.altText } : {}),
          ...(dto.sortOrder !== undefined ? { sortOrder: dto.sortOrder } : {}),
          ...(dto.isPrimary !== undefined ? { isPrimary: dto.isPrimary } : {}),
          ...(dto.width !== undefined ? { width: dto.width } : {}),
          ...(dto.height !== undefined ? { height: dto.height } : {}),
        },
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
    variantId: true,
    storageKey: true,
    altText: true,
    sortOrder: true,
    isPrimary: true,
    width: true,
    height: true,
  } as const;

  private imageData(productId: string, image: AssociateImageDto) {
    return {
      productId,
      variantId: image.variantId,
      storageKey: image.storageKey,
      altText: image.altText,
      sortOrder: image.sortOrder ?? 0,
      isPrimary: image.isPrimary ?? false,
      width: image.width,
      height: image.height,
    };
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