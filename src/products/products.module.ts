import { Module } from '@nestjs/common';
import { CategoriesModule } from '../categories/categories.module.js';
import { CatalogController } from './catalog.controller.js';
import { CatalogService } from './catalog.service.js';
import { AdminProductsController } from './products.controller.js';
import { ProductAttributesValidator } from './product-attributes.validator.js';
import { ProductsService } from './products.service.js';

@Module({
  imports: [CategoriesModule],
  controllers: [AdminProductsController, CatalogController],
  providers: [ProductsService, ProductAttributesValidator, CatalogService],
  exports: [ProductsService, ProductAttributesValidator],
})
export class ProductsModule {}