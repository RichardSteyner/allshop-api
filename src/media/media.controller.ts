import {
  Body,
  Controller,
  Delete,
  ParseUUIDPipe,
  Patch,
  Post,
  UploadedFiles,
  UseGuards,
  UseInterceptors,
  Param,
} from '@nestjs/common';
import { FilesInterceptor } from '@nestjs/platform-express';
import {
  ApiBearerAuth,
  ApiBody,
  ApiConsumes,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { memoryStorage } from 'multer';
import { BadRequestException } from '@nestjs/common';
import { AdminGuard } from '../auth/admin.guard.js';
import { JwtAuthGuard } from '../auth/jwt-auth.guard.js';
import {
  AssociateImagesDto,
  ReorderImagesDto,
  UpdateImageDto,
} from './dto/associate-images.dto.js';
import { MediaService } from './media.service.js';

const acceptedMimeTypes = new Set(['image/jpeg', 'image/png', 'image/webp']);

@ApiTags('admin-media')
@ApiBearerAuth()
@Controller('admin/media')
@UseGuards(JwtAuthGuard, AdminGuard)
export class MediaController {
  constructor(private readonly media: MediaService) {}

  @Post()
  @ApiOperation({
    summary: 'Sube y procesa imágenes del producto',
    description:
      'Envía productId y files como multipart/form-data. Acepta hasta 10 JPG/PNG/WebP de 5 MB cada uno; devuelve storageKey de 800 px y las URLs WebP de 400/800/hasta 1600 px. La carga no crea la asociación product_images; usa después POST /admin/products/{id}/images.',
  })
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['productId', 'files'],
      properties: {
        productId: { type: 'string', format: 'uuid' },
        files: {
          type: 'array',
          items: { type: 'string', format: 'binary' },
        },
      },
    },
  })
  @UseInterceptors(
    FilesInterceptor('files', 10, {
      storage: memoryStorage(),
      limits: { fileSize: 5 * 1024 * 1024, files: 10 },
      fileFilter: (_request, file, callback) => {
        if (!acceptedMimeTypes.has(file.mimetype)) {
          callback(new BadRequestException('Solo se aceptan imágenes JPG, PNG o WebP'), false);
          return;
        }
        callback(null, true);
      },
    }),
  )
  upload(
    @Body('productId', ParseUUIDPipe) productId: string,
    @UploadedFiles() files: Express.Multer.File[],
  ) {
    return this.media.upload(productId, files ?? []);
  }
}

@ApiTags('admin-product-images')
@ApiBearerAuth()
@Controller('admin/products/:id/images')
@UseGuards(JwtAuthGuard, AdminGuard)
export class ProductImagesController {
  constructor(private readonly media: MediaService) {}

  @Post()
  @ApiOperation({
    summary: 'Asocia imágenes ya cargadas al producto',
    description:
      'Envía las storageKey devueltas por POST /admin/media. Omite variantIds o envía [] para una imagen general; envía varias IDs para compartirla entre variantes. primaryForVariantIds permite marcarla como principal para algunas de ellas. No vuelve a subir el archivo.',
  })
  associate(
    @Param('id', ParseUUIDPipe) productId: string,
    @Body() dto: AssociateImagesDto,
  ) {
    return this.media.associate(productId, dto);
  }

  @Patch('reorder')
  @ApiOperation({
    summary: 'Reordena las imágenes del producto',
    description: 'imageIds debe incluir exactamente las imágenes asociadas, en el orden deseado.',
  })
  reorder(
    @Param('id', ParseUUIDPipe) productId: string,
    @Body() dto: ReorderImagesDto,
  ) {
    return this.media.reorder(productId, dto);
  }

  @Patch(':imageId')
  @ApiOperation({
    summary: 'Actualiza la asociación de una imagen',
    description: 'Permite cambiar altText, el conjunto de variantIds, primaryForVariantIds, orden, dimensiones o la imagen principal general. No vuelve a subir el archivo.',
  })
  update(
    @Param('id', ParseUUIDPipe) productId: string,
    @Param('imageId', ParseUUIDPipe) imageId: string,
    @Body() dto: UpdateImageDto,
  ) {
    return this.media.updateImage(productId, imageId, dto);
  }

  @Delete(':imageId')
  @ApiOperation({ summary: 'Elimina una asociación de imagen', description: 'Si ningún otro producto referencia su storageKey, también elimina las tres variantes físicas WebP.' })
  remove(
    @Param('id', ParseUUIDPipe) productId: string,
    @Param('imageId', ParseUUIDPipe) imageId: string,
  ) {
    return this.media.remove(productId, imageId);
  }
}