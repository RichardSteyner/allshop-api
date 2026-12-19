import { Body, Controller, Delete, Get, Param, Patch, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { AdminGuard } from '../auth/admin.guard.js';
import { JwtAuthGuard } from '../auth/jwt-auth.guard.js';
import { AttributesService } from './attributes.service.js';
import { CreateAttributeDefinitionDto } from './dto/create-attribute-definition.dto.js';
import { UpdateAttributeDefinitionDto } from './dto/update-attribute-definition.dto.js';

@ApiTags('admin-attribute-definitions')
@ApiBearerAuth()
@Controller('admin/attribute-definitions')
@UseGuards(JwtAuthGuard, AdminGuard)
export class AttributesController {
  constructor(private readonly attributes: AttributesService) {}

  @Get()
  @ApiOperation({
    summary: 'Lista las definiciones de atributos',
    description: 'Devuelve las definiciones ordenadas por sortOrder y etiqueta para administración.',
  })
  list() {
    return this.attributes.list();
  }

  @Get(':id')
  @ApiOperation({
    summary: 'Obtiene una definición de atributo por ID',
    description: 'Incluye tipo, opciones, unidad y reglas de obligatoriedad y filtrado.',
  })
  findOne(@Param('id') id: string) {
    return this.attributes.findOne(id);
  }

  @Post()
  @ApiOperation({ summary: 'Crea una definición de atributo', description: 'SELECT y MULTISELECT requieren opciones; las claves son únicas globalmente.' })
  create(@Body() dto: CreateAttributeDefinitionDto) {
    return this.attributes.create(dto);
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Actualiza una definición de atributo', description: 'No permite cambiar la clave si ya la usan productos.' })
  update(@Param('id') id: string, @Body() dto: UpdateAttributeDefinitionDto) {
    return this.attributes.update(id, dto);
  }

  @Delete(':id')
  @ApiOperation({ summary: 'Elimina una definición de atributo', description: 'Se rechaza si continúa asignada a categorías o presente en atributos de productos.' })
  remove(@Param('id') id: string) {
    return this.attributes.remove(id);
  }
}