type NodeEnvironment = 'development' | 'production' | 'test';

export function validateEnvironment(environment: Record<string, unknown>) {
  const nodeEnvironment = String(environment.NODE_ENV ?? 'development');
  if (!['development', 'production', 'test'].includes(nodeEnvironment)) {
    throw new Error('NODE_ENV debe ser development, production o test');
  }

  const port = Number(environment.PORT ?? 3001);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('PORT debe ser un entero entre 1 y 65535');
  }

  const databaseUrl = requiredString(environment, 'DATABASE_URL');
  if (!/^postgres(ql)?:\/\//.test(databaseUrl)) {
    throw new Error('DATABASE_URL debe usar el protocolo PostgreSQL');
  }

  for (const key of ['JWT_ACCESS_SECRET', 'JWT_REFRESH_SECRET']) {
    if (requiredString(environment, key).length < 32) {
      throw new Error(`${key} debe tener al menos 32 caracteres`);
    }
  }

  const corsOrigin = requiredString(environment, 'CORS_ORIGIN');
  parseUrl(corsOrigin, 'CORS_ORIGIN');

  const storageDriver = String(environment.STORAGE_DRIVER ?? 'local');
  if (!['local', 's3'].includes(storageDriver)) {
    throw new Error('STORAGE_DRIVER debe ser local o s3');
  }

  if (storageDriver === 's3') {
    for (const key of [
      'S3_ENDPOINT',
      'S3_REGION',
      'S3_BUCKET',
      'S3_ACCESS_KEY_ID',
      'S3_SECRET_ACCESS_KEY',
    ]) {
      requiredString(environment, key);
    }
  }

  const mediaBaseUrl = String(environment.MEDIA_PUBLIC_BASE_URL ?? 'http://localhost:3001/media');
  parseUrl(mediaBaseUrl, 'MEDIA_PUBLIC_BASE_URL');

  return {
    ...environment,
    NODE_ENV: nodeEnvironment as NodeEnvironment,
    PORT: port,
    DATABASE_URL: databaseUrl,
    CORS_ORIGIN: corsOrigin,
    STORAGE_DRIVER: storageDriver,
    STORAGE_LOCAL_PATH: String(environment.STORAGE_LOCAL_PATH ?? './storage/media'),
    MEDIA_PUBLIC_BASE_URL: mediaBaseUrl,
    JWT_ACCESS_TTL: String(environment.JWT_ACCESS_TTL ?? '15m'),
    JWT_REFRESH_TTL: String(environment.JWT_REFRESH_TTL ?? '7d'),
  };
}

function requiredString(environment: Record<string, unknown>, key: string): string {
  const value = environment[key];
  if (typeof value !== 'string' || value.trim() === '') {
    throw new Error(`${key} es obligatorio`);
  }
  return value.trim();
}

function parseUrl(value: string, key: string): void {
  try {
    new URL(value);
  } catch {
    throw new Error(`${key} debe ser una URL válida`);
  }
}