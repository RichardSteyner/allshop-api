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
4. En desarrollo, `npm run db:migrate` crea/aplica migraciones usando shadow database; para aplicar migraciones ya versionadas a una BD existente, usa `npm run db:deploy`.
5. Ejecuta `npm run db:seed` para crear/actualizar el administrador, categorías, atributos y configuración iniciales.
6. Ejecuta `npm run start:dev`.

`db:deploy` no crea la base PostgreSQL ni ejecuta el seed: aplica los `migration.sql` pendientes de `prisma/migrations` en orden y registra cada una en la tabla `public._prisma_migrations`. La base debe existir y `DATABASE_URL` debe apuntar al destino correcto. El seed es una operación separada.

En una BD nueva, ejecuta `npm run db:deploy` y luego `npm run db:seed`. En una BD existente, `db:deploy` solo aplica migraciones pendientes. El seed no crea productos ni marcas; crea el admin, cinco categorías, definiciones de atributos iniciales y settings. Los settings existentes se conservan. Volver a ejecutar el seed **actualiza el hash de contraseña del admin** con `SEED_ADMIN_PASSWORD`; no lo ejecutes de nuevo sin intención de cambiarla. El seed no envía ni verifica correo.

`.env` está ignorado por Git; no compartas ni versionas sus valores. Usa una URL directa de PostgreSQL para migraciones, y una BD de desarrollo separada de producción. Las variables `S3_*` pueden quedar vacías con `STORAGE_DRIVER=local`; S3/R2 está previsto pero aún no implementado. `SENTRY_DSN` es opcional y no está integrado todavía.

La API escucha en `http://localhost:3001`, Swagger en `/docs` y health check en `/health`. Los demás endpoints usan el prefijo `/api/v1`.

## Endpoints (Fase 1)

Todas las rutas salvo `/health` tienen el prefijo `/api/v1`. Los endpoints admin requieren `Authorization: Bearer <accessToken>` y rol `ADMIN`. El login limita cinco intentos por minuto e IP. Los access tokens duran 15 minutos; los refresh tokens duran 7 días, rotan en cada uso y solo se guarda su hash en `users.refresh_token_hash`.

| Método y ruta | Descripción |
| --- | --- |
| `GET /health` | Comprueba API y conexión a PostgreSQL. |
| `POST /auth/login` | Valida credenciales y devuelve access/refresh tokens y perfil seguro. |
| `POST /auth/refresh` | Revoca el refresh token presentado y devuelve un par nuevo; rechaza tokens expirados, rotados o revocados. |
| `POST /auth/logout` | Revoca el refresh token almacenado para el admin autenticado. |
| `GET /auth/me` | Devuelve el perfil seguro del admin autenticado. |
| `GET /products` | Catálogo público paginado con búsqueda, categoría/descendientes, marca, precio en céntimos, disponibilidad, destacado, orden, atributos y opciones de variante. `pageSize` máximo 50. |
| `GET /products/filters` | Facetas de marcas, rango de precios, `productAttributes` y `variantOptions`, con metadatos y conteos. Acepta `category=<slug>`. |
| `GET /products/:slug` | Detalle activo con variantes, opciones, imágenes, atributos PRODUCT etiquetados, definiciones VARIANT de la categoría y relacionados. |
| `GET /categories` | Árbol público de categorías activas. |
| `GET /brands` | Marcas públicas activas. |
| `GET /settings/public` | Nombre comercial, redes y banner; no expone configuración privada de WhatsApp. |
| `GET/POST /admin/categories` | Lista categorías admin / crea una categoría. |
| `GET/PATCH/DELETE /admin/categories/:id` | Consulta, actualiza o elimina lógicamente una categoría; la eliminación incluye descendientes y se bloquea si hay productos activos. |
| `GET /admin/categories/:id/attribute-schema` | Devuelve definiciones asignadas a la categoría y ancestros activos, incluyendo `scope` (`PRODUCT` o `VARIANT`). |
| `PUT /admin/categories/:id/attribute-definitions` | Reemplaza las asignaciones de la categoría; recibe `attributes: [{ attributeDefinitionId, scope }]`. El scope se configura por categoría y puede sobrescribir el heredado. |
| `GET/POST /admin/brands` | Lista marcas admin / crea una marca. |
| `GET/PATCH/DELETE /admin/brands/:id` | Consulta, actualiza o elimina lógicamente una marca; la eliminación se bloquea si hay productos activos. |
| `GET/POST /admin/attribute-definitions` | Lista / crea definiciones reutilizables. Las claves son globalmente únicas; SELECT/MULTISELECT requieren opciones. El scope se define al asignar la definición a una categoría. |
| `GET/PATCH/DELETE /admin/attribute-definitions/:id` | Consulta, actualiza o elimina una definición; no se puede borrar si está asignada o usada por productos o variantes. |
| `GET/POST /admin/products` | Lista con filtros/paginación / crea producto y variantes; valida `attributes` y `optionValues` contra las definiciones PRODUCT y VARIANT de la categoría. Requiere al menos una variante y dimensiones coherentes entre ellas. |
| `GET/PATCH/DELETE /admin/products/:id` | Consulta, edita o elimina lógicamente un producto; el borrado archiva producto y variantes. |
| `POST /admin/products/:id/duplicate` | Copia producto, variantes e imágenes como borrador con nuevos slug/SKU. |
| `POST /admin/products/:id/variants` | Agrega una variante con SKU y combinación de `optionValues` únicos en el producto. |
| `PATCH/DELETE /admin/products/:id/variants/:variantId` | Actualiza o elimina lógicamente una variante; el producto conserva al menos una. |
| `PATCH /admin/products/:id/variants/reorder` | Reordena enviando exactamente los IDs de las variantes activas. |
| `POST /admin/media` | Recibe `productId` y `files` como multipart; carga hasta 10 JPG/PNG/WebP de 5 MB cada uno y devuelve keys y URLs WebP. No crea asociaciones de imagen. |
| `POST /admin/products/:id/images` | Asocia `storageKey` ya cargadas. Sin `variantIds` (o con []) es general; con varias IDs la imagen se comparte entre esas variantes. `primaryForVariantIds` permite indicar la principal por variante. |
| `PATCH /admin/products/:id/images/reorder` | Reordena enviando exactamente las imágenes del producto. |
| `PATCH/DELETE /admin/products/:id/images/:imageId` | Actualiza o elimina una asociación; el archivo se borra del disco solo si ninguna asociación lo referencia. |
| `GET/PUT /admin/settings` | Lee toda la configuración / actualiza las claves y tipos permitidos enviando `{ "values": { ... } }`. |

Swagger está en `http://localhost:3001/docs`. Para autorizarlo, ejecuta `POST /api/v1/auth/login`, copia solo `accessToken`, pulsa **Authorize** y pega el token sin `Bearer `; Swagger agrega el prefijo.

Para configurar el scope de los atributos de una categoría, usa `PUT /api/v1/admin/categories/{categoryId}/attribute-definitions` con el conjunto completo de asignaciones:

```json
{
  "attributes": [
    { "attributeDefinitionId": "<material-definition-uuid>", "scope": "PRODUCT" },
    { "attributeDefinitionId": "<weight-definition-uuid>", "scope": "VARIANT" }
  ]
}
```

Las definiciones pueden heredarse desde categorías superiores. Una asignación explícita en la categoría hija sobrescribe el scope heredado de esa misma definición.

## Productos, variantes e imágenes

Un producto representa el modelo/diseño, por ejemplo “Polo Dragon Ball Z”. `attributes` guarda características comunes al producto y se valida contra las definiciones cuyo scope efectivo sea `PRODUCT`. Cada variante es una unidad comercial comprable con SKU, precio, disponibilidad, stock y `optionValues`; sus claves deben estar definidas con scope efectivo `VARIANT`. Todo producto necesita al menos una variante.

El scope se guarda en `category_attribute_definitions`, no en la definición global. Así una misma definición puede ser PRODUCT en una categoría y VARIANT en otra. El scope se hereda desde los ancestros; si una categoría hija vuelve a asignar la misma definición, su asignación más cercana sobrescribe la heredada. Las definiciones VARIANT aceptan un único valor escalar por dimensión; MULTISELECT se reserva para PRODUCT.

La regla práctica es: una característica común a todas las opciones comprables va en PRODUCT; una característica que identifica una presentación o combinación con SKU propio va en VARIANT. Por ejemplo, `material` y `etapa_vida` suelen ser PRODUCT; `color`, `talla`, `peso_neto` o `volumen` cuando representan una presentación seleccionable suelen ser VARIANT. Incluso si solo existe una presentación, su peso comercial se guarda en la única variante. No es obligatorio que todos los productos utilicen todas las dimensiones VARIANT disponibles en su categoría; si un producto elige una dimensión, todas sus variantes activas deben usar el mismo conjunto de dimensiones.

En prendas, `color` y `talla` son opciones de variante, no atributos generales del producto. Ejemplo de cuerpo para `POST /api/v1/admin/products`:

```json
{
	"name": "Polo Dragon Ball Z",
	"categoryId": "<category-uuid>",
	"status": "ACTIVE",
	"attributes": { "material": "algodón" },
	"variants": [
		{
			"sku": "DBZ-NEG-M",
			"name": "Negro / M",
			"priceCents": 4599,
			"currency": "PEN",
			"availability": "IN_STOCK",
			"stockQty": 5,
			"optionValues": { "color": "Negro", "talla": "M" },
			"sortOrder": 0,
			"isDefault": true
		},
		{
			"sku": "DBZ-AZU-M",
			"name": "Azul / M",
			"priceCents": 4599,
			"currency": "PEN",
			"availability": "IN_STOCK",
			"stockQty": 5,
			"optionValues": { "color": "Azul", "talla": "M" },
			"sortOrder": 1,
			"isDefault": false
		}
	]
}
```

Campos a recordar: `slug` es el identificador único legible de la URL; `isFeatured` destaca un producto; `seoTitle`/`seoDescription` son metadatos de buscadores. `sku` identifica una variante y debe ser único; `priceCents` es un entero en céntimos (4599 = S/ 45.99); `optionValues` contiene la combinación vendible; `sortOrder` determina el orden; `isDefault` elige la variante inicial. Cada combinación color+talla necesita SKU propio, pero no puede repetirse dentro del mismo producto. Solo una variante debe ser predeterminada.

Se filtra por definiciones cuyo scope efectivo es PRODUCT con `attr[material]=algodón` y por definiciones VARIANT con `variant[color]=Negro&variant[talla]=M`. Todas las condiciones VARIANT deben coincidir en la misma variante activa y la respuesta de listado incluye solo las variantes coincidentes. Los valores NUMBER y BOOLEAN se convierten al tipo definido antes de consultar. `GET /api/v1/products/filters?category=ropa` devuelve facetas separadas (`productAttributes` y `variantOptions`) con etiqueta, tipo, unidad, opciones y conteos, generadas desde las asignaciones filtrables de la categoría.

La carga de imágenes tiene dos operaciones:

1. `POST /api/v1/admin/media`: multipart con `productId` y uno o varios `files`. Máximo 10 archivos JPG/PNG/WebP de 5 MB cada uno. Sharp genera WebP de ancho máximo 400, 800 y 1600 px, sin agrandar la imagen fuente. La respuesta incluye `imageId`, `storageKey` (la de 800 px) y las keys/URLs de cada tamaño. Esta llamada guarda archivos, pero aún no crea filas en `product_images`.
2. `POST /api/v1/admin/products/{productId}/images`: envía las `storageKey` para crear las imágenes y sus asociaciones con variantes.

Una fila de `product_images` representa el archivo y sus metadatos. La relación con variantes es Many-to-Many mediante `product_image_variants`:
- Omitir `variantIds` o enviar []: imagen general, visible con cualquier variante.
- Enviar una o varias `variantIds`: imagen visible solamente para esas variantes. Una misma imagen puede compartirse, por ejemplo, entre Negro/S, Negro/M y Negro/L.
- `primaryForVariantIds`: subconjunto de `variantIds` para marcar esta imagen como principal en esas variantes.
- `isPrimary`: indica la imagen principal general del producto; solo aplica a imágenes sin asociaciones de variante.

Ejemplo de imagen compartida entre varias variantes:

```json
{
  "images": [
    {
      "storageKey": "products/<productId>/<imageId>/800.webp",
      "altText": "Polo negro",
      "sortOrder": 0,
      "variantIds": ["<black-s-variant-uuid>", "<black-m-variant-uuid>", "<black-l-variant-uuid>"],
      "primaryForVariantIds": ["<black-s-variant-uuid>", "<black-m-variant-uuid>"],
      "width": 800,
      "height": 533
    }
  ]
}
```

Una imagen con `variantIds: []` no necesita duplicarse para servir a todo el producto. Una imagen con asociaciones se muestra únicamente para las variantes relacionadas, además de las imágenes generales. La API pública devuelve `variantIds` y `primaryForVariantIds` en cada imagen para que el frontend pueda combinar la galería general con la de la variante seleccionada. También devuelve URLs `small`, `medium` y `large` para aprovechar las tres resoluciones WebP.

### Resolución de imágenes en el frontend

Al mostrar una variante seleccionada, el frontend debe combinar las imágenes generales del producto con las imágenes asociadas a esa variante:

- **Galería visible:** incluir todas las imágenes generales (sin `variantIds`) y las imágenes cuyo `variantIds` contenga el ID de la variante seleccionada. No mostrar imágenes asociadas exclusivamente a otras variantes.
- **Imagen principal:** priorizar la imagen cuya lista `primaryForVariantIds` contenga el ID de la variante seleccionada.
- **Fallback:** si la variante no tiene una imagen principal específica, utilizar la imagen general con `isPrimary: true`.
- **Último fallback:** si tampoco existe una imagen principal general, utilizar la primera imagen de la galería visible ordenada por `sortOrder`. Si no hay imágenes, mostrar el placeholder definido por el frontend.

No se debe utilizar `isPrimary` como único criterio para resolver la imagen principal de una variante: `isPrimary` identifica la principal general del producto, mientras que `primaryForVariantIds` identifica las principales específicas de cada variante.

La base de datos garantiza que una relación de imagen y variante pertenezca al mismo producto. Al borrar una asociación de imagen, se eliminan sus asociaciones con variantes; el archivo físico solo se elimina cuando ninguna otra fila de `product_images` referencia su `storage_key`. Los archivos locales se escriben debajo de `STORAGE_LOCAL_PATH` y se sirven desde `/media/*`.

## Seed y secretos

El seed crea/actualiza el admin (`SEED_ADMIN_EMAIL`, `SEED_ADMIN_PASSWORD`), cinco categorías y definiciones iniciales: `sabor` PRODUCT y `peso_neto` VARIANT en Alimentos; `material` PRODUCT, `color` VARIANT y `talla` VARIANT en Ropa. También crea los settings faltantes. No crea productos ni marcas. El correo se guarda como identificador de login; no se envían correos. Usa un correo con formato válido y reemplaza los placeholders de `.env.example`.

Cada ejecución del seed vuelve a hashear y actualizar la contraseña del admin. Los settings existentes no se sobrescriben. En producción, ejecútalo intencionalmente una vez tras las migraciones; no lo agregues al comando de arranque. No ejecutes de nuevo sin saber que cambiará la contraseña.

`JWT_ACCESS_SECRET` y `JWT_REFRESH_SECRET` deben ser secretos aleatorios, distintos y estables por entorno. Se usan al arrancar la API y al firmar tokens; no hacen falta para migrar ni para el seed. Rotarlos invalida tokens existentes. No uses los valores de ejemplo ni compartas `.env`; si un secreto se expone, rótalo.

Comandos útiles: `npm run build`, `npm run lint`, `npm test` y `npm run test:e2e`.

## Prisma

El proyecto usa Prisma 7 con `prisma.config.ts` y el adapter PostgreSQL `@prisma/adapter-pg`. El cliente se genera en `src/generated/prisma` y no se versiona. Los scripts `db:migrate`, `db:deploy`, `db:seed` y `db:studio` están definidos en `package.json`.

La Fase 1 añadió `20261218170000_add_refresh_token_hash` y `20261218190000_move_clothing_options_to_variants`.

La siguiente migración, `20261219120000_scoped_variant_attributes_and_image_links`, añade `category_attribute_definitions.scope`, mueve los valores existentes de `peso_neto` desde `products.attributes` a `product_variants.option_values` y convierte los enlaces de imágenes con `variant_id` en filas de `product_image_variants` antes de eliminar la columna antigua. También agrega un índice GIN sobre `product_variants.option_values`. Ejecuta `npm run db:deploy` antes de usar el código actualizado. No vuelvas a ejecutar el seed solo para aplicar la migración.

El scope pertenece a la asignación categoría-definición. Las definiciones globales se reutilizan y una categoría hija puede sobrescribir el scope heredado de un ancestro. Cambiar el scope de una asignación debe ir acompañado de adaptar los valores existentes; la migración incluida mueve el peso neto de productos a variantes.

## Render

El despliegue es manual, sin Docker ni CI/CD. Configura `NODE_VERSION=26`, las variables de `.env.example` y PostgreSQL 18 en la misma región. Build: `npm ci && npm run prisma:generate && npm run build`. Start: `npm run db:deploy && npm run start:prod`.