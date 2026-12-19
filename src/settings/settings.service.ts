import { BadRequestException, Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';

const settingTypes: Record<string, 'string' | 'array' | 'object'> = {
  whatsapp_number: 'string',
  whatsapp_message_template: 'string',
  whatsapp_product_message_template: 'string',
  business_name: 'string',
  currency: 'string',
  contact_email: 'string',
  social_links: 'array',
  hero_banner: 'object',
};

const publicKeys = ['business_name', 'social_links', 'hero_banner'] as const;

@Injectable()
export class SettingsService {
  constructor(private readonly prisma: PrismaService) {}

  async getAdmin(): Promise<Record<string, Prisma.JsonValue>> {
    const settings = await this.prisma.setting.findMany();
    return Object.fromEntries(settings.map(({ key, value }) => [key, value]));
  }

  async getPublic(): Promise<Record<string, Prisma.JsonValue>> {
    const settings = await this.prisma.setting.findMany({
      where: { key: { in: [...publicKeys] } },
    });
    return Object.fromEntries(settings.map(({ key, value }) => [key, value]));
  }

  async update(values: Record<string, unknown>): Promise<Record<string, Prisma.JsonValue>> {
    for (const [key, value] of Object.entries(values)) {
      const expectedType = settingTypes[key];
      if (!expectedType) {
        throw new BadRequestException(`Setting no permitido: ${key}`);
      }
      const actualType = Array.isArray(value) ? 'array' : value === null ? 'null' : typeof value;
      if (actualType !== expectedType) {
        throw new BadRequestException(`${key} debe ser de tipo ${expectedType}`);
      }
    }

    await this.prisma.$transaction(async (transaction) => {
      for (const [key, value] of Object.entries(values)) {
        await transaction.setting.upsert({
          where: { key },
          update: { value: value as Prisma.InputJsonValue },
          create: { key, value: value as Prisma.InputJsonValue },
        });
      }
    });
    return this.getAdmin();
  }
}