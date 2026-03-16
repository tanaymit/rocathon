import { Pool, type PoolConfig } from 'pg';

function parseSslMode(): PoolConfig['ssl'] | undefined {
  const raw = process.env.DB_SSL?.trim().toLowerCase();

  if (!raw || raw === 'false' || raw === 'disable' || raw === 'off') {
    return undefined;
  }

  if (raw === 'true' || raw === 'require' || raw === 'on') {
    return { rejectUnauthorized: false };
  }

  return undefined;
}

function buildPoolConfig(): PoolConfig {
  if (process.env.DATABASE_URL) {
    return {
      connectionString: process.env.DATABASE_URL,
      ssl: parseSslMode(),
    };
  }

  return {
    host: process.env.PGHOST ?? 'localhost',
    port: Number(process.env.PGPORT ?? 5432),
    user: process.env.PGUSER ?? 'roc',
    password: process.env.PGPASSWORD ?? 'roc',
    database: process.env.PGDATABASE ?? 'roc',
  };
}

export const pool = new Pool(buildPoolConfig());