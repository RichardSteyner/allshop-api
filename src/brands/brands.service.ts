import { ConflictException, Injectable, NotFoundException, BadRequestException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import { slugify } from '../common/slug.js';
import { CreateBrandDto } from './dto/create-brand.dto.js';
import { UpdateBrandDto } from './dto/update-brand.dto.js';

const brandSelect = {
  id: true,
  name: true,
  slug: true,
  logoUrl: true,
  isActive: true,
  deletedAt: true,
  createdAt: true,
  updatedAt: true,
} as const;

@Injectable()
export class BrandsService {
  constructor(private readonly prisma: PrismaService) {}

  listAdmin() {
    return this.prisma.brand.findMany({
      select: brandSelect,
      orderBy: { name: 'asc' },
    });
  }

  listPublic() {
    return this.prisma.brand.findMany({
      where: { isActive: true, deletedAt: null },
      select: { id: true, name: true, slug: true, logoUrl: true },
      orderBy: { name: 'asc' },
    });
  }

  async findOne(id: string) {
    const brand = await this.prisma.brand.findUnique({ where: { id }, select: brandSelect });
    if (!brand) {
      throw new NotFoundException('Marca no encontrada');
    }
    return brand;
  }

  async create(dto: CreateBrandDto) {
    const slug = slugify(dto.slug ?? dto.name);
    if (!slug) {
      throw new BadRequestException('No se pudo generar un slug válido');
    }
    if (await this.prisma.brand.findUnique({ where: { slug } })) {
      throw new ConflictException('Ya existe una marca con ese slug');
    }
    return this.prisma.brand.create({ data: { ...dto, slug }, select: brandSelect });
  }

  async update(id: string, dto: UpdateBrandDto) {
    await this.findOne(id);
    const slug = dto.slug !== undefined ? slugify(dto.slug) : dto.name ? slugify(dto.name) : undefined;
    if (slug && (await this.prisma.brand.findFirst({ where: { slug, NOT: { id } } }))) {
      throw new ConflictException('Ya existe una marca con ese slug');
    }
    if (slug === '') {
      throw new BadRequestException('No se pudo generar un slug válido');
    }
    return this.prisma.brand.update({
      where: { id },
      data: { ...dto, ...(slug ? { slug } : {}) },
      select: brandSelect,
    });
  }

  async remove(id: string) {
    await this.findOne(id);
    const activeProducts = await this.prisma.product.count({
      where: { brandId: id, status: 'ACTIVE', deletedAt: null },
    });
    if (activeProducts) {
      throw new ConflictException('No se puede eliminar una marca con productos activos');
    }
    await this.prisma.brand.update({
      where: { id },
      data: { isActive: false, deletedAt: new Date() },
    });
    return { success: true };
  }
}