import { INestApplication, RequestMethod, ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import express from 'express';
import { LocalStorageDriver } from './media/local-storage.driver.js';
import { AllExceptionsFilter } from './common/all-exceptions.filter.js';

export function configureApp(app: INestApplication): void {
  const config = app.get(ConfigService);
  app.use(
    '/media',
    express.static(app.get(LocalStorageDriver).getRootPath(), {
      maxAge: '1y',
      immutable: true,
    }),
  );
  app.enableCors({ origin: config.getOrThrow<string>('CORS_ORIGIN') });
  app.setGlobalPrefix('api/v1', {
    exclude: [{ path: 'health', method: RequestMethod.GET }],
  });
  app.useGlobalPipes(
    new ValidationPipe({
      transform: true,
      whitelist: true,
      forbidNonWhitelisted: true,
    }),
  );
  app.useGlobalFilters(new AllExceptionsFilter());

  const swaggerConfig = new DocumentBuilder()
    .setTitle('AllShop API')
    .setDescription('API REST del catálogo AllShop')
    .setVersion('1.0.0')
    .addBearerAuth()
    .build();
  const document = SwaggerModule.createDocument(app, swaggerConfig);
  SwaggerModule.setup('docs', app, document, { useGlobalPrefix: false });
}