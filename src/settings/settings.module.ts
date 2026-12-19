import { Module } from '@nestjs/common';
import { AdminSettingsController, PublicSettingsController } from './settings.controller.js';
import { SettingsService } from './settings.service.js';

@Module({
  controllers: [PublicSettingsController, AdminSettingsController],
  providers: [SettingsService],
})
export class SettingsModule {}