import { Body, Controller, Get, Put, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { AdminGuard } from '../auth/admin.guard.js';
import { JwtAuthGuard } from '../auth/jwt-auth.guard.js';
import { UpdateSettingsDto } from './dto/update-settings.dto.js';
import { SettingsService } from './settings.service.js';

@ApiTags('settings')
@Controller('settings')
export class PublicSettingsController {
  constructor(private readonly settings: SettingsService) {}

  @Get('public')
  @ApiOperation({ summary: 'Obtiene configuración pública del negocio', description: 'Solo devuelve nombre, redes sociales y banner; no expone número de WhatsApp ni plantillas.' })
  getPublic() {
    return this.settings.getPublic();
  }
}

@ApiTags('admin-settings')
@ApiBearerAuth()
@Controller('admin/settings')
@UseGuards(JwtAuthGuard, AdminGuard)
export class AdminSettingsController {
  constructor(private readonly settings: SettingsService) {}

  @Get()
  @ApiOperation({ summary: 'Lista configuración para administración', description: 'Requiere rol ADMIN. Devuelve los valores guardados por clave.' })
  getAdmin() {
    return this.settings.getAdmin();
  }

  @Put()
  @ApiOperation({ summary: 'Actualiza configuración del negocio', description: 'Requiere rol ADMIN. Envía { values } con claves permitidas; los tipos se validan y solo se actualizan las claves enviadas.' })
  update(@Body() dto: UpdateSettingsDto) {
    return this.settings.update(dto.values);
  }
}