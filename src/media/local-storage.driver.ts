import { BadRequestException, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { mkdir, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { StorageDriver } from './storage-driver.interface.js';

@Injectable()
export class LocalStorageDriver implements StorageDriver {
  private readonly root: string;
  private readonly publicBaseUrl: string;

  constructor(config: ConfigService) {
    this.root = path.resolve(config.getOrThrow<string>('STORAGE_LOCAL_PATH'));
    this.publicBaseUrl = config.getOrThrow<string>('MEDIA_PUBLIC_BASE_URL').replace(/\/$/, '');
  }

  async put(key: string, buffer: Buffer, contentType: string): Promise<void> {
    if (contentType !== 'image/webp') {
      throw new BadRequestException('El driver local solo almacena variantes WebP procesadas');
    }
    const target = this.resolve(key);
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, buffer, { flag: 'wx' });
  }

  async delete(key: string): Promise<void> {
    try {
      await unlink(this.resolve(key));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        throw error;
      }
    }
  }

  url(key: string): string {
    return `${this.publicBaseUrl}/${key.split('/').map(encodeURIComponent).join('/')}`;
  }

  getRootPath(): string {
    return this.root;
  }

  private resolve(key: string): string {
    if (path.isAbsolute(key) || key.includes('\0')) {
      throw new BadRequestException('Storage key inválido');
    }
    const target = path.resolve(this.root, key);
    if (target !== this.root && !target.startsWith(`${this.root}${path.sep}`)) {
      throw new BadRequestException('Storage key fuera del directorio permitido');
    }
    return target;
  }
}