# allshop-api

API REST de AllShop, construida con Node.js 26, NestJS 12, TypeScript 6 y PostgreSQL 18.

## Requisitos

- Node.js 26.x (Node 24.x es el mínimo aceptable localmente).
- PostgreSQL 18 local.

La plantilla de Nest creó el proyecto como ESM con Vitest y Oxlint. Se conserva ESM/Vitest; Oxlint se sustituyó por ESLint y Prettier para ajustarse a la Fase 0.

## Desarrollo local

1. Instala PostgreSQL 18 y crea una base de datos `allshop`, o usa una base de desarrollo remota dedicada.
2. Copia `.env.example` a `.env` y ajusta `DATABASE_URL`, los secretos y las credenciales locales del administrador. Para una base remota, usa su URL directa con SSL si el proveedor lo exige; no uses la URL de producción para desarrollo.
3. Ejecuta `npm ci`.
4. Ejecuta `npm run db:migrate` para crear la base y aplicar la migración inicial.
5. Ejecuta `npm run db:seed` para crear el administrador, categorías, atributos y configuración iniciales.
6. Ejecuta `npm run start:dev`.

Para aplicar la migración inicial en una base remota, ejecuta `npm run db:deploy` y luego `npm run db:seed`. El seed crea/actualiza el admin y agrega datos iniciales sin sobrescribir settings ya existentes. No compartas ni versionas `.env`.

La API escucha en `http://localhost:3001`, Swagger en `/docs` y health check en `/health`. Los demás endpoints usan el prefijo `/api/v1`.

Comandos útiles: `npm run build`, `npm run lint`, `npm test` y `npm run test:e2e`.

## Prisma

El proyecto usa Prisma 7 con `prisma.config.ts` y el adapter PostgreSQL `@prisma/adapter-pg`. El cliente se genera en `src/generated/prisma` y no se versiona. Los scripts `db:migrate`, `db:deploy`, `db:seed` y `db:studio` están definidos en `package.json`.

El plan dice que `attribute_definitions.key` es única "por alcance", pero no define un campo de alcance. En esta fase se interpreta como única globalmente; la tabla de asignación determina en qué categorías aplica cada definición.

## Render

El despliegue es manual, sin Docker ni CI/CD. Configura `NODE_VERSION=26`, las variables de `.env.example` y PostgreSQL 18 en la misma región. Build: `npm ci && npm run prisma:generate && npm run build`. Start: `npm run db:deploy && npm run start:prod`.