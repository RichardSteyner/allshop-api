import { Injectable, NotImplementedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { LocalStorageDriver } from './local-storage.driver.js';
import { StorageDriver } from './storage-driver.interface.js';

@Injectable()
export class StorageService implements StorageDriver {
  constructor(localDriver: LocalStorageDriver, config: ConfigService) {
    if (config.get<string>('STORAGE_DRIVER', 'local') !== 'local') {
      throw new NotImplementedException('El driver S3/R2 está previsto, pero aún no implementado');
    }
    this.localDriver = localDriver;
  }

  private readonly localDriver: LocalStorageDriver;

  put(key: string, buffer: Buffer, contentType: string): Promise<void> {
    return this.localDriver.put(key, buffer, contentType);
  }

  delete(key: string): Promise<void> {
    return this.localDriver.delete(key);
  }

  url(key: string): string {
    return this.localDriver.url(key);
  }

  getRootPath(): string {
    return this.localDriver.getRootPath();
  }
}