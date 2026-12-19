import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Put,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { AdminGuard } from '../auth/admin.guard.js';
import { JwtAuthGuard } from '../auth/jwt-auth.guard.js';
import { CategoriesService } from './categories.service.js';
import { CreateCategoryDto } from './dto/create-category.dto.js';
import { SetCategoryAttributesDto } from './dto/set-category-attributes.dto.js';
import { UpdateCategoryDto } from './dto/update-category.dto.js';

@ApiTags('admin-categories')
@ApiBearerAuth()
@Controller('admin/categories')
@UseGuards(JwtAuthGuard, AdminGuard)
export class AdminCategoriesController {
  constructor(private readonly categories: CategoriesService) {}

  @Get()
  @ApiOperation({ summary: 'Lista categorías para administración', description: 'Incluye categorías activas, inactivas y con borrado lógico.' })
  list() {
    return this.categories.listAdmin();
  }

  @Get(':id/attribute-schema')
  @ApiOperation({ summary: 'Obtiene el schema de atributos de una categoría', description: 'Incluye las definiciones asignadas a la categoría y a sus ancestros activos.' })
  schema(@Param('id') id: string) {
    return this.categories.getAttributeSchema(id);
  }

  @Get(':id')
  @ApiOperation({
    summary: 'Obtiene una categoría por ID',
    description: 'Devuelve los datos de administración, incluido el estado de actividad y borrado lógico.',
  })
  findOne(@Param('id') id: string) {
    return this.categories.findOne(id);
  }

  @Post()
  @ApiOperation({ summary: 'Crea una categoría', description: 'Genera el slug desde el nombre si no se proporciona. La categoría padre es opcional.' })
  create(@Body() dto: CreateCategoryDto) {
    return this.categories.create(dto);
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Actualiza parcialmente una categoría', description: 'Impide ciclos al mover una categoría dentro del árbol.' })
  update(@Param('id') id: string, @Body() dto: UpdateCategoryDto) {
    return this.categories.update(id, dto);
  }

  @Put(':id/attribute-definitions')
  @ApiOperation({ summary: 'Reemplaza los atributos asignados a una categoría', description: 'Envía attributes con attributeDefinitionId y scope (PRODUCT o VARIANT); la asignación se actualiza en una transacción.' })
  setAttributes(@Param('id') id: string, @Body() dto: SetCategoryAttributesDto) {
    return this.categories.setAttributes(id, dto.attributes);
  }

  @Delete(':id')
  @ApiOperation({ summary: 'Elimina lógicamente una categoría', description: 'También desactiva descendientes. Se rechaza si la categoría o sus descendientes contienen productos activos.' })
  remove(@Param('id') id: string) {
    return this.categories.remove(id);
  }
}

@ApiTags('categories')
@Controller('categories')
export class PublicCategoriesController {
  constructor(private readonly categories: CategoriesService) {}

  @Get()
  @ApiOperation({
    summary: 'Lista el árbol público de categorías',
    description: 'Devuelve solo categorías activas y no eliminadas, ordenadas por sortOrder y nombre.',
  })
  list() {
    return this.categories.listPublic();
  }
}