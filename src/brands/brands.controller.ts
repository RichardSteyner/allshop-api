import { Body, Controller, Delete, Get, Param, Patch, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { AdminGuard } from '../auth/admin.guard.js';
import { JwtAuthGuard } from '../auth/jwt-auth.guard.js';
import { BrandsService } from './brands.service.js';
import { CreateBrandDto } from './dto/create-brand.dto.js';
import { UpdateBrandDto } from './dto/update-brand.dto.js';

@ApiTags('admin-brands')
@ApiBearerAuth()
@Controller('admin/brands')
@UseGuards(JwtAuthGuard, AdminGuard)
export class AdminBrandsController {
  constructor(private readonly brands: BrandsService) {}

  @Get()
  @ApiOperation({ summary: 'Lista marcas para administración', description: 'Incluye el estado de actividad y borrado lógico.' })
  list() {
    return this.brands.listAdmin();
  }

  @Get(':id')
  @ApiOperation({
    summary: 'Obtiene una marca por ID',
    description: 'Devuelve los datos de administración, incluido el estado de actividad y borrado lógico.',
  })
  findOne(@Param('id') id: string) {
    return this.brands.findOne(id);
  }

  @Post()
  @ApiOperation({ summary: 'Crea una marca', description: 'Genera un slug desde el nombre si no se proporciona.' })
  create(@Body() dto: CreateBrandDto) {
    return this.brands.create(dto);
  }

  @Patch(':id')
  @ApiOperation({
    summary: 'Actualiza parcialmente una marca',
    description: 'Acepta los campos que se desean cambiar; un slug repetido produce conflicto.',
  })
  update(@Param('id') id: string, @Body() dto: UpdateBrandDto) {
    return this.brands.update(id, dto);
  }

  @Delete(':id')
  @ApiOperation({ summary: 'Elimina lógicamente una marca', description: 'Se rechaza si tiene productos activos asociados.' })
  remove(@Param('id') id: string) {
    return this.brands.remove(id);
  }
}

@ApiTags('brands')
@Controller('brands')
export class PublicBrandsController {
  constructor(private readonly brands: BrandsService) {}

  @Get()
  @ApiOperation({
    summary: 'Lista las marcas públicas activas',
    description: 'Excluye marcas inactivas o eliminadas y devuelve solo los campos públicos.',
  })
  list() {
    return this.brands.listPublic();
  }
}