import { Module } from '@nestjs/common';
import { MediaController, ProductImagesController } from './media.controller.js';
import { LocalStorageDriver } from './local-storage.driver.js';
import { MediaService } from './media.service.js';
import { StorageService } from './storage.service.js';

@Module({
  controllers: [MediaController, ProductImagesController],
  providers: [LocalStorageDriver, StorageService, MediaService],
  exports: [StorageService],
})
export class MediaModule {}