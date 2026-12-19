import { Controller, Get, Param, Query } from '@nestjs/common';
import { ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { CatalogService } from './catalog.service.js';

@ApiTags('products')
@Controller('products')
export class CatalogController {
  constructor(private readonly catalog: CatalogService) {}

  @Get()
  @ApiOperation({
    summary: 'Lista productos activos con filtros y paginación',
    description:
      'Filtra con q, category (slug e incluye descendientes), brand (slug), precios en céntimos, availability, featured, attr[clave] para definiciones PRODUCT y variant[clave] para definiciones VARIANT. Las condiciones de variante coinciden en una misma variante; la lista devuelve solo las variantes coincidentes. pageSize máximo 50.',
  })
  @ApiQuery({ name: 'q', required: false, type: String })
  @ApiQuery({ name: 'category', required: false, type: String, description: 'Slug de categoría' })
  @ApiQuery({ name: 'brand', required: false, type: String, description: 'Slug de marca' })
  @ApiQuery({ name: 'minPrice', required: false, type: Number, description: 'Precio mínimo en céntimos' })
  @ApiQuery({ name: 'maxPrice', required: false, type: Number, description: 'Precio máximo en céntimos' })
  @ApiQuery({ name: 'availability', required: false, enum: ['IN_STOCK', 'OUT_OF_STOCK', 'ON_REQUEST'] })
  @ApiQuery({ name: 'featured', required: false, type: Boolean })
  @ApiQuery({ name: 'sort', required: false, enum: ['relevance', 'price_asc', 'price_desc', 'newest', 'name'] })
  @ApiQuery({ name: 'page', required: false, type: Number, example: 1 })
  @ApiQuery({ name: 'pageSize', required: false, type: Number, example: 20, maximum: 50 })
  @ApiQuery({
    name: 'variant',
    required: false,
    style: 'deepObject',
    explode: true,
    schema: { type: 'object', additionalProperties: { type: 'string' } },
    description:
      'Filtros dinámicos por opciones VARIANT. Usa la key definida en el esquema de la categoría; por ejemplo variant[color]=Negro, variant[talla]=M o variant[peso_neto]=0.5. Los valores se convierten según el tipo de atributo.',
  })
  list(@Query() query: Record<string, unknown>) {
    return this.catalog.list(query);
  }

  @Get('filters')
  @ApiOperation({
    summary: 'Devuelve facetas del catálogo',
    description:
      'Devuelve marcas, rango de precio, productAttributes y variantOptions con etiquetas, tipos, unidades, opciones y conteos, según las definiciones filtrables de cada scope.',
  })
  @ApiQuery({ name: 'category', required: false, type: String, description: 'Slug de categoría; incluye descendientes.' })
  filters(@Query() query: Record<string, unknown>) {
    return this.catalog.filters(query);
  }

  @Get(':slug')
  @ApiOperation({
    summary: 'Devuelve el detalle público de un producto activo',
    description:
      'Incluye variantes, optionValues, URLs de imágenes, atributos PRODUCT con etiquetas, variantOptionDefinitions de la categoría y hasta cuatro productos relacionados.',
  })
  findOne(@Param('slug') slug: string) {
    return this.catalog.findBySlug(slug);
  }
}