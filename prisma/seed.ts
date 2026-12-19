import 'dotenv/config';
import argon2 from 'argon2';
import { PrismaPg } from '@prisma/adapter-pg';
import {
  AttributeScope,
  AttributeType,
  PrismaClient,
} from '../src/generated/prisma/client.js';

function requiredEnvironmentVariable(name: string): string {
  const value = process.env[name];
  if (!value?.trim()) {
    throw new Error(`${name} es obligatorio`);
  }
  return value.trim();
}

const databaseUrl = requiredEnvironmentVariable('DATABASE_URL');
const adminEmail = requiredEnvironmentVariable('SEED_ADMIN_EMAIL').toLowerCase();
const adminPassword = requiredEnvironmentVariable('SEED_ADMIN_PASSWORD');
const prisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString: databaseUrl }),
});

async function seed(): Promise<void> {
  const passwordHash = await argon2.hash(adminPassword);
  await prisma.user.upsert({
    where: { email: adminEmail },
    update: { passwordHash, isActive: true },
    create: { email: adminEmail, passwordHash, name: 'Administrador AllShop' },
  });

  const categories = [
    ['alimentos', 'Alimentos'],
    ['ropa', 'Ropa'],
    ['accesorios', 'Accesorios'],
    ['higiene-y-cuidado', 'Higiene y cuidado'],
    ['hogar', 'Hogar'],
  ] as const;
  const categoryIds = new Map<string, string>();

  for (const [slug, name] of categories) {
    const category = await prisma.category.upsert({
      where: { slug },
      update: { name, isActive: true },
      create: { slug, name },
    });
    categoryIds.set(slug, category.id);
  }

  const definitions = [
    {
      key: 'sabor',
      label: 'Sabor',
      type: AttributeType.SELECT,
      scope: AttributeScope.PRODUCT,
      options: ['Pollo', 'Carne', 'Pescado'],
      isFilterable: true,
      showInCard: true,
      categorySlug: 'alimentos',
    },
    {
      key: 'peso_neto',
      label: 'Peso neto',
      type: AttributeType.NUMBER,
      scope: AttributeScope.VARIANT,
      options: [],
      unit: 'kg',
      isFilterable: true,
      showInCard: true,
      categorySlug: 'alimentos',
    },
    {
      key: 'material',
      label: 'Material',
      type: AttributeType.TEXT,
      scope: AttributeScope.PRODUCT,
      options: [],
      isFilterable: true,
      showInCard: true,
      categorySlug: 'ropa',
    },
    {
      key: 'color',
      label: 'Color',
      type: AttributeType.SELECT,
      scope: AttributeScope.VARIANT,
      options: ['Negro', 'Azul', 'Blanco', 'Rojo'],
      isFilterable: true,
      showInCard: false,
      categorySlug: 'ropa',
    },
    {
      key: 'talla',
      label: 'Talla',
      type: AttributeType.SELECT,
      scope: AttributeScope.VARIANT,
      options: ['XS', 'S', 'M', 'L', 'XL', 'XXL'],
      isFilterable: true,
      showInCard: false,
      categorySlug: 'ropa',
    },
  ] as const;

  for (const definition of definitions) {
    const attribute = await prisma.attributeDefinition.upsert({
      where: { key: definition.key },
      update: {
        label: definition.label,
        type: definition.type,
        options: [...definition.options],
        unit: 'unit' in definition ? definition.unit : null,
        isFilterable: definition.isFilterable,
        showInCard: definition.showInCard,
      },
      create: {
        key: definition.key,
        label: definition.label,
        type: definition.type,
        options: [...definition.options],
        unit: 'unit' in definition ? definition.unit : null,
        isFilterable: definition.isFilterable,
        showInCard: definition.showInCard,
      },
    });
    const categoryId = categoryIds.get(definition.categorySlug);
    if (!categoryId) {
      throw new Error(`No existe la categoría ${definition.categorySlug}`);
    }
    await prisma.categoryAttributeDefinition.upsert({
      where: {
        categoryId_attributeDefinitionId: {
          categoryId,
          attributeDefinitionId: attribute.id,
        },
      },
      update: { scope: definition.scope },
      create: { categoryId, attributeDefinitionId: attribute.id, scope: definition.scope },
    });
  }

const settings = {
    whatsapp_number: '',
    whatsapp_message_template:
      'Hola, quisiera hacer este pedido ({code}):\n\n{items}\n\nTotal referencial: {total}\n{nota}\n\nQuedo atento(a) a la disponibilidad y la forma de pago. ¡Gracias!',
    whatsapp_product_message_template:
      'Hola, quisiera consultar por este producto ({code}):\n\n• {producto} ({variante}) - {precio}\n{url_producto}\n\n¿Está disponible? ¡Gracias!',
    business_name: 'AllShop',
    currency: 'PEN',
    contact_email: '',
    social_links: [],
    hero_banner: {},
  };

  for (const [key, value] of Object.entries(settings)) {
    await prisma.setting.upsert({
      where: { key },
      update: {},
      create: { key, value },
    });
  }
}

seed()
  .catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });