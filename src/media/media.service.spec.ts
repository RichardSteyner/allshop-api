import { ConfigService } from '@nestjs/config';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { PrismaService } from '../prisma/prisma.service.js';
import { LocalStorageDriver } from './local-storage.driver.js';
import { MediaService } from './media.service.js';
import { StorageService } from './storage.service.js';

describe('MediaService', () => {
  let directory: string;

  afterEach(async () => {
    if (directory) {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it('creates three WebP sizes and returns storage keys and URLs', async () => {
    directory = await mkdtemp(path.join(tmpdir(), 'allshop-media-'));
    const config = {
      getOrThrow: (key: string) =>
        ({
          STORAGE_LOCAL_PATH: directory,
          MEDIA_PUBLIC_BASE_URL: 'https://api.example.test/media',
        })[key],
      get: (key: string, fallback: string) => ({ STORAGE_DRIVER: 'local' })[key] ?? fallback,
    } as unknown as ConfigService;
    const prisma = {
      product: { findFirst: vi.fn().mockResolvedValue({ id: 'product-id' }) },
    } as unknown as PrismaService;
    const storage = new StorageService(new LocalStorageDriver(config), config);
    const media = new MediaService(prisma, storage);
    const png = await sharp({
      create: {
        width: 2,
        height: 2,
        channels: 3,
        background: { r: 220, g: 40, b: 40 },
      },
    })
      .png()
      .toBuffer();

    const result = await media.upload('product-id', [
      {
        buffer: png,
        mimetype: 'image/png',
        originalname: 'pixel.png',
        encoding: '7bit',
        fieldname: 'files',
        size: png.length,
      } as Express.Multer.File,
    ]);

    expect(result[0].variants).toHaveLength(3);
    for (const variant of result[0].variants) {
      const file = await readFile(path.join(directory, variant.storageKey));
      expect((await sharp(file).metadata()).format).toBe('webp');
      expect(variant.url).toContain(variant.storageKey);
    }
  });
});