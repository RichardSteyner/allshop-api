CREATE TYPE "AttributeScope" AS ENUM ('PRODUCT', 'VARIANT');

ALTER TABLE "category_attribute_definitions"
ADD COLUMN "scope" "AttributeScope" NOT NULL DEFAULT 'PRODUCT';

-- The food package weight is a sellable variant dimension in Alimentos.
-- Apply it to direct assignments in the category tree so local assignments
-- keep the same effective scope as the inherited root definition.
WITH RECURSIVE food_categories(id) AS (
    SELECT "id" FROM "categories" WHERE "slug" = 'alimentos'
    UNION
    SELECT child."id"
    FROM "categories" AS child
    JOIN food_categories AS parent ON child."parent_id" = parent."id"
)
UPDATE "category_attribute_definitions" AS assignment
SET "scope" = 'VARIANT'
FROM "attribute_definitions" AS definition
WHERE assignment."attribute_definition_id" = definition."id"
  AND assignment."category_id" IN (SELECT "id" FROM food_categories)
  AND definition."key" = 'peso_neto';

-- Preserve existing product-level weight values by copying them to every
-- active variant whenever the effective category/ancestor assignment is VARIANT.
WITH RECURSIVE product_category_ancestors(product_id, category_id) AS (
    SELECT "id", "category_id" FROM "products"
    UNION ALL
    SELECT ancestor.product_id, category.parent_id
    FROM product_category_ancestors AS ancestor
    JOIN "categories" AS category ON category."id" = ancestor.category_id
    WHERE category.parent_id IS NOT NULL
),
variant_weight_products(product_id) AS (
    SELECT DISTINCT ancestor.product_id
    FROM product_category_ancestors AS ancestor
    JOIN "category_attribute_definitions" AS assignment
      ON assignment."category_id" = ancestor.category_id
    JOIN "attribute_definitions" AS definition
      ON definition."id" = assignment."attribute_definition_id"
    WHERE definition."key" = 'peso_neto'
      AND assignment."scope" = 'VARIANT'
)
UPDATE "product_variants" AS variant
SET "option_values" = COALESCE(variant."option_values", '{}'::jsonb) ||
    jsonb_build_object('peso_neto', product."attributes" -> 'peso_neto')
FROM "products" AS product
JOIN variant_weight_products AS scoped_product
  ON scoped_product.product_id = product."id"
WHERE variant."product_id" = product."id"
  AND product."attributes" ? 'peso_neto';

WITH RECURSIVE product_category_ancestors(product_id, category_id) AS (
    SELECT "id", "category_id" FROM "products"
    UNION ALL
    SELECT ancestor.product_id, category.parent_id
    FROM product_category_ancestors AS ancestor
    JOIN "categories" AS category ON category."id" = ancestor.category_id
    WHERE category.parent_id IS NOT NULL
),
variant_weight_products(product_id) AS (
    SELECT DISTINCT ancestor.product_id
    FROM product_category_ancestors AS ancestor
    JOIN "category_attribute_definitions" AS assignment
      ON assignment."category_id" = ancestor.category_id
    JOIN "attribute_definitions" AS definition
      ON definition."id" = assignment."attribute_definition_id"
    WHERE definition."key" = 'peso_neto'
      AND assignment."scope" = 'VARIANT'
)
UPDATE "products" AS product
SET "attributes" = product."attributes" - 'peso_neto'
WHERE product."attributes" ? 'peso_neto'
  AND EXISTS (
    SELECT 1 FROM variant_weight_products AS scoped_product
    WHERE scoped_product.product_id = product."id"
  )
  AND EXISTS (
    SELECT 1 FROM "product_variants" AS variant
    WHERE variant."product_id" = product."id"
  );

-- Composite unique constraints let the join table guarantee that an image
-- can only be linked to a variant belonging to the same product.
ALTER TABLE "product_images"
ADD CONSTRAINT "product_images_id_product_id_key" UNIQUE ("id", "product_id");

ALTER TABLE "product_variants"
ADD CONSTRAINT "product_variants_id_product_id_key" UNIQUE ("id", "product_id");

CREATE TABLE "product_image_variants" (
    "image_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "variant_id" UUID NOT NULL,
    "is_primary" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "product_image_variants_pkey" PRIMARY KEY ("image_id", "variant_id")
);

ALTER TABLE "product_image_variants"
ADD CONSTRAINT "product_image_variants_image_id_product_id_fkey"
FOREIGN KEY ("image_id", "product_id") REFERENCES "product_images"("id", "product_id")
ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "product_image_variants"
ADD CONSTRAINT "product_image_variants_variant_id_product_id_fkey"
FOREIGN KEY ("variant_id", "product_id") REFERENCES "product_variants"("id", "product_id")
ON DELETE CASCADE ON UPDATE CASCADE;

-- Migrate existing single-variant image links before dropping variant_id.
INSERT INTO "product_image_variants" ("image_id", "product_id", "variant_id", "is_primary", "updated_at")
SELECT "id", "product_id", "variant_id", "is_primary", CURRENT_TIMESTAMP
FROM "product_images"
WHERE "variant_id" IS NOT NULL;

-- is_primary on product_images now applies only to general product images.
UPDATE "product_images"
SET "is_primary" = false
WHERE "variant_id" IS NOT NULL;

ALTER TABLE "product_images"
DROP CONSTRAINT "product_images_variant_id_fkey";

ALTER TABLE "product_images"
DROP COLUMN "variant_id";

CREATE INDEX "product_image_variants_variant_id_product_id_idx"
ON "product_image_variants"("variant_id", "product_id");

CREATE INDEX "product_image_variants_product_id_variant_id_is_primary_idx"
ON "product_image_variants"("product_id", "variant_id", "is_primary");

CREATE INDEX "product_variants_option_values_gin_idx"
ON "product_variants" USING GIN ("option_values" jsonb_path_ops);