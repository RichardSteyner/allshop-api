DELETE FROM "category_attribute_definitions" AS assignment
USING "categories" AS category, "attribute_definitions" AS definition
WHERE assignment."category_id" = category."id"
  AND assignment."attribute_definition_id" = definition."id"
  AND category."slug" = 'ropa'
  AND definition."key" IN ('color', 'talla');

DELETE FROM "attribute_definitions" AS definition
WHERE definition."key" IN ('color', 'talla')
  AND NOT EXISTS (
    SELECT 1
    FROM "category_attribute_definitions" AS assignment
    WHERE assignment."attribute_definition_id" = definition."id"
  )
  AND NOT EXISTS (
    SELECT 1
    FROM "products" AS product
    WHERE product."attributes" ? definition."key"
  );