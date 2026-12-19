import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { AdminGuard } from '../auth/admin.guard.js';
import { JwtAuthGuard } from '../auth/jwt-auth.guard.js';
import { AdminProductsQueryDto } from './dto/admin-products-query.dto.js';
import { CreateProductDto } from './dto/create-product.dto.js';
import { CreateVariantDto } from './dto/create-variant.dto.js';
import { ReorderVariantsDto } from './dto/reorder-variants.dto.js';
import { UpdateProductDto } from './dto/update-product.dto.js';
import { UpdateVariantDto } from './dto/update-variant.dto.js';
import { ProductsService } from './products.service.js';

@ApiTags('admin-products')
@ApiBearerAuth()
@Controller('admin/products')
@UseGuards(JwtAuthGuard, AdminGuard)
export class AdminProductsController {
  constructor(private readonly products: ProductsService) {}

  @Get()
  @ApiOperation({ summary: 'Lista productos para administración', description: 'Permite filtrar por texto, estado, categoría y marca; pagina con page/pageSize (máximo 50).' })
  list(@Query() query: AdminProductsQueryDto) {
    return this.products.listAdmin(query);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Obtiene un producto por ID', description: 'Incluye variantes activas e imágenes asociadas.' })
  findOne(@Param('id', ParseUUIDPipe) id: string) {
    return this.products.findAdmin(id);
  }

  @Post()
  @ApiOperation({ summary: 'Crea producto con variantes', description: 'Exige al menos una variante; valida attributes contra las definiciones PRODUCT y optionValues contra las definiciones VARIANT efectivas de la categoría.' })
  create(@Body() dto: CreateProductDto) {
    return this.products.create(dto);
  }

  @Post(':id/duplicate')
  @ApiOperation({ summary: 'Duplica un producto como borrador', description: 'Copia sus variantes e imágenes, asigna nuevos SKU/slug y no conserva el estado destacado.' })
  duplicate(@Param('id', ParseUUIDPipe) id: string) {
    return this.products.duplicate(id);
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Actualiza parcialmente un producto', description: 'Valida los atributos con el schema de la categoría resultante.' })
  update(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateProductDto) {
    return this.products.update(id, dto);
  }

  @Delete(':id')
  @ApiOperation({ summary: 'Elimina lógicamente un producto', description: 'Archiva el producto y marca sus variantes como eliminadas, conservando el historial.' })
  remove(@Param('id', ParseUUIDPipe) id: string) {
    return this.products.remove(id);
  }

  @Post(':id/variants')
  @ApiOperation({ summary: 'Agrega una variante', description: 'El SKU y la combinación optionValues deben ser únicos dentro del producto. Si isDefault=true, reemplaza la variante predeterminada.' })
  addVariant(@Param('id', ParseUUIDPipe) id: string, @Body() dto: CreateVariantDto) {
    return this.products.addVariant(id, dto);
  }

  @Patch(':id/variants/reorder')
  @ApiOperation({
    summary: 'Reordena variantes',
    description: 'variantIds debe contener exactamente todas las variantes activas del producto, en el orden deseado.',
  })
  reorderVariants(@Param('id', ParseUUIDPipe) id: string, @Body() dto: ReorderVariantsDto) {
    return this.products.reorderVariants(id, dto);
  }

  @Patch(':id/variants/:variantId')
  @ApiOperation({ summary: 'Actualiza una variante', description: 'Permite cambiar SKU, nombre, precio, disponibilidad y optionValues; las dimensiones deben seguir siendo coherentes con las demás variantes.' })
  updateVariant(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('variantId', ParseUUIDPipe) variantId: string,
    @Body() dto: UpdateVariantDto,
  ) {
    return this.products.updateVariant(id, variantId, dto);
  }

  @Delete(':id/variants/:variantId')
  @ApiOperation({ summary: 'Elimina lógicamente una variante', description: 'Un producto debe conservar al menos una variante; si elimina la predeterminada, elige otra.' })
  removeVariant(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('variantId', ParseUUIDPipe) variantId: string,
  ) {
    return this.products.removeVariant(id, variantId);
  }

}