import { Controller, Get } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { PrismaService } from '../prisma/prisma.service.js';

@ApiTags('health')
@Controller('health')
export class HealthController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  @ApiOperation({
    summary: 'Comprueba que la API y PostgreSQL estén disponibles',
    description: 'Ejecuta SELECT 1; devuelve 200 con status=ok si la base responde.',
  })
  @ApiOkResponse({ schema: { example: { status: 'ok' } } })
  async getHealth(): Promise<{ status: 'ok' }> {
    await this.prisma.$queryRaw`SELECT 1`;
    return { status: 'ok' };
  }
}