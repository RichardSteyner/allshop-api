import { Module } from '@nestjs/common';
import { AdminBrandsController, PublicBrandsController } from './brands.controller.js';
import { BrandsService } from './brands.service.js';

@Module({
  controllers: [AdminBrandsController, PublicBrandsController],
  providers: [BrandsService],
})
export class BrandsModule {}